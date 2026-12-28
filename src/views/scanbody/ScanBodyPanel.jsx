/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import './ScanBodyPanel.scss';

import { useEffect, useState, useSyncExternalStore } from 'react';
import Editor from '../../utils/Editor';
import { Alert, Button, Checkbox, InputNumber, Segmented, Select, Slider, Tag, Upload } from 'antd';

import { getDispatcherStatus, summarizeDispatcher } from '../../utils/function/DispatcherApi';
import { CLASSES, STATUS_LABEL, WARNING_LABEL, pairRuns, runScanBody } from '../../utils/function/ScanBodyApi';
import ScanBodyScene, { RUN_COLOR } from '../../utils/function/ScanBodyScene';
import ScanBodyDocs from './ScanBodyDocs';

// The 掃描桿定位 tab (2026-12-14): a scanning-jig scan, ezai-scanbody's answers on it through the
// AI dispatcher's test site (`mode: scanbody`, docs/api-v2.md §12), and the rule and AI methods
// side by side. The hook lives here, not in useStores.js: a new export in a .js module that a
// browser still holds from Cloudflare's 4-hour cache would blank the page.
const useScanBodyScene = () => useSyncExternalStore(ScanBodyScene.subscribe, ScanBodyScene.getSnapshot);

const RUN_LABEL = { rule: '規則版', ai: 'AI 版', seed: '點選' };
const STATUS_COLOR = { confirmed: 'green', needs_review: 'gold', unknown_class: 'red' };

const fmt = (values, digits = 2) => values?.map(v => Number(v).toFixed(digits)).join(', ') ?? '—';
const formatBytes = bytes => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** One run's answer: its scan bodies, warnings and times. */
const RunCard = ({ kind, run, visible }) => {
  if (!run) return null;
  if (run.busy) return <div className='sb-card'><div className='sb-card-head'><b>{RUN_LABEL[kind]}</b></div><div className='sb-stage'>{run.stage}</div></div>;
  if (run.error) {
    return <div className='sb-card'>
      <div className='sb-card-head'><b>{RUN_LABEL[kind]}</b></div>
      <Alert type='error' showIcon message={run.error} />
    </div>;
  }
  const { result, view, totalSeconds, uploadSeconds } = run;
  const bodies = result.scanbodies ?? [];
  const warnings = (result.warnings ?? []).filter(w => w.code !== 'platform_unknown');
  const timing = view.timings ?? {};
  return <div className='sb-card'>
    <div className='sb-card-head'>
      <Checkbox checked={visible} onChange={e => ScanBodyScene.setRunVisible(kind, e.target.checked)} />
      <span className='sb-swatch' style={{ background: RUN_COLOR[kind] }} />
      <b>{RUN_LABEL[kind]}</b>
      <span className='sb-meta'>
        {bodies.length} 支 · 服務 {result.timing?.service_s ?? result.timing?.total_s ?? '?'} 秒 · job {timing.total_s ?? '?'} 秒
        · 共 {totalSeconds.toFixed(1)} 秒{uploadSeconds ? `（含上傳 ${uploadSeconds.toFixed(1)}）` : ''} · {view.where ?? '?'}
        {result.method_used && result.method_used !== result.method ? ` · 實際用 ${result.method_used}` : ''}
        {result.retried ? (result.method_used === 'ai' ? ' · 規則版補找過' : ' · 放寬再找過') : ''}
      </span>
    </div>
    {warnings.length > 0 && <div className='sb-warnings'>
      {warnings.map(w => <Tag key={w.code} color='orange' title={w.message}>{WARNING_LABEL[w.code] ?? w.code}</Tag>)}
    </div>}
    <table className='sb-table'>
      <thead><tr><th>#</th><th>種類</th><th>狀態</th><th>fit</th><th>gap</th><th>位置 (mm)</th><th>軸</th></tr></thead>
      <tbody>
        {bodies.map((body, i) => <tr key={i} onClick={() => ScanBodyScene.focus(body.implant_position)} title='點一下看這支'>
          <td>{i + 1}</td>
          <td>{body.class}</td>
          <td><Tag color={STATUS_COLOR[body.status]}>{STATUS_LABEL[body.status] ?? body.status}</Tag></td>
          <td>{body.fit?.toFixed(2)}</td>
          <td>{body.gap?.toFixed(2)}</td>
          <td className='sb-num'>{fmt(body.implant_position)}</td>
          <td className='sb-num'>{fmt(body.implant_axis, 3)}</td>
        </tr>)}
      </tbody>
    </table>
  </div>;
};

