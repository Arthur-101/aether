"""
Normalization helpers for notch / appearance configuration.

Kept separate from config_manager.py so validation is testable without touching
the user's real %APPDATA% directory.
"""

import re
from typing import Any, Dict, List

from .ai.voice_providers import (
    VOICE_PROVIDER_IDS,
    default_stt_model,
    default_tts_model,
    default_tts_voice,
)
from .filesystem_roots import normalize_allowed_roots
from .tool_groups import (
    DEFAULT_ENABLED_TOOL_GROUPS,
    PREVIOUS_ALL_ON_BY_VERSION,
    TOOL_GROUPS_VERSION,
    normalize_disabled_tools,
    normalize_enabled_tool_groups,
)

DEFAULT_DASHBOARD_TABS: List[str] = [
    "controls",
    "chat",
    "calc",
    "clock",
    "stats",
    "notes",
    "shelf",
    "wallpaper",
    "power",
]
VALID_DASHBOARD_TABS = frozenset(DEFAULT_DASHBOARD_TABS)

# Exact tab lists written by earlier releases. A stored config that still
# matches one adopts today's default, so a newly shipped tab appears after an
# upgrade. A customised or trimmed list is left untouched.
LEGACY_DASHBOARD_LAYOUTS = (
    ("controls", "chat", "clock", "stats", "notes", "wallpaper", "power"),
    ("controls", "chat", "calc", "clock", "stats", "notes", "wallpaper", "power"),
)

DEFAULT_BRAND_NAME = "Aether"
MAX_BRAND_NAME_LENGTH = 24

DROP_TARGETS = ("shelf", "chat")

DEFAULT_GENERAL: Dict[str, Any] = {
    "start_on_startup": False,
    "show_tray_icon": True,
    # Target for the universal input bar's shorthand conversions (`$1`).
    "default_currency": "USD",
    # Where files dropped on the pill go: the Shelf tray or Quick Chat.
    "drop_target": "shelf",
    # Skip launching the Python AI daemon at startup to save ~500 MB RAM when idle.
    "lazy_backend": False,
}

DEFAULT_CLOCK: Dict[str, Any] = {
    "weather_mode": "auto",
    "weather_city": "",
    "weather_latitude": None,
    "weather_longitude": None,
    "weather_unit": "celsius",
    "weather_label": "",
}

DEFAULT_WALLPAPER: Dict[str, Any] = {
    "folder": "",
}

DEFAULT_SPOTIFY: Dict[str, Any] = {
    "client_id": "",
}

DEFAULT_TOOLS: Dict[str, Any] = {
    "enabled_groups": list(DEFAULT_ENABLED_TOOL_GROUPS),
    "disabled_tools": [],
}

DEFAULT_FILESYSTEM: Dict[str, Any] = {
    # User-added roots. Desktop, Downloads, and Documents are always included.
    "allowed_roots": [],
}

DEFAULT_APPEARANCE: Dict[str, Any] = {
    "dashboard_tabs": list(DEFAULT_DASHBOARD_TABS),
    "dashboard_tab_labels": "icon_and_label",
    "theme_mode": "system",
    "glow_style": "soft",
    "glow_color": "source",
    "pill_opacity": 0.88,
    "island_opacity": 0.92,
    "pill_grain": 5,
    "island_grain": 5,
    "pill_pop": 60,
    "island_pop": 60,
    "widget_opacity": 0.9,
    "widget_grain": 5,
    "widget_pop": 60,
    "widget_radius": 16,
    "widget_clock_seconds": True,
    "widget_clock_daydate": True,
    "widget_theme": "default",
    "widget_text_color": "",
    "button_primary": "#E792A8",
    "button_secondary": "#F4BCCB",
    "button_gradient": True,
    "close_on_outside_click": False,
    "auto_hide_pill": False,
    "pill_show_clock": True,
    "pill_show_media": True,
    "pill_show_cpu": False,
    "pill_show_gpu": False,
    "pill_show_temp": False,
    "pill_show_ram": False,
    "time_format": "12h",
    "drop_anim_speed": 1.0,
    "bar_style": "notch",
    "bar_placement": "attached",
    "full_bar_show_active_window": True,
    "full_bar_active_window_mode": "icon_and_name",
    "full_bar_stack_taskbar": True,
    "full_bar_height": 38,
}

