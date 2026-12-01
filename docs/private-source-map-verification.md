# Offline source-map verification

Issue #199 tracks five historical syntax groups whose causes remain unconfirmed. This procedure prepares evidence for a future private mapping integration; it does not configure Sentry, upload artifacts, add a release to browser events, or identify a historical event.

Vite's `hidden` option omits source-map comments but still emits map files. The production image serves the entire `dist` directory, so never put a hidden-map build there or inside the Docker build context. See [Vite build options](https://vite.dev/config/build-options#build-sourcemap).

From a clean, immutable checkout with frozen dependencies, first create the normal deployment build. Use the exact output destined for deployment as `dist`, not an assumed equivalent rebuild. Create a private temporary directory outside the repository with restricted permissions, then build maps there:

```sh
umask 077
private_build="$(mktemp -d)"
yarn build
yarn vite build --sourcemap hidden --outDir "$private_build"
python3 .scripts/verify_private_maps.py dist "$private_build"
```

The verifier resolves the three root paths first, then rejects links encountered inside either build tree, a private build inside or containing the repository, extra maps, changed script names, changed script bytes, actual source-map directives in served JavaScript, CSS, or executable inline HTML scripts, and invalid private JavaScript maps. The verifier uses the [source-map-js consumer](https://github.com/7rulnik/source-map-js) to decode original mappings, check every generated position (including generated-only segments) against the associated script, and check original positions when sourcesContent is available, and require at least one original position. Lines are one-based and columns are zero-based UTF-16 offsets; end-of-line columns are valid. This does not prove that a position resolves to the expected original source.
The supported build scope is Vite's lowercase .js files, plus CSS and script elements in regular served .html/.htm files for directive detection. Alternative .mjs/.cjs or case-variant JavaScript extensions are rejected in either build tree, as are public .map/.sourcemap variants regardless of case. The HTML scan recognizes executable inline scripts, not JSON data blocks or strings containing comment-like text. This is not a general HTML sanitizer or a guarantee about arbitrary file formats, encoded/compressed sidecars, server headers, or resources fetched outside the supplied tree. It fails closed for mapless scripts unless their path and content hash match the exact outputs in `QUALIFIED_MAPLESS`. That list is an inspection record for this Vite 8 build, not a claim that those files have source mappings. Changes to dependencies or the build can change the list: inspect each new mapless asset before updating it, or leave verification failing.

The observed 17 mapless files comprise 16 generated import/re-export wrappers and one Rolldown runtime helper containing executable code. Vite emits no original-source map for any of them. An optional generated-source map for the runtime helper is described below; it does not map to application or Rolldown source. Qualifying their byte identity does not establish complete mapping coverage.

The manifest records SHA-256 hashes of each relative asset path, asset bytes and corresponding map; a null map hash denotes an explicitly qualified mapless script. Hashing paths prevents a sensitive filename from being printed. To match a known public asset path, hash its UTF-8 relative path locally and compare its hash. Treat the map directory as sensitive source material, keep it private, and delete it when no longer needed. Do not include the private directory in deployment or CI artifacts without a separately approved private storage process.

Matching bytes and the decoded position checks are necessary but do not prove the positions resolve correctly, that a deployment serves these bytes, or that a particular Sentry event references them. Record the actual image digest, commit, environment and served asset hashes alongside any release receipt. Qualify a known generated position against its source, and check each unmapped script before relying on mapping coverage. Sentry matching, private upload and a synthetic production event require separate authorization. [Sentry's troubleshooting guide](https://docs.sentry.io/platforms/javascript/sourcemaps/troubleshooting_js/) describes artifact matching and why uploads do not retroactively map earlier events.

The CDN loader initializes before the application module on clean URLs and after callback cleanup on SSO URLs. Normal builds leave that ordering and all event collection unchanged; the offline preview below is never installed by the normal build. Existing static handled-failure reports are not proof that automatic SDK events are scrubbed; release/environment attribution and whole-event privacy validation remain open work.

## Optional generated-runtime map

Rolldown 1.2.16 generates the runtime helper during bundling. A second build with minification disabled produces a readable **generated** helper, but Vite emits no map for it either. The offline helper below uses that same version of Rolldown to minify the generated helper and retain the minifier's map only if the output is byte-identical to the actual deployment helper. It refuses other Rolldown versions, mismatched bytes, existing output files, and output inside the repository or deployment tree. It creates the private file with mode 0600; protect the containing directory as well. The map contains the readable generated runtime as source content, so treat it as private.

```sh
umask 077
unminified_build="$(mktemp -d)"
yarn vite build --sourcemap hidden --minify false --outDir "$unminified_build"
node .scripts/prepare_runtime_debug_map.mjs \
  dist/assets/rolldown-runtime-BCiCTKAo.js \
  "$unminified_build"/assets/rolldown-runtime-*.js \
  "$private_build"/assets/rolldown-runtime-BCiCTKAo.js.map
```

The names above identify the inspected build and must be replaced for a different build. For the inspected helper, the generated line 1, column 1052 resolves to line 43, column 1 of its readable generated runtime. This is a map of a verified minifier transformation, **not** a map to Rolldown's original source or to an application call site. It does not attribute historical events, prove complete source coverage, or authorize a private upload. If exact bytes or version differ, the command fails without creating a map; do not substitute a similar build. Keep the remaining wrapper exceptions explicit.

## Offline event adapter and candidate identity

`src/jsx/library/sentryEventPrivacy.js` contains an opt-in adapter for the documented `sentryOnLoad` initialization hook. Normal builds have it **off**. The isolated HTML preview below uses the actual loader call sites but cannot enable production diagnostics. Its `beforeSend` constructs a new error event from a small allowlist: approved same-origin built-script filenames, line and column, exception type, level, event ID, timestamp, and static handled-failure labels. Unknown messages, arbitrary tags, request data, user data, breadcrumbs, DOM/storage and frame variables are omitted. The adapter preserves the bundle-startup diagnostic and the existing static handled-failure groups. Unapproved or third-party frames are omitted. It is a candidate with diagnostic tradeoffs: arbitrary error messages and function names are deliberately lost, and an error with neither an approved frame nor a recognized static failure label is dropped by both the event hook and the transport.

To produce its candidate configuration, first review the script paths from the actual deploy tree and save an exact JSON array of relative paths to a private file. The next command **prints those reviewed paths**, so never approve paths containing secrets. Its other output is the validated commit, environment, origin, and a SHA-256 of canonical sorted `[path, script SHA-256]` pairs. The digest identifies the JavaScript set, not the HTML, CSS, other assets, image digest, or an entire deployment. The input requires a canonical lowercase HTTP(S) origin (no slash or explicit default port) and at most 10,000 unique script paths. Without receipt evidence the output is explicitly an unqualified-candidate. The configuration is under the config key, not the top-level evidence envelope.

```sh
python3 .scripts/create_offline_sentry_config.py dist "$private_build" \
  --approved-assets /private/reviewed-script-paths.json \
  --commit "$full_source_commit" --environment staging --origin https://blog.example
```

For offline qualification, add --build-receipt, --image-digest and --platform together. The version-1 JSON receipt contains version, commit, environment, image_digest, platform and scripts. Each scripts entry contains path, sha256 and map_sha256 (null only for a verified mapless script). The verifier compares the full sorted set, including map hashes, to the actual input trees and rejects any mismatch. Candidate identity changes when any byte hash or path changes. A matching receipt yields build-qualified-candidate, not a verified deployment. A local JSON file does not authenticate its own claims.

The authoritative producer for future activation is the existing CI/deploy path: use the build job's immutable digest and OCI source revision label, resolve the selected platform manifest where the digest identifies an index, and derive the full path/hash set from that exact image's /app tree. Record the private map evidence only after exact byte matching. Feed that protected CI receipt and independently selected image/platform to the offline qualifier; a hand-written receipt or a separately rebuilt image is not deployment proof. Extend the existing deploy_blog.py entry verification to compare served HTML's entry and every approved script's public response bytes with the same candidate image set. Keep that deployment receipt separate and qualify a known generated position privately before enabling upload. This PR neither generates production receipts nor changes the deploy path.

Both existing loader paths were exercised using Vite-built HTML with one added standalone fixture script before the existing inline loader, the real built entry URL, and an intercepted SDK. This part of the harness does not enable the adapter in the shipped page. Before any activation, requalify the exact CDN loader and SDK initialization if either digest changes, configure the hook before **either** loader insertion while retaining callback gating and early parse-error capture, and verify that the identity comes from the actual release artifact. The candidate transport reconstructs only sanitized error-event items and drops session, transaction, Replay, attachment and unknown items. Automatic session tracking, client reports, tracing and Replay sampling are disabled in this opt-in configuration. The exact currently deployed loader and its enabled-by-default tracing and Replay behavior have offline coverage below. Any different integrations and server-derived IP handling require separate qualification. No upload, production test event, or service configuration change is part of this procedure.

### Offline SDK and early errors

On 2026-12-01 the public blog returned HTML when requested with a browser user-agent and `Accept: text/html,application/xhtml+xml`. Its project CDN loader URL matched the URL in the built HTML. The exact loader and its public browser bundle both returned HTTP 200 from dev. The loader requested [the Sentry 7.120.4 tracing and Replay bundle](https://browser.sentry-cdn.com/7.120.4/bundle.tracing.replay.min.js), and Chromium confirmed SDK version 7.120.4. The loader defaults to nonzero tracing and both Replay sampling rates. The fixture verifies that the candidate explicitly sets all three to zero and installs neither integration.

| Independently fetched file                 |   Bytes | SHA-256                                                            |
| ------------------------------------------ | ------: | ------------------------------------------------------------------ |
| Project loader, referenced in `index.html` |   3,101 | `268a7dd0242b59d221991472adb88c60acc8caf7f2972e2fb38573bd842cf026` |
| Referenced public SDK bundle               | 228,574 | `c64569818823dcea0e2b4d1f52e408858bd75322f3066eb7fb0bc9435d542097` |

To reproduce from a clean development checkout, inspect the first-party `index.html` and the live document's exact project loader script URL without copying project identifiers to logs. Save the public loader and public bundle as `loader.js` and `sdk.js` in a private directory outside the checkout. Do not save them in Git or pass a Sentry token. For this qualification the loader response bytes matched with or without a blog Referer. Then run:

```sh
yarn build
SENTRY_CDN_FIXTURE=/private/cdn-bytes PLAYWRIGHT_MODULE=/absolute/playwright/index.mjs \
  CHROME_PATH=/absolute/chromium node .scripts/qualify_sentry_sdk.mjs
```

The test rejects any changed fixture bytes, serves the exact loader, and appends instrumentation to the exact SDK response. All browser requests are fulfilled from fixtures or aborted, service workers are blocked, and Chromium's DNS resolution is disabled as a second guard. The historical official `@sentry/browser@7.120.4` package-only mode remains available via `SDK_ENTRY`; validate its published tarball integrity before running it. Neither mode sends telemetry to Sentry.

A delayed-SDK negative control reproduces a module parse error before SDK initialization: the existing static startup fallback is emitted but the syntax exception is missed. The separate opt-in `sentryEarlyErrorBuffer.js` can retain a bounded number of distinct approved asset locations and static error types without raw messages or URL parameters; its caller must establish a callback-free URL before installation, stop it before SDK initialization, then flush once. This fixture intercepts the entry response to deterministically control parse failure or a successful entry, exercises the actual callback cleanup helper, preserves exactly one approved syntax location with delayed SDK, and also covers no false startup fallback, late/blocked SDK, callback parse failure, failed cleanup and duplicate loader callback invocation. The SDK code lives in a separate intercepted response and never executes before the gate. See sentryOfflineBootstrap.js for the candidate lifecycle contract; a future production loader must skip insertion if arming fails and stop the buffer on loader failure. Normal output leaves both helpers off. The public deployment's entry asset was different from the candidate build's entry asset, so sharing a loader does not establish build or release identity. This fixture qualifies initialization and client-side privacy with the actual loader bytes, not server-side handling, map-upload or a production event. Historical events remain unattributed.

### Default-off preview through the actual application entry

The renderer replaces the inert HTML marker in a **separate output file**, before the early loader block. The ordinary loader and the actual bundled post-SSO loader refuse to insert the CDN script if the preview cannot arm. This leaves the normal build and Docker/CD configuration unchanged. Preview mode is limited to staging/development receipts and localhost or reserved testing names (`.example`, `.test`, `.invalid`). The preview checks the browser origin again and sends only to the fixed inert `sentry.invalid` test recipient. It is not a deployed mode or a live Sentry test. Run it only in an intercepted browser without external network.

The renderer requires a build-qualified receipt and rehashes the exact public JS set against the approved configuration; a local receipt is not proof of provenance. It rejects extra/malformed script paths, public map files, and symbolic links in the tree. It does not modify the normal build or overwrite an existing output:

```sh
node .scripts/render_sentry_candidate.mjs dist /private/build-qualified-config.json /private/preview-index.html
SENTRY_CDN_FIXTURE=/private/cdn-bytes PLAYWRIGHT_MODULE=/absolute/playwright/index.mjs \
  CHROME_PATH=/absolute/chromium node .scripts/qualify_sentry_candidate_browser.mjs
```

The second command builds the preview HTML in memory using a local test receipt, serves the real Vite assets, and intercepts all requests. It compares the default-off behavior with opt-in clean and callback startup, failed cleanup, failed first-stage loader, failed transport initialization, and parse faults before the CDN loader or while its second-stage script is loading. Each controlled parse fault produced one sanitized source coordinate, not duplicate error reports. A transport failure used to let the real loader initialize its unguarded fallback; the guard now leaves no SDK client and no telemetry. The exact loader/bundle digests qualify only the intercepted fixture; they do not pin future browser downloads for a live rollout.

Rollback is to discard the preview HTML and serve the untouched normal build. A real rollout still needs a protected receipt linked to the shipped image and public artifact bytes, approved production activation and private map upload, and one fresh test event confirming server-side privacy and original-source mapping. The preview does not close #199 or reattribute history.
