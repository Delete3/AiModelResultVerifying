/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { useState } from 'react';
import { Alert, Button, Checkbox, Tag, Tooltip } from 'antd';

import OrthoScene, { useOrthoScene } from '../../utils/function/ortho/OrthoScene';
import { METHOD_NAME, STEP_TITLE, fetchArchive } from '../../utils/function/ortho/orthoFlow';
import { FDI_PALETTE, JAWS, JAW_NAME } from '../../utils/function/ortho/orthoScan';
import { STL_KINDS, resultStlZip, stlKinds } from '../../utils/function/ortho/orthoStl';
import { downloadBlob } from '../../utils/tool/useStores';
import { fmt } from './orthoText';

const ABO_ROWS = [
  ['A', '排列'], ['MR', '邊緣嵴'], ['BLI', '頰舌傾斜'], ['OC', '咬合接觸'], ['OR', '咬合關係'],
  ['OJ', '覆蓋'], ['IPC', '鄰接接觸'], ['RA', '牙根平行'], ['ABO7', '總分扣掉 RA'], ['TOTAL', '總分'],
];
const LEVEL = { error: { label: '錯誤', color: 'red' }, warning: { label: '警告', color: 'orange' }, info: { label: '提示', color: 'blue' } };
const LEVELS = Object.keys(LEVEL);
// ToothRoot's package README: a tooth whose crown is over ~1 mm from the scan is a failed one.
const FIT_WARN_MM = 1;
const ROOTS_NAME = { toothssm: 'tooth_ssm', toothroot: 'ToothRoot 長牙根' };
const mb = n => `${n.toFixed(1)} MB`;

/** What each step was made by, a line each, for the page and the README of a download. */
const howLines = ({ seg, roots, plan }) => [
  `分牙：${seg.method === 'crowns' ? '不用（送的是分開的牙冠）' : `${METHOD_NAME[seg.method]}（${seg.run.host}，job ${seg.run.id}）`}`,
  ...(roots ? [`生成牙根：${ROOTS_NAME[roots.method]}（${roots.run.host}，job ${roots.run.id}）`] : []),
  ...(plan ? [`排牙：tooth_ssm（${plan.run.host}，job ${plan.run.id}），移動${plan.roots ? '整顆牙' : '牙冠'}`] : []),
];

/** Who did each step, where, and how long; and each job's whole time with what it moved. */
const Steps = ({ seg, roots, plan }) => {
  const steps = [seg.method !== 'crowns' && ['segment', seg, METHOD_NAME[seg.method]], roots && ['roots', roots, ROOTS_NAME[roots.method]],
    plan && ['align', plan, 'tooth_ssm']].filter(Boolean);
  const runs = [...new Set(steps.map(([, made]) => made.run))];
  return <>
    <table className='toothseg-table ortho-steps'>
      <thead><tr><th>步驟</th><th>方法</th><th>主機</th><th><Tooltip title='主機上真正計算這一步的時間，不含上傳、排隊、下載'><span className='ortho-help'>計算</span></Tooltip></th></tr></thead>
      <tbody>{steps.map(([step, made, method]) => <tr key={step}>
        <td>{STEP_TITLE[step]}</td><td>{method}</td>
        <td>{made.run.host}{made.run.attempts > 1 && <Tooltip title={`前一台出錯，自動換一台重做（第 ${made.run.attempts} 次）`}><Tag color='orange'>重做</Tag></Tooltip>}</td>
        <td>{fmt(made.seconds)}</td>
      </tr>)}</tbody>
    </table>
    {runs.map(run => <div key={`${run.id} ${run.steps[0]}`} className='health-line'>
      <b>{run.steps.map(s => STEP_TITLE[s]).join('＋')}全程 {fmt(run.total)}</b>：{[
        run.upload != null && run.sentMb > 0 && `上傳 ${fmt(run.upload)}（${mb(run.sentMb)}）`,
        run.queued != null && `排隊 ${fmt(run.queued)}`,
        run.service != null && `主機計算 ${fmt(run.service)}`,
        run.download != null && `下載 ${fmt(run.download)}（${mb(run.mb)}）`,
      ].filter(Boolean).join('、')}
      <span className='issue-code'>job {run.id}{run.version ? ` · ${run.version}` : ''}</span>
    </div>)}
  </>;
};

