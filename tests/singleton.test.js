import { describe, expect, it } from "vitest";
import BaseAjax from "../src/index.js";
import * as all from "../src/all.js";

/**
 * The core is now an ordinary ESM module. The default export is a frozen
 * singleton, and the combined entry must expose that exact same object rather
 * than creating a second client.
 */
describe("ESM singleton", () => {
  it("exposes a frozen core API", () => {
    expect(Object.isFrozen(BaseAjax)).toBe(true);
    expect(typeof BaseAjax.createClient).toBe("function");
    expect(typeof BaseAjax.ApiError).toBe("function");
    expect(typeof BaseAjax.VERSION).toBe("string");
  });

  it("shares the default client with the combined entry", () => {
    expect(all.default).toBe(BaseAjax);
    expect(typeof all.cache).toBe("function");
    expect(typeof all.compose).toBe("function");
  });
});
