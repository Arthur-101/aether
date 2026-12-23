"""
Wallpaper library, thumbnail cache, and apply action.

The renderer never receives a file-system URL. Each preview is a small JPEG
data URI produced here and cached under the app data directory, so the WebView
does not need file-protocol access to the user's folders.
"""

from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .config_manager import config_manager, get_app_dir

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".bmp", ".webp", ".gif"}
MAX_RECENT = 16
MAX_FOLDER_ITEMS = 24
THUMB_SIZE = (360, 202)
THUMB_QUALITY = 78
CACHE_VERSION = 1
HISTORY_NAME = "wallpaper_history.json"
WALLPER_FALLBACK_DIR = Path(r"E:\Codes\Wallper")
WALLPER_CREATE_FLAGS = (
    getattr(subprocess, "DETACHED_PROCESS", 0x00000008)
    | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)
    | getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
)

_THUMB_LOCK = threading.Lock()


def _wallper_data_dir() -> Path:
    if os.name == "nt":
        base = os.environ.get("LOCALAPPDATA") or (Path.home() / "AppData" / "Local")
        return Path(base) / "Wallper"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "Wallper"
    xdg = os.environ.get("XDG_DATA_HOME") or (Path.home() / ".local" / "share")
    return Path(xdg) / "Wallper"


def _read_json_file(path: Path) -> Dict[str, Any]:
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}
    return raw if isinstance(raw, dict) else {}


def _discover_wallper_install() -> Dict[str, Optional[str]]:
    data_dir = _wallper_data_dir()
    install_path = data_dir / "install.json"
    install_present = install_path.is_file()
    install = _read_json_file(install_path)
    state = _read_json_file(data_dir / "state.json")

    def resolved(value: Any) -> Optional[str]:
        text = str(value or "").strip()
        if text and Path(text).exists():
            return text
        return None

    core_exe = resolved(install.get("core_exe"))
    if not core_exe and not install_present:
        fallback = WALLPER_FALLBACK_DIR / "target" / "release" / "wallper-core.exe"
        core_exe = str(fallback) if fallback.is_file() else None

    ui_exe = resolved(install.get("ui_exe"))
    if not ui_exe and not install_present:
        fallback = WALLPER_FALLBACK_DIR / "target" / "release" / "wallper-ui.exe"
        ui_exe = str(fallback) if fallback.is_file() else None

    wallpapers_dir = resolved(install.get("wallpapers_dir")) or resolved(
        state.get("wallpapers_dir")
    )
    if not wallpapers_dir and not install_present:
        fallback = WALLPER_FALLBACK_DIR / "wallpapers"
        wallpapers_dir = str(fallback) if fallback.is_dir() else None

    return {
        "core_exe": core_exe,
        "ui_exe": ui_exe,
        "wallpapers_dir": wallpapers_dir,
    }


def _http_json(
    method: str,
    port: int,
    route: str,
    body: Optional[Dict[str, Any]] = None,
    timeout: float = 0.5,
) -> Optional[Dict[str, Any]]:
    try:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        request = urllib.request.Request(
            f"http://127.0.0.1:{port}{route}",
            data=data,
            method=method,
            headers={"Content-Type": "application/json"} if data is not None else {},
        )
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(request, timeout=timeout) as response:
            parsed = json.loads(response.read().decode("utf-8"))
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


def _probe_wallper_runtime() -> Tuple[bool, Optional[int], Dict[str, Any]]:
    state = _read_json_file(_wallper_data_dir() / "state.json")
    port = state.get("http_port")
    if not isinstance(port, int) or isinstance(port, bool) or port <= 0:
        return False, None, {}
    response = _http_json("GET", port, "/health", timeout=0.4)
    if response and response.get("ok"):
        return True, port, response
    return False, None, {}


