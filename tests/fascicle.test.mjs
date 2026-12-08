import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { RouteTree } from '../catalog/tree.mjs';
import { ArchiveManifest } from '../catalog/manifest.mjs';
import {
  DeferredPages,
  resolveFascicleStart,
  firstReadablePage,
  normalizeRouteRole,
  ROLE_GROUP,
  ROLE_MATERIAL,
} from '../catalog/fascicle.mjs';
import { RouteNavigator } from '../navigation/lifecycle.mjs';
import { AddressHistory } from '../navigation/history.mjs';
import * as fascicleShim from '../navigation/fascicle.mjs';
import { VisitJournal } from '../evidence/journal.mjs';
import { examineEdition } from '../release/admission.mjs';
import { readSpecimen } from '../catalog/specimen.mjs';

const root = new URL('../', import.meta.url);
const loadJSON = async file => JSON.parse(await readFile(new URL(file, root)));
const document = await loadJSON('build/manifest.json');
const manifest = new ArchiveManifest(document);
const specimen = readSpecimen(await loadJSON('sample/specimen.json'));
const moduleFor = async id => import(new URL('build/chunks/' + manifest.graph.asset(id).file, root));

const fascicleRows = [
  { path: '/', entry: 'cover', title: 'Cover', order: 0 },
  { path: '/book', entry: 'book', title: 'Field book', order: 1 },
  { path: '/book/part-a', entry: 'part-a', title: 'Part A', order: 1, role: 'group' },
  { path: '/book/part-a/sheet-1', entry: 'sheet-1', title: 'Sheet one', order: 1 },
  { path: '/book/part-a/sheet-2', entry: 'sheet-2', title: 'Sheet two', order: 2 },
  { path: '/book/chapter-b', entry: 'chapter-b', title: 'Chapter B', order: 2 },
  { path: '/book/paused', entry: 'paused', title: 'Paused page', order: 3 },
];
const fixtureTree = new RouteTree(fascicleRows);

function fixtureManifest(routes = fascicleRows) {
  const ids = [...new Set(routes.map(route => route.entry))];
  const assets = ids.map((id, index) => ({
    id,
    file: id + '.' + 'a'.repeat(12) + '.mjs',
    bytes: 10 + index,
    imports: [],
  }));
  return new ArchiveManifest({
    format: 1, build: '0123456789abcdef', title: 'Fixture archive', routes, assets,
  });
}

function materialsFor(archive, paths) {
  const visits = paths.map((path, i) => {
    const route = archive.tree.get(path);
    return {
      path, entry: route.entry, status: 'opened', initial: 'cold',
      start: i * 10, finish: i * 10 + 5,
    };
  });
  const assets = archive.allocation(paths).rows;
  const timings = assets.map(asset => ({
    file: asset.file, id: asset.id, decoded: asset.bytes, start: 1, end: 3,
  }));
  const receipts = assets.map(asset => ({
    file: asset.file, status: 200, finished: true, bytes: asset.bytes,
  }));
  return { visits, timings, receipts };
}

function stubNavigator(tree, { deferred = [], current = null } = {}) {
  const journal = new VisitJournal(() => 1000);
  const writes = [];
  const history = { write: (path, mode) => writes.push({ path, mode }) };
  const nav = new RouteNavigator({
    manifest: { tree },
    loader: {
      state: () => 'cold',
      load: async () => ({
        readPage: () => ({
          summary: 'stub', sections: [], metrics: [],
          tables: [{ caption: 'Stub', columns: ['a'], rows: [['1']] }],
        }),
      }),
    },
    history,
    specimen,
    journal,
    changed: () => {},
  });
  if (current) nav.current = current;
  return { nav, journal, writes };
}

test('route roles default to material and accept group configuration spellings', () => {
  assert.equal(normalizeRouteRole({}), ROLE_MATERIAL);
  assert.equal(normalizeRouteRole({ role: 'group' }), ROLE_GROUP);
  assert.equal(normalizeRouteRole({ kind: 'Section' }), ROLE_GROUP);
  assert.equal(normalizeRouteRole({ type: 'folder' }), ROLE_GROUP);
  assert.equal(normalizeRouteRole({ group: true }), ROLE_GROUP);
  assert.equal(normalizeRouteRole({ organizational: true }), ROLE_GROUP);
  assert.equal(normalizeRouteRole({ role: 'leaf' }), ROLE_MATERIAL);
  assert.throws(() => normalizeRouteRole({ role: 'bogus' }), /Unknown catalogue page role/);
  const tree = new RouteTree([
    { path: '/', entry: 'cover', title: 'Cover', order: 0 },
    { path: '/g', entry: 'g', title: 'Group', order: 1, kind: 'group' },
  ]);
  assert.equal(tree.get('/g').role, ROLE_GROUP);
  assert.equal(tree.get('/').role, ROLE_MATERIAL);
});

