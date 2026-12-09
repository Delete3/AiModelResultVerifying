import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

import Editor from '../Editor';
import { loadGeometry } from '../loader/loadGeometry';
import { disposeMesh } from '../tool/SceneTool';

const SCAN_COLOR = { upper: 0xdbe9f6, lower: 0xe9e1f7 };
const CROWN_COLOR = 0xff8a3d;
// Its own slot and its own colour rather than reusing the crown's: an abutment is generated
// FROM a crown, so the two are shown together and telling them apart matters.
const ABUTMENT_COLOR = 0x4dabf7;
// The virtual stump a no-abutment crown was built over. Muted and see-through: it is a
// stand-in the crown's intaglio fits, not a design anyone will use, and the crown's outer
// surface is what should be looked at.
const STUMP_COLOR = 0x8ce99a;
// The library stump of the 「產生支台齒」 tab: the result itself, so solid.
const LIBRARY_STUMP_COLOR = 0xf2c46d;
// PEEK's own beige, and a titanium grey for the base it sits on.
const PEEK_COLOR = 0xe6d3a8;
const TIBASE_COLOR = 0x8d99a6;
const TRANSLUCENT_OPACITY = 0.35;
// A crown's outer shell over a stump: faint enough to see the stump's shape through it.
const CROWN_TRANSLUCENT_OPACITY = 0.3;
// Every model's surface: the 模型預覽's (PreviewScene), and flat-shaded -- each triangle lit as it
// is, as an STL looks there, instead of normals averaged over shared vertices, which hid the mesh's
// facets (the user, 2026-12-03). Display only: geometry, picking and downloads are unchanged.
const SURFACE = { roughness: 0.45, metalness: 0.05, flatShading: true, side: THREE.DoubleSide };
// The built part see-through (step 6: the custom abutment, the PEEK crown), to see the implant axis and the interface inside.
const PART_TRANSLUCENT_OPACITY = 0.4;
// What a section through the implant cuts: every model, the scans too -- uncut, the neighbouring teeth
// and the gum stand between the camera and the cut (tried 2026-12-07). The margin line is not cut.
const SECTION_SLOTS = ['upper', 'lower', 'crown', 'stump', 'abutment', 'peek', 'tibase'];
// The insertion direction arrow, as AIrDesign draws it: green, 10 mm.
const INSERTION_COLOR = 0x2fb344;
const INSERTION_LENGTH = 10;
// The screw channel a job made room for (screw_channel, feature/screw-channel): violet, see-through.
const CHANNEL_COLOR = 0xae3ec9;
const CHANNEL_EXIT_COLOR = 0xf03e3e;

const UPPER_FDI = new Set([11, 12, 13, 14, 15, 16, 17, 18, 21, 22, 23, 24, 25, 26, 27, 28]);

/** Which arch holds a tooth, by FDI numbering. null for anything that is not an FDI. */
const jawOfFdi = fdi => {
  const value = Number(fdi);
  if (!/^[1-4][1-8]$/.test(String(value))) return null;
  return UPPER_FDI.has(value) ? 'upper' : 'lower';
};

/**
 * The case on screen: the two arch scans, the crown, and a read-only reference ring (the
 * margin a pipeline job actually used). One owner for these, so that uploading a scan,
 * receiving a crown and toggling what is visible cannot leave duplicate meshes behind --
 * which is what the old per-result reload did.
 *
 * Scans are shown exactly as uploaded: no centring, no matrix. Their local frame is the
 * frame every margin and every pipeline crown is expressed in.
 */
class CaseScene {
  constructor() {
    this.meshes = { upper: null, lower: null, crown: null, abutment: null, stump: null, peek: null, tibase: null };
    this.files = { upper: null, lower: null };
    this.visible = { upper: true, lower: true, crown: true, abutment: true, stump: true, peek: true, tibase: true, reference: true, channel: true };
    // Set while a PEEK crown has hidden the crown and stump it contains; see setPeek.
    this.peekHid = false;
    this.translucent = false;
    // Step 6 of 「支台齒」 and PEEK abut: a section through the implant (a THREE.Plane, or null) and
    // the built part see-through; both outlive a rebuild. See setSection, setPartTranslucent.
    this.section = null;
    this.partTranslucent = false;
    /** @type {Line2|null} */
    this.referenceRing = null;
    /** @type {THREE.Group|null} the screw channel a job made room for (setScrewChannel) */
    this.channel = null;
    // Bumped whenever a scan mesh is replaced, so anything holding on to a mesh (the margin
    // editor) can tell a re-upload of the same file name from no change at all.
    this.revision = 0;
    this.listeners = new Set();
    this.snapshot = this.makeSnapshot();
    this.frame = null;
  }