def _wallper_items(
    port: Optional[int],
    wallpapers_dir: Optional[str],
    running: bool,
    active_id: str,
) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    if running and port:
        response = _http_json("GET", port, "/wallpapers", timeout=0.7)
        entries = (response or {}).get("items") or []
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            manifest = entry.get("manifest") or {}
            wid = str(manifest.get("id") or "").strip()
            if not wid:
                continue
            name = str(manifest.get("name") or wid)
            wtype = str(manifest.get("type") or "native-shader")
            preview_raw = entry.get("preview_path")
            if not preview_raw and wallpapers_dir:
                preview_raw = str(
                    Path(wallpapers_dir) / wid / str(manifest.get("preview") or "preview.jpg")
                )
            preview_path = Path(str(preview_raw)) if preview_raw else None
            thumb = (
                _thumbnail_data_uri(preview_path)
                if preview_path is not None and preview_path.is_file()
                else ""
            )
            try:
                modified = int(preview_path.stat().st_mtime) if preview_path else 0
            except Exception:
                modified = 0
            items.append(
                {
                    "path": f"wallper:{wid}",
                    "id": wid,
                    "name": name,
                    "thumbnail": thumb,
                    "modified": modified,
                    "is_current": bool(running and active_id == wid),
                    "source": "wallper",
                    "wallpaper_type": wtype,
                }
            )
        return items

    if wallpapers_dir:
        root = Path(wallpapers_dir)
        if root.is_dir():
            try:
                candidates = sorted(
                    [path for path in root.iterdir() if path.is_dir()], key=lambda p: p.name
                )
            except Exception:
                candidates = []
            for directory in candidates:
                item = _wallper_dir_item(directory)
                if item is None:
                    continue
                item["is_current"] = bool(running and active_id == item["id"])
                items.append(item)
    return items


def _wallper_dir_item(directory: Path) -> Optional[Dict[str, Any]]:
    manifest = _read_json_file(directory / "wallpaper.json")
    if not manifest:
        return None
    wid = str(manifest.get("id") or directory.name).strip()
    if not wid:
        return None
    preview_path = directory / str(manifest.get("preview") or "preview.jpg")
    thumb = _thumbnail_data_uri(preview_path) if preview_path.is_file() else ""
    try:
        modified = int(
            preview_path.stat().st_mtime
            if preview_path.is_file()
            else directory.stat().st_mtime
        )
    except Exception:
        modified = 0
    return {
        "path": f"wallper:{wid}",
        "id": wid,
        "name": str(manifest.get("name") or wid),
        "thumbnail": thumb,
        "modified": modified,
        "is_current": False,
        "source": "wallper",
        "wallpaper_type": str(manifest.get("type") or "native-shader"),
    }


def _active_wallper_item(
    active_id: str, wallper_items: List[Dict[str, Any]], wallpapers_dir: Optional[str]
) -> Dict[str, Any]:
    item = next((entry for entry in wallper_items if entry["id"] == active_id), None)
    if item is None and wallpapers_dir:
        item = _wallper_dir_item(Path(wallpapers_dir) / active_id)
    if item is None:
        item = {
            "path": f"wallper:{active_id}",
            "id": active_id,
            "name": active_id,
            "thumbnail": "",
            "modified": 0,
            "source": "wallper",
            "wallpaper_type": "native-shader",
        }
    return {**item, "is_current": True}


def _history_path() -> Path:
    return get_app_dir() / HISTORY_NAME


def _thumbnail_dir() -> Path:
    path = get_app_dir() / "cache" / "wallpaper-thumbs"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _read_history() -> List[str]:
    path = _history_path()
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return []
    if not isinstance(raw, list):
        return []
    return [str(item) for item in raw if isinstance(item, str)]


def _write_history(paths: List[str]) -> None:
    path = _history_path()
    temp = path.with_suffix(".tmp")
    try:
        temp.write_text(json.dumps(paths, indent=2), encoding="utf-8")
        temp.replace(path)
    except Exception:
        pass


def _remember(path: str) -> None:
    """Moves an applied wallpaper to the front of the recent list."""
    resolved = str(Path(path).resolve())
    history = [item for item in _read_history() if not _same_path(item, resolved)]
    history.insert(0, resolved)
    _write_history(history[:MAX_RECENT])


def clear_history() -> None:
    """Empties the applied-wallpaper history.

    The live desktop wallpaper is not history, so ``_recent_items`` still
    surfaces it after this; only the applied-wallpaper trail is dropped.
    """
    _write_history([])


def _same_path(left: str, right: str) -> bool:
    if not left or not right:
        return False
    try:
        return os.path.normcase(os.path.abspath(left)) == os.path.normcase(
            os.path.abspath(right)
        )
    except Exception:
        return False


def _is_image(path: Path) -> bool:
    return path.is_file() and path.suffix.lower() in IMAGE_EXTENSIONS


def _thumb_cache_path(path: Path) -> Path:
    stat = path.stat()
    key = (
        f"{CACHE_VERSION}|{path.resolve()}|{stat.st_mtime_ns}|{stat.st_size}|"
        f"{THUMB_SIZE[0]}x{THUMB_SIZE[1]}"
    )
    digest = hashlib.sha1(key.encode("utf-8")).hexdigest()
    return _thumbnail_dir() / f"{digest}.jpg"


def _current_wallpaper() -> str:
    from .os_hooks.system_controls import get_desktop_wallpaper

    return get_desktop_wallpaper()


