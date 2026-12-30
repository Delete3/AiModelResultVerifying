/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Button, Checkbox, Segmented, Select, Tag, Tooltip } from 'antd';

import Editor from '../../utils/Editor';
import CaseScene from '../../utils/function/CaseScene';
import MarginEditor from '../../utils/function/margin-editor/MarginEditor';
import { formatMarginPts } from '../../utils/function/margin-editor/marginPts';
import {
  getPipelineHealth, isAnteriorFdi, isPosteriorFdi, singleArchTargets, CROWN_MODELS, PIPELINE_MODES, PIPELINE_TARGETS,
  runPipelineJob,
} from '../../utils/function/EzaiPipelineApi';
import { classifyScans, describeJawSideError, sideOf } from '../../utils/function/JawSideApi';
import { runCrownsJob } from '../../utils/function/ScanAiApi';
import { loadLibraryIndex } from '../../utils/function/peek/peekBase';
import { loadGeometry } from '../../utils/loader/loadGeometry';
import { useMarginEditor } from '../../utils/tool/useStores';
import PeekBuilder from '../peek/peekBuilder';
import PeekLowerSection from '../peek/PeekLowerSection';
import { ABUTMENT_DEFAULTS, DEFAULT_LIBRARY_PART, PEEK_DEFAULTS, pickLibraryPart } from '../peek/peekParams';
import AbutmentBuilder from '../stump/abutmentBuilder';
import AbutmentSection from '../stump/AbutmentSection';
import useImplantAdjust from '../stump/useImplantAdjust';
import CaseSection from './CaseSection';
import CrownDocs from './CrownDocs';
import CrownOptions from './CrownOptions';
import CrownsResultView from './CrownsResultView';
import describeFailure from './describeFailure';
import JigMargin, { JigSlot, useJigMargin } from './JigMargin';
import MarginSection from './MarginSection';
import { PanelGroup } from './PanelGroup';
import ResultView from './ResultView';
import ScanAiSection from './ScanAiSection';
import StumpOptions from './StumpOptions';
import StumpLiveSection from './StumpLiveSection';
import StumpRecord from './StumpRecord';
import targetWith from './targetWith';
import {
  AXIS_SOURCE, SHAPE_LABEL, STYLE_NAME, cutbackStyleFor, defaultRound, depthLabel, initialSpec, isAlone, isLibrary, isUnderCrown, noAbutmentOption, sentAxis, sentDepth,
  specBlockers, stumpOption,
} from './stumpSpec';
import useLowerBuild from './useLowerBuild';
import useStumpLive from './useStumpLive';

const JAW_NAME = { upper: '上顎', lower: '下顎' };
const TARGET_STORAGE_KEY = 'checkingViewer.pipelineTarget';

// What the tab makes. One case (scans, FDI, margin) and one pipeline target serve all three; they
// were three tabs until 2026-11-18 (牙冠設計, peek abut設計, 產生支台齒).
const PRODUCTS = {
  crown: {
    label: '牙冠',
    sub: '有支台齒',
    summary: <>已修磨的支台齒 → 牙冠。margin 讓 AI 預測（<code>mode=full</code>），或自己畫、上傳（<code>margin_override</code>）。</>,
    prepRole: '備牙顎',
    settings: '牙冠選項',
    action: '生成牙冠',
  },
  peek: {
    label: 'PEEK abut',
    sub: '植體 · 牙冠外壁',
    summary: <>植體位置還沒有支台齒：在牙齦上畫出牙冠要落的位置，服務在環內放一個支台齒再生成牙冠，只有<b>外壁</b>可用（<code>no_abutment=true</code>）；接著在瀏覽器建 PEEK 下半部。</>,
    prepRole: '植體位置所在顎',
    settings: '支台齒與牙冠',
    action: '生成牙冠外壁',
    marginNote: '直接在牙齦上畫出牙冠要落的位置，或上傳 .pts。有掃描治具（第 2 步）時可以改用「掃描桿自動預測」。',
  },
  stump: {
    label: '支台齒',
    sub: '植體 · 上半部',
    summary: <>植體位置還沒有支台齒：沿 margin 把口掃挖開，縫進一顆支台齒（資料庫形狀，或牙冠 cutback 剩下的部分），不做牙冠（<code>mode=stump</code>）；接著在瀏覽器做客製化支台齒。</>,
    prepRole: '植體位置所在顎',
    settings: '支台齒',
    action: '生成支台齒',
    marginNote: '直接在牙齦上畫出 abutment 要落的位置，或上傳 .pts。支台齒不會超出這條 margin，牙齦環太小時可以畫大一點。有掃描治具（第 2 步）時可以改用「掃描桿自動預測」。',
  },
};

const NO_OPPOSING = {
  crown: {
    message: '沒有對咬顎：以單顎模式生成',
    description: '對咬會用「鄰牙高度的平面」代替，牙冠咬合面沒有依照真實咬合，需另外確認。',
  },
  stump: { message: '沒有對咬顎', description: '支台齒用自然高度，不檢查離對咬的距離。' },
};
const IGNORE_LABEL = {
  crown: '忽略對咬顎，用單顎模式生成（比較用）',
  stump: '忽略對咬顎（不檢查離對咬的距離）',
};

// A crown's 「齒位」 (api-v2 §11): step 2's one FDI, several in one dispatcher job, or none (the AI's sites).
const FDI_SCOPES = [
  { value: 'one', label: '一顆' },
  { value: 'list', label: '多顆（一個 job）' },
  { value: 'ai', label: 'AI 判齒位' },
];
const FDI_OPTIONS = [1, 2, 3, 4].flatMap(q => [1, 2, 3, 4, 5, 6, 7, 8].map(t => ({ value: q * 10 + t, label: String(q * 10 + t) })));
const MANY_UNLABELLED_TIP = '不勾：照格子送 upper_stl_url、lower_stl_url。勾：用 inputs.scans 送、不說哪個是上顎，由 AI 判（結果會列出 AI 怎麼判）。';
const MANY_STOP_TIP = 'on_uncertain=stop：上下顎沒把握時停下；「AI 判齒位」一律停在齒位（校正集過硬目標之前，AI 的齒位都要先確認），只回 AI 的建議、不做牙冠。不勾＝continue：AI 沒把握也做完。';

// A custom abutment as one titanium piece on the implant: a 2-piece Ti-base's chimney seldom fits
// inside a stump the way it does inside a PEEK crown.
const ABUTMENT_PART = { ...DEFAULT_LIBRARY_PART, subtype: '1-Piece' };

const drawPeek = (solid, tibase) => CaseScene.setPeek(solid, tibase);
const clearPeek = () => CaseScene.clearPeek();
const drawAbutment = (solid, tibase) => CaseScene.setCustomAbutment(solid, tibase);
const clearAbutment = () => CaseScene.clearCustomAbutment();

