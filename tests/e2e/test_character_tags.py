"""Follow translated character tags through the built gallery and detail pages."""

from __future__ import annotations

import unittest
from urllib.parse import parse_qs, urlencode, urlsplit

from support import BrowserTestBase, E2E


class CharacterTagsTest(BrowserTestBase, unittest.TestCase):
    def test_character_tags(self) -> None:
        source = "蓝鲸 + & #1"
        for root, label, width, theme in [
            ("/", source, 1440, "light"),
            ("/zh-hant/", "藍鯨 + & #1", 768, "dark"),
            ("/en/", "Blue whale + & #1", 375, "light"),
            ("/ja/", "シロナガスクジラ + & #1", 1440, "dark"),
        ]:
            with self.subTest(root=root):
                self.page.set_viewport_size({"width": width, "height": 900})
                self.page.emulate_media(color_scheme=theme)
                work = "works/sample-work-01.html"
                self.go(root + work)
                detail = self.page.locator('main [data-work-group="tags"]').get_by_role(
                    "link", name="#" + label, exact=True
                )
                detail.click()
                target = urlsplit(self.page.url)
                self.assertEqual(target.path, root)
                self.assertEqual(parse_qs(target.query), {"tag": [source]})
                cards = self.page.locator("[data-work-card] .tile-link")
                self.assertEqual(cards.get_attribute("href"), root + work)

                for path in ("characters/deepseek", "characters/deepseek/meme"):
                    self.go(root + path)
                    chip = self.page.locator("#archive-scope").get_by_role("link", name=label, exact=True)
                    chip.click()
                    gallery = urlsplit(self.page.url)
                    self.assertEqual(gallery.path, root)
                    self.assertEqual(parse_qs(gallery.query), {**parse_qs(target.query), "character": ["deepseek"]})
                    self.assertEqual(cards.get_attribute("href"), root + work)

                self.page.locator(".console-page-head a").click()
                self.page.wait_for_url(E2E.web_origin() + root + "?character=deepseek")
                self.assertEqual(cards.count(), 15)

                self.go(root + "?" + urlencode({"tag": source, "character": "gpt"}))
                self.assertEqual(cards.count(), 0)
                self.assertTrue(self.page.locator('[data-slot="empty-title"]').is_visible())
                self.page.locator("[data-work-listing] a").click()
                self.page.wait_for_url(E2E.web_origin() + root)
                self.assertEqual(cards.count(), 24)


class NoScriptCharacterTagsTest(CharacterTagsTest):
    java_script_enabled = False
