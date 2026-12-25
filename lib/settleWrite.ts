/**
 * With the offline cache, a Firestore write is stored on the device at once, but its promise
 * only settles when the server answers. This stops the screen waiting for that answer.
 */
export interface WriteStatus {
  waiting: number;
  failed: boolean;
}

export const IDLE_STATUS: WriteStatus = { waiting: 0, failed: false };
let status: WriteStatus = IDLE_STATUS;
const listeners = new Set<() => void>();

function update(next: WriteStatus) {
  status = next;
  listeners.forEach((listener) => listener());
}

export const getWriteStatus = (): WriteStatus => status;

export function subscribeWriteStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Rejects if the write fails quickly. After `waitMs` it resolves and keeps watching. */
export function settleWrite(write: Promise<unknown>, waitMs = 3000): Promise<void> {
  return new Promise((resolve, reject) => {
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      update({ ...status, waiting: status.waiting + 1 });
      resolve();
    }, waitMs);
    write.then(
      () => {
        clearTimeout(timer);
        if (late) update({ ...status, waiting: status.waiting - 1 });
        else resolve();
      },
      (err: unknown) => {
        clearTimeout(timer);
        if (!late) return reject(err);
        console.error(err);
        update({ waiting: status.waiting - 1, failed: true });
      }
    );
  });
}
