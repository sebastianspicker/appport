import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";

import { runGateCommands } from "./alpha-evidence/commands.mjs";
import {
  sourceGateCommands,
  sourceGateCompositionFailures,
} from "./source-gates.mjs";

const root = resolve(import.meta.dirname, "..");
const scripts = JSON.parse(readFileSync(resolve(root, "package.json"))).scripts;

test("source gates compose static quality and dedicated Clippy once", () => {
  assert.deepEqual(sourceGateCompositionFailures(scripts), []);
});

test("Cargo builds and tests never rewrite the lockfile", () => {
  const workflow = readFileSync(
    resolve(root, ".github/workflows/verify.yml"),
    "utf8",
  );
  const commands = [...Object.values(scripts), ...workflow.split("\n")].filter(
    (line) => /\bcargo (?:build|check|clippy|test)\b/.test(line),
  );
  assert.equal(commands.length, 7);
  for (const command of commands) assert.match(command, / --locked /);
});

test("source gate composition rejects nested or duplicate Clippy", () => {
  const commands = sourceGateCommands.map((command) => [...command]);
  commands.find(([name]) => name === "quality")[2] = ["quality:source"];
  commands.push(["extra-clippy", "pnpm", ["rust:clippy"]]);

  assert.deepEqual(sourceGateCompositionFailures(scripts, commands), [
    "quality gate must invoke pnpm quality:source:static exactly once",
    "aggregate source gates must run dedicated Clippy exactly once",
  ]);
});

test("source gate composition rejects weakened static quality", () => {
  const exact = scripts["quality:source:static"];
  for (const weakened of [
    "pnpm quality:lint:source",
    exact.replaceAll("&&", ";"),
    `${exact} || true`,
    exact.replace("&& pnpm quality:size:source", ""),
  ]) {
    assert.deepEqual(
      sourceGateCompositionFailures({
        ...scripts,
        "quality:source:static": weakened,
      }),
      [
        ...(/;|\|\|/.test(weakened)
          ? ["package script quality:source:static must not hide a failure"]
          : []),
        `quality:source:static must be exactly: ${exact}`,
      ],
      weakened,
    );
  }
});

test("source gate composition rejects scripts that hide a failure", () => {
  for (const [name, command] of [
    ["docs:verify", "node scripts/verify-docs.mjs || true"],
    ["architecture:check", "true"],
    ["tooling:test", "node --test | cat"],
    ["evidence:test", "node --test & true"],
    ["rust:test", `${scripts["rust:test"]}; exit 0`],
    ["frontend:test", "echo passed"],
    ["verify:source", "echo passed"],
    ["demo:artifact-check", ""],
    ["quality:size:demo", "node scripts/check-source-size.mjs && :"],
  ]) {
    assert.deepEqual(
      sourceGateCompositionFailures({ ...scripts, [name]: command }),
      [`package script ${name} must not hide a failure`],
      command,
    );
  }
});

test("runs exactly the expected source gates", () => {
  assert.deepEqual(
    sourceGateCommands.map(([name]) => name),
    [
      "toolchain",
      "format",
      "documentation",
      "architecture",
      "tooling-tests",
      "evidence-tests",
      "qualification",
      "quality",
      "frontend-types",
      "frontend-tests",
      "frontend-build",
      "rust-format",
      "rust-clippy",
      "rust-tests",
      "rust-check",
    ],
  );
});

test("type-checks the Vite configuration of both apps", () => {
  for (const app of ["web-demo", "windows-client"]) {
    const path = resolve(root, "apps", app, "tsconfig.json");
    const { include } = JSON.parse(readFileSync(path, "utf8"));
    assert.ok(include.includes("vite.config.ts"), app);
  }
});

test("gate runner reports the output of failed gates only", () => {
  const failures = [];
  const node = process.execPath;
  const gates = runGateCommands(
    root,
    [
      ["passing", node, ["-e", "console.log('quiet')"]],
      ["failing", node, ["-e", "console.error('gate broke'); process.exit(3)"]],
    ],
    (name, output) => failures.push([name, output.trim()]),
  );

  assert.deepEqual(
    gates.map(({ name, exitStatus }) => [name, exitStatus]),
    [
      ["passing", 0],
      ["failing", 3],
    ],
  );
  assert.deepEqual(failures, [["failing", "gate broke"]]);
  assert.equal(Object.hasOwn(gates[1], "output"), false);
});