_THEME_MODES = ("system", "light", "dark")
_GLOW_STYLES = ("off", "soft", "glass", "neon", "pulse")
_GLOW_COLORS = ("source", "theme")
_TIME_FORMATS = ("12h", "24h")
_TAB_LABEL_MODES = ("icon_and_label", "icon_only")
_WIDGET_THEMES = ("default", "cozy", "newsprint", "aura", "blueprint")
_BAR_STYLES = ("notch", "full_bar")
_BAR_PLACEMENTS = ("attached", "floating")
_ACTIVE_WINDOW_MODES = ("icon_and_name", "icon_only")
FULL_BAR_MIN_HEIGHT = 30
FULL_BAR_MAX_HEIGHT = 52

DEFAULT_TASKBAR_APPS: Dict[str, Any] = {
    "mode": "mirror",
    "pinned": [],
}

DEFAULT_CLOUD_PROVIDERS: Dict[str, Dict[str, str]] = {
    "gemini": {"api_key": "", "model": "gemini-2.5-flash"},
    "groq": {"api_key": "", "model": "llama-3.3-70b-versatile"},
    "openai": {"api_key": "", "model": "gpt-4o-mini"},
    "mistral": {"api_key": "", "model": "mistral-small-latest"},
    "openrouter": {"api_key": "", "model": "openai/gpt-4o-mini"},
}

DEFAULT_MAX_TOOL_ROUNDS = 3
MIN_MAX_TOOL_ROUNDS = 1
MAX_MAX_TOOL_ROUNDS = 10

# Memory depth is user-tunable per backend category. Local GGUF and Ollama share
# one pair; cloud APIs have their own, deeper pair.
DEFAULT_MEMORY_LOCAL_RECENT_TURNS = 2
DEFAULT_MEMORY_LOCAL_SEMANTIC_MATCHES = 3
DEFAULT_MEMORY_CLOUD_RECENT_TURNS = 8
DEFAULT_MEMORY_CLOUD_SEMANTIC_MATCHES = 8
MIN_MEMORY_RECENT_TURNS = 1
MAX_MEMORY_RECENT_TURNS = 12
MIN_MEMORY_SEMANTIC_MATCHES = 0
MAX_MEMORY_SEMANTIC_MATCHES = 12

# Idle auto-unload: minutes without use before reclaimed memory is freed.
# 0 disables automatic unloading so the model stays resident.
DEFAULT_LLM_IDLE_UNLOAD_MINUTES = 15
DEFAULT_EMBEDDING_IDLE_UNLOAD_MINUTES = 10
MAX_IDLE_UNLOAD_MINUTES = 24 * 60

DEFAULT_VOICE_STT_PROVIDER = "local"
DEFAULT_VOICE_TTS_PROVIDER = "local"
VALID_VOICE_PROVIDERS = frozenset({"local", *VOICE_PROVIDER_IDS})

_HEX_RE = re.compile(r"^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")


def default_appearance() -> Dict[str, Any]:
    """Returns a fresh appearance section with a copied tab list."""
    return {**DEFAULT_APPEARANCE, "dashboard_tabs": list(DEFAULT_DASHBOARD_TABS)}


def default_general() -> Dict[str, Any]:
    """Returns a fresh desktop-integration section."""
    return dict(DEFAULT_GENERAL)


def default_taskbar_apps() -> Dict[str, Any]:
    """Returns a fresh taskbar-apps section."""
    return {"mode": "mirror", "pinned": []}


def default_clock() -> Dict[str, Any]:
    """Returns a fresh clock/weather section."""
    return dict(DEFAULT_CLOCK)


def default_wallpaper() -> Dict[str, Any]:
    """Returns a fresh wallpaper section."""
    return dict(DEFAULT_WALLPAPER)


def default_spotify() -> Dict[str, Any]:
    """Returns a fresh Spotify integration section."""
    return dict(DEFAULT_SPOTIFY)


def default_tools() -> Dict[str, Any]:
    """Returns a fresh tool-loadout section with every group enabled."""
    return {
        "enabled_groups": list(DEFAULT_ENABLED_TOOL_GROUPS),
        "disabled_tools": [],
    }


