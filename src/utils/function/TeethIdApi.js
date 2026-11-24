import axios from 'axios';
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

// AI齒位: the teeth-id trial service on this box (z790), container teethid-api on 172.17.0.1:8042,
// reached through the /api/teethid proxy in vite.config.js. From both arch scans it suggests which
// FDI positions to make and as what (crown / implant / pontic); the person corrects the chart and
// confirms, and the service keeps the confirmed answer and the scans on the box, to measure the
// model and, later, to calibrate when a suggestion may be taken without a look. It never does that
// today. Model, numbers and the service itself: the laptop's docs/teeth-id.md (2026-11-24).
const TEETHID_BASE = '/api/teethid';

const describeTeethIdError = error => {
  const data = error.response?.data;
  const detail = data && typeof data === 'object' ? data.error ?? data.detail : null;
  const status = error.response?.status;
  if (status === 502 || status === 504) return `${status}：AI齒位服務沒有回應（容器 teethid-api 沒有在跑？）`;
  return detail ? `${status ? `${status}：` : ''}${detail}` : (error.message || '連線失敗');
};

/**
 * A scan as it is on screen, as a gzipped binary little-endian PLY: positions only, indexed (an
 * STL's three-per-face vertices are merged first). About a quarter of the STL's size, and the
 * service reads it to the same answer as the STL it came from (checked on 20 test cases). The
 * scans are drawn exactly as uploaded, so this is the uploaded frame, the one markers come back in.
 * @param {THREE.BufferGeometry} geometry
 */
const scanToPlyGz = async geometry => {
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', geometry.getAttribute('position'));
  if (geometry.index) g.setIndex(geometry.index);
  else g = mergeVertices(g);
  const pos = g.getAttribute('position');
  const index = g.index;
  const nv = pos.count;
  const nf = Math.floor(index.count / 3);
  const head = new TextEncoder().encode([
    'ply', 'format binary_little_endian 1.0', `element vertex ${nv}`,
    'property float x', 'property float y', 'property float z',
    `element face ${nf}`, 'property list uchar int vertex_indices', 'end_header', '',
  ].join('\n'));
  const body = new ArrayBuffer(nv * 12 + nf * 13);
  const view = new DataView(body);
  let o = 0;
  for (let i = 0; i < nv; i++, o += 12) {
    view.setFloat32(o, pos.getX(i), true);
    view.setFloat32(o + 4, pos.getY(i), true);
    view.setFloat32(o + 8, pos.getZ(i), true);
  }
  for (let f = 0; f < nf; f++, o += 13) {
    view.setUint8(o, 3);
    view.setInt32(o + 1, index.getX(3 * f), true);
    view.setInt32(o + 5, index.getX(3 * f + 1), true);
    view.setInt32(o + 9, index.getX(3 * f + 2), true);
  }
  const stream = new Blob([head, body]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).blob();
};

const getTeethIdHealth = async () => (await axios.get(`${TEETHID_BASE}/health`, { timeout: 15000 })).data;

/**
 * Both arch meshes of the case -> the service's suggestion, plus what the browser spent.
 * @param {{upper: THREE.Mesh, lower: THREE.Mesh}} meshes
 * @param {(stage: string) => void} [onStage]
 */
const predictTeeth = async (meshes, onStage) => {
  onStage?.('整理口掃…');
  const t0 = performance.now();
  const upper = await scanToPlyGz(meshes.upper.geometry);
  const lower = await scanToPlyGz(meshes.lower.geometry);
  const prepare = (performance.now() - t0) / 1000;
  const sentMb = (upper.size + lower.size) / 2 ** 20;
  const form = new FormData();
  form.append('upper', upper, 'upper.ply.gz');
  form.append('lower', lower, 'lower.ply.gz');
  onStage?.(`上傳並判讀（${sentMb.toFixed(1)} MB）…`);
  const t1 = performance.now();
  const { data } = await axios.post(`${TEETHID_BASE}/predict`, form, { timeout: 180000 });
  return { ...data, client: { prepare_s: prepare, request_s: (performance.now() - t1) / 1000, sent_mb: sentMb } };
};

/** The person's chart for one suggestion. Sending again replaces the earlier answer. */
const sendTeethFeedback = async (id, final, note) =>
  (await axios.post(`${TEETHID_BASE}/feedback`, { id, final, note }, { timeout: 30000 })).data;

export { describeTeethIdError, getTeethIdHealth, predictTeeth, sendTeethFeedback };
