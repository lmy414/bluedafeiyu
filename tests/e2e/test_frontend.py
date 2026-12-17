"""Public frontend regressions against the existing Astro server build."""

from __future__ import annotations

import re
import unittest

from support import BrowserTestBase, E2E


class FrontendTest(BrowserTestBase, unittest.TestCase):
    def card_titles(self) -> list[str]:
        return self.page.locator("[data-work-card] .tile-link").evaluate_all(
            "(elements) => elements.map((element) => element.getAttribute('aria-label') || '')"
        )

    def wait_for_cards(self, count: int) -> None:
        self.page.wait_for_function(
            "(count) => document.querySelectorAll('[data-work-card]').length === count",
            arg=count,
        )

    def test_desktop_gallery_pagination(self) -> None:
        self.go("/")
        self.assertEqual(self.page.locator("h1").first.inner_text(), "蓝色大肥鱼")
        self.assertEqual(self.page.locator("#latest-works").inner_text(), "最新作品")
        self.wait_for_cards(24)
        self.assertEqual(len(self.card_titles()), 24)
        self.assertTrue(self.card_titles()[0].startswith("样例作品 01"))
        more = self.page.locator("[data-work-more]")
        self.assertTrue(more.is_visible())
        self.assertIn("page=2", more.get_attribute("href") or "")

        more.click()
        self.wait_for_cards(30)
        self.assertEqual(self.page.locator(".listing-status[data-work-status]").inner_text(), "已加载更多作品")
        self.assertEqual(self.page.locator("[data-work-more]").count(), 0)

    def test_mobile_navigation_and_detail(self) -> None:
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.go("/")
        toggle = self.page.locator("[data-nav-toggle]")
        self.assertTrue(toggle.is_visible())
        toggle.click()
        drawer = self.page.locator("#mobile-navigation")
        self.assertTrue(drawer.is_visible())
        self.assertGreater(drawer.locator('a[href="/en/"]').count(), 0)
        self.page.keyboard.press("Escape")
        drawer.wait_for(state="hidden")
        self.assertTrue(
            self.page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"),
            "手机首页出现横向滚动",
        )

        self.go("/works/sample-work-01.html")
        self.assertEqual(self.page.locator("h1").first.inner_text(), "样例作品 01")
        self.assertTrue(self.page.locator("main [data-view-image]").is_visible())
        original = self.page.locator("main [data-view-link=original]")
        self.assertTrue(original.is_visible())
        self.assertTrue((original.get_attribute("href") or "").startswith(E2E.api_origin() + "/fixture/"))
        self.assertEqual(original.get_attribute("target"), "_blank")
        self.assertTrue(
            self.page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"),
            "手机详情出现横向滚动",
        )

    def test_four_locales(self) -> None:
        cases = [
            ("/", "zh-CN", "蓝色大肥鱼", "样例作品 01"),
            ("/zh-hant/", "zh-Hant", "藍色大肥魚", "樣例作品 01"),
            ("/en/", "en", "DeepSeek Chan", "Sample Work 01"),
            ("/ja/", "ja", "DeepSeek Chan", "サンプル作品 01"),
        ]
        for path, language, heading, first_title in cases:
            with self.subTest(path=path):
                self.go(path)
                self.assertEqual(self.page.locator("html").get_attribute("lang"), language)
                self.assertEqual(self.page.locator("h1").first.inner_text(), heading)
                hreflangs = set(self.page.locator('link[rel="alternate"][hreflang]').evaluate_all(
                    "(links) => links.map((link) => link.getAttribute('hreflang'))"
                ))
                self.assertTrue({"zh-CN", "zh-Hant", "en", "ja"}.issubset(hreflangs), hreflangs)
                canonical = self.page.locator('link[rel="canonical"]').get_attribute("href") or ""
                self.assertTrue(canonical.startswith(E2E.web_origin() + path), canonical)
                self.assertEqual(self.card_titles()[0], first_title)
                self.go(path + "works/sample-work-01.html")
                self.assertEqual(self.page.locator("h1").first.inner_text(), first_title)

    def test_filters_and_empty_recovery(self) -> None:
        self.go("/?category=meme")
        self.assertEqual(self.page.locator("h1").first.inner_text(), "梗图")
        self.wait_for_cards(15)
        badges = self.page.locator("[data-work-card] .tile-top-bar").all_inner_texts()
        self.assertTrue(all("梗图" in text for text in badges), badges)

        self.go("/?tag=表情包")
        self.wait_for_cards(15)
        self.assertIn("表情包", self.page.locator("h1").first.inner_text())

        self.go("/?q=绝对不存在的关键词")
        self.page.get_by_text("没有匹配的作品").wait_for()
        clear = self.page.get_by_role("link", name="清除筛选")
        self.assertTrue(clear.is_visible())
        self.assertEqual(clear.get_attribute("href"), "/")
        clear.click()
        self.page.wait_for_url(re.compile(r"^" + re.escape(E2E.web_origin()) + r"/$"))
        self.wait_for_cards(24)


