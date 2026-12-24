// Lists every package that ends up in main.js and fails when one of them is
// distributed under a license that has not been approved for bundling, or is
// missing from THIRD_PARTY_NOTICES.md.
//
//   node scripts/licenses.mjs               check and print a summary
//   node scripts/licenses.mjs --inventory   also print the notices tables
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";
import { buildOptions } from "../esbuild.config.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NOTICES = path.join(root, "THIRD_PARTY_NOTICES.md");

/** Licenses under which code may be bundled into a product that is sold. */
const APPROVED = ["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "EPL-2.0", "MPL-2.0", "Unlicense", "0BSD", "CC0-1.0", "OFL-1.1"];
/** Packages whose package.json carries no usable license field, and where the license is stated instead. */
const LICENSE_ELSEWHERE = {
  khroma: { license: "MIT", evidence: "its shipped `license` file" },
};

/** A dual license passes through any approved branch; every part of an AND must be approved. */
function approved(expression) {
  return expression.replace(/[()]/g, "").split(/\s+OR\s+/)
    .some((branch) => branch.split(/\s+AND\s+/).every((part) => APPROVED.includes(part.trim())));
}

async function bundledPackages() {
  const result = await esbuild.build({
    ...buildOptions(true), minify: false, sourcemap: false, write: false, metafile: true, logLevel: "silent", absWorkingDir: root,
  });
  const names = new Set();
  const marker = "node_modules/";
  for (const input of Object.keys(result.metafile.inputs)) {
    const start = input.lastIndexOf(marker);
    if (start === -1) continue;
    const segments = input.slice(start + marker.length).split("/");
    names.add(segments[0].startsWith("@") ? `${segments[0]}/${segments[1]}` : segments[0]);
  }
  return [...names].sort().map((name) => {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(root, "node_modules", name, "package.json"), "utf8"));
      const elsewhere = LICENSE_ELSEWHERE[name];
      return { name, version: pkg.version, license: typeof pkg.license === "string" ? pkg.license : elsewhere?.license || "", elsewhere: Boolean(elsewhere) };
    } catch {
      return { name, version: "?", license: LICENSE_ELSEWHERE[name]?.license || "", elsewhere: Boolean(LICENSE_ELSEWHERE[name]) };
    }
  });
}

function inventory(packages) {
  const byLicense = new Map();
  for (const pkg of packages) {
    const key = pkg.license || "unknown";
    if (!byLicense.has(key)) byLicense.set(key, []);
    byLicense.get(key).push(pkg);
  }
  const lines = [];
  for (const [license, group] of [...byLicense].sort(([first], [second]) => first.localeCompare(second))) {
    lines.push(`#### ${license}`, "", "| Package | Version |", "| --- | --- |");
    for (const pkg of group.sort((first, second) => first.name.localeCompare(second.name))) lines.push(`| \`${pkg.name}\` | ${pkg.version} |`);
    lines.push("");
  }
  return lines.join("\n");
}

const packages = await bundledPackages();
const hasNotices = fs.existsSync(NOTICES);
const notices = hasNotices ? fs.readFileSync(NOTICES, "utf8") : "";
const problems = hasNotices ? [] : ["THIRD_PARTY_NOTICES.md is missing"];
const tally = new Map();
for (const pkg of packages) {
  tally.set(pkg.license || "unknown", (tally.get(pkg.license || "unknown") || 0) + 1);
  if (!approved(pkg.license)) {
    problems.push(`${pkg.name}@${pkg.version}: license "${pkg.license || "unknown"}" is not approved for bundling`);
  } else if (!notices.includes(`\`${pkg.name}\``)) {
    problems.push(`${pkg.name}@${pkg.version}: not mentioned in THIRD_PARTY_NOTICES.md`);
  }
}

const output = [];
output.push(`Licenses: ${packages.length} bundled packages · ${[...tally].sort(([first], [second]) => first.localeCompare(second)).map(([license, count]) => `${license} (${count})`).join(" · ")}`);
for (const [name, entry] of Object.entries(LICENSE_ELSEWHERE)) {
  if (packages.some((pkg) => pkg.name === name)) output.push(`Licenses: ${name} declares no license in package.json; using ${entry.license} from ${entry.evidence}.`);
}
if (process.argv.includes("--inventory")) output.push("", inventory(packages));
process.stdout.write(`${output.join("\n")}\n`);

if (problems.length) {
  process.stderr.write(`\nLicense check failed:\n${problems.map((problem) => `  - ${problem}`).join("\n")}

Unapproved: replace the dependency, or confirm with legal counsel before adding its license to APPROVED.
Not mentioned: add the package and its copyright line to THIRD_PARTY_NOTICES.md (tables: npm run licenses -- --inventory).
`);
  process.exit(1);
}
