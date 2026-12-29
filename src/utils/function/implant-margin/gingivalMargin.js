// airdental 的 client/default/airdesign/workflow/AbutmentDesign/abutmentMargin/gingivalMargin.js（997d8d2ab，2026-12-19），
// 縮排 4 格 → 2 格；eztest 2026-12-29 依 QC 改過：邊緣取在凸起來的頂上、鄰接面取乳頭斜坡內側的那一個。
// 送回 airdental 時 tools/sync_airdental_geometry.py 的 reindent 可以還原成 4 格。
import { sliceProfile } from './implantSite';
import { fillCircular, lambdaForWavelength, robustSmoothCircular } from './periodic';

/**
 * 牙齦緣（游離齦緣）偵測。
 *
 * 取下癒合帽後的口掃，植體上方是一個軟組織隧道：陡的隧道壁 → 頂端由陡轉緩的凸折 → 外側牙齦
 * （頰舌側往外下坡、鄰接面往上爬成乳頭）。牙齦緣是隧道壁頂端的凸折，也就是從咬合面看「洞口」的邊；
 * 不是稜線頂、也不是外側平台。
 *
 * 1. 每 2° 一個通過植體軸的剖面，沿剖面找由陡（≥ 60°）轉緩（≥ 15°）的凸折，每個方向保留多個候選；
 *    凸折之後又陡升的是隧道壁中段的台階、凸折下方沒有坑壁的是外側牙齦的起伏，加代價。
 * 2. 整圈一起選一條連續的線（環狀動態規劃）：相鄰方向位置差的平方、跳過方向的代價、離整圈中位數太遠的代價；
 *    同一層的候選會被一起選到，不會在隧道壁頂與外側稜線之間來回跳。
 * 3. 半徑與高度各做輕度的週期平滑（抹掉口掃表面的雜訊），明顯的離群排除；真實的起伏與裂縫留著，由下沉時處理。
 */

const RIM_OPTIONS = {
  /** 仰角再做高斯平滑的範圍（mm），口掃表面的三角面約 0.1～0.2 mm */
  angleSmooth: 0.1,
  /** 仰角每 mm 至少往下轉這麼多（度）才算凸的區段 */
  minCurvature: 25,
  /** 凸的區段之間隔不到這麼遠（mm）合成一段 */
  mergeGap: 0.15,
  /** 凸的區段前、後各多長（mm）算隧道壁與外側的平均仰角 */
  window: 0.3,
  /** 凸折前的平均仰角至少這麼陡才可能是隧道壁；比 steepWall 緩的（隧道口外擴的漏斗）加代價 */
  wallAngle: 30,
  steepWall: 60,
  /** 前後平均仰角至少差這麼多才算凸折 */
  minBend: 15,
  /** 邊緣取在凸起來的頂上：從轉折中間往外走，坡度緩到 crestAngle（度）為止，最多走 crestReach（mm） */
  crestAngle: 12,
  crestReach: 0.4,
  /** 離軸至少這麼遠（植體平台直徑至少 3 mm；更近的是掃到的植體本身或補起來的圓頂）、最多這麼遠 */
  minRadius: 1.5,
  maxRadius: 6.0,
  /** 不低於植體平台這麼多（mm）：更低的是植體連接處或口掃底下的面 */
  minHeight: -0.2,
  /** 凸折下方的坑壁（仰角 ≥ steepAngle）至少爬升這麼高，爬升不到 fullRise 的加代價 */
  steepAngle: 30,
  minRise: 0.15,
  fullRise: 0.5,
  /** 凸折之後往外看多遠（mm），遇到連續 flatRun 的平緩（< flatAngle）就停 */
  lookAhead: 2.5,
  flatAngle: 30,
  flatRun: 0.3,
  /** 凸折之後又以 ≥ resumeAngle 爬升 resumeLimit：隧道壁中段的台階 */
  resumeAngle: 65,
  resumeLimit: 0.4,
  /** 凸折之後又以 ≥ climbAngle 爬升 climbLimit：之間沒有緩到 shelfAngle 以下是隧道壁中段（深隧道的漏斗），
   * 有緩下來再爬升的多半是鄰接面的乳頭斜坡（牙齦緣在乳頭內側，要保留） */
  climbAngle: 40,
  climbLimit: 0.8,
  shelfAngle: 45,
  shelfLength: 0.5,
  /** 隧道壁沒掃到（剖面從洞的邊開始）時，洞邊往外這麼遠（mm）內的最高點當候選 */
  holeEdgeLength: 0.8,
  /** 代價 */
  fullBend: 60,
  wallCost: 0.3,
  riseCost: 2,
  midWallCost: 1.5,
  papillaCost: 0.3,
  orderCost: 0.2,
  holeEdgeCost: 1.0,
};

