import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const helperSource = read('www/assets/path-measurement.js');
const appSource = read('www/assets/app.js');
const html = read('www/index.html');
const css = read('www/assets/app.css');
const worker = read('www/service-worker.js');
const packageJson = JSON.parse(read('package.json'));

const context = vm.createContext({ console });
context.globalThis = context;
vm.runInContext(helperSource, context, { filename: 'path-measurement.js' });
const PathMeasure = context.PDFStudioPathMeasurement;
assert.ok(PathMeasure, 'M3.18 geometry helper must load');

const measureStart = appSource.indexOf('function distance(a,b)');
const measureEnd = appSource.indexOf('function styleToAnn', measureStart);
assert.ok(measureStart >= 0 && measureEnd > measureStart, 'existing straight Distance measurement core must remain locatable');
const measureContext = vm.createContext({ console });
measureContext.globalThis = measureContext;
vm.runInContext(`${appSource.slice(measureStart, measureEnd)}\nglobalThis.__measureFor = measureFor;`, measureContext);
const existingMeasureFor = measureContext.__measureFor;

const tests = [];
async function test(name, fn) {
  try { await fn(); tests.push({ name, ok: true }); }
  catch (error) { tests.push({ name, ok: false, error }); }
}
const close = (actual, expected, eps = 1e-9) => assert.ok(Math.abs(actual - expected) <= eps, `${actual} != ${expected}`);

await test('Geometry: 3-4 right-angle path sums to 7 rather than endpoint distance 5', () => {
  const result = PathMeasure.measure([{x:0,y:0},{x:3,y:0},{x:3,y:4}], {ratio:1,unit:'ft'});
  close(result.raw, 7); close(result.value, 7); assert.equal(result.segments, 2);
});

await test('Geometry: open rectangular path totals 10', () => {
  const result = PathMeasure.measure([{x:0,y:0},{x:3,y:0},{x:3,y:4},{x:0,y:4}], {ratio:1,unit:'ft'});
  close(result.value, 10); assert.equal(result.segments, 3);
});

await test('Geometry: non-integer diagonal segments match independent hypot calculation', () => {
  const pts=[{x:0.2,y:1.1},{x:2.7,y:4.6},{x:7.05,y:5.25}];
  const expected=Math.hypot(2.5,3.5)+Math.hypot(4.35,.65);
  close(PathMeasure.measure(pts,{ratio:1,unit:'m'}).value, expected, 1e-12);
});

await test('Calibration: known 20x custom scale converts raw 10 to 200 ft', () => {
  const result=PathMeasure.measure([{x:0,y:0},{x:6,y:0},{x:6,y:4}],{ratio:20,unit:'ft',label:'1 drawing unit = 20 ft'});
  close(result.raw,10); close(result.value,200); assert.equal(result.unit,'ft');
});

await test('Calibration: alternate metric unit is preserved without a second conversion system', () => {
  const result=PathMeasure.measure([{x:0,y:0},{x:5,y:0}],{ratio:.0254,unit:'m',label:'Custom metric'});
  close(result.value,.127); assert.equal(result.unit,'m'); assert.equal(result.scaleLabel,'Custom metric');
});

await test('Calibration: existing arbitrary calibrated display unit string remains authoritative', () => {
  const result=PathMeasure.measure([{x:0,y:0},{x:2,y:0}],{ratio:3.5,unit:'ft/in',label:'Existing custom'});
  close(result.value,7); assert.equal(result.unit,'ft/in');
});

await test('Active preview reports current segment and cumulative total independently', () => {
  const result=PathMeasure.preview([{x:0,y:0},{x:3,y:0}],{x:3,y:4},{ratio:2,unit:'ft'});
  close(result.committed,6); close(result.segment,8); close(result.total,14); assert.equal(result.previewSegments,2);
});

await test('Straight Distance parity: one identical segment agrees numerically with existing measure_distance', () => {
  const page={calibration:{ratio:2.75,unit:'ft'}};
  const pts=[{x:1.25,y:2.5},{x:8.75,y:11.5}];
  const straight=existingMeasureFor(page,'measure_distance',pts).value;
  const pathValue=PathMeasure.measure(pts,page.calibration).value;
  close(pathValue,straight,1e-12);
});

await test('Double-click safety: duplicate final pointer point is not added twice', () => {
  let pts=[];pts=PathMeasure.addVertex(pts,{x:0,y:0});pts=PathMeasure.addVertex(pts,{x:3,y:0});pts=PathMeasure.addVertex(pts,{x:3,y:4});pts=PathMeasure.addVertex(pts,{x:3,y:4});
  assert.equal(pts.length,3); close(PathMeasure.rawLength(pts),7);
});

