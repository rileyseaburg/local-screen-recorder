# Local Screen Recorder

A local-first **Chrome / Edge extension**: open a floating recorder on the current webpage, capture screen/audio, redact sensitive areas locally with solid boxes and moving keyframes, then upload a reviewed copy to your own MinIO/CDN. No accounts, analytics, third-party recording service, or storage credentials in the extension.

## License

Project code is available under the [MIT License](LICENSE), copyright 2026 Riley Seaburg.
Bundled third-party libraries retain their own licenses and notices under `extension/vendor/`.
The descriptive project name does not imply affiliation with another recording product.
Existing internal storage identifiers are retained for compatibility with earlier installations.

## How it works

```text
Screen + microphone → MediaRecorder → local IndexedDB chunks
                                             ↓ Upload & share
                               authenticated Node upload server
                                             ↓ streaming S3 upload
                               http://192.168.50.223:9000
                                             ↓
          https://cdn.spotlessbinco.com/cdn.spotlessbinco.com/videos/<uuid>.mp4
```

The toolbar icon opens a draggable **floating panel on the current webpage**. A separate workspace tab owns the recording so closing the panel or navigating the captured page does not destroy saved chunks. Native screen/microphone prompts may briefly focus the workspace; after capture starts, the browser returns to the original page. Keep the workspace and browser open while recording/uploading. On browser-protected pages where injection is forbidden, the icon opens the workspace instead. One workspace is allowed at a time. Closing it prompts before losing an active recording; reopening can recover chunks already saved, but not the final unsaved seconds.

**Sharing is explicit.** Nothing is uploaded until you click **Upload & share** and confirm. After upload, anyone with the CDN URL may be able to view the recording. Random URLs are not authentication. Do not upload confidential content to a public CDN.

## 1. Install the extension

The `extension/` folder is ready to load, with no frontend build step:

1. Open `chrome://extensions` or `edge://extensions`.
2. Enable **Developer mode**, then **Load unpacked**.
3. Select this project's **`extension` folder**, not the project root.
4. Pin **Local Screen Recorder** and click its icon.
5. Copy its extension ID from the extensions page or **Connect storage** dialog.

Local recording works without the server. On first recording, choose a source and allow the microphone if desired. To include screen audio, enable the share-audio checkbox in the browser's picker. Availability depends on OS and source: tab audio is the most widely supported; some windows/screens have no audio capture.

### Everyday use

1. Click the pinned extension icon on an ordinary webpage. Drag the floating panel by its header if needed.
2. Set a name, microphone, and screen-audio preference, then click **Start recording** and choose the source in Chrome's picker.
3. Use **Pause / Resume / Stop & save** on the floating panel. The × only hides the panel; it does not stop recording. Click the toolbar icon to show it again.
4. After navigating to another page, click the toolbar icon again to reopen controls there. Recording continues while the workspace stays open. The browser's own sharing indicator is always available.
5. **Stop & save** opens the workspace. Preview, redact, download, or upload the recording there.

The panel itself can appear in a captured tab/screen; hide it while presenting if necessary. It cannot be injected into browser settings, store pages, and some built-in viewers. The extension uses `activeTab` and `scripting` only after you click its icon, not always-on access to every website. `desktopCapture` opens Chrome's consent picker; the picker always requires your source selection.

### Redact PII before sharing

1. In **My recordings**, click **Redact PII** on a saved video. For an existing local file, first click **Import local video** and choose the MP4/WebM. Import copies it into the local library without modifying or uploading the file.
2. Play/pause or use **Go to (seconds)** to select a timestamp, then **drag a box** over the sensitive content. Its start and first position are saved at that timestamp, not zero. Numbered preview labels match the box selector and are not included in exports.
3. Use **Read text in selected box** or type the exact email/text in **Text to follow**. The normal action is **Redact this text throughout video**: **Entire video (default)** searches from the beginning, including earlier appearances, later reappearances and duplicates, then replaces the selected box only after a successful scan. To intentionally limit tracking, explicitly choose **From playhead only (advanced)** before using **Track forward from …s only**. The scope resets to **Entire video** when you reopen the editor. To search without drawing a box first, use **Find every occurrence** and **Find and track all occurrences**. Review every generated segment and click **I reviewed/corrected this track** for each before exporting. Use **Set box position at …s** for manual corrections.
4. **Follow smoothly** interpolates between the positions you supply. **Hold then jump** avoids sweeping a box across the screen at abrupt changes. For a new page/scene, use a new box and set **Show from / Show until** to its time range.
5. If precise following is difficult, cover the entire scrolling panel or use **Cover entire frame**. Small boxes can miss text that moves unexpectedly. Inspect every transition and add corrections.
6. **Remove all audio** is enabled by default to avoid spoken-PII leaks. Uncheck it only if you have reviewed the audio. Selective audio muting is not implemented.
7. Check the redacted copy's name too: titles are not automatically scrubbed.
8. Click **Create redacted MP4**. Leave the workspace open during local export. Frames are decoded, masked, and encoded using their source timestamps, not wall-clock playback: a busy computer may take longer without shortening the clip. The editor also checks the encoded video's duration before publishing it to the library. No video is uploaded during editing/export. Existing WebM recordings can also be opened here and exported as MP4; the original file is unchanged.
9. Review the new video, then click **I reviewed this copy — allow sharing**. Download or upload that reviewed copy.