def _set_wallpaper(path: str) -> bool:
    from .os_hooks.system_controls import set_desktop_wallpaper

    return set_desktop_wallpaper(path)


def _thumbnail_data_uri(path: Path) -> str:
    """Returns a cached JPEG data URI, or an empty string if unreadable."""
    try:
        from PIL import Image, ImageOps

        cache_path = _thumb_cache_path(path)
        if not cache_path.exists():
            with _THUMB_LOCK:
                if not cache_path.exists():
                    with Image.open(path) as source:
                        image = ImageOps.exif_transpose(source).convert("RGB")
                        image = ImageOps.fit(
                            image,
                            THUMB_SIZE,
                            method=Image.Resampling.LANCZOS,
                        )
                        buffer = io.BytesIO()
                        image.save(
                            buffer,
                            format="JPEG",
                            quality=THUMB_QUALITY,
                            optimize=True,
                        )
                    temp = cache_path.with_suffix(".tmp")
                    temp.write_bytes(buffer.getvalue())
                    temp.replace(cache_path)
        encoded = base64.b64encode(cache_path.read_bytes()).decode("ascii")
        return f"data:image/jpeg;base64,{encoded}"
    except Exception:
        return ""


def _item(path: Path, current: str) -> Dict[str, Any]:
    try:
        modified = int(path.stat().st_mtime)
    except Exception:
        modified = 0
    return {
        "path": str(path),
        "name": path.name or "Current wallpaper",
        "thumbnail": _thumbnail_data_uri(path),
        "modified": modified,
        "is_current": _same_path(str(path), current),
    }


def _recent_items(
    current: str, active_current: Optional[str] = None
) -> List[Dict[str, Any]]:
    paths: List[str] = []
    if current:
        paths.append(current)
    for item in _read_history():
        if not any(_same_path(item, existing) for existing in paths):
            paths.append(item)

    match_target = current if active_current is None else active_current
    items: List[Dict[str, Any]] = []
    for raw in paths:
        path = Path(raw)
        if not _is_image(path) and not _same_path(raw, current):
            continue
        if not path.is_file():
            continue
        items.append(_item(path, match_target))
        if len(items) >= MAX_RECENT:
            break
    return items


def _folder_items(folder: str, current: str) -> List[Dict[str, Any]]:
    root = Path(folder)
    if not folder or not root.is_dir():
        return []
    try:
        candidates = [path for path in root.iterdir() if _is_image(path)]
    except Exception:
        return []

    def modified(path: Path) -> float:
        try:
            return path.stat().st_mtime
        except Exception:
            return 0.0

    candidates.sort(key=modified, reverse=True)
    return [_item(path, current) for path in candidates[:MAX_FOLDER_ITEMS]]


def build_wallpaper_state() -> Dict[str, Any]:
    """Builds the full payload for the Wallpaper tab."""
    current = _current_wallpaper()
    folder = str(config_manager.get("wallpaper", "folder", "") or "").strip()
    install = _discover_wallper_install()
    wallper_running, wallper_port, health = _probe_wallper_runtime()
    wallper_active_id = (
        str(health.get("active_id") or "") if wallper_running else ""
    )
    wallper_paused = bool(health.get("paused", False)) if wallper_running else False
    static_current = (
        "" if (wallper_running and wallper_active_id) else current
    )
    recent = _recent_items(current, active_current=static_current)
    folder_items = _folder_items(folder, static_current)
    wallper_items = _wallper_items(
        wallper_port,
        install.get("wallpapers_dir"),
        wallper_running,
        wallper_active_id,
    )
    if wallper_running and wallper_active_id:
        active_item = _active_wallper_item(
            wallper_active_id, wallper_items, install.get("wallpapers_dir")
        )
        recent = [
            active_item,
            *[
                item
                for item in recent
                if item.get("path") != active_item["path"]
                and item.get("id") != active_item["id"]
            ],
        ][:MAX_RECENT]
        current_name = active_item["name"]
    else:
        current_name = Path(current).name if current else ""
    available = bool(recent or folder_items or wallper_items)

    if not available:
        message = "No wallpapers found yet. Choose a folder to browse your own."
    elif not folder:
        message = "Choose a folder to browse your own wallpapers."
    else:
        message = ""

    return {
        "current": current,
        "current_name": current_name,
        "recent": recent,
        "folder": folder_items,
        "folder_path": folder,
        "available": available,
        "message": message,
        "wallper": wallper_items,
        "wallper_installed": bool(install.get("core_exe") or install.get("wallpapers_dir")),
        "wallper_running": wallper_running,
        "wallper_active_id": wallper_active_id,
        "wallper_paused": wallper_paused,
    }


