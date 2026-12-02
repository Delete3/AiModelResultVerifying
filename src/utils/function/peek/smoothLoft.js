import * as THREE from 'three';

import { extractBoundaryLoops, toIndexedPositionGeometry, validateOpenShell } from './AbutmentLoft';

/**
 * The PEEK crown's lower part, smooth: step 6's 「新版」. AbutmentLoft.js (「AIrDesign 原版」)
 * lofts from the shell's rim, which sits on the margin point by point, with 16 rows evenly
 * spaced in the curve parameter and columns at equal angles. Three things show (job
 * ce61c284be8b, an upper canine; docs/peek-lower-smooth.md on the laptop):
 *   - a crease at the margin: the shell's last 0.6 mm curls in, the loft leaves along the
 *     average of a band above it, and the two meet at up to 50 degrees;
 *   - bands round the emergence: 16 rows, the top ones turning 8-22 degrees each;
 *   - slivers along the rim: its vertices 0.004-0.2 mm apart, laced to 384 columns by angle.
 *
 * Here the junction is built rather than smoothed afterwards (as EZCAD builds the emergence
 * from smooth curves -- OCCToolCAD.cpp LoftSur_AbutmentTissue -- rather than from the mesh):
 *   1. The prepared shell (rim already fitted to the margin by prepareAbutmentCrown) is cut
 *      along J, J_HEIGHT_MM above its rim; the strip below J is dropped. J's points are evened
 *      out and smoothed along it (never turning a triangle beside it over).
 *   2. The columns, one profile each, are evenly spaced along J (COLUMN_SPACING_MM), not J's
 *      own points: two columns a few hundredths of a millimetre apart make a fold out of a few
 *      micrometres of difference.
 *   3. Each profile is one clamped cubic spline through J, the margin and the interface: it
 *      leaves J along the shell (G1 with it), goes through the drawn margin smoothed along its
 *      length and drawn toward a fair profile (within about 0.32 mm of the drawn margin), and
 *      enters the interface along its wall, with the curvature continuous at the margin -- the
 *      least-bending curve through them. An end direction far off its chord is turned toward
 *      the chord, gradually.
 *   4. Rows about ROW_SPACING_MM apart along each profile. Below the margin, the margin's
 *      detail fades toward the interface: the profiles start from a margin smoothed round the
 *      implant axis (radius and height against angle, so the rings do not shrink) more and
 *      more with the depth.
 *   5. The interface's rim gets a point under every column (buildPeekLower conforms the
 *      interface to them), so the last row does not fan out either.
 * The tissue controls (radial offset, bone avoidance) act on the part below the margin as in
 * AbutmentLoft.
 */

const TWO_PI = Math.PI * 2;

/** Where the shell is cut, above its rim along the implant axis (mm). */
const J_HEIGHT_MM = 0.8;
/** Shell vertices this close to the cut height count as on it, so no sliver is cut next to them (mm). */
const J_SNAP_MM = 0.03;
/** J's points: merged below this spacing, split above it (mm). */
const J_MIN_EDGE_MM = 0.035;
const J_MAX_EDGE_MM = 0.12;
/** J smoothed along its length (mm): the kinks where it crosses the shell's triangles. */
const J_SMOOTH_MM = 0.2;
/** The profiles start this far apart along J (mm), at least this many. */
const COLUMN_SPACING_MM = 0.08;
const MIN_COLUMNS = 96;
/** The shell's direction at J: from its faces this far above J (mm). */
const J_TANGENT_BAND_MM = [0.05, 0.5];
const TANGENT_BIN_COUNT = 120;
const TANGENT_SMOOTH_RAD = 0.1;
/**
 * The margin the profiles go through: the drawn margin resampled this finely, then smoothed
 * twice along its length (mm; see smoothTwice). 0.5 mm: the top rows' folds at most about 6
 * degrees, the margin within 0.16 mm of the drawn line on 21 shells (0.4 mm: 9 degrees, 0.12 mm).
 */
const MARGIN_STEP_MM = 0.05;
const MARGIN_SMOOTH_MM = 0.5;
/**
 * The margin points move toward a fair profile by at most this much (mm; see the profiles).
 * 0.2 mm: the slope's deepest dip on job e78672772331 13.6 -> 2.2 degrees, the margin row within
 * 0.32 mm of the drawn margin on 22 shells (0.3 mm: 0.8 degrees, 0.35 mm; none: 0.16 mm).
 */
const MARGIN_FAIR_MM = 0.2;
/** Rows about this far apart along each profile (mm); at least / at most this many per part. */
const ROW_SPACING_MM = 0.1;
const UPPER_ROWS = [4, 16];
const LOWER_ROWS = [12, 80];
/** Below the margin the profiles start from a margin smoothed round the axis this much (rad) at the bottom. */
const DECAY_SIGMA_RAD = 0.25;
/**
 * A profile's end direction is kept where its cosine with the chord is above the second value,
 * turned to the chord below the first, smoothly between: G1 with the shell at J where it can be,
 * and no wave where the interface is entered steeply from a margin only just above it.
 */
const J_CHORD_BLEND = [0, 0.3];
const BASE_CHORD_BLEND = [0.2, 0.6];
/** As AbutmentLoft: the interface's wall direction blends into the implant axis where the rim is a flat seat. */
const BASE_TANGENT_AXIAL_MIN = 0.3;
const BASE_TANGENT_AXIAL_MAX = 0.7;
/** A column's point on the interface rim this close to a rim vertex is that vertex (mm). */
const BASE_SNAP_MM = 0.03;
/** Bone avoidance rows (mm), as AbutmentLoft. */
const COLLAR_ROW_MM = 0.1;
const BONE_AVOID_EPSILON = 1e-3;

/**
 * Angle round the axis (right-handed u -> v -> axis, as AbutmentLoft's createAngleFunction),
 * and the radial direction at an angle.
 */
