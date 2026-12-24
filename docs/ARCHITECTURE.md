# Architecture

Appport is a Windows desktop application for finding and requesting software from
Relution. The client shows software that a user may install or update, sends the
request to Relution, and follows the resulting deployment. Relution remains the
source of truth for users, devices, permissions, inventory, action history, and
deployments. Appport never runs an installer directly.

The repository also includes a public browser demo. It resembles the desktop UI,
but runs entirely from synthetic fixtures and in-memory state. It has its own source
tree and build.

What runs where, and how the parts talk:

```mermaid
flowchart LR
    user((Windows user))
    subgraph pc [Managed Windows PC]
        subgraph webview [WebView]
            ui[React UI]
            bridge[native-bridge]
        end
        subgraph rust [Rust process]
            cmds[interface commands]
            desktop[DesktopService]
        end
        subgraph bgproc [Background run]
            bg[background check]
        end
        journal[(SQLite journal)]
        cred[(Credential Manager)]
        task[Scheduled task]
    end
    relution[Relution SaaS]
    user -->|clicks| ui
    ui --> bridge
    bridge -->|"Tauri invoke"| cmds
    cmds --> desktop
    desktop -->|"HTTPS REST"| relution
    desktop -->|reserve, transition| journal
    desktop -->|session| cred
    task -.->|"starts exe"| bg
    bg -->|"HTTPS REST"| relution
    bg -.->|toast| user
    classDef focus fill:#fde68a,stroke:#b45309,color:#1f2937
    class desktop focus
```

The MSI installs per machine; everything else inside the PC box belongs to one user. The React UI never
talks to the network: the desktop WebView and browser demo both use a content
security policy with `connect-src 'none'`, and the client refuses to navigate away
from its own origin, so the only way out is `native-bridge` → Tauri `invoke` → Rust. All product network requests come from native Rust and go to
the single HTTPS Relution origin embedded during the build. The scheduled task
starts the same executable as a separate, windowless process in background mode.
That process opens the stored session, loads the catalog through `CatalogService`
directly (not `DesktopService`), and shows a toast for new updates. The browser
demo is not in this picture: it is a separate Vite app with in-memory fixtures and
no Rust side.

Where in the code:

- [apps/windows-client/src/native-bridge/native.ts](../apps/windows-client/src/native-bridge/native.ts): every `invoke` the UI can make
- [apps/windows-client/src-tauri/src/interface/commands.rs](../apps/windows-client/src-tauri/src/interface/commands.rs): the matching Tauri command handlers
- [apps/windows-client/src-tauri/src/application/desktop.rs](../apps/windows-client/src-tauri/src/application/desktop.rs): `DesktopService`, which runs every signed-in workflow
- [apps/windows-client/src-tauri/src/lib.rs](../apps/windows-client/src-tauri/src/lib.rs): startup, launch modes, and adapter construction
- [apps/windows-client/src-tauri/src/application/background.rs](../apps/windows-client/src-tauri/src/application/background.rs): the background update check

## Repository layout

| Path | What belongs there |
| --- | --- |
| `apps/windows-client/src/app` | Desktop composition; `App.tsx` wires the session and catalog hooks together |
| `apps/windows-client/src/catalog` | Available and Updates views, application rows, the review and status page, action status, and `useCatalog`, which owns catalog state |
| `apps/windows-client/src/session` | Personal-token sign-in and local sign-out UI, and the `CatalogControl` contract that sign-in and sign-out need |
| `apps/windows-client/src/support` | Device details and support-bundle consent UI |
| `apps/windows-client/src/native-bridge` | The only TypeScript code that imports Tauri APIs |
| `apps/windows-client/src-tauri/src/interface` | Tauri command decoding and handler registration (`commands.rs`), serialized models (`wire.rs`), launch-argument parsing (`runtime.rs`), and error-to-wire-code mapping; it never references `infrastructure` |
| `apps/windows-client/src-tauri/src/application` | Session, catalog, action, background, and support workflows; `desktop.rs` (`DesktopService`) runs the signed-in session workflows |
| `apps/windows-client/src-tauri/src/domain` | Side-effect-free catalog, action, and device rules, and the support records (`support.rs`) shared by the support workflow, bundle archive, and wire |
| `apps/windows-client/src-tauri/src/error.rs` | Typed native error (`kind` plus `detail`) carried from producer to decision; the kind, not the message text, selects wire codes and journal outcomes |
| `apps/windows-client/src-tauri/src/infrastructure/relution` | Relution HTTP transport, pagination, limits, and DTO conversion; its `dto` module is private and its client returns domain values |
| `apps/windows-client/src-tauri/src/infrastructure/windows` | Credentials, device discovery, the proxy setting, scheduled tasks, notifications, protocol registration, the foreground singleton mutex, portal access, and support collection and archives |
| `apps/windows-client/src-tauri/src/infrastructure/journal.rs` | Durable per-user action reservations and reconciliation state |
| `apps/windows-client/src-tauri/src/qualification` | Live Relution tests of a candidate |
| `apps/windows-client/src-tauri/src/self_check.rs` | Self-checks of the installed candidate |
| `apps/web-demo` | Independent browser demo with synthetic data |
| `scripts/alpha-evidence` | Candidate artifact and configuration checks |