def validate_wallpaper_path(path: str) -> Optional[str]:
    """Returns an error message, or None when the path is a usable image."""
    if not path:
        return "No wallpaper was selected."
    candidate = Path(path)
    if not candidate.is_file():
        return "That wallpaper file no longer exists."
    if candidate.suffix.lower() not in IMAGE_EXTENSIONS:
        if not _same_path(str(candidate), _current_wallpaper()):
            return "That file is not a supported image."
    return None


def _stop_wallper_if_running() -> Tuple[bool, str]:
    running, port, _ = _probe_wallper_runtime()
    if not running or not port:
        return False, ""
    response = _http_json("POST", port, "/stop", {}, timeout=1.5)
    if response and response.get("ok"):
        return True, str(response.get("message") or "")
    return False, str((response or {}).get("message") or "")


def apply_wallpaper(path: str, source: str = "") -> Dict[str, Any]:
    """Applies a wallpaper and returns the result. Runs off the event loop."""
    if source == "wallper" or path.startswith("wallper:"):
        wid = path.split(":", 1)[1] if path.startswith("wallper:") else path
        return apply_wallper_wallpaper(wid)

    error = validate_wallpaper_path(path)
    if error:
        return {"ok": False, "path": path, "message": error}

    resolved = str(Path(path).resolve())
    previous = _current_wallpaper()
    if not _set_wallpaper(resolved):
        return {
            "ok": False,
            "path": resolved,
            "message": "Windows rejected the wallpaper change.",
        }
    _stop_wallper_if_running()
    # Keep the outgoing wallpaper in Recent so the user can switch back to it.
    if previous and not _same_path(previous, resolved) and _is_image(Path(previous)):
        _remember(previous)
    _remember(resolved)
    return {"ok": True, "path": resolved, "message": "Wallpaper applied."}


def apply_wallper_wallpaper(wallpaper_id: str) -> Dict[str, Any]:
    path = f"wallper:{wallpaper_id}"
    running, port, _ = _probe_wallper_runtime()
    if running and port:
        response = _http_json("POST", port, "/apply", {"id": wallpaper_id}, timeout=3.0)
        if response and response.get("ok"):
            return {
                "ok": True,
                "path": path,
                "message": str(response.get("message") or "Interactive wallpaper applied."),
            }
        return {
            "ok": False,
            "path": path,
            "message": str(
                (response or {}).get("message") or "Wallper could not apply that wallpaper."
            ),
        }

    install = _discover_wallper_install()
    core_exe = install.get("core_exe")
    if not core_exe or not Path(core_exe).is_file():
        return {"ok": False, "path": path, "message": "Wallper is not installed."}
    try:
        subprocess.Popen(
            [core_exe, "--apply", wallpaper_id],
            creationflags=WALLPER_CREATE_FLAGS,
            close_fds=True,
        )
    except Exception as exc:
        return {"ok": False, "path": path, "message": f"Could not start Wallper: {exc}"}

    deadline = time.monotonic() + 3.0
    while time.monotonic() < deadline:
        time.sleep(0.15)
        now_running, _, health = _probe_wallper_runtime()
        if now_running and health.get("active_id") == wallpaper_id:
            break
    return {"ok": True, "path": path, "message": "Interactive wallpaper applied."}


def stop_wallper_wallpaper() -> Dict[str, Any]:
    _stop_wallper_if_running()
    return {"ok": True, "path": "", "message": "Live wallpaper stopped."}


def open_wallper_ui(select_id: str = "") -> Dict[str, Any]:
    running, port, _ = _probe_wallper_runtime()
    if running and port:
        response = _http_json(
            "POST",
            port,
            "/ui/open",
            {"select_id": select_id or None},
            timeout=1.5,
        )
        if response and response.get("ok"):
            return {
                "ok": True,
                "message": str(response.get("message") or "Wallper UI opened."),
            }
        return {
            "ok": False,
            "message": str(
                (response or {}).get("message") or "Could not open Wallper UI."
            ),
        }

    install = _discover_wallper_install()
    ui_exe = install.get("ui_exe")
    if not ui_exe or not Path(ui_exe).is_file():
        return {"ok": False, "message": "wallper-ui.exe was not found."}
    command = [ui_exe] + (["--select", select_id] if select_id else [])
    try:
        subprocess.Popen(
            command,
            creationflags=WALLPER_CREATE_FLAGS,
            close_fds=True,
        )
    except Exception as exc:
        return {"ok": False, "message": f"Could not start Wallper UI: {exc}"}
    return {"ok": True, "message": "Wallper UI opened."}
