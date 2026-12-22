import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  documentationLinkFailures,
  trackedTargetFailures,
} from "./documentation-links.mjs";

function check(context, lines, checker = documentationLinkFailures, ...extra) {
  const root = mkdtempSync(join(tmpdir(), "appport-links-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, "docs/a_(old).md"), "# A\n");
  writeFileSync(join(root, "docs/private.md"), "# Private\n");
  const page = join(root, "README.md");
  const contents = lines.join("\n");
  writeFileSync(page, contents);
  return checker(root, page, new Map([[page, contents]]), ...extra);
}

test("finds broken targets in every link form", (context) => {
  for (const source of [
    "[x](docs/gone_(old).md)",
    "[wrapped\nlink text](docs/gone.md)",
    "[x][ref]\n\n[ref]: docs/gone.md",
    '<img alt="x"\n  src="docs/gone.png">',
    "[x](/docs/gone.md)",
    "[![badge](docs/a_(old).md)](docs/gone.md)",
  ]) {
    const failures = check(context, [source]);
    assert.equal(failures.length, 1, source);
    assert.match(failures[0], /^README\.md links to missing .*gone/);
  }
});

test("accepts the same forms when the target exists", (context) => {
  assert.deepEqual(
    check(context, [
      "[x](docs/a_(old).md) [y](/docs/a_(old).md) [z](//example.test/x)",
      "[ref]: <docs/a_(old).md>",
      "[^1]: a footnote",
      '<img src="https://example.test/x.png">',
    ]),
    [],
  );
});

test("computes heading anchors as GitHub does", (context) => {
  assert.deepEqual(
    check(context, [
      "## Build & run",
      "## native_commands and _emphasis_",
      "```sh",
      "# not a heading",
      "```",
      "[a](#build--run) [b](#native_commands-and-emphasis)",
      "[c](#build-run)",
      "[d](#not-a-heading)",
    ]),
    [
      "README.md links to missing anchor #build-run in README.md",
      "README.md links to missing anchor #not-a-heading in README.md",
    ],
  );
});

test("can require link targets to be tracked", (context) => {
  assert.deepEqual(
    check(
      context,
      ["[x](docs/private.md) [y](docs/a_(old).md) [z](docs/) [w](gone.md)"],
      trackedTargetFailures,
      ["README.md", "docs/a_(old).md"],
    ),
    ["README.md links to untracked docs/private.md"],
  );
});
