/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import LowerPartSection, { fmt, wallTag } from '../stump/LowerPartSection';

// A rim vertex moved further than this to straighten the rim means the shell's rim was not
// much of a rim (the broken FDI 47 shell needed 4.2 mm).
const RIM_MOVE_WARN_MM = 0.5;

// An axis this far from the occlusal direction is unusual for a crown; said, not refused.
const AXIS_TILT_WARN_DEG = 30;

// margin close to the interface's rim, or the bone avoidance collar's top (smoothLoft ROOM_FULL_MM):
// how much of the way round the outward offset was cut, or the part below the margin bent toward a
// straight line; a margin below the rim cannot be met smoothly
const roomNote = smooth => {
  if (!smooth || !(smooth.room_reduced_columns > 0 || smooth.room_bent_columns > 0)) return null;
  const span = columns => Math.round((columns / smooth.columns) * 360);
  const parts = [];
  if (smooth.room_reduced_columns > 0) parts.push(`外擴在 ${span(smooth.room_reduced_columns)}° 範圍減少`);
  if (smooth.room_bent_columns > 0) parts.push(`穿齦段在 ${span(smooth.room_bent_columns)}° 範圍拉直`);
  const least = smooth.room_least_mm < 0
    ? `margin 比介面邊緣低 ${fmt(-smooth.room_least_mm)} mm（植體放深一點，或 bone avoidance 小一點）`
    : `margin 離介面邊緣最近 ${fmt(smooth.room_least_mm)} mm`;
  return `${least}：${parts.join('、')}`;
};

/**
 * The last step of PEEK abut on the 牙冠設計 tab: the PEEK crown's lower part, built in this browser from the
 * outer shell the service returned, with a smoother loft than AIrDesign's (smoothLoft.js; AIrDesign's
 * own, AbutmentLoft.js, only when it cannot build). The implant stands on the job's insertion
 * axis, the occlusal direction or one given here, under the margin's centre (no scan body
 * here), and the titanium base is either a generic placeholder or a part from
 * the implant library when this instance has one. Every change rebuilds it; a change to the
 * implant position re-fits the shell too. The layout is LowerPartSection.jsx's, the same as 「支台齒」
 * step 6.
 *
 * Props: LowerPartSection's common ones, and result (the job, for the file names).
 */
const PeekLowerSection = ({ result, ...common }) => {
  const { state } = common;
  const record = state?.record;
  const ifCut = state && !state.cavity ? '若挖孔：' : '';
  const shell = state?.shell;
  const smooth = record?.smooth;
  const fileBase = result?.fileName?.replace('pipeline_crown', '%s').replace(/\.ply$/, '.stl') ?? '%s.stl';

  return <LowerPartSection
    {...common}
    id='peek'
    title='PEEK 下半部'
    help={<>
      pipeline 只回外壁，下半部在瀏覽器建置：從 margin 上方 0.8 mm 起重新放樣到鈦基座介面（新版），接合處與底部比較平順；下緣往平順的輪廓靠，可能偏離 margin 約 0.2–0.3 mm。
      新版建不出來時才改用 airdental 的 <code>AbutmentLoft.js</code>（AIrDesign 原版：外壁下緣對齊 margin 再放樣），會出現橘色標籤。
      改這裡的參數會自動重建，不必再送 pipeline；改植體位置要重新對齊外壁，多 0.3–1 秒。
    </>}
    partName='PEEK 牙冠'
    baseTitle='鈦基座'
    cavityLabel='在 PEEK 上挖出鈦基座的孔'
    axisNote='自動＝支台齒的插入方向（資料庫、cutback 支台齒才有），通用虛擬支台齒沒有，就用咬合方向。'
    radialNote='外擴時，從穿齦段鼓起處以弧線接到牙冠外壁（兩端相切，像一條有彈性的條子），margin 附近的外壁跟著往外補，輪廓不在 margin 凹一圈；margin 那一圈會跟著往外移。'
    walls={[wallTag(record?.min_wall_mm, `${ifCut}鈦基座穿出 PEEK`, `${ifCut}最薄`)]}
    notes={[roomNote(smooth)]}
    warnings={shell && shell.rim_max_move_mm > RIM_MOVE_WARN_MM
      ? [`外壁下緣很不規則（為了讓它繞軸單向，有點被移動了 ${fmt(shell.rim_max_move_mm)} mm），外壁可能破損，請檢查。`] : []}
    axisWarnDeg={AXIS_TILT_WARN_DEG}
    prepareName='外壁'
    meta={record ? [
      `介面直徑 ${fmt(record.stitched_rim_mm)} mm${smooth ? ` · 下緣離 margin 最多 ${fmt(smooth.margin_off_mm)} mm` : ''}`,
      smooth?.waist_fill_mm > 0
        && `${smooth.waist_bow_mm > 0 ? '弧線' : '直線'}接外壁：最多補 ${fmt(smooth.waist_fill_mm)} mm，補到 margin 上方 ${fmt(smooth.waist_fill_top_mm, 1)} mm`,
      shell && `外壁整理：合併 ${shell.merged} 點、移除 ${shell.dropped + shell.peeled} 面`
        + (shell.rim_backtracks > 0 ? `；下緣 ${shell.rim_backtracks} 處逆行，轉正 ${shell.rim_moved} 點（最多 ${fmt(shell.rim_max_move_mm, 3)} mm）` : ''),
    ] : []}
    downloads={[
      ['下載 PEEK 牙冠（STL）', state?.solid, fileBase.replace('%s', 'peek_crown')],
      ['下載鈦基座（STL）', state?.tibase, fileBase.replace('%s', 'tibase')],
    ]}
    emptyNote='先生成一次牙冠外壁；之後改這裡的參數會自動重建，不必再送 pipeline。'
  />;
};

export default PeekLowerSection;
