// Made-up test guests, written in the exact formats Airbnb and Booking.com used in real
// notification emails (May 2026 samples in the old CohostAI notes). No real guest data.
// Dates are relative to "now" so the test conversations always look current.

export interface Scenario {
  id: string;
  label: string;
  platform: "airbnb" | "booking";
  emails: (ctx: ScenarioContext) => string[]; // raw RFC 822 emails, in arrival order
}

export interface ScenarioContext {
  now: Date;
  listingTitle: string; // the chosen property's listing title (or its name)
  hostEmail: string;
}

const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function addDays(now: Date, days: number): Date {
  const d = new Date(now.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}
const md = (d: Date) => `${MONTH[d.getUTCMonth()]} ${d.getUTCDate()}`;
const longDate = (d: Date) => `${DAY[d.getUTCDay()]}, ${MONTH[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;

function encodeHeader(value: string): string {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  const bytes = new TextEncoder().encode(value);
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return `=?UTF-8?B?${btoa(bin)}?=`;
}

function rand(len = 12): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "";
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  bytes.forEach((b) => (s += chars[b % chars.length]));
  return s;
}

function raw(opts: { from: string; to: string; subject: string; replyTo?: string; date: Date; body: string }): string {
  const headers = [
    `From: ${opts.from}`,
    `To: ${opts.to}`,
    `Subject: ${encodeHeader(opts.subject)}`,
    `Date: ${opts.date.toUTCString()}`,
    `Message-ID: <test-${rand(16)}@cohostai.test>`,
    ...(opts.replyTo ? [`Reply-To: ${opts.replyTo}`] : []),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: 8bit",
    "X-CohostAI-Test: 1",
  ];
  return headers.join("\r\n") + "\r\n\r\n" + opts.body.replace(/\n/g, "\r\n");
}

function airbnbMessage(ctx: ScenarioContext, guest: string, inDays: number, nights: number, texts: string[], minutesAgo: number, relay: string): string {
  const checkIn = addDays(ctx.now, inDays);
  const checkOut = addDays(checkIn, nights);
  const blocks = texts.map((t) => `   ${guest.toUpperCase()}\n\n   Booker\n\n   ${t.replace(/\n/g, "\n   ")}\n`).join("\n");
  const body = `
INQUIRY FOR ${ctx.listingTitle.toUpperCase()}, ${md(checkIn).toUpperCase()} – ${checkOut.getUTCDate()}

For your protection and safety, always communicate through Airbnb
[https://www.airbnb.com/help/article/209].

${blocks}
   Reply
   [https://www.airbnb.com/hosting/inbox]

You can also respond by replying directly to this email.

${ctx.listingTitle}
Rental unit - Entire home/apt

Check-in
${DAY[checkIn.getUTCDay()]}
${longDate(checkIn).replace(/^[A-Za-z]+, /, "")}
3:00 PM

Checkout
${DAY[checkOut.getUTCDay()]}
${longDate(checkOut).replace(/^[A-Za-z]+, /, "")}
11:00 AM

Get the app.
Airbnb Ireland UC, 8 Hanover Quay, Dublin 2, Ireland
`;
  return raw({
    from: "Airbnb <express@airbnb.com>",
    to: ctx.hostEmail,
    subject: `RE: Inquiry for ${ctx.listingTitle}, ${md(checkIn)} – ${checkOut.getUTCMonth() === checkIn.getUTCMonth() ? checkOut.getUTCDate() : md(checkOut)}`,
    replyTo: `${relay}@reply.airbnb.com`,
    date: new Date(ctx.now.getTime() - minutesAgo * 60_000),
    body,
  });
}

function airbnbConfirmed(ctx: ScenarioContext, guestFull: string, inDays: number, minutesAgo: number): string {
  const checkIn = addDays(ctx.now, inDays);
  return raw({
    from: "Airbnb <automated@airbnb.com>",
    to: ctx.hostEmail,
    subject: `Reservation confirmed - ${guestFull} arrives ${md(checkIn)}`,
    date: new Date(ctx.now.getTime() - minutesAgo * 60_000),
    body: `New booking confirmed! ${guestFull.split(" ")[0]} arrives ${md(checkIn)}.\n\nSend a message to confirm check-in details or welcome ${guestFull.split(" ")[0]}.\n\n${ctx.listingTitle}\n`,
  });
}

function bookingMessage(ctx: ScenarioContext, guestFull: string, booking: string, inDays: number, nights: number, text: string, minutesAgo: number, withButtons = false): string {
  const checkIn = addDays(ctx.now, inDays);
  const checkOut = addDays(checkIn, nights);
  const relay = `${booking}-${rand(4)}.${rand(4)}.${rand(4)}.${rand(4)}@guest.booking.com`;
  const buttons = withButtons ? "\nAccept for free\nAccept with charges\nSubject to availability\nNot accepted\nOther\n" : "";
  const body = `
Booking Number: ${booking}

You have a new message from a guest

${guestFull} said:
${text}
${buttons}
Reservation Details

Guest name:
${guestFull}

Check-in:
${longDate(checkIn)}

Check-out:
${longDate(checkOut)}

Property Name:
${ctx.listingTitle}

Booking Number:
${booking}

© Copyright Booking.com ${ctx.now.getUTCFullYear()}
This email was sent by Booking.com

*Booking.com will receive and process replies to this email as set forth in the Booking.com Privacy & Cookie Statement.
`;
  return raw({
    from: `"${guestFull} through Booking.com" <${relay}>`,
    to: ctx.hostEmail,
    subject: `We received this message from ${guestFull}`,
    replyTo: `"${guestFull} through Booking.com" <${relay}>`,
    date: new Date(ctx.now.getTime() - minutesAgo * 60_000),
    body,
  });
}

function bookingSystem(ctx: ScenarioContext, kind: "new" | "canceled", booking: string, inDays: number, minutesAgo: number): string {
  const checkIn = addDays(ctx.now, inDays);
  const subject = kind === "new"
    ? `Booking.com - New booking! (${booking}, ${longDate(checkIn)})`
    : `Booking.com - Canceled booking! (${booking}, ${longDate(checkIn)})`;
  return raw({
    from: "noreply@booking.com",
    to: ctx.hostEmail,
    subject,
    date: new Date(ctx.now.getTime() - minutesAgo * 60_000),
    body: `   For security precautions, make sure your URL reads https://admin.booking.com when you sign in.\n\n               Booking.com ${ctx.listingTitle}\n\n${kind === "new" ? "You just received a new booking from a Booking.com guest." : "This booking has been canceled."}\n\nPlease don't reply to this email.\n`,
  });
}

