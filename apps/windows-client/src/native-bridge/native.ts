import { invoke } from "@tauri-apps/api/core";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import type {
  AppAction,
  CatalogSnapshot,
  ConnectRequest,
  ConnectOutcome,
  SignOutOutcome,
  SupportBundleResult,
  SupportDetails,
} from "./types";

export const writeClipboardText = (text: string): Promise<void> =>
  writeText(text);

export const native = {
  initialView: () => invoke<"apps" | "updates">("initial_view"),
  connect: (request: ConnectRequest) =>
    invoke<ConnectOutcome>("connect", { request }),
  loadCatalog: (request: { view: "apps" | "updates"; forceRefresh: boolean }) =>
    invoke<CatalogSnapshot>("load_catalog", { request }),
  act: (appId: string) => invoke<AppAction>("request_action", { appId }),
  action: (actionId: string) => invoke<AppAction>("get_action", { actionId }),
  icon: (appId: string) => invoke<string | null>("load_app_icon", { appId }),
  signOut: () => invoke<SignOutOutcome>("sign_out"),
  supportDetails: () => invoke<SupportDetails>("support_details"),
  generateSupportBundle: (confirmedSupportIdentifiers: true) =>
    invoke<SupportBundleResult>("generate_support_bundle", {
      confirmedSupportIdentifiers,
    }),
  openSupportFolder: (): Promise<void> => invoke("open_support_folder"),
  openRelutionPortal: (): Promise<void> => invoke("open_relution_portal"),
};
