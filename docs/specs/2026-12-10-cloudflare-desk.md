# CohostAI desk on Cloudflare (2026-12-10)

**What.** Rebuild CohostAI as a phone-first guest desk on one Cloudflare Worker (`desk/`): React UI + Hono API + D1. Guest emails (Airbnb, Booking) become one conversation per guest; Claude drafts a reply from the whole thread in a chosen tone, shown in the guest's language and the host's language; host edits and sends.

**Why.** Old Supabase backend was deleted (project gone, DNS dead). Rami wants to reply to guests on the go with full history in the cloud, starting with Good Living + Beit Rakia, built so it can be sold later.

**Decided (conversation 2026-12-10).** Cloudflare, not Supabase. Reply by email (Airbnb and Booking both accept it), wired last. Telegram later, as a Mini App that opens the desk. Superonline mailbox is the last step.

**Test phase rules (hard).** No `send_email` binding and no SMTP code exist, so nothing can leave. "Send" only saves the reply to history, marked test. No real mailbox is read: messages enter only through the in-app Test lab (made-up guests in the real email formats) or manual paste. Only outbound call is the Claude API.

**Acceptance.**
1. Test lab loads sample Airbnb + Booking emails; each lands in the right conversation with guest, property, dates, status.
2. Draft uses the whole thread, property facts and tone; returns reply in guest language + host language.
3. Send (test) adds the reply to history and marks the conversation replied; nothing leaves the Worker.
4. Every row carries `account_id` (multi-host ready); login required for everything.
5. Works on a phone (375px), Hebrew text shows right-to-left, lint + tests + build pass.
