// Minimal Sentry error reporter for Deno edge functions.
// No SDK needed — posts directly to Sentry's store API via fetch.
//
// Setup: add SENTRY_DSN to your Supabase Edge Function secrets.
// Get DSN from: sentry.io → Project → Settings → Client Keys

export async function captureException(err: unknown, context?: Record<string, unknown>): Promise<void> {
  const dsn = Deno.env.get('SENTRY_DSN')
  if (!dsn) return

  try {
    // Parse DSN: https://<key>@<host>/sentry.io/<project_id>
    const url = new URL(dsn)
    const projectId = url.pathname.replace('/', '')
    const storeUrl = `${url.protocol}//${url.host}/api/${projectId}/store/`
    const authHeader = `Sentry sentry_version=7, sentry_key=${url.username}`

    const message = err instanceof Error ? err.message : String(err)
    const stack = err instanceof Error ? err.stack : undefined

    const envelope = {
      event_id: crypto.randomUUID().replace(/-/g, ''),
      timestamp: new Date().toISOString(),
      platform: 'javascript',
      level: 'error',
      exception: {
        values: [{
          type: err instanceof Error ? err.constructor.name : 'Error',
          value: message,
          stacktrace: stack ? {
            frames: stack.split('\n').slice(1).map(line => ({ filename: line.trim() }))
          } : undefined,
        }],
      },
      extra: context,
    }

    await fetch(storeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sentry-Auth': authHeader,
      },
      body: JSON.stringify(envelope),
    })
  } catch {
    // Never let Sentry reporting break the main flow
  }
}
