#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { commandOutput } from "./alpha-evidence/commands.mjs";

export function pinnedToolchain(packageJson, rustToolchain) {
  const { packageManager } = JSON.parse(packageJson);
  return {
    pnpm: /^pnpm@(\d+\.\d+\.\d+)/.exec(packageManager)?.[1],
    rustc: /^channel\s*=\s*"([^"]+)"/m.exec(rustToolchain)?.[1],
  };
}

export function toolchainFailures(found, pinned) {
  return [
    ["Node 26.5.x", /^v26\.5\.\d+$/.test(found.node), found.node],
    [`pnpm ${pinned.pnpm}`, found.pnpm === pinned.pnpm, found.pnpm],
    [
      `rustc ${pinned.rustc}`,
      found.rustc.split(" ")[1] === pinned.rustc,
      found.rustc,
    ],
  ]
    .filter(([, matches]) => !matches)
    .map(
      ([expected, , version]) =>
        `${expected} is required for alpha verification; found ${version}.`,
    );
}

function run() {
  const root = resolve(import.meta.dirname, "..");
  const read = (path) => readFileSync(resolve(root, path), "utf8");
  const failures = toolchainFailures(
    {
      node: process.version,
      pnpm: commandOutput(root, "pnpm", ["--version"]),
      rustc: commandOutput(root, "rustc", ["--version"]),
    },
    pinnedToolchain(read("package.json"), read("rust-toolchain.toml")),
  );
  if (failures.length > 0) {
    console.error(failures.map((failure) => `- ${failure}`).join("\n"));
    process.exitCode = 1;
  }
}

if (import.meta.main) run();
