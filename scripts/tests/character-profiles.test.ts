import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCharacterProfilePlan,
  CharacterProfileError,
  prepareCharacterProfileUpdates,
} from '../character-profile-plan.js';
import type { CharacterProfile, CharacterProfileUpdate, CharacterRecord } from '../character-profile-plan.js';

const baseProfile: CharacterProfile = {
  id: 'alpha',
  aliases: ['Alpha', '阿尔法'],
  description: 'Alpha娘是测试角色。',
  i18n: {
    en: { description: 'Alpha Chan is a test character.' },
    ja: { description: 'Alpha Chanはテストキャラクターです。' },
  },
};

const baseRow: CharacterRecord = {
  id: 'alpha',
  name: 'Alpha娘',
  aliases: ['Alpha'],
  description: '',
  i18n: { en: { name: 'Alpha Chan' }, ja: { name: 'Alpha Chan' } },
};

function profile(overrides: Partial<CharacterProfile> = {}): CharacterProfile {
  return { ...baseProfile, ...overrides };
}

function row(overrides: Partial<CharacterRecord> = {}): CharacterRecord {
  return { ...baseRow, ...overrides };
}

function applied(current: CharacterRecord, update: CharacterProfileUpdate): CharacterRecord {
  return { ...current, aliases: update.aliases, description: update.description, i18n: update.i18n };
}

