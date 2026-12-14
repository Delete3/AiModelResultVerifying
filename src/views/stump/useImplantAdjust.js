import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';

import CaseScene from '../../utils/function/CaseScene';
import { PEEK_RANGES } from '../peek/peekParams';
import implantView, { AXIS_ABOVE_MM } from './implantView';

const clampTo = (key, value) => Math.min(PEEK_RANGES[key][1], Math.max(PEEK_RANGES[key][0], value));
const mm = value => Number(value.toFixed(2));
const deg = value => Number(value.toFixed(1));

/**
 * The tilts that lean the implant along `axis` from frame.base (placeImplant's tilts, inverted:
 * tan(tilt_md) = a·md / a·base). Unclamped.
 * @param {THREE.Vector3} axis uploaded frame, toward the occlusal side
 * @param {{ base: THREE.Vector3, md: THREE.Vector3, bl: THREE.Vector3 }} frame placeImplant's
 */
const tiltsFor = (axis, frame) => {
  const along = axis.dot(frame.base);
  return {
    tilt_md_deg: THREE.MathUtils.radToDeg(Math.atan2(axis.dot(frame.md), along)),
    tilt_bl_deg: THREE.MathUtils.radToDeg(Math.atan2(axis.dot(frame.bl), along)),
  };
};

/** Both tilts held to their range; `clamped` says whether either was. */
const clampTilts = tilts => {
  const out = { tilt_md_deg: deg(clampTo('tilt_md_deg', tilts.tilt_md_deg)), tilt_bl_deg: deg(clampTo('tilt_bl_deg', tilts.tilt_bl_deg)) };
  const clamped = Math.abs(out.tilt_md_deg - tilts.tilt_md_deg) > 0.05 || Math.abs(out.tilt_bl_deg - tilts.tilt_bl_deg) > 0.05;
  return { tilts: out, clamped };
};

/**
 * Step 6 of 「支台齒」 and of PEEK abut: the implant the custom abutment (or the PEEK crown's lower
 * part) stands on, made easy to move -- drawn on screen (implantView.js) wherever the panel's
 * values put it, as they change (placeImplant alone is instant; the part waits for the values to
 * settle), dragged there, set from the camera, and looked at: along its axis, or cut through (a
 * section across the part, to see how much is left around the implant and its interface).
 *
 * One instance for both products (DesignPanel passes the shown product's values): implantView
 * and the scene's section are one each, so two instances would clear each other's.
 *
 * @param {object} options
 * @param {boolean} options.active 支台齒 or PEEK abut on the tab that is shown
 * @param {boolean} options.hasJob a stump (a shell) to place the implant on
 * @param {object} options.params / setParams the part's values (peekParams.js)
 * @param {(params: object) => object|null} options.place useLowerBuild's place
 * @param {(dragging: boolean) => void} options.setDragging the part is not rebuilt while true
 * @param {'upper'|'lower'|null} options.prepJaw
 * @param {() => number[]|null} options.viewAxis toward the camera, uploaded frame
 * @param {(() => void)|null} [options.setAxisFromView] the product's own 「設為目前視角」: PEEK abut
 *   stands the implant on the view itself (axis_mode 'custom', no tilt, no ±30° limit); without it
 *   the view becomes tilts from the axis the implant stands on (the stump's insertion axis)
 */
