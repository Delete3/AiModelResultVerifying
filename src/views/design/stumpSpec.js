// The stump a job builds or builds on, as the 牙冠設計 tab's controls hold it: for 「支台齒」 the
// stump itself (mode=stump), for 「PEEK abut」 the stump the crown is built over (no_abutment=true).
//
// Shapes:
//   virtual  the generic virtual stump (ezai-pipeline app/virtual_prep.py) -- PEEK abut only
//   library  a stump from EZCAD's abutment library (app/library_stump.py) -- the default of both
//            (PEEK abut's since 2026-12-03, the user: it is the one being improved)
//   cutback  a crown built over that library stump and cut back (app/cutback_stump.py)
//
// The bounds and defaults are the service's own; it answers 422 outside them, and only what the
// user changed is sent (null = the service's choice). Both production pipelines and the dispatcher
// take library and cutback since 2026-11-17 (ezai-pipeline f01a7a7); cutback has two styles there
// (the user chose them on 2026-11-13).
//
// `finish` (a target flagged `abutmentFinish`, every production one since 2026-12-30: the custom
// abutment as QC asked): Gingival Depth on all shapes and both products; for 「支台齒」 the tip
// radius and the anterior lingual. `inCrownOptions` (flagged so; no target is): what steers the
// library stump there, on every pipeline since 2026-12-02: it grows to GROW_CLEARANCE off the
// antagonist instead of keeping its natural height (app/abutment_finish.py, app/library_stump.py),
// and since 2026-11-27 (bffbc06) is then built again inside the crown that comes back, an
// anterior's axis tilted toward the crown's (app/stump_in_crown.py): heightRef 'crown', the
// service's default with a crown. Since d904e98 an anterior's cap is also turned about its axis to
// the crown's incisal edge (twist) and, before any crown, an incisor's faces along the neighbours'
// contacts (mesial). `output` 'alone' sends outputs=stump: the stump with no crown (any target).

const family = shape => (shape === 'virtual' ? 'virtual' : 'library');

const HEIGHT = {
  virtual: { range: [1.0, 6.0], initial: 3.0 },
  library: { range: [1.5, 8.0], initial: 4.0 },
};
// A cut-back stump's own height, on a target flagged `stumpHeight` (ezai-pipeline
// cutback_stump.height_range): an anterior's (FDI x1-x3) stands taller.
const cutbackHeight = anterior => (anterior ? { range: [1.5, 12.0], initial: 6.0 } : HEIGHT.library);
// Either stump's top over the margin's highest point, on a target flagged `stumpTop` (ezai-pipeline
// cutback_stump.top_height_range).
const topHeight = anterior => (anterior ? { range: [0.5, 12.0], initial: 5.0 } : { range: [0.5, 8.0], initial: 3.0 });
const SHOULDER_RANGE = [0.3, 1.5];
const DEFAULT_SHOULDER = { virtual: 0.8, library: 0.6 };
const CLEARANCE_RANGE = [0.5, 3.0];
// no_abutment's library stump and the cutback's base keep their natural height, lowered to this.
const DEFAULT_CLEARANCE = 1.0;
// mode=stump's library stump grows to this, on every pipeline since 2026-12-02.
const GROW_CLEARANCE = 1.5;
// scaled (2026-11-13): ring's shoulder and walls, the crown's own occlusal form scaled in plan into
// the stump's top; ring (2026-10-14): walls and occlusal (along the axis) from the ring. Always sent
// by name. auto, eztest's default (the user, 2026-12-01): ring for an anterior (FDI x1-x3), whose
// incisal edge then follows the crown's outer wall's better, scaled for the rest -- the QC test
// pipeline's own default too (ezai-pipeline 8c94c6f), sent by name for the others.
const CUTBACK_STYLES = [
  { value: 'auto', name: '依齒位', label: '依齒位（預設：前牙舊版、後牙等比縮小）' },
  { value: 'scaled', name: '等比縮小', label: '等比縮小' },
  { value: 'ring', name: '舊版', label: '舊版' },
];
const STYLE_NAME = Object.fromEntries(CUTBACK_STYLES.map(s => [s.value, s.name]));
/** The style sent: auto resolved by the tooth. */
const cutbackStyleFor = (spec, anterior) => (spec.cutbackStyle === 'auto'
  ? (anterior ? 'ring' : 'scaled') : spec.cutbackStyle);
