/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { Fragment } from 'react';
import { Alert, Button, Cascader, Checkbox, InputNumber, Radio, Slider, Tag } from 'antd';

import { writeBinaryStl } from '../../utils/loader/meshConvert';
import { downloadBlob } from '../../utils/tool/useStores';
import { HelpTitle, PanelGroup } from '../design/PanelGroup';
import { PEEK_DEFAULTS, PEEK_RANGES } from '../peek/peekParams';
import ImplantAdjustBlock from './ImplantAdjustBlock';
import ImplantViewBlock from './ImplantViewBlock';
import { AXIS_LABEL, BASE_NAME, SOURCE_LABEL } from './implantLabels';

export const fmt = (value, digits = 2) => (value == null ? '—' : Number(value).toFixed(digits));
const seconds = ms => `${(ms / 1000).toFixed(2)} 秒`;

const saveStl = (geometry, fileName) => {
  const bytes = writeBinaryStl(geometry.getAttribute('position').array, geometry.index?.array ?? null);
  downloadBlob(new Blob([bytes], { type: 'model/stl' }), fileName);
};

// Below this the material around the interface is called thin. A placeholder, like the base.
const MIN_WALL_WARN_MM = 0.5;
/** A least thickness as a tag: red when it comes through, orange when thin. */
export const wallTag = (wall, through, least) => (wall == null ? null
  : wall < 0 ? <Tag color='red'>{through} {fmt(-wall)} mm</Tag>
    : <Tag color={wall < MIN_WALL_WARN_MM ? 'orange' : 'green'}>{least} {fmt(wall)} mm</Tag>);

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

const GENERIC_FIELDS = [
  ['interface_diameter_mm', '介面直徑'], ['chimney_diameter_mm', '煙囪直徑'],
  ['chimney_height_mm', '煙囪高度'], ['collar_height_mm', '領口高度'],
];
const POSITION_NAME = {
  axis_mode: '軸向', depth_mm: '深度', offset_md_mm: '近遠心', offset_bl_mm: '頰舌', tilt_md_deg: '近遠心傾斜', tilt_bl_deg: '頰舌傾斜',
};

/**
 * Step 6 of PEEK abut and of 「支台齒」: a part built in this browser on the implant, from what the
 * job returned. The same layout for both: how the last build came out, the emergence, what is
 * drawn, then -- folded, each line saying the value in use -- the interface, the implant's
 * position and the build's figures. PeekLowerSection.jsx and AbutmentSection.jsx give it the words
 * and the tags that differ.
 *
 * Props, the part's own:
 * id ('peek' | 'abutment'), title, help (the explanation behind 「說明」), partName (what is rebuilt
 * and made see-through), baseTitle / baseNote (the titanium base's group and its note), cavityLabel,
 * axisNote (what 「自動」 is for the axis), radialNote, walls (Tags of the thickness left), notes (what
 * the last build has to say beside the sliders), warnings, meta (more lines of figures),
 * defaults (what 「恢復預設」 goes back to), autoInset (offer 「自動內縮」 over the radial slider),
 * prepareName (what is aligned before a build), axisWarnDeg (an axis further than this from the
 * occlusal direction is orange; null: never), downloads ([label, geometry, file name]), emptyNote.
 *
 * Props, common: step, enabled / setEnabled (build it after each job), params / setParams
 * (peekParams.js's keys), library / setLibrary (a {system, type, subtype} or null for the generic
 * base), libraryIndex (null when this instance has none), state (the last build, or null), busy,
 * error, hasJob (something to build on), onRebuild, jobAxis (the job's insertion axis, or null),
 * running (a whole job in flight), implant (useImplantAdjust's).
 */
