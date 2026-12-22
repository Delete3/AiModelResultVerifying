/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { Alert, Button, Radio, Tag, Tooltip, Upload } from 'antd';

import { pairOf } from '../../utils/function/JawSideApi';
import { FDI_PALETTE, JAWS, JAW_NAME, ORTHO_SCAN_FORMATS } from '../../utils/function/ortho/orthoScan';
import { useCaseScene } from '../../utils/tool/useStores';

const ACCEPT = ORTHO_SCAN_FORMATS.map(f => `.${f}`).join(',');
const other = jaw => (jaw === 'upper' ? 'lower' : 'upper');

/** What the upper/lower classifier says of one scan, against the slot it is in. */
const SideTag = ({ jaw, side }) => {
  if (!side) return null;
  if (side.pending) return <Tag>判斷上下顎中…</Tag>;
  if (side.error) return <Tooltip title={side.error}><Tag>沒有檢查上下顎</Tag></Tooltip>;
  const says = side.logit > 0 ? 'upper' : 'lower';
  if (!side.confident) return <Tooltip title='AI 對這份口掃沒有把握，請自己確認'><Tag>上下顎請自己確認</Tag></Tooltip>;
  return says === jaw ? <Tag color='green'>AI：{JAW_NAME[says]} ✓</Tag> : <Tag color='red'>AI：這是{JAW_NAME[says]}</Tag>;
};

/** The slots look wrong: { text, fix } or null. `fix` is what the button does (swap the two slots). */
const sideProblem = (scans, sides) => {
  const [upper, lower] = JAWS.map(jaw => (scans[jaw] ? sides[scans[jaw].id] : null));
  if (scans.upper && scans.lower) {
    const pair = pairOf(upper, lower);
    if (pair?.sameJaw) return { text: `兩份口掃看起來都是${JAW_NAME[pair.sameJaw]}，請確認有沒有選錯檔案。` };
    if (pair?.swapped && pair.confident) return { text: '上下顎好像放反了：AI 判斷上顎那一格是下顎、下顎那一格是上顎。放反時編號整排都會錯。', fix: '上下顎對調' };
    return null;
  }
  for (const [jaw, side] of [['upper', upper], ['lower', lower]]) {
    if (side?.confident && (side.logit > 0) !== (jaw === 'upper')) {
      return { text: `這份口掃看起來是${JAW_NAME[other(jaw)]}，卻放在${JAW_NAME[jaw]}那一格。放錯時編號整排都會錯。`, fix: `移到${JAW_NAME[other(jaw)]}` };
    }
  }
  return null;
};

/**
 * Step 0 of the AI分牙・排牙 tab: the two scans (one is enough), or a zip of crowns already apart.
 *   mode 'scans' | 'crowns'; scans { upper, lower } (orthoScan.readScan's); sides { scan id: classifier's answer }
 *   crowns { file, info: readCrownsZip's } | null; error: why the file just picked was not taken
 */
