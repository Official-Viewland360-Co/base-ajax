import { describe, expect, it, vi } from "vitest";
import { jsonResponse, makeClient } from "./helpers.js";

const ok = () => Promise.resolve(jsonResponse({ ok: true }));

describe("fetchOptions passthrough", () => {
  it("forwards only the allowlisted fields", async () => {
    const fetchImpl = vi.fn(ok);
    const c = makeClient(fetchImpl, {
      fetchOptions: {
        redirect: "manual",
        mode: "cors",
        keepalive: true,
        referrerPolicy: "no-referrer",
        cache: "no-store",
        integrity: "sha256-abc",
      },
    });

    await c.get("https://a.test/x");

    const init = fetchImpl.mock.calls[0][1];
    expect(init.redirect).toBe("manual");
    expect(init.mode).toBe("cors");
    expect(init.keepalive).toBe(true);
    expect(init.referrerPolicy).toBe("no-referrer");
    expect(init.cache).toBe("no-store");
    expect(init.integrity).toBe("sha256-abc");
  });

  it("never lets fetchOptions override method, headers, body or signal", async () => {
    const fetchImpl = vi.fn(ok);
    const c = makeClient(fetchImpl, {
      fetchOptions: {
        method: "DELETE",
        headers: { "x-evil": "1" },
        body: "evil",
        credentials: "omit",
        signal: "not-a-signal",
        mode: "no-cors",
      },
    });

    await c.post("https://a.test/x", { a: 1 });

    const init = fetchImpl.mock.calls[0][1];
    expect(init.method).toBe("POST");
    expect(init.headers).not.toHaveProperty("x-evil");
    expect(init.body).toBe('{"a":1}');
    expect(init.credentials).toBe("include");
    expect(typeof init.signal.aborted).toBe("boolean");
    // `mode` is allowlisted, so it is forwarded.
    expect(init.mode).toBe("no-cors");
  });

  it("accepts a per-request fetchOptions object", async () => {
    const fetchImpl = vi.fn(ok);
    const c = makeClient(fetchImpl, { fetchOptions: { cache: "no-store" } });

    await c.get("https://a.test/x", undefined, {
      fetchOptions: { redirect: "error", keepalive: false },
    });

    const init = fetchImpl.mock.calls[0][1];
    expect(init.redirect).toBe("error");
    expect(init.keepalive).toBe(false);
    // Per-request options replace (not merge with) the configured object.
    expect(init.cache).toBeUndefined();
  });

  it("ignores non-object fetchOptions", async () => {
    const fetchImpl = vi.fn(ok);
    const c = makeClient(fetchImpl, { fetchOptions: "nope" });

    await c.get("https://a.test/x");

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][1].redirect).toBe("follow");
  });
});
