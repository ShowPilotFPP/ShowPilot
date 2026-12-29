# ============================================================
# ShowPilot — Server Dockerfile
# ============================================================
# Two-stage build:
#   Stage 1 (builder) — installs build tools, compiles native deps
#                       (better-sqlite3, bcrypt). Heavy.
#   Stage 2 (runtime) — Debian (slim) + Node + the compiled node_modules.
#
# Debian, not Alpine: automatic lyrics (onnxruntime) and the fast version of
# the free announcement voices only come as builds for regular (glibc) Linux.
# better-sqlite3 needs python3 + make + g++ at build time; we don't include
# them in the runtime image.
#
# Both stages must use the same base, so the compiled parts match. The node
# user is UID 1000 on both Debian and Alpine: people's data folders rely on it.
# ============================================================

# ---------- Stage 1: build native dependencies ----------
FROM node:22-trixie-slim AS builder

# Build tools for better-sqlite3 / bcrypt native compilation
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /build

# Copy only manifests first so this layer caches across rebuilds when
# package.json hasn't changed. (Big deal — recompiling better-sqlite3 takes 30s+)
COPY package.json package-lock.json* ./

# Install production deps. Prefer `npm ci` when a lockfile is present (faster,
# deterministic). Fall back to `npm install` if no lockfile exists yet — this
# lets the Dockerfile work right after `git clone` even if the project hasn't
# committed a package-lock.json. Lockfile users get pinned versions; non-lock
# users get the latest matching package.json semver ranges.
RUN if [ -f package-lock.json ]; then \
        npm ci --omit=dev --no-audit --no-fund; \
    else \
        npm install --omit=dev --no-audit --no-fund; \
    fi

# ---------- Stage 2: runtime ----------
FROM node:22-trixie-slim

# Run in production mode so Express never serves stack traces / file paths to
# clients on an error (v0.33.291+). The app also has a final error handler as
# a backstop, but setting this is defense in depth for the Docker image.
ENV NODE_ENV=production

# Minimal runtime deps. tini is a tiny init that handles signals correctly —
# without it, SIGTERM from `docker stop` doesn't reach the Node process
# cleanly, and the container takes 10s to die instead of 1s.
#
# The rest came with Alpine but not with Debian slim:
#   ca-certificates — cloudflared (Cloudflare Tunnel) checks certificates with it
#   procps          — pgrep, used to clean up a leftover cloudflared
#   tzdata          — so a TZ setting works for every program
#   wget            — people's own compose health checks may call it
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini ffmpeg ca-certificates procps tzdata wget \
 && rm -rf /var/lib/apt/lists/* \
 && { [ -e /sbin/tini ] || ln -s /usr/bin/tini /sbin/tini; }

WORKDIR /app

# Copy compiled node_modules from builder
COPY --from=builder /build/node_modules ./node_modules

# Copy the application source
COPY . .

# Don't ship any local config that snuck in (would leak secrets), but DO keep
# config.example.js — server.js falls back to it if config.js isn't mounted,
# making "docker run" smoke-test friendly without compromising security
# (config.example.js has placeholder values, not real secrets).
RUN rm -f config.js

# Data directory for SQLite + cover art uploads.
# Mark as a volume so users remember to mount it.
RUN mkdir -p /app/data /app/data/covers
VOLUME ["/app/data"]

# Run as non-root for safety. the Node image ships a `node` user (UID 1000).
RUN chown -R node:node /app
USER node

# Default port — override with PORT env var in compose if needed
EXPOSE 3100

# Healthcheck — hits the /health endpoint which returns 200 OK once Node is
# accepting connections. The path is /health (not /api/health).
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:3100/health', r => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server.js"]
