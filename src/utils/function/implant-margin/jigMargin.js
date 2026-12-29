import * as THREE from 'three';

import { detectAbutmentMargin, getMarginDepths } from './index.js';

/**
 * An implant's margin from its scan body: what airdental does around abutmentMargin (this
 * folder's other files), for eztest. airdental 70caffaed, DrawMargin.js: detectAbutmentMargin,
 * getAbutmentBuccalDirection, abutmentMarginNeedsCheck; DrawMarginTool.js: projectCurveOnMesh,
 * getControlPointByMarginLine. No scene, no React, no network: a geometry and a scan body in, a
 * ring out, all in the uploaded scans' frame (the jig and the arch scan share it).
 *
 * One difference from airdental: the buccal direction runs from the centre of the scan's bounding
 * box, and airdental takes that box after the scan has been set straight (模型擺正), eztest as
 * the file is.
 */

/**
 * @param {{ implant_position: number[], implant_axis: number[] }} body ezai-scanbody's answer
 * @returns {{ axis: THREE.Vector3, center: THREE.Vector3 }}
 */
const implantFrameOf = body => ({
  axis: new THREE.Vector3(...body.implant_axis).normalize(),
  center: new THREE.Vector3(...body.implant_position),
});

/** Buccal, across the implant axis: from the middle of the arch scan to the implant; null when they are too close to tell. */
const buccalDirectionOf = (geometry, { axis, center }) => {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const outward = center.clone().sub(geometry.boundingBox.getCenter(new THREE.Vector3())).projectOnPlane(axis);
  return outward.length() > 1 ? outward.normalize() : null;
};

/** airdental's projectCurveOnMesh: the curve every 0.1 mm, each point pulled onto the scan. */
const projectCurve = (curve, tree) => {
  const points = curve.getSpacedPoints(Math.round(curve.getLength()) * 10);
  return new THREE.CatmullRomCurve3(points.map(p => tree.closestPointToPoint(p, {}).point.clone()), true, 'catmullrom');
};

/** The line airdental draws from the detected points: onto the scan, a handle every 1 mm, and the line again from the handles. */
const lineOnScan = (points, tree) => {
  const curve = projectCurve(new THREE.CatmullRomCurve3(points, true, 'catmullrom'), tree);
  const handles = curve.getSpacedPoints(Math.round(curve.getLength()));
  const line = projectCurve(new THREE.CatmullRomCurve3(handles.slice(0, -1), true, 'catmullrom'), tree);
  return line.getSpacedPoints(Math.round(line.getLength()) * 10);
};

/** airdental's own test for "look at this one": which parts could not follow the planned depth. Chinese reasons, or []. */
const checkReasons = quality => [
  quality.belowPlatform.degrees >= 10 && `隧道太淺，${quality.belowPlatform.degrees}° 只能停在牙齦緣（離植體平台不到 1 mm）`,
  quality.platformLimited.degrees >= 30 && `${quality.platformLimited.degrees}° 停在離植體平台 1 mm，沉不到預設深度`,
  quality.holeLimited.degrees >= 20 && `${quality.holeLimited.degrees}° 碰到沒掃到的洞，沉不到預設深度`,
  quality.interpolated.degrees >= 60 && `${quality.interpolated.degrees}° 找不到牙齦緣，用前後內插`,
].filter(Boolean);

/**
 * @param {object} params
 * @param {THREE.BufferGeometry} params.geometry the arch scan holding the implant (its tunnel, no scan body), with a boundsTree
 * @param {{ implant_position: number[], implant_axis: number[] }} params.body
 * @param {number|string} params.fdi
 * @returns {{ ring?: THREE.Vector3[], gingival?: THREE.Vector3[], quality?: object, reasons?: string[],
 *   depths: object, error?: string, elapsed: number }}
 */
const marginFromScanBody = ({ geometry, body, fdi }) => {
  const started = performance.now();
  const frame = implantFrameOf(body);
  const depths = getMarginDepths(fdi);
  const result = detectAbutmentMargin({ geometry, ...frame, buccal: buccalDirectionOf(geometry, frame), depths });
  if (!result.points) return { error: result.error, depths, elapsed: performance.now() - started };
  return {
    ring: lineOnScan(result.points, geometry.boundsTree),
    gingival: result.gingivalPoints,
    quality: result.quality,
    reasons: checkReasons(result.quality),
    depths,
    elapsed: performance.now() - started,
  };
};

const STL_HEADER = 84;
const STL_TRIANGLE = 50;

/**
 * How far the jig's surface lies from the arch scan (mm, lower quartile of samples spread over
 * the file): near 0 when the two are in one frame, whatever the jig has that the arch has not.
 * A jig from another scan, or of the other arch, would put the implant anywhere.
 * @param {ArrayBuffer} buffer a binary STL
 * @param {THREE.BufferGeometry} geometry with a boundsTree
 * @returns {number|null} null when the file is not a binary STL
 */
const jigDistance = (buffer, geometry, samples = 400) => {
  if (buffer.byteLength < STL_HEADER + STL_TRIANGLE) return null;
  const view = new DataView(buffer);
  const count = view.getUint32(80, true);
  if (buffer.byteLength < STL_HEADER + count * STL_TRIANGLE) return null;
  const step = Math.max(1, Math.floor(count / samples));
  const point = new THREE.Vector3();
  const distances = [];
  for (let i = 0; i < count; i += step) {
    const at = STL_HEADER + i * STL_TRIANGLE + 12;   // past the normal: the first vertex
    point.set(view.getFloat32(at, true), view.getFloat32(at + 4, true), view.getFloat32(at + 8, true));
    distances.push(geometry.boundsTree.closestPointToPoint(point, {}).distance);
  }
  distances.sort((a, b) => a - b);
  return distances[distances.length >> 2];
};

export { buccalDirectionOf, checkReasons, implantFrameOf, jigDistance, lineOnScan, marginFromScanBody };
