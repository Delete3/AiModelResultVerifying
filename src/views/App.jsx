import './App.scss';

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { ConfigProvider, Spin, Tabs } from 'antd';

import Editor from '../utils/Editor';
import CaseScene, { jawOfFdi } from '../utils/function/CaseScene';
import CheckGroundTrue from '../utils/function/CheckGroundTrue';
import MarginEditor from '../utils/function/margin-editor/MarginEditor';
import OrthoScene from '../utils/function/ortho/OrthoScene';
import PreviewScene from '../utils/function/PreviewScene';
import ScanBodyScene from '../utils/function/ScanBodyScene';
import ToothAlignScene from '../utils/function/ToothAlignScene';
import { useCaseScene } from '../utils/tool/useStores';
import DesignPanel from './design/DesignPanel';
import DirectFlowToothPanel from './advanced/DirectFlowToothPanel';
import LegacyTools from './legacy/LegacyTools';
import OrthoOverlay from './ortho/OrthoOverlay';
import OrthoTab from './ortho/OrthoTab';
import PreviewOverlay from './preview/PreviewOverlay';
import PreviewPanel from './preview/PreviewPanel';
import ScanBodyPanel, { ScanBodyLegend } from './scanbody/ScanBodyPanel';
import SceneOverlay from './SceneOverlay';
import TeethIdMarkers from './teethid/teethIdMarkers';
import TeethIdPanel from './teethid/TeethIdPanel';
import ToothAlignOverlay from './toothalign/ToothAlignOverlay';

function App({ appSwitcher }) {
  const containerRef = useRef();
  const [isLoading, setIsLoading] = useState(false);
  const [fdi, setFdi] = useState(null);
  const [allToothFdi, setAllToothFdi] = useState('');
  // A tab's key, or 'toothalign': AI分牙・排牙 showing API v1's panel, which has a view of its own.
  // (A hook more or less here remounts App on a hot reload, and every open page loses its 3D view.)
  const [tab, setTab] = useState('design');
  const scene = useCaseScene();
  const prepJaw = jawOfFdi(fdi);

  useEffect(() => {
    // Guarded rather than run-once-by-trick: StrictMode mounts effects twice in development,
    // and the editor owns a WebGL context that must only ever be created once.
    if (!containerRef.current || Editor.container) return;
    Editor.setEditor(containerRef.current);
    // Neutral, so the tinted scans and the orange crown read against it.
    Editor.scene.background = new THREE.Color(0xeef1f5);
    Editor.scene.add(new THREE.AxesHelper(10));
    CheckGroundTrue.init();
    // After the lights and the axes exist: each puts them on its own layer too.
    PreviewScene.init();
    ScanBodyScene.init();
    OrthoScene.init();
    ToothAlignScene.init();
  }, []);

  // The model preview, 掃描桿定位 and AI分牙・排牙 (its flow, and API v1's panel) each have the view to
  // themselves, on their own layer; every other tab shows the case. Leave before entering: each one
  // saves the camera view it hands back, so the one being left has to go first.
  useEffect(() => {
    if (tab !== 'preview') PreviewScene.setActive(false);
    if (tab !== 'scanbody') ScanBodyScene.setActive(false);
    if (tab !== 'ortho') OrthoScene.setActive(false);
    if (tab !== 'toothalign') ToothAlignScene.setActive(false);
    if (tab === 'preview') PreviewScene.setActive(true);
    if (tab === 'scanbody') ScanBodyScene.setActive(true);
    if (tab === 'ortho') OrthoScene.setActive(true);
    if (tab === 'toothalign') ToothAlignScene.setActive(true);
    MarginEditor.setSuspended(['preview', 'scanbody', 'ortho', 'toothalign'].includes(tab));
    // AI齒位 shows the case (layer 0) with its own labels on it, only while it is open.
    TeethIdMarkers.setActive(tab === 'teethid');
  }, [tab]);

  // The margin is drawn on the arch that holds the tooth. While the FDI field holds
  // something that is not an FDI yet -- "3" on the way to "36" -- keep whatever is attached,
  // or every keystroke would throw the ring away.
  useEffect(() => {
    if (!prepJaw) return;
    MarginEditor.attach(CaseScene.meshes[prepJaw] ?? null);
  }, [prepJaw, scene.revision]);

  return (
    <ConfigProvider theme={{ token: { colorPrimary: '#d9480f', borderRadius: 6 } }}>
      <Spin spinning={isLoading}>
        <div className='app-shell'>
          <aside className='side-panel'>
            <header className='side-header'>
              {/* The page title, and the menu of eztest's other pages (Root.jsx). */}
              {appSwitcher}
              <span>口掃 → margin → 牙冠／支台齒</span>
            </header>
            <Tabs
              className='side-tabs'
              size='small'
              activeKey={tab === 'toothalign' ? 'ortho' : tab}
              onChange={setTab}
              items={[
                {
                  // Crowns, PEEK abut (a crown's shell for a site with no abutment, and its PEEK
                  // lower part) and stumps (and the custom abutment made of one), through
                  // ezai-pipeline on the target chosen there. Three tabs until 2026-11-18
                  // (peek abut設計, 產生支台齒).
                  key: 'design',
                  label: '牙冠設計',
                  children: <DesignPanel
                    fdi={fdi}
                    setFdi={setFdi}
                    allToothFdi={allToothFdi}
                    setAllToothFdi={setAllToothFdi}
                    prepJaw={prepJaw}
                    scene={scene}
                    active={tab === 'design'}
                  />,
                },
                {
                  // Trial (2026-11-24): the teeth-id model reads the case's two scans and fills
                  // the tooth chart; the person fixes it and confirms, and the answer is kept on
                  // this box (teethid-api) to measure the model. The case's scans (uploaded here
                  // or in the design tab); its 困難案例 mode loads the model's hard cases into them.
                  key: 'teethid',
                  label: 'AI齒位',
                  children: <TeethIdPanel />,
                },
                {
                  key: 'preview',
                  label: '模型預覽',
                  children: <PreviewPanel />,
                },
                {
                  // 2026-12-14: ezai-scanbody through the dispatcher's test site (mode: scanbody):
                  // the scan bodies on a scanning jig, the rule and AI methods side by side. Its
                  // own layer and its own scan.
                  key: 'scanbody',
                  label: '掃描桿定位',
                  children: <ScanBodyPanel />,
                },
                {
                  key: 'direct',
                  label: '直接呼叫 FlowTooth',
                  children: <DirectFlowToothPanel fdi={fdi} prepJaw={prepJaw} />,
                },
                {
                  // Segmentation, roots and arrangement of an orthodontic case in one flow
                  // (2026-12-22), each step by the method chosen for it: tooth_ssm, ToothRoot,
                  // TSegNet. Two tabs until then (AI分牙, AI排牙). Its own layer and its own pair
                  // of scans (or the design tab's, one click away).
                  key: 'ortho',
                  label: 'AI分牙・排牙',
                  children: <OrthoTab tab={tab} setTab={setTab} />,
                },
                {
                  key: 'legacy',
                  label: '舊工具',
                  children: <LegacyTools setIsLoading={setIsLoading} />,
                },
              ]}
            />
          </aside>
          <main className='viewport'>
            <div ref={containerRef} className='editor' />
            {tab === 'preview' ? <PreviewOverlay />
              : tab === 'scanbody' ? <ScanBodyLegend />
                : tab === 'ortho' ? <OrthoOverlay />
                  : tab === 'toothalign' ? <ToothAlignOverlay /> : <SceneOverlay />}
          </main>
        </div>
      </Spin>
    </ConfigProvider>
  );
}

export default App;