def default_filesystem() -> Dict[str, Any]:
    """Returns a fresh file-system section with no extra roots."""
    return {"allowed_roots": []}


def normalize_brand_name(value: Any) -> str:
    """Keeps the header label to one readable line and backfills the fallback."""
    text = " ".join(str(value or "").split())
    return text[:MAX_BRAND_NAME_LENGTH] or DEFAULT_BRAND_NAME


def _migrate_tab_id(tab_id: str) -> str:
    """Maps the retired Today id onto the combined Clock & Tasks tab."""
    return "clock" if tab_id == "today" else tab_id


def normalize_dashboard_tabs(value: Any) -> List[str]:
    """Keeps known, unique tab ids in order. Migrates legacy `today`."""
    if not isinstance(value, list):
        return list(DEFAULT_DASHBOARD_TABS)

    seen = set()
    tabs: List[str] = []
    for raw in value:
        if not isinstance(raw, str):
            continue
        tab_id = _migrate_tab_id(raw.strip())
        if tab_id not in VALID_DASHBOARD_TABS or tab_id in seen:
            continue
        seen.add(tab_id)
        tabs.append(tab_id)
    tabs = tabs or list(DEFAULT_DASHBOARD_TABS)
    if tuple(tabs) in LEGACY_DASHBOARD_LAYOUTS:
        return list(DEFAULT_DASHBOARD_TABS)
    return tabs


def normalize_hex(value: Any, fallback: str) -> str:
    """Accepts #RGB / #RRGGBB and returns a lowercase #RRGGBB value."""
    if not isinstance(value, str):
        return fallback.lower()
    raw = value.strip()
    if not _HEX_RE.match(raw):
        return fallback.lower()
    if len(raw) == 4:
        raw = "#" + "".join(char * 2 for char in raw[1:])
    return raw.lower()


def _clamp_opacity(value: Any, fallback: float, minimum: float = 0.3) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return fallback
    return round(max(minimum, min(1.0, number)), 2)


def _clamp_percent(value: Any, fallback: int) -> int:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return fallback
    return int(round(max(0.0, min(100.0, number))))


def _clamp_pixels(value: Any, fallback: int, limit: int) -> int:
    """Clamps a pixel length, used for the widget corner radius."""
    try:
        number = float(value)
    except (TypeError, ValueError):
        return fallback
    return int(round(max(0.0, min(float(limit), number))))


def _as_bool(value: Any, fallback: bool) -> bool:
    return value if isinstance(value, bool) else fallback


def _clamp_int(value: Any, fallback: int, low: int, high: int) -> int:
    """Rounds and clamps an integer setting to the range the UI offers."""
    try:
        number = float(value)
    except (TypeError, ValueError):
        return fallback
    return int(round(max(float(low), min(float(high), number))))


def _clamp_drop_speed(value: Any, fallback: float) -> float:
    """Drop animation playback rate, 0.5x to 2.0x in tenths."""
    try:
        number = float(value)
    except (TypeError, ValueError):
        return fallback
    return round(max(0.5, min(2.0, number)), 1)


def _currency_code(value: Any, fallback: str) -> str:
    """Keeps a three-letter ISO code; the provider table uses upper case."""
    if not isinstance(value, str):
        return fallback
    raw = value.strip().upper()
    return raw if len(raw) == 3 and raw.isalpha() else fallback


def _optional_hex(value: Any) -> str:
    """Accepts a #RGB/#RRGGBB colour, or an empty value for "follow theme"."""
    if not isinstance(value, str):
        return ""
    raw = value.strip()
    if not raw:
        return ""
    return normalize_hex(raw, "")


def normalize_max_tool_rounds(value: Any) -> int:
    """Clamps the model→tool loop budget to a safe, user-visible range."""
    try:
        rounds = int(value)
    except (TypeError, ValueError):
        return DEFAULT_MAX_TOOL_ROUNDS
    return max(MIN_MAX_TOOL_ROUNDS, min(MAX_MAX_TOOL_ROUNDS, rounds))


def normalize_memory_count(
    value: Any, fallback: int, minimum: int, maximum: int
) -> int:
    """Clamps a memory-depth count to the range the Settings UI offers."""
    try:
        count = int(value)
    except (TypeError, ValueError):
        return fallback
    return max(minimum, min(maximum, count))