## Native design

```mermaid
flowchart TD
    Features[React features] --> NativeBridge[native-bridge]
    NativeBridge --> TauriInterface[interface]
    TauriInterface --> Application[application]
    Application --> Domain[domain]
    Application --> RelutionAdapter[Relution infrastructure]
    Application --> WindowsAdapters[Windows infrastructure]
    Application --> LocalAdapters[Journal, logging, clock, and IDs]
    RelutionAdapter --> Domain
    WindowsAdapters --> Domain
    LocalAdapters --> Domain
```

Native dependencies flow from `interface` to `application` to `domain`.
Infrastructure turns Relution and Windows data into domain values before any policy
decision is made. Application services call concrete adapters because the product
is specifically built for Relution and Windows.

The domain stays independent of Tauri, HTTP, Windows, SQLite, application services,
and serialized command models. The Relution adapter handles transport and DTO
conversion. Catalog caching, permission orchestration, deployment policy, journal
transitions, and Tauri response models live in their respective higher-level
modules.

The `interface` layer only decodes Tauri input, calls the application, maps errors
to wire codes, and converts results to wire types; it passes only what Tauri alone
knows, such as the executable path. `DesktopService` in
`application/desktop.rs` owns the signed-in session workflows: it holds the session
coordinator, the session gate, and the action-workflow lock, and handles connect
(including background-check registration), catalog loading, action requests, action
lookup, icons, support details and bundles, sign-out, and the initial view;
`desktop::open_relution_portal` opens the embedded Relution origin. `lib.rs`, the
composition root, constructs the adapters and acquires the foreground singleton.
An action request takes the lock, checks the credential generation, re-fetches for
preflight, obtains a gate permit, and then dispatches detached: a
generation check, the single deployment POST, and a second generation check. Race
tests for this live in `application/desktop_coordination_tests.rs` and
`desktop_deployment_tests.rs`. `load_catalog` is the only catalog command;
`CatalogService::bootstrap` and `list_apps` serve the background check, support,
and qualification.

Errors are typed. `Error` in `src/error.rs` carries an `ErrorKind` and a detail, and
its `Display` renders the stable `<kind>: <detail>` message. The interface maps kinds
to the wire codes `OFFLINE`, `SESSION_EXPIRED`, `AUTHORIZATION_DENIED`,
`DEVICE_MATCH_FAILED`, `TOKEN_TOO_LONG`, `SERVER`, `SUPPORT`, and `UNKNOWN`; configuration
errors map to `UNKNOWN`, and a missing Relution resource maps to `SERVER`.

Relution DTOs are private to the adapter. `RelutionClient` returns domain values, so
application code and qualification never see a DTO.

Commands are described by two contract files. `apps/windows-client/native-contract.json`
lists command names, install states, and error codes.
`apps/windows-client/wire-fixtures.json` holds one golden JSON payload per serialized
type: a Rust test asserts that serialization equals it, and a TypeScript test
type-checks the bridge types against it. A command change must be reflected in the
Rust handler and its entry in the `native_commands!` list in `interface/commands.rs`
(which expands to both `invoke_handler()` and `COMMAND_NAMES`), `native-contract.json`, the TypeScript bridge, `wire-fixtures.json` when a payload
shape changes, and the contract tests. Existing camelCase and snake_case wire fields
are compatibility contracts.

