import { useSyncExternalStore } from "react";
import { toCalendarDate } from "@/lib/scheduler";

/**
 * Re-checks the date when the app comes back to the foreground and once a minute,
 * so a Home Screen app left open overnight shows the new day instead of yesterday.
 */
function subscribeToClock(onChange: () => void) {
  const interval = window.setInterval(onChange, 60_000);
  const onVisible = () => {
    if (document.visibilityState === "visible") onChange();
  };
  window.addEventListener("focus", onChange);
  window.addEventListener("pageshow", onChange);
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    window.clearInterval(interval);
    window.removeEventListener("focus", onChange);
    window.removeEventListener("pageshow", onChange);
    document.removeEventListener("visibilitychange", onVisible);
  };
}

export function useTodayIsoDate(): string {
  return useSyncExternalStore(
    subscribeToClock,
    () => toCalendarDate(new Date()),
    () => "2026-12-14"
  );
}

export function useTodayLabel(): string {
  return useSyncExternalStore(
    subscribeToClock,
    () =>
      new Intl.DateTimeFormat("en-US", {
        weekday: "long",
        month: "short",
        day: "numeric",
      }).format(new Date()),
    () => "Today"
  );
}
