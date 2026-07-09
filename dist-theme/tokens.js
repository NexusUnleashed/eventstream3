/**
 * nex* shared design tokens — "Brass & Charcoal"
 * ------------------------------------------------
 * The single, framework-agnostic source of truth for the nex* visual identity,
 * carried over from the nex-files manuscript world (antique brass and oxblood on
 * a green-charcoal vellum ground) and re-weighted for a dark game-client panel
 * you stare at through a whole hunt.
 *
 * THIS FILE IS THE CANONICAL COPY. It previously existed as four hand-synced
 * duplicates (nexSys4, nexBash3, nexGui4, nexMap4). It now lives here, is bundled
 * into `nexus-runtime.min.js` as `nexRuntime.theme`, and is published as the
 * `nextheme` package so dev/test builds resolve the same code from node_modules.
 * Do not re-copy it into a consumer repo.
 *
 * Nothing in this file imports MUI or React. `nexTheme.js` builds the MUI theme
 * from these tokens; inline-`style` components import `nexPalette`; and
 * `injectCssVariables.js` writes `cssVariables` into the document for any
 * non-React / global surface.
 *
 * This is a dark-committed palette: the client is a dark environment, so there is
 * a single set of grounds. A future light binding would add a second token set
 * here and select on it via `createNexTheme`.
 */

/* Raw hues — the manuscript's pigments. Every other token is a reference to one
 * of these, so a palette shift is a change in one place. */
export const nexColors = {
  // Grounds — warm green-charcoal, "aged vellum in shadow", never pure black.
  ink900: "#121310", // deepest well / inset backdrops (behind panels)
  ink800: "#191a16", // app + modal surface
  ink700: "#20211b", // panels / cards
  ink600: "#26271f", // raised rows / headers / hover

  // Parchment — the text ramp.
  textStrong: "#efe5ce", // headings, emphasized values
  text: "#d4cbb6", // default body copy
  textDim: "#a49b87", // secondary labels / captions
  textFaint: "#7b7460", // muted / disabled / placeholder

  // Brass — the primary accent (replaces the fatiguing #FFD700 signal-gold).
  brassDeep: "#9a7433", // pressed / dark variant
  brass: "#cba362", // primary.main
  brassBright: "#e0c384", // hover / active text / light variant
  brassContrast: "#241a08", // text on a filled brass surface

  // Marginalia — semantic accents drawn from the same manuscript.
  oxblood: "#c4776c", // danger / destructive / boolean "off"
  verdigris: "#7fa196", // info / positive / boolean "on"
};

/* The brass RGB triplet, so alpha tints stay in one place and provably match
 * `brass` (#cba362 === rgb(203,163,98)). */
const BRASS_RGB = "203, 163, 98";

/* Alpha tints — brass-tinted frames and washes, not neutral greys. */
export const nexAlpha = {
  border: `rgba(${BRASS_RGB}, 0.18)`, // hairline dividers / panel edges
  borderStrong: `rgba(${BRASS_RGB}, 0.34)`, // firmer edges / row borders / focus outlines
  selectFill: `rgba(${BRASS_RGB}, 0.13)`, // selected / drop-active wash
  shadow: "rgba(0, 0, 0, 0.42)", // panel elevation
  dragShadow: "rgba(0, 0, 0, 0.55)", // lifted drag overlay
};

/** The monospace type stack. All nex* React text is monospaced — Roboto Mono is
 *  the guaranteed client face; the rest are graceful fallbacks. */
export const nexFontStack =
  '"Roboto Mono", ui-monospace, "Cascadia Code", "SFMono-Regular", "JetBrains Mono", Consolas, "Liberation Mono", monospace';

/**
 * Semantic palette — role-named tokens for consumption in inline `style={}`
 * (the dnd-kit rows that can't reach the MUI theme). The MUI theme in
 * `nexTheme.js` exposes the same roles through its own palette paths.
 *
 * Consumers should reference these ROLES, never the raw `nexColors` hues.
 * That is what makes a palette shift a zero-consumer-change deploy: this module
 * is a runtime contract shared by every nex* package, so renaming a role is a
 * breaking change across the ecosystem while changing a hex behind one is free.
 */
export const nexPalette = {
  bg: {
    deep: nexColors.ink900,
    surface: nexColors.ink800,
    panel: nexColors.ink700,
    raised: nexColors.ink600,
  },
  text: {
    strong: nexColors.textStrong,
    primary: nexColors.text,
    secondary: nexColors.textDim,
    disabled: nexColors.textFaint,
  },
  brass: nexColors.brass,
  brassBright: nexColors.brassBright,
  brassDeep: nexColors.brassDeep,
  brassContrast: nexColors.brassContrast,
  on: nexColors.verdigris, // boolean true / positive
  off: nexColors.oxblood, // boolean false / danger
  border: nexAlpha.border,
  borderStrong: nexAlpha.borderStrong,
  selectLine: nexColors.brass, // selection outline
  selectFill: nexAlpha.selectFill,
  shadow: nexAlpha.shadow,
  dragShadow: nexAlpha.dragShadow,
};

/** Radius/spacing primitives shared with the MUI theme (aligns with nex-files
 *  `--ifm-global-radius: 0.3rem`). */
export const nexShape = {
  radius: 5,
};

/**
 * CSS custom properties for non-React / global surfaces. Names follow the
 * nex-files `--nex-*` convention so the docs-site and client vocabularies
 * converge.
 *
 * This map is COMPLETE — it covers every token, and `injectCssVariables()`
 * derives the stylesheet from it at runtime. There is deliberately no checked-in
 * `nexTheme.css` mirror any more. The old mirror had drifted: it declared
 * `--nex-font-mono` (consumed by the nexSys4 dev-shell) which this map lacked,
 * so regenerating the file from `toCssText()` as its own header instructed would
 * have silently dropped the variable and unstyled the shell.
 */
export const cssVariables = {
  "--nex-ink-900": nexColors.ink900,
  "--nex-ink-800": nexColors.ink800,
  "--nex-ink-700": nexColors.ink700,
  "--nex-ink-600": nexColors.ink600,
  "--nex-text-strong": nexColors.textStrong,
  "--nex-text": nexColors.text,
  "--nex-text-dim": nexColors.textDim,
  "--nex-text-faint": nexColors.textFaint,
  "--nex-brass-deep": nexColors.brassDeep,
  "--nex-brass": nexColors.brass,
  "--nex-brass-bright": nexColors.brassBright,
  "--nex-brass-contrast": nexColors.brassContrast,
  "--nex-oxblood": nexColors.oxblood,
  "--nex-verdigris": nexColors.verdigris,
  "--nex-border": nexAlpha.border,
  "--nex-border-strong": nexAlpha.borderStrong,
  "--nex-select-fill": nexAlpha.selectFill,
  "--nex-shadow": nexAlpha.shadow,
  "--nex-drag-shadow": nexAlpha.dragShadow,
  "--nex-font-mono": nexFontStack,
};

/** Serialize `cssVariables` into a `:root { … }` block for runtime injection. */
export const toCssText = (selector = ":root") =>
  `${selector} {\n${Object.entries(cssVariables)
    .map(([name, value]) => `  ${name}: ${value};`)
    .join("\n")}\n}\n`;