const createFrame = (center, axis) => {
  const u = Math.abs(axis.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  u.projectOnPlane(axis).normalize();
  const v = new THREE.Vector3().crossVectors(axis, u);
  const offset = new THREE.Vector3();
  return {
    angleOf: point => {
      offset.subVectors(point, center);
      return Math.atan2(offset.dot(v), offset.dot(u));
    },
    radialAt: (angle, target = new THREE.Vector3()) => target.copy(u).multiplyScalar(Math.cos(angle)).addScaledVector(v, Math.sin(angle)),
  };
};

/** Wraps an angle into [start, start + 2 pi). */
const wrapFrom = (angle, start) => start + ((((angle - start) % TWO_PI) + TWO_PI) % TWO_PI);

/**
 * A closed loop of points sampled by angle round the axis, linearly between its points
 * (AbutmentLoft's LoopSampler: the angles made non-decreasing where the loop backtracks).
 */
class AngleSampler {
  constructor(points, angleOf) {
    const raw = points.map(angleOf);
    const unwrap = order => {
      const out = [raw[order[0]]];
      for (let i = 1; i < order.length; i++) {
        let angle = raw[order[i]];
        while (angle - out[i - 1] > Math.PI) angle -= TWO_PI;
        while (angle - out[i - 1] < -Math.PI) angle += TWO_PI;
        out.push(angle);
      }
      return out;
    };
    let order = points.map((_, i) => i);
    let angles = unwrap(order);
    if (angles[angles.length - 1] < angles[0]) {
      order = order.reverse();
      angles = unwrap(order);
    }
    for (let i = 1; i < angles.length; i++) angles[i] = Math.max(angles[i], angles[i - 1]);
    this.span = angles[angles.length - 1] - angles[0];
    this.order = order;
    this.angles = angles;
    this.start = angles[0];
  }

  locate(angle) {
    const { angles, order, start } = this;
    const n = angles.length;
    const a = wrapFrom(angle, start);
    if (a >= angles[n - 1]) {
      const span = start + TWO_PI - angles[n - 1];
      return { i0: order[n - 1], i1: order[0], t: span > 1e-9 ? (a - angles[n - 1]) / span : 0 };
    }
    let low = 0;
    let high = n - 1;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (angles[middle] <= a) low = middle;
      else high = middle;
    }
    const span = angles[high] - angles[low];
    return { i0: order[low], i1: order[high], t: span > 1e-9 ? (a - angles[low]) / span : 0 };
  }

  vector(values, angle, target = new THREE.Vector3()) {
    const { i0, i1, t } = this.locate(angle);
    return target.lerpVectors(values[i0], values[i1], t);
  }

  number(values, angle) {
    const { i0, i1, t } = this.locate(angle);
    return values[i0] + (values[i1] - values[i0]) * t;
  }
}

/** Gaussian smoothing over angle (periodic), of numbers or vectors. */
const smoothByAngle = (values, angles, sigma) => {
  const isNumber = typeof values[0] === 'number';
  const reach = 3 * sigma;
  return angles.map(angle => {
    const sum = isNumber ? null : new THREE.Vector3();
    let numberSum = 0;
    let weightSum = 0;
    for (let j = 0; j < angles.length; j++) {
      let delta = Math.abs(angles[j] - angle) % TWO_PI;
      if (delta > Math.PI) delta = TWO_PI - delta;
      if (delta > reach) continue;
      const weight = Math.exp(-delta * delta / (2 * sigma * sigma));
      if (isNumber) numberSum += values[j] * weight;
      else sum.addScaledVector(values[j], weight);
      weightSum += weight;
    }
    return isNumber ? numberSum / weightSum : sum.divideScalar(weightSum);
  });
};

/** A closed loop's points smoothed along its length (Gaussian, mm). */
const smoothLoopByArcLength = (points, sigma) => {
  const count = points.length;
  const arc = [0];
  for (let i = 1; i <= count; i++) arc.push(arc[i - 1] + points[i % count].distanceTo(points[i - 1]));
  const total = arc[count];
  const reach = 3 * sigma;
  return points.map((_, i) => {
    const sum = new THREE.Vector3();
    let weightSum = 0;
    for (let j = 0; j < count; j++) {
      let delta = Math.abs(arc[j] - arc[i]);
      delta = Math.min(delta, total - delta);
      if (delta > reach) continue;
      const weight = Math.exp(-delta * delta / (2 * sigma * sigma));
      sum.addScaledVector(points[j], weight);
      weightSum += weight;
    }
    return sum.divideScalar(weightSum);
  });
};

/**
 * Smoothing twice ("twicing"): smoothed, plus what that took away smoothed again. The scan's
 * small ripples go as with one pass; the shape's bends lose far less (the loss is fourth order
 * in sigma instead of second).
 */
const smoothTwice = (points, sigma) => {
  const once = smoothLoopByArcLength(points, sigma);
  const rest = smoothLoopByArcLength(points.map((p, i) => p.clone().sub(once[i])), sigma);
  return once.map((p, i) => p.add(rest[i]));
};

/** A closed loop's cumulative arc length (count + 1 entries, the last the loop's length). */
const loopArc = points => {
  const arc = [0];
  for (let i = 1; i <= points.length; i++) arc.push(arc[i - 1] + points[i % points.length].distanceTo(points[i - 1]));
  return arc;
};

/** `count` points evenly along a closed loop, the first at its first point. */
const resampleLoop = (points, count, arc = loopArc(points)) => {
  const total = arc[points.length];
  const out = [];
  let k = 0;
  for (let i = 0; i < count; i++) {
    const s = (total * i) / count;
    while (k < points.length - 1 && arc[k + 1] <= s) k++;
    const t = arc[k + 1] > arc[k] ? (s - arc[k]) / (arc[k + 1] - arc[k]) : 0;
    out.push(points[k].clone().lerp(points[(k + 1) % points.length], t));
  }
  return out;
};

/** Cubic Hermite: p0 -> p1 with end derivatives d0, d1, at u in [0, 1]. */
const hermite = (p0, d0, p1, d1, u, target) => {
  const u2 = u * u;
  const u3 = u2 * u;
  return target.set(0, 0, 0)
    .addScaledVector(p0, 2 * u3 - 3 * u2 + 1)
    .addScaledVector(d0, u3 - 2 * u2 + u)
    .addScaledVector(p1, -2 * u3 + 3 * u2)
    .addScaledVector(d1, u3 - u2);
};

/**
 * The interface's stitched rim (its outermost open boundary) and the direction the profiles
 * enter it, as AbutmentLoft's prepareAbutmentBase.
 */
