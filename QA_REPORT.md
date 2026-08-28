# PDF Studio v3.0 AI Studio M3.19 — Path Measurement Accuracy & Takeoff Compatibility QA Report

## Scope
M3.19 uses the accepted M3.18 Continuous Path Measurement ZIP as its baseline. The Node/PWA application was not rebuilt. The corrective is limited to Path Measurement double-click finish accuracy, takeoff detail export backward compatibility, version identity, and executable regression coverage.

## Double-click corrective
- Path Measurement still commits ordinary pointerdown vertices through the existing base-PDF coordinate and constraint path.
- A transient `createDoubleClickFinishTracker()` records only the last two Path Measurement mouse pointerdowns in screen/event coordinates, including page, timestamp, client position, and whether the pointerdown actually added a vertex.
- On `dblclick`, if the final committed vertex is proven to be the second click of the browser finish gesture, that one vertex is removed before the normal Path Measurement finish path runs.
- The tracker is reset on finish, cancel, and active-point undo and is never stored in the annotation, page geometry, cache, or `.pdfstudio` project.
- The existing `0.75` drawing-unit normalization tolerance was not increased.

## Takeoff compatibility
The detail export matrix is now:

`Category | Subject | Page | Value | Unit | Formatted | Scale | Page Label | Segments`

The first seven fields match the established M3.17 ordering and semantics. Existing Length, Dimension, Area, Perimeter, and Count rows leave `Segments` blank. Path Measurement uses `Category = Path Measurement`, preserves native Page Label, and reports its segment count in the appended field. Excel widths and the export dialog description were updated for the nine-column matrix.

## New executable M3.19 tests
16/16 pass, covering:
- event-aware app wiring;
- exact-position double-click;
- 1 px jitter at 25%, 100%, and 400% zoom;
- 6 px jitter at 25%, 100%, and 400% zoom;
- intentional short final segment + explicit Finish;
- unchanged geometry tolerance;
- M3.17 first-seven takeoff header compatibility;
- Length/Distance row compatibility;
- Dimension, Area, Perimeter, and Count first-seven compatibility;
- Path Measurement Page Label / Segments append behavior;
- Excel widths and export description;
- package execution of both M3.18 and M3.19 suites.

## Regression
- Inherited/updated M3.18 and older checks: **107/107**
- New M3.19 checks: **16/16**
- Total: **123/123**
- `npm run lint`: PASS
- `npm test`: PASS
- `npm start`: PASS

## Runtime route verification
The real Node server reported `PDF Studio M3.19 (3.0.0-m3.19)`. HTTP 200 was confirmed for `/`, `/assets/build-info.js`, `/assets/path-measurement.js`, `/assets/document-intelligence-storage.js`, `/assets/document-chat.js`, `/service-worker.js`, `/api/ai/status`, and `/api/config`. `/assets/build-info.js` returned `Cache-Control: no-cache`. Hosted Gemini/OpenAI and Google Drive credentials were not configured in the local runtime.

## Version identity
- Friendly: `M3.19`
- Package: `3.0.0-m3.19`
- PWA cache: `pdf-studio-v3.0-aistudio-m3.19`
- Document Intelligence: `m1.2`
- Document Chat: `m1.0`
- Portable Index: `1`

## Protected/unrelated systems
The protected prompt regression remains passing. Document Chat, PWA shell, and service-worker implementation files were not modified by this corrective. Document Intelligence lifecycle/storage, Drive, Recovery, PDF export architecture, Large Document Mode, AI reasoning controls, and unrelated markup tools were not redesigned.

## Browser limitation
No graphical browser interaction test is claimed in this environment. The real Node server/routes and executable event/geometry/export compatibility suites were run successfully.
