import { describe, expect, it } from "vitest";
import { matchProperty } from "../worker/ingest";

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