const prepareBase = (baseGeometry, implantAxis, implantCenter, angleOf) => {
  const base = toIndexedPositionGeometry(baseGeometry);
  const posAttr = base.getAttribute('position');
  const point = new THREE.Vector3();
  const radiusOf = vertex => point.fromBufferAttribute(posAttr, vertex).sub(implantCenter).projectOnPlane(implantAxis).length();
  const loops = extractBoundaryLoops(base);
  if (loops.length === 0) {
    base.dispose();
    return { error: 'abutment base has no open boundary' };
  }
  const loop = loops
    .map(item => ({ item, radius: item.reduce((sum, vertex) => sum + radiusOf(vertex), 0) / item.length }))
    .reduce((best, entry) => (entry.radius > best.radius ? entry : best)).item;

  // Outward along the base: from the average of each rim vertex's inner neighbours.
  const loopSet = new Set(loop);
  const neighbours = new Map(loop.map(vertex => [vertex, new Set()]));
  const index = base.index.array;
  for (let i = 0; i < index.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const set = neighbours.get(index[i + k]);
      if (!set) continue;
      set.add(index[i + (k + 1) % 3]);
      set.add(index[i + (k + 2) % 3]);
    }
  }
  const points = loop.map(vertex => new THREE.Vector3().fromBufferAttribute(posAttr, vertex));
  let outward = loop.map((vertex, i) => {
    const average = new THREE.Vector3();
    let count = 0;
    for (const other of neighbours.get(vertex)) {
      if (loopSet.has(other)) continue;
      average.add(new THREE.Vector3().fromBufferAttribute(posAttr, other));
      count++;
    }
    return count ? points[i].clone().sub(average.divideScalar(count)).normalize() : null;
  });
  const fallback = outward.find(Boolean) || implantAxis.clone();
  outward = outward.map(direction => direction || fallback.clone());
  for (let pass = 0; pass < 3; pass++) {
    outward = outward.map((direction, i) => direction.clone().multiplyScalar(2)
      .add(outward[(i + outward.length - 1) % outward.length])
      .add(outward[(i + 1) % outward.length])
      .normalize());
  }
  // Travelling down into the base: the reverse of outward, blended into the axis on a flat seat.
  const tangents = outward.map(direction => {
    const weight = THREE.MathUtils.smoothstep(direction.dot(implantAxis), BASE_TANGENT_AXIAL_MIN, BASE_TANGENT_AXIAL_MAX);
    return implantAxis.clone().lerp(direction, weight).normalize().negate();
  });
  const sampler = new AngleSampler(points, angleOf);
  if (sampler.span < Math.PI) {
    base.dispose();
    return { error: 'abutment base does not surround the implant' };
  }
  return { geometry: base, loop, points, tangents, sampler };
};

/**
 * The interface with the columns' points on its rim, as AbutmentLoft's
 * conformBaseToOuterBoundary does it -- each rim edge with points on it split, its triangle
 * fanned from the third vertex -- but knowing which edge each point is on (the one between the
 * two rim vertices either side of it in angle) instead of searching every edge for every point.
 * @param {THREE.BufferGeometry} base indexed
 * @param {number[]} loop its rim
 * @param {{ rim?: number, point: THREE.Vector3 }[]} bottom the rim's vertices (rim = place in
 *   loop) and the points to add, by angle
 * @returns {THREE.BufferGeometry|null} null when the rim does not run one way round the axis
 */