test('fascicle start follows existing reading order and skips groups then deferred pages', () => {
  const plain = resolveFascicleStart(fixtureTree, '/book');
  assert.equal(plain.route.path, '/book/part-a/sheet-1');
  assert.deepEqual(plain.skipped, [
    { path: '/book/part-a', title: 'Part A', reason: ROLE_GROUP },
  ]);
  assert.deepEqual(plain.sequence.map(route => route.path), [
    '/book/part-a',
    '/book/part-a/sheet-1',
    '/book/part-a/sheet-2',
    '/book/chapter-b',
    '/book/paused',
  ]);

  const oneDeferred = resolveFascicleStart(fixtureTree, '/book', {
    deferred: ['/book/part-a/sheet-1'],
  });
  assert.equal(oneDeferred.route.path, '/book/part-a/sheet-2');
  assert.deepEqual(oneDeferred.skipped.map(row => [row.path, row.reason]), [
    ['/book/part-a', 'group'],
    ['/book/part-a/sheet-1', 'deferred'],
  ]);

  const deferredSet = new DeferredPages([
    '/book/part-a/sheet-1', '/book/part-a/sheet-2', '/book/chapter-b', '/book/paused',
  ]);
  const exhausted = resolveFascicleStart(fixtureTree, '/book', { deferred: deferredSet });
  assert.equal(exhausted.route, null);
  assert.equal(exhausted.skipped.length, 5);
  assert.equal(exhausted.skipped.filter(row => row.reason === 'deferred').length, 4);
  assert.equal(firstReadablePage(fixtureTree, '/book', { deferred: deferredSet }), null);
});

test('DeferredPages is a normalized session set with toggle and snapshot', () => {
  const deferred = new DeferredPages(['/survey//levels/']);
  assert(deferred.has('/survey/levels'));
  assert.equal(deferred.size, 1);
  assert.equal(deferred.toggle('/survey/levels'), false);
  assert.equal(deferred.toggle('/survey/levels'), true);
  assert.deepEqual(deferred.snapshot(), ['/survey/levels']);
  deferred.clear();
  assert.equal(deferred.size, 0);
});

test('startFascicle opens only the first readable page with a push history entry and one visit', async () => {
  const { nav, journal, writes } = stubNavigator(fixtureTree);
  const result = await nav.startFascicle('/book');
  assert.equal(result.started, true);
  assert.equal(result.origin, '/book');
  assert.equal(result.target, '/book/part-a/sheet-1');
  assert.equal(result.page.path, '/book/part-a/sheet-1');
  assert.deepEqual(writes, [{ path: '/book/part-a/sheet-1', mode: 'push' }]);
  const rows = journal.snapshot();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].path, '/book/part-a/sheet-1');
  assert.equal(rows[0].status, 'opened');
  assert.equal(nav.current.path, '/book/part-a/sheet-1');
  assert.equal(nav.fascicleOrigin, '/book');
});

test('startFascicle with no readable page stays on the fascicle and records nothing', async () => {
  const deferred = [
    '/book/part-a/sheet-1', '/book/part-a/sheet-2', '/book/chapter-b', '/book/paused',
  ];
  const { nav, journal, writes } = stubNavigator(fixtureTree, { current: { path: '/book' } });
  const result = await nav.startFascicle('/book', deferred);
  assert.equal(result.started, false);
  assert.equal(result.target, null);
  assert.equal(result.origin, '/book');
  assert.equal(result.skipped.length, 5);
  assert.deepEqual(journal.snapshot(), []);
  assert.deepEqual(writes, []);
  assert.equal(nav.current.path, '/book');
  assert.equal(nav.pending, null);
});

