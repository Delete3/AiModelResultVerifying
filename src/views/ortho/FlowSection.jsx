/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { useEffect, useState } from 'react';
import { Alert, Button, Progress, Radio, Select, Spin, Tooltip } from 'antd';

import { HOSTS, METHOD_NAME, STEPS, STEP_TITLE } from '../../utils/function/ortho/orthoFlow';
import AlignOptions from './AlignOptions';
import { fmt } from './orthoText';

// What each method is good for and how long it takes: two arches, the box's own seconds, 2026-12-22.
// tooth_ssm on 95 is the faster version (medians of 8 cases: 25, 24 and 3 s), on 101 still the one
// before it (分牙: 25 cases, median 47 s, p90 65; the others: the production log's medians).
const METHODS = {
  segment: {
    toothssm: { label: 'tooth_ssm（預設）', time: '約 25–50 秒', note: '會先把上下顎擺到咬合位置。最慢：嘉義約 25 秒，台中約 47 秒（十例有一例超過 65 秒）；另外兩種約 3 秒。' },
    toothroot: { label: 'ToothRoot', time: '約 3 秒', note: '快，只裝在嘉義。唯一可以接「ToothRoot 長牙根」的分牙。' },
    tsegnet: { label: 'TSegNet（AI 牙冠分離）', time: '約 3–4 秒', note: '快。只適合矯正用的完整口掃：修復病例（缺牙、牙冠、局部掃描）比 ToothRoot 差，要做的牙全部編對 46%，ToothRoot 56%。' },
  },
  roots: {
    toothssm: { label: 'tooth_ssm 虛擬牙根（預設）', time: '約 25–80 秒', note: '牙冠下面接矯正用的短虛擬牙根，沿著牙軸。嘉義約 25 秒，台中約 80 秒。' },
    toothroot: { label: 'ToothRoot 長牙根', time: '約 25–36 秒', note: 'AI 生成接近真實長度的牙根。只能接在 ToothRoot 的分牙後面。' },
    none: { label: '不做，直接用牙冠排牙', time: '', note: '省時間。排牙後不收縫、不推開重疊，ABO 沒有牙根平行（RA）。' },
  },
};

const CROWN = [['fit', 'AI 牙齒貼合口掃（預設）'], ['exact', '口掃的牙冠原樣'], ['zhu', '整顆 AI 重新生成']];
const ROOT = [['virtual', '矯正式虛擬牙根（預設）'], ['generated', 'AI 生成牙根'], ['none', '只要牙冠（不能排牙）']];
const RES = [[128, '128（預設）'], [160, '160'], [192, '192（較慢）']];
const FAST = [[true, '加速版（預設）'], [false, '加速前']];
const options = list => list.map(([value, label]) => ({ value, label }));

/** Seconds since a run started, ticking. */
const Elapsed = ({ since }) => {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 500);
    return () => clearInterval(timer);
  }, []);
  return <>{Math.max(0, Math.round((now - since) / 1000))} 秒</>;
};

const More = ({ open, onToggle }) => <Button size='small' type='link' className='ortho-more' onClick={onToggle}>{open ? '收起' : '進階'}</Button>;

/**
 * One step's row. `state`: 'done' (its result is there and would be reused), 'running', 'waiting',
 * 'todo', 'off' (after the last step to do).
 */
const Step = ({ n, title, state, right, children }) => <div className={`ortho-step ${state}`}>
  <div className='ortho-step-head'>
    <span className='ortho-step-n'>{state === 'done' ? '✓' : state === 'running' ? <Spin size='small' /> : n}</span>
    <b>{title}</b>
    <span className='ortho-step-right'>{right}</span>
  </div>
  {state !== 'off' && <div className='ortho-step-body'>{children}</div>}
</div>;

/**
 * Step 1-3 of the AI分牙・排牙 tab: the method of each, how far to go, and the run button.
 *   choice / set(patch)      orthoFlow's DEFAULT_CHOICE and what the person changed
 *   plan { todo, reused }    planRun's answer for the choice now
 *   results { segment, roots, align }  what would be reused, for its seconds
 *   running { todo, step, text, percent, startedAt } | null
 *   block                    blockOf's answer; crownsOnly: a zip of crowns, 排牙 alone
 *   services                 checkServices' answer | null; ready: why a run cannot start, or null
 */
