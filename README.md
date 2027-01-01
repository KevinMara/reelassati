# REELassati

REELassati is an editing-first workspace for professional short-form content.
It keeps manual timeline control and AI assistance in the same reviewable
project: upload footage, edit clips, inspect proposed changes, manage captions
and versions, direct generated shots, and prepare publication without hiding
the decisions from the creator.

## Product surfaces

- **Studio** — persistent projects, private uploads, four-track timeline,
  clip controls, transcript editing, reviewable AI edit plans, revisions, and
  structural preflight.
- **Prompt Director** — video generation with source controls, continuity,
  duration checks, quoting and job recovery.
- **Script, Analyze, Voice, Interview** — script development, audiovisual
  review, short selection, hosted and local transcription, and narration by
  selected voice. See the [route register](docs/compliance/MODEL_PROVIDER_REGISTER.md).
- **Library and Brand DNA** — durable media, scripts, motion/caption defaults,
  audience, and voice.
- **Publishing** — Zernio profile/account connection, scheduling, and
  provider-confirmed submissions, durable delivery intents, and lifecycle
  reconciliation back into the workspace.

The interface deliberately avoids fabricated analytics, follower counts,
testimonials, and “AI completed” states. When a provider is not configured, the
product reports the exact missing capability.

## Runtime architecture

- React 19, TypeScript, Vite, Tailwind, and Framer Motion.
- A Cloudflare-compatible Sites Worker in `sites/server.ts`.
- D1 for owner-scoped workspace documents, asset metadata, jobs, and publishing
  profiles. Workspace writes use compare-and-swap revisions so one browser
  cannot silently overwrite another.
- R2 for uploaded and generated media.
- The authenticated workspace owner is resolved server-side from
  `oai-authenticated-user-email`; browser-provided user IDs are never trusted.
- Provider keys remain server-only hosted variables.
- Video jobs are registered before provider submission, resume by stable
  request ID, and finalize into deterministic R2 keys under a D1 lease.
- Publishing uses a durable outbox plus Zernio's request identifier, stores the
  exact provider payload for safe in-window recovery, resolves duplicate
  conflicts back to the original post, and refreshes scheduled, published,
  partial, and failed provider states.

The original Node/PostgreSQL API is retained in `legacy-api/` as historical
source, outside Vercel's reserved root `api/` function directory, while the
Sites deployment uses the Worker-native API. New product work should target
`sites/server.ts`, `contracts/workspace.ts`, and `src/lib/platform-api.ts`.

## Compliance governance

The durable EU AI Act control matrix, protected architecture invariants,
provider register, change-review checklist, and incident runbook are indexed in
[`docs/compliance/README.md`](docs/compliance/README.md). Read that index before
changing any AI, export, publishing, upload, navigation, or Studio-entry flow.
These records define controls and open release gates; they are not evidence that
the current source or deployment is certified, fully compliant, or publicly
launch-ready.

## Hosted variables

Required for AI creation:

```text
OPENROUTER_API_KEY
```

The [model rollout](docs/qa/MODEL_ROLLOUT.md) controls new requests with
`REEL_MODEL_ROLLOUT=owner`, `previous` or `all`. Start in the owner cohort.
An existing active subscription or the authorized test account and a
sufficient balance are still required for paid requests. Source image
editing requires the specialist profile and `REEL_IMAGE_EDITS=enabled`.

The historical Kimi subscription test can temporarily replace eligible
default text calls for the test owner on the previous profile.

```text
KIMI_TEST_MODE=enabled
KIMI_CODE_API_KEY
KIMI_CODE_MODEL=k3-256k
```

This switch does not replace OpenRouter globally. Analysis, transcription,
speech, and video generation continue to use their configured OpenRouter
models. `KIMI_TEST_OWNER_EMAIL` must identify the single test owner. Leave
`KIMI_TEST_MODE` disabled for the official product route.

Required for platform-owned AI provenance and operator authorization:

```text
AI_PROVENANCE_SIGNING_KEY
AI_PROVENANCE_SIGNING_KEY_ID
COMPLIANCE_OPERATOR_OWNER_EMAIL
```

Keep historical verification material in
`AI_PROVENANCE_VERIFICATION_KEYS_JSON` when rotating the active signing key;
otherwise older legitimate marks become unverifiable. Never expose any signing
or verification key to client code.

The public-release checkpoint also reads the following evidence statuses:

```text
AI_MARKING_VALIDATION_STATUS
AI_PROVIDER_EVIDENCE_STATUS
AI_LEGAL_REVIEW_STATUS
AI_INCIDENT_OPERATIONS_STATUS
AI_PROVENANCE_LIFECYCLE_STATUS
```

Treat each as `pending` until the corresponding evidence package has actually
been reviewed and approved. Do not set a status to `verified` merely to remove
a UI blocker; the required evidence and accountable reviewer are defined in
`docs/compliance/CONTROL_MATRIX.md` and `docs/compliance/README.md`.

