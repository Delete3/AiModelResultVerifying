/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import './TeethIdPanel.scss';

import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Input, Segmented, Tag, Tooltip, Upload } from 'antd';

import CaseScene from '../../utils/function/CaseScene';
import { describeTeethIdError, predictTeeth, sendTeethFeedback } from '../../utils/function/TeethIdApi';
import { SCAN_ACCEPT } from '../../utils/loader/loadGeometry';
import { useCaseScene } from '../../utils/tool/useStores';
import TeethChart, { ChartLegend, changesOf, listOf } from './TeethChart';
import TeethIdMarkers from './teethIdMarkers';
import TeethIdReview from './TeethIdReview';

const JAW_NAME = { upper: '上顎', lower: '下顎' };
const fmt = s => (s == null ? '—' : `${s.toFixed(2)} 秒`);

/**
 * 判讀口掃: the AI reads the case's two scans (uploaded here or in the 牙冠設計 tab: they are the
 * same case) and fills the tooth chart; the person clicks cells to fix it and confirms. The
 * confirmed chart, what was changed and the scans stay on this box (teethid-api), to measure the
 * model. Nothing here feeds the design tab or the pipeline yet.
 */
const ScanMode = () => {
  const scene = useCaseScene();
  const [result, setResult] = useState(null);
  const [final, setFinal] = useState({});
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('');
  const [error, setError] = useState(null);
  const [scanError, setScanError] = useState(null);
  const [sent, setSent] = useState(null);
  const [showMarkers, setShowMarkers] = useState(TeethIdMarkers.show);
  // The scans a suggestion was made for: a new scan makes it someone else's chart.
  const revisionRef = useRef(scene.revision);
  // The arches uploaded here since the last automatic read: once both are new, read them without
  // another click (one new arch beside an old one is half a case: that waits for the button).
  const uploadedHere = useRef(new Set());
  // The latest read; an older one still on its way is ignored.
  const runToken = useRef(0);

  const ready = scene.hasUpper && scene.hasLower;
  const teeth = Object.fromEntries((result?.teeth ?? []).map(t => [String(t.fdi), t]));
  const ai = result?.pred ?? {};
  const changed = result ? changesOf(ai, final) : [];

  const run = async () => {
    const my = ++runToken.current;
    setBusy(true);
    setError(null);
    setSent(null);
    try {
      const r = await predictTeeth({ upper: CaseScene.meshes.upper, lower: CaseScene.meshes.lower }, setStage);
      if (my !== runToken.current) return;
      setResult(r);
      setFinal({ ...r.pred });
      TeethIdMarkers.set(r.markers, r.pred);
    } catch (e) {
      if (my === runToken.current) setError(describeTeethIdError(e));
    } finally {
      if (my === runToken.current) {
        setBusy(false);
        setStage('');
      }
    }
  };

  useEffect(() => {
    if (scene.revision === revisionRef.current) return;
    revisionRef.current = scene.revision;
    runToken.current += 1;   // a read still on its way was for the old scans
    setBusy(false);
    setStage('');
    setResult(null);
    setFinal({});
    setSent(null);
    setNote('');
    TeethIdMarkers.clear();
    if (uploadedHere.current.size === 2 && scene.hasUpper && scene.hasLower) {
      uploadedHere.current.clear();
      run();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a replaced scan is the only trigger
  }, [scene.revision]);

  useEffect(() => () => {
    runToken.current += 1;
    TeethIdMarkers.clear();
  }, []);

  const upload = jaw => async file => {
    setScanError(null);
    try {
      uploadedHere.current.add(jaw);
      await CaseScene.setScan(jaw, file);
    } catch (e) {
      uploadedHere.current.delete(jaw);
      setScanError(e.message);
    }
    return false;
  };

  const choose = (fdi, kind) => {
    setSent(null);
    setFinal(previous => {
      const next = { ...previous };
      if (kind === 'none') delete next[fdi];
      else next[fdi] = kind;
      return next;
    });
  };

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      setSent(await sendTeethFeedback(result.id, final, note));
    } catch (e) {
      setError(describeTeethIdError(e));
    } finally {
      setBusy(false);
    }
  };

  const scanSlot = jaw => {
    const has = jaw === 'upper' ? scene.hasUpper : scene.hasLower;
    const name = jaw === 'upper' ? scene.upperName : scene.lowerName;
    return <div className={`scan-slot ${has ? 'loaded' : ''}`}>
      <div className='scan-slot-head'><span>{JAW_NAME[jaw]}</span></div>
      <Upload accept={SCAN_ACCEPT} showUploadList={false} beforeUpload={upload(jaw)} disabled={busy}>
        <Button block size='small' type={has ? 'default' : 'dashed'} disabled={busy} title={name ?? `${JAW_NAME[jaw]}口掃：.stl、.ply 或 .tri`}>
          {name ?? '上傳 STL / PLY / TRI'}
        </Button>
      </Upload>
      {has && <Button size='small' type='link' danger disabled={busy} onClick={() => CaseScene.removeScan(jaw)}>移除</Button>}
    </div>;
  };

  const timing = result?.timing;
  return <>
    <p className='panel-note'>
      試用：AI 讀上下顎口掃，建議要做的齒位和產品（牙冠／植體／橋體）。請檢查、點格子修改（也可以選嵌體、貼片），再按「確認並記錄」。
      確認的齒位圖、改了哪些、口掃都只存在台中 101，用來量 AI 準不準；目前不會自動帶入，也還不會帶到牙冠設計。
    </p>

    <section className='panel-section'>
      <div className='section-title'><span className='step'>1</span>口掃</div>
      <div className='panel-note'>
        兩顎都要。這裡上傳的口掃和「牙冠設計」分頁是同一份。兩顎都在這裡換過就會自動判讀；只換一顎，或口掃是在牙冠設計分頁上傳的，請按按鈕。
      </div>
      <div className='scan-slots'>
        {scanSlot('upper')}
        {scanSlot('lower')}
      </div>
      {scanError && <Alert className='section-alert' type='error' showIcon message={scanError} />}
      <div className='button-row'>
        <Button type='primary' loading={busy && !result} disabled={!ready || busy} onClick={run}>
          {result ? '重新判讀' : 'AI 判讀齒位'}
        </Button>
      </div>
      {stage && <div className='health-line'>{stage}</div>}
      {error && <Alert className='section-alert' type='error' showIcon message={<pre className='plain-pre'>{error}</pre>} />}
      {timing && <div className='teethid-timing'>
        <Tag>準備 {fmt(result.client.prepare_s)}</Tag>
        <Tag>上傳＋判讀 {fmt(result.client.request_s)}（{result.client.sent_mb.toFixed(1)} MB）</Tag>
        <Tooltip title={`擺正（正式 jaw 模型）${fmt(timing.jaw_s)}・讀檔 ${fmt(timing.load_s)}・成像 ${fmt(timing.render_s)}・模型 ${fmt(timing.infer_s)}`}>
          <Tag color='blue'>服務端 {fmt(timing.total_s)}</Tag>
        </Tooltip>
        {['upper', 'lower'].map(jaw => result.full_arch?.[jaw] === false &&
          <Tag key={jaw} color='orange'>{JAW_NAME[jaw]}是局部掃描</Tag>)}
      </div>}
    </section>

    <section className='panel-section'>
      <div className='section-title'><span className='step'>2</span>齒位圖</div>
      <TeethChart final={final} onChoose={choose} ai={ai} teeth={result && teeth} base={result && ai} disabled={!result || busy} />
      <ChartLegend />
      {result && <div className='teethid-summary'>
        <div><b>AI 建議：</b>{listOf(ai)}</div>
        <div><b>你的答案：</b>{listOf(final)}</div>
        <div>
          <b>改了 {changed.length} 個牙位</b>{changed.length ? `（${changed.join('、')}）` : ''}
          <Tooltip title='整組答案都對的機率（模型自己估的）。要先累積幾千例確認過的案例，才能知道多高可以不看就用；現在一律要人確認。'>
            <Tag className='teethid-conf'>整組信心 {Math.round(result.confidence * 100)}%</Tag>
          </Tooltip>
        </div>
        <Input.TextArea
          className='teethid-note'
          rows={2}
          maxLength={500}
          value={note}
          onChange={e => setNote(e.target.value)}
          placeholder='備註（選填，例如「37 其實是植體」；不要寫病人姓名）'
        />
        <div className='button-row'>
          <Button type='primary' loading={busy && Boolean(result)} disabled={busy} onClick={confirm}>
            {sent ? '再送一次（覆蓋）' : '確認並記錄'}
          </Button>
          <Button disabled={busy || !changed.length} onClick={() => { setFinal({ ...ai }); setSent(null); }}>還原成 AI 建議</Button>
        </div>
        {sent && <Alert className='section-alert' type='success' showIcon
          message={`已記錄（改了 ${sent.n_changed} 個牙位）。換下一個病例：直接在上面換口掃。`} />}
      </div>}
    </section>

    <section className='panel-section'>
      <div className='section-title'>顯示</div>
      <Checkbox
        checked={showMarkers}
        onChange={e => { setShowMarkers(e.target.checked); TeethIdMarkers.setShow(e.target.checked); }}
      >
        在口掃上標出 AI 建議的齒位（位置約略）
      </Checkbox>
    </section>
  </>;
};

/**
 * The "AI齒位" tab (laptop docs/teeth-id.md, docs/teeth-id-trial.md): 判讀口掃 is the trial on any
 * case; 困難案例 walks through cases the model finds hard, from its own validation / test data, to
 * tell label errors from model errors. Both draw on the case's scans (layer 0).
 */
const TeethIdPanel = () => {
  const [mode, setMode] = useState('scan');
  return <div className='direct-panel teethid-panel'>
    <Segmented
      block
      className='teethid-mode'
      value={mode}
      onChange={setMode}
      options={[{ label: '判讀口掃', value: 'scan' }, { label: '困難案例', value: 'review' }]}
    />
    {mode === 'scan' ? <ScanMode /> : <TeethIdReview />}
  </div>;
};

export default TeethIdPanel;
