/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { Button, InputNumber, Radio } from 'antd';

import { OptionLine } from '../design/PanelGroup';

/**
 * Step 6's implant axis, the same for the PEEK crown and the custom abutment (peekParams.js
 * axis_mode / axis_vector; chooseImplantAxis): the job's stump insertion axis (auto, when the job
 * has one), the occlusal direction, or one given here -- typed, or the current view
 * (onCaptureView: the implant stands on the view, tilts back to 0, no ±30° limit). The platform
 * sits under the margin's centre (placeImplant).
 *
 * Props: params / setParams, placement (the last build's placeImplant record, or null),
 * jobAxis (the job's insertion axis, or null), onCaptureView, disabled.
 */
const ImplantAxisChoice = ({ params, setParams, placement, jobAxis, onCaptureView, disabled }) => {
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

  return <OptionLine label='軸向'>
    <Radio.Group
      value={axisMode}
      onChange={e => chooseAxisMode(e.target.value)}
      disabled={disabled}
      options={[
        { label: '自動', value: 'auto' },
        { label: '咬合方向', value: 'occlusal' },
        { label: '指定', value: 'custom' },
      ]}
    />
    {axisMode === 'custom' && ['x', 'y', 'z'].map((name, i) => <InputNumber
      key={name}
      size='small'
      prefix={name}
      controls={false}
      min={-1}
      max={1}
      step={0.05}
      value={params.axis_vector?.[i]}
      onChange={value => setAxisComponent(i, value)}
      disabled={disabled}
    />)}
    <Button size='small' onClick={onCaptureView} disabled={disabled || !onCaptureView}>設為目前視角</Button>
  </OptionLine>;
};

export default ImplantAxisChoice;
