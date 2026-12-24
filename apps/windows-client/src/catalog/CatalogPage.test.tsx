import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { App } from "../app/App";
import { native } from "../native-bridge/native";
import { AppCard } from "./AppCards";
import { CatalogNavigation } from "./CatalogNavigation";
import { CatalogTask } from "./CatalogTask";
import { useCatalog } from "./useCatalog";
import {
  availableApp,
  catalogSnapshot,
  nativeBootstrap,
  resetNativeMockDefaults,
} from "../testing/nativeMock";

vi.mock("../native-bridge/native", async () => {
  const { createNativeMock } = await import("../testing/nativeMock");
  return { native: createNativeMock() };
});
beforeEach(() => {
  resetNativeMockDefaults(vi.mocked(native));
  vi.mocked(native.loadCatalog).mockResolvedValue(
    catalogSnapshot(
      [availableApp("editor", "Editor")],
      nativeBootstrap({ writesEnabled: true }),
    ),
  );
});

async function openReview() {
  fireEvent.click(await screen.findByRole("button", { name: "Install" }));
  expect(document.activeElement).toBe(
    screen.getByRole("heading", { name: "Review installation" }),
  );
}

it("requires a review before sending a request, and restores usable focus on cancel", async () => {
  render(<App />);
  await openReview();
  expect(native.act).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Install" }),
    ),
  );
});

it("invalidates an unsent review on task navigation", async () => {
  render(<App />);
  await openReview();
  fireEvent.click(screen.getByRole("button", { name: /Updates \(/ }));
  expect(
    screen.queryByRole("button", { name: "Request installation" }),
  ).toBeNull();
  expect(native.act).not.toHaveBeenCalled();
});

it("shows a dismissible receipt only after confirmed success removes the application from refreshed inventory", async () => {
  vi.mocked(native.act).mockResolvedValue({
    id: "action",
    appId: "editor",
    deviceId: "device",
    intent: "install",
    state: "succeeded",
    errorCode: null,
    errorMessage: null,
    createdAt: "2026-09-09",
    updatedAt: "2026-09-09",
  });
  render(<App />);
  await openReview();
  vi.mocked(native.loadCatalog).mockResolvedValue(
    catalogSnapshot(
      [],
      nativeBootstrap({ writesEnabled: true, availableCount: 0 }),
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Request installation" }));
  expect(
    await screen.findByText("Editor · Installation confirmed"),
  ).toBeTruthy();
  expect(native.act).toHaveBeenCalledTimes(1);
  await waitFor(() =>
    expect(document.activeElement?.textContent).toContain(
      "Editor · Installation confirmed",
    ),
  );
  expect(screen.queryByRole("heading", { name: "Editor" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.queryByText("Editor · Installation confirmed")).toBeNull();
});

it("never offers a new request for an unknown submission", async () => {
  vi.mocked(native.act).mockResolvedValue({
    id: "action",
    appId: "editor",
    deviceId: "device",
    intent: "install",
    state: "unknown",
    errorCode: null,
    errorMessage: null,
    createdAt: "2026-09-09",
    updatedAt: "2026-09-09",
  });
  render(<App />);
  await openReview();
  await act(async () =>
    fireEvent.click(
      screen.getByRole("button", { name: "Request installation" }),
    ),
  );
  expect(
    screen.queryByRole("button", { name: "Request installation" }),
  ).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  expect(screen.getByRole("button", { name: "Check status" })).toBeTruthy();
  expect(native.act).toHaveBeenCalledTimes(1);
});

it("invalidates the review when the session signs out", async () => {
  render(<App />);
  await openReview();
  fireEvent.click(screen.getByRole("button", { name: "Account" }));
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  await screen.findByLabelText("Relution username");
  expect(
    screen.queryByRole("button", { name: "Request installation" }),
  ).toBeNull();
  expect(native.act).not.toHaveBeenCalled();
});

it("keeps a rejected request in the task with an error and a return path", async () => {
  vi.mocked(native.act).mockRejectedValue({ code: "SERVER" });
  render(<App />);
  await openReview();
  fireEvent.click(screen.getByRole("button", { name: "Request installation" }));
  await screen.findByRole("alert");
  expect(
    screen.queryByRole("button", { name: "Request installation" }),
  ).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Back to overview/ }));
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Install" }),
    ),
  );
  expect(native.act).toHaveBeenCalledTimes(1);
});

