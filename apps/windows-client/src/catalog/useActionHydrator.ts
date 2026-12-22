import { useCallback, useEffect, useRef } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { problemCopy, type Locale } from "../i18n/copy";
import { problemFor } from "../native-bridge/problem";
import type { AppAction, AvailableApp } from "../native-bridge/types";
import {
  completeTerminalAction,
  isTerminalActionState,
  nextActionGeneration,
  saveAction,
  withoutKey,
  type ActionGenerations,
  type ActionStateSetters,
  type CompleteAction,
} from "./actionState";
import type { RequestOutcome } from "./model";
import type { PollTimerRegistry } from "./usePollTimerRegistry";
import { HydrationPool } from "./hydrationPool";

type HydrationMarker = {
  actionId: string;
  sessionGeneration: number;
};

type HydrationAttempt = HydrationMarker & {
  actionGeneration: number;
};

type HydrationContext = ActionGenerations &
  ActionStateSetters & {
    actions: MutableRefObject<ReadonlyMap<string, AppAction>>;
    beginPolling: (action: AppAction) => void;
    complete: CompleteAction;
    isCurrent: (
      appId: string,
      actionGeneration: number,
      sessionGeneration: number,
    ) => boolean;
    locale: Locale;
    pendingStarts: MutableRefObject<ReadonlyMap<string, symbol>>;
    pollTimers: PollTimerRegistry;
    report: (outcome: RequestOutcome) => void;
    setCheckNotes: Dispatch<SetStateAction<Map<string, string>>>;
  };

function isHydrated(
  hydrated: ReadonlyMap<string, HydrationMarker>,
  appId: string,
  marker: HydrationMarker,
) {
  const previous = hydrated.get(appId);
  return (
    previous?.actionId === marker.actionId &&
    previous.sessionGeneration === marker.sessionGeneration
  );
}

function beginHydrationAttempt(
  context: HydrationContext,
  hydrated: Map<string, HydrationMarker>,
  application: AvailableApp,
) {
  const actionId = application.activeActionId;
  const sessionGeneration = context.generation.current;
  if (!actionId) return;
  // The pending request delivers this action itself; a read here would make its result stale.
  if (context.pendingStarts.current.has(application.id)) return;
  // This session already tracks the action, so its poll loop must keep running.
  if (context.actions.current.get(application.id)?.id === actionId) return;
  const marker = { actionId, sessionGeneration };
  if (isHydrated(hydrated, application.id, marker)) return;
  hydrated.set(application.id, marker);
  const { actionGeneration } = nextActionGeneration(application.id, context);
  return { ...marker, actionGeneration };
}

function isCurrentHydrationResult(
  context: HydrationContext,
  application: AvailableApp,
  attempt: HydrationAttempt,
  action: AppAction,
) {
  return (
    context.isCurrent(
      application.id,
      attempt.actionGeneration,
      attempt.sessionGeneration,
    ) &&
    action.id === attempt.actionId &&
    action.appId === application.id
  );
}

/** Offers "Resume", which loads the catalog again and with it this action. */
function pauseFailedHydration(
  context: HydrationContext,
  hydrated: Map<string, HydrationMarker>,
  { id }: AvailableApp,
  attempt: HydrationAttempt,
  error: unknown,
) {
  if (
    !context.isCurrent(id, attempt.actionGeneration, attempt.sessionGeneration)
  )
    return;
  hydrated.delete(id);
  const reason = problemCopy(context.locale, problemFor(error)).join(". ");
  context.setCheckNotes((existing) => new Map(existing).set(id, reason));
  context.setPolling((existing) => new Map(existing).set(id, "paused"));
}

/** A failed read must not outlive the action it was about, nor the next attempt. */
function clearFailedReads(
  context: HydrationContext,
  applications: AvailableApp[],
) {
  const untracked = applications.filter(
    ({ id }) => !context.actions.current.has(id),
  );
  const cleared = <Value>(existing: Map<string, Value>) =>
    untracked.some(({ id }) => existing.has(id))
      ? untracked.reduce((next, { id }) => withoutKey(next, id), existing)
      : existing;
  context.setCheckNotes(cleared);
  context.setPolling(cleared);
}

async function applyHydratedAction(
  context: HydrationContext,
  application: AvailableApp,
  action: AppAction,
) {
  saveAction(action, context.setActions);
  if (action.state === "unknown" && application.activeActionState !== "unknown")
    context.report({ appId: action.appId, action });
  if (!isTerminalActionState(action.state)) {
    context.beginPolling(action);
    return;
  }
  await completeTerminalAction(
    action,
    context.pollTimers,
    context.setPolling,
    context.complete,
  );
}

async function hydrateAction(
  context: HydrationContext,
  hydrated: Map<string, HydrationMarker>,
  application: AvailableApp,
  pool: HydrationPool,
) {
  const attempt = beginHydrationAttempt(context, hydrated, application);
  if (!attempt) return;
  try {
    const action = await pool.load(attempt.actionId, () =>
      context.isCurrent(
        application.id,
        attempt.actionGeneration,
        attempt.sessionGeneration,
      ),
    );
    if (!action) return;
    if (!isCurrentHydrationResult(context, application, attempt, action))
      return;
    await applyHydratedAction(context, application, action);
  } catch (error) {
    pauseFailedHydration(context, hydrated, application, attempt, error);
  }
}

export function useActionHydrator(context: HydrationContext) {
  const pool = useRef(new HydrationPool());
  useEffect(() => () => pool.current.clear(), []);
  const hydrated = useRef(new Map<string, HydrationMarker>());
  const hydrateActions = useCallback(
    async (applications: AvailableApp[]) => {
      clearFailedReads(context, applications);
      await Promise.all(
        applications.map((application) =>
          hydrateAction(context, hydrated.current, application, pool.current),
        ),
      );
    },
    [context],
  );
  const resetHydration = useCallback(() => {
    hydrated.current.clear();
    pool.current.clear();
  }, []);
  return { hydrateActions, resetHydration };
}
