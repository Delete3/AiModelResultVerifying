/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { Fragment } from 'react';
import { Alert, Button, Checkbox, Collapse, Spin, Tag, Tooltip } from 'antd';

import CaseScene from '../../utils/function/CaseScene';
import { contralateralOutcome, CROWN_MODELS, occlusalDetailOutcome } from '../../utils/function/EzaiPipelineApi';
import { formatTimings } from '../../utils/function/formatTimings';
import { downloadBlob, useCaseScene } from '../../utils/tool/useStores';
import HeightTags from './HeightTags';

const JAW_LABEL = { upper: '上顎', lower: '下顎' };

/** Only worth a tag when a scan was not an STL, or was rewritten on its way out. */
const formatTags = inputs => (inputs ?? [])
  .filter(input => input.format !== 'stl' || input.sentAs !== input.format)
  .map(input => <Tag key={input.jaw} color={input.sentAs !== input.format ? 'purple' : 'default'}>
    {JAW_LABEL[input.jaw]} .{input.format}{input.sentAs !== input.format ? ` → .${input.sentAs}（瀏覽器轉換）` : ''}
  </Tag>);

const MODE_LABEL = {
  full: 'AI margin → 牙冠',
  margin_only: '只預測 margin',
  margin_override: '自訂 margin → 牙冠',
  stump: '自訂 margin → 資料庫支台齒',
};

// grown: mode=stump's library stump grown to the neighbours' level (feature/abutment-qc); crown:
// built again inside the crown (2026-11-27).
const HEIGHT_SOURCE = { natural: '自然高度', caller: '指定高度', grown: '長到鄰牙高度', crown: '在牙冠裡長' };
const AXIS_TAG = { caller: '插入方向：指定', crown: '插入方向：往牙冠傾斜' };
// A result's tags, in reading order. `main`: in sight on every result -- what the person reads first,
// and anything that went wrong; the others are under 「詳細紀錄」 for a PEEK abut or a stump (`folded`).
const entry = (key, main, node) => ({ key, main: Boolean(main), node });
const shownTags = (entries, wanted) => entries.filter(e => e.node && wanted(e)).map(e => <Fragment key={e.key}>{e.node}</Fragment>);

/** A library stump's record (manifest stump / no_abutment), as tags. */
const libraryStumpTags = record => {
  const tooNear = record.antagonist_gap_mm != null && record.antagonist_gap_mm < (record.in_crown?.result === 'grown'
    ? record.in_crown.wall_mm : record.clearance_mm) - 0.05;
  return [
    entry('height', true, <Tag color='gold'>
      資料庫支台齒 {Number(record.height_mm).toFixed(1)} mm（{HEIGHT_SOURCE[record.height_source.split('+')[0]] ?? record.height_source}
      {record.height_source.includes('clearance') ? '，為對咬降低' : ''}）
    </Tag>),
    entry('gap', true, record.antagonist_gap_mm != null && <Tag color={tooNear ? 'red' : 'default'}>
      離對咬 {Number(record.antagonist_gap_mm).toFixed(2)} mm
    </Tag>),
    entry('axis', false, <Tag>{AXIS_TAG[record.axis_source] ?? '插入方向：自然傾斜'} {Number(record.axis_from_occlusal_deg).toFixed(1)}°</Tag>),
    entry('twist', false, record.in_crown?.result === 'grown' && record.in_crown.turn?.twist_deg ? <Tag>
      切端轉 {Number(record.in_crown.turn.twist_deg).toFixed(1)}°（對齊牙冠）
    </Tag> : null),
    entry('mesial', false, !record.in_crown && record.mesial?.source === 'contacts' && <Tag>
      近遠心：鄰牙接觸點（比齒弓轉 {Number(record.mesial.turn_deg).toFixed(1)}°）
    </Tag>),
    entry('in-crown', false, record.in_crown && record.in_crown.result !== 'grown' && <Tag>
      沒在牙冠裡重長，維持 {Number(record.in_crown.height_before_mm).toFixed(1)} mm（見紀錄）
    </Tag>),
    entry('cap', false, <Tag>{record.cap}</Tag>),
    entry('open', true, record.open_margin_edges > 0 && <Tag color='red'>margin 有 {record.open_margin_edges} 條邊沒縫合</Tag>),
    entry('cutback-failed', true, record.cutback_failed && <Tag color='red'>cutback 沒成功，回傳的是資料庫支台齒（原因見警告）</Tag>),
  ];
};

