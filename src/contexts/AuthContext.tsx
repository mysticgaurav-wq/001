import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  auth,
  type ConnectionCheckStatus,
  googleProvider,
  subscribeConnectionStatus,
} from '../firebase';
import { resolveUserRole } from '../shared/rbac';
import { apiClient } from '../services/apiClient';
import { usersRepo } from '../services/firestoreRepos';
import { UserRole } from '../types/domain';

interface AuthState {
  firebaseUser: User | null;
  loading: boolean;
  signingIn: boolean;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  role: UserRole;
  authReason: string;
  serverVerified: boolean;
  connectionStatus: ConnectionCheckStatus;
  error: string | null;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [signingIn, setSigningIn] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [role, setRole] = useState<UserRole>('viewer');
  const [authReason, setAuthReason] = useState('unauthenticated');
  const [serverVerified, setServerVerified] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionCheckStatus>('checking');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return subscribeConnectionStatus(setConnectionStatus);
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setError(null);
      if (!user) {
        setFirebaseUser(null);
        setIsAdmin(false);
        setIsSuperAdmin(false);
        setRole('viewer');
        setAuthReason('unauthenticated');
        setServerVerified(false);
        setLoading(false);
        return;
      }

      setFirebaseUser(user);
      setLoading(true);
      try {
        const [adminRecord, serverAuth] = await Promise.all([
          usersRepo.getAdminRecord(user.uid),
          apiClient.verifySession().catch(() => null),
        ]);

        const rbac = resolveUserRole({
          uid: user.uid,
          email: user.email,
          emailVerified: user.emailVerified,
          adminRecordRole: adminRecord?.role ?? null,
          adminRecordActive: adminRecord?.active ?? false,
        });

        setRole(rbac.role);
        setIsAdmin(rbac.isAdmin);
        setIsSuperAdmin(rbac.isSuperAdmin);
        setAuthReason(rbac.reason);
        setServerVerified(Boolean(serverAuth?.authenticated));

        // Synchronize user profile document without ever self-assigning admin roles
        if (user.emailVerified && user.email) {
          await usersRepo
            .syncUserProfile({
              uid: user.uid,
              email: user.email,
              displayName: user.displayName || user.email.split('@')[0],
              photoUrl: user.photoURL,
              isSuperAdminBootstrap: rbac.reason === 'bootstrap_super_admin',
            })
            .catch(() => {
              // Non-blocking profile sync failure does not crash auth state
            });
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to verify administrator session.');
        setIsAdmin(false);
        setIsSuperAdmin(false);
        setRole('viewer');
      } finally {
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setError(null);
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Google sign-in could not be completed.';
      setError(message);
    } finally {
      setSigningIn(false);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    setError(null);
    await signOut(auth);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        loading,
        signingIn,
        isAdmin,
        isSuperAdmin,
        role,
        authReason,
        serverVerified,
        connectionStatus,
        error,
        signInWithGoogle,
        signOutUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
