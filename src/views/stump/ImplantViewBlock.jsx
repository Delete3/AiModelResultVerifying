/* eslint-disable react/prop-types -- props are documented at the component; no prop-types dependency here */
import { Button, Checkbox, Radio } from 'antd';

import { OptionLine } from '../design/PanelGroup';

const SECTION_OPTIONS = [
  { label: '關', value: 'off' },
  { label: '近遠心面', value: 'md' },
  { label: '頰舌面', value: 'bl' },
];

/**
 * What step 6 draws, apart from what it builds: the implant (draggable), the part see-through, a
 * section through the implant's axis, and the camera along that axis.
 *
 * Props: implant (useImplantAdjust's), partName (what is made see-through: 支台齒, PEEK 牙冠),
 * baseName (the axis the tilts lean from: 插入方向, or the chosen axis).
 */
const ImplantViewBlock = ({ implant, partName, baseName }) => {
  const { live } = implant;
  return <>
    <OptionLine label='顯示'>
      <Checkbox checked={implant.showImplant} onChange={e => implant.setShowImplant(e.target.checked)}>植體（可拖曳）</Checkbox>
      <Checkbox checked={implant.translucent} onChange={e => implant.setTranslucent(e.target.checked)}>{partName}半透明</Checkbox>
      <Button size='small' onClick={implant.lookAlongImplant} disabled={!live}>從植體軸看</Button>
    </OptionLine>
    {implant.showImplant && <p className='panel-note'>
      3D 畫面上用左鍵拖：<b className='implant-move'>橘色</b>的球或圈＝平移植體（垂直{baseName}；按住 Shift＝只改深度，要從側面看）；
      <b className='implant-tilt'>紅色</b>軸頂端的球或圈＝改軸向（繞植體平台轉）。拖的時候只有植體跟著動，放開後才重建{partName}。植體本體是示意（Ø4.1 × 10 mm）。
    </p>}
    <OptionLine label='剖面'>
      <Radio.Group
        size='small'
        optionType='button'
        value={implant.section}
        onChange={e => implant.setSection(e.target.value)}
        options={SECTION_OPTIONS}
      />
      {implant.section !== 'off' && <>
        <Checkbox checked={implant.flip} onChange={e => implant.setFlip(e.target.checked)}>看另一半</Checkbox>
        <Button size='small' onClick={implant.lookAtSection} disabled={!live}>正對剖面</Button>
      </>}
    </OptionLine>
    {implant.section !== 'off' && <p className='panel-note'>
      剖面通過植體軸，連口掃一起切（不然鄰牙和牙齦會擋住切面），margin 線不切；切面沒有封口，看到的是另一面的內壁。
    </p>}
  </>;
};

export default ImplantViewBlock;
