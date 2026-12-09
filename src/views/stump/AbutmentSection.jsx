/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { Alert, Button, Cascader, Checkbox, InputNumber, Radio, Slider, Tag } from 'antd';

import { writeBinaryStl } from '../../utils/loader/meshConvert';
import { downloadBlob } from '../../utils/tool/useStores';
import { PEEK_DEFAULTS, PEEK_RANGES } from '../peek/peekParams';
import ImplantAdjustBlock from './ImplantAdjustBlock';
import ImplantAxisChoice from './ImplantAxisChoice';
import { AXIS_LABEL, BASE_NAME, SOURCE_LABEL } from './implantLabels';

// Below this the material around the interface is called thin. A placeholder, like the base.
const MIN_WALL_WARN_MM = 0.5;

const fmt = (value, digits = 2) => (value == null ? '—' : Number(value).toFixed(digits));
const seconds = ms => `${(ms / 1000).toFixed(2)} 秒`;

const saveStl = (geometry, fileName) => {
  const bytes = writeBinaryStl(geometry.getAttribute('position').array, geometry.index?.array ?? null);
  downloadBlob(new Blob([bytes], { type: 'model/stl' }), fileName);
};

/** The library index as Cascader options: system → type → subtype. */
const libraryOptions = index => (index?.systems ?? []).map(system => ({
  value: system.name,
  label: system.name.replace(/^Inteware /, ''),
  children: system.types.map(type => ({
    value: type.name,
    label: type.name,
    children: type.subtypes.map(subtype => ({ value: subtype.name, label: subtype.name })),
  })),
}));

/**
 * The last step of 「支台齒」 on the 牙冠設計 tab: a custom abutment, built in this browser from the job's
 * stump the way EZCAD's abutment design builds one -- the stump down to the margin, the
 * emergence lofted from the margin to the implant interface (smoothLoft.js from the stump's
 * rim, or AIrDesign's AbutmentLoft.js), the interface stitched on (abutmentBuilder.js). The
 * implant's axis and position are chosen as on the PEEK step (ImplantAxisChoice.jsx): by
 * default the stump's insertion axis, under the margin's centre, the depth from the scan's
 * soft-tissue tunnel. Every change rebuilds it.
 *
 * The implant can be moved here three ways (ImplantAdjustBlock.jsx, useImplantAdjust.js): its values with + / − buttons,
 * dragging it on screen, and its axis set to the camera's view. It moves on screen at once; the
 * abutment is rebuilt when the values settle (after a drag, when it ends).
 *
 * Props: step (its number on the panel), enabled / setEnabled, params / setParams (peekParams.js's keys), library /
 * setLibrary (a {system, type, subtype} or null for the generic base), libraryIndex (null
 * when this instance has none), state (the last build, or null), busy, error, hasStump,
 * onRebuild, onCaptureView (stand the implant on the current view), jobAxis (the stump's
 * insertion axis), result (the job, for the file names), running, implant (useImplantAdjust's).
 */
