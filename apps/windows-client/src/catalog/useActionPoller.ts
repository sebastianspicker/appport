import { useCallback, useMemo } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { copyFor, problemCopy, type Locale } from "../i18n/copy";
import type { AppAction } from "../native-bridge/types";
import { native } from "../native-bridge/native";
import { problemFor } from "../native-bridge/problem";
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

const maxPollAttempts = 150;

export type IsCurrentAction = (
  appId: string,
  actionGeneration: number,
  sessionGeneration: number,
) => boolean;

type PollEnvironment = ActionStateSetters & {
  complete: CompleteAction;
  load: () => Promise<void>;
  locale: Locale;
  pollTimers: PollTimerRegistry;
  report: (outcome: RequestOutcome) => void;
  setCheckNotes: Dispatch<SetStateAction<Map<string, string>>>;
};

type ActionPollerContext = ActionGenerations &
  PollEnvironment & { mounted: MutableRefObject<boolean> };

/** One poll loop. `isCurrent` turns false as soon as anything newer owns the application. */
type Poll = PollEnvironment & { appId: string; isCurrent: () => boolean };

function pause(poll: Poll, reason?: string) {
  if (reason)
    poll.setCheckNotes((existing) => new Map(existing).set(poll.appId, reason));
  poll.setPolling((existing) => new Map(existing).set(poll.appId, "paused"));
}

async function readNext(poll: Poll, action: AppAction) {
  await poll.pollTimers.schedule(poll.appId);
  if (!poll.isCurrent()) return;
  try {
    const next = await native.action(action.id);
    if (!poll.isCurrent()) return;
    saveAction(next, poll.setActions);
    return next;
  } catch (error) {
    if (!poll.isCurrent()) return;
    const problem = problemFor(error);
    pause(poll, problemCopy(poll.locale, problem).join(". "));
    if (problem === "session-expired") void poll.load();
  }
}

function finish(poll: Poll, action: AppAction) {
  return completeTerminalAction(
    action,
    poll.pollTimers,
    poll.setPolling,
    poll.complete,
  );
}

async function follow(poll: Poll, action: AppAction) {
  let current: AppAction | undefined = action;
  for (let attempt = 0; current && poll.isCurrent(); attempt += 1) {
    if (isTerminalActionState(current.state)) {
      if (current.state === "unknown")
        poll.report({ appId: poll.appId, action: current });
      await finish(poll, current);
      return;
    }
    if (attempt === maxPollAttempts) {
      pause(poll);
      return;
    }
    current = await readNext(poll, current);
  }
}

/** Reads an unresolved action once more, then follows it like any other poll. */
async function recheck(poll: Poll, action: AppAction) {
  const next = await readNext(poll, action);
  if (!next) return;
  if (next.state !== "unknown") return follow(poll, next);
  const time = new Date().toLocaleTimeString(poll.locale, {
    hour: "2-digit",
    minute: "2-digit",
  });
  const note = copyFor(poll.locale).stillUnknown.replace("{time}", time);
  poll.setCheckNotes((existing) => new Map(existing).set(poll.appId, note));
  await finish(poll, next);
}

/** Follows submitted actions until they end, and pauses with a reason when a read fails. */
export function useActionPoller({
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
}: ActionPollerContext) {
  const isCurrent = useCallback(
    (appId: string, actionGeneration: number, sessionGeneration: number) =>
      mounted.current &&
      generation.current === sessionGeneration &&
      actionGenerations.current.get(appId) === actionGeneration,
    [actionGenerations, generation, mounted],
  );

  const start = useCallback(
    (action: AppAction, run: typeof follow) => {
      const { appId } = action;
      pollTimers.clear(appId);
      const { actionGeneration, sessionGeneration } = nextActionGeneration(
        appId,
        { actionGenerations, generation },
      );
      setCheckNotes((existing) => withoutKey(existing, appId));
      setPolling((existing) => new Map(existing).set(appId, "polling"));
      const poll = {
        appId,
        complete,
        isCurrent: () => isCurrent(appId, actionGeneration, sessionGeneration),
        load,
        locale,
        pollTimers,
        report,
        setActions,
        setCheckNotes,
        setPolling,
      };
      void run(poll, action);
    },
    [
      actionGenerations,
      complete,
      generation,
      isCurrent,
      load,
      locale,
      pollTimers,
      report,
      setActions,
      setCheckNotes,
      setPolling,
    ],
  );

  return useMemo(
    () => ({
      beginPolling: (action: AppAction) => start(action, follow),
      // Native status checks reconcile `unknown`, so a user-requested check can resolve it.
      beginRecheck: (action: AppAction) => start(action, recheck),
      isCurrent,
    }),
    [isCurrent, start],
  );
}
