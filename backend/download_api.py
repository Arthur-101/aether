"""
Aether Backend URL Downloader
Direct HTTP/HTTPS downloads plus optional local yt-dlp for video platforms.
Jobs run on daemon threads and report progress over the WebSocket.
"""

from __future__ import annotations

import asyncio
import logging
import mimetypes
import os
import re
import shutil
import subprocess
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import unquote, urlparse

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from .config_manager import config_manager, get_app_dir
from .shelf_api import add_shelf_paths
from .ws_manager import ws_manager

logger = logging.getLogger("aether.downloads")

router = APIRouter(prefix="/api/downloads", tags=["downloads"])

_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
_VIDEO_HOSTS = {
    "youtube.com",
    "youtu.be",
    "youtube-nocookie.com",
    "x.com",
    "twitter.com",
    "instagram.com",
    "tiktok.com",
    "reddit.com",
    "vimeo.com",
    "twitch.tv",
    "soundcloud.com",
    "facebook.com",
    "fb.watch",
    "dailymotion.com",
    "bilibili.com",
    "pin.it",
    "pinterest.com",
}
_PROGRESS_RE = re.compile(r"\[download\]\s+(\d+(?:\.\d+)?)%")
_INVALID_FILENAME_RE = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_RESERVED_NAMES = {
    "CON",
    "PRN",
    "AUX",
    "NUL",
    *(f"COM{i}" for i in range(1, 10)),
    *(f"LPT{i}" for i in range(1, 10)),
}

_lock = threading.Lock()
_rename_lock = threading.Lock()
_jobs: Dict[str, Dict[str, Any]] = {}
_options: Dict[str, Dict[str, Any]] = {}
_cancels: Dict[str, threading.Event] = {}
_procs: Dict[str, subprocess.Popen] = {}
_loop: Optional[asyncio.AbstractEventLoop] = None


class DownloadRequest(BaseModel):
    url: str = ""
    directory: Optional[str] = None
    format: str = "auto"
    mode: str = "auto"
    add_to_shelf: bool = True


class _Cancelled(Exception):
    pass


def _default_downloads_dir() -> Path:
    """Resolves the Windows Known Folder for Downloads, else ~/Downloads."""
    try:
        import winreg

        key = winreg.OpenKey(
            winreg.HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders",
        )
        with key:
            value, _ = winreg.QueryValueEx(
                key, "{374DE290-123F-4565-9164-39C4925E467B}"
            )
            candidate = Path(os.path.expandvars(str(value))).expanduser()
            if candidate.is_dir():
                return candidate
    except Exception:
        pass
    return Path.home() / "Downloads"


def _clean_dir(raw: str) -> str:
    text = str(raw).strip()
    if len(text) >= 2 and text[0] == text[-1] and text[0] in "\"'":
        text = text[1:-1].strip()
    return text


def resolve_downloads_dir(override: Optional[str] = None) -> Path:
    """Returns the download destination, creating it if needed."""
    raw = _clean_dir(override) if override is not None else ""
    if not raw:
        configured = config_manager.get("storage", "downloads_directory", "") or ""
        raw = _clean_dir(configured)
    if raw:
        directory = Path(os.path.expandvars(os.path.expanduser(raw)))
    else:
        directory = _default_downloads_dir()
    if not directory.is_absolute():
        directory = Path(os.path.abspath(directory))
    directory.mkdir(parents=True, exist_ok=True)
    return directory


def _installed_component_binary(component_id: str, rel_path: str) -> Optional[str]:
    """Resolves a binary inside the latest installed Aether component pack."""
    try:
        from .components_manager import installed_version
        from .config_manager import get_components_dir

        version = installed_version(component_id)
        if not version:
            return None
        candidate = get_components_dir() / component_id / version / rel_path
        if candidate.is_file():
            return str(candidate)
    except Exception:
        return None
    return None


def find_yt_dlp() -> Optional[str]:
    """Locates yt-dlp in installed components, PATH, or the bundled bin folder."""
    packed = _installed_component_binary("yt-dlp", "bin/yt-dlp.exe")
    if packed:
        return packed
    for candidate in (shutil.which("yt-dlp"), shutil.which("yt-dlp.exe")):
        if candidate:
            return candidate
    bundled = get_app_dir() / "bin" / "yt-dlp.exe"
    if bundled.is_file():
        return str(bundled)
    return None


def find_ffmpeg() -> Optional[str]:
    """Locates ffmpeg in installed components, PATH, or the bundled bin folder."""
    packed = _installed_component_binary("ffmpeg", "bin/ffmpeg.exe")
    if packed:
        return packed
    found = shutil.which("ffmpeg") or shutil.which("ffmpeg.exe")
    if found:
        return found
    bundled = get_app_dir() / "bin" / "ffmpeg.exe"
    if bundled.is_file():
        return str(bundled)
    return None


