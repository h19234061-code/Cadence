// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TimedTestTimer } from "@/components/tutor/TimedTestTimer";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-31T20:00:00.000Z"));
  window.sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("timed practice test timer", () => {
  it("starts the selected duration and invokes test generation", () => {
    const onStart = vi.fn();
    render(<TimedTestTimer sessionId="session-a" onStart={onStart} />);
    act(() => vi.advanceTimersByTime(0));
    fireEvent.change(screen.getByLabelText("Time limit"), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: "Generate & start" }));

    expect(onStart).toHaveBeenCalledWith(15);
    expect(screen.getByTestId("timed-test-countdown").textContent).toBe("15:00");
  });

  it("counts down from an absolute deadline and reports when time is up", () => {
    render(<TimedTestTimer sessionId="session-b" onStart={() => {}} />);
    act(() => vi.advanceTimersByTime(0));
    fireEvent.change(screen.getByLabelText("Time limit"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Generate & start" }));

    act(() => vi.advanceTimersByTime(9 * 60_000 + 59_000));
    expect(screen.getByTestId("timed-test-countdown").textContent).toBe("00:01");

    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByTestId("timed-test-countdown").textContent).toBe("00:00");
    expect(screen.getByText(/Time's up/)).toBeTruthy();
  });

  it("restores an active timer after the same tab reloads", () => {
    const onStart = vi.fn();
    const first = render(<TimedTestTimer sessionId="session-c" onStart={onStart} />);
    act(() => vi.advanceTimersByTime(0));
    expect(screen.getByRole("button", { name: "Generate & start" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Time limit"), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Generate & start" }));
    first.unmount();

    render(<TimedTestTimer sessionId="session-c" onStart={onStart} />);
    act(() => vi.advanceTimersByTime(0));
    expect(screen.getByTestId("timed-test-countdown").textContent).toBe("20:00");
    expect(screen.getByText(/continues if you reload this tab/)).toBeTruthy();
  });

  it("clears the saved timer when a new tutor session is reset", () => {
    const onStart = vi.fn();
    const view = render(<TimedTestTimer sessionId="session-d" resetSignal={0} onStart={onStart} />);
    act(() => vi.advanceTimersByTime(0));
    expect(screen.getByRole("button", { name: "Generate & start" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Generate & start" }));
    view.rerender(<TimedTestTimer sessionId="session-d" resetSignal={1} onStart={onStart} />);

    expect(screen.getByRole("button", { name: "Generate & start" })).toBeTruthy();
    expect(screen.queryByTestId("timed-test-countdown")).toBeNull();
  });
});
