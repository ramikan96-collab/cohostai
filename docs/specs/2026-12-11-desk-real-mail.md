# Desk v3: real guest mail, phone login, copy and open (2026-12-11)

**Why.** Rami wants the desk on his phone and to answer a real inquiry with it. It could not log in on a new phone and only had made-up chats.

**What.**
- Phone login: Settings on a logged-in desk shows a one-time 8-digit code (10 minutes). The login screen takes the passcode or that code. Same 5-tries limit.
- Real mail: a Google Apps Script in the Gmail that receives the Airbnb and Booking.com emails (hkandiyoti96, the same account the KASA calendar engine reads) posts each email to `POST /api/inbound` with a mailbox key. Gmail access is read-only by manifest. Settings makes the script with the key inside and shows when it last checked in.
- Replies: the desk still never sends. On a real chat, Send copies the reply and opens that chat in Airbnb or Booking.com (link taken from the email, ids only), and keeps the reply in the history as "copied".
- iPhone photos: the picker no longer asks for HEIC, so iOS hands over JPEG.

**Acceptance.** Code login works once and only once; inbound refuses a missing or old key; a real email becomes a real chat with its own link; Booking login tokens never stored; safety tests: Worker has no send path, the script has no send scope or send call.

**Not in this step.** Sending from the desk (needs Rami's yes), Telegram alerts, photo links on their own domain, effort setting.
