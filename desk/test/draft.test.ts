// The AI must never see Wi-Fi details, the phone number or arrival steps for a guest who has
// not booked: enforced in code by buildPrompt, not left to the model's judgment.
import { describe, expect, it } from "vitest";
import { buildPrompt, type DraftInput } from "../worker/draft";

const unit = { name: "Big Kasa", knowledge: "Two bedrooms, private garden.", wifi_name: "TestNet", wifi_password: "pw-test-123", booked_only: "Door on the far left." };
const sibling = { name: "Small Kasa", knowledge: "Wheelchair accessible studio." };
const group = { name: "Good Living", host_name: "Mert", rules: "Upsell Big Kasa for 3 guests.", knowledge: "Address area facts.", booked_only: "Host phone: 0500000000" };

const input = (status: string): DraftInput => ({
  hostName: "Rami",
  hostLanguage: "en",
  signature: "",
  tone: "warm",
  instructions: "",
  platform: "airbnb",
  status,
  guestName: "Emma",
  checkIn: null,
  checkOut: null,
  unit,
  group,
  siblings: [sibling],
  history: [{ role: "guest", body: "What's the wifi?", sent_at: "2026-12-10T10:00:00Z" }],
});

describe("draft prompt", () => {
  it("leaves booked-only facts out until the guest has booked", () => {
    for (const status of ["inquiry", "canceled", "review", "done"]) {
      const p = buildPrompt(input(status));
      for (const secret of ["TestNet", "pw-test-123", "Door on the far left", "0500000000"]) expect(p, status).not.toContain(secret);
    }
  });
  it("gives booked guests the Wi-Fi, phone and arrival steps", () => {
    const p = buildPrompt(input("booked"));
    for (const fact of ["TestNet", "pw-test-123", "Door on the far left", "0500000000"]) expect(p).toContain(fact);
  });
  it("teaches the house rules, the guest's unit and the sibling units", () => {
    const p = buildPrompt(input("inquiry"));
    expect(p).toContain("Upsell Big Kasa for 3 guests.");
    expect(p).toContain("Guests know the host as Mert");
    expect(p).toContain("The guest's unit: Big Kasa");
    expect(p).toContain('<other_unit name="Small Kasa">');
  });
});
