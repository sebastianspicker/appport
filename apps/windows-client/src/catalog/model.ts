import type { Dispatch, SetStateAction } from "react";
import type {
  AppAction,
  AppSource,
  AvailableApp,
  ClientProblem,
  NativeBootstrap,
} from "../native-bridge/types";

export type View = "apps" | "updates";
export type SourceFilter = "all" | AppSource;
export type PollingState = "polling" | "paused";
export type CatalogPhase = "ready" | ClientProblem;
export type ResumeAction = (appId: string) => void;
/** How a request ended. A refused one never became an action. */
export type RequestOutcome = { appId: string } & (
  { action: AppAction } | { refusal: string }
);
export type RequestResult = RequestOutcome & { name: string };

/** The catalog read model and commands rendered by the catalog feature. */
export type Catalog = {
  actionFailures: ReadonlyMap<string, string>;
  actions: ReadonlyMap<string, AppAction>;
  apps: AvailableApp[];
  bootstrap: NativeBootstrap | undefined;
  busyApps: ReadonlySet<string>;
  /** What the last status check found when it could not settle an action. */
  checkNotes: ReadonlyMap<string, string>;
  /** How requests ended since the last dismissal. */
  results: readonly RequestResult[];
  dismissResults: () => void;
  catalogRevision: string;
  iconSession: number;
  load: (
    activeView?: View,
    showLoading?: boolean,
    forceRefresh?: boolean,
  ) => Promise<void>;
  phase: CatalogPhase;
  polling: ReadonlyMap<string, PollingState>;
  query: string;
  /** The next step for the current problem: sign in again, or load again. */
  recover: () => void;
  resumeAction: ResumeAction;
  rows: AvailableApp[];
  selectView: (view: View) => void;
  setQuery: Dispatch<SetStateAction<string>>;
  setSourceFilter: Dispatch<SetStateAction<SourceFilter>>;
  /** Whether a session exists; `undefined` until the first load answers. */
  signedIn: boolean | undefined;
  sourceFilter: SourceFilter;
  startAction: (application: AvailableApp) => Promise<void>;
  view: View | undefined;
};
