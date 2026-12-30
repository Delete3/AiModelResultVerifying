/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { Button, Checkbox, InputNumber, Radio, Segmented, Tooltip } from 'antd';

import { HelpTitle, OptionLine, PanelGroup } from './PanelGroup';
import {
  CROWN_TOP_RANGE, CROWN_WALL_RANGE, DEFAULT_CROWN_TOP, DEFAULT_CROWN_WALL, HEIGHT_REFS, LEAN_MODES,
  MESIAL_MODES, TWIST_MODES, isAlone,
  CLEARANCE_RANGE, CUTBACK_RANGE, CUTBACK_STYLES, DEFAULT_CLEARANCE, DEFAULT_CUTBACK, DEFAULT_LINGUAL_MIN, DEFAULT_OCCLUSAL,
  DEFAULT_SHOULDER, DEFAULT_TIP_RADIUS, DEFAULT_TIP_RADIUS_ANTERIOR_CUTBACK, DEPTH_RANGE, GINGIVAL_SIDES, HEIGHT, cutbackHeight, heightModeOf, isUnderCrown, topHeight, LINGUAL_MIN_RANGE, LINGUAL_STYLES, NO_DEPTH,
  OCCLUSAL_RANGE, SHOULDER_RANGE, TIP_RADIUS_RANGE, cutbackStyleFor, defaultClearance, defaultTipRadius, family, isLibrary, withShape,
  DEFAULT_ROUND_ANTERIOR, ROUND_MODES, ROUND_RANGE, defaultRound,
} from './stumpSpec';

const formatAxis = values => values.map(v => Number(v).toFixed(3)).join(', ');

const SHAPE_SHORT = { virtual: '通用虛擬', library: '資料庫', cutback: 'Cutback' };

