import { mergeStl, stlByLabels, stlOf, zipFiles } from '../../tool/StlZip';
import { GUM, JAWS, JAW_NAME, UNNUMBERED, isTooth } from './orthoScan';

// The AI分牙・排牙 tab's results as STL, so nobody has to read .tri / .trimp to look at one. Made from what
// the tab holds, the same way whichever method each step used, in the frame of the scans as uploaded.

const STL_KINDS = {
  segment: { label: '分牙', help: '口掃照分牙結果切開：每顆牙冠一個檔，加上牙齦（gum）、沒有編號的部分（unnumbered）' },
  teeth: { label: '整顆牙', help: '整顆牙（含牙根），每顆一個檔，另附每顎一個檔（<顎>_all.stl）' },
  aligned: { label: '排牙後', help: '排好的牙（沒有整顆牙時是牙冠），每顆一個檔，另附每顎一個檔' },
};
const partName = label => (label === GUM ? 'gum' : label === UNNUMBERED ? 'unnumbered' : label);
const meshOf = geometry => ({ position: geometry.getAttribute('position').array, index: geometry.getIndex()?.array ?? null });

const stlKinds = ({ seg, roots, plan }) => [seg && 'segment', roots?.teeth.length && 'teeth', plan && 'aligned'].filter(Boolean);

/** `result`: { scans, seg, roots, plan, how [lines: what each step was made by] }. Resolves { blob, files }. */
const resultStlZip = async ({ scans, seg, roots, plan, how }, kinds) => {
  const entries = [];
  const put = (folder, jaw, parts) => {
    for (const [name, data] of parts) entries.push({ name: `${folder}/${jaw}/${partName(name)}.stl`, data });
    if (folder !== 'segment' && parts.length) {
      entries.push({ name: `${folder}/${jaw}_all.stl`, data: mergeStl(parts.map(([, data]) => data), `${folder} ${jaw}`) });
    }
  };
  for (const jaw of JAWS) {
    const labels = seg?.labels[jaw];
    if (kinds.includes('segment') && labels) {
      put('segment', jaw, [...stlByLabels(scans[jaw].mesh, labels, { header: label => `segment ${jaw} ${label}` })]);
    }
    if (kinds.includes('teeth')) {
      put('teeth', jaw, roots.teeth.filter(t => t.jaw === jaw).map(t => [t.fdi, stlOf(meshOf(t.geometry), { header: `tooth ${t.fdi}` })]));
    }
    if (kinds.includes('aligned')) {
      const moves = new Map((plan.plan.jaws?.[jaw]?.teeth ?? []).map(t => [t.fdi, t.matrix]));
      const whole = (plan.roots?.teeth ?? []).filter(t => t.jaw === jaw);
      const crowns = plan.seg.labels[jaw];
      if (whole.length) {
        put('aligned', jaw, whole.map(t => [t.fdi, stlOf(meshOf(t.geometry), { matrix: moves.get(t.fdi) ?? null, header: `aligned ${t.fdi}` })]));
      } else if (crowns) {
        put('aligned', jaw, [...stlByLabels(scans[jaw].mesh, crowns, {
          keep: isTooth, matrixOf: label => moves.get(label) ?? null, header: label => `aligned ${label}`,
        })]);
      }
    }
  }
  const files = entries.length;
  const lines = [
    `eztest「AI分牙・排牙」的結果，${new Date().toLocaleString('zh-TW', { hour12: false })}`,
    ...how, '',
    '座標：和送出的口掃同一個座標系，單位 mm，可以直接和原始口掃疊在一起看。',
    `資料夾：upper ${JAW_NAME.upper}、lower ${JAW_NAME.lower}。檔名的數字是 FDI 牙位。`,
    ...kinds.map(kind => `${kind}/：${STL_KINDS[kind].label}。${STL_KINDS[kind].help}`),
    ...(kinds.includes('aligned') ? ['排牙模型不處理的牙（第三大臼齒）和固定的牙留在原位。'] : []),
  ];
  entries.unshift({ name: 'README.txt', data: new TextEncoder().encode(`\uFEFF${lines.join('\r\n')}\r\n`) });
  return { blob: await zipFiles(entries), files };
};

export { STL_KINDS, resultStlZip, stlKinds };
