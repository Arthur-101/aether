"""Shelf reference tests.

The shelf stores paths, not copies, so these pin the stored shape, the
dedupe/missing rules and the Win32 CF_HDROP payload layout.
"""

import io
import struct

from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image

from backend import shelf_api


def _client(tmp_path, monkeypatch) -> TestClient:
    monkeypatch.setattr(shelf_api, "get_app_dir", lambda: tmp_path)
    app = FastAPI()
    app.include_router(shelf_api.router)
    return TestClient(app)


def test_add_skips_missing_and_duplicate_paths(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    file_path = tmp_path / "note.txt"
    file_path.write_text("hi", encoding="utf-8")
    folder = tmp_path / "folder"
    folder.mkdir()

    items = client.post(
        "/api/shelf/add",
        json={
            "paths": [
                str(file_path),
                str(file_path),
                str(tmp_path / "gone.txt"),
                str(folder),
            ]
        },
    ).json()["items"]

    assert [item["name"] for item in items] == ["note.txt", "folder"]
    assert items[0]["size"] == 2 and items[0]["is_dir"] is False
    assert items[1]["is_dir"] is True


def test_list_reports_a_deleted_reference_as_missing(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    file_path = tmp_path / "note.txt"
    file_path.write_text("hi", encoding="utf-8")
    client.post("/api/shelf/add", json={"paths": [str(file_path)]})

    file_path.unlink()

    assert client.get("/api/shelf").json()["items"][0]["exists"] is False


def test_remove_and_clear_only_touch_the_shelf(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    file_path = tmp_path / "note.txt"
    file_path.write_text("hi", encoding="utf-8")
    items = client.post(
        "/api/shelf/add", json={"paths": [str(file_path)]}
    ).json()["items"]

    assert client.delete(f"/api/shelf/{items[0]['id']}").json() == {"items": []}

    client.post("/api/shelf/add", json={"paths": [str(file_path)]})
    assert client.delete("/api/shelf").json() == {"items": []}
    assert file_path.exists()


def test_copy_rejects_a_shelf_with_no_existing_paths(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)

    response = client.post(
        "/api/shelf/copy", json={"paths": [str(tmp_path / "gone.txt")]}
    )

    assert response.status_code == 400


def test_hdrop_payload_is_a_dropfiles_header_plus_utf16_list():
    payload = shelf_api._hdrop_payload([r"C:\a b.txt", r"C:\c.txt"])

    assert struct.unpack("<I", payload[:4])[0] == 20
    assert payload[20:].decode("utf-16-le") == "C:\\a b.txt\0C:\\c.txt\0\0"


def test_quoted_single_path_is_cleaned_and_invalid_single_path_rejected(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    file_path = tmp_path / "note.txt"
    file_path.write_text("hi", encoding="utf-8")

    items = client.post(
        "/api/shelf/add", json={"paths": [f'  "{file_path}"  ']}
    ).json()["items"]
    assert [item["name"] for item in items] == ["note.txt"]
    assert items[0]["thumbnail_url"] is None

    missing = client.post(
        "/api/shelf/add", json={"paths": [f'"{tmp_path / "gone.txt"}"']}
    )
    assert missing.status_code == 400


def test_thumbnail_url_and_thumbnail_endpoint(tmp_path, monkeypatch):
    client = _client(tmp_path, monkeypatch)
    image_path = tmp_path / "photo.png"
    Image.new("RGB", (300, 200), "red").save(image_path)
    note_path = tmp_path / "note.txt"
    note_path.write_text("hi", encoding="utf-8")

    items = client.post(
        "/api/shelf/add", json={"paths": [str(image_path), str(note_path)]}
    ).json()["items"]
    image_item, note_item = items

    assert image_item["thumbnail_url"] == (
        f"http://127.0.0.1:8765/api/shelf/{image_item['id']}/thumbnail"
    )
    assert note_item["thumbnail_url"] is None

    response = client.get(f"/api/shelf/{image_item['id']}/thumbnail")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("image/png")
    assert response.headers["cache-control"] == "private, max-age=300"
    with Image.open(io.BytesIO(response.content)) as thumb:
        assert thumb.format == "PNG"
        assert max(thumb.size) <= 256

    assert client.get(f"/api/shelf/{note_item['id']}/thumbnail").status_code == 404
    assert client.get("/api/shelf/unknown-id/thumbnail").status_code == 404