const SHAPE_TIP = {
  virtual: '一般的虛擬支台齒：高度＝牙齦到對咬的距離減 1.5 mm（限制在 1.5–4.0 mm），錐度 8°。AIrDesign 的 PEEK 流程用的就是這個。',
  library: '形狀取自 EZCAD 支台齒資料庫；高度、傾斜、寬度從 101 trainingData 同一牙位真實支台齒的中位數開始，不超出 margin，沿 margin 縫進口掃（沒有縫隙）。',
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

const LEAN_TIP = '前牙的插入方向往牙冠的方向傾（最多 25°，離咬合方向最多 40°），沒有倒凹。插入方向用指定或目前視角時不傾斜。';
const TWIST_TIP = '前牙的支台齒繞插入方向轉，切端和牙冠切端同方向（最多 30°；牙冠頂端不是一條切端時不轉）。';
const MESIAL_TIP = '近遠心方向＝支台齒切端的走向（沒有牙冠時就是最後的方向）。鄰牙接觸點連線＝兩顆鄰牙最靠近這顆的點連線（和牙冠服務找鄰接的方法相同）；齒弓方向＝附近 16 mm 齒弓的主方向，側門牙在齒弓轉彎處會偏。';

/**
 * The stump's controls: shape, size, and (library shapes) the insertion direction. For 「支台齒」
 * this is the result; for 「PEEK abut」 it is what the crown is built over. Shape, height, sizes and
 * the insertion direction are in view; the rest is under 「進階設定」, whose line names what was changed.
 *
 * Props: title (the heading over the controls), spec / setSpec (stumpSpec.js; setSpec takes an updater),
 * shapes (the shapes offered, the first being the default), product ('stump' | 'peek', for the
 * wording), busy, hasPrep, hasRing, shownAxis (the arrow's axis, or null), onCaptureView,
 * onLookAlong, finish (the target is flagged `abutmentFinish`: the fields for Gingival Depth, tips
 * and the anterior lingual), inCrownOptions (flagged `inCrownOptions`: the fields for growing inside
 * the crown), anterior (FDI x1-x3: the lingual option is only
 * for these), round (the target is flagged `cutbackRound`: the cutback's old/new switch and
 * cutback_round_mm), byHeight (the target is flagged `stumpHeight`: a cutback by the finished
 * stump's height), top (the target is flagged `stumpTop`, 「支台齒」 only: both stumps' top from the
 * crown's highest point down or from the margin's up).
 */
const StumpOptions = ({
  title, spec, setSpec, shapes, product, busy, hasPrep, hasRing, shownAxis, onCaptureView, onLookAlong, finish = false, inCrownOptions = false,
  anterior = false,
  round = false, byHeight = false, top = false,
}) => {
  const set = patch => setSpec(prev => ({ ...prev, ...patch }));
  const cutback = spec.shape === 'cutback';
  const library = isLibrary(spec);
  const height = top ? topHeight(anterior) : cutback && byHeight ? cutbackHeight(anterior) : HEIGHT[family(spec.shape)];
  const heightMode = heightModeOf(spec, top);
  const underCrown = isUnderCrown(spec, top);
  const disabled = Boolean(busy);
  // mode=stump's library stump grows to the antagonist, on every pipeline since 2026-12-02; the
  // fields that steer it are only offered on an `inCrownOptions` target.
  const grow = product === 'stump' && spec.shape === 'library';
  const clearanceDefault = defaultClearance(spec, product === 'stump');
  // 「只要支台齒」: outputs=stump, no crown (library shape, any target).
  const alone = product === 'stump' && isAlone(spec);
  // ... and then (2026-11-27) is built again inside the crown, unless 長到對咬 or the stump alone is chosen.
  // The top placed under the crown's needs the crown, the stump alone wanted or not.
  const inCrown = grow && (underCrown || (!alone && (!inCrownOptions || (spec.heightRef ?? 'crown') === 'crown')));
  const depthSet = Object.values(spec.depth).some(v => Number(v) !== 0);
  // The cutback's rounding (cutback_round_mm): the old/new switch, and sigma under 'new'.
  const rounding = cutback && round;
  const roundNew = (spec.roundMode ?? 'new') === 'new';
  const roundDefault = defaultRound(anterior);
  // A cutback by its height (stump_height_mm): then no occlusal reduction. cutback_mm does nothing
  // on a posterior either way; an anterior's follows the height.
  const cutHeight = cutback && byHeight;
  const heightManual = heightMode === 'manual' && (!cutback || cutHeight);

  const number = (label, value, range, onChange, step = 0.1) => <label key={label}>
    {label}（mm）
    <InputNumber min={range[0]} max={range[1]} step={step} value={value} onChange={onChange} disabled={disabled} />
  </label>;
  const choice = (label, tip, value, modes, onChange) => <OptionLine label={tip ? <Tooltip title={tip}>{label}</Tooltip> : label}>
    <Radio.Group value={value} onChange={e => onChange(e.target.value)} disabled={disabled} options={modes} />
  </OptionLine>;

  // What 「進階設定」 holds for this shape on this target, and which of it is off its default.
  const growFields = inCrownOptions && grow;
  const hasAdvanced = cutback || growFields || finish;
  const changed = [
    cutback && spec.cutbackStyle !== 'auto' && '切法',
    rounding && !roundNew && '不圓潤',
    rounding && roundNew && spec.roundMm != null && spec.roundMm !== roundDefault && '圓潤',
    growFields && !alone && !inCrown && '高度依據',
    growFields && inCrown && !underCrown && spec.crownTop !== DEFAULT_CROWN_TOP && '牙冠頂端留',
    growFields && inCrown && spec.crownWall !== DEFAULT_CROWN_WALL && '側壁最薄',
    growFields && inCrown && spec.axisMode === 'natural' && (spec.lean ?? 'auto') !== 'auto' && '傾斜',
    growFields && inCrown && (spec.twist ?? 'auto') !== 'auto' && '轉切端',
    growFields && (spec.mesial ?? 'auto') !== 'auto' && '近遠心方向',
    finish && depthSet && '齦下深度',
    finish && product === 'stump' && spec.tipRadius != null && spec.tipRadius !== defaultTipRadius(spec, anterior) && '尖端圓角',
    finish && product === 'stump' && anterior && spec.lingual !== 'straight' && '前牙舌側',
    finish && product === 'stump' && anterior && spec.lingual === 'straight' && spec.lingualMin !== DEFAULT_LINGUAL_MIN && '舌側最薄',
  ].filter(Boolean);

  const autoHeight = inCrown ? '自動（在牙冠裡長）' : grow ? '自動（長到對咬）' : library ? '自然高度' : '自動';

  return <>
    <HelpTitle title={title}>
      <p>{SHAPE_TIP[spec.shape]}</p>
      {spec.shape === 'virtual' && <p>自動高度：牙齦到對咬的距離減 1.5 mm（1.5–4.0 mm）。牙齦到對咬不到 3 mm 時放不下牙冠，結果會標示。</p>}
      {spec.shape === 'library' && !grow && <p>自然高度＝同牙位真實支台齒的中位數；對咬太近時自動降低（不低於 2 mm），結果會標示。高度從 margin 平均高度量到頂端。</p>}
      {grow && !inCrown && <p>自動高度：先長到鄰牙高度減 1.5 mm（前牙減 3 mm，最高 8 mm），再壓到離對咬 {spec.clearance ?? clearanceDefault} mm；不低於 2 mm。指定高度：照指定做，離對咬不到這個距離時結果會警告。高度從 margin 平均高度量到頂端。</p>}
      {top && <p>高度有三種設法（兩種支台齒相同，都沿插入方向、量修整完的支台齒）：自動；「從牙冠最高點往下」＝支台齒頂端在牙冠最高點下幾 mm；「從 margin 最高點往上」＝支台齒頂端在 margin 最高點上幾 mm（和 airdental 面板的核心高度相同）。{cutback
        ? '牙冠各處至少留 0.5 mm，放不下時給最接近的並說明。自動＝牙冠咬合面切掉 1.8 mm。'
        : '資料庫支台齒照指定的做，牙冠容不下時會警告：後牙離牙冠頂太近時，頂面可能穿出牙冠的窩溝。從牙冠最高點量時，就算只要支台齒也會先生成牙冠，所以比較慢。'}</p>}
      {inCrown && !underCrown && <p>自動高度：先長到離對咬 {spec.clearance ?? clearanceDefault} mm、在上面生成牙冠，再把支台齒在牙冠裡重長，頂端在牙冠外壁頂端下「牙冠頂端留」（預設 {DEFAULT_CROWN_TOP} mm）、側壁離牙冠外壁至少「牙冠側壁最薄」（預設 {DEFAULT_CROWN_WALL} mm；後牙的咬合面也要留這麼多）。牙冠裡沒有空間再長時維持原高度，紀錄會寫原因。{top ? '' : '指定高度：在牙冠裡長到指定高度。'}</p>}
      {alone && <p>只要支台齒：不生成牙冠外壁，回傳得比較快；支台齒長到對咬（上面的說明）。</p>}
      {cutback && <p>{product === 'peek'
        ? '牙冠照樣長在資料庫支台齒上（外壁和選「資料庫」相同），回傳的支台齒是這顆牙冠往內縮剩下的部分。'
        : `先用資料庫支台齒（自然高度、離對咬 ${DEFAULT_CLEARANCE} mm）生成牙冠再往內縮；牙冠半透明畫在支台齒外面。`}</p>}
      {cutHeight && !top && <p>指定高度：修整後的支台齒，沿插入方向從 margin 平均高度量到頂端；主機自己找咬合面要降多少，做不到時給最接近的並說明。{anterior
        ? '前牙：牙冠照預設至少留 1.0 mm，要比預設高時才跟著減，最少 0.5 mm。'
        : '軸面內縮在後牙不用填：牙冠各處固定至少留 0.5 mm。'}生成之後可以在結果下面拉高度，不用重跑 AI。</p>}
      {library && <p>插入方向用口掃上傳時的座標（正負都可以）；離咬合方向超過 60° 服務會拒絕，超過 30° 會警告。目前視角和 AIrDesign 的 insertion operation 一樣：把畫面轉到從插入方向看過去的角度（看不到倒凹）再按「設為目前視角」；轉畫面不會自動更新，要再按一次。</p>}
      <p>把滑鼠移到選項上，會顯示那個選項的做法。</p>
    </HelpTitle>

    <Segmented
      block
      className='shape-picker'
      value={spec.shape}
      onChange={shape => setSpec(prev => withShape(prev, shape))}
      disabled={disabled}
      options={shapes.map(shape => ({
        value: shape,
        label: <Tooltip title={SHAPE_TIP[shape]}>{SHAPE_SHORT[shape]}{shape === shapes[0] ? '（預設）' : ''}</Tooltip>,
      }))}
    />

    {top && <OptionLine label='高度'>
      <Radio.Group
        value={heightMode}
        onChange={e => set({
          heightMode: e.target.value,
          // the number the other targets start from is over the margin's mean height
          ...(spec.height === HEIGHT.library.initial ? { height: height.initial } : {}),
        })}
        disabled={disabled}
        options={[
          { label: cutback ? '自動（咬合面切 1.8）' : autoHeight, value: 'auto' },
          { label: <Tooltip title='cutback_occlusal_mm：支台齒頂端在牙冠最高點下幾 mm（沿插入方向）'>從牙冠最高點往下</Tooltip>, value: 'crown' },
          { label: <Tooltip title='stump_height_mm：支台齒頂端在 margin 最高點上幾 mm（沿插入方向）'>從 margin 最高點往上</Tooltip>, value: 'manual' },
        ]}
      />
      {underCrown && <><InputNumber size='small' min={OCCLUSAL_RANGE[0]} max={OCCLUSAL_RANGE[1]} step={0.1} value={spec.occlusalMm}
        onChange={v => set({ occlusalMm: v ?? DEFAULT_OCCLUSAL })} disabled={disabled} /> mm</>}
      {heightManual && <><InputNumber size='small' min={height.range[0]} max={height.range[1]} step={0.1} value={spec.height}
        onChange={v => set({ height: v ?? height.initial })} disabled={disabled} /> mm</>}
    </OptionLine>}
    {!top && !cutback && <OptionLine label='高度'>
      <Radio.Group
        value={heightMode}
        onChange={e => set({ heightMode: e.target.value })}
        disabled={disabled}
        options={[{ label: autoHeight, value: 'auto' }, { label: '指定', value: 'manual' }]}
      />
      {heightManual && <><InputNumber size='small' min={height.range[0]} max={height.range[1]} step={0.5} value={spec.height}
        onChange={v => set({ height: v ?? height.initial })} disabled={disabled} /> mm</>}
    </OptionLine>}
    {!top && cutHeight && <OptionLine label='高度'>
      <Radio.Group
        value={heightMode}
        onChange={e => set({
          heightMode: e.target.value,
          // the library stump's starting height is low for an anterior
          ...(anterior && spec.height === HEIGHT.library.initial ? { height: height.initial } : {}),
        })}
        disabled={disabled}
        options={[{ label: '由咬合面內縮決定', value: 'auto' }, { label: '指定', value: 'manual' }]}
      />
      {heightManual && <><InputNumber size='small' min={height.range[0]} max={height.range[1]} step={0.1} value={spec.height}
        onChange={v => set({ height: v ?? height.initial })} disabled={disabled} /> mm</>}
    </OptionLine>}

    {library && <OptionLine label='插入方向'>
      <Radio.Group
        value={spec.axisMode}
        onChange={e => set({ axisMode: e.target.value })}
        disabled={disabled}
        options={[
          { label: '自然傾斜', value: 'natural' },
          { label: '目前視角', value: 'view' },
          { label: <Tooltip title='輸入 scan body 的方向'>指定 x, y, z</Tooltip>, value: 'manual' },
        ]}
      />
      {spec.axisMode === 'view' && <>
        <Button size='small' type={spec.viewAxis ? 'default' : 'primary'} onClick={onCaptureView} disabled={disabled || !hasPrep}>
          設為目前視角
        </Button>
        <span className='target-hint'>{spec.viewAxis ? `[${formatAxis(spec.viewAxis)}]` : '還沒設定'}</span>
      </>}
      {spec.axisMode === 'manual' && ['x', 'y', 'z'].map((name, index) => <InputNumber
        key={name}
        size='small'
        prefix={name}
        step={0.1}
        value={spec.axis[index]}
        disabled={disabled}
        onChange={v => set({ axis: spec.axis.map((p, i) => (i === index ? (v ?? 0) : p)) })}
      />)}
      {shownAxis && <Tooltip title={spec.axisMode === 'natural'
        ? `綠色箭頭：上次結果用的插入方向（自然傾斜${grow ? '，在牙冠裡長時往牙冠傾斜' : ''}）` : '綠色箭頭：會送出的插入方向'}>
        <Button size='small' onClick={onLookAlong} disabled={!hasPrep || !hasRing}>從插入方向看</Button>
      </Tooltip>}
    </OptionLine>}

    <div className='field-row'>
      {number('肩台寬', spec.shoulder, SHOULDER_RANGE, v => set({ shoulder: v ?? DEFAULT_SHOULDER[family(spec.shape)] }))}
      {library && !cutback && number('離對咬', spec.clearance ?? clearanceDefault, CLEARANCE_RANGE, v => set({ clearance: v ?? null }))}
      {cutback && !top && !(cutHeight && heightManual)
        && number('咬合面內縮', spec.occlusalMm, OCCLUSAL_RANGE, v => set({ occlusalMm: v ?? DEFAULT_OCCLUSAL }))}
      {cutback && (!cutHeight || (anterior && !heightManual))
        && number('軸面內縮', spec.cutbackMm, CUTBACK_RANGE, v => set({ cutbackMm: v ?? DEFAULT_CUTBACK[cutbackStyleFor(spec, anterior)] }))}
    </div>

    {product === 'stump' && spec.shape === 'library' && <Checkbox
      checked={alone}
      onChange={e => set({ output: e.target.checked ? 'alone' : 'crown' })}
      disabled={disabled}
    >只要支台齒，不生成牙冠外壁（較快）</Checkbox>}

    {hasAdvanced && <PanelGroup
      id={`stump-advanced-${product}`}
      title='進階設定'
      summary={changed.length ? null : '都是預設值'}
      changed={changed}
    >
      {cutback && choice('切法', null, spec.cutbackStyle, CUTBACK_STYLES.map(({ value, name }) => ({
        value,
        label: <Tooltip title={STYLE_TIP[value]}>{name}{value === 'auto' ? '（預設）' : ''}</Tooltip>,
      })), value => set({
        cutbackStyle: value,
        cutbackMm: DEFAULT_CUTBACK[cutbackStyleFor({ cutbackStyle: value }, anterior)],
      }))}
      {rounding && <OptionLine label='軸面圓潤'>
        <Radio.Group
          value={spec.roundMode ?? 'new'}
          onChange={e => set({ roundMode: e.target.value })}
          disabled={disabled}
          options={ROUND_MODES.map(({ value, label }) => ({ value, label: <Tooltip title={ROUND_TIP[value]}>{label}</Tooltip> }))}
        />
        {roundNew && <Tooltip title={`σ 越大稜角越圓（0–${ROUND_RANGE[1]}，預設前牙 ${DEFAULT_ROUND_ANTERIOR}、後牙 0；清空＝回預設${roundDefault === 0 ? '；這顆是後牙，預設不圓潤，要比對請填 σ' : ''}）。頂端會因此變低時，服務自動把切端切面往上補；薄的切端仍掉太多就把 σ 減半，紀錄會寫實際用的 σ。`}>
          <span>σ <InputNumber size='small' min={ROUND_RANGE[0]} max={ROUND_RANGE[1]} step={0.05} value={spec.roundMm ?? roundDefault}
            onChange={v => set({ roundMm: v })} disabled={disabled} /> mm</span>
        </Tooltip>}
      </OptionLine>}

      {growFields && !alone && !underCrown && choice('高度依據', null, spec.heightRef ?? 'crown', HEIGHT_REFS, value => set({ heightRef: value }))}
      {growFields && inCrown && spec.axisMode === 'natural'
        && choice('跟牙冠傾斜', LEAN_TIP, spec.lean ?? 'auto', LEAN_MODES, value => set({ lean: value }))}
      {growFields && inCrown && choice('跟牙冠轉', TWIST_TIP, spec.twist ?? 'auto', TWIST_MODES, value => set({ twist: value }))}
      {growFields && choice('近遠心方向', MESIAL_TIP, spec.mesial ?? 'auto', MESIAL_MODES, value => set({ mesial: value }))}
      {growFields && inCrown && <div className='field-row'>
        {!underCrown && number('牙冠頂端留', spec.crownTop ?? DEFAULT_CROWN_TOP, CROWN_TOP_RANGE, v => set({ crownTop: v ?? DEFAULT_CROWN_TOP }))}
        {number('牙冠側壁最薄', spec.crownWall ?? DEFAULT_CROWN_WALL, CROWN_WALL_RANGE, v => set({ crownWall: v ?? DEFAULT_CROWN_WALL }))}
      </div>}

      {finish && <>
        <HelpTitle
          title='齦下深度'
          extra={depthSet && <Button size='small' type='link' onClick={() => set({ depth: { ...NO_DEPTH } })} disabled={disabled}>全部歸 0</Button>}
        >
          負值＝margin 沿插入方向往牙齦下移（0 到 −3 mm，預設 0 不動），四個方向之間依角度內插。口掃照舊沿畫的 margin（牙齦線）切；
          {product === 'peek' ? '牙冠外壁下緣' : '支台齒的肩台、牙冠下緣'}跟著往下，往上 2 mm 內漸漸接回，牙冠厚度不變。
          結果的藍綠色線＝降低後的 margin（在牙齦下，口掃調成半透明才看得到）。
          {product === 'stump' && '設了齦下深度的結果不能在下面「調整支台齒」，要改就重新生成。'}
        </HelpTitle>
        <div className='field-row'>
          {GINGIVAL_SIDES.map(([side, label]) => number(label, spec.depth[side], DEPTH_RANGE, v => set({ depth: { ...spec.depth, [side]: v ?? 0 } })))}
        </div>
      </>}

      {finish && product === 'stump' && <>
        <HelpTitle title='修整'>
          尖端：比這個半徑尖的稜角、牙尖修圓（預設 {DEFAULT_TIP_RADIUS} mm，前牙 cutback {DEFAULT_TIP_RADIUS_ANTERIOR_CUTBACK} mm；0＝不修；清空＝回預設）；只削不補，後牙不改成平頂，前牙兩角保留但變圓。
          前牙舌側（只有前牙 FDI x1–x3 有）：拉直＝把內凹的舌側補成直的或微凸，但牙冠在那裡不薄於「舌側牙冠最薄」（預設 {DEFAULT_LINGUAL_MIN} mm）。
        </HelpTitle>
        {anterior && choice('前牙舌側', null, spec.lingual, LINGUAL_STYLES, value => set({ lingual: value }))}
        <div className='field-row'>
          {number('尖端最小圓角半徑', spec.tipRadius ?? defaultTipRadius(spec, anterior), TIP_RADIUS_RANGE, v => set({ tipRadius: v }))}
          {anterior && spec.lingual === 'straight'
            && number('舌側牙冠最薄', spec.lingualMin, LINGUAL_MIN_RANGE, v => set({ lingualMin: v ?? DEFAULT_LINGUAL_MIN }))}
        </div>
      </>}
    </PanelGroup>}
  </>;
};

export default StumpOptions;
