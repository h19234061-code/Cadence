import { clearIndexedDbPersistence, terminate, waitForPendingWrites, type Firestore } from "firebase/firestore";

// Removing what Cadence keeps in this browser. A "job" is written to localStorage before anything
// is deleted, and the app stays closed until it ends, so nobody can start a newer session over a
// half-removed one. components/DeviceGate.tsx shows the progress.

const JOB = "cadence_wipe_pending";
/** Changes each time the browser's data is removed. A tab holding an older value is out of date. */
const EPOCH = "cadence_wipe_epoch";
const TAB_EPOCH = "cadence_tab_epoch";
const NOTICE = "cadence_notice";
/**
 * Renewed by every sign-in in this browser. Firebase's lastSignInTime can't be used, because a
 * sign-in on another device changes it.
 */
const MARK = "cadence_signin_mark";
/** cadence_card_calls is today's AI request count. Signing out must not reset it. */
const KEEP = new Set([JOB, EPOCH, "cadence_card_calls"]);
/** Held while running a job, so only one tab runs it. */
const JOB_LOCK = "cadence-job";
/** Held (shared) by every tab whose database may be open. */
const TABS_LOCK = "cadence-tabs";

export interface Session {
  uid: string;
  mark: string;
}
export interface Job extends Session {
  kind: "signout" | "delete";
  note?: string;
  /** Persisted progress makes account deletion safe to resume after a reload. */
  stage?: "data-deleted" | "revoked";
}

export type Outcome =
  | { type: "done"; notice?: string }
  | { type: "cancelled" }
  | { type: "abandoned"; notice: string }
  | { type: "failed"; message: string }
  /** `finished` resolves if the deletion goes through later, for example when a tab closes. */
  | { type: "blocked"; finished?: Promise<Outcome> };

export interface JobDeps {
  db: Firestore | null;
  currentSession: () => Promise<Session | null>;
  signOut: () => Promise<void>;
  deleteServerData: (uid: string) => Promise<void>;
  revokeAccount: (uid: string) => Promise<void>;
  deleteAuthUser: () => Promise<void>;
  /** Asked when changes may not have reached the account. True means delete them. */
  confirmLoss: () => Promise<boolean>;
}

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function signInMark(): string {
  return read(MARK) ?? "";
}

export function markNewSignIn() {
  try {
    window.localStorage.setItem(MARK, `${Date.now()}-${Math.random().toString(36).slice(2)}`);
  } catch {
    // Storage is blocked.
  }
}

/** Kept in memory too, for browsers that block storage. */
let memory: string | null = null;
let requestedHere = false;
const listeners = new Set<() => void>();

function store(job: Job | null) {
  memory = job ? JSON.stringify(job) : null;
  try {
    if (memory) window.localStorage.setItem(JOB, memory);
    else window.localStorage.removeItem(JOB);
  } catch {
    // Storage is blocked.
  }
  listeners.forEach((listener) => listener());
}

export function rawJob(): string | null {
  return read(JOB) ?? memory;
}

export function parseJob(raw: string): Job {
  try {
    const job = JSON.parse(raw) as Partial<Job>;
    if (job && typeof job.uid === "string" && (job.kind === "signout" || job.kind === "delete")) {
      return {
        ...job,
        mark: job.mark ?? "",
        stage: job.stage === "data-deleted" || job.stage === "revoked" ? job.stage : undefined,
      } as Job;
    }
  } catch {
    // An unreadable job belongs to no session, so a signed-in one is left alone.
  }
  return { kind: "signout", uid: "", mark: "" };
}

/** Starts removing this session's data. Does nothing if a removal is already waiting. */
export function requestJob(kind: Job["kind"], session: Session) {
  if (rawJob()) return;
  requestedHere = true;
  store({ kind, ...session });
}

export function startedHere(): boolean {
  return requestedHere;
}

