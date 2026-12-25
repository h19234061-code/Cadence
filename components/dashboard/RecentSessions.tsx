"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, MessageSquare } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { fetchRecentChatSessions } from "@/lib/chatHistory";
import type { ChatSessionRecord } from "@/lib/firestore";
import { GEMS } from "@/lib/gems";

function whenLabel(iso: string): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return "";
  const days = Math.floor((Date.now() - then.getTime()) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return then.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function sessionTitle(session: ChatSessionRecord): string {
  // Sessions opened without a mission are stored as "gem_<id>", named after the gem
  // the page was opened with, so use that for the title and the link.
  const fromId = GEMS.find((g) => `gem_${g.id}` === session.id);
  return fromId?.name ?? session.gem_type;
}

function sessionHref(session: ChatSessionRecord): string {
  const params = new URLSearchParams({
    gem: sessionTitle(session),
    mode: session.active_mode,
  });
  if (session.id.startsWith("task_")) {
    params.set("taskId", session.task_id ?? session.id.slice("task_".length));
    params.set("gem", session.gem_type);
  }
  if (session.id.startsWith("dl_")) {
    params.set("deadlineId", session.id.slice("dl_".length));
    params.set("mode", "MASTERY_LADDER");
    params.set("gem", session.gem_type);
    if (session.task_id) params.set("taskId", session.task_id);
  }
  return `/tutor?${params.toString()}`;
}

function previewText(session: ChatSessionRecord): string {
  const last = session.messages_json[session.messages_json.length - 1];
  if (!last) return "";
  const flat = last.text.replace(/\s+/g, " ").trim();
  const clipped = flat.length > 110 ? `${flat.slice(0, 110)}…` : flat;
  return last.role === "user" ? `You: ${clipped}` : clipped;
}

export function RecentSessions() {
  const { user } = useAuth();
  const [loaded, setLoaded] = useState<{
    uid: string;
    sessions: ChatSessionRecord[];
  } | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    fetchRecentChatSessions(user.uid, 3)
      .then((sessions) => {
        if (!cancelled) setLoaded({ uid: user.uid, sessions });
      })
      .catch(() => {
        // History is a nice-to-have. If it can't load, just don't show the card.
        if (!cancelled) setLoaded({ uid: user.uid, sessions: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  if (!user || !loaded || loaded.uid !== user.uid || loaded.sessions.length === 0) {
    return null;
  }

  return (
    <div className="rounded-xl border border-[#27272A] bg-[#111114] p-6">
      <div className="mb-3 flex items-center gap-2">
        <MessageSquare className="h-4 w-4 text-zinc-400" />
        <h2 className="text-sm font-medium text-white">Pick up where you left off</h2>
      </div>

      <div className="space-y-2">
        {loaded.sessions.map((session) => (
          <Link
            key={session.id}
            href={sessionHref(session)}
            className="group block rounded-lg border border-[#27272A] bg-[#09090B] p-3 transition hover:border-zinc-600"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-xs font-medium text-zinc-100">
                {sessionTitle(session)}
              </span>
              <span className="shrink-0 text-xs text-zinc-500">
                {whenLabel(session.updated_at)}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-zinc-500">
              {session.current_level >= 6
                ? "Mastery cleared"
                : `Level ${session.current_level}`}
            </p>
            <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-zinc-400">
              {previewText(session)}
            </p>
            <span className="mt-2 inline-flex items-center gap-1 text-xs text-zinc-300 group-hover:text-white">
              Continue
              <ArrowRight className="h-3 w-3 text-zinc-500" />
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}
