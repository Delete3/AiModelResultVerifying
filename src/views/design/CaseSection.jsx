/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { Alert, Button, Checkbox, Input, InputNumber, Tag, Tooltip, Upload } from 'antd';

import { pairOf } from '../../utils/function/JawSideApi';
import { SCAN_ACCEPT } from '../../utils/loader/loadGeometry';

const JAW_NAME = { upper: '上顎', lower: '下顎' };
const OTHER = { upper: 'lower', lower: 'upper' };
const fmt = s => (s == null ? '—' : `${s.toFixed(2)} 秒`);

/** The classifier's answer for one slot, as a tag: what it thinks, and whether that is this slot. */
const SideTag = ({ jaw, side }) => {
  if (!side) return null;
  if (side.pending) return <Tag>AI 判斷中…</Tag>;
  if (side.error) return <Tooltip title={side.error}><Tag>AI 判斷失敗</Tag></Tooltip>;
  const aiJaw = side.logit > 0 ? 'upper' : 'lower';
  const p = Math.max(side.pUpper, 1 - side.pUpper);
  const agrees = aiJaw === jaw;
  const color = !side.confident ? 'gold' : agrees ? 'green' : 'red';
  return <Tooltip title={`logit ${side.logit.toFixed(2)}（正＝上顎）。單看這個口掃，|logit| ≥ ${side.singleLogit} 才算有把握。`}>
    <Tag color={color}>{agrees ? 'AI：' : 'AI：像'}{JAW_NAME[aiJaw]} {p >= 0.995 ? '>99' : Math.round(p * 100)}%</Tag>
  </Tooltip>;
};

/**
 * The case: FDI, the arch scans, and what happens without the opposing arch. Shared by every
 * product of the 牙冠設計 tab; the case stays when the product changes.
 *
 * Scans arrive two ways: dropped together on the AI box, which asks the jaw service's test build
 * which is upper (onUploadSorted), or one per slot. Either way each scan carries the classifier's
 * answer (scene.upperSide / lowerSide), the two are read as a pair when both are there, and 上下對調
 * (onSwap) puts right what the AI or the person got wrong.
 *
 * Props: step, fdi, setFdi, allToothFdi / setAllToothFdi (null: not asked),
 * prepJaw, prepRole (the prep arch's tag: 備牙顎 or 植體位置所在顎), scene (CaseScene snapshot),
 * busy, onUpload(jaw) (an Upload beforeUpload), onUploadSorted(files), onSwap(), onRemove(jaw),
 * sorting (what the sorting is doing now, or null), sortInfo (the last sorting's browser timings),
 * scanError, ignoreOpposing / setIgnoreOpposing, noOpposing ({ message, description } shown without
 * the opposing arch), ignoreLabel (the checkbox's words), children (under the two slots: an implant's jig).
 */
