import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/documents',
];

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
export const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();
for (const scope of WORKSPACE_SCOPES) {
  googleProvider.addScope(scope);
}
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

// Strict in-memory storage for OAuth access token (never localStorage/sessionStorage)
let cachedWorkspaceAccessToken: string | null = null;
let isSigningIn = false;

function formatFirebaseAuthError(error: unknown): Error {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return new Error('Sign-in was cancelled before completion. Click Sign in with Google to try again.');
  }
  if (code === 'auth/popup-blocked') {
    return new Error('Your browser blocked the Google sign-in popup. Please allow popups for this site and try again.');
  }
  if (code === 'auth/network-request-failed') {
    return new Error('Network connection interrupted during sign-in. Check your connection and try again.');
  }
  if (code === 'auth/unauthorized-domain') {
    return new Error('This preview domain is not yet authorized for Google sign-in.');
  }
  if (error instanceof Error) {
    return error;
  }
  return new Error('Google sign-in could not be completed. Please try again.');
}

export function initAuth(
  onUserChanged: (user: User | null, hasWorkspaceToken: boolean) => void
) {
  return onAuthStateChanged(auth, (user) => {
    if (!user) {
      cachedWorkspaceAccessToken = null;
      onUserChanged(null, false);
      return;
    }
    if (!isSigningIn) {
      onUserChanged(user, Boolean(cachedWorkspaceAccessToken));
    }
  });
}

export async function googleSignIn(): Promise<{
  user: User;
  accessToken: string | null;
}> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, googleProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    cachedWorkspaceAccessToken = credential?.accessToken ?? null;
    return {
      user: result.user,
      accessToken: cachedWorkspaceAccessToken,
    };
  } catch (error) {
    throw formatFirebaseAuthError(error);
  } finally {
    isSigningIn = false;
  }
}

export async function refreshWorkspaceAccessToken(): Promise<string> {
  const { accessToken } = await googleSignIn();
  if (!accessToken) {
    throw new Error(
      'Unable to obtain Google Workspace authorization token. Please try signing in again.'
    );
  }
  return accessToken;
}

export function getWorkspaceAccessToken(): string | null {
  return cachedWorkspaceAccessToken;
}

export async function getFirebaseIdToken(forceRefresh = false): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('You must be signed in to access SiteCheck AI.');
  }
  return user.getIdToken(forceRefresh);
}

export async function logout(): Promise<void> {
  cachedWorkspaceAccessToken = null;
  await auth.signOut();
}