def _validate_url(url: str) -> str:
    """Accepts only absolute http(s) URLs with a host."""
    text = (url or "").strip()
    if not text:
        raise ValueError("URL is required.")
    parsed = urlparse(text)
    if parsed.scheme.lower() not in ("http", "https"):
        raise ValueError("Only http:// and https:// URLs are supported.")
    if not parsed.netloc or not parsed.hostname:
        raise ValueError("URL must include a valid host.")
    return text


def _is_video_platform(url: str) -> bool:
    try:
        host = (urlparse(url).hostname or "").lower().rstrip(".")
    except ValueError:
        return False
    if not host:
        return False
    return any(host == known or host.endswith("." + known) for known in _VIDEO_HOSTS)


def _initial_engine(url: str, mode: str, ytdlp: Optional[str]) -> str:
    if mode == "direct":
        return "direct"
    if mode == "ytdlp":
        if not ytdlp:
            raise ValueError("yt-dlp is not installed.")
        return "ytdlp"
    if _is_video_platform(url):
        if not ytdlp:
            raise ValueError(
                "yt-dlp is not installed, so this video site cannot be downloaded."
            )
        return "ytdlp"
    return "direct"


def _safe_name(name: str, fallback: str) -> str:
    cleaned = _INVALID_FILENAME_RE.sub("_", (name or "").strip())
    cleaned = cleaned.strip().rstrip(". ")
    if not cleaned:
        return fallback
    stem = Path(cleaned).stem.strip().rstrip(". ") or fallback
    if stem.upper() in _RESERVED_NAMES:
        stem = f"_{stem}"
    suffix = Path(cleaned).suffix
    if len(suffix) > 20:
        suffix = ""
    max_stem = 150
    return f"{stem[:max_stem]}{suffix}"


def _unique_path(directory: Path, name: str) -> Path:
    candidate = directory / name
    if not candidate.exists():
        return candidate
    stem = Path(name).stem
    suffix = Path(name).suffix
    index = 1
    while True:
        candidate = directory / f"{stem} ({index}){suffix}"
        if not candidate.exists():
            return candidate
        index += 1


def _filename_from_disposition(value: Optional[str]) -> str:
    if not value:
        return ""
    match = re.search(r"filename\*\s*=\s*(?:UTF-8'')?([^;]+)", value, re.I)
    if match:
        name = unquote(match.group(1).strip().strip('"').strip("'"))
        if name:
            return name
    match = re.search(r'filename\s*=\s*"([^"]+)"', value, re.I) or re.search(
        r"filename\s*=\s*([^;]+)", value, re.I
    )
    if match:
        return match.group(1).strip().strip('"')
    return ""


def _broadcast(event: str, payload: Dict[str, Any]) -> None:
    loop = _loop
    if loop is None or loop.is_closed():
        return
    try:
        asyncio.run_coroutine_threadsafe(ws_manager.broadcast(event, payload), loop)
    except Exception:
        pass


def _update_job(job_id: str, **fields: Any) -> Optional[Dict[str, Any]]:
    with _lock:
        job = _jobs.get(job_id)
        if job is None:
            return None
        job.update(fields)
        snapshot = dict(job)
    _broadcast("DOWNLOAD_UPDATED", snapshot)
    return snapshot


def _finish_done(job_id: str, final_path: Path, add_to_shelf: bool) -> None:
    added = False
    if add_to_shelf:
        try:
            add_shelf_paths([str(final_path)], downloaded=True)
            added = True
        except Exception as exc:
            logger.warning("Could not add download to shelf: %s", exc)
    _update_job(
        job_id,
        status="done",
        progress=100.0,
        file_path=str(final_path),
        file_name=final_path.name,
        added_to_shelf=added,
        error=None,
    )


def _build_ytdlp_command(ytdlp: str, fmt: str, dest: Path) -> List[str]:
    ffmpeg_path = find_ffmpeg()
    ffmpeg = ffmpeg_path is not None
    cmd = [ytdlp, "--encoding", "utf-8", "--newline", "--progress", "--no-playlist", "--no-simulate"]
    if ffmpeg_path:
        cmd += ["--ffmpeg-location", str(Path(ffmpeg_path).parent)]
    if fmt == "audio":
        if ffmpeg:
            cmd += ["-x", "--audio-format", "mp3"]
        else:
            cmd += ["-f", "bestaudio/best"]
    else:
        cmd += [
            "-f",
            "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b" if ffmpeg else "b[ext=mp4]/b",
        ]
        if ffmpeg:
            cmd += ["--merge-output-format", "mp4"]
    cmd += [
        "--print",
        "after_move:filepath",
        "-o",
        str(dest / "%(title).120s.%(ext)s"),
    ]
    return cmd


