import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import { parse } from "yaml";

import {
  demoPagesWorkflowFailures,
  verificationWorkflowFailures,
  workflowFailures,
} from "./workflow-contracts.mjs";

const root = resolve(import.meta.dirname, "..");
const scripts = JSON.parse(readFileSync(resolve(root, "package.json"))).scripts;
const verifyWorkflow = readFileSync(
  resolve(root, ".github/workflows/verify.yml"),
  "utf8",
);
const pagesWorkflow = readFileSync(
  resolve(root, ".github/workflows/demo-pages.yml"),
  "utf8",
);

const sourceStep =
  "verify source job must run pnpm verify:source as its own unconditional step";
const pagesStep =
  "Pages build job must run pnpm demo:verify as its own unconditional step";

function mutate(text, from, to) {
  assert.ok(text.includes(from), `fixture is missing ${from}`);
  return text.replace(from, to);
}

test("the real workflows satisfy every contract", () => {
  assert.deepEqual(verificationWorkflowFailures(verifyWorkflow, scripts), []);
  assert.deepEqual(demoPagesWorkflowFailures(pagesWorkflow, scripts), []);
});

test("rejects a run step that invokes a missing package script", () => {
  const verify = mutate(verifyWorkflow, "pnpm verify:source", "pnpm gone");
  assert.deepEqual(verificationWorkflowFailures(verify, scripts), [
    "verify workflow invokes missing package script gone",
    sourceStep,
  ]);
  const pages = mutate(pagesWorkflow, "pnpm demo:verify", "pnpm gone");
  assert.deepEqual(demoPagesWorkflowFailures(pages, scripts), [
    "Pages workflow invokes missing package script gone",
    pagesStep,
  ]);
});

test("ignores pnpm install, exec, and --dir forms", () => {
  const fixture = mutate(
    verifyWorkflow,
    "      - run: pnpm verify:source\n",
    "      - run: pnpm exec tsc && pnpm --dir apps/web-demo run test\n      - run: pnpm verify:source\n",
  );
  assert.deepEqual(verificationWorkflowFailures(fixture, scripts), []);
});

test("rejects actions that are not pinned to a commit SHA", () => {
  const verify = mutate(
    verifyWorkflow,
    "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
    "actions/checkout@v6",
  );
  assert.deepEqual(verificationWorkflowFailures(verify, scripts).slice(0, 1), [
    "verify workflow job source uses actions/checkout@v6 without a full commit SHA pin",
  ]);
  const pages = mutate(
    pagesWorkflow,
    "actions/deploy-pages@368f82528645a54fb793d4d04e342629a3f51346",
    "actions/deploy-pages@368f825",
  );
  assert.deepEqual(demoPagesWorkflowFailures(pages, scripts), [
    "Pages workflow job deploy uses actions/deploy-pages@368f825 without a full commit SHA pin",
  ]);
});

test("rejects widened top-level permissions", () => {
  const verify = mutate(
    verifyWorkflow,
    "permissions:\n  contents: read\n",
    "permissions:\n  contents: write\n",
  );
  assert.deepEqual(verificationWorkflowFailures(verify, scripts), [
    "verify workflow top-level permissions must be exactly contents: read",
  ]);
  const pages = mutate(
    pagesWorkflow,
    "permissions:\n  contents: read\n\nconcurrency",
    "permissions:\n  contents: read\n  pages: write\n\nconcurrency",
  );
  assert.deepEqual(demoPagesWorkflowFailures(pages, scripts), [
    "Pages workflow top-level permissions must be exactly contents: read",
  ]);
});

test("only the Pages deploy job may add Pages permissions", () => {
  const verify = mutate(
    verifyWorkflow,
    "    needs: source\n",
    "    needs: source\n    permissions:\n      contents: read\n      pages: write\n      id-token: write\n",
  );
  assert.deepEqual(verificationWorkflowFailures(verify, scripts), [
    "verify workflow job windows must not widen permissions",
  ]);
  const pages = mutate(
    pagesWorkflow,
    "      id-token: write\n",
    "      id-token: write\n      packages: write\n",
  );
  assert.deepEqual(demoPagesWorkflowFailures(pages, scripts), [
    "Pages workflow job deploy must not widen permissions",
  ]);
});

