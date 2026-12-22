import { copyFor, type Locale } from "../i18n/copy";
import type {
  ActionState,
  AppAction,
  AvailableApp,
} from "../native-bridge/types";
import { Icon } from "../ui/Icon";
import { ActionStatus } from "./ActionStatus";
import { actionStateLabel, failureText } from "./actionText";
import type { PollingState } from "./model";
import { UnknownAction } from "./UnknownAction";

type ActionSummaryProps = {
  action?: AppAction;
  application: AvailableApp;
  locale: Locale;
  /** What the last status check found when it could not settle the action. */
  note?: string;
  polling?: PollingState;
  state: ActionState | null | undefined;
};

export function ActionSummary({ note, ...props }: ActionSummaryProps) {
  return (
    <>
      <CurrentSummary {...props} />
      {note && (
        <p className="check-note status-note" role="status">
          {note}
        </p>
      )}
    </>
  );
}

function CurrentSummary({
  action,
  application,
  locale,
  polling,
  state,
}: Omit<ActionSummaryProps, "note">) {
  const copy = copyFor(locale);
  if (state === "unknown")
    return (
      <UnknownAction
        action={action}
        application={application}
        message={copy.unknownAction}
      />
    );
  if (polling === "paused" && action)
    return <PausedAction action={action} label={copy.pollingPaused} />;
  if (polling === "polling" && action)
    return (
      <PollingAction
        action={action}
        application={application}
        locale={locale}
      />
    );
  if (state)
    return (
      <ResolvedAction
        action={action}
        locale={locale}
        state={state}
        status={copy.status}
      />
    );
  return <VersionRail application={application} locale={locale} />;
}

function PausedAction({ action, label }: { action: AppAction; label: string }) {
  return (
    <p className="action-paused status-note" role="status">
      {label} <code>{action.id}</code>
    </p>
  );
}

function PollingAction({
  action,
  application,
  locale,
}: {
  action: AppAction;
  application: AvailableApp;
  locale: Locale;
}) {
  const copy = copyFor(locale);
  const reached = trackPosition(action.state);
  const stages = [
    copy.trackRequested,
    copy.trackSent,
    copy.trackVerifying,
    copy.trackConfirmed,
  ];
  return (
    <div className="action-polling status-line" role="status">
      <span className="status-pill working">
        <Icon name="updates" size={14} />
        {actionStateLabel(action.state, action.intent, locale)}
      </span>
      <span
        aria-label={`${copy.polling} ${application.name}`}
        className="request-track"
        aria-valuetext={stages[reached]}
        role="progressbar"
      >
        {stages.map((step, index) => (
          <i
            key={step}
            className={
              index < reached ? "done" : index === reached ? "current" : ""
            }
          >
            <span className="track-label">{step}</span>
          </i>
        ))}
      </span>
      <small>
        {copy.actionId}: <code>{action.id}</code>
      </small>
    </div>
  );
}

/** Places a polled state on the four-stage request track. */
function trackPosition(state: AppAction["state"]) {
  if (state === "queued") return 0;
  if (state === "sent" || state === "deferred") return 1;
  if (state === "verifying") return 2;
  return 3;
}

function ResolvedAction({
  action,
  locale,
  state,
  status,
}: {
  action?: AppAction;
  locale: Locale;
  state: ActionState;
  status: string;
}) {
  const label = actionStateLabel(state, action?.intent, locale);
  const failure = state === "failed" && failureText(action, locale);
  if (!failure)
    return <ActionStatus label={label} state={state} status={status} />;
  return (
    <div className="status-line">
      <ActionStatus label={label} state={state} status={status} />
      <p className="inline-error" role="alert">
        <Icon name="error" size={16} />
        {failure}
      </p>
    </div>
  );
}

function VersionRail({
  application,
  locale,
}: {
  application: AvailableApp;
  locale: Locale;
}) {
  const copy = copyFor(locale);
  const target = application.releasedVersionLabel ?? copy.available;
  const label = application.installedVersionLabel
    ? `${copy.installedVersion}: ${application.installedVersionLabel}. ${copy.availableVersion}: ${target}.`
    : `${copy.availableVersion}: ${target}.`;
  return (
    <div className="version-rail" aria-label={label}>
      <span className="version-label plate-label">{copy.version}</span>
      {application.installedVersionLabel && (
        <>
          <span className="version-from">
            {application.installedVersionLabel}
          </span>
          <span aria-hidden="true">→</span>
        </>
      )}
      <strong
        className={`version-to${application.installedVersionLabel ? " changed" : ""}`}
      >
        {target}
      </strong>
    </div>
  );
}
