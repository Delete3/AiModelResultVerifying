/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Radio, Segmented, Slider, Spin, Tag, Tooltip } from 'antd';

import { downloadBlob } from '../../utils/tool/useStores';
import HeightTags from './HeightTags';
import { HelpTitle, OptionLine, PanelGroup } from './PanelGroup';
import {
  CROWN_TOP_RANGE, CROWN_WALL_RANGE, CUTBACK_RANGE, DEFAULT_CROWN_TOP, DEFAULT_CROWN_WALL, DEFAULT_CUTBACK,
  DEFAULT_LINGUAL_MIN, DEFAULT_OCCLUSAL, DEFAULT_SHOULDER, DEFAULT_TIP_RADIUS, DEFAULT_TIP_RADIUS_ANTERIOR_CUTBACK,
  HEIGHT, cutbackHeight, topHeight, LINGUAL_MIN_RANGE, OCCLUSAL_RANGE, ROUND_RANGE, SHOULDER_RANGE, TIP_RADIUS_RANGE, defaultRound,
} from './stumpSpec';

// The options built again here, by the service's request names (stump-wasm/README.md 〈Options〉).
// The rest (insertion axis, clearance, mesial, height reference, shape, Gingival Depth) change the
// crown or what it is built over: those still go to the service (step 4).
const LIVE_FIELDS = [
  'stump_shoulder_mm', 'cutback_style', 'cutback_mm', 'cutback_occlusal_mm', 'cutback_round_mm',
  'stump_height_mm', 'stump_crown_top_mm', 'stump_crown_wall_mm', 'stump_lean', 'stump_twist',
  'stump_tip_radius_mm', 'stump_lingual', 'lingual_crown_min_mm', 'stump_smooth', 'stump_shoulder',
  'stump_shoulder_radius_mm',
];
// stump_shoulder=band's fillet (ezai-pipeline app/shoulder_band.py RADIUS_MM, RADIUS_RANGE_MM).
const SHOULDER_RADIUS_RANGE = [0, 1.0];
const DEFAULT_SHOULDER_RADIUS = 0.6;

/** What the job asked for, of the fields built again here. */
const fromJob = requested => Object.fromEntries(LIVE_FIELDS
  .filter(field => requested?.[field] != null).map(field => [field, requested[field]]));

/** Nothing left that means the service's default. */
const clean = options => Object.fromEntries(Object.entries(options)
  .filter(([, value]) => value != null && value !== 'auto'));

/**
 * The value a control shows when the job did not ask for one: what the job used (its record), or
 * the service's default.
 */
const shownDefault = (field, record, anterior) => {
  const { finish, in_crown: inCrown } = record ?? {};
  const cutback = record?.kind === 'cutback';
  const used = {
    stump_shoulder_mm: record?.shoulder_mm,
    cutback_style: record?.style,
    cutback_mm: record?.cutback_mm,
    cutback_occlusal_mm: record?.occlusal_mm,
    cutback_round_mm: record?.round_mm,
    stump_height_mm: record?.height_mm,
    stump_crown_top_mm: inCrown?.top_room_mm,
    stump_crown_wall_mm: inCrown?.wall_mm,
    stump_tip_radius_mm: finish?.tips?.tip_radius_mm,
    lingual_crown_min_mm: finish?.lingual?.crown_min_mm,
    stump_shoulder_radius_mm: finish?.shoulder?.radius_mm,
  }[field];
  if (used != null) return used;
  return {
    stump_shoulder_mm: DEFAULT_SHOULDER.library,
    cutback_style: anterior ? 'ring' : 'scaled',
    cutback_mm: DEFAULT_CUTBACK.scaled,
    cutback_occlusal_mm: DEFAULT_OCCLUSAL,
    cutback_round_mm: defaultRound(anterior),
    stump_height_mm: HEIGHT.library.initial,
    stump_crown_top_mm: DEFAULT_CROWN_TOP,
    stump_crown_wall_mm: DEFAULT_CROWN_WALL,
    stump_tip_radius_mm: cutback && anterior ? DEFAULT_TIP_RADIUS_ANTERIOR_CUTBACK : DEFAULT_TIP_RADIUS,
    lingual_crown_min_mm: DEFAULT_LINGUAL_MIN,
    stump_shoulder_radius_mm: DEFAULT_SHOULDER_RADIUS,
    stump_lingual: 'straight',
    stump_smooth: true,
    stump_shoulder: 'band',
  }[field];
};

