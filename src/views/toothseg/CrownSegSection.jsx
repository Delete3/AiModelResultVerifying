/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { Alert, Button, Tag, Tooltip } from 'antd';

import { boxLabel } from '../../utils/function/DispatcherApi';

const JAW_NAME = { upper: '上顎', lower: '下顎' };
const METHOD_NAME = { toothroot: 'ToothRoot', crownseg: 'AI 牙冠分離' };
const fmtSeconds = s => (s == null ? '—' : `${s.toFixed(1)} 秒`);
const mb = bytes => (bytes / 1048576).toFixed(1);

/**
 * What the second method (AI 牙冠分離, CrownSegApi.js) answered, and, once ToothRoot has segmented
 * the same scans too, the two side by side: the numbers each found and the crown areas.
 *   run        runCrownSeg's result, or null
 *   toothRoot  { crowns: { jaw: [{ fdi, area_mm2 }] }, seconds } of the same scans, or null
 *   shown      which of the two is in the 3D view; onShow(method) changes it
 */
const CrownSegSection = ({ run, toothRoot, shown, onShow, onDownload, downloading, palette }) => {
  if (!run) return null;
  const both = Boolean(toothRoot);
  const { seconds } = run;
  return <section className='panel-section'>
    <div className='section-title'>AI 牙冠分離的結果</div>
    <div className='toothseg-timing'>
      <Tag color='geekblue'>{boxLabel(run.view.where)}</Tag>
      <Tooltip title='瀏覽器先把 STL 重複的頂點合併再壓縮（面和順序都不變），檔案比較小'>
        <Tag>上傳 {fmtSeconds(seconds.upload)}（{mb(run.sentBytes)} MB，原檔 {mb(run.rawBytes)} MB）</Tag>
      </Tooltip>
      <Tooltip title='從送單到拿到答案；括號是主機上真正計算的時間'>
        <Tag color='blue'>分牙 {fmtSeconds(seconds.job)}（計算 {fmtSeconds(seconds.service)}）</Tag>
      </Tooltip>
      <Tag>結果 {(run.resultBytes / 1024).toFixed(0)} KB</Tag>
      <Tag color='green'>總共 {fmtSeconds(seconds.total)}</Tag>
    </div>
    {run.warnings.length > 0 && <Alert className='section-alert' type='warning' showIcon message={
      <ul className='warning-list'>{run.warnings.map(w => <li key={w}>{w}</li>)}</ul>
    } />}
    {both && <div className='button-grid'>
      {['toothroot', 'crownseg'].map(method => <Button key={method} size='small' type={shown === method ? 'primary' : 'default'} onClick={() => onShow(method)}>
        畫面顯示：{METHOD_NAME[method]}
      </Button>)}
    </div>}
    <div className='toothseg-summary'>
      {['upper', 'lower'].map(jaw => {
        const mine = run.jaws[jaw];
        if (!mine) return null;
        const teeth = new Map(mine.teeth.filter(t => t.fdi < 254).map(t => [t.fdi, t]));
        const other = new Map((toothRoot?.crowns?.[jaw] ?? []).map(c => [c.fdi, c]));
        const all = [...new Set([...teeth.keys(), ...other.keys()])].sort((a, b) => a - b);
        const extra = mine.teeth.length - teeth.size;
        const differ = both ? all.filter(fdi => teeth.has(fdi) !== other.has(fdi)) : [];
        return <div key={jaw} className='toothseg-jaw'>
          <div className='toothseg-jaw-head'>
            <b>{JAW_NAME[jaw]}</b>
            <span>{teeth.size} 顆</span>
            {extra > 0 && <Tooltip title='看起來是牙齒，但排不進這一顎的牙位（畫面上深灰色）'><Tag color='orange'>{extra} 塊沒有編號</Tag></Tooltip>}
            {both && (differ.length
              ? <Tag color='orange'>兩種方法編號不同：{differ.join('、')}</Tag>
              : <Tag color='green'>兩種方法找到的牙位相同</Tag>)}
          </div>
          <table className='toothseg-table'>
            <thead><tr>
              <th>FDI</th>
              <th title='AI 牙冠分離切出的牙冠面積'>{both ? 'AI 牙冠分離 mm²' : '牙冠 mm²'}</th>
              {both && <th>ToothRoot mm²</th>}
              <th />
            </tr></thead>
            <tbody>{all.map(fdi => {
              const t = teeth.get(fdi);
              const o = other.get(fdi);
              return <tr key={fdi} className={both && !(t && o) ? 'bad' : ''}>
                <td><span className='fdi-swatch' style={{ background: palette[fdi] ?? '#ccc' }} />{fdi}</td>
                <td>{t ? t.area_mm2.toFixed(0) : '沒有'}</td>
                {both && <td>{o ? o.area_mm2.toFixed(0) : '沒有'}</td>}
                <td>{t?.unsure && <Tooltip title='另一種編號的分數很接近（常見於拔過小臼齒、少一顆門牙的牙弓），請檢查'><Tag color='orange'>編號請檢查</Tag></Tooltip>}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>;
      })}
    </div>
    <div className='button-row'>
      <Button size='small' loading={downloading} onClick={onDownload}>下載每顆牙的 STL（zip）</Button>
    </div>
    <div className='health-line'>模型 {run.model} · Job {run.view.id}</div>
  </section>;
};

export default CrownSegSection;