`pnpm architecture:check` enforces these boundaries; see
[Development](DEVELOPMENT.md#quality-rules).

## Signing in and loading the catalog

At start, the client loads the catalog for the stored session. If that fails for any
reason other than a missing or expired session, it shows the problem with a retry,
Support, and sign-out.

The user enters a username and personal token in the masked sign-in form. Native
code resolves exactly one active user in the embedded Relution organization, then
stores the session in Windows Credential Manager as `Relution/Appport/v1`.

To build the catalog, Appport:

1. collects stable identifiers for the local Windows device;
2. finds exactly one assigned Relution device, reported as compliant, noncompliant, or
   inactive, that matches those identifiers. A record with this PC's hardware identifier
   decides; only if there is none do serial number and name together count;
3. loads supported, released applications and checks direct and recursive group
   `RELEASE` permissions;
4. removes the application identified by `APPPORT_NATIVE_APP_UUID`; and
5. compares eligible applications with the matched device inventory.

Only Available and Update Available applications reach the UI. Installed-current
applications remain an internal classification.

What happens between clicking Sign in and seeing the list:

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant ui as React UI
    participant cmd as commands.rs
    participant desk as DesktopService
    participant cat as CatalogService
    participant rel as Relution API
    U->>ui: Username + token, Sign in
    ui->>cmd: invoke connect
    cmd->>desk: connect_token
    desk->>rel: resolve active user
    rel-->>desk: user UUID
    Note over desk: Save to Credential Manager,<br/>register scheduled check
    desk-->>ui: ConnectOutcome
    ui->>cmd: invoke load_catalog
    cmd->>desk: load_catalog(view)
    desk->>cat: load_catalog(generation)
    par concurrent reads
        cat->>rel: query user's Windows devices
    and
        cat->>rel: GET apps/baseInfo
    and
        cat->>rel: GET user groups
    end
    cat->>rel: query installedApps (matched device)
    cat->>rel: GET permissions/RELEASE (4 at a time)
    cat-->>desk: rows + catalogRevision
    desk-->>ui: CatalogSnapshot for the view
```

Steps 2–6 run once per sign-in. Steps 7–9 run on every view change, but the
Relution reads in steps 10–14 only happen when the 60-second snapshot has expired
or the user refreshes or retries. Before step 16, `DesktopService` filters the full
snapshot down to the Available or Updates rows, so both tabs share one cached
snapshot. The generation passed in step 9 is checked again before step 16: if the
user signs out during a slow load, the result is dropped instead of showing up in
the next session.

Where in the code:

- [apps/windows-client/src/session/useSession.ts](../apps/windows-client/src/session/useSession.ts): sign-in form handler (step 2)
- [apps/windows-client/src/catalog/useCatalogLoading.ts](../apps/windows-client/src/catalog/useCatalogLoading.ts): catalog loads (step 7)
- [apps/windows-client/src-tauri/src/application/session.rs](../apps/windows-client/src-tauri/src/application/session.rs): `SessionCoordinator` and credential generations
- [apps/windows-client/src-tauri/src/application/catalog.rs](../apps/windows-client/src-tauri/src/application/catalog.rs): `CatalogService::load_catalog` and the snapshot cache
- [apps/windows-client/src-tauri/src/infrastructure/relution/transport.rs](../apps/windows-client/src-tauri/src/infrastructure/relution/transport.rs): the Relution read endpoints
- [apps/windows-client/src-tauri/src/domain/device.rs](../apps/windows-client/src-tauri/src/domain/device.rs): `match_device`

`load_catalog` returns bootstrap counts, rows for the requested view, and one opaque
`catalogRevision` from the same snapshot. A snapshot is tied to the current credential
generation and locale, and expires after 60 seconds on a monotonic clock. Moving
between views refreshes expired data. Refresh and retry always revalidate. Concurrent
refreshes share the same work, and a failed refresh does not reuse expired data.
The foreground application does not refresh on a timer.

During refresh, independent catalog, group, and device requests run concurrently.
Inventory loads after the device match. Permission checks process up to four
applications at a time and reuse group-membership results. Permission checks fail
closed.

Icons load shortly before their rows enter the viewport. Duplicate requests share a
result, with no more than four requests active at once. Native and frontend icon
caches are each capped at 32 MiB and 256 entries. A session or catalog change makes
older results ineligible for display. Restoring saved action state also uses a
four-request limit.

## Install and update requests

The action service follows this sequence:

1. Reject the request unless writes were enabled in the build.
2. Reload the requested application, its permissions, assigned devices, device
   inventory, and remote actions. A permission failure for an unrelated application
   does not stop this check.
3. Create a credential-free request containing the identifiers, requested action,
   and the current remote-action correlation state. Confirm that the credential
   generation is still current, then reserve one local action for the device and
   application.
4. Send one deployment POST to Relution. The read retry policy is never applied to
   this request.
5. Follow the Relution action and verify the exact package identity and target
   version in inventory before returning success.

What happens when the user confirms Install or Update:

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant ui as React UI
    participant desk as DesktopService
    participant act as ActionService
    participant jr as SQLite journal
    participant rel as Relution API
    U->>ui: Install, then Confirm
    ui->>desk: invoke request_action(appId)
    desk->>act: prepare_action
    act->>rel: reload app, permissions, device
    act->>rel: GET devices/{id}/actions
    act-->>desk: PreparedAction
    Note over desk: Generation check,<br/>session gate permit
    desk->>act: submit_action
    act->>jr: reserve (Reserved)
    act->>rel: POST .../deployments (once)
    rel-->>act: accepted, rejected or unclear
    act->>jr: queued, failed or unknown
    desk-->>ui: AppAction
    loop every 2 s until a final state
        ui->>desk: invoke get_action(actionId)
        desk->>act: get_action
        act->>rel: GET device actions, installedApps
        act->>jr: transition
        desk-->>ui: AppAction
    end
```

Steps 3–6 are the preflight. They change nothing remotely, and if a matching
Relution action is already active the request is refused there. The local
reservation in step 8 happens before the single POST in step 9. This means a crash
between the two leaves a `Reserved` row, which the next start turns into `unknown`
instead of sending again. From step 7 onwards the work runs detached from the calling
command, so reloading the page cannot cancel a POST that is already being sent. Closing
the window ends the process and can cut it off; the next start then finds the
`Reserved` row. If only the journal write after the POST fails, the row becomes `unknown`
at once or at the next status check. The polling loop (steps
13–17) stops at `unknown` too. From there the user can ask for one more check, which
re-reads inventory.

Where in the code:

- [apps/windows-client/src/catalog/useActionStarter.ts](../apps/windows-client/src/catalog/useActionStarter.ts): starting an action (step 2)
- [apps/windows-client/src/catalog/useActionPoller.ts](../apps/windows-client/src/catalog/useActionPoller.ts): polling an action (step 13)
- [apps/windows-client/src-tauri/src/application/actions.rs](../apps/windows-client/src-tauri/src/application/actions.rs): `prepare_action`, `submit_action`, `get_action`
- [apps/windows-client/src-tauri/src/infrastructure/relution/actions.rs](../apps/windows-client/src-tauri/src/infrastructure/relution/actions.rs): the deployment POST and device-action reads
- [apps/windows-client/src-tauri/src/infrastructure/journal.rs](../apps/windows-client/src-tauri/src/infrastructure/journal.rs): `reserve`, `transition`, startup recovery

If the POST fails, only refusals Relution sends before acting (session expired,
access denied, or device mismatch) and an explicit single-result rejection are
recorded as a rejected submission. Every other failure,
including a successful HTTP response with an ambiguous result count, and any missing
or timed-out outcome, ends in the `unknown` state and is never resent automatically.
Each later status check of an `unknown` action re-reads inventory and records success
when the exact package and target version are installed. Once the action has been
unchanged for 15 minutes and Relution lists no matching or correlated action that
would also block a new request, the action becomes `failed` with the code
`UNKNOWN_RELEASED`, and the user can request the application again. The action stays
`unknown` while Relution lists a matching action that is active or in an unrecognized
state. It also stays `unknown` when Relution lists the correlated action, or any matching
action that was not there before the request, as executed. Such an action is released only
once Relution releases another version than the requested one, because a new request then
targets that version. The 15 minutes follow the PC's clock: if it was ahead when the action was saved, the wait grows
by that difference, up to one day.
The journal's internal `Reserved` state is shown in the UI as `queued`.

The states a journal action can go through:

```mermaid
stateDiagram-v2
    [*] --> Reserved: reserve
    Reserved --> Queued: POST accepted
    Reserved --> Failed: POST rejected
    Reserved --> Unknown: POST unclear, result not saved, or app restarted
    state "Following Relution" as remote {
        Queued
        Sent
        Deferred
        Verifying
    }
    remote --> Failed: Relution reports failure
    remote --> Cancelled: Relution reports cancel
    remote --> Unknown: action missing or unclear
    Verifying --> Succeeded: inventory confirmed
    Verifying --> Unknown: 15 min unchanged
    Unknown --> Succeeded: inventory confirmed
    Unknown --> Failed: UNKNOWN_RELEASED
    Succeeded --> [*]
    Failed --> [*]
    Cancelled --> [*]
```

Each arrow is one `Transition` in `domain/action.rs`, and the journal applies it only
if the row is still in an allowed source state (compare-and-set). Inside "Following
Relution", the state mirrors whatever Relution reports for the correlated action.
`Succeeded` is only reachable from `Verifying` or `Unknown`, and only when inventory
shows the exact package and version. `Failed` and `Cancelled` let the user request
the app again; `Unknown` locks it until inventory or the 15-minute release rule
resolves it.

Where in the code:

- [apps/windows-client/src-tauri/src/domain/action.rs](../apps/windows-client/src-tauri/src/domain/action.rs): `State`, `Transition`, `allowed_from`
- [apps/windows-client/src-tauri/src/infrastructure/journal/storage.rs](../apps/windows-client/src-tauri/src/infrastructure/journal/storage.rs): the SQL behind reserve, transition, and recovery

The catalog and action services share a process-level SQLite journal in WAL mode.
A unique index prevents two active reservations for the same device and application,
and compare-and-set transitions protect the action state machine. SQLite waits up to
five seconds for a busy database. At startup, a process that owns the foreground
singleton changes interrupted reservations to `unknown`; it never assumes that they
succeeded and never resends them. Windows SID and access-control checks protect the
journal and its sidecar files. Path validation rejects symlinks and reparse points.

Once a deployment or support-bundle write starts, sign-out waits for it to finish.
Closing a frontend request cannot retract a deployment already sent to Relution.
Credential-generation checks also prevent a result from an older sign-in appearing
in a newer session.

## Windows background behavior

At startup, Appport registers the `relution-appport://` protocol and acquires a
foreground singleton. After sign-in, it attempts to create a least-privilege,
per-user scheduled check. A background run opens the stored session, loads the
catalog, and notifies the user only about update keys it has not seen before. These
keys are deterministic, opaque hashes of the application and version, stored in the
current-user registry, which keeps the current keys and up to 500 in total. A run whose
session was signed out or replaced meanwhile shows and stores nothing. Task Scheduler
ends a run after ten minutes.

## Support bundles

The Support view loads a bounded set of device and connection details on demand. It
also works when the catalog cannot be loaded: the device name, its status, and the
counts are then absent, and the bundle carries the warning `catalog_unavailable`.
After the user confirms the request for the current session, native code writes one
size-limited ZIP to a fixed directory for the current user. Appport does not upload
the ZIP. Credentials, raw Relution responses, inventory, the action journal, and
user-selected paths are excluded.

The bounded client log, which the ZIP includes, records each failed native command
with a Unix timestamp, its error kind, and its internal detail. For a failed Relution
request, the detail names the method, the path without identifiers, and the status code
or the position of the unreadable JSON value. Those details never contain tokens or
response bodies, and the logger also redacts bearer and access-token values.

## Qualification utility

`relution-appport-qualification` is a separate executable built from the same Rust
crate. It uses the same catalog and action services as the desktop application and the
same journal file. In the write profile it also takes the desktop client's singleton, so
the two cannot run together. Tokens are read from masked console input.

The `read_only` profile checks expected denials and read behavior. The
`write_qualification` profile also performs planned actions against disposable
resources. Cleanup is confirmed separately by an operator's report. The utility's report identifies the MSI, qualification
utility, embedded configuration, and source revision by digest or fingerprint.

## Stored state

- Relution stores remote identity, authorization, inventory, actions, and deployment
  state.
- Windows Credential Manager stores the per-user session with the server and organization
  it belongs to. A build for another one deletes the record instead of using it. Signing
  out removes the local record; token revocation remains a Relution operation.
- SQLite stores action recovery and correlation metadata. Tokens are never written
  to the journal.
- The current-user registry stores scheduled-check and update-notification state.
- Fixed current-user directories hold bounded logs and support bundles. Windows ACL
  checks and reparse-point detection protect access to these files.

HTTP response bodies, page counts, page item counts, aggregate paginated response
bytes, and icons all have explicit limits. A paginated read accepts at most 100 items
per page, 100 pages, and 64 MiB of JSON across the request. The transport rejects
redirects and request paths that would escape the embedded Relution origin.

## Build and packaging

The Relution origin, organization UUID, Appport application UUID, qualification
profile, write setting, diagnostics setting, and source revision are compile-time
inputs. The Windows product is packaged as one MSI with English dialogs. The qualification utility is a
separate executable from the same Rust crate. Passing source checks, producing a
candidate MSI, and completing tests against a Relution tenant are three distinct
results.

How the GitHub workflows check, build, and publish:

```mermaid
flowchart LR
    trigger(["PR or manual run"])
    dispatch(["Manual run on main"])
    subgraph verify [verify.yml]
        source["source: verify:source"]
        demo["demo: demo:verify"]
        windows["windows: MSI candidate"]
    end
    evidence[["unsigned candidate artifact"]]
    subgraph pages [demo-pages.yml]
        pbuild["build: demo:verify"]
        pdeploy["deploy: GitHub Pages"]
    end
    audit["security.yml: pnpm audit, cargo audit"]
    trigger --> source
    trigger --> demo
    source -->|"needs, main only"| windows
    windows -->|"self-check, alpha:evidence"| evidence
    dispatch --> pbuild
    pbuild -->|"web-demo/dist"| pdeploy
    trigger -.->|"also push, weekly"| audit
    classDef focus fill:#fde68a,stroke:#b45309,color:#1f2937
    class windows focus
```

The Verify jobs run on manual dispatch and on Dependabot pull requests. Other pull
requests run only the dependency audit, so contributors run `pnpm verify:source`
locally (see [Development](DEVELOPMENT.md)). The `windows` job runs only for a manual
run on `main`, inside the `qualification` environment. It builds the unsigned MSI and
the qualification utility, installs, self-checks and uninstalls the MSI on the
runner, and uploads the evidence as a workflow artifact. Nothing is published as a
release. Live Relution tests are a separate manual step described in
[Operations](OPERATIONS.md).

Where in the code:

- [.github/workflows/verify.yml](../.github/workflows/verify.yml): source, demo, and Windows candidate jobs
- [.github/workflows/demo-pages.yml](../.github/workflows/demo-pages.yml): demo deployment
- [.github/workflows/security.yml](../.github/workflows/security.yml): dependency audit
- [scripts/verify-source.mjs](../scripts/verify-source.mjs): the gates behind `pnpm verify:source`
- [scripts/create-alpha-evidence.mjs](../scripts/create-alpha-evidence.mjs): candidate evidence

The browser demo builds to `apps/web-demo/dist`, and its GitHub Pages workflow
uploads only that directory. It does not authenticate, persist data, call native
commands, or simulate a Relution tenant.

Appport has no runtime endpoint or profile selector, local network service, direct
installer execution, user-selectable support path, or Relution application uninstall
action. Supported authentication is limited to personal tokens; Basic authentication,
portal cookies, HTML login, administrative credentials, and technical accounts are
outside the current product.

See [Configuration](CONFIGURATION.md), [Development](DEVELOPMENT.md), and
[Operations](OPERATIONS.md) for build, test, and qualification instructions.
