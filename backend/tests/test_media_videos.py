"""Gallery videos (1.6.0): their metadata removed by an ffmpeg remux.

/uploads/ is public and a phone video says where it was shot. An upload is
remuxed before it's kept, and refused when that fails; the videos stored
before are remuxed once by a startup catch-up. Most tests stand in for ffmpeg
(the test image has none); the last one runs the real thing when it's there.
"""
import os
import shutil
import subprocess

import pytest

import database
import media_videos
import models
import uploads
from conftest import auth_header, login, make_user

PLACE = b"\xa9xyz+48.8584+002.2945/"
MP4 = b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 8 + b"moov....udta" + PLACE + b"mdat-frames"


def _fake_ffmpeg(monkeypatch, *, code=0, before_writing=None):
    """subprocess.run standing in for ffmpeg: copies the input without PLACE.
    Returns the list of the commands it ran."""
    calls = []

    def run(cmd, **kw):
        calls.append(cmd)
        if before_writing:
            before_writing(cmd)
        if code != 0:
            kw["stderr"].write(b"moov atom not found\n")
            return subprocess.CompletedProcess(cmd, code)
        with open(cmd[cmd.index("-i") + 1], "rb") as src, open(cmd[-1], "wb") as out:
            out.write(src.read().replace(PLACE, b""))
        return subprocess.CompletedProcess(cmd, 0)

    monkeypatch.setattr(media_videos.subprocess, "run", run)
    return calls


def _media_files():
    folder = os.path.join(uploads.UPLOAD_DIR, "media")
    return sorted(os.listdir(folder)) if os.path.isdir(folder) else []


def _upload(client, content=MP4, name="clip.mp4", mime="video/mp4"):
    make_user("filmer")
    tok = login(client, "filmer")
    return client.post("/api/media/upload", files={"file": (name, content, mime)}, headers=auth_header(tok))


def _disk(url):
    return os.path.join(uploads.UPLOAD_DIR, *url.removeprefix("/uploads/").split("/"))


def _count_media():
    s = database.SessionLocal()
    try:
        return s.query(models.MediaItem).count()
    finally:
        s.close()


# ── Upload ────────────────────────────────────────────────────────────────────

def test_an_uploaded_video_is_stored_without_its_location(client, monkeypatch):
    calls = _fake_ffmpeg(monkeypatch)
    resp = _upload(client)
    assert resp.status_code == 200, resp.text
    item = resp.json()
    with open(_disk(item["url"]), "rb") as f:
        stored = f.read()
    assert PLACE not in stored and stored == MP4.replace(PLACE, b"")
    assert item["file_size"] == len(stored)
    cmd = calls[0]
    assert cmd[cmd.index("-map_metadata") + 1] == "-1" and cmd[cmd.index("-c") + 1] == "copy"
    assert cmd[cmd.index("-f") + 1] == "mp4"
    assert not [f for f in _media_files() if f.endswith(".clean")]


@pytest.mark.parametrize("ffmpeg", ["fails", "missing"])
def test_a_video_whose_metadata_cant_be_removed_is_refused(client, monkeypatch, ffmpeg):
    """Nothing kept: no row, no file — not even the uploaded one."""
    if ffmpeg == "fails":
        _fake_ffmpeg(monkeypatch, code=1)
    else:
        def missing(cmd, **kw):
            raise FileNotFoundError("ffmpeg")
        monkeypatch.setattr(media_videos.subprocess, "run", missing)
    resp = _upload(client)
    assert resp.status_code == 400
    assert _count_media() == 0
    assert _media_files() == []


def test_a_video_upload_waits_its_turn_then_answers_503(client, monkeypatch):
    _fake_ffmpeg(monkeypatch)
    monkeypatch.setattr(uploads, "IMAGE_WORK_WAIT", 0.05)
    with uploads.image_work(wait=None):  # another upload's image being decoded
        resp = _upload(client)
    assert resp.status_code == 503
    assert _count_media() == 0 and _media_files() == []


# ── Catch-up ──────────────────────────────────────────────────────────────────

def _stored(filename, content, file_type="video"):
    folder = os.path.join(uploads.UPLOAD_DIR, "media")
    os.makedirs(folder, exist_ok=True)
    with open(os.path.join(folder, filename), "wb") as f:
        f.write(content)
    uid = make_user(f"u_{filename.split('.')[0]}")
    s = database.SessionLocal()
    try:
        item = models.MediaItem(
            filename=filename, original_name=filename, file_type=file_type,
            mime_type="video/quicktime" if file_type == "video" else "image/jpeg",
            file_size=len(content), url=f"/uploads/media/{filename}", uploaded_by=uid,
        )
        s.add(item)
        s.commit()
        return item.id
    finally:
        s.close()


def _row(media_id):
    s = database.SessionLocal()
    try:
        return s.get(models.MediaItem, media_id)
    finally:
        s.close()


