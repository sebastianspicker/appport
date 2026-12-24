import { fireEvent, render, screen, within } from "@testing-library/react";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.documentElement.lang = "en";
});

describe("interactive demo", () => {
  it("labels synthetic data and exposes no credential UI", () => {
    const { container } = render(<App />);
    expect(screen.getByText(/synthetic catalog data/i)).toBeTruthy();
    expect(screen.getAllByText("DEMO-PC-047")).toHaveLength(2);
    expect(container.querySelector('input[type="password"]')).toBeNull();
    expect(container.querySelector('input[name*="token" i]')).toBeNull();
    expect(
      screen.queryByRole("button", { name: /sign in|connect/i }),
    ).toBeNull();
  });

  it("switches views and filters the catalog", () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /updates \(2\)/i }));
    expect(screen.getByRole("heading", { name: "Canvas Pro" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search software"), {
      target: { value: "Reporter" },
    });
    expect(screen.getByRole("heading", { name: "Reporter" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Canvas Pro" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Source"), {
      target: { value: "winget" },
    });
    expect(screen.getByText(/No software matches/i)).toBeTruthy();
  });

  it("confirms a simulated action, reports progress, and removes completion", () => {
    vi.useFakeTimers();
    render(<App />);
    const drawpad = screen
      .getByRole("heading", { name: "Drawpad" })
      .closest("article");
    expect(drawpad).not.toBeNull();
    fireEvent.click(
      within(drawpad as HTMLElement).getByRole("button", { name: "Install" }),
    );
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "Review installation" }),
    );
    expect(screen.queryByRole("progressbar")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Request installation" }),
    );
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "Installation status" }),
    );
    expect(screen.getByText("Queued")).toBeTruthy();
    expect(screen.getByRole("progressbar")).toBeTruthy();
    act(() => vi.advanceTimersByTime(700));
    expect(screen.getByText("Verifying installation")).toBeTruthy();
    act(() => vi.advanceTimersByTime(1_400));
    expect(screen.getByText("Succeeded")).toBeTruthy();
    act(() => vi.advanceTimersByTime(900));
    expect(screen.queryByRole("heading", { name: "Drawpad" })).toBeNull();
    expect(document.activeElement?.textContent).toContain(
      "Drawpad · Installation confirmed",
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByText(/Installation confirmed/)).toBeNull();
  });

  it("says nothing is left when no search or filter is set", () => {
    vi.useFakeTimers();
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: /updates \(2\)/i }));
    for (const name of ["Canvas Pro", "Reporter"]) {
      const card = screen
        .getByRole("heading", { name })
        .closest("article") as HTMLElement;
      fireEvent.click(within(card).getByRole("button", { name: "Update" }));
      fireEvent.click(screen.getByRole("button", { name: "Request update" }));
      act(() => vi.advanceTimersByTime(3_000));
    }
    expect(screen.getByText("Nothing here right now.")).toBeTruthy();
    expect(screen.queryByText(/No software matches/i)).toBeNull();
  });

  it("keeps an unknown action locked without a retry control", () => {
    render(<App />);
    const card = screen
      .getByRole("heading", { name: "Archive Room" })
      .closest("article");
    expect(card?.textContent).toContain("Locked for review");
    expect(card?.querySelector("button")).toBeNull();
  });

  const row = () =>
    screen
      .getByRole("heading", { name: "Drawpad" })
      .closest("article") as HTMLElement;
  const requestDrawpad = () => {
    fireEvent.click(within(row()).getByRole("button", { name: "Install" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Request installation" }),
    );
  };

  it("cancels the review without starting an action and restores focus", () => {
    render(<App />);
    fireEvent.click(within(row()).getByRole("button", { name: "Install" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(document.activeElement).toBe(
      within(row()).getByRole("button", { name: "Install" }),
    );
  });

  it("shows a running request on its row after going back", () => {
    render(<App />);
    requestDrawpad();
    fireEvent.click(screen.getByRole("button", { name: "Back to overview" }));
    expect(within(row()).getByRole("progressbar")).toBeTruthy();
    expect(document.activeElement).toBe(row());
  });

  it("moves focus to the list when the finished card with the focus leaves it", () => {
    vi.useFakeTimers();
    render(<App />);
    requestDrawpad();
    fireEvent.click(screen.getByRole("button", { name: "Back to overview" }));
    const card = row();
    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(card.isConnected).toBe(false);
    expect(document.activeElement).toBe(
      screen.getByRole("region", { name: "Approved software" }),
    );
  });

  it("leaves a review when the view changes", () => {
    render(<App />);
    fireEvent.click(within(row()).getByRole("button", { name: "Install" }));
    fireEvent.click(screen.getByRole("button", { name: /updates \(2\)/i }));
    expect(
      screen.queryByRole("heading", { name: "Review installation" }),
    ).toBeNull();
    expect(screen.getByRole("heading", { name: "Canvas Pro" })).toBeTruthy();
  });

  it("renders the complete demo chrome in German", () => {
    const language = vi
      .spyOn(window.navigator, "language", "get")
      .mockReturnValue("de-DE");
    render(<App />);
    expect(
      screen.getByRole("navigation", { name: "Softwareansichten" }),
    ).toBeTruthy();
    expect(screen.getByText("Freigegebene Software")).toBeTruthy();
    expect(screen.getByText(/Projektnotizen offline erfassen/)).toBeTruthy();
    expect(document.documentElement.lang).toBe("de");
    language.mockRestore();
  });
});
