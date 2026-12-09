// The page's side of the stump session: one Worker, one job open at a time, requests answered in
// order. While one runs, a new build drops the builds still waiting (their promises reject with
// name 'Superseded'), so values sent fast never queue up work; open and close always run. When
// to build (while a slider moves or on release) is the page's choice. See README.md.

export class Superseded extends Error {
  constructor() {
    super('a newer request took its place');
    this.name = 'Superseded';
  }
}

/**
 * The editor. `workerUrl`: where stump-worker.mjs is served (default next to this file);
 * `wasm`: {simd, plain} URLs of the two .wasm files (default next to the worker).
 */
export function createStumpEditor({ workerUrl, wasm } = {}) {
  const worker = new Worker(workerUrl || new URL('./stump-worker.mjs', import.meta.url), { type: 'module' });
  let nextId = 1;
  let busy = null;   // the request the worker is running
  const queue = [];  // the requests waiting, in order

  const pump = () => {
    if (busy || !queue.length) return;
    busy = { ...queue.shift(), id: nextId++ };
    worker.postMessage({ ...busy.message, id: busy.id });
  };
  worker.onmessage = (e) => {
    const { id, ok, result, error } = e.data;
    if (!busy || busy.id !== id) return;
    const done = busy;
    busy = null;
    pump();
    if (ok) done.resolve(result);
    else done.reject(Object.assign(new Error(error.message), { name: error.name, field: error.field }));
  };
  worker.onerror = (e) => {
    const err = new Error(`the stump worker failed: ${e.message}`);
    for (const r of [busy, ...queue]) if (r) r.reject(err);
    busy = null;
    queue.length = 0;
  };
  const request = (message, droppable) => new Promise((resolve, reject) => {
    if (droppable) {
      for (let i = queue.length - 1; i >= 0; i--) {
        if (queue[i].droppable) queue.splice(i, 1)[0].reject(new Superseded());
      }
    }
    queue.push({ message, droppable, resolve, reject });
    pump();
  });

  return {
    /**
     * Open a job: its stump_rebuild (version 1) and its crown {positions, index} as read from
     * crown.ply (or as edited since). Resolves to {kind, simd, ms}.
     */
    open: (rebuild, crown) => request({ type: 'open', rebuild, crown, wasm }, false),
    /** The finished stump for these options (the service's request field names). */
    build: (options) => request({ type: 'build', options }, true),
    close: () => request({ type: 'close' }, false),
    terminate: () => worker.terminate(),
  };
}
