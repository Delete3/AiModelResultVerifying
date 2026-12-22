/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { Button, Checkbox, Input, Tag, Tooltip } from 'antd';

import { readFrame } from './orthoText';

// The teeth as the patient faces you: upper 18-11 | 21-28, lower 48-41 | 31-38.
const CHART = [[[18, 17, 16, 15, 14, 13, 12, 11], [21, 22, 23, 24, 25, 26, 27, 28]],
  [[48, 47, 46, 45, 44, 43, 42, 41], [31, 32, 33, 34, 35, 36, 37, 38]]];
const FIXED_HELP = '這些牙不旋轉、不平移，其他牙照常排（植體、牙橋、不治療的牙）。有整顆牙時，鄰牙會往固定的牙靠到剛好接觸。';
const FRAME_HELP = '不指定時，服務從牙冠自己算。指定時：兩個方向都是送出的口掃的座標（兩顎時是下顎口掃的），up 從下顎牙指向上顎牙，'
  + 'forward 指向門牙，兩者至少差 45°。只送一顎的封閉牙冠時一定要指定。結果的「座標系」那一行可以把這次用的填回來。';

/**
 * tooth_ssm's options for 排牙: teeth that stay where they are, and the caller's own frame.
 *   fixedTeeth [FDI], known: Set of the teeth the input has (null: not known yet)
 *   frameText { on, up, forward }: as typed
 */
const AlignOptions = ({ choice, set, known, frameText, onFrameText, disabled }) => {
  const { fixedTeeth } = choice;
  const toggle = fdi => set({ fixedTeeth: fixedTeeth.includes(fdi) ? fixedTeeth.filter(t => t !== fdi) : [...fixedTeeth, fdi].sort((a, b) => a - b) });
  const { problem } = readFrame(frameText);
  return <>
    <div className='health-line'>
      <Tooltip title={FIXED_HELP}><span className='ortho-help'>固定牙齒</span></Tooltip>：{fixedTeeth.length ? fixedTeeth.join('、') : '不固定'}
      {fixedTeeth.length > 0 && <Button size='small' type='link' disabled={disabled} onClick={() => set({ fixedTeeth: [] })}>清除</Button>}
    </div>
    <div className='ortho-chart'>
      {CHART.map((row, r) => <div key={r} className='ortho-chart-row'>
        {row.map((half, h) => <div key={h}>{half.map(fdi => {
          const absent = known && !known.has(fdi);
          return <Tag.CheckableTag key={fdi} className={absent ? 'absent' : ''} title={absent ? '這份口掃沒有這顆牙，會略過' : undefined}
            checked={fixedTeeth.includes(fdi)} onChange={() => !disabled && toggle(fdi)}>{fdi}</Tag.CheckableTag>;
        })}</div>)}
      </div>)}
    </div>
    <Checkbox checked={frameText.on} disabled={disabled} onChange={e => onFrameText({ ...frameText, on: e.target.checked })}>
      <Tooltip title={FRAME_HELP}><span className='ortho-help'>指定座標系</span></Tooltip>{frameText.on ? '' : '（不指定，由服務算）'}
    </Checkbox>
    {frameText.on && <div className='field-row'>
      {[['up', '往上顎（occlusal_up）', '例如 0, 0, 1'], ['forward', '往門牙（occlusal_forward）', '例如 0, 1, 0']].map(([key, label, hint]) => <label key={key}>
        {label}
        <Input size='small' value={frameText[key]} placeholder={hint} disabled={disabled} onChange={e => onFrameText({ ...frameText, [key]: e.target.value })} />
      </label>)}
    </div>}
    {problem && <div className='health-line bad'>{problem}</div>}
    <div><Checkbox checked={choice.arranged} disabled={disabled} onChange={e => set({ arranged: e.target.checked })}>
      <Tooltip title='結果包另外附排好的網格（arranged/）。它們就是矩陣套在牙上，畫面和 STL 下載不需要'><span className='ortho-help'>結果包附排好的網格</span></Tooltip>
    </Checkbox></div>
  </>;
};

export default AlignOptions;
