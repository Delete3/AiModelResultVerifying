/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { Button, InputNumber, Radio } from 'antd';

/**
 * Step 6's implant axis, the same for the PEEK crown and the custom abutment (peekParams.js
 * axis_mode / axis_vector; chooseImplantAxis): the job's stump insertion axis (auto, when the job
 * has one), the occlusal direction, or one given here -- typed, or the current view
 * (onCaptureView: the implant stands on the view, tilts back to 0, no ±30° limit). The platform
 * sits under the margin's centre (placeImplant).
 *
 * Props: params / setParams, placement (the last build's placeImplant record, or null),
 * jobAxis (the job's insertion axis, or null), onCaptureView, disabled, autoNote (what 「自動」 is
 * for this product).
 */
const ImplantAxisChoice = ({ params, setParams, placement, jobAxis, onCaptureView, disabled, autoNote }) => {
  const axisMode = params.axis_mode ?? 'auto';
  // Typing starts from the axis the last build stood on, so a small change is a small turn.
  const chooseAxisMode = mode => setParams(prev => ({
    ...prev,
    axis_mode: mode,
    axis_vector: mode === 'custom' && !prev.axis_vector
      ? (placement?.axis_original ?? jobAxis ?? [0, 0, 1]).map(v => Number(Number(v).toFixed(4)))
      : prev.axis_vector,
  }));
  const setAxisComponent = (i, value) => setParams(prev => {
    const vector = [...(prev.axis_vector ?? [0, 0, 1])];
    vector[i] = value ?? 0;
    return { ...prev, axis_vector: vector, axis_vector_from: null };
  });

  return <>
    <div className='peek-group-title'>植體軸向</div>
    <Radio.Group
      value={axisMode}
      onChange={e => chooseAxisMode(e.target.value)}
      disabled={disabled}
      options={[
        { label: '自動', value: 'auto' },
        { label: '咬合方向', value: 'occlusal' },
        { label: '指定 x, y, z', value: 'custom' },
      ]}
    />
    {axisMode === 'custom' && <>
      <div className='field-row three peek-grid' style={{ marginTop: 8, marginBottom: 6 }}>
        {['x', 'y', 'z'].map((name, i) => <label key={name}>
          {name}
          <InputNumber
            size='small'
            min={-1}
            max={1}
            step={0.05}
            value={params.axis_vector?.[i]}
            onChange={value => setAxisComponent(i, value)}
            disabled={disabled}
          />
        </label>)}
      </div>
      <div className='button-row'>
        <Button size='small' onClick={onCaptureView} disabled={disabled || !onCaptureView}>設為目前視角</Button>
      </div>
    </>}
    <p className='panel-note'>
      {autoNote}指定的方向是上傳口掃的座標，會自動正規化；
      「設為目前視角」＝從畫面外看進去的方向（傾斜歸零，不限角度）。只在瀏覽器重建，不重送 job。
      植體平台在 margin 中心的正下方。
    </p>
  </>;
};

export default ImplantAxisChoice;