/**
 * ezai-pipeline 25e8e30 (2026-12-03): the cut-back stump's axial line angles rounded -- the
 * record's round_mm (asked, or the tooth's default) and rounded (the sigma used, halved when the
 * top would lose too much). Nothing from a pipeline older than that.
 */
const roundTag = record => {
  if (record.round_mm == null) return null;
  const used = record.rounded?.sigma_mm ?? 0;
  if (!(record.round_mm > 0)) return <Tag>軸面不圓潤（σ 0）</Tag>;
  if (!(used > 0)) return <Tag color='orange'>軸面沒圓潤（頂端太薄，要求 σ {record.round_mm}）</Tag>;
  return <Tag color={used < record.round_mm ? 'orange' : 'cyan'}>
    軸面圓潤 σ {used}{used < record.round_mm ? `（要求 ${record.round_mm}，頂端太薄自動調小）` : ''}
  </Tag>;
};

/** Whether the rounding asked for was not made, or made smaller: said in sight. */
const roundCut = record => record.round_mm > 0 && !((record.rounded?.sigma_mm ?? 0) >= record.round_mm);

/** A cutback stump's record (kind 'cutback': the crown built over the library stump, cut back). */
const cutbackTags = record => [
  entry('cut', !record.final, record.final ? <Tag color='gold'>
    Cutback 支台齒（{record.style === 'scaled' ? '等比縮小' : '舊版'}：離牙冠至少 {record.cutback_mm} · 咬合面切 {Number(record.occlusal_cut_mm ?? record.occlusal_mm).toFixed(2)} mm）
  </Tag> : <Tag color='gold'>
    {record.style === 'scaled'
      ? <>Cutback 支台齒 {Number(record.height_mm).toFixed(1)} mm（等比縮小：牆 {record.cutback_mm} · 咬合面 {record.occlusal_mm} mm · 縮放 {Number(record.occlusal_scale?.[1] ?? 1).toFixed(2)} 倍{record.occlusal_scale_md === false ? '，只縮唇舌' : ''}）</>
      : record.style === 'ring'
        ? <>Cutback 支台齒 {Number(record.height_mm).toFixed(1)} mm（舊版：牆 {record.cutback_mm} · 咬合面 {record.occlusal_mm} mm）</>
        : <>Cutback 支台齒 {Number(record.height_mm).toFixed(1)} mm（{record.style}：內縮 {record.cutback_mm} mm）</>}
  </Tag>),
  entry('round', roundCut(record), roundTag(record)),
  entry('gap', true, record.antagonist_gap_mm != null && <Tag>離對咬 {Number(record.antagonist_gap_mm).toFixed(2)} mm</Tag>),
  entry('axis', record.axis_source === 'occlusal', <Tag color={record.axis_source === 'occlusal' ? 'orange' : 'default'}>
    {record.axis_source === 'occlusal' ? '插入方向：咬合方向（沿自然傾斜切不出來）'
      : record.base?.axis_source === 'caller' ? '插入方向：指定' : '插入方向：自然傾斜'} {Number(record.axis_from_occlusal_deg).toFixed(1)}°
  </Tag>),
  entry('base', false, record.base && <Tag>牙冠先長在資料庫支台齒上（{Number(record.base.height_mm).toFixed(1)} mm · {record.base.cap}）</Tag>),
  entry('open', true, record.open_margin_edges > 0 && <Tag color='red'>margin 有 {record.open_margin_edges} 條邊沒縫合</Tag>),
];

