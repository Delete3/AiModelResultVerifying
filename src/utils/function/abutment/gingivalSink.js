/**
 * Gingival Depth in the browser: the margin sunk below the gingiva along the stump's axis, and
 * the stump and the crown with it -- exactly what the pipeline does when the four
 * gingival_depth_*_mm are sent (ezai-pipeline app/abutment_finish.py: Sink, sink_site,
 * sink_points), so that a front end can adjust them live on the geometry of one job instead of
 * sending another. The pipeline records the frame it sinks along in every library, cutback and
 * virtual stump job, depths sent or not: manifest.json stump.gingival_frame (mode=stump) or
 * no_abutment.gingival_frame (peek abut), version 1.
 *
 * What moves, and how far (all along the axis, depth <= 0 is down):
 *   - The depth at a point is read by its angle round the axis: the four values sit at the
 *     mesial, lingual, distal and buccal directions and are linear in angle between them.
 *   - The stump's open edge (on the margin) goes down by the full depth there: it is the sunk
 *     margin.
 *   - Everything else by depth * smoothstep_down(h / span), h its height above the ring at its
 *     angle: in full at and below the ring, nothing span (2 mm) above it. So the crown keeps its
 *     thickness over the stump, and its top does not move.
 *   - Moves that would turn a face over are evened over that face's corners (relaxMoves); the
 *     stump's open edge keeps its own. Coincident stump vertices (a cut-back stump's snapped
 *     slivers) move together.
 *
 * Use (any rigid frame: the original upload's, or the viewer's -- only differences and the
 * ring's mean are used, so move the ring as points and the three directions as directions):
 *
 *   const frame = gingivalFrameOf(manifest);            // throws on an unknown version
 *   const sink = createGingivalSink({ ring, ...frame, depths: { mesial: -1, buccal: -0.5 } });
 *   const stump = sinkStump(stumpPositions, stumpIndex, sink);   // stump.ply
 *   const crown = sinkCrown(crownPositions, crownIndex, sink);   // crown.ply
 *   const margin = sink.lowerRing();                              // the sunk margin
 *
 * `ring` is margin.json's points_original_mm (the gingiva the job was cut along), not the
 * sunk ring and not a ring drawn after. Always sink from the geometry as shipped (sunk: false),
 * never from a result already sunk: the moves do not add up. Do not send gingival_depth_* to
 * the pipeline as well, or the margin goes down twice.
 */

const GINGIVAL_SINK_VERSION = 1;
/** The four values, in the pipeline's order (GINGIVAL_SIDES). */
const GINGIVAL_SIDES = ['mesial', 'lingual', 'distal', 'buccal'];
/** The range of each value (mm): 0 is at the gingiva, -3 the deepest. */
const GINGIVAL_DEPTH_RANGE_MM = [-3, 0];

const TWO_PI = 2 * Math.PI;

// ---------------------------------------------------------------- small vectors ([x, y, z])
const toVec = p => (Array.isArray(p) || ArrayBuffer.isView(p) ? [+p[0], +p[1], +p[2]] : [+p.x, +p.y, +p.z]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => Math.sqrt(dot(a, a));
const unit = a => { const n = norm(a); return [a[0] / n, a[1] / n, a[2] / n]; };

/** Python's a % b (floored): the result takes b's sign. */
const floorMod = (a, b) => a - b * Math.floor(a / b);

/**
 * numpy.interp: xp nondecreasing; below xp[0] fp[0], at or past xp[n-1] fp[n-1], else linear
 * on the last interval starting at or below x.
 */
const interp = (x, xp, fp) => {
  const n = xp.length;
  if (!(x >= xp[0])) return fp[0];
  if (x >= xp[n - 1]) return fp[n - 1];
  let lo = 0;
  let hi = n - 1;               // xp[lo] <= x < xp[hi]
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xp[mid] <= x) lo = mid; else hi = mid;
  }
  const slope = (fp[lo + 1] - fp[lo]) / (xp[lo + 1] - xp[lo]);
  let y = slope * (x - xp[lo]) + fp[lo];
  if (Number.isNaN(y)) {
    y = slope * (x - xp[lo + 1]) + fp[lo + 1];
    if (Number.isNaN(y) && fp[lo] === fp[lo + 1]) y = fp[lo];
  }
  return y;
};

