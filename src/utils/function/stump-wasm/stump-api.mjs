// The stump session over the WASM core, with no threads of its own: options by the service's
// request field names, the job's stump_rebuild and crown packed into the core's arguments, the
// result unpacked. Used by stump-worker.mjs in the browser and directly in Node for checks.
// See README.md.

/** The options the front end recomputes: request field, kind, the service's bounds. */
export const OPTIONS = [
  ['stump_shoulder_mm', 'mm', 0.3, 1.5],
  ['cutback_style', ['ring', 'scaled']],
  ['cutback_mm', 'mm', 0.5, 2.5],
  ['cutback_occlusal_mm', 'mm', 0.5, 3.0],
  ['cutback_round_mm', 'mm', 0.0, 0.8],
  ['stump_height_mm', 'mm', 1.5, 8.0],
  ['stump_crown_top_mm', 'mm', 0.8, 3.0],
  ['stump_crown_wall_mm', 'mm', 0.3, 1.5],
  ['stump_lean', 'bool'],
  ['stump_twist', 'bool'],
  ['stump_tip_radius_mm', 'mm', 0.0, 1.0],
  ['stump_lingual', ['as_built', 'straight']],
  ['lingual_crown_min_mm', 'mm', 0.3, 1.5],
  ['stump_smooth', 'bool'],
  ['stump_shoulder', ['as_built', 'band']],
  ['stump_shoulder_radius_mm', 'mm', 0.0, 1.0],
];

/** Fields that change the crown or what it is built over: the job goes to the service again. */
export const NEEDS_SERVICE = ['insertion_axis', 'stump_clearance_mm', 'stump_mesial', 'stump_height_ref',
  'stump_shape', 'cutback_junction_mm', 'cutback_blend_mm', 'outputs'];

/** Handled after the stump by the Gingival Depth module, not here. */
const GINGIVAL = /^gingival_depth_(buccal|lingual|mesial|distal)_mm$/;

export class NeedsServiceError extends Error {
  constructor(field) {
    super(`${field} changes the crown or what it is built over: send the job to the service`);
    this.name = 'NeedsServiceError';
    this.field = field;
  }
}

/**
 * The options (request field -> value; left out, null, undefined or 'auto': the service's
 * default) as the core's sixteen numbers. Throws RangeError / TypeError as the service answers
 * 422, NeedsServiceError for what needs the service.
 */
export function packOptions(options = {}, kind = 'cutback') {
  const out = new Float64Array(OPTIONS.length).fill(NaN);
  const index = new Map(OPTIONS.map((o, i) => [o[0], i]));
  for (const [field, value] of Object.entries(options)) {
    if (value === null || value === undefined || value === 'auto') continue;
    if (GINGIVAL.test(field)) continue;
    if (NEEDS_SERVICE.includes(field) || (field === 'stump_height_mm' && kind === 'cutback')) {
      throw new NeedsServiceError(field);
    }
    const i = index.get(field);
    if (i === undefined) throw new TypeError(`${field} is not an option of the stump`);
    const [, type, lo, hi] = OPTIONS[i];
    if (type === 'mm') {
      const x = typeof value === 'string' ? Number(value) : value;
      if (typeof x !== 'number' || !Number.isFinite(x)) throw new TypeError(`${field} must be a number`);
      if (x < lo || x > hi) throw new RangeError(`${field} must be ${lo} to ${hi} mm`);
      out[i] = x;
    } else if (type === 'bool') {
      const b = value === true || value === 'true' ? 1 : value === false || value === 'false' ? 0 : null;
      if (b === null) throw new TypeError(`${field} must be true or false`);
      out[i] = b;
    } else {
      const k = type.indexOf(value);
      if (k < 0) throw new TypeError(`${field} must be one of ${type.join(', ')}`);
      out[i] = k;
    }
  }
  return out;
}

