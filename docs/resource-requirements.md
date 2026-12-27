# Resource Requirements

## RAM

Two models run simultaneously: a tracer for tool outlines and U2-Net Portable for paper detection. U2-Net always runs locally regardless of tracing mode, establishing a ~2GB floor.

| Mode | Tracer RAM | Total (with U2-Net) |
|-|-|-|
| IS-Net (default) | ~0.5GB | ~2GB |
| InSPyReNet | ~4GB | ~6GB |
| BiRefNet Lite | ~12.5GB | ~13GB |
| Gemini API | none (remote) | ~2GB |
| Replicate / fal | none (remote) | ~2GB |

The figures for local tracers are peaks measured in Linux containers (linux/arm64) with U2-Net and that one tracer loaded. BiRefNet Lite grows over its first two traces and then holds steady, with 4 CPUs or 14.

U2-Net loads at startup. Each tracer loads the first time someone traces with it and stays loaded until the container restarts, so memory adds up across the tracers used. With `TRACERS` unset and no API keys, the trace page offers IS-Net, BiRefNet Lite and InSPyReNet. On a host with less memory than a model needs, leave that model out of `TRACERS`.

## CPU

Any modern x86-64 processor with AVX support. All local models (including U2-Net paper detection) use ONNX Runtime, which requires AVX instructions.

On CPUs without AVX (some older VMs, Atoms, low-power NAS boxes):
- U2-Net paper detection falls back to OpenCV-only edge and brightness detection. Less accurate -- users may need to adjust corners manually more often.
- Local ONNX tracers (`isnet`, `birefnet-lite`, `inspyrenet`) are unavailable.
- Remote tracers (`gemini`, `replicate`, `fal`) work normally.
- AVX availability is detected at startup (CPU flags + subprocess probe). A warning is logged when ONNX is unavailable.

All local models run on CPU by default. No GPU needed. NVIDIA CUDA acceleration is optionally available for faster inference (see README). Intel Arc and AMD ROCm GPUs are not supported.

ARM is supported: the Docker image ships linux/arm64 builds, and the figures above apply. On a 4GB machine, set `TRACERS=isnet` or use a remote tracer: under a 3.5GB limit, a trace with BiRefNet Lite or InSPyReNet runs the backend out of memory.

## Disk

Storage scales with usage. Rough sizing:

| What | Size |
|-|-|
| Docker image | ~2.4GB on arm64, ~2.7GB on amd64 |
| Model weights (first use) | up to ~775MB: IS-Net 179MB, BiRefNet Lite 224MB and InSPyReNet 368MB, each on its first trace, plus 5MB for paper detection |
| Per photo (corrected + masks) | ~2-5MB |
| Per tool (JSON + SVG) | ~10-50KB |
| Per bin (JSON + STL/3MF) | ~1-10MB |

The image holds no model weights. They download when first needed into the container under `/app`, not the storage volume, so a recreated container downloads them again.

A volume with 1GB free is plenty for a personal tool library of a few hundred tools and dozens of bins. Scale accordingly for shared instances.

## Docker Resource Limits

Sensible `--memory` defaults based on tracer choice:

```bash
# IS-Net, or a remote tracer (Gemini/Replicate/fal) in place of isnet
docker run --memory=3g -e TRACERS=isnet -p 3000:3000 -v ./data:/app/storage ghcr.io/tracefinity/tracefinity

# InSPyReNet
docker run --memory=8g -e TRACERS=inspyrenet -p 3000:3000 -v ./data:/app/storage ghcr.io/tracefinity/tracefinity

# BiRefNet Lite
docker run --memory=16g -e TRACERS=birefnet-lite -p 3000:3000 -v ./data:/app/storage ghcr.io/tracefinity/tracefinity
```

Headroom above the model figures accounts for OpenCV image processing, STL generation, and the Node.js frontend server.

Uploaded photos and masks are rejected before decoding when they exceed 64
megapixels. Set `MAX_IMAGE_PIXELS` to a positive integer to tune this limit for
the host's available memory.

The same concurrency limit covers preview, STL and STEP generation.
Generation is unlimited by default, preserving the fastest behavior for
well-provisioned hosts. On memory-constrained or shared hosts, set
`STL_GENERATION_CONCURRENCY` to a positive integer to cap the number of
simultaneous generation jobs. Excess requests wait up to 5 seconds for a slot
and then receive a 503 busy response; for example,
`-e STL_GENERATION_CONCURRENCY=1` serializes generation and minimizes peak
memory use. The limit is process-wide.

Bin geometry is limited to a 100-cell grid footprint and 25 units per axis. The
full CAD solid is generated before bed-size splitting, so printer bed size does
not reduce peak generation memory.

Allow disk space for both the current exports and the next generation while
it is being written. STEP size depends on the number of faces and edges in
the traced outlines. In one sample of 38 populated bins the STEP files used
95 MiB in total. A contrast insert adds a separate STEP file. On filesystems
without hard links, rollback copies can require another set of exports.

### Kubernetes / Helm

Set `resources.requests.memory` to match the tracer. Example for IS-Net:

```yaml
resources:
  requests:
    memory: "2Gi"
    cpu: "500m"
  limits:
    memory: "3Gi"
```

For BiRefNet Lite, request 14Gi with a limit of 16Gi. The 128Mi placeholder in early Helm values is not viable for any configuration.

## Volume Permissions

The application runs as UID 1000 by default. Starting the container as root, with `--user 0:0` or `user: "0:0"`, does not change that: the entrypoint switches to `PUID`/`PGID` (default 1000:1000) before starting the application. Images before 0.5.1 ran the application as root in that case.

On NAS platforms where the host volume is owned by a different user (e.g. `nobody:users` / 99:100 on Unraid), set `PUID` and `PGID` to match:

```bash
docker run -p 3000:3000 -e PUID=99 -e PGID=100 -v /mnt/user/appdata/tracefinity:/app/storage ghcr.io/tracefinity/tracefinity
```

The entrypoint remaps the internal `tracefinity` user to `PUID`/`PGID`, recursively changes the owner of `/app/storage` to match when it differs, and stops with an error if that user still cannot write to it.

On Synology, shared-folder permissions decide who can write, not file ownership, so a container user without read/write permission on the shared folder is refused even when it owns the files. Set `PUID` to a DSM account and `PGID` to one of its groups, where the account or that group has read/write permission on the folder. The container carries only `PGID`, not the account's other groups, so permission that comes through another group (such as `administrators`) does not apply. Over SSH, `id <account>` prints the account's UID and groups.

The `--user` flag still works for platforms that support it directly.

## Platform Support

| Platform | Status |
|-|-|
| linux/amd64 | Supported |
| linux/arm64 | Supported (arm64 Linux hosts, and Apple Silicon via Docker Desktop) |
| macOS (from source) | Works on Intel and Apple Silicon |
| Windows (from source) | Works via WSL2 or native Python/Node |