  subscribe = listener => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = () => this.snapshot;

  makeSnapshot() {
    return {
      hasUpper: Boolean(this.meshes.upper),
      hasLower: Boolean(this.meshes.lower),
      hasCrown: Boolean(this.meshes.crown),
      hasAbutment: Boolean(this.meshes.abutment),
      hasStump: Boolean(this.meshes.stump),
      hasPeek: Boolean(this.meshes.peek),
      hasTibase: Boolean(this.meshes.tibase),
      hasReference: Boolean(this.referenceRing),
      hasChannel: Boolean(this.channel),
      revision: this.revision,
      upperName: this.files.upper?.name ?? null,
      lowerName: this.files.lower?.name ?? null,
      // What the upper/lower classifier said about each scan (setScanSide); it travels with the mesh.
      upperSide: this.meshes.upper?.userData.jawSide ?? null,
      lowerSide: this.meshes.lower?.userData.jawSide ?? null,
      visible: { ...this.visible },
      translucent: this.translucent,
      crownTranslucent: Boolean(this.meshes.crown?.material.transparent),
    };
  }

  emit() {
    this.snapshot = this.makeSnapshot();
    for (const listener of this.listeners) listener();
  }

  ensureLoop() {
    if (this.frame) return;
    const loop = () => {
      this.frame = requestAnimationFrame(loop);
      if (this.referenceRing && Editor.container) {
        this.referenceRing.material.resolution.set(Editor.container.clientWidth, Editor.container.clientHeight);
      }
    };
    loop();
  }

  // --- scans ------------------------------------------------------------------------------

