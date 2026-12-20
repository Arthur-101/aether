"""Tests for the Phase 6 wallpaper library and power actions."""

from pathlib import Path

from backend import wallpaper_service
from backend.config_schema import normalize_config, normalize_wallpaper
from backend.os_hooks import power_controls


def test_wallpaper_config_is_normalized():
    assert normalize_wallpaper({"folder": "  D:/Wallpapers  "})["folder"] == "D:/Wallpapers"
    normalized = normalize_config({"wallpaper": {"folder": "D:/Wallpapers"}})
    assert normalized["wallpaper"]["folder"] == "D:/Wallpapers"


def test_wallpaper_path_validation_accepts_images(tmp_path: Path):
    image = tmp_path / "wallpaper.png"
    image.write_bytes(b"not-a-real-png")
    assert wallpaper_service.validate_wallpaper_path(str(image)) is None


def test_wallpaper_path_validation_rejects_missing_and_non_images(tmp_path: Path):
    missing = tmp_path / "missing.png"
    assert wallpaper_service.validate_wallpaper_path(str(missing))

    text = tmp_path / "notes.txt"
    text.write_text("hello", encoding="utf-8")
    assert wallpaper_service.validate_wallpaper_path(str(text))


def test_apply_wallpaper_uses_the_native_setter(monkeypatch, tmp_path: Path):
    image = tmp_path / "wallpaper.png"
    image.write_bytes(b"not-a-real-png")
    remembered = []

    monkeypatch.setattr(wallpaper_service, "_current_wallpaper", lambda: "")
    monkeypatch.setattr(wallpaper_service, "_set_wallpaper", lambda path: True)
    monkeypatch.setattr(wallpaper_service, "_remember", lambda path: remembered.append(path))

    result = wallpaper_service.apply_wallpaper(str(image))
    assert result["ok"] is True
    assert remembered == [str(image.resolve())]


def test_apply_wallpaper_keeps_the_outgoing_wallpaper_in_recent(
    monkeypatch, tmp_path: Path
):
    previous = tmp_path / "previous.png"
    previous.write_bytes(b"previous")
    image = tmp_path / "wallpaper.png"
    image.write_bytes(b"not-a-real-png")
    remembered = []

    monkeypatch.setattr(wallpaper_service, "_current_wallpaper", lambda: str(previous))
    monkeypatch.setattr(wallpaper_service, "_set_wallpaper", lambda path: True)
    monkeypatch.setattr(wallpaper_service, "_remember", lambda path: remembered.append(path))

    result = wallpaper_service.apply_wallpaper(str(image))
    assert result["ok"] is True
    assert remembered == [str(previous), str(image.resolve())]


def test_build_wallpaper_state_lists_recent_and_folder(monkeypatch, tmp_path: Path):
    current = tmp_path / "current.png"
    current.write_bytes(b"current")
    folder = tmp_path / "folder"
    folder.mkdir()
    one = folder / "one.png"
    two = folder / "two.jpg"
    one.write_bytes(b"one")
    two.write_bytes(b"two")

    monkeypatch.setattr(wallpaper_service, "_current_wallpaper", lambda: str(current))
    monkeypatch.setattr(wallpaper_service, "_read_history", lambda: [str(one)])
    monkeypatch.setattr(
        wallpaper_service,
        "_probe_wallper_runtime",
        lambda: (False, None, {}),
    )
    monkeypatch.setattr(
        wallpaper_service,
        "_discover_wallper_install",
        lambda: {"core_exe": None, "ui_exe": None, "wallpapers_dir": None},
    )
    monkeypatch.setattr(
        wallpaper_service,
        "_thumbnail_data_uri",
        lambda path: "data:image/jpeg;base64,AA==",
    )
    monkeypatch.setattr(
        wallpaper_service.config_manager,
        "get",
        lambda section, key=None, default=None: (
            str(folder) if section == "wallpaper" and key == "folder" else default
        ),
    )

    state = wallpaper_service.build_wallpaper_state()
    assert state["current"] == str(current)
    assert state["folder_path"] == str(folder)
    assert state["available"] is True
    assert len(state["recent"]) == 2
    assert len(state["folder"]) == 2
    assert state["recent"][0]["is_current"] is True