Masks are filled into newly encoded frames, not layered over an original video at playback. The output stream comes only from the composited canvas. Timed masks use decoded-frame timestamps; borders are rounded outward, with small spatial/time padding. Number labels and selection outlines are editor-only guides. Tracking/keyframes can still miss PII, so this is not a guarantee of anonymization.

#### Visible precision controls

The playback bar sits **above the preview** and stays visible while scrolling the editor. It displays the current time, a scrubber, an editable timestamp, and **−0.5s / +0.5s** buttons.

Every box lists its **start and end timestamps** in the box list and selector; the selected box's range also appears above the preview. Edit these with **Show from / Show until**. During text tracking, the visible frame, box, timestamp, and position count advance together. **Replay tracked motion** plays the generated segment without acknowledging review.

The coverage message updates as you seek or play. It warns **No redaction boxes active here** when no box covers that timestamp, and marks an inactive selected box even when other boxes are active. **Go to selected box's start** returns to its start. A position count describes the generated track, not protection elsewhere in the recording. Whole-video search does not silently stretch a later box backward: earlier copies may have different positions. Intentional unmasked gaps remain possible, and active boxes do not guarantee that all PII is covered.

- **No box selected, preview paused:** Left/Right steps 0.5 seconds; Shift+Left/Right steps 0.1 seconds.
- **Box selected, preview paused:** arrow keys move it 1 source-video pixel; Shift+arrows move it 10 pixels. The corrected position is saved at the current timestamp, not applied to every frame.
- Click a box or choose it in the selector to select it. **Esc** or **Deselect box · edit time** returns arrows to timeline stepping. The toolbar shows the active keyboard mode.
- Arrow keys in text/number fields and selectors retain their normal editing behavior. The dedicated ±0.5s buttons always step time.

#### Text-content tracking and limits

**Whole-clip search:** The default **Redact this text throughout video** action and the separate **Find and track all occurrences** search sample every 0.5 seconds across clips up to ten minutes. They include duplicate exact matches and continue after missing/low-confidence frames, so text that returns later can get a new timed segment. This is separate from the single-box tracker below. Each sampled frame is recognized in both its original contrast and an enlarged adaptive-contrast version; exact detections are combined and overlapping copies deduplicated. This preserves readable glyphs that contrast enhancement can distort while still helping faint text. Up to four local OCR workers are used. Results are editable, padded sweep boxes; nearby detections can form one segment. Each segment requires review before export. Cancellation/error leaves existing boxes unchanged; more than 50 total segments is rejected rather than silently dropping results.

Whole-clip OCR is computationally expensive and can take much longer than the video. Byte-identical frames at the same OCR dimensions reuse recognition, but changed frames are recognized independently. A second pass retries enlarged crops around nearby detections, using the original contrast first to preserve faint strokes. Neighboring detections only propose search regions: every recovered position still requires a fresh exact-text match, and proposals cannot propagate indefinitely through absent sections. It does not identify every PII category: enter the exact content you want covered. Low-confidence/missing samples do not establish absence. Review gaps, first/last appearances, and scrolling transitions; add corrections if necessary. No OCR result is a guarantee that every brief occurrence was found.

Whole-clip results store geometry, not the search string. The default selected-text action replaces only the selected box and leaves other boxes intact; cancellation, errors, and no-match results leave the original box unchanged. Replacement results still require review. The separate **Find every occurrence** query adds results without replacing existing boxes. **Clear boxes** removes all existing results. An imported file must be a decodable MP4/WebM under 1 GB, regardless of its filename extension.

**Single-box tracking:**

Version 1.3 replaces the active pixel-template tracker with **local English OCR (Tesseract/WebAssembly)**. It reads the selected region, then recognizes text across entire sampled frames every 0.2 seconds. It matches confirmed text content independently of its old location, font, size, or color, and resizes the mask to the recognized words. Matching ignores spacing and case but preserves punctuation/digits. It does not guess synonyms or match visually similar patches. Missing, duplicate, or low-confidence text stops the pass and requires review/correction or undo. There is no pixel fallback.

