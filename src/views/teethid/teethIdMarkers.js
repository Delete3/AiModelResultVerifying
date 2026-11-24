import * as THREE from 'three';

import Editor from '../../utils/Editor';

// The AI齒位 tab's drawings on the case's scans, layer 0 (the case), shown only while that tab is
// open:
//   AI labels   one per position the AI suggests, at the place its auxiliary map points to
//               (approximate), filled with the suggested product's colour
//   designs     困難案例 only: the technician's crowns / pontics, translucent amber, each with a
//               white label of its FDI -- what the training label was made from
const KIND_HEX = { crown: '#d9480f', implant: '#1971c2', pontic: '#7048e8', inlay: '#2b8a3e', veneer: '#0c8599' };
const DESIGN_COLOR = 0xfab005;

const makeLabel = (text, color, outlined = false) => {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.beginPath();
  ctx.roundRect(8, 8, 112, 48, 14);
  if (outlined) {
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = color;
    ctx.stroke();
  } else {
    ctx.fillStyle = color;
    ctx.fill();
  }
  ctx.fillStyle = outlined ? '#212529' : '#ffffff';
  ctx.font = 'bold 34px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 64, 33);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  // Always readable: the point sits on (or inside) the tooth.
  const material = new THREE.SpriteMaterial({ map: texture, depthTest: false, depthWrite: false, transparent: true });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(5, 2.5, 1);
  sprite.renderOrder = 20;
  return sprite;
};

const dispose = group => group?.traverse(child => {
  child.geometry?.dispose();
  child.material?.map?.dispose();
  child.material?.dispose();
});

class TeethIdMarkers {
  constructor() {
    this.group = null;
    this.design = null;
    this.active = false;
    this.show = true;
    this.showDesign = true;
  }

  /**
   * @param {Record<string, number[]>} markers FDI -> point in the scan's frame
   * @param {Record<string, string>} kinds FDI -> crown | implant | pontic
   */
  set(markers, kinds) {
    this.clearAi();
    this.group = new THREE.Group();
    this.group.name = 'teethid-markers';
    for (const [fdi, point] of Object.entries(markers ?? {})) {
      const sprite = makeLabel(fdi, KIND_HEX[kinds[fdi]] ?? '#495057');
      sprite.position.fromArray(point);
      this.group.add(sprite);
    }
    Editor.scene.add(this.group);
    this.apply();
  }

  /**
   * @param {THREE.BufferGeometry|null} geometry every design of the case, in the scans' frame
   * @param {Record<string, number[]>} points FDI -> the centre of that position's design
   */
  setDesign(geometry, points) {
    this.clearDesign();
    this.design = new THREE.Group();
    this.design.name = 'teethid-design';
    if (geometry) {
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
        color: DESIGN_COLOR, roughness: 0.5, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide,
      }));
      mesh.renderOrder = 10;
      this.design.add(mesh);
    }
    for (const [fdi, point] of Object.entries(points ?? {})) {
      const sprite = makeLabel(fdi, '#f08c00', true);
      sprite.position.fromArray(point);
      this.design.add(sprite);
    }
    Editor.scene.add(this.design);
    this.apply();
  }

  clearAi() {
    if (!this.group) return;
    dispose(this.group);
    Editor.scene.remove(this.group);
    this.group = null;
  }

  clearDesign() {
    if (!this.design) return;
    dispose(this.design);
    Editor.scene.remove(this.design);
    this.design = null;
  }

  clear() {
    this.clearAi();
    this.clearDesign();
  }

  setActive(active) {
    this.active = active;
    this.apply();
  }

  setShow(show) {
    this.show = show;
    this.apply();
  }

  setShowDesign(show) {
    this.showDesign = show;
    this.apply();
  }

  apply() {
    if (this.group) this.group.visible = this.active && this.show;
    if (this.design) this.design.visible = this.active && this.showDesign;
  }
}

export default new TeethIdMarkers();
export { KIND_HEX };
