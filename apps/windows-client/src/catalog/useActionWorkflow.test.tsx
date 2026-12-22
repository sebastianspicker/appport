import { act, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyFor } from "../i18n/copy";
import { native } from "../native-bridge/native";
import type { AppAction } from "../native-bridge/types";
import {
  appAction,
  catalogLoads,
  refreshCatalog,
  renderCatalog,
  restartedApplication,
  settle,
} from "../testing/catalogHarness";
import {
  availableApp,
  catalogSnapshot,
  deferred,
  resetNativeMockDefaults,
} from "../testing/nativeMock";
import { useCatalog } from "./useCatalog";

vi.mock("../native-bridge/native", async () => {
  const { createNativeMock } = await import("../testing/nativeMock");
  return { native: createNativeMock() };
});

beforeEach(() => {
  resetNativeMockDefaults(vi.mocked(native));
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const pollOnce = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(2_000);
  });
const unknownApplication = () =>
  availableApp("firefox", "firefox", {
    activeActionId: "action-42",
    activeActionState: "unknown",
  });

describe("starting an action", () => {
  it.each([
    ["OFFLINE", copyFor("en").offline[1]],
    ["AUTHORIZATION_DENIED", copyFor("en").authorizationDenied[1]],
    ["DEVICE_MATCH_FAILED", copyFor("en").deviceFailed[1]],
    ["SERVER", copyFor("en").server[1]],
    ["UNKNOWN", copyFor("en").actionStartFailed[1]],
  ])("explains a %s failure and the next step", async (code, nextStep) => {
    vi.mocked(native.act).mockRejectedValue({ code, message: "detail" });
    const { result } = await renderCatalog(availableApp());
    await act(async () => {
      await result.current.catalog.startAction(availableApp());
    });
    expect(result.current.catalog.actionFailures.get("firefox")).toBe(
      `${copyFor("en").actionStartFailed[0]}. ${nextStep}`,
    );
  });

  it("shows the expired session when a request is refused for it", async () => {
    const expired = { code: "SESSION_EXPIRED", message: "session-expired" };
    vi.mocked(native.act).mockRejectedValue(expired);
    const { result } = await renderCatalog(availableApp());
    vi.mocked(native.loadCatalog).mockRejectedValue(expired);
    await act(async () => {
      await result.current.catalog.startAction(availableApp());
    });
    await settle();
    expect(result.current.catalog.phase).toBe("session-expired");
  });

  it("keeps the result of a request while the catalog reloads", async () => {
    const accepted = deferred<AppAction>();
    vi.mocked(native.act).mockReturnValue(accepted.promise);
    const { result } = await renderCatalog(availableApp());
    let started!: Promise<void>;
    act(() => {
      started = result.current.catalog.startAction(availableApp());
    });
    // Native reserves the action before it answers, so the snapshot already lists it.
    vi.mocked(native.loadCatalog).mockResolvedValue(
      catalogSnapshot([
        availableApp("firefox", "firefox", {
          activeActionId: "action-42",
          activeActionState: "queued",
        }),
      ]),
    );
    await refreshCatalog(result.current.catalog);
    expect(native.action).not.toHaveBeenCalled();
    await act(async () => {
      accepted.resolve(appAction("queued"));
      await started;
    });
    expect(result.current.catalog.actions.get("firefox")?.id).toBe("action-42");
    expect(result.current.catalog.polling.get("firefox")).toBe("polling");
  });

  it("drops the earlier failure while a new request is pending", async () => {
    vi.mocked(native.act).mockResolvedValueOnce(appAction("failed"));
    const { result } = await renderCatalog(availableApp());
    await act(async () => {
      await result.current.catalog.startAction(availableApp());
    });
    expect(result.current.catalog.actions.get("firefox")?.state).toBe("failed");
    vi.mocked(native.act).mockRejectedValueOnce({ code: "OFFLINE" });
    await act(async () => {
      await result.current.catalog.startAction(availableApp());
    });
    expect(result.current.catalog.actions.has("firefox")).toBe(false);
    expect(result.current.catalog.actionFailures.has("firefox")).toBe(true);
    expect(result.current.catalog.results).toHaveLength(1);
    vi.mocked(native.act).mockReturnValue(deferred<AppAction>().promise);
    act(() => {
      void result.current.catalog.startAction(availableApp());
    });
    expect(result.current.catalog.actionFailures.has("firefox")).toBe(false);
    expect(result.current.catalog.results).toEqual([]);
    expect(result.current.catalog.busyApps.has("firefox")).toBe(true);
  });
});

