import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AppHeader } from "./AppHeader";
import { CatalogNavigation } from "./CatalogNavigation";
import { CatalogResults } from "./CatalogResults";
import { copyFor, type Locale } from "../i18n/copy";
import { Icon } from "../ui/Icon";
import { RequestResults } from "./RequestResults";
import type { ConfirmationHandler } from "./confirmation";
import type { ActionIntent } from "../native-bridge/types";
import type { Catalog } from "./model";
import { CatalogToolbar } from "./CatalogToolbar";
import { CatalogUnavailable } from "./CatalogUnavailable";
import {
  CatalogTask,
  SuccessReceipt,
  type CatalogTaskState,
} from "./CatalogTask";

type CatalogPageProps = {
  catalog: Catalog;
  locale: Locale;
  sessionControls: ReactNode;
  sessionWarning: string | undefined;
  supportPanel: (active: boolean) => ReactNode;
};

export function CatalogPage(props: CatalogPageProps) {
  if (props.catalog.bootstrap) return <CatalogWorkspace {...props} />;
  const warning = props.sessionWarning && (
    <SessionWarning message={props.sessionWarning} />
  );
  if (props.catalog.signedIn !== false)
    return (
      <CatalogUnavailable
        catalog={props.catalog}
        locale={props.locale}
        sessionControls={props.sessionControls}
        supportPanel={props.supportPanel}
        warning={warning}
      />
    );
  return (
    <main className="signed-out-shell">
      {props.sessionControls}
      {warning}
    </main>
  );
}

function CatalogWorkspace({
  catalog,
  locale,
  sessionControls,
  sessionWarning,
  supportPanel,
}: CatalogPageProps) {
  const copy = copyFor(locale);
  const [supportOpen, setSupportOpen] = useState(false);
  const [task, setTask] = useScopedTask(catalog);
  const content = useRef<HTMLElement>(null);
  const focusContent = () => {
    requestAnimationFrame(() => {
      focusInPlace(content.current);
      document.documentElement.scrollTop = 0;
    });
  };
  const back = () => {
    const opener = task?.opener;
    const appId = task?.application.id;
    setTask(undefined);
    requestAnimationFrame(() => {
      if (opener?.isConnected) opener.focus();
      else {
        const row = Array.from(
          content.current?.querySelectorAll<HTMLElement>(
            "[data-application-id]",
          ) ?? [],
        ).find((element) => element.dataset.applicationId === appId);
        if (row) (row.querySelector("button") ?? row).focus();
        else focusInPlace(content.current);
      }
    });
  };
  const onConfirm: ConfirmationHandler = (request) => {
    catalog.dismissResults();
    setTask({
      ...request,
      deviceName: catalog.bootstrap?.device.name ?? copy.currentDevice,
      submitted: false,
      originatingView: catalog.view,
    });
  };
  const completedIntent = completedTaskIntent(task, catalog);
  const listVisible = !supportOpen && (!task || completedIntent !== undefined);
  // Keyboard focus is lost when the sign-in or loading page gives way to the workspace.
  useEffect(() => {
    if (document.activeElement === document.body) focusInPlace(content.current);
  }, []);
  const focused = useRef<Element | null>(null);
  // It is also lost when an application leaves the list together with the focused control.
  useLayoutEffect(() => {
    if (focused.current?.isConnected === false) focusInPlace(content.current);
  }, [catalog.apps, catalog.phase]);
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        {copy.skipToContent}
      </a>
      <AppHeader device={catalog.bootstrap?.device} locale={locale}>
        <button
          className="text-button"
          aria-current={supportOpen ? "page" : undefined}
          onClick={() => {
            setSupportOpen(true);
            setTask(undefined);
            focusContent();
          }}
        >
          {copy.support}
        </button>
        {sessionControls}
      </AppHeader>
      <main
        className="content-pane"
        id="main-content"
        onBlur={() => (focused.current = null)}
        onFocus={(event) => (focused.current = event.target)}
        ref={content}
        tabIndex={-1}
      >
        <header className="content-header">
          <h1>{supportOpen ? copy.support : copy.software}</h1>
          <p>{supportOpen ? copy.supportSummary : copy.summary}</p>
          <button
            className="refresh-button text-button"
            disabled={catalog.phase === "loading"}
            hidden={supportOpen}
            onClick={() => {
              if (!task?.submitted) setTask(undefined);
              if (listVisible) catalog.dismissResults();
              void catalog.load(catalog.view, true, true);
            }}
          >
            <Icon name="updates" size={20} />
            {copy.refresh}
          </button>
        </header>
        {sessionWarning && <SessionWarning message={sessionWarning} />}
        <div className="catalog-taskbar">
          <CatalogNavigation
            bootstrap={catalog.bootstrap}
            locale={locale}
            view={supportOpen ? undefined : catalog.view}
            onSelect={(view) => {
              setSupportOpen(false);
              if (listVisible) catalog.dismissResults();
              setTask(undefined);
              focusContent();
              if (view !== catalog.view) catalog.selectView(view);
            }}
          />
          {listVisible && <CatalogToolbar catalog={catalog} locale={locale} />}
        </div>
        <div hidden={supportOpen}>
          <CatalogBody
            catalog={catalog}
            locale={locale}
            task={task}
            completedIntent={completedIntent}
            back={back}
            onReview={() => task && setTask({ ...task, submitted: false })}
            onConfirm={onConfirm}
            onSubmit={() => {
              if (!task || task.submitted) return;
              setTask({ ...task, submitted: true });
              void catalog.startAction(task.application);
            }}
          />
        </div>
        <div hidden={!supportOpen}>{supportPanel(supportOpen)}</div>
      </main>
    </div>
  );
}

