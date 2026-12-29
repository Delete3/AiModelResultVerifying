// airdental 的 client/default/airdesign/workflow/AbutmentDesign/abutmentMargin/marginShaping.js（997d8d2ab，2026-12-19），
// 算法原樣搬過來，只改了縮排（4 格 → 2 格）和這三行。
// 調好之後要送回 airdental：tools/sync_airdental_geometry.py 的 reindent 可以還原成 4 格。
import { sliceProfile, profileToLocal } from './implantSite';
import { fillCircular, lambdaForWavelength, robustSmoothCircular, smoothCircular } from './periodic';

/**
 * 由牙齦緣產生支台齒 margin：依牙位與頰舌側沿隧道壁沉到牙齦下，整圈是溫和的馬鞍面。
 *
 * 1. 牙齦緣依平面弧長等距重新取樣（不依角度，離軸近的一側才不會擠在一起）。
 * 2. 目標高度＝牙齦緣的低頻走向（只留到約第 harmonics 個諧波：鄰接面高、頰舌側低的馬鞍）− 分區深度
 *    （頰側→鄰接面→舌側以 cos² 漸變，沒有台階）。牙齦本身的小波浪不跟，所以實際深度會在分區深度上下一點。
 * 3. 限制：margin 一定在口掃表面上，所以不能高過那個方向隧道壁的頂（牙齦緣；裂縫處是裂縫底）；
 *    離植體平台至少 platformClearance、沿隧道壁往下不可接近沒掃到的洞的邊 holeClearance 以內。
 *    隧道淺到牙齦緣離平台不到 platformClearance 時，那段只能停在牙齦緣（品質報告的 belowPlatform）。
 * 4. 高度解一次週期的能量最小化：貼近目標高度＋壓高階差分（低通），同時滿足上下限；
 *    碰到限制的地方（裂縫、淺隧道、洞）平順地繞過去，不會有懸崖式急墜或控制點的扭結。
 * 5. 每一點取在那個方向的剖面（口掃表面）上、從牙齦緣沿隧道壁往下第一次到達該高度的位置，不浮空、也不在組織裡。
 * 6. 只照深度走，平面形狀會跟著牙齦的凹凸（例如鄰接面乳頭的緩坡）忽進忽出。所以交替做幾次：
 *    平面半徑平滑一次 → 每個方向沿隧道壁找「半徑接近平滑值、高度離深度目標不遠」的位置 → 高度再整圈平滑解一次。
 *    陡壁上半徑幾乎不隨高度變，維持原深度；緩坡（乳頭）上換一點深度讓平面圓順，會停在陡壁轉緩坡的轉折附近。
 */

const SHAPE_OPTIONS = {
  /** 整圈等弧長取樣點數 */
  samples: 180,
  /** 離植體平台最小高度（mm），優先於分區深度 */
  platformClearance: 1.0,
  /** 離沒掃到的洞的邊最小距離（mm） */
  holeClearance: 0.3,
  /** 高度的低通：波長＝周長／harmonics 的起伏剩一半 */
  harmonics: 3.5,
  /** 平面形狀的平滑：這個波長（mm）的起伏剩一半 */
  radiusWavelength: 4.0,
  /** 平面與高度的交替次數 */
  planIterations: 4,
  /** 沿隧道壁找位置時，半徑差 radiusTolerance 和高度差 heightTolerance 一樣重要（mm） */
  radiusTolerance: 0.05,
  heightTolerance: 0.3,
  /** 至少沉到分區深度的這個比例（牙齦緣的凹處不貼著齦頂；齦頂的圓角處半徑變化大，貼著走平面會折） */
  minDepthRatio: 0.5,
  heightOrder: 3,
  /** 牙齦緣到剖面的最遠吸附距離（mm），再遠當作那個方向沒有隧道壁；牙齦緣跨過的裂縫也要吸到裂縫底，margin 才會在表面上 */
  snapDistance: 1.0,
  /** 沿隧道壁往下走時，連續 floorRun（mm）比 floorAngle 平就是走到坑底或補起來的圓頂 */
  floorAngle: 25,
  floorRun: 0.5,
  /** 沿隧道壁最多走多遠（mm） */
  maxWalk: 5,
  /** 輸出點的間距（mm） */
  spacing: 0.1,
};

