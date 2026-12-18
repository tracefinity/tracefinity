# Gotchas

Hard-won lessons. Read before making changes to coordinate mapping, 3D preview, or Docker.

## Y-axis inversion

SVG/layout/bin-space is Y-down (0 = top edge). Manifold3d is Y-up. Always negate Y when mapping: `-(y + offset_y)`.

- Flipping Y reverses polygon winding -- remove any `reversed()` calls if adding a Y-flip
- Text labels use a flipped Plane (z_dir down) so they negate Y separately
- BinPreview3D.tsx: rotation `[-PI/2, 0, 0]` converts Z-up to Y-up. Do NOT add `scale [1, -1, 1]` -- that was a compensating hack for un-flipped Y
- All three must match: layout editor, 3D preview, downloaded STL in slicer

## Cutout pipeline order

Smoothing/simplification runs BEFORE clearance (`prepare_for_generation`), never after -- vertex reduction erodes the outline by up to its tolerance and must not eat the clearance. The printed pocket is the previewed shape grown by exactly the clearance. The smoothing epsilon is absolute mm (`smooth_epsilon`), duplicated in `lib/svg.ts smoothEpsilon`. After simplification, both pipelines add support points 2mm from each corner before Chaikin subdivision so corner influence cannot bow long edges. Keep the epsilon and Chaikin corner span in lockstep between backend and frontend or preview and print diverge.

## Auto-size and the stacking lip

Pocket clipping reserves the larger of the configured wall and the stacking
lip's 2.6 mm inset. Bin creation, browser auto-size, and adding tools must use
that same inset plus clearance and the outer shell's 0.5 mm total tolerance.
Using wall thickness alone can select a grid that cuts off the tool ends.
`test_bin_autosize_accuracy.py` measures actual exported cavities at this
boundary, and the browser accuracy suite covers reducing clearance with
auto-size enabled. Manually selected undersized grids can still clip pockets.

## EXIF orientation

cv2 ignores EXIF orientation, browsers apply it. `ingest_image` bakes orientation into the pixels at upload -- without it, corner coordinates from the UI land in a different frame than the backend warps. Every user-supplied image (upload, mask upload) must go through it.

## Corrected image size

