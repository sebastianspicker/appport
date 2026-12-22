import { copyFor, type Locale } from "../i18n/copy";
import { ActionButton } from "./ActionButton";
import type { ConfirmationHandler } from "./confirmation";
import { isTerminalActionState } from "./actionState";
import type { ActionState, AvailableApp } from "../native-bridge/types";
import type { PollingState, ResumeAction } from "./model";

type ActionControlProps = {
  application: AvailableApp;
  busy: boolean;
  locale: Locale;
  state: ActionState | null | undefined;
  onConfirm: ConfirmationHandler;
  polling?: PollingState;
  onResume: ResumeAction;
  writesEnabled: boolean;
};

export function ActionControl(props: ActionControlProps) {
  const {
    application,
    busy,
    locale,
    state,
    onConfirm,
    polling,
    onResume,
    writesEnabled,
  } = props;
  const copy = copyFor(locale);
  if (state === "succeeded") return null;
  if (state === "unknown")
    return (
      <button
        className="action-button secondary"
        disabled={polling === "polling"}
        onClick={() => {
          onResume(application.id);
        }}
      >
        {copy.checkStatus}
      </button>
    );
  if (polling === "paused")
    return (
      <button
        className="action-button secondary"
        onClick={() => {
          onResume(application.id);
        }}
      >
        {copy.resumePolling}
      </button>
    );
  if (busy)
    return (
      <button className="action-button secondary" disabled>
        {copy.starting}
      </button>
    );
  // A running action has its own status next to this control.
  if (state && !isTerminalActionState(state)) return null;
  if (!writesEnabled) return null;
  return (
    <ActionButton
      application={application}
      locale={locale}
      onConfirm={onConfirm}
      state={state}
    />
  );
}
