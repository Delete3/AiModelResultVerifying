/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { useEffect, useRef } from 'react';
import { Button } from 'antd';

import ToothAlignPanel from '../toothalign/ToothAlignPanel';
import OrthoPanel from './OrthoPanel';

/**
 * The AI分牙・排牙 tab: the flow (OrthoPanel), or, one link away, the panel of tooth_ssm's API v1, which
 * callers still use (`v1`, held by App because the two draw in views of their own). The flow stays
 * mounted behind it, so coming back finds it as it was left.
 */
const OrthoTab = ({ v1, onV1 }) => {
  const top = useRef(null);
  // the two are different pages in one scrolling panel: each opens at its top
  useEffect(() => {
    top.current?.scrollIntoView();
  }, [v1]);
  return <>
    <div ref={top} />
    <div hidden={v1}><OrthoPanel onOpenV1={() => onV1(true)} /></div>
    {v1 && <>
      <div className='ortho-v1-bar'>
        <Button size='small' onClick={() => onV1(false)}>← 回到 AI分牙・排牙</Button>
        <span>tooth_ssm API v1（舊版）</span>
      </div>
      <ToothAlignPanel />
    </>}
  </>;
};

export default OrthoTab;
