import * as THREE from 'three';

import Editor from '../../utils/Editor';

// The implant drawn as a sketch: a bone-level implant's usual size (the library's parts are the
// interface and the Ti-base, not the implant itself).
const IMPLANT_DIAMETER_MM = 4.1;
const IMPLANT_LENGTH_MM = 10;
const APEX_MM = 1.5;
// The axis is drawn from the apex up through the abutment to the tilt handle, this far above the platform.
const AXIS_ABOVE_MM = 14;
const HANDLE_RADIUS_MM = 0.55;
const PLATFORM_RING_MM = 2.6;
const TIP_RING_MM = 1.6;
const RING_SAMPLES = 24;
// A handle is picked within this many pixels of it, whatever the zoom.
const PICK_PX = 14;
// A press that moves less than this is a click: nothing changes and nothing rebuilds.
const DRAG_START_PX = 3;
const IMPLANT_COLOR = 0x8d99a6;
const MOVE_COLOR = 0xf08c00;
const TILT_COLOR = 0xd6336c;
const HOVER_COLOR = 0xfab005;
// Above everything else, and drawn through it: the handles stay grabbable inside the abutment and the gum.
const HANDLE_ORDER = 20;

const UP = new THREE.Vector3(0, 1, 0);

/** Points around a ring of `radius` across the local Y axis at height `y`. */
const ringPoints = (radius, y) => Array.from({ length: RING_SAMPLES }, (_, i) => {
  const angle = (2 * Math.PI * i) / RING_SAMPLES;
  return new THREE.Vector3(radius * Math.cos(angle), y, radius * Math.sin(angle));
});

/**
 * The implant of step 6 (「支台齒」 and PEEK abut) on screen, and dragging it there.
 *
 * Drawn in the uploaded frame (the frame the custom abutment and the PEEK crown are in): the
 * implant's body as a see-through sketch below the platform, its axis from the apex up through the
 * part, and two
 * handles drawn over everything -- orange at the platform (a ball and a ring) to move the implant,
 * red at the top of the axis to tilt it about the platform. The panel owns the values: a drag only
 * reports the motion (onMove) and the panel turns it into its placement values, which come back
 * here through show(). One instance, like CaseScene.
 *
 * Input: the left button on a handle is taken in the capture phase, before the margin editor
 * (left button) or the camera (middle, right) see it; anywhere else it goes through untouched.
 */
class ImplantView {
  constructor() {
    this.group = null;
    this.parts = null;
    this.placement = null;
    this.handler = null;
    this.drag = null;
    this.hover = null;
    this.pending = null;
    this.frameRequest = 0;
    this.listening = false;
  }

  // --- drawing ------------------------------------------------------------------------------

