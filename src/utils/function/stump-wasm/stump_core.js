/* @ts-self-types="./stump_core.d.ts" */

/**
 * One stump being edited: built once per job, then `build` (the finished stump) for each change
 * of the options. The thin JS around it (js/) packs the
 * arguments; see js/README.md.
 *
 * kind 0 cutback, 1 library; `rotation` R (9 numbers, canonical = R . result; empty: the same
 * frame); the crown in the result's frame (crown.ply); the site canonical (ring, frame rows,
 * centre, z, md, bl, the hole's edge, its order in the arch, the scan's faces round it, the
 * antagonist's points); for the library stump its cap (vertices, faces, bottom loop), the
 * group's widths [md, bl] and grow() = [height unrounded, 1 if its axis is the natural one,
 * shoulder, insertion axis x y z (NaN: the frame's z)], else all empty; `clearance` NaN: none.
 * `params`: [stump_shoulder_mm, cutback_style (1 scaled, 0 ring), cutback_mm,
 * cutback_occlusal_mm, cutback_round_mm, stump_height_mm, stump_crown_top_mm,
 * stump_crown_wall_mm, stump_lean, stump_twist, stump_tip_radius_mm, stump_lingual (1 straight,
 * 0 as_built), lingual_crown_min_mm, stump_smooth, stump_shoulder (1 band, 0 as_built),
 * stump_shoulder_radius_mm], NaN for the service's default.
 */
