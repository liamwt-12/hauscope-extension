// Unzip a store zip into a ready-to-load folder, and check it.
//
//   node scripts/load-this.mjs <zip> <folder>
//
// THE RULE (Liam, 4 Dec 2026): every build also produces a "LOAD-THIS"
// folder, the unzipped extension with manifest.json directly inside it, so
// it can be picked as-is in chrome://extensions → "Load unpacked".
// The npm zip scripts run this after every zip. The folder is replaced if it
// exists; nothing else is touched.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, mkdirSync } from "node:fs";
import { resolve, join } from "node:path";

const [zip, folder] = process.argv.slice(2).map((p) => p && resolve(p));
if (!zip || !folder || !existsSync(zip)) {
  console.error("usage: node scripts/load-this.mjs <zip> <folder>");
  process.exit(1);
}
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
execFileSync("unzip", ["-q", zip, "-d", folder]);
const manifestPath = join(folder, "manifest.json");
if (!existsSync(manifestPath)) {
  console.error(`✖ ${manifestPath} missing: the zip is not a loadable extension`);
  process.exit(1);
}
const m = JSON.parse(readFileSync(manifestPath, "utf8"));
console.log(`✔ LOAD-THIS: ${folder}  (${m.name} ${m.version}; manifest.json at the top)`);