const ScanSection = ({ mode, onMode, scans, sides, reading, onPick, onRemove, onSwap, onTakeCase, onClear, crowns, onPickCrowns, error, busy }) => {
  const caseScene = useCaseScene();
  const caseReady = Boolean(caseScene.hasUpper || caseScene.hasLower);
  const loaded = JAWS.filter(jaw => scans[jaw]);
  const problem = mode === 'scans' ? sideProblem(scans, sides) : null;
  return <section className='panel-section'>
    <div className='section-title'><span className='step'>1</span>{mode === 'crowns' ? '分開的牙冠' : '口掃'}
      <Radio.Group size='small' className='ortho-mode' value={mode} disabled={busy} onChange={e => onMode(e.target.value)}>
        <Radio.Button value='scans'>口掃</Radio.Button>
        <Tooltip title='手上已經是一顆一顆分開的牙冠：不用分牙，直接排牙'><Radio.Button value='crowns'>牙冠 zip</Radio.Button></Tooltip>
      </Radio.Group>
    </div>
    {mode === 'crowns' ? <>
      <p className='panel-note'>
        一個 zip，每顆牙一個檔，檔名是牙位：<code>11.stl</code>、<code>upper/11.stl</code>、<code>tooth_11.ply</code>（STL、PLY、OBJ、TRI，可加 .gz）。
        單位 mm，不要帶牙根；兩顎都有時要在咬合位置。只有一顎的封閉牙冠，要在「排牙」的進階選項指定座標系。
      </p>
      <Upload accept='.zip' showUploadList={false} beforeUpload={onPickCrowns} disabled={busy}>
        <Button block size='small' type={crowns ? 'primary' : 'default'} title={crowns?.file.name}>
          {crowns ? `${crowns.file.name}（${(crowns.file.size / 1048576).toFixed(1)} MB）` : '選擇牙冠 zip'}
        </Button>
      </Upload>
      {crowns && <>
        {JAWS.filter(jaw => crowns.info.teeth[jaw].length).map(jaw => <div key={jaw} className='health-line'>
          <b>{JAW_NAME[jaw]}</b> {crowns.info.teeth[jaw].length} 顆：{crowns.info.teeth[jaw].map(t => <span key={t.fdi} className='ortho-fdi'>
            <span className='fdi-swatch' style={{ background: FDI_PALETTE[t.fdi] }} />{t.fdi}
          </span>)}
        </div>)}
        {crowns.info.ignored.length > 0 && <div className='health-line'>略過（不是網格檔）：{crowns.info.ignored.join('、')}</div>}
        {crowns.info.notes.map(n => <div key={n} className='health-line'>{n}</div>)}
        {crowns.info.problems.map(p => <div key={p} className='health-line bad'>{p}</div>)}
      </>}
    </> : <>
      <div className='scan-slots'>
        {JAWS.map(jaw => <div key={jaw} className='scan-slot'>
          <div className='scan-slot-head'>
            {JAW_NAME[jaw]}
            {scans[jaw] && <Button size='small' type='link' disabled={busy} onClick={() => onRemove(jaw)}>移除</Button>}
          </div>
          <Upload accept={ACCEPT} showUploadList={false} beforeUpload={onPick(jaw)} disabled={busy}>
            <Button block size='small' loading={reading === jaw} type={scans[jaw] ? 'primary' : 'default'} title={scans[jaw]?.name}>
              {scans[jaw]?.name ?? '選擇檔案'}
            </Button>
          </Upload>
          {scans[jaw] && <div className='scan-slot-foot'><SideTag jaw={jaw} side={sides[scans[jaw].id]} /></div>}
          {scans[jaw]?.note && <div className='health-line bad'>{scans[jaw].note}</div>}
        </div>)}
      </div>
      {problem && <Alert className='section-alert' type='warning' showIcon message={problem.text}
        action={problem.fix && <Button size='small' type='primary' disabled={busy} onClick={onSwap}>{problem.fix}</Button>} />}
      {loaded.length === 1 && <div className='health-line'>
        只有{JAW_NAME[loaded[0]]}也可以：每一步都只做這一顎，排牙不考慮咬合。
      </div>}
      <div className='button-row'>
        <Tooltip title={caseReady ? [caseScene.upperName, caseScene.lowerName].filter(Boolean).join(' + ') : '「牙冠設計」分頁還沒有載入口掃'}>
          <Button size='small' disabled={busy || !caseReady} onClick={onTakeCase}>用「牙冠設計」的口掃</Button>
        </Tooltip>
        <Button size='small' disabled={busy || !loaded.length} onClick={onSwap}>上下顎對調</Button>
        <Button size='small' disabled={busy || !loaded.length} onClick={onClear}>全部清除</Button>
      </div>
    </>}
    {error && <Alert className='section-alert' type='error' showIcon message={error} />}
  </section>;
};

export default ScanSection;
