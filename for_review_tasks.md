# Code Review Tasks

## Verification status

- `npm test` passes: 5 files, 12 tests.
- `env ASTRO_TELEMETRY_DISABLED=1 npm run build` passes.
- `env HOME=/private/tmp WRANGLER_LOG_PATH=/private/tmp/wrangler.log WRANGLER_SEND_METRICS=false npm run types:check` passes for the Worker.
- `env HOME=/private/tmp WRANGLER_LOG_PATH=/private/tmp/wrangler.log WRANGLER_SEND_METRICS=false npm run deploy:dry` passes for the Worker.

## Implemented in this pass

### 1. Add server-side generation input validation and body limits

- **Where:** `worker/worker.js`, `src/components/translator/TranslatorControls.tsx`, `src/components/translator/constants.ts`
- **Status:** Implemented.
- **What changed:** The Worker now requires JSON requests, rejects oversized generation payloads, validates the supported Gemini-style message shape, caps prompt text size, and rejects unsupported generation config fields. The UI now applies the same 12,000-character limit to bureaucratic input that plain-language input already had.
- **Follow-up tests:** Add Worker tests for oversized bodies, malformed JSON, missing `contents`, overlong text, unsupported config fields, and valid requests.

### 2. Revisit public shared-case privacy and retention

- **Where:** `worker/worker.js`, `src/components/Translator.tsx`, `src/components/translator/cases.ts`, `worker/README.md`, `docs/features/d1-case-sharing-and-cache.md`
- **Status:** Implemented.
- **What changed:** New shared cases now expire after 30 days, the create-case API returns `expiresAt`, and both modes require explicit confirmation before creating a public link. Documentation now describes expiring snapshots instead of permanent public cases.
- **Follow-up tests:** Add tests that case creation writes `expires_at`, expired cases return 404, and UI requires confirmation for both modes.

### 3. Add GitHub Actions CI

- **Where:** `.github/workflows/ci.yml`
- **Status:** Implemented.
- **What changed:** Added separate web and Worker CI jobs. The web job installs dependencies, runs tests, and builds the Astro site with telemetry disabled. The Worker job installs Worker dependencies, checks generated binding types, and validates the Worker bundle with Wrangler dry-run.
- **Follow-up:** Add deployment jobs later when Firebase and Cloudflare deployment tokens/secrets are ready.

## Remaining high priority

### 1. Add layered Worker-side abuse controls

- **Where:** `src/components/translator/rateLimit.ts:34-76`, `worker/worker.js`
- **Issue:** Client-side `localStorage` rate limiting is useful UX friction, but it is not a security control. Without authentication or a real user/session identity, a simple Worker counter can slow casual misuse but will not stop determined abuse.
- **Risk:** The public AI endpoint can still be abused through rotating IPs, distributed clients, or direct Worker calls.
- **Suggested fix:** Keep the client limit for user feedback and add layered Worker controls: restricted CORS/origin checks, strict request validation and body caps, Cloudflare WAF/rate rules for obvious bursts, provider budget ceilings/alerts, optional Turnstile for suspicious traffic, and a separate cheap throttle for `POST /cases`.
- **Tests:** Add Worker tests for validation and local throttle behavior, but treat Cloudflare WAF, Turnstile, and budget alerts as infrastructure checks.

## Medium priority

### 4. Do not expose raw provider responses from the Cloudflare AI fallback

- **Where:** `worker/worker.js:262-276`, `src/components/translator/generation.ts:73-84`
- **Issue:** The fallback response returns both normalized `candidates` and the full `cfResponse` object. The front end reads `cfResponse` too.
- **Risk:** Raw provider payloads can include extra metadata, error details, token accounting, or shape changes that leak implementation details and couple the client to provider internals.
- **Suggested fix:** Normalize all providers to one response contract at the Worker boundary, for example `{ candidates: [...] }` plus a normalized finish reason. Do not include the raw provider object in public responses.
- **Tests:** Add a unit test for fallback normalization and update front-end parsing to consume only the normalized contract.