def _run_direct(
    job_id: str,
    url: str,
    dest: Path,
    cancel: threading.Event,
    add_to_shelf: bool,
) -> bool:
    """Streams a direct URL. Returns True when the caller should fall back to yt-dlp."""
    headers = {"User-Agent": _USER_AGENT, "Accept": "*/*"}
    timeout = httpx.Timeout(connect=30.0, read=60.0, write=30.0, pool=30.0)

    with httpx.stream(
        "GET", url, follow_redirects=True, headers=headers, timeout=timeout
    ) as response:
        response.raise_for_status()
        content_type = (response.headers.get("content-type") or "").lower()
        if "text/html" in content_type and find_yt_dlp():
            return True

        disposition = response.headers.get("content-disposition")
        name = _filename_from_disposition(disposition)
        if not name:
            url_path = urlparse(url).path.rstrip("/")
            name = unquote(url_path.rsplit("/", 1)[-1]) if url_path else ""
        mime = content_type.split(";")[0].strip()
        ext = mimetypes.guess_extension(mime) if mime else None
        if name:
            if not Path(name).suffix and ext:
                name += ext
        else:
            name = f"download_{job_id[:8]}{ext or '.bin'}"
        safe = _safe_name(name, f"download_{job_id[:8]}")

        try:
            total = int(response.headers.get("content-length") or 0)
        except (TypeError, ValueError):
            total = 0

        part = dest / f"{safe}.part"
        downloaded = 0
        last_report = 0.0
        try:
            with open(part, "wb") as handle:
                for chunk in response.iter_bytes():
                    if cancel.is_set():
                        raise _Cancelled()
                    if not chunk:
                        continue
                    handle.write(chunk)
                    downloaded += len(chunk)
                    if total > 0:
                        now = time.monotonic()
                        if now - last_report >= 0.1:
                            last_report = now
                            pct = min(99.9, downloaded * 100.0 / total)
                            _update_job(job_id, progress=round(pct, 1))
            if cancel.is_set():
                raise _Cancelled()
            with _rename_lock:
                final = _unique_path(dest, safe)
                os.replace(part, final)
        except BaseException:
            try:
                part.unlink(missing_ok=True)
            except OSError:
                pass
            raise

    _finish_done(job_id, final, add_to_shelf)
    return False


def _run_ytdlp(
    job_id: str,
    url: str,
    dest: Path,
    fmt: str,
    cancel: threading.Event,
    add_to_shelf: bool,
) -> None:
    ytdlp = find_yt_dlp()
    if not ytdlp:
        raise RuntimeError("yt-dlp is not installed.")
    cmd = _build_ytdlp_command(ytdlp, fmt, dest) + [url]
    started = time.time()
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=creationflags,
    )
    with _lock:
        _procs[job_id] = proc

    lines: List[str] = []
    printed: Optional[str] = None
    try:
        if proc.stdout is not None:
            for raw_line in proc.stdout:
                line = raw_line.rstrip("\r\n")
                if line:
                    lines.append(line)
                    if len(lines) > 50:
                        lines.pop(0)
                match = _PROGRESS_RE.search(line)
                if match:
                    try:
                        pct = min(99.9, float(match.group(1)))
                        _update_job(job_id, progress=pct)
                    except ValueError:
                        pass
                elif line and not line.startswith("["):
                    stripped = line.strip()
                    if stripped and not stripped.startswith(("WARNING:", "ERROR:")):
                        printed = stripped
        code = proc.wait()
    finally:
        with _lock:
            _procs.pop(job_id, None)

    if cancel.is_set():
        raise _Cancelled()
    if code != 0:
        tail = " | ".join(lines[-3:]) or f"yt-dlp exited with code {code}"
        raise RuntimeError(tail)

    output: Optional[Path] = None
    if printed and Path(printed).is_file():
        output = Path(printed)
    if output is None:
        candidates = []
        for entry in dest.iterdir():
            try:
                if (
                    entry.is_file()
                    and not entry.name.endswith(".part")
                    and entry.stat().st_mtime >= started - 2
                ):
                    candidates.append(entry)
            except OSError:
                continue
        if candidates:
            output = max(candidates, key=lambda p: p.stat().st_mtime)
    if output is None or not output.is_file():
        raise RuntimeError("yt-dlp finished but no output file was found.")
    _finish_done(job_id, output, add_to_shelf)


