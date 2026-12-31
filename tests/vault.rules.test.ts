import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { afterAll, beforeAll, beforeEach, describe, it } from "vitest";

const hasEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);

describe.runIf(hasEmulator)("firestore.rules vault ownership assertions", () => {
  let testEnv: RulesTestEnvironment;

  beforeAll(async () => {
    const rules = readFileSync(resolve(process.cwd(), "firestore.rules"), "utf8");
    const [host, rawPort] = (process.env.FIRESTORE_EMULATOR_HOST ?? "127.0.0.1:8080").split(":");
    testEnv = await initializeTestEnvironment({
      projectId: "cadence-rules-test",
      firestore: { rules, host, port: Number(rawPort) || 8080 },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      for (const who of ["alice", "bob"]) await setDoc(doc(db, `invites/${who}@example.com`), {});
      await setDoc(doc(db, "users/alice/classes/c1/topics/calculus/files/f1"), {
        id: "f1",
        title: "Calc Notes",
      });
      await setDoc(doc(db, "users/alice/vaultIndex/f1"), {
        fileId: "f1",
        classId: "c1",
        topicSlug: "calculus",
      });
    });
  });

  afterAll(async () => {
    await testEnv.cleanup();
  });

  it("allows owner read and write across vault files, unassigned bucket, and vaultIndex", async () => {
    const aliceDb = testEnv.authenticatedContext("alice", { email: "alice@example.com", email_verified: true }).firestore();

    await assertSucceeds(getDoc(doc(aliceDb, "users/alice/classes/c1/topics/calculus/files/f1")));
    await assertSucceeds(getDoc(doc(aliceDb, "users/alice/vaultIndex/f1")));

    await assertSucceeds(
      setDoc(doc(aliceDb, "users/alice/classes/unassigned/topics/general/files/f2"), {
        id: "f2",
        title: "Loose Note",
      })
    );
    await assertSucceeds(
      setDoc(doc(aliceDb, "users/alice/vaultIndex/f2"), {
        fileId: "f2",
        classId: "unassigned",
        topicSlug: "general",
      })
    );
    await assertSucceeds(deleteDoc(doc(aliceDb, "users/alice/vaultIndex/f2")));
  });

  it("denies cross-user read, write, and delete", async () => {
    const bobDb = testEnv.authenticatedContext("bob", { email: "bob@example.com", email_verified: true }).firestore();

    await assertFails(getDoc(doc(bobDb, "users/alice/classes/c1/topics/calculus/files/f1")));
    await assertFails(getDoc(doc(bobDb, "users/alice/vaultIndex/f1")));
    await assertFails(
      setDoc(doc(bobDb, "users/alice/classes/c1/topics/calculus/files/f1"), {
        id: "f1",
        title: "Tampered",
      })
    );
    await assertFails(
      setDoc(doc(bobDb, "users/alice/vaultIndex/f99"), {
        fileId: "f99",
      })
    );
    await assertFails(deleteDoc(doc(bobDb, "users/alice/vaultIndex/f1")));
  });

  it("allows only known user collections and bounds document field maps", async () => {
    const aliceDb = testEnv.authenticatedContext("alice", { email: "alice@example.com", email_verified: true }).firestore();

    await assertSucceeds(setDoc(doc(aliceDb, "users/alice/settings/study_profile"), { profile: "standard" }));
    await assertSucceeds(setDoc(doc(aliceDb, "users/alice/materials/m1/chunks/000"), { index: 0, data: "abc" }));
    await assertFails(setDoc(doc(aliceDb, "users/alice/unknown_collection/x"), { value: true }));
    await assertFails(setDoc(doc(aliceDb, "users/alice/courses/c1/hidden/secret"), { value: true }));
    await assertFails(setDoc(doc(aliceDb, "users/alice/materials/m1/hidden/secret"), { value: true }));

    const tooManyFields = Object.fromEntries(Array.from({ length: 61 }, (_, i) => [`field${i}`, i]));
    await assertFails(setDoc(doc(aliceDb, "users/alice/settings/too_many_fields"), tooManyFields));
  });

  it("allows a user to create a permanent revocation marker, then blocks their data", async () => {
    const aliceDb = testEnv.authenticatedContext("alice", { email: "alice@example.com", email_verified: true }).firestore();
    const marker = doc(aliceDb, "revokedUsers/alice");
    // The access gate must distinguish an absent tombstone (404) from a denied read.
    // This is the normal state for every active account.
    await assertSucceeds(getDoc(marker));
    await assertSucceeds(setDoc(doc(aliceDb, "users/alice/courses/a"), { title: "Chemistry" }));
    await assertSucceeds(setDoc(marker, { revokedAt: serverTimestamp() }));
    await assertSucceeds(getDoc(marker));
    await assertFails(getDoc(doc(aliceDb, "users/alice/courses/a")));
    await assertFails(setDoc(doc(aliceDb, "users/alice/courses/b"), { title: "Biology" }));
    await assertFails(deleteDoc(marker));
    await assertFails(setDoc(marker, { revokedAt: serverTimestamp() }));
  });

  it("does not let another user inspect or create a revocation marker", async () => {
    const bobDb = testEnv.authenticatedContext("bob", { email: "bob@example.com", email_verified: true }).firestore();
    await assertFails(getDoc(doc(bobDb, "revokedUsers/alice")));
    await assertFails(setDoc(doc(bobDb, "revokedUsers/alice"), { revokedAt: serverTimestamp() }));
  });

  it("denies unauthenticated access and non-user root paths", async () => {
    const anonDb = testEnv.unauthenticatedContext().firestore();
    const aliceDb = testEnv.authenticatedContext("alice", { email: "alice@example.com", email_verified: true }).firestore();

    await assertFails(getDoc(doc(anonDb, "users/alice/classes/c1/topics/calculus/files/f1")));
    await assertFails(setDoc(doc(anonDb, "users/alice/vaultIndex/f2"), { fileId: "f2" }));
    await assertFails(getDoc(doc(aliceDb, "vaultIndex/f1")));
    await assertFails(setDoc(doc(aliceDb, "public/test"), { ok: true }));
  });
});
