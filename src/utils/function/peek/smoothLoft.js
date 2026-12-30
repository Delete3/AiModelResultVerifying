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
 *      with bone avoidance enters the collar's top along it (straight up the implant axis), with the curvature
 *      continuous at the margin -- the least-bending curve through them. An end direction far
 *      off its chord is turned toward the chord, gradually. Without bone avoidance the end is
 *      free: the profile meets the interface's rim at whatever slope it comes in with, not
 *      bending there (a corner with the interface, no concave flare into its wall; QC
 *      2026-12-08).
 *   4. Rows about ROW_SPACING_MM apart along each profile. Below the margin, the margin's
 *      detail fades toward the interface: the profiles start from a margin smoothed round the
 *      implant axis (radius and height against angle, so the rings do not shrink) more and
 *      more with the depth.
 *   5. The interface's rim gets a point under every column (buildPeekLower conforms the
 *      interface to them), so the last row does not fan out either.
 * The tissue controls (radial offset, bone avoidance) act on the part below the margin as in
 * AbutmentLoft, except that the bone avoidance collar rises straight up the implant axis, as its
 * label says, not along the interface's wall (AbutmentLoft's: a 1-Piece interface's rim slopes
 * out, 22 degrees on the Straumann RC one, and the collar sloped with it; user 2026-12-10); an outward offset's waist at the margin is then filled, up onto the shell
 * (waistFill), unless param.waistFill is false.
 *
 * fromRim (the custom abutment, 「支台齒」 step 6): the shell is a stump whose edge is its shoulder,
 * standing on the margin, so nothing is cut: its rim is J and the margin both, kept where it is
 * (evened out, not smoothed or drawn toward a fair curve: the crown seats on it). Each profile is
 * then one cubic from the rim, leaving it down the implant axis (as AbutmentLoft does it on a
 * stump: along the shoulder it would flare out first), to the interface, the end free or along
 * the wall as above; the rows, the fading margin and the interface rim as above; no waist fill
 * (there is no wall above the margin to fill up to). An inward offset bends the whole profile in
 * from the rim, one curve, not an S (inwardShare). With param.autoInset each side goes in by itself
 * as far as makes it straight (AUTO_INSET_MM), and the uniform offset counts from there.
 *
 * smoothEmergenceRows: the same profiles as fromRim from a ring of column tops the caller gives
 * (AIrDesign's custom abutment, which builds its stump, margin plane and screw channel itself),
 * returned as rows of points for the caller to lace into its own mesh. Both go through
 * loftColumns, the profiles below the columns' tops.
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
// A stump's rim (fromRim), smoothed along its length this much (Gaussian sigma).
const RIM_SMOOTH_MM = 0.1;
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
 * The radial offset's share along the lower part (u from the margin): 0 at both ends, 1 at
 * u = 0.5, level there and at the margin. AbutmentLoft's 16u²(1-u)² also leaves the interface
 * level -- an outward offset then flares concavely into it. With a free end (no bone
 * avoidance) an outward offset's lower half is instead 1 - 8/3 (u - 1/2) + (1 - 16(1-u)⁴)/3:
 * the same value, slope and curvature at the middle, bending less and less down to none at
 * the interface, which it meets at a slope.
 */
/** A free end at most this far off the interface's wall (degrees; see buildSmoothAbutmentGeometry). */
const FREE_END_MAX_DEG = 75;
/**
 * Room below the margin (QC 2026-12-15, U-13: an implant shallow on the labial side, or tilted):
 * where the margin is barely above the interface's rim (or below it), the profile there is short
 * and almost level. A cubic whose ends both point down then loops, and the radial offset moves
 * its points along it rather than out -- the surface folds over. Room = how far the margin
 * stands above the profile's end, along the implant axis. Only columns with less than
 * ROOM_FULL_MM are looked at:
 *   - each must go on along its chord (margin to end) all the way down (back by at most
 *     MONOTONE_TOL_MM over MONOTONE_SAMPLES points) without the offset; one that goes back is
 *     bent toward the straight line from its margin to its end, the least that does
 *     (ROOM_BEND_STEPS halvings), the bends spread round the axis as a Gaussian envelope (sigma
 *     ROOM_BEND_COLUMNS columns) so that neighbouring columns agree;
 *   - the offset, and the waist fill it brings, count in full from ROOM_FULL_MM of room
 *     (smoothed round the axis, ROOM_SIGMA_RAD), not at all below ROOM_NONE_MM: there is no gum
 *     there for it to hold out. A column whose profile still goes back with it gets less
 *     (halved, at most ROOM_BEND_STEPS times; spread as the bends).
 * With room enough all round nothing changes.
 */
const ROOM_NONE_MM = 0.3;
const ROOM_FULL_MM = 0.8;
const ROOM_SIGMA_RAD = 0.1;
const MONOTONE_TOL_MM = 1e-3;
const MONOTONE_SAMPLES = 64;
const ROOM_BEND_STEPS = 8;
const ROOM_BEND_COLUMNS = 6;
const offsetShare = (u, freeEnd) => (freeEnd && u > 0.5
  ? 1 - (8 / 3) * (u - 0.5) + (1 - 16 * (1 - u) ** 4) / 3
  : 16 * u * u * (1 - u) * (1 - u));
/**
 * An inward offset on a stump's rim (fromRim). The profile without it is one arc, bulging out: it
 * leaves the rim down the axis and turns in to the interface. offsetShare, level at the rim, kept
 * it going down there first, then in, then down again -- an S from the side (QC 2026-12-24). The
 * rim is an edge already (the shoulder meets it), so nothing has to leave it level: the share is
 * the profile's own cubic instead, and a larger inward offset flattens the arc to a straight line
 * and then bends it the other way, a single curve all along:
 *   - a free end: the profile is its chord plus u(1-u)(2-u)/2 times one vector (no curvature at
 *     u = 1), so the share is that cubic, 1 at u = 0.5;
 *   - up a bone avoidance collar: 8u(1-u)², which leaves the end along the collar.
 * How far in a column can go before it comes back out on the way down, a neck narrower than the
 * interface: until its end is level with the axis (free), or no longer bends in to the collar.
 * INWARD_END is what the share adds there (its slope, or its second derivative, at u = 1); the
 * limits are smoothed round the axis (ROOM_SIGMA_RAD).
 */
const inwardShare = (u, freeEnd) => (freeEnd ? u * (1 - u) * (2 - u) / 0.375 : 8 * u * (1 - u) * (1 - u));
const INWARD_END = { free: -1 / 0.375, collar: 16 };
/**
 * The automatic inset (param.autoInset, a stump's rim only). Leaving the rim down the axis, the
 * profile bulges out over the straight line to the interface, the more the wider the rim is than
 * the interface: 0.88 mm out at mid-height on a lower first molar with the old default, 0.5 out
 * (QC 2026-12-29: make it straight, or a little in). So each column goes in by its own bulge at
 * mid-height, and by this much at least -- what QC's two came to by hand, 0.3 and 0.4 -- within
 * inwardShare's limits; param.tissueOffsets' mean is added to it. On 24 teeth the side is off the
 * straight line by 0.17 mm at most (0.3 in all round: 0.41, on the wide molars). Up a bone
 * avoidance collar both ends are upright and the profile crosses its chord at mid-height, so
 * there it is this much, all round.
 */
const AUTO_INSET_MM = 0.3;
/** The record says so when a column goes in less than asked by more than this (mm). */
const INWARD_SHORT_MM = 0.05;
/**
 * The outward offset's waist fill (see waistFill): the shell's section is taken this far above
 * J (mm), its outermost point every WAIST_SECTION_BIN_MM of height. Below WAIST_FILL_MIN_MM of
 * offset nothing is filled.
 */
const WAIST_TOP_MM = 5;
const WAIST_FILL_MIN_MM = 1e-3;
/** An offset this small fills only part of the way (smoothstep from 0). */
const WAIST_FILL_RAMP_MM = 0.3;
/** Along the lower part (u from the margin): filled above the first, not below the second. */
const WAIST_LOWER_SPAN = [0.4, 0.6];
const WAIST_SECTION_BIN_MM = 0.02;
/** The shell's section is followed up from J while the next point is within this (mm, plus 1.5 x its rise). */
const WAIST_CHAIN_GAP_MM = 0.3;
/**
 * Turns of the hull (degrees): fully along the bridge up to the first, not past the second. The
 * fill goes on up the hull by how far it has turned from the bridge, and blends back below a
 * corner where it stops (by its turn) over WAIST_TAPER_MM of the profile.
 */
const WAIST_TANGENT_DEG = [4, 12];
const WAIST_TAPER_MM = 1;
/** A shell vertex this far off the wall's section (by radius at its height, mm) moves fully, past the second not at all. */
const WAIST_WALL_MM = [0.15, 0.4];
/**
 * A point that goes onto the bridge keeps at least this share of its spacing along the profile
 * there (where the profile goes back along the line): below J (the lower part above the bulge),
 * and on the shell (little: its vertices go to their nearest points).
 */
const WAIST_ORDER_SHARE = [0.5, 0.1];
/**
 * The fill's bow (QC 12-07: "like an elastic strip"): the bridge is a cubic Hermite with the
 * profile's own directions at both ends, not a straight line. Its bottom end goes down the bulge
 * from the bridge until the profile there has turned WAIST_BOW_START_DEG from the line to the
 * fill's top (at most WAIST_BOW_BELOW_MM of the profile), so the bulge's top rounds into it; its
 * top end is the fill's top, on the shell. The top's direction is kept within WAIST_BOW_MAX_DEG
 * of the chord; both only bow out. The end tangents are WAIST_BOW_TENSION x the chord.
 */
const WAIST_BOW_START_DEG = 30;
const WAIST_BOW_BELOW_MM = 0.8;
const WAIST_BOW_MAX_DEG = 40;
const WAIST_BOW_TENSION = 1;
/**
 * The bow takes over from the straight line's fill with the waist under it (in full from this
 * depth inside the chord, mm), and stands out of the chord at most WAIST_BOW_PER_OFFSET of the
 * offset (as much of it again past the line, at most).
 */
const WAIST_BOW_DEPTH_MM = 0.4;
const WAIST_BOW_PER_OFFSET = 0.5;
const WAIST_BOW_SAMPLES = 48;
/** The bow may leave the profile below J at most this far outside it (mm); its bottom end goes up by halves this many times to clear it. */
const WAIST_BOW_CLEAR_MM = 0.02;
const WAIST_BOW_CLEAR_STEPS = 6;
/** An end's direction along the profile: between the points this far either side (mm). */
const WAIST_BOW_DIRECTION_MM = 0.15;
/**
 * The bows' tops (where they meet the shell), the shell's direction there and the bows' size are
 * smoothed round the columns: Gaussian, sigma in columns (about 0.08 mm each along J). The bottom
 * end is each column's own (the bow must leave the lower part along it), above where the straight
 * fill's blend into the lower part stops (WAIST_LOWER_SPAN[1]).
 */
const WAIST_BOW_SMOOTH_COLUMNS = 6;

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
 * The prepared shell as it is (a stump: nothing cut), as cutShell gives its part above J: the
 * arrays and its open boundary, in the order of its triangles' edges.
 * @returns {{ positions: number[], triangles: number[], loop: number[] } | { error: string }}
 */
const wholeShell = crown => {
  const positions = Array.from(crown.getAttribute('position').array);
  const triangles = Array.from(crown.index.array);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(triangles);
  const loops = extractBoundaryLoops(geometry);
  geometry.dispose();
  if (loops.length !== 1) return { error: `smooth loft: the stump has ${loops.length} open boundaries` };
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

/** The indices of a profile's points on its hull's outer side (largest r), by height. */
const outerHull = (hs, rs, order) => {
  const stack = [];
  for (const i of order) {
    while (stack.length >= 2) {
      const o = stack[stack.length - 2];
      const a = stack[stack.length - 1];
      if ((hs[a] - hs[o]) * (rs[i] - rs[o]) - (rs[a] - rs[o]) * (hs[i] - hs[o]) >= 0) stack.pop();
      else break;
    }
    stack.push(i);
  }
  return stack;
};

/**
 * Each column's section of the shell above J (a half-plane through the axis at the column's
 * angle), as heights and radii against the axis, the outermost point every WAIST_SECTION_BIN_MM
 * of height, from just above J to WAIST_TOP_MM above it.
 */
const shellSections = ({ positions, triangles, center, axis, angles, radialAt, columnJ }) => {
  const count = angles.length;
  const start = angles[0];
  const radial = angles.map(angle => radialAt(angle));
  const normal = radial.map(r => new THREE.Vector3().crossVectors(axis, r));
  const jHeight = columnJ.map(p => p.clone().sub(center).dot(axis));
  const low = Math.min(...jHeight);
  const high = Math.max(...jHeight) + WAIST_TOP_MM;
  const vertexCount = positions.length / 3;
  const height = new Float64Array(vertexCount);
  const angle = new Float64Array(vertexCount);
  const offset = new THREE.Vector3();
  const u = radial[0];
  const v = new THREE.Vector3().crossVectors(axis, u);
  for (let i = 0; i < vertexCount; i++) {
    offset.set(positions[i * 3] - center.x, positions[i * 3 + 1] - center.y, positions[i * 3 + 2] - center.z);
    height[i] = offset.dot(axis);
    angle[i] = start + Math.atan2(offset.dot(v), offset.dot(u));
  }
  // the first column at or after an angle (unwrapped from start)
  const firstFrom = a => {
    let lo = 0;
    let hi = count;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (angles[mid] < a) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const bins = angles.map(() => new Map());
  const p = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const s = [0, 0, 0];
  const hit = new THREE.Vector3();
  for (let t = 0; t < triangles.length; t += 3) {
    const a = triangles[t];
    const b = triangles[t + 1];
    const c = triangles[t + 2];
    if (Math.max(height[a], height[b], height[c]) < low || Math.min(height[a], height[b], height[c]) > high) continue;
    const db = wrapFrom(angle[b] - angle[a], -Math.PI);
    const dc = wrapFrom(angle[c] - angle[a], -Math.PI);
    const span = Math.max(0, db, dc) - Math.min(0, db, dc);
    if (span > 0.5) continue;
    const from = wrapFrom(angle[a] + Math.min(0, db, dc), start);
    [a, b, c].forEach((vertex, k) => p[k].set(positions[vertex * 3], positions[vertex * 3 + 1], positions[vertex * 3 + 2]));
    for (let step = 0, column = firstFrom(from); step < count; step++, column++) {
      const wrapped = column >= count;
      const col = column % count;
      if (angles[col] + (wrapped ? TWO_PI : 0) > from + span) break;
      for (let k = 0; k < 3; k++) s[k] = offset.subVectors(p[k], center).dot(normal[col]);
      for (let k = 0; k < 3; k++) {
        const k1 = (k + 1) % 3;
        if ((s[k] < 0) === (s[k1] < 0)) continue;
        hit.lerpVectors(p[k], p[k1], s[k] / (s[k] - s[k1])).sub(center);
        const r = hit.dot(radial[col]);
        const h = hit.dot(axis);
        if (r <= 0 || h <= jHeight[col] + 0.01 || h > jHeight[col] + WAIST_TOP_MM) continue;
        const bin = Math.floor(h / WAIST_SECTION_BIN_MM);
        const kept = bins[col].get(bin);
        if (!kept || kept.r < r) bins[col].set(bin, { h, r });
      }
    }
  }
  return bins.map(map => [...map.values()].sort((x, y) => x.h - y.h));
};

/**
 * The tissue controls' outward offset bulges the emergence below the margin (AbutmentLoft's
 * eight control points, 16 u^2 (1-u)^2 here) and leaves the margin and the shell where they
 * were: the profile goes in at the margin and out again below it (QC 12-03; at +1 mm the margin
 * sat 0.6 mm inside the line from the bulge to the crown, on 22 shells). So in each column's
 * profile -- the lower part, the upper part and the shell's section up to WAIST_TOP_MM above J,
 * in the plane through the axis (radius, height) -- the stretch under the outer hull's edges
 * that bridge the margin goes onto the hull: from the bulge's flank (or anywhere above its
 * middle) to a point on the shell, a straight line tangent to both. The fill goes on up the
 * hull while the hull keeps the bridge's direction (WAIST_TANGENT_DEG), so that a hull vertex
 * one column has and the next does not changes nothing; a hollow higher up that the hull turns
 * to cross (a lingual fossa) stays, and below the bulge's middle nothing changes.
 * A point moves to the nearest point of its hull edge, so a point already on it stays (by arc
 * length it would slide along the line, by as much as the stretch's length changes from one
 * column to the next: folds), kept in order along it with some of its spacing along the
 * profile (where the margin is barely above a flat seat the lower part runs out almost level,
 * back along the line; WAIST_ORDER_SHARE). Below a corner of the hull where the fill stops, and below the window's top,
 * it blends back over WAIST_TAPER_MM; a small offset moves the points only part of the way
 * (WAIST_FILL_RAMP_MM), so the fill grows from nothing.
 * With `bow` (the default; QC 12-07: "like an elastic strip") the bridge is a curve instead of
 * the straight line, so neither end has a corner: from a little way down the bulge, along the
 * profile there, to the fill's top, along the shell there (WAIST_BOW_*). It stands out of the
 * straight line by at most half the offset; a shallow waist takes some of the straight fill.
 * Each column's top, the shell's direction there and the bow's size are smoothed round the
 * columns first, then the points go straight out from the chord onto the curve.
 * On 23 shells at +0.5 to +3 mm: the waist 0.6 mm -> under 0.05 mm, the profile's dip 81 -> under
 * 5 degrees, no fold; the remaining creases (up to 80 degrees) are the bulge's own top where the
 * emergence is a few tenths of a millimetre tall (without the fill: folds of 136-158 degrees).
 * The lower and upper parts' samples move in place (their arc lengths redone, so the rows stay
 * even); displaceShell moves a shell vertex as the two columns either side of it, by angle.
 * @returns {{ displaceShell: (point: THREE.Vector3) => boolean, record: object }}
 */
const waistFill = ({ upper, lower, radialOffset, sections, angles, center, axis, angleOf, rimHeightAt, bow = true }) => {
  const count = angles.length;
  const offset = new THREE.Vector3();
  const radial = new THREE.Vector3();
  // radius and height against the axis, and the radial direction (into `radial`)
  const cyl = point => {
    offset.subVectors(point, center);
    const h = offset.dot(axis);
    radial.copy(offset).addScaledVector(axis, -h);
    const r = radial.length();
    if (r > 1e-9) radial.divideScalar(r);
    return { h, r };
  };
  const share = THREE.MathUtils.smoothstep(radialOffset, 0, WAIST_FILL_RAMP_MM);
  const tables = [];
  let most = 0;
  let top = 0;
  let atMargin = 0;
  let corner = 0;
  let tapered = 0;
  let bowMost = 0;
  let bowOutside = 0;
  const states = new Array(count);
  for (let c = 0; c < count; c++) {
    // bottom to top: the lower part from the interface, the upper part from the margin, the shell
    const hs = [];
    const rs = [];
    const lowerPts = lower.profiles[c].pts;
    const last = lowerPts.length - 1;
    for (let k = last; k >= 0; k--) {
      const { h, r } = cyl(lowerPts[k]);
      hs.push(h);
      rs.push(r);
    }
    const marginIndex = last;
    const middleIndex = Math.round(last * (1 - (WAIST_LOWER_SPAN[0] + WAIST_LOWER_SPAN[1]) / 2));
    const upperPts = upper.profiles[c].pts;
    for (let k = upperPts.length - 2; k >= 0; k--) {
      const { h, r } = cyl(upperPts[k]);
      hs.push(h);
      rs.push(r);
    }
    const jIndex = hs.length - 1;
    // the shell's section from J up, as one chain: a point too far off the last one kept is
    // another part of the shell the half-plane cuts (near the axis, or over the top)
    let lastH = hs[jIndex];
    let lastR = rs[jIndex];
    for (const { h, r } of sections[c]) {
      if (h - lastH > WAIST_CHAIN_GAP_MM) break;
      if (Math.abs(r - lastR) > WAIST_CHAIN_GAP_MM + 1.5 * (h - lastH)) continue;
      hs.push(h);
      rs.push(r);
      lastH = h;
      lastR = r;
    }
    const n = hs.length;
    const order = hs.map((_, i) => i).sort((a, b) => hs[a] - hs[b] || rs[a] - rs[b]);
    const hull = outerHull(hs, rs, order);
    // the hull's run that bridges the margin: its edges that start at or below the margin and
    // end above the bulge's middle (by place along the profile)
    let first = -1;
    let end = -1;
    for (let k = 0; k + 1 < hull.length; k++) {
      const lo = Math.min(hull[k], hull[k + 1]);
      const hi = Math.max(hull[k], hull[k + 1]);
      if (lo <= marginIndex && hi > middleIndex) {
        if (first < 0) first = k;
        end = k + 1;
      }
    }
    const dh = new Float64Array(n);
    const dr = new Float64Array(n);
    let raw = null;
    let finish = null;
    if (first >= 0) {
      // arc length along the profile, for the blends
      const arc = new Float64Array(n);
      for (let i = 1; i < n; i++) arc[i] = arc[i - 1] + Math.hypot(hs[i] - hs[i - 1], rs[i] - rs[i - 1]);
      const direction = (i, j) => Math.atan2(rs[j] - rs[i], hs[j] - hs[i]);
      const between = (a1, a2) => {
        let d = Math.abs(a2 - a1);
        if (d > Math.PI) d = TWO_PI - d;
        return THREE.MathUtils.radToDeg(d);
      };
      const turn = (i, j, k) => between(direction(i, j), direction(j, k));
      // the next hull vertex at least 0.2 mm on (the profile's own samples are too close for a
      // direction), by place on the hull
      const away = (k, step) => {
        for (let j = k + step; j >= 0 && j < hull.length; j += step) {
          if (Math.hypot(hs[hull[j]] - hs[hull[k]], rs[hull[j]] - rs[hull[k]]) >= 0.2) return j;
        }
        return -1;
      };
      for (let k = first + 1; k < end; k++) {
        const before = Math.hypot(hs[hull[k]] - hs[hull[k - 1]], rs[hull[k]] - rs[hull[k - 1]]);
        const after = Math.hypot(hs[hull[k + 1]] - hs[hull[k]], rs[hull[k + 1]] - rs[hull[k]]);
        if (before > 0.2 && after > 0.2) corner = Math.max(corner, turn(hull[k - 1], hull[k], hull[k + 1]));
      }
      // the run goes on up the hull while the hull keeps the bridge's direction: an edge fills
      // by how far it has turned from it (fully up to WAIST_TANGENT_DEG[0], not past [1]), so a
      // vertex that only just makes the hull (a neighbouring column's bridge runs past it)
      // changes nothing
      const edgeWeight = new Float64Array(hull.length);
      for (let k = first; k < end; k++) edgeWeight[k] = 1;
      const back = away(end, -1);
      const reference = direction(hull[back < first ? first : back], hull[end]);
      let reach = end;
      for (let k = end, w = 1; k + 1 < hull.length; k++) {
        const ahead = away(k, 1);
        const bent = between(reference, direction(hull[k], hull[ahead < 0 ? hull.length - 1 : ahead]));
        w = Math.min(w, 1 - THREE.MathUtils.smoothstep(bent, WAIST_TANGENT_DEG[0], WAIST_TANGENT_DEG[1]));
        if (w < 1e-3) break;
        edgeWeight[k] = w;
        reach = k + 1;
      }
      const placeOnHull = new Map();
      for (let k = first; k <= reach; k++) placeOnHull.set(hull[k], k);
      const stops = hull.slice(first, reach + 1).sort((x, y) => x - y);
      const from = stops[0];
      const to = stops[stops.length - 1];
      // each point's share by the edge over it (a vertex of the run between two edges: the lesser;
      // on a straight bridge it stays anyway, under the bow it moves too)
      const weight = new Float64Array(n);
      let lastWeight = 1;
      for (let k = 0; k + 1 < stops.length; k++) {
        const p0 = placeOnHull.get(stops[k]);
        const p1 = placeOnHull.get(stops[k + 1]);
        let w = 1;
        for (let e = Math.min(p0, p1); e < Math.max(p0, p1); e++) w = Math.min(w, edgeWeight[e]);
        for (let i = stops[k] + 1; i < stops[k + 1]; i++) weight[i] = w;
        if (k > 0) weight[stops[k]] = Math.min(lastWeight, w);
        lastWeight = w;
      }
      // where the fill stops at a corner of the hull (it turns there, against its vertices at
      // least 0.2 mm either side; past the window's top it stops for good), the fill blends
      // back below it over WAIST_TAPER_MM of the profile, by how much stops there: no crease.
      // Where the hull curves on smoothly, nothing: the profile is on it there anyway.
      const creases = [];
      for (let k = first + 1; k <= reach; k++) {
        const drop = edgeWeight[k - 1] - (k < reach ? edgeWeight[k] : 0);
        if (drop < 1e-3) continue;
        const behind = away(k, -1);
        const ahead = away(k, 1);
        const sharp = ahead < 0 ? 1
          : THREE.MathUtils.smoothstep(turn(hull[behind < 0 ? 0 : behind], hull[k], hull[ahead]), WAIST_TANGENT_DEG[0], WAIST_TANGENT_DEG[1]);
        if (drop * sharp > 1e-3) creases.push({ at: arc[hull[k]], strength: drop * sharp });
      }
      const blended = Float64Array.from(weight);
      let kept = 1;
      for (let i = from + 1; i < to; i++) {
        for (const { at, strength } of creases) {
          const ahead = at - arc[i];
          if (ahead <= 0 || ahead >= WAIST_TAPER_MM) continue;
          blended[i] *= 1 - strength * (1 - THREE.MathUtils.smoothstep(ahead / WAIST_TAPER_MM, 0, 1));
        }
        if (weight[i] > 1e-3) kept = Math.min(kept, blended[i] / weight[i]);
      }
      // the run's bottom end above the bulge's middle (the bulge is not on the hull) blends
      // back too, by the hull's turn there
      const below = away(first, -1);
      const blendBottom = from <= middleIndex ? 0
        : below < 0 ? 1 : THREE.MathUtils.smoothstep(turn(hull[below], hull[first], hull[first + 1]), WAIST_TANGENT_DEG[0], WAIST_TANGENT_DEG[1]);
      if (kept < 0.5 || blendBottom > 0.5) tapered++;
      // each stretch of the profile between two of the run's vertices (by place along it) goes
      // onto the straight line between them: to the nearest point, so that a point already on
      // the line stays (by arc length it would slide along it, by how long the stretch is, and
      // that jumps where a neighbouring column's run ends elsewhere), kept in order with some of
      // its spacing along the profile, so that it cannot fold over where the profile runs in
      // almost level (the lower part over a flat seat goes back along the line)
      const place = new Float64Array(n);
      // in order from place[from] to place[to] (both kept), each step at least its share of the
      // spacing along the profile, scaled down to fit
      const keepInOrder = (from, to, lineLength, nearest) => {
        const spacing = from >= jIndex ? WAIST_ORDER_SHARE[1] : WAIST_ORDER_SHARE[0];
        const span = place[to] - place[from];
        const room = spacing * (arc[to] - arc[from]);
        const scale = lineLength > 1e-9 && room > 1e-9 ? Math.min(1 / lineLength, (0.9 * span) / room) : 0;
        const gap = i => spacing * (arc[i] - arc[i - 1]) * scale;
        for (let i = from + 1; i < to; i++) place[i] = Math.max(nearest(i), place[i - 1] + gap(i));
        for (let i = to - 1; i > from; i--) place[i] = Math.min(place[i], place[i + 1] - gap(i + 1));
      };
      // the bow: one cubic Hermite from down the bulge to the run's top, with the profile's
      // directions at both ends. Its ends and directions are taken here and smoothed round the
      // columns (a column's top and the shell's direction there are noisy: the shell between two
      // columns follows both, and would zigzag), then finish lays the points on it
      if (bow) {
        // the bow's bottom stays above where the straight line's blend into the lower part has
        // stopped (WAIST_LOWER_SPAN[1] of it below the margin): the run's bottom can jump
        // between columns from the bulge to the interface (where that one flares out), and the
        // bow, laid out without that blend, would jump with it
        const floor = Math.ceil(last * (1 - WAIST_LOWER_SPAN[1]));
        const start = Math.max(from, floor);
        const across = direction(start, to);
        let s0 = start;
        while (s0 > floor && arc[start] - arc[s0 - 1] <= WAIST_BOW_BELOW_MM && between(across, direction(s0 - 1, s0)) < WAIST_BOW_START_DEG) s0--;
        // the point of the profile about d (mm, signed) along it from i
        const along = (i, d) => {
          let j = i;
          if (d > 0) while (j + 1 < n && arc[j] - arc[i] < d) j++;
          else while (j > 0 && arc[i] - arc[j] < -d) j--;
          return j;
        };
        const angleOfStep = (i, j) => (i === j ? null : Math.atan2(rs[j] - rs[i], hs[j] - hs[i]));
        const dirS = angleOfStep(along(s0, -WAIST_BOW_DIRECTION_MM), along(s0, WAIST_BOW_DIRECTION_MM));
        const dirT = to + 1 < n ? angleOfStep(to, along(to, 2 * WAIST_BOW_DIRECTION_MM)) : angleOfStep(along(to, -2 * WAIST_BOW_DIRECTION_MM), to);
        const chordH = hs[to] - hs[s0];
        const chordR = rs[to] - rs[s0];
        const chord = Math.hypot(chordH, chordR);
        if (chord > 1e-6 && dirS !== null && dirT !== null) {
          // how far the profile is inside the chord: the bow grows with the waist
          let depth = 0;
          for (let i = s0 + 1; i < to; i++) depth = Math.max(depth, (chordR * (hs[i] - hs[s0]) - chordH * (rs[i] - rs[s0])) / chord);
          raw = { bottom: arc[jIndex] - arc[s0], top: arc[to] - arc[jIndex], dirS, dirT, scale: THREE.MathUtils.smoothstep(depth, 0, WAIST_BOW_DEPTH_MM) };
          // the profile's point nearest an arc length
          const atArc = target => {
            let lo = 0;
            let hi = n - 1;
            while (hi - lo > 1) {
              const mid = (lo + hi) >> 1;
              if (arc[mid] <= target) lo = mid;
              else hi = mid;
            }
            return target - arc[lo] < arc[hi] - target ? lo : hi;
          };
          finish = ({ top: topArc, dirT: tDir, scale }) => {
            const t0 = THREE.MathUtils.clamp(atArc(arc[jIndex] + topArc), jIndex + 1, n - 1);
            // down the bulge from the run's bottom until the profile (each step's direction, at its
            // middle) has turned WAIST_BOW_START_DEG from the line to the (smoothed) top: there,
            // between samples, the bow leaves the profile along it (a sample's own direction
            // would jump by the bulge's turn over a step from one column to the next)
            const across = direction(start, t0);
            let bottomArc = arc[start] - WAIST_BOW_BELOW_MM;
            let lastArc = arc[start];
            let lastTurn = 0;
            for (let i = start; i > 0; i--) {
              const middle = (arc[i - 1] + arc[i]) / 2;
              if (middle < arc[start] - WAIST_BOW_BELOW_MM) break;
              const turned = between(across, direction(i - 1, i));
              if (turned >= WAIST_BOW_START_DEG) {
                const f = turned > lastTurn ? (WAIST_BOW_START_DEG - lastTurn) / (turned - lastTurn) : 0;
                bottomArc = lastArc + (middle - lastArc) * f;
                break;
              }
              lastArc = middle;
              lastTurn = turned;
            }
            bottomArc = Math.max(bottomArc, arc[floor]);
            // the profile's point at an arc length (interpolated)
            const pointAt = target => {
              let lo = 0;
              let hi = n - 1;
              while (hi - lo > 1) {
                const mid = (lo + hi) >> 1;
                if (arc[mid] <= target) lo = mid;
                else hi = mid;
              }
              const span = arc[hi] - arc[lo];
              const t = span > 1e-12 ? THREE.MathUtils.clamp((target - arc[lo]) / span, 0, 1) : 0;
              return [hs[lo] + (hs[hi] - hs[lo]) * t, rs[lo] + (rs[hi] - rs[lo]) * t, lo];
            };
          // the bow from a bottom end (an arc length along the profile) to the top
          const curveFrom = from_ => {
            const [hS, rS, b0] = pointAt(from_);
            const [h1, r1] = pointAt(from_ - WAIST_BOW_DIRECTION_MM);
            const [h2, r2] = pointAt(from_ + WAIST_BOW_DIRECTION_MM);
            if (Math.hypot(h2 - h1, r2 - r1) < 1e-9) return null;
            const sDir = Math.atan2(r2 - r1, h2 - h1);
            const cH = hs[t0] - hS;
            const cR = rs[t0] - rS;
            const length = Math.hypot(cH, cR);
            if (length < 1e-6) return null;
            const ch = cH / length;
            const cr = cR / length;
            // a direction's angle from the chord, toward the outside (+r) positive
            const fromChord = angle => Math.atan2(ch * Math.sin(angle) - cr * Math.cos(angle), ch * Math.cos(angle) + cr * Math.sin(angle));
            const maxBow = THREE.MathUtils.degToRad(WAIST_BOW_MAX_DEG);
            const angleS = Math.max(0, fromChord(sDir));
            const angleT = THREE.MathUtils.clamp(fromChord(tDir), -maxBow, 0);
            const tension = WAIST_BOW_TENSION * length;
            const m0h = tension * (ch * Math.cos(angleS) - cr * Math.sin(angleS));
            const m0r = tension * (ch * Math.sin(angleS) + cr * Math.cos(angleS));
            const m1h = tension * (ch * Math.cos(angleT) - cr * Math.sin(angleT));
            const m1r = tension * (ch * Math.sin(angleT) + cr * Math.cos(angleT));
            // the curve as a height over the chord (it is one: each end within WAIST_BOW_MAX_DEG
            // of it), so that a point goes straight out from the chord onto it, as onto the
            // straight bridge: its nearest point on a curve can jump, inside its bend
            const curveX = new Float64Array(WAIST_BOW_SAMPLES + 1);
            const curveY = new Float64Array(WAIST_BOW_SAMPLES + 1);
            for (let j = 0; j <= WAIST_BOW_SAMPLES; j++) {
              const t = j / WAIST_BOW_SAMPLES;
              const t2 = t * t;
              const t3 = t2 * t;
              const h10 = t3 - 2 * t2 + t;
              const h01 = -2 * t3 + 3 * t2;
              const h11 = t3 - t2;
              const qh = h10 * m0h + h01 * cH + h11 * m1h;
              const qr = h10 * m0r + h01 * cR + h11 * m1r;
              curveX[j] = ch * qh + cr * qr;
              curveY[j] = ch * qr - cr * qh;
              if (j) curveX[j] = Math.max(curveX[j], curveX[j - 1]);
            }
            const heightOver = x => {
              let lo = 0;
              let hi = WAIST_BOW_SAMPLES;
              while (hi - lo > 1) {
                const mid = (lo + hi) >> 1;
                if (curveX[mid] <= x) lo = mid;
                else hi = mid;
              }
              const span = curveX[hi] - curveX[lo];
              const t = span > 1e-12 ? THREE.MathUtils.clamp((x - curveX[lo]) / span, 0, 1) : 0;
              return curveY[lo] + (curveY[hi] - curveY[lo]) * t;
            };
            const alongChord = i => THREE.MathUtils.clamp((ch * (hs[i] - hS) + cr * (rs[i] - rS)) / length, 0, 1);
            // how far the profile is outside the curve: below J (where the bottom end decides it), and anywhere
            let low = 0;
            let anywhere = 0;
            for (let i = b0 + 1; i < t0; i++) {
              const out = ch * (rs[i] - rS) - cr * (hs[i] - hS) - heightOver(alongChord(i) * length);
              anywhere = Math.max(anywhere, out);
              if (i <= jIndex) low = Math.max(low, out);
            }
            return { hS, rS, b0, ch, cr, length, curveY, heightOver, alongChord, low, anywhere };
          };
          // the bow must not cut into the bulge (a weak one curves less than the bow): its bottom
          // end goes up toward the run's bottom, by halves, until it clears it
          let curve = curveFrom(bottomArc);
          if (curve && curve.low > WAIST_BOW_CLEAR_MM) {
            let lo = bottomArc;
            let hi = arc[start];
            let best = curveFrom(hi) ?? curve;
            for (let k = 0; k < WAIST_BOW_CLEAR_STEPS; k++) {
              const mid = (lo + hi) / 2;
              const trial = curveFrom(mid);
              if (trial && trial.low <= WAIST_BOW_CLEAR_MM) {
                hi = mid;
                best = trial;
              } else lo = mid;
            }
            curve = best;
          }
          if (!curve) return;
          const { hS, rS, b0, ch, cr, length, curveY, heightOver, alongChord } = curve;
          bowOutside = Math.max(bowOutside, curve.anywhere);
            place.fill(0);
            place[t0] = 1;
            if (b0 < jIndex && jIndex < t0) {
              place[jIndex] = THREE.MathUtils.clamp(alongChord(jIndex), 0.02, 0.98);
              keepInOrder(b0, jIndex, length, alongChord);
              keepInOrder(jIndex, t0, length, alongChord);
            } else {
              keepInOrder(b0, t0, length, alongChord);
            }
            // a shallow waist, or a bow standing out of the line by more than WAIST_BOW_PER_OFFSET
            // of the offset, takes some of the straight line's fill instead (shortening the
            // tangents would turn the bow sharply at its ends, into the bulge); no blend into the
            // lower part (the bow leaves it along it, and nothing below moves)
            let standOut = 0;
            for (let j = 0; j <= WAIST_BOW_SAMPLES; j++) standOut = Math.max(standOut, curveY[j]);
            const amount = Math.min(scale, standOut > 1e-9 ? (WAIST_BOW_PER_OFFSET * radialOffset) / standOut : 1);
            bowMost = Math.max(bowMost, standOut * amount);
            for (let i = 0; i < n; i++) {
              dh[i] *= 1 - amount;
              dr[i] *= 1 - amount;
            }
            for (let i = b0 + 1; i < t0; i++) {
              let w = share * amount;
              if (blendBottom) w *= 1 - blendBottom * (1 - THREE.MathUtils.smoothstep((arc[i] - arc[from]) / WAIST_TAPER_MM, 0, 1));
              const x = place[i] * length;
              const y = heightOver(x);
              dh[i] += (hS + ch * x - cr * y - hs[i]) * w;
              dr[i] += (rS + cr * x + ch * y - rs[i]) * w;
            }
          };
        }
      }
      for (let k = 0; k + 1 < stops.length; k++) {
        const a = stops[k];
        const b = stops[k + 1];
        const lineH = hs[b] - hs[a];
        const lineR = rs[b] - rs[a];
        const line2 = lineH * lineH + lineR * lineR;
        const lineLength = Math.sqrt(line2);
        const nearest = i => (line2 > 1e-12
          ? THREE.MathUtils.clamp(((hs[i] - hs[a]) * lineH + (rs[i] - rs[a]) * lineR) / line2, 0, 1) : 0);
        place[a] = 0;
        place[b] = 1;
        // J (the shell's cut, where the lower and upper parts meet the shell's vertices) stays at
        // its nearest point, and each side is kept in order on its own: below it, the points go
        // where they may (the rows are laid out along the moved profile anew); above it the
        // shell's vertices go to their nearest points, with nothing pushed up from below
        if (a < jIndex && jIndex < b) {
          place[jIndex] = THREE.MathUtils.clamp(nearest(jIndex), 0.02, 0.98);
          keepInOrder(a, jIndex, lineLength, nearest);
          keepInOrder(jIndex, b, lineLength, nearest);
        } else {
          keepInOrder(a, b, lineLength, nearest);
        }
        for (let i = a + 1; i < b; i++) {
          const f = place[i];
          let w = share * blended[i];
          if (i < marginIndex) w *= 1 - THREE.MathUtils.smoothstep((marginIndex - i) / last, WAIST_LOWER_SPAN[0], WAIST_LOWER_SPAN[1]);
          if (blendBottom) w *= 1 - blendBottom * (1 - THREE.MathUtils.smoothstep((arc[i] - arc[from]) / WAIST_TAPER_MM, 0, 1));
          dh[i] = (hs[a] + lineH * f - hs[i]) * w;
          dr[i] = (rs[a] + lineR * f - rs[i]) * w;
        }
      }
    }

    states[c] = { hs, rs, dh, dr, n, jIndex, marginIndex, last, lowerPts, upperPts, raw, finish };
  }

  // the bows' ends and directions smoothed round the columns (Gaussian over the columns that have
  // one), then laid out
  if (bow) {
    const keys = ['top', 'dirT', 'scale'];
    const reach = Math.ceil(3 * WAIST_BOW_SMOOTH_COLUMNS);
    for (let c = 0; c < count; c++) {
      const { raw: own, finish: lay } = states[c];
      if (!own || !lay) continue;
      const sum = Object.fromEntries(keys.map(k => [k, 0]));
      let total = 0;
      for (let k = -reach; k <= reach; k++) {
        const other = states[(((c + k) % count) + count) % count].raw;
        if (!other) continue;
        const g = Math.exp(-0.5 * (k / WAIST_BOW_SMOOTH_COLUMNS) ** 2);
        for (const key of keys) sum[key] += g * other[key];
        total += g;
      }
      lay({ ...own, ...Object.fromEntries(keys.map(k => [k, sum[k] / total])) });
    }
  }

  for (let c = 0; c < count; c++) {
    const { hs, rs, dh, dr, n, jIndex, marginIndex, last, lowerPts, upperPts } = states[c];
    // the lower and upper parts' samples moved, their arc lengths redone
    const move = (pts, k, i) => {
      if (!dh[i] && !dr[i]) return;
      cyl(pts[k]);
      pts[k].addScaledVector(radial, dr[i]).addScaledVector(axis, dh[i]);
    };
    for (let k = 0; k <= last; k++) move(lowerPts, k, last - k);
    for (let k = 0; k < upperPts.length - 1; k++) move(upperPts, k, jIndex - k);
    upperPts[upperPts.length - 1].copy(lowerPts[0]);
    for (const profile of [lower.profiles[c], upper.profiles[c]]) {
      for (let k = 1; k < profile.pts.length; k++) profile.arc[k] = profile.arc[k - 1] + profile.pts[k].distanceTo(profile.pts[k - 1]);
    }
    lower.lengths[c] = lower.profiles[c].arc[last];
    upper.lengths[c] = upper.profiles[c].arc[upperPts.length - 1];

    // what a shell vertex takes, by height: from the margin up (J's height changes from column
    // to column, so a vertex on J can be below its neighbour column's J)
    let shellEnd = jIndex;
    for (let i = jIndex; i < n; i++) if (dh[i] || dr[i]) shellEnd = i + 1;
    const tableEnd = Math.min(n, shellEnd + 1);
    const piece = values => Float64Array.from({ length: tableEnd - marginIndex }, (_, k) => values[marginIndex + k]);
    tables.push(shellEnd > jIndex || dh[jIndex] || dr[jIndex] ? { h: piece(hs), r: piece(rs), dh: piece(dh), dr: piece(dr) } : null);
    const rimH = rimHeightAt(angles[c]);
    for (let i = 0; i < n; i++) {
      const amount = Math.hypot(dh[i], dr[i]);
      most = Math.max(most, amount);
      if (amount > 0.02) top = Math.max(top, hs[i] + dh[i] - rimH);
    }
    atMargin = Math.max(atMargin, Math.hypot(dh[marginIndex], dr[marginIndex]));
    }

  const at = (c, h) => {
    const table = tables[c];
    if (!table || h < table.h[0] - 0.02 || h >= table.h[table.h.length - 1]) return null;
    let lo = 0;
    let hi = table.h.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (table.h[mid] <= h) lo = mid;
      else hi = mid;
    }
    const span = table.h[hi] - table.h[lo];
    const t = span > 1e-9 ? THREE.MathUtils.clamp((h - table.h[lo]) / span, 0, 1) : 0;
    return {
      dh: table.dh[lo] + (table.dh[hi] - table.dh[lo]) * t,
      dr: table.dr[lo] + (table.dr[hi] - table.dr[lo]) * t,
      r: table.r[lo] + (table.r[hi] - table.r[lo]) * t,
    };
  };
  const start = angles[0];
  return {
    displaceShell: point => {
      const angle = angleOf(point);
      const wrapped = wrapFrom(angle, start);
      let c0;
      let c1;
      let t;
      if (wrapped >= angles[count - 1]) {
        c0 = count - 1;
        c1 = 0;
        const gap = start + TWO_PI - angles[count - 1];
        t = gap > 1e-9 ? (wrapped - angles[count - 1]) / gap : 0;
      } else {
        let lo = 0;
        let hi = count - 1;
        while (hi - lo > 1) {
          const mid = (lo + hi) >> 1;
          if (angles[mid] <= wrapped) lo = mid;
          else hi = mid;
        }
        c0 = lo;
        c1 = hi;
        const gap = angles[c1] - angles[c0];
        t = gap > 1e-9 ? (wrapped - angles[c0]) / gap : 0;
      }
      if (!tables[c0] && !tables[c1]) return false;
      const { h, r } = cyl(point);
      const a = at(c0, h);
      const b = at(c1, h);
      if (!a && !b) return false;
      // only the outer wall: not the occlusal side or a part near the axis at the same height
      const wallR = a && b ? a.r * (1 - t) + b.r * t : (a ?? b).r;
      const onWall = 1 - THREE.MathUtils.smoothstep(Math.abs(r - wallR), WAIST_WALL_MM[0], WAIST_WALL_MM[1]);
      const dhAt = ((a?.dh ?? 0) * (1 - t) + (b?.dh ?? 0) * t) * onWall;
      const drAt = ((a?.dr ?? 0) * (1 - t) + (b?.dr ?? 0) * t) * onWall;
      if (!dhAt && !drAt) return false;
      point.addScaledVector(radial, drAt).addScaledVector(axis, dhAt);
      return true;
    },
    record: { most_mm: most, top_mm: top, margin_mm: atMargin, corner_deg: corner, tapered, bow_mm: bowMost, bow_outside_mm: bowOutside },
  };
};

/** The step from one angle to the next, the short way round (-pi..pi). */
const signedStep = (from, to) => {
  let step = to - from;
  if (step > Math.PI) step -= TWO_PI;
  if (step < -Math.PI) step += TWO_PI;
  return step;
};

// Rows at even arc length along each profile (the profile's top is a row).
const PROFILE_SAMPLES = 48;
/** Each column's profile sampled finely, with its arc length. */
const sampleRows = (evaluate, columnCount) => {
  const fine = PROFILE_SAMPLES;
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
/** The point `fraction` of the way along a sampled profile. */
const pick = ({ pts, arc }, fraction, target) => {
  const s = fraction * arc[arc.length - 1];
  let k = 1;
  while (k < arc.length - 1 && arc[k] < s) k++;
  const t = arc[k] > arc[k - 1] ? (s - arc[k - 1]) / (arc[k] - arc[k - 1]) : 0;
  return target.lerpVectors(pts[k - 1], pts[k], t);
};
/**
 * Whether a profile (evaluate(u, target), u 0 to 1) goes back along its chord, from to to, by
 * more than MONOTONE_TOL_MM anywhere (see ROOM_FULL_MM).
 */
const goesBack = (evaluate, from, to) => {
  const chord = to.clone().sub(from);
  const length = chord.length();
  if (length < 1e-6) return false;
  chord.divideScalar(length);
  const point = new THREE.Vector3();
  let furthest = 0;
  for (let k = 1; k <= MONOTONE_SAMPLES; k++) {
    const along = evaluate(k / MONOTONE_SAMPLES, point).sub(from).dot(chord);
    if (along < furthest - MONOTONE_TOL_MM) return true;
    furthest = Math.max(furthest, along);
  }
  return false;
};
/** Per column values spread round the axis: each the most of value_j * a Gaussian in columns (ROOM_BEND_COLUMNS). */
const gaussianEnvelope = values => {
  const count = values.length;
  const reach = 3 * ROOM_BEND_COLUMNS;
  return values.map((_, c) => {
    let most = 0;
    for (let d = -reach; d <= reach; d++) {
      const value = values[(((c + d) % count) + count) % count];
      if (value > 0) most = Math.max(most, value * Math.exp(-d * d / (2 * ROOM_BEND_COLUMNS * ROOM_BEND_COLUMNS)));
    }
    return most;
  });
};
/**
 * The offset weighed by the room below the margin (see ROOM_FULL_MM): each column's lower (and,
 * after a waist fill, upper) samples moved back toward the same profile without the offset
 * (lowerNone; upperNone, the upper samples before the fill) by 1 - its weight; where a cramped
 * column's profile still goes back along its chord, its weight halved until it does not. Changes
 * the samples in place.
 * @returns {number[]} the weights used
 */
const roomBlend = ({ room, lower, lowerNone, upper, upperNone }) => {
  const filled = lower.profiles.map(profile => profile.pts.map(p => p.clone()));
  const filledUpper = upperNone ? upper.profiles.map(profile => profile.pts.map(p => p.clone())) : null;
  const apply = weights => weights.forEach((weight, c) => {
    const blendInto = (profile, none, full, lengths) => {
      profile.pts.forEach((p, k) => (weight === 1 ? p.copy(full[k]) : p.lerpVectors(none[k], full[k], weight)));
      for (let k = 1; k < profile.pts.length; k++) profile.arc[k] = profile.arc[k - 1] + profile.pts[k].distanceTo(profile.pts[k - 1]);
      lengths[c] = profile.arc[profile.pts.length - 1];
    };
    blendInto(lower.profiles[c], lowerNone.profiles[c].pts, filled[c], lower.lengths);
    if (filledUpper) blendInto(upper.profiles[c], upperNone[c], filledUpper[c], upper.lengths);
  });
  let weights = room.offsetWeight.slice();
  apply(weights);
  const cut = weights.map(() => 0);
  weights.forEach((weight, c) => {
    if (!room.cramped[c] || weight === 0) return;
    const pts = lower.profiles[c].pts;
    const along = (u, target) => target.copy(pts[Math.round(u * (pts.length - 1))]);
    if (!goesBack(along, room.start[c], room.end[c])) return;
    let scale = 1;
    for (let k = 0; k < ROOM_BEND_STEPS; k++) {
      scale /= 2;
      const blended = pts.map((_, i) => lowerNone.profiles[c].pts[i].clone().lerp(filled[c][i], weight * scale));
      if (!goesBack((u, target) => target.copy(blended[Math.round(u * (pts.length - 1))]), room.start[c], room.end[c])) break;
      if (k === ROOM_BEND_STEPS - 1) scale = 0;
    }
    cut[c] = 1 - scale;
  });
  if (cut.some(value => value > 0)) {
    const envelope = gaussianEnvelope(cut);
    weights = weights.map((weight, c) => weight * (1 - envelope[c]));
    apply(weights);
  }
  return weights;
};
/** How many rows: one every ROW_SPACING_MM along the longest profile, within [low, high]. */
const rowsFor = (lengths, [low, high]) => THREE.MathUtils.clamp(Math.ceil(Math.max(...lengths) / ROW_SPACING_MM), low, high);

/**
 * The profiles from the columns' tops down to the interface, the part buildSmoothAbutmentGeometry
 * and smoothEmergenceRows share: the bone avoidance collar, the margin points moved toward a fair
 * profile (a crown shell cut at J only), one cubic per column through the margin, the end at the
 * interface (free without bone avoidance, else up the collar), and the uniform radial offset.
 * jTangents and marginAt are changed in place (each column's derivative at its top, its margin).
 * @param {object} options
 * @param {THREE.Vector3[]} options.columnJ each column's top: J (the cut) or a stump's rim
 * @param {number[]} options.angles each column's angle round the axis, increasing
 * @param {THREE.Vector3[]} options.jTangents the direction down from each top
 * @param {THREE.Vector3[]} options.marginAt each column's margin (the top itself on a stump's rim)
 * @param {boolean} options.fromRim no span above the margin (see buildSmoothAbutmentGeometry)
 * @param {{ points: THREE.Vector3[], tangents: THREE.Vector3[], sampler: AngleSampler }} options.base
 *   the interface's rim and the direction down into it (prepareBase)
 * @returns {object} what the meshes are built from: lowerAt(c, u, target) is the profile below the
 *   margin (u 0 at the margin, 1 at the collar's top or the rim), upperAt the one above it
 */
const loftColumns = ({ columnJ, angles, jTangents, marginAt, fromRim, axis, implantCenter, radialAt, base, param }) => {
  const columnCount = columnJ.length;
  const boneAvoid = param?.boneAvoid > BONE_AVOID_EPSILON ? param.boneAvoid : 0;
  const radialOffset = param?.tissueOffsets?.length
    ? param.tissueOffsets.reduce((sum, offset) => sum + offset.radial, 0) / param.tissueOffsets.length : 0;
  const bottomAt = angles.map(angle => base.sampler.vector(base.points, angle));
  // Down into the interface: along its wall at its rim (without bone avoidance, for the free
  // end's limits), or straight down the implant axis along the bone avoidance collar.
  const bottomTangentAt = angles.map(angle => (boneAvoid ? axis.clone().negate() : base.sampler.vector(base.tangents, angle).normalize()));
  const raisedAt = bottomAt.map((point, c) => point.clone().addScaledVector(bottomTangentAt[c], -boneAvoid));
  // Without bone avoidance the profiles' end at the interface is free (no curvature there), not
  // along its wall: entering along the wall, a profile coming in at a slope turns down (or out)
  // over its last few tenths of a millimetre, a concave flare -- a slight dent just above the
  // interface (QC 2026-12-08). With bone avoidance the collar rises straight up the axis and the
  // profile meets the collar's top along it.
  const freeEnd = boneAvoid === 0;
  const wallAt = bottomTangentAt.map(direction => direction.clone());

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
  // (A stump's rim is not moved: the crown seats on it.)
  for (let c = 0; c < (fromRim ? 0 : columnCount); c++) {
    const from = columnJ[c];
    const to = raisedAt[c];
    const chord = to.clone().sub(from);
    const length = Math.max(chord.length(), 1e-3);
    const d0 = chordward(jTangents[c], chord, length, J_CHORD_BLEND).direction.multiplyScalar(length);
    // a free end: no curvature at the interface, 6(from - to) + 2 d0 + 4 d1 = 0
    const d1 = freeEnd
      ? chord.clone().multiplyScalar(1.5).addScaledVector(d0, -0.5)
      : chordward(bottomTangentAt[c], chord, length, BASE_CHORD_BLEND).direction.multiplyScalar(length);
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

  // One cubic spline per column through J, the margin and the (raised) interface rim,
  // parameterised by chord length: the derivative at the margin that makes the curvature
  // continuous there. Clamped at both ends, or (a free end) natural at the interface --
  // m1 + 2 m2 = 3 d1 / h1 -- its end direction set again below from the margin smoothed round
  // the axis, where the lower part ends.
  const marginDerivative = [];
  const spans = [];
  // A stump: one cubic per column, from the rim (down the axis, turned toward the chord only when
  // far off it) to the interface; the end as below. No span above the margin.
  for (let c = 0; c < (fromRim ? columnCount : 0); c++) {
    const d1 = raisedAt[c].clone().sub(marginAt[c]);
    const h1 = Math.max(d1.length(), 1e-3);
    const m1 = towardChord(jTangents[c], d1, h1, J_CHORD_BLEND);
    // a free end: no curvature at the interface, 6(from - to) + 2 m1 h + 4 m2 h = 0
    const m2 = freeEnd
      ? d1.clone().multiplyScalar(1.5 / h1).addScaledVector(m1, -0.5)
      : towardChord(bottomTangentAt[c], d1, h1, BASE_CHORD_BLEND);
    jTangents[c] = m1;
    bottomTangentAt[c] = m2;
    marginDerivative.push(m1);
    spans.push([0, h1]);
  }
  for (let c = 0; c < (fromRim ? 0 : columnCount); c++) {
    const d0 = marginAt[c].clone().sub(columnJ[c]);
    const d1 = raisedAt[c].clone().sub(marginAt[c]);
    const h0 = Math.max(d0.length(), 1e-3);
    const h1 = Math.max(d1.length(), 1e-3);
    const m0 = towardChord(jTangents[c], d0, h0, J_CHORD_BLEND);
    let m1;
    let m2;
    if (freeEnd) {
      m1 = d0.clone().multiplyScalar(3 / (h0 * h0)).addScaledVector(d1, 1.5 / (h1 * h1))
        .addScaledVector(m0, -1 / h0)
        .divideScalar(2 / h0 + 1.5 / h1);
      m2 = d1.clone().multiplyScalar(1.5 / h1).addScaledVector(m1, -0.5);
    } else {
      m2 = towardChord(bottomTangentAt[c], d1, h1, BASE_CHORD_BLEND);
      m1 = d0.clone().multiplyScalar(3 / (h0 * h0)).addScaledVector(d1, 3 / (h1 * h1))
        .addScaledVector(m0, -1 / h0).addScaledVector(m2, -1 / h1)
        .divideScalar(2 * (1 / h0 + 1 / h1));
    }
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
  // A free end: no curvature at u = 1, where the lower part starts from the smoothed margin
  // (the blend's weight is level there, so only that cubic counts). Two limits:
  //   - not outward on the way down: a profile coming out to the rim from a margin inside it
  //     (an implant well off centre) would leave a thin lip on the interface; it enters straight
  //     down there instead;
  //   - at most FREE_END_MAX_DEG off the interface's wall (down the axis on a flat seat): where
  //     the margin is barely above the seat and the profile leaves it steeply (U-13 with the
  //     implant tilted 12 degrees), the free end points back up, and an outward offset folds
  //     the profile there.
  let freeClamped = 0;
  let freeTurned = 0;
  if (freeEnd) {
    const across = new THREE.Vector3();
    const side = new THREE.Vector3();
    const maxOff = THREE.MathUtils.degToRad(FREE_END_MAX_DEG);
    for (let c = 0; c < columnCount; c++) {
      const direction = raisedAt[c].clone().sub(smoothMargin[c]).multiplyScalar(1.5 / spans[c][1])
        .addScaledVector(smoothDerivative[c], -0.5);
      const outward = direction.dot(radialAt(angles[c], across));
      if (outward > 0) {
        direction.addScaledVector(across, -outward);
        freeClamped++;
      }
      const length = direction.length();
      if (length < 1e-3) {
        direction.copy(wallAt[c]);
      } else if (direction.angleTo(wallAt[c]) > maxOff) {
        side.copy(direction).addScaledVector(wallAt[c], -direction.dot(wallAt[c])).normalize();
        direction.copy(wallAt[c]).multiplyScalar(Math.cos(maxOff)).addScaledVector(side, Math.sin(maxOff))
          .multiplyScalar(length);
        freeTurned++;
      }
      bottomTangentAt[c] = direction;
    }
  }
  // The corner left with the interface's wall (degrees; 0 = along it).
  const baseCorner = freeEnd
    ? Math.max(...bottomTangentAt.map((direction, c) => THREE.MathUtils.radToDeg(direction.angleTo(wallAt[c]))))
    : 0;

  // Each column's radial offset: the same all round, but on a stump's rim an inward one goes no
  // further than its profile allows (see inwardShare), and with autoInset each has its own.
  const auto = fromRim && Boolean(param?.autoInset);
  const inward = auto || (fromRim && radialOffset < 0);
  let offsetAt = angles.map(() => radialOffset);
  if (inward) {
    const across = new THREE.Vector3();
    const limits = angles.map((angle, c) => {
      radialAt(angle, across);
      const end = bottomTangentAt[c].dot(across) * spans[c][1];
      if (freeEnd) return Math.min(0, -end / INWARD_END.free);
      const bend = 6 * smoothMargin[c].clone().sub(raisedAt[c]).dot(across)
        + 2 * smoothDerivative[c].dot(across) * spans[c][1] + 4 * end;
      return Math.min(0, -bend / INWARD_END.collar);
    });
    // how far the profile is out over its chord at mid-height, a cubic's (d0 - d1) / 8
    const bulgeAt = c => (smoothDerivative[c].dot(radialAt(angles[c], across)) - bottomTangentAt[c].dot(across)) * spans[c][1] / 8;
    const wanted = auto ? angles.map((_, c) => radialOffset - Math.max(bulgeAt(c), AUTO_INSET_MM)) : offsetAt;
    offsetAt = smoothByAngle(limits.map((limit, c) => Math.max(limit, wanted[c])), angles, ROOM_SIGMA_RAD);
  }

  const upperAt = (c, u, target) => hermite(columnJ[c], jTangents[c].clone().multiplyScalar(spans[c][0]),
    marginAt[c], marginDerivative[c].clone().multiplyScalar(spans[c][0]), u, target);
  const top = new THREE.Vector3();
  const topDerivative = new THREE.Vector3();
  const radial = new THREE.Vector3();
  const straight = new THREE.Vector3();
  // the profile below the margin: bent toward the straight line by `bend`, `offset` out
  const profileAt = (c, u, target, offset, bend) => {
    const w = u * u * (3 - 2 * u);
    top.lerpVectors(marginAt[c], smoothMargin[c], w);
    topDerivative.lerpVectors(marginDerivative[c], smoothDerivative[c], w).multiplyScalar(spans[c][1]);
    hermite(top, topDerivative, raisedAt[c], bottomTangentAt[c].clone().multiplyScalar(spans[c][1]), u, target);
    if (bend) target.lerp(straight.lerpVectors(marginAt[c], raisedAt[c], u), bend);
    if (offset) {
      target.addScaledVector(radialAt(angles[c], radial),
        offset * (inward && offset < 0 ? inwardShare(u, freeEnd) : offsetShare(u, freeEnd && offset > 0)));
    }
    return target;
  };

  // Room below the margin (see ROOM_FULL_MM): the bends, and the offset's share per column.
  const roomAt = marginAt.map((point, c) => point.clone().sub(raisedAt[c]).dot(axis));
  const cramped = roomAt.map(room => room < ROOM_FULL_MM);
  let roomWeight = null;
  let offsetWeight = null;
  let bendAt = null;
  if (cramped.some(Boolean)) {
    const need = angles.map(() => 0);
    for (let c = 0; c < columnCount; c++) {
      if (!cramped[c] || !goesBack((u, target) => profileAt(c, u, target, 0, 0), marginAt[c], raisedAt[c])) continue;
      let lo = 0;
      let hi = 1;
      for (let k = 0; k < ROOM_BEND_STEPS; k++) {
        const mid = (lo + hi) / 2;
        if (goesBack((u, target) => profileAt(c, u, target, 0, mid), marginAt[c], raisedAt[c])) lo = mid; else hi = mid;
      }
      need[c] = hi;
    }
    if (need.some(value => value > 0)) bendAt = gaussianEnvelope(need);
    roomWeight = smoothByAngle(roomAt, angles, ROOM_SIGMA_RAD).map(room => THREE.MathUtils.smoothstep(room, ROOM_NONE_MM, ROOM_FULL_MM));
    if (roomWeight.every(weight => weight === 1)) roomWeight = null;
    if ((radialOffset || auto) && roomWeight) offsetWeight = roomWeight.slice();
  }
  // (the full offset: buildSmoothAbutmentGeometry and smoothEmergenceRows weigh it, roomBlend)
  const lowerAt = (c, u, target, offset = offsetAt[c]) => profileAt(c, u, target, offset, bendAt ? bendAt[c] : 0);
  return {
    boneAvoid, radialOffset, bottomAt, raisedAt, freeEnd, upperAt, lowerAt, guarded, fairMove, freeClamped, freeTurned, baseCorner,
    // an inward offset on a stump's rim that some columns could not take in full: the least any got
    inwardLeast: inward && !auto && Math.max(...offsetAt) > radialOffset + INWARD_SHORT_MM ? Math.max(...offsetAt) : null,
    // the automatic inset: how far in the sides are at mid-height, the least and the most
    autoInset: auto ? { least_mm: -Math.max(...offsetAt), most_mm: -Math.min(...offsetAt) } : null,
    room: {
      least: Math.min(...roomAt), cramped, roomWeight, offsetWeight, bent: bendAt ? bendAt.filter(value => value > 1e-3).length : 0,
      start: marginAt, end: raisedAt,
    },
  };
};

/**
 * The emergence alone, for a caller that builds the rest of its mesh itself (AIrDesign's custom
 * abutment: its own stump or core, the margin plane below the margin, the screw channel): rows of
 * points from a ring of column tops down to an interface's rim, as buildSmoothAbutmentGeometry's
 * fromRim profiles -- each column leaves its top down the implant axis (turned toward the chord
 * only when far off it), one cubic to the interface, its end there free without bone avoidance
 * (no curvature: no dent above the interface), else up the bone avoidance collar along the axis;
 * a uniform radial offset (the tissue controls' mean) bulges the middle, from the straight side
 * param.autoInset makes when it is on. No waist fill (nothing above the tops to fill up to).
 * The caller laces its top ring to rows[0], the rows one to the next (they share the columns),
 * and the last row to the interface's rim by angle.
 * @param {object} options
 * @param {THREE.Vector3[]} options.columnTops each column's top, in order round the axis (either
 *   way round); not changed
 * @param {{ points: THREE.Vector3[], tangents: THREE.Vector3[] }} options.base the interface's rim
 *   and, at each of its points, the direction down into the interface (AbutmentLoft's
 *   prepareAbutmentBase: bottomPoints, bottomTangents)
 * @param {THREE.Vector3} options.implantAxis toward the occlusal side
 * @param {THREE.Vector3} options.implantCenter the platform
 * @param {{ tissueOffsets?: { radial: number }[], boneAvoid?: number, autoInset?: boolean }} options.param
 * @returns {{ rows: THREE.Vector3[][], record: object } | { error: string }} rows below the tops
 *   (not them) down to just above the rim (not it), each in columnTops' order
 */
const smoothEmergenceRows = ({ columnTops, base: rim, implantAxis, implantCenter, param }) => {
  const startedAt = performance.now();
  const count = columnTops?.length ?? 0;
  if (count < 3) return { error: 'smooth emergence: too few columns' };
  if (!rim?.points?.length || rim.points.length !== rim.tangents?.length) return { error: 'smooth emergence: no interface rim' };
  const axis = implantAxis.clone().normalize();
  const { angleOf, radialAt } = createFrame(implantCenter, axis);
  const raw = columnTops.map(angleOf);
  let turn = 0;
  for (let c = 0; c < count; c++) turn += signedStep(raw[c], raw[(c + 1) % count]);
  if (Math.abs(turn) < Math.PI) return { error: 'smooth emergence: the columns do not run round the implant' };
  // counterclockwise round the axis, as the profiles are built
  const reversed = turn < 0;
  const columnJ = (reversed ? [...columnTops].reverse() : columnTops).map(p => p.clone());
  const angles = monotoneAngles(columnJ.map(angleOf));
  const sampler = new AngleSampler(rim.points, angleOf);
  if (sampler.span < Math.PI) return { error: 'smooth emergence: the interface does not surround the implant' };

  const loft = loftColumns({
    columnJ,
    angles,
    jTangents: angles.map(() => axis.clone().negate()),
    marginAt: columnJ.map(p => p.clone()),
    fromRim: true,
    axis,
    implantCenter,
    radialAt,
    base: { points: rim.points, tangents: rim.tangents, sampler },
    param,
  });
  const lower = sampleRows(loft.lowerAt, count);
  const offsetWeight = loft.room.offsetWeight
    ? roomBlend({ room: loft.room, lower, lowerNone: sampleRows((c, u, target) => loft.lowerAt(c, u, target, 0), count) })
    : null;
  const lowerRows = rowsFor(lower.lengths, LOWER_ROWS);
  const collarRows = loft.boneAvoid ? Math.max(1, Math.ceil(loft.boneAvoid / COLLAR_ROW_MM)) : 0;
  const rows = [];
  for (let row = 1; row < lowerRows; row++) rows.push(lower.profiles.map(profile => pick(profile, row / lowerRows, new THREE.Vector3())));
  if (collarRows) {
    rows.push(loft.raisedAt.map(p => p.clone()));
    for (let row = 1; row < collarRows; row++) rows.push(loft.raisedAt.map((p, c) => p.clone().lerp(loft.bottomAt[c], row / collarRows)));
  }
  if (reversed) rows.forEach(row => row.reverse());
  return {
    rows,
    record: {
      columns: count,
      rows: rows.length,
      collar_rows: collarRows,
      base_end: loft.freeEnd ? 'free' : 'axis',
      base_corner_deg: loft.baseCorner,
      base_free_clamped: loft.freeClamped,
      base_free_turned: loft.freeTurned,
      guarded: loft.guarded,
      inward_least_mm: loft.inwardLeast,
      auto_inset: loft.autoInset,
      room_least_mm: loft.room.least,
      room_reduced_columns: offsetWeight ? offsetWeight.filter(weight => weight < 1).length : 0,
      room_bent_columns: loft.room.bent,
      ms: performance.now() - startedAt,
    },
  };
};

/**
 * @param {object} options
 * @param {object} options.prepared prepareAbutmentCrown's result (not changed)
 * @param {THREE.BufferGeometry} options.baseGeometry the interface, placed (world)
 * @param {THREE.Vector3} options.implantAxis toward the occlusal side
 * @param {THREE.Vector3} options.implantCenter the platform
 * @param {{ tissueOffsets: { radial: number, axial: number }[], boneAvoid: number, waistFill?: boolean, autoInset?: boolean }} options.param
 *   AbutmentLoft's design parameters (only a uniform radial offset is used here); waistFill
 *   false leaves an outward offset's waist as it is; autoInset (a stump only): AUTO_INSET_MM
 * @param {boolean} [options.fromRim] a stump: loft from its rim itself, no cut (see above)
 * @returns {{ geometry: THREE.BufferGeometry|null, error?: string, record?: object }}
 *   the shell above J plus the lower part, one open boundary: the interface's rim with a
 *   point under every column (conform the interface to it before merging the two).
 */
const buildSmoothAbutmentGeometry = ({ prepared, baseGeometry, implantAxis, implantCenter, param, fromRim = false }) => {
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

  const cut = fromRim ? wholeShell(prepared.crown) : cutShell(prepared.crown, aboveRim, J_HEIGHT_MM);
  if (cut.error) return { geometry: null, error: cut.error };
  lap('cut');
  const { positions, triangles } = cut;
  const loop = evenOutLoop(positions, triangles, cut.loop);
  lap('even');

  // J smoothed along its length; the shell's vertices on it move with it. Where that would turn
  // a triangle beside J over (a vertex the cut left just above J), the move there is halved,
  // down to none. A stump's rim only a little (RIM_SMOOTH_MM): it is on the margin already, but
  // can zigzag by a few hundredths of a millimetre, which laced to the first row folds over.
  const rawJ = loop.map(vertex => new THREE.Vector3(positions[vertex * 3], positions[vertex * 3 + 1], positions[vertex * 3 + 2]));
  const smoothJ = smoothLoopByArcLength(rawJ, fromRim ? RIM_SMOOTH_MM : J_SMOOTH_MM);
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
  // A stump's rim: down the implant axis (its shoulder is nearly flat, and leaving along it the
  // emergence would flare out past the margin before turning down).
  const jTangents = fromRim
    ? angles.map(() => axis.clone().negate())
    : tangentsAtJ(positions, triangles, angleOf, aboveJ, axis, radialAt, angles);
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
  // A stump's rim is the margin the profiles start from.
  const marginAt = fromRim ? columnJ.map(p => p.clone()) : angles.map(angle => marginSampler.vector(margin, angle));
  lap('margin');

  const base = prepareBase(baseGeometry, axis, implantCenter, angleOf);
  if (base.error) return { geometry: null, error: base.error };
  const {
    boneAvoid, radialOffset, bottomAt, raisedAt, freeEnd, upperAt, lowerAt, guarded, fairMove, freeClamped, freeTurned, baseCorner, inwardLeast, autoInset, room,
  } = loftColumns({ columnJ, angles, jTangents, marginAt, fromRim, axis, implantCenter, radialAt, base, param });

  lap('profiles');
  const upper = fromRim ? null : sampleRows(upperAt, columnCount);
  const lower = sampleRows(lowerAt, columnCount);
  lap('sample');
  // Too little room below the margin somewhere (ROOM_FULL_MM): the upper samples before a fill,
  // and the lower ones without the offset, to weigh it by the room
  const upperNone = room.offsetWeight && upper ? upper.profiles.map(profile => profile.pts.map(p => p.clone())) : null;

  // An outward offset: its waist at the margin filled, up onto the shell (waistFill). The
  // profiles' samples and the shell's vertices move now.
  let fill = null;
  const shellMoves = [];
  if (!fromRim && radialOffset > WAIST_FILL_MIN_MM && param?.waistFill !== false) {
    const sections = shellSections({ positions, triangles, center: implantCenter, axis, angles, radialAt, columnJ });
    fill = waistFill({
      upper, lower, radialOffset, sections, angles, center: implantCenter, axis, angleOf,
      rimHeightAt: angle => rimSampler.number(rimHeights, angle),
      bow: param?.waistBow !== false,
    });
    const shellPoint = new THREE.Vector3();
    for (let i = 0; i < positions.length; i += 3) {
      shellPoint.set(positions[i], positions[i + 1], positions[i + 2]);
      if (fill.displaceShell(shellPoint)) {
        if (room.offsetWeight) shellMoves.push(i, positions[i], positions[i + 1], positions[i + 2]);
        positions[i] = shellPoint.x;
        positions[i + 1] = shellPoint.y;
        positions[i + 2] = shellPoint.z;
      }
    }
    lap('fill');
  }
  let offsetWeight = null;
  if (room.offsetWeight) {
    const lowerNone = sampleRows((c, u, target) => lowerAt(c, u, target, 0), columnCount);
    offsetWeight = roomBlend({ room, lower, lowerNone, upper: fill ? upper : null, upperNone: fill ? upperNone : null });
    // the shell's vertices the fill moved: back toward where they were by the weight at their angle
    const columnSampler = new AngleSampler(columnJ, angleOf);
    const was = new THREE.Vector3();
    for (let m = 0; m < shellMoves.length; m += 4) {
      const i = shellMoves[m];
      was.set(shellMoves[m + 1], shellMoves[m + 2], shellMoves[m + 3]);
      const weight = columnSampler.number(offsetWeight, angleOf(was));
      if (weight === 1) continue;
      positions[i] = was.x + (positions[i] - was.x) * weight;
      positions[i + 1] = was.y + (positions[i + 1] - was.y) * weight;
      positions[i + 2] = was.z + (positions[i + 2] - was.z) * weight;
    }
    lap('room');
  }
  const upperRows = fromRim ? 0 : rowsFor(upper.lengths, UPPER_ROWS);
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
  marginAt.forEach((before, c) => {
    // the margin row (moved by the waist fill, if any)
    const m = fill ? lower.profiles[c].pts[0] : before;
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
    // each column's share of a radial offset for the room below its margin (null: all of it),
    // for a caller that moves the rows below the margin itself (peekLoft.js)
    roomWeight: offsetWeight ?? room.roomWeight,
    record: {
      // 'rim': a stump, lofted from its rim (no cut); 'cut': a crown shell cut at J
      start: fromRim ? 'rim' : 'cut',
      columns: columnCount,
      rows: upperRows + lowerRows + collarRows,
      // The rows below the margin, for a caller that moves them (airdental's tissue controls
      // dragged one by one, peekLoft.js): lower row r (1 below the margin ... lower_rows - 1 above
      // the collar or the interface, r / lower_rows of the way down each profile) is the vertices
      // lower_start + (r - 1) * columns + c, column c in order round the axis.
      lower_start: lowerRows > 1 ? ringStarts[upperRows] : null,
      lower_rows: lowerRows,
      j_height_mm: fromRim ? 0 : J_HEIGHT_MM,
      margin_off_mm: marginOff,
      margin_fair_mm: fairMove,
      // 'free' (no bone avoidance): the profiles meet the interface's rim at their own slope, up
      // to base_corner_deg off its wall; 'axis': along the bone avoidance collar, up the axis
      base_end: freeEnd ? 'free' : 'axis',
      base_corner_deg: baseCorner,
      // columns whose free end was turned: not outward, not past FREE_END_MAX_DEG
      base_free_clamped: freeClamped,
      base_free_turned: freeTurned,
      // the outward offset's waist fill: the most, how high above the rim it reaches (> 0.02
      // mm), how much at the margin; null without one
      waist_fill_mm: fill ? fill.record.most_mm : null,
      waist_fill_top_mm: fill ? fill.record.top_mm : null,
      waist_fill_margin_mm: fill ? fill.record.margin_mm : null,
      waist_corner_deg: fill ? fill.record.corner_deg : null,
      waist_tapered: fill ? fill.record.tapered : null,
      waist_bow_mm: fill ? fill.record.bow_mm : null,
      waist_bow_outside_mm: fill ? fill.record.bow_outside_mm : null,
      guarded,
      // the least room below the margin (margin above the profiles' end, mm; < 0 below it), and
      // the columns given less offset or bent toward the straight line for it (ROOM_FULL_MM)
      // an inward offset on a stump's rim: the least any column went in (inwardShare's limit), null = all of it
      inward_least_mm: inwardLeast,
      // the automatic inset (AUTO_INSET_MM): { least_mm, most_mm } the sides went in, null = off
      auto_inset: autoInset,
      room_least_mm: room.least,
      room_reduced_columns: offsetWeight ? offsetWeight.filter(weight => weight < 1).length : 0,
      room_bent_columns: room.bent,
      j_edge_mm: [Math.min(...jEdges), Math.max(...jEdges)],
      j_move_mm: jMove,
      j_held: held,
      j_backtracks: backtracks,
      timings,
      ms: performance.now() - startedAt,
    },
  };
};

export { AUTO_INSET_MM, buildSmoothAbutmentGeometry, smoothEmergenceRows, J_HEIGHT_MM };