const CUTBACK_RANGE = [0.5, 2.5];
const OCCLUSAL_RANGE = [0.5, 3.0];
const DEFAULT_CUTBACK = { scaled: 1.0, ring: 1.0 };
const DEFAULT_OCCLUSAL = 1.8;
// cutback_round_mm (a target flagged `cutbackRound`: ezai-pipeline 25e8e30, 2026-12-03, QC asked for
// rounder axial line angles): the cut-back stump's field blurred across the axis by sigma mm before
// it is meshed; the service's default is 0.3 on an anterior (FDI x1-x3), 0 elsewhere. The switch
// (the user, 2026-12-03, to compare): 'new' sends the field, left out at the default; 'old' sends 0,
// the stump as it was before 25e8e30.
const ROUND_RANGE = [0, 0.8];
const DEFAULT_ROUND_ANTERIOR = 0.3;
/** The rounding the service uses when none is sent. */
const defaultRound = anterior => (anterior ? DEFAULT_ROUND_ANTERIOR : 0);
// Not 「新版／舊版」: the cutback style ring is already called 舊版.
const ROUND_MODES = [
  { value: 'new', label: '圓潤（新）' },
  { value: 'old', label: '不圓潤（12-03 改之前）' },
];
/** cutback_round_mm to send, or null for the service's default. */
const sentRound = (spec, anterior) => {
  if ((spec.roundMode ?? 'new') === 'old') return 0;
  return spec.roundMm != null && spec.roundMm !== defaultRound(anterior) ? spec.roundMm : null;
};

// Gingival Depth, as Dent Designer's: negative = the margin below the gingiva, mm.
const DEPTH_RANGE = [-3.0, 0.0];
const GINGIVAL_SIDES = [['buccal', '頰／唇側'], ['lingual', '舌側'], ['mesial', '近心'], ['distal', '遠心']];
const SIDE_SHORT = { buccal: '頰', lingual: '舌', mesial: '近', distal: '遠' };
const NO_DEPTH = { buccal: 0, lingual: 0, mesial: 0, distal: 0 };
const TIP_RADIUS_RANGE = [0, 1.0];
const DEFAULT_TIP_RADIUS = 0.5;
// A cut-back anterior's tips: the service's default there, 0.6 (the user, 2026-12-01; ezai-pipeline
// 8c94c6f -- 0.3 from 8205782).
const DEFAULT_TIP_RADIUS_ANTERIOR_CUTBACK = 0.6;
/** The tips' radius the service uses when none is sent. */
const defaultTipRadius = (spec, anterior) => (spec.shape === 'cutback' && anterior
  ? DEFAULT_TIP_RADIUS_ANTERIOR_CUTBACK : DEFAULT_TIP_RADIUS);
const LINGUAL_STYLES = [
  { value: 'straight', label: '拉直（預設）' },
  { value: 'as_built', label: '照原樣' },
];
const LINGUAL_MIN_RANGE = [0.3, 1.5];
const DEFAULT_LINGUAL_MIN = 0.6;
// The library stump's height from the crown (stump_height_ref): crown, the default, or antagonist.
const HEIGHT_REFS = [
  { value: 'crown', label: '在牙冠裡長（預設）' },
  { value: 'antagonist', label: '長到對咬（舊）' },
];
const CROWN_TOP_RANGE = [0.8, 3.0];
const DEFAULT_CROWN_TOP = 1.5;
const CROWN_WALL_RANGE = [0.3, 1.5];
const DEFAULT_CROWN_WALL = 0.6;
// stump_lean: left out (auto: anteriors on, posteriors off), true or false.
const LEAN_MODES = [
  { value: 'auto', label: '預設（前牙傾、後牙不傾）' },
  { value: 'on', label: '傾斜' },
  { value: 'off', label: '不傾斜' },
];

