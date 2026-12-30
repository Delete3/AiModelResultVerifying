import { GENERIC_DEFAULTS, GENERIC_RANGES } from '../../utils/function/peek/peekBase';
import { PLACEMENT_DEFAULTS, PLACEMENT_RANGES } from '../../utils/function/peek/implantPlacement';

// The emergence controls AIrDesign's abutment step has, applied all round: its eight
// tissue control points moved out (+) or in (-) together, and bone avoidance (the lower part
// rises straight up from the interface this far before it flares). AbutmentLoft.js's
// CONTROL_MAX_RADIAL and BONE_AVOID_MAX are 3 and 2 mm. Out 0.5 mm by default (user 2026-12-15).
const TISSUE_DEFAULTS = {
  radial_mm: 0.5,
  bone_avoid_mm: 0,
};
const TISSUE_RANGES = {
  radial_mm: [-1, 3],
  bone_avoid_mm: [0, 2],
};

// Step 6's choice of the axis the implant stands on, the PEEK crown's and the custom abutment's
// alike. The rest is fixed (user 2026-12-15): the platform under the margin's centre
// (placeImplant), the smooth loft (smoothLoft.js; AbutmentLoft.js only when it cannot build), and
// on the PEEK crown an outward offset's waist filled with the bow (smoothLoft.js waistFill).
const PEEK_CHOICE_DEFAULTS = {
  // 'auto' = the job's stump insertion axis (a library, supplied or cutback stump's; every
  // 支台齒 job has one), else occlusal; 'occlusal'; 'custom' = axis_vector
  axis_mode: 'auto',
  axis_vector: null, // [x, y, z], the uploaded scans' frame
  axis_vector_from: null, // 'view' when 「設為目前視角」 set it, else typed
};

// Everything the PEEK lower part is built from. null in a placement value is "auto": an
// estimate from the scan (implantPlacement.js).
const PEEK_DEFAULTS = { ...PLACEMENT_DEFAULTS, ...GENERIC_DEFAULTS, ...TISSUE_DEFAULTS, ...PEEK_CHOICE_DEFAULTS };
// The custom abutment's (「支台齒」 step 6): the same, but its side is made straight, or a little in,
// by itself (smoothLoft.js AUTO_INSET_MM; QC 2026-12-29, user 2026-12-30). radial_mm is where the
// slider starts when that is switched off: about what QC chose by hand.
const ABUTMENT_DEFAULTS = { ...PEEK_DEFAULTS, auto_inset: true, radial_mm: -0.3 };
const PEEK_RANGES = { ...PLACEMENT_RANGES, ...GENERIC_RANGES, ...TISSUE_RANGES };

// The library part picked when the library is there and nothing has been picked yet.
const DEFAULT_LIBRARY_PART = {
  system: 'Inteware Straumann(BoneLevel)',
  type: 'Straumann(BoneLevel) RC',
  subtype: '2-Piece',
};

/** A library part that exists in `index`: `wanted` if it does, else the default, else the first one. */
const pickLibraryPart = (index, wanted) => {
  const find = part => index.systems.find(s => s.name === part.system)
    ?.types.find(t => t.name === part.type)?.subtypes.some(u => u.name === part.subtype);
  if (wanted && find(wanted)) return wanted;
  if (find(DEFAULT_LIBRARY_PART)) return DEFAULT_LIBRARY_PART;
  const system = index.systems[0];
  const type = system.types[0];
  return { system: system.name, type: type.name, subtype: type.subtypes[0].name };
};

export { ABUTMENT_DEFAULTS, DEFAULT_LIBRARY_PART, PEEK_DEFAULTS, PEEK_RANGES, pickLibraryPart };
