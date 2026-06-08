import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// Renews Gmail Watch subscriptions before they expire.
// Gmail Watch expires every 7 days — without renewal, emails stop arriving.
//
// Schedule (run once in Supabase SQL Editor to register the daily cron):
//   select cron.schedule(
//     'renew-gmail-watch',
//     '0 8 * * *',
//     $$
//       select net.http_post(
//         url := 'https://scfotrsaabcgxiyemmlg.supabase.co/functions/v1/renew-gmail-watch',
//         headers := '{"Content-Type":"application/json","Authorization":"Bearer <SERVICE_ROLE_KEY>"}'::jsonb,
//         body := '{}'::jsonb
//       ) as request_id;
//     $$
//   );

async function refreshAccessToken(
  token: string, clientId: string, clientSecret: string
): Promise<{ access_token: string; expiry: number }> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: token,
      grant_type: 'refresh_token',
    }),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error_description || 'Token refresh failed')
  return { access_token: data.access_token, expiry: Date.now() + (data.expires_in || 3600) * 1000 }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('ok', { status: 200 })

  const pubsubTopic = Deno.env.get('GMAIL_PUBSUB_TOPIC')
  if (!pubsubTopic) {
    console.error('renew-gmail-watch: GMAIL_PUBSUB_TOPIC not set')
    return new Response('error', { status: 500 })
  }

  const clientId     = Deno.env.get('GOOGLE_CLIENT_ID')!
  const clientSecret = Deno.env.get('GOOGLE_CLIENT_SECRET')!

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  )

  // Renew watches that expire within the next 2 days (or are already expired / never set)
  const twoDaysFromNow = Date.now() + 2 * 24 * 60 * 60 * 1000

  const { data: profiles, error } = await supabase
    .from('profiles')
    .select('id, gmail_email, gmail_refresh_token, gmail_access_token, gmail_token_expiry, gmail_watch_expiry')
    .eq('gmail_connected', true)
    .not('gmail_refresh_token', 'is', null)
    .or(`gmail_watch_expiry.is.null,gmail_watch_expiry.lt.${twoDaysFromNow}`)

  if (error) {
    console.error('renew-gmail-watch: DB query error', error)
    return new Response('error', { status: 500 })
  }

  if (!profiles || profiles.length === 0) {
    console.log('renew-gmail-watch: no watches need renewal')
    return new Response(JSON.stringify({ renewed: 0, failed: 0 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  let renewed = 0
  let failed  = 0

  for (const profile of profiles) {
    try {
      // Refresh access token if expired or missing
      let accessToken = profile.gmail_access_token
      if (!accessToken || Date.now() > (profile.gmail_token_expiry || 0) - 60000) {
        const refreshed = await refreshAccessToken(profile.gmail_refresh_token, clientId, clientSecret)
        accessToken = refreshed.access_token
        await supabase.from('profiles').update({
          gmail_access_token: refreshed.access_token,
          gmail_token_expiry: refreshed.expiry,
        }).eq('id', profile.id)
      }

      // Renew the Gmail Watch
      const watchRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/watch', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ topicName: pubsubTopic, labelIds: ['INBOX'] }),
      })

      const watchData = await watchRes.json()
      if (!watchRes.ok) {
        console.error(`renew-gmail-watch: Gmail API error for ${profile.gmail_email}:`, JSON.stringify(watchData))
        failed++
        continue
      }

      const watchExpiry = watchData.expiration ? Number(watchData.expiration) : null

      // Update watch expiry — do NOT overwrite gmail_history_id (receive-emails manages that)
      await supabase.from('profiles').update({
        gmail_watch_expiry: watchExpiry,
      }).eq('id', profile.id)

      console.log(`renew-gmail-watch: renewed for ${profile.gmail_email}, expires ${new Date(watchExpiry!).toISOString()}`)
      renewed++
    } catch (err) {
      console.error(`renew-gmail-watch: error for ${profile.gmail_email}:`, err)
      failed++
    }
  }

  console.log(`renew-gmail-watch: done — renewed=${renewed} failed=${failed}`)
  return new Response(JSON.stringify({ renewed, failed }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
})
