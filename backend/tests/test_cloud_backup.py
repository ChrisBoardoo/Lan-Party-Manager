"""Off-site copy to the admin's cloud storage (cloud_backup.py, 0.6b of the
1.6.0 roadmap).

Most tests replace rclone with a recorder: what gets pinned is what LPM asks
of it (the commands, the memory flags, the encryption layer in the config),
what it keeps (status, refreshed token) and what it never shows (the token
and the password stay out of every response). The last tests run the real
rclone against a local WebDAV server when an rclone binary is available
(LPM_TEST_RCLONE, or `rclone` on the PATH): skipped in CI, run before a
release.
"""
import gzip
import io
import json
import os
import shutil
import socket
import sqlite3
import subprocess
import tarfile
import time

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import cloud_backup
import router_backup
from models import ActivityLog, AppSetting, AuditLog
from conftest import _db_path, auth_header, login, make_user, run_concurrently

TOKEN = (
    '{"access_token":"ya29.SECRET-ACCESS","token_type":"Bearer",'
    '"refresh_token":"1//SECRET-REFRESH","expiry":"2026-11-08T14:00:00.5+01:00"}'
)
DRIVE = f"""[lpm]
type = drive
scope = drive.file
token = {TOKEN}
team_drive =
"""
PASSWORD = "correct horse battery staple"


@pytest.fixture
def admin(client):
    make_user("boss", role="admin")
    return auth_header(login(client, "boss"))


@pytest.fixture
def member(client):
    make_user("pleb")
    return auth_header(login(client, "pleb"))


@pytest.fixture(autouse=True)
def _isolate(monkeypatch):
    monkeypatch.setattr(cloud_backup, "DB_PATH", _db_path)
    monkeypatch.setattr(cloud_backup, "_version_cache", {cloud_backup.RCLONE_BIN: "rclone v1.75.2"})
    yield
    assert not cloud_backup.is_running()


def _configure(client, admin, **extra):
    body = {"remote": DRIVE, "password": PASSWORD, "path": "LPM", **extra}
    r = client.put("/api/backup/cloud", json=body, headers=admin)
    assert r.status_code == 200, r.text
    return r.json()


class FakeRclone:
    """Stands in for _rclone/_obscure: records each call and the config file
    LPM wrote for it; `fail` maps the first argument ("copy"…) to an error."""

    def __init__(self, monkeypatch, fail=None, refresh_token=None, files=3, size=1000):
        self.calls, self.configs, self.fail = [], [], fail or {}
        self.db_copies = []  # the database copies sent, gunzipped
        self.refresh_token, self.files, self.size = refresh_token, files, size
        monkeypatch.setattr(cloud_backup, "_obscure", lambda password, workdir: "OBSCURED")
        monkeypatch.setattr(cloud_backup, "_rclone", self)

    def __call__(self, args, config_path, workdir, timeout):
        self.calls.append(args)
        with open(config_path, encoding="utf-8") as f:
            self.configs.append(f.read())
        if args[0] in self.fail:
            raise cloud_backup.RcloneFailed(self.fail[args[0]])
        if args[0] == "copyto":
            assert os.path.getsize(args[1]) > 0
            if args[1].endswith(".db.gz"):
                with gzip.open(args[1], "rb") as f:
                    self.db_copies.append(f.read())
        if self.refresh_token:
            with open(config_path, "w", encoding="utf-8") as f:
                f.write(self.configs[-1].replace(TOKEN, self.refresh_token))
        result = cloud_backup._Result()
        if args[0] == "copy":
            result.files, result.bytes = self.files, self.files * self.size
        return result


def _fake_popen(monkeypatch, lines, returncode=0, seen=None):
    class Proc:
        def __init__(self):
            self.returncode = returncode
            self.stderr = iter(lines)

        def wait(self):
            return returncode

        def kill(self):
            pass

    def popen(cmd, **kwargs):
        if seen is not None:
            seen["cmd"], seen["env"] = cmd, kwargs["env"]
        return Proc()

    monkeypatch.setattr(cloud_backup.subprocess, "Popen", popen)


# ── The pasted remote ─────────────────────────────────────────────────────────

def test_a_drive_remote_parses_with_its_json_token_intact():
    remote = cloud_backup.parse_remote(DRIVE)
    assert (remote.name, remote.type) == ("lpm", "drive")
    assert remote.options["token"] == TOKEN
    assert remote.options["scope"] == "drive.file"
    assert cloud_backup.parse_remote(remote.to_text()).options == remote.options