const mm = value => (value == null ? '?' : Number(value).toFixed(2));
/**
 * mode=stump with a crown (2026-11-18): how far the crown's outer shell stands off the stump
 * (manifest stump.fit.thickness; the service leaves out the 1 mm next to the ring). The p5 is the
 * number to read: a cutback stump should sit about its cutback inside the crown everywhere.
 */
const thicknessTag = fit => {
  const t = fit?.thickness;
  if (!t?.occlusal_mm) return null;
  const inside = t.inside_points > 0;
  return <Tooltip title={`最薄：咬合面 ${mm(t.occlusal_mm.min)} · 軸面 ${mm(t.axial_mm?.min)} mm；`
    + `中位數：咬合面 ${mm(t.occlusal_mm.median)} · 軸面 ${mm(t.axial_mm?.median)} mm；離 margin ${t.rim_excluded_mm ?? 1} mm 以內不算`}>
    <Tag color={inside || t.all_mm?.min < 0.3 ? 'red' : 'default'}>
      牙冠到支台齒（p5）：咬合面 {mm(t.occlusal_mm.p5)} · 軸面 {mm(t.axial_mm?.p5)} mm
      {inside ? ` · ${t.inside_points} 點穿進支台齒` : ''}
    </Tag>
  </Tooltip>;
};

const SIDE_SHORT = { buccal: '頰', lingual: '舌', mesial: '近', distal: '遠' };
/** Gingival Depth (feature/abutment-qc): manifest stump / no_abutment .gingival_depth. */
const depthTag = record => {
  const depth = record?.gingival_depth?.mm;
  if (!depth) return null;
  return <Tooltip title='margin 沿插入方向往牙齦下移；藍綠色線是降低後的 margin（口掃半透明才看得到）'>
    <Tag color='cyan'>齦下 {Object.keys(SIDE_SHORT).map(side => `${SIDE_SHORT[side]} ${Number(depth[side] ?? 0).toFixed(1)}`).join(' · ')} mm</Tag>
  </Tooltip>;
};

/** The stump's finishing (feature/abutment-qc): manifest stump.finish. */
const finishTags = finish => {
  if (!finish) return null;
  const { tips, lingual } = finish;
  return <>
    {tips && <Tag color={tips.faces_flipped || tips.skipped ? 'orange' : 'default'}>
      {tips.tip_radius_mm ? `尖端圓角 ${tips.tip_radius_mm} mm · 最多削 ${mm(tips.max_move_mm ?? 0)} mm` : '尖端不修圓'}
      {tips.skipped ? '（沒做，見紀錄）' : ''}{tips.faces_flipped ? ` · ${tips.faces_flipped} 面翻轉` : ''}
    </Tag>}
    {lingual && <Tag>
      前牙舌側拉直 · 最多補 {mm(lingual.max_fill_mm)} mm
      {lingual.held_by_crown ? ` · ${lingual.held_by_crown} 點因牙冠最薄 ${lingual.crown_min_mm} mm 停住` : ''}
      {lingual.held_by_antagonist ? ` · ${lingual.held_by_antagonist} 點因對咬停住` : ''}
    </Tag>}
  </>;
};

/**
 * Which crown model built the crown, when the job asked for one -- the default needs no tag.
 * The crown service answers a tooth the model does not cover with v3, and says so.
 */
const crownModelTag = result => {
  if (!result.crownModel) return null;
  const label = CROWN_MODELS[result.crownModel]?.label ?? result.crownModel;
  if (result.crownModelUsed === result.crownModel) return <Tag color='geekblue'>{label}</Tag>;
  return <Tag color='orange'>
    {result.crownModelUsed ? `用 v3 生成：「${label}」沒學過這個牙位` : `服務沒有回報牙冠模型：可能沒用「${label}」`}
  </Tag>;
};

