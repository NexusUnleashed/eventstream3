/**
 * nex* shared theme — public entry.
 *
 * This is the whole surface of the `nextheme` package and of the
 * `nexRuntime.theme` global. `nexTheme` is the MUI theme singleton;
 * `createNexTheme` is the factory (light binding / local overrides);
 * `nexPalette` serves inline `style={}` call sites that cannot reach the MUI
 * theme context; `nexColors` / `nexAlpha` are the raw pigments, for bespoke
 * needs only; `injectNexCssVariables` / `toCssText` / `cssVariables` cover
 * global, non-React surfaces.
 *
 * Every export is NAMED — see the note in ./nexTheme.js. A default export would
 * collide with Rollup's IIFE interop for the externalized global and silently
 * hand consumers the module namespace instead of the theme.
 *
 * There is exactly ONE entry point. Consumers externalize this package to
 * `nexRuntime.theme`; a deep import (`nextheme/tokens`) would not be in their
 * externals map and would silently re-bundle a second copy of the theme.
 */
export { nexTheme, createNexTheme } from "./nexTheme.js";
export { injectNexCssVariables } from "./injectCssVariables.js";
export {
  nexColors,
  nexAlpha,
  nexPalette,
  nexShape,
  nexFontStack,
  cssVariables,
  toCssText,
} from "./tokens.js";
