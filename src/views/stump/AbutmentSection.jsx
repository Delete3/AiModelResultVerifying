/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { Alert, Button, Cascader, Checkbox, InputNumber, Radio, Slider, Tag } from 'antd';
import { Fragment, useState } from 'react';

import { writeBinaryStl } from '../../utils/loader/meshConvert';
import { downloadBlob } from '../../utils/tool/useStores';
import { PEEK_DEFAULTS, PEEK_RANGES } from '../peek/peekParams';

// Below this the material around the interface is called thin. A placeholder, like the base.
const MIN_WALL_WARN_MM = 0.5;

// One press of a nudge button.
const MOVE_STEPS = [0.1, 0.25, 0.5, 1];
const ANGLE_STEPS = [1, 2, 5];
// The implant's values, each with the way its + and − buttons move it (近心、頰側、深 are +).
const PAD_ROWS = [
  { key: 'offset_md_mm', label: '近遠心', unit: 'mm', minus: '遠心', plus: '近心', auto: true },
  { key: 'offset_bl_mm', label: '頰舌', unit: 'mm', minus: '舌側', plus: '頰側', auto: true },
  { key: 'depth_mm', label: '平台深度', unit: 'mm', minus: '淺', plus: '深', auto: true },
  { key: 'tilt_md_deg', label: '近遠心傾斜', unit: '°', minus: '向遠心', plus: '向近心' },
  { key: 'tilt_bl_deg', label: '頰舌傾斜', unit: '°', minus: '向舌側', plus: '向頰側' },
];
const PLACEMENT_KEYS = PAD_ROWS.map(row => row.key);
const SECTION_OPTIONS = [
  { label: '關', value: 'off' },
  { label: '近遠心面', value: 'md' },
  { label: '頰舌面', value: 'bl' },
];