export const SCENARIOS: Scenario[] = [
  {
    id: "airbnb-early-checkin",
    label: "Airbnb: Emma asks about early check-in, then parking (English, 2 emails)",
    platform: "airbnb",
    emails: (ctx) => {
      const relay = rand(36);
      return [
        airbnbMessage(ctx, "Emma", 9, 3, ["Hi! We land at 10am. Is early check-in possible, maybe around noon?"], 45, relay),
        airbnbMessage(ctx, "Emma", 9, 3, ["Also, is there parking for one car near the apartment?"], 12, relay),
      ];
    },
  },
  {
    id: "airbnb-confirmed",
    label: "Airbnb: Emma's reservation gets confirmed (system message)",
    platform: "airbnb",
    emails: (ctx) => [airbnbConfirmed(ctx, "Emma Lindqvist", 9, 5)],
  },
  {
    id: "airbnb-hebrew",
    label: "Airbnb: Noa asks if she can bring a small dog (Hebrew)",
    platform: "airbnb",
    emails: (ctx) => [
      airbnbMessage(ctx, "Noa", 16, 2, ["היי, אנחנו זוג עם כלבה קטנה ושקטה. אפשר להביא אותה? תודה!"], 30, rand(36)),
    ],
  },
  {
    id: "airbnb-upsell",
    label: "Airbnb: Lior asks about 3 guests and a dog for 5 nights (load on Small Kasa: should offer Big Kasa)",
    platform: "airbnb",
    emails: (ctx) => [
      airbnbMessage(ctx, "Lior", 20, 5, ["Hi, we are 3 adults with a medium dog, looking at 5 nights. Is that ok here? And how much would it be?"], 25, rand(36)),
    ],
  },
  {
    id: "booking-turkish",
    label: "Booking: Mehmet asks how to get there from the airport (Turkish)",
    platform: "booking",
    emails: (ctx) => [
      bookingMessage(ctx, "Mehmet Yilmaz", "5550001234", 5, 4, "Merhaba, Ben Gurion havalimanından daireye en kolay nasıl gelebiliriz? Gece 23:00'te iniyoruz.", 20),
    ],
  },
  {
    id: "booking-checkin-request",
    label: "Booking: Sophie requests a check-in time (request with answer buttons)",
    platform: "booking",
    emails: (ctx) => [
      bookingMessage(ctx, "Sophie Martin", "5550005678", 2, 2, "I want to request check-in at 18:00 - 19:00. Is this okay?", 8, true),
    ],
  },
  {
    id: "booking-new-then-cancel",
    label: "Booking: new booking, then the guest cancels (2 system emails)",
    platform: "booking",
    emails: (ctx) => [
      bookingSystem(ctx, "new", "5550009999", 20, 120),
      bookingSystem(ctx, "canceled", "5550009999", 20, 3),
    ],
  },
];
