import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';

import Editor from '../Editor';
import { getMouseCartesianPosition } from '../tool/ThreejsMathTool';

// The 掃描桿定位 tab (2026-12-14): one scanning-jig scan, and on it the scan bodies that
// ezai-scanbody found -- each one the library model of its class, placed by the answer's
// `transform`, with the implant axis as an arrow -- for the rule method, the AI method and a
// click, side by side in colour.
//
// It shares the one scene and camera with the other tabs and draws on its own layer, as the
// model preview does (PreviewScene.js): the case stays on layer 0, untouched, and each side keeps
// its own camera view across tab switches. The scan stays in its file's coordinates, the ones
// the answer is in.
const SCANBODY_LAYER = 4;
const ZOOM = { min: 0.05, max: 60 };

/** A result set's colour: the rule method, the AI method, a click. */
const RUN_COLOR = { rule: '#2f9e44', ai: '#e8590c', seed: '#ae3ec9' };

/** The library's models, served from public/scanbody-library/ (ezai-scanbody's library/). */
const LIBRARY_URL = '/scanbody-library';
// The library's version (result.library): new model files get new URLs, past the browser's cache.
const LIBRARY_VERSION = 'ezai-20261228';

const onLayer = object => {
  object.traverse(child => child.layers.set(SCANBODY_LAYER));
  return object;
};

class ScanBodyScene {
  constructor() {
    this.active = false;
    /** @type {THREE.Group|null} */
    this.root = null;
    this.views = { case: null, own: null };
    this.caseZoom = null;
    this.scan = null;          // { file, name, bytes, triangles, mesh }
    this.scanId = 0;           // +1 for every scan loaded
    this.loadingScan = false;
    this.loadError = '';
    this.runs = {};            // kind -> { bodies, group, visible }
    this.library = new Map();  // class -> Promise<BufferGeometry>
    this.picking = false;
    this.onPick = null;
    this.pick = null;          // the last click: { point, normal }
    this.marker = null;
    this.down = null;
    this.raycaster = new THREE.Raycaster();
    this.raycaster.layers.set(SCANBODY_LAYER);
    this.listeners = new Set();
    this.snapshot = this.makeSnapshot();
  }

  // --- React bridge (useSyncExternalStore) ------------------------------------------------

  subscribe = listener => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.snapshot;

  makeSnapshot() {
    return {
      active: this.active,
      scan: this.scan && { name: this.scan.name, bytes: this.scan.bytes, triangles: this.scan.triangles },
      scanId: this.scanId,
      loadingScan: this.loadingScan,
      loadError: this.loadError,
      picking: this.picking,
      pick: this.pick,
      visible: Object.fromEntries(Object.entries(this.runs).map(([kind, run]) => [kind, run.visible])),
      scanOpacity: this.scan?.mesh.material.opacity ?? 1,
    };
  }

  emit() {
    this.snapshot = this.makeSnapshot();
    for (const listener of this.listeners) listener();
  }

  // --- lifecycle --------------------------------------------------------------------------

  /** Once, after the editor exists and its lights and axes are in the scene. */
  init() {
    if (this.root || !Editor.scene) return;
    this.root = new THREE.Group();
    this.root.name = 'scanbody';
    Editor.scene.add(this.root);
    // A light is culled by layer like everything else, and these ride on the camera.
    Editor.scene.traverse(object => {
      if (object.isLight || object.type === 'AxesHelper') object.layers.enable(SCANBODY_LAYER);
    });
    Editor.container.addEventListener('pointerdown', this.onPointerDown);
    Editor.container.addEventListener('pointerup', this.onPointerUp);
  }

  /** Switch the camera between the case and this tab, each keeping its own view. */
  setActive(active) {
    const control = Editor.control;
    if (!this.root || !control || active === this.active) return;
    this.views[this.active ? 'own' : 'case'] = this.saveView();
    this.active = active;
    control.camera.layers.set(active ? SCANBODY_LAYER : 0);
    if (active) {
      this.caseZoom = { min: control.minZoom, max: control.maxZoom };
      control.minZoom = ZOOM.min;
      control.maxZoom = ZOOM.max;
    } else {
      if (this.caseZoom) {
        control.minZoom = this.caseZoom.min;
        control.maxZoom = this.caseZoom.max;
      }
      this.setPicking(false);
    }
    const view = this.views[active ? 'own' : 'case'];
    if (view) this.restoreView(view);
    this.emit();
  }

