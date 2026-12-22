import { useSyncExternalStore } from 'react';
import * as THREE from 'three';

import Editor from '../../Editor';
import { planMatrix } from '../ToothSsmV2Api';
import { FDI_PALETTE, JAWS, geometryOf, isTooth } from './orthoScan';

// The AI分牙・排牙 tab's 3D view: the two scans, a segmentation painted on them, the whole teeth, and
// the teeth after the arrangement. Like the other tabs with a view of their own it shares the one scene
// and camera and draws on its own layer (0 the case, 1 the preview, 3 AI排牙 API v1).
const ORTHO_LAYER = 2;

// Everything is in the frame of the scans as uploaded: labels cut those very faces, each service maps its
// teeth back to them, and an arrangement is one matrix per tooth in that frame.

const RAW_COLOR = { upper: 0xdbe9f6, lower: 0xe9e1f7 };
const GUM_RGB = [0.72, 0.52, 0.52];
const UNNUMBERED_RGB = [0.13, 0.13, 0.15];
const GHOST_HEX = '#9aa3ad';
// ToothRoot's own two colours for a tooth it made: what the scanner saw, and what the model made up.
// Its teeth carry them; here only for the legend.
const SCANNED_HEX = '#1f6b78';
const GENERATED_HEX = '#a33b62';

// raw the scans, seg the segmentation, teeth the whole teeth, aligned after 排牙, compare before (ghost) and after
const STAGES = ['raw', 'seg', 'teeth', 'aligned', 'compare'];
const ZOOM = { min: 0.1, max: 40 };

const makeLabel = text => {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(20, 24, 31, 0.78)';
  ctx.beginPath();
  ctx.roundRect(8, 8, 112, 48, 14);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 34px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 64, 33);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  // Always readable: a label sits at the crown's centre, which is inside the tooth.
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, depthWrite: false, transparent: true }));
  sprite.scale.set(5, 2.5, 1);
  sprite.renderOrder = 20;
  return sprite;
};

