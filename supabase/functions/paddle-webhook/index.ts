import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// Maps both sandbox and live Paddle price IDs to internal plan names
const PRICE_TO_PLAN: Record<string, string> = {
  // Sandbox prices
  'pri_01krh0sm3b84me5dtx9a2vza8x': 'starter',
  'pri_01krh0tg7mm1wzkdh29nxfjaj2': 'starter',
  'pri_01krh0v78krr9tet5tjws1wws4': 'host',
  'pri_01krh0w0t9tnv46jrm6rx5xxs4': 'host',
  'pri_01krh0x74g7fgbnrgbb94arpda': 'manager',
  'pri_01krh0z01qhewv62y36xsgs859': 'manager',
  // Live prices
  'pri_01krgy40hb1fexhrchw7ayngbt': 'starter',
  'pri_01krgy56evs3rvexh3t4jbwwqc': 'starter',
  'pri_01krgyd8bye3r1r6vw5vf1wb34': 'host',
  'pri_01krgyend5wpskgfd91wjk36c4': 'host',
  'pri_01krgyfxwpb7m9svs7eq5q9x84': 'manager',
  'pri_01krgyh1b50hcb4vf15apz2rwm': 'manager',
}

async function verifySignature(body: string, header: string, secret: string): Promise<boolean> {
  const parts: Record<string, string> = {}
  header.split(';').forEach(p => {
    const [k, ...rest] = p.split('=')
    parts[k] = rest.join('=')
  })
  if (!parts.ts || !parts.h1) return false

  const payload = `${parts.ts}:${body}`
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const sig     = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload))
  const computed = Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('')
  return computed === parts.h1
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('ok', { status: 200 })

  const webhookSecret = Deno.env.get('PADDLE_WEBHOOK_SECRET')
  if (!webhookSecret) {
    console.error('paddle-webhook: PADDLE_WEBHOOK_SECRET not set')
    return new Response('error', { status: 500 })
  }

  const signatureHeader = req.headers.get('Paddle-Signature') || ''
  const body            = await req.text()

  const valid = await verifySignature(body, signatureHeader, webhookSecret)
  if (!valid) {
    console.error('paddle-webhook: invalid signature')
    return new Response('invalid signature', { status: 401 })
  }

  let event: any
  try {
    event = JSON.parse(body)
  } catch {
    return new Response('invalid json', { status: 400 })
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  )

  const { event_type, data } = event
  console.log(`paddle-webhook: received ${event_type}`)

  // user_id is passed as custom_data when opening Paddle checkout from the frontend
  const userId = data?.custom_data?.user_id

  if (event_type === 'subscription.activated') {
    if (!userId) {
      console.error('paddle-webhook: no user_id in custom_data for subscription.activated')
      return new Response('ok', { status: 200 })
    }

    const priceId = data.items?.[0]?.price?.id
    const plan    = PRICE_TO_PLAN[priceId] || 'starter'

    const { error } = await supabase.from('profiles').update({
      plan,
      paddle_customer_id:    data.customer_id,
      paddle_subscription_id: data.id,
      subscription_status:   'active',
      billing_cycle_start:   new Date().toISOString().split('T')[0],
    }).eq('id', userId)

    if (error) console.error('paddle-webhook: DB update error on activated', error)
    else console.log(`paddle-webhook: activated ${plan} for user ${userId}`)
  }

  else if (event_type === 'subscription.updated') {
    if (data.status === 'canceled') {
      const { error } = await supabase.from('profiles').update({
        plan:                   'trial',
        subscription_status:    'cancelled',
        paddle_subscription_id: null,
      }).eq('paddle_subscription_id', data.id)

      if (error) console.error('paddle-webhook: DB update error on updated+canceled', error)
      else console.log(`paddle-webhook: canceled via updated for subscription ${data.id}`)
    } else {
      const priceId = data.items?.[0]?.price?.id
      const plan    = PRICE_TO_PLAN[priceId]
      if (!plan) return new Response('ok', { status: 200 })

      const { error } = await supabase.from('profiles').update({
        plan,
        subscription_status: 'active',
      }).eq('paddle_subscription_id', data.id)

      if (error) console.error('paddle-webhook: DB update error on updated', error)
      else console.log(`paddle-webhook: updated to ${plan} for subscription ${data.id}`)
    }
  }

  else if (event_type === 'subscription.cancelled' || event_type === 'subscription.canceled') {
    const { error } = await supabase.from('profiles').update({
      plan:                  'trial',
      subscription_status:   'cancelled',
      paddle_subscription_id: null,
    }).eq('paddle_subscription_id', data.id)

    if (error) console.error('paddle-webhook: DB update error on cancelled', error)
    else console.log(`paddle-webhook: cancelled subscription ${data.id}`)
  }

  else if (event_type === 'subscription.payment_failed' || event_type === 'subscription.past_due') {
    const { error } = await supabase.from('profiles').update({
      subscription_status: 'past_due',
    }).eq('paddle_subscription_id', data.id)

    if (error) console.error('paddle-webhook: DB update error on payment_failed', error)
    else console.log(`paddle-webhook: payment failed for subscription ${data.id}`)
  }

  return new Response(JSON.stringify({ received: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
})
