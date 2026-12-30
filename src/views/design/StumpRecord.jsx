/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */

const formatAxis = values => values.map(v => Number(v).toFixed(3)).join(', ');

/** The record's occlusal_scale ([least, median, most] over the directions round the ring). */
const formatScale = scale => (Array.isArray(scale) && scale.length === 3
  ? `${Number(scale[1]).toFixed(2)} 倍（各方向 ${Number(scale[0]).toFixed(2)}–${Number(scale[2]).toFixed(2)}）`
  : '—');

const SIDE_NAME = { buccal: '頰', lingual: '舌', mesial: '近心', distal: '遠心' };

// Why the stump grown inside the crown stopped where it did (stump.in_crown.limit, comma-separated).
const LIMIT_NAME = {
  crown_top: '到了牙冠頂端下的目標', max: '8 mm 上限', thin: '再高唇舌厚度會小於 1.0 mm', walls: '側壁離牙冠太近',
  folds: '會翻面', undercut: '會有倒凹', table: '咬合面離牙冠太近', caller: '指定高度',
};

// Why the cap was not turned to the crown's edge (stump.in_crown.turn.reason).
const TURN_REASON = { "the crown's top is no edge": '牙冠頂端不是一條切端', 'more than 30 deg': '要轉超過 30°' };
// Why the contacts' line was not used (stump.mesial.reason starts with ...).
const mesialReason = reason => (reason === 'a neighbour is missing' ? '缺一側鄰牙'
  : /deg off the arch/.test(reason ?? '') ? `接觸點連線和齒弓差太多（${reason.match(/-?\d+/)?.[0]}°）` : reason);

/** d904e98: the line the cap faces along mesio-distally (stump.mesial). */
const mesialLine = record => {
  const m = record.mesial;
  if (!m) return '';
  if (m.source === 'contacts') return `近遠心方向：鄰牙接觸點連線（比齒弓轉 ${m.turn_deg}°）`;
  return `近遠心方向：齒弓${m.asked ? `（沒用接觸點：${mesialReason(m.reason)}）` : ''}`;
};

/** feature/abutment-qc 2026-11-27: the stump built again inside the crown (stump.in_crown). */
const inCrownLine = record => {
  const ic = record.in_crown;
  if (!ic) return '';
  const limit = String(ic.limit ?? '').split(',').filter(Boolean).map(k => LIMIT_NAME[k] ?? k).join('、') || '—';
  if (ic.result !== 'grown') return `在牙冠裡長：沒長，維持 ${ic.height_before_mm} mm（${limit}）`;
  const tilt = ic.tilt?.tilt_deg ? ` · 插入方向往牙冠傾 ${ic.tilt.tilt_deg}°（離咬合方向 ${ic.tilt.axis_from_occlusal_deg}°）` : '';
  const turn = !ic.turn ? '' : ic.turn.twist_deg
    ? ` · 切端轉 ${ic.turn.twist_deg}°（對齊牙冠切端）`
    : ` · 切端沒轉（${TURN_REASON[ic.turn.reason] ?? ic.turn.reason ?? '已對齊'}）`;
  return `在牙冠裡長：${ic.height_before_mm} → ${ic.height_mm} mm（停下：${limit}）${tilt}${turn}\n`
    + `  牙冠頂端留 ${ic.top_room_mm} mm · 側壁最薄 ${ic.wall_mm} mm（收窄 ${(ic.narrowed_mm ?? []).join(' / ')} mm，`
    + `再修 ${ic.residual_move_mm} mm）· 離對咬 ${ic.antagonist_gap_mm ?? '—'} mm · ${Math.round(ic.ms ?? 0)} ms`;
};

/** ezai-pipeline 25e8e30: a cutback's axial line angles rounded (stump.round_mm, stump.rounded). */
const roundLine = record => {
  if (record.round_mm == null) return '';
  const r = record.rounded;
  if (!(record.round_mm > 0) || !r) return '軸面圓潤：沒做（σ 0）';
  if (!(r.sigma_mm > 0)) return `軸面圓潤：要求 σ ${r.sigma_asked_mm} mm，但頂端太薄（減半兩次仍會掉超過 0.15 mm），沒做`;
  const halved = Math.round(Math.log2(r.sigma_asked_mm / r.sigma_mm));
  return `軸面圓潤：σ ${r.sigma_mm} mm${halved > 0 ? `（要求 ${r.sigma_asked_mm}，頂端會掉超過 0.15 mm，減半 ${halved} 次）` : ''}`
    + ` · 切端切面提高 ${r.occlusal_raised_mm} mm · 頂端高度變化 ${r.top_change_mm} mm · 表面最多移 ${r.max_change_mm} mm`;
};

/** feature/abutment-qc: the tips and the anterior lingual (stump.finish), and Gingival Depth. */
const finishLines = record => {
  const tips = record.finish?.tips;
  const lingual = record.finish?.lingual;
  const depth = record.gingival_depth;
  return [
    tips ? `尖端：半徑 ${tips.tip_radius_mm} mm${tips.radius_from === 'default' ? '（預設）' : tips.radius_from === 'caller' ? '（指定）' : ''} · 移 ${tips.vertices_moved} 點、最多 ${tips.max_move_mm ?? 0} mm`
      + `${tips.faces_flipped ? ` · ${tips.faces_flipped} 面翻轉` : ''}${tips.skipped ? ` · 沒做：${tips.skipped}` : ''}` : '',
    record.finish && !lingual ? '前牙舌側：沒動（後牙，或選了照原樣）' : '',
    lingual ? `前牙舌側拉直：補 ${lingual.vertices_moved} 點、最多 ${lingual.max_fill_mm} mm · `
      + `牙冠最薄 ${lingual.crown_min_mm ?? '—'} mm 擋住 ${lingual.held_by_crown} 點 · 對咬擋住 ${lingual.held_by_antagonist} 點` : '',
    depth ? `齦下：${Object.keys(SIDE_NAME).map(side => `${SIDE_NAME[side]} ${depth.mm?.[side]}`).join(' · ')} mm`
      + `（沿插入方向往下，往上 ${depth.span_mm} mm 內接回）` : '',
  ];
};