export function subscribeJob(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function hasDrafts(uid: string): boolean {
  try {
    return Object.keys(window.localStorage).some(
      (key) => key.startsWith(`cadence_session_${uid}_`) || key.startsWith(`cadence_mock_${uid}_`)
    );
  } catch {
    return false;
  }
}

export function clearCadenceStorage() {
  for (const name of ["localStorage", "sessionStorage"] as const) {
    try {
      const area = window[name];
      const keys = Array.from({ length: area.length }, (_, i) => area.key(i) ?? "");
      for (const key of keys) {
        if (/^cadence[._-]/.test(key) && !KEEP.has(key)) area.removeItem(key);
      }
    } catch {
      // Storage is blocked, so nothing was kept there.
    }
  }
}

/**
 * True when a wipe happened since this tab last looked. It then drops this tab's own
 * sessionStorage. It never touches localStorage, which may belong to a newer session.
 */
export function tabIsOutOfDate(): boolean {
  try {
    const epoch = read(EPOCH) ?? "0";
    const seen = window.sessionStorage.getItem(TAB_EPOCH);
    const stale = seen !== null && seen !== epoch;
    if (stale) window.sessionStorage.clear();
    window.sessionStorage.setItem(TAB_EPOCH, epoch);
    return stale;
  } catch {
    return false;
  }
}

export function leaveNotice(text: string) {
  try {
    window.sessionStorage.setItem(NOTICE, text);
  } catch {
    // The message is only a courtesy.
  }
}

export function takeNotice(): string | null {
  try {
    const text = window.sessionStorage.getItem(NOTICE);
    window.sessionStorage.removeItem(NOTICE);
    return text;
  } catch {
    return null;
  }
}

/** Marks this tab's database as possibly open. Call the returned function after closing it. */
export function holdTabLock(): () => void {
  if (!navigator.locks) return () => {};
  const abort = new AbortController();
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  void navigator.locks.request(TABS_LOCK, { mode: "shared", signal: abort.signal }, () => held).catch(() => {});
  return () => {
    abort.abort();
    release();
  };
}

/** Resolves once no other tab is running a job. */
export async function waitForJobLock(): Promise<void> {
  if (navigator.locks) await navigator.locks.request(JOB_LOCK, () => {});
}

function within<T>(work: Promise<T>, ms: number): Promise<{ value: T } | null> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(null), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve({ value });
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * True when every write has reached the server. Checks again until a check returns at once, so
 * a write made while waiting for an earlier one is waited for too.
 */
async function allSaved(db: Firestore, ms = 6000): Promise<boolean> {
  const end = Date.now() + ms;
  try {
    while (Date.now() < end) {
      const started = Date.now();
      const result = await within(waitForPendingWrites(db), end - Date.now());
      if (!result) return false;
      if (Date.now() - started < 50) return true;
    }
  } catch (err) {
    console.error(err);
  }
  return false;
}

/** One deletion at a time: a blocked one stays queued and finishes by itself. */
const deletions = new WeakMap<Firestore, Promise<void>>();
function deleteCache(db: Firestore): Promise<void> {
  let deletion = deletions.get(db);
  if (!deletion) {
    deletion = clearIndexedDbPersistence(db);
    deletions.set(db, deletion);
    deletion.catch(() => deletions.delete(db));
  }
  return deletion;
}

function finish(job: Job): Outcome {
  clearCadenceStorage();
  try {
    window.localStorage.setItem(EPOCH, `${Date.now()}-${Math.random().toString(36).slice(2)}`);
  } catch {
    // Storage is blocked.
  }
  tabIsOutOfDate();
  store(null);
  requestedHere = false;
  if (job.note) leaveNotice(job.note);
  return { type: "done", notice: job.note };
}

const CACHE_FAILED = "The offline copy couldn't be removed, so some of your data is still in this browser.";

async function perform(job: Job, deps: JobDeps, _mine: boolean): Promise<Outcome> {
  const session = await deps.currentSession();
  if (session && (session.uid !== job.uid || session.mark !== job.mark)) {
    store(null);
    return {
      type: "abandoned",
      notice:
        "An earlier cleanup was skipped because someone has signed in since. Sign out to remove all of this browser's data.",
    };
  }

  // Check for queued Firestore writes before either signing out or deleting cloud data.
  // runJob has already waited for every other tab to close its database, so no other
  // Cadence tab should be able to enqueue another write during this check.
  if (session && deps.db && !(await allSaved(deps.db))) {
    if (!(await deps.confirmLoss())) {
      store(null);
      requestedHere = false;
      return { type: "cancelled" };
    }
  }

  let current = job;
  if (job.kind === "delete") {
    let note: string;
    if (session) {
      try {
        // Repeating these steps is safe: deleteAllUserData skips once the tombstone exists,
        // and revokeAccount is idempotent. This lets a same-session job resume after reload.
        await deps.deleteServerData(job.uid);
        store({ ...job, stage: "data-deleted" });
        await deps.revokeAccount(job.uid);
        store({ ...job, stage: "revoked" });
      } catch (err) {
        console.error(err);
        store(null);
        requestedHere = false;
        return { type: "failed", message: "Couldn't finish deleting your account data or revoking access. Please sign in and try again." };
      }
      note = "Your study data was deleted and access was revoked.";
      try {
        await deps.deleteAuthUser();
      } catch (err) {
        console.error(err);
        note =
          "Your study data was deleted and access was revoked, but the Firebase sign-in couldn't be removed automatically. Ask the app owner to remove the sign-in record.";
      }
    } else if (job.stage === "revoked") {
      note =
        "Your study data was deleted and access was revoked. The browser copy was removed. If a Firebase sign-in still exists, ask the app owner to remove it.";
    } else {
      note =
        "Account deletion was interrupted before server-side access was fully revoked. This browser's copy was removed, but some server data may remain. Sign in again and retry deletion, or ask the app owner to finish it.";
    }
    current = { ...job, kind: "signout", note };
    store(current);
  }

  try {
    // Closing the database straight after the check stops this tab writing anything more.
    const closed = deps.db ? terminate(deps.db) : Promise.resolve();
    if ((await within(closed, 5000)) === null) return { type: "blocked" };
    if (await deps.currentSession()) await deps.signOut();
    // Drafts and saved items go now, even if the offline copy is blocked.
    clearCadenceStorage();
    if (!deps.db) return finish(current);
    const deletion = deleteCache(deps.db);
    if ((await within(deletion, 5000)) !== null) return finish(current);
    return {
      type: "blocked",
      finished: deletion.then(
        () => finish(current),
        (): Outcome => ({ type: "failed", message: CACHE_FAILED })
      ),
    };
  } catch (err) {
    console.error(err);
    return { type: "failed", message: CACHE_FAILED };
  }
}

/**
 * Runs the waiting job once every other tab has closed its database. The caller must release its
 * own tab lock first. `mine` is true only in the tab that asked for the job just now.
 */
export async function runJob(deps: JobDeps, mine: boolean, tabWaitMs = 8000): Promise<Outcome> {
  if (!navigator.locks) {
    return {
      type: "failed",
      message: "This browser doesn't support the cross-tab locking needed to safely remove local data. Update your browser and try again.",
    };
  }
  const work = async (): Promise<Outcome> => {
    const raw = rawJob();
    if (!raw) return { type: "done" };
    const job = parseJob(raw);
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), tabWaitMs);
    try {
      return await navigator.locks.request(TABS_LOCK, { signal: abort.signal }, () => {
        clearTimeout(timer);
        return perform(job, deps, mine);
      });
    } catch (err) {
      if (abort.signal.aborted) return { type: "blocked" };
      throw err;
    }
  };
  return navigator.locks.request(JOB_LOCK, work);
}