/** Focusing the page must not scroll it: a long list would push the header out of view. */
function focusInPlace(element: HTMLElement | null) {
  element?.focus({ preventScroll: true });
}

function SessionWarning({ message }: { message: string }) {
  return (
    <p className="sign-out-warning" role="alert">
      <Icon name="warning" size={16} />
      {message}
    </p>
  );
}

function completedTaskIntent(
  task: CatalogTaskState | undefined,
  catalog: Catalog,
) {
  if (!task?.submitted) return;
  const action = catalog.actions.get(task.application.id);
  return action?.state === "succeeded" &&
    (catalog.phase === "ready" || catalog.phase === "empty") &&
    !catalog.apps.some((app) => app.id === task.application.id)
    ? action.intent
    : undefined;
}

function CatalogBody({
  catalog,
  locale,
  task,
  completedIntent,
  back,
  onConfirm,
  onReview,
  onSubmit,
}: {
  catalog: Catalog;
  locale: Locale;
  task: CatalogTaskState | undefined;
  completedIntent: ActionIntent | undefined;
  back: () => void;
  onConfirm: ConfirmationHandler;
  onReview: () => void;
  onSubmit: () => void;
}) {
  const copy = copyFor(locale);
  return (
    <>
      {!catalog.bootstrap?.writesEnabled && (
        <p className="catalog-notice" role="note">
          <Icon name="support" size={18} />
          {copy.readOnly}
        </p>
      )}
      {task && !completedIntent ? (
        <CatalogTask
          task={task}
          catalog={catalog}
          locale={locale}
          onBack={back}
          onReview={onReview}
          onSubmit={onSubmit}
        />
      ) : (
        <>
          {task && completedIntent && (
            <SuccessReceipt
              task={task}
              intent={completedIntent}
              locale={locale}
              onDismiss={() => {
                catalog.dismissResults();
                back();
              }}
            />
          )}
          <RequestResults
            // A search or a failed load can hide the card that gives the details.
            applications={catalog.phase === "ready" ? catalog.rows : []}
            // The receipt above already names the result of the open task.
            results={catalog.results.filter(
              ({ appId }) => !completedIntent || appId !== task?.application.id,
            )}
            locale={locale}
          />
          <CatalogResults
            catalog={catalog}
            locale={locale}
            onConfirm={onConfirm}
          />
          <p className="catalog-help">
            <Icon name="support" size={18} />
            {copy.softwareMissing} {copy.supportGuidance}
          </p>
        </>
      )}
    </>
  );
}

function useScopedTask(catalog: Catalog) {
  const currentScope = `${catalog.iconSession}:${catalog.bootstrap?.device.name}`;
  const [scope, setScope] = useState(currentScope);
  const [task, setTask] = useState<CatalogTaskState>();
  if (scope !== currentScope) {
    setScope(currentScope);
    setTask(undefined);
  } else if (task && task.originatingView !== catalog.view) {
    setTask(undefined);
  }
  return [task, setTask] as const;
}
