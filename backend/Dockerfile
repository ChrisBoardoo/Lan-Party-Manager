FROM python:3.11-slim

WORKDIR /app

# Pillow native libs (JPEG/PNG) + ffmpeg for video thumbnail generation
# All packages available on ARM64 (Raspberry Pi 4/5) without modification
RUN apt-get update && apt-get install -y --no-install-recommends \
    libjpeg-dev \
    zlib1g-dev \
    libpng-dev \
    ffmpeg \
    gosu \
    && rm -rf /var/lib/apt/lists/*

# rclone, for the off-site copy an admin can switch on (cloud_backup.py). A
# static Go binary, taken from the official image for the platform being built
# (amd64 or arm64); pinned by digest, bumped by hand like requirements.lock.
COPY --from=rclone/rclone:1.75.2@sha256:2687085f718d3c628f7fdfb77c52a1d344332aed543110bb88088f2c70d43eb5 \
    /usr/local/bin/rclone /usr/local/bin/rclone

# The app runs as this unprivileged user; entrypoint.sh starts as root only to
# hand data/ and uploads/ over to it. uid 1000 on purpose: it's the default `pi`
# user on Raspberry Pi OS, so the Pi's SSH user reads those folders without sudo.
RUN useradd --uid 1000 --user-group --no-create-home --shell /usr/sbin/nologin lpm

# /app stays root-owned and read-only for lpm: without this, every start would
# try (and fail) to write __pycache__ next to the sources.
ENV PYTHONDONTWRITEBYTECODE=1

# glibc gives each thread its own memory arena (up to 8 per core: 32 on a Pi 4),
# and an arena keeps what a thread once needed. Uploads are decoded one at a
# time (uploads.image_work) but by whichever of the ~40 worker threads gets the
# request, so every arena ended up holding an image's peak. Measured 2026-11-10
# (four 15 MP progressive JPEGs in turn, x86): +190 MB kept by default, +76 MB
# with 2 arenas. The cost, threads waiting on each other to allocate, doesn't
# show for one worker that mostly waits on the network and the disk.
ENV MALLOC_ARENA_MAX=2

# requirements.lock pins the transitive tree too (pip freeze from this very base
# image); requirements.txt is the readable list it was generated from.
COPY requirements.txt requirements.lock ./
RUN pip install --no-cache-dir -r requirements.lock

COPY . .

# The sed strips CRLF: a Windows checkout with core.autocrlf breaks the shebang
# (.gitattributes forces LF too — this is the backstop, as in frontend/Dockerfile).
RUN mkdir -p /app/data /app/uploads \
    && chown lpm:lpm /app/data /app/uploads \
    && sed -i 's/\r$//' /app/entrypoint.sh \
    && chmod +x /app/entrypoint.sh

EXPOSE 8000

ENTRYPOINT ["/app/entrypoint.sh"]

# --proxy-headers/--forwarded-allow-ips: trust X-Forwarded-Proto (and -For/-Host)
# from whatever's in front of this container (the bundled Nginx, or a self-hoster's
# own external reverse proxy). Without this, Starlette's redirect_slashes builds
# absolute-URL Location headers from the *literal* connection scheme (always
# "http" here, since Nginx always talks to Uvicorn over plain HTTP) even when the
# original request came in over https — silently downgrading https to http on any
# no-trailing-slash redirect, which strips the Authorization header on the
# client's next hop. "*" is safe here specifically because this port is never
# meant to be reachable directly (only via the bundled Nginx / a self-hoster's own
# reverse proxy in front of it) — see README's self-hosting section.
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips=*"]
