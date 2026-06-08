import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// Triggered by a Supabase Auth webhook on user.created event.
// Sends a welcome + onboarding email via Resend.

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('ok', { status: 200 })

  try {
    const payload = await req.json()

    // Supabase Auth webhook payload: { type: 'INSERT', table: 'users', record: { id, email, ... } }
    const userRecord = payload?.record
    if (!userRecord?.email) return new Response('ok', { status: 200 })

    const resendApiKey = Deno.env.get('RESEND_API_KEY')
    if (!resendApiKey) {
      console.error('send-welcome-email: RESEND_API_KEY not set')
      return new Response('ok', { status: 200 })
    }

    const appUrl = Deno.env.get('APP_URL') || 'https://cohostai.net'
    const settingsLink = `${appUrl}/settings.html`
    const propertiesLink = `${appUrl}/properties.html`

    const emailRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${resendApiKey}`,
      },
      body: JSON.stringify({
        from: 'Rami from CohostAI <onboarding@resend.dev>',
        to: userRecord.email,
        subject: 'Welcome to CohostAI — 3 steps to get started',
        html: `
          <div style="font-family:Inter,sans-serif;max-width:480px;margin:0 auto;padding:24px">
            <div style="background:#5B4FE8;border-radius:12px;padding:4px 12px;display:inline-block;margin-bottom:24px">
              <span style="color:white;font-size:13px;font-weight:600">CohostAI</span>
            </div>
            <h1 style="font-size:22px;font-weight:700;color:#0F172A;margin:0 0 8px">
              Welcome to CohostAI 👋
            </h1>
            <p style="font-size:15px;color:#64748B;margin:0 0 24px;line-height:1.6">
              You have 20 free AI drafts to get started. Here's how to get your first reply in under 5 minutes:
            </p>

            <div style="margin-bottom:16px;display:flex;align-items:flex-start;gap:12px">
              <div style="background:#5B4FE8;color:white;border-radius:50%;width:24px;height:24px;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;flex-shrink:0">1</div>
              <div>
                <p style="font-size:14px;font-weight:600;color:#0F172A;margin:0 0 2px">Connect your Gmail</p>
                <p style="font-size:13px;color:#64748B;margin:0">CohostAI reads Airbnb and Booking.com emails directly from your inbox.</p>
                <a href="${settingsLink}" style="font-size:13px;color:#5B4FE8;font-weight:600">Go to Settings →</a>
              </div>
            </div>

            <div style="margin-bottom:16px;display:flex;align-items:flex-start;gap:12px">
              <div style="background:#E2E8F0;color:#64748B;border-radius:50%;width:24px;height:24px;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;flex-shrink:0">2</div>
              <div>
                <p style="font-size:14px;font-weight:600;color:#0F172A;margin:0 0 2px">Add your properties</p>
                <p style="font-size:13px;color:#64748B;margin:0">Add the exact listing title from Airbnb/Booking.com so messages get matched correctly.</p>
                <a href="${propertiesLink}" style="font-size:13px;color:#5B4FE8;font-weight:600">Add a property →</a>
              </div>
            </div>

            <div style="margin-bottom:28px;display:flex;align-items:flex-start;gap:12px">
              <div style="background:#E2E8F0;color:#64748B;border-radius:50%;width:24px;height:24px;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;flex-shrink:0">3</div>
              <div>
                <p style="font-size:14px;font-weight:600;color:#0F172A;margin:0 0 2px">Wait for a guest message</p>
                <p style="font-size:13px;color:#64748B;margin:0">The next time Airbnb or Booking.com emails you, it'll appear in your inbox with an AI draft ready.</p>
              </div>
            </div>

            <p style="font-size:13px;color:#64748B;line-height:1.6;border-top:1px solid #E2E8F0;padding-top:16px;margin:0">
              Questions? Just reply to this email — I read every one.<br/>
              — Rami, CohostAI
            </p>
          </div>
        `,
      }),
    })

    if (!emailRes.ok) {
      const errBody = await emailRes.text()
      console.error('send-welcome-email: Resend error', errBody)
    } else {
      console.log(`send-welcome-email: sent to ${userRecord.email}`)
    }

    return new Response('ok', { status: 200 })
  } catch (err) {
    console.error('send-welcome-email error:', err)
    return new Response('ok', { status: 200 })
  }
})