@pytest.mark.parametrize("text, fragment", [
    ("", "rclone config show"),
    ("just some text", "Not an rclone configuration"),
    ("[a]\ntype = drive\n[b]\ntype = drive\n", "exactly one"),
    ("[x]\ntype = local\n", "isn't supported"),
    ("[x]\ntype = crypt\nremote = y:\n", "isn't supported"),
    ("[x]\ntype = alias\nremote = /app/data\n", "isn't supported"),
    ("[x]\nhost = example.org\n", "isn't supported"),
    ("[x]\ntype = sftp\nhost = h\nssh = sh -c 'id'\n", "runs a program"),
    ("[x]\ntype = webdav\nurl = https://h\nbearer_token_command = id\n", "runs a program"),
    ("[x]\ntype = sftp\nmd5sum_command = id\n", "runs a program"),
    ("[x]\ntype = drive\nWeird-Key = 1\n", "Unexpected option"),
    ("[x]\ntype = drive\ntoken = a\n  b\n", "several lines"),
    ("[bad/name]\ntype = drive\n", "remote's name"),
    # The server's own identity (a cloud VM's metadata server, the Azure CLI,
    # an SSH agent, a Kerberos ticket), whatever the spelling of "on".
    ("[x]\ntype = gcs\nenv_auth = true\nendpoint = https://h\n", "own identity"),
    ("[x]\ntype = s3\nenv_auth = TRUE\n", "own identity"),
    ("[x]\ntype = s3\nenv_auth = 1\n", "own identity"),
    ("[x]\ntype = s3\nenv_auth = \"true\"\n", "own identity"),
    ("[x]\ntype = azureblob\nuse_msi = True\n", "own identity"),
    ("[x]\ntype = azureblob\nmsi_client_id = 1234\n", "own identity"),
    ("[x]\ntype = azureblob\nmsi_mi_res_id = /subscriptions/x\n", "own identity"),
    ("[x]\ntype = azureblob\nuse_az = t\n", "own identity"),
    ("[x]\ntype = sftp\nhost = h\nkey_use_agent = yes\n", "own identity"),
    ("[x]\ntype = smb\nhost = h\nuse_kerberos = true\n", "own identity"),
    # Files, sockets and ticket caches on the server.
    ("[x]\ntype = sftp\nhost = h\nkey_file = /app/data/secret_key\n", "names a file"),
    ("[x]\ntype = sftp\nhost = h\nknown_hosts_file = ~/.ssh/known_hosts\n", "names a file"),
    ("[x]\ntype = gcs\nservice_account_file = /proc/self/environ\n", "names a file"),
    ("[x]\ntype = s3\nshared_credentials_file = /root/.aws/credentials\n", "names a file"),
    ("[x]\ntype = box\nbox_config_file = /etc/passwd\n", "names a file"),
    ("[x]\ntype = azureblob\nclient_certificate_path = /x.pem\n", "names a file"),
    ("[x]\ntype = webdav\nurl = http://h\nunix_socket = /var/run/docker.sock\n", "names a file"),
    ("[x]\ntype = smb\nhost = h\nkerberos_ccache = /tmp/krb5cc_1000\n", "names a file"),
    # Other spellings of the same keys never get that far.
    ("[x]\ntype = gcs\nENV_AUTH = true\n", "Unexpected option"),
    ("[x]\ntype = azureblob\nUse_Msi = true\n", "Unexpected option"),
    ("[x]\ntype = sftp\nKey_File = /x\n", "Unexpected option"),
    ("[x]\ntype = webdav\nunix-socket = /x\n", "Unexpected option"),
    ("[x]\ntype = s3\nenv_auth = false\nenv_auth = true\n", "Not an rclone configuration"),  # a duplicate
    ("[x]\ntype = sftp\nkey_file =\nkey_file = /x\n", "Not an rclone configuration"),
    # Google Drive: drive.file only (rclone's default, with no scope, is the whole Drive).
    ("[x]\ntype = drive\ntoken = t\n", "scope = drive.file"),
    ("[x]\ntype = drive\nscope = drive\ntoken = t\n", "scope = drive.file"),
    ("[x]\ntype = drive\nscope = drive.readonly\n", "scope = drive.file"),
    ("[x]\ntype = drive\nscope = drive.file,drive\n", "scope = drive.file"),
])
def test_a_remote_outside_the_rules_is_refused(text, fragment):
    with pytest.raises(cloud_backup.CloudBackupError) as e:
        cloud_backup.parse_remote(text)
    assert fragment in str(e.value)