def normalize_idle_minutes(value: Any, fallback: int) -> int:
    """Clamps an idle-unload timeout. Zero means "never unload automatically"."""
    try:
        minutes = int(value)
    except (TypeError, ValueError):
        return fallback
    if minutes <= 0:
        return 0
    return min(minutes, MAX_IDLE_UNLOAD_MINUTES)


def normalize_appearance(value: Any) -> Dict[str, Any]:
    """Backfills, clamps, and sanitizes the appearance section."""
    raw = value if isinstance(value, dict) else {}
    theme_mode = str(raw.get("theme_mode") or "").strip().lower()
    glow_style = str(raw.get("glow_style") or "").strip().lower()
    glow_color = str(raw.get("glow_color") or "").strip().lower()
    time_format = str(raw.get("time_format") or "").strip().lower()
    widget_theme = str(raw.get("widget_theme") or "").strip().lower()
    tab_labels = str(raw.get("dashboard_tab_labels") or "").strip().lower()
    bar_style = str(raw.get("bar_style") or "").strip().lower()
    bar_placement = str(raw.get("bar_placement") or "").strip().lower()
    active_window_mode = str(raw.get("full_bar_active_window_mode") or "").strip().lower()
    return {
        "dashboard_tabs": normalize_dashboard_tabs(raw.get("dashboard_tabs")),
        "dashboard_tab_labels": (
            tab_labels
            if tab_labels in _TAB_LABEL_MODES
            else DEFAULT_APPEARANCE["dashboard_tab_labels"]
        ),
        "theme_mode": (
            theme_mode if theme_mode in _THEME_MODES else DEFAULT_APPEARANCE["theme_mode"]
        ),
        "glow_style": (
            glow_style if glow_style in _GLOW_STYLES else DEFAULT_APPEARANCE["glow_style"]
        ),
        "glow_color": (
            glow_color if glow_color in _GLOW_COLORS else DEFAULT_APPEARANCE["glow_color"]
        ),
        "pill_opacity": _clamp_opacity(
            raw.get("pill_opacity"),
            DEFAULT_APPEARANCE["pill_opacity"],
            minimum=0.0,
        ),
        "island_opacity": _clamp_opacity(
            raw.get("island_opacity"),
            DEFAULT_APPEARANCE["island_opacity"],
            minimum=0.0,
        ),
        "pill_grain": _clamp_percent(
            raw.get("pill_grain"), DEFAULT_APPEARANCE["pill_grain"]
        ),
        "island_grain": _clamp_percent(
            raw.get("island_grain"), DEFAULT_APPEARANCE["island_grain"]
        ),
        "pill_pop": _clamp_percent(
            raw.get("pill_pop"), DEFAULT_APPEARANCE["pill_pop"]
        ),
        "island_pop": _clamp_percent(
            raw.get("island_pop"), DEFAULT_APPEARANCE["island_pop"]
        ),
        "widget_opacity": _clamp_opacity(
            raw.get("widget_opacity"),
            DEFAULT_APPEARANCE["widget_opacity"],
            minimum=0.0,
        ),
        "widget_grain": _clamp_percent(
            raw.get("widget_grain"), DEFAULT_APPEARANCE["widget_grain"]
        ),
        "widget_pop": _clamp_percent(
            raw.get("widget_pop"), DEFAULT_APPEARANCE["widget_pop"]
        ),
        "widget_radius": _clamp_pixels(
            raw.get("widget_radius"), DEFAULT_APPEARANCE["widget_radius"], 32
        ),
        "widget_clock_seconds": _as_bool(
            raw.get("widget_clock_seconds"),
            DEFAULT_APPEARANCE["widget_clock_seconds"],
        ),
        "widget_clock_daydate": _as_bool(
            raw.get("widget_clock_daydate"),
            DEFAULT_APPEARANCE["widget_clock_daydate"],
        ),
        "widget_theme": (
            widget_theme if widget_theme in _WIDGET_THEMES else "default"
        ),
        "widget_text_color": _optional_hex(raw.get("widget_text_color")),
        "button_primary": normalize_hex(
            raw.get("button_primary"), DEFAULT_APPEARANCE["button_primary"]
        ),
        "button_secondary": normalize_hex(
            raw.get("button_secondary"), DEFAULT_APPEARANCE["button_secondary"]
        ),
        "button_gradient": _as_bool(
            raw.get("button_gradient"), DEFAULT_APPEARANCE["button_gradient"]
        ),
        "close_on_outside_click": _as_bool(
            raw.get("close_on_outside_click"),
            DEFAULT_APPEARANCE["close_on_outside_click"],
        ),
        "auto_hide_pill": _as_bool(
            raw.get("auto_hide_pill"),
            DEFAULT_APPEARANCE["auto_hide_pill"],
        ),
        "pill_show_clock": _as_bool(
            raw.get("pill_show_clock"),
            DEFAULT_APPEARANCE["pill_show_clock"],
        ),
        "pill_show_media": _as_bool(
            raw.get("pill_show_media"),
            DEFAULT_APPEARANCE["pill_show_media"],
        ),
        "pill_show_cpu": _as_bool(
            raw.get("pill_show_cpu"),
            DEFAULT_APPEARANCE["pill_show_cpu"],
        ),
        "pill_show_gpu": _as_bool(
            raw.get("pill_show_gpu"),
            DEFAULT_APPEARANCE["pill_show_gpu"],
        ),
        "pill_show_temp": _as_bool(
            raw.get("pill_show_temp"),
            DEFAULT_APPEARANCE["pill_show_temp"],
        ),
        "pill_show_ram": _as_bool(
            raw.get("pill_show_ram"),
            DEFAULT_APPEARANCE["pill_show_ram"],
        ),
        "time_format": (
            time_format if time_format in _TIME_FORMATS else DEFAULT_APPEARANCE["time_format"]
        ),
        "drop_anim_speed": _clamp_drop_speed(
            raw.get("drop_anim_speed"), DEFAULT_APPEARANCE["drop_anim_speed"]
        ),
        "bar_style": (
            bar_style if bar_style in _BAR_STYLES else DEFAULT_APPEARANCE["bar_style"]
        ),
        "bar_placement": (
            bar_placement
            if bar_placement in _BAR_PLACEMENTS
            else DEFAULT_APPEARANCE["bar_placement"]
        ),
        "full_bar_show_active_window": _as_bool(
            raw.get("full_bar_show_active_window"),
            DEFAULT_APPEARANCE["full_bar_show_active_window"],
        ),
        "full_bar_active_window_mode": (
            active_window_mode
            if active_window_mode in _ACTIVE_WINDOW_MODES
            else DEFAULT_APPEARANCE["full_bar_active_window_mode"]
        ),
        "full_bar_stack_taskbar": _as_bool(
            raw.get("full_bar_stack_taskbar"),
            DEFAULT_APPEARANCE["full_bar_stack_taskbar"],
        ),
        "full_bar_height": _clamp_int(
            raw.get("full_bar_height"),
            DEFAULT_APPEARANCE["full_bar_height"],
            FULL_BAR_MIN_HEIGHT,
            FULL_BAR_MAX_HEIGHT,
        ),
    }


