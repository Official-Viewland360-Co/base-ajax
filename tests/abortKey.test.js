import { describe, expect, it, vi } from "vitest";
import { jsonResponse, makeClient, waitFor } from "./helpers.js";

/**
 * Fetch double that rejects with an AbortError when its signal aborts and
 * otherwise stays pending until the test resolves it manually.
 */
function abortableFetch() {
  const calls = [];
  const fetchImpl = vi.fn(
    (url, init) =>
      new Promise((resolve, reject) => {
        const call = { url, init, resolve };
        calls.push(call);
        if (init.signal) {
          init.signal.addEventListener(
            "abort",
            () => {
              const error = new Error("Aborted");
              error.name = "AbortError";
              reject(error);
            },
            { once: true },
          );
        }
      }),
  );
  return { fetchImpl, calls };
}

describe("linked abort signals", () => {
  it("aborts an earlier request sharing an abortKey", async () => {
    const { fetchImpl, calls } = abortableFetch();
    const c = makeClient(fetchImpl);

    const first = c.get("https://a.test/1", undefined, { abortKey: "shared" });
    await waitFor(() => calls.length === 1);

    const second = c.get("https://a.test/2", undefined, { abortKey: "shared" });
    await expect(first).rejects.toMatchObject({ code: "ABORTED" });
    expect(calls[0].init.signal.aborted).toBe(true);

    await waitFor(() => calls.length === 2);
    calls[1].resolve(jsonResponse({ ok: 2 }));
    await expect(second).resolves.toEqual({ ok: 2 });
  });

  it("aborts the underlying request when the caller signal aborts", async () => {
    const { fetchImpl, calls } = abortableFetch();
    const c = makeClient(fetchImpl);
    const controller = new AbortController();

    const pending = c.get("https://a.test/slow", undefined, {
      signal: controller.signal,
    });
    await waitFor(() => calls.length === 1);
    controller.abort();

    await expect(pending).rejects.toMatchObject({ code: "ABORTED" });
    expect(calls[0].init.signal.aborted).toBe(true);
  });
});