const RING_OPTIONS = {
  /** 相鄰方向（一格）之間允許的位置差（mm），超過的平方懲罰 */
  sigma: 0.25,
  /** 跳過一個方向（那裡之後內插）的代價、最多連續跳過幾個方向 */
  skipCost: 2,
  maxSkip: 60,
  /** 離整圈的大致走向（各方向最好的候選做強平滑）這麼遠以內不加代價（mm）；再遠的多半是鄰牙、外側牙齦或口掃邊緣 */
  ringRadius: 0.4,
  ringHeight: 1.2,
  /** 大致走向的平滑：約保留到第 trendHarmonics 個諧波 */
  trendHarmonics: 2,
  radiusScale: 0.25,
  heightScale: 0.4,
  /** 每個方向最多保留幾個候選；試幾個起點方向（彼此至少差幾格） */
  maxCandidates: 6,
  anchors: 3,
  anchorSpacing: 30,
};

const GINGIVAL_OPTIONS = {
  directions: 180,
  /** 牙齦緣半徑與高度的輕度平滑：這個波長（mm）的起伏剩一半；只抹掉口掃表面的雜訊，真的起伏與裂縫留著（下沉時再處理） */
  smoothWavelength: 1.6,
  /** 殘差小於這個（mm）一律不當離群 */
  robustScale: 0.5,
  /** 候選之後每再往上爬 1 mm 加的代價，最多算到 remainingLimit；像乳頭斜坡的在鄰接面附近依 facingGain × cos² 漸減到 0
   * （離鄰接面正中約 20° 以外都是全額：那裡的台階是隧道壁中段，不是牙齦緣） */
  remainingCost: 1.0,
  facingGain: 8,
  remainingLimit: 1.5,
  /** 至少這個比例的方向有候選、整圈選到這個比例以上才算偵測成功 */
  minFound: 0.2,
  minSelected: 0.3,
};

/**
 * @typedef {object} RimCandidate
 * @property {number} r
 * @property {number} h
 * @property {number} cost 候選本身的代價（越小越像牙齦緣）
 * @property {number} line 剖面折線的編號
 * @property {number} index 折線上的取樣點
 * @property {number} [unary] 加上整圈中位數代價後
 */

/**
 * 從凸折的中間往外走到凸起來的頂：坡度緩到 crestAngle 的第一點；一路都沒緩下來的（鄰接面的乳頭斜坡）留在走過最緩的一點
 * @param {Float64Array} smooth 平滑後的仰角
 * @param {number} from
 * @param {number} reach 最多走幾個取樣點
 * @param {number} crestAngle
 * @returns {number}
 */
const crestFrom = (smooth, from, reach, crestAngle) => {
  let best = from;
  for (let j = from; j < smooth.length && j - from <= reach && !Number.isNaN(smooth[j]); j++) {
    if (smooth[j] <= crestAngle) return j;
    if (smooth[j] < smooth[best]) best = j;
  }
  return best;
};

/**
 * 一條剖面折線上的牙齦緣候選。
 * 每個凸的區段（仰角往下轉）算前段（隧道壁）與後段（外側）的平均仰角，候選點取在區段內仰角轉到兩者中間的地方：
 * 圓弧狀的洞口取弧的中間，不會跑到弧的起點或稜線頂。
 * remaining：候選之後還往上爬多少（mm），頰舌側爬得越多越像隧道壁中段（detectGingivalMargin 依方向加代價）
 * @param {import('./implantSite').ProfileLine} line
 * @param {number} lineIndex
 * @param {typeof RIM_OPTIONS} options
 * @returns {RimCandidate[]}
 */
