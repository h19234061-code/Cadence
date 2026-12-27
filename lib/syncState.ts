import { useSyncExternalStore } from "react";

/**
 * "Last synced" is stored only on this device (localStorage), so it adds nothing to Firestore.
 */
const EVENT = "cadence-last-sync-change";
const keyFor = (uid: string) => `cadence_last_sync_${uid}`;

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(EVENT, onChange);
  };
}

export function markSynced(uid: string) {
  try {
    window.localStorage.setItem(keyFor(uid), new Date().toISOString());
  } catch {
    // Storage can be unavailable (private mode); the label just won't persist.
  }
  window.dispatchEvent(new Event(EVENT));
}

/** ISO timestamp of the last successful sync on this device, or null. */
export function useLastSynced(uid: string | undefined): string | null {
  const value = useSyncExternalStore(
    subscribe,
    () => {
      if (!uid) return "";
      try {
        return window.localStorage.getItem(keyFor(uid)) ?? "";
      } catch {
        return "";
      }
    },
    () => ""
  );
  return value || null;
}

const PROGRESS = "cadence-sync-progress";
let progress = "";

/** The file Sync is reading right now, or "" when it isn't reading any. */
export function setSyncProgress(text: string) {
  progress = text;
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PROGRESS));
}

export function useSyncProgress(): string {
  return useSyncExternalStore(
    (onChange) => {
      window.addEventListener(PROGRESS, onChange);
      return () => window.removeEventListener(PROGRESS, onChange);
    },
    () => progress,
    () => ""
  );
}