def test_clear_wallpaper_history_empties_the_trail(monkeypatch):
    written = []
    monkeypatch.setattr(
        wallpaper_service, "_write_history", lambda paths: written.append(paths)
    )

    wallpaper_service.clear_history()

    assert written == [[]]


def test_destructive_power_actions_require_confirmation(monkeypatch):
    called = []
    monkeypatch.setattr(power_controls, "_spawn_shutdown", lambda args: called.append(args) or True)

    result = power_controls.run_power_action("restart", confirm=False)
    assert result["ok"] is False
    assert "confirmation" in result["message"].lower()
    assert called == []

    result = power_controls.run_power_action("restart", confirm=True)
    assert result["ok"] is True
    assert called


def test_power_action_rejects_unknown_actions():
    result = power_controls.run_power_action("explode")
    assert result["ok"] is False
    assert "unknown" in result["message"].lower()


def test_lock_action_can_be_dispatched(monkeypatch):
    monkeypatch.setattr(power_controls, "_lock_workstation", lambda: True)
    result = power_controls.run_power_action("lock")
    assert result["ok"] is True
    assert result["action"] == "lock"


def test_build_wallpaper_state_includes_wallper_and_keeps_static_reselectable(
    monkeypatch, tmp_path: Path
):
    static_cur = tmp_path / "static.png"
    static_cur.write_bytes(b"img")
    wp_root = tmp_path / "wallpapers"
    scene_dir = wp_root / "cloud-smoke"
    scene_dir.mkdir(parents=True)
    (scene_dir / "wallpaper.json").write_text(
        '{"id":"cloud-smoke","name":"Zenith Cloud Smoke","type":"native-shader","preview":"preview.jpg"}',
        encoding="utf-8",
    )
    (scene_dir / "preview.jpg").write_bytes(b"jpg")

    monkeypatch.setattr(wallpaper_service, "_current_wallpaper", lambda: str(static_cur))
    monkeypatch.setattr(wallpaper_service, "_read_history", lambda: [])
    monkeypatch.setattr(wallpaper_service, "_thumbnail_data_uri", lambda p: "data:image/jpeg;base64,AA==")
    monkeypatch.setattr(
        wallpaper_service.config_manager,
        "get",
        lambda section, key=None, default=None: "" if section == "wallpaper" else default,
    )
    monkeypatch.setattr(
        wallpaper_service,
        "_discover_wallper_install",
        lambda: {"core_exe": None, "ui_exe": None, "wallpapers_dir": str(wp_root)},
    )
    monkeypatch.setattr(
        wallpaper_service,
        "_probe_wallper_runtime",
        lambda: (True, 12345, {"ok": True, "active_id": "cloud-smoke", "paused": False}),
    )
    monkeypatch.setattr(
        wallpaper_service,
        "_http_json",
        lambda method, port, route, body=None, timeout=0.5: {
            "items": [
                {
                    "manifest": {
                        "id": "cloud-smoke",
                        "name": "Zenith Cloud Smoke",
                        "type": "native-shader",
                        "preview": "preview.jpg",
                    },
                    "preview_path": str(scene_dir / "preview.jpg"),
                }
            ]
        },
    )

    state = wallpaper_service.build_wallpaper_state()
    assert state["wallper_running"] is True
    assert state["wallper_active_id"] == "cloud-smoke"
    assert state["current_name"] == "Zenith Cloud Smoke"
    assert state["wallper"][0]["is_current"] is True
    # The active live wallpaper heads Recent, marked current; the static
    # wallpaper stays un-marked so switching back from Wallper is clickable.
    assert state["recent"][0]["path"] == "wallper:cloud-smoke"
    assert state["recent"][0]["is_current"] is True
    assert state["recent"][0]["name"] == "Zenith Cloud Smoke"
    assert state["recent"][1]["is_current"] is False