  /**
   * @param {'upper'|'lower'} jaw
   * @param {File} file
   * @param {THREE.BufferGeometry} [parsed] the file already read (loadGeometry), e.g. to ask which
   *   arch it is before choosing the slot; read here otherwise.
   */
  async setScan(jaw, file, parsed = null) {
    const geometry = parsed ?? await loadGeometry(file);
    if (!geometry) throw new Error(`${file.name} 不是可讀的 STL / PLY / TRI`);
    const firstScan = !this.meshes.upper && !this.meshes.lower;

    this.removeScan(jaw, { silent: true });
    const material = new THREE.MeshStandardMaterial({
      ...SURFACE,
      color: SCAN_COLOR[jaw],
      // Pushed back a little so a margin line lying exactly on the surface draws over it.
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `scan-${jaw}`;
    this.applySection(mesh);
    Editor.scene.add(mesh);

    this.meshes[jaw] = mesh;
    this.files[jaw] = file;
    this.revision += 1;
    this.applyScanLook(jaw);
    if (firstScan) this.fitView();
    this.emit();
    return mesh;
  }

  removeScan(jaw, { silent = false } = {}) {
    const mesh = this.meshes[jaw];
    if (!mesh) return;
    if (this.referenceRing?.parent === mesh) this.clearReferenceRing({ silent: true });
    disposeMesh(mesh);
    mesh.geometry.disposeBoundsTree?.();
    this.meshes[jaw] = null;
    this.files[jaw] = null;
    this.revision += 1;
    if (!silent) this.emit();
  }

  /**
   * Upper and lower trade slots: the scans were in the wrong ones (the classifier said so, or the
   * person did). Each mesh keeps its geometry and what the classifier said about it; its colour,
   * name and visibility follow the new slot. A reference ring is put away (it belongs to a job made
   * with the old arrangement), and the revision moves, so the margin editor lets go of a ring drawn
   * on the old prep arch and a job on screen is put away, as after an upload.
   */
  swapScans() {
    const { upper, lower } = this.meshes;
    if (!upper && !lower) return;
    if (this.referenceRing) this.clearReferenceRing({ silent: true });
    this.meshes.upper = lower;
    this.meshes.lower = upper;
    [this.files.upper, this.files.lower] = [this.files.lower, this.files.upper];
    for (const jaw of ['upper', 'lower']) {
      const mesh = this.meshes[jaw];
      if (!mesh) continue;
      mesh.name = `scan-${jaw}`;
      mesh.material.color.set(SCAN_COLOR[jaw]);
      this.applyScanLook(jaw);
    }
    this.revision += 1;
    this.emit();
  }

  /**
   * Record what the upper/lower classifier said about a scan mesh ({ pending } while asking,
   * { error } or { logit, pUpper, confident, pairMargin, singleLogit }). Kept on the mesh, so it
   * follows the scan through swapScans and goes with it when the scan is replaced; an answer for a
   * scan no longer on screen is dropped. Does not move the revision: nothing drawn changes.
   * @param {THREE.Mesh} mesh
   * @param {object|null} side
   */
  setScanSide(mesh, side) {
    if (!mesh || (mesh !== this.meshes.upper && mesh !== this.meshes.lower)) return;
    mesh.userData.jawSide = side;
    this.emit();
  }

  applyScanLook(jaw) {
    const mesh = this.meshes[jaw];
    if (!mesh) return;
    mesh.visible = this.visible[jaw];
    mesh.material.transparent = this.translucent;
    mesh.material.opacity = this.translucent ? TRANSLUCENT_OPACITY : 1;
    mesh.material.depthWrite = !this.translucent;
    mesh.material.needsUpdate = true;
  }

  /**
   * Preview-only transform, for the direct FlowToothSDF path whose crowns come back in the
   * frame of the jaw matrices the user supplied. Pass null to return to the uploaded frame.
   * @param {'upper'|'lower'} jaw
   * @param {THREE.Matrix4|null} matrix
   */
  setScanMatrix(jaw, matrix) {
    const mesh = this.meshes[jaw];
    if (!mesh) return;
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(matrix ?? new THREE.Matrix4());
    mesh.matrixWorldNeedsUpdate = true;
    mesh.updateMatrixWorld(true);
  }

  resetScanMatrices() {
    this.setScanMatrix('upper', null);
    this.setScanMatrix('lower', null);
  }

  // --- crown ------------------------------------------------------------------------------

  /**
   * @param {Blob} blob a PLY
   * `translucent`: the crown's outer shell over a stump (牙冠設計, 支台齒), drawn see-through over
   * the stump inside it; setCrownTranslucent switches it either way afterwards.
   */
  async setCrown(blob, fileName = 'crown.ply', { translucent = false } = {}) {
    const geometry = await loadGeometry(new File([blob], fileName, { type: 'model/ply' }));
    if (!geometry) throw new Error('無法解析回傳的牙冠模型');
    this.clearCrown({ silent: true });
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ ...SURFACE, color: CROWN_COLOR }));
    mesh.name = 'crown';
    this.applyCrownLook(mesh, translucent);
    this.applySection(mesh);
    mesh.visible = this.visible.crown;
    Editor.scene.add(mesh);
    this.meshes.crown = mesh;
    this.emit();
    return mesh;
  }

  applyCrownLook(mesh, translucent) {
    mesh.material.transparent = translucent;
    mesh.material.opacity = translucent ? CROWN_TRANSLUCENT_OPACITY : 1;
    mesh.material.depthWrite = !translucent;
    mesh.material.needsUpdate = true;
    // Drawn after the stump (1), so the stump shows through it.
    mesh.renderOrder = translucent ? 3 : 2;
  }

  setCrownTranslucent(translucent) {
    if (!this.meshes.crown) return;
    this.applyCrownLook(this.meshes.crown, translucent);
    this.emit();
  }

  /**
   * After clearCrown, for the next job: its layers start shown. A layer hidden for the last job
   * would otherwise stay hidden -- and with step 6's abutment hidden, rebuilding it (which hides
   * the stump) would leave nothing inside the crown.
   */
  showResultLayers() {
    for (const key of ['crown', 'stump', 'abutment', 'peek', 'tibase']) {
      this.visible[key] = true;
      if (this.meshes[key]) this.meshes[key].visible = true;
    }
    this.visible.channel = true;
    if (this.channel) this.channel.visible = true;
    this.emit();
  }

  // The stump goes with the crown: it describes how that one crown was built, so a stump
  // left on screen beside a different job's crown would be describing the wrong result.
  clearCrown({ silent = false } = {}) {
    this.clearStump({ silent: true });
    this.clearScrewChannel({ silent: true });
    this.clearPeek({ silent: true });
    this.clearCustomAbutment({ silent: true });
    if (!this.meshes.crown) {
      if (!silent) this.emit();
      return;
    }
    disposeMesh(this.meshes.crown);
    this.meshes.crown = null;
    if (!silent) this.emit();
  }

  // --- virtual stump ----------------------------------------------------------------------

  /**
   * The virtual preparation a no-abutment crown was built over (virtual_prep.ply), in the
   * frame of the uploaded scans like the crown.
   * @param {Blob} blob a PLY
   */
  async setStump(blob, fileName = 'virtual_prep.ply', { solid = false } = {}) {
    const geometry = await loadGeometry(new File([blob], fileName, { type: 'model/ply' }));
    if (!geometry) throw new Error('無法解析回傳的虛擬支台齒');
    this.clearStump({ silent: true });
    // `solid`: the library stump of the 「產生支台齒」 tab, which IS the result there (an
    // abutment's upper part), so it is shown opaque like a crown rather than as a stand-in.
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial(solid ? {
      ...SURFACE,
      color: LIBRARY_STUMP_COLOR,
    } : {
      ...SURFACE,
      color: STUMP_COLOR,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    }));
    mesh.name = 'virtual-stump';
    mesh.renderOrder = 1;
    this.applySection(mesh);
    mesh.visible = this.visible.stump;
    Editor.scene.add(mesh);
    this.meshes.stump = mesh;
    this.emit();
    return mesh;
  }

  clearStump({ silent = false } = {}) {
    if (!this.meshes.stump) return;
    disposeMesh(this.meshes.stump);
    this.meshes.stump = null;
    if (!silent) this.emit();
  }

  // --- PEEK crown and its titanium base ----------------------------------------------------

  setSolid(slot, geometry, material, renderOrder) {
    if (this.meshes[slot]) disposeMesh(this.meshes[slot]);
    this.meshes[slot] = null;
    if (!geometry) return null;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = slot;
    mesh.renderOrder = renderOrder;
    this.applySection(mesh);
    mesh.visible = this.visible[slot];
    Editor.scene.add(mesh);
    this.meshes[slot] = mesh;
    return mesh;
  }

  /**
   * The PEEK crown built in this browser (src/utils/function/peek/): the outer shell, the
   * lower part and the titanium-base interface as one mesh, and the titanium base (or
   * null), both in the uploaded frame. The PEEK crown contains the crown's outer shell
   * almost vertex for vertex, so the two would fight for the same pixels: the crown and the
   * stump are hidden while it is shown, and shown again when it goes. Replacing it (a
   * rebuild) keeps them hidden. The geometries are owned by the scene from here on.
   * @param {THREE.BufferGeometry} peekGeometry
   * @param {THREE.BufferGeometry|null} tibaseGeometry
   */
  setPeek(peekGeometry, tibaseGeometry = null) {
    const mesh = this.setSolid('peek', peekGeometry, new THREE.MeshStandardMaterial({ ...SURFACE, color: PEEK_COLOR }), 2);
    if (mesh) this.applyPartLook(mesh);
    this.setSolid('tibase', tibaseGeometry, new THREE.MeshStandardMaterial({ ...SURFACE, color: TIBASE_COLOR }), 3);
    if (!this.peekHid) {
      this.peekHid = true;
      this.visible.crown = false;
      this.visible.stump = false;
      if (this.meshes.crown) this.meshes.crown.visible = false;
      if (this.meshes.stump) this.meshes.stump.visible = false;
    }
    this.emit();
  }

  clearPeek({ silent = false } = {}) {
    for (const slot of ['peek', 'tibase']) {
      if (this.meshes[slot]) {
        disposeMesh(this.meshes[slot]);
        this.meshes[slot] = null;
      }
    }
    if (this.peekHid) {
      this.peekHid = false;
      this.visible.crown = true;
      this.visible.stump = true;
      if (this.meshes.crown) this.meshes.crown.visible = true;
      if (this.meshes.stump) this.meshes.stump.visible = true;
    }
    if (!silent) this.emit();
  }

  // --- abutment ---------------------------------------------------------------------------

  /**
   * FSAbutment's result. Like the crown it arrives in the frame of the scans it was made
   * from, so it is added as uploaded -- no matrix, no centring.
   * @param {Blob} blob a PLY
   */
  async setAbutment(blob, fileName = 'abutment.ply') {
    const geometry = await loadGeometry(new File([blob], fileName, { type: 'model/ply' }));
    if (!geometry) throw new Error('無法解析回傳的 abutment 模型');
    this.clearAbutment({ silent: true });
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ ...SURFACE, color: ABUTMENT_COLOR }));
    mesh.name = 'abutment';
    // Above the crown, which is 2: the abutment sits inside it and would otherwise be
    // hidden by the crown's own surface the moment both are shown.
    mesh.renderOrder = 3;
    mesh.visible = this.visible.abutment;
    Editor.scene.add(mesh);
    this.meshes.abutment = mesh;
    this.emit();
    return mesh;
  }

  clearAbutment({ silent = false } = {}) {
    if (!this.meshes.abutment) return;
    disposeMesh(this.meshes.abutment);
    this.meshes.abutment = null;
    this.customAbutment = false;
    if (!silent) this.emit();
  }

  // --- custom abutment (「產生支台齒」 step 5) -----------------------------------------------

  /**
   * A custom abutment built in this browser (src/views/stump/abutmentBuilder.js): the stump,
   * the emergence lofted from the margin down to the implant interface, and the interface, as
   * one mesh; and the titanium base, or null. Uploaded frame; the geometries are owned by the
   * scene from here on. It goes in the abutment slot (FSAbutment's) and contains the stump
   * almost vertex for vertex, so the stump is hidden while it is shown, as for the PEEK crown.
   * @param {THREE.BufferGeometry} abutmentGeometry
   * @param {THREE.BufferGeometry|null} tibaseGeometry
   */
  setCustomAbutment(abutmentGeometry, tibaseGeometry = null) {
    // Flat-shaded like everything here (SURFACE): the builder welds the mesh and smooths its
    // normals, which hid the facets QC checks (the shoulder's mesh, 2026-12-01).
    const mesh = this.setSolid('abutment', abutmentGeometry, new THREE.MeshStandardMaterial({ ...SURFACE, color: ABUTMENT_COLOR }), 2);
    if (mesh) this.applyPartLook(mesh);
    this.setSolid('tibase', tibaseGeometry, new THREE.MeshStandardMaterial({ ...SURFACE, color: TIBASE_COLOR }), 4);
    this.customAbutment = true;
    if (!this.abutmentHid) {
      this.abutmentHid = true;
      this.visible.stump = false;
      if (this.meshes.stump) this.meshes.stump.visible = false;
    }
    this.emit();
  }

  /** Only a custom abutment: FSAbutment's result in the same slot is left alone. */
  clearCustomAbutment({ silent = false } = {}) {
    if (this.customAbutment) {
      for (const slot of ['abutment', 'tibase']) {
        if (this.meshes[slot]) {
          disposeMesh(this.meshes[slot]);
          this.meshes[slot] = null;
        }
      }
      this.customAbutment = false;
    }
    if (this.abutmentHid) {
      this.abutmentHid = false;
      this.visible.stump = true;
      if (this.meshes.stump) this.meshes.stump.visible = true;
    }
    if (!silent) this.emit();
  }

  /**
   * The part built in this browser (the custom abutment, the PEEK crown) see-through, or solid
   * again: to see the implant's axis, the interface and the titanium base inside it. Kept for the
   * next rebuild. FSAbutment's result in the abutment slot is left alone. No emit, as for the
   * arrow below.
   */
  setPartTranslucent(translucent) {
    this.partTranslucent = translucent;
    if (this.customAbutment && this.meshes.abutment) this.applyPartLook(this.meshes.abutment);
    if (this.meshes.peek) this.applyPartLook(this.meshes.peek);
  }

  applyPartLook(mesh) {
    const translucent = this.partTranslucent;
    mesh.material.transparent = translucent;
    mesh.material.opacity = translucent ? PART_TRANSLUCENT_OPACITY : 1;
    mesh.material.depthWrite = !translucent;
    mesh.material.needsUpdate = true;
  }

  // --- section through the implant (step 6 of 「支台齒」 and PEEK abut) ----------------------

  /**
   * Cut the result away on one side of `plane` (uploaded frame; what lies on the side its normal
   * points to stays), or null for no cut: a section through the implant, to see how much
   * abutment or PEEK is left around it. Every model is cut, the scans too (SECTION_SLOTS); the margin
   * line is not. The margin editor still picks on the scan where it is cut away, as it does
   * through a hidden one. Every material holds the same Plane, so moving it (the implant moved)
   * needs no call; a mesh made later (a rebuild) gets it too. The cut is not capped: the far
   * wall's inside shows through it. No emit, as for the arrow below.
   * @param {THREE.Plane|null} plane
   */
  setSection(plane) {
    if (plane && Editor.renderer) Editor.renderer.localClippingEnabled = true;
    if (plane === this.section) return;
    this.section = plane;
    for (const slot of SECTION_SLOTS) if (this.meshes[slot]) this.applySection(this.meshes[slot]);
  }

  applySection(mesh) {
    mesh.material.clippingPlanes = this.section ? [this.section] : null;
    mesh.material.needsUpdate = true;
  }

  // --- insertion direction (「產生支台齒」) -----------------------------------------------

  /**
   * An arrow from `center` along `axis`, both in the frame of the uploaded scans: the
   * insertion direction the 「產生支台齒」 tab will send. Placed through the arch mesh's
   * current matrix; it cannot be picked, so the margin editor's clicks go through it. null
   * clears it. No emit: nothing on the panels reads it, and the panel redraws it on scene
   * changes, which an emit here would turn into a loop.
   * @param {'upper'|'lower'|null} jaw
   * @param {THREE.Vector3|null} center
   * @param {THREE.Vector3|null} axis
   */
  setInsertionArrow(jaw, center, axis) {
    this.clearInsertionArrow();
    const mesh = jaw && this.meshes[jaw];
    if (!mesh || !center || !axis) return;
    mesh.updateMatrixWorld();
    const position = center.clone().applyMatrix4(mesh.matrixWorld);
    const direction = axis.clone().transformDirection(mesh.matrixWorld);
    const material = new THREE.MeshStandardMaterial({ color: INSERTION_COLOR, roughness: 0.4, metalness: 0 });
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, INSERTION_LENGTH, 16), material);
    shaft.position.y = INSERTION_LENGTH / 2;
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.35, 1.2, 24), material);
    head.position.y = INSERTION_LENGTH + 0.6;
    const arrow = new THREE.Group();
    arrow.add(shaft, head);
    arrow.traverse(child => { child.raycast = () => {}; });
    arrow.name = 'insertion-arrow';
    arrow.renderOrder = 5;
    arrow.position.copy(position);
    arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
    Editor.scene.add(arrow);
    this.insertionArrow = arrow;
  }

  clearInsertionArrow() {
    if (!this.insertionArrow) return;
    Editor.scene.remove(this.insertionArrow);
    const [shaft, head] = this.insertionArrow.children;
    shaft.geometry.dispose();
    head.geometry.dispose();
    shaft.material.dispose();
    this.insertionArrow = null;
  }

  /**
   * Look down `axis` at `center` (uploaded frame, through the arch mesh's matrix): the view
   * along an insertion direction, where every undercut is out of sight. Keeps the zoom.
   */
  viewAlong(jaw, center, axis) {
    const mesh = this.meshes[jaw];
    const control = Editor.control;
    if (!mesh || !control || !center || !axis) return;
    mesh.updateMatrixWorld();
    const target = center.clone().applyMatrix4(mesh.matrixWorld);
    const direction = axis.clone().transformDirection(mesh.matrixWorld);
    const distance = Math.max(control.camera.position.distanceTo(control.target), 50);
    // The screen's up: the current one where it is not along the axis, else the scan's +Y.
    const up = control.camera.up.clone().projectOnPlane(direction);
    if (up.lengthSq() < 1e-6) up.set(0, 1, 0).transformDirection(mesh.matrixWorld).projectOnPlane(direction);
    control.target.copy(target);
    control.camera.position.copy(target).addScaledVector(direction, distance);
    control.camera.up.copy(up.normalize());
    control.camera.lookAt(target);
    control.camera.updateProjectionMatrix();
    control.update();
  }

  // --- screw channel (screw_channel, feature/screw-channel) ----------------------------------

  /**
   * The cavity a job made room for, from the manifest's screw_channel record (positions and axes
   * under `original`, the frame of the uploaded scans, like the stump): the screw along the implant
   * from its platform (a disc) to the pivot, the channel from the pivot along its own axis to past
   * its opening, see-through, with the axis drawn as a line and the opening's centre as a red dot.
   * Not pickable. Goes with the crown (clearCrown), since it describes that job.
   * @param {object|null} record manifest.screw_channel
   */
  setScrewChannel(record) {
    this.clearScrewChannel({ silent: true });
    const at = value => (Array.isArray(value?.original) ? new THREE.Vector3(...value.original) : null);
    const axis = at(record?.axis);
    const pivot = at(record?.pivot);
    const platform = at(record?.platform);
    const implantAxis = at(record?.implant_axis);
    if (!axis || !pivot || !platform || !implantAxis) {
      this.emit();
      return;
    }
    axis.normalize();
    implantAxis.normalize();
    const radius = Number(record.params?.radius_mm ?? 1.05);
    // Along the channel from the pivot: to 1.5 mm past the opening's top (or 8 mm without one).
    const length = Math.max(3, Number(record.exit?.highest_mm ?? 6.5) + 1.5);
    const surface = new THREE.MeshStandardMaterial({
      color: CHANNEL_COLOR, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide, roughness: 0.5,
    });
    const up = new THREE.Vector3(0, 1, 0);
    const tube = (from, direction, span) => {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, span, 48, 1, true), surface);
      mesh.position.copy(from).addScaledVector(direction, span / 2);
      mesh.quaternion.setFromUnitVectors(up, direction);
      return mesh;
    };
    const group = new THREE.Group();
    group.name = 'screw-channel';
    const screw = pivot.distanceTo(platform);
    if (screw > 0.05) group.add(tube(platform, implantAxis, screw));
    group.add(tube(pivot, axis, length));
    const disc = new THREE.Mesh(new THREE.CircleGeometry(radius * 1.7, 48), new THREE.MeshBasicMaterial({
      color: CHANNEL_COLOR, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide,
    }));
    disc.position.copy(platform);
    disc.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), implantAxis);
    group.add(disc);
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([platform, pivot, pivot.clone().addScaledVector(axis, length + 2)]),
      new THREE.LineBasicMaterial({ color: CHANNEL_COLOR, depthTest: false }),
    );
    group.add(line);
    const exit = at(record.exit?.centre);
    if (exit) {
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), new THREE.MeshBasicMaterial({ color: CHANNEL_EXIT_COLOR, depthTest: false }));
      dot.position.copy(exit);
      group.add(dot);
    }
    group.traverse(child => {
      child.raycast = () => {};
      child.renderOrder = 4;
    });
    group.visible = this.visible.channel;
    Editor.scene.add(group);
    this.channel = group;
    this.emit();
  }

  clearScrewChannel({ silent = false } = {}) {
    if (!this.channel) return;
    Editor.scene.remove(this.channel);
    this.channel.traverse(child => {
      child.geometry?.dispose();
      child.material?.dispose();
    });
    this.channel = null;
    if (!silent) this.emit();
  }

  // --- reference ring ---------------------------------------------------------------------

  /**
   * A read-only ring drawn on a scan: the margin a job actually used, in the uploaded frame.
   * @param {'upper'|'lower'} jaw
   * @param {number[][]} points
   */
  setReferenceRing(jaw, points) {
    this.clearReferenceRing({ silent: true });
    const mesh = this.meshes[jaw];
    if (!mesh || points.length < 2) {
      this.emit();
      return;
    }
    const flat = [];
    for (const [x, y, z] of [...points, points[0]]) flat.push(x, y, z);
    const geometry = new LineGeometry();
    geometry.setPositions(flat);
    const material = new LineMaterial({ color: 0x1098ad, linewidth: 2, worldUnits: false, dashed: false });
    material.polygonOffset = true;
    material.polygonOffsetFactor = -4;
    material.polygonOffsetUnits = -4;
    this.referenceRing = new Line2(geometry, material);
    this.referenceRing.name = 'reference-margin';
    this.referenceRing.renderOrder = 3;
    this.referenceRing.visible = this.visible.reference;
    this.referenceRing.userData.points = points;
    mesh.add(this.referenceRing);
    this.ensureLoop();
    this.emit();
  }

  clearReferenceRing({ silent = false } = {}) {
    if (!this.referenceRing) return;
    this.referenceRing.parent?.remove(this.referenceRing);
    this.referenceRing.geometry.dispose();
    this.referenceRing.material.dispose();
    this.referenceRing = null;
    if (!silent) this.emit();
  }

  // --- display ----------------------------------------------------------------------------

  /** @param {'upper'|'lower'|'crown'|'abutment'|'stump'|'peek'|'tibase'|'reference'|'channel'} key */
  setVisible(key, visible) {
    this.visible[key] = visible;
    if (key === 'upper' || key === 'lower') this.applyScanLook(key);
    else if (key === 'crown' && this.meshes.crown) this.meshes.crown.visible = visible;
    else if (key === 'abutment' && this.meshes.abutment) this.meshes.abutment.visible = visible;
    else if (key === 'stump' && this.meshes.stump) this.meshes.stump.visible = visible;
    else if ((key === 'peek' || key === 'tibase') && this.meshes[key]) this.meshes[key].visible = visible;
    else if (key === 'reference' && this.referenceRing) this.referenceRing.visible = visible;
    else if (key === 'channel' && this.channel) this.channel.visible = visible;
    this.emit();
  }

  setTranslucent(translucent) {
    this.translucent = translucent;
    this.applyScanLook('upper');
    this.applyScanLook('lower');
    this.emit();
  }

  /** Frame every model shown (scans, crown, stump, abutment, PEEK crown, titanium base), or the given objects. */
  fitView(objects) {
    const control = Editor.control;
    if (!control) return;
    const targets = objects ?? Object.values(this.meshes).filter(mesh => mesh?.visible);
    if (!targets.length) return;

    const box = new THREE.Box3();
    for (const object of targets) box.expandByObject(object);
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const offset = control.camera.position.clone().sub(control.target);
    control.target.copy(center);
    control.camera.position.copy(center).add(offset);
    control.camera.zoom = THREE.MathUtils.clamp(70 / Math.max(size.x, size.y, size.z, 1), 0.4, 8);
    control.camera.updateProjectionMatrix();
    control.update();
  }

  /** Frame a ring on a scan, close enough to work on it. */
  focusRing(jaw, points) {
    const mesh = this.meshes[jaw];
    const control = Editor.control;
    if (!mesh || !control || !points?.length) return;
    const box = new THREE.Box3().setFromPoints(points.map(p => (
      Array.isArray(p) ? new THREE.Vector3(p[0], p[1], p[2]) : p.clone()
    )));
    box.applyMatrix4(mesh.matrixWorld);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const offset = control.camera.position.clone().sub(control.target);
    control.target.copy(center);
    control.camera.position.copy(center).add(offset);
    control.camera.zoom = THREE.MathUtils.clamp(25 / Math.max(size.x, size.y, size.z, 1), 0.4, 8);
    control.camera.updateProjectionMatrix();
    control.update();
  }
}

export default new CaseScene();
export { jawOfFdi };
