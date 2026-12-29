// airdental 的 client/default/airdesign/workflow/AbutmentDesign/abutmentMargin/index.js（997d8d2ab，2026-12-19），
// 縮排 4 格 → 2 格；eztest 2026-12-29 依 QC 改過：margin 在洞口邊緣上，不再依齒位預設沉多深。
// 送回 airdental 時 tools/sync_airdental_geometry.py 的 reindent 可以還原成 4 格。
import * as THREE from 'three';
import { makeImplantFrame, buildImplantSite } from './implantSite';
import { detectGingivalMargin } from './gingivalMargin';
import { shapeMargin, SHAPE_OPTIONS } from './marginShaping';

/**
 * 植體支台齒 margin 自動偵測（Bone-level 植體，取下癒合帽後的口掃）。
 *
 * 先找牙齦緣（洞口凸起來的邊緣，gingivalMargin.js），平順的地方 margin 就在邊緣上，邊緣凸起來的地方
 * 沿隧道壁往下移到整圈平順（marginShaping.js）。每一點都取在口掃表面上（隧道壁），不浮空、也不在組織裡。
 * 不預設齦下深度：要再往下沉，用 AI 支台齒的四個齦下深度參數（頰、舌、近中、遠中）。
 * Tissue-level 植體的 margin 在植體肩台上，不適用，之後要依模型庫分流。
 */

/**
 * @typedef {object} AbutmentMarginResult
 * @property {THREE.Vector3[]} [points] 支台齒 margin（世界座標，封閉、不重複起點，間距約 0.1 mm）。
 * 取樣點在口掃表面上，之間是曲線補的點（離表面 0.01 mm 等級），畫線前照一般 margin 投影到口掃
 * @property {THREE.Vector3[]} [gingivalPoints] 牙齦緣（世界座標）
 * @property {import('./marginShaping').MarginQuality} [quality]
 * @property {string} [error] 偵測不到時的原因
 * @property {number} [confidence]
 * @property {number} elapsed 毫秒
 */

/**
 * @param {object} params
 * @param {THREE.BufferGeometry} params.geometry 作動顎口掃（合併或未合併頂點都可以）
 * @param {THREE.Matrix4} [params.matrix] geometry → 世界座標
 * @param {THREE.Vector3} params.axis 植體軸（朝咬合面，世界座標）
 * @param {THREE.Vector3} params.center 植體平台中心（世界座標）
 * @param {THREE.Vector3} [params.buccal] 齒位的頰側方向（世界座標）；用來分辨頰舌側和鄰接面；沒有時任取一個方向
 * @param {object} [params.options] { site, gingival, rim, ring, shape } 各階段的參數
 * @returns {AbutmentMarginResult}
 */
const detectAbutmentMargin = ({ geometry, matrix = new THREE.Matrix4(), axis, center, buccal = null, options = {} }) => {
  const started = Date.now();
  try {
    const frame = makeImplantFrame(axis, center, buccal);
    const site = buildImplantSite({ geometry, matrix, frame, options: options.site });
    const gingival = detectGingivalMargin(site, options);
    if (!gingival.margin) return { error: gingival.error, confidence: gingival.confidence, elapsed: Date.now() - started };

    const shaped = shapeMargin({ site, gum: gingival.margin, options: options.shape });
    const toWorld = ([x, y, z]) => new THREE.Vector3(x, y, z).applyMatrix4(frame.toWorld);
    const controls = shaped.local.map(toWorld);

    // 等弧長的取樣點之間用向心 Catmull-Rom 補成每 spacing 一點
    const spacing = options.shape?.spacing ?? SHAPE_OPTIONS.spacing;
    const curve = new THREE.CatmullRomCurve3(controls, true, 'centripetal');
    const points = curve.getSpacedPoints(Math.max(controls.length, Math.round(curve.getLength() / spacing)));
    points.pop();
    return {
      points,
      gingivalPoints: shaped.gumLocal.map(toWorld),
      quality: shaped.quality,
      confidence: gingival.margin.confidence,
      elapsed: Date.now() - started,
    };
  } catch (error) {
    console.error('[abutmentMargin] detection failed', error);
    return { error: error.message, elapsed: Date.now() - started };
  }
};

export { detectAbutmentMargin };
