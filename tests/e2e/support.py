"""Isolated browser-regression harness for the real frontend and admin builds.

The harness starts two loopback-only servers:

* a fixture API that also serves the static admin build, and
* the existing Astro server build, pointed at that fixture API.

No production URL, online account, database, R2 bucket or local ``.build``
artifact is used. Browser traffic outside the two loopback origins is aborted
by Playwright, so a test cannot send writes to the real site.
"""

from __future__ import annotations

import base64
import copy
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import deque
from http import HTTPStatus
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
WEB_DIR = ROOT / "apps" / "web"
WEB_ENTRY = WEB_DIR / "dist" / "server" / "entry.mjs"
ADMIN_DIST = ROOT / "apps" / "admin" / "dist"
ADMIN_INDEX = ADMIN_DIST / "index.html"

LOOPBACK = "127.0.0.1"
PRODUCTION_MARKERS = ("xn--pssy23gqgbz2d718b.com",)
DEFAULT_TIMEOUT = 8_000
WEB_START_TIMEOUT = 45.0

# A tiny valid PNG. The pages only need a local image response; dimensions come
# from the fixture JSON, not from the bytes.
PNG_BYTES = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)

CONTENT_TYPES = {
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".ico": "image/x-icon",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".webmanifest": "application/manifest+json",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
}


class PrerequisiteError(RuntimeError):
    """A missing build or browser dependency with actionable guidance."""


def free_port(excluded: set[int]) -> int:
    for _ in range(80):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.bind((LOOPBACK, 0))
            port = int(sock.getsockname()[1])
        if port not in excluded and port not in (4330, 4331):
            return port
    raise RuntimeError("无法分配隔离端口")


def _tag_list(index: int) -> list[str]:
    return ["表情包", "隔离样例"] if index % 2 else ["插画", "隔离样例"]


def _search_text(work: dict[str, Any]) -> str:
    parts = [work.get("name"), work.get("description"), work.get("commentary"), " ".join(work.get("tags") or [])]
    i18n = work.get("i18n") or {}
    for locale in ("en", "ja"):
        translation = i18n.get(locale) or {}
        parts.extend([
            translation.get("name"),
            translation.get("description"),
            translation.get("commentary"),
            " ".join(translation.get("tags") or []),
        ])
    return " ".join(str(part) for part in parts if part).lower()


def _published(index: int) -> str:
    return f"2026-12-{31 - index:02d}T08:00:00.000Z"


