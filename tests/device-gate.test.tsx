// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fakeLocks } from "./fakeLocks";

const store = vi.hoisted(() => ({ clear: vi.fn(), terminate: vi.fn(), wait: vi.fn() }));
vi.mock("firebase/firestore", () => ({
  clearIndexedDbPersistence: store.clear,
  terminate: store.terminate,
  waitForPendingWrites: store.wait,
}));
const fake = vi.hoisted(() => ({
  auth: {
    authStateReady: async () => {},
    currentUser: null as null | { uid: string },
  },
}));
vi.mock("@/lib/firebase", () => ({
  auth: fake.auth,
  db: {},
  signOutUser: async () => void (fake.auth.currentUser = null),
  deleteCurrentAuthUser: async () => {},
}));
const erase = vi.hoisted(() => vi.fn(async () => 0));
const revoke = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@/lib/accountData", () => ({ deleteAllUserData: erase, revokeUserAccount: revoke }));

const JOB = "cadence_wipe_pending";
const job = JSON.stringify({ kind: "signout", uid: "alice", mark: "t1" });
const reload = vi.fn();
const mounted = vi.fn();
function App() {
  useEffect(() => mounted(), []);
  return <p>The app</p>;
}
const tick = (ms = 10) => act(() => vi.advanceTimersByTimeAsync(ms));
const fromOtherTab = (value: string | null) => {
  if (value === null) localStorage.removeItem(JOB);
  else localStorage.setItem(JOB, value);
  act(() => void window.dispatchEvent(new StorageEvent("storage", { key: JOB })));
};

async function open() {
  const { default: DeviceGate } = await import("@/components/DeviceGate");
  render(<DeviceGate><App /></DeviceGate>);
  await tick();
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  Object.defineProperty(navigator, "locks", { value: fakeLocks(), configurable: true });
  Object.defineProperty(window, "location", { value: { reload }, configurable: true });
  for (const fn of Object.values(store)) fn.mockReset().mockResolvedValue(undefined);
  fake.auth.currentUser = { uid: "alice" };
  localStorage.setItem("cadence_signin_mark", "t1");
  reload.mockClear();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
});

it("an open tab closes its database, hides the app and reloads after the other tab finishes", async () => {
  await open();
  let finish = () => {};
  void navigator.locks.request("cadence-job", () => new Promise<void>((r) => (finish = r)));
  fromOtherTab(job);
  await tick();
  expect(store.terminate).toHaveBeenCalledOnce();
  expect(store.clear).not.toHaveBeenCalled();
  fromOtherTab(null);
  expect(screen.queryByText("The app")).toBeNull();
  finish();
  await tick();
  expect(reload).toHaveBeenCalled();
});

it("a tab opened over a waiting job finishes it before showing the app", async () => {
  localStorage.setItem(JOB, job);
  await open();
  expect(store.clear).toHaveBeenCalledOnce();
  expect(fake.auth.currentUser).toBeNull();
  expect(reload).toHaveBeenCalled();
});

it("shows a blocked deletion with a way to retry", async () => {
  store.clear.mockImplementation(() => new Promise<void>(() => {}));
  localStorage.setItem(JOB, job);
  await open();
  await tick(5000);
  expect(screen.getByRole("alert").textContent).toContain("hasn’t been fully removed");
  expect(screen.getByText("Try again")).toBeTruthy();
  expect(screen.queryByText("The app")).toBeNull();
});

it("asks before losing unsynced changes, and staying brings the app back", async () => {
  store.wait.mockImplementation(() => new Promise<void>(() => {}));
  localStorage.setItem(JOB, job);
  await open();
  await tick(6000);
  fireEvent.click(screen.getByText("Stay signed in"));
  await tick();
  expect(screen.getByText("The app")).toBeTruthy();
  expect(fake.auth.currentUser).not.toBeNull();
  expect(reload).not.toHaveBeenCalled();
});

it("a late event from an old session deletes nothing shared", async () => {
  await open();
  localStorage.setItem("cadence_session_alice_x", "newer draft");
  localStorage.setItem("cadence_wipe_epoch", "later");
  act(() => void window.dispatchEvent(new StorageEvent("storage", { key: "cadence_wipe_done" })));
  expect(localStorage.getItem("cadence_session_alice_x")).toBe("newer draft");
  expect(reload).toHaveBeenCalledOnce();
  expect(store.clear).not.toHaveBeenCalled();
});

it("runs an account deletion asked for in this tab", async () => {
  await open();
  const { requestJob } = await import("@/lib/deviceData");
  act(() => requestJob("delete", { uid: "alice", mark: "t1" }));
  await tick();
  expect(erase).toHaveBeenCalledWith("alice");
  expect(revoke).toHaveBeenCalledWith("alice");
  expect(fake.auth.currentUser).toBeNull();
  expect(reload).toHaveBeenCalled();
});

it("returns to the app with a message when server deletion fails", async () => {
  erase.mockRejectedValueOnce(new Error("offline"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  await open();
  const { requestJob } = await import("@/lib/deviceData");
  act(() => requestJob("delete", { uid: "alice", mark: "t1" }));
  await tick();
  expect(screen.getByText("The app")).toBeTruthy();
  expect(screen.getByRole("status").textContent).toContain("deleting your account data");
  expect(fake.auth.currentUser).not.toBeNull();
});
