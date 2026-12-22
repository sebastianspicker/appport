# Building and qualifying alpha.4

Version `0.1.0-alpha.4` is built and tested against one dedicated Relution
qualification tenant. Its MSI is unsigned and cannot be distributed as a production
installer.

Live tenant access and deployment tests require approval from the tenant operator.
The tests use ordinary Relution users and managed devices in that tenant, so arrange
the users, assignments, and any disposable resources before starting. Personal
tokens are entered only when the desktop client or qualification utility prompts for
them. They must stay out of arguments, environment variables, files, logs, and
reports; see [Personal tokens](CONFIGURATION.md#personal-tokens).

## Build the Windows candidate

The `Verify` workflow's Windows qualification job is manual-only on `main`.
Configure the approved qualification environment before dispatching it; missing
or invalid inputs deliberately fail validation. Dependabot PRs run source and
demo checks without creating a tenant-bound Windows candidate.

Use a clean checkout on Windows 11 x64 with Node.js 26.5.x, pnpm 11.6.0, Rust 1.96.0,
the MSVC toolchain, and PowerShell 7 (`pwsh`). Confirm that the release version is `0.1.0-alpha.4` in the
root package, desktop package, Cargo files, and Tauri configuration. The WiX version
is `0.1.0.4`.

Set the values described in [Configuration](CONFIGURATION.md). Choose one profile:

- `read_only` with `APPPORT_RELUTION_WRITES_ENABLED=false`
- `write_qualification` with `APPPORT_RELUTION_WRITES_ENABLED=true` and
  `APPPORT_DISPOSABLE_RESOURCES_APPROVED=true`

Both profiles require `APPPORT_QUALIFICATION_TENANT_APPROVED=true`,
`APPPORT_RELUTION_TENANT_CLASS=qualification`, the exact source revision, and
`APPPORT_RELUTION_DIAGNOSTICS=false`.

Install dependencies and run the complete source check:

```powershell
pnpm install --frozen-lockfile
pnpm verify:source
```

Build the MSI and qualification utility from that same checkout and configuration:

```powershell
pnpm windows:package --target x86_64-pc-windows-msvc
cargo build --locked --manifest-path apps/windows-client/src-tauri/Cargo.toml `
  --release --target x86_64-pc-windows-msvc `
  --bin relution-appport-qualification
```

The build stops if the checkout has local changes or if `APPPORT_SOURCE_REVISION` is not
the commit that is checked out. A build without `--release` is never a candidate: its
self-check fails, and its utility refuses to run.

Keep the MSI and executable together. On a PC without Appport, run the same script as
the workflow in PowerShell 7 as administrator, because the MSI installs per machine:

```powershell
./scripts/windows-self-check.ps1 -Msi C:\absolute\path\Appport.msi `
  -Utility C:\absolute\path\relution-appport-qualification.exe `
  -OutputDirectory C:\absolute\path
```

It installs the MSI, runs the installed
`relution-appport.exe --qualification-self-check`, uninstalls the MSI, and writes two
files to the output directory: `windows-self-check.json` and a copy of the installed
`relution-appport.exe`. The self-check does not start the user interface. Start the
installed client once by hand as well.

From the repository root, inspect and bind the resulting files:

```powershell
pnpm alpha:evidence --msi C:\absolute\path\Appport.msi `
  --qualification-utility C:\absolute\path\relution-appport-qualification.exe `
  --client-executable C:\absolute\path\relution-appport.exe `
  --windows-self-check C:\absolute\path\windows-self-check.json
```

This command reruns the source checks, validates the embedded configuration, hashes
the MSI, qualification utility, and client executable, checks their file formats and the MSI signature
state, verifies the installed self-check, and scans UTF-8 and UTF-16 strings for
credential markers.

The generated `evidence.json` is candidate-ready only when it records all of the
following:

- `candidateReady=true`
- `signed=false`
- `distributable=false`
- `diagnosticsEnabled=false`
- the expected source revision and configuration fingerprint
- the SHA-256 digests of the MSI, the qualification utility, and the client executable
  that the MSI installed

The command rejects a dirty source tree and cannot mark a candidate ready without
the Windows self-check.

## Test the candidate against Relution

Run the qualification utility produced with the candidate, give it that candidate's
`evidence.json`, and save the JSON written to stdout:

```powershell
relution-appport-qualification.exe `
  --candidate-evidence C:\absolute\path\evidence.json `
  > C:\absolute\path\live-report.json
```

The `read_only` profile checks authentication, device matching, permissions,
catalog reads, and expected denials without deploying software.

For `write_qualification`, add a plan that conforms to
[`qualification-plan.schema.json`](qualification-plan.schema.json):

```powershell
relution-appport-qualification.exe `
  --candidate-evidence C:\absolute\path\evidence.json `
  --plan C:\absolute\path\qualification-plan.json `
  > C:\absolute\path\live-report.json
```

The plan names the disposable applications, device, expected versions, and cleanup
responsibility for the run. The unauthorized application must be a released Windows
application of a type that Appport supports (WinGet, MSI, or EXE), and user B must not be
allowed to install it; otherwise its denial proves nothing and the check fails. The utility records only SHA-256 fingerprints
for these identifiers. It exercises the same catalog and action services as the
desktop application. Before each deployment it resolves the device and application
again and requires the device, application, release UUID, release label, and intent to
match the approved plan before reserving or sending the action. After a write run,
restore the disposable resources. Do the same after a failed run whose `cleanup` entry
says that a deployment may have been sent. Then write the cleanup report by hand. Copy
the four identity fields and the plan fingerprint from the live report:

```json
{
  "schemaVersion": 1,
  "profile": "write_qualification",
  "qualified": true,
  "cleanupComplete": true,
  "completedAtUnix": 1790000000,
  "planFingerprintSha256": "<from the live report>",
  "candidateMsiSha256": "<from the live report>",
  "qualificationUtilitySha256": "<from the live report>",
  "configurationFingerprintSha256": "<from the live report>",
  "sourceRevision": "<from the live report>"
}
```

`completedAtUnix` is the time of the cleanup in Unix seconds and must not be earlier than
the end of the live run.

Bind the live result to the same candidate by running `pnpm alpha:evidence` again
with the original MSI, qualification utility, client executable, and Windows self-check, plus
`--live-report`. A write-profile run also requires `--cleanup-report`:

```powershell
pnpm alpha:evidence --msi C:\absolute\path\Appport.msi `
  --qualification-utility C:\absolute\path\relution-appport-qualification.exe `
  --client-executable C:\absolute\path\relution-appport.exe `
  --windows-self-check C:\absolute\path\windows-self-check.json `
  --live-report C:\absolute\path\live-report.json `
  --cleanup-report C:\absolute\path\cleanup-report.json
```

Omit `--cleanup-report` for `read_only`. The command checks that every report refers
to the candidate MSI, qualification utility digest, configuration fingerprint, and
source revision. A completed candidate build has `candidateReady=true`.
`pilotQualified=true` appears only after the selected live profile succeeds and,
for the write profile, cleanup is confirmed. Note any Windows or Relution check that
was skipped.

The qualification profiles do not include Relution application uninstall,
administrative tasks, production-tenant use, code signing, publication, or general
distribution.

## Handle diagnostic and user data

A diagnostic build uses a different configuration fingerprint and is unsuitable for
candidate testing. Its sanitized response logs can still reveal tenant details.
Remove `relution-debug.log`, `relution-debug.log.1`, and captured stderr when the
investigation is complete, subject to any incident-retention requirement. See
[Configuration](CONFIGURATION.md) for the fields and size limits.

Signing out removes the Credential Manager record, scheduled-check state, and
notification state from the computer. It does not revoke the personal token in
Relution. Support bundles remain in Appport's fixed current-user support directory
until the user or operator deletes them; Appport never uploads them.

Ask every user to sign out before you uninstall the MSI. It is a per-machine package
and removes no per-user state: the stored session, the scheduled check, the
notification state, the protocol registration, and the local data directory of a
signed-in user stay behind. The scheduled check also keeps the executable path from
the last sign-in, so users sign in again after an installation to a different folder.

## Deploy the browser demo

Manually dispatch `Demo Pages` on `main` to run `pnpm demo:verify`, upload
`apps/web-demo/dist`, and deploy that directory to GitHub Pages. The artifact check
rejects network access, credentials, persistence, native commands, source maps,
symlinks, unexpected file types, invalid asset paths, a changed content security
policy, and a missing font license. This workflow publishes only the synthetic demo
and has no role in qualifying the Windows application. See the demo
[GitHub Pages instructions](../apps/web-demo/README.md#github-pages) for repository
setup.
