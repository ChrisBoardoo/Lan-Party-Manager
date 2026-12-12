"""Shared upload plumbing: the capped read, the Pillow re-encode, deletion.

The re-encode block below used to be duplicated character-for-character across
five call sites (avatar, avatar/rotate, event cover, cover/rotate, prize photo).
Every copy shared the same three defects:

  * `content = await file.read()` with **no cap at all** — a 100 MB upload was
    buffered whole before anything looked at it. On a Pi that's the difference
    between a slow request and an OOM kill.
  * **no decompression-bomb guard** — a ~1 MB crafted PNG can declare
    100,000x100,000 and ask Pillow to allocate tens of gigabytes.
  * avatar and cover **never deleted the file they replaced**, so every avatar
    anyone ever changed is still on disk forever.

One copy now, hardened once. `file_validation.py` stays pure (no I/O, no Pillow,
no FastAPI) — this module is where the messy parts live. It's `uploads` rather
than `image_upload` because `read_capped` is format-agnostic and router_media
needs it for video.
"""
import io
import os
import shutil
import threading
import uuid
from contextlib import contextmanager
from typing import BinaryIO, Callable, Iterator, Optional, Tuple

from fastapi import HTTPException, UploadFile
from PIL import Image
from starlette.concurrency import run_in_threadpool

from file_validation import detect_mimes

UPLOAD_DIR = os.getenv("UPLOAD_DIR", "./uploads")

# 12 MB covers any phone photo (typically 3-8 MB) and most DSLR JPEGs, while
# rejecting RAW dumps and 60 MB screenshots-of-screenshots.
MAX_IMAGE_BYTES = 12 * 1024 * 1024

# ~30 MP (about 6000x5000). This is the number that actually matters: a 12 MB
# *file* says nothing about decode cost. Peak decode is roughly w*h*3 bytes, so
# 30 MP ≈ 90 MB resident — survivable on a Pi with one uvicorn worker.
MAX_IMAGE_PIXELS = 30_000_000

# A *progressive* JPEG is the exception to "a JPEG is cheap to decode small":
# libjpeg keeps every DCT coefficient of the whole picture in memory to refine
# it scan after scan, `draft` or not — 2 bytes a coefficient, up to 6 bytes a
# pixel (4:4:4). Measured 2026-11-10: a 60 MP progressive JPEG of 688 KB cost
# +357 MB to thumbnail, where the same picture as a baseline JPEG cost +11 MB.
# 15 MP keeps the worst case near the 90 MB budget above. Phone cameras write
# baseline JPEGs; progressive ones come from web exports, rarely that large.
MAX_PROGRESSIVE_JPEG_PIXELS = 15_000_000

# How many images are decoded or encoded at once, process-wide: thumbnails,
# metadata strips, avatars and covers, rotations, card images, video remuxes.
# Each one can cost ~100-250 MB at its peak; on a Pi that also runs other
# containers, a handful of uploads at once used to be enough for the kernel's
# OOM killer. A request waits IMAGE_WORK_WAIT seconds at most for its turn.
IMAGE_WORK_SLOTS = 1
IMAGE_WORK_WAIT = 60

# Deliberately narrower than "whatever Pillow can open": four well-fuzzed
# decoders instead of the long tail (BMP, TIFF, ICO, PPM, ...).
ALLOWED_IMAGE_MIMES = {"image/jpeg", "image/png", "image/webp", "image/gif"}

# Belt to the explicit check's braces — see the note in _decode().
Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS

_image_work = threading.BoundedSemaphore(IMAGE_WORK_SLOTS)


class ImageWorkBusy(Exception):
    """No image slot came free in time."""


@contextmanager
def image_work(wait: Optional[float] = IMAGE_WORK_WAIT) -> Iterator[None]:
    """Hold one of the IMAGE_WORK_SLOTS while decoding or encoding an image.
    `wait=None` waits as long as it takes (the background passes); a request
    gives up after `wait` seconds with ImageWorkBusy. Blocking: call it from a
    worker thread, never on the event loop."""
    if not _image_work.acquire(timeout=wait if wait is not None else -1):
        raise ImageWorkBusy()
    try:
        yield
    finally:
        _image_work.release()


@contextmanager
def image_work_or_503() -> Iterator[None]:
    """image_work() for a request that can't go on without its image."""
    try:
        with image_work(IMAGE_WORK_WAIT):
            yield
    except ImageWorkBusy:
        raise HTTPException(503, "The server is busy with other images. Try again in a minute.")


def is_progressive_jpeg(im: Image.Image) -> bool:
    return bool(im.info.get("progressive") or im.info.get("progression"))


def too_costly_to_decode(im: Image.Image, *, drafted: bool = False) -> bool:
    """True when decoding this (opened, not yet loaded) image would cost more
    memory than the budget above. `drafted`: the caller decodes a JPEG through
    `draft` at a size of its choosing, which bounds a *baseline* JPEG's cost
    whatever its size (Pillow still refuses one above twice MAX_IMAGE_PIXELS
    at open) — never a progressive one's."""
    w, h = im.size
    if is_progressive_jpeg(im):
        return w * h > MAX_PROGRESSIVE_JPEG_PIXELS
    if drafted and im.format in ("JPEG", "MPO"):
        return False
    return w * h > MAX_IMAGE_PIXELS


