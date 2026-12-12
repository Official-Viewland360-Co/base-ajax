import { describe, expect, it, vi } from "vitest";
import { metrics } from "../../src/plugins/metrics.js";
import { dedupe } from "../../src/plugins/dedupe.js";
import { jsonResponse, makeClient, ORIGIN } from "../helpers.js";

describe("plugin: metrics", () => {
  it("counts calls, errors and duration per method", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(() => {
      calls += 1;
      if (calls === 3) return Promise.resolve(new Response(null, { status: 500 }));
      return Promise.resolve(jsonResponse({ n: calls }));
    });
    const client = metrics(makeClient(fetchImpl));

    await expect(client.get(`${ORIGIN}/a`)).resolves.toEqual({ n: 1 });
    await expect(client.get(`${ORIGIN}/b`)).resolves.toEqual({ n: 2 });
    await expect(client.get(`${ORIGIN}/c`)).rejects.toBeTruthy();

    expect(client.metrics.count).toBe(3);
    expect(client.metrics.errors).toBe(1);
    expect(Number.isFinite(client.metrics.avgMs)).toBe(true);
    expect(client.metrics.avgMs).toBeGreaterThanOrEqual(0);
    expect(client.metrics.totalMs).toBeGreaterThanOrEqual(0);

    const byMethod = client.metrics.byMethod();
    expect(byMethod.GET).toMatchObject({ count: 3, errors: 1 });
    expect(Number.isFinite(byMethod.GET.avgMs)).toBe(true);
  });

  it("reset zeroes every counter", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(new Response(null, { status: 500 })));
    const client = metrics(makeClient(fetchImpl));

    await expect(client.get(`${ORIGIN}/a`)).rejects.toBeTruthy();
    expect(client.metrics.count).toBe(1);
    expect(client.metrics.errors).toBe(1);

    client.metrics.reset();
    expect(client.metrics.count).toBe(0);
    expect(client.metrics.errors).toBe(0);
    expect(client.metrics.totalMs).toBe(0);
    expect(client.metrics.avgMs).toBe(0);
    expect(client.metrics.byMethod()).toEqual({});
  });

  it("keeps the handle live after another plugin is composed on top", async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
    const base = metrics(makeClient(fetchImpl));
    const composed = dedupe(base);

    await composed.get(`${ORIGIN}/a`);
    expect(composed.metrics.count).toBe(1);
    expect(base.metrics.count).toBe(1);

    await base.get(`${ORIGIN}/b`);
    expect(composed.metrics.count).toBe(2);
    expect(base.metrics.count).toBe(2);
  });
});