// stump_twist: left out (auto: anteriors on, posteriors off), true or false.
const TWIST_MODES = [
  { value: 'auto', label: '預設（前牙轉、後牙不轉）' },
  { value: 'on', label: '轉' },
  { value: 'off', label: '不轉' },
];
// stump_mesial: left out (auto: incisors contacts, the rest arch), contacts or arch.
const MESIAL_MODES = [
  { value: 'auto', label: '預設（門牙用鄰牙接觸點、其他用齒弓）' },
  { value: 'contacts', label: '鄰牙接觸點連線' },
  { value: 'arch', label: '齒弓方向（舊）' },
];

const SHAPE_LABEL = { virtual: '通用虛擬支台齒', library: '資料庫支台齒', cutback: 'Cutback 支台齒' };
const AXIS_SOURCE = { natural: '自然傾斜', view: '目前視角', manual: '指定' };

const initialSpec = shape => ({
  shape,
  heightMode: 'auto', // 'manual': height; 'crown' (a target flagged `stumpTop`): occlusalMm under the crown's top
  height: HEIGHT[family(shape)].initial,
  shoulder: DEFAULT_SHOULDER[family(shape)],
  clearance: null, // null: the service's default (defaultClearance)
  cutbackStyle: 'auto',
  cutbackMm: DEFAULT_CUTBACK.scaled,
  occlusalMm: DEFAULT_OCCLUSAL,
  roundMode: 'new',
  roundMm: null, // null: the service's default (defaultRound)
  axisMode: 'natural',
  axis: [0, 0, 1],
  viewAxis: null,
  depth: { ...NO_DEPTH },
  tipRadius: null, // null: the service's default (defaultTipRadius)
  lingual: 'straight',
  lingualMin: DEFAULT_LINGUAL_MIN,
  heightRef: 'crown',
  crownTop: DEFAULT_CROWN_TOP,
  crownWall: DEFAULT_CROWN_WALL,
  lean: 'auto',
  output: 'crown',
  twist: 'auto',
  mesial: 'auto',
});

/** Another shape; between the virtual stump and the library ones, the numbers with other bounds start over. */
const withShape = (spec, shape) => (family(shape) === family(spec.shape)
  ? { ...spec, shape }
  : { ...spec, shape, height: HEIGHT[family(shape)].initial, shoulder: DEFAULT_SHOULDER[family(shape)] });

const isLibrary = spec => family(spec.shape) === 'library';

/** The height mode as the target can take it: 'crown' only with `top` (flagged `stumpTop`, mode=stump). */
const heightModeOf = (spec, top = false) => (spec.heightMode === 'crown' && !top ? 'auto' : spec.heightMode);
/** The top placed under the crown's highest point. */
const isUnderCrown = (spec, top = false) => isLibrary(spec) && heightModeOf(spec, top) === 'crown';
const axisOk = spec => spec.axis.every(Number.isFinite) && Math.hypot(...spec.axis) > 1e-6;

/** The clearance the service keeps when none is sent. `grow`: mode=stump. */
const defaultClearance = (spec, grow) => (grow && spec.shape === 'library' ? GROW_CLEARANCE : DEFAULT_CLEARANCE);

/** The insertion axis that will be sent ([x, y, z], the scans' frame), or null for the natural lean. */
const sentAxis = spec => {
  if (!isLibrary(spec)) return null;
  if (spec.axisMode === 'manual') return axisOk(spec) ? spec.axis : null;
  return spec.axisMode === 'view' ? spec.viewAxis : null;
};

/** The four Gingival Depths when any is set (the service takes the four together), else null. */
const sentDepth = spec => (Object.values(spec.depth).some(v => Number(v) !== 0) ? { ...spec.depth } : null);