### 5. Add Worker route tests for shared cases

- **Where:** `worker/worker.js:62-169`
- **Issue:** Shared case creation and loading contain important validation, serialization, ID generation, and D1 persistence logic, but there are no visible Worker tests.
- **Risk:** Regressions in payload validation, malformed stored JSON handling, cache headers, or ID parsing could break public links silently.
- **Suggested fix:** Add Worker tests with mocked D1 bindings for valid create/load, invalid mode, oversized payload, invalid ID, missing row, expired row, and corrupt stored JSON.
- **Tests:** Use the Worker runtime test setup preferred by the project, or isolate the route helpers enough to unit test them without a live Worker.

### 6. Make provider truncation detection consistent

- **Where:** `src/components/translator/generation.ts:82-84`, `src/components/translator/generation.ts:294-304`, `worker/worker.js:262-276`
- **Issue:** The client checks only lowercase `finish_reason === "length"`. Gemini-style responses often use different casing and field names, and the fallback currently emits `finishReason: "STOP"` inside `candidates`, which the client does not inspect.
- **Risk:** Truncated JSON may be treated as a normal response until parsing fails, producing generic fallback output instead of a targeted retry or clear error.
- **Suggested fix:** Normalize finish reasons in the Worker for both Gemini and Cloudflare AI. Treat `length`, `MAX_TOKENS`, and equivalent values as truncation.
- **Tests:** Add response parsing tests for each supported provider finish-reason shape.

### 7. Reduce prompt injection exposure in bureaucratic mode

- **Where:** `src/components/translator/generation.ts:176-203`
- **Issue:** Bureaucratic mode interpolates raw user input twice into a prompt that also carries instructions. Plain-language mode encodes the source as a JSON string and explicitly says to treat it as source text; bureaucratic mode does not use the same protection.
- **Risk:** User input can more easily override formatting rules or alter output policy, causing invalid JSON or unwanted content.
- **Suggested fix:** Encode the incident as JSON in the user prompt, remove duplicate raw interpolation, and add the same “treat as source text only” instruction used in plain-language mode.
- **Tests:** Add prompt/parse tests with inputs containing quotes, code fences, JSON fragments, and instruction-like text.

## Low priority

### 8. Replace hard-coded production Worker URL with environment configuration

- **Where:** `src/components/translator/constants.ts:66-67`, `worker/wrangler.jsonc:9-11`
- **Issue:** The front end is tied to the production Workers URL at build time.
- **Risk:** Local development, staging, and previews can accidentally call production services and write real shared cases.
- **Suggested fix:** Read the Worker URL from an Astro public environment variable with a safe local/dev fallback. Document the required env var in the README and deployment docs.
- **Tests:** Add a small config test or build-time assertion that the URL is present for production builds.

### 9. Improve loading messages for plain-language mode

- **Where:** `src/components/Translator.tsx:230-241`, `src/components/translator/PlainLanguageOutput.tsx:57-64`, `src/components/translator/constants.ts:69-85`
- **Issue:** The loading step cycles using `LOADING_MESSAGES.length` even when plain-language mode renders `PLAIN_LOADING_MESSAGES`. The modulo in `PlainLanguageOutput` prevents a crash, but the cycling cadence is uneven because the state wraps at the longer list length.
- **Risk:** Minor UX polish issue: some plain-language messages display more often than others.
- **Suggested fix:** Select the active message list based on mode before incrementing `loadingStep`.
- **Tests:** Add a component or hook test for loading-step cycling in both modes.

### 10. Add a normal lint/typecheck script

- **Where:** `package.json:5-13`
- **Issue:** The project has tests and build scripts, but no explicit lint or typecheck script.
- **Risk:** Type and style regressions may only surface during the full Astro build, making feedback slower and less targeted.
- **Suggested fix:** Add `typecheck` using Astro/TypeScript tooling and a lint setup aligned with the project style. Run these in CI together with tests.
- **Tests:** CI should run install, typecheck, test, and build.
