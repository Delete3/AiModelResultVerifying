/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Input, Select, Tag, Tooltip } from 'antd';

import CaseScene from '../../utils/function/CaseScene';
import { describeTeethIdError, getReviewCases, loadReviewCase, sendReviewVerdict } from '../../utils/function/TeethIdApi';
import { loadGeometry } from '../../utils/loader/loadGeometry';
import { useCaseScene } from '../../utils/tool/useStores';
import TeethChart, { ChartLegend, listOf } from './TeethChart';
import TeethIdMarkers from './teethIdMarkers';

// mine_hard.py's categories (teethid-api /review/cases), in the list's order.
const CAT = {
  confident: { name: 'AI 很有把握地不同意', tip: '某個牙位 AI 有九成以上把握，但和標籤不同：可能是標籤錯，也可能是模型的盲點' },
  shift: { name: '差一格', tip: 'AI 的答案是標籤整組往旁邊移一顆' },
  mirror: { name: '左右相反', tip: 'AI 的答案是標籤的對側同號牙' },
  kind: { name: '產品不同', tip: '牙位一樣，但牙冠／植體／橋體不同' },
  unsure: { name: 'AI 拿不準', tip: '答錯，而且每個不同的牙位 AI 都只有三到七成把握' },
  train: { name: '訓練集也不同意', tip: '模型訓練時看過這個標籤，還是很有把握地不同意：最可能是標籤錯' },
  control: { name: '對照', tip: 'AI 和標籤一樣，隨機抽的：用來看「沒人會去看的案例」標籤錯得多不多' },
  random: { name: '隨機抽查', tip: '測試集隨機抽的，不顯示 AI 的答案（看的人才不會被 AI 帶著走）：每顆牙都看，做成乾淨的測試集' },
};
// Categories shown without the AI's answer (pick_random.py): a clean test set must not lean on the model it scores.
const BLIND = new Set(['random']);
const SPLIT = { train: '訓練集', val: '驗證集', test: '測試集' };
const SOURCE = { trainingData: 'trainingData', shangjia: '尚佳', 6000: '6000（只知道設計的那顆）', GW: 'GW 工單' };
const VERDICT = { label: '標籤對', ai: 'AI 對', edited: '都不對（照我改的）', unsure: '看不出來' };
const KEYS = { 1: 'label', 2: 'ai', 3: 'edited', 0: 'unsure' };

/**
 * 困難案例: the cases the model finds hard (picked on this box by mine_hard.py from its validation /
 * test sets, a few training cases and a random control), one at a time with the scans, the
 * technician's designs (what the label was made from) and the AI's answer, to tell a wrong label
 * from a model error. Verdicts are kept on this box (teethid-api review.jsonl).
 * 隨機抽查 (BLIND categories, pick_random.py): random test cases shown without the AI's answer, so the
 * person's answers make a clean test set that does not lean on the model being scored.
 */
