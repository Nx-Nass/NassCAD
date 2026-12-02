/* NASSCAD — OpenSCAD worker (module worker).
 *
 * Runs the official OpenSCAD engine compiled to WebAssembly (openscad.js + openscad.wasm,
 * OpenSCAD 2026.07.26, GPL-3.0-or-later build of the GPL-2.0-or-later sources). Each job gets a fresh engine instance
 * (OpenSCAD's main() runs once per instance); the compiled WebAssembly module is cached,
 * so a new instance costs a few milliseconds.
 *
 * Message in : { id, files:[{path, data}], args:[...], outputs:[paths], libs:[names], fonts:bool }
 * Messages out: { id, line, err }  — every stdout / stderr line, as it is printed
 *               { id, done:true, rc, outputs:{path: Uint8Array}, ms }
 *               { id, done:true, error }
 *
 * Commentaires en français, textes visibles en anglais.
 */
// ?v= : version du moteur — un openscad.js en cache ne doit jamais rencontrer un openscad.wasm d'une autre version
import OpenSCAD from './openscad.js?v=2026.07.26-rounding2';

let wasmMod = null, stackNames = null;
const archives = new Map();   // nom → Promise<[{path, data}]>

async function engineModule() {
  if (wasmMod) return wasmMod;
  const url = new URL('openscad.wasm?v=2026.07.26-rounding2', import.meta.url);
  try { wasmMod = await WebAssembly.compileStreaming(fetch(url)); }
  catch (_) {   // serveur sans type application/wasm : repli
    const buf = await (await fetch(url)).arrayBuffer();
    wasmMod = await WebAssembly.compile(buf);
  }
  return wasmMod;
}
// Noms (minifiés) des exports utiles pour déplacer la pile, lus dans openscad.js
async function engineStackNames() {
  if (stackNames) return stackNames;
  let g = '';
  try { g = await (await fetch(new URL('openscad.js?v=2026.07.26-rounding2', import.meta.url))).text(); } catch (_) {}
  const pick = n => { const m = g.match(new RegExp(n + '=wasmExports\\["([^"]+)"\\]')); return m ? m[1] : null; };
  stackNames = { restore: pick('__emscripten_stack_restore'), current: pick('_emscripten_stack_get_current'), memalign: pick('_emscripten_builtin_memalign') };
  return stackNames;
}

// ── Lecteur ZIP minimal (stocké ou deflate), via DecompressionStream ──
async function inflateRaw(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  const out = new Response(new Blob([bytes]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}
async function readZip(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(buf);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a ZIP archive');
  const n = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const files = [];
  const td = new TextDecoder();
  for (let k = 0; k < n; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('corrupt ZIP directory');
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const loc = dv.getUint32(p + 42, true);
    const name = td.decode(u8.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/')) continue;
    const lnlen = dv.getUint16(loc + 26, true), lxlen = dv.getUint16(loc + 28, true);
    const start = loc + 30 + lnlen + lxlen;
    const raw = u8.subarray(start, start + csize);
    let data;
    if (method === 0) data = raw.slice();
    else if (method === 8) data = await inflateRaw(raw);
    else throw new Error('unsupported ZIP compression in ' + name);
    files.push({ path: name, data });
  }
  return files;
}
function archive(name) {
  if (!archives.has(name)) {
    archives.set(name, (async () => {
      const res = await fetch(new URL(name + '?v=20261120b', import.meta.url));   // le ?v= suit les mises à jour des archives (cache 7 jours)
      if (!res.ok) throw new Error(name + ': HTTP ' + res.status);
      return readZip(await res.arrayBuffer());
    })().catch(e => { archives.delete(name); throw e; }));
  }
  return archives.get(name);
}

function mkdirs(FS, path) {
  const parts = path.split('/').filter(Boolean);
  let cur = '';
  for (let i = 0; i < parts.length - 1; i++) {
    cur += '/' + parts[i];
    try { FS.mkdir(cur); } catch (_) { /* existe déjà */ }
  }
}

self.onmessage = async (ev) => {
  const job = ev.data || {};
  const id = job.id;
  const t0 = performance.now();
  try {
    const mod = await engineModule();
    const SN = await engineStackNames();
    let exportsOf = null;
    const mounts = [];
    if (job.fonts) mounts.push(archive('openscad-fonts.zip').then(f => ['/fonts/', f]));
    for (const lib of job.libs || []) mounts.push(archive('openscad-lib-' + lib + '.zip').then(f => ['/libraries/' + lib + '/', f]));
    const mounted = await Promise.all(mounts);

    const M = await OpenSCAD({
      noInitialRun: true,
      instantiateWasm: (imports, ok) => { WebAssembly.instantiate(mod, imports).then(inst => { exportsOf = inst.exports; ok(inst, mod); }); return {}; },
      locateFile: f => new URL(f, import.meta.url).toString(),
      print: t => self.postMessage({ id, line: t, err: false }),
      printErr: t => self.postMessage({ id, line: t, err: true }),
      preRun: [m => { m.ENV.OPENSCADPATH = '/libraries'; m.ENV.FONTCONFIG_FILE = '/fonts/fonts.conf'; m.ENV.FONTCONFIG_PATH = '/fonts'; }]
    });
    const FS = M.FS;
    for (const [root, files] of mounted) {
      for (const f of files) { mkdirs(FS, root + f.path); FS.writeFile(root + f.path, f.data); }
    }
    for (const f of job.files || []) { mkdirs(FS, f.path); FS.writeFile(f.path, f.data); }
    try { FS.mkdir('/work'); } catch (_) {}
    // le répertoire courant reste « / » : OpenSCAD y cherche « libraries » et « fonts »
    // (chemins relatifs à l'application) ; use<>, include<> et import() partent du
    // dossier du fichier principal (/work), comme sur le bureau.

    // Pile : OpenSCAD WebAssembly est lié avec la pile emscripten par défaut (64 Ko, sous les
    // données statiques). Une récursion OpenSCAD de ~200 niveaux la fait déborder. On la déplace
    // dans un bloc de 32 Mo pris sur le tas : la récursion va alors aussi loin que la pile native
    // le permet. Exports retrouvés par leur nom dans openscad.js, vérifiés avant usage.
    const X = exportsOf || {};
    const restore = X[SN.restore], current = X[SN.current], memalign = X[SN.memalign];
    if (typeof restore === 'function' && typeof current === 'function' && typeof memalign === 'function') {
      const sp = current(), SZ = 32 << 20;
      if (sp > 0 && sp < (16 << 20)) { const base = memalign(16, SZ); if (base) restore(base + SZ); }
    }

    let rc;
    try { rc = M.callMain(job.args || []); }
    catch (e) {
      rc = (e && e.excPtr != null) ? 'uncaught C++ exception' : String(e && e.message || e);
      if (e instanceof RangeError || /call stack/i.test(rc))
        self.postMessage({ id, line: 'ERROR: Recursion too deep for the browser (' + rc + '). The browser limits the stack to a few hundred nested calls; the NASSCAD desktop app runs OpenSCAD with a full-size stack.', err: true });
    }

    const outputs = {}, transfer = [];
    for (const p of job.outputs || []) {
      try { const d = FS.readFile(p); outputs[p] = d; transfer.push(d.buffer); } catch (_) { /* pas produit */ }
    }
    self.postMessage({ id, done: true, rc, outputs, ms: Math.round(performance.now() - t0) }, transfer);
  } catch (e) {
    self.postMessage({ id, done: true, error: String(e && e.message || e), ms: Math.round(performance.now() - t0) });
  }
};
