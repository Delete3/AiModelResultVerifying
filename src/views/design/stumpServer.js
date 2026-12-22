/**
 * The stump built again on the job's box, with the WASM editor's way of taking requests
 * (stump-wasm/stump-editor.mjs): one at a time, and while one runs only the newest waits -- the one
 * it takes the place of rejects with name 'Superseded'.
 *
 * `rebuild(options)`: the job's own (EzaiPipelineApi.js, rebuildStump).
 */
const createStumpServer = rebuild => {
  let running = false;
  let waiting = null;
  const next = async () => {
    if (running || !waiting) return;
    const { options, resolve, reject } = waiting;
    waiting = null;
    running = true;
    try {
      resolve(await rebuild(options));
    } catch (error) {
      reject(error);
    } finally {
      running = false;
      next();
    }
  };
  return {
    build: options => new Promise((resolve, reject) => {
      waiting?.reject(Object.assign(new Error('superseded'), { name: 'Superseded' }));
      waiting = { options, resolve, reject };
      next();
    }),
  };
};

export default createStumpServer;
