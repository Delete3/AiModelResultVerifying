/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { Button, Checkbox, InputNumber, Radio, Tag, Tooltip } from 'antd';

/**
 * The screw channel's controls (a target flagged `screwChannel`: ezai-pipeline feature/screw-channel,
 * the 「5090 · 螺絲通道測試」 endpoint, 2026-12-09). airdental cuts a channel along the implant's
 * axis into the stump to screw the abutment on; on an anterior it broke out of the lingual slope and
 * left a knife edge. The service now suggests the channel's axis (leaned up to 25°) and makes the
 * room for it, and with 「開孔」 returns the stump with the hole cut.
 */

/** The panel's state: mode 'none' sends nothing; null numbers are the service's own. */
const SCREW_CHANNEL_DEFAULT = {
  mode: 'none',
  reshape: true,
  radiusMm: null,
  wallMm: null,
  lipMm: null,
  maxAngleDeg: null,
  pivotMm: null,
  // { position: [x, y, z], axis: [x, y, z] } taken from step 6 (「用第 6 步的植體」), else null
  implant: null,
};

const MODES = [
  { value: 'none', label: '不要', tip: '和沒有螺絲通道時一樣（逐位元組相同）。' },
  { value: 'axis', label: '建議軸', tip: 'screw_channel=axis：服務建議通道的軸（先試直的，不行再斜，最多 25°），資料庫、cutback 支台齒不夠厚時加厚或壓矮；支台齒不開孔，通道畫在畫面上。' },
  { value: 'drilled', label: '開孔', tip: 'screw_channel=drilled：同「建議軸」，而且回傳的支台齒（PEEK abut 是牙冠外壁）已經開好孔：開口有兩圈（margin 和空腔底），所以第 6 步不放樣。' },
];

// [key, label, default, min, max, step]: the service's ranges (app/screw_channel.py RANGES).
const NUMBERS = [
  ['radiusMm', '通道半徑', 1.05, 0.5, 2.5, 0.05],
  ['wallMm', '最薄壁厚', 0.4, 0.1, 1.5, 0.05],
  ['lipMm', '允許刀口', 0.4, 0, 2, 0.05],
  ['maxAngleDeg', '最大斜角 °', 25, 0, 35, 2.5],
  ['pivotMm', '轉折點（平台上）', 2, 0, 10, 0.5],
];

const round3 = values => values.map(v => Number(Number(v).toFixed(3)));

/**
 * What runPipelineJob takes as `screwChannel`, or null for none. `reshapeOffered`: mode=stump with a
 * library or cutback stump (the service answers 422 to screw_channel_reshape anywhere else).
 */
const screwChannelOption = (state, { reshapeOffered }) => {
  if (!state || state.mode === 'none') return null;
  return {
    mode: state.mode,
    reshape: reshapeOffered && state.reshape === false ? false : null,
    radiusMm: state.radiusMm,
    wallMm: state.wallMm,
    lipMm: state.lipMm,
    maxAngleDeg: state.maxAngleDeg,
    pivotMm: state.pivotMm,
    implantPosition: state.implant?.position ?? null,
    implantAxis: state.implant?.axis ?? null,
  };
};

/**
 * Props: value / setValue (SCREW_CHANNEL_DEFAULT's shape; setValue takes an updater), product
 * ('stump' | 'peek'), reshapeOffered, busy, implantLive (step 6's implant now: { center, axis }
 * THREE.Vector3s in the scans' frame, or null without one).
 */
const ScrewChannelOptions = ({ value, setValue, product, reshapeOffered, busy, implantLive }) => {
  const set = patch => setValue(prev => ({ ...prev, ...patch }));
  const disabled = Boolean(busy);
  const on = value.mode !== 'none';
  const takeImplant = () => {
    if (!implantLive) return;
    set({ implant: { position: round3(implantLive.center.toArray()), axis: round3(implantLive.axis.toArray()) } });
  };

  return <>
    <div className='sub-title'>螺絲通道 <Tag color='volcano' bordered={false}>測試</Tag></div>
    <Radio.Group
      className='option-radios'
      value={value.mode}
      onChange={e => set({ mode: e.target.value })}
      disabled={disabled}
      options={MODES.map(mode => ({ value: mode.value, label: <Tooltip title={mode.tip}>{mode.label}</Tooltip> }))}
    />
    {on && <>
      {reshapeOffered
        ? <div className='option-checks'>
          <Tooltip title='通道不合格時，服務先試斜的；還不行就把支台齒加厚（不碰牙冠、不做倒凹），再不行就壓矮。不勾：外形照原樣，只量。'>
            <Checkbox checked={value.reshape !== false} onChange={e => set({ reshape: e.target.checked })} disabled={disabled}>
              讓出空間（加厚、壓矮）
            </Checkbox>
          </Tooltip>
        </div>
        : <p className='panel-note'>{product === 'peek' ? 'PEEK abut 的牙冠外壁不改形：只找軸、量壁厚。' : '這個支台齒不改形：只找軸、量壁厚。'}</p>}
      <div className='field-row three'>
        {NUMBERS.map(([key, label, fallback, min, max, step]) => <label key={key}>
          {label}
          <InputNumber
            min={min}
            max={max}
            step={step}
            value={value[key]}
            placeholder={String(fallback)}
            onChange={v => set({ [key]: v ?? null })}
            disabled={disabled}
          />
        </label>)}
      </div>
      <p className='panel-note'>空白＝服務的預設（暫定值，待 airdental 確認）。</p>
      <div className='button-row'>
        {value.implant
          ? <>
            <Tag color='purple'>
              植體：第 6 步記下的 · 平台 {value.implant.position.map(v => v.toFixed(1)).join(', ')}
            </Tag>
            <Button size='small' onClick={() => set({ implant: null })} disabled={disabled}>改回服務估</Button>
          </>
          : <>
            <Tag>植體：服務估（margin 中心沿軸往下 3 mm）</Tag>
            <Tooltip title={implantLive
              ? '記下第 6 步現在畫的植體（平台中心、軸），下次生成時當成 implant_position、implant_axis 送出。支台齒也會沿這個軸長（插入方向沒指定時）。'
              : '先生成一次，在第 6 步調好植體，再按這裡。'}>
              <Button size='small' onClick={takeImplant} disabled={disabled || !implantLive}>用第 6 步的植體</Button>
            </Tooltip>
          </>}
      </div>
    </>}
  </>;
};

export { SCREW_CHANNEL_DEFAULT, screwChannelOption };
export default ScrewChannelOptions;