/**
 * 分區深度（mm）：頰側、舌側、鄰接面；θ 從頰側起算，cos² 漸變
 * @param {number} theta
 * @param {{ buccal: number, lingual: number, proximal: number }} depths
 * @returns {number}
 */
const zoneDepth = (theta, { buccal, lingual, proximal }) => {
  const c = Math.cos(theta);
  return proximal + ((c >= 0 ? buccal : lingual) - proximal) * c * c;
};

/**
 * 牙齦緣依平面弧長等距重新取樣
 * @param {import('./gingivalMargin').GingivalMargin} gum
 * @param {number} samples
 * @returns {{ theta: number[], r: number[], h: number[], selected: boolean[], spacing: number, length: number }}
 */
const resampleByArcLength = (gum, samples) => {
  const count = gum.theta.length;
  const x = gum.theta.map((t, i) => gum.r[i] * Math.cos(t)), y = gum.theta.map((t, i) => gum.r[i] * Math.sin(t));
  const arc = [0];
  for (let i = 1; i <= count; i++) arc.push(arc[i - 1] + Math.hypot(x[i % count] - x[i - 1], y[i % count] - y[i - 1]));
  const length = arc[count];
  const result = { theta: [], r: [], h: [], selected: [], spacing: length / samples, length };
  let i = 0;
  for (let j = 0; j < samples; j++) {
    const s = j * length / samples;
    while (i < count - 1 && arc[i + 1] < s) i++;
    const next = (i + 1) % count;
    const f = arc[i + 1] > arc[i] ? (s - arc[i]) / (arc[i + 1] - arc[i]) : 0;
    let dTheta = gum.theta[next] - gum.theta[i];
    dTheta = Math.atan2(Math.sin(dTheta), Math.cos(dTheta));
    result.theta.push(gum.theta[i] + dTheta * f);
    result.r.push(gum.r[i] + (gum.r[next] - gum.r[i]) * f);
    result.h.push(gum.h[i] + (gum.h[next] - gum.h[i]) * f);
    result.selected.push(gum.selected[f < 0.5 ? i : next]);
  }
  return result;
};

/**
 * 從牙齦緣沿隧道壁往下走
 * @param {import('./implantSite').ImplantSite} site
 * @param {number} theta
 * @param {number} gumR
 * @param {number} gumH
 * @param {typeof SHAPE_OPTIONS} options
 * @returns {{ heights: number[], radii: number[], limit: number, reason: string }|null}
 * heights／radii：往下走時每次到達新的最低點的位置（由高到低）；limit：最低只能到這個高度（-Infinity＝不限）
 */
const descendWall = (site, theta, gumR, gumH, options) => {
  const lines = sliceProfile(site, theta);
  let nearest = null;
  lines.forEach((line, lineIndex) => {
    for (let i = 0; i < line.r.length; i++) {
      const distance = Math.hypot(line.r[i] - gumR, line.h[i] - gumH);
      if (!nearest || distance < nearest.distance) nearest = { distance, lineIndex, index: i };
    }
  });
  if (!nearest || nearest.distance > options.snapDistance) return null;

  const line = lines[nearest.lineIndex];
  const floorHeight = options.platformClearance;
  const flatCount = Math.max(2, Math.round(options.floorRun / line.step));
  const heights = [], radii = [];
  let low = Infinity, flat = 0, reason = line.startOpen ? 'hole' : 'end';
  for (let i = nearest.index, walked = 0; i >= 0; i--, walked += line.step) {
    const r = line.r[i], h = line.h[i];
    const [x, y, z] = profileToLocal(theta, r, h);
    if (site.clearanceAt(x, y, z, options.holeClearance) < options.holeClearance) {
      reason = 'hole';
      break;
    }
    if (h < low) {
      low = h;
      heights.push(h);
      radii.push(r);
    }
    if (gumH - h > 0.2 && line.angle[i] < options.floorAngle) {
      if (++flat >= flatCount) {
        reason = 'floor';
        break;
      }
    } else flat = 0;
    if (h < floorHeight - 0.3 || walked > options.maxWalk) {
      reason = 'deep';
      break;
    }
  }
  // margin 要在口掃表面上：碰到洞、剖面斷掉、走到坑底（或補起來的圓頂）都只能到走過的最低點；已經走得夠深才不限
  const limit = reason == 'deep' ? -Infinity : (heights.length ? low : gumH);
  return { heights, radii, limit, reason };
};

