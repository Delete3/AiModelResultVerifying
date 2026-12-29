// airdental 的 client/default/airdesign/workflow/AbutmentDesign/abutmentMargin/implantSite.js（997d8d2ab，2026-12-19），
// 算法原樣搬過來，只改了縮排（4 格 → 2 格）和這三行。
// 調好之後要送回 airdental：tools/sync_airdental_geometry.py 的 reindent 可以還原成 4 格。
import * as THREE from 'three';

/**
 * 植體位置附近的口掃，以及通過植體軸的剖面。
 *
 * 局部座標：原點＝植體平台中心，z＝植體軸（朝咬合面），x＝齒位的頰側，y＝z × x。
 * 剖面方向 θ 從頰側起算（0＝頰側、±90°＝鄰接面、180°＝舌／腭側）。
 */

const SITE_OPTIONS = {
  /** 只取離植體軸這麼近的三角形（mm）；軟組織隧道外緣大多在 5.5 mm 以內 */
  radius: 7.5,
  /** 只取這個高度範圍（沿植體軸，mm） */
  minHeight: -5,
  maxHeight: 12,
  /** 同位置的頂點合併（mm）：建單當下記憶體裡是剛讀進來、頂點沒有合併的 STL 三角形 */
  weldTolerance: 1e-4,
  /** 頂點離軸比這近的三角形不切剖面（植體孔洞中央、掃描軟體補起來的圓頂） */
  nearAxis: 0.4,
  /** 開放邊界（沒掃到的洞的邊）查詢網格的格子大小（mm） */
  boundaryCell: 0.5,
};

const PROFILE_OPTIONS = {
  /** 剖面重新取樣的間距（mm，沿曲線） */
  step: 0.05,
  /** 算仰角的半窗（mm） */
  smooth: 0.1,
  /** 比這短的剖面折線不要（mm） */
  minLength: 0.3,
};

const ANGLE_BINS = 720;

/**
 * @typedef {object} ImplantFrame
 * @property {THREE.Vector3} center 植體平台中心（世界座標）
 * @property {THREE.Vector3} axis 植體軸，朝咬合面
 * @property {THREE.Vector3} buccal 頰側（垂直植體軸）
 * @property {THREE.Vector3} side axis × buccal
 * @property {THREE.Matrix4} toWorld 局部 → 世界
 * @property {THREE.Matrix4} toLocal 世界 → 局部
 */

/**
 * @param {THREE.Vector3} axis 植體軸（朝咬合面）
 * @param {THREE.Vector3} center 植體平台中心
 * @param {THREE.Vector3|null} buccal 頰側方向；沒有或和植體軸平行時任取一個垂直方向
 * @returns {ImplantFrame}
 */