/** The per-stage table, plus whatever the browser waited on top of the service's own time. */
const timingBlock = result => {
  const fetchSeconds = Object.values(result.sources ?? {}).map(s => (s.fetch_ms ?? 0) / 1000);
  const boxFetchSeconds = fetchSeconds.length ? Math.max(...fetchSeconds) : 0;
  // Through the dispatcher: its queue (a cloud container's boot included), the pipeline's stages
  // on the box, and the rest of the dispatcher's time -- the box fetching the scans from S3 and
  // putting the result there.
  const d = result.dispatcher;
  const queued = d?.timings?.queued_s ?? 0;
  const rows = d
    ? [
      { label: 'S3 上傳', seconds: result.uploadSeconds, note: '瀏覽器 → 這台主機（台中）→ S3 東京，gzip 後' },
      { label: '分派器排隊', seconds: queued, note: d.where === 'cloud' ? '含雲端容器開機' : '' },
      ...result.timings,
      {
        label: `${d.whereLabel} 取檔與回傳`,
        seconds: Math.max(0, result.serverSeconds - queued - d.pipelineSeconds),
        note: '主機從 S3 取口掃、結果放上 S3、回報分派器',
      },
      {
        label: '送出、等待與取回',
        seconds: Math.max(0, result.totalSeconds - result.serverSeconds - result.uploadSeconds),
        note: '瀏覽器 ↔ 分派器，結果經這台主機取回',
      },
    ]
    : result.site.viaS3
    ? [
      { label: 'S3 上傳', seconds: result.uploadSeconds, note: '瀏覽器 → 這台主機 → S3' },
      ...result.timings,
      {
        label: '送出與取回',
        seconds: Math.max(0, result.totalSeconds - result.serverSeconds - result.uploadSeconds),
        note: `其中 5090 從 S3 取檔 ${boxFetchSeconds.toFixed(1)} 秒`,
      },
    ]
    : [
      ...result.timings,
      {
        label: result.site.remote ? '上傳與取回（含 tunnel）' : '上傳與取回',
        seconds: Math.max(0, result.totalSeconds - result.serverSeconds),
      },
    ];
  const params = Object.entries(result.crownParams ?? {}).map(([k, v]) => `${k}=${v}`).join(' ');
  return formatTimings(rows, result.totalSeconds)
    + (params ? `\n  牙冠參數（pipeline 決定）：${params}` : '')
    // The number most likely to be compared across boxes is the total, which for a remote
    // box includes an internet round trip and says nothing about the GPU.
    + (result.site.remote ? '\n  ⓘ 跨機比較請看各階段推論時間；總計含網路往返，不是 GPU 的差距' : '');
};

/**
 * Step 5's output: progress while a job runs, then what came back.
 *
 * Props: running (null | 'crown' | 'margin' | 'direct'), progress, error, result,
 * onEditRing (load the ring the job used into the editor), folded (a PEEK abut or a stump: the tags
 * that are not `main`, and `record`, go under 「詳細紀錄」), record (the job's own record, or null).
 */
