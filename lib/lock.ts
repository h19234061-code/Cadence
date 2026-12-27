/** Runs `work` unless this or another tab is already doing the same job. False when skipped. */
export async function onceAcrossTabs(name: string, work: () => Promise<void>): Promise<boolean> {
  // Older browsers have no locks, so there it simply runs.
  if (typeof navigator === "undefined" || !navigator.locks) {
    await work();
    return true;
  }
  return navigator.locks.request(name, { ifAvailable: true }, async (lock) => {
    if (!lock) return false;
    await work();
    return true;
  });
}