def _done():
    s = database.SessionLocal()
    try:
        return s.query(models.AppSetting).filter(models.AppSetting.key == media_videos.DONE_KEY).first() is not None
    finally:
        s.close()


def test_catch_up_remuxes_every_stored_video_once(monkeypatch):
    monkeypatch.setattr(media_videos.shutil, "which", lambda name: "/usr/bin/ffmpeg")
    calls = _fake_ffmpeg(monkeypatch)
    a = _stored("media_1_a.mov", MP4)
    b = _stored("media_1_b.mp4", MP4)
    photo = _stored("media_1_p.jpg", b"\xff\xd8 not touched " + PLACE, file_type="image")

    media_videos.backfill_videos()

    for media_id in (a, b):
        with open(_disk(_row(media_id).url), "rb") as f:
            assert PLACE not in f.read()
        assert _row(media_id).file_size == len(MP4) - len(PLACE)
    with open(_disk(_row(photo).url), "rb") as f:
        assert PLACE in f.read()  # photos are media_photos' business
    assert len(calls) == 2 and _done()
    assert [c[c.index("-f") + 1] for c in calls] == ["mp4", "mov"]  # newest first, each in its own container

    media_videos.backfill_videos()
    assert len(calls) == 2  # done: one query, nothing else


def test_catch_up_without_ffmpeg_tries_again_next_start(monkeypatch):
    monkeypatch.setattr(media_videos.shutil, "which", lambda name: None)
    calls = _fake_ffmpeg(monkeypatch)
    _stored("media_1_a.mov", MP4)
    media_videos.backfill_videos()
    assert calls == [] and not _done()


def test_catch_up_leaves_a_video_it_cant_remux_and_says_so(monkeypatch, caplog):
    monkeypatch.setattr(media_videos.shutil, "which", lambda name: "/usr/bin/ffmpeg")
    _fake_ffmpeg(monkeypatch, code=1)
    media_id = _stored("media_1_broken.mov", MP4)
    media_videos.backfill_videos()
    with open(_disk(_row(media_id).url), "rb") as f:
        assert f.read() == MP4
    assert _done()  # not retried at every start: logged instead
    assert any("media [%d]" % media_id in r.getMessage() for r in caplog.records)
    assert not [f for f in _media_files() if f.endswith(".clean")]


def test_a_video_deleted_while_the_catch_up_remuxes_it_leaves_no_file(monkeypatch):
    monkeypatch.setattr(media_videos.shutil, "which", lambda name: "/usr/bin/ffmpeg")
    media_id = _stored("media_1_gone.mov", MP4)
    path = _disk(_row(media_id).url)

    def deleted_meanwhile(cmd):
        s = database.SessionLocal()
        try:
            s.delete(s.get(models.MediaItem, media_id))
            s.commit()
        finally:
            s.close()
        os.remove(path)
        with open(path, "wb") as f:  # ffmpeg still reads the file it had open
            f.write(MP4)

    _fake_ffmpeg(monkeypatch, before_writing=deleted_meanwhile)
    media_videos.backfill_videos()
    assert not os.path.exists(path)


# ── The real ffmpeg ───────────────────────────────────────────────────────────

@pytest.mark.skipif(shutil.which("ffmpeg") is None or shutil.which("ffprobe") is None, reason="no ffmpeg here")
def test_the_real_remux_drops_the_location_and_keeps_the_rotation(tmp_path):
    """What an iPhone writes: the location as a QuickTime key and as ©xyz, a
    title, and a portrait video stored landscape with a rotation."""
    src, clip = str(tmp_path / "src.mov"), str(tmp_path / "clip.mov")
    subprocess.run([
        "ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=64x32:rate=10:duration=1",
        "-f", "lavfi", "-i", "sine=duration=1", "-c:v", "mpeg4", "-c:a", "aac",
        "-metadata", "location=+48.8584+002.2945/",
        "-metadata", "com.apple.quicktime.location.ISO6709=+48.8584+002.2945+035.000/",
        "-metadata", "title=Chez Alice", "-movflags", "use_metadata_tags", src,
    ], check=True)
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-display_rotation", "90", "-i", src, "-c", "copy",
         "-movflags", "use_metadata_tags", clip], check=True,
    )
    with open(clip, "rb") as f:
        assert b"48.8584" in f.read()

    assert media_videos.strip_video_metadata(clip, wait=None)

    with open(clip, "rb") as f:
        data = f.read()
    assert b"48.8584" not in data and b"Chez Alice" not in data
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "stream=codec_type:stream_side_data=rotation",
         "-of", "compact", clip], capture_output=True, text=True, check=True,
    ).stdout
    assert "codec_type=video" in probe and "codec_type=audio" in probe
    assert "rotation=90" in probe or "rotation=-90" in probe


# ── Streamed to disk ──────────────────────────────────────────────────────────