Tracking runs from the playhead to the selected segment's end, replacing later positions in that box. **Undo auto-track** restores the prior positions. Each pass is limited to **five minutes**; OCR is slower than pixel matching, so shorter segments are recommended. The default **Cover between OCR samples** motion covers the entire rectangle between neighboring detections, not just a narrow interpolated path. Large jumps can therefore obscure much of the frame. Unsampled movement can still escape those bounds: inspect transitions and add manual corrections.

After previously finding the text, a **missing-text** result ends the box at that sample's timestamp. The box disappears from that time onward in preview and exported MP4. This boundary is approximate (0.2-second samples), and an OCR miss is **not proof of absence**, so export still requires review/correction. Ambiguity and low confidence do not shorten the box. An initial missing match leaves original positions unchanged and reports that no motion was generated. If the text returns later, add and track a new segment; tracking does not resume automatically across gaps.

**Review is not a substitute for a generated path.** Zero matches or a track stopped by ambiguity/low confidence block both acknowledgement and export; clicking review cannot authorize a stationary leftover box. Retry with corrected text/a shorter segment, or use **Undo auto-track** and place manual positions. Only a successfully generated path or explicitly bounded missing-text segment can be acknowledged. The same rule is enforced by the encoder, not just the UI.

Small/blurry/rotated text, unrecognized languages, line wrapping, occlusion, duplicate occurrences, and off-screen text can stop recognition. Non-text objects require manual boxes/keyframes; this is not general object recognition or automatic discovery of every PII item. Even a high-confidence path must be acknowledged and the exported video reviewed. Changing the target text invalidates review and requires a new tracking pass.

OCR workers, WASM cores, and English model are bundled under `extension/vendor/ocr/`; no runtime model download or recognition service is used. Run `node scripts/prepare-ocr.js` after installing dependencies on a fresh checkout (packaging also runs it). `assets.json` records provenance and SHA-256 hashes. Source frames and recognized target strings stay local in memory; target strings are not added to recording metadata. The extension CSP allows bundled WebAssembly, not remote scripts.

A cancelled/failed export is not published as a finished video. On restart, partial exports are discarded rather than recovered as safe copies. Once a redacted copy is created, the original's upload/copy-link controls are disabled to reduce accidental sharing, but **the original data remains on your device** and can be explicitly downloaded/deleted.

**Previously uploaded originals remain public.** A new copy gets a different object key; it does not overwrite, remove, or revoke the original. Remove unwanted originals in MinIO and purge CDN caches separately. The app cannot undo disclosures that already happened.

### Updating an unpacked install

Open `chrome://extensions` or `edge://extensions`, press the extension's **Reload** button, accept the updated permissions if prompted, and refresh webpages before reopening the floating panel. Stop recordings/exports before reloading, then close and reopen the recorder workspace so it loads the new controls. Keep the same extension folder so the extension ID and local library remain stable.

For **v1.4 MP4 output**, also restart/update the upload server from this codebase. Older server versions only accept WebM and will reject MP4 with HTTP 415. The updated server retains support for older WebM recordings and uses the actual format for object extensions and playback Content-Type.

## 2. Configure the upload server

Requires **Node.js 22.16+** and network access to MinIO. Run the server on this computer for the quickest setup, or on a machine in the MinIO LAN behind HTTPS.

```sh
npm ci
```

For a new installation, copy `.env.example` to `.env` (PowerShell: `Copy-Item .env.example .env`). **Do not overwrite an existing configured `.env`.** This workspace's `.env` has already been provisioned from Vault. Edit the local file if needed:

| Variable                               | Value                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------ |
| `UPLOAD_TOKEN`                         | A newly generated random token, at least 32 characters                         |
| `EXTENSION_IDS`                        | Your installed Chrome/Edge extension ID; comma-separated for multiple installs |
| `MINIO_ENDPOINT`                       | Already defaults to `http://192.168.50.223:9000`                               |
| `MINIO_BUCKET`                         | `cdn.spotlessbinco.com`, the existing bucket                                   |
| `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY` | A dedicated least-privilege MinIO service account                              |
| `CDN_BASE_URL`                         | `https://cdn.spotlessbinco.com/cdn.spotlessbinco.com`                          |

Generate a token locally and put it in `.env` and the extension settings. **Do not send the token or MinIO secret in chat or commit `.env`.**

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

### CDN path mapping — important

