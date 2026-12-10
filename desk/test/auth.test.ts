import { describe, expect, it } from "vitest";
import { rateKey } from "../worker/auth";

describe("login limit key", () => {
  it("keeps IPv4 addresses as they are", () => {
    expect(rateKey("203.0.113.7")).toBe("203.0.113.7");
  });
  it("groups IPv6 addresses by their /64 network", () => {
    expect(rateKey("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
    expect(rateKey("2001:0db8:0001:0002:ffff:ffff:ffff:ffff")).toBe("2001:db8:1:2::/64");
    expect(rateKey("2001:db8::5")).toBe("2001:db8:0:0::/64");
  });
});
