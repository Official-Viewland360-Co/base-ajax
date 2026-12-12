import { describe, expect, it, vi } from "vitest";
import { jsonResponse, makeClient, ORIGIN } from "./helpers.js";

describe("auth token resolution", () => {
  it("classifies provider failures as AUTH_ERROR and does not retry", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(jsonResponse({ ok: true })));
    const client = makeClient(fetchImpl, {
      retry: { count: 2, delay: 1 },
      auth: {
        getToken: () => {
          throw new Error("provider down");
        },
      },
    });

    const error = await client.get(`${ORIGIN}/x`).catch((e) => e);
    expect(error).toBeInstanceOf(globalThis.BaseAjax.ApiError);
    expect(error.code).toBe("AUTH_ERROR");
    expect(error.isAuth).toBe(true);
    expect(error.attempts).toBe(1);
    expect(error.cause.message).toBe("provider down");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("handles an async provider rejection without retrying", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(jsonResponse({ ok: true })));
    const client = makeClient(fetchImpl, {
      retry: { count: 2, delay: 1 },
      auth: { getToken: () => Promise.reject(new Error("async provider down")) },
    });

    const error = await client.get(`${ORIGIN}/x`).catch((e) => e);
    expect(error.code).toBe("AUTH_ERROR");
    expect(error.attempts).toBe(1);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
