import { copyFor, type Locale } from "../i18n/copy";
import type { ConfirmationHandler } from "./confirmation";
import type { ActionState, AvailableApp } from "../native-bridge/types";
import { isRetryable } from "./actionState";

export function ActionButton({
  application,
  locale,
  onConfirm,
  state,
}: {
  application: AvailableApp;
  locale: Locale;
  onConfirm: ConfirmationHandler;
  state: ActionState | null | undefined;
}) {
  const copy = copyFor(locale);
  return (
    <button
      className="action-button tinted"
      onClick={(event) => {
        onConfirm({ application, opener: event.currentTarget });
      }}
    >
      {actionLabel(
        application,
        state,
        copy.retryAction,
        copy.update,
        copy.install,
      )}
    </button>
  );
}

function actionLabel(
  application: AvailableApp,
  state: ActionState | null | undefined,
  retry: string,
  update: string,
  install: string,
) {
  if (isRetryable(state)) return retry;
  return application.installedVersionId ? update : install;
}
