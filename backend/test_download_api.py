"""Download API tests: URL validation, direct streaming, shelf hand-off, yt-dlp routing."""

from __future__ import annotations

import os
import time

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend import download_api, shelf_api
from backend.config_manager import get_default_config


class _FakeResponse:
    def __init__(self, content: bytes, content_type: str, headers=None):
        self.headers = {
            "content-type": content_type,
            "content-length": str(len(content)),
            **(headers or {}),
        }
        self._content = content

    def raise_for_status(self) -> None:
        pass

    def iter_bytes(self, chunk_size: int = 16):
        for index in range(0, len(self._content), chunk_size):
            yield self._content[index : index + chunk_size]


class _FakeStream:
    def __init__(self, response: _FakeResponse):
        self._response = response

    def __enter__(self) -> _FakeResponse:
        return self._response

    def __exit__(self, *args) -> bool:
        return False


@pytest.fixture()
def client(tmp_path, monkeypatch) -> TestClient:
    appdata = tmp_path / "appdata"
    appdata.mkdir()
    monkeypatch.setattr(shelf_api, "get_app_dir", lambda: appdata)
    monkeypatch.setattr(download_api, "_broadcast", lambda *args, **kwargs: None)
    app = FastAPI()
    app.include_router(download_api.router)
    app.include_router(shelf_api.router)
    return TestClient(app)


def _wait(client: TestClient, job_id: str, timeout: float = 5.0) -> dict:
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        last = client.get(f"/api/downloads/{job_id}").json()
        if last.get("status") in ("done", "error", "cancelled"):
            return last
        time.sleep(0.02)
    raise AssertionError(f"job did not finish: {last}")


def _fake_stream(content: bytes, content_type: str, headers=None, calls=None):
    def stream(method, url, **kwargs):
        if calls is not None:
            calls.append((method, url, kwargs))
        return _FakeStream(_FakeResponse(content, content_type, headers))

    return stream


@pytest.mark.parametrize("url", ["http://example.com/a.txt", "https://example.com/a.txt"])
def test_validate_url_accepts_http_and_https(url):
    assert download_api._validate_url(url) == url


@pytest.mark.parametrize(
    "url",
    ["", "   ", "file:///etc/passwd", "ftp://example.com/a", "http://", "not a url"],
)
def test_validate_url_rejects_bad_urls(url):
    with pytest.raises(ValueError):
        download_api._validate_url(url)


def test_start_rejects_file_url_with_400(client):
    response = client.post(
        "/api/downloads/start", json={"url": "file:///C:/Windows/win.ini"}
    )
    assert response.status_code == 400
    assert client.post(
        "/api/downloads/start",
        json={"url": "https://example.com/a", "format": "weird"},
    ).status_code == 400
    assert client.get("/api/downloads/unknown-job").status_code == 404


def test_direct_download_streams_renames_dedupes_and_adds_to_shelf(
    client, tmp_path, monkeypatch
):
    payload = b"hello-download" * 200
    calls = []
    monkeypatch.setattr(
        download_api.httpx,
        "stream",
        _fake_stream(
            payload,
            "text/plain; charset=utf-8",
            headers={"content-disposition": 'attachment; filename="report.txt"'},
            calls=calls,
        ),
    )
    out = tmp_path / "out"

    first = client.post(
        "/api/downloads/start",
        json={"url": "https://example.com/file", "directory": str(out)},
    )
    assert first.status_code == 200
    job = _wait(client, first.json()["job"]["id"])
    assert job["status"] == "done", job
    assert job["engine"] == "direct"
    assert job["progress"] == 100.0
    assert job["added_to_shelf"] is True
    assert job["file_name"] == "report.txt"
    first_path = out / "report.txt"
    assert first_path.read_bytes() == payload
    assert not (out / "report.txt.part").exists()

    assert calls and calls[0][0] == "GET"
    assert calls[0][2]["follow_redirects"] is True
    assert "Mozilla" in calls[0][2]["headers"]["User-Agent"]
    assert calls[0][2]["timeout"].connect == 30.0

    shelf = client.get("/api/shelf").json()["items"]
    assert len(shelf) == 1
    assert shelf[0]["path"] == os.path.abspath(str(first_path))
    assert shelf[0]["downloaded"] is True

    second = client.post(
        "/api/downloads/start",
        json={"url": "https://example.com/file", "directory": str(out)},
    )
    job2 = _wait(client, second.json()["job"]["id"])
    assert job2["status"] == "done", job2
    assert job2["file_name"] == "report (1).txt"
    assert (out / "report (1).txt").read_bytes() == payload
    assert sorted(p.name for p in out.iterdir()) == ["report (1).txt", "report.txt"]


def test_direct_download_uses_url_basename_and_skips_shelf_when_disabled(
    client, tmp_path, monkeypatch
):
    monkeypatch.setattr(
        download_api.httpx,
        "stream",
        _fake_stream(b"\x89PNG\r\n", "image/png"),
    )
    out = tmp_path / "out"
    started = client.post(
        "/api/downloads/start",
        json={
            "url": "https://example.com/assets/photo.png?size=large",
            "directory": str(out),
            "add_to_shelf": False,
        },
    )
    job = _wait(client, started.json()["job"]["id"])
    assert job["status"] == "done", job
    assert job["file_name"] == "photo.png"
    assert job["added_to_shelf"] is False
    assert (out / "photo.png").read_bytes() == b"\x89PNG\r\n"
    assert client.get("/api/shelf").json()["items"] == []


