/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Collapse, Spin, Table, Tag, Tooltip } from 'antd';

import CaseScene from '../../utils/function/CaseScene';
import { boxLabel } from '../../utils/function/DispatcherApi';
import { CROWN_MODELS } from '../../utils/function/EzaiPipelineApi';
import { formatTimings } from '../../utils/function/formatTimings';
import { crownSites, productLabel } from '../../utils/function/ScanAiApi';
import { downloadBlob, useCaseScene } from '../../utils/tool/useStores';
import SitesTable from './SitesTable';

const JAW_NAME = { upper: '上顎', lower: '下顎' };
const STATUS = { succeeded: ['green', '完成'], failed: ['red', '失敗'], deadline: ['red', '超時'] };
const STOPPED = { arch: '上下顎沒把握', sites: 'AI 判的齒位要先確認' };

const timingText = result => {
  const t = result.view.timings ?? {};
  const queued = t.queued_s ?? 0;
  // The dispatcher's span, from the job's creation to its zip in S3.
  const span = t.total_s ?? queued + (t.run_s ?? 0);
  const pipeline = result.crowns.map(crown => (crown.manifest?.timings_ms?.total_ms ?? 0) / 1000).filter(Boolean);
  return formatTimings([
    { label: 'S3 上傳', seconds: result.uploadSeconds, note: '瀏覽器 → 這台主機（台中）→ S3 東京，gzip 後' },
    { label: '分派器排隊', seconds: queued, note: result.view.where === 'cloud' ? '含雲端容器開機' : '' },
    {
      label: `${boxLabel(result.view.where)} 執行`,
      seconds: Math.max(0, span - queued),
      note: `${pipeline.length ? `每顆 pipeline ${pipeline.map(s => s.toFixed(1)).join('、')} 秒（測試站一次 1 顆）；` : ''}含取檔、結果放上 S3`,
    },
    { label: '取回、合併與顯示', seconds: Math.max(0, result.totalSeconds - result.uploadSeconds - span), note: '含瀏覽器等分派器回報' },
  ], result.totalSeconds);
};

/**
 * The result of a several-crowns job, or of one that let the AI choose the sites (api-v2 §11): the
 * crowns drawn as one in the crown slot, a row per crown, the AI's sites when it chose them.
 *
 * Props: running, progress, error, result (runCrownsJob's), siteLabel, onUseSites(fdis) (put the
 * AI's crown positions in 「多顆」 for a person to check and send again).
 */
