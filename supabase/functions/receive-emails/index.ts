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

// ─── Helpers ────────────────────────────────────────────────────────────────

async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = 20000): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

function decodeBase64Url(str: string): string {
  const base64 = str.replace(/-/g, '+').replace(/_/g, '/')
  const padded = base64 + '=='.slice((base64.length + 3) % 4 === 0 ? 4 : (base64.length + 3) % 4)
  const bytes = Uint8Array.from(atob(padded), c => c.charCodeAt(0))
  return new TextDecoder('utf-8').decode(bytes)
}

function getHeader(headers: any[], name: string): string {
  return headers?.find((h: any) => h.name.toLowerCase() === name.toLowerCase())?.value || ''
}

function extractEmailBody(payload: any): string {
  if (!payload) return ''
  const tryDecode = (data: string) => { try { return decodeBase64Url(data) } catch { return '' } }
  if (payload.body?.data) return tryDecode(payload.body.data)
  if (payload.parts) {
    for (const part of payload.parts) {
      if (part.mimeType === 'text/plain' && part.body?.data) return tryDecode(part.body.data)
    }
    for (const part of payload.parts) {
      const nested = extractEmailBody(part)
      if (nested) return nested
    }
  }
  return ''
}

// Remove any line whose trimmed content exactly equals the guest name (case-insensitive).
// Airbnb repeats the guest name before and after each message block in thread emails.
function stripGuestNameLines(text: string, guestName: string): string {
  if (!guestName || !text) return text
  const nameLower = guestName.toLowerCase()
  return text.split('\n').filter(line => line.trim().toLowerCase() !== nameLower).join('\n').trim()
}

// keepOriginal=false → keep the translated (English) version before the marker
// keepOriginal=true  → keep the original-language version after the marker
function stripAutoTranslation(text: string, keepOriginal = false): string {
  const marker = /automatically translated from original message:/i
  const idx = text.search(marker)
  if (idx === -1) return text.trim()
  return keepOriginal
    ? text.slice(idx).replace(marker, '').trim()
    : text.slice(0, idx).trim()
}

function parseDateStr(raw: string, referenceYear: number): Date | null {
  if (!raw) return null
  const months: Record<string, number> = {
    jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
    jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
  }
  const m = raw.trim().match(/^([A-Za-z]+)\s+(\d+)$/)
  if (!m) return null
  const month = months[m[1].toLowerCase().slice(0, 3)]
  if (month === undefined) return null
  const day = parseInt(m[2])
  const date = new Date(referenceYear, month, day)
  if (Date.now() - date.getTime() > 14 * 24 * 60 * 60 * 1000) {
    date.setFullYear(referenceYear + 1)
  }
  return date
}

// ─── Airbnb parser ──────────────────────────────────────────────────────────

