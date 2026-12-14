import './App.scss';

import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { ConfigProvider, Spin, Tabs } from 'antd';

import Editor from '../utils/Editor';
import CaseScene, { jawOfFdi } from '../utils/function/CaseScene';
import CheckGroundTrue from '../utils/function/CheckGroundTrue';
import MarginEditor from '../utils/function/margin-editor/MarginEditor';
import PreviewScene from '../utils/function/PreviewScene';
import ScanBodyScene from '../utils/function/ScanBodyScene';
import ToothAlignScene from '../utils/function/ToothAlignScene';
import ToothSegScene from '../utils/function/ToothSegScene';
import { useCaseScene } from '../utils/tool/useStores';
import DesignPanel from './design/DesignPanel';
import DirectFlowToothPanel from './advanced/DirectFlowToothPanel';
import LegacyTools from './legacy/LegacyTools';
import PreviewOverlay from './preview/PreviewOverlay';
import PreviewPanel from './preview/PreviewPanel';
import ScanBodyPanel, { ScanBodyLegend } from './scanbody/ScanBodyPanel';
import SceneOverlay from './SceneOverlay';
import TeethIdMarkers from './teethid/teethIdMarkers';
import TeethIdPanel from './teethid/TeethIdPanel';
import ToothAlignOverlay from './toothalign/ToothAlignOverlay';
import ToothAlignPanel from './toothalign/ToothAlignPanel';
import ToothSegOverlay from './toothseg/ToothSegOverlay';
import ToothSegPanel from './toothseg/ToothSegPanel';

function App({ appSwitcher }) {
  const containerRef = useRef();
  const [isLoading, setIsLoading] = useState(false);
  const [fdi, setFdi] = useState(null);
  const [allToothFdi, setAllToothFdi] = useState('');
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
    ToothSegScene.init();
    ToothAlignScene.init();
  }, []);

  // The model preview, 掃描桿定位, AI分牙 and AI排牙 tabs each have the view to themselves, on their own layer;
  // every other tab shows the case. Leave before entering: each one saves the camera view it
  // hands back, so the tab being left has to go first.
  useEffect(() => {
    if (tab !== 'preview') PreviewScene.setActive(false);
    if (tab !== 'scanbody') ScanBodyScene.setActive(false);
    if (tab !== 'toothseg') ToothSegScene.setActive(false);
    if (tab !== 'toothalign') ToothAlignScene.setActive(false);
    if (tab === 'preview') PreviewScene.setActive(true);
    if (tab === 'scanbody') ScanBodyScene.setActive(true);
    if (tab === 'toothseg') ToothSegScene.setActive(true);
    if (tab === 'toothalign') ToothAlignScene.setActive(true);
    MarginEditor.setSuspended(['preview', 'scanbody', 'toothseg', 'toothalign'].includes(tab));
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
              activeKey={tab}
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
                  // The orthodontic team's ToothRoot on the Chiayi box: AI tooth
                  // segmentation and root generation. Its own layer and its own pair of
                  // scans (or the design tab's, one click away).
                  key: 'toothseg',
                  label: 'AI分牙',
                  children: <ToothSegPanel />,
                },
                {
                  // The orthodontic team's tooth_ssm (htyau/ssm_project) on this box (and the
                  // Chiayi box once it is deployed there): segmentation, whole teeth with
                  // roots, and the alignment model's arrangement. Its own layer and scans.
                  key: 'toothalign',
                  label: 'AI排牙',
                  children: <ToothAlignPanel />,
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
              : tab === 'toothseg' ? <ToothSegOverlay />
                : tab === 'toothalign' ? <ToothAlignOverlay /> : <SceneOverlay />}
          </main>
        </div>
      </Spin>
    </ConfigProvider>
  );
}

export default App;