test("verification rejects a dependent or missing demo job", () => {
  const dependent = mutate(
    verifyWorkflow,
    "  demo:\n",
    "  demo:\n    needs: source\n",
  );
  assert.deepEqual(verificationWorkflowFailures(dependent, scripts), [
    "verify demo job must remain independent",
  ]);
  const renamed = mutate(verifyWorkflow, "  demo:\n", "  browser:\n");
  assert.deepEqual(verificationWorkflowFailures(renamed, scripts), [
    "verify workflow is missing an independent demo job",
  ]);
});

test("verification rejects a demo job that skips demo:verify", () => {
  const fixture = mutate(verifyWorkflow, "pnpm demo:verify", "pnpm demo:check");
  assert.deepEqual(verificationWorkflowFailures(fixture, scripts), [
    "verify demo job must run pnpm demo:verify as its own unconditional step",
  ]);
});

test("Pages rejects automatic triggers", () => {
  for (const event of ["push", "pull_request", "pull_request_target"]) {
    const fixture = mutate(
      pagesWorkflow,
      "  workflow_dispatch:\n",
      `  ${event}:\n  workflow_dispatch:\n`,
    );
    assert.deepEqual(demoPagesWorkflowFailures(fixture, scripts), [
      ...(event === "pull_request_target"
        ? ["Pages workflow must not use pull_request_target"]
        : []),
      "Pages workflow must run only by manual dispatch",
    ]);
  }
});

test("Pages build and deployment require manual main-branch execution", () => {
  const condition =
    "github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'";
  const fixture = mutate(pagesWorkflow, condition, "always()");
  assert.deepEqual(demoPagesWorkflowFailures(fixture, scripts), [
    "Pages build must require manual dispatch on main",
  ]);
});

test("general CI requires the PR author and Windows qualification is manual", () => {
  const actor = mutate(
    verifyWorkflow,
    "github.event.pull_request.user.login",
    "github.actor",
  );
  assert.deepEqual(verificationWorkflowFailures(actor, scripts), [
    "verify job source has an unsafe trigger condition",
  ]);
  const windows = mutate(
    verifyWorkflow,
    "github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'",
    "always()",
  );
  assert.deepEqual(verificationWorkflowFailures(windows, scripts), [
    "verify job windows has an unsafe trigger condition",
  ]);
  const push = mutate(
    verifyWorkflow,
    "  pull_request:\n",
    "  push:\n  pull_request:\n",
  );
  assert.deepEqual(verificationWorkflowFailures(push, scripts), [
    "verify workflow must allow only pull requests and manual dispatch",
  ]);
});

test("Pages rejects a build that skips verification or uploads another path", () => {
  const skipped = mutate(pagesWorkflow, "pnpm demo:verify", "pnpm demo:build");
  assert.deepEqual(demoPagesWorkflowFailures(skipped, scripts), [pagesStep]);
  const artifact = mutate(
    pagesWorkflow,
    "path: apps/web-demo/dist",
    "path: apps/windows-client/dist",
  );
  assert.deepEqual(demoPagesWorkflowFailures(artifact, scripts), [
    "Pages build job must upload only the demo dist artifact",
  ]);
});

test("Pages rejects a deploy job that does not need build", () => {
  const fixture = mutate(pagesWorkflow, "    needs: build\n", "");
  assert.deepEqual(demoPagesWorkflowFailures(fixture, scripts), [
    "Pages deploy job must deploy the existing build artifact",
  ]);
});

const securityWorkflow = readFileSync(
  resolve(root, ".github/workflows/security.yml"),
  "utf8",
);

