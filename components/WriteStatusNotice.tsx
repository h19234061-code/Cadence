"use client";

import { useSyncExternalStore } from "react";
import { getWriteStatus, IDLE_STATUS, subscribeWriteStatus } from "@/lib/settleWrite";

/** Says when changes are only on this device, or when the server refused one. */
export function WriteStatusNotice() {
  const { waiting, failed } = useSyncExternalStore(subscribeWriteStatus, getWriteStatus, () => IDLE_STATUS);
  if (!failed && waiting === 0) return null;
  return (
    <p role="status" className="rounded-xl border border-[#27272A] bg-[#111114] px-4 py-2.5 text-xs text-amber-300">
      {failed
        ? "A change couldn't be saved to your account. Reload the page and check it."
        : "Saved on this device. Waiting to reach your account."}
    </p>
  );
}
