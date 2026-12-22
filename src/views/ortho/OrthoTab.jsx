/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { useEffect, useRef, useState } from 'react';
import { Button } from 'antd';

import ToothAlignPanel from '../toothalign/ToothAlignPanel';
import OrthoPanel from './OrthoPanel';

/**
 * The AI分牙・排牙 tab: the flow (OrthoPanel), or, one link away, the panel of tooth_ssm's API v1, which
 * callers still use. The two draw in views of their own, so App is told which one is in front (`tab`:
 * 'ortho' or 'toothalign'). The flow stays mounted behind API v1's panel, and that panel while another
 * tab is open, so coming back finds each as it was left.
 */
const OrthoTab = ({ tab, setTab }) => {
  const [v1, setV1] = useState(tab === 'toothalign');
  const top = useRef(null);
  const show = open => {
    setV1(open);
    setTab(open ? 'toothalign' : 'ortho');
  };
  // back from another tab, with API v1's panel left open
  useEffect(() => {
    if (v1 && tab === 'ortho') setTab('toothalign');
  }, [v1, tab, setTab]);
  // the two are different pages in one scrolling panel: each opens at its top
  useEffect(() => {
    top.current?.scrollIntoView();
  }, [v1]);
  return <>
    <div ref={top} />
    <div hidden={v1}><OrthoPanel onOpenV1={() => show(true)} /></div>
    {v1 && <>
      <div className='ortho-v1-bar'>
        <Button size='small' onClick={() => show(false)}>← 回到 AI分牙・排牙</Button>
        <span>tooth_ssm API v1（舊版）</span>
      </div>
      <ToothAlignPanel />
    </>}
  </>;
};

export default OrthoTab;
