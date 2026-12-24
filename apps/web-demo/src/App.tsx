import { useEffect, useMemo, useRef, useState } from "react";
import { copyForBrowser } from "./copy";
import { DemoCatalog, DemoToolbar, type SourceFilter } from "./DemoCatalog";
import { DemoHeader, DemoNavigation } from "./DemoNavigation";
import { DemoSupport } from "./DemoSupport";
import { DemoReceipt, DemoTask } from "./DemoTask";
import {
  demoApplications,
  type ActionState,
  type DemoApplication,
  type View,
} from "./data";

/** The review or status page that replaces the list. */
type Task = { application: DemoApplication; submitted: boolean };
const transitionDelayMs = 700;
const successDelayMs = 2_100;
const completionDelayMs = 3_000;

export function App() {
  const copy = copyForBrowser();
  const [view, setView] = useState<View>("available");
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<SourceFilter>("all");
  const [states, setStates] = useState<Record<string, ActionState>>(() =>
    Object.fromEntries(
      demoApplications.map((application) => [
        application.id,
        application.initialState,
      ]),
    ),
  );
  const [completed, setCompleted] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [task, setTask] = useState<Task>();
  const [returnTo, setReturnTo] = useState<string>();
  const timers = useRef<number[]>([]);
  useEffect(() => {
    document.documentElement.lang = copy.locale;
  }, [copy.locale]);
  useEffect(
    () => () => {
      timers.current.forEach((timer) => window.clearTimeout(timer));
    },
    [],
  );
  const counts = useMemo(() => countApplications(completed), [completed]);
  const visibleApplications = useMemo(
    () => filterApplications(view, query, source, completed),
    [completed, query, source, view],
  );
  const leaveTask = (row?: string) => {
    setTask(undefined);
    setReturnTo(row);
  };
  const changeView = (next: View) => {
    setView(next);
    setQuery("");
    setSource("all");
    leaveTask();
  };
  const startAction = (application: DemoApplication) => {
    setTask({ application, submitted: true });
    setStates((current) => ({ ...current, [application.id]: "queued" }));
    scheduleAction(timers.current, application.id, setStates, setCompleted);
  };
  const confirmed = isConfirmed(task, completed);
  return (
    <div className="demo-frame" data-demo-build="appport-synthetic-demo">
      <div className="demo-notice" role="status">
        <strong>{copy.demoNotice}</strong> <span>{copy.disclosure}</span>
      </div>
      <div className="app-shell">
        <DemoHeader copy={copy} />
        <main className="content-pane">
          <header className="content-header">
            <h1>{copy.managedSoftware}</h1>
            <p>
              {view === "updates" ? copy.updatesSummary : copy.availableSummary}
            </p>
          </header>
          <div className="catalog-taskbar">
            <DemoNavigation
              copy={copy}
              counts={counts}
              view={view}
              onViewChange={changeView}
            />
            {(!task || confirmed) && (
              <DemoToolbar
                copy={copy}
                query={query}
                source={source}
                onQueryChange={setQuery}
                onSourceChange={setSource}
              />
            )}
          </div>
          {task && !confirmed ? (
            <DemoTask
              application={task.application}
              copy={copy}
              state={task.submitted ? states[task.application.id] : undefined}
              onBack={() => leaveTask(task.application.id)}
              onRequest={() => startAction(task.application)}
            />
          ) : (
            <DemoCatalog
              applications={visibleApplications}
              copy={copy}
              filtered={query.trim() !== "" || source !== "all"}
              receipt={
                task && (
                  <DemoReceipt
                    application={task.application}
                    copy={copy}
                    onClose={() => leaveTask()}
                  />
                )
              }
              returnTo={returnTo}
              states={states}
              onReview={(application) => {
                setReturnTo(undefined);
                setTask({ application, submitted: false });
              }}
            />
          )}
          <DemoSupport copy={copy} />
        </main>
      </div>
    </div>
  );
}

function isConfirmed(task: Task | undefined, completed: ReadonlySet<string>) {
  return task?.submitted === true && completed.has(task.application.id);
}

function countApplications(completed: ReadonlySet<string>) {
  return {
    available: demoApplications.filter(
      (application) =>
        application.view === "available" && !completed.has(application.id),
    ).length,
    updates: demoApplications.filter(
      (application) =>
        application.view === "updates" && !completed.has(application.id),
    ).length,
  };
}
function filterApplications(
  view: View,
  query: string,
  source: SourceFilter,
  completed: ReadonlySet<string>,
) {
  const normalized = query.trim().toLocaleLowerCase();
  return demoApplications.filter(
    (application) =>
      application.view === view &&
      !completed.has(application.id) &&
      (source === "all" || application.source === source) &&
      (!normalized ||
        application.name.toLocaleLowerCase().includes(normalized) ||
        application.publisher.toLocaleLowerCase().includes(normalized)),
  );
}
function scheduleAction(
  timers: number[],
  id: string,
  setStates: React.Dispatch<React.SetStateAction<Record<string, ActionState>>>,
  setCompleted: React.Dispatch<React.SetStateAction<ReadonlySet<string>>>,
) {
  timers.push(
    window.setTimeout(
      () => setStates((current) => ({ ...current, [id]: "verifying" })),
      transitionDelayMs,
    ),
    window.setTimeout(
      () => setStates((current) => ({ ...current, [id]: "succeeded" })),
      successDelayMs,
    ),
    window.setTimeout(
      () => setCompleted((current) => new Set(current).add(id)),
      completionDelayMs,
    ),
  );
}
