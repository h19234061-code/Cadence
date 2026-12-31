// @vitest-environment jsdom
import type { Firestore } from "firebase/firestore";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeLocks } from "./fakeLocks";

const store = vi.hoisted(() => ({ clear: vi.fn(), terminate: vi.fn(), wait: vi.fn() }));
vi.mock("firebase/firestore", () => ({
  clearIndexedDbPersistence: store.clear,
  terminate: store.terminate,
  waitForPendingWrites: store.wait,
}));

type Lib = typeof import("@/lib/deviceData");
type Deps = import("@/lib/deviceData").JobDeps;
let lib: Lib;
let db: Firestore;
const alice = { uid: "alice", mark: "t1" };
const never = () => new Promise<void>(() => {});

function deps(over: Partial<Deps> = {}) {
  let signedIn: typeof alice | null = alice;
  return {
    db,
    currentSession: async () => signedIn,
    signOut: vi.fn(async () => void (signedIn = null)),
    deleteServerData: vi.fn(async () => {}),
    revokeAccount: vi.fn(async () => {}),
    deleteAuthUser: vi.fn(async () => void (signedIn = null)),
    confirmLoss: vi.fn(async () => false),
    ...over,
  };
}

beforeEach(async () => {
  vi.resetModules();
  lib = await import("@/lib/deviceData");
  db = {} as Firestore;
  Object.defineProperty(navigator, "locks", { value: fakeLocks(), configurable: true });
  for (const fn of Object.values(store)) fn.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
  localStorage.setItem("cadence_mock_alice_t", "answers");
  localStorage.setItem("cadence_card_calls", "7");
  sessionStorage.setItem("cadence_gemini_key", "k");
});
afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("signing out", () => {
  it("removes saved items and drafts but keeps the AI request count", async () => {
    lib.requestJob("signout", alice);
    const d = deps();
    expect(await lib.runJob(d, true)).toEqual({ type: "done", notice: undefined });
    expect(localStorage.getItem("cadence_mock_alice_t")).toBeNull();
    expect(sessionStorage.getItem("cadence_gemini_key")).toBeNull();
    expect(localStorage.getItem("cadence_card_calls")).toBe("7");
    expect(lib.rawJob()).toBeNull();
    expect(d.signOut).toHaveBeenCalledOnce();
    expect(store.terminate).toHaveBeenCalledBefore(store.clear);
    expect(d.confirmLoss).not.toHaveBeenCalled();
  });

  it("changes nothing when the student keeps unsynced changes", async () => {
    vi.useFakeTimers();
    store.wait.mockImplementation(never);
    lib.requestJob("signout", alice);
    const d = deps();
    const result = lib.runJob(d, true);
    await vi.advanceTimersByTimeAsync(6000);
    expect(await result).toEqual({ type: "cancelled" });
    expect(d.signOut).not.toHaveBeenCalled();
    expect(store.terminate).not.toHaveBeenCalled();
    expect(localStorage.getItem("cadence_mock_alice_t")).toBe("answers");
  });

  it("waits for a write made during the first check", async () => {
    vi.useFakeTimers();
    store.wait
      .mockImplementationOnce(() => new Promise<void>((r) => setTimeout(r, 1000)))
      .mockImplementation(never);
    lib.requestJob("signout", alice);
    const d = deps();
    const result = lib.runJob(d, true);
    await vi.advanceTimersByTimeAsync(7000);
    expect((await result).type).toBe("cancelled");
    expect(store.wait).toHaveBeenCalledTimes(2);
  });

  it("does not check or delete until other tabs have closed their database", async () => {
    vi.useFakeTimers();
    const release = lib.holdTabLock();
    lib.requestJob("signout", alice);
    const d = deps();
    const early = lib.runJob(d, true);
    await vi.advanceTimersByTimeAsync(8000);
    expect((await early).type).toBe("blocked");
    expect(d.signOut).not.toHaveBeenCalled();
    release();
    expect((await lib.runJob(d, true)).type).toBe("done");
  });

  it("runs once when two tabs ask at the same time", async () => {
    lib.requestJob("signout", alice);
    lib.requestJob("signout", alice);
    const d = deps();
    await Promise.all([lib.runJob(d, true), lib.runJob(d, false)]);
    expect(d.signOut).toHaveBeenCalledOnce();
    expect(store.clear).toHaveBeenCalledOnce();
  });

  it("fails closed when safe cross-tab locking is unavailable", async () => {
    Object.defineProperty(navigator, "locks", { value: undefined, configurable: true });
    lib.requestJob("signout", alice);
    const d = deps();
    expect(await lib.runJob(d, true)).toMatchObject({
      type: "failed",
      message: expect.stringContaining("cross-tab locking"),
    });
    expect(d.signOut).not.toHaveBeenCalled();
    expect(store.terminate).not.toHaveBeenCalled();
    expect(localStorage.getItem("cadence_mock_alice_t")).toBe("answers");
    expect(lib.rawJob()).not.toBeNull();
  });

  it("does not wipe anything when sign-out fails, and keeps the job for a retry", async () => {
    lib.requestJob("signout", alice);
    const d = deps({ signOut: vi.fn(async () => Promise.reject(new Error("no"))) });
    expect((await lib.runJob(d, true)).type).toBe("failed");
    expect(store.clear).not.toHaveBeenCalled();
    expect(localStorage.getItem("cadence_mock_alice_t")).toBe("answers");
    expect(lib.rawJob()).not.toBeNull();
  });
});