  saveView() {
    const { camera, target } = Editor.control;
    return { position: camera.position.clone(), up: camera.up.clone(), zoom: camera.zoom, target: target.clone() };
  }

  restoreView(view) {
    const control = Editor.control;
    control.camera.position.copy(view.position);
    control.camera.up.copy(view.up);
    control.camera.zoom = view.zoom;
    control.camera.updateProjectionMatrix();
    control.target.copy(view.target);
    control.update();
  }

  // --- the scan ---------------------------------------------------------------------------

  /** The scan's file, for the jobs. */
  get file() {
    return this.scan?.file ?? null;
  }

  /** @param {File} file an STL; from the panel or dropped on the 3D view. Never throws. */
  async setScan(file) {
    if (this.loadingScan) return;
    this.loadingScan = true;
    this.loadError = '';
    this.emit();
    try {
      if (!/\.stl$/i.test(file.name)) throw new Error('只收 .stl');
      const geometry = new STLLoader().parse(await file.arrayBuffer());
      const triangles = geometry.getAttribute('position').count / 3;
      if (!triangles) throw new Error('檔案裡沒有三角形');
      geometry.computeVertexNormals();
      this.clearScan();
      const material = new THREE.MeshStandardMaterial({
        color: 0xd8dde3, roughness: 0.55, metalness: 0.02, side: THREE.DoubleSide,
      });
      const mesh = onLayer(new THREE.Mesh(geometry, material));
      mesh.name = 'scanbody-scan';
      this.root.add(mesh);
      this.scan = { file, name: file.name, bytes: file.size, triangles, mesh };
      this.scanId += 1;
      this.fitView();
    } catch (error) {
      this.loadError = `${file.name}：${error.message}`;
    } finally {
      this.loadingScan = false;
      this.emit();
    }
  }

  clearScan() {
    this.clearRuns();
    this.setMarker(null);
    if (!this.scan) return;
    this.root.remove(this.scan.mesh);
    this.scan.mesh.geometry.dispose();
    this.scan.mesh.material.dispose();
    this.scan = null;
    this.emit();
  }

  setScanOpacity(opacity) {
    if (!this.scan) return;
    const { material } = this.scan.mesh;
    material.opacity = opacity;
    material.transparent = opacity < 1;
    material.depthWrite = opacity >= 1;
    material.needsUpdate = true;
    this.emit();
  }

  // --- the answers ------------------------------------------------------------------------

  libraryModel(cls) {
    if (!this.library.has(cls)) {
      const loading = fetch(`${LIBRARY_URL}/${encodeURIComponent(cls)}.stl?v=${LIBRARY_VERSION}`)
        .then(response => {
          if (!response.ok) throw new Error(`牙冠庫模型 ${cls}：HTTP ${response.status}`);
          return response.arrayBuffer();
        })
        .then(buffer => {
          const geometry = new STLLoader().parse(buffer);
          geometry.computeVertexNormals();
          return geometry;
        });
      loading.catch(() => this.library.delete(cls));
      this.library.set(cls, loading);
    }
    return this.library.get(cls);
  }

