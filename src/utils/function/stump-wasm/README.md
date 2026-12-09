# Stump editor (WASM)

Recomputes a `mode=stump` job's stump in the browser when its options change, without sending
the job to the service again: the crown cut back (`stump_shape=cutback`) or the library stump
grown inside the crown (`stump_shape=library`, height from the crown), then the finish (anterior
lingual, tips, smoothing, shoulder band). The crown itself does not change. Gingival Depth runs
after it, in its own module, as before.

The result is the service's for the same options: the same decisions (built or not, kept or
grown, why), the same record and warnings, the same mesh, but for the places in "Where it can
differ" (a cut-back stump can move by a few hundredths of a millimetre in places).

## Files

| File | What |
|---|---|
| `stump-editor.mjs` | The page's API: one Worker, requests in order, stale builds dropped |
| `stump-worker.mjs` | The Worker (module worker): loads the WASM, runs the session |
| `stump-api.mjs` | Options and inputs packed for the core, the result unpacked (no threads) |
| `stump_core.js` | wasm-bindgen glue |
| `stump_core_simd.wasm`, `stump_core.wasm` | The core, with and without SIMD; the Worker picks |
| `SHA256SUMS` | Checksums of the above |

Serve them side by side. The `.wasm` files are loaded by URL (`application/wasm`); a bundler
must copy them as assets, or pass their URLs to `createStumpEditor({ wasm: { simd, plain } })`.
One thread: no COOP/COEP headers are needed.

## Use

```js
import { createStumpEditor } from './stump-editor.mjs';

const editor = createStumpEditor();
// from the job's archive: stump_rebuild.json (parsed) and crown.ply (as read)
await editor.open(JSON.parse(stumpRebuildJson), { positions, index });
const r = await editor.build({ stump_shoulder_mm: 0.8, cutback_mm: 1.2 });
// r.positions (Float32Array, xyz...), r.index (Uint32Array), r.warnings, r.record,
// r.axis / r.md / r.bl (for Gingival Depth), r.finished, r.ms
```

