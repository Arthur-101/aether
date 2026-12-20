"""
Window listing and capture for Window Screenshot.

Lists top-level capturable windows in real Z-order and captures one window
into a PNG with Win32 PrintWindow, falling back to an mss desktop grab when
PrintWindow fails or returns an empty black frame.
"""

from __future__ import annotations

import base64
import ctypes
import io
import logging
import os
import struct
import sys
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .region_capture import CAPTURE_PREFIX, get_captures_dir

logger = logging.getLogger("aether.window_capture")

MIN_WINDOW_WIDTH = 80
MIN_WINDOW_HEIGHT = 60
PW_RENDERFULLCONTENT = 2
DWMWA_EXTENDED_FRAME_BOUNDS = 9
DWMWA_CLOAKED = 14
GWL_EXSTYLE = -20
WS_EX_TOOLWINDOW = 0x00000080
WS_EX_APPWINDOW = 0x00040000
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
DIB_RGB_COLORS = 0
BI_RGB = 0
ICON_SIZE = 24
SHGFI_ICON = 0x00000100
SHGFI_LARGEICON = 0x00000000
HWND_TOP = 0
SWP_NOSIZE = 0x0001
SWP_NOMOVE = 0x0002
SWP_SHOWWINDOW = 0x0040
SW_RESTORE = 9

_SHELL_CLASSES = {
    "Progman",
    "WorkerW",
    "Shell_TrayWnd",
    "Shell_SecondaryTrayWnd",
    "Windows.UI.Core.CoreWindow",
}

_api: Optional[Dict[str, Any]] = None


