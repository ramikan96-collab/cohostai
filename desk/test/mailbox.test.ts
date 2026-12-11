import { describe, expect, it } from "vitest";
import { signedByPlatform } from "../worker/mailbox";

const HOP = "Received: from o1.email.airbnb.com (o1.email.airbnb.com. [1.2.3.4])\r\n        by mx.google.com with ESMTPS id abc;\r\n        Thu, 11 Dec 2026 10:00:00 -0800";
const TOP = ["Delivered-To: host@gmail.com", "Received: by 2002:a05:7300:1a4c:b0:1a2:3b4c with SMTP id x;\r\n        Thu, 11 Dec 2026 10:00:01 -0800"];
// Gmail's layout: its own lines on top, then its delivery hop, then its verdict, then the sender's headers.
const mail = (headers: string[], hop = true) => `${[...TOP, ...(hop ? [HOP] : []), ...headers].join("\r\n")}\r\n\r\nHello`;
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
  it("a fake dkim=pass hidden in a quoted sender address", () => {
    const h = 'Authentication-Results: mx.google.com; spf=pass smtp.mailfrom="x;dkim=pass header.i=@airbnb.com"@evil.example; dkim=none';
    expect(signedByPlatform(mail([h, "From: automated@airbnb.com"]))).toBe(false);
  });
  it("a fake dkim=pass hidden in a comment", () => {
    const h = "Authentication-Results: mx.google.com; spf=pass (google.com: domain of x; dkim=pass header.i=@airbnb.com) smtp.mailfrom=x@evil.example; dkim=none";
    expect(signedByPlatform(mail([h, "From: automated@airbnb.com"]))).toBe(false);
  });
  it("a verdict below someone else's hop (mail fetched, not delivered to Gmail)", () => {
    const h = "Authentication-Results: mx.google.com; dkim=pass header.i=@airbnb.com";
    const isp = "Received: from evil.example by mail.isp.example with SMTP id 9";
    expect(signedByPlatform(`${[...TOP, isp, HOP, h, "From: automated@airbnb.com"].join("\r\n")}\r\n\r\nHi`)).toBe(false);
  });
  it("no Gmail delivery hop above the verdict", () => {
    const h = "Authentication-Results: mx.google.com; dkim=pass header.i=@airbnb.com";
    expect(signedByPlatform(mail([h, "From: automated@airbnb.com"], false))).toBe(false);
  });
  it("an authserv-id that only starts like Gmail's", () => {
    const h = "Authentication-Results: mx.google.com.evil.example; dkim=pass header.i=@airbnb.com";
    expect(signedByPlatform(mail([h, "From: automated@airbnb.com"]))).toBe(false);
  });
  it("two From headers", () => {
    expect(signedByPlatform(mail([GOOD_AIRBNB, "From: automated@airbnb.com", "From: someone@evil.example"]))).toBe(false);
  });
  it("no Gmail verdict at all", () => {
    expect(signedByPlatform(mail(["From: automated@airbnb.com"]))).toBe(false);
  });
});
