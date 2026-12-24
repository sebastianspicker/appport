import { useLayoutEffect, useRef, type ReactNode } from "react";
import { DemoProgress, isRunning } from "./DemoProgress";
import { Icon } from "./Icon";
import type { copyForBrowser } from "./copy";
import type { ActionState, DemoApplication, Source } from "./data";

export type SourceFilter = "all" | Source;
type Copy = ReturnType<typeof copyForBrowser>;
type OpenReview = (application: DemoApplication) => void;

export function DemoToolbar({
  copy,
  query,
  source,
  onQueryChange,
  onSourceChange,
}: {
  copy: Copy;
  query: string;
  source: SourceFilter;
  onQueryChange: (value: string) => void;
  onSourceChange: (source: SourceFilter) => void;
}) {
  return (
    <section className="toolbar" aria-label={copy.toolbarLabel}>
      <label className="search-field">
        <Icon name="search" size={20} />
        <input
          aria-label={copy.searchPlaceholder}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder={copy.searchPlaceholder}
          value={query}
        />
      </label>
      <label className="source-field">
        <span className="visually-hidden">{copy.source}</span>
        <select
          aria-label={copy.source}
          onChange={(event) =>
            onSourceChange(event.target.value as SourceFilter)
          }
          value={source}
        >
          <option value="all">{copy.allSources}</option>
          <option value="winget">Winget</option>
          <option value="windows_msi">MSI</option>
          <option value="windows_exe">EXE</option>
        </select>
      </label>
    </section>
  );
}

export function DemoCatalog({
  applications,
  copy,
  filtered,
  receipt,
  returnTo,
  states,
  onReview,
}: {
  applications: readonly DemoApplication[];
  copy: Copy;
  filtered: boolean;
  receipt: ReactNode;
  /** The application whose review was left; its row takes the focus. */
  returnTo: string | undefined;
  states: Record<string, ActionState>;
  onReview: OpenReview;
}) {
  const results = useRef<HTMLElement>(null);
  const focused = useRef<Element | null>(null);
  // A finished application leaves the list. If its card had the focus, the list takes it.
  useLayoutEffect(() => {
    if (focused.current?.isConnected === false) results.current?.focus();
  }, [applications]);
  useLayoutEffect(() => {
    const row = Array.from(
      results.current?.querySelectorAll<HTMLElement>("article") ?? [],
    ).find((element) => element.dataset.applicationId === returnTo);
    (row?.querySelector("button") ?? row)?.focus();
  }, [returnTo]);
  return (
    <>
      {receipt}
      <section
        className="catalog-results"
        aria-label={copy.managedSoftware}
        aria-live="polite"
        onBlur={() => (focused.current = null)}
        onFocus={(event) => (focused.current = event.target)}
        ref={results}
        tabIndex={-1}
      >
        {applications.length > 0 ? (
          <div className="catalog-list">
            {applications.map((application) => (
              <DemoCard
                application={application}
                copy={copy}
                key={application.id}
                onReview={onReview}
                state={states[application.id] ?? "available"}
              />
            ))}
          </div>
        ) : (
          <p className="search-empty">
            {filtered ? copy.noResults : copy.empty}
          </p>
        )}
      </section>
    </>
  );
}

function DemoCard({
  application,
  copy,
  onReview,
  state,
}: {
  application: DemoApplication;
  copy: Copy;
  onReview: OpenReview;
  state: ActionState;
}) {
  return (
    <article
      className="card"
      data-application-id={application.id}
      tabIndex={-1}
    >
      <span className="app-icon placeholder" aria-hidden="true">
        {application.name.slice(0, 1)}
      </span>
      <div className="app-identity">
        <h2>{application.name}</h2>
        <p>{application.publisher}</p>
        <p>{application.description[copy.locale]}</p>
      </div>
      <p className="row-version">
        <span className="visually-hidden">{copy.targetVersion}: </span>
        <strong>{application.targetVersion}</strong>
        {application.currentVersion && (
          <span className="version-installed">
            {copy.installedNow.replace("{version}", application.currentVersion)}
          </span>
        )}
      </p>
      {state === "available" ? (
        <div className="row-action">
          <button className="tinted" onClick={() => onReview(application)}>
            {application.view === "updates" ? copy.update : copy.install}
          </button>
        </div>
      ) : (
        <div className="app-request">
          <DemoRequest
            application={application}
            copy={copy}
            onReview={onReview}
            state={state}
          />
        </div>
      )}
    </article>
  );
}

function DemoRequest({
  application,
  copy,
  onReview,
  state,
}: {
  application: DemoApplication;
  copy: Copy;
  onReview: OpenReview;
  state: Exclude<ActionState, "available">;
}) {
  if (isRunning(state))
    return <DemoProgress application={application} copy={copy} state={state} />;
  if (state === "unknown")
    return (
      <div className="unknown-note" role="status">
        <Icon name="warning" size={16} />
        <span>{copy.locked}</span>
      </div>
    );
  return (
    <>
      <span className="status-pill danger">
        <Icon name="error" size={14} />
        <span>{copy.failed}</span>
      </span>
      <button className="tinted" onClick={() => onReview(application)}>
        {copy.retry}
      </button>
    </>
  );
}