export class Session {
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        SessionFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_session_free(ptr, 0);
    }
    /**
     * the finished stump for these options
     * @param {Float64Array | number[]} params
     * @returns {Shape}
     */
    build(params) {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            const ptr0 = passArrayF64ToWasm0(params, wasm.__wbindgen_export);
            const len0 = WASM_VECTOR_LEN;
            wasm.session_build(retptr, this.__wbg_ptr, ptr0, len0);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
            if (r2) {
                throw takeFromExternrefTable0(r1);
            }
            return Shape.__wrap(r0);
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
    /**
     * @param {number} kind
     * @param {number} fdi
     * @param {Float64Array | number[]} rotation
     * @param {Float64Array | number[]} cv
     * @param {Uint32Array | number[]} cf
     * @param {Float64Array | number[]} ring
     * @param {Float64Array | number[]} frame
     * @param {Float64Array | number[]} centre
     * @param {Float64Array | number[]} z
     * @param {Float64Array | number[]} md
     * @param {Float64Array | number[]} bl
     * @param {Float64Array | number[]} hole
     * @param {Uint32Array | number[]} hole_id
     * @param {Uint32Array | number[]} hole_faces
     * @param {Float64Array | number[]} ant
     * @param {Float64Array | number[]} cap_v
     * @param {Uint32Array | number[]} cap_f
     * @param {Uint32Array | number[]} cap_b
     * @param {Float64Array | number[]} widths
     * @param {Float64Array | number[]} grow
     * @param {number} clearance
     */
    constructor(kind, fdi, rotation, cv, cf, ring, frame, centre, z, md, bl, hole, hole_id, hole_faces, ant, cap_v, cap_f, cap_b, widths, grow, clearance) {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            const val19 = +kind;
            const val20 = +fdi;
            const val21 = +clearance;
            let ptr0, len0, ptr1, len1, ptr2, len2, ptr3, len3, ptr4, len4, ptr5, len5, ptr6, len6, ptr7, len7, ptr8, len8, ptr9, len9, ptr10, len10, ptr11, len11, ptr12, len12, ptr13, len13, ptr14, len14, ptr15, len15, ptr16, len16, ptr17, len17;
            try {
                ptr0 = passArrayF64ToWasm0(rotation, wasm.__wbindgen_export);
                len0 = WASM_VECTOR_LEN;
                ptr1 = passArrayF64ToWasm0(cv, wasm.__wbindgen_export);
                len1 = WASM_VECTOR_LEN;
                ptr2 = passArray32ToWasm0(cf, wasm.__wbindgen_export);
                len2 = WASM_VECTOR_LEN;
                ptr3 = passArrayF64ToWasm0(ring, wasm.__wbindgen_export);
                len3 = WASM_VECTOR_LEN;
                ptr4 = passArrayF64ToWasm0(frame, wasm.__wbindgen_export);
                len4 = WASM_VECTOR_LEN;
                ptr5 = passArrayF64ToWasm0(centre, wasm.__wbindgen_export);
                len5 = WASM_VECTOR_LEN;
                ptr6 = passArrayF64ToWasm0(z, wasm.__wbindgen_export);
                len6 = WASM_VECTOR_LEN;
                ptr7 = passArrayF64ToWasm0(md, wasm.__wbindgen_export);
                len7 = WASM_VECTOR_LEN;
                ptr8 = passArrayF64ToWasm0(bl, wasm.__wbindgen_export);
                len8 = WASM_VECTOR_LEN;
                ptr9 = passArrayF64ToWasm0(hole, wasm.__wbindgen_export);
                len9 = WASM_VECTOR_LEN;
                ptr10 = passArray32ToWasm0(hole_id, wasm.__wbindgen_export);
                len10 = WASM_VECTOR_LEN;
                ptr11 = passArray32ToWasm0(hole_faces, wasm.__wbindgen_export);
                len11 = WASM_VECTOR_LEN;
                ptr12 = passArrayF64ToWasm0(ant, wasm.__wbindgen_export);
                len12 = WASM_VECTOR_LEN;
                ptr13 = passArrayF64ToWasm0(cap_v, wasm.__wbindgen_export);
                len13 = WASM_VECTOR_LEN;
                ptr14 = passArray32ToWasm0(cap_f, wasm.__wbindgen_export);
                len14 = WASM_VECTOR_LEN;
                ptr15 = passArray32ToWasm0(cap_b, wasm.__wbindgen_export);
                len15 = WASM_VECTOR_LEN;
                ptr16 = passArrayF64ToWasm0(widths, wasm.__wbindgen_export);
                len16 = WASM_VECTOR_LEN;
                ptr17 = passArrayF64ToWasm0(grow, wasm.__wbindgen_export);
                len17 = WASM_VECTOR_LEN;
            } catch (e) {
                if (ptr17) { wasm.__wbindgen_export2(ptr17, len17 * 8, 8); }
                if (ptr16) { wasm.__wbindgen_export2(ptr16, len16 * 8, 8); }
                if (ptr15) { wasm.__wbindgen_export2(ptr15, len15 * 4, 4); }
                if (ptr14) { wasm.__wbindgen_export2(ptr14, len14 * 4, 4); }
                if (ptr13) { wasm.__wbindgen_export2(ptr13, len13 * 8, 8); }
                if (ptr12) { wasm.__wbindgen_export2(ptr12, len12 * 8, 8); }
                if (ptr11) { wasm.__wbindgen_export2(ptr11, len11 * 4, 4); }
                if (ptr10) { wasm.__wbindgen_export2(ptr10, len10 * 4, 4); }
                if (ptr9) { wasm.__wbindgen_export2(ptr9, len9 * 8, 8); }
                if (ptr8) { wasm.__wbindgen_export2(ptr8, len8 * 8, 8); }
                if (ptr7) { wasm.__wbindgen_export2(ptr7, len7 * 8, 8); }
                if (ptr6) { wasm.__wbindgen_export2(ptr6, len6 * 8, 8); }
                if (ptr5) { wasm.__wbindgen_export2(ptr5, len5 * 8, 8); }
                if (ptr4) { wasm.__wbindgen_export2(ptr4, len4 * 8, 8); }
                if (ptr3) { wasm.__wbindgen_export2(ptr3, len3 * 8, 8); }
                if (ptr2) { wasm.__wbindgen_export2(ptr2, len2 * 4, 4); }
                if (ptr1) { wasm.__wbindgen_export2(ptr1, len1 * 8, 8); }
                if (ptr0) { wasm.__wbindgen_export2(ptr0, len0 * 8, 8); }
                throw e;
            }
            wasm.session_new(retptr, val19, val20, ptr0, len0, ptr1, len1, ptr2, len2, ptr3, len3, ptr4, len4, ptr5, len5, ptr6, len6, ptr7, len7, ptr8, len8, ptr9, len9, ptr10, len10, ptr11, len11, ptr12, len12, ptr13, len13, ptr14, len14, ptr15, len15, ptr16, len16, ptr17, len17, val21);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
            if (r2) {
                throw takeFromExternrefTable0(r1);
            }
            this.__wbg_ptr = r0;
            SessionFinalization.register(this, this.__wbg_ptr, this);
            return this;
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
    /**
     * what does not depend on the options, built ahead of the first change
     */
    warm() {
        wasm.session_warm(this.__wbg_ptr);
    }
}
if (Symbol.dispose) Session.prototype[Symbol.dispose] = Session.prototype.free;

/**
 * A stump as the session gives it: vertices (xyz..., the crown's frame), faces (abc...), its
 * record (JSON: kind, the stump's, the finish's or null), warnings (JSON list of strings), the
 * insertion axis, md and bl after (the crown's frame), whether the finish ran.
 */
export class Shape {
    static __wrap(ptr) {
        const obj = Object.create(Shape.prototype);
        obj.__wbg_ptr = ptr;
        ShapeFinalization.register(obj, obj.__wbg_ptr, obj);
        return obj;
    }
    __destroy_into_raw() {
        const ptr = this.__wbg_ptr;
        this.__wbg_ptr = 0;
        ShapeFinalization.unregister(this);
        return ptr;
    }
    free() {
        const ptr = this.__destroy_into_raw();
        wasm.__wbg_shape_free(ptr, 0);
    }
    /**
     * @returns {Float64Array}
     */
    get axis() {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.shape_axis(retptr, this.__wbg_ptr);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var v1 = getArrayF64FromWasm0(r0, r1).slice();
            wasm.__wbindgen_export2(r0, r1 * 8, 8);
            return v1;
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
    /**
     * @returns {Float64Array}
     */
    get bl() {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.shape_bl(retptr, this.__wbg_ptr);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var v1 = getArrayF64FromWasm0(r0, r1).slice();
            wasm.__wbindgen_export2(r0, r1 * 8, 8);
            return v1;
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
    /**
     * @returns {Uint32Array}
     */
    get faces() {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.shape_faces(retptr, this.__wbg_ptr);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var v1 = getArrayU32FromWasm0(r0, r1).slice();
            wasm.__wbindgen_export2(r0, r1 * 4, 4);
            return v1;
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
    /**
     * @returns {boolean}
     */
    get finished() {
        const ret = wasm.shape_finished(this.__wbg_ptr);
        return ret !== 0;
    }
    /**
     * @returns {Float64Array}
     */
    get md() {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.shape_md(retptr, this.__wbg_ptr);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var v1 = getArrayF64FromWasm0(r0, r1).slice();
            wasm.__wbindgen_export2(r0, r1 * 8, 8);
            return v1;
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
    /**
     * @returns {string}
     */
    get record() {
        let deferred1_0;
        let deferred1_1;
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.shape_record(retptr, this.__wbg_ptr);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            deferred1_0 = r0;
            deferred1_1 = r1;
            return getStringFromWasm0(r0, r1);
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
            wasm.__wbindgen_export2(deferred1_0, deferred1_1, 1);
        }
    }
    /**
     * @returns {Float64Array}
     */
    get vertices() {
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.shape_vertices(retptr, this.__wbg_ptr);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            var v1 = getArrayF64FromWasm0(r0, r1).slice();
            wasm.__wbindgen_export2(r0, r1 * 8, 8);
            return v1;
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
        }
    }
    /**
     * @returns {string}
     */
    get warnings() {
        let deferred1_0;
        let deferred1_1;
        try {
            const retptr = wasm.__wbindgen_add_to_stack_pointer(-16) >>> 0;
            wasm.shape_warnings(retptr, this.__wbg_ptr);
            var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
            var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
            deferred1_0 = r0;
            deferred1_1 = r1;
            return getStringFromWasm0(r0, r1);
        } finally {
            wasm.__wbindgen_add_to_stack_pointer(16);
            wasm.__wbindgen_export2(deferred1_0, deferred1_1, 1);
        }
    }
}
if (Symbol.dispose) Shape.prototype[Symbol.dispose] = Shape.prototype.free;
function __wbg_get_imports() {
    const import0 = {
        __proto__: null,
        __wbg_Error_208446807d0d1e30: function(arg0, arg1) {
            const ret = Error(getStringFromWasm0(arg0, arg1));
            return ret;
        },
        __wbg___wbindgen_throw_4c88d8bf264fd984: function(arg0, arg1) {
            throw new Error(getStringFromWasm0(arg0, arg1));
        },
        __wbindgen_init_externref_table: function() {
            const table = wasm.__wbindgen_externrefs;
            table.set(0, undefined);
            table.set(1024, undefined);
            table.set(1025, null);
            table.set(1026, true);
            table.set(1027, false);
        },
    };
    return {
        __proto__: null,
        "./stump_core_bg.js": import0,
    };
}

const SessionFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_session_free(ptr, 1));
const ShapeFinalization = (typeof FinalizationRegistry === 'undefined')
    ? { register: () => {}, unregister: () => {} }
    : new FinalizationRegistry(ptr => wasm.__wbg_shape_free(ptr, 1));

function getArrayF64FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getFloat64ArrayMemory0().subarray(ptr / 8, ptr / 8 + len);
}

function getArrayU32FromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return getUint32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}

