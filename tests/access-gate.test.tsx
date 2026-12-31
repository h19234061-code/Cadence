// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const app = vi.hoisted(() => ({
  user: null as null | { uid: string; email: string },
  path: "/",
  signOut: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("@/components/AuthProvider", () => ({ useAuth: () => ({ user: app.user, signOut: app.signOut }) }));
vi.mock("next/navigation", () => ({ usePathname: () => app.path }));
vi.mock("@/lib/apiClient", () => ({ aiFetch: app.fetch }));

import { AccessGate } from "@/components/AccessGate";

const show = () => render(<AccessGate><p>private app</p></AccessGate>);
const answer = (status: number, body: object = {}) => app.fetch.mockResolvedValue(Response.json(body, { status }));
const open = () => screen.queryByText("private app");

beforeEach(() => {
  const data = new Map<string, string>();
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k) },
  });
  app.user = { uid: "alice", email: "alice@example.com" };
  app.path = "/";
});
afterEach(() => {
  cleanup();
  app.fetch.mockReset();
});

describe("AccessGate", () => {
  it("mounts nothing private until the server says yes", async () => {
    answer(200, { ok: true });
    show();
    expect(open()).toBeNull();
    await waitFor(() => expect(open()).not.toBeNull());
  });

  it("keeps an uninvited account out and lets them sign out", async () => {
    answer(403, { error: "Not invited." });
    show();
    await screen.findByText("Cadence is invite-only");
    expect(open()).toBeNull();
    fireEvent.click(screen.getByText("Sign out"));
    expect(app.signOut).toHaveBeenCalled();
  });

  it("stays closed on a first visit when the check fails, and can retry", async () => {
    app.fetch.mockRejectedValue(new Error("offline"));
    show();
    await screen.findByText("Couldn’t check your invitation");
    expect(open()).toBeNull();
    answer(200);
    fireEvent.click(screen.getByText("Try again"));
    await waitFor(() => expect(open()).not.toBeNull());
  });

  it("opens offline for someone who passed before", async () => {
    window.localStorage.setItem("cadence_invited_alice", "1");
    app.fetch.mockRejectedValue(new Error("offline"));
    show();
    expect(open()).not.toBeNull();
    await waitFor(() => expect(app.fetch).toHaveBeenCalled());
    expect(open()).not.toBeNull();
  });

  it.each([[403, {}], [503, { code: "NOT_CONFIGURED" }]])("closes on a later %s even after passing before", async (status, body) => {
    window.localStorage.setItem("cadence_invited_alice", "1");
    answer(status, body);
    show();
    await waitFor(() => expect(open()).toBeNull());
    expect(window.localStorage.getItem("cadence_invited_alice")).toBeNull();
  });

  it("doesn't check signed-out visitors or the privacy page", () => {
    app.user = null;
    show();
    expect(open()).not.toBeNull();
    cleanup();
    app.user = { uid: "eve", email: "eve@example.com" };
    app.path = "/privacy";
    show();
    expect(open()).not.toBeNull();
  });
});
