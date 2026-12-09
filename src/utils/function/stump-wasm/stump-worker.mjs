// The stump session in a Web Worker (module worker), so the page does not stall while it runs.
// Messages in: {id, type: 'open', rebuild, crown, wasm?} | {id, type: 'build', options}
// | {id, type: 'close'}; out: {id, ok: true, result} | {id, ok: false, error: {name, message,
// field?}}. Loads the SIMD build where the browser has SIMD, else the plain one. See README.md.
import init, * as core from './stump_core.js';
import { openSession } from './stump-api.mjs';

// the smallest module using a v128: whether this browser runs SIMD
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8,
  0, 65, 0, 253, 15, 253, 98, 11]);

let ready = null;
let session = null;

function load(wasm) {
  if (!ready) {
    const simd = WebAssembly.validate(SIMD_PROBE);
    const url = (wasm && (simd ? wasm.simd : wasm.plain))
      || new URL(simd ? './stump_core_simd.wasm' : './stump_core.wasm', import.meta.url);
    ready = init({ module_or_path: url }).then(() => ({ simd }));
  }
  return ready;
}

self.onmessage = async (e) => {
  const { id, type } = e.data;
  try {
    let result = null;
    if (type === 'open') {
      const info = await load(e.data.wasm);
      if (session) session.free();
      const t = performance.now();
      session = openSession(core, e.data.rebuild, e.data.crown);
      session.warm();
      result = { kind: session.kind, simd: info.simd, ms: performance.now() - t };
    } else if (type === 'build') {
      if (!session) throw new Error('open a job first');
      result = session.build(e.data.options);
      self.postMessage({ id, ok: true, result }, [result.positions.buffer, result.index.buffer]);
      return;
    } else if (type === 'close') {
      if (session) session.free();
      session = null;
    }
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({ id, ok: false, error: { name: err.name, message: err.message, field: err.field } });
  }
};
