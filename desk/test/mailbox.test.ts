import { describe, expect, it } from "vitest";
import { signedByPlatform } from "../worker/mailbox";

const mail = (headers: string[]) => `${headers.join("\r\n")}\r\n\r\nHello`;
const GOOD_AIRBNB =
  "Authentication-Results: mx.google.com;\r\n       dkim=pass header.i=@airbnb.com header.s=s1 header.b=abc;\r\n       spf=pass smtp.mailfrom=bounce@email.airbnb.com;\r\n       dmarc=pass (p=REJECT) header.from=airbnb.com";

describe("only mail Gmail saw signed by the platform becomes a chat", () => {
  it("Airbnb mail with Gmail's DKIM pass", () => {
    expect(signedByPlatform(mail([GOOD_AIRBNB, "From: Airbnb <automated@airbnb.com>", "Subject: x"]))).toBe(true);
  });
  it("Booking.com guest mail signed by booking.com", () => {
    const h = "Authentication-Results: mx.google.com; dkim=pass header.i=@guest.booking.com header.s=b; spf=pass";
    expect(signedByPlatform(mail([h, 'From: "Noa through Booking.com" <123@guest.booking.com>']))).toBe(true);
  });
  it("forwarded mail that keeps the DKIM signature, with SPF failing", () => {
    const h = "Authentication-Results: mx.google.com; dkim=pass header.i=@airbnb.com; spf=softfail smtp.mailfrom=fwd@isp.example; dmarc=pass header.from=airbnb.com";
    expect(signedByPlatform(mail([h, "From: automated@airbnb.com"]))).toBe(true);
  });
  it("a forged From with no valid signature", () => {
    const h = "Authentication-Results: mx.google.com; dkim=none; spf=fail smtp.mailfrom=evil.example; dmarc=fail header.from=airbnb.com";
    expect(signedByPlatform(mail([h, "From: Airbnb <automated@airbnb.com>"]))).toBe(false);
  });
  it("signed by another domain while claiming Airbnb", () => {
    const h = "Authentication-Results: mx.google.com; dkim=pass header.i=@evil.example; dmarc=fail header.from=airbnb.com";
    expect(signedByPlatform(mail([h, "From: automated@airbnb.com"]))).toBe(false);
  });
  it("a look-alike domain", () => {
    const h = "Authentication-Results: mx.google.com; dkim=pass header.i=@airbnb.com.evil.example";
    expect(signedByPlatform(mail([h, "From: automated@airbnb.com.evil.example"]))).toBe(false);
  });
  it("a sender's own fake verdict below Gmail's real one does not count", () => {
    const real = "Authentication-Results: mx.google.com; dkim=fail header.i=@airbnb.com; dmarc=fail header.from=airbnb.com";
    const fake = "Authentication-Results: mx.google.com; dkim=pass header.i=@airbnb.com";
    expect(signedByPlatform(mail([real, fake, "From: automated@airbnb.com"]))).toBe(false);
  });
  it("Booking signature does not vouch for an Airbnb From", () => {
    const h = "Authentication-Results: mx.google.com; dkim=pass header.i=@booking.com";
    expect(signedByPlatform(mail([h, "From: automated@airbnb.com"]))).toBe(false);
  });
  it("no Gmail verdict at all", () => {
    expect(signedByPlatform(mail(["From: automated@airbnb.com"]))).toBe(false);
  });
});