@pytest.mark.parametrize("text", [
    # What `rclone config` writes: switched off, or left empty.
    "[s3]\ntype = s3\nprovider = AWS\nenv_auth = false\naccess_key_id = AK\nsecret_access_key = SK\nregion = eu-west-3\n",
    "[az]\ntype = azureblob\naccount = a\nkey = k\nenv_auth = False\nuse_msi = 0\nuse_az = f\nmsi_object_id =\n",
    "[g]\ntype = drive\nclient_id =\nscope = drive.file\nroot_folder_id =\nservice_account_file =\ntoken = {}\n",
    "[k]\ntype = sftp\nhost = h\nuser = u\nkey_pem = -----BEGIN KEY-----\\nAAAA\\n-----END KEY-----\nkey_file =\n"
    "key_use_agent = false\n",
    "[g]\ntype = gcs\nservice_account_credentials = {\"type\": \"service_account\"}\n",
])
def test_switched_off_and_inline_forms_are_accepted(text):
    remote = cloud_backup.parse_remote(text)
    assert cloud_backup.parse_remote(remote.to_text()).options == remote.options


@pytest.mark.parametrize("path", ["", "/", "../up", "a/../b", "a:b", "a\\b", "x" * 201])
def test_a_folder_outside_the_rules_is_refused(path):
    with pytest.raises(cloud_backup.CloudBackupError):
        cloud_backup.check_path(path)


def test_folders_are_trimmed_of_slashes():
    assert cloud_backup.check_path("/Backups/LPM/") == "Backups/LPM"


# ── The settings API ──────────────────────────────────────────────────────────

def test_members_cannot_see_or_change_it(client, member):
    assert client.get("/api/backup/cloud", headers=member).status_code == 403
    assert client.put("/api/backup/cloud", json={"remote": DRIVE}, headers=member).status_code == 403
    assert client.post("/api/backup/cloud/run", headers=member).status_code == 403
    assert client.post("/api/backup/cloud/test", headers=member).status_code == 403
    assert client.delete("/api/backup/cloud", headers=member).status_code == 403


def test_the_token_and_the_password_never_go_back_out(client, admin, db):
    out = _configure(client, admin, keep_days=14)
    assert out["configured"] is True and out["password_set"] is True
    assert (out["remote_name"], out["remote_type"], out["path"], out["keep_days"]) == ("lpm", "drive", "LPM", 14)
    for response in (json.dumps(out), client.get("/api/backup/cloud", headers=admin).text,
                     client.get("/api/settings/", headers=admin).text):
        assert "SECRET" not in response and PASSWORD not in response
    audit = db.query(AuditLog).filter(AuditLog.action == "cloud_backup_updated").one()
    assert "SECRET" not in audit.details and PASSWORD not in audit.details
    assert "remote=drive" in audit.details and "password=changed" in audit.details


def test_the_generic_settings_api_cannot_write_the_secrets(client, admin):
    for key in ("cloud_backup_remote", "cloud_backup_password", "cloud_backup_enabled"):
        r = client.put(f"/api/settings/{key}", json={"value": "x"}, headers=admin)
        assert r.status_code == 400


def test_switching_on_needs_a_storage_and_a_password(client, admin):
    assert client.put("/api/backup/cloud", json={"enabled": True}, headers=admin).status_code == 400
    r = client.put("/api/backup/cloud", json={"enabled": True, "remote": DRIVE}, headers=admin)
    assert r.status_code == 400
    assert client.get("/api/backup/cloud", headers=admin).json()["remote_type"] is None  # nothing half-written
    r = client.put("/api/backup/cloud", json={"enabled": True, "remote": DRIVE, "password": PASSWORD}, headers=admin)
    assert r.status_code == 200 and r.json()["enabled"] is True


def test_a_short_password_is_refused(client, admin):
    r = client.put("/api/backup/cloud", json={"remote": DRIVE, "password": "short"}, headers=admin)
    assert r.status_code == 400


def test_a_new_password_needs_a_new_folder(client, admin):
    _configure(client, admin)
    r = client.put("/api/backup/cloud", json={"password": "another long password"}, headers=admin)
    assert r.status_code == 400 and "new folder" in r.json()["detail"]
    assert client.put("/api/backup/cloud", json={"password": PASSWORD}, headers=admin).status_code == 200
    r = client.put("/api/backup/cloud", json={"password": "another long password", "path": "LPM-2"}, headers=admin)
    assert r.status_code == 200 and r.json()["path"] == "LPM-2"


