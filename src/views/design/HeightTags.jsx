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
 * How tall the stump came out, finished (`final`: ezai-pipeline feature/stump-height, 2026-12-22), over
 * the margin's mean height and over its highest point, and how near the height asked. Nothing from
 * a pipeline without it.
 *
 * Props: record (manifest.stump), before (another record to compare with in the tooltip, or none).
 */
const HeightTags = ({ record, before = null }) => {
  if (!record?.final) return null;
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
