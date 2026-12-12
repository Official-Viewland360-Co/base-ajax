import { describe, expect, it, vi } from "vitest";
import { makeClient } from "./helpers.js";

const ok = () => Promise.resolve(new Response('{"ok":true}', { status: 200, headers: { "content-type": "application/json" } }));

describe("origin trust", () => {
  it("refuses to send a token to an untrusted origin", async () => {
    const fetchImpl = vi.fn(ok);
    const c = makeClient(fetchImpl);
    await expect(
      c.get("https://evil.test/x", undefined, { token: "secret", withAuth: true }),
    ).rejects.toMatchObject({ code: "UNTRUSTED_ORIGIN" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("sends the token to the same origin", async () => {
    const fetchImpl = vi.fn(ok);
    const c = makeClient(fetchImpl);
    await c.get("https://a.test/x", undefined, { token: "secret", withAuth: true });
    expect(fetchImpl.mock.calls[0][1].headers.authorization).toBe("Bearer secret");
  });

  it("normalises an explicit origin before trusting it", async () => {
    for (const origin of [
      "https://a.test/",
      "https://a.test/api",
      "HTTPS://A.TEST:443",
    ]) {
      const fetchImpl = vi.fn(ok);
      const c = makeClient(fetchImpl, { origin });
      await c.get("/x", undefined, { token: "secret", withAuth: true });
      expect(fetchImpl.mock.calls[0][1].headers.authorization).toBe("Bearer secret");
      expect(fetchImpl.mock.calls[0][1].credentials).toBe("include");
    }
  });

  it("trusts extra allowedOrigins", async () => {
    const fetchImpl = vi.fn(ok);
    const c = makeClient(fetchImpl, { allowedOrigins: ["https://p.test"] });
    await c.get("https://p.test/x", undefined, { token: "t", withAuth: true });
    expect(fetchImpl.mock.calls[0][1].headers.authorization).toBe("Bearer t");
  });

  it("uses credentials=omit for untrusted origins", async () => {
    const fetchImpl = vi.fn(ok);
    const c = makeClient(fetchImpl);
    await c.get("https://other.test/x");
    expect(fetchImpl.mock.calls[0][1].credentials).toBe("omit");
  });

  it("uses credentials=include for trusted origins", async () => {
    const fetchImpl = vi.fn(ok);
    const c = makeClient(fetchImpl);
    await c.get("https://a.test/x");
    expect(fetchImpl.mock.calls[0][1].credentials).toBe("include");
  });

  it("recomputes the trusted set after configure()", async () => {
    const fetchImpl = vi.fn(ok);
    const c = makeClient(fetchImpl);

    await c.get("https://p.test/x");
    expect(fetchImpl.mock.calls[0][1].credentials).toBe("omit");

    c.configure({ allowedOrigins: ["https://p.test"] });
    await c.get("https://p.test/x");
    expect(fetchImpl.mock.calls[1][1].credentials).toBe("include");

    c.configure({ allowedOrigins: [] });
    await c.get("https://p.test/x");
    expect(fetchImpl.mock.calls[2][1].credentials).toBe("omit");
  });

  it("honours a per-request allowedOrigins override", async () => {
    const fetchImpl = vi.fn(ok);
    const c = makeClient(fetchImpl);

    await c.get("https://p.test/x", undefined, {
      allowedOrigins: ["https://p.test"],
    });

    expect(fetchImpl.mock.calls[0][1].credentials).toBe("include");

    // The override must not leak into the next request.
    await c.get("https://p.test/x");
    expect(fetchImpl.mock.calls[1][1].credentials).toBe("omit");
  });

  it("does not reuse a stale trust set after a colliding allowedOrigins edit", async () => {
    const fetchImpl = vi.fn(ok);
    const c = makeClient(fetchImpl, {
      allowedOrigins: ["https://a.test", "https://evil.test"],
    });

    await c.get("https://evil.test/x", undefined, { token: "t", withAuth: true });
    expect(fetchImpl.mock.calls[0][1].headers.authorization).toBe("Bearer t");

    c.configure({ allowedOrigins: ["https://a.test\u0001https://evil.test"] });
    await expect(
      c.get("https://evil.test/x", undefined, { token: "t", withAuth: true }),
    ).rejects.toMatchObject({ code: "UNTRUSTED_ORIGIN" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("rejects unknown HTTP methods", async () => {
    const c = makeClient(vi.fn(ok));
    await expect(c.request({ url: "https://a.test/x", method: "TRACE" })).rejects.toMatchObject({
      code: "INVALID_REQUEST",
    });
  });
});