const SOURCE_LABEL = { tunnel: '依隧道估計', caller: '手動', default: '預設值' };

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
 * emergence lofted from the margin to the implant interface, the interface stitched on
 * (abutmentBuilder.js). The implant stands on the stump's insertion axis; its depth and
 * offsets come from the scan's soft-tissue tunnel unless set. Every change rebuilds it.
 *
 * The implant can be moved here three ways (useImplantAdjust.js): its values with + / − buttons,
 * dragging it on screen, and its axis set to the camera's view. It moves on screen at once; the
 * abutment is rebuilt when the values settle (after a drag, when it ends).
 *
 * Props: step (its number on the panel), enabled / setEnabled, params / setParams (peekParams.js's keys), library /
 * setLibrary (a {system, type, subtype} or null for the generic base), libraryIndex (null
 * when this instance has none), state (the last build, or null), busy, error, hasStump,
 * onRebuild, result (the job, for the file names), running, implant (useImplantAdjust's).
 */
const AbutmentSection = ({
  step = 5, enabled, setEnabled, params, setParams, library, setLibrary, libraryIndex, state, busy, error,
  hasStump, onRebuild, result, running, implant,
}) => {
  const set = (key, value) => setParams(prev => ({ ...prev, [key]: value }));
  const placement = state?.placement;
  const disabled = Boolean(running);
  const [moveStep, setMoveStep] = useState(0.25);
  const [angleStep, setAngleStep] = useState(1);
  const live = implant?.live?.record ?? null;

  // From the value in use (an auto one too: a nudge makes it manual), by one step, within range.
  const nudge = (row, sign) => {
    const current = params[row.key] ?? live?.[row.key];
    if (current == null) return;
    const stepSize = row.unit === '°' ? angleStep : moveStep;
    const [low, high] = PEEK_RANGES[row.key];
    set(row.key, Number(Math.min(high, Math.max(low, current + sign * stepSize)).toFixed(2)));
  };
  const resetPlacement = () => setParams(prev => ({
    ...prev, ...Object.fromEntries(PLACEMENT_KEYS.map(key => [key, PEEK_DEFAULTS[key]])),
  }));

  const padRow = row => {
    const isAuto = row.auto && params[row.key] == null;
    const used = live?.[row.key];
    return <Fragment key={row.key}>
      <span className='implant-pad-label'>{row.label}（{row.unit}）</span>
      <Button size='small' onClick={() => nudge(row, -1)} disabled={disabled || !live}>{row.minus} −</Button>
      <InputNumber
        size='small'
        min={PEEK_RANGES[row.key][0]}
        max={PEEK_RANGES[row.key][1]}
        step={row.unit === '°' ? angleStep : moveStep}
        value={params[row.key]}
        placeholder={isAuto ? `自動 ${fmt(used)}` : undefined}
        onChange={value => set(row.key, row.auto ? value : value ?? 0)}
        disabled={disabled}
      />
      <Button size='small' onClick={() => nudge(row, 1)} disabled={disabled || !live}>+ {row.plus}</Button>
      {row.auto
        ? <Checkbox
          className='peek-auto'
          checked={isAuto}
          onChange={e => set(row.key, e.target.checked ? null : Number((used ?? 0).toFixed(2)))}
          disabled={disabled}
        >自動</Checkbox>
        : <Button size='small' type='link' onClick={() => set(row.key, 0)} disabled={disabled || !params[row.key]}>歸零</Button>}
    </Fragment>;
  };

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
        上半部就是上面生成的支台齒（到 margin 的肩台為止）；從 margin 往下放樣到植體 interface（和 PEEK abut 同一套算法，airdental <code>AbutmentLoft.js</code>），
        再和 interface 縫成一個實體。<b>沒有 scan body</b>：植體軸＝支台齒的插入方向，平台深度與偏移從口掃的軟組織隧道估計，都可以改。只供看效果，不能拿去製作。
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

    <div className='peek-group-title'>植體位置與軸向</div>
    <div className='implant-toggles'>
      <Checkbox checked={implant.showImplant} onChange={e => implant.setShowImplant(e.target.checked)}>
        畫出植體（可拖曳）
      </Checkbox>
      <Checkbox checked={implant.translucent} onChange={e => implant.setTranslucent(e.target.checked)}>
        支台齒半透明
      </Checkbox>
    </div>
    {implant.showImplant && <p className='panel-note'>
      3D 畫面上用左鍵拖：<b className='implant-move'>橘色</b>的球或圈＝平移植體（垂直插入方向；按住 Shift＝只改深度，要從側面看）；
      <b className='implant-tilt'>紅色</b>軸頂端的球或圈＝改軸向（繞植體平台轉）。拖的時候只有植體跟著動，放開後才重建支台齒。植體本體是示意（Ø4.1 × 10 mm）。
    </p>}
    <div className='implant-steps'>
      <span>每按一次</span>
      <Radio.Group
        size='small'
        optionType='button'
        value={moveStep}
        onChange={e => setMoveStep(e.target.value)}
        options={MOVE_STEPS.map(value => ({ label: `${value} mm`, value }))}
      />
      <Radio.Group
        size='small'
        optionType='button'
        value={angleStep}
        onChange={e => setAngleStep(e.target.value)}
        options={ANGLE_STEPS.map(value => ({ label: `${value}°`, value }))}
      />
    </div>
    <div className='implant-pad'>
      {PAD_ROWS.map(padRow)}
    </div>
    <div className='button-row'>
      <Button size='small' onClick={implant.axisFromView} disabled={disabled || !live}>植體軸設為目前視角</Button>
      <Button size='small' onClick={implant.lookAlongImplant} disabled={!live}>從植體軸看</Button>
      <Button
        size='small'
        onClick={() => setParams(prev => ({ ...prev, tilt_md_deg: 0, tilt_bl_deg: 0 }))}
        disabled={disabled || (!params.tilt_md_deg && !params.tilt_bl_deg)}
      >植體軸＝插入方向</Button>
      <Button size='small' onClick={resetPlacement} disabled={disabled}>植體位置恢復自動</Button>
    </div>
    {implant.note && <p className='panel-note implant-note'>{implant.note}</p>}
    <div className='implant-section'>
      <span>剖面（通過植體軸）</span>
      <Radio.Group
        size='small'
        optionType='button'
        value={implant.section}
        onChange={e => implant.setSection(e.target.value)}
        options={SECTION_OPTIONS}
      />
      <Checkbox checked={implant.flip} onChange={e => implant.setFlip(e.target.checked)} disabled={implant.section === 'off'}>
        看另一半
      </Checkbox>
      <Button size='small' onClick={implant.lookAtSection} disabled={!live || implant.section === 'off'}>正對剖面</Button>
    </div>
    {live && <div className='peek-meta'>
      {implant.dragging ? '拖曳中（放開後重建）· ' : ''}
      平台在 margin 中心下 {fmt(live.depth_mm)} mm · 近遠心 {fmt(live.offset_md_mm)} · 頰舌 {fmt(live.offset_bl_mm)} mm
      {' · '}植體軸離插入方向 {fmt(live.implant_to_insertion_deg, 1)}°、離咬合方向 {fmt(live.axis_tilt_deg, 1)}°
    </div>}
    {/* The thickness the last build left, next to the controls that change it (also in the result below). */}
    {(wallTag || chimneyTag) && <div className='implant-walls'>
      {(busy || implant.dragging) && <Tag>{implant.dragging ? '放開後重算' : '重算中…'}</Tag>}
      {wallTag}
      {chimneyTag}
    </div>}
    <p className='panel-note'>
      植體軸預設和支台齒的插入方向同一條（第 4 步：自然傾斜、目前視角或指定）。深度是植體平台沿這條軸在 margin 環中心下方多少；
      偏移與傾斜都是近心、頰側為正，傾斜＝植體軸和插入方向的夾角（角度支台齒）。自動＝從口掃的軟組織隧道估計。
      剖面連口掃一起切（不然鄰牙和牙齦會擋住切面），margin 線不切；切面沒有封口，看到的是另一面的內壁。
    </p>

    <div className='peek-group-title'>穿齦段（EZCAD 的 tissue）</div>
    {slider('radial_mm', '整體外擴（+）／內縮（−）', { '-1': '−1', 0: '0', 3: '+3' })}
    {slider('bone_avoid_mm', 'Bone avoidance（介面上方直上）', { 0: '0', 2: '2' })}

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
        <Tag>植體深度 {fmt(placement.depth_mm)} mm · {SOURCE_LABEL[placement.depth_source] ?? placement.depth_source}</Tag>
        <Tag>近遠心 {fmt(placement.offset_md_mm)} · 頰舌 {fmt(placement.offset_bl_mm)} mm</Tag>
        <Tag>植體軸離咬合方向 {fmt(placement.axis_tilt_deg, 1)}°{placement.implant_to_insertion_deg > 0.05 ? ` · 和插入方向夾 ${fmt(placement.implant_to_insertion_deg, 1)}°` : ''}</Tag>
        <Tag>{state.baseLabel}</Tag>
        {state.generic && !state.cavity && <Tag color='blue'>未挖鈦基座孔</Tag>}
        {wallTag}
        {chimneyTag}
        {openTag}
      </div>
      <div className='peek-meta'>
        建置 {seconds(state.prepareMs + record.build_ms)}
        {state.prepareMs > 0 && `（對齊支台齒 ${seconds(state.prepareMs)}）`}
        {' · '}隧道：{placement.tunnel ? `深 ${fmt(placement.tunnel.depth_mm)} mm` : '未偵測到'}
        {' · '}縫合處直徑 {fmt(record.stitched_rim_mm)} mm
      </div>
      <div className='button-row'>
        <Button size='small' onClick={() => saveStl(state.solid, `custom_abutment_${fileBase}.stl`)}>下載客製化支台齒（STL）</Button>
        {state.tibase && <Button size='small' onClick={() => saveStl(state.tibase, `tibase_${fileBase}.stl`)}>下載鈦基座（STL）</Button>}
      </div>
    </div>}
  </section>;
};

export default AbutmentSection;
