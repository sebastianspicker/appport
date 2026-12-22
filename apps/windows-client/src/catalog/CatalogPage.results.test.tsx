import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../app/App";
import { copyFor } from "../i18n/copy";
import { native } from "../native-bridge/native";
import { appAction, settle } from "../testing/catalogHarness";
import {
  availableApp,
  catalogSnapshot,
  deferred,
  nativeBootstrap,
  resetNativeMockDefaults,
} from "../testing/nativeMock";
import type { AppAction, AvailableApp } from "../native-bridge/types";

vi.mock("../native-bridge/native", async () => {
  const { createNativeMock } = await import("../testing/nativeMock");
  return { native: createNativeMock() };
});

const writable = nativeBootstrap({ writesEnabled: true });
const firefox = (overrides: Partial<AvailableApp> = {}) =>
  availableApp("firefox", "Firefox", overrides);
const running = firefox({
  activeActionId: "action-42",
  activeActionState: "queued",
});
const loadsAs = (...apps: AvailableApp[]) =>
  vi
    .mocked(native.loadCatalog)
    .mockResolvedValue(catalogSnapshot(apps, writable));
const click = (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
const poll = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(2_000);
  });
const viewButtons = () => screen.queryAllByRole("button", { name: "View" });
const viewButton = () => screen.getByRole("button", { name: "View" });

async function renderApp() {
  render(<App />);
  await settle();
}