let cachedDataViewMemory0 = null;
function getDataViewMemory0() {
    if (cachedDataViewMemory0 === null || cachedDataViewMemory0.buffer.detached === true || (cachedDataViewMemory0.buffer.detached === undefined && cachedDataViewMemory0.buffer !== wasm.memory.buffer)) {
        cachedDataViewMemory0 = new DataView(wasm.memory.buffer);
    }
    return cachedDataViewMemory0;
}

let cachedFloat64ArrayMemory0 = null;
function getFloat64ArrayMemory0() {
    if (cachedFloat64ArrayMemory0 === null || cachedFloat64ArrayMemory0.byteLength === 0) {
        cachedFloat64ArrayMemory0 = new Float64Array(wasm.memory.buffer);
    }
    return cachedFloat64ArrayMemory0;
}

function getStringFromWasm0(ptr, len) {
    ptr = ptr >>> 0;
    return decodeText(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}

let cachedUint32ArrayMemory0 = null;
function getUint32ArrayMemory0() {
    if (cachedUint32ArrayMemory0 === null || cachedUint32ArrayMemory0.byteLength === 0) {
        cachedUint32ArrayMemory0 = new Uint32Array(wasm.memory.buffer);
    }
    return cachedUint32ArrayMemory0;
}

let cachedUint8ArrayMemory0 = null;
function getUint8ArrayMemory0() {
    if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
        cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
    }
    return cachedUint8ArrayMemory0;
}