const findRimCandidates = (line, lineIndex, options) => {
  const { r, h, angle, step } = line;
  const count = r.length;

  // 仰角高斯平滑
  const sigma = Math.max(1e-6, options.angleSmooth / step);
  const reach = Math.ceil(sigma * 2.5);
  const smooth = new Float64Array(count).fill(NaN);
  for (let i = 0; i < count; i++) {
    let sum = 0, weight = 0;
    for (let j = Math.max(0, i - reach); j <= Math.min(count - 1, i + reach); j++) {
      if (Number.isNaN(angle[j])) continue;
      const w = Math.exp(-0.5 * ((j - i) / sigma) ** 2);
      sum += angle[j] * w;
      weight += w;
    }
    if (weight > 0) smooth[i] = sum / weight;
  }
  const mean = (from, to) => {
    let sum = 0, n = 0;
    for (let i = Math.max(0, from); i <= Math.min(count - 1, to); i++) if (!Number.isNaN(smooth[i])) { sum += smooth[i]; n++; }
    return n ? sum / n : NaN;
  };

  // 凸的區段
  const regions = [];
  const gapCount = Math.round(options.mergeGap / step);
  for (let i = 1; i < count - 1; i++) {
    const curvature = (smooth[i + 1] - smooth[i - 1]) / (2 * step);
    if (!(curvature <= -options.minCurvature)) continue;
    const last = regions[regions.length - 1];
    if (last && i - last.end <= gapCount + 1) last.end = i;
    else regions.push({ start: i, end: i });
  }

  const window = Math.max(2, Math.round(options.window / step));
  const flatCount = Math.max(2, Math.round(options.flatRun / step));
  const lookCount = Math.round(options.lookAhead / step);
  const shelfCount = Math.round(options.shelfLength / step);
  const found = [];
  for (const { start, end } of regions) {
    const wall = mean(start - window, start), outer = mean(end, end + window);
    if (!(wall >= options.wallAngle) || !(wall - outer >= options.minBend)) continue;
    // 洞口的轉折是從隧道壁轉到牙齦頂（水平）；過了頂往外下坡是外側牙齦，不算在轉折裡
    const middle = (wall + Math.max(outer, 0)) / 2;
    let i = start;
    while (i < end && !(smooth[i] <= middle)) i++;
    if (r[i] < options.minRadius || r[i] > options.maxRadius || h[i] < options.minHeight) continue;

    // 凸折下方的坑壁爬升了多少：從凸的區段起點往回走（容許兩個取樣點的不陡）
    let low = h[start];
    for (let j = start - 1, gap = 0; j >= 0; j--) {
      if (Number.isNaN(smooth[j]) || smooth[j] >= options.steepAngle) gap = 0;
      else if (++gap > 2) break;
      low = Math.min(low, h[j]);
    }
    const rise = h[i] - low;
    if (rise < options.minRise) continue;
    const crest = crestFrom(smooth, i, Math.round(options.crestReach / step), options.crestAngle);

    // 凸折之後：又陡升、或一路以坑壁的斜度往上（隧道壁中段），還是先緩下來再爬（乳頭斜坡）
    let resume = 0, climb = 0, shelf = Infinity, run = 0, top = h[i];
    for (let j = end + 1; j < count && j - i <= lookCount; j++) {
      if (!Number.isNaN(smooth[j]) && j - end <= shelfCount) shelf = Math.min(shelf, smooth[j]);
      if (smooth[j] < options.flatAngle) {
        if (++run >= flatCount) break;
      } else run = 0;
      const up = Math.max(0, h[j] - h[j - 1]);
      if (smooth[j] >= options.resumeAngle) resume += up;
      if (smooth[j] >= options.climbAngle) climb += up;
      top = Math.max(top, h[j]);
    }
    const midWall = resume >= options.resumeLimit || (climb >= options.climbLimit && shelf >= options.shelfAngle);
    const papilla = !midWall && shelf < options.shelfAngle;
    const cost = (1 - Math.min(wall - outer, options.fullBend) / options.fullBend) +
      options.wallCost * Math.max(0, options.steepWall - wall) / (options.steepWall - options.wallAngle) +
      options.riseCost * Math.max(0, options.fullRise - rise) +
      (midWall ? options.midWallCost : papilla && climb >= options.climbLimit ? options.papillaCost : 0);
    found.push({ r: r[crest], h: h[crest], cost, remaining: Math.max(0, top - h[crest]), papilla, line: lineIndex, index: crest });
  }
  // 同一條剖面上越外面（越後面）的凸折越不像牙齦緣
  found.forEach((candidate, order) => { candidate.cost += options.orderCost * order; });

  // 隧道壁沒掃到：剖面從洞的邊開始、往外不久就下坡，牙齦緣在洞邊的頂上
  if (line.startOpen && r[0] >= options.minRadius && r[0] <= options.maxRadius) {
    const reachCount = Math.min(count - 1, Math.round(options.holeEdgeLength / step));
    let top = 0;
    for (let j = 1; j <= reachCount; j++) if (h[j] > h[top]) top = j;
    const after = Math.min(count - 1, top + window * 2);
    if (top < reachCount && h[top] >= options.minHeight && (after == count - 1 || h[after] < h[top] - 0.05)) {
      found.push({ r: r[top], h: h[top], cost: options.holeEdgeCost, remaining: 0, papilla: false, line: lineIndex, index: top, holeEdge: true });
    }
  }
  return found;
};

