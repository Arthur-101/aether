"""Tests for the notch/appearance config normalization."""

from backend.config_schema import (
    DEFAULT_BRAND_NAME,
    DEFAULT_DASHBOARD_TABS,
    MAX_BRAND_NAME_LENGTH,
    normalize_appearance,
    normalize_brand_name,
    normalize_clock,
    normalize_config,
    normalize_dashboard_tabs,
    normalize_taskbar_apps,
)


def test_dashboard_tabs_keep_order_and_drop_unknowns():
    tabs = normalize_dashboard_tabs(["stats", "chat", "stats", "unknown", "controls"])
    assert tabs == ["stats", "chat", "controls"]


def test_legacy_today_tab_migrates_without_duplicating():
    tabs = normalize_dashboard_tabs(["controls", "today", "chat", "clock", "stats"])
    assert tabs == ["controls", "clock", "chat", "stats"]
    assert "today" not in DEFAULT_DASHBOARD_TABS
    assert "clock" in DEFAULT_DASHBOARD_TABS


def test_dashboard_tabs_never_empty():
    assert normalize_dashboard_tabs([]) == DEFAULT_DASHBOARD_TABS
    assert normalize_dashboard_tabs(["nope"]) == DEFAULT_DASHBOARD_TABS


def test_legacy_default_layout_gains_the_calculator_tab():
    """An untouched pre-Calculator config adopts the new default layout."""
    legacy = ["controls", "chat", "clock", "stats", "notes", "wallpaper", "power"]
    assert normalize_dashboard_tabs(legacy) == DEFAULT_DASHBOARD_TABS
    assert "calc" in DEFAULT_DASHBOARD_TABS
    assert DEFAULT_DASHBOARD_TABS.index("calc") == DEFAULT_DASHBOARD_TABS.index("chat") + 1


def test_default_layout_gains_the_shelf_tab():
    """An untouched pre-Shelf config adopts the new default layout."""
    current = [
        "controls",
        "chat",
        "calc",
        "clock",
        "stats",
        "notes",
        "wallpaper",
        "power",
    ]
    assert normalize_dashboard_tabs(current) == DEFAULT_DASHBOARD_TABS
    assert "shelf" in DEFAULT_DASHBOARD_TABS


def test_calculator_tab_is_kept_and_a_trimmed_layout_is_respected():
    assert normalize_dashboard_tabs(["controls", "chat", "calc"]) == [
        "controls",
        "chat",
        "calc",
    ]
    # Hiding Calculator must not resurrect it through the legacy migration.
    assert normalize_dashboard_tabs(["controls", "chat", "clock"]) == [
        "controls",
        "chat",
        "clock",
    ]


def test_appearance_is_clamped_and_sanitized():
    appearance = normalize_appearance(
        {
            "pill_opacity": 0.05,
            "island_opacity": 2,
            "button_primary": "#ABC",
            "button_secondary": "not-a-color",
            "button_gradient": "yes",
            "close_on_outside_click": True,
            "auto_hide_pill": True,
        }
    )
    assert appearance["pill_opacity"] == 0.05
    assert appearance["island_opacity"] == 1.0
    assert appearance["button_primary"] == "#aabbcc"
    assert appearance["button_secondary"] == "#f4bccb"
    assert appearance["button_gradient"] is True
    assert appearance["close_on_outside_click"] is True
    assert appearance["auto_hide_pill"] is True


def test_appearance_grain_and_pop_are_clamped_and_backfilled():
    appearance = normalize_appearance(
        {
            "pill_grain": -12,
            "island_grain": 999,
            "pill_pop": "12.6",
            "island_pop": "bad",
        }
    )
    assert appearance["pill_grain"] == 0
    assert appearance["island_grain"] == 100
    assert appearance["pill_pop"] == 13
    assert appearance["island_pop"] == 60

    defaults = normalize_appearance({})
    assert defaults["pill_grain"] == 5
    assert defaults["island_grain"] == 5
    assert defaults["pill_pop"] == 60
    assert defaults["island_pop"] == 60


def test_surface_opacity_can_reach_zero():
    assert normalize_appearance({})["widget_opacity"] == 0.9
    assert normalize_appearance({"widget_opacity": 0})["widget_opacity"] == 0.0
    assert normalize_appearance({"widget_opacity": -1})["widget_opacity"] == 0.0
    assert normalize_appearance({"widget_opacity": 2})["widget_opacity"] == 1.0
    # The pill and island can also be taken fully transparent.
    assert normalize_appearance({"pill_opacity": 0})["pill_opacity"] == 0.0
    assert normalize_appearance({"island_opacity": 0})["island_opacity"] == 0.0
    assert normalize_appearance({"pill_opacity": 0.05})["pill_opacity"] == 0.05
    assert normalize_appearance({"island_opacity": 0.05})["island_opacity"] == 0.05


