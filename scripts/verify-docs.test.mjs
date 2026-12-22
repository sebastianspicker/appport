import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { documentationLinkFailures } from "./documentation-links.mjs";

import {
  documentedPnpmScripts,
  missingPnpmScripts,
  releaseVersionFailures,
  trackedMarkdownFiles,
  workflowVersionFailures,
} from "./verify-docs.mjs";

test("extracts root and package-scoped pnpm scripts", () => {
  assert.deepEqual(
    documentedPnpmScripts(
      "Run `pnpm verify:source` and `pnpm --dir apps/web-demo run test`.",
    ),
    [
      { directory: undefined, script: "verify:source" },
      { directory: "apps/web-demo", script: "test" },
    ],
  );
});

test("extracts every pnpm script from code blocks and chained commands", () => {
  assert.deepEqual(
    documentedPnpmScripts(
      "```sh\npnpm install --frozen-lockfile\npnpm demo:build\n```\nRun `pnpm first && pnpm second`.",
    ).map(({ script }) => script),
    ["install", "demo:build", "first", "second"],
  );
});

test("extracts a pnpm script behind environment variables", () => {
  assert.deepEqual(documentedPnpmScripts("Run `A_B=true C= pnpm rust:test`."), [
    { directory: undefined, script: "rust:test" },
  ]);
});

test("reports missing root and package-scoped scripts", () => {
  const commands = documentedPnpmScripts(
    "Run `pnpm missing` and `pnpm --dir apps/web-demo absent`.",
  );
  assert.deepEqual(
    missingPnpmScripts(commands, { scripts: {} }, () => ({ scripts: {} })),
    [
      "references missing package script missing",
      "references missing package script absent in apps/web-demo",
    ],
  );
});

test("rejects broken files, anchors, and escaped documentation references", () => {
  const root = mkdtempSync(join(tmpdir(), "appport-doc-links-"));
  try {
    const page = join(root, "README.md");
    const contents = [
      "# Existing heading",
      "[valid](#existing-heading)",
      "[missing file](missing.md)",
      "[missing heading](#absent)",
      "[outside](../outside.md)",
      "[malformed](100%.md)",
      "[malformed anchor](#100%)",
      "[external](https://example.test/)",
    ].join("\n");
    writeFileSync(page, contents);
    assert.deepEqual(
      documentationLinkFailures(root, page, new Map([[page, contents]])),
      [
        "README.md links to missing missing.md",
        "README.md links to missing anchor #absent in README.md",
        "README.md links outside the repository",
        "README.md links to malformed 100%.md",
        "README.md links to malformed #100%",
      ],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("flags release and MSI versions in the workflow that differ from package.json", () => {
  const current = "0.1.0-alpha.4";
  assert.deepEqual(
    workflowVersionFailures(
      current,
      "release-artifacts/0.1.0-alpha.4/a.msi DisplayVersion -eq '0.1.0.4'\ntool 1.2.0.9",
    ),
    [],
  );
  assert.deepEqual(
    workflowVersionFailures(
      current,
      "release-artifacts/0.1.0-alpha.3/a.msi DisplayVersion -eq '0.1.0.3'",
    ),
    [
      `.github/workflows/verify.yml version 0.1.0-alpha.3 differs from ${current} (MSI 0.1.0.4)`,
      `.github/workflows/verify.yml version 0.1.0.3 differs from ${current} (MSI 0.1.0.4)`,
    ],
  );
});

test("flags a stale workflow version after the base version changes", () => {
  const workflow = [
    "release-artifacts/0.1.0-alpha.4/a.msi",
    "$_.DisplayVersion -eq '0.1.0.4'",
    "-NotePropertyName installedProductVersion -NotePropertyValue '0.1.0.4'",
    "tool 1.2.0.9",
  ].join("\n");
  for (const bumped of ["0.1.1-alpha.1", "0.2.0-alpha.1"]) {
    const msi = bumped.replace("-alpha.", ".");
    const suffix = `differs from ${bumped} (MSI ${msi})`;
    assert.deepEqual(workflowVersionFailures(bumped, workflow), [
      `.github/workflows/verify.yml version 0.1.0-alpha.4 ${suffix}`,
      `.github/workflows/verify.yml version 0.1.0.4 ${suffix}`,
    ]);
  }
});

test("compares the version in every release file", () => {
  const app = "apps/windows-client";
  const current = "0.1.0-alpha.4";
  for (const [path, source] of [
    [`${app}/package.json`, '{"version":"0.1.0-alpha.3"}'],
    ["apps/web-demo/package.json", '{"version":"0.1.0-alpha.3"}'],
    [`${app}/src-tauri/Cargo.toml`, 'version = "0.1.0-alpha.3"'],
    [
      `${app}/src-tauri/Cargo.lock`,
      'name = "relution-appport"\nversion = "0.1.0-alpha.3"',
    ],
  ]) {
    assert.deepEqual(releaseVersionFailures(current, path, source), [
      `${path} version 0.1.0-alpha.3 differs from ${current}`,
    ]);
  }
  const tauri = `${app}/src-tauri/tauri.conf.json`;
  assert.deepEqual(
    releaseVersionFailures(
      current,
      tauri,
      '{"version":"0.1.0-alpha.4","bundle":{"windows":{"wix":{"version":"0.1.0.3"}}}}',
    ),
    [`${tauri} WiX version 0.1.0.3 differs from 0.1.0.4`],
  );
});

test("public documentation discovery excludes ignored and untracked local records", () => {
  const root = mkdtempSync(join(tmpdir(), "appport-public-docs-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: root });
    writeFileSync(join(root, ".gitignore"), "ALPHA_AUDIT_LEDGER.md\n");
    writeFileSync(join(root, "README.md"), "# Public documentation\n");
    execFileSync("git", ["add", "README.md"], { cwd: root });
    writeFileSync(
      join(root, "ALPHA_AUDIT_LEDGER.md"),
      "Internal `pnpm gone`\n",
    );
    writeFileSync(join(root, "private-draft.md"), "Internal working draft\n");
    assert.deepEqual(trackedMarkdownFiles(root), [join(root, "README.md")]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
