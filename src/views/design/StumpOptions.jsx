/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { Button, InputNumber, Radio, Tooltip } from 'antd';

import {
  CROWN_TOP_RANGE, CROWN_WALL_RANGE, DEFAULT_CROWN_TOP, DEFAULT_CROWN_WALL, HEIGHT_REFS, LEAN_MODES,
  MESIAL_MODES, OUTPUT_MODES, TWIST_MODES, isAlone,
  CLEARANCE_RANGE, CUTBACK_RANGE, CUTBACK_STYLES, DEFAULT_CLEARANCE, DEFAULT_CUTBACK, DEFAULT_LINGUAL_MIN, DEFAULT_OCCLUSAL,
  DEFAULT_SHOULDER, DEFAULT_TIP_RADIUS, DEFAULT_TIP_RADIUS_ANTERIOR_CUTBACK, DEPTH_RANGE, GINGIVAL_SIDES, HEIGHT, cutbackHeight, LINGUAL_MIN_RANGE, LINGUAL_STYLES, NO_DEPTH,
  OCCLUSAL_RANGE, SHAPE_LABEL, SHOULDER_RANGE, TIP_RADIUS_RANGE, cutbackStyleFor, defaultClearance, defaultTipRadius, family, isLibrary, withShape,
  DEFAULT_ROUND_ANTERIOR, ROUND_MODES, ROUND_RANGE, defaultRound,
} from './stumpSpec';

const formatAxis = values => values.map(v => Number(v).toFixed(3)).join(', ');

const SHAPE_TIP = {
  virtual: '一般的虛擬支台齒：高度＝牙齦到對咬的距離減 1.5 mm（限制在 1.5–4.0 mm），錐度 8°。AIrDesign 的 PEEK 流程用的就是這個。',
  library: '形狀取自 EZCAD 支台齒資料庫；高度、傾斜、寬度用 101 trainingData 同一牙位真實支台齒的中位數，不超出 margin、離對咬至少 1.0 mm，沿 margin 縫進口掃（沒有縫隙）。',
  cutback: '先在資料庫支台齒上生成牙冠，再把牙冠往內縮一層牙冠的厚度，剩下的就是支台齒（EZCAD 從解剖形牙冠做 abutment 的做法）。高度由牙冠決定；空間不夠切不出來時改回資料庫支台齒並說明。',
};

const STYLE_TIP = {
  auto: '前牙（FDI x1–x3）用舊版：切端的形狀和牙冠外壁的切端比較一致；後牙用等比縮小。',
  scaled: '肩台與軸面和舊版一樣（軸面內縮、每邊往內傾 6°），咬合面改用牙冠自己的咬合面在平面上等比縮進來（高度不縮），再沿插入方向降下，牙尖和溝留在支台齒頂部。縮放比例寫在紀錄裡（植體常見 1.5–2.5 倍，自然牙約 1.2–1.6 倍）。',
  ring: '軸面從 margin 內縮（靠近 margin 的 2 mm 內逐漸收到肩台寬），咬合面沿插入方向內縮，軸面每邊往內傾 6°。不是等距內縮：margin 比牙冠窄很多時（植體），支台齒大半是錐面、牙尖會被切掉。',
};

const ROUND_TIP = {
  new: `切出的支台齒在網格化之前，橫切面做一次模糊（σ），凸的稜角往內收成圓角（轉 45° 的稜角約變成半徑 4σ），平面不動，肩台上 1 mm 內不受影響。預設前牙 ${DEFAULT_ROUND_ANTERIOR}、後牙 0（不圓潤）。`,
  old: '照 12-03 改之前的做法切，不圓潤（送 cutback_round_mm=0），用來和圓潤的比對。',
};

/**
 * The stump's controls: shape, size, and (library shapes) the insertion direction. For 「支台齒」
 * this is the result; for 「PEEK abut」 it is what the crown is built over.
 *
 * Props: spec / setSpec (stumpSpec.js; setSpec takes an updater), shapes (the shapes offered, the
 * first being the default), product ('stump' | 'peek', for the wording), busy, hasPrep, hasRing,
 * shownAxis (the arrow's axis, or null), onCaptureView, onLookAlong, finish (the target is
 * flagged `abutmentFinish`: Gingival Depth, tips, anterior lingual, the stump grown to the
 * antagonist), anterior (FDI x1-x3: the lingual option is only for these), round (the target is
 * flagged `cutbackRound`: the cutback's old/new switch and cutback_round_mm), byHeight (the target
 * is flagged `stumpHeight`: a cutback by the finished stump's height).
 */
