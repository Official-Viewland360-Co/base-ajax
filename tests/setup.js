/**
 * Loads the ESM core and exposes it as `globalThis.BaseAjax`, the same shape
 * browser users get from the UMD bundle. Every test imports this indirectly
 * through the vitest setup file.
 */
import BaseAjax from "../src/index.js";

if (!BaseAjax) {
  throw new Error("BaseAjax failed to initialize from src/index.js.");
}

globalThis.BaseAjax = BaseAjax;