/** One jaw's teeth: found, measured, rooted, moved. */
const JawTable = ({ jaw, seg, roots, plan, hidden }) => {
  const teeth = seg.teeth[jaw];
  const whole = new Map((roots?.teeth ?? []).filter(t => t.jaw === jaw).map(t => [t.fdi, t]));
  const long = roots?.method === 'toothroot';
  const info = plan?.plan.jaws?.[jaw];
  const moves = new Map((info?.teeth ?? []).map(t => [t.fdi, t]));
  const summary = seg.toothRoot?.summary[jaw];
  return <div className='toothseg-jaw'>
    <div className='toothseg-jaw-head'>
      <b>{JAW_NAME[jaw]}</b>
      <span>{teeth.length} 顆</span>
      {summary && <Tooltip title='ToothRoot 自己估的擺正誤差；超過 1.3 mm 時編號可能整排錯位'>
        <Tag color={summary.sigma_mm > 1.3 ? 'orange' : 'default'}>擺正誤差 {summary.sigma_mm.toFixed(2)} mm</Tag>
      </Tooltip>}
      {summary && <Tooltip title={`${summary.hypotheses} 種翻轉中，有幾種被模型認成${JAW_NAME[jaw]}`}><Tag>{summary.jaw_consistent_hypotheses}/{summary.hypotheses} 認成{JAW_NAME[jaw]}</Tag></Tooltip>}
      {seg.unnumbered[jaw] > 0 && <Tooltip title='不屬於任何一顆牙的碎塊（漂浮碎片，或看起來像牙但排不進牙位的），畫面上是黑色'><Tag>沒編號 {seg.unnumbered[jaw]} 面</Tag></Tooltip>}
      {info?.kept?.length > 0 && <Tooltip title='排牙模型不處理的牙，留在原位'><Tag>不排 {info.kept.join('、')}</Tag></Tooltip>}
      {info?.fixed?.length > 0 && <Tag color='orange'>固定 {info.fixed.join('、')}</Tag>}
    </div>
    <table className='toothseg-table'>
      <thead><tr>
        <th />
        <th>FDI</th>
        <th>牙冠 mm²</th>
        {roots && (long ? <>
          <th title='口掃牙冠到生成牙齒的距離（90% 的點在這之內）；超過 1 mm 代表生成失敗'>貼合 mm</th><th>長度 mm</th><th>封閉</th>
        </> : <th>整顆牙</th>)}
        {plan && <><th>旋轉 °</th><th>位移 mm</th></>}
      </tr></thead>
      <tbody>{teeth.map(({ fdi, area_mm2: area }) => {
        const tooth = whole.get(fdi);
        const move = moves.get(fdi);
        return <tr key={fdi}>
          <td>{(roots || plan) && <Checkbox checked={!hidden.includes(fdi)} onChange={e => OrthoScene.setToothVisible(fdi, e.target.checked)} />}</td>
          <td>
            <span className='fdi-swatch' style={{ background: FDI_PALETTE[fdi] }} />
            <a title='在畫面上放大這顆牙' onClick={() => OrthoScene.fitView(fdi)}>{fdi}</a>
            {seg.unsure.includes(fdi) && <Tooltip title='另一種編號的分數很接近（常見於拔過小臼齒、少一顆門牙），請檢查'><Tag color='orange' className='ortho-mark'>編號?</Tag></Tooltip>}
            {move?.fixed && <Tag color='orange' className='ortho-mark'>固定</Tag>}
          </td>
          <td>{area.toFixed(0)}</td>
          {roots && (long ? (tooth ? <>
            <td className={tooth.fit > FIT_WARN_MM ? 'bad' : ''}>{tooth.fit?.toFixed(2) ?? '—'}</td>
            <td>{tooth.length?.toFixed(1) ?? '—'}</td>
            <td>{tooth.closed ? '✓' : <span className='bad'>✗</span>}</td>
          </> : <td colSpan={3} className='bad'>沒有生成</td>) : <td>{tooth ? '✓' : <span className='bad'>✗</span>}</td>)}
          {plan && <>
            <td className={move?.rot_deg > 20 ? 'bad' : ''}>{move ? move.rot_deg.toFixed(1) : '—'}</td>
            <td>{move ? move.trans_mm.toFixed(2) : '—'}</td>
          </>}
        </tr>;
      })}</tbody>
    </table>
  </div>;
};

const Abo = ({ abo, oneJaw }) => <>
  <table className='toothseg-table abo-table'>
    <thead><tr><th>ABO（扣分，越低越好）</th><th>排牙前</th><th>排牙後</th></tr></thead>
    <tbody>{ABO_ROWS.filter(([key]) => abo.before?.[key] !== undefined || abo.after?.[key] !== undefined).map(([key, name]) => {
      const [before, after] = [abo.before?.[key], abo.after?.[key]];
      return <tr key={key} className={key === 'TOTAL' || key === 'ABO7' ? 'ortho-total' : ''}>
        <td>{key} {name}</td><td>{before ?? '—'}</td>
        <td className={after != null && before != null && after > before ? 'bad' : ''}>{after ?? '—'}</td>
      </tr>;
    })}</tbody>
  </table>
  <div className='health-line'>
    只用來比較排牙前後。牙根平行（RA）要有整顆牙才算。{oneJaw && '只有一顎時不算咬合的項目，不能和兩顎的分數比。'}
  </div>
</>;

/**
 * The results of the flow on screen: { seg, roots, plan } that belong together (roots, plan may be null).
 *   scans  the scans they are of; onFillFrame(frame_check)  puts the frame used into 指定座標系
 */
