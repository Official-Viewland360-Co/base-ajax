import { describe, expect, it, vi } from "vitest";
import { makeClient } from "./helpers.js";

describe("client configuration", () => {
  it("returns a defensive copy from getConfig()", () => {
    const client = makeClient(vi.fn(), {
      retry: { count: 1 },
      allowedOrigins: ["https://p.test"],
    });

    const first = client.getConfig();
    first.headers["x-injected"] = "yes";
    first.allowedOrigins.push("https://evil.test");
    first.retry.methods.push("POST");
    first.retry.statuses.push(418);
    first.methodOverrideMethods.push("POST");
    first.auth.mode = "storage";

    const second = client.getConfig();
    expect(second.headers["x-injected"]).toBeUndefined();
    expect(second.allowedOrigins).not.toContain("https://evil.test");
    expect(second.retry.methods).not.toContain("POST");
    expect(second.retry.statuses).not.toContain(418);
    expect(second.methodOverrideMethods).not.toContain("POST");
    expect(second.auth.mode).toBe("cookie");
  });

  it("copies the fetchOptions object in getConfig()", () => {
    const client = makeClient(vi.fn(), {
      fetchOptions: { cache: "no-store" },
    });

    const first = client.getConfig();
    first.fetchOptions.cache = "reload";

    expect(client.getConfig().fetchOptions.cache).toBe("no-store");
  });
});
