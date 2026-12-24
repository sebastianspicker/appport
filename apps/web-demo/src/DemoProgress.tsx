import { Icon } from "./Icon";
import type { copyForBrowser } from "./copy";
import type { ActionState, DemoApplication } from "./data";

export type RunningState = Exclude<
  ActionState,
  "available" | "failed" | "unknown"
>;

export function isRunning(state: ActionState): state is RunningState {
  return state === "queued" || state === "verifying" || state === "succeeded";
}

/** The same four-stage request track as the Windows client, simulated. */
export function DemoProgress({
  application,
  copy,
  state,
}: {
  application: DemoApplication;
  copy: ReturnType<typeof copyForBrowser>;
  state: RunningState;
}) {
  const working = state !== "succeeded";
  const text =
    state === "queued"
      ? copy.queued
      : state === "verifying"
        ? application.view === "updates"
          ? copy.verifyingUpdate
          : copy.verifying
        : copy.succeeded;
  const reached = state === "queued" ? 0 : state === "verifying" ? 2 : 4;
  const steps = [
    copy.trackRequested,
    copy.trackSent,
    copy.trackVerifying,
    copy.trackConfirmed,
  ];
  return (
    <div className="status-line">
      <span className={`status-pill ${working ? "working" : "success"}`}>
        <Icon name={working ? "updates" : "check"} size={14} />
        <span>{text}</span>
      </span>
      <span
        className="request-track"
        {...(working && {
          "aria-label": `${application.name}: ${text}`,
          "aria-valuetext": steps[reached],
          role: "progressbar",
        })}
      >
        {steps.map((step, index) => (
          <i
            key={step}
            className={
              index < reached ? "done" : index === reached ? "current" : ""
            }
          >
            <span className="track-label">{step}</span>
          </i>
        ))}
      </span>
    </div>
  );
}