describe("a deletion that fails", () => {
  it("reports a blocked deletion, keeps the job and finishes when it goes through", async () => {
    vi.useFakeTimers();
    let unblock = () => {};
    store.clear.mockImplementation(() => new Promise<void>((r) => (unblock = r)));
    lib.requestJob("signout", alice);
    const result = lib.runJob(deps(), true);
    await vi.advanceTimersByTimeAsync(5000);
    const outcome = await result;
    expect(outcome.type).toBe("blocked");
    expect(lib.rawJob()).not.toBeNull();
    expect(localStorage.getItem("cadence_mock_alice_t")).toBeNull();
    unblock();
    expect(outcome.type === "blocked" && (await outcome.finished)?.type).toBe("done");
    expect(lib.rawJob()).toBeNull();
  });

  it("reports a rejected deletion and succeeds on retry", async () => {
    store.clear.mockRejectedValueOnce(new Error("disk"));
    lib.requestJob("signout", alice);
    const d = deps();
    expect((await lib.runJob(d, true)).type).toBe("failed");
    expect(lib.rawJob()).not.toBeNull();
    expect((await lib.runJob(d, false)).type).toBe("done");
  });

  it("never deletes a newer session's data", async () => {
    lib.requestJob("signout", alice);
    const d = deps({ currentSession: async () => ({ uid: "alice", mark: "t2" }) });
    expect((await lib.runJob(d, false)).type).toBe("abandoned");
    expect(d.signOut).not.toHaveBeenCalled();
    expect(store.clear).not.toHaveBeenCalled();
    expect(localStorage.getItem("cadence_mock_alice_t")).toBe("answers");
  });

  it("leaves a signed-in account alone when the job can't be read", async () => {
    localStorage.setItem("cadence_wipe_pending", "1");
    expect((await lib.runJob(deps(), false)).type).toBe("abandoned");
    expect(store.clear).not.toHaveBeenCalled();
  });
});