function passArray32ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 4, 4) >>> 0;
    getUint32ArrayMemory0().set(arg, ptr / 4);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function passArrayF64ToWasm0(arg, malloc) {
    const ptr = malloc(arg.length * 8, 8) >>> 0;
    getFloat64ArrayMemory0().set(arg, ptr / 8);
    WASM_VECTOR_LEN = arg.length;
    return ptr;
}

function takeFromExternrefTable0(idx) {
    const value = wasm.__wbindgen_externrefs.get(idx);
    wasm.__wbindgen_export3(idx);
    return value;
}

let cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
cachedTextDecoder.decode();
const MAX_SAFARI_DECODE_BYTES = 2146435072;
let numBytesDecoded = 0;
function decodeText(bytes) {
    numBytesDecoded += bytes.length;
    if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
        cachedTextDecoder = new TextDecoder('utf-8', { ignoreBOM: true });
        cachedTextDecoder.decode();
        numBytesDecoded = bytes.length;
    }
    return cachedTextDecoder.decode(bytes);
}

let WASM_VECTOR_LEN = 0;

let wasmModule, wasmInstance, wasm;
function __wbg_finalize_init(instance, module) {
    wasmInstance = instance;
    wasm = instance.exports;
    wasmModule = module;
    cachedDataViewMemory0 = null;
    cachedFloat64ArrayMemory0 = null;
    cachedUint32ArrayMemory0 = null;
    cachedUint8ArrayMemory0 = null;
    wasm.__wbindgen_start();
    return wasm;
}