test("applies the common contracts to every workflow", () => {
  assert.deepEqual(
    workflowFailures("security.yml", securityWorkflow, scripts),
    [],
  );
  const unpinned = mutate(
    securityWorkflow,
    "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
    "actions/checkout@main",
  );
  assert.deepEqual(workflowFailures("security.yml", unpinned, scripts), [
    "security.yml workflow job audit uses actions/checkout@main without a full commit SHA pin",
  ]);
  for (const trigger of [
    "on: pull_request_target",
    "on: [push, pull_request_target]",
    "on:\n  pull_request_target:",
  ]) {
    assert.deepEqual(
      workflowFailures(
        "x.yml",
        `${trigger}\npermissions: write-all\njobs: {}\n`,
        scripts,
      ),
      [
        "x.yml workflow top-level permissions must be exactly contents: read",
        "x.yml workflow must not use pull_request_target",
      ],
    );
  }
});

test("requires a commit SHA for reusable workflows", () => {
  const reusable =
    "on: push\npermissions:\n  contents: read\njobs:\n  call:\n    uses: evil/repo/.github/workflows/x.yml@main # v1.0.0\n";
  assert.deepEqual(workflowFailures("x.yml", reusable, scripts), [
    "x.yml workflow job call uses evil/repo/.github/workflows/x.yml@main without a full commit SHA pin",
  ]);
});

function assertVerify(from, to, failures) {
  const fixture = mutate(verifyWorkflow, from, to);
  assert.deepEqual(
    verificationWorkflowFailures(fixture, scripts),
    failures,
    to,
  );
}

test("the source job cannot be removed or weakened", () => {
  const run = "      - run: pnpm verify:source\n";
  assertVerify(run, "      - run: pnpm verify:source || true\n", [
    "verify workflow job source must not ignore failures with || true",
    sourceStep,
  ]);
  assertVerify(run, "      - run: pnpm verify:toolchain\n", [sourceStep]);
  assertVerify(run, `${run.trimEnd()}\n        if: false\n`, [sourceStep]);
  assertVerify(run, `${run.trimEnd()}\n        continue-on-error: true\n`, [
    "verify workflow job source must not use continue-on-error",
  ]);
  assertVerify("  source:\n", "  other:\n", [sourceStep]);
  assertVerify("  demo:\n", "  demo:\n    continue-on-error: true\n", [
    "verify workflow job demo must not use continue-on-error",
  ]);
});

test("the Windows candidate keeps its prerequisites", () => {
  const failure =
    "verify windows job must need source and use the qualification environment";
  assertVerify("    needs: source\n", "", [failure]);
  assertVerify("    environment: qualification\n", "", [failure]);
});

test("every checkout drops its credentials", () => {
  assertVerify("persist-credentials: false", "persist-credentials: true", [
    "verify workflow job source must set persist-credentials: false on checkout",
  ]);
});

test("every pinned action names its version on the same line", () => {
  assertVerify("ba90b1 # v7.0.1\n", "ba90b1\n", [
    "verify workflow must name the version of actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 in a trailing comment",
  ]);
});

test("the demo and audit gates cannot be skipped or masked", () => {
  const run = "      - run: pnpm demo:verify\n";
  const demoStep =
    "verify demo job must run pnpm demo:verify as its own unconditional step";
  const skipped = `${run.trimEnd()}\n        if: false\n`;
  assertVerify(run, skipped, [demoStep]);
  for (const step of [
    skipped,
    "      - run: |\n          exit 0\n          pnpm demo:verify\n",
    "      - run: |\n          set +e\n          pnpm demo:verify\n          true\n",
  ]) {
    const pages = mutate(pagesWorkflow, run, step);
    assert.deepEqual(demoPagesWorkflowFailures(pages, scripts), [pagesStep]);
  }
  const auditStep =
    "security.yml workflow audit job must run pnpm audit --audit-level low as its own unconditional step";
  const audit = "run: pnpm audit --audit-level low\n";
  for (const step of [
    "run: echo skipped\n",
    `${audit}        if: false\n`,
    "run: pnpm audit --audit-level low; exit 0\n",
  ]) {
    const security = mutate(securityWorkflow, audit, step);
    assert.deepEqual(workflowFailures("security.yml", security, scripts), [
      auditStep,
    ]);
  }
  const rustAudit =
    "run: cargo audit --file apps/windows-client/src-tauri/Cargo.lock\n";
  assert.deepEqual(
    workflowFailures(
      "security.yml",
      mutate(securityWorkflow, rustAudit, "run: echo skipped\n"),
      scripts,
    ),
    [
      "security.yml workflow rust-audit job must run cargo audit --file apps/windows-client/src-tauri/Cargo.lock as its own unconditional step",
    ],
  );
  const ignored = mutate(
    securityWorkflow,
    audit,
    `${audit.trimEnd()} || exit 0\n`,
  );
  assert.deepEqual(workflowFailures("security.yml", ignored, scripts), [
    "security.yml workflow job audit must not ignore failures with || true",
    auditStep,
  ]);
});

