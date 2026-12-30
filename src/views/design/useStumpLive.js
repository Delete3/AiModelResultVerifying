import { useCallback, useEffect, useRef, useState } from 'react';

import { createStumpEditor } from '../../utils/function/stump-wasm/stump-editor.mjs';
import { readMeshArrays, writeBinaryPly } from '../../utils/loader/meshConvert';
import createStumpServer from './stumpServer';

/**
 * The stump of a mode=stump job built again in this browser for other options (the 即時調整 block):
 * the front end's WASM core, the same dist/ airdental gets (src/utils/function/stump-wasm/,
 * README.md there), on its own Worker. A job can be adjusted when its archive has
 * stump_rebuild.json (every production pipeline since 2026-12-10) and crown.ply.
 * A job that carries `rebuildStump` (a cutback, on a target flagged `stumpHeight`) is built again on
 * the service instead: this WASM's cutback is older than the pipelines' (2026-12-23) and would not
 * give the same stump. A library stump is the same in both, except on a target flagged `stumpTop`
 * (2026-12-30), whose service takes options this WASM does not: built again there too.
 *
 * Returns { session, last, busy, error, open(job), build(options), forget(), close() }:
 * - session: null (no job), { status: 'none', why } (this job cannot be adjusted),
 *   { status: 'opening' }, { status: 'ready', kind, simd, ms } (server: true instead of simd and ms
 *   when its box builds it) or { status: 'failed', why }
 * - last: the last build that finished ({positions, index, record, warnings, axis, md, bl, ms,
 *   options, blob}: blob is the stump as a PLY; no positions, index, md, bl from the box), or null
 * - build(options) resolves to that build, or null when a newer one took its place
 */
const useStumpLive = () => {
  const editor = useRef(null);
  const server = useRef(null); // the open job's, when its box builds it
  const opened = useRef(0);   // which open() the session belongs to
  const gen = useRef(0);      // builds older than this are not wanted any more (forget)
  const pending = useRef(0);  // builds sent and not answered
  const [session, setSession] = useState(null);
  const [last, setLast] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => () => editor.current?.terminate(), []);

  const reset = () => {
    gen.current += 1;
    setLast(null);
    setError(null);
  };

  /** The job's own stump is back on screen: builds still on their way are dropped. */
  const forget = useCallback(() => reset(), []);

  const close = useCallback(() => {
    opened.current += 1;
    server.current = null;
    setSession(null);
    reset();
    editor.current?.close().catch(() => {});
  }, []);

  const open = useCallback(async job => {
    const mine = ++opened.current;
    server.current = null;
    reset();
    if (!job?.stumpRebuild || !job.stumpCrown) {
      const skipped = job?.stump?.rebuild?.skipped;
      setSession({
        status: 'none',
        why: job?.stump?.gingival_depth ? '這一筆設了齦下深度。要調整請把四個深度歸 0 再生成一次'
          : skipped ? `服務沒有附重算資料：${skipped}`
          : !job?.stumpCrown ? '結果沒有牙冠外壁（只有支台齒），沒有東西可以依據'
            : '結果沒有附重算資料（stump_rebuild.json）',
      });
      return;
    }
    if (job.rebuildStump) {
      server.current = createStumpServer(job.rebuildStump);
      setSession({ status: 'ready', kind: job.stumpRebuild.kind, server: true });
      return;
    }
    setSession({ status: 'opening' });
    try {
      // crown.ply as the service wrote it: its own vertex and face order.
      const crown = await readMeshArrays(new File([job.stumpCrown], 'crown.ply'));
      editor.current ??= createStumpEditor();
      const info = await editor.current.open(job.stumpRebuild, {
        positions: crown.positions,
        index: crown.indices instanceof Uint32Array ? crown.indices : Uint32Array.from(crown.indices),
      });
      if (mine === opened.current) setSession({ status: 'ready', ...info });
    } catch (openError) {
      if (mine === opened.current) setSession({ status: 'failed', why: openError.message });
    }
  }, []);

  const build = useCallback(async options => {
    if (!editor.current && !server.current) return null;
    const mine = gen.current;
    pending.current += 1;
    setBusy(true);
    try {
      const out = await (server.current ?? editor.current).build(options);
      if (mine !== gen.current) return null;
      const result = out.stump ? {
        options,
        blob: out.blob,
        record: { stump: out.stump, finish: out.stump.finish },
        warnings: out.warnings,
        axis: out.stump.insertion_axis_original,
        finished: Boolean(out.stump.finish),
        ms: out.ms,
        hostMs: out.hostMs,
      } : {
        ...out,
        options,
        blob: new Blob([writeBinaryPly(out.positions, out.index)], { type: 'model/ply' }),
      };
      setLast(result);
      setError(null);
      return result;
    } catch (buildError) {
      if (buildError.name === 'Superseded' || mine !== gen.current) return null;
      setError(buildError.message);
      return null;
    } finally {
      pending.current -= 1;
      if (!pending.current) setBusy(false);
    }
  }, []);

  return { session, last, busy, error, open, build, forget, close };
};

export default useStumpLive;
