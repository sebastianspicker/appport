# Development

## Set up the repository

Appport uses Node.js 26.5.x from `.node-version`, pnpm 11.6.0, and Rust 1.96.0
from `rust-toolchain.toml`. Install JavaScript dependencies from the repository
root:

```sh
pnpm install --frozen-lockfile
```

Generated files appear under `node_modules`, `dist`, `target`, `coverage`,
`release-artifacts`, and Tauri `gen` directories. Edit the corresponding source and
run the build again instead of changing generated output.

## Run the checks

Before finishing a change to the desktop application, shared tooling, architecture,
or documentation, run:

```sh
pnpm verify:source
```

This checks the pinned toolchain, formatting, documentation, architecture, repository
tools, qualification tools, React application, Rust crate, source-file size, and
duplication. It compiles with a non-routable test origin and cannot reach a Relution
tenant.

Use the smaller commands while working:

| Area | Commands |
| --- | --- |
| Documentation and architecture | `pnpm docs:verify`, `pnpm architecture:check` |
| Desktop frontend | `pnpm frontend:check`, `pnpm frontend:test`, `pnpm frontend:build` |
| Rust | `pnpm rust:fmt`, `pnpm rust:clippy`, `pnpm rust:test`, `pnpm rust:check` |
| Repository tools | `pnpm tooling:test` |
| Candidate and qualification tools | `pnpm evidence:test`, `pnpm qualification:check` |
| TypeScript, JavaScript, JSON, and CSS formatting | `pnpm format`, `pnpm format:check` |
| Browser demo | `pnpm demo:verify` |

The production source check does not include `apps/web-demo`. Run
`pnpm demo:verify` whenever the demo or one of its shared root inputs changes.
Markdown is checked by `pnpm docs:verify`; Rust formatting is checked by
`pnpm rust:fmt`.

The Rust build stops without its build inputs. For `pnpm rust:clippy`,
`pnpm rust:test`, and `pnpm rust:check`, either set the variables from
[Configuration](CONFIGURATION.md) or build with the test inputs that
`pnpm verify:source` uses: `APPPORT_SOURCE_VERIFICATION=true pnpm rust:test`, or
`$env:APPPORT_SOURCE_VERIFICATION = "true"` first in PowerShell.

## Keep changes in the owning module

React feature code belongs in `src/catalog`, `src/session`, or `src/support`, with
screen composition in `src/app`. Only `src/native-bridge` may import Tauri APIs.
Small visual concepts and translated text belong in `src/ui` and `src/i18n`; all
copy lives in `i18n/copy.ts`. Catalog state (view, loading, filters, the action
workflow, polling, and generation fencing) belongs to `useCatalog` in `src/catalog`.
`src/session/useSession.ts` declares the `CatalogControl` that sign-in and sign-out
need, and `src/app/App.tsx` wires the two. Feature folders do not import each other.

On the Rust side, place side-effect-free policy in `domain`, workflows in
`application`, external integrations in `infrastructure`, and command serialization
in `interface`. Signed-in session workflows belong in `application/desktop.rs`, not
in `interface`. Return a typed `Error` with the right `ErrorKind` from the producer;
decisions and wire codes follow the kind, never the message text. See [Architecture](ARCHITECTURE.md) for the dependency rules.

When a native command changes, update every part of its contract:

1. the Rust command handler and its entry in `native_commands!` in
   `interface/commands.rs`, which generates both `invoke_handler()` and
   `COMMAND_NAMES`;
2. `apps/windows-client/native-contract.json`;
3. the TypeScript bridge;
4. `apps/windows-client/wire-fixtures.json`, when a payload shape changes; and
5. the contract tests.

Keep React tests beside the feature under test and shared setup in `src/testing`. Rust
unit tests stay with their modules.

## Quality rules

`pnpm quality:source` checks the desktop client, native crate, and repository tools.
`pnpm quality:source:static` runs the same static checks without Clippy.
`pnpm quality:demo` checks the browser demo, and `pnpm quality:check` checks both
code sets.

ESLint, Stylelint, and Clippy must finish without warnings. JavaScript and TypeScript
cyclomatic complexity and Rust cognitive complexity are limited to 10. Active
`.rs`, `.ts`, `.tsx`, `.mjs`, and `.css` files, including tests, are limited to 500
physical lines. Generated files and the archive, `.local`, `.worktrees`, `index`, and
`design-preview` directories are omitted from this count.

The desktop source and demo each allow at most 1% duplicated lines in strict mode,
using a minimum match of 10 lines and 50 tokens. Entries in
`quality-duplication-baseline.json` describe specific reviewed copies, such as
localized text or explicit domain-to-wire models. New entries should identify an
equally specific copy rather than exclude a directory or file pattern.

`pnpm architecture:check` mechanically enforces the structure:

- The layer directories and both contract files exist, and the crate has no unknown
  top-level module.
- `domain` references no outer layer and none of `tauri`, `reqwest`, `windows`,
  `rusqlite`, `tokio`, `std::fs`, `std::net`, `std::process`, or
  `std::time::SystemTime`.
- `application` and `qualification` never reference Relution DTOs.
- `application` and `domain` never reference `crate::interface`.
- `infrastructure` never references `application` or `interface`.
- `interface` never references `infrastructure`, `reqwest`, `rusqlite`, `windows`, or
  `winreg`.
