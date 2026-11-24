/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import './TeethIdPanel.scss';

import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Input, Popover, Tag, Tooltip } from 'antd';

import CaseScene from '../../utils/function/CaseScene';
import { describeTeethIdError, predictTeeth, sendTeethFeedback } from '../../utils/function/TeethIdApi';
import { useCaseScene } from '../../utils/tool/useStores';
import TeethIdMarkers from './teethIdMarkers';

const KIND_SHORT = { none: '', crown: '冠', implant: '植', pontic: '橋' };
const KIND_NAME = { none: '不做', crown: '牙冠', implant: '植體', pontic: '橋體' };
const KINDS = ['none', 'crown', 'implant', 'pontic'];
// The chart as a dentist reads it: the patient's right on the left of the screen.
const ROWS = [
  { jaw: 'upper', fdis: [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28] },
  { jaw: 'lower', fdis: [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38] },
];
// The AI marks a position when P(make) >= 0.7 (picked on the validation set). Between these two
// it is close to that line either way, so the cell gets a dashed border: look here first.
const UNSURE = [0.2, 0.9];

const fmt = s => (s == null ? '—' : `${s.toFixed(2)} 秒`);
const listOf = chart => {
  const entries = Object.entries(chart).sort(([a], [b]) => Number(a) - Number(b));
  return entries.length ? entries.map(([fdi, kind]) => `${fdi} ${KIND_NAME[kind]}`).join('、') : '（沒有）';
};
const changesOf = (ai, final) => [...new Set([...Object.keys(ai), ...Object.keys(final)])]
  .filter(fdi => ai[fdi] !== final[fdi]).sort((a, b) => Number(a) - Number(b));

/**
 * The "AI齒位" tab: a trial of the teeth-id model (laptop docs/teeth-id.md). The AI reads the case's
 * two scans (loaded in the 牙冠設計 tab) and fills the tooth chart; the person clicks cells to fix
 * it and confirms. The confirmed chart, what was changed and the scans stay on this box
 * (teethid-api), to measure the model. Nothing here feeds the design tab or the pipeline yet.
 */
