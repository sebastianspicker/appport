import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

import {
  errorKindNames,
  rustSourceFailures,
  unknownRustModuleFailures,
} from "./verify-architecture.mjs";

const rustRoot = "apps/windows-client/src-tauri/src";

function assertFailures(file, sources, messages) {
  const path = `${rustRoot}/${file}`;
  for (const source of sources) {
    assert.deepEqual(
      rustSourceFailures(path, source),
      messages.map((message) => `${path} ${message}`),
      source,
    );
  }
}

const pure = "crosses the pure domain boundary";
const adapter = "depends on infrastructure; call an application service";

test("resolves relative and absolute paths before the layer checks", () => {
  assertFailures(
    "domain/device.rs",
    [
      "use super::super::infrastructure::logging;",
      "use super::{super::infrastructure::logging};",
      "use self::super::super::infrastructure::logging;",
      "use ::std::fs;",
      "use ::tauri::Manager;",
      "fn f() { $crate::infrastructure::logging::write(); }",
      "#[cfg(test)]\nmod tests {\n    use super::super::super::infrastructure::logging;\n}",
    ],
    [pure],
  );
  assertFailures(
    "infrastructure/relution/mod.rs",
    ["use super::journal::ActionJournal;"],
    ["crosses the Relution adapter boundary"],
  );
  assertFailures(
    "interface/commands.rs",
    [
      "use super::super::infrastructure::windows;",
      "use ::reqwest::Client;",
      "fn f() { ::rusqlite::Connection::open_in_memory(); }",
    ],
    [adapter],
  );
});

test("accepts relative paths that stay inside their layer", () => {
  assertFailures(
    "domain/device.rs",
    [
      "use super::catalog::CatalogEntry;",
      "mod tests {\n    use super::{match_device, same_uuid};\n}",
      "mod tests {\n    mod inner { use super::super::same_uuid; }\n}",
    ],
    [],
  );
});

test("rejects renaming the crate or a restricted crate", () => {
  const renamed = "renames the crate or a restricted crate";
  assertFailures(
    "application/catalog.rs",
    [
      "use crate as app;",
      "extern crate self as app;",
      "use super as app;",
      "use crate::{self as app};",
      "use super::super as app;",
      "use reqwest as http;",
      "use ::reqwest::{self as http};",
      "use {std as s};",
      "extern crate tauri as shell;",
    ],
    [renamed],
  );
  assertFailures(
    "application/catalog.rs",
    [
      "use reqwest::Client as HttpClient;",
      "fn f(windows: u8) -> u32 { windows as u32 }",
    ],
    [],
  );
});

test("rejects a bare std::time import in the domain", () => {
  assertFailures(
    "domain/device.rs",
    [
      "use std::time;\nfn f() { time::SystemTime::now(); }",
      "use std::{time};",
      "use std::{time as clock};",
      "use std::time::{self, Duration};",
    ],
    [pure],
  );
  assertFailures("domain/device.rs", ["use std::time::Duration;"], []);
});

test("rejects globs inside groups", () => {
  assertFailures(
    "application/catalog.rs",
    [
      "use super::{*};",
      "use crate::domain::{ *, };",
      "use crate::domain::{catalog, *};",
    ],
    ["contains a glob import"],
  );
});

test("treats qualification.rs as part of the qualification layer", () => {
  assertFailures(
    "qualification.rs",
    ["fn entry(value: dto::App) {}"],
    ["references Relution DTOs; consume domain values from the adapter"],
  );
});

test("rejects top-level modules that no layer rule covers", () => {
  const known = [
    "application",
    "bin",
    "build_config.rs",
    "domain",
    "error.rs",
    "infrastructure",
    "interface",
    "lib.rs",
    "main.rs",
    "qualification",
    "qualification.rs",
    "self_check.rs",
    ".DS_Store",
  ];
  assert.deepEqual(unknownRustModuleFailures(known), []);
  assert.deepEqual(unknownRustModuleFailures([...known, "services", "x.rs"]), [
    `${rustRoot}/services is not a known top-level module`,
    `${rustRoot}/x.rs is not a known top-level module`,
  ]);
});

const classified =
  "classifies errors by message text; match the typed error kind";

test("rejects the other ways to classify an error by its text", () => {
  assertFailures(
    "application/actions.rs",
    [
      'fn f(m: &str) { m.strip_prefix("offline:"); }',
      'fn f(m: &str) -> bool { m.starts_with(r"offline:") }',
      'fn f(m: &str) -> bool { m.contains(r#"server: x"#) }',
      'fn f(m: &str) -> bool { m.contains("offline") }',
      'fn f(m: &str) -> bool { m.starts_with("session-expired") }',
      "fn f(m: &str) -> bool { m.split_once(':').is_some_and(|(k, _)| k == \"offline\") }",
      'fn f(m: &str) { match m.split_once(": ") { Some(("server", _)) => (), _ => () } }',
      "fn f(m: &str) { let (k, _) = m.split_once(':').unwrap(); match k { \"unknown\" => (), _ => () } }",
    ],
    [classified],
  );
  assertFailures(
    "application/actions.rs",
    [
      "fn f(line: &str) { line.split_once(' '); }",
      'fn f(v: &str) -> bool { v.contains("offline-banner") }',
      'const KIND: &str = "offline";',
    ],
    [],
  );
});

test("knows every error kind name that the crate renders", () => {
  const source = readFileSync(
    resolve(import.meta.dirname, "..", rustRoot, "error.rs"),
    "utf8",
  );
  const rendered = [...source.matchAll(/Self::\w+ => "([\w-]+)"/g)];
  assert.deepEqual(
    rendered.map(([, name]) => name),
    [...errorKindNames],
  );
});
