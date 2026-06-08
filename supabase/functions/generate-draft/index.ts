// ============================================================
// CONFIGURE YOUR LLM HERE — change these 3 lines only
// ============================================================

const PROVIDER     = 'groq'
const MODEL        = 'llama-3.3-70b-versatile'
const API_KEY_NAME = 'GROQ_API_KEY'

// ============================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

async function captureException(err: unknown, context?: Record<string, unknown>): Promise<void> {
  const dsn = Deno.env.get('SENTRY_DSN')
  if (!dsn) return
  try {
    const url = new URL(dsn)
    const projectId = url.pathname.replace('/', '')
    const storeUrl = `${url.protocol}//${url.host}/api/${projectId}/store/`
    const authHeader = `Sentry sentry_version=7, sentry_key=${url.username}`
    await fetch(storeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Sentry-Auth': authHeader },
      body: JSON.stringify({
        event_id: crypto.randomUUID().replace(/-/g, ''),
        timestamp: new Date().toISOString(),
        platform: 'javascript',
        level: 'error',
        exception: { values: [{ type: err instanceof Error ? err.constructor.name : 'Error', value: err instanceof Error ? err.message : String(err) }] },
        extra: context,
      }),
    })
  } catch { /* never break the main flow */ }
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

// Plan limits (AI drafts per billing cycle)
const PLAN_LIMITS: Record<string, number> = {
  trial:      20,
  starter:   100,
  host:      300,
  manager:   600,
  enterprise: Infinity,
}