def test_disconnecting_forgets_the_secrets_but_not_where_the_copies_are(client, admin, db):
    _configure(client, admin, enabled=True, path="Backups/LPM")
    out = client.delete("/api/backup/cloud", headers=admin).json()
    assert (out["configured"], out["enabled"], out["password_set"], out["path"]) == (False, False, False, "Backups/LPM")
    stored = {s.key: s.value for s in db.query(AppSetting).all()}
    assert stored.get("cloud_backup_remote") is None and stored.get("cloud_backup_password") is None


def test_send_now_is_refused_until_configured(client, admin):
    assert client.post("/api/backup/cloud/run", headers=admin).status_code == 400


def test_send_now_says_so_when_rclone_is_missing(client, admin, monkeypatch):
    _configure(client, admin)
    monkeypatch.setattr(cloud_backup, "_version_cache", {cloud_backup.RCLONE_BIN: None})
    r = client.post("/api/backup/cloud/run", headers=admin)
    assert r.status_code == 400 and "rclone" in r.json()["detail"]
    assert client.get("/api/backup/cloud", headers=admin).json()["rclone_version"] is None


# ── A run ─────────────────────────────────────────────────────────────────────

def test_a_run_sends_the_database_then_the_uploads_then_prunes(client, admin, monkeypatch):
    _configure(client, admin, keep_days=21)
    media = os.path.join(cloud_backup.UPLOAD_DIR, "media")
    os.makedirs(media, exist_ok=True)
    with open(os.path.join(media, "photo.jpg"), "wb") as f:
        f.write(b"jpeg")
    fake = FakeRclone(monkeypatch)
    assert cloud_backup.run_cloud_backup("manual") is True

    assert [c[0] for c in fake.calls] == ["copyto", "copy", "delete"]
    assert fake.calls[0][2].startswith("lpmcrypt:db/lanparty_") and fake.calls[0][2].endswith(".db.gz")
    assert fake.calls[1][1:] == [cloud_backup.UPLOAD_DIR, "lpmcrypt:uploads"]  # copy: never sync
    assert fake.calls[2] == ["delete", "lpmcrypt:db", "--min-age", "21d"]
    config = fake.configs[0]
    assert "[lpmremote]\ntype = drive\n" in config and TOKEN in config
    assert "[lpmcrypt]\ntype = crypt\nremote = lpmremote:LPM\npassword = OBSCURED\n" in config
    assert PASSWORD not in config

    status = client.get("/api/backup/cloud", headers=admin).json()["status"]
    assert status["ok"] is True and status["error"] is None and status["trigger"] == "manual"
    assert status["files"] == 3 and status["bytes"] == 3000 and status["db_bytes"] > 0
    assert status["last_ok_at"] == status["last_run_at"]
    leftovers = [n for n in os.listdir(os.path.dirname(_db_path)) if n.startswith("lpm_cloud_")]
    assert leftovers == []  # the snapshot and the config file are gone


def test_the_memory_flags_go_on_every_call(monkeypatch, tmp_path):
    seen = {}
    _fake_popen(monkeypatch, [
        json.dumps({"level": "info", "msg": "Copied (new)", "size": 1234, "object": "a.jpg"}) + "\n",
        json.dumps({"level": "info", "msg": "Copied (replaced existing)", "size": 10, "object": "b"}) + "\n",
        json.dumps({"level": "info", "msg": "There was nothing to transfer"}) + "\n",
    ], seen=seen)
    monkeypatch.setenv("RCLONE_CONFIG_EVIL_TYPE", "local")
    result = cloud_backup._rclone(["copy", "a", "b"], "conf", str(tmp_path), 60)
    assert (result.files, result.bytes) == (2, 1244)
    cmd = " ".join(seen["cmd"])
    for flag in ("--transfers 1", "--checkers 1", "--buffer-size 0", "--dropbox-chunk-size 8M",
                 "--b2-chunk-size 5M", "--s3-upload-concurrency 1", "--config conf"):
        assert flag in cmd
    assert (seen["env"]["GOMEMLIMIT"], seen["env"]["GOGC"]) == ("32MiB", "20")
    assert not any(k.startswith("RCLONE_") for k in seen["env"])  # nothing from the container's env


