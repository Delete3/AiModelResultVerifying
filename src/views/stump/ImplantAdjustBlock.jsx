/* eslint-disable react/prop-types -- props are documented at the component; no prop-types dependency here */
import { Button, Checkbox, InputNumber, Radio, Tag } from 'antd';
import { Fragment, useState } from 'react';

import { HelpTitle, OptionLine } from '../design/PanelGroup';
import { PEEK_DEFAULTS, PEEK_RANGES } from '../peek/peekParams';
import ImplantAxisChoice from './ImplantAxisChoice';

// One press of a nudge button.
const MOVE_STEPS = [0.1, 0.25, 0.5, 1];
const ANGLE_STEPS = [1, 2, 5];
// The implant's values, each with the way its + and − buttons move it (近心、頰側、深 are +).
const PAD_ROWS = [
  { key: 'offset_md_mm', label: '近遠心 mm', minus: '遠心', plus: '近心', auto: true },
  { key: 'offset_bl_mm', label: '頰舌 mm', minus: '舌側', plus: '頰側', auto: true },
  { key: 'depth_mm', label: '平台深度 mm', minus: '淺', plus: '深', auto: true },
  { key: 'tilt_md_deg', label: '近遠心傾斜 °', minus: '遠心', plus: '近心' },
  { key: 'tilt_bl_deg', label: '頰舌傾斜 °', minus: '舌側', plus: '頰側' },
];
const PLACEMENT_KEYS = PAD_ROWS.map(row => row.key);

const fmt = (value, digits = 2) => (value == null ? '—' : Number(value).toFixed(digits));

/**
 * Step 6's 「植體位置與軸向」, the same for the custom abutment (「支台齒」) and the PEEK crown's lower
 * part (PEEK abut): the axis the implant stands on, each value nudged from there, and the
 * thickness the last build left. What is drawn (the implant, the section) is ImplantViewBlock's.
 *
 * Props: implant (useImplantAdjust's), params / setParams (peekParams.js's keys), disabled,
 * baseName (the axis the tilts lean from: 插入方向, or the chosen axis), walls (Tags of the last
 * build's thickness), busy, placement (the last build's placeImplant record, or null), jobAxis (the
 * job's insertion axis, or null), axisNote (what 「自動」 is for this product).
 */
const ImplantAdjustBlock = ({ implant, params, setParams, disabled, baseName, walls = [], busy, placement, jobAxis, axisNote }) => {
  const [moveStep, setMoveStep] = useState(0.25);
  const [angleStep, setAngleStep] = useState(1);
  const set = (key, value) => setParams(prev => ({ ...prev, [key]: value }));
  const live = implant?.live?.record ?? null;
  const stepOf = row => (row.auto ? moveStep : angleStep);

  // From the value in use (an auto one too: a nudge makes it manual), by one step, within range.
  const nudge = (row, sign) => {
    const current = params[row.key] ?? live?.[row.key];
    if (current == null) return;
    const [low, high] = PEEK_RANGES[row.key];
    set(row.key, Number(Math.min(high, Math.max(low, current + sign * stepOf(row))).toFixed(2)));
  };
  const resetPlacement = () => setParams(prev => ({
    ...prev, ...Object.fromEntries(PLACEMENT_KEYS.map(key => [key, PEEK_DEFAULTS[key]])),
  }));

  const padRow = row => {
    const isAuto = row.auto && params[row.key] == null;
    const used = live?.[row.key];
    return <Fragment key={row.key}>
      <span className='implant-pad-label'>{row.label}</span>
      <Button size='small' onClick={() => nudge(row, -1)} disabled={disabled || !live}>{row.minus} −</Button>
      <InputNumber
        size='small'
        controls={false}
        min={PEEK_RANGES[row.key][0]}
        max={PEEK_RANGES[row.key][1]}
        step={stepOf(row)}
        value={params[row.key]}
        placeholder={isAuto ? fmt(used) : undefined}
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

  const shownWalls = walls.filter(Boolean);

  return <>
    <ImplantAxisChoice
      params={params}
      setParams={setParams}
      placement={placement}
      jobAxis={jobAxis}
      onCaptureView={implant.axisFromView}
      disabled={disabled}
    />
    <HelpTitle title='微調'>
      {axisNote}指定的方向是上傳口掃的座標，會自動正規化；「設為目前視角」＝從畫面外看進去的方向（傾斜歸零，不限角度）。
      深度是植體平台沿植體軸向在 margin 中心下方多少，自動＝從口掃的軟組織隧道估計。偏移以 margin 中心為起點，近心、頰側為正；
      傾斜是從植體軸向再傾斜（±30°，角度支台齒），要更斜就用「設為目前視角」。都只在瀏覽器重建，不重送 job。
    </HelpTitle>
    <OptionLine label='每按一次'>
      <Radio.Group
        size='small'
        optionType='button'
        value={moveStep}
        onChange={e => setMoveStep(e.target.value)}
        options={MOVE_STEPS.map(value => ({ label: value, value }))}
      /> mm
      <Radio.Group
        size='small'
        optionType='button'
        value={angleStep}
        onChange={e => setAngleStep(e.target.value)}
        options={ANGLE_STEPS.map(value => ({ label: `${value}°`, value }))}
      />
    </OptionLine>
    <div className='implant-pad'>
      {PAD_ROWS.map(padRow)}
    </div>
    <div className='button-row'>
      <Button
        size='small'
        onClick={() => setParams(prev => ({ ...prev, tilt_md_deg: 0, tilt_bl_deg: 0 }))}
        disabled={disabled || (!params.tilt_md_deg && !params.tilt_bl_deg)}
      >植體軸＝{baseName}</Button>
      <Button size='small' onClick={resetPlacement} disabled={disabled}>位置恢復自動</Button>
    </div>
    {implant.note && <p className='panel-note implant-note'>{implant.note}</p>}
    {live && <div className='peek-meta'>
      {implant.dragging ? '拖曳中（放開後重建）· ' : ''}
      平台在 margin 中心下 {fmt(live.depth_mm)} mm · 近遠心 {fmt(live.offset_md_mm)} · 頰舌 {fmt(live.offset_bl_mm)} mm
      {' · '}植體軸離{baseName} {fmt(live.implant_to_insertion_deg, 1)}°、離咬合方向 {fmt(live.axis_tilt_deg, 1)}°
    </div>}
    {/* The thickness the last build left, next to the controls that change it (also at the top of the step). */}
    {shownWalls.length > 0 && <div className='implant-walls'>
      {(busy || implant.dragging) && <Tag>{implant.dragging ? '放開後重算' : '重算中…'}</Tag>}
      {shownWalls.map((tag, i) => <Fragment key={i}>{tag}</Fragment>)}
    </div>}
  </>;
};

export default ImplantAdjustBlock;