it("shows verification as the task phase without a misleading Starting control", async () => {
  vi.mocked(native.act).mockResolvedValue({
    id: "action",
    appId: "editor",
    deviceId: "device",
    intent: "install",
    state: "verifying",
    errorCode: null,
    errorMessage: null,
    createdAt: "2026-09-09",
    updatedAt: "2026-09-09",
  });
  render(<App />);
  await openReview();
  fireEvent.click(screen.getByRole("button", { name: "Request installation" }));
  await screen.findByRole("heading", { name: "Verifying installation" });
  expect(screen.queryByRole("button", { name: "Starting…" })).toBeNull();
  expect(screen.getByText("Reviewed version")).toBeTruthy();
  expect(native.act).toHaveBeenCalledTimes(1);
});

it("keeps unknown-submission guidance on the card in its own tab", async () => {
  vi.mocked(native.loadCatalog).mockImplementation(async ({ view }) =>
    catalogSnapshot(
      view === "apps" ? [availableApp("editor", "Editor")] : [],
      nativeBootstrap({ writesEnabled: true }),
    ),
  );
  vi.mocked(native.act).mockResolvedValue({
    id: "unknown-action",
    appId: "editor",
    deviceId: "device",
    intent: "install",
    state: "unknown",
    errorCode: null,
    errorMessage: null,
    createdAt: "2026-09-09",
    updatedAt: "2026-09-09",
  });
  render(<App />);
  await openReview();
  fireEvent.click(screen.getByRole("button", { name: "Request installation" }));
  await screen.findByText("unknown-action");
  fireEvent.click(screen.getByRole("button", { name: /Updates \(/ }));
  expect(
    screen.queryByRole("heading", { name: "Installation status" }),
  ).toBeNull();
  expect(screen.queryByText("unknown-action")).toBeNull();
  expect(
    await screen.findByText(
      /^Editor · The final result is unknown\..* unknown-action$/,
    ),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Available \(/ }));
  expect(await screen.findByText("unknown-action")).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: "Request installation" }),
  ).toBeNull();
  expect(native.act).toHaveBeenCalledTimes(1);
});