def _normalize_pinned_apps(value: Any) -> List[Dict[str, str]]:
    if not isinstance(value, list):
        return []
    apps: List[Dict[str, str]] = []
    for item in value:
        if not isinstance(item, dict):
            continue
        path = str(item.get("path") or "").strip()
        name = str(item.get("name") or "").strip()
        if not path and not name:
            continue
        app_id = str(item.get("id") or "").strip() or name or path
        apps.append({"id": app_id, "name": name or path, "path": path})
    return apps


def normalize_taskbar_apps(value: Any) -> Dict[str, Any]:
    """Sanitizes mirror/custom mode and pinned-app entries."""
    raw = value if isinstance(value, dict) else {}
    mode = raw.get("mode")
    if mode not in {"mirror", "custom"}:
        mode = "mirror"
    return {"mode": mode, "pinned": _normalize_pinned_apps(raw.get("pinned"))}


def _optional_float(value: Any, low: float, high: float) -> Any:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if not low <= number <= high:
        return None
    return round(number, 6)


def _optional_text(value: Any, limit: int = 120) -> str:
    return str(value or "").strip()[:limit]


def normalize_spotify(value: Any) -> Dict[str, Any]:
    """Sanitizes the Spotify client-id section; tokens live elsewhere."""
    raw = value if isinstance(value, dict) else {}
    return {"client_id": _optional_text(raw.get("client_id"), 200)}