const AbutmentSection = ({
  step = 5, enabled, setEnabled, params, setParams, library, setLibrary, libraryIndex, state, busy, error,
  hasStump, onRebuild, onCaptureView, jobAxis, result, running, implant,
}) => {
  const set = (key, value) => setParams(prev => ({ ...prev, [key]: value }));
  const placement = state?.placement;
  const disabled = Boolean(running);
  const number = (key, label, step = 0.1, unit = 'mm') => <label key={key}>
    {label}（{unit}）
    <InputNumber
      size='small'
      min={PEEK_RANGES[key][0]}
      max={PEEK_RANGES[key][1]}
      step={step}
      value={params[key]}
      onChange={value => set(key, value ?? PEEK_DEFAULTS[key])}
      disabled={disabled}
    />
  </label>;

  const slider = (key, label, marks) => <div key={key} className='peek-slider'>
    <div className='peek-slider-label'>{label}：{fmt(params[key], 1)} mm</div>
    <Slider
      min={PEEK_RANGES[key][0]}
      max={PEEK_RANGES[key][1]}
      step={0.1}
      value={params[key]}
      onChange={value => set(key, value)}
      marks={marks}
      disabled={disabled}
    />
  </div>;

  const record = state?.record;
  const wall = record?.min_wall_mm;
  const ifCut = state && !state.cavity ? '若挖孔：' : '';
  const wallTag = wall == null ? null
    : wall < 0 ? <Tag color='red'>{ifCut}介面穿出支台齒 {fmt(-wall)} mm</Tag>
      : wall < MIN_WALL_WARN_MM ? <Tag color='orange'>{ifCut}介面周圍最薄 {fmt(wall)} mm</Tag>
        : <Tag color='green'>{ifCut}介面周圍最薄 {fmt(wall)} mm</Tag>;
  const chimney = record?.chimney_wall_mm;
  const chimneyTag = chimney == null ? null
    : chimney < 0 ? <Tag color='red'>鈦基座煙囪穿出支台齒 {fmt(-chimney)} mm</Tag>
      : <Tag color={chimney < MIN_WALL_WARN_MM ? 'orange' : 'green'}>煙囪周圍最薄 {fmt(chimney)} mm</Tag>;
  // A library interface keeps its screw-channel hole open: that one is expected.
  const expectedOpen = state && !state.generic ? 1 : 0;
  const openTag = record == null ? null
    : record.open_loops === expectedOpen
      ? <Tag>{expectedOpen ? '只剩螺絲通道開口（尚未做）' : '封閉實體'}</Tag>
      : <Tag color='red'>{record.open_loops - expectedOpen} 個非預期的開口</Tag>;
  const fileBase = result ? `FDI${result.manifest?.fdi ?? ''}_${result.jobId}` : 'abutment';

  return <section className='panel-section'>
    <div className='section-title'><span className='step'>{step}</span>客製化支台齒（縫到植體 interface）</div>
    <Checkbox checked={enabled} onChange={e => setEnabled(e.target.checked)} disabled={disabled}>
      生成支台齒後自動建置
    </Checkbox>
    <Alert
      className='section-alert'
      type='info'
      showIcon
      message='照 EZCAD 的 abutment design：上半部（支台齒）→ 穿齦段 → 縫到 interface'
      description={<>
        上半部就是上面生成的支台齒（到 margin 的肩台為止）；從支台齒的邊往下放樣到植體 interface，再和 interface 縫成一個實體。
        「新版」和 PEEK abut 的新版同一套（支台齒的邊不切開、不移動，只沿邊抹平約 0.03 mm 的鋸齒），「AIrDesign 原版」是 airdental 的 <code>AbutmentLoft.js</code>。
        <b>沒有 scan body</b>：植體軸、位置和 PEEK abut 一樣，預設是支台齒的插入方向、margin 中心，深度從口掃的軟組織隧道估計，都可以改。只供看效果，不能拿去製作。
      </>}
    />

    <div className='peek-group-title'>Interface</div>
    <Radio.Group
      value={library ? 'library' : 'generic'}
      onChange={e => setLibrary(e.target.value === 'library' ? 'default' : null)}
      disabled={disabled}
      options={[
        { label: '通用（佔位尺寸）', value: 'generic' },
        { label: '模型庫', value: 'library', disabled: !libraryIndex },
      ]}
    />
    {!libraryIndex && <p className='panel-note'>這個實例沒有模型庫（public/implant-library），只能用通用尺寸。</p>}
    {library && libraryIndex && <>
      <Cascader
        className='peek-library'
        size='small'
        options={libraryOptions(libraryIndex)}
        value={[library.system, library.type, library.subtype]}
        onChange={value => value?.length === 3 && setLibrary({ system: value[0], type: value[1], subtype: value[2] })}
        allowClear={false}
        disabled={disabled}
      />
      <p className='panel-note'>
        1-Piece：直接接在植體上（鈦客製化支台齒，預設）；2-Piece：黏在鈦基座上（interface 是鈦基座的孔）。
        2-Piece 的鈦基座煙囪在支台齒裡要有孔（和螺絲通道同一個，這裡沒做），支台齒比牙冠小，煙囪常會從側面穿出，結果會標示出來。
      </p>
    </>}
    {!library && <>
      <Checkbox
        className='peek-cavity'
        checked={params.cavity}
        onChange={e => set('cavity', e.target.checked)}
        disabled={disabled}
      >
        在支台齒上挖出鈦基座的孔
      </Checkbox>
      <div className='field-row peek-grid'>
        {number('interface_diameter_mm', '介面直徑')}
        {number('chimney_diameter_mm', '煙囪直徑')}
        {number('chimney_height_mm', '煙囪高度')}
        {number('collar_height_mm', '領口高度')}
      </div>
    </>}

    <ImplantAxisChoice
      params={params}
      setParams={setParams}
      placement={placement}
      jobAxis={jobAxis}
      onCaptureView={onCaptureView}
      disabled={disabled}
      autoNote='自動＝支台齒的插入方向（第 4 步：自然傾斜、目前視角或指定）。'
    />

    <div className='peek-group-title'>調整植體（拖曳、微調、剖面）</div>
    <ImplantAdjustBlock
      implant={implant}
      params={params}
      setParams={setParams}
      disabled={disabled}
      partName='支台齒'
      baseName={BASE_NAME[implant.live?.record.axis_source] ?? '植體軸向'}
      walls={[wallTag, chimneyTag]}
      busy={busy}
    >
      深度是植體平台沿上面選的植體軸向在 margin 中心下方多少，自動＝從口掃的軟組織隧道估計（兩種位置都一樣）。
      偏移以上面選的位置為起點，近心、頰側為正；傾斜是從上面選的植體軸向再傾斜（±30°，角度支台齒），要更斜就用「植體軸設為目前視角」（不受 ±30° 限制）。
      剖面連口掃一起切（不然鄰牙和牙齦會擋住切面），margin 線不切；切面沒有封口，看到的是另一面的內壁。
    </ImplantAdjustBlock>

    <div className='peek-group-title'>放樣</div>
    <Radio.Group
      value={params.loft ?? 'smooth'}
      onChange={e => set('loft', e.target.value)}
      disabled={disabled}
      options={[
        { label: '新版（平順）', value: 'smooth' },
        { label: 'AIrDesign 原版', value: 'airdesign' },
      ]}
    />

    <div className='peek-group-title'>穿齦段（EZCAD 的 tissue）</div>
    {slider('radial_mm', '整體外擴（+）／內縮（−）', { '-1': '−1', 0: '0', 3: '+3' })}
    <p className='panel-note'>只動 margin 下方（支台齒的 margin 上方是肩台，沒有外壁可以順接）。</p>
    {slider('bone_avoid_mm', 'Bone avoidance（介面上方直上）', { 0: '0', 2: '2' })}
    <p className='panel-note'>
      新版放樣：0＝穿齦段以自己的斜度直接接到介面邊緣，不轉彎去順接介面（介面上方不會凹一圈，接合處有轉角）；
      大於 0＝介面上方先直上這麼高，穿齦段再順著它接下來。
    </p>

    <div className='button-row'>
      <Button onClick={onRebuild} loading={busy} disabled={!hasStump || disabled}>重新建置</Button>
      <Button onClick={() => setParams({ ...PEEK_DEFAULTS })} disabled={disabled}>恢復預設</Button>
    </div>
    {!hasStump && !running && <p className='panel-note'>
      先生成一次支台齒；之後改這裡的參數會自動重建，不必再送 pipeline。改插入方向要重新生成支台齒。
    </p>}
    {error && <Alert className='section-alert' type='error' showIcon message={error} />}

    {state && !state.error && <div className='peek-result'>
      <div>
        <Tag color={record.loft_fallback ? 'orange' : undefined}>
          {record.loft === 'smooth' ? '新版放樣' : 'AIrDesign 原版放樣'}
          {record.loft_fallback && `（新版建不出來，改用原版：${record.loft_fallback}）`}
        </Tag>
        <Tag>
          植體軸：{AXIS_LABEL[placement.axis_source] ?? placement.axis_source}
          {placement.implant_to_insertion_deg > 0.05 && `，再傾斜 ${fmt(placement.implant_to_insertion_deg, 1)}°`}
          {' · '}離咬合方向 {fmt(placement.axis_tilt_deg, 1)}°
        </Tag>
        <Tag>植體深度 {fmt(placement.depth_mm)} mm · {SOURCE_LABEL[placement.depth_source] ?? placement.depth_source}</Tag>
        <Tag>
          {placement.position === 'margin' ? '從 margin 中心' : '從隧道'}
          {' '}近遠心 {fmt(placement.offset_md_mm)} · 頰舌 {fmt(placement.offset_bl_mm)} mm
        </Tag>
        <Tag>{state.baseLabel}</Tag>
        {state.generic && !state.cavity && <Tag color='blue'>未挖鈦基座孔</Tag>}
        {wallTag}
        {chimneyTag}
        {openTag}
      </div>
      <div className='peek-meta'>
        建置 {seconds(state.prepareMs + record.build_ms)}
        {state.prepareMs > 0 && `（對齊支台齒 ${seconds(state.prepareMs)}）`}
        {' · '}隧道：{placement.tunnel
          ? `深 ${fmt(placement.tunnel.depth_mm)} mm，離 margin 中心 ${fmt(placement.tunnel_from_margin_centre_mm)} mm`
          : '未偵測到'}
        {' · '}縫合處直徑 {fmt(record.stitched_rim_mm)} mm
        {record.smooth && ` · 支台齒的邊離 margin 最多 ${fmt(record.smooth.margin_off_mm)} mm（抹平移動 ${fmt(record.smooth.j_move_mm, 3)} mm）`}
      </div>
      <div className='button-row'>
        <Button size='small' onClick={() => saveStl(state.solid, `custom_abutment_${fileBase}.stl`)}>下載客製化支台齒（STL）</Button>
        {state.tibase && <Button size='small' onClick={() => saveStl(state.tibase, `tibase_${fileBase}.stl`)}>下載鈦基座（STL）</Button>}
      </div>
    </div>}
  </section>;
};

export default AbutmentSection;
