import { describe, expect, it } from "vitest";
import PostalMime from "postal-mime";
import { SCENARIOS } from "../shared/fixtures";
import { addressOf, parseEmail, threadKey, parseMonthDay, parseFullDate, type EmailInput } from "../shared/parse";

const NOW = new Date("2026-12-10T10:00:00Z");

async function decode(raw: string): Promise<EmailInput> {
  const e = await PostalMime.parse(raw);
  return {
    subject: e.subject ?? "",
    from: e.from?.name ? `"${e.from.name}" <${e.from.address}>` : e.from?.address ?? "",
    replyTo: e.replyTo?.[0]?.address ?? "",
    text: e.text ?? "",
    messageId: e.messageId ?? "",
  };
}

async function scenario(id: string, listingTitle = "Sea View Studio") {
  const s = SCENARIOS.find((x) => x.id === id)!;
  const raws = s.emails({ now: NOW, listingTitle, hostEmail: "host@test" });
  return Promise.all(raws.map(async (r) => parseEmail(await decode(r), NOW)));
}

describe("dates", () => {
  it("reads month-day in the coming year", () => {
    expect(parseMonthDay("Dec 19", NOW)).toBe("2026-12-19");
    expect(parseMonthDay("Jan 3", NOW)).toBe("2027-01-03");
  });
  it("reads Booking.com full dates", () => {
    expect(parseFullDate("Friday, May 8, 2026")).toBe("2026-05-08");
    expect(parseFullDate("12 May 2025")).toBe("2025-05-12");
  });
});

describe("Airbnb", () => {
  it("reads both guest messages, name, listing and dates", async () => {
    const [a, b] = await scenario("airbnb-early-checkin");
    expect(a.kind).toBe("message");
    expect(a.platform).toBe("airbnb");
    expect(a.guestName).toBe("Emma");
    expect(a.listingTitle).toBe("Sea View Studio");
    expect(a.checkIn).toBe("2026-12-19");
    expect(a.checkOut).toBe("2026-12-22");
    expect(a.messages).toEqual(["Hi! We land at 10am. Is early check-in possible, maybe around noon?"]);
    expect(a.replyTo).toMatch(/@reply\.airbnb\.com$/);
    expect(b.messages).toEqual(["Also, is there parking for one car near the apartment?"]);
    expect(threadKey(a)).toBe(threadKey(b));
  });
  it("reads a Hebrew message untouched", async () => {
    const [a] = await scenario("airbnb-hebrew");
    expect(a.guestName).toBe("Noa");
    expect(a.messages[0]).toContain("אפשר להביא אותה");
  });
  it("turns a confirmation into a booked event for the same guest and date", async () => {
    const [e] = await scenario("airbnb-confirmed");
    expect(e.kind).toBe("event");
    expect(e.status).toBe("booked");
    expect(e.guestName).toBe("Emma");
    expect(e.checkIn).toBe("2026-12-19");
  });
  it("skips payouts", () => {
    const p = parseEmail({ subject: "We sent a payout of ₪1,200", from: "Airbnb <automated@airbnb.com>", replyTo: "", text: "x", messageId: "1" }, NOW);
    expect(p.kind).toBe("skip");
  });
});

describe("Booking.com", () => {
  it("reads a Turkish guest message with booking number and relay address", async () => {
    const [m] = await scenario("booking-turkish");
    expect(m.kind).toBe("message");
    expect(m.platform).toBe("booking");
    expect(m.guestName).toBe("Mehmet");
    expect(m.bookingNumber).toBe("5550001234");
    expect(m.listingTitle).toBe("Sea View Studio");
    expect(m.checkIn).toBe("2026-12-15");
    expect(m.checkOut).toBe("2026-12-19");
    expect(m.messages[0]).toContain("havalimanından");
    expect(m.replyTo).toMatch(/^5550001234-.*@guest\.booking\.com$/);
    expect(threadKey(m)).toBe("booking:5550001234");
  });
  it("stops before the answer buttons on a request", async () => {
    const [m] = await scenario("booking-checkin-request");
    expect(m.messages).toEqual(["I want to request check-in at 18:00 - 19:00. Is this okay?"]);
  });
  it("reads new booking and cancellation as events on one reservation", async () => {
    const [n, c] = await scenario("booking-new-then-cancel");
    expect(n.status).toBe("booked");
    expect(c.status).toBe("canceled");
    expect(n.bookingNumber).toBe("5550009999");
    expect(threadKey(n)).toBe(threadKey(c));
    expect(n.listingTitle).toBe("Sea View Studio");
  });
  it("ignores mail that is not from Airbnb or Booking", () => {
    const p = parseEmail({ subject: "Hello", from: "someone@gmail.com", replyTo: "", text: "hi", messageId: "x" }, NOW);
    expect(p.kind).toBe("skip");
    expect(p.platform).toBeNull();
  });
  it("does not treat a lookalike domain as Booking", () => {
    const p = parseEmail({ subject: "We received this message from X", from: "x@guest.booking.com.evil.net", replyTo: "", text: "X said:\nhi", messageId: "x" }, NOW);
    expect(p.kind).toBe("skip");
  });
  it("reads the real address, not one hidden in the display name", () => {
    expect(addressOf('"Fake <123-abc@guest.booking.com>" <attacker@evil.net>')).toBe("attacker@evil.net");
    const p = parseEmail({ subject: "We received this message from X", from: '"X <123456-abc@guest.booking.com>" <attacker@evil.net>', replyTo: "", text: "X said:\nhi", messageId: "x" }, NOW);
    expect(p.kind).toBe("skip");
  });
});