def normalize_voice(value: Any) -> Dict[str, Any]:
    """Sanitizes the voice section and fills provider-specific defaults.

    Local GGUF/Ollama-style voice paths stay untouched when the local provider
    is active. Cloud providers use their own model and voice IDs; those never
    overwrite the chat model stored in ``ai_provider``.
    """
    raw = value if isinstance(value, dict) else {}
    stt_provider = _optional_text(raw.get("stt_provider"), 40).lower()
    if stt_provider not in VALID_VOICE_PROVIDERS:
        stt_provider = DEFAULT_VOICE_STT_PROVIDER
    tts_provider = _optional_text(raw.get("tts_provider"), 40).lower()
    if tts_provider not in VALID_VOICE_PROVIDERS:
        tts_provider = DEFAULT_VOICE_TTS_PROVIDER

    stt_model = _optional_text(raw.get("stt_model"), 200)
    if stt_provider != "local" and not stt_model:
        stt_model = default_stt_model(stt_provider)

    tts_model = _optional_text(raw.get("tts_model"), 200)
    if tts_provider != "local" and not tts_model:
        tts_model = default_tts_model(tts_provider)

    tts_voice = _optional_text(raw.get("tts_voice_id"), 160)
    if tts_provider == "local":
        # A local voice id is model-specific and discovered at runtime, so it is
        # kept verbatim. An empty field means "use the model's default voice".
        pass
    elif tts_voice == default_tts_voice(tts_provider):
        # The engine already falls back to the provider default, so storing it
        # would only make the Settings field look prefilled.
        tts_voice = ""

    presets_raw = raw.get("tts_voice_presets")
    tts_voice_presets: Dict[str, List[str]] = {}
    if isinstance(presets_raw, dict):
        for provider, entries in presets_raw.items():
            provider_id = _optional_text(provider, 40).lower()
            if provider_id not in VOICE_PROVIDER_IDS:
                continue
            if not isinstance(entries, (list, tuple)):
                continue
            cleaned: List[str] = []
            for entry in entries:
                voice_id = _optional_text(entry, 160)
                if voice_id and voice_id not in cleaned:
                    cleaned.append(voice_id)
            if cleaned:
                tts_voice_presets[provider_id] = cleaned[:40]

    try:
        tts_speed = float(raw.get("tts_speed", 1.0))
    except (TypeError, ValueError):
        tts_speed = 1.0
    tts_speed = max(0.5, min(2.0, tts_speed))

    mic_device = raw.get("mic_device_index")
    try:
        mic_device_index = int(mic_device) if mic_device not in (None, "") else None
    except (TypeError, ValueError):
        mic_device_index = None

    return {
        "stt_engine": _optional_text(raw.get("stt_engine"), 80) or "local_phonon2",
        "stt_provider": stt_provider,
        "stt_model": stt_model,
        "stt_model_dir": _optional_text(raw.get("stt_model_dir"), 1000),
        "tts_engine": _optional_text(raw.get("tts_engine"), 80) or "local",
        "tts_provider": tts_provider,
        "tts_model": tts_model,
        "tts_model_path": _optional_text(raw.get("tts_model_path"), 1000),
        "tts_voice_id": tts_voice,
        "tts_voice_presets": tts_voice_presets,
        "tts_speed": tts_speed,
        "mic_device_index": mic_device_index,
    }