def test_rclone_errors_end_up_in_the_message(monkeypatch, tmp_path):
    _fake_popen(monkeypatch, [
        json.dumps({"level": "error", "msg": "couldn't list: 401 Unauthorized", "object": "uploads"}) + "\n",
        "plain text line\n",
    ], returncode=1)
    with pytest.raises(cloud_backup.RcloneFailed) as e:
        cloud_backup._rclone(["copy", "a", "b"], "conf", str(tmp_path), 60)
    assert "uploads: couldn't list: 401 Unauthorized" in str(e.value) and "plain text line" in str(e.value)


def test_nothing_runs_while_switched_off(client, admin, monkeypatch):
    _configure(client, admin, enabled=False)
    fake = FakeRclone(monkeypatch)
    cloud_backup.run_scheduled_cloud_backup()
    assert fake.calls == []
    client.put("/api/backup/cloud", json={"enabled": True}, headers=admin)
    cloud_backup.run_scheduled_cloud_backup()
    assert [c[0] for c in fake.calls] == ["copyto", "copy", "delete"]


def test_a_failed_upload_still_prunes_and_is_reported(client, admin, monkeypatch):
    _configure(client, admin)
    fake = FakeRclone(monkeypatch, fail={"copy": "quota exceeded"})
    assert cloud_backup.run_cloud_backup() is False
    assert [c[0] for c in fake.calls] == ["copyto", "copy", "delete"]
    status = client.get("/api/backup/cloud", headers=admin).json()["status"]
    assert status["ok"] is False and "uploads: quota exceeded" in status["error"]
    assert status["last_ok_at"] is None


def test_a_failed_database_upload_stops_the_run(client, admin, monkeypatch):
    _configure(client, admin)
    fake = FakeRclone(monkeypatch, fail={"copyto": "401 Unauthorized"})
    assert cloud_backup.run_cloud_backup() is False
    assert [c[0] for c in fake.calls] == ["copyto"]  # no retention without today's copy


def test_admins_hear_about_the_first_failure_of_a_streak_only(client, admin, monkeypatch, db):
    make_user("coadmin", role="admin")
    _configure(client, admin)

    def notices():
        return db.query(ActivityLog).filter(ActivityLog.action == "cloud_backup_failed").count()

    FakeRclone(monkeypatch, fail={"copyto": "down"})
    cloud_backup.run_cloud_backup()
    assert notices() == 2  # one per admin, addressed to them
    cloud_backup.run_cloud_backup()
    assert notices() == 2  # still failing: no new notice
    FakeRclone(monkeypatch)
    assert cloud_backup.run_cloud_backup() is True
    FakeRclone(monkeypatch, fail={"copyto": "down again"})
    cloud_backup.run_cloud_backup()
    assert notices() == 4
    status = client.get("/api/backup/cloud", headers=admin).json()["status"]
    assert status["ok"] is False and status["last_ok_at"] is not None  # when it last worked


def test_a_refreshed_token_is_kept(client, admin, monkeypatch, db):
    _configure(client, admin)
    new_token = TOKEN.replace("SECRET-REFRESH", "ROTATED-REFRESH")
    FakeRclone(monkeypatch, refresh_token=new_token)
    assert cloud_backup.run_cloud_backup() is True
    db.expire_all()
    assert cloud_backup.load_config(db).remote.options["token"] == new_token


def test_one_run_at_a_time(client, admin, monkeypatch):
    _configure(client, admin)
    FakeRclone(monkeypatch)
    assert cloud_backup._run_lock.acquire(blocking=False)
    try:
        assert cloud_backup.run_cloud_backup() is False
        assert client.post("/api/backup/cloud/run", headers=admin).status_code == 409
        assert client.post("/api/backup/cloud/test", headers=admin).status_code == 409
        assert client.delete("/api/backup/cloud", headers=admin).status_code == 409
        assert client.get("/api/backup/cloud", headers=admin).json()["running"] is True
    finally:
        cloud_backup._run_lock.release()


def test_two_send_now_clicks_start_one_run(client, admin, monkeypatch):
    _configure(client, admin)
    fake = FakeRclone(monkeypatch)
    started = run_concurrently(lambda: cloud_backup.start_run(), lambda: cloud_backup.start_run())
    assert sorted(started) == [False, True]
    deadline = time.monotonic() + 10
    while cloud_backup.is_running() and time.monotonic() < deadline:
        time.sleep(0.02)
    assert [c[0] for c in fake.calls] == ["copyto", "copy", "delete"]