/**
 * 從牙齦緣沿隧道壁往下第一次到達 height 的半徑（剖面上，所以在口掃表面上）
 * @param {{ heights: number[], radii: number[] }} wall
 * @param {number} height
 * @returns {number}
 */
const radiusAt = ({ heights, radii }, height) => {
  if (height >= heights[0]) return radii[0];
  for (let k = 1; k < heights.length; k++) {
    if (heights[k] > height) continue;
    const f = (heights[k - 1] - height) / (heights[k - 1] - heights[k]);
    return radii[k - 1] + (radii[k] - radii[k - 1]) * f;
  }
  return radii[radii.length - 1];
};

/**
 * 沿隧道壁找半徑接近 radius、高度接近 height 的位置（只在上下限之間）
 * @param {{ heights: number[], radii: number[] }} wall
 * @param {number} radius
 * @param {number} height
 * @param {number} lower
 * @param {number} upper
 * @param {typeof SHAPE_OPTIONS} options
 * @returns {number} 高度
 */
const closestOnWall = ({ heights, radii }, radius, height, lower, upper, { radiusTolerance, heightTolerance }) => {
  let best = height, bestCost = ((radiusAt({ heights, radii }, height) - radius) / radiusTolerance) ** 2;
  for (let k = 0; k < heights.length; k++) {
    if (heights[k] < lower || heights[k] > upper) continue;
    const cost = ((radii[k] - radius) / radiusTolerance) ** 2 + ((heights[k] - height) / heightTolerance) ** 2;
    if (cost < bestCost) {
      bestCost = cost;
      best = heights[k];
    }
  }
  return best;
};

/**
 * 角度範圍（度，相對頰側，-180～180）
 * @param {number[]} theta
 * @param {boolean[]} mask
 * @returns {{ ranges: [number, number][], degrees: number }}
 */
const maskRanges = (theta, mask) => {
  const count = theta.length;
  const toDegrees = t => {
    const d = Math.atan2(Math.sin(t), Math.cos(t)) * 180 / Math.PI;
    return Math.round(d);
  };
  const ranges = [];
  let degrees = 0;
  const start = mask.findIndex(value => !value);
  if (start < 0) return { ranges: [[-180, 180]], degrees: 360 };
  for (let k = 1, open = -1; k <= count; k++) {
    const i = (start + k) % count;
    if (mask[i] && open < 0) open = i;
    if ((!mask[i] || k == count) && open >= 0) {
      const last = mask[i] ? i : (i - 1 + count) % count;
      ranges.push([toDegrees(theta[open]), toDegrees(theta[last])]);
      open = -1;
    }
  }
  for (let i = 0; i < count; i++) {
    if (!mask[i]) continue;
    const next = theta[(i + 1) % count] - theta[i];
    degrees += Math.abs(Math.atan2(Math.sin(next), Math.cos(next))) * 180 / Math.PI;
  }
  return { ranges, degrees: Math.round(degrees) };
};

/**
 * @typedef {object} MarginQuality
 * @property {number} gingivalConfidence 偵測到牙齦緣凸折的方向比例
 * @property {{ ranges: [number, number][], degrees: number }} interpolated 沒有偵測到牙齦緣、以內插補上的範圍
 * @property {{ ranges: [number, number][], degrees: number }} platformLimited 隧道太淺、停在離平台下限的範圍
 * @property {{ ranges: [number, number][], degrees: number }} belowPlatform 牙齦緣本身離平台不到下限、只能停在牙齦緣的範圍
 * @property {{ ranges: [number, number][], degrees: number }} holeLimited 碰到沒掃到的洞、沉不到預設深度的範圍
 * @property {{ buccal: number, proximal: number, lingual: number }} depth 各區實際深度（中位數，mm）
 * @property {number} minPlatformHeight 離植體平台最低（mm）
 */

/**
 * @param {object} params
 * @param {import('./implantSite').ImplantSite} params.site
 * @param {import('./gingivalMargin').GingivalMargin} params.gum
 * @param {{ buccal: number, lingual: number, proximal: number }} params.depths
 * @param {Partial<typeof SHAPE_OPTIONS>} [params.options]
 * @returns {{ local: [number, number, number][], gumLocal: [number, number, number][], quality: MarginQuality }}
 */