/** feature/stump-height (2026-12-22): how tall the stump came out, and the height asked. */
const finalLine = record => {
  if (!record.final) return '';
  const a = record.height_asked ?? record.occlusal_asked;
  return `修整後高度 ${record.final.height_mm} mm（margin 平均起）· ${record.final.height_above_margin_top_mm} mm（margin 最高點起）`
    + (record.final.below_crown_top_mm != null ? ` · 牙冠最高點下 ${record.final.below_crown_top_mm} mm` : '')
    + (a ? ` · 要求 ${a.asked_mm} mm，差 ${a.off_mm} mm（切 ${a.cuts} 次、修整 ${a.finished_times} 次）` : '');
};

/**
 * A mode=stump job's own record (manifest `stump`), line by line: what the service chose and
 * measured -- the library group and cap, heights, the axis, the stitching into the scan, and for a
 * cutback its style, thicknesses and the scale of the occlusal form.
 *
 * Props: record (manifest.stump) or null.
 */
const StumpRecord = ({ record }) => {
  if (!record) return null;
  const lines = record.kind === 'cutback' ? [
    record.style === 'scaled'
      ? `Cutback（等比縮小）：軸面 ${record.cutback_mm} mm · 咬合面切 ${record.occlusal_cut_mm ?? record.occlusal_mm} mm · 肩台 ${record.shoulder_mm} mm · 軸面傾斜 ${record.taper_deg}°（體素 ${record.voxel_mm} mm）`
      : record.style === 'ring'
        ? `Cutback（舊版）：軸面 ${record.cutback_mm} mm · 咬合面切 ${record.occlusal_cut_mm ?? record.occlusal_mm} mm · 肩台 ${record.shoulder_mm} mm · 軸面傾斜 ${record.taper_deg}°（體素 ${record.voxel_mm} mm）`
        : `Cutback（${record.style}）：內縮 ${record.cutback_mm} mm · 肩台 ${record.shoulder_mm ?? '—'} mm（體素 ${record.voxel_mm} mm）`,
    record.style === 'scaled' ? `咬合面縮放：${formatScale(record.occlusal_scale)}${record.occlusal_scale_md === false ? '（前牙：只縮唇舌、近遠心不縮，切端兩角跟著牙冠）' : '（牙冠外形對肩台內緣，只縮平面、不縮高度）'}` : '',
    roundLine(record),
    `${record.final ? '修整前高度' : '高度'} ${record.height_mm} mm · 離對咬 ${record.antagonist_gap_mm ?? '—'} mm · 沒縫合的邊 ${record.open_margin_edges}`,
    finalLine(record),
    `插入方向 ${record.axis_source === 'occlusal' ? '咬合方向（沿原本的方向切不出來）' : record.base?.axis_source === 'caller' ? '指定' : '自然傾斜'}，離咬合方向 ${record.axis_from_occlusal_deg}° · 原座標 [${formatAxis(record.insertion_axis_original ?? [])}]`,
    record.base ? `牙冠先長在資料庫支台齒上：${record.base.group} · ${record.base.cap} · ${record.base.height_mm} mm` : '',
    ...finishLines(record),
  ] : [
    `牙位群組 ${record.group}（${record.group_source}）· 資料庫 ${record.cap}`,
    `高度 ${record.height_mm} mm（${record.in_crown?.result === 'grown' ? `第一次長 ${record.height_before_crown_mm} mm：` : ''}自然 ${record.natural_height_mm} mm`
      + `${record.height_policy === 'antagonist' ? ` · 長到對咬：鄰牙限制 ${record.neighbour_limit_above_ring_mm ?? '—'} mm · 上限 ${record.height_cap_mm ?? '—'} mm` : ''}`
      + `）· 肩台 ${record.shoulder_mm} mm · 離對咬 ${record.antagonist_gap_mm ?? '—'} mm`
      + `${record.in_crown?.result === 'grown' ? '（在牙冠裡長之後）' : `（要求 ${record.clearance_mm}）`}`,
    finalLine(record),
    inCrownLine(record),
    mesialLine(record),
    `插入方向 ${record.axis_source === 'caller' ? '指定' : record.axis_source === 'crown' ? '往牙冠傾斜' : '自然傾斜'}，離咬合方向 ${record.axis_from_occlusal_deg}° · 原座標 [${formatAxis(record.insertion_axis_original ?? [])}]`,
    `cap 縮放 ${record.cap_scale?.join(' / ')} · margin 環 ${record.ring_md_bl_mm?.join(' × ')} mm（近遠心 × 頰舌）`,
    `洞口 ${record.hole_edge_vertices} 點，吸附到 margin ${record.hole_snapped?.moved} 點（最多 ${record.hole_snapped?.max_move_mm} mm）· 沒縫合的邊 ${record.open_margin_edges}`,
    ...finishLines(record),
  ];
  return <pre className='flow-message'>{lines.filter(Boolean).join('\n')}</pre>;
};

export default StumpRecord;
