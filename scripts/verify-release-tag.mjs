/**
 * Verify that the Git tag being released matches `"version"` in package.json.
 *
 * All GitHub Actions event fields are read from environment variables rather
 * than interpolated into shell commands to prevent shell injection.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * @typedef {object} VerifyReleaseTagOptions
 * @property {string} [eventName]
 * @property {string} [refName]
 * @property {string} [refType]
 * @property {string} [inputTag]
 * @property {string} packageVersion
 */

/**
 * @typedef {object} VerifyReleaseTagResult
 * @property {boolean} ok
 * @property {string} message
 */

/**
 * Validate release tag parity against `package.json` version.
 *
 * @param {VerifyReleaseTagOptions} options
 * @returns {VerifyReleaseTagResult}
 */
export function verifyReleaseTag(options) {
  const eventName = (options.eventName ?? "").trim();
  const refName = (options.refName ?? "").trim();
  const refType = (options.refType ?? "").trim();
  const inputTag = (options.inputTag ?? "").trim();
  const packageVersion = (options.packageVersion ?? "").trim();

  if (!packageVersion) {
    return {
      ok: false,
      message: 'Error: "version" is missing or empty in package.json.',
    };
  }

  // Manual workflow_dispatch on a branch without an explicit tag input runs as
  // a dry run against package.json's current version.
  if (eventName === "workflow_dispatch" && refType !== "tag" && !inputTag) {
    return {
      ok: true,
      message: `Dry run on ref "${refName || "unknown"}": package.json version is ${packageVersion} (expected tag: v${packageVersion}).`,
    };
  }

  const candidateTag =
    eventName === "workflow_dispatch" && inputTag ? inputTag : refName;

  if (!candidateTag) {
    return {
      ok: false,
      message: `Error: Release tag is empty (package.json version: ${packageVersion}).`,
    };
  }

  if (!candidateTag.startsWith("v")) {
    return {
      ok: false,
      message: `Error: Release tag "${candidateTag}" must start with "v" (package.json version: ${packageVersion}).`,
    };
  }

  const tagVersion = candidateTag.slice(1);

  if (tagVersion !== packageVersion) {
    return {
      ok: false,
      message: [
        `Tag version: ${tagVersion} (tag: ${candidateTag})`,
        `package.json version: ${packageVersion}`,
        `Error: Tag version (${tagVersion}) does not match package.json version (${packageVersion}).`,
      ].join("\n"),
    };
  }

  return {
    ok: true,
    message: `Verified release tag ${candidateTag} matches package.json version ${packageVersion}.`,
  };
}

/**
 * CLI entry point.
 */
function main() {
  const packageJsonPath = join(import.meta.dirname, "..", "package.json");
  const pkg = JSON.parse(readFileSync(packageJsonPath, "utf8"));

  const result = verifyReleaseTag({
    eventName: process.env.EVENT_NAME,
    refName: process.env.REF_NAME,
    refType: process.env.REF_TYPE,
    inputTag: process.env.INPUT_TAG,
    packageVersion: typeof pkg.version === "string" ? pkg.version : "",
  });

  if (result.ok) {
    console.log(result.message);
    return;
  }

  console.error(result.message);
  process.exit(1);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main();
}
