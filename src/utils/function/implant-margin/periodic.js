// airdental 的 client/default/airdesign/workflow/AbutmentDesign/abutmentMargin/periodic.js（997d8d2ab，2026-12-19），
// 算法原樣搬過來，只改了縮排（4 格 → 2 格）和這三行。
// 調好之後要送回 airdental：tools/sync_airdental_geometry.py 的 reindent 可以還原成 4 格。
/**
 * 繞一圈的數列（第 0 個和最後一個相鄰）的補值與平滑。
 * 平滑是週期性的能量最小化：min Σ wᵢ (xᵢ − yᵢ)² + λ Σ (Δᵖ x)ᵢ²，可再加上每一點的上下限（主動集法），
 * 上下限碰到的地方曲線會平順地繞過去，而不是被硬切成平台。
 */

/**
 * 缺的值依前後最近的已知值線性內插（繞圈）
 * @param {number[]} values
 * @param {ArrayLike<boolean>} known
 * @returns {number[]} 全部都缺時回傳原值的複本
 */
const fillCircular = (values, known) => {
  const count = values.length;
  const knownIndices = [];
  for (let i = 0; i < count; i++) if (known[i]) knownIndices.push(i);
  const filled = values.slice();
  if (knownIndices.length == 0) return filled;
  for (let k = 0; k < knownIndices.length; k++) {
    const from = knownIndices[k], to = knownIndices[(k + 1) % knownIndices.length];
    const gap = (to - from + count) % count || count;
    for (let step = 1; step < gap; step++) {
      const t = step / gap;
      filled[(from + step) % count] = values[from] * (1 - t) + values[to] * t;
    }
  }
  return filled;
};

/**
 * 週期 p 階差分的 DᵀD 一列：(−1)ᵏ C(2p, p+k)，k = −p…p
 * @param {number} order
 * @returns {number[]}
 */
const differenceStencil = order => {
  const binomial = (n, k) => {
    let value = 1;
    for (let i = 1; i <= k; i++) value = value * (n - k + i) / i;
    return value;
  };
  const stencil = [];
  for (let k = -order; k <= order; k++) stencil.push((k % 2 == 0 ? 1 : -1) * binomial(2 * order, order + k));
  return stencil;
};

/**
 * 平滑強度：讓波長 wavelength（以取樣點數計）的起伏只剩一半
 * 頻率響應 1 / (1 + λ (2 − 2cos ω)ᵖ)，ω = 2π / wavelength
 * @param {number} wavelength
 * @param {number} order
 * @returns {number}
 */
const lambdaForWavelength = (wavelength, order) => 1 / (2 - 2 * Math.cos(2 * Math.PI / Math.max(wavelength, 2.01))) ** order;

/**
 * 對稱正定矩陣的子矩陣（只取 free 的列與欄）解 A x = rhs，Cholesky
 * @param {Float64Array} matrix n×n
 * @param {number} count n
 * @param {number[]} free
 * @param {Float64Array} rhs 長度 free.length
 * @returns {Float64Array}
 */
const solveSubsystem = (matrix, count, free, rhs) => {
  const m = free.length;
  const L = new Float64Array(m * m);
  for (let i = 0; i < m; i++) for (let j = 0; j <= i; j++) L[i * m + j] = matrix[free[i] * count + free[j]];
  for (let j = 0; j < m; j++) {
    let diagonal = L[j * m + j];
    for (let k = 0; k < j; k++) diagonal -= L[j * m + k] * L[j * m + k];
    diagonal = Math.sqrt(Math.max(diagonal, 1e-12));
    L[j * m + j] = diagonal;
    for (let i = j + 1; i < m; i++) {
      let value = L[i * m + j];
      for (let k = 0; k < j; k++) value -= L[i * m + k] * L[j * m + k];
      L[i * m + j] = value / diagonal;
    }
  }
  const y = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    let value = rhs[i];
    for (let k = 0; k < i; k++) value -= L[i * m + k] * y[k];
    y[i] = value / L[i * m + i];
  }
  const x = new Float64Array(m);
  for (let i = m - 1; i >= 0; i--) {
    let value = y[i];
    for (let k = i + 1; k < m; k++) value -= L[k * m + i] * x[k];
    x[i] = value / L[i * m + i];
  }
  return x;
};

/**
 * 週期平滑，可加上下限。
 * 有上下限時用可行起點的主動集法：從夾在上下限內的 values 出發，每次往「固定集合在邊界、其餘自由」的最佳解前進，
 * 途中碰到的第一個邊界加入固定集合；走到最佳解後，固定集合裡往內移會更好的（乘子符號不對）放開一個。
 * 每一步都在可行範圍內，高階差分很硬時也不會震盪。
 * @param {number[]} values 要貼近的值
 * @param {object} params
 * @param {number[]} [params.weights] 每一點貼近 values 的權重（0＝不當資料），預設全部 1
 * @param {number} params.lambda 平滑強度（lambdaForWavelength）
 * @param {number} [params.order] 差分階數：2 壓曲率、3 更陡的低通
 * @param {number[]} [params.lower] 每一點的下限
 * @param {number[]} [params.upper] 每一點的上限（不可小於下限）
 * @param {number} [params.maxIterations]
 * @returns {number[]}
 */