const fmt = (value, digits = 2) => (value == null ? '?' : Number(value).toFixed(digits));
const clamp = (value, [lo, hi]) => Math.min(hi, Math.max(lo, Number(value)));

const IN_CROWN_LIMIT = {
  crown_top: '到了牙冠頂端下的目標', max: '8 mm 上限', thin: '再高唇舌厚度會太薄', walls: '側壁離牙冠太近',
  folds: '會翻面', undercut: '會有倒凹', table: '咬合面離牙冠太近', caller: '指定高度',
};
// The options folded under 「更多調整」, as its line names the ones changed since the job.
const MORE_NAME = {
  cutback_style: '樣式', cutback_round_mm: '圓潤', stump_crown_top_mm: '牙冠頂端留', stump_crown_wall_mm: '側壁最薄',
  stump_lean: '傾斜', stump_twist: '轉切端', stump_tip_radius_mm: '尖端圓角', stump_shoulder: '肩台做法',
  stump_shoulder_radius_mm: '肩台內角', stump_lingual: '前牙舌側', lingual_crown_min_mm: '舌側最薄', stump_smooth: '修平順',
};
const AUTO_MODES = [
  { value: 'auto', label: '預設' },
  { value: 'on', label: '是' },
  { value: 'off', label: '否' },
];
const boolMode = value => (value === true ? 'on' : value === false ? 'off' : 'auto');

/**
 * What the build says about the stump, as tags; `before` is the job's own record, `server`: the
 * service built it.
 */
const buildTags = (build, before, server) => {
  const stump = build.record?.stump ?? {};
  const tips = build.record?.finish?.tips;
  const inCrown = stump.in_crown;
  return <>
    <Tag color='blue'>{server ? `重建 ${(build.ms / 1000).toFixed(1)} 秒${build.hostMs != null ? `（主機算 ${(build.hostMs / 1000).toFixed(1)}，其他是傳檔）` : ''}` : `重算 ${Math.round(build.ms)} ms`}</Tag>
    <HeightTags record={stump} before={before} />
    {stump.height_mm != null && !stump.final && <Tooltip title={`AI 結果：${fmt(before?.height_mm, 1)} mm`}>
      <Tag color='gold'>支台齒高 {fmt(stump.height_mm, 1)} mm</Tag>
    </Tooltip>}
    {inCrown && <Tag color={inCrown.result === 'grown' ? 'default' : 'orange'}>
      {inCrown.result === 'grown' ? '在牙冠裡長' : '沒在牙冠裡長'}
      （{String(inCrown.limit ?? '').split(',').filter(Boolean).map(k => IN_CROWN_LIMIT[k] ?? k).join('、') || '—'}）
    </Tag>}
    {inCrown?.tilt?.tilt_deg ? <Tag>往牙冠傾 {fmt(inCrown.tilt.tilt_deg, 1)}°</Tag> : null}
    {inCrown?.turn?.twist_deg ? <Tag>切端轉 {fmt(inCrown.turn.twist_deg, 1)}°</Tag> : null}
    {stump.rounded && <Tag>軸面圓潤 σ {stump.rounded.sigma_mm ?? 0}</Tag>}
    {tips && <Tag color={tips.faces_flipped ? 'orange' : 'default'}>
      {tips.tip_radius_mm ? `尖端圓角 ${tips.tip_radius_mm} mm · 最多削 ${fmt(tips.max_move_mm ?? 0)} mm` : '尖端不修圓'}
    </Tag>}
    {!build.finished && <Tag color='orange'>沒有修整（見警告）</Tag>}
  </>;
};

