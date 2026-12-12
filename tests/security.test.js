import { describe, expect, it, vi } from "vitest";
import { jsonResponse, makeClient } from "./helpers.js";

describe("security", () => {
  it("redacts sensitive query params from logs", async () => {
    const lines = [];
    const logger = {
      debug: (line) => lines.push(line),
      info: (line) => lines.push(line),
      warn: (line) => lines.push(line),
      error: (line) => lines.push(line),
    };
    const fetchImpl = vi.fn(() => Promise.resolve(jsonResponse({ ok: true })));
    const c = makeClient(fetchImpl, { logLevel: "debug", logger });
    await c.get("https://a.test/x", { access_token: "SECRET", q: "visible" });

    const dump = lines.join("\n");
    expect(dump).toContain("request:start");
    expect(dump).toContain("visible");
    expect(dump).not.toContain("SECRET");
  });

  it("keeps secrets out of ApiError.toJSON()", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(new Response(null, { status: 500 })));
    const c = makeClient(fetchImpl);
    const error = await c.get("https://a.test/x", { access_token: "SECRET" }).catch((e) => e);
    expect(error).toBeInstanceOf(globalThis.BaseAjax.ApiError);
    expect(JSON.stringify(error.toJSON())).not.toContain("SECRET");
  });

  it("refuses caller-supplied credential headers to an untrusted origin", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(jsonResponse({ ok: true })));
    const c = makeClient(fetchImpl);

    await expect(
      c.get("https://evil.test/x", undefined, {
        headers: { Authorization: "Bearer secret" },
      }),
    ).rejects.toMatchObject({ code: "UNTRUSTED_ORIGIN" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("allows credential headers for explicitly allowed origins", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(jsonResponse({ ok: true })));
    const c = makeClient(fetchImpl, { allowedOrigins: ["https://p.test"] });

    await c.get("https://p.test/x", undefined, {
      headers: { Authorization: "Bearer secret" },
    });
    expect(fetchImpl.mock.calls[0][1].headers.authorization).toBe("Bearer secret");
  });

  it("does not let __proto__ options or headers change prototypes", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(jsonResponse({ ok: true })));
    const c = makeClient(fetchImpl);

    const options = JSON.parse(
      '{"url":"https://a.test/x","__proto__":{"polluted":true}}',
    );
    const headers = JSON.parse('{"__proto__":{"authorization":"evil"}}');

    await c.request(options);
    await c.get("https://a.test/y", undefined, { headers });

    expect({}.polluted).toBeUndefined();
    expect({}.authorization).toBeUndefined();
  });

  it("refuses function payloads", async () => {
    const c = makeClient(vi.fn(() => Promise.resolve(jsonResponse({}))));
    await expect(c.post("https://a.test/x", () => {})).rejects.toMatchObject({
      code: "INVALID_REQUEST",
    });
  });

  it("does not accept unknown options silently forever", async () => {
    const warnings = [];
    const c = makeClient(vi.fn(() => Promise.resolve(jsonResponse({}))), {
      logLevel: "warn",
      logger: { warn: (line) => warnings.push(line) },
    });
    await c.get("https://a.test/x", undefined, { typoOption: true });
    await c.get("https://a.test/y", undefined, { typoOption: true });
    expect(warnings.filter((line) => line.includes("typoOption"))).toHaveLength(1);
  });
});
