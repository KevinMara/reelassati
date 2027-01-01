# Model rollout and cost verification

Use this procedure alongside the [route register](../compliance/MODEL_PROVIDER_REGISTER.md), [release evidence](../compliance/RELEASE_EVIDENCE_TEMPLATE.md) and [incident runbook](../compliance/INCIDENT_MONITORING_RUNBOOK.md). It covers the live Sites Worker and the Vercel client.

## Select the profile

| Worker setting | Scope |
|---|---|
| `REEL_MODEL_ROLLOUT=owner` or empty | Specialist routes for the designated testing email, falling back to the operator email if the testing email is unset. Other eligible users retain previous routes. |
| `REEL_MODEL_ROLLOUT=previous` | Previous routes for new actions. Use this for an explicit rollback. |
| `REEL_MODEL_ROLLOUT=all` | Specialist profile for eligible accounts after the release decision. |
| `REEL_IMAGE_EDITS=enabled` | Permit a source-based image edit on the specialist profile. Standard new images use a separate route. |

[Eligibility](../../sites/model-policy.ts) comes from trusted account state. A prompt, project, URL or local setting cannot grant it. Operator reporting, subscriptions, the funded test account, per-action checks and the model profile are independent. Changing a rollout setting cannot add funds. Never copy credentials or raw customer content into a test report. Keep Kimi Code subscription testing off for official releases.

## What to verify

1. **Start from a known release.** Record the Worker and client source trees, public URL and relevant capability values. Inspect [model identities](../../contracts/model-plan.ts), [current voices](../../contracts/voices.ts), [video controls](../../sites/picture-generation.ts) and live endpoint eligibility. Verify the provider's actual inputs, pricing and data restrictions when the catalog changes.
2. **Quote before submission.** Compare the visible price and the accepted action with the [server contract](../../contracts/action-tariff.ts). Repeat after a profile change with an old tab. A stale contract needs a new price. Confirm subscription and top-up prices, allowances and existing balances independently.
3. **Use a private working copy.** Exercise blank Auto-edit, exact direction, saved Style, a locked track and an unsupported request. Identify the source, media hash, clip interval, speech timing, target platform, intended audience, evidence gaps and precise outcome before comparing runs. Keep publication off. Check how a late instruction, cancellation, reload, repeat request and lost response affect both the timeline and ledger.
4. **Inspect physical calls.** The owner profile uses Omni for audiovisual evidence and an eligible finished-film check, Neon for supported creative choices, and Flash for operation planning and routine text. Flash is not an audio judge. A review copy needs its own duration, audio and identity check. A few stills cannot establish continuous evidence. A narrow edit can skip the director. Flex is reserved for compatible background work. A failed operation never grants permission to switch to a different provider or model.
5. **Inspect the movie.** Reopen the project and exercise Undo and Redo. Download the MP4. Check dimensions, speech, onsets, tails, legibility, source timing and the exact brief. Compare against both a clean original and an alternate cut. Record who heard the file and what the independent reviewer actually saw. A plan or a rendered frame count alone cannot establish creative quality.
6. **Check neighboring workflows.** Run Analyzer to Optimize, both short presets, saved scripts, selected and saved voices, image generation and editing, video with and without sound, extension and supported controls. Confirm the saved asset and actual media match the order. Include error paths for malformed responses, stale selections, partial coverage and interrupted polling.

## Reconcile a run

The designated operator can download **AI costs · 7 days** from Studio status. The authenticated read-only endpoint is `GET /api/operations/my-ai-costs`. Its scope is the operator's own account. Check time and row coverage before using the report. Keep the report private.

- Group physical requests by the opaque receipt reference. Inspect stage, model, status, elapsed time, token breakdown, reported provider charge and the outcome. Include failed calls and repairs. Count a reservation only once on the user's ledger.
- An absent provider price stays unknown, even when the app released every credit. A reported zero is distinct. Check matched provider receipts where available and report incomplete linkage and missing costs separately.
- Check `efficiency.cache` by requested model and stage. Both input and cache-read counts must be present for a measurement. Compare measured requests with the total and check invalid pairs before calculating a share. A missing counter cannot establish a miss. Keep common instructions ahead of changing input for supported [prompt caching](https://openrouter.ai/docs/guides/best-practices/prompt-caching). Keep the source recording and the user's instructions intact.
- Inspect `efficiency.repeatInputs` for repeated chat inputs across distinct invocations in the same five-minute window. Matching considers the operation, stage, role, requested settings, policy version and input digest within this private report. Neither the digest nor the policy string appears in the download. Windows start with each group's earliest uncounted call. Compare the opaque call references with receipts and outcomes. Separate a deliberate second generation from an accidental repeat. A flag alone cannot establish duplicate charges, identical full prompts or potential savings.
- Separate a fresh plan from a no-cost local change, a revised plan, a cached analysis, a paid new asset and an export check. Confirm the operator balance and the user-visible price after each. A repeated request for the same result should recover the original receipt.
- Compare a fixed workload before comparing fully consumed allowances. Keep sound, resolution, clip duration, extensions, narration characters, revisions and failure rates visible in each comparison. Report both the number of usable outputs and the cost per usable output. Savings require observed costs for both cohorts.

## Release and rollback

Run `pnpm check`, `pnpm test`, `pnpm check:localization`, `node scripts/check-sfx-peaks.mjs`, scoped lint and `pnpm build`. The app type check includes the shared contract fixtures. Check both public hosts and the existing Site, then use an authenticated owner session. Retain the previous deployment and configuration. If required, restore the previous profile, reload the client, verify new quotes and reconcile pending jobs on their original route. Never replay a paid operation to work around an uncertain result. Verify provider and marking evidence separately before changing the audience.
