// airdental 的 client/default/airdesign/workflow/AbutmentDesign/abutmentMargin/marginShaping.js（997d8d2ab，2026-12-19），
// 縮排 4 格 → 2 格；eztest 2026-12-29 依 QC 改過：不平順的地方把凸起處沿隧道壁往下移，低處留在邊緣上。
// 送回 airdental 時 tools/sync_airdental_geometry.py 的 reindent 可以還原成 4 格。
import { sliceProfile, profileToLocal } from './implantSite';
import { fillCircular, lambdaForWavelength, robustSmoothCircular, smoothCircular } from './periodic';

/**
 * 由牙齦緣（洞口凸起來的邊緣）產生支台齒 margin：平順的地方就在邊緣上，邊緣凸起來的地方沿隧道壁往下移。
 * 要再往牙齦下沉，由支台齒的四個齦下深度參數（頰、舌、近中、遠中）決定，這裡不預設深度。
 *
 * 1. 牙齦緣依平面弧長等距重新取樣（不依角度，離軸近的一側才不會擠在一起）。
 * 2. 高度＝不高過邊緣的最平順的線：貼近邊緣＋壓曲率，上限是每個方向的邊緣（裂縫處是裂縫底）。
 *    只留約 harmonics 個起伏（鄰接面高、頰舌側低的馬鞍），更窄的凸起會被拉低，低處留在邊緣上。
 * 3. 下限：離植體平台至少 platformClearance、沿隧道壁往下不可接近沒掃到的洞的邊 holeClearance 以內。
 *    隧道淺到邊緣離平台不到 platformClearance 時，那段停在邊緣、最多為了平順往下 shallowSlack（品質報告的 belowPlatform）。
 * 4. 每一點取在那個方向的剖面（口掃表面）上、從邊緣往洞裡走的隧道壁，不浮空、也不在組織裡。
 * 5. 只照高度走，平面形狀會跟著牙齦的凹凸忽進忽出（邊緣頂上是平的，差一點高度半徑就差很多）。所以交替做幾次：
 *    平面半徑平滑一次 → 每個方向取隧道壁上離「平滑半徑、平順高度」最近的一點。
 */

