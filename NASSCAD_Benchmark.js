// NASSCAD import / export benchmark — read + STEP round trip, one JSON report.
// Usage : open NASSCAD_V4_7_0.htm (MEDUSA started or not), F12 > Console,
// paste this whole file, press Enter, pick the test folder (e.g. FICHIERS_3D).
// The report NASSCAD_benchmark_<engine>.json is downloaded at the end.
// Commentaires en français, messages en anglais.
(async () => {
  const EXT = /\.(stp|step|igs|iges)$/i;
  const MAX_MB = +(window.BENCH_MAX_MB || 400);          // fichiers plus gros : ignorés
  const T_IMPORT = 900e3, T_EXPORT = 900e3;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const logs = [];
  const L0 = window.nasLog;
  window.nasLog = function (a, b) { logs.push(a + ' ' + b); return L0.apply(this, arguments); };
  window.confirm = () => true;

  const pick = () => new Promise(res => {
    const i = document.createElement('input'); i.type = 'file'; i.webkitdirectory = true; i.multiple = true;
    i.onchange = () => res([...i.files]); i.click();
  });
  const files = (await pick()).filter(f => EXT.test(f.name) && f.size <= MAX_MB * 1048576);
  // un même nom n'est testé qu'une fois
  const seen = new Set(), list = files.filter(f => !seen.has(f.name) && seen.add(f.name));
  console.log(`[bench] ${list.length} file(s) to test`);

  const clear = () => {
    objs.forEach(o => { scene.remove(o.mesh); o.mesh.geometry.dispose(); _matAll(o.mesh.material).forEach(m => m.dispose()); });
    objs = []; selObjs = []; objCnt = 0; try { _csgTree.clear(); } catch (_) {}
  };
  const probe = () => {
    let tri = 0, wt = 0, nm = 0, vol = 0; const pal = {};
    for (const o of objs) {
      const g = o.mesh.geometry, P = g.attributes.position.array, I = g.index ? g.index.array : null, n = I ? I.length : P.length / 3;
      tri += n / 3;
      const mats = Array.isArray(o.mesh.material) ? o.mesh.material : [o.mesh.material];
      const h = '#' + mats[0].color.getHexString(); pal[h] = (pal[h] || 0) + n / 3;
      o.isManifold = undefined; if (nasEnsureManifold(o) === true) wt++; else nm++;
      o.mesh.updateMatrixWorld(); const e = o.mesh.matrixWorld.elements;
      const det = e[0]*(e[5]*e[10]-e[6]*e[9]) - e[4]*(e[1]*e[10]-e[2]*e[9]) + e[8]*(e[1]*e[6]-e[2]*e[5]);
      let v = 0;
      for (let t = 0; t < n; t += 3) {
        const a = 3*(I?I[t]:t), b = 3*(I?I[t+1]:t+1), c = 3*(I?I[t+2]:t+2);
        v += P[a]*(P[b+1]*P[c+2]-P[b+2]*P[c+1]) - P[a+1]*(P[b]*P[c+2]-P[b+2]*P[c]) + P[a+2]*(P[b]*P[c+1]-P[b+1]*P[c]);
      }
      vol += Math.abs(v / 6 * det);
    }
    let sheets = 0;
    for (const l of logs) { const m = /(\d+) body\(ies\) are open surfaces by design/.exec(l); if (m) sheets = +m[1]; }
    const top = Object.entries(pal).sort((a, b) => b[1] - a[1])[0];
    return { n: objs.length, tris: tri, watertight: wt, nonManifold: nm, sheets, vol: +vol.toPrecision(6), colour: top ? top[0] : null };
  };
  const importOne = async (file) => {
    logs.length = 0; clear(); const t0 = performance.now();
    importMesh({ target: { files: [file], value: '' } });
    let last = -1, stable = 0;
    while (performance.now() - t0 < T_IMPORT) {
      await sleep(1500);
      const fin = logs.some(l => /perf-step\].*total|Import (STEP|IGES)|IGES:.*(bod|surface)|import from geometry cache|failed|ERROR/.test(l));
      if (objs.length === last && fin && (objs.length > 0 || performance.now() - t0 > 60e3)) stable++; else stable = 0;
      last = objs.length; if (stable >= 2) break;
    }
    return { t: +((performance.now() - t0) / 1000).toFixed(1), ...probe(), errors: logs.filter(l => /^ERROR/.test(l)).slice(-3) };
  };
  const engine = (typeof _boosterState !== 'undefined' && _boosterState) ? 'MEDUSA' : 'WASM';
  const rep = { engine, date: new Date().toISOString(), ua: navigator.userAgent, files: [] };

  for (let k = 0; k < list.length; k++) {
    const f = list[k], R = { file: f.webkitRelativePath || f.name, mb: +(f.size / 1048576).toFixed(2) };
    console.log(`[bench] ${k + 1}/${list.length} ${R.file}`);
    try {
      R.read = await importOne(f);
      if (R.read.n && /\.(stp|step)$/i.test(f.name)) {
        // aller-retour STEP : export capturé, puis relu
        let blob = null, err = null;
        const S0 = window._nasStepSave, D0 = window._nasDownload;
        window._nasStepSave = async (n, b) => { blob = b; };
        window._nasDownload = async (n, b) => { blob = b instanceof Blob ? b : new Blob([b]); };
        globalThis._stepExportConfig = { fusionMode: 'ROBUST', logStats: false, apVersion: 'AP242' };
        const te = performance.now();
        _expSTEPRun(objs.slice(), { baseName: 'bench' }).catch(e => { err = String((e && e.message) || e); });
        while (!blob && !err && performance.now() - te < T_EXPORT) await sleep(1000);
        window._nasStepSave = S0; window._nasDownload = D0;
        R.export = { t: +((performance.now() - te) / 1000).toFixed(1), bytes: blob ? blob.size : 0, error: err || (blob ? null : 'timeout') };
        if (blob) R.reread = await importOne(new File([blob], 'bench_' + f.name.replace(/\.[^.]+$/, '') + '.stp'));
      }
    } catch (e) { R.crash = String((e && e.message) || e); }
    rep.files.push(R);
  }
  clear();
  // synthèse
  const S = { files: rep.files.length, readOk: 0, bodies: 0, sheets: 0, watertight: 0, exportOk: 0, rtSameBodies: 0, rtSameWatertight: 0, rtSameColour: 0, rtVolume1pct: 0, rtTested: 0 };
  for (const r of rep.files) {
    if (r.read && r.read.n) { S.readOk++; S.bodies += r.read.n; S.sheets += r.read.sheets; S.watertight += r.read.watertight; }
    if (r.export && !r.export.error) S.exportOk++;
    if (r.reread) {
      S.rtTested++;
      if (r.reread.n === r.read.n) S.rtSameBodies++;
      if (r.reread.watertight >= r.read.watertight) S.rtSameWatertight++;
      if (r.reread.colour === r.read.colour) S.rtSameColour++;
      if (Math.abs(r.reread.vol - r.read.vol) <= 0.01 * Math.max(1e-9, r.read.vol)) S.rtVolume1pct++;
    }
  }
  S.watertightOfSolids = +(100 * S.watertight / Math.max(1, S.bodies - S.sheets)).toFixed(1);
  rep.summary = S;
  console.log('[bench] summary', S);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(rep, null, 1)], { type: 'application/json' }));
  a.download = `NASSCAD_benchmark_${engine}.json`; a.click();
  window.nasLog = L0;
})();