def build_fixtures(api_base: str) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    categories = [
        {"id": "meme", "name": "梗图", "i18n": {"en": {"name": "Memes"}, "ja": {"name": "ミーム"}}},
        {"id": "illustration", "name": "插画", "i18n": {"en": {"name": "Illustrations"}, "ja": {"name": "イラスト"}}},
        {"id": "setting", "name": "设定图", "i18n": {"en": {"name": "Design sheets"}, "ja": {"name": "設定画"}}},
        {"id": "comic", "name": "漫画", "i18n": {"en": {"name": "Comics"}, "ja": {"name": "漫画"}}},
        {"id": "standing", "name": "立绘", "i18n": {"en": {"name": "Character art"}, "ja": {"name": "立ち絵"}}},
        {"id": "other", "name": "其他", "i18n": {"en": {"name": "Other"}, "ja": {"name": "その他"}}},
    ]
    characters = [
        {
            "id": "deepseek",
            "name": "DeepSeek娘",
            "aliases": ["DeepSeek", "DeepSeek Chan"],
            "description": "隔离测试使用的 DeepSeek 拟人角色。",
            "i18n": {
                "en": {"name": "DeepSeek Chan", "description": "A DeepSeek persona used by the isolated browser fixture."},
                "ja": {"name": "DeepSeek娘", "description": "隔離テスト用のDeepSeek擬人化キャラクター。"},
            },
            "portraitUrl": f"{api_base}/fixture/portrait-deepseek.png",
            "portraitWidth": 320,
            "portraitHeight": 224,
            "workCount": 15,
        },
        {
            "id": "gpt",
            "name": "GPT娘",
            "aliases": ["GPT", "GPT Chan"],
            "description": "隔离测试使用的 GPT 拟人角色。",
            "i18n": {
                "en": {"name": "GPT Chan", "description": "A GPT persona used by the isolated browser fixture."},
                "ja": {"name": "GPT娘", "description": "隔離テスト用のGPT擬人化キャラクター。"},
            },
            "portraitUrl": f"{api_base}/fixture/portrait-gpt.png",
            "portraitWidth": 320,
            "portraitHeight": 224,
            "workCount": 15,
        },
    ]
    by_id = {item["id"]: item for item in categories}
    works: list[dict[str, Any]] = []
    for index in range(1, 31):
        category = categories[0] if index % 2 else categories[1]
        character = characters[0] if index % 2 else characters[1]
        tags = _tag_list(index)
        published = _published(index)
        work_id = f"sample-work-{index:02d}"
        image_stem = f"sample-{index:02d}"
        works.append({
            "id": work_id,
            "slug": work_id,
            "name": f"样例作品 {index:02d}",
            "description": f"第 {index:02d} 件隔离浏览器样例作品。",
            "commentary": f"这条点评只属于本地样例 {index:02d}。",
            "kind": "submission",
            "channel": "web",
            "status": "published",
            "revision": "1",
            "sha256": f"{index:064x}",
            "tags": tags,
            "primaryCharacterId": character["id"],
            "characterIds": [character["id"]],
            "categoryId": category["id"],
            "character": character,
            "characters": [character],
            "category": category,
            "i18n": {
                "en": {
                    "name": f"Sample Work {index:02d}",
                    "description": f"Isolated browser fixture work number {index:02d}.",
                    "commentary": f"This note belongs to local sample {index:02d}.",
                    "tags": ["meme", "fixture"] if index % 2 else ["illustration", "fixture"],
                },
                "ja": {
                    "name": f"サンプル作品 {index:02d}",
                    "description": f"隔離ブラウザ用サンプル作品 {index:02d}。",
                    "commentary": f"ローカルサンプル {index:02d} のコメントです。",
                    "tags": ["ミーム", "サンプル"] if index % 2 else ["イラスト", "サンプル"],
                },
            },
            "submitter": {"credit": "named", "name": "E2E Fixture"},
            "origin": {
                "type": "community-created",
                "author": "E2E Fixture",
                "sourceUrl": f"{api_base}/fixture/source-{image_stem}",
                "note": "仅用于本地隔离回归。",
            },
            "license": {"type": "cc0", "note": "本地测试样例。"},
            "image": {
                "originalUrl": f"{api_base}/fixture/original-{image_stem}.png",
                "thumbnailUrl": f"{api_base}/fixture/thumb-{image_stem}.png",
                "displayUrl": f"{api_base}/fixture/display-{image_stem}.png",
                "width": 640,
                "height": 480,
                "thumbWidth": 320,
                "thumbHeight": 240,
                "displayWidth": 640,
                "displayHeight": 480,
                "format": "png",
                "mimeType": "image/png",
                "bytes": len(PNG_BYTES),
            },
            "r2OriginalKey": f"originals/e2e/{image_stem}.png",
            "r2ThumbKey": f"thumbs/e2e/{image_stem}.webp",
            "r2DisplayKey": f"display/e2e/{image_stem}.webp",
            "width": 640,
            "height": 480,
            "thumbWidth": 320,
            "thumbHeight": 240,
            "displayWidth": 640,
            "displayHeight": 480,
            "format": "png",
            "mimeType": "image/png",
            "fileSize": len(PNG_BYTES),
            "isAnimated": False,
            "viewCount": 1000 - index * 10,
            "downloadCount": 500 - index * 5,
            "publishedAt": published,
            "createdAt": published,
            "updatedAt": published,
            "topicIds": [],
            "category": by_id[category["id"]],
        })
    works[0]["tags"].append("蓝鲸 + & #1")
    works[0]["i18n"]["en"]["tags"].append("Blue whale + & #1")
    works[0]["i18n"]["ja"]["tags"].append("シロナガスクジラ + & #1")
    return works, characters, categories


def _matches(work: dict[str, Any], query: dict[str, list[str]]) -> bool:
    q = (query.get("q") or [""])[0].strip().lower()
    if q and q not in _search_text(work):
        return False
    category = (query.get("category") or [""])[0]
    if category and work.get("categoryId") != category:
        return False
    tag = (query.get("tag") or [""])[0]
    if tag and tag not in (work.get("tags") or []):
        return False
    characters = [item for item in (query.get("character") or [""])[0].split(",") if item]
    if characters and not all(item in (work.get("characterIds") or []) for item in characters):
        return False
    animated = (query.get("animated") or [""])[0]
    if animated == "true" and not work.get("isAnimated"):
        return False
    if (query.get("creation") or [""])[0] == "non-ai" and work.get("channel") != "non-ai":
        return False
    return True


def _sorted(works: list[dict[str, Any]], sort: str) -> list[dict[str, Any]]:
    if sort == "oldest":
        return sorted(works, key=lambda item: (item.get("publishedAt") or "", item.get("slug") or ""))
    if sort == "downloads":
        return sorted(works, key=lambda item: (-(item.get("downloadCount") or 0), item.get("slug") or ""))
    if sort == "popular":
        return sorted(works, key=lambda item: (-(item.get("viewCount") or 0), item.get("slug") or ""))
    return sorted(works, key=lambda item: (item.get("publishedAt") or "", item.get("slug") or ""), reverse=True)


