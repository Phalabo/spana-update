# Spana by Phalabo — Mini-ATS Technical Specification & Production Backend Architecture

> **UI Preservation Guarantee**: The existing frontend layout, visual styling, and CV builder components are strictly preserved. The only functional enhancement applied to the preview layer enables uploaded supporting documents (`SA ID` & certificates) to render inside the CV preview for **R15 (`clean_docs`)** and **R24+ (`recruit_bundle` / `candidate_verification`)** plans.

---

## 1. Native Authentication & Role-Based Access Control (RBAC)

- **Zero External Auth Dependencies**: Self-contained authentication implemented in `server/auth/nativeAuth.ts` using `bcryptjs` (12 salt rounds) and signed `HS256` JSON Web Tokens (`jsonwebtoken`, 7-day expiry, HttpOnly/SameSite `spana_auth_token` cookie + `Authorization: Bearer <token>` header).
- **Distinct Login Flows**:
  - **Candidates**: Register & log in using a validated **13-digit South African ID number** (YYMMDD date validation + Luhn checksum verification) and password (`POST /api/v1/auth/register/candidate`, `POST /api/v1/auth/login/candidate`).
  - **Employers & Admins**: Register & log in using **email and password** (`POST /api/v1/auth/register/employer`, `POST /api/v1/auth/register/admin` protected by `ADMIN_BOOTSTRAP_SECRET`, `POST /api/v1/auth/login/email`).
- **RBAC Middleware & Review Flags**:
  - `authenticateJwt` verifies the signed JWT and loads the authoritative `UserDoc` from Firestore.
  - `requireRole(...roles)` enforces `candidate`, `employer`, and `admin` route boundaries (`403 Forbidden` on mismatch).
  - Unverified profiles are initialized with `verificationStatus: 'unverified'` and `reviewFlag: true` (flagged for automated checks or admin review via `GET /api/v1/admin/flagged` & `PATCH /api/v1/admin/users/:uid/review`).

---

## 2. Normalized Firestore Database Schema & Security Rules

Provisioned on Firebase Project `gen-lang-client-0186230186` (Database ID: `ai-studio-spanabyphalabo-3422c3a3-ce50-4e8d-89db-62b305d6cab8`, blueprint in `firebase-blueprint.json`, deployed rules in `firestore.rules`).

| Collection | Primary Key | Required & Domain Fields |
|---|---|---|
| **`users`** | `uid` | `uid`, `role` (`candidate \| employer \| admin`), `idNumber`, `email`, `passwordHash`, `verificationStatus` (`unverified \| basic_verified \| biometric_verified \| flagged`), `creditBalance`, `subscriptionTier` (`none \| starter \| growth \| enterprise`), `subscriptionStatus` (`inactive \| active \| past_due \| cancelled`), `subscriptionQuota`, `reviewFlag`, `flagReason`, `createdAt`, `updatedAt` |
| **`companies`** | `companyId` | `companyId`, `ownerUid`, `registrationNumber` (CIPC e.g. `2021/123456/07`), `cipcStatus` (`pending \| active \| flagged \| deregistered`), `verificationFlag`, `directors`, `createdAt` |
| **`jobs`** | `jobId` | `jobId`, `companyId`, `ownerUid`, `title`, `description`, `requiredSkills[]`, `isFeatured`, `status` (`draft \| open \| closed \| archived`), `createdAt` |
| **`applications`** | `applicationId` | `applicationId`, `jobId`, `companyId`, `candidateId`, `resumeParsedData` (JSON), `aiMatchScore` (`0–100`), `aiMatchReasoning`, `status` (`applied \| shortlisted \| rejected \| hired`), `biometricCheckStatus`, `createdAt` |
| **`transactions`** | `transactionId` | `transactionId`, `userId`, `amountZAR`, `type` (`candidate_verification \| credit_topup \| subscription`), `paystackReference`, `status` (`pending \| success \| failed`), `timestamp` |

**Security Rules Highlights (`firestore.rules`)**:
- Default-deny catch-all (`match /{document=**} { allow read, write: if false; }`).
- Clients cannot self-escalate `role`, `verificationStatus`, `creditBalance`, `subscriptionTier`, `subscriptionStatus`, `cipcStatus`, `aiMatchScore`, or `transactions` — all financial, verification, and AI scoring writes occur exclusively server-side via Admin SDK / Cloud Functions.
- Structural verification suite (`firestore.rules.test.ts` + `@firebase/eslint-plugin-security-rules`) passes all 12 security invariants.

---

## 3. Paystack Payment & Monetization Architecture

Implemented in `server/services/paystackService.ts` and `server/routes/atsRouter.ts`:

- **Candidate Verification Pass (R24 ZAR)**: One-off flat fee (`type: 'candidate_verification'`, `amountZAR: 24`) that triggers Tier 1 Smile ID lookup upon settlement.
- **Employer Monetization**:
  - **Monthly Subscription Tiers** (`starter`: R299/10 checks, `growth`: R799/40 checks, `enterprise`: R1,999/150 checks) with `subscriptionQuota` crediting and `subscription.disable` / `invoice.payment_failed` lifecycle handling.
  - **Pay-As-You-Go Credit Wallet** (`type: 'credit_topup'`, R50–R50,000 ZAR), debited atomically (`R35` per Tier 2 Biometric Liveness check, `R25` per extra CIPC check) when bundled quota is exhausted.
- **Dedicated Paystack Webhook (`POST /api/webhooks/paystack`)**:
  - Captures exact raw HTTP request bytes via `express.json({ verify })` and validates `x-paystack-signature` using **HMAC-SHA512** (`crypto.timingSafeEqual`).
  - Enforces transaction-reference idempotency (`status !== 'success'`) and verifies settled amount `>= expectedAmountZAR` before atomically updating `users` (`creditBalance`, `subscriptionStatus`, `subscriptionQuota`) and `transactions`.

