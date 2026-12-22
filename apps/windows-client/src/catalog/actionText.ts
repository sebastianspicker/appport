import { copyFor, type Locale } from "../i18n/copy";
import type { ActionState, AppAction } from "../native-bridge/types";
import type { RequestResult } from "./model";

/** Native messages are English, so the stable error code selects the text. */
export function failureText(action: AppAction | undefined, locale: Locale) {
  const copy = copyFor(locale);
  const texts: Partial<Record<string, string>> = {
    SUBMISSION_REJECTED: copy.requestRejected,
    UNKNOWN_RELEASED: copy.unknownReleased,
  };
  return texts[action?.errorCode ?? ""] ?? copy.requestFailed;
}

export function actionStateLabel(
  state: ActionState,
  intent: AppAction["intent"] | undefined,
  locale: Locale,
) {
  const copy = copyFor(locale);
  const labels: Record<string, string> = {
    queued: copy.actionQueued,
    sent: copy.actionSent,
    deferred: copy.actionDeferred,
    succeeded: copy.actionSucceeded,
    failed: copy.actionFailed,
    cancelled: copy.actionCancelled,
    unknown: copy.actionUnknown,
  };
  if (state === "verifying")
    return intent === "update"
      ? copy.actionVerifyingUpdate
      : copy.actionVerifyingInstall;
  return labels[state] ?? state;
}

/** One line on how a request ended. `listed` means that the card gives the details. */
export function resultText(
  result: RequestResult,
  listed: boolean,
  locale: Locale,
) {
  const copy = copyFor(locale);
  if ("refusal" in result)
    return listed ? copy.actionStartFailed[0] : result.refusal;
  const { action } = result;
  if (action.state === "succeeded")
    return action.intent === "update" ? copy.updated : copy.installed;
  const label = actionStateLabel(action.state, action.intent, locale);
  if (listed || action.state === "cancelled") return label;
  return action.state === "unknown"
    ? `${copy.unknownAction} ${action.id}`
    : `${label}. ${failureText(action, locale)}`;
}
