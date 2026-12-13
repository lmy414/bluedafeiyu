/**
 * PR 合并前的 Issue 关联校验（只读）。
 *
 * 规则：目标为 main 的 PR 正文必须恰好有一行独立的 `Closes #编号`。该 Issue 必须位于本仓库、
 * 存在、开放、不是 PR，且创建时间早于 PR 所有提交中最早的作者时间。标题、正文其他位置和
 * 提交信息不允许出现 close/fix/resolve 类关闭声明，也不允许引用外部仓库；Issue 被迁移或
 * 重定向到其他仓库时按失败处理。
 *
 * 安全边界：只读取 GitHub REST API 和本地事件 JSON，不执行 PR 代码、不读取 secrets。
 * 时间证据边界：提交作者时间由提交者自报，可被 rebase 或 amend 改写；Issue 创建时间是
 * GitHub 服务端时间。本检查只能验证声明的先后，不能证明实际创作顺序。
 */

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const apiVersion = '2022-11-28';
const maxPullCommits = 250;
const pageSize = 100;
const sourceNames = { title: '标题', body: '正文' };

function closingRegex() {
  return new RegExp(
    '\\b(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?)\\b\\s*[:：]?\\s*' +
      '(?:(?<repo>[A-Za-z0-9_.-]+\\/[A-Za-z0-9_.-]+))?\\s*\\[?\\s*' +
      '(?:#(?<number>\\d+)|https?:\\/\\/(?:www\\.)?github\\.com\\/(?<urlRepo>[A-Za-z0-9_.-]+\\/[A-Za-z0-9_.-]+)\\/issues\\/(?<urlNumber>\\d+))' +
      '(?:\\s*\\]\\([^)]*\\))?',
    'gi',
  );
}

function normalizeText(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '');
}

