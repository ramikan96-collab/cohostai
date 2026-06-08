import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = 20000): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

async function refreshAccessToken(refreshToken: string): Promise<{ access_token: string; expiry: number }> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: Deno.env.get('GOOGLE_CLIENT_ID')!,
      client_secret: Deno.env.get('GOOGLE_CLIENT_SECRET')!,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error_description || 'Token refresh failed')
  return {
    access_token: data.access_token,
    expiry: Date.now() + data.expires_in * 1000,
  }
}

function encodeBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str)
  let binary = ''
  bytes.forEach(b => binary += String.fromCharCode(b))
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing authorization header' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: authHeader } } }
    )

    const { data: { user }, error: userError } = await supabase.auth.getUser()
    if (userError || !user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const { conversation_id, content } = await req.json()
    if (!conversation_id || !content) {
      return new Response(JSON.stringify({ error: 'conversation_id and content are required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // ── Fetch conversation ────────────────────────────────────
    const { data: conversation, error: convError } = await supabase
      .from('conversations')
      .select('*')
      .eq('id', conversation_id)
      .eq('user_id', user.id)
      .single()

    if (convError || !conversation) {
      return new Response(JSON.stringify({ error: 'Conversation not found' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    if (!conversation.gmail_thread_id) {
      return new Response(JSON.stringify({ error: 'No Gmail thread linked to this conversation' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // ── Fetch host profile (tokens) ───────────────────────────
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .single()

    if (profileError || !profile?.gmail_refresh_token) {
      return new Response(JSON.stringify({ error: 'Gmail not connected' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    // ── Refresh token if expired ──────────────────────────────
    let accessToken = profile.gmail_access_token
    if (!accessToken || Date.now() > (profile.gmail_token_expiry || 0) - 60000) {
      const refreshed = await refreshAccessToken(profile.gmail_refresh_token)
      accessToken = refreshed.access_token
      await supabase.from('profiles').update({
        gmail_access_token: refreshed.access_token,
        gmail_token_expiry: refreshed.expiry,
      }).eq('id', user.id)
    }

    // ── Get thread to find Reply-To / Message-ID headers ─────
    const threadRes = await fetchWithTimeout(
      `https://gmail.googleapis.com/gmail/v1/users/me/threads/${conversation.gmail_thread_id}?format=metadata&metadataHeaders=Message-ID&metadataHeaders=References&metadataHeaders=Reply-To&metadataHeaders=From&metadataHeaders=Subject`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    )
    const threadData = await threadRes.json()
    if (!threadRes.ok) throw new Error(threadData.error?.message || 'Failed to fetch Gmail thread')

    const threadMessages = threadData.messages || []
    if (threadMessages.length === 0) {
      throw new Error('No messages found in thread')
    }

    const firstMsg = threadMessages[0]
    const lastMsg = threadMessages[threadMessages.length - 1]

    const firstHeaders: Record<string, string> = {}
    for (const h of firstMsg?.payload?.headers || []) {
      firstHeaders[h.name.toLowerCase()] = h.value
    }

    const lastHeaders: Record<string, string> = {}
    for (const h of lastMsg?.payload?.headers || []) {
      lastHeaders[h.name.toLowerCase()] = h.value
    }

    const messageId = lastHeaders['message-id'] || ''
    const references = lastHeaders['references'] || firstHeaders['references'] || ''
    // Airbnb reply-to tokens are unique per email and expire — always use the last message's
    // reply-to so we send to the freshest token, not the stale one from the first email.
    const replyTo = lastHeaders['reply-to'] || lastHeaders['from']
      || firstHeaders['reply-to'] || firstHeaders['from'] || ''

    if (!replyTo) {
      throw new Error('Could not find reply-to address in original email')
    }

    const originalSubject = firstHeaders['subject'] || ''
    const replySubject = originalSubject
      ? (originalSubject.startsWith('Re:') ? originalSubject : `Re: ${originalSubject}`)
      : `Re: ${conversation.guest_name || 'Guest'}`

    // ── Build RFC 2822 email ──────────────────────────────────
    const fromEmail = profile.gmail_email || user.email || ''
    const fromName = profile.host_name || fromEmail
    const newRefs = references ? `${references} ${messageId}` : messageId

    const emailLines = [
      `From: ${fromName} <${fromEmail}>`,
      `To: ${replyTo}`,
      `Subject: ${replySubject}`,
      `In-Reply-To: ${messageId}`,
      `References: ${newRefs}`,
      `Content-Type: text/plain; charset=UTF-8`,
      ``,
      content,
    ]
    const rawEmail = encodeBase64Url(emailLines.join('\r\n'))

    // ── Send via Gmail API ────────────────────────────────────
    const sendRes = await fetchWithTimeout(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/send`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          raw: rawEmail,
          threadId: conversation.gmail_thread_id,
        }),
      }
    )
    const sendData = await sendRes.json()
    if (!sendRes.ok) throw new Error(sendData.error?.message || 'Gmail send failed')

    // ── Delete draft, save sent message ──────────────────────
    await supabase.from('messages').delete()
      .eq('conversation_id', conversation_id)
      .eq('role', 'draft')

    await supabase.from('messages').insert({
      conversation_id,
      user_id: user.id,
      role: 'host',
      content,
      gmail_message_id: sendData.id,
      created_at: new Date().toISOString(),
    })

    // ── Update conversation ───────────────────────────────────
    await supabase.from('conversations').update({
      status: 'sent',
      last_message_at: new Date().toISOString(),
      last_message_preview: `[You]: ${content.slice(0, 100)}`,
      updated_at: new Date().toISOString(),
    }).eq('id', conversation_id)

    return new Response(JSON.stringify({ success: true, gmail_message_id: sendData.id }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })

  } catch (err) {
    console.error('send-reply error:', err)
    return new Response(JSON.stringify({ error: err.message || 'Internal server error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
