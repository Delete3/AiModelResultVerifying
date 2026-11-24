import * as THREE from 'three';

import Editor from '../../utils/Editor';

// The AI齒位 tab's labels on the case's scans: one per position the AI suggests, at the place its
// auxiliary map points to (approximate), coloured by the suggested product. Layer 0 (the case),
// shown only while that tab is open and its checkbox is on.
const KIND_HEX = { crown: '#d9480f', implant: '#1971c2', pontic: '#7048e8' };

const makeLabel = (text, color) => {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = color;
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
  // Always readable: the point sits on the tooth's surface.
  const material = new THREE.SpriteMaterial({ map: texture, depthTest: false, depthWrite: false, transparent: true });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(5, 2.5, 1);
  sprite.renderOrder = 20;
  return sprite;
};

class TeethIdMarkers {
  constructor() {
    this.group = null;
    this.active = false;
    this.show = true;
  }

  /**
   * @param {Record<string, number[]>} markers FDI -> point in the uploaded scan frame
   * @param {Record<string, string>} kinds FDI -> crown | implant | pontic
   */
  set(markers, kinds) {
    this.clear();
    this.group = new THREE.Group();
    this.group.name = 'teethid-markers';
    for (const [fdi, point] of Object.entries(markers ?? {})) {
      const sprite = makeLabel(fdi, KIND_HEX[kinds[fdi]] ?? '#495057');
      sprite.position.fromArray(point);
      this.group.add(sprite);
    }
    this.apply();
    Editor.scene.add(this.group);
  }

  clear() {
    if (!this.group) return;
    this.group.traverse(child => {
      child.material?.map?.dispose();
      child.material?.dispose();
    });
    Editor.scene.remove(this.group);
    this.group = null;
  }

  setActive(active) {
    this.active = active;
    this.apply();
  }

  setShow(show) {
    this.show = show;
    this.apply();
  }

  apply() {
    if (this.group) this.group.visible = this.active && this.show;
  }
}

export default new TeethIdMarkers();
export { KIND_HEX };
