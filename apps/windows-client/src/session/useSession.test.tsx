import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { native } from "../native-bridge/native";
import {
  availableApp,
  catalogSnapshot,
  deferred,
  resetNativeMockDefaults,
  signOutOutcome,
} from "../testing/nativeMock";
import { useCatalog } from "../catalog/useCatalog";
import { useSession } from "./useSession";

vi.mock("../native-bridge/native", async () => {
  const { createNativeMock } = await import("../testing/nativeMock");
  return { native: createNativeMock() };
});

function useSessionHarness() {
  const { catalog, control } = useCatalog("en");
  const client = useSession("en", control);
  return { catalog, client, control };
}

async function renderSignedIn() {
  vi.mocked(native.loadCatalog).mockResolvedValue(
    catalogSnapshot([availableApp("old")]),
  );
  const rendered = renderHook(useSessionHarness);
  await waitFor(() =>
    expect(rendered.result.current.catalog.phase).toBe("ready"),
  );
  return rendered;
}

const request = {
  authMethod: "personal_token",
  relutionUsername: "ada",
  accessToken: "secret",
} as const;

beforeEach(() => resetNativeMockDefaults(vi.mocked(native)));

describe("client session operations", () => {
  it("connects after cancelling prior work and reloads the catalog", async () => {
    vi.mocked(native.connect).mockResolvedValue({
      backgroundCheckRegistered: true,
    });
    const { result } = await renderSignedIn();
    const loadsBefore = vi.mocked(native.loadCatalog).mock.calls.length;
    await act(async () => {
      await result.current.client.connect(request);
    });
    expect(result.current.control.currentGeneration()).toBe(1);
    expect(native.connect).toHaveBeenCalledWith({
      authMethod: "personal_token",
      relutionUsername: "ada",
      accessToken: "secret",
    });
    expect(native.loadCatalog).toHaveBeenCalledTimes(loadsBefore + 1);
  });

  it("clears local session state only after native credential removal", async () => {
    vi.mocked(native.signOut).mockResolvedValue(
      signOutOutcome({ notificationStateCleared: false }),
    );
    const { result } = await renderSignedIn();
    await act(async () => {
      await result.current.client.signOut();
    });
    expect(result.current.control.currentGeneration()).toBeGreaterThan(0);
    expect(result.current.catalog.apps).toEqual([]);
    expect(result.current.catalog.bootstrap).toBeUndefined();
    expect(result.current.catalog.phase).toBe("session-expired");
    expect(result.current.client.warning).toContain("cleanup did not complete");
  });

  it("asks only for the token revocation after a complete sign-out", async () => {
    vi.mocked(native.signOut).mockResolvedValue(
      signOutOutcome({ tokenRevocationRequired: true }),
    );
    const { result } = await renderSignedIn();
    await act(async () => {
      await result.current.client.signOut();
    });
    expect(result.current.client.warning).toContain("Revoke the token");
    expect(result.current.client.warning).not.toContain("cleanup");
  });

  it("replaces the sign-out hint with the warning of the next sign-in", async () => {
    vi.mocked(native.signOut).mockResolvedValue(
      signOutOutcome({ tokenRevocationRequired: true }),
    );
    vi.mocked(native.connect)
      .mockResolvedValueOnce({ backgroundCheckRegistered: false })
      .mockResolvedValueOnce({ backgroundCheckRegistered: true });
    const { result } = await renderSignedIn();
    await act(async () => {
      await result.current.client.signOut();
      await result.current.client.connect(request);
    });
    expect(result.current.client.warning).toContain("Background update checks");
    await act(async () => {
      await result.current.client.connect(request);
    });
    expect(result.current.client.warning).toBeUndefined();
  });

  it("keeps the account reachable when the native credential cannot be removed", async () => {
    vi.mocked(native.signOut).mockResolvedValue(
      signOutOutcome({ credentialRemoved: false }),
    );
    const { result } = await renderSignedIn();
    // Native drops the token from memory before it tries to delete the stored record.
    vi.mocked(native.loadCatalog).mockRejectedValue({
      code: "SESSION_EXPIRED",
      message: "session-expired: no stored session",
    });
    await act(async () => {
      await result.current.client.signOut();
    });
    expect(result.current.client.warning).toContain("Sign-out is incomplete");
    expect(result.current.catalog.bootstrap).toBeDefined();
    expect(result.current.catalog.phase).toBe("session-expired");
  });

  it("drops the previous user before the first catalog of the next one", async () => {
    vi.mocked(native.connect).mockResolvedValue({
      backgroundCheckRegistered: true,
    });
    const { result } = await renderSignedIn();
    vi.mocked(native.loadCatalog).mockRejectedValue({
      code: "OFFLINE",
      message: "offline: Relution is unreachable",
    });
    await act(async () => {
      await result.current.client.connect(request);
    });
    expect(result.current.catalog.bootstrap).toBeUndefined();
    expect(result.current.catalog.apps).toEqual([]);
    expect(result.current.catalog.phase).toBe("offline");
    expect(result.current.catalog.signedIn).toBe(true);
  });

  it("restarts cancelled catalog work when sign-out fails", async () => {
    vi.mocked(native.signOut).mockRejectedValue(new Error("IPC unavailable"));
    const { result } = await renderSignedIn();
    const loadsBefore = vi.mocked(native.loadCatalog).mock.calls.length;
    await act(async () => {
      await result.current.client.signOut();
    });
    expect(native.loadCatalog).toHaveBeenCalledTimes(loadsBefore + 1);
    expect(result.current.catalog.phase).toBe("ready");
  });

  it("ignores a superseded connect that resolves after a newer one", async () => {
    let resolveFirst: (value: {
      backgroundCheckRegistered: boolean;
    }) => void = () => undefined;
    vi.mocked(native.connect)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
      )
      .mockResolvedValueOnce({ backgroundCheckRegistered: true });
    const { result } = await renderSignedIn();
    let first: Promise<unknown> = Promise.resolve();
    act(() => {
      first = result.current.client.connect(request);
    });
    await act(async () => {
      await result.current.client.connect(request);
    });
    const loadsAfterSecond = vi.mocked(native.loadCatalog).mock.calls.length;
    await act(async () => {
      resolveFirst({ backgroundCheckRegistered: false });
      await first;
    });
    expect(native.loadCatalog).toHaveBeenCalledTimes(loadsAfterSecond);
    expect(result.current.client.warning).toBeUndefined();
    expect(result.current.catalog.phase).toBe("ready");
    expect(result.current.catalog.apps).toHaveLength(1);
  });

  it("returns the problem of a rejected token and keeps the running session", async () => {
    vi.mocked(native.connect).mockRejectedValue({
      code: "AUTHORIZATION_DENIED",
      message: "authorization: denied",
    });
    const { result } = await renderSignedIn();
    let problem: unknown;
    await act(async () => {
      problem = await result.current.client.connect(request);
    });
    expect(problem).toBe("authorization-denied");
    expect(result.current.catalog.phase).toBe("ready");
    expect(result.current.catalog.apps).toHaveLength(1);
    expect(result.current.control.currentGeneration()).toBe(0);
  });

  it("ignores a connect failure that arrives after a newer operation", async () => {
    let rejectFirst: (reason: unknown) => void = () => undefined;
    vi.mocked(native.connect).mockReturnValueOnce(
      new Promise((_, reject) => {
        rejectFirst = reject;
      }),
    );
    vi.mocked(native.signOut).mockResolvedValue(signOutOutcome());
    const { result } = await renderSignedIn();
    let first: Promise<unknown> = Promise.resolve();
    act(() => {
      first = result.current.client.connect(request);
    });
    await act(async () => {
      await result.current.client.signOut();
    });
    expect(result.current.catalog.phase).toBe("session-expired");
    await act(async () => {
      rejectFirst({
        code: "AUTHORIZATION_DENIED",
        message: "authorization: denied",
      });
      await first;
    });
    expect(result.current.catalog.phase).toBe("session-expired");
  });

  it("answers a repeated sign-out with the result of the running one", async () => {
    const outcome = deferred<ReturnType<typeof signOutOutcome>>();
    vi.mocked(native.signOut).mockReturnValue(outcome.promise);
    const { result } = await renderSignedIn();
    await act(async () => {
      const both = [
        result.current.client.signOut(),
        result.current.client.signOut(),
      ];
      outcome.resolve(signOutOutcome({ tokenRevocationRequired: true }));
      await Promise.all(both);
    });
    expect(native.signOut).toHaveBeenCalledOnce();
    expect(result.current.client.warning).toContain("Revoke the token");
  });
});