def test_widget_clock_switches_default_on_and_require_booleans():
    defaults = normalize_appearance({})
    assert defaults["widget_clock_seconds"] is True
    assert defaults["widget_clock_daydate"] is True
    assert (
        normalize_appearance(
            {"widget_clock_seconds": False, "widget_clock_daydate": False}
        )["widget_clock_seconds"]
        is False
    )
    assert (
        normalize_appearance({"widget_clock_seconds": "no"})[
            "widget_clock_seconds"
        ]
        is True
    )


def test_widget_theme_defaults_and_accepts_built_ins():
    assert normalize_appearance({})["widget_theme"] == "default"
    assert normalize_appearance({"widget_theme": "default"})["widget_theme"] == "default"
    assert normalize_appearance({"widget_theme": "cozy"})["widget_theme"] == "cozy"
    assert normalize_appearance({"widget_theme": " COZY "})["widget_theme"] == "cozy"
    assert normalize_appearance({"widget_theme": "newsprint"})["widget_theme"] == "newsprint"
    assert normalize_appearance({"widget_theme": " AURA "})["widget_theme"] == "aura"
    assert (
        normalize_appearance({"widget_theme": "blueprint"})["widget_theme"]
        == "blueprint"
    )
    assert (
        normalize_appearance({"widget_theme": " BLUEPRINT "})["widget_theme"]
        == "blueprint"
    )
    assert normalize_appearance({"widget_theme": "neon"})["widget_theme"] == "default"
    assert normalize_appearance({"widget_theme": None})["widget_theme"] == "default"


def test_widget_text_color_accepts_hex_or_auto():
    assert normalize_appearance({})["widget_text_color"] == ""
    assert normalize_appearance({"widget_text_color": ""})["widget_text_color"] == ""
    assert (
        normalize_appearance({"widget_text_color": "#FFF"})["widget_text_color"]
        == "#ffffff"
    )
    assert (
        normalize_appearance({"widget_text_color": "#123456"})["widget_text_color"]
        == "#123456"
    )
    assert (
        normalize_appearance({"widget_text_color": "nope"})["widget_text_color"]
        == ""
    )


def test_appearance_no_longer_carries_blur_fields():
    appearance = normalize_appearance({"pill_blur": 30, "island_blur": 30})
    assert "pill_blur" not in appearance
    assert "island_blur" not in appearance


def test_theme_mode_defaults_to_system_and_rejects_nonsense():
    """The overlay follows the Windows theme unless the user overrides it."""
    assert normalize_appearance({})["theme_mode"] == "system"
    assert normalize_appearance({"theme_mode": "light"})["theme_mode"] == "light"
    assert normalize_appearance({"theme_mode": "dark"})["theme_mode"] == "dark"
    assert normalize_appearance({"theme_mode": "neon"})["theme_mode"] == "system"
    assert normalize_appearance({"theme_mode": None})["theme_mode"] == "system"


def test_time_format_defaults_to_12h_and_accepts_24h():
    assert normalize_appearance({})["time_format"] == "12h"
    assert normalize_appearance({"time_format": "12h"})["time_format"] == "12h"
    assert normalize_appearance({"time_format": "24h"})["time_format"] == "24h"
    assert normalize_appearance({"time_format": "military"})["time_format"] == "12h"
    assert normalize_appearance({"time_format": None})["time_format"] == "12h"


def test_auto_hide_pill_defaults_off_and_requires_a_boolean():
    assert normalize_appearance({})["auto_hide_pill"] is False
    assert normalize_appearance({"auto_hide_pill": True})["auto_hide_pill"] is True
    assert normalize_appearance({"auto_hide_pill": "yes"})["auto_hide_pill"] is False


def test_pill_indicator_switches_default_and_require_booleans():
    defaults = normalize_appearance({})
    assert defaults["pill_show_clock"] is True
    assert defaults["pill_show_media"] is True
    assert defaults["pill_show_cpu"] is False
    assert defaults["pill_show_gpu"] is False
    assert defaults["pill_show_ram"] is False
    enabled = normalize_appearance(
        {
            "pill_show_clock": False,
            "pill_show_media": False,
            "pill_show_cpu": True,
            "pill_show_gpu": True,
            "pill_show_ram": True,
        }
    )
    assert enabled["pill_show_clock"] is False
    assert enabled["pill_show_media"] is False
    assert enabled["pill_show_cpu"] is True
    assert enabled["pill_show_gpu"] is True
    assert enabled["pill_show_ram"] is True
    # A non-boolean must not switch an indicator on.
    assert normalize_appearance({"pill_show_cpu": "yes"})["pill_show_cpu"] is False