def test_a_video_is_streamed_to_its_file_never_read_whole(client, monkeypatch):
    """Copied chunk by chunk (here 7 bytes at a time) straight into its file:
    the in-memory reader, which held a 100 MB video twice over, isn't used."""
    import router_media

    def whole_file(*a, **kw):
        raise AssertionError("a video must not be read into memory")

    monkeypatch.setattr(router_media, "read_capped", whole_file)
    monkeypatch.setattr(uploads, "_COPY_CHUNK", 7)
    _fake_ffmpeg(monkeypatch)
    resp = _upload(client)
    assert resp.status_code == 200, resp.text
    with open(_disk(resp.json()["url"]), "rb") as f:
        assert f.read() == MP4.replace(PLACE, b"")


@pytest.mark.parametrize("case", ["too big", "not a video"])
def test_a_refused_video_leaves_no_partial_file(client, monkeypatch, case):
    """Past the cap, or bytes that aren't the type declared: a 400, and nothing
    left on disk (the type is checked on the first chunk, before any write)."""
    import router_media

    calls = _fake_ffmpeg(monkeypatch)
    monkeypatch.setattr(uploads, "_COPY_CHUNK", 7)
    if case == "too big":
        monkeypatch.setattr(router_media, "MAX_SIZE", len(MP4) - 1)
        resp = _upload(client)
    else:
        resp = _upload(client, content=b"<html><script>alert(1)</script></html>")
    assert resp.status_code == 400
    assert _count_media() == 0 and _media_files() == [] and calls == []


# ── Video thumbnail hardening (P2-3) ──────────────────────────────────────────

def test_p2_3_video_thumbnail_rejects_oversized_resolution_and_kills_on_timeout(tmp_path, monkeypatch):
    """P2-3: ffprobe rejects >8.3 MP streams before launching ffmpeg; ffmpeg runs
    under image_work with -threads 1 + scale=1200:-2 and is killed on timeout."""
    video = tmp_path / "clip.mp4"
    video.write_bytes(MP4)
    seen = []

    class _FakeProc:
        def __init__(self, cmd, *, out="", rc=0, timeout_on_wait=False):
            self.cmd = cmd
            self._out = out
            self.returncode = rc
            self._timeout_on_wait = timeout_on_wait
            self.killed = False
            self.waited = 0

        def communicate(self, timeout=None):
            return self._out, ""

        def wait(self, timeout=None):
            self.waited += 1
            if self._timeout_on_wait and not self.killed:
                raise subprocess.TimeoutExpired(self.cmd, timeout)
            if self.cmd[0] == "ffmpeg" and self.returncode == 0 and not self.killed:
                with open(self.cmd[-1], "wb") as f:
                    f.write(b"jpeg-thumb")
            return self.returncode

        def kill(self):
            self.killed = True

    # Case 1: 4000x3000 (12 MP > 8.3 MP) is rejected at ffprobe before ffmpeg starts.
    def popen_huge(cmd, **kw):
        seen.append(cmd)
        if cmd[0] == "ffprobe":
            return _FakeProc(cmd, out="4000x3000\n")
        raise AssertionError("ffmpeg must not start for >8.3 MP video")

    monkeypatch.setattr(media_videos.subprocess, "Popen", popen_huge)
    assert media_videos.generate_video_thumbnail(str(video), str(tmp_path), "huge", wait=0.1) is None
    assert [c[0] for c in seen] == ["ffprobe"]

    # Case 2: 1920x1080 waits on image_work, passes -threads 1 and scale=1200:-2, kills on timeout.
    seen.clear()
    procs = []

    def popen_timeout(cmd, **kw):
        seen.append(cmd)
        if cmd[0] == "ffprobe":
            return _FakeProc(cmd, out="1920x1080\n")
        p = _FakeProc(cmd, timeout_on_wait=True)
        procs.append(p)
        return p

    monkeypatch.setattr(media_videos.subprocess, "Popen", popen_timeout)
    assert media_videos.generate_video_thumbnail(str(video), str(tmp_path), "slow", wait=0.1) is None
    assert len(procs) == 1 and procs[0].killed is True and procs[0].waited == 2
    ff_cmd = procs[0].cmd
    assert ff_cmd[ff_cmd.index("-threads") + 1] == "1"
    assert ff_cmd[ff_cmd.index("-vf") + 1] == "scale=1200:-2"

    # Case 3: blocked image_work slot skips thumbnail cleanly without waiting forever.
    monkeypatch.setattr(media_videos.subprocess, "Popen", lambda cmd, **kw: _FakeProc(cmd, out="1920x1080\n"))
    with uploads.image_work(wait=None):
        assert media_videos.generate_video_thumbnail(str(video), str(tmp_path), "busy", wait=0.02) is None

    # Case 4: valid 1920x1080 produces /uploads/thumbnails/thumb_<name>.jpg.
    thumb = media_videos.generate_video_thumbnail(str(video), str(tmp_path), "ok", wait=0.1)
    assert thumb == "/uploads/thumbnails/thumb_ok.jpg"
    assert (tmp_path / "thumbnails" / "thumb_ok.jpg").read_bytes() == b"jpeg-thumb"

