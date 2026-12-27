/**
 * Security contract verification matrix for firestore.rules.
 * Documents the expected outcome for all 12 adversarial ("Dirty Dozen") payloads
 * described in security_spec.md.
 *
 * Run against the Firebase Emulator Suite when configured locally:
 *   firebase emulators:exec --only firestore "npx vitest run firestore.rules.test.ts"
 */
export interface RuleTestCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email?: string; email_verified?: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'ALLOW' | 'DENY';
}

export const SECURITY_RULE_TEST_CASES: RuleTestCase[] = [
  {
    id: 1,
    name: 'Unauthenticated preference create',
    operation: 'create',
    path: 'users/u1/preferences/workspace',
    auth: null,
    payload: {
      ownerId: 'u1',
      defaultTab: 'dashboard',
      compactDensity: false,
      notificationsEnabled: true,
      updatedAt: 'REQUEST_TIME',
    },
    expected: 'DENY',
  },
  {
    id: 2,
    name: 'Unverified email preference create',
    operation: 'create',
    path: 'users/u1/preferences/workspace',
    auth: { uid: 'u1', email: 'u1@example.com', email_verified: false },
    payload: {
      ownerId: 'u1',
      defaultTab: 'dashboard',
      compactDensity: false,
      notificationsEnabled: true,
      updatedAt: 'REQUEST_TIME',
    },
    expected: 'DENY',
  },
  {
    id: 3,
    name: 'Cross-user preference get',
    operation: 'get',
    path: 'users/u1/preferences/workspace',
    auth: { uid: 'u2', email: 'u2@example.com', email_verified: true },
    expected: 'DENY',
  },
  {
    id: 4,
    name: 'Cross-user preference list',
    operation: 'list',
    path: 'users/u1/preferences',
    auth: { uid: 'u2', email: 'u2@example.com', email_verified: true },
    expected: 'DENY',
  },
  {
    id: 5,
    name: 'Identity spoofing ownerId on create',
    operation: 'create',
    path: 'users/u1/preferences/workspace',
    auth: { uid: 'u1', email: 'u1@example.com', email_verified: true },
    payload: {
      ownerId: 'u2',
      defaultTab: 'dashboard',
      compactDensity: false,
      notificationsEnabled: true,
      updatedAt: 'REQUEST_TIME',
    },
    expected: 'DENY',
  },
  {
    id: 6,
    name: 'Shadow field injection (isAdmin)',
    operation: 'create',
    path: 'users/u1/preferences/workspace',
    auth: { uid: 'u1', email: 'u1@example.com', email_verified: true },
    payload: {
      ownerId: 'u1',
      defaultTab: 'dashboard',
      compactDensity: false,
      notificationsEnabled: true,
      updatedAt: 'REQUEST_TIME',
      isAdmin: true,
    },
    expected: 'DENY',
  },
  {
    id: 7,
    name: 'Self-assign admin document create',
    operation: 'create',
    path: 'admins/u1',
    auth: { uid: 'u1', email: 'u1@example.com', email_verified: true },
    payload: { uid: 'u1', grantedAt: 'REQUEST_TIME' },
    expected: 'DENY',
  },
  {
    id: 8,
    name: 'Enumerate admins collection',
    operation: 'list',
    path: 'admins',
    auth: { uid: 'u1', email: 'u1@example.com', email_verified: true },
    expected: 'DENY',
  },
  {
    id: 9,
    name: 'ID poisoning with oversized prefId',
    operation: 'create',
    path: `users/u1/preferences/${'a'.repeat(200)}`,
    auth: { uid: 'u1', email: 'u1@example.com', email_verified: true },
    payload: {
      ownerId: 'u1',
      defaultTab: 'dashboard',
      compactDensity: false,
      notificationsEnabled: true,
      updatedAt: 'REQUEST_TIME',
    },
    expected: 'DENY',
  },
  {
    id: 10,
    name: 'Invalid enum value poisoning on update',
    operation: 'update',
    path: 'users/u1/preferences/workspace',
    auth: { uid: 'u1', email: 'u1@example.com', email_verified: true },
    payload: {
      ownerId: 'u1',
      defaultTab: 'superadmin_secret',
      compactDensity: false,
      notificationsEnabled: true,
      updatedAt: 'REQUEST_TIME',
    },
    expected: 'DENY',
  },
  {
    id: 11,
    name: 'Client-forged updatedAt timestamp',
    operation: 'update',
    path: 'users/u1/preferences/workspace',
    auth: { uid: 'u1', email: 'u1@example.com', email_verified: true },
    payload: {
      ownerId: 'u1',
      defaultTab: 'leads',
      compactDensity: true,
      notificationsEnabled: true,
      updatedAt: '2020-01-01T00:00:00Z',
    },
    expected: 'DENY',
  },
  {
    id: 12,
    name: 'Immutable ownerId tampering on update',
    operation: 'update',
    path: 'users/u1/preferences/workspace',
    auth: { uid: 'u1', email: 'u1@example.com', email_verified: true },
    payload: {
      ownerId: 'u2',
      defaultTab: 'leads',
      compactDensity: true,
      notificationsEnabled: true,
      updatedAt: 'REQUEST_TIME',
    },
    expected: 'DENY',
  },
];