def test_active_wallper_recent_dedupes_and_falls_back_to_manifest(
    monkeypatch, tmp_path: Path
):
    wp_root = tmp_path / "wallpapers"
    scene_dir = wp_root / "aurora"
    scene_dir.mkdir(parents=True)
    (scene_dir / "wallpaper.json").write_text(
        '{"id":"aurora","name":"Aurora Night","type":"native-scene","preview":"preview.jpg"}',
        encoding="utf-8",
    )
    (scene_dir / "preview.jpg").write_bytes(b"jpg")
    stale = {
        "path": "wallper:aurora",
        "id": "aurora",
        "name": "Aurora Night",
        "thumbnail": "",
        "modified": 0,
        "is_current": False,
        "source": "wallper",
        "wallpaper_type": "native-scene",
    }

    monkeypatch.setattr(wallpaper_service, "_current_wallpaper", lambda: "")
    monkeypatch.setattr(wallpaper_service, "_recent_items", lambda *a, **k: [stale])
    monkeypatch.setattr(
        wallpaper_service, "_thumbnail_data_uri", lambda p: "data:image/jpeg;base64,AA=="
    )
    monkeypatch.setattr(
        wallpaper_service.config_manager,
        "get",
        lambda section, key=None, default=None: "" if section == "wallpaper" else default,
    )
    monkeypatch.setattr(
        wallpaper_service,
        "_discover_wallper_install",
        lambda: {"core_exe": None, "ui_exe": None, "wallpapers_dir": str(wp_root)},
    )
    monkeypatch.setattr(
        wallpaper_service,
        "_probe_wallper_runtime",
        lambda: (True, 12345, {"ok": True, "active_id": "aurora", "paused": False}),
    )
    monkeypatch.setattr(wallpaper_service, "_http_json", lambda *a, **k: None)

    state = wallpaper_service.build_wallpaper_state()
    assert [item["path"] for item in state["recent"]] == ["wallper:aurora"]
    assert state["recent"][0]["is_current"] is True
    assert state["recent"][0]["name"] == "Aurora Night"
    assert state["recent"][0]["thumbnail"] == "data:image/jpeg;base64,AA=="
    assert state["current_name"] == "Aurora Night"


def test_apply_static_wallpaper_stops_running_wallper(monkeypatch, tmp_path: Path):
    image = tmp_path / "wallpaper.png"
    image.write_bytes(b"img")
    stopped = []

    monkeypatch.setattr(wallpaper_service, "_current_wallpaper", lambda: "")
    monkeypatch.setattr(wallpaper_service, "_set_wallpaper", lambda path: True)
    monkeypatch.setattr(wallpaper_service, "_remember", lambda path: None)
    monkeypatch.setattr(
        wallpaper_service,
        "_stop_wallper_if_running",
        lambda: stopped.append(True) or (True, "Stopped"),
    )

    result = wallpaper_service.apply_wallpaper(str(image))
    assert result["ok"] is True
    assert stopped == [True]


def test_apply_wallper_routes_over_http_when_running(monkeypatch):
    calls = []
    monkeypatch.setattr(
        wallpaper_service,
        "_probe_wallper_runtime",
        lambda: (True, 14820, {"ok": True}),
    )
    monkeypatch.setattr(
        wallpaper_service,
        "_http_json",
        lambda method, port, route, body=None, timeout=0.5: (
            calls.append((method, port, route, body)) or {"ok": True, "message": "Applied"}
        ),
    )

    result = wallpaper_service.apply_wallpaper("wallper:cloud-smoke")
    assert result["ok"] is True
    assert calls == [("POST", 14820, "/apply", {"id": "cloud-smoke"})]