The app appends `videos/<uuid>.webm` to `CDN_BASE_URL`:

- This installation forwards `/bucket/key` directly to MinIO. Use `https://cdn.spotlessbinco.com/cdn.spotlessbinco.com` (hostname, then bucket name).
- A different CDN that maps its root to a bucket would use just its origin as the base URL.
- If you choose another bucket, update both the bucket and base URL appropriately.

**Real platform upload evidence:** an actual synthetic video upload returned `201`; its bucket-prefixed CDN URL returned identical bytes (`200`), supported ranges (`206`), and played in Chromium. The unprefixed URL returned `403`. Evidence is in `EVIDENCE.md`. The existing bucket policy allows anonymous object reads and listing; it was inspected, not changed. Treat uploaded recordings as public, not merely private links.

The CDN needs valid TLS and support for WebM `Content-Type`, `GET`, `HEAD`, and byte-range requests (`206`). Preserve `Content-Range`, `Accept-Ranges`, and content headers. Do not cache storage errors. If proxying through a CDN provider, check its individual-file limits.

### Import MinIO configuration from Vault

For a fresh local server configuration:

```sh
npm run storage:import-vault -- --write-env --extension-id=YOUR_EXTENSION_ID
```

The helper prompts for the Vault token without echoing it. It reads only `kv/data/spotlessbinco-api/minio` at `https://vault.spotlessbinco.com`, then creates a server-only `.env`. It refuses to overwrite an existing file. Without `--write-env`, it prints only field names and non-secret storage routing details.

Field mapping:

- `MINIO_ACCESS_KEY_ID` → `MINIO_ACCESS_KEY`
- `MINIO_SECRET_ACCESS_KEY` → `MINIO_SECRET_KEY`
- `MINIO_ASSET_BUCKET` → `MINIO_BUCKET`
- `MINIO_ASSET_PUBLIC_BASE_URL` plus the bucket path → `CDN_BASE_URL`
- `MINIO_ENDPOINT` and `MINIO_REGION` retain their names.

The helper generates a separate random `UPLOAD_TOKEN`. It does **not** save the Vault token. This is a one-time import, not continuous Vault refresh: MinIO credentials remain in `.env` until you update them, and their lifetime is governed by MinIO, not by the importing Vault token's expiry. The upload server itself still uses environment variables.

## 3. Set up MinIO permissions

