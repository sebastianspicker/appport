import { useRef } from "react";
import { copyFor, type Locale } from "../i18n/copy";
import { ActionControl } from "./ActionControl";
import { ActionSummary } from "./ActionSummary";
import { AppIcon } from "./AppIcon";
import { Icon } from "../ui/Icon";
import { currentAction } from "./actionState";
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
};

/** One application. A request for it, running or ended, is always shown below its name. */
export function AppCard({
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
}: AppCardProps) {
  const card = useRef<HTMLElement>(null);
  const current = currentAction(application, action);
  const state = current?.state ?? application.activeActionState;
  const control = (
    <ActionControl
      application={application}
      busy={busy}
      locale={locale}
      state={state}
      onConfirm={onConfirm}
      polling={polling}
      onResume={(appId) => {
        // The clicked control disappears or is disabled while the check runs.
        card.current?.focus();
        onResume(appId);
      }}
      writesEnabled={writesEnabled}
    />
  );
  return (
    <article
      className="card"
      aria-label={application.name}
      data-application-id={application.id}
      ref={card}
      tabIndex={-1}
    >
      <AppIcon
        key={`${iconSession}:${catalogRevision}:${application.hasIcon}`}
        appId={application.id}
        hasIcon={application.hasIcon}
        name={application.name}
        sessionKey={iconSession}
        catalogRevision={catalogRevision}
      />
      <AppIdentity application={application} locale={locale} />
      <AppVersion application={application} locale={locale} />
      {!state && <div className="row-action">{control}</div>}
      {actionFailure && (
        <p className="inline-error" role="alert">
          <Icon name="error" size={16} />
          {actionFailure}
        </p>
      )}
      {state && (
        <div className="app-request">
          <ActionSummary
            action={current}
            application={application}
            locale={locale}
            note={note}
            polling={polling}
            state={state}
          />
          {control}
        </div>
      )}
    </article>
  );
}

function AppIdentity({
  application,
  locale,
}: {
  application: AvailableApp;
  locale: Locale;
}) {
  return (
    <div className="app-identity">
      <h2>{application.name}</h2>
      <p>{application.publisher ?? copyFor(locale).approved}</p>
      {application.description && <p>{application.description}</p>}
    </div>
  );
}

function AppVersion({
  application,
  locale,
}: {
  application: AvailableApp;
  locale: Locale;
}) {
  const copy = copyFor(locale);
  return (
    <p className="row-version">
      <span className="visually-hidden">{copy.availableVersion}: </span>
      <strong>{application.releasedVersionLabel ?? copy.available}</strong>
      {application.installedVersionLabel && (
        <span className="version-installed">
          {copy.installedNow.replace(
            "{version}",
            application.installedVersionLabel,
          )}
        </span>
      )}
    </p>
  );
}