async def read_capped(file: UploadFile, max_size: int) -> bytes:
    """Read an upload in chunks, aborting as soon as it passes max_size so an
    oversized file is never fully buffered into memory (matters on a Pi)."""
    chunks = bytearray()
    while True:
        chunk = await file.read(1024 * 1024)  # 1 MB
        if not chunk:
            break
        chunks.extend(chunk)
        if len(chunks) > max_size:
            raise HTTPException(400, f"File exceeds {max_size // (1024 * 1024)} MB limit.")
    return bytes(chunks)


_COPY_CHUNK = 1024 * 1024
_HEAD = 64  # what the type check reads (file_validation.detect_mimes: 16 bytes)


def copy_capped(src: BinaryIO, path: str, max_size: int, accept_head: Callable[[bytes], bool]) -> None:
    """Copy an upload into the file at `path` 1 MB at a time: one chunk in
    memory, never the whole file (read_capped held a 100 MB video twice over,
    ~200 MB, until it was written). `accept_head` sees the first chunk before
    anything is written — the type check — and False is a 400. Past `max_size`,
    or on any error, the partial file is deleted. Blocking: run it in a worker
    thread, on the UploadFile's `.file`."""
    try:
        with open(path, "wb") as out:
            head = src.read(max(_COPY_CHUNK, _HEAD))  # whole, or the file is shorter
            if not accept_head(head):
                raise HTTPException(400, "File content does not match its declared type.")
            chunk, size = head, 0
            while chunk:
                size += len(chunk)
                if size > max_size:
                    raise HTTPException(400, f"File exceeds {max_size // (1024 * 1024)} MB limit.")
                out.write(chunk)
                chunk = src.read(_COPY_CHUNK)
    except BaseException:
        try:
            os.remove(path)
        except OSError:
            pass
        raise


def _public_url(subdir: Optional[str], filename: str) -> str:
    return f"/uploads/{subdir}/{filename}" if subdir else f"/uploads/{filename}"


def _disk_path(subdir: Optional[str], filename: str) -> str:
    return os.path.join(UPLOAD_DIR, subdir, filename) if subdir else os.path.join(UPLOAD_DIR, filename)


def _decode(content: bytes, box: Optional[Tuple[int, int]] = None) -> Image.Image:
    """Bytes -> a decoded RGB image, or a 400. With `box`, a JPEG is decoded
    straight at the smallest of 1/1, 1/2, 1/4 or 1/8 that still covers it.

    The explicit pixel check here is the real bomb guard. Setting
    `Image.MAX_IMAGE_PIXELS` is NOT sufficient on its own: Pillow only emits a
    *warning* between 1x and 2x the limit and raises DecompressionBombError
    above 2x, so relying on the global silently admits up to 60 MP. Checking
    `w * h` straight after `open()` — which parses the header and nothing else —
    bounds it before `convert()` allocates anything. A progressive JPEG has a
    lower ceiling (MAX_PROGRESSIVE_JPEG_PIXELS).
    """
    if not detect_mimes(content) & ALLOWED_IMAGE_MIMES:
        raise HTTPException(400, "Unsupported image type. Allowed: JPEG, PNG, WebP, GIF.")

    try:
        img = Image.open(io.BytesIO(content))
        width, height = img.size
        if too_costly_to_decode(img):
            limit = MAX_PROGRESSIVE_JPEG_PIXELS if is_progressive_jpeg(img) else MAX_IMAGE_PIXELS
            raise HTTPException(
                400, f"Image is too large to process ({width}x{height}). Max {limit // 1_000_000} megapixels."
            )
        if box and img.format in ("JPEG", "MPO"):
            img.draft("RGB", box)
        return img.convert("RGB")
    except HTTPException:
        raise
    except Image.DecompressionBombError:
        raise HTTPException(400, "Image is too large to process.")
    except Exception as e:
        raise HTTPException(400, f"Invalid image: {e}")


def remove_upload(url: Optional[str], subdir: Optional[str] = None) -> None:
    """Delete the file behind a public /uploads URL. A missing file is fine —
    not worth failing a request over (mirrors the old _remove_banner_file)."""
    if not url:
        return
    path = _disk_path(subdir, os.path.basename(url))
    if os.path.exists(path):
        try:
            os.remove(path)
        except OSError:
            pass


def copy_upload(url: Optional[str], *, src_subdir: Optional[str], dst_subdir: str, prefix: str) -> Optional[str]:
    """Copy a stored upload under a new name and return its public URL, or None
    when there's nothing to copy (no URL, an external one, a missing file).

    For snapshots that must outlive the original: cards keep the avatar a
    member had at the time, while uploading a new avatar deletes the old file
    (save_image_upload's `replaces`)."""
    if not url or not url.startswith("/uploads/"):
        return None
    src = _disk_path(src_subdir, os.path.basename(url))
    if not os.path.exists(src):
        return None
    filename = f"{prefix}_{uuid.uuid4().hex}{os.path.splitext(src)[1] or '.webp'}"
    os.makedirs(os.path.join(UPLOAD_DIR, dst_subdir), exist_ok=True)
    shutil.copyfile(src, _disk_path(dst_subdir, filename))
    return _public_url(dst_subdir, filename)


