/** A small stand-in for the Web Locks API, which jsdom lacks. */
export function fakeLocks() {
  type Entry = { name: string; shared: boolean; start: () => void };
  const held: Entry[] = [];
  const queue: Entry[] = [];
  const pump = () => {
    for (const next of [...queue]) {
      const clash = held.some((h) => h.name === next.name && !(h.shared && next.shared));
      if (clash) continue;
      queue.splice(queue.indexOf(next), 1);
      held.push(next);
      next.start();
    }
  };
  return {
    request(name: string, a: unknown, b?: unknown): Promise<unknown> {
      const options = (b ? a : {}) as { mode?: string; signal?: AbortSignal };
      const work = (b ?? a) as () => unknown;
      return new Promise((resolve, reject) => {
        const entry: Entry = {
          name,
          shared: options.mode === "shared",
          start: () => {
            const done = () => {
              held.splice(held.indexOf(entry), 1);
              queueMicrotask(pump);
            };
            Promise.resolve().then(work).then(
              (v) => (done(), resolve(v)),
              (e) => (done(), reject(e))
            );
          },
        };
        options.signal?.addEventListener("abort", () => {
          const at = queue.indexOf(entry);
          if (at >= 0) {
            queue.splice(at, 1);
            reject(new DOMException("aborted", "AbortError"));
          }
        });
        queue.push(entry);
        pump();
      });
    },
  };
}
