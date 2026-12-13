import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  analyzeClosingDeclaration,
  createGitHubClient,
  evaluatePullRequest,
} from '../../scripts/quality/issue-policy.mjs';

const repository = 'lmy414/bluedafeiyu';
const issueUrl = `https://github.com/${repository}/issues/85`;

function issuePayload(overrides = {}) {
  return {
    number: 85,
    title: '在合并前校验 PR 只关联一个事先建立的本仓库 Issue',
    state: 'open',
    created_at: '2026-12-01T00:00:00Z',
    html_url: issueUrl,
    ...overrides,
  };
}

function commitRecord({
  sha = 'c'.repeat(40),
  date = '2026-12-02T00:00:00Z',
  author = true,
  message = 'fix: 调整投稿状态',
} = {}) {
  return {
    sha,
    commit: {
      author: author ? { date } : null,
      committer: { date },
      message,
    },
  };
}

function pullRequestEvent({
  body = '变更说明\n\nCloses #85\n',
  title = '修复投稿状态',
  baseRef = 'main',
  number = 101,
  ...overrides
} = {}) {
  return {
    repository: { full_name: repository },
    pull_request: {
      number,
      title,
      body,
      base: { ref: baseRef, sha: 'a'.repeat(40), repo: { full_name: repository } },
      head: { sha: 'b'.repeat(40) },
      ...overrides,
    },
  };
}

function createFakeGitHub({ issue = issuePayload(), commitPages = [[commitRecord()]], calls = [] } = {}) {
  return async (url, options = {}) => {
    const parsed = new URL(url);
    calls.push({
      path: parsed.pathname,
      page: Number(parsed.searchParams.get('page') ?? '1'),
      headers: options.headers ?? {},
    });

    if (/\/issues\/\d+$/.test(parsed.pathname)) {
      if (issue === null) {
        return new Response(JSON.stringify({ message: 'Not Found' }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        });
      }
      return Response.json(issue);
    }

    if (/\/pulls\/\d+\/commits$/.test(parsed.pathname)) {
      const page = Number(parsed.searchParams.get('page') ?? '1');
      return Response.json(commitPages[page - 1] ?? []);
    }

    return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
  };
}

async function runPolicy({
  payload = pullRequestEvent(),
  issue = issuePayload(),
  commitPages = [[commitRecord()]],
  fetchImpl,
} = {}) {
  const calls = [];
  const client = createGitHubClient({
    token: 'test-token',
    fetchImpl: fetchImpl ?? createFakeGitHub({ issue, commitPages, calls }),
  });
  const result = await evaluatePullRequest({ event: payload, client });
  return { result, calls };
}

const acceptedBodies = [
  { name: '标准独立行', body: '变更说明\n\nCloses #85\n' },
  { name: '冒号与尾随空格', body: '说明\n\nCloses: #85   \n' },
  {
    name: '普通编号和链接不算关闭声明',
    body: '说明\n\n参考 #85 与 https://github.com/lmy414/bluedafeiyu/issues/85\n\nCloses #85\n',
  },
  { name: '注释旁的真实关闭仍有效', body: '<!-- 说明 -->\nCloses #85\n' },
  { name: 'CRLF 换行', body: '说明\r\n\r\nCloses #85\r\n' },
  { name: '标题普通提及编号不误判', title: '关于 #85 的修复', body: '说明\n\nCloses #85\n' },
];

for (const item of acceptedBodies) {
  test(`接受：${item.name}`, () => {
    const result = analyzeClosingDeclaration({
      title: item.title ?? '修复投稿状态',
      body: item.body,
      repository,
    });
    assert.equal(result.ok, true, result.errors.join('\n'));
    assert.equal(result.reference.number, 85);
  });
}