def test_the_connection_test_writes_then_deletes_a_probe(client, admin, monkeypatch):
    _configure(client, admin)
    fake = FakeRclone(monkeypatch)
    assert client.post("/api/backup/cloud/test", headers=admin).json() == {"ok": True, "error": None}
    assert fake.calls[0][0] == "copyto" and fake.calls[0][2] == "lpmcrypt:.lpm-check"
    assert fake.calls[1] == ["deletefile", "lpmcrypt:.lpm-check"]
    FakeRclone(monkeypatch, fail={"copyto": "403 Forbidden"})
    assert client.post("/api/backup/cloud/test", headers=admin).json() == {"ok": False, "error": "403 Forbidden"}


# ── Copies of the database: no remote, no password, switched off ─────────────

def test_every_copy_of_the_database_resets_the_cloud_copy_keys():
    # The other write-only secrets (the Wargaming key) are pinned by their own tests.
    cloud = {k: v for k, v in router_backup.SNAPSHOT_SETTINGS.items() if k.startswith("cloud_backup_")}
    assert cloud == {
        cloud_backup.KEY_REMOTE: None, cloud_backup.KEY_PASSWORD: None, cloud_backup.KEY_ENABLED: "false",
    }


def _secrets_in(raw: bytes) -> list:
    return [s for s in (b"SECRET", b"ROTATED", PASSWORD.encode()) if s in raw]


def _cloud_settings(raw: bytes, tmp_path) -> dict:
    """The cloud_backup_* rows of a database copy, after checking the rest
    came through."""
    path = tmp_path / "copy.db"
    path.write_bytes(raw)
    conn = sqlite3.connect(str(path))
    try:
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert conn.execute("SELECT username FROM users").fetchall() == [("boss",)]
        return dict(conn.execute("SELECT key, value FROM app_settings WHERE key LIKE 'cloud_backup_%'"))
    finally:
        conn.close()


def _export(client, admin, monkeypatch) -> bytes:
    monkeypatch.setattr(router_backup, "DB_PATH", _db_path)
    r = client.get("/api/backup/export", headers=admin)
    assert r.status_code == 200
    return r.content


def _live_config_is_intact(db, token=TOKEN):
    db.expire_all()
    cfg = cloud_backup.load_config(db)
    assert cfg.enabled is True and cfg.password == PASSWORD and cfg.remote.options["token"] == token


def test_an_export_leaves_the_remote_and_the_password_behind(client, admin, monkeypatch, tmp_path, db):
    _configure(client, admin, enabled=True, path="Backups/LPM")
    # A refreshed token rewrites the remote: two values of it went through the database.
    rotated = TOKEN.replace("SECRET-REFRESH", "ROTATED-REFRESH")
    FakeRclone(monkeypatch, refresh_token=rotated)
    assert cloud_backup.run_cloud_backup() is True

    with tarfile.open(fileobj=io.BytesIO(_export(client, admin, monkeypatch)), mode="r:gz") as tar:
        raw = tar.extractfile("lanparty.db").read()
    assert _secrets_in(raw) == []  # not even in the file's free space
    settings = _cloud_settings(raw, tmp_path)
    assert (settings["cloud_backup_remote"], settings["cloud_backup_password"]) == (None, None)
    assert settings["cloud_backup_enabled"] == "false"
    assert settings["cloud_backup_path"] == "Backups/LPM"  # where the copies are, still
    assert json.loads(settings["cloud_backup_status"])["ok"] is True
    _live_config_is_intact(db, rotated)
    snapshots = [n for n in os.listdir(os.path.dirname(_db_path)) if n.startswith("lanparty_snapshot_")]
    assert snapshots == []


def test_the_cloud_copy_of_the_database_leaves_them_behind_too(client, admin, monkeypatch, tmp_path, db):
    """Restoring it needs the remote and the password anyway, to fetch and
    decrypt it: the admin pastes them again afterwards, as for any archive."""
    _configure(client, admin, enabled=True)
    fake = FakeRclone(monkeypatch)
    assert cloud_backup.run_cloud_backup() is True
    (raw,) = fake.db_copies
    assert _secrets_in(raw) == []
    settings = _cloud_settings(raw, tmp_path)
    assert (settings["cloud_backup_remote"], settings["cloud_backup_password"]) == (None, None)
    assert settings["cloud_backup_enabled"] == "false"
    _live_config_is_intact(db)


