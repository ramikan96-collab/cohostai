import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const APP_URL = Deno.env.get('APP_URL') || 'https://cohostai.net'
const SETTINGS_URL = `${APP_URL}/settings.html`

function redirect(url: string): Response {
  return new Response(null, { status: 302, headers: { Location: url } })
}

Deno.serve(async (req) => {
  const url = new URL(req.url)
  const code = url.searchParams.get('code')
  const userId = url.searchParams.get('state')
  const error = url.searchParams.get('error')

  if (error) {
    return redirect(`${SETTINGS_URL}?gmail_error=${encodeURIComponent(error)}`)
  }

  if (!code || !userId) {
    return redirect(`${SETTINGS_URL}?gmail_error=missing_params`)
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!
    const callbackUrl = `${supabaseUrl}/functions/v1/gmail-auth-callback`

    // 1. Exchange code for tokens
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: Deno.env.get('GOOGLE_CLIENT_ID')!,
        client_secret: Deno.env.get('GOOGLE_CLIENT_SECRET')!,
        code,
        redirect_uri: callbackUrl,
        grant_type: 'authorization_code',
      }),
    })

    const tokens = await tokenRes.json()
    if (!tokenRes.ok || !tokens.access_token) {
      throw new Error(tokens.error_description || 'Failed to get tokens from Google')
    }

    // 2. Get Gmail address
    const profileRes = await fetch(
      'https://gmail.googleapis.com/gmail/v1/users/me/profile',
      { headers: { Authorization: `Bearer ${tokens.access_token}` } }
    )

    let gmailEmail = null
    if (profileRes.ok) {
      const profileData = await profileRes.json()
      gmailEmail = profileData.emailAddress
    } else {
      console.warn('Gmail profile endpoint failed, trying userinfo fallback')
      const userinfoRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      })
      if (userinfoRes.ok) {
        const userinfoData = await userinfoRes.json()
        gmailEmail = userinfoData.email
      }
    }

    if (!gmailEmail) {
      throw new Error('Could not retrieve Gmail email address')
    }

    // 3. Set up Gmail Watch first so we get the authoritative historyId
    const supabase = createClient(
      supabaseUrl,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    )

    let watchExpiry: number | null = null
    let historyId: string | null = null

    const pubsubTopic = Deno.env.get('GMAIL_PUBSUB_TOPIC')
    if (pubsubTopic) {
      const watchRes = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/watch', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ topicName: pubsubTopic, labelIds: ['INBOX'] }),
      })
      const watchData = await watchRes.json()
      if (watchRes.ok) {
        watchExpiry = watchData.expiration ? Number(watchData.expiration) : null
        historyId = watchData.historyId ? String(watchData.historyId) : null
        console.log(`Gmail watch set up successfully. Expires: ${new Date(watchExpiry!).toISOString()}, historyId: ${historyId}`)
      } else {
        console.error('Gmail watch setup failed:', JSON.stringify(watchData))
      }
    } else {
      console.warn('GMAIL_PUBSUB_TOPIC not set — skipping watch setup')
    }

    // 4. Save everything to database
    const { error: dbError } = await supabase.from('profiles').upsert({
      id: userId,
      gmail_connected: true,
      gmail_email: gmailEmail,
      gmail_access_token: tokens.access_token,
      gmail_refresh_token: tokens.refresh_token || null,
      gmail_token_expiry: Date.now() + (tokens.expires_in || 3600) * 1000,
      gmail_history_id: historyId,
      gmail_watch_expiry: watchExpiry,
    }, { onConflict: 'id' })

    if (dbError) {
      throw new Error(`DB update failed: ${dbError.message}`)
    }

    console.log(`Gmail connected successfully for user ${userId}: ${gmailEmail}`)
    return redirect(`${SETTINGS_URL}?gmail_connected=1`)

  } catch (err) {
    console.error('gmail-auth-callback error:', err)
    return redirect(`${SETTINGS_URL}?gmail_error=${encodeURIComponent(err.message)}`)
  }
})
