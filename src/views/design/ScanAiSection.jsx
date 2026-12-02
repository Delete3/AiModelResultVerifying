/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Collapse, Select, Spin, Table, Tag, Tooltip } from 'antd';

import CaseScene from '../../utils/function/CaseScene';
import { boxLabel, getDispatcherStatus, summarizeDispatcher } from '../../utils/function/DispatcherApi';
import { PIPELINE_TARGETS } from '../../utils/function/EzaiPipelineApi';
import { formatTimings } from '../../utils/function/formatTimings';
import { SCAN_MODES, crownSites, rotationMatrix4, runScanJob } from '../../utils/function/ScanAiApi';
import SitesTable from './SitesTable';

const JAW_NAME = { upper: '上顎', lower: '下顎' };
const DISPATCH_TARGETS = Object.keys(PIPELINE_TARGETS).filter(key => PIPELINE_TARGETS[key].dispatcher && !PIPELINE_TARGETS[key].panel);
// What a crown job left on screen: hidden while the scans are turned, since it is not turned with them.
const RESULT_LAYERS = ['crown', 'stump', 'abutment', 'peek', 'tibase'];

const LABELLED_TIP = '不勾：照上面的格子送 upper_stl_url、lower_stl_url，模型照樣判一次當檢查（放反時回 pair.swap）。'
  + '勾：用 inputs.scans 送、不說哪個是上顎，由 AI 判（檔名改成 scan1、scan2）。';
const STOP_TIP = 'on_uncertain=stop：上下顎沒把握時停在這段，只回上下顎和把握，不擺正、不判齒位。不勾＝continue（預設）：照最好的判斷做完，標 confident: false。';
const PREVIEW_TIP = '把口掃照這次的旋轉轉到 ezai 座標（門牙＝+Y、上方＝+Z）。兩顎都有時用整個病例共用的旋轉，只有一顎時用那份口掃自己的（下顎咬合面朝上）。'
  + '只轉畫面上的口掃；牙冠等結果先藏起來，按「還原座標」回來。';

const pctOf = row => Math.max(row.p_upper, 1 - row.p_upper);
const pct = p => (p >= 0.995 ? '>99%' : `${Math.round(p * 100)}%`);

/** The eztest slot each scan row came from: its label when sent labelled, else the order sent. */
const slotOf = (job, row) => (job.labelled ? row.arch : job.slots[row.input]);

/** The rotation to preview each slot with: the case's shared one when both arches are there. */
const previewRotations = (job, scene) => {
  const result = job.result;
  if (result.pair?.rotation?.matrix && scene.hasUpper && scene.hasLower) {
    return { upper: result.pair.rotation.matrix, lower: result.pair.rotation.matrix };
  }
  const out = {};
  for (const row of result.scans ?? []) if (row.rotation?.matrix) out[slotOf(job, row)] = row.rotation.matrix;
  return out;
};

const modelsText = models => Object.entries(models ?? {})
  .map(([name, value]) => `${name} ${typeof value === 'string' ? value : [...new Set(Object.values(value ?? {}))].join(' / ')}`)
  .join(' · ');

const timingText = job => {
  const t = job.view.timings ?? {};
  const queued = t.queued_s ?? 0;
  // The dispatcher's span, from the job's creation to its answer.
  const span = t.total_s ?? queued + (t.run_s ?? 0);
  return formatTimings([
    { label: 'S3 上傳', seconds: job.uploadSeconds, note: '瀏覽器 → 這台主機（台中）→ S3 東京，gzip 後' },
    { label: '分派器排隊', seconds: queued, note: job.view.where === 'cloud' ? '含雲端容器開機' : '' },
    {
      label: `${boxLabel(job.view.where)} 執行`,
      seconds: Math.max(0, span - queued),
      note: `${job.result.timing?.total_s != null ? `ezai-scan ${Number(job.result.timing.total_s).toFixed(2)} 秒；` : ''}含取檔、回報`,
    },
    { label: '送出與等待回應', seconds: Math.max(0, job.totalSeconds - job.uploadSeconds - span), note: '瀏覽器 ↔ 分派器' },
  ], job.totalSeconds);
};

