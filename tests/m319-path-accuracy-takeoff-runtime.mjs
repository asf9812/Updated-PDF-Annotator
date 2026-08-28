import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const helperSource = read('www/assets/path-measurement.js');
const appSource = read('www/assets/app.js');
const packageJson = JSON.parse(read('package.json'));

const helperContext = vm.createContext({ console });
helperContext.globalThis = helperContext;
vm.runInContext(helperSource, helperContext, { filename: 'path-measurement.js' });
const PathMeasure = helperContext.PDFStudioPathMeasurement;
assert.ok(PathMeasure?.createDoubleClickFinishTracker, 'M3.19 double-click tracker must load');

const matrixAssignment = appSource.match(/takeoffDetailMatrixV266=function\(anns\)\{[^\n]+\};/)?.[0];
assert.ok(matrixAssignment, 'M3.19 takeoff detail matrix override must be locatable');
const matrixContext = vm.createContext({ console, takeoffEntriesV266: anns => anns });
matrixContext.globalThis = matrixContext;
vm.runInContext(`let takeoffDetailMatrixV266;${matrixAssignment};globalThis.__matrix=takeoffDetailMatrixV266;`, matrixContext);
const detailMatrix = matrixContext.__matrix;

const tests = [];
async function test(name, fn) {
  try { await fn(); tests.push({ name, ok: true }); }
  catch (error) { tests.push({ name, ok: false, error }); }
}
const close = (actual, expected, eps = 1e-9) => assert.ok(Math.abs(actual - expected) <= eps, `${actual} != ${expected}`);

function runDoubleClickFinish({ zoom, jitterPx, exact = false }) {
  let points = [{ x: 0, y: 0 }, { x: 10, y: 0 }];
  const tracker = PathMeasure.createDoubleClickFinishTracker({ maxDelayMs: 750, maxScreenDistance: 16 });
  const pageId = 'page-1';
  const client = { x: 240, y: 180 };
  let before = points.length;
  points = PathMeasure.addVertex(points, { x: 10, y: 10 });
  tracker.recordPointerDown({
    event: { pointerType: 'mouse', timeStamp: 100, clientX: client.x, clientY: client.y },
    pageId,
    beforeCount: before,
    afterCount: points.length
  });

  before = points.length;
  const j = exact ? 0 : jitterPx;
  const secondBase = { x: 10 + j / zoom, y: 10 + (j * 0.2) / zoom };
  points = PathMeasure.addVertex(points, secondBase);
  tracker.recordPointerDown({
    event: { pointerType: 'mouse', timeStamp: 180, clientX: client.x + j, clientY: client.y + j * 0.2 },
    pageId,
    beforeCount: before,
    afterCount: points.length
  });

  const decision = tracker.resolveDoubleClick({
    event: { timeStamp: 190, clientX: client.x + j, clientY: client.y + j * 0.2, detail: 2 },
    pageId,
    pointCount: points.length
  });
  if (decision.discardLastVertex) points.pop();
  return { points, decision, total: PathMeasure.rawLength(points) };
}

await test('M3.19 app routes Path Measurement pointerdown and dblclick through the event-aware transient tracker', () => {
  assert.match(appSource, /commitPathPointerM319\(pt,ev,currentPage\(\)\)/);
  assert.match(appSource, /finishPathDoubleClickM319\(ev\)/);
  assert.match(appSource, /createDoubleClickFinishTracker\(\{maxDelayMs:750,maxScreenDistance:16\}\)/);
  assert.doesNotMatch(appSource, /measurementDoubleClick|doubleClickMetadata|finishGestureMetadata/);
});

await test('A. Exact-position double-click finishes without a duplicate endpoint', () => {
  const result = runDoubleClickFinish({ zoom: 1, jitterPx: 0, exact: true });
  assert.equal(result.points.length, 3);
  close(result.total, 20);
});

for (const zoom of [0.25, 1, 4]) {
  await test(`B/D. 1 px-ish double-click jitter at ${Math.round(zoom * 100)}% zoom adds no false segment`, () => {
    const result = runDoubleClickFinish({ zoom, jitterPx: 1 });
    assert.equal(result.points.length, 3);
    close(result.total, 20);
  });
}

for (const zoom of [0.25, 1, 4]) {
  await test(`C/D. Several-pixel double-click jitter at ${Math.round(zoom * 100)}% zoom adds no false segment`, () => {
    const result = runDoubleClickFinish({ zoom, jitterPx: 6 });
    assert.equal(result.points.length, 3);
    close(result.total, 20);
  });
}