async function __wbg_load(module, imports) {
    if (typeof Response === 'function' && module instanceof Response) {
        if (!module.ok) {
            throw new Error(`failed to fetch Wasm: ${module.status} ${module.statusText} fetching '${module.url}'`);
        }

        if (typeof WebAssembly.instantiateStreaming === 'function') {
            try {
                return await WebAssembly.instantiateStreaming(module, imports);
            } catch (e) {
                const validResponse = expectedResponseType(module.type);

                if (validResponse && module.headers.get('Content-Type') !== 'application/wasm') {
                    console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);

                } else { throw e; }
            }
        }

        const bytes = await module.arrayBuffer();
        return await WebAssembly.instantiate(bytes, imports);
    } else {
        const instance = await WebAssembly.instantiate(module, imports);

        if (instance instanceof WebAssembly.Instance) {
            return { instance, module };
        } else {
            return instance;
        }
    }

    function expectedResponseType(type) {
        switch (type) {
            case 'basic': case 'cors': case 'default': return true;
        }
        return false;
    }
}

function initSync(module) {
    if (wasm !== undefined) return wasm;


    if (module !== undefined) {
        if (Object.getPrototypeOf(module) === Object.prototype) {
            ({module} = module)
        } else {
            console.warn('using deprecated parameters for `initSync()`; pass a single object instead')
        }
    }

    const imports = __wbg_get_imports();
    if (!(module instanceof WebAssembly.Module)) {
        module = new WebAssembly.Module(module);
    }
    const instance = new WebAssembly.Instance(module, imports);
    return __wbg_finalize_init(instance, module);
}

let __wbg_init_promise;
async function __wbg_init(module_or_path) {
    if (wasm !== undefined) return wasm;
    if (__wbg_init_promise === undefined) {
        __wbg_init_promise = __wbg_init_once(module_or_path);
        __wbg_init_promise.catch(() => { __wbg_init_promise = undefined; });
    }
    return __wbg_init_promise;
}

async function __wbg_init_once(module_or_path) {

    if (module_or_path !== undefined) {
        if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
            ({module_or_path} = module_or_path)
        } else {
            console.warn('using deprecated parameters for the initialization function; pass a single object instead')
        }
    }

    if (module_or_path === undefined) {
        module_or_path = new URL('stump_core_bg.wasm', import.meta.url);
    }
    const imports = __wbg_get_imports();

    if (typeof module_or_path === 'string' || (typeof Request === 'function' && module_or_path instanceof Request) || (typeof URL === 'function' && module_or_path instanceof URL)) {
        module_or_path = fetch(module_or_path);
    }

    const { instance, module } = await __wbg_load(await module_or_path, imports);

    return __wbg_finalize_init(instance, module);
}

export { initSync, __wbg_init as default };