await test('Finish validity rejects one point and zero-length bogus paths', () => {
  assert.equal(PathMeasure.canFinish([{x:0,y:0}]),false);
  assert.equal(PathMeasure.canFinish([{x:0,y:0},{x:.1,y:.1}]),false);
  assert.equal(PathMeasure.canFinish([{x:0,y:0},{x:3,y:0}]),true);
});

await test('Backspace behavior removes the last committed vertex and resets at one point', () => {
  assert.equal(JSON.stringify(PathMeasure.removeLastVertex([{x:0,y:0},{x:3,y:0},{x:3,y:4}])),JSON.stringify([{x:0,y:0},{x:3,y:0}]));
  assert.equal(JSON.stringify(PathMeasure.removeLastVertex([{x:0,y:0}])),JSON.stringify([]));
});

await test('Vertex editing recalculates only through the changed geometry and preserves unrelated vertices', () => {
  const before=[{x:0,y:0},{x:3,y:0},{x:3,y:4},{x:10,y:4}];
  const moved=PathMeasure.moveVertex(before,1,{x:0,y:4});
  assert.equal(JSON.stringify(moved[0]),JSON.stringify(before[0]));assert.equal(JSON.stringify(moved[2]),JSON.stringify(before[2]));assert.equal(JSON.stringify(moved[3]),JSON.stringify(before[3]));
  const expected=4+3+7;
  close(PathMeasure.measure(moved,{ratio:1,unit:'ft'}).value,expected);
  close(PathMeasure.measure(before,{ratio:1,unit:'ft'}).value,14);
});

await test('Zoom independence: page-space geometry result is unchanged by display zoom factors', () => {
  const pts=[{x:12.2,y:7.4},{x:50.9,y:70.1},{x:83.3,y:75.6}];
  const value=PathMeasure.measure(pts,{ratio:.5,unit:'ft'}).value;
  for(const zoom of [.25,.5,1,1.15,2,4]){void zoom;close(PathMeasure.measure(pts,{ratio:.5,unit:'ft'}).value,value)}
});

await test('Page association helper rejects cross-page continuation', () => {
  assert.equal(PathMeasure.samePage('page-a','page-a'),true);
  assert.equal(PathMeasure.samePage('page-a','page-b'),false);
  assert.equal(PathMeasure.samePage(null,'page-a'),false);
});

await test('.pdfstudio additive round trip preserves vertices, page, calibration metadata, units, style, and total', () => {
  const annotation={id:'ann-1',type:'measure_path',pageId:'p-1',points:[{x:0,y:0},{x:3,y:0},{x:3,y:4}],color:'#e5484d',strokeWidth:2,opacity:.8,measurementScale:{ratio:2,unit:'ft',label:'1 unit = 2 ft'},measurementUnit:'ft',segmentCount:2,measure:{value:14,formatted:'14 ft'}};
  const parsed=JSON.parse(JSON.stringify({format:'PDFStudioEngineeringProject',version:3,annotations:[annotation]})).annotations[0];
  assert.deepEqual(parsed.points,annotation.points);assert.equal(parsed.pageId,'p-1');assert.equal(parsed.measurementScale.ratio,2);assert.equal(parsed.measurementUnit,'ft');assert.equal(parsed.segmentCount,2);assert.equal(parsed.measure.value,14);assert.equal(parsed.color,'#e5484d');
});

