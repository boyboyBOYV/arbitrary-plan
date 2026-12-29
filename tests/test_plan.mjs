import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const htmlPath = path.join(rootDir, 'index.html');
const manifestPath = path.join(rootDir, 'manifest.webmanifest');
const swPath = path.join(rootDir, 'sw.js');

const html = fs.readFileSync(htmlPath, 'utf8');
const sw = fs.readFileSync(swPath, 'utf8');
const manifestRaw = fs.readFileSync(manifestPath, 'utf8');

// 1. Validate inline <script> syntax with vm.Script
const scriptMatches = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
assert.ok(scriptMatches.length >= 1, 'Expected at least one inline <script> in index.html');
const mainScript = scriptMatches[scriptMatches.length - 1][1];
new vm.Script(mainScript, { filename: 'index.html' });

// Helper to extract a named top-level function inside the IIFE via brace matching
function extractFunction(src, name) {
  const re = new RegExp(`(?:^|\\n)\\s*function\\s+${name}\\s*\\(`);
  const m = re.exec(src);
  assert.ok(m, `Could not find function ${name} in index.html`);
  const start = src.indexOf('function', m.index);
  let i = src.indexOf('{', start);
  assert.ok(i >= 0, `Missing opening brace for function ${name}`);
  let depth = 0;
  let inStr = null;
  let escaped = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (; i < src.length; i++) {
    const ch = src[i];
    const next = src[i + 1];
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inStr) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inStr = ch;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`Unclosed brace for function ${name}`);
}

const fnNames = [
  'pad',
  'clamp',
  'uid',
  'isValidId',
  'fmtTime',
  'fmtTimeInput',
  'parseHM',
  'parseEndHM',
  'normalizeBands',
  'normalizePrefs',
  'normalizeTombstones',
  'normalizeDay',
  'mergeDayObjects',
  'shiftOverObstacles',
  'replanShift'
];

const sandboxCode = [
  'var MAX_END = 24 * 60;',
  'var TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;',
  "var COLORS = ['blue','indigo','purple','pink','red','orange','green','teal','gray','yellow'];",
  "var MARK_COLORS = ['red','white','blue'];",
  'var DEFAULT_DUR_CHIPS = [30, 60, 90, 120];',
  ...fnNames.map((n) => extractFunction(mainScript, n))
].join('\n\n');

const ctx = vm.createContext({ Math, Date, Number, String, Array, Object, parseInt, RegExp });
vm.runInContext(sandboxCode, ctx, { filename: 'extracted-plan-functions.js' });