def _run_job(job_id: str) -> None:
    with _lock:
        job = _jobs.get(job_id)
        cancel = _cancels.get(job_id)
        options = dict(_options.get(job_id, {}))
        snapshot = dict(job) if job else None
    if snapshot is None or cancel is None:
        return
    if cancel.is_set():
        _update_job(job_id, status="cancelled")
        return

    url = snapshot["url"]
    dest = Path(snapshot["destination"])
    fmt = snapshot["format"]
    add_to_shelf = bool(options.get("add_to_shelf", True))
    try:
        _update_job(job_id, status="downloading", progress=0.0)
        engine = snapshot["engine"]
        if engine == "direct":
            fallback = _run_direct(job_id, url, dest, cancel, add_to_shelf)
            if fallback:
                if cancel.is_set():
                    raise _Cancelled()
                if not find_yt_dlp():
                    raise RuntimeError(
                        "The URL returned an HTML page instead of a file."
                    )
                _update_job(job_id, engine="ytdlp", progress=0.0)
                _run_ytdlp(job_id, url, dest, fmt, cancel, add_to_shelf)
        else:
            _run_ytdlp(job_id, url, dest, fmt, cancel, add_to_shelf)
    except _Cancelled:
        _update_job(job_id, status="cancelled")
    except Exception as exc:
        if cancel.is_set():
            _update_job(job_id, status="cancelled")
        else:
            logger.warning("Download job %s failed: %s", job_id, exc)
            _update_job(job_id, status="error", error=str(exc))
    finally:
        with _lock:
            _procs.pop(job_id, None)


@router.get("/info")
def download_info() -> Dict[str, Any]:
    ytdlp = find_yt_dlp()
    return {
        "default_directory": str(resolve_downloads_dir()),
        "yt_dlp_available": bool(ytdlp),
        "yt_dlp_path": ytdlp,
        "ffmpeg_available": bool(find_ffmpeg()),
    }


@router.get("")
def list_downloads() -> Dict[str, Any]:
    with _lock:
        jobs = [dict(job) for job in _jobs.values()]
    jobs.sort(key=lambda job: job.get("created_at", 0), reverse=True)
    return {"jobs": jobs[:30]}


@router.get("/{job_id}")
def get_download(job_id: str) -> Dict[str, Any]:
    with _lock:
        job = _jobs.get(job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="Download job not found.")
        return dict(job)


@router.post("/start")
async def start_download(payload: DownloadRequest) -> Dict[str, Any]:
    global _loop
    try:
        _loop = asyncio.get_running_loop()
    except RuntimeError:
        pass

    try:
        url = _validate_url(payload.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    fmt = (payload.format or "auto").strip().lower()
    if fmt not in ("auto", "video", "audio"):
        raise HTTPException(status_code=400, detail="Unsupported download format.")
    mode = (payload.mode or "auto").strip().lower()
    if mode not in ("auto", "direct", "ytdlp"):
        raise HTTPException(status_code=400, detail="Unsupported download mode.")

    ytdlp = find_yt_dlp()
    try:
        engine = _initial_engine(url, mode, ytdlp)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        destination = resolve_downloads_dir(payload.directory)
    except OSError as exc:
        raise HTTPException(
            status_code=400, detail=f"Could not create destination folder: {exc}"
        ) from exc

    job_id = uuid.uuid4().hex[:12]
    job: Dict[str, Any] = {
        "id": job_id,
        "url": url,
        "destination": str(destination),
        "format": fmt,
        "status": "queued",
        "progress": 0.0,
        "file_path": None,
        "file_name": None,
        "engine": engine,
        "error": None,
        "added_to_shelf": False,
        "created_at": time.time(),
    }
    event = threading.Event()
    with _lock:
        _jobs[job_id] = job
        _options[job_id] = {"add_to_shelf": bool(payload.add_to_shelf)}
        _cancels[job_id] = event
        snapshot = dict(job)
    _broadcast("DOWNLOAD_UPDATED", snapshot)
    threading.Thread(
        target=_run_job,
        args=(job_id,),
        name=f"download-{job_id[:8]}",
        daemon=True,
    ).start()
    return {"job": snapshot}


@router.post("/{job_id}/cancel")
async def cancel_download(job_id: str) -> Dict[str, Any]:
    with _lock:
        job = _jobs.get(job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="Download job not found.")
        if job["status"] in ("done", "error", "cancelled"):
            return {"job": dict(job)}
        event = _cancels.get(job_id)
        if event is not None:
            event.set()
        proc = _procs.get(job_id)
        job["status"] = "cancelled"
        snapshot = dict(job)
    if proc is not None:
        try:
            proc.terminate()
        except Exception:
            pass
    _broadcast("DOWNLOAD_UPDATED", snapshot)
    return {"job": snapshot}