/**
 * 即時調整: the job's stump built again in this browser when its options change (useStumpLive), the
 * same as the service would for those options; the crown does not change. A cutback from a target
 * flagged `stumpHeight` (every production one) is built again on the service instead (rebuild_from, on
 * release), and there it has a height slider: the height and the occlusal reduction are one choice, so
 * moving either lets go of the other, which then shows what the build found. From a pipeline that
 * measures the top from the highest points (the record's `height_from`), so for both stumps. Each build goes on screen
 * (onBuilt) in place of the job's stump, and step 6 follows it; 「回到 AI 的結果」 puts the job's back
 * (onRestore).
 *
 * Props: result (the job), live (useStumpLive's), anterior (FDI x1-x3), onBuilt(build), onRestore().
 */
const StumpLiveSection = ({ result, live, anterior, onBuilt, onRestore }) => {
  const requested = result?.stump?.requested;
  const record = result?.stump;
  const [options, setOptions] = useState({});
  const [mode, setMode] = useState('drag');
  const sentKey = useRef(null);

  // A new job starts from what it asked for: that IS the stump on screen, nothing to build.
  useEffect(() => {
    const initial = fromJob(requested);
    setOptions(initial);
    sentKey.current = JSON.stringify(clean(initial));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one reset per job
  }, [result?.jobId]);

  const session = live.session;
  if (!session || result?.mode !== 'stump') return null;
  const ready = session.status === 'ready';
  const kind = session.kind;
  const server = Boolean(session.server);
  // Both stumps' top from the crown's or the margin's highest point (a target flagged `stumpTop`).
  const byTop = server && record?.height_from === 'margin_top';
  const byHeight = server && kind === 'cutback' && !byTop;

  const send = next => {
    const sent = clean(next);
    const key = JSON.stringify(sent);
    if (key === sentKey.current) return;
    sentKey.current = key;
    live.build(sent).then(build => build && onBuilt(build));
  };
  const change = (patch, commit = true) => {
    const next = { ...options, ...patch };
    setOptions(next);
    if (commit) send(next);
  };
  const restore = () => {
    const initial = fromJob(requested);
    setOptions(initial);
    sentKey.current = JSON.stringify(clean(initial));
    live.forget();
    onRestore();
  };

  const value = field => options[field] ?? shownDefault(field, record, anterior);
  // `found`: what to show where the option is not set, and what to say of it (byHeight's pair).
  const slider = (field, label, range, step = 0.05, digits = 2, found = null) => <div key={field} className='peek-slider'>
    <div className='peek-slider-label'>
      {label}：{fmt(options[field] ?? found?.value ?? value(field), digits)} mm{options[field] == null ? `（${found?.note ?? 'AI 用的'}）` : ''}
    </div>
    <Slider
      min={range[0]}
      max={range[1]}
      step={step}
      value={clamp(options[field] ?? found?.value ?? value(field), range)}
      onChange={v => change({ ...found?.drops, [field]: v }, mode === 'drag' && !server)}
      onChangeComplete={v => change({ ...found?.drops, [field]: v })}
      disabled={!ready}
      tooltip={{ formatter: v => `${v} mm` }}
    />
  </div>;
  const radios = (field, label, choices) => <OptionLine key={field} label={label}>
    <Radio.Group
      value={value(field)}
      onChange={e => change({ [field]: e.target.value })}
      disabled={!ready}
      options={choices.map(([v, l]) => ({ value: v, label: l }))}
    />
  </OptionLine>;
  const autoRadios = (field, label) => <OptionLine key={field} label={label}>
    <Radio.Group
      value={boolMode(options[field])}
      onChange={e => change({ [field]: e.target.value === 'auto' ? null : e.target.value === 'on' })}
      disabled={!ready}
      options={AUTO_MODES}
    />
  </OptionLine>;

  const heightManual = options.stump_height_mm != null;
  const band = value('stump_shoulder') === 'band';
  const build = live.last;
  // What the stump on screen was built with: the last build's record, or the job's.
  const shown = build?.record?.stump ?? record;
  const asked = fromJob(requested);
  const moreChanged = Object.keys(MORE_NAME)
    .filter(field => (options[field] ?? null) !== (asked[field] ?? null)).map(field => MORE_NAME[field]);

  // How the last build went: under the options in sight.
  const status = <>
    {live.error && <Alert
      className='section-alert'
      type='warning'
      showIcon
      message='這組數值做不出支台齒，畫面保留上一個'
      description={live.error}
    />}
    {build && <div className='button-row'>{buildTags(build, record, server)}{live.busy && <Spin size='small' />}</div>}
    {!build && live.busy && <div className='panel-note'><Spin size='small' /> {server ? '主機重建中…' : '重算中…'}</div>}
    {build?.warnings?.length > 0 && <ul className='warning-list'>
      {build.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
    </ul>}
  </>;

  return <div className='stump-live'>
    <HelpTitle
      title={server ? '調整支台齒（主機重建，不重跑 AI）' : '調整支台齒（瀏覽器重算，測試版）'}
      extra={build && <Button size='small' type='link' onClick={restore}>回到 AI 的結果</Button>}
    >
      {ready && (server ? <>
        放開拉桿後，主機用同一顆牙冠重建支台齒（主機算約 1 秒，加上傳檔約 2–6 秒），不重跑 AI、牙冠不變。第 6 步的客製化支台齒跟著重建。
        {byTop ? '兩個高度是同一件事的兩種量法：動一個，另一個改成服務算出來的值。' : byHeight ? '高度和咬合面內縮是同一件事的兩種說法：動一個，另一個改成服務算出來的值。' : ''}
        插入方向、離對咬、齦下深度會改到牙冠，要回第 4 步重送。
      </> : <>
        在這個瀏覽器裡用 WASM 重算（和給 airdental 前端的 dist/ 同一份），不送工單、牙冠不變；同一組數值的結果和服務算的相同
        {kind === 'cutback' ? '（cutback 局部可能差到約 0.003 mm：瀏覽器拿到的牙冠是 float32）' : ''}。
        第 6 步的客製化支台齒跟著重建。插入方向、離對咬、高度依據、齦下深度會改到牙冠，要回第 4 步重送。
        {' '}已載入：{kind === 'cutback' ? 'cutback' : '資料庫支台齒（在牙冠裡長）'}
        {session.simd ? ' · SIMD' : ' · 無 SIMD'} · 開啟 {Math.round(session.ms)} ms。
      </>)}
    </HelpTitle>
    {session.status === 'none' && <p className='panel-note'>這個結果不能即時調整：{session.why}。</p>}
    {session.status === 'failed' && <Alert type='error' showIcon message='重算模組載入失敗' description={session.why} />}
    {session.status === 'opening' && <div className='panel-note'><Spin size='small' /> 載入中…</div>}

    {ready && <>
      {byTop && <>
        {slider('cutback_occlusal_mm', '頂端在牙冠最高點下', OCCLUSAL_RANGE, 0.05, 2, {
          value: shown?.final?.below_crown_top_mm, note: live.busy ? '計算中' : options.stump_height_mm != null ? '照高度算出來的' : 'AI 用的',
          drops: { stump_height_mm: null, stump_crown_top_mm: null },
        })}
        {slider('stump_height_mm', '頂端在 margin 最高點上', topHeight(anterior).range, 0.1, 2, {
          value: shown?.final?.height_above_margin_top_mm, note: live.busy ? '計算中' : options.cutback_occlusal_mm != null ? '照牙冠頂算出來的' : 'AI 用的',
          drops: { cutback_occlusal_mm: null, stump_crown_top_mm: null, ...(kind === 'cutback' ? { cutback_mm: null } : {}) },
        })}
        {kind === 'cutback' && anterior && slider('cutback_mm', '軸面內縮（牙冠至少留）', CUTBACK_RANGE, 0.05, 2, {
          value: shown?.cutback_mm, note: live.busy ? '計算中' : options.stump_height_mm != null || options.cutback_occlusal_mm != null ? '跟著高度' : 'AI 用的',
          drops: { stump_height_mm: null },
        })}
      </>}
      {byHeight && <>
        {slider('stump_height_mm', '支台齒高度', cutbackHeight(anterior).range, 0.1, 2, {
          value: shown?.final?.height_mm, note: live.busy ? '計算中' : '照咬合面內縮算出來的',
          drops: { cutback_occlusal_mm: null, cutback_mm: null },
        })}
        {slider('cutback_occlusal_mm', '咬合面內縮', OCCLUSAL_RANGE, 0.05, 2, {
          value: shown?.occlusal_mm, note: live.busy ? '計算中' : options.stump_height_mm != null ? '照高度算出來的' : 'AI 用的', drops: { stump_height_mm: null },
        })}
        {anterior && slider('cutback_mm', '軸面內縮（牙冠至少留）', CUTBACK_RANGE, 0.05, 2, {
          value: shown?.cutback_mm, note: live.busy ? '計算中' : options.stump_height_mm != null ? '跟著高度' : 'AI 用的',
          drops: { stump_height_mm: null },
        })}
      </>}
      {kind === 'cutback' && !byHeight && !byTop && <>
        {slider('cutback_occlusal_mm', '咬合面內縮', OCCLUSAL_RANGE)}
        {slider('cutback_mm', '軸面內縮', CUTBACK_RANGE)}
      </>}
      {kind === 'library' && !byTop && <>
        <OptionLine label='高度'>
          <Radio.Group
            value={heightManual ? 'manual' : 'auto'}
            onChange={e => change({
              stump_height_mm: e.target.value === 'manual'
                ? Number(clamp(record?.height_mm ?? HEIGHT.library.initial, HEIGHT.library.range).toFixed(1)) : null,
            })}
            disabled={!ready}
            options={[{ value: 'auto', label: '自動（在牙冠裡長）' }, { value: 'manual', label: '指定' }]}
          />
        </OptionLine>
        {heightManual && slider('stump_height_mm', '高度', HEIGHT.library.range, 0.1, 1)}
      </>}
      {slider('stump_shoulder_mm', '肩台寬', SHOULDER_RANGE)}
      {status}

      <PanelGroup
        id='stump-live-more'
        title='更多調整'
        summary={moreChanged.length ? null : '和 AI 的結果相同'}
        changed={moreChanged}
      >
        {kind === 'cutback' && <>
          {radios('cutback_style', '樣式', [['scaled', '等比縮小'], ['ring', '舊版']])}
          {slider('cutback_round_mm', '軸面圓潤 σ', ROUND_RANGE)}
        </>}
        {kind === 'library' && <>
          {slider('stump_crown_top_mm', '牙冠頂端留', CROWN_TOP_RANGE, 0.05, 2,
            byTop ? { note: 'AI 用的', drops: { cutback_occlusal_mm: null, stump_height_mm: null } } : null)}
          {slider('stump_crown_wall_mm', '牙冠側壁最薄', CROWN_WALL_RANGE)}
          {autoRadios('stump_lean', '跟牙冠傾斜')}
          {autoRadios('stump_twist', '跟牙冠轉')}
        </>}
        {slider('stump_tip_radius_mm', '尖端最小圓角半徑', TIP_RADIUS_RANGE)}
        {radios('stump_shoulder', '肩台', [['band', '重建成一圈（預設）'], ['as_built', '照原樣']])}
        {band && slider('stump_shoulder_radius_mm', '肩台內角圓角', SHOULDER_RADIUS_RANGE)}
        {anterior && radios('stump_lingual', '前牙舌側', [['straight', '拉直（預設）'], ['as_built', '照原樣']])}
        {anterior && value('stump_lingual') === 'straight' && slider('lingual_crown_min_mm', '舌側牙冠最薄', LINGUAL_MIN_RANGE)}
        <Checkbox
          checked={value('stump_smooth') !== false}
          onChange={e => change({ stump_smooth: e.target.checked ? null : false })}
          disabled={!ready}
        >最後整顆修平順（預設）</Checkbox>
        {!server && <OptionLine label='重算時機'>
          <Segmented
            size='small'
            value={mode}
            onChange={setMode}
            options={[{ value: 'drag', label: '拖曳時' }, { value: 'release', label: '放開才算' }]}
          />
        </OptionLine>}
      </PanelGroup>

      {build && <div className='button-row'>
        <Button size='small' onClick={() => downloadBlob(build.blob, `stump_live_FDI${result.manifest?.fdi ?? ''}_${result.jobId}.ply`)}>
          下載調整後的支台齒 PLY
        </Button>
      </div>}
    </>}
  </div>;
};

export default StumpLiveSection;
