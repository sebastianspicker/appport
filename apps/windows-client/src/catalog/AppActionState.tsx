import { type Locale } from "../i18n/copy";
import { ActionControl } from "./ActionControl";
import { ActionSummary } from "./ActionSummary";
import { currentAction } from "./actionState";
import type { ConfirmationHandler } from "./confirmation";
import type { AppAction, AvailableApp } from "../native-bridge/types";
import type { PollingState, ResumeAction } from "./model";

type AppActionStateProps = {
  application: AvailableApp;
  action?: AppAction;
  busy: boolean;
  locale: Locale;
  note?: string;
  onConfirm: ConfirmationHandler;
  polling?: PollingState;
  onResume: ResumeAction;
  writesEnabled: boolean;
};

export function AppActionState(props: AppActionStateProps) {
  const {
    application,
    action,
    busy,
    locale,
    note,
    onConfirm,
    polling,
    onResume,
    writesEnabled,
  } = props;
  const current = currentAction(application, action);
  const state = current?.state ?? application.activeActionState;
  return (
    <>
      <ActionSummary
        action={current}
        application={application}
        locale={locale}
        note={note}
        polling={polling}
        state={state}
      />
      <ActionControl
        application={application}
        busy={busy}
        locale={locale}
        state={state}
        onConfirm={onConfirm}
        polling={polling}
        onResume={onResume}
        writesEnabled={writesEnabled}
      />
    </>
  );
}
