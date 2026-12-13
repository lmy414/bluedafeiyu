#!/usr/bin/env python3
"""Run the isolated browser regression against existing frontend and admin builds.

Usage (from the repository root):

    python -P tests/e2e/run.py
    python -P tests/e2e/run.py --headed
    python -P tests/e2e/run.py -k admin

The script never builds or deploys anything, never uses `.build`, credentials or
online data, and binds its own temporary API/web ports on 127.0.0.1.
"""

from __future__ import annotations

import argparse
import sys
import time
import traceback
import unittest
from pathlib import Path
from urllib.parse import urlsplit

# Keep the checkout clean when the regression imports its local modules.
sys.dont_write_bytecode = True

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from support import E2E, PrerequisiteError, print_environment  # noqa: E402


class DiagnosticResult(unittest.TextTestResult):
    def _capture(self, test: unittest.TestCase) -> None:
        E2E.failed = True
        try:
            capture = getattr(test, "capture_diagnostics", None)
            if capture:
                capture(test.id())
        except Exception:
            traceback.print_exc()

    def addFailure(self, test: unittest.TestCase, err: tuple[type[BaseException], BaseException, object]) -> None:
        self._capture(test)
        super().addFailure(test, err)

    def addError(self, test: unittest.TestCase, err: tuple[type[BaseException], BaseException, object]) -> None:
        self._capture(test)
        super().addError(test, err)


def iter_tests(suite: unittest.TestSuite):
    for item in suite:
        if isinstance(item, unittest.TestSuite):
            yield from iter_tests(item)
        else:
            yield item


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="蓝色大肥鱼前台与后台隔离浏览器回归")
    parser.add_argument("--headed", action="store_true", help="显示 Chromium 窗口，便于观察失败")
    parser.add_argument("--keep-artifacts", action="store_true", help="成功时也保留临时诊断目录")
    parser.add_argument("-k", "--pattern", default="", help="只运行 id 中包含该字符串的测试")
    parser.add_argument("-v", "--verbose", action="store_true", help="输出 unittest 详细名称")
    args = parser.parse_args(argv)

    started = time.monotonic()
    try:
        E2E.start(headed=args.headed, keep_artifacts=args.keep_artifacts)
    except PrerequisiteError as error:
        print(f"启动失败：{error}", file=sys.stderr)
        return 2
    except Exception:
        print("启动失败：", file=sys.stderr)
        traceback.print_exc()
        E2E.stop()
        return 2

    print_environment()
    result: DiagnosticResult | None = None
    exit_code = 1
    try:
        suite = unittest.defaultTestLoader.discover(str(HERE), pattern="test_*.py", top_level_dir=str(HERE))
        if args.pattern:
            selected = [test for test in iter_tests(suite) if args.pattern.lower() in test.id().lower()]
            suite = unittest.TestSuite(selected)
        if not suite.countTestCases():
            print("没有找到测试。", file=sys.stderr)
            return 1

        runner = unittest.TextTestRunner(
            verbosity=2 if args.verbose else 1,
            resultclass=DiagnosticResult,
            stream=sys.stdout,
        )
        result = runner.run(suite)
        try:
            E2E.assert_no_production_access()
        except AssertionError as error:
            E2E.failed = True
            print(f"\n安全检查失败：{error}", file=sys.stderr)
            result.failures.append((suite, str(error)))
        if E2E.blocked_urls:
            hosts = sorted({urlsplit(url).hostname or url for url in E2E.blocked_urls})
            print(f"已中止的外部请求主机：{', '.join(hosts)}")
        if E2E.console_messages:
            print(f"浏览器 console 错误：{len(E2E.console_messages)} 条（失败诊断中保留）")
            if args.verbose:
                for message in E2E.console_messages[-10:]:
                    print(f"  console: {message}")
        if E2E.page_errors:
            print(f"未捕获脚本错误：{len(E2E.page_errors)} 条（失败诊断中保留）")
            if args.verbose:
                for message in E2E.page_errors[-10:]:
                    print(f"  pageerror: {message}")
        if E2E.failed_responses:
            print(f"本地 4xx/5xx 响应：{len(E2E.failed_responses)} 条（失败诊断中保留）")
            if args.verbose:
                for message in E2E.failed_responses[-10:]:
                    print(f"  response: {message}")
        exit_code = 0 if result.wasSuccessful() and not E2E.failed else 1
    except KeyboardInterrupt:
        E2E.failed = True
        print("\n已中断。", file=sys.stderr)
        exit_code = 130
    except Exception:
        E2E.failed = True
        print("回归运行异常：", file=sys.stderr)
        traceback.print_exc()
        exit_code = 1
    finally:
        E2E.stop()

    elapsed = time.monotonic() - started
    if result is not None:
        print(
            f"结果：{result.testsRun} 项，失败 {len(result.failures)}，错误 {len(result.errors)}，"
            f"用时 {elapsed:.1f}s"
        )
    if exit_code:
        print("浏览器回归失败。", file=sys.stderr)
        if E2E.artifacts_dir:
            print(f"诊断目录：{E2E.artifacts_dir}", file=sys.stderr)
    else:
        print("浏览器回归通过。")
        if args.keep_artifacts and E2E.artifacts_dir:
            print(f"诊断目录（已保留）：{E2E.artifacts_dir}")
    return exit_code


if __name__ == "__main__":
    sys.exit(main())