const useImplantAdjust = ({ active, hasJob, params, setParams, place, setDragging, prepJaw, viewAxis, setAxisFromView = null }) => {
  // Off until asked for: the handles sit over the part and catch left-button presses there (QC 2026-12-14).
  const [showImplant, setShowImplant] = useState(false);
  const [translucent, setTranslucent] = useState(false);
  // 'off', 'md' (the plane through the axis along mesio-distal, seen from buccal) or 'bl' (seen from mesial)
  const [section, setSection] = useState('off');
  const [flip, setFlip] = useState(false);
  // A word about the tilts just set (held to ±30°), shown while the tilts are still those.
  const [noteFor, setNoteFor] = useState(null);
  const [dragging, setDraggingHere] = useState(false);

  // Where the values put the implant now; null without a stump.
  const live = useMemo(() => (hasJob ? place(params) : null), [hasJob, params, place]);
  const liveRef = useRef(live);
  liveRef.current = live;

  useEffect(() => {
    implantView.show(active && showImplant ? live : null);
  }, [active, showImplant, live]);
  useEffect(() => () => implantView.clear(), []);

  // A drag: the platform's motion goes into the offsets (or with Shift the depth) as it comes,
  // kept unrounded here so many small moves do not drift; the tilt handle sets the tilts outright.
  const dragRef = useRef(null);
  useEffect(() => {
    if (!active || !showImplant || !hasJob) return undefined;
    implantView.attach({
      onStart: () => {
        const current = liveRef.current;
        if (!current) return;
        dragRef.current = {
          frame: current.frame,
          depth: current.record.depth_mm,
          md: current.record.offset_md_mm,
          bl: current.record.offset_bl_mm,
        };
        setDraggingHere(true);
        setDragging(true);
        setNoteFor(null);
      },
      onMove: motion => {
        const drag = dragRef.current;
        if (!drag) return;
        if (motion.kind === 'move') {
          if (motion.shiftKey) {
            drag.depth = clampTo('depth_mm', drag.depth - motion.delta.dot(drag.frame.base));
            setParams(prev => ({ ...prev, depth_mm: mm(drag.depth) }));
          } else {
            drag.md = clampTo('offset_md_mm', drag.md + motion.delta.dot(drag.frame.md));
            drag.bl = clampTo('offset_bl_mm', drag.bl + motion.delta.dot(drag.frame.bl));
            setParams(prev => ({ ...prev, offset_md_mm: mm(drag.md), offset_bl_mm: mm(drag.bl) }));
          }
        } else {
          const { tilts, clamped } = clampTilts(tiltsFor(motion.axis, drag.frame));
          setParams(prev => ({ ...prev, ...tilts }));
          setNoteFor(clamped ? { text: '傾斜到上限 ±30°', tilts } : null);
        }
      },
      onEnd: () => {
        dragRef.current = null;
        setDraggingHere(false);
        setDragging(false);
      },
    });
    return () => implantView.detach();
  }, [active, showImplant, hasJob, setParams, setDragging]);

  // The section plane follows the implant: one Plane, moved in place.
  const plane = useRef(new THREE.Plane());
  const sectionNormal = useCallback(current => {
    const across = (section === 'md' ? current.frame.bl : current.frame.md).clone().projectOnPlane(current.axis).normalize();
    // Keep the lingual (or distal) half: seen from buccal (mesial), the cut faces the camera.
    return flip ? across : across.negate();
  }, [section, flip]);
  useEffect(() => {
    if (!active || section === 'off' || !live) {
      CaseScene.setSection(null);
      return;
    }
    plane.current.setFromNormalAndCoplanarPoint(sectionNormal(live), live.center);
    CaseScene.setSection(plane.current);
  }, [active, section, live, sectionNormal]);
  useEffect(() => () => CaseScene.setSection(null), []);

  useEffect(() => {
    CaseScene.setPartTranslucent(active && translucent);
  }, [active, translucent]);
  useEffect(() => () => CaseScene.setPartTranslucent(false), []);

  // The implant axis along the camera's view (AIrDesign's insertion operation): the product's own
  // way, or as tilts from the axis the implant stands on.
  const axisFromView = () => {
    if (setAxisFromView) {
      setAxisFromView();
      setNoteFor(null);
      return;
    }
    const view = viewAxis();
    if (!view || !live) return;
    const axis = new THREE.Vector3(...view).normalize();
    if (axis.dot(live.frame.base) < 0) axis.negate();
    const { tilts, clamped } = clampTilts(tiltsFor(axis, live.frame));
    setParams(prev => ({ ...prev, ...tilts }));
    const off = THREE.MathUtils.radToDeg(axis.angleTo(live.frame.base));
    setNoteFor(clamped ? { text: `目前視角離插入方向 ${off.toFixed(1)}°：傾斜限制在 ±30°，植體軸沒有完全對齊視角`, tilts } : null);
  };

  const note = noteFor?.tilts && noteFor.tilts.tilt_md_deg === params.tilt_md_deg && noteFor.tilts.tilt_bl_deg === params.tilt_bl_deg
    ? noteFor.text : null;

  const lookAlongImplant = () => {
    if (live) CaseScene.viewAlong(prepJaw, live.center, live.axis);
  };

  // Face the cut, aimed at the abutment above the platform.
  const lookAtSection = () => {
    if (!live || section === 'off') return;
    const target = live.center.clone().addScaledVector(live.axis, AXIS_ABOVE_MM / 3);
    CaseScene.viewAlong(prepJaw, target, sectionNormal(live).negate());
  };

  return {
    live,
    dragging,
    note,
    showImplant,
    setShowImplant,
    translucent,
    setTranslucent,
    section,
    setSection,
    flip,
    setFlip,
    axisFromView,
    lookAlongImplant,
    lookAtSection,
  };
};

export default useImplantAdjust;