const FlowSection = ({ choice, set, plan, results, running, block, crownsOnly, services, checking, onCheck, onRun, onCancel, ready,
  known, frameText, onFrameText, oneJaw }) => {
  const [open, setOpen] = useState({});
  const busy = Boolean(running);
  const last = STEPS.indexOf(choice.until);
  const toggle = key => setOpen(o => ({ ...o, [key]: !o[key] }));

  const stateOf = step => {
    if (crownsOnly && step !== 'align') return 'off';
    if (STEPS.indexOf(step) > last && !crownsOnly) return 'off';
    if (step === 'roots' && choice.roots === 'none') return 'skip';
    if (running) {
      if (running.reused.includes(step)) return 'done';
      const [at, mine] = [running.todo.indexOf(running.step), running.todo.indexOf(step)];
      return mine < at ? 'done' : mine === at ? 'running' : 'waiting';
    }
    return plan.reused.includes(step) ? 'done' : 'todo';
  };
  const rightOf = (step, time) => {
    const state = stateOf(step);
    if (state === 'off') return crownsOnly ? '牙冠 zip 不用做' : '不做';
    if (state === 'skip') return '不做';
    if (state === 'running') return running.text;
    if (state === 'waiting') return '等前一步';
    if (state === 'done') return running && !running.reused.includes(step) ? '做完了' : `已做完 ${fmt(results[step]?.seconds)}`;
    return time;
  };
  const down = method => services && services[method]?.ok === false;
  const methodOptions = step => Object.entries(METHODS[step]).map(([value, m]) => ({
    value,
    label: m.label + (down(value) ? '（目前連不上）' : ''),
  }));
  const names = steps => steps.map(s => STEP_TITLE[s]).join(' → ');
  const todo = crownsOnly ? ['align'] : plan.todo;

  return <section className='panel-section'>
    <div className='section-title'><span className='step'>2</span>流程</div>
    <div className='ortho-until'>
      <span className='ortho-label'>做到</span>
      <Radio.Group size='small' value={crownsOnly ? 'align' : choice.until} disabled={busy || crownsOnly} onChange={e => set({ until: e.target.value })}>
        <Radio.Button value='segment'>分牙</Radio.Button>
        <Radio.Button value='roots' disabled={busy || crownsOnly || choice.roots === 'none'}>生成牙根</Radio.Button>
        <Radio.Button value='align'>排牙</Radio.Button>
      </Radio.Group>
    </div>
    <div className='ortho-until'>
      <span className='ortho-label'>主機</span>
      <Select size='small' value={choice.host} disabled={busy} popupMatchSelectWidth={false} onChange={host => set({ host })}
        options={Object.entries(HOSTS).map(([value, label]) => ({ value, label }))} />
      {choice.host === '101' && [choice.segment, choice.roots].includes('toothroot') && <span className='ortho-label'>ToothRoot 只裝在嘉義，仍在嘉義做</span>}
    </div>

    <Step n={1} title='分牙' state={stateOf('segment')} right={rightOf('segment', METHODS.segment[choice.segment].time)}>
      <div className='ortho-method'>
        <Select size='small' aria-label='分牙方法' value={choice.segment} disabled={busy} options={methodOptions('segment')} onChange={segment => set({ segment })} />
        {choice.segment === 'toothroot' && !oneJaw && <More open={open.segment} onToggle={() => toggle('segment')} />}
      </div>
      <div className='ortho-note'>{METHODS.segment[choice.segment].note}</div>
      {open.segment && choice.segment === 'toothroot' && !oneJaw && <div className='field-row'>
        <label title='模型看兩種擺法各有幾種翻轉被判成正確的顎。發現放反時，畫面上的兩格也會對調並告訴你'>
          上下顎放反時
          <Select size='small' value={choice.swap} disabled={busy} onChange={swap => set({ swap })}
            options={options([['auto', '自動對調（預設）'], ['no', '照我放的']])} />
        </label>
      </div>}
    </Step>

    <Step n={2} title='生成牙根' state={stateOf('roots')} right={rightOf('roots', METHODS.roots[choice.roots].time)}>
      <div className='ortho-method'>
        <Select size='small' aria-label='牙根方法' value={choice.roots} disabled={busy} options={methodOptions('roots').filter(o => o.value !== 'none' || choice.until === 'align')}
          onChange={roots => set({ roots })} />
        {choice.roots !== 'none' && <More open={open.roots} onToggle={() => toggle('roots')} />}
      </div>
      {block?.kind === 'roots-need-toothroot' ? <Alert type='warning' showIcon className='ortho-block' message={<>
        <div>{block.text}</div>
        <div className='button-row'>
          <Button size='small' type='primary' onClick={() => set({ segment: 'toothroot' })}>分牙改用 ToothRoot</Button>
          <Button size='small' onClick={() => set({ roots: 'toothssm' })}>牙根改用 tooth_ssm</Button>
        </div>
      </>} /> : <div className='ortho-note'>{METHODS.roots[choice.roots].note}</div>}
      {block && !block.kind && <div className='health-line bad'>{block.text}</div>}
      {oneJaw && choice.roots === 'toothroot' && !block && <div className='health-line bad'>只有一顎時，ToothRoot 判斷不了牙根朝哪邊，可能整排朝錯，做完請看一下。</div>}
      {open.roots && choice.roots === 'toothssm' && <div className='field-row'>
        <label>牙冠<Select size='small' value={choice.crown} disabled={busy} options={options(CROWN)} onChange={crown => set({ crown })} /></label>
        <label>牙根形狀<Select size='small' value={choice.root} disabled={busy} options={options(ROOT)} onChange={root => set({ root })} /></label>
        <label>解析度<Select size='small' value={choice.res} disabled={busy} options={options(RES)} onChange={res => set({ res })} /></label>
        <label>牙根計算<Select size='small' value={choice.fast_roots} disabled={busy} options={options(FAST)} onChange={value => set({ fast_roots: value })} /></label>
      </div>}
      {open.roots && choice.roots === 'toothroot' && <div className='field-row'>
        <label>解析度<Select size='small' value={choice.longRes} disabled={busy} onChange={longRes => set({ longRes })}
          options={options([[128, '128（約 25 秒，預設）'], [160, '160（約 26 秒）'], [192, '192（約 36 秒）']])} /></label>
      </div>}
    </Step>

    <Step n={3} title='排牙' state={stateOf('align')} right={rightOf('align', '約 3–10 秒')}>
      <div className='ortho-method'>
        <span className='ortho-only'>tooth_ssm</span>
        <More open={open.align} onToggle={() => toggle('align')} />
      </div>
      {(open.align || choice.fixedTeeth.length > 0 || frameText.on) && <AlignOptions
        choice={choice} set={set} known={known} frameText={frameText} onFrameText={onFrameText} disabled={busy} />}
    </Step>

    {running?.percent != null && running.percent < 100 && <Progress percent={running.percent} size='small' />}
    <div className='ortho-run'>
      {running
        ? <Button danger block onClick={onCancel}>取消（已經 <Elapsed since={running.startedAt} />）</Button>
        : <Button type='primary' block disabled={Boolean(ready || block) || !todo.length} onClick={() => onRun()}>
          {todo.length ? `執行：${names(todo)}` : '這些步驟都做完了'}
        </Button>}
    </div>
    {!running && ready && <div className='health-line'>{ready}</div>}
    {!running && !crownsOnly && plan.reused.length > 0 && <div className='health-line'>
      沿用做好的{plan.reused.map(s => `${STEP_TITLE[s]}（${METHOD_NAME[results[s].method]}）`).join('、')}。
      <Button size='small' type='link' disabled={Boolean(ready || block)} onClick={() => onRun(true)}>全部重做</Button>
    </div>}
    <div className='button-row'>
      <Tooltip title='看每個方法的服務有沒有在跑'>
        <Button size='small' disabled={busy} loading={checking} onClick={onCheck}>檢查服務</Button>
      </Tooltip>
    </div>
  </section>;
};

export default FlowSection;