def _page(works: list[dict[str, Any]], query: dict[str, list[str]], default_size: int) -> dict[str, Any]:
    page = max(1, int((query.get("page") or ["1"])[0] or "1"))
    try:
        page_size = int((query.get("pageSize") or [str(default_size)])[0] or str(default_size))
    except ValueError:
        page_size = default_size
    page_size = min(max(page_size, 1), 100)
    total = len(works)
    start = (page - 1) * page_size
    return {
        "items": copy.deepcopy(works[start:start + page_size]),
        "total": total,
        "page": page,
        "pageSize": page_size,
        "hasMore": start + page_size < total,
    }


class MockState:
    def __init__(self, works: list[dict[str, Any]], characters: list[dict[str, Any]], categories: list[dict[str, Any]]):
        self.lock = threading.RLock()
        self._initial = copy.deepcopy(works)
        self.works = {work["id"]: work for work in copy.deepcopy(works)}
        self.characters = copy.deepcopy(characters)
        self.categories = copy.deepcopy(categories)
        self.requests: deque[dict[str, Any]] = deque(maxlen=600)
        self.patch_bodies: list[dict[str, Any]] = []
        self.login_count = 0

    def reset(self) -> None:
        with self.lock:
            self.works = {work["id"]: copy.deepcopy(work) for work in self._initial}
            self.requests.clear()
            self.patch_bodies.clear()
            self.login_count = 0

    def record(self, method: str, path: str, status: int) -> None:
        with self.lock:
            self.requests.append({
                "method": method,
                "path": path,
                "status": status,
                "at": time.strftime("%H:%M:%S"),
            })

    def work_list(self) -> list[dict[str, Any]]:
        with self.lock:
            return [copy.deepcopy(work) for work in self.works.values()]

    def work(self, work_id: str) -> dict[str, Any] | None:
        with self.lock:
            work = self.works.get(work_id)
            return copy.deepcopy(work) if work else None

    def patch_work(self, work_id: str, body: dict[str, Any]) -> dict[str, Any] | None:
        with self.lock:
            work = self.works.get(work_id)
            if not work:
                return None
            if "name" in body and not str(body.get("name") or "").strip():
                raise ValueError("name")
            work.update(copy.deepcopy(body))
            work["revision"] = str(int(str(work.get("revision") or "0")) + 1)
            work["updatedAt"] = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime())
            self.patch_bodies.append(copy.deepcopy(body))
            return copy.deepcopy(work)

    def metric(self, work_id: str, event: str) -> dict[str, Any] | None:
        with self.lock:
            work = self.works.get(work_id)
            if not work or work.get("status") != "published":
                return None
            key = "viewCount" if event == "view" else "downloadCount"
            work[key] = int(work.get(key) or 0) + 1
            return {"slug": work["slug"], "viewCount": work["viewCount"], "downloadCount": work["downloadCount"]}


def _json_bytes(value: Any) -> bytes:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


class MockHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "DafeiyuE2E/1.0"

    @property
    def state(self) -> MockState:
        return self.server.state  # type: ignore[attr-defined]

    def log_message(self, fmt: str, *args: Any) -> None:
        # The harness records structured requests; default stderr logging would
        # drown the test result.
        return

    def _guard(self) -> bool:
        if self.client_address[0] not in ("127.0.0.1", "::1"):
            self._send(HTTPStatus.FORBIDDEN, _json_bytes({"message": "loopback only"}))
            return False
        host = (self.headers.get("Host") or "").lower()
        if host and not (host.startswith("127.0.0.1:") or host.startswith("localhost:")):
            self._send(HTTPStatus.FORBIDDEN, _json_bytes({"message": "loopback host only"}))
            return False
        return True

    def _send(self, status: int, body: bytes = b"", content_type: str = "application/json; charset=utf-8",
              headers: dict[str, str] | None = None) -> None:
        self.send_response(int(status))
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD" and body:
            self.wfile.write(body)
        if self.path.startswith("/api/") or self.path.startswith("/__e2e__"):
            self.state.record(self.command, self.path, int(status))

    def _json(self, status: int, payload: Any, headers: dict[str, str] | None = None) -> None:
        self._send(status, _json_bytes(payload), headers=headers)

    def _body(self) -> Any:
        length = int(self.headers.get("Content-Length") or "0")
        raw = self.rfile.read(length) if length else b""
        if not raw:
            return None
        return json.loads(raw.decode("utf-8"))

    def _cookie(self) -> dict[str, str]:
        cookie = SimpleCookie()
        try:
            cookie.load(self.headers.get("Cookie") or "")
        except Exception:
            return {}
        return {key: morsel.value for key, morsel in cookie.items()}

    def _authorized(self) -> bool:
        return self._cookie().get("dafeiyu_e2e_session") == "local-e2e"

    def _admin_static(self, path: str) -> bool:
        if path == "/admin":
            self._send(HTTPStatus.MOVED_PERMANENTLY, b"", "text/plain; charset=utf-8", {"Location": "/admin/"})
            return True
        if not (path == "/admin/" or path.startswith("/admin/")):
            return False
        if not ADMIN_DIST.is_dir():
            self._json(HTTPStatus.SERVICE_UNAVAILABLE, {"message": "admin dist is missing"})
            return True
        relative = urllib.parse.unquote(path[len("/admin/"):]).lstrip("/")
        candidate = (ADMIN_DIST / (relative or "index.html")).resolve()
        try:
            candidate.relative_to(ADMIN_DIST.resolve())
        except ValueError:
            self._json(HTTPStatus.NOT_FOUND, {"message": "not found"})
            return True
        if candidate.is_file():
            content_type = CONTENT_TYPES.get(candidate.suffix.lower(), "application/octet-stream")
            self._send(HTTPStatus.OK, candidate.read_bytes(), content_type)
            return True
        if not Path(relative).suffix:
            self._send(HTTPStatus.OK, ADMIN_INDEX.read_bytes(), "text/html; charset=utf-8")
            return True
        self._json(HTTPStatus.NOT_FOUND, {"message": "not found"})
        return True

    def _public_works(self, query: dict[str, list[str]]) -> dict[str, Any]:
        works = [work for work in self.state.work_list() if work.get("status") == "published" and _matches(work, query)]
        works = _sorted(works, (query.get("sort") or ["newest"])[0])
        return _page(works, query, 24)

    def _admin_works(self, query: dict[str, list[str]]) -> dict[str, Any]:
        works = [work for work in self.state.work_list() if _matches(work, query)]
        status = (query.get("status") or [""])[0]
        if status:
            works = [work for work in works if work.get("status") == status]
        channel = (query.get("channel") or [""])[0]
        if channel:
            works = [work for work in works if work.get("channel") == channel]
        kind = (query.get("kind") or [""])[0]
        if kind:
            works = [work for work in works if work.get("kind") == kind]
        works = _sorted(works, (query.get("sort") or ["newest"])[0])
        return _page(works, query, 25)

    def _work_detail(self, work_id: str, public: bool) -> dict[str, Any] | None:
        work = self.state.work(work_id)
        if not work or (public and work.get("status") != "published"):
            return None
        ordered = _sorted([item for item in self.state.work_list() if item.get("status") == "published"], "newest")
        ids = [item["id"] for item in ordered]
        try:
            index = ids.index(work_id)
        except ValueError:
            index = 0
        previous = ordered[index - 1] if index > 0 else None
        following = ordered[index + 1] if index + 1 < len(ordered) else None
        neighbor = lambda item: {"id": item["id"], "slug": item["slug"], "name": item["name"]} if item else None
        return {
            "work": work,
            "recommendations": [item for item in ordered if item["id"] != work_id][:3],
            "topics": [],
            "previous": neighbor(previous),
            "next": neighbor(following),
        }

    def _handle_get(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
        if path == "/__e2e__/health":
            self._json(HTTPStatus.OK, {"ok": True})
            return
        if path.startswith("/fixture/") and path.endswith(".png"):
            self._send(HTTPStatus.OK, PNG_BYTES, "image/png")
            return
        if self._admin_static(path):
            return
        if path == "/api/v1/site-meta":
            works = self.state.work_list()
            self._json(HTTPStatus.OK, {"counts": {
                "works": len(works),
                "characters": len(self.state.characters),
                "videos": 0,
                "topics": 0,
                "serials": 0,
                "creators": 0,
                "totalViews": sum(work.get("viewCount") or 0 for work in works),
                "totalDownloads": sum(work.get("downloadCount") or 0 for work in works),
            }})
            return
        if path == "/api/v1/events":
            self._json(HTTPStatus.OK, {"items": [], "total": 0})
            return
        if path == "/api/v1/works/counts/categories":
            works = [work for work in self.state.work_list() if work.get("status") == "published" and _matches(work, query)]
            self._json(HTTPStatus.OK, {"items": [
                {"id": category["id"], "total": sum(1 for work in works if work.get("categoryId") == category["id"])}
                for category in self.state.categories
            ]})
            return
        if path == "/api/v1/works":
            self._json(HTTPStatus.OK, self._public_works(query))
            return
        if path == "/api/v1/characters":
            self._json(HTTPStatus.OK, {"items": copy.deepcopy(self.state.characters), "total": len(self.state.characters)})
            return
        if path.startswith("/api/v1/characters/"):
            character_id = urllib.parse.unquote(path.removeprefix("/api/v1/characters/"))
            character = next((item for item in self.state.characters if item["id"] == character_id), None)
            if character:
                self._json(HTTPStatus.OK, {"character": character})
            else:
                self._json(HTTPStatus.NOT_FOUND, {"message": "not found"})
            return
        if path == "/api/v1/categories":
            self._json(HTTPStatus.OK, {"items": copy.deepcopy(self.state.categories), "total": len(self.state.categories)})
            return
        if path in ("/api/v1/topics", "/api/v1/videos", "/api/v1/creators", "/api/v1/friend-links"):
            self._json(HTTPStatus.OK, {"items": [], "total": 0})
            return
        if path.startswith("/api/v1/works/"):
            work_id = urllib.parse.unquote(path[len("/api/v1/works/"):])
            detail = self._work_detail(work_id, public=True)
            if detail:
                self._json(HTTPStatus.OK, detail)
            else:
                self._json(HTTPStatus.NOT_FOUND, {"message": "not found"})
            return
        if path.startswith("/api/v1/admin/"):
            if path == "/api/v1/admin/works":
                if not self._authorized():
                    self._json(HTTPStatus.UNAUTHORIZED, {"message": "未登录"})
                    return
                self._json(HTTPStatus.OK, self._admin_works(query))
                return
            if path == "/api/v1/admin/characters":
                if not self._authorized():
                    self._json(HTTPStatus.UNAUTHORIZED, {"message": "未登录"})
                    return
                self._json(HTTPStatus.OK, {"items": copy.deepcopy(self.state.characters), "total": len(self.state.characters)})
                return
            if path == "/api/v1/admin/categories":
                if not self._authorized():
                    self._json(HTTPStatus.UNAUTHORIZED, {"message": "未登录"})
                    return
                self._json(HTTPStatus.OK, {"items": copy.deepcopy(self.state.categories), "total": len(self.state.categories)})
                return
            match = re.fullmatch(r"/api/v1/admin/works/([^/]+)", path)
            if match:
                if not self._authorized():
                    self._json(HTTPStatus.UNAUTHORIZED, {"message": "未登录"})
                    return
                work_id = urllib.parse.unquote(match.group(1))
                detail = self._work_detail(work_id, public=False)
                if detail:
                    self._json(HTTPStatus.OK, detail["work"])
                else:
                    self._json(HTTPStatus.NOT_FOUND, {"message": "not found"})
                return
            self._json(HTTPStatus.NOT_FOUND, {"message": "not found"})
            return
        self._json(HTTPStatus.NOT_FOUND, {"message": "not found"})

    def _handle_post(self) -> None:
        path = urllib.parse.urlsplit(self.path).path
        metric = re.fullmatch(r"/api/v1/works/([^/]+)/(view|download)", path)
        if metric:
            counts = self.state.metric(urllib.parse.unquote(metric.group(1)), metric.group(2))
            if counts:
                self._json(HTTPStatus.OK, counts)
            else:
                self._json(HTTPStatus.NOT_FOUND, {"message": "not found"})
            return
        if path == "/api/v1/admin/login":
            try:
                body = self._body() or {}
            except json.JSONDecodeError:
                self._json(HTTPStatus.BAD_REQUEST, {"message": "invalid json"})
                return
            if not str(body.get("email") or "").strip() or not str(body.get("password") or ""):
                self._json(HTTPStatus.BAD_REQUEST, {"message": "邮箱和密码不能为空"})
                return
            with self.state.lock:
                self.state.login_count += 1
            self._json(
                HTTPStatus.OK,
                {"ok": True},
                {"Set-Cookie": "dafeiyu_e2e_session=local-e2e; Path=/; HttpOnly; SameSite=Lax"},
            )
            return
        if path == "/api/v1/admin/logout":
            self._send(
                HTTPStatus.NO_CONTENT,
                headers={"Set-Cookie": "dafeiyu_e2e_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"},
            )
            return
        self._json(HTTPStatus.NOT_FOUND, {"message": "not found"})

    def _handle_patch(self) -> None:
        path = urllib.parse.urlsplit(self.path).path
        match = re.fullmatch(r"/api/v1/admin/works/([^/]+)", path)
        if not match:
            self._json(HTTPStatus.NOT_FOUND, {"message": "not found"})
            return
        if not self._authorized():
            self._json(HTTPStatus.UNAUTHORIZED, {"message": "未登录"})
            return
        try:
            body = self._body() or {}
        except json.JSONDecodeError:
            self._json(HTTPStatus.BAD_REQUEST, {"message": "invalid json"})
            return
        try:
            work = self.state.patch_work(urllib.parse.unquote(match.group(1)), body)
        except ValueError:
            self._json(HTTPStatus.BAD_REQUEST, {"message": "作品名称不能为空"})
            return
        if not work:
            self._json(HTTPStatus.NOT_FOUND, {"message": "not found"})
            return
        self._json(HTTPStatus.OK, work)

    def do_GET(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler API
        if self._guard():
            self._handle_get()

    def do_HEAD(self) -> None:  # noqa: N802
        if self._guard():
            self._handle_get()

    def do_POST(self) -> None:  # noqa: N802
        if self._guard():
            self._handle_post()

    def do_PATCH(self) -> None:  # noqa: N802
        if self._guard():
            self._handle_patch()

    def do_DELETE(self) -> None:  # noqa: N802
        if self._guard():
            self._json(HTTPStatus.METHOD_NOT_ALLOWED, {"message": "not implemented in fixture"})


class MockServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, address: tuple[str, int], state: MockState):
        super().__init__(address, MockHandler)
        self.state = state

    def handle_error(self, request: Any, client_address: Any) -> None:
        error = sys.exc_info()[1]
        if isinstance(error, (ConnectionResetError, BrokenPipeError)):
            return
        super().handle_error(request, client_address)


class WebServer:
    def __init__(self, api_base: str, excluded_ports: set[int]):
        self.port = free_port(excluded_ports)
        self.origin = f"http://{LOOPBACK}:{self.port}"
        node = shutil.which("node")
        if not node:
            raise PrerequisiteError("未找到 node。请安装 Node.js >= 22.12 后重试。")
        env = os.environ.copy()
        env.update({
            "HOST": LOOPBACK,
            "PORT": str(self.port),
            "API_BASE_URL": api_base,
            "PUBLIC_SITE_URL": self.origin,
            "ASTRO_TELEMETRY_DISABLED": "1",
            "NODE_ENV": "production",
        })
        env.pop("PUBLIC_GA_ID", None)
        env.pop("PUBLIC_GA_MEASUREMENT_ID", None)
        self.logs: deque[str] = deque(maxlen=240)
        creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
        self.process = subprocess.Popen(
            [node, "start.mjs"],
            cwd=str(WEB_DIR),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            creationflags=creationflags,
        )
        self._reader = threading.Thread(target=self._read_logs, name="e2e-web-logs", daemon=True)
        self._reader.start()

    def _read_logs(self) -> None:
        assert self.process.stdout is not None
        for line in self.process.stdout:
            self.logs.append(line.rstrip())

    def wait_ready(self, timeout: float = WEB_START_TIMEOUT) -> None:
        deadline = time.monotonic() + timeout
        last_error = ""
        while time.monotonic() < deadline:
            if self.process.poll() is not None:
                raise PrerequisiteError(
                    "Astro 构建产物启动失败（退出码 "
                    f"{self.process.returncode}）。\n{self.log_tail()}"
                )
            try:
                with urllib.request.urlopen(f"{self.origin}/", timeout=1.5) as response:
                    if response.status == 200:
                        return
                    last_error = f"HTTP {response.status}"
            except urllib.error.HTTPError as error:
                last_error = f"HTTP {error.code}"
            except Exception as error:  # Connection refused while starting.
                last_error = str(error)
            time.sleep(0.2)
        raise PrerequisiteError(
            f"等待 Astro 服务启动超时（{timeout:.0f}s，最后错误：{last_error}）。\n{self.log_tail()}"
        )

    def log_tail(self, limit: int = 80) -> str:
        lines = list(self.logs)[-limit:]
        return "\n".join(lines) if lines else "(无服务日志)"

    def stop(self) -> None:
        if self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait(timeout=5)
        if self.process.stdout:
            try:
                self.process.stdout.close()
            except Exception:
                pass


class BrowserTestBase:
    """Mixin used by unittest classes; keeps browser setup out of the tests."""

    viewport = {"width": 1440, "height": 900}
    java_script_enabled = True

    def setUp(self) -> None:  # noqa: N802 - unittest API
        self.context = E2E.new_context(
            viewport=dict(self.viewport),
            java_script_enabled=self.java_script_enabled,
            test_id=self.id(),
        )
        self.page = self.context.new_page()
        E2E.attach_page(self.page, self.context)

    def tearDown(self) -> None:  # noqa: N802
        try:
            self.context.close()
        except Exception:
            pass

    def go(self, path: str, *, expect: int = 200) -> None:
        response = self.page.goto(E2E.web_origin() + path, wait_until="domcontentloaded", timeout=20_000)
        assert response is not None
        if response.status != expect:
            body = self.page.content()[:800]
            raise AssertionError(f"{path} 返回 HTTP {response.status}，期望 {expect}\n{body}")
        if self.java_script_enabled:
            self.page.wait_for_function(
                "document.documentElement.classList.contains('js') && !document.querySelector('astro-island[ssr]')",
                timeout=DEFAULT_TIMEOUT,
            )

    def goto_admin(self, path: str) -> None:
        self.page.goto(E2E.api_origin() + path, wait_until="domcontentloaded", timeout=20_000)

    def capture_diagnostics(self, label: str) -> None:
        E2E.capture_diagnostics(self, label)


class E2E:
    """Process and browser lifetime shared by the runner and the tests."""

    api: MockServer | None = None
    web: WebServer | None = None
    state: MockState | None = None
    playwright: Any = None
    browser: Any = None
    artifacts_dir: Path | None = None
    keep_artifacts = False
    headed = False
    requested_urls: set[str] = set()
    blocked_urls: set[str] = set()
    console_messages: list[str] = []
    page_errors: list[str] = []
    failed_responses: list[str] = []
    test_contexts: dict[str, Any] = {}
    failed = False

    @classmethod
    def api_origin(cls) -> str:
        assert cls.api is not None
        return f"http://{LOOPBACK}:{cls.api.server_address[1]}"

    @classmethod
    def web_origin(cls) -> str:
        assert cls.web is not None
        return cls.web.origin

    @classmethod
    def start(cls, *, headed: bool, keep_artifacts: bool) -> None:
        if not WEB_ENTRY.is_file():
            raise PrerequisiteError(
                "缺少 apps/web/dist/server/entry.mjs。请先在仓库根目录运行 `pnpm build`（只读使用现有构建，不在本脚本内构建）。"
            )
        if not ADMIN_INDEX.is_file():
            raise PrerequisiteError(
                "缺少 apps/admin/dist/index.html。请先在仓库根目录运行 `pnpm build`。"
            )
        cls.headed = headed
        cls.keep_artifacts = keep_artifacts
        ports: set[int] = set()
        api_port = free_port(ports)
        ports.add(api_port)
        api_base = f"http://{LOOPBACK}:{api_port}"
        works, characters, categories = build_fixtures(api_base)
        cls.state = MockState(works, characters, categories)
        cls.api = MockServer((LOOPBACK, api_port), cls.state)
        threading.Thread(target=cls.api.serve_forever, name="e2e-api", daemon=True).start()
        try:
            cls.web = WebServer(api_base, ports)
            cls.web.wait_ready()
            try:
                from playwright.sync_api import sync_playwright
            except ModuleNotFoundError as error:
                raise PrerequisiteError(
                    "未安装 Playwright。请运行 `python -m pip install -r tests/e2e/requirements.txt`，"
                    "然后运行 `python -m playwright install chromium`。"
                ) from error

            cls.playwright = sync_playwright().start()
            try:
                cls.browser = cls.playwright.chromium.launch(headless=not headed)
            except Exception as error:
                raise PrerequisiteError(
                    "Chromium 启动失败。请运行 `python -m playwright install chromium`"
                    "（Linux 可加 `--with-deps`）。\n"
                    f"{error}"
                ) from error
        except Exception:
            cls.stop()
            raise
        cls.artifacts_dir = Path(tempfile.mkdtemp(prefix="dafeiyu-e2e-"))
        cls.requested_urls = set()
        cls.blocked_urls = set()
        cls.console_messages = []
        cls.page_errors = []
        cls.failed_responses = []
        cls.test_contexts = {}

    @classmethod
    def stop(cls) -> None:
        if cls.browser is not None:
            try:
                cls.browser.close()
            except Exception:
                pass
            cls.browser = None
        if cls.playwright is not None:
            try:
                cls.playwright.stop()
            except Exception:
                pass
            cls.playwright = None
        if cls.web is not None:
            cls.web.stop()
            cls.web = None
        if cls.api is not None:
            try:
                cls.api.shutdown()
                cls.api.server_close()
            except Exception:
                pass
            cls.api = None
        if cls.artifacts_dir is not None and cls.artifacts_dir.exists() and not cls.keep_artifacts and not cls.had_failure():
            shutil.rmtree(cls.artifacts_dir, ignore_errors=True)
            cls.artifacts_dir = None

    @classmethod
    def had_failure(cls) -> bool:
        return cls.failed

    @classmethod
    def new_context(cls, *, viewport: dict[str, int], java_script_enabled: bool, test_id: str) -> Any:
        assert cls.browser is not None
        context = cls.browser.new_context(
            viewport=viewport,
            locale="zh-CN",
            color_scheme="light",
            java_script_enabled=java_script_enabled,
            service_workers="block",
        )
        context.set_default_timeout(DEFAULT_TIMEOUT)
        context.set_default_navigation_timeout(20_000)
        cls.test_contexts[test_id] = context
        return context

    @classmethod
    def attach_page(cls, page: Any, context: Any) -> None:
        test_id = next((key for key, value in cls.test_contexts.items() if value is context), "")

        def record_console(message: Any) -> None:
            if message.type == "error":
                cls.console_messages.append(f"[{test_id}] {message.text}")

        def record_page_error(error: Any) -> None:
            cls.page_errors.append(f"[{test_id}] {error}")

        def record_request(request: Any) -> None:
            cls.requested_urls.add(request.url)

        def record_response(response: Any) -> None:
            if response.status >= 400 and (
                response.url.startswith(cls.web_origin()) or response.url.startswith(cls.api_origin())
            ):
                cls.failed_responses.append(f"[{test_id}] HTTP {response.status} {response.url}")

        def route_handler(route: Any) -> None:
            url = route.request.url
            if url.startswith(cls.web_origin()) or url.startswith(cls.api_origin()):
                route.continue_()
            else:
                cls.blocked_urls.add(url)
                route.abort()

        page.on("console", record_console)
        page.on("pageerror", record_page_error)
        page.on("request", record_request)
        page.on("response", record_response)
        context.route("**/*", route_handler)

    @classmethod
    def capture_diagnostics(cls, test: Any, label: str) -> None:
        if cls.artifacts_dir is None:
            cls.artifacts_dir = Path(tempfile.mkdtemp(prefix="dafeiyu-e2e-"))
        name = re.sub(r"[^A-Za-z0-9_.-]+", "-", label)[:120] or "failure"
        target = cls.artifacts_dir / name
        target.mkdir(parents=True, exist_ok=True)
        page = getattr(test, "page", None)
        if page is not None:
            try:
                page.screenshot(path=str(target / "page.png"), full_page=True)
            except Exception as error:
                (target / "screenshot-error.txt").write_text(str(error), encoding="utf-8")
            try:
                (target / "page.html").write_text(page.content(), encoding="utf-8")
            except Exception:
                pass
            try:
                (target / "url.txt").write_text(page.url, encoding="utf-8")
            except Exception:
                pass
        lock = cls.state.lock if cls.state else _null_lock()
        with lock:
            requests = list(cls.state.requests) if cls.state else []
            patches = list(cls.state.patch_bodies) if cls.state else []
        tag = f"[{label}]"
        diagnostics = {
            "test": label,
            "web_origin": cls.web_origin() if cls.web else None,
            "api_origin": cls.api_origin() if cls.api else None,
            "blocked_urls": sorted(cls.blocked_urls),
            "console_errors": [item for item in cls.console_messages if item.startswith(tag)][-40:],
            "page_errors": [item for item in cls.page_errors if item.startswith(tag)][-20:],
            "failed_responses": [item for item in cls.failed_responses if item.startswith(tag)][-40:],
            "requests": requests[-120:],
            "patch_bodies": patches,
            "web_log": cls.web.log_tail() if cls.web else "",
            "web_stdout": list(cls.web.logs) if cls.web else [],
        }
        (target / "diagnostics.json").write_text(json.dumps(diagnostics, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"\n诊断已保存：{target}")

    @classmethod
    def assert_no_production_access(cls) -> None:
        attempted = sorted(url for url in cls.requested_urls if any(marker in url for marker in PRODUCTION_MARKERS))
        attempted += sorted(url for url in cls.blocked_urls if any(marker in url for marker in PRODUCTION_MARKERS))
        if attempted:
            raise AssertionError(
                "检测到面向生产主域的请求，测试已中止：\n" + "\n".join(sorted(set(attempted)))
            )


class _null_lock:
    def __enter__(self) -> None:
        return None

    def __exit__(self, *args: Any) -> None:
        return None


def print_environment() -> None:
    assert E2E.api is not None and E2E.web is not None
    print(f"前台构建：{WEB_ENTRY}")
    print(f"后台构建：{ADMIN_INDEX}")
    print(f"前台地址：{E2E.web_origin()}")
    print(f"样例 API：{E2E.api_origin()}（仅回环）")
    print("外部请求：Playwright 路由中止；生产主域访问视为失败")
