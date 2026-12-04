// Binary STL files and a zip of them, written in the browser with nothing but the platform
// (CompressionStream for deflate): the AI排牙 tab hands out a result bundle's meshes this way, so the
// orthodontic team gets STL without converting .tri / .trimp themselves (2026-12-04).
//
// No three.js here, so this file also runs under plain Node for its tests. A mesh is
// { position, index }: position a Float32Array of x, y, z per vertex, index three vertex numbers
// per face, or null when every three vertices make a face (STLLoader's layout).

const STL_HEADER_BYTES = 80;
const STL_FACE_BYTES = 50;

const faceCount = ({ position, index }) => (index ? index.length : position.length / 3) / 3;

/** An empty binary STL of `faces` faces with its header written; 80 bytes, never starting "solid". */
const newStl = (faces, header) => {
  const buffer = new ArrayBuffer(STL_HEADER_BYTES + 4 + faces * STL_FACE_BYTES);
  const bytes = new Uint8Array(buffer);
  const text = `binary STL ${header}`.slice(0, STL_HEADER_BYTES);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0x7f;
  new DataView(buffer).setUint32(STL_HEADER_BYTES, faces, true);
  return buffer;
};

/**
 * Write face f of `mesh` at byte `at`, moved by `m` (16 numbers, row-major, a rigid transform as
 * tooth_ssm's plan.json writes them: moved = M x [x, y, z, 1]) or not moved when m is null.
 * The normal is the moved face's own; the winding is kept.
 */
const corners = new Float64Array(9); // one face's three moved vertices, reused
const putFace = (view, at, position, index, f, m) => {
  const p = corners;
  for (let k = 0; k < 3; k++) {
    const v = index ? index[3 * f + k] : 3 * f + k;
    const x = position[3 * v];
    const y = position[3 * v + 1];
    const z = position[3 * v + 2];
    if (m) {
      p[3 * k] = m[0] * x + m[1] * y + m[2] * z + m[3];
      p[3 * k + 1] = m[4] * x + m[5] * y + m[6] * z + m[7];
      p[3 * k + 2] = m[8] * x + m[9] * y + m[10] * z + m[11];
    } else {
      p[3 * k] = x;
      p[3 * k + 1] = y;
      p[3 * k + 2] = z;
    }
  }
  const ux = p[3] - p[0], uy = p[4] - p[1], uz = p[5] - p[2];
  const wx = p[6] - p[0], wy = p[7] - p[1], wz = p[8] - p[2];
  let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
  const len = Math.hypot(nx, ny, nz);
  if (len > 0) {
    nx /= len;
    ny /= len;
    nz /= len;
  }
  view.setFloat32(at, nx, true);
  view.setFloat32(at + 4, ny, true);
  view.setFloat32(at + 8, nz, true);
  for (let i = 0; i < 9; i++) view.setFloat32(at + 12 + 4 * i, p[i], true);
  view.setUint16(at + 48, 0, true);
};

/** One mesh as a binary STL (an ArrayBuffer), moved by `matrix` (row-major 16) when given. */
const stlOf = (mesh, { matrix = null, header = '' } = {}) => {
  const faces = faceCount(mesh);
  const buffer = newStl(faces, header);
  const view = new DataView(buffer);
  for (let f = 0; f < faces; f++) putFace(view, STL_HEADER_BYTES + 4 + f * STL_FACE_BYTES, mesh.position, mesh.index, f, matrix);
  return buffer;
};

/**
 * A mesh cut by per-face labels (tooth_ssm's TRIMP: one label per face, in the mesh's face order):
 * Map label -> binary STL of that label's faces, each moved by `matrixOf(label)` (null: not moved).
 * `keep(label)` leaves labels out.
 */