async function callLLM(apiKey: string, systemPrompt: string, userMessage: string): Promise<string> {
  const endpoints: Record<string, string> = {
    openai:    'https://api.openai.com/v1',
    deepseek:  'https://api.deepseek.com/v1',
    groq:      'https://api.groq.com/openai/v1',
    gemini:    'https://generativelanguage.googleapis.com/v1beta/openai/',
    anthropic: 'https://api.anthropic.com/v1',
  }

  const baseURL = endpoints[PROVIDER] || endpoints['openai']

  const headers: Record<string, string> = {
    'Authorization': `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  }
  if (PROVIDER === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01'
  }

  const res = await fetch(`${baseURL}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 1024,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user',   content: userMessage },
      ],
    }),
  })

  const data = await res.json()
  if (!res.ok) {
    console.error(`${PROVIDER} Error:`, data)
    throw new Error(data.error?.message || `${PROVIDER} API error`)
  }

  return data.choices[0].message.content
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    // Auth
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing authorization header' }), {
        status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } }
    )

    // Service-role client — used only for usage_logs (bypasses RLS safely)
    const adminSupabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    )

    const { data: { user }, error: userError } = await supabase.auth.getUser()
    if (userError || !user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // Input
    const { conversation_id, context } = await req.json()
    if (!conversation_id) {
      return new Response(JSON.stringify({ error: 'conversation_id is required' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // Fetch profile
    const { data: profile } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .single()

    // Quota enforcement
    const plan         = profile?.plan || 'trial'
    const trialEndsAt  = profile?.trial_ends_at ? new Date(profile.trial_ends_at) : null
    const billingStart = profile?.billing_cycle_start || new Date().toISOString().split('T')[0]
    const limit        = PLAN_LIMITS[plan] ?? PLAN_LIMITS['trial']

    // Count drafts and enforce limit (skip for enterprise/unlimited)
    if (limit !== Infinity) {
      let countQuery = adminSupabase
        .from('usage_logs')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .eq('event_type', 'draft')

      // Trial counts all-time drafts; paid plans count from billing cycle start
      if (plan !== 'trial') {
        countQuery = countQuery.gte('created_at', billingStart)
      }

      const { count, error: countError } = await countQuery

      if (countError) {
        console.error('Usage count error:', countError)
      } else if ((count ?? 0) >= limit) {
        return new Response(JSON.stringify({
          error: 'limit_reached',
          message: `You've used all ${limit} AI drafts for this ${plan === 'trial' ? 'trial' : 'billing period'}. Upgrade to continue.`,
          used: count,
          limit,
        }), {
          status: 402, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
      }
    }

    // Fetch conversation
    const { data: conversation, error: convError } = await supabase
      .from('conversations')
      .select('*')
      .eq('id', conversation_id)
      .eq('user_id', user.id)
      .single()

    if (convError || !conversation) {
      return new Response(JSON.stringify({ error: 'Conversation not found' }), {
        status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // Fetch messages
    const { data: messages, error: msgError } = await supabase
      .from('messages')
      .select('*')
      .eq('conversation_id', conversation_id)
      .order('created_at', { ascending: true })
      .limit(20)

    if (msgError) {
      return new Response(JSON.stringify({ error: 'Failed to fetch messages' }), {
        status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // Fetch property context
    let propertyContext = ''
    if (conversation.property_id) {
      const { data: property } = await supabase
        .from('properties')
        .select('*')
        .eq('id', conversation.property_id)
        .eq('user_id', user.id)
        .single()

      if (property) {
        const parts: string[] = []

        // Use the listing title the guest sees on the platform, not the internal name.
        // conversation.property_name is set from the email subject when the conversation is created.
        // Fall back to the listing title stored on the property, then the internal name.
        const listingName =
          conversation.property_name ||
          (conversation.platform === 'airbnb' ? property.airbnb_listing_title : property.booking_listing_title) ||
          property.name ||
          ''
        if (listingName)             parts.push(`Property name: ${listingName}\n`)
        if (property.check_in_time)  parts.push(`Check-in time: ${property.check_in_time}\n`)
        if (property.check_out_time) parts.push(`Check-out time: ${property.check_out_time}\n`)
        if (property.wifi_name)      parts.push(`WiFi name: ${property.wifi_name}\n`)
        if (property.wifi_password)  parts.push(`WiFi password: ${property.wifi_password}\n`)
        if (property.parking_info)   parts.push(`Parking: ${property.parking_info}\n`)
        if (property.house_rules)    parts.push(`House rules: ${property.house_rules}\n`)
        if (property.extra_info)     parts.push(`Additional info: ${property.extra_info}\n`)
        propertyContext = parts.join('')
      }
    }

    // Build conversation history
    const messageHistory = (messages || [])
      .filter(m => m.role !== 'draft' && m.role !== 'system')
      .map(m => {
        const role = m.role === 'host' ? 'Host' : 'Guest'
        return `${role}: ${m.content}\n`
      })
      .join('')

    // Build system prompt
    const hostName     = profile?.host_name     || 'the host'
    const language     = profile?.language_pref || ''
    const masterPrompt = profile?.master_prompt || 'Be warm, professional, and helpful. Keep replies concise and friendly.'
    const signature    = profile?.signature     || ''

    const guestName = conversation.guest_name || ''
    let systemPrompt = `You are an AI assistant helping ${hostName}, a short-term rental host, reply to guests. ${masterPrompt}\n`
    if (guestName) systemPrompt += `The guest's name is ${guestName}.\n`

    if (language) {
      systemPrompt += `Your reply must be in ${language}.\n`
    }
    if (propertyContext) {
      systemPrompt += `Property information:\n${propertyContext}\n`
    }
    if (signature) {
      systemPrompt += `Always end your reply with exactly this signature: ${signature}\n`
    }

    systemPrompt += `Write only the reply text. Do not include a subject line, do not address yourself, do not add any meta-commentary.`

    // Build user message
    let userMessage = `Here is the conversation so far:\n${messageHistory}\n`

    if (context && context.trim()) {
      userMessage += `Additional context from the host (use this when writing the reply): ${context.trim()}\n`
    }

    userMessage += `Now write a reply from ${hostName} to the guest.`

    // Call LLM
    const apiKey = Deno.env.get(API_KEY_NAME)
    if (!apiKey) {
      return new Response(JSON.stringify({ error: `Secret ${API_KEY_NAME} not set in Supabase` }), {
        status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const draftContent = await callLLM(apiKey, systemPrompt, userMessage)

    // Delete existing draft, save new one
    await supabase
      .from('messages')
      .delete()
      .eq('conversation_id', conversation_id)
      .eq('role', 'draft')

    const { data: savedDraft, error: saveError } = await supabase
      .from('messages')
      .insert({
        conversation_id,
        user_id:    user.id,
        role:       'draft',
        content:    draftContent,
        created_at: new Date().toISOString(),
      })
      .select()
      .single()

    if (saveError) {
      return new Response(JSON.stringify({ error: 'Failed to save draft' }), {
        status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // Log usage (admin client — bypasses RLS)
    const { error: logError } = await adminSupabase
      .from('usage_logs')
      .insert({
        user_id:    user.id,
        event_type: 'draft',
        created_at: new Date().toISOString(),
      })
    if (logError) console.error('Failed to log usage:', logError)

    // Update conversation status
    await supabase
      .from('conversations')
      .update({ status: 'draft_ready', updated_at: new Date().toISOString() })
      .eq('id', conversation_id)

    return new Response(JSON.stringify({ draft: savedDraft }), {
      status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })

  } catch (err) {
    console.error('generate-draft error:', err)
    await captureException(err)
    return new Response(JSON.stringify({ error: err.message || 'Internal server error' }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
