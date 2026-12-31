/** Needs the Firestore emulator: npm run test:rules */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from "@firebase/rules-unit-testing";
import { collection, deleteDoc, doc, getDoc, getDocs, increment, serverTimestamp, setDoc, Timestamp, updateDoc } from "firebase/firestore";
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";

describe.runIf(Boolean(process.env.FIRESTORE_EMULATOR_HOST))("firestore.rules: counters and isolation", () => {
  let env: RulesTestEnvironment;
  const as = (uid: string, email = `${uid}@example.com`, verified = true) =>
    env.authenticatedContext(uid, { email, email_verified: verified }).firestore();
  const alice = () => as("alice", "Alice@Example.com");
  const PATH = "rateLimits/alice/buckets/study";

  beforeAll(async () => {
    const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? "").split(":");
    env = await initializeTestEnvironment({
      // Its own project, so clearing data here can't disturb the other rules tests.
      projectId: "cadence-limit-test",
      firestore: { rules: readFileSync(resolve(process.cwd(), "firestore.rules"), "utf8"), host, port: Number(port) },
    });
  });
  beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
      for (const who of ["alice", "bob"]) await setDoc(doc(ctx.firestore(), `invites/${who}@example.com`), {});
    });
  });
  afterAll(async () => env.cleanup());

  const seed = (path: string, data: object) =>
    env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), path), data);
    });
  const started = (secondsAgo: number) => Timestamp.fromMillis(Date.now() - secondsAgo * 1000);

  it("creates a counter only at 1, at server time, in a known bucket", async () => {
    await assertFails(setDoc(doc(alice(), PATH), { count: 0, windowStart: serverTimestamp() }));
    await assertFails(setDoc(doc(alice(), PATH), { count: 1, windowStart: started(9999) }));
    await assertFails(setDoc(doc(alice(), PATH), { count: 1, windowStart: serverTimestamp(), extra: 1 }));
    await assertFails(setDoc(doc(alice(), "rateLimits/alice/buckets/other"), { count: 1, windowStart: serverTimestamp() }));
    await assertSucceeds(setDoc(doc(alice(), PATH), { count: 1, windowStart: serverTimestamp() }));
    await assertSucceeds(getDoc(doc(alice(), PATH)));
  });

  it("only moves forward inside a window", async () => {
    await seed(PATH, { count: 5, windowStart: started(60) });
    await assertFails(updateDoc(doc(alice(), PATH), { count: 1 }));
    await assertFails(updateDoc(doc(alice(), PATH), { count: 1, windowStart: serverTimestamp() }));
    await assertFails(updateDoc(doc(alice(), PATH), { windowStart: started(9999) }));
    await assertFails(deleteDoc(doc(alice(), PATH)));
    await assertFails(updateDoc(doc(alice(), PATH), { count: increment(2) }));
    await assertSucceeds(updateDoc(doc(alice(), PATH), { count: increment(1) }));
    await assertSucceeds(updateDoc(doc(alice(), PATH), { count: 7 }));
  });

  it("starts again only after the window", async () => {
    await seed(PATH, { count: 120, windowStart: started(601) });
    await assertFails(updateDoc(doc(alice(), PATH), { count: 121 }));
    await assertSucceeds(updateDoc(doc(alice(), PATH), { count: 1, windowStart: serverTimestamp() }));
    await seed("rateLimits/alice/buckets/generate", { count: 60, windowStart: started(601) });
    await assertFails(setDoc(doc(alice(), "rateLimits/alice/buckets/generate"), { count: 1, windowStart: serverTimestamp() }));
  });

  it("keeps each student's data and counter from others and from visitors", async () => {
    const paths = [PATH, ...["courses/a", "deadlines/a", "materials/a", "materials/a/chunks/0", "study_cards/a",
      "test_plans/a", "study_tasks/a", "weakness_logs/a", "chat_sessions/a", "settings/study_profile"].map((p) => `users/alice/${p}`)];
    for (const path of paths) await seed(path, { count: 1, windowStart: started(1) });
    // Another invited student, a visitor, and Alice's uid without a verified or invited address.
    const others = [
      as("bob"),
      env.unauthenticatedContext().firestore(),
      as("alice", "eve@example.com"),
      as("alice", "alice@example.com", false),
      env.authenticatedContext("alice").firestore(),
    ];
    for (const other of others) {
      for (const path of paths) {
        await assertFails(getDoc(doc(other, path)));
        await assertFails(setDoc(doc(other, path), { count: 2, windowStart: serverTimestamp() }));
        await assertFails(deleteDoc(doc(other, path)));
      }
    }
  });

  it("lets a person check only their own invitation, and nobody change the list", async () => {
    await assertSucceeds(getDoc(doc(alice(), "invites/alice@example.com")));
    await assertFails(getDoc(doc(alice(), "invites/bob@example.com")));
    await assertFails(getDocs(collection(alice(), "invites")));
    await assertFails(setDoc(doc(as("eve"), "invites/eve@example.com"), {}));
    await assertFails(deleteDoc(doc(alice(), "invites/alice@example.com")));
  });

  it("cuts off someone as soon as their invitation is deleted", async () => {
    await assertSucceeds(setDoc(doc(alice(), "users/alice/courses/a"), { name: "Chemistry" }));
    await env.withSecurityRulesDisabled(async (ctx) => {
      await deleteDoc(doc(ctx.firestore(), "invites/alice@example.com"));
    });
    await assertFails(getDoc(doc(alice(), "users/alice/courses/a")));
    await assertFails(setDoc(doc(alice(), PATH), { count: 1, windowStart: serverTimestamp() }));
  });
});
