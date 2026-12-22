import { act, renderHook } from "@testing-library/react";
import { vi } from "vitest";
import type { Catalog } from "../catalog/model";
import { useCatalog } from "../catalog/useCatalog";
import { native } from "../native-bridge/native";
import type { AppAction, AvailableApp } from "../native-bridge/types";
import { availableApp, catalogSnapshot } from "./nativeMock";

export function restartedApplication() {
  return availableApp("firefox", "firefox", {
    activeActionId: "restart-42",
    activeActionState: "queued",
    installState: "available",
  });
}

export function appAction(
  state: AppAction["state"],
  overrides: Partial<AppAction> = {},
): AppAction {
  return {
    id: "action-42",
    appId: "firefox",
    deviceId: "device",
    intent: "install",
    state,
    errorCode: null,
    errorMessage: null,
    createdAt: "2026-08-21T00:00:00.000Z",
    updatedAt: "2026-08-21T00:00:00.000Z",
    ...overrides,
  };
}

export const catalogLoads = () =>
  vi.mocked(native.loadCatalog).mock.calls.length;

/** Lets mocked native results and the React updates they trigger complete. */
export async function settle() {
  for (let turn = 0; turn < 5; turn += 1)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
}

/** The calling test file must mock `native-bridge/native`. */
export async function renderCatalog(...apps: AvailableApp[]) {
  // Each native snapshot is a fresh array, as it is across the IPC boundary.
  vi.mocked(native.loadCatalog).mockImplementation(async () =>
    catalogSnapshot(apps.map((application) => ({ ...application }))),
  );
  const rendered = renderHook(() => useCatalog("en"));
  await settle();
  return rendered;
}

export async function refreshCatalog(catalog: Catalog) {
  await act(async () => {
    await catalog.load();
  });
  await settle();
}
