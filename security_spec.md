# Firestore Security Specification (`security_spec.md`)

## 1. Data Invariants

1. **Default Deny:** Any path not explicitly matched below denies all reads and writes.
2. **Owner Isolation (Preferences):** `/users/{userId}/preferences/{prefId}` can only be read, created, updated, or deleted by the authenticated, email-verified user whose `request.auth.uid == userId`, or by a verified administrator.
3. **Document ID Hardening:** All document path variables (`userId`, `prefId`) on single-document operations must satisfy `^[a-zA-Z0-9_\-]+$` and length `1..128`.
4. **Strict Preference Shape:** Preference documents accept only `ownerId`, `defaultTab`, `compactDensity`, `notificationsEnabled`, and `updatedAt`. `ownerId` must equal `request.auth.uid` on create and is immutable on update.
5. **Temporal Integrity:** `updatedAt` must always equal `request.time`.
6. **Zero-Trust Admin Registry:** `/admins/{userId}` can never be listed, created, updated, or deleted from client SDKs; only the owning authenticated user can `get` their own marker document.
7. **Connectivity Probe:** `/test/{docId}` denies all client reads and writes (the startup probe detects offline vs reachable cleanly).
8. **No Blanket Reads:** No `allow read: if isSignedIn()` or `allow list: if isSignedIn()` exists anywhere in the ruleset.

## 2. The "Dirty Dozen" Attack Payloads

1. **Unauthenticated Create:** Anonymous/unauthenticated client creates `/users/u1/preferences/workspace`. Expected: `PERMISSION_DENIED`.
2. **Unverified Email Write:** Signed-in user with `email_verified: false` writes `/users/u1/preferences/workspace`. Expected: `PERMISSION_DENIED`.
3. **Cross-User Read (PII/Preference Leak):** User `u2` calls `get` on `/users/u1/preferences/workspace`. Expected: `PERMISSION_DENIED`.
4. **Cross-User List Scraping:** User `u2` lists `/users/u1/preferences`. Expected: `PERMISSION_DENIED`.
5. **Identity Spoofing on Create:** User `u1` creates preference with `ownerId: "u2"`. Expected: `PERMISSION_DENIED`.
6. **Shadow Field Injection:** User `u1` creates preference with extra ghost field `isAdmin: true`. Expected: `PERMISSION_DENIED`.
7. **Role Escalation via Admin Registry:** User `u1` creates `/admins/u1`. Expected: `PERMISSION_DENIED`.
8. **Admin Registry Enumeration:** User `u1` lists `/admins`. Expected: `PERMISSION_DENIED`.
9. **Path Variable Poisoning:** User `u1` writes to `/users/u1/preferences/` with a 500-char ID or invalid chars (`../bad`). Expected: `PERMISSION_DENIED`.
10. **Enum / Type Value Poisoning:** User `u1` updates `defaultTab` to `"superadmin_secret"` or `compactDensity` to `"yes"`. Expected: `PERMISSION_DENIED`.
11. **Forged Timestamp:** User `u1` writes `updatedAt: "2020-01-01T00:00:00Z"` instead of `request.time`. Expected: `PERMISSION_DENIED`.
12. **Immutable Owner Tampering:** User `u1` updates existing preference changing `ownerId` from `"u1"` to `"u2"`. Expected: `PERMISSION_DENIED`.