def test_a_restored_export_comes_back_with_cloud_copy_off(client, admin, monkeypatch, tmp_path):
    _configure(client, admin, enabled=True, path="Backups/LPM")
    body = _export(client, admin, monkeypatch)

    # Restored as another instance's database: the suite's own stays as it is.
    other = tmp_path / "other" / "lanparty.db"
    other.parent.mkdir()
    monkeypatch.setattr(router_backup, "DB_PATH", str(other))
    monkeypatch.setattr(router_backup, "UPLOAD_DIR", str(tmp_path / "other" / "uploads"))
    monkeypatch.setattr(router_backup, "_schedule_restart", lambda: None)
    r = client.post("/api/backup/import", content=body, headers={**admin, "Content-Type": "application/gzip"})
    assert r.status_code == 200, r.text

    engine = create_engine(f"sqlite:///{other}")
    try:
        with sessionmaker(bind=engine)() as session:
            cfg = cloud_backup.load_config(session)
            assert (cfg.enabled, cfg.remote, cfg.password, cfg.complete) == (False, None, None, False)
            assert cfg.path == "Backups/LPM"
            # The admin pastes both again, into the same folder, and switches it back on.
            changes = cloud_backup.save_config(session, remote_text=DRIVE, password=PASSWORD, enabled=True)
            assert changes == ["remote=drive", "password=changed", "enabled=true"]
    finally:
        engine.dispose()


def test_p2_1_rejects_malformed_stored_path_and_disables_cloud_backup_on_restore(client, admin, monkeypatch, tmp_path, db):
    """P2-1: stored cloud_backup_path is re-validated on load/_write_config, and
    restoring a raw backup forces cloud_backup_enabled = 'false'."""
    _configure(client, admin, enabled=True, path="Backups/LPM")

    row = db.query(AppSetting).filter(AppSetting.key == "cloud_backup_path").first()
    row.value = "Backups\n[lpmcrypt]\ntype = local"
    db.commit()

    cfg = cloud_backup.load_config(db)
    assert cfg.enabled is False and cfg.remote is None and cfg.path == cloud_backup.DEFAULT_PATH

    bad_cfg = cloud_backup.Config(
        enabled=True,
        remote=cloud_backup.parse_remote(DRIVE),
        password=PASSWORD,
        path="Backups\n[injected]",
        keep_days=30,
    )
    with pytest.raises(cloud_backup.CloudBackupError):
        cloud_backup._write_config(str(tmp_path), bad_cfg)

    # Even if a backup archive contained cloud_backup_enabled='true', restore forces 'false'.
    tar_bytes = _export(client, admin, monkeypatch)
    raw_buf = io.BytesIO()
    with tarfile.open(fileobj=io.BytesIO(tar_bytes), mode="r:gz") as tar:
        db_bytes = tar.extractfile("lanparty.db").read()
    tmp_db = tmp_path / "tampered.db"
    tmp_db.write_bytes(db_bytes)
    conn = sqlite3.connect(str(tmp_db))
    try:
        conn.execute("UPDATE app_settings SET value = 'true' WHERE key = 'cloud_backup_enabled'")
        conn.commit()
    finally:
        conn.close()
    with tarfile.open(fileobj=raw_buf, mode="w:gz") as tar:
        info = tarfile.TarInfo("lanparty.db")
        data = tmp_db.read_bytes()
        info.size = len(data)
        tar.addfile(info, io.BytesIO(data))

    other = tmp_path / "restored_tampered" / "lanparty.db"
    other.parent.mkdir()
    monkeypatch.setattr(router_backup, "DB_PATH", str(other))
    monkeypatch.setattr(router_backup, "UPLOAD_DIR", str(tmp_path / "restored_tampered" / "uploads"))
    monkeypatch.setattr(router_backup, "_schedule_restart", lambda: None)
    r = client.post("/api/backup/import", content=raw_buf.getvalue(), headers={**admin, "Content-Type": "application/gzip"})
    assert r.status_code == 200, r.text

    check = sqlite3.connect(str(other))
    try:
        val = check.execute("SELECT value FROM app_settings WHERE key = 'cloud_backup_enabled'").fetchone()
        assert val is not None and val[0] == "false"
    finally:
        check.close()



# ── The real rclone, against a local WebDAV server ────────────────────────────

def _real_rclone():
    found = os.environ.get("LPM_TEST_RCLONE") or shutil.which("rclone")
    return found if found and os.path.exists(found) else None


