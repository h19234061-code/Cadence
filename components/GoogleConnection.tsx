"use client";

import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { connectGoogle, disconnectGoogle, getServerAccessToken, loadGoogleScript } from "@/lib/googleConnection";

export function GoogleConnection({ user, className }: { user: User; className: string }) {
  const [connected, setConnected] = useState<boolean | null>(null);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    loadGoogleScript(() => setReady(true));
    getServerAccessToken(user)
      .then((token) => setConnected(Boolean(token)))
      .catch((err: Error) => {
        setConnected(false);
        setMessage(err.message);
      });
  }, [user]);

  const toggle = () => {
    setMessage("");
    const work = connected ? disconnectGoogle(user) : connectGoogle(user);
    work.then(() => setConnected(!connected)).catch((err: Error) => setMessage(err.message));
  };

  return (
    <section className={className}>
      <h2 className="text-sm font-semibold text-white">Automatic sync</h2>
      <p className="mt-1 text-sm text-zinc-400">
        Sync Classroom and Calendar when you open Cadence. Your Google access is stored encrypted on the server.
      </p>
      <button
        type="button"
        onClick={toggle}
        disabled={connected === null || (!connected && !ready)}
        className="mt-3 rounded-lg border border-[#27272A] px-4 py-2 text-sm text-white disabled:opacity-50"
      >
        {connected ? "Disconnect Google" : "Connect Google"}
      </button>
      {message && <p role="alert" className="mt-2 text-sm text-amber-300">{message}</p>}
    </section>
  );
}
