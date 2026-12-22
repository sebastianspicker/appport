import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import type { Locale } from "../i18n/copy";
import type { AppAction, AvailableApp } from "../native-bridge/types";
import { isTerminalActionState } from "./actionState";
import type { PollingState, RequestOutcome, RequestResult } from "./model";
import { useActionHydrator } from "./useActionHydrator";
import { useActionPoller } from "./useActionPoller";
import { useActionStarter } from "./useActionStarter";
import type { PollTimerRegistry } from "./usePollTimerRegistry";

type ActionWorkflowOptions = {
  generation: MutableRefObject<number>;
  /** Refreshes the catalog in place, without replacing the list by a loading screen. */
  load: () => Promise<void>;
  locale: Locale;
  mounted: MutableRefObject<boolean>;
  pollTimers: PollTimerRegistry;
};

function useAppMap<Value>() {
  return useState<Map<string, Value>>(() => new Map());
}

function useResumeAction(
  actions: ReadonlyMap<string, AppAction>,
  beginPolling: (action: AppAction) => void,
  beginRecheck: (action: AppAction) => void,
  load: () => Promise<void>,
) {
  return useCallback(
    (appId: string) => {
      const action = actions.get(appId);
      // Without a hydrated action, a catalog load retries hydration, which re-reads it.
      if (!action) void load();
      else if (action.state === "unknown") beginRecheck(action);
      else if (!isTerminalActionState(action.state)) beginPolling(action);
    },
    [actions, beginPolling, beginRecheck, load],
  );
}

/** Remembers how requests ended, because their applications may leave the refreshed list. */
function useResults(load: () => Promise<void>) {
  const names = useRef(new Map<string, string>());
  const [results, setResults] = useState<RequestResult[]>([]);
  const forget = useCallback(
    (appId: string) =>
      setResults((existing) => existing.filter((one) => one.appId !== appId)),
    [],
  );
  const report = useCallback(
    (outcome: RequestOutcome) => {
      const name = names.current.get(outcome.appId);
      forget(outcome.appId);
      if (name) setResults((existing) => [...existing, { ...outcome, name }]);
    },
    [forget],
  );
  const complete = useCallback(
    async (action: AppAction) => {
      report({ appId: action.appId, action });
      await load();
    },
    [load, report],
  );
  const rememberNames = useCallback((applications: AvailableApp[]) => {
    for (const { id, name } of applications) names.current.set(id, name);
  }, []);
  const dismissResults = useCallback(() => setResults([]), []);
  return { complete, dismissResults, forget, rememberNames, report, results };
}

/** Owns per-application action state, starts, polling, and hydration of restarted actions. */
export function useActionWorkflow({
  generation,
  load,
  locale,
  mounted,
  pollTimers,
}: ActionWorkflowOptions) {
  const [actions, setActions] = useAppMap<AppAction>();
  const [actionFailures, setActionFailures] = useAppMap<string>();
  const [checkNotes, setCheckNotes] = useAppMap<string>();
  const [polling, setPolling] = useAppMap<PollingState>();
  const [busyApps, setBusyApps] = useState<Set<string>>(() => new Set());
  const { complete, dismissResults, forget, rememberNames, report, results } =
    useResults(load);
  const actionsRef = useRef(actions);
  useEffect(() => {
    actionsRef.current = actions;
  }, [actions]);
  const actionGenerations = useRef(new Map<string, number>());
  const pendingStarts = useRef(new Map<string, symbol>());
  const { beginPolling, beginRecheck, isCurrent } = useActionPoller({
    actionGenerations,
    complete,
    generation,
    load,
    locale,
    mounted,
    pollTimers,
    report,
    setActions,
    setCheckNotes,
    setPolling,
  });
  const hydrationContext = useMemo(
    () => ({
      actions: actionsRef,
      actionGenerations,
      beginPolling,
      complete,
      generation,
      isCurrent,
      locale,
      pendingStarts,
      pollTimers,
      report,
      setActions,
      setCheckNotes,
      setPolling,
    }),
    [
      beginPolling,
      complete,
      generation,
      isCurrent,
      locale,
      pollTimers,
      report,
      setActions,
      setCheckNotes,
      setPolling,
    ],
  );
  const { hydrateActions: hydrate, resetHydration } =
    useActionHydrator(hydrationContext);
  const hydrateActions = useCallback(
    (applications: AvailableApp[]) => {
      rememberNames(applications);
      return hydrate(applications);
    },
    [hydrate, rememberNames],
  );
  const startContext = useMemo(
    () => ({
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
    }),
    [
      beginPolling,
      forget,
      generation,
      isCurrent,
      load,
      locale,
      pollTimers,
      report,
      setActionFailures,
      setActions,
      setCheckNotes,
    ],
  );
  const startAction = useActionStarter(startContext);
  const resumeAction = useResumeAction(
    actions,
    beginPolling,
    beginRecheck,
    load,
  );
  const resetActions = useCallback(() => {
    pollTimers.clear();
    for (const [appId, value] of actionGenerations.current)
      actionGenerations.current.set(appId, value + 1);
    pendingStarts.current.clear();
    resetHydration();
    setActionFailures(new Map());
    setActions(new Map());
    setBusyApps(new Set());
    setCheckNotes(new Map());
    dismissResults();
    setPolling(new Map());
  }, [
    dismissResults,
    pollTimers,
    resetHydration,
    setActionFailures,
    setActions,
    setCheckNotes,
    setPolling,
  ]);

  return {
    actionFailures,
    actions,
    busyApps,
    checkNotes,
    dismissResults,
    hydrateActions,
    polling,
    resetActions,
    results,
    resumeAction,
    startAction,
  };
}
