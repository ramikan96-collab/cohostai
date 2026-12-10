import { describe, expect, it } from "vitest";
import { checkReply, placeholders, tidy } from "../shared/checks";

const FACTS = "Check-in from 16:00. Taxi about 400 NIS. Big Kasa: airbnb.com/h/private-garden-herzeliya-1. Maps: https://maps.app.goo.gl/abc";
const airbnb = { platform: "airbnb" as const, booked: false, facts: FACTS };
const good = "Hi Emma,\n\nThanks for your message! Check-in is from 16:00 and parking is free right outside. Let me know if you have any questions 🙏";

describe("reply self-check (guest-reply skill, step 4)", () => {
  it("passes a reply that follows the skill", () => {
    expect(checkReply(good, airbnb)).toEqual([]);
  });
  it("passes a Hebrew greeting", () => {
    expect(checkReply("היי נועה,\n\nבשמחה, כלבה קטנה ושקטה מוזמנת. תודה 🙏", airbnb)).toEqual([]);
  });
  it("flags a missing greeting, an I-opener and filler openers", () => {
    expect(checkReply("Check-in is from 16:00 and the parking spot is free for you to use.", airbnb)[0]).toMatch(/greeting/);
    expect(checkReply("Hi Emma, I think that works.", airbnb).join()).toMatch(/starts with "I"/);
    expect(checkReply("Hi Emma, Of course you can.", airbnb).join()).toMatch(/filler/);
  });
  it("flags more than 2 paragraphs and more than 2 emoji", () => {
    const p = "This is a long enough paragraph to count. It has two sentences in it.";
    expect(checkReply(`Hi Emma,\n\n${p}\n\n${p}\n\n${p}`, airbnb).join()).toMatch(/3 paragraphs/);
    expect(checkReply("Hi Emma, welcome 😊🙏❤️", airbnb).join()).toMatch(/3 emoji/);
  });
  it("flags a price that is not in the facts, allows one that is", () => {
    expect(checkReply("Hi Emma, the nightly rate is 550 NIS.", airbnb).join()).toMatch(/price/);
    expect(checkReply("Hi Emma, it is ₪550 a night.", airbnb).join()).toMatch(/price/);
    expect(checkReply("Hi Emma, the airport taxi is about 400 NIS.", airbnb)).toEqual([]);
  });
  it("allows own-platform links, flags other links before booking", () => {
    expect(checkReply("Hi Emma, have a look at airbnb.com/h/private-garden-herzeliya-1 for the bigger unit.", airbnb)).toEqual([]);
    expect(checkReply("Hi Emma, see booking.com for our other place.", airbnb).join()).toMatch(/another platform/);
    expect(checkReply("Hi Emma, see goodliving.co.il for photos.", airbnb).join()).toMatch(/before the guest has booked/);
    expect(checkReply("Hi Emma, directions: https://maps.app.goo.gl/abc", { ...airbnb, booked: true })).toEqual([]);
  });
  it("flags a listing link that is not copied exactly from the facts", () => {
    expect(checkReply("Hi Emma, see airbnb.com/h/private-garden-herzliya-1 for it.", airbnb).join()).toMatch(/not in the facts/);
  });
  it("flags a phone number or email before booking, not after", () => {
    expect(checkReply("Hi Emma, call me on 050-000-0000.", airbnb).join()).toMatch(/phone/);
    expect(checkReply("Hi Emma, write to host@example.com.", airbnb).join()).toMatch(/email/);
    expect(checkReply("Hi Emma, call me on 050-000-0000.", { ...airbnb, booked: true })).toEqual([]);
    expect(checkReply("Hi Emma, see you on 2026-12-14.", airbnb)).toEqual([]);
  });
  it("catches review-found gaps: word currency first, fake platform domains, odd TLDs, phone formats", () => {
    expect(checkReply("Hi Emma, it is NIS 450 a night.", airbnb).join()).toMatch(/price/);
    expect(checkReply("Hi Emma, it is 16 NIS a night.", airbnb).join()).toMatch(/price/); // 16 is a time in the facts, not a price
    expect(checkReply("Hi Emma, see airbnb.com.evil.net/h/x", airbnb).join()).toMatch(/link/);
    expect(checkReply("Hi Emma, pay at evil.xyz/pay", airbnb).join()).toMatch(/link/);
    expect(checkReply("Hi Emma, call 050.000.0000 anytime.", airbnb).join()).toMatch(/phone/);
    expect(checkReply("Hi Emma, call (050) 000 0000 anytime.", airbnb).join()).toMatch(/phone/);
    expect(checkReply("Hi Emma, see you on 05.12.2026 at 16:00.", airbnb)).toEqual([]);
  });
  it("does not count a one-sentence closing as a paragraph", () => {
    const p = "This is a long enough paragraph to count as a real paragraph of text.";
    expect(checkReply(`Hi Emma,\n\n${p}\n\n${p}\n\nLet me know which unit you prefer for your dates, thanks!`, airbnb)).toEqual([]);
  });
  it("removes em dashes and lists placeholders", () => {
    expect(tidy("Hi Emma — welcome. Open 10–12.")).toBe("Hi Emma, welcome. Open 10-12.");
    expect(placeholders("Wi-Fi: [ask host], code [door code], again [ask host]")).toEqual(["[ask host]", "[door code]"]);
  });
});