const makeImplantFrame = (axis, center, buccal) => {
  const z = axis.clone().normalize();
  let x = buccal ? buccal.clone().projectOnPlane(z) : new THREE.Vector3();
  if (x.lengthSq() < 1e-10) x = (Math.abs(z.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).projectOnPlane(z);
  x.normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  const toWorld = new THREE.Matrix4().makeBasis(x, y, z).setPosition(center);
  return { center: center.clone(), axis: z, buccal: x, side: y, toWorld, toLocal: toWorld.clone().invert() };
};

/**
 * @typedef {object} ImplantSite
 * @property {ImplantFrame} frame
 * @property {Float64Array} positions 合併後的頂點（局部座標）
 * @property {Uint32Array} triangles
 * @property {Float64Array} normals 每個三角形朝外的單位法向（局部座標）
 * @property {Set<number>} openEdges 開放邊界的邊（edgeKey）
 * @property {(a: number, b: number) => number} edgeKey
 * @property {(x: number, y: number, z: number, limit: number) => number} clearanceAt 到最近開放邊界的距離，超過 limit 回傳 limit
 * @property {number[][]} angleBins 每 0.5° 一格，可能被該方向剖面切到的三角形
 * @property {Float64Array} radii 頂點離軸距離
 */

/**
 * 取出植體附近的口掃，轉到局部座標並合併同位置的頂點
 * @param {object} params
 * @param {THREE.BufferGeometry} params.geometry
 * @param {THREE.Matrix4} params.matrix geometry → 世界座標
 * @param {ImplantFrame} params.frame
 * @param {Partial<typeof SITE_OPTIONS>} [params.options]
 * @returns {ImplantSite}
 */
const buildImplantSite = ({ geometry, matrix, frame, options = {} }) => {
  const { radius, minHeight, maxHeight, weldTolerance, nearAxis, boundaryCell } = { ...SITE_OPTIONS, ...options };
  const position = geometry.attributes.position;
  const vertexCount = position.count;
  const e = new THREE.Matrix4().multiplyMatrices(frame.toLocal, matrix).elements;
  const local = new Float64Array(vertexCount * 3);
  const inside = new Uint8Array(vertexCount);
  const radius2 = radius * radius;
  for (let v = 0; v < vertexCount; v++) {
    const px = position.getX(v), py = position.getY(v), pz = position.getZ(v);
    const x = e[0] * px + e[4] * py + e[8] * pz + e[12];
    const y = e[1] * px + e[5] * py + e[9] * pz + e[13];
    const z = e[2] * px + e[6] * py + e[10] * pz + e[14];
    local[v * 3] = x;
    local[v * 3 + 1] = y;
    local[v * 3 + 2] = z;
    inside[v] = x * x + y * y <= radius2 && z >= minHeight && z <= maxHeight ? 1 : 0;
  }

  // 同位置的頂點合併成一個，剖面才接得起來
  const scale = 1 / weldTolerance;
  const remap = new Int32Array(vertexCount).fill(-1);
  const ids = new Map();
  const welded = [];
  const weld = v => {
    if (remap[v] >= 0) return remap[v];
    const key = `${Math.round(local[v * 3] * scale)},${Math.round(local[v * 3 + 1] * scale)},${Math.round(local[v * 3 + 2] * scale)}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = welded.length / 3;
      ids.set(key, id);
      welded.push(local[v * 3], local[v * 3 + 1], local[v * 3 + 2]);
    }
    remap[v] = id;
    return id;
  };
  const { index } = geometry;
  const triangleCount = Math.floor((index ? index.count : vertexCount) / 3);
  const triangleList = [];
  for (let t = 0; t < triangleCount; t++) {
    const a0 = index ? index.getX(t * 3) : t * 3;
    const b0 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const c0 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
    if (!inside[a0] && !inside[b0] && !inside[c0]) continue;
    const a = weld(a0), b = weld(b0), c = weld(c0);
    if (a != b && b != c && a != c) triangleList.push(a, b, c);
  }
  const positions = Float64Array.from(welded);
  const triangles = Uint32Array.from(triangleList);
  const count = positions.length / 3;
  const radii = new Float64Array(count);
  for (let v = 0; v < count; v++) radii[v] = Math.hypot(positions[v * 3], positions[v * 3 + 1]);

  // 三角形法向；口掃外側牙齦應該朝咬合面，整體朝下就是網格方向相反
  const normals = new Float64Array(triangles.length);
  let facing = 0;
  for (let t = 0; t < triangles.length; t += 3) {
    const a = triangles[t] * 3, b = triangles[t + 1] * 3, c = triangles[t + 2] * 3;
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz) || 1;
    normals[t] = nx / length;
    normals[t + 1] = ny / length;
    normals[t + 2] = nz / length;
    const r = (radii[triangles[t]] + radii[triangles[t + 1]] + radii[triangles[t + 2]]) / 3;
    if (r > radius - 3 && r < radius - 0.5) facing += nz;
  }
  if (facing < 0) for (let i = 0; i < normals.length; i++) normals[i] = -normals[i];

  // 開放邊界：只屬於一個三角形的邊；取範圍邊緣切出來的不算
  const edgeKey = (a, b) => (a < b ? a * count + b : b * count + a);
  const edgeUse = new Map();
  for (let t = 0; t < triangles.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const key = edgeKey(triangles[t + k], triangles[t + (k + 1) % 3]);
      edgeUse.set(key, (edgeUse.get(key) || 0) + 1);
    }
  }
  const interior = v => radii[v] < radius - 0.3 && positions[v * 3 + 2] > minHeight + 0.3 && positions[v * 3 + 2] < maxHeight - 0.3;
  const openEdges = new Set();
  const segments = [];
  for (const [key, uses] of edgeUse) {
    if (uses != 1) continue;
    const a = Math.floor(key / count), b = key - a * count;
    if (!interior(a) || !interior(b)) continue;
    openEdges.add(key);
    segments.push(a, b);
  }

  // 開放邊界的格子索引
  const cellOf = value => Math.floor(value / boundaryCell);
  const cellKey = (i, j, k) => `${i},${j},${k}`;
  const grid = new Map();
  for (let s = 0; s < segments.length; s += 2) {
    const a = segments[s] * 3, b = segments[s + 1] * 3;
    for (let i = cellOf(Math.min(positions[a], positions[b])); i <= cellOf(Math.max(positions[a], positions[b])); i++)
      for (let j = cellOf(Math.min(positions[a + 1], positions[b + 1])); j <= cellOf(Math.max(positions[a + 1], positions[b + 1])); j++)
        for (let k = cellOf(Math.min(positions[a + 2], positions[b + 2])); k <= cellOf(Math.max(positions[a + 2], positions[b + 2])); k++) {
          const key = cellKey(i, j, k);
          if (!grid.has(key)) grid.set(key, []);
          grid.get(key).push(s);
        }
  }
  const clearanceAt = (x, y, z, limit) => {
    let best = limit * limit;
    const seen = new Set();
    for (let i = cellOf(x - limit); i <= cellOf(x + limit); i++)
      for (let j = cellOf(y - limit); j <= cellOf(y + limit); j++)
        for (let k = cellOf(z - limit); k <= cellOf(z + limit); k++) {
          const list = grid.get(cellKey(i, j, k));
          if (!list) continue;
          for (const s of list) {
            if (seen.has(s)) continue;
            seen.add(s);
            const a = segments[s] * 3, b = segments[s + 1] * 3;
            const dx = positions[b] - positions[a], dy = positions[b + 1] - positions[a + 1], dz = positions[b + 2] - positions[a + 2];
            const length2 = dx * dx + dy * dy + dz * dz || 1e-12;
            const t = Math.max(0, Math.min(1, ((x - positions[a]) * dx + (y - positions[a + 1]) * dy + (z - positions[a + 2]) * dz) / length2));
            const ex = positions[a] + dx * t - x, ey = positions[a + 1] + dy * t - y, ez = positions[a + 2] + dz * t - z;
            best = Math.min(best, ex * ex + ey * ey + ez * ez);
          }
        }
    return Math.sqrt(best);
  };

  // 每個三角形繞軸涵蓋的角度範圍 → 可能被哪些方向的剖面切到
  const angleBins = Array.from({ length: ANGLE_BINS }, () => []);
  const binWidth = 2 * Math.PI / ANGLE_BINS;
  for (let t = 0; t < triangles.length; t += 3) {
    const vertices = [triangles[t], triangles[t + 1], triangles[t + 2]];
    if (vertices.some(v => radii[v] < nearAxis)) continue;
    const angles = vertices.map(v => {
      const angle = Math.atan2(positions[v * 3 + 1], positions[v * 3]);
      return angle < 0 ? angle + 2 * Math.PI : angle;
    }).sort((a, b) => a - b);
    const gaps = [angles[1] - angles[0], angles[2] - angles[1], 2 * Math.PI - (angles[2] - angles[0])];
    const largest = gaps.indexOf(Math.max(...gaps));
    const start = angles[(largest + 1) % 3];
    const width = 2 * Math.PI - gaps[largest];
    if (width > Math.PI / 2) continue;
    const first = Math.floor(start / binWidth), last = Math.floor((start + width) / binWidth);
    for (let bin = first; bin <= last; bin++) angleBins[bin % ANGLE_BINS].push(t);
  }

  return { frame, positions, triangles, normals, openEdges, edgeKey, clearanceAt, angleBins, radii };
};

/**
 * @typedef {object} ProfileLine 剖面上一段連續的折線，已重新取樣；走的方向讓口掃朝外的那一面在左邊
 * （沿坑壁往上走、越過坑口往外），仰角 angle 是走的方向和水平面的夾角（度）
 * @property {Float64Array} r 離軸距離
 * @property {Float64Array} h 沿植體軸高度
 * @property {Float64Array} angle 仰角（度），頭尾 smooth 範圍內是 NaN
 * @property {boolean} startOpen 起點在開放邊界上（沒掃到的洞的邊）
 * @property {boolean} endOpen
 * @property {number} step
 */

/**
 * 切出通過植體軸、往 θ 方向的半平面剖面
 * @param {ImplantSite} site
 * @param {number} theta 從頰側起算（弧度）
 * @param {Partial<typeof PROFILE_OPTIONS>} [options]
 * @returns {ProfileLine[]}
 */
const sliceProfile = (site, theta, options = {}) => {
  const { step, smooth, minLength } = { ...PROFILE_OPTIONS, ...options };
  const { positions, triangles, normals, openEdges, edgeKey, angleBins } = site;
  const cos = Math.cos(theta), sin = Math.sin(theta);
  const normalized = ((theta % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const bin = Math.floor(normalized / (2 * Math.PI / ANGLE_BINS)) % ANGLE_BINS;

  // 每個三角形切出一段，兩端記是哪條邊，之後依邊接起來
  const segments = [];
  const byKey = new Map();
  for (const t of angleBins[bin]) {
    const ends = [];
    for (let k = 0; k < 3; k++) {
      const u = triangles[t + k], v = triangles[t + (k + 1) % 3];
      const su = -sin * positions[u * 3] + cos * positions[u * 3 + 1];
      const sv = -sin * positions[v * 3] + cos * positions[v * 3 + 1];
      if ((su >= 0) == (sv >= 0)) continue;
      const f = su / (su - sv);
      const x = positions[u * 3] + (positions[v * 3] - positions[u * 3]) * f;
      const y = positions[u * 3 + 1] + (positions[v * 3 + 1] - positions[u * 3 + 1]) * f;
      const z = positions[u * 3 + 2] + (positions[v * 3 + 2] - positions[u * 3 + 2]) * f;
      ends.push({ key: edgeKey(u, v), r: cos * x + sin * y, h: z });
    }
    if (ends.length != 2 || ends[0].r <= 0 || ends[1].r <= 0) continue;
    const id = segments.length;
    segments.push({ ends, nr: cos * normals[t] + sin * normals[t + 1], nh: normals[t + 2] });
    for (const end of ends) {
      if (!byKey.has(end.key)) byKey.set(end.key, []);
      byKey.get(end.key).push(id);
    }
  }

  // 依共用的邊接成折線
  const used = new Uint8Array(segments.length);
  const extend = (chain, key) => {
    for (;;) {
      const next = (byKey.get(key) || []).find(id => !used[id]);
      if (next === undefined) return key;
      used[next] = 1;
      const segment = segments[next];
      const far = segment.ends[0].key == key ? segment.ends[1] : segment.ends[0];
      chain.push({ point: far, segment });
      key = far.key;
    }
  };
  const lines = [];
  for (let id = 0; id < segments.length; id++) {
    if (used[id]) continue;
    used[id] = 1;
    const [first, second] = segments[id].ends;
    const forward = [{ point: second, segment: segments[id] }];
    const backward = [];
    const endKey = extend(forward, second.key);
    const startKey = extend(backward, first.key);
    // backward 是從 first 往回接的，反過來才是由起點往後；反過來之後第 j 個的 segment 連接點 j 和點 j+1
    backward.reverse();
    const points = [...backward.map(item => item.point), first, ...forward.map(item => item.point)];
    const segmentList = [...backward.map(item => item.segment), ...forward.map(item => item.segment)];
    lines.push({ points, segments: segmentList, startKey, endKey });
  }

  const result = [];
  for (const line of lines) {
    const { points } = line;
    if (points.length < 2) continue;
    // 走的方向讓朝外的面在左邊
    let facing = 0;
    for (let i = 0; i + 1 < points.length; i++) {
      const tr = points[i + 1].r - points[i].r, th = points[i + 1].h - points[i].h;
      const { nr, nh } = line.segments[i];
      facing += -th * nr + tr * nh;
    }
    const ordered = facing >= 0 ? points : points.slice().reverse();
    const startOpen = openEdges.has(facing >= 0 ? line.startKey : line.endKey);
    const endOpen = openEdges.has(facing >= 0 ? line.endKey : line.startKey);
    const sampled = resampleLine(ordered, step);
    if (!sampled || (sampled.r.length - 1) * step < minLength) continue;
    const angle = elevation(sampled, Math.max(1, Math.round(smooth / step)));
    result.push({ r: sampled.r, h: sampled.h, angle, startOpen, endOpen, step });
  }
  return result;
};

/**
 * @param {{ r: number, h: number }[]} points
 * @param {number} step
 * @returns {{ r: Float64Array, h: Float64Array }|null}
 */
const resampleLine = (points, step) => {
  const arc = [0];
  for (let i = 1; i < points.length; i++) arc.push(arc[i - 1] + Math.hypot(points[i].r - points[i - 1].r, points[i].h - points[i - 1].h));
  const total = arc[arc.length - 1];
  if (total < step) return null;
  const count = Math.floor(total / step) + 1;
  const r = new Float64Array(count), h = new Float64Array(count);
  let j = 0;
  for (let i = 0; i < count; i++) {
    const s = i * step;
    while (j < points.length - 2 && arc[j + 1] < s) j++;
    const length = arc[j + 1] - arc[j];
    const f = length > 0 ? Math.min(1, Math.max(0, (s - arc[j]) / length)) : 0;
    r[i] = points[j].r + (points[j + 1].r - points[j].r) * f;
    h[i] = points[j].h + (points[j + 1].h - points[j].h) * f;
  }
  return { r, h };
};

/**
 * @param {{ r: Float64Array, h: Float64Array }} line
 * @param {number} half
 * @returns {Float64Array}
 */
const elevation = ({ r, h }, half) => {
  const angle = new Float64Array(r.length).fill(NaN);
  for (let i = half; i < r.length - half; i++) angle[i] = Math.atan2(h[i + half] - h[i - half], r[i + half] - r[i - half]) * 180 / Math.PI;
  return angle;
};

/**
 * 剖面上的點 → 局部座標
 * @param {number} theta
 * @param {number} r
 * @param {number} h
 * @returns {[number, number, number]}
 */
const profileToLocal = (theta, r, h) => [r * Math.cos(theta), r * Math.sin(theta), h];

export { SITE_OPTIONS, PROFILE_OPTIONS, makeImplantFrame, buildImplantSite, sliceProfile, profileToLocal };