// an array of stump_rebuild: a JS array, a typed array, or {dtype, base64} (little-endian bytes)
const TYPES = { float64: Float64Array, float32: Float32Array, uint32: Uint32Array, int32: Int32Array };
function unpackArray(a) {
  if (a == null || Array.isArray(a) || ArrayBuffer.isView(a)) return a;
  const T = TYPES[a.dtype];
  if (!T || typeof a.base64 !== 'string') throw new TypeError('an array is a list, a typed array or {dtype, base64}');
  const bin = atob(a.base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new T(bytes.buffer, 0, bytes.length / T.BYTES_PER_ELEMENT);
}
const f64 = (a, n, name) => {
  a = unpackArray(a);
  const x = a == null ? new Float64Array(0) : (a instanceof Float64Array ? a : Float64Array.from(a));
  if (n !== undefined && x.length !== n) throw new TypeError(`${name} takes ${n} numbers`);
  return x;
};
const u32 = (a) => {
  a = unpackArray(a);
  return a == null ? new Uint32Array(0) : (a instanceof Uint32Array ? a : Uint32Array.from(a));
};

/**
 * A session for one job's stump. `core`: the wasm-bindgen module (initialised); `rebuild`: the
 * job's stump_rebuild (version 1); `crown`: {positions, index} as read from the job's crown.ply
 * (the result's frame), or the crown as edited since. `float64`: positions out as Float64Array
 * (default Float32Array, as a PLY holds them).
 */
export function openSession(core, rebuild, crown, { float64 = false } = {}) {
  if (!rebuild || rebuild.version !== 1) throw new TypeError('stump_rebuild version 1 is needed');
  const kind = rebuild.kind;
  if (kind !== 'cutback' && kind !== 'library') throw new TypeError(`no stump of kind ${kind} here`);
  const s = rebuild.site;
  const lib = rebuild.library;
  if (kind === 'library' && !lib) throw new TypeError('a library stump needs stump_rebuild.library');
  const axis = lib && lib.insertion_axis_canonical ? lib.insertion_axis_canonical : [NaN, NaN, NaN];
  const session = new core.Session(
    kind === 'cutback' ? 0 : 1, rebuild.fdi,
    rebuild.rotation ? f64(rebuild.rotation, 9, 'rotation') : new Float64Array(0),
    f64(crown.positions), u32(crown.index),
    f64(s.ring), f64(s.frame, 9, 'frame'), f64(s.centre, 3, 'centre'), f64(s.z, 3, 'z'),
    f64(s.md, 3, 'md'), f64(s.bl, 3, 'bl'), f64(s.hole), u32(s.hole_order), u32(s.hole_faces), f64(s.antagonist),
    lib ? f64(lib.cap.vertices) : new Float64Array(0), lib ? u32(lib.cap.faces) : new Uint32Array(0),
    lib ? u32(lib.cap.bottom) : new Uint32Array(0),
    lib ? new Float64Array([lib.width_md, lib.width_bl]) : new Float64Array(0),
    lib ? new Float64Array([lib.height_mm, lib.axis_natural ? 1 : 0, lib.shoulder_mm, ...axis]) : new Float64Array(0),
    rebuild.clearance_mm == null ? NaN : rebuild.clearance_mm,
  );
  const unpack = (shape, ms) => {
    const v = shape.vertices;
    const out = {
      positions: float64 ? v : new Float32Array(v),
      index: shape.faces,
      record: JSON.parse(shape.record),
      warnings: JSON.parse(shape.warnings),
      axis: shape.axis, md: shape.md, bl: shape.bl,
      finished: shape.finished,
      ms,
    };
    shape.free();
    return out;
  };
  const build = (options) => {
    const p = packOptions(options, kind);
    const t = (typeof performance !== 'undefined' ? performance : Date).now();
    const shape = session.build(p);
    return unpack(shape, (typeof performance !== 'undefined' ? performance : Date).now() - t);
  };
  return {
    kind,
    /** what does not depend on the options, built ahead of the first change */
    warm: () => session.warm(),
    /** the finished stump for these options (request field names) */
    build,
    /** checks only (the checking build): the finish held to another crown, canonical */
    finishCrown: (positions, index) => session.finish_crown(f64(positions), u32(index)),
    free: () => session.free(),
  };
}
