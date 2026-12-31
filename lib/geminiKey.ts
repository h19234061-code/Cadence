import { useSyncExternalStore } from "react";

/**
 * Each person's Gemini key lives only in their browser tab (sessionStorage): it is gone when
 * the tab or the installed app is closed. It is never written to Firestore. It is sent with
 * each AI request to this app's own /api routes, which pass it to Google and don't store or
 * log it. Trade-off: it is not encrypted, and any script or extension that can read this
 * site can read it while the tab is open.
 */
const STORAGE_KEY = "cadence_gemini_key";
const CHANGE_EVENT = "cadence-gemini-key-change";

// Earlier versions kept the key in localStorage. It moves to this tab the first time it
// is read, and the lasting copy is removed.
function readKey(): string {
  let old = "";
  try {
    const current = window.sessionStorage.getItem(STORAGE_KEY);
    if (current) return current;
    old = window.localStorage.getItem(STORAGE_KEY) ?? "";
    if (!old) return "";
    window.sessionStorage.setItem(STORAGE_KEY, old);
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage can be unavailable or full; the old copy is used where it is.
  }
  return old;
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

/** For code that runs outside a component, such as sync. */
export function readGeminiKey(): string {
  return typeof window === "undefined" ? "" : readKey();
}

export function saveGeminiKey(key: string) {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, key.trim());
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage can be unavailable (e.g. private mode); the key just won't persist.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function clearGeminiKey() {
  for (const store of ["sessionStorage", "localStorage"] as const) {
    try {
      window[store].removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/**
 * Returns the saved key, "" when there is none, and null while the page is
 * still rendering on the server (so the UI can wait instead of flashing).
 */
export function useGeminiKey(): string | null {
  return useSyncExternalStore(subscribe, readKey, () => null);
}