def _ensure_api() -> Dict[str, Any]:
    """Declares Win32 prototypes once with 64-bit-safe handle types."""
    global _api
    if _api is not None:
        return _api
    from ctypes import wintypes

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    gdi32 = ctypes.WinDLL("gdi32", use_last_error=True)
    dwmapi = ctypes.WinDLL("dwmapi", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    version_dll = ctypes.WinDLL("version", use_last_error=True)
    shell32 = ctypes.WinDLL("shell32", use_last_error=True)

    WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    user32.EnumWindows.argtypes = [WNDENUMPROC, wintypes.LPARAM]
    user32.EnumWindows.restype = wintypes.BOOL
    user32.EnumChildWindows.argtypes = [wintypes.HWND, WNDENUMPROC, wintypes.LPARAM]
    user32.EnumChildWindows.restype = wintypes.BOOL
    user32.IsWindow.argtypes = [wintypes.HWND]
    user32.IsWindow.restype = wintypes.BOOL
    user32.IsWindowVisible.argtypes = [wintypes.HWND]
    user32.IsWindowVisible.restype = wintypes.BOOL
    user32.IsIconic.argtypes = [wintypes.HWND]
    user32.IsIconic.restype = wintypes.BOOL
    user32.GetWindowThreadProcessId.argtypes = [
        wintypes.HWND,
        ctypes.POINTER(wintypes.DWORD),
    ]
    user32.GetWindowThreadProcessId.restype = wintypes.DWORD
    user32.GetWindowTextLengthW.argtypes = [wintypes.HWND]
    user32.GetWindowTextLengthW.restype = ctypes.c_int
    user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    user32.GetWindowTextW.restype = ctypes.c_int
    user32.GetClassNameW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    user32.GetClassNameW.restype = ctypes.c_int
    user32.GetWindowRect.argtypes = [wintypes.HWND, ctypes.c_void_p]
    user32.GetWindowRect.restype = wintypes.BOOL
    user32.GetDC.argtypes = [wintypes.HWND]
    user32.GetDC.restype = wintypes.HDC
    user32.ReleaseDC.argtypes = [wintypes.HWND, wintypes.HDC]
    user32.ReleaseDC.restype = ctypes.c_int
    user32.PrintWindow.argtypes = [wintypes.HWND, wintypes.HDC, wintypes.UINT]
    user32.PrintWindow.restype = wintypes.BOOL
    user32.GetForegroundWindow.argtypes = []
    user32.GetForegroundWindow.restype = wintypes.HWND
    user32.GetIconInfo.argtypes = [wintypes.HICON, ctypes.c_void_p]
    user32.GetIconInfo.restype = wintypes.BOOL
    user32.DestroyIcon.argtypes = [wintypes.HICON]
    user32.DestroyIcon.restype = wintypes.BOOL
    user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
    user32.ShowWindow.restype = wintypes.BOOL
    user32.BringWindowToTop.argtypes = [wintypes.HWND]
    user32.BringWindowToTop.restype = wintypes.BOOL
    user32.SetForegroundWindow.argtypes = [wintypes.HWND]
    user32.SetForegroundWindow.restype = wintypes.BOOL
    user32.AttachThreadInput.argtypes = [wintypes.DWORD, wintypes.DWORD, wintypes.BOOL]
    user32.AttachThreadInput.restype = wintypes.BOOL
    user32.SetWindowPos.argtypes = [
        wintypes.HWND,
        wintypes.HWND,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        wintypes.UINT,
    ]
    user32.SetWindowPos.restype = wintypes.BOOL
    user32.SwitchToThisWindow.argtypes = [wintypes.HWND, wintypes.BOOL]
    user32.SwitchToThisWindow.restype = None
    user32.SetActiveWindow.argtypes = [wintypes.HWND]
    user32.SetActiveWindow.restype = wintypes.HWND

    shell32.SHGetFileInfoW.argtypes = [
        wintypes.LPCWSTR,
        wintypes.DWORD,
        ctypes.c_void_p,
        wintypes.UINT,
        wintypes.UINT,
    ]
    shell32.SHGetFileInfoW.restype = ctypes.c_size_t

    get_long = getattr(user32, "GetWindowLongPtrW", None) or user32.GetWindowLongW
    get_long.argtypes = [wintypes.HWND, ctypes.c_int]
    get_long.restype = ctypes.c_ssize_t

    dwmapi.DwmGetWindowAttribute.argtypes = [
        wintypes.HWND,
        wintypes.DWORD,
        ctypes.c_void_p,
        wintypes.DWORD,
    ]
    dwmapi.DwmGetWindowAttribute.restype = ctypes.c_long

    gdi32.CreateCompatibleDC.argtypes = [wintypes.HDC]
    gdi32.CreateCompatibleDC.restype = wintypes.HDC
    gdi32.DeleteDC.argtypes = [wintypes.HDC]
    gdi32.DeleteDC.restype = wintypes.BOOL
    gdi32.SelectObject.argtypes = [wintypes.HDC, wintypes.HGDIOBJ]
    gdi32.SelectObject.restype = wintypes.HGDIOBJ
    gdi32.DeleteObject.argtypes = [wintypes.HGDIOBJ]
    gdi32.DeleteObject.restype = wintypes.BOOL
    gdi32.CreateDIBSection.argtypes = [
        wintypes.HDC,
        ctypes.c_void_p,
        wintypes.UINT,
        ctypes.POINTER(ctypes.c_void_p),
        wintypes.HANDLE,
        wintypes.DWORD,
    ]
    gdi32.CreateDIBSection.restype = wintypes.HBITMAP
    gdi32.GdiFlush.argtypes = []
    gdi32.GdiFlush.restype = wintypes.BOOL
    gdi32.GetDIBits.argtypes = [
        wintypes.HDC,
        wintypes.HBITMAP,
        wintypes.UINT,
        wintypes.UINT,
        ctypes.c_void_p,
        ctypes.c_void_p,
        wintypes.UINT,
    ]
    gdi32.GetDIBits.restype = ctypes.c_int
    gdi32.GetObjectW.argtypes = [wintypes.HGDIOBJ, ctypes.c_int, ctypes.c_void_p]
    gdi32.GetObjectW.restype = ctypes.c_int

    kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    kernel32.CloseHandle.restype = wintypes.BOOL
    kernel32.QueryFullProcessImageNameW.argtypes = [
        wintypes.HANDLE,
        wintypes.DWORD,
        wintypes.LPWSTR,
        ctypes.POINTER(wintypes.DWORD),
    ]
    kernel32.QueryFullProcessImageNameW.restype = wintypes.BOOL
    kernel32.GetCurrentThreadId.argtypes = []
    kernel32.GetCurrentThreadId.restype = wintypes.DWORD

    version_dll.GetFileVersionInfoSizeW.argtypes = [
        wintypes.LPCWSTR,
        ctypes.POINTER(wintypes.DWORD),
    ]
    version_dll.GetFileVersionInfoSizeW.restype = wintypes.DWORD
    version_dll.GetFileVersionInfoW.argtypes = [
        wintypes.LPCWSTR,
        wintypes.DWORD,
        wintypes.DWORD,
        ctypes.c_void_p,
    ]
    version_dll.GetFileVersionInfoW.restype = wintypes.BOOL
    version_dll.VerQueryValueW.argtypes = [
        ctypes.c_void_p,
        wintypes.LPCWSTR,
        ctypes.POINTER(ctypes.c_void_p),
        ctypes.POINTER(wintypes.UINT),
    ]
    version_dll.VerQueryValueW.restype = wintypes.BOOL

    _api = {
        "wintypes": wintypes,
        "user32": user32,
        "gdi32": gdi32,
        "dwmapi": dwmapi,
        "kernel32": kernel32,
        "version": version_dll,
        "shell32": shell32,
        "WNDENUMPROC": WNDENUMPROC,
        "get_long": get_long,
    }
    return _api


class _BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [
        ("biSize", ctypes.c_uint32),
        ("biWidth", ctypes.c_int32),
        ("biHeight", ctypes.c_int32),
        ("biPlanes", ctypes.c_uint16),
        ("biBitCount", ctypes.c_uint16),
        ("biCompression", ctypes.c_uint32),
        ("biSizeImage", ctypes.c_uint32),
        ("biXPelsPerMeter", ctypes.c_int32),
        ("biYPelsPerMeter", ctypes.c_int32),
        ("biClrUsed", ctypes.c_uint32),
        ("biClrImportant", ctypes.c_uint32),
    ]


class _RGBQUAD(ctypes.Structure):
    _fields_ = [
        ("rgbBlue", ctypes.c_uint8),
        ("rgbGreen", ctypes.c_uint8),
        ("rgbRed", ctypes.c_uint8),
        ("rgbReserved", ctypes.c_uint8),
    ]


class _BITMAPINFO(ctypes.Structure):
    _fields_ = [
        ("bmiHeader", _BITMAPINFOHEADER),
        ("bmiColors", _RGBQUAD * 1),
    ]


class _RECT(ctypes.Structure):
    _fields_ = [
        ("left", ctypes.c_long),
        ("top", ctypes.c_long),
        ("right", ctypes.c_long),
        ("bottom", ctypes.c_long),
    ]


class _ICONINFO(ctypes.Structure):
    _fields_ = [
        ("fIcon", ctypes.c_int),
        ("xHotspot", ctypes.c_ulong),
        ("yHotspot", ctypes.c_ulong),
        ("hbmMask", ctypes.c_void_p),
        ("hbmColor", ctypes.c_void_p),
    ]


class _BITMAP(ctypes.Structure):
    _fields_ = [
        ("bmType", ctypes.c_long),
        ("bmWidth", ctypes.c_long),
        ("bmHeight", ctypes.c_long),
        ("bmWidthBytes", ctypes.c_long),
        ("bmPlanes", ctypes.c_ushort),
        ("bmBitsPixel", ctypes.c_ushort),
        ("bmBits", ctypes.c_void_p),
    ]


class _SHFILEINFOW(ctypes.Structure):
    _fields_ = [
        ("hIcon", ctypes.c_void_p),
        ("iIcon", ctypes.c_int),
        ("dwAttributes", ctypes.c_ulong),
        ("szDisplayName", ctypes.c_wchar * 260),
        ("szTypeName", ctypes.c_wchar * 80),
    ]


def _window_title(hwnd: int, user32: Any) -> str:
    length = user32.GetWindowTextLengthW(hwnd)
    if length <= 0:
        return ""
    buf = ctypes.create_unicode_buffer(length + 1)
    user32.GetWindowTextW(hwnd, buf, length + 1)
    return buf.value


def _class_name(hwnd: int, user32: Any) -> str:
    buf = ctypes.create_unicode_buffer(256)
    user32.GetClassNameW(hwnd, buf, 256)
    return buf.value


def _is_cloaked(hwnd: int, api: Dict[str, Any]) -> bool:
    cloaked = ctypes.c_int(0)
    result = api["dwmapi"].DwmGetWindowAttribute(
        hwnd, DWMWA_CLOAKED, ctypes.byref(cloaked), ctypes.sizeof(cloaked)
    )
    return result == 0 and cloaked.value != 0


def _frame_bounds(hwnd: int, api: Dict[str, Any]) -> Tuple[int, int, int, int]:
    rect = _RECT()
    result = api["dwmapi"].DwmGetWindowAttribute(
        hwnd,
        DWMWA_EXTENDED_FRAME_BOUNDS,
        ctypes.byref(rect),
        ctypes.sizeof(rect),
    )
    if result == 0 and rect.right > rect.left and rect.bottom > rect.top:
        return rect.left, rect.top, rect.right, rect.bottom
    if not api["user32"].GetWindowRect(hwnd, ctypes.byref(rect)):
        return 0, 0, 0, 0
    return rect.left, rect.top, rect.right, rect.bottom


_APP_NAME_CACHE: dict[str, str] = {}

_APP_NAME_FALLBACK = {
    "explorer": "File Explorer",
    "windowsterminal": "Windows Terminal",
    "cmd": "Command Prompt",
    "powershell": "PowerShell",
    "pwsh": "PowerShell",
    "code": "VS Code",
    "notepad": "Notepad",
    "msedge": "Microsoft Edge",
    "chrome": "Google Chrome",
    "firefox": "Firefox",
    "discord": "Discord",
}

# Version descriptions that name the OS rather than the app; prefer the fallback map.
_GENERIC_DESCRIPTIONS = {
    "microsoft windows operating system",
    "windows host process",
    "microsoft windows",
}

_UWP_HOSTS = {"applicationframehost"}


def _process_exe_path(pid: int, api: Dict[str, Any]) -> str:
    wintypes = api["wintypes"]
    kernel32 = api["kernel32"]
    handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        return ""
    try:
        buf = ctypes.create_unicode_buffer(1024)
        size = wintypes.DWORD(len(buf))
        if kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)):
            return buf.value
        return ""
    finally:
        kernel32.CloseHandle(handle)