/**
 * 「口掃 AI」: the AI dispatcher's scan modes (arch, orient, sites; api-v2 §10) on the scans in the
 * case's slots. The answers are shown, never applied by themselves: a swap waits for 上下對調, and
 * the AI's crown positions go to the crown job only through 「用勾選的位置做牙冠」, after a person
 * has looked (auto_accept is false until the calibration set passes).
 *
 * Props: scene (CaseScene snapshot), busy (the panel's own job), target (the panel's target key:
 * its route is used when it is a dispatcher one), onSwap(), onUseSites(fdis, targetKey).
 */
const ScanAiSection = ({ scene, busy, target, onSwap, onUseSites }) => {
  const [scanTarget, setScanTarget] = useState(() => (DISPATCH_TARGETS.includes(target) ? target : DISPATCH_TARGETS[0]));
  const [unlabelled, setUnlabelled] = useState(false);
  const [stopUnsure, setStopUnsure] = useState(false);
  const [running, setRunning] = useState(null);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState(null);
  const [job, setJob] = useState(null);
  const [health, setHealth] = useState(null);
  const [picked, setPicked] = useState([]);
  // The layers hidden while the scans are turned (null: not previewing).
  const [preview, setPreview] = useState(null);
  const site = PIPELINE_TARGETS[scanTarget];
  const has = { upper: scene.hasUpper, lower: scene.hasLower };
  const scanCount = Number(has.upper) + Number(has.lower);

  const endPreview = (hidden = preview) => {
    if (!hidden) return;
    CaseScene.resetScanMatrices();
    for (const key of hidden) if (CaseScene.meshes[key]) CaseScene.setVisible(key, true);
    setPreview(null);
    CaseScene.fitView();
  };

  // A replaced or swapped scan: the answer was about the old ones. A swap keeps the meshes, and a
  // turned mesh would carry its turn into the other slot.
  const seenRevision = useRef(scene.revision);
  useEffect(() => {
    if (scene.revision === seenRevision.current) return;
    seenRevision.current = scene.revision;
    if (preview) endPreview();
    setJob(null);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a replaced scan is the only trigger
  }, [scene.revision]);

  // The panel's own job resets the scans' matrices and shows its layers again.
  useEffect(() => {
    if (busy) setPreview(null);
  }, [busy]);

  const run = async mode => {
    endPreview();
    setRunning(mode);
    setError(null);
    setJob(null);
    setProgress('準備中…');
    try {
      const got = await runScanJob({
        route: site.route,
        mode,
        files: CaseScene.files,
        labelled: !unlabelled,
        onUncertain: stopUnsure ? 'stop' : 'continue',
        onStage: setProgress,
      });
      setJob(got);
      setPicked(crownSites(got.result.sites));
    } catch (runError) {
      setError(runError.message);
    } finally {
      setRunning(null);
    }
  };

  const startPreview = () => {
    const rotations = previewRotations(job, scene);
    for (const jaw of ['upper', 'lower']) CaseScene.setScanMatrix(jaw, rotations[jaw] ? rotationMatrix4(rotations[jaw]) : null);
    const hidden = RESULT_LAYERS.filter(key => CaseScene.meshes[key]?.visible);
    for (const key of hidden) CaseScene.setVisible(key, false);
    setPreview(hidden);
    CaseScene.fitView();
  };

  const checkHealth = async () => {
    setHealth({ ok: null, text: '檢查中…' });
    try {
      setHealth(summarizeDispatcher(await getDispatcherStatus(), 'scan', site.route));
    } catch (statusError) {
      setHealth({ ok: false, text: `${site.label} 無法使用：${statusError.message}` });
    }
  };

  const disabled = Boolean(running || busy);
  const result = job?.result;
  const pair = result?.pair;
  const swap = pair?.swap;
  // Sent unlabelled: does the AI put the scans the other way round from the slots?
  const slotsDisagree = Boolean(job && !job.labelled && pair && pair.upper != null && job.slots[pair.upper] !== 'upper');
  const rotations = job ? previewRotations(job, scene) : {};
  const canPreview = Object.keys(rotations).length > 0;
  const unsure = result && ((result.scans ?? []).some(row => row.confident === false) || pair?.confident === false);
  const warningRows = result?.warnings ?? [];

  const scanColumns = [
    {
      title: '口掃',
      key: 'slot',
      render: (_, row) => <Tooltip title={row.filename}>{JAW_NAME[slotOf(job, row)] ?? '?'}格</Tooltip>,
    },
    {
      title: '用的上下顎',
      key: 'arch',
      render: (_, row) => <>{JAW_NAME[row.arch] ?? row.arch} <Tag bordered={false} color={row.arch_source === 'model' ? 'purple' : 'default'}>
        {row.arch_source === 'model' ? 'AI 判的' : '你給的'}
      </Tag></>,
    },
    {
      title: <Tooltip title='模型自己的看法（p_upper、logit）；單份 |logit| ≥ 2 算有把握'>AI 看法</Tooltip>,
      key: 'ai',
      render: (_, row) => {
        const aiJaw = row.p_upper >= 0.5 ? 'upper' : 'lower';
        return <Tooltip title={`p_upper ${row.p_upper} · logit ${row.logit}`}>
          <Tag color={!row.confident ? 'gold' : aiJaw === row.arch ? 'green' : 'red'}>
            {JAW_NAME[aiJaw]} {pct(pctOf(row))}{row.confident ? '' : '（沒把握）'}
          </Tag>
        </Tooltip>;
      },
    },
  ];

  return <section className='panel-section'>
    <Collapse
      ghost
      size='small'
      items={[{
        key: 'scan-ai',
        label: <span className='section-title' style={{ marginBottom: 0 }}>
          <span className='step'>AI</span>口掃 AI（分派器）：判上下顎、擺正、判齒位
        </span>,
        children: <>
          <p className='panel-note'>
            經分派器測試站的「口掃 AI」（<code>mode</code>＝arch／orient／sites，跑在 CPU，約 1 秒）。
            結果只顯示、不會自己改動口掃或齒位：AI 判的值要先讓人確認。
          </p>
          <div className='target-row'>
            <Select
              value={scanTarget}
              onChange={value => { setScanTarget(value); setHealth(null); }}
              disabled={disabled}
              popupMatchSelectWidth={false}
              options={DISPATCH_TARGETS.map(key => ({
                value: key,
                label: <div className='target-option'><span>{PIPELINE_TARGETS[key].label}</span>
                  <span className='target-hint'>{PIPELINE_TARGETS[key].route === 'cloud' ? '只用雲端（CPU 容器）' : '自動分給嘉義、台中或雲端'}</span></div>,
              }))}
              labelRender={() => <span>{site.label}</span>}
            />
            <Button onClick={checkHealth} disabled={disabled}>檢查</Button>
          </div>
          {health && <div className={`health-line ${health.ok === false ? 'bad' : health.ok ? 'good' : ''}`}>{health.text}</div>}
          <div className='option-checks' style={{ margin: '8px 0' }}>
            <Tooltip title={LABELLED_TIP}>
              <Checkbox checked={unlabelled} onChange={e => setUnlabelled(e.target.checked)} disabled={disabled}>
                不告訴 AI 上下顎（inputs.scans）
              </Checkbox>
            </Tooltip>
            <Tooltip title={STOP_TIP}>
              <Checkbox checked={stopUnsure} onChange={e => setStopUnsure(e.target.checked)} disabled={disabled}>
                沒把握就停（on_uncertain=stop）
              </Checkbox>
            </Tooltip>
          </div>
          <div className='button-row'>
            {Object.entries(SCAN_MODES).map(([mode, entry]) => {
              const lacking = !scanCount ? '先放口掃' : entry.needsBoth && scanCount < 2 ? '要上下顎各一份' : null;
              return <Tooltip key={mode} title={lacking ?? entry.hint}>
                <Button onClick={() => run(mode)} loading={running === mode} disabled={disabled || Boolean(lacking)}>
                  {entry.label}
                </Button>
              </Tooltip>;
            })}
          </div>

          {running && <Alert className='section-alert' type='info' showIcon icon={<Spin size='small' />} message={progress || '處理中…'} />}
          {!running && error && <Alert className='section-alert' type='error' showIcon message='沒有完成'
            description={<pre className='plain-pre'>{error}</pre>} />}

          {!running && job && <div className='result-view'>
            <Alert
              type={warningRows.length || unsure || result.stopped_at ? 'warning' : 'success'}
              showIcon
              message={`${SCAN_MODES[job.mode].label}${result.stopped_at ? '：沒把握，停在上下顎' : ' 完成'} · 在 ${boxLabel(job.view.where)}`
                + `${job.view.attempts > 1 ? `（第 ${job.view.attempts} 次）` : ''} · ${job.totalSeconds.toFixed(1)} 秒`}
              description={<div className='result-meta'>
                <Tag>{job.labelled ? '照格子給上下顎' : '不給上下顎（AI 判）'}</Tag>
                {job.mode === 'sites' && result.sites && <>
                  <Tooltip title='整例的把握（sites_confidence）'><Tag>齒位把握 {Number(result.sites_confidence ?? 0).toFixed(2)}</Tag></Tooltip>
                  {result.full_arch && <Tag>{Object.entries(result.full_arch).map(([jaw, full]) => `${JAW_NAME[jaw]}${full ? '全口' : '局部'}`).join(' · ')}</Tag>}
                </>}
                <div className='job-id'>{modelsText(result.models)}</div>
              </div>}
            />

            <Table size='small' rowKey='input' pagination={false} columns={scanColumns} dataSource={result.scans ?? []} />
            {pair && <div className='panel-note' style={{ margin: 0 }}>
              配對：差距 {Number(pair.margin ?? 0).toFixed(1)}（≥ 3 算有把握）
              {' '}<Tag color={pair.confident ? 'green' : 'gold'} bordered={false}>{pair.confident ? '有把握' : '沒把握'}</Tag>
              {pair.same_jaw && <Tag color='red' bordered={false}>兩份都像{JAW_NAME[pair.same_jaw]}</Tag>}
            </div>}

            {swap && <Alert
              type='warning'
              showIcon
              message={swap.suggested ? 'AI 認為上下顎的檔案放反了（pair.swap）' : 'AI 覺得可能放反，但不確定（arch_swapped_unsure）'}
              description={<>
                {swap.suggested
                  ? '分派器和主機都不會自己對調：牙冠、margin 仍照你給的上下顎做。確定放反就按「上下對調」再重做。'
                  : '有口掃看起來面朝內（三角形方向反了），這種情況最容易騙過模型，請自己確認。'}
                <div className='button-row'><Button size='small' onClick={onSwap} disabled={disabled}>上下對調</Button></div>
              </>}
            />}
            {slotsDisagree && <Alert
              type={pair.confident ? 'warning' : 'info'}
              showIcon
              message='AI 判的上下顎和 eztest 放的格子相反'
              description={<>
                {pair.confident ? '按「上下對調」讓格子和 AI 一致。' : 'AI 也不太有把握，請自己確認。'}
                <div className='button-row'><Button size='small' onClick={onSwap} disabled={disabled}>上下對調</Button></div>
              </>}
            />}
            {warningRows.length > 0 && <ul className='warning-list'>
              {warningRows.map((warning, index) => <li key={index}>
                {typeof warning === 'string' ? warning : <><code>{warning.code}</code> {warning.message}</>}
              </li>)}
            </ul>}

            {canPreview && <div className='button-row'>
              <Tooltip title={PREVIEW_TIP}>
                {preview
                  ? <Button onClick={() => endPreview()} disabled={disabled}>還原座標</Button>
                  : <Button onClick={startPreview} disabled={disabled}>預覽擺正</Button>}
              </Tooltip>
            </div>}

            {job.mode === 'sites' && result.sites && <>
              <div className='sub-title'>AI 建議的齒位</div>
              <Alert
                type='info'
                showIcon
                message='auto_accept=false：AI 的齒位要先讓人確認'
                description='校正集還沒過硬目標（自動帶入錯誤率 ≤ 0.5%、帶入率 ≥ 80%），在那之前一律先確認。勾選要做牙冠的位置，再按下面的按鈕；植體、橋體等只列出來，分派器還不做。'
              />
              <SitesTable sites={result.sites} selected={picked} onSelect={setPicked} disabled={disabled} />
              <Button
                type='primary'
                block
                disabled={disabled || !picked.length}
                onClick={() => onUseSites(picked, scanTarget)}
              >
                {picked.length ? `用勾選的 ${picked.length} 個位置做牙冠（${picked.join('、')}）` : '勾選要做牙冠的位置'}
              </Button>
            </>}

            <Collapse
              size='small'
              className='timing-collapse'
              items={[
                { key: 't', label: '各階段時間', children: <pre className='flow-message'>{timingText(job)}</pre> },
                { key: 'raw', label: '原始結果（JSON）', children: <pre className='flow-message'>{JSON.stringify(result, null, 1)}</pre> },
              ]}
            />
          </div>}
        </>,
      }]}
    />
  </section>;
};

export default ScanAiSection;
