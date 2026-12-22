import assert from "node:assert/strict";
import test from "node:test";

import { pinnedToolchain, toolchainFailures } from "./verify-toolchain.mjs";

const pinned = { pnpm: "11.6.0", rustc: "1.96.0" };
const found = {
  node: "v26.5.1",
  pnpm: "11.6.0",
  rustc: "rustc 1.96.0 (abc 2026-05-01)",
};

test("accepts the pinned toolchain", () => {
  assert.deepEqual(toolchainFailures(found, pinned), []);
});

test("rejects another Node, pnpm, or rustc version", () => {
  for (const [tool, version, expected] of [
    ["node", "v24.1.0", "Node 26.5.x"],
    ["pnpm", "11.7.0", "pnpm 11.6.0"],
    ["rustc", "rustc 1.97.0 (abc 2026-07-01)", "rustc 1.96.0"],
    ["rustc", "rustc 1.96.01", "rustc 1.96.0"],
  ]) {
    assert.deepEqual(
      toolchainFailures({ ...found, [tool]: version }, pinned),
      [`${expected} is required for alpha verification; found ${version}.`],
      version,
    );
  }
});

test("reads the pins from the repository files", () => {
  assert.deepEqual(
    pinnedToolchain(
      '{"packageManager":"pnpm@11.6.0+sha512.abc"}',
      '[toolchain]\nchannel = "1.96.0"\n',
    ),
    pinned,
  );
});