const TeethIdReview = () => {
  const scene = useCaseScene();
  const [list, setList] = useState(null);
  const [listModel, setListModel] = useState(null);
  const [filter, setFilter] = useState('todo');
  const [cur, setCur] = useState(null);
  const [loaded, setLoaded] = useState(null);
  const [final, setFinal] = useState({});
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [showDesign, setShowDesign] = useState(TeethIdMarkers.showDesign);
  const [showAi, setShowAi] = useState(TeethIdMarkers.show);
  const token = useRef(0);
  const settingScans = useRef(false);
  const loadedRevision = useRef(null);
  const cache = useRef(new Map());
  const keyHandler = useRef(null);

  const caseOf = i => list?.[i] ?? null;
  const c = cur == null ? null : caseOf(cur);
  const blind = !!c && BLIND.has(c.cat);
  const inFilter = x => filter === 'all' || (filter === 'todo' ? !x.verdict : x.cat === filter);
  const order = (list ?? []).filter(inFilter).map(x => x.i);
  const done = (list ?? []).filter(x => x.verdict).length;

  const fetchCase = i => {
    if (!cache.current.has(i)) cache.current.set(i, loadReviewCase(i));
    return cache.current.get(i);
  };

  const prefetch = (from, ids) => {
    const at = ids.indexOf(from);
    const next = (at >= 0 ? ids.slice(at + 1) : ids).slice(0, 2);
    for (const i of next) fetchCase(i).catch(() => cache.current.delete(i));
    // keep the current case and the two ahead, drop the rest
    for (const i of [...cache.current.keys()]) if (i !== from && !next.includes(i)) cache.current.delete(i);
  };

  const open = async (i, rows = list, ids = order) => {
    const my = ++token.current;
    setCur(i);
    setLoaded(null);
    setError(null);
    setNotice(null);
    setLoading(true);
    TeethIdMarkers.clear();
    try {
      const data = await fetchCase(i);
      if (my !== token.current) return;
      settingScans.current = true;
      await CaseScene.setScan('upper', data.files.upper);
      await CaseScene.setScan('lower', data.files.lower);
      settingScans.current = false;
      if (my !== token.current) return;
      loadedRevision.current = CaseScene.revision;
      CaseScene.fitView();
      const design = data.files.design.size > 200 ? await loadGeometry(data.files.design) : null;
      TeethIdMarkers.setDesign(design, data.design_points);
      const row = rows[i];
      if (!BLIND.has(row.cat)) TeethIdMarkers.set(data.ai.markers, data.ai.pred);
      setFinal({ ...(row.verdict?.final ?? row.label) });
      setNote(row.verdict?.note ?? '');
      setLoaded(data);
      prefetch(i, ids);
    } catch (e) {
      cache.current.delete(i);
      if (my === token.current) setError(describeTeethIdError(e));
    } finally {
      settingScans.current = false;
      if (my === token.current) setLoading(false);
    }
  };

  useEffect(() => {
    getReviewCases().then(r => {
      setList(r.cases);
      setListModel(r.model);
      const first = r.cases.find(x => !x.verdict) ?? r.cases[0];
      if (first) open(first.i, r.cases, r.cases.filter(x => !x.verdict).map(x => x.i));
    }).catch(e => setError(describeTeethIdError(e)));
    return () => {
      token.current += 1;
      TeethIdMarkers.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when 困難案例 opens
  }, []);

  // Scans replaced elsewhere (牙冠設計, or 判讀口掃): the drawings no longer belong to them.
  useEffect(() => {
    if (settingScans.current || !loaded || scene.revision === loadedRevision.current) return;
    TeethIdMarkers.clear();
    setLoaded(null);
    setNotice('口掃在別的地方換掉了，這一例要重新載入。');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a replaced scan is the only trigger
  }, [scene.revision]);

  const step = d => {
    if (!order.length) return;
    const at = order.indexOf(cur);
    const next = at < 0 ? order[0] : order[(at + d + order.length) % order.length];
    open(next);
  };

  const choose = (fdi, kind) => setFinal(previous => {
    const next = { ...previous };
    if (kind === 'none') delete next[fdi];
    else next[fdi] = kind;
    return next;
  });

  const send = async verdict => {
    if (!c || !loaded || sending) return;
    const answer = verdict === 'label' ? c.label : verdict === 'ai' ? loaded.ai.pred : final;
    setSending(true);
    setError(null);
    try {
      await sendReviewVerdict({ i: c.i, final: answer, verdict, note, ai: loaded.ai.pred });
      const rows = list.map(x => (x.i === c.i ? { ...x, verdict: { verdict, final: answer, note, time: '剛剛' } } : x));
      setList(rows);
      setFinal({ ...answer });
      // the next one still to look at, after this one, in the current filter
      const ids = rows.filter(x => (filter === 'all' || (filter === 'todo' ? !x.verdict : x.cat === filter))).map(x => x.i);
      const after = ids.filter(i => i > c.i && !rows[i].verdict);
      const nextI = after[0] ?? ids.find(i => !rows[i].verdict);
      if (nextI == null) setNotice('這一類都看完了。');
      else open(nextI, rows, ids);
    } catch (e) {
      setError(describeTeethIdError(e));
    } finally {
      setSending(false);
    }
  };

  // Keys: 1 標籤對, 2 AI 對, 3 照我改的, 0 看不出來, ← → another case. Only while this tab is the
  // one open (the panel stays mounted behind other tabs) and not while typing.
  keyHandler.current = e => {
    if (!TeethIdMarkers.active || e.ctrlKey || e.metaKey || e.altKey) return;
    const el = e.target;
    const typing = el?.isContentEditable || el?.tagName === 'TEXTAREA' || el?.tagName === 'SELECT' ||
      (el?.tagName === 'INPUT' && !['radio', 'checkbox', 'button', 'submit', 'range'].includes(el.type));
    if (typing) return;
    if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowLeft') step(-1);
    else if (KEYS[e.key] && loaded && !(blind && KEYS[e.key] === 'ai')) send(KEYS[e.key]);
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const listener = e => keyHandler.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  const counts = {};
  for (const x of list ?? []) counts[x.cat] = (counts[x.cat] ?? 0) + 1;
  const filterOptions = [
    { value: 'todo', label: `還沒看（${(list?.length ?? 0) - done}）` },
    { value: 'all', label: `全部（${list?.length ?? 0}）` },
    ...Object.keys(CAT).filter(k => counts[k]).map(k => ({ value: k, label: `${CAT[k].name}（${counts[k]}）` })),
  ];
  const ai = loaded?.ai.pred ?? {};
  const teeth = loaded ? Object.fromEntries(loaded.ai.teeth.map(t => [String(t.fdi), t])) : null;
  const offlineDiffers = !blind && loaded && c && JSON.stringify(c.ai_offline) !== JSON.stringify(ai);
  const busy = loading || sending;

  return <>
    {blind ? <p className='panel-note'>
      隨機抽查：測試集隨機抽的病例，<b>不顯示 AI 的答案</b>，看的人才不會被 AI 帶著走。對照口掃和橘色的技師設計，把齒位圖改成你認為對的
      （標籤的牙位、產品對不對？口掃上還有沒有別的修磨過、該做的牙？）。標籤對按 1，有改按 3，看不出來按 0。結果只存在台中 101。
    </p> : <p className='panel-note'>
      AI 判讀困難的案例，從模型的驗證集、測試集挑出（另有少數訓練集，以及隨機抽的對照）。橘色半透明是技師的設計（標籤就是從這裡來的），
      實心標籤是 AI 的答案。判斷標籤對還是 AI 對；兩個都不對就點格子改，再按「照我改的」。結果只存在台中 101。
    </p>}

    <section className='panel-section'>
      <div className='section-title'>
        案例
        {list && <span className='teethid-progress'>已看 {done}／{list.length}{listModel ? `・模型 ${listModel}` : ''}</span>}
      </div>
      <div className='field-row teethid-review-nav'>
        <Select size='small' value={filter} onChange={setFilter} options={filterOptions} popupMatchSelectWidth={false} />
        <Button size='small' disabled={!order.length || loading} onClick={() => step(-1)}>← 上一例</Button>
        <Button size='small' disabled={!order.length || loading} onClick={() => step(1)}>下一例 →</Button>
      </div>
      {c && <div className='teethid-case'>
        <div className='teethid-case-head'>
          <b>第 {c.i + 1} 例</b>
          <Tooltip title={CAT[c.cat]?.tip}><Tag color='volcano'>{CAT[c.cat]?.name ?? c.cat}</Tag></Tooltip>
          <Tag>{SPLIT[c.split] ?? c.split}</Tag>
          <Tag>{SOURCE[c.src] ?? c.src}</Tag>
          {c.frame_off && <Tooltip title='jaw 模型的擺正和設計系統存的方向差超過 30°：AI 看到的影像可能是歪的'>
            <Tag color='red'>擺正可能失敗</Tag>
          </Tooltip>}
          {['upper', 'lower'].map(jaw => c.full?.[jaw] === false && <Tag key={jaw} color='orange'>{jaw === 'upper' ? '上顎' : '下顎'}局部</Tag>)}
          {c.verdict && <Tag color='green'>看過：{VERDICT[c.verdict.verdict]}</Tag>}
        </div>
        <div className='teethid-case-reason'>{c.reason}</div>
        {offlineDiffers && <div className='teethid-case-reason'>（現在的判讀和挑選時不一樣：挑選時 AI 是 {listOf(c.ai_offline)}）</div>}
      </div>}
      {loading && <div className='health-line'>載入口掃、技師設計，AI 判讀中…</div>}
      {notice && <Alert className='section-alert' type='info' showIcon message={notice}
        action={c && !loaded && <Button size='small' onClick={() => open(c.i)}>重新載入</Button>} />}
      {error && <Alert className='section-alert' type='error' showIcon message={<pre className='plain-pre'>{error}</pre>}
        action={c && <Button size='small' onClick={() => open(c.i)}>再試一次</Button>} />}
    </section>

    <section className='panel-section'>
      <div className='section-title'>齒位圖（從標籤開始，改成你認為對的）</div>
      <TeethChart
        final={final}
        onChoose={choose}
        ai={blind ? {} : ai}
        teeth={blind ? null : teeth}
        base={c?.label}
        label={c?.label ?? {}}
        unknown={c?.unknown}
        disabled={!loaded || busy}
      />
      <ChartLegend review blind={blind} />
      {c && <div className='teethid-summary'>
        <div><b>標籤（技師的設計）：</b>{listOf(c.label)}{c.unknown?.length ? '（其他牙位不知道）' : ''}</div>
        {blind ? <div><b>AI：</b>抽查時不顯示</div>
          : <div><b>AI：</b>{loaded ? listOf(ai) : '…'}{loaded && <Tag className='teethid-conf'>整組信心 {Math.round(loaded.ai.confidence * 100)}%</Tag>}</div>}
        <div><b>你的答案：</b>{listOf(final)}</div>
        <Input.TextArea
          className='teethid-note'
          rows={2}
          maxLength={500}
          value={note}
          onChange={e => setNote(e.target.value)}
          placeholder='備註（選填，例如「掃描桿在 36，不是預備體」；不要寫病人姓名）'
        />
        <div className='button-row teethid-verdicts'>
          <Button type='primary' disabled={!loaded || busy} onClick={() => send('label')}>1 標籤對</Button>
          {!blind && <Button type='primary' disabled={!loaded || busy} onClick={() => send('ai')}>2 AI 對</Button>}
          <Button disabled={!loaded || busy} onClick={() => send('edited')}>3 照我改的</Button>
          <Button disabled={!loaded || busy} onClick={() => send('unsure')}>0 看不出來</Button>
        </div>
        <div className='panel-note'>鍵盤：{blind ? '1／3／0' : '1／2／3／0'} 送出並跳到下一個還沒看的，← → 換案例。</div>
      </div>}
      {loaded && <div className='teethid-timing'>
        <Tag>載入 {loaded.load_s.toFixed(2)} 秒</Tag>
        <Tag color='blue'>服務端判讀 {loaded.ai.timing.total_s.toFixed(2)} 秒</Tag>
      </div>}
    </section>

    <section className='panel-section'>
      <div className='section-title'>顯示</div>
      <Checkbox checked={showDesign} onChange={e => { setShowDesign(e.target.checked); TeethIdMarkers.setShowDesign(e.target.checked); }}>
        技師的設計（橘色半透明，白底標籤是它的齒位）
      </Checkbox>
      <Checkbox checked={showAi} disabled={blind} onChange={e => { setShowAi(e.target.checked); TeethIdMarkers.setShow(e.target.checked); }}>
        AI 的答案（實心標籤，位置約略{blind ? '；抽查時不顯示' : ''}）
      </Checkbox>
    </section>
  </>;
};

export default TeethIdReview;
