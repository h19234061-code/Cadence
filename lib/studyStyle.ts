/** Your study style per class, in the browser. The methods themselves are in subjects.ts. */
import { useSyncExternalStore } from "react";
import { GUIDES, kindFor, type Kind } from "@/lib/subjects";

const EVENT = "cadence-style-change";
const keyFor = (uid: string, courseId: string) => `cadence_style_${uid}_${courseId}`;

/** Your choice for a class, kept on this device. */
export function setStyle(uid: string, courseId: string, kind: Kind) {
  try {
    window.localStorage.setItem(keyFor(uid, courseId), kind);
  } catch {
    return;
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  return () => window.removeEventListener(EVENT, onChange);
}

/** Your choice for the class, or else what its name suggests. */
export function readKind(uid: string, courseId: string, courseName: string): Kind {
  let chosen = "";
  try {
    chosen = window.localStorage.getItem(keyFor(uid, courseId)) ?? "";
  } catch {
    // Storage is blocked: go by the name.
  }
  return Object.hasOwn(GUIDES, chosen) ? (chosen as Kind) : kindFor(courseName);
}

export function useKind(uid: string, courseId: string, courseName: string): Kind {
  return useSyncExternalStore(subscribe, () => readKind(uid, courseId, courseName), () => kindFor(courseName));
}
