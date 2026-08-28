# PDF Studio v3.0 AI Studio M3.21 — Firebase Google Drive Hosted Auth Reliability QA Report

## Scope
M3.21 uses the accepted M3.20 Firebase Google Drive Authentication Simplification ZIP as its baseline. The Node/PWA app was not rebuilt. The corrective is limited to hosted Firebase Google sign-in reliability, truthful Drive disconnect semantics, expired-token handling, shared build identity, documentation, and executable regression coverage.

## Hosted authentication design
- `www/assets/firebase-drive-auth.js` remains the default Drive authorization bridge.
- Firebase Google popup sign-in requests only `https://www.googleapis.com/auth/drive.file`.
- Google AI Studio / Cloud Run deployments do **not** automatically call `signInWithRedirect()` when popup sign-in is blocked or unsupported. Instead the user receives actionable popup guidance.
- The browser production path does not call `https://oauth2.googleapis.com/revoke`. Disconnect clears the temporary Drive access token from PDF Studio memory and preserves Firebase `currentUser`.
- The Drive client clears its own access token and cached folder authorization state on Disconnect.
- HTTP 401 clears stale Drive authorization in both in-memory layers and throws `DRIVE_AUTH_EXPIRED` with the message `Your Google Drive session expired. Reconnect Google Drive and try again.` No automatic popup or Drive retry is started from that failure path.
- No Drive access token is persisted in localStorage, IndexedDB, `.pdfstudio`, `.pdfindex`, server configuration, or PDF Studio cookies.
- Existing Drive folder lookup, fingerprint/appProperties lookup, update-in-place backup, duplicate prevention, portable validation, and lifecycle-safe restore remain unchanged.

## Configuration
The simplified M3.20 deployment contract is preserved: `FIREBASE_CONFIG_JSON` or the equivalent public `FIREBASE_*` values. `GOOGLE_DRIVE_CLIENT_ID` is not a normal deployment requirement and no OAuth client secret is used.

## M3.21 executable tests
5/5 pass:
1. TEST A — popup-blocked hosted deployment: no redirect, one popup attempt, actionable guidance, Drive disconnected.
2. TEST B — unsupported hosted environment: same safe behavior, no redirect or loop.
3. TEST C — Drive Disconnect: Firebase user preserved, both Drive tokens cleared, no production revoke fetch, UI source reports Not connected.
4. TEST D — HTTP 401: both stale tokens cleared, no background Firebase popup/retry, reconnect-required error surfaced, local index unchanged.
5. TEST E — normal popup path: `drive.file` requested, token extracted, first backup creates one file, second backup updates the same file ID, token appears only in Authorization headers, and no token persistence is introduced.

## Regression
- Accepted M3.20-and-earlier checks: **132/132 PASS** after updating only the former redirect/revoke expectations to the corrected behavior.
- New M3.21 checks: **5/5 PASS**.
- Total: **137/137 PASS**.
- `npm run lint`: PASS.
- Protected prompt boundary regression: PASS.

## Real Node/PWA runtime
The real Node server reported `PDF Studio M3.21 (3.0.0-m3.21)`. HTTP 200 was verified for `/`, `/assets/firebase-drive-auth.js`, `/assets/document-intelligence-storage.js`, `/assets/document-chat.js`, `/assets/path-measurement.js`, `/service-worker.js`, `/api/ai/status`, and `/api/config`. `/assets/build-info.js` retained `Cache-Control: no-cache`.

## Version identity
- Friendly: `M3.21`
- Package: `3.0.0-m3.21`
- PWA cache: `pdf-studio-v3.0-aistudio-m3.21`
- Document Intelligence: `m1.2`
- Document Chat: `m1.0`
- Portable Index format: `1`

## Limitations
Live Firebase/Google account authorization and live Google Drive OAuth were not performed because this runtime does not have the user's Firebase project configuration or interactive Google credentials. Hosted-auth and Drive boundaries were validated with executable mocks plus real Node/PWA route checks. No graphical browser validation is claimed.
