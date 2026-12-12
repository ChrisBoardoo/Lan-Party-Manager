"""Gallery videos: their metadata removed (1.6.0).

A phone video says where it was shot — ``©xyz`` in an MP4's ``udta`` box,
``com.apple.quicktime.location.ISO6709`` in an iPhone's ``.mov`` — and
``/uploads/`` is public (the recap share link shows the videos too). Photos
have been stripped since 1.5.1 (media_photos.py); a video is remuxed by
ffmpeg: every container and stream tag dropped, chapters and data tracks
(timed metadata) dropped, the video and audio streams copied as they are. No
re-encoding: seconds even for 100 MB on a Pi, and the picture is untouched.
The rotation of a phone video survives — ffmpeg carries it as the stream's
display matrix, not as a tag (checked 2026-11-10 with ffmpeg 7.1, the
backend image's).

An upload is remuxed before it's kept, and refused when that fails: a video
whose metadata can't be removed isn't published. ``backfill_videos`` does the
videos stored before this, once, in the background at startup.
"""
import logging
import os
import shutil
import subprocess
import tempfile
from typing import Optional

from sqlalchemy.orm.exc import StaleDataError

from database import SessionLocal
from models import AppSetting, MediaItem
from uploads import UPLOAD_DIR, image_work

logger = logging.getLogger(__name__)

# A remux copies the streams: a few seconds for 100 MB on a Pi's SD card.
REMUX_TIMEOUT = 300
# ffmpeg's muxer for each extension router_media stores videos under.
_MUXERS = {"mp4": "mp4", "mov": "mov", "webm": "webm", "avi": "avi"}
# Set once the catch-up has gone through every stored video.
DONE_KEY = "videos_metadata_stripped"
# How much of ffmpeg's error output goes to the log.
_STDERR_TAIL = 500


def strip_video_metadata(path: str, wait: Optional[float]) -> bool:
    """Rewrite the video at `path` without its metadata, in place (the new
    file replaces the old one atomically). False when ffmpeg can't — missing,
    an unknown extension, a broken file, too slow —: the file is then left as
    it was. Holds an image slot (uploads.image_work) while ffmpeg runs, so
    raises ImageWorkBusy when none came free within `wait` seconds."""
    muxer = _MUXERS.get(path.rsplit(".", 1)[-1].lower())
    if muxer is None:
        return False
    tmp = f"{path}.clean"
    cmd = [
        "ffmpeg", "-nostdin", "-v", "error", "-y", "-i", path,
        "-map", "0:v?", "-map", "0:a?", "-map_metadata", "-1", "-map_chapters", "-1",
        "-c", "copy", "-f", muxer, tmp,
    ]
    with image_work(wait), tempfile.TemporaryFile() as err:
        try:
            code = subprocess.run(
                cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=err, timeout=REMUX_TIMEOUT,
            ).returncode
        except FileNotFoundError:
            logger.error("ffmpeg is not installed: videos can't have their metadata removed")
            return False
        except (OSError, subprocess.TimeoutExpired) as e:
            logger.warning("Could not remove a video's metadata: %s", e)
            _remove_quietly(tmp)
            return False
        if code != 0 or not os.path.exists(tmp) or os.path.getsize(tmp) == 0:
            err.seek(max(0, err.seek(0, os.SEEK_END) - _STDERR_TAIL))
            logger.warning(
                "Could not remove a video's metadata (ffmpeg exit %s): %s",
                code, err.read().decode("utf-8", "replace").strip(),
            )
            _remove_quietly(tmp)
            return False
    os.replace(tmp, path)
    return True


# ── Catch-up for videos stored before 1.6.0 ───────────────────────────────────

def backfill_videos() -> None:
    """Remux every stored video, once. Done when DONE_KEY is in app_settings:
    a restart halfway starts over (remuxing a video twice changes nothing),
    and a backup restored from before 1.6.0, without the key, goes through
    again. A video that can't be remuxed is logged and left as it is. Run in
    the background at startup (main.py), so it never raises."""
    try:
        db = SessionLocal()
        try:
            if db.query(AppSetting.id).filter(AppSetting.key == DONE_KEY).first():
                return
            ids = [
                media_id
                for (media_id,) in db.query(MediaItem.id)
                .filter(MediaItem.file_type == "video")
                .order_by(MediaItem.id.desc())  # newest first: those are on screen
                .all()
            ]
        finally:
            db.close()
        if ids and shutil.which("ffmpeg") is None:
            logger.error("ffmpeg is not installed: %d stored videos keep their metadata", len(ids))
            return  # not marked done: the next start, with ffmpeg, does them
        failed = [media_id for media_id in ids if not _backfill_one(media_id)]
        if failed:
            logger.warning("Video catch-up: could not remove the metadata of media %s", failed)
        logger.info("Video catch-up: %d of %d videos remuxed", len(ids) - len(failed), len(ids))
        db = SessionLocal()
        try:
            if not db.query(AppSetting.id).filter(AppSetting.key == DONE_KEY).first():
                db.add(AppSetting(key=DONE_KEY, value="1"))
                db.commit()
        finally:
            db.close()
    except Exception:
        logger.exception("Video catch-up failed")


def _backfill_one(media_id: int) -> bool:
    """False only when the video is there and couldn't be remuxed."""
    db = SessionLocal()
    path = None
    try:
        item = db.get(MediaItem, media_id)
        if item is None or item.file_type != "video":
            return True
        path = os.path.join(UPLOAD_DIR, "media", item.filename)
        if not os.path.exists(path):
            return True
        if not strip_video_metadata(path, wait=None):
            return False
        # Deleted by a request while ffmpeg ran: the remux put its file back.
        db.expunge_all()
        item = db.get(MediaItem, media_id)  # a fresh read
        if item is None:
            _remove_quietly(path)
            return True
        item.file_size = os.path.getsize(path)
        db.commit()
        return True
    except StaleDataError:
        db.rollback()
        if path:
            _remove_quietly(path)
        return True
    except Exception:
        db.rollback()
        logger.exception("Video catch-up failed for media %s", media_id)
        return False
    finally:
        db.close()


def _remove_quietly(path: str) -> None:
    try:
        os.remove(path)
    except OSError:
        pass
