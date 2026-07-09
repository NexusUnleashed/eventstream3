import { toCssText } from "./tokens.js";

/**
 * Writes the `--nex-*` custom properties into the document.
 *
 * This replaces the checked-in `nexTheme.css` mirror that each consumer repo used
 * to carry. A hand-maintained mirror of `cssVariables` can drift from it (and had:
 * it declared `--nex-font-mono`, which `cssVariables` did not). Deriving the
 * stylesheet from the token map at load makes that class of drift unrepresentable
 * rather than merely discouraged.
 *
 * Called once by `nexus-runtime.js` on load. Idempotent, so a consumer without a
 * `nexRuntime` on the page (the nexSys4 dev-shell, a Vitest jsdom suite) can call
 * it from its own bootstrap without risk of a double-injected sheet.
 *
 * The style element is PREPENDED to <head>. Custom properties are inert — nothing
 * reads them unless a rule asks for them — but prepending means any later sheet,
 * host or package, can override a `--nex-*` value on cascade order. Appending
 * would make these tokens the last word and silently beat a consumer's override.
 */
const STYLE_ELEMENT_ID = "nex-theme-variables";

export const injectNexCssVariables = (doc = globalThis.document) => {
  // No DOM: a Node-environment Vitest run, or a bundle evaluated server-side.
  // Not an error — the caller simply has no document to style.
  if (!doc?.head) return null;

  const existing = doc.getElementById(STYLE_ELEMENT_ID);
  if (existing) return existing;

  const style = doc.createElement("style");
  style.id = STYLE_ELEMENT_ID;
  style.textContent = toCssText();
  doc.head.prepend(style);
  return style;
};
