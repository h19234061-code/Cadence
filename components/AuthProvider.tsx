"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { auth, isFirebaseConfigured, signInWithGoogle } from "@/lib/firebase";
import { clearGeminiKey } from "@/lib/geminiKey";
import { hasDrafts, markNewSignIn, rawJob, requestJob, signInMark } from "@/lib/deviceData";

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  authError: string | null;
  isConfigured: boolean;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(auth));
  const [authError, setAuthError] = useState<string | null>(null);

  const lastUid = useRef<string | null>(null);

  useEffect(() => {
    if (!auth) {
      return;
    }

    const unsubscribe = onAuthStateChanged(
      auth,
      (nextUser) => {
        // Every open tab hears a sign-out, and each must forget its own copy of the key.
        if (lastUid.current && lastUid.current !== nextUser?.uid) clearGeminiKey();
        lastUid.current = nextUser?.uid ?? null;
        setUser(nextUser);
        setLoading(false);
      },
      (err) => {
        setAuthError(err.message);
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, []);

  const signIn = useCallback(async () => {
    if (rawJob()) {
      window.location.reload();
      return;
    }
    setAuthError(null);
    try {
      markNewSignIn();
      await signInWithGoogle();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to sign in with Google.";
      setAuthError(message);
    }
  }, []);

  const signOut = useCallback(async () => {
    setAuthError(null);
    const current = auth?.currentUser;
    if (!current) return;
    if (
      hasDrafts(current.uid) &&
      !window.confirm(
        "Unfinished study-session and mock-exam drafts in this browser, including typed answers, will be deleted.\n\nSign out?"
      )
    ) {
      return;
    }
    // DeviceGate takes over: it saves what it can, signs out and removes this browser's data.
    requestJob("signout", { uid: current.uid, mark: signInMark() });
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        authError,
        isConfigured: isFirebaseConfigured,
        signIn,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside an AuthProvider");
  }
  return ctx;
}
