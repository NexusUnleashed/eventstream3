/**
 * Stages `src/theme/` into `dist-theme/` for publication as the `nextheme` package.
 *
 * The theme ships as UNBUNDLED ESM source, unlike `nexevent` (a prebuilt IIFE) and
 * `nexus-runtime.min.js` (likewise). That is deliberate: consumers need to import
 * this package in environments where no `nexRuntime` global exists — the nexSys4
 * dev-shell under `vite dev`, and every Vitest suite. Shipping source lets their
 * bundler resolve it from node_modules and resolve its `@mui/material/styles`
 * import against their own MUI, which is the same instance their ThemeProvider
 * uses. In production the package is externalized to `nexRuntime.theme` instead
 * and none of this source is fetched.
 *
 * `dist-theme/package.json` is checked in, exactly as `dist/package.json` is; this
 * script only copies the source alongside it. Publish with:
 *   npm run build:theme && npm publish ./dist-theme
 */
import { cp, mkdir, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_DIR = join(REPO_ROOT, "src", "theme");
const TARGET_DIR = join(REPO_ROOT, "dist-theme");

const isPublishable = (name) => name.endsWith(".js") || name === "README.md";

const buildTheme = async () => {
  await mkdir(TARGET_DIR, { recursive: true });

  const entries = await readdir(SOURCE_DIR);
  const staged = entries.filter(isPublishable);

  if (!staged.includes("index.js")) {
    throw new Error(`Expected an entry point at ${join(SOURCE_DIR, "index.js")}`);
  }

  await Promise.all(
    staged.map((name) =>
      cp(join(SOURCE_DIR, name), join(TARGET_DIR, name), { force: true }),
    ),
  );

  console.log(`nextheme: staged ${staged.length} file(s) → dist-theme/`);
};

buildTheme().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
