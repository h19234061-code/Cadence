// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const firebase = vi.hoisted(() => ({ signOut: vi.fn(async () => {}), clear: vi.fn() }));
const session = vi.hoisted(() => ({ change: (() => {}) as (user: { uid: string } | null) => void }));
vi.mock("firebase/auth", () => ({
  onAuthStateChanged: (_auth: unknown, next: (user: { uid: string } | null) => void) => {
    session.change = next;
    return () => {};
  },
}));
vi.mock("@/lib/firebase", () => ({ auth: {}, isFirebaseConfigured: false, signInWithGoogle: vi.fn(), signOutUser: firebase.signOut }));
vi.mock("@/lib/geminiKey", () => ({ clearGeminiKey: firebase.clear }));

import { AuthProvider, useAuth } from "@/components/AuthProvider";

function Button() {
  const { signOut } = useAuth();
  return <button onClick={() => void signOut()}>Sign out</button>;
}

afterEach(() => {
  cleanup();
  firebase.clear.mockClear();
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

it("removes the Gemini key when the student signs out", async () => {
  render(<AuthProvider><Button /></AuthProvider>);
  expect(firebase.clear).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Sign out"));
  await waitFor(() => expect(firebase.clear).toHaveBeenCalledOnce());
  expect(firebase.signOut).toHaveBeenCalledOnce();
});
