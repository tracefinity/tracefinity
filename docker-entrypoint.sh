#!/bin/sh
set -e

# writable directories the app needs at runtime
DIRS="/app/storage /app/storage/uploads /app/storage/processed /app/storage/outputs /tmp/nginx /tmp/supervisor /app/.u2net /app/.transparent-background"

for dir in $DIRS; do
    mkdir -p "$dir" 2>/dev/null || echo "warning: cannot create $dir" >&2
done

STORAGE_DIR="${STORAGE_PATH:-/app/storage}"

storage_owner() {
    stat -c '%u:%g' "$STORAGE_DIR" 2>/dev/null || stat -f '%u:%g' "$STORAGE_DIR" 2>/dev/null
}

# $1 = uid that cannot write, $2 = error from the failed write
report_unwritable() {
    mode=$(stat -c '%A' "$STORAGE_DIR" 2>/dev/null || stat -f '%Sp' "$STORAGE_DIR" 2>/dev/null)
    echo "ERROR: UID $1 cannot write to storage directory $STORAGE_DIR (owner $(storage_owner), mode $mode):" >&2
    printf '%s\n' "$2" | sed 's/^/  /' >&2
}

# owner already matches, so chown cannot help. $1 = what to do, $2 = example
report_host_permissions() {
    echo "Its owner already matches, so changing ownership will not help. Common causes are the" >&2
    echo "directory's mode, NAS shared-folder permissions (Synology ACLs, for example) and read-only mounts." >&2
    echo "$1" >&2
    echo "  $2" >&2
    echo "On Synology, the DSM account or the group the container runs as needs read/write permission on" >&2
    echo "the shared folder; 'id <account>' over SSH prints the account's UID and groups." >&2
    echo "See https://github.com/tracefinity/tracefinity/blob/main/docs/resource-requirements.md#volume-permissions" >&2
}

# when started with --user flag (non-root), skip remapping and run directly
if [ "$(id -u)" -ne 0 ]; then
    if [ -d "$STORAGE_DIR" ]; then
        if ! WRITE_ERR=$(touch "$STORAGE_DIR/.write-check" 2>&1); then
            report_unwritable "$(id -u)" "$WRITE_ERR"
            OWNER=$(storage_owner)
            if [ "${OWNER%%:*}" = "$(id -u)" ]; then
                report_host_permissions \
                    "Give UID $(id -u) write access on the host, or run as a host account that already has it:" \
                    "docker run --user <uid>:<gid> ..."
            else
                echo "If upgrading from a pre-rootless image, fix with:" >&2
                echo "  docker run --rm -v <your-volume>:/app/storage busybox chown -R $(id -u):$(id -g) /app/storage" >&2
            fi
            exit 1
        fi
        rm -f "$STORAGE_DIR/.write-check"
    fi
    exec "$@"
fi

# running as root -- remap tracefinity user/group if PUID/PGID are set.
# default: 1000:1000 (unchanged from image build).
PUID="${PUID:-1000}"
PGID="${PGID:-1000}"

CUR_UID=$(id -u tracefinity)
CUR_GID=$(id -g tracefinity)

if [ "$PGID" != "$CUR_GID" ]; then
    groupmod -o -g "$PGID" tracefinity
fi

if [ "$PUID" != "$CUR_UID" ]; then
    usermod -o -u "$PUID" tracefinity
fi

# chown storage only when ownership doesn't already match
if [ -d "$STORAGE_DIR" ]; then
    OWNER_UID=$(stat -c '%u' "$STORAGE_DIR" 2>/dev/null || stat -f '%u' "$STORAGE_DIR" 2>/dev/null)
    OWNER_GID=$(stat -c '%g' "$STORAGE_DIR" 2>/dev/null || stat -f '%g' "$STORAGE_DIR" 2>/dev/null)
    if [ "$OWNER_UID" != "$PUID" ] || [ "$OWNER_GID" != "$PGID" ]; then
        chown -R "$PUID:$PGID" "$STORAGE_DIR"
    fi
fi

# check storage is writable by the target user
if [ -d "$STORAGE_DIR" ]; then
    if ! WRITE_ERR=$(gosu tracefinity touch "$STORAGE_DIR/.write-check" 2>&1); then
        # the chown above already made PUID:PGID the owner
        report_unwritable "$PUID" "$WRITE_ERR"
        report_host_permissions \
            "Give UID $PUID write access on the host, or set PUID and PGID to a host account that already has it:" \
            "docker run -e PUID=<uid> -e PGID=<gid> ..."
        exit 1
    fi
    rm -f "$STORAGE_DIR/.write-check"
fi

# supervisord must run as root to open /dev/stdout for child log capture
# (procfs fd permissions block non-root). inject user= directives so
# supervisor drops privileges per-child. these are NOT baked into the
# Dockerfile config because --user mode can't setuid at all.
SUPERVISOR_CONF="/etc/supervisor/conf.d/tracefinity.conf"
if [ -f "$SUPERVISOR_CONF" ] && ! grep -q "^user=" "$SUPERVISOR_CONF"; then
    sed -i '/^\[supervisord\]$/a user=root' "$SUPERVISOR_CONF"
    sed -i '/^\[program:.*\]$/a user=tracefinity' "$SUPERVISOR_CONF"
fi

exec "$@"
