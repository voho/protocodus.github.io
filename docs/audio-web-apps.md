# Audio web apps

Podcare, Samplay, and Stemmer are zero-build browser audio tools under `product/`.
Most past regressions came from re-implementing tricky browser mechanics in each
app, missing static type checks, overlapping boolean flags, and happy-path-only
tests. Reuse the shared platform modules and check every item below before
shipping a change.

## Shared platform modules

Keep shared helpers zero-dependency and DOM-safe so they run in browsers, web
workers, and Node unit tests.

- `assets/js/audio-tools.js`
  - **Keyboard guards:** `isComposingKey(event)`, `hasShortcutModifier(event, { allowAlt })`, `isEditableTarget(target, { includeInteractive })`
  - **Waveform scrubbing:** `bindWaveformScrub(paper, options)` (pointer capture hardening, orphan mouse release guard preserving synthetic `buttons: 0` drags, touch vertical-scroll passthrough, click suppression, `rAF` coalescing)
  - **EOF scrub resume:** `createScrubResumeTracker({ endGuard })` (resumes after drag-to-EOF or natural end without overriding manual mid-drag Space pause)
  - **Async lifecycle & cleanup:** `createJobQueue()`, `createJobRunner()`, `createDisposables()`
  - **WebAudio & UI:** `createAudioContext()`, `resumeAudioContext()`, `unlockAudioContext()`, `disposeAudioNode()`, `bindAudioRecovery()`, `bindShortcutsDialog()`, `formatClock()`, `showModel()`, `durationScale()`, `countToolControls()`, `track()`
- `assets/js/audio-downloads.js`
  - `audioSize()`, `audioButton()`, `fileButton()`, `downloadGroup()`, `updateDownloads()`, `sanitizeFilename()` (NFC + 255-byte UTF-8 + Windows reserved names + suffix preservation), `triggerDownload()`, `crc32()`, `createZipBlob()`
- `assets/js/crash.js`
  - `detectEnvironment()`, `crashWatch(tool)` (cross-tab Web Locks, `visibilitychange`/`pagehide`/`pageshow` mark safety)

## State modeling

Prefer explicit state enums over independent overlapping booleans (for example,
`ioState: 'idle' | 'reading' | 'saving'` instead of separate `reading`, `saving`,
and `wasSaving` flags). When one flag controls a shared helper like
`updateDownloads()`, do not reuse that flag for an unrelated mode.

## 6-point checklist

1. **Keyboard, IME, and focus**
   - Guard with `isComposingKey` (covers `isComposing` and legacy `keyCode === 229`), `hasShortcutModifier` (allow `Alt` only where needed, e.g. macOS Option-`[`/`]`), and `isEditableTarget`.
   - Ignore `event.repeat` on toggles (still call `preventDefault()` on `Space` so the page does not scroll).
   - Restore focus when a button disables, hides, cancels, or closes a dialog (`{ preventScroll: true }`, checking `isConnected && !disabled && document.activeElement === document.body`).
2. **Async tokens and `bfcache`**
   - Guard every worker/async callback with a job ID (`createJobRunner()` or `isStaleJobError()`).
   - Cancel timers, `rAF` callbacks, and active drags on `pagehide`; terminate workers and dispose resources when `!event.persisted`.
   - Recover closed or interrupted `AudioContext` instances on user gesture and visibility return.
3. **Resource disposal**
   - Pair every allocated ONNX/ORT tensor, `ReadableStream` reader, `ObjectURL`, WebAudio node, `rAF`, and `Worker` with a `try/finally` or `createDisposables()` teardown path on both success and failure.
4. **Non-48 kHz and edge inputs**
   - Never hardcode 48 kHz hop/time scaling.
   - Handle mono, stereo, uneven stereo, multi-channel (`6ch`/6.1), `0`-sample, `1`-sample, digital silence, `NaN`/`±Infinity`, and multi-chunk seams.
   - Normalize filenames to NFC with `sanitizeFilename(..., { suffix })`.
5. **Mobile and cross-browser**
   - Verify 375 px layout overflow, >=44 px touch targets, `:focus-visible`, and `prefers-contrast`.
   - Account for Safari (`Load failed`, blur/click on DOM text writes, `-webkit-user-select: all`) and Firefox (`Error in input stream`, range `autocomplete="off"`).
6. **Analytics**
   - Never send prompts, transcript text, or filenames.
   - Assert every new event or field in `tests/analytics-check.mjs`.

## Verification commands

- **Type check (JSDoc + `// @ts-check`):** `npm run typecheck`
  - Configured via `jsconfig.json` and `types/globals.d.ts` (both excluded from deployment in `.assetsignore`). Uses the local/global `tsc` binary (not pinned in `package.json`). Opt new shared/engine modules in with `// @ts-check` and add them to `jsconfig.json`.
- **Shared DSP invariants & parser fuzzing:** import `checkAudioInvariants` and `fuzzParser` from `tests/helpers/dsp-invariants.mjs` when adding or modifying DSP stages or parsers.
- **Static & unit suites:** `NODE_OPTIONS="--max-old-space-size=1536" npm run test:static`
- **Browser checks (run sequentially):**
  - `NODE_OPTIONS="--max-old-space-size=1536" node tests/podcare/browser-check.mjs`
  - `NODE_OPTIONS="--max-old-space-size=1536" node tests/stemmer/browser-check.mjs`
  - `NODE_OPTIONS="--max-old-space-size=1536" node tests/samplay/browser-check.mjs`
- **Fresh-context diff review:** run `claude -p` (without `--bare`) against `git diff` to check state interactions, error paths, and edge cases before pushing.
