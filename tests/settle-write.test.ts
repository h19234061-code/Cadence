import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("settleWrite", () => {
  let writes: typeof import("../lib/settleWrite");

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    writes = await import("../lib/settleWrite");
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("resolves immediately when the server confirms the write quickly", async () => {
    await expect(writes.settleWrite(Promise.resolve(), 100)).resolves.toBeUndefined();
    expect(writes.getWriteStatus()).toEqual({ waiting: 0, failed: false });
    await vi.advanceTimersByTimeAsync(100);
    expect(writes.getWriteStatus()).toEqual({ waiting: 0, failed: false });
  });

  it("rejects a quick server failure instead of reporting a successful save", async () => {
    const failure = new Error("permission denied");
    await expect(writes.settleWrite(Promise.reject(failure), 100)).rejects.toBe(failure);
    expect(writes.getWriteStatus()).toEqual({ waiting: 0, failed: false });
    await vi.advanceTimersByTimeAsync(100);
    expect(writes.getWriteStatus()).toEqual({ waiting: 0, failed: false });
  });

  it("tracks a write that is still waiting after the local-save grace period", async () => {
    let confirm!: () => void;
    const serverWrite = new Promise<void>((resolve) => {
      confirm = resolve;
    });
    const settled = writes.settleWrite(serverWrite, 50);

    await vi.advanceTimersByTimeAsync(50);
    await settled;
    expect(writes.getWriteStatus()).toEqual({ waiting: 1, failed: false });

    confirm();
    await Promise.resolve();
    expect(writes.getWriteStatus()).toEqual({ waiting: 0, failed: false });
  });

  it("marks a late server failure and clears its waiting count", async () => {
    let fail!: (error: Error) => void;
    const serverWrite = new Promise<void>((_resolve, reject) => {
      fail = reject;
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const settled = writes.settleWrite(serverWrite, 50);

    await vi.advanceTimersByTimeAsync(50);
    await settled;
    expect(writes.getWriteStatus()).toEqual({ waiting: 1, failed: false });

    fail(new Error("offline"));
    await Promise.resolve();
    expect(writes.getWriteStatus()).toEqual({ waiting: 0, failed: true });
    expect(log).toHaveBeenCalledOnce();
  });

  it("counts concurrent pending writes independently", async () => {
    let finishFirst!: () => void;
    let finishSecond!: () => void;
    const first = writes.settleWrite(new Promise<void>((resolve) => { finishFirst = resolve; }), 25);
    const second = writes.settleWrite(new Promise<void>((resolve) => { finishSecond = resolve; }), 25);

    await vi.advanceTimersByTimeAsync(25);
    await Promise.all([first, second]);
    expect(writes.getWriteStatus()).toEqual({ waiting: 2, failed: false });

    finishFirst();
    await Promise.resolve();
    expect(writes.getWriteStatus()).toEqual({ waiting: 1, failed: false });

    finishSecond();
    await Promise.resolve();
    expect(writes.getWriteStatus()).toEqual({ waiting: 0, failed: false });
  });
});