def _version_strings(exe_path: str, api: Dict[str, Any]) -> Tuple[str, str]:
    """Returns (FileDescription, ProductName) from the exe version block."""
    version_dll = api["version"]
    wintypes = api["wintypes"]
    size = version_dll.GetFileVersionInfoSizeW(exe_path, None)
    if not size:
        return "", ""
    block = ctypes.create_string_buffer(size)
    block_ptr = ctypes.cast(block, ctypes.c_void_p)
    if not version_dll.GetFileVersionInfoW(exe_path, 0, size, block_ptr):
        return "", ""

    def _query(key: str, language: str) -> str:
        ptr = ctypes.c_void_p()
        length = wintypes.UINT(0)
        path = f"\\StringFileInfo\\{language}\\{key}"
        if not version_dll.VerQueryValueW(
            block_ptr, path, ctypes.byref(ptr), ctypes.byref(length)
        ):
            return ""
        if not ptr.value or not length.value:
            return ""
        return ctypes.wstring_at(ptr.value, length.value).rstrip("\x00").strip()

    languages: List[str] = []
    ptr = ctypes.c_void_p()
    length = wintypes.UINT(0)
    if version_dll.VerQueryValueW(
        block_ptr,
        "\\VarFileInfo\\Translation",
        ctypes.byref(ptr),
        ctypes.byref(length),
    ) and ptr.value:
        raw = ctypes.string_at(ptr.value, length.value)
        for index in range(min(length.value // 4, 4)):
            lang, codepage = struct.unpack_from("<HH", raw, index * 4)
            languages.append(f"{lang:04x}{codepage:04x}")
    languages.append("040904b0")  # en-US Unicode, the common default

    for language in languages:
        description = _query("FileDescription", language)
        product = _query("ProductName", language)
        if description or product:
            return description, product
    return "", ""


def _clean_app_name(name: str) -> str:
    text = name.strip()
    if text.lower().endswith(".exe"):
        text = text[:-4].strip()
    return text


def _exe_app_name(exe_path: str, api: Dict[str, Any]) -> str:
    """Friendly display name for an executable, cached per path."""
    if not exe_path:
        return ""
    cached = _APP_NAME_CACHE.get(exe_path)
    if cached is not None:
        return cached
    stem = Path(exe_path).stem
    # Curated names win over version info: cmd.exe's FileDescription is the
    # technical "Windows Command Processor", not what users call it.
    mapped = _APP_NAME_FALLBACK.get(stem.lower())
    if mapped:
        _APP_NAME_CACHE[exe_path] = mapped
        return mapped
    description, product = _version_strings(exe_path, api)
    for candidate in (description, product):
        cleaned = _clean_app_name(candidate)
        if cleaned and cleaned.lower() not in _GENERIC_DESCRIPTIONS:
            _APP_NAME_CACHE[exe_path] = cleaned
            return cleaned
    name = _APP_NAME_FALLBACK.get(stem.lower()) or stem
    _APP_NAME_CACHE[exe_path] = name
    return name


def _child_pid_outside(hwnd: int, host_pid: int, api: Dict[str, Any]) -> int:
    """First child window PID that differs from the host's (UWP app process)."""
    wintypes = api["wintypes"]
    found = [0]

    def _callback(child: int, _lparam: int) -> bool:
        pid = wintypes.DWORD(0)
        api["user32"].GetWindowThreadProcessId(child, ctypes.byref(pid))
        if pid.value and pid.value != host_pid:
            found[0] = pid.value
            return False
        return True

    api["user32"].EnumChildWindows(hwnd, api["WNDENUMPROC"](_callback), 0)
    return found[0]


def _name_from_title(title: str) -> str:
    for separator in (" — ", " - "):
        if separator in title:
            return title.rsplit(separator, 1)[1].strip()
    return title.strip()


def _resolve_app_exe(pid: int, hwnd: int, api: Dict[str, Any]) -> str:
    """Effective exe path; UWP Store apps resolve to the hosted process."""
    exe_path = _process_exe_path(pid, api)
    if Path(exe_path).stem.lower() in _UWP_HOSTS:
        # ApplicationFrameHost hosts Store apps; use the hosted process instead.
        child_pid = _child_pid_outside(hwnd, pid, api)
        if child_pid:
            return _process_exe_path(child_pid, api) or exe_path
    return exe_path


def _resolve_app_name(pid: int, hwnd: int, title: str, api: Dict[str, Any]) -> str:
    exe_path = _resolve_app_exe(pid, hwnd, api)
    if Path(exe_path).stem.lower() in _UWP_HOSTS:
        # A Store app whose child process could not be read: name it by title.
        return _name_from_title(title)
    return _exe_app_name(exe_path, api)


def _dib_rgba(hbitmap: int, width: int, height: int, api: Dict[str, Any]) -> Optional[bytes]:
    """Reads a GDI bitmap as top-down BGRA bytes via GetDIBits."""
    gdi32 = api["gdi32"]
    bmi = _BITMAPINFO()
    bmi.bmiHeader.biSize = ctypes.sizeof(_BITMAPINFOHEADER)
    bmi.bmiHeader.biWidth = width
    bmi.bmiHeader.biHeight = -height
    bmi.bmiHeader.biPlanes = 1
    bmi.bmiHeader.biBitCount = 32
    bmi.bmiHeader.biCompression = BI_RGB
    raw = ctypes.create_string_buffer(width * height * 4)
    hdc = gdi32.CreateCompatibleDC(None)
    if not hdc:
        return None
    try:
        lines = gdi32.GetDIBits(
            hdc, hbitmap, 0, height, raw, ctypes.byref(bmi), DIB_RGB_COLORS
        )
        if lines <= 0:
            return None
        return raw.raw
    finally:
        gdi32.DeleteDC(hdc)


def _icon_data_uri(exe_path: str) -> Optional[str]:
    """Renders an exe's 24x24 RGBA icon as a PNG data URI, or None."""
    from PIL import Image

    api = _ensure_api()
    gdi32 = api["gdi32"]
    user32 = api["user32"]
    shell32 = api["shell32"]
    shfi = _SHFILEINFOW()
    if not shell32.SHGetFileInfoW(
        exe_path,
        0,
        ctypes.byref(shfi),
        ctypes.sizeof(shfi),
        SHGFI_ICON | SHGFI_LARGEICON,
    ) or not shfi.hIcon:
        return None
    try:
        info = _ICONINFO()
        if not user32.GetIconInfo(shfi.hIcon, ctypes.byref(info)):
            return None
        try:
            if not info.hbmColor:
                return None
            bitmap = _BITMAP()
            if not gdi32.GetObjectW(
                info.hbmColor, ctypes.sizeof(bitmap), ctypes.byref(bitmap)
            ):
                return None
            width = int(bitmap.bmWidth)
            height = int(bitmap.bmHeight)
            if width <= 0 or height <= 0:
                return None
            raw = _dib_rgba(info.hbmColor, width, height, api)
            if raw is None:
                return None
            image = Image.frombuffer("RGBA", (width, height), raw, "raw", "BGRA", 0, 1)
            if image.getchannel("A").getextrema()[1] == 0:
                # Legacy icons keep transparency in the AND mask, not channel A.
                mask = _dib_rgba(info.hbmMask, width, height, api)
                if mask:
                    grey = Image.frombuffer(
                        "RGBA", (width, height), mask, "raw", "BGRA", 0, 1
                    ).convert("L")
                    image.putalpha(grey.point(lambda value: 255 - value))
            image = image.resize((ICON_SIZE, ICON_SIZE), Image.LANCZOS)
            buffer = io.BytesIO()
            image.save(buffer, format="PNG", optimize=True)
            return "data:image/png;base64," + base64.b64encode(
                buffer.getvalue()
            ).decode("ascii")
        finally:
            for handle in (info.hbmColor, info.hbmMask):
                if handle:
                    gdi32.DeleteObject(handle)
    finally:
        user32.DestroyIcon(shfi.hIcon)


_ICON_CACHE: dict[str, str | None] = {}


def _icon_for_exe(exe_path: str) -> Optional[str]:
    """Cached icon data URI per exe path, so polling allocates no GDI handles."""
    if not exe_path:
        return None
    if exe_path not in _ICON_CACHE:
        try:
            _ICON_CACHE[exe_path] = _icon_data_uri(exe_path)
        except Exception:
            logger.debug("Icon extraction failed for %s", exe_path, exc_info=True)
            _ICON_CACHE[exe_path] = None
    return _ICON_CACHE[exe_path]


def get_active_window_info() -> Optional[Dict[str, Any]]:
    """Title, friendly app name and cached PNG icon of the foreground window.

    Returns None for Aether's own windows so the caller keeps showing the last
    real app instead of flashing "Aether" when the user clicks the bar.
    """
    if not sys.platform.startswith("win"):
        return None
    try:
        api = _ensure_api()
        user32 = api["user32"]
        wintypes = api["wintypes"]
        hwnd = int(user32.GetForegroundWindow() or 0)
        if not hwnd:
            return None
        pid = wintypes.DWORD(0)
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if not pid.value or pid.value == os.getpid():
            return None
        title = _window_title(hwnd, user32).strip()
        if not title or title == "Aether" or title.startswith("widget-"):
            return None
        return {
            "hwnd": hwnd,
            "title": title,
            "app_name": _resolve_app_name(pid.value, hwnd, title, api),
            # Same exe as the name, so UWP apps pair their hosted process icon.
            "icon": _icon_for_exe(_resolve_app_exe(pid.value, hwnd, api)),
        }
    except Exception:
        logger.debug("Active-window probe failed", exc_info=True)
        return None


def list_capturable_windows(include_minimized: bool = False) -> List[Dict[str, Any]]:
    """Lists visible top-level windows in Z-order (topmost first)."""
    if not sys.platform.startswith("win"):
        return []
    api = _ensure_api()
    user32 = api["user32"]
    wintypes = api["wintypes"]
    own_pid = os.getpid()
    windows: List[Dict[str, Any]] = []

    def _callback(hwnd: int, _lparam: int) -> bool:
        try:
            is_minimized = bool(user32.IsIconic(hwnd))
            if not user32.IsWindowVisible(hwnd) or (is_minimized and not include_minimized):
                return True
            pid = wintypes.DWORD(0)
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            if pid.value == own_pid:
                return True
            if _is_cloaked(hwnd, api):
                return True
            title = _window_title(hwnd, user32).strip()
            if not title or title == "Aether" or title.startswith("widget-"):
                return True
            if _class_name(hwnd, user32) in _SHELL_CLASSES:
                return True
            ex_style = api["get_long"](hwnd, GWL_EXSTYLE)
            if (ex_style & WS_EX_TOOLWINDOW) and not (ex_style & WS_EX_APPWINDOW):
                return True
            left, top, right, bottom = _frame_bounds(hwnd, api)
            width = right - left
            height = bottom - top
            # Minimized windows report ~160x28 at -32000,-32000; don't filter them out.
            if not is_minimized and (
                width < MIN_WINDOW_WIDTH or height < MIN_WINDOW_HEIGHT
            ):
                return True
            windows.append(
                {
                    "hwnd": int(hwnd),
                    "title": title,
                    "app_name": _resolve_app_name(pid.value, hwnd, title, api),
                    "x": int(left),
                    "y": int(top),
                    "width": int(width),
                    "height": int(height),
                    "is_minimized": is_minimized,
                }
            )
        except Exception:
            return True
        return True

    callback = api["WNDENUMPROC"](_callback)
    user32.EnumWindows(callback, 0)
    return windows


def _is_all_black(image: Any) -> bool:
    return all(high == 0 for _low, high in image.getextrema())


def _print_window_image(hwnd: int, width: int, height: int) -> Optional[Any]:
    """Renders a window via PrintWindow into a top-down 32-bit DIB section."""
    api = _ensure_api()
    user32 = api["user32"]
    gdi32 = api["gdi32"]
    wintypes = api["wintypes"]

    hdc_screen = user32.GetDC(hwnd)
    if not hdc_screen:
        return None
    mem_dc = None
    hbitmap = None
    old_bitmap = None
    try:
        mem_dc = gdi32.CreateCompatibleDC(hdc_screen)
        if not mem_dc:
            return None
        bmi = _BITMAPINFO()
        bmi.bmiHeader.biSize = ctypes.sizeof(_BITMAPINFOHEADER)
        bmi.bmiHeader.biWidth = width
        # Negative height selects a top-down DIB so row 0 is the image top.
        bmi.bmiHeader.biHeight = -height
        bmi.bmiHeader.biPlanes = 1
        bmi.bmiHeader.biBitCount = 32
        bmi.bmiHeader.biCompression = BI_RGB
        bits = ctypes.c_void_p()
        hbitmap = gdi32.CreateDIBSection(
            hdc_screen,
            ctypes.byref(bmi),
            DIB_RGB_COLORS,
            ctypes.byref(bits),
            None,
            0,
        )
        if not hbitmap or not bits.value:
            return None
        old_bitmap = gdi32.SelectObject(mem_dc, hbitmap)
        if not old_bitmap or old_bitmap == ctypes.c_void_p(-1).value:
            return None
        if not user32.PrintWindow(hwnd, mem_dc, PW_RENDERFULLCONTENT):
            return None
        gdi32.GdiFlush()
        raw = ctypes.string_at(bits.value, width * height * 4)
        from PIL import Image

        image = Image.frombuffer(
            "RGB", (width, height), raw, "raw", "BGRX", 0, 1
        )
        return image.copy()
    finally:
        if mem_dc and old_bitmap and old_bitmap != ctypes.c_void_p(-1).value:
            gdi32.SelectObject(mem_dc, old_bitmap)
        if hbitmap:
            gdi32.DeleteObject(hbitmap)
        if mem_dc:
            gdi32.DeleteDC(mem_dc)
        user32.ReleaseDC(hwnd, hdc_screen)


def capture_window(hwnd: int) -> Dict[str, Any]:
    """Captures one window to a PNG in the captures folder."""
    if not sys.platform.startswith("win"):
        raise RuntimeError("Window capture is only supported on Windows.")
    api = _ensure_api()
    user32 = api["user32"]
    hwnd = int(hwnd)
    if not hwnd or not user32.IsWindow(hwnd):
        raise RuntimeError("The selected window is no longer available.")

    left, top, right, bottom = _frame_bounds(hwnd, api)
    width = right - left
    height = bottom - top
    if width < 1 or height < 1:
        raise RuntimeError("The selected window has no visible area.")
    title = _window_title(hwnd, user32).strip()

    image = _print_window_image(hwnd, width, height)
    if image is not None and _is_all_black(image):
        image = None

    if image is None:
        from . import region_capture

        fallback = region_capture.capture_region(left, top, width, height)
        logger.info("Captured window via mss fallback: %s", title)
        return {
            "file_path": fallback["file_path"],
            "width": fallback["width"],
            "height": fallback["height"],
            "title": title,
        }

    path = get_captures_dir() / f"{CAPTURE_PREFIX}{uuid.uuid4().hex}.png"
    image.save(path, format="PNG", optimize=False)
    logger.info("Captured window %sx%s -> %s", width, height, path)
    return {
        "file_path": str(path),
        "width": width,
        "height": height,
        "title": title,
    }


def list_open_windows_with_icons() -> List[Dict[str, Any]]:
    """All capturable windows with cached icons and active flag, in stable order."""
    if not sys.platform.startswith("win"):
        return []
    try:
        api = _ensure_api()
        user32 = api["user32"]
        wintypes = api["wintypes"]
        fg_hwnd = int(user32.GetForegroundWindow() or 0)
        result: List[Dict[str, Any]] = []
        for w in list_capturable_windows(include_minimized=True):
            hwnd = int(w["hwnd"])
            pid = wintypes.DWORD(0)
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            exe_path = _resolve_app_exe(pid.value, hwnd, api) if pid.value else ""
            is_minimized = bool(w.get("is_minimized", False))
            result.append(
                {
                    "hwnd": hwnd,
                    "title": w["title"],
                    "app_name": w["app_name"],
                    "icon": _icon_for_exe(exe_path),
                    "is_minimized": is_minimized,
                    "is_active": (hwnd == fg_hwnd) and not is_minimized,
                }
            )
        # Stable ordering stops the bar's window tabs jumping on every switch.
        result.sort(key=lambda w: (w["app_name"].lower(), w["hwnd"]))
        return result
    except Exception:
        logger.debug("Open-window listing failed", exc_info=True)
        return []


def focus_window(hwnd: int) -> bool:
    """Focuses and raises a window, restoring it first if minimized."""
    if not sys.platform.startswith("win"):
        return False
    try:
        api = _ensure_api()
        user32 = api["user32"]
        wintypes = api["wintypes"]
        hwnd = int(hwnd)
        if not hwnd or not user32.IsWindow(hwnd):
            return False
        cur_tid = api["kernel32"].GetCurrentThreadId()
        fg_hwnd = int(user32.GetForegroundWindow() or 0)
        fg_tid = user32.GetWindowThreadProcessId(fg_hwnd, None) if fg_hwnd else 0
        target_tid = user32.GetWindowThreadProcessId(hwnd, None)
        attached: List[int] = []
        try:
            # Windows foreground lock: share input state with both threads.
            for tid in (fg_tid, target_tid):
                if tid and tid != cur_tid and tid not in attached:
                    if user32.AttachThreadInput(cur_tid, tid, True):
                        attached.append(tid)
            if user32.IsIconic(hwnd):
                user32.ShowWindow(hwnd, SW_RESTORE)
            user32.SetWindowPos(
                hwnd,
                wintypes.HWND(HWND_TOP),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
            )
            user32.BringWindowToTop(hwnd)
            user32.SetForegroundWindow(hwnd)
            user32.SetActiveWindow(hwnd)
            ok = int(user32.GetForegroundWindow() or 0) == hwnd
            if not ok:
                user32.SwitchToThisWindow(hwnd, True)
                ok = int(user32.GetForegroundWindow() or 0) == hwnd
                return bool(ok) or bool(user32.IsWindow(hwnd))
            return True
        finally:
            for tid in attached:
                user32.AttachThreadInput(cur_tid, tid, False)
    except Exception:
        logger.debug("Focus-window failed for %s", hwnd, exc_info=True)
        return False


__all__ = [
    "get_active_window_info",
    "list_open_windows_with_icons",
    "focus_window",
    "list_capturable_windows",
    "capture_window",
]