describe("account deletion", () => {
  it("deletes server data, the sign-in and this browser's data", async () => {
    lib.requestJob("delete", alice);
    const order: string[] = [];
    const d = deps({
      revokeAccount: vi.fn(async () => void order.push("revoke")),
      deleteAuthUser: vi.fn(async () => void order.push("auth")),
    });
    const outcome = await lib.runJob(d, true);
    expect(outcome).toMatchObject({ type: "done", notice: expect.stringContaining("access was revoked") });
    expect(store.wait).toHaveBeenCalledWith(db);
    expect(d.deleteServerData).toHaveBeenCalledWith("alice");
    expect(d.revokeAccount).toHaveBeenCalledWith("alice");
    expect(order).toEqual(["revoke", "auth"]);
    expect(store.clear).toHaveBeenCalledOnce();
  });

  it("does not delete cloud data when pending writes are unconfirmed and the student cancels", async () => {
    vi.useFakeTimers();
    store.wait.mockImplementation(never);
    lib.requestJob("delete", alice);
    const d = deps();
    const result = lib.runJob(d, true);
    await vi.advanceTimersByTimeAsync(6000);
    expect(await result).toEqual({ type: "cancelled" });
    expect(d.confirmLoss).toHaveBeenCalledOnce();
    expect(d.deleteServerData).not.toHaveBeenCalled();
    expect(d.revokeAccount).not.toHaveBeenCalled();
    expect(d.deleteAuthUser).not.toHaveBeenCalled();
    expect(d.signOut).not.toHaveBeenCalled();
    expect(store.terminate).not.toHaveBeenCalled();
    expect(localStorage.getItem("cadence_mock_alice_t")).toBe("answers");
  });

  it("continues account deletion only after explicit confirmation of pending-write loss", async () => {
    vi.useFakeTimers();
    store.wait.mockImplementation(never);
    lib.requestJob("delete", alice);
    const d = deps({ confirmLoss: vi.fn(async () => true) });
    const result = lib.runJob(d, true);
    await vi.advanceTimersByTimeAsync(6000);
    expect((await result).type).toBe("done");
    expect(d.confirmLoss).toHaveBeenCalledOnce();
    expect(d.deleteServerData).toHaveBeenCalledWith("alice");
    expect(d.revokeAccount).toHaveBeenCalledOnce();
    expect(d.deleteAuthUser).toHaveBeenCalledOnce();
  });

  it("still signs out and wipes when the sign-in record can't be removed", async () => {
    lib.requestJob("delete", alice);
    const d = deps({ deleteAuthUser: vi.fn(async () => Promise.reject(new Error("no"))) });
    const outcome = await lib.runJob(d, true);
    expect(outcome).toMatchObject({ type: "done", notice: expect.stringContaining("couldn't be removed") });
    expect(d.revokeAccount).toHaveBeenCalledOnce();
    expect(d.signOut).toHaveBeenCalledOnce();
  });

  it("stays signed in and wipes nothing when server deletion fails", async () => {
    lib.requestJob("delete", alice);
    const d = deps({ deleteServerData: vi.fn(async () => Promise.reject(new Error("offline"))) });
    expect((await lib.runJob(d, true)).type).toBe("failed");
    expect(lib.rawJob()).toBeNull();
    expect(d.revokeAccount).not.toHaveBeenCalled();
    expect(d.deleteAuthUser).not.toHaveBeenCalled();
    expect(d.signOut).not.toHaveBeenCalled();
    expect(store.clear).not.toHaveBeenCalled();
  });

  it("resumes interrupted cloud deletion when the same session is still active", async () => {
    lib.requestJob("delete", alice);
    const d = deps();
    const outcome = await lib.runJob(d, false);
    expect(d.deleteServerData).toHaveBeenCalledWith("alice");
    expect(d.revokeAccount).toHaveBeenCalledWith("alice");
    expect(d.deleteAuthUser).toHaveBeenCalledOnce();
    expect(outcome).toMatchObject({ type: "done", notice: expect.stringContaining("access was revoked") });
    expect(localStorage.getItem("cadence_mock_alice_t")).toBeNull();
  });

  it("finishes local cleanup after revocation when the Firebase session is already gone", async () => {
    localStorage.setItem("cadence_wipe_pending", JSON.stringify({ kind: "delete", ...alice, stage: "revoked" }));
    const d = deps({ currentSession: async () => null });
    const outcome = await lib.runJob(d, false);
    expect(d.deleteServerData).not.toHaveBeenCalled();
    expect(d.revokeAccount).not.toHaveBeenCalled();
    expect(d.deleteAuthUser).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({ type: "done", notice: expect.stringContaining("access was revoked") });
  });

  it("does not remove the sign-in if installing the revocation marker fails", async () => {
    lib.requestJob("delete", alice);
    const d = deps({ revokeAccount: vi.fn(async () => Promise.reject(new Error("denied"))) });
    expect((await lib.runJob(d, true)).type).toBe("failed");
    expect(d.deleteServerData).toHaveBeenCalledOnce();
    expect(d.deleteAuthUser).not.toHaveBeenCalled();
    expect(d.signOut).not.toHaveBeenCalled();
    expect(store.clear).not.toHaveBeenCalled();
  });
});

it("a delayed tab drops only its own storage", () => {
  expect(lib.tabIsOutOfDate()).toBe(false);
  localStorage.setItem("cadence_wipe_epoch", "newer");
  localStorage.setItem("cadence_session_bob_x", "new session");
  expect(lib.tabIsOutOfDate()).toBe(true);
  expect(sessionStorage.getItem("cadence_gemini_key")).toBeNull();
  expect(localStorage.getItem("cadence_session_bob_x")).toBe("new session");
  expect(lib.tabIsOutOfDate()).toBe(false);
});
