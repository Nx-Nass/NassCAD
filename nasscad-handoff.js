/* NASSCAD hand-off — shared by the nasscad.com guide pages and the application.
 *
 * Guide pages (no data-role): every <div class="nass-drop"> becomes a drop zone.
 * The dropped file is kept for a few minutes in this browser's IndexedDB and the
 * application opens in the same tab and imports it. Nothing is uploaded.
 *   data-accept=".stp,.step"  accepted extensions (default: every supported format)
 *   data-then="stl"           after the import, offer "Export as STL"
 *                             (stl, stl-ascii, 3mf, obj, glb, gltf, step, iges, ifc, section)
 *   data-label="STEP"         format name shown in the zone
 *   data-demo="engine"        adds a link to a NassScript demo (engine, solar)
 *
 * Application (<script ... data-role="app">):
 *   ?open=handoff  import the file left by a guide page, then delete it
 *   &then=stl      show a bar with the matching export button
 *   ?demo=engine   run a NassScript demo (engine, solar)
 *   ?gen=gear      open a generator (gear, screw, nut, pipe)
 *   ?openscad      open the OpenSCAD editor
 *   and anywhere in the window: drop model files to import them, one .json project to open it,
 *   or a .scad file (with the files it uses) to open it in OpenSCAD.
 *
 * Commentaires en français dans le code, textes visibles en anglais.
 */