def test_html_response_falls_back_to_ytdlp(client, tmp_path, monkeypatch):
    monkeypatch.setattr(
        download_api.httpx, "stream", _fake_stream(b"<html></html>", "text/html")
    )
    monkeypatch.setattr(download_api, "find_yt_dlp", lambda: "yt-dlp")

    def fake_ytdlp(job_id, url, dest, fmt, cancel, add_to_shelf):
        output = dest / "clip.mp4"
        output.write_bytes(b"video")
        download_api._finish_done(job_id, output, add_to_shelf)

    monkeypatch.setattr(download_api, "_run_ytdlp", fake_ytdlp)
    out = tmp_path / "out"
    started = client.post(
        "/api/downloads/start",
        json={
            "url": "https://example.com/watch",
            "directory": str(out),
            "format": "video",
        },
    )
    job = _wait(client, started.json()["job"]["id"])
    assert job["status"] == "done", job
    assert job["engine"] == "ytdlp"
    assert job["added_to_shelf"] is True
    assert (out / "clip.mp4").read_bytes() == b"video"


@pytest.mark.parametrize(
    "url",
    [
        "https://www.youtube.com/watch?v=abc",
        "https://youtu.be/abc",
        "https://x.com/user/status/1",
        "https://twitter.com/user/status/1",
        "https://www.instagram.com/reel/abc/",
        "https://www.tiktok.com/@u/video/1",
        "https://www.reddit.com/r/a/comments/1/x/",
        "https://vimeo.com/123",
        "https://www.twitch.tv/videos/1",
        "https://soundcloud.com/a/b",
        "https://fb.watch/abc/",
        "https://www.bilibili.com/video/BV1",
        "https://pin.it/abc",
        "https://www.pinterest.com/pin/1/",
    ],
)
def test_video_platform_host_detection(url):
    assert download_api._is_video_platform(url) is True
    assert download_api._initial_engine(url, "auto", "yt-dlp") == "ytdlp"


@pytest.mark.parametrize(
    "url",
    ["https://example.com/file.zip", "https://notyoutube.com/watch", ""],
)
def test_direct_hosts_are_not_video_platforms(url):
    assert download_api._is_video_platform(url) is False
    assert download_api._initial_engine(url, "auto", "yt-dlp") == "direct"


def test_engine_modes_and_missing_ytdlp():
    url = "https://www.youtube.com/watch?v=abc"
    assert download_api._initial_engine(url, "direct", "yt-dlp") == "direct"
    assert download_api._initial_engine(url, "ytdlp", "yt-dlp") == "ytdlp"
    with pytest.raises(ValueError):
        download_api._initial_engine(url, "auto", None)
    with pytest.raises(ValueError):
        download_api._initial_engine(url, "ytdlp", None)


def test_ytdlp_command_flags_and_format_fallbacks(tmp_path, monkeypatch):
    monkeypatch.setattr(download_api, "find_ffmpeg", lambda: "ffmpeg")
    audio = download_api._build_ytdlp_command("yt-dlp", "audio", tmp_path)
    assert "--newline" in audio and "--progress" in audio
    assert "--no-playlist" in audio
    assert audio[audio.index("--print") + 1] == "after_move:filepath"
    assert audio[audio.index("-o") + 1] == str(tmp_path / "%(title).120s.%(ext)s")
    assert "-x" in audio and "mp3" in audio
    video = download_api._build_ytdlp_command("yt-dlp", "video", tmp_path)
    assert video[video.index("-f") + 1] == "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b"

    monkeypatch.setattr(download_api, "find_ffmpeg", lambda: None)
    audio_no_ff = download_api._build_ytdlp_command("yt-dlp", "audio", tmp_path)
    assert audio_no_ff[audio_no_ff.index("-f") + 1] == "bestaudio/best"
    assert "-x" not in audio_no_ff
    video_no_ff = download_api._build_ytdlp_command("yt-dlp", "video", tmp_path)
    assert video_no_ff[video_no_ff.index("-f") + 1] == "b[ext=mp4]/b"


def test_resolve_downloads_dir_override_config_and_default(tmp_path, monkeypatch):
    override = tmp_path / "override"
    assert download_api.resolve_downloads_dir(f'  "{override}"  ') == override
    assert override.is_dir()

    config_dir = tmp_path / "configured"
    monkeypatch.setattr(
        download_api.config_manager,
        "get",
        lambda section, key=None, default=None: (
            str(config_dir)
            if (section, key) == ("storage", "downloads_directory")
            else default
        ),
    )
    assert download_api.resolve_downloads_dir() == config_dir
    assert config_dir.is_dir()
    assert download_api.resolve_downloads_dir(str(override)) == override

    default_dir = tmp_path / "home" / "Downloads"
    monkeypatch.setattr(download_api.config_manager, "get", lambda *a, **k: "")
    monkeypatch.setattr(
        download_api, "_default_downloads_dir", lambda: default_dir
    )
    assert download_api.resolve_downloads_dir() == default_dir
    assert default_dir.is_dir()


def test_info_endpoint(client, tmp_path, monkeypatch):
    default_dir = tmp_path / "downloads"
    monkeypatch.setattr(download_api.config_manager, "get", lambda *a, **k: "")
    monkeypatch.setattr(
        download_api, "_default_downloads_dir", lambda: default_dir
    )
    monkeypatch.setattr(download_api, "find_yt_dlp", lambda: r"C:\tools\yt-dlp.exe")
    monkeypatch.setattr(download_api, "find_ffmpeg", lambda: None)

    assert client.get("/api/downloads/info").json() == {
        "default_directory": str(default_dir),
        "yt_dlp_available": True,
        "yt_dlp_path": r"C:\tools\yt-dlp.exe",
        "ffmpeg_available": False,
    }
    assert default_dir.is_dir()


def test_default_config_has_empty_downloads_directory():
    assert get_default_config()["storage"]["downloads_directory"] == ""