function field(value: unknown, key: string): unknown {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

test('预检只增补缺失别名与空描述，并保留后台新增角色', () => {
  const backendOnly: CharacterRecord = {
    id: 'backend-only',
    name: '后台角色',
    aliases: ['后台别名'],
    description: '后台维护的介绍',
    i18n: {},
  };
  const plan = buildCharacterProfilePlan([profile()], [row(), backendOnly]);

  assert.equal(plan.profiles, 1);
  assert.equal(plan.database, 2);
  assert.deepEqual(plan.matched, ['alpha']);
  assert.deepEqual(plan.extra, ['backend-only']);
  assert.equal(plan.conflicts.length, 0);
  assert.deepEqual(plan.unchanged, []);
  assert.equal(plan.changes.length, 1);
  const change = plan.changes[0]!;
  assert.deepEqual(change.addedAliases, ['阿尔法']);
  assert.equal(change.filledDescription, true);
  assert.deepEqual(change.filledI18n, ['en', 'ja']);
  assert.equal(change.description, baseProfile.description);
  assert.equal(field(change.i18n.en, 'description'), baseProfile.i18n.en.description);
  assert.equal(field(change.i18n.ja, 'description'), baseProfile.i18n.ja.description);

  const updates = prepareCharacterProfileUpdates([row(), backendOnly], plan);
  assert.deepEqual(
    updates.map((update) => update.id),
    ['alpha'],
  );
  assert.deepEqual(updates[0]!.aliases, ['Alpha', '阿尔法']);
  assert.deepEqual(updates[0]!.fields, ['aliases', 'description', 'i18n.en.description', 'i18n.ja.description']);
});

test('非空人工文本记为冲突，只有显式接受才用仓库文本替换', () => {
  const manual = row({
    aliases: ['Alpha', '阿尔法'],
    description: '后台人工改写的介绍',
    i18n: {
      en: { name: 'Alpha Chan', description: 'A hand-written English profile.' },
      ja: { name: 'Alpha Chan', description: '手書きの日本語紹介です。' },
    },
  });

  const plan = buildCharacterProfilePlan([profile()], [manual]);
  assert.equal(plan.changes.length, 0);
  assert.deepEqual(
    plan.conflicts.map((conflict) => conflict.field),
    ['description', 'i18n.en.description', 'i18n.ja.description'],
  );
  assert.deepEqual(plan.unchanged, []);

  const accepted = buildCharacterProfilePlan([profile()], [manual], ['alpha']);
  assert.equal(accepted.conflicts.length, 0);
  assert.equal(accepted.changes.length, 1);
  assert.deepEqual(accepted.changes[0]!.acceptedFields, ['description', 'i18n.en.description', 'i18n.ja.description']);
  assert.equal(accepted.changes[0]!.description, baseProfile.description);
});

test('仓库可新增角色，处理数量不依赖固定常量', () => {
  const beta = profile({
    id: 'beta',
    aliases: ['Beta', '贝塔'],
    description: 'Beta娘是新增角色。',
    i18n: {
      en: { description: 'Beta Chan is a new character.' },
      ja: { description: 'Beta Chanは新しいキャラクターです。' },
    },
  });
  const betaRow = row({
    id: 'beta',
    name: 'Beta娘',
    aliases: ['Beta'],
    i18n: { en: { name: 'Beta Chan' }, ja: { name: 'Beta Chan' } },
  });
  const plan = buildCharacterProfilePlan([profile(), beta], [row(), betaRow]);
  assert.equal(plan.profiles, 2);
  assert.deepEqual(plan.matched, ['alpha', 'beta']);
  assert.deepEqual(
    plan.changes.map((change) => change.id),
    ['alpha', 'beta'],
  );
});

test('冲突角色只补别名时保留人工描述，预检后发生修改则中止', () => {
  const manual = row({
    description: '后台人工改写的介绍',
    i18n: {
      en: { name: 'Alpha Chan', description: 'A hand-written English profile.' },
      ja: { name: 'Alpha Chan', description: '手書きの日本語紹介です。' },
    },
  });
  const plan = buildCharacterProfilePlan([profile()], [manual]);
  assert.equal(plan.changes.length, 1);
  assert.equal(plan.changes[0]!.description, manual.description);
  assert.equal(field(plan.changes[0]!.i18n.en, 'description'), field(manual.i18n.en, 'description'));

  const updates = prepareCharacterProfileUpdates([manual], plan);
  assert.deepEqual(updates[0]!.fields, ['aliases']);
  assert.equal(updates[0]!.description, manual.description);
  assert.deepEqual(updates[0]!.i18n, manual.i18n);

  assert.throws(
    () => prepareCharacterProfileUpdates([{ ...manual, description: '预检后又被修改' }], plan),
    (error: unknown) => error instanceof CharacterProfileError && /角色 alpha 在预检后已被修改/.test(error.message),
  );
});

test('拒绝空档案、空 ID、重复 ID、空别名和缺失目标', () => {
  assert.throws(() => buildCharacterProfilePlan([], [row()]), /角色档案不能为空/);
  assert.throws(() => buildCharacterProfilePlan([profile({ id: '' })], [row()]), /缺少 ID/);
  assert.throws(() => buildCharacterProfilePlan([profile(), profile()], [row()]), /ID 重复：alpha/);
  assert.throws(() => buildCharacterProfilePlan([profile({ aliases: [] })], [row()]), /缺少别名/);
  assert.throws(() => buildCharacterProfilePlan([profile({ aliases: ['Alpha', ''] })], [row()]), /空别名/);
  assert.throws(() => buildCharacterProfilePlan([profile({ id: 'beta' })], [row()]), /数据库缺少角色 beta/);
  assert.throws(() => buildCharacterProfilePlan([profile()], [row()], ['missing']), /未知的角色 ID：missing/);
});

test('三语校验按稳定 ID 报告失败字段', () => {
  const invalid = profile({ i18n: { en: { description: '阿尔法角色介绍' }, ja: baseProfile.i18n.ja } });
  assert.throws(
    () => buildCharacterProfilePlan([invalid], [row()]),
    (error: unknown) =>
      error instanceof CharacterProfileError &&
      /角色 alpha 三语校验失败/.test(error.message) &&
      /i18n\.en\.description/.test(error.message),
  );
});

test('应用后重跑幂等，不产生新变更', () => {
  const current = row();
  const first = buildCharacterProfilePlan([profile()], [current]);
  const updates = prepareCharacterProfileUpdates([current], first);
  assert.equal(updates.length, 1);
  const next = applied(current, updates[0]!);

  const second = buildCharacterProfilePlan([profile()], [next]);
  assert.equal(second.changes.length, 0);
  assert.equal(second.conflicts.length, 0);
  assert.deepEqual(second.unchanged, ['alpha']);
  assert.deepEqual(prepareCharacterProfileUpdates([next], second), []);
});

test('线上独有别名不会被删除，仓库也不会反向吸收后台字段', () => {
  const online = row({ aliases: ['Alpha', '线上独有别名'] });
  const plan = buildCharacterProfilePlan([profile()], [online]);
  assert.equal(plan.changes.length, 1);
  const update = prepareCharacterProfileUpdates([online], plan)[0]!;
  assert.deepEqual(update.aliases, ['Alpha', '线上独有别名', '阿尔法']);
  assert.ok(update.aliases.includes('线上独有别名'));

  const superset = row({
    aliases: ['Alpha', '阿尔法', '线上独有别名'],
    description: baseProfile.description,
    i18n: {
      en: { name: 'Alpha Chan', description: baseProfile.i18n.en.description },
      ja: { name: 'Alpha Chan', description: baseProfile.i18n.ja.description },
    },
  });
  const noop = buildCharacterProfilePlan([profile()], [superset]);
  assert.equal(noop.changes.length, 0);
  assert.equal(noop.conflicts.length, 0);
  assert.deepEqual(noop.unchanged, ['alpha']);
});