const ResultView = ({ running, progress, error, result, onEditRing, folded = false, record = null }) => {
  const scene = useCaseScene();
  if (!running && !error && !result) return null;

  const standin = result?.manifest?.backends?.crown?.antagonist;
  const relief = Number(result?.manifest?.backends?.crown?.antagonist_relief ?? 0);
  // Only a no_abutment job has these: the stump it was built over, and whether the outer
  // surface -- the only part of such a crown meant to be used -- actually came back.
  const stump = result?.noAbutment;
  const library = [result?.stump, stump].find(record => record?.kind === 'library_stump') ?? null;
  // stump_shape=cutback: the crown built over the library stump, cut back into the stump.
  const cutback = [result?.stump, stump].find(record => record?.kind === 'cutback') ?? null;
  const deliveredShell = result?.manifest?.backends?.crown?.shell;
  // Only when 「參考對側牙」 was ticked: whether the crown service used the other side's tooth.
  const contra = contralateralOutcome(result?.manifest);
  const contraDetail = contra?.info ? Object.entries(contra.info).map(([k, v]) => `${k}=${v}`).join(' · ') : '';
  // Only when 「咬合面細節」 was ticked: whether the crown service deepened the grooves, and how far.
  const detail = occlusalDetailOutcome(result?.manifest);
  const detailInfo = detail?.info ? Object.entries(detail.info).map(([k, v]) => `${k}=${v}`).join(' · ') : '';

  const cramped = stump?.site_room_mm != null && stump.site_room_mm < 3;
  const finish = result?.stump?.finish;
  const tags = !result ? [] : [
    entry('mode', false, <Tag>{result.mode === 'stump' && cutback ? '自訂 margin → 資料庫支台齒 → 牙冠 → cutback'
      : result.mode === 'stump' && result.stumpCrown ? '自訂 margin → 資料庫支台齒 → 牙冠外壁'
        : MODE_LABEL[result.mode] ?? result.mode}</Tag>),
    entry('where', false, result.dispatcher && <Tooltip title={`分派器 job ${result.dispatcher.id} · route=${result.dispatcher.route}`}>
      <Tag color='blue'>
        在 {result.dispatcher.whereLabel} 生成{result.dispatcher.attempts > 1 ? `（第 ${result.dispatcher.attempts} 次）` : ''}
      </Tag>
    </Tooltip>),
    entry('arch', result.singleArch, result.singleArch
      ? <Tag color='orange'>單顎 · 對咬為平面替身 {standin?.height_above_margin_mm != null ? `${Number(standin.height_above_margin_mm).toFixed(1)} mm` : ''}</Tag>
      : result.mode !== 'margin_only' && <Tag color='blue'>上下顎</Tag>),
    entry('model', result.crownModelUsed !== result.crownModel, crownModelTag(result)),
    entry('clearance', false, result.crownParams?.occlusal_clearance != null && <Tag>咬合間隙 {result.crownParams.occlusal_clearance} mm</Tag>),
    ...(library ? libraryStumpTags(library) : []),
    ...(cutback ? cutbackTags(cutback) : []),
    entry('final-height', true, <HeightTags record={result.stump ?? stump} />),
    entry('thickness', true, result.stumpCrown && thicknessTag(result.stump?.fit)),
    entry('finish', finish?.tips?.faces_flipped || finish?.tips?.skipped, finishTags(finish)),
    entry('depth', true, depthTag(result.stump ?? stump)),
    entry('relief', true, relief > 0 && <Tag color='gold'>對咬被移開 {relief.toFixed(2)} mm</Tag>),
    entry('virtual', true, stump && !library && !cutback && <Tag color='green'>虛擬支台齒 {Number(stump.height_mm).toFixed(1)} mm{stump.height_source === 'caller' ? '（手動）' : ''}</Tag>),
    entry('room', cramped, stump && stump.site_room_mm != null && <Tag color={cramped ? 'red' : 'default'}>
      牙齦到對咬 {Number(stump.site_room_mm).toFixed(1)} mm
    </Tag>),
    entry('shell', deliveredShell !== 'outer', stump && (deliveredShell === 'outer'
      ? <Tag color='green'>外壁已分離</Tag>
      : <Tag color='red'>外壁分離失敗，回傳封閉牙冠</Tag>)),
    entry('contra', true, contra && <Tooltip title={[contra.raw, contraDetail].filter(Boolean).join(' · ')}>
      {contra.applied
        ? <Tag color='purple'>已參考對側牙{contra.info?.shift_mm != null ? ` · 平移 ${contra.info.shift_mm} mm` : ''}</Tag>
        : <Tag color='default'>未參考對側牙：{contra.reason}</Tag>}
    </Tooltip>),
    entry('detail', detail && !detail.applied, detail && <Tooltip title={[detail.raw, detailInfo].filter(Boolean).join(' · ')}>
      {detail.applied
        ? <Tag color='cyan'>咬合面細節{detail.info?.method === 'texture' ? ' · 紋路'
          : detail.info?.deepest_mm != null ? ` · 最深 ${detail.info.deepest_mm} mm` : ''}</Tag>
        : <Tag color='default'>未補咬合面細節：{detail.reason}</Tag>}
    </Tooltip>),
    entry('format', false, formatTags(result.inputs)),
  ];
  const buttonSize = folded ? 'small' : undefined;

  return <div className='result-view'>
    {running && <Alert type='info' showIcon icon={<Spin size='small' />} message={progress || '處理中…'} />}
    {!running && error && <Alert
      type='error'
      showIcon
      message='沒有完成'
      description={<pre className='plain-pre'>{error}</pre>}
    />}

    {!running && result && <>
      <Alert
        type={result.warnings.length ? 'warning' : 'success'}
        showIcon
        message={`${result.mode === 'margin_only' ? 'Margin 已預測' : result.mode === 'stump' ? '支台齒已生成' : '牙冠已生成'} · ${result.site.label}`}
        description={<div className='result-meta'>
          <div>{shownTags(tags, tag => !folded || tag.main)}</div>
          <div className='job-id'>Job {result.jobId} · {result.totalSeconds.toFixed(1)} 秒</div>
        </div>}
      />

      {/* The crown's outer shell over the stump (mode=stump since 2026-11-18): on and off, and
          see-through to compare it with the stump inside, or solid to look at the crown itself. */}
      {result.stumpCrown && scene.hasCrown && <div className='show-row'>
        <span>顯示</span>
        <Checkbox checked={scene.visible.crown} onChange={e => CaseScene.setVisible('crown', e.target.checked)}>牙冠外壁</Checkbox>
        <Checkbox
          checked={scene.crownTranslucent}
          disabled={!scene.visible.crown}
          onChange={e => CaseScene.setCrownTranslucent(e.target.checked)}
        >牙冠半透明</Checkbox>
        {scene.hasStump && <Checkbox checked={scene.visible.stump} onChange={e => CaseScene.setVisible('stump', e.target.checked)}>支台齒</Checkbox>}
        {/* Step 6's abutment hides the stump when it is built (its upper part IS the stump). */}
        {scene.hasAbutment && <Checkbox checked={scene.visible.abutment} onChange={e => CaseScene.setVisible('abutment', e.target.checked)}>客製化支台齒</Checkbox>}
      </div>}

      {result.warnings.length > 0 && <ul className='warning-list'>
        {result.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
      </ul>}

      <div className='button-row'>
        {result.blob && <Button size={buttonSize} type='primary' onClick={() => downloadBlob(result.blob, result.fileName)}>
          {stump ? '下載牙冠外壁 PLY' : '下載牙冠 PLY'}
        </Button>}
        {result.virtualPrep && <Button size={buttonSize} onClick={() => downloadBlob(result.virtualPrep, result.virtualPrepName)}>
          {cutback ? '下載 cutback 支台齒' : library ? '下載資料庫支台齒' : '下載虛擬支台齒'}
        </Button>}
        {result.stumpMesh && <Button size={buttonSize} type='primary' onClick={() => downloadBlob(result.stumpMesh, result.stumpMeshName)}>下載支台齒 PLY</Button>}
        {result.stumpScan && <Button size={buttonSize} onClick={() => downloadBlob(result.stumpScan, result.stumpScanName)}>下載補好的口掃 PLY</Button>}
        {result.stumpCrown && <Button size={buttonSize} onClick={() => downloadBlob(result.stumpCrown, result.stumpCrownName)}>下載牙冠外壁 PLY</Button>}
        {result.archive && <Button size={buttonSize} onClick={() => downloadBlob(result.archive, result.archiveName)}>下載完整結果 ZIP</Button>}
        {result.mode === 'full' && result.marginOriginal?.length > 2 && <Button onClick={() => onEditRing(result)}>
          用這條 AI margin 修改
        </Button>}
      </div>

      <Collapse
        size='small'
        className='timing-collapse'
        items={[
          ...(folded ? [{
            key: 'd',
            label: '詳細紀錄',
            children: <>
              <div className='result-meta'>{shownTags(tags, tag => !tag.main)}</div>
              {record}
            </>,
          }] : []),
          { key: 't', label: '各階段時間', children: <pre className='flow-message'>{timingBlock(result)}</pre> },
        ]}
      />
    </>}
  </div>;
};

export default ResultView;