const CaseSection = ({
  step, fdi, setFdi, allToothFdi, setAllToothFdi, prepJaw, prepRole, scene, busy, onUpload, onUploadSorted, onSwap,
  onRemove, sorting, sortInfo, scanError, ignoreOpposing, setIgnoreOpposing, noOpposing, ignoreLabel, children = null,
}) => {
  const has = { upper: scene.hasUpper, lower: scene.hasLower };
  const side = { upper: has.upper ? scene.upperSide : null, lower: has.lower ? scene.lowerSide : null };
  const opposingJaw = prepJaw === 'upper' ? 'lower' : prepJaw === 'lower' ? 'upper' : null;
  const hasPrep = Boolean(prepJaw && has[prepJaw]);
  const hasOpposing = Boolean(opposingJaw && has[opposingJaw]);
  const disabled = Boolean(busy);

  // antd calls beforeUpload once per file, each time with the whole batch: act on the first call.
  const pickSorted = (file, batch) => {
    if (file === batch[0]) onUploadSorted(batch);
    return false;
  };

  const swapButton = <Button size='small' onClick={onSwap} disabled={disabled}>上下對調</Button>;

  // What the classifier makes of the slots as they are now.
  const pair = pairOf(side.upper, side.lower);
  let verdict = null;
  if (pair) {
    const margin = pair.margin.toFixed(1);
    const needed = side.upper.pairMargin;
    if (pair.sameJaw) {
      verdict = {
        type: 'warning',
        message: `兩個口掃都像${JAW_NAME[pair.sameJaw]}`,
        description: '可能同一顎傳了兩次，或其中一個是咬合紀錄。請確認檔案。',
      };
    } else if (pair.swapped) {
      verdict = {
        type: 'warning',
        message: `AI 認為上下顎放反了（差距 ${margin}）`,
        description: pair.confident ? '按「上下對調」交換；確定現在的放法是對的就不用理會。' : `差距不到 ${needed}，AI 也不太有把握，請自己確認。`,
        swap: true,
      };
    } else if (!pair.confident) {
      verdict = {
        type: 'warning',
        message: `AI 沒把握（差距 ${margin}，${needed} 以上才算有把握）`,
        description: '請確認上下顎，不對就按「上下對調」。',
        swap: true,
      };
    } else {
      verdict = { type: 'good', message: `AI：上下顎放對了（差距 ${margin}）` };
    }
  } else {
    const jaw = ['upper', 'lower'].find(j => side[j]?.logit != null && !has[OTHER[j]]);
    const aiJaw = jaw && (side[jaw].logit > 0 ? 'upper' : 'lower');
    if (jaw && aiJaw !== jaw) {
      verdict = {
        type: 'warning',
        message: `AI 認為放在${JAW_NAME[jaw]}的口掃是${JAW_NAME[aiJaw]}`,
        description: side[jaw].confident ? `按「上下對調」移到${JAW_NAME[aiJaw]}。` : 'AI 不太有把握，請自己確認。',
        swap: true,
      };
    }
  }

  const scanSlot = jaw => {
    const isPrep = jaw === prepJaw;
    const role = !prepJaw ? '' : isPrep ? prepRole : '對咬顎';
    const fileName = jaw === 'upper' ? scene.upperName : scene.lowerName;
    return <div className={`scan-slot ${has[jaw] ? 'loaded' : ''} ${isPrep ? 'prep' : ''}`}>
      <div className='scan-slot-head'>
        <span>{JAW_NAME[jaw]}</span>
        {role && <Tag color={isPrep ? 'orange' : 'default'}>{role}</Tag>}
      </div>
      <Upload accept={SCAN_ACCEPT} showUploadList={false} beforeUpload={onUpload(jaw)} disabled={disabled}>
        <Button block size='small' type={has[jaw] ? 'default' : 'dashed'} disabled={disabled} title={fileName ?? `${JAW_NAME[jaw]}口掃：.stl、.ply 或 .tri`}>
          {fileName ?? '上傳 STL / PLY / TRI'}
        </Button>
      </Upload>
      {has[jaw] && <div className='scan-slot-foot'>
        <SideTag jaw={jaw} side={side[jaw]} />
        <Button size='small' type='link' danger disabled={disabled} onClick={() => onRemove(jaw)}>移除</Button>
      </div>}
    </div>;
  };

  return <section className='panel-section'>
    <div className='section-title'><span className='step'>{step}</span>病例</div>
    <div className='field-row'>
      <label>
        FDI
        <InputNumber min={11} max={48} value={fdi} onChange={setFdi} placeholder='例如 36' disabled={disabled} />
      </label>
      {setAllToothFdi && <label>
        <Tooltip title='這張單同一顎要做的牙全部填進來（含本顆）：隔壁那顆也要做時，兩顆牙冠各做到中間、不會重疊；AI 畫 margin 時也會參考。單顆可留白'>
          同顎要做的牙 FDI
        </Tooltip>
        <Input value={allToothFdi} onChange={e => setAllToothFdi(e.target.value)} placeholder='例如 14,15' disabled={disabled} />
      </label>}
    </div>
    <Upload.Dragger className='scan-sort-drop' accept={SCAN_ACCEPT} multiple showUploadList={false} beforeUpload={pickSorted} disabled={disabled}>
      <div className='scan-sort-text'>
        <b>{sorting ?? '放入口掃，AI 自動分上下顎'}</b>
        <span>拖進或點選一個或兩個檔（.stl / .ply / .tri）；也可以直接放進下面的上顎、下顎</span>
      </div>
    </Upload.Dragger>
    <div className='scan-slots'>
      {scanSlot('upper')}
      {scanSlot('lower')}
    </div>
    {children}
    <div className='scan-sort-row'>
      <Tooltip title='上顎、下顎的口掃互換（AI 或上傳時放錯了用）'>
        <Button size='small' onClick={onSwap} disabled={disabled || (!has.upper && !has.lower)}>⇅ 上下對調</Button>
      </Tooltip>
      {verdict?.type === 'good' && <span className='health-line good'>✓ {verdict.message}</span>}
      {sortInfo && <span className='health-line'>
        AI 分上下顎：準備 {fmt(sortInfo.prepare_s)}・上傳＋判斷 {fmt(sortInfo.request_s)}（{sortInfo.sent_mb.toFixed(1)} MB）
      </span>}
    </div>
    {verdict && verdict.type !== 'good' && <Alert
      className='section-alert'
      type={verdict.type}
      showIcon
      message={verdict.message}
      description={<>
        {verdict.description}
        {verdict.swap && <div className='scan-sort-action'>{swapButton}</div>}
      </>}
    />}
    {scanError && <Alert className='section-alert' type='error' showIcon message={scanError} />}
    {hasPrep && !hasOpposing && <Alert className='section-alert' type='info' showIcon {...noOpposing} />}
    {hasPrep && hasOpposing && <Checkbox checked={ignoreOpposing} onChange={e => setIgnoreOpposing(e.target.checked)} disabled={disabled}>
      {ignoreLabel}
    </Checkbox>}
  </section>;
};

export default CaseSection;
