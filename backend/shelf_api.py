"""
Aether Shelf HTTP API — a manual tray of file references.

The shelf stores paths, never copies, so removing an item never touches the
user's files. Copying goes through the Windows clipboard as a real ``CF_HDROP``
file list, which is what makes Ctrl+V work in Explorer, WhatsApp, Discord,
Slack and browsers.
"""

from __future__ import annotations

import ctypes
import io
import json
import os
import subprocess
import sys
import threading
import time
import uuid
from ctypes import wintypes
from typing import Any, Dict, List

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse, Response
from PIL import Image, ImageOps
from pydantic import BaseModel

from .config_manager import get_app_dir
from .system_api import _show_open_file

router = APIRouter(prefix="/api/shelf", tags=["shelf"])

_lock = threading.Lock()
_SHELF_FILE = "shelf.json"
_CF_HDROP = 15
_GMEM_MOVEABLE = 0x0002
_THUMBNAIL_EXTENSIONS = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".svg"}
_VIDEO_THUMBNAIL_EXTENSIONS = {".mp4", ".webm", ".mkv", ".mov", ".avi", ".m4v", ".wmv"}
_THUMBNAIL_SIZE = (256, 256)
_THUMBNAIL_CACHE = {"Cache-Control": "private, max-age=300"}


def _clean_path(raw: str) -> str:
    """Strips whitespace and one pair of matching surrounding quotes."""
    text = raw.strip()
    if len(text) >= 2 and text[0] == text[-1] and text[0] in "\"'":
        text = text[1:-1].strip()
    return text


def _is_supported_image(path: str) -> bool:
    return (
        os.path.isfile(path)
        and os.path.splitext(path)[1].lower() in _THUMBNAIL_EXTENSIONS
    )


def _is_supported_video(path: str) -> bool:
    return (
        os.path.isfile(path)
        and os.path.splitext(path)[1].lower() in _VIDEO_THUMBNAIL_EXTENSIONS
    )


def _has_thumbnail(path: str) -> bool:
    return _is_supported_image(path) or _is_supported_video(path)


def _video_thumbnail_bytes(item_id: str, path: str) -> bytes | None:
    """Extracts and caches a small PNG frame for a Shelf video via FFmpeg."""
    from .download_api import find_ffmpeg

    ffmpeg = find_ffmpeg()
    if not ffmpeg:
        return None
    try:
        stat = os.stat(path)
    except OSError:
        return None
    cache_dir = get_app_dir() / "shelf_thumbs"
    cache_dir.mkdir(parents=True, exist_ok=True)
    cache_file = cache_dir / f"{item_id}_{stat.st_mtime_ns}_{stat.st_size}.png"
    if cache_file.is_file() and cache_file.stat().st_size > 0:
        return cache_file.read_bytes()

    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000) if sys.platform.startswith("win") else 0
    for seek in ("00:00:01", "00:00:00"):
        try:
            subprocess.run(
                [
                    ffmpeg,
                    "-y",
                    "-ss", seek,
                    "-i", path,
                    "-frames:v", "1",
                    "-vf", "scale=320:-1",
                    "-f", "image2",
                    str(cache_file),
                ],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=8,
                creationflags=flags,
            )
            if cache_file.is_file() and cache_file.stat().st_size > 0:
                return cache_file.read_bytes()
        except Exception:
            continue
    return None


class ShelfPaths(BaseModel):
    paths: List[str] = []


class ShelfPath(BaseModel):
    path: str = ""


class _DROPFILES(ctypes.Structure):
    """Win32 DROPFILES header; the UTF-16 file list follows it."""

    _fields_ = [
        ("pFiles", wintypes.DWORD),
        ("pt", wintypes.POINT),
        ("fNC", wintypes.BOOL),
        ("fWide", wintypes.BOOL),
    ]


def _shelf_path():
    return get_app_dir() / _SHELF_FILE


def _key(path: str) -> str:
    """Identity of a reference, so the same file cannot sit in twice."""
    return os.path.normcase(os.path.abspath(path))


def _load() -> List[Dict[str, Any]]:
    """Reads the stored references; a missing or broken file reads as empty."""
    try:
        data = json.loads(_shelf_path().read_text("utf-8"))
    except Exception:
        return []
    items = data.get("items") if isinstance(data, dict) else None
    if not isinstance(items, list):
        return []
    return [
        item
        for item in items
        if isinstance(item, dict) and isinstance(item.get("path"), str)
    ]


