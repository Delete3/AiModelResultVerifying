import axios from 'axios';

// ToothRoot: the orthodontic team's AI tooth segmentation (archnorm + a 25-view 2D U-Net) and
// root generation (an SDF autoencoder + rectified flow). htyau/ToothRoot, served by
// deploy/deploy_api.py on two boxes with the same API and defaults.
//
// The Chiayi 5090 box (CADCAM-RTX5090, 192.168.50.95, since 2026-10-07) is reached the same way
// as FSAbutment: this box has no route into 192.168.50.0/24, so it goes through ezai2's public
// hostname, and the Cloudflare Access Service Token is attached by the proxy in vite.config.js
// -- server-side, never in this bundle. This box (z790, RTX 5080) had a copy as its standby from
// 2026-10-12 until 2026-11-17, when it was stopped to free that card for the HeyGears crown (the
// user); its image and data are kept on the box.
const TOOTHROOT_TARGETS = {
  rtx5090: { label: '嘉義 5090', base: '/api/toothroot-rtx5090' },
};

const baseOf = target => (TOOTHROOT_TARGETS[target] ?? TOOTHROOT_TARGETS.rtx5090).base;

const describeHttpError = error => {
  const data = error.response?.data;
  let detail = null;
  if (data instanceof ArrayBuffer) {
    const text = new TextDecoder().decode(data);
    try {
      detail = JSON.parse(text).detail ?? text;
    } catch {
      detail = text.slice(0, 300);
    }
  } else if (data && typeof data === 'object') {
    detail = data.detail ?? data.error ?? null;
  } else if (typeof data === 'string' && data && !data.trimStart().startsWith('<')) {
    detail = data.slice(0, 300);
  }
  const status = error.response?.status;
  if (status === 403) return 'Cloudflare Access 拒絕（403）：這個 viewer 實例的 Service Token 可能失效';
  if (status === 502 || status === 504) return `${status}：服務沒有回應（容器沒有在跑？）`;
  return detail ? `${status ? `${status}：` : ''}${detail}` : (error.message || '連線失敗');
};

/** /health answers 503 with a body after a CUDA fault; that body is the useful part. */
const getToothRootHealth = async target => {
  try {
    return (await axios.get(`${baseOf(target)}/health`, { timeout: 20000 })).data;
  } catch (error) {
    if (error.response?.status === 503 && error.response.data && typeof error.response.data === 'object') {
      return error.response.data;
    }
    throw new Error(describeHttpError(error));
  }
};

/**
 * Upload one or both arches and queue a job. `scans` is { upper, lower }, each a gzipped Inteware .tri
 * (orthoScan's packScan) or null; the service picks its reader from the part's name. `roots` false
 * stops after the segmentation.
 *
 * One arch is enough since 2026-10-08: the opposing jaw only seeded the sign of the
 * crown->apex axis, which ToothRoot's vote over the crowns' own shapes overrides anyway. What
 * one arch loses is the automatic upper/lower swap check, which compares the two.
 * @returns {{ jobId: string, uploadSeconds: number, sentBytes: number }}
 */
const submitToothRootJob = async ({ target, scans, roots = true, res = 192, swap = 'auto', seed = 0, onStage = () => {} }) => {
  const form = new FormData();
  let sentBytes = 0;
  for (const jaw of ['upper', 'lower']) {
    if (!scans[jaw]) continue;
    form.append(jaw, scans[jaw], `${jaw}.tri.gz`);
    sentBytes += scans[jaw].size;
  }
  form.append('roots', roots ? '1' : '0');
  form.append('res', String(res));
  form.append('swap', swap);
  form.append('seed', String(seed));

  onStage(`上傳 ${(sentBytes / 1048576).toFixed(1)} MB…`);
  const startedAt = performance.now();
  try {
    const response = await axios.post(`${baseOf(target)}/v1/jobs`, form, { timeout: 10 * 60 * 1000 });
    return { jobId: response.data.job_id, uploadSeconds: (performance.now() - startedAt) / 1000, sentBytes };
  } catch (error) {
    throw new Error(describeHttpError(error));
  }
};

/** Step 2 again on a finished job's segmentation, e.g. at another resolution. */
const rerunToothRootRoots = async (target, jobId, { res, seed = 0 }) => {
  const form = new FormData();
  form.append('res', String(res));
  form.append('seed', String(seed));
  try {
    await axios.post(`${baseOf(target)}/v1/jobs/${jobId}/roots`, form, { timeout: 60000 });
  } catch (error) {
    throw new Error(describeHttpError(error));
  }
};

const getToothRootJob = async (target, jobId) => {
  try {
    return (await axios.get(`${baseOf(target)}/v1/jobs/${jobId}`, { timeout: 30000 })).data;
  } catch (error) {
    throw new Error(describeHttpError(error));
  }
};

/**
 * Poll until the job leaves the queue/GPU. `onUpdate` gets every status document.
 * Resolves with the final one; throws on a failed job.
 */
const waitForToothRootJob = async (target, jobId, { onUpdate = () => {}, pollMs = 1000, timeoutMs = 20 * 60 * 1000 } = {}) => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const job = await getToothRootJob(target, jobId);
    onUpdate(job);
    if (job.state === 'done') return job;
    if (job.state === 'failed') throw new Error(job.error || '工作失敗');
    if (Date.now() > deadline) throw new Error(`工作 ${jobId} 超過 ${timeoutMs / 60000} 分鐘沒有完成`);
    await new Promise(resolve => setTimeout(resolve, pollMs));
  }
};

/** One output file as an ArrayBuffer. The service gzips PLY on the wire; the browser inflates it. */
const fetchToothRootFile = async (target, jobId, path) => {
  try {
    const response = await axios.get(`${baseOf(target)}/v1/jobs/${jobId}/files/${path}`, {
      responseType: 'arraybuffer',
      timeout: 5 * 60 * 1000,
    });
    return response.data;
  } catch (error) {
    throw new Error(`${path}：${describeHttpError(error)}`);
  }
};

const fetchToothRootArchive = async (target, jobId) => {
  try {
    const response = await axios.get(`${baseOf(target)}/v1/jobs/${jobId}/archive`, {
      responseType: 'arraybuffer',
      timeout: 10 * 60 * 1000,
    });
    return new Blob([response.data], { type: 'application/zip' });
  } catch (error) {
    throw new Error(describeHttpError(error));
  }
};

/** Fire and forget: the outputs are the patient's scan, and the box keeps them 2 h at most anyway. */
const deleteToothRootJob = (target, jobId) => axios.delete(`${baseOf(target)}/v1/jobs/${jobId}`, { timeout: 20000 }).catch(() => {});

export {
  TOOTHROOT_TARGETS,
  deleteToothRootJob,
  fetchToothRootArchive,
  fetchToothRootFile,
  getToothRootHealth,
  rerunToothRootRoots,
  submitToothRootJob,
  waitForToothRootJob,
};