const CrownsResultView = ({ running, progress, error, result, siteLabel, onUseSites }) => {
  const scene = useCaseScene();
  const [picked, setPicked] = useState([]);
  useEffect(() => setPicked(crownSites(result?.summary?.sites)), [result]);
  if (!running && !error && !result) return null;

  const summary = result?.summary ?? null;
  const crowns = result?.crowns ?? [];
  const made = crowns.filter(crown => crown.blob);
  const failed = crowns.filter(crown => crown.status !== 'succeeded');
  const warnings = summary?.warnings ?? result?.view?.warnings ?? [];
  const fromModel = summary?.fdi_source === 'model';
  const crownModel = crowns.map(crown => crown.manifest?.backends?.crown?.model).find(Boolean);
  const warningsOf = fdi => warnings.filter(w => String(w).startsWith(`fdi ${fdi}:`)).map(w => String(w).slice(`fdi ${fdi}:`.length).trim());

  const columns = [
    { title: 'FDI', dataIndex: 'fdi', width: 52 },
    { title: '顎', dataIndex: 'arch', width: 52, render: arch => JAW_NAME[arch] ?? arch },
    {
      title: '狀態',
      key: 'status',
      render: (_, crown) => {
        const [color, label] = STATUS[crown.status] ?? ['default', crown.status];
        const notes = warningsOf(crown.fdi);
        const model = crown.manifest?.backends?.crown?.model;
        return <>
          <Tag color={color} bordered={false}>{label}</Tag>
          {model && model !== 'default' && <Tag color='geekblue' bordered={false}>{CROWN_MODELS[model]?.label ?? model}</Tag>}
          {crown.error && <div className='panel-note' style={{ margin: 0 }}>{crown.error}</div>}
          {notes.length > 0 && <Tooltip title={notes.join('\n')}><Tag color='gold' bordered={false}>{notes.length} 個警告</Tag></Tooltip>}
        </>;
      },
    },
    {
      title: '',
      key: 'download',
      width: 64,
      render: (_, crown) => crown.blob && <Button size='small' onClick={() => downloadBlob(crown.blob, `crown_FDI${crown.fdi}_dispatcher-${result.view.where}.ply`)}>PLY</Button>,
    },
  ];

  return <div className='result-view'>
    {running && <Alert type='info' showIcon icon={<Spin size='small' />} message={progress || '處理中…'} />}
    {!running && error && <Alert type='error' showIcon message='沒有完成' description={<pre className='plain-pre'>{error}</pre>} />}

    {!running && result && <>
      <Alert
        type={summary?.stopped_at ? 'info' : failed.length || warnings.length ? 'warning' : 'success'}
        showIcon
        message={summary?.stopped_at
          ? `停在「${STOPPED[summary.stopped_at] ?? summary.stopped_at}」，沒有做牙冠（on_uncertain=stop）`
          : `牙冠已生成 ${made.length} 顆${failed.length ? `，${failed.length} 顆沒做成` : ''} · ${siteLabel}`}
        description={<div className='result-meta'>
          <Tag color={fromModel ? 'purple' : 'default'}>{fromModel ? 'AI 判的齒位' : `照你給的齒位（${(result.fdisAsked ?? []).join('、')}）`}</Tag>
          <Tooltip title={`分派器 job ${result.view.id} · route=${result.route}`}>
            <Tag color='blue'>在 {boxLabel(result.view.where)} {made.length ? '生成' : '執行'}{result.view.attempts > 1 ? `（第 ${result.view.attempts} 次）` : ''}</Tag>
          </Tooltip>
          {!result.labelled && <Tag>不給上下顎（AI 判）</Tag>}
          {crownModel && crownModel !== 'default' && <Tag color='geekblue'>{CROWN_MODELS[crownModel]?.label ?? crownModel}</Tag>}
          {(summary?.arch ?? []).filter(row => row.arch_source === 'model').map(row => <Tooltip key={row.input} title={`${row.filename ?? ''} p_upper ${row.p_upper}`}>
            <Tag color={row.confident ? 'default' : 'gold'}>{JAW_NAME[result.slots[row.input]]}格 → AI：{JAW_NAME[row.arch]}{row.confident ? '' : '（沒把握）'}</Tag>
          </Tooltip>)}
          <div className='job-id'>Job {result.view.id} · {result.totalSeconds.toFixed(1)} 秒</div>
        </div>}
      />

      {made.length > 0 && scene.hasCrown && <div className='button-row'>
        <Checkbox checked={scene.visible.crown} onChange={e => CaseScene.setVisible('crown', e.target.checked)}>顯示牙冠</Checkbox>
        <Checkbox checked={scene.crownTranslucent} disabled={!scene.visible.crown}
          onChange={e => CaseScene.setCrownTranslucent(e.target.checked)}>牙冠半透明</Checkbox>
      </div>}

      {crowns.length > 0 && <Table size='small' rowKey='fdi' pagination={false} columns={columns} dataSource={crowns} />}

      {fromModel && <>
        <div className='sub-title'>AI 建議的齒位{summary.sites_confidence != null ? `（把握 ${Number(summary.sites_confidence).toFixed(2)}）` : ''}</div>
        <Alert
          type='info'
          showIcon
          message='auto_accept=false：AI 的齒位要先讓人確認'
          description={(summary.not_made ?? []).length
            ? `只做牙冠；${summary.not_made.map(x => `${productLabel(x.product)} ${x.fdi}`).join('、')} 只列出來，還不做。`
            : '確認或修改後，可以把勾選的位置放進「多顆」再送一次。'}
        />
        <SitesTable sites={summary.sites} selected={picked} onSelect={setPicked} disabled={Boolean(running)} />
        <Button block disabled={Boolean(running) || !picked.length} onClick={() => onUseSites(picked)}>
          {picked.length ? `把勾選的 ${picked.length} 個位置放進「多顆」（${picked.join('、')}）` : '勾選要做牙冠的位置'}
        </Button>
      </>}

      {warnings.length > 0 && <ul className='warning-list'>
        {warnings.map((warning, index) => <li key={index}>{String(warning)}</li>)}
      </ul>}

      <div className='button-row'>
        {result.merged && <Button type='primary' onClick={() => downloadBlob(result.merged, `crowns_FDI${made.map(c => c.fdi).join('-')}_dispatcher-${result.view.where}.ply`)}>
          下載全部牙冠（一個 PLY）
        </Button>}
        <Button onClick={() => downloadBlob(result.archive, `dispatcher-${result.view.id}.zip`)}>下載完整結果 ZIP</Button>
      </div>

      <Collapse
        size='small'
        className='timing-collapse'
        items={[
          { key: 't', label: '各階段時間', children: <pre className='flow-message'>{timingText(result)}</pre> },
          ...(summary ? [{ key: 'raw', label: 'crowns.json', children: <pre className='flow-message'>{JSON.stringify(summary, null, 1)}</pre> }] : []),
        ]}
      />
    </>}
  </div>;
};

export default CrownsResultView;
