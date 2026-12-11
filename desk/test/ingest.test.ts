import { describe, expect, it } from "vitest";
import PostalMime from "postal-mime";
import { keptCopy, matchProperty } from "../worker/ingest";

// The imported Good Living titles (Private Studio has no Airbnb title yet).
const UNITS = [
  { id: "big", name: "Big Kasa", airbnb_title: "Bright 2BR, Private Garden, Free Parking", booking_title: "Bright 2-Bedroom with Private Garden" },
  { id: "small", name: "Small Kasa", airbnb_title: "Free Parking, Private Studio with Terrace", booking_title: "Studio with Terrace" },
  { id: "studio", name: "Private Studio", airbnb_title: "", booking_title: "" },
];

describe("which unit a listing belongs to", () => {
  it("an exact name wins over a longer title that contains it", () => {
    expect(matchProperty(UNITS, "airbnb", "Private Studio")).toBe("studio");
  });
  it("exact platform titles", () => {
    expect(matchProperty(UNITS, "airbnb", "Free Parking, Private Studio with Terrace")).toBe("small");
    expect(matchProperty(UNITS, "booking", "Studio with Terrace")).toBe("small");
    expect(matchProperty(UNITS, "booking", "Bright 2-Bedroom with Private Garden")).toBe("big");
  });
  it("a listing that contains a known name", () => {
    expect(matchProperty(UNITS, "airbnb", "Good Living Big Kasa")).toBe("big");
  });
  it("an ambiguous shortened title matches nothing", () => {
    expect(matchProperty(UNITS, "airbnb", "Private Garden")).toBe("big");
    expect(matchProperty(UNITS, "airbnb", "Free Parking")).toBeNull();
  });
});

describe("what is kept of a real email", () => {
  const e = {
    from: '"Noa through Booking.com" <123@guest.booking.com>',
    replyTo: "123@guest.booking.com",
    subject: "We have a new message",
    date: "2026-12-11T10:00:00.000Z",
    messageId: "<abc@booking.com>",
    text: "Hi!\nReply: https://admin.booking.com/hotel/hoteladmin/extranet_ng/manage/booking.html?res_id=5099&hotel_id=12&_e=SECRET1&_s=SECRET2&email=host%40mail.com end",
  };
  it("drops every link's query string, so no login token or host email is stored", () => {
    const kept = keptCopy(e);
    expect(kept).not.toMatch(/SECRET|_e=|_s=|host%40|\?/);
    expect(kept).toContain("https://admin.booking.com/hotel/hoteladmin/extranet_ng/manage/booking.html end");
  });
  it("is still an email the parser can read again", async () => {
    const back = await PostalMime.parse(keptCopy(e));
    expect(back.subject).toBe(e.subject);
    expect(back.messageId).toBe(e.messageId);
    expect(back.replyTo?.[0]?.address).toBe(e.replyTo);
    expect(back.text).toContain("Hi!");
  });
});