const {
  isValidId,
  fmtTime,
  fmtTimeInput,
  parseEndHM,
  normalizeBands,
  normalizeDay,
  mergeDayObjects,
  replanShift
} = ctx;

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS: ${name}`);
}

const NOW = 1_700_000_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;

test('midnight time helpers handle 24:00 and 00:00 end consistently', () => {
  assert.equal(fmtTime(1440), '24:00');
  assert.equal(fmtTimeInput(1440), '00:00');
  assert.equal(parseEndHM('00:00', 1380, 0), 1440);
  assert.equal(parseEndHM('00:00', 0, 60), 0);
  assert.equal(parseEndHM('23:59', 1380, 0), 1439);
});

test('normalizeDay constrains invalid ids, keeps midnight end, and prunes old tombstones', () => {
  const oldTs = Date.now() - 95 * DAY_MS;
  const recentTs = Date.now() - 5 * DAY_MS;
  const d = normalizeDay({
    blocks: [
      { id: 'bad id with spaces!', title: 'A', start: 1380, end: 1440, color: 'blue', u: recentTs },
      { id: 'x'.repeat(80), title: 'B', start: 600, end: 660, color: 'green', u: recentTs },
      { id: 'ok_id-1', title: 'C', start: 700, end: 760, color: 'red', u: recentTs }
    ],
    pool: [
      { id: '<script>', title: 'P1', mins: 30, color: 'teal', u: recentTs }
    ],
    marks: [
      { id: 'm!bad', color: 'red', label: '考试' }
    ],
    marksAt: recentTs,
    deletedBlocks: { old_del: oldTs, fresh_del: recentTs, 'bad id': recentTs },
    deletedPool: { old_pool: oldTs, fresh_pool: recentTs },
    updatedAt: recentTs
  });

  assert.equal(d.blocks[2].id, 'ok_id-1');
  assert.equal(d.blocks[0].end, 1440);
  assert.ok(isValidId(d.blocks[0].id));
  assert.notEqual(d.blocks[0].id, 'bad id with spaces!');
  assert.ok(isValidId(d.blocks[1].id));
  assert.ok(d.blocks[1].id.length <= 64);
  assert.ok(isValidId(d.pool[0].id));
  assert.notEqual(d.pool[0].id, '<script>');
  assert.ok(isValidId(d.marks[0].id));
  assert.equal(d.marksAt, recentTs);
  assert.deepEqual(Object.keys(d.deletedBlocks), ['fresh_del']);
  assert.deepEqual(Object.keys(d.deletedPool), ['fresh_pool']);
});

test('normalizeBands constrains invalid/overlong ids', () => {
  const bands = normalizeBands([
    { id: 'a'.repeat(100), label: '晨跑', start: 360, end: 420, color: 'green' },
    { id: 'b-sleep', label: '睡眠', start: 0, end: 480, color: 'indigo' }
  ]);
  assert.equal(bands[0].id, 'b-sleep');
  assert.ok(isValidId(bands[1].id));
  assert.ok(bands[1].id.length <= 64);
});

test('mergeDayObjects keeps deleted items deleted when delTs >= item.u', () => {
  const cur = {
    blocks: [{ id: 'b1', title: '旧任务', start: 540, end: 600, color: 'blue', note: '', done: false, u: NOW - 1000 }],
    pool: [],
    marks: [],
    marksAt: 0,
    deletedBlocks: {},
    deletedPool: {},
    updatedAt: NOW - 1000
  };
  const inc = {
    blocks: [],
    pool: [],
    marks: [],
    marksAt: 0,
    deletedBlocks: { b1: NOW },
    deletedPool: {},
    updatedAt: NOW
  };
  const merged = mergeDayObjects(cur, inc, NOW);
  assert.equal(merged.blocks.length, 0);
  assert.equal(merged.deletedBlocks.b1, NOW);
});

test('mergeDayObjects allows re-added item with newer u than tombstone', () => {
  const cur = {
    blocks: [],
    pool: [],
    marks: [],
    marksAt: 0,
    deletedBlocks: { b1: NOW - 5000 },
    deletedPool: {},
    updatedAt: NOW - 5000
  };
  const inc = {
    blocks: [{ id: 'b1', title: '恢复任务', start: 540, end: 600, color: 'blue', note: '', done: false, u: NOW }],
    pool: [],
    marks: [],
    marksAt: 0,
    deletedBlocks: {},
    deletedPool: {},
    updatedAt: NOW
  };
  const merged = mergeDayObjects(cur, inc, NOW);
  assert.equal(merged.blocks.length, 1);
  assert.equal(merged.blocks[0].id, 'b1');
  assert.equal(merged.deletedBlocks.b1, undefined);
});

test('mergeDayObjects prevents item duplication when moved between pool and blocks', () => {
  const cur = {
    blocks: [],
    pool: [{ id: 'mv1', title: '移动任务', mins: 60, color: 'blue', note: '', done: false, u: NOW - 2000 }],
    marks: [],
    marksAt: 0,
    deletedBlocks: {},
    deletedPool: {},
    updatedAt: NOW - 2000
  };
  const inc = {
    blocks: [{ id: 'mv1', title: '移动任务', start: 600, end: 660, color: 'blue', note: '', done: false, u: NOW }],
    pool: [],
    marks: [],
    marksAt: 0,
    deletedBlocks: {},
    deletedPool: { mv1: NOW },
    updatedAt: NOW
  };
  const merged = mergeDayObjects(cur, inc, NOW);
  assert.equal(merged.blocks.length, 1);
  assert.equal(merged.pool.length, 0);
  assert.equal(merged.deletedPool.mv1, NOW);

  // Even without tombstones, newer array wins and duplicate is eliminated
  const noTombCur = { ...cur, deletedPool: {} };
  const noTombInc = { ...inc, deletedPool: {} };
  const deduped = mergeDayObjects(noTombCur, noTombInc, NOW);
  assert.equal(deduped.blocks.length, 1);
  assert.equal(deduped.pool.length, 0);
});

test('mergeDayObjects syncs clearing all marks via marksAt without resurrecting old marks', () => {
  const cur = {
    blocks: [],
    pool: [],
    marks: [{ id: 'm1', color: 'red', label: '省考' }],
    marksAt: NOW - 2000,
    deletedBlocks: {},
    deletedPool: {},
    updatedAt: NOW - 2000
  };
  const inc = {
    blocks: [],
    pool: [],
    marks: [],
    marksAt: NOW,
    deletedBlocks: {},
    deletedPool: {},
    updatedAt: NOW
  };
  const merged1 = mergeDayObjects(cur, inc, NOW);
  assert.deepEqual(Array.from(merged1.marks), []);
  assert.equal(merged1.marksAt, NOW);

  // Reverse direction: stale remote marks must not resurrect locally cleared marks
  const merged2 = mergeDayObjects(inc, cur, NOW);
  assert.deepEqual(Array.from(merged2.marks), []);
  assert.equal(merged2.marksAt, NOW);
});

test('mergeDayObjects prunes tombstones older than 90 days', () => {
  const expired = NOW - 91 * DAY_MS;
  const fresh = NOW - 10 * DAY_MS;
  const merged = mergeDayObjects(
    { blocks: [], pool: [], marks: [], marksAt: 0, deletedBlocks: { old1: expired, keep1: fresh }, deletedPool: {}, updatedAt: fresh },
    { blocks: [], pool: [], marks: [], marksAt: 0, deletedBlocks: {}, deletedPool: { old2: expired, keep2: fresh }, updatedAt: fresh },
    NOW
  );
  assert.deepEqual(Object.keys(merged.deletedBlocks), ['keep1']);
  assert.deepEqual(Object.keys(merged.deletedPool), ['keep2']);
});

test('replanShift avoids fixed bands, done blocks, and other shifted blocks', () => {
  const day = {
    blocks: [
      { id: 'done1', title: '已完成', start: 600, end: 660, done: true, u: 1 },
      { id: 'u1', title: '任务1', start: 540, end: 600, done: false, u: 1 }, // +30 => 570-630 hits done1 (600-660) -> jumps to 660-720
      { id: 'u2', title: '任务2', start: 660, end: 720, done: false, u: 1 }, // +30 => 690-750 hits u1 (660-720) -> jumps to 720-780 -> hits band (720-840) -> 840-900
      { id: 'late', title: '太晚', start: 1410, end: 1435, done: false, u: 1 } // +30 exceeds MAX_END (1440) -> stays put
    ],
    pool: [],
    marks: [],
    updatedAt: 1
  };
  const bands = [{ id: 'b-noon', label: '午休', start: 720, end: 840, color: 'orange' }];
  const moved = replanShift(day, 30, 0, bands);
  assert.equal(moved, 2);

  const byId = Object.fromEntries(day.blocks.map((b) => [b.id, b]));
  assert.deepEqual([byId.done1.start, byId.done1.end], [600, 660]);
  assert.deepEqual([byId.u1.start, byId.u1.end], [660, 720]);
  assert.deepEqual([byId.u2.start, byId.u2.end], [840, 900]);
  assert.deepEqual([byId.late.start, byId.late.end], [1410, 1435]);

  // Verify no pair of blocks overlaps
  const sorted = day.blocks.slice().sort((a, b) => a.start - b.start);
  for (let i = 1; i < sorted.length; i++) {
    assert.ok(sorted[i].start >= sorted[i - 1].end, `Overlap between ${sorted[i - 1].id} and ${sorted[i].id}`);
  }
});

test('static checks for security, sync URLs, PWA manifest, and SW', () => {
  assert.equal(html.includes('window.__plan'), false, 'window.__plan debug global must be removed');
  assert.equal(html.includes('function fetchRecent'), false, 'dead fetchRecent must be removed');
  assert.equal(html.includes('function hourH('), false, 'dead hourH must be removed');
  assert.equal(html.includes('豆包'), false, 'leftover comment should be removed');
  assert.equal(html.includes('var MAX_END = 23 * 60 + 59'), false, 'MAX_END should be 24 * 60');
  assert.ok(html.includes('color: var(--label-3);'), 'free-gap should use --label-3');
  const upsertCount = (html.match(/\?on_conflict=space,id/g) || []).length;
  assert.ok(upsertCount >= 3, `Expected >= 3 ?on_conflict=space,id upserts, got ${upsertCount}`);
  assert.equal(html.includes('.slice(-120)'), false, 'pushAllDays must not silently truncate to 120 days');
  assert.ok(html.includes('pendingPull'), 'pullAll should implement pendingPull');
  assert.ok(html.includes('updated_at=gt.'), 'pullAll should implement incremental pull');

  const manifest = JSON.parse(manifestRaw);
  assert.equal(manifest.name, '任意计划');
  assert.equal(manifest.short_name, '任意计划');
  assert.equal(manifest.lang, 'zh-CN');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.background_color, '#F2F2F7');
  assert.equal(manifest.theme_color, '#F2F2F7');
  assert.notEqual(manifest.orientation, 'portrait');
  assert.ok(manifest.icons.some((ic) => ic.src === 'app-icon.png'));

  assert.ok(sw.includes("const CACHE = 'plan-v1'"));
  assert.ok(sw.includes('r && r.ok'));
  assert.ok(sw.includes('./index.html'));
});

console.log(`\nAll ${passed} test suites passed.`);