await test('E. A deliberate short final segment survives one normal click plus explicit Finish', () => {
  let points = [{ x: 0, y: 0 }, { x: 10, y: 0 }];
  points = PathMeasure.addVertex(points, { x: 10, y: 0.9 });
  assert.equal(points.length, 3, 'existing 0.75 drawing-unit normalization must not be broadened');
  close(PathMeasure.rawLength(points), 10.9);
  assert.match(appSource, /#multiFinishBtn/);
  assert.match(appSource, /addEventListener\('click',\(\)=>finishMulti\(\)\)/);
});

await test('Double-click correction is event-aware rather than a larger global geometry tolerance', () => {
  assert.match(helperSource, /DEFAULT_TOLERANCE = 0\.75/);
  assert.match(helperSource, /maxScreenDistance/);
  assert.match(helperSource, /second-click-of-double-click/);
  assert.doesNotMatch(helperSource, /DEFAULT_TOLERANCE\s*=\s*(?:1|2|4|8|16)/);
});

const header = ['Category','Subject','Page','Value','Unit','Formatted','Scale','Page Label','Segments'];
const entries = [
  { category:'Length', subject:'Pipe', page:1, value:12.5, unit:'ft', formatted:'12.5 ft', scale:'1 in = 20 ft', pageLabel:'C-101', segments:'' },
  { category:'Dimension', subject:'Clearance', page:2, value:4, unit:'ft', formatted:'4 ft', scale:'1 in = 20 ft', pageLabel:'C-102', segments:'' },
  { category:'Area', subject:'Slab', page:3, value:120, unit:'ft²', formatted:'120 ft²', scale:'1 in = 20 ft', pageLabel:'C-103', segments:'' },
  { category:'Perimeter', subject:'Fence', page:4, value:44, unit:'ft', formatted:'44 ft', scale:'1 in = 20 ft', pageLabel:'C-104', segments:'' },
  { category:'Count', subject:'Inlet', page:5, value:1, unit:'count', formatted:'1 count', scale:'', pageLabel:'C-105', segments:'' },
  { category:'Path Measurement', subject:'Route', page:6, value:20, unit:'ft', formatted:'20 ft', scale:'1 in = 20 ft', pageLabel:'C-106', segments:2 }
];
const matrix = detailMatrix(entries);

await test('Takeoff header preserves the established M3.17 first seven columns and appends only Page Label / Segments', () => {
  assert.deepEqual(Array.from(matrix[0]), header);
  assert.deepEqual(Array.from(matrix[0]).slice(0,7), ['Category','Subject','Page','Value','Unit','Formatted','Scale']);
});

await test('M3.17-style Distance/Length export row keeps identical first-seven semantics and ordering', () => {
  assert.deepEqual(Array.from(matrix[1]).slice(0,7), ['Length','Pipe',1,12.5,'ft','12.5 ft','1 in = 20 ft']);
});

await test('Dimension, Area, Perimeter, and Count keep unchanged first-seven takeoff semantics', () => {
  const byCategory = new Map(Array.from(matrix).slice(1).map(row => [row[0], Array.from(row)]));
  assert.deepEqual(byCategory.get('Dimension').slice(0,7), ['Dimension','Clearance',2,4,'ft','4 ft','1 in = 20 ft']);
  assert.deepEqual(byCategory.get('Area').slice(0,7), ['Area','Slab',3,120,'ft²','120 ft²','1 in = 20 ft']);
  assert.deepEqual(byCategory.get('Perimeter').slice(0,7), ['Perimeter','Fence',4,44,'ft','44 ft','1 in = 20 ft']);
  assert.deepEqual(byCategory.get('Count').slice(0,7), ['Count','Inlet',5,1,'count','1 count','']);
});

await test('Path Measurement uses Category and appends native Page Label plus segment count without disturbing first seven fields', () => {
  const row = Array.from(Array.from(matrix).find(r => r[0] === 'Path Measurement'));
  assert.ok(row);
  assert.deepEqual(row.slice(0,7), ['Path Measurement','Route',6,20,'ft','20 ft','1 in = 20 ft']);
  assert.deepEqual(row.slice(7), ['C-106',2]);
  assert.doesNotMatch(appSource, /\['Type','Subject','Page','Page Label','Segments','Value','Unit','Formatted','Scale'\]/);
});

await test('Takeoff Excel widths and export description match the nine-column additive matrix', () => {
  assert.match(appSource, /ws1\['!cols'\]=\[\{wch:18\},\{wch:28\},\{wch:8\},\{wch:14\},\{wch:10\},\{wch:20\},\{wch:32\},\{wch:16\},\{wch:10\}\]/);
  assert.match(appSource, /then appends native Page Label and Segments/);
});

await test('Package executes the M3.19 corrective suite in addition to the accepted M3.18 suite', () => {
  assert.match(packageJson.scripts.test, /m318-path-measurement-runtime\.mjs/);
  assert.match(packageJson.scripts.test, /m319-path-accuracy-takeoff-runtime\.mjs/);
});

const failed = tests.filter(item => !item.ok);
for (const item of tests) console.log(`${item.ok ? 'PASS' : 'FAIL'} ${item.name}${item.error ? `: ${item.error.stack || item.error}` : ''}`);
console.log(`\n${tests.length - failed.length}/${tests.length} M3.19 Path accuracy / takeoff compatibility checks passed.`);
if (failed.length) process.exitCode = 1;
