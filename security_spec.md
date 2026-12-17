# DreamJob Firestore Security Specification

## Data Invariants
1. **Strict Ownership & PII Isolation**: A `UserProfile` at `/users/{userId}` contains sensitive PII (`email`, `phone`, `rawCv`, `linkedin`, `github`). Only the verified authenticated owner (`request.auth.uid == userId && request.auth.token.email_verified == true`) or a verified admin may read or modify it. Listing `/users` is strictly forbidden for non-admins.
2. **Master Gate on Subcollections**: Every `UserApplication` (`/users/{userId}/applications/{appId}`) and `UserCustomJob` (`/users/{userId}/customJobs/{jobId}`) requires the parent `/users/{userId}` document to exist (`exists(...)`), and `ownerId` MUST match both `userId` and `request.auth.uid`.
3. **Strict Schema & No Shadow Fields**: Every `create` validates exact required and allowed keys (`hasAll` + `hasOnly`). Every `update` validates `isValid[Entity](incoming())`, verifies immutable fields (`ownerId`, `createdAt`, `jobId`), and constrains mutated keys via `affectedKeys().hasOnly(...)`.
4. **Bounded Volumetric Limits**: Every string field has an explicit `.size()` upper bound matching `firebase-blueprint.json`; every list (`skills`, `education`, `experience`, `projects`, `tags`) is bounded in length with element type validation; document IDs are restricted to `^[a-zA-Z0-9_\-]+$` (`<= 128` chars).
5. **Temporal Integrity**: `createdAt` must equal `request.time` on create and remain immutable on update; `updatedAt` must equal `request.time` on create and update.
6. **Terminal State Protection**: Once a `UserApplication` reaches terminal state (`Offer` or `Rejected`), only a verified admin or explicit status-reopen action is permitted according to defined transition rules; standard note/deadline edits cannot mutate `ownerId` or `jobId`.
7. **No Unverified Accounts**: All user writes require `request.auth.token.email_verified == true`.
8. **Admin-Only Site Analytics**: `/adminAnalytics/{docId}` strictly restricts `get`, `create`, and `update` to verified `isAdmin()` actors (`list` and `delete` denied), validates exact integer bounds (`>= 0`), bounded `sources` (`<= 15` keys) and `daily` (`<= 31` entries), and enforces `createdAt`/`updatedAt == request.time`.

## The "Dirty Dozen" Adversarial Payloads (All Must Return `PERMISSION_DENIED`)

1. **Cross-User PII Read**: Authenticated user `uid_attacker` calls `getDoc('/users/uid_victim')`.
2. **Blanket User Directory Scraping**: Authenticated user `uid_attacker` calls `getDocs('/users')`.
3. **Identity Spoofing on Create**: User `uid_attacker` attempts `setDoc('/users/uid_attacker', { ownerId: 'uid_victim', ... })`.
4. **Shadow Field / Privilege Escalation Injection**: User `uid_attacker` sends `{ ...validProfile, isAdmin: true, role: 'admin' }` on profile create or update.
5. **Unverified Email Admin Spoof**: Token with `email: 'arvindarigela1@gmail.com'` and `email_verified: false` attempts to read `/users/uid_victim`.
6. **Orphaned Application Write (Master Gate Bypass)**: User `uid_attacker` tries to create `/users/uid_attacker/applications/app_1` before `/users/uid_attacker` exists.
7. **ID Poisoning Attack**: User attempts to create `/users/uid_attacker/applications/../../admin$$$bad_id` or a 200-char document ID.
8. **Invalid Enum / Value Poisoning**: User updates `/users/uid_attacker/applications/app_1` with `{ status: 'HiredImmediately', updatedAt: request.time }`.
9. **Client-Forged Timestamp**: User creates a profile with `createdAt: '2020-01-01T00:00:00Z'` instead of `serverTimestamp()`.
10. **Immutable Field Tampering**: User updates `/users/uid_attacker/applications/app_1` changing `ownerId` or `createdAt`.
11. **Denial-of-Wallet Oversized Array/String**: User sends `skills` with 61 items or `rawCv` exceeding 40,000 characters.
12. **Unscoped List Query on Another User's Applications**: User `uid_attacker` runs `getDocs('/users/uid_victim/applications')`.
13. **Non-Admin Analytics Access / Tampering**: Standard user `uid_attacker` attempts `getDoc('/adminAnalytics/overview')` or `setDoc('/adminAnalytics/overview', ...)`.
