import type { User } from "firebase/auth";
import { syncScopes } from "@/lib/firebase";

interface CodeClientConfig {
  client_id: string;
  scope: string;
  ux_mode: "popup";
  login_hint?: string;
  callback: (reply: { code?: string }) => void;
  error_callback: () => void;
}

declare global {
  interface Window {
    google?: { accounts: { oauth2: { initCodeClient(config: CodeClientConfig): { requestCode(): void } } } };
  }
}

async function call(user: User, method: "GET" | "POST" | "DELETE", code?: string) {
  return fetch("/api/google", {
    method,
    headers: { Authorization: `Bearer ${await user.getIdToken()}`, "Content-Type": "application/json" },
    body: code ? JSON.stringify({ code }) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
}

async function errorOf(res: Response): Promise<string> {
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  return data.error ?? "Google connection failed. Try again.";
}

/** Loaded ahead of the tap, so the Google window isn't blocked. */
export function loadGoogleScript(onReady: () => void) {
  if (window.google) return onReady();
  const script = document.createElement("script");
  script.src = "https://accounts.google.com/gsi/client";
  script.onload = onReady;
  document.head.appendChild(script);
}

export function connectGoogle(user: User): Promise<void> {
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  return new Promise((resolve, reject) => {
    if (!clientId || !window.google) return reject(new Error("Automatic sync isn't set up yet."));
    window.google.accounts.oauth2
      .initCodeClient({
        client_id: clientId,
        scope: ["openid", "email", ...syncScopes()].join(" "),
        ux_mode: "popup",
        login_hint: user.email ?? undefined,
        callback: ({ code }) => {
          if (!code) return reject(new Error("Google access wasn't approved."));
          call(user, "POST", code)
            .then(async (res) => (res.ok ? resolve() : reject(new Error(await errorOf(res)))))
            .catch(reject);
        },
        error_callback: () => reject(new Error("The Google window closed or was blocked.")),
      })
      .requestCode();
  });
}

/** null when the person hasn't connected, or the server isn't set up. */
export async function getServerAccessToken(user: User): Promise<string | null> {
  const res = await call(user, "GET");
  if (res.status === 404 || res.status === 503) return null;
  if (!res.ok) throw new Error(await errorOf(res));
  return ((await res.json()) as { accessToken: string }).accessToken;
}

export async function disconnectGoogle(user: User): Promise<void> {
  const res = await call(user, "DELETE");
  if (!res.ok && res.status !== 503 && res.status !== 404) throw new Error(await errorOf(res));
}

const LAST_AUTO = "cadence_auto_sync_at";
const AUTO_GAP_MS = 15 * 60 * 1000;

/** Runs `sync` when the app opens: one tab at a time, at most every 15 minutes. */
export async function autoSync(user: User, sync: (token: string) => Promise<void>): Promise<void> {
  const key = `${LAST_AUTO}_${user.uid}`;
  const run = async () => {
    if (Date.now() - Number(window.localStorage.getItem(key) ?? 0) < AUTO_GAP_MS) return;
    const token = await getServerAccessToken(user);
    if (!token) return;
    window.localStorage.setItem(key, String(Date.now()));
    await sync(token);
  };
  if (!navigator.locks) return run();
  await navigator.locks.request(key, { ifAvailable: true }, async (lock) => {
    if (lock) await run();
  });
}
