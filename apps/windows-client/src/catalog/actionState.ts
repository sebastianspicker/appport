import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type {
  ActionState,
  AppAction,
  AvailableApp,
} from "../native-bridge/types";
import type { PollingState } from "./model";
import type { PollTimerRegistry } from "./usePollTimerRegistry";

export type ActionGenerations = {
  actionGenerations: MutableRefObject<Map<string, number>>;
  generation: MutableRefObject<number>;
};

export type ActionStateSetters = {
  setActions: Dispatch<SetStateAction<Map<string, AppAction>>>;
  setPolling: Dispatch<SetStateAction<Map<string, PollingState>>>;
};

/** Applies a result that changes what the catalog offers. */
export type CompleteAction = (action: AppAction) => Promise<void>;

const terminalStates: ReadonlySet<ActionState> = new Set([
  "succeeded",
  "failed",
  "cancelled",
  "unknown",
]);

export function isTerminalActionState(state: ActionState) {
  return terminalStates.has(state);
}

/** A finished action no longer applies once the app reappears without it. */
export function currentAction(
  application: AvailableApp,
  action: AppAction | undefined,
) {
  return action?.state === "succeeded" &&
    action.id !== application.activeActionId
    ? undefined
    : action;
}

/** Makes every earlier request, poll and read of this application stale. */
export function nextActionGeneration(
  appId: string,
  { actionGenerations, generation }: ActionGenerations,
) {
  const actionGeneration = (actionGenerations.current.get(appId) ?? 0) + 1;
  actionGenerations.current.set(appId, actionGeneration);
  return { actionGeneration, sessionGeneration: generation.current };
}

/** Failed and cancelled requests may be sent again. */
export function isRetryable(state: ActionState | null | undefined) {
  return state === "failed" || state === "cancelled";
}

export function withoutKey<Value>(
  entries: ReadonlyMap<string, Value>,
  key: string,
) {
  const next = new Map(entries);
  next.delete(key);
  return next;
}

export function saveAction(
  action: AppAction,
  setActions: Dispatch<SetStateAction<Map<string, AppAction>>>,
) {
  setActions((existing) => new Map(existing).set(action.appId, action));
}

export async function completeTerminalAction(
  action: AppAction,
  pollTimers: PollTimerRegistry,
  setPolling: Dispatch<SetStateAction<Map<string, PollingState>>>,
  complete: CompleteAction,
) {
  pollTimers.clear(action.appId);
  setPolling((existing) => withoutKey(existing, action.appId));
  // The loaded catalog may still list the action as active, which would block a new request.
  if (action.state !== "unknown") await complete(action);
}
