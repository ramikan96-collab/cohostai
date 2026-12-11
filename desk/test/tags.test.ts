import { describe, expect, it } from "vitest";
import { cleanAiTags, guestCount, keywordTags, mergeTags, parseTags, tagKind } from "../shared/tags";

describe("keyword tags", () => {
  it("finds what an English guest wants", () => {
    expect(keywordTags(["Hi, we are 3 adults with a medium dog, looking at 5 nights. How much would it be?"])).toEqual(["3 guests", "Dog", "Price"]);
    expect(keywordTags(["Can we check in early? We land at the airport at 9. Is there parking?"])).toEqual(
      expect.arrayContaining(["Early check-in", "Arrival time", "Parking"]),
    );
  });
  it("reads Hebrew", () => {
    expect(keywordTags(["היי, אנחנו זוג עם כלבה קטנה ושקטה. אפשר להביא אותה?"])).toEqual(["Dog"]);
    expect(keywordTags(["כמה עולה לילה? יש חניה?"])).toEqual(["Price", "Parking"]);
    expect(keywordTags(["אפשר צ'ק אין מוקדם?"])).toContain("Early check-in");
  });
  it("reads a little Turkish", () => {
    expect(keywordTags(["Havalimanından nasıl gidebilirim?"])).toEqual(expect.arrayContaining(["Arrival time", "Directions"]));
  });
  it("does not tag ordinary words", () => {
    expect(keywordTags(["Thank you, see you soon!"])).toEqual([]);
    expect(keywordTags(["Do you offer towels?"])).toEqual(["Towels"]);
  });
  it("counts guests in words and numbers", () => {
    expect(guestCount("two adults and a baby")).toBe(2);
    expect(guestCount("אנחנו 4 אנשים")).toBe(4);
    expect(guestCount("we arrive at 15:00")).toBeNull();
    expect(guestCount("אנחנו מגיעים ב 15:00")).toBeNull();
  });
});

describe("AI tags", () => {
  it("keeps short plain labels only", () => {
    expect(cleanAiTags(["dog", "<b>Price</b>", "https://evil.example/x", "a", 4, "Airport at 23:00", "x".repeat(40)])).toEqual(["Dog", "Airport at 23:00"]);
    expect(cleanAiTags("Dog")).toEqual([]);
    expect(cleanAiTags(["Inquiry", "Upsell", "Price", "Hebrew"])).toEqual(["Price"]);
    expect(mergeTags(["3 guests", "Dog", "Price"], ["Pets", "Pricing"])).toEqual(["3 guests", "Dog", "Price"]);
    expect(mergeTags(["3 guests", "Dog"], ["Groupsize", "Kids", "Children"])).toEqual(["3 guests", "Dog", "Kids"]);
    expect(cleanAiTags(["Arrival_directions", "TransferService", "Wi-Fi"])).toEqual(["Arrival directions", "Transfer service", "Wi-Fi"]);
    expect(mergeTags(["Arrival time"], cleanAiTags(["Arrival_directions", "Late checkout"]))).toEqual(["Arrival time", "Late checkout"]);
  });
  it("merges without repeating a meaning", () => {
    expect(mergeTags(["3 guests", "Dog", "Price"], ["3 adults", "Price question", "Airport at 23:00"])).toEqual(["3 guests", "Dog", "Price", "Airport at 23:00"]);
    expect(mergeTags(["Early check-in"], ["Early check-in request", "Kids"])).toEqual(["Early check-in", "Kids"]);
  });
  it("colours by kind", () => {
    expect(tagKind("Dog")).toBe("pet");
    expect(tagKind("4 guests")).toBe("guests");
    expect(tagKind("Price question")).toBe("price");
    expect(tagKind("Parking")).toBe("park");
    expect(tagKind("Airport at 23:00")).toBe("trip");
  });
  it("parses stored tags safely", () => {
    expect(parseTags(null)).toEqual([]);
    expect(parseTags("not json")).toEqual([]);
    expect(parseTags('["Dog", 3]')).toEqual(["Dog"]);
  });
});
