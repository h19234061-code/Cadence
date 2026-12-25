import { useSyncExternalStore } from "react";

/**
 * Each person's Gemini key lives only in their own browser (localStorage).
 * It is never written to Firestore and is only sent to /api/chat with each request.
 */
const STORAGE_KEY = "cadence_gemini_key";
const CHANGE_EVENT = "cadence-gemini-key-change";

function readKey(): string {
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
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
    window.localStorage.setItem(STORAGE_KEY, key.trim());
  } catch {
    // Storage can be unavailable (e.g. private mode); the key just won't persist.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function clearGeminiKey() {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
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
