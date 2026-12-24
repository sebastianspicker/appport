import { useLayoutEffect, useRef } from "react";
import { copyFor, type Locale } from "../i18n/copy";
import { Status } from "../ui/Status";
import { Icon } from "../ui/Icon";
import { AppIcon } from "./AppIcon";
import { ActionSummary } from "./ActionSummary";
import { ActionControl } from "./ActionControl";
import type { ActionState, AvailableApp } from "../native-bridge/types";
import { currentAction, isRetryable } from "./actionState";
import type { Catalog, ResumeAction, View } from "./model";

export type CatalogTaskState = {
  application: AvailableApp;
  deviceName: string;
  submitted: boolean;
  originatingView: View | undefined;
  opener: HTMLElement;
};

export function CatalogTask({
  task,
  catalog,
  locale,
  onBack,
  onReview,
  onSubmit,
}: {
  task: CatalogTaskState;
  catalog: Catalog;
  locale: Locale;
  onBack: () => void;
  onReview: () => void;
  onSubmit: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus();
  }, [task.submitted]);
  const copy = copyFor(locale);
  const application = task.application;
  const title = task.submitted
    ? submittedTitle(catalog, application, locale)
    : application.installedVersionId
      ? copy.reviewUpdate
      : copy.reviewInstall;
  return (
    <section className="catalog-task" aria-labelledby="task-title">
      <button className="task-back text-button" onClick={onBack}>
        <Icon name="back" size={18} />
        {copy.back}
      </button>
      <div className="task-body">
        <AppIcon
          appId={application.id}
          hasIcon={application.hasIcon}
          name={application.name}
          sessionKey={catalog.iconSession}
          catalogRevision={catalog.catalogRevision}
        />
        <div className="task-content">
          <h2 ref={heading} tabIndex={-1} id="task-title">
            {title}
          </h2>
          <p className="task-identity">{application.name}</p>
          <p>{application.description ?? copy.approvedForDevice}</p>
          <TaskFacts task={task} locale={locale} />
          <TaskRefreshState catalog={catalog} locale={locale} />
          {task.submitted ? (
            <TaskActionFeedback
              catalog={catalog}
              application={application}
              locale={locale}
              onResume={(appId) => {
                heading.current?.focus();
                catalog.resumeAction(appId);
              }}
              onReview={onReview}
            />
          ) : (
            <>
              <p>{copy.permission}</p>
              <p className="task-warning">
                <Icon name="warning" size={16} />
                {copy.confirmationWarning}
              </p>
              {isOutdated(catalog, application) && (
                <p className="inline-error" role="alert">
                  <Icon name="error" size={16} />
                  {copy.reviewOutdated}
                </p>
              )}
              <div className="task-actions">
                <button className="secondary" onClick={onBack}>
                  {copy.cancel}
                </button>
                <button
                  className="primary"
                  disabled={!canSubmitTask(catalog, application)}
                  onClick={onSubmit}
                >
                  {application.installedVersionId
                    ? copy.requestUpdate
                    : copy.requestInstall}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

/** What exactly is requested, and for which PC. */
function TaskFacts({
  task: { application, deviceName, submitted },
  locale,
}: {
  task: CatalogTaskState;
  locale: Locale;
}) {
  const copy = copyFor(locale);
  return (
    <dl className="facts task-facts">
      <div>
        <dt>{submitted ? copy.reviewedVersion : copy.targetVersion}</dt>
        <dd>{application.releasedVersionLabel ?? copy.available}</dd>
      </div>
      {application.installedVersionLabel && (
        <div>
          <dt>{copy.installedVersion}</dt>
          <dd>{application.installedVersionLabel}</dd>
        </div>
      )}
      <div>
        <dt>{copy.forDevice}</dt>
        <dd>
          <code>{deviceName}</code>
        </dd>
      </div>
      <div>
        <dt>{copy.source}</dt>
        <dd>{sourceLabel(application.source)}</dd>
      </div>
    </dl>
  );
}

function sourceLabel(source: AvailableApp["source"]) {
  return source === "windows_msi"
    ? "MSI"
    : source === "windows_exe"
      ? "EXE"
      : "Winget";
}

export function SuccessReceipt({
  task,
  locale,
  onDismiss,
  intent,
}: {
  intent: "install" | "update";
  task: CatalogTaskState;
  locale: Locale;
  onDismiss: () => void;
}) {
  const copy = copyFor(locale);
  const receipt = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    receipt.current?.focus();
  }, []);
  return (
    <div className="success-receipt" role="status" ref={receipt} tabIndex={-1}>
      <span className="receipt-check">
        <Icon name="check" size={24} />
      </span>
      <div>
        <strong>
          {task.application.name} ·{" "}
          {intent === "update" ? copy.updated : copy.installed}
        </strong>
        <p>{copy.receipt.replace("{device}", task.deviceName)}</p>
      </div>
      <button className="secondary" onClick={onDismiss}>
        {copy.close}
      </button>
    </div>
  );
}

function allowsNewRequest(state: ActionState | null | undefined) {
  return !state || isRetryable(state);
}

/** Release or assignment changed since the review was opened. */
function isOutdated(catalog: Catalog, application: AvailableApp) {
  const current = catalog.apps.find((app) => app.id === application.id);
  return (
    (catalog.phase === "ready" || catalog.phase === "empty") &&
    current?.releasedVersionId !== application.releasedVersionId
  );
}

function canSubmitTask(catalog: Catalog, application: AvailableApp) {
  const current = catalog.apps.find((app) => app.id === application.id);
  return (
    catalog.bootstrap?.writesEnabled === true &&
    catalog.phase === "ready" &&
    current?.releasedVersionId === application.releasedVersionId &&
    !catalog.busyApps.has(application.id) &&
    allowsNewRequest(
      currentAction(current, catalog.actions.get(application.id))?.state,
    ) &&
    allowsNewRequest(current.activeActionState)
  );
}

function TaskRefreshState({
  catalog,
  locale,
}: {
  catalog: Catalog;
  locale: Locale;
}) {
  if (
    catalog.phase === "ready" ||
    catalog.phase === "empty" ||
    catalog.phase === "loading"
  )
    return null;
  return (
    <Status problem={catalog.phase} locale={locale} retry={catalog.recover} />
  );
}

function submittedTitle(
  catalog: Catalog,
  application: AvailableApp,
  locale: Locale,
) {
  const copy = copyFor(locale);
  const action = catalog.actions.get(application.id);
  const isUpdate = action
    ? action.intent === "update"
    : application.installedVersionId !== null;
  if (action?.state === "verifying")
    return isUpdate ? copy.actionVerifyingUpdate : copy.actionVerifyingInstall;
  return isUpdate ? copy.taskUpdate : copy.task;
}

function TaskActionFeedback({
  catalog,
  application,
  locale,
  onResume,
  onReview,
}: {
  catalog: Catalog;
  application: AvailableApp;
  locale: Locale;
  onResume: ResumeAction;
  onReview: () => void;
}) {
  const action = catalog.actions.get(application.id);
  const polling = catalog.polling.get(application.id);
  const failure = catalog.actionFailures.get(application.id);
  if (failure)
    return (
      <div className="task-status">
        <p role="alert" className="inline-error">
          {failure}
        </p>
        <button className="action-button secondary" onClick={onReview}>
          {copyFor(locale).retryAction}
        </button>
      </div>
    );
  return (
    <div className="task-status">
      {action && (
        <ActionSummary
          application={application}
          action={action}
          locale={locale}
          note={catalog.checkNotes.get(application.id)}
          polling={polling}
          state={action.state}
        />
      )}
      {(!action || polling === "paused" || action.state === "unknown") && (
        <ActionControl
          application={application}
          busy={catalog.busyApps.has(application.id)}
          locale={locale}
          state={action?.state}
          onConfirm={() => {}}
          polling={polling}
          onResume={onResume}
          writesEnabled={false}
        />
      )}
    </div>
  );
}
