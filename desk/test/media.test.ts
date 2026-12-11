import { describe, expect, it } from "vitest";
import { MAX_MEDIA_BYTES, PART_BYTES, cleanName, matchesType, newMediaId, partCount, partSize, sniff, typeOf } from "../shared/media";
import { checkReply } from "../shared/checks";

const bytes = (...b: number[]) => new Uint8Array([...b, ...Array(16).fill(0)]);
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const MP4 = bytes(0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d);
const HTML = new TextEncoder().encode("<!doctype html><script>alert(1)</script>");
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');

describe("what may be uploaded", () => {
  it("knows photos and videos by their first bytes", () => {
    expect(sniff(JPEG)).toBe("jpeg");
    expect(sniff(PNG)).toBe("png");
    expect(sniff(MP4)).toBe("isobmff");
    expect(sniff(HTML)).toBeNull();
  });
  it("refuses a file that is not what it says", () => {
    expect(matchesType("image/jpeg", JPEG)).toBe(true);
    expect(matchesType("video/mp4", MP4)).toBe(true);
    expect(matchesType("video/quicktime", MP4)).toBe(true);
    expect(matchesType("image/jpeg", PNG)).toBe(false);
    expect(matchesType("image/jpeg", HTML)).toBe(false);
    expect(matchesType("image/svg+xml", SVG)).toBe(false);
    expect(matchesType("text/html", HTML)).toBe(false);
  });
  it("fills in a missing type from the file name", () => {
    expect(typeOf("", "IMG_0001.HEIC")).toBe("image/heic");
    expect(typeOf("", "clip.MOV")).toBe("video/quicktime");
    expect(typeOf("video/mp4", "x.mov")).toBe("video/mp4");
    expect(typeOf("", "page.html")).toBe("");
  });
  it("cuts big files into equal parts with a shorter last one", () => {
    expect(partCount(1)).toBe(1);
    expect(partCount(PART_BYTES)).toBe(1);
    expect(partCount(PART_BYTES + 1)).toBe(2);
    expect(partSize(PART_BYTES * 2 + 5, 1)).toBe(PART_BYTES);
    expect(partSize(PART_BYTES * 2 + 5, 3)).toBe(5);
    expect(partSize(PART_BYTES * 2 + 5, 4)).toBe(-1);
    expect(partSize(10, 0)).toBe(-1);
    expect(partCount(MAX_MEDIA_BYTES)).toBe(63);
  });
  it("keeps names plain", () => {
    expect(cleanName('<img src=x onerror="a">/../x')).toBe("img src=x onerror= a .. x");
    expect(cleanName("  Parking   spot\n")).toBe("Parking spot");
    expect(cleanName(42)).toBe("");
  });
  it("makes 128-bit link ids", () => {
    const a = newMediaId();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(newMediaId()).not.toBe(a);
  });
});

describe("photo and video links in a reply", () => {
  const reply = "Hi Emma,\n\nHere is how to find the entrance: https://desk.example.dev/m/0123456789abcdef0123456789abcdef\nSee you soon!";
  const ctx = { platform: "airbnb" as const, facts: "", deskHost: "desk.example.dev" };
  it("are fine once the guest has booked", () => {
    expect(checkReply(reply, { ...ctx, booked: true })).toEqual([]);
  });
  it("are flagged before booking (Airbnb hides links)", () => {
    expect(checkReply(reply, { ...ctx, booked: false }).join(" ")).toMatch(/photo or video link before the guest has booked/);
  });
  it("must be a photo or video in this unit's library", () => {
    expect(checkReply(reply, { ...ctx, booked: true, mediaIds: ["0123456789abcdef0123456789abcdef"] })).toEqual([]);
    expect(checkReply(reply, { ...ctx, booked: true, mediaIds: ["ffffffffffffffffffffffffffffffff"] }).join(" ")).toMatch(/not in this unit's library/);
    expect(checkReply(reply, { ...ctx, booked: true, mediaIds: [] }).join(" ")).toMatch(/not in this unit's library/);
  });
  it("only count for the desk's own host", () => {
    const other = reply.replace("desk.example.dev", "evil.example.dev");
    expect(checkReply(other, { ...ctx, booked: true }).join(" ")).toMatch(/not in the facts/);
  });
});
