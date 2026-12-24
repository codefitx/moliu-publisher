import esbuild from "esbuild";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const production = process.argv.includes("production");

// Shared with scripts/licenses.mjs so the license inventory always matches the real build.
export const buildOptions = (minified) => ({
  entryPoints: ["src/main.ts"],
  bundle: true,
  loader: { ".png": "dataurl", ".svg": "dataurl", ".webp": "dataurl", ".woff2": "dataurl" },
  external: ["obsidian", "electron"],
  format: "cjs",
  target: "es2024",
  sourcemap: minified ? false : "inline",
  minify: minified,
  outfile: "main.js",
  logLevel: "info",
});

// Build only when run as a script (`npm run dev|build`), not when imported by tooling.
const sameFile = (left, right) => { try { return fs.realpathSync(left) === fs.realpathSync(right); } catch { return false; } };
if (process.argv[1] && sameFile(process.argv[1], fileURLToPath(import.meta.url))) {
  await esbuild.build(buildOptions(production));
}