const StumpOptions = ({
  spec, setSpec, shapes, product, busy, hasPrep, hasRing, shownAxis, onCaptureView, onLookAlong, finish = false, anterior = false,
  round = false, byHeight = false,
}) => {
  const set = patch => setSpec(prev => ({ ...prev, ...patch }));
  const cutback = spec.shape === 'cutback';
  const library = isLibrary(spec);
  const height = cutback && byHeight ? cutbackHeight(anterior) : HEIGHT[family(spec.shape)];
  const disabled = Boolean(busy);
  // mode=stump's library stump on a `finish` target grows to the antagonist.
  const grow = finish && product === 'stump' && spec.shape === 'library';
  const clearanceDefault = defaultClearance(spec, finish && product === 'stump');
  // 「只有支台齒」: outputs=stump, no crown (library shape, any target).
  const alone = product === 'stump' && isAlone(spec);
  // ... and then (2026-11-27) is built again inside the crown, unless 長到對咬 or the stump alone is chosen.
  const inCrown = grow && !alone && (spec.heightRef ?? 'crown') === 'crown';
  const depthSet = Object.values(spec.depth).some(v => Number(v) !== 0);
  // The cutback's rounding (cutback_round_mm): the old/new switch, and sigma under 'new'.
  const rounding = cutback && round;
  const roundNew = (spec.roundMode ?? 'new') === 'new';
  const roundDefault = defaultRound(anterior);
  // A cutback by its height (stump_height_mm): then no occlusal reduction. cutback_mm does nothing
  // on a posterior either way; an anterior's follows the height.
  const cutHeight = cutback && byHeight;
  const heightManual = spec.heightMode === 'manual' && (!cutback || cutHeight);

  return <>
    <Radio.Group
      className='option-radios'
      value={spec.shape}
      onChange={e => setSpec(prev => withShape(prev, e.target.value))}
      disabled={disabled}
      options={shapes.map(shape => ({
        value: shape,
        label: <Tooltip title={SHAPE_TIP[shape]}>{SHAPE_LABEL[shape]}{shape === shapes[0] ? '（預設）' : ''}</Tooltip>,
      }))}
    />
    {cutback && <Radio.Group
      className='option-radios'
      value={spec.cutbackStyle}
      onChange={e => set({
        cutbackStyle: e.target.value,
        cutbackMm: DEFAULT_CUTBACK[cutbackStyleFor({ cutbackStyle: e.target.value }, anterior)],
      })}
      disabled={disabled}
      options={CUTBACK_STYLES.map(({ value, label }) => ({
        value,
        label: <Tooltip title={STYLE_TIP[value]}>{label}</Tooltip>,
      }))}
    />}
    {rounding && <Radio.Group
      className='option-radios'
      value={spec.roundMode ?? 'new'}
      onChange={e => set({ roundMode: e.target.value })}
      disabled={disabled}
      options={ROUND_MODES.map(({ value, label }) => ({
        value,
        label: <Tooltip title={ROUND_TIP[value]}>軸面：{label}</Tooltip>,
      }))}
    />}
    {product === 'stump' && spec.shape === 'library' && <Radio.Group
      className='option-radios'
      value={spec.output ?? 'crown'}
      onChange={e => set({ output: e.target.value })}
      disabled={disabled}
      options={OUTPUT_MODES.map(({ value, label }) => ({ value, label: `輸出：${label}` }))}
    />}
    {grow && !alone && <Radio.Group
      className='option-radios'
      value={spec.heightRef ?? 'crown'}
      onChange={e => set({ heightRef: e.target.value })}
      disabled={disabled}
      options={HEIGHT_REFS.map(({ value, label }) => ({ value, label: `高度依據：${label}` }))}
    />}
    {!cutback && <Radio.Group
      className='option-radios'
      value={spec.heightMode}
      onChange={e => set({ heightMode: e.target.value })}
      disabled={disabled}
      options={[{ label: inCrown ? '自動高度（牙冠頂端下）' : grow ? '自動高度（長到對咬）' : library ? '自然高度' : '自動高度', value: 'auto' }, { label: '指定高度', value: 'manual' }]}
    />}
    {cutHeight && <Radio.Group
      className='option-radios'
      value={spec.heightMode}
      onChange={e => set({
        heightMode: e.target.value,
        // the library stump's starting height is low for an anterior
        ...(anterior && spec.height === HEIGHT.library.initial ? { height: height.initial } : {}),
      })}
      disabled={disabled}
      options={[{ label: '高度：由咬合面內縮決定（預設）', value: 'auto' }, { label: '指定高度', value: 'manual' }]}
    />}
    <div className='field-row'>
      {heightManual && <label>
        高度（mm）
        <InputNumber min={height.range[0]} max={height.range[1]} step={cutback ? 0.1 : 0.5} value={spec.height}
          onChange={v => set({ height: v ?? height.initial })} disabled={disabled} />
      </label>}
      {cutback && (!cutHeight || (anterior && !heightManual)) && <label>
        軸面內縮（mm）
        <InputNumber min={CUTBACK_RANGE[0]} max={CUTBACK_RANGE[1]} step={0.1} value={spec.cutbackMm}
          onChange={v => set({ cutbackMm: v ?? DEFAULT_CUTBACK[cutbackStyleFor(spec, anterior)] })} disabled={disabled} />
      </label>}
      {cutback && !(cutHeight && heightManual) && <label>
        咬合面內縮（mm）
        <InputNumber min={OCCLUSAL_RANGE[0]} max={OCCLUSAL_RANGE[1]} step={0.1} value={spec.occlusalMm}
          onChange={v => set({ occlusalMm: v ?? DEFAULT_OCCLUSAL })} disabled={disabled} />
      </label>}
      {rounding && roundNew && <label>
        圓潤 σ（mm）
        <InputNumber min={ROUND_RANGE[0]} max={ROUND_RANGE[1]} step={0.05} value={spec.roundMm ?? roundDefault}
          onChange={v => set({ roundMm: v })} disabled={disabled} />
      </label>}
      <label>
        肩台寬（mm）
        <InputNumber min={SHOULDER_RANGE[0]} max={SHOULDER_RANGE[1]} step={0.1} value={spec.shoulder}
          onChange={v => set({ shoulder: v ?? DEFAULT_SHOULDER[family(spec.shape)] })} disabled={disabled} />
      </label>
      {library && !cutback && <label>
        離對咬（mm）
        <InputNumber min={CLEARANCE_RANGE[0]} max={CLEARANCE_RANGE[1]} step={0.1} value={spec.clearance ?? clearanceDefault}
          onChange={v => set({ clearance: v ?? null })} disabled={disabled} />
      </label>}
      {inCrown && <label>
        牙冠頂端留（mm）
        <InputNumber min={CROWN_TOP_RANGE[0]} max={CROWN_TOP_RANGE[1]} step={0.1} value={spec.crownTop ?? DEFAULT_CROWN_TOP}
          onChange={v => set({ crownTop: v ?? DEFAULT_CROWN_TOP })} disabled={disabled} />
      </label>}
      {inCrown && <label>
        牙冠側壁最薄（mm）
        <InputNumber min={CROWN_WALL_RANGE[0]} max={CROWN_WALL_RANGE[1]} step={0.1} value={spec.crownWall ?? DEFAULT_CROWN_WALL}
          onChange={v => set({ crownWall: v ?? DEFAULT_CROWN_WALL })} disabled={disabled} />
      </label>}
    </div>
    {inCrown && spec.axisMode === 'natural' && <Radio.Group
      className='option-radios'
      value={spec.lean ?? 'auto'}
      onChange={e => set({ lean: e.target.value })}
      disabled={disabled}
      options={LEAN_MODES.map(({ value, label }) => ({ value, label: `跟著牙冠傾斜：${label}` }))}
    />}
    {inCrown && <Radio.Group
      className='option-radios'
      value={spec.twist ?? 'auto'}
      onChange={e => set({ twist: e.target.value })}
      disabled={disabled}
      options={TWIST_MODES.map(({ value, label }) => ({ value, label: `跟著牙冠轉切端：${label}` }))}
    />}
    {grow && <Radio.Group
      className='option-radios'
      value={spec.mesial ?? 'auto'}
      onChange={e => set({ mesial: e.target.value })}
      disabled={disabled}
      options={MESIAL_MODES.map(({ value, label }) => ({ value, label: `近遠心方向：${label}` }))}
    />}
    <p className='panel-note'>
      {spec.shape === 'virtual' && <>自動高度：牙齦到對咬的距離減 1.5 mm（1.5–4.0 mm）。牙齦到對咬不到 3 mm 時放不下牙冠，結果會標示。</>}
      {spec.shape === 'library' && !grow && <>自然高度＝同牙位真實支台齒的中位數；對咬太近時自動降低（不低於 2 mm），結果會標示。高度從 margin 平均高度量到頂端。</>}
      {grow && !inCrown && <>自動高度：先長到鄰牙高度減 1.5 mm（前牙減 3 mm，最高 8 mm），再壓到離對咬 {spec.clearance ?? clearanceDefault} mm；不低於 2 mm。指定高度：照指定做，離對咬不到這個距離時結果會警告。高度從 margin 平均高度量到頂端。</>}
      {inCrown && <>在牙冠裡長：先照舊長到離對咬 {spec.clearance ?? clearanceDefault} mm、在上面生成牙冠，再把支台齒在牙冠裡重長，頂端在牙冠外壁頂端下「牙冠頂端留」、側壁離牙冠外壁至少「牙冠側壁最薄」（後牙的咬合面也要留這麼多）；前牙的插入方向往牙冠的方向傾（最多 25°，離咬合方向最多 40°），沒有倒凹。牙冠裡沒有空間再長時維持原高度，紀錄會寫原因。指定高度：在牙冠裡長到指定高度。插入方向用指定或目前視角時不傾斜。跟著牙冠轉切端：前牙的支台齒繞插入方向轉，切端和牙冠切端同方向（最多 30°；牙冠頂端不是一條切端時不轉）。</>}
      {grow && <> 近遠心方向＝支台齒切端的走向（沒有牙冠時就是最後的方向）：鄰牙接觸點連線＝兩顆鄰牙最靠近這顆的點連線（和牙冠服務找鄰接的方法相同）；齒弓方向＝附近 16 mm 齒弓的主方向，側門牙在齒弓轉彎處會偏。</>}
      {alone && <> 只有支台齒：不生成牙冠外壁，回傳得比較快；{grow ? '支台齒長到對咬（上面的說明）。' : '支台齒用自然高度。'}</>}
      {cutback && (product === 'peek'
        ? <>牙冠照樣長在資料庫支台齒上（外壁和選「資料庫支台齒」相同），回傳的支台齒是這顆牙冠往內縮剩下的部分。</>
        : <>先用資料庫支台齒（自然高度、離對咬 {DEFAULT_CLEARANCE} mm）生成牙冠再往內縮；牙冠半透明畫在支台齒外面。</>)}
      {cutHeight && <> 指定高度（測試版）：修整後的支台齒，沿插入方向從 margin 平均高度量到頂端；主機自己找咬合面要降多少，做不到時給最接近的並說明。{anterior
        ? '前牙：牙冠照預設至少留 1.0 mm，要比預設高時才跟著減，最少 0.5 mm。'
        : '軸面內縮在後牙不用填：牙冠各處固定至少留 0.5 mm。'}生成之後可以在結果下面拉高度，不用重跑 AI。</>}
      {rounding && (roundNew
        ? <> 軸面圓潤（測試版）：σ 越大稜角越圓（0–{ROUND_RANGE[1]}，預設前牙 {DEFAULT_ROUND_ANTERIOR}、後牙 0；清空＝回預設{roundDefault === 0 ? '；這顆是後牙，預設不圓潤，要比對請填 σ' : ''}）。頂端會因此變低時，服務自動把切端切面往上補；薄的切端仍掉太多就把 σ 減半，紀錄會寫實際用的 σ。</>
        : <> 軸面不圓潤＝12-03 改之前的切法（送 0），和圓潤的比對用。</>)}
      {' '}選項的做法：把滑鼠移到選項上。
    </p>

    {library && <>
      <Radio.Group
        className='option-radios'
        value={spec.axisMode}
        onChange={e => set({ axisMode: e.target.value })}
        disabled={disabled}
        options={[
          { label: '插入方向：自然傾斜', value: 'natural' },
          { label: '目前視角', value: 'view' },
          { label: '指定（scan body）', value: 'manual' },
        ]}
      />
      {spec.axisMode === 'view' && <div className='button-row'>
        <Tooltip title='和 AIrDesign 的 insertion operation 一樣：把畫面轉到從插入方向看過去的角度（看不到倒凹）再按；插入方向＝相機視線的反方向。轉畫面不會自動更新，要再按一次。'>
          <Button size='small' type={spec.viewAxis ? 'default' : 'primary'} onClick={onCaptureView} disabled={disabled || !hasPrep}>
            設為目前視角
          </Button>
        </Tooltip>
        <span className='target-hint'>{spec.viewAxis ? `[${formatAxis(spec.viewAxis)}]` : '還沒設定'}</span>
      </div>}
      {spec.axisMode === 'manual' && <div className='field-row three'>
        {['x', 'y', 'z'].map((name, index) => <label key={name}>
          {name}
          <InputNumber step={0.1} value={spec.axis[index]} disabled={disabled}
            onChange={v => set({ axis: spec.axis.map((p, i) => (i === index ? (v ?? 0) : p)) })} />
        </label>)}
      </div>}
      {shownAxis && <div className='button-row'>
        <Button size='small' onClick={onLookAlong} disabled={!hasPrep || !hasRing}>從插入方向看</Button>
        {spec.axisMode === 'natural' && <span className='target-hint'>綠色箭頭：上次結果用的插入方向（自然傾斜{grow ? '，在牙冠裡長時往牙冠傾斜' : ''}）</span>}
      </div>}
      <p className='panel-note'>插入方向用口掃上傳時的座標（正負都可以）；離咬合方向超過 60° 服務會拒絕，超過 30° 會警告。</p>
    </>}

    {finish && <>
      <div className='sub-title'>齦下深度（Gingival Depth，測試版）</div>
      <div className='field-row'>
        {GINGIVAL_SIDES.map(([side, label]) => <label key={side}>
          {label}（mm）
          <InputNumber min={DEPTH_RANGE[0]} max={DEPTH_RANGE[1]} step={0.1} value={spec.depth[side]} disabled={disabled}
            onChange={v => set({ depth: { ...spec.depth, [side]: v ?? 0 } })} />
        </label>)}
      </div>
      {depthSet && <div className='button-row'>
        <Button size='small' onClick={() => set({ depth: { ...NO_DEPTH } })} disabled={disabled}>全部歸 0</Button>
      </div>}
      <p className='panel-note'>
        負值＝margin 沿插入方向往牙齦下移（0 到 −3 mm，預設 0 不動），四個方向之間依角度內插。口掃照舊沿畫的 margin（牙齦線）切；
        {product === 'peek' ? '牙冠外壁下緣' : '支台齒的肩台、牙冠下緣'}跟著往下，往上 2 mm 內漸漸接回，牙冠厚度不變。
        結果的藍綠色線＝降低後的 margin（在牙齦下，口掃調成半透明才看得到）。
      </p>
    </>}

    {finish && product === 'stump' && <>
      <div className='sub-title'>支台齒修整（測試版）</div>
      <div className='field-row'>
        <label>
          尖端最小圓角半徑（mm）
          <InputNumber min={TIP_RADIUS_RANGE[0]} max={TIP_RADIUS_RANGE[1]} step={0.1} value={spec.tipRadius ?? defaultTipRadius(spec, anterior)} disabled={disabled}
            onChange={v => set({ tipRadius: v })} />
        </label>
        {anterior && spec.lingual === 'straight' && <label>
          舌側牙冠最薄（mm）
          <InputNumber min={LINGUAL_MIN_RANGE[0]} max={LINGUAL_MIN_RANGE[1]} step={0.1} value={spec.lingualMin} disabled={disabled}
            onChange={v => set({ lingualMin: v ?? DEFAULT_LINGUAL_MIN })} />
        </label>}
      </div>
      {anterior && <Radio.Group
        className='option-radios'
        value={spec.lingual}
        onChange={e => set({ lingual: e.target.value })}
        disabled={disabled}
        options={LINGUAL_STYLES.map(({ value, label }) => ({ value, label: `前牙舌側：${label}` }))}
      />}
      <p className='panel-note'>
        尖端：比這個半徑尖的稜角、牙尖修圓（預設 {DEFAULT_TIP_RADIUS} mm，前牙 cutback {DEFAULT_TIP_RADIUS_ANTERIOR_CUTBACK} mm；0＝不修；清空＝回預設）；只削不補，後牙不改成平頂，前牙兩角保留但變圓。
        {anterior
          ? <>前牙舌側：拉直＝把內凹的舌側補成直的或微凸，但牙冠在那裡不薄於「舌側牙冠最薄」（預設 {DEFAULT_LINGUAL_MIN} mm）。</>
          : <>前牙舌側的選項只對前牙（FDI x1–x3）出現。</>}
      </p>
    </>}
  </>;
};

export default StumpOptions;