const LowerPartSection = ({
  id, title, help, partName, baseTitle, baseNote = null, cavityLabel, axisNote, radialNote, walls = [], notes = [], warnings = [],
  meta = [], defaults = PEEK_DEFAULTS, autoInset = false, prepareName, axisWarnDeg = null, downloads = [], emptyNote,
  step, enabled, setEnabled, params, setParams, library, setLibrary, libraryIndex, state, busy, error, hasJob, onRebuild,
  jobAxis, running, implant,
}) => {
  const set = (key, value) => setParams(prev => ({ ...prev, [key]: value }));
  const disabled = Boolean(running);
  const built = state && !state.error ? state : null;
  const record = built?.record;
  const placement = built?.placement;

  const slider = (key, label, marks, automatic = false) => <div className='peek-slider'>
    <div className='peek-slider-label'>{label}：{automatic ? '自動' : `${fmt(params[key], 1)} mm`}</div>
    <Slider
      min={PEEK_RANGES[key][0]}
      max={PEEK_RANGES[key][1]}
      step={0.1}
      value={params[key]}
      onChange={value => set(key, value)}
      marks={marks}
      disabled={disabled || automatic}
    />
  </div>;

  // A library interface keeps its screw-channel hole open, as in AIrDesign: that one is expected.
  const expectedOpen = built && !built.generic ? 1 : 0;
  const openWrong = record != null && record.open_loops !== expectedOpen;
  const tilted = placement && axisWarnDeg != null && placement.axis_tilt_deg > axisWarnDeg;
  const axisTag = placement && <Tag color={tilted ? 'orange' : undefined}>
    植體軸：{AXIS_LABEL[placement.axis_source] ?? placement.axis_source}
    {placement.implant_to_insertion_deg > 0.05 && `，再傾斜 ${fmt(placement.implant_to_insertion_deg, 1)}°`}
    {' · '}離咬合方向 {fmt(placement.axis_tilt_deg, 1)}°
  </Tag>;

  const sizesChanged = !library && [...GENERIC_FIELDS.map(([key]) => key), 'cavity'].some(key => params[key] !== PEEK_DEFAULTS[key]);
  const positionChanged = Object.keys(POSITION_NAME).filter(key => params[key] !== PEEK_DEFAULTS[key]).map(key => POSITION_NAME[key]);
  const live = implant.live?.record;
  const shownNotes = notes.filter(Boolean);

  return <section className='panel-section'>
    <HelpTitle
      step={step}
      title={title}
      extra={<Checkbox checked={enabled} onChange={e => setEnabled(e.target.checked)} disabled={disabled}>自動建置</Checkbox>}
    >
      {help}
    </HelpTitle>
    <p className='panel-note'>沒有 scan body，<b>植體位置是估計的</b>：只供看效果，不能拿去製作。</p>

    {!hasJob && !running && <p className='panel-note'>{emptyNote}</p>}
    {error && <Alert className='section-alert' type='error' showIcon message={error} />}
    {/* What the shown part was built with, not what the form says now. */}
    {built && <div className='peek-result'>
      <div>
        {busy && <Tag>重建中…</Tag>}
        {walls.map((tag, i) => <Fragment key={i}>{tag}</Fragment>)}
        {record.loft_fallback && <Tag color='orange'>AIrDesign 原版放樣（新版建不出來，改用原版：{record.loft_fallback}）</Tag>}
        {tilted && axisTag}
        {openWrong && <Tag color='red'>{record.open_loops - expectedOpen} 個非預期的開口</Tag>}
      </div>
      {shownNotes.map(note => <div key={note} className='peek-meta'>{note}</div>)}
      <div className='button-row'>
        {downloads.filter(([, geometry]) => geometry).map(([label, geometry, name]) => <Button
          key={label}
          size='small'
          onClick={() => saveStl(geometry, name)}
        >{label}</Button>)}
      </div>
    </div>}
    {warnings.length > 0 && <ul className='warning-list'>
      {warnings.map(warning => <li key={warning}>{warning}</li>)}
    </ul>}

    <HelpTitle title='穿齦段'>
      {radialNote}
      <br />Bone avoidance：0＝穿齦段以自己的斜度直接接到介面邊緣，不轉彎去順接介面（介面上方不會凹一圈，接合處有轉角）；大於 0＝介面上方先直上這麼高，穿齦段再順著它接下來。
    </HelpTitle>
    {autoInset && <Checkbox checked={Boolean(params.auto_inset)} onChange={e => set('auto_inset', e.target.checked)} disabled={disabled}>自動內縮</Checkbox>}
    {slider('radial_mm', '整體外擴（+）／內縮（−）', { '-1': '−1', 0: '0', 3: '+3' }, autoInset && Boolean(params.auto_inset))}
    {slider('bone_avoid_mm', 'Bone avoidance（介面上方直上）', { 0: '0', 2: '2' })}

    <ImplantViewBlock implant={implant} partName={partName} baseName={BASE_NAME[live?.axis_source] ?? '植體軸向'} />

    <PanelGroup
      id={`${id}-base`}
      title={baseTitle}
      summary={library ? `${library.type} · ${library.subtype}` : '通用（佔位尺寸）'}
      changed={sizesChanged ? ['尺寸'] : []}
    >
      <Radio.Group
        value={library ? 'library' : 'generic'}
        onChange={e => setLibrary(e.target.value === 'library' ? 'default' : null)}
        disabled={disabled}
        options={[
          { label: '模型庫', value: 'library', disabled: !libraryIndex },
          { label: '通用（佔位尺寸）', value: 'generic' },
        ]}
      />
      {!libraryIndex && <p className='panel-note'>這個實例沒有模型庫（public/implant-library），只能用通用尺寸。</p>}
      {library && libraryIndex && <Cascader
        className='peek-library'
        size='small'
        options={libraryOptions(libraryIndex)}
        value={[library.system, library.type, library.subtype]}
        onChange={value => value?.length === 3 && setLibrary({ system: value[0], type: value[1], subtype: value[2] })}
        allowClear={false}
        disabled={disabled}
      />}
      {library && libraryIndex && baseNote && <p className='panel-note'>{baseNote}</p>}
      {!library && <>
        <Checkbox
          className='peek-cavity'
          checked={params.cavity}
          onChange={e => set('cavity', e.target.checked)}
          disabled={disabled}
        >{cavityLabel}</Checkbox>
        <div className='field-row'>
          {GENERIC_FIELDS.map(([key, label]) => <label key={key}>
            {label}（mm）
            <InputNumber
              size='small'
              min={PEEK_RANGES[key][0]}
              max={PEEK_RANGES[key][1]}
              step={0.1}
              value={params[key]}
              onChange={value => set(key, value ?? PEEK_DEFAULTS[key])}
              disabled={disabled}
            />
          </label>)}
        </div>
      </>}
    </PanelGroup>

    <PanelGroup
      id={`${id}-position`}
      title='植體位置與軸向'
      summary={live ? `深 ${fmt(live.depth_mm)} mm · 離咬合方向 ${fmt(live.axis_tilt_deg, 1)}°` : positionChanged.length ? null : '自動'}
      changed={positionChanged}
    >
      <ImplantAdjustBlock
        implant={implant}
        params={params}
        setParams={setParams}
        disabled={disabled}
        baseName={BASE_NAME[live?.axis_source] ?? '植體軸向'}
        walls={walls}
        busy={busy}
        placement={state?.placement ?? null}
        jobAxis={jobAxis}
        axisNote={axisNote}
      />
    </PanelGroup>

    {built && <PanelGroup id={`${id}-build`} title='建置資料' summary={`${seconds(built.prepareMs + record.build_ms)} · ${built.baseLabel}`}>
      <div className='peek-result'>
        <Tag>{record.loft === 'smooth' ? '新版放樣' : 'AIrDesign 原版放樣'}</Tag>
        {axisTag}
        <Tag>植體深度 {fmt(placement.depth_mm)} mm · {SOURCE_LABEL[placement.depth_source] ?? placement.depth_source}</Tag>
        <Tag>從 margin 中心 近遠心 {fmt(placement.offset_md_mm)} · 頰舌 {fmt(placement.offset_bl_mm)} mm</Tag>
        <Tag>{built.baseLabel}</Tag>
        {built.generic && !built.cavity && <Tag color='blue'>未挖鈦基座孔</Tag>}
        {!openWrong && <Tag>{expectedOpen ? '只剩螺絲通道開口（尚未做）' : '封閉實體'}</Tag>}
      </div>
      <div className='peek-meta'>
        建置 {seconds(built.prepareMs + record.build_ms)}
        {built.prepareMs > 0 && `（對齊${prepareName} ${seconds(built.prepareMs)}）`}
        {' · '}隧道：{placement.tunnel
          ? `深 ${fmt(placement.tunnel.depth_mm)} mm，離 margin 中心 ${fmt(placement.tunnel_from_margin_centre_mm)} mm`
          : '未偵測到'}
      </div>
      {meta.filter(Boolean).map(line => <div key={line} className='peek-meta'>{line}</div>)}
    </PanelGroup>}

    <div className='button-row'>
      <Button size='small' onClick={onRebuild} loading={busy} disabled={!hasJob || disabled}>重新建置</Button>
      <Button size='small' onClick={() => setParams({ ...defaults })} disabled={disabled}>恢復預設</Button>
    </div>
  </section>;
};

export default LowerPartSection;