beforeEach(() => {
  resetNativeMockDefaults(vi.mocked(native));
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("allows a new request after an action from an earlier start failed", async () => {
  loadsAs(running);
  vi.mocked(native.action)
    .mockResolvedValueOnce(appAction("queued"))
    .mockResolvedValue(appAction("failed"));
  await renderApp();
  loadsAs(firefox());
  await poll();
  await settle();
  await click("Retry");
  expect(
    screen.getByRole<HTMLButtonElement>("button", {
      name: "Request installation",
    }).disabled,
  ).toBe(false);
});

it("offers a retry when a request fails that a refresh had already listed", async () => {
  const request = deferred<AppAction>();
  loadsAs(firefox());
  vi.mocked(native.act).mockReturnValue(request.promise);
  await renderApp();
  await click("View");
  await click("Review installation");
  await click("Request installation");
  loadsAs(running);
  await click("Refresh");
  loadsAs(firefox());
  await act(async () => {
    request.reject({ code: "AUTHORIZATION_DENIED" });
  });
  await settle();
  await click(/Back to overview/);
  await click("View");
  expect(
    screen.getByRole("button", { name: "Review installation" }),
  ).toBeTruthy();
});

it("shows on its card that a request failed after its status page was closed", async () => {
  const request = deferred<AppAction>();
  vi.mocked(native.loadCatalog).mockImplementation(async ({ view }) =>
    catalogSnapshot(view === "apps" ? [firefox()] : [], writable),
  );
  vi.mocked(native.act).mockReturnValue(request.promise);
  await renderApp();
  await click("View");
  await click("Review installation");
  await click("Request installation");
  await click(/Updates/);
  await act(async () => {
    request.reject({ code: "AUTHORIZATION_DENIED" });
  });
  await settle();
  expect(screen.queryByRole("alert")).toBeNull();
  const line = /^Firefox · Action could not be started/;
  expect(screen.getByText(line).textContent).toContain(
    copyFor("en").authorizationDenied[1],
  );
  await click(/Available/);
  expect(screen.queryByText(line)).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain(
    copyFor("en").authorizationDenied[1],
  );
  expect(native.act).toHaveBeenCalledTimes(1);
});

it("says why a request failed when its application has left the catalog", async () => {
  loadsAs(running);
  vi.mocked(native.action)
    .mockResolvedValueOnce(appAction("queued"))
    .mockResolvedValue(
      appAction("failed", { errorCode: "SUBMISSION_REJECTED" }),
    );
  await renderApp();
  loadsAs();
  await poll();
  await settle();
  expect(viewButtons()).toHaveLength(0);
  expect(
    screen.getByText("Firefox · Failed. Relution rejected the request."),
  ).toBeTruthy();
  await click("Refresh");
  expect(screen.queryByText(/^Firefox · Failed/)).toBeNull();
});

it("keeps the line short while the card gives the details", async () => {
  loadsAs(running);
  vi.mocked(native.action)
    .mockResolvedValueOnce(appAction("queued"))
    .mockResolvedValue(appAction("failed"));
  await renderApp();
  loadsAs(firefox());
  await poll();
  await settle();
  expect(screen.getByText("Firefox · Failed")).toBeTruthy();
  expect(screen.getByRole("alert").textContent).toBe(
    copyFor("en").requestFailed,
  );
});

it("gives the reason in the line while a search hides the card", async () => {
  loadsAs(running);
  vi.mocked(native.action)
    .mockResolvedValueOnce(appAction("queued"))
    .mockResolvedValue(appAction("failed"));
  await renderApp();
  fireEvent.change(screen.getByLabelText("Search approved software"), {
    target: { value: "Chrome" },
  });
  loadsAs(firefox());
  await poll();
  await settle();
  expect(
    screen.getByText(`Firefox · Failed. ${copyFor("en").requestFailed}`),
  ).toBeTruthy();
});

it("gives the reason in the line when the list cannot be loaded again", async () => {
  loadsAs(running);
  vi.mocked(native.action)
    .mockResolvedValueOnce(appAction("queued"))
    .mockResolvedValue(appAction("failed"));
  await renderApp();
  vi.mocked(native.loadCatalog).mockRejectedValue({ code: "OFFLINE" });
  await poll();
  await settle();
  expect(
    screen.getByText(`Firefox · Failed. ${copyFor("en").requestFailed}`),
  ).toBeTruthy();
});

it("names a result that became unknown while Appport was closed", async () => {
  loadsAs({ ...running, activeActionState: "verifying" });
  vi.mocked(native.action).mockResolvedValue(appAction("unknown"));
  await renderApp();
  expect(screen.getByText("Firefox · Result unknown")).toBeTruthy();
});

it("adds no line for a result that is still unknown after a check", async () => {
  loadsAs({ ...running, activeActionState: "unknown" });
  vi.mocked(native.action).mockResolvedValue(appAction("unknown"));
  await renderApp();
  expect(screen.queryByText(/^Firefox · /)).toBeNull();
  await click("Check status");
  await poll();
  expect(screen.getByText(/the result is still unknown/)).toBeTruthy();
  expect(screen.queryByText(/^Firefox · /)).toBeNull();
});

it("keeps a result that arrived while support was open", async () => {
  loadsAs(running);
  vi.mocked(native.action)
    .mockResolvedValueOnce(appAction("queued"))
    .mockResolvedValue(appAction("succeeded"));
  await renderApp();
  await click("Support");
  loadsAs();
  await poll();
  await settle();
  await click(/Available/);
  expect(screen.getByText(/Firefox · Installation confirmed/)).toBeTruthy();
  await click(/Available/);
  expect(screen.queryByText(/Firefox · Installation confirmed/)).toBeNull();
});

it("keeps every result that arrived while a review was open", async () => {
  const others = ["editor", "viewer"].map((id) =>
    availableApp(id, id, {
      activeActionId: `action-${id}`,
      activeActionState: "queued",
    }),
  );
  loadsAs(firefox(), ...others);
  const answers = (state: AppAction["state"]) =>
    vi
      .mocked(native.action)
      .mockImplementation(async (id) =>
        appAction(state, { id, appId: id.replace("action-", "") }),
      );
  answers("queued");
  vi.mocked(native.act).mockResolvedValue(appAction("unknown"));
  await renderApp();
  await act(async () => {
    fireEvent.click(screen.getAllByRole("button", { name: "View" })[0]);
  });
  await click("Review installation");
  answers("succeeded");
  loadsAs(firefox());
  await poll();
  await settle();
  await click("Request installation");
  await click(/Back to overview/);
  for (const { id } of others)
    expect(screen.getByText(`${id} · Installation confirmed`)).toBeTruthy();
});

it("gives focus to the page when a status check removes the card", async () => {
  loadsAs({ ...running, activeActionState: "unknown" });
  vi.mocked(native.action).mockResolvedValue(appAction("unknown"));
  await renderApp();
  await click("Check status");
  expect(document.activeElement).toBe(viewButton());
  vi.mocked(native.action).mockResolvedValue(appAction("succeeded"));
  loadsAs();
  await poll();
  await settle();
  expect(screen.queryByRole("button", { name: "View" })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("main"));
});

it("opens a folded card again when its action ends without success", async () => {
  loadsAs(running);
  vi.mocked(native.action)
    .mockResolvedValueOnce(appAction("queued"))
    .mockResolvedValueOnce(appAction("sent"))
    .mockResolvedValue(appAction("unknown"));
  await renderApp();
  await click("View");
  await poll();
  expect(viewButton().getAttribute("aria-expanded")).toBe("false");
  await poll();
  expect(viewButton().getAttribute("aria-expanded")).toBe("true");
});

it("moves focus from a status check to the card, which stays", async () => {
  loadsAs(running);
  vi.mocked(native.action).mockResolvedValue(appAction("unknown"));
  await renderApp();
  screen.getByRole("button", { name: "Check status" }).focus();
  await click("Check status");
  expect(document.activeElement).toBe(viewButton());
});
