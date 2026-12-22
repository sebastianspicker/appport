export const sourceVerificationEnvironment = Object.freeze({
  APPPORT_SOURCE_VERIFICATION: "true",
  APPPORT_RELUTION_API_BASE_URL: "https://source-verification.invalid",
  APPPORT_RELUTION_ORGANIZATION_UUID: "10000000-0000-4000-8000-000000000001",
  APPPORT_NATIVE_APP_UUID: "20000000-0000-4000-8000-000000000002",
  APPPORT_QUALIFICATION_PROFILE: "read_only",
  APPPORT_RELUTION_WRITES_ENABLED: "false",
  APPPORT_RELUTION_DIAGNOSTICS: "false",
  APPPORT_QUALIFICATION_TENANT_APPROVED: "",
  APPPORT_RELUTION_TENANT_CLASS: "",
  APPPORT_DISPOSABLE_RESOURCES_APPROVED: "",
});

export const sourceGateCommands = Object.freeze([
  ["toolchain", "pnpm", ["verify:toolchain"]],
  ["format", "pnpm", ["format:check"]],
  ["documentation", "pnpm", ["docs:verify"]],
  ["architecture", "pnpm", ["architecture:check"]],
  ["tooling-tests", "pnpm", ["tooling:test"]],
  ["evidence-tests", "pnpm", ["evidence:test"]],
  ["qualification", "pnpm", ["qualification:check"]],
  ["quality", "pnpm", ["quality:source:static"]],
  ["frontend-types", "pnpm", ["frontend:check"]],
  ["frontend-tests", "pnpm", ["frontend:test"]],
  ["frontend-build", "pnpm", ["frontend:build"]],
  ["rust-format", "pnpm", ["rust:fmt"]],
  ["rust-clippy", "pnpm", ["rust:clippy"]],
  ["rust-tests", "pnpm", ["rust:test"]],
  ["rust-check", "pnpm", ["rust:check"]],
]);

export const sourceGateNames = Object.freeze(
  sourceGateCommands.map(([name]) => name),
);

const staticQualityCommand = [
  "quality:lint:source",
  "quality:style:source",
  "quality:size:source",
  "quality:duplicates:source",
]
  .map((script) => `pnpm ${script}`)
  .join(" && ");

/** A gate runs whatever its script says, so the script must not swallow a failure. */
function maskedScriptFailures(scripts, commands) {
  const names = new Set([
    "verify:source",
    "demo:verify",
    ...commands.flatMap(([, , [script]]) => script ?? []),
  ]);
  const failures = [];
  // A Set also visits the names that are added while it is read.
  for (const name of names) {
    const command = scripts[name] ?? "";
    const idle = command
      .split("&&")
      .some((step) => /^\s*(?:$|(?:true|echo|exit)\b|:)/.test(step));
    if (idle || /[|;]|(?<!&)&(?!&)/.test(command))
      failures.push(`package script ${name} must not hide a failure`);
    for (const [, nested] of command.matchAll(/\bpnpm\s+([a-z]+:[\w:-]+)/g))
      names.add(nested);
  }
  return failures;
}

export function sourceGateCompositionFailures(
  scripts,
  commands = sourceGateCommands,
) {
  const failures = maskedScriptFailures(scripts, commands);
  if (scripts["quality:source:static"] !== staticQualityCommand) {
    failures.push(
      `quality:source:static must be exactly: ${staticQualityCommand}`,
    );
  }
  verifyGate(failures, commands, "quality", "quality:source:static");
  verifyGate(failures, commands, "tooling-tests", "tooling:test");

  const clippyGates = commands.filter(
    ([, executable, arguments_]) =>
      executable === "pnpm" && arguments_.includes("rust:clippy"),
  );
  if (clippyGates.length !== 1 || clippyGates[0][0] !== "rust-clippy") {
    failures.push(
      "aggregate source gates must run dedicated Clippy exactly once",
    );
  }
  return failures;
}

function verifyGate(failures, commands, name, script) {
  const matches = commands.filter(([gateName]) => gateName === name);
  if (
    matches.length !== 1 ||
    matches[0][1] !== "pnpm" ||
    matches[0][2].length !== 1 ||
    matches[0][2][0] !== script
  ) {
    failures.push(`${name} gate must invoke pnpm ${script} exactly once`);
  }
}
