import test from "node:test";
import assert from "node:assert/strict";
import { compareVersions, parseVersion, versionProblems } from "../scripts/version.mjs";

test("version comparison follows SemVer, including numeric ordering and prereleases", () => {
  const ascending = [
    "0.0.0", "0.0.1", "0.0.10", "0.0.11", "0.1.0", "0.9.0", "0.10.0",
    "1.0.0-alpha.1", "1.0.0-alpha.2", "1.0.0-alpha.10", "1.0.0-beta.1", "1.0.0-beta.1.1", "1.0.0-rc.1", "1.0.0",
    "1.0.1", "1.1.0", "2.0.0",
  ];
  for (let index = 1; index < ascending.length; index += 1) {
    assert.ok(compareVersions(ascending[index - 1], ascending[index]) < 0, `${ascending[index - 1]} < ${ascending[index]}`);
    assert.ok(compareVersions(ascending[index], ascending[index - 1]) > 0, `${ascending[index]} > ${ascending[index - 1]}`);
  }
  assert.equal(compareVersions("1.2.3", "1.2.3"), 0);
  assert.equal(compareVersions("0.3.0-beta.1", "0.3.0-beta.1"), 0);
});

test("only strict SemVer strings are accepted", () => {
  for (const value of ["1.0", "v1.0.0", "01.0.0", "1.0.0-", "1.0.0-beta..1", "1.0.0+build", "", null, undefined, 123]) {
    assert.equal(parseVersion(value), null, String(value));
  }
  assert.deepEqual(parseVersion("0.3.0-beta.1"), { major: 0, minor: 3, patch: 0, prerelease: ["beta", "1"] });
  assert.deepEqual(parseVersion("1.15.0"), { major: 1, minor: 15, patch: 0, prerelease: [] });
});

test("every place that carries the version must agree with the manifest", () => {
  const consistent = {
    manifest: { version: "0.1.0", minAppVersion: "1.15.0" },
    pkg: { version: "0.1.0" },
    lock: { version: "0.1.0", packages: { "": { version: "0.1.0" } } },
    versions: { "0.0.0": "1.15.0", "0.1.0": "1.15.0" },
  };
  assert.deepEqual(versionProblems(consistent), []);
  // Older releases may stay listed; Obsidian only picks the newest compatible one.
  assert.deepEqual(versionProblems({ ...consistent, versions: { "0.0.1": "1.15.0", "0.0.2": "1.15.0", "0.1.0": "1.15.0" } }), []);
  const drift = (change, expected) => {
    const problems = versionProblems({ ...consistent, ...change });
    assert.equal(problems.length, 1, `${JSON.stringify(change)} -> ${problems.join("; ")}`);
    assert.match(problems[0], expected);
  };
  drift({ pkg: { version: "0.9.0" } }, /package\.json has 0\.9\.0/);
  drift({ lock: { version: "0.1.0", packages: { "": { version: "0.0.0" } } } }, /package-lock\.json/);
  // A stale entry above the current version would make Obsidian look for a release that does not exist.
  drift({ versions: { "0.1.0": "1.15.0", "0.9.0": "1.15.0" } }, /0\.9\.0, which is newer/);
  drift({ versions: { "0.0.0": "1.15.0" } }, /no entry for 0\.1\.0/);
  drift({ versions: { "0.1.0": "1.14.0" } }, /maps 0\.1\.0 to 1\.14\.0/);
  drift({ versions: { "0.1.0": "1.15.0", "next": "1.15.0" } }, /"next" is not a SemVer/);
  // An unusable manifest version is reported first, together with the drift it causes.
  const invalid = versionProblems({ ...consistent, manifest: { version: "1.0", minAppVersion: "1.15.0" } });
  assert.match(invalid[0], /manifest\.json: "1\.0" is not a SemVer version/);
  assert.ok(invalid.length > 1);
});

test("prereleases stay out of versions.json while stable releases must be recorded", () => {
  const beta = {
    manifest: { version: "0.1.0-beta.1", minAppVersion: "1.15.0" },
    pkg: { version: "0.1.0-beta.1" },
    lock: { version: "0.1.0-beta.1", packages: { "": { version: "0.1.0-beta.1" } } },
    versions: {},
  };
  assert.deepEqual(versionProblems(beta), []);
  assert.deepEqual(
    versionProblems({
      manifest: { version: "0.2.0-beta.1", minAppVersion: "1.15.0" },
      pkg: { version: "0.2.0-beta.1" },
      lock: { version: "0.2.0-beta.1", packages: { "": { version: "0.2.0-beta.1" } } },
      versions: { "0.1.0": "1.15.0" },
    }),
    [],
  );
  const betaInVersions = versionProblems({ ...beta, versions: { "0.1.0-beta.1": "1.15.0" } });
  assert.equal(betaInVersions.length, 1);
  assert.match(betaInVersions[0], /prerelease 0\.1\.0-beta\.1/);
  const staleBeta = versionProblems({
    manifest: { version: "0.1.0", minAppVersion: "1.15.0" },
    pkg: { version: "0.1.0" },
    lock: { version: "0.1.0", packages: { "": { version: "0.1.0" } } },
    versions: { "0.1.0-beta.1": "1.15.0", "0.1.0": "1.15.0" },
  });
  assert.equal(staleBeta.length, 1);
  assert.match(staleBeta[0], /prerelease 0\.1\.0-beta\.1/);
  const newerStable = versionProblems({ ...beta, versions: { "0.1.0": "1.15.0" } });
  assert.equal(newerStable.length, 1);
  assert.match(newerStable[0], /0\.1\.0, which is newer/);
});
