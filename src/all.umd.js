/**
 * Combined UMD entry point: the default client plus every official plugin.
 * A browser `<script>` tag receives the merged object as `window.BaseAjax`.
 */
import BaseAjax from "./index.js";
import * as plugins from "./plugins/index.js";

export default Object.freeze({ ...BaseAjax, ...plugins });