def _save(items: List[Dict[str, Any]]) -> None:
    """Writes through a temp file so a crash cannot truncate the shelf."""
    path = _shelf_path()
    temp = path.with_suffix(".tmp")
    temp.write_text(
        json.dumps({"items": items}, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    os.replace(temp, path)


def _size(path: str, is_dir: bool) -> int:
    # Folders report 0: walking a large tree on every list would stall the daemon.
    if is_dir:
        return 0
    try:
        return os.path.getsize(path)
    except OSError:
        return 0


def _entry(path: str, downloaded: bool = False) -> Dict[str, Any]:
    absolute = os.path.abspath(path)
    is_dir = os.path.isdir(absolute)
    return {
        "id": uuid.uuid4().hex,
        "path": absolute,
        "name": os.path.basename(absolute.rstrip("\\/")) or absolute,
        "size": _size(absolute, is_dir),
        "is_dir": is_dir,
        "added_at": time.time(),
        "exists": os.path.exists(absolute),
        "downloaded": bool(downloaded),
    }


def _snapshot(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Recomputes ``exists`` and ``size`` so a deleted file shows as Missing."""
    result = []
    for item in items:
        path = item["path"]
        is_dir = os.path.isdir(path)
        exists = os.path.exists(path)
        result.append(
            {
                **item,
                "is_dir": is_dir,
                "exists": exists,
                "size": _size(path, is_dir),
                "downloaded": bool(item.get("downloaded", False)),
                "thumbnail_url": (
                    f"http://127.0.0.1:8765/api/shelf/{item['id']}/thumbnail"
                    if exists and _has_thumbnail(path)
                    else None
                ),
            }
        )
    return result


def _items() -> List[Dict[str, Any]]:
    with _lock:
        return _snapshot(_load())


def _add(paths: List[str], *, downloaded: bool = False) -> List[Dict[str, Any]]:
    with _lock:
        items = _load()
        known = {_key(item["path"]): item for item in items}
        for raw in paths:
            if not isinstance(raw, str):
                continue
            cleaned = _clean_path(raw)
            if not cleaned:
                continue
            path = os.path.abspath(cleaned)
            if not os.path.exists(path):
                continue
            key = _key(path)
            if key in known:
                if downloaded:
                    known[key]["downloaded"] = True
                continue
            entry = _entry(path, downloaded=downloaded)
            known[key] = entry
            items.append(entry)
        _save(items)
        return _snapshot(items)


def add_shelf_paths(
    paths: List[str], *, downloaded: bool = False
) -> List[Dict[str, Any]]:
    """Thread-safe shelf add used by other modules (e.g. downloads)."""
    return _add(paths, downloaded=downloaded)


def _hdrop_payload(paths: List[str]) -> bytes:
    """DROPFILES header plus the double-null-terminated UTF-16LE file list."""
    header = _DROPFILES()
    header.pFiles = ctypes.sizeof(_DROPFILES)
    header.pt = wintypes.POINT(0, 0)
    header.fNC = 0
    header.fWide = 1
    return bytes(header) + ("\0".join(paths) + "\0\0").encode("utf-16-le")


def _copy_files(paths: List[str]) -> None:
    """Puts a file list on the clipboard as CF_HDROP (what Explorer pastes)."""
    if not sys.platform.startswith("win"):
        raise RuntimeError("copying files is only available on Windows")

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

    # 64-bit safe signatures: handles and pointers are LPVOID/HGLOBAL, the
    # allocation size is SIZE_T, never the default c_int.
    kernel32.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
    kernel32.GlobalAlloc.restype = ctypes.c_void_p
    kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalLock.restype = ctypes.c_void_p
    kernel32.GlobalUnlock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalUnlock.restype = wintypes.BOOL
    kernel32.GlobalFree.argtypes = [ctypes.c_void_p]
    kernel32.GlobalFree.restype = ctypes.c_void_p

    user32.OpenClipboard.argtypes = [wintypes.HWND]
    user32.OpenClipboard.restype = wintypes.BOOL
    user32.EmptyClipboard.restype = wintypes.BOOL
    user32.SetClipboardData.argtypes = [wintypes.UINT, ctypes.c_void_p]
    user32.SetClipboardData.restype = ctypes.c_void_p
    user32.CloseClipboard.restype = wintypes.BOOL

    payload = _hdrop_payload(paths)

    handle = kernel32.GlobalAlloc(_GMEM_MOVEABLE, len(payload))
    if not handle:
        raise RuntimeError("could not allocate the clipboard block")
    pointer = kernel32.GlobalLock(handle)
    if not pointer:
        kernel32.GlobalFree(handle)
        raise RuntimeError("could not lock the clipboard block")
    ctypes.memmove(pointer, payload, len(payload))
    kernel32.GlobalUnlock(handle)

    opened = False
    for _ in range(5):
        opened = bool(user32.OpenClipboard(None))
        if opened:
            break
        time.sleep(0.05)
    if not opened:
        kernel32.GlobalFree(handle)
        raise RuntimeError("the clipboard is busy")
    try:
        user32.EmptyClipboard()
        if not user32.SetClipboardData(_CF_HDROP, handle):
            kernel32.GlobalFree(handle)
            raise RuntimeError("could not put the files on the clipboard")
        # Ownership passed to the clipboard; freeing here would corrupt a paste.
    finally:
        user32.CloseClipboard()


@router.get("")
def list_shelf() -> Dict[str, Any]:
    """Returns every reference with live exists/size values."""
    return {"items": _items()}


@router.post("/add")
def add_to_shelf(payload: ShelfPaths) -> Dict[str, Any]:
    """Adds existing, not-yet-listed paths and returns the whole shelf."""
    if len(payload.paths) == 1:
        cleaned = _clean_path(payload.paths[0])
        if not cleaned or not os.path.exists(os.path.abspath(cleaned)):
            raise HTTPException(status_code=400, detail="File not found.")
    return {"items": _add(payload.paths)}


@router.get("/{item_id}/thumbnail")
def shelf_thumbnail(item_id: str):
    """Serves a small thumbnail for image references; 404 otherwise."""
    with _lock:
        item = next((entry for entry in _load() if entry.get("id") == item_id), None)
    if item is None:
        raise HTTPException(status_code=404, detail="Item not found.")
    path = item["path"]
    if _is_supported_video(path):
        data = _video_thumbnail_bytes(item_id, path)
        if not data:
            raise HTTPException(status_code=404, detail="No thumbnail available.")
        return Response(content=data, media_type="image/png", headers=_THUMBNAIL_CACHE)
    if not _is_supported_image(path):
        raise HTTPException(status_code=404, detail="No thumbnail available.")
    if os.path.splitext(path)[1].lower() == ".svg":
        return FileResponse(
            path, media_type="image/svg+xml", headers=_THUMBNAIL_CACHE
        )
    try:
        with Image.open(path) as source:
            image = ImageOps.exif_transpose(source)
            image.thumbnail(_THUMBNAIL_SIZE)
            if image.mode != "RGBA":
                image = image.convert("RGBA")
            buffer = io.BytesIO()
            image.save(buffer, format="PNG")
    except Exception as exc:
        raise HTTPException(status_code=404, detail="No thumbnail available.") from exc
    return Response(
        content=buffer.getvalue(), media_type="image/png", headers=_THUMBNAIL_CACHE
    )


@router.delete("/{item_id}")
def remove_from_shelf(item_id: str) -> Dict[str, Any]:
    """Removes one reference; the file itself is never touched."""
    with _lock:
        items = [item for item in _load() if item.get("id") != item_id]
        _save(items)
        return {"items": _snapshot(items)}


@router.delete("")
def clear_shelf() -> Dict[str, Any]:
    """Empties the shelf contents, leaving every file on disk."""
    with _lock:
        _save([])
    return {"items": []}


def _reveal_path(path: str) -> None:
    """Opens Explorer with `path` selected, handling spaces and Unicode safely."""
    norm = os.path.normpath(os.path.abspath(path))
    if sys.platform.startswith("win"):
        try:
            shell32 = ctypes.WinDLL("shell32", use_last_error=True)
            ole32 = ctypes.WinDLL("ole32", use_last_error=True)
            shell32.ILCreateFromPathW.argtypes = [wintypes.LPCWSTR]
            shell32.ILCreateFromPathW.restype = ctypes.c_void_p
            shell32.SHOpenFolderAndSelectItems.argtypes = [
                ctypes.c_void_p,
                wintypes.UINT,
                ctypes.c_void_p,
                wintypes.DWORD,
            ]
            shell32.SHOpenFolderAndSelectItems.restype = ctypes.c_long
            shell32.ILFree.argtypes = [ctypes.c_void_p]
            shell32.ILFree.restype = None

            ole32.CoInitialize(None)
            pidl = shell32.ILCreateFromPathW(norm)
            if pidl:
                try:
                    hr = shell32.SHOpenFolderAndSelectItems(pidl, 0, None, 0)
                    if hr == 0:
                        return
                finally:
                    shell32.ILFree(pidl)
        except Exception:
            pass
        # Fallback: pass unquoted /select, with quoted path directly as a command string
        # so Explorer never sees quotes wrapping the /select, switch.
        subprocess.Popen(f'explorer.exe /select,"{norm}"')
        return
    raise RuntimeError("Revealing files is only available on Windows.")


@router.post("/reveal")
def reveal_in_explorer(payload: ShelfPath) -> Dict[str, Any]:
    """Opens Explorer with the item selected."""
    raw = payload.path.strip()
    if len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in "\"'":
        raw = raw[1:-1].strip()
    path = os.path.normpath(os.path.abspath(raw)) if raw else ""
    if not path or not os.path.exists(path):
        raise HTTPException(status_code=400, detail="Path not found.")
    try:
        _reveal_path(path)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True}


@router.post("/copy")
def copy_to_clipboard(payload: ShelfPaths) -> Dict[str, Any]:
    """Copies the referenced files so a normal paste moves or copies them."""
    paths = [
        os.path.abspath(raw.strip())
        for raw in payload.paths
        if isinstance(raw, str) and raw.strip()
    ]
    existing = [path for path in paths if os.path.exists(path)]
    if not existing:
        raise HTTPException(status_code=400, detail="No existing paths to copy.")
    try:
        _copy_files(existing)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    return {"ok": True, "count": len(existing)}


@router.post("/pick")
def pick_file() -> Dict[str, Any]:
    """Opens the native file dialog and adds the choice to the shelf."""
    try:
        path = _show_open_file("Add to Shelf", "all")
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    if not path:
        return {"items": _items(), "cancelled": True}
    return {"items": _add([path]), "cancelled": False}