import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db } from './firebase.ts';
import { handleFirestoreError, OperationType } from './firestore-errors.ts';

export const ALLOWED_DEFAULT_TABS = [
  'dashboard',
  'leads',
  'visits',
  'enquiries',
  'quotations',
  'followups',
  'calls',
  'reports',
] as const;

export type AllowedDefaultTab = (typeof ALLOWED_DEFAULT_TABS)[number];

const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
const MAX_ID_LENGTH = 128;

export interface WorkspacePreferences {
  ownerId: string;
  defaultTab: AllowedDefaultTab;
  compactDensity: boolean;
  notificationsEnabled: boolean;
  updatedAt?: unknown;
}

function isValidUid(uid: string): boolean {
  return uid.length > 0 && uid.length <= MAX_ID_LENGTH && ID_PATTERN.test(uid);
}

function sanitizeTab(tab: string): AllowedDefaultTab {
  return (ALLOWED_DEFAULT_TABS as readonly string[]).includes(tab)
    ? (tab as AllowedDefaultTab)
    : 'dashboard';
}

export async function loadWorkspacePreferences(): Promise<WorkspacePreferences | null> {
  const user = auth.currentUser;
  if (!user || !isValidUid(user.uid)) return null;

  const path = `users/${user.uid}/preferences/workspace`;
  try {
    const snap = await getDoc(doc(db, 'users', user.uid, 'preferences', 'workspace'));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      ownerId: String(data.ownerId || user.uid),
      defaultTab: sanitizeTab(String(data.defaultTab || 'dashboard')),
      compactDensity: Boolean(data.compactDensity),
      notificationsEnabled: Boolean(data.notificationsEnabled),
      updatedAt: data.updatedAt,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveWorkspacePreferences(input: {
  defaultTab: AllowedDefaultTab;
  compactDensity: boolean;
  notificationsEnabled: boolean;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user || !isValidUid(user.uid)) {
    throw new Error('Sign in with Google Workspace to sync preferences with Firebase.');
  }

  const ref = doc(db, 'users', user.uid, 'preferences', 'workspace');
  const path = `users/${user.uid}/preferences/workspace`;
  const payload = {
    ownerId: user.uid,
    defaultTab: sanitizeTab(input.defaultTab),
    compactDensity: Boolean(input.compactDensity),
    notificationsEnabled: Boolean(input.notificationsEnabled),
    updatedAt: serverTimestamp(),
  };

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        defaultTab: payload.defaultTab,
        compactDensity: payload.compactDensity,
        notificationsEnabled: payload.notificationsEnabled,
        updatedAt: payload.updatedAt,
      });
    } else {
      await setDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, existingOperationType(error), path);
  }
}

function existingOperationType(_error: unknown): OperationType {
  return OperationType.WRITE;
}