const SHAPE_OPTIONS = {
  /** 整圈等弧長取樣點數 */
  samples: 180,
  /** 離植體平台最小高度（mm），優先於平順 */
  platformClearance: 1.0,
  /** 離沒掃到的洞的邊最小距離（mm） */
  holeClearance: 0.3,
  /** 從邊緣往下不到這麼多（mm）就碰到洞的，改從洞的下方接著走 */
  holeDrop: 0.3,
  /** 邊緣本身離平台不到 platformClearance 的地方，還可以為了平順往下移這麼多（mm） */
  shallowSlack: 0.2,
  /** 高度的平順：波長＝周長／harmonics 的起伏剩一半。小＝更平、凸起處壓得更低 */
  harmonics: 3,
  /** 平面形狀的平滑：這個波長（mm）的起伏剩一半 */
  radiusWavelength: 4.0,
  /** 平面與高度的交替次數 */
  planIterations: 4,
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
 * @returns {{ heights: number[], radii: number[], limit: number, reason: string, stopped: number }|null}
 * heights／radii：往下走時每次到達新的最低點的位置（由高到低）；limit：最低只能到這個高度（-Infinity＝不限）；stopped：停在剖面的第幾點
 */
const descendWall = (site, theta, gumR, gumH, options) => {
  const lines = sliceProfile(site, theta);
  const nearHole = (r, h) => site.clearanceAt(...profileToLocal(theta, r, h), options.holeClearance) < options.holeClearance;
  const nearestPoint = usable => {
    let found = null;
    lines.forEach((line, lineIndex) => {
      for (let i = 0; i < line.r.length; i++) {
        const distance = Math.hypot(line.r[i] - gumR, line.h[i] - gumH);
        if (distance <= options.snapDistance && (!found || distance < found.distance) && usable(line.r[i], line.h[i], lineIndex, i)) found = { distance, lineIndex, index: i };
      }
    });
    return found;
  };
  const walk = ({ lineIndex, index }) => {
    const line = lines[lineIndex];
    const flatCount = Math.max(2, Math.round(options.floorRun / line.step));
    const heights = [], radii = [];
    let low = Infinity, flat = 0, reason = line.startOpen ? 'hole' : 'end', i = index;
    for (let walked = 0; i >= 0; i--, walked += line.step) {
      const r = line.r[i], h = line.h[i];
      if (nearHole(r, h)) {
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
      if (h < options.platformClearance - 0.3 || walked > options.maxWalk) {
        reason = 'deep';
        break;
      }
    }
    // margin 要在口掃表面上：碰到洞、剖面斷掉、走到坑底（或補起來的圓頂）都只能到走過的最低點；已經走得夠深才不限
    return { heights, radii, limit: reason == 'deep' ? -Infinity : (heights.length ? low : gumH), reason, stopped: i };
  };

  const rim = nearestPoint(() => true);
  if (!rim) return null;
  const wall = walk(rim);
  // 邊緣就在沒掃到的洞旁邊，往下走不到 holeDrop：從洞的下方、裡面那一側的隧道壁接著走，不然這一個方向會把整圈卡在洞的上面
  if (wall.reason == 'hole' && !(wall.heights.length && wall.heights[0] - wall.limit >= options.holeDrop)) {
    const low = wall.heights.length ? wall.limit : gumH;
    const below = nearestPoint((r, h, lineIndex, i) => r <= gumR && h <= low && (lineIndex != rim.lineIndex || i < wall.stopped) && !nearHole(r, h));
    if (below) return walk(below);
  }
  return wall;
};

/**
 * 隧道壁上離（radius, height）最近的一點，高度夾在 lower～upper。
 * 陡的壁上由高度決定、邊緣頂上的平處由半徑決定，兩種地方都不會因為差一點就跳開。
 * @param {{ heights: number[], radii: number[] }} wall
 * @param {number} radius
 * @param {number} height
 * @param {number} lower
 * @param {number} upper
 * @returns {{ r: number, h: number }}
 */
const nearestOnWall = ({ heights, radii }, radius, height, lower, upper) => {
  const last = heights.length - 1;
  let best = { r: radii[last], h: Math.max(lower, heights[last]) }, bestDistance = Infinity;
  for (let k = 0; k <= last; k++) {
    // 第 k 段：heights[k]（高）→ heights[k + 1]（低），只留 lower～upper 之間的部分；最後一點自成一段
    const next = Math.min(k + 1, last);
    const fall = heights[k] - heights[next], reach = radii[next] - radii[k];
    if (heights[next] > upper || heights[k] < lower) continue;
    const from = fall > 0 ? Math.max(0, (heights[k] - upper) / fall) : 0, to = fall > 0 ? Math.min(1, (heights[k] - lower) / fall) : 0;
    const length2 = fall * fall + reach * reach;
    const t = length2 > 0 ? ((radius - radii[k]) * reach + (heights[k] - height) * fall) / length2 : 0;
    const f = Math.min(to, Math.max(from, t));
    const r = radii[k] + reach * f, h = heights[k] - fall * f;
    const distance = (r - radius) ** 2 + (h - height) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = { r, h };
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
 * @property {{ ranges: [number, number][], degrees: number }} holeLimited 碰到沒掃到的洞、壓不到平順高度的範圍
 * @property {{ buccal: number, proximal: number, lingual: number }} lowered 各區從邊緣往下移最多多少（mm）
 * @property {{ ranges: [number, number][], degrees: number }} loweredRange 往下移超過 0.1 mm 的範圍
 * @property {number} minPlatformHeight 離植體平台最低（mm）
 */

/**
 * @param {object} params
 * @param {import('./implantSite').ImplantSite} params.site
 * @param {import('./gingivalMargin').GingivalMargin} params.gum
 * @param {Partial<typeof SHAPE_OPTIONS>} [params.options]
 * @returns {{ local: [number, number, number][], gumLocal: [number, number, number][], quality: MarginQuality }}
 */
const shapeMargin = ({ site, gum, options = {} }) => {
  options = { ...SHAPE_OPTIONS, ...options };
  const ring = resampleByArcLength(gum, options.samples);
  const count = ring.theta.length;
  const floorHeight = options.platformClearance;

  const walls = ring.theta.map((theta, j) => descendWall(site, theta, ring.r[j], ring.h[j], options));
  const known = walls.map(wall => !!wall && wall.heights.length > 0);
  if (!known.some(Boolean)) throw new Error('no tunnel wall below the gingival margin');
  // 沒有剖面可吸附的方向（口掃破洞、牙齦緣內插）用前後方向的邊緣內插，最後由畫線的地方投影到口掃
  const top = fillCircular(walls.map((wall, j) => (known[j] ? wall.heights[0] : ring.h[j])), known);
  const lower = top.map((height, j) => Math.min(height, Math.max(Math.min(floorHeight, height - options.shallowSlack), known[j] ? walls[j].limit : -Infinity)));
  const heightLambda = lambdaForWavelength(count / options.harmonics, 2);
  const levelHeights = smoothCircular(top, { lambda: heightLambda, lower, upper: top });

  // 平面與高度交替：半徑整圈平順一次、高度回到平順高度，再放回隧道壁（口掃表面）上最近的位置
  const radiusLambda = lambdaForWavelength(options.radiusWavelength / ring.spacing, 2);
  const place = (radii, heights) => {
    const placed = heights.map((height, j) => (known[j] ? nearestOnWall(walls[j], radii[j], height, lower[j], top[j]) : null));
    return {
      r: fillCircular(placed.map(point => (point ? point.r : 0)), known),
      h: placed.map((point, j) => (point ? point.h : heights[j])),
    };
  };
  let { r, h } = place(ring.r, levelHeights);
  for (let iteration = 0; iteration < options.planIterations; iteration++) {
    const smoothR = robustSmoothCircular(r, { weights: known.map(Number), lambda: radiusLambda }).values;
    ({ r, h } = place(smoothR, levelHeights));
  }
  const local = ring.theta.map((theta, j) => profileToLocal(theta, r[j], h[j]));
  const gumLocal = ring.theta.map((theta, j) => profileToLocal(theta, ring.r[j], ring.h[j]));

  // 往下移了多少（mm）：整圈和各區的最大值
  const drop = top.map((height, j) => height - h[j]);
  const most = (from, to) => {
    const values = drop.filter((_, j) => {
      const degrees = Math.abs(Math.atan2(Math.sin(ring.theta[j]), Math.cos(ring.theta[j]))) * 180 / Math.PI;
      return degrees >= from && degrees <= to;
    });
    return Math.round(Math.max(0, ...values) * 100) / 100;
  };
  // 沒有下限時的平順高度：比它高的就是被平台或洞擋住
  const wanted = lower.some((height, j) => h[j] <= height + 0.02 && height < top[j]) ? smoothCircular(top, { lambda: heightLambda, upper: top }) : h;
  const quality = {
    gingivalConfidence: gum.confidence,
    interpolated: maskRanges(ring.theta, ring.selected.map(value => !value)),
    platformLimited: maskRanges(ring.theta, wanted.map((value, j) => value < floorHeight - 0.02 && h[j] <= floorHeight + 0.02)),
    belowPlatform: maskRanges(ring.theta, h.map(value => value < floorHeight - 0.02)),
    holeLimited: maskRanges(ring.theta, wanted.map((value, j) => !!walls[j] && walls[j].limit > value + 0.05 && walls[j].limit > floorHeight && h[j] <= walls[j].limit + 0.02)),
    lowered: { buccal: most(0, 45), proximal: most(45, 135), lingual: most(135, 180) },
    loweredRange: maskRanges(ring.theta, drop.map(value => value > 0.1)),
    minPlatformHeight: Math.round(Math.min(...h) * 100) / 100,
  };
  return { local, gumLocal, quality };
};

export { SHAPE_OPTIONS, resampleByArcLength, descendWall, nearestOnWall, shapeMargin };