function parseAirbnbEmail(subject: string, body: string, languagePref: string): {
  type: 'actionable' | 'notification' | 'skip'
  guestName: string
  checkIn: Date | null
  checkOut: Date | null
  propertyTitle: string
  messageTexts: string[]
  systemMessage: string
  overrideStatus: string | undefined
} {
  const result = {
    type: 'skip' as any,
    guestName: '',
    checkIn: null as Date | null,
    checkOut: null as Date | null,
    propertyTitle: '',
    messageTexts: [] as string[],
    systemMessage: '',
    overrideStatus: undefined as string | undefined,
  }

  // ── Hard skips (billing / noise) ─────────────────────────────────────────
  if (/payout|tax form|your earnings|invoice/i.test(subject)) return result
  if (/your reservation change was accepted/i.test(subject)) return result
  if (/same.day inquiry/i.test(subject)) return result
  // "Last chance to review X" / "Write a review for X" = Airbnb prompting host to write a review
  // Not useful as an inbox item — host goes to Airbnb directly for this
  if (/chance to review|write a review for/i.test(subject)) return result
  if (/^inquiry for\s+/i.test(subject)) return result  // automated mirror — express@ handles the real message

  // ── Classify + system message ─────────────────────────────────────────────
  if (/^pending:/i.test(subject)) {
    result.type = 'notification'
    const pendingName = body.match(/respond to\s+(.+?)[''’]s\s+request/i)
    if (pendingName) result.guestName = pendingName[1].trim()
    if (!result.guestName) {
      const bodyName = body.match(/\n([A-Za-z][a-zA-Z''-]+(?:\s+[A-Za-z][a-zA-Z''-]+)?)\s*\r?\n+(?:\[[^\]]*\]\s*\r?\n+)?Identity verified/i)
      if (bodyName) result.guestName = bodyName[1].trim()
    }
    if (!result.guestName) {
      const subName = subject.match(/^pending:\s+([A-Za-z]{2,20}(?:\s+[A-Za-z]{2,20})?)\s+for\b/i)
      if (subName && !/^(reservation|booking|request|cancellation|check)/i.test(subName[1]))
        result.guestName = subName[1].trim()
    }
    result.systemMessage = result.guestName
      ? `${result.guestName} is requesting pre-approval — respond on Airbnb`
      : 'Pre-approval request — respond on Airbnb'
  } else if (/reminder to write a review/i.test(subject)) {
    result.type = 'notification'
    result.systemMessage = 'Reminder: write a review on Airbnb'
  } else if (/^reminder:/i.test(subject)) {
    result.type = 'notification'
    result.systemMessage = 'Airbnb reminder — respond on Airbnb'
  } else if (/cancellation request/i.test(subject)) {
    result.type = 'notification'
    result.systemMessage = 'Cancellation request received'
  } else if (/^reservation confirmed/i.test(subject)) {
    result.type = 'notification'
    const arrivesMatch = subject.match(/reservation confirmed\s*[-–]\s*(.+?)\s+arrives\s+([A-Za-z]+\s+\d+)/i)
    if (arrivesMatch && !result.guestName) result.guestName = arrivesMatch[1].trim().split(/\s+/)[0]
    if (arrivesMatch) result.checkIn = parseDateStr(arrivesMatch[2], new Date().getFullYear())
    result.systemMessage = 'Reservation confirmed ✓'
    result.overrideStatus = 'booked'
  } else if (/^canceled:/i.test(subject)) {
    result.type = 'notification'
    const canceledGuest = body.match(/your guest\s+([A-Za-z]+(?:\s+[A-Za-z]+)?)\s+had to cancel/i)
    if (canceledGuest) result.guestName = canceledGuest[1].trim()
    result.systemMessage = result.guestName ? `${result.guestName} canceled their reservation ✗` : 'Reservation canceled ✗'
    result.overrideStatus = 'canceled'
  } else if (/left a .+ review|wrote you a review/i.test(subject)) {
    result.type = 'notification'
    const guestInSub = subject.match(/(?:for|from)\s+(.+?)(?:\s*$|\s+on\b)/i)
    const reviewGuest = guestInSub ? guestInSub[1].trim() : result.guestName
    result.systemMessage = reviewGuest
      ? `⭐ ${reviewGuest} left you a review — write yours on Airbnb`
      : '⭐ Guest left you a review — write yours on Airbnb'
    result.overrideStatus = 'review_reminder'
  } else if (/(inquiry|reservation|pre-approval|special offer)/i.test(subject)) {
    result.type = 'actionable'
  } else {
    return result
  }

  // ── Property title + dates from subject ──────────────────────────────────
  // Handles "for [Property], Apr 15 – 16" and "for [Property], May 3 – 14, 2026"
  const year = new Date().getFullYear()
  const dateRangeMatch = subject.match(/(?:,\s*|\bfor\s+)([A-Za-z]+\s+\d+)\s*[–\-]\s*(?:([A-Za-z]+)\s+)?(\d+)/i)
  const propMatch = subject.match(/(?:for|at)\s+(.+?)(?:,\s*[A-Za-z]+\s+\d+|$)/i)
  if (propMatch) result.propertyTitle = propMatch[1].trim()
  if (dateRangeMatch) {
    result.checkIn = parseDateStr(dateRangeMatch[1], year)
    const checkOutMonth = dateRangeMatch[2] || dateRangeMatch[1].split(/\s+/)[0]
    result.checkOut = parseDateStr(`${checkOutMonth} ${dateRangeMatch[3]}`, year)
    // Cross-year fix: if checkout is before checkin (e.g. Dec 28 – Jan 3), bump checkout year
    if (result.checkIn && result.checkOut && result.checkOut < result.checkIn) {
      result.checkOut.setFullYear(result.checkOut.getFullYear() + 1)
    }
  }

  // ── Guest name from body (line immediately before "Booker" label) ─────────
  const lines = body.split('\n').map((l: string) => l.trim())
  const bookerIdx = lines.findIndex((l: string) => /^booker$/i.test(l))
  if (bookerIdx > 0) {
    for (let i = bookerIdx - 1; i >= 0; i--) {
      if (lines[i]) { result.guestName = lines[i]; break }
    }
  }
  if (!result.guestName) {
    const subjectName = subject.match(/from\s+([\S\s]+?)(?:\s*$|\s+for)/i)
    if (subjectName) result.guestName = subjectName[1].trim()
  }

    // ── Extract message text ──────────────────────────────────────────────────
  const footerIdx = body.search(/[\r\n]+(?:Review inquiry|You can also respond|Reply[\r\n]+\[?https?:\/\/)/i)
  const contentSection = footerIdx > -1 ? body.slice(0, footerIdx) : body
  const parts = contentSection.split(/^[ \t]*Booker[ \t]*$/im)
  const keepOriginal = languagePref !== 'English'

  for (let i = 1; i < parts.length; i++) {
    let section = parts[i]
    const hostLabelIdx = section.search(/^[ \t]*(?:Co-?host|Host)[ \t]*$/im)
    if (hostLabelIdx > -1) section = section.slice(0, hostLabelIdx)
    let raw = stripGuestNameLines(section.trim(), result.guestName)
    if (!raw) continue
    const cleaned = stripAutoTranslation(raw, keepOriginal)
    if (cleaned) result.messageTexts.push(cleaned)
  }

  // Fallback: no Booker section found
  if (result.messageTexts.length === 0) {
    // Airbnb CCs cohosts when the host sends a message — body has "Co-host"/"Host" label instead
    // of "Booker". Don't extract host-side text as a guest message.
    const hasHostLabel = /^[ \t]*Co-?host[ \t]*$/im.test(contentSection) ||
                         /^[ \t]*Host[ \t]*$/im.test(contentSection)
    if (!hasHostLabel) {
      const paragraphs = contentSection.split(/\n{2,}/).map((p: string) => p.trim()).filter((p: string) => p.length > 10)
      for (const p of paragraphs) {
        if (!/always communicate|protect.*safety|review inquiry|you can also respond|airbnb\.com/i.test(p)) {
          const cleaned = stripAutoTranslation(stripGuestNameLines(p, result.guestName), keepOriginal)
          if (cleaned) {
            result.messageTexts.push(cleaned)
            // Don't break — collect all valid paragraphs in fallback too
          }
        }
      }
    }
  }

  return result
}