  /**
   * One result set on the scan: each scan body's library model where the answer puts it, and its
   * implant axis. `kind` rule / ai / seed replaces that kind's earlier set.
   */
  async showRun(kind, bodies) {
    this.removeRun(kind);
    const group = new THREE.Group();
    group.name = `scanbody-${kind}`;
    const color = new THREE.Color(RUN_COLOR[kind] ?? '#1c7ed6');
    const run = { bodies, group, visible: true };
    this.runs[kind] = run;
    this.root.add(group);
    this.emit();
    for (const body of bodies) {
      let geometry = null;
      try {
        geometry = await this.libraryModel(body.class);
      } catch (error) {
        console.warn(error);
      }
      if (this.runs[kind] !== run) return;            // replaced while the model loaded
      if (geometry && body.transform) {
        const material = new THREE.MeshStandardMaterial({
          color, roughness: 0.4, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide,
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.matrixAutoUpdate = false;
        mesh.matrix.set(...body.transform.flat());   // row-major, as Matrix4.set takes it
        mesh.renderOrder = 2;
        group.add(mesh);
      }
      if (body.implant_position && body.implant_axis) {
        const axis = new THREE.Vector3(...body.implant_axis).normalize();
        const arrow = new THREE.ArrowHelper(axis, new THREE.Vector3(...body.implant_position), 12, color, 2.2, 1.1);
        arrow.renderOrder = 3;
        arrow.traverse(child => {
          if (child.material) {
            child.material.depthTest = false;
            child.material.transparent = true;
          }
        });
        group.add(arrow);
      }
    }
    onLayer(group);
    group.visible = run.visible;
  }

  setRunVisible(kind, visible) {
    const run = this.runs[kind];
    if (!run) return;
    run.visible = visible;
    run.group.visible = visible;
    this.emit();
  }

  removeRun(kind) {
    const run = this.runs[kind];
    if (!run) return;
    // The library's geometries are kept for the next run, and an ArrowHelper's are shared by
    // every arrow: only the materials go.
    run.group.traverse(child => child.material?.dispose());
    this.root.remove(run.group);
    delete this.runs[kind];
    this.emit();
  }

  clearRuns() {
    for (const kind of Object.keys(this.runs)) this.removeRun(kind);
  }

  // --- a click on a scan body's top face ----------------------------------------------------

  /** While on, a click (no drag) on the scan calls `onPick({ point, normal })`. */
  setPicking(picking, onPick = null) {
    this.picking = Boolean(picking && this.scan);
    this.onPick = this.picking ? onPick : null;
    if (Editor.container) Editor.container.style.cursor = this.picking ? 'crosshair' : '';
    this.emit();
  }

  onPointerDown = event => {
    this.down = this.active && this.picking && event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
  };

  onPointerUp = event => {
    const down = this.down;
    this.down = null;
    if (!down || !this.active || !this.picking || !this.scan) return;
    if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4) return;   // a drag turns the view
    const camera = Editor.control.camera;
    this.raycaster.setFromCamera(getMouseCartesianPosition(event, Editor.container), camera);
    const hit = this.raycaster.intersectObject(this.scan.mesh, false)[0];
    if (!hit?.face) return;
    const normal = hit.face.normal.clone().transformDirection(this.scan.mesh.matrixWorld);
    // The surface's outward side is the one the camera sees; an STL wound the other way
    // would give the inward normal.
    if (normal.dot(this.raycaster.ray.direction) > 0) normal.negate();
    const pick = { point: hit.point.toArray(), normal: normal.toArray() };
    this.setMarker(pick);
    const onPick = this.onPick;
    this.setPicking(false);
    onPick?.(pick);
  };

  setMarker(pick) {
    if (this.marker) {
      this.root.remove(this.marker);
      this.marker.traverse(child => child.material?.dispose());
      this.marker.children[0].geometry.dispose();       // the dot's own sphere
      this.marker = null;
    }
    this.pick = pick;
    if (pick) {
      const marker = new THREE.Group();
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.35, 16, 12),
        new THREE.MeshBasicMaterial({ color: RUN_COLOR.seed, depthTest: false }));
      dot.position.fromArray(pick.point);
      dot.renderOrder = 4;
      marker.add(dot);
      marker.add(new THREE.ArrowHelper(new THREE.Vector3(...pick.normal), dot.position, 5, RUN_COLOR.seed, 1.2, 0.6));
      this.marker = onLayer(marker);
      this.root.add(marker);
    }
    this.emit();
  }

  // --- view -------------------------------------------------------------------------------

  fitView() {
    const control = Editor.control;
    if (!control || !this.active || !this.scan) return;
    const box = new THREE.Box3().setFromObject(this.scan.mesh);
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const offset = control.camera.position.clone().sub(control.target);
    control.target.copy(center);
    control.camera.position.copy(center).add(offset);
    // 70 mm across fills most of the view at zoom 1, the rule CaseScene.fitView uses.
    control.camera.zoom = THREE.MathUtils.clamp(70 / Math.max(size.x, size.y, size.z, 0.01), control.minZoom, control.maxZoom);
    control.camera.updateProjectionMatrix();
    control.update();
  }

  /** Look at one place (a scan body) from where the camera is, closer. */
  focus(position) {
    const control = Editor.control;
    if (!control || !this.active) return;
    const center = new THREE.Vector3(...position);
    const offset = control.camera.position.clone().sub(control.target);
    control.target.copy(center);
    control.camera.position.copy(center).add(offset);
    control.camera.zoom = THREE.MathUtils.clamp(70 / 18, control.minZoom, control.maxZoom);
    control.camera.updateProjectionMatrix();
    control.update();
  }
}

export default new ScanBodyScene();
export { RUN_COLOR };