const readStoredTarget = () => {
  try {
    const stored = window.localStorage.getItem(TARGET_STORAGE_KEY);
    return PIPELINE_TARGETS[stored] && !PIPELINE_TARGETS[stored].panel ? stored : 'z790';
  } catch {
    return 'z790';
  }
};

/** The ring's centroid, uploaded frame, or null without a closed ring. */
const ringCentre = () => {
  const ring = MarginEditor.getRing();
  if (!ring) return null;
  const centre = new THREE.Vector3();
  for (const point of ring) centre.add(point);
  return centre.divideScalar(ring.length);
};

/**
 * 「牙冠設計」: case → margin → a crown, a PEEK abut (a crown's outer shell over a stump, for a
 * site with no abutment, and the PEEK lower part built here), or a stump (stitched into the scan,
 * and a custom abutment built here) -- all through ezai-pipeline, on whichever target is chosen.
 *
 * Props: fdi, setFdi, allToothFdi, setAllToothFdi, prepJaw, scene (CaseScene snapshot), active
 * (this tab is shown: the insertion arrow is this tab's alone).
 */
const DesignPanel = ({ fdi, setFdi, allToothFdi, setAllToothFdi, prepJaw, scene, active }) => {
  const editor = useMarginEditor();
  const [product, setProduct] = useState('crown');
  const [marginSource, setMarginSource] = useState('ai');
  const [marginNotice, setMarginNotice] = useState(null);
  const [ignoreOpposing, setIgnoreOpposing] = useState(false);
  // A CROWN_MODELS key, or 'default': send no crown_model, as the callers do, and get the target's
  // crownDefault. Starts at v4 with its texture -- what a caller gets since 2026-12-15 -- named
  // outright, so the boxes below say what is sent; not remembered across visits.
  const [crownModel, setCrownModel] = useState(
    () => (PIPELINE_TARGETS[readStoredTarget()]?.crownModels?.includes('v4') ? 'v4' : 'default'));
  const [occlusalClearance, setOcclusalClearance] = useState(null);
  const [occlusalDetail, setOcclusalDetail] = useState(() => (crownModel === 'default'
    ? PIPELINE_TARGETS[readStoredTarget()]?.crownDefault === 'v4'
    : Boolean(CROWN_MODELS[crownModel]?.occlusalDetail)));
  const [contralateral, setContralateral] = useState(false);
  // PEEK abut builds over the library stump by default since 2026-12-03 (the user: it is the one being
  // improved and maintained); the generic virtual stump stays a choice.
  const [peekSpec, setPeekSpec] = useState(() => initialSpec('library'));
  const [stumpSpec, setStumpSpec] = useState(() => initialSpec('library'));
  const [target, setTarget] = useState(readStoredTarget);
  const [viewerConfig, setViewerConfig] = useState(null);
  const [health, setHealth] = useState(null);
  const [running, setRunning] = useState(null);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [scanError, setScanError] = useState(null);
  // Sorting scans into upper / lower: what it is doing now, and the browser's timings of the last one.
  const [sorting, setSorting] = useState(null);
  const [sortInfo, setSortInfo] = useState(null);
  const [libraryIndex, setLibraryIndex] = useState(null);
  const [peekEnabled, setPeekEnabled] = useState(true);
  const [peekParams, setPeekParams] = useState({ ...PEEK_DEFAULTS });
  const [peekPart, setPeekPart] = useState(null);
  const [abutEnabled, setAbutEnabled] = useState(true);
  const [abutParams, setAbutParams] = useState({ ...ABUTMENT_DEFAULTS });
  const [abutPart, setAbutPart] = useState(null);
  // The implant is being dragged on screen (step 6): the part is rebuilt once it is let go.
  const [implantDragging, setImplantDragging] = useState(false);
  // 「齒位」 of a crown through the dispatcher: 'one' (step 2's FDI), 'list' (fdiList, one job), 'ai'.
  const [fdiScope, setFdiScope] = useState('one');
  const [fdiList, setFdiList] = useState([]);
  const [manyUnlabelled, setManyUnlabelled] = useState(false);
  const [manyStop, setManyStop] = useState(false);
  const [crownsResult, setCrownsResult] = useState(null);
  // An implant's margin (PEEK abut, 支台齒): 'jig', found from the scan body on a scanning jig, or 'custom'.
  const [implantMargin, setImplantMargin] = useState('custom');
  const jig = useJigMargin({ shown: active && product !== 'crown', prepJaw, fdi });

  const peekBuild = useLowerBuild({
    createBuilder: () => new PeekBuilder(),
    draw: drawPeek,
    clear: clearPeek,
    enabled: peekEnabled && product === 'peek' && !implantDragging,
    params: peekParams,
    part: peekPart,
  });
  const abutBuild = useLowerBuild({
    createBuilder: () => new AbutmentBuilder(),
    draw: drawAbutment,
    clear: clearAbutment,
    enabled: abutEnabled && product === 'stump' && !implantDragging,
    params: abutParams,
    part: abutPart,
  });
  // 即時調整: the stump built again in this browser (WASM) for other options, and what step 6
  // needs to follow it -- the job's inputs to the abutment, and the timer that waits for a drag to
  // settle before the abutment is built again.
  const stumpLive = useStumpLive();
  const abutInput = useRef(null);
  const abutFollow = useRef(null);

  useEffect(() => {
    // Which targets this instance can reach. An older server without the endpoint just
    // leaves every target enabled, which is how the panel behaved before it existed.
    fetch('/api/viewer-config')
      .then(response => (response.ok ? response.json() : null))
      .then(setViewerConfig)
      .catch(() => setViewerConfig(null));
    // The implant library, when this instance has one: a real interface says more than the
    // generic placeholder. 2-Piece under a PEEK crown, 1-Piece under a custom abutment.
    loadLibraryIndex().then(index => {
      setLibraryIndex(index);
      if (index) {
        setPeekPart(pickLibraryPart(index, null));
        setAbutPart(pickLibraryPart(index, ABUTMENT_PART));
      }
    });
  }, []);

  const meta = PRODUCTS[product];
  const site = PIPELINE_TARGETS[target];
  const opposingJaw = prepJaw === 'upper' ? 'lower' : prepJaw === 'lower' ? 'upper' : null;
  const has = { upper: scene.hasUpper, lower: scene.hasLower };
  const hasPrep = Boolean(prepJaw && has[prepJaw]);
  const hasOpposing = Boolean(opposingJaw && has[opposingJaw]);
  const singleArch = hasPrep && (!hasOpposing || ignoreOpposing);
  // A target on another's proxy (`configuredAs`) is reachable when that one is.
  const configKey = key => PIPELINE_TARGETS[key]?.configuredAs ?? key;
  const targetConfigured = viewerConfig?.targets?.[configKey(target)] ?? true;
  // Gingival Depth, tips, anterior lingual (every production target since 2026-12-30; PIPELINE_TARGETS).
  const finish = Boolean(site.abutmentFinish);
  // ... and what steers a library stump grown in its crown (no target is flagged).
  const inCrownOptions = Boolean(site.inCrownOptions);
  // ... and since 2026-12-03 (ezai-pipeline 25e8e30) the cutback's rounding, cutback_round_mm.
  const round = Boolean(site.cutbackRound);
  // ... and a cutback by its height (feature/stump-height; the production targets since 2026-12-23).
  const byHeight = Boolean(site.stumpHeight);
  // ... and 「支台齒」's top from the crown's or the margin's highest point (the test target, 2026-12-30).
  const top = Boolean(site.stumpTop) && product === 'stump';
  // A crown takes the AI margin or a custom one. A site with no abutment has no finish line for the
  // margin model to find: there the scan body on a jig gives it ('jig'), or a person draws it.
  const marginMode = product === 'crown' ? marginSource : implantMargin;
  const spec = product === 'peek' ? peekSpec : product === 'stump' ? stumpSpec : null;
  const setSpec = product === 'peek' ? setPeekSpec : setStumpSpec;
  const depthToSend = finish && spec ? sentDepth(spec) : null;

  // The crown service's options apply wherever a crown is built: the crown, the PEEK abut's shell,
  // and the crown a cutback stump is cut back from. mode=stump refuses contralateral.
  const crownBuilt = product !== 'stump' || stumpSpec.shape === 'cutback';
  const contraOffered = product !== 'stump';
  const anterior = isAnteriorFdi(fdi);
  const posterior = isPosteriorFdi(fdi);
  // Only sent for a front tooth on a target that can do it; the box stays ticked across FDI
  // changes so going 11 -> 21 -> 11 does not lose it.
  const useContralateral = contraOffered && contralateral && anterior && Boolean(site.contralateral);
  const model = crownBuilt ? CROWN_MODELS[crownModel] ?? null : null;  // null: the service's default
  const useOcclusalDetail = crownBuilt && occlusalDetail && posterior && Boolean(site.occlusalDetail);
  const useClearance = crownBuilt ? occlusalClearance : null;
  const libraryStumpWanted = product === 'stump' || (product === 'peek' && isLibrary(peekSpec));
  // Several crowns or the AI's sites: one dispatcher job, AI margins (api-v2 §11).
  const manyScope = product === 'crown' && fdiScope !== 'one';
  const dispatcherTarget = targetWith(s => s.dispatcher);

  // The insertion arrow: a library stump's axis -- the one that will be sent, or after a job in the
  // natural mode, the one the job used.
  const axisSpec = spec && isLibrary(spec) ? spec : null;
  const axisToSend = axisSpec ? sentAxis(axisSpec) : null;
  const jobAxis = (result?.stump ?? result?.noAbutment)?.insertion_axis_original ?? null;
  const shownAxis = axisSpec ? axisToSend ?? (axisSpec.axisMode === 'natural' ? jobAxis : null) : null;

  useEffect(() => {
    const centre = active && shownAxis && prepJaw ? ringCentre() : null;
    CaseScene.setInsertionArrow(prepJaw, centre, centre && new THREE.Vector3(...shownAxis).normalize());
  }, [active, shownAxis, prepJaw, editor, scene]);
  useEffect(() => () => CaseScene.clearInsertionArrow(), []);

  // AIrDesign's insertion operation: the reverse of where the camera looks, in the frame of the
  // uploaded scan (the frame the service takes the axis in).
  const viewAxis = () => {
    const mesh = CaseScene.meshes[prepJaw];
    if (!mesh || !Editor.control) return null;
    mesh.updateMatrixWorld();
    const toScan = new THREE.Matrix3().setFromMatrix4(mesh.matrixWorld).invert();
    const look = Editor.control.camera.getWorldDirection(new THREE.Vector3());
    return look.negate().applyMatrix3(toScan).normalize().toArray().map(v => Number(v.toFixed(4)));
  };
  const captureView = () => {
    const axis = viewAxis();
    if (axis) setSpec(prev => ({ ...prev, viewAxis: axis }));
  };
  // The same for step 6's implant axis, the PEEK crown's or the custom abutment's (only in this
  // browser: no job is sent): the implant stands on the view itself, so the tilts go back to 0
  // and no ±30° limit applies.
  const captureImplantView = setParams => () => {
    const axis = viewAxis();
    if (axis) {
      setParams(prev => ({
        ...prev, axis_mode: 'custom', axis_vector: axis, axis_vector_from: 'view', tilt_md_deg: 0, tilt_bl_deg: 0,
      }));
    }
  };
  const capturePeekView = captureImplantView(setPeekParams);
  const captureAbutView = captureImplantView(setAbutParams);

  const lookAlong = () => {
    const centre = ringCentre();
    if (centre && shownAxis) CaseScene.viewAlong(prepJaw, centre, new THREE.Vector3(...shownAxis).normalize());
  };

  // Step 6 of 支台齒 and PEEK abut: the implant under the custom abutment or the PEEK crown, on
  // screen and easy to move. One instance, given the shown product's values (useImplantAdjust).
  const peekShown = product === 'peek';
  const implant = useImplantAdjust({
    active: Boolean(active) && (product === 'stump' || peekShown),
    hasJob: peekShown ? peekBuild.hasJob : abutBuild.hasJob,
    params: peekShown ? peekParams : abutParams,
    setParams: peekShown ? setPeekParams : setAbutParams,
    place: peekShown ? peekBuild.place : abutBuild.place,
    setDragging: setImplantDragging,
    prepJaw,
    viewAxis,
    setAxisFromView: peekShown ? capturePeekView : captureAbutView,
  });

  // What is on screen describes one job; a new case, scan or product puts it away.
  const dropJob = () => {
    peekBuild.drop();
    abutBuild.drop();
    stumpLive.close();
    abutInput.current = null;
    clearTimeout(abutFollow.current);
    CaseScene.clearCrown({ silent: true });
    CaseScene.showResultLayers();
    setResult(null);
    setCrownsResult(null);
  };

  // The AI齒位 tab replaces the scans too (its own upload, its 困難案例): a result made from the
  // old ones is put away, as an upload here does (uploadScan already did; once more is harmless).
  // Only CaseScene.setScan / removeScan / swapScans move the revision.
  const seenRevision = useRef(scene.revision);
  useEffect(() => {
    if (scene.revision === seenRevision.current) return;
    seenRevision.current = scene.revision;
    dropJob();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a replaced scan is the only trigger
  }, [scene.revision]);

  const chooseProduct = value => {
    if (value === product) return;
    setProduct(value);
    dropJob();
    CaseScene.clearReferenceRing();
    setError(null);
  };

  const chooseTarget = value => {
    setTarget(value);
    setHealth(null);
    if (CROWN_MODELS[crownModel] && !PIPELINE_TARGETS[value]?.crownModels?.includes(crownModel)) {
      setCrownModel('default');
      setOcclusalClearance(null);
      setOcclusalDetail(PIPELINE_TARGETS[value]?.crownDefault === 'v4');
    }
    try {
      window.localStorage.setItem(TARGET_STORAGE_KEY, value);
    } catch {
      // private window or blocked storage: the choice just does not persist
    }
  };

  const chooseCrownModel = value => {
    setCrownModel(value);
    // A model may come with the clearance its callers send (none today); editable afterwards.
    setOcclusalClearance(CROWN_MODELS[value]?.occlusalClearanceMm ?? null);
    // v4 comes with 咬合面細節 ticked, v3 with it unticked; 不指定 as the target's default does
    // it (ticked where that is v4 with its texture, and unticking it sends occlusal_detail=0).
    setOcclusalDetail(value === 'default' ? site.crownDefault === 'v4' : Boolean(CROWN_MODELS[value]?.occlusalDetail));
  };

  // Ticking an option takes the panel to a target that has it; unticking leaves the target alone,
  // so on / off on the same case and target is one click.
  const toggleContralateral = checked => {
    setContralateral(checked);
    const where = targetWith(s => s.contralateral);
    if (checked && !site.contralateral && where) chooseTarget(where);
  };
  const toggleOcclusalDetail = checked => {
    setOcclusalDetail(checked);
    const where = targetWith(s => s.occlusalDetail);
    if (checked && !site.occlusalDetail && where) chooseTarget(where);
  };

  // Several crowns or the AI's sites need the dispatcher and AI margins: choosing one takes the panel
  // there. Going between one crown and several puts the result on screen away.
  const toMany = () => {
    if (marginSource !== 'ai') {
      setMarginSource('ai');
      if (editor.mode !== 'idle') MarginEditor.setEditing(false);
    }
    if (!site.dispatcher && dispatcherTarget) chooseTarget(dispatcherTarget);
  };
  const chooseScope = value => {
    if ((value === 'one') !== (fdiScope === 'one')) {
      dropJob();
      setError(null);
    }
    setFdiScope(value);
    if (value !== 'one') toMany();
  };

  // 「口掃 AI」's sites, after a person ticked them: a several-crowns job, on the target they ran on.
  const takeSites = (fdis, targetKey) => {
    if (product !== 'crown') chooseProduct('crown');
    if (fdiScope === 'one') dropJob();
    setFdiScope('list');
    setFdiList(fdis);
    setError(null);
    toMany();
    if (targetKey && PIPELINE_TARGETS[targetKey]?.dispatcher) chooseTarget(targetKey);
  };

  // After a scan went into a slot (an upload, the AI's sorting, a swap): what was made from the old
  // arrangement goes.
  const scanChanged = jaw => {
    dropJob();
    if (CaseScene.referenceRing?.parent === CaseScene.meshes[jaw] || !CaseScene.meshes[prepJaw]) {
      CaseScene.clearReferenceRing();
    }
    if (jaw === prepJaw) {
      setPeekSpec(prev => ({ ...prev, viewAxis: null }));
      setStumpSpec(prev => ({ ...prev, viewAxis: null }));
    }
  };

  // A scan put in a slot by hand is still shown to the upper/lower classifier, which only labels
  // it: moving it is the person's call (上下對調).
  const askSide = async (mesh, name) => {
    CaseScene.setScanSide(mesh, { pending: true });
    try {
      const response = await classifyScans([{ geometry: mesh.geometry, name }]);
      CaseScene.setScanSide(mesh, sideOf(response, 0));
    } catch (sideError) {
      CaseScene.setScanSide(mesh, { error: describeJawSideError(sideError) });
    }
  };

  const uploadScan = jaw => async file => {
    setScanError(null);
    setSortInfo(null);
    try {
      const mesh = await CaseScene.setScan(jaw, file);
      scanChanged(jaw);
      askSide(mesh, file.name);
    } catch (uploadError) {
      setScanError(uploadError.message);
    }
    return false;
  };

  // One or two scans at once, slot unknown: the classifier sorts them. Two scans are decided as a
  // pair (the larger logit is the upper arch); one goes where it alone points. If the classifier
  // cannot answer, two scans go in in the order given and one waits for a slot to be chosen.
  const uploadSorted = async files => {
    setScanError(null);
    setSortInfo(null);
    if (files.length > 2) {
      setScanError(`一次放一個或兩個口掃（同一病例的上顎、下顎），這次選了 ${files.length} 個`);
      return;
    }
    setSorting('讀取口掃…');
    try {
      const parsed = await Promise.all(files.map(async file => ({ file, geometry: await loadGeometry(file) })));
      const unreadable = parsed.find(p => !p.geometry);
      if (unreadable) throw new Error(`${unreadable.file.name} 不是可讀的 STL / PLY / TRI`);
      setSorting('AI 判斷上下顎…');
      let response = null;
      let failure = null;
      try {
        response = await classifyScans(parsed.map(p => ({ geometry: p.geometry, name: p.file.name })));
        if (!response.success) failure = response.results.find(r => !r.success)?.error ?? '無法判斷';
      } catch (sideError) {
        failure = describeJawSideError(sideError);
      }
      let slots;   // jaw -> index into files
      if (!failure && parsed.length === 2) slots = { upper: response.pair.upper, lower: response.pair.lower };
      else if (!failure) slots = { [response.results[0].jaw]: 0 };
      else if (parsed.length === 2) slots = { upper: 0, lower: 1 };
      else {
        setScanError(`AI 沒辦法判斷 ${files[0].name} 是上顎還是下顎：${failure}。請直接放進上顎或下顎。`);
        return;
      }
      for (const [jaw, i] of Object.entries(slots)) {
        const mesh = await CaseScene.setScan(jaw, parsed[i].file, parsed[i].geometry);
        CaseScene.setScanSide(mesh, response ? sideOf(response, i) : { error: failure });
        scanChanged(jaw);
      }
      if (failure) setScanError(`AI 判斷上下顎失敗：${failure}。先照選檔的順序放（第一個當上顎），請自己確認，不對就按「上下對調」。`);
      else setSortInfo(response.client);
    } catch (uploadError) {
      setScanError(uploadError.message);
    } finally {
      setSorting(null);
    }
  };

  const swapScans = () => {
    setScanError(null);
    CaseScene.swapScans();
    scanChanged('upper');
    scanChanged('lower');
  };

  const removeScan = jaw => {
    setSortInfo(null);
    CaseScene.removeScan(jaw);
    dropJob();
    if (jaw === prepJaw) {
      setPeekSpec(prev => ({ ...prev, viewAxis: null }));
      setStumpSpec(prev => ({ ...prev, viewAxis: null }));
    }
  };

  const labelOf = key => PIPELINE_TARGETS[key]?.label;
  const caseBlockers = [];
  if (!prepJaw) caseBlockers.push('輸入有效的 FDI（11–48）');
  else if (!hasPrep) caseBlockers.push(`上傳${JAW_NAME[prepJaw]}（FDI ${fdi} 所在的顎）`);
  if (singleArch && !site.singleArch) caseBlockers.push(`「${site.label}」不支援單顎：改選 ${singleArchTargets()} 或補上對咬顎`);
  if (!targetConfigured) caseBlockers.push(`這個實例沒有設定「${site.label}」`);

  const blockers = [...caseBlockers];
  if (marginMode === 'custom') {
    if (editor.mode === 'draw') blockers.push('完成 margin 繪製（閉合）');
    else if (!editor.hasRing) blockers.push(product === 'crown' ? '繪製或上傳 margin' : '在牙齦上繪製或上傳 margin');
    else if (editor.source === 'jig' && jig.report && jig.report.fdi !== Number(fdi)) {
      blockers.push(`現在的 margin 是 FDI ${jig.report.fdi} 的：用掃描桿重新預測 FDI ${fdi}，或重新繪製`);
    }
  }
  if (marginMode === 'jig') {
    if (!jig.file) blockers.push('在第 2 步放入掃描治具（jig），或第 3 步改用自訂 margin');
    else if (jig.bodies?.length > 1 && jig.chosen == null) blockers.push(`第 3 步選哪一支掃描桿是 FDI ${fdi}`);
  }
  if (product === 'peek' && !site.noAbutment) {
    blockers.push(`「${site.label}」不能做 PEEK abut（no_abutment）：改選「${labelOf(targetWith(s => s.noAbutment))}」`);
  }
  if (libraryStumpWanted && !site.libraryStump) {
    blockers.push(`「${site.label}」沒有資料庫／cutback 支台齒：改選「${labelOf(targetWith(s => s.libraryStump))}」`
      + (product === 'peek' ? '或改選通用虛擬支台齒' : ''));
  }
  if (spec) blockers.push(...specBlockers(spec));
  if (contraOffered && contralateral && anterior && !site.contralateral) {
    blockers.push(`「${site.label}」不能參考對側牙：改選「${labelOf(targetWith(s => s.contralateral))}」或取消勾選`);
  }
  if (model && !site.crownModels?.includes(crownModel)) {
    blockers.push(`「${site.label}」還沒有「${model.label}」牙冠模型：改選「${labelOf(targetWith(s => s.crownModels?.includes(crownModel)))}」或改成「不指定」`);
  }
  if (crownBuilt && occlusalDetail && posterior && !site.occlusalDetail) {
    blockers.push(`「${site.label}」還沒有「咬合面細節」：改選「${labelOf(targetWith(s => s.occlusalDetail))}」或取消勾選`);
  }

  // Several crowns or the AI's sites: step 2's FDI and the one-arch option do not apply.
  const manyBlockers = [];
  if (manyScope) {
    if (!site.dispatcher) manyBlockers.push(`多顆、AI 判齒位只經分派器：改選「${labelOf(dispatcherTarget)}」`);
    if (marginMode !== 'ai') manyBlockers.push('多顆、AI 判齒位只用 AI margin：第 3 步改回 AI');
    if (fdiScope === 'list' && !fdiList.length) manyBlockers.push('選要做的齒位');
    if (!scene.hasUpper || !scene.hasLower) manyBlockers.push('上傳上下顎兩份口掃');
    if (!targetConfigured) manyBlockers.push(`這個實例沒有設定「${site.label}」`);
    if (model && !site.crownModels?.includes(crownModel)) manyBlockers.push(`「${site.label}」還沒有「${model.label}」牙冠模型`);
    if (occlusalDetail && !site.occlusalDetail) manyBlockers.push(`「${site.label}」還沒有「咬合面細節」`);
  }
  const shownBlockers = manyScope ? manyBlockers : blockers;

  const generateMode = product === 'stump' ? PIPELINE_MODES.stump
    : marginMode === 'ai' ? PIPELINE_MODES.full : PIPELINE_MODES.marginOverride;

  const runMany = async () => {
    setRunning('job');
    setError(null);
    setProgress('準備中…');
    dropJob();
    CaseScene.resetScanMatrices();
    CaseScene.clearReferenceRing();
    const startedAt = performance.now();
    try {
      const job = await runCrownsJob({
        route: site.route,
        files: CaseScene.files,
        labelled: !manyUnlabelled,
        fdis: fdiScope === 'list' ? fdiList : null,
        allToothFdi,
        crownModel: model ? crownModel : null,
        occlusalClearanceMm: occlusalClearance,
        // The crown service skips the teeth it is not for (anteriors).
        occlusalDetail: occlusalDetail && Boolean(site.occlusalDetail),
        onUncertain: manyStop ? 'stop' : 'continue',
        onStage: setProgress,
      });
      job.totalSeconds = (performance.now() - startedAt) / 1000;
      if (job.merged) await CaseScene.setCrown(job.merged, 'crowns.ply');
      setCrownsResult(job);
      setHealth({ ok: true, text: `${site.label} 正常 · Job ${job.view.id}` });
    } catch (runError) {
      setError(describeFailure(runError, site));
    } finally {
      setRunning(null);
    }
  };

  const run = async mode => {
    const predicting = mode === PIPELINE_MODES.marginOnly;
    const forProduct = product;
    const ring = !predicting && marginMode !== 'ai' ? MarginEditor.getRing() : null;
    setRunning(predicting ? 'margin' : 'job');
    setError(null);
    setProgress('準備中…');
    // The result panel only ever describes one job, so whatever is on screen goes with it.
    dropJob();
    CaseScene.resetScanMatrices();
    if (forProduct !== 'crown') CaseScene.clearReferenceRing();
    if (ring) MarginEditor.setEditing(false);
    const startedAt = performance.now();
    try {
      const job = await runPipelineJob({
        upperStl: CaseScene.files.upper,
        lowerStl: CaseScene.files.lower,
        fdi: Number(fdi),
        allToothFdi,
        mode,
        marginPts: ring ? formatMarginPts(ring, fdi) : null,
        singleArch,
        noAbutment: forProduct === 'peek' ? noAbutmentOption(peekSpec, { finish, anterior, round, byHeight }) : null,
        stump: forProduct === 'stump' ? stumpOption(stumpSpec, { finish, inCrownOptions, anterior, round, byHeight, top: Boolean(site.stumpTop) }) : null,
        contralateral: useContralateral,
        // A margin prediction builds no crown, so none of these is sent with it.
        crownModel: !predicting && model ? crownModel : null,
        occlusalClearanceMm: predicting ? null : useClearance,
        occlusalDetail: !predicting && useOcclusalDetail,
        target,
        onStage: setProgress,
      });
      job.totalSeconds = (performance.now() - startedAt) / 1000;

      if (predicting) {
        MarginEditor.setRing(job.marginOriginal, 'ai');
        CaseScene.clearReferenceRing();
        CaseScene.focusRing(job.prepJaw, job.marginOriginal);
        setMarginSource('custom');
        setMarginNotice({ type: 'info', text: 'AI 預測的 margin 已載入，可拖曳修改後再生成牙冠。' });
      } else if (forProduct === 'stump') {
        // The crown first: setCrown clears whatever stump is on screen. Drawn see-through over
        // the stump, so the two shapes can be checked against each other (ResultView toggles it).
        if (job.stumpCrown) await CaseScene.setCrown(job.stumpCrown, job.stumpCrownName, { translucent: true });
        if (job.stumpMesh) await CaseScene.setStump(job.stumpMesh, job.stumpMeshName, { solid: true });
      } else {
        await CaseScene.setCrown(job.blob, job.fileName);
        if (forProduct === 'crown' && mode === PIPELINE_MODES.full) CaseScene.setReferenceRing(job.prepJaw, job.marginOriginal);
        else CaseScene.clearReferenceRing();
        if (job.virtualPrep) await CaseScene.setStump(job.virtualPrep, job.virtualPrepName);
      }
      // Gingival Depth: the margin the stump and the crown's rim now stand on, below the gingiva.
      if (job.marginSunkOriginal?.length > 2) CaseScene.setReferenceRing(job.prepJaw, job.marginSunkOriginal);
      setResult(job);

      // The part built in this browser from the job: the PEEK lower part from the shell, the
      // custom abutment from the stump (the implant by default on the stump's insertion axis).
      const buildInput = {
        marginOriginal: job.marginOriginal,
        // With Gingival Depth the lower part starts from the sunk margin; the implant is still
        // placed from the gingiva the scan was cut along.
        loftOriginal: job.marginSunkOriginal,
        rotation: job.rotation,
        fdi: Number(fdi),
        prepPositions: CaseScene.meshes[job.prepJaw].geometry.getAttribute('position').array,
      };
      if (forProduct === 'peek' && job.blob) {
        await peekBuild.setJob({ ...buildInput, crownBlob: job.blob, axis: job.noAbutment?.insertion_axis_original ?? null });
      }
      if (forProduct === 'stump' && job.stumpMesh) {
        abutInput.current = buildInput;
        await abutBuild.setJob({ ...buildInput, stumpBlob: job.stumpMesh, axis: job.stump?.insertion_axis_original });
      }
      if (forProduct === 'stump' && mode === PIPELINE_MODES.stump) stumpLive.open(job);
      setHealth({ ok: true, text: `${site.label} 正常 · Job ${job.jobId}` });
    } catch (runError) {
      setError(describeFailure(runError, site));
    } finally {
      setRunning(null);
    }
  };

  // The margin from the scan body on the jig, into the margin editor. Resolves whether it is there.
  const predictFromJig = async options => {
    setRunning('margin');
    setError(null);
    setMarginNotice(null);
    setProgress('準備中…');
    dropJob();
    CaseScene.resetScanMatrices();
    CaseScene.clearReferenceRing();
    try {
      const problem = await jig.predict(setProgress, options);
      if (problem) setError(`沒有預測出 margin：${problem}`);
      return !problem;
    } finally {
      setRunning(null);
    }
  };

  // With 掃描桿自動預測 the margin is made first, as mode=full does for a crown, and sent as a custom one.
  const generate = async () => {
    if (marginMode === 'jig' && !(await predictFromJig())) return;
    run(generateMode);
  };

  // A stump from 即時調整 (or the job's own again) goes on screen in place of the one shown, and
  // step 6's abutment is built again from it once the values stop changing.
  const showLiveStump = async (stumpBlob, axis) => {
    await CaseScene.setStump(stumpBlob, 'stump_live.ply', { solid: true });
    clearTimeout(abutFollow.current);
    if (!abutInput.current || !axis) return;
    const input = abutInput.current;
    abutFollow.current = setTimeout(async () => {
      await abutBuild.setJob({ ...input, stumpBlob, axis });
      if (abutEnabled) abutBuild.rebuild();
    }, 400);
  };
  const onLiveBuilt = build => showLiveStump(build.blob, build.axis);
  const onLiveRestore = () => {
    if (result?.stumpMesh) showLiveStump(result.stumpMesh, result.stump?.insertion_axis_original);
  };

  const editResultRing = job => {
    MarginEditor.setRing(job.marginOriginal, 'ai');
    CaseScene.clearReferenceRing();
    CaseScene.focusRing(job.prepJaw, job.marginOriginal);
    setMarginSource('custom');
    setMarginNotice({ type: 'info', text: '這次 AI 用的 margin 已載入，修改後按「生成牙冠」會以自訂 margin 重跑。' });
  };

  const checkHealth = async () => {
    setHealth({ ok: null, text: '檢查中…' });
    setHealth(await getPipelineHealth(target));
  };

  const targetOptions = Object.entries(PIPELINE_TARGETS).filter(([, entry]) => !entry.panel).map(([key, entry]) => ({
    value: key,
    disabled: viewerConfig ? !viewerConfig.targets?.[configKey(key)] : false,
    label: <div className='target-option'>
      <span>{entry.label}</span>
      {entry.singleArch && <Tag color='orange' bordered={false}>單顎</Tag>}
      <span className='target-hint'>{entry.hint}</span>
    </div>,
  }));

  const crownOptions = note => <CrownOptions
    site={site}
    // Several crowns have no one FDI: a molar stands in, so 咬合面細節 stays on offer (the crown
    // service skips the anteriors, and answers a tooth the model has not learnt with v3).
    fdi={manyScope ? 16 : fdi}
    prepJaw={manyScope ? null : prepJaw}
    busy={running}
    crownModel={crownModel}
    occlusalClearance={occlusalClearance}
    contralateral={contralateral}
    occlusalDetail={occlusalDetail}
    onModel={chooseCrownModel}
    onClearance={setOcclusalClearance}
    onContralateral={toggleContralateral}
    onDetail={toggleOcclusalDetail}
    showContralateral={contraOffered && !manyScope}
    note={note}
  />;

  const manyLabel = fdiScope === 'ai' ? '生成牙冠（AI 判齒位）' : `生成 ${fdiList.length || ''} 顆牙冠`;

  const stumpOptions = (title, shapes) => <StumpOptions
    title={title}
    spec={spec}
    setSpec={setSpec}
    shapes={shapes}
    product={product}
    busy={running}
    hasPrep={hasPrep}
    hasRing={editor.hasRing}
    shownAxis={shownAxis}
    onCaptureView={captureView}
    onLookAlong={lookAlong}
    finish={finish}
    inCrownOptions={inCrownOptions}
    anterior={anterior}
    round={round}
    byHeight={byHeight}
    top={top}
  />;

  // The crown's options folded away under PEEK abut and 支台齒: their line says what will be sent.
  const crownSummary = [
    model ? `${model.label}${prepJaw && !model.teeth.includes(Number(fdi) % 10) ? `（FDI ${fdi} 會用 v3）` : ''}` : '模型不指定',
    useOcclusalDetail && '咬合面細節',
    useContralateral && '參考對側牙',
    useClearance != null && `咬合間隙 ${useClearance} mm`,
  ].filter(Boolean).join(' · ');
  const foldedCrownOptions = (title, note) => <PanelGroup id='crown-options' title={title} summary={crownSummary}>
    {crownOptions(note)}
  </PanelGroup>;

  const topKind = !top ? '' : isUnderCrown(stumpSpec, top) ? ` · 牙冠最高點下 ${stumpSpec.occlusalMm} mm`
    : stumpSpec.heightMode === 'manual' ? ` · margin 最高點上 ${stumpSpec.height} mm` : '';
  const stumpKind = product === 'stump'
    ? (stumpSpec.shape === 'cutback'
      ? `Cutback（${STYLE_NAME[cutbackStyleFor(stumpSpec, anterior)]}）`
        + (!round ? '' : (stumpSpec.roundMode ?? 'new') === 'old' ? ' · 軸面不圓潤（改之前）'
          : ` · 軸面圓潤 σ ${stumpSpec.roundMm ?? defaultRound(anterior)}`)
        + (top ? topKind : byHeight && stumpSpec.heightMode === 'manual' ? ` · 高度 ${stumpSpec.height} mm` : '')
      : `${SHAPE_LABEL[stumpSpec.shape]}${topKind}${isAlone(stumpSpec) ? ' · 不回傳牙冠外壁' : ''}`)
    : null;

  return <div className='design-panel'>
    <CrownDocs />

    <section className='panel-section'>
      <div className='section-title'><span className='step'>1</span>要做什麼</div>
      <Segmented
        block
        className='product-picker'
        value={product}
        onChange={chooseProduct}
        disabled={Boolean(running)}
        options={Object.entries(PRODUCTS).map(([value, entry]) => ({
          value,
          label: <div className='product-option'><b>{entry.label}</b><small>{entry.sub}</small></div>,
        }))}
      />
      <p className='panel-note product-summary'>{meta.summary}</p>
    </section>

    <CaseSection
      step={2}
      fdi={fdi}
      setFdi={setFdi}
      allToothFdi={allToothFdi}
      setAllToothFdi={setAllToothFdi}
      prepJaw={prepJaw}
      prepRole={meta.prepRole}
      scene={scene}
      busy={running || sorting}
      onUpload={uploadScan}
      onUploadSorted={uploadSorted}
      onSwap={swapScans}
      onRemove={removeScan}
      sorting={sorting}
      sortInfo={sortInfo}
      scanError={scanError}
      ignoreOpposing={ignoreOpposing}
      setIgnoreOpposing={setIgnoreOpposing}
      noOpposing={NO_OPPOSING[product === 'stump' ? 'stump' : 'crown']}
      ignoreLabel={IGNORE_LABEL[product === 'stump' ? 'stump' : 'crown']}
    >
      {product !== 'crown' && <JigSlot jig={jig} disabled={Boolean(running || sorting)} onPicked={() => setImplantMargin('jig')} />}
    </CaseSection>

    <ScanAiSection scene={scene} busy={running || sorting} target={target} onSwap={swapScans} onUseSites={takeSites} />

    <MarginSection
      step={3}
      marginSource={marginMode}
      setMarginSource={value => {
        (product === 'crown' ? setMarginSource : setImplantMargin)(value);
        if (value !== 'custom' && editor.mode !== 'idle') MarginEditor.setEditing(false);
      }}
      jigPanel={product === 'crown' ? null : <JigMargin
        jig={jig}
        auto={marginMode === 'jig'}
        fromJig={editor.hasRing && editor.source === 'jig'}
        canPredict={hasPrep && !running}
        busy={running}
        fdi={fdi}
        onPredict={async () => {
          if (!(await predictFromJig({ look: true }))) return;
          setImplantMargin('custom');
          setMarginNotice({ type: 'info', text: `掃描桿預測的 margin 已載入，可拖曳修改後再${meta.action}。` });
        }}
      />}
      customNote={meta.marginNote ?? null}
      fdi={fdi}
      prepJaw={prepJaw}
      hasPrepScan={hasPrep}
      busy={running}
      notice={marginNotice}
      setNotice={setMarginNotice}
      onPredict={() => {
        if (caseBlockers.length) {
          setError(`還不能預測：${caseBlockers.join('；')}`);
          return;
        }
        run(PIPELINE_MODES.marginOnly);
      }}
    />

    <section className='panel-section'>
      <div className='section-title'><span className='step'>4</span>{meta.settings}</div>
      {product === 'crown' && <>
        <div className='sub-title'>齒位</div>
        <Segmented
          block
          value={fdiScope}
          onChange={chooseScope}
          disabled={Boolean(running)}
          options={FDI_SCOPES.map(scope => ({
            ...scope,
            label: scope.value === 'one' ? `一顆（FDI ${prepJaw ? fdi : '?'}）` : scope.label,
          }))}
        />
        {fdiScope === 'list' && <Select
          mode='multiple'
          allowClear
          style={{ width: '100%', marginTop: 8 }}
          placeholder='選齒位（1–16 顆，上下顎都可以）'
          value={fdiList}
          onChange={values => setFdiList([...values].sort((a, b) => a - b).slice(0, 16))}
          options={FDI_OPTIONS}
          disabled={Boolean(running)}
        />}
        {manyScope && <>
          <p className='panel-note'>
            經分派器一個 job 做完（api-v2 §11，<code>params.fdi</code> {fdiScope === 'ai' ? '不給' : '給多顆'}），AI margin，
            全部在同一台主機。正式站一次做 2 顆；eztest 接的測試站一次 1 顆（worker 的 <code>CROWNS_AT_ONCE</code>），N 顆約是一顆的 N 倍時間。
            {fdiScope === 'ai' && 'AI 在建議做牙冠的每個位置各做一顆；植體、橋體只列出來，還不做。AI 判的齒位要先讓人確認：建議先用上面的「口掃 AI → 判齒位」確認後再做。'}
          </p>
          <div className='option-checks'>
            <Tooltip title={MANY_UNLABELLED_TIP}>
              <Checkbox checked={manyUnlabelled} onChange={e => setManyUnlabelled(e.target.checked)} disabled={Boolean(running)}>
                不告訴分派器上下顎（inputs.scans）
              </Checkbox>
            </Tooltip>
            <Tooltip title={MANY_STOP_TIP}>
              <Checkbox checked={manyStop} onChange={e => setManyStop(e.target.checked)} disabled={Boolean(running)}>
                沒把握就停（on_uncertain=stop）
              </Checkbox>
            </Tooltip>
          </div>
        </>}
        <div className='sub-title'>牙冠</div>
        {crownOptions(null)}
      </>}
      {product === 'peek' && <>
        {stumpOptions('牙冠底下的支台齒', ['library', 'virtual', 'cutback'])}
        {foldedCrownOptions('牙冠選項', null)}
      </>}
      {product === 'stump' && <>
        {stumpOptions('形狀與尺寸', ['library', 'cutback'])}
        {stumpSpec.shape === 'cutback'
          && foldedCrownOptions('Cutback 用的牙冠', '切成支台齒之前，先在資料庫支台齒上生成的那顆牙冠。')}
      </>}
    </section>

    <section className='panel-section'>
      <div className='section-title'><span className='step'>5</span>{meta.action}</div>
      <label className='stacked-label'>
        Pipeline
        <div className='target-row'>
          <Select value={target} onChange={chooseTarget} options={targetOptions} disabled={Boolean(running)} popupMatchSelectWidth={false}
            labelRender={() => <span>{site.label} <span className='target-hint'>{site.hint}</span></span>} />
          <Button onClick={checkHealth} disabled={Boolean(running)}>檢查</Button>
        </div>
      </label>
      {health && <div className={`health-line ${health.ok === false ? 'bad' : health.ok ? 'good' : ''}`}>{health.text}</div>}

      <div className='generate-summary'>
        {product === 'crown' && !manyScope && <Tag>{generateMode === PIPELINE_MODES.full ? 'AI margin（mode=full）' : '自訂 margin（mode=margin_override）'}</Tag>}
        {manyScope && <>
          <Tag>AI margin（mode=crown）</Tag>
          <Tag color='purple'>{fdiScope === 'ai' ? 'AI 判齒位' : `多顆：${fdiList.join('、') || '—'}`}</Tag>
          {manyUnlabelled && <Tag>inputs.scans</Tag>}
          {manyStop && <Tag>on_uncertain=stop</Tag>}
        </>}
        {marginMode === 'jig' && <Tag>掃描桿 margin</Tag>}
        {product === 'peek' && <Tag color='green'>{SHAPE_LABEL[peekSpec.shape]}</Tag>}
        {product === 'stump' && <Tag color='gold'>{stumpKind}</Tag>}
        {axisSpec && axisSpec.axisMode !== 'natural' && <Tag color='purple'>插入方向：{AXIS_SOURCE[axisSpec.axisMode]}</Tag>}
        {depthToSend && <Tag color='cyan'>齦下 {depthLabel(depthToSend)} mm</Tag>}
        {hasPrep && !manyScope && <Tag color={singleArch ? 'orange' : 'blue'}>{singleArch ? '單顎' : '上下顎'}</Tag>}
        {useContralateral && !manyScope && <Tag color='purple'>參考對側牙</Tag>}
        {(manyScope ? occlusalDetail && site.occlusalDetail : useOcclusalDetail) && <Tag color='cyan'>咬合面細節</Tag>}
        {model && <Tag color='geekblue'>{model.label}</Tag>}
        {useClearance != null && <Tag>咬合間隙 {useClearance} mm</Tag>}
      </div>
      <Button
        type='primary'
        size='large'
        block
        loading={running === 'job'}
        disabled={Boolean(running) || shownBlockers.length > 0}
        onClick={() => (manyScope ? runMany() : generate())}
      >
        {manyScope ? manyLabel : meta.action}
      </Button>
      {shownBlockers.length > 0 && !running && <ul className='blocker-list'>
        {shownBlockers.map(blocker => <li key={blocker}>{blocker}</li>)}
      </ul>}

      {manyScope
        ? <CrownsResultView running={running} progress={progress} error={error} result={crownsResult} siteLabel={site.label}
          onUseSites={fdis => { setFdiScope('list'); setFdiList(fdis); }} />
        : <ResultView running={running} progress={progress} error={error} result={result} onEditRing={editResultRing}
          folded={product !== 'crown'}
          record={product === 'stump' ? <StumpRecord record={result?.stump ?? null} /> : null} />}
      {product === 'stump' && !running && result && <StumpLiveSection
        result={result}
        live={stumpLive}
        anterior={isAnteriorFdi(result.stumpRebuild?.fdi ?? fdi)}
        onBuilt={onLiveBuilt}
        onRestore={onLiveRestore}
      />}
    </section>

    {product === 'peek' && <PeekLowerSection
      step={6}
      enabled={peekEnabled}
      setEnabled={setPeekEnabled}
      params={peekParams}
      setParams={setPeekParams}
      library={peekPart}
      setLibrary={value => setPeekPart(value === 'default' ? pickLibraryPart(libraryIndex, peekPart) : value)}
      libraryIndex={libraryIndex}
      state={peekBuild.state}
      busy={peekBuild.busy}
      error={peekBuild.error}
      hasJob={peekBuild.hasJob}
      onRebuild={peekBuild.rebuild}
      jobAxis={result?.noAbutment?.insertion_axis_original ?? null}
      result={result}
      running={running}
      implant={implant}
    />}
    {product === 'stump' && <AbutmentSection
      step={6}
      enabled={abutEnabled}
      setEnabled={setAbutEnabled}
      params={abutParams}
      setParams={setAbutParams}
      library={abutPart}
      setLibrary={value => setAbutPart(value === 'default' ? pickLibraryPart(libraryIndex, abutPart ?? ABUTMENT_PART) : value)}
      libraryIndex={libraryIndex}
      state={abutBuild.state}
      busy={abutBuild.busy}
      error={abutBuild.error}
      hasJob={abutBuild.hasJob}
      onRebuild={abutBuild.rebuild}
      jobAxis={result?.stump?.insertion_axis_original ?? null}
      result={result}
      running={running}
      implant={implant}
    />}
  </div>;
};

export default DesignPanel;
