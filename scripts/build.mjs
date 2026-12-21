import { cp, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const fromRoot = (path) => new URL(path, import.meta.url);
const outdir = "../dist/extension/";

await mkdir(fromRoot(outdir + "sidepanel/"), { recursive: true });

const common = { absWorkingDir: root, bundle: true, target: "chrome116" };
await Promise.all([
  build({
    ...common,
    format: "esm",
    entryPoints: {
      "background/service-worker": "extension/src/background/service-worker.ts",
      "sidepanel/index": "extension/src/sidepanel/app/index.ts",
    },
    outdir: "dist/extension",
  }),
  build({
    ...common,
    format: "iife",
    globalName: "ApplicationTrackerContent",
    entryPoints: ["extension/src/content/content-entry.ts"],
    outfile: "dist/extension/content/content-entry.js",
  }),
  ...[
    ["extension/manifest.json", "manifest.json"],
    ["extension/src/sidepanel/index.html", "sidepanel/index.html"],
    ["extension/src/sidepanel/app/styles.css", "sidepanel/styles.css"],
    ["extension/public/icons/", "icons/"],
  ].map(([source, destination]) =>
    cp(fromRoot("../" + source), fromRoot(outdir + destination), { recursive: true }),
  ),
]);

console.log("Chrome extension built in dist/extension.");