test('pushed fascicle start lets browser Back restore the originating fascicle', () => {
  const entries = [];
  const win = {
    location: { href: 'http://127.0.0.1:4172/#/book' },
    history: {
      pushState(state, title, url) {
        entries.push({ mode: 'push', url });
        win.location.href = url;
      },
      replaceState(state, title, url) {
        entries.push({ mode: 'replace', url });
        win.location.href = url;
      },
    },
    addEventListener(type, listener) { this.popstate = listener; },
    removeEventListener() {},
  };
  const restored = [];
  const history = new AddressHistory(win, path => restored.push(path), error => { throw error; });
  history.write('/book/part-a/sheet-1', 'push');
  assert.equal(entries[0].mode, 'push');
  assert.equal(win.location.href, 'http://127.0.0.1:4172/#/book/part-a/sheet-1');
  // The operator presses browser Back: the address returns to the origin.
  win.location.href = 'http://127.0.0.1:4172/#/book';
  win.popstate();
  assert.deepEqual(restored, ['/book']);
  history.dispose();
});

test('the shipped catalogue resolves the first page in the existing reading order', () => {
  assert.equal(firstReadablePage(manifest.tree, '/survey').path, '/survey/transects');
  assert.equal(firstReadablePage(manifest.tree, '/sources').path, '/sources/citations');
  const deferred = new DeferredPages(['/survey/transects']);
  assert.equal(firstReadablePage(manifest.tree, '/survey', { deferred }).path,
    '/survey/transects/peg-book');
  // Every shipped branch still offers at least one readable material page.
  for (const route of manifest.tree.subtree('/')) {
    if (manifest.tree.children(route.path).length === 0) continue;
    assert(firstReadablePage(manifest.tree, route.path), 'No start page for ' + route.path);
  }
});

test('real navigator starts the shipped Survey fascicle at Transect sheets', async () => {
  const journal = new VisitJournal();
  const writes = [];
  const nav = new RouteNavigator({
    manifest,
    loader: {
      state: id => manifest.graph.asset ? 'cold' : 'cold',
      load: async id => moduleFor(id),
    },
    history: { write: (path, mode) => writes.push({ path, mode }) },
    specimen,
    journal,
    changed: () => {},
  });
  const result = await nav.startFascicle('/survey');
  assert.equal(result.started, true);
  assert.equal(result.target, '/survey/transects');
  assert.equal(result.page.title, 'Transect sheets');
  assert(result.page.tables[0].rows.length > 0);
  assert.deepEqual(writes, [{ path: '/survey/transects', mode: 'push' }]);
  assert.equal(journal.snapshot().at(-1).status, 'opened');
});

test('publishing counts only displayed material leaf pages and never organization groups', () => {
  const archive = fixtureManifest();
  const draft = {
    paths: ['/book/part-a', '/book/chapter-b'],
    limits: { bytes: 1000000, files: 64 },
  };
  // Nothing was opened or delivered: the selected group must not block admission.
  const held = examineEdition(archive, draft, { visits: [], timings: [], receipts: [] });
  assert.equal(held.admitted, false);
  assert.deepEqual(held.pages.map(page => page.path), ['/book/chapter-b']);
  assert.deepEqual(held.assets.map(asset => asset.id), ['chapter-b']);
  assert(!held.issues.some(issue => issue.subject === '/book/part-a'));
  assert(held.issues.some(issue => issue.code === 'unread-page' && issue.subject === '/book/chapter-b'));

  // The material page was actually displayed and its closure delivered; the
  // group selection contributes no read requirement and no module footprint.
  const admitted = examineEdition(archive, draft, materialsFor(archive, ['/book/chapter-b']));
  assert.equal(admitted.admitted, true, JSON.stringify(admitted.issues));
  assert.deepEqual(admitted.pages.map(page => page.path), ['/book/chapter-b']);
  assert.equal(admitted.pages[0].count, 1);
});

test('fascicle helpers are reachable from RouteTree and the navigation entry shim', async () => {
  assert.equal(fixtureTree.firstReadable('/book').path, '/book/part-a/sheet-1');
  assert.equal(fixtureTree.resolveFascicleStart('/book', {
    deferred: ['/book/part-a/sheet-1'],
  }).route.path, '/book/part-a/sheet-2');
  assert.equal(fascicleShim.findFirstReadablePage(fixtureTree, '/book').path,
    '/book/part-a/sheet-1');
  assert.equal(typeof fascicleShim.startFascicleReading, 'function');
  const { nav } = stubNavigator(fixtureTree);
  const result = await fascicleShim.startFascicleReading(nav, '/book');
  assert.equal(result.target, '/book/part-a/sheet-1');
});