const shapeMargin = ({ site, gum, depths, options = {} }) => {
  options = { ...SHAPE_OPTIONS, ...options };
  const ring = resampleByArcLength(gum, options.samples);
  const count = ring.theta.length;
  const floorHeight = options.platformClearance;

  const walls = ring.theta.map((theta, j) => descendWall(site, theta, ring.r[j], ring.h[j], options));
  const known = walls.map(wall => !!wall && wall.heights.length > 0);
  if (!known.some(Boolean)) throw new Error('no tunnel wall below the gingival margin');
  const heightLambda = lambdaForWavelength(count / options.harmonics, options.heightOrder);
  const gumTrend = smoothCircular(ring.h, { lambda: heightLambda, order: options.heightOrder });
  // 沒有剖面可吸附的方向（口掃破洞、牙齦緣內插）用前後方向的隧道壁頂內插，最後由畫線的地方投影到口掃
  const top = fillCircular(walls.map((wall, j) => (known[j] ? wall.heights[0] : ring.h[j])), known);
  const target = [], lower = [], upper = [];
  for (let j = 0; j < count; j++) {
    const wall = walls[j];
    const depth = zoneDepth(ring.theta[j], depths);
    const low = Math.min(top[j], Math.max(floorHeight, known[j] ? wall.limit : -Infinity));
    lower.push(low);
    upper.push(Math.max(low, top[j] - options.minDepthRatio * depth));
    target.push(Math.min(upper[j], Math.max(low, gumTrend[j] - depth)));
  }
  const solveHeights = values => smoothCircular(values, { lambda: heightLambda, order: options.heightOrder, lower, upper });
  const surfaceRadius = heights => fillCircular(heights.map((height, j) => (known[j] ? radiusAt(walls[j], height) : 0)), known);
  const depthHeights = solveHeights(target);

  // 平面與高度交替：每個方向沿隧道壁（口掃表面）找半徑接近平滑值、高度離深度解不遠的位置
  const radiusLambda = lambdaForWavelength(options.radiusWavelength / ring.spacing, 2);
  let h = depthHeights;
  for (let iteration = 0; iteration < options.planIterations; iteration++) {
    const smoothR = robustSmoothCircular(surfaceRadius(h), { weights: known.map(Number), lambda: radiusLambda }).values;
    h = solveHeights(depthHeights.map((anchor, j) => (known[j] ? closestOnWall(walls[j], smoothR[j], anchor, lower[j], upper[j], options) : anchor)));
  }
  const r = surfaceRadius(h);
  const local = ring.theta.map((theta, j) => profileToLocal(theta, r[j], h[j]));
  const gumLocal = ring.theta.map((theta, j) => profileToLocal(theta, ring.r[j], ring.h[j]));

  const zone = (from, to) => {
    const values = [];
    ring.theta.forEach((theta, j) => {
      const degrees = Math.abs(Math.atan2(Math.sin(theta), Math.cos(theta))) * 180 / Math.PI;
      if (degrees >= from && degrees <= to) values.push(ring.h[j] - h[j]);
    });
    values.sort((a, b) => a - b);
    return values.length ? Math.round(values[values.length >> 1] * 100) / 100 : NaN;
  };
  const wanted = ring.theta.map((theta, j) => gumTrend[j] - zoneDepth(theta, depths));
  const quality = {
    gingivalConfidence: gum.confidence,
    interpolated: maskRanges(ring.theta, ring.selected.map(value => !value)),
    platformLimited: maskRanges(ring.theta, wanted.map((value, j) => value < floorHeight - 0.02 && h[j] <= floorHeight + 0.02)),
    belowPlatform: maskRanges(ring.theta, h.map(value => value < floorHeight - 0.02)),
    holeLimited: maskRanges(ring.theta, wanted.map((value, j) => !!walls[j] && walls[j].limit > value + 0.05 && walls[j].limit > floorHeight && h[j] <= walls[j].limit + 0.02)),
    depth: { buccal: zone(0, 30), proximal: zone(60, 120), lingual: zone(150, 180) },
    minPlatformHeight: Math.round(Math.min(...h) * 100) / 100,
  };
  return { local, gumLocal, quality };
};

export { SHAPE_OPTIONS, zoneDepth, resampleByArcLength, descendWall, radiusAt, shapeMargin };
