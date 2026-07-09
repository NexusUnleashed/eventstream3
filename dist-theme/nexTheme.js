import { createTheme } from "@mui/material/styles";
import { nexColors, nexAlpha, nexShape, nexFontStack } from "./tokens.js";

/**
 * The shared nex* MUI theme — "Brass & Charcoal".
 *
 * Built entirely from `./tokens.js`, so this file only maps tokens onto MUI's
 * palette paths and encodes the component styling (panels, borders, selection)
 * that individual components used to hardcode. Consuming packages import the
 * `nexTheme` singleton; `createNexTheme` exists so a future light binding can be
 * added, and so a package with genuinely local needs can layer overrides via
 * `createTheme(nexTheme, localOverrides)` rather than forking this file.
 *
 * Custom palette paths this theme adds (usable directly in `sx`):
 *   background.deep | background.panel | background.raised | background.surface
 *   border.main | border.strong
 *   select.line | select.fill
 * Semantic booleans map onto MUI's success (verdigris "on") and error
 * (oxblood "off"), so `color: "success.main" | "error.main"` reads correctly.
 *
 * NOTE ON EXPORTS: this module has NO default export, deliberately. Consumers
 * externalize this package to the `nexRuntime.theme` global, and Rollup's IIFE
 * interop treats an external global as the *default* export — so
 * `import nexTheme from "nextheme"` would compile to `nexRuntime.theme`, i.e.
 * the whole module namespace, not the theme object. Named exports compile to
 * `nexRuntime.theme.nexTheme` and resolve identically under both the bundled
 * (global) and dev/test (node_modules) paths. Keep every export named.
 */
export const createNexTheme = () =>
  createTheme({
    palette: {
      mode: "dark",
      primary: {
        main: nexColors.brass,
        light: nexColors.brassBright,
        dark: nexColors.brassDeep,
        contrastText: nexColors.brassContrast,
      },
      secondary: { main: nexColors.verdigris },
      error: { main: nexColors.oxblood }, // danger / boolean "off"
      success: { main: nexColors.verdigris }, // positive / boolean "on"
      info: { main: nexColors.verdigris },
      warning: { main: nexColors.brassBright },
      divider: nexAlpha.border,
      background: {
        default: nexColors.ink900,
        paper: nexColors.ink700, // Menu / Popover / Select surfaces
        deep: nexColors.ink900,
        surface: nexColors.ink800,
        panel: nexColors.ink700,
        raised: nexColors.ink600,
      },
      text: {
        primary: nexColors.textStrong,
        secondary: nexColors.textDim,
        disabled: nexColors.textFaint,
      },
      // Custom brass-tinted frame + selection tokens.
      border: { main: nexAlpha.border, strong: nexAlpha.borderStrong },
      select: { line: nexColors.brass, fill: nexAlpha.selectFill },
      action: {
        hover: nexAlpha.selectFill,
        selected: nexAlpha.selectFill,
      },
    },
    shape: { borderRadius: nexShape.radius },
    typography: {
      fontFamily: nexFontStack,
      fontSize: 13,
      // Mono reads better with a touch of tightening on headings and no shouty
      // uppercasing on buttons/labels.
      button: { textTransform: "none", fontWeight: 700 },
      subtitle1: { fontWeight: 700, letterSpacing: "0.01em" },
      subtitle2: { fontWeight: 700, letterSpacing: "0.01em" },
      overline: { letterSpacing: "0.14em" },
    },
    components: {
      // There is deliberately NO MuiCssBaseline entry. It once set
      // `body { fontFamily }` and was commented out independently in three
      // consumer repos (and never existed in the fourth) because a body-level
      // reset fights the Nexus host's own global stylesheet. Now that this theme
      // is centralized and loaded by nexRuntime before every package, a baseline
      // here would apply that reset to the whole client at once. Do not add one.
      //
      // Monospace is instead guaranteed two inert ways: MuiTypography below
      // (React surfaces) and the `--nex-font-mono` custom property written by
      // `injectCssVariables()` (global/non-React surfaces).
      MuiTypography: {
        styleOverrides: { root: { fontFamily: nexFontStack } },
      },
      // Kill MUI's dark elevation overlay so panels stay flat vellum, not
      // progressively-lightened grey.
      MuiPaper: {
        styleOverrides: { root: { backgroundImage: "none" } },
      },
      MuiSwitch: { defaultProps: { size: "small" } },
      MuiSelect: { defaultProps: { size: "small" } },
      MuiTextField: { defaultProps: { size: "small" } },
      MuiPopover: {
        styleOverrides: {
          paper: {
            backgroundColor: nexColors.ink600,
            backgroundImage: "none",
            border: `1px solid ${nexAlpha.borderStrong}`,
          },
        },
      },
      MuiTooltip: {
        styleOverrides: {
          tooltip: {
            backgroundColor: nexColors.ink600,
            color: nexColors.textStrong,
            border: `1px solid ${nexAlpha.borderStrong}`,
            fontFamily: nexFontStack,
            fontSize: "0.72rem",
          },
          arrow: { color: nexColors.ink600 },
        },
      },
      MuiLinearProgress: {
        styleOverrides: {
          determinate: {
            transition: "none", // deliberate: instant, no animated fill
            backgroundColor: nexAlpha.selectFill, // faint brass track
          },
          bar: { transition: "none", backgroundColor: nexColors.brass },
        },
      },
      MuiDialog: {
        styleOverrides: {
          paper: ({ theme }) => ({
            backgroundColor: theme.palette.background.surface,
            backgroundImage: "none",
            border: `1px solid ${theme.palette.divider}`,
            borderRadius: theme.shape.borderRadius,
          }),
        },
      },
      // DialogTitle renders as a bare <h2>. The Nexus client's own global
      // stylesheet resets heading tags (white surface/black text) with a
      // selector that ties our single generated class on specificity, so the
      // "&&" doubles our selector to win regardless of stylesheet order.
      // Order-independence matters: the host may inject its sheet at any time,
      // so out-specifying beats trying to win on cascade position.
      MuiDialogTitle: {
        styleOverrides: {
          root: ({ theme }) => ({
            "&&": {
              backgroundColor: theme.palette.background.surface,
              color: theme.palette.text.primary,
              borderBottom: `1px solid ${theme.palette.divider}`,
            },
          }),
        },
      },
    },
  });

/** The singleton dark theme. Every nex* package passes this to `ThemeProvider`. */
export const nexTheme = createNexTheme();
