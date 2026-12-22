/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { Button, Tag } from 'antd';

import { METHOD_NAME } from '../../utils/function/ortho/orthoFlow';
import { FDI_PALETTE, JAWS, JAW_NAME } from '../../utils/function/ortho/orthoScan';
import { fmt } from './orthoText';

/**
 * The segmentations of the same scans side by side, once two methods have made one: the numbers each
 * found, the crown areas (measured here from the labels, the same way for all) and the seconds.
 *   segs { method: segmentation }, shown: the one in the 3D view, onShow(method)
 */
const CompareSection = ({ segs, shown, onShow, disabled }) => {
  const methods = Object.keys(segs);
  if (methods.length < 2) return null;
  return <section className='panel-section'>
    <div className='section-title'>分牙方法比較</div>
    <div className='ortho-until'>
      <span>畫面顯示</span>
      {methods.map(m => <Button key={m} size='small' type={shown === m ? 'primary' : 'default'} disabled={disabled} onClick={() => onShow(m)}>{METHOD_NAME[m]}</Button>)}
    </div>
    <table className='toothseg-table ortho-compare'>
      <thead><tr><th /><th />{methods.map(m => <th key={m}>{METHOD_NAME[m]}</th>)}</tr></thead>
      <tbody>
        <tr><td colSpan={2}>主機計算</td>{methods.map(m => <td key={m}>{fmt(segs[m].seconds)}</td>)}</tr>
        <tr><td colSpan={2}>牙齒數</td>{methods.map(m => <td key={m}>{JAWS.filter(jaw => segs[m].teeth[jaw]).map(jaw => segs[m].teeth[jaw].length).join('＋')}</td>)}</tr>
      </tbody>
    </table>
    {JAWS.map(jaw => {
      const teeth = methods.map(m => new Map((segs[m].teeth[jaw] ?? []).map(t => [t.fdi, t])));
      const all = [...new Set(teeth.flatMap(t => [...t.keys()]))].sort((a, b) => a - b);
      if (!all.length) return null;
      const differ = all.filter(fdi => teeth.some(t => !t.has(fdi)));
      return <div key={jaw} className='toothseg-jaw'>
        <div className='toothseg-jaw-head'>
          <b>{JAW_NAME[jaw]}</b>
          {differ.length ? <Tag color='orange'>找到的牙位不同：{differ.join('、')}</Tag> : <Tag color='green'>找到的牙位相同</Tag>}
        </div>
        <table className='toothseg-table ortho-compare'>
          <thead><tr><th>mm²</th><th />{methods.map(m => <th key={m}>{METHOD_NAME[m]}</th>)}</tr></thead>
          <tbody>{all.map(fdi => <tr key={fdi} className={differ.includes(fdi) ? 'bad' : ''}>
            <td><span className='fdi-swatch' style={{ background: FDI_PALETTE[fdi] }} />{fdi}</td><td />
            {teeth.map((t, i) => <td key={methods[i]}>{t.has(fdi) ? t.get(fdi).area_mm2.toFixed(0) : '沒有'}</td>)}
          </tr>)}</tbody>
        </table>
      </div>;
    })}
  </section>;
};

export default CompareSection;