Required for social publishing:

```text
ZERNIO_API_KEY
```

Required for subscriptions, invoices, monthly credit renewals, and top-ups:

```text
STRIPE_SECRET_KEY
STRIPE_WEBHOOK_SECRET
STRIPE_PRICE_IDS_JSON
STRIPE_ACCOUNT_ID
STRIPE_PORTAL_CONFIGURATION_ID
STRIPE_TAX_MODE=automatic
PUBLIC_APP_URL=https://www.reelassati.app
```

Point the Stripe webhook at `/api/billing/stripe-webhook` and subscribe it to
Checkout Session, Invoice, and Customer Subscription events. Plan credits reset
monthly; top-up and referral credits roll over. Keep all Stripe secrets and
Price IDs in the hosted backend environment, never in `VITE_*` variables.
Create the EUR Prices with inclusive tax behavior so the public €19/€59/€149
monthly prices, €190/€590/€1,490 annual prices, and €9/€17/€39 top-ups remain
the customer-facing totals where VAT applies. Stripe Tax and valid business tax
IDs can then apply the correct jurisdiction-specific treatment at Checkout.

`node scripts/configure-stripe.mjs` previews the exact catalog without touching
Stripe. With an authorized restricted setup key and `STRIPE_ACCOUNT_ID` in the
environment, `node scripts/configure-stripe.mjs --apply --out stripe.env.local`
provisions the six subscription prices, three top-up prices, customer portal
and webhook. It saves configuration and the signing secret into an exclusive
0600 file, never stdout. Install these settings in the backend environment,
alongside a separate restricted runtime key. Re-running reuses owned resources;
an existing webhook requires its original signing secret. No customer is charged
and no tax registration or business identity is created by this script.

Runtime key access: read Account, Prices, Tax Settings and Tax Registrations;
write Customers, Checkout Sessions and Billing Portal Sessions; read Billing
Portal Configurations and Subscriptions. The setup key additionally needs write
Products, Prices, Billing Portal Configurations and Webhook Endpoints. Keep
setup credentials out of the running app. Both `rk_` and `sk_` keys are accepted;
restricted keys are preferred.

The owner operations page reports actual account, tax and catalog readiness.
Automatic tax requires an active registration recorded in Stripe and active
tax settings. A registration must represent an existing legal registration;
the script never creates one. `not_collecting` is an explicit operator choice
only after determining that tax should not be collected. Checkout remains
unavailable until all readiness checks pass. Customer cancellation remains
accessible independently of readiness for new purchases.

Recommended webhook verification hardening:

```text
OPENROUTER_WEBHOOK_SECRET
```

Configure the same value in the OpenRouter workspace webhook settings. Video
callbacks are also bound to an installation-specific capability token; polling
remains the recovery path if a callback is delayed.

The previous profile reads these controls for supported routes.

```text
OPENROUTER_TEXT_MODEL
OPENROUTER_ANALYSIS_MODEL
OPENROUTER_TREND_MODEL
OPENROUTER_IMAGE_MODEL
OPENROUTER_VIDEO_MODEL
OPENROUTER_CONTINUITY_VIDEO_MODEL
```

[Voice IDs](contracts/voices.ts) determine narration routing. Hosted
transcription uses the active profile. The Worker selects edit models.

Never commit credentials. Keys found in old conversations should be rotated
before use.

## Persistence and recovery

- Workspace saves are revisioned per owner and brand. A snapshot fits at most
  16,000,000 uncompressed bytes and 1,900,000 stored bytes. Larger snapshots
  use compression while retaining the profile and brand kit fields.
- The client queues saves, blocks mutation until the initial server load
  succeeds, and exposes retry, reload, and JSON backup controls after a
  conflict or connectivity failure.
- Uploads are owner-scoped. [Large files](contracts/uploads.ts) use resumable
  multipart uploads above 32 MiB with 16 MiB parts.
- Direct AI media requests are limited to 24 MiB. A separate verified review
  copy can cover a larger recording. Check its provenance, duration and audio.
  The original remains the media used to edit and export.
- Asset downloads use private cache headers, byte ranges, `nosniff`, and a
  sandbox content policy.

## Local development

```bash
pnpm install
pnpm dev
```

Quality gates:

```bash
pnpm check
pnpm lint
pnpm test
pnpm build
```

Generate the Sites/D1 migration after changing `db/sites-schema.ts`:

```bash
pnpm db:sites:generate
```

Generated migrations live in `drizzle/` and are packaged into
`dist/.openai/drizzle`.

## Rendering boundary

The hosted Studio saves an editable timeline and edit brief. Browser
[rendering](src/lib/render-video.ts) uses local source files, WebCodecs and
the bundled FFmpeg engine. A rendered MP4, a completed download, a saved
Library asset and a returned AI movie review each have separate success
conditions. Inspect the actual downloaded file and its audio. The Sites
Worker handles request validation, provenance, quotes and storage.
