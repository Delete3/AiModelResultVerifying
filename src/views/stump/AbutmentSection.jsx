/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { ABUTMENT_DEFAULTS } from '../peek/peekParams';
import LowerPartSection, { fmt, wallTag } from './LowerPartSection';

/**
 * The last step of 「支台齒」 on the 牙冠設計 tab: a custom abutment, built in this browser from the job's
 * stump the way EZCAD's abutment design builds one -- the stump down to the margin, the
 * emergence lofted from the margin to the implant interface (smoothLoft.js from the stump's
 * rim; AIrDesign's AbutmentLoft.js only when it cannot build), the interface stitched on (abutmentBuilder.js). The
 * implant's axis and position are chosen as on the PEEK step: by
 * default the stump's insertion axis, under the margin's centre, the depth from the scan's
 * soft-tissue tunnel. Every change rebuilds it. The layout is LowerPartSection.jsx's.
 *
 * The implant can be moved here three ways (ImplantAdjustBlock.jsx, useImplantAdjust.js): its values with + / − buttons,
 * dragging it on screen, and its axis set to the camera's view. It moves on screen at once; the
 * abutment is rebuilt when the values settle (after a drag, when it ends).
 *
 * Props: LowerPartSection's common ones, and result (the job, for the file names).
 */
const AbutmentSection = ({ result, ...common }) => {
  const { state } = common;
  const record = state?.record;
  const ifCut = state && !state.cavity ? '若挖孔：' : '';
  const smooth = record?.smooth;
  const fileBase = result ? `FDI${result.manifest?.fdi ?? ''}_${result.jobId}` : 'abutment';

  return <LowerPartSection
    {...common}
    id='abutment'
    title='客製化支台齒'
    help={<>
      照 EZCAD 的 abutment design：上半部（上面生成的支台齒，到 margin 的肩台為止）→ 穿齦段 → 縫到植體 interface，成為一個實體。
      從支台齒的邊往下放樣，和 PEEK abut 的新版同一套（支台齒的邊不切開、不移動，只沿邊抹平約 0.03 mm 的鋸齒）；新版建不出來時才改用 airdental 的 <code>AbutmentLoft.js</code>（AIrDesign 原版），會出現橘色標籤。
      改這裡的參數會自動重建，不必再送 pipeline；改支台齒的插入方向要重新生成支台齒。
    </>}
    partName='支台齒'
    baseTitle='Interface'
    baseNote={<>
      1-Piece：直接接在植體上（鈦客製化支台齒，預設）；2-Piece：黏在鈦基座上（interface 是鈦基座的孔）。
      2-Piece 的鈦基座煙囪在支台齒裡要有孔（和螺絲通道同一個，這裡沒做），支台齒比牙冠小，煙囪常會從側面穿出，結果會標示出來。
    </>}
    cavityLabel='在支台齒上挖出鈦基座的孔'
    axisNote='自動＝支台齒的插入方向（第 4 步：自然傾斜、目前視角或指定）。'
    defaults={ABUTMENT_DEFAULTS}
    autoInset
    radialNote={<>
      只動 margin 下方（支台齒的 margin 上方是肩台，沒有外壁可以順接）。
      <br />自動內縮（預設）：每一側各自縮到側面是直的，至少內縮 0.3 mm；margin 比介面寬越多的那一側縮越多。取消勾選就用下面的拉桿，整圈一樣多。
      <br />哪一側再縮會比介面細，那一側就停在那裡。
    </>}
    walls={[
      wallTag(record?.min_wall_mm, `${ifCut}介面穿出支台齒`, `${ifCut}介面周圍最薄`),
      wallTag(record?.chimney_wall_mm, '鈦基座煙囪穿出支台齒', '煙囪周圍最薄'),
    ]}
    notes={[
      smooth?.auto_inset && `自動內縮：各側 ${fmt(smooth.auto_inset.least_mm)}–${fmt(smooth.auto_inset.most_mm)} mm`,
      state?.autoInset && record?.loft_fallback && 'AIrDesign 原版放樣沒有自動內縮，改成整圈內縮 0.3 mm。',
      smooth?.inward_least_mm != null && `內縮最少的一側只縮 ${fmt(Math.abs(smooth.inward_least_mm))} mm（再縮會比介面細）`,
    ]}
    prepareName='支台齒'
    meta={record ? [
      `縫合處直徑 ${fmt(record.stitched_rim_mm)} mm`,
      smooth && `支台齒的邊離 margin 最多 ${fmt(smooth.margin_off_mm)} mm（抹平移動 ${fmt(smooth.j_move_mm, 3)} mm）`,
    ] : []}
    downloads={[
      ['下載客製化支台齒（STL）', state?.solid, `custom_abutment_${fileBase}.stl`],
      ['下載鈦基座（STL）', state?.tibase, `tibase_${fileBase}.stl`],
    ]}
    emptyNote='先生成一次支台齒；之後改這裡的參數會自動重建，不必再送 pipeline。'
  />;
};

export default AbutmentSection;