(function () {
  'use strict';
  var DB = 'nasscad-handoff', STORE = 'pending', KEY = 'file';
  var MAX_AGE = 15 * 60 * 1000;          // un fichier laissé plus de 15 min n'est plus ouvert
  var APP = 'NASSCAD_V4_7_0.htm';
  // mêmes extensions que le sélecteur Import de l'application (#fi-import)
  var MODEL_EXTS = ['stl', 'obj', '3mf', 'amf', 'glb', 'gltf', 'ply', 'fbx', 'stp', 'step', 'stpz', 'stpx', 'stpxml', 'p21', 'igs', 'iges', 'ifc'];
  var GLTF_SIDE = ['bin', 'png', 'jpg', 'jpeg', 'webp', 'ktx2'];   // compagnons d'un .gltf texte
  var EXPORTS = { 'stl': 'stl', 'stl-ascii': 'stl-ascii', '3mf': '3mf', 'obj': 'obj', 'glb': 'glb', 'gltf': 'gltf',
                  'step': 'nassgeom', 'iges': 'iges', 'ifc': 'ifc', 'section': 'section' };
  var NAMES = { 'stl': 'STL', 'stl-ascii': 'STL (ASCII)', '3mf': '3MF', 'obj': 'OBJ', 'glb': 'GLB', 'gltf': 'glTF',
                'step': 'STEP', 'iges': 'IGES', 'ifc': 'IFC', 'section': 'a DXF or SVG section' };
  var script = document.currentScript;
  var role = script && script.getAttribute('data-role');

  function track(name, params) {
    try {
      // dans l'application, _gaTrack ajoute la version ; sur le site, nasscad-analytics.js
      if (typeof window._gaTrack === 'function') window._gaTrack(name, params || {});
      else if (typeof window.nasscadTrackEvent === 'function') window.nasscadTrackEvent(name, params || {});
    } catch (_) {}
  }
  function extOf(name) { var m = /\.([a-z0-9]+)$/i.exec(name || ''); return m ? m[1].toLowerCase() : ''; }

  // ── IndexedDB : un seul enregistrement, écrit par la page, lu une fois par l'appli ──
  function openDb() {
    return new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('IndexedDB unavailable')); return; }
      var rq;
      try { rq = indexedDB.open(DB, 1); } catch (e) { reject(e); return; }
      rq.onupgradeneeded = function () { rq.result.createObjectStore(STORE); };
      rq.onsuccess = function () { resolve(rq.result); };
      rq.onerror = function () { reject(rq.error || new Error('IndexedDB error')); };
    });
  }
  function putRecord(rec) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(rec, KEY);
        tx.oncomplete = function () { db.close(); resolve(); };
        tx.onerror = tx.onabort = function () { db.close(); reject(tx.error || new Error('IndexedDB write failed')); };
      });
    });
  }
  // un fichier déposé dont l'ouverture n'a pas abouti (onglet fermé…) ne reste pas
  // (sans créer la base chez qui n'a jamais déposé de fichier)
  function purgeStale() {
    if (!window.indexedDB || typeof indexedDB.databases !== 'function') return Promise.resolve();
    return indexedDB.databases().then(function (list) {
      if (!list.some(function (d) { return d.name === DB; })) return;
      return openDb().then(function (db) {
        return new Promise(function (resolve) {
          var tx = db.transaction(STORE, 'readwrite'), st = tx.objectStore(STORE);
          var rq = st.get(KEY);
          rq.onsuccess = function () { var r = rq.result; if (r && !(Date.now() - (r.t || 0) <= MAX_AGE)) st.delete(KEY); };
          tx.oncomplete = tx.onerror = tx.onabort = function () { db.close(); resolve(); };
        });
      });
    }).catch(function () {});
  }
  function takeRecord() {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, 'readwrite'), st = tx.objectStore(STORE), out = null;
        var rq = st.get(KEY);
        rq.onsuccess = function () { out = rq.result || null; st.delete(KEY); };
        tx.oncomplete = function () { db.close(); resolve(out); };
        tx.onerror = tx.onabort = function () { db.close(); reject(tx.error || new Error('IndexedDB read failed')); };
      });
    });
  }

  // ════════════════════════════ Pages du site ════════════════════════════
  var CSS =
    '.nass-drop{position:relative;margin:28px 0;padding:30px 24px;border:2px dashed #93a9d6;border-radius:16px;background:#fff;text-align:center;transition:background .15s,border-color .15s}' +
    '.nass-drop.over{background:#eef3fd;border-color:#1d4ed8}' +
    '.nass-drop .nd-title{display:block;font:700 21px/1.3 Inter,"Inter Fallback",Arial,sans-serif;color:#132139;margin:0 0 8px}' +
    '.nass-drop .nd-sub{display:block;color:#526579;font-size:15px;margin:0 0 18px}' +
    '.nass-drop .nd-row{display:flex;flex-wrap:wrap;gap:12px;justify-content:center}' +
    '.nass-drop .nd-btn{display:inline-block;cursor:pointer;border:1px solid #1d4ed8;background:#1d4ed8;color:#fff;border-radius:8px;padding:11px 18px;font:600 15px/1.4 "DM Sans","DM Sans Fallback",Arial,sans-serif;text-decoration:none}' +
    '.nass-drop .nd-btn[disabled]{opacity:.6;cursor:progress}' +
    '.nass-drop .nd-btn.nd-alt{background:#fff;color:#1d4ed8}' +
    '.nass-drop .nd-btn:focus-visible{outline:3px solid #ea580c;outline-offset:3px}' +
    '.nass-drop .nd-note{display:block;color:#64748b;font-size:13px;margin:16px 0 0}' +
    '.nass-drop .nd-msg{display:block;color:#b42318;font-size:14px;margin:12px 0 0;min-height:1em}' +
    '.nass-drop .nd-msg.nd-ok{color:#15803d}' +
    '.nass-drop input[type=file]{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}' +
    '@media(max-width:700px){.nass-drop .nd-btn{width:100%}}';

  function mountZone(el) {
    var accept = (el.getAttribute('data-accept') || MODEL_EXTS.map(function (e) { return '.' + e; }).join(',')).toLowerCase();
    var then = (el.getAttribute('data-then') || '').toLowerCase();
    var label = el.getAttribute('data-label') || '3D or CAD';
    var demo = el.getAttribute('data-demo') || '';
    var exts = accept.split(',').map(function (s) { return s.trim().replace(/^\./, ''); }).filter(Boolean);
    var thenName = EXPORTS[then] ? NAMES[then] : '';
    // « an STL », « an IGES », mais « a STEP », « a 3D »
    var article = /^(STL|SVG|OBJ|AMF|FBX|[aeiou])/i.test(label) ? 'an' : 'a';
    el.innerHTML = '';
    var title = document.createElement('span'); title.className = 'nd-title';
    title.textContent = 'Drop ' + article + ' ' + label + ' file here' + (thenName ? ' to convert it to ' + thenName : ' to open it');
    var sub = document.createElement('span'); sub.className = 'nd-sub';
    sub.textContent = 'NASSCAD opens in this tab and reads the file on your computer. Nothing is uploaded.';
    var row = document.createElement('span'); row.className = 'nd-row';
    var input = document.createElement('input'); input.type = 'file'; input.accept = accept; input.tabIndex = -1;
    input.setAttribute('aria-hidden', 'true');
    var pick = document.createElement('button'); pick.type = 'button'; pick.className = 'nd-btn';
    pick.textContent = 'Choose a file';
    pick.addEventListener('click', function () { input.click(); });
    row.appendChild(pick);
    if (demo === 'engine' || demo === 'solar') {
      var ex = document.createElement('a'); ex.className = 'nd-btn nd-alt';
      ex.href = APP + '?demo=' + demo;
      ex.textContent = demo === 'solar' ? 'No file? Watch the solar system demo' : 'No file? Watch the engine demo';
      row.appendChild(ex);
    }
    var note = document.createElement('span'); note.className = 'nd-note';
    note.textContent = 'Accepted: ' + exts.map(function (e) { return '.' + e; }).join(' ');
    var msg = document.createElement('span'); msg.className = 'nd-msg'; msg.setAttribute('role', 'status');
    el.appendChild(title); el.appendChild(sub); el.appendChild(row); el.appendChild(note); el.appendChild(msg); el.appendChild(input);

    function handle(file) {
      if (!file) return;
      var ext = extOf(file.name);
      msg.className = 'nd-msg';
      if (exts.indexOf(ext) < 0) {
        msg.textContent = '“.' + (ext || '?') + '” is not accepted here. Accepted: ' + exts.map(function (e) { return '.' + e; }).join(' ');
        return;
      }
      if (!file.size) { msg.textContent = 'This file is empty.'; return; }
      msg.className = 'nd-msg nd-ok';
      msg.textContent = 'Opening ' + file.name + ' in NASSCAD…';
      pick.disabled = true;
      putRecord({ name: file.name, type: file.type || '', size: file.size, blob: file, then: EXPORTS[then] ? then : '', from: location.pathname, t: Date.now() })
        .then(function () {
          track('file_drop', { file_ext: ext, page: location.pathname, convert_to: then || 'none' });
          location.href = APP + '?open=handoff' + (EXPORTS[then] ? '&then=' + encodeURIComponent(then) : '');
        })
        .catch(function () {
          pick.disabled = false;
          msg.className = 'nd-msg';
          msg.textContent = 'This browser refused to keep the file for NASSCAD (private browsing, or not enough storage). Open NASSCAD and choose Import instead.';
        });
    }
    input.addEventListener('change', function () { handle(input.files && input.files[0]); input.value = ''; });
    el.addEventListener('dragenter', function (e) { e.preventDefault(); el.classList.add('over'); });
    el.addEventListener('dragover', function (e) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; el.classList.add('over'); });
    el.addEventListener('dragleave', function (e) { if (!el.contains(e.relatedTarget)) el.classList.remove('over'); });
    el.addEventListener('drop', function (e) {
      e.preventDefault(); el.classList.remove('over');
      var f = e.dataTransfer && e.dataTransfer.files;
      handle(f && f[0]);
    });
  }

  function initSite() {
    var zones = document.querySelectorAll('.nass-drop');
    if (!zones.length) return;
    if (!document.getElementById('nass-drop-style')) {
      var st = document.createElement('style'); st.id = 'nass-drop-style'; st.textContent = CSS; document.head.appendChild(st);
    }
    for (var i = 0; i < zones.length; i++) mountZone(zones[i]);
    purgeStale();
    // un fichier lâché à côté de la zone ne doit pas remplacer la page
    window.addEventListener('dragover', function (e) { if (hasFiles(e)) e.preventDefault(); });
    window.addEventListener('drop', function (e) { if (hasFiles(e)) e.preventDefault(); });
  }

  // ════════════════════════════ Application ════════════════════════════
  function hasFiles(e) {
    var t = e.dataTransfer && e.dataTransfer.types;
    if (!t) return false;
    for (var i = 0; i < t.length; i++) if (t[i] === 'Files') return true;
    return false;
  }
  function appReady() {
    try { return typeof importMesh === 'function' && Array.isArray(objs) && !!document.body; } catch (_) { return false; }
  }
  function busy() {
    var ov = document.getElementById('csg-overlay');
    return !!ov && ov.classList.contains('vis');
  }
  function objCount() { try { return objs.length; } catch (_) { return 0; } }
  function log(level, text) { try { if (typeof nasLog === 'function') nasLog(level, text); } catch (_) {} }
  function waitFor(test, timeoutMs, stepMs) {
    return new Promise(function (resolve) {
      var t0 = Date.now();
      (function poll() {
        var ok = false; try { ok = !!test(); } catch (_) {}
        if (ok || Date.now() - t0 > timeoutMs) { resolve(ok); return; }
        setTimeout(poll, stepMs || 200);
      })();
    });
  }
  function cleanUrl(keys) {
    try {
      var u = new URL(location.href);
      keys.forEach(function (k) { u.searchParams.delete(k); });
      var q = u.searchParams.toString();
      history.replaceState(history.state, '', u.pathname + (q ? '?' + q : '') + u.hash);
    } catch (_) {}
  }
  function bar(text, actionLabel, action) {
    var old = document.getElementById('nass-handoff-bar'); if (old) old.remove();
    var b = document.createElement('div');
    b.id = 'nass-handoff-bar'; b.setAttribute('role', 'status');
    b.style.cssText = 'position:fixed;top:64px;left:50%;transform:translateX(-50%);z-index:100000;display:flex;align-items:center;gap:12px;' +
      'max-width:calc(100vw - 32px);padding:10px 12px 10px 16px;border-radius:10px;background:#0d1a3a;color:#fff;' +
      'box-shadow:0 8px 28px rgba(0,0,0,.35);font:500 14px/1.4 "DM Sans",Arial,sans-serif';
    var t = document.createElement('span'); t.textContent = text; b.appendChild(t);
    if (actionLabel) {
      var go = document.createElement('button'); go.type = 'button'; go.textContent = actionLabel;
      go.style.cssText = 'cursor:pointer;border:0;border-radius:7px;padding:8px 14px;background:#ea580c;color:#fff;font:600 14px "DM Sans",Arial,sans-serif;white-space:nowrap';
      go.addEventListener('click', function () { b.remove(); action(); });
      b.appendChild(go);
    }
    var x = document.createElement('button'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.textContent = '×';
    x.style.cssText = 'cursor:pointer;border:0;background:transparent;color:#c4d2ed;font:600 20px/1 Arial,sans-serif;padding:0 4px';
    x.addEventListener('click', function () { b.remove(); });
    b.appendChild(x);
    document.body.appendChild(b);
    return b;
  }

  // Fin d'import : la superposition « Import » a été montrée puis cachée de façon stable,
  // ou des objets sont apparus et plus rien ne bouge. Rend le nombre d'objets ajoutés.
  function afterImport(before) {
    return new Promise(function (resolve) {
      var seen = false, quiet = 0, lastN = -1, t0 = Date.now();
      (function poll() {
        var n = objCount(), b = busy();
        if (b) seen = true;
        if (!b && n === lastN) quiet++; else quiet = 0;
        lastN = n;
        var added = n - before;
        if (!b && quiet >= 5 && (added > 0 || (seen && quiet >= 10))) { resolve(Math.max(0, added)); return; }
        if (Date.now() - t0 > 60 * 60 * 1000) { resolve(Math.max(0, added)); return; }
        setTimeout(poll, 300);
      })();
    });
  }

  function importFiles(files) {
    importMesh({ target: { files: files, value: '' } });
  }

  function openHandoff(then) {
    return takeRecord().then(function (rec) {
      cleanUrl(['open', 'then']);
      if (!rec || !rec.blob) { log('WARN', 'Hand-off: no file is waiting. Use Import to open your file.'); return; }
      if (Date.now() - (rec.t || 0) > MAX_AGE) { log('WARN', 'Hand-off: the file left by the page has expired. Use Import to open it again.'); return; }
      var file;
      try { file = new File([rec.blob], rec.name, { type: rec.type || '' }); }
      catch (_) { file = rec.blob; }
      if (extOf(rec.name) === 'scad') {
        track('handoff_import', { file_ext: 'scad', from: rec.from || '', convert_to: 'none' });
        if (window.NASSOpenSCAD) window.NASSOpenSCAD.openFile(file);
        return;
      }
      var before = objCount();
      track('handoff_import', { file_ext: extOf(rec.name), from: rec.from || '', convert_to: then || 'none' });
      // scène vide : les exports prennent le nom du fichier (part.stp → part.stl), cf. _ioExportBaseName
      if (!before) window._ioExportNameHint = rec.name.replace(/\.[^.]+$/, '');
      importFiles([file]);
      if (!EXPORTS[then]) return;
      // l'export est proposé une fois l'import terminé : le clic de l'utilisateur
      // autorise ensuite la boîte d'enregistrement du navigateur
      return afterImport(before).then(function (added) {
        if (!added) return;
        bar('✓ ' + rec.name + ' is open.', 'Export as ' + NAMES[then], function () {
          track('handoff_export', { file_ext: extOf(rec.name), convert_to: then });
          if (typeof doExp === 'function') doExp(EXPORTS[then]);
        });
      });
    }).catch(function () {
      cleanUrl(['open', 'then']);
      log('WARN', 'Hand-off: this browser blocked local storage. Use Import to open your file.');
    });
  }

  function initDrop() {
    var depth = 0, ov = null;
    function show() {
      if (ov) return;
      ov = document.createElement('div');
      ov.id = 'nass-drop-overlay';
      ov.style.cssText = 'position:fixed;inset:0;z-index:100001;pointer-events:none;display:flex;align-items:center;justify-content:center;' +
        'background:rgba(13,26,58,.55);border:4px dashed #93b4ff;box-sizing:border-box;color:#fff;font:700 24px/1.4 Inter,Arial,sans-serif;text-align:center;padding:24px';
      ov.textContent = 'Drop to import into NASSCAD';
      document.body.appendChild(ov);
    }
    function hide() { if (ov) { ov.remove(); ov = null; } depth = 0; }
    window.addEventListener('dragenter', function (e) { if (!hasFiles(e)) return; e.preventDefault(); depth++; show(); });
    window.addEventListener('dragover', function (e) { if (!hasFiles(e)) return; e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; });
    window.addEventListener('dragleave', function (e) { if (!hasFiles(e)) return; depth--; if (depth <= 0) hide(); });
    window.addEventListener('drop', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault(); hide();
      var all = Array.prototype.slice.call((e.dataTransfer && e.dataTransfer.files) || []);
      if (!all.length || !appReady()) return;
      // un .scad s'ouvre dans OpenSCAD, avec les autres fichiers déposés comme fichiers du projet
      var scad = all.filter(function (f) { return extOf(f.name) === 'scad'; });
      if (scad.length && window.NASSOpenSCAD) { track('drop_open', { file_ext: 'scad' }); window.NASSOpenSCAD.openFile(scad[0], all); return; }
      if (busy()) { log('WARN', 'Drop: an operation is still running. Drop the file again when it has finished.'); return; }
      var hasGltf = all.some(function (f) { return extOf(f.name) === 'gltf'; });
      var models = all.filter(function (f) {
        var x = extOf(f.name);
        return MODEL_EXTS.indexOf(x) >= 0 || (hasGltf && GLTF_SIDE.indexOf(x) >= 0);
      });
      var projects = all.filter(function (f) { return extOf(f.name) === 'json'; });
      var skipped = all.length - models.length - projects.length;
      if (!models.length && projects.length === 1 && !skipped) {
        track('drop_open', { file_ext: 'json' });
        if (typeof loadFile === 'function') loadFile({ target: { files: projects, value: '' } });
        return;
      }
      if (!models.length) {
        log('WARN', 'Drop: no supported model file. Supported: ' + MODEL_EXTS.map(function (x) { return '.' + x; }).join(' ') + ', or one .json project.');
        return;
      }
      if (projects.length || skipped) log('WARN', 'Drop: ' + (projects.length + skipped) + ' file(s) ignored — drop a .json project on its own to open it.');
      track('drop_import', { file_count: models.length });
      importFiles(models);
    });
  }

  function initApp() {
    initDrop();
    var q; try { q = new URLSearchParams(location.search); } catch (_) { return; }
    var open = q.get('open'), then = (q.get('then') || '').toLowerCase(), demo = q.get('demo'), gen = (q.get('gen') || '').toLowerCase();
    if (q.has('openscad')) open = open || 'openscad';
    if (!open && !demo && !gen) return;
    waitFor(appReady, 60000, 150).then(function (ok) {
      if (!ok) return;
      // laisser l'appli finir son démarrage (panneaux, moteurs) avant d'agir
      setTimeout(function () {
        if (open === 'handoff') { openHandoff(then); return; }
        if (open === 'openscad') { cleanUrl(['openscad', 'open']); track('openscad_link', {}); if (window.NASSOpenSCAD) window.NASSOpenSCAD.open(); return; }
        if (demo === 'engine' || demo === 'solar') {
          cleanUrl(['demo']);
          track('demo_launch', { demo: demo });
          if (window.NASSWelcome && typeof window.NASSWelcome.demo === 'function') window.NASSWelcome.demo(demo);
          return;
        }
        var fn = { gear: 'showGearDialog', screw: 'showScrewDialog', nut: 'showNutDialog', pipe: 'showPipeDialog' }[gen];
        cleanUrl(['gen']);
        if (fn && typeof window[fn] === 'function') {
          track('generator_open', { generator: gen });
          try { window[fn](); } catch (e) { log('WARN', 'Generator link: ' + e.message); }
        }
      }, 600);
    });
  }

  function start() { if (role === 'app') initApp(); else initSite(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