describe("following an action", () => {
  it("confirms a result by name without replacing the list by a loading screen", async () => {
    vi.mocked(native.act).mockResolvedValue(appAction("queued"));
    vi.mocked(native.action).mockResolvedValue(appAction("succeeded"));
    const { result } = await renderCatalog(availableApp("firefox", "Firefox"));
    await act(async () => {
      await result.current.catalog.startAction(availableApp());
    });
    const reload = deferred<ReturnType<typeof catalogSnapshot>>();
    vi.mocked(native.loadCatalog).mockReturnValue(reload.promise);
    await pollOnce();
    expect(result.current.catalog.phase).toBe("ready");
    expect(result.current.catalog.rows).toHaveLength(1);
    expect(result.current.catalog.results).toEqual([
      { appId: "firefox", action: appAction("succeeded"), name: "Firefox" },
    ]);
    await act(async () => {
      reload.resolve(catalogSnapshot());
    });
    expect(result.current.catalog.phase).toBe("empty");
  });

  it("pauses after 150 reads without a final state and sends no further one", async () => {
    vi.mocked(native.act).mockResolvedValue(appAction("queued"));
    vi.mocked(native.action).mockResolvedValue(appAction("queued"));
    const { result } = await renderCatalog(availableApp());
    await act(async () => {
      await result.current.catalog.startAction(availableApp());
    });
    for (let read = 0; read < 152; read += 1) await pollOnce();
    expect(native.action).toHaveBeenCalledTimes(150);
    expect(result.current.catalog.polling.get("firefox")).toBe("paused");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("offers to resume when the first read of a restarted action fails", async () => {
    vi.mocked(native.action).mockRejectedValueOnce({ code: "OFFLINE" });
    const { result } = await renderCatalog(restartedApplication());
    expect(result.current.catalog.polling.get("firefox")).toBe("paused");
    expect(result.current.catalog.checkNotes.get("firefox")).toContain(
      copyFor("en").offline[0],
    );
    vi.mocked(native.action).mockResolvedValue(
      appAction("queued", { id: "restart-42" }),
    );
    act(() => {
      result.current.catalog.resumeAction("firefox");
    });
    await settle();
    expect(result.current.catalog.polling.get("firefox")).toBe("polling");
    expect(result.current.catalog.checkNotes.has("firefox")).toBe(false);
  });

  it("forgets a failed read once the application has no active action", async () => {
    vi.mocked(native.action).mockRejectedValue({ code: "OFFLINE" });
    const { result } = await renderCatalog(restartedApplication());
    vi.mocked(native.loadCatalog).mockResolvedValue(
      catalogSnapshot([availableApp()]),
    );
    await refreshCatalog(result.current.catalog);
    expect(result.current.catalog.polling.has("firefox")).toBe(false);
    expect(result.current.catalog.checkNotes.has("firefox")).toBe(false);
  });

  it("says what a status check of an unknown action found", async () => {
    vi.mocked(native.action).mockResolvedValue(appAction("unknown"));
    const { result } = await renderCatalog(unknownApplication());
    act(() => {
      result.current.catalog.resumeAction("firefox");
    });
    await pollOnce();
    expect(result.current.catalog.checkNotes.get("firefox")).toContain(
      "still unknown",
    );
    vi.mocked(native.action).mockRejectedValue({ code: "SESSION_EXPIRED" });
    act(() => {
      result.current.catalog.resumeAction("firefox");
    });
    expect(result.current.catalog.checkNotes.has("firefox")).toBe(false);
    await pollOnce();
    expect(result.current.catalog.checkNotes.get("firefox")).toContain(
      copyFor("en").sessionExpired[0],
    );
  });

  it("shows the expired session when a status check is refused for it", async () => {
    const expired = { code: "SESSION_EXPIRED", message: "session-expired" };
    vi.mocked(native.act).mockResolvedValue(appAction("queued"));
    vi.mocked(native.action).mockRejectedValue(expired);
    const { result } = await renderCatalog(availableApp());
    await act(async () => {
      await result.current.catalog.startAction(availableApp());
    });
    vi.mocked(native.loadCatalog).mockRejectedValue(expired);
    await pollOnce();
    await settle();
    expect(result.current.catalog.phase).toBe("session-expired");
  });

  it("stops polling when the window goes away", async () => {
    vi.mocked(native.act).mockResolvedValue(appAction("queued"));
    const { result, unmount } = await renderCatalog(availableApp());
    await act(async () => {
      await result.current.catalog.startAction(availableApp());
    });
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(native.action).not.toHaveBeenCalled();
  });

  it("loads and follows a restarted action in strict mode", async () => {
    vi.mocked(native.action).mockResolvedValue(
      appAction("queued", { id: "restart-42" }),
    );
    vi.mocked(native.loadCatalog).mockImplementation(async () =>
      catalogSnapshot([restartedApplication()]),
    );
    const { result } = renderHook(() => useCatalog("en"), {
      wrapper: StrictMode,
    });
    await settle();
    expect(result.current.catalog.phase).toBe("ready");
    expect(result.current.catalog.polling.get("firefox")).toBe("polling");
    const reads = vi.mocked(native.action).mock.calls.length;
    const loads = catalogLoads();
    await pollOnce();
    expect(vi.mocked(native.action).mock.calls.length).toBe(reads + 1);
    expect(catalogLoads()).toBe(loads);
  });
});