/** Faces of a mesh by `pick(label)`, coloured by label, smooth-shaded, with no vertex shared by two labels. */
const paintedGeometry = (mesh, normals, labels, pick, colorOf) => {
  let n = 0;
  for (const label of labels) if (pick(label)) n += 1;
  const position = new Float32Array(9 * n);
  const normal = new Float32Array(9 * n);
  const color = new Float32Array(9 * n);
  let o = 0;
  for (let f = 0; f < labels.length; f++) {
    if (!pick(labels[f])) continue;
    const rgb = colorOf(labels[f]);
    for (let c = 0; c < 3; c++) {
      const v = 3 * mesh.index[3 * f + c];
      for (let k = 0; k < 3; k++, o++) {
        position[o] = mesh.position[v + k];
        normal[o] = normals[v + k];
        color[o] = rgb[k];
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
  return geometry;
};

class OrthoScene {
  constructor() {
    this.active = false;
    /** @type {THREE.Group|null} */
    this.root = null;
    this.views = { other: null, mine: null };
    this.otherZoom = null;
    // every object drawn: { kind: raw | crowns | gum | label | teeth | aligned, jaw, fdi } in its userData
    this.objects = [];
    this.stage = 'raw';
    this.show = { upper: true, lower: true, gum: true, labels: true, arch: false };
    this.archOpacity = 1;
    this.ghostOpacity = 0.35;
    this.teethColor = 'fdi';     // or 'source': ToothRoot's scanned / generated colours
    this.hiddenTeeth = new Set();
    this.listeners = new Set();
    this.snapshot = this.makeSnapshot();
  }

  // --- React bridge -----------------------------------------------------------------------

  subscribe = listener => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.snapshot;

  count(kind) {
    return this.objects.filter(o => o.userData.kind === kind).length;
  }

  makeSnapshot() {
    return {
      has: { raw: this.count('raw') > 0, seg: this.count('crowns') > 0, teeth: this.count('teeth') > 0, aligned: this.count('aligned') > 0 },
      ownColors: this.objects.some(o => o.userData.kind === 'teeth' && o.userData.hasColor),
      stage: this.stage,
      show: { ...this.show },
      archOpacity: this.archOpacity,
      ghostOpacity: this.ghostOpacity,
      teethColor: this.teethColor,
      hiddenTeeth: [...this.hiddenTeeth],
    };
  }

  // --- lifecycle --------------------------------------------------------------------------

  /** Once, after the editor exists and its lights and axes are in the scene. */
  init() {
    if (this.root || !Editor.scene) return;
    // A hot reload replaces this module, and leaves the old one's group behind.
    Editor.scene.getObjectByName('ortho')?.removeFromParent();
    this.root = new THREE.Group();
    this.root.name = 'ortho';
    Editor.scene.add(this.root);
    // Lights are culled by layer like everything else.
    Editor.scene.traverse(object => {
      if (object.isLight || object.type === 'AxesHelper') object.layers.enable(ORTHO_LAYER);
    });
  }

  /**
   * Switch the camera to this tab's layer, or back to the case. Call setActive(false) on the tab being
   * left before setActive(true) on the one being entered: each saves the view it is handing back.
   */
  setActive(active) {
    this.init(); // a hot reload brings a new OrthoScene to an editor that is already there
    const control = Editor.control;
    if (!this.root || !control || active === this.active) return;
    this.views[this.active ? 'mine' : 'other'] = this.saveView();
    this.active = active;
    control.camera.layers.set(active ? ORTHO_LAYER : 0);
    if (active) {
      this.otherZoom = { min: control.minZoom, max: control.maxZoom };
      control.minZoom = ZOOM.min;
      control.maxZoom = ZOOM.max;
    } else if (this.otherZoom) {
      control.minZoom = this.otherZoom.min;
      control.maxZoom = this.otherZoom.max;
    }
    const view = this.views[active ? 'mine' : 'other'];
    if (view) this.restoreView(view);
    this.look();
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

  // --- content ----------------------------------------------------------------------------

  add(object, userData) {
    object.userData = userData;
    object.layers.set(ORTHO_LAYER);
    this.root.add(object);
    this.objects.push(object);
  }

  addMesh(geometry, userData, options = {}) {
    this.add(new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
      roughness: 0.45, metalness: 0.04, side: THREE.DoubleSide, ...options,
    })), userData);
  }

  /** Take away what `match(userData)` says. */
  remove(match) {
    this.objects = this.objects.filter(object => {
      if (!match(object.userData)) return true;
      object.geometry?.dispose();
      object.material.map?.dispose();
      object.material.dispose();
      this.root.remove(object);
      return false;
    });
  }

  /** The scans as they are. Whatever was drawn before goes. */
  setScans(scans) {
    this.init(); // after a hot reload the panel's effects run before App's
    this.remove(() => true);
    for (const jaw of JAWS) {
      if (scans[jaw]) this.addMesh(geometryOf(scans[jaw].mesh), { kind: 'raw', jaw }, { color: RAW_COLOR[jaw], roughness: 0.5 });
    }
    this.hiddenTeeth.clear();
    this.stage = 'raw';
    this.look();
  }

  /** A segmentation painted on the scans, gum apart, with a number over each crown; null takes it away. */
  setSegmentation(scans, seg) {
    this.remove(({ kind }) => kind === 'crowns' || kind === 'gum' || kind === 'label');
    const rgb = new Map();
    const color = new THREE.Color();
    const colorOf = label => {
      if (label === 0) return GUM_RGB;
      if (label === 254) return UNNUMBERED_RGB;
      if (!rgb.has(label)) {
        color.set(FDI_PALETTE[label] ?? '#cccccc');
        rgb.set(label, [color.r, color.g, color.b]);
      }
      return rgb.get(label);
    };
    // behind the whole teeth where the two coincide (a tooth's crown is the scan's own surface)
    const options = { vertexColors: true, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 };
    for (const jaw of JAWS) {
      const labels = seg?.labels[jaw];
      if (!labels) continue;
      const { mesh } = scans[jaw];
      const smooth = geometryOf(mesh);
      const normals = smooth.getAttribute('normal').array;
      this.addMesh(paintedGeometry(mesh, normals, labels, isTooth, colorOf), { kind: 'crowns', jaw }, options);
      this.addMesh(paintedGeometry(mesh, normals, labels, label => !isTooth(label), colorOf), { kind: 'gum', jaw }, options);
      smooth.dispose();
      for (const tooth of seg.teeth[jaw]) {
        const sprite = makeLabel(String(tooth.fdi));
        sprite.position.fromArray(tooth.centre);
        this.add(sprite, { kind: 'label', jaw, fdi: tooth.fdi });
      }
    }
    this.look();
  }

  /** The teeth before the arrangement: [{ jaw, fdi, geometry }]; they are the scene's to keep. */
  setTeeth(teeth) {
    this.remove(({ kind }) => kind === 'teeth');
    this.addTeeth('teeth', teeth);
  }

  /** The same teeth moved by plan.json's matrices; a tooth it has no matrix for stays. */
  setAligned(teeth, plan) {
    this.remove(({ kind }) => kind === 'aligned');
    if (!plan) {
      this.look();
      return;
    }
    const moves = new Map(JAWS.flatMap(jaw => (plan.jaws?.[jaw]?.teeth ?? []).map(t => [t.fdi, planMatrix(t.matrix)])));
    this.addTeeth('aligned', teeth.map(({ jaw, fdi, geometry }) => {
      const moved = geometry.clone();
      if (moves.has(fdi)) moved.applyMatrix4(moves.get(fdi));
      return { jaw, fdi, geometry: moved };
    }));
  }

  addTeeth(kind, teeth) {
    for (const { jaw, fdi, geometry } of teeth) {
      if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
      this.addMesh(geometry, { kind, jaw, fdi, hasColor: Boolean(geometry.getAttribute('color')) }, { color: 0xffffff });
    }
    this.look();
  }

  // --- look -------------------------------------------------------------------------------

  /** Everything's visibility and colour from the settings. */
  look() {
    const { stage, show } = this;
    const before = stage === 'teeth' || stage === 'compare';
    const arch = stage === 'seg' || (stage === 'teeth' && show.arch);
    for (const object of this.objects) {
      const { kind, jaw, fdi, hasColor } = object.userData;
      const m = object.material;
      const tooth = !this.hiddenTeeth.has(fdi);
      let on = show[jaw];
      let opacity = 1;
      if (kind === 'raw') {
        on &&= stage === 'raw';
        opacity = this.archOpacity;
      } else if (kind === 'crowns' || kind === 'gum') {
        on &&= arch && (kind === 'crowns' || show.gum);
        opacity = this.archOpacity;
      } else if (kind === 'label') {
        on &&= (stage === 'seg' || stage === 'teeth') && show.labels && tooth;
      } else {
        on &&= (kind === 'teeth' ? before : stage === 'aligned' || stage === 'compare') && tooth;
        const ghost = kind === 'teeth' && stage === 'compare';
        const own = !ghost && hasColor && this.teethColor === 'source';
        m.vertexColors = own;
        m.color.set(own ? '#ffffff' : ghost ? GHOST_HEX : (FDI_PALETTE[fdi] ?? '#cccccc'));
        opacity = ghost ? this.ghostOpacity : 1;
      }
      object.visible = on;
      if (kind === 'label') continue;
      m.opacity = opacity;
      m.transparent = opacity < 1;
      m.depthWrite = opacity === 1;
      m.needsUpdate = true;
    }
    this.snapshot = this.makeSnapshot();
    for (const listener of this.listeners) listener();
  }

  setStage(stage) {
    if (STAGES.includes(stage)) this.stage = stage;
    this.look();
  }

  setShow(key, value) {
    this.show[key] = value;
    this.look();
  }

  /** One of archOpacity, ghostOpacity, teethColor. */
  set(key, value) {
    this[key] = value;
    this.look();
  }

  setToothVisible(fdi, visible) {
    if (visible) this.hiddenTeeth.delete(fdi);
    else this.hiddenTeeth.add(fdi);
    this.look();
  }

  // --- view -------------------------------------------------------------------------------

  /** Frame what is visible, or one tooth. */
  fitView(fdi = null) {
    const control = Editor.control;
    if (!control || !this.active || !this.root) return;
    const box = new THREE.Box3();
    for (const object of this.objects) {
      if (!object.visible) continue;
      if (fdi === null ? object.isMesh : object.userData.fdi === fdi && object.isMesh) box.expandByObject(object);
    }
    if (box.isEmpty() && fdi !== null) {
      // no whole tooth on screen: around its crown
      const label = this.objects.find(o => o.userData.kind === 'label' && o.userData.fdi === fdi);
      if (label) box.setFromCenterAndSize(label.position, new THREE.Vector3(14, 14, 14));
    }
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
}

const orthoScene = new OrthoScene();
/** What the tab's view has and shows. */
const useOrthoScene = () => useSyncExternalStore(orthoScene.subscribe, orthoScene.getSnapshot);

export default orthoScene;
export { GENERATED_HEX, SCANNED_HEX, useOrthoScene };