/**
 * 整圈選一條連續的牙齦緣（環狀動態規劃）
 * @param {RimCandidate[][]} candidates 每個方向的候選
 * @param {typeof RING_OPTIONS} options
 * @returns {{ selected: (RimCandidate|null)[], cost: number }|null}
 */
const chooseRing = (candidates, options) => {
  const count = candidates.length;
  const { sigma, skipCost, maxSkip, ringRadius, ringHeight, radiusScale, heightScale, maxCandidates, anchors, anchorSpacing } = options;

  const prepare = (ringR, ringH) => candidates.map((list, i) => list.map(candidate => {
    const dr = ringR ? Math.max(0, Math.abs(candidate.r - ringR[i]) - ringRadius) / radiusScale : 0;
    const dh = ringH ? Math.max(0, Math.abs(candidate.h - ringH[i]) - ringHeight) / heightScale : 0;
    return { ...candidate, unary: candidate.cost + dr * dr + dh * dh };
  }).sort((x, y) => x.unary - y.unary).slice(0, maxCandidates));
  const transition = (a, b, gap) => ((a.r - b.r) ** 2 + (a.h - b.h) ** 2) / (sigma * sigma * gap) + skipCost * (gap - 1);
  const runFrom = (lists, anchor, start) => {
    const layers = [];
    for (let p = 0; p <= count; p++) layers.push(p == 0 || p == count ? [start] : lists[(anchor + p) % count]);
    const cost = layers.map(layer => new Float64Array(layer.length).fill(Infinity));
    const backLayer = layers.map(layer => new Int32Array(layer.length).fill(-1));
    const backItem = layers.map(layer => new Int32Array(layer.length).fill(-1));
    cost[0][0] = start.unary;
    for (let p = 1; p <= count; p++) {
      layers[p].forEach((candidate, b) => {
        let best = Infinity, bestLayer = -1, bestItem = -1;
        for (let q = p - 1; q >= Math.max(0, p - maxSkip - 1); q--) {
          if (skipCost * (p - q - 1) >= best) break;
          layers[q].forEach((previous, c) => {
            if (cost[q][c] == Infinity) return;
            const total = cost[q][c] + transition(previous, candidate, p - q);
            if (total < best) { best = total; bestLayer = q; bestItem = c; }
          });
        }
        if (bestLayer < 0) return;
        cost[p][b] = best + (p == count ? 0 : candidate.unary);
        backLayer[p][b] = bestLayer;
        backItem[p][b] = bestItem;
      });
    }
    const total = cost[count][0];
    if (total == Infinity) return null;
    const selected = new Array(count).fill(null);
    for (let p = count, item = 0; p > 0;) {
      const q = backLayer[p][item], c = backItem[p][item];
      if (q > 0) selected[(anchor + q) % count] = layers[q][c];
      p = q;
      item = c;
    }
    selected[anchor] = start;
    return { selected, cost: total };
  };

  const solve = lists => {
    // 起點：代價最小的幾個方向，彼此隔開
    const order = lists.map((list, i) => ({ i, cost: list.length ? list[0].unary : Infinity }))
      .filter(item => item.cost < Infinity).sort((x, y) => x.cost - y.cost);
    const starts = [];
    for (const item of order) {
      if (starts.length >= anchors) break;
      if (starts.every(s => Math.min(Math.abs(s - item.i), count - Math.abs(s - item.i)) >= anchorSpacing)) starts.push(item.i);
    }
    let best = null;
    for (const anchor of starts) {
      for (const start of lists[anchor]) {
        const result = runFrom(lists, anchor, start);
        if (result && (!best || result.cost < best.cost)) best = result;
      }
    }
    return best;
  };

  // 第一次只看連續性；再以第一次選到的線做強平滑當整圈的大致走向（鄰接面高、頰舌側低的起伏會保留），
  // 離走向太遠的候選（鄰牙、外側牙齦、口掃邊緣）加代價再選一次
  const first = solve(prepare(null, null));
  if (!first) return null;
  const known = first.selected.map(Boolean);
  const trendLambda = lambdaForWavelength(count / options.trendHarmonics, 2);
  const trend = key => robustSmoothCircular(fillCircular(first.selected.map(c => (c ? c[key] : 0)), known), { weights: known.map(Number), lambda: trendLambda, minScale: 0.3 }).values;
  return solve(prepare(trend('r'), trend('h'))) || first;
};

