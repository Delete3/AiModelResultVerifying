/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { Checkbox, Radio, Slider } from 'antd';

import OrthoScene, { GENERATED_HEX, SCANNED_HEX, useOrthoScene } from '../../utils/function/ortho/OrthoScene';

const Opacity = ({ label, value, onChange }) => <div className='preview-opacity'>
  <span>{label}</span>
  <Slider min={0} max={100} value={Math.round(value * 100)} onChange={v => onChange(v / 100)} />
  <span className='preview-percent'>{Math.round(value * 100)}%</span>
</div>;

/** What the 3D view draws: the stage, the jaws, the gum, the numbers, opacities and colours. */
const DisplaySection = () => {
  const { has, show, stage, archOpacity, ghostOpacity, teethColor, ownColors } = useOrthoScene();
  if (!has.raw && !has.teeth) return null;
  const check = (key, label) => <Checkbox checked={show[key]} onChange={e => OrthoScene.setShow(key, e.target.checked)}>{label}</Checkbox>;
  const teeth = ['teeth', 'aligned', 'compare'].includes(stage);
  return <section className='panel-section'>
    <div className='section-title'>顯示</div>
    <Radio.Group size='small' className='ortho-stages' value={stage} onChange={e => OrthoScene.setStage(e.target.value)}>
      <Radio.Button value='raw' disabled={!has.raw}>口掃</Radio.Button>
      <Radio.Button value='seg' disabled={!has.seg}>分牙</Radio.Button>
      <Radio.Button value='teeth' disabled={!has.teeth}>{has.aligned ? '排牙前' : has.seg ? '整顆牙' : '牙冠'}</Radio.Button>
      <Radio.Button value='aligned' disabled={!has.aligned}>排牙後</Radio.Button>
      <Radio.Button value='compare' disabled={!has.aligned}>前後對照</Radio.Button>
    </Radio.Group>
    <div className='toothseg-switches'>
      {check('upper', '上顎')}
      {check('lower', '下顎')}
      {stage === 'teeth' && has.seg && check('arch', '疊上口掃')}
      {(stage === 'seg' || (stage === 'teeth' && show.arch)) && check('gum', '牙齦')}
      {(stage === 'seg' || stage === 'teeth') && has.seg && check('labels', '編號')}
    </div>
    {(stage === 'raw' || stage === 'seg' || (stage === 'teeth' && show.arch)) && <Opacity label='口掃透明度' value={archOpacity} onChange={v => OrthoScene.set('archOpacity', v)} />}
    {stage === 'compare' && <Opacity label='排牙前（灰）透明度' value={ghostOpacity} onChange={v => OrthoScene.set('ghostOpacity', v)} />}
    {teeth && ownColors && <>
      <div className='toothseg-switches'>
        <span>牙齒顏色</span>
        <Radio.Group size='small' value={teethColor} onChange={e => OrthoScene.set('teethColor', e.target.value)}>
          <Radio.Button value='fdi'>依牙位</Radio.Button>
          <Radio.Button value='source'>掃描／生成</Radio.Button>
        </Radio.Group>
      </div>
      {teethColor === 'source' && <div className='panel-note'>
        <span className='fdi-swatch' style={{ background: SCANNED_HEX }} />口掃看到的部分
        <span className='fdi-swatch' style={{ background: GENERATED_HEX, marginLeft: 10 }} />AI 生成的部分（牙根）
      </div>}
    </>}
  </section>;
};

export default DisplaySection;