const stlByLabels = (mesh, labels, { matrixOf = () => null, keep = () => true, header = label => `${label}` } = {}) => {
  const faces = faceCount(mesh);
  if (faces !== labels.length) {
    throw new Error(`標記有 ${labels.length.toLocaleString()} 個，口掃有 ${faces.toLocaleString()} 個面：標記不屬於這份口掃`);
  }
  const counts = new Map();
  for (const l of labels) counts.set(l, (counts.get(l) ?? 0) + 1);
  const out = new Map();
  for (const [label, n] of [...counts].sort((a, b) => a[0] - b[0])) {
    if (!keep(label)) continue;
    const buffer = newStl(n, header(label));
    out.set(label, { buffer, view: new DataView(buffer), at: STL_HEADER_BYTES + 4, matrix: matrixOf(label) });
  }
  for (let f = 0; f < faces; f++) {
    const o = out.get(labels[f]);
    if (!o) continue;
    putFace(o.view, o.at, mesh.position, mesh.index, f, o.matrix);
    o.at += STL_FACE_BYTES;
  }
  return new Map([...out].map(([label, o]) => [label, o.buffer]));
};

/** Several binary STLs as one (their faces in order). */
const mergeStl = (buffers, header = '') => {
  const faces = buffers.reduce((n, b) => n + new DataView(b).getUint32(STL_HEADER_BYTES, true), 0);
  const merged = newStl(faces, header);
  const bytes = new Uint8Array(merged);
  let at = STL_HEADER_BYTES + 4;
  for (const b of buffers) {
    const body = new Uint8Array(b, STL_HEADER_BYTES + 4);
    bytes.set(body, at);
    at += body.length;
  }
  return merged;
};

/** Faces in a binary STL. */
const stlFaces = buffer => new DataView(buffer).getUint32(STL_HEADER_BYTES, true);

// --- zip ---------------------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

const crc32 = bytes => {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

const deflateRaw = async bytes => new Uint8Array(await new Response(new Blob([bytes]).stream()
  .pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());

/**
 * A zip (Blob) of `entries` [{ name, data: ArrayBuffer | Uint8Array }], names UTF-8, each member
 * deflated, or stored when deflating does not make it smaller. Plain zip: under 4 GiB and 65535 members.
 */
const zipFiles = async (entries, { date = new Date() } = {}) => {
  const encoder = new TextEncoder();
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((Math.max(date.getFullYear(), 1980) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const raw = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data);
    const name = encoder.encode(entry.name);
    const crc = crc32(raw);
    const deflated = await deflateRaw(raw);
    const stored = deflated.length >= raw.length;
    const data = stored ? raw : deflated;
    const fields = (head, extra) => {
      const v = new DataView(head.buffer);
      let p = extra;
      v.setUint16(p, 20, true); // version needed: 2.0
      v.setUint16(p + 2, 0x0800, true); // names are UTF-8
      v.setUint16(p + 4, stored ? 0 : 8, true);
      v.setUint16(p + 6, time, true);
      v.setUint16(p + 8, day, true);
      v.setUint32(p + 10, crc, true);
      v.setUint32(p + 14, data.length, true);
      v.setUint32(p + 18, raw.length, true);
      v.setUint16(p + 22, name.length, true);
      p += 26;
      return p;
    };
    const local = new Uint8Array(30 + name.length);
    new DataView(local.buffer).setUint32(0, 0x04034b50, true);
    fields(local, 4);
    local.set(name, 30);
    const dir = new Uint8Array(46 + name.length);
    const dv = new DataView(dir.buffer);
    dv.setUint32(0, 0x02014b50, true);
    dv.setUint16(4, 20, true); // made by: 2.0, MS-DOS attributes
    fields(dir, 6);
    dv.setUint32(42, offset, true);
    dir.set(name, 46);
    parts.push(local, data);
    central.push(dir);
    offset += local.length + data.length;
    if (offset > 0xffffffff) throw new Error('zip 超過 4 GB');
  }
  if (entries.length > 0xffff) throw new Error('zip 裡的檔案太多');
  const dirSize = central.reduce((n, d) => n + d.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, dirSize, true);
  ev.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
};

export { crc32, mergeStl, stlByLabels, stlFaces, stlOf, zipFiles };