it("closes the status page on a tab and shows the result above the list", async () => {
  vi.mocked(native.act).mockResolvedValue({
    id: "succeeded-action",
    appId: "editor",
    deviceId: "device",
    intent: "install",
    state: "succeeded",
    errorCode: null,
    errorMessage: null,
    createdAt: "2026-09-09",
    updatedAt: "2026-09-09",
  });
  render(<App />);
  await openReview();
  fireEvent.click(screen.getByRole("button", { name: "Request installation" }));
  await waitFor(() => expect(native.loadCatalog).toHaveBeenCalledTimes(2));
  expect(screen.queryByText("Editor · Installation confirmed")).toBeNull();
  vi.mocked(native.loadCatalog).mockResolvedValue(
    catalogSnapshot([], nativeBootstrap({ writesEnabled: true })),
  );
  fireEvent.click(screen.getByRole("button", { name: /Updates \(/ }));
  await waitFor(() => expect(native.loadCatalog).toHaveBeenCalledTimes(3));
  expect(
    screen.queryByRole("heading", { name: "Installation status" }),
  ).toBeNull();
  expect(screen.getByText("Editor · Installation confirmed")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
});

it("offers a new request when a succeeded local action no longer matches the application", () => {
  const props = {
    application: availableApp("editor", "Editor"),
    busy: false,
    locale: "en",
    onConfirm: vi.fn(),
    onResume: vi.fn(),
    writesEnabled: true,
    iconSession: 1,
    catalogRevision: "revision",
  } as const;
  const action = {
    id: "old-action",
    appId: "editor",
    deviceId: "device",
    intent: "install",
    state: "succeeded",
    errorCode: null,
    errorMessage: null,
    createdAt: "2026-08-21T00:00:00.000Z",
    updatedAt: "2026-08-21T00:00:00.000Z",
  } as const;
  render(<AppCard {...props} action={action} />);
  expect(screen.getByRole("button", { name: "Install" })).toBeTruthy();
});

it("labels the software navigation in the selected language", () => {
  render(
    <CatalogNavigation
      bootstrap={undefined}
      locale="de"
      view="apps"
      onSelect={vi.fn()}
    />,
  );
  expect(
    screen.getByRole("navigation", { name: "Softwarebereiche" }),
  ).toBeTruthy();
});

const writable = nativeBootstrap({ writesEnabled: true });
const editorAction = {
  id: "action",
  appId: "editor",
  deviceId: "device",
  intent: "install",
  state: "succeeded",
  errorCode: null,
  errorMessage: null,
  createdAt: "2026-09-09",
  updatedAt: "2026-09-09",
} as const;

it("accepts a new request for an application that a finished action installed before", async () => {
  vi.mocked(native.act).mockResolvedValue(editorAction);
  render(<App />);
  await openReview();
  fireEvent.click(screen.getByRole("button", { name: "Request installation" }));
  await waitFor(() => expect(native.loadCatalog).toHaveBeenCalledTimes(2));
  fireEvent.click(screen.getByRole("button", { name: /Back to overview/ }));
  await openReview();
  expect(
    screen.getByRole<HTMLButtonElement>("button", {
      name: "Request installation",
    }).disabled,
  ).toBe(false);
});

it("says that a reviewed application changed instead of only blocking the request", async () => {
  const { result } = renderHook(() => useCatalog("en"));
  await waitFor(() => expect(result.current.catalog.phase).toBe("ready"));
  const review = (releasedVersionId: string) => (
    <CatalogTask
      task={{
        application: availableApp("editor", "Editor", { releasedVersionId }),
        deviceName: "PC",
        submitted: false,
        originatingView: "apps",
        opener: document.body,
      }}
      catalog={result.current.catalog}
      locale="en"
      onBack={vi.fn()}
      onReview={vi.fn()}
      onSubmit={vi.fn()}
    />
  );
  const { rerender } = render(review("release"));
  const request = screen.getByRole<HTMLButtonElement>("button", {
    name: "Request installation",
  });
  expect(request.disabled).toBe(false);
  expect(screen.queryByRole("alert")).toBeNull();
  rerender(review("withdrawn"));
  expect(request.disabled).toBe(true);
  expect(screen.getByRole("alert").textContent).toContain(
    "This application changed",
  );
});

it("returns from a failed request to the review", async () => {
  vi.mocked(native.act).mockRejectedValue({ code: "OFFLINE" });
  render(<App />);
  await openReview();
  fireEvent.click(screen.getByRole("button", { name: "Request installation" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Connect to the internet",
  );
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(
    screen.getByRole("heading", { name: "Review installation" }),
  ).toBeTruthy();
  expect(native.act).toHaveBeenCalledTimes(1);
});

it("shows a running action by its status only", async () => {
  vi.mocked(native.action).mockResolvedValue({
    ...editorAction,
    state: "verifying",
  });
  vi.mocked(native.loadCatalog).mockResolvedValue(
    catalogSnapshot(
      [
        availableApp("editor", "Editor", {
          activeActionId: "action",
          activeActionState: "verifying",
        }),
      ],
      writable,
    ),
  );
  render(<App />);
  expect(await screen.findByText("Verifying installation")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Starting…" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Install" })).toBeNull();
});

it("keeps the list itself out of the live regions", async () => {
  render(<App />);
  const card = await screen.findByRole("article", { name: "Editor" });
  expect(card.parentElement?.hasAttribute("aria-live")).toBe(false);
});

it("opens with the header in view, however long the list is", async () => {
  const focus = vi.spyOn(HTMLElement.prototype, "focus");
  render(<App />);
  await screen.findByRole("button", { name: "Install" });
  const page = screen.getByRole("main");
  expect(document.activeElement).toBe(page);
  const calls = focus.mock.calls.filter(
    (_, index) => focus.mock.contexts[index] === page,
  );
  focus.mockRestore();
  expect(calls).toEqual([[{ preventScroll: true }]]);
});

it("returns to the top of the page when the view changes", async () => {
  render(<App />);
  await screen.findByRole("button", { name: "Install" });
  document.documentElement.scrollTop = 400;
  fireEvent.click(screen.getByRole("button", { name: /Updates \(/ }));
  await waitFor(() => expect(document.documentElement.scrollTop).toBe(0));
});
