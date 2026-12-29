import * as THREE from 'three';

import Editor from '../../Editor';

/**
 * The scan bodies found on the jig, over the case (layer 0, uploaded frame): an arrow from each
 * implant's platform along its axis, the chosen one in orange. They cannot be picked, so the margin
 * editor's clicks go through them. Its own module: CaseScene.js, held by every open page, is
 * left as it is.
 */
const CHOSEN = 0xe8590c;
const OTHER = 0x868e96;
const LENGTH = 12;

let group = null;

const clearJigOverlay = () => {
  if (!group) return;
  Editor.scene?.remove(group);
  // An ArrowHelper's geometries are shared by every arrow: only the materials go.
  group.traverse(child => child.material?.dispose());
  group = null;
};

/** @param {{ implant_position: number[], implant_axis: number[] }[]} bodies @param {number|null} chosen */
const drawJigOverlay = (bodies, chosen) => {
  clearJigOverlay();
  if (!Editor.scene || !bodies?.length) return;
  group = new THREE.Group();
  group.name = 'jig-overlay';
  bodies.forEach((body, i) => {
    const axis = new THREE.Vector3(...body.implant_axis).normalize();
    const arrow = new THREE.ArrowHelper(axis, new THREE.Vector3(...body.implant_position), LENGTH, i === chosen ? CHOSEN : OTHER, 2, 1);
    arrow.traverse(child => {
      child.raycast = () => {};
      child.renderOrder = 5;
      if (child.material) {
        child.material.depthTest = false;
        child.material.transparent = true;
      }
    });
    group.add(arrow);
  });
  Editor.scene.add(group);
};

export { clearJigOverlay, drawJigOverlay };
