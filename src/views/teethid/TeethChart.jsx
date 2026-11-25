/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { useState } from 'react';
import { Button, Popover } from 'antd';

// Products a person can put in a cell. The model suggests the first four; 嵌體 (inlay / onlay) and
// 貼片 (veneer) are recorded by people only until there is training data for them, so the answers start
// to collect them. Neither is ever sent on as a crown: they go to a person.
const KINDS = ['none', 'crown', 'implant', 'pontic', 'inlay', 'veneer'];
const KIND_NAME = { none: '不做', crown: '牙冠', implant: '植體', pontic: '橋體', inlay: '嵌體', veneer: '貼片' };
const KIND_SHORT = { none: '', crown: '冠', implant: '植', pontic: '橋', inlay: '嵌', veneer: '貼' };
// The chart as a dentist reads it: the patient's right on the left of the screen.
const ROWS = [
  { jaw: 'upper', fdis: [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28] },
  { jaw: 'lower', fdis: [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38] },
];
// The AI marks a position when P(make) >= 0.7 (picked on the validation set). Between these two
// it is close to that line either way, so the cell gets a dashed border: look here first.
const UNSURE = [0.2, 0.9];

const listOf = chart => {
  const entries = Object.entries(chart ?? {}).sort(([a], [b]) => Number(a) - Number(b));
  return entries.length ? entries.map(([fdi, kind]) => `${fdi} ${KIND_NAME[kind]}`).join('、') : '（沒有）';
};
const changesOf = (from, to) => [...new Set([...Object.keys(from), ...Object.keys(to)])]
  .filter(fdi => from[fdi] !== to[fdi]).sort((a, b) => Number(a) - Number(b));

/**
 * The 2 x 16 tooth chart. Each cell shows the person's answer (final); a click opens 不做／牙冠／植體／
 * 橋體／嵌體／貼片 with what the AI (and, for a review case, the label) said.
 *
 * Props: final, onChoose(fdi, kind), ai (the AI's answer), teeth (FDI -> the service's per-position
 * probabilities), base (what a cell counts as changed against: the AI's answer, or a review case's
 * label), label + unknown (review only: the training label, and the positions it does not know),
 * disabled.
 */
const TeethChart = ({ final, onChoose, ai, teeth, base, label, unknown, disabled }) => {
  const [picking, setPicking] = useState(null);
  const unknownSet = new Set((unknown ?? []).map(String));

  const cell = fdi => {
    const key = String(fdi);
    const kind = final[key] ?? 'none';
    const t = teeth?.[key];
    const p = t?.p_designed;
    const unsure = p != null && p >= UNSURE[0] && p < UNSURE[1];
    const isChanged = base && (base[key] ?? 'none') !== kind;
    const isUnknown = label && unknownSet.has(key);
    const disagree = label && !isUnknown && t && (label[key] ?? 'none') !== (ai[key] ?? 'none');
    const choose = k => {
      setPicking(null);
      onChoose(key, k);
    };
    const content = <div className='teethid-pop'>
      {t && <div>AI：{KIND_NAME[ai[key] ?? 'none']}（要做的機率 {Math.round(p * 100)}%）</div>}
      {t && <div className='teethid-pop-p'>
        牙冠 {Math.round(t.p.crown * 100)}%・植體 {Math.round(t.p.implant * 100)}%・橋體 {Math.round(t.p.pontic * 100)}%
      </div>}
      {label && <div>標籤：{isUnknown ? '不知道（這批只知道設計的那顆）' : KIND_NAME[label[key] ?? 'none']}</div>}
      <div className='teethid-pop-buttons'>
        {KINDS.map(k => <Button key={k} size='small' type={kind === k ? 'primary' : 'default'} onClick={() => choose(k)}>
          {KIND_NAME[k]}
        </Button>)}
      </div>
    </div>;
    const classes = ['teethid-cell', `kind-${kind}`];
    if (unsure) classes.push('unsure');
    if (isChanged) classes.push('changed');
    if (disagree) classes.push('disagree');
    if (isUnknown) classes.push('unknown');
    return <Popover
      key={key}
      title={`${fdi}`}
      content={content}
      trigger='click'
      open={!disabled && picking === key}
      onOpenChange={open => setPicking(open ? key : null)}
    >
      <button type='button' className={classes.join(' ')} disabled={disabled}>
        <span className='teethid-fdi'>{fdi}</span>
        <span className='teethid-kind'>{KIND_SHORT[kind] || '·'}</span>
        <span className='teethid-p'>{p == null ? '' : Math.round(p * 100)}</span>
      </button>
    </Popover>;
  };

  return <div className='teethid-chart'>
    {ROWS.map(row => <div key={row.jaw} className={`teethid-row ${row.jaw}`}>{row.fdis.map(cell)}</div>)}
    <div className='teethid-sides'><span>病人右側</span><span>病人左側</span></div>
  </div>;
};

/**
 * What the colours and frames mean. review: the label-vs-AI frame and unknown positions too;
 * blind: a review case shown without the AI (隨機抽查), so nothing about the AI.
 */
const ChartLegend = ({ review, blind }) => <div className='teethid-legend'>
  <span className='teethid-swatch kind-crown' />牙冠
  <span className='teethid-swatch kind-implant' />植體
  <span className='teethid-swatch kind-pontic' />橋體
  <span className='teethid-swatch kind-inlay' />嵌體
  <span className='teethid-swatch kind-veneer' />貼片
  {!blind && <><span className='teethid-swatch unsure' />AI 不確定</>}
  {review && !blind && <><span className='teethid-swatch disagree' />AI 和標籤不同</>}
  {review && <><span className='teethid-swatch unknown' />標籤不知道</>}
  <span className='teethid-swatch changed' />{review ? '和標籤不同的答案' : '你改過'}
  {!blind && <span>數字＝AI 認為要做的機率（%）</span>}
</div>;

export default TeethChart;
export { ChartLegend, KIND_NAME, KINDS, changesOf, listOf };
