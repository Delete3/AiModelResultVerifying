import { Button } from 'antd';

import OrthoScene, { useOrthoScene } from '../../utils/function/ortho/OrthoScene';

const STAGE_NAME = { raw: '口掃', seg: '分牙', teeth: '整顆牙', aligned: '排牙後', compare: '排牙前（灰）／排牙後' };

/** What floats over the 3D view on the AI分牙・排牙 tab, in place of the case toolbar. */
const OrthoOverlay = () => {
  const { has, stage } = useOrthoScene();
  if (!has.raw && !has.teeth) return <div className='scene-empty'>在左側選擇口掃（上下顎，或只有一顎）</div>;
  return <div className='scene-toolbar'>
    <span className='preview-toolbar-count'>{stage !== 'teeth' || !(has.aligned || !has.seg) ? STAGE_NAME[stage] : has.aligned ? '排牙前' : '牙冠'}</span>
    <Button size='small' onClick={() => OrthoScene.fitView()}>全部置中</Button>
  </div>;
};

export default OrthoOverlay;
