#!/usr/bin/env node

import { existsSync, readFileSync, statSync } from "node:fs";
import { relative, resolve } from "node:path";

import { workflowFailures } from "./workflow-contracts.mjs";
import {
  errorKindNames,
  rustRoot,
  rustSourceFailures,
  unknownRustModuleFailures,
} from "./rust-layers.mjs";

import {
  frontendFeatureImportFailures,
  frontendNativeImportFailures,
  frontendRoot,
  importSpecifiers,
} from "./frontend-layers.mjs";

export {
  frontendFeatureImportFailures,
  frontendNativeImportFailures,
  importSpecifiers,
};
export { errorKindNames, rustSourceFailures, unknownRustModuleFailures };

const root = resolve(import.meta.dirname, "..");
const requiredDirectories = [
  ...["app", "catalog", "session", "support", "native-bridge"].map(
    (layer) => `${frontendRoot}/${layer}`,
  ),
  ...[
    "interface",
    "application",
    "domain",
    "infrastructure",
    "qualification",
  ].map((layer) => `${rustRoot}/${layer}`),
];
const workflowRoot = ".github/workflows";
const requiredFiles = [
  `${workflowRoot}/demo-pages.yml`,
  `${workflowRoot}/verify.yml`,
  "apps/windows-client/native-contract.json",
  "apps/windows-client/wire-fixtures.json",
];

function architectureFailures() {
  const failures = requiredLayoutFailures(pathKind);
  verifyFrontendImports(failures);
  verifyWorkflowScripts(failures);
  verifyRustStructure(failures);
  return failures;
}

export function requiredLayoutFailures(kindOf) {
  return [
    ...requiredDirectories
      .filter((path) => kindOf(path) !== "directory")
      .map((path) => `missing required layer directory ${path}`),
    ...requiredFiles
      .filter((path) => kindOf(path) !== "file")
      .map((path) => `missing required contract file ${path}`),
  ];
}

function verifyWorkflowScripts(failures) {
  const scripts = JSON.parse(read("package.json")).scripts ?? {};
  for (const path of sourceFiles(workflowRoot, /\.ya?ml$/)) {
    const fileName = relative(resolve(root, workflowRoot), path);
    failures.push(...workflowFailures(fileName, read(path), scripts));
  }
}

function verifyFrontendImports(failures) {
  for (const path of sourceFiles(frontendRoot, /\.(?:ts|tsx)$/)) {
    const source = read(path);
    const relativePath = relative(root, path).replaceAll("\\", "/");
    failures.push(
      ...frontendNativeImportFailures(relativePath, source),
      ...frontendFeatureImportFailures(relativePath, source),
    );
  }
}

function verifyRustStructure(failures) {
  failures.push(
    ...unknownRustModuleFailures(
      readDirectory(resolve(root, rustRoot)).map((entry) => entry.name),
    ),
  );
  for (const path of sourceFiles(rustRoot, /\.rs$/)) {
    const source = read(path);
    const relativePath = relative(root, path).replaceAll("\\", "/");
    failures.push(...rustSourceFailures(relativePath, source));
  }
}

function sourceFiles(directory, extension) {
  const files = [];
  walk(resolve(root, directory), files);
  return files.filter((path) => extension.test(path));
}

function walk(directory, files) {
  for (const entry of readDirectory(directory)) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) walk(path, files);
    else if (entry.isFile()) files.push(path);
  }
}

function readDirectory(directory) {
  return existsSync(directory)
    ? process.getBuiltinModule("node:fs").readdirSync(directory, {
        withFileTypes: true,
      })
    : [];
}

function pathKind(path) {
  const absolute = resolve(root, path);
  if (!existsSync(absolute)) return undefined;
  return statSync(absolute).isDirectory() ? "directory" : "file";
}

function read(path) {
  return readFileSync(path, "utf8");
}

function run() {
  const failures = architectureFailures();
  if (failures.length > 0) {
    console.error(failures.map((failure) => `- ${failure}`).join("\n"));
    process.exitCode = 1;
  } else {
    console.log("Architecture verification passed.");
  }
}

if (import.meta.main) run();
