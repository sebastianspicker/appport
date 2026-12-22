import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SupportPanel } from "./SupportPanel";
import {
  deferred,
  resetNativeMockDefaults,
  supportDetails,
} from "../testing/nativeMock";
import { native } from "../native-bridge/native";

const writeText = vi.hoisted(() => vi.fn());
vi.mock("../native-bridge/native", async () => {
  const { createNativeMock } = await import("../testing/nativeMock");
  return { native: createNativeMock(), writeClipboardText: writeText };
});

beforeEach(() => {
  resetNativeMockDefaults(vi.mocked(native));
  writeText.mockReset().mockResolvedValue(undefined);
});

describe("SupportPanel", () => {
  it("refreshes details before requiring explicit consent for a bundle", async () => {
    const bundle =
      deferred<Awaited<ReturnType<typeof native.generateSupportBundle>>>();
    vi.mocked(native.generateSupportBundle).mockReturnValueOnce(bundle.promise);
    render(<SupportPanel identity="Ada on PC" locale="en" />);
    await screen.findByText("Windows 11");
    fireEvent.click(
      screen.getByRole("button", { name: "Generate support bundle" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("network adapters");
    expect(dialog.textContent).toContain("Appport's own log");
    expect(native.supportDetails).toHaveBeenCalledTimes(2);
    expect(native.generateSupportBundle).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(document.activeElement).toBe(
      screen.getByRole("region", { name: "Share details with IT" }),
    );
    await act(async () => {
      bundle.resolve({ bundleFileName: "support.zip", bytes: 1, warnings: [] });
    });

    await waitFor(() =>
      expect(native.generateSupportBundle).toHaveBeenCalledWith(true),
    );
  });

  it("suppresses stale detail responses after the device identity changes", async () => {
    const oldDetails = deferred<ReturnType<typeof supportDetails>>();
    vi.mocked(native.supportDetails)
      .mockReturnValueOnce(oldDetails.promise)
      .mockResolvedValue(supportDetails({ deviceName: "New PC" }));
    const rendered = render(<SupportPanel identity="Ada on PC" locale="en" />);
    rendered.rerender(<SupportPanel identity="Ada on New PC" locale="en" />);
    oldDetails.resolve(supportDetails({ deviceName: "Old PC" }));
    await act(async () => {
      await oldDetails.promise;
    });
    expect(screen.queryByText("Old PC")).toBeNull();
  });

  it("shows values that need a catalog as not available", async () => {
    vi.mocked(native.supportDetails).mockResolvedValue(
      supportDetails({
        deviceName: null,
        deviceStatus: null,
        assignedEligibleCount: null,
        availableCount: null,
        updateCount: null,
      }),
    );
    render(<SupportPanel identity="" locale="en" />);
    expect(await screen.findAllByText("Not available")).toHaveLength(5);
    expect(
      screen.getByRole("button", { name: "Generate support bundle" }),
    ).toBeTruthy();
  });

  it("copies the localized not-available text for an unsupported Windows", async () => {
    vi.mocked(native.supportDetails).mockResolvedValue(
      supportDetails({ windowsDisplay: "unsupported" }),
    );
    render(<SupportPanel identity="Ada on PC" locale="en" />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Copy device details" }),
    );
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(writeText.mock.calls[0]?.[0]).toContain(
      "Windows display and build: Not available",
    );
  });

  it("reports clipboard and folder failures without unhandled UI state", async () => {
    vi.mocked(native.openSupportFolder).mockRejectedValue(new Error("blocked"));
    writeText.mockRejectedValue(new Error("blocked"));
    render(<SupportPanel identity="Ada on PC" locale="en" />);
    await screen.findByText("Windows 11");
    fireEvent.click(
      screen.getByRole("button", { name: "Copy device details" }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Device details could not be copied",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Open support folder" }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "support folder could not be opened",
    );
  });
});