/** The rule and AI answers paired by place. */
const Compare = ({ rule, ai }) => {
  const rows = pairRuns(rule, ai);
  if (!rows.length) return null;
  return <section className='panel-section'>
    <div className='section-title'>規則版 vs AI 版（3 mm 內配對）</div>
    <table className='sb-table'>
      <thead><tr><th>規則版</th><th>AI 版</th><th>位置差 (mm)</th><th>軸差 (°)</th></tr></thead>
      <tbody>
        {rows.map((row, i) => <tr key={i} className={row.rule && row.ai && row.rule.class === row.ai.class ? '' : 'sb-diff'}>
          <td>{row.rule ? `${row.rule.class} ${STATUS_LABEL[row.rule.status] ?? row.rule.status}` : '—'}</td>
          <td>{row.ai ? `${row.ai.class} ${STATUS_LABEL[row.ai.status] ?? row.ai.status}` : '—'}</td>
          <td className='sb-num'>{row.distance != null ? row.distance.toFixed(3) : '—'}</td>
          <td className='sb-num'>{row.angle != null ? row.angle.toFixed(2) : '—'}</td>
        </tr>)}
      </tbody>
    </table>
  </section>;
};

const ScanBodyPanel = () => {
  const scene = useScanBodyScene();
  const [expected, setExpected] = useState(null);
  const [classes, setClasses] = useState([]);
  const [route, setRoute] = useState('auto');
  const [runs, setRuns] = useState({});
  const [health, setHealth] = useState(null);

  // What the dispatcher can do for scanbody now (its /v2/status), when the tab opens.
  useEffect(() => {
    if (!scene.active) return undefined;
    let live = true;
    getDispatcherStatus()
      .then(status => live && setHealth(summarizeDispatcher(status, 'scanbody', route)))
      .catch(error => live && setHealth({ ok: false, text: error.message }));
    return () => {
      live = false;
    };
  }, [scene.active, route]);

  const file = scene.scan ? ScanBodyScene.file : null;
  // A new scan (from here or dropped on the 3D view): the old answers were about the old one.
  useEffect(() => setRuns({}), [scene.scanId]);

  const run = async (kind, seed = null) => {
    if (!file) return;
    const method = kind === 'ai' ? 'ai' : 'rule';
    const update = changes => setRuns(current => ({ ...current, [kind]: { ...current[kind], ...changes } }));
    setRuns(current => ({ ...current, [kind]: { busy: true, stage: '準備中…' } }));
    ScanBodyScene.removeRun(kind);
    try {
      const answer = await runScanBody({
        file, method, seed, route, expected: seed ? null : expected, classes,
        onStage: stage => update({ stage }),
      });
      setRuns(current => ({ ...current, [kind]: answer }));
      ScanBodyScene.showRun(kind, answer.result.scanbodies ?? []);
    } catch (error) {
      setRuns(current => ({ ...current, [kind]: { error: error.message } }));
    }
  };

  const busy = Object.values(runs).some(entry => entry?.busy);
  const done = kind => runs[kind] && !runs[kind].busy && !runs[kind].error ? runs[kind] : null;

  return <div className='scanbody-panel'>
    <ScanBodyDocs />

    <section className='panel-section'>
      <p className='panel-note'>
        掃描治具（或口內有掃描桿）的 STL，經分派器測試站送到 ezai-scanbody（CPU），找出每支掃描桿的種類、植體位置和軸向。
        AI 版（同事的 DGCNN）是給呼叫端的版本（2026-12-28 起），找到的比植體數少時由規則版補找；規則版在這裡比較用。位置是植體平台中心。O_M_M、O_R_M 是 Osstem TS 的 Long（12 mm）：口掃裡如果是 Short（8 mm），位置會低 4 mm，畫面上分不出來。
      </p>
      <Upload.Dragger
        accept='.stl'
        showUploadList={false}
        beforeUpload={picked => {
          ScanBodyScene.setScan(picked);
          return Upload.LIST_IGNORE;
        }}
        disabled={busy || scene.loadingScan}
      >
        <p className='sb-drop-title'>{scene.loadingScan ? '讀取中…' : '拖曳掃描（.stl）到這裡，或點擊選擇檔案'}</p>
        {scene.scan && <p className='sb-drop-hint'>
          {scene.scan.name} · {scene.scan.triangles.toLocaleString('en-US')} 面 · {formatBytes(scene.scan.bytes)}
        </p>}
      </Upload.Dragger>
      {scene.loadError && <Alert className='section-alert' type='error' showIcon message={scene.loadError} />}
      {scene.scan && <div className='sb-row'>
        <span>掃描透明度</span>
        <Slider min={10} max={100} value={Math.round(scene.scanOpacity * 100)} onChange={v => ScanBodyScene.setScanOpacity(v / 100)} />
        <Button size='small' onClick={() => ScanBodyScene.fitView()}>置中</Button>
      </div>}
    </section>

    <section className='panel-section'>
      <div className='section-title'>設定</div>
      <div className='sb-row'>
        <span>植體數</span>
        <InputNumber min={1} max={16} value={expected} onChange={setExpected} placeholder='不知道' size='small' />
        <span className='sb-hint'>給了，找到的比較少時會再找一次</span>
      </div>
      <div className='sb-row'>
        <span>只回答</span>
        <Select
          mode='multiple'
          size='small'
          allowClear
          placeholder='全部種類'
          value={classes}
          onChange={setClasses}
          options={CLASSES.map(value => ({ value, label: value }))}
          style={{ flex: 1 }}
        />
      </div>
      <div className='sb-row'>
        <span>在哪跑</span>
        <Segmented size='small' value={route} onChange={setRoute} options={[{ value: 'auto', label: '自動' }, { value: 'cloud', label: 'Modal 雲端' }]} />
      </div>
      {health && <div className={`health-line ${health.ok ? 'good' : 'bad'}`}>{health.text}</div>}
      <div className='sb-buttons'>
        <Button type='primary' disabled={!file || busy} onClick={() => run('ai')}>AI 版</Button>
        <Button disabled={!file || busy} onClick={() => run('rule')}>規則版</Button>
        <Button disabled={!file || busy} onClick={() => Promise.all([run('rule'), run('ai')])}>兩個一起</Button>
        <Button
          disabled={!file || busy}
          type={scene.picking ? 'primary' : 'default'}
          danger={scene.picking}
          onClick={() => ScanBodyScene.setPicking(!scene.picking, pick => run('seed', pick))}
        >{scene.picking ? '取消點選' : '點一下補找'}</Button>
      </div>
      {scene.picking && <div className='sb-hint'>在掃描桿的頂面點一下（拖曳是轉視角），就在那裡找一支。</div>}
    </section>

    {['rule', 'ai', 'seed'].some(kind => runs[kind]) && <section className='panel-section'>
      <div className='section-title'>結果（點列可以看那支）</div>
      {['ai', 'rule', 'seed'].map(kind => <RunCard key={kind} kind={kind} run={runs[kind]} visible={scene.visible[kind] ?? true} />)}
    </section>}

    {done('rule') && done('ai') && <Compare rule={done('rule').result.scanbodies} ai={done('ai').result.scanbodies} />}
  </div>;
};

