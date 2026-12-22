import { parse } from "yaml";

const commitPin = /@[0-9a-f]{40}$/;
const pagesDeployPermissions = ["contents", "id-token", "pages"];
const botOrDispatch =
  "github.event_name == 'workflow_dispatch' || (github.event_name == 'pull_request' && github.event.pull_request.user.login == 'dependabot[bot]')";
/**
 * What the Windows job must run before it uploads a candidate. Only the release directory
 * may vary; anything before or after a command could hide its result.
 */
const candidateSteps = [
  [
    "the Rust tests",
    /^cargo test --locked --manifest-path apps\/windows-client\/src-tauri\/Cargo\.toml --target x86_64-pc-windows-msvc$/,
  ],
  [
    "the installed self-check",
    /^\.\/scripts\/windows-self-check\.ps1 -Msi \$env:APPPORT_MSI -Utility \$env:APPPORT_QUALIFICATION_UTILITY -OutputDirectory release-artifacts\/[\w.-]+$/,
  ],
  [
    "the candidate evidence",
    /^pnpm alpha:evidence(?: --[\w-]+ (?:\$env:\w+|[\w./-]+))+$/,
  ],
  [
    "the candidate-ready check",
    /^\$evidence = Get-Content release-artifacts\/[\w.-]+\/evidence\.json -Raw \| ConvertFrom-Json\nif \(-not \$evidence\.candidateReady\) \{ throw /,
  ],
];
const manualMain =
  "github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'";

export function verificationWorkflowFailures(workflowText, scripts) {
  const workflow = parse(workflowText);
  const failures = commonWorkflowFailures(
    workflowText,
    scripts,
    "verify workflow",
  );
  if (
    Object.keys(workflow.on ?? {})
      .sort()
      .join() !== "pull_request,workflow_dispatch"
  ) {
    failures.push(
      "verify workflow must allow only pull requests and manual dispatch",
    );
  }
  for (const [name, job] of jobsOf(workflow)) {
    const expected = name === "windows" ? manualMain : botOrDispatch;
    if (job.if !== expected)
      failures.push(`verify job ${name} has an unsafe trigger condition`);
  }
  requireStep(
    failures,
    workflow.jobs?.source,
    "verify source job",
    "pnpm verify:source",
  );
  verifyWindowsJob(failures, workflow.jobs?.windows);
  verifyDemoJob(failures, workflow.jobs?.demo);
  return failures;
}

function verifyDemoJob(failures, demo) {
  if (!demo) {
    failures.push("verify workflow is missing an independent demo job");
    return;
  }
  requireStep(failures, demo, "verify demo job", "pnpm demo:verify");
  if (Object.hasOwn(demo, "needs")) {
    failures.push("verify demo job must remain independent");
  }
}

/** Other lines in the same step, or a condition, could keep the command from deciding. */
function requireStep(failures, job, label, command) {
  if (!stepsOf(job).some((step) => runsAlways(step, command))) {
    failures.push(`${label} must run ${command} as its own unconditional step`);
  }
}

function runsAlways(step, command) {
  const run = step.run?.trim() ?? "";
  const matches =
    typeof command === "string" ? run === command : command.test(run);
  return matches && !Object.hasOwn(step, "if");
}

function verifyWindowsJob(failures, job) {
  if (job?.needs !== "source" || job.environment !== "qualification") {
    failures.push(
      "verify windows job must need source and use the qualification environment",
    );
  }
  for (const [name, command] of candidateSteps) {
    if (!stepsOf(job).some((step) => runsAlways(step, command)))
      failures.push(`verify windows job must always run ${name}`);
  }
  // `if: always()` would upload a candidate that failed a check.
  if (stepsOf(job).some((step) => step.uses && Object.hasOwn(step, "if"))) {
    failures.push("verify windows job must not run actions conditionally");
  }
}

export function demoPagesWorkflowFailures(workflowText, scripts) {
  const workflow = parse(workflowText);
  const failures = commonWorkflowFailures(
    workflowText,
    scripts,
    "Pages workflow",
  );
  verifyPagesTriggers(failures, workflow.on);
  verifyPagesBuild(failures, workflow.jobs?.build);
  verifyPagesDeploy(failures, workflow.jobs?.deploy);
  return failures;
}

/** Contracts for any file in `.github/workflows`, named ones and new ones. */
export function workflowFailures(fileName, workflowText, scripts) {
  if (fileName === "verify.yml")
    return verificationWorkflowFailures(workflowText, scripts);
  if (fileName === "demo-pages.yml")
    return demoPagesWorkflowFailures(workflowText, scripts);
  if (fileName === "security.yml")
    return securityWorkflowFailures(workflowText, scripts);
  return commonWorkflowFailures(workflowText, scripts, `${fileName} workflow`);
}

function securityWorkflowFailures(workflowText, scripts) {
  const label = "security.yml workflow";
  const failures = commonWorkflowFailures(workflowText, scripts, label);
  const { jobs } = parse(workflowText);
  requireStep(
    failures,
    jobs?.audit,
    `${label} audit job`,
    "pnpm audit --audit-level low",
  );
  requireStep(
    failures,
    jobs?.["rust-audit"],
    `${label} rust-audit job`,
    "cargo audit --file apps/windows-client/src-tauri/Cargo.lock",
  );
  return failures;
}

function commonWorkflowFailures(workflowText, scripts, label) {
  const workflow = parse(workflowText);
  return [
    ...versionCommentFailures(workflowText, label),
    ...packageScriptFailures(workflow, scripts, label),
    ...actionPinFailures(workflow, label),
    ...permissionFailures(workflow, label),
    ...triggerFailures(workflow, label),
    ...failureMaskFailures(workflow, label),
    ...checkoutFailures(workflow, label),
    ...jobLimitFailures(workflow, label),
  ];
}

function jobLimitFailures(workflow, label) {
  return jobsOf(workflow).flatMap(([name, job]) => {
    const failures = [];
    // A job that calls a reusable workflow cannot have a limit of its own.
    if (!job.uses && !Number.isInteger(job["timeout-minutes"]))
      failures.push(`${label} job ${name} must set timeout-minutes`);
    const environment = job.environment?.name ?? job.environment;
    const isCandidateJob = label === "verify workflow" && name === "windows";
    if (/^qualification$/i.test(environment) && !isCandidateJob)
      failures.push(
        `${label} job ${name} must not use the qualification environment`,
      );
    return failures;
  });
}

function failureMaskFailures(workflow, label) {
  return jobsOf(workflow).flatMap(([name, job]) => {
    const failures = [];
    if (
      [job, ...stepsOf(job)].some((entry) =>
        Object.hasOwn(entry, "continue-on-error"),
      )
    ) {
      failures.push(`${label} job ${name} must not use continue-on-error`);
    }
    if (
      runCommands(job).some((command) =>
        /\|\|\s*(?:true\b|:|echo\b|exit\s+0)/.test(command),
      )
    ) {
      failures.push(
        `${label} job ${name} must not ignore failures with || true`,
      );
    }
    return failures;
  });
}

function checkoutFailures(workflow, label) {
  return jobsOf(workflow)
    .filter(([, job]) =>
      stepsOf(job).some(
        (step) =>
          step.uses?.startsWith("actions/checkout@") &&
          step.with?.["persist-credentials"] !== false,
      ),
    )
    .map(
      ([name]) =>
        `${label} job ${name} must set persist-credentials: false on checkout`,
    );
}

function triggerFailures(workflow, label) {
  const on = workflow.on ?? [];
  const triggers =
    typeof on === "string" || Array.isArray(on) ? [on].flat() : Object.keys(on);
  return triggers.includes("pull_request_target")
    ? [`${label} must not use pull_request_target`]
    : [];
}

function jobsOf(workflow) {
  return Object.entries(workflow.jobs ?? {});
}

function stepsOf(job) {
  return Array.isArray(job?.steps) ? job.steps : [];
}

function runCommands(job) {
  return stepsOf(job)
    .filter((step) => typeof step.run === "string")
    .flatMap((step) => step.run.split("\n").map((line) => line.trim()));
}

function packageScriptFailures(workflow, scripts, label) {
  const failures = [];
  for (const [, job] of jobsOf(workflow)) {
    for (const command of runCommands(job)) {
      for (const match of command.matchAll(/\bpnpm\s+([a-z][\w:-]*)/g)) {
        const name = match[1];
        if (["audit", "exec", "install"].includes(name)) continue;
        if (!Object.hasOwn(scripts, name)) {
          failures.push(`${label} invokes missing package script ${name}`);
        }
      }
    }
  }
  return failures;
}

function actionPinFailures(workflow, label) {
  const failures = [];
  for (const [name, job] of jobsOf(workflow)) {
    for (const { uses } of [job, ...stepsOf(job)]) {
      if (typeof uses !== "string" || uses.startsWith("./")) continue;
      if (!commitPin.test(uses)) {
        failures.push(
          `${label} job ${name} uses ${uses} without a full commit SHA pin`,
        );
      }
    }
  }
  return failures;
}

/** A pin says nothing to a reviewer without the release or date it stands for. */
function versionCommentFailures(workflowText, label) {
  const uses = /^[^#\n]*\buses:[ \t]*([^\s#,}]+)(.*)$/gm;
  return [...workflowText.matchAll(uses)]
    .filter(
      ([, uses, rest]) =>
        !uses.startsWith("./") &&
        !/#.*(?:\bv\d+\.\d+\.\d+|\d{4}-\d{2}-\d{2})/.test(rest),
    )
    .map(
      ([, uses]) =>
        `${label} must name the version of ${uses} in a trailing comment`,
    );
}

function permissionFailures(workflow, label) {
  const failures = [];
  if (!isReadOnlyContents(workflow.permissions)) {
    failures.push(
      `${label} top-level permissions must be exactly contents: read`,
    );
  }
  for (const [name, job] of jobsOf(workflow)) {
    if (job.permissions === undefined) continue;
    const allowed = label === "Pages workflow" && name === "deploy";
    if (!allowed || !isPagesDeployPermissions(job.permissions)) {
      failures.push(`${label} job ${name} must not widen permissions`);
    }
  }
  return failures;
}

function isReadOnlyContents(permissions) {
  const keys = Object.keys(permissions ?? {});
  return keys.length === 1 && permissions.contents === "read";
}

function isPagesDeployPermissions(permissions) {
  const keys = Object.keys(permissions ?? {}).sort();
  return (
    keys.join() === pagesDeployPermissions.join() &&
    permissions.contents === "read" &&
    permissions["id-token"] === "write" &&
    permissions.pages === "write"
  );
}

function verifyPagesTriggers(failures, trigger) {
  if (Object.keys(trigger ?? {}).join() !== "workflow_dispatch") {
    failures.push("Pages workflow must run only by manual dispatch");
  }
}

function verifyPagesBuild(failures, build) {
  if (build?.if !== manualMain)
    failures.push("Pages build must require manual dispatch on main");
  requireStep(failures, build, "Pages build job", "pnpm demo:verify");
  const uploads = stepsOf(build).filter((step) =>
    step.uses?.startsWith("actions/upload-pages-artifact@"),
  );
  const paths = uploads.map((step) => step.with?.path);
  if (paths.length !== 1 || paths[0] !== "apps/web-demo/dist") {
    failures.push("Pages build job must upload only the demo dist artifact");
  }
}

function verifyPagesDeploy(failures, deploy) {
  if (deploy?.if !== manualMain)
    failures.push("Pages deploy must require manual dispatch on main");
  const deploysPages = stepsOf(deploy).some((step) =>
    step.uses?.startsWith("actions/deploy-pages@"),
  );
  if (deploy?.needs !== "build" || !deploysPages) {
    failures.push("Pages deploy job must deploy the existing build artifact");
  }
}
