// NASSCAD — Manifold audit (STEP import / export round-trip + OpenSCAD built-in examples)
// À coller dans la console DevTools (F12) de NASSCAD, une fois MEDUSA ARRÊTÉ, une fois MEDUSA LANCÉ.
// Le script demande un dossier (ex. FICHIERS_3D\FICHIERS_STEP_NIST), importe chaque .stp/.step,
// vérifie chaque corps (soudure exacte au bit près + arêtes orientées), exporte en STEP par le
// VRAI chemin du bouton Export, réimporte le fichier exporté et vérifie de nouveau.
// Rapport : NASSCAD_manifold_audit_<medusa|wasm>_<date>.json (téléchargé) + tableau en console.
// Critère « manifold » : chaque arête partagée par exactement deux triangles, une fois dans
// chaque sens (2-variété fermée ET orientée) — c'est ce qu'exige Manifold pour un solide.
(async () => {
  'use strict';
  const MAX_FILE_MB = 60;                     // au-delà : ignoré (ajuster si besoin)
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // ── Vérification topologique d'un corps (repère monde) ─────────────────
  function check(o) {
    const m = o.mesh; m.updateMatrixWorld(true);
    const g = m.geometry, p = g.attributes.position, e = m.matrixWorld.elements;
    const n = p.count, f = new Float32Array(3), u = new Uint32Array(f.buffer);
    const key = new Map(), remap = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      f[0] = e[0]*x + e[4]*y + e[8]*z + e[12]; f[1] = e[1]*x + e[5]*y + e[9]*z + e[13]; f[2] = e[2]*x + e[6]*y + e[10]*z + e[14];
      const k = u[0] + ',' + u[1] + ',' + u[2];
      let r = key.get(k); if (r === undefined) { r = key.size; key.set(k, r); } remap[i] = r;
    }
    const flip = m.matrixWorld.determinant() < 0;
    const ix = g.index, nT = ix ? ix.count / 3 : n / 3, E = new Map();
    let degen = 0;
    for (let t = 0; t < nT; t++) {
      let a = remap[ix ? ix.getX(3*t) : 3*t], b = remap[ix ? ix.getX(3*t+1) : 3*t+1], c = remap[ix ? ix.getX(3*t+2) : 3*t+2];
      if (flip) { const s = b; b = c; c = s; }
      if (a === b || b === c || a === c) { degen++; continue; }
      for (const [s, d] of [[a, b], [b, c], [c, a]]) {
        const k = s < d ? s * 4294967296 + d : d * 4294967296 + s;
        let v = E.get(k); if (!v) E.set(k, v = [0, 0]); v[s < d ? 0 : 1]++;
      }
    }
    let naked = 0, over = 0, orient = 0;
    for (const [fw, rv] of E.values()) { const c = fw + rv; if (c === 1) naked++; else if (c > 2) over++; else if (fw !== 1) orient++; }
    return { name: o.name, tris: nT, naked, over, orient, degen, ok: E.size > 0 && !naked && !over && !orient };
  }
  function clearScene() {
    objs.forEach(o => { scene.remove(o.mesh); try { o.mesh.geometry.dispose(); } catch (_) {} });
    objs.length = 0; selObjs = []; try { _csgTree.clear(); } catch (_) {}
  }
  async function settle() {   // l'import peut finir en tâche de fond : attendre que la scène se stabilise
    let last = -1, stable = 0;
    for (let i = 0; i < 600 && stable < 6; i++) { await sleep(500); if (objs.length === last) stable++; else { stable = 0; last = objs.length; } }
  }
  async function importOne(file) {
    clearScene();
    if (window.NASSCAD_STEP_TUNING) NASSCAD_STEP_TUNING.cacheOff = true;
    if (/\.(igs|iges)$/i.test(file.name)) await importIGES(file); else await importSTEP(file);
    await settle();
    return objs.map(check);
  }
  async function exportReal() {   // même chemin que le bouton Export ▸ STEP (fichier capté en mémoire)
    const chunks = [];
    const fh = { createWritable: async () => ({ write: async b => { chunks.push(b); }, close: async () => {} }) };
    await _expSTEPRun(objs.slice(), { silent: true, fileHandle: fh });
    return new Blob(chunks);
  }
  const sum = L => ({ bodies: L.length, manifold: L.filter(b => b.ok).length });

  // ── Mode ────────────────────────────────────────────────────────────────
  const probe = await _stepMedusaProbe();
  const mode = probe.ok ? 'medusa' : 'wasm';
  console.log('%cNASSCAD manifold audit — mode: ' + mode.toUpperCase() + (probe.ok ? ' (MEDUSA ' + probe.version + ')' : ' (' + probe.why + ')'), 'font-weight:bold');

  // ── Dossier de fichiers STEP ───────────────────────────────────────────
  const dir = await showDirectoryPicker({ id: 'nasscad-audit', mode: 'read' });
  const files = [];
  async function walk(d, path) {
    for await (const [name, h] of d.entries()) {
      if (h.kind === 'directory') await walk(h, path + name + '/');
      else if (/\.(stp|step|igs|iges)$/i.test(name)) files.push({ h, path: path + name });
    }
  }
  await walk(dir, '');
  files.sort((a, b) => a.path.localeCompare(b.path));
  console.log(files.length + ' file(s) found');

  const report = { mode, medusa: probe.ok ? probe.version : null, date: new Date().toISOString(), step: [], openscad: [] };
  for (const [i, it] of files.entries()) {
    const file = await it.h.getFile();
    const row = { file: it.path, mb: +(file.size / 1048576).toFixed(2) };
    if (row.mb > MAX_FILE_MB) { row.skipped = 'size'; report.step.push(row); continue; }
    const t0 = performance.now();
    try {
      const imp = await importOne(file);
      row.importMs = Math.round(performance.now() - t0);
      row.import = sum(imp); row.importBad = imp.filter(b => !b.ok);
      const t1 = performance.now();
      const blob = await exportReal();
      row.exportMs = Math.round(performance.now() - t1); row.exportBytes = blob.size;
      const txt = await blob.text();
      row.exportDecl = {
        solids: (txt.match(/\b(MANIFOLD_SOLID_BREP|BREP_WITH_VOIDS|FACETED_BREP|TESSELLATED_SOLID)\s*\(/g) || []).length,
        openShells: (txt.match(/\b(OPEN_SHELL|TESSELLATED_SHELL)\s*\(/g) || []).length
      };
      const back = await importOne(new File([blob], file.name.replace(/\.\w+$/, '') + '_roundtrip.stp'));
      row.roundtrip = sum(back); row.roundtripBad = back.filter(b => !b.ok);
    } catch (e) { row.error = String(e && e.message || e); }
    report.step.push(row);
    console.log(`[${i + 1}/${files.length}] ${it.path}  import ${row.import ? row.import.manifold + '/' + row.import.bodies : '-'}  ` +
      `export solids ${row.exportDecl ? row.exportDecl.solids : '-'} open ${row.exportDecl ? row.exportDecl.openShells : '-'}  ` +
      `round-trip ${row.roundtrip ? row.roundtrip.manifold + '/' + row.roundtrip.bodies : '-'}${row.error ? '  ERROR ' + row.error : ''}`);
  }

  // ── OpenSCAD : exemples intégrés, rendu F6 puis export STEP aller-retour ──
  if (window.NASSOpenSCAD) {
    const O = NASSOpenSCAD, S = O._state;
    const idle = async () => { for (let i = 0; i < 2400 && (S.busy || S.queued); i++) await sleep(250); };
    for (const [name, v] of Object.entries(O.examples)) {
      const code = typeof v === 'string' ? v : (v && v.code) || '';
      if (!code) continue;
      const row = { example: name };
      try {
        clearScene(); S.obj = null;
        O.openFile(new File([code], name.replace(/\W+/g, '_') + '.scad'));
        await sleep(300); await idle(); await sleep(200); await idle();
        await O.run('render'); await idle();
        if (!S.obj || objs.indexOf(S.obj) < 0) { row.error = 'no geometry'; report.openscad.push(row); continue; }
        row.render = check(S.obj);
        const blob = await exportReal();
        const back = await importOne(new File([blob], 'oscad_roundtrip.stp'));
        row.roundtrip = sum(back); row.roundtripBad = back.filter(b => !b.ok);
      } catch (e) { row.error = String(e && e.message || e); }
      report.openscad.push(row);
      console.log(`OpenSCAD ${name}: render ${row.render ? (row.render.ok ? 'manifold' : 'NOT manifold') : '-'}  round-trip ${row.roundtrip ? row.roundtrip.manifold + '/' + row.roundtrip.bodies : '-'}${row.error ? '  ERROR ' + row.error : ''}`);
    }
    try { O.close(); } catch (_) {}
  }

  // ── Synthèse ───────────────────────────────────────────────────────────
  const tot = k => report.step.reduce((a, r) => a + (r[k] ? r[k].bodies : 0), 0);
  const ok = k => report.step.reduce((a, r) => a + (r[k] ? r[k].manifold : 0), 0);
  report.total = { importBodies: tot('import'), importManifold: ok('import'), roundtripBodies: tot('roundtrip'), roundtripManifold: ok('roundtrip') };
  console.table(report.step.map(r => ({ file: r.file, import: r.import && r.import.manifold + '/' + r.import.bodies,
    exportOpen: r.exportDecl && r.exportDecl.openShells, roundtrip: r.roundtrip && r.roundtrip.manifold + '/' + r.roundtrip.bodies, error: r.error || '' })));
  console.log('%cTOTAL — import ' + report.total.importManifold + '/' + report.total.importBodies + ' manifold, round-trip ' +
    report.total.roundtripManifold + '/' + report.total.roundtripBodies, 'font-weight:bold');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 1)], { type: 'application/json' }));
  a.download = 'NASSCAD_manifold_audit_' + mode + '_' + report.date.slice(0, 19).replace(/[:T]/g, '-') + '.json';
  document.body.appendChild(a); a.click(); a.remove();
  clearScene();
})();
