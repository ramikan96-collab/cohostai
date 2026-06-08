import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// Run daily via Supabase pg_cron.
// Finds trial users who have used 80%+ of their free drafts and sends a warning email.
//
// Schedule (run once in Supabase SQL Editor):
//   select cron.schedule(
//     'trial-expiry-check',
//     '0 9 * * *',
//     $$
//       select net.http_post(
//         url := 'https://scfotrsaabcgxiyemmlg.supabase.co/functions/v1/check-trial-expiry',
//         headers := '{"Content-Type":"application/json","Authorization":"Bearer <SERVICE_ROLE_KEY>"}'::jsonb,
//         body := '{}'::jsonb
//       ) as request_id;
//     $$
//   );

const TRIAL_LIMIT = 20
const WARN_AT     = 16 // send warning when user has used 16+ of 20 drafts

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('ok', { status: 200 })

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    )

    const resendApiKey = Deno.env.get('RESEND_API_KEY')
    if (!resendApiKey) {
      console.error('check-trial-expiry: RESEND_API_KEY not set')
      return new Response('ok', { status: 200 })
    }

    const { data: trialProfiles, error } = await supabase
      .from('profiles')
      .select('id, gmail_email, host_name')
      .eq('plan', 'trial')

    if (error) {
      console.error('check-trial-expiry: DB query error', error)
      return new Response('ok', { status: 200 })
    }

    if (!trialProfiles || trialProfiles.length === 0) {
      console.log('check-trial-expiry: no trial users')
      return new Response('ok', { status: 200 })
    }

    const appUrl      = Deno.env.get('APP_URL') || 'https://cohostai.net'
    const settingsUrl = `${appUrl}/settings.html`
    let notified      = 0

    for (const profile of trialProfiles) {
      if (!profile.gmail_email) continue

      const { count: totalCount } = await supabase
        .from('usage_logs')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', profile.id)
        .eq('event_type', 'draft')

      const draftsUsed = totalCount ?? 0

      // Only warn users in the 80-99% range — at limit they already see the in-app paywall
      if (draftsUsed < WARN_AT || draftsUsed >= TRIAL_LIMIT) continue

      // Only send the warning once — on the day they first cross WARN_AT.
      // If their count was already >= WARN_AT before today, we already sent it.
      const todayStart = new Date()
      todayStart.setUTCHours(0, 0, 0, 0)
      const { count: prevCount } = await supabase
        .from('usage_logs')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', profile.id)
        .eq('event_type', 'draft')
        .lt('created_at', todayStart.toISOString())
      if ((prevCount ?? 0) >= WARN_AT) continue

      const remaining = TRIAL_LIMIT - draftsUsed
      const hostName  = profile.host_name || 'there'

      const emailRes = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${resendApiKey}`,
        },
        body: JSON.stringify({
          from: 'Rami from CohostAI <onboarding@resend.dev>',
          to: profile.gmail_email,
          subject: `You have ${remaining} free AI draft${remaining === 1 ? '' : 's'} left`,
          html: `
            <div style="font-family:Inter,sans-serif;max-width:480px;margin:0 auto;padding:24px">
              <div style="background:#5B4FE8;border-radius:12px;padding:4px 12px;display:inline-block;margin-bottom:24px">
                <span style="color:white;font-size:13px;font-weight:600">CohostAI</span>
              </div>
              <h2 style="font-size:18px;font-weight:600;color:#0F172A;margin:0 0 8px">
                You have ${remaining} free AI draft${remaining === 1 ? '' : 's'} left
              </h2>
              <p style="font-size:14px;color:#64748B;margin:0 0 16px;line-height:1.6">
                Hi ${hostName}, you've used ${draftsUsed} of your 20 free AI drafts. Once you hit 20, you'll need a plan to keep generating replies.
              </p>
              <p style="font-size:14px;color:#64748B;margin:0 0 20px;line-height:1.6">
                Plans start at just &#8362;29/month. Upgrade now so you're never stuck mid-conversation.
              </p>
              <a href="${settingsUrl}" style="display:inline-block;background:#5B4FE8;color:white;font-size:14px;font-weight:600;padding:10px 20px;border-radius:10px;text-decoration:none">
                See plans
              </a>
              <p style="font-size:12px;color:#94A3B8;margin-top:24px">
                Questions? Reply to this email, happy to help.<br/>Rami
              </p>
            </div>
          `,
        }),
      })

      if (!emailRes.ok) {
        const errBody = await emailRes.text()
        console.error(`check-trial-expiry: Resend error for ${profile.gmail_email}`, errBody)
      } else {
        console.log(`check-trial-expiry: warning sent to ${profile.gmail_email} (${draftsUsed}/${TRIAL_LIMIT} used)`)
        notified++
      }
    }

    return new Response(JSON.stringify({ notified }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  } catch (err) {
    console.error('check-trial-expiry error:', err)
    return new Response('ok', { status: 200 })
  }
})
