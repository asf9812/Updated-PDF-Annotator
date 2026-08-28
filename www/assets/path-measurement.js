'use strict';

(function initPdfStudioPathMeasurement(global) {
  const DEFAULT_TOLERANCE = 0.75;

  function finitePoint(point) {
    return !!point && Number.isFinite(Number(point.x)) && Number.isFinite(Number(point.y));
  }

  function copyPoint(point) {
    return { x: Number(point.x), y: Number(point.y) };
  }

  function distance(a, b) {
    if (!finitePoint(a) || !finitePoint(b)) return 0;
    return Math.hypot(Number(b.x) - Number(a.x), Number(b.y) - Number(a.y));
  }

  function normalizePoints(points, tolerance = DEFAULT_TOLERANCE) {
    const clean = [];
    for (const point of Array.isArray(points) ? points : []) {
      if (!finitePoint(point)) continue;
      const next = copyPoint(point);
      if (!clean.length || distance(clean[clean.length - 1], next) > tolerance) clean.push(next);
    }
    return clean;
  }

  function addVertex(points, point, tolerance = DEFAULT_TOLERANCE) {
    const clean = normalizePoints(points, tolerance);
    if (!finitePoint(point)) return clean;
    const next = copyPoint(point);
    if (!clean.length || distance(clean[clean.length - 1], next) > tolerance) clean.push(next);
    return clean;
  }

  function removeLastVertex(points) {
    const clean = normalizePoints(points);
    if (clean.length <= 1) return [];
    clean.pop();
    return clean;
  }

  function rawLengthNormalized(clean) {
    let total = 0;
    for (let i = 1; i < clean.length; i += 1) total += distance(clean[i - 1], clean[i]);
    return total;
  }

  function rawLength(points) {
    return rawLengthNormalized(normalizePoints(points, 0));
  }

  function segmentCount(points) {
    return Math.max(0, normalizePoints(points).length - 1);
  }

  function normalizeCalibration(calibration) {
    const ratio = Number(calibration?.ratio);
    return {
      ratio: Number.isFinite(ratio) && ratio > 0 ? ratio : 1,
      unit: String(calibration?.unit || 'pt'),
      label: String(calibration?.label || 'Uncalibrated')
    };
  }

  function measure(points, calibration) {
    const normalized = normalizePoints(points);
    const cal = normalizeCalibration(calibration);
    const raw = rawLengthNormalized(normalized);
    return {
      raw,
      value: raw * cal.ratio,
      ratio: cal.ratio,
      unit: cal.unit,
      scaleLabel: cal.label,
      segments: Math.max(0, normalized.length - 1)
    };
  }

  function preview(points, hover, calibration) {
    const normalized = normalizePoints(points);
    const cal = normalizeCalibration(calibration);
    const committedRaw = rawLengthNormalized(normalized);
    const last = normalized[normalized.length - 1];
    const previewRaw = last && finitePoint(hover) ? distance(last, hover) : 0;
    return {
      committedRaw,
      segmentRaw: previewRaw,
      totalRaw: committedRaw + previewRaw,
      committed: committedRaw * cal.ratio,
      segment: previewRaw * cal.ratio,
      total: (committedRaw + previewRaw) * cal.ratio,
      ratio: cal.ratio,
      unit: cal.unit,
      scaleLabel: cal.label,
      committedSegments: Math.max(0, normalized.length - 1),
      previewSegments: Math.max(0, normalized.length - 1) + (previewRaw > 0 ? 1 : 0)
    };
  }

  function canFinish(points, tolerance = DEFAULT_TOLERANCE) {
    const normalized = normalizePoints(points, tolerance);
    return normalized.length >= 2 && rawLengthNormalized(normalized) > tolerance;
  }

  function moveVertex(points, index, point) {
    const clean = normalizePoints(points, 0);
    if (!Number.isInteger(index) || index < 0 || index >= clean.length || !finitePoint(point)) return clean;
    clean[index] = copyPoint(point);
    return clean;
  }

  function samePage(pathPageId, targetPageId) {
    return !!pathPageId && !!targetPageId && String(pathPageId) === String(targetPageId);
  }

  // M3.19: event-aware double-click finish tracking. This intentionally works in
  // transient screen/event coordinates so zoom never changes what counts as the
  // browser's second click. It is not annotation geometry and is never persisted.
  function createDoubleClickFinishTracker(options = {}) {
    const maxDelayMs = Number.isFinite(Number(options.maxDelayMs)) ? Number(options.maxDelayMs) : 750;
    const maxScreenDistance = Number.isFinite(Number(options.maxScreenDistance)) ? Number(options.maxScreenDistance) : 16;
    let previous = null;
    let latest = null;

    function eventNumber(event, key, fallback = 0) {
      const value = Number(event?.[key]);
      return Number.isFinite(value) ? value : fallback;
    }

    function recordPointerDown({ event, pageId, beforeCount, afterCount } = {}) {
      previous = latest;
      const before = Math.max(0, Number(beforeCount) || 0);
      const after = Math.max(0, Number(afterCount) || 0);
      latest = {
        pageId: pageId == null ? null : String(pageId),
        pointerType: String(event?.pointerType || 'mouse'),
        timeStamp: eventNumber(event, 'timeStamp', Date.now()),
        clientX: eventNumber(event, 'clientX'),
        clientY: eventNumber(event, 'clientY'),
        beforeCount: before,
        afterCount: after,
        addedVertex: after > before
      };
      return { ...latest };
    }

    function resolveDoubleClick({ event, pageId, pointCount } = {}) {
      const first = previous;
      const second = latest;
      const result = { discardLastVertex: false, reason: 'not-a-finishing-second-click' };
      if (!first || !second) return result;
      if (second.pointerType === 'touch') return result;
      const targetPage = pageId == null ? null : String(pageId);
      if (!targetPage || first.pageId !== targetPage || second.pageId !== targetPage) return result;
      const dt = second.timeStamp - first.timeStamp;
      if (!(dt >= 0 && dt <= maxDelayMs)) return result;
      const betweenClicks = Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY);
      if (betweenClicks > maxScreenDistance) return result;
      const eventX = eventNumber(event, 'clientX', second.clientX);
      const eventY = eventNumber(event, 'clientY', second.clientY);
      if (Math.hypot(eventX - second.clientX, eventY - second.clientY) > maxScreenDistance) return result;
      const count = Math.max(0, Number(pointCount) || 0);
      if (!second.addedVertex || second.afterCount !== count || second.beforeCount !== count - 1) return result;
      return { discardLastVertex: true, reason: 'second-click-of-double-click', vertexIndex: count - 1 };
    }

    function reset() { previous = null; latest = null; }

    return Object.freeze({ recordPointerDown, resolveDoubleClick, reset });
  }

  global.PDFStudioPathMeasurement = Object.freeze({
    DEFAULT_TOLERANCE,
    distance,
    normalizePoints,
    addVertex,
    removeLastVertex,
    rawLength,
    segmentCount,
    normalizeCalibration,
    measure,
    preview,
    canFinish,
    moveVertex,
    samePage,
    createDoubleClickFinishTracker
  });
})(globalThis);
