import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { native } from "../native-bridge/native";
import {
  availableApp,
  catalogSnapshot,
  deferred,
  resetNativeMockDefaults,
  signOutOutcome,
} from "../testing/nativeMock";
import { App } from "./App";

vi.mock("../native-bridge/native", async () => {
  const { createNativeMock } = await import("../testing/nativeMock");
  return { native: createNativeMock() };
});

beforeEach(() => resetNativeMockDefaults(vi.mocked(native)));

describe("App sign out", () => {
  it("directs users to revoke a locally removed token", async () => {
    vi.mocked(native.signOut).mockResolvedValue(
      signOutOutcome({ tokenRevocationRequired: true }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Account" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByText(/Signed out locally/)).toBeTruthy();
    expect(screen.queryByText(/cleanup did not complete/)).toBeNull();
    expect(screen.getByLabelText("Relution username")).toBeTruthy();
  });

  it("reopens the account dialog after the browser closed it", async () => {
    vi.mocked(native.signOut).mockResolvedValue(
      signOutOutcome({ credentialRemoved: false }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Account" }));
    const dialog = screen.getByRole<HTMLDialogElement>("dialog");
    dialog.close();
    fireEvent(dialog, new Event("close"));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Account" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("does not claim sign-out when native cleanup fails", async () => {
    const retry = deferred<ReturnType<typeof signOutOutcome>>();
    vi.mocked(native.signOut)
      .mockRejectedValueOnce(new Error("IPC unavailable"))
      .mockReturnValueOnce(retry.promise);
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Account" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(
      (await screen.findAllByText(/Sign-out could not run/))[0],
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(screen.queryByText(/Sign-out could not run/)).toBeNull();
    expect(
      screen.getByText("Finishing any submitted work before signing out."),
    ).toBeTruthy();
    await act(async () => {
      retry.resolve(signOutOutcome());
    });
  });

  it("keeps revocation guidance after a credential-deletion retry", async () => {
    vi.mocked(native.signOut)
      .mockResolvedValueOnce(signOutOutcome({ credentialRemoved: false }))
      .mockResolvedValueOnce(signOutOutcome({ tokenRevocationRequired: true }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Account" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(
      (await screen.findAllByText(/Sign-out is incomplete/))[0],
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByText(/Signed out locally/)).toBeTruthy();
  });
});

const signInForm = () => screen.queryByLabelText("Relution username");

describe("App without a catalog", () => {
  it("shows progress instead of a sign-in form until the first load answers", async () => {
    const first = deferred<ReturnType<typeof catalogSnapshot>>();
    vi.mocked(native.loadCatalog).mockReturnValue(first.promise);
    render(<App />);
    expect(
      await screen.findByRole("progressbar", { name: "Loading this device" }),
    ).toBeTruthy();
    expect(signInForm()).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
  });

  it("offers retry, support and sign-out when the stored session cannot load", async () => {
    vi.mocked(native.loadCatalog)
      .mockRejectedValueOnce({ code: "OFFLINE", message: "offline" })
      .mockResolvedValue(catalogSnapshot([availableApp("editor", "Editor")]));
    render(<App />);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "You are offline",
    );
    expect(signInForm()).toBeNull();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Support" }));
    expect(
      screen.getByRole("button", { name: "Generate support bundle" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(document.activeElement).toBe(screen.getByRole("main"));
    expect(await screen.findByRole("heading", { name: "Editor" })).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("main")),
    );
  });

  it("can remove the stored session without a catalog", async () => {
    vi.mocked(native.loadCatalog).mockRejectedValue({
      code: "DEVICE_MATCH_FAILED",
      message: "device_match_failed",
    });
    render(<App />);
    expect(await screen.findByRole("button", { name: "Refresh" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByLabelText("Relution username")).toBeTruthy();
    expect(native.signOut).toHaveBeenCalledOnce();
  });

  it("leads from an expired session to the sign-in form", async () => {
    render(<App />);
    const refresh = await screen.findByRole("button", { name: "Refresh" });
    vi.mocked(native.loadCatalog).mockRejectedValue({
      code: "SESSION_EXPIRED",
      message: "session-expired",
    });
    fireEvent.click(refresh);
    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    expect(signInForm()).toBeTruthy();
  });

  it("can repeat a sign-out that left the stored credential behind", async () => {
    vi.mocked(native.loadCatalog)
      .mockRejectedValueOnce({ code: "OFFLINE", message: "offline" })
      .mockRejectedValue({ code: "SESSION_EXPIRED", message: "expired" });
    vi.mocked(native.signOut)
      .mockResolvedValueOnce(signOutOutcome({ credentialRemoved: false }))
      .mockResolvedValue(signOutOutcome({ tokenRevocationRequired: true }));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(await screen.findByText(/Sign-out is incomplete/)).toBeTruthy();
    expect(await screen.findByLabelText("Relution username")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByText(/Signed out locally/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
  });
});

describe("Replacing the token", () => {
  async function submitToken(beforeSubmit = () => {}) {
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Account" }));
    fireEvent.change(screen.getByLabelText("Relution username"), {
      target: { value: "ada" },
    });
    fireEvent.change(screen.getByLabelText("Personal access token"), {
      target: { value: "wrong" },
    });
    beforeSubmit();
    const form = screen.getByLabelText("Relution username").closest("form");
    fireEvent.submit(form as HTMLFormElement);
  }

  it("keeps the dialog open and names a rejected token as such", async () => {
    const answer = deferred<never>();
    vi.mocked(native.connect).mockReturnValue(answer.promise);
    await submitToken();
    const close = screen.getByRole<HTMLButtonElement>("button", {
      name: "Close",
    });
    expect(close.disabled).toBe(true);
    fireEvent(screen.getByRole("dialog"), new Event("cancel"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    await act(async () => {
      answer.reject({ code: "SESSION_EXPIRED", message: "session-expired" });
    });
    expect(screen.getByRole("alert").textContent).toContain(
      "Sign-in was rejected",
    );
    expect(close.disabled).toBe(false);
  });

  it("moves focus into the workspace after a new token was accepted", async () => {
    vi.mocked(native.connect).mockResolvedValue({
      backgroundCheckRegistered: true,
    });
    const snapshot = deferred<ReturnType<typeof catalogSnapshot>>();
    await submitToken(() =>
      vi.mocked(native.loadCatalog).mockReturnValue(snapshot.promise),
    );
    await screen.findByRole("progressbar", { name: "Loading this device" });
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => {
      snapshot.resolve(catalogSnapshot([]));
    });
    expect(document.activeElement).toBe(screen.getByRole("main"));
  });
});
