import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  embeddedSecretScan,
  isPilotQualified,
  parseArguments,
} from "./create-alpha-evidence.mjs";
import {
  authenticodeInvocation,
  inspectMsiArtifact,
  inspectQualificationUtility,
} from "./alpha-evidence/artifacts.mjs";

test("alpha evidence accepts MSI and EXE inputs only with a Windows self-check", () => {
  assert.throws(() => parseArguments(["--msi", "candidate.msi"]));
  const inputs = parseArguments([
    "--msi",
    "candidate.msi",
    "--qualification-utility",
    "qualification.exe",
    "--client-executable",
    "client.exe",
    "--windows-self-check",
    "self-check.json",
  ]);
  assert.match(inputs.msi, /candidate\.msi$/);
  assert.match(inputs.qualificationUtility, /qualification\.exe$/);
  assert.match(inputs.clientExecutable, /client\.exe$/);
  assert.match(inputs.windowsSelfCheck, /self-check\.json$/);
});

test("alpha evidence accepts the separator that pnpm forwards", () => {
  assert.match(
    parseArguments(["--", "--live-report", "live.json"]).liveReport,
    /live\.json$/,
  );
  assert.throws(() => parseArguments(["--live-report", "live.json", "--"]));
});

test("the secret scan passes only when the MSI and both executables are clean", () => {
  const clean = {
    name: "file",
    embeddedSecretScanPassed: true,
    forbiddenMarkers: [],
  };
  const dirty = {
    name: "client.exe",
    embeddedSecretScanPassed: false,
    forbiddenMarkers: ["BEGIN EC PRIVATE KEY"],
  };
  const files = {
    msi: clean,
    qualificationUtility: clean,
    clientExecutable: clean,
  };
  assert.equal(embeddedSecretScan(files).passed, true);
  assert.equal(
    embeddedSecretScan({ ...files, clientExecutable: dirty }).passed,
    false,
  );
  assert.equal(
    embeddedSecretScan({ ...files, clientExecutable: null }).passed,
    false,
  );
});

test("a pilot needs the candidate, the live run and, after writes, the cleanup", () => {
  const passed = { status: "passed" };
  const failed = { status: "failed" };
  const pilot = (ready, profile, liveQualification, cleanupQualification) =>
    isPilotQualified(
      ready,
      { profile },
      { liveQualification, cleanupQualification },
    );
  assert.equal(pilot(true, "read_only", passed, failed), true);
  assert.equal(pilot(true, "write_qualification", passed, passed), true);
  assert.equal(pilot(true, "write_qualification", passed, failed), false);
  assert.equal(pilot(true, "read_only", failed, passed), false);
  assert.equal(pilot(false, "read_only", passed, passed), false);
});

test("artifact inspection distinguishes MSI and EXE signatures", () => {
  const directory = mkdtempSync(join(tmpdir(), "appport-evidence-"));
  try {
    const msi = join(directory, "candidate.msi");
    const exe = join(directory, "qualification.exe");
    const invalidMsi = join(directory, "invalid.msi");
    const invalidExe = join(directory, "invalid.exe");
    writeFileSync(
      msi,
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
    );
    writeFileSync(exe, Buffer.from([0x4d, 0x5a, 0, 0]));
    writeFileSync(invalidMsi, "not an artifact");
    writeFileSync(invalidExe, "not an artifact");
    assert.equal(inspectMsiArtifact(msi, []).formatValid, true);
    assert.equal(inspectQualificationUtility(exe, []).formatValid, true);
    assert.equal(inspectMsiArtifact(invalidMsi, []).formatValid, false);
    assert.equal(
      inspectQualificationUtility(invalidExe, []).formatValid,
      false,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("client executable scan fails on a forbidden marker, including UTF-16", () => {
  const directory = mkdtempSync(join(tmpdir(), "appport-evidence-"));
  try {
    const dirty = join(directory, "dirty.exe");
    const clean = join(directory, "clean.exe");
    const header = Buffer.from([0x4d, 0x5a, 0, 0]);
    writeFileSync(
      dirty,
      Buffer.concat([header, Buffer.from("Appport/Bearer", "utf16le")]),
    );
    writeFileSync(clean, header);
    const markers = ["Appport/Bearer"];
    const scanned = (path) =>
      inspectQualificationUtility(path, markers, "Client executable");
    assert.equal(scanned(dirty).embeddedSecretScanPassed, false);
    assert.equal(scanned(clean).embeddedSecretScanPassed, true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Authenticode does not inherit the module path of PowerShell 7", () => {
  const { options } = authenticodeInvocation("candidate.msi", {
    PSModulePath: "C:\\Program Files\\PowerShell\\7\\Modules",
    SystemRoot: "C:\\Windows",
  });
  assert.deepEqual(options.env, {
    SystemRoot: "C:\\Windows",
    APPPORT_AUTHENTICODE_TARGET: "candidate.msi",
  });
});

test("Authenticode passes an untrusted artifact path as data", () => {
  const firstPath = String.raw`C:\release\candidate’; Write-Output injected; '.msi`;
  const secondPath = String.raw`C:\release\$(Write-Output injected)[x].msi`;
  const first = authenticodeInvocation(firstPath);
  const second = authenticodeInvocation(secondPath);

  assert.equal(first.executable, "powershell.exe");
  assert.deepEqual(first.arguments, second.arguments);
  assert.equal(first.options.env.APPPORT_AUTHENTICODE_TARGET, firstPath);
  assert.equal(second.options.env.APPPORT_AUTHENTICODE_TARGET, secondPath);
  assert.equal(first.arguments.join(" ").includes(firstPath), false);
  assert.equal(second.arguments.join(" ").includes(secondPath), false);
  assert.match(
    first.arguments.at(-1),
    /-LiteralPath \$env:APPPORT_AUTHENTICODE_TARGET/,
  );
});
