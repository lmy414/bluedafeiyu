"""Admin regressions against the existing static admin build and fixture API."""

from __future__ import annotations

import re
import unittest

from support import BrowserTestBase, E2E


class AdminTest(BrowserTestBase, unittest.TestCase):
    def setUp(self) -> None:
        assert E2E.state is not None
        E2E.state.reset()
        super().setUp()

    def tearDown(self) -> None:
        assert E2E.state is not None
        E2E.state.reset()
        super().tearDown()

    def login(self) -> None:
        self.goto_admin("/admin/works?id=sample-work-01")
        self.page.wait_for_url(re.compile(r".*/admin/login\?.*"), timeout=15_000)
        self.assertEqual(self.page.locator("h1").inner_text(), "管理员登录")
        self.page.locator('input[name="email"]').fill("e2e@example.invalid")
        self.page.locator('input[name="password"]').fill("local-e2e-only")
        self.page.get_by_role("button", name="登录").click()
        self.page.wait_for_url(re.compile(r".*/admin/works\?id=sample-work-01$"), timeout=15_000)
        self.page.locator('input[name="name"]').wait_for(state="visible")
        self.assertEqual(self.page.locator('input[name="name"]').input_value(), "样例作品 01")
        self.assertTrue(self.page.get_by_role("heading", name="样例作品 01", exact=True).is_visible())
        self.assertEqual(E2E.state.login_count, 1)

    def test_admin_edit_cancel_and_required_validation(self) -> None:
        self.login()

        # 收起只关闭详情面板，不发送写请求。
        patches_before_cancel = len(E2E.state.patch_bodies)
        self.page.get_by_role("button", name="收起").click()
        self.page.locator('input[name="name"]').wait_for(state="detached")
        self.assertNotIn("id=", self.page.url)
        self.assertEqual(len(E2E.state.patch_bodies), patches_before_cancel)

        self.goto_admin("/admin/works?id=sample-work-01")
        self.page.locator('input[name="name"]').wait_for(state="visible")
        self.page.locator('input[name="name"]').fill("样例作品 01 · 已编辑")
        with self.page.expect_response(
            lambda response: response.request.method == "PATCH"
            and response.url.endswith("/api/v1/admin/works/sample-work-01")
        ) as response_info:
            self.page.get_by_role("button", name="保存作品").click()
        response = response_info.value
        self.assertEqual(response.status, 200)
        self.page.locator('[data-slot="toast-title"]').filter(has_text="作品资料已保存").wait_for(state="visible")
        self.page.locator('input[name="name"]').wait_for(state="visible")
        self.assertEqual(self.page.locator('input[name="name"]').input_value(), "样例作品 01 · 已编辑")
        self.assertEqual(len(E2E.state.patch_bodies), patches_before_cancel + 1)
        self.assertEqual(E2E.state.patch_bodies[-1], {"name": "样例作品 01 · 已编辑"})
        self.assertEqual(E2E.state.works["sample-work-01"]["name"], "样例作品 01 · 已编辑")

        # 浏览器原生必填校验阻止空名称提交，后台不会收到 PATCH。
        patches_before_invalid = len(E2E.state.patch_bodies)
        name = self.page.locator('input[name="name"]')
        name.fill("")
        name.press("Enter")
        self.page.wait_for_timeout(500)
        self.assertTrue(name.evaluate("(element) => element.validity.valueMissing"))
        self.assertNotEqual(name.evaluate("(element) => element.validationMessage"), "")
        self.assertEqual(len(E2E.state.patch_bodies), patches_before_invalid)
        self.assertEqual(self.page.locator('input[name="name"]:invalid').count(), 1)
        self.assertTrue(self.page.get_by_role("heading", name="样例作品 01 · 已编辑", exact=True).is_visible())
