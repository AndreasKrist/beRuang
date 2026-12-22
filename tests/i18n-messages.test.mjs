import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { applyLanguage, t, translations } from '../src/i18n/translations.ts';
import { fill } from '../src/i18n/fill.ts';
import { translate } from '../src/i18n/serverMessages.ts';
import { friendlyError, serverMessage } from '../src/utils/friendlyError.ts';
import { isPlanLimitMessage } from '../src/utils/planLimits.ts';
import { reasonFor, saveOne } from '../src/utils/restoreRunner.ts';
import { plainTitle } from '../src/utils/plainTitle.ts';
import { isThoughtNamed, thoughtHeadline } from '../src/utils/thoughtsMigration.ts';
import { cardLabel } from '../src/utils/workspaceText.ts';
import { AUTO_RETRY_MS, autoRetryMs } from '../src/utils/syncMonitor.ts';
import { tables } from '../src/design/words.ts';

/** Every sentence the server can answer with, with a stand-in for each value in it. */
function serverSentences() {
  const found = new Set();
  const read = (node) => {
    if (!node) return;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) found.add(node.text);
    else if (ts.isTemplateExpression(node)) {
      let text = node.head.text;
      for (const span of node.templateSpans) text += (/ === 1 \?/.test(span.expression.getText()) ? 'spaces' : '7') + span.literal.text;
      found.add(text);
    } else if (ts.isConditionalExpression(node)) { read(node.whenTrue); read(node.whenFalse); }
  };
  // The Bear and the admin console bring their own words.
  for (const file of readdirSync('convex').filter((f) => /\.ts$/.test(f) && !/^(admin|bear)/.test(f))) {
    const source = ts.createSourceFile(file, readFileSync(`convex/${file}`, 'utf8'), ts.ScriptTarget.Latest, true);
    const visit = (node) => {
      if (ts.isNewExpression(node) && node.expression.getText() === 'ConvexError') read(node.arguments?.[0]);
      if (ts.isCallExpression(node) && /^enforce\w*Limit$/.test(node.expression.getText())) node.arguments.slice(3).forEach(read);
      if (ts.isPropertyAssignment(node) && /^(error|message)$/.test(node.name.getText())) read(node.initializer);
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return [...found].filter((s) => /^[A-Z“].* /.test(s) && !/^Beruang |^bear_/.test(s));
}

test('every message from the server has an Indonesian text', () => {
  const sentences = serverSentences();
  assert.ok(sentences.length > 60, `only found ${sentences.length}`);
  const missing = sentences.filter((s) => !s.startsWith('7 ') && !translate(s));
  assert.deepEqual(missing, []);
});

test('server messages follow the language, and code still sees the original', async () => {
  const limit = Object.assign(new Error('Server Error'), { data: 'You’ve reached your Free plan limit of 1 space. Delete one to make room, or upgrade your plan.' });
  const busy = new Error('Too many changes at once. Try again in 12 seconds.');
  try {
    applyLanguage('id');
    assert.equal(friendlyError(limit), 'Kamu sudah mencapai batas paket Gratis: 1 ruang. Hapus satu supaya ada tempat, atau tingkatkan paketmu.');
    assert.ok(isPlanLimitMessage(friendlyError(limit)), 'the upgrade button still appears');
    assert.equal(friendlyError(busy), 'Terlalu banyak perubahan sekaligus. Coba lagi dalam 12 detik.');
    assert.equal(friendlyError(new Error('Something new')), 'Something new');
    assert.equal(friendlyError(null), 'Belum tersimpan. Coba lagi.');
    assert.match(serverMessage(limit), /^You’ve reached/);
    assert.equal(reasonFor(limit), 'limit');
    const waits = [];
    let tries = 0;
    assert.equal(await saveOne(async () => { if (!tries++) throw busy; }, async (ms) => { waits.push(ms); }), null);
    assert.deepEqual(waits, [13_000], 'a restore still waits as long as the server asks');
  } finally {
    applyLanguage('en');
  }
  assert.match(friendlyError(limit), /^You’ve reached/);
});

test('numbers go with the right word', () => {
  assert.match(t('sidebar.spaceCountTooltip', { count: 1 }, 'en'), /^1 active item \(/);
  assert.match(t('sidebar.spaceCountTooltip', { count: 0 }, 'en'), /^0 active items \(/);
  assert.match(t('sidebar.spaceCountTooltip', { count: 1 }, 'id'), /^1 item aktif/);
  assert.equal(fill('{n} {n|day|days} of {m}', { n: 1 }), '1 day of {m}');
  assert.equal(fill(tables.en.foundCount, { count: 1 }), '1 layer found');
  for (const [name, all] of [['app', translations], ['design', tables]]) {
    for (const key of Object.keys(all.en)) {
      const names = (s) => [...new Set([...s.matchAll(/\{(\w+)/g)].map((m) => m[1]))].sort().join();
      assert.equal(names(all.id[key]), names(all.en[key]), `${name}: ${key} uses the same values in both languages`);
    }
  }
});

test('titles are shown without markdown marks', () => {
  for (const [from, to] of [
    ['**Launch plan**', 'Launch plan'], ['# Ideas', 'Ideas'], ['### Q3 _goals_ ###', 'Q3 goals'], ['- [ ] Buy milk', 'Buy milk'],
    ['See [the site](https://a.b/c_(d)) `now`', 'See the site now'], ['~~old~~ [[New note]]', 'old New note'], ['> Said once', 'Said once'],
    ['__Bold__ and *soft*', 'Bold and soft'], ['***Both***', 'Both'],
    ['#design notes', '#design notes'], ['snake_case_name', 'snake_case_name'], ['2 * 3 * 4', '2 * 3 * 4'], ['2*3*4', '2*3*4'],
    ['\\*kept\\*', '*kept*'], ['a - b', 'a - b'], ['C# basics', 'C# basics'], ['**', '**'], ['', ''],
  ]) assert.equal(plainTitle(from), to, from);
  assert.equal(thoughtHeadline({ title: '**Launch**', body: '' }), 'Launch');
  assert.equal(thoughtHeadline({ title: '', body: '# Plan\n- **one**' }), 'Plan')
  assert.equal(thoughtHeadline({ title: '', body: '[ ] **Milk**\n[x] Eggs' }), 'Milk · Eggs');
  assert.equal(cardLabel({ kind: 'sticky', title: '', content: '**Hi** there' }), 'Hi there');
  assert.ok(isThoughtNamed({ title: '', body: '**Big** idea' }, '**Big** idea'), 'links written before still find it');
  assert.ok(isThoughtNamed({ title: '**Big** idea', body: '' }, 'big idea'));
  assert.ok(!isThoughtNamed({ title: 'Other', body: '' }, 'big idea'));
});

test('the share dialog says that designs are shared, in both languages', () => {
  const dialog = readFileSync('src/components/ShareSpaceDialog.tsx', 'utf8');
  assert.match(dialog, /<strong>designs<\/strong>/);
  assert.match(dialog, /<strong>desain<\/strong>/);
  assert.match(dialog, /cards, tasks and designs inside/);
  assert.match(dialog, /tugas, dan desain di dalam/);
});

test('automatic reconnects wait longer each time, but never stop', () => {
  assert.deepEqual([0, 1, 2, 3, 50].map(autoRetryMs), [...AUTO_RETRY_MS, AUTO_RETRY_MS[2], AUTO_RETRY_MS[2]]);
});