/** 「頰 -0.7 · 舌 -1.0 · 近 -1.0 · 遠 -0.7」 for a tag. */
const depthLabel = depth => GINGIVAL_SIDES
  .map(([side]) => `${SIDE_SHORT[side]} ${Number(depth?.[side] ?? 0).toFixed(1)}`).join(' · ');

/** What is missing before this stump can be sent. */
const specBlockers = spec => {
  if (!isLibrary(spec)) return [];
  if (spec.axisMode === 'manual' && !axisOk(spec)) return ['插入方向不能是 0,0,0'];
  if (spec.axisMode === 'view' && !spec.viewAxis) return ['把畫面轉到要的插入方向，按「設為目前視角」'];
  return [];
};

// With the cutback, height and clearance belong to the library stump the crown is built over --
// the cut-back stump's own height follows from the crown -- so they are not sent. `round`: the
// target is flagged `cutbackRound` (cutback_round_mm). `byHeight`: the target is flagged
// `stumpHeight` (2026-12-22), where a cut-back stump takes a height -- its own, finished -- in place
// of the occlusal reduction. cutback_mm does nothing there on a posterior, and on an anterior sent a
// height it would hold the stump lower than it could be: not sent. `top`: the target is flagged
// `stumpTop` (2026-12-30): one of the height and the distance under the crown's top, for both shapes;
// that distance is sent whatever it is, the default being another thing (cut by 1.8, not measured).
const libraryFields = (spec, anterior, round = false, byHeight = false, top = false) => {
  const cutback = spec.shape === 'cutback';
  const style = cutbackStyleFor(spec, anterior);
  const heightSent = (!cutback || byHeight) && spec.heightMode === 'manual';
  const underCrown = isUnderCrown(spec, top);
  const wallSent = !byHeight || (anterior && !heightSent);
  return {
    height: heightSent ? spec.height : null,
    shoulder: spec.shoulder !== DEFAULT_SHOULDER.library ? spec.shoulder : null,
    clearance: spec.clearance != null && !cutback ? spec.clearance : null,
    axis: sentAxis(spec),
    underCrown: underCrown ? spec.occlusalMm : null,
    cutback: cutback ? {
      cutbackStyle: style,
      cutbackMm: wallSent && spec.cutbackMm !== DEFAULT_CUTBACK[style] ? spec.cutbackMm : null,
      cutbackOcclusalMm: !top && !heightSent && spec.occlusalMm !== DEFAULT_OCCLUSAL ? spec.occlusalMm : null,
      cutbackRoundMm: round ? sentRound(spec, anterior) : null,
    } : null,
  };
};

/** The stump alone: library shape only (a cutback builds its crown either way). */
const isAlone = spec => spec.shape === 'library' && spec.output === 'alone';

/**
 * The height from the crown (library shape only); each null for the service's own. A sent axis is
 * never tilted, but may be turned about (twist). Without a crown (alone) the service grows the
 * stump to the antagonist and takes none of the crown's options -- unless its top is placed under the
 * crown's (`top`), for which the service builds one all the same.
 */
const inCrownFields = (spec, top = false) => {
  if (spec.shape !== 'library') return {};
  const underCrown = isUnderCrown(spec, top);
  const alone = isAlone(spec) && !underCrown;
  const crown = underCrown || (!alone && (spec.heightRef ?? 'crown') === 'crown');
  return {
    heightRef: crown || alone ? null : spec.heightRef,
    crownTopMm: crown && !underCrown && spec.crownTop !== DEFAULT_CROWN_TOP ? spec.crownTop : null,
    crownWallMm: crown && spec.crownWall !== DEFAULT_CROWN_WALL ? spec.crownWall : null,
    lean: crown && spec.lean !== 'auto' && sentAxis(spec) == null ? spec.lean === 'on' : null,
    twist: crown && (spec.twist ?? 'auto') !== 'auto' ? spec.twist === 'on' : null,
    mesial: (spec.mesial ?? 'auto') !== 'auto' ? spec.mesial : null,
  };
};

