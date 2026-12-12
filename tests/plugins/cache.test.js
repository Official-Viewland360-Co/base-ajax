import { describe, expect, it, vi } from "vitest";
import { cache } from "../../src/plugins/cache.js";
import { deferredFetch, jsonResponse, makeClient, ORIGIN, sleep, waitFor } from "../helpers.js";

describe("plugin: cache", () => {
  it("serves the second identical GET from memory", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(jsonResponse({ n: 1 })));
    const client = cache(makeClient(fetchImpl), { ttl: 10_000 });

    await client.get(`${ORIGIN}/x`, { id: 1 });
    await expect(client.get(`${ORIGIN}/x`, { id: 1 })).resolves.toEqual({ n: 1 });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(client.cache.size()).toBe(1);
  });

  it("keeps different params in separate entries", async () => {
    const fetchImpl = vi.fn((url) => Promise.resolve(jsonResponse({ url })));
    const client = cache(makeClient(fetchImpl), { ttl: 10_000 });

    await client.get(`${ORIGIN}/x`, { id: 1 });
    await client.get(`${ORIGIN}/x`, { id: 2 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(client.cache.size()).toBe(2);
  });

  it("re-fetches once the TTL expires", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(jsonResponse({ n: 1 })));
    const client = cache(makeClient(fetchImpl), { ttl: 5 });

    await client.get(`${ORIGIN}/x`);
    await sleep(30);
    await client.get(`${ORIGIN}/x`);

    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("serves stale data and revalidates in the background (SWR)", async () => {
    let fetchCount = 0;
    const { fetchImpl, pending } = deferredFetch(() => {
      fetchCount += 1;
      return jsonResponse({ n: fetchCount });
    });
    const client = cache(makeClient(fetchImpl), { ttl: 100, staleWhileRevalidate: true });

    const first = client.get(`${ORIGIN}/x`);
    await waitFor(() => pending.length === 1);
    pending[0].resolve();
    await expect(first).resolves.toEqual({ n: 1 });

    await sleep(130);
    await expect(client.get(`${ORIGIN}/x`)).resolves.toEqual({ n: 1 }); // stale
    await waitFor(() => pending.length === 2);
    pending[1].resolve();
    await waitFor(() => client.cache.get(client.cache.keys()[0]).data.n === 2);

    await expect(client.get(`${ORIGIN}/x`)).resolves.toEqual({ n: 2 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("lets bustCache bypass the cache without polluting it", async () => {
    let n = 0;
    const fetchImpl = vi.fn(() => Promise.resolve(jsonResponse({ n: (n += 1) })));
    const client = cache(makeClient(fetchImpl), { ttl: 10_000 });

    await expect(client.get(`${ORIGIN}/x`)).resolves.toEqual({ n: 1 });
    await expect(
      client.get(`${ORIGIN}/x`, undefined, { bustCache: true }),
    ).resolves.toEqual({ n: 2 });
    expect(client.cache.size()).toBe(1);

    await expect(client.get(`${ORIGIN}/x`)).resolves.toEqual({ n: 1 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("supports the legacy cache: false shorthand as a bypass", async () => {
    let n = 0;
    const fetchImpl = vi.fn(() => Promise.resolve(jsonResponse({ n: (n += 1) })));
    const client = cache(makeClient(fetchImpl), { ttl: 10_000 });

    await client.get(`${ORIGIN}/x`);
    await expect(client.get(`${ORIGIN}/x`, undefined, { cache: false })).resolves.toEqual({
      n: 2,
    });
    expect(client.cache.size()).toBe(1);
  });

  it("does not cache unsafe methods", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(jsonResponse({ ok: 1 })));
    const client = cache(makeClient(fetchImpl), { ttl: 10_000 });

    await client.post(`${ORIGIN}/x`, { a: 1 });
    await client.post(`${ORIGIN}/x`, { a: 1 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(client.cache.size()).toBe(0);
  });

  it("exposes clear/keys/has/delete", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(jsonResponse({ ok: 1 })));
    const client = cache(makeClient(fetchImpl), { ttl: 10_000 });

    await client.get(`${ORIGIN}/x`);
    const [key] = client.cache.keys();
    expect(client.cache.has(key)).toBe(true);
    expect(client.cache.delete(key)).toBe(true);
    expect(client.cache.size()).toBe(0);

    await client.get(`${ORIGIN}/x`);
    client.cache.clear();
    expect(client.cache.size()).toBe(0);
  });

  it("does not coalesce concurrent misses on its own", async () => {
    const { fetchImpl, pending } = deferredFetch();
    const client = cache(makeClient(fetchImpl), { ttl: 10_000 });

    const first = client.get(`${ORIGIN}/x`);
    const second = client.get(`${ORIGIN}/x`);
    await waitFor(() => pending.length === 2);
    pending.forEach((entry) => entry.resolve());

    await Promise.all([first, second]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("shares the store between clients when provided", async () => {
    const store = new Map();
    const fetchImpl = vi.fn(() => Promise.resolve(jsonResponse({ ok: 1 })));
    const a = cache(makeClient(fetchImpl), { store, ttl: 10_000 });
    const b = cache(makeClient(fetchImpl), { store, ttl: 10_000 });

    await a.get(`${ORIGIN}/x`);
    await b.get(`${ORIGIN}/x`);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("evicts the oldest entry once maxEntries is exceeded", async () => {
    const fetchImpl = vi.fn((url) => Promise.resolve(jsonResponse({ url })));
    const client = cache(makeClient(fetchImpl), { ttl: 10_000, maxEntries: 2 });

    await client.get(`${ORIGIN}/a`);
    await client.get(`${ORIGIN}/b`);
    await client.get(`${ORIGIN}/c`);

    expect(client.cache.size()).toBe(2);
    const keys = client.cache.keys();
    expect(keys.some((key) => key.endsWith("/a:"))).toBe(false);
    expect(keys.some((key) => key.endsWith("/b:"))).toBe(true);
    expect(keys.some((key) => key.endsWith("/c:"))).toBe(true);
  });

  it("refreshes recency on a hit before evicting", async () => {
    const fetchImpl = vi.fn((url) => Promise.resolve(jsonResponse({ url })));
    const client = cache(makeClient(fetchImpl), { ttl: 10_000, maxEntries: 2 });

    await client.get(`${ORIGIN}/a`);
    await client.get(`${ORIGIN}/b`);
    await client.get(`${ORIGIN}/a`); // hit: /a becomes the most recent
    await client.get(`${ORIGIN}/c`); // evicts /b, not /a

    expect(client.cache.size()).toBe(2);
    const keys = client.cache.keys();
    expect(keys.some((key) => key.endsWith("/a:"))).toBe(true);
    expect(keys.some((key) => key.endsWith("/b:"))).toBe(false);
    expect(keys.some((key) => key.endsWith("/c:"))).toBe(true);
  });

  it("serves stale data on error when staleIfError is enabled", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(() => {
      calls += 1;
      if (calls === 1) return Promise.resolve(jsonResponse({ n: 1 }));
      return Promise.reject(new Error("network down"));
    });
    const client = cache(makeClient(fetchImpl), { ttl: 5, staleIfError: true });

    await expect(client.get(`${ORIGIN}/x`)).resolves.toEqual({ n: 1 });
    await sleep(20);
    await expect(client.get(`${ORIGIN}/x`)).resolves.toEqual({ n: 1 });

    expect(client.cache.size()).toBe(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("propagates the network error when staleIfError is off", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(() => {
      calls += 1;
      if (calls === 1) return Promise.resolve(jsonResponse({ n: 1 }));
      return Promise.reject(new Error("network down"));
    });
    const client = cache(makeClient(fetchImpl), { ttl: 5 });

    await expect(client.get(`${ORIGIN}/x`)).resolves.toEqual({ n: 1 });
    await sleep(20);
    await expect(client.get(`${ORIGIN}/x`)).rejects.toBeTruthy();
  });

  it("does not mask auth or abort failures with stale data", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(() => {
      calls += 1;
      if (calls === 1) return Promise.resolve(jsonResponse({ n: 1 }));
      return Promise.resolve(
        new Response(JSON.stringify({ message: "expired" }), {
          status: 401,
          headers: { "content-type": "application/json" },
        }),
      );
    });
    const client = cache(makeClient(fetchImpl), { ttl: 5, staleIfError: true });

    await expect(client.get(`${ORIGIN}/x`)).resolves.toEqual({ n: 1 });
    await sleep(20);
    await expect(client.get(`${ORIGIN}/x`)).rejects.toMatchObject({ status: 401 });

    const controller = new AbortController();
    controller.abort();
    await expect(
      client.get(`${ORIGIN}/x`, undefined, { signal: controller.signal }),
    ).rejects.toMatchObject({ code: "ABORTED" });
  });

  it("honours a custom staleIfError predicate", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(() => {
      calls += 1;
      if (calls === 1) return Promise.resolve(jsonResponse({ n: 1 }));
      return Promise.resolve(new Response("bad request", { status: 400 }));
    });
    const client = cache(makeClient(fetchImpl), {
      ttl: 5,
      staleIfError: (error) => error.status === 400,
    });

    await expect(client.get(`${ORIGIN}/x`)).resolves.toEqual({ n: 1 });
    await sleep(20);
    await expect(client.get(`${ORIGIN}/x`)).resolves.toEqual({ n: 1 });
  });

  it("keeps insertion order for unlimited stores", async () => {
    const fetchImpl = vi.fn((url) => Promise.resolve(jsonResponse({ url })));
    const client = cache(makeClient(fetchImpl), { ttl: 10_000 });

    await client.get(`${ORIGIN}/a`);
    await client.get(`${ORIGIN}/b`);
    const before = client.cache.keys();

    await client.get(`${ORIGIN}/a`);
    expect(client.cache.keys()).toEqual(before);
  });

  it("honours a client-level bustCache", async () => {
    let n = 0;
    const fetchImpl = vi.fn(() => Promise.resolve(jsonResponse({ n: (n += 1) })));
    const base = makeClient(fetchImpl);
    const client = cache(base, { ttl: 10_000 });

    await expect(client.get(`${ORIGIN}/x`)).resolves.toEqual({ n: 1 });
    base.configure({ bustCache: true });

    await expect(client.get(`${ORIGIN}/x`)).resolves.toEqual({ n: 2 });
    await expect(client.get(`${ORIGIN}/x`)).resolves.toEqual({ n: 3 });
    expect(client.cache.size()).toBe(1);
  });
});