const carriesFiles = event => Array.from(event.dataTransfer?.types ?? []).includes('Files');

/**
 * Over the 3D view while this tab is open, in place of the case toolbar: the colours, and the
 * whole view a drop target for the scan (a file dropped anywhere else on the page is swallowed,
 * or the browser would open it in place of this page).
 */
const ScanBodyLegend = () => {
  const scene = useScanBodyScene();
  const [dragging, setDragging] = useState(false);
  const kinds = Object.keys(scene.visible);

  useEffect(() => {
    const viewport = Editor.container?.parentElement;
    if (!viewport) return undefined;
    const onDragOver = event => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setDragging(true);
    };
    const onDragLeave = event => {
      if (!viewport.contains(event.relatedTarget)) setDragging(false);
    };
    const onDrop = event => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      setDragging(false);
      const dropped = event.dataTransfer.files[0];
      if (dropped) ScanBodyScene.setScan(dropped);
    };
    const swallow = event => {
      if (carriesFiles(event)) event.preventDefault();
    };
    viewport.addEventListener('dragover', onDragOver);
    viewport.addEventListener('dragleave', onDragLeave);
    viewport.addEventListener('drop', onDrop);
    window.addEventListener('dragover', swallow);
    window.addEventListener('drop', swallow);
    return () => {
      viewport.removeEventListener('dragover', onDragOver);
      viewport.removeEventListener('dragleave', onDragLeave);
      viewport.removeEventListener('drop', onDrop);
      window.removeEventListener('dragover', swallow);
      window.removeEventListener('drop', swallow);
    };
  }, []);

  return <>
    {kinds.length > 0 && <div className='scene-toolbar sb-legend'>
      {kinds.map(kind => <Checkbox key={kind} checked={scene.visible[kind]} onChange={e => ScanBodyScene.setRunVisible(kind, e.target.checked)}>
        <span className='sb-swatch' style={{ background: RUN_COLOR[kind] }} />{RUN_LABEL[kind]}
      </Checkbox>)}
    </div>}
    {!scene.scan && !dragging && <div className='scene-empty'>把掃描治具的 STL 拖曳到這裡</div>}
    {dragging && <div className='preview-dropzone'>放開以載入掃描</div>}
  </>;
};

export default ScanBodyPanel;
export { ScanBodyLegend };