/**
 * runPipelineJob's `stump` (mode=stump). `finish`: the target is flagged `abutmentFinish`;
 * `inCrownOptions`: flagged so;
 * `anterior`: FDI x1-x3 (the cutback style, the tips' radius and the rounding follow it);
 * `round`: the target is flagged `cutbackRound`; `byHeight`: `stumpHeight`; `top`: `stumpTop`.
 */
const stumpOption = (spec, { finish = false, inCrownOptions = false, anterior = false, round = false, byHeight = false, top = false } = {}) => {
  const f = libraryFields(spec, anterior, round, byHeight, top);
  return {
    heightMm: f.height,
    shoulderMm: f.shoulder,
    clearanceMm: f.clearance,
    insertionAxis: f.axis,
    outputs: isAlone(spec) ? 'stump' : null,
    ...(f.cutback ? { shape: 'cutback', ...f.cutback } : {}),
    ...(f.underCrown != null ? { cutbackOcclusalMm: f.underCrown } : {}),
    ...(finish ? {
      gingivalDepth: sentDepth(spec),
      tipRadiusMm: spec.tipRadius,
      // an anterior's only: on another tooth the fields are not in view, whatever they were left at
      lingual: anterior && spec.lingual !== 'straight' ? spec.lingual : null,
      lingualCrownMinMm: anterior && spec.lingual === 'straight' && spec.lingualMin !== DEFAULT_LINGUAL_MIN ? spec.lingualMin : null,
    } : {}),
    ...(inCrownOptions ? inCrownFields(spec, top) : {}),
  };
};

/** runPipelineJob's `noAbutment` (PEEK abut). `finish`, `anterior`, `round`, `byHeight`: as stumpOption's. */
const noAbutmentOption = (spec, { finish = false, anterior = false, round = false, byHeight = false } = {}) => {
  const gingivalDepth = finish ? sentDepth(spec) : null;
  if (!isLibrary(spec)) {
    return {
      stumpHeightMm: spec.heightMode === 'manual' ? spec.height : null,
      stumpShoulderMm: spec.shoulder !== DEFAULT_SHOULDER.virtual ? spec.shoulder : null,
      gingivalDepth,
    };
  }
  const f = libraryFields(spec, anterior, round, byHeight);
  return {
    stumpShape: spec.shape,
    stumpHeightMm: f.height,
    stumpShoulderMm: f.shoulder,
    clearanceMm: f.clearance,
    insertionAxis: f.axis,
    ...(f.cutback ?? {}),
    gingivalDepth,
  };
};

export {
  CROWN_TOP_RANGE, CROWN_WALL_RANGE, DEFAULT_CROWN_TOP, DEFAULT_CROWN_WALL, HEIGHT_REFS, LEAN_MODES,
  MESIAL_MODES, TWIST_MODES, isAlone,
  AXIS_SOURCE, CLEARANCE_RANGE, CUTBACK_RANGE, CUTBACK_STYLES, DEFAULT_CLEARANCE, DEFAULT_CUTBACK, DEFAULT_LINGUAL_MIN,
  DEFAULT_OCCLUSAL, DEFAULT_SHOULDER, DEFAULT_TIP_RADIUS, DEFAULT_TIP_RADIUS_ANTERIOR_CUTBACK, DEPTH_RANGE, GINGIVAL_SIDES,
  GROW_CLEARANCE, HEIGHT, cutbackHeight, heightModeOf, isUnderCrown, topHeight,
  LINGUAL_MIN_RANGE, LINGUAL_STYLES, NO_DEPTH, OCCLUSAL_RANGE, SHAPE_LABEL, SHOULDER_RANGE, STYLE_NAME, TIP_RADIUS_RANGE,
  DEFAULT_ROUND_ANTERIOR, ROUND_MODES, ROUND_RANGE, defaultRound, sentRound,
  cutbackStyleFor, defaultClearance, defaultTipRadius, depthLabel, family, initialSpec, isLibrary, noAbutmentOption, sentAxis, sentDepth, specBlockers,
  stumpOption, withShape,
};
