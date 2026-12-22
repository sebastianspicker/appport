import assert from "node:assert/strict";
import test from "node:test";

import {
  frontendFeatureImportFailures,
  frontendNativeImportFailures,
  importSpecifiers,
} from "./verify-architecture.mjs";

const frontendRoot = "apps/windows-client/src";

test("reads import forms that carry quotes, comments, or template literals", () => {
  for (const [source, expected] of [
    [
      'import {\n  // the user\'s bridge; really\n  invoke,\n} from "@tauri-apps/api/core";',
      "@tauri-apps/api/core",
    ],
    ["await import(`@tauri-apps/api/core`);", "@tauri-apps/api/core"],
    [
      'await import(/* @vite-ignore */ "@tauri-apps/api/core");',
      "@tauri-apps/api/core",
    ],
    ["await import(`../session/${name}.ts`);", "../session/"],
    ['import.meta.glob("../session/*.ts");', "../session/*.ts"],
    [
      'import.meta.glob(["../session/*.ts"], { eager: true });',
      "../session/*.ts",
    ],
    ['type View = import("../session").View;', "../session"],
    ['import bridge = require("@tauri-apps/api");', "@tauri-apps/api"],
  ]) {
    assert.deepEqual(importSpecifiers(source), [expected], source);
  }
});

test("only native-bridge imports Tauri packages", () => {
  const plugin =
    'import { writeText } from "@tauri-apps/plugin-clipboard-manager";';
  const core = 'import { invoke } from "@tauri-apps/api/core";';
  for (const source of [plugin, core]) {
    const bridge = `${frontendRoot}/native-bridge/native.ts`;
    assert.deepEqual(frontendNativeImportFailures(bridge, source), []);
    assert.equal(
      frontendNativeImportFailures(`${frontendRoot}/support/x.ts`, source)
        .length,
      1,
    );
  }
  const path = `${frontendRoot}/native-bridge/native.ts`;
  for (const specifier of [
    "@tauri-apps/plugin-shell",
    "@tauri-apps/api/window",
  ]) {
    assert.deepEqual(
      frontendNativeImportFailures(path, `import x from "${specifier}";`),
      [
        `${path} imports ${specifier}; only native-bridge may import Tauri's core and clipboard modules`,
      ],
    );
  }
});

test("reads specifiers that are wrapped or joined", () => {
  const path = `${frontendRoot}/catalog/Card.tsx`;
  for (const argument of [
    '"@tauri-apps/api/" + "core"',
    '"@tauri-apps/api/core" as string',
    '("@tauri-apps/api/core" satisfies string)',
  ]) {
    const source = `await import(${argument});`;
    assert.equal(
      frontendNativeImportFailures(path, source).length,
      1,
      argument,
    );
  }
});

test("follows paths and glob patterns into another feature", () => {
  const path = `${frontendRoot}/catalog/Card.tsx`;
  const count = (source) => frontendFeatureImportFailures(path, source).length;
  for (const source of [
    'await import("../session/" + name);',
    'await import("../session/x" as string);',
    'import x from "../../src/session/x";',
    'import x from "/src/session/x";',
    'import.meta.glob("../{session,support}/*.ts");',
    'import.meta.glob("../*/useSession.ts");',
  ]) {
    assert.equal(count(source), 1, source);
  }
  for (const source of [
    'import x from "./model";',
    'import x from "../sessionless";',
    'import x from "react";',
    'import.meta.glob("./*.ts");',
    'import.meta.glob("../ui/*.tsx");',
  ]) {
    assert.equal(count(source), 0, source);
  }
});

test("keeps feature folders independent", () => {
  const path = `${frontendRoot}/catalog/Card.tsx`;
  assert.deepEqual(
    frontendFeatureImportFailures(path, 'import x from "../session/x";'),
    [
      `${path} imports ../session/x; feature implementation modules must remain independent`,
    ],
  );
  for (const [file, source] of [
    [path, 'import x from "../i18n/copy";'],
    [`${frontendRoot}/catalog/Card.test.tsx`, 'import x from "../session";'],
    [`${frontendRoot}/app/App.tsx`, 'import x from "../session";'],
  ]) {
    assert.deepEqual(frontendFeatureImportFailures(file, source), []);
  }
});