const TeethIdPanel = () => {
  const scene = useCaseScene();
  const [result, setResult] = useState(null);
  const [final, setFinal] = useState({});
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('');
  const [error, setError] = useState(null);
  const [sent, setSent] = useState(null);
  const [showMarkers, setShowMarkers] = useState(true);
  // The cell whose 不做／牙冠／植體／橋體 menu is open.
  const [picking, setPicking] = useState(null);
  // The scans a suggestion was made for: a new scan makes it someone else's chart.
  const revisionRef = useRef(scene.revision);

  useEffect(() => {
    if (scene.revision === revisionRef.current) return;
    revisionRef.current = scene.revision;
    setResult(null);
    setFinal({});
    setSent(null);
    TeethIdMarkers.clear();
  }, [scene.revision]);

  useEffect(() => () => TeethIdMarkers.clear(), []);

  const ready = scene.hasUpper && scene.hasLower;
  const teeth = Object.fromEntries((result?.teeth ?? []).map(t => [String(t.fdi), t]));
  const ai = result?.pred ?? {};
  const changed = result ? changesOf(ai, final) : [];

  const run = async () => {
    setBusy(true);
    setError(null);
    setSent(null);
    const revision = scene.revision;
    try {
      const r = await predictTeeth({ upper: CaseScene.meshes.upper, lower: CaseScene.meshes.lower }, setStage);
      if (revision !== revisionRef.current) return;
      setResult(r);
      setFinal({ ...r.pred });
      TeethIdMarkers.set(r.markers, r.pred);
    } catch (e) {
      setError(describeTeethIdError(e));
    } finally {
      setBusy(false);
      setStage('');
    }
  };

  const choose = (fdi, kind) => {
    setPicking(null);
    if (!result) return;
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

  const cell = fdi => {
    const key = String(fdi);
    const kind = final[key] ?? 'none';
    const t = teeth[key];
    const p = t?.p_designed;
    const unsure = p != null && p >= UNSURE[0] && p < UNSURE[1];
    const isChanged = result && (ai[key] ?? 'none') !== kind;
    const content = t && <div className='teethid-pop'>
      <div>AI：{KIND_NAME[ai[key] ?? 'none']}（要做的機率 {Math.round(p * 100)}%）</div>
      <div className='teethid-pop-p'>
        牙冠 {Math.round(t.p.crown * 100)}%・植體 {Math.round(t.p.implant * 100)}%・橋體 {Math.round(t.p.pontic * 100)}%
      </div>
      <div className='teethid-pop-buttons'>
        {KINDS.map(k => <Button key={k} size='small' type={kind === k ? 'primary' : 'default'} onClick={() => choose(key, k)}>
          {KIND_NAME[k]}
        </Button>)}
      </div>
    </div>;
    return <Popover
      key={key}
      title={`${fdi}`}
      content={content}
      trigger='click'
      open={Boolean(t) && !busy && picking === key}
      onOpenChange={open => setPicking(open ? key : null)}
    >
      <button
        type='button'
        className={`teethid-cell kind-${kind}${unsure ? ' unsure' : ''}${isChanged ? ' changed' : ''}`}
        disabled={!result || busy}
      >
        <span className='teethid-fdi'>{fdi}</span>
        <span className='teethid-kind'>{KIND_SHORT[kind] || '·'}</span>
        <span className='teethid-p'>{p == null ? '' : Math.round(p * 100)}</span>
      </button>
    </Popover>;
  };

  const timing = result?.timing;
  return <div className='direct-panel teethid-panel'>
    <p className='panel-note'>
      試用：AI 讀上下顎口掃，建議要做的齒位和產品（牙冠／植體／橋體）。請檢查、點格子修改，再按「確認並記錄」。
      確認的齒位圖、改了哪些、口掃都只存在台中 101，用來量 AI 準不準；目前不會自動帶入，也還不會帶到牙冠設計。
    </p>

    <section className='panel-section'>
      <div className='section-title'><span className='step'>1</span>口掃</div>
      <div className='panel-note'>
        用「牙冠設計」分頁載入的上下顎（兩顎都要）：
        {' '}{scene.upperName ? <b title={scene.upperName}>上顎 ✓</b> : '上顎 ✗'}
        {' '}{scene.lowerName ? <b title={scene.lowerName}>下顎 ✓</b> : '下顎 ✗'}
      </div>
      <div className='button-row'>
        <Button type='primary' loading={busy && !result} disabled={!ready || busy} onClick={run}>AI 判讀齒位</Button>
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
          <Tag key={jaw} color='orange'>{jaw === 'upper' ? '上顎' : '下顎'}是局部掃描</Tag>)}
      </div>}
    </section>

    <section className='panel-section'>
      <div className='section-title'><span className='step'>2</span>齒位圖</div>
      <div className='teethid-chart'>
        {ROWS.map(row => <div key={row.jaw} className={`teethid-row ${row.jaw}`}>{row.fdis.map(cell)}</div>)}
        <div className='teethid-sides'><span>病人右側</span><span>病人左側</span></div>
      </div>
      <div className='teethid-legend'>
        <span className='teethid-swatch kind-crown' />牙冠
        <span className='teethid-swatch kind-implant' />植體
        <span className='teethid-swatch kind-pontic' />橋體
        <span className='teethid-swatch unsure' />AI 不確定
        <span className='teethid-swatch changed' />你改過
        <span>數字＝AI 認為要做的機率（%）</span>
      </div>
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
          message={`已記錄（改了 ${sent.n_changed} 個牙位）。換下一個病例：到牙冠設計分頁換口掃。`} />}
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
  </div>;
};

export default TeethIdPanel;