test("the Windows candidate keeps its tests, self-check and evidence", () => {
  const failure = (name) => [`verify windows job must always run ${name}`];
  assertVerify(
    "      - run: cargo test --locked",
    "      - run: echo cargo test --locked",
    failure("the Rust tests"),
  );
  for (const [name, missing] of [
    [
      "Install, self-check, and uninstall candidate",
      "the installed self-check",
    ],
    ["Record candidate evidence", "the candidate evidence"],
    ["Require candidate-ready unsigned evidence", "the candidate-ready check"],
  ]) {
    const step = `      - name: ${name}\n`;
    assertVerify(step, `${step}        if: false\n`, failure(missing));
  }
  const target = "Cargo.toml --target x86_64-pc-windows-msvc\n";
  const tests = `      - run: cargo test --locked --manifest-path apps/windows-client/src-tauri/${target}`;
  for (const weakened of [
    tests.replace("\n", "; exit 0\n"),
    tests.replace("\n", " --no-run\n"),
    tests.replace(/run: (.*)\n/, "run: |\n          $1\n          exit 0\n"),
  ]) {
    assertVerify(tests, weakened, failure("the Rust tests"));
  }
  const evidence = "/windows-self-check.json\n";
  assertVerify(
    evidence,
    evidence.replace("\n", "; exit 0\n"),
    failure("the candidate evidence"),
  );
  const ready = "          if (-not $evidence.candidateReady)";
  for (const weakened of [
    ready.replace("if", "# if"),
    `          exit 0\n${ready}`,
  ]) {
    assertVerify(ready, weakened, failure("the candidate-ready check"));
  }
  const upload = "      - uses: actions/upload-artifact@";
  assertVerify(
    upload,
    `      - if: always()\n        uses: actions/upload-artifact@`,
    ["verify windows job must not run actions conditionally"],
  );
});

test("a new workflow needs time limits and cannot use the qualification environment", () => {
  const workflow = (job) =>
    `on: workflow_dispatch\npermissions:\n  contents: read\njobs:\n  build:\n    runs-on: ubuntu-latest\n${job}`;
  assert.deepEqual(workflowFailures("new.yml", workflow(""), scripts), [
    "new.yml workflow job build must set timeout-minutes",
  ]);
  const limited = "    timeout-minutes: 5\n";
  for (const environment of [
    "    environment: qualification\n",
    "    environment: { name: Qualification }\n",
  ]) {
    assert.deepEqual(
      workflowFailures("new.yml", workflow(limited + environment), scripts),
      ["new.yml workflow job build must not use the qualification environment"],
    );
  }
  const pin = "a".repeat(40);
  const flow = `${limited}    steps:\n      - { uses: actions/cache@${pin} }\n`;
  assert.deepEqual(workflowFailures("new.yml", workflow(flow), scripts), [
    `new.yml workflow must name the version of actions/cache@${pin} in a trailing comment`,
  ]);
});

test("every job has a time limit", () => {
  const limits = Object.fromEntries(
    [verifyWorkflow, pagesWorkflow, securityWorkflow].flatMap((workflow) =>
      Object.entries(parse(workflow).jobs).map(([name, job]) => [
        name,
        job["timeout-minutes"],
      ]),
    ),
  );
  assert.deepEqual(limits, {
    audit: 10,
    build: 15,
    demo: 15,
    deploy: 15,
    "rust-audit": 20,
    source: 60,
    windows: 120,
  });
});
