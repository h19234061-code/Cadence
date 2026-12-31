// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ currentUser: { uid: "alice" } }));
const firebase = vi.hoisted(() => ({ clear: vi.fn() }));
const session = vi.hoisted(() => ({ change: (() => {}) as (user: { uid: string } | null) => void }));
vi.mock("firebase/auth", () => ({
  onAuthStateChanged: (_auth: unknown, next: (user: { uid: string } | null) => void) => {
    session.change = next;
    return () => {};
  },
}));
vi.mock("@/lib/firebase", () => ({ auth,  isFirebaseConfigured: false, signInWithGoogle: vi.fn(), signOutUser: vi.fn() }));
const device = vi.hoisted(() => ({ drafts: vi.fn(() => false), request: vi.fn() }));
vi.mock("@/lib/deviceData", () => ({ hasDrafts: device.drafts, requestJob: device.request, rawJob: () => null, signInMark: () => "t1", markNewSignIn: vi.fn() }));
vi.mock("@/lib/geminiKey", () => ({ clearGeminiKey: firebase.clear }));

import { AuthProvider, useAuth } from "@/components/AuthProvider";

function Button() {
  const { signOut } = useAuth();
  return <button onClick={() => void signOut()}>Sign out</button>;
}

afterEach(() => {
  cleanup();
  firebase.clear.mockClear();
  device.request.mockClear();
  vi.restoreAllMocks();
});

it("forgets the key when another tab signs out or another account signs in", () => {
  render(<AuthProvider><Button /></AuthProvider>);
  act(() => session.change(null));
  act(() => session.change({ uid: "alice" }));
  act(() => session.change({ uid: "alice" }));
  expect(firebase.clear).not.toHaveBeenCalled();
  act(() => session.change({ uid: "bob" }));
  expect(firebase.clear).toHaveBeenCalledTimes(1);
  act(() => session.change(null));
  expect(firebase.clear).toHaveBeenCalledTimes(2);
});

it("starts the clean-up for this session without a question when there are no drafts", () => {
  const confirm = vi.spyOn(window, "confirm");
  render(<AuthProvider><Button /></AuthProvider>);
  fireEvent.click(screen.getByText("Sign out"));
  expect(confirm).not.toHaveBeenCalled();
  expect(device.request).toHaveBeenCalledWith("signout", { uid: "alice", mark: "t1" });
});

it("warns that drafts will be deleted, and cancelling changes nothing", () => {
  device.drafts.mockReturnValue(true);
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<AuthProvider><Button /></AuthProvider>);
  fireEvent.click(screen.getByText("Sign out"));
  expect(confirm.mock.calls[0][0]).toContain("mock-exam drafts");
  expect(device.request).not.toHaveBeenCalled();
});
