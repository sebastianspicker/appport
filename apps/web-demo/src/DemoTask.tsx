import { useLayoutEffect, useRef } from "react";
import { DemoProgress, isRunning } from "./DemoProgress";
import { Icon } from "./Icon";
import type { copyForBrowser } from "./copy";
import type { ActionState, DemoApplication, Source } from "./data";

type Copy = ReturnType<typeof copyForBrowser>;

/** Reviews one simulated request, then shows how it goes on. */
export function DemoTask({
  application,
  copy,
  state,
  onBack,
  onRequest,
}: {
  application: DemoApplication;
  copy: Copy;
  /** Undefined until the request was sent. */
  state: ActionState | undefined;
  onBack: () => void;
  onRequest: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const submitted = state !== undefined;
  useLayoutEffect(() => {
    heading.current?.focus();
  }, [submitted]);
  const isUpdate = application.view === "updates";
  return (
    <section className="catalog-task" aria-labelledby="task-title">
      <button className="task-back text-button" onClick={onBack}>
        <Icon name="back" size={18} />
        {copy.back}
      </button>
      <div className="task-body">
        <span className="app-icon placeholder" aria-hidden="true">
          {application.name.slice(0, 1)}
        </span>
        <div className="task-content">
          <h2 id="task-title" ref={heading} tabIndex={-1}>
            {taskTitle(copy, isUpdate, submitted)}
          </h2>
          <p className="task-identity">{application.name}</p>
          <p>{application.description[copy.locale]}</p>
          <TaskFacts application={application} copy={copy} />
          {state && isRunning(state) ? (
            <div role="status">
              <DemoProgress
                application={application}
                copy={copy}
                state={state}
              />
            </div>
          ) : (
            <>
              <p className="task-note">{copy.confirmText}</p>
              <div className="task-actions">
                <button className="secondary" onClick={onBack}>
                  {copy.cancel}
                </button>
                <button className="primary" onClick={onRequest}>
                  {isUpdate ? copy.requestUpdate : copy.requestInstall}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function taskTitle(copy: Copy, isUpdate: boolean, submitted: boolean) {
  if (submitted) return isUpdate ? copy.statusUpdate : copy.statusInstall;
  return isUpdate ? copy.reviewUpdate : copy.reviewInstall;
}

function TaskFacts({
  application,
  copy,
}: {
  application: DemoApplication;
  copy: Copy;
}) {
  return (
    <dl className="facts task-facts">
      <div>
        <dt>{copy.targetVersion}</dt>
        <dd>{application.targetVersion}</dd>
      </div>
      {application.currentVersion && (
        <div>
          <dt>{copy.installedVersion}</dt>
          <dd>{application.currentVersion}</dd>
        </div>
      )}
      <div>
        <dt>{copy.forDevice}</dt>
        <dd>
          <code>DEMO-PC-047</code>
        </dd>
      </div>
      <div>
        <dt>{copy.source}</dt>
        <dd>{sourceLabel(application.source)}</dd>
      </div>
    </dl>
  );
}

/** Shown once the simulated inventory confirmed the request. */
export function DemoReceipt({
  application,
  copy,
  onClose,
}: {
  application: DemoApplication;
  copy: Copy;
  onClose: () => void;
}) {
  const receipt = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    receipt.current?.focus();
  }, []);
  return (
    <div className="success-receipt" ref={receipt} role="status" tabIndex={-1}>
      <span className="receipt-check">
        <Icon name="check" size={24} />
      </span>
      <div>
        <strong>
          {application.name} ·{" "}
          {application.view === "updates" ? copy.updated : copy.installed}
        </strong>
        <p>{copy.receipt}</p>
      </div>
      <button className="secondary" onClick={onClose}>
        {copy.close}
      </button>
    </div>
  );
}

function sourceLabel(source: Source) {
  return source === "windows_msi"
    ? "MSI"
    : source === "windows_exe"
      ? "EXE"
      : "Winget";
}