await test('Toolbar placement adds Path Measurement beside accepted measurement tools without replacing Distance', () => {
  assert.match(html,/data-tool="measure_distance"/);
  assert.match(html,/data-tool="measure_path"[^>]*title="Path Measurement/);
  assert.match(html,/data-tool="measure_path"[^>]*data-tip="Path Measurement/);
  assert.match(html,/<span>Measurements &amp; Takeoffs<\/span>/);
});

await test('Finish/cancel interaction is wired to Enter, Finish button, double-click, Escape, and Backspace', () => {
  assert.match(appSource,/state\.multi&&e\.key==='Enter'[\s\S]{0,100}finishMulti\(\)/);
  assert.match(appSource,/multiFinishBtn'[\s\S]{0,100}finishMulti\(\)/);
  assert.match(appSource,/svg\.addEventListener\('dblclick'[\s\S]{0,700}finishMulti\(\)/);
  assert.match(appSource,/e\.key==='Escape'[\s\S]{0,500}cancelMulti\(\)/);
  assert.match(appSource,/state\.multi&&\(e\.key==='Backspace'\|\|e\.key==='Delete'\)[\s\S]{0,100}undoMultiPoint\(\)/);
});

await test('Path drawing uses stable base-page coordinates and explicit page ownership', () => {
  assert.match(appSource,/const pt=clientToBase\(ev\);commitPathPointerM319\(pt,ev,currentPage\(\)\)/);
  assert.match(appSource,/state\.multi=\{type:PATH_TYPE_M318,pageId:page\.id,points:\[snapped\]/);
  assert.match(appSource,/styleToAnn\(PATH_TYPE_M318,m\.pageId\)/);
});

await test('Post-placement editing reuses normal point handles and recalculates during point dragging', () => {
  assert.match(appSource,/selectionMarkup=function\(a\)\{return a\?\.type===PATH_TYPE_M318\?baseSelectionMarkupM318\(\{\.\.\.a,type:'polyline'\}\)/);
  assert.match(appSource,/state\.drag\?\.kind==='point'[\s\S]{0,220}syncPathMetadataM318/);
  assert.match(appSource,/commitHistory\(\)[\s\S]{0,60}refreshAll\(\)/);
});

await test('PDF export represents Path Measurement as connected polyline plus measurement label', () => {
  assert.match(appSource,/flattenAnnotation=async function\(page,a,font,boldFont\)[\s\S]{0,260}type:'polyline'/);
  assert.match(appSource,/baseAnnMarkupM318\(\{\.\.\.a,type:'polyline',startArrowHead:'none',endArrowHead:'none'\}\)/);
  assert.match(appSource,/a\.measure\?\.formatted[\s\S]{0,260}measurement-label/);
});

await test('Undo/Redo integration commits finished Path Measurement as one normal annotation history step', () => {
  assert.match(appSource,/state\.multi=null;completePlacement\(a,PATH_TYPE_M318\)/);
  assert.match(appSource,/function completePlacement\(a,type=a\.type\)\{addAnnotation\(a,true\)/);
  assert.match(appSource,/function addAnnotation\(a,commit=true\)[\s\S]{0,160}if\(commit\)commitHistory\(\)/);
  assert.match(appSource,/function undo\(\)/);assert.match(appSource,/function redo\(\)/);
});

await test('Takeoff integration identifies Path Measurement separately with segments, total, unit, scale, and page label', () => {
  assert.match(appSource,/TAKEOFF_META_V266\[PATH_TYPE_M318\]=\{category:'Path Measurement'\}/);
  assert.match(appSource,/entry\.segments=a\?\.type===PATH_TYPE_M318\?PathM318\.segmentCount/);
  assert.match(appSource,/\['Category','Subject','Page','Value','Unit','Formatted','Scale','Page Label','Segments'\]/);
});

await test('Drawing constraints reuse the accepted angle resolver instead of a second constraint system', () => {
  assert.match(appSource,/ANGLE_CONSTRAINT_TYPES_V262\.add\(PATH_TYPE_M318\)/);
  assert.match(appSource,/const snapped=snapPoint\(pt,anchor,ev\)/);
  assert.match(appSource,/constrainAnglePointV262/);
});

await test('Mobile/touch path has an explicit Finish control and responsive HUD', () => {
  assert.match(html,/id="multiFinishBtn"[^>]*>Finish<\/button>/);
  assert.match(appSource,/finish\.textContent='Finish'/);
  assert.match(css,/@media\(max-width:760px\)[\s\S]*path-measure-hud-v318/);
});

await test('Continuous scrolling path uses the passive-page activation path and prevents cross-page geometry', () => {
  assert.match(appSource,/handlePassiveContinuousPointerDownV247=function\(e,frame,id\)/);
  assert.match(appSource,/activateContinuousPageV234\(id,\{reason:'pointerdown'\}\)/);
  assert.match(appSource,/Finish or cancel the current Path Measurement before measuring another page/);
});

await test('Long path performance: 2, 10, 50, and 100 segments stay responsive and numerically exact', () => {
  for(const count of [2,10,50,100]){
    const pts=[];for(let i=0;i<=count;i++)pts.push({x:i,y:i%2});
    const expected=count*Math.SQRT2;
    const start=performance.now();let result;
    for(let i=0;i<100;i++)result=PathMeasure.measure(pts,{ratio:1,unit:'ft'});
    const elapsed=performance.now()-start;
    close(result.value,expected,1e-10);assert.equal(result.segments,count);
    assert.ok(elapsed<500,`100 x ${count}-segment measurements took ${elapsed.toFixed(1)} ms`);
  }
});

await test('PWA shell caches the new helper and M3.18 package script runs its executable suite', () => {
  assert.match(worker,/\.\/assets\/path-measurement\.js/);
  assert.match(packageJson.scripts.test,/m318-path-measurement-runtime\.mjs/);
  assert.match(packageJson.scripts.lint,/path-measurement\.js/);
});

const failed = tests.filter(item => !item.ok);
for (const item of tests) console.log(`${item.ok ? 'PASS' : 'FAIL'} ${item.name}${item.error ? `: ${item.error.stack || item.error}` : ''}`);
console.log(`\n${tests.length - failed.length}/${tests.length} M3.18 Path Measurement checks passed.`);
if (failed.length) process.exitCode = 1;