const ResultSection = ({ scans, result, old, disabled, onFillFrame }) => {
  const { hiddenTeeth } = useOrthoScene();
  const [busy, setBusy] = useState(null);
  const [note, setNote] = useState(null);
  const { seg, roots, plan } = result;
  const jaws = JAWS.filter(jaw => seg.labels[jaw]);
  const issues = [seg, roots, plan].flatMap(made => made?.issues ?? [])
    .sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level));
  const worst = issues.some(i => i.level === 'error') ? 'error' : issues.some(i => i.level !== 'info') ? 'warning' : 'info';
  const frame = plan?.plan.frame_check;
  const chain = plan?.chain ?? roots?.chain ?? (roots ? null : seg.chain);
  const toothRoot = roots?.toothRoot ?? seg.toothRoot;
  const kinds = stlKinds(result);

  /** Make a download, saying it is being made, how big it came out, or why it did not. */
  const save = async (key, make) => {
    setBusy(key);
    setNote(null);
    try {
      const { blob, name, files } = await make();
      downloadBlob(blob, name);
      setNote({ text: `${name}（${files ? `${files} 個 STL，` : ''}${mb(blob.size / 1048576)}）` });
    } catch (e) {
      setNote({ bad: true, text: `下載沒有完成：${e.message}` });
    } finally {
      setBusy(null);
    }
  };
  const id = (plan ?? roots ?? seg).run.id;
  const button = (key, label, make, help) => <Tooltip key={key} title={help}>
    <Button size='small' loading={busy === key} disabled={disabled || Boolean(busy && busy !== key)} onClick={() => save(key, make)}>{label}</Button>
  </Tooltip>;
  const stl = (key, which, label) => button(`stl-${key}`, label, async () => ({
    ...(await resultStlZip({ scans, ...result, how: howLines(result) }, which)), name: `ortho-${id}-${key}-stl.zip`,
  }), which.length > 1 ? '上面幾種放在同一個 zip' : STL_KINDS[key].help);
  const json = (key, member, name) => button(key, name, async () => ({
    blob: new Blob([await chain.bundle.read(member)], { type: 'application/json' }), name: `${key}-${id}.json`,
  }));

  return <section className='panel-section'>
    <div className='section-title'><span className='step'>3</span>結果{old && <Tag color='orange'>上一次的，做完會換掉</Tag>}</div>
    <Steps {...result} />
    {jaws.length === 1 && <div className='health-line'>只有{JAW_NAME[jaws[0]]}{plan ? '：排牙沒有考慮咬合' : ''}</div>}
    {issues.length > 0 && <Alert className='section-alert' showIcon type={worst} message={
      <ul className='warning-list'>{issues.map((i, n) => <li key={n}>
        {LEVEL[i.level] && i.level !== 'warning' && <Tag color={LEVEL[i.level].color}>{LEVEL[i.level].label}</Tag>}
        {i.text}{i.code && <span className='issue-code'>{i.code}</span>}
      </li>)}</ul>} />}
    {jaws.map(jaw => <JawTable key={jaw} jaw={jaw} {...result} hidden={hiddenTeeth} />)}
    {plan?.plan.abo && (plan.plan.abo.before || plan.plan.abo.after) && <Abo abo={plan.plan.abo} oneJaw={jaws.length === 1} />}
    {frame?.up && frame?.forward && <div className='health-line'>
      <Tooltip title={[frame.method, frame.vs_computed?.computed_from && `比對：${frame.vs_computed.computed_from}`, frame.warning].filter(Boolean).join('；')}>
        <span className='ortho-help'>座標系</span>
      </Tooltip>：{frame.source === 'caller' ? '用指定的' : '服務從牙冠算的'}
      {frame.vs_computed?.deg ? `，和牙冠算的差 ${frame.vs_computed.deg.up}°、${frame.vs_computed.deg.forward}°` : ''}
      ；up [{frame.up.map(x => x.toFixed(3)).join(', ')}]、forward [{frame.forward.map(x => x.toFixed(3)).join(', ')}]
      <Button size='small' type='link' disabled={disabled} onClick={() => onFillFrame(frame)}>填入指定座標系</Button>
    </div>}
    <div className='button-row ortho-downloads'>
      <span>下載 STL</span>
      {kinds.map(kind => stl(kind, [kind], STL_KINDS[kind].label))}
      {kinds.length > 1 && stl('all', kinds, '全部')}
    </div>
    {(chain || toothRoot) && <div className='button-row ortho-downloads'>
      <span>原始結果</span>
      {chain && button('bundle', 'tooth_ssm 結果包', async () => ({ blob: new Blob([chain.buffer], { type: 'application/zip' }), name: `toothssm-v2-${chain.id}.zip` }),
        `API 給的 zip，原樣：${chain.bundle.names.length} 個檔`)}
      {plan && json('plan', 'plan.json', 'plan.json')}
      {chain?.bundle.axes && json('axes', 'teeth/axes.json', '牙軸 axes.json')}
      {toothRoot && button('toothroot', 'ToothRoot 結果', async () => ({ blob: await fetchArchive(toothRoot.id), name: `toothroot-${toothRoot.id}.zip` }),
        'ToothRoot 給的 zip，原樣；主機只留 2 小時')}
    </div>}
    {note && <div className={`health-line${note.bad ? ' bad' : ''}`}>{note.text}</div>}
  </section>;
};

export default ResultSection;