const insertOnRim = (base, loop, bottom) => {
  const count = loop.length;
  const rimEntries = bottom.filter(entry => entry.rim !== undefined);
  if (rimEntries.length !== count || count < 3) return null;
  const step = (rimEntries[1].rim - rimEntries[0].rim + count) % count === 1 ? 1 : -1;
  const inserts = new Map();
  const first = bottom.indexOf(rimEntries[0]);
  let current = rimEntries[0].rim;
  for (let k = 1; k <= bottom.length; k++) {
    const entry = bottom[(first + k) % bottom.length];
    if (entry.rim !== undefined) {
      if (entry.rim !== (current + step + count) % count) return null;
      current = entry.rim;
      continue;
    }
    const edge = step === 1 ? current : (current - 1 + count) % count;
    if (!inserts.has(edge)) inserts.set(edge, []);
    inserts.get(edge).push(entry.point);
  }

  const posAttr = base.getAttribute('position');
  const vertexCount = posAttr.count;
  const positions = Array.from(posAttr.array);
  const index = Array.from(base.index.array);
  const onRim = new Uint8Array(vertexCount);
  for (const vertex of loop) onRim[vertex] = 1;
  const triangleOfEdge = new Map();
  const register = t => {
    for (let k = 0; k < 3; k++) {
      const a = index[t + k];
      const b = index[t + (k + 1) % 3];
      if (a < vertexCount && b < vertexCount && onRim[a] && onRim[b]) triangleOfEdge.set(a * vertexCount + b, t);
    }
  };
  for (let t = 0; t < index.length; t += 3) register(t);
  const from = new THREE.Vector3();
  const along = new THREE.Vector3();
  for (const [edge, points] of inserts) {
    let a = loop[edge];
    let b = loop[(edge + 1) % count];
    let t = triangleOfEdge.get(a * vertexCount + b);
    if (t === undefined) {
      [a, b] = [b, a];
      t = triangleOfEdge.get(a * vertexCount + b);
    }
    if (t === undefined) return null;
    const c = [index[t], index[t + 1], index[t + 2]].find(vertex => vertex !== a && vertex !== b);
    from.fromBufferAttribute(posAttr, a);
    along.fromBufferAttribute(posAttr, b).sub(from);
    const lengthSq = along.lengthSq();
    const chain = [a];
    points
      .map(point => ({ point, t: point.clone().sub(from).dot(along) / lengthSq }))
      .sort((x, y) => x.t - y.t)
      .forEach(({ point }) => {
        chain.push(positions.length / 3);
        positions.push(point.x, point.y, point.z);
      });
    chain.push(b);
    index[t] = chain[0];
    index[t + 1] = chain[1];
    index[t + 2] = c;
    register(t);
    for (let k = 1; k < chain.length - 1; k++) {
      index.push(chain[k], chain[k + 1], c);
      register(index.length - 3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  return geometry;
};

/**
 * The prepared shell cut along heightAbove = level: the part above, its open boundary (J) in
 * the order of its triangles' edges.
 * @returns {{ positions: number[], triangles: number[], loop: number[] } | { error: string }}
 */
const cutShell = (crown, heightAbove, level) => {
  const posAttr = crown.getAttribute('position');
  const index = crown.index.array;
  const n = posAttr.count;
  const point = new THREE.Vector3();
  const height = new Float64Array(n);
  const side = new Int8Array(n);
  for (let i = 0; i < n; i++) {
    height[i] = heightAbove(point.fromBufferAttribute(posAttr, i));
    side[i] = height[i] > level + J_SNAP_MM ? 1 : height[i] < level - J_SNAP_MM ? -1 : 0;
  }

  const positions = [];
  const remap = new Int32Array(n).fill(-1);
  const keep = vertex => {
    if (remap[vertex] < 0) {
      remap[vertex] = positions.length / 3;
      positions.push(posAttr.getX(vertex), posAttr.getY(vertex), posAttr.getZ(vertex));
    }
    return remap[vertex];
  };
  const crossings = new Map();
  const crossing = (a, b) => {
    const key = a < b ? a * n + b : b * n + a;
    let vertex = crossings.get(key);
    if (vertex === undefined) {
      const t = (height[a] - level) / (height[a] - height[b]);
      vertex = positions.length / 3;
      for (let k = 0; k < 3; k++) {
        const pa = posAttr.array[a * 3 + k];
        positions.push(pa + (posAttr.array[b * 3 + k] - pa) * t);
      }
      crossings.set(key, vertex);
    }
    return vertex;
  };

  let triangles = [];
  for (let t = 0; t < index.length; t += 3) {
    const v = [index[t], index[t + 1], index[t + 2]];
    const above = v.some(vertex => side[vertex] > 0);
    const below = v.some(vertex => side[vertex] < 0);
    if (!below) {
      if (above || height[v[0]] + height[v[1]] + height[v[2]] >= 3 * level) triangles.push(keep(v[0]), keep(v[1]), keep(v[2]));
      continue;
    }
    if (!above) continue;
    const polygon = [];
    for (let k = 0; k < 3; k++) {
      const a = v[k];
      const b = v[(k + 1) % 3];
      if (side[a] >= 0) polygon.push(keep(a));
      if (side[a] * side[b] < 0) polygon.push(crossing(a, b));
    }
    for (let k = 1; k + 1 < polygon.length; k++) triangles.push(polygon[0], polygon[k], polygon[k + 1]);
  }

  // Only the piece the crown is: islands of shell above J inside the dropped strip go.
  const count = positions.length / 3;
  const parent = Int32Array.from({ length: count }, (_, i) => i);
  const find = i => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  for (let t = 0; t < triangles.length; t += 3) {
    const r = find(triangles[t]);
    parent[find(triangles[t + 1])] = r;
    parent[find(triangles[t + 2])] = r;
  }
  const sizes = new Map();
  for (let t = 0; t < triangles.length; t += 3) {
    const r = find(triangles[t]);
    sizes.set(r, (sizes.get(r) ?? 0) + 1);
  }
  const main = [...sizes.entries()].reduce((best, entry) => (entry[1] > best[1] ? entry : best), [-1, 0])[0];
  if (sizes.size > 1) {
    const kept = [];
    for (let t = 0; t < triangles.length; t += 3) if (find(triangles[t]) === main) kept.push(triangles[t], triangles[t + 1], triangles[t + 2]);
    triangles = kept;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(triangles);
  const loops = extractBoundaryLoops(geometry);
  geometry.dispose();
  if (loops.length !== 1) return { error: `smooth loft: the cut at J left ${loops.length} open boundaries` };
  return { positions, triangles, loop: loops[0] };
};

/**
 * Evens out J's spacing: boundary edges shorter than J_MIN_EDGE_MM are collapsed (where that
 * is safe), longer than J_MAX_EDGE_MM split (their triangle fanned). Changes the arrays in place.
 * @returns {number[]} the new loop
 */
const evenOutLoop = (positions, triangles, loop) => {
  const at = vertex => new THREE.Vector3(positions[vertex * 3], positions[vertex * 3 + 1], positions[vertex * 3 + 2]);
  const KEY = 4194304;
  // Only the triangles touching the loop are indexed: the rest of the shell is not looked at.
  const triangleOfEdge = new Map();
  const indexTriangle = t => {
    for (let k = 0; k < 3; k++) triangleOfEdge.set(triangles[t + k] * KEY + triangles[t + (k + 1) % 3], t);
  };
  let flag = new Uint8Array(0);
  const touching = vertices => {
    flag = new Uint8Array(positions.length / 3);
    for (const vertex of vertices) flag[vertex] = 1;
    const out = [];
    for (let t = 0; t < triangles.length; t += 3) {
      if (triangles[t] >= 0 && (flag[triangles[t]] || flag[triangles[t + 1]] || flag[triangles[t + 2]])) out.push(t);
    }
    return out;
  };
  let near = touching(loop);
  for (const t of near) indexTriangle(t);
  const opposite = (t, a, b) => [0, 1, 2].map(k => triangles[t + k]).find(vertex => vertex !== a && vertex !== b);
  const normalOf = (a, b, c, pa = at(a), pb = at(b), pc = at(c)) => pb.clone().sub(pa).cross(pc.clone().sub(pa));

  // Collapse: b into a, at their midpoint. Not when the triangle's third vertex is on the loop
  // too (the boundary would pinch), nor when a triangle round b would flip.
  let current = loop.slice();
  for (let pass = 0; pass < 3; pass++) {
    const onLoop = new Set(current);
    const incident = new Map();
    for (const t of near) {
      if (triangles[t] < 0) continue;
      for (let k = 0; k < 3; k++) {
        const vertex = triangles[t + k];
        if (!flag[vertex]) continue;
        if (!incident.has(vertex)) incident.set(vertex, []);
        incident.get(vertex).push(t);
      }
    }
    const touched = new Set();
    const removed = new Set();
    for (let i = 0; i < current.length; i++) {
      const a = current[i];
      const b = current[(i + 1) % current.length];
      if (touched.has(a) || touched.has(b)) continue;
      if (at(a).distanceTo(at(b)) >= J_MIN_EDGE_MM) continue;
      const t = triangleOfEdge.get(a * KEY + b);
      if (t === undefined || triangles[t] < 0) continue;
      const c = opposite(t, a, b);
      if (onLoop.has(c)) continue;
      const middle = at(a).add(at(b)).multiplyScalar(0.5);
      const around = (incident.get(b) ?? []).filter(other => other !== t && triangles[other] >= 0);
      const aroundA = (incident.get(a) ?? []).filter(other => other !== t && triangles[other] >= 0);
      const turnsOver = (list, vertexMoved) => list.some(other => {
        const v = [0, 1, 2].map(k => triangles[other + k]);
        const before = normalOf(v[0], v[1], v[2]);
        const moved = v.map(vertex => (vertex === vertexMoved ? middle : at(vertex)));
        const after = moved[1].clone().sub(moved[0]).cross(moved[2].clone().sub(moved[0]));
        return before.dot(after) <= 0.2 * before.length() * after.length();
      });
      if (around.some(other => [0, 1, 2].some(k => triangles[other + k] === a))) continue;
      if (turnsOver(around, b) || turnsOver(aroundA, a)) continue;
      for (const other of around) {
        for (let k = 0; k < 3; k++) if (triangles[other + k] === b) triangles[other + k] = a;
      }
      for (let k = 0; k < 3; k++) triangles[t + k] = -1;
      positions[a * 3] = middle.x;
      positions[a * 3 + 1] = middle.y;
      positions[a * 3 + 2] = middle.z;
      removed.add(b);
      touched.add(a).add(b).add(c);
    }
    if (removed.size === 0) break;
    current = current.filter(vertex => !removed.has(vertex));
    let kept = 0;
    for (let t = 0; t < triangles.length; t += 3) {
      if (triangles[t] < 0) continue;
      for (let k = 0; k < 3; k++) triangles[kept + k] = triangles[t + k];
      kept += 3;
    }
    triangles.length = kept;
    triangleOfEdge.clear();
    near = touching(current);
    for (const t of near) indexTriangle(t);
  }

  // Split: the edge's triangle (a, b, c) becomes a fan from c.
  const out = [];
  for (let i = 0; i < current.length; i++) {
    const a = current[i];
    const b = current[(i + 1) % current.length];
    out.push(a);
    const length = at(a).distanceTo(at(b));
    if (length <= J_MAX_EDGE_MM) continue;
    const t = triangleOfEdge.get(a * KEY + b);
    if (t === undefined) continue;
    const c = opposite(t, a, b);
    const pieces = Math.ceil(length / J_MAX_EDGE_MM);
    const pa = at(a);
    const pb = at(b);
    const chain = [a];
    for (let k = 1; k < pieces; k++) {
      const p = pa.clone().lerp(pb, k / pieces);
      chain.push(positions.length / 3);
      positions.push(p.x, p.y, p.z);
    }
    chain.push(b);
    triangles[t] = chain[0];
    triangles[t + 1] = chain[1];
    triangles[t + 2] = c;
    indexTriangle(t);
    for (let k = 1; k < chain.length - 1; k++) {
      const added = triangles.length;
      triangles.push(chain[k], chain[k + 1], c);
      indexTriangle(added);
    }
    out.push(...chain.slice(1, -1));
  }
  return out;
};

/**
 * The shell's direction at J, down along it (unit, one per J point): the faces just above J
 * binned by angle, their area-weighted normals smoothed round the axis; the direction is where
 * the shell's tangent plane meets the plane through the axis at that angle -- G1 with the
 * shell, and no lean sideways where J climbs steeply round the tooth (AbutmentLoft's
 * perpendicular-to-the-rim direction leans there, and the lean changes from column to column).
 */
const tangentsAtJ = (positions, triangles, angleOf, heightAboveJ, axis, radialAt, columnAngles) => {
  const sums = Array.from({ length: TANGENT_BIN_COUNT }, () => new THREE.Vector3());
  const binOf = angle => ((Math.floor((angle + Math.PI) / TWO_PI * TANGENT_BIN_COUNT) % TANGENT_BIN_COUNT) + TANGENT_BIN_COUNT) % TANGENT_BIN_COUNT;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const centroid = new THREE.Vector3();
  const set = (target, vertex) => target.set(positions[vertex * 3], positions[vertex * 3 + 1], positions[vertex * 3 + 2]);
  for (let t = 0; t < triangles.length; t += 3) {
    set(a, triangles[t]);
    set(b, triangles[t + 1]);
    set(c, triangles[t + 2]);
    centroid.copy(a).add(b).add(c).divideScalar(3);
    const height = heightAboveJ(centroid);
    if (height < J_TANGENT_BAND_MM[0] || height > J_TANGENT_BAND_MM[1]) continue;
    sums[binOf(angleOf(centroid))].add(b.clone().sub(a).cross(c.clone().sub(a)));
  }
  const binAngles = sums.map((_, bin) => -Math.PI + (bin + 0.5) / TANGENT_BIN_COUNT * TWO_PI);
  // Each column's normal: the bins weighted by a Gaussian round the column's own angle, so it
  // changes smoothly from column to column (an empty bin just adds nothing).
  const reach = 3 * TANGENT_SMOOTH_RAD;
  const tangents = columnAngles.map(angle => {
    const normal = new THREE.Vector3();
    for (let bin = 0; bin < TANGENT_BIN_COUNT; bin++) {
      let delta = Math.abs(binAngles[bin] - angle) % TWO_PI;
      if (delta > Math.PI) delta = TWO_PI - delta;
      if (delta > reach) continue;
      normal.addScaledVector(sums[bin], Math.exp(-delta * delta / (2 * TANGENT_SMOOTH_RAD * TANGENT_SMOOTH_RAD)));
    }
    normal.normalize();
    const across = new THREE.Vector3().crossVectors(axis, radialAt(angle));
    return new THREE.Vector3().crossVectors(normal, across).normalize();
  });
  const downward = tangents.reduce((sum, tangent) => sum - tangent.dot(axis), 0);
  return tangents.map(tangent => {
    if (downward < 0) tangent.negate();
    return tangent.lengthSq() > 0.5 ? tangent : axis.clone().negate();
  });
};

/**
 * Angles that only increase along the loop: a stretch that backtracks is spread evenly
 * between the points on either side of it (as AbutmentLoft's straightenRim does to the rim,
 * here only to where the columns sample the margin and the interface).
 */
const monotoneAngles = angles => {
  const n = angles.length;
  const out = [angles[0]];
  for (let i = 1; i < n; i++) {
    let angle = angles[i];
    while (angle - out[i - 1] > Math.PI) angle -= TWO_PI;
    while (angle - out[i - 1] < -Math.PI) angle += TWO_PI;
    out.push(angle);
  }
  const end = out[0] + TWO_PI;
  const good = out.map(() => false);
  good[0] = true;
  let best = out[0];
  for (let i = 1; i < n; i++) {
    if (out[i] > best && out[i] < end) {
      good[i] = true;
      best = out[i];
    }
  }
  for (let i = 1; i < n; i++) {
    if (good[i]) continue;
    let j = i;
    while (j < n && !good[j]) j++;
    const low = out[i - 1];
    const high = j < n ? out[j] : end;
    for (let k = i; k < j; k++) out[k] = low + ((high - low) * (k - i + 1)) / (j - i + 1);
    i = j;
  }
  return out;
};

/**
 * Laces two rings by angle (both increasing from about the same start), as AbutmentLoft's
 * laceRings: upper's edges come out reversed, lower's forward.
 */
const laceByAngle = (upper, lower, triangles) => {
  const angleAt = (ring, k) => (k < ring.length ? ring[k].angle : ring[k - ring.length].angle + TWO_PI);
  let i = 0;
  let j = 0;
  while (i < upper.length || j < lower.length) {
    const nextUpper = i < upper.length ? angleAt(upper, i + 1) : Infinity;
    const nextLower = j < lower.length ? angleAt(lower, j + 1) : Infinity;
    const u0 = upper[i % upper.length].index;
    const l0 = lower[j % lower.length].index;
    if (nextUpper <= nextLower) {
      triangles.push(u0, l0, upper[(i + 1) % upper.length].index);
      i++;
    } else {
      triangles.push(u0, l0, lower[(j + 1) % lower.length].index);
      j++;
    }
  }
};

/**
 * @param {object} options
 * @param {object} options.prepared prepareAbutmentCrown's result (not changed)
 * @param {THREE.BufferGeometry} options.baseGeometry the interface, placed (world)
 * @param {THREE.Vector3} options.implantAxis toward the occlusal side
 * @param {THREE.Vector3} options.implantCenter the platform
 * @param {{ tissueOffsets: { radial: number, axial: number }[], boneAvoid: number }} options.param
 *   AbutmentLoft's design parameters (only a uniform radial offset is used here)
 * @returns {{ geometry: THREE.BufferGeometry|null, error?: string, record?: object }}
 *   the shell above J plus the lower part, one open boundary: the interface's rim with a
 *   point under every column (conform the interface to it before merging the two).
 */
const buildSmoothAbutmentGeometry = ({ prepared, baseGeometry, implantAxis, implantCenter, param }) => {
  const startedAt = performance.now();
  const timings = {};
  const lap = name => {
    timings[name] = Math.round(performance.now() - startedAt);
  };
  const axis = implantAxis.clone().normalize();
  const { angleOf, radialAt } = createFrame(implantCenter, axis);
  const heightOf = point => point.clone().sub(implantCenter).dot(axis);

  // The rim (= the margin, fitted) and its height round the axis, smoothed: J is a level above it.
  const rimPoints = prepared.topPoints;
  const rimSampler = new AngleSampler(rimPoints, angleOf);
  const rimAngles = rimPoints.map(angleOf);
  const rimHeights = smoothByAngle(rimPoints.map(heightOf), rimAngles, 0.15);
  const aboveRim = point => heightOf(point) - rimSampler.number(rimHeights, angleOf(point));

  const cut = cutShell(prepared.crown, aboveRim, J_HEIGHT_MM);
  if (cut.error) return { geometry: null, error: cut.error };
  lap('cut');
  const { positions, triangles } = cut;
  const loop = evenOutLoop(positions, triangles, cut.loop);
  lap('even');

  // J smoothed along its length; the shell's vertices on it move with it. Where that would turn
  // a triangle beside J over (a vertex the cut left just above J), the move there is halved,
  // down to none.
  const rawJ = loop.map(vertex => new THREE.Vector3(positions[vertex * 3], positions[vertex * 3 + 1], positions[vertex * 3 + 2]));
  const smoothJ = smoothLoopByArcLength(rawJ, J_SMOOTH_MM);
  const onJ = new Map(loop.map((vertex, i) => [vertex, i]));
  const corner = (t, k, target) => target.set(positions[triangles[t + k] * 3], positions[triangles[t + k] * 3 + 1], positions[triangles[t + k] * 3 + 2]);
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const faceNormal = t => {
    corner(t, 0, p0);
    corner(t, 1, p1).sub(p0);
    corner(t, 2, p2).sub(p0);
    return new THREE.Vector3().crossVectors(p1, p2);
  };
  const besideJ = [];
  for (let t = 0; t < triangles.length; t += 3) {
    if (onJ.has(triangles[t]) || onJ.has(triangles[t + 1]) || onJ.has(triangles[t + 2])) besideJ.push({ t, normal: faceNormal(t).normalize() });
  }
  const share = new Float64Array(loop.length).fill(1);
  const jPoints = rawJ.map(p => p.clone());
  let held = 0;
  for (let pass = 0; pass <= 5; pass++) {
    loop.forEach((vertex, i) => {
      jPoints[i].lerpVectors(rawJ[i], smoothJ[i], share[i]);
      positions[vertex * 3] = jPoints[i].x;
      positions[vertex * 3 + 1] = jPoints[i].y;
      positions[vertex * 3 + 2] = jPoints[i].z;
    });
    if (pass === 5) break;
    let turned = false;
    for (const { t, normal } of besideJ) {
      const now = faceNormal(t);
      if (now.dot(normal) > 0.5 * now.length()) continue;
      turned = true;
      for (let k = 0; k < 3; k++) {
        const i = onJ.get(triangles[t + k]);
        if (i === undefined) continue;
        if (share[i] === 1) held++;
        share[i] = pass === 4 ? 0 : share[i] * 0.5;
      }
    }
    if (!turned) break;
  }
  const jEdges = jPoints.map((p, i) => p.distanceTo(jPoints[(i + 1) % jPoints.length]));
  const jMove = Math.max(...jPoints.map((p, i) => p.distanceTo(rawJ[i])));

  // The loop must run counterclockwise round the axis (the shell's faces outward): the lower
  // part's last ring then runs the way orientBaseForStitching turned the interface.
  const signedStep = (from, to) => {
    let step = to - from;
    if (step > Math.PI) step -= TWO_PI;
    if (step < -Math.PI) step += TWO_PI;
    return step;
  };
  const jRawAngles = jPoints.map(angleOf);
  let turn = 0;
  for (let i = 0; i < jPoints.length; i++) turn += signedStep(jRawAngles[i], jRawAngles[(i + 1) % jPoints.length]);
  if (turn < Math.PI) return { geometry: null, error: 'smooth loft: J does not run round the implant' };

  // The columns, one profile each: evenly along J from its first point. Not J's own points:
  // they are as uneven as the shell's triangles were, and two columns 0.03 mm apart turn a few
  // micrometres of difference between them into a fold that shows.
  const jArc = loopArc(jPoints);
  const jLength = jArc[jPoints.length];
  const columnCount = Math.max(MIN_COLUMNS, Math.round(jLength / COLUMN_SPACING_MM));
  const columnJ = resampleLoop(jPoints, columnCount, jArc);
  const columnRaw = columnJ.map(angleOf);
  const angles = monotoneAngles(columnRaw);
  let backtracks = 0;
  for (let c = 0; c < columnCount; c++) if (signedStep(columnRaw[c], columnRaw[(c + 1) % columnCount]) <= 0) backtracks++;

  const jSampler = new AngleSampler(jPoints, angleOf);
  const jHeights = smoothByAngle(jPoints.map(heightOf), jRawAngles, 0.15);
  const aboveJ = point => heightOf(point) - jSampler.number(jHeights, angleOf(point));
  const jTangents = tangentsAtJ(positions, triangles, angleOf, aboveJ, axis, radialAt, angles);
  lap('tangents');

  // The margin the profiles go through: the drawn margin (not the rim fitted to it, which is
  // smoothed already: twice smoothed, the corners are cut twice), resampled finely and smoothed
  // along it.
  const drawn = (() => {
    const points = prepared.marginPoints?.length >= 3 ? prepared.marginPoints : rimPoints;
    const open = points.length > 1 && points[0].distanceTo(points[points.length - 1]) < 1e-6 ? points.slice(0, -1) : points;
    return open.filter((p, i) => i === 0 || p.distanceTo(open[i - 1]) > 1e-6);
  })();
  const rimArc = loopArc(drawn);
  const marginFine = resampleLoop(drawn, Math.max(64, Math.round(rimArc[drawn.length] / MARGIN_STEP_MM)), rimArc);
  const margin = smoothTwice(marginFine, MARGIN_SMOOTH_MM);
  const marginSampler = new AngleSampler(margin, angleOf);
  const marginAt = angles.map(angle => marginSampler.vector(margin, angle));
  lap('margin');

  const base = prepareBase(baseGeometry, axis, implantCenter, angleOf);
  if (base.error) return { geometry: null, error: base.error };
  const boneAvoid = param?.boneAvoid > BONE_AVOID_EPSILON ? param.boneAvoid : 0;
  const radialOffset = param?.tissueOffsets?.length
    ? param.tissueOffsets.reduce((sum, offset) => sum + offset.radial, 0) / param.tissueOffsets.length : 0;
  const bottomAt = angles.map(angle => base.sampler.vector(base.points, angle));
  const bottomTangentAt = angles.map(angle => base.sampler.vector(base.tangents, angle).normalize());
  const raisedAt = bottomAt.map((point, c) => point.clone().addScaledVector(bottomTangentAt[c], -boneAvoid));

  // An end direction far off its chord makes a spline loop or wave -- a margin just above a
  // flat seat: leaving the interface straight up, the profile rises and dips again before the
  // margin -- so it is turned toward the chord the further off it is, gradually, so that
  // neighbouring columns agree.
  let guarded = 0;
  const chordward = (direction, chord, length, [low, high]) => {
    const weight = THREE.MathUtils.smoothstep(direction.dot(chord) / length, low, high);
    return { weight, direction: chord.clone().multiplyScalar((1 - weight) / length).addScaledVector(direction, weight).normalize() };
  };
  const towardChord = (direction, chord, length, range) => {
    const turned = chordward(direction, chord, length, range);
    if (turned.weight < 1) guarded++;
    return turned.direction;
  };

  // The margin points move toward a fair profile. Through the margin exactly, a profile takes
  // on the shell's last few tenths of a millimetre: where the shell curls out (or in) just
  // above its rim, the margin sits up to about 0.2 mm off the fair curve from J to the
  // interface, and the profile's slope dips (or peaks) there -- an S-shaped bulge (job
  // e78672772331, an upper incisor, -20 to -30 degrees round the axis). So each column's margin
  // point moves toward the single cubic from J to the interface (the same end directions, no
  // margin) by MARGIN_FAIR_MM * tanh(offset / MARGIN_FAIR_MM): a small offset almost entirely,
  // a large one (a margin far from any fair curve) all but MARGIN_FAIR_MM.
  let fairMove = 0;
  const steps = 48;
  const probe = new THREE.Vector3();
  for (let c = 0; c < columnCount; c++) {
    const from = columnJ[c];
    const to = raisedAt[c];
    const chord = to.clone().sub(from);
    const length = Math.max(chord.length(), 1e-3);
    const d0 = chordward(jTangents[c], chord, length, J_CHORD_BLEND).direction.multiplyScalar(length);
    const d1 = chordward(bottomTangentAt[c], chord, length, BASE_CHORD_BLEND).direction.multiplyScalar(length);
    const m = marginAt[c];
    const off = u => hermite(from, d0, to, d1, u, probe).distanceToSquared(m);
    let best = 0;
    for (let k = 1; k <= steps; k++) if (off(k / steps) < off(best / steps)) best = k;
    let lo = Math.max(0, (best - 1) / steps);
    let hi = Math.min(1, (best + 1) / steps);
    for (let it = 0; it < 24; it++) {
      const a = lo + (hi - lo) / 3;
      const b = hi - (hi - lo) / 3;
      if (off(a) < off(b)) hi = b; else lo = a;
    }
    const offset = m.clone().sub(hermite(from, d0, to, d1, (lo + hi) / 2, probe));
    const distance = offset.length();
    if (distance < 1e-6) continue;
    const move = MARGIN_FAIR_MM * Math.tanh(distance / MARGIN_FAIR_MM);
    marginAt[c] = m.clone().addScaledVector(offset, -move / distance);
    fairMove = Math.max(fairMove, move);
  }

  // One clamped cubic spline per column through J, the margin and the (raised) interface rim,
  // parameterised by chord length: the derivative at the margin that makes the curvature
  // continuous there.
  const marginDerivative = [];
  const spans = [];
  for (let c = 0; c < columnCount; c++) {
    const d0 = marginAt[c].clone().sub(columnJ[c]);
    const d1 = raisedAt[c].clone().sub(marginAt[c]);
    const h0 = Math.max(d0.length(), 1e-3);
    const h1 = Math.max(d1.length(), 1e-3);
    const m0 = towardChord(jTangents[c], d0, h0, J_CHORD_BLEND);
    const m2 = towardChord(bottomTangentAt[c], d1, h1, BASE_CHORD_BLEND);
    const m1 =d0.clone().multiplyScalar(3 / (h0 * h0)).addScaledVector(d1, 3 / (h1 * h1))
      .addScaledVector(m0, -1 / h0).addScaledVector(m2, -1 / h1)
      .divideScalar(2 * (1 / h0 + 1 / h1));
    jTangents[c] = m0;
    bottomTangentAt[c] = m2;
    marginDerivative.push(m1);
    spans.push([h0, h1]);
  }

  // Below the margin the profiles start from a margin (and its derivative) smoothed round the
  // axis -- radius, height, and the derivative's radial / tangential / axial parts against angle,
  // so nothing shrinks -- more the deeper the row.
  const cylinder = (point, angle) => {
    const offset = point.clone().sub(implantCenter);
    return { r: offset.dot(radialAt(angle)), h: offset.dot(axis) };
  };
  const tangential = angle => new THREE.Vector3().crossVectors(axis, radialAt(angle));
  const marginR = marginAt.map((point, c) => cylinder(point, angles[c]).r);
  const marginH = marginAt.map((point, c) => cylinder(point, angles[c]).h);
  const smoothR = smoothByAngle(marginR, angles, DECAY_SIGMA_RAD);
  const smoothH = smoothByAngle(marginH, angles, DECAY_SIGMA_RAD);
  const parts = marginDerivative.map((m, c) => new THREE.Vector3(m.dot(radialAt(angles[c])), m.dot(tangential(angles[c])), m.dot(axis)));
  const smoothParts = smoothByAngle(parts, angles, DECAY_SIGMA_RAD);
  const smoothMargin = angles.map((angle, c) => radialAt(angle).multiplyScalar(smoothR[c])
    .add(implantCenter).addScaledVector(axis, smoothH[c]));
  const smoothDerivative = angles.map((angle, c) => radialAt(angle).multiplyScalar(smoothParts[c].x)
    .addScaledVector(tangential(angle), smoothParts[c].y).addScaledVector(axis, smoothParts[c].z));

  const upperAt = (c, u, target) => hermite(columnJ[c], jTangents[c].clone().multiplyScalar(spans[c][0]),
    marginAt[c], marginDerivative[c].clone().multiplyScalar(spans[c][0]), u, target);
  const top = new THREE.Vector3();
  const topDerivative = new THREE.Vector3();
  const radial = new THREE.Vector3();
  const lowerAt = (c, u, target) => {
    const w = u * u * (3 - 2 * u);
    top.lerpVectors(marginAt[c], smoothMargin[c], w);
    topDerivative.lerpVectors(marginDerivative[c], smoothDerivative[c], w).multiplyScalar(spans[c][1]);
    hermite(top, topDerivative, raisedAt[c], bottomTangentAt[c].clone().multiplyScalar(spans[c][1]), u, target);
    if (radialOffset) target.addScaledVector(radialAt(angles[c], radial), radialOffset * 16 * u * u * (1 - u) * (1 - u));
    return target;
  };

  // Rows at even arc length along each profile; the margin is a row.
  const fine = 48;
  const sampleRows = (evaluate, rows) => {
    const out = [];
    const lengths = [];
    for (let c = 0; c < columnCount; c++) {
      const pts = [];
      const arc = [0];
      for (let k = 0; k <= fine * 2; k++) {
        pts.push(evaluate(c, k / (fine * 2), new THREE.Vector3()));
        if (k) arc.push(arc[k - 1] + pts[k].distanceTo(pts[k - 1]));
      }
      lengths.push(arc[arc.length - 1]);
      out.push({ pts, arc });
    }
    return { profiles: out, lengths };
  };
  const pick = ({ pts, arc }, fraction, target) => {
    const s = fraction * arc[arc.length - 1];
    let k = 1;
    while (k < arc.length - 1 && arc[k] < s) k++;
    const t = arc[k] > arc[k - 1] ? (s - arc[k - 1]) / (arc[k] - arc[k - 1]) : 0;
    return target.lerpVectors(pts[k - 1], pts[k], t);
  };
  lap('profiles');
  const upper = sampleRows(upperAt);
  const lower = sampleRows(lowerAt);
  lap('sample');
  const rowsFor = (lengths, [low, high]) => THREE.MathUtils.clamp(Math.ceil(Math.max(...lengths) / ROW_SPACING_MM), low, high);
  const upperRows = rowsFor(upper.lengths, UPPER_ROWS);
  const lowerRows = rowsFor(lower.lengths, LOWER_ROWS);
  const collarRows = boneAvoid ? Math.max(1, Math.ceil(boneAvoid / COLLAR_ROW_MM)) : 0;

  // ---- vertices: the cut shell, then ring after ring below J, then the interface rim ----
  const ringStarts = [];
  const point = new THREE.Vector3();
  const pushRing = pointAt => {
    ringStarts.push(positions.length / 3);
    for (let c = 0; c < columnCount; c++) {
      pointAt(c, point);
      positions.push(point.x, point.y, point.z);
    }
  };
  for (let row = 1; row <= upperRows; row++) pushRing((c, target) => pick(upper.profiles[c], row / upperRows, target));
  for (let row = 1; row < lowerRows; row++) pushRing((c, target) => pick(lower.profiles[c], row / lowerRows, target));
  if (collarRows) {
    pushRing((c, target) => target.copy(raisedAt[c]));
    for (let row = 1; row < collarRows; row++) pushRing((c, target) => target.lerpVectors(raisedAt[c], bottomAt[c], row / collarRows));
  }

  // The interface rim: its own vertices plus one under each column (unless one of its
  // vertices is already there), by angle from the first column's.
  const start = angles[0];
  const bottomRing = base.points.map((p, rim) => {
    const index = positions.length / 3;
    positions.push(p.x, p.y, p.z);
    return { index, angle: wrapFrom(angleOf(p), start), point: p, rim };
  });
  const added = [];
  for (let c = 0; c < columnCount; c++) {
    const p = bottomAt[c];
    if (base.points.some(q => q.distanceToSquared(p) < BASE_SNAP_MM * BASE_SNAP_MM)) continue;
    if (added.some(item => item.point.distanceToSquared(p) < 1e-6)) continue;
    const index = positions.length / 3;
    positions.push(p.x, p.y, p.z);
    added.push({ index, angle: wrapFrom(angles[c], start), point: p });
  }
  const bottom = [...bottomRing, ...added].sort((a, b) => a.angle - b.angle);
  const conformedBase = insertOnRim(base.geometry, base.loop, bottom);
  base.geometry.dispose();

  // ---- triangles: J's own points to the first row by their place along J, then quads between
  // rows (shorter diagonal), then the last row to the interface rim by angle ----
  const ringIndex = ring => Array.from({ length: columnCount }, (_, c) => ringStarts[ring] + c);
  const at = vertex => point.set(positions[vertex * 3], positions[vertex * 3 + 1], positions[vertex * 3 + 2]).clone();
  const laceGrid = (U, L) => {
    for (let c = 0; c < columnCount; c++) {
      const c1 = (c + 1) % columnCount;
      if (at(U[c]).distanceToSquared(at(L[c1])) <= at(U[c1]).distanceToSquared(at(L[c]))) {
        triangles.push(U[c1], U[c], L[c1], U[c], L[c], L[c1]);
      } else {
        triangles.push(U[c1], U[c], L[c], U[c1], L[c], L[c1]);
      }
    }
  };
  laceByAngle(
    loop.map((index, i) => ({ index, angle: (TWO_PI * jArc[i]) / jLength })),
    ringIndex(0).map((index, c) => ({ index, angle: (TWO_PI * c) / columnCount })),
    triangles,
  );
  for (let ring = 0; ring < ringStarts.length - 1; ring++) laceGrid(ringIndex(ring), ringIndex(ring + 1));
  const last = ringIndex(ringStarts.length - 1).map((index, c) => ({ index, angle: wrapFrom(angles[c], start) }));
  // The first column sits at `start`; keep the ring increasing from there.
  last.sort((a, b) => a.angle - b.angle);
  laceByAngle(last, bottom, triangles);
  lap('mesh');

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(triangles);
  const checked = validateOpenShell(geometry, 1);
  if (checked.error) {
    geometry.dispose();
    conformedBase?.dispose();
    return { geometry: null, error: `smooth loft: ${checked.error}` };
  }
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();

  lap('validate');

  // How far the margin row is from the drawn margin: its segments near each column's angle.
  let marginOff = 0;
  const segment = new THREE.Line3();
  const closest = new THREE.Vector3();
  const drawnSampler = new AngleSampler(drawn, angleOf);
  const drawnCount = drawn.length;
  const drawnReach = Math.min(drawnCount, 24);
  marginAt.forEach((m, c) => {
    const { i0 } = drawnSampler.locate(angles[c]);
    let best = Infinity;
    for (let k = -drawnReach; k <= drawnReach; k++) {
      const i = (((i0 + k) % drawnCount) + drawnCount) % drawnCount;
      segment.set(drawn[i], drawn[(i + 1) % drawnCount]);
      best = Math.min(best, segment.closestPointToPoint(m, true, closest).distanceTo(m));
    }
    marginOff = Math.max(marginOff, best);
  });
  lap('done');

  return {
    geometry,
    base: conformedBase,
    record: {
      columns: columnCount,
      rows: upperRows + lowerRows + collarRows,
      j_height_mm: J_HEIGHT_MM,
      margin_off_mm: marginOff,
      margin_fair_mm: fairMove,
      guarded,
      j_edge_mm: [Math.min(...jEdges), Math.max(...jEdges)],
      j_move_mm: jMove,
      j_held: held,
      j_backtracks: backtracks,
      timings,
      ms: performance.now() - startedAt,
    },
  };
};

export { buildSmoothAbutmentGeometry, J_HEIGHT_MM };
