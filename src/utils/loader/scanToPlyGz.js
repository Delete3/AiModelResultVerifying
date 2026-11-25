import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * A scan geometry as a gzipped binary little-endian PLY: positions only, indexed (an STL's
 * three-per-face vertices are merged first). About a quarter of the STL's size; the services
 * that take it (teethid-api, the jaw service's /classify) read it to the same answer as the
 * file it came from. The scans are drawn exactly as uploaded, so this is the uploaded frame.
 *
 * The same code as TeethIdApi.js's own copy (2026-11-24), which predates this file.
 * @param {THREE.BufferGeometry} geometry
 * @returns {Promise<Blob>}
 */
const scanToPlyGz = async geometry => {
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', geometry.getAttribute('position'));
  if (geometry.index) g.setIndex(geometry.index);
  else g = mergeVertices(g);
  const pos = g.getAttribute('position');
  const index = g.index;
  const nv = pos.count;
  const nf = Math.floor(index.count / 3);
  const head = new TextEncoder().encode([
    'ply', 'format binary_little_endian 1.0', `element vertex ${nv}`,
    'property float x', 'property float y', 'property float z',
    `element face ${nf}`, 'property list uchar int vertex_indices', 'end_header', '',
  ].join('\n'));
  const body = new ArrayBuffer(nv * 12 + nf * 13);
  const view = new DataView(body);
  let o = 0;
  for (let i = 0; i < nv; i++, o += 12) {
    view.setFloat32(o, pos.getX(i), true);
    view.setFloat32(o + 4, pos.getY(i), true);
    view.setFloat32(o + 8, pos.getZ(i), true);
  }
  for (let f = 0; f < nf; f++, o += 13) {
    view.setUint8(o, 3);
    view.setInt32(o + 1, index.getX(3 * f), true);
    view.setInt32(o + 5, index.getX(3 * f + 1), true);
    view.setInt32(o + 9, index.getX(3 * f + 2), true);
  }
  const stream = new Blob([head, body]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).blob();
};

export default scanToPlyGz;
