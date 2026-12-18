#!/bin/sh
# boots an image, checks that nginx answers for the backend and the frontend,
# and that the app user can write where models download
set -eu

image=${1:?usage: boot-check.sh <image>}
name=boot-check-$$
timeout=300
body_file=$(mktemp)
trap 'docker rm -f "$name" >/dev/null 2>&1 || true; rm -f "$body_file"' EXIT

docker run -d --name "$name" -p 127.0.0.1::3000 "$image" >/dev/null
base="http://$(docker port "$name" 3000/tcp 2>/dev/null | head -n 1)"
start=$(date +%s)

fail() {
  docker logs --tail 200 "$name" >&2 || true
  echo "boot check: $*" >&2
  exit 1
}

# polls until the path answers 2xx, leaving the body in $body_file
wait_for() {
  while :; do
    code=$(curl -sS --max-time 10 -o "$body_file" -w '%{http_code}' "$base$1" 2>/dev/null) || true
    case $code in 2??) break ;; esac
    [ "$(docker inspect -f '{{.State.Running}}' "$name")" = true ] ||
      fail "container exited before $1 answered"
    [ $(($(date +%s) - start)) -lt "$timeout" ] ||
      fail "$1 did not answer 2xx within ${timeout}s, last status ${code:-none}"
    sleep 2
  done
  echo "$1 answered $code after $(($(date +%s) - start))s"
}

wait_for /api/auth/status
wait_for /login
grep -q '<html' "$body_file" || fail "/login answered without a page"

# weights download on first use, as the app user
docker exec -u tracefinity "$name" sh -c '
  for dir in "$U2NET_HOME" "$TRANSPARENT_BACKGROUND_FILE_PATH/.transparent-background"; do
    touch "$dir/.write-check" && rm "$dir/.write-check" || exit 1
  done' || fail "the app user cannot write the model directories"
echo "the app user can write the model directories"