def normalize_tools(value: Any) -> Dict[str, Any]:
    """Sanitizes the tool-loadout section.

    Missing groups mean all groups on, so older configs keep every tool. An
    explicit empty list stays empty; individual tool exceptions are stored as
    a denylist so newly registered tools remain enabled by default. A config
    written before the System or Clipboard group existed, and which had every
    then-known group on, is upgraded once. ``groups_version`` guards that
    upgrade so a later opt-out is not undone.
    """
    raw = value if isinstance(value, dict) else {}
    enabled = normalize_enabled_tool_groups(raw.get("enabled_groups"))
    version = raw.get("groups_version")
    if version != TOOL_GROUPS_VERSION:
        try:
            previous_version = int(version) if version is not None else 1
        except (TypeError, ValueError):
            previous_version = 1
        expected = PREVIOUS_ALL_ON_BY_VERSION.get(previous_version)
        if expected is not None and frozenset(enabled) == frozenset(expected):
            enabled = list(DEFAULT_ENABLED_TOOL_GROUPS)
        version = TOOL_GROUPS_VERSION
    return {
        "enabled_groups": enabled,
        "disabled_tools": normalize_disabled_tools(raw.get("disabled_tools")),
        "groups_version": version,
    }


def normalize_filesystem(value: Any) -> Dict[str, Any]:
    """Sanitizes the file-system roots added in Settings -> Tools."""
    raw = value if isinstance(value, dict) else {}
    return {"allowed_roots": normalize_allowed_roots(raw.get("allowed_roots"))}


def normalize_clock(value: Any) -> Dict[str, Any]:
    """Sanitizes the weather/timer configuration section."""
    raw = value if isinstance(value, dict) else {}
    mode = raw.get("weather_mode")
    if mode not in {"auto", "manual"}:
        mode = DEFAULT_CLOCK["weather_mode"]
    unit = raw.get("weather_unit")
    if unit not in {"celsius", "fahrenheit"}:
        unit = DEFAULT_CLOCK["weather_unit"]
    return {
        "weather_mode": mode,
        "weather_city": _optional_text(raw.get("weather_city")),
        "weather_latitude": _optional_float(raw.get("weather_latitude"), -90, 90),
        "weather_longitude": _optional_float(
            raw.get("weather_longitude"), -180, 180
        ),
        "weather_unit": unit,
        "weather_label": _optional_text(raw.get("weather_label")),
    }


def normalize_wallpaper(value: Any) -> Dict[str, Any]:
    """Sanitizes the wallpaper folder. An empty value means no custom folder."""
    raw = value if isinstance(value, dict) else {}
    return {"folder": _optional_text(raw.get("folder"), 260)}


def normalize_general(value: Any) -> Dict[str, Any]:
    """Sanitizes desktop integration preferences."""
    raw = value if isinstance(value, dict) else {}
    return {
        "start_on_startup": _as_bool(
            raw.get("start_on_startup"), DEFAULT_GENERAL["start_on_startup"]
        ),
        "show_tray_icon": _as_bool(
            raw.get("show_tray_icon"), DEFAULT_GENERAL["show_tray_icon"]
        ),
        "default_currency": _currency_code(
            raw.get("default_currency"), DEFAULT_GENERAL["default_currency"]
        ),
        "drop_target": (
            raw.get("drop_target")
            if raw.get("drop_target") in DROP_TARGETS
            else DEFAULT_GENERAL["drop_target"]
        ),
        "lazy_backend": _as_bool(
            raw.get("lazy_backend"), DEFAULT_GENERAL["lazy_backend"]
        ),
    }