---

## 4. Tiered Verification Integrations (Smile ID & CIPC)

Implemented in `server/services/verificationService.ts`:

- **Tier 1 — Candidate Basic DHA Lookup (Smile ID `job_type: 5`)**:
  - Automatically initiated by the `transactions` `onUpdate` trigger when a candidate's **R24 Paystack transaction** transitions to `status: 'success'`.
  - Queries Smile ID against South Africa's **Department of Home Affairs (DHA)** using the candidate's 13-digit SA ID number.
- **Tier 2 — Biometric Liveness Check (Smile ID `job_type: 1`)**:
  - Triggered **exclusively when an employer shortlists a candidate** (`POST /api/v1/applications/:applicationId/shortlist`).
  - Atomically deducts `1` check from `subscriptionQuota` (if active) OR `R35 ZAR` from `creditBalance` (`402 Payment Required` if insufficient funds).
- **Employer CIPC Company & Director Check**:
  - Automatically triggered on company creation (`companies` `onCreate`) or manually via `POST /api/v1/companies/:companyId/cipc-verify`.
  - Verifies active enterprise registration and director status (`IN_BUSINESS` vs deregistered/flagged).
- **Asynchronous Verification Webhooks**:
  - `POST /api/webhooks/smile-id` (verifies HMAC-SHA256 `signature` + `timestamp`) -> updates `users.verificationStatus` to `basic_verified`, `biometric_verified`, or `flagged` (with `reviewFlag: true`).
  - `POST /api/webhooks/cipc` (verifies `x-cipc-signature` HMAC-SHA256) -> updates `companies.cipcStatus` (`verified | flagged | deregistered`) and `verificationFlag`.

---

## 5. Serverless Backend Trigger Architecture

Implemented in both **Node/Express runtime** (`server/triggers/firestoreTriggers.ts`) and **deployable Firebase Cloud Functions v2** (`functions/src/index.ts`):

| Trigger Event | Automated Action |
|---|---|
| `users` (`onCreate`) | Flags new `unverified` profiles and dispatches an admin review alert email. |
| `users` (`onUpdate`) | On `verificationStatus` transition, sends verification confirmation emails (`basic_verified` / `biometric_verified`) or admin escalation alerts (`flagged`). |
| `companies` (`onCreate`) | Initiates automated CIPC registration & director check when `cipcStatus === 'pending'`. |
| `companies` (`onUpdate`) | Emails compliance admins when `cipcStatus` becomes `flagged` or `deregistered`. |
| `transactions` (`onUpdate`) | Detects `pending -> success` on `candidate_verification` (R24) and automatically fires **Smile ID Tier 1 DHA Lookup**. |
| `applications` (`onCreate`) | Runs Gemini LLM **AI Candidate Scoring** (`gemini-4-hydrogen`) and writes `aiMatchScore` + `aiMatchReasoning`. |
| `applications` (`onUpdate`) | On transition to `shortlisted`, dispatches candidate shortlist alert & biometric prompt email. |

---

## 6. Core ATS Logic: Resume Parsing & AI Candidate Scoring

Implemented in `server/services/atsAiService.ts` using `@google/genai` (`gemini-4-hydrogen`) and `mammoth`:

- **Resume Parsing (`POST /api/v1/applications/parse-resume`)**:
  - **DOCX**: Extracts raw text cleanly with `mammoth.extractRawText({ buffer })`.
  - **PDF**: Passes raw PDF bytes directly via multimodal `inlineData` (`application/pdf`) to Gemini structured output.
  - Outputs normalized JSON (`contactInfo`, `summary`, `skills`, `workHistory[]`, `education[]`, `certifications[]`, `totalYearsExperience`) calibrated for South African qualifications (`Matric / NSC`, `NQF`, `TVET N1–N6`, `Red Seal`).
- **Automated Candidate Scoring (`scoreCandidateAgainstJob`)**:
  - Uses deterministic `ATS_SCORING_SYSTEM_INSTRUCTION` with rubric bands (`0-39`, `40-64`, `65-84`, `85-100`).
  - Evaluates `resumeParsedData` against `job.title`, `job.description`, and `job.requiredSkills`.
  - Persists normalized `aiMatchScore` (`0–100`) and evidence-backed `aiMatchReasoning` on `applications`, allowing `GET /api/v1/jobs/:jobId/applications` to return applicants auto-ranked descending by `aiMatchScore`.

---

## 7. Production Deployment Checklist

1. Configure environment secrets from `.env.example` (`GEMINI_API_KEY`, `PAYSTACK_SECRET_KEY`, `JWT_SECRET`, `ADMIN_BOOTSTRAP_SECRET`, `SMILE_ID_*`, `CIPC_*`, `SMTP_*`).
2. Attach GCP service account credentials (`GOOGLE_APPLICATION_CREDENTIALS` or Cloud Run IAM `roles/datastore.user`) so `server/db/firestoreStore.ts` writes directly to live Firestore (`ai-studio-spanabyphalabo-3422c3a3-ce50-4e8d-89db-62b305d6cab8`).
3. Deploy Firestore rules (`firestore.rules` already deployed; re-run `npm --prefix functions install && npm --prefix functions run deploy` to publish Cloud Functions v2 to `africa-south1`).
4. Register Paystack (`https://<APP_URL>/api/webhooks/paystack`), Smile ID (`https://<APP_URL>/api/webhooks/smile-id`), and CIPC (`https://<APP_URL>/api/webhooks/cipc`) webhook URLs in each provider dashboard.