const rejectedBodies = [
  { name: '没有关闭声明', body: '说明\n\n参考 #85\n', pattern: /未找到关闭声明/ },
  { name: '重复关闭同一 Issue', body: 'Closes #85\n\nCloses #85\n', pattern: /2 处关闭声明/ },
  { name: '同时使用多个关闭关键字', body: 'Closes #85\n\nFixes #86\n', pattern: /2 处关闭声明/ },
  { name: '关闭声明混在说明文字中', body: '这个 PR Closes #85，请合并\n', pattern: /单独成行/ },
  { name: '列表符号', body: '- Closes #85\n', pattern: /单独成行/ },
  { name: '缩进成代码块', body: '    Closes #85\n', pattern: /单独成行/ },
  { name: '加粗', body: '**Closes #85**\n', pattern: /单独成行/ },
  { name: '句号', body: 'Closes #85.\n', pattern: /单独成行/ },
  { name: '关键字与编号之间没有空白', body: 'Closes#85\n', pattern: /单独成行/ },
  { name: '零宽字符伪装', body: 'C\u200Bloses #85\n', pattern: /单独成行/ },
  { name: '编号为零', body: 'Closes #0\n', pattern: /编号无效/ },
  { name: '引用外部仓库', body: 'Closes lmy414/other#85\n', pattern: /外部仓库/ },
  {
    name: '引用外部仓库链接',
    body: 'Closes https://github.com/lmy414/other/issues/85\n',
    pattern: /外部仓库/,
  },
  {
    name: 'markdown 链接形式',
    body: 'Closes [#85](https://github.com/lmy414/bluedafeiyu/issues/85)\n',
    pattern: /单独成行/,
  },
  { name: '围栏代码中的关闭不生效', body: '```\nCloses #85\n```\n', pattern: /未找到关闭声明/ },
  { name: '行内代码中的关闭不生效', body: '`Closes #85`\n', pattern: /未找到关闭声明/ },
  { name: 'HTML 注释中的关闭不生效', body: '<!-- Closes #85 -->\n', pattern: /未找到关闭声明/ },
  {
    name: '行内代码里的注释开头不能吞掉后续关闭',
    body: 'Closes #85\n`<!--`\nCloses #86\n',
    pattern: /2 处关闭声明/,
  },
  {
    name: '标题中的关闭声明',
    title: 'Fix #85 登录问题',
    body: '说明\n\nCloses #85\n',
    pattern: /标题不能包含关闭声明/,
  },
];

for (const item of rejectedBodies) {
  test(`拒绝：${item.name}`, () => {
    const result = analyzeClosingDeclaration({
      title: item.title ?? '修复投稿状态',
      body: item.body,
      repository,
    });
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), item.pattern);
  });
}

test('API：开放的本仓库 Issue 早于最早提交时通过', async () => {
  const { result, calls } = await runPolicy();

  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.skipped, false);
  assert.equal(result.issue.number, 85);
  assert.equal(result.issue.createdAt, '2026-12-01T00:00:00.000Z');
  assert.equal(result.commits.count, 1);
  assert.equal(result.pullRequest.headSha, 'b'.repeat(40));
  assert.match(result.evidence, /不能证明实际创作顺序/);
  assert.equal(calls[0].path, `/repos/${repository}/issues/85`);
  assert.equal(calls[0].headers.authorization, 'Bearer test-token');
  assert.equal(calls[1].path, `/repos/${repository}/pulls/101/commits`);
  assert.equal(calls[1].page, 1);
});

test('API：补改正文后重新校验，新增重复关闭会被拒绝', async () => {
  const first = await runPolicy();
  assert.equal(first.result.ok, true);

  const second = await runPolicy({
    payload: pullRequestEvent({ body: '变更说明\n\nCloses #85\nCloses #86\n' }),
  });
  assert.equal(second.result.ok, false);
  assert.match(second.result.errors.join('\n'), /2 处关闭声明/);
});

test('API：Issue 不存在时拒绝', async () => {
  const { result, calls } = await runPolicy({ issue: null });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /Issue #85 不存在/);
  assert.equal(calls.length, 1);
});

