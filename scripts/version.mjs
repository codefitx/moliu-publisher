// Keeps the plugin version in step and fails the build when the copies drift.
//
//   node scripts/version.mjs               check that every copy agrees
//   node scripts/version.mjs set 1.2.3     move every copy to 1.2.3
//
// Obsidian reads manifest.json and versions.json, npm reads package.json and
// package-lock.json, and the release workflow tags the commit with the same string.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILES = { manifest: "manifest.json", pkg: "package.json", lock: "package-lock.json", versions: "versions.json" };
const read = (name) => JSON.parse(fs.readFileSync(path.join(root, FILES[name]), "utf8"));
const write = (name, value) => fs.writeFileSync(path.join(root, FILES[name]), `${JSON.stringify(value, null, 2)}\n`);
const sorted = (record) => Object.fromEntries(Object.entries(record).sort(([first], [second]) => compareVersions(first, second)));

const PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;

/** Parses a strict SemVer string such as `1.2.3` or `0.3.0-beta.1`, or returns null. */
export function parseVersion(value) {
  const match = typeof value === "string" ? PATTERN.exec(value) : null;
  if (!match) return null;
  return {
    major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
  };
}

/** Negative, zero or positive as `first` sorts before, equal to, or after `second`. */
export function compareVersions(first, second) {
  const left = parseVersion(first), right = parseVersion(second);
  if (!left || !right) throw new Error(`Not a SemVer version: ${!left ? first : second}`);
  for (const key of ["major", "minor", "patch"]) {
    if (left[key] !== right[key]) return left[key] - right[key];
  }
  // A prerelease sorts before the release that carries the same numbers.
  if (!left.prerelease.length || !right.prerelease.length) return right.prerelease.length - left.prerelease.length;
  for (let index = 0; index < Math.max(left.prerelease.length, right.prerelease.length); index += 1) {
    const head = left.prerelease[index], tail = right.prerelease[index];
    if (head === undefined) return -1;
    if (tail === undefined) return 1;
    if (head === tail) continue;
    const headNumeric = /^\d+$/.test(head), tailNumeric = /^\d+$/.test(tail);
    if (headNumeric && tailNumeric) return Number(head) - Number(tail);
    if (headNumeric !== tailNumeric) return headNumeric ? -1 : 1;
    return head < tail ? -1 : 1;
  }
  return 0;
}

/** Lists every disagreement between the places that carry the version. */
export function versionProblems({ manifest, pkg, lock, versions }) {
  const problems = [];
  const current = manifest.version;
  const parsed = parseVersion(current);
  if (!parsed) problems.push(`manifest.json: "${current}" is not a SemVer version`);
  if (pkg.version !== current) problems.push(`package.json has ${pkg.version}, manifest.json has ${current}`);
  if (lock.version !== current || lock.packages?.[""]?.version !== current) problems.push(`package-lock.json has ${lock.version}, manifest.json has ${current}`);
  for (const [released, minimum] of Object.entries(versions)) {
    // Obsidian serves the newest compatible entry, so a stale higher one points at a release that does not exist.
    const parsedReleased = parseVersion(released);
    if (!parsedReleased) problems.push(`versions.json: "${released}" is not a SemVer version`);
    else {
      if (parsedReleased.prerelease.length) problems.push(`versions.json lists prerelease ${released}; only stable releases belong in versions.json`);
      if (parsed && compareVersions(released, current) > 0) problems.push(`versions.json lists ${released}, which is newer than manifest.json ${current}`);
    }
    if (!parseVersion(minimum)) problems.push(`versions.json maps ${released} to "${minimum}", which is not a SemVer version`);
  }
  if (!parsed?.prerelease.length) {
    if (!(current in versions)) problems.push(`versions.json has no entry for ${current}`);
    else if (versions[current] !== manifest.minAppVersion) {
      problems.push(`versions.json maps ${current} to ${versions[current]}, but manifest.json requires ${manifest.minAppVersion}`);
    }
  }
  return problems;
}

function setVersion(next) {
  const parsedNext = parseVersion(next);
  if (!parsedNext) throw new Error(`"${next}" is not a SemVer version such as 1.2.3 or 0.3.0-beta.1`);
  const manifest = read("manifest");
  const order = compareVersions(next, manifest.version);
  // Reverting a number would leave installed copies "newer" than every later release.
  if (order < 0) throw new Error(`Version numbers only move forward; the current version is ${manifest.version}.`);
  if (order === 0) { process.stdout.write(`Version is already ${next}.\n`); return; }
  const pkg = read("pkg"), lock = read("lock"), versions = read("versions");
  manifest.version = next; pkg.version = next; lock.version = next;
  if (lock.packages?.[""]) lock.packages[""].version = next;
  write("manifest", manifest); write("pkg", pkg); write("lock", lock);
  if (parsedNext.prerelease.length) {
    process.stdout.write(`Version ${next} (prerelease) written to manifest.json, package.json and package-lock.json; versions.json left unchanged (requires Obsidian ${manifest.minAppVersion}).\n`);
    return;
  }
  versions[next] = manifest.minAppVersion;
  write("versions", sorted(versions));
  process.stdout.write(`Version ${next} written to manifest.json, package.json, package-lock.json and versions.json (requires Obsidian ${manifest.minAppVersion}).\n`);
}

const sameFile = (left, right) => { try { return fs.realpathSync(left) === fs.realpathSync(right); } catch { return false; } };
if (process.argv[1] && sameFile(process.argv[1], fileURLToPath(import.meta.url))) {
  const [command, argument] = process.argv.slice(2);
  if (command === "set" && argument) {
    try {
      setVersion(argument);
    } catch (error) {
      process.stderr.write(`Version not changed: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exit(1);
    }
  } else {
    const problems = versionProblems({ manifest: read("manifest"), pkg: read("pkg"), lock: read("lock"), versions: read("versions") });
    process.stdout.write(`Version: ${read("manifest").version} (requires Obsidian ${read("manifest").minAppVersion})\n`);
    if (command && command !== "check" || (command === "set" && !argument)) {
      process.stderr.write("Usage: node scripts/version.mjs [check] | node scripts/version.mjs set <version>\n");
      process.exit(2);
    }
    if (problems.length) {
      process.stderr.write(`Version check failed:\n${problems.map((problem) => `  - ${problem}`).join("\n")}\nSet all four files at once with: npm run set-version -- <version>\n`);
      process.exit(1);
    }
  }
}