The corrected image covers the whole visible frame, not just the sheet, so the area it spans grows as the sheet shrinks in the photo. A sheet filling a quarter of the frame is over 100 megapixels at 10 px/mm. `apply_perspective_correction` warps straight to the stored size and returns the matching scale. Rendering at a fixed px/mm and shrinking afterwards, or applying the upload pixel limit to the result, rejects photos taken from the recommended distance or exhausts memory on them (#244).

## Upload pixel limit

`ingest_image` checks `MAX_IMAGE_PIXELS` before pixel data is decoded, so nothing may open an upload ahead of it. Pillow decodes a whole PNG to look for its EXIF; reading the focal length first decoded images the limit was about to reject. Pillow also refuses anything over twice its own cap whatever limit is configured. `ingest_image` lifts that cap to a higher limit and never lowers it, because stored images outgrow a small upload limit.

## Camera distance check

The estimate treats the image as the whole frame the camera took. A capture crop is undone from the session's `capture_crop`. A photo cropped or resized elsewhere keeps its focal length, so the check is skipped when the EXIF pixel size differs from the file's.

## Three.js memory leaks

Every `BufferGeometry` and `EdgesGeometry` must be `.dispose()`d on React unmount. STL regeneration creates new geometries each time -- if the old ones aren't disposed, the browser will OOM. Same applies to `Image` objects created in useEffect (use a `cancelled` flag in cleanup).

## Docker

Single container runs both frontend and backend via supervisor. Key details:

- One backend process and one application instance may write each storage volume. The image pins `--workers 1` even when `WEB_CONCURRENCY` is set; source launches must also use one worker. JSON stores keep independent in-memory snapshots and process-local locks, so multiple writers can silently overwrite acknowledged saves. The Helm chart rejects multiple replicas and requires Recreate during upgrades; RollingUpdate can overlap pods even with one replica and a ReadWriteOnce volume. See [#155](https://github.com/tracefinity/tracefinity/issues/155) and [resource requirements](resource-requirements.md#one-process-per-storage-volume).

- CORS origins in `backend/.env` override the Python defaults -- if you change the frontend port, update `.env` too
- `NEXT_TELEMETRY_DISABLED=1` is set in the Dockerfile build stage
- `.dockerignore` excludes `docs/`, `node_modules/`, `venv/`, `storage/`, `.claude/`
- Release builds pass a per-run `OS_PACKAGES_REFRESH`, which reruns the apt layer so each release ships current Debian security updates. Other builds reuse the cached layer, so a dev image can lag those updates until `python:3.12-slim` itself changes
- Next.js runs on the `node` binary copied from the `node:24-slim` build stage, not Debian's `nodejs`. Move it together with the workflows' `node-version` and the README prerequisite. Node 26 images ship without corepack, so going past 24 also means replacing `corepack enable pnpm`
- nginx logs errors to stderr, which supervisor passes to the container log. A 502 while the backend starts or after it dies, a 504 or a 413 answered by nginx would otherwise only reach a file inside the container
- The image serves Next.js's standalone output with `node server.js`. That output leaves out `.next/static` and `public`, so the Dockerfile copies them beside it. `server.js` listens on `HOSTNAME`, which Docker sets to the container id, so the frontend program sets `HOSTNAME=127.0.0.1`; without it nginx gets connection refused on 127.0.0.1:3001. `next.config.js` runs at build time and is stored in `server.js`, so container environment variables, `BACKEND_URL` included, cannot change it
- Build the frontend stage for the target platform, never with `--platform=$BUILDPLATFORM`: the runtime copies its `node` binary and the standalone output's native modules (sharp) from that stage
- Keep nginx's `user tracefinity;` directive. A root-run `nginx -t` changes temporary-directory ownership to the configured user; omitting it defaults to `nobody` and breaks buffered uploads with HTTP 500. Non-root nginx ignores this directive, so `--user` remains supported.
- Container runs as non-root user `tracefinity` (UID 1000) by default. Supports `--user "$(id -u):$(id -g)"` for arbitrary UIDs. Runtime-writable dirs (`/app/storage`, `/app/.u2net`, `/app/.transparent-background`, `/app/.next`, `/tmp/nginx`, `/tmp/supervisor`, `/var/lib/nginx`) are world-writable. `U2NET_HOME`, `TRANSPARENT_BACKGROUND_FILE_PATH` and `HOME` are set to `/app` paths so model downloads and nginx/supervisor state work without root. `/app` itself is not writable, so a library that writes under `~` needs its directory created world-writable in the Dockerfile, or it fails on first use.
- `image-scan.yml` runs Trivy. Pull requests that change an image input, and pushes to `main`, build an amd64 image with a per-run `OS_PACKAGES_REFRESH`, as a release does, and scan it. A daily run scans the published `:latest` (amd64), so a new CVE in the shipped image raises an alert without a rebuild; a manual run does both. HIGH and CRITICAL findings in Debian, Python and Node packages go to the job summary and to Security > Code scanning, under `trivy-built-image` or `trivy-released-image`. Only a CRITICAL with a fixed version fails the job
- The scan build reads the GHA layer cache but never writes to it. An amd64-only export would replace the multi-arch cache index that `docker-dev.yml` builds from
- Trivy comes from its GitHub release through `.github/scripts/install-trivy.sh`, checked against the sha256 pinned there, not from `aquasecurity/trivy-action` or `setup-trivy`, whose tags were compromised in March 2026 ([GHSA-69fq-xp46-6x23](https://github.com/aquasecurity/trivy/security/advisories/GHSA-69fq-xp46-6x23)). To bump it, pick a release that has been out for a while, check its tarball with `gh attestation verify <tarball> --repo aquasecurity/trivy`, and change the version and checksum together
- `.github/scripts/boot-check.sh <image>` starts the image and waits up to 5 minutes for `/api/auth/status` and `/login` to answer 2xx through nginx, with a page from `/login`. It then checks, as an arbitrary UID, that the model directories are writable, letting transparent-background create its own, without downloading a model. The image scan build runs it on pull requests that change an image input, and a release runs it before pushing, so an image whose backend or frontend never answers, or whose model directories an arbitrary user cannot write, fails there

## Manifold3d boolean performance

The generator batches polygon cutters before subtracting them from the bin. Keep
that batching: performing a separate mesh boolean for every cutout is much
slower. Manifold3d replaced the original build123d/OCCT generator because its
mesh booleans were measured at 10-100x faster for this workload. See
[stl-generation.md](stl-generation.md) for the current pipeline.

## Frontend patterns

- Shared constants (`DISPLAY_SCALE`, `SNAP_GRID`, `GRID_UNIT`, etc.) live in `lib/constants.ts`
- `DISPLAY_SCALE = 8` converts mm to SVG units in the bin editor
- Config is spread into the API request body: `{ ...config, polygons }` in `generateStl`
- Text labels live on BinConfig (not Polygon) since they're free-placed
- PolygonEditor uses refs (`polygonsRef`, `onPolygonsChangeRef`) to avoid stale closures during drag -- do not add `polygons` or `onPolygonsChange` to the `handleMouseMove` dependency array
- Auto-save uses the `useDebouncedSave` hook (debounce + `beforeunload` flush). Saves are serialized, with newer queued edits coalesced. Its explicit `flush()` waits for pending writes, rejects failed saves, and does nothing when idle. Bin generation uses `flush({ force: true })` to persist current settings even before the initial debounce is armed. Independent save/generation timers can otherwise leave a stale STL available after the save succeeds. `skipInitial: true` skips scheduling during the first 100 ms; a later data load can still schedule a save.
- Library outlines are centred on their bounding box, so their vertex mean is usually off the origin. Only `sync_placed_tools` maps library geometry onto existing placements. A second copy of that mapping on the bin page left out the library's vertex mean, moved every hole on load, and the forced save before generation stored the moved copy.
- Bin and session generation also serialize per output entity, from reading saved geometry through publishing all export files. Aborting a frontend request does not cancel its backend worker: overlapping workers can otherwise overwrite newer geometry with an older result. The lock is process-local, matching the JSON stores and single Uvicorn worker; multiple processes sharing storage need shared coordination.
- Undo/redo uses the `useHistory` hook (deep-clone, Cmd+Z handling). The `set()` method pushes to history; `undo()`/`redo()` call the `onChange` callback.
- The tool editor's Detail slider derives from the latest edited outline. Keep
  its full-detail base and slider level in undo history with the points. Manual
  vertex edits establish a new base; rotation, reflection and scaling transform
  the base with the displayed outline; changing Detail alone preserves it.
  Retaining the mount-time base can silently undo a saved size correction. An
  edit after undo must create a new history entry and replace the redo branch.
- The tool editor's Size fields scale on Enter only (`commitOnBlur={false}` on `NumericInput`). A drag
  snapshots the outline on mousedown, before the blur that mousedown causes, so a
  scale committed on blur would be overwritten by the drag while the photo matrix
  and Detail base stayed scaled.
- ToolEditor and BinEditor are split into orchestrator + toolbar + canvas sub-components. `CutoutOverlay` renders finger holes in both.

## AVX / ONNX requirement

U2-Net paper detection and all local tracers (`isnet`, `birefnet-lite`, `inspyrenet`) require ONNX Runtime, which needs AVX CPU instructions. On non-AVX CPUs (some older VMs, Atoms), ONNX is disabled at startup and paper detection falls back to OpenCV-only edge and brightness detection -- less accurate, may need manual corner adjustment. Local tracers won't load; use a remote tracer (`gemini`, `replicate`, `fal`).

Detection is two-tier: CPU flag check (`/proc/cpuinfo` on Linux, `sysctl` on macOS), then a subprocess probe that catches SIGILL without killing the main process. Result is cached for the process lifetime.

## Paper corner detection

Uses a two-stage approach: U2-Net Portable generates a rough tool mask (~0.17s), tool pixels are blacked out, then OpenCV finds the paper in the cleaned image. This prevents tools (especially dark ones on white paper) from fragmenting the paper region during detection.

Closed quadrilateral contours from Canny edges take priority when at least 35% of their interior is bright. They preserve the sheet's perspective without treating an unevenly lit patch or adjacent bright tabletop as paper. The brightness check prevents a strong dark-tool outline from replacing a faint paper boundary.

Brightness detection remains a fallback. It tries multiple thresholds (200, 190, 180), picks the largest valid candidate, and validates against bounding-rectangle aspect ratio (0.55-0.85, covering A-series, Letter, and Tabloid) and bright fill ratio (at least 35%). A convex hull merge step handles cases where the paper is split into fragments. Its bounding rectangle approximates the sheet and may need manual corner adjustment. A quadrilateral fitted to a brightness region can also cut across shadows; do not assume its vertices are the physical paper corners. Bright floor beside the sheet widens the rectangle, so when brightness succeeds, closed contours from the saturation, adaptive-threshold and low-threshold Canny strategies that pass the same fill check are compared with it. The candidate with the largest share of its boundary on a step from brighter inside to darker outside is returned (#254).

`test_paper_corners_photos.py` checks the visible sheet corners in four
maintainer photos. The synthetic API and browser tests measure the resulting
STL cavity against a known flat object. They cover calibration and export
scaling, but substitute hosted segmentation and do not test raised-object
perspective. See [the accuracy test instructions](../CONTRIBUTING.md#pull-requests).

Accurate-mode tests compare the cavity boundary with a sharp rectangle. Smooth
mode intentionally rounds corners, so its test checks dimensions and whether
the whole physical tool fits. `test_measure_pocket.py` checks that matching the
bounding dimensions alone cannot pass the fit test.

Difficult cases: hands in the frame, sticks/rods crossing the paper, very heavy tool overflow with minimal visible paper. These may need manual corner adjustment.

On a bright sheet against a dark background U2-Net returns the sheet, not the tool. A mask over `TOOL_MASK_MAX_FRACTION` of the frame is ignored, and a masked miss retries unmasked; before that the upload came back with no corners at all (#213). A sheet that is small in the frame gives a mask under that share. Corners enclosing an area the mask mostly fills (`SHEET_MASK_MAX_COVERAGE`) follow the mask, not the paper, so detection reruns unmasked and keeps them only if that finds nothing (#254).

## Saliency crop

Local and remote saliency tracers run on the paper rect from `_detect_paper_rect`, not the full corrected image, because on the full image the bright sheet is the salient object. Two traps follow. A tool crossing the sheet splits the bright region, so fragments that line up with the sheet across a tool-sized gap are merged before cropping. A tool overhanging the sheet is outside the crop, so the crop grows on any side the mask touches and runs again; without that the mask is cut flat at the paper edge (#212). The sheet and the smallest traced region are sized from the paper size and scale factor, not as a share of the frame: a sheet photographed from further away covers a few percent of the corrected image, and a frame-share floor discards it (#253). Gemini does not crop.

## Gemini mask quirks

- Masks come back at different dimensions AND aspect ratio than requested. `_trace_mask()` resizes with `INTER_NEAREST`, then `_align_mask()` uses template matching to correct the positional offset.
- `_align_mask()` extracts the tool region from the resized mask, searches for it in the inverted corrected image via `cv2.matchTemplate(TM_CCOEFF_NORMED)`, and applies a translation. Runs at 0.25x resolution (~20ms). Skipped if score < 0.15 or shift > 10% of image dimension.
- `_trace_mask()` handles both alpha-channel PNGs (tool=opaque, bg=transparent) and RGB PNGs (tool=black, bg=white).
- The prompt asks for a "stencil" -- flat black shapes on flat white. This works better than asking for a "mask" with `gemini-2.5-flash-image`.