def _encode_and_store(content: bytes, subdir: Optional[str], prefix: str, box: Tuple[int, int], quality: int) -> str:
    """The blocking part of save_image_upload — decode, resize, WebP, write —
    run in a worker thread, one image at a time (image_work)."""
    with image_work_or_503():
        img = _decode(content, box)
        img.thumbnail(box)
        filename = f"{prefix}_{uuid.uuid4().hex}.webp"
        target_dir = os.path.join(UPLOAD_DIR, subdir) if subdir else UPLOAD_DIR
        os.makedirs(target_dir, exist_ok=True)
        img.save(os.path.join(target_dir, filename), "WEBP", quality=quality)
    return _public_url(subdir, filename)


# A GIF kept as sent (store_image_or_gif): the browsers decode every frame of
# it, so its screen is smaller than a photo's. Reaction GIFs are under 1 MP.
MAX_GIF_PIXELS = 4_000_000


def store_image_or_gif(content: bytes, *, subdir: str, prefix: str, box: Tuple[int, int], quality: int = 80) -> str:
    """Blocking: run it in a worker thread. For the chat (lot 3 of 1.6.0): a
    GIF is stored as sent — re-encoding an animation costs every frame, and a
    GIF carries no EXIF (media_photos.strip_metadata keeps them as sent too) —
    once its header says it's a real GIF of at most MAX_GIF_PIXELS; reading
    the header decodes nothing. Anything else goes through _encode_and_store:
    WebP, no metadata, one image at a time."""
    if "image/gif" not in detect_mimes(content):
        return _encode_and_store(content, subdir, prefix, box, quality)
    try:
        with Image.open(io.BytesIO(content)) as im:
            fmt, (width, height) = im.format, im.size
    except Exception as e:
        raise HTTPException(400, f"Invalid image: {e}")
    if fmt != "GIF":
        raise HTTPException(400, "File content does not match its declared type.")
    if width * height > MAX_GIF_PIXELS:
        raise HTTPException(400, f"GIF is too large ({width}x{height}). Max {MAX_GIF_PIXELS // 1_000_000} megapixels.")
    filename = f"{prefix}_{uuid.uuid4().hex}.gif"
    os.makedirs(os.path.join(UPLOAD_DIR, subdir), exist_ok=True)
    with open(_disk_path(subdir, filename), "wb") as out:
        out.write(content)
    return _public_url(subdir, filename)


async def save_image_upload(
    file: UploadFile,
    *,
    subdir: Optional[str],
    prefix: str,
    box: Tuple[int, int],
    quality: int = 80,
    replaces: Optional[str] = None,
) -> str:
    """Validate, re-encode to WebP, store, and return the public URL.

    `replaces` is the URL of the file this one supersedes; it's deleted only
    after the new file is safely on disk, so a failed encode never destroys the
    image the user still has.
    """
    content = await read_capped(file, MAX_IMAGE_BYTES)
    # Decoding, resizing and WebP-encoding are CPU work — 2 to 5 s for a 12 MP
    # photo on a Pi 4 — and this is an `async def`: for that long nothing else
    # on the event loop ran, the chat's and the feed's WebSockets included
    # (Q-2 of the 2026-10-20 review). Off the loop, like the backup restore.
    url = await run_in_threadpool(_encode_and_store, content, subdir, prefix, box, quality)
    remove_upload(replaces, subdir)
    return url


def rotate_image_file(
    url: str,
    *,
    subdir: Optional[str],
    prefix: str,
    quality: int = 80,
) -> str:
    """Rotate an already-stored image 90° and return its new public URL.

    Two things here look wasteful and are not:

    * **A new uuid filename every time.** nginx serves /uploads/ as
      `immutable, 30d` (frontend/nginx.conf), so the uuid *is* the cache key.
      Saving in place would leave every browser and proxy showing the old
      orientation for a month with no way to bust it.
    * **`with Image.open(...)`.** Pillow's open is lazy and keeps the file
      handle; on Windows an open handle makes os.remove fail outright. The old
      code never closed it — invisible, because it also never deleted.
    """
    src = _disk_path(subdir, os.path.basename(url))
    if not os.path.exists(src):
        raise HTTPException(404, "Image file not found")

    filename = f"{prefix}_{uuid.uuid4().hex}.webp"
    with image_work_or_503():
        try:
            with Image.open(src) as im:
                if too_costly_to_decode(im):  # only ever our own WebP output, but cheap to check
                    raise HTTPException(400, "Image is too large to process.")
                img = im.convert("RGB").transpose(Image.Transpose.ROTATE_270)
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(400, f"Could not rotate image: {e}")
        img.save(_disk_path(subdir, filename), "WEBP", quality=quality)
    remove_upload(url, subdir)
    return _public_url(subdir, filename)
