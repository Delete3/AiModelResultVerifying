/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { Tag, Tooltip } from 'antd';

// Why a cut-back stump is not as tall as asked (stump.height_asked.limited).
const LIMIT_NAME = {
  tallest: '牙冠容不下更高：這是最高',
  lowest: '這顆牙冠不能再切更低：這是最低',
  not_cut: '牙冠太矮切不出來：這是資料庫支台齒的高度',
};
// As the service: more than this off the height asked is warned about.
const OFF_MM = 0.1;

const mm = value => Number(value).toFixed(2);

/**
 * Where the finished stump's top stands, from a pipeline that measures it from the highest points
 * (`height_from` margin_top: ezai-pipeline feature/stump-top, 2026-12-30): under the crown's and over
 * the margin's, and how near the one asked for.
 */
const TopTags = ({ record, before }) => {
  const { height_asked: height, occlusal_asked: occlusal, final } = record;
  const asked = height ?? occlusal;
  const off = asked != null && Math.abs(asked.off_mm) > OFF_MM;
  const said = one => (one ? `（要求 ${one.asked_mm}）` : '');
  const was = before?.final;
  return <>
    {final.below_crown_top_mm != null && <Tooltip title={'cutback_occlusal_mm：牙冠最高點到修整後支台齒頂端，沿插入方向。'
      + (was?.below_crown_top_mm != null ? `AI 結果：${mm(was.below_crown_top_mm)} mm。` : '')}>
      <Tag color={off && occlusal ? 'orange' : 'gold'}>牙冠最高點下 {mm(final.below_crown_top_mm)} mm{said(occlusal)}</Tag>
    </Tooltip>}
    <Tooltip title={`stump_height_mm：margin 最高點到修整後支台齒頂端，沿插入方向。從 margin 平均高度量是 ${mm(final.height_mm)} mm。`
      + (was ? `AI 結果：${mm(was.height_above_margin_top_mm)} mm。` : '')}>
      <Tag color={off && height ? 'orange' : 'gold'}>margin 最高點上 {mm(final.height_above_margin_top_mm)} mm{said(height)}</Tag>
    </Tooltip>
    {off && <Tag color='orange'>{LIMIT_NAME[asked.limited] ?? '只能做到這麼接近'}</Tag>}
  </>;
};

/**
 * How tall the stump came out, finished (`final`: ezai-pipeline feature/stump-height, 2026-12-22), over
 * the margin's mean height and over its highest point, and how near the height asked. Nothing from
 * a pipeline without it.
 *
 * Props: record (manifest.stump), before (another record to compare with in the tooltip, or none).
 */
const HeightTags = ({ record, before = null }) => {
  if (!record?.final) return null;
  if (record.height_from === 'margin_top') return <TopTags record={record} before={before} />;
  const asked = record.height_asked;
  const off = asked != null && Math.abs(asked.off_mm) > OFF_MM;
  return <>
    <Tooltip title={'修整後的支台齒，沿插入方向量。高度：margin 平均高度到頂端；核心高度：margin 最高點到頂端（airdental 面板的算法）。'
      + (before?.final ? `AI 結果：高度 ${mm(before.final.height_mm)} mm。` : '')}>
      <Tag color={off ? 'orange' : 'gold'}>
        支台齒高度 {mm(record.final.height_mm)} mm{asked ? `（要求 ${asked.asked_mm}）` : ''} · 核心高度 {mm(record.final.height_above_margin_top_mm)} mm
      </Tag>
    </Tooltip>
    {off && <Tag color='orange'>{LIMIT_NAME[asked.limited] ?? '只能做到這麼接近'}</Tag>}
  </>;
};

export default HeightTags;
