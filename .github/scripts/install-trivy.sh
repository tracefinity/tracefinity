#!/bin/sh
# installs trivy from its github release. bump version and sha256 together,
# from the release's checksums file; see docs/gotchas.md
set -eu

version=0.76.2
sha256=bc0fc726e017b8927a62b2d3531d7a84ee01769daf5c99ed866dced54089fdbf

dir="${RUNNER_TEMP:?}/trivy"
mkdir -p "$dir"
curl -fsSL --retry 3 -o "$dir/trivy.tar.gz" \
  "https://github.com/aquasecurity/trivy/releases/download/v${version}/trivy_${version}_Linux-64bit.tar.gz"
echo "$sha256  $dir/trivy.tar.gz" | sha256sum -c -
tar -xzf "$dir/trivy.tar.gz" -C "$dir" trivy
rm "$dir/trivy.tar.gz"
"$dir/trivy" --version
echo "$dir" >> "${GITHUB_PATH:?}"
