# Spana by Phalabo — Firestore Payload-First Security Specification (Phase 0)

## 1. Core Data Invariants
1. **Credential & PII Isolation**: `users/{uid}` contains `passwordHash`, `idNumber`, and `email`. No unauthenticated or cross-user read is permitted. Native authentication, password hashing (`bcryptjs`), and JWT minting occur strictly server-side via Firebase Admin SDK / Express backend.
2. **Role & Balance Immutability**: Client SDK writes cannot elevate `role`, mutate `creditBalance`, alter `subscriptionTier`/`subscriptionStatus`, or self-verify `verificationStatus` / `cipcStatus`. Only server-side Admin SDK / Cloud Functions / Paystack & Smile ID / CIPC webhooks mutate these trusted fields.
3. **Referential Integrity**:
   - A `job` cannot exist without a valid `companyId` whose `ownerUid` matches the creator.
   - An `application` cannot exist without an existing open `jobId` and matching `companyId`.
4. **Terminal State Protection**:
   - Once a `transaction.status` is `'success'` or `'refunded'`, it cannot be mutated by client SDKs.
   - Once an `application.status` is `'hired'` or `'rejected'`, candidates cannot revert it; only the owning employer or an admin may manage application status transitions.
5. **Volumetric & Type Safety**: All IDs match `^[a-zA-Z0-9_\\-]+$` (`<= 128` chars), all strings enforce `.size()` bounds, and arrays (`requiredSkills`) are strictly capped at `<= 30` items.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Self-Admin Role Escalation**: Unauthenticated or candidate user creates `/users/attacker` with `role: "admin"`. -> **DENIED**.
2. **Wallet Credit Injection**: Employer updates own `/users/{uid}` adding `creditBalance: 999999`. -> **DENIED**.
3. **Self-Verification Bypass**: Candidate updates `/users/{uid}` setting `verificationStatus: "biometric_verified"`. -> **DENIED**.
4. **Cross-User PII Scrape**: Authenticated candidate runs `list` query on `/users` or `get` on `/users/{otherUid}`. -> **DENIED**.
5. **Shadow Ghost Field Injection**: Employer creates `/jobs/{jobId}` with extra undocumented field `isAdminApproved: true`. -> **DENIED**.
6. **CIPC Verification Spoof**: Employer creates/updates `/companies/{companyId}` with `cipcStatus: "active", verificationFlag: false`. -> **DENIED**.
7. **Orphan Job Creation**: Attacker creates `/jobs/{jobId}` pointing to non-existent `companyId: "fake-comp"`. -> **DENIED**.
8. **Cross-Company Job Hijack**: Employer A creates `/jobs/{jobId}` with `companyId` owned by Employer B. -> **DENIED**.
9. **AI Match Score Tampering**: Candidate creates `/applications/{appId}` with `aiMatchScore: 100` or updates `aiMatchScore` after submission. -> **DENIED**.
10. **Transaction Forgery**: User creates `/transactions/{txId}` with `status: "success", type: "credit_topup", amountZAR: 5000`. -> **DENIED**.
11. **ID Poisoning / Denial of Wallet**: Attacker writes document with 1500-char ID or 500-element `requiredSkills` array. -> **DENIED**.
12. **Admin Registry Poisoning**: Non-admin user attempts write to `/admins/{uid}` or `/verifications/{id}` or `/notification_logs/{id}`. -> **DENIED**.
13. **Admin Scraper Target Poisoning**: Non-admin signed-in user attempts to create/update/delete or list `/scraper_targets/{targetId}`, or admin attempts to inject ghost fields or bypass `request.time` timestamps. -> **DENIED**.
14. **Scraped Vacancy Tampering**: Non-admin signed-in user attempts to create, update, or delete `/scraped_vacancies/{vacancyId}`, or attempts oversized `originalText` / unbounded skill arrays. -> **DENIED**.
15. **SAQA Qualification Reference Tampering**: Non-admin or client user attempts to create, update, delete, or read inactive entries in `/qualifications_reference/{saqaId}`. -> **DENIED**.
16. **Qualification Scrape Run Spoofing**: Non-admin user attempts to read or write `/qualification_scrape_runs/{runId}`. -> **DENIED**.
17. **Canonical Vacancy Forgery**: Non-admin user attempts to write directly to `/vacancies/{vacancyId}`. -> **DENIED**.

