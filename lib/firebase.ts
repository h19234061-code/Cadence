import { getApp, getApps, initializeApp, type FirebaseApp } from "firebase/app";
import {
  deleteUser,
  getAuth,
  GoogleAuthProvider,
  reauthenticateWithPopup,
  signInWithPopup,
  signOut,
  type Auth,
  type UserCredential,
} from "firebase/auth";
import { getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore } from "firebase/firestore";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  databaseURL: process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID,
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.authDomain && firebaseConfig.projectId && firebaseConfig.appId
);

function getFirebaseApp(): FirebaseApp | null {
  if (!isFirebaseConfigured) {
    return null;
  }
  return getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
}

const app = getFirebaseApp();
const auth: Auth | null = app ? getAuth(app) : null;
/** Keeps data on the device, so reads work offline and queued writes survive a reload. */
function openDb(firebaseApp: FirebaseApp): Firestore {
  if (typeof window === "undefined") return getFirestore(firebaseApp);
  try {
    return initializeFirestore(firebaseApp, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    });
  } catch {
    return getFirestore(firebaseApp); // already started (hot reload)
  }
}
const db: Firestore | null = app ? openDb(app) : null;

// Regular sign-in (unchanged).
const googleProvider = new GoogleAuthProvider();
googleProvider.addScope("https://www.googleapis.com/auth/calendar.readonly");
googleProvider.setCustomParameters({
  prompt: "select_account",
});

// Used only when the person taps Sync. It asks for everything the sync reads:
// Calendar events plus Classroom courses and the student's own coursework.
const syncProvider = new GoogleAuthProvider();
syncProvider.addScope("https://www.googleapis.com/auth/calendar.readonly");
syncProvider.addScope("https://www.googleapis.com/auth/classroom.courses.readonly");
syncProvider.addScope("https://www.googleapis.com/auth/classroom.coursework.me.readonly");
syncProvider.addScope("https://www.googleapis.com/auth/classroom.announcements.readonly");
syncProvider.addScope("https://www.googleapis.com/auth/classroom.courseworkmaterials.readonly");
// Opens the files teachers attach, to match them to study guides.
syncProvider.addScope("https://www.googleapis.com/auth/drive.readonly");

type TokenResponseCarrier = { _tokenResponse?: { oauthAccessToken?: string } };

function extractAccessToken(result: UserCredential): string | null {
  const credential = GoogleAuthProvider.credentialFromResult(result);
  return (
    credential?.accessToken ??
    (result as unknown as TokenResponseCarrier)._tokenResponse?.oauthAccessToken ??
    null
  );
}

/**
 * Triggers Firebase Google Sign-In via popup and captures the Google OAuth Access Token for Calendar / Classroom sync.
 */
export async function signInWithGoogle(): Promise<{ userCredential: UserCredential; accessToken: string | null }> {
  if (!auth) {
    throw new Error("Firebase Auth is not initialized. Check your .env.local Firebase configuration.");
  }
  const result = await signInWithPopup(auth, googleProvider);
  return { userCredential: result, accessToken: extractAccessToken(result) };
}

/**
 * Re-authorizes the same Google account for Calendar + Classroom access when syncing.
 * Passing the person's email as a login hint skips the account chooser, so the
 * Google window usually opens and closes by itself.
 */
export async function signInForGoogleSync(
  loginHint?: string
): Promise<{ userCredential: UserCredential; accessToken: string | null }> {
  if (!auth) {
    throw new Error("Firebase Auth is not initialized. Check your .env.local Firebase configuration.");
  }
  syncProvider.setCustomParameters(
    loginHint ? { login_hint: loginHint } : { prompt: "select_account" }
  );
  const result = await signInWithPopup(auth, syncProvider);
  return { userCredential: result, accessToken: extractAccessToken(result) };
}

/**
 * Asks the person to confirm with Google again. Firebase requires a recent sign-in
 * before it will delete an account, and it stops anyone else from deleting yours.
 */
export async function reauthenticateForDeletion(loginHint?: string): Promise<void> {
  if (!auth?.currentUser) {
    throw new Error("Not signed in.");
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters(loginHint ? { login_hint: loginHint } : {});
  await reauthenticateWithPopup(auth.currentUser, provider);
}

/** Removes the person's sign-in record from Firebase Auth. */
export async function deleteCurrentAuthUser(): Promise<void> {
  if (!auth?.currentUser) return;
  await deleteUser(auth.currentUser);
}

/**
 * Signs out the currently authenticated Firebase user.
 */
export async function signOutUser(): Promise<void> {
  if (!auth) {
    return;
  }
  await signOut(auth);
}

export { app, auth, db, googleProvider };

/** The permissions Sync asks for, shared with the automatic-sync connection. */
export const syncScopes = (): string[] => syncProvider.getScopes();