/**
 * @typedef {object} GingivalMargin
 * @property {number[]} theta 方向（弧度，從頰側起算，等角度）
 * @property {number[]} r 平滑後的牙齦緣離軸距離
 * @property {number[]} h 平滑後的牙齦緣高度（沿植體軸、相對植體平台）
 * @property {boolean[]} selected 該方向有偵測到凸折（否則是內插）
 * @property {number} confidence 偵測到的方向比例
 */

/**
 * @param {import('./implantSite').ImplantSite} site
 * @param {object} [options]
 * @param {Partial<typeof GINGIVAL_OPTIONS>} [options.gingival]
 * @param {Partial<typeof RIM_OPTIONS>} [options.rim]
 * @param {Partial<typeof RING_OPTIONS>} [options.ring]
 * @returns {{ margin?: GingivalMargin, error?: string, confidence?: number }}
 */
const detectGingivalMargin = (site, options = {}) => {
  const gingival = { ...GINGIVAL_OPTIONS, ...options.gingival };
  const rim = { ...RIM_OPTIONS, ...options.rim };
  const ring = { ...RING_OPTIONS, ...options.ring };
  const count = gingival.directions;
  const theta = Array.from({ length: count }, (_, i) => i * 2 * Math.PI / count);

  // 候選之後還往上爬是隧道還沒到頂（台階、外擴的漏斗），加代價；
  // 只有鄰接面像乳頭斜坡的爬升例外（牙齦緣在乳頭內側），依 cos² 從頰舌側的全額漸減到鄰接面的 0
  const candidates = theta.map(angle => {
    const facing = Math.min(1, gingival.facingGain * Math.cos(angle) ** 2);
    return sliceProfile(site, angle).flatMap((line, index) => findRimCandidates(line, index, rim)).map(candidate => ({
      ...candidate,
      cost: candidate.cost + gingival.remainingCost * (candidate.papilla ? facing : 1) * Math.min(candidate.remaining, gingival.remainingLimit),
    }));
  });
  const found = candidates.filter(list => list.length).length / count;
  if (found < gingival.minFound) return { error: 'tunnel wall not found around the implant', confidence: found };

  const chosen = chooseRing(candidates, ring);
  const selected = chosen ? chosen.selected.map(candidate => !!candidate) : [];
  const confidence = selected.filter(Boolean).length / count;
  if (!chosen || confidence < gingival.minSelected) return { error: 'gingival margin is not continuous enough', confidence };

  const weights = selected.map(value => (value ? 1 : 0));
  const rawR = fillCircular(chosen.selected.map(c => (c ? c.r : 0)), selected);
  const rawH = fillCircular(chosen.selected.map(c => (c ? c.h : 0)), selected);
  const meanR = rawR.reduce((sum, value) => sum + value, 0) / count;
  const lambda = lambdaForWavelength(gingival.smoothWavelength / (meanR * 2 * Math.PI / count), 2);
  const r = robustSmoothCircular(rawR, { weights, lambda, minScale: gingival.robustScale }).values;
  const h = robustSmoothCircular(rawH, { weights, lambda, minScale: gingival.robustScale }).values;
  return { margin: { theta, r, h, selected, confidence } };
};

export { RIM_OPTIONS, RING_OPTIONS, GINGIVAL_OPTIONS, findRimCandidates, chooseRing, detectGingivalMargin };