- The Relution adapter stays independent.
- No Rust code classifies errors by message text (such as
  `.starts_with("offline:")`).
- Glob imports, and new names for the crate or a restricted crate, are rejected.
- Only `native-bridge` imports from `@tauri-apps/`.
- Feature folders stay independent.
- Workflows keep their safety invariants: invoked pnpm scripts exist, gates are
  neither missing, skipped, nor allowed to fail, every job has a time limit, actions
  and reusable workflows are SHA-pinned with a version in the comment,
  permissions are `contents: read` except the Pages deploy, the demo job is
  independent, and Pages deploys only `apps/web-demo/dist` by manual dispatch from
  `main`.

Layer rules read the crate paths a file references, including relative `super::` and
`self::` paths and every member of grouped `use crate::{...}` imports, and ignore
comments and string literals.

`pnpm tooling:test` exercises the source-size check, architecture rules,
documentation links, demo isolation, workflow safety invariants, and command
composition.

GitHub Actions runs the desktop and demo checks as separate jobs for
Dependabot-authored pull requests and manual dispatch. Security audits of the
JavaScript packages and the Rust crates also run on ordinary pull requests, main pushes
and a weekly schedule. Windows qualification requires manual dispatch on `main` and the
approved qualification environment; it is not automatic PR validation.

## Run the interfaces locally

To work on the desktop React UI without compiling Rust, run:

```sh
pnpm --dir apps/windows-client dev
```

The browser receives no native bridge in this mode, so sign-in, native persistence,
and Relution access are unavailable.

Running the complete Tauri application requires Windows, the MSVC toolchain, and a
dedicated qualification tenant. This PowerShell example starts a read-only build:

```powershell
$env:APPPORT_RELUTION_API_BASE_URL = Read-Host "Qualification tenant HTTPS origin"
$env:APPPORT_RELUTION_ORGANIZATION_UUID = Read-Host "Organization UUID"
$env:APPPORT_NATIVE_APP_UUID = Read-Host "Appport application UUID"
$env:APPPORT_QUALIFICATION_PROFILE = "read_only"
$env:APPPORT_RELUTION_WRITES_ENABLED = "false"
$env:APPPORT_QUALIFICATION_TENANT_APPROVED = "true"
$env:APPPORT_RELUTION_TENANT_CLASS = "qualification"
$env:APPPORT_SOURCE_REVISION = (git rev-parse HEAD)
$env:APPPORT_RELUTION_DIAGNOSTICS = "false"
pnpm --dir apps/windows-client tauri dev
```

Use [the configuration guide](CONFIGURATION.md) before enabling diagnostic logging.
A diagnostic binary has a different configuration fingerprint, and its file and
stderr output may contain tenant troubleshooting data.

Build and preview the public demo with its production content security policy:

```sh
pnpm demo:build
pnpm --dir apps/web-demo exec vite preview --host 127.0.0.1
```

The demo uses its own entry point, fixtures, state, tests, and build. It has no
sign-in form, native bridge, persistence, service worker, or network client. Its
[README](../apps/web-demo/README.md) explains local development and GitHub Pages
deployment.

## Test catalog performance

Transport mocks cover request shape, decoding, pagination, retry behavior,
permissions, inventory, icons, and remote-action correlation. The application tests
also cover catalog caching, shared refreshes, session isolation, bounded concurrency,
deployment preflight, sign-out during writes, and stale results.

An ignored benchmark compares the serial catalog implementation with the production
authorization path:

```sh
APPPORT_SOURCE_VERIFICATION=true cargo test --manifest-path apps/windows-client/src-tauri/Cargo.toml --lib benchmark_catalog_refresh -- --ignored --nocapture
```

It runs with 10, 100, and 1,000 applications, using three warmups and ten measured
repetitions. The benchmark verifies identical ordered rows and request counts, then
writes samples and timing distributions to the temporary
`appport-catalog-performance.json` file. There is no CI timing threshold. These
synthetic measurements do not include Windows device matching, journal I/O, TLS, or
live Relution latency.

## Review the desktop UI

Exercise both Available and Updates, search, package-source filters, account
controls, the review before a request, action status on the page and in the list, and
support-bundle consent. Check English and German, keyboard navigation, narrow
windows, dark mode, and Windows forced colors. An install or update reaches success
only after native inventory confirmation. The receipt omits a final version because
the action response does not provide one.

The UI bundles Atkinson Hyperlegible Next for text and Atkinson Hyperlegible Mono for
identifiers that people read to IT, with system fallbacks. Font sources and OFL notices are documented in
`apps/windows-client/src/ui/fonts/README.md`. No font is fetched at runtime.

The logo is drawn once per place that needs it: `src/ui/Brand.tsx` and its copy in the
demo, `docs/assets/brand`, the demo's `public/favicon.svg`, and `src-tauri/icons`.
Change them together. `icon.png` (512 px) and the sizes from 48 px in `icon.ico` are
rendered from `icon.svg`; 16 and 32 px come from `icon-small.svg`, which follows the
pixel grid. The ICO file holds 32-bit bitmaps in 16, 32, 48, 64, 128, and 256 px.

A browser test with a synthetic native bridge can cover layout, keyboard use, and
frontend state changes. Windows WebView2, Credential Manager, ACLs, scheduled tasks,
notifications, protocol registration, MSI installation, managed-device behavior,
and live Relution calls require Windows or tenant-specific testing as appropriate.