def normalize_ai_provider(value: Any) -> Dict[str, Any]:
    """
    Sanitizes the cloud credential store and migrates the original single key.

    `cloud_providers` keeps one key and model per provider. The legacy
    `api_key` / `cloud_model` fields are mirrored from the selected provider so
    older readers (and QuickChat) keep working unchanged.
    """
    raw = dict(value) if isinstance(value, dict) else {}
    incoming = raw.get("cloud_providers")
    incoming = incoming if isinstance(incoming, dict) else {}

    selected = _optional_text(raw.get("cloud_provider"), 40).lower()
    if selected not in DEFAULT_CLOUD_PROVIDERS:
        selected = "gemini"

    providers = {name: dict(entry) for name, entry in DEFAULT_CLOUD_PROVIDERS.items()}
    for name, entry in incoming.items():
        if name not in providers or not isinstance(entry, dict):
            continue
        providers[name]["api_key"] = _optional_text(entry.get("api_key"), 400)
        providers[name]["model"] = _optional_text(entry.get("model"), 200)

    if not incoming:
        # One-time migration from the pre-0.2 single-key config: keep the
        # selected provider's credentials and drop nothing else.
        legacy_key = _optional_text(raw.get("api_key"), 400)
        legacy_model = _optional_text(raw.get("cloud_model"), 200)
        if legacy_key:
            providers[selected]["api_key"] = legacy_key
        if legacy_model:
            providers[selected]["model"] = legacy_model

    raw["cloud_provider"] = selected
    raw["cloud_providers"] = providers
    raw["api_key"] = providers[selected]["api_key"]
    raw["cloud_model"] = providers[selected]["model"]
    raw["tavily_api_key"] = _optional_text(raw.get("tavily_api_key"), 400)
    engine_backend = _optional_text(raw.get("engine_backend"), 20).lower()
    # No "cpu": the LLM never runs on the host CPU (see local_engine).
    if engine_backend not in ("vulkan", "cuda"):
        engine_backend = "vulkan"
    raw["engine_backend"] = engine_backend
    # Empty means "newest installed version" rather than a hard pin. Keep it a
    # single safe path segment because it becomes a directory name.
    engine_version = _optional_text(raw.get("engine_version"), 40)
    if engine_version and not re.fullmatch(
        r"[0-9A-Za-z][0-9A-Za-z._+-]*", engine_version
    ):
        engine_version = ""
    raw["engine_version"] = engine_version
    raw["max_tool_rounds"] = normalize_max_tool_rounds(raw.get("max_tool_rounds"))
    raw["memory_local_recent_turns"] = normalize_memory_count(
        raw.get("memory_local_recent_turns"),
        DEFAULT_MEMORY_LOCAL_RECENT_TURNS,
        MIN_MEMORY_RECENT_TURNS,
        MAX_MEMORY_RECENT_TURNS,
    )
    raw["memory_local_semantic_matches"] = normalize_memory_count(
        raw.get("memory_local_semantic_matches"),
        DEFAULT_MEMORY_LOCAL_SEMANTIC_MATCHES,
        MIN_MEMORY_SEMANTIC_MATCHES,
        MAX_MEMORY_SEMANTIC_MATCHES,
    )
    raw["memory_cloud_recent_turns"] = normalize_memory_count(
        raw.get("memory_cloud_recent_turns"),
        DEFAULT_MEMORY_CLOUD_RECENT_TURNS,
        MIN_MEMORY_RECENT_TURNS,
        MAX_MEMORY_RECENT_TURNS,
    )
    raw["memory_cloud_semantic_matches"] = normalize_memory_count(
        raw.get("memory_cloud_semantic_matches"),
        DEFAULT_MEMORY_CLOUD_SEMANTIC_MATCHES,
        MIN_MEMORY_SEMANTIC_MATCHES,
        MAX_MEMORY_SEMANTIC_MATCHES,
    )
    raw["llm_idle_unload_minutes"] = normalize_idle_minutes(
        raw.get("llm_idle_unload_minutes"), DEFAULT_LLM_IDLE_UNLOAD_MINUTES
    )
    raw["embedding_idle_unload_minutes"] = normalize_idle_minutes(
        raw.get("embedding_idle_unload_minutes"),
        DEFAULT_EMBEDDING_IDLE_UNLOAD_MINUTES,
    )
    return raw


def normalize_config(config: Any) -> Dict[str, Any]:
    """Returns the config with valid brand/appearance/clock/taskbar sections."""
    normalized = dict(config) if isinstance(config, dict) else {}
    normalized["brand_name"] = normalize_brand_name(normalized.get("brand_name"))
    normalized["general"] = normalize_general(normalized.get("general"))
    normalized["ai_provider"] = normalize_ai_provider(normalized.get("ai_provider"))
    normalized["voice"] = normalize_voice(normalized.get("voice"))
    normalized["appearance"] = normalize_appearance(normalized.get("appearance"))
    normalized["clock"] = normalize_clock(normalized.get("clock"))
    normalized["taskbar_apps"] = normalize_taskbar_apps(normalized.get("taskbar_apps"))
    normalized["wallpaper"] = normalize_wallpaper(normalized.get("wallpaper"))
    normalized["spotify"] = normalize_spotify(normalized.get("spotify"))
    normalized["tools"] = normalize_tools(normalized.get("tools"))
    normalized["filesystem"] = normalize_filesystem(normalized.get("filesystem"))
    return normalized
