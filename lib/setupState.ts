import { useSyncExternalStore } from "react";

/**
 * Remembers, on this device, how far a person got through first-time setup, so the
 * checklist can disappear for good once they have finished (or chosen to hide it).
 */
const EVENT = "cadence-setup-change";
type Flag = "started" | "done" | "dismissed";
const keyFor = (uid: string, flag: Flag) => `cadence_setup_${flag}_${uid}`;

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(EVENT, onChange);
  };
}

function readFlag(uid: string, flag: Flag): boolean {
  try {
    return window.localStorage.getItem(keyFor(uid, flag)) === "1";
  } catch {
    return false;
  }
}

function setFlag(uid: string, flag: Flag) {
  try {
    window.localStorage.setItem(keyFor(uid, flag), "1");
  } catch {
    // Storage can be unavailable (private mode); the checklist then just keeps showing.
  }
  window.dispatchEvent(new Event(EVENT));
}

/** Call when the person opens their first mission. */
export function markMissionStarted(uid: string) {
  setFlag(uid, "started");
}

/** Call once all three steps are finished. The checklist never comes back after this. */
export function markSetupDone(uid: string) {
  setFlag(uid, "done");
}

/** Call when the person taps Hide. */
export function dismissSetup(uid: string) {
  setFlag(uid, "dismissed");
}

export interface SetupFlags {
  started: boolean;
  done: boolean;
  dismissed: boolean;
}

export function useSetupFlags(uid: string | undefined): SetupFlags {
  const code = useSyncExternalStore(
    subscribe,
    () =>
      uid
        ? `${readFlag(uid, "started") ? 1 : 0}${readFlag(uid, "done") ? 1 : 0}${
            readFlag(uid, "dismissed") ? 1 : 0
          }`
        : "000",
    () => "000"
  );
  return { started: code[0] === "1", done: code[1] === "1", dismissed: code[2] === "1" };
}