// ─── Booking.com parser ─────────────────────────────────────────────────────

// Parses Booking.com date strings: "Sunday, May 17, 2026", "Sun, May 17, 2026", "12 May 2025"
function parseBookingDate(raw: string): Date | null {
  if (!raw) return null
  const cleaned = raw.replace(/^\w+,\s*/, '').trim()  // strip leading weekday
  const MONTHS: Record<string, number> = {
    jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
    jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
  }
  // "May 17, 2026" or "May 28 2026"
  const m1 = cleaned.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/)
  if (m1) {
    const mo = MONTHS[m1[1].toLowerCase().slice(0, 3)]
    if (mo !== undefined) return new Date(Date.UTC(parseInt(m1[3]), mo, parseInt(m1[2])))
  }
  // "12 May 2025" — day-first format
  const m2 = cleaned.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/)
  if (m2) {
    const mo = MONTHS[m2[2].toLowerCase().slice(0, 3)]
    if (mo !== undefined) return new Date(Date.UTC(parseInt(m2[3]), mo, parseInt(m2[1])))
  }
  return null
}

// Extracts guest message text from a normalized Booking.com email body.
// Works for both Type 1 (request with action buttons) and Type 2 (plain inquiry / thread reply).
function extractBookingMessage(normalizedBody: string): string {
  const lines = normalizedBody.split('\n')

  // Anchor: find the "[Name] said:" line
  const saidIdx = lines.findIndex(l => /\S.+\s+said:\s*$/i.test(l))
  if (saidIdx === -1) return ''

  // Full-line exact stops
  const STOP_EXACT = new Set([
    'accept for free', 'accept with charges', 'subject to availability',
    'not accepted', 'reply', 'reservation details',
    '© copyright booking.com', 'edit preferences',
  ])
  // Prefix stops (line starts with these)
  const STOP_STARTS = [
    'check-in:', 'check-out:', 'guest name:', 'booking number:',
    'property name:', 'total guests:', 'total rooms:',
    '##-', '*booking.com', '© copyright',
  ]

  const msgLines: string[] = []
  for (let i = saidIdx + 1; i < lines.length; i++) {
    const line = lines[i]
    const lower = line.toLowerCase()
    if (
      STOP_EXACT.has(lower) ||
      STOP_STARTS.some(s => lower.startsWith(s)) ||
      /^_{5,}$/.test(line)  // underscore separators between action buttons
    ) break
    msgLines.push(line)
  }

  return msgLines.join('\n').trim()
}

