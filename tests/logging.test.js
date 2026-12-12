import { describe, expect, it, vi } from "vitest";
import { jsonResponse, makeClient } from "./helpers.js";

const ok = () => Promise.resolve(jsonResponse({ ok: true }));

describe("lazy logging", () => {
  it("emits request:start and request:success JSON at info level", async () => {
    const infos = [];
    const c = makeClient(vi.fn(ok), {
      logLevel: "info",
      logger: { info: (line) => infos.push(line) },
    });

    await c.get("https://a.test/x", { q: "visible" });

    const events = infos.map((line) => JSON.parse(line));
    const start = events.find((event) => event.message === "request:start");
    const success = events.find((event) => event.message === "request:success");

    expect(start).toMatchObject({
      level: "INFO",
      message: "request:start",
      method: "GET",
    });
    expect(start.url).toContain("/x?q=visible");
    expect(success).toMatchObject({
      level: "INFO",
      message: "request:success",
      method: "GET",
      status: 200,
      attempts: 1,
    });
    expect(typeof success.durationMs).toBe("number");
    expect(success.correlationId).toBe(start.correlationId);
  });

  it("never calls info when logLevel is warn", async () => {
    const info = vi.fn();
    const c = makeClient(vi.fn(ok), {
      logLevel: "warn",
      logger: { info },
    });

    await c.get("https://a.test/x");

    expect(info).not.toHaveBeenCalled();
  });

  it("never calls a throwing info method at warn", async () => {
    const info = vi.fn(() => {
      throw new Error("info must not be called at warn");
    });
    const c = makeClient(vi.fn(ok), {
      logLevel: "warn",
      logger: { info },
    });

    await expect(c.get("https://a.test/x")).resolves.toEqual({ ok: true });
    expect(info).not.toHaveBeenCalled();
  });

  it("falls back to a usable sink method only when the level is enabled", async () => {
    const log = vi.fn();
    const c = makeClient(vi.fn(ok), {
      logLevel: "warn",
      // No `info` method: the logger would fall back to `log`, which must stay
      // untouched while the level is disabled.
      logger: { log },
    });

    await c.get("https://a.test/x");

    expect(log).not.toHaveBeenCalled();
  });
});
