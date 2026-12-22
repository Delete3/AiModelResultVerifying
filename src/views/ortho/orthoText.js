import { angleDeg, parseDirection } from '../../utils/function/ToothSsmV2Api';

const fmt = s => (s == null ? '—' : `${s.toFixed(1)} 秒`);

/** The typed frame as { frame: { up, forward } | null, problem: string | null }. */
const readFrame = ({ on, up, forward }) => {
  if (!on) return { frame: null, problem: null };
  const [u, f] = [parseDirection(up), parseDirection(forward)];
  if (!u || !f) return { frame: null, problem: '兩個方向都要填三個數字（不能全是 0），例如 0, 0, 1' };
  const apart = angleDeg(u, f);
  if (apart < 45 || apart > 135) return { frame: null, problem: `兩個方向只差 ${Math.min(apart, 180 - apart).toFixed(1)}°，至少要差 45°` };
  return { frame: { up: u, forward: f }, problem: null };
};

export { fmt, readFrame };
