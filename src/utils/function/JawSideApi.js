import axios from 'axios';

import scanToPlyGz from '../loader/scanToPlyGz';

// 上顎還是下顎: the jaw service's TEST build on this box (z790), container jaw-side-test on
// 172.17.0.1:8043, reached through the /api/jawside proxy in vite.config.js. Its POST /classify takes
// one scan or the two of a case and says which is the upper arch (the 2026-11-24 classifier, run on
// the points the production upper jaw model has re-oriented). Production does not have it yet; the
// laptop's docs/jaw-classify.md has the model, the numbers and how it is served.
const JAWSIDE_BASE = '/api/jawside';

// The service's own thresholds, used only if a response does not carry them.
const PAIR_MARGIN = 3;
const SINGLE_LOGIT = 2;

const describeJawSideError = error => {
  const data = error.response?.data;
  const detail = data && typeof data === 'object' ? data.error ?? data.detail : null;
  const status = error.response?.status;
  // Vite's proxy answers 500 with no body when nothing listens behind it.
  if (status === 502 || status === 504 || (status === 500 && !detail)) {
    return `${status}：上下顎判斷服務沒有回應（容器 jaw-side-test 沒有在跑？）`;
  }
  return detail ? `${status ? `${status}：` : ''}${detail}` : (error.message || '連線失敗');
};

/**
 * One or two scan geometries -> the service's answer, plus what the browser spent.
 * @param {{geometry: import('three').BufferGeometry, name: string}[]} scans
 */
const classifyScans = async scans => {
  const t0 = performance.now();
  const blobs = await Promise.all(scans.map(scan => scanToPlyGz(scan.geometry)));
  const prepare = (performance.now() - t0) / 1000;
  const form = new FormData();
  // The part's name carries the format to the service; the original name stays on screen.
  blobs.forEach((blob, i) => form.append('files', blob, `scan${i + 1}.ply.gz`));
  const t1 = performance.now();
  const { data } = await axios.post(JAWSIDE_BASE + '/classify', form, { timeout: 120000 });
  const sentMb = blobs.reduce((sum, blob) => sum + blob.size, 0) / 2 ** 20;
  return { ...data, client: { prepare_s: prepare, request_s: (performance.now() - t1) / 1000, sent_mb: sentMb } };
};

/** What a scan carries on screen (CaseScene.setScanSide) from result i of a response. */
const sideOf = (response, i) => {
  const r = response.results[i];
  if (!r.success) return { error: r.error ?? '無法判斷' };
  return {
    logit: r.logit,
    pUpper: r.p_upper,
    confident: r.confident,
    pairMargin: response.model?.pair_margin ?? PAIR_MARGIN,
    singleLogit: response.model?.single_logit ?? SINGLE_LOGIT,
  };
};

/**
 * The two slots' answers read together, whichever way the scans got there (both at once, one per
 * slot, or swapped by hand): the larger logit is the upper arch.
 * @returns {null | {swapped: boolean, margin: number, confident: boolean, sameJaw: 'upper'|'lower'|null}}
 */
const pairOf = (upper, lower) => {
  if (upper?.logit == null || lower?.logit == null) return null;
  const single = upper.singleLogit ?? SINGLE_LOGIT;
  const margin = Math.abs(upper.logit - lower.logit);
  const sameJaw = Math.min(Math.abs(upper.logit), Math.abs(lower.logit)) >= single
    && (upper.logit > 0) === (lower.logit > 0) ? (upper.logit > 0 ? 'upper' : 'lower') : null;
  return {
    swapped: upper.logit < lower.logit,
    margin,
    confident: margin >= (upper.pairMargin ?? PAIR_MARGIN) && !sameJaw,
    sameJaw,
  };
};

export { classifyScans, describeJawSideError, pairOf, sideOf };