test('API：PR 冒充 Issue 时拒绝', async () => {
  const { result } = await runPolicy({
    issue: issuePayload({ pull_request: { url: issueUrl } }),
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /是 PR，不是 Issue/);
});

test('API：Issue 被迁移到其他仓库时拒绝', async () => {
  const { result } = await runPolicy({
    issue: issuePayload({
      repository_url: 'https://api.github.com/repos/lmy414/other',
      html_url: 'https://github.com/lmy414/other/issues/85',
    }),
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /实际位于 lmy414\/other，不是本仓库/);
});

test('API：网页链接指向其他仓库时拒绝', async () => {
  const { result } = await runPolicy({
    issue: issuePayload({ html_url: 'https://github.com/lmy414/other/issues/85' }),
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /实际位于 lmy414\/other，不是本仓库/);
});

test('API：Issue 编号与声明不一致时拒绝', async () => {
  const { result } = await runPolicy({
    issue: issuePayload({ number: 86, html_url: 'https://github.com/lmy414/bluedafeiyu/issues/86' }),
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /编号与声明的 #85 不一致/);
});

test('API：Issue 接口重定向时拒绝且不跟随', async () => {
  const redirectingFetch = async () => {
    const headers = { location: 'https://api.github.com/repos/lmy414/other/issues/85' };
    return new Response(null, { status: 301, headers });
  };

  const { result } = await runPolicy({ fetchImpl: redirectingFetch });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /重定向 HTTP 301/);
});

test('API：已关闭的 Issue 不能作为关闭目标', async () => {
  const { result } = await runPolicy({
    issue: issuePayload({ state: 'closed' }),
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /只有开放的 Issue/);
});

test('API：Issue 晚于最早提交时拒绝', async () => {
  const { result } = await runPolicy({
    issue: issuePayload({ created_at: '2026-12-03T00:00:00Z' }),
    commitPages: [[commitRecord({ date: '2026-12-02T00:00:00Z' })]],
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /不早于最早改动提交/);
});

test('API：Issue 与最早提交同一秒时拒绝', async () => {
  const { result } = await runPolicy({
    issue: issuePayload({ created_at: '2026-12-02T00:00:00Z' }),
    commitPages: [[commitRecord({ date: '2026-12-02T00:00:00Z' })]],
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /不早于最早改动提交/);
});

test('API：分页读取全部提交，最早提交在第二页', async () => {
  const firstPage = Array.from({ length: 100 }, (_, index) =>
    commitRecord({
      sha: index.toString(16).padStart(40, '0'),
      date: '2026-12-05T00:00:00Z',
    }),
  );
  const secondPage = [commitRecord({ sha: 'e'.repeat(40), date: '2026-12-04T00:00:00Z' })];

  const { result, calls } = await runPolicy({ commitPages: [firstPage, secondPage] });

  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.equal(result.commits.count, 101);
  assert.equal(result.commits.earliest.sha, 'e'.repeat(40));
  assert.deepEqual(
    calls.filter((call) => call.path.endsWith('/commits')).map((call) => call.page),
    [1, 2],
  );
});

test('API：分页后第二页存在更早提交时按最早提交拒绝', async () => {
  const firstPage = Array.from({ length: 100 }, () =>
    commitRecord({
      date: '2026-12-05T00:00:00Z',
    }),
  );
  const secondPage = [commitRecord({ sha: 'e'.repeat(40), date: '2026-11-30T00:00:00Z' })];

  const { result } = await runPolicy({ commitPages: [firstPage, secondPage] });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /不早于最早改动提交/);
});

test('API：达到 GitHub 250 条提交上限时保守拒绝', async () => {
  const fullPage = Array.from({ length: 100 }, (_, index) =>
    commitRecord({
      sha: index.toString(16).padStart(40, '0'),
    }),
  );
  const lastPage = fullPage.slice(0, 50);

  const { result } = await runPolicy({ commitPages: [fullPage, fullPage, lastPage] });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /250 条上限/);
});

test('API：提交缺少作者时间时保守拒绝', async () => {
  const { result } = await runPolicy({
    commitPages: [[commitRecord({ author: false })]],
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /缺少可解析的作者时间/);
});

test('API：提交信息关闭其他 Issue 时拒绝', async () => {
  const { result } = await runPolicy({
    commitPages: [[commitRecord({ message: 'fix: 调整投稿状态\n\nFixes #86' })]],
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /提交 ccccccc 的信息包含关闭声明（Fixes #86）/);
  assert.match(result.errors.join('\n'), /只在 PR 正文单独一行写 Closes #编号/);
});

test('API：提交信息用链接关闭其他仓库的 Issue 时拒绝', async () => {
  const { result } = await runPolicy({
    commitPages: [
      [commitRecord({ message: 'fix: 调整投稿状态\n\nResolves https://github.com/lmy414/other/issues/86' })],
    ],
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /Resolves lmy414\/other#86/);
});

test('API：提交信息重复关闭已声明 Issue 也拒绝', async () => {
  const { result } = await runPolicy({
    commitPages: [[commitRecord({ message: 'fix: 调整投稿状态\n\nCloses #85' })]],
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /Closes #85/);
});

test('API：提交信息普通提及其他编号不误判', async () => {
  const { result } = await runPolicy({
    commitPages: [[commitRecord({ message: 'fix: 调整 #86 的投稿状态' })]],
  });

  assert.equal(result.ok, true, JSON.stringify(result.errors));
});

test('API：提交信息缺失时保守拒绝', async () => {
  const { result } = await runPolicy({
    commitPages: [[commitRecord({ message: null })]],
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /缺少提交信息/);
});

test('API：只读接口异常时保守拒绝', async () => {
  const failingFetch = async () =>
    new Response(JSON.stringify({ message: 'Server Error' }), {
      status: 500,
      headers: { 'content-type': 'application/json' },
    });

  const { result } = await runPolicy({ fetchImpl: failingFetch });

  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /HTTP 500/);
});

test('API：目标不是 main 时跳过且不调用接口', async () => {
  const { result, calls } = await runPolicy({
    payload: pullRequestEvent({ baseRef: 'dev' }),
  });

  assert.equal(result.ok, true);
  assert.equal(result.skipped, true);
  assert.match(result.message, /仅校验目标为 main/);
  assert.equal(calls.length, 0);
});

test('API：事件缺少 PR 或目标仓库不一致时拒绝', async () => {
  const missing = await runPolicy({ payload: { repository: { full_name: repository } } });
  assert.equal(missing.result.ok, false);
  assert.match(missing.result.errors.join('\n'), /缺少 pull_request/);

  const mismatch = await runPolicy({
    payload: pullRequestEvent({
      base: { ref: 'main', sha: 'a'.repeat(40), repo: { full_name: 'other/repo' } },
    }),
  });
  assert.equal(mismatch.result.ok, false);
  assert.match(mismatch.result.errors.join('\n'), /不一致/);
});

test('证据边界：作者时间可被改写，晚于 Issue 的实际改动也能通过声明比较', async () => {
  // 提交作者时间由提交者填写，可用 rebase 或 amend 改到 Issue 创建之后。
  // 本检查只能比较声明时间；即使通过，单一 Issue 的语义仍须人工审查。
  const { result } = await runPolicy({
    issue: issuePayload({ created_at: '2026-12-05T00:00:00Z' }),
    commitPages: [[commitRecord({ date: '2026-12-06T00:00:00Z' })]],
  });

  assert.equal(result.ok, true);
  assert.match(result.evidence, /不能证明实际创作顺序/);
});

const workflowPath = new URL('../../.github/workflows/issue-policy.yml', import.meta.url);

test('工作流：只响应 pull_request，固定检出 base 提交并限定 main', async () => {
  const source = await readFile(workflowPath, 'utf8');

  assert.match(source, /^ {2}pull_request:\r?$/m);
  assert.ok(!source.includes('pull_request_target'));
  assert.ok(source.includes('uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1'));
  assert.ok(source.includes('ref: ${{ github.event.pull_request.base.sha }}'));
  assert.ok(source.includes('persist-credentials: false'));
  assert.ok(source.includes("if: github.event.pull_request.base.ref == 'main'"));
});

test('工作流：首次引入走最小内联只读校验，往后只运行 base 校验器', async () => {
  const source = await readFile(workflowPath, 'utf8');

  assert.ok(source.includes('if [ -f scripts/quality/issue-policy.mjs ]; then'));
  assert.ok(source.includes('node scripts/quality/issue-policy.mjs'));
  assert.ok(source.includes("node <<'NODE'"));
  assert.ok(source.includes('Closes #85'));
  assert.ok(source.includes("redirect: 'manual'") || source.includes('redirect: "manual"'));
});