function display(value, max = 120) {
  const text = String(value ?? '')
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 去掉不会触发 GitHub 关闭行为的片段：HTML 注释、围栏代码、行内代码。
 * 保留行数，便于报告原始行号。
 */
function sanitizeLines(value, { fenced }) {
  const lines = normalizeText(value).split('\n');
  const result = [];
  let fence = null;
  let inComment = false;

  for (const rawLine of lines) {
    if (fenced && fence !== null) {
      const marker = rawLine.match(/^ {0,3}(`{3,}|~{3,})/);
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
      result.push('');
      continue;
    }

    let current = rawLine;
    if (inComment) {
      const end = current.indexOf('-->');
      if (end === -1) {
        result.push('');
        continue;
      }
      current = current.slice(end + 3);
      inComment = false;
    } else if (fenced) {
      const marker = current.match(/^ {0,3}(`{3,}|~{3,})/);
      if (marker) {
        fence = marker[1];
        result.push('');
        continue;
      }
    }

    // 先去掉行内代码，避免把代码里的 <!-- 当成注释开头。
    current = current.replace(/`+[^`]*`+/g, ' ');

    while (true) {
      const start = current.indexOf('<!--');
      if (start === -1) break;
      const end = current.indexOf('-->', start + 4);
      if (end === -1) {
        current = current.slice(0, start);
        inComment = true;
        break;
      }
      current = `${current.slice(0, start)} ${current.slice(end + 3)}`;
    }

    result.push(current);
  }

  return result;
}

function scanClosingReferences(value, { source, fenced }) {
  const sanitized = sanitizeLines(value, { fenced });
  const sanitizedText = sanitized.join('\n');
  // 原文保留零宽字符，用于识别试图伪装的关闭声明。
  const rawLines = String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const references = [];

  for (const match of sanitizedText.matchAll(closingRegex())) {
    const index = match.index ?? 0;
    const line = sanitizedText.slice(0, index).split('\n').length;
    const lineText = sanitized[line - 1] ?? '';
    const rawLine = rawLines[line - 1] ?? '';
    const groups = match.groups ?? {};
    const repository = groups.repo ?? groups.urlRepo ?? null;
    const number = Number(groups.number ?? groups.urlNumber);
    const keyword = /^[A-Za-z]+/.exec(match[0])?.[0] ?? '';
    const canonical =
      source === 'body' &&
      /^closes(?:[ \t]+:?[ \t]*|:[ \t]*)#\d+[ \t]*$/i.test(lineText) &&
      !/[\u200B-\u200D\u2060\uFEFF]/.test(rawLine);

    references.push({
      source,
      line,
      keyword,
      number,
      repository,
      standalone: canonical,
      raw: display(rawLine),
    });
  }

  return references;
}

/**
 * 提交信息也会触发 GitHub 的自动关闭，且不经过 Markdown 渲染，因此按原文扫描。
 */
function scanCommitMessage(message) {
  const text = normalizeText(message);
  const references = [];

  for (const match of text.matchAll(closingRegex())) {
    const groups = match.groups ?? {};
    references.push({
      keyword: /^[A-Za-z]+/.exec(match[0])?.[0] ?? '',
      number: Number(groups.number ?? groups.urlNumber),
      repository: groups.repo ?? groups.urlRepo ?? null,
    });
  }

  return references;
}

/**
 * 纯文本分析，不访问网络。成功时 reference 为正文中唯一的独立关闭声明。
 */
export function analyzeClosingDeclaration({ title = '', body = '', repository }) {
  const titleRefs = scanClosingReferences(title, { source: 'title', fenced: false });
  const bodyRefs = scanClosingReferences(body, { source: 'body', fenced: true });
  const repo = String(repository ?? '').toLowerCase();
  const isLocal = (ref) => !ref.repository || ref.repository.toLowerCase() === repo;
  const errors = [];

  for (const ref of [...titleRefs, ...bodyRefs].filter((item) => !isLocal(item))) {
    errors.push(
      `${sourceNames[ref.source]}第 ${ref.line} 行的关闭声明引用了外部仓库 ${ref.repository}，只允许 ${repository} 的 Issue。`,
    );
  }

  for (const ref of titleRefs) {
    errors.push(`标题不能包含关闭声明（${ref.keyword} #${ref.number}）；只在正文单独一行写 Closes #编号。`);
  }

  const localBodyRefs = bodyRefs.filter(isLocal);
  if (localBodyRefs.length === 1) {
    const [reference] = localBodyRefs;
    if (!reference.standalone) {
      errors.push(
        `正文第 ${reference.line} 行的关闭声明必须单独成行，只写 Closes #编号，不能加缩进、列表符号、加粗、句号或其他文字：${reference.raw}`,
      );
    } else if (!Number.isSafeInteger(reference.number) || reference.number < 1) {
      errors.push(`关闭声明中的 Issue 编号无效：${reference.raw}`);
    }
  } else if (localBodyRefs.length === 0) {
    if (bodyRefs.length === 0) {
      errors.push('未找到关闭声明；请在 PR 正文中单独一行写 Closes #编号，引用事先建立的本仓库 Issue。');
    }
  } else {
    const detail = localBodyRefs.map((ref) => `第 ${ref.line} 行 ${ref.keyword} #${ref.number}`).join('、');
    errors.push(`正文有 ${localBodyRefs.length} 处关闭声明（${detail}），只能保留一个独立的 Closes #编号 行。`);
  }

  return {
    ok: errors.length === 0,
    errors,
    reference: errors.length === 0 ? localBodyRefs[0] : null,
  };
}

function fail(errors) {
  return { ok: false, errors: Array.isArray(errors) ? errors : [errors] };
}

/**
 * 解析 GitHub API 的 repository_url 或网页 Issue 链接，确认实际归属仓库与编号。
 * 迁移后的 Issue 会经重定向或返回新仓库的地址，必须拒绝。
 */
function parseIssueLocation(value) {
  if (typeof value !== 'string') return null;
  try {
    const parts = new URL(value).pathname.split('/').filter(Boolean);
    const repoIndex = parts.lastIndexOf('repos');
    if (repoIndex !== -1 && parts.length >= repoIndex + 3) {
      return { repository: `${parts[repoIndex + 1]}/${parts[repoIndex + 2]}`.toLowerCase(), number: null };
    }
    const issueIndex = parts.lastIndexOf('issues');
    if (issueIndex >= 2) {
      return {
        repository: `${parts[issueIndex - 2]}/${parts[issueIndex - 1]}`.toLowerCase(),
        number: Number(parts[issueIndex + 1]),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function createGitHubClient({ token, apiUrl = 'https://api.github.com', fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('缺少 fetch 实现。');
  const baseUrl = String(apiUrl).replace(/\/+$/, '');

  async function request(path, { allowNotFound = false, followRedirects = true } = {}) {
    const headers = {
      accept: 'application/vnd.github+json',
      'x-github-api-version': apiVersion,
      'user-agent': 'bluedafeiyu-issue-policy',
    };
    if (token) headers.authorization = `Bearer ${token}`;

    let response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        headers,
        redirect: followRedirects ? 'follow' : 'manual',
      });
    } catch (error) {
      throw new Error(`GitHub 只读 API 请求失败：${messageOf(error)}`, { cause: error });
    }

    if (!followRedirects && (response.redirected || (response.status >= 300 && response.status < 400))) {
      throw new Error(
        `GitHub 只读 API 返回重定向 HTTP ${response.status}，已按失败处理；Issue 可能已被迁移到其他仓库。`,
      );
    }

    if (response.status === 404 && allowNotFound) return { status: 404, data: null };
    if (!response.ok) {
      let detail = '';
      try {
        const payload = await response.json();
        if (payload?.message) detail = `：${display(payload.message)}`;
      } catch {
        // 错误响应不一定是 JSON，保留状态码即可。
      }
      throw new Error(`GitHub 只读 API 返回 HTTP ${response.status}${detail}`);
    }

    return { status: response.status, data: await response.json() };
  }

  return {
    getIssue(owner, repo, number) {
      return request(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${number}`, {
        allowNotFound: true,
        followRedirects: false,
      });
    },
    async listPullCommits(owner, repo, number, page) {
      const result = await request(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${number}/commits` +
          `?per_page=${pageSize}&page=${page}`,
      );
      if (!Array.isArray(result.data)) throw new Error('GitHub 只读 API 返回的提交列表格式无效。');
      return result.data;
    },
  };
}

function shortSha(sha) {
  return sha ? sha.slice(0, 7) : '未知提交';
}

/**
 * 通过只读 API 核验事件中的 PR。client 可注入，便于测试。
 */
export async function evaluatePullRequest({ event, client }) {
  const pullRequest = event?.pull_request;
  const repository = event?.repository?.full_name;
  if (!pullRequest) return fail('事件载荷缺少 pull_request，无法校验。');
  if (!repository || !repository.includes('/')) return fail('无法从事件载荷确定仓库。');
  if (pullRequest.base?.repo?.full_name && pullRequest.base.repo.full_name !== repository) {
    return fail(`PR 目标仓库 ${pullRequest.base.repo.full_name} 与当前仓库 ${repository} 不一致。`);
  }

  const baseRef = pullRequest.base?.ref ?? '(未知)';
  if (baseRef !== 'main') {
    return { ok: true, skipped: true, message: `目标分支为 ${baseRef}，仅校验目标为 main 的 PR。` };
  }
  if (!Number.isInteger(pullRequest.number) || pullRequest.number < 1) {
    return fail('事件载荷缺少有效的 PR 编号。');
  }

  const analysis = analyzeClosingDeclaration({
    title: pullRequest.title ?? '',
    body: pullRequest.body ?? '',
    repository,
  });
  if (!analysis.ok) return fail(analysis.errors);

  const issueNumber = analysis.reference.number;
  const [owner, repo] = repository.split('/');

  let issueResult;
  try {
    issueResult = await client.getIssue(owner, repo, issueNumber);
  } catch (error) {
    return fail(`读取 Issue #${issueNumber} 失败，已按失败处理：${messageOf(error)}`);
  }
  if (issueResult.status === 404 || !issueResult.data) {
    return fail(`Issue #${issueNumber} 不存在于 ${repository}；请先建立 Issue 再提交 PR。`);
  }

  const issue = issueResult.data;
  const location = parseIssueLocation(issue.repository_url) ?? parseIssueLocation(issue.html_url);
  if (!location) {
    return fail(`无法确认 Issue #${issueNumber} 的所属仓库；已按失败处理，请人工核验。`);
  }
  if (location.repository !== repository.toLowerCase()) {
    return fail(
      `Issue #${issueNumber} 实际位于 ${location.repository}，不是本仓库 ${repository}；` +
        '不接受被迁移或重定向到其他仓库的 Issue。',
    );
  }
  if (issue.number !== issueNumber || (location.number !== null && location.number !== issueNumber)) {
    return fail(`GitHub API 返回的 Issue 编号与声明的 #${issueNumber} 不一致；不接受重定向后的其他 Issue。`);
  }
  if (issue.pull_request) {
    return fail(`#${issueNumber} 是 PR，不是 Issue；请关联事先建立的本仓库 Issue。`);
  }
  if (issue.state !== 'open') {
    return fail(`Issue #${issueNumber} 状态为 ${issue.state ?? '未知'}，只有开放的 Issue 才能作为关闭目标。`);
  }

  const commits = [];
  for (let page = 1; ; page += 1) {
    let batch;
    try {
      batch = await client.listPullCommits(owner, repo, pullRequest.number, page);
    } catch (error) {
      return fail(`读取 PR #${pullRequest.number} 的提交失败，已按失败处理：${messageOf(error)}`);
    }
    commits.push(...batch);
    if (commits.length >= maxPullCommits) {
      return fail(
        `PR #${pullRequest.number} 的提交数达到 GitHub 对 PR 提交列表的 ${maxPullCommits} 条上限，` +
          '无法确认最早改动提交；请拆分 PR 或人工核验。',
      );
    }
    if (batch.length < pageSize) break;
  }
  if (!commits.length) return fail(`PR #${pullRequest.number} 没有可比较的提交。`);

  for (const commit of commits) {
    const message = commit.commit?.message;
    if (typeof message !== 'string') {
      return fail(
        `提交 ${shortSha(commit.sha)} 缺少提交信息，无法确认不会关闭其他 Issue；已按失败处理，请整理提交后重试。`,
      );
    }
    const references = scanCommitMessage(message);
    if (references.length) {
      const detail = references
        .map((ref) => `${ref.keyword} ${ref.repository ? `${ref.repository}#` : '#'}${ref.number}`)
        .join('、');
      return fail(
        `提交 ${shortSha(commit.sha)} 的信息包含关闭声明（${detail}）；合并后可能关闭其他 Issue。` +
          '请改写提交信息，只在 PR 正文单独一行写 Closes #编号。',
      );
    }
  }

  const dated = commits.map((commit) => ({
    sha: String(commit.sha ?? ''),
    authoredAt: commit.commit?.author?.date ?? null,
  }));
  const missing = dated.filter((commit) => !commit.authoredAt || Number.isNaN(Date.parse(commit.authoredAt)));
  if (missing.length) {
    return fail(`有 ${missing.length} 个提交缺少可解析的作者时间，无法确认与 Issue 的先后；请整理提交后重试。`);
  }

  const earliest = dated.reduce((min, commit) =>
    Date.parse(commit.authoredAt) < Date.parse(min.authoredAt) ? commit : min,
  );
  const issueCreatedAt = Date.parse(issue.created_at);
  if (Number.isNaN(issueCreatedAt)) return fail(`Issue #${issueNumber} 缺少有效的创建时间。`);

  const earliestAt = Date.parse(earliest.authoredAt);
  if (!(issueCreatedAt < earliestAt)) {
    return fail(
      `Issue #${issueNumber} 创建于 ${new Date(issueCreatedAt).toISOString()}，` +
        `不早于最早改动提交 ${shortSha(earliest.sha)} 的作者时间 ${new Date(earliestAt).toISOString()}；` +
        '请先建立 Issue 再提交改动。作者时间可被改写，见证据边界说明。',
    );
  }

  return {
    ok: true,
    skipped: false,
    pullRequest: {
      number: pullRequest.number,
      baseRef,
      headSha: pullRequest.head?.sha ?? null,
    },
    issue: {
      number: issueNumber,
      title: issue.title ?? '',
      createdAt: new Date(issueCreatedAt).toISOString(),
      url: issue.html_url ?? null,
    },
    commits: {
      count: commits.length,
      earliest: { sha: earliest.sha, authoredAt: new Date(earliestAt).toISOString() },
    },
    evidence:
      '提交作者时间由提交者自报并可被 rebase 或 amend 改写，Issue 创建时间为 GitHub 服务端时间；' +
      '本检查只能验证声明的先后，不能证明实际创作顺序，单一 Issue 的语义仍由审查核实。',
  };
}

export function formatResult(result) {
  if (result.skipped) return [result.message];
  if (!result.ok) return result.errors;
  return [
    `通过：PR #${result.pullRequest.number}（head ${shortSha(result.pullRequest.headSha)}）` +
      `关联 Issue #${result.issue.number}「${display(result.issue.title, 80)}」。`,
    `Issue 创建于 ${result.issue.createdAt}；最早改动提交 ${shortSha(result.commits.earliest.sha)} ` +
      `作者时间为 ${result.commits.earliest.authoredAt}（共 ${result.commits.count} 个提交）。`,
    `证据边界：${result.evidence}`,
  ];
}

function escapeWorkflowCommand(value) {
  return value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

function reportError(message) {
  const text = display(message, 1000);
  if (process.env.GITHUB_ACTIONS === 'true') {
    console.error(`::error title=issue-policy::${escapeWorkflowCommand(text)}`);
    return;
  }
  console.error(`错误：${text}`);
}

async function main() {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath) throw new Error('缺少 GITHUB_EVENT_PATH，无法读取 PR 事件。');

  const event = JSON.parse(await readFile(eventPath, 'utf8'));
  const client = createGitHubClient({
    token: process.env.GITHUB_TOKEN,
    apiUrl: process.env.GITHUB_API_URL,
  });
  const result = await evaluatePullRequest({ event, client });

  for (const line of formatResult(result)) {
    if (result.ok) console.log(line);
    else reportError(line);
  }
  if (!result.ok) process.exitCode = 1;
}

const entry = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : '';
if (entry && import.meta.url === entry) {
  main().catch((error) => {
    reportError(messageOf(error) || 'Issue 关联校验执行失败。');
    process.exitCode = 1;
  });
}