const smoothCircular = (values, { weights = null, lambda, order = 2, lower = null, upper = null, maxIterations = 400 }) => {
  const count = values.length;
  const stencil = differenceStencil(order);
  const matrix = new Float64Array(count * count);
  const rhs = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const weight = weights ? weights[i] : 1;
    matrix[i * count + i] += weight + 1e-9;
    rhs[i] = weight * values[i];
    for (let k = -order; k <= order; k++) matrix[i * count + (i + k + count) % count] += lambda * stencil[k + order];
  }
  const low = i => (lower ? lower[i] : -Infinity), high = i => (upper ? upper[i] : Infinity);

  // state：0 自由、-1 固定在下限、1 固定在上限；回傳固定集合在邊界時的最佳解
  const state = new Int8Array(count);
  const solveFixed = () => {
    const result = new Float64Array(count);
    const free = [];
    for (let i = 0; i < count; i++) {
      if (state[i] == 0) free.push(i);
      else result[i] = state[i] < 0 ? low(i) : high(i);
    }
    if (free.length == 0) return result;
    const reduced = new Float64Array(free.length);
    free.forEach((i, row) => {
      let value = rhs[i];
      for (let j = 0; j < count; j++) if (state[j] != 0) value -= matrix[i * count + j] * result[j];
      reduced[row] = value;
    });
    const solution = solveSubsystem(matrix, count, free, reduced);
    free.forEach((i, row) => { result[i] = solution[row]; });
    return result;
  };
  if (!lower && !upper) return Array.from(solveFixed());

  const tolerance = 1e-9;
  const x = Float64Array.from(values, (value, i) => Math.min(high(i), Math.max(low(i), value)));
  for (let iteration = 0; iteration < maxIterations; iteration++) {
    const best = solveFixed();
    let step = 1, blocking = -1, side = 0, moved = false;
    for (let i = 0; i < count; i++) {
      if (state[i] != 0) continue;
      const p = best[i] - x[i];
      if (Math.abs(p) <= tolerance) continue;
      moved = true;
      const limit = p < 0 ? (low(i) - x[i]) / p : (high(i) - x[i]) / p;
      if (limit < step) { step = Math.max(0, limit); blocking = i; side = p < 0 ? -1 : 1; }
    }
    if (moved) {
      for (let i = 0; i < count; i++) if (state[i] == 0) x[i] += step * (best[i] - x[i]);
      if (blocking >= 0) {
        state[blocking] = side;
        x[blocking] = side < 0 ? low(blocking) : high(blocking);
      }
      continue;
    }
    // 已是固定集合下的最佳解：放開乘子符號最不對的一個，沒有就是最佳解
    let release = -1, worst = tolerance;
    for (let i = 0; i < count; i++) {
      if (state[i] == 0) continue;
      let gradient = -rhs[i];
      for (let j = 0; j < count; j++) gradient += matrix[i * count + j] * x[j];
      const wrong = state[i] < 0 ? -gradient : gradient;
      if (wrong > worst) { worst = wrong; release = i; }
    }
    if (release < 0) break;
    state[release] = 0;
  }
  return Array.from(x, (value, i) => Math.min(high(i), Math.max(low(i), value)));
};

/**
 * 週期平滑並排除離群值（Tukey 權重反覆加權）
 * @param {number[]} values
 * @param {object} params
 * @param {number[]} params.weights 原始權重（0＝缺值，要先 fillCircular）
 * @param {number} params.lambda
 * @param {number} [params.order]
 * @param {number} [params.minScale] 殘差小於這個（mm）一律不當離群
 * @param {number} [params.iterations]
 * @returns {{ values: number[], weights: number[] }} weights：最後的權重（0＝被當成離群）
 */
const robustSmoothCircular = (values, { weights, lambda, order = 2, minScale = 0.15, iterations = 4 }) => {
  let current = weights.slice();
  let smoothed = smoothCircular(values, { weights: current, lambda, order });
  for (let iteration = 0; iteration < iterations; iteration++) {
    const residuals = [];
    for (let i = 0; i < values.length; i++) if (weights[i] > 0) residuals.push(Math.abs(values[i] - smoothed[i]));
    if (residuals.length == 0) break;
    residuals.sort((a, b) => a - b);
    const scale = Math.max(minScale, 4.685 * 1.4826 * residuals[residuals.length >> 1]);
    current = weights.map((weight, i) => {
      const u = (values[i] - smoothed[i]) / scale;
      return Math.abs(u) < 1 ? weight * (1 - u * u) ** 2 : 0;
    });
    smoothed = smoothCircular(values, { weights: current, lambda, order });
  }
  return { values: smoothed, weights: current };
};

export { fillCircular, differenceStencil, lambdaForWavelength, smoothCircular, robustSmoothCircular };
