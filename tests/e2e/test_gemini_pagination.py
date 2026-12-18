"""Follow the links emitted by the built Gemini archive without JavaScript."""

from __future__ import annotations

import unittest

from support import BrowserTestBase, E2E


class GeminiPaginationTest(BrowserTestBase, unittest.TestCase):
    java_script_enabled = False

    def test_archive_and_category(self) -> None:
        state = E2E.state
        assert state is not None
        with state.lock:
            role = {"id": "gemini", "name": "Gemini", "workCount": len(state.works)}
            state.characters.append(role)
            self.addCleanup(state.characters.remove, role)
            self.addCleanup(state.reset)
            category = next(item for item in state.categories if item["id"] == "illustration")
            for work in state.works.values():
                work.update(primaryCharacterId=role["id"], characterIds=[role["id"]], character=role,
                            characters=[role], categoryId=category["id"], category=category)

        languages = {"zh-CN": "", "zh-Hant": "/zh-hant", "en": "/en", "ja": "/ja"}
        for prefix in languages.values():
            for path in ("/characters/gemini", "/characters/gemini/illustration"):
                with self.subTest(prefix=prefix, path=path):
                    base = prefix + path
                    self.go(base)
                    self.page.locator(f'#archive-scope nav a[href="{base}?page=2"]').click()
                    self.page.wait_for_url(E2E.web_origin() + base + "?page=2")
                    self.assertEqual(self.page.locator('link[rel="canonical"]').get_attribute("href"), self.page.url)
                    self.assertEqual(self.page.locator('meta[name="robots"]').count(), 0)
                    alternates = self.page.locator('link[rel="alternate"][hreflang]')
                    self.assertEqual(alternates.count(), 5)
                    for lang, target in {**languages, "x-default": ""}.items():
                        self.assertEqual(self.page.locator(f'link[hreflang="{lang}"]').get_attribute("href"),
                                         E2E.web_origin() + target + path + "?page=2")
                    self.assertEqual(self.page.locator("[data-work-previous]").get_attribute("href"), base)
                    self.assertEqual(self.page.locator("[data-work-more]").count(), 0)
                    old = prefix + "/works/sample-work-30.html"
                    self.page.locator(f'.tile-link[href="{old}"]').click()
                    self.page.wait_for_url(E2E.web_origin() + old)
                    group = "category" if path.endswith("/illustration") else "characters"
                    back = self.page.locator(f'main [data-work-group="{group}"] a[href="{base}"]')
                    self.assertEqual(back.count(), 1)
                    back.click()
                    self.page.wait_for_url(E2E.web_origin() + base)
                    self.assertEqual(self.page.locator('link[rel="canonical"]').get_attribute("href"), self.page.url)