def test_taskbar_mode_and_pins_are_normalized():
    taskbar = normalize_taskbar_apps(
        {
            "mode": "custom",
            "pinned": [
                {"name": "Editor", "path": "C:/Tools/editor.exe"},
                {"name": "", "path": ""},
                "invalid",
            ],
        }
    )
    assert taskbar["mode"] == "custom"
    assert taskbar["pinned"] == [
        {"id": "Editor", "name": "Editor", "path": "C:/Tools/editor.exe"}
    ]

    invalid = normalize_taskbar_apps({"mode": "other", "pinned": None})
    assert invalid == {"mode": "mirror", "pinned": []}


def test_clock_config_is_sanitized_and_backfilled():
    clock = normalize_clock(
        {
            "weather_mode": "manual",
            "weather_city": "  London  ",
            "weather_latitude": 999,
            "weather_longitude": "bad",
            "weather_unit": "kelvin",
        }
    )
    assert clock["weather_mode"] == "manual"
    assert clock["weather_city"] == "London"
    assert clock["weather_latitude"] is None
    assert clock["weather_longitude"] is None
    assert clock["weather_unit"] == "celsius"


def test_brand_name_is_trimmed_limited_and_backfilled():
    assert normalize_brand_name("  Studio   Aether  ") == "Studio Aether"
    assert normalize_brand_name("") == DEFAULT_BRAND_NAME
    assert normalize_brand_name(None) == DEFAULT_BRAND_NAME
    assert len(normalize_brand_name("x" * 80)) == MAX_BRAND_NAME_LENGTH


def test_bar_style_and_placement_default_and_reject_nonsense():
    defaults = normalize_appearance({})
    assert defaults["bar_style"] == "notch"
    assert defaults["bar_placement"] == "attached"
    assert normalize_appearance({"bar_style": " FULL_BAR "})["bar_style"] == "full_bar"
    assert (
        normalize_appearance({"bar_placement": "floating"})["bar_placement"]
        == "floating"
    )
    assert normalize_appearance({"bar_style": "dock"})["bar_style"] == "notch"
    assert normalize_appearance({"bar_placement": None})["bar_placement"] == "attached"


def test_full_bar_active_window_settings_normalize():
    defaults = normalize_appearance({})
    assert defaults["full_bar_show_active_window"] is True
    assert defaults["full_bar_active_window_mode"] == "icon_and_name"
    assert defaults["full_bar_stack_taskbar"] is True

    custom = normalize_appearance(
        {
            "full_bar_show_active_window": False,
            "full_bar_active_window_mode": " ICON_ONLY ",
            "full_bar_stack_taskbar": False,
        }
    )
    assert custom["full_bar_show_active_window"] is False
    assert custom["full_bar_active_window_mode"] == "icon_only"
    assert custom["full_bar_stack_taskbar"] is False

    # Non-booleans and unknown modes fall back to the shipped defaults.
    invalid = normalize_appearance(
        {
            "full_bar_show_active_window": "yes",
            "full_bar_active_window_mode": "badge",
            "full_bar_stack_taskbar": 1,
        }
    )
    assert invalid["full_bar_show_active_window"] is True
    assert invalid["full_bar_active_window_mode"] == "icon_and_name"
    assert invalid["full_bar_stack_taskbar"] is True


def test_full_bar_height_is_clamped_and_rounded():
    assert normalize_appearance({})["full_bar_height"] == 38
    assert normalize_appearance({"full_bar_height": 10})["full_bar_height"] == 30
    assert normalize_appearance({"full_bar_height": 200})["full_bar_height"] == 52
    assert normalize_appearance({"full_bar_height": "44.6"})["full_bar_height"] == 45
    assert normalize_appearance({"full_bar_height": "tall"})["full_bar_height"] == 38
    assert normalize_appearance({"full_bar_height": None})["full_bar_height"] == 38


def test_normalize_config_adds_sections_without_losing_existing_data():
    config = normalize_config({"storage": {"notes_theme": "meadow"}})
    assert config["storage"]["notes_theme"] == "meadow"
    assert config["brand_name"] == DEFAULT_BRAND_NAME
    assert "appearance" in config
    assert config["clock"]["weather_mode"] == "auto"
    assert config["taskbar_apps"]["mode"] == "mirror"