function parseBookingEmail(subject: string, body: string, fromHeader: string): {
  type: 'actionable' | 'notification' | 'skip'
  guestName: string
  checkIn: Date | null
  checkOut: Date | null
  propertyTitle: string
  messageTexts: string[]
} {
  const result = {
    type: 'skip' as any,
    guestName: '',
    checkIn: null as Date | null,
    checkOut: null as Date | null,
    propertyTitle: '',
    messageTexts: [] as string[],
  }

  // Only guest messages have this subject prefix.
  // All noreply@booking.com emails (confirmations, invoices, etc.)
  // are already skipped before this function is called.
  const subjectMatch = /we received this message from (.+)/i.exec(subject)
  if (!subjectMatch) return result

  result.type = 'actionable'

  // Normalize body: trim each line, collapse 3+ blank lines to 2.
  // Booking.com emails have heavy leading whitespace on every line which breaks regex.
  const normalizedBody = body
    .split('\n')
    .map(l => l.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')

  // Guest name — first name only (Booking.com includes full name)
  result.guestName = subjectMatch[1].trim().split(/\s+/)[0]
  if (!result.guestName) {
    const fromMatch = /^(.+?)\s+through\s+booking\.com/i.exec(fromHeader)
    if (fromMatch) result.guestName = fromMatch[1].trim().split(/\s+/)[0]
  }

  // Property name
  const propMatch = normalizedBody.match(/^property(?:\s+name)?[:\s]+([^\n\r]+)/im)
  if (propMatch) result.propertyTitle = propMatch[1].trim()

  // Check-in / check-out dates.
  // Type 1: "Check-in: Sunday, May 17, 2026" (inline)
  // Type 2: "Check-in:\nSun, May 17, 2026"   (next line)
  function pickDateStr(m: RegExpMatchArray | null): string {
    if (!m) return ''
    return (m[1]?.trim() || m[2]?.trim() || '').trim()
  }
  const checkInMatch = normalizedBody.match(/^check-?in:?\s*([^\n]*)(?:\n([^\n]+))?/im)
  const checkOutMatch = normalizedBody.match(/^check-?out:?\s*([^\n]*)(?:\n([^\n]+))?/im)
  if (checkInMatch) result.checkIn = parseBookingDate(pickDateStr(checkInMatch))
  if (checkOutMatch) result.checkOut = parseBookingDate(pickDateStr(checkOutMatch))

  // Guest message text — extracted via "[Name] said:" anchor, stopping before
  // action buttons (Type 1) or Reply/Reservation Details (Type 2).
  const msgText = extractBookingMessage(normalizedBody)
  if (msgText) result.messageTexts = [msgText]

  // Fallback: first substantial paragraph that isn't boilerplate
  if (result.messageTexts.length === 0) {
    const paragraphs = normalizedBody.split(/\n{2,}/).map(p => p.trim()).filter(p => p.length > 20)
    for (const p of paragraphs) {
      if (!/booking\.com|guest name|check-in|check-out|reply to this|copyright|unsubscribe|you have a new message/i.test(p)) {
        result.messageTexts = [p]
        break
      }
    }
  }

  return result
}

// Parses Booking.com system emails (noreply) that represent notable events
// Returns null if the email should be fully skipped (invoices, promos, etc.)
function parseBookingSystemEmail(subject: string, body: string): {
  type: 'notification'
  guestName: string
  propertyTitle: string
  systemMessage: string
  bookingNumber?: string
  checkIn?: Date | null
  checkOut?: Date | null
  overrideStatus?: string
} | null {
  const normalizedBody = body.split('\n').map(l => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n')

  // Shared date helpers reused from parseBookingEmail
  const checkInMatch = normalizedBody.match(/^check-?in:?\s*([^\n]*)(?:\n([^\n]+))?/im)
  const checkOutMatch = normalizedBody.match(/^check-?out:?\s*([^\n]*)(?:\n([^\n]+))?/im)
  function pickDateStr(m: RegExpMatchArray | null): string {
    if (!m) return ''
    return (m[1]?.trim() || m[2]?.trim() || '').trim()
  }
  const checkIn = checkInMatch ? parseBookingDate(pickDateStr(checkInMatch)) : null
  const checkOut = checkOutMatch ? parseBookingDate(pickDateStr(checkOutMatch)) : null

  // New booking (regular or last-minute) — create a booked conversation placeholder
  if (/new\s+(?:last-minute\s+)?booking/i.test(subject)) {
    const numMatch = subject.match(/\((\d+),/)
    const bookingNumber = numMatch?.[1]
    const nameMatch = normalizedBody.match(/guest(?:\s+name)?[:\s]+([^\n\r]+)/i)
    const propMatch = body.match(/^\s*Booking\.com\s+(?!online hotel reservations)(.+?)\s*$/m)
    // Check-in date is embedded in subject: "(6804755934, Thursday, May 28, 2026)"
    const subjectDateMatch = subject.match(/\(\d+,\s*(\w+,\s*[A-Za-z]+\s+\d+,?\s*\d{4})\)/)
    const subjectCheckIn = subjectDateMatch ? parseBookingDate(subjectDateMatch[1]) : null
    return {
      type: 'notification',
      guestName: nameMatch ? nameMatch[1].trim().split(/\s+/)[0] : 'Booking.com Guest',
      propertyTitle: propMatch ? propMatch[1].trim() : '',
      systemMessage: `New booking confirmed ✓${bookingNumber ? ' #' + bookingNumber : ''}`,
      bookingNumber,
      checkIn: checkIn ?? subjectCheckIn,
      checkOut,
      overrideStatus: 'booked',
    }
  }
  // Cancellation — update existing conv if found by booking number, else create new
  if (/cancell?ation|canceled|cancelled|booking.*cancel|cancel.*booking/i.test(subject)) {
    const numMatch = subject.match(/\((\d+),/)
    const bookingNumber = numMatch?.[1]
    const nameMatch = normalizedBody.match(/guest(?:\s+name)?[:\s]+([^\n\r]+)/i)
    const propMatch = body.match(/^\s*Booking\.com\s+(?!online hotel reservations)(.+?)\s*$/m)
    return {
      type: 'notification',
      guestName: nameMatch ? nameMatch[1].trim() : '',
      propertyTitle: propMatch ? propMatch[1].trim() : '',
      systemMessage: 'Reservation canceled ✗',
      bookingNumber,
      checkIn,
      checkOut,
      overrideStatus: 'canceled',
    }
  }
  return null
}

// ─── Token refresh ───────────────────────────────────────────────────────────

async function refreshToken(token: string): Promise<{ access_token: string; expiry: number }> {
  const res = await fetchWithTimeout('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: Deno.env.get('GOOGLE_CLIENT_ID')!,
      client_secret: Deno.env.get('GOOGLE_CLIENT_SECRET')!,
      refresh_token: token,
      grant_type: 'refresh_token',
    }),
  }, 15000)
  const data = await res.json()
  if (!res.ok) throw new Error(data.error_description || 'Token refresh failed')
  return { access_token: data.access_token, expiry: Date.now() + (data.expires_in || 3600) * 1000 }
}

// ─── Main handler ────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })

  try {
    const body = await req.json()
    const messageData = body?.message?.data
    if (!messageData) return new Response('ok', { status: 200 })

    let notification: { emailAddress: string; historyId: number }
    try {
      notification = JSON.parse(decodeBase64Url(messageData))
    } catch {
      return new Response('ok', { status: 200 })
    }

    const { emailAddress, historyId: newHistoryId } = notification
    if (!emailAddress) return new Response('ok', { status: 200 })

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    )

    const { data: profile } = await supabase
      .from('profiles')
      .select('*')
      .eq('gmail_email', emailAddress)
      .single()

    if (!profile?.gmail_refresh_token) return new Response('ok', { status: 200 })

    // Refresh token if expired
    let accessToken = profile.gmail_access_token
    if (!accessToken || Date.now() > (profile.gmail_token_expiry || 0) - 60000) {
      const refreshed = await refreshToken(profile.gmail_refresh_token)
      accessToken = refreshed.access_token
      await supabase.from('profiles').update({
        gmail_access_token: refreshed.access_token,
        gmail_token_expiry: refreshed.expiry,
      }).eq('id', profile.id)
    }

    // Fetch history since last known historyId
    const lastHistoryId = profile.gmail_history_id || String(newHistoryId - 1)
    const historyRes = await fetchWithTimeout(
      `https://gmail.googleapis.com/gmail/v1/users/me/history?startHistoryId=${lastHistoryId}&historyTypes=messageAdded&labelId=INBOX`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    )
    const historyData = await historyRes.json()

    await supabase.from('profiles').update({
      gmail_history_id: String(newHistoryId),
    }).eq('id', profile.id)

    console.log(`[receive-emails] historyId: last=${lastHistoryId} new=${newHistoryId} records=${historyData.history?.length ?? 'null'}`)

    if (!historyData.history) {
      if (historyData.error) console.error(`[receive-emails] Gmail history API error: ${JSON.stringify(historyData.error)}`)
      return new Response('ok', { status: 200 })
    }

    const messageIds: string[] = []
    for (const record of historyData.history) {
      for (const added of record.messagesAdded || []) {
        if (added.message?.id) messageIds.push(added.message.id)
      }
    }

    console.log(`[receive-emails] messageIds found: ${messageIds.length}`)

    const languagePref: string = profile.language_pref || ''

    for (const msgId of messageIds) {
      try {
        const msgRes = await fetchWithTimeout(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${msgId}?format=full`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        )
        const msg = await msgRes.json()
        if (!msgRes.ok) continue

        const headers = msg.payload?.headers || []
        const fromH = getHeader(headers, 'from')
        const subject = getHeader(headers, 'subject')
        const threadId = msg.threadId

        const isAirbnb = /@airbnb\.com/i.test(fromH)
        const isBookingGuest = /@guest\.booking\.com/i.test(fromH)
        // noreply@booking.com and noreply@mailer.booking.com — confirmations, invoices, no reply possible
        const isBookingSystem = /noreply@(mailer\.)?booking\.com/i.test(fromH)

        const bodyText = extractEmailBody(msg.payload)

        console.log(`[receive-emails] msgId=${msgId} from="${fromH}" subject="${subject}" isAirbnb=${isAirbnb} isBookingGuest=${isBookingGuest} isBookingSystem=${isBookingSystem}`)

        if (isBookingSystem) {
          // Most system emails (invoices, promos) are noise — skip them.
          // Cancellations are the exception: create a notification so the host sees it.
          const systemParsed = parseBookingSystemEmail(subject, bodyText)
          if (!systemParsed) continue

          // Dedup: skip if we already stored this message
          const { data: existingSys } = await supabase
            .from('messages')
            .select('id')
            .eq('gmail_message_id', msgId)
            .single()
          if (existingSys) continue

          // Step 1: match by booking number
          let sysConvId: string | null = null
          if (systemParsed.bookingNumber) {
            const { data: existingByNum } = await supabase
              .from('conversations')
              .select('id')
              .eq('user_id', profile.id)
              .eq('platform', 'booking.com')
              .eq('booking_number', systemParsed.bookingNumber)
              .single()
            if (existingByNum) {
              sysConvId = existingByNum.id
              await supabase.from('conversations').update({
                status: systemParsed.overrideStatus || 'new',
                ...(systemParsed.overrideStatus === 'booked' ? { is_booked: true } : {}),
                last_message_at: new Date().toISOString(),
                last_message_preview: systemParsed.systemMessage.slice(0, 100),
                updated_at: new Date().toISOString(),
              }).eq('id', sysConvId)
              console.log(`[receive-emails] system email matched conv ${sysConvId} by booking# ${systemParsed.bookingNumber}`)
            }
          }

          // Step 2: fallback — first-name prefix + check_in date (same-named guest safe)
          if (!sysConvId && systemParsed.guestName && systemParsed.guestName !== 'Booking.com Guest') {
            const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]
            const firstNamePrefix = systemParsed.guestName.split(/\s+/)[0] + '%'
            let sysQuery = supabase
              .from('conversations')
              .select('id')
              .eq('user_id', profile.id)
              .eq('platform', 'booking.com')
              .ilike('guest_name', firstNamePrefix)
              .or(`check_out.is.null,check_out.gte.${sevenDaysAgo}`)
            if (systemParsed.checkIn) {
              sysQuery = sysQuery.eq('check_in', systemParsed.checkIn.toISOString().split('T')[0])
            }
            const { data: fuzzyByName } = await sysQuery.order('last_message_at', { ascending: false }).limit(1).single()
            if (fuzzyByName) {
              sysConvId = fuzzyByName.id
              await supabase.from('conversations').update({
                status: systemParsed.overrideStatus || 'new',
                ...(systemParsed.overrideStatus === 'booked' ? { is_booked: true } : {}),
                last_message_at: new Date().toISOString(),
                last_message_preview: systemParsed.systemMessage.slice(0, 100),
                updated_at: new Date().toISOString(),
              }).eq('id', sysConvId)
              console.log(`[receive-emails] system email matched conv ${sysConvId} by name+date fuzzy`)
            }
          }

          if (!sysConvId) {
            let propertyId: string | null = null
            if (systemParsed.propertyTitle) {
              const { data: matchedProp } = await supabase
                .from('properties')
                .select('id')
                .eq('user_id', profile.id)
                .ilike('booking_listing_title', systemParsed.propertyTitle)
                .single()
              if (matchedProp) propertyId = matchedProp.id
            }
            const { data: sysConv, error: sysInsertErr } = await supabase.from('conversations').insert({
              user_id: profile.id,
              property_id: propertyId,
              property_name: systemParsed.propertyTitle || null,
              guest_name: systemParsed.guestName || 'Guest',
              platform: 'booking.com',
              status: systemParsed.overrideStatus || 'new',
              is_booked: systemParsed.overrideStatus === 'booked',
              booking_number: systemParsed.bookingNumber || null,
              check_in: systemParsed.checkIn ? systemParsed.checkIn.toISOString().split('T')[0] : null,
              check_out: systemParsed.checkOut ? systemParsed.checkOut.toISOString().split('T')[0] : null,
              gmail_thread_id: threadId,
              last_message_at: new Date().toISOString(),
              last_message_preview: systemParsed.systemMessage.slice(0, 100),
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            }).select().single()
            if (sysInsertErr) console.error(`[receive-emails] system conv insert error: ${JSON.stringify(sysInsertErr)}`)
            if (sysConv) sysConvId = sysConv.id
          }

          if (sysConvId) {
            await supabase.from('messages').insert({
              conversation_id: sysConvId,
              user_id: profile.id,
              role: 'system',
              content: systemParsed.systemMessage,
              gmail_message_id: msgId,
              created_at: new Date().toISOString(),
            })
          }
          continue
        }
        if (!isAirbnb && !isBookingGuest) continue

        // Skip if we already stored this message
        const { data: existing } = await supabase
          .from('messages')
          .select('id')
          .eq('gmail_message_id', msgId)
          .single()
        if (existing) {
          console.log(`[receive-emails] dedup skip: msgId=${msgId} already stored`)
          continue
        }

        const parsed = isAirbnb
          ? parseAirbnbEmail(subject, bodyText, languagePref)
          : parseBookingEmail(subject, bodyText, fromH)

        console.log(`[receive-emails] parsed: type=${parsed.type} guest="${parsed.guestName}" msgCount=${parsed.messageTexts.length} body_preview="${bodyText.slice(0, 150).replace(/\n/g, ' ')}"`)

        if (parsed.type === 'skip') continue
        if (parsed.type !== 'notification' && parsed.messageTexts.length === 0) continue
        if (parsed.type === 'notification' && parsed.messageTexts.length === 0 && !parsed.systemMessage) continue

        const lastMsgText = parsed.messageTexts[parsed.messageTexts.length - 1] || ''

        // ── Step 1: match by Gmail thread ID ──────────────────────────────
        let { data: existingConv } = await supabase
          .from('conversations')
          .select('*')
          .eq('user_id', profile.id)
          .eq('gmail_thread_id', threadId)
          .single()

        // Extract booking number from guest sender address for use in lookup + insert
        const guestBookingNum = isBookingGuest
          ? (fromH.match(/(?:^|[<\s])(\d+)-[^@]+@guest\.booking\.com/i)?.[1]
             ?? bodyText.match(/(?:confirmation|booking)\s+number[:\s]+(\d+)/i)?.[1]
             ?? null)
          : null

        // ── Step 1b: Booking.com guest messages — match by booking number ────
        if (!existingConv && guestBookingNum) {
          const bookingNum = guestBookingNum
          if (bookingNum) {
            const { data: bookingConv } = await supabase
              .from('conversations')
              .select('*')
              .eq('user_id', profile.id)
              .eq('platform', 'booking.com')
              .eq('booking_number', bookingNum)
              .single()
            if (bookingConv) {
              existingConv = bookingConv
              await supabase.from('conversations').update({ gmail_thread_id: threadId }).eq('id', bookingConv.id)
              console.log(`[receive-emails] booking# match: ${bookingNum} → conv ${bookingConv.id}`)
            }
          }
        }

        // ── Step 2: fallback — match by guest name + platform ─────────────
        // Catches post-check-in messages that Airbnb/Booking sends on a new thread.
        // Window: check_out within the last 7 days (or no check_out set).
        if (!existingConv && parsed.guestName) {
          const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
            .toISOString().split('T')[0]
          const platform = isAirbnb ? 'airbnb' : 'booking.com'
          // Match on first name prefix so "Shefi Sean" and "Shefi Booker" both hit a conv stored as "Shefi"
          const firstNamePrefix = parsed.guestName.split(/\s+/)[0] + '%'

          let fuzzyQuery = supabase
            .from('conversations')
            .select('*')
            .eq('user_id', profile.id)
            .eq('platform', platform)
            .ilike('guest_name', firstNamePrefix)
            .or(`check_out.is.null,check_out.gte.${sevenDaysAgo}`)
          // Narrow by check_in date when available to avoid collisions between same-named guests
          if (parsed.checkIn) {
            fuzzyQuery = fuzzyQuery.eq('check_in', parsed.checkIn.toISOString().split('T')[0])
          }
          // Also filter by property name when available — prevents same-guest bookings at
          // different properties from merging (e.g. Sivan at Big Kasa vs Small Kasa).
          if (parsed.propertyTitle) {
            fuzzyQuery = fuzzyQuery.ilike('property_name', `%${parsed.propertyTitle}%`)
          }
          const { data: fuzzyConv } = await fuzzyQuery
            .order('last_message_at', { ascending: false })
            .limit(1)
            .single()

          if (fuzzyConv) {
            existingConv = fuzzyConv
            // Only update threadId for actionable (guest message) emails, not notification-only events
            if (parsed.type === 'actionable') {
              await supabase.from('conversations')
                .update({ gmail_thread_id: threadId })
                .eq('id', fuzzyConv.id)
            }
            console.log(`[receive-emails] fallback match: guest "${parsed.guestName}" → merged into conv ${fuzzyConv.id}`)
          }
        }

        let conversationId: string

        console.log(`[receive-emails] conv lookup: threadId=${threadId} existingConv=${existingConv?.id ?? 'none'}`)

        if (existingConv) {
          conversationId = existingConv.id
          // If property_id not yet set but we have a listing title, resolve it now
          let resolvedPropertyId: string | null = existingConv.property_id || null
          let resolvedPropertyName: string | null = null
          if (!resolvedPropertyId && parsed.propertyTitle) {
            const titleField = isAirbnb ? 'airbnb_listing_title' : 'booking_listing_title'
            const { data: matchedProp } = await supabase
              .from('properties')
              .select('id, name')
              .eq('user_id', profile.id)
              .ilike(titleField, `%${parsed.propertyTitle}%`)
              .single()
            if (matchedProp) {
              resolvedPropertyId = matchedProp.id
              resolvedPropertyName = matchedProp.name
            }
          }
          const { error: updateErr } = await supabase.from('conversations').update({
            status: parsed.overrideStatus || (parsed.type === 'actionable' ? 'new' : existingConv.status),
            is_read: false,
            last_message_at: new Date().toISOString(),
            last_message_preview: lastMsgText.slice(0, 100),
            updated_at: new Date().toISOString(),
            ...(parsed.overrideStatus === 'booked' ? { is_booked: true } : {}),
            ...(guestBookingNum && !existingConv.booking_number ? { booking_number: guestBookingNum } : {}),
            ...(parsed.checkIn  ? { check_in:  parsed.checkIn.toISOString().split('T')[0] } : {}),
            ...(parsed.checkOut ? { check_out: parsed.checkOut.toISOString().split('T')[0] } : {}),
            ...(resolvedPropertyId && !existingConv.property_id ? { property_id: resolvedPropertyId } : {}),
            ...(parsed.propertyTitle ? { property_name: resolvedPropertyName || parsed.propertyTitle } : {}),
            ...(parsed.guestName && existingConv.guest_name === 'Booking.com Guest' ? { guest_name: parsed.guestName } : {}),
          }).eq('id', conversationId)
          if (updateErr) console.error(`[receive-emails] conv update error:`, updateErr)
          else console.log(`[receive-emails] conv updated: id=${conversationId} status=${parsed.type === 'actionable' ? 'new' : existingConv.status}`)
        } else {
          // Resolve property by listing title — store user's custom name, not raw listing title
          let propertyId: string | null = null
          let propertyDisplayName: string | null = parsed.propertyTitle || null
          if (parsed.propertyTitle) {
            const titleField = isAirbnb ? 'airbnb_listing_title' : 'booking_listing_title'
            const { data: matchedProp } = await supabase
              .from('properties')
              .select('id, name')
              .eq('user_id', profile.id)
              .ilike(titleField, `%${parsed.propertyTitle}%`)
              .single()
            if (matchedProp) {
              propertyId = matchedProp.id
              propertyDisplayName = matchedProp.name
            }
          }

          const { data: newConv, error: convErr } = await supabase.from('conversations').insert({
            user_id: profile.id,
            property_id: propertyId,
            property_name: propertyDisplayName,
            guest_name: parsed.guestName || 'Guest',
            platform: isAirbnb ? 'airbnb' : 'booking.com',
            status: parsed.overrideStatus || 'new',
            is_booked: parsed.overrideStatus === 'booked',
            check_in: parsed.checkIn ? parsed.checkIn.toISOString().split('T')[0] : null,
            check_out: parsed.checkOut ? parsed.checkOut.toISOString().split('T')[0] : null,
            gmail_thread_id: threadId,
            booking_number: guestBookingNum,
            last_message_at: new Date().toISOString(),
            last_message_preview: lastMsgText.slice(0, 100),
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          }).select().single()

          if (convErr) {
            if (convErr.code === '23505') {
              // Race condition: concurrent execution already created this conv — fetch it
              const { data: raceConv } = await supabase
                .from('conversations').select('*')
                .eq('user_id', profile.id).eq('gmail_thread_id', threadId).single()
              if (raceConv) {
                conversationId = raceConv.id
                console.log(`[receive-emails] conv race resolved: id=${conversationId}`)
              } else {
                console.error(`[receive-emails] conv insert conflict but no existing conv found: msgId=${msgId}`)
                continue
              }
            } else {
              console.error(`[receive-emails] conv insert failed: msgId=${msgId}`, convErr)
              continue
            }
          } else if (!newConv) {
            console.error(`[receive-emails] conv insert returned no data: msgId=${msgId}`)
            continue
          } else {
            console.log(`[receive-emails] conv created: id=${newConv.id}`)
            conversationId = newConv.id
          }
        }

        // Save ALL extracted messages from this email.
        // Airbnb sometimes puts multiple quick messages in one email (multiple "Booker" blocks).
        // DB unique constraint (conversation_id, gmail_message_id) prevents duplicates — 23505 is safe to ignore.
        for (const msgText of parsed.type !== 'notification' ? parsed.messageTexts : []) {
          if (!msgText) continue

          const { error: msgErr } = await supabase.from('messages').insert({
            conversation_id: conversationId,
            user_id: profile.id,
            role: 'guest',
            content: msgText,
            gmail_message_id: msgId,
            created_at: new Date().toISOString(),
          })
          if (msgErr && msgErr.code !== '23505') {
            console.error(`[receive-emails] msg insert error for conv=${conversationId}:`, msgErr)
          } else if (!msgErr) {
            console.log(`[receive-emails] msg saved: conv=${conversationId} len=${msgText.length} | "${msgText.slice(0, 60)}..."`)
          }
        }

        // Insert system message pill for notification events (confirmed, canceled, review, pending, etc.)
        if (parsed.systemMessage) {
          const { error: sysPillErr } = await supabase.from('messages').insert({
            conversation_id: conversationId,
            user_id: profile.id,
            role: 'system',
            content: parsed.systemMessage,
            gmail_message_id: msgId,
            created_at: new Date().toISOString(),
          })
          if (!sysPillErr) console.log(`[receive-emails] system pill saved: conv=${conversationId} content="${parsed.systemMessage}"`)
        }
      } catch (e) {
        console.error(`Error processing message ${msgId}:`, e)
        await captureException(e, { msgId })
      }
    }

    return new Response('ok', { status: 200 })
  } catch (err) {
    console.error('receive-emails error:', err)
    await captureException(err)
    return new Response('ok', { status: 200 })
  }
})