class NoScriptTest(BrowserTestBase, unittest.TestCase):
    java_script_enabled = False

    def test_category_query_indexing(self) -> None:
        for root in ("/", "/zh-hant/", "/en/", "/ja/"):
            for category, count in (("meme", 15), ("standing", 0)):
                with self.subTest(root=root, category=category):
                    self.go(f"{root}?category={category}")
                    self.assertEqual(self.page.locator("[data-work-card]").count(), count)
                    self.assertEqual(self.page.locator('link[rel="canonical"]').get_attribute("href"), E2E.web_origin() + root)
                    self.assertEqual(self.page.locator('meta[name="robots"]').get_attribute("content"), "noindex,follow")
                    self.assertEqual(self.page.locator('link[rel="alternate"][hreflang]').count(), 0)
                    if not count:
                        self.assertEqual(self.page.locator("[data-work-listing] a").get_attribute("href"), root)
                        self.assertGreater(self.page.locator('a[hreflang="en"][href="/en/?category=standing"]').count(), 0)

    def test_inactive_category_query_keeps_base_view_indexable(self) -> None:
        for path, count in (
            ("/?category=", 24),
            ("/?category=unknown", 24),
            ("/categories/meme", 15),
            ("/categories/meme?category=standing", 15),
            ("/categories/meme?category=meme", 15),
        ):
            with self.subTest(path=path):
                self.go(path)
                self.assertEqual(self.page.locator("[data-work-card]").count(), count)
                self.assertEqual(self.page.locator('meta[name="robots"]').count(), 0)
                self.assertEqual(self.page.locator('link[rel="alternate"][hreflang]').count(), 5)

    def test_no_script_category_and_detail(self) -> None:
        self.go("/")
        self.assertNotIn("js", (self.page.locator("html").get_attribute("class") or "").split())
        self.page.locator(".category-tabs a").filter(has_text="梗图").click()
        self.page.wait_for_url("**/categories/meme")
        self.assertEqual(self.page.locator("h1").first.inner_text(), "梗图")
        self.assertEqual(self.page.locator("[data-work-card]").count(), 15)

        self.page.locator("[data-work-card] .tile-link").first.click()
        self.page.wait_for_url(re.compile(r".*/works/sample-work-\d+\.html$"))
        self.assertRegex(self.page.locator("h1").first.inner_text(), r"^样例作品 \d{2}$")
        original = self.page.locator("main [data-view-link=original]")
        self.assertTrue((original.get_attribute("href") or "").startswith(E2E.api_origin() + "/fixture/"))
        self.assertTrue(self.page.locator("main a.wb-exit").is_visible())
        self.assertEqual(self.page.locator("main a.wb-exit").get_attribute("href"), "/")
        self.assertTrue(self.page.locator("main [data-work-group=category] a").first.is_visible())

        self.go("/?page=2")
        self.assertEqual(self.page.locator("[data-work-card]").count(), 6)
        self.assertTrue(self.page.locator("[data-work-previous]").is_visible())
        self.page.locator("[data-work-previous]").click()
        self.page.wait_for_url(re.compile(r"^" + re.escape(E2E.web_origin()) + r"/$"))
        self.assertEqual(self.page.locator("[data-work-card]").count(), 24)
