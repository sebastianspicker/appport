#!/usr/bin/env node

import { extname, join, relative, resolve } from "node:path";
import { execFileSync } from "node:child_process";

import {
  documentationLinkFailures,
  trackedTargetFailures,
} from "./documentation-links.mjs";

const root = resolve(import.meta.dirname, "..");
const fileSystem = process.getBuiltinModule("node:fs");
const failures = [];
const allowedPnpmCommands = new Set(["install", "exec", "dlx", "add"]);

function verifyDocumentation() {
  const markdownFiles = trackedMarkdownFiles(root);
  const markdownContents = new Map(
    markdownFiles.map((path) => [path, readText(path)]),
  );

  const tracked = execFileSync("git", ["ls-files", "-z"], {
    cwd: root,
    encoding: "utf8",
  }).split("\0");
  for (const path of markdownFiles) {
    failures.push(
      ...documentationLinkFailures(root, path, markdownContents),
      ...trackedTargetFailures(root, path, markdownContents, tracked),
    );
  }
  verifyPackageScripts(markdownFiles, markdownContents);
  verifyReleaseVersions();

  if (failures.length > 0) {
    console.error(failures.map((failure) => `- ${failure}`).join("\n"));
    process.exitCode = 1;
  } else {
    console.log(
      `Documentation verification passed for ${markdownFiles.length} Markdown files.`,
    );
  }
}

function verifyPackageScripts(markdownFiles, markdownContents) {
  const rootManifest = readJson(join(root, "package.json"));
  const manifests = new Map();
  for (const path of markdownFiles) {
    const commands = documentedPnpmScripts(markdownContents.get(path));
    for (const failure of missingPnpmScripts(
      commands,
      rootManifest,
      (directory) => packageManifest(directory, manifests),
    )) {
      failures.push(`${relative(root, path)} ${failure}`);
    }
  }
}

