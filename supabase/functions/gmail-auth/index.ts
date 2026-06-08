// Redirects the user to Google OAuth. Called from settings.html connectGmail().
// URL: /functions/v1/gmail-auth?user_id=<uuid>

Deno.serve(async (req) => {
  const url = new URL(req.url)
  const userId = url.searchParams.get('user_id')

  if (!userId) {
    return new Response('Missing user_id', { status: 400 })
  }

  const clientId = Deno.env.get('GOOGLE_CLIENT_ID')
  if (!clientId) {
    return new Response('GOOGLE_CLIENT_ID not configured', { status: 500 })
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const callbackUrl = `${supabaseUrl}/functions/v1/gmail-auth-callback`

  const scopes = [
    'https://www.googleapis.com/auth/gmail.readonly',
    'https://www.googleapis.com/auth/gmail.send',
  ].join(' ')

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: callbackUrl,
    response_type: 'code',
    scope: scopes,
    access_type: 'offline',
    prompt: 'consent',
    state: userId,
  })

  return Response.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`, 302)
})