  build() {
    const group = new THREE.Group();
    group.name = 'implant';
    const sketch = new THREE.MeshStandardMaterial({
      color: IMPLANT_COLOR, roughness: 0.5, metalness: 0.2, transparent: true, opacity: 0.55, depthWrite: false,
    });
    const radius = IMPLANT_DIAMETER_MM / 2;
    const bodyLength = IMPLANT_LENGTH_MM - APEX_MM;
    const body = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, bodyLength, 32), sketch);
    body.position.y = -bodyLength / 2;
    const apex = new THREE.Mesh(new THREE.ConeGeometry(radius, APEX_MM, 32), sketch);
    apex.rotation.x = Math.PI;
    apex.position.y = -bodyLength - APEX_MM / 2;

    const handle = color => new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true });
    const moveMaterial = handle(MOVE_COLOR);
    const tiltMaterial = handle(TILT_COLOR);
    const axisLength = IMPLANT_LENGTH_MM + AXIS_ABOVE_MM;
    const axis = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, axisLength, 8), tiltMaterial);
    axis.position.y = AXIS_ABOVE_MM - axisLength / 2;
    const moveBall = new THREE.Mesh(new THREE.SphereGeometry(HANDLE_RADIUS_MM, 20, 12), moveMaterial);
    const moveRing = new THREE.Mesh(new THREE.TorusGeometry(PLATFORM_RING_MM, 0.08, 8, 48), moveMaterial);
    moveRing.rotation.x = Math.PI / 2;
    const tiltBall = new THREE.Mesh(new THREE.SphereGeometry(HANDLE_RADIUS_MM, 20, 12), tiltMaterial);
    tiltBall.position.y = AXIS_ABOVE_MM;
    const tiltRing = new THREE.Mesh(new THREE.TorusGeometry(TIP_RING_MM, 0.08, 8, 40), tiltMaterial);
    tiltRing.rotation.x = Math.PI / 2;
    tiltRing.position.y = AXIS_ABOVE_MM;

    for (const mesh of [axis, moveBall, moveRing, tiltBall, tiltRing]) mesh.renderOrder = HANDLE_ORDER;
    group.add(body, apex, axis, moveBall, moveRing, tiltBall, tiltRing);
    // Not pickable by anyone else's raycast (the margin editor's): picking here is by screen distance.
    group.traverse(child => { child.raycast = () => {}; });
    this.parts = {
      moveMaterial,
      tiltMaterial,
      move: [new THREE.Vector3(), ...ringPoints(PLATFORM_RING_MM, 0)],
      tilt: [new THREE.Vector3(0, AXIS_ABOVE_MM, 0), ...ringPoints(TIP_RING_MM, AXIS_ABOVE_MM)],
    };
    this.group = group;
    Editor.scene.add(group);
  }

  /**
   * Put the implant on screen where placeImplant put it, or take it off.
   * @param {{ center: THREE.Vector3, axis: THREE.Vector3 }|null} placement uploaded frame
   */
  show(placement) {
    if (!placement || !Editor.scene) {
      this.clear();
      return;
    }
    if (!this.group) this.build();
    this.placement = placement;
    this.group.position.copy(placement.center);
    this.group.quaternion.setFromUnitVectors(UP, placement.axis.clone().normalize());
    this.group.updateMatrixWorld();
  }

  clear() {
    this.endDrag(null);
    this.placement = null;
    if (!this.group) return;
    Editor.scene?.remove(this.group);
    this.group.traverse(child => {
      child.geometry?.dispose();
      child.material?.dispose();
    });
    this.group = null;
    this.parts = null;
    this.hover = null;
  }

  paintHover() {
    if (!this.parts) return;
    const active = this.drag?.kind ?? this.hover;
    this.parts.moveMaterial.color.setHex(active === 'move' ? HOVER_COLOR : MOVE_COLOR);
    this.parts.tiltMaterial.color.setHex(active === 'tilt' ? HOVER_COLOR : TILT_COLOR);
  }

  // --- input --------------------------------------------------------------------------------

  /**
   * Take drags on the handles, for as long as the panel wants them.
   * @param {object} handler
   * @param {(kind: 'move'|'tilt') => void} handler.onStart the pointer started moving a handle
   * @param {(motion: object) => void} handler.onMove { kind: 'move', delta, shiftKey }: delta is the
   *   platform's motion since the last call, uploaded frame, in the plane facing the camera; or
   *   { kind: 'tilt', axis }: the implant axis the handle now points along (about the platform
   *   where the drag started)
   * @param {(kind: 'move'|'tilt') => void} handler.onEnd the drag that onStart began is over
   */
  attach(handler) {
    this.handler = handler;
    if (this.listening || !Editor.container) return;
    Editor.container.addEventListener('pointerdown', this.onPointerDown, true);
    Editor.container.addEventListener('pointermove', this.onPointerMove, true);
    Editor.container.addEventListener('pointerup', this.onPointerUp, true);
    Editor.container.addEventListener('pointercancel', this.onPointerUp, true);
    this.listening = true;
  }

  detach() {
    this.endDrag(null);
    this.handler = null;
    if (this.hover) {
      this.hover = null;
      this.paintHover();
      this.setCursor('');
    }
    if (!this.listening || !Editor.container) return;
    Editor.container.removeEventListener('pointerdown', this.onPointerDown, true);
    Editor.container.removeEventListener('pointermove', this.onPointerMove, true);
    Editor.container.removeEventListener('pointerup', this.onPointerUp, true);
    Editor.container.removeEventListener('pointercancel', this.onPointerUp, true);
    this.listening = false;
  }

  setCursor(cursor) {
    if (Editor.container) Editor.container.style.cursor = cursor;
  }

  /** The handle under the pointer, by screen distance: 'move', 'tilt' or null. */
  pick(event) {
    if (!this.group || !this.handler || !Editor.control) return null;
    const rect = Editor.container.getBoundingClientRect();
    const camera = Editor.control.camera;
    const point = new THREE.Vector3();
    let best = null;
    let bestDistance = PICK_PX;
    // The platform first: looking down the axis, its ball and the tilt ball cover each other,
    // and moving the implant is what that view is for.
    for (const kind of ['move', 'tilt']) {
      for (const local of this.parts[kind]) {
        point.copy(local).applyMatrix4(this.group.matrixWorld).project(camera);
        const x = rect.left + ((point.x + 1) / 2) * rect.width;
        const y = rect.top + ((1 - point.y) / 2) * rect.height;
        const distance = Math.hypot(x - event.clientX, y - event.clientY);
        if (distance < bestDistance) {
          best = kind;
          bestDistance = distance;
        }
      }
    }
    return best;
  }

  /** Where the pointer is on the plane facing the camera through `through`. */
  pointOnScreenPlane(event, through) {
    const rect = Editor.container.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const camera = Editor.control.camera;
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, camera);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), through);
    return raycaster.ray.intersectPlane(plane, new THREE.Vector3());
  }

  onPointerDown = event => {
    if (event.button !== 0 || this.drag) return;
    const kind = this.pick(event);
    if (!kind) return;
    event.stopPropagation();
    event.preventDefault();
    const center = this.placement.center.clone();
    const through = kind === 'tilt'
      ? center.clone().addScaledVector(this.placement.axis.clone().normalize(), AXIS_ABOVE_MM)
      : center;
    const start = this.pointOnScreenPlane(event, through);
    if (!start) return;
    this.drag = {
      kind, center, through, start, last: start.clone(), x: event.clientX, y: event.clientY, moved: false,
    };
    Editor.container.setPointerCapture?.(event.pointerId);
    if (Editor.control) Editor.control.enabled = false;
    this.setCursor('grabbing');
    this.paintHover();
  };

  onPointerMove = event => {
    const drag = this.drag;
    if (drag) {
      event.stopPropagation();
      if (!drag.moved) {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < DRAG_START_PX) return;
        drag.moved = true;
        this.handler?.onStart?.(drag.kind);
      }
      const point = this.pointOnScreenPlane(event, drag.through);
      if (!point) return;
      this.pending = { point, shiftKey: event.shiftKey };
      if (!this.frameRequest) this.frameRequest = requestAnimationFrame(this.flush);
      return;
    }
    if (event.buttons !== 0 || !this.handler) return;
    const kind = this.pick(event);
    if (kind !== this.hover) {
      const was = this.hover;
      this.hover = kind;
      this.paintHover();
      if (!kind && was) this.setCursor('');
    }
    if (kind) {
      // The margin editor would set its own cursor; the handle is what is under the pointer.
      event.stopPropagation();
      this.setCursor('grab');
    }
  };

  /** Report the pointer's latest position, once per frame. */
  flush = () => {
    this.frameRequest = 0;
    const drag = this.drag;
    const pending = this.pending;
    this.pending = null;
    if (!drag || !pending || !this.handler) return;
    if (drag.kind === 'move') {
      const delta = pending.point.clone().sub(drag.last);
      drag.last.copy(pending.point);
      this.handler.onMove({ kind: 'move', delta, shiftKey: pending.shiftKey });
    } else {
      const tip = drag.through.clone().add(pending.point.clone().sub(drag.start));
      const axis = tip.sub(drag.center);
      if (axis.lengthSq() > 1e-6) this.handler.onMove({ kind: 'tilt', axis: axis.normalize() });
    }
  };

  onPointerUp = event => {
    if (!this.drag) return;
    event.stopPropagation();
    Editor.container.releasePointerCapture?.(event.pointerId);
    this.endDrag(event);
  };

  endDrag(event) {
    const drag = this.drag;
    if (!drag) return;
    if (this.frameRequest) {
      cancelAnimationFrame(this.frameRequest);
      this.frameRequest = 0;
    }
    if (event && this.pending) this.flush();
    this.pending = null;
    this.drag = null;
    if (Editor.control) Editor.control.enabled = true;
    this.setCursor(this.hover ? 'grab' : '');
    this.paintHover();
    if (drag.moved) this.handler?.onEnd?.(drag.kind);
  }
}

export default new ImplantView();
export { AXIS_ABOVE_MM };