/** library_stump._periodic_interp: values at angles, read at an angle, round the circle. */
const periodicTable = (theta, values) => {
  const order = Array.from(theta.keys()).sort((a, b) => theta[a] - theta[b]);
  const n = order.length;
  const t = new Float64Array(3 * n);
  const v = new Float64Array(3 * n);
  order.forEach((k, i) => {
    t[i] = theta[k] - TWO_PI; t[n + i] = theta[k]; t[2 * n + i] = theta[k] + TWO_PI;
    v[i] = values[k]; v[n + i] = values[k]; v[2 * n + i] = values[k];
  });
  return angle => interp(angle, t, v);
};

/** cutback_stump._resample_loop: a closed loop resampled every `step` along its length. */
const resampleLoop = (loop, step) => {
  const closed = [...loop, loop[0]];
  const s = new Float64Array(closed.length);
  for (let i = 1; i < closed.length; i++) {
    const a = closed[i - 1];
    const b = closed[i];
    s[i] = s[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  }
  const count = Math.max(Math.ceil(s[s.length - 1] / step), 0);   // numpy.arange(0, total, step)
  const out = [];
  const column = k => closed.map(p => p[k]);
  const cols = [column(0), column(1), column(2)];
  for (let i = 0; i < count; i++) {
    const t = i * step;
    out.push([interp(t, s, cols[0]), interp(t, s, cols[1]), interp(t, s, cols[2])]);
  }
  return out;
};

/** library_stump.cap_frame: rows x, y, z; y the buccal across the axis, x = y cross axis. */
const capFrame = (axis, mesial, buccal) => {
  let y = [buccal[0] - dot(buccal, axis) * axis[0], buccal[1] - dot(buccal, axis) * axis[1],
    buccal[2] - dot(buccal, axis) * axis[2]];
  if (norm(y) < 1e-6) y = cross(axis, mesial);
  y = unit(y);
  return [cross(y, axis), y, axis];
};

const smoothstepDown = u => {
  const c = Math.min(Math.max(u, 0), 1);
  return 1 - c * c * (3 - 2 * c);
};

// ---------------------------------------------------------------- the sink
/**
 * The values checked: each 0 when not given, each within GINGIVAL_DEPTH_RANGE_MM.
 * @param {{ mesial?: number, lingual?: number, distal?: number, buccal?: number }} depths
 * @returns {{ mesial: number, lingual: number, distal: number, buccal: number }}
 */
const depthValues = (depths = {}) => {
  const out = {};
  const [lo, hi] = GINGIVAL_DEPTH_RANGE_MM;
  for (const side of GINGIVAL_SIDES) {
    const v = depths[side] == null ? 0 : Number(depths[side]);
    if (!(v >= lo && v <= hi)) throw new Error(`gingival depth ${side} must be ${lo} to ${hi} mm (negative = below the gingiva); got ${depths[side]}`);
    out[side] = v;
  }
  return out;
};

/**
 * The frame the pipeline sank (or would have sunk) this job's margin along, from its
 * manifest.json: { axis, mesial, buccal, spanMm, ringStepMm, sunk } in the original upload's
 * frame. Move the three directions as directions (rotation only) into the frame you work in.
 * @param {object} manifest
 * @returns {{ axis: number[], mesial: number[], buccal: number[], spanMm: number, ringStepMm: number, sunk: boolean }}
 */
const gingivalFrameOf = manifest => {
  const frame = manifest?.stump?.gingival_frame ?? manifest?.no_abutment?.gingival_frame;
  if (!frame) throw new Error('the job carries no gingival_frame (a pipeline from before 2026-12, or a caller\'s own stump)');
  if (frame.version !== GINGIVAL_SINK_VERSION) throw new Error(`gingival_frame version ${frame.version}: this code sinks like version ${GINGIVAL_SINK_VERSION}`);
  return {
    axis: frame.axis_original, mesial: frame.mesial_original, buccal: frame.buccal_original,
    spanMm: frame.span_mm, ringStepMm: frame.ring_step_mm, sunk: !!frame.sunk,
  };
};

/**
 * abutment_finish.Sink.
 * @param {object} options
 * @param {Array<number[]|{x: number, y: number, z: number}>} options.ring the margin (margin.json)
 * @param {number[]|{x: number, y: number, z: number}} options.axis the stump's axis, occlusal
 * @param {number[]|{x: number, y: number, z: number}} options.mesial
 * @param {number[]|{x: number, y: number, z: number}} options.buccal labial on an anterior
 * @param {{ mesial?: number, lingual?: number, distal?: number, buccal?: number }} options.depths mm, <= 0
 * @param {number} [options.spanMm] what stands this far above the ring follows it in part
 * @param {number} [options.ringStepMm]
 */
const createGingivalSink = ({ ring, axis, mesial, buccal, depths, spanMm = 2, ringStepMm = 0.1 }) => {
  const ringPts = ring.map(toVec);
  if (ringPts.length < 3) throw new Error('the ring needs at least 3 points');
  const ax = unit(toVec(axis));
  const md = unit(toVec(mesial));
  const bl = unit(toVec(buccal));
  const frame = capFrame(ax, md, bl);
  const values = depthValues(depths);
  const centre = [0, 0, 0];
  for (const p of ringPts) { centre[0] += p[0]; centre[1] += p[1]; centre[2] += p[2]; }
  centre[0] /= ringPts.length; centre[1] /= ringPts.length; centre[2] /= ringPts.length;
  const toLocal = p => {
    const d = [p[0] - centre[0], p[1] - centre[1], p[2] - centre[2]];
    return [dot(frame[0], d), dot(frame[1], d), dot(frame[2], d)];
  };
  const dense = resampleLoop(ringPts.map(toLocal), ringStepMm);
  const planCentre = [0, 0];
  for (const p of dense) { planCentre[0] += p[0]; planCentre[1] += p[1]; }
  planCentre[0] /= dense.length; planCentre[1] /= dense.length;
  const angleOf = local => Math.atan2(local[1] - planCentre[1], local[0] - planCentre[0]);

  const mdl = [dot(frame[0], md), dot(frame[1], md)];
  const thetaM = Math.atan2(mdl[1], mdl[0]);
  const thetaB = Math.PI / 2;                     // the frame's y is buccal / labial
  const cardinal = { mesial: thetaM, distal: thetaM + Math.PI, buccal: thetaB, lingual: -thetaB };
  const theta = GINGIVAL_SIDES.map(side => floorMod(cardinal[side] + Math.PI, TWO_PI) - Math.PI);
  const depthAtCardinal = periodicTable(theta, GINGIVAL_SIDES.map(side => values[side]));
  const denseTheta = dense.map(angleOf);
  const heightAt = periodicTable(denseTheta, dense.map(p => p[2]));
  const depthAt = periodicTable(denseTheta, denseTheta.map(depthAtCardinal));
  const span = Math.max(spanMm, 1e-6);

  /** the depth (mm, <= 0) at a point's angle round the axis */
  const depthOf = p => depthAt(angleOf(toLocal(toVec(p))));
  /** how far a point moves along the axis (mm, <= 0) */
  const moveOf = p => {
    const local = toLocal(toVec(p));
    const th = angleOf(local);
    return depthAt(th) * smoothstepDown((local[2] - heightAt(th)) / span);
  };
  /** points on the margin (a ring drawn on it, say) taken down by the depth at each one */
  const lowerPoints = points => points.map(toVec).map(p => {
    const d = depthOf(p);
    return [p[0] + d * ax[0], p[1] + d * ax[1], p[2] + d * ax[2]];
  });
  return {
    axis: ax,
    depths: values,
    spanMm,
    depthOf,
    moveOf,
    lowerPoints,
    /** the sunk margin: the ring the sink was made with, point by point (as [x, y, z]) */
    lowerRing: () => lowerPoints(ringPts),
  };
};

// ---------------------------------------------------------------- meshes (flat arrays)
const faceNormal = (pos, a, b, c, out, o) => {
  const ax = pos[3 * a]; const ay = pos[3 * a + 1]; const az = pos[3 * a + 2];
  const ux = pos[3 * b] - ax; const uy = pos[3 * b + 1] - ay; const uz = pos[3 * b + 2] - az;
  const vx = pos[3 * c] - ax; const vy = pos[3 * c + 1] - ay; const vz = pos[3 * c + 2] - az;
  out[o] = uy * vz - uz * vy; out[o + 1] = uz * vx - ux * vz; out[o + 2] = ux * vy - uy * vx;
};

/**
 * abutment_finish.relax_moves: each move (delta, 3 per vertex) evened out over the faces it
 * would turn over -- their vertices take the mean move of those faces' corners -- until none
 * does, at most `rounds` times. `fixed` vertices keep theirs. Changes delta; returns how many
 * vertices were evened.
 */
const relaxMoves = (before, delta, index, fixed = null, rounds = 20) => {
  const faces = index.length / 3;
  const n0 = new Float64Array(3 * faces);
  const real = new Uint8Array(faces);
  for (let f = 0; f < faces; f++) {
    faceNormal(before, index[3 * f], index[3 * f + 1], index[3 * f + 2], n0, 3 * f);
    real[f] = Math.hypot(n0[3 * f], n0[3 * f + 1], n0[3 * f + 2]) > 1e-14 ? 1 : 0;
  }
  const count = before.length / 3;
  const after = new Float64Array(before.length);
  const n1 = new Float64Array(3);
  const acc = new Float64Array(3 * count);
  const cnt = new Float64Array(count);
  const touched = new Uint8Array(count);
  for (let round = 0; round < rounds; round++) {
    for (let i = 0; i < before.length; i++) after[i] = before[i] + delta[i];
    acc.fill(0); cnt.fill(0);
    let bad = 0;
    for (let f = 0; f < faces; f++) {
      if (!real[f]) continue;
      const a = index[3 * f]; const b = index[3 * f + 1]; const c = index[3 * f + 2];
      faceNormal(after, a, b, c, n1, 0);
      if (n0[3 * f] * n1[0] + n0[3 * f + 1] * n1[1] + n0[3 * f + 2] * n1[2] > 0) continue;
      bad++;
      for (let k = 0; k < 3; k++) {
        const mean = (delta[3 * a + k] + delta[3 * b + k] + delta[3 * c + k]) / 3;
        acc[3 * a + k] += mean; acc[3 * b + k] += mean; acc[3 * c + k] += mean;
      }
      cnt[a] += 1; cnt[b] += 1; cnt[c] += 1;
    }
    if (!bad) break;
    for (let v = 0; v < count; v++) {
      if (!cnt[v] || (fixed && fixed[v])) continue;
      for (let k = 0; k < 3; k++) delta[3 * v + k] = acc[3 * v + k] / cnt[v];
      touched[v] = 1;
    }
  }
  let evened = 0;
  for (let v = 0; v < count; v++) evened += touched[v];
  return evened;
};

/** An id per vertex shared by every vertex at exactly the same coordinates. */
const positionIds = pos => {
  const ids = new Int32Array(pos.length / 3);
  const seen = new Map();
  for (let v = 0; v < ids.length; v++) {
    const key = `${pos[3 * v]},${pos[3 * v + 1]},${pos[3 * v + 2]}`;
    let id = seen.get(key);
    if (id === undefined) { id = seen.size; seen.set(key, id); }
    ids[v] = id;
  }
  return { ids, count: seen.size };
};

/** The vertices on the mesh's open edges, edges told apart by position (coincident copies as one). */
const openEdgeVertices = (index, ids, idCount) => {
  const uses = new Map();
  const key = (a, b) => (a < b ? a * idCount + b : b * idCount + a);
  for (let f = 0; f < index.length; f += 3) {
    for (let k = 0; k < 3; k++) {
      const a = ids[index[f + k]];
      const b = ids[index[f + (k + 1) % 3]];
      if (a === b) continue;
      const kk = key(a, b);
      uses.set(kk, (uses.get(kk) || 0) + 1);
    }
  }
  const onEdge = new Uint8Array(idCount);
  for (const [kk, n] of uses) {
    if (n !== 1) continue;
    onEdge[Math.floor(kk / idCount)] = 1;
    onEdge[kk % idCount] = 1;
  }
  return onEdge;      // by position id
};

const copyLike = (positions, values) => {
  const out = new (positions.constructor === Float64Array ? Float64Array : Float32Array)(positions.length);
  out.set(values);
  return out;
};

/**
 * abutment_finish.sink_site for stump.ply as the pipeline stitches it: its open edge by the
 * full depth (the sunk margin), the rest by moveOf, evened where a face would turn over (the
 * edge keeping its own), coincident vertices together.
 * @param {Float32Array|Float64Array|number[]} positions x, y, z per vertex (not changed)
 * @param {Uint32Array|Uint16Array|number[]} index three per face
 * @param {ReturnType<typeof createGingivalSink>} sink
 * @returns {{ positions: Float32Array|Float64Array, edgeVertices: number, evened: number }}
 */
const sinkStump = (positions, index, sink) => {
  const before = Float64Array.from(positions);
  const count = before.length / 3;
  const { ids, count: idCount } = positionIds(before);
  const onEdgeId = openEdgeVertices(index, ids, idCount);
  const fixed = new Uint8Array(count);
  const delta = new Float64Array(before.length);
  const ax = sink.axis;
  let edgeVertices = 0;
  for (let v = 0; v < count; v++) {
    const p = [before[3 * v], before[3 * v + 1], before[3 * v + 2]];
    let move;
    if (onEdgeId[ids[v]]) {
      fixed[v] = 1;
      edgeVertices++;
      const d = sink.depthOf(p);
      move = Math.abs(d) > 1e-9 ? d : 0;
    } else {
      move = sink.moveOf(p);
    }
    delta[3 * v] = move * ax[0]; delta[3 * v + 1] = move * ax[1]; delta[3 * v + 2] = move * ax[2];
  }
  const evened = relaxMoves(before, delta, index, fixed);
  // coincident copies off the edge: one move, their mean
  const total = new Float64Array(3 * idCount);
  const many = new Float64Array(idCount);
  for (let v = 0; v < count; v++) {
    const id = ids[v];
    total[3 * id] += delta[3 * v]; total[3 * id + 1] += delta[3 * v + 1]; total[3 * id + 2] += delta[3 * v + 2];
    many[id] += 1;
  }
  const out = new Float64Array(before.length);
  for (let v = 0; v < count; v++) {
    const id = ids[v];
    for (let k = 0; k < 3; k++) {
      const move = fixed[v] ? delta[3 * v + k] : total[3 * id + k] / many[id];
      out[3 * v + k] = before[3 * v + k] + move;
    }
  }
  return { positions: copyLike(positions, out), edgeVertices, evened };
};

/**
 * abutment_finish.sink_points with the crown's faces: every vertex by moveOf, evened where a
 * face would turn over.
 * @param {Float32Array|Float64Array|number[]} positions
 * @param {Uint32Array|Uint16Array|number[]} index
 * @param {ReturnType<typeof createGingivalSink>} sink
 * @returns {{ positions: Float32Array|Float64Array, evened: number }}
 */
const sinkCrown = (positions, index, sink) => {
  const before = Float64Array.from(positions);
  const count = before.length / 3;
  const delta = new Float64Array(before.length);
  const ax = sink.axis;
  for (let v = 0; v < count; v++) {
    const move = sink.moveOf([before[3 * v], before[3 * v + 1], before[3 * v + 2]]);
    delta[3 * v] = move * ax[0]; delta[3 * v + 1] = move * ax[1]; delta[3 * v + 2] = move * ax[2];
  }
  const evened = relaxMoves(before, delta, index);
  const out = new Float64Array(before.length);
  for (let i = 0; i < out.length; i++) out[i] = before[i] + delta[i];
  return { positions: copyLike(positions, out), evened };
};

export {
  GINGIVAL_SINK_VERSION,
  GINGIVAL_SIDES,
  GINGIVAL_DEPTH_RANGE_MM,
  depthValues,
  gingivalFrameOf,
  createGingivalSink,
  sinkStump,
  sinkCrown,
  relaxMoves,
};
