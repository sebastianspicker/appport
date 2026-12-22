import { useId, useRef, useState } from "react";
import { copyFor, type Locale } from "../i18n/copy";
import { AppIcon } from "./AppIcon";
import { AppActionState } from "./AppActionState";
import { Icon } from "../ui/Icon";
import { currentAction, isTerminalActionState } from "./actionState";
import type { ConfirmationHandler } from "./confirmation";
import type { AppAction, AvailableApp } from "../native-bridge/types";
import type { PollingState, ResumeAction } from "./model";

type AppCardProps = {
  application: AvailableApp;
  action?: AppAction;
  actionFailure?: string;
  busy: boolean;
  iconSession: number;
  catalogRevision: string;
  locale: Locale;
  note?: string;
  onConfirm: ConfirmationHandler;
  polling?: PollingState;
  onResume: ResumeAction;
  writesEnabled: boolean;
  deviceName: string;
};

export function AppCard(props: AppCardProps) {
  const {
    application,
    action,
    actionFailure,
    busy,
    iconSession,
    catalogRevision,
    locale,
    note,
    onConfirm,
    polling,
    onResume,
    writesEnabled,
  } = props;
  const copy = copyFor(locale);
  const shown = shownState(props);
  // An action opens and closes the details, and so does its result. The user can still toggle
  // them in between.
  const [choice, setChoice] = useState<{ open: boolean; shown?: string }>({
    open: false,
  });
  const expanded = choice.shown === shown ? choice.open : shown !== undefined;
  const detailId = useId();
  const viewButton = useRef<HTMLButtonElement>(null);
  return (
    <article
      className={`card${expanded ? " selected" : ""}`}
      aria-label={application.name}
    >
      <div className="app-identity">
        <AppIcon
          key={`${iconSession}:${catalogRevision}:${application.hasIcon}`}
          appId={application.id}
          hasIcon={application.hasIcon}
          name={application.name}
          sessionKey={iconSession}
          catalogRevision={catalogRevision}
        />
        <div className="card-identity">
          <h2>{application.name}</h2>
          <p className="app-publisher">
            {application.publisher ?? copy.approved}
            <span className="publisher-source">
              {" · "}
              {sourceLabel(application.source)}
            </span>
          </p>
          <p className="app-description">
            {application.description ?? copy.approvedForDevice}
          </p>
        </div>
      </div>
      <span className="row-source">{sourceLabel(application.source)}</span>
      {actionFailure && (
        <p className="inline-error" role="alert">
          <Icon name="error" size={16} />
          {actionFailure}
        </p>
      )}
      <div className="row-version">
        {application.installedVersionLabel && (
          <>
            <span className="version-from">
              {application.installedVersionLabel}
            </span>
            <span aria-hidden="true"> → </span>
          </>
        )}
        <span
          className={`version-to${application.installedVersionLabel ? " changed" : ""}`}
        >
          {application.releasedVersionLabel ?? copy.available}
        </span>
      </div>
      <button
        ref={viewButton}
        className="view-button"
        data-application-id={application.id}
        aria-expanded={expanded}
        aria-controls={detailId}
        onClick={() => setChoice({ open: !expanded, shown })}
      >
        {copy.view}
        <Icon name="arrow" size={20} />
      </button>
      <div id={detailId} className="app-details" hidden={!expanded}>
        <dl className="detail-device">
          <dt className="plate-label">{copy.forDevice}</dt>
          <dd>{props.deviceName}</dd>
        </dl>
        <div className="app-action">
          <AppActionState
            application={application}
            action={action}
            busy={busy}
            locale={locale}
            note={note}
            onConfirm={onConfirm}
            polling={polling}
            onResume={(appId) => {
              // The clicked control disappears or is disabled while the check runs.
              viewButton.current?.focus();
              onResume(appId);
            }}
            writesEnabled={writesEnabled}
          />
        </div>
      </div>
    </article>
  );
}

function sourceLabel(source: AvailableApp["source"]) {
  return source === "windows_msi"
    ? "MSI"
    : source === "windows_exe"
      ? "EXE"
      : "Winget";
}

/** What the details have to show: a running request, a pause, or a result. */
function shownState({ action, application, busy, polling }: AppCardProps) {
  const state =
    currentAction(application, action)?.state ?? application.activeActionState;
  if (!state) return busy ? "running" : undefined;
  if (isTerminalActionState(state)) return state;
  return polling === "paused" ? "paused" : "running";
}
