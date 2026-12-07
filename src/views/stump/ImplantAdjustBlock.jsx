/* eslint-disable react/prop-types -- props are documented at the component; no prop-types dependency here */
import { Button, Checkbox, InputNumber, Radio, Tag } from 'antd';
import { Fragment, useState } from 'react';

import { PEEK_DEFAULTS, PEEK_RANGES } from '../peek/peekParams';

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

const fmt = (value, digits = 2) => (value == null ? '—' : Number(value).toFixed(digits));

/**
 * Step 6's 「植體位置與軸向」 controls, the same for the custom abutment (「支台齒」) and the PEEK
 * crown's lower part (PEEK abut): show the implant (draggable) and the part see-through, nudge
 * each value, set the axis from the view, look along it, cut a section through it, and the
 * thickness the last build left.
 *
 * Props: implant (useImplantAdjust's), params / setParams (peekParams.js's keys), disabled,
 * partName (what is rebuilt and made see-through: 支台齒, PEEK 牙冠), baseName (the axis the tilts
 * lean from: 插入方向, or PEEK's chosen axis), walls (Tags of the last build's thickness), busy,
 * children (the note under the controls).
 */
const ImplantAdjustBlock = ({ implant, params, setParams, disabled, partName, baseName, walls = [], busy, children }) => {
  const [moveStep, setMoveStep] = useState(0.25);
  const [angleStep, setAngleStep] = useState(1);
  const set = (key, value) => setParams(prev => ({ ...prev, [key]: value }));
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

  const shownWalls = walls.filter(Boolean);

  return <>
    <div className='implant-toggles'>
      <Checkbox checked={implant.showImplant} onChange={e => implant.setShowImplant(e.target.checked)}>
        畫出植體（可拖曳）
      </Checkbox>
      <Checkbox checked={implant.translucent} onChange={e => implant.setTranslucent(e.target.checked)}>
        {partName}半透明
      </Checkbox>
    </div>
    {implant.showImplant && <p className='panel-note'>
      3D 畫面上用左鍵拖：<b className='implant-move'>橘色</b>的球或圈＝平移植體（垂直{baseName}；按住 Shift＝只改深度，要從側面看）；
      <b className='implant-tilt'>紅色</b>軸頂端的球或圈＝改軸向（繞植體平台轉）。拖的時候只有植體跟著動，放開後才重建{partName}。植體本體是示意（Ø4.1 × 10 mm）。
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
      >植體軸＝{baseName}</Button>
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
      {' · '}植體軸離{baseName} {fmt(live.implant_to_insertion_deg, 1)}°、離咬合方向 {fmt(live.axis_tilt_deg, 1)}°
    </div>}
    {/* The thickness the last build left, next to the controls that change it (also in the result below). */}
    {shownWalls.length > 0 && <div className='implant-walls'>
      {(busy || implant.dragging) && <Tag>{implant.dragging ? '放開後重算' : '重算中…'}</Tag>}
      {shownWalls.map((tag, i) => <Fragment key={i}>{tag}</Fragment>)}
    </div>}
    {children && <p className='panel-note'>{children}</p>}
  </>;
};

export default ImplantAdjustBlock;
