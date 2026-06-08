import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// Triggered by a Supabase Database Webhook on the `conversations` table (INSERT or UPDATE)
// when status becomes 'new'. Sends an email to the host via Resend.

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('ok', { status: 200 })

  try {
    const payload = await req.json()

    // Supabase webhook sends { type, table, record, old_record }
    const record = payload?.record
    if (!record) return new Response('ok', { status: 200 })

    // Only notify on new actionable conversations (not notifications, not archived)
    if (record.status !== 'new') return new Response('ok', { status: 200 })

    // On UPDATE, only fire if it just became 'new' (was 'sent' before, i.e. guest replied)
    // On INSERT, always fire for new conversations
    if (payload.type === 'UPDATE') {
      const oldStatus = payload.old_record?.status
      if (oldStatus === 'new') {
        // Already notified for this conversation — skip to avoid spam
        return new Response('ok', { status: 200 })
      }
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    )

    // Fetch host email
    const { data: profile } = await supabase
      .from('profiles')
      .select('gmail_email, host_name')
      .eq('id', record.user_id)
      .single()

    if (!profile?.gmail_email) return new Response('ok', { status: 200 })

    const guestName = record.guest_name || 'A guest'
    const platform = record.platform === 'airbnb' ? 'Airbnb' : 'Booking.com'
    const preview = record.last_message_preview || ''
    const hostName = profile.host_name || 'there'

    const appUrl = Deno.env.get('APP_URL') || 'https://cohostai.net'
    const inboxLink = `${appUrl}/inbox.html`

    const resendApiKey = Deno.env.get('RESEND_API_KEY')
    if (!resendApiKey) {
      console.error('notify-new-message: RESEND_API_KEY not set')
      return new Response('ok', { status: 200 })
    }

    const emailRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${resendApiKey}`,
      },
      body: JSON.stringify({
        from: 'CohostAI <onboarding@resend.dev>',
        to: profile.gmail_email,
        subject: `New message from ${guestName} on ${platform}`,
        html: `
          <div style="font-family:Inter,sans-serif;max-width:480px;margin:0 auto;padding:24px">
            <div style="background:#5B4FE8;border-radius:12px;padding:4px 12px;display:inline-block;margin-bottom:20px">
              <span style="color:white;font-size:13px;font-weight:600">CohostAI</span>
            </div>
            <h2 style="font-size:18px;font-weight:600;color:#0F172A;margin:0 0 8px">
              New message from ${guestName}
            </h2>
            <p style="font-size:14px;color:#64748B;margin:0 0 16px">
              Via ${platform}
            </p>
            ${preview ? `
            <div style="background:#F8F9FF;border:1px solid #E2E8F0;border-radius:10px;padding:14px 16px;margin-bottom:20px">
              <p style="font-size:14px;color:#0F172A;margin:0;line-height:1.6">"${preview}"</p>
            </div>` : ''}
            <a href="${inboxLink}" style="display:inline-block;background:#5B4FE8;color:white;font-size:14px;font-weight:600;padding:10px 20px;border-radius:10px;text-decoration:none">
              Reply in CohostAI →
            </a>
            <p style="font-size:12px;color:#94A3B8;margin-top:24px">
              You're receiving this because you have new guest messages in your CohostAI inbox.
            </p>
          </div>
        `,
      }),
    })

    if (!emailRes.ok) {
      const errBody = await emailRes.text()
      console.error('notify-new-message: Resend error', errBody)
    } else {
      console.log(`notify-new-message: sent to ${profile.gmail_email} for conv ${record.id}`)
    }

    return new Response('ok', { status: 200 })
  } catch (err) {
    console.error('notify-new-message error:', err)
    return new Response('ok', { status: 200 })
  }
})