- `open(rebuild, crown)`: the job's `stump_rebuild.json` (below) and its crown as read from `crown.ply`
  (`positions` xyz, Float32Array or Float64Array, the result's frame; `index` triangles), or as
  edited since. Resolves to `{kind, simd, ms}`.
- `build(options)`: the finished stump (cut back or grown, then finished). When to call it --
  on release, or also while a slider moves -- is the page's choice; a build takes 0.2-0.5 s on a
  laptop (below).
- While one build runs, a newer `build` drops the builds still waiting: their promises reject
  with `name === 'Superseded'` (ignore those).
- `close()` frees the job; `terminate()` ends the Worker.

## Options

By the service's request field names; left out, `null` or `'auto'` is the service's default.
Values outside the service's bounds reject with `RangeError` / `TypeError`, as the service answers
422.

| Field | Bounds | Stump |
|---|---|---|
| `stump_shoulder_mm` | 0.3-1.5 | both |
| `cutback_style` | `scaled`, `ring` | cutback |
| `cutback_mm` | 0.5-2.5 | cutback |
| `cutback_occlusal_mm` | 0.5-3.0 | cutback |
| `cutback_round_mm` | 0-0.8 | cutback |
| `stump_height_mm` | 1.5-8.0 | library |
| `stump_crown_top_mm` | 0.8-3.0 | library |
| `stump_crown_wall_mm` | 0.3-1.5 | library |
| `stump_lean`, `stump_twist` | true / false | library |
| `stump_tip_radius_mm` | 0-1.0 | both |
| `stump_lingual` | `straight`, `as_built` | both |
| `lingual_crown_min_mm` | 0.3-1.5 | both |
| `stump_smooth` | true / false | both |
| `stump_shoulder` | `band`, `as_built` | both |
| `stump_shoulder_radius_mm` | 0-1.0 | both |

These change the crown or what it is built over and reject with `name === 'NeedsServiceError'`
(`err.field` says which): `insertion_axis`, `stump_clearance_mm`, `stump_mesial`,
`stump_height_ref`, `stump_shape`, `cutback_junction_mm`, `cutback_blend_mm`, `outputs`, and
`stump_height_mm` on a cutback stump. `gingival_depth_*_mm` are let through (Gingival Depth's).

## Result

- `positions`, `index`: the stump alone (not stitched into the arch), the result's frame, as the
  job's `stump.ply`.
- `warnings`: the service's warnings about the stump, word for word.
- `record`: `{kind, stump, finish}`; `stump` is what the job's manifest says about the stump for
  these options (cutback: the cut's record; library: what growing it in the crown adds:
  `in_crown`, height, axis; the rest of the manifest's record does not change), `finish` the
  finish's record (`null` if it did not run). Times (`ms`, `total_ms`) are left out.
- `axis`, `md`, `bl`: the insertion axis and the directions after (the result's frame): a
  library stump may tilt and turn with the crown.
- A crown that cannot be cut back with these options rejects with an `Error` (the service would
  return the library stump the crown was built over, which the page does not have): keep the
  stump shown before and say why.

## Speed

Measured 2026-12-09 (Node 22 on the GPU host, Ryzen 9 9950X; Chromium 156 on a laptop, Ryzen 7
5800H, mains power). Real jobs: 6 cut-back, 9 library; the laptop browser on a synthetic cut-back job
ran 2.1-2.3x the host's Node time.

| | Cut-back | Library |
|---|---|---|
| A change built (host, median / max) | 175 / 196 ms | 82 / 99 ms |
| The same, laptop browser (estimated) | ~400 / ~450 ms | ~180 / ~220 ms |
| Opening a job (host, median) | 220 ms | 104 ms |

On the laptop, synthetic job, in the Worker: a value sent to the finished stump back median
252-285 ms, p90 273-300 ms; the page never stalled more than 14 ms. The first build after
opening a job takes about twice as long (the engine warming up).

## `stump_rebuild.json` (version 1)

A member of a `mode=stump` job's archive, for this module (canonical frame: the service's own,
`canonical = R . result`). Arrays are flat (xyz xyz ..., abc abc ...); the service writes the
big ones as base64 (below). The service writes it for a cutback stump, and for a library stump
whose height comes from the crown, when the archive has `crown.ply` and nothing was sunk on the
service; otherwise there is none and the manifest's `stump.rebuild` says why
(`{"skipped": "..."}`; with it `{"file": "stump_rebuild.json", "version": 1, "bytes": n}`). A
job from a service without it has neither: that stump cannot be adjusted here. Size: 180-220 KB
(cutback), about 400 KB (library: the cap), 37-78 / 150-165 KB compressed in the archive.

```json
{
  "version": 1,
  "kind": "cutback",
  "fdi": 16,
  "rotation": [9 numbers, R row by row],
  "site": {
    "ring": [], "frame": [9: x, y, z rows], "centre": [3], "z": [3], "md": [3], "bl": [3],
    "hole": [], "hole_order": [], "hole_faces": [], "antagonist": []
  },
  "library": {
    "cap": {"vertices": [], "faces": [], "bottom": []},
    "width_md": 1.0, "width_bl": 1.0,
    "height_mm": 3.4525, "axis_natural": true, "shoulder_mm": 0.6,
    "insertion_axis_canonical": [3]
  },
  "clearance_mm": null
}
```

- Any array may be a JSON list or `{"dtype": "float64" | "float32" | "uint32" | "int32",
  "base64": "..."}` (little-endian bytes); lists of floats must keep every digit (Python's
  `json` does).
- `site`: the margin ring, the stump's frame, centre, occlusal direction `z`, `md`, `bl`; the
  scan's hole edge (`hole` positions in order, `hole_order` their place in the arch,
  `hole_faces` the scan's triangles round the hole: an index below the hole's length is a hole
  vertex, above it another scan vertex); the antagonist's points near the tooth.
- `library` (library stumps only): the library cap as loaded (welded, faces out, its bottom
  loop), its group's widths, grow()'s height unrounded, whether its axis is the natural one, its
  shoulder and insertion axis.

## Where it can differ

- Arithmetic: numpy on the servers and this core round a few functions differently in the last
  place (`arctan2`, `hypot`, a 2x2 eigenproblem); the two servers already differ from each other
  the same way. Where a choice sits exactly on a tie (the nearest of several crown faces meeting
  at a vertex) the last place can tip it: in the checks (90 library cases) one vertex moved 1.2
  mm, on a stump asked 7 mm tall that folded anyway; every other case stayed within 0.01 mm.
- The crown's last bits: crown.ply holds the crown turned to the result's frame and rounded to
  float32; turned back it is a millionth of a millimetre off the service's, and the cutback's
  voxels can tip on that. End to end (16 jobs through the service, built again here from their
  archives alone): every cutback within 0.003 mm, every library stump within 0.001 mm. With the
  same crowns turned through another frame, 2 of 6 cut-back stumps moved by 0.02-0.05 mm in places
  and the finish after one went another way (tips held back or not): which ones tip is chance.
- The crown: a cutback is cut from the crown before the service tidies its rim; the page has the
  crown after. In the checks this made no difference.
- The library stump's height is not searched again against the antagonist when the shoulder
  changes (grow()'s height is kept, like the crown).
