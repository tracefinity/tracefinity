# Single container with frontend + backend
# Build: docker build -t tracefinity .
# Run: docker run -p 3000:3000 -v ./data:/app/storage tracefinity
# Run as host user: docker run -p 3000:3000 -v ./data:/app/storage --user "$(id -u):$(id -g)" tracefinity
# NAS (Unraid/TrueNAS): docker run -p 3000:3000 -e PUID=99 -e PGID=100 -v ./data:/app/storage tracefinity

FROM node:24-slim AS frontend-build

RUN corepack enable pnpm

WORKDIR /frontend
COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY frontend/ ./
ENV NEXT_PUBLIC_API_URL=
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm run build

FROM rust:1.98-bookworm AS geometry-build
RUN apt-get update && apt-get install -y --no-install-recommends python3 && rm -rf /var/lib/apt/lists/*
WORKDIR /geometry
COPY backend/geometry/ ./
RUN python3 build.py

FROM python:3.12-slim

# a new value reruns this layer, picking up current debian security updates.
# release and image scan builds pass one per run; other builds keep the cached layer
ARG OS_PACKAGES_REFRESH=cached
RUN apt-get update && \
    apt-get upgrade -y && \
    apt-get install -y --no-install-recommends \
    libgl1 \
    libsm6 \
    libxext6 \
    libxrender1 \
    nginx \
    supervisor \
    gosu \
    && (apt-get install -y --no-install-recommends libglib2.0-0t64 2>/dev/null || apt-get install -y --no-install-recommends libglib2.0-0) \
    && rm -rf /var/lib/apt/lists/*

# serve the frontend with the node that built it; debian's nodejs is end of life
COPY --from=frontend-build /usr/local/bin/node /usr/local/bin/node

WORKDIR /app

# backend
COPY backend/requirements.txt ./backend/
RUN pip install --no-cache-dir --upgrade pip
# cpu-only torch; its deps resolve from pypi below, since the cpu index lags (pillow, filelock)
RUN pip install --no-cache-dir --no-deps torch torchvision --index-url https://download.pytorch.org/whl/cpu
RUN pip install --no-cache-dir -r backend/requirements.txt
COPY backend/ ./backend/
COPY --from=geometry-build /geometry/target/release/tracefinity-geometry /app/backend/geometry/target/release/tracefinity-geometry

# frontend: standalone build, which leaves out .next/static and public
COPY --from=frontend-build /frontend/.next/standalone ./
COPY --from=frontend-build /frontend/.next/static ./.next/static
COPY --from=frontend-build /frontend/public ./public

# storage directory
RUN mkdir -p /app/storage/uploads /app/storage/processed /app/storage/outputs

# non-root user (UID 1000). PUID/PGID env vars or --user flag can override.
RUN groupadd -r -g 1000 tracefinity && \
    useradd -r -u 1000 -g tracefinity -d /app -s /sbin/nologin tracefinity

# model caches inside /app so they're writable by any user
RUN mkdir -p /app/.u2net /app/.transparent-background

# nginx: move pid and logs to /tmp so non-root can write them
RUN rm -f /etc/nginx/sites-enabled/default
COPY <<'NGINX_EOF' /etc/nginx/sites-enabled/tracefinity.conf
server {
    listen 3000;
    client_max_body_size 25m;

    # api + storage -> uvicorn (120s timeout for STL generation)
    location /api/ {
        proxy_pass http://127.0.0.1:8000;
        proxy_read_timeout 120s;
        proxy_connect_timeout 10s;
        proxy_send_timeout 30s;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }

    location /storage/ {
        proxy_pass http://127.0.0.1:8000;
        proxy_set_header Host $host;
    }

    # everything else -> next.js
    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
    }
}
NGINX_EOF

# nginx non-root: pid in /tmp, errors to stderr so supervisor passes them to the container log
RUN sed -i 's|pid /run/nginx.pid;|pid /tmp/nginx/nginx.pid;|' /etc/nginx/nginx.conf && \
    sed -i 's|^error_log .*;|error_log stderr;|' /etc/nginx/nginx.conf && \
    grep -q '^error_log stderr;' /etc/nginx/nginx.conf && \
    sed -i 's|^user .*;|user tracefinity;|' /etc/nginx/nginx.conf && \
    grep -q '^user tracefinity;$' /etc/nginx/nginx.conf

# supervisor config. server.js binds $HOSTNAME, which docker sets to the container id
COPY <<SUPERVISOR_EOF /etc/supervisor/conf.d/tracefinity.conf
[supervisord]
nodaemon=true
pidfile=/tmp/supervisor/supervisord.pid
logfile=/tmp/supervisor/supervisord.log
childlogdir=/tmp/supervisor

[program:nginx]
command=nginx -g "daemon off;"
autostart=true
autorestart=true
stdout_logfile=/dev/stdout
stdout_logfile_maxbytes=0
stderr_logfile=/dev/stderr
stderr_logfile_maxbytes=0

[program:backend]
command=uvicorn app.main:app --host 127.0.0.1 --port 8000
directory=/app/backend
environment=STORAGE_PATH="/app/storage"
autostart=true
autorestart=true
stdout_logfile=/dev/stdout
stdout_logfile_maxbytes=0
stderr_logfile=/dev/stderr
stderr_logfile_maxbytes=0

[program:frontend]
command=node server.js
directory=/app
environment=PORT="3001",HOSTNAME="127.0.0.1"
autostart=true
autorestart=true
stdout_logfile=/dev/stdout
stdout_logfile_maxbytes=0
stderr_logfile=/dev/stderr
stderr_logfile_maxbytes=0
SUPERVISOR_EOF

# make all runtime-writable directories accessible to any UID
RUN chmod -R 777 /app/storage /app/.u2net /app/.transparent-background /app/.next && \
    chmod -R 777 /var/lib/nginx /var/log/nginx && \
    mkdir -p /tmp/nginx /tmp/supervisor && chmod 777 /tmp/nginx /tmp/supervisor

# entrypoint handles directory creation and privilege drop
COPY docker-entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

# entrypoint tests (run with: docker run --rm --entrypoint sh <image> /app/tests/test_entrypoint.sh)
COPY tests/test_entrypoint.sh tests/test_nginx_uploads.py /app/tests/
RUN chmod +x /app/tests/test_entrypoint.sh

EXPOSE 3000

# version baked in by CI (release tag or dev-<sha>); "dev" for local builds
ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}

ENV GEMINI_IMAGE_MODEL="gemini-3-pro-image-preview"
ENV STORAGE_PATH=/app/storage
ENV U2NET_HOME=/app/.u2net
# inspyrenet keeps its weights in $TRANSPARENT_BACKGROUND_FILE_PATH/.transparent-background
ENV TRANSPARENT_BACKGROUND_FILE_PATH=/app
ENV NUMBA_CACHE_DIR=/tmp/numba_cache
ENV HOME=/app

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["supervisord", "-c", "/etc/supervisor/conf.d/tracefinity.conf"]