export function documentedPnpmScripts(contents) {
  const commands = [];
  // Inline code, each line of a code block, and each command joined by a shell operator.
  for (const command of contents.split(/`|\n|&&|\|\||;/)) {
    const [executable, ...arguments_] = command
      .trim()
      .replace(/^(?:[A-Z_]+=\S*\s+)+/, "")
      .split(/\s+/);
    if (executable !== "pnpm") continue;
    const { directory, script } = pnpmScript(arguments_);
    if (script) commands.push({ directory, script });
  }
  return commands;
}

export function missingPnpmScripts(
  commands,
  rootManifest,
  manifestForDirectory,
) {
  const failures = [];
  for (const command of commands) {
    const { script } = command;
    if (allowedPnpmCommands.has(script)) continue;
    const manifest = manifestForCommand(
      command,
      rootManifest,
      manifestForDirectory,
    );
    if (hasPnpmScript(manifest, script)) continue;
    failures.push(missingPnpmScriptMessage(command));
  }
  return failures;
}

function manifestForCommand(command, rootManifest, manifestForDirectory) {
  return command.directory
    ? manifestForDirectory(command.directory)
    : rootManifest;
}

function hasPnpmScript(manifest, script) {
  return Boolean(manifest?.scripts && Object.hasOwn(manifest.scripts, script));
}

function missingPnpmScriptMessage({ directory, script }) {
  const directorySuffix = directory ? ` in ${directory}` : "";
  return `references missing package script ${script}${directorySuffix}`;
}

function pnpmScript(arguments_) {
  const [firstArgument, secondArgument, thirdArgument, fourthArgument] =
    arguments_;
  if (firstArgument === "--dir") {
    return {
      directory: secondArgument,
      script: thirdArgument === "run" ? fourthArgument : thirdArgument,
    };
  }
  return {
    directory: undefined,
    script: firstArgument === "run" ? secondArgument : firstArgument,
  };
}

function packageManifest(directory, manifests) {
  if (manifests.has(directory)) return manifests.get(directory);
  const manifestPath = resolve(root, directory, "package.json");
  const manifest =
    isWithinRoot(manifestPath) && exists(manifestPath)
      ? readJson(manifestPath)
      : undefined;
  manifests.set(directory, manifest);
  return manifest;
}

function verifyReleaseVersions() {
  const expected = readJson(join(root, "package.json")).version;
  for (const path of Object.keys(releaseVersionReaders)) {
    failures.push(
      ...releaseVersionFailures(expected, path, readText(join(root, path))),
    );
  }
  failures.push(
    ...workflowVersionFailures(
      expected,
      readText(join(root, ".github/workflows/verify.yml")),
    ),
  );
}

/** The workflow hard-codes the release and MSI versions; any other one is stale. */
export function workflowVersionFailures(expected, workflow) {
  const base = expected.replace(/-alpha\.\d+$/, "");
  const expectedMsi = expected.replace("-alpha.", ".");
  const stale = new Set();
  for (const line of workflow.split("\n")) {
    // Other four-part numbers may be tool versions, unless the line is about MSI.
    const msiLine = /DisplayVersion|installedProductVersion/.test(line);
    for (const [version, release, alpha] of line.matchAll(
      /(?<![\d.])(\d+\.\d+\.\d+)(-alpha)?\.\d+(?!\d)/g,
    )) {
      if (!alpha && !msiLine && release !== base) continue;
      if (version !== expected && version !== expectedMsi) stale.add(version);
    }
  }
  return [...stale].map(
    (version) =>
      `.github/workflows/verify.yml version ${version} differs from ${expected} (MSI ${expectedMsi})`,
  );
}

const packageVersion = (source) => JSON.parse(source).version;
const tauriRoot = "apps/windows-client/src-tauri";
const releaseVersionReaders = {
  "apps/web-demo/package.json": packageVersion,
  "apps/windows-client/package.json": packageVersion,
  [`${tauriRoot}/tauri.conf.json`]: packageVersion,
  [`${tauriRoot}/Cargo.toml`]: (source) =>
    firstCapture(/^version\s*=\s*"([^"]+)"/m, source),
  [`${tauriRoot}/Cargo.lock`]: (source) =>
    firstCapture(
      /name\s*=\s*"relution-appport"\s*\nversion\s*=\s*"([^"]+)"/m,
      source,
    ),
};

export function releaseVersionFailures(expected, path, source) {
  const version = releaseVersionReaders[path](source);
  const failures =
    version === expected ? [] : [versionMismatch(path, version, expected)];
  return path === `${tauriRoot}/tauri.conf.json`
    ? [...failures, ...wixVersionFailures(expected, path, JSON.parse(source))]
    : failures;
}

function versionMismatch(file, version, expected) {
  return `${file} version ${version === undefined ? "missing" : version} differs from ${expected}`;
}

function wixVersionFailures(expected, path, tauri) {
  const expectedWix = expected.replace("-alpha.", ".");
  const version = tauri.bundle?.windows?.wix?.version;
  return version === expectedWix
    ? []
    : [
        `${path} WiX version ${version === undefined ? "missing" : version} differs from ${expectedWix}`,
      ];
}

function firstCapture(pattern, contents) {
  const match = pattern.exec(contents);
  if (!match) return undefined;
  const [, capture] = match;
  return capture;
}

function readJson(path) {
  return JSON.parse(readText(path));
}

export function trackedMarkdownFiles(directory) {
  const indexed = execFileSync("git", ["ls-files", "--cached", "-z"], {
    cwd: directory,
    encoding: "utf8",
  });
  return indexed
    .split("\0")
    .filter((path) => path && extname(path) === ".md")
    .map((path) => resolve(directory, path))
    .filter((path) => !isExcluded(path) && exists(path));
}

function exists(path) {
  try {
    fileSystem.accessSync(path);
    return true;
  } catch {
    return false;
  }
}

function readText(path) {
  if (!isWithinRoot(path)) throw new Error(`Path outside repository: ${path}`);
  return fileSystem.readFileSync(path, "utf8");
}

function isWithinRoot(path) {
  const pathFromRoot = relative(root, resolve(path));
  return (
    pathFromRoot === "" ||
    (!pathFromRoot.startsWith("..") && !pathFromRoot.includes("../"))
  );
}

function isExcluded(path) {
  const display = relative(root, path).replaceAll("\\", "/");
  if (
    /^(?:design-preview(?:\/|$)|output\/product-design-exploration-[^/]*(?:\/|$))/.test(
      display,
    )
  ) {
    return true;
  }
  return /(?:^|\/)(?:\.codacy|\.codegraph|\.git|\.local|\.next|\.repowise|\.serena|\.worktrees|coverage|dist|node_modules|release-artifacts|target)(?:\/|$)/.test(
    display,
  );
}

if (import.meta.main) verifyDocumentation();