Use an existing bucket or create one in the MinIO console. Uploads are confined to the **`videos/` prefix**. Example runtime service-account policy (replace the bucket name if different):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": ["s3:ListBucket"], "Resource": ["arn:aws:s3:::recordings"] },
    {
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"],
      "Resource": ["arn:aws:s3:::recordings/videos/*"]
    }
  ]
}
```

`ListBucket` is used by the authenticated bucket-readiness check; the API has no object-listing endpoint. No read/delete/administrative rights are needed by the upload runtime. MinIO version/policy configurations may require additional multipart-list permissions for administrative cleanup.

For public share links, either configure your CDN with authenticated access to the private origin (preferred) or grant anonymous **GetObject only** to `recordings/videos/*`. Never enable public writes or public bucket listing.

An optional setup script, using an administrative account temporarily in `.env`, creates the bucket if absent:

```sh
npm run storage:setup
```

It leaves the bucket private unless you explicitly request public video reads:

```sh
npm run storage:setup -- --public-read
```

That command changes a live bucket policy. It preserves other statements and backs up the existing policy under `dist/bucket-policy-before-<timestamp>.json`. Review existing denies/policies separately; the helper does not remove them. Switch back to the restricted runtime account afterward. Configure MinIO lifecycle cleanup for abandoned multipart uploads; interrupted uploads are normally aborted by the SDK, but a killed server cannot guarantee cleanup.

## 4. Start and connect

```sh
npm start
```

Default upload server: **`http://localhost:8787`** (binds loopback only). In the extension's **Connect storage** dialog:

1. Enter `http://localhost:8787` and your `UPLOAD_TOKEN`.
2. Grant access to that server when the browser asks.
3. Click **Test connection**, then **Save connection**.
4. Record a short test, click **Upload & share**, then **Copy link**.
5. Open the CDN link in a private browser window to check viewer access and playback.

“Test connection” checks authenticated API and bucket access, not write permissions or anonymous CDN playback. Only a real upload followed by opening the returned link checks that entire path. Retrying uses the same object key to avoid creating duplicate recordings after an uncertain response.

### Hosting the API on another computer

Use a separate HTTPS origin such as `https://capture-api.your-domain.example`, reverse-proxied to this server. The extension deliberately refuses non-localhost HTTP upload URLs so the bearer token/video are not sent over an unencrypted client connection. MinIO's provided LAN HTTP endpoint is server-side only; anyone on that unencrypted network could still observe storage traffic. Use MinIO TLS if that LAN is not trusted.

- Configure the proxy's body limit to at least `MAX_UPLOAD_MB` (default 1024).
- Disable request buffering for `/api/recordings/` and permit long-running requests (default 30 minutes).
- Preserve `Origin`, `Authorization`, and `X-Recording-Title` headers. Do not log authorization headers or bodies.
- Add proxy rate limits and access controls before exposing the API publicly.
- Only set `HOST=0.0.0.0` when necessary and protect the port with firewall/proxy rules.
- Health endpoint: `GET /healthz` is process liveness only; `GET /api/config` requires a bearer token and checks bucket access.

The shared upload token is appropriate for a small trusted team, not a multi-tenant public product. Each added installation needs its ID allowed and the upload token provisioned. There are no per-user permissions, quotas, or revocation lists; rotate the token to revoke access. Extension IDs can change when unpacked paths/installations change.

## Limits and data retention

- New recordings and redacted copies use **MP4 (H.264 video + AAC audio when retained)** for broad player compatibility, not renamed WebM. Requires current Chrome/Edge with MediaRecorder for capture and WebCodecs for redacted export; unavailable encoders produce an explicit error rather than a WebM fallback. Redacted export uses locally bundled Mediabunny to preserve source timestamps under load; no codec scripts are fetched at runtime. Requests up to 1080p/30fps; exact capture resolution is browser/source dependent. No webcam overlay, trimming, or hosted watch-page UI. A share link opens the browser's video player directly.
- Records in one-second chunks to IndexedDB; the browser may deliver larger/delayed chunks. Automatic stop near **1 GB**. Approximately 4 Mbps video, but actual size varies. Long video assembly/preview still uses browser memory.
- `MAX_UPLOAD_MB` defaults to 1024 and can be configured up to 5120; local recording limit remains 1 GB. `MAX_CONCURRENT_UPLOADS` defaults to 2. Upload gateway streams with bounded multipart buffering.
- Older WebM files retain their format until re-exported through the editor; changing a filename alone does not convert them. MediaRecorder outputs fragmented MP4; compatibility with every legacy player is not guaranteed. Interrupted recordings remain best-effort recovery, not a substitute for stopping/saving normally.
- Local videos remain after upload. **Delete local** does not delete the MinIO object or revoke its CDN URL. Delete remote objects in MinIO, and purge CDN caches if immediate revocation is needed.
- Uninstalling the extension, clearing its data, disk failure, or losing the browser profile can lose local-only recordings. Download/upload important videos. The local library is not a cross-device index of the bucket.
- No automatic uploads or external scripts/fonts/assets. Persistent optional host access is requested only for the upload server; temporary `activeTab` access is used for the webpage panel after you click the toolbar icon. Storage credentials exist only on the server.

## Development and packaging

```sh
npm run check             # static/local syntax, manifest and UI-reference checks
npm test                  # static/local unit + mocked local HTTP/storage tests
npx playwright install chromium
npm run test:browser      # mocked local actual-extension tests (synthetic screen/audio)
npm run package:extension # dist/local-screen-recorder.zip, extension and license only
```

Browser tests use actual MediaRecorder, WebCodecs, and IndexedDB with synthetic media and mocked network responses; **they do not upload to MinIO**. Traces and a sample synthetic recording are under `test-results/`; HTML report: `playwright-report/index.html`. Native screen-picker/audio compatibility and live CDN upload/playback require a manual check on the target system.

ZIP distribution: unzip it and load the folder unpacked. Chrome Web Store / Edge Add-ons publication is separate and is not performed here.

## Troubleshooting

- **401**: upload token differs between the extension and server.
- **403 / CORS**: installed extension ID is not in `EXTENSION_IDS`; restart server after changing `.env`.
- **503 on connection test**: MinIO inaccessible, bucket missing, or runtime credentials lack bucket access.
- **502 on upload**: check server diagnostic and MinIO write/multipart permissions. The local recording is retained.
- **413**: server or reverse proxy upload-size limit; download locally or increase the configured limit.
- **429**: upload slots occupied; retry shortly.
- **CDN 403/404 after upload**: base URL path mapping or CDN/origin read permissions. Upload success alone does not establish public playback.
- **Microphone denied**: adjust browser/OS microphone permissions, or switch Microphone off. Screen share is released if microphone acquisition fails.
- **No screen sound**: enable share-audio in the source picker; try a browser tab instead of a window. OS support varies.
