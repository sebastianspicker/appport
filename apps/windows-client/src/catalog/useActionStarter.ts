import { useCallback } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { copyFor, problemCopy, type Locale } from "../i18n/copy";
import type {
  AppAction,
  AvailableApp,
  ClientProblem,
} from "../native-bridge/types";
import { native } from "../native-bridge/native";
import { problemFor } from "../native-bridge/problem";
import {
  nextActionGeneration,
  saveAction,
  withoutKey,
  type ActionGenerations,
  type ActionStateSetters,
} from "./actionState";
import type { RequestOutcome } from "./model";
import type { IsCurrentAction } from "./useActionPoller";
import type { PollTimerRegistry } from "./usePollTimerRegistry";

type ActionStartContext = ActionGenerations &
  Pick<ActionStateSetters, "setActions"> & {
    isCurrent: IsCurrentAction;
    load: () => Promise<void>;
    locale: Locale;
    pendingStarts: MutableRefObject<Map<string, symbol>>;
    beginPolling: (action: AppAction) => void;
    forget: (appId: string) => void;
    report: (outcome: RequestOutcome) => void;
    pollTimers: PollTimerRegistry;
    setActionFailures: Dispatch<SetStateAction<Map<string, string>>>;
    setBusyApps: Dispatch<SetStateAction<Set<string>>>;
    setCheckNotes: Dispatch<SetStateAction<Map<string, string>>>;
  };

function startFailureMessage(problem: ClientProblem, locale: Locale) {
  const [title, retry] = copyFor(locale).actionStartFailed;
  const nextStep =
    problem === "unknown" ? retry : problemCopy(locale, problem)[1];
  return `${title}. ${nextStep}`;
}

/** Sends one request per application at a time. The context must be memoized. */
export function useActionStarter(context: ActionStartContext) {
  return useCallback(
    (application: AvailableApp) => requestAction(context, application),
    [context],
  );
}

async function requestAction(
  {
    actionGenerations,
    beginPolling,
    forget,
    generation,
    isCurrent,
    load,
    locale,
    pendingStarts,
    pollTimers,
    report,
    setActionFailures,
    setActions,
    setBusyApps,
    setCheckNotes,
  }: ActionStartContext,
  application: AvailableApp,
) {
  if (pendingStarts.current.has(application.id)) return;
  const pendingToken = Symbol(application.id);
  pendingStarts.current.set(application.id, pendingToken);
  setBusyApps(new Set(pendingStarts.current.keys()));
  pollTimers.clear(application.id);
  const { actionGeneration, sessionGeneration } = nextActionGeneration(
    application.id,
    { actionGenerations, generation },
  );
  // The result of an earlier request says nothing about this one.
  setActionFailures((existing) => withoutKey(existing, application.id));
  setActions((existing) => withoutKey(existing, application.id));
  setCheckNotes((existing) => withoutKey(existing, application.id));
  forget(application.id);
  try {
    const started = await native.act(application.id);
    if (!isCurrent(application.id, actionGeneration, sessionGeneration)) return;
    saveAction(started, setActions);
    beginPolling(started);
  } catch (error) {
    if (!isCurrent(application.id, actionGeneration, sessionGeneration)) return;
    const problem = problemFor(error);
    const refusal = startFailureMessage(problem, locale);
    setActionFailures((existing) =>
      new Map(existing).set(application.id, refusal),
    );
    report({ appId: application.id, refusal });
    // The catalog may have listed this request while it was pending, and an expired session
    // comes with a way to sign in. Offline, a load would only replace the list.
    if (problem !== "offline") void load();
  } finally {
    if (pendingStarts.current.get(application.id) === pendingToken) {
      pendingStarts.current.delete(application.id);
      setBusyApps(new Set(pendingStarts.current.keys()));
    }
  }
}