def _free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture
def webdav(tmp_path, monkeypatch):
    rclone = _real_rclone()
    if not rclone:
        pytest.skip("no rclone binary (set LPM_TEST_RCLONE to run the real-rclone tests)")
    monkeypatch.setattr(cloud_backup, "RCLONE_BIN", rclone)
    monkeypatch.setattr(cloud_backup, "_version_cache", {})
    root = tmp_path / "remote"
    root.mkdir()
    port = _free_port()
    server = subprocess.Popen(
        [rclone, "serve", "webdav", str(root), "--addr", f"127.0.0.1:{port}"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            try:
                socket.create_connection(("127.0.0.1", port), timeout=0.5).close()
                break
            except OSError:
                time.sleep(0.1)
        yield rclone, root, f"[box]\ntype = webdav\nurl = http://127.0.0.1:{port}\nvendor = other\n"
    finally:
        server.kill()
        server.wait()


def _decrypt(rclone, root, folder, password, what, dest):
    """Read the copies back the way a restore on a new machine would."""
    obscured = subprocess.run(
        [rclone, "obscure", "-"], input=password, capture_output=True, text=True, check=True
    ).stdout.strip()
    conf = dest / "restore.conf"
    conf.write_text(
        f"[plain]\ntype = alias\nremote = {root.as_posix()}\n\n"
        f"[secret]\ntype = crypt\nremote = plain:{folder}\npassword = {obscured}\n",
        encoding="utf-8",
    )
    subprocess.run([rclone, "copy", f"secret:{what}", str(dest / what), "--config", str(conf)], check=True)
    return dest / what


def test_real_rclone_round_trip(client, admin, webdav, tmp_path, db):
    rclone, root, remote = webdav
    media = os.path.join(cloud_backup.UPLOAD_DIR, "media")
    os.makedirs(media, exist_ok=True)
    for i in range(3):
        with open(os.path.join(media, f"photo_{i}.jpg"), "wb") as f:
            f.write(os.urandom(20_000))
    _configure(client, admin, remote=remote, path="LPM")
    assert client.get("/api/backup/cloud", headers=admin).json()["rclone_version"].startswith("rclone v")

    assert client.post("/api/backup/cloud/test", headers=admin).json() == {"ok": True, "error": None}
    assert cloud_backup.run_cloud_backup() is True
    status = cloud_backup.load_status(db)
    assert status["files"] == 3 and status["bytes"] == 60_000, status

    # On the remote: nothing readable, not even the names.
    stored = [p for p in root.rglob("*") if p.is_file()]
    assert len(stored) == 4  # the database + three photos (the probe is gone)
    assert not any("photo" in p.name or "lanparty" in p.name or "lpm-check" in p.name for p in stored)
    assert all(p.read_bytes().startswith(b"RCLONE\x00\x00") for p in stored)  # rclone crypt's header

    # A second night sends only what's new.
    with open(os.path.join(media, "photo_new.jpg"), "wb") as f:
        f.write(os.urandom(5_000))
    assert cloud_backup.run_cloud_backup() is True
    db.expire_all()
    status = cloud_backup.load_status(db)
    assert status["files"] == 1 and status["bytes"] == 5_000, status

    # And it all reads back with the password.
    out = tmp_path / "restored"
    out.mkdir()
    copies = sorted(_decrypt(rclone, root, "LPM", PASSWORD, "db", out).glob("lanparty_*.db.gz"))
    assert len(copies) == 2
    restored = out / "lanparty.db"
    restored.write_bytes(gzip.decompress(copies[-1].read_bytes()))
    conn = sqlite3.connect(str(restored))
    try:
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert conn.execute("SELECT username FROM users").fetchall() == [("boss",)]
    finally:
        conn.close()
    photos = _decrypt(rclone, root, "LPM", PASSWORD, "uploads", out) / "media"
    assert sorted(p.name for p in photos.iterdir()) == ["photo_0.jpg", "photo_1.jpg", "photo_2.jpg", "photo_new.jpg"]
    with open(os.path.join(media, "photo_0.jpg"), "rb") as f:
        assert (photos / "photo_0.jpg").read_bytes() == f.read()


def test_real_rclone_reports_an_unreachable_server(client, admin, monkeypatch, webdav):
    _configure(client, admin, remote=f"[box]\ntype = webdav\nurl = http://127.0.0.1:{_free_port()}\nvendor = other\n")
    monkeypatch.setattr(cloud_backup, "_COMMON_FLAGS",
                        cloud_backup._COMMON_FLAGS + ["--retries", "1", "--low-level-retries", "1"])
    r = client.post("/api/backup/cloud/test", headers=admin).json()
    assert r["ok"] is False and r["error"]
