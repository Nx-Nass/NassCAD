// ============================================================================
// nasscad-exchange.js - NASSCAD 4.7.0 - NassLab - AGPL-3.0-only
// CAD file exchange: STEP / IGES / IFC import and export, mesh formats, XCAF colours and names.
// Modules, in their original load order (each one starts at a "module:" banner):
//   step-declare.js
//   step-import.js
//   ifc-import.js
//   nasscad-io.js
//   step-export.js
//   ifc-export.js
//   step-xcaf.js
// Mode: sloppy (non-strict) for the whole file; the former file-level 'use strict' lines are kept as comments.
// ============================================================================

// ============================================================================
// module: step-declare.js
// ============================================================================
;
// ════════ NASSCAD — lecture de la DÉCLARATION d'un fichier STEP ════════
//
// [16/09] Pourquoi ce module existe.
//
// Le badge « ⚠ non manifold » était une opinion : il naissait d'un comptage
// d'arêtes fait APRÈS maillage, sans rien à quoi le comparer. Quand il
// s'allumait, on ne savait pas si le fichier était douteux ou si NASSCAD avait
// abîmé quelque chose en chemin — et on a passé des heures à chercher du côté
// du fichier.
//
// Or un fichier STEP ne se contente pas de décrire une forme : il DÉCLARE sa
// topologie, en toutes lettres et en nombres entiers. Deux faces voisines
// pointent sur la MÊME entité EDGE_CURVE, par son numéro. Pas une distance,
// pas une tolérance — un entier. Un solide fermé écrit CLOSED_SHELL ; un
// solide ouvert écrit OPEN_SHELL. Il n'y a rien à deviner, il n'y a qu'à lire.
//
// Mesuré sur les fichiers de référence, avant tout calcul géométrique :
//
//   Scania Engine V8-XT (Autodesk Inventor 2018, 374 Mo)
//     248 MANIFOLD_SOLID_BREP + 6 BREP_WITH_VOIDS, 267 CLOSED_SHELL,
//     0 OPEN_SHELL, et 101 585 arêtes sur 101 585 référencées EXACTEMENT
//     deux fois. 100,000 %.
//
//   Rocky_House       141 solides, 0 OPEN_SHELL, 100,00 % des arêtes à 2
//   Cruise_Assembly   591 solides, 0 OPEN_SHELL, 100,00 % des arêtes à 2
//
// Autrement dit : ces fichiers déclarent des solides parfaitement fermés. Tout
// écart constaté à l'affichage est fabriqué entre la lecture et l'écran, et ce
// module sert à le dire au lieu de le soupçonner.
//
// Ce qu'il ne fait pas : il ne lit AUCUNE géométrie. Pas de surface, pas de
// courbe, pas de B-spline. Compter des entités et des références, c'est une
// passe de texte en flux ; recalculer les surfaces, ce serait réécrire un
// noyau, et OCCT est déjà là pour ça.

// 'use strict';  (file-level directive: see the bundle header)

// ── Passe de lecture ───────────────────────────────────────────────────────
// Part 21 : une entité = « #id = TYPE(args) ; ». On découpe sur ';' en flux
// pour ne jamais matérialiser un fichier de 374 Mo en une seule chaîne de
// travail. Les chaînes STEP peuvent contenir un ';' entre apostrophes — on ne
// lit que des noms de types et des '#ref', donc un découpage naïf ne peut au
// pire que fabriquer un enregistrement qui ne matche pas le motif, jamais un
// faux comptage.
const _SD_REC = /#(\d+)\s*=\s*!?\s*([A-Z_0-9]+)\s*\(/;

// Types dont la seule présence change la lecture d'un fichier.
const _SD_WATCH = [
  'MANIFOLD_SOLID_BREP', 'BREP_WITH_VOIDS', 'CLOSED_SHELL', 'OPEN_SHELL',
  'SHELL_BASED_SURFACE_MODEL', 'MANIFOLD_SURFACE_SHAPE_REPRESENTATION',
  'ADVANCED_FACE', 'FACE_SURFACE', 'EDGE_CURVE', 'ORIENTED_EDGE',
  'VERTEX_POINT', 'STYLED_ITEM', 'OVER_RIDING_STYLED_ITEM', 'COLOUR_RGB',
  'PRESENTATION_STYLE_ASSIGNMENT', 'B_SPLINE_SURFACE_WITH_KNOTS',
];

// ── Styles : la table teinte → opacité ─────────────────────────────────────
// [18/09] Un fichier STEP écrit sa transparence dans la même chaîne que sa
// couleur : SURFACE_STYLE_RENDERING_WITH_PROPERTIES porte un
// SURFACE_STYLE_TRANSPARENT(t), et l'opacité vaut 1 − t. Rien, dans NASSCAD,
// ne lisait cette valeur : ni MEDUSA, ni occt-import-js, ni le cache NSTP ne
// transportent d'alpha — un corps semi-transparent arrivait toujours opaque.
//
// Ce qu'on ne fait PAS ici : rattacher un style à un corps. Vérifié sur
// Rocky_House — le texte déclare 143 solides là où OCCT en instancie 161
// (pièces répétées), et seules 81 séquences de faces sur 143 coïncident : un
// appariement par rang peindrait les mauvaises faces. La chaîne d'entités,
// elle, dit sans ambiguïté QUELLE TEINTE est transparente. On construit donc
// une table teinte → opacité, et l'import s'en sert pour la couleur que le
// lecteur a réellement rendue, quel que soit le lecteur.
//
// Garde-fou : une teinte vue à la fois opaque et transparente est AMBIGUË et
// sort de la table. Mieux vaut ne rien changer que deviner.
// [26/11] Cibles de style qui ne portent aucune surface : une couleur posée là
// (annotation PMI, courbe, repère) ne peut pas teindre un corps. NIST ctc_05_rd,
// ctc_02_rc, ftc_09_rd : tous leurs styles visent des TRIMMED_CURVE / repères, le
// gris affiché est juste et l'alerte « reader returned none » était fausse.
const _SD_NONSURF_RE = /CURVE|^LINE$|^CIRCLE$|^ELLIPSE$|POLYLINE|POINT|PLACEMENT|ANNOTATION|DRAUGHTING_CALLOUT|TEXT_LITERAL|^PLANAR_BOX$/;
const _sdNonSurfCache = new Map();
function _sdIsNonSurf(type){
  let v = _sdNonSurfCache.get(type);
  if (v === undefined) { v = _SD_NONSURF_RE.test(type); _sdNonSurfCache.set(type, v); }
  return v;
}
const _SD_STYLE = new Set([
  'COLOUR_RGB', 'DRAUGHTING_PRE_DEFINED_COLOUR', 'SURFACE_STYLE_TRANSPARENT',
  'SURFACE_STYLE_RENDERING_WITH_PROPERTIES', 'FILL_AREA_STYLE_COLOUR', 'FILL_AREA_STYLE',
  'SURFACE_STYLE_FILL_AREA', 'SURFACE_SIDE_STYLE', 'SURFACE_STYLE_USAGE',
  'PRESENTATION_STYLE_ASSIGNMENT',
]);
// ISO 10303-46 : les seuls noms normalisés de draughting_pre_defined_colour.
const _SD_PREDEF = {
  red: [1, 0, 0], green: [0, 1, 0], blue: [0, 0, 1], yellow: [1, 1, 0],
  magenta: [1, 0, 1], cyan: [0, 1, 1], black: [0, 0, 0], white: [1, 1, 1],
};
const _SD_HEX = c => '#' + ((Math.round(c[0] * 255) << 16) | (Math.round(c[1] * 255) << 8)
  | Math.round(c[2] * 255)).toString(16).padStart(6, '0');

function _sdResolveStyles(rec) {
  const rgbOf = new Map(), alphaOf = new Map();
  for (const [id, e] of rec) {
    if (e.t === 'COLOUR_RGB') { if (e.nums.length >= 3) rgbOf.set(id, e.nums.slice(-3)); }
    else if (e.t === 'DRAUGHTING_PRE_DEFINED_COLOUR') {
      const c = _SD_PREDEF[(e.str || '').toLowerCase()]; if (c) rgbOf.set(id, c);
    } else if (e.t === 'SURFACE_STYLE_TRANSPARENT') {
      if (e.nums.length) alphaOf.set(id, Math.max(0, Math.min(1, 1 - e.nums[0])));
    }
  }
  // Descente mémoïsée : couleurs et opacité atteignables depuis un noeud de style.
  const memo = new Map(), busy = new Set();
  function down(id, depth) {
    if (memo.has(id)) return memo.get(id);
    if (depth > 10 || !rec.has(id) || busy.has(id)) return { cols: [], a: 1 };
    busy.add(id);
    const cols = [], e = rec.get(id);
    let a = 1;
    if (rgbOf.has(id)) cols.push(rgbOf.get(id));
    if (alphaOf.has(id)) a = alphaOf.get(id);
    for (const r of e.refs) {
      const d = down(r, depth + 1);
      for (const c of d.cols) if (!cols.some(x => x[0] === c[0] && x[1] === c[1] && x[2] === c[2])) cols.push(c);
      if (d.a < a) a = d.a;
    }
    busy.delete(id);
    const out = { cols, a };
    memo.set(id, out);
    return out;
  }
  // Un PRESENTATION_STYLE_ASSIGNMENT = un style complet. S'il ne mène qu'à une
  // seule teinte, le couple (teinte, opacité) est sans ambiguïté.
  const tally = new Map();
  for (const [id, e] of rec) {
    if (e.t !== 'PRESENTATION_STYLE_ASSIGNMENT' && e.t !== 'SURFACE_STYLE_USAGE') continue;
    const d = down(id, 0);
    if (d.cols.length !== 1) continue;
    const h = _SD_HEX(d.cols[0]);
    if (!tally.has(h)) tally.set(h, new Set());
    tally.get(h).add(+d.a.toFixed(4));
  }
  const table = Object.create(null);
  let ambiguous = 0;
  for (const [h, set] of tally) {
    if (set.size !== 1) { if ([...set].some(a => a < 0.999)) ambiguous++; continue; }
    const a = [...set][0];
    if (a < 0.999) table[h] = a;
  }
  return { table, ambiguous };
}

function _sdHeaderField(head, key) {
  const i = head.indexOf(key);
  if (i < 0) return null;
  const seg = head.slice(i, i + 900);
  const m = seg.match(/'((?:[^']|'')*)'/g);
  return m ? m.map(s => s.slice(1, -1).replace(/''/g, "'")) : null;
}

// text : string | Uint8Array | ArrayBuffer
function nasStepDeclared(text, opts) {
  const o = opts || {};
  if (typeof text !== 'string') {
    const u8 = text instanceof Uint8Array ? text : new Uint8Array(text);
    text = new TextDecoder('utf-8', { fatal: false }).decode(u8);
  }
  const dataAt = text.indexOf('DATA;');
  const head = text.slice(0, dataAt < 0 ? Math.min(text.length, 4000) : dataAt);

  const out = {
    schema: null, originatingSystem: null, preprocessor: null, unit: null,
    counts: Object.create(null),
    solids: 0, shellsClosed: 0, shellsOpen: 0,
    edges: 0, edgeValence: Object.create(null),
    manifoldByDeclaration: null, warnings: [],
  };

  const sch = _sdHeaderField(head, 'FILE_SCHEMA');
  if (sch && sch.length) out.schema = sch[0];
  const nam = _sdHeaderField(head, 'FILE_NAME');
  if (nam) {
    // FILE_NAME(name, time_stamp, author, organization, preprocessor, originating, authorisation)
    out.preprocessor      = nam[4] || null;
    out.originatingSystem = nam[5] || null;
  }
  const um = text.match(/SI_UNIT\s*\(\s*\.([A-Z]+)\.\s*,\s*\.METRE\./);
  if (um) out.unit = um[1];
  else if (/CONVERSION_BASED_UNIT\s*\(\s*'INCH'/i.test(text.slice(dataAt, dataAt + 400000))) out.unit = 'INCH';

  // Valence : combien d'ORIENTED_EDGE pointent sur chaque EDGE_CURVE.
  // Un solide fermé 2-manifold en a EXACTEMENT deux par arête — c'est la
  // définition, et elle est vérifiable sans toucher à la géométrie.
  const edgeIds = new Set(), refs = new Map();
  const body = dataAt < 0 ? text : text.slice(dataAt + 5);
  // Entités de style retenues au vol : une poignée par fichier (Rocky_House en
  // compte 8 500 sur 1,2 million), donc rien à pré-dimensionner.
  const styleRec = new Map();
  const nonSurfIds = new Set(), styleTargets = [];

  let from = 0;
  for (;;) {
    const semi = body.indexOf(';', from);
    const chunk = semi < 0 ? body.slice(from) : body.slice(from, semi);
    if (chunk.length) {
      const m = _SD_REC.exec(chunk);
      if (m) {
        const type = m[2];
        out.counts[type] = (out.counts[type] || 0) + 1;
        if (_sdIsNonSurf(type)) nonSurfIds.add(+m[1]);
        else if (type === 'STYLED_ITEM' || type === 'OVER_RIDING_STYLED_ITEM') {
          // STYLED_ITEM(name, (styles), item) ; OVER_RIDING_…(name, (styles), item, over_ridden)
          const rr = chunk.match(/#(\d+)/g) || [];
          const k = rr.length - (type === 'STYLED_ITEM' ? 1 : 2);
          if (k >= 1) styleTargets.push(+rr[k].slice(1));
        }
        if (_SD_STYLE.has(type)) {
          const args = chunk.slice(chunk.indexOf('(', m.index) + 1);
          const s = args.match(/'((?:[^']|'')*)'/);
          styleRec.set(+m[1], {
            t: type,
            refs: (args.match(/#(\d+)/g) || []).map(x => +x.slice(1)),
            nums: (args.replace(/'(?:[^']|'')*'/g, '').match(/-?\d+\.\d*(?:E[+-]?\d+)?/gi) || []).map(Number),
            str: s ? s[1].replace(/''/g, "'") : '',
          });
        }
        if (type === 'EDGE_CURVE') edgeIds.add(+m[1]);
        else if (type === 'ORIENTED_EDGE') {
          // Le dernier #ref d'un ORIENTED_EDGE est son EDGE_CURVE.
          let last = -1, r = /#(\d+)/g, mm;
          while ((mm = r.exec(chunk))) last = +mm[1];
          if (last > 0) refs.set(last, (refs.get(last) || 0) + 1);
        }
      }
    }
    if (semi < 0) break;
    from = semi + 1;
  }

  const C = out.counts;
  out.surfaceStyles = 0;
  for (const id of styleTargets) if (!nonSurfIds.has(id)) out.surfaceStyles++;
  out.solids = (C.MANIFOLD_SOLID_BREP || 0) + (C.BREP_WITH_VOIDS || 0) + (C.TESSELLATED_SOLID || 0);
  out.shellsClosed = C.CLOSED_SHELL || 0;
  out.shellsOpen   = (C.OPEN_SHELL || 0) + (C.SHELL_BASED_SURFACE_MODEL || 0);
  out.edges = edgeIds.size;
  for (const id of edgeIds) {
    const n = refs.get(id) || 0;
    out.edgeValence[n] = (out.edgeValence[n] || 0) + 1;
  }
  const two = out.edgeValence[2] || 0;
  out.manifoldByDeclaration = out.edges > 0 && two === out.edges && out.shellsOpen === 0;

  if (!out.solids && !out.shellsOpen)
    out.warnings.push('no B-Rep or tessellated solid declared — surface, point or structural file');
  for (const k of Object.keys(out.edgeValence)) {
    if (+k !== 2) out.warnings.push(`${out.edgeValence[k]} edge(s) referenced ${k} time(s) instead of 2 — the file itself is non-manifold here`);
  }
  if (out.shellsOpen) out.warnings.push(`${out.shellsOpen} open shell(s) declared — these bodies are NOT meant to be watertight`);
  // Table teinte → opacité. Vide dans l'immense majorité des fichiers (aucun
  // SURFACE_STYLE_TRANSPARENT) : dans ce cas l'import ne change rien du tout.
  try {
    const st = _sdResolveStyles(styleRec);
    out.styleAlpha = st.table;
    out.styleAlphaAmbiguous = st.ambiguous;
  } catch (e) {
    out.styleAlpha = Object.create(null); out.styleAlphaAmbiguous = 0;
    out.warnings.push('style scan failed (' + e.message + ') — transparency ignored');
  }
  if (!o.quiet) _sdLog(out);
  return out;
}

// Opacité déclarée pour une teinte '#rrggbb', ou 1. La tolérance de ±1 par
// canal absorbe l'aller-retour sRGB ↔ linéaire du lecteur (OCCT convertit deux
// fois, l'arrondi 8 bits peut bouger d'une unité) ; elle n'est acceptée que si
// UNE seule entrée voisine existe, sinon on rend 1 et rien ne bouge.
function nasStepDeclaredAlpha(decl, hex) {
  const T = decl && decl.styleAlpha;
  if (!T || !hex) return 1;
  if (T[hex] !== undefined) return T[hex];
  const v = parseInt(hex.slice(1), 16);
  if (!isFinite(v)) return 1;
  const r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255;
  let hit = -1;
  for (let dr = -1; dr <= 1; dr++) for (let dg = -1; dg <= 1; dg++) for (let db = -1; db <= 1; db++) {
    if (!dr && !dg && !db) continue;
    const k = '#' + (((r + dr) << 16) | ((g + dg) << 8) | (b + db)).toString(16).padStart(6, '0');
    const a = T[k];
    if (a === undefined) continue;
    if (hit >= 0 && Math.abs(hit - a) > 1e-4) return 1;   // voisinage ambigu → on ne touche à rien
    hit = a;
  }
  return hit >= 0 ? hit : 1;
}

function _sdSummary(d) {
  const pct = d.edges ? (100 * (d.edgeValence[2] || 0) / d.edges) : 0;
  return `STEP declared: ${d.solids} solid(s), ${d.shellsClosed} closed shell(s), `
       + `${d.shellsOpen} open, ${(d.counts.ADVANCED_FACE || 0).toLocaleString()} face(s), `
       + `${d.edges.toLocaleString()} edge(s), ${pct.toFixed(2)}% shared by exactly 2 faces`
       + (d.originatingSystem ? ` — ${d.originatingSystem}` : '')
       + (d.schema ? ` [${d.schema.split(' ')[0].replace(/[{'"]/g, '')}]` : '');
}

function _sdLog(d) {
  if (typeof nasLog !== 'function') return;
  nasLog(d.manifoldByDeclaration ? 'OK' : 'WARN', _sdSummary(d));
  for (const w of d.warnings) nasLog('WARN', 'STEP declared: ' + w);
}

// ── Confrontation déclaration ↔ import ─────────────────────────────────────
// Le point de tout l'exercice. `result` est la sortie d'occt-import-js (ou du
// protocole MEDUSA) : chaque corps y porte `brep_faces`, c'est-à-dire les
// plages de triangles produites PAR FACE. Cette information est déjà là, et
// elle n'était pas lue.
//
// Mesuré sur Rocky_House — le fichier déclare 0 coque ouverte, et pourtant
// 10 corps sur 161 sortent ouverts. En regardant `brep_faces` on voit
// pourquoi, et ce n'est pas un écart de tolérance :
//
//   Chair    58 faces déclarées, 57 triangulées  →  1 face MANQUANTE, 58 arêtes à nu
//   (×8 instances, exactement le même compte)
//   corps    1330 faces déclarées, 1326 triangulées → 4 manquantes, 141 à nu
//
// Le trou n'est donc pas un interstice entre deux parois : c'est une face que
// le mailleur n'a pas produite. AUCUNE tolérance de couture ne peut le fermer
// — il n'y a rien en face à quoi souder. L'ancienne échelle adaptative qui
// montait jusqu'à 0,1 mm ne pouvait structurellement pas réparer ce cas ; elle
// ne pouvait que coller entre elles des parois voisines ailleurs dans la pièce.
// C'est de là que venait la bavure de couleur.
function nasStepAudit(declared, result, opts) {
  const o = opts || {};
  const meshes = (result && result.meshes) || [];
  const rep = { bodies: meshes.length, empty: 0, facesDeclared: 0, facesMeshed: 0,
                bodiesWithMissingFaces: [], triangles: 0, contradictions: [] };

  for (let i = 0; i < meshes.length; i++) {
    const m = meshes[i];
    const ia = m && m.index && m.index.array;
    const n  = ia ? ia.length / 3 : 0;
    rep.triangles += n;
    if (!n) { rep.empty++; continue; }
    const bf = m.brep_faces || [];
    let meshed = 0;
    for (const f of bf) if (f && f.last >= f.first && f.last >= 0) meshed++;
    rep.facesDeclared += bf.length;
    rep.facesMeshed   += meshed;
    if (bf.length && meshed < bf.length)
      rep.bodiesWithMissingFaces.push({ index: i, name: m.name || '?', declared: bf.length, meshed, triangles: n });
  }

  // Les contradictions : ce que le fichier affirme contre ce qui est sorti.
  if (rep.empty === meshes.length && meshes.length)
    rep.contradictions.push(`EMPTY IMPORT: ${meshes.length} bodies returned, no triangle, while the file declares `
      + `${declared.solids} solid(s) and ${(declared.counts.ADVANCED_FACE || 0).toLocaleString()} face(s). `
      + `Tessellation failed without reporting it.`);
  else if (rep.empty)
    rep.contradictions.push(`${rep.empty} of ${meshes.length} bodies came back without any triangle.`);

  const missing = rep.facesDeclared - rep.facesMeshed;
  if (missing > 0)
    rep.contradictions.push(`${missing} of ${rep.facesDeclared.toLocaleString()} face(s) produced no triangle, `
      + `spread over ${rep.bodiesWithMissingFaces.length} bodies. Each missing face leaves a hole the shape of its own `
      + `outline: this is a MESHING defect, not a sewing defect — tightening or loosening the sewing will not change it.`);

  if (declared.manifoldByDeclaration && typeof o.nonManifoldCount === 'number' && o.nonManifoldCount > 0)
    rep.contradictions.push(`The file declares ${declared.solids} solid(s), all closed (100% of edges shared by `
      + `2 faces, no open shell), yet ${o.nonManifoldCount} bodies come out non-manifold. `
      + `The gap was introduced AFTER the file was read.`);

  if (typeof nasLog === 'function' && !o.quiet) {
    nasLog(rep.contradictions.length ? 'WARN' : 'OK',
      `STEP result: ${rep.bodies} bodies, ${rep.triangles.toLocaleString()} triangles, `
      + `${rep.facesMeshed.toLocaleString()}/${rep.facesDeclared.toLocaleString()} faces triangulated`);
    for (const ct of rep.contradictions) nasLog('WARN', '↯ ' + ct);
    for (const b of rep.bodiesWithMissingFaces.slice(0, 20))
      nasLog('DBG', `   ${b.name} — ${b.declared - b.meshed} of ${b.declared} face(s) not triangulated (${b.triangles} tris)`);
  }
  return rep;
}

const _sdApi = { nasStepDeclared, nasStepAudit, nasStepDeclaredAlpha, summary: _sdSummary };
if (typeof module !== 'undefined' && module.exports) module.exports = _sdApi;
if (typeof window !== 'undefined') {
  window.nasStepDeclared = nasStepDeclared;
  window.nasStepAudit    = nasStepAudit;
  window.nasStepDeclaredAlpha = nasStepDeclaredAlpha;
  window.NasStepDeclare  = _sdApi;
}

// ============================================================================
// module: step-import.js
// ============================================================================
;
// ══════════════════════════════════════════════════════════════════════════
// step-import.js — module STEP import + PMI extrait du host NASSCAD
//
// Contient, dans l'ordre où ils apparaissaient dans l'original (bloc unique,
// volontairement NON fragmenté en plusieurs fichiers — trop d'inter-dépendances
// internes pour un découpage sûr) :
//   - Import STEP via occt-import-js (chargement OCCT WASM)
//   - Cache IndexedDB des résultats STEP parsés (_stepCache*)
//   - OCCT Worker pool dédié (offload du parsing hors thread principal)
//   - STEP Turbo (très gros fichiers sans MEDUSA) : stepSliceAssembly découpe en
//     tranches qui portent chacune toute la structure d'assemblage, _stepTurboRead
//     les lit en parallèle, _importSTEPSingle traite le tout en un seul import
//   - STEP OmniReader (normalisation des conteneurs STEP/ZIP)
//   - NASSCAD PMI — Product Manufacturing Information (AP242/MBD)
//   - importSTEP() + _importSTEPSingle() — les orchestrateurs finaux
//
// Contrat de dépendances externes (vérifié par ESLint no-undef, pas deviné) :
// Ne pas renommer ces identifiants dans le host sans relancer le scan.
//
//   scene, objs, selObjs, objCnt, COL                              — scene state
//   THREE                                                           — Three.js global
//   undoPush, updProps, updOList, updStats, nasLog, _nasAlert       — app-wide helpers
//   showSpinner, hideSpinner, _csgLog, _breathe, render             — UI/render helpers
//   _bboxCache, _camDirty, _csgTree, _fmtDur, _lastImportStats,
//   _stepTurboBatch, _initPPWorker, _ppSlot                         — état applicatif global
//   postProcessCSGGeo                                               — pipeline CSG post-traitement
//   occtimportjs                                                    — companion WASM (occt-import-js.js), externe
//   _POOL_SIZE                                                      — taille Manifold Worker Pool (host) ;
//                                                                      [NEW 11/08] Phase 2a repair concurrent
//
//   ⚠ COUPLAGE INTER-ZONES CRITIQUE : _edgeManifoldCheck, _capStepGaps,
//     _weldAndCheckManifold, _manifoldRepair — ces 4 fonctions sont restées
//     VOLONTAIREMENT dans le host (NON extraites), car directement appelées
//     aussi par la zone Quick Fillet / OCCT All-Edges Fillet (chantier actif,
//     ligne ~6775 de l'original) — extraire ce cluster aurait couplé ce module
//     à un chantier en cours. Ne pas déplacer ces 4 fonctions sans revérifier
//     les DEUX points d'appel (Quick Fillet ET ce module).
// ══════════════════════════════════════════════════════════════════════════
// ── Import STEP via occt-import-js (OCCT WASM companion) ─────────────────
// Companion requis : occt-import-js.js + occt-import-js.wasm (même dossier que NASSCAD)
// ReadStepFile → JSON {meshes[]} → Three.js BufferGeometry → scène NASSCAD
// Remplace parseSTEP JS pur : supporte tout STEP AP203/AP214/AP242, assemblages multi-corps.
// [FIX V4.2.7 19/06] Bug réel trouvé (Nass, machine perso) : "_getOcct" lisait déjà
// window._OCCT_WASM (commentaire "binary inline depuis occt-import-js.js"), mais RIEN ne
// le remplissait jamais dans V4.2.7 — ce préchargeur XHR existait pour V4.3.0 (cf. note de
// session : "WASM loading in a Worker on file:// résolue via XHR preloader... injecting
// window._OCCT_WASM") mais n'avait jamais été porté ici. Avec window._OCCT_WASM=undefined,
// occtimportjs() retombe sur SON fetch() interne par défaut — qui marche par chance sur
// certaines machines/configs Firefox sous file:// et plante sur d'autres avec l'erreur
// Emscripten classique "both async and sync fetching of the wasm failed". XHR est plus
// permissif que fetch() pour lire un fichier sibling sous file:// dans Firefox (différence
// de traitement CORS historique) — d'où le préchargement explicite ci-dessous plutôt que de
// laisser occt-import-js se débrouiller seul.
// [FIX V4.2.7 19/06 bis] Le préchargeur XHR seul ne suffisait pas — chez Nass, même XHR
// échoue sous file:// (politique navigateur plus stricte que prévu, fetch() ET XHR bloqués
// identiquement). Solution définitive : occt-import-js.wasm inliné en base64 directement
// dans le .htm (window._OCCT_WASM_B64, juste après le <script src="occt-import-js.js">)
// — zero file access requis du tout, donc immunisé contre n'importe quelle politique
// CORS/file://. Même pattern que manifold.wasm (déjà base64-inliné en prod). Le base64
// décodé devient la méthode PRIORITAIRE ; XHR ne reste qu'un filet de sécurité pour une
// éventuelle version sans le base64 inline (ex: build allégé).
function _decodeOcctWasmB64(){
  if(typeof window._OCCT_WASM_B64 !== 'string' || !window._OCCT_WASM_B64.length) return null;
  const bin = atob(window._OCCT_WASM_B64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for(let i=0;i<len;i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
function _preloadOcctWasm(){
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', 'occt-import-js.wasm', true);
    xhr.responseType = 'arraybuffer';
    xhr.onload = () => {
      // status 0 = chargement file:// local réussi (pas de code HTTP réel dans ce contexte)
      if((xhr.status === 200 || xhr.status === 0) && xhr.response && xhr.response.byteLength)
        resolve(new Uint8Array(xhr.response));
      else
        reject(new Error(`XHR occt-import-js.wasm: HTTP ${xhr.status} or empty response`));
    };
    xhr.onerror = () => reject(new Error('XHR occt-import-js.wasm failed (network/CORS/file://)'));
    xhr.send();
  });
}
// [PERF V4.7.1] nasscad_occt_wasm.js (~10 Mo, base64 inline du .wasm OCCT) était
// chargé via un <script src> bloquant dans le <head>, à CHAQUE ouverture de la page,
// même quand la session n'importe jamais de STEP et n'utilise jamais le fillet OCCT.
// Chargé maintenant à la demande, au premier besoin réel, avec le même pattern
// d'injection de <script> que le companion opencascade.wasm.data.js de quick-fillet.js.
// Si l'injection échoue/traîne, _getOcct() retombe déjà sur _preloadOcctWasm() (XHR
// direct du .wasm) sans rien casser — le base64 n'est qu'un raccourci, pas une dépendance dure.
let _occtB64Loading = null;
function _ensureOcctB64Companion(){
  if(typeof window._OCCT_WASM_B64 === 'string' && window._OCCT_WASM_B64.length) return Promise.resolve();
  if(_occtB64Loading) return _occtB64Loading;
  _occtB64Loading = new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = 'nasscad_occt_wasm.js';
    s.onload = () => resolve();
    s.onerror = () => {
      nasLog('WARN', 'nasscad_occt_wasm.js companion not found — falling back to fetching the .wasm directly');
      resolve();
    };
    document.head.appendChild(s);
  });
  return _occtB64Loading;
}

// Singleton occt : init WASM une seule fois par session, réutilisé aux imports suivants.
let _occtInst = null;
const _getOcct = async () => {
  if(!_occtInst){
    if(typeof occtimportjs==='undefined')
      throw new Error('Companion missing — place occt-import-js.js next to NASSCAD');
    if(!window._OCCT_WASM){
      await _ensureOcctB64Companion();
      const _b64Bytes = _decodeOcctWasmB64();
      if(_b64Bytes){
        window._OCCT_WASM = _b64Bytes;
        nasLog('DBG', `OCCT WASM loaded from inline base64 (${(_b64Bytes.length/1024/1024).toFixed(1)} MB) — zero file access`);
      } else {
        try { window._OCCT_WASM = await _preloadOcctWasm(); }
        catch(e){
          nasLog('WARN', `XHR preload occt-import-js.wasm failed (${e.message}) — fallback to occt-import-js internal fetch()`);
        }
      }
    }
    _occtInst = await occtimportjs(window._OCCT_WASM ? { wasmBinary: window._OCCT_WASM } : undefined);
  }
  return _occtInst;
};

// ── OCCT Worker dédié — offload du parsing STEP hors thread principal ────────
// [NEW V4.2.7p4 20/06] But : gros fichiers multi-corps (type Voron 235MB/1438 produits)
// sans geler l'UI (today: occt.ReadStepFile tourne en synchrone main-thread — le seul
// maillon du pipeline NASSCAD qui n'utilise PAS l'archi Worker déjà en place pour
// CSG/smooth) + isolation crash (un OOM WASM tue le Worker, pas tout l'onglet).
// [REVISED 20/06 bis] Worker inliné via Blob (pattern _MANIFOLD_WORKER_SRC/_PP_WORKER_SRC
// déjà en place), PAS de 3e fichier compagnon — cohérent avec la philosophie monofichier
// (dev multi-fichiers OK, livré = inliné). Le risque "chemin relatif ambigu depuis une
// Blob URL" (leçon payée cher avec MEDUSA/ES Module Worker) est contourné en injectant
// une URL ABSOLUE pour importScripts(occt-import-js.js) — résolue via document.baseURI
// côté thread principal avant création du Worker, donc aucune ambiguïté de résolution
// relative à l'intérieur du Worker, quelle que soit son origine blob:.
// Fallback automatique sur _getOcct() main-thread (chemin existant, inchangé) si le
// Worker ne peut pas être créé/initialisé — zéro régression si ça échoue sous file://
// sur une config donnée, juste pas le bénéfice de l'offload.
// [NEW V4.4.1 07/07] NASSCAD BOOSTER — compagnon natif localhost (OCCT C++).
// Détection au boot (300ms, silencieuse si absent). S'il tourne : parsing STEP
// natif + tessellation PARALLÈLE (IMeshTools InParallel — absente du binding
// WASM) + extraction binaire NSTP (zéro emval, zéro structured clone, zéro
// plafond 4GB). Fallback transparent WASM Worker → main-thread sinon. Le
// monofichier reste 100% autonome : le Booster est un turbo strictement OPT-IN.
// Protocole NSTP v1 : ['NSTP'|u32 ver|u32 jsonLen|u32 binLen][JSON][BIN].
// JSON.meshes[i]={name,color,posOffset,posCount,idxOffset,idxCount} (offsets en
// BYTES depuis le début du chunk BIN, alignés 4). Coordonnées STEP natives
// Z-up en mm — IDENTIQUES à occt-import-js → pipeline aval INCHANGÉ (sewing,
// centrage global, groupes, PMI). Sécurité : bind 127.0.0.1 côté serveur ;
// requête POST sans Content-Type explicite = requête CORS "simple" (pas de
// preflight depuis file:// / Origin null) ; le serveur répond ACAO:* + PNA.
// ═══════════════════════════════════════════════════════════════════════════
// [NEW V4.4.8] BOOSTER INSIDE — cache NSTP navigateur (IndexedDB)
// Le gain n°1 mesuré du compagnon Node (réimports ×200 : Stealthburner 42s→9s
// total, 0.2s côté parsing) venait de son cache disque — et ÇA, contrairement
// au process Node lui-même, EST portable en navigateur pur : IndexedDB. Ce
// module reproduit le même mécanisme (hash du fichier+params → NSTP v1),
// encapsulé dans CE monofichier, fonctionnel pour tout visiteur, zéro install.
// Ordre de résolution d'un import : cache IDB → Booster (si détecté) → WASM
// Worker → main thread. Après tout import réussi (quelle que soit la source),
// le résultat est ré-encodé en NSTP et stocké (fire-and-forget, éviction LRU).
// DB séparée ('nasscad_step_cache') — zéro contact avec l'IDB projet existante.
// ═══════════════════════════════════════════════════════════════════════════
const _STEP_CACHE_DB    = 'nasscad_step_cache';
const _STEP_CACHE_STORE = 'nstp';
const _STEP_CACHE_MAX   = 400 * 1024 * 1024;  // 400 MB total — éviction LRU au-delà

// [03/11 — Nass : « la lecture des couleurs STEP doit être parfaite, et s'il faut
// modifier le HTM pour avoir la bonne palette, fais-le »] TEINTE D'UN CORPS STEP
// (ou IFC) QUE LE FICHIER NE COLORE PAS. Elle prenait la palette des primitives,
// COL[objCnt % 12] — bleu, vert, orange... : un corps affiché bleu pouvait être
// bleu dans le fichier ou bleu par hasard, rien ne permettait de le savoir, et
// la même pièce changeait de teinte d'un import à l'autre. Le chemin XCAF WASM,
// lui, mettait #8a8a8a : deux lecteurs, deux réponses. CAx-IF (Model Styling
// v1.10, 4.1) laisse ce choix au système d'arrivée ; on prend celui de FreeCAD,
// référence de validation de NASSCAD : gris clair 204,204,204
// (ViewProviderGeometryObject, DefaultShapeColor = 0xCCCCCCFF). Une face sans
// couleur dans un corps qui en a (MEDUSA : r = -1) prend la même.
const _STEP_DEFAULT_COLOR = '#cccccc';
let _stepCacheDbP = null;   // promesse d'ouverture (lazy singleton)
let _stepCacheOff = false;  // [RESTAURÉ 17/09] forcé à true par le test CAP du 16/09
                            // (« À REMETTRE À false »), remis à sa valeur d'origine. Tant
                            // qu'il vaut true, AUCUN réimport ne ressort du cache : chaque
                            // ouverture du même fichier repaie le parsing complet. C'est la
                            // première chose à regarder devant un « import lent ».

// ══════════════════════════════════════════════════════════════════════════
// [PERF 17/09] RÉGLAGES D'IMPORT — rassemblés ici, modifiables à chaud depuis
// la console Script via window.NASSCAD_STEP_TUNING. Chacun est là parce qu'il
// était soit codé en dur, soit absent, et qu'il pèse mesurablement.
// ══════════════════════════════════════════════════════════════════════════

// ── Tessellation du chemin WASM (occt-import-js) ──────────────────────────
// Jusqu'ici RIEN n'était passé hormis linearUnit : le lecteur retombait donc
// sur ses défauts, vérifiés dans SON source (importer.cpp / importer-utils.cpp,
// dépôt kovacsv/occt-import-js) — linearDeflectionType 'bounding_box_ratio',
// linearDeflection 0.001, angularDeflection 0.5 rad.
// Ce 0.001 est un ratio de ((dx+dy+dz)/3) de la bbox de CHAQUE shape libre, et
// le coût de tout l'aval (couture, réparation, lissage, upload GPU) est presque
// linéaire en nombre de triangles : c'est le levier le moins cher du pipeline.
// 0.002 = deux fois moins fin sur les surfaces courbes, invisible à l'œil sur
// une pièce mécanique ; remettre 0.001 rend EXACTEMENT le maillage d'avant.
// Ne concerne QUE le chemin WASM : MEDUSA ignore ces paramètres (il POSTe le
// buffer brut et calcule sa propre déflexion adaptative PAR CORPS, cf.
// adaptiveBodyDeflection côté C++ — ce que le WASM, lui, n'a pas).
// [17/09] Valeur = celle de FreeCAD, littéralement. La propriété Deviation
// d'un Part Feature vaut 0,5 % par défaut et s'applique, dit sa doc, à
// « the dimensions in millimeters of the bounding box of the object », soit
// (w+h+d)/3 × Deviation/100. Or le mode 'bounding_box_ratio' d'occt-import-js
// calcule exactement ((dx+dy+dz)/3) × ratio : mettre 0.005 ici, c'est faire
// tourner le lecteur WASM avec le réglage de FreeCAD, au chiffre près.
// Le défaut d'occt-import-js (0.001) était cinq fois plus fin que FreeCAD, et
// personne ne l'avait jamais comparé à quoi que ce soit.
// Seule différence restante : occt-import-js applique le ratio par SHAPE LIBRE
// (par racine), là où FreeCAD l'applique par objet. MEDUSA, lui, l'applique
// bien par corps (cf. freecadBodyDeflection côté C++).
let _STEP_WASM_DEFLECTION = 0.005;  // = Deviation 0,5 % de FreeCAD
// 28,5° = 0,4974 rad : l'Angular Deflection par défaut de FreeCAD. L'ancien
// 0,5 rad valait 28,65° — le même réglage, écrit par quelqu'un qui ne savait
// pas qu'il recopiait FreeCAD.
let _STEP_WASM_ANGULAR    = 0.497419;

// ── [17/09] IMPORT LÉGER — ne pas post-traiter ce qu'OCCT a déjà fait ─────
// FreeCAD lit le STEP, garde le B-Rep, et maille pour l'affichage. Il ne coud
// pas, ne répare pas, ne relisse pas : les normales viennent de la surface,
// exactes et gratuites, et chaque face porte sa propre triangulation — donc
// une arête vive est vive par construction, sans heuristique d'angle.
//
// NASSCAD faisait l'inverse : il soudait par position (ce qui détruit les
// arêtes vives), jetait les normales d'OCCT, puis les reconstruisait par un
// BFS d'angle de crête, et réparait chaque corps par une auto-union Manifold.
// Mesuré sur Scania-8x4 : réparation 33,8 s, couture plusieurs dizaines de
// secondes sur le thread principal — pour un résultat qu'OCCT donnait déjà.
//
// En mode FreeCAD :
//   - pas de couture ni de bouche-trou à l'import (le buffer d'index reste
//     celui d'OCCT, donc les plages de couleurs par face restent exactes) ;
//   - pas de réparation manifold, jamais — le CSG l'évaluera le jour où il en
//     aura besoin, corps par corps (cf. nasEnsureManifold dans le host) ;
//   - les normales d'OCCT sont ADOPTÉES quand la source les fournit
//     (occt-import-js les renvoie), et le lissage BFS est alors sauté ;
//   - isManifold vaut null = « pas évalué », et non false : un corps sain ne
//     doit pas porter un ⚠ que personne n'a calculé.
// false = pipeline d'avant le 17/09, à l'identique.
let _STEP_LEAN_IMPORT = true;

// ── Réparation manifold à l'import (auto-union Manifold, un corps = une union) ──
// Mesuré (Scania-Engine-V8-XT-Turbo, 1297 corps) : 234,6 s par le pool client,
// contre 17,5 s pour le lissage natif du MÊME lot. Or la réparation ne sert pas
// à AFFICHER : elle sert à rendre un corps utilisable par le CSG. Le pipeline le
// reconnaît déjà pour les corps multicolores, dont la géométrie NON réparée est
// reprise telle quelle en phase 2b, sans aucune régression visuelle.
//   - MEDUSA présent : /repair en un seul batch, quelques secondes → toujours fait.
//   - MEDUSA absent  : le pool client coûte plus cher que tout le reste de
//                      l'import réuni → différé. Les corps restent marqués
//                      non-manifold et _manifoldRepair sera appelé par le CSG
//                      le jour où il en a besoin, exactement comme aujourd'hui
//                      pour les corps multicolores.
// true = comportement d'avant le 17/09 (réparation systématique à l'import).
let _STEP_REPAIR_CLIENT_POOL = false;

// ── Bouche-trou de couture (_capStepGaps) ─────────────────────────────────
// Neutralisé par un `false &&` le 16/09 (« À REMETTRE EN ÉTAT ») pour savoir
// s'il était responsable du soudage des lumières. Rétabli — mais derrière un
// interrupteur nommé : le test se refait en mettant ce drapeau à false, sans
// plus jamais toucher au code.
let _STEP_CAP_GAPS = true;

if(typeof window !== 'undefined'){
  window.NASSCAD_STEP_TUNING = {
    get cacheOff(){ return _stepCacheOff; },                     set cacheOff(v){ _stepCacheOff = !!v; },
    get deflection(){ return _STEP_WASM_DEFLECTION; },           set deflection(v){ _STEP_WASM_DEFLECTION = +v; },
    get angular(){ return _STEP_WASM_ANGULAR; },                 set angular(v){ _STEP_WASM_ANGULAR = +v; },
    get repairClientPool(){ return _STEP_REPAIR_CLIENT_POOL; },  set repairClientPool(v){ _STEP_REPAIR_CLIENT_POOL = !!v; },
    get capGaps(){ return _STEP_CAP_GAPS; },                     set capGaps(v){ _STEP_CAP_GAPS = !!v; },
    get leanImport(){ return _STEP_LEAN_IMPORT; },               set leanImport(v){ _STEP_LEAN_IMPORT = !!v; },
    // Déviation exprimée comme dans FreeCAD : en POURCENTS de la bbox.
    get deviation(){ return _STEP_WASM_DEFLECTION * 100; },      set deviation(v){ _STEP_WASM_DEFLECTION = (+v) / 100; },
    get geoCache(){ return _STEP_GEO_CACHE; },                   set geoCache(v){ _STEP_GEO_CACHE = !!v; }
  };
}

// ══════════════════════════════════════════════════════════════════════════
// [PERF 17/09] CHRONOMÈTRE PAR ÉTAGE — « un import lent sans découpage par
// étage, c'est une opinion ». Les lignes [perf-step] existantes ne couvraient
// que couture et réparation, en DBG (donc filtrées du log visible par défaut),
// et jamais le parsing ni le lissage ni la construction des meshes : impossible
// de dire où passent les minutes. Chaque étage dépose sa marque ici, et une
// seule table est imprimée en fin d'import, en OK (donc lisible sans filtre).
// Le reliquat non mesuré est affiché explicitement plutôt que dilué : c'est lui
// qui désigne le prochain endroit à instrumenter.
// ══════════════════════════════════════════════════════════════════════════
// Le collecteur est un OBJET LOCAL à un import, passé explicitement — pas un
// singleton de module. C'est délibéré : en mode Turbo, plusieurs chunks
// traversent _importSTEPSingle EN CONCURRENCE, et un singleton mélangerait
// leurs mesures en une table qui n'existerait dans aucun import réel.
function _stepPerfNew(label){ return { label, marks: [], t0: performance.now() }; }
function _stepPerfMark(p, name, ms, info){
  if(!p) return;
  p.marks.push({ name, ms: Math.max(0, ms), info: info || '' });
}
function _stepPerfReport(p){
  if(!p || p.done) return;
  p.done = true;
  const total = Math.max(1, performance.now() - p.t0);
  const rows  = p.marks.slice();
  const acc   = rows.reduce((s, m) => s + m.ms, 0);
  rows.push({ name: '(unmeasured remainder)', ms: Math.max(0, total - acc), info: '' });
  const w = rows.reduce((m, r) => Math.max(m, r.name.length), 0);
  const head = `[perf-step] ${p.label} — total ${(total/1000).toFixed(2)} s`;
  nasLog('OK', head);
  try{ if(typeof _csgLog === 'function') _csgLog(head); }catch(e){ /* panneau CSG absent : sans importance */ }
  for(const r of rows){
    if(r.ms < 1 && r.name !== '(unmeasured remainder)') continue; // étage inactif : ne pas polluer
    nasLog('OK', `  ${r.name.padEnd(w)}  ${(r.ms/1000).toFixed(2).padStart(8)} s  `
      + `${String(Math.round(r.ms/total*100)).padStart(3)}%` + (r.info ? '   ' + r.info : ''));
  }
}

function _stepCacheOpen(){
  if(_stepCacheOff) return Promise.resolve(null);
  if(_stepCacheDbP) return _stepCacheDbP;
  _stepCacheDbP = new Promise((resolve) => {
    try{
      const req = indexedDB.open(_STEP_CACHE_DB, 1);
      req.onupgradeneeded = (ev) => {
        const st = ev.target.result.createObjectStore(_STEP_CACHE_STORE, { keyPath: 'hash' });
        st.createIndex('ts', 'ts');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror   = () => { _stepCacheOff = true; resolve(null); };
    }catch(e){ _stepCacheOff = true; resolve(null); }
  });
  return _stepCacheDbP;
}

// Hash du buffer → clé (+ salt params en suffixe : zéro copie du gros buffer).
// crypto.subtle si dispo — file:// est un contexte sécurisé, donc présent
// partout en pratique ; fallback double-FNV-1a JS pur sinon (cache local
// non-adversarial : la collision-résistance crypto est inutile ici).
// null = cache désactivé silencieusement, l'import continue normalement.
async function _stepCacheKey(buffer, params, hashHex){
  if(_stepCacheOff) return null;
  // [26/08] NSTP3 → NSTP4 : les entrées mises en cache avant la correction
  // couleur contiennent du linéaire. Bump du salt = invalidation propre, sans
  // purge explicite (l'éviction LRU nettoie les anciennes entrées).
  // [17/09] La déflexion entre dans la clé : elle change le MAILLAGE, donc une
  // entrée calculée à 0.001 n'est pas réutilisable à 0.002. Sans ça, régler
  // _STEP_WASM_DEFLECTION resterait sans effet visible sur tout fichier déjà
  // importé une fois — le pire des cas : un réglage qui a l'air de ne rien faire.
  // Bump NSTP6 → NSTP7 : invalide proprement les entrées d'avant ce changement.
  // [24/09, soir] NSTP7 → NSTP8 : les entrées portent désormais la référence
  // exacte de chaque corps (cf. _stepExactRef) ; une entrée sans elle ferait
  // exporter en maillage un fichier que MEDUSA sait réécrire à l'identique.
  const salt = '|' + ((params && params.linearUnit) || 'mm')
             + '|d' + ((params && params.linearDeflection)  ?? _STEP_WASM_DEFLECTION)
             + '|a' + ((params && params.angularDeflection) ?? _STEP_WASM_ANGULAR)
             // [17/11] The native IGES knitting pass changed the number and
             // topology of bodies. Keep STEP hits, but re-read older IGES parses.
             + ((params && params.iges) ? '|NSTP20-IGES' : '|NSTP17');
  // [15/11] NSTP16 -> NSTP17 : MEDUSA tricote les faces des IGES en solides,
  // nomme les corps places par une matrice et marque les tôles (« sheet ») ;
  // une entree d'avant rendrait le resultat d'avant, sans ces champs.
  // [03/11] NSTP15 -> NSTP16 : regle couleur de MEDUSA refaite (face > coque >
  // solide > piece, plus de couleur d'arete sur les surfaces, faces sans couleur
  // marquees r = -1). Une entree d'avant rendrait les couleurs d'avant.
  // [17/09] Le digest lui-même est calculé par _stepDigestHex (plus bas), et
  // l'appelant peut le passer déjà calculé : sur 235 Mo, hacher deux fois le
  // même buffer — une fois pour le cache de parsing, une fois pour le cache de
  // géométrie — coûterait une seconde pleine pour un résultat identique.
  const h = hashHex || await _stepDigestHex(buffer);
  return h ? (h + salt + (_stepSpindleHashes.has(h) ? '|sp1' : '')) : null;   // [25/11] tores fuseaux restreints
}

// Digest du buffer en hexa : SHA-256 si disponible (file:// est un contexte
// sécurisé, donc crypto.subtle y est présent en pratique), sinon double FNV-1a
// en JS pur — le cache est local et non adversarial, la résistance aux
// collisions cryptographique n'y sert à rien, seule l'unicité de fait compte.
async function _stepDigestHex(buffer){
  if(buffer?.nasscadFileToken)return buffer.hashHex;
  try{
    if(typeof crypto !== 'undefined' && crypto.subtle && crypto.subtle.digest){
      const h = await crypto.subtle.digest('SHA-256', buffer);
      return Array.from(new Uint8Array(h)).map(b => b.toString(16).padStart(2,'0')).join('');
    }
  }catch(e){ /* tombe sur FNV ci-dessous */ }
  try{
    const u8 = new Uint8Array(buffer);
    let h1 = 0x811c9dc5 | 0, h2 = 0x811c9dc5 | 0;
    for(let i = 0; i < u8.length; i++){ h1 ^= u8[i]; h1 = Math.imul(h1, 0x01000193); }
    for(let i = u8.length - 1; i >= 0; i--){ h2 ^= u8[i]; h2 = Math.imul(h2, 0x01000193); }
    return 'fnv_' + (h1 >>> 0).toString(16) + '_' + (h2 >>> 0).toString(16) + '_' + u8.length;
  }catch(e){ return null; }
}

function _stepCacheGet(key){
  return _stepCacheOpen().then(db => {
    if(!db) return null;
    return new Promise((resolve) => {
      try{
        const rq = db.transaction(_STEP_CACHE_STORE, 'readonly')
                     .objectStore(_STEP_CACHE_STORE).get(key);
        rq.onsuccess = () => resolve(rq.result ? rq.result.nstp : null);
        rq.onerror   = () => resolve(null);
      }catch(e){ resolve(null); }
    });
  });
}

function _stepCacheDelete(key){
  _stepCacheOpen().then(db => {
    if(!db) return;
    try{
      db.transaction(_STEP_CACHE_STORE, 'readwrite')
        .objectStore(_STEP_CACHE_STORE).delete(key);
    }catch(e){ /* best-effort */ }
  });
}

// Fire-and-forget : encode le résultat (format occt-import-js) en NSTP v1,
// stocke, puis éviction LRU si le total dépasse _STEP_CACHE_MAX. Un échec
// (quota, encode) est silencieux : le cache est un bonus, jamais un blocage.
function _stepCachePut(key, result, label){
  try{
    const nstp = _nstpEncode(result);
    _stepCacheOpen().then(db => {
      if(!db) return;
      try{
        const tx = db.transaction(_STEP_CACHE_STORE, 'readwrite');
        tx.objectStore(_STEP_CACHE_STORE).put({ hash: key, nstp,
          size: nstp.byteLength, ts: Date.now(), name: label || '' });
        tx.oncomplete = () => _stepCacheEvict(db);
      }catch(e){ /* quota/priv — silencieux */ }
    });
  }catch(e){ /* encode raté → pas de cache, import inchangé */ }
}

function _stepCacheEvict(db){
  try{
    const idx = db.transaction(_STEP_CACHE_STORE, 'readonly')
                  .objectStore(_STEP_CACHE_STORE).index('ts');
    const entries = [];
    idx.openCursor().onsuccess = (ev) => {
      const cur = ev.target.result;
      if(cur){ entries.push({ hash: cur.value.hash, size: cur.value.size || 0 }); cur.continue(); }
      else{
        let total = entries.reduce((s, e) => s + e.size, 0);
        if(total <= _STEP_CACHE_MAX) return;
        const del = db.transaction(_STEP_CACHE_STORE, 'readwrite')
                      .objectStore(_STEP_CACHE_STORE);
        for(const e of entries){          // entries trié ts croissant (index) → LRU
          if(total <= _STEP_CACHE_MAX) break;
          del.delete(e.hash); total -= e.size;
        }
      }
    };
  }catch(e){ /* best-effort */ }
}

// [21/10] PURGE MANUELLE — bouton « Clear STEP import cache » (Files · Utils).
// Vide TOUT le magasin 'nstp' : entrées NSTP (résultat du parsing) ET NSPG
// (géométrie finale, même magasin, cf. _geoCachePut). Purger l'un sans l'autre
// ne servirait à rien : un réimport ressortirait du NSPG sans jamais reparser.
// Fonctionne aussi quand _stepCacheOff vaut true (ouverture directe, refermée
// ensuite) — c'est justement le cas où l'on veut repartir d'une base propre.
// Le décompte passe par count() et non par un curseur : un curseur charge les
// valeurs, soit jusqu'à 400 Mo de tampons lus pour rien avant de les jeter.
// Le cache des B-Rep EXACTS de MEDUSA (mémoire du process natif) n'est pas
// concerné : il vit et meurt avec le moteur.
function _stepCacheOpenAny(){
  if(!_stepCacheOff) return _stepCacheOpen().then(db => ({ db, own: false }));
  return new Promise((resolve) => {
    try{
      const req = indexedDB.open(_STEP_CACHE_DB, 1);
      req.onupgradeneeded = (ev) => {
        const st = ev.target.result.createObjectStore(_STEP_CACHE_STORE, { keyPath: 'hash' });
        st.createIndex('ts', 'ts');
      };
      req.onsuccess = () => resolve({ db: req.result, own: true });
      req.onerror   = () => resolve({ db: null, own: false });
    }catch(e){ resolve({ db: null, own: false }); }
  });
}
function _stepCacheCount(){
  return _stepCacheOpenAny().then(({ db, own }) => new Promise((resolve) => {
    if(!db) return resolve(null);
    try{
      const rq = db.transaction(_STEP_CACHE_STORE, 'readonly').objectStore(_STEP_CACHE_STORE).count();
      rq.onsuccess = () => { if(own) db.close(); resolve(rq.result); };
      rq.onerror   = () => { if(own) db.close(); resolve(null); };
    }catch(e){ if(own) db.close(); resolve(null); }
  }));
}
async function stepCacheClear(opts){
  const ask = !(opts && opts.confirm === false);
  const n = await _stepCacheCount();
  if(n === null){ nasLog('WARN', 'STEP import cache — IndexedDB unavailable, nothing to clear'); return false; }
  if(n === 0){ nasLog('OK', 'STEP import cache already empty'); return true; }
  if(ask && !confirm(`Clear the STEP import cache?\n\n${n} entr${n > 1 ? 'ies' : 'y'} (NSTP parsing + NSPG geometry).\nThe next import of each file will be parsed again from scratch.`)) return false;
  let before = null;
  try{ before = (await navigator.storage?.estimate?.())?.usage ?? null; }catch(e){ /* indicatif */ }
  const { db, own } = await _stepCacheOpenAny();
  const ok = await new Promise((resolve) => {
    if(!db) return resolve(false);
    try{
      const tx = db.transaction(_STEP_CACHE_STORE, 'readwrite');
      tx.objectStore(_STEP_CACHE_STORE).clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = tx.onabort = () => resolve(false);
    }catch(e){ resolve(false); }
  });
  if(own) db.close();
  if(!ok){ nasLog('ERROR', 'STEP import cache — clear failed (IndexedDB transaction aborted)'); return false; }
  let freed = '';
  try{
    const after = (await navigator.storage?.estimate?.())?.usage ?? null;
    if(before !== null && after !== null && before > after) freed = ` — ~${Math.round((before - after) / 1048576)} MB released`;
  }catch(e){ /* indicatif */ }
  nasLog('OK', `STEP import cache cleared — ${n} entr${n > 1 ? 'ies' : 'y'} removed${freed}`);
  return true;
}
if(typeof window !== 'undefined') window.stepCacheClear = stepCacheClear;

// Encode un résultat au format occt-import-js ({success, meshes:[...]}) en
// NSTP v1 — miroir exact du writer du compagnon Node, consommé par le
// _nstpDecode déjà présent dans ce fichier. Accepte indifféremment des
// Array JS (sortie WASM emval) ou des TypedArrays (sortie Booster décodée).
function _nstpEncode(result){
  const metas = [], bufs = [];
  let binLen = 0;
  for(const m of result.meshes){
    const posSrc = m.attributes && m.attributes.position && m.attributes.position.array;
    const idxSrc = m.index && m.index.array;
    if(!posSrc || !posSrc.length || !idxSrc || !idxSrc.length) continue;
    const pos = (posSrc instanceof Float32Array) ? posSrc : new Float32Array(posSrc);
    const idx = (idxSrc instanceof Uint32Array)  ? idxSrc : new Uint32Array(idxSrc);
    const nrmDomain = m.cornerNormals ? 'corner' : undefined;
    const nrmSrc = m.cornerNormals || (m.attributes && m.attributes.normal && m.attributes.normal.array);
    const nrm = nrmSrc && (nrmSrc.length === pos.length || nrmSrc.length === idx.length * 3)
      ? ((nrmSrc instanceof Float32Array) ? nrmSrc : new Float32Array(nrmSrc)) : null;
    const posOffset = binLen; binLen += pos.byteLength;
    const idxOffset = binLen; binLen += idx.byteLength;
    const nrmOffset = nrm ? binLen : undefined;
    if(nrm) binLen += nrm.byteLength;
    metas.push({ name: m.name || 'Body',
      color: (m.color && m.color.r !== undefined) ? { r: m.color.r, g: m.color.g, b: m.color.b } : null,
      // [27/08] Les couleurs par face doivent survivre au cache : sans cette
      // ligne, un second import du même fichier ressortait monochrome.
      faces: (m.faces && m.faces.length) ? m.faces : undefined,
      ref: m.ref || undefined,       // [24/09, soir] cf. _stepExactRef
      node: Number.isInteger(m.node) ? m.node : undefined,   // [23/10] cf. _stepAsmPaths
      ...(m.sheet ? { sheet: true } : {}),                   // [15/11] tôle (MEDUSA) : jamais bouchée
      posOffset, posCount: pos.length, idxOffset, idxCount: idx.length,
      ...(nrm ? { nrmOffset, nrmCount: nrm.length, ...(nrmDomain ? { nrmDomain } : {}) } : {}) });
    bufs.push(pos, idx);
    if(nrm) bufs.push(nrm);
  }
  if(!metas.length) throw new Error('NSTP encode: no usable mesh');
  // [23/10] La table d'assemblage et le niveau d'arbre de la source voyagent
  // avec l'entrée (cf. _stepAsmNeed) ; un lecteur antérieur les ignore.
  let json = new TextEncoder().encode(JSON.stringify({ success: true,
    source: 'nasscad-inside-cache/1.0', meshCount: metas.length,
    ...(result.assembly ? { assembly: result.assembly } : {}), asmLevel: result.asmLevel || 0,
    meshes: metas }));
  const pad = (4 - (json.length % 4)) % 4;
  if(pad){
    const j2 = new Uint8Array(json.length + pad); j2.set(json);
    for(let i = 0; i < pad; i++) j2[json.length + i] = 0x20;
    json = j2;
  }
  const out = new Uint8Array(16 + json.length + binLen);
  const dv = new DataView(out.buffer);
  out[0] = 0x4E; out[1] = 0x53; out[2] = 0x54; out[3] = 0x50;   // 'NSTP'
  dv.setUint32(4, 1, true);
  dv.setUint32(8, json.length, true);
  dv.setUint32(12, binLen, true);
  out.set(json, 16);
  let off = 16 + json.length;
  for(const b of bufs){
    out.set(new Uint8Array(b.buffer, b.byteOffset, b.byteLength), off);
    off += b.byteLength;
  }
  return out.buffer;
}

function _nstpDecode(arrayBuffer, cached){
  const dv = new DataView(arrayBuffer);
  if(arrayBuffer.byteLength < 16 || dv.getUint32(0, false) !== 0x4E535450) // 'NSTP'
    throw new Error('NSTP: invalid magic');
  const ver = dv.getUint32(4, true);
  if(ver !== 1) throw new Error('NSTP: version ' + ver + ' unsupported');
  const jsonLen = dv.getUint32(8, true);
  const binLen  = dv.getUint32(12, true);
  if(16 + jsonLen + binLen > arrayBuffer.byteLength)
    throw new Error('NSTP: truncated stream (' + arrayBuffer.byteLength + ' bytes)');
  const meta = JSON.parse(new TextDecoder('utf-8')
    .decode(new Uint8Array(arrayBuffer, 16, jsonLen)));
  const binBase = 16 + jsonLen;
  // Vues zéro-copie sur le buffer : pas de double coût, le pipeline aval copie
  // déjà lors de la conversion Z-up→Y-up (new Float32Array + Uint32Array).
  const meshes = (meta.meshes || []).map(m => {
    const attributes = { position: { array:
      new Float32Array(arrayBuffer, binBase + m.posOffset, m.posCount) } };
    let cornerNormals;
    if(m.nrmCount !== undefined){
      if(!Number.isInteger(m.nrmOffset) || !Number.isInteger(m.nrmCount)
         || m.nrmOffset < 0 || (m.nrmCount !== m.posCount && m.nrmCount !== m.idxCount * 3)
         || (m.nrmDomain === 'corner' && m.nrmCount !== m.idxCount * 3)
         || m.nrmOffset + m.nrmCount * 4 > binLen)
        throw new Error('NSTP: invalid normal buffer');
      const normals = new Float32Array(arrayBuffer, binBase + m.nrmOffset, m.nrmCount);
      if(m.nrmDomain === 'corner' || (m.nrmCount === m.idxCount * 3 && m.nrmCount !== m.posCount)) cornerNormals = normals;
      else attributes.normal = { array: normals };
    }
    return {
      name:  m.name,
      color: m.color || undefined,
      faces: (m.faces && m.faces.length) ? m.faces : undefined,
      ref:   m.ref || undefined,        // [24/09] cf. _stepExactRef
      node:  Number.isInteger(m.node) ? m.node : undefined,   // [23/10] cf. _stepAsmPaths
      ...(m.sheet ? { sheet: true } : {}),                    // [15/11] corps ouvert par conception (MEDUSA)
      attributes,
      ...(cornerNormals ? { cornerNormals } : {}),
      index: { array:
        new Uint32Array(arrayBuffer, binBase + m.idxOffset, m.idxCount) }
    };
  });
  const out = { success: true, meshes };
  if(meta.assembly && Array.isArray(meta.assembly.nodes)) out.assembly = meta.assembly;   // [23/10] MEDUSA /step, ou cache
  if(Number.isInteger(meta.asmLevel)) out.asmLevel = meta.asmLevel;
  return out;
}
// Split render vertices only where source corner normals differ. The welded
// topology stays in nasTopo, so sharp shading never changes the CSG solid.
function _stepApplyCornerNormals(geo, sourceIdx, sourceNormals){
  const ix = geo.index?.array, pa = geo.attributes?.position?.array;
  if(!ix || !pa || ix.length !== sourceIdx.length || sourceNormals?.length !== ix.length * 3) return false;
  let reversed = false, decided = false;
  for(let t = 0; t < ix.length; t += 3){
    const same = ix[t] === sourceIdx[t] && ix[t+1] === sourceIdx[t+1] && ix[t+2] === sourceIdx[t+2];
    const flip = ix[t] === sourceIdx[t] && ix[t+1] === sourceIdx[t+2] && ix[t+2] === sourceIdx[t+1];
    if(!same && !flip) return false;
    if(sourceIdx[t+1] !== sourceIdx[t+2]){
      if(decided && reversed !== !same) return false;
      reversed = !same; decided = true;
    }
  }
  const sign = reversed ? -1 : 1;
  function readNormal(c, out){
    const k = c % 3;
    const s = reversed ? c - k + (k === 1 ? 2 : k === 2 ? 1 : 0) : c;
    const x = sourceNormals[s*3] * sign;
    const y = sourceNormals[s*3+2] * sign;
    const z = -sourceNormals[s*3+1] * sign;
    const length = Math.hypot(x, y, z);
    if(!Number.isFinite(length) || length < 1e-12) return false;
    out[0] = x/length; out[1] = y/length; out[2] = z/length;
    return true;
  }
  const head = new Int32Array(pa.length / 3).fill(-1);
  const next = new Int32Array(ix.length), rep = new Uint32Array(ix.length);
  const renderIdx = new Uint32Array(ix.length);
  const n = new Float64Array(3), q = new Float64Array(3);
  let count = 0;
  for(let c = 0; c < ix.length; c++){
    const v = ix[c];
    if(v >= head.length || !readNormal(c, n)) return false;
    let id = head[v];
    while(id !== -1){
      if(!readNormal(rep[id], q)) return false;
      if(Math.abs(n[0]-q[0]) < 1e-6 && Math.abs(n[1]-q[1]) < 1e-6 && Math.abs(n[2]-q[2]) < 1e-6) break;
      id = next[id];
    }
    if(id === -1){ id = count++; rep[id] = c; next[id] = head[v]; head[v] = id; }
    renderIdx[c] = id;
  }
  const pos = new Float32Array(count*3), normals = new Float32Array(count*3), topo = new Uint32Array(count);
  for(let id = 0; id < count; id++){
    const c = rep[id], v = ix[c];
    readNormal(c, n);
    pos.set(pa.subarray(v*3, v*3+3), id*3);
    normals[id*3] = n[0]; normals[id*3+1] = n[1]; normals[id*3+2] = n[2];
    topo[id] = v;
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setIndex(new THREE.BufferAttribute(renderIdx, 1));
  geo.userData.nasTopo = topo;
  return true;
}

// ═══════════════════════════════════════════════════════════════════════════
// [PERF 17/09] NSPG v1 — CACHE DE GÉOMÉTRIE FINALE
//
// Le cache NSTP ci-dessus range le résultat du PARSING. C'est l'étage le moins
// cher : mesuré sur Scania-Engine-V8-XT-Turbo (1297 corps), le parsing natif
// coûte 113 s, la réparation 234,6 s et le lissage 17,5 s. Un hit NSTP annonce
// « zéro parsing » — c'est vrai, et c'est précisément le problème : il ne
// rembourse que 113 s sur 365, puis refait couture, réparation et lissage à
// l'identique, à chaque ouverture du même fichier, pour un résultat au bit près
// identique. Un cache qui ne sert que pour le tiers le moins cher n'est pas un
// cache, c'est un acompte.
//
// NSPG range l'AUTRE bout : la géométrie telle qu'elle part à l'écran. Après
// couture, réparation, lissage, bascule Z-up→Y-up et offset global — tout est
// cuit dans les buffers. Restaurer un import revient alors à construire des
// BufferGeometry sur des vues typées et à les accrocher à la scène : plus
// aucun calcul, quelle que soit la taille du fichier.
//
// Format — même esprit que NSTP (binaire, framé, zéro JSON dans le chemin
// chaud) :
//   [u32 'NSPG'][u32 version][u32 jsonLen][JSON utf8][padding 4][BIN]
// Le JSON ne porte que la table des matières (noms, couleurs, drapeaux,
// offsets) ; tout ce qui est volumineux est dans BIN, aligné 4, lu par VUES et
// non par copies — la géométrie restaurée pointe directement dans le tampon du
// cache, il n'existe donc jamais deux exemplaires des sommets en mémoire.
//
// Ce qui entre dans la CLÉ (cf. _geoCacheKey) : tout ce qui change le maillage
// produit — hash du fichier, déflexion, angle, angle de crête du lissage,
// bouche-trou, et le fait qu'une réparation ait été appliquée ou non. Ce
// dernier point est là pour une raison précise : importer sans MEDUSA (corps
// laissés non-manifold), puis lancer MEDUSA et réimporter en attendant des
// corps réparés, ne doit PAS ressortir la version non réparée du cache. Deux
// variantes coexistent donc, jamais plus.
//
// Le cache NSTP est conservé tel quel : il reste le filet quand la clé
// géométrique change (on a touché à un réglage) — le parsing, lui, n'a pas à
// être refait pour autant.
// ═══════════════════════════════════════════════════════════════════════════
let _STEP_GEO_CACHE = true;
const _NSPG_MAGIC = 0x4750534E; // 'NSPG' en little-endian

// Clé du cache géométrique. `repairApplied` doit être connu AVANT l'import —
// c'est le cas : il ne dépend que de la présence de MEDUSA et du drapeau
// _STEP_REPAIR_CLIENT_POOL, tous deux déterminés en amont.
// [17/11] Corps fait d'une seule face B-Rep (occt-import-js : brep_faces ;
// MEDUSA : faces) : une surface, jamais bouchée en « solide ».
function _stepOneFace(m){
  return ((m && m.brep_faces && m.brep_faces.length) || (m && m.faces && m.faces.length) || 0) === 1;
}
function _geoCacheKey(hashHex, repairApplied, isIges){
  if(_stepCacheOff || !_STEP_GEO_CACHE || !hashHex) return null;
  // [17/09] Le mode FreeCAD entre dans la clé. Il change la géométrie produite
  // — pas de couture, normales d'OCCT, pas de lissage — donc une entrée écrite
  // dans un mode n'est pas réutilisable dans l'autre. Sans ce champ, basculer
  // NASSCAD_STEP_TUNING.freecadMode sur un fichier déjà importé n'aurait
  // strictement aucun effet visible, et on chercherait longtemps pourquoi.
  return hashHex
    + '|d' + _STEP_WASM_DEFLECTION
    + '|a' + _STEP_WASM_ANGULAR
    + '|c30'                                  // angle de crête du lissage BFS (cf. _smoothBatch)
    + '|g' + (_STEP_CAP_GAPS ? 1 : 0)
    + '|r' + (repairApplied ? 1 : 0)
    + '|f' + (_STEP_LEAN_IMPORT ? 1 : 0)
    + '|coords'+(window.NasscadImportSettings?.preserveCoordinates!==false?1:0)
    // [17/11] Rebuild IGES geometry after the native knitting change without
    // invalidating unrelated STEP geometry in the browser cache.
    + (isIges ? '|NSPG17-IGES' : '|NSPG16')   // [26/11] 14 : STEP tout-solide soudé/bouché à l'import ; 15 : coques ouvertes = surfaces (m.sheet)
    + (_stepSpindleHashes.has(hashHex) ? '|sp1' : '');   // [25/11] tores fuseaux restreints à la lecture   // [17/11] NSPG15 : faces seules plus bouchées ; NSPG16 : IGES cousu sans MEDUSA ; NSPG17 : passe 2 et solides colles
                                              // [15/11] 13 : les tôles (m.sheet) ne sont plus bouchées — une entrée 12 l'a été
                                              // [03/11] 12 : conserve l'alpha par face et par corps dans le cache
                                              // [28/09 — audit] 3 : corps tessellés complétés (cf. _stepTessMissing)
}

function _geoCacheGet(key){
  return _stepCacheOpen().then(db => {
    if(!db) return null;
    return new Promise((resolve) => {
      try{
        const rq = db.transaction(_STEP_CACHE_STORE, 'readonly')
                     .objectStore(_STEP_CACHE_STORE).get(key);
        rq.onsuccess = () => resolve(rq.result ? rq.result.nstp : null);
        rq.onerror   = () => resolve(null);
      }catch(e){ resolve(null); }
    });
  });
}

// Même magasin, même éviction LRU, même budget que le cache NSTP : seule la clé
// diffère (suffixe NSPG2). Aucun changement de schéma IndexedDB — donc aucune
// migration à écrire, et une base existante continue de s'ouvrir en version 1.
function _geoCachePut(key, ab, label){
  try{
    _stepCacheOpen().then(db => {
      if(!db) return;
      try{
        const tx = db.transaction(_STEP_CACHE_STORE, 'readwrite');
        tx.objectStore(_STEP_CACHE_STORE).put({ hash: key, nstp: ab,
          size: ab.byteLength, ts: Date.now(), name: label || '' });
        tx.oncomplete = () => _stepCacheEvict(db);
      }catch(e){ /* quota/priv — silencieux, le cache est un bonus */ }
    });
  }catch(e){ /* idem */ }
}

// bodies : [{name, color:'#rrggbb', isManifold, geo, faces}] — `geo` est la
// géométrie FINALE, celle accrochée à la scène ; `faces` la table mFaces
// ([r,g,b,start,count,alpha?] par face topologique) ou null.
function _nspgEncode(bodies, meta){
  const chunks = [];
  let off = 0;
  // Tous les tableaux stockés sont des f32/u32 : leur byteLength est toujours
  // multiple de 4, l'alignement des vues est donc acquis sans padding interne.
  const put = (ta) => { const o = off; chunks.push(ta); off += ta.byteLength; return o; };
  const jb = [];
  for(const b of bodies){
    const g = b.geo;
    if(!g || !g.attributes || !g.attributes.position) continue;
    const pos = g.attributes.position.array;
    const nrm = g.attributes.normal ? g.attributes.normal.array : null;
    const idx = g.index ? g.index.array : null;
    const e = { n: b.name || '', c: b.color || null, m: !!b.isManifold };
    if(Number.isFinite(b.alpha) && b.alpha >= 0 && b.alpha <= 1) e.a = b.alpha;
    if(b.ref) e.r = String(b.ref);          // [24/09, soir] cf. _stepExactRef
    if(Array.isArray(b.path) && b.path.length) e.sp = b.path;   // [23/10] place dans l'arbre d'assemblage (o.stepPath)
    if(Array.isArray(b.root)) e.rt = b.root;                    // [28/10] racine unique cachée (o.stepRoot)
    if(b.inst) e.si = String(b.inst);                           // [28/10] nom d'occurrence de la pièce (o.stepInst)
    e.p = [put(pos instanceof Float32Array ? pos : new Float32Array(pos)), pos.length];
    if(nrm) e.nr = [put(nrm instanceof Float32Array ? nrm : new Float32Array(nrm)), nrm.length];
    if(idx) e.ix = [put(idx instanceof Uint32Array ? idx : new Uint32Array(idx)), idx.length];
    // [22/10] Identités topologiques (cf. _smoothBatch) : champ additif, ignoré
    // par un lecteur antérieur.
    const tp = g.userData && g.userData.nasTopo;
    if(tp instanceof Uint32Array && tp.length === pos.length / 3) e.tp = [put(tp), tp.length];
    if(b.faces && b.faces.length){
      // Couleur stockée DÉJÀ QUANTIFIÉE en 0xRRGGBB, pas en trois flottants.
      // Les deux seuls consommateurs de cette table (_applyFaceColors et
      // _dominantFaceHex) font exactement Math.round(v*255) : ranger l'octet et
      // le rendre en octet/255 est donc rigoureusement sans perte pour eux,
      // alors qu'un aller-retour par float32 fait dériver 1/3 en 0,33333334 —
      // inoffensif ici, mais c'est le genre d'écart qu'on finit par payer.
      // 12 octets par face, plus 4 si le lecteur fournit un alpha explicite.
      const n = b.faces.length;
      const fa = new Uint32Array(n * 3);
      const al = new Float32Array(n);
      al.fill(NaN); // absence d'alpha explicite : repli sur la table STEP
      let hasAlpha = false;
      for(let i = 0; i < n; i++){
        const f = b.faces[i];
        // [03/11] Face SANS couleur (MEDUSA ecrit r = -1, cf. _applyFaceColors) :
        // 0xFFFFFFFF, hors de toute teinte 0xRRGGBB, la garde telle quelle.
        fa[i*3]   = f[0] < 0 ? 0xFFFFFFFF
                  : ((Math.round(f[0]*255)<<16)|(Math.round(f[1]*255)<<8)|Math.round(f[2]*255)) >>> 0;
        fa[i*3+1] = f[3];
        fa[i*3+2] = f[4];
        if(Number.isFinite(f[5]) && f[5] >= 0 && f[5] <= 1){ al[i] = f[5]; hasAlpha = true; }
      }
      e.fc = [put(fa), n];
      if(hasAlpha) e.al = [put(al), n];
    }
    jb.push(e);
  }
  const jsonBytes = new TextEncoder().encode(JSON.stringify({ v:1, meta: meta || {}, bodies: jb }));
  const head = 12 + jsonBytes.length;
  const base = head + ((4 - (head % 4)) % 4);
  const out = new ArrayBuffer(base + off);
  const dv = new DataView(out);
  dv.setUint32(0, _NSPG_MAGIC, true);
  dv.setUint32(4, 1, true);
  dv.setUint32(8, jsonBytes.length, true);
  new Uint8Array(out, 12, jsonBytes.length).set(jsonBytes);
  let p = base;
  for(const c of chunks){
    new Uint8Array(out, p, c.byteLength).set(new Uint8Array(c.buffer, c.byteOffset, c.byteLength));
    p += c.byteLength;
  }
  return out;
}

function _nspgDecode(ab){
  const dv = new DataView(ab);
  if(dv.getUint32(0, true) !== _NSPG_MAGIC) throw new Error('NSPG: invalid signature');
  const ver = dv.getUint32(4, true);
  if(ver !== 1) throw new Error('NSPG: version ' + ver + ' not supported');
  const jsonLen = dv.getUint32(8, true);
  const j = JSON.parse(new TextDecoder().decode(new Uint8Array(ab, 12, jsonLen)));
  const head = 12 + jsonLen;
  const base = head + ((4 - (head % 4)) % 4);
  const f32 = (o, l) => new Float32Array(ab, base + o, l);
  const u32 = (o, l) => new Uint32Array(ab, base + o, l);
  const out = [];
  for(const e of j.bodies){
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(f32(e.p[0], e.p[1]), 3));
    if(e.nr) g.setAttribute('normal', new THREE.BufferAttribute(f32(e.nr[0], e.nr[1]), 3));
    if(e.ix) g.setIndex(new THREE.BufferAttribute(u32(e.ix[0], e.ix[1]), 1));
    if(e.tp && e.tp[1] === e.p[1] / 3) g.userData.nasTopo = u32(e.tp[0], e.tp[1]);   // [22/10]
    let faces = null;
    if(e.fc){
      const n = e.fc[1];
      const fa = u32(e.fc[0], n * 3);
      const al = e.al && e.al[1] === n ? f32(e.al[0], n) : null;
      faces = new Array(n);
      for(let i = 0; i < n; i++){
        const h = fa[i*3];
        const f = h === 0xFFFFFFFF ? [-1, -1, -1, fa[i*3+1], fa[i*3+2]]   // [03/11] face sans couleur
                : [((h>>16)&255)/255, ((h>>8)&255)/255, (h&255)/255, fa[i*3+1], fa[i*3+2]];
        if(al && Number.isFinite(al[i]) && al[i] >= 0 && al[i] <= 1) f.push(al[i]);
        faces[i] = f;
      }
    }
    out.push({ name: e.n, color: e.c, alpha: Number.isFinite(e.a) && e.a >= 0 && e.a <= 1 ? e.a : null,
      isManifold: e.m, geo: g, faces, ref: e.r || null,
      path: Array.isArray(e.sp) && e.sp.length ? e.sp : null,   // [23/10]
      root: Array.isArray(e.rt) ? e.rt : null, inst: typeof e.si === 'string' ? e.si : '' });   // [28/10]
  }
  return { meta: j.meta || {}, bodies: out };
}
// [23/10] La seule table des matières d'une entrée NSPG (niveau d'arbre, cf.
// _stepAsmNeed), sans construire ses géométries.
function _nspgMeta(ab){
  const dv = new DataView(ab);
  if(dv.getUint32(0, true) !== _NSPG_MAGIC) throw new Error('NSPG: invalid signature');
  const jsonLen = dv.getUint32(8, true);
  return JSON.parse(new TextDecoder().decode(new Uint8Array(ab, 12, jsonLen))).meta || {};
}

// Reconstruction des objets NASSCAD depuis une entrée NSPG. Volontairement le
// MIROIR EXACT de la phase 2c de _importSTEPSingle : même ordre, mêmes champs,
// même matériau de repli, même convention de nom. Toute divergence entre les
// deux ferait un import « depuis le cache » subtilement différent d'un import
// normal — exactement le genre de bug qu'on ne retrouve jamais.
function _geoCacheRestore(dec, file, groupId, groupLabel){
  const bodies = dec.bodies;
  undoPush('import');
  // [18/09] La table teinte → opacité voyage dans l'entrée de cache : un import
  // « depuis le cache » ne relit pas le texte, et sans elle le même fichier
  // ressortait opaque au second import. Miroir exact, comme le reste ici.
  _stepAlphaTable = (dec.meta && dec.meta.styleAlpha) ? { styleAlpha: dec.meta.styleAlpha } : null;
  const _impObjs = [];
  let meshCount = 0;
  for(const b of bodies){
    objCnt++;
    const col = b.color || _STEP_DEFAULT_COLOR;   // [03/11] cf. _STEP_DEFAULT_COLOR
    const _faceMats = _applyFaceColors(b.geo, b.faces, b.name, _stepAlphaOf, col);
    const _alpha = b.alpha == null ? _stepAlphaOf(col) : b.alpha;
    const mat = _faceMats || new THREE.MeshPhongMaterial({color:col, shininess:8,
      specular:0x1a1a1a, side:THREE.DoubleSide, transparent:_alpha < 1, opacity:_alpha});
    const mesh = new THREE.Mesh(b.geo, mat); mesh.castShadow = true; scene.add(mesh);
    mesh.position.set(0, 0, 0); // positions déjà cuites dans la géo (offset global inclus)
    mesh.updateMatrixWorld(true);
    const name = (b.name || file.name.replace(/\.[^.]+$/,'')) + '_' + objCnt;
    const obj  = {id:objCnt, name, type:'csg', mesh, color:col, isHole:false, isManifold:b.isManifold,
      stepGroupId:groupId, stepGroupLabel:groupLabel};
    if(b.path) obj.stepPath = b.path;   // [23/10] dossier d'assemblage, cf. _stepAsmPaths
    _stepTreeAttrs(obj, b.name || file.name.replace(/\.[^.]+$/,''), b.root, b.inst);   // [28/10]
    // [24/09, soir] Même lien vers le B-Rep exact qu'un import complet : sans
    // lui, un fichier sorti de ce cache s'exporterait en maillage.
    if(b.ref) obj._medusaRef = _stepExactRef(b.ref,
      [(dec.meta && dec.meta.gOx) || 0, (dec.meta && dec.meta.gOy) || 0, (dec.meta && dec.meta.gOz) || 0], b.geo, col, file);
    objs.push(obj); _impObjs.push(obj); meshCount++;
  }
  selObjs = _impObjs;
  return meshCount;
}

// ═══════════════════════════════════════════════════════════════════════════
// [NEW V4.7.1] NASSCAD BOOSTER — pont de communication réel (client HTTP local).
// Complète l'implémentation : le protocole NSTP v1 et le cache IDB existaient
// déjà ci-dessus ("Booster Inside"), mais rien n'appelait encore un vrai
// compagnon natif sur le réseau — ce bloc est ce pont.
// Détection : GET http://127.0.0.1:_BOOSTER_PORT/ping, timeout court (300ms,
// cf. commentaire d'origine ligne ~121), résultat mis en cache pour la session
// (pas de re-détection à chaque import : soit le process tourne, soit non).
// Appel : POST .../step avec le buffer STEP brut en corps, SANS Content-Type
// explicite (requête CORS "simple", cf. note sécurité d'origine) ; la réponse
// est déjà un buffer NSTP v1 — décodée par le _nstpDecode déjà existant.
// Échec à tout moment (process pas lancé, crashé en cours de route, port pris
// par autre chose) → _boosterState repassé à false, fallback silencieux vers
// le chemin WASM Worker/main-thread existant, AUCUNE régression.
// ═══════════════════════════════════════════════════════════════════════════
const _BOOSTER_PORT = 8765;
const _BOOSTER_URL  = `http://127.0.0.1:${_BOOSTER_PORT}`;
let _boosterState = null; // null=pas encore testé, true/false=résultat mis en cache pour la session
let _medusaHasStepNormals = false; // /stepstream?normals=1 must be explicit for older readers
// [PERF 17/09] Horodatage de la dernière sonde NÉGATIVE. _repairBatch et
// _smoothBatch remettaient _boosterState à null à CHAQUE appel (« il a pu
// démarrer depuis »), donc re-sondaient le port à chaque lot : sur une session
// sans MEDUSA et un fichier découpé en N chunks, cela fait 2 × N sondes de
// 300 ms de pure latence, payées pour une réponse qu'on connaît déjà. La
// re-sonde garde tout son sens — juste pas plus d'une par minute.
let _boosterProbeTs = 0;
const _BOOSTER_REPROBE_MS = 60000;
function _boosterMaybeReprobe(){
  // [04/11] MEDUSA déjà vu dans cette session : il revient vite (relancé, redémarré après une
  // annulation). Re-sonde après 5 s au lieu d'une minute — la minute reste pour une session
  // sans MEDUSA, où chaque sonde perdue coûte sans rien rapporter.
  const wait = (typeof _medusaSeenAlive !== 'undefined' && _medusaSeenAlive) ? 5000 : _BOOSTER_REPROBE_MS;
  if(_boosterState === false && (performance.now() - _boosterProbeTs) > wait)
    _boosterState = null;
}

async function _detectBooster(timeoutMs){
  // [FIX 28/09 — audit] Un « absent » n'est plus définitif pour toute la session :
  // MEDUSA lancé après l'ouverture de la page, ou trop occupé pour répondre en
  // 300 ms à la première sonde, restait ignoré par les imports STEP jusqu'à F5.
  // Même règle que _repairBatch/_smoothBatch : re-sonde, au plus une par minute.
  _boosterMaybeReprobe();
  // [04/11] Application de bureau : l'état de MEDUSA vient du processus principal, sans délai
  // ni tuyau — consulté même quand un « absent » est en cache (après une annulation, MEDUSA
  // redémarre en quelques secondes).
  if(_boosterState === false && typeof _medusaDesktopStatus === 'function'
     && (await _medusaDesktopStatus()) === 'up') _boosterState = null;
  if(_boosterState !== null) return _boosterState;
  // [04/11 — Nass : « de temps à autres, [MEDUSA] n'annonce pas le chargement et
  // n'affiche pas la progression, cela dit ça charge le step malgré tout »] La sonde est
  // celle des booléens quand l'hôte la fournit (_medusaProbe, NASSCAD_V4_7_0.htm) :
  // MEDUSA OCCUPÉ n'y est plus MEDUSA ABSENT (cf. _medusaBusyOk). Avant, 300 ms sans
  // réponse suffisaient — MEDUSA traite ses requêtes une par une — et l'import partait
  // en silence sur le lecteur WASM du navigateur. L'horodatage ne retient plus que les
  // sondes NÉGATIVES, comme son commentaire le disait : un « false » posé ailleurs
  // (garde des booléens, panne en vol) se re-sonde aussitôt au lieu d'attendre une
  // minute après la dernière sonde, même positive.
  let ok = false;
  if(typeof _medusaProbe === 'function'){
    const seen = (typeof _medusaSeenAlive !== 'undefined') && _medusaSeenAlive;
    try{ ok = !!(await _medusaProbe(timeoutMs || (seen ? 2000 : 800))); }catch(_){ ok = false; }
  } else ok = await _boosterPing(timeoutMs || 800);
  _boosterState = ok;
  if(ok) nasLog('OK', '⚡ NASSCAD Engine detected (native engine) — native tessellation available');
  else _boosterProbeTs = performance.now();
  return ok;
}
// Sonde du module pour un hôte sans _medusaProbe — même règle : délai expiré après une
// première réponse = occupé, donc présent.
let _boosterSeen = false;
async function _boosterPing(timeoutMs){
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try{
    const res = await fetch(`${_BOOSTER_URL}/ping`, (typeof _nasPingInit === 'function') ? _nasPingInit(ctrl.signal) : { signal: ctrl.signal });
    clearTimeout(timer);
    if(!res.ok) return false;
    // [22/10] Le /ping dit aussi si le moteur lit ?topo=1 (cf. _smoothBatch). La
    // variable vit dans le HTM ; absente (autre hôte), on n'y touche pas.
    try{
      const _pj = JSON.parse(await res.text());
      if(typeof _medusaHasCsgTopo !== 'undefined') _medusaHasCsgTopo = !!(_pj && _pj.csgtopo === true);
      _medusaHasAsmTree = !!(_pj && _pj.asmtree === true);   // [23/10] arbre d'assemblage, cf. _stepAsmNeed
      _medusaHasIges = !!(_pj && _pj.iges === true);         // [14/11] MEDUSA lit l'IGES, cf. _medusaReadsIges
      _medusaHasStepNormals = !!(_pj && _pj.stepnormals === true);
    }catch(_){ /* /ping illisible : capacité inchangée */ }
    _boosterSeen = true;
    return true;
  }catch(e){
    return !!(e && e.name === 'AbortError' && _boosterSeen);
  }finally{ clearTimeout(timer); }
}
// [04/11] Import servi par un cache de NASSCAD : MEDUSA ne reçoit rien, sa console
// resterait muette — c'était l'autre moitié du « n'annonce pas le chargement ». Une
// ligne [FILE] l'y annonce (GET /stepheld?file=…, ignoré par un MEDUSA antérieur :
// 404). Seulement si MEDUSA est déjà connu présent — jamais de sonde pour une annonce —
// et sans attendre la réponse.
function _stepCacheAnnounce(name, size, from, hashHex){
  if(_boosterState !== true || !name) return;
  const q = '?file=' + encodeURIComponent(String(name).slice(0, 200))
          + '&size=' + Math.max(0, Math.round(+size || 0)) + '&from=' + from
          + (hashHex ? '&tag=' + String(hashHex).slice(0, 32) : '');
  try{ fetch(`${_BOOSTER_URL}/stepheld${q}`).then(r => r.text()).catch(() => {}); }catch(_){ /* annonce seulement */ }
}

// ── Lissage BFS en LOT via MEDUSA natif (POST /smooth, v2.3) ──────────────
// Cible directe du goulot mesure sur import STEP multi-corps (~7 min de
// silence sur 1449 corps) : au lieu de dispatcher CHAQUE corps, l'un après
// l'autre, au seul Worker JS Postprocess (postProcessCSGGeo), on envoie TOUS
// les corps en UNE requete — le serveur les traite en parallele (thread par
// coeur, corps 100% independants). Repli : si MEDUSA absent OU si le batch
// echoue en cours de route, comportement STRICTEMENT identique a avant
// (boucle sequentielle sur postProcessCSGGeo, y compris son court-circuit
// <400 faces) — zero regression fonctionnelle possible, juste plus lent.
//
// [CHOIX DELIBERE] postProcessCSGGeo appelle geo.toNonIndexed() avant de
// deleguer (etale en triangle-soup, perd l'index existant), parce que le
// Worker JS a besoin de re-souder par position de toute facon (_ppMerge).
// Notre algo natif (smoothMeshBFSLocal, MEDUSA) fait CE MEME weld en
// premiere etape, en interne — lui envoyer une geo DEJA indexee (frequent
// en sortie de _manifoldRepair : Manifold WASM produit une geo indexee)
// est donc strictement equivalent en resultat, et evite l'aller-retour
// couteux indexe -> etale -> re-soude. On saute delibrement toNonIndexed()
// ici, uniquement sur le chemin natif.
// [11/08] _repairBatch — mirror exact de _smoothBatch (juste en dessous), meme
// raison d'etre : N corps independants, un thread par coeur cote MEDUSA plutot
// que sequentiel/pool-limite cote client. Mesure Scania-Engine-V8-XT-Turbo
// (1297 corps, meme lot) : repair via pool client (4 workers) = 234.6s vs
// smooth natif = 17.5s pour un probleme de meme forme — 13x, cf. session
// Nass 11/08. Contrat de retour DIFFERENT de _smoothBatch : celle-ci a son
// repli intégré (retourne toujours un tableau valide) ; _repairBatch retourne
// null sur tout echec plutot que de dupliquer le repli — Phase 2a plus bas
// possède déjà un chemin pool-client concurrent complet et testé (session
// précédente), pas de raison de le récrire ici, juste de le sauter quand
// MEDUSA a répondu.
async function _repairBatch(geos){
  if(!geos.length) return [];
  _boosterMaybeReprobe(); // re-sonde : peut avoir demarre depuis — mais throttlee (cf. sa definition)
  if(await _detectBooster()){
    try{
      const _bt0 = performance.now();
      // Triangle soup NON indexe — meme forme que ce qu'envoyait _manifoldRepair
      // par corps. /repair fait lui-meme le weld+union cote serveur (identique
      // a la technique client, cf. commentaire du handler C++).
      // [13/08 FIX] _weldAndCheckManifold (en amont, cf. pipeline STEP) peut
      // laisser geo INDEXEE (ligne "geo.index ? geo.index.count : ..." un peu
      // plus haut dans le pipeline le confirme deja) — position.array donne
      // alors les sommets SOUDES uniques, pas un compte lie au nombre de
      // triangles, d'ou "nVert not a multiple of 3" cote serveur des qu'une
      // geo indexee passait ici tel quelle. _smoothBatch (juste en dessous)
      // gerait deja les deux cas (envoie l'index a part) ; /repair attend du
      // non-indexe pur cote protocole, donc ici la bonne reponse est de
      // convertir AVANT emballage plutot que de changer le protocole serveur.
      const _meshesToSend = geos.map(geo => {
        const _g = geo.index ? geo.toNonIndexed() : geo;
        return { pos: _g.attributes.position.array };
      });

      let _totalBytes = 4; // u32 meshCount
      for(const m of _meshesToSend) _totalBytes += 4 + m.pos.byteLength;
      const _reqBuf = new ArrayBuffer(_totalBytes);
      const _dv = new DataView(_reqBuf);
      let _off = 0;
      _dv.setUint32(_off, _meshesToSend.length, true); _off += 4;
      for(const m of _meshesToSend){
        _dv.setUint32(_off, m.pos.length / 3, true); _off += 4;
        new Uint8Array(_reqBuf, _off, m.pos.byteLength).set(
          new Uint8Array(m.pos.buffer, m.pos.byteOffset, m.pos.byteLength));
        _off += m.pos.byteLength;
      }

      const _res = await fetch(`${_BOOSTER_URL}/repair`, { method: 'POST', body: _reqBuf });
      // [meme classe que /smooth et /csg] une reponse d'erreur est du JSON brut,
      // pas le format binaire frame — verifier AVANT de parser comme tel. Un
      // 404 (vieux MEDUSA sans /repair) tombe aussi ici : pas de content-type
      // binaire attendu -> _res.ok false -> catch -> repli normalement.
      const _ctype = _res.headers.get('content-type') || '';
      if(!_res.ok || _ctype.includes('application/json')){
        let _errMsg = `MEDUSA HTTP ${_res.status}`;
        try{ const _ej = await _res.json(); if(_ej && _ej.error) _errMsg = _ej.error; }catch(e){ /* corps illisible : on garde le statut HTTP */ }
        throw new Error(_errMsg);
      }
      const _respBuf = await _res.arrayBuffer();
      const _rdv = new DataView(_respBuf);
      const _jsonLen = _rdv.getUint32(0, true);
      const _meta = JSON.parse(new TextDecoder().decode(new Uint8Array(_respBuf, 4, _jsonLen)));
      if(!_meta.success) throw new Error(_meta.error || 'native repair failed (unknown reason)');

      let _rOff = 4 + _jsonLen;
      const _outGeos = _meta.counts.map((cnt, _mi) => {
        const vBytes = cnt * 3 * 4;
        const positions = new Float32Array(_respBuf.slice(_rOff, _rOff + vBytes)); _rOff += vBytes;
        const idxCnt = _meta.idxCounts[_mi];
        const idxBytes = idxCnt * 4;
        const indices = new Uint32Array(_respBuf.slice(_rOff, _rOff + idxBytes)); _rOff += idxBytes;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        g.setIndex(new THREE.BufferAttribute(indices, 1));
        return g;
      });
      // Contrat identique a _smoothBatch : les geos d'ENTREE sont consommees/
      // liberees ici, l'appelant ne doit plus y toucher ensuite (succes only).
      geos.forEach(g => g.dispose());
      nasLog('OK', `⚡ MEDUSA: ${geos.length} body(ies) repaired natively in ${((performance.now()-_bt0)/1000).toFixed(2)}s (${_meta.repairedCount}/${geos.length} actually repaired)`);
      return _outGeos;
    }catch(e){
      nasLog('WARN', `MEDUSA repair batch failed (${e.message}) — falling back to client worker pool`);
      // geos intactes (rien disposé avant succès complet) — le repli plus bas
      // (Phase 2a, chemin pool-client) peut les reprendre telles quelles.
    }
  }
  return null; // signale au caller : MEDUSA absent ou en echec, repli necessaire
}

async function _smoothBatch(geos, creaseDeg){
  if(!geos.length) return [];
  _boosterMaybeReprobe(); // re-sonde : peut avoir demarre depuis — mais throttlee (cf. sa definition)
  if(await _detectBooster()){
    try{
      const _bt0 = performance.now();
      // [22/10] ?topo=1 : un corps FERMÉ est lissé sans être ressoudé, et chaque
      // sommet lissé revient avec le numéro du sommet reçu dont il est la copie.
      // Composé avec les identités que la géométrie portait déjà (résultat
      // booléen), c'est la topologie que le booléen suivant relira au lieu de
      // souder (cf. _csgTopoOf, NASSCAD_V4_7_0.htm).
      const _wantTopo = (typeof _medusaHasCsgTopo !== 'undefined') && _medusaHasCsgTopo === true;
      const _inTopo = geos.map(g => (typeof _csgTopoOf === 'function') ? _csgTopoOf(g) : null);
      let _nExact = 0;
      const _meshesToSend = geos.map(geo => {
        const posArr = geo.attributes.position.array;
        let idxArr;
        if(geo.index){
          // THREE.js utilise parfois Uint16Array (<65536 vertices) — le
          // protocole /smooth exige u32, upcast si besoin (valeurs preservees).
          idxArr = (geo.index.array instanceof Uint32Array) ? geo.index.array : new Uint32Array(geo.index.array);
        } else {
          const n = posArr.length / 3;
          idxArr = new Uint32Array(n);
          for(let i = 0; i < n; i++) idxArr[i] = i;
        }
        return { pos: posArr, idx: idxArr };
      });

      let _totalBytes = 8; // f32 creaseDeg + u32 meshCount
      for(const m of _meshesToSend) _totalBytes += 8 + m.pos.byteLength + m.idx.byteLength;
      const _reqBuf = new ArrayBuffer(_totalBytes);
      const _dv = new DataView(_reqBuf);
      let _off = 0;
      _dv.setFloat32(_off, creaseDeg, true); _off += 4;
      _dv.setUint32(_off, _meshesToSend.length, true); _off += 4;
      for(const m of _meshesToSend){
        _dv.setUint32(_off, m.pos.length / 3, true); _off += 4;
        _dv.setUint32(_off, m.idx.length / 3, true); _off += 4;
        new Uint8Array(_reqBuf, _off, m.pos.byteLength).set(
          new Uint8Array(m.pos.buffer, m.pos.byteOffset, m.pos.byteLength));
        _off += m.pos.byteLength;
        new Uint8Array(_reqBuf, _off, m.idx.byteLength).set(
          new Uint8Array(m.idx.buffer, m.idx.byteOffset, m.idx.byteLength));
        _off += m.idx.byteLength;
      }

      const _res = await fetch(`${_BOOSTER_URL}/smooth${_wantTopo ? '?topo=1' : ''}`, { method: 'POST', body: _reqBuf });
      // [FIX meme classe que /csg] une reponse d'erreur est du JSON BRUT, pas
      // le format binaire framé — verifier AVANT de parser comme tel.
      const _ctype = _res.headers.get('content-type') || '';
      if(!_res.ok || _ctype.includes('application/json')){
        let _errMsg = `MEDUSA HTTP ${_res.status}`;
        try{ const _ej = await _res.json(); if(_ej && _ej.error) _errMsg = _ej.error; }catch(e){ /* corps illisible : on garde le statut HTTP */ }
        throw new Error(_errMsg);
      }
      const _respBuf = await _res.arrayBuffer();
      const _rdv = new DataView(_respBuf);
      const _jsonLen = _rdv.getUint32(0, true);
      const _meta = JSON.parse(new TextDecoder().decode(new Uint8Array(_respBuf, 4, _jsonLen)));
      if(!_meta.success) throw new Error(_meta.error || 'native smooth failed (unknown reason)');

      // [v2.4] Reponse desormais INDEXEE (regroupement par vertex soude +
      // ilot, cf. nasscad_booster.cpp) — idxCounts porte le nombre d'indices
      // par mesh, en plus de counts (nombre de vertices de sortie, desormais
      // significativement plus petit que faces*3 sur les pieces majoritairement
      // lisses). Reduit la memoire navigateur ET la bande passante reseau du
      // meme coup, pas seulement la taille de reponse.
      // [COMPAT] Serveur v2.3 encore en place (pas recompile) : pas de champ
      // idxCounts → traiter la reponse comme l'ancien format non-indexe.
      // Sans ce garde, idxCounts[_mi] serait undefined → index VIDE construit
      // silencieusement → corps invisibles sans erreur. Jamais ca.
      const _hasIdx = Array.isArray(_meta.idxCounts);
      if(!_hasIdx) nasLog('WARN', 'MEDUSA server predates v2.4 (no indexed smooth) — using legacy non-indexed format; rebuild the server to get the memory reduction');
      let _rOff = 4 + _jsonLen;
      const _outGeos = _meta.counts.map((cnt, _mi) => {
        const bytes = cnt * 3 * 4;
        const positions = new Float32Array(_respBuf.slice(_rOff, _rOff + bytes)); _rOff += bytes;
        const normals   = new Float32Array(_respBuf.slice(_rOff, _rOff + bytes)); _rOff += bytes;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        g.setAttribute('normal',   new THREE.Float32BufferAttribute(normals, 3));
        if(_hasIdx){
          const idxCnt = _meta.idxCounts[_mi];
          const idxBytes = idxCnt * 4;
          const indices  = new Uint32Array(_respBuf.slice(_rOff, _rOff + idxBytes)); _rOff += idxBytes;
          g.setIndex(new THREE.BufferAttribute(indices, 1));
          // [22/10] Bloc topo (u32 × cnt) : présent pour chaque maillage si ?topo=1 a
          // été lu. Gardé seulement quand le maillage était fermé (topoExact) — un
          // maillage ouvert a été soudé comme avant, le booléen le soudera aussi.
          if(_meta.topo === true){
            const src = new Uint32Array(_respBuf.slice(_rOff, _rOff + cnt * 4)); _rOff += cnt * 4;
            if(Array.isArray(_meta.topoExact) && _meta.topoExact[_mi] === 1){
              const _it = _inTopo[_mi];
              let ids = src;
              if(_it){ ids = new Uint32Array(cnt); for(let k = 0; k < cnt; k++) ids[k] = _it[src[k]]; }
              g.userData.nasTopo = ids;
              _nExact++;
            }
          }
        }
        return g;
      });
      // Contrat identique a postProcessCSGGeo : les geos d'ENTREE sont
      // consommees/liberees ici, l'appelant ne doit plus y toucher ensuite.
      geos.forEach(g => g.dispose());
      const _totalOutVerts = _meta.counts.reduce((a,b)=>a+b, 0);
      nasLog('OK', `⚡ MEDUSA: ${geos.length} body(ies) smoothed natively in ${((performance.now()-_bt0)/1000).toFixed(2)}s (indexed: ${_totalOutVerts.toLocaleString('en-US')} verts)`
        + (_meta.topo === true ? ` · exact topology kept on ${_nExact}/${geos.length}` : ''));
      return _outGeos;
    }catch(e){
      nasLog('WARN', `MEDUSA smooth batch failed (${e.message}) — falling back to sequential JS Postprocess Worker`);
      // tombe dans le repli ci-dessous, geos intactes (rien disposé avant succès complet)
    }
  }
  // ── Repli : comportement STRICTEMENT identique a avant cette session
  // (sequentiel, un seul Worker JS Postprocess, court-circuit <400 faces
  // inclus via postProcessCSGGeo inchangee) ──
  const _out = [];
  for(const geo of geos) _out.push(await postProcessCSGGeo(geo, creaseDeg));
  return _out;
}

// [NEW] Streaming NSTS : consomme /stepstream frame par frame — chaque mesh est
// disponible dès SA tessellation terminée côté natif, au lieu d'attendre le bloc
// NSTP complet. Parser incrémental sur ReadableStream : accumule les octets,
// extrait chaque frame [u32 jsonLen][json][pos f32][idx u32][normales f32 optionnelles] dès qu'elle est
// complète. Frame {"end":true} = fin (ou {"end":true,"error"} = échec côté
// serveur en cours de route → on jette, l'appelant retombe sur /step classique).
// ── [24/09] Référence au B-Rep exact d'un corps importé ─────────────────────
// MEDUSA garde la géométrie exacte de chaque corps qu'il lit et la désigne par
// « ref » (« h<empreinte du fichier>:<rang>:<signature> », cf. ImportEntry dans
// nasscad_medusa.cpp). On mémorise avec elle ce qu'il faut pour la replacer à
// l'export :
//   off  — la translation globale appliquée à l'import (pass 2, centrage) ;
//   col0 — la couleur d'origine (une couleur changée = couleurs de faces
//          d'origine abandonnées, cf. step-export.js) ;
//   fp   — l'empreinte de la géométrie affichée (nombres de sommets et
//          d'indices, hash du contenu). Une géométrie modifiée depuis l'import
//          (booléenne, réparation, transformation « cuite », édition) ne
//          correspond plus : l'export retombe alors sur le maillage, jamais
//          sur l'ancien corps ;
// Le fichier source (File/Blob) est rangé à part, par étiquette, dans
// _stepExactSources : si MEDUSA ne tient plus ce B-Rep au moment de l'export
// (redémarré, ou import sorti du cache du navigateur sans passer par lui),
// step-export.js le lui renvoie (/stepload) — une relecture sans maillage,
// sous la même empreinte. À part, et non dans _medusaRef : le journal
// d'annulation et le fichier projet sérialisent _medusaRef, et un File n'a
// rien à y faire (IndexedDB en recopierait le contenu à chaque action).
//
// Hash du contenu : MurmurHash3 (x86, 32 bits) sur les BITS des positions puis
// sur les indices. Un multiply-xor naïf ne suffirait pas : deux inversions de
// signe s'y annulent, et un miroir « cuit » d'une pièce centrée garde nombre
// de sommets ET boîte englobante — c'est exactement le cas à attraper.
function _stepGeoHash(g){
  const pa = g.attributes.position, ix = g.index;
  let h = 0x9747b28c | 0, len = 0;
  const eat = (w) => {
    let k = Math.imul(w | 0, 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    h ^= Math.imul(k, 0x1b873593);
    h = (h << 13) | (h >>> 19);
    h = (Math.imul(h, 5) + 0xe6546b64) | 0;
  };
  const arr = pa.array;
  if(arr instanceof Float32Array && pa.itemSize === 3 && !pa.isInterleavedBufferAttribute){
    const u = new Uint32Array(arr.buffer, arr.byteOffset, pa.count * 3);
    for(let i = 0; i < u.length; i++) eat(u[i]);
    len += u.length;
  }else{
    const f = new Float32Array(3), u = new Uint32Array(f.buffer);
    for(let i = 0; i < pa.count; i++){
      f[0] = pa.getX(i); f[1] = pa.getY(i); f[2] = pa.getZ(i);
      eat(u[0]); eat(u[1]); eat(u[2]);
    }
    len += pa.count * 3;
  }
  if(ix){
    const a = ix.array, n = ix.count;
    for(let i = 0; i < n; i++) eat(a[i]);
    len += n;
  }
  h ^= len;
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}
function _stepGeoFingerprint(g){
  if(!g || !g.attributes || !g.attributes.position) return null;
  return { n: g.attributes.position.count, i: g.index ? g.index.count : 0, h: _stepGeoHash(g) };
}
const _stepExactSources = new Map();          // étiquette MEDUSA → File/Blob source
function _stepExactRef(ref, off, geo, col, src){
  const r = String(ref), tag = r.split(':')[0];
  if(src && typeof src.slice === 'function' && /^[hw][0-9a-f]{32}$/.test(tag)) _stepExactSources.set(tag, src);   // [24/11] w : import sans MEDUSA
  if(src && typeof src.slice === 'function' && /^w[0-9a-f]{32}$/.test(tag) && typeof _stepSrcSave === 'function') _stepSrcSave(tag, src);   // [24/11] gardé pour après réouverture
  return { ref: r, off: off.slice(0, 3), col0: col, fp: _stepGeoFingerprint(geo) };
}
// ?tag= pour MEDUSA : les 32 premiers chiffres hexa du SHA-256 du fichier. Il
// identifie le fichier auprès du moteur d'une session à l'autre ; sans lui
// (digest indisponible), MEDUSA prend une étiquette de session, comme avant.
function _stepTagQuery(hashHex){
  return (typeof hashHex === 'string' && /^[0-9a-f]{32,}$/.test(hashHex)) ? '?tag=' + hashHex.slice(0, 32) : '';
}

async function _readStepFileViaBoosterStream(buffer, params, onMesh, hashHex){
  const ctrl=new AbortController();
  const timeoutMs=Math.max(120000,Math.ceil(buffer.byteLength/(1024*1024))*3000);
  const timer=setTimeout(()=>ctrl.abort(),timeoutMs);
  let reader;
  try {
  const tagQuery = _stepTagQuery(hashHex);
  const normalQuery = _medusaHasStepNormals ? (tagQuery ? '&normals=1' : '?normals=1') : '';
  // [04/11] MEDUSA traite une requête à la fois et n'envoie ses en-têtes qu'en prenant le
  // fichier : tant que fetch n'a pas répondu, il finit autre chose (ou reçoit encore le
  // fichier). Au-delà d'1,5 s le spinner le dit, au lieu de « parsing » ; le texte d'avant
  // revient dès que MEDUSA prend le fichier.
  const _sbEl = document.getElementById('csg-spinner-sub'), _lbEl = document.getElementById('csg-spinner-label');
  let _waitTxt = null, _prevSub = null;
  const _waitT = setTimeout(() => {
    if(!_sbEl || typeof showSpinner !== 'function') return;
    _prevSub = _sbEl.textContent;
    _waitTxt = (_prevSub ? _prevSub.replace(/ — MEDUSA: parsing file…$/, '') + ' — ' : '') + 'waiting for MEDUSA to take the file…';
    showSpinner(_lbEl ? _lbEl.textContent : 'MEDUSA', _waitTxt, 'indeterminate');
  }, 1500);
  let res;
  try { res = await fetch(`${_BOOSTER_URL}/stepstream${tagQuery}${normalQuery}`, { method: 'POST', body: buffer, signal:ctrl.signal }); }
  finally {
    clearTimeout(_waitT);
    if(_waitTxt && _sbEl && _sbEl.textContent === _waitTxt) showSpinner(_lbEl ? _lbEl.textContent : 'MEDUSA', _prevSub, 'indeterminate');
  }
  if(!res.ok || !res.body){
    const err = new Error('stream unavailable (HTTP ' + res.status + ')');
    err.streamUnsupported = true; // vieux serveur sans /stepstream → repli /step
    throw err;
  }
  reader = res.body.getReader();
  let buf = new Uint8Array(0);
  const meshes = [];
  let endInfo = null;

  const append = (chunk) => {
    const merged = new Uint8Array(buf.length + chunk.length);
    merged.set(buf, 0); merged.set(chunk, buf.length);
    buf = merged;
  };
  const tryParseFrames = () => {
    for(;;){
      if(buf.length < 4) return;
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      const jsonLen = dv.getUint32(0, true);
      if(buf.length < 4 + jsonLen) return;
      const meta = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + jsonLen)));
      if(meta.end){
        endInfo = meta;
        buf = buf.subarray(4 + jsonLen);
        return;
      }
      if(meta.nrmCount !== undefined && (!Number.isInteger(meta.nrmCount)
         || meta.nrmCount < 0
         || (meta.nrmCount !== meta.posCount && meta.nrmCount !== meta.idxCount * 3)
         || (meta.nrmDomain === 'corner' && meta.nrmCount !== meta.idxCount * 3)))
        throw new Error('NSTS: invalid normal count');
      const posBytes = meta.posCount * 4, idxBytes = meta.idxCount * 4;
      const nrmBytes = (meta.nrmCount || 0) * 4;
      const total = 4 + jsonLen + posBytes + idxBytes + nrmBytes;
      if(buf.length < total) return; // frame incomplète : attendre la suite
      // Copies (slice) : détachées du gros accumulateur, GC-friendly
      const pos = new Float32Array(buf.slice(4 + jsonLen, 4 + jsonLen + posBytes).buffer);
      const idxEnd = 4 + jsonLen + posBytes + idxBytes;
      const idx = new Uint32Array(buf.slice(4 + jsonLen + posBytes, idxEnd).buffer);
      const nrm = nrmBytes ? new Float32Array(buf.slice(idxEnd, total).buffer) : null;
      const cornerNormals = nrm && (meta.nrmDomain === 'corner'
        || (meta.nrmCount === meta.idxCount * 3 && meta.nrmCount !== meta.posCount)) ? nrm : null;
      const mesh = { name: meta.name, color: meta.color || undefined,
        faces: (meta.faces && meta.faces.length) ? meta.faces : undefined,
        ref: meta.ref || undefined,   // [24/09] B-Rep exact gardé par MEDUSA (cf. _stepExactRef)
        node: Number.isInteger(meta.node) ? meta.node : undefined,   // [23/10] cf. _stepAsmPaths
        ...(meta.sheet ? { sheet: true } : {}),                      // [15/11] corps ouvert par conception
        attributes: { position: { array: pos }, ...(nrm && !cornerNormals ? { normal: { array: nrm } } : {}) },
        ...(cornerNormals ? { cornerNormals } : {}),
        index: { array: idx } };
      meshes.push(mesh);
      if(onMesh) try{ onMesh(mesh, meshes.length); }catch(e){ /* la progression ne doit jamais casser l'import */ }
      buf = buf.subarray(total);
    }
  };

  for(;;){
    const { done, value } = await reader.read();
    if(value && value.length){ append(value); tryParseFrames(); }
    if(done) break;
  }
  if(endInfo && endInfo.error) throw new Error(endInfo.error);
  if(!meshes.length) throw new Error('empty stream');
  // [23/10] Moteur « asmtree » : la table d'assemblage arrive dans la frame
  // finale, et les corps — reçus dans l'ordre où ils ont fini — sont remis dans
  // l'ordre du fichier (rang de leur référence, celui de /step) : les dossiers
  // d'Objects se lisent comme l'arbre du fichier, et les numéros « _N » ne
  // dépendent plus de la course entre les threads du moteur.
  const _asm = endInfo && endInfo.assembly;
  if(_asm && Array.isArray(_asm.nodes)){
    const rk = m => { const r = String(m.ref || '').split(':'); return r.length === 3 && /^\d+$/.test(r[1]) ? +r[1] : Infinity; };
    meshes.sort((a, b) => (rk(a) - rk(b)) || 0);
    return { success: true, meshes, assembly: _asm };
  }
  return { success: true, meshes };
  }catch(error){
    if(ctrl.signal.aborted){const e=new Error('MEDUSA import timed out after '+Math.round(timeoutMs/1000)+' seconds.');e.boosterAlive=true;e.nativeCanceled=true;throw e;}
    throw error;
  }finally{clearTimeout(timer);if(reader){await reader.cancel().catch(()=>{});reader.releaseLock();}}
}

// POST du buffer STEP brut au compagnon natif. Le buffer n'est PAS détaché par
// fetch() (contrairement à un postMessage transferable vers un Worker) — reste
// utilisable ensuite si ce chemin échoue et qu'on retombe sur le Worker WASM.
async function _readStepFileViaBooster(buffer, params, hashHex){
  const ctrl = new AbortController();
  const timeoutMs = Math.max(120000, Math.ceil(buffer.byteLength / (1024*1024)) * 3000); // 3s/Mo, plancher 2min
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try{
    // [19/09] IFC et STEP partagent le conteneur ISO 10303-21 ; seul le schema
    // change. MEDUSA a un point d'entree dedie, et /step sait aussi renifler —
    // on vise quand meme /ifc explicitement, c'est plus clair dans ses logs.
    const tagQuery = _stepTagQuery(hashHex);
    const normalQuery = _medusaHasStepNormals ? (tagQuery ? '&normals=1' : '?normals=1') : '';
    const _ep = (params && params.ifc) ? '/ifc' : '/step' + tagQuery + normalQuery;
    res = await fetch(`${_BOOSTER_URL}${_ep}`, { method: 'POST', body: buffer, signal: ctrl.signal });
  }catch(e){
    if(e.name === 'AbortError'){
      const err = new Error(`timeout after ${(timeoutMs/1000).toFixed(0)}s — server probably stuck on this file`);
      throw err; // PAS de err.boosterAlive : un serveur qui ne répond pas dans ce délai est traité comme mort
    }
    throw e;
  }finally{
    clearTimeout(timer);
  }
  if(!res.ok){
    let msg = 'HTTP ' + res.status;
    try{ const j = await res.json(); if(j && j.error) msg = j.error; }catch(e){ /* corps non-JSON, on garde le code HTTP */ }
    const err = new Error(msg);
    // Le serveur a RÉPONDU (juste avec une erreur) — il est vivant, seul CE fichier
    // a échoué (géométrie exotique, entité non supportée...). Ne pas désactiver le
    // Booster pour le reste de la session sur la base d'un seul fichier capricieux.
    err.boosterAlive = true;
    throw err;
  }
  const ab = await res.arrayBuffer();
  return _nstpDecode(ab, false);
}
// ═══════════════════════════════════════════════════════════════════════════
// [NEW V4.5.0] STEP WORKER POOL — le F4 de l'audit initial, réparé.
// L'ancien _stepSlot SINGLETON sérialisait tous les chunks dans UN seul Worker :
// le "mode PARALLEL" du slicer ne parallélisait en réalité que le pipeline
// main-thread (sewing du chunk N-1 pendant le parsing du chunk N). Désormais :
// un pool de Web Workers, chacun portant SA propre instance occt-import-js
// (WASM mono-thread par instance — mais N instances = N chunks réellement
// simultanés sur N cœurs). C'est le portage navigateur pur du pool
// worker_threads du compagnon Node : même bénéfice, zéro process externe —
// toute la lumière dans un seul récipient.
// Création LAZY : slot 0 seul pour un import simple ; les slots suivants ne
// naissent que si plusieurs chunks arrivent de front (slicing gros fichiers).
// Prudence mémoire : chaque instance WASM porte son heap propre (plusieurs
// centaines de MB possibles sur un chunk de 70MB) et le navigateur ne révèle
// jamais la vraie RAM — plafond dur à 4, et hardwareConcurrency-1 pour
// laisser un cœur au main thread (UI, sewing, Three.js).
let _stepPool = [];            // [{worker, ready, dead, busy, cbs:Map, idx}]
let _stepWorkerFailed = false; // échec GLOBAL (slot 0 KO) → main-thread pour la session
let _stepJobId = 0;
const _STEP_POOL_MAX = Math.max(1, Math.min((navigator.hardwareConcurrency || 2) - 1, 4));

function _occtWorkerSrc(occtJsAbsUrl){
  return [
    `importScripts(${JSON.stringify(occtJsAbsUrl)});`,
    `let _occt = null;`,
    `self.onmessage = async function(ev){`,
    `  const d = ev.data;`,
    `  if(d.type === 'init'){`,
    `    try{`,
    `      var cfg = { locateFile: function(p){ return p; } };`,
    `      if(d.wasmModule){`,
    `        cfg.instantiateWasm = function(imports, receive){`,
    `          WebAssembly.instantiate(d.wasmModule, imports).then(function(inst){ receive(inst, d.wasmModule); })`,
    `            .catch(function(e){ self.postMessage({type:'error', msg:'instantiateWasm: ' + ((e&&e.message)||e)}); });`,
    `          return {};`,
    `        };`,
    `      } else {`,
    `        cfg.wasmBinary = d.wasmBytes;`,
    `      }`,
    `      _occt = await occtimportjs(cfg);`,
    `      self.postMessage({type:'ready'});`,
    `    } catch(err){`,
    `      self.postMessage({type:'error', msg:'OCCT Worker init failed: ' + ((err&&err.message)||err)});`,
    `    }`,
    `    return;`,
    `  }`,
    `  if(d.type === 'read'){`,
    `    const {id, buffer, params} = d;`,
    `    try{`,
    `      if(!_occt) throw new Error('OCCT Worker not initialized');`,
    // [14/11] IGES : meme module, meme format de sortie — seul le lecteur change.
    `      const result = (params && params.iges) ? _occt.ReadIgesFile(new Uint8Array(buffer), params)`,
    `                                             : _occt.ReadStepFile(new Uint8Array(buffer), params);`,
    // [PERF 17/09] Sommets et index convertis en tableaux TYPÉS ici, dans le
    // Worker, puis renvoyés en TRANSFERABLES. occt-import-js sort des tableaux
    // JS ordinaires (emval) : sur un corps de 2,7 M triangles, ce sont ~12 M de
    // nombres boxés que le structured clone du postMessage recopie un par un
    // vers le thread principal, avant que la passe 1 ne les recopie encore dans
    // un Float32Array. Converti ici, le passage de frontière devient un simple
    // changement de propriétaire d'ArrayBuffer — coût nul — et la conversion
    // elle-même ne pèse plus sur le thread qui doit rester réactif.
    // En cas de structure inattendue, on renvoie le résultat BRUT : une
    // optimisation ne doit jamais pouvoir casser ce qui marchait.
    `      var _tr = new Set();`,
    `      try{`,
    `        var _ms = (result && result.meshes) || [];`,
    `        for(var _i = 0; _i < _ms.length; _i++){`,
    `          var _m = _ms[_i], _a = _m.attributes;`,
    `          if(_a && _a.position && _a.position.array){`,
    `            var _p = _a.position.array;`,
    `            if(!(_p instanceof Float32Array)) _p = new Float32Array(_p);`,
    `            _a.position.array = _p; _tr.add(_p.buffer);`,
    `          }`,
    `          if(_a && _a.normal && _a.normal.array){`,
    `            var _n = _a.normal.array;`,
    `            if(!(_n instanceof Float32Array)) _n = new Float32Array(_n);`,
    `            _a.normal.array = _n; _tr.add(_n.buffer);`,
    `          }`,
    `          if(_m.index && _m.index.array){`,
    `            var _x = _m.index.array;`,
    `            if(!(_x instanceof Uint32Array)) _x = new Uint32Array(_x);`,
    `            _m.index.array = _x; _tr.add(_x.buffer);`,
    `          }`,
    `        }`,
    `      } catch(convErr){ _tr.clear(); }`,
    `      self.postMessage({type:'result', id, result}, Array.from(_tr));`,
    `    } catch(err){`,
    `      self.postMessage({type:'error', id, msg:(err&&err.message)||String(err)});`,
    `    }`,
    `  }`,
    `};`
  ].join('\n');
}

function _initStepWorkerSlot(idx){
  if(_stepWorkerFailed) return null;
  if(_stepPool[idx]) return _stepPool[idx];
  try{
    const occtJsAbsUrl = new URL('occt-import-js.js', document.baseURI).href;
    const blob = new Blob([_occtWorkerSrc(occtJsAbsUrl)], {type:'application/javascript'});
    const blobUrl = URL.createObjectURL(blob);
    const worker = new Worker(blobUrl);
    const slot = {worker, ready:false, dead:false, busy:false, cbs:new Map(), idx};
    _stepPool[idx] = slot;
    worker.onmessage = function(e){
      const d = e.data;
      if(d.type === 'ready'){
        URL.revokeObjectURL(blobUrl); // différé au 'ready' — safe Electron/WebView2 (cf. _createPoolWorker)
        slot.ready = true;
        nasLog('OK', `OCCT Worker #${idx} (STEP) ready — parsing offloaded from main thread`);
        return;
      }
      if(d.type === 'error' && d.id === undefined){
        // erreur d'INIT (pas liée à un job) — slot 0 KO = bascule globale main-thread
        // (comportement historique) ; slot >0 KO = pool juste réduit, on continue.
        nasLog('WARN', `OCCT Worker #${idx} init failed (${d.msg})` +
          (idx === 0 ? ' — fallback to main-thread' : ' — pool reduced'));
        slot.dead = true;
        if(idx === 0) _stepWorkerFailed = true;
        return;
      }
      if(d.id === undefined) return;
      const cb = slot.cbs.get(d.id);
      if(!cb) return;
      slot.cbs.delete(d.id);
      slot.busy = false;
      if(d.type === 'result') cb.resolve(d.result);
      else cb.reject(new Error(d.msg || 'Unknown OCCT Worker error'));
    };
    worker.onerror = function(e){
      nasLog('WARN', `OCCT Worker #${idx} error (${e.message||e})` +
        (idx === 0 ? ' — falling back to main-thread for the rest of the session'
                   : ' — slot removed from pool'));
      slot.dead = true; slot.ready = false;
      slot.cbs.forEach(cb => cb.reject(new Error('OCCT Worker crashed: ' + (e.message||'unknown'))));
      slot.cbs.clear();
      if(idx === 0) _stepWorkerFailed = true;
    };
    _sendOcctWasmToStepWorker(worker, idx);
    return slot;
  } catch(err){
    nasLog('WARN', `OCCT Worker #${idx} unavailable (${err.message})` +
      (idx === 0 ? ' — fallback to main-thread. If this persists: some browsers restrict ' +
      'Workers under file:// — serve NASSCAD via a small local HTTP server ' +
      '(e.g. python -m http.server) to get around this restriction.' : ''));
    if(idx === 0) _stepWorkerFailed = true;
    _stepPool[idx] = null;
    return null;
  }
}
// Transfert zero-copy du WASM déjà décodé (base64 inline ou XHR fallback, cf. _getOcct)
// vers UN worker du pool — celui-ci ne doit JAMAIS tenter de fetch() le .wasm lui-même
// (c'est exactement ce fetch qui posait problème sous file:// avant l'inlining base64).
// [PERF 17/09] Compilation UNIQUE du binaire OCCT, partagée par le pool.
// Chaque slot recevait jusqu'ici sa propre copie des ~7,25 Mo et appelait
// occtimportjs({wasmBinary}) : autant de compilations WebAssembly complètes que
// de slots, pour un binaire rigoureusement identique. Un WebAssembly.Module est
// structured-cloneable vers un Worker du même agent cluster — on compile donc
// une fois ici, et les slots suivants instancient directement via le hook
// instantiateWasm d'Emscripten. Économie : (N-1) compilations et (N-1) copies
// de 7,25 Mo.
// Le slot 0 garde DÉLIBÉRÉMENT le chemin par octets : sa compilation est de
// toute façon la première (rien à mutualiser), et c'est le seul slot dont
// l'échec bascule toute la session en main-thread — on ne lui fait donc courir
// aucun risque nouveau. Un slot >0 qui échouerait ne fait que réduire le pool,
// cas déjà géré (cf. onmessage/onerror, branche idx !== 0).
let _occtWasmModP = null;
function _occtWasmModule(bytes){
  if(_occtWasmModP) return _occtWasmModP;
  _occtWasmModP = WebAssembly.compile(bytes).catch(e => {
    nasLog('DBG', `OCCT WASM pre-compile unavailable (${e.message}) — pool slots fall back to raw bytes`);
    return null;
  });
  return _occtWasmModP;
}

async function _sendOcctWasmToStepWorker(worker, idx){
  if(!window._OCCT_WASM) await _ensureOcctB64Companion();
  let bytes = window._OCCT_WASM || _decodeOcctWasmB64();
  if(!bytes){
    try{ bytes = await _preloadOcctWasm(); window._OCCT_WASM = bytes; }
    catch(e){
      nasLog('WARN', `OCCT Worker #${idx||0}: WASM not found (${e.message}) — fallback to main-thread`);
      const s = _stepPool[idx||0]; if(s) s.dead = true;
      if(!idx) _stepWorkerFailed = true;
      return;
    }
  }
  // [PERF 17/09] Slots >0 : on envoie le MODULE déjà compilé, pas les octets.
  if(idx > 0){
    const mod = await _occtWasmModule(bytes);
    if(mod){
      worker.postMessage({type:'init', wasmModule: mod});
      nasLog('DBG', `OCCT Worker #${idx} — reusing pre-compiled WASM module (no recompilation)`);
      return;
    }
  }
  // Copie nécessaire : window._OCCT_WASM doit rester utilisable par _getOcct() (fallback
  // main-thread) ET par les autres slots du pool — un transfer neutraliserait l'original.
  const bytesCopy = bytes.slice();
  worker.postMessage({type:'init', wasmBytes: bytesCopy}, [bytesCopy.buffer]);
}

// Acquiert un slot PRÊT et LIBRE : réutilise un slot dispo, sinon en crée un
// (lazy, jusqu'à _STEP_POOL_MAX vivants), sinon ATTEND qu'un se libère.
// Le timeout ne s'applique qu'à la READINESS (init qui foire → main-thread,
// comportement historique) : si au moins un slot a été prêt, on attend sans
// limite une libération — les watchdogs par job protègent déjà des hangs, et
// basculer en main-thread pendant que le pool bosse gèlerait l'UI pour rien.
async function _stepPoolAcquire(timeoutMs=15000){
  if(_stepWorkerFailed) return null;
  _initStepWorkerSlot(0);
  const t0 = performance.now();
  return new Promise(resolve=>{
    const iv = setInterval(()=>{
      if(_stepWorkerFailed){ clearInterval(iv); resolve(null); return; }
      for(const s of _stepPool){
        if(s && !s.dead && s.ready && !s.busy){
          s.busy = true; clearInterval(iv); resolve(s); return;
        }
      }
      const alive = _stepPool.filter(s => s && !s.dead).length;
      if(alive < _STEP_POOL_MAX){
        let idx = 0; while(_stepPool[idx]) idx++;
        _initStepWorkerSlot(idx); // ready async — les ticks suivants le verront
      }
      if(performance.now()-t0 > timeoutMs){
        const anyEverReady = _stepPool.some(s => s && s.ready && !s.dead);
        if(anyEverReady) return; // pool vivant mais saturé → on attend une libération
        clearInterval(iv);
        nasLog('WARN', `OCCT Worker not ready after ${timeoutMs}ms — fallback to main-thread`);
        resolve(null);
      }
    }, 50);
  });
}

// Lecture STEP via un worker du pool si dispo, sinon fallback synchrone main-thread.
// Watchdog généreux (base 25 min, scalé taille) : gros fichiers multi-corps =
// plusieurs minutes légitimes, mais un hang WASM silencieux ne doit pas bloquer.
// ═══════════════════════════════════════════════════════════════════════════
// [26/08] Normalisation couleur des résultats occt-import-js (chemin WASM).
//
// occt-import-js est compilé sur OCCT 7.6 (vérifié dans le binaire :
// "Open CASCADE STEP translator 7.6"). Depuis OCCT 7.5, Quantity_Color stocke
// du RGB LINÉAIRE et le lecteur STEP convertit les COLOUR_RGB du fichier
// (sRGB) vers ce linéaire ; occt-import-js appelle Red()/Green()/Blue() et
// renvoie donc du linéaire.
//
// Vérifié empiriquement en Node sur un STEP écrit par OCCT :
//   fichier  COLOUR_RGB('',1.,0.4,0.)      → #FF6600
//   retour   [1, 0.13286831974983215, 0]   → #FF2200
//
// Deux défauts corrigés ici, au SEUL point de sortie du chemin WASM :
//   1. linéaire → sRGB, pour s'aligner sur MEDUSA (qui convertit désormais
//      côté C++ via occtColorToSRGB) et sur FreeCAD/Fusion ;
//   2. occt-import-js renvoie un TABLEAU [r,g,b], alors que tout le pipeline
//      aval teste `mColor.r !== undefined` — la couleur était donc purement
//      et simplement perdue sur ce chemin, et la palette COL[] prenait le
//      relais sans le dire. Sortie normalisée en objet {r,g,b}.
//
// Ne s'applique JAMAIS aux résultats MEDUSA : ils arrivent déjà en sRGB objet
// par _nstpDecode. Appliquer les deux ferait une double conversion.
// ══════════════════════════════════════════════════════════════════════════
// [27/08] _applyFaceColors — DiffuseColor par face, à la FreeCAD.
//
// UNE seule implémentation, appelée par les deux importeurs (step-import.js et
// step-xcaf.js). C'est délibéré : les deux bugs couleur du 26/08 venaient
// précisément de deux chemins censés être identiques qui avaient divergé
// (_softenColor appliqué d'un côté seulement, {r,g,b} contre [r,g,b]).
//
// mFaces = une entrée [r,g,b,start,count] PAR FACE topologique, dans l'ordre du
// TopExp_Explorer — l'indice dans le tableau est le numéro de face. Ce tableau
// est conservé tel quel dans geo.userData.faceRanges : c'est lui qui rendra la
// sélection et la recoloration d'une face possibles.
//
// Pour le rendu, deux fusions — toutes deux réversibles puisque l'original est
// gardé : un matériau par COULEUR distincte, et les faces CONSÉCUTIVES qui
// partagent ce matériau réunies en une seule plage. Sur une pièce réelle les
// faces de même teinte se suivent presque toujours, donc le nombre d'appels de
// dessin est proche du nombre de couleurs, pas du nombre de faces.
//
// Retourne le tableau de matériaux, ou null si rien d'exploitable — l'appelant
// retombe alors sur son matériau unique, comportement d'avant inchangé.
// [11/09] Diagnostic couleurs par face. Mesuré DANS le fichier Scania :
// 38 635 faces topologiques, 14 906 portent un style propre, et seulement 176
// sont réellement jaunes #dddd0d — sur 2 corps. Les 53 corps dont le SOLIDE est
// jaune ont, pour 50 d'entre eux, 100 % de leurs faces stylées : la règle OCCT
// dit que le jaune y est intégralement écrasé. S'il reste du jaune à l'écran,
// ce n'est donc pas le fichier — c'est que la table de faces n'arrive pas
// jusqu'ici, ou qu'elle n'est plus alignée sur la géométrie. Ces compteurs
// disent lequel des deux, corps par corps. `nasFaceColorReport()` dans la
// console Script imprime le bilan après un import.
// Les lignes sont GARDÉES en mémoire, pas seulement écrites : le niveau DBG est
// filtré du log visible par défaut (cf. le bouton DBG du panneau Logs), donc un
// diagnostic qui n'existe qu'en DBG est un diagnostic que personne ne lit.
// nasFaceColorReport() les réimprime en OK — visibles sans toucher au filtre —
// et le bilan part aussi dans le panneau CSG, à côté du « STEP imported ».
let _facDiagN = 0, _facDiagOk = 0, _facDiagTally = {}, _facDiagLines = [];
function _facDiag(kind, name, info){
  _facDiagTally[kind] = (_facDiagTally[kind] || 0) + 1;
  // Les corps sains sont l'immense majorité et n'apprennent rien : on n'en
  // garde qu'un échantillon. Un plafond commun aux deux remplissait le tampon
  // avec 200 lignes « ok » et jetait précisément les cas qu'on cherche.
  const _ok = (kind === 'ok');
  if(_ok ? (_facDiagOk++ < 10) : (_facDiagN++ < 200)){
    const _l = `[face-color] ${kind} — ${name || '?'}: ${info}`;
    _facDiagLines.push(_l);
    nasLog('DBG', _l);
  }
}
function nasFaceColorReset(){ _facDiagN = 0; _facDiagOk = 0; _facDiagTally = {}; _facDiagLines = []; }
// Bilan lisible sans filtre : une ligne de synthèse + les cas à problème.
// Retourne le texte complet, pour un copier-coller depuis la console Script.
function nasFaceColorReport(n){
  const t = Object.entries(_facDiagTally).sort((a,b)=>b[1]-a[1]);
  if(!t.length){ nasLog('OK','[face-color] no body analysed'); return '[face-color] no body analysed'; }
  const bilan = '[face-color] summary — ' + t.map(([k,v])=>k+':'+v).join('  ');
  nasLog('OK', bilan);
  try{ if(typeof _csgLog === 'function') _csgLog(bilan); }catch(e){}
  // Les lignes « ok » n'apprennent rien : on remonte d'abord les autres.
  const bad = _facDiagLines.filter(l => l.indexOf('[face-color] ok —') !== 0);
  const pick = (bad.length ? bad : _facDiagLines).slice(0, n || 20);
  pick.forEach(l => nasLog('OK', l));
  if(bad.length > pick.length) nasLog('OK', `[face-color] … ${bad.length - pick.length} more line(s) — nasFaceColorReport(200)`);
  return [bilan].concat(_facDiagLines).join('\n');
}
// Export explicite : un Run NassScript s'exécute dans une IIFE isolée, où une
// déclaration de fonction de ce fichier n'est pas forcément visible.
try{ window.nasFaceColorReport = nasFaceColorReport; window.nasFaceColorReset = nasFaceColorReset; }catch(e){}

// [18/09] alphaOf : fonction teinte(0xRRGGBB) → opacité, ou absente. Elle vient
// de la table de styles du fichier (nasStepDeclaredAlpha) et ne touche que les
// teintes que le fichier déclare explicitement transparentes ; sans elle, ou
// pour toute teinte inconnue, le matériau est opaque — comportement d'avant.
// [03/11] fallback : teinte d'une face SANS couleur (r < 0 dans la table : le
// fichier ne lui en donne aucune, ni a elle, ni a sa coque, ni a son solide, ni a
// sa piece — cf. resolvePartColor, nasscad_medusa.cpp). C'est la teinte par
// defaut du corps ('#rrggbb' ou 0xRRGGBB) ; absente, _STEP_DEFAULT_COLOR.
function _applyFaceColors(geo, mFaces, _dbgName, alphaOf, fallback){
  if(!mFaces || mFaces.length < 2){
    _facDiag('single-colour', _dbgName, `mFaces=${mFaces ? mFaces.length : 'null'}`);
    return null;
  }
  const _idxCount = geo.index ? geo.index.count : geo.attributes.position.count;
  let _drop = 0, _span = 0;
  const _fb = fallback === undefined || fallback === null ? _STEP_DEFAULT_COLOR : fallback;
  const _fbHex = typeof _fb === 'number' ? (_fb >>> 0) & 0xFFFFFF : (parseInt(String(_fb).replace('#', ''), 16) & 0xFFFFFF);
  // [03/11] a : opacite que le LECTEUR donne a la face (6e element, MEDUSA),
  // sinon celle de la table de declaration pour cette teinte (cf. alphaOf).
  const _mk = (c, a) => {
    if(a === undefined) a = alphaOf ? alphaOf(c) : 1;
    return new THREE.MeshPhongMaterial({color:c, shininess:8, specular:0x1a1a1a,
      side:THREE.DoubleSide, transparent:a < 1, opacity:a});
  };
  const _mats = [], _byColor = new Map();
  const _groups = [], _areaOf = [];
  let _covered = 0, _run = null;
  geo.clearGroups();
  for(const f of mFaces){
    const _fs = f[3];
    if(_fs + f[4] > _span) _span = _fs + f[4];
    if(_fs >= _idxCount){ _drop++; continue; }
    const _cnt = Math.min(f[4], _idxCount - _fs);
    if(_cnt <= 0){ _drop++; continue; }
    const _hex = f[0] < 0 ? _fbHex
               : (Math.round(f[0]*255)<<16)|(Math.round(f[1]*255)<<8)|Math.round(f[2]*255);
    const _fa = (typeof f[5] === 'number' && f[5] >= 0 && f[5] < 1) ? f[5] : undefined;   // [03/11]
    const _key = _fa === undefined ? _hex : _hex + ':' + _fa.toFixed(3);
    let _mi = _byColor.get(_key);
    if(_mi === undefined){ _mi = _mats.length; _byColor.set(_key, _mi); _mats.push(_mk(_hex, _fa)); }
    if(_run && _run.mi === _mi && _run.start + _run.count === _fs){ _run.count += _cnt; }
    else { if(_run) _groups.push(_run); _run = { start:_fs, count:_cnt, mi:_mi }; }
    _areaOf[_mi] = (_areaOf[_mi] || 0) + _cnt;
    if(_fs + _cnt > _covered) _covered = _fs + _cnt;
  }
  if(_run) _groups.push(_run);
  if(!_mats.length){
    // Toutes les plages hors buffer : la géométrie n'est plus celle sur
    // laquelle la table a été calculée. `span` contre `idx` donne le facteur.
    _facDiag('ranges-off-mesh', _dbgName, `${mFaces.length} face(s), span=${_span}, idx=${_idxCount}, ratio=${(_span/(_idxCount||1)).toFixed(3)}`);
    geo.clearGroups(); return null;
  }
  // ── [11/09] Triangles qu'AUCUNE face ne revendique ───────────────────────
  // Deux origines : le gap-fill (_capStepGaps) qui ajoute en fin de buffer, et
  // les trous INTÉRIEURS — des triangles nés du sewing, entre deux plages de
  // faces, que la table ne couvre pas. Ils étaient traités différemment et tous
  // les deux mal : la queue partait sur le matériau 0, les trous sur AUCUN.
  //
  // Matériau 0, c'est la couleur de la PREMIÈRE face rencontrée — un accident
  // d'ordre de parcours, sans aucun rapport avec l'endroit où sont ces
  // triangles. Sur un corps comme le carter Scania (#2950 : 1 751 faces orange,
  // 7 gris clair, 15 gris foncé) l'orange est premier, donc tout ce qui n'était
  // revendiqué par personne devenait orange. C'est exactement la contamination
  // par proximité de couture : ce n'est pas le fichier qui déborde, c'est nous
  // qui peignons les raccords avec la teinte de la face n° 0.
  //
  // On prend le matériau DOMINANT en surface, pas le premier venu, et on
  // comble aussi les trous intérieurs — sans groupe, three.js ne dessinait
  // simplement pas ces triangles.
  let _dom = 0;
  for(let i = 1; i < _areaOf.length; i++) if((_areaOf[i]||0) > (_areaOf[_dom]||0)) _dom = i;
  _groups.sort((a,b)=>a.start-b.start);
  let _hole = 0, _tail = 0, _cursor = 0;
  for(const g of _groups){
    if(g.start > _cursor){ _hole += g.start - _cursor; geo.addGroup(_cursor, g.start - _cursor, _dom); }
    geo.addGroup(g.start, g.count, g.mi);
    if(g.start + g.count > _cursor) _cursor = g.start + g.count;
  }
  if(_cursor < _idxCount){ _tail = _idxCount - _cursor; geo.addGroup(_cursor, _tail, _dom); }
  const _fill = `holes=${_hole} tail=${_tail} dominant=#${_mats[_dom].color.getHex().toString(16).padStart(6,'0')}`;
  if(_drop) _facDiag('ranges-partial', _dbgName, `${_drop}/${mFaces.length} face(s) outside buffer, span=${_span}, idx=${_idxCount}, ${_fill}`);
  else if(_hole || _tail) _facDiag('gaps-filled', _dbgName, `${mFaces.length} face(s), ${_mats.length} colour(s), ${geo.groups.length} group(s), ${_fill}`);
  else _facDiag('ok', _dbgName, `${mFaces.length} face(s), ${_mats.length} colour(s), ${geo.groups.length} group(s)`);
  geo.userData.faceRanges = mFaces;
  return _mats;
}

// [11/09] _dominantFaceHex — la teinte qui couvre le plus de triangles dans une
// table mFaces. UNE seule implémentation, appelée par les deux importeurs, pour
// la même raison que _applyFaceColors ci-dessus : deux chemins censés donner le
// même résultat finissent toujours par diverger.
//
// Sert à trancher le cas MÉLANGÉ, celui que _adoptBrepFaces et _xcafFaceColors
// laissaient en l'état : les faces sont peintes correctement, mais la couleur
// du CORPS reste celle que le fichier a posée sur le MANIFOLD_SOLID_BREP, et
// elle peut contredire tout ce qui est affiché. Les faces héritées portent déjà
// la couleur du solide dans la table, donc si l'essentiel du corps n'est pas
// stylé c'est elle qui l'emporte d'elle-même et rien ne bouge.
//
// Départage par teinte la plus basse à surface égale : deux imports du même
// fichier doivent donner la même couleur.
function _dominantFaceHex(mFaces){
  if(!mFaces || !mFaces.length) return null;
  const area = new Map();
  for(const f of mFaces){
    if(!f || !(f[4] > 0)) continue;
    // [03/11] Face sans couleur (r < 0) : cle -1. Si elles dominent, le corps
    // garde SA teinte (celle de repli) — aucune face n'a a la lui imposer.
    const k = f[0] < 0 ? -1 : (Math.round(f[0]*255)<<16)|(Math.round(f[1]*255)<<8)|Math.round(f[2]*255);
    area.set(k, (area.get(k)||0) + f[4]);
  }
  let bk = null, bv = -1;
  for(const [k,v] of area) if(v > bv || (v === bv && k < bk)){ bv = v; bk = k; }
  return bk === -1 ? null : bk;
}

function _lin2srgb(c){
  if(!(c > 0)) return 0;
  if(c > 1) return 1;
  return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1/2.4) - 0.055;
}
// [31/08] _adoptBrepFaces — les couleurs PAR FACE du chemin WASM, jamais lues
// jusqu'ici.
//
// occt-import-js expose les faces sous le nom `brep_faces`, documenté dans son
// README : [{ first, last, color }] où first/last sont des indices de TRIANGLES
// (bornes incluses) et color vaut null quand la face ne porte pas de style
// propre. Le pipeline NASSCAD, lui, lit `m.faces` — le nom et le format MEDUSA,
// [r,g,b,start,count] en indices de BUFFER. Les deux ne se sont jamais
// rencontrés : `m.faces` valait toujours undefined sur ce chemin, `mFaces`
// aussi (step-import.js ligne ~2844), et la couleur du SOLIDE gouvernait donc
// la totalité du corps.
//
// Mesuré sur Scania-Engine-V8-XT-Turbo.step (Autodesk Inventor 2018 via
// ST-Developer, 374 Mo) : 14 921 des 15 176 STYLED_ITEM du fichier visent un
// ADVANCED_FACE et non un solide. 98 % de l'information couleur du fichier
// partait à la poubelle sur ce chemin.
//
// RÈGLE APPLIQUÉE — celle d'OCCT, pas une convention maison. Dans
// XCAFPrs::CollectStyleSettings, le style d'une sous-forme est écrit dans la
// map des styles et ÉCRASE celui de son parent ; la couleur du solide ne
// s'applique qu'aux faces qui n'ont pas la leur. Deux conséquences ici :
//   - toutes les faces de même couleur  -> cette couleur remplace m.color,
//     et on n'émet aucun tableau (un seul matériau suffit) ;
//   - couleurs mélangées                -> tableau `faces`, les faces sans
//     style propre héritant de la couleur du solide.
// Sans la première règle, les 53 corps du fichier Scania dont le solide est
// jaune #DDDD0D alors qu'AUCUNE de leurs faces ne l'est s'affichaient en jaune
// vif — c'est le symptôme qui a mené à ce correctif.
function _adoptBrepFaces(m){
  const bf = m.brep_faces;
  // `m.faces` déjà présent = chemin MEDUSA ou cache NSTP : conversion déjà faite.
  if(m.faces && m.faces.length) return;
  if(!bf || !bf.length){ _facDiag('brep_faces-absent', m.name, 'occt-import-js returned no face'); return; }
  const body = (m.color && m.color.r !== undefined) ? [m.color.r, m.color.g, m.color.b] : null;
  const out = [];
  let key = null, uniform = true, nStyled = 0;
  for(const f of bf){
    if(!f || f.first === undefined || f.last === undefined) continue;
    const nTri = f.last - f.first + 1;
    if(!(nTri > 0)) continue;
    let rgb;
    if(Array.isArray(f.color) && f.color.length >= 3){
      rgb = [_lin2srgb(f.color[0]), _lin2srgb(f.color[1]), _lin2srgb(f.color[2])];
      nStyled++;
      const k = (Math.round(rgb[0]*255)<<16)|(Math.round(rgb[1]*255)<<8)|Math.round(rgb[2]*255);
      if(key === null) key = k; else if(key !== k) uniform = false;
    } else {
      // Face sans style : elle hérite du solide — même convention que MEDUSA
      // (nasscad_medusa.cpp, extractInto) et que le DiffuseColor de FreeCAD.
      uniform = false;
      rgb = body || [0.54, 0.54, 0.54];
    }
    // brep_faces indexe des TRIANGLES, _applyFaceColors indexe le BUFFER.
    out.push([rgb[0], rgb[1], rgb[2], f.first * 3, nTri * 3]);
  }
  if(!nStyled){                              // aucune couleur de face : le solide gouverne
    _facDiag('no-styled-face', m.name, `${bf.length} face(s) returned, 0 with colour`);
    return;
  }
  if(uniform){
    // Corps uniforme au niveau des faces : la face gagne contre le solide.
    m.color = { r: out[0][0], g: out[0][1], b: out[0][2] };
    return;                                  // un seul matériau, pas de groupes
  }
  if(out.length > 1){
    m.faces = out;
    // [11/09] Corps mélangé : jusqu'ici m.color restait la couleur de niveau
    // SOLIDE. Le rendu, lui, est déjà juste — les plages sont figées dans `out`
    // avant ce point, donc ce qui suit ne change PAS un pixel à l'import. Mais
    // m.color devient o.color, et c'est lui que voient la pastille de l'Object
    // List, _softenColor sur un résultat CSG, l'export STEP et le repli de
    // _buildSceneFromData. Un corps affiché gris acier avec une pastille jaune
    // #DDDD0D, c'est la même contradiction que celle du fichier, recopiée dans
    // l'application au lieu d'être tranchée.
    const dom = _dominantFaceHex(out);
    const cur = body ? ((Math.round(body[0]*255)<<16)|(Math.round(body[1]*255)<<8)|Math.round(body[2]*255)) : null;
    if(dom !== null && dom !== cur)
      m.color = { r:((dom>>16)&255)/255, g:((dom>>8)&255)/255, b:(dom&255)/255 };
  }
}

function _srgbNormalizeMeshColors(result){
  if(!result || !result.meshes) return result;
  for(const m of result.meshes){
    const c = m.color;
    if(c){
      const a = Array.isArray(c) ? c : (c.r !== undefined ? [c.r, c.g, c.b] : null);
      if(!a || a.length < 3) m.color = null;
      else m.color = { r: _lin2srgb(a[0]), g: _lin2srgb(a[1]), b: _lin2srgb(a[2]) };
    }
    // [31/08] Doit venir APRÈS la normalisation de m.color : _adoptBrepFaces
    // s'en sert comme couleur de repli pour les faces sans style, et peut la
    // remplacer quand toutes les faces s'accordent sur une autre couleur.
    try { _adoptBrepFaces(m); }
    catch(e){ nasLog('WARN', `brep_faces ignored on ${m.name||'?'} (${e.message})`); }
  }
  return result;
}

// ═══════════════════════════════════════════════════════════════════════════
// [23/10 — Nass] ARBRE D'ASSEMBLAGE — « importer l'arbre de construction d'un
// fichier STEP ». Les sous-ensembles du fichier deviennent des dossiers dans
// Objects ; chaque corps garde sa place dans l'arbre (o.stepPath, cf. le bloc
// « ARBRE D'ASSEMBLAGE STEP DANS OBJECTS » du HTM).
//
// Un seul format en aval, quel que soit le lecteur :
//   result.assembly = {v:1, nodes:[{p, n, a?, i?}, …]}  (parent avant enfant,
//   p = -1 à la racine, a = 1 pour un assemblage), m.node = rang du nœud qui a
//   produit le maillage.
//   - MEDUSA (« asmtree » dans /ping) : l'arbre complet, instance par instance ;
//   - occt-import-js (WASM) : son `root` converti ici — un seul étage sous la
//     racine, il range les pièces d'un sous-ensemble à plat dans son nœud ;
//   - Turbo : les arbres des tranches fusionnés (chacune porte le squelette) ;
//   - MEDUSA antérieur, IFC : pas de table, import à plat comme avant.
// ═══════════════════════════════════════════════════════════════════════════
let _medusaHasIges = false;      // [14/11] capacité « iges » de /ping : le moteur lit l'IGES sur /step et /stepstream
// IGES : par MEDUSA quand il tourne ET l'annonce (lecteur natif, B-Rep exact gardé
// pour l'export STEP et la mesure) ; sinon par occt-import-js dans le navigateur.
async function _medusaReadsIges(){ return (await _detectBooster()) && _medusaHasIges; }
let _medusaHasAsmTree = false;   // capacité « asmtree » de /ping (cf. _detectBooster, et _medusaProbeRaw dans le HTM)

// Niveau d'arbre qu'une entrée de cache doit porter pour être resservie :
// 2 = arbre complet (MEDUSA « asmtree »), 1 = un étage (lecteur WASM),
// 0 = aucun (MEDUSA antérieur, IFC). Une entrée écrite avant que l'arbre soit
// disponible (moteur antérieur, cache d'avant cette version) est relue une fois,
// puis remplacée : sans cette règle, un fichier déjà importé ressortait du
// cache sans ses dossiers, pour toujours.
async function _stepAsmNeed(params){
  if(params && params.ifc) return 0;
  if(params && params.iges && !(await _medusaReadsIges())) return 1;   // [14/11] IGES lu par occt-import-js (un étage) faute de moteur qui le lise
  if(!(await _detectBooster())) return 1;
  return _medusaHasAsmTree ? 2 : 0;
}

// occt-import-js : {root:{name, meshes:[k], children:[…]}} → table + m.node.
// Son nœud racine est le document (sans nom) : ses enfants sont les racines du
// fichier. Un nœud qui a des enfants est un assemblage ; un nœud à plusieurs
// maillages sans enfant est une pièce multi-corps OU un sous-ensemble aplati —
// les deux s'affichent pareil : un dossier de ses corps.
function _stepAsmFromOcct(res){
  if(!res || !res.root || !Array.isArray(res.meshes) || res.assembly) return res;
  const nodes = [], M = res.meshes;
  const walk = (n, p, depth) => {
    if(!n || depth > 200) return;
    const kids = Array.isArray(n.children) ? n.children : [];
    const me = nodes.length;
    nodes.push(kids.length ? { p, n: String(n.name || 'Assembly'), a: 1 } : { p, n: String(n.name || 'Body') });
    for(const k of (n.meshes || [])) if(k >= 0 && k < M.length && M[k]) M[k].node = me;
    for(const c of kids) walk(c, me, depth + 1);
  };
  for(const c of (res.root.children || [])) walk(c, -1, 0);
  if(nodes.length) res.assembly = { v: 1, nodes };
  return res;
}

// Chemin de chaque maillage dans l'arbre, pour Objects : [[clé, libellé], …],
// du dossier le plus haut au plus proche — null quand le corps est à la racine
// du fichier (ou sans arbre).
//   - dossier = nœud d'assemblage, ou pièce à plusieurs corps (un circuit à
//     14 solides devient un dossier de 14 corps) ; une pièce à un seul corps est
//     le corps lui-même, rangé dans le dossier de son parent ;
//   - une racine unique n'est pas un dossier : l'en-tête du fichier dans Objects
//     la représente déjà (« (Unsaved) » chez Fusion, le nom du fichier ailleurs) ;
//   - libellé = nom du produit ; des dossiers frères du même nom sont numérotés
//     dans l'ordre du fichier, tous : « Pale <1> », « Pale <2> »… — la notation
//     des arbres de SolidWorks et d'Onshape. Pas « Pale (2) » : le nombre de
//     pièces s'affiche déjà entre parenthèses à côté, « Pale (2) (7) » se lisait mal.
// La clé (rang dans la table) est unique dans l'import : c'est elle qui désigne
// un dossier pour le pliage, la sélection et le renommage.
// [28/10] Ce qu'il faut à l'export pour réécrire l'arbre tel qu'il a été lu
// (cf. _stepExportTree, step-export.js) voyage avec le chemin. Une case vaut
// [clé, libellé, nom, drapeaux, instance] :
//   - nom = celui du produit, sans la numérotation d'affichage ; drapeaux :
//     bit0 = sous-ensemble (sinon pièce à plusieurs corps) ; instance = nom
//     d'occurrence du fichier quand il diffère du nom (« Pale:1 », « NAUO12 »),
//     vide sinon. Les lecteurs du chemin n'en lisent que les deux premières cases ;
//   - paths.rootOf[k] : la racine unique cachée, [clé, nom, drapeaux,
//     instance], pour le maillage k s'il est dans l'arbre (null sinon) — sans
//     elle le fichier réécrit gagnerait un produit « NASSCAD Model » ;
//   - paths.inst[k] : nom d'occurrence de la pièce à un corps qu'est le
//     maillage k, quand le fichier lui en donne un.
function _stepAsmPaths(result){
  const A = result && result.assembly, M = result && result.meshes;
  if(!A || !Array.isArray(A.nodes) || !A.nodes.length || !Array.isArray(M)) return null;
  const N = A.nodes, L = N.length;
  for(let i = 0; i < L; i++){
    const p = N[i] && N[i].p;
    if(!(p === -1 || (Number.isInteger(p) && p >= 0 && p < i))) return null;   // table incohérente : import à plat
  }
  const nb = new Array(L).fill(0);
  let any = false;
  for(const m of M) if(m && Number.isInteger(m.node) && m.node >= 0 && m.node < L){ nb[m.node]++; any = true; }
  if(!any) return null;
  const roots = [];
  for(let i = 0; i < L; i++) if(N[i].p === -1) roots.push(i);
  const skip = roots.length === 1 ? roots[0] : -2;
  const folder = i => i !== skip && (N[i].a ? true : nb[i] >= 2);
  const label = new Array(L), name = new Array(L), sib = new Map(), rank = new Map();
  for(let i = 0; i < L; i++){
    if(!folder(i)) continue;
    name[i] = String(N[i].n || (N[i].a ? 'Assembly' : 'Body')).slice(0, 200);
    const k = N[i].p + '\u0001' + name[i];
    sib.set(k, (sib.get(k) || 0) + 1);
  }
  for(let i = 0; i < L; i++){
    if(!folder(i)) continue;
    const k = N[i].p + '\u0001' + name[i], c = (rank.get(k) || 0) + 1;
    rank.set(k, c);
    label[i] = sib.get(k) > 1 ? `${name[i]} <${c}>` : name[i];
  }
  const inst = i => (N[i].i !== undefined && N[i].i !== null && String(N[i].i) !== '' && String(N[i].i) !== String(N[i].n || ''))
    ? String(N[i].i).slice(0, 200) : '';
  const paths = M.map(m => {
    if(!m || !Number.isInteger(m.node) || m.node < 0 || m.node >= L) return null;
    const chain = [];
    for(let i = folder(m.node) ? m.node : N[m.node].p; i >= 0 && i !== skip; i = N[i].p)
      if(folder(i)) chain.push([String(i), label[i], name[i], N[i].a ? 1 : 0, inst(i)]);
    return chain.length ? chain.reverse() : null;
  });
  const root = skip >= 0
    ? [String(skip), String(N[skip].n || (N[skip].a ? 'Assembly' : 'Body')).slice(0, 200), N[skip].a ? 1 : 0, inst(skip)] : null;
  const inTree = m => !!m && Number.isInteger(m.node) && m.node >= 0 && m.node < L;
  paths.rootOf = M.map(m => (root && inTree(m)) ? root : null);
  paths.inst = M.map(m => (inTree(m) && m.node !== skip && !folder(m.node)) ? inst(m.node) : '');
  return paths;
}

// [28/10] Attributs d'arbre d'un corps importé, relus par l'export (cf.
// _stepExportName et _stepExportTree, step-export.js) : nom d'origine — le nom
// affiché porte un suffixe « _N » propre à la scène —, racine unique cachée du
// fichier, nom d'occurrence de sa pièce. Mêmes champs depuis le cache de
// géométrie (_geoCacheRestore) : un import « depuis le cache » s'exporte pareil.
function _stepTreeAttrs(obj, baseName, root, inst){
  obj.stepName = String(baseName == null ? '' : baseName);
  if(Array.isArray(root)) obj.stepRoot = root;
  if(inst) obj.stepInst = String(inst);
}

// ═══════════════════════════════════════════════════════════════════════════
// [17/11 — Nass] IGES COUSU DANS LE NAVIGATEUR (sans MEDUSA). occt-import-js lit
// l'IGES entité par entité et rend chaque carreau tel quel : sans moteur, un
// fichier de faces séparées (Rhino, CATIA…) n'était jamais cousu — T-Node :
// 3 573 corps d'une face au lieu d'une peau. Ici l'OpenCascade complet (celui de
// Quick Fillet, opencascade.wasm.wasm) lit, coud et maille comme MEDUSA, dans un
// Worker dédié, plus lentement (un seul fil) : cf. le port en tête du Worker.
// Pas de binaire OCCT joignable sans demander un fichier à l'utilisateur, ou
// échec : null, et la lecture d'occt-import-js reprend comme avant.
// ═══════════════════════════════════════════════════════════════════════════
let _igesKnitCode = null;      // chargeur OCCT décodé + correctif ABI (cf. quick-fillet.js)
let _igesKnitModule = null;    // WebAssembly.Module compilé une fois par session
let _igesKnitDisabled = false; // binaire introuvable : on ne le recherche plus
function _igesKnitLoaderCode(){
  if(_igesKnitCode) return _igesKnitCode;
  if(typeof _OCCT_LOADER_B64 === 'undefined') return null;
  let code = atob(_OCCT_LOADER_B64);
  if(code.indexOf('function ___cxa_is_pointer_type') < 0 && typeof _OCCT_ABI_ANCHOR !== 'undefined'
     && typeof _OCCT_ABI_STUBS !== 'undefined' && code.indexOf(_OCCT_ABI_ANCHOR) >= 0)
    code = code.replace(_OCCT_ABI_ANCHOR, _OCCT_ABI_STUBS + _OCCT_ABI_ANCHOR);
  return (_igesKnitCode = code);
}
// Binaire OCCT sans jamais ouvrir de sélecteur de fichier : celui déjà chargé
// par Quick Fillet, sinon le fichier voisin, sinon le compagnon .data.js.
async function _igesKnitWasmBytes(){
  const _sane = b => (b && b.byteLength > 1e6) ? b : null;
  if(typeof _occtWasmCache !== 'undefined' && _sane(_occtWasmCache)) return _occtWasmCache;
  let b = null;
  try{ const r = await fetch('opencascade.wasm.wasm'); if(r.ok) b = _sane(await r.arrayBuffer()); }catch(_){ /* file:// : bloqué, on passe au compagnon */ }
  if(!b){
    try{
      b = _sane(await new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = 'opencascade.wasm.data.js';
        s.onload = async () => {
          try{
            const b64 = window._OCCT_WASM_B64; window._OCCT_WASM_B64 = null; s.remove();
            if(!b64){ rej(new Error('empty companion')); return; }
            try{ res(await (await fetch('data:application/octet-stream;base64,' + b64)).arrayBuffer()); }
            catch(_){ const bin = atob(b64), u = new Uint8Array(bin.length); for(let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); res(u.buffer); }
          }catch(e){ rej(e); }
        };
        s.onerror = () => { s.remove(); rej(new Error('no companion file')); };
        document.head.appendChild(s);
      }));
    }catch(_){ b = null; }
  }
  if(b){ try{ if(typeof _occtWasmCache !== 'undefined' && !_occtWasmCache) _occtWasmCache = b; }catch(_){} }   // Quick Fillet en profite
  return b;
}
async function _igesKnitWasm(buffer, params, label){
  if(_igesKnitDisabled || typeof Worker === 'undefined' || typeof WebAssembly === 'undefined') return null;
  const code = _igesKnitLoaderCode();
  if(!code) return null;
  const t0 = performance.now();
  const title = 'Import IGES (OCCT)', name = label || 'IGES';
  if(typeof showSpinner === 'function') showSpinner(title, `${name} — loading the OCCT kernel…`);
  const bytes = await _igesKnitWasmBytes();
  if(!bytes){
    _igesKnitDisabled = true;
    nasLog('INFO', 'IGES: full OCCT kernel (opencascade.wasm.wasm) not reachable — faces read without sewing (occt-import-js)');
    return null;
  }
  if(!_igesKnitModule){
    try{ _igesKnitModule = await WebAssembly.compile(bytes); }
    catch(e){ nasLog('WARN', `IGES: OCCT kernel failed to compile (${e.message}) — faces read without sewing`); _igesKnitDisabled = true; return null; }
  }
  let blobUrl = null, worker = null;
  try{
    blobUrl = URL.createObjectURL(new Blob(['(' + _igesKnitWorkerBody.toString() + ')();'], { type: 'application/javascript' }));
    worker = new Worker(blobUrl);
  }catch(e){
    if(blobUrl) URL.revokeObjectURL(blobUrl);
    nasLog('WARN', `IGES: sewing Worker unavailable (${e.message}) — faces read without sewing`);
    return null;
  }
  const copy = buffer.slice(0);   // l'appelant garde le sien (repli occt-import-js)
  const msg = { code, bytes: copy,
    deflection: (params && params.linearDeflection) ?? _STEP_WASM_DEFLECTION,
    angular: (params && params.angularDeflection) ?? _STEP_WASM_ANGULAR };
  try{
    return await new Promise((resolve, reject) => {
      const wd = setTimeout(() => reject(new Error('timed out')), _STEP_WORKER_WATCHDOG_BASE);
      worker.onmessage = (e) => {
        const d = e.data;
        if(d.type === 'progress'){
          if(typeof showSpinner === 'function') showSpinner(title, `${name} — ${d.msg}`, typeof d.frac === 'number' ? d.frac : undefined);
          return;
        }
        clearTimeout(wd);
        if(d.type === 'error'){ reject(new Error(d.msg || 'unknown error')); return; }
        if(d.type !== 'done'){ reject(new Error('unexpected message')); return; }
        const st = d.stats || {}, M = d.meshes || [];
        nasLog('OK', `IGES sewn in the browser (full OCCT, no MEDUSA): ${st.roots || 0} entit${st.roots === 1 ? 'y' : 'ies'} -> `
          + `${M.length} bod${M.length === 1 ? 'y' : 'ies'} (${(st.solids || 0) + (st.sewnSolids || 0)} closed solid(s), `
          + `${st.broken || 0} with small holes, ${st.sheets || 0} sheet(s)), ${st.pooled || 0} separate face(s) knitted`
          + (st.dropped ? `, ${st.dropped} surplus face(s) dropped` : '') + (st.selfSeams ? `, ${st.selfSeams} seam(s) closed` : '')
          + (st.collapsed ? `, ${st.collapsed} sliver edge(s) collapsed` : '')
          + ((st.patched || []).reduce((a, b) => a + b, 0) ? `, ${(st.patched || []).reduce((a, b) => a + b, 0)} missing face(s) rebuilt` : '')
          + (st.planarCapped ? `, ${st.planarCapped} part(s) of this assembly of solids closed with their missing face(s)` : '')
          + (st.unglued ? `, ${st.unglued} glued solid group(s) merged into their union` : '')
          + ` — ${((performance.now() - t0) / 1000).toFixed(1)} s`);
        for(const m of M) delete m.kind;
        resolve({ success: true, meshes: M, knitStep: d.step || null,
          root: { name: '', meshes: [], children: M.map((m, k) => ({ name: m.name || '', meshes: [k], children: [] })) } });
      };
      worker.onerror = (e) => { clearTimeout(wd); reject(new Error((e && e.message) || 'Worker crashed')); };
      try{ worker.postMessage(Object.assign({ module: _igesKnitModule }, msg), [copy]); }
      catch(_){ worker.postMessage(Object.assign({ wasm: bytes.slice(0) }, msg)); }   // Module non transmissible : binaire copié
    });
  }catch(e){
    nasLog('WARN', `IGES: in-browser sewing failed (${e.message}) — faces read without sewing (occt-import-js)`);
    return null;
  }finally{
    try{ worker.terminate(); }catch(_){}
    URL.revokeObjectURL(blobUrl);
  }
}
// Corps du Worker : jamais appelé ici, seulement sérialisé (toString) dans un Blob.
function _igesKnitWorkerBody(){
  // ══════════════════════════════════════════════════════════════════════════
  // [17/11 — Nass] COUTURE IGES DANS LE NAVIGATEUR (sans MEDUSA) — Worker,
  // OpenCascade.js complet (celui de quick-fillet). Port du tricot de MEDUSA
  // (knitIgesDocument / sewLooseFaces / freeEdgesMayMerge / shellIsBrokenSolid) :
  //   · une racine IGES qui donne un SOLIDE reste telle quelle ;
  //   · une racine de plusieurs faces libres est cousue pour elle-même, à
  //     l'échelle de MEDUSA (diag·1e-6, 1e-5, 1e-4, puis résolution du fichier) ;
  //   · les racines d'UNE face (entités séparées : Rhino, CATIA, …) sont mises en
  //     commun et cousues ensemble à la résolution du fichier (×1, ×2,1) ;
  //   · un échelon n'est tenté que si un bord libre en a un autre à sa portée
  //     (freeEdgesMayMerge, même test que MEDUSA) — sinon il refait tout pour rien ;
  //   · ce que la couture laisse ouvert passe par la passe 2 de MEDUSA : petites
  //     arêtes libres fondues, échelon étendu, faces manquantes refaites (plan,
  //     Coons, surface réglée), fentes plus étroites que la tolérance laissées ;
  //   · coque fermée → solide orienté ; coque ouverte → tôle, ou solide percé si
  //     ses trous font ≤ 5 % de la peau (sur la B-Rep, comme MEDUSA) ; dans un
  //     assemblage de solides, une pièce à qui il manque ≤ 15 % de peau est refermée.
  // Maillage BRepMesh par corps, déflexion FreeCAD (ratio de la bbox), triangles
  // rangés par face B-Rep (brep_faces) — le format d'occt-import-js.
  // [25/11] Solides collés (igesUnglue de MEDUSA) : portés sans BOPAlgo_MakerVolume ni
  // BOPAlgo_CellsBuilder (absents de cette build), cf. unglue plus bas.
  // ══════════════════════════════════════════════════════════════════════════
  self.onmessage = async (ev) => {
    const d = ev.data;
    const post = (m, tr) => self.postMessage(m, tr || []);
    const t0 = performance.now();
    const ms = () => Math.round(performance.now() - t0);
    let oc;
    try {
      const opts = { print: () => {}, printErr: () => {} };
      if (d.module) opts.instantiateWasm = (imports, ok) => { WebAssembly.instantiate(d.module, imports).then((inst) => ok(inst, d.module), (e) => post({ type: 'error', msg: 'OCCT kernel failed to start: ' + ((e && e.message) || e) })); return {}; };
      else opts.wasmBinary = d.wasm;
      oc = await (new Function(d.code + '\nreturn opencascade;')())(opts);
      d.code = null; d.wasm = null;
    } catch (e) { post({ type: 'error', msg: 'OCCT kernel failed to start: ' + ((e && e.message) || e) }); return; }
    const TA = oc.TopAbs_ShapeEnum, REV = oc.TopAbs_Orientation.TopAbs_REVERSED;
    const prog = () => new oc.Handle_Message_ProgressIndicator_1();
    const stats = { unglued: 0, collapsed: 0, extClosed: 0, patched: [0, 0, 0, 0], selfSeams: 0, dropped: 0, roots: 0, solids: 0, sewnSolids: 0, broken: 0, sheets: 0, faces: 0, pooled: 0, rungs: [], skipped: 0 };
    try {
      // ── Section D : couleur et étiquette de chaque entité, et la liste des
      // racines telle qu'OCCT la voit (entités indépendantes transférables, dans
      // l'ordre du fichier) — gardée seulement si son compte est le sien.
      const ig = parseIges(d.bytes);
      const fileTol = ig.resolution;
      oc.FS.writeFile('/in.igs', new Uint8Array(d.bytes));
      d.bytes = null;
      const reader = new oc.IGESControl_Reader_1();
      reader.ReadFile('/in.igs');
      try { oc.FS.unlink('/in.igs'); } catch (_) {}
      const nRoots = reader.NbRootsForTransfer();
      stats.roots = nRoots;
      const rootDE = ig.roots.length === nRoots ? ig.roots : null;
      stats.rootsMatch = !!rootDE;
      post({ type: 'progress', msg: `file read: ${nRoots} root entit${nRoots > 1 ? 'ies' : 'y'}`, ms: ms(), frac: 0.08 });
      const roots = [];
      for (let i = 1; i <= nRoots; i++) {
        const before = reader.NbShapes();
        let ok = false;
        try { ok = reader.TransferOneRoot(i); } catch (_) { ok = false; }
        if (ok && reader.NbShapes() > before) roots.push({ i, shape: reader.Shape(reader.NbShapes()), de: rootDE ? rootDE[i - 1] : null });
        if (i % 250 === 0) post({ type: 'progress', msg: `transfer ${i}/${nRoots}`, ms: ms(), frac: 0.08 + 0.32 * i / nRoots });
      }
      const count = (s, t, avoid) => { let n = 0; const ex = new oc.TopExp_Explorer_2(s, t, avoid || TA.TopAbs_SHAPE); while (ex.More()) { n++; ex.Next(); } ex.delete(); return n; };
      const facesOf = (s, avoid) => { const out = []; const ex = new oc.TopExp_Explorer_2(s, TA.TopAbs_FACE, avoid || TA.TopAbs_SHAPE); while (ex.More()) { out.push(oc.TopoDS.Face_1(ex.Current())); ex.Next(); } ex.delete(); return out; };
      const bboxOf = (shapes) => { const b = new oc.Bnd_Box_1(); for (const s of shapes) oc.BRepBndLib.Add(s, b, false); if (b.IsVoid()) { b.delete(); return null; } const c = b.CornerMin(), C = b.CornerMax(); const r = [c.X(), c.Y(), c.Z(), C.X(), C.Y(), C.Z()]; c.delete(); C.delete(); b.delete(); return r; };
      const diagOf = (bb) => bb ? Math.hypot(bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2]) : 0;
      // Face → entité d'origine (couleur, étiquette), par code de hachage puis IsSame.
      const owner = new Map();
      const HB = 2147483647;
      const ownerAdd = (face, meta) => { if (!meta) return; const h = face.HashCode(HB); const l = owner.get(h); const e = { face, meta }; if (l) l.push(e); else owner.set(h, [e]); };
      const ownerOf = (face) => { const l = owner.get(face.HashCode(HB)); if (!l) return null; for (const e of l) if (e.face.IsSame(face)) return e.meta; return null; };

      // Arêtes → faces qui les portent (MapShapesAndAncestors, à la main).
      const edgeUse = (shape) => {
        const map = new Map(), faces = facesOf(shape);
        faces.forEach((f, fi) => {
          const ex = new oc.TopExp_Explorer_2(f, TA.TopAbs_EDGE, TA.TopAbs_SHAPE);
          while (ex.More()) {
            const e = oc.TopoDS.Edge_1(ex.Current()), h = e.HashCode(HB);
            let l = map.get(h); if (!l) map.set(h, l = []);
            let rec = null; for (const r of l) if (r.e.IsSame(e)) { rec = r; break; }
            if (!rec) l.push(rec = { e, faces: new Set() });
            rec.faces.add(fi);
            ex.Next();
          }
          ex.delete();
        });
        const recOf = (e) => { const l = map.get(e.HashCode(HB)); if (l) for (const r of l) if (r.e.IsSame(e)) return r; return null; };
        return { faces, recOf };
      };
      // danglingFaces (MEDUSA) : faces dont la moitié au moins des bords sont libres.
      const danglingFaces = (sewed) => {
        const { faces, recOf } = edgeUse(sewed), out = [];
        for (const f of faces) {
          let total = 0, free = 0;
          const seen = [];
          const ex = new oc.TopExp_Explorer_2(f, TA.TopAbs_EDGE, TA.TopAbs_SHAPE);
          while (ex.More()) {
            const e = oc.TopoDS.Edge_1(ex.Current()); ex.Next();
            if (seen.some(x => x.IsSame(e))) continue; seen.push(e);
            if (oc.BRep_Tool.Degenerated(e)) continue;
            total++;
            if (oc.BRep_Tool.IsClosed_2(e, f)) continue;
            const r = recOf(e); if (r && r.faces.size === 1) free++;
          }
          ex.delete();
          if (total >= 3 && free * 2 >= total) out.push(f);
        }
        return out;
      };
      // faceSelfSeamFreeEdges (MEDUSA) : une face seule dont deux bords libres se
      // superposent — la couture d'une surface fermée, écrite deux fois.
      const selfSeamFree = (f, tol) => {
        const uses = [];
        const ex = new oc.TopExp_Explorer_2(f, TA.TopAbs_EDGE, TA.TopAbs_SHAPE);
        while (ex.More()) { const e = oc.TopoDS.Edge_1(ex.Current()); ex.Next(); const u = uses.find(x => x.e.IsSame(e)); if (u) u.n++; else uses.push({ e, n: 1 }); }
        ex.delete();
        const fe = [];
        for (const { e, n } of uses) {
          if (n !== 1 || oc.BRep_Tool.Degenerated(e) || oc.BRep_Tool.IsClosed_2(e, f)) continue;
          try {
            const c = new oc.BRepAdaptor_Curve_2(e), u0 = c.FirstParameter(), u1 = c.LastParameter();
            if (isFinite(u0) && isFinite(u1) && Math.abs(u0) < 1e99 && Math.abs(u1) < 1e99) {
              const P = (u) => { const p = c.Value(u), r = [p.X(), p.Y(), p.Z()]; p.delete(); return r; };
              fe.push({ a: P(u0), m: P(0.5 * (u0 + u1)), b: P(u1), tol: oc.BRep_Tool.Tolerance_2(e) });
            }
            c.delete();
          } catch (_) {}
        }
        if (fe.length < 2 || fe.length > 256) return 0;
        const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
        for (let i = 0; i < fe.length; i++) for (let j = i + 1; j < fe.length; j++) {
          const t = tol + fe[i].tol + fe[j].tol;
          if (dist(fe[i].m, fe[j].m) > t) continue;
          if ((dist(fe[i].a, fe[j].a) <= t && dist(fe[i].b, fe[j].b) <= t) || (dist(fe[i].a, fe[j].b) <= t && dist(fe[i].b, fe[j].a) <= t)) return fe.length;
        }
        return 0;
      };
      // ── freeEdgesMayMerge (MEDUSA) ─────────────────────────────────────────
      const mayMerge = (sw, radius) => {
        try {
          const n = sw.NbFreeEdges(), E = [], B = [];
          for (let i = 1; i <= n; i++) {
            const e = sw.FreeEdge(i);
            if (e.IsNull() || oc.BRep_Tool.Degenerated(e)) continue;
            const bb = bboxOf([e]); if (!bb) return true;
            E.push(e); B.push([bb[0] - radius, bb[1] - radius, bb[2] - radius, bb[3] + radius, bb[4] + radius, bb[5] + radius]);
          }
          const IsV = oc.BRepExtrema_SupportType.BRepExtrema_IsVertex;
          for (let i = 0; i < E.length; i++) {
            const c = new oc.BRepAdaptor_Curve_2(E[i]);
            const f = c.FirstParameter(), l = c.LastParameter();
            if (!isFinite(f) || !isFinite(l)) { c.delete(); return true; }
            for (const t of [0.1, 0.3, 0.5, 0.7, 0.9]) {
              const p = c.Value(f + t * (l - f)), x = p.X(), y = p.Y(), z = p.Z();
              let v = null;
              for (let j = 0; j < E.length; j++) {
                const b = B[j];
                if (j === i || x < b[0] || y < b[1] || z < b[2] || x > b[3] || y > b[4] || z > b[5]) continue;
                if (!v) { const mv = new oc.BRepBuilderAPI_MakeVertex(p); v = mv.Vertex(); }
                const dd = new oc.BRepExtrema_DistShapeShape_1(); dd.LoadS1(v); dd.LoadS2(E[j]); dd.Perform();
                if (!dd.IsDone() || dd.NbSolution() < 1) { dd.delete(); c.delete(); return true; }
                if (dd.Value() <= radius)
                  for (let k = 1; k <= dd.NbSolution(); k++) if (dd.SupportTypeShape2(k) !== IsV) { dd.delete(); c.delete(); return true; }
                dd.delete();
              }
              p.delete();
            }
            c.delete();
          }
          return false;
        } catch (_) { return true; }
      };
      // ── échelle de couture (sewLooseFaces) ─────────────────────────────────
      const imageOf = (sw, f) => { try { if (sw.IsModified(f)) return sw.Modified(f); if (sw.IsModifiedSubShape(f)) return sw.ModifiedSubShape(f); } catch (_) {} return null; };
      const sewLadder = (faces, knit) => {
        const diag = diagOf(bboxOf(faces));
        if (!(diag > 0) || !isFinite(diag)) return null;
        const ft = fileTol, usable = ft > 0 && isFinite(ft) && ft > diag * 1e-7;
        const selfSeam = faces.length === 1;
        let selfFree = 0;
        if (selfSeam) { selfFree = selfSeamFree(faces[0], Math.max(diag * 1e-4, usable ? 2.1 * ft : 0)); if (!selfFree) return null; }
        const L = (knit && usable) ? [] : [diag * 1e-6, diag * 1e-5, diag * 1e-4];
        if (usable) for (const t of [ft, 2.1 * ft]) { const c = Math.min(t, diag * 2e-2); if (!L.length || c > L[L.length - 1] * 1.0001) L.push(c); }
        let best = null, bestFree = -1, bestTol = 0;
        for (const tol of L) {
          if (best && bestFree > 0 && !mayMerge(best, 3 * tol)) { stats.skipped++; continue; }
          const sw = new oc.BRepBuilderAPI_Sewing(tol, true, true, true, false);
          for (const f of faces) sw.Add(f);
          sw.Perform(prog());
          if (sw.SewedShape().IsNull()) { sw.delete(); continue; }
          const fr = sw.NbFreeEdges();
          stats.rungs.push([faces.length, +tol.toPrecision(3), fr]);
          if (faces.length > 50) post({ type: 'progress', msg: `sewing ${faces.length} faces at ${+tol.toPrecision(3)} mm: ${fr} free edge(s)`, ms: ms() });
          if (bestFree < 0 || fr < bestFree) { if (best) best.delete(); best = sw; bestFree = fr; bestTol = tol; } else sw.delete();
          if (bestFree === 0) break;
        }
        if (!best) return null;
        if (selfSeam) {
          if (count(best.SewedShape(), TA.TopAbs_FACE) !== 1 || bestFree >= selfFree) { best.delete(); return null; }
          stats.selfSeams++;
        }
        if (bestFree > 0 && !selfSeam) {
          // recouture depuis les faces d'ORIGINE, moins celles devenues pendantes
          const dang = danglingFaces(best.SewedShape());
          if (dang.length && dang.length <= Math.max(2, Math.floor(faces.length / 50))) {
            const keep = [];
            let drop = 0;
            for (const f of faces) {
              const img = imageOf(best, f) || f;
              if (dang.some(g => g.IsSame(img))) { drop++; continue; }
              keep.push(f);
            }
            if (drop && keep.length >= 4) {
              const sw2 = new oc.BRepBuilderAPI_Sewing(bestTol, true, true, true, false);
              for (const f of keep) sw2.Add(f);
              sw2.Perform(prog());
              if (!sw2.SewedShape().IsNull() && sw2.NbFreeEdges() === 0) { best.delete(); best = sw2; bestFree = 0; stats.dropped += drop; }
              else sw2.delete();
            }
          }
        }
        return { sw: best, free: bestFree, tol: bestTol, selfSeam, top: L[L.length - 1], diag };
      };

      // ── Passe 2 de MEDUSA (igesHealSewn / igesHealOpen) ────────────────────
      // Sur ce que la couture laisse ouvert, dans l'ordre : petites arêtes libres
      // fondues, un échelon de plus gardé seulement s'il ferme tout, faces
      // manquantes refaites (plan, Coons, surface réglée entre deux rails). Les
      // coques déjà fermées n'y passent pas. Mêmes règles, mêmes seuils que MEDUSA.
      // Arêtes libres par ShapeAnalysis_FreeBounds (C++ : une passe, sans aller-retour
      // JS par arête — 40 s de moins sur les 3 573 faces du T-Node).
      const freeEdges = (shape) => {
        const out = [];
        const fb = new oc.ShapeAnalysis_FreeBounds_3(shape, false, false, false);
        for (const comp of [fb.GetClosedWires(), fb.GetOpenWires()]) {
          const ex = new oc.TopExp_Explorer_2(comp, TA.TopAbs_EDGE, TA.TopAbs_SHAPE);
          while (ex.More()) { const e = oc.TopoDS.Edge_1(ex.Current()); if (!oc.BRep_Tool.Degenerated(e)) out.push(e); ex.Next(); }
          ex.delete();
        }
        fb.delete();
        return out;
      };
      const ptOf = (c, u) => { const p = c.Value(u), r = [p.X(), p.Y(), p.Z()]; p.delete(); return r; };
      const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      const edgeLen = (e) => { const c = new oc.BRepAdaptor_Curve_2(e), u0 = c.FirstParameter(), u1 = c.LastParameter(); let L = 0, q = ptOf(c, u0); for (let i = 1; i <= 32; i++) { const r = ptOf(c, u0 + (u1 - u0) * i / 32); L += d3(q, r); q = r; } c.delete(); return L; };
      const newSew = (tol, shapes) => { const sw = new oc.BRepBuilderAPI_Sewing(tol, true, true, true, false); for (const x of shapes) sw.Add(x); sw.Perform(prog()); return sw; };
      // 1. petites arêtes libres : leurs sommets fondus en un, l'arête retirée
      const collapseSmall = (shape, tau) => {
        const vs = [], vkey = (v) => { const h = v.HashCode(HB); for (let i = 0; i < vs.length; i++) if (vs[i].h === h && vs[i].v.IsSame(v)) return i; vs.push({ h, v }); return vs.length - 1; };
        const ends = [], small = [];
        for (const e of freeEdges(shape)) {
          let len; try { len = edgeLen(e); } catch (_) { continue; }
          if (!(len <= tau)) continue;
          const a = oc.TopExp.FirstVertex(e, false), b = oc.TopExp.LastVertex(e, false);
          if (a.IsNull() || b.IsNull()) continue;
          ends.push([vkey(a), vkey(b)]); small.push(e);
        }
        if (!ends.length) return null;
        const par = vs.map((_, i) => i), fd = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
        for (const [a, b] of ends) { const x = fd(a), y = fd(b); if (x !== y) par[Math.max(x, y)] = Math.min(x, y); }
        const groups = new Map(); vs.forEach((_, i) => { const r = fd(i); (groups.get(r) || groups.set(r, []).get(r)).push(i); });
        const ctx = new oc.BRepTools_ReShape(), B = new oc.BRep_Builder(), ok = new Set();
        for (const [root, g] of groups) {
          if (g.length < 2) continue;
          const P = g.map(i => { const p = oc.BRep_Tool.Pnt(vs[i].v), r = [p.X(), p.Y(), p.Z()]; p.delete(); return r; });
          const c = [0, 1, 2].map(k => P.reduce((s, p) => s + p[k], 0) / P.length);
          let r = 0, ext = 0;
          g.forEach((i, k) => { r = Math.max(r, d3(c, P[k]) + oc.BRep_Tool.Tolerance_3(vs[i].v)); for (const q of P) ext = Math.max(ext, d3(P[k], q)); });
          if (ext > 2 * tau) continue;   // une chaîne de petites arêtes plus longue que la tolérance : un vrai bord
          const nv = new oc.TopoDS_Vertex(), gp = new oc.gp_Pnt_3(c[0], c[1], c[2]);
          B.MakeVertex_2(nv, gp, r); gp.delete();
          for (const i of g) ctx.Replace(vs[i].v, nv);
          ok.add(root);
        }
        let n = 0;
        ends.forEach(([a], k) => { if (ok.has(fd(a))) { ctx.Remove(small[k]); n++; } });
        if (!n) return null;
        return { shape: ctx.Apply(shape, TA.TopAbs_SHAPE), ctx, n };
      };
      // Boucles libres fermées d'une coque (null si un bord libre est une chaîne ouverte).
      const freeLoops = (shape) => {
        const fb = new oc.ShapeAnalysis_FreeBounds_3(shape, true, false, false);
        const it0 = new oc.TopoDS_Iterator_2(fb.GetOpenWires(), true, true); const open = it0.More(); it0.delete();
        if (open) { fb.delete(); return null; }
        const out = [], it = new oc.TopoDS_Iterator_2(fb.GetClosedWires(), true, true);
        while (it.More()) { const w = it.Value(); if (w.ShapeType() === TA.TopAbs_WIRE) out.push(oc.TopoDS.Wire_1(w)); it.Next(); }
        it.delete(); fb.delete();
        return out;
      };
      // Arêtes d'une boucle dans l'ordre du fil : courbe, sens, extrémités, tangentes, longueur.
      const loopEdges = (w) => {
        const es = [];
        let total = 0; { const ex = new oc.TopExp_Explorer_2(w, TA.TopAbs_EDGE, TA.TopAbs_SHAPE); while (ex.More()) { if (!oc.BRep_Tool.Degenerated(oc.TopoDS.Edge_1(ex.Current()))) total++; ex.Next(); } ex.delete(); }
        const we = new oc.BRepTools_WireExplorer_2(w);
        while (we.More()) {
          const e = we.Current(); we.Next();
          if (oc.BRep_Tool.Degenerated(e)) continue;
          const c = new oc.BRepAdaptor_Curve_2(e), f = c.FirstParameter(), l = c.LastParameter();
          if (!isFinite(f) || !isFinite(l) || Math.abs(f) > 1e99 || Math.abs(l) > 1e99) { we.delete(); return null; }
          const rev = e.Orientation_1() === REV;
          const at = (t) => ptOf(c, rev ? l + (f - l) * t : f + (l - f) * t);   // t ∈ [0,1] dans le sens du fil
          const tan = (t) => { const h = 1e-4, a = at(Math.max(0, t - h)), b = at(Math.min(1, t + h)); return [b[0] - a[0], b[1] - a[1], b[2] - a[2]]; };
          let len = 0, q = at(0); for (let i = 1; i <= 32; i++) { const r = at(i / 32); len += d3(q, r); q = r; }
          es.push({ c, at, p0: at(0), p1: at(1), t0: tan(0), t1: tan(1), len });
        }
        we.delete();
        return es.length && es.length === total ? es : null;
      };
      const loopArea = (es) => {   // éventail depuis le barycentre, 8 points par arête
        const pts = []; for (const e of es) for (let k = 0; k < 8; k++) pts.push(e.at(k / 8));
        if (pts.length < 3) return 0;
        const c = [0, 1, 2].map(k => pts.reduce((s, p) => s + p[k], 0) / pts.length);
        let nx = 0, ny = 0, nz = 0;
        for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; const ax = a[0] - c[0], ay = a[1] - c[1], az = a[2] - c[2], bx = b[0] - c[0], by = b[1] - c[1], bz = b[2] - c[2]; nx += ay * bz - az * by; ny += az * bx - ax * bz; nz += ax * by - ay * bx; }
        return 0.5 * Math.hypot(nx, ny, nz);
      };
      const freeEsDelete = (es) => { if (es) for (const e of es) e.c.delete(); };
      const areaOf = (shape) => { try { const g = new oc.GProp_GProps_1(); oc.BRepGProp.SurfaceProperties_1(shape, g, false, false); const a = g.Mass(); g.delete(); return a; } catch (_) { return -1; } };
      // Aire d'une peau : intégration adaptative à 2 % (kSkinAreaEps de MEDUSA) — Gauss
      // coûte 30 s sur les carreaux de degré 6 du T-Node, pour une aire qui ne sert qu'à un rapport.
      const skinArea = (shape) => { try { const g = new oc.GProp_GProps_1(); oc.BRepGProp.SurfaceProperties_2(shape, g, 0.02, false); const a = g.Mass(); g.delete(); return a; } catch (_) { return areaOf(shape); } };
      const pntArr = (P) => { const a = new oc.TColgp_Array1OfPnt_2(1, P.length); P.forEach((p, i) => { const g = new oc.gp_Pnt_3(p[0], p[1], p[2]); a.SetValue(i + 1, g); g.delete(); }); return a; };
      const asSurf = (h) => new oc.Handle_Geom_Surface_2(h.get());
      const faceOfSurf = (hs) => { const mf = new oc.BRepBuilderAPI_MakeFace_8(asSurf(hs), 1e-7); const f = mf.IsDone() ? mf.Face() : null; mf.delete(); return f; };
      // Un côté de la boucle (arêtes entre deux coins) → B-spline non rationnelle.
      const sideCurve = (es, from, count, ps, pe, tol) => {
        let L = 0; for (let k = 0; k < count; k++) L += es[(from + k) % es.length].len;
        if (!(L > 0)) return null;
        const pts = [];
        for (let k = 0; k < count; k++) { const e = es[(from + k) % es.length]; const m = Math.max(4, Math.round(48 * e.len / L)); for (let i = k ? 1 : 0; i <= m; i++) pts.push(e.at(i / m)); }
        pts[0] = ps; pts[pts.length - 1] = pe;
        const arr = pntArr(pts);
        const ap = new oc.GeomAPI_PointsToBSpline_2(arr, 3, 8, oc.GeomAbs_Shape.GeomAbs_C2, Math.max(1e-6, 0.05 * tol));
        arr.delete();
        if (!ap.IsDone()) { ap.delete(); return null; }
        const bs = ap.Curve(); ap.delete();
        const b = bs.get(), g0 = new oc.gp_Pnt_3(ps[0], ps[1], ps[2]), g1 = new oc.gp_Pnt_3(pe[0], pe[1], pe[2]);
        b.SetPole_1(1, g0); b.SetPole_1(b.NbPoles(), g1); g0.delete(); g1.delete();
        return bs;
      };
      // Surface réglée entre les deux moitiés du contour, coupé à ses deux points les plus éloignés.
      const railsPatch = (es) => {
        const pts = [];
        for (const e of es) { const m = Math.max(8, Math.min(200, Math.round(64 * e.len / Math.max(1e-12, es.reduce((s, x) => s + x.len, 0)) * es.length))); for (let i = 0; i < m; i++) pts.push(e.at(i / m)); }
        const M = pts.length; if (M < 4 || M > 4000) return null;
        let bi = 0, bj = 0, bd = -1; const st = M > 600 ? Math.floor(M / 300) : 1;
        for (let i = 0; i < M; i += st) for (let j = i + 1; j < M; j += st) { const dd = d3(pts[i], pts[j]); if (dd > bd) { bd = dd; bi = i; bj = j; } }
        if (!(bd > 0) || bj - bi < 2 || M - (bj - bi) < 2) return null;
        const A = pts.slice(bi, bj + 1), Bc = []; for (let k = bj; k <= bi + M; k++) Bc.push(pts[k % M]); Bc.reverse();
        const mk = (P) => { const arr = pntArr(P); const ap = new oc.GeomAPI_PointsToBSpline_2(arr, 1, 1, oc.GeomAbs_Shape.GeomAbs_C0, 1e-7); arr.delete(); const c = ap.IsDone() ? ap.Curve() : null; ap.delete(); return c; };
        const ca = mk(A), cb = mk(Bc); if (!ca || !cb) return null;
        const gf = new oc.GeomFill_BSplineCurves_4(ca, cb, oc.GeomFill_FillingStyle.GeomFill_CoonsStyle);
        const f = faceOfSurf(gf.Surface()); gf.delete();
        return f;
      };
      // Une boucle → la face qui la bouche : plan, sinon Coons (2 à 4 côtés), sinon rails.
      // Garde-fou isopérimétrique : une surface tendue sur un contour de longueur L ne
      // dépasse pas L²/4π (×1,5).
      const patchLoop = (w, es, tol) => {
        const L = es.reduce((s, e) => s + e.len, 0); if (!(L > 0)) return null;
        const amax = 1.5 * L * L / (4 * Math.PI);
        try {
          const fs = new oc.BRepLib_FindSurface_2(w, tol, true, false);
          if (fs.Found()) {
            const mf = new oc.BRepBuilderAPI_MakeFace_21(fs.Surface(), w, true);
            if (mf.IsDone()) { const f = mf.Face(), a = areaOf(f); if (a > 0 && a <= amax) { mf.delete(); fs.delete(); return { kind: 1, faces: [f] }; } }
            mf.delete();
          }
          fs.delete();
        } catch (_) {}
        const n = es.length, corners = [];
        const ang = (a, b) => { const la = Math.hypot(...a), lb = Math.hypot(...b); if (la < 1e-12 || lb < 1e-12) return Math.PI; return Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb)))); };
        for (let i = 0; i < n; i++) if (ang(es[(i + n - 1) % n].t1, es[i].t0) > 20 * Math.PI / 180) corners.push(i);
        if (corners.length >= 2 && corners.length <= 4) {
          try {
            const sides = [];
            for (let k = 0; k < corners.length; k++) {
              const from = corners[k], to = corners[(k + 1) % corners.length];
              const count = ((to + n - from) % n) || n;
              const prev = es[(from + n - 1) % n], first = es[from], last = es[(from + count - 1) % n], next = es[(from + count) % n];
              const ps = [0, 1, 2].map(q => 0.5 * (prev.p1[q] + first.p0[q])), pe = [0, 1, 2].map(q => 0.5 * (last.p1[q] + next.p0[q]));
              const c = sideCurve(es, from, count, ps, pe, tol); if (!c) { sides.length = 0; break; } sides.push(c);
            }
            if (sides.length === corners.length) {
              const C = oc.GeomFill_FillingStyle.GeomFill_CoonsStyle;
              let gf;
              if (sides.length === 4) gf = new oc.GeomFill_BSplineCurves_2(sides[0], sides[1], sides[2], sides[3], C);
              else if (sides.length === 3) gf = new oc.GeomFill_BSplineCurves_3(sides[0], sides[1], sides[2], C);
              else { sides[1].get().Reverse(); gf = new oc.GeomFill_BSplineCurves_4(sides[0], sides[1], C); }
              const f = faceOfSurf(gf.Surface()); gf.delete();
              if (f) { const a = areaOf(f); if (a > 0 && a <= amax) return { kind: 2, faces: [f] }; }
            }
          } catch (_) {}
        }
        try { const f = railsPatch(es); if (f) { const a = areaOf(f); if (a > 0 && a <= amax) return { kind: 3, faces: [f] }; } } catch (_) {}
        return null;
      };
      const healOpen = (cur, fr, tolNow, topRung, diag, steps) => {
        // 1. petites arêtes libres
        try {
          const c = collapseSmall(cur, tolNow);
          if (c) {
            let c2 = c.shape, f2 = freeEdges(c2).length, s2 = null;
            if (f2 > 0) { s2 = newSew(tolNow, [c2]); const f3 = s2.SewedShape().IsNull() ? f2 : freeEdges(s2.SewedShape()).length; if (f3 < f2 && s2.NbMultipleEdges() <= 0) { c2 = s2.SewedShape(); f2 = f3; } else { s2.delete(); s2 = null; } }
            if (f2 < fr) { steps.push({ ctx: c.ctx }); if (s2) steps.push({ sw: s2 }); cur = c2; fr = f2; stats.collapsed += c.n; }
          }
        } catch (_) {}
        if (fr <= 0) return { cur, fr };
        // 2. un échelon de plus, gardé seulement s'il ferme tout
        const ext = Math.min(1.5 * topRung, diag * 2e-2);
        if (ext > tolNow * 1.0001) {
          try { const s3 = newSew(ext, [cur]); if (!s3.SewedShape().IsNull() && s3.NbMultipleEdges() <= 0 && freeEdges(s3.SewedShape()).length === 0) { steps.push({ sw: s3 }); stats.extClosed++; return { cur: s3.SewedShape(), fr: 0 }; } s3.delete(); } catch (_) {}
        }
        // 3. faces manquantes, coque par coque — seulement si les trous font ≤ 5 % de la peau
        try {
          const patches = [];
          const ex = new oc.TopExp_Explorer_2(cur, TA.TopAbs_SHELL, TA.TopAbs_SHAPE);
          while (ex.More()) {
            const sh = ex.Current(); ex.Next();
            if (!freeEdges(sh).length) continue;
            const loops = freeLoops(sh); if (!loops || !loops.length) continue;
            const A = skinArea(sh); if (!(A > 0)) continue;
            const L = []; let holes = 0, bad = false;
            for (const w of loops) { const es = loopEdges(w); if (!es) { bad = true; break; } holes += loopArea(es); L.push([w, es]); }
            if (!bad && holes <= 0.05 * A) for (const [w, es] of L) {
              const len = es.reduce((s, e) => s + e.len, 0);
              // une fente plus étroite que la tolérance n'est pas une face perdue (cf. MEDUSA)
              if (len > 0 && 2 * loopArea(es) / len >= tolNow) { const p = patchLoop(w, es, tolNow); if (p) { patches.push(...p.faces); stats.patched[p.kind]++; } }
            }
            for (const [, es] of L) freeEsDelete(es);
          }
          ex.delete();
          if (patches.length) {
            const s4 = newSew(tolNow, [cur, ...patches]);
            if (!s4.SewedShape().IsNull() && s4.NbMultipleEdges() <= 0) { const f4 = freeEdges(s4.SewedShape()).length; if (f4 < fr) { steps.push({ sw: s4 }); return { cur: s4.SewedShape(), fr: f4, patched: true }; } }
            s4.delete();
          }
        } catch (_) {}
        return { cur, fr };
      };
      // Ce que la couture a fermé ne repasse par aucune réparation.
      const healSewn = (res, fr, tolNow, topRung, diag) => {
        const steps = [], B = new oc.BRep_Builder(), keep = new oc.TopoDS_Compound(), work = new oc.TopoDS_Compound();
        B.MakeCompound(keep); B.MakeCompound(work);
        let nK = 0, nW = 0;
        { const ex = new oc.TopExp_Explorer_2(res, TA.TopAbs_SHELL, TA.TopAbs_SHAPE); while (ex.More()) { const sh = ex.Current(); if (freeEdges(sh).length === 0) { B.Add(keep, sh); nK++; } else { B.Add(work, sh); nW++; } ex.Next(); } ex.delete(); }
        { const ex = new oc.TopExp_Explorer_2(res, TA.TopAbs_FACE, TA.TopAbs_SHELL); while (ex.More()) { B.Add(work, ex.Current()); nW++; ex.Next(); } ex.delete(); }
        if (!nW) return null;
        const h = healOpen(nK ? work : res, fr, tolNow, topRung, diag, steps);
        if (!steps.length) return null;
        if (nK) { B.Add(keep, h.cur); return { shape: keep, steps, patched: !!h.patched }; }
        return { shape: h.cur, steps, patched: !!h.patched };
      };
      const imageThrough = (steps, x) => {
        for (const st of steps) {
          if (!x) return null;
          if (st.sw) { const im = imageOf(st.sw, x); if (im) x = im; }
          else x = st.ctx.Apply(x, TA.TopAbs_SHAPE);
          if (x && x.IsNull()) return null;
        }
        return x;
      };
      // Sortie d'une couture : réparée si elle a laissé des bords libres, puis rangée en corps.
      const finishSewn = (s, faces, out, meta, knit) => {
        let res = s.sw.SewedShape(), steps = null, healed = false;
        if (s.free > 0 && !s.selfSeam) { const h = healSewn(res, s.free, s.tol, s.top, s.diag); if (h) { res = h.shape; steps = h.steps; healed = h.patched; } }
        for (const f of faces) {
          let img = imageOf(s.sw, f) || f;
          if (steps) img = imageThrough(steps, img);
          if (!img) continue;
          const o = ownerOf(f); for (const g of facesOf(img)) ownerAdd(g, o);
        }
        bodiesFrom(res, out, meta, knit || healed);
        if (steps) for (const st of steps) if (st.sw) st.sw.delete();
      };
      // ── [25/11] SOLIDES COLLÉS (igesUnglue de MEDUSA), sans BOPAlgo_MakerVolume ni
      // BOPAlgo_CellsBuilder, absents de cette build : la même union, autrement.
      //   1. Partage général (BRepAlgoAPI_BuilderAlgo, collage « Shift » : les faces
      //      se touchent ou se recouvrent, elles ne se traversent pas) : faces
      //      confondues fusionnées, arêtes doublées réunies, faces coupées là où elles
      //      se recouvrent en partie.
      //   2. Une face dont TOUTES les arêtes portent plus de deux faces est une
      //      frontière interne (l'appui d'un corps sur l'autre, matière des deux
      //      côtés) : l'union l'efface, comme RemoveInternalBoundaries.
      //   3. Le reste doit être une coque fermée, chaque arête à deux faces → solide
      //      orienté ; garde-fous de MEDUSA (valide, aucune arête à plus de deux faces,
      //      volume non nul), sinon null et la coque reste telle quelle.
      // Couleurs : chaque face gardée hérite de la face d'entrée dont elle vient.
      const unglue = (sh) => {
        const f0 = facesOf(sh);
        if (f0.length < 2 || f0.length > 200) return null;
        const u0 = edgeUse(sh);
        let glued = false;
        {
          // arête à plus de deux faces, ou deux arêtes distinctes entre les deux mêmes
          // sommets, confondues en leur milieu (doublées par la couture)
          const ends = new Map();
          const ex = new oc.TopExp_Explorer_2(sh, TA.TopAbs_EDGE, TA.TopAbs_SHAPE), seen = [];
          while (ex.More() && !glued) {
            const e = oc.TopoDS.Edge_1(ex.Current()); ex.Next();
            if (oc.BRep_Tool.Degenerated(e)) continue;
            const r = u0.recOf(e); if (r && r.faces.size > 2) { glued = true; break; }
            if (seen.some(x => x.IsSame(e))) continue; seen.push(e);
            const a = oc.TopExp.FirstVertex(e, false), b = oc.TopExp.LastVertex(e, false);
            if (a.IsSame(b)) continue;
            const ha = a.HashCode(HB), hb = b.HashCode(HB), k = Math.min(ha, hb) + ':' + Math.max(ha, hb);
            const c = new oc.BRepAdaptor_Curve_2(e), m = c.Value(0.5 * (c.FirstParameter() + c.LastParameter())); c.delete();
            const mid = [m.X(), m.Y(), m.Z()], tl = oc.BRep_Tool.Tolerance_2(e);
            let l = ends.get(k); if (!l) ends.set(k, l = []);
            for (const o of l) if (Math.hypot(o.mid[0] - mid[0], o.mid[1] - mid[1], o.mid[2] - mid[2]) <= 1e-7 + tl + o.tl) { glued = true; break; }
            l.push({ mid, tl });
          }
          ex.delete();
        }
        if (!glued) return null;
        const L = new oc.TopTools_ListOfShape_1(); for (const f of f0) L.Append_1(f);
        const ba = new oc.BRepAlgoAPI_BuilderAlgo_1();
        ba.SetArguments(L); ba.SetGlue(oc.BOPAlgo_GlueEnum.BOPAlgo_GlueShift); ba.SetNonDestructive(true);
        ba.Build();
        if (!ba.IsDone()) { ba.delete(); return null; }
        const all = facesOf(ba.Shape()), u1 = edgeUse(ba.Shape());
        const recs = all.map(f => { const o = [], ex = new oc.TopExp_Explorer_2(f, TA.TopAbs_EDGE, TA.TopAbs_SHAPE);
          while (ex.More()) { const e = oc.TopoDS.Edge_1(ex.Current()); ex.Next(); if (oc.BRep_Tool.Degenerated(e)) continue; const r = u1.recOf(e); if (r) o.push(r); } ex.delete(); return o; });
        const keep = all.filter((f, i) => !(recs[i].length && recs[i].every(r => r.faces.size > 2)));
        if (keep.length === all.length) { ba.delete(); return null; }
        const B = new oc.BRep_Builder(), shell = new oc.TopoDS_Shell(); B.MakeShell(shell);
        for (const f of keep) B.Add(shell, f);
        const u2 = edgeUse(shell);
        {
          const ex = new oc.TopExp_Explorer_2(shell, TA.TopAbs_EDGE, TA.TopAbs_SHAPE); let bad = false;
          while (ex.More()) { const e = oc.TopoDS.Edge_1(ex.Current()); ex.Next(); if (oc.BRep_Tool.Degenerated(e)) continue; const r = u2.recOf(e); if (!r || r.faces.size !== 2) { bad = true; break; } }
          ex.delete(); if (bad) { ba.delete(); return null; }
        }
        let shc = shell;
        try { const sfs = new oc.ShapeFix_Shell_1(); sfs.FixFaceOrientation(shell, true, false); const fx = sfs.Shape(); if (fx.ShapeType() === TA.TopAbs_SHELL) shc = oc.TopoDS.Shell_1(fx); } catch (_) {}
        shc.Closed_2(oc.BRep_Tool.IsClosed_1(shc));
        if (!oc.BRep_Tool.IsClosed_1(shc)) { ba.delete(); return null; }
        const mk = new oc.BRepBuilderAPI_MakeSolid_3(shc); if (!mk.IsDone()) { ba.delete(); return null; }
        const so = mk.Solid(); oc.BRepLib.OrientClosedSolid(so);
        let ok = false; try { ok = new oc.BRepCheck_Analyzer(so, true).IsValid_2(); } catch (_) {}
        const g = new oc.GProp_GProps_1(); oc.BRepGProp.VolumeProperties_1(so, g, false, false, false); const v = g.Mass(); g.delete();
        if (!ok || !(Math.abs(v) > 0) || !isFinite(v)) { ba.delete(); return null; }
        if (v < 0) so.Reverse();
        // Propriétaire (nom, couleur) de chaque face gardée : celui de sa face d'entrée.
        for (const f of f0) {
          const o = ownerOf(f); if (!o) continue;
          const m = ba.Modified(f), c = new oc.TopTools_ListOfShape_1(); c.Assign(m);
          while (c.Size() > 0) { const x = c.First_1(); if (x.ShapeType() === TA.TopAbs_FACE && !ownerOf(x)) ownerAdd(x, o); c.RemoveFirst(); }
        }
        ba.delete();
        return [so];
      };
      // Coques de la forme cousue → corps (coque fermée : solide orienté).
      const bodiesFrom = (res, out, de, knit) => {
        if (res.ShapeType() === TA.TopAbs_FACE) {   // couture d'une face seule : sa coque
          const B = new oc.BRep_Builder(), sh = new oc.TopoDS_Shell();
          B.MakeShell(sh); B.Add(sh, res); sh.Closed_2(oc.BRep_Tool.IsClosed_1(sh));
          res = sh;
        }
        const exS = new oc.TopExp_Explorer_2(res, TA.TopAbs_SHELL, TA.TopAbs_SHAPE);
        while (exS.More()) {
          const sh0 = oc.TopoDS.Shell_1(exS.Current());
          exS.Next();
          const shells = [];
          if (knit) {
            try {
              const sfs = new oc.ShapeFix_Shell_1(); sfs.FixFaceOrientation(sh0, true, false);
              const fixed = [], ex = new oc.TopExp_Explorer_2(sfs.Shape(), TA.TopAbs_SHELL, TA.TopAbs_SHAPE);
              while (ex.More()) { fixed.push(oc.TopoDS.Shell_1(ex.Current())); ex.Next(); }
              ex.delete();
              if (fixed.length === 1 || (fixed.length && !oc.BRep_Tool.IsClosed_1(sh0))) shells.push(...fixed); else shells.push(sh0);
            } catch (_) { shells.push(sh0); }
          } else shells.push(sh0);
          for (const sh of shells) {
            let kind = 'open', shape = sh;
            // [25/11] solides collés : rendus en leur union (cf. unglue)
            let ug = null; try { ug = unglue(sh); } catch (_) { ug = null; }
            if (ug) { for (const so of ug) out.push({ shape: so, kind: 'solid', de }); stats.unglued++; continue; }
            if (oc.BRep_Tool.IsClosed_1(sh)) {
              try { const mk = new oc.BRepBuilderAPI_MakeSolid_3(sh); if (mk.IsDone()) { const so = mk.Solid(); oc.BRepLib.OrientClosedSolid(so); shape = so; kind = 'solid'; } } catch (_) {}
            }
            out.push({ shape, kind, de });
          }
        }
        exS.delete();
        const exF = new oc.TopExp_Explorer_2(res, TA.TopAbs_FACE, TA.TopAbs_SHELL);
        while (exF.More()) { out.push({ shape: exF.Current(), kind: 'face', de: ownerOf(exF.Current()) || de }); exF.Next(); }
        exF.delete();
      };
      // ── tri des racines ────────────────────────────────────────────────────
      const out = [];
      const pool = [];
      for (const r of roots) {
        const nFace = count(r.shape, TA.TopAbs_FACE);
        if (!nFace) continue;
        {
          const fs = facesOf(r.shape), fe = r.de != null ? ig.faceEntities(r.de) : [];
          const nm = r.de != null ? ig.name(r.de) : '';
          fs.forEach((f, q) => ownerAdd(f, r.de == null ? null : { name: nm, color: ig.faceColor(fe.length === fs.length ? fe[q] : r.de, r.de) }));
        }
        const rmeta = r.de != null ? { name: ig.name(r.de), color: ig.ownColor(r.de) } : null;
        if (count(r.shape, TA.TopAbs_SOLID)) { out.push({ shape: r.shape, kind: 'solid', de: rmeta }); stats.solids++; continue; }
        if (nFace === 1) { pool.push(facesOf(r.shape)[0]); continue; }
        const loose = facesOf(r.shape, TA.TopAbs_SHELL);
        if (loose.length < 2) { bodiesFrom(r.shape, out, rmeta, false); continue; }
        const s = sewLadder(loose, false);
        if (!s) { bodiesFrom(r.shape, out, rmeta, false); continue; }
        finishSewn(s, loose, out, rmeta, false);
      }
      stats.pooled = pool.length;
      const pushLone = (f) => out.push({ shape: f, kind: 'face', de: ownerOf(f) });
      // Une face seule : sa couture propre (surface fermée écrite deux fois), sinon telle quelle.
      const lone = (f) => {
        const s = sewLadder([f], false);
        if (!s) { pushLone(f); return; }
        const res = s.sw.SewedShape(), o = ownerOf(f);
        for (const g of facesOf(res)) ownerAdd(g, o);
        bodiesFrom(res, out, o, false);
      };
      if (pool.length > 1) {
        post({ type: 'progress', msg: `knitting ${pool.length} separate face(s)…`, ms: ms(), frac: 0.42 });
        // Grappes : faces dont un sommet est à portée d'un sommet d'une autre
        // (portée = le plus grand échelon que l'échelle essaiera).
        const gdiag = diagOf(bboxOf(pool));
        let reach = gdiag * 1e-4;
        if (fileTol > 0 && isFinite(fileTol) && fileTol < gdiag * 1e-2) reach = Math.max(reach, 2.1 * fileTol);
        const parent = pool.map((_, i) => i);
        const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
        const unite = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[Math.max(a, b)] = Math.min(a, b); };
        if (reach > 0) {
          const grid = new Map(), inv = 1 / reach, r2 = reach * reach;
          const key = (i, j, k) => i + ',' + j + ',' + k;
          for (let fi = 0; fi < pool.length; fi++) {
            const ex = new oc.TopExp_Explorer_2(pool[fi], TA.TopAbs_VERTEX, TA.TopAbs_SHAPE);
            while (ex.More()) {
              const pt = oc.BRep_Tool.Pnt(oc.TopoDS.Vertex_1(ex.Current())), x = pt.X(), y = pt.Y(), z = pt.Z(); pt.delete();
              const ci = Math.floor(x * inv), cj = Math.floor(y * inv), ck = Math.floor(z * inv);
              for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) for (let dk = -1; dk <= 1; dk++) {
                const c = grid.get(key(ci + di, cj + dj, ck + dk)); if (!c) continue;
                for (let q = 0; q < c.length; q += 4) { if (c[q + 3] === fi) continue; const dx = c[q] - x, dy = c[q + 1] - y, dz = c[q + 2] - z; if (dx * dx + dy * dy + dz * dz <= r2) unite(fi, c[q + 3]); }
              }
              const k0 = key(ci, cj, ck); const c0 = grid.get(k0); if (c0) c0.push(x, y, z, fi); else grid.set(k0, [x, y, z, fi]);
              ex.Next();
            }
            ex.delete();
          }
        }
        const byRoot = new Map();
        for (let i = 0; i < pool.length; i++) { const r = find(i); const l = byRoot.get(r); if (l) l.push(i); else byRoot.set(r, [i]); }
        const clusters = [...byRoot.values()].sort((a, b) => b.length - a.length || a[0] - b[0]);
        stats.clusters = clusters.length;
        let done = 0;
        for (const cl of clusters) {
          done += cl.length;
          if (cl.length < 2) { lone(pool[cl[0]]); continue; }
          const faces = cl.map(i => pool[i]);
          const s = sewLadder(faces, true);
          if (!s) { for (const f of faces) pushLone(f); continue; }
          finishSewn(s, faces, out, null, true);
          s.sw.delete();
          post({ type: 'progress', msg: `knitting: ${done}/${pool.length} face(s)`, ms: ms(), frac: 0.42 + 0.28 * done / pool.length });
        }
      } else for (const f of pool) lone(f);
      // ── Solide percé ou tôle, sur la B-Rep (shellIsBrokenSolid de MEDUSA) ────
      const brepHoleRatio = (sh) => {
        try {
          const loops = freeLoops(sh); if (!loops || !loops.length) return -1;
          const A = skinArea(sh); if (!(A > 0)) return -1;
          let holes = 0;
          for (const w of loops) { const es = loopEdges(w); if (!es) return -1; holes += loopArea(es); freeEsDelete(es); }
          return holes / A;
        } catch (_) { return -1; }
      };
      // Trous plans dans un assemblage de solides (igesPlanarCapSolid de MEDUSA) : dans
      // un fichier dont les corps sont des solides (3/4 au moins, 10 au moins), une pièce
      // dont chaque trou est plan et dont les disques manquants font ≤ 15 % de la peau
      // est un solide auquel il manque ces disques : on les remet.
      const planarCap = (sh, tol) => {
        try {
          const loops = freeLoops(sh); if (!loops || !loops.length) return null;
          const A = skinArea(sh); if (!(A > 0)) return null;
          let holes = 0; const caps = [];
          for (const w of loops) {
            const es = loopEdges(w); if (!es) return null; holes += loopArea(es);
            if (holes > 0.15 * A) { freeEsDelete(es); return null; }
            const p = patchLoop(w, es, tol); freeEsDelete(es);   // plan, Coons ou rails, comme la passe 2
            if (!p) return null;
            caps.push(...p.faces);
          }
          const sw = newSew(Math.max(tol, 1e-7), [sh, ...caps]);
          const r = sw.SewedShape();
          if (r.IsNull() || freeEdges(r).length || sw.NbMultipleEdges() > 0) { sw.delete(); return null; }
          const shells = []; { const ex = new oc.TopExp_Explorer_2(r, TA.TopAbs_SHELL, TA.TopAbs_SHAPE); while (ex.More()) { shells.push(oc.TopoDS.Shell_1(ex.Current())); ex.Next(); } ex.delete(); }
          if (shells.length !== 1 || !oc.BRep_Tool.IsClosed_1(shells[0])) { sw.delete(); return null; }
          let shc = shells[0];
          try { const sfs = new oc.ShapeFix_Shell_1(); sfs.FixFaceOrientation(shc, true, false); const fx = sfs.Shape(); if (fx.ShapeType() === TA.TopAbs_SHELL && oc.BRep_Tool.IsClosed_1(fx)) shc = oc.TopoDS.Shell_1(fx); } catch (_) {}
          const mk = new oc.BRepBuilderAPI_MakeSolid_3(shc); if (!mk.IsDone()) { sw.delete(); return null; }
          let so = mk.Solid(); oc.BRepLib.OrientClosedSolid(so);
          try { const fx = new oc.ShapeFix_Shape_2(so); fx.SetPrecision(tol); fx.SetMaxTolerance(Math.max(10 * tol, 1e-4)); fx.Perform(prog()); const r2 = fx.Shape(); if (!r2.IsNull() && r2.ShapeType() === TA.TopAbs_SOLID) so = oc.TopoDS.Solid_1(r2); fx.delete(); } catch (_) {}
          {
            let ok = null;
            for (const mkA of [() => new oc.BRepCheck_Analyzer(so, true, false, false), () => new oc.BRepCheck_Analyzer(so, true, false), () => new oc.BRepCheck_Analyzer(so, true)]) {
              try { const an = mkA(); ok = typeof an.IsValid_2 === 'function' ? an.IsValid_2() : an.IsValid_1(); an.delete(); break; } catch (_) { /* surcharge suivante */ }
            }
            if (ok === false) { sw.delete(); return null; }
          }
          const g = new oc.GProp_GProps_1(); oc.BRepGProp.VolumeProperties_1(so, g, false, false, false); const v = g.Mass(); g.delete();
          if (!(v > 0)) { sw.delete(); return null; }
          for (const f of facesOf(sh)) { const im = imageOf(sw, f); if (im) { const o = ownerOf(f); for (const q of facesOf(im)) ownerAdd(q, o); } }
          sw.delete();
          return so;
        } catch (_) { return null; }
      };
      {
        let nSol = 0, nOpen = 0;
        for (const b of out) { if (b.kind === 'solid') nSol++; else if (b.kind === 'open') nOpen++; }
        const solidFile = nSol >= 10 && 4 * nSol >= 3 * (nSol + nOpen);
        for (const b of out) {
          if (b.kind !== 'open') continue;
          const r = brepHoleRatio(b.shape);
          if (r >= 0 && r <= 0.05) { b.broken = true; continue; }
          if (!solidFile) continue;
          const bb = bboxOf([b.shape]);
          const so = planarCap(b.shape, Math.max(fileTol > 0 ? 2.1 * fileTol : 0, diagOf(bb) * 1e-6));
          if (so) { b.shape = so; b.kind = 'solid'; stats.planarCapped = (stats.planarCapped || 0) + 1; }
        }
      }
      // [25/11] Les corps cousus, en STEP : la source de l'export exact (comme le fichier
      // d'un import STEP). Couleurs de faces non écrites (le writer XCAF de cette build
      // n'en écrit pas) : à l'export, chaque corps reprend sa couleur.
      let step = null;
      try {
        const B = new oc.BRep_Builder(), C = new oc.TopoDS_Compound(); B.MakeCompound(C);
        for (const b of out) if (b.shape && !b.shape.IsNull()) B.Add(C, b.shape);
        const w = new oc.STEPControl_Writer_1();
        if (w.Transfer(C, oc.STEPControl_StepModelType.STEPControl_AsIs, true) === oc.IFSelect_ReturnStatus.IFSelect_RetDone
            && w.Write('/knit.stp') === oc.IFSelect_ReturnStatus.IFSelect_RetDone) step = oc.FS.readFile('/knit.stp');
        w.delete(); try { oc.FS.unlink('/knit.stp'); } catch (_) {}
      } catch (e) { step = null; stats.stepErr = String((e && e.message) || e).slice(0, 160); }
      post({ type: 'progress', msg: `meshing ${out.length} bod${out.length > 1 ? 'ies' : 'y'}…`, ms: ms(), frac: 0.7 });
      // ── maillage, extraction ───────────────────────────────────────────────
      const meshes = [], tr = [];
      let k = 0;
      for (const b of out) {
        k++;
        const bb = bboxOf([b.shape]); if (!bb) continue;
        const defl = Math.max(((bb[3] - bb[0]) + (bb[4] - bb[1]) + (bb[5] - bb[2])) / 3 * d.deflection, 1e-6);
        const mesher = new oc.BRepMesh_IncrementalMesh_2(b.shape, defl, false, d.angular, false); mesher.delete();
        const pos = [], nrm = [], idx = [], faces = [], votes = new Map(), colVotes = new Map();
        let nrmOk = true;
        for (const face of facesOf(b.shape)) {
          const loc = new oc.TopLoc_Location_1(), th = oc.BRep_Tool.Triangulation(face, loc);
          if (!th.IsNull()) {
            const tri = th.get(), trsf = loc.Transformation(), rev = face.Orientation_1() === REV;
            const base = pos.length / 3, nv = tri.NbNodes(), nt = tri.NbTriangles(), first = idx.length / 3;
            for (let i = 1; i <= nv; i++) { const nd = tri.Node(i), q = nd.Transformed(trsf); pos.push(q.X(), q.Y(), q.Z()); q.delete(); nd.delete(); }
            // Normales de la SURFACE aux nœuds (comme occt-import-js), pas celles du
            // maillage : dérivées de la surface au point UV de chaque nœud.
            if (nrmOk) {
              try {
                if (!tri.HasUVNodes()) throw new Error('no UV nodes');
                const gf = new oc.BRepGProp_Face_2(face, false);
                const P0 = new oc.gp_Pnt_1(), nn = new oc.gp_Vec_1();
                for (let i = 1; i <= nv; i++) {
                  const uv = tri.UVNode(i); gf.Normal(uv.X(), uv.Y(), P0, nn); uv.delete();
                  const m = nn.Magnitude();
                  if (m > 1e-14) nrm.push(nn.X() / m, nn.Y() / m, nn.Z() / m); else nrm.push(0, 0, 0);
                }
                P0.delete(); nn.delete(); gf.delete();
              } catch (e) { nrmOk = false; if (!stats.nrmErr) stats.nrmErr = String((e && e.message) || e).slice(0, 160); }
            }
            for (let i = 1; i <= nt; i++) {
              const t = tri.Triangle(i); let a = t.Value(1) - 1, bq = t.Value(2) - 1, cq = t.Value(3) - 1; t.delete();
              if (rev) { const w = bq; bq = cq; cq = w; }
              idx.push(base + a, base + bq, base + cq);
            }
            if (nt) {
              const o = ownerOf(face) || b.de || null;
              faces.push({ first, last: idx.length / 3 - 1, color: o ? o.color : null });
              if (o && o.name) votes.set(o.name, (votes.get(o.name) || 0) + nt);
              if (o && o.color) { const ck = o.color.join(','); colVotes.set(ck, (colVotes.get(ck) || 0) + nt); }
            }
            trsf.delete();
          }
          loc.delete();
        }
        if (!idx.length) continue;
        stats.faces += faces.length;
        let top = '', topN = -1, topC = null, topCN = -1;
        for (const [nm, n] of votes) if (n > topN) { top = nm; topN = n; }
        for (const [ck, n] of colVotes) if (n > topCN) { topC = ck.split(',').map(Number); topCN = n; }
        const P = new Float32Array(pos), I = new Uint32Array(idx);
        const N = nrmOk && nrm.length === pos.length ? new Float32Array(nrm) : null;
        if (N) {   // pôles, apex : dérivées nulles → normale des triangles voisins
          let z = false;
          for (let v = 0; v < N.length; v += 3) if (N[v] === 0 && N[v + 1] === 0 && N[v + 2] === 0) { z = true; break; }
          if (z) {
            const acc = new Float64Array(N.length), need = new Uint8Array(N.length / 3);
            for (let v = 0; v < need.length; v++) need[v] = N[3 * v] === 0 && N[3 * v + 1] === 0 && N[3 * v + 2] === 0 ? 1 : 0;
            for (let t = 0; t < I.length; t += 3) {
              const a = I[t], b = I[t + 1], c = I[t + 2];
              if (!need[a] && !need[b] && !need[c]) continue;
              const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2], vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
              const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
              for (const w of [a, b, c]) if (need[w]) { acc[3 * w] += nx; acc[3 * w + 1] += ny; acc[3 * w + 2] += nz; }
            }
            for (let v = 0; v < need.length; v++) if (need[v]) { const m = Math.hypot(acc[3 * v], acc[3 * v + 1], acc[3 * v + 2]) || 1; N[3 * v] = acc[3 * v] / m; N[3 * v + 1] = acc[3 * v + 1] / m; N[3 * v + 2] = acc[3 * v + 2] / m; }
          }
        }
        // tôle ou solide percé : trous ≤ 5 % de la peau (cf. shellIsBrokenSolid)
        let sheet = false;
        if (b.kind === 'face') sheet = true;
        else if (b.kind === 'open') { const r = b.broken ? 0 : holeRatio(P, I); sheet = !(r >= 0 && r <= 0.05); if (!sheet) stats.broken++; }
        if (b.kind === 'solid') stats.sewnSolids++;
        if (sheet) stats.sheets++;
        meshes.push({ name: top || '', color: topC, brep_faces: faces, sheet, kind: b.kind,
                      attributes: N ? { position: { array: P }, normal: { array: N } } : { position: { array: P } }, index: { array: I } });
        tr.push(P.buffer, I.buffer);
        if (N) tr.push(N.buffer);
        if (k % 25 === 0) post({ type: 'progress', msg: `meshing ${k}/${out.length}`, ms: ms(), frac: 0.7 + 0.3 * k / out.length });
      }
      if (step) tr.push(step.buffer);
      post({ type: 'done', meshes, ms: ms(), stats, step }, tr);
    } catch (e) {
      post({ type: 'error', msg: (e && e.message) || String(e), stack: e && e.stack });
    }
  };

  // Rapport aire des trous / aire de la peau sur un maillage (positions de bord
  // identiques entre faces voisines : BRepMesh discrétise une fois chaque arête).
  // -1 si un bord libre n'est pas une boucle fermée.
  function holeRatio(P, I) {
    const key = new Map(), id = new Int32Array(P.length / 3);
    for (let v = 0; v < id.length; v++) { const k = P[3 * v] + ',' + P[3 * v + 1] + ',' + P[3 * v + 2]; let x = key.get(k); if (x === undefined) { x = key.size; key.set(k, x); } id[v] = x; }
    const nV = key.size, edges = new Map();
    let skin = 0;
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t], b = I[t + 1], c = I[t + 2];
      const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2], vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
      skin += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
      for (const [p, q] of [[a, b], [b, c], [c, a]]) { const u = id[p], v = id[q]; if (u === v) continue; const k = u < v ? u * nV + v : v * nV + u; const e = edges.get(k); if (e) e.n++; else edges.set(k, { n: 1, u, v, pu: p, pv: q }); }
    }
    const next = new Map(), pt = new Map();
    for (const e of edges.values()) if (e.n === 1) { (next.get(e.u) || next.set(e.u, []).get(e.u)).push(e.v); (next.get(e.v) || next.set(e.v, []).get(e.v)).push(e.u); pt.set(e.u, e.pu); pt.set(e.v, e.pv); }
    if (!next.size) return 0;
    const used = new Set();
    let holes = 0;
    for (const s of next.keys()) {
      if (used.has(s)) continue;
      const loop = [s]; used.add(s);
      let prev = -1, cur = s, closed = false;
      for (;;) {
        const nb = next.get(cur); if (!nb || nb.length !== 2) return -1;
        const nx = nb[0] !== prev ? nb[0] : nb[1];
        if (nx === s) { closed = true; break; }
        if (used.has(nx)) return -1;
        used.add(nx); loop.push(nx); prev = cur; cur = nx;
      }
      if (!closed) return -1;
      let cx = 0, cy = 0, cz = 0;
      for (const v of loop) { const p = pt.get(v); cx += P[3 * p]; cy += P[3 * p + 1]; cz += P[3 * p + 2]; }
      cx /= loop.length; cy /= loop.length; cz /= loop.length;
      let nx = 0, ny = 0, nz = 0;
      for (let i = 0; i < loop.length; i++) {
        const p = pt.get(loop[i]), q = pt.get(loop[(i + 1) % loop.length]);
        const ax = P[3 * p] - cx, ay = P[3 * p + 1] - cy, az = P[3 * p + 2] - cz, bx = P[3 * q] - cx, by = P[3 * q + 1] - cy, bz = P[3 * q + 2] - cz;
        nx += ay * bz - az * by; ny += az * bx - ax * bz; nz += ax * by - ay * bx;
      }
      holes += 0.5 * Math.hypot(nx, ny, nz);
    }
    return skin > 0 ? holes / skin : -1;
  }

  // Sections D et P d'un IGES, lues sans OCCT : pour chaque entité, type,
  // statut, couleur, étiquette ; noms (propriété 406 forme 15) et membres des
  // groupes (402). Et la liste des racines qu'OCCT transfère : entités
  // indépendantes d'un type géométrique ou de groupe, que nul groupe ne contient,
  // dans l'ordre du fichier — gardée seulement si son compte est celui d'OCCT.
  function parseIges(buf) {
    const u8 = new Uint8Array(buf), n = u8.length;
    const D = [], Pat = new Map();   // DE → [offsets des lignes P]
    let G = '';
    let i = 0;
    while (i < n) {
      let j = i; while (j < n && u8[j] !== 10 && u8[j] !== 13) j++;
      if (j - i >= 73) {
        const sec = u8[i + 72];
        if (sec === 68) D.push(String.fromCharCode.apply(null, u8.subarray(i, i + 72)));
        else if (sec === 71) G += String.fromCharCode.apply(null, u8.subarray(i, i + 72));
        else if (sec === 80) {
          let de = 0; for (let q = i + 64; q < i + 72; q++) { const c = u8[q]; if (c >= 48 && c <= 57) de = de * 10 + c - 48; }
          const l = Pat.get(de); if (l) l.push(i); else Pat.set(de, [i]);
        }
      }
      i = j; while (i < n && (u8[i] === 10 || u8[i] === 13)) i++;
    }
    const ent = [];
    for (let k = 0; k + 1 < D.length; k += 2) {
      const a = D[k], b = D[k + 1], f = (s, x) => s.substr(x * 8, 8).trim();
      ent.push({ type: parseInt(f(a, 0), 10) || 0, status: f(a, 8).padStart(8, '0'), color: parseInt(f(b, 2), 10) || 0, form: parseInt(f(b, 4), 10) || 0, label: f(b, 7) });
    }
    const deOf = (k) => 2 * k + 1, kOf = (de) => (de - 1) / 2;
    // Paramètres d'une entité (Hollerith compris), à la demande.
    const ptxt = (k) => { const l = Pat.get(deOf(k)); if (!l) return ''; let t = ''; for (const o of l) t += String.fromCharCode.apply(null, u8.subarray(o, o + 64)); return t; };
    const params = (k) => {
      const t = ptxt(k), out = []; let p = 0, cur = '';
      while (p < t.length) {
        const c = t[p];
        if (c === ',' || c === ';') { out.push(cur.trim()); cur = ''; if (c === ';') break; p++; continue; }
        if (c === 'H' && /^\s*\d+\s*$/.test(cur)) { const len = parseInt(cur, 10); out.push({ h: t.substr(p + 1, len) }); p += 1 + len; while (p < t.length && t[p] !== ',' && t[p] !== ';') p++; cur = ''; if (t[p] === ';') break; p++; continue; }
        cur += c; p++;
      }
      if (cur.trim()) out.push(cur.trim());
      return out;   // out[0] = type
    };
    const int = (x) => typeof x === 'string' ? (parseInt(x, 10) || 0) : 0;
    // NA/NP après les paramètres propres : renvoie les pointeurs de propriétés.
    const props = (k, P, nOwn) => { let q = 1 + nOwn; if (q >= P.length) return []; const na = int(P[q]); q += 1 + na; if (q >= P.length) return []; const np = int(P[q]); const out = []; for (let r = 1; r <= np && q + r < P.length; r++) out.push(int(P[q + r])); return out; };
    const ownCount = (k, P) => {
      const t = ent[k].type;
      if (t === 402) return 1 + int(P[1]);
      if (t === 144) return 4 + int(P[3]);
      if (t === 143) return 3 + int(P[3]);
      if (t === 186) return 3 + 2 * int(P[3]);
      if (t === 514) return 1 + 2 * int(P[1]);
      if (t === 108) return 9;
      return -1;
    };
    const nameCache = new Map();
    const name = (k) => {
      if (nameCache.has(k)) return nameCache.get(k);
      let nm = '';
      try {
        const P = params(k), own = ownCount(k, P);
        if (own >= 0) for (const pp of props(k, P, own)) { const m = kOf(pp); const e = ent[m]; if (e && e.type === 406 && e.form === 15) { const Q = params(m); const h = Q.find(x => x && x.h !== undefined); if (h) { nm = h.h.trim(); break; } } }
      } catch (_) { nm = ''; }
      if (!nm) nm = ent[k] ? ent[k].label : '';
      nameCache.set(k, nm);
      return nm;
    };
    const members = (k) => { try { const P = params(k); const N = int(P[1]); const out = []; for (let r = 0; r < N; r++) out.push(kOf(int(P[2 + r]))); return out.filter(m => ent[m]); } catch (_) { return []; } };
    // Racines.
    const GROUP = (e) => e.type === 402 && (e.form === 1 || e.form === 7 || e.form === 14 || e.form === 15);
    const SURF = new Set([108, 114, 118, 120, 122, 128, 140, 143, 144, 186, 190, 192, 194, 196, 198, 308, 408, 510, 514]);
    // Courbes indépendantes : OCCT les compte aussi parmi ses racines (Youbionic : une 126).
    const CURVE = new Set([100, 102, 104, 106, 110, 112, 126, 130]);
    const inGroup = new Uint8Array(ent.length);
    for (let k = 0; k < ent.length; k++) if (GROUP(ent[k])) for (const m of members(k)) inGroup[m] = 1;
    const roots = [];
    for (let k = 0; k < ent.length; k++) {
      const e = ent[k];
      if (e.status.substr(2, 2) !== '00' || inGroup[k]) continue;
      if (SURF.has(e.type) || CURVE.has(e.type) || GROUP(e)) roots.push(k);
    }
    // Couleurs.
    const STD = { 1: [0, 0, 0], 2: [1, 0, 0], 3: [0, 1, 0], 4: [0, 0, 1], 5: [1, 1, 0], 6: [1, 0, 1], 7: [0, 1, 1], 8: [1, 1, 1] };
    const lin = (c) => c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    const ccache = new Map();
    const ownColor = (k) => {
      if (ccache.has(k)) return ccache.get(k);
      const e = ent[k]; let rgb = null;
      if (e) {
        if (e.color > 0 && STD[e.color]) rgb = STD[e.color].slice();
        else if (e.color < 0) { const m = kOf(-e.color); if (ent[m] && ent[m].type === 314) { const Q = params(m); const v = [Q[1], Q[2], Q[3]].map(x => parseFloat(String(x).replace(/D/i, 'E'))); if (v.every(x => isFinite(x))) rgb = v.map(x => Math.min(1, Math.max(0, x / 100))); } }
      }
      const out = rgb ? rgb.map(lin) : null;
      ccache.set(k, out);
      return out;
    };
    // Couleur d'une face : la sienne, sinon celle de sa surface (144 / 143), sinon celle du groupe.
    const faceColor = (k, group) => { let c = ownColor(k); if (!c && (ent[k].type === 144 || ent[k].type === 143)) { try { c = ownColor(kOf(int(params(k)[1]))); } catch (_) {} } return c || (group != null ? ownColor(group) : null); };
    // Ce qu'une racine donne de faces, dans l'ordre : ses membres-faces (groupe) ou elle-même.
    const FACEY = new Set([108, 114, 118, 120, 122, 128, 140, 143, 144, 190, 192, 194, 196, 198, 510]);
    const faceEntities = (k) => GROUP(ent[k]) ? members(k).filter(m => FACEY.has(ent[m].type)) : (FACEY.has(ent[k].type) ? [k] : []);
    return { roots, ent, name, faceColor, faceEntities, ownColor, resolution: globalResolution(G) };
  }

  // Résolution déclarée par la section globale, ramenée en mm — la même que
  // MEDUSA lit (GlobalSection().Resolution() × UnitValue()). 0 si illisible.
  function globalResolution(G) {
    try {
      let p = 0, pd = ',', rd = ';';
      const take = () => {        // un paramètre de la section G (Hollerith compris)
        while (p < G.length && G[p] === ' ') p++;
        let cur = '';
        while (p < G.length) {
          const c = G[p];
          if (c === pd || c === rd) { p++; return cur.trim(); }
          if (c === 'H' && /^\s*\d+\s*$/.test(cur)) { const n = parseInt(cur, 10); const h = G.substr(p + 1, n); p += 1 + n; while (p < G.length && G[p] !== pd && G[p] !== rd) p++; p++; return { h }; }
          cur += c; p++;
        }
        return cur.trim();
      };
      const f = [];
      const a = take(); if (a && a.h) pd = a.h; f.push(a);
      const b = take(); if (b && b.h) rd = b.h; f.push(b);
      while (p < G.length && f.length < 26) f.push(take());
      const num = (x) => typeof x === 'string' ? parseFloat(x.replace(/D/i, 'E')) : NaN;
      const flag = num(f[13]), name = f[14] && f[14].h ? f[14].h.trim().toUpperCase() : '', res = num(f[18]);
      const BYFLAG = { 1: 25.4, 2: 1, 4: 304.8, 5: 1609344, 6: 1000, 7: 1e6, 8: 0.0254, 9: 0.001, 10: 10, 11: 2.54e-5 };
      const BYNAME = { IN: 25.4, INCH: 25.4, MM: 1, FT: 304.8, MI: 1609344, M: 1000, KM: 1e6, MIL: 0.0254, UM: 0.001, CM: 10, UIN: 2.54e-5 };
      const u = BYFLAG[flag] || BYNAME[name] || 1;
      return res > 0 && isFinite(res) ? res * u : 0;
    } catch (_) { return 0; }
  }
}

async function _readStepFileOffloaded(buffer, params, _perf, _hashHex){
  // [NEW V4.4.8] Booster Inside — cache navigateur consulté AVANT tout calcul.
  // Hash calculé ICI, en premier : plus bas, le buffer est détaché par le
  // postMessage transferable vers le Worker — il serait illisible après.
  const _tHash0 = performance.now();
  const _ck = await _stepCacheKey(buffer, params, _hashHex);
  _stepPerfMark(_perf, 'parse cache key', performance.now() - _tHash0);
  // [24/09, soir] Empreinte du fichier, remise à MEDUSA (?tag=) : cf. _stepTagQuery.
  const _fileHash = _hashHex || (_ck ? _ck.slice(0, _ck.indexOf('|')) : null);
  if(_ck){
    const _tLook0 = performance.now();
    const _hit = await _stepCacheGet(_ck);
    _stepPerfMark(_perf, 'parse cache lookup', performance.now() - _tLook0, _hit ? 'HIT' : 'miss');
    if(_hit){
      const _t0 = performance.now();
      let _out = null;
      try{ _out = _nstpDecode(_hit, false); }
      catch(_e){
        nasLog('WARN', 'Corrupted NSTP cache — entry purged: ' + _e.message);
        _stepCacheDelete(_ck);
      }
      // [23/10] Entrée écrite sans l'arbre d'assemblage que la source actuelle
      // sait produire : relue une fois, puis remplacée (cf. _stepAsmNeed).
      const _need = _out ? await _stepAsmNeed(params) : 0;
      if(_out && (_out.asmLevel || 0) < _need){
        nasLog('DBG', `NSTP cache entry without the assembly tree — ${_out.meshes.length} bodies parsed again to read it`);
        _out = null;
      }
      if(_out){
        _stepPerfMark(_perf, 'NSTP decode (cache)', performance.now() - _t0, `${_out.meshes.length} bodies`);
        nasLog('OK', `⚡ Booster Inside: ${_out.meshes.length} bodies in ` +
          `${((performance.now()-_t0)/1000).toFixed(2)}s — browser cache (IndexedDB), zero parsing: MEDUSA has nothing to read`);
        _stepCacheAnnounce(_perf && _perf.label, buffer.byteLength, 'parse', _fileHash);   // [04/11]
        return _out;
      }
    }
  }
  // [NEW V4.7.1] Booster natif — tenté AVANT le WASM (Worker ou main-thread).
  // Le buffer reste intact ici (fetch ne le détache pas), donc en cas d'échec
  // on retombe sur _readStepFileUncached sans avoir rien perdu.
  // [14/11] IGES : MEDUSA le lit par les mêmes routes que le STEP (il renifle le
  // contenu) s'il annonce « iges » dans son /ping ; un moteur antérieur refuserait
  // le fichier — lecture par occt-import-js (ReadIgesFile), dans le Worker.
  const _igesRead = !!(params && params.iges) && !(await _medusaReadsIges());
  if(_igesRead && (await _detectBooster()))
    nasLog('INFO', 'This MEDUSA build does not read IGES — file read in the browser (OCCT WASM). Update the engine to import IGES natively.');
  if(!_igesRead && await _detectBooster()){
    try{
      const _bt0 = performance.now();
      let _bres;
      // [19/09] /stepstream ne sert que le STEP : un IFC part directement sur
      // /ifc, sans tenter un streaming qui echouerait pour rien.
      if(params && params.ifc){
        _bres = await _readStepFileViaBooster(buffer, params, _fileHash);
      } else
      try{
        _bres = await _readStepFileViaBoosterStream(buffer, params, (mesh, n) => {
          // Progression RÉELLE, corps par corps, pendant que le natif calcule —
          // remplace le spinner "opaque lib" sans pourcentage.
          if(typeof showSpinner === 'function') showSpinner('MEDUSA (streaming)',
            `${n} body(ies) received…`, 'indeterminate');
        }, _fileHash);
      }catch(_se){
        if(_se.nativeCanceled)throw _se;
        // Vieux serveur (pas de /stepstream), coupure en cours, erreur serveur :
        // le /step classique reste la voie sûre — comportement identique à avant.
        nasLog('DBG', `MEDUSA stream unavailable (${_se.message}) — falling back to classic /step`);
        _bres = await _readStepFileViaBooster(buffer, params, _fileHash);
      }
      // [23/10] Un moteur « asmtree » rend toujours la table (vide sans XCAF).
      _bres.asmLevel = _bres.assembly ? 2 : 0;
      nasLog('OK', `⚡ MEDUSA: ${_bres.meshes.length} bodies in ` +
        `${((performance.now()-_bt0)/1000).toFixed(2)}s — native parallel OCCT, no WASM`);
      _stepPerfMark(_perf, 'parsing (MEDUSA native)', performance.now() - _bt0, `${_bres.meshes.length} bodies`);
      if(_ck && _bres && _bres.success && _bres.meshes && _bres.meshes.length){
        _stepCachePut(_ck, _bres);
      }
      return _bres;
    }catch(e){
      if(e.nativeCanceled)throw e;
      if(e.boosterAlive){
        // Serveur vivant, seul ce fichier a échoué (géométrie exotique...) —
        // ne pas pénaliser les imports suivants dans la même session.
        nasLog('WARN', `MEDUSA: failed on this file (${e.message}) — WASM fallback for this import, MEDUSA stays active`);
      } else {
        nasLog('WARN', `MEDUSA became unavailable mid-flight (${e.message}) — WASM fallback`);
        _boosterState = false; // vraie panne (réseau/process mort) — évite de retenter à chaque import
        _boosterProbeTs = performance.now();   // [04/11] négatif constaté : la minute de répit part d'ici
        if(e instanceof TypeError && typeof _medusaBusyOk !== 'undefined') _medusaBusyOk = false;   // connexion refusée
      }
      if(params && params.boosterOnly) throw e; // Turbo bypass : l'appelant repart sur le slicing, PAS sur le WASM entier
    }
  } else if(params && params.boosterOnly){
    throw new Error('MEDUSA not detected (boosterOnly mode)');
  } else if(!_igesRead && typeof _medusaSeenAlive !== 'undefined' && _medusaSeenAlive){
    // [04/11] MEDUSA a répondu plus tôt dans la session et ne répond plus : le dire, plutôt
    // qu'un import muet côté MEDUSA (ni ligne [FILE], ni barres dans sa console).
    nasLog('WARN', `MEDUSA is not answering — ${(_perf && _perf.label) || 'this file'} is read in the browser (OCCT WASM): `
      + `nothing in the MEDUSA console, and its bodies keep no exact B-Rep (export and measure work on the mesh)`);
  }
  // [26/08] Seul point de sortie du chemin WASM : normalisation couleur AVANT
  // la mise en cache, pour que l'IDB ne stocke jamais de linéaire.
  const _tWasm0 = performance.now();
  // [23/10] + l'arbre d'occt-import-js, au format commun (un étage : niveau 1).
  // [17/11] IGES sans MEDUSA : cousu par l'OpenCascade complet (cf. _igesKnitWasm),
  // occt-import-js en repli.
  const _knit = (params && params.iges) ? await _igesKnitWasm(buffer, params, _perf && _perf.label) : null;
  // [25/11] STEP : couleurs de faces lues en parallèle par l'OpenCascade complet
  // (occt-import-js n'en rend aucune), posées avant la normalisation sRGB.
  const _fcP = (!_knit && !(params && params.iges) && typeof _stepWasmFaceColours === 'function'
                && _stepBytesHas(new Uint8Array(buffer), 'STYLED_ITEM')) ? _stepWasmFaceColours(buffer.slice(0)) : null;
  // [26/11] copie de secours (≤ 64 Mo) : le lecteur transfère le buffer à son Worker
  const _fbBytes = (!_knit && !(params && params.iges) && buffer.byteLength <= 64 * 1048576) ? buffer.slice(0) : null;
  let _raw, _raw0 = null;
  try{
    _raw = _knit || await _readStepFileUncached(buffer, params);
    if(_fbBytes && (!_raw || _raw.success === false)){ _raw0 = _raw || null; throw new Error('reader returned no result'); }
  }catch(e){
    // [26/11] occt-import-js plante sur certains fichiers (NIST stc_07 : WebAssembly.Exception)
    // que l'OpenCascade complet lit sans peine : relecture par lui, couleurs comprises.
    const _M = _fbBytes ? await _stepFullMeshWasm(_fbBytes, params).catch(e2 => { nasLog('WARN', `STEP: full OCCT fallback failed too (${(e2 && e2.message) || e2})`); return null; }) : null;
    if(!_M || !_M.length){ if(_raw0){ _raw = _raw0; } else throw e; }
    else {
    nasLog('OK', `STEP: occt-import-js failed (${(e && e.message) || e}) — read by the full OCCT kernel instead: ${_M.length} bod${_M.length === 1 ? 'y' : 'ies'}`);
    _raw = { success: true, meshes: _M };
    }
  }
  let _fcLast = null;
  if(_fcP){
    const _fc = _fcLast = await _fcP;
    const _ap = _fc ? _stepApplyFaceColours(_raw, _fc) : 0;
    if(_ap && (_ap.nFace || _ap.nBody)) nasLog('OK', `STEP colours (browser, full OCCT): ${_ap.nFace.toLocaleString()} face colour(s)`
      + (_ap.nBody ? `, ${_ap.nBody} body colour(s) the reader had missed` : '') + ' applied');
  }
  const _res = _stepAsmFromOcct(_srgbNormalizeMeshColors(_raw));
  if(_res) _res.asmLevel = 1;
  // [26/11] Verdict XCAF sur les couleurs de faces : nombre de faces B-Rep qui
  // portent leur propre couleur. 0 = le fichier n'en a sur aucune face (ses
  // OVER_RIDING_STYLED_ITEM visent des annotations, cf. NIST ctc_05) — l'alerte
  // « per-face style(s) declared » ne doit alors pas partir.
  if(_res && _fcP) _res.xcafFaceStyled = _fcLast ? (_fcLast.styled | 0) : null;
  if(_res && _knit && _knit.knitStep) _res.knitStep = _knit.knitStep;   // [25/11] source de l'export exact (IGES)
  _stepPerfMark(_perf, _knit ? 'parsing + sewing (full OCCT WASM)' : 'parsing (OCCT WASM)', performance.now() - _tWasm0,
    `${(_res && _res.meshes ? _res.meshes.length : 0)} bodies` +
    `, deflection ${(params && params.linearDeflection) ?? _STEP_WASM_DEFLECTION}` +
    ` (emval + structured clone included)`);
  if(_ck && _res && _res.success && _res.meshes && _res.meshes.length && !_stepResultUntriangulated(_res)){
    _stepCachePut(_ck, _res); // fire-and-forget : encode NSTP + store + LRU (jamais un résultat sans triangle : il serait resservi tel quel)
  }
  return _res;
}
async function _readStepFileUncached(buffer, params){
  const slot = await _stepPoolAcquire();
  if(!slot){
    nasLog('DBG', 'STEP parsing: main-thread path (Worker unavailable) — UI frozen during parsing');
    const occt = await _getOcct();
    try { return (params && params.iges) ? occt.ReadIgesFile(new Uint8Array(buffer), params)
                                         : occt.ReadStepFile(new Uint8Array(buffer), params); }
    catch(e){ _occtInst = null; throw e; }   // [29/09] module WASM à court de mémoire : inutilisable, recréé à la prochaine lecture
  }
  nasLog('DBG', `STEP parsing: Worker #${slot.idx} — UI non-blocking (pool ×${_STEP_POOL_MAX})`);
  const id = ++_stepJobId;
  return new Promise((resolve, reject)=>{
    // ══ Watchdog scalable : adapté à la taille du fichier ══
    function _computeWatchdogMs(fileSizeBytes) {
      const base = _STEP_WORKER_WATCHDOG_BASE || (25 * 60 * 1000);
      const bonus = Math.max(0, fileSizeBytes - (50 * 1024 * 1024)) / (50 * 1024 * 1024) * 60000;
      return Math.round(base + bonus);
    }

    const watchdogMs = _computeWatchdogMs(buffer.byteLength);
    const tWdog = setTimeout(()=>{
      slot.cbs.delete(id);
      // [V4.5.0] Un worker qui dépasse son watchdog est présumé foutu : on le TUE
      // (libère sa RAM) et on le retire du pool — acquire en recréera un si besoin.
      // (L'ancien singleton le laissait vivant, bloqué, avec busy orphelin.)
      slot.dead = true;
      try{ slot.worker.terminate(); }catch(e){ /* déjà mort */ }
      reject(new Error(`OCCT Worker: timeout after ${Math.round(watchdogMs / 60000)} min — file probably too large for this WASM build (32-bit, 4GB linear memory cap)`));
    }, watchdogMs);
    slot.cbs.set(id, {
      resolve: (r)=>{ clearTimeout(tWdog); resolve(r); },
      // [29/09] Un worker dont la lecture a échoué est remplacé, pas réutilisé :
      // un module WASM à court de mémoire (abort) reste inutilisable, et la
      // lecture suivante — le Turbo qui prend le relais, par exemple — échouerait
      // à son tour sur lui.
      reject:  (e)=>{ clearTimeout(tWdog); slot.dead = true; slot.ready = false; try{ slot.worker.terminate(); }catch(_e){ /* déjà arrêté */ } reject(e); }
    });
    // buffer transféré en zero-copy — plus besoin après cet appel dans importSTEP()
    slot.worker.postMessage({type:'read', id, buffer, params}, [buffer]);
  });
}
// [NEW V4.2.7 19/06] Arbre Objects par fichier source — groupage par ACTION d'import,
// jamais par nom de fichier seul (convention des ténors de la CAO : SolidWorks
// créent une occurrence distincte par insertion, même fichier réimporté ou pas — la
// traçabilité de l'action prime sur la coïncidence de nom). Si le même nom revient,
// suffixe (2)/(3)/... pour désambiguïser à l'affichage, sans jamais fusionner les groupes.
let _stepGroupSeq = 0;
const _stepFilenameSeen = new Map();
// ── STEP Slicer — découpage en chunks ~30MB pour les très gros assemblages ──
// [NEW V4.2.7p4 21/06] Demande explicite Nass : éviter qu'un fichier STEP géant (type
// Voron 235MB/1438 corps) parte en UN SEUL appel occt.ReadStepFile() — on découpe en
// amont en plusieurs fichiers STEP valides et autonomes, chacun réimporté séparément
// via le pipeline existant (_importSTEPSingle, inchangé). Logique de traversée de graphe
// d'entités Part 21 (#N → #M) — pure texte, zéro dépendance OCCT pour découper, validée
// empiriquement (occt-import-js, hors-ligne) avant intégration ici.
//
// [NEW] Helpers latin1 chunkés — round-trip lossless bytes↔string. ATTENTION :
// TextEncoder encode TOUJOURS en UTF-8 (pas d'option latin1), donc decode(latin1) puis
// re-encode(TextEncoder) corromprait tout octet >127 (accents dans noms de pièces par
// ex). String.fromCharCode/charCodeAt sur des blocs de 64K évite l'explosion de la pile
// (spread operator sur un Uint8Array de 235M éléments planterait) et reste symétrique.
function _bytesToLatin1Str(bytes){
  const CH = 65536;
  let out = '';
  for(let i=0; i<bytes.length; i+=CH)
    out += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i+CH, bytes.length)));
  return out;
}
function _latin1StrToBytes(str){
  const out = new Uint8Array(str.length);
  for(let i=0; i<str.length; i++) out[i] = str.charCodeAt(i) & 0xFF;
  return out;
}

// ── Chargement STEP tamponné sur disque (OPFS) ───────────────────────────────
// [NEW] Remplace l'ancien `await file.arrayBuffer()` + `_bytesToLatin1Str` d'un coup :
// sur un fichier de 235 MB, l'ancien chemin faisait cohabiter en RAM SIMULTANÉMENT
// l'ArrayBuffer brut (235 MB) ET la string latin1 complète (~235 MB) — un pic ~470 MB
// rien que pour ce préalable, AVANT même la Map d'entités du slicer.
// Ici : le fichier est copié une seule fois vers un fichier TAMPON sur l'Origin Private
// File System (sandbox disque par origine, jamais visible de l'utilisateur, purgé en fin
// d'import) via streaming (file.stream() → writable), puis RELU PAR FENÊTRES
// (_STEP_BUF_WINDOW) pour construire la string latin1 par morceaux — un seul Uint8Array
// de fenêtre vit en RAM à la fois, jamais le fichier entier en double. Le résultat final
// reste UNE string (le parseur d'entités du slicer a besoin d'un accès texte complet, les
// références Part21 pouvant pointer en avant ET en arrière) — donc pas de miracle sur la
// taille finale, mais le PIC transitoire pendant le CHARGEMENT passe de ~2× la taille du
// fichier à ~1× + une fenêtre. Fallback intégral (ancien chemin 100% RAM) si OPFS
// indisponible (Safari ancien, contexte non sécurisé, quota dépassé...) — zéro régression.
const _STEP_BUF_WINDOW = 16 * 1024 * 1024; // 16MB — fenêtre de lecture, pas un budget RAM total
let _stepBufSeq = 0;

async function _stepOpfsSupported(){
  try { return !!(navigator.storage && navigator.storage.getDirectory); }
  catch(e){ return false; }
}

// Retourne { text, cleanup() } — cleanup() purge le fichier tampon OPFS (no-op si repli RAM).
async function _stepLoadTextBuffered(file){
  if(!(await _stepOpfsSupported())){
    nasLog('DBG', 'STEP scratch buffer: OPFS unavailable — falling back to 100% RAM (legacy path)');
    const buffer = await file.arrayBuffer();
    return { text: _bytesToLatin1Str(new Uint8Array(buffer)), cleanup: async () => {} };
  }
  let root = null, opfsName = null;
  try {
    root = await navigator.storage.getDirectory();
    opfsName = `_nasscad_step_buf_${Date.now()}_${_stepBufSeq++}.tmp`;
    const fh = await root.getFileHandle(opfsName, { create: true });
    const writable = await fh.createWritable();
    const reader = file.stream().getReader();
    try {
      while(true){
        const { done, value } = await reader.read();
        if(done) break;
        await writable.write(value);
      }
    } finally { await writable.close(); }

    // Relecture par fenêtres → concat latin1 progressif. Blob.slice() est paresseux (ne
    // lit rien tant qu'on n'appelle pas .arrayBuffer() dessus) : chaque itération ne
    // matérialise QUE sa fenêtre, jamais le fichier tampon entier d'un coup.
    const stagedFile = await fh.getFile();
    const total = stagedFile.size;
    const parts = [];
    for(let off = 0; off < total; off += _STEP_BUF_WINDOW){
      const end = Math.min(off + _STEP_BUF_WINDOW, total);
      const winBuf = await stagedFile.slice(off, end).arrayBuffer();
      parts.push(_bytesToLatin1Str(new Uint8Array(winBuf)));
      await _breathe(); // gros fichier = beaucoup de fenêtres, ne pas geler l'UI pendant la relecture
    }
    const text = parts.length === 1 ? parts[0] : parts.join('');
    const cleanup = async () => { try { await root.removeEntry(opfsName); } catch(e){ /* déjà purgé, sans conséquence */ } };
    return { text, cleanup };
  } catch(e){
    nasLog('WARN', `STEP scratch buffer (OPFS) failed (${e.message}) — falling back to 100% RAM`);
    if(root && opfsName){ try { await root.removeEntry(opfsName); } catch(_e){ /* rien à purger */ } }
    const buffer = await file.arrayBuffer();
    return { text: _bytesToLatin1Str(new Uint8Array(buffer)), cleanup: async () => {} };
  }
}

// ═══ STEP Turbo — découpeur EXACT (squelette d'assemblage + géométrie répartie) ═══
// [29/09] Remplace stepSliceBySize pour le Turbo. Principe : CHAQUE tranche est
// un STEP complet qui porte TOUTE la structure du fichier — produits, NAUO,
// placements (CDSR / RRWT / ITEM_DEFINED_TRANSFORMATION), MAPPED_ITEM, unités,
// contextes — mais la géométrie d'une partie seulement des pièces. Dans une
// tranche, une pièce dont la géométrie est ailleurs garde sa représentation
// (tout ce qui la référence reste valide) ; ses items géométriques y sont
// remplacés par les 8 coins de sa boîte englobante (GEOMETRIC_SET de points) :
// OCCT la place comme les autres mais n'en tire aucun maillage. Chaque instance
// de chaque pièce sort donc exactement UNE fois, dans la tranche qui porte sa
// géométrie, placée par OCCT lui-même avec toute la chaîne d'assemblage.
//
// Pourquoi les coins : occt-import-js règle la finesse du maillage sur la boîte
// englobante de chaque racine (0,5 % de sa taille). Une tranche qui ne porterait
// que quelques petites pièces serait maillée jusqu'à 35 fois plus fin qu'un
// import entier (mesuré sur Stealthburner). Avec les coins de toutes les autres
// pièces à leur place, chaque racine garde la taille de tout le modèle : la
// finesse ne dépend plus du découpage. Mesuré le 29/09 : as1-oc-214, as1_pe_203,
// Rocky_House… maillage identique, triangle pour triangle, à l'import entier.
//
// Ce que faisait l'ancien découpeur, mesuré le 29/09 sur Stealthburner_CW2
// (26,7 Mo, 198 corps, lu par le même occt-import-js) avec des tranches de 8 Mo :
// 684 corps au lieu de 198 — des pièces sorties sans leurs liens d'assemblage,
// donc en double à leur position locale, et des tranches qui embarquaient
// presque tout le fichier. La déduplication par boîte englobante ne pouvait
// pas rattraper ça : chaque tranche était en plus recentrée séparément.
//
// Vocabulaire :
//   représentation  = SHAPE_REPRESENTATION et sous-types (ADVANCED_BREP_…,
//                     TESSELLATED_…) ; items = son 2e paramètre ;
//   graine          = item géométrique d'une représentation (solide, coque,
//                     GEOMETRIC_SET, TESSELLATED_SOLID…) — tout sauf placements
//                     (AXIS2_PLACEMENT_*) et MAPPED_ITEM, qui sont de la structure ;
//   unité           = représentations d'une même pièce, lues ensemble : même
//                     produit, SHAPE_REPRESENTATION_RELATIONSHIP simple, graine
//                     ou topologie partagée (faces d'un SHAPE_ASPECT…), MAPPED_ITEM
//                     vers une représentation sans produit ;
//   squelette       = fermeture de la structure (produits, liens, représentations
//                     SANS leurs graines) : présente dans toutes les tranches ;
//   annexes         = le reste (styles, couleurs, calques, PMI, propriétés) :
//                     pris dans une tranche si tout ce qu'ils visent y est, avec
//                     leurs listes filtrées (MDGPR, calques) — sinon laissés.
//
// Les tranches sont produites À LA DEMANDE (emitSeeds) : on ne garde en mémoire
// que celles en cours de lecture, et une tranche que le lecteur WASM n'avale pas
// (mémoire) peut être redécoupée sans rien relire du disque. Le plan (quelle
// graine dans quelle tranche) ne dépend que du fichier.
//
// Retour : { info, plan:[{seeds, units, bytes}…], emitSeeds(graines) → texte STEP,
//            unitLabel(u), unitsOfSeeds(graines), seedUnit(s), unitSplittable(u), release() }
function stepSliceAssembly(text, maxChunkBytes, opts){
  opts = opts || {};
  const N = text.length;
  const isWs = c => c === 32 || c === 10 || c === 13 || c === 9;
  const isKw = c => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 95;
  const isDigit = c => c >= 48 && c <= 57;
  const skipComment = k => { const e = text.indexOf('*/', k + 2); return e < 0 ? N : e + 2; };   // k sur '/*' → après '*/'

  // ── 1. Section DATA (accepte « DATA; », « DATA(…); », CRLF, commentaires) ──
  function findData(from){
    let i = from, inStr = false;
    while(i < N){
      const c = text.charCodeAt(i);
      if(inStr){ if(c === 39) inStr = false; i++; continue; }
      if(c === 39){ inStr = true; i++; continue; }
      if(c === 47 && text.charCodeAt(i + 1) === 42){ i = skipComment(i); continue; }
      if(c === 68 && text.startsWith('DATA', i) && !(i > 0 && (isKw(text.charCodeAt(i - 1)) || text.charCodeAt(i - 1) === 45))){
        let j = i + 4; while(j < N && isWs(text.charCodeAt(j))) j++;
        const q = text.charCodeAt(j);
        if(q === 59 || q === 40){
          let d = 0, s = false;
          for(; j < N; j++){
            const ch = text.charCodeAt(j);
            if(s){ if(ch === 39) s = false; continue; }
            if(ch === 39){ s = true; continue; }
            if(ch === 40) d++; else if(ch === 41) d--; else if(ch === 59 && d <= 0) break;
          }
          return j + 1;
        }
      }
      i++;
    }
    return -1;
  }
  const data0 = findData(0);
  if(data0 < 0) throw new Error('DATA section not found — invalid STEP file?');
  const headerBlock = text.slice(0, data0);

  // ── 2. Lecture des entités : bornes, type, références ──
  // rList[k] : 0 = référence scalaire ; sinon n° (1..255) de la liste qui la
  // contient — une liste filtrée ne doit jamais se retrouver vide.
  function growI32(a){ const b = new Int32Array(a.length * 2); b.set(a); return b; }
  function growU8(a, len){ const b = new Uint8Array(len); b.set(a); return b; }
  let cap = Math.max(1024, (N / 60) | 0);
  let eId = new Int32Array(cap), eRec = new Int32Array(cap), eEnd = new Int32Array(cap),
      eBody = new Int32Array(cap), eType = new Int32Array(cap), eRef0 = new Int32Array(cap + 1);
  let rId = new Int32Array(cap * 3), rList = new Uint8Array(cap * 3);
  const typeCode = new Map(), typeNames = [];
  const complexParts = [];               // eType = -(k+1) → complexParts[k] = [codes]
  const intern = s => { let c = typeCode.get(s); if(c === undefined){ c = typeNames.length; typeNames.push(s); typeCode.set(s, c); } return c; };
  const listStack = [];
  let n = 0, nr = 0, maxId = 0;
  let i = data0;
  scan:
  while(i < N){
    const c = text.charCodeAt(i);
    if(isWs(c)){ i++; continue; }
    if(c === 47 && text.charCodeAt(i + 1) === 42){ i = skipComment(i); continue; }
    if(c === 69 && text.startsWith('ENDSEC', i)){          // fin de section : une autre section DATA peut suivre (Part 21 éd. 3)
      const nx = findData(i + 6);
      if(nx < 0) break scan;
      i = nx; continue;
    }
    if(c !== 35){ i++; continue; }
    const rec = i;
    let j = i + 1, id = 0;
    while(j < N && isDigit(text.charCodeAt(j))){ id = id * 10 + (text.charCodeAt(j) - 48); j++; }
    if(j === i + 1 || id > 2147483000){ i = j; continue; }
    for(;;){ const q = text.charCodeAt(j); if(isWs(q)){ j++; continue; } if(q === 47 && text.charCodeAt(j + 1) === 42){ j = skipComment(j); continue; } break; }
    if(text.charCodeAt(j) !== 61){ i = j; continue; }
    j++;
    for(;;){ const q = text.charCodeAt(j); if(isWs(q)){ j++; continue; } if(q === 47 && text.charCodeAt(j + 1) === 42){ j = skipComment(j); continue; } break; }
    const body = j;
    const complex = text.charCodeAt(j) === 40;
    const base = complex ? 2 : 1;
    let tcode;
    if(!complex){
      let k = j; while(k < N && isKw(text.charCodeAt(k))) k++;
      tcode = intern(text.slice(j, k).toUpperCase());
    }
    const parts = complex ? [] : null;
    let depth = 0, k = j, listN = 0;
    listStack.length = 0;
    if(n === eId.length){ eId = growI32(eId); eRec = growI32(eRec); eEnd = growI32(eEnd); eBody = growI32(eBody); eType = growI32(eType); eRef0 = growI32(eRef0); }
    eRef0[n] = nr;
    for(; k < N; k++){
      const q = text.charCodeAt(k);
      if(q === 39){ k = text.indexOf("'", k + 1); if(k < 0){ k = N; break; } continue; }    // chaîne ('' = deux chaînes accolées : même résultat)
      if(q === 34){ k = text.indexOf('"', k + 1); if(k < 0){ k = N; break; } continue; }    // binaire "…"
      if(q === 47 && text.charCodeAt(k + 1) === 42){ k = skipComment(k) - 1; continue; }
      if(q === 40){ depth++; if(depth > base){ listN++; listStack.push(listN > 255 ? 255 : listN); } continue; }
      if(q === 41){ if(depth > base) listStack.pop(); depth--; continue; }
      if(q === 59 && depth <= 0) break;
      if(q === 35 && isDigit(text.charCodeAt(k + 1))){
        let v = 0, m = k + 1;
        while(m < N && isDigit(text.charCodeAt(m))){ v = v * 10 + (text.charCodeAt(m) - 48); m++; }
        if(nr === rId.length){ rId = growI32(rId); rList = growU8(rList, rId.length); }
        rId[nr] = v; rList[nr] = depth > base ? listStack[listStack.length - 1] : 0; nr++;
        k = m - 1; continue;
      }
      if(complex && depth === 1 && isKw(q) && !isDigit(q)){
        let m = k; while(m < N && isKw(text.charCodeAt(m))) m++;
        parts.push(intern(text.slice(k, m).toUpperCase()));
        k = m - 1; continue;
      }
    }
    if(k >= N) break;                                       // entité tronquée en fin de fichier : ignorée
    eId[n] = id; eRec[n] = rec; eEnd[n] = k + 1; eBody[n] = body;
    if(complex){ eType[n] = -(complexParts.length + 1); complexParts.push(parts); } else eType[n] = tcode;
    if(id > maxId) maxId = id;
    n++;
    i = k + 1;
  }
  eRef0[n] = nr;
  if(!n) throw new Error('No entity found in DATA section');

  // ── 3. #id → indice ; références résolues (‑1 = référence pendante d'origine) ──
  const dense = maxId <= 8 * n + 1000000;
  const idx = dense ? new Int32Array(maxId + 1).fill(-1) : new Map();
  for(let e = 0; e < n; e++){ if(dense) idx[eId[e]] = e; else idx.set(eId[e], e); }
  const ixOf = v => dense ? (v <= maxId ? idx[v] : -1) : (idx.has(v) ? idx.get(v) : -1);
  const rTo = new Int32Array(nr);
  for(let k = 0; k < nr; k++) rTo[k] = ixOf(rId[k]);
  rId = null;

  // ── 4. Familles de types ──
  const nameOf = e => eType[e] >= 0 ? typeNames[eType[e]] : '(' + complexParts[-eType[e] - 1].map(c => typeNames[c]).join(' ') + ')';
  const hasPart = (e, name) => {
    const t = eType[e];
    if(t >= 0) return typeNames[t] === name;
    const c = typeCode.get(name); return c !== undefined && complexParts[-t - 1].indexOf(c) >= 0;
  };
  const PASSIVE = ['CARTESIAN_POINT', 'DIRECTION', 'VECTOR', 'AXIS1_PLACEMENT', 'AXIS2_PLACEMENT_2D', 'AXIS2_PLACEMENT_3D',
    'CARTESIAN_TRANSFORMATION_OPERATOR', 'CARTESIAN_TRANSFORMATION_OPERATOR_3D'];
  const STRUCT_ITEM = ['AXIS2_PLACEMENT_3D', 'AXIS2_PLACEMENT_2D', 'AXIS1_PLACEMENT', 'MAPPED_ITEM',
    'DESCRIPTIVE_REPRESENTATION_ITEM', 'MEASURE_REPRESENTATION_ITEM', 'VALUE_REPRESENTATION_ITEM'];
  const PD_TYPES = ['PRODUCT_DEFINITION', 'PRODUCT_DEFINITION_WITH_ASSOCIATED_DOCUMENTS'];
  const SK_ROOT = ['PRODUCT', 'PRODUCT_DEFINITION_FORMATION', 'PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE',
    'PRODUCT_DEFINITION', 'PRODUCT_DEFINITION_WITH_ASSOCIATED_DOCUMENTS', 'PRODUCT_DEFINITION_SHAPE',
    'SHAPE_DEFINITION_REPRESENTATION', 'CONTEXT_DEPENDENT_SHAPE_REPRESENTATION',
    'NEXT_ASSEMBLY_USAGE_OCCURRENCE', 'ASSEMBLY_COMPONENT_USAGE', 'PRODUCT_DEFINITION_USAGE', 'SPECIFIED_HIGHER_USAGE_OCCURRENCE',
    'PROMISSORY_USAGE_OCCURRENCE', 'QUANTIFIED_ASSEMBLY_COMPONENT_USAGE',
    'SHAPE_REPRESENTATION_RELATIONSHIP', 'REPRESENTATION_RELATIONSHIP', 'REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION',
    'ITEM_DEFINED_TRANSFORMATION', 'MAPPED_ITEM', 'REPRESENTATION_MAP',
    'PRODUCT_RELATED_PRODUCT_CATEGORY', 'PRODUCT_CATEGORY', 'PRODUCT_CATEGORY_RELATIONSHIP',
    'APPLICATION_PROTOCOL_DEFINITION', 'APPLICATION_CONTEXT', 'PRODUCT_CONTEXT', 'PRODUCT_DEFINITION_CONTEXT',
    'MECHANICAL_CONTEXT', 'DESIGN_CONTEXT'];
  // Topologie : partagée entre deux représentations, elle les lie (une face d'un
  // SHAPE_ASPECT est aussi une face du solide ; lues séparément, elle sortirait deux fois).
  const TOPO = ['MANIFOLD_SOLID_BREP', 'BREP_WITH_VOIDS', 'FACETED_BREP', 'CLOSED_SHELL', 'OPEN_SHELL', 'ORIENTED_CLOSED_SHELL',
    'ORIENTED_OPEN_SHELL', 'ADVANCED_FACE', 'FACE_SURFACE', 'FACE', 'ORIENTED_FACE', 'SUBFACE', 'FACE_BOUND', 'FACE_OUTER_BOUND',
    'EDGE_LOOP', 'POLY_LOOP', 'VERTEX_LOOP', 'ORIENTED_EDGE', 'EDGE_CURVE', 'SUBEDGE', 'VERTEX_POINT', 'CONNECTED_FACE_SET',
    'SHELL_BASED_SURFACE_MODEL', 'FACE_BASED_SURFACE_MODEL'];
  const SOLID_SEED = ['MANIFOLD_SOLID_BREP', 'BREP_WITH_VOIDS'];
  // Boîte d'une pièce = ses SOMMETS (et points de polylignes / polyboucles) :
  // des points qui sont sur la géométrie. Ni pôles de B-spline ni cercles
  // complets : sur Stealthburner, ils donnaient des boîtes de 13 m pour des
  // pièces de 10 cm (arcs de très grand rayon, pôles lointains).
  const BOX_PARENT = ['VERTEX_POINT', 'POLYLINE', 'POLY_LOOP'];
  const codeSet = S => { const a = new Uint8Array(typeNames.length); for(const s of S){ const c = typeCode.get(s); if(c !== undefined) a[c] = 1; } return a; };
  const cPassive = codeSet(PASSIVE), cStruct = codeSet(STRUCT_ITEM), cPD = codeSet(PD_TYPES), cSK = codeSet(SK_ROOT),
        cTopo = codeSet(TOPO), cSolid = codeSet(SOLID_SEED), cBoxP = codeSet(BOX_PARENT);
  const cPoint = typeCode.get('CARTESIAN_POINT');
  const anyPart = (e, cs) => { const t = eType[e]; if(t >= 0) return cs[t] === 1; for(const c of complexParts[-t - 1]) if(cs[c]) return true; return false; };
  const isRepCode = new Uint8Array(typeNames.length);
  for(let c = 0; c < typeNames.length; c++){
    const s = typeNames[c];
    if(s.endsWith('SHAPE_REPRESENTATION') && s !== 'CONTEXT_DEPENDENT_SHAPE_REPRESENTATION') isRepCode[c] = 1;
  }
  const cREPRESENTATION = typeCode.get('REPRESENTATION');
  const isRepEntity = e => {
    const t = eType[e];
    if(t >= 0) return isRepCode[t] === 1;
    const ps = complexParts[-t - 1];
    if(cREPRESENTATION === undefined || ps.indexOf(cREPRESENTATION) < 0) return false;
    for(const c of ps) if(isRepCode[c]) return true;
    return false;
  };
  const isStructItem = e => anyPart(e, cStruct);
  const isPassive = e => anyPart(e, cPassive);
  const refs = e => { const a = []; for(let k = eRef0[e]; k < eRef0[e + 1]; k++) a.push(rTo[k]); return a; };

  // Items d'une représentation = références directes du 2e paramètre de
  // REPRESENTATION (simple : TYPE('n',(items),ctx) ; complexe : partiel REPRESENTATION).
  function repItems(e){
    const b = eBody[e], end = eEnd[e] - 1;
    const complex = eType[e] < 0;
    let depth = 0, pIndex = 0, inRepPartial = !complex, listDepth = -1;
    const out = [], partDepth = complex ? 2 : 1;
    for(let k = b; k < end; k++){
      const q = text.charCodeAt(k);
      if(q === 39){ k = text.indexOf("'", k + 1); if(k < 0) break; continue; }
      if(q === 34){ k = text.indexOf('"', k + 1); if(k < 0) break; continue; }
      if(q === 47 && text.charCodeAt(k + 1) === 42){ k = skipComment(k) - 1; continue; }
      if(complex && depth === 1 && isKw(q) && !isDigit(q)){
        let m = k; while(m < end && isKw(text.charCodeAt(m))) m++;
        inRepPartial = text.slice(k, m).toUpperCase() === 'REPRESENTATION'; pIndex = 0;
        k = m - 1; continue;
      }
      if(q === 40){ depth++; if(inRepPartial && depth === partDepth + 1 && pIndex === 1) listDepth = depth; continue; }
      if(q === 41){ if(depth === listDepth) listDepth = -1; depth--; continue; }
      if(q === 44 && inRepPartial && depth === partDepth){ pIndex++; continue; }
      if(q === 35 && listDepth > 0 && depth === listDepth){
        let v = 0, m = k + 1; while(m < end && isDigit(text.charCodeAt(m))){ v = v * 10 + (text.charCodeAt(m) - 48); m++; }
        const t = ixOf(v);
        if(t >= 0) out.push(t);
        k = m - 1;
      }
    }
    return out;
  }
  // Nombres d'une entité (coordonnées d'un point, rayon d'un cercle…) : tous les
  // réels du corps, hors chaînes, dans l'ordre.
  function numbersOf(e){
    const b = eBody[e], end = eEnd[e] - 1, out = [];
    for(let k = b; k < end; k++){
      const q = text.charCodeAt(k);
      if(q === 39){ k = text.indexOf("'", k + 1); if(k < 0) break; continue; }
      if(q === 35){ k++; while(k < end && isDigit(text.charCodeAt(k))) k++; k--; continue; }
      if(isDigit(q) || ((q === 45 || q === 43 || q === 46) && isDigit(text.charCodeAt(k + 1)))){
        let m = k + 1;
        while(m < end){ const x = text.charCodeAt(m); if(isDigit(x) || x === 46 || x === 69 || x === 101 || ((x === 45 || x === 43) && (text.charCodeAt(m - 1) | 32) === 101)) m++; else break; }
        out.push(parseFloat(text.slice(k, m)));
        k = m - 1;
      } else if(isKw(q)){ while(k < end && isKw(text.charCodeAt(k))) k++; k--; }   // mot-clé (évite de lire des chiffres dans un nom de type)
    }
    return out;
  }

  // ── 5. Représentations, graines, unités (union-find) ──
  const repOrd = new Int32Array(n).fill(-1);      // entité → n° de représentation
  const reps = [];
  for(let e = 0; e < n; e++) if(isRepEntity(e)){ repOrd[e] = reps.length; reps.push(e); }
  const R = reps.length;
  const repSeeds = new Array(R), repItemsN = new Int32Array(R);
  const isSeed = new Uint8Array(n);
  for(let r = 0; r < R; r++){
    const items = repItems(reps[r]); const seeds = [];
    for(const it of items) if(!isStructItem(it)){ seeds.push(it); isSeed[it] = 1; }
    repSeeds[r] = seeds; repItemsN[r] = items.length;
  }
  const uf = new Int32Array(R); for(let r = 0; r < R; r++) uf[r] = r;
  const find = r => { while(uf[r] !== r){ uf[r] = uf[uf[r]]; r = uf[r]; } return r; };
  const unite = (a, b) => { a = find(a); b = find(b); if(a !== b) uf[b] = a; };
  const repProduct = new Int32Array(R).fill(-1);
  const pdFirstRep = new Map();
  const cSDR = typeCode.get('SHAPE_DEFINITION_REPRESENTATION'), cPDS = typeCode.get('PRODUCT_DEFINITION_SHAPE');
  const cRR = typeCode.get('REPRESENTATION_RELATIONSHIP'), cSRR = typeCode.get('SHAPE_REPRESENTATION_RELATIONSHIP');
  for(let e = 0; e < n; e++){
    const t = eType[e];
    if(t >= 0 && t === cSDR){                                       // SDR(définition, représentation)
      const [pds, rep] = refs(e);
      if(rep >= 0 && repOrd[rep] >= 0 && pds >= 0 && eType[pds] === cPDS){
        const pd = refs(pds)[0];
        if(pd >= 0 && anyPart(pd, cPD)){
          repProduct[repOrd[rep]] = pd;
          const f = pdFirstRep.get(pd);
          if(f === undefined) pdFirstRep.set(pd, repOrd[rep]); else unite(f, repOrd[rep]);
        }
      }
    } else {
      const plainRR = (t >= 0 && (t === cSRR || t === cRR)) ||
        (t < 0 && (hasPart(e, 'REPRESENTATION_RELATIONSHIP') || hasPart(e, 'SHAPE_REPRESENTATION_RELATIONSHIP')) && !hasPart(e, 'REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION'));
      if(plainRR){                                                  // même pièce, autre représentation
        const [a, b] = refs(e);
        if(a >= 0 && b >= 0 && repOrd[a] >= 0 && repOrd[b] >= 0) unite(repOrd[a], repOrd[b]);
      }
    }
  }
  // Une même graine listée par deux représentations → même unité. Cas réel
  // (Pro/E, as1_pe_203) : le solide est item de l'ADVANCED_BREP_… de la pièce
  // ET d'une SHAPE_REPRESENTATION rattachée à un SHAPE_ASPECT du produit. Dans
  // un import entier, OCCT ne le sort qu'une fois (l'entité est déjà
  // transférée) ; réparties sur deux tranches, les deux représentations le
  // sortaient chacune — un doublon exact, mesuré avant ce garde-fou.
  const seedRep = new Int32Array(n).fill(-1);
  for(let r = 0; r < R; r++) for(const s of repSeeds[r]){ if(seedRep[s] < 0) seedRep[s] = r; else unite(seedRep[s], r); }
  // MAPPED_ITEM vers une représentation SANS produit : elle fait partie de la
  // forme de la pièce hôte (un seul maillage pour OCCT) → même unité.
  const classHasProduct = new Uint8Array(R);
  for(let r = 0; r < R; r++) if(repProduct[r] >= 0) classHasProduct[find(r)] = 1;
  for(let r = 0; r < R; r++){
    for(const it of refs(reps[r])){
      if(it < 0 || !hasPart(it, 'MAPPED_ITEM')) continue;
      const src = refs(it)[0];
      if(src < 0 || !hasPart(src, 'REPRESENTATION_MAP')) continue;
      const mapped = refs(src)[1];
      if(mapped >= 0 && repOrd[mapped] >= 0 && !classHasProduct[find(repOrd[mapped])]) unite(r, repOrd[mapped]);
    }
  }
  // Topologie partagée (faces, arêtes, coques…) entre représentations de
  // classes différentes → même unité. Parcours des fermetures par classe.
  const stack = [];
  {
    const owner = new Int32Array(n).fill(-1), seen = new Int32Array(n);
    let tag = 0;
    const byClass = new Map();
    for(let r = 0; r < R; r++) if(repSeeds[r].length){ const c = find(r); if(!byClass.has(c)) byClass.set(c, []); byClass.get(c).push(r); }
    for(const [c, rs] of byClass){
      tag++;
      for(const r of rs) for(const s of repSeeds[r]) stack.push(s);
      while(stack.length){
        const e = stack.pop();
        if(e < 0 || seen[e] === tag) continue;
        seen[e] = tag;
        if(anyPart(e, cTopo)){
          if(owner[e] < 0) owner[e] = c; else if(find(owner[e]) !== find(c)) unite(owner[e], c);
        }
        for(let k = eRef0[e]; k < eRef0[e + 1]; k++){ const t = rTo[k]; if(t >= 0 && seen[t] !== tag) stack.push(t); }
      }
    }
  }
  const unitOfClass = new Map(), units = [];               // unité = classe portant ≥ 1 graine
  for(let r = 0; r < R; r++){
    if(!repSeeds[r].length) continue;
    const c = find(r);
    let u = unitOfClass.get(c);
    if(u === undefined){ u = units.length; unitOfClass.set(c, u); units.push({ reps: [], seeds: [], bytes: 0, first: reps[r] }); }
    units[u].reps.push(r); for(const s of repSeeds[r]) units[u].seeds.push(s);
  }
  if(!units.length) throw new Error('No SHAPE_REPRESENTATION with geometry found — non-standard file?');
  // Produit de chaque unité : porté par N'IMPORTE quelle représentation de sa
  // classe — souvent la SHAPE_REPRESENTATION sans géométrie, reliée par SRR à
  // l'ADVANCED_BREP_… qui porte les solides (SolidWorks, Inventor, Creo…).
  const classPD = new Int32Array(R).fill(-1);
  for(let r = 0; r < R; r++) if(repProduct[r] >= 0 && classPD[find(r)] < 0) classPD[find(r)] = repProduct[r];
  const seedUnit = new Int32Array(n).fill(-1);
  units.forEach((U, u) => {
    U.pd = classPD[find(U.reps[0])];
    const seen = new Set(), uniq = [];
    for(const s of U.seeds) if(!seen.has(s)){ seen.add(s); uniq.push(s); }
    U.seeds = uniq;
    for(const s of uniq) seedUnit[s] = u;
    // Découpable entre graines : une seule représentation, rien que des solides.
    // Le lecteur sort alors un maillage par solide, qu'ils soient lus ensemble
    // ou non. Des faces, coques ou courbes en items, ou plusieurs représentations
    // (MAPPED_ITEM, SHAPE_ASPECT…), changeraient le résultat si on les séparait.
    U.splittable = U.reps.length === 1 && uniq.length >= 4 && uniq.every(s => anyPart(s, cSolid));
  });
  const repUnit = new Int32Array(R).fill(-1);
  units.forEach((U, ui) => { for(const r of U.reps) repUnit[r] = ui; });

  // ── 6. Fermetures géométriques : taille des unités, propriétaire, boîte de chaque représentation ──
  const gcOwner = new Int32Array(n);              // 0 = hors géométrie, u+1 = une unité, -1 = partagée
  const stampU = new Int32Array(n), stampR = new Int32Array(n);
  const repBox = new Array(R).fill(null);
  const addPt = (bx, x, y, z) => {
    if(!(isFinite(x) && isFinite(y) && isFinite(z))) return;
    if(x < bx[0]) bx[0] = x; if(y < bx[1]) bx[1] = y; if(z < bx[2]) bx[2] = z;
    if(x > bx[3]) bx[3] = x; if(y > bx[4]) bx[4] = y; if(z > bx[5]) bx[5] = z;
  };
  const pointXYZ = e => { if(e < 0 || eType[e] !== cPoint) return null; const v = numbersOf(e); return v.length >= 3 ? v : null; };
  for(let u = 0; u < units.length; u++){
    const U = units[u], tagU = u + 1; let bytes = 0;
    for(const r of U.reps){
      const tagR = r + 1, bx = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for(const s of repSeeds[r]) stack.push(s);
      while(stack.length){
        const e = stack.pop();
        if(e < 0 || stampR[e] === tagR) continue;
        stampR[e] = tagR;
        if(stampU[e] !== tagU){
          stampU[e] = tagU; bytes += eEnd[e] - eRec[e] + 1;
          gcOwner[e] = gcOwner[e] === 0 ? tagU : (gcOwner[e] === tagU ? tagU : -1);
        }
        if(anyPart(e, cBoxP)){
          for(let k = eRef0[e]; k < eRef0[e + 1]; k++){ const p = pointXYZ(rTo[k]); if(p) addPt(bx, p[0], p[1], p[2]); }
        }
        for(let k = eRef0[e]; k < eRef0[e + 1]; k++){ const t = rTo[k]; if(t >= 0 && stampR[t] !== tagR) stack.push(t); }
      }
      if(bx[0] <= bx[3]) repBox[r] = bx;
    }
    U.bytes = bytes;
  }

  // ── 7. Squelette : fermeture de la structure, graines coupées ──
  const inSK = new Uint8Array(n);
  const cutTag = new Int32Array(n);
  for(let e = 0; e < n; e++){
    if(repOrd[e] >= 0 || anyPart(e, cSK)) stack.push(e);
  }
  let skBytes = 0; const skList = [];
  while(stack.length){
    const e = stack.pop();
    if(e < 0 || inSK[e]) continue;
    inSK[e] = 1; skBytes += eEnd[e] - eRec[e] + 1; skList.push(e);
    const r = repOrd[e];
    if(r >= 0) for(const s of repSeeds[r]) cutTag[s] = e + 1;
    for(let k = eRef0[e]; k < eRef0[e + 1]; k++){
      const t = rTo[k];
      if(t < 0 || inSK[t]) continue;
      if(r >= 0 && cutTag[t] === e + 1) continue;             // graine de CETTE représentation : pas dans le squelette
      stack.push(t);
    }
  }
  skList.sort((a, b) => a - b);

  // ── 8. Annexes (ni squelette ni géométrie) : racines = entités jamais référencées ──
  const indeg = new Int32Array(n);
  for(let k = 0; k < nr; k++){ const t = rTo[k]; if(t >= 0) indeg[t]++; }
  const otherTop = [];
  for(let e = 0; e < n; e++) if(!inSK[e] && gcOwner[e] === 0 && indeg[e] === 0) otherTop.push(e);

  // ── 9. Plan : quelles graines dans quelle tranche ──
  // Une unité découpable (cf. plus haut) qui dépasse 1,5 × la taille visée est
  // répartie PAR SOLIDES, au moins deux par morceau : une pièce multi-solide
  // est lue comme un composé (un maillage par solide, sans nom propre) ; un
  // solide SEUL prendrait le nom et la couleur de la pièce — mesuré sur
  // Scania-8x4, d'où cette règle. Répartition LPT : le plus gros morceau
  // d'abord, dans la tranche la moins chargée.
  const total = units.reduce((s, u) => s + u.bytes, 0);
  const capBytes = Math.max(maxChunkBytes - skBytes, maxChunkBytes / 2, opts.floorBytes != null ? opts.floorBytes : 256 * 1024);
  const splitAbove = opts.splitAbove != null ? opts.splitAbove : capBytes * 1.5;
  const items = [];
  let sTag = 0;
  const stampS = new Int32Array(n);
  const seedBytes = s => {                       // fermeture d'une seule graine
    const tag = ++sTag; let b = 0;
    stack.push(s);
    while(stack.length){
      const e = stack.pop();
      if(e < 0 || stampS[e] === tag) continue;
      stampS[e] = tag; b += eEnd[e] - eRec[e] + 1;
      for(let k = eRef0[e]; k < eRef0[e + 1]; k++){ const t = rTo[k]; if(t >= 0 && stampS[t] !== tag) stack.push(t); }
    }
    return b;
  };
  units.forEach(U => {
    if(U.bytes <= splitAbove || !U.splittable || opts.noSeedSplit){ items.push({ seeds: U.seeds, bytes: U.bytes, first: U.first }); return; }
    const groups = [];
    let cur = [], curB = 0;
    for(const s of U.seeds){
      const b = seedBytes(s);
      if(cur.length >= 2 && curB + b > capBytes){ groups.push({ seeds: cur, bytes: curB }); cur = []; curB = 0; }
      cur.push(s); curB += b;
    }
    if(cur.length){
      const g = groups.length ? groups[groups.length - 1] : null;
      if(cur.length < 2 && g && g.seeds.length >= 3){          // un solide du morceau précédent lui tient compagnie
        const s = g.seeds.pop(), b = seedBytes(s); g.bytes -= b; cur.unshift(s); curB += b;
        groups.push({ seeds: cur, bytes: curB });
      } else if(cur.length < 2 && g){ g.seeds.push(...cur); g.bytes += curB; }
      else groups.push({ seeds: cur, bytes: curB });
    }
    for(const g of groups) items.push({ seeds: g.seeds, bytes: g.bytes, first: g.seeds[0] });
  });
  const itemsTotal = items.reduce((s, it) => s + it.bytes, 0);
  let K = Math.max(1, Math.ceil(itemsTotal / capBytes));
  if(opts.maxChunks) K = Math.min(K, opts.maxChunks);
  K = Math.min(K, items.length);
  const bins = Array.from({ length: K }, () => ({ items: [], bytes: 0 }));
  const order = items.map((it, j) => j).sort((a, b) => items[b].bytes - items[a].bytes || items[a].first - items[b].first);
  for(const j of order){
    let best = 0; for(let b = 1; b < K; b++) if(bins[b].bytes < bins[best].bytes) best = b;
    bins[best].items.push(j); bins[best].bytes += items[j].bytes;
  }
  const binsUsed = bins.filter(b => b.items.length);

  // ── 10. Réécriture d'un corps : filtre des références dans les agrégats ──
  // decide(cible, estAgrégat) → null (retirer), true (garder) ou une chaîne (remplacer).
  function rewrite(e, decide){
    const s = text, end = eEnd[e] - 1;
    const complex = eType[e] < 0, base = complex ? 2 : 1;
    let k = eBody[e];
    const skipWs = () => { for(;;){ const q = s.charCodeAt(k); if(isWs(q)){ k++; continue; } if(q === 47 && s.charCodeAt(k + 1) === 42){ k = skipComment(k); continue; } return; } };
    function list(depth){                     // s[k] === '('
      k++; const parts = [];
      for(;;){
        skipWs();
        if(k >= end) break;
        const q = s.charCodeAt(k);
        if(q === 41){ k++; break; }
        if(q === 44){ k++; continue; }
        let el;
        if(q === 40) el = list(depth + 1);
        else if(q === 35){
          let m = k + 1, v = 0; while(m < end && isDigit(s.charCodeAt(m))){ v = v * 10 + (s.charCodeAt(m) - 48); m++; }
          const t = ixOf(v);
          const d = t >= 0 ? decide(t, depth > base) : true;
          el = d === null ? null : (d === true ? s.slice(k, m) : d);
          k = m;
        } else if(q === 39 || q === 34){
          const x = s.indexOf(q === 39 ? "'" : '"', k + 1); const m = x < 0 ? end : x + 1;
          el = s.slice(k, m); k = m;
          while(q === 39 && s.charCodeAt(k) === 39){ const y = s.indexOf("'", k + 1); const m2 = y < 0 ? end : y + 1; el += s.slice(k, m2); k = m2; }
        } else if(isKw(q) && !isDigit(q)){
          let m = k; while(m < end && isKw(s.charCodeAt(m))) m++;
          const kw = s.slice(k, m); k = m; skipWs();
          el = s.charCodeAt(k) === 40 ? kw + list(depth + 1) : kw;
        } else {
          let m = k;
          while(m < end){ const c = s.charCodeAt(m); if(c === 44 || c === 41 || (c === 47 && s.charCodeAt(m + 1) === 42)) break; m++; }
          el = s.slice(k, m).trim(); k = m;
        }
        if(el !== null) parts.push(el);
      }
      // Les partiels d'une entité complexe se suivent SANS virgule : (A(…) B(…))
      return '(' + parts.join(complex && depth === 1 ? ' ' : ',') + ')';
    }
    skipWs();
    let head = '';
    if(!complex){ let m = k; while(m < end && isKw(s.charCodeAt(m))) m++; head = s.slice(k, m); k = m; skipWs(); }
    return '#' + eId[e] + '=' + head + list(1) + ';';
  }

  // ── 11. Émission d'une tranche (à la demande) ──
  const mk = new Int32Array(n);            // mk[e] === stamp ⇔ e dans la tranche
  const seedSel = new Int32Array(n);       // seedSel[s] === stamp ⇔ graine retenue
  const mState = new Int32Array(n), mVal = new Uint8Array(n);   // mémo de disponibilité des annexes
  let stamp = 0;
  const PH_P = maxId + 1, PH_A = maxId + 2;   // placement neutre pour une liste d'items vidée sans boîte connue
  const real = v => { const x = v.toExponential(15).replace('e', 'E'); return x.indexOf('.') < 0 ? x.replace('E', '.E') : x; };
  const markClosure = root => {
    stack.push(root);
    while(stack.length){
      const e = stack.pop();
      if(e < 0 || mk[e] === stamp) continue;
      mk[e] = stamp;
      for(let k = eRef0[e]; k < eRef0[e + 1]; k++){ const t = rTo[k]; if(t >= 0 && mk[t] !== stamp) stack.push(t); }
    }
  };
  // disponibilité d'une cible dans la tranche courante
  function avail(t){
    if(inSK[t]) return true;
    if(gcOwner[t] !== 0) return mk[t] === stamp || isPassive(t);
    return availOther(t);
  }
  const listTot = new Uint16Array(256), listOk = new Uint16Array(256);
  function availOther(root){            // DFS itératif, mémo par tranche ; cycle = disponible
    if(mState[root] === stamp * 2) return mVal[root] === 1;
    const st = [root];
    while(st.length){
      const x = st[st.length - 1];
      if(mState[x] === stamp * 2){ st.pop(); continue; }
      if(mState[x] !== stamp * 2 - 1){                      // première visite : empiler les annexes non évaluées
        mState[x] = stamp * 2 - 1;
        for(let k = eRef0[x]; k < eRef0[x + 1]; k++){
          const t = rTo[k];
          if(t < 0 || inSK[t] || gcOwner[t] !== 0) continue;
          if(mState[t] !== stamp * 2 && mState[t] !== stamp * 2 - 1) st.push(t);
        }
        continue;
      }
      // enfants évalués : scalaires tous disponibles, chaque liste garde au moins un élément
      let ok = true; const touched = [];
      for(let k = eRef0[x]; k < eRef0[x + 1]; k++){
        const t = rTo[k]; if(t < 0) continue;
        const a = inSK[t] ? true : (gcOwner[t] !== 0 ? (mk[t] === stamp || isPassive(t)) : (mState[t] === stamp * 2 ? mVal[t] === 1 : true));
        const L = rList[k];
        if(L){ if(!listTot[L]) touched.push(L); listTot[L]++; if(a) listOk[L]++; }
        else if(!a){ ok = false; break; }
      }
      for(const L of touched){ if(ok && !listOk[L]) ok = false; listTot[L] = 0; listOk[L] = 0; }
      mState[x] = stamp * 2; mVal[x] = ok ? 1 : 0;
      st.pop();
    }
    return mVal[root] === 1;
  }
  const rewritten = new Map();
  function includeOther(root){
    const st = [root];
    while(st.length){
      const x = st.pop();
      if(mk[x] === stamp) continue;
      mk[x] = stamp;
      let drop = false;
      for(let k = eRef0[x]; k < eRef0[x + 1]; k++){
        const t = rTo[k]; if(t < 0) continue;
        if(rList[k] && !avail(t)){ drop = true; continue; }
        if(mk[t] === stamp) continue;
        if(inSK[t]) continue;
        if(gcOwner[t] !== 0) markClosure(t);              // cible passive (placement, point…) : incluse avec sa fermeture
        else st.push(t);
      }
      if(drop) rewritten.set(x, rewrite(x, (t, agg) => (agg && !avail(t)) ? null : true));
    }
  }
  function emitSeeds(seeds){
    stamp++;
    rewritten.clear();
    for(const s of seeds) seedSel[s] = stamp;
    for(const e of skList) mk[e] = stamp;
    for(const s of seeds) markClosure(s);
    const extra = [];
    let nextId = maxId + 3, needPH = false, proxies = 0;
    for(let r = 0; r < R; r++){
      const sd = repSeeds[r];
      if(!sd.length) continue;
      let nSel = 0; for(const s of sd) if(seedSel[s] === stamp) nSel++;
      if(nSel === sd.length) continue;                          // toute la géométrie de cette représentation est ici : intacte
      let first = true, repl = null;
      if(nSel === 0 && repBox[r]){
        // Pièce lue ailleurs : ses 8 coins, pour que la racine garde sa vraie
        // taille (même finesse de maillage que dans un import entier).
        const b = repBox[r], ids = [];
        for(let c = 0; c < 8; c++){
          const id = nextId++;
          extra.push(`#${id}=CARTESIAN_POINT('',(${real(c & 1 ? b[3] : b[0])},${real(c & 2 ? b[4] : b[1])},${real(c & 4 ? b[5] : b[2])}));`);
          ids.push('#' + id);
        }
        const gid = nextId++;
        extra.push(`#${gid}=GEOMETRIC_SET('',(${ids.join(',')}));`);
        repl = '#' + gid; proxies++;
      } else if(nSel === 0 && sd.length >= repItemsN[r]){
        repl = '#' + PH_A; needPH = true;                       // plus aucun item et pas de boîte : un placement neutre
      }
      rewritten.set(reps[r], rewrite(reps[r], t => {
        if(!isSeed[t] || seedSel[t] === stamp) return true;
        if(repl && first){ first = false; return repl; }
        return null;
      }));
    }
    for(const t of otherTop) if(avail(t)) includeOther(t);
    const out = [headerBlock];
    for(let e = 0; e < n; e++){
      if(mk[e] !== stamp) continue;
      const w = rewritten.get(e);
      out.push(w !== undefined ? w : text.slice(eRec[e], eEnd[e]));
    }
    if(needPH) out.push(`#${PH_P}=CARTESIAN_POINT('',(0.,0.,0.));`, `#${PH_A}=AXIS2_PLACEMENT_3D('',#${PH_P},$,$);`);
    for(const x of extra) out.push(x);
    out.push('ENDSEC;', 'END-ISO-10303-21;', '');
    rewritten.clear();
    emitSeeds.lastProxies = proxies;
    return out.join('\n');
  }

  // Nom lisible d'une unité (journal) : PRODUCT.name de sa pièce, sinon le nom de la représentation.
  function strParam(e, want){
    const b = eBody[e], end = eEnd[e] - 1, base = eType[e] < 0 ? 2 : 1;
    let depth = 0, p = 0;
    for(let k = b; k < end; k++){
      const q = text.charCodeAt(k);
      if(q === 39){
        let m = k + 1, s = '';
        for(;;){ const x = text.indexOf("'", m); if(x < 0) return null; s += text.slice(m, x); if(text.charCodeAt(x + 1) === 39){ s += "'"; m = x + 2; continue; } k = x; break; }
        if(depth === base && p === want) return s;
        continue;
      }
      if(q === 40) depth++; else if(q === 41) depth--; else if(q === 44 && depth === base) p++;
    }
    return null;
  }
  function unitLabel(u){
    const U = units[u];
    const pd = U.pd;
    if(pd >= 0){
      const pdf = refs(pd)[0], prod = pdf >= 0 ? refs(pdf)[0] : -1;
      if(prod >= 0){ const s = strParam(prod, 1) || strParam(prod, 0); if(s) return s; }
    }
    return strParam(reps[U.reps[0]], 0) || ('#' + eId[reps[U.reps[0]]]);
  }
  const plan = binsUsed.map(b => {
    const its = b.items.slice().sort((x, y) => items[x].first - items[y].first);
    const seeds = [], us = new Set();
    for(const j of its) for(const s of items[j].seeds){ seeds.push(s); us.add(seedUnit[s]); }
    return { seeds, units: Array.from(us).sort((x, y) => x - y), bytes: b.bytes };
  });
  const unitsOfSeeds = seeds => { const us = new Set(); for(const s of seeds) us.add(seedUnit[s]); return Array.from(us).sort((x, y) => x - y); };
  const info = { entities: n, reps: R, units: units.length, seeds: items.reduce((s, it) => s + it.seeds.length, 0),
    skeletonBytes: skBytes, geometryBytes: total, annexRoots: otherTop.length,
    boxes: repBox.filter(Boolean).length,
    chunks: plan.map(p => ({ units: p.units.length, seeds: p.seeds.length, geoBytes: p.bytes })) };
  if(opts.debug) info.debug = { nameOf, units, reps, repSeeds, repBox, gcOwner, inSK, eId, repProduct, refs, idOf: e => eId[e] };
  return { info, plan, emitSeeds, unitLabel, unitsOfSeeds,
    seedUnit: s => seedUnit[s], unitSplittable: u => !!units[u].splittable, unitSeeds: u => units[u].seeds,
    release(){ text = null; } };
}

// [29/09] Ancien découpeur du Turbo — n'est PLUS appelé par l'import (cf.
// stepSliceAssembly juste au-dessus et _stepTurboImportRead). Gardé pour la
// console ⚡ Script : ses tranches ne portent pas la structure d'assemblage
// (instances doublées ou déplacées), à ne pas réutiliser pour importer.
function stepSliceBySize(text, maxChunkBytes) {
  const dataIdx = text.indexOf('\nDATA;');
  if (dataIdx === -1) throw new Error('DATA section not found — invalid STEP file?');
  const headerBlock = text.slice(0, dataIdx).trimEnd();
  const afterData = text.slice(dataIdx + 1);
  const endIdx = afterData.search(/ENDSEC;\s*END-ISO-10303-21;/);
  const dataBody = endIdx === -1 ? afterData.slice(afterData.indexOf(';') + 1) : afterData.slice(afterData.indexOf(';') + 1, endIdx);

  const entities = new Map();
  {
    let i = 0;
    const n = dataBody.length;
    while (i < n) {
      while (i < n && /\s/.test(dataBody[i])) i++;
      if (i < n && dataBody[i] === '/' && dataBody[i + 1] === '*') {
        const end = dataBody.indexOf('*/', i + 2);
        i = end === -1 ? n : end + 2;
        continue;
      }
      if (i >= n) break;
      if (dataBody[i] !== '#') { i++; continue; }
      let j = i + 1;
      while (j < n && dataBody[j] >= '0' && dataBody[j] <= '9') j++;
      const id = parseInt(dataBody.slice(i + 1, j), 10);
      while (j < n && /[\s=]/.test(dataBody[j])) j++;
      let depth = 0, inStr = false, k = j;
      for (; k < n; k++) {
        const c = dataBody[k];
        if (inStr) { if (c === "'") inStr = false; continue; }
        if (c === "'") { inStr = true; continue; }
        if (c === '(') depth++;
        else if (c === ')') depth--;
        else if (c === ';' && depth <= 0) break;
      }
      entities.set(id, dataBody.slice(j, k));
      i = k + 1;
    }
  }

  const refRe = /#(\d+)/g;
  const forward = new Map();
  const reverse = new Map();
  for (const [id, txt] of entities) {
    const refs = new Set();
    let m;
    refRe.lastIndex = 0;
    while ((m = refRe.exec(txt))) {
      const rid = parseInt(m[1], 10);
      if (rid !== id) refs.add(rid);
    }
    forward.set(id, refs);
    for (const rid of refs) {
      if (!reverse.has(rid)) reverse.set(rid, new Set());
      reverse.get(rid).add(id);
    }
  }

  function entityType(id) {
    const txt = entities.get(id);
    if (!txt) return null;
    const m = txt.match(/^([A-Z0-9_]+)\s*\(/);
    return m ? m[1] : null;
  }

  function closure(rootIds) {
    const seen = new Set();
    const stack = Array.isArray(rootIds) ? rootIds.slice() : [rootIds];
    while (stack.length) {
      const id = stack.pop();
      if (seen.has(id) || !entities.has(id)) continue;
      seen.add(id);
      for (const rid of forward.get(id) || []) if (!seen.has(rid)) stack.push(rid);
    }
    return seen;
  }

  const GEOM_LEAF_TYPES = new Set([
    'ADVANCED_FACE', 'MANIFOLD_SOLID_BREP', 'FACETED_BREP', 'BREP_WITH_VOIDS',
    'CLOSED_SHELL', 'COMPLEX_TRIANGULATED_FACE', 'TRIANGULATED_FACE', 'OPEN_SHELL'
  ]);
  const shapeRepCandidates = [];
  for (const [id] of entities) {
    const t = entityType(id);
    if (t && (t === 'SHAPE_REPRESENTATION' || t.endsWith('_SHAPE_REPRESENTATION'))) {
      shapeRepCandidates.push(id);
    }
  }
  const leafRoots = [];
  for (const id of shapeRepCandidates) {
    const clos = closure([id]);
    let hasGeom = false;
    for (const cid of clos) { if (GEOM_LEAF_TYPES.has(entityType(cid))) { hasGeom = true; break; } }
    if (hasGeom) leafRoots.push(id);
  }
  if (!leafRoots.length) throw new Error('No SHAPE_REPRESENTATION with geometry found — non-standard file?');
  const leafRootsSet = new Set(leafRoots);

  // [FIX V4.2.7p4 21/06 quater] Réécrit et validé sur un VRAI fichier STEP/AP214
  // (Stealthburner_CW2_Assembly.step, 26.7MB, 88 produits) — les tentatives précédentes
  // n'avaient été validées QUE sur un fichier de test NIST, structure plus simple. Trois
  // bugs réels trouvés et corrigés sur les vraies données :
  //  1. SHAPE_DEFINITION_REPRESENTATION référence sa shape_representation directement —
  //     l'inclure globalement sans la géométrie associée crée des références pendantes.
  //  2. Entités complexes sans type nommé (contextes d'unités, ex: "(GEOMETRIC_
  //     REPRESENTATION_CONTEXT(...)...)") peuvent être des singletons FILE-WIDE (l'unité
  //     "millimètre" était référencée 178 fois) — invisibles à un filtre par nom de type.
  //  3. Les entités STYLE/COULEUR (STYLED_ITEM etc.) référencent la géométrie BRUTE
  //     directement (pas sa shape_representation englobante) — un style partagé entre
  //     plusieurs pièces fait pont direct vers leur géométrie complète.
  // Stratégie retenue : critère de FANOUT (nb de référents, pas le nom du type) pour
  // geler les hubs partagés — mesuré empiriquement : hubs réels fanout 88-178, chaînons
  // privés à une pièce fanout 1-quelques unités. Famille STYLE exclue entièrement (non
  // essentielle à la géométrie, palette de secours COL[] déjà présente dans NASSCAD).
  // Limite connue acceptée : à seuil de chunk agressif, un peu de chevauchement entre
  // chunks reste possible (même pièce comptée dans 2 chunks) — dédupliqué après import
  // par position (cf. _dedupOverlappingObjects, appelé par le dispatcher importSTEP).
  const STYLE_TYPES = new Set([
    'STYLED_ITEM', 'OVER_RIDING_STYLED_ITEM', 'PRESENTATION_STYLE_ASSIGNMENT',
    'PRESENTATION_STYLE_BY_CONTEXT', 'SURFACE_STYLE_USAGE', 'SURFACE_SIDE_STYLE',
    'SURFACE_STYLE_FILL_AREA', 'SURFACE_STYLE_BOUNDARY', 'SURFACE_STYLE_PARAMETER_LINE',
    'FILL_AREA_STYLE', 'FILL_AREA_STYLE_COLOUR', 'COLOUR_RGB', 'COLOUR_SPECIFICATION',
    'CURVE_STYLE', 'CURVE_STYLE_FONT', 'MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION',
    'PRESENTATION_LAYER_ASSIGNMENT', 'DRAUGHTING_PRE_DEFINED_COLOUR'
  ]);
  const ROOT_TYPES = new Set(['PRODUCT_DEFINITION', 'PRODUCT', 'PRODUCT_DEFINITION_FORMATION', 'PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE']);
  const FANOUT_FREEZE_THRESHOLD = 80; // validé empiriquement : restaure 198/198 mesh sur le fichier réel (vs hubs à 88-178)
  function isOtherGeomLeaf(id, selfRoot){ return id !== selfRoot && leafRootsSet.has(id); }
  function fanoutOf(id){ return (reverse.get(id)||[]).size + (forward.get(id)||[]).size; }

  function chainFor(rootId) {
    const found = new Set([rootId]);
    let frontier = [rootId];
    const MAX_HOPS = 12;
    for (let hop = 0; hop < MAX_HOPS && frontier.length; hop++) {
      const next = [];
      for (const id of frontier) {
        const t = entityType(id);
        const isRoot = ROOT_TYPES.has(t);
        const isHighFanout = (id !== rootId) && fanoutOf(id) > FANOUT_FREEZE_THRESHOLD;
        const exploreForward = (id === rootId) || !isHighFanout;
        const exploreReverse = (id === rootId) || (!isHighFanout && !isRoot);
        const candidates = [];
        if (exploreForward) for (const rid of forward.get(id) || []) candidates.push(rid);
        if (exploreReverse) for (const rid of reverse.get(id) || []) candidates.push(rid);
        for (const rid of candidates) {
          if (found.has(rid)) continue;
          if (isOtherGeomLeaf(rid, rootId)) continue;
          found.add(rid);
          // [FIX couleur réactivée] Un noeud STYLE (STYLED_ITEM/COLOUR_RGB/...) atteint
          // DIRECTEMENT depuis la géométrie de cette pièce est conservé — sa couleur sera
          // résolue par le closure() forward pur appelé plus bas (qui ramène automatiquement
          // COLOUR_RGB/PRESENTATION_STYLE_* sans jamais remonter vers une autre pièce, car
          // closure() ne suit QUE les refs sortantes). Ce qu'on NE fait PAS : continuer le
          // BFS bidirectionnel depuis ce noeud (pas de push dans `next`) — un contexte de
          // présentation partagé (MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION
          // etc., fanout potentiellement file-wide, même famille que l'unité "millimètre" à
          // 178 réfs) resterait sinon un PONT vers les ADVANCED_FACE d'autres pièces — non
          // filtrées par isOtherGeomLeaf, qui ne connaît que les racines SHAPE_REPRESENTATION,
          // pas les faces individuelles. Gelé comme une feuille : couleur présente, pas de
          // fuite vers le reste du fichier.
          if (STYLE_TYPES.has(entityType(rid))) continue;
          next.push(rid);
        }
      }
      frontier = next;
    }
    return found;
  }

  const pieceClosures = leafRoots.map(rootId => {
    const chainIds = chainFor(rootId);
    return closure([rootId, ...chainIds]);
  });

  const chunks = [];
  let curIds = new Set();
  let curBytes = headerBlock.length + 60;

  function flushChunk() {
    if (curIds.size === 0) return;
    const ids = Array.from(curIds).sort((a, b) => a - b);
    const lines = ids.map(id => `#${id}=${entities.get(id)};`);
    const out = headerBlock + '\nDATA;\n' + lines.join('\n') + '\nENDSEC;\nEND-ISO-10303-21;\n';
    chunks.push(out);
    curIds = new Set();
    curBytes = headerBlock.length + 60;
  }

  for (const pieceIds of pieceClosures) {
    let addedBytes = 0;
    for (const id of pieceIds) {
      if (curIds.has(id)) continue;
      addedBytes += entities.get(id).length + 12;
    }
    if (curIds.size > 0 && curBytes + addedBytes > maxChunkBytes) flushChunk();
    for (const id of pieceIds) curIds.add(id);
    curBytes += addedBytes;
  }
  flushChunk();

  return chunks; // array de strings — chacune un STEP complet et valide
}

// [NEW V4.2.7p4 21/06] Dispatcher public — décide slice ou import direct. Remplace
// l'ancien point d'entrée ; _importSTEPSingle (juste en dessous, corps INCHANGÉ) reste
// le chemin réel d'import, appelé une fois par chunk si découpage, une fois sinon.
// ══ ADAPTIVE THRESHOLDS — Détection auto RAM/CPU ══
function _computeAdaptiveSTEPThresholds() {
  const cores = navigator.hardwareConcurrency || 4;
  const deviceMemGB = navigator.deviceMemory || 8;
  
  let heapLimit = 536870912;
  try {
    if (performance.memory?.jsHeapSizeLimit) {
      heapLimit = performance.memory.jsHeapSizeLimit;
    }
  } catch (e) { /* performance.memory inaccessible (Firefox/Safari) → heapLimit reste à 512 MB. NB: deviceBudget (deviceMemory) domine souvent ce min — c'est ici que se règle le budget chunks STEP. */ }
  
  const heapBudget = Math.max(heapLimit * 0.30, 50 * 1024 * 1024);
  const deviceBudget = Math.max(deviceMemGB * 100 * 1024 * 1024 * 0.10, 50 * 1024 * 1024);
  const totalBudget = Math.min(heapBudget, deviceBudget);
  
  const threshold = Math.max(40 * 1024 * 1024, totalBudget * 0.55);
  const chunkSize = Math.max(45 * 1024 * 1024, totalBudget * 0.40);
  const workerPoolSize = (cores >= 8 && deviceMemGB >= 16) ? 2 : 1;
  const watchdogBase = 25 * 60 * 1000;
  
  const result = {
    threshold,
    chunkSize,
    workerPoolSize,
    watchdogBase,
    cores,
    deviceMemGB,
    heapLimitMB: Math.round(heapLimit / 1024 / 1024),
    diagnostics: `CPU ${cores}c, RAM ${deviceMemGB}GB, heap ${Math.round(heapLimit / 1024 / 1024)}MB, ` +
                 `workers ×${workerPoolSize}, threshold ${Math.round(threshold / 1024 / 1024)}MB, ` +
                 `chunks ${Math.round(chunkSize / 1024 / 1024)}MB`
  };
  
  return result;
}

const _STEP_PERF = _computeAdaptiveSTEPThresholds();
const _STEP_SLICE_THRESHOLD = Math.max(80 * 1024 * 1024, _STEP_PERF.threshold);
const _STEP_SLICE_CHUNK = Math.max(70 * 1024 * 1024, _STEP_PERF.chunkSize);
const _STEP_WORKER_POOL_SIZE = _STEP_PERF.workerPoolSize;
const _STEP_WORKER_WATCHDOG_BASE = Math.max(90 * 60 * 1000, _STEP_PERF.watchdogBase);

// Délai le log TURBO après initialisation IDB (TDZ fix)
// Le log se fera dans _initIdb() une fois que _idbReady = true
if (typeof window !== 'undefined') {
  window._STEP_PERF = _STEP_PERF;  // Store for delayed logging
  window._STEP_PERF_READY = true;  // Signal pour initIdb() de loguer
}
// [NEW V4.2.7p4 21/06] Dédoublonnage par position — filet de sécurité pour le slicer
// STEP. Le découpage par graphe d'entités (chainFor, ci-dessus) peut, à seuil de chunk
// agressif, inclure la même pièce dans 2 chunks différents (chevauchement de contexte
// partagé) — accepté comme compromis plutôt que de chasser un seuil "parfait" sans
// garantie théorique sur la sémantique exacte de l'exportateur. Les éventuels doublons
// sont des copies à l'identique (mêmes entités STEP sources) → même bbox/position à la
// tolérance de flottants près. Comparaison géométrique, terrain où on a une vraie prise,
// plutôt que de continuer à deviner la sémantique d'export STEP à l'aveugle.
// [29/09] Plus appelée : le Turbo lit chaque instance une seule fois (cf.
// stepSliceAssembly), il n'y a plus de doublon à deviner — et ce filtre
// retirait aussi deux pièces réellement superposées dans le modèle.
function _dedupOverlappingObjects(newObjs, epsMm = 0.1){
  // [TUNED] 0.1mm validé empiriquement sur données réelles : reproduit EXACTEMENT le
  // même résultat que si on appliquait ce dédup au fichier complet importé en un seul
  // appel (195/198 dans les deux cas — 2 paires de pièces du fichier original sont déjà
  // naturellement à moins de 0.5mm l'une de l'autre, pas un artefact du découpage). Plus
  // serré (0.01mm) sous-dédoublonne : la tessellation OCCT n'est pas bit-exact identique
  // entre deux appels séparés sur des chunks différents (ordre flottant légèrement
  // différent), donc les vrais doublons inter-chunks ne sont pas à 0.0mm près.
  const kept = [];
  let removed = 0;
  for (const o of newObjs){
    o.mesh.geometry.computeBoundingBox();
    const bb = o.mesh.geometry.boundingBox;
    const c = new THREE.Vector3(); bb.getCenter(c); c.add(o.mesh.position);
    const s = new THREE.Vector3(); bb.getSize(s);
    let isDup = false;
    for (const k of kept){
      if (Math.abs(c.x-k.c.x)<epsMm && Math.abs(c.y-k.c.y)<epsMm && Math.abs(c.z-k.c.z)<epsMm &&
          Math.abs(s.x-k.s.x)<epsMm && Math.abs(s.y-k.s.y)<epsMm && Math.abs(s.z-k.s.z)<epsMm){
        isDup = true; break;
      }
    }
    if (isDup){
      scene.remove(o.mesh);
      o.mesh.geometry.dispose();
      o.mesh.material.dispose();
      _csgTree.delete(o.id);
      _bboxCache.delete(o.mesh);
      objs = objs.filter(x=>x!==o);
      removed++;
    } else {
      kept.push({c, s});
    }
  }
  return removed;
}

// ══ SMART HYBRID CHUNKING — Composants + taille équilibrée ══
// [28/09 — audit] Cette fonction était une copie ANCIENNE de stepSliceBySize
// (même algorithme, sans le type racine PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE
// ajouté depuis dans l'original). Elle n'a jamais produit une seule tranche :
// l'identifiant d'entité y était lu avec son '#' (parseInt('#12') = NaN), toutes
// les entités tombaient sous la même clé et elle levait à chaque appel « No
// SHAPE_REPRESENTATION with geometry ». STEP Turbo relisait donc le fichier
// entier DEUX fois (ici pour rien, puis dans stepSliceBySize) et journalisait un
// WARN à chaque gros import. Alias vers la version maintenue, pour ne casser
// aucun appel éventuel depuis la console ⚡ Script.
function stepSliceByComponentsAndSize(text, maxChunkBytes) {
  return stepSliceBySize(text, maxChunkBytes);
}

// ═══ STEP OmniReader — normalisation universelle des conteneurs STEP ════════
// [NEW V4.4.0 03/07] Défi : avaler TOUT ce que l'écosystème STEP produit.
// - .stp/.step/.p21 : Part 21 brut (ISO 10303-21). AP203/AP214/AP242 : même syntaxe
//   Part 21, seul le schéma déclaré dans FILE_SCHEMA change — OCCT lit les trois
//   nativement, aucun travail requis côté géométrie, juste l'identification (badge AP).
// - .stpz : STEP compressé. DEUX conventions coexistent dans la nature : gzip pur
//   (ST-Developer/Express Data Manager) et archive ZIP contenant le .stp (certains PLM).
//   Les deux sont gérées.
// - .stpx/.stpxml : STEP-XML (ISO 10303-28). Cas particulier — voir _stepNormalizeFile.
// Principe cardinal : sniffing par MAGIC BYTES, jamais par extension. Un .stp qui est
// en réalité un gzip renommé passe quand même ; un .stpz qui est du Part 21 nu aussi.
// Zéro dépendance : DecompressionStream natif (déjà exploité par import3MF)
// — philosophie monofichier intacte, rien à embarquer.

// Décompression via DecompressionStream natif — 'gzip' ou 'deflate-raw' (entrée ZIP).
async function _stepInflate(u8, format){
  if(typeof DecompressionStream === 'undefined')
    throw new Error('DecompressionStream unavailable — browser too old to decompress (' + format + ')');
  const ds = new DecompressionStream(format);
  const w = ds.writable.getWriter();
  w.write(u8); w.close();
  const r = ds.readable.getReader();
  const chunks = []; let total = 0;
  while(true){ const {done, value} = await r.read(); if(done) break; chunks.push(value); total += value.length; }
  const out = new Uint8Array(total); let pos = 0;
  for(const c of chunks){ out.set(c, pos); pos += c.length; }
  return out;
}

// Liste les entrées d'un ZIP via EOCD + Central Directory (même approche éprouvée que
// le _zipExtract interne d'import3MF — ici en version "list" car on ne connaît PAS le
// nom de l'entrée à l'avance, on doit choisir la plus plausible). ZIP64 non géré
// (usize=0xFFFFFFFF) : un .stpz > 4 GB n'existe pas dans la vraie vie.
function _stepZipList(u8){
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  const _min = Math.max(0, u8.length - 65558); // EOCD = 22 octets + commentaire 64 KB max
  for(let i = u8.length - 22; i >= _min; i--){
    if(dv.getUint32(i, true) === 0x06054B50){ eocd = i; break; }
  }
  if(eocd < 0) throw new Error('EOCD not found — invalid or truncated ZIP');
  const cnt = dv.getUint16(eocd + 10, true);
  let pos = dv.getUint32(eocd + 16, true);
  const entries = [];
  for(let e = 0; e < cnt; e++){
    if(dv.getUint32(pos, true) !== 0x02014B50) break;
    const meth  = dv.getUint16(pos + 10, true);
    const csize = dv.getUint32(pos + 20, true);
    const usize = dv.getUint32(pos + 24, true);
    const fnl   = dv.getUint16(pos + 28, true);
    const exl   = dv.getUint16(pos + 30, true);
    const cml   = dv.getUint16(pos + 32, true);
    const lhOff = dv.getUint32(pos + 42, true);
    const name  = new TextDecoder().decode(u8.subarray(pos + 46, pos + 46 + fnl));
    if(!name.endsWith('/')) entries.push({name, meth, csize, usize, lhOff});
    pos += 46 + fnl + exl + cml;
  }
  return entries;
}

// Extrait une entrée ZIP (stored ou deflate) — offset données réel lu dans le Local
// File Header (les champs fnl/exl du LFH peuvent différer de ceux du Central Directory).
async function _stepZipPull(u8, entry){
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if(dv.getUint32(entry.lhOff, true) !== 0x04034B50)
    throw new Error('Invalid ZIP local header (offset ' + entry.lhOff + ')');
  const fnl = dv.getUint16(entry.lhOff + 26, true);
  const exl = dv.getUint16(entry.lhOff + 28, true);
  const start = entry.lhOff + 30 + fnl + exl;
  const cdata = u8.subarray(start, start + entry.csize);
  if(entry.meth === 0) return cdata.slice();                       // stored
  if(entry.meth === 8) return _stepInflate(cdata, 'deflate-raw');  // deflate
  throw new Error('Unsupported ZIP compression method: ' + entry.meth + ' (stored/deflate only)');
}

// Taille lisible pour les logs (Ko sous 1 Mo — une petite pièce de 300 octets ne doit
// pas s'afficher "0.0 MB").
function _stepFmtSize(n){
  return n < 1024*1024 ? (n/1024).toFixed(1) + ' KB' : (n/1024/1024).toFixed(1) + ' MB';
}

// Reconstruit un nom de fichier propre après extraction : priorité au nom de l'entrée
// interne du ZIP, sinon nom d'origine débarrassé de son extension conteneur — le nom
// final doit finir en .stp/.step/.p21 pour que le grouping (_stepGroupLabel) et le
// slicer Turbo (chunkName) restent cohérents en aval.
function _stepRebaseName(orig, innerName){
  let cand = innerName ? (innerName.includes('/') ? innerName.split('/').pop() : innerName) : orig;
  cand = cand.replace(/\.(stpz|gz|zip|stpx|stpxml)$/i, '');
  if(!/\.(stp|step|p21)$/i.test(cand)) cand += '.step';
  return cand;
}

// Point d'entrée : File brut → File Part 21 prêt pour le pipeline OCCT existant.
// Fast path : sniff des 4 premiers Ko SEULEMENT — un .stp nu de 300 MB ne doit PAS
// être lu deux fois (ici + pipeline normal). Si aucun conteneur détecté : retour du
// File d'origine tel quel, zéro copie, chemin historique strictement inchangé.
// [11/08] Détection FILE_SCHEMA — suite à ap210.stp (Nass) : un fichier AP210
// (électronique/packaging) partage des entités B-Rep avec AP203/214/242
// (mécanique), donc OCCT peut échouer proprement ("no shape transferred",
// vu en usage réel) SANS jamais dire pourquoi. Ni blocage dur ni silence :
// un WARN explicite en tête de log, diagnostic immédiat plutôt qu'une erreur
// nue à décortiquer après coup. Whitelist par sous-chaîne (pas égalité
// stricte) pour survivre aux variantes d'édition (ex: suffixes AP242
// _MIM_LF, _ED2…). Aligné sur le commentaire d'en-tête de ce fichier :
// "supporte tout STEP AP203/AP214/AP242".
const _STEP_KNOWN_SCHEMAS = ['CONFIG_CONTROL_DESIGN', 'CONFIGURATION_CONTROL', 'AUTOMOTIVE_DESIGN', 'AP242', 'SHAPE_APPEARANCE_LAYER_MIM', 'STRUCTURAL_ANALYSIS_DESIGN'];
function _checkStepSchema(headText, fileName){
  const m = headText.match(/FILE_SCHEMA\s*\(\s*\(([^)]*)\)/i);
  if(!m) return; // header tronqué avant FILE_SCHEMA (rare, >4KB de préambule) — OCCT tranchera
  const schemas = _p21StrAll(m[1]);
  if(!schemas.length) return;
  const unknown = schemas.filter(s => !_STEP_KNOWN_SCHEMAS.some(k => s.toUpperCase().includes(k)));
  if(unknown.length)
    nasLog('WARN', 'STEP schema not mechanical (' + unknown.join(', ') + ') in ' + fileName +
      ' — geometry may be present but product structure likely won\'t resolve as expected. OCCT will try anyway.');
}

async function _stepNormalizeFile(file){
  const _h = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  if(_h.length < 4) throw new Error('Empty or truncated file: ' + file.name);
  const _hTxt = new TextDecoder('utf-8').decode(_h);
  const _sniffGzip = _h[0] === 0x1F && _h[1] === 0x8B;
  const _sniffZip  = _h[0] === 0x50 && _h[1] === 0x4B && _h[2] === 0x03 && _h[3] === 0x04;
  const _sniffXml  = /^\uFEFF?\s*<\?xml/i.test(_hTxt) || /<iso[_-]?10303[_-]?28/i.test(_hTxt);
  if(!_sniffGzip && !_sniffZip && !_sniffXml){
    // [19/11] Un fichier qui n'est pas du STEP partait jusqu'à OCCT pour finir en
    // « No geometry found » : on le dit tout de suite, en clair.
    if(!/ISO-10303-21\s*;/i.test(_hTxt)) throw new Error('not a STEP file (no ISO-10303-21 header): ' + file.name);
    _checkStepSchema(_hTxt, file.name); return file;
  }

  let u8 = new Uint8Array(await file.arrayBuffer());
  const _origSize = u8.length;
  let container = null, innerName = null;
  // Boucle bornée : conteneurs imbriqués réels (zip d'un .stp.gz, stpz re-gzippé par
  // un proxy de téléchargement…) — 3 sauts max, au-delà c'est un fichier piégé.
  for(let hop = 0; hop < 3; hop++){
    if(u8.length > 2 && u8[0] === 0x1F && u8[1] === 0x8B){
      u8 = await _stepInflate(u8, 'gzip');
      container = container ? container + '+gzip' : 'gzip';
      continue;
    }
    if(u8.length > 4 && u8[0] === 0x50 && u8[1] === 0x4B && u8[2] === 0x03 && u8[3] === 0x04){
      const entries = _stepZipList(u8);
      if(!entries.length) throw new Error('Empty ZIP archive: ' + file.name);
      // Choix : entrée Part 21 explicite > XML STEP > plus grosse entrée restante.
      const pick = entries.find(e => /\.(stp|step|p21)$/i.test(e.name))
                || entries.find(e => /\.(stpx|stpxml|xml)$/i.test(e.name))
                || entries.filter(e => e.csize > 0).sort((a, b) => b.csize - a.csize)[0];
      if(!pick) throw new Error('No usable entry in the ZIP: ' + file.name);
      u8 = await _stepZipPull(u8, pick);
      innerName = pick.name;
      container = container ? container + '+zip' : 'zip';
      continue;
    }
    break; // ni gzip ni zip → payload final atteint
  }
  // STEP-XML (ISO 10303-28) — .stpx/.stpxml, ou XML surprise au fond d'un conteneur.
  const _pHead = new TextDecoder('utf-8').decode(u8.subarray(0, Math.min(u8.length, 4096)));
  if(/^\uFEFF?\s*<\?xml/i.test(_pHead) || /<iso[_-]?10303[_-]?28/i.test(_pHead)){
    // La norme prévoit un mécanisme d'inclusion de l'exchange structure Part 21 telle
    // quelle dans le document XML — rarement utilisé, mais quand il l'est, on le prend.
    const _full = new TextDecoder('utf-8').decode(u8);
    const _p21 = _full.match(/ISO-10303-21;[\s\S]*?END-ISO-10303-21;/);
    if(_p21){
      u8 = new TextEncoder().encode(_p21[0]);
      container = container ? container + '+xml' : 'xml(embedded p21)';
    } else {
      // Honnêteté technique : le mapping XML late-binding → Part 21 positionnel exige
      // le schéma EXPRESS complet (AP214/242 = des Mo de définitions) — hors de portée
      // d'un monofichier, et même OCCT desktop (donc FreeCAD, import CATIA standard) ne
      // lit pas le Part 28. Diagnostic précis plutôt qu'un crash OCCT cryptique.
      throw new Error('STEP-XML (ISO 10303-28) detected: ' + file.name +
        ' — no embedded Part 21 payload. The OCCT kernel only reads Part 21: ' +
        're-export as classic .stp/.step (AP242 recommended) from the source software.');
    }
  }
  // Sanity : header ISO-10303-21 attendu en tête. Absent → on laisse quand même OCCT
  // tenter sa chance (préambules exotiques vus dans la nature), mais on prévient.
  // [11/08] Slice élargie 512B→4KB (même lecture réutilisée pour le check FILE_SCHEMA
  // juste après — HEADER STEP tient toujours largement dedans en pratique).
  const _headSlice = new TextDecoder('utf-8').decode(u8.subarray(0, Math.min(u8.length, 4096)));
  if(!/ISO-10303-21/i.test(_headSlice))
    nasLog('WARN', 'ISO-10303-21 header not found in ' + file.name + ' — OCCT will try anyway');
  _checkStepSchema(_headSlice, file.name);
  const _newName = _stepRebaseName(file.name, innerName);
  nasLog('OK', 'STEP OmniReader: ' + file.name + ' [' + container + (innerName ? ' → ' + innerName : '') + '] ' +
    _stepFmtSize(_origSize) + ' → Part 21 ' + _stepFmtSize(u8.length) +
    ' — relayed to pipeline as "' + _newName + '"');
  return new File([u8], _newName, {type: 'text/plain'});
}

// ═══ NASSCAD PMI — Product Manufacturing Information (AP242 / MBD) ══════════
// [NEW V4.4.0 03/07] Défi PMI. Deux mondes dans un fichier AP242 :
//   · PMI GRAPHIQUE (human-readable) : les annotations en tant que courbes 3D —
//     TESSELLATED_ANNOTATION_OCCURRENCE (CATIA/NX moderne) ou ANNOTATION_CURVE_OCCURRENCE
//     + POLYLINE (exportateurs plus anciens). Rendues ici en overlay LineSegments,
//     code-couleur par famille GD&T, toggles individuels.
//   · PMI SÉMANTIQUE (machine-readable) : GEOMETRIC_TOLERANCE, DIMENSIONAL_
//     CHARACTERISTIC_REPRESENTATION, DATUM… extraites et listées dans le panneau.
// BONUS découvert en route : les fichiers NIST "-tg" n'ont AUCUN B-Rep — leur géométrie
// est un TESSELLATED_SOLID (COMPLEX_TRIANGULATED_FACE) qu'occt-import-js IGNORE
// totalement (ReadStepFile → success:true, meshes:0, vérifié en Node sur le fichier
// NIST FTC-08). D'où le lecteur tessellé pur JS ci-dessous : il synthétise des meshes
// au format occt-import-js et TOUT le pipeline aval (sewing, centrage global, smooth
// BFS, groupes) fonctionne sans une ligne de modification.
// Le scan tourne AVANT le transfert du buffer au Worker OCCT (postMessage transfer =
// ArrayBuffer détaché). Part 21 = ASCII → décodage latin1 rapide (_bytesToLatin1Str).

let _pmiPending = null;
let _stepDeclared = null;   // [16/09] relevé de la déclaration du fichier courant   // résultat du scan, consommé en fin d'import
// [18/09] Opacité déclarée par le fichier courant, par teinte. Le porteur est
// séparé de _stepDeclared parce que le chemin « depuis le cache » n'a pas de
// texte à relire : il restitue la table rangée dans l'entrée NSPG.
let _stepAlphaTable = null;
// Accepte '#rrggbb' (matériau unique) ou 0xRRGGBB (table de faces). Rend 1 —
// donc opaque, comportement d'avant — dès que le fichier ne déclare rien.
function _stepAlphaOf(c){
  if(!_stepAlphaTable || typeof nasStepDeclaredAlpha !== 'function') return 1;
  const hex = (typeof c === 'number')
    ? '#' + ((c >>> 0) & 0xffffff).toString(16).padStart(6, '0')
    : String(c).toLowerCase();
  try { return nasStepDeclaredAlpha(_stepAlphaTable, hex); } catch(e){ return 1; }
}
let _pmiRoot = null;      // THREE.Group racine des overlays PMI (lazy)
// [NEW V4.4.0 05/07] subs : liens { sub, label, anchor } — chaque sous-groupe PMI suit
// l'objet ancre (1er corps de son import) via _pmiSync() dans anim(). Voir _pmiSync.
const _pmiState = { items: [], sem: [], subs: [] };

// ── Scanner Part 21 ──────────────────────────────────────────────────────────
// Extraction des records "#id=CORPS;" avec découpe quote-aware (échappement '' de la
// norme, pas de backslash). Seuls les types demandés sont conservés → mémoire minimale.
function _p21Records(text, wanted, semTol){
  const R = new Map(); const N = text.length;
  let i = text.indexOf('#');
  while(i !== -1 && i < N){
    let j = i + 1, id = 0, any = false;
    while(j < N){ const c = text.charCodeAt(j); if(c >= 48 && c <= 57){ id = id * 10 + (c - 48); j++; any = true; } else break; }
    // [FIX 28/09 — audit] Part 21 autorise des blancs autour du '=' : NASSCAD
    // (MEDUSA et writer JS) et OCCT écrivent « #12 = TYPE(...) ». Sans ce saut,
    // AUCUN record de ces fichiers n'était retenu : corps tessellés et PMI
    // ignorés en silence (0 corps décodé sur nos propres exports AP242).
    if(any) while(j < N && (text[j] === ' ' || text[j] === '\t' || text[j] === '\r' || text[j] === '\n')) j++;
    if(!any || text[j] !== '='){ i = text.indexOf('#', j); continue; }
    j++;
    while(j < N && (text[j] === ' ' || text[j] === '\n' || text[j] === '\r' || text[j] === '\t')) j++;
    const bodyStart = j; let inq = false;
    while(j < N){
      const ch = text[j];
      if(inq){ if(ch === "'"){ if(text[j+1] === "'") j++; else inq = false; } }
      else if(ch === "'") inq = true;
      else if(ch === ';') break;
      j++;
    }
    const body = text.slice(bodyStart, j);
    let types;
    if(body[0] === '(') types = body.match(/[A-Z_0-9]{3,}(?=\()/g) || [];
    else { const m = body.match(/^[A-Z_0-9]+/); types = m ? [m[0]] : []; }
    let keep = false;
    for(const t of types){ if(wanted.has(t)){ keep = true; break; } }
    if(!keep && semTol){ for(const t of types){ if(t.length > 10 && t.slice(-10) === '_TOLERANCE'){ keep = true; break; } } }
    if(keep) R.set(id, { t: types, s: body });
    i = text.indexOf('#', j);
  }
  return R;
}

// Découpe les arguments top-level d'un record (parenthèses + quotes respectées).
function _p21Split(s){
  const out = []; let depth = 0, inq = false, start = 0;
  for(let i = 0; i < s.length; i++){
    const ch = s[i];
    if(inq){ if(ch === "'"){ if(s[i+1] === "'") i++; else inq = false; } continue; }
    if(ch === "'"){ inq = true; continue; }
    if(ch === '(') depth++;
    else if(ch === ')') depth--;
    else if(ch === ',' && depth === 0){ out.push(s.slice(start, i).trim()); start = i + 1; }
  }
  out.push(s.slice(start).trim());
  return out;
}
function _p21Args(body){ const p = body.indexOf('('); return body.slice(p + 1, body.lastIndexOf(')')); }
function _p21Refs(s){ const m = s.match(/#\d+/g); return m ? m.map(x => parseInt(x.slice(1))) : []; }
function _p21Str(s){ const m = s.match(/'((?:[^']|'')*)'/); return m ? m[1].replace(/''/g, "'") : null; }
function _p21StrAll(s){ const m = s.match(/'((?:[^']|'')*)'/g); return m ? m.map(x => x.slice(1, -1).replace(/''/g, "'")) : []; }
// Nombres HORS chaînes (un nom 'Datum 1' ne doit pas polluer des coordonnées).
function _p21Floats(s){ const m = s.replace(/'(?:[^']|'')*'/g, ' ').match(/-?\d+\.?\d*(?:[Ee][+-]?\d+)?/g); return m ? m.map(Number) : []; }

// ── Unité de longueur du fichier → facteur vers millimètres ─────────────────
// occt-import-js est appelé avec linearUnit:'millimeter' → les meshes sortent en mm.
// L'overlay PMI doit suivre : SI_UNIT (préfixe) ou CONVERSION_BASED_UNIT ('INCH' → la
// LENGTH_MEASURE référencée donne le facteur, 25.4 quand la base du fichier est le mm).
function _pmiUnit(R){
  let convId = null, siPrefix = null;
  for(const [, r] of R){
    if(!r.t.includes('LENGTH_UNIT')) continue;
    if(r.t.includes('CONVERSION_BASED_UNIT')){ if(convId === null) convId = r; }
    else if(r.t.includes('SI_UNIT')){
      const m = r.s.match(/SI_UNIT\(\s*(\.[A-Z]+\.|\$)\s*,\s*\.METRE\./);
      if(m && siPrefix === null) siPrefix = m[1];
    }
  }
  if(convId){
    const name = (_p21Str(convId.s) || 'unit').toLowerCase();
    let scale = 1;
    for(const ref of _p21Refs(convId.s)){
      const rr = R.get(ref);
      if(rr && rr.s.indexOf('LENGTH_MEASURE(') !== -1){
        const m = rr.s.match(/LENGTH_MEASURE\((-?\d+\.?\d*(?:[Ee][+-]?\d+)?)\)/);
        if(m){ scale = parseFloat(m[1]); break; }
      }
    }
    return { scale, label: name };
  }
  // [FIX] Table complète de l'énumération si_prefix (ISO 10303-41) -- pas seulement
  // le sous-ensemble usuel en CAO mécanique. Un préfixe non reconnu retombait
  // silencieusement sur la même échelle que .MILLI. (1) -- dangereux si un fichier
  // exotique (modèle MEMS en .NANO., assemblage cartographique en .KILO.) passe par
  // là : au lieu de planter ou déformer, la valeur PMI affichée mentait en silence.
  // Désormais : log WARN + repli neutre (label brut, échelle 1 explicitement assumée)
  // au lieu d'un repli qui se fait passer pour du mm.
  const SC = {
    '.EXA.':1e21, '.PETA.':1e18, '.TERA.':1e15, '.GIGA.':1e12, '.MEGA.':1e9,
    '.KILO.':1e6, '.HECTO.':1e5, '.DECA.':1e4, '$':1000,
    '.DECI.':100, '.CENTI.':10, '.MILLI.':1, '.MICRO.':0.001,
    '.NANO.':1e-6, '.PICO.':1e-9, '.FEMTO.':1e-12, '.ATTO.':1e-15
  };
  const LB = {
    '.EXA.':'Em', '.PETA.':'Pm', '.TERA.':'Tm', '.GIGA.':'Gm', '.MEGA.':'Mm',
    '.KILO.':'km', '.HECTO.':'hm', '.DECA.':'dam', '$':'m',
    '.DECI.':'dm', '.CENTI.':'cm', '.MILLI.':'mm', '.MICRO.':'µm',
    '.NANO.':'nm', '.PICO.':'pm', '.FEMTO.':'fm', '.ATTO.':'am'
  };
  if(siPrefix !== null && !(siPrefix in SC)){
    nasLog('WARN', `PMI: unrecognized SI prefix (${siPrefix}) — assuming scale 1, PMI values possibly incorrect`);
  }
  return { scale: siPrefix in SC ? SC[siPrefix] : 1, label: LB[siPrefix] || (siPrefix || 'mm') };
}

// ── Lecteur de géométrie tessellée AP242 ─────────────────────────────────────
// COMPLEX_TRIANGULATED_FACE : (name, #coords, pnmax, normales, geom_link, pnindex,
// triangle_strips, triangle_fans). Les strips/fans indexent pnindex (local 1-based),
// pnindex indexe la COORDINATES_LIST partagée (1-based). Convention strips CAx-IF :
// parité alternée façon OpenGL — validée empiriquement par appariement d'arêtes
// opposées sur le solide NIST (mesh fermé → chaque arête doit apparaître 2× en sens
// inverses, sinon la parité est fausse).
function _pmiFaceTris(rec, out){
  const tok = _p21Split(_p21Args(rec.s));
  const clId = tok[1] && tok[1][0] === '#' ? parseInt(tok[1].slice(1)) : null;
  if(clId === null) return null;
  const pnRaw = (tok[5] || '').match(/\d+/g);
  const pn = pnRaw ? pnRaw.map(Number) : [];
  const map = li => (pn.length ? pn[li - 1] : li) - 1;   // → 0-based global CL
  const groups = t => (t || '').match(/\(([\d,\s]+)\)/g) || [];
  const pushTri = (a, b, c) => { if(a !== b && b !== c && a !== c) out.push(clId, a, b, c); };
  if(rec.t.includes('COMPLEX_TRIANGULATED_FACE')){
    for(const g of groups(tok[6])){ const s = g.match(/\d+/g).map(Number);
      for(let k = 2; k < s.length; k++){
        const a = map(s[k-2]), b = map(s[k-1]), c = map(s[k]);
        if(((k - 2) & 1) === 0) pushTri(a, b, c); else pushTri(b, a, c);
      } }
    for(const g of groups(tok[7])){ const f = g.match(/\d+/g).map(Number);
      for(let k = 2; k < f.length; k++) pushTri(map(f[0]), map(f[k-1]), map(f[k])); }
  } else { // TRIANGULATED_FACE : dernier arg = liste de triangles
    for(const g of groups(tok[6])){ const t3 = g.match(/\d+/g).map(Number);
      if(t3.length === 3) pushTri(map(t3[0]), map(t3[1]), map(t3[2])); }
  }
  return clId;
}

function _pmiTessMeshes(R, clCache, unitScale){
  const solidFaces = new Set(); const bodies = [];
  for(const [id, r] of R){
    if(r.t.includes('TESSELLATED_SOLID')){
      const tok = _p21Split(_p21Args(r.s));
      const faces = _p21Refs(tok[1] || '');
      faces.forEach(f => solidFaces.add(f));
      bodies.push({ id, name: _p21Str(r.s) || ('TessSolid#' + id), faces });
    }
  }
  for(const [id, r] of R){
    if(r.t.includes('TESSELLATED_SHELL')){
      const tok = _p21Split(_p21Args(r.s));
      const faces = _p21Refs(tok[1] || '').filter(f => !solidFaces.has(f));
      if(faces.length) bodies.push({ id, name: _p21Str(r.s) || ('TessShell#' + id), faces });
    }
  }
  // [26/11] Couleurs : STYLED_ITEM posés sur les faces triangulées ou sur le
  // corps (NIST ftc_08 -tg : 272 styles, un par COMPLEX_TRIANGULATED_FACE ; le
  // corps sortait gris). Rendues en LINÉAIRE, comme occt-import-js : l'appelant
  // passe ces corps par _srgbNormalizeMeshColors (→ {r,g,b} sRGB + faces).
  const styleOf = new Map();
  for(const [, r] of R){
    if(!r.t.includes('STYLED_ITEM')) continue;
    const tok = _p21Split(_p21Args(r.s));
    const item = _p21Refs(tok[2] || '')[0];
    if(item === undefined || styleOf.has(item)) continue;
    // PSA → SSU → SSS → SSFA → FAS → FASC → COLOUR_RGB : 6 étages
    let fr = _p21Refs(tok[1] || '').slice(0, 8), rgb = null;
    for(let d = 0; d < 8 && fr.length && !rgb; d++){
      const nx = [];
      for(const ref of fr){ const rr = R.get(ref); if(!rr) continue;
        if(rr.t.includes('COLOUR_RGB')){ const v = _p21Floats(rr.s); if(v.length >= 3){ rgb = v.slice(-3); break; } }
        nx.push(..._p21Refs(rr.s)); }
      fr = nx.slice(0, 64);
    }
    if(rgb) styleOf.set(item, rgb.map(v => v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  }
  const meshes = [];
  for(const b of bodies){
    const quad = [];        // (clId, a, b, c) par triangle
    const fRange = [];      // [26/11] (couleur, 1er quad, quad de fin) par face
    for(const fid of b.faces){
      const fr = R.get(fid);
      if(fr && (fr.t.includes('COMPLEX_TRIANGULATED_FACE') || fr.t.includes('TRIANGULATED_FACE'))){
        const q0 = quad.length; _pmiFaceTris(fr, quad);
        if(quad.length > q0) fRange.push([styleOf.get(fid) || null, q0, quad.length]);
      }
    }
    if(!quad.length) continue;
    const key2loc = new Map(); const pos = []; const idx = [];
    const triAt = new Int32Array(quad.length / 4 + 1);   // [26/11] quad → n° de triangle rendu
    for(let q = 0; q < quad.length; q += 4){
      triAt[q / 4] = idx.length / 3;
      const clId = quad[q];
      const arr = clCache(clId);
      if(!arr) continue;
      for(let v = 1; v <= 3; v++){
        const gi = quad[q + v]; const k = clId + ':' + gi;
        let l = key2loc.get(k);
        if(l === undefined){
          l = pos.length / 3;
          pos.push(arr[gi*3] * unitScale, arr[gi*3+1] * unitScale, arr[gi*3+2] * unitScale);
          key2loc.set(k, l);
        }
        idx.push(l);
      }
    }
    if(!idx.length) continue;
    triAt[quad.length / 4] = idx.length / 3;
    // Couleur du corps : la sienne si le fichier la déclare, sinon la teinte de
    // faces majoritaire (en triangles) ; les faces d'une autre teinte gardent la leur.
    let color = styleOf.get(b.id) || null, brep_faces;
    const cnt = new Map();
    for(const [c, a, z] of fRange) if(c){ const k = c.join(); cnt.set(k, (cnt.get(k) || [c, 0])); cnt.get(k)[1] += triAt[z / 4] - triAt[a / 4]; }
    if(!color && cnt.size){ let bv = 0; for(const [, v] of cnt) if(v[1] > bv){ bv = v[1]; color = v[0]; } }
    if(cnt.size > 1){
      brep_faces = [];
      for(const [c, a, z] of fRange){ const f0 = triAt[a / 4], f1 = triAt[z / 4] - 1; if(f1 >= f0) brep_faces.push({ first: f0, last: f1, color: c || color }); }
    }
    meshes.push({ name: b.name, color: color ? color.slice(0, 3) : null,
      ...(brep_faces ? { brep_faces } : {}),
      attributes: { position: { array: new Float32Array(pos) } },
      index: { array: new Uint32Array(idx) } });
  }
  return meshes;
}

// ── PMI graphique ─────────────────────────────────────────────────────────────
function _pmiStyleColor(R, rec){
  let frontier = _p21Refs(rec.s).slice(0, 24);
  for(let d = 0; d < 3 && frontier.length; d++){
    const next = [];
    for(const ref of frontier){
      const rr = R.get(ref); if(!rr) continue;
      if(rr.t.includes('DRAUGHTING_PRE_DEFINED_COLOUR')){ const n = _p21Str(rr.s); if(n) return { css: n.toLowerCase() }; }
      if(rr.t.includes('COLOUR_RGB')){ const f = _p21Floats(rr.s); if(f.length >= 3) return { rgb: [f[0], f[1], f[2]] }; }
      next.push(..._p21Refs(rr.s));
    }
    frontier = next.slice(0, 200);
  }
  return null;
}

// ── Résolution d'un placement AXIS2_PLACEMENT_3D (repositionnement PMI) ──
// [FIX] Les annotations PMI tessellées (AP242) référencent souvent un
// REPOSITIONED_TESSELLATED_ITEM pointant vers un AXIS2_PLACEMENT_3D — la
// géométrie tessellée elle-même est exprimée dans un repère LOCAL (souvent
// plat, Z local ≈ 0, propre au "plan d'annotation") qui doit être replacé
// dans le repère monde de la pièce via ce placement. Ignorer ce placement
// fait s'écraser TOUTES les annotations d'un même plan sur une seule
// hauteur — confirmé empiriquement sur NIST CTC-01 (23/23 annotations à Y
// constant avant ce correctif, comparaison numérique bbox mesh vs bbox PMI).
function _pmiResolvePlacement(R, ref){
  const rec = ref !== null ? R.get(ref) : null;
  if(!rec || !rec.t.includes('AXIS2_PLACEMENT_3D')) return null;
  const tok = _p21Split(_p21Args(rec.s)); // [name, locRef, zDirRef, xDirRef]
  const locRef = tok[1] && tok[1][0] === '#' ? parseInt(tok[1].slice(1)) : null;
  const zRef   = tok[2] && tok[2][0] === '#' ? parseInt(tok[2].slice(1)) : null;
  const xRef   = tok[3] && tok[3][0] === '#' ? parseInt(tok[3].slice(1)) : null;
  const locRec = locRef !== null ? R.get(locRef) : null;
  if(!locRec) return null;
  const origin = _p21Floats(_p21Args(locRec.s));
  if(origin.length < 3) return null;
  const zRec = zRef !== null ? R.get(zRef) : null;
  const xRec = xRef !== null ? R.get(xRef) : null;
  let zAxis = zRec ? _p21Floats(_p21Args(zRec.s)) : [];
  let xAxis = xRec ? _p21Floats(_p21Args(xRec.s)) : [];
  if(zAxis.length < 3) zAxis = [0, 0, 1];   // directions optionnelles en EXPRESS — repli monde par défaut
  if(xAxis.length < 3) xAxis = [1, 0, 0];
  const norm  = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0]/l, v[1]/l, v[2]/l]; };
  const dot   = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
  const sub   = (a, b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
  const scl   = (a, s) => [a[0]*s, a[1]*s, a[2]*s];
  const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
  const zN = norm(zAxis);
  let xN = norm(sub(xAxis, scl(zN, dot(xAxis, zN)))); // orthogonalisation Gram-Schmidt de X vs Z
  const yN = cross(zN, xN); // convention STEP standard : Y = Z × X (repère direct)
  return { origin, xAxis: xN, yAxis: yN, zAxis: zN };
}
function _pmiApplyPlacement(p, x, y, z){
  if(!p) return [x, y, z];
  return [
    p.origin[0] + x*p.xAxis[0] + y*p.yAxis[0] + z*p.zAxis[0],
    p.origin[1] + x*p.xAxis[1] + y*p.yAxis[1] + z*p.zAxis[1],
    p.origin[2] + x*p.xAxis[2] + y*p.yAxis[2] + z*p.zAxis[2],
  ];
}

function _pmiGraphical(R, clCache, unitScale){
  const anns = [];
  for(const [id, r] of R){
    // Voie AP242 tessellée (CATIA V5/V6, NX récents)
    if(r.t.includes('TESSELLATED_ANNOTATION_OCCURRENCE')){
      const tok = _p21Split(_p21Args(r.s));
      const name = _p21Str(tok[0] || '') || ('PMI#' + id);
      const itemRef = tok[2] && tok[2][0] === '#' ? parseInt(tok[2].slice(1)) : null;
      const tgs = itemRef !== null ? R.get(itemRef) : null;
      const seg = [];
      if(tgs){
        // [FIX2] REPOSITIONED_TESSELLATED_ITEM est une FACETTE du type complexe
        // de tgs lui-même (tgs.t l'inclut, cf. parsing ligne ~1259 : entité
        // complexe body[0]==='(' → tous les noms de type du corps entier sont
        // capturés) — PAS une entité enfant séparément référencée. Sa référence
        // de placement s'extrait directement du texte brut de tgs, pas en
        // cherchant un enfant typé ainsi (erreur de la 1ère version du correctif
        // — silencieusement sans effet : placement toujours null, fallback
        // identité, symptôme indiscernable du bug d'origine).
        let placement = null;
        if(tgs.t.includes('REPOSITIONED_TESSELLATED_ITEM')){
          const m = tgs.s.match(/REPOSITIONED_TESSELLATED_ITEM\s*\(\s*(#\d+)\s*\)/);
          if(m){
            placement = _pmiResolvePlacement(R, parseInt(m[1].slice(1)));
            if(!placement) nasLog('WARN', `PMI "${name}": placement ${m[1]} referenced but unresolved (entity missing from R or unexpected type)`);
          }
        }
        const allRefs = _p21Refs(_p21Args(tgs.s));
        for(const cRef of allRefs){
          const tcs = R.get(cRef);
          if(!tcs || !tcs.t.includes('TESSELLATED_CURVE_SET')) continue;
          const t2 = _p21Split(_p21Args(tcs.s));
          const clId = t2[1] && t2[1][0] === '#' ? parseInt(t2[1].slice(1)) : null;
          const arr = clId !== null ? clCache(clId) : null;
          if(!arr) continue;
          for(const g of (t2[2] || '').match(/\(([\d,\s]+)\)/g) || []){
            const ids = g.match(/\d+/g).map(Number);
            for(let k = 1; k < ids.length; k++){
              const ia = (ids[k-1] - 1) * 3, ib = (ids[k] - 1) * 3;
              const pA = _pmiApplyPlacement(placement, arr[ia], arr[ia+1], arr[ia+2]);
              const pB = _pmiApplyPlacement(placement, arr[ib], arr[ib+1], arr[ib+2]);
              seg.push(pA[0]*unitScale, pA[1]*unitScale, pA[2]*unitScale,
                       pB[0]*unitScale, pB[1]*unitScale, pB[2]*unitScale);
            }
          }
        }
      }
      if(seg.length) anns.push({ name, color: _pmiStyleColor(R, r), seg: new Float32Array(seg) });
      continue;
    }
    // Voie polyline (ANNOTATION_CURVE_OCCURRENCE — SolidWorks, Creo, exports plus anciens)
    if(r.t.includes('ANNOTATION_CURVE_OCCURRENCE') || r.t.includes('ANNOTATION_FILL_AREA_OCCURRENCE')
       || (r.t.length === 1 && r.t[0] === 'ANNOTATION_OCCURRENCE')){
      const tok = _p21Split(_p21Args(r.s));
      const name = _p21Str(tok[0] || '') || ('PMI#' + id);
      const itemRef = tok[2] && tok[2][0] === '#' ? parseInt(tok[2].slice(1)) : null;
      const item = itemRef !== null ? R.get(itemRef) : null;
      const polyRefs = [];
      const harvest = rr => { for(const ref2 of _p21Refs(_p21Args(rr.s))){ const r3 = R.get(ref2); if(r3 && r3.t.includes('POLYLINE')) polyRefs.push(ref2); } };
      if(item){
        if(item.t.includes('POLYLINE')) polyRefs.push(itemRef);
        else { harvest(item);
          for(const ref of _p21Refs(item.s)){ const rr = R.get(ref);
            if(rr && (rr.t.includes('GEOMETRIC_CURVE_SET') || rr.t.includes('GEOMETRIC_SET') || rr.t.includes('ANNOTATION_FILL_AREA'))) harvest(rr); } }
      }
      const seg = [];
      for(const pRef of polyRefs){
        const pl = R.get(pRef); if(!pl) continue;
        let prev = null;
        for(const cpRef of _p21Refs(_p21Args(pl.s))){
          const cp = R.get(cpRef);
          const f = cp ? _p21Floats(_p21Args(cp.s)) : null;
          if(!f || f.length < 3){ prev = null; continue; }
          const P = [f[0]*unitScale, f[1]*unitScale, f[2]*unitScale];
          if(prev) seg.push(prev[0], prev[1], prev[2], P[0], P[1], P[2]);
          prev = P;
        }
      }
      if(seg.length) anns.push({ name, color: _pmiStyleColor(R, r), seg: new Float32Array(seg) });
    }
  }
  return anns;
}

// ── PMI sémantique ────────────────────────────────────────────────────────────
const _PMI_TOL_GENERIC = new Set(['GEOMETRIC_TOLERANCE','GEOMETRIC_TOLERANCE_WITH_DATUM_REFERENCE',
  'GEOMETRIC_TOLERANCE_WITH_DEFINED_UNIT','GEOMETRIC_TOLERANCE_WITH_DEFINED_AREA_UNIT',
  'GEOMETRIC_TOLERANCE_WITH_MODIFIERS','GEOMETRIC_TOLERANCE_WITH_MAXIMUM_TOLERANCE',
  'MODIFIED_GEOMETRIC_TOLERANCE','UNEQUALLY_DISPOSED_GEOMETRIC_TOLERANCE']);

function _pmiSemantics(R, unitLabel){
  const out = []; const datumOf = new Map();
  for(const [id, r] of R){
    if(r.t.length === 1 && r.t[0] === 'DATUM'){
      const strs = _p21StrAll(r.s).filter(x => x.trim());
      if(strs.length) datumOf.set(id, strs[strs.length - 1]);
    }
  }
  for(const [id, r] of R){
    const isTol = r.t.some(t => t.endsWith('_TOLERANCE')) && !r.t.includes('PLUS_MINUS_TOLERANCE') && !r.t.includes('TOLERANCE_VALUE');
    if(!isTol) continue;
    const leaf = r.t.find(t => t.endsWith('_TOLERANCE') && !_PMI_TOL_GENERIC.has(t)) || 'GEOMETRIC_TOLERANCE';
    const kind = leaf.replace(/_TOLERANCE$/, '').replace(/_/g, ' ').toLowerCase();
    let val = null;
    for(const ref of _p21Refs(r.s)){
      const rr = R.get(ref);
      if(rr && rr.s.indexOf('LENGTH_MEASURE(') !== -1){
        const m = rr.s.match(/LENGTH_MEASURE\((-?\d+\.?\d*(?:[Ee][+-]?\d+)?)\)/);
        if(m){ val = parseFloat(m[1]); break; }
      }
    }
    const letters = new Set();
    let frontier = _p21Refs(r.s);
    for(let d = 0; d < 3 && frontier.length; d++){
      const next = [];
      for(const ref of frontier){
        if(datumOf.has(ref)){ letters.add(datumOf.get(ref)); continue; }
        const rr = R.get(ref);
        if(rr && rr.t.some(t => t.indexOf('DATUM') === 0)) next.push(..._p21Refs(rr.s));
      }
      frontier = next.slice(0, 400);
    }
    const nm = _p21Str(r.s);
    out.push({ kind: 'tol', label: (nm && nm.trim()) || kind, type: kind, value: val, unit: unitLabel, datums: [...letters].sort() });
  }
  for(const [, r] of R){
    if(!r.t.includes('DIMENSIONAL_CHARACTERISTIC_REPRESENTATION')) continue;
    let label = 'dimension', val = null, isDia = false;
    for(const ref of _p21Refs(r.s)){
      const rr = R.get(ref); if(!rr) continue;
      if(rr.t.includes('DIMENSIONAL_SIZE') || rr.t.includes('DIMENSIONAL_LOCATION')){
        const strs = _p21StrAll(rr.s).filter(x => x.trim());
        if(strs.length){ label = strs[strs.length - 1]; isDia = /diamet/i.test(label); }
      } else {
        for(const ref2 of _p21Refs(rr.s)){
          const r3 = R.get(ref2);
          if(r3 && val === null){
            const m = r3.s.match(/(?:POSITIVE_LENGTH_MEASURE|LENGTH_MEASURE)\((-?\d+\.?\d*(?:[Ee][+-]?\d+)?)\)/);
            if(m) val = parseFloat(m[1]);
          }
        }
      }
    }
    out.push({ kind: 'dim', label, type: 'dimension', value: val, unit: unitLabel, dia: isDia, datums: [] });
  }
  if(datumOf.size) out.push({ kind: 'datums', letters: [...new Set(datumOf.values())].sort() });
  return out;
}

// ── Scan principal ────────────────────────────────────────────────────────────
function _pmiScan(text, f){
  const t0 = performance.now();
  const W = new Set(['SI_UNIT', 'CONVERSION_BASED_UNIT', 'LENGTH_MEASURE_WITH_UNIT']);
  const add = a => a.forEach(t => W.add(t));
  if(f.hasTessGeo) add(['TESSELLATED_SOLID','TESSELLATED_SHELL','COMPLEX_TRIANGULATED_FACE','TRIANGULATED_FACE','COORDINATES_LIST',
    // [26/11] chaîne de style des corps tessellés (cf. _pmiTessMeshes)
    'STYLED_ITEM','OVER_RIDING_STYLED_ITEM','PRESENTATION_STYLE_ASSIGNMENT','SURFACE_STYLE_USAGE','SURFACE_SIDE_STYLE',
    'SURFACE_STYLE_FILL_AREA','FILL_AREA_STYLE','FILL_AREA_STYLE_COLOUR','COLOUR_RGB','DRAUGHTING_PRE_DEFINED_COLOUR']);
  if(f.hasTessAnn) add(['TESSELLATED_ANNOTATION_OCCURRENCE','TESSELLATED_GEOMETRIC_SET','TESSELLATED_CURVE_SET','COORDINATES_LIST','PRESENTATION_STYLE_ASSIGNMENT','CURVE_STYLE','DRAUGHTING_PRE_DEFINED_COLOUR','COLOUR_RGB','AXIS2_PLACEMENT_3D','CARTESIAN_POINT','DIRECTION']);
  if(f.hasPolyAnn) add(['ANNOTATION_CURVE_OCCURRENCE','ANNOTATION_OCCURRENCE','ANNOTATION_FILL_AREA_OCCURRENCE','ANNOTATION_FILL_AREA','GEOMETRIC_CURVE_SET','GEOMETRIC_SET','POLYLINE','CARTESIAN_POINT','PRESENTATION_STYLE_ASSIGNMENT','CURVE_STYLE','DRAUGHTING_PRE_DEFINED_COLOUR','COLOUR_RGB']);
  if(f.hasSem) add(['GEOMETRIC_TOLERANCE','DATUM','DATUM_SYSTEM','DATUM_REFERENCE_COMPARTMENT','DATUM_REFERENCE_ELEMENT','DATUM_FEATURE','DIMENSIONAL_CHARACTERISTIC_REPRESENTATION','SHAPE_DIMENSION_REPRESENTATION','DIMENSIONAL_SIZE','DIMENSIONAL_LOCATION','MEASURE_REPRESENTATION_ITEM','LENGTH_MEASURE_WITH_UNIT','PLUS_MINUS_TOLERANCE','TOLERANCE_VALUE']);
  const R = _p21Records(text, W, !!f.hasSem);
  const clMem = new Map();
  const clCache = id => {
    if(clMem.has(id)) return clMem.get(id);
    const r = R.get(id);
    let arr = null;
    if(r && r.t.includes('COORDINATES_LIST')){
      const tok = _p21Split(_p21Args(r.s));
      arr = new Float32Array(_p21Floats(tok[2] || ''));
    }
    clMem.set(id, arr); return arr;
  };
  const unit = _pmiUnit(R);
  const tessMeshes = f.hasTessGeo ? _pmiTessMeshes(R, clCache, unit.scale) : [];
  const annotations = (f.hasTessAnn || f.hasPolyAnn) ? _pmiGraphical(R, clCache, unit.scale) : [];
  const semantics = f.hasSem ? _pmiSemantics(R, unit.label) : [];
  nasLog('DBG', `PMI scan: ${R.size} record(s) kept, ${annotations.length} annotation(s), ` +
    `${tessMeshes.length} tessellated body(ies), ${semantics.length} semantic entry(ies) — ` +
    `unit ${unit.label} (×${unit.scale}) — ${Math.round(performance.now() - t0)}ms`);
  return { annotations, semantics, tessMeshes, unit };
}

// [FIX 28/09 — audit] Corps tessellés décodés en JS absents du résultat du lecteur.
// Présent = même nom, ou même boîte englobante (1 % de la taille + 0,01 mm) : les
// deux sont dans le repère STEP en mm (le recentrage global vient après).
function _stepTessMissing(meshes, tess){
  const bb = a => { let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity;
    for(let i = 0; i + 2 < a.length; i += 3){ const x=a[i], y=a[i+1], z=a[i+2];
      if(x<x0)x0=x; if(y<y0)y0=y; if(z<z0)z0=z; if(x>x1)x1=x; if(y>y1)y1=y; if(z>z1)z1=z; }
    return [x0,y0,z0,x1,y1,z1]; };
  const posOf = m => (m && m.attributes && m.attributes.position && m.attributes.position.array) || [];
  const have = (meshes || []).map(m => ({ name: (m && m.name) || '', b: bb(posOf(m)) }));
  const near = (a, b) => {
    const tol = 0.01 * Math.max(a[3]-a[0], a[4]-a[1], a[5]-a[2], 0) + 0.01;
    for(let k = 0; k < 6; k++) if(!(Math.abs(a[k] - b[k]) <= tol)) return false;
    return true;
  };
  return (tess || []).filter(t => {
    const n = t.name || '', tb = bb(posOf(t));
    return !have.some(h => (n && h.name === n) || near(h.b, tb));
  });
}

function _pmiScanIfRelevant(buffer, fname){
  if(fname && fname.indexOf('[chunk ') !== -1) return null;   // chunk Turbo : réfs coupées
  if(buffer.byteLength > 64 * 1024 * 1024){ nasLog('DBG', 'PMI scan skipped (>64 MB)'); return null; }
  const text = _bytesToLatin1Str(new Uint8Array(buffer));
  const flags = {
    hasTessAnn: text.indexOf('TESSELLATED_ANNOTATION_OCCURRENCE') !== -1,
    hasPolyAnn: text.indexOf('ANNOTATION_CURVE_OCCURRENCE') !== -1
             || text.indexOf('ANNOTATION_FILL_AREA_OCCURRENCE') !== -1
             || (text.indexOf('ANNOTATION_OCCURRENCE') !== -1 && text.indexOf('POLYLINE') !== -1),
    hasTessGeo: text.indexOf('TESSELLATED_SOLID') !== -1 || text.indexOf('TESSELLATED_SHELL') !== -1
             || text.indexOf('TRIANGULATED_FACE') !== -1,
    hasSem: text.indexOf('GEOMETRIC_TOLERANCE') !== -1 || text.indexOf('DIMENSIONAL_CHARACTERISTIC') !== -1
         || text.indexOf('DATUM') !== -1
  };
  if(!flags.hasTessAnn && !flags.hasPolyAnn && !flags.hasTessGeo && !flags.hasSem) return null;
  const res = _pmiScan(text, flags);
  // [FIX 28/09 — audit] Fichier écrit par NASSCAD (MEDUSA ou writer JS) : ses corps
  // tessellés sont en coordonnées monde, un produit = un corps nommé — ils peuvent
  // être complétés sans risque de doublon (cf. _stepTessMissing).
  if(res){
    const _hdEnd = text.indexOf('ENDSEC;');
    const _hd = text.slice(0, _hdEnd > 0 ? Math.min(_hdEnd, 8000) : 8000);
    res.nasscadWriter = /FILE_NAME\s*\([\s\S]*NASSCAD/i.test(_hd);
  }
  return res;
}

// ── Overlay Three.js + UI ─────────────────────────────────────────────────────
const _PMI_FAM_COLOR = { datum: 0xffd447, form: 0x4fc3f7, orientation: 0x4dd0e1,
  location: 0xff8a65, dimension: 0x81c784, text: 0xd0d0d0, other: 0xce93d8 };
const _PMI_CSS = { white: 0xf2f2f2, black: 0x202020, red: 0xff4040, green: 0x33cc55,
  blue: 0x4488ff, yellow: 0xffd447, cyan: 0x33cccc, magenta: 0xcc44cc };

function _pmiFamily(name){
  const n = (name || '').toLowerCase();
  if(/datum/.test(n)) return 'datum';
  if(/flat|straight|circular|cylindric|angular/.test(n)) return 'form';
  if(/parallel|perpendic|orient/.test(n)) return 'orientation';
  if(/position|profile|runout|concentr|symmetr|coaxial/.test(n)) return 'location';
  if(/size|diamet|radius|linear|dimension|angle|chamfer|thread/.test(n)) return 'dimension';
  if(/text|note|label/.test(n)) return 'text';
  return 'other';
}

function _pmiCommit(p, ox, oy, oz, label){
  if(p.annotations.length && typeof THREE !== 'undefined' && typeof scene !== 'undefined'){
    if(!_pmiRoot){ _pmiRoot = new THREE.Group(); _pmiRoot.name = 'PMI'; scene.add(_pmiRoot); }
    const sub = new THREE.Group(); sub.name = 'PMI:' + label; _pmiRoot.add(sub);
    // [NEW V4.4.0 05/07] Ancre du suivi : 1er corps de CET import. La géo des meshes
    // est bakée (mesh.position démarre à 0,0,0) et les segments PMI ont reçu le MÊME
    // offset global → copier le transform de l'ancre (pos+quat+scale) dans le sub
    // reproduit exactement tout déplacement/rotation/scale ultérieur. On ne parente
    // PAS au mesh : les LineSegments pollueraient Box3.setFromObject() partout
    // (gizmo, drag collision, align, élévation). Multi-corps : les annotations
    // suivent le 1er corps de l'import — limite v1 documentée dans le panneau.
    const _anchor = objs.find(o => o.stepGroupLabel === label) || null;
    _pmiState.subs.push({ sub, label, anchor: _anchor });
    const palette = new Set();
    p.annotations.forEach(a => { if(a.color) palette.add(a.color.css || String(a.color.rgb)); });
    const useFile = palette.size > 1;   // palette monochrome (NIST tout-blanc) → code famille
    for(const a of p.annotations){
      const arr = new Float32Array(a.seg.length);
      for(let i = 0; i < a.seg.length; i += 3){
        arr[i]   =  a.seg[i]   + ox;    // X → X      (même bascule que les meshes,
        arr[i+1] =  a.seg[i+2] + oy;    // Z → Y up    même offset global pass 2)
        arr[i+2] = -a.seg[i+1] + oz;    // -Y → Z
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      const fam = _pmiFamily(a.name);
      let col = null;
      if(useFile && a.color) col = a.color.css !== undefined ? _PMI_CSS[a.color.css] : (a.color.rgb ? new THREE.Color(a.color.rgb[0], a.color.rgb[1], a.color.rgb[2]).getHex() : null);
      if(col === null || col === undefined) col = _PMI_FAM_COLOR[fam];
      const line = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: col }));
      line.userData.pmi = { name: a.name, fam };
      sub.add(line);
      _pmiState.items.push({ name: a.name, fam, line, imp: label });
    }
  }
  for(const s of p.semantics) _pmiState.sem.push(Object.assign({ imp: label }, s));
  _pmiEnsureUI();
  const nS = p.semantics.filter(s => s.kind !== 'datums').length;
  nasLog('OK', `PMI: ${p.annotations.length} graphical annotation(s) + ${nS} semantic(s) — [${label}] — panel via the PMI button`);
  _pmiRepaint();
}

function _pmiEnsureUI(){
  let pill = document.getElementById('pmi-pill');
  if(!pill){
    pill = document.createElement('button');
    pill.id = 'pmi-pill'; pill.title = 'PMI — annotations 3D (AP242 / MBD)';
    pill.style.cssText = 'font:600 11px system-ui;padding:3px 10px;border-radius:12px;border:1.5px solid #ffb300;background:rgba(255,179,0,.14);color:#ffb300;cursor:pointer;margin-left:6px';
    pill.onclick = _pmiTogglePanel;
    const host = document.getElementById('mem-gauge-wrap');
    if(host && host.parentElement) host.parentElement.insertBefore(pill, host);
    else { pill.style.cssText += ';position:fixed;right:12px;bottom:12px;z-index:2500'; document.body.appendChild(pill); }
  }
  pill.textContent = 'PMI ' + _pmiState.items.length;
  pill.style.display = '';
  _pmiBuildPanel();
}

function _pmiTogglePanel(){
  const m = document.getElementById('pmi-modal');
  if(m) m.style.display = m.style.display === 'flex' ? 'none' : 'flex';
}
function _pmiEsc(s){ return String(s).replace(/[<>&"]/g, c => '&#' + c.charCodeAt(0) + ';'); }
// [FIX 28/09 — audit] Appelait render(), qui n'existe pas en global (celui du
// sketcher vit dans son IIFE) : cocher/décocher une annotation ne redessinait rien
// avant le prochain mouvement de caméra. Le rendu est paresseux : on le demande.
function _pmiRepaint(){ try{ _camDirty = true; }catch(e){} }

// [NEW V4.4.0 05/07] Suivi des annotations : appelé chaque frame dans anim() (coût
// négligeable — copie de 10 floats par import). Copie pos+quat+scale de l'objet ancre
// vers le sous-groupe PMI, et ne set _camDirty QUE si le transform a réellement changé
// (epsilon 1e-9) pour ne pas casser le lazy render. Si l'ancre a été supprimée
// (mesh.parent null), tentative de re-résolution par stepGroupLabel — couvre le cycle
// delete→undo qui recrée un mesh neuf ; sinon l'overlay gèle sur son dernier transform.
function _pmiSync(){
  if(!_pmiState.subs.length) return;
  for(const e of _pmiState.subs){
    if(!e.anchor || !e.anchor.mesh || !e.anchor.mesh.parent){
      e.anchor = objs.find(o => o.stepGroupLabel === e.label && o.mesh && o.mesh.parent) || e.anchor;
      if(!e.anchor || !e.anchor.mesh || !e.anchor.mesh.parent) continue;   // gel
    }
    const m = e.anchor.mesh, s = e.sub;
    if(s.position.distanceToSquared(m.position) > 1e-18 ||
       Math.abs(1 - Math.abs(s.quaternion.dot(m.quaternion))) > 1e-9 ||
       s.scale.distanceToSquared(m.scale) > 1e-18){
      s.position.copy(m.position);
      s.quaternion.copy(m.quaternion);
      s.scale.copy(m.scale);
      _camDirty = true;
    }
  }
}

function _pmiBuildPanel(){
  let m = document.getElementById('pmi-modal');
  if(!m){
    m = document.createElement('div'); m.id = 'pmi-modal';
    m.style.cssText = 'display:none;position:fixed;inset:0;z-index:3000;background:rgba(0,0,0,0.45);align-items:center;justify-content:center;';
    m.addEventListener('click', e => { if(e.target === m) m.style.display = 'none'; });
    document.body.appendChild(m);
  }
  const fams = {};
  _pmiState.items.forEach((it, ix) => { (fams[it.fam] = fams[it.fam] || []).push(ix); });
  let rows = '';
  for(const f of ['datum','form','orientation','location','dimension','text','other']){
    if(!fams[f]) continue;
    const col = '#' + _PMI_FAM_COLOR[f].toString(16).padStart(6, '0');
    rows += `<div style="margin:7px 0 2px;font-weight:700;font-size:11px;color:${col}">■ ${f.toUpperCase()} <span style="opacity:.55">(${fams[f].length})</span></div>`;
    for(const ix of fams[f]){
      const it = _pmiState.items[ix];
      rows += `<label style="display:flex;gap:6px;align-items:center;font-size:11.5px;cursor:pointer;padding:1px 0">` +
        `<input type="checkbox" ${it.line.visible ? 'checked' : ''} onchange="_pmiState.items[${ix}].line.visible=this.checked;_pmiRepaint()">` +
        `<span>${_pmiEsc(it.name)}</span></label>`;
    }
  }
  if(!rows) rows = '<div style="font-size:11px;opacity:.6">No graphic annotation in this file.</div>';
  let sem = '';
  const dat = _pmiState.sem.find(s => s.kind === 'datums');
  if(dat) sem += `<div style="font-size:11.5px;margin:2px 0">Datums : <b>${dat.letters.map(_pmiEsc).join(' · ')}</b></div>`;
  for(const s of _pmiState.sem){
    if(s.kind === 'datums') continue;
    const v = (s.value !== null && s.value !== undefined) ? ` — <b>${s.dia ? '⌀ ' : ''}${_pmiEsc(s.value)} ${_pmiEsc(s.unit || '')}</b>` : '';
    const d = s.datums && s.datums.length ? ` — datums [${s.datums.map(_pmiEsc).join(',')}]` : '';
    sem += `<div style="font-size:11.5px;padding:1px 0">${s.kind === 'tol' ? '⌖' : '↔'} ${_pmiEsc(s.label)}${v}${d}</div>`;
  }
  if(!sem) sem = `<div style="font-size:11px;opacity:.6">No semantic PMI (machine-readable) in this file — 'presentation-only' variant (e.g. NIST '-tg'). Files with GEOMETRIC_TOLERANCE / DATUM display here.</div>`;
  m.innerHTML = `<div class="vb-win" style="min-width:370px;max-width:470px;padding:0">
    <div class="vb-tbar"><span>📐 PMI — 3D Annotations (AP242 / MBD)</span></div>
    <div style="padding:10px 12px;max-height:70vh;overflow:auto">
      <div style="display:flex;gap:8px;align-items:center;margin-bottom:6px">
        <label style="display:flex;gap:6px;align-items:center;font-size:12px;cursor:pointer">
          <input type="checkbox" ${(!_pmiRoot || _pmiRoot.visible) ? 'checked' : ''} onchange="if(_pmiRoot){_pmiRoot.visible=this.checked;_pmiRepaint();}">
          <b>Show PMI overlay</b></label>
        <span style="flex:1"></span>
        <button style="font:600 11px system-ui;padding:2px 8px;cursor:pointer" onclick="_pmiClear()">✕ Clear</button>
        <button style="font:600 11px system-ui;padding:2px 8px;cursor:pointer" onclick="document.getElementById('pmi-modal').style.display='none'">Close</button>
      </div>
      ${rows}
      <div style="border-top:1px solid rgba(128,128,128,.35);margin:8px 0 6px"></div>
      <div style="font-weight:700;font-size:11px;margin-bottom:3px">SEMANTIC PMI (machine-readable)</div>
      ${sem}
      <div style="font-size:10px;opacity:.5;margin-top:8px">v1 limitations: overlay independent of exploded mode · annotations follow the 1st body of their import (separately-moved multi-body not supported) · PMI text = tessellated curves as-is.</div>
    </div></div>`;
}

function _pmiClear(){
  if(_pmiRoot){
    _pmiRoot.traverse(o => { if(o.isLineSegments){ o.geometry.dispose(); o.material.dispose(); } });
    if(_pmiRoot.parent) _pmiRoot.parent.remove(_pmiRoot);
    _pmiRoot = null;
  }
  _pmiState.items.length = 0; _pmiState.sem.length = 0; _pmiState.subs.length = 0;
  const pill = document.getElementById('pmi-pill'); if(pill) pill.style.display = 'none';
  const m = document.getElementById('pmi-modal'); if(m) m.style.display = 'none';
  _pmiRepaint();
}

// ═══════════════════════════════════════════════════════════════════════════
// IMPORT IFC MEDUSA — optional native entry; default import is in ifc-import.js.
//
// Trois lignes de code, parce que tout le travail est ailleurs : MEDUSA lit
// l'IFC nativement (namespace nasifc) et rend le MEME buffer NSTP que pour un
// STEP. Tout ce qui suit — decodage, construction des maillages, couleurs par
// face, opacite, cache IndexedDB, arborescence — est strictement le chemin
// STEP, inchange.
//
// DEUX DIFFERENCES, et elles sont voulues :
//   - boosterOnly. occt-import-js ne sait PAS lire l'IFC : retomber sur le WASM
//     ne produirait qu'une erreur incomprehensible. Sans MEDUSA, on le dit.
//   - pas de decoupage Turbo. Le slicer traverse un graphe Part-21 depuis les
//     PRODUCT STEP ; les racines d'un IFC sont ailleurs. MEDUSA avale le
//     fichier entier de toute facon (10,5 Mo / 147 712 entites en 13 s).
async function importIFCMedusa(file) {
  nasFaceColorReset();
  if (!(await _detectBooster())) {
    throw new Error('IFC import needs the MEDUSA engine — start it and try again '
                  + '(unlike STEP there is no browser fallback: the WASM reader does not speak IFC)');
  }
  nasLog('OK', `IFC: ${file.name} (${(file.size/1024/1024).toFixed(1)} MB) — native MEDUSA reader`);
  return _importSTEPSingle(file, { boosterOnly: true, ifc: true });
}
try{ window.importIFCMedusa = importIFCMedusa; }catch(e){}

// ═══════════════════════════════════════════════════════════════════════════
// [29/09] STEP TURBO — lecture exacte d'un gros fichier sans MEDUSA.
//
// Le fichier est découpé par stepSliceAssembly (ci-dessus) en tranches qui
// portent chacune toute la structure d'assemblage et la géométrie d'une partie
// des pièces ; les tranches sont lues en parallèle par le pool de workers OCCT,
// puis leurs maillages passent UNE seule fois dans le pipeline d'import normal
// (_importSTEPSingle) : un seul centrage global, un seul groupe dans l'arbre,
// un seul cache de géométrie pour le fichier entier.
//
// Ce qui a été remplacé : chaque tranche était importée comme un fichier à part
// — recentrée sur SA propre boîte (les pièces de tranches différentes ne se
// retrouvaient donc pas à leur place relative), rangée dans son propre groupe
// « … [chunk k-N].step », puis dédoublonnée par boîte englobante. Mesuré le
// 29/09 sur Stealthburner_CW2 (26,7 Mo, lu par le même occt-import-js) : 684
// corps au lieu de 198 avant déduplication.
//
// Contrôlé le 29/09 avec le même occt-import-js et les réglages de NASSCAD :
// import en tranches = import entier, instance par instance (nom, couleur,
// position, triangle pour triangle) — Rocky_House 161/161 (6 tranches),
// as1-oc-214 et as1_pe_203 18/18 (une pièce par tranche). Stealthburner 198/198
// (même maillage à finesse égale ; en réglage normal, une de ses pièces gonfle
// la boîte d'OCCT et l'import entier maille tout à 15 mm près — en tranches,
// les pièces qui ne la côtoient pas sont maillées plus fin). Là où l'import
// entier échoue, le Turbo lit tout : Cruise_Assembly (42 Mo) 2 873 corps SANS
// UN triangle d'un bloc, tous maillés en tranches ; Scania-8x4 (295 Mo) 1 449
// corps, le compte de MEDUSA ; moteur Scania V8 (374 Mo) 1 295 corps, autant
// que la structure du fichier en déclare, 0 triangle d'un bloc.
// ═══════════════════════════════════════════════════════════════════════════

// Taille visée d'une tranche : ne dépend QUE du fichier (pas de la machine) —
// le même fichier est découpé pareil partout, donc maillé pareil partout.
function _stepTurboChunkTarget(fileBytes){
  return Math.min(32 * 1048576, Math.max(16 * 1048576, Math.ceil(fileBytes / 12)));
}

// Lecture d'une tranche sur le pool. Différence avec _readStepFileUncached :
// un worker dont la lecture a échoué est REMPLACÉ, pas réutilisé — un module
// WASM qui a manqué de mémoire (abort) reste inutilisable, et chaque tranche
// suivante qui tomberait dessus échouerait à son tour.
async function _stepTurboReadChunk(buffer, params){
  const slot = await _stepPoolAcquire();
  if(!slot){
    const occt = await _getOcct();
    try { return occt.ReadStepFile(new Uint8Array(buffer), params); }
    catch(e){ _occtInst = null; throw e; }
  }
  const id = ++_stepJobId;
  const bytes = buffer.byteLength;
  return new Promise((resolve, reject) => {
    const retire = () => { slot.dead = true; slot.ready = false; try { slot.worker.terminate(); } catch(e){ /* déjà arrêté */ } };
    const wdMs = Math.round((_STEP_WORKER_WATCHDOG_BASE || 25 * 60 * 1000)
      + Math.max(0, bytes - 50 * 1048576) / (50 * 1048576) * 60000);
    const tWdog = setTimeout(() => {
      slot.cbs.delete(id); retire();
      reject(new Error(`timeout after ${Math.round(wdMs / 60000)} min`));
    }, wdMs);
    slot.cbs.set(id, {
      resolve: r => { clearTimeout(tWdog); resolve(r); },
      reject:  e => { clearTimeout(tWdog); retire(); reject(e); }
    });
    slot.worker.postMessage({ type: 'read', id, buffer, params }, [buffer]);
  });
}

// Après un Turbo, les workers gardent le tas WASM de leur plus grosse tranche
// (une mémoire WebAssembly ne rétrécit jamais) : plusieurs Go immobilisés pour
// rien. Les workers libres sont arrêtés ; le pool les recrée à la demande.
function _stepPoolTrim(){
  for(const s of _stepPool){
    if(!s || s.dead || s.busy) continue;
    s.dead = true; s.ready = false;
    try { s.worker.terminate(); } catch(e){ /* déjà arrêté */ }
  }
}

// Un corps qui a des faces mais pas un triangle : le maillage a échoué (vu sur
// Cruise_Assembly lu d'un bloc : 2 873 corps, 0 triangle, sans aucune erreur).
function _stepMeshUntriangulated(m){
  const ix = m && m.index && m.index.array;
  return !(ix && ix.length) && !!(m && ((m.brep_faces && m.brep_faces.length) || (m.faces && m.faces.length)));
}
function _stepResultUntriangulated(res){
  const ms = res && res.meshes;
  if(!ms || !ms.length) return false;
  let faced = 0;
  for(const m of ms){
    const ix = m.index && m.index.array;
    if(ix && ix.length) return false;
    if(_stepMeshUntriangulated(m)) faced++;
  }
  return faced > 0;
}

// Ordre final des corps : chemin dans l'arbre d'assemblage (identique dans
// toutes les tranches), puis nom, puis position. Il ne dépend pas du découpage
// — les numéros « _N » des objets sont les mêmes d'une machine à l'autre.
function _stepTurboSortKeys(res){
  const path = new Array(res.meshes.length).fill('');
  const walk = (node, p, depth) => {
    if(!node || depth > 200) return;
    const q = p + '/' + (node.name || '');
    for(const mi of (node.meshes || [])) if(mi >= 0 && mi < path.length) path[mi] = q;
    for(const c of (node.children || [])) walk(c, q, depth + 1);
  };
  walk(res.root, '', 0);
  return res.meshes.map((m, i) => {
    const p = m.attributes && m.attributes.position && m.attributes.position.array;
    let cx = 0, cy = 0, cz = 0;
    if(p && p.length){
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      for(let k = 0; k < p.length; k += 3){
        const x = p[k], y = p[k + 1], z = p[k + 2];
        if(x < x0) x0 = x; if(x > x1) x1 = x; if(y < y0) y0 = y; if(y > y1) y1 = y; if(z < z0) z0 = z; if(z > z1) z1 = z;
      }
      cx = Math.round((x0 + x1) * 500) / 1000; cy = Math.round((y0 + y1) * 500) / 1000; cz = Math.round((z0 + z1) * 500) / 1000;
    }
    return { m, p: path[i], n: m.name || '', cx, cy, cz };
  });
}

// [23/10] Arbre d'assemblage du Turbo : pour chaque maillage d'une tranche, son
// chemin dans l'arbre de CETTE tranche — nom de chaque nœud et rang parmi les
// frères du même nom (le document exclu). Chaque tranche porte le squelette
// entier de l'assemblage : ces chemins désignent donc les mêmes instances d'une
// tranche à l'autre, et _stepTurboRead les fusionne en une seule table.
function _stepTurboNodePaths(res){
  const out = new Array(res.meshes.length).fill(null);
  const walk = (node, path, depth) => {
    if(!node || depth > 200) return;
    for(const mi of (node.meshes || [])) if(mi >= 0 && mi < out.length) out[mi] = path;
    const occ = new Map();
    for(const c of (node.children || [])){
      const nm = String((c && c.name) || ''), o = occ.get(nm) || 0;
      occ.set(nm, o + 1);
      walk(c, path.concat([{ n: nm, o, a: !!(c && c.children && c.children.length) }]), depth + 1);
    }
  };
  walk(res.root, [], 0);
  return out;
}

// Coupe d'une tranche en échec : entre pièces tant qu'il y en a plusieurs ;
// dans une pièce seule, seulement si elle est découpable (des solides d'une
// même représentation, cf. stepSliceAssembly), deux solides au moins de chaque
// côté. Sinon null : la pièce est signalée, pas lue de travers.
function _stepTurboSplit(S, seeds){
  const us = S.unitsOfSeeds(seeds);
  if(us.length > 1){
    const first = new Set(us.slice(0, us.length >> 1));
    return [seeds.filter(s => first.has(S.seedUnit(s))), seeds.filter(s => !first.has(S.seedUnit(s)))];
  }
  if(us.length === 1 && S.unitSplittable(us[0]) && seeds.length >= 4){
    const h = seeds.length >> 1;
    return [seeds.slice(0, h), seeds.slice(h)];
  }
  return null;
}

// Décodage d'un gros fichier pour le Turbo. Au-delà de ~512 Mo, une chaîne
// JavaScript ne peut pas le contenir : on le dit, MEDUSA le lit sans ce passage.
function _stepDecodeBig(buffer, file){
  try { return _bytesToLatin1Str(new Uint8Array(buffer)); }
  catch(e){
    throw new Error(`${file.name} (${(file.size / 1048576).toFixed(0)} MB) is too large for the browser reader (${e.message}) — start MEDUSA to import it`);
  }
}

// Lit toutes les tranches du plan. Une tranche qui échoue par manque de mémoire
// (ou rendue sans un triangle) est coupée en deux et relue ; ce qui ne peut pas
// être lu est signalé par le nom de la pièce — jamais perdu en silence.
async function _stepTurboRead(S, params, fileName){
  const queue = S.plan.map((p, i) => ({ seeds: p.seeds, tag: String(i + 1) }));
  const planned = queue.length;
  const maxSplits = planned * 3 + 8;
  const got = [], failed = [];
  let inFlight = 0, done = 0, splits = 0, bodies = 0;
  const t0 = performance.now();
  const conc = Math.max(1, Math.min(_STEP_POOL_MAX, planned));   // un worker par tranche en vol, jamais plus que le pool
  // [26/11] Couleurs de faces sans MEDUSA, tranche par tranche. occt-import-js ne
  // rend aucune couleur de face, et sur le moteur Scania V8 (374 Mo, au-delà des
  // 300 Mo que l'OpenCascade complet relit d'un bloc) il manquait aussi la moitié
  // des couleurs de corps : carter du turbo gris au lieu d'orange, 18 % des
  // triangles à la couleur par défaut. Chaque tranche est un STEP complet (tout
  // l'assemblage + la géométrie de ses pièces) : XCAF la relit dans un Worker et
  // ses couleurs sont posées sur SES maillages (même repère), avant la
  // normalisation sRGB. Deux relectures XCAF au plus en parallèle (mémoire) ; le
  // texte de la tranche est régénéré au moment d'y passer plutôt que gardé.
  const fcOn = typeof _stepWasmFaceColours === 'function' && typeof _stepApplyFaceColours === 'function';
  const fcJobs = []; let fcActive = 0, fcFaces = 0, fcBodies = 0, fcDone = 0;
  const fcSlot = async (fn) => {
    while(fcActive >= 2) await new Promise(r => setTimeout(r, 100));
    fcActive++;
    try { return await fn(); } finally { fcActive--; }
  };
  const labels = seeds => {
    const us = S.unitsOfSeeds(seeds);
    return us.slice(0, 4).map(u => S.unitLabel(u)).join(', ') + (us.length > 4 ? `… (${us.length} parts)` : '');
  };
  const progress = () => showSpinner('STEP Turbo',
    `${fileName} — ${done}/${planned + splits} chunk(s) read, ${bodies} bod${bodies > 1 ? 'ies' : 'y'}…`,
    'indeterminate');
  async function loop(){
    for(;;){
      if(!queue.length){
        if(inFlight === 0) return;
        await new Promise(r => setTimeout(r, 50));
        continue;
      }
      const job = queue.shift();
      inFlight++;
      const tj = performance.now();
      try {
        let bytes = _latin1StrToBytes(S.emitSeeds(job.seeds));
        const mb = (bytes.length / 1048576).toFixed(1);
        let res = await _stepTurboReadChunk(bytes.buffer, params);
        bytes = null;
        if(!res || !res.success) throw new Error('the reader returned no result');
        if(_stepResultUntriangulated(res)) throw new Error(`${res.meshes.length} bodies without a single triangle`);
        if(fcOn){
          const r0 = res, seeds0 = job.seeds;
          fcJobs.push(fcSlot(() => _stepWasmFaceColours(_latin1StrToBytes(S.emitSeeds(seeds0)).buffer))
            .then(fc => { const ap = fc ? _stepApplyFaceColours(r0, fc) : 0; if(ap){ fcFaces += ap.nFace; fcBodies += ap.nBody; } })
            .catch(e => nasLog('INFO', `STEP Turbo: colours of chunk ${job.tag} not read (${(e && e.message) || e})`))
            .then(() => { _srgbNormalizeMeshColors(r0); fcDone++; }));
        } else _srgbNormalizeMeshColors(res);
        const keys = _stepTurboSortKeys(res);
        const nps = _stepTurboNodePaths(res);   // [23/10] arbre d'assemblage, fusionné plus bas
        keys.forEach((k, i) => { k.np = nps[i]; });
        for(const k of keys) if(k.m.index && k.m.index.array && k.m.index.array.length) got.push(k);
        done++; bodies += keys.length;
        nasLog('DBG', `STEP Turbo: chunk ${job.tag} (${mb} MB, ${job.seeds.length} bodies' geometry) read — `
          + `${res.meshes.length} mesh(es) in ${((performance.now() - tj) / 1000).toFixed(1)} s`);
      } catch(e){
        const msg = (e && e.message) || String(e);
        // Recoupe seulement quand une tranche plus petite a une chance de passer
        // (mémoire, maillage vide) — pas sur un délai dépassé ni une erreur qui
        // se reproduirait à l'identique — et jamais plus de maxSplits fois.
        const halves = (splits < maxSplits && /memory|abort|out of bounds|allocat|enlarge|OOM|crash|RangeError|single triangle|no result/i.test(msg))
          ? _stepTurboSplit(S, job.seeds) : null;
        if(halves){
          queue.unshift({ seeds: halves[0], tag: job.tag + 'a' }, { seeds: halves[1], tag: job.tag + 'b' });
          splits++;
          nasLog('WARN', `STEP Turbo: chunk ${job.tag} failed (${msg}) — split in two and read again`);
        } else {
          failed.push({ label: labels(job.seeds), msg, bodies: job.seeds.length });
          nasLog('ERROR', `STEP Turbo: « ${labels(job.seeds)} » could not be read (${msg})`);
        }
      } finally { inFlight--; }
      progress();
      await _breathe();
    }
  }
  progress();
  await Promise.all(Array.from({ length: conc }, loop));
  if(fcJobs.length){
    const tc = performance.now();
    const tick = setInterval(() => showSpinner('STEP Turbo', `${fileName} — colours: ${fcDone}/${fcJobs.length} chunk(s)…`, 'indeterminate'), 500);
    try { await Promise.all(fcJobs); } finally { clearInterval(tick); }
    if(fcFaces || fcBodies) nasLog('OK', `STEP Turbo colours (browser, full OCCT): ${fcFaces.toLocaleString()} face colour(s)`
      + (fcBodies ? `, ${fcBodies} body colour(s) the reader had missed` : '') + ` applied — ${fcJobs.length} chunk(s), ${_fmtDur(Math.round(performance.now() - tc))} after the geometry`);
  }
  _stepPoolTrim();
  got.sort((a, b) => a.p < b.p ? -1 : a.p > b.p ? 1 : a.n < b.n ? -1 : a.n > b.n ? 1
    : (a.cx - b.cx) || (a.cy - b.cy) || (a.cz - b.cz));
  // [23/10] Les chemins des tranches fusionnés en UNE table d'assemblage : un
  // nœud par chemin (nom, et rang parmi les frères du même nom), créé dans l'ordre
  // final des corps — un parent précède donc toujours ses enfants.
  const table = [], ids = new Map();
  for(const k of got){
    if(!k.np || !k.np.length) continue;
    let parent = -1, key = '';
    for(const s of k.np){
      key += '\u0001' + s.n + '\u0002' + s.o;
      let id = ids.get(key);
      if(id === undefined){
        id = table.length; ids.set(key, id);
        table.push(s.a ? { p: parent, n: s.n || 'Assembly', a: 1 } : { p: parent, n: s.n || 'Body' });
      }
      parent = id;
    }
    k.m.node = parent;
  }
  return { success: true, meshes: got.map(k => k.m), asmLevel: 1,
    ...(table.length ? { assembly: { v: 1, nodes: table } } : {}),
    turbo: { chunks: done, planned, splits, failed, ms: Math.round(performance.now() - t0), workers: conc } };
}

// Découpe + lecture, appelé par _importSTEPSingle avec le texte latin1 du fichier.
async function _stepTurboImportRead(text, fileName, fileBytes, params, perf){
  showSpinner('STEP Turbo', `${fileName} — analyzing the assembly structure…`, 'indeterminate');
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));   // spinner peint avant le calcul synchrone
  const tS = performance.now();
  const target = _stepTurboChunkTarget(fileBytes);
  let S;
  try { S = stepSliceAssembly(text, target); }
  catch(e){
    // Structure non reconnue : lecture d'un bloc, comme avant le Turbo.
    nasLog('WARN', `STEP Turbo: slicing impossible (${e.message}) — the file is read in one go`);
    return _readStepFileUncached(_latin1StrToBytes(text).buffer, params)
      .then(r => { r = _stepAsmFromOcct(_srgbNormalizeMeshColors(r)); if(r) r.asmLevel = 1; return r; });   // [23/10]
  }
  const I = S.info;
  _stepPerfMark(perf, 'Turbo slicing', performance.now() - tS,
    `${I.units} parts, ${I.seeds} bodies' geometry, ${S.plan.length} chunks`);
  nasLog('OK', `STEP Turbo: ${fileName} — ${I.units} part(s) spread over ${S.plan.length} chunk(s) of ≈${(target / 1048576).toFixed(target < 10 * 1048576 ? 1 : 0)} MB, `
    + `each carrying the whole assembly structure (${(I.skeletonBytes / 1024).toFixed(0)} KB): every instance is read once, `
    + `in place — sliced in ${((performance.now() - tS) / 1000).toFixed(1)} s`);
  const tR = performance.now();
  const res = await _stepTurboRead(S, params, fileName);
  S.release();
  const T = res.turbo;
  _stepPerfMark(perf, 'parsing (OCCT WASM, Turbo)', performance.now() - tR,
    `${T.chunks} chunks, ${res.meshes.length} bodies, workers ×${T.workers}`);
  nasLog('OK', `STEP Turbo: ${res.meshes.length} bodies read from ${T.chunks} chunk(s) in ${_fmtDur(T.ms)}`
    + (T.splits ? ` — ${T.splits} chunk(s) split and read again` : ''));
  if(T.failed.length){
    const names = T.failed.map(f => f.label).join(' ; ');
    nasLog('ERROR', `STEP Turbo: ${T.failed.length} body(ies) could not be read by the browser reader — ${names}`);
    try { _csgLog(`⚠ ${T.failed.length} body(ies) not imported — start MEDUSA to read them`); } catch(e){}
    _nasAlert(`⚠ STEP Turbo: ${T.failed.length} body(ies) could not be read by the browser reader:\n${names}\n\n`
      + `Everything else was imported. Start MEDUSA to read the whole file natively.`);
  }
  return res;
}

// [25/11] TORES FUSEAUX À LA LECTURE, SANS MEDUSA (cf. restrictSpindleTori, nasscad_medusa.cpp).
// Une DEGENERATE_TOROIDAL_SURFACE de grand rayon R < petit rayon r se recoupe
// elle-même : sa « pomme » (select_outer = .T.) et son « citron » (.F.) se
// rejoignent aux deux sommets, sur l'axe. Le lecteur d'OCCT ignore select_outer
// et prend le tore entier ; une face bornée seulement par un sommet (VERTEX_LOOP)
// ou qui en atteint un sommet est alors lue sur la mauvaise partie, ou sur les
// deux. Même correctif que MEDUSA, sur le texte avant toute lecture : la face est
// posée sur une RECTANGULAR_TRIMMED_SURFACE de sa partie (v dans ±acos(−R/r) pour
// la pomme, le reste pour le citron), la partie étant celle que disent les sommets
// de ses arêtes, select_outer ne décidant que s'ils sont tous sur l'axe.
// Rend null quand il n'y a rien à faire, sinon { text, n, contradicted, split, skipped }.
function _stepSpindleRestrictText(text){
  if(text.indexOf('DEGENERATE_TOROIDAL_SURFACE') < 0) return null;
  const d0 = text.search(/\bDATA\s*;/); if(d0 < 0) return null;
  // Index des entités : id → [début du corps, fin (avant le ;)].
  const ids = [], st = [], en = [];
  let i = d0, n = text.length, maxId = 0;
  while(i < n){
    const h = text.indexOf('#', i); if(h < 0) break;
    let j = h + 1, id = 0; while(j < n){ const c = text.charCodeAt(j); if(c < 48 || c > 57) break; id = id * 10 + c - 48; j++; }
    if(j === h + 1){ i = h + 1; continue; }
    while(j < n && text.charCodeAt(j) <= 32) j++;
    if(text[j] !== '='){ i = j; continue; }
    j++; while(j < n && text.charCodeAt(j) <= 32) j++;
    const s = j; let q = false;
    for(; j < n; j++){ const c = text.charCodeAt(j); if(c === 39) q = !q; else if(c === 59 && !q) break; }
    ids.push(id); st.push(s); en.push(j); if(id > maxId) maxId = id;
    i = j + 1;
    if(/^\s*ENDSEC\s*;/.test(text.slice(i, i + 32))) break;
  }
  const at = new Map(); for(let k = 0; k < ids.length; k++) at.set(ids[k], k);
  const body = (id) => { const k = at.get(id); return k === undefined ? '' : text.slice(st[k], en[k]); };
  const refs = (b) => { const o = []; b.replace(/#(\d+)/g, (_, d) => { o.push(+d); return ''; }); return o; };
  const num = (s) => parseFloat(String(s).replace(/[dD]/, 'E'));
  const pt = (id) => { const m = /^CARTESIAN_POINT\s*\(\s*'(?:[^']|'')*'\s*,\s*\(([^()]*)\)\s*\)$/.exec(body(id)); if(!m) return null; const v = m[1].split(',').map(num); return v.length >= 3 && v.slice(0, 3).every(isFinite) ? v : null; };
  const dir = (id) => { const m = /^DIRECTION\s*\(\s*'(?:[^']|'')*'\s*,\s*\(([^()]*)\)\s*\)$/.exec(body(id)); if(!m) return null; const v = m[1].split(',').map(num); return v.length >= 3 && v.slice(0, 3).every(isFinite) ? v : null; };
  // Unité d'angle des contextes (facteur vers le radian) ; plusieurs différentes : on ne touche à rien.
  let af = -1, mixed = false;
  for(let k = 0; k < ids.length; k++){
    const b = text.slice(st[k], en[k]);
    const g = /GLOBAL_UNIT_ASSIGNED_CONTEXT\s*\(\s*\(([^()]*)\)/.exec(b); if(!g) continue;
    for(const u of refs(g[1])){
      const ub = body(u); if(ub.indexOf('PLANE_ANGLE_UNIT') < 0) continue;
      let f = 1;
      const cb = /CONVERSION_BASED_UNIT\s*\(\s*'(?:[^']|'')*'\s*,\s*#(\d+)\s*\)/.exec(ub);
      if(cb){ const mm = /\(\s*([-+0-9.EeDd]+)\s*\)/.exec(body(+cb[1])); f = mm ? num(mm[1]) : NaN; }
      if(!(f > 0) || !isFinite(f)) continue;
      if(af < 0) af = f; else if(Math.abs(f - af) > 1e-12 * af) mixed = true;
    }
  }
  if(af < 0) af = 1;
  const edits = [], add = []; let nf = 0, contradicted = 0, split = 0, skipped = 0, next = maxId;
  const made = new Map();
  const fmt = (v) => { let s = String(+(+v).toPrecision(15)); if(s.indexOf('.') < 0 && s.indexOf('e') < 0) s += '.'; return s.replace('e', 'E'); };
  for(let k = 0; k < ids.length; k++){
    const b = text.slice(st[k], en[k]);
    const fm = /^(ADVANCED_FACE|FACE_SURFACE)\s*\(\s*'(?:[^']|'')*'\s*,\s*\(([^()]*)\)\s*,\s*#(\d+)\s*,/.exec(b);
    if(!fm) continue;
    const sid = +fm[3], sb = body(sid);
    const dm = /^DEGENERATE_TOROIDAL_SURFACE\s*\(\s*'(?:[^']|'')*'\s*,\s*#(\d+)\s*,\s*([^,]+),\s*([^,]+),\s*\.(T|F)\.\s*\)$/.exec(sb);
    if(!dm) continue;
    const R = Math.abs(num(dm[2])), r = Math.abs(num(dm[3])), sel = dm[4] === 'T';
    if(!(R < r)) continue;
    const ax = /^AXIS2_PLACEMENT_3D\s*\(\s*'(?:[^']|'')*'\s*,\s*#(\d+)\s*,\s*(#\d+|\$)/.exec(body(+dm[1]));
    const C = ax && pt(+ax[1]); if(!C) continue;
    let Z = ax[2] !== '$' ? dir(+ax[2].slice(1)) : [0, 0, 1]; if(!Z) continue;
    const zl = Math.hypot(Z[0], Z[1], Z[2]); if(!(zl > 0)) continue; Z = Z.map(x => x / zl);
    const hgt = Math.sqrt(r * r - R * R);
    let vertexLoop = false, atApex = false, nA = 0, nL = 0;
    const classify = (vid) => {
      const vm = /^VERTEX_POINT\s*\(\s*'(?:[^']|'')*'\s*,\s*#(\d+)\s*\)$/.exec(body(vid)); if(!vm) return;
      const p = pt(+vm[1]); if(!p) return;
      const w = [p[0] - C[0], p[1] - C[1], p[2] - C[2]], z = w[0] * Z[0] + w[1] * Z[1] + w[2] * Z[2];
      const dd = Math.hypot(w[0] - Z[0] * z, w[1] - Z[1] * z, w[2] - Z[2] * z);
      if(dd <= 1e-4 * r && Math.abs(Math.abs(z) - hgt) <= 1e-4 * r){ atApex = true; return; }
      const ea = Math.abs(Math.hypot(dd - R, z) - r), el = Math.abs(Math.hypot(dd + R, z) - r);
      if(Math.min(ea, el) > 1e-2 * r) return;
      if(Math.abs(ea - el) <= 10 * Math.min(ea, el) + 1e-9 * r) return;
      if(ea < el) nA++; else nL++;
    };
    for(const fb of refs(fm[2])){
      const bm = /^FACE_(?:OUTER_)?BOUND\s*\(\s*'(?:[^']|'')*'\s*,\s*#(\d+)/.exec(body(fb)); if(!bm) continue;
      const lb = body(+bm[1]);
      if(/^VERTEX_LOOP\s*\(/.test(lb)){ vertexLoop = true; continue; }
      const el = /^EDGE_LOOP\s*\(\s*'(?:[^']|'')*'\s*,\s*\(([^()]*)\)/.exec(lb); if(!el) continue;
      for(const oe of refs(el[1])){
        const om = /^ORIENTED_EDGE\s*\(\s*'(?:[^']|'')*'\s*,\s*[^,]+,\s*[^,]+,\s*#(\d+)/.exec(body(oe)); if(!om) continue;
        let e = +om[1]; const inner = /^ORIENTED_EDGE\s*\(\s*'(?:[^']|'')*'\s*,\s*[^,]+,\s*[^,]+,\s*#(\d+)/.exec(body(e)); if(inner) e = +inner[1];
        const ec = /^EDGE_CURVE\s*\(\s*'(?:[^']|'')*'\s*,\s*#(\d+)\s*,\s*#(\d+)/.exec(body(e)); if(!ec) continue;
        classify(+ec[1]); classify(+ec[2]);
      }
    }
    if(!vertexLoop && !atApex) continue;           // loin de l'axe, bornée par ses arêtes : OCCT la lit bien
    if(mixed){ skipped++; continue; }
    if(nA && nL){ split++; continue; }
    const side = nA ? 1 : nL ? 0 : -1;
    const outer = side < 0 ? sel : side === 1;
    if(side >= 0 && outer !== sel) contradicted++;
    const key = sid + ':' + outer;
    let tid = made.get(key);
    if(!tid){
      const vs = Math.acos(-R / r);
      tid = ++next; made.set(key, tid);
      add.push('#' + tid + "=RECTANGULAR_TRIMMED_SURFACE('',#" + sid + ',0.,' + fmt(2 * Math.PI / af) + ','
        + fmt((outer ? -vs : vs) / af) + ',' + fmt((outer ? vs : 2 * Math.PI - vs) / af) + ',.T.,.T.);');
    }
    // Référence de surface de la face : remplacée en place (position exacte dans le corps).
    const off = st[k] + fm[0].lastIndexOf('#' + sid);
    edits.push([off, off + ('#' + sid).length, '#' + tid]);
    nf++;
  }
  if(!nf) return { text: null, n: 0, contradicted, split, skipped };
  edits.sort((a, b) => a[0] - b[0]);
  const out = []; let p = 0;
  for(const [s, e, t] of edits){ out.push(text.slice(p, s), t); p = e; }
  // Nouvelles surfaces : juste avant la fin de la section DATA (après la dernière entité).
  const last = en[en.length - 1] + 1;
  out.push(text.slice(p, last), '\n' + add.join('\n'), text.slice(last));
  return { text: out.join(''), n: nf, contradicted, split, skipped };
}
// Octets ↔ texte un pour un (latin-1 strict : aucun octet n'est réinterprété).
function _stepHasSpindle(u8){
  const k = 'DEGENERATE_TOROIDAL_SURFACE', c0 = k.charCodeAt(0), L = k.length;
  for(let i = u8.indexOf(c0); i >= 0 && i + L <= u8.length; i = u8.indexOf(c0, i + 1)){
    let j = 1; while(j < L && u8[i + j] === k.charCodeAt(j)) j++;
    if(j === L) return true;
  }
  return false;
}
const _stepSpindleHashes = new Set();          // fichiers lus restreints : clés de cache distinctes
function _stepSpindlePatch(buffer){
  const u8 = new Uint8Array(buffer);
  if(!_stepHasSpindle(u8)) return null;
  let s = ''; for(let i = 0; i < u8.length; i += 32768) s += String.fromCharCode.apply(null, u8.subarray(i, i + 32768));
  const r = _stepSpindleRestrictText(s); s = null;
  if(!r || !r.text) return r;
  const o = new Uint8Array(r.text.length);
  for(let i = 0; i < r.text.length; i++) o[i] = r.text.charCodeAt(i) & 255;
  r.text = null; r.buffer = o.buffer;
  return r;
}

async function importSTEP(file) {
  nasFaceColorReset();   // [11/09] compteurs couleurs par face, remis a zero par import
  // [NEW V4.4.0 03/07] Normalisation conteneur AVANT la décision de slicing : un
  // .stpz de 30 MB peut cacher un Part 21 de 300 MB — la taille pertinente pour le
  // seuil Turbo est celle du payload décompressé, pas celle du conteneur.
  file = await _stepNormalizeFile(file);
  // [29/09] Au-delà du seuil : MEDUSA d'abord (fichier entier, natif), sinon
  // Turbo exact dans le navigateur — les deux décidés dans _importSTEPSingle,
  // APRÈS le cache de géométrie : un gros fichier déjà importé ressort du cache
  // sans être relu ni découpé. (Avant : le repli MEDUSA → découpage n'avait
  // jamais lieu — l'échec de MEDUSA était avalé par _importSTEPSingle, qui
  // affichait une erreur au lieu de passer au Turbo.)
  if (file.size <= _STEP_SLICE_THRESHOLD) return _importSTEPSingle(file);
  return _importSTEPSingle(file, { big: true });
}

// [14/11] IGES (.igs / .iges) — entrée du dispatcher importMesh et de NassScript.
// Par MEDUSA quand il tourne et l'annonce (cf. _medusaReadsIges) : lecteur natif,
// progression, B-Rep exact gardé pour l'export STEP et la mesure. Sinon dans le
// navigateur par occt-import-js (ReadIgesFile, déjà dans le module embarqué) :
// fonctionne sans moteur et hors ligne, l'export STEP travaille alors sur le maillage.
async function importIGES(file){
  nasFaceColorReset();
  return _importSTEPSingle(file, { iges: true });
}
try{ window.importIGES = importIGES; }catch(e){}

async function _importSTEPSingle(file, _impOpts){
  // [14/11] IGES (.igs/.iges) : même pipeline que le STEP à partir du résultat du
  // lecteur (couture, réparation, lissage, couleurs par face, cache de géométrie) ;
  // ce qui lit du Part-21 (schéma, PMI, déclaration, Turbo) est sauté.
  const _isIges = !!(_impOpts && _impOpts.iges);
  const _fmtName = _isIges ? 'IGES' : 'STEP';
  const _spPost = `Import ${_fmtName} (OCCT)`;   // titre du spinner après la lecture (réparation, lissage)
  showSpinner((_impOpts && _impOpts.ifc) ? 'Import IFC (MEDUSA)' : `Import ${_fmtName} (OCCT)`, file.name);
  const t0 = performance.now();
  const _perf = _stepPerfNew(file.name); // [PERF 17/09] cf. _stepPerfReport() dans le finally
  const _stepGroupId = 'stepgrp_' + (++_stepGroupSeq);
  const _seenN = (_stepFilenameSeen.get(file.name) || 0) + 1;
  _stepFilenameSeen.set(file.name, _seenN);
  const _stepGroupLabel = _seenN > 1 ? `${file.name} (${_seenN})` : file.name;
  const _big = !!(_impOpts && _impOpts.big) && !(_impOpts && _impOpts.ifc) && !_isIges;
  let _bigText = null, _turboInfo = null;
  try {
    let buffer=null;
    if(!_isIges && file.size>64*1048576 && window.electronAPI?.prepareStepFile && await _detectBooster()){
      try{buffer=await electronAPI.prepareStepFile(file);}catch(error){nasLog('WARN','Direct disk transport unavailable: '+error.message);}
    }
    if(!buffer)buffer=await file.arrayBuffer();
    if(buffer.nasscadFileToken)nasLog('OK','STEP file streamed from disk to Medusa; no full source buffer in the 3D view.');
    // [NEW V4.2.7 19/06] Détection schéma STEP — diagnostic only, header ASCII en clair
    // (ISO 10303-21). N'influence rien pour l'instant — juste de la visibilité avant
    // d'éventuellement adapter la stratégie de repair par schéma/exportateur plus tard.
    let _stepSchema = '?';
    try {
      const _head = new TextDecoder('ascii').decode(buffer.nasscadFileToken?buffer.head:new Uint8Array(buffer, 0, Math.min(4096, buffer.byteLength)));
      const _sm = _head.match(/FILE_SCHEMA\s*\(\s*\(\s*'([^']+)'/i);
      if(_sm){
        const _proto = _sm[1].toUpperCase();
        // [NEW V4.4.0 03/07] Mapping élargi : les schémas ed2 (AP203e2 s'appelle
        // CONFIGURATION_CONTROL_3D_DESIGN_ED2_MIM_LF — l'ancien test CONFIG_CONTROL_DESIGN
        // ne le matchait pas), AP242 sans préfixe, et AP209 (analyse structurelle).
        if(_proto.includes('AP242') || _proto.includes('MANAGED_MODEL_BASED')) _stepSchema = 'AP242';
        else if(_proto.includes('AUTOMOTIVE_DESIGN')) _stepSchema = 'AP214';
        else if(_proto.includes('CONFIG_CONTROL_DESIGN') || _proto.includes('CONFIGURATION_CONTROL')) _stepSchema = 'AP203';
        else if(_proto.includes('STRUCTURAL_ANALYSIS_DESIGN')) _stepSchema = 'AP209';
        else _stepSchema = _proto.slice(0,40);
      }
    } catch(e){ /* diagnostic only — ne bloque jamais l'import */ }
    if(_isIges) nasLog('OK', `IGES: ${file.name} — ` + ((await _medusaReadsIges()) ? 'native MEDUSA reader' : 'read by the in-browser OCCT reader'));
    else nasLog('OK', `STEP schema: ${_stepSchema} — ${file.name}`);
    // [NEW V4.4.0 03/07] Badge AP dans le titre du spinner — l'utilisateur voit ENFIN
    // quel protocole il importe au lieu d'un générique "(OCCT)".
    const _spTitle = _isIges ? 'Import IGES (OCCT)' : 'Import STEP' + (_stepSchema !== '?' ? ' ' + _stepSchema : '') + ' (OCCT)';
    // ══════════════════════════════════════════════════════════════════════
    // [PERF 17/09] CACHE DE GÉOMÉTRIE FINALE — consulté AVANT tout le reste.
    // Le hash est calculé ici, une seule fois, puis resservi plus bas au cache
    // de parsing : deux SHA-256 sur le même buffer, ce serait une seconde
    // perdue sur un gros fichier pour deux résultats identiques.
    // ══════════════════════════════════════════════════════════════════════
    const _tHash0 = performance.now();
    const _hashHex = await _stepDigestHex(buffer);
    _stepPerfMark(_perf, 'file hash', performance.now() - _tHash0,
      `${(buffer.byteLength/1024/1024).toFixed(1)} MB`);
    // [17/09] En mode FreeCAD aucune réparation n'a lieu, MEDUSA présent ou non :
    // le drapeau doit dire ce qui se PASSE, pas ce qui serait possible.
    const _repairApplied = !_STEP_LEAN_IMPORT
      && ((await _detectBooster()) || _STEP_REPAIR_CLIENT_POOL);
    // [25/11] Tores fuseaux : restreints dans le texte AVANT toute lecture (WASM, Turbo,
    // MEDUSA, et la source gardée pour l'export exact), cf. _stepSpindleRestrictText.
    if(!_isIges && !(_impOpts && _impOpts.ifc) && !buffer.nasscadFileToken){
      try{
        const _sp = _stepSpindlePatch(buffer);
        if(_sp && _sp.buffer){
          buffer = _sp.buffer;
          file = new File([_sp.buffer], file.name, { type: file.type || '', lastModified: file.lastModified });
          _stepSpindleHashes.add(_hashHex);
          nasLog('INFO', `STEP: ${_sp.n} face(s) on a spindle torus (DEGENERATE_TOROIDAL_SURFACE) read on the part the file selects`
            + (_sp.contradicted ? ` — ${_sp.contradicted} whose select_outer flag contradicts its edges (edges followed)` : ''));
        }
        if(_sp && (_sp.split || _sp.skipped)) nasLog('WARN', `STEP: ${_sp.split + _sp.skipped} face(s) on a spindle torus left as OCCT reads them`
          + (_sp.skipped ? ' (several plane angle units in the file)' : ' (vertices on both parts)'));
      }catch(e){ nasLog('WARN', 'STEP: spindle torus check skipped — ' + ((e && e.message) || e)); }
    }
    const _gk = _geoCacheKey(_hashHex, _repairApplied, _isIges);
    // [23/10] Niveau d'arbre d'assemblage que la source actuelle sait produire :
    // une entrée NSPG qui en porte moins est ignorée, puis réécrite (cf. _stepAsmNeed).
    const _asmNeed = _gk ? await _stepAsmNeed({ ifc: !!(_impOpts && _impOpts.ifc), iges: _isIges }) : 0;
    if(_gk){
      const _tG0 = performance.now();
      let _gHit = await _geoCacheGet(_gk);
      _stepPerfMark(_perf, 'geometry cache lookup', performance.now() - _tG0, _gHit ? 'HIT' : 'miss');
      if(_gHit){
        // [28/10] asmV : version des chemins d'arbre de l'entrée. Avant 2, ils ne
        // portaient ni nom de produit ni drapeaux (cf. _stepAsmPaths) : l'export
        // ne saurait pas réécrire l'arbre de ces corps. Relue une fois, réécrite.
        let _lvl = 0, _asmV = 1;
        try{ const _gm = _nspgMeta(_gHit); _lvl = _gm.asmLevel || 0; _asmV = _gm.asmV || 1; }catch(e){ /* illisible : le décodage ci-dessous le dira */ }
        if(_lvl < _asmNeed || (_asmNeed > 0 && _asmV < 2)){
          nasLog('DBG', `Geometry cache entry without the assembly tree — ${file.name} imported again to read it`);
          _gHit = null;
        }
      }
      if(_gHit){
        try{
          const _tR0 = performance.now();
          const _dec = _nspgDecode(_gHit);
          // Le scan PMI reste nécessaire : l'overlay d'annotations n'est pas de
          // la géométrie de corps, il n'est donc pas dans le NSPG. Il est peu
          // coûteux (0,1 s pour 17 Mo) et se recale sur l'offset global stocké
          // dans l'entrée — c'est pour ça qu'on le stocke.
          _pmiPending = null;
          try { _pmiPending = _isIges ? null : _pmiScanIfRelevant(buffer, file.name); }
          catch(e){ nasLog('WARN', `PMI scan failed (${e.message}) — import continues without PMI`); }
          const _n = _geoCacheRestore(_dec, file, _stepGroupId, _stepGroupLabel);
          if(_pmiPending && (_pmiPending.annotations.length || _pmiPending.semantics.length)){
            try { _pmiCommit(_pmiPending, _dec.meta.gOx || 0, _dec.meta.gOy || 0, _dec.meta.gOz || 0, _stepGroupLabel); }
            catch(e){ nasLog('WARN', `PMI overlay failed (${e.message})`); }
          }
          _pmiPending = null;
          _stepPerfMark(_perf, 'geometry restore (cache)', performance.now() - _tR0, `${_n} bodies`);
          updProps(); updOList(); updStats();
          const _cms = Math.round(performance.now() - t0);
          if(!_stepTurboBatch){ _lastImportStats = { chunks: 1, ms: _cms, label: file.name }; updStats(); }
          const _cnm = _dec.meta.nonManifoldCount || 0;
          nasLog('OK', `⚡ ${_fmtName} import from geometry cache: ${_n} mesh(es) — ${_cms} ms `
            + `(no parsing, no sewing, no repair, no smoothing: MEDUSA has nothing to read)`
            + (_cnm ? ` — ⚠ ${_cnm} non-manifold` : ''));
          _stepCacheAnnounce(file.name, file.size, 'geometry', _hashHex);   // [04/11]
          _csgLog(`✓ ${_fmtName} imported (geometry cache): ${_n} mesh(es)`
            + (_cnm ? ` — ⚠ ${_cnm} non-manifold` : ''));
          nasFaceColorReport();
          return; // l'audit déclaration↔obtenu est sauté : il compare au résultat
                  // du LECTEUR, qui n'a pas tourné. Le dire plutôt que l'inventer.
        }catch(e){
          nasLog('WARN', `Geometry cache entry unreadable (${e.message}) — purged, falling back to a full import`);
          _stepCacheDelete(_gk);
        }
      }
    }
    // [NEW V4.4.0 03/07] Scan PMI + géométrie tessellée — impérativement AVANT le
    // transfert du buffer au Worker (postMessage transfer = ArrayBuffer détaché).
    _pmiPending = null;
    const _tPmi0 = performance.now();
    try { _pmiPending = _isIges ? null : _pmiScanIfRelevant(buffer, file.name); }
    catch(e){ nasLog('WARN', `PMI scan failed (${e.message}) — import continues without PMI`); }
    _stepPerfMark(_perf, 'PMI scan', performance.now() - _tPmi0);
    // [16/09] Ce que le fichier DÉCLARE, lu avant tout calcul géométrique — et
    // impérativement ici, avant que le transfert au Worker ne détache le buffer.
    // Sans ce relevé, « ⚠ non manifold » est une opinion sans référence ; avec
    // lui, c'est une contradiction chiffrée entre ce que le fichier affirme et
    // ce que l'import a produit. Mesuré : 0,1 s pour 17 Mo, 0,6 s pour 40 Mo —
    // négligeable devant les 28 s et 110 s des imports correspondants.
    _stepDeclared = null;
    _stepAlphaTable = null;
    // [29/09] Gros fichier sans MEDUSA : texte latin1 décodé UNE fois, servi à
    // la passe de déclaration ET au découpage Turbo (nasStepDeclared accepte une
    // chaîne). Avec MEDUSA rien n'est décodé ici : le buffer lui part tel quel.
    const _medusaForBig = _big && await _detectBooster();
    if(_big && !_medusaForBig){
      showSpinner('Import STEP', `${file.name} — reading ${(file.size / 1048576).toFixed(0)} MB…`, 'indeterminate');
      await _breathe();
      _bigText = _stepDecodeBig(buffer, file);
    }
    const _tDecl0 = performance.now();
    try { if(_isIges){ /* [14/11] pas de Part-21 à relever dans un IGES */ } else if(buffer.nasscadFileToken){nasLog('INFO','Full STEP declaration scan skipped for direct disk transport; geometry and colours are read by Medusa.');}else if(typeof nasStepDeclared === 'function') _stepDeclared = nasStepDeclared(_bigText || buffer); }
    catch(e){ nasLog('WARN', `STEP declaration scan failed (${e.message}) — import continue`); }
    _stepAlphaTable = _stepDeclared;
    if(_stepDeclared && _stepDeclared.styleAlpha){
      const _nA = Object.keys(_stepDeclared.styleAlpha).length;
      if(_nA) nasLog('OK', `STEP declares ${_nA} translucent colour(s) — applied to the bodies painted with them`
        + (_stepDeclared.styleAlphaAmbiguous ? `, ${_stepDeclared.styleAlphaAmbiguous} ambiguous one(s) left opaque` : ''));
    }
    _stepPerfMark(_perf, 'STEP declaration scan', performance.now() - _tDecl0);
    // [NEW V4.2.7p4 20/06] Parsing offloadé vers le Worker OCCT dédié si dispo (gros
    // fichiers multi-corps sans geler l'UI) — fallback to main-thread transparent sinon.
    if(file.size > 20*1024*1024)
      nasLog('DBG', `Large STEP file (${(file.size/1024/1024).toFixed(1)} MB) — import may take several minutes, UI non-blocking if Worker available`);
    // [NEW V4.2.7p4 20/06] Barre indéterminée pendant le parsing — AUCUN callback de
    // progression possible côté occt-import-js (vérifié dans son source : ReadStepFile
    // est un appel opaque, un seul résultat en sortie, rien entre les deux). Plutôt qu'un
    // % inventé, on confirme juste que c'est vivant : scanner + chrono générique du spinner
    // [NEW V4.4.0] (le mm:ss était auparavant recalculé à la main ici en doublon — supprimé
    // au profit du chrono générique showSpinner()/hideSpinner(), qui couvre aussi tous les
    // autres imports/opérations).
    // [NEW] Message différencié selon le chemin réel : si MEDUSA est détecté, la
    // progression EXISTE (barre TESSELLATION dans la fenêtre serveur + streaming des
    // corps dès la fin du parsing) — l'ancien libellé "opaque lib" devenait faux et
    // troublant. Le cas vraiment opaque (occt-import-js WASM, aucun callback exposé,
    // vérifié dans son source) ne subsiste que quand le serveur natif est absent.
    if(_boosterState && (!_isIges || _medusaHasIges)){
      showSpinner(_spTitle, `${file.name} — MEDUSA: parsing file…`, 'indeterminate');
    }else{
      showSpinner(_spTitle, `${file.name} — parsing OCCT`, 'indeterminate');
    }
    let result;
    // [PERF 17/09] Déflexion et angle passés EXPLICITEMENT. Avant, seul
    // linearUnit était transmis : occt-import-js appliquait donc ses défauts
    // (ratio bbox 0.001 / 0.5 rad) sans que rien, côté NASSCAD, ne le dise ni
    // ne permette de le régler. Cf. _STEP_WASM_DEFLECTION pour le pourquoi du
    // nouveau défaut. MEDUSA ignore ces champs (il POSTe le buffer brut).
    const _rdParams = { linearUnit:'millimeter',
      linearDeflectionType: 'bounding_box_ratio',
      linearDeflection:  _STEP_WASM_DEFLECTION,
      angularDeflection: _STEP_WASM_ANGULAR,
      boosterOnly: !!buffer.nasscadFileToken || !!(_impOpts && _impOpts.boosterOnly),
      ifc:         !!(_impOpts && _impOpts.ifc),
      iges:        _isIges };
    if(_big){
      // [NEW V4.7.1 → 29/09] Gros fichier : MEDUSA lit le fichier ENTIER s'il
      // est là (fidélité complète, validé 235 MB / 107k faces en ~113 s) ;
      // sinon, ou s'il échoue, Turbo exact dans le navigateur.
      if(_medusaForBig){
        nasLog('OK', `⚡ Turbo bypass: ${file.name} (${(file.size/1024/1024).toFixed(1)} MB) — whole file to native MEDUSA, zero slicing`);
        try { result = await _readStepFileOffloaded(buffer, Object.assign({}, _rdParams, { boosterOnly: true }), _perf, _hashHex); }
        catch(e){ result = null; nasLog('WARN', `Turbo bypass: MEDUSA failed (${e.message}) — STEP Turbo in the browser`); }
      }
      if(!result){
        if(buffer?.nasscadFileToken)buffer=await file.arrayBuffer();
        if(!_bigText) _bigText = _stepDecodeBig(buffer, file);
        buffer = null;   // plus utile : le Turbo travaille sur le texte
        result = await _stepTurboImportRead(_bigText, file.name, file.size, _rdParams, _perf);
        _turboInfo = result.turbo;
      }
      _bigText = null;
    } else {
      // [29/09] Lecture d'un bloc ; si le lecteur WASM n'y arrive pas (mémoire
      // épuisée, ou corps rendus sans un triangle — Cruise_Assembly, 42 Mo), le
      // même fichier est relu en tranches par le Turbo au lieu d'échouer.
      const _isIfc = !!(_impOpts && _impOpts.ifc) || _isIges;   // [14/11] IGES : pas de découpage Turbo (il découpe du Part-21)
      try {
        result = await _readStepFileOffloaded(buffer, _rdParams, _perf, _hashHex);
      } catch(e){
        if(_isIfc || (_impOpts && _impOpts.boosterOnly)
           || !/memory|abort|out of bounds|allocat|enlarge|OOM|crash|RangeError/i.test(String(e && e.message))) throw e;
        nasLog('WARN', `STEP: the browser reader could not read ${file.name} in one go (${e.message}) — reading it again in slices (Turbo)`);
        result = null;
      }
      if(!_isIfc && result && _stepResultUntriangulated(result)){
        nasLog('WARN', `STEP: the reader returned ${result.meshes.length} bodies without a single triangle — reading ${file.name} again in slices (Turbo)`);
        result = null;
      }
      if(!result){
        const _sb = await _stepLoadTextBuffered(file);
        try { result = await _stepTurboImportRead(_sb.text, file.name, file.size, _rdParams, _perf); }
        finally { await _sb.cleanup(); }
        _turboInfo = result.turbo;
      }
    }
    if(!result.success || !result.meshes || !result.meshes.length){
      // [NEW V4.4.0 03/07] Fallback solide tessellé AP242 — occt-import-js ignore les
      // TESSELLATED_SOLID/SHELL (ReadStepFile → success:true, meshes:0, vérifié en Node
      // sur nist_ftc_08_asme1_ap242-e1-tg.stp). Le scanner PMI a déjà décodé les
      // COMPLEX_TRIANGULATED_FACE en pur JS → meshes synthétisés au format occt-import-js,
      // tout le pipeline aval (sewing, centrage, smooth, groupes) inchangé.
      if(_pmiPending && _pmiPending.tessMeshes && _pmiPending.tessMeshes.length){
        nasLog('OK', `STEP tessellated AP242: ${_pmiPending.tessMeshes.length} body(ies) decoded in pure JS (occt-import-js returned nothing)`);
        result = _srgbNormalizeMeshColors({ success: true, meshes: _pmiPending.tessMeshes, asmLevel: 2 });   // [26/11] couleurs des faces tessellées   // [23/10] aucun arbre à attendre d'une autre lecture
      } else
        throw new Error(_isIges ? 'No surface or solid found in the IGES file (wireframe-only or 2D drawing?)' : 'No geometry found in the STEP file');
    } else if(_pmiPending && _pmiPending.tessMeshes && _pmiPending.tessMeshes.length){
      // [FIX 28/09 — audit] Fichier MIXTE (B-Rep + tessellé). occt-import-js et
      // OCCT < 7.7 rendent les corps B-Rep mais ignorent les TESSELLATED_SOLID :
      // nos propres exports AP242 (cylindres, cônes, résultats CSG) perdaient ces
      // corps sans un mot. Ceux que le lecteur n'a pas rendus sont complétés ici
      // depuis le décodage JS — pour un fichier NASSCAD seulement (coordonnées
      // monde, noms uniques) ; ailleurs on prévient au lieu de deviner.
      const _miss = _stepTessMissing(result.meshes, _pmiPending.tessMeshes);
      if(_miss.length){
        const _names = _miss.slice(0, 6).map(m => m.name || '?').join(', ') + (_miss.length > 6 ? '…' : '');
        if(_pmiPending.nasscadWriter){
          result = Object.assign({}, result, { meshes: result.meshes.concat(_srgbNormalizeMeshColors({ meshes: _miss }).meshes) });
          nasLog('OK', `STEP tessellated AP242: ${_miss.length} body(ies) not returned by the reader — decoded in pure JS and added (${_names})`);
        } else {
          nasLog('WARN', `STEP: ${_miss.length} AP242 tessellated body(ies) not read by this reader (${_names}) — start MEDUSA (OCCT 7.7 or later) to import them`);
          try { _csgLog(`⚠ ${_miss.length} tessellated body(ies) not imported — start MEDUSA`); } catch(e){}
        }
      }
    }
    // [23/10] Place de chaque corps dans l'arbre d'assemblage du fichier (o.stepPath).
    const _asmPaths = _stepAsmPaths(result);
    undoPush('import');
    // STEP Z-up → Three.js Y-up : X→X, Z→Y(up), -Y→Z
    // Structure occt-import-js : attributes.position.array (vertices) + index.array (indices)
    let nonManifoldCount = 0, meshCount = 0;
    let sheetCount = 0;   // [15/11] corps ouverts par conception (m.sheet), parmi nonManifoldCount
    if(!_ppSlot || !_ppSlot.ready) _initPPWorker(); // requis par postProcessCSGGeo (BFS smooth)
    // [FIX V4.2.7 19/06] Race condition découverte par Nass (premier import après chargement
    // de page) : _initPPWorker() ne fait que LANCER l'init du worker, sans attendre qu'il
    // poste 'ready'. Si le smooth BFS (postProcessCSGGeo, pass 2 plus bas) est atteint avant
    // que le worker ait fini de charger, _dispatchPPJob rejette immédiatement ("PP Worker not
    // ready") → fallback sur computeVertexNormals() plat → shading facetté ("acné"), alors que
    // rien n'est cassé dans le pipeline, le worker était juste pas encore prêt. Attente bornée
    // (poll 50ms, 5s max) — n'affecte que le tout premier import d'une session fraîche, les
    // imports suivants trouvent _ppSlot.ready déjà true et ne bouclent même pas une fois.
    if(_ppSlot && !_ppSlot.ready){
      const _ppWaitT0 = performance.now();
      await new Promise(resolve=>{
        const _iv = setInterval(()=>{
          if(!_ppSlot || _ppSlot.ready){ clearInterval(_iv); resolve(); }
        }, 50);
        setTimeout(()=>{ clearInterval(_iv); resolve(); }, 5000);
      });
      if(_ppSlot && !_ppSlot.ready)
        nasLog('WARN', `PP Worker still not ready after 5s — smooth BFS will fall back to flat`);
      else
        nasLog('DBG', `PP Worker ready after ${Math.round(performance.now()-_ppWaitT0)}ms wait (first import of session)`);
    }
    // [NEW 11/08] Bornes de phase chronometrees — cf. discussion perf Phase 2a
    // (concurrent depuis cette session) : sans ca, sewing (synchrone, non touche)
    // et repair (concurrent desormais) sont indissociables dans nasLog, aucune
    // ligne n'etant emise sur un repair REUSSI (seul l'echec logue). Meme
    // convention que [perf-csg] existant dans _workerCSG.
    const _tSewStart = performance.now();
    const _stepGeos = []; // pass 1 : collecte — centrage global en pass 2 (fix positions assemblage)
    const _p1Total = result.meshes.length;
    let _p1LastBreath = performance.now();
    let _p1i = 0;
    for(const m of result.meshes){
      _p1i++;
      // [NEW V4.2.7p4 20/06] Respiration périodique — pass 1 est 100% synchrone (sewing,
      // bbox, edge-check), sans ça 1000+ corps d'affilée = navigateur qui ne respire jamais
      // entre deux frames, même si techniquement non-bloquant au sens JS pur.
      if(performance.now() - _p1LastBreath > 16){
        showSpinner('NSTP → Three.js', `${file.name} — sewing ${_p1i}/${_p1Total}`, _p1i/_p1Total);
        await _breathe();
        _p1LastBreath = performance.now();
      }
      const posArr = m.attributes?.position?.array;
      const idxArr = m.index?.array;
      if(!posArr || !posArr.length || !idxArr || !idxArr.length) continue;
      // Transform vertices STEP Z-up → Three Y-up
      const verts = new Float32Array(posArr.length);
      for(let i=0; i<posArr.length; i+=3){
        verts[i]  = posArr[i];        // X→X
        verts[i+1]= posArr[i+2];      // Z→Y (up)
        verts[i+2]= -posArr[i+1];     // -Y→Z
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
      geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idxArr), 1));
      // ── [17/09] IMPORT LÉGER ─────────────────────────────────────────────
      // On garde ce qu'OCCT a produit : sa triangulation, son ordre de faces,
      // et ses normales quand il les fournit. Rien d'autre n'est touché.
      // Les normales subissent la MÊME bascule Z-up→Y-up que les sommets —
      // une normale est un vecteur, la rotation s'y applique à l'identique
      // (rotation pure, pas de mise à l'échelle : pas de matrice inverse
      // transposée à sortir).
      let isManifold = null;   // null = non évalué, cf. nasEnsureManifold côté host
      if(_STEP_LEAN_IMPORT){
        const check=_edgeManifoldCheck(geo.index.array,geo.attributes.position.array);
        isManifold=check.manifold;
        if(!isManifold){const test=geo.clone();try{isManifold=_weldAndCheckManifold(test,6);}finally{test.dispose();}}
        // [14/11] IGES — réparation à l'import (« méthode Nasser » : la pièce EST un
        // solide, donc toute boucle de bord est un artefact, et on la ferme). Un IGES
        // de surfaces n'a pas de topologie : même cousu par MEDUSA, il peut rester un
        // interstice ou une face absente du fichier. Soudure du maillage à tolérance
        // croissante (0,001 → 0,01 → 0,1 mm, bornée par la taille de la pièce), puis
        // bouchage des boucles de bord restantes (_capStepGaps) — les outils du
        // pipeline d'avant le 17/09, appliqués ici aux seuls corps IGES ouverts : les
        // autres gardent le maillage et les normales d'OCCT. Échec = géométrie
        // d'origine rendue intacte, corps signalé non-manifold comme avant.
        let _igesClosed = false;
        // [15/11] m.sheet (MEDUSA) : corps ouvert qui n'est PAS un solide — une face
        // seule, une coque ouverte : une tôle, une surface, ouverte par conception.
        // On ne la bouche pas : boucher le bord d'une face, c'est fabriquer un
        // volume qui n'existe pas (mesure : les faces seules du chair.stp relu en
        // IGES ressortaient « fermées » par 45 à 76 arêtes de bouchon). Les solides
        // percés (MEDUSA les rend en SOLIDE) gardent la réparation.
        // [17/11] Une face SEULE n'est jamais un solide : sans MEDUSA (version en
        // ligne) aucun drapeau « sheet » n'arrive, et chaque carreau d'une peau
        // IGES était bouché par un plan — T-Node : 2 344 faux solides « coussin »
        // sur 3 573 carreaux. Un corps d'une seule face B-Rep est donc une tôle.
        const _oneFace = _stepOneFace(m);
        // [26/11] Fichier STEP sans aucun solide, rien que des coques ouvertes (catalogues
        // SolidWorks : 0 MANIFOLD_SOLID_BREP, N OPEN_SHELL) : modèle surfacique, ses corps
        // sont ouverts par conception — comptés comme tôles, jamais bouchés. Mesuré sur
        // FICHIERS_STEP_PARTS : le bouchage forcé y ajoutait 9 à 96 % de la surface.
        if(!_isIges && _stepDeclared && !_stepDeclared.solids && _stepDeclared.shellsOpen > 0 && !m.sheet) m.sheet = true;
        // une face isolée dans un fichier qui déclare des coques ouvertes : surface, pas solide
        if(!_isIges && _oneFace && _stepDeclared && _stepDeclared.shellsOpen > 0 && !m.sheet) m.sheet = true;
        // [26/11] Même réparation pour un STEP dont la déclaration ne contient QUE des
        // solides (aucune coque ouverte) : tout bord libre y est un artefact du maillage
        // d'occt-import-js — deux faces voisines discrétisent la même arête courbe avec
        // des points différents et laissent une fente. Passe du 26/11 sur FICHIERS_3D :
        // les 14 boxy_with_* NIST et H2D_kit_4 déclarés fermés, sortis non manifold.
        // Un fichier qui déclare des coques ouvertes n'est pas touché (on ne sait pas
        // quel corps est une tôle voulue).
        const _stepAllSolid = (!_isIges && !!_stepDeclared && _stepDeclared.solids > 0 && !_stepDeclared.shellsOpen);
        // [26/11] Fichier MIXTE (solides + coques ouvertes, NIST ftc/ctc/stc) : on ne sait pas
        // quel corps est une coque voulue — on tente, et on ne garde le bouchage que s'il
        // reste un raccord (≤ 1 % de la surface) ; au-delà le corps est une surface ouverte.
        const _stepMixed = !_isIges && !!_stepDeclared && _stepDeclared.solids > 0 && _stepDeclared.shellsOpen > 0;
        // [26/11] Corps d'UNE seule face, ouvert : une face bornée ne peut pas enfermer de
        // volume (chair.stp, ACIS 4.x : 36 « solides » d'une face plane, cylindrique ou
        // torique). Seule une surface fermée (tore, sphère complets) peut l'être — elle n'a
        // besoin que d'une soudure de couture, jamais d'un bouchage. Soudée → solide ;
        // sinon c'est une surface, quel que soit le libellé du fichier.
        if(!isManifold && !_isIges && _oneFace && !m.sheet){
          const _oP = new Float32Array(geo.attributes.position.array), _oI = new Uint32Array(geo.index.array), _oN = geo.attributes.normal ? new Float32Array(geo.attributes.normal.array) : null;
          let _ok = false;
          for(let _t = 3; _t >= 1 && !_ok; _t--){
            if(_t < 3){ geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(_oP), 3)); geo.setIndex(new THREE.BufferAttribute(new Uint32Array(_oI), 1)); if(_oN) geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(_oN), 3)); }
            _ok = _weldAndCheckManifold(geo, _t);
          }
          if(_ok){ isManifold = true; _igesClosed = true; }
          else {
            geo.setAttribute('position', new THREE.BufferAttribute(_oP, 3)); geo.setIndex(new THREE.BufferAttribute(_oI, 1)); if(_oN) geo.setAttribute('normal', new THREE.BufferAttribute(_oN, 3));
            delete geo._nakedEdgePairs; delete geo._nakedEdges; delete geo._overEdges; delete geo._gapBBox;
            m.sheet = true;
          }
        }
        if(!isManifold && (_isIges || _stepAllSolid || _stepMixed) && !m.sheet && !_oneFace){
          const _sP = new Float32Array(geo.attributes.position.array);
          const _sI = new Uint32Array(geo.index.array);
          const _sN = geo.attributes.normal ? new Float32Array(geo.attributes.normal.array) : null;
          const _rG = () => {
            geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(_sP), 3));
            geo.setIndex(new THREE.BufferAttribute(new Uint32Array(_sI), 1));
            if(_sN) geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(_sN), 3));
            delete geo._nakedEdgePairs; delete geo._nakedEdges; delete geo._overEdges; delete geo._gapBBox;
          };
          const _bb0 = new THREE.Box3().setFromBufferAttribute(geo.attributes.position);
          const _sz0 = new THREE.Vector3(); _bb0.getSize(_sz0);
          const _minDim = Math.min(_sz0.x, _sz0.y, _sz0.z);
          const _maxSewTol = _minDim >= 0.3 ? 1 : _minDim >= 0.03 ? 2 : 3;
          let _how = '', _bigCap = false;
          for(let _t = 3; _t >= _maxSewTol && !_igesClosed; _t--){
            await _breathe(); _rG();
            if(_weldAndCheckManifold(geo, _t)){ _igesClosed = true; _how = 'welded'; }
            else if(_STEP_CAP_GAPS && geo._nakedEdgePairs && geo._nakedEdgePairs.length){
              const _nk = geo._nakedEdges || 0;
              const _nT0 = geo.index.count / 3;
              if(_capStepGaps(geo)){
                // [26/11] part de surface ajoutée par le bouchage (triangles ajoutés en fin d'index)
                const _P = geo.attributes.position.array, _I = geo.index.array;
                let _aAll = 0, _aCap = 0;
                for(let t = 0; t < _I.length / 3; t++){
                  const a = 3*_I[3*t], b = 3*_I[3*t+1], c = 3*_I[3*t+2];
                  const ux=_P[b]-_P[a], uy=_P[b+1]-_P[a+1], uz=_P[b+2]-_P[a+2], vx=_P[c]-_P[a], vy=_P[c+1]-_P[a+1], vz=_P[c+2]-_P[a+2];
                  const w = 0.5*Math.hypot(uy*vz-uz*vy, uz*vx-ux*vz, ux*vy-uy*vx); _aAll += w; if(t >= _nT0) _aCap += w;
                }
                geo._capRatio = _aAll > 0 ? _aCap / _aAll : 1;
                _igesClosed = true; _how = `${_nk} boundary edge(s) capped, ${(100*geo._capRatio).toFixed(2)} % of the area`;
              }
            }
            if(_igesClosed && _stepMixed && geo._capRatio > 0.01){ _igesClosed = false; _rG(); delete geo._capRatio; _how = ''; _bigCap = true; }
            if(_igesClosed) _how += ` at ${[,'0.1','0.01','0.001'][_t]} mm`;
          }
          // fermable seulement par un grand couvercle : coque ouverte du fichier, pas un solide
          // raté (un solide aux petites fentes non bouchables reste « non-manifold »)
          if(!_igesClosed && _stepMixed && _bigCap) m.sheet = true;
          if(_igesClosed){
            isManifold = true;
            nasLog('OK', `${_isIges ? 'IGES' : 'STEP'} repair — ${m.name && m.name !== 'Body' ? m.name : file.name}: open body closed at import (${_how})`);
          } else {
            if(!m.sheet) nasLog('INFO', `${_isIges ? 'IGES' : 'STEP'} repair — ${m.name && m.name !== 'Body' ? m.name : file.name}: still open after welding and capping (${geo._nakedEdges || 0} boundary edge(s), ${geo._overEdges || 0} edge(s) shared by more than two faces at 0.1 mm)`);
            _rG();
          }
        }
        _nasNormalizeClosedMesh(geo,isManifold);
        const _normalSign = geo.index.array.some((v, i) => v !== idxArr[i]) ? -1 : 1;
        geo.deleteAttribute('normal'); // winding repair may have generated approximate normals
        // [15/11] Une tôle n'est pas un solide raté : pas d'alerte corps par corps
        // (un IGES de Rhino en compte des milliers), un bilan en fin d'import.
        if(!isManifold){nonManifoldCount++; if(m.sheet) sheetCount++; else nasLog('WARN','Imported '+_fmtName+' body is not a closed manifold mesh: '+m.name);}
        // [14/11] corps IGES refermé : sommets soudés, les normales de la source ne
        // correspondent plus — le lissage les recalcule (cf. _missingNormalIds).
        if(m.cornerNormals && !_igesClosed) _stepApplyCornerNormals(geo, idxArr, m.cornerNormals);
        const _nSrc = m.attributes?.normal?.array;
        if(!_igesClosed && !geo.attributes.normal && _nSrc && _nSrc.length === posArr.length){
          const _nrm = new Float32Array(_nSrc.length);
          for(let i=0; i<_nSrc.length; i+=3){
            _nrm[i]   = _nSrc[i] * _normalSign;
            _nrm[i+1] = _nSrc[i+2] * _normalSign;
            _nrm[i+2] = -_nSrc[i+1] * _normalSign;
          }
          geo.setAttribute('normal', new THREE.BufferAttribute(_nrm, 3));
        }
      } else {
        // [CLEANUP V4.2.7 19/06] Injection normales OCCT SUPPRIMÉE — plus aucun consommateur
        // depuis le retrait du moyennage dans _weldAndCheckManifold (cf. ce fichier, plus haut).
        // Le lissage final vient exclusivement de postProcessCSGGeo (BFS, position+index).
        // Sewing adaptatif : 0.001mm → 0.01mm → 0.1mm
        // Couvre les gaps SolidWorks/Parasolid (>0.001mm) et la dérive Float32 grands assemblages.
        // Chaque retry repart du buffer original (le weld modifie geo en place).
        // Bbox protection : maxSewTol limité à minDim/3 — évite de coller les faces
        // opposées d'objets ultra-minces (ex: disque 0.01mm : tol=0.1mm les collapse).
        const _sP = new Float32Array(geo.attributes.position.array);
        const _sI = geo.index  ? new Uint32Array(geo.index.array)             : null;
        const _sN = geo.attributes.normal ? new Float32Array(geo.attributes.normal.array) : null;
        const _rG = () => {
          geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(_sP), 3));
          if(_sI) geo.setIndex(new THREE.BufferAttribute(new Uint32Array(_sI), 1));
          if(_sN) geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(_sN), 3));
        };
        // minDim = plus petite dimension de la bbox → plafond de la tol adaptative
        const _bb0 = new THREE.Box3().setFromBufferAttribute(geo.attributes.position);
        const _sz0 = new THREE.Vector3(); _bb0.getSize(_sz0);
        const _minDim = Math.min(_sz0.x, _sz0.y, _sz0.z);
        // maxSewTol : tol (1/2/3) max autorisée pour éviter le collapse
        // _minDim ≥ 0.3mm → tol jusqu'à 0.1mm ok  (maxSewTol=1)
        // _minDim ≥ 0.03mm → tol jusqu'à 0.01mm ok (maxSewTol=2)
        // _minDim < 0.03mm → pas de retry           (maxSewTol=3, tol=3 seulement)
        const _maxSewTol = _minDim >= 0.3 ? 1 : _minDim >= 0.03 ? 2 : 3;
        let _sTol = 3;
        isManifold = _weldAndCheckManifold(geo, 3);
        // [NEW] Breathe AVANT chaque retry, pas seulement entre meshes : sur un gros mesh
        // (centaines de milliers de vertices), _weldAndCheckManifold hache via toFixed()
        // — coûteux — et peut à elle seule dépasser largement les 16ms du throttle du haut
        // de boucle. Jusqu'à 3 passes d'affilée (tol 3→2→1) sans pause = le vrai responsable
        // des gels de plusieurs dizaines de secondes constatés (chrono spinner y compris —
        // il est calculé depuis performance.now(), donc jamais "faux", juste incapable de
        // se rafraîchir tant que le thread unique ne respire pas). Coupe le bloc en tranches.
        if(!isManifold && _sTol > _maxSewTol){ await _breathe(); _rG(); _sTol=2; isManifold = _weldAndCheckManifold(geo, 2); }
        if(!isManifold && _sTol > _maxSewTol){ await _breathe(); _rG(); _sTol=1; isManifold = _weldAndCheckManifold(geo, 1); }
        if(_sTol < 3) nasLog('DBG', `STEP sewing adaptatif tol=${_sTol} (${[,'0.1','0.01','0.001'][_sTol]}mm) — ${m.name||'?'} — minDim=${_minDim.toFixed(3)}mm`);
        // Skip micro-meshes non-manifold : annotations/GD&T AP242 parasites (< 20 tris)
        const _nTri = (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
        if(!isManifold && _nTri < 20){
          nasLog('DBG', `STEP skip micro-mesh non-manifold : ${m.name||'?'} (${_nTri} tris)`);
          continue;
        }
        if(!isManifold){ nonManifoldCount++; if(m.sheet) sheetCount++; }   // [15/11] cf. m.sheet
        // [NEW V4.2.7 19/06] Diagnostic trous résiduels — cf. instrumentation _weldAndCheckManifold.
        // Mesure empirique avant de décider si un hole-filling (boundary-loop+triangulation) est
        // justifié : combien d'arêtes à nu, et où (bbox), une fois la cascade de sewing épuisée.
        if(!isManifold && geo._nakedEdges){
          const _bb=geo._gapBBox;
          nasLog('DBG', `STEP gap residual — ${m.name||'?'} : ${geo._nakedEdges} naked edge(s)`
            + (geo._overEdges?`, ${geo._overEdges} over-valenced edge(s)`:'')
            + ` — bbox [${_bb.min.map(v=>v.toFixed(4)).join(',')}] → [${_bb.max.map(v=>v.toFixed(4)).join(',')}]`);
        }
        // [NEW V4.2.7 19/06] Tentative de cap (boundary-loop + ear-clip planaire) — cf.
        // _capStepGaps. Best-effort : seules les boucles fermées quasi-planes sont comblées,
        // tout le reste reste inchangé (CSG désactivé comme aujourd'hui). Validé sur
        // boxy_with_cylindricity.stp (NIST AP214) avant ce patch.
        if(!isManifold && !m.sheet && !_stepOneFace(m) && geo._nakedEdgePairs && geo._nakedEdgePairs.length){   // [15/11] tôle : jamais bouchée ; [17/11] face seule non plus
          await _breathe(); // idem — _capStepGaps refait un _edgeManifoldCheck complet
          // [TEST CAP 16/09 — À REMETTRE EN ÉTAT] bouche-trou neutralisé.
          // On cherche à savoir si le « soudage en surface » des lumières vient d'ici :
          // _capStepGaps ferme toute boucle de bord quasi-plane, sans pouvoir distinguer
          // un jour laissé par la tessellation d'une ouverture voulue par le concepteur.
          // Retirer le `false &&` pour rétablir. Original : if(_capStepGaps(geo)){
          // [RESTAURÉ 17/09] le `false &&` du test du 16/09 est remplacé par un
          // interrupteur nommé : _STEP_CAP_GAPS = false refait le test sans patch.
          if(_STEP_CAP_GAPS && _capStepGaps(geo)){
            isManifold = true; nonManifoldCount--;
            nasLog('DBG', `STEP gap filled — ${m.name||'?'} : mesh now watertight`);
          }
        }
      }
      // [14/11] IGES : « Body » est le nom que MEDUSA donne à un corps SANS nom — presque
      // tous les corps d'un IGES. Vidé ici, l'objet prend le nom du fichier, comme par le
      // lecteur du navigateur.
      _stepGeos.push({ geo, mName: (_isIges && m.name === 'Body') ? '' : m.name, mColor: m.color, mFaces: m.faces, isManifold, mRef: m.ref,
        mPath: _asmPaths ? _asmPaths[_p1i - 1] : null,   // [23/10] _p1i - 1 : rang de m dans result.meshes
        mRoot: _asmPaths ? _asmPaths.rootOf[_p1i - 1] : null, mInst: _asmPaths ? _asmPaths.inst[_p1i - 1] : '' });   // [28/10] cf. _stepAsmPaths
    }
    // ── Pass 2 : centrage GLOBAL — une seule translation identique pour tous les corps.
    // Les vertices occt-import-js sont en coordonnées world STEP (Z-up, déjà converties Y-up).
    // L'ancien centrage individuel détruisait les positions relatives. Fix V4.2.7p2.
    if(_stepGeos.length){
      const _gBB = new THREE.Box3();
      _stepGeos.forEach(({geo}) => { geo.computeBoundingBox(); _gBB.union(geo.boundingBox); });
      const _keep=window.NasscadImportSettings?.preserveCoordinates!==false;
      const _gOx = _keep?0:-(_gBB.min.x + _gBB.max.x) * 0.5;
      const _gOy = _keep?0:-_gBB.min.y;
      const _gOz = _keep?0:-(_gBB.min.z + _gBB.max.z) * 0.5;
      const _impObjs = [];

      nasLog('DBG', `[perf-step] sewing: ${(performance.now()-_tSewStart).toFixed(0)}ms — ${_stepGeos.length} body(ies)`);
      _stepPerfMark(_perf, 'sewing + manifold check', performance.now() - _tSewStart,
        `${_stepGeos.length} bodies (main thread)`);
      const _tRepairStart = performance.now();

      // ── Phase 2a : offset global + reparation manifold, PAR CORPS.
      // [11/08] Deux chemins desormais, meme logique que Phase 2b (smoothing) :
      // (1) rapide — _repairBatch, MEDUSA natif en un seul appel, thread par
      // coeur serveur ; (2) repli — pool client concurrent (session precedente,
      // ×_POOL_SIZE() en vol, cf. _p2Worker plus bas), inchangé, jamais retire.
      // Mesure Scania-Engine-V8-XT-Turbo (1297 corps) qui a motive (2) : pool
      // client = 234.6s. (1) vise a repasser sous le smoothing (17.5s, meme lot,
      // meme classe de probleme) — a confirmer par un run reel, pas suppose ici.
      const _p2Total = _stepGeos.length;
      const _repaired = new Array(_p2Total);

      // Translation globale : faite UNE fois ici (avant les deux chemins),
      // plutot que dans _p2Worker comme avant cette restructuration — evite
      // de la dupliquer entre chemin MEDUSA et chemin pool-client.
      for(const s of _stepGeos) s.geo.translate(_gOx, _gOy, _gOz);

      // [17/09] En mode FreeCAD on ne répare RIEN à l'import — pas même par
      // MEDUSA (33,8 s mesurées sur le Scania). FreeCAD n'a pas d'équivalent de
      // cette étape : sa réparation, quand elle a lieu, est une opération que
      // l'utilisateur demande. On tombe donc dans la branche « différé ».
      const _mrGeos = _STEP_LEAN_IMPORT ? null
                    : (_p2Total ? await _repairBatch(_stepGeos.map(s => s.geo)) : []);
      let _p2Path;
      if(_mrGeos){
        // Chemin MEDUSA reussi : re-check manifold par corps. Synchrone et
        // rapide (_edgeManifoldCheck est un comptage d'aretes JS, pas une
        // operation Manifold) — pas besoin de dispatch worker pour ca.
        _p2Path = 'medusa';
        for(let _i = 0; _i < _p2Total; _i++){
          const { mName, mColor, isManifold: _isManifold0 } = _stepGeos[_i];
          let isManifold = _isManifold0;
          const _geoRepaired = _mrGeos[_i];
          if(_geoRepaired.index){
            const _rc = _edgeManifoldCheck(_geoRepaired.index.array, _geoRepaired.attributes.position.array);
            if(_rc.manifold !== isManifold){
              if(_rc.manifold) nonManifoldCount--;
              isManifold = _rc.manifold;
            }
          }
          _repaired[_i] = { geoRepaired: _geoRepaired, mName, mColor, isManifold };
        }
        if(_p2Total) showSpinner(_spPost, `${file.name} — repair ${_p2Total}/${_p2Total}`, 0.5);
      } else if(!_STEP_REPAIR_CLIENT_POOL){
        // ── [PERF 17/09] RÉPARATION DIFFÉRÉE — MEDUSA absent et pool client
        // désactivé (cf. _STEP_REPAIR_CLIENT_POOL pour la mesure qui motive ce
        // défaut). On garde la géométrie SOUDÉE telle quelle : c'est exactement
        // ce que la phase 2b fait déjà, sans discussion, pour tous les corps
        // multicolores (« la réparation existe pour rendre un corps utilisable
        // par le CSG, pas pour l'afficher »). Les corps restent marqués
        // non-manifold ; _manifoldRepair sera appelé par le CSG au moment où il
        // en aura réellement besoin.
        _p2Path = 'deferred';
        for(let _i = 0; _i < _p2Total; _i++){
          const { geo, mName, mColor, isManifold } = _stepGeos[_i];
          _repaired[_i] = { geoRepaired: geo, mName, mColor, isManifold };
        }
        if(_p2Total) nasLog('OK', `${_fmtName} repair deferred — ${_p2Total} bodies shown exactly as OCCT produced them `
          + `(repaired on demand, at the first CSG). Set `
          + (_STEP_LEAN_IMPORT ? `NASSCAD_STEP_TUNING.leanImport = false`
                               : `NASSCAD_STEP_TUNING.repairClientPool = true`)
          + ` to repair at import time like before.`);
      } else {
        // ── Repli : pool client concurrent — IDENTIQUE a la session precedente,
        // sauf geo.translate() retire (deja fait ci-dessus, une seule fois).
        // [NEW 11/08, session precedente] Etait sequentiel avant ca — "_manifoldRepair
        // reste sequentiel, hors scope de ce chantier" (commentaire d'origine,
        // chantier smoothing du 20/06). Dispatch pull-based : _p2Limit "workers
        // logiques" tirent sur un curseur partage (_p2Next) jusqu'a epuisement —
        // plafonne le nombre de paires vertsA/vertsB dupliquees en vol (cf.
        // _manifoldRepair) a _POOL_SIZE() plutot que les 1297 d'un coup. Ordre de
        // _repaired preserve par ECRITURE INDEXEE (pas push) — Phase 2c zippe
        // _repaired[_i] avec _smoothGeos[_i] par index, l'ordre d'arrivee (fin
        // de worker) n'est pas l'ordre de depart. Compteurs partages (_p2i,
        // nonManifoldCount) : lus/ecrits uniquement sur le thread principal (un
        // seul thread JS malgre le parallelisme worker), aucune race condition.
        _p2Path = `client-pool`;
        let _p2LastBreath = performance.now();
        let _p2i = 0;
        const _p2Limit = Math.max(1, _POOL_SIZE());
        let _p2Next = 0;
        async function _p2Worker(){
          while(_p2Next < _p2Total){
            const _myIdx = _p2Next++;
            const { geo, mName, mColor, isManifold: _isManifold0 } = _stepGeos[_myIdx];
            let isManifold = _isManifold0; // [FIX V4.2.7p4 20/06] était `const` via déstructuration —
            // réassigné plus bas (`isManifold = _rc.manifold`) → TypeError à chaque réparation
            // manifold réussie. Bug pré-existant, pas lié au offload Worker.
            // [FIX V4.2.7p] Winding-fix supprimé : normales moyennées post-sewing
            // invalides aux vertices de couture → triangles flippés à tort → babos
            // visuels + WASM "Not manifold". BFS smooth recalcule depuis les positions.
            // [NEW V4.2.7 19/06] Auto-union Manifold avant smooth — cf. _manifoldRepair.
            // [RELAX V4.2.7 19/06] Tenté désormais MÊME si isManifold===false (sur demande Nass,
            // "ne pas disabler, histoire de voir") — testé empiriquement (manifold-3d npm) qu'un
            // mesh non-manifold/auto-intersectant ne fait que lever 'Not manifold' en quelques ms,
            // module 100% réutilisable après, jamais de hang observé (chaos pur 5000 tris inclus).
            // _manifoldRepair a déjà son propre try/catch + fallback silencieux sur le geo d'origine
            // — gain potentiel : Manifold répare parfois des cas que notre check edge-count rejette
            // à tort. Réserve : non re-testé sur le manifold_worker.js RÉEL de Nass (vs npm) — si un
            // hang apparaît malgré tout, le watchdog (_wdogMs, 120s+) reste le filet de sécurité.
            const _geoRepaired = await _manifoldRepair(geo);
            // Re-check : Manifold peut avoir réparé un objet qu'on jugeait non-manifold (ou pas —
            // fallback silencieux = geo inchangé, le check retombe alors sur le même résultat).
            if(_geoRepaired.index){
              const _rc = _edgeManifoldCheck(_geoRepaired.index.array, _geoRepaired.attributes.position.array);
              if(_rc.manifold !== isManifold){
                if(_rc.manifold) nonManifoldCount--;
                isManifold = _rc.manifold;
              }
            }
            _repaired[_myIdx] = { geoRepaired: _geoRepaired, mName, mColor, isManifold };
            _p2i++;
            // [NEW V4.2.7p4 20/06] Idem pass 1 : les await ici se résolvent par microtask
            // (callback Worker) — une chaîne de microtasks peut affamer le rendu même si
            // chaque await "rend la main". Respiration explicite par macrotask en plus.
            if(performance.now() - _p2LastBreath > 16){
              showSpinner(_spPost, `${file.name} — repair ${_p2i}/${_p2Total}`, (_p2i/_p2Total) * 0.5);
              await _breathe();
              _p2LastBreath = performance.now();
            }
          }
        }
        // [NEW, session precedente] _p2Limit instances concurrentes de _p2Worker,
        // chacune boucle jusqu'a epuisement du curseur partage _p2Next — equivalent
        // fonctionnel d'un pool de _p2Limit "threads logiques" cote main thread, le
        // vrai calcul restant dans les Web Workers (main thread jamais bloque).
        await Promise.all(Array.from({length: Math.min(_p2Limit, _p2Total)}, _p2Worker));
        if(_p2Total) showSpinner(_spPost, `${file.name} — repair ${_p2Total}/${_p2Total}`, 0.5);
      }
      nasLog('DBG', `[perf-step] repair: ${(performance.now()-_tRepairStart).toFixed(0)}ms — ${_p2Total} body(ies), path=${_p2Path}, ${nonManifoldCount} still non-manifold`);
      _stepPerfMark(_perf, 'manifold repair', performance.now() - _tRepairStart,
        `path=${_p2Path}, ${nonManifoldCount} still non-manifold`);

      // ── Phase 2b : lissage BFS — UN SEUL appel batch (MEDUSA natif si dispo,
      // N corps en parallèle serveur ; repli séquentiel JS identique à l'ancien
      // comportement sinon, cf. _smoothBatch). C'est ICI que le goulot des
      // 1449 corps séquentiels disparaît. ──────────────────────────────────
      showSpinner(_spPost, `${file.name} — smoothing ${_repaired.length} body(ies)…`, 0.5);
      await _breathe();
      // ── [27/08] Corps multicolores : on garde la géométrie NON réparée ──────
      // L'union Manifold reconstruit entièrement le maillage, donc l'ordre des
      // triangles, donc les plages d'index qui portent les couleurs par face.
      // Le soudage (_weldAndCheckManifold, remap de sommets uniquement), le
      // gap-fill (_capStepGaps, ajout en fin de buffer) et le lissage BFS
      // (out.idx[f*3+vi], face par face) préservent cet ordre — l'union est le
      // seul étage qui le détruit.
      //
      // On la saute donc pour ces corps. Ce n'est pas une régression : la
      // réparation existe pour rendre un corps utilisable par le CSG, pas pour
      // l'afficher. Un corps multicolore non étanche reste marqué non-manifold
      // et le CSG le réparera au moment où il en aura besoin — au prix de ses
      // couleurs par face à cet instant-là, ce qui est le bon arbitrage : on
      // n'abîme le rendu que quand l'utilisateur demande une booléenne.
      for(let _i = 0; _i < _p2Total; _i++){
        const _f = _stepGeos[_i] && _stepGeos[_i].mFaces;
        if(!_f || !_repaired[_i]) continue;
        _repaired[_i].mFaces      = _f;
        _repaired[_i].geoRepaired = _stepGeos[_i].geo;
      }

      // [17/09] Le lissage BFS n'existe que pour REMPLACER les normales qu'on
      // jetait. Quand la source les fournit — occt-import-js les calcule via
      // Poly_Triangulation::ComputeNormals, donc depuis la SURFACE et non depuis
      // les triangles — elles sont exactes, déjà là, et meilleures que toute
      // heuristique d'angle de crête. C'est exactement ce que fait FreeCAD.
      // Le chemin MEDUSA ne les transporte pas encore dans le NSTP : il garde
      // donc le lissage natif, qui coûte 1,5 s pour 1449 corps — trop peu cher
      // pour justifier une migration de protocole.
      const _tSmooth0 = performance.now();
      const _srcGeos = _repaired.map(r => r && r.geoRepaired);
      // A mixed STEP may contain both exact OCCT normals and repaired bodies
      // without them. Keep each exact body intact; smooth only the missing ones.
      const _missingNormalIds = [];
      for(let i = 0; i < _srcGeos.length; i++)
        if(!_STEP_LEAN_IMPORT || !_srcGeos[i]?.attributes?.normal) _missingNormalIds.push(i);
      const _smoothGeos = _srcGeos.slice();
      if(_missingNormalIds.length){
        const _fallback = await _smoothBatch(_missingNormalIds.map(i => _srcGeos[i]), 30);
        for(let k = 0; k < _missingNormalIds.length; k++) _smoothGeos[_missingNormalIds[k]] = _fallback[k];
      }
      const _exactCount = _srcGeos.length - _missingNormalIds.length;
      _stepPerfMark(_perf, _missingNormalIds.length ? 'BFS smoothing (missing normals)' : 'smoothing (skipped — OCCT normals)',
        performance.now() - _tSmooth0, `${_missingNormalIds.length} smoothed, ${_exactCount} kept`);
      const _tBuild0 = performance.now();

      // ── Phase 2c : construction des meshes + enregistrement objets NASSCAD
      // (logique métier inchangée, juste déplacée hors de la boucle repair) ──
      const _cacheBodies = []; // [PERF 17/09] matière du cache NSPG, cf. plus bas
      let _nColoured = 0;      // [18/09] corps dont la COULEUR vient du lecteur, pas de la palette
      // [24/11] Import SANS MEDUSA (lecteur WASM) : chaque corps garde quand même un
      // lien vers son B-Rep, résolu à l'export par le Worker OCCT du navigateur
      // (_stepExactBrowser) — étiquette « w » de session, fichier source gardé en
      // mémoire (_stepExactSources), même empreinte de géométrie que MEDUSA.
      let _wTag = null, _wSrc = file;
      if(!_isIges && !_stepGeos.some(g => g && g.mRef) && /\.(stp|step|p21)$/i.test((file && file.name) || '')
         && typeof crypto !== 'undefined' && crypto.getRandomValues){
        const _r = crypto.getRandomValues(new Uint8Array(16));
        _wTag = 'w' + Array.from(_r, b => b.toString(16).padStart(2, '0')).join('');
      }
      // [25/11] IGES sans MEDUSA : la source exacte est le STEP des corps cousus par le
      // Worker (result.knitStep). Étiquette tirée de l'empreinte du fichier IGES : une
      // relecture servie par le cache (sans knitStep) retrouve la source gardée en IndexedDB.
      else if(_isIges && !_stepGeos.some(g => g && g.mRef) && typeof _hashHex === 'string' && /^[0-9a-f]{32,}$/.test(_hashHex)){
        _wTag = 'w' + _hashHex.slice(0, 32);
        _wSrc = (result && result.knitStep && result.knitStep.byteLength)
          ? new File([result.knitStep], String((file && file.name) || 'iges').replace(/\.[^.]*$/, '') + '.knit.stp', { type: 'application/step' })
          : null;
      }
      for(let _i = 0; _i < _repaired.length; _i++){
        const { mName, mColor, isManifold, mFaces } = _repaired[_i];
        const geoSmooth = _smoothGeos[_i];
        objCnt++;
        // Couleur STEP (occt-import-js m.color {r,g,b,a} 0–1) si dispo, sinon palette COL[]
        //
        // [28/08 FIX — "hex.slice is not a function"] Cette ligne produisait un
        // NOMBRE (0xRRGGBB) alors que TOUS les autres chemins de creation d'objet
        // — primitives, palette COL[], step-xcaf.js, setCol() — mettent une
        // CHAINE '#rrggbb' dans o.color. Un seul champ, deux types selon que le
        // fichier STEP portait une couleur ou non.
        //
        // Consequence observee ce jour, sur le tout premier CSG lance sur un corps
        // STEP colore : _softenColor(o.color) fait hex.slice(1,3) et explose. Le
        // booleen avait pourtant reussi cote MEDUSA (30 verts, 56 tris, 0,6 ms) —
        // c'est la construction du mesh resultat, en aval, qui jetait tout.
        // Invisible jusqu'ici parce qu'aucun CSG n'avait encore ete lance sur un
        // import STEP : les primitives, elles, ont toujours eu une chaine.
        //
        // Deux endroits du code contournaient deja le probleme avec un
        // `typeof c.color==='string' ? ... : ...` — le symptome etait donc connu
        // sans que la cause le soit. On normalise ici, a la source, pour que
        // l'invariant "o.color est une chaine '#rrggbb'" soit enfin vrai partout.
        let col;
        if(mColor && mColor.r !== undefined){
          _nColoured++;
          const _cr=Math.round(mColor.r*255),_cg=Math.round(mColor.g*255),_cb=Math.round(mColor.b*255);
          col = '#' + (((_cr<<16)|(_cg<<8)|_cb) >>> 0).toString(16).padStart(6,'0');
        } else { col = _STEP_DEFAULT_COLOR; }   // [03/11] cf. _STEP_DEFAULT_COLOR
        // [27/08] Couleurs par face — implémentation partagée avec step-xcaf.js.
        // [18/09] _stepAlphaOf : opacité déclarée par le fichier pour cette
        // teinte. Aucun lecteur (MEDUSA, occt-import-js, cache) ne transporte
        // d'alpha ; la table vient de la passe de déclaration, faite plus haut
        // sur le texte, et vaut 1 partout si le fichier n'a pas de transparence.
        const _faceMats = _applyFaceColors(geoSmooth, mFaces, mName, _stepAlphaOf, col);
        // [11/09] La couleur du CORPS doit s'accorder avec ce qui est peint.
        // _adoptBrepFaces et _xcafFaceColors le font déjà chacun de leur côté,
        // mais le chemin MEDUSA ne passe par NI l'un NI l'autre : la table de
        // faces arrive telle quelle dans le NSTP et o.color reste la couleur de
        // niveau SOLIDE du fichier. D'où un corps rendu gris acier avec une
        // pastille jaune #dddd0d dans l'Object List. Ici, c'est le seul point
        // par où passent les TROIS chemins.
        if(_faceMats){
          const _dom = _dominantFaceHex(mFaces);
          if(_dom !== null){
            const _domHex = '#' + _dom.toString(16).padStart(6,'0');
            if(_domHex !== col){
              nasLog('DBG', `[face-color] body colour aligned on the dominant face colour — ${mName||'?'} : ${col} -> ${_domHex}`);
              col = _domHex;
            }
          }
        }
        if(_faceMats){
          nasLog('DBG', `STEP per-face colors — ${mName||'?'} : ${mFaces.length} face(s), `
            + `${new Set(_faceMats.map(m=>m.color.getHex())).size} color(s), ${geoSmooth.groups.length} draw group(s)`);
        }
        // [19/09] L'opacite du LECTEUR l'emporte sur la table de declaration.
        // Le commentaire ci-dessus datait d'avant le 18/09 : MEDUSA transporte
        // desormais `a` dans le NSTP (SURFACE_STYLE_RENDERING cote STEP,
        // IfcSurfaceStyleRendering cote IFC). Et un IFC n'a PAS de passe de
        // declaration — elle lit du Part-21 STEP — donc sans cette ligne tout
        // le vitrage d'un batiment ressort opaque : mesure du 19/09, 206 corps
        // translucides dans le NSTP, 0 a l'ecran. La table reste le repli pour
        // les lecteurs qui ne disent rien (occt-import-js, vieux caches).
        const _alpha = (mColor && mColor.a !== undefined && mColor.a < 1) ? mColor.a
                     : (_stepAlphaOf ? _stepAlphaOf(col) : 1);
        const mat = _faceMats || new THREE.MeshPhongMaterial({color:col, shininess:8,
          specular:0x1a1a1a, side:THREE.DoubleSide, transparent:_alpha < 1, opacity:_alpha});
        const mesh = new THREE.Mesh(geoSmooth, mat); mesh.castShadow = true; scene.add(mesh);
        mesh.position.set(0, 0, 0); // positions baked dans la géo via offset global
        mesh.updateMatrixWorld(true);
        const name = (mName || file.name.replace(/\.[^.]+$/,'')) + '_' + objCnt;
        const obj  = {id:objCnt, name, type:'csg', mesh, color:col, isHole:false, isManifold,
          stepGroupId:_stepGroupId, stepGroupLabel:_stepGroupLabel};
        // [24/09] Lien vers le B-Rep EXACT que MEDUSA garde pour ce corps : à
        // l'export, tant que la géométrie n'a pas changé, c'est lui qui est
        // réécrit (taille et précision du fichier d'origine), pas ce maillage.
        const _ref = _stepGeos[_i] && _stepGeos[_i].mRef;
        if(_ref) obj._medusaRef = _stepExactRef(_ref, [_gOx, _gOy, _gOz], geoSmooth, col, file);
        else if(_wTag) obj._medusaRef = _stepExactRef(_wTag + ':' + _i, [_gOx, _gOy, _gOz], geoSmooth, col, _wSrc);
        const _sp = _stepGeos[_i] && _stepGeos[_i].mPath;   // [23/10] dossier d'assemblage
        if(_sp) obj.stepPath = _sp;
        const _sr = (_stepGeos[_i] && _stepGeos[_i].mRoot) || null, _si = (_stepGeos[_i] && _stepGeos[_i].mInst) || '';
        _stepTreeAttrs(obj, mName || file.name.replace(/\.[^.]+$/,''), _sr, _si);   // [28/10] cf. _stepTreeAttrs
        objs.push(obj); _impObjs.push(obj); meshCount++;
        _cacheBodies.push({ name: mName, color: col, alpha: _alpha, isManifold, geo: geoSmooth, faces: mFaces, ref: _ref, path: _sp || null,
          root: _sr, inst: _si });
      }
      _stepPerfMark(_perf, 'mesh build + scene', performance.now() - _tBuild0,
        `${_repaired.length} bodies`);
      if(_asmPaths){   // [23/10]
        const _fk = new Set(); let _dmax = 0;
        for(const p of _asmPaths) if(p){ _dmax = Math.max(_dmax, p.length); for(const s of p) _fk.add(s[0]); }
        if(_fk.size) nasLog('OK', `STEP assembly tree: ${_fk.size} folder(s) in Objects, ${_dmax} level(s) deep — click a folder to select its parts`);
      }
      // [18/09] Le fichier déclare-t-il des couleurs que le lecteur n'a pas
      // rendues ? Un modèle gris peut venir du fichier ou du lecteur, et jusqu'ici
      // rien ne permettait de trancher depuis l'écran. Mesuré : occt-import-js
      // (WASM, le repli quand MEDUSA n'est pas là) ne rend AUCUNE couleur de face
      // — `brep_faces[].color` vaut null même sur un fichier écrit par OCCT — et
      // sur Rocky_House il ne rend pas non plus les couleurs de corps. Le dire est
      // la moitié du travail ; l'autre moitié est de démarrer MEDUSA.
      if(_stepDeclared && meshCount){
        const _dc = _stepDeclared.counts || {};
        const _declStyles = (_dc.STYLED_ITEM || 0) + (_dc.OVER_RIDING_STYLED_ITEM || 0);
        const _declFaceStyles = _dc.OVER_RIDING_STYLED_ITEM || 0;
        // [26/11] seuls les styles posés sur une géométrie surfacique comptent
        if(_declStyles && !_nColoured && (_stepDeclared.surfaceStyles ?? _declStyles) > 0)
          nasLog('WARN', `STEP colours: the file declares ${_declStyles.toLocaleString()} style(s) `
            + `but the reader returned none — every body is showing a palette colour. `
            + `MEDUSA (native) reads them; the browser fallback does not.`);
        else if(_declFaceStyles && !(result && result.xcafFaceStyled === 0)
                && !_cacheBodies.some(b => b.faces && b.faces.length))
          nasLog('WARN', `STEP colours: ${_declFaceStyles.toLocaleString()} per-face style(s) declared, `
            + `none returned by the reader — bodies are painted with their solid colour only.`);
      }
      selObjs = _impObjs;
      // [NEW V4.4.0 03/07] Overlay PMI — construit APRÈS le centrage global pass 2 :
      // les annotations subissent la MÊME bascule Z-up→Y-up et le MÊME offset commun
      // que les meshes, sinon elles flottent à côté de la pièce.
      if(_pmiPending && (_pmiPending.annotations.length || _pmiPending.semantics.length)){
        try { _pmiCommit(_pmiPending, _gOx, _gOy, _gOz, _stepGroupLabel); }
        catch(e){ nasLog('WARN', `PMI overlay failed (${e.message})`); }
      }
      _pmiPending = null;
      // [PERF 17/09] Écriture du cache de géométrie finale — DIFFÉRÉE d'une
      // macrotask : la scène doit s'afficher d'abord. L'encodage recopie les
      // buffers (quelques centaines de ms sur un gros assemblage), et rien ne
      // justifie de retarder le premier rendu de ce que l'utilisateur vient
      // d'attendre. Fire-and-forget : un échec ne casse rien, il coûte juste un
      // import complet la prochaine fois.
      // [29/09] Jamais un Turbo incomplet : ressorti du cache, il masquerait les
      // corps manquants même une fois MEDUSA démarré.
      if(_gk && _cacheBodies.length && !(_turboInfo && _turboInfo.failed && _turboInfo.failed.length)){
        const _lbl = file.name, _mGOx = _gOx, _mGOy = _gOy, _mGOz = _gOz;
        const _mNm = nonManifoldCount, _mPath = _p2Path, _mAsm = result.asmLevel || 0;   // [23/10] cf. _stepAsmNeed
        const _mAlpha = (_stepDeclared && _stepDeclared.styleAlpha
          && Object.keys(_stepDeclared.styleAlpha).length) ? _stepDeclared.styleAlpha : undefined;
        setTimeout(() => {
          try{
            const _t0e = performance.now();
            const _ab = _nspgEncode(_cacheBodies, { gOx:_mGOx, gOy:_mGOy, gOz:_mGOz,
              nonManifoldCount:_mNm, path:_mPath, deflection:_STEP_WASM_DEFLECTION,
              styleAlpha:_mAlpha, asmLevel:_mAsm, asmV:2 });   // [28/10] asmV, cf. la lecture du cache
            _geoCachePut(_gk, _ab, _lbl);
            nasLog('DBG', `[cache-geo] ${_lbl} — ${(_ab.byteLength/1024/1024).toFixed(1)} MB encoded `
              + `in ${Math.round(performance.now()-_t0e)} ms — the next import of this file `
              + `will be near-instant`);
          }catch(e){ nasLog('DBG', `[cache-geo] write skipped (${e.message})`); }
        }, 0);
      }
    }
    updProps(); updOList(); updStats();
    const ms = Math.round(performance.now()-t0);
    const kb = Math.round(file.size/1024);
    if(!_stepTurboBatch){ _lastImportStats = { chunks: _turboInfo ? _turboInfo.chunks : 1, ms, label: file.name }; updStats(); } // chrono stats panel (Turbo : nombre de tranches lues)
    // [19/09] Le meme code sert aux deux formats : dire lequel, plutot que
    // d'annoncer « STEP » a quelqu'un qui vient de deposer un IFC.
    const _fmt = (_impOpts && _impOpts.ifc) ? 'IFC (MEDUSA)' : `${_fmtName} (OCCT)`;
    nasLog('OK', `Import ${_fmt} : ${meshCount} mesh(es) — ${kb} KB — ${ms}ms`
      + (_turboInfo ? ` — Turbo, ${_turboInfo.chunks} chunk(s)` : '')
      + (nonManifoldCount - sheetCount ? ` — ⚠ ${nonManifoldCount - sheetCount} non-manifold (repaired at the first CSG; open shells stay open)` : '')
      + (sheetCount ? ` — ${sheetCount} open surface(s) by design` : ''));
    _csgLog(`✓ ${_fmt} imported: ${meshCount} mesh(es)`
      + (nonManifoldCount - sheetCount ? ` — ⚠ ${nonManifoldCount - sheetCount} non-manifold` : '')
      + (sheetCount ? ` — ${sheetCount} open surface(s)` : ''));
    // [14/11] Un IGES de surfaces (entités 144, la grande majorité des IGES) est
    // une collection de faces INDÉPENDANTES : rien dans le fichier ne dit qu'elles
    // forment un volume. Un corps « non-manifold » y est donc l'état normal du
    // fichier, pas un défaut de l'import — on le dit une fois, pour qu'il ne soit
    // pas lu comme une erreur.
    if(sheetCount)
      nasLog('INFO', `${_fmtName}: ${sheetCount} body(ies) are open surfaces by design (sheets, single faces) — kept as surfaces, not closed into solids`);
    if(_isIges && nonManifoldCount)
      nasLog('INFO', 'IGES: this file describes independent trimmed surfaces, not closed solids — it is shown as surfaces (view, measure, export). '
        + 'For booleans, export a STEP solid from the source CAD system.');
    nasFaceColorReport();   // [11/09] bilan couleurs par face — une ligne, toujours
    // [16/09] Confrontation déclaration ↔ obtenu. C'est ce qui a permis de
    // trancher : sur Rocky_House, le fichier déclare 143 solides tous fermés et
    // 10 corps ressortent ouverts — parce que 12 faces sur 8 285 n'ont produit
    // AUCUN triangle. Un trou de face manquante, pas un interstice : aucune
    // tolérance de couture ne peut le fermer, il n'y a rien en face.
    try {
      if(_stepDeclared && typeof nasStepAudit === 'function')
        nasStepAudit(_stepDeclared, result, { nonManifoldCount });
    } catch(e){ nasLog('WARN', `STEP audit failed (${e.message})`); }
  } catch(err){
    nasLog('ERROR', `Import ${_fmtName} : ` + err.message);
    _nasAlert(`⚠ Import ${_fmtName} failed:\n` + err.message);
  } finally { hideSpinner(); _stepPerfReport(_perf); }
}


// ============================================================================
// module: ifc-import.js
// ============================================================================
;
/* NASSCAD IFC browser import. web-ifc 0.0.78 (MPL-2.0), bundled locally.
 * [28/09 — audit] 0.0.77 → 0.0.78 : 0.0.77 appliquait deux fois la position d'une
 * IfcSphere et la rendait retournée (volume négatif) — nos propres exports
 * revenaient faux. Corrigé en 0.0.78, vérifié par aller-retour export/import.
 * Geometry import: IFC2X3 / IFC4 / IFC4X3. The original BIM relationship and
 * property graph is not retained: exported NASSCAD geometry is IFC4 proxies.
 */
// 'use strict';  (file-level directive: see the bundle header)

const _ifcAssetBase = new URL('.', document.currentScript.src).href;
let _ifcApiPromise = null;
let _ifcImportQueue = Promise.resolve();

function _ifcLoadScript(name){
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL(name, _ifcAssetBase).href;
    script.onload = resolve;
    script.onerror = () => { script.remove(); reject(new Error('IFC: missing companion file: ' + name)); };
    document.head.appendChild(script);
  });
}

function _ifcGetApi(){
  if(!_ifcApiPromise){
    _ifcApiPromise = (async () => {
      if(typeof WebIFC === 'undefined') await _ifcLoadScript('web-ifc-api-iife.js');
      if(!globalThis._NASSCAD_IFC_WASM_URL) await _ifcLoadScript('nasscad-ifc-wasm.js');
      const api = new WebIFC.IfcAPI();
      // Embedded data URL supports double-click/file:// and HTTP, without a
      // CDN, a server, CORS headers or a multi-thread WASM worker.
      await api.Init(() => globalThis._NASSCAD_IFC_WASM_URL, true);
      return api;
    })().catch(error => { _ifcApiPromise = null; throw error; });
  }
  return _ifcApiPromise;
}

function _ifcDispose(objects){
  for(const o of objects){
    if(o.mesh.parent) o.mesh.parent.remove(o.mesh);
    o.mesh.geometry.dispose();
    const materials = Array.isArray(o.mesh.material) ? o.mesh.material : [o.mesh.material];
    materials.forEach(m => m.dispose());
  }
}

// Queue direct script calls as well as UI batches: a single WASM instance and
// the global undo/scene state must not be mutated by overlapping imports.
function importIFC(file, opts){
  const task = _ifcImportQueue.then(() => _ifcImportBrowser(file, opts || {}));
  _ifcImportQueue = task.catch(() => {});
  return task;
}

async function _ifcImportBrowser(file, opts){
  const pending = [];
  let api, modelID = -1, committed = false;
  const t0 = performance.now();
  if(!opts.silent) showSpinner('Import IFC', file.name + ' — reading locally…');
  try{
    const bytes = new Uint8Array(await file.arrayBuffer());
    // Avoid passing arbitrary/empty input to the native parser. Header only;
    // geometry is parsed by web-ifc, never by a home-grown STEP parser.
    const header = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 1048576)));
    if(!/^\s*(?:\uFEFF)?\s*ISO-10303-21\s*;/i.test(header) ||
       !/FILE_SCHEMA\s*\(\s*\(\s*'IFC/i.test(header))
      throw new Error('This file does not contain a valid IFC (STEP) model.');
    // [19/11] Un fichier coupé (téléchargement interrompu, disque plein) passait
    // en silence : web-ifc lit ce qu'il trouve. Un fichier STEP complet finit
    // par END-ISO-10303-21; — sans lui, on importe mais on le dit.
    const tail = new TextDecoder().decode(bytes.subarray(Math.max(0, bytes.length - 4096)));
    const truncated = !/END-ISO-10303-21\s*;/i.test(tail);
    api = await _ifcGetApi();
    await new Promise(resolve => setTimeout(resolve, 0));
    modelID = api.OpenModel(bytes, {COORDINATE_TO_ORIGIN:false, CIRCLE_SEGMENTS:32});
    if(modelID < 0) throw new Error('Unsupported IFC schema or unreadable file.');
    const schema = api.GetModelSchema(modelID);
    const fileLabel = file.name.replace(/\.[^.]+$/, '') || 'IFC';
    const bounds = new THREE.Box3();
    let productCount = 0, skipped = 0, triangles = 0;

    api.StreamAllMeshes(modelID, flat => {
      if(!flat.geometries.size()) return;
      let product = {};
      try { product = api.GetLine(modelID, flat.expressID) || {}; } catch(e){}
      const value = v => v && v.value != null ? String(v.value) : '';
      const name = value(product.Name) || value(product.LongName) || ('IFC_' + flat.expressID);
      const type = api.GetNameFromTypeCode(product.type || api.GetLineType(modelID, flat.expressID));
      let productMade = false;
      for(let part=0; part<flat.geometries.size(); part++){
        const placed = flat.geometries.get(part);
        let handle, geo = null, material = null;
        try{
          handle = api.GetGeometry(modelID, placed.geometryExpressID);
          const vertices = api.GetVertexArray(handle.GetVertexData(), handle.GetVertexDataSize());
          const indices = api.GetIndexArray(handle.GetIndexData(), handle.GetIndexDataSize());
          if(!vertices.length || !indices.length){ skipped++; continue; }
          const count = vertices.length / 6;
          if(!Number.isInteger(count) || indices.length % 3) throw new Error('Invalid IFC mesh #' + flat.expressID);
          const positions = new Float32Array(count*3), normals = new Float32Array(count*3);
          for(let v=0; v<count; v++) for(let k=0; k<3; k++){
            const p = vertices[v*6+k], n = vertices[v*6+k+3];
            if(!Number.isFinite(p) || !Number.isFinite(n)) throw new Error('Invalid IFC coordinate #' + flat.expressID);
            positions[v*3+k] = p; normals[v*3+k] = n;
          }
          const index = new Uint32Array(indices);
          for(const v of index) if(v >= count) throw new Error('Invalid IFC index #' + flat.expressID);
          const tf = placed.flatTransformation;
          if(tf.length !== 16 || !Array.from(tf).every(Number.isFinite)) throw new Error('Invalid IFC placement #' + flat.expressID);
          // web-ifc already returns Y-up placements in METRES regardless of
          // the source unit. Only convert m -> mm, do not rotate a second time.
          // Keep translation in the double precision Object3D position; baking
          // survey coordinates into Float32 vertices would destroy small detail.
          const matrix = new THREE.Matrix4().fromArray(tf);
          const translation = new THREE.Vector3(tf[12]*1000, tf[13]*1000, tf[14]*1000);
          matrix.setPosition(0,0,0);
          matrix.premultiply(new THREE.Matrix4().makeScale(1000,1000,1000));
          if(matrix.determinant() < 0) for(let i=0;i<index.length;i+=3){ const v=index[i+1]; index[i+1]=index[i+2]; index[i+2]=v; }
          geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.BufferAttribute(positions,3));
          geo.setAttribute('normal', new THREE.BufferAttribute(normals,3));
          geo.setIndex(new THREE.BufferAttribute(index,1));
          geo.applyMatrix4(matrix);
          geo.computeBoundingBox();
          if(![geo.boundingBox.min.x,geo.boundingBox.min.y,geo.boundingBox.min.z,
               geo.boundingBox.max.x,geo.boundingBox.max.y,geo.boundingBox.max.z].every(Number.isFinite))
            throw new Error('Invalid IFC dimensions #' + flat.expressID);
          bounds.union(geo.boundingBox.clone().translate(translation));
          const c = placed.color;
          const clamp = (x, fallback) => Number.isFinite(x) ? Math.min(1,Math.max(0,x)) : fallback;
          const color = new THREE.Color(clamp(c.x,0.7),clamp(c.y,0.7),clamp(c.z,0.7));
          const alpha = clamp(c.w,1);
          const hex = '#'+((Math.round(clamp(c.x,0.7)*255)<<16)|(Math.round(clamp(c.y,0.7)*255)<<8)|Math.round(clamp(c.z,0.7)*255)).toString(16).padStart(6,'0');
          material = new THREE.MeshPhongMaterial({color:hex, opacity:alpha, transparent:alpha<1,
            shininess:8, specular:0x1a1a1a, side:THREE.DoubleSide});
          const mesh = new THREE.Mesh(geo,material);
          mesh.position.copy(translation); mesh.castShadow = true;
          pending.push({name: name + (flat.geometries.size()>1 ? ' ['+(part+1)+']' : ''),
            type:'csg', mesh, color:hex, isHole:false,
            ifc:{schema, sourceFile:file.name, expressId:flat.expressID, globalId:value(product.GlobalId),
              type, name, description:value(product.Description), partIndex:part}});
          triangles += index.length/3;
          productMade = true;
          geo = null; material = null; // ownership transferred to pending
        } finally {
          if(handle) handle.delete();
          if(geo) geo.dispose();
          if(material) material.dispose();
        }
      }
      if(productMade) productCount++;
    });
    if(!pending.length) throw new Error('No usable 3D geometry in this IFC file.');
    if(!opts.noUndo && typeof undoPush === 'function') undoPush('import IFC');
    const groupId = 'stepgrp_' + (++_stepGroupSeq);
    for(const o of pending){
      o.id = ++objCnt;
      o.stepGroupId = groupId; o.stepGroupLabel = fileLabel;
      scene.add(o.mesh); o.mesh.updateMatrixWorld(true); objs.push(o);
    }
    committed = true;
    selObjs = pending.slice();
    if(opts.fitView !== false && typeof camT !== 'undefined'){
      bounds.getCenter(camT);
      const radius = bounds.getSize(new THREE.Vector3()).length()/2;
      const halfFov = (cam.fov || 45)*Math.PI/360;
      const fitAngle = Math.min(halfFov, Math.atan(Math.tan(halfFov)*(cam.aspect || 1)));
      camA.dist = Math.max(10, radius / Math.sin(fitAngle) * 1.15);
      cam.far = Math.max(cam.far,camA.dist + radius*4);
      cam.updateProjectionMatrix(); updCam();
    }
    updProps(); updOList(); updStats();
    nasLog('OK', 'Import '+schema+' — '+productCount+' element(s), '+pending.length+' mesh(es), '+triangles+
      ' triangles — dimensions and placements kept in mm — '+Math.round(performance.now()-t0)+' ms');
    if(skipped) nasLog('WARN','IFC: '+skipped+' empty representation(s) skipped.');
    if(truncated) nasLog('WARN','IFC: '+file.name+' is truncated (no END-ISO-10303-21 at the end of the file) — the model may be incomplete.');
    nasLog('INFO','IFC: geometry import — the full BIM properties and relationships are not kept when exporting again.');
    return pending;
  } finally {
    try {
      if(api && modelID >= 0) api.CloseModel(modelID);
    } finally {
      if(!committed) _ifcDispose(pending);
      if(!opts.silent) hideSpinner();
    }
  }
}

// ============================================================================
// module: nasscad-io.js
// ============================================================================
;
// ══════════════════════════════════════════════════════════════════════════
// nasscad-io.js — module I/O maillage unifié (3MF, GLB, OBJ, PLY, STL —
// export + import pour chacun) — [14/11] + AMF (import/export), FBX (import),
// glTF texte (.gltf : export, import avec .bin externes) : sections en fin de
// fichier et dans expGLB/importGLB. Regroupement demandé par Nass (29/08) des
// 10 fichiers io-*.js précédemment séparés :
//   io-3mf-export.js · io-3mf-import.js · io-glb-export.js · io-glb-import.js
//   io-obj-export.js · io-obj-import.js · io-ply-export.js · io-ply-import.js
//   io-stl-export.js · io-stl-import.js
// Regroupement MÉCANIQUE — aucune ligne de logique modifiée, uniquement la
// concaténation. Chaque section ci-dessous garde son ancien nom de fichier
// en repère (traçabilité), et son propre commentaire de contrat de
// dépendances (vérifié par ESLint no-undef à l'origine, pas deviné).
// Vérifié avant fusion : aucune collision de nom entre les 10 fichiers —
// tous les helpers top-level (_decodeDracoEncWasmB64/_decodeDracoWasmB64,
// _dracoEncInst/_dracoInst, _getDracoEncoder/_getDraco, etc.) sont déjà
// distincts Encoder/Decoder ; tous les autres helpers internes (_crc32,
// _zipEntry, cv, faceNormal, _tags, _tag…) sont déclarés À L'INTÉRIEUR de
// leur fonction (exp3MF/import3MF/expSTL/…), donc scope-local, zéro risque
// de shadowing global inter-module.
//
// Contrat de dépendances externes — UNION des 10 modules d'origine :
//   scene, objs, selObjs, objCnt, COL, PS                     — scene state
//   THREE                                                      — Three.js global
//   nasLog, showSpinner, hideSpinner, _nasAlert                — app-wide helpers
//   undoPush, updProps, updOList, updStats                     — app-wide helpers
//   makeGeoHD                                                  — géométrie HD (export)
//   NASSCAD_VERSION                                            — texte des exports
//   _nasDownload                                               — téléchargement partagé
//   _nasSaveWithHandle                                         — [NEW V4.7.2] écriture directe sur
//                                                                 dossier choisi (showSaveFilePicker),
//                                                                 fallback _nasDownload — cf. htm
//   _findFreePos, _csgLog                                      — placement/UI
//   _weldAndCheckManifold, _capStepGaps                        — [02/09] contrôle et
//                                                                 réparation d'étanchéité
//                                                                 avant export — cf. htm
//   computeCenterOfGravity                                     — géométrie (import 3MF)
//   _breathe                                                   — parsing coopératif (import STL/OBJ/PLY)
//   DracoEncoderModule, DracoDecoderModule                     — companions WASM optionnels (GLB)
//   _applyFaceColors                                           — [17/09] step-import.js : couleurs
//                                                                 par face (3MF/PLY/OBJ/STL) ;
//                                                                 absent ⇒ couleur dominante seule
//   NASSCAD_MATERIALS                                          — [17/09] nasscad-materials.js,
//                                                                 optionnel (métal → PBR du GLB)
//
// [AUDIT I/O 17/09] Import/export hors STEP audités et corrigés contre un banc
// reproductible — voir le bloc « Helpers partagés » juste en dessous et le
// commentaire [AUDIT 17/09] en tête de chaque fonction retouchée.
//
// [NEW V4.7.2] exp3MF/expGLB/expOBJ/expPLY/expSTL/expSTLascii sont maintenant
// async et ouvrent showSaveFilePicker (Chrome/Edge, hors Electron) EN TOUT
// PREMIER — avant tout traitement — pour choisir le dossier de destination,
// exactement comme step-export.js le fait déjà pour le STEP. Annuler le
// dialogue annule l'export (pas de fallback silencieux). Une erreur du picker
// pour une autre raison, ou son absence (Firefox/Safari), retombe sur
// _nasDownload (Téléchargements en navigateur standard, dialogue natif
// showSaveDialog déjà géré par _nasDownload lui-même en Electron).
// ══════════════════════════════════════════════════════════════════════════

// ── [FIX 05/09 — Nass] Choix de la matrice d'export ─────────────────────────
// Les 6 exports (3MF, GLB, OBJ, PLY, STL bin, STL ascii) testaient
// `so.type !== 'csg'` pour decider d'appliquer rotation+position seules (geo
// reconstruite par makeGeoHD, echelle deja bakee dans W/H/D) ou la matrice
// monde complete (geo brute). Or makeGeoHD ne sait pas reconstruire tous les
// types : un 'hollowbox' recoit desormais sa geo d'affichage BRUTE, qui a
// besoin du scale. La vraie question est « makeGeoHD a-t-il reconstruit ? »,
// et c'est _csgCanRebuild() (defini dans le host) qui y repond.
// Repli defensif : si le host est plus ancien, on retombe sur l'ancien test.
function _ioCanRebuild(o){
  return (typeof _csgCanRebuild === 'function')
    ? _csgCanRebuild(o)
    : (o && o.type !== 'csg');
}

// ══════════════════════════════════════════════════════════════════════════
// [AUDIT I/O 17/09] Helpers partagés — audit import/export hors STEP, mené
// contre un corpus réel (191 GLB NASA, 33 STL, l'OBJ Vénus de Milo 131 Mo) et
// un corpus de cas limites fabriqué et vérifié avec lib3mf, trimesh, plyfile,
// le validateur Khronos et les loaders three.js r186. Chaque correctif
// ci-dessous répond à un défaut REPRODUIT sur ce banc, pas à une hypothèse.
// ══════════════════════════════════════════════════════════════════════════

// Géométrie d'export cuite en repère monde (Y-up), selon la règle
// _ioCanRebuild. Remplace les six copies du même bloc dans les exports.
// Ajout : si la matrice est un MIROIR (déterminant < 0), applyMatrix4 déplace
// les sommets mais ne retourne pas les triangles — le solide sortait retourné
// comme un gant (normales vers l'intérieur, volume négatif pour un slicer).
function _ioBakeGeo(so){
  const g = makeGeoHD(so);
  let M = so.mesh.matrixWorld;
  if(_ioCanRebuild(so)){
    const _p=new THREE.Vector3(),_q=new THREE.Quaternion(),_s=new THREE.Vector3();
    so.mesh.matrixWorld.decompose(_p,_q,_s);
    M = new THREE.Matrix4().makeRotationFromQuaternion(_q); M.setPosition(_p);
  }
  g.applyMatrix4(M);
  if(M.determinant() < 0) _ioFlipWinding(g);
  return _nasCleanTriangles(g);
}

// Retourne l'orientation de chaque triangle (échange des sommets 2 et 3).
function _ioFlipWinding(g){
  if(g.index){
    const a = g.index.array;
    for(let i = 0; i + 2 < a.length; i += 3){ const t = a[i+1]; a[i+1] = a[i+2]; a[i+2] = t; }
    g.index.needsUpdate = true;
    return;
  }
  for(const k in g.attributes){
    const at = g.attributes[k], a = at.array, s = at.itemSize;
    for(let i = 0; i + 3*s <= a.length; i += 3*s)
      for(let j = 0; j < s; j++){ const t = a[i+s+j]; a[i+s+j] = a[i+2*s+j]; a[i+2*s+j] = t; }
    at.needsUpdate = true;
  }
}

// Couleur 'rrggbb' d'un objet. Un corps STEP multi-couleur porte un TABLEAU
// de matériaux : `o.mesh.material.color` y vaut undefined, et l'export 3MF
// plantait sur `.getHexString()` — spinner figé, aucun fichier. Un corps en
// mode trou affiche du rouge d'interface : c'est o.color qui porte sa teinte.
function _ioObjColorHex(o){
  if(o.isHole && typeof o.color === 'string' && /^#?[0-9a-f]{6}/i.test(o.color))
    return o.color.replace('#','').slice(0,6).toLowerCase();
  const m = Array.isArray(o.mesh.material) ? o.mesh.material[0] : o.mesh.material;
  if(m && m.color) return m.color.getHexString();
  if(typeof o.color === 'string' && /^#?[0-9a-f]{6}/i.test(o.color))
    return o.color.replace('#','').slice(0,6).toLowerCase();
  return 'cccccc';
}

// Palette par face d'un corps multi-matériau : ['rrggbb', …] indexée par
// materialIndex, ou null. Mêmes sources que _faceStyle (hôte) : _holePal pour
// un corps en mode trou, sinon la couleur de chaque matériau. Les groupes de
// BoxGeometry & co. ne comptent pas : sans tableau de matériaux, ils ne
// portent aucune couleur.
function _ioFacePalette(o){
  const L = o.mesh.material;
  const g = o.mesh.geometry;
  if(!Array.isArray(L) || L.length < 2 || !g || !g.groups || !g.groups.length) return null;
  if(o._holePal && o._holePal.length === L.length)
    return o._holePal.map(h => (typeof h === 'number' ? h.toString(16).padStart(6,'0') : String(h).replace('#','').slice(0,6)).toLowerCase());
  return L.map(m => (m && m.color) ? m.color.getHexString() : _ioObjColorHex(o));
}

// Matériau par triangle (Int32Array, -1 = aucun groupe) depuis geometry.groups.
// Les plages sont en unités d'index (géo indexée) ou de sommets (soupe) : dans
// les deux cas, triangle = unité / 3.
function _ioTriMaterial(g){
  const n = g.index ? g.index.count/3 : g.attributes.position.count/3;
  const tm = new Int32Array(n).fill(-1);
  for(const gr of (g.groups || [])){
    const a = Math.floor(gr.start/3), b = Math.min(n, Math.floor((gr.start + gr.count)/3));
    for(let t = a; t < b; t++) tm[t] = gr.materialIndex || 0;
  }
  return tm;
}

// Soudure EXACTE (bits identiques) des positions d'une soupe → géométrie
// indexée, sans déplacer aucun sommet. Pour l'OBJ, dont les normales sont
// écrites par face : une soupe STL de 2,2 M de sommets n'en garde que 360 k
// (dragon Stanford), et le fichier maigrit d'autant.
function _ioWeldExact(g){
  if(g.index) return g;
  const P = g.attributes.position.array, n = P.length / 3;
  const bits = new Uint32Array(P.buffer, P.byteOffset, P.length);
  let cap = 1; while(cap < n*2) cap <<= 1;
  const mask = cap - 1, table = new Int32Array(cap).fill(-1);
  const remap = new Uint32Array(n), rep = [];
  for(let i = 0; i < n; i++){
    const x = bits[3*i], y = bits[3*i+1], z = bits[3*i+2];
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & mask;
    for(;;){
      const s = table[h];
      if(s < 0){ table[h] = i; remap[i] = rep.length; rep.push(i); break; }
      if(bits[3*s] === x && bits[3*s+1] === y && bits[3*s+2] === z){ remap[i] = remap[s]; break; }
      h = (h + 1) & mask;
    }
  }
  const out = new THREE.BufferGeometry();
  const np = new Float32Array(rep.length*3);
  for(let k = 0; k < rep.length; k++){ np[3*k] = P[3*rep[k]]; np[3*k+1] = P[3*rep[k]+1]; np[3*k+2] = P[3*rep[k]+2]; }
  out.setAttribute('position', new THREE.BufferAttribute(np, 3));
  out.setIndex(new THREE.BufferAttribute(remap, 1));
  for(const gr of g.groups) out.addGroup(gr.start, gr.count, gr.materialIndex);
  g.dispose();
  return out;
}

// Extrait les triangles [start, start+count) d'une géométrie (soupe ou
// indexée) dans une géométrie autonome non indexée — découpe des parties OBJ
// (o/g) et STL (plusieurs « solid ») en objets distincts (importMesh).
function _ioSliceTris(g, start, count){
  const out = new THREE.BufferGeometry();
  const ix = g.index ? g.index.array : null;
  for(const k in g.attributes){
    const at = g.attributes[k], s = at.itemSize, src = at.array;
    let dst;
    if(ix){
      dst = new (src.constructor)(count*3*s);
      for(let t = 0; t < count; t++) for(let c = 0; c < 3; c++){
        const v = ix[3*(start + t) + c];
        for(let j = 0; j < s; j++) dst[(3*t + c)*s + j] = src[v*s + j];
      }
    } else {
      dst = src.slice(3*start*s, 3*(start + count)*s);
    }
    out.setAttribute(k, new THREE.BufferAttribute(dst, s, at.normalized));
  }
  return out;
}

// sRGB ↔ linéaire (glTF stocke baseColorFactor en LINÉAIRE ; three r128 et
// l'interface NASSCAD manipulent des hex sRGB).
function _ioSrgb2Lin(c){ return c <= 0.04045 ? c/12.92 : Math.pow((c + 0.055)/1.055, 2.4); }
function _ioLin2Srgb(c){
  if(!(c > 0)) return 0; if(c >= 1) return 1;
  return c <= 0.0031308 ? 12.92*c : 1.055*Math.pow(c, 1/2.4) - 0.055;
}

// Échappement XML (noms d'objets écrits dans le 3MF). Un « & » ou un « < »
// dans un nom — fréquent dans les noms de produits STEP — rendait tout le
// 3MF illisible : lib3mf, PrusaSlicer et Bambu Studio refusent le fichier.
// [19/11] Nom écrit dans un fichier maillé : sans le suffixe « _N » que la scène
// ajoute à chaque corps (N = son id) — sinon chaque aller-retour l'allonge
// (Cube_1 -> Cube_1_8 -> Cube_1_8_15). Un nom choisi par l'utilisateur, qui ne
// finit pas par l'id du corps, est écrit tel quel.
function _ioBodyName(so){
  const n = String((so && so.name) != null ? so.name : '');
  const id = so && so.id;
  if(id != null){ const suf = '_' + id; if(n.length > suf.length && n.endsWith(suf)) return n.slice(0, -suf.length); }
  return n;
}
function _ioXml(s){
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]))
                  .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}

// Couleurs par triangle issues d'un fichier (PLY, OBJ, STL, 3MF) → groupes +
// tableau de matériaux, par _applyFaceColors (step-import.js), exactement le
// modèle des corps STEP multi-couleurs. faceRGB : Int32Array, 0xRRGGBB ou -1.
// Au-delà de maxColors teintes distinctes (32 par défaut : couleurs de
// sommets ou de faces PLY/OBJ/STL), c'est un scan coloré, pas des faces
// peintes : un matériau par teinte n'aurait aucun sens, on rend la teinte
// moyenne. Les appelants dont les teintes viennent d'une TABLE de matériaux
// (glTF, ressources 3MF) passent un plafond plus haut. Retourne {mats|null, hex:'#rrggbb'|null}. Réordonne les
// triangles de geo (par couleur) pour obtenir des plages contiguës.
function _ioApplyFaceRGB(geo, faceRGB, name, maxColors, prefer){
  maxColors = maxColors || 32;
  const n = faceRGB ? faceRGB.length : 0;
  if(!n) return {mats:null, hex:null};
  const count = new Map();
  let sr = 0, sg = 0, sb = 0, ns = 0;
  for(let t = 0; t < n; t++){
    const c = faceRGB[t]; if(c < 0) continue;
    count.set(c, (count.get(c)||0) + 1);
    sr += c >> 16 & 255; sg += c >> 8 & 255; sb += c & 255; ns++;
  }
  if(!ns) return {mats:null, hex:null};
  const hx = v => '#' + v.toString(16).padStart(6,'0');
  let dom = -1, dn = -1;
  // À égalité : la couleur de l'objet si le fichier en donne une (prefer), sinon
  // la plus basse — deux imports du même fichier donnent la même couleur.
  for(const [c, k] of count)
    if(k > dn || (k === dn && dom !== prefer && (c === prefer || c < dom))){ dn = k; dom = c; }
  if(count.size === 1) return {mats:null, hex:hx(dom)};
  if(count.size > maxColors)
    return {mats:null, hex:hx((Math.round(sr/ns) << 16) | (Math.round(sg/ns) << 8) | Math.round(sb/ns))};
  // Tri stable des triangles par couleur (triangles sans couleur → dominante)
  const col = new Int32Array(n);
  for(let t = 0; t < n; t++) col[t] = faceRGB[t] < 0 ? dom : faceRGB[t];
  const order = new Uint32Array(n);
  for(let t = 0; t < n; t++) order[t] = t;
  order.sort((a, b) => (col[a] - col[b]) || (a - b));
  if(geo.index){
    const src = geo.index.array, dst = new (src.constructor)(src.length);
    for(let k = 0; k < n; k++){ const t = order[k]; dst[3*k] = src[3*t]; dst[3*k+1] = src[3*t+1]; dst[3*k+2] = src[3*t+2]; }
    geo.setIndex(new THREE.BufferAttribute(dst, 1));
  } else {
    for(const key in geo.attributes){
      const at = geo.attributes[key], s = at.itemSize, src = at.array, dst = new (src.constructor)(src.length);
      for(let k = 0; k < n; k++){ const t = order[k]; for(let j = 0; j < 3*s; j++) dst[3*k*s + j] = src[3*t*s + j]; }
      geo.setAttribute(key, new THREE.BufferAttribute(dst, s, at.normalized));
    }
  }
  // Table au format _applyFaceColors : [r, g, b, start, count] (plages en index)
  const rows = [];
  let k = 0;
  while(k < n){
    const c = col[order[k]]; let e = k;
    while(e < n && col[order[e]] === c) e++;
    rows.push([(c >> 16 & 255)/255, (c >> 8 & 255)/255, (c & 255)/255, 3*k, 3*(e - k)]);
    k = e;
  }
  const mats = (typeof _applyFaceColors === 'function') ? _applyFaceColors(geo, rows, name) : null;
  return {mats, hex:hx(dom)};
}

// ═══════════════════════════════ 3MF ════════════════════════════════════
// ── io-3mf-export.js ──────────────────────────────────────────────────────
// ── Export 3MF ──────────────────────────────────────────────────────────────
// ZIP writer minimal (stored, no compression) + 3MF core + material extension
// ══════════════════════════════════════════════════════════════════════════
// _watertightGate — contrôle d'étanchéité avant tout export destiné à
// l'impression (3MF, STL binaire).
//
// POURQUOI ICI. Un maillage non fermé ne fait pas échouer l'export : il fait
// échouer l'IMPRESSION, six heures plus tard, sur la machine. Les slicers le
// réparent — mais silencieusement et avec leurs propres hypothèses. Ce
// garde-fou fait la même chose en le DISANT, et avec le moteur de
// l'application plutôt qu'avec celui du slicer.
//
// OÙ EST LE RISQUE — mesuré, et PAS là où on l'attendrait :
//   · ce qui sort du CSG est fermé PAR CONSTRUCTION : c'est l'invariant de
//     Manifold, et le moteur lit déjà manifold_status ;
//   · ce qui entre par STEP est cousu et vérifié (_weldAndCheckManifold et
//     son échelle de tolérances, cf. importSTEP) ;
//   · les GÉNÉRATEURS aussi sont propres. Vérifié un par un au moment d'écrire
//     ce garde-fou — spur, hélicoïdal, chevrons, avec et sans perçage, en
//     qualité 96 et 256, plus la poulie V : 0 arête à nu, 0 arête surnuméraire,
//     étanches. (Un comptage antérieur sur la soupe de triangles BRUTE, sans
//     soudure ni exclusion des triangles dégénérés, donnait 652 "arêtes
//     non-manifold" sur l'engrenage par défaut : c'était un artefact de mesure.
//     Ces 652 venaient de ~1156 triangles dégénérés — points de contour
//     dupliqués après chaque absarc — pas de trous. Un maillage soudé les
//     absorbe, et _edgeManifoldCheck les écarte explicitement.)
//
// Alors pourquoi ce garde-fou ? Pour les deux cas qui restent, et qui sont
// réels :
//   1. les maillages IMPORTÉS — un STL/OBJ/PLY/3MF venu d'ailleurs entre dans
//      objs sans aucun contrôle et ressort tel quel à l'export. C'est le vrai
//      trou, et c'est celui qu'on ne maîtrise pas ;
//   2. la NON-RÉGRESSION — l'étanchéité des générateurs est un fait d'aujourd'hui,
//      pas une garantie. Le prochain générateur, ou la prochaine retouche de
//      profil, peut la casser en silence. Ici, elle ne le pourra plus.
//
// NE BLOQUE JAMAIS. Il répare ce qu'il peut, dit ce qu'il a fait, et laisse
// passer. Un outil de prototypage ne se met pas en travers de son utilisateur :
// c'est lui qui a demandé l'export, il l'aura, informé.
//
// items : [{geo, name}] — MUTÉ. _manifoldRepair libère la géo d'entrée et en
// rend une nouvelle, donc l'appelant DOIT relire items[i].geo après l'appel.
async function _watertightGate(items, label){
  const t0 = performance.now();
  // Au-delà de ce seuil, la carte d'arêtes coûterait plus cher que l'export
  // lui-même et figerait l'onglet. On saute en le disant, plutôt que geler.
  const MAX_TRI = 2000000;
  const triOf = g => { const ix = g.index;
    return ix ? ix.count/3 : (g.attributes.position ? g.attributes.position.count/3 : 0); };

  const bad = [], skipped = [];
  for(let i = 0; i < items.length; i++){
    const g = items[i].geo;
    const nT = triOf(g);
    if(nT === 0) continue;
    if(nT > MAX_TRI){ skipped.push(items[i].name); continue; }
    let ok = null;
    try { ok = _weldAndCheckManifold(g, 4); } catch(e){ ok = null; }
    if(ok === false) bad.push(i);
  }
  for(const n of skipped)
    nasLog('DBG', `${label} — watertight check skipped on "${n}" (over ${MAX_TRI.toLocaleString('en-US')} triangles)`);

  if(!bad.length){
    nasLog('OK', `${label} — watertight: ${items.length-skipped.length} body(ies) checked, ${skipped.length} not checked, no defects found in checked bodies`
                 + ` (${Math.round(performance.now()-t0)}ms)`);
    return {checked: items.length, open: 0, repaired: 0, stillOpen: []};
  }

  if(!confirm(label+': '+bad.length+' body(ies) have mesh defects.\nAttempt to seal open boundaries for this export?\nThis can change the geometry. Cancel exports the unchanged mesh.')){nasLog('WARN',label+': exporting mesh with uncorrected defects');return {checked:items.length-skipped.length,open:bad.length,repaired:0,stillOpen:bad.map(i=>items[i].name)};}

  // ── Réparation : auto-union Manifold, exactement le chemin déjà emprunté à
  //    l'import STEP. Serveur absent ⇒ _manifoldRepair retombe silencieusement
  //    sur la géo d'origine, et le re-contrôle ci-dessous le constatera.
  // [01/10] Deux défauts distincts, longtemps comptés ensemble comme « open edges » :
  //   naked = arête portée par 1 seule face → vrai trou, _capStepGaps sait le boucher ;
  //   over  = arête portée par 4+ faces → corps FERMÉ, mais deux parties s'y touchent
  //           sans être fusionnées (faces à quelques µm l'une de l'autre). Rien à
  //           boucher : aucun bouche-trou ni auto-union ne peut les fusionner, et la
  //           pièce s'imprime normalement (le slicer fusionne couche par couche).
  // Cas réel (bouchon.json, 01/10) : 0 naked, 134 over — on annonçait 134 trous et
  // on conseillait une Union, qui ne change rien.
  const edgeStr = g => {
    const n = g._nakedEdges||0, o = g._overEdges||0, p = [];
    if(n) p.push(n + ' open edge(s)');
    if(o) p.push(o + ' edge(s) shared by 4+ faces');
    return p.join(' + ') || '0 defect';
  };
  let repaired = 0; const stillOpen = [], touching = [];
  for(let k = 0; k < bad.length; k++){
    const it = items[bad[k]];
    const before = edgeStr(it.geo);
    showSpinner(label, `Sealing ${k+1}/${bad.length} — ${it.name}…`, (k+1)/bad.length);
    // [02/09 — corrigé] C'est _capStepGaps qui répare, PAS _manifoldRepair.
    // Cette dernière passe le corps par une auto-union Manifold — or Manifold
    // EXIGE une entrée déjà manifold : sur un maillage troué son constructeur
    // échoue, la fonction retombe silencieusement sur la géométrie d'origine, et
    // le contrôle qui suit annonçait "NOT sealed" sans que rien n'ait été tenté.
    // Elle n'a jamais été un bouche-trou : sa doc dit qu'elle sert à recalculer
    // normales et winding sur un corps DÉJÀ fermé.
    // _capStepGaps, lui, trace les boucles d'arêtes à nu et les triangule —
    // ear-clipping plan, puis poids minimal en repli sur les boucles non planes.
    // Effet de bord appréciable : le contrôle ne dépend plus du moteur MEDUSA,
    // il répare hors ligne.
    let g2 = it.geo;
    if(g2._nakedEdges) try { _capStepGaps(g2); } catch(e){ /* best-effort, jamais bloquant */ }
    let ok2 = false;
    try { ok2 = _weldAndCheckManifold(g2, 4); } catch(e){ ok2 = false; }
    it.geo = g2;
    if(ok2){
      repaired++;
      nasLog('OK', `  ${it.name}: ${before} -> sealed`);
    } else if(!g2._nakedEdges){
      touching.push(it.name);
      nasLog('WARN', `  ${it.name}: closed, but ${edgeStr(g2)} — parts touching without being fused`);
    } else {
      stillOpen.push(it.name);
      nasLog('WARN', `  ${it.name}: ${before} -> ${edgeStr(g2)}, NOT sealed`);
    }
  }

  const line = `${label} — watertight: ${items.length} checked, ${bad.length} with defects, ${repaired} sealed`
             + (touching.length ? `, ${touching.length} closed with touching parts` : '')
             + (stillOpen.length ? `, ${stillOpen.length} STILL OPEN` : '')
             + ` (${Math.round(performance.now()-t0)}ms)`;
  const warn = stillOpen.length || touching.length;
  nasLog(warn ? 'WARN' : 'OK', line);
  if(typeof _csgLog === 'function') _csgLog((warn ? '⚠ ' : '✓ ') + line);

  if(stillOpen.length){
    _nasAlert('⚠ ' + stillOpen.length + ' body(ies) could not be sealed and may print badly:\n  '
      + stillOpen.slice(0,6).join('\n  ') + (stillOpen.length > 6 ? '\n  …' : '')
      + '\n\nExported anyway. Most slicers close small gaps per layer, so it may still'
      + '\nprint. If it does not: run a Union on the body, which rebuilds its topology.');
  } else if(touching.length){
    _nasAlert('⚠ ' + touching.length + ' body(ies) are closed, but contain parts that touch without being fused:\n  '
      + touching.slice(0,6).join('\n  ') + (touching.length > 6 ? '\n  …' : '')
      + '\n\nExported anyway: it prints normally (slicers fuse each layer); some slicers'
      + '\nflag these edges as non-manifold. Cause: two faces a few microns apart in the'
      + '\nmodel. To fuse them, make the parts overlap slightly (0.01 mm) and run the Union again.');
  }
  return {checked: items.length, open: bad.length, repaired, stillOpen, touching};
}

// ── ZIP (OPC) — écriture ────────────────────────────────────────────────────
// [AUDIT 17/09] Réécrit à partir du writer "stored" d'origine :
//   · DEFLATE natif (CompressionStream, Chrome 80+/Firefox 113+/Safari 16.4+),
//     repli "stored" si l'API manque. Tous les slicers écrivent leurs 3MF
//     compressés ; le XML d'un maillage se comprime 4 à 6 fois.
//   · date/heure DOS réelles : l'ancien writer écrivait 0/0 — le 1980-00-00
//     qu'affichent les outils ZIP, une date invalide au sens du format.
//   · entrées gardées en morceaux (Uint8Array[]) : un maillage de plusieurs
//     millions de triangles ne passe plus par UNE chaîne JS géante (V8 plafonne
//     vers 512 Mo de caractères).
const _ioCrcTable = (() => { const t = new Uint32Array(256); for(let i = 0; i < 256; i++){ let c = i; for(let j = 0; j < 8; j++) c = c & 1 ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[i] = c; } return t; })();
function _ioCrc32(parts){
  let c = 0xFFFFFFFF;
  for(const b of parts) for(let i = 0; i < b.length; i++) c = _ioCrcTable[(c ^ b[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
async function _ioDeflateRaw(parts){
  if(typeof CompressionStream !== 'function') return null;
  try{
    const s = new Blob(parts).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }catch(e){ return null; }
}
// entries : [{name, parts: Uint8Array[]}] → Blob du ZIP
async function _ioZipWrite(entries){
  const enc = new TextEncoder();
  const d = new Date();
  const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const dosDate = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const out = [], cd = [];
  let off = 0;
  for(const e of entries){
    const nm = enc.encode(e.name);
    const usize = e.parts.reduce((s, p) => s + p.length, 0);
    const crc = _ioCrc32(e.parts);
    const def = await _ioDeflateRaw(e.parts);
    const method = def && def.length < usize ? 8 : 0;
    const data = method === 8 ? [def] : e.parts;
    const csize = method === 8 ? def.length : usize;
    if(usize > 0xFFFFFFFE || off > 0xFFFFFFFE) throw new Error('3MF part over 4 GB — ZIP64 is not supported');
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034B50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
    lh.setUint16(8, method, true); lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, csize, true); lh.setUint32(22, usize, true);
    lh.setUint16(26, nm.length, true); lh.setUint16(28, 0, true);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014B50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true); ch.setUint16(10, method, true); ch.setUint16(12, dosTime, true);
    ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true); ch.setUint32(20, csize, true);
    ch.setUint32(24, usize, true); ch.setUint16(28, nm.length, true); ch.setUint32(42, off, true);
    out.push(new Uint8Array(lh.buffer), nm, ...data);
    cd.push(new Uint8Array(ch.buffer), nm);
    off += 30 + nm.length + csize;
  }
  const cdSize = cd.reduce((s, p) => s + p.length, 0);
  const eo = new DataView(new ArrayBuffer(22));
  eo.setUint32(0, 0x06054B50, true); eo.setUint16(8, entries.length, true); eo.setUint16(10, entries.length, true);
  eo.setUint32(12, cdSize, true); eo.setUint32(16, off, true);
  return new Blob([...out, ...cd, new Uint8Array(eo.buffer)], {type: 'model/3mf'});
}

// ══════════════════════════════════════════════════════════════════════════
// [V4.7.1 — 29/09] EXPORT SÉLECTIF — périmètre d'export commun à tous les formats
// ══════════════════════════════════════════════════════════════════════════
// Chaque exporteur reçoit désormais, en option, la LISTE des corps à écrire
// (menu Export ▸ Include : « All design » ou « Selection »). Sans liste (appel
// historique, NassScript, Electron), rien ne change : toute la scène.
//   · une liste est recoupée avec objs : un corps supprimé entre-temps n'est
//     jamais écrit, et l'ordre reste celui de la scène (ordre des fichiers
//     stable, quel que soit l'ordre des clics de sélection) ;
//   · un argument qui n'est pas un tableau (Event d'un onclick, booléen) est
//     ignoré — il ne peut pas vider l'export par accident.
function _ioExportList(list){
  if(!Array.isArray(list)) return objs;
  const want = new Set(list);
  return objs.filter(o => want.has(o));
}
// Nom de fichier proposé : celui du corps quand UN SEUL corps est exporté en
// mode sélection (« Gear.stl »), sinon le nom historique. Caractères interdits
// sous Windows / macOS remplacés, longueur bornée.
// [19/11] Repli : un fichier ouvert depuis une page du site (nasscad-handoff.js) donne
// son nom aux exports de « All design » — part.stp devient part.stl, pas model.stl.
function _ioExportBaseName(list, fallback){
  const clean = v => String(v || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\s+/g, ' ').trim()
    .replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 80);
  fallback = fallback || clean(globalThis._ioExportNameHint) || 'model';
  if(!Array.isArray(list) || list.length !== 1) return fallback;
  return clean(list[0] && list[0].name) || fallback;
}

async function exp3MF(list){
  // [NEW V4.7.2] Choix du dossier — showSaveFilePicker DOIT être appelé ICI,
  // avant tout traitement, pour rester dans la fenêtre de user-gesture
  // (même contrainte que step-export.js/doStepExport). Cancel → pas d'export.
  // API absente (Firefox/Safari) ou autre échec → fallback _nasDownload.
  let _fh=null;
  if(typeof showSaveFilePicker==='function' && !(window.electronAPI&&window.electronAPI.isElectron)){
    try{
      _fh=await showSaveFilePicker({suggestedName:_ioExportBaseName(list)+'.3mf',types:[{description:'3MF File',accept:{'model/3mf':['.3mf']}}]});
    }catch(e){
      if(e.name==='AbortError') return;
      nasLog('WARN','showSaveFilePicker: '+e.message+' — browser fallback');
    }
  }
  showSpinner('Export 3MF','Preparing…');
  // [02/09] Le rAF passe de callback à await : le contrôle d'étanchéité qui
  // suit est asynchrone.
  await new Promise(_r => requestAnimationFrame(_r));
  // [AUDIT 17/09] try/finally : une exception (corps multi-matériau, avant le
  // correctif) laissait le spinner affiché pour toujours, sans message.
  try{
    const t0 = performance.now();
    scene.updateMatrixWorld(true);

    // ── Passe 1 : géométries HD en repère monde + Z mini (pose sur le plateau)
    const geoList = [];
    let bzMin = Infinity;
    for(const so of _ioExportList(list)){
      const gHD = _ioBakeGeo(so);
      const a = gHD.attributes.position.array;
      for(let i = 1; i < a.length; i += 3) if(a[i] < bzMin) bzMin = a[i];   // Y three = Z 3MF
      geoList.push({so, gHD, base: _ioObjColorHex(so), faces: _ioFacePalette(so)});
    }
    if(!isFinite(bzMin)) bzMin = 0;

    // [02/09] Étanchéité — cf. _watertightGate. La soudure conserve l'ordre des
    // triangles : les groupes (couleurs par face) restent valides ; les
    // triangles de bouchage éventuels sont ajoutés en fin, hors groupe.
    {
      const _wt = geoList.map((e,i) => ({geo: e.gHD, name: (e.so && e.so.name) || ('body '+(i+1))}));
      await _watertightGate(_wt, 'Export 3MF');
      for(let i=0;i<geoList.length;i++) geoList[i].gHD = _wt[i].geo;
      showSpinner('Export 3MF','Writing…');
    }
    const ozShift = -bzMin;   // Z mini = 0 : la pièce repose sur le plateau ; XY inchangés

    // ── Couleurs : UNE ressource m:colorgroup (id 1), indices positionnels.
    // [AUDIT 17/09] L'ancien code écrivait <m:color id="n" …> — attribut qui
    // n'existe pas dans l'extension Materials (lib3mf refuse le fichier en mode
    // strict) — et référençait pid="n" pindex="0" : un pid qui ne désignait
    // aucune ressource dès la 2e couleur. Correct : pid="1" pindex=rang.
    const colIdx = new Map(), colList = [];
    const _ci = h => { let i = colIdx.get(h); if(i === undefined){ i = colList.length; colIdx.set(h, i); colList.push(h); } return i; };
    for(const e of geoList){ e.pi = _ci(e.base); if(e.faces) e.fi = e.faces.map(_ci); }

    const enc = new TextEncoder();
    const parts = [];
    const put = s => parts.push(enc.encode(s));
    const f4 = v => String(+v.toFixed(4));   // 4 décimales, zéros inutiles retirés
    const day = new Date().toISOString().slice(0, 10);
    put(`<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02">\n`
      + ` <metadata name="Application">NASSCAD V${_ioXml(NASSCAD_VERSION)}</metadata>\n`
      + ` <metadata name="CreationDate">${day}</metadata>\n <resources>\n  <m:colorgroup id="1">`
      + colList.map(h => `<m:color color="#${h.toUpperCase()}FF"/>`).join('') + `</m:colorgroup>\n`);

    // ── Passe 2 : un <object> par corps
    let oid = 2, nObj = 0, nTri = 0, nDegen = 0, nEmpty = 0;
    const items = [];
    for(let k = 0; k < geoList.length; k++){
      const {so, gHD, pi, fi} = geoList[k];
      const pos = gHD.attributes.position.array, ix = gHD.index ? gHD.index.array : null;
      const nV = pos.length / 3, nT = ix ? ix.length / 3 : nV / 3;
      const tm = fi ? _ioTriMaterial(gHD) : null;
      // Triangle dégénéré (deux sommets confondus après soudure) : interdit
      // par la spec (« MUST NOT ») — on l'écarte, il n'a aucune aire.
      const deg = t => { const a = ix ? ix[3*t] : 3*t, b = ix ? ix[3*t+1] : 3*t+1, c = ix ? ix[3*t+2] : 3*t+2; return a === b || b === c || a === c; };
      let kept = 0;
      for(let t = 0; t < nT; t++) if(!deg(t)) kept++;
      nDegen += nT - kept;
      if(!kept){ nEmpty++; gHD.dispose(); continue; }   // un objet sans triangle est invalide
      // Écriture par tranches : jamais une chaîne unique pour tout un corps.
      const L = [];
      const flush = () => { if(L.length){ put(L.join('')); L.length = 0; } };
      L.push(`  <object id="${oid}" name="${_ioXml(_ioBodyName(so))}" type="model" pid="1" pindex="${pi}"><mesh><vertices>`);
      for(let i = 0; i < nV; i++){
        L.push(`<vertex x="${f4(pos[3*i])}" y="${f4(-pos[3*i+2])}" z="${f4(pos[3*i+1] + ozShift)}"/>`);
        if(L.length >= 100000) flush();
      }
      L.push('</vertices><triangles>');
      for(let t = 0; t < nT; t++){
        if(deg(t)) continue;
        const a = ix ? ix[3*t] : 3*t, b = ix ? ix[3*t+1] : 3*t+1, c = ix ? ix[3*t+2] : 3*t+2;
        const m = tm ? tm[t] : -1;
        // pid explicite avec p1 : la spec autorise l'héritage du pid de l'objet,
        // mais lib3mf (référence du consortium) ne lit p1 qu'accompagné de pid.
        const p1 = (m >= 0 && fi[m] !== undefined && fi[m] !== pi) ? ` pid="1" p1="${fi[m]}"` : '';
        L.push(`<triangle v1="${a}" v2="${b}" v3="${c}"${p1}/>`);
        if(L.length >= 100000) flush();
      }
      L.push('</triangles></mesh></object>\n');
      flush();
      gHD.dispose();
      items.push(`  <item objectid="${oid}"/>`);
      oid++; nObj++; nTri += kept;
      if((k & 7) === 7){ showSpinner('Export 3MF', `Writing… ${k+1}/${geoList.length}`, (k+1)/geoList.length); await new Promise(r => setTimeout(r, 0)); }
    }
    put(` </resources>\n <build>\n${items.join('\n')}\n </build>\n</model>\n`);
    if(nDegen) nasLog('DBG', `Export 3MF — ${nDegen} degenerate triangle(s) dropped`);
    if(nEmpty) nasLog('WARN', `Export 3MF — ${nEmpty} object(s) without triangles skipped`);

    const ct = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>`;
    const rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;
    showSpinner('Export 3MF','Compressing…');
    const blob = await _ioZipWrite([
      {name: '[Content_Types].xml', parts: [enc.encode(ct)]},
      {name: '_rels/.rels',         parts: [enc.encode(rels)]},
      {name: '3D/3dmodel.model',    parts},
    ]);
    await _nasSaveWithHandle(_ioExportBaseName(list)+'.3mf', blob, 'model/3mf', _fh);
    nasLog('OK',`Export 3MF — ${nObj} object(s), ${nTri.toLocaleString('en-US')} triangles, ${colList.length} colour(s) — ${(blob.size/1024).toFixed(1)} KB — ${Math.round(performance.now()-t0)}ms`);
  }catch(err){
    nasLog('ERROR','Export 3MF: '+err.message);
    _nasAlert('⚠ Export 3MF failed:\n'+err.message);
  }finally{
    hideSpinner();
  }
}

// ── io-3mf-import.js ──────────────────────────────────────────────────────
// ── ZIP (OPC) — lecture ─────────────────────────────────────────────────────
// Index de la Central Directory (EOCD cherché depuis la fin, commentaire ZIP
// toléré). Les noms de parties OPC sont insensibles à la casse : clé en
// minuscules, sans '/' initial. Partagé par import3MF.
function _ioDecURI(s){ try{ return decodeURIComponent(s); }catch(e){ return s; } }
function _ioZipIndex(buf){
  const u8 = new Uint8Array(buf), dv = new DataView(buf);
  let eocd = -1;
  for(let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--)
    if(dv.getUint32(i, true) === 0x06054B50){ eocd = i; break; }
  if(eocd < 0) throw new Error('not a ZIP archive (end of central directory not found)');
  const cdCnt = dv.getUint16(eocd + 10, true), cdOff = dv.getUint32(eocd + 16, true);
  if(cdCnt === 0xFFFF || cdOff === 0xFFFFFFFF) throw new Error('ZIP64 archive (> 4 GB) is not supported');
  const dec = new TextDecoder();
  const map = new Map();
  let p = cdOff;
  for(let e = 0; e < cdCnt && p + 46 <= u8.length; e++){
    if(dv.getUint32(p, true) !== 0x02014B50) break;
    const meth = dv.getUint16(p + 10, true), csz = dv.getUint32(p + 20, true), usz = dv.getUint32(p + 24, true);
    const fnl = dv.getUint16(p + 28, true), exl = dv.getUint16(p + 30, true), cml = dv.getUint16(p + 32, true);
    const lh = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + fnl));
    map.set(name.replace(/^\/+/, '').toLowerCase(), {name, meth, csz, usz, lh});
    p += 46 + fnl + exl + cml;
  }
  const read = async path => {
    const key = _ioDecURI(String(path)).replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
    const en = map.get(key);
    if(!en) return null;
    if(dv.getUint32(en.lh, true) !== 0x04034B50) throw new Error('corrupt ZIP entry: ' + en.name);
    const off = en.lh + 30 + dv.getUint16(en.lh + 26, true) + dv.getUint16(en.lh + 28, true);
    const data = u8.subarray(off, off + en.csz);
    if(en.meth === 0) return data;
    if(en.meth === 8){
      const s = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(s).arrayBuffer());
    }
    throw new Error(`unsupported ZIP compression method ${en.meth} (${en.name})`);
  };
  return {map, read};
}

// ── Import 3MF ─────────────────────────────────────────────────────────────
// [AUDIT 17/09] Réécrit — défauts reproduits sur le corpus de test :
//   · partie racine trouvée par NOM ('3dmodel.model') : un 3MF valide dont la
//     racine s'appelle autrement (désignée par _rels/.rels, règle OPC) était
//     refusé → lecture de la relation StartPart, le nom en repli ;
//   · attribut `unit` ignoré : un fichier en pouces arrivait 25,4× trop petit,
//     en cm 10× → conversion en mm (micron/mm/cm/inch/foot/meter) ;
//   · couleurs : `getElementsByTagName('colorgroup')` ne voit PAS l'élément
//     préfixé `m:colorgroup` — même nos propres exports perdaient leurs
//     couleurs au retour. Recherche par nom local (NS '*'). basematerials
//     (cœur de la spec) désormais lu ; couleurs par triangle (pid/p1) rendues
//     en faces colorées, comme les corps STEP ;
//   · composants et items MIROIRS (déterminant < 0) : triangles retournés ;
//   · index de sommet hors bornes : TypeError cryptique → triangle écarté et
//     signalé ; objets type="other" jamais construits (règle de la spec) ;
//   · disposition : chaque objet était recentré puis éparpillé en spirale —
//     les positions du plateau (Bambu, Prusa) étaient perdues. L'ensemble est
//     désormais posé comme un assemblage, positions relatives conservées,
//     exactement comme l'import GLB ;
//   · double undoPush quand l'appel vient d'importMesh (qui en fait déjà un) :
//     opts.noUndo.
async function import3MF(file, opts){
  const _noUndo = !!(opts && opts.noUndo);
  showSpinner('Import 3MF', file.name);
  try{
    const buf = await file.arrayBuffer();
    const zip = _ioZipIndex(buf);
    const dec = new TextDecoder();
    const PROD = 'http://schemas.microsoft.com/3dmanufacturing/production/2015/06';
    const $$ = (el, local) => Array.from(el.getElementsByTagNameNS('*', local));
    const $1 = (el, local) => el.getElementsByTagNameNS('*', local)[0] || null;
    const kids = (el, local) => Array.from(el.children).filter(c => c.localName === local);

    // ── Partie racine : relation 3D Model de _rels/.rels (OPC), repli par nom
    let rootPath = null;
    const relBytes = await zip.read('_rels/.rels');
    if(relBytes){
      const rd = new DOMParser().parseFromString(dec.decode(relBytes), 'application/xml');
      for(const r of $$(rd, 'Relationship')){
        if(/\/3dmanufacturing\/2013\/01\/3dmodel$/.test(r.getAttribute('Type') || '')){ rootPath = r.getAttribute('Target'); break; }
      }
    }
    if(!rootPath || !zip.map.has(_ioDecURI(rootPath).replace(/^\/+/, '').toLowerCase())){
      const k = [...zip.map.keys()].find(n => n.endsWith('3dmodel.model')) || [...zip.map.keys()].find(n => n.endsWith('.model'));
      if(!k) throw new Error('no 3D model part in this package (not a 3MF file?)');
      rootPath = k;
    }

    // ── Documents .model (racine + parties externes de l'extension Production)
    const UNIT = {micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000};
    const docs = new Map();
    async function loadDoc(path){
      const key = _ioDecURI(path).replace(/^\/+/, '').toLowerCase();
      if(docs.has(key)) return docs.get(key);
      const bytes = await zip.read(key);
      if(!bytes){ docs.set(key, null); return null; }
      const xd = new DOMParser().parseFromString(dec.decode(bytes), 'application/xml');
      if(xd.getElementsByTagName('parsererror').length)
        throw new Error(`malformed XML in ${path}: ` + xd.getElementsByTagName('parsererror')[0].textContent.slice(0, 120));
      const model = xd.documentElement;
      const unit = model.getAttribute('unit') || 'millimeter';
      if(!(unit in UNIT)) nasLog('WARN', `Import 3MF: unknown unit "${unit}" in ${path} — millimetres assumed`);
      const res = $1(model, 'resources');
      const objects = new Map(), props = new Map();
      if(res){
        for(const o of kids(res, 'object')) objects.set(o.getAttribute('id'), o);
        // Groupes de propriétés porteurs de couleur : id → ['rrggbb'|null, …]
        const hex = s => { const m = /^#?([0-9a-f]{6})/i.exec(s || ''); return m ? m[1].toLowerCase() : null; };
        for(const bm of kids(res, 'basematerials')) props.set(bm.getAttribute('id'), kids(bm, 'base').map(b => hex(b.getAttribute('displaycolor'))));
        for(const cg of kids(res, 'colorgroup'))    props.set(cg.getAttribute('id'), kids(cg, 'color').map(c => hex(c.getAttribute('color'))));
      }
      const d = {key, path, scale: UNIT[unit] || 1, objects, props, model};
      docs.set(key, d);
      return d;
    }
    const root = await loadDoc(rootPath);
    if(!root) throw new Error('3D model part not found: ' + rootPath);

    // ── Transformations 3MF : 12 nombres m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32
    const ID = [1,0,0, 0,1,0, 0,0,1, 0,0,0];
    const parseTf = s => {
      if(!s) return ID;
      const m = s.trim().split(/\s+/).map(Number);
      return (m.length === 12 && m.every(isFinite)) ? m : ID;
    };
    const mulTf = (A, B) => {   // point transformé par A puis par B
      const r = new Array(12);
      for(let i = 0; i < 3; i++){
        for(let j = 0; j < 3; j++) r[3*i+j] = A[3*i]*B[j] + A[3*i+1]*B[3+j] + A[3*i+2]*B[6+j];
      }
      for(let j = 0; j < 3; j++) r[9+j] = A[9]*B[j] + A[10]*B[3+j] + A[11]*B[6+j] + B[9+j];
      return r;
    };
    const detTf = m => m[0]*(m[4]*m[8]-m[5]*m[7]) - m[1]*(m[3]*m[8]-m[5]*m[6]) + m[2]*(m[3]*m[7]-m[4]*m[6]);
    // Les translations d'un document sont dans SES unités : on les ramène en mm
    // une fois pour toutes, et tout `tf` manipulé ci-dessous est en mm.
    const toMM = (m, S) => m.map((v, i) => i >= 9 ? v*S : v);

    // ── Résolution récursive d'un objet → morceaux {pos (mm, Z-up, repère
    //    racine), tri (Uint32 index), rgb (Int32 par triangle ou null)}.
    //    tf : repère de l'objet (en mm) → repère racine (en mm).
    let badIdx = 0;
    const stack = new Set();
    async function resolve(doc, objEl, tf, out){
      const id = doc.key + '#' + objEl.getAttribute('id');
      if(stack.has(id)) throw new Error('circular component reference in 3MF');
      stack.add(id);
      const mesh = kids(objEl, 'mesh')[0];
      if(mesh){
        const vEls = $$(mesh, 'vertex'), tEls = $$(mesh, 'triangle');
        const nV = vEls.length;
        if(nV && tEls.length){
          const S = doc.scale, pos = new Float32Array(nV*3);
          for(let i = 0; i < nV; i++){
            const v = vEls[i];
            const x = +v.getAttribute('x')*S, y = +v.getAttribute('y')*S, z = +v.getAttribute('z')*S;
            pos[3*i]   = tf[0]*x + tf[3]*y + tf[6]*z + tf[9];
            pos[3*i+1] = tf[1]*x + tf[4]*y + tf[7]*z + tf[10];
            pos[3*i+2] = tf[2]*x + tf[5]*y + tf[8]*z + tf[11];
          }
          const flip = detTf(tf) < 0;
          const idx = new Uint32Array(tEls.length*3);
          const opid = objEl.getAttribute('pid'), opi = +(objEl.getAttribute('pindex') || 0);
          const colOf = (pid, pi) => { const g = doc.props.get(pid); return g && g[pi] ? parseInt(g[pi], 16) : -1; };
          const objRGB = opid !== null ? colOf(opid, opi) : -1;
          let rgb = null, n = 0;
          for(const t of tEls){
            const a = +t.getAttribute('v1'), b = +t.getAttribute('v2'), c = +t.getAttribute('v3');
            if(!(a >= 0 && a < nV && b >= 0 && b < nV && c >= 0 && c < nV) || a % 1 || b % 1 || c % 1){ badIdx++; continue; }
            idx[3*n] = a; idx[3*n+1] = flip ? c : b; idx[3*n+2] = flip ? b : c;
            const p1 = t.getAttribute('p1');
            const c1 = p1 !== null ? colOf(t.getAttribute('pid') || opid, +p1) : objRGB;
            if(c1 >= 0){ if(!rgb){ rgb = new Int32Array(tEls.length).fill(-1); } rgb[n] = c1; }
            n++;
          }
          if(n) out.push({pos, tri: idx.subarray(0, 3*n), rgb: rgb ? rgb.subarray(0, n) : null, objRGB});
        }
      }
      const comps = kids(objEl, 'components')[0];
      if(comps){
        for(const c of kids(comps, 'component')){
          const path = c.getAttributeNS(PROD, 'path') || c.getAttribute('p:path');
          const cdoc = path ? await loadDoc(path) : doc;
          if(!cdoc){ nasLog('WARN', `Import 3MF: component part ${path} missing`); continue; }
          const ref = cdoc.objects.get(c.getAttribute('objectid'));
          if(!ref) continue;
          // transformation du composant : exprimée dans les unités du document PARENT
          await resolve(cdoc, ref, mulTf(toMM(parseTf(c.getAttribute('transform')), doc.scale), tf), out);
        }
      }
      stack.delete(id);
    }

    // ── Build : un objet NASSCAD par item (les supports et 'other' écartés)
    const buildEl = $1(root.model, 'build');
    const items = buildEl ? kids(buildEl, 'item') : [];
    const targets = items.length
      ? items.map(it => ({id: it.getAttribute('objectid'), tf: toMM(parseTf(it.getAttribute('transform')), root.scale)}))
      : [...root.objects.keys()].map(id => ({id, tf: ID}));
    const bodies = [];
    let skipped = 0;
    for(const {id, tf} of targets){
      const objEl = root.objects.get(id);
      if(!objEl) continue;
      const type = objEl.getAttribute('type') || 'model';
      if(type === 'support' || type === 'solidsupport' || type === 'other'){ skipped++; continue; }
      const chunks = [];
      await resolve(root, objEl, tf, chunks);
      if(!chunks.length) continue;
      // Fusion des morceaux (composants) en une géométrie indexée
      let nV = 0, nT = 0;
      for(const ch of chunks){ nV += ch.pos.length/3; nT += ch.tri.length/3; }
      const pos = new Float32Array(nV*3), tri = new Uint32Array(nT*3);
      const rgb = chunks.some(ch => ch.rgb) ? new Int32Array(nT).fill(-1) : null;
      let vo = 0, to = 0;
      for(const ch of chunks){
        // Z-up (3MF) → Y-up (three) : (x, y, z) → (x, z, -y)
        for(let i = 0; i < ch.pos.length; i += 3){ pos[3*vo + i] = ch.pos[i]; pos[3*vo + i + 1] = ch.pos[i+2]; pos[3*vo + i + 2] = -ch.pos[i+1]; }
        for(let i = 0; i < ch.tri.length; i++) tri[3*to + i] = ch.tri[i] + vo;
        if(rgb && ch.rgb) rgb.set(ch.rgb, to);
        else if(rgb && ch.objRGB >= 0) rgb.fill(ch.objRGB, to, to + ch.tri.length/3);
        vo += ch.pos.length/3; to += ch.tri.length/3;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setIndex(new THREE.BufferAttribute(tri, 1));
      const nm = objEl.getAttribute('name') || file.name.replace(/\.[^.]+$/, '');
      const pref = chunks.find(ch => ch.objRGB >= 0);
      bodies.push({geo, rgb, name: nm, prefer: pref ? pref.objRGB : undefined});
    }
    if(badIdx) nasLog('WARN', `Import 3MF: ${badIdx} triangle(s) with invalid vertex indices dropped`);
    if(skipped) nasLog('DBG', `Import 3MF: ${skipped} support/other item(s) not imported`);
    if(!bodies.length) throw new Error('no printable object in this 3MF');

    // ── Mise en scène : assemblage, positions relatives conservées
    if(!_noUndo) undoPush('import');
    let gMin = [Infinity, Infinity, Infinity], gMax = [-Infinity, -Infinity, -Infinity];
    for(const b of bodies){
      b.geo.computeBoundingBox();
      const bb = b.geo.boundingBox;
      gMin = [Math.min(gMin[0], bb.min.x), Math.min(gMin[1], bb.min.y), Math.min(gMin[2], bb.min.z)];
      gMax = [Math.max(gMax[0], bb.max.x), Math.max(gMax[1], bb.max.y), Math.max(gMax[2], bb.max.z)];
    }
    const keep=window.NasscadImportSettings?.preserveCoordinates!==false;
    const ox = keep?0:-(gMin[0] + gMax[0])/2, oy = keep?0:-gMin[1], oz = keep?0:-(gMin[2] + gMax[2])/2;
    // Place libre calculée AVANT d'ajouter nos objets à objs : _findFreePos
    // n'examine que les positions déjà en scène (et ignore son 1er argument).
    const fp = keep?{x:0,z:0}:_findFreePos(null, Math.max(gMax[0] - gMin[0], gMax[2] - gMin[2]) + 2);
    const made = [];
    for(const b of bodies){
      const geo = b.geo;
      geo.translate(ox, oy, oz);
      const cg = computeCenterOfGravity(geo);          // pivot au centre de gravité
      geo.translate(-cg.x, -cg.y, -cg.z);
      objCnt++;
      const fc = _ioApplyFaceRGB(geo, b.rgb, b.name, 256, b.prefer);
      geo.computeVertexNormals();
      const col = fc.hex || COL[objCnt % COL.length];
      const mat = fc.mats || new THREE.MeshPhongMaterial({color: col, shininess: 8, specular: 0x1a1a1a, side: THREE.DoubleSide});
      const mesh = new THREE.Mesh(geo, mat); mesh.castShadow = true; mesh.receiveShadow = false; scene.add(mesh);
      mesh.position.set(cg.x, cg.y, cg.z);
      mesh.updateMatrixWorld(true);
      const o = {id: objCnt, name: b.name + '_' + objCnt, type: 'csg', mesh, color: col, isHole: false};
      objs.push(o); made.push(o);
    }
    made.forEach(o => { o.mesh.position.x += fp.x; o.mesh.position.z += fp.z; o.mesh.updateMatrixWorld(true); });
    selObjs = made.slice();
    updProps(); updOList(); updStats();
    hideSpinner();
    const units = [...docs.values()].filter(Boolean).map(d => d.scale);
    nasLog('OK', `Import 3MF — ${made.length} object(s) from ${file.name}` + (units.some(s => s !== 1) ? ` (units converted to mm ×${units.find(s => s !== 1)})` : ''));
    _csgLog(`✓ 3MF imported: ${made.length} object(s)`);
  }catch(err){
    hideSpinner();
    nasLog('ERROR','Import 3MF: '+err.message);
    _nasAlert('⚠ Import 3MF: '+err.message);
  }
}

// ═══════════════════════════════ GLB ════════════════════════════════════
// ── io-glb-export.js ──────────────────────────────────────────────────────
// ── Export GLB (Binary GLTF 2.0) ────────────────────────────────────────────
// Spec : https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html
// Y-up natif GLTF (pas de conversion axe) — compatible Sketchfab, Blender, Three.js
// ═══════════════════════════════════════════════════════════════════════════
// [NEW V4.6.0] Export GLB compressé Draco — symétrique de l'import (V4.5.9).
// Même moteur (nasscad-draco.js, Apache 2.0), même compagnon optionnel :
// absent = message clair, pas de crash. Mirroring du DRACOExporter officiel
// Three.js — corrigé sur un point vérifié empiriquement : DracoEncoderModule()
// renvoie une VRAIE Promise (comme le décodeur), la référence Three.js NE
// l'attend PAS (bug constaté par test direct) ; ici elle est proprement awaited.
// ═══════════════════════════════════════════════════════════════════════════
function _decodeDracoEncWasmB64(){
  if(typeof window._DRACO_ENC_WASM_B64 !== 'string' || !window._DRACO_ENC_WASM_B64.length) return null;
  const bin = atob(window._DRACO_ENC_WASM_B64);
  const bytes = new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
function _preloadDracoEncWasm(){
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', 'draco_encoder.wasm', true);
    xhr.responseType = 'arraybuffer';
    xhr.onload = () => {
      if((xhr.status === 200 || xhr.status === 0) && xhr.response && xhr.response.byteLength)
        resolve(new Uint8Array(xhr.response));
      else reject(new Error(`XHR draco_encoder.wasm: HTTP ${xhr.status} or empty response`));
    };
    xhr.onerror = () => reject(new Error('XHR draco_encoder.wasm failed (network/CORS/file://)'));
    xhr.send();
  });
}
let _dracoEncInst = null;
async function _getDracoEncoder(){
  if(!_dracoEncInst){
    if(typeof DracoEncoderModule==='undefined')
      throw new Error("Companion missing — place nasscad-draco.js next to NASSCAD to export Draco-compressed GLB files.");
    if(!window._DRACO_ENC_WASM){
      const _b64Bytes = _decodeDracoEncWasmB64();
      if(_b64Bytes){
        window._DRACO_ENC_WASM = _b64Bytes;
        nasLog('DBG', `Draco encoder WASM loaded from inline base64 (${(_b64Bytes.length/1024/1024).toFixed(1)} MB)`);
      } else {
        try { window._DRACO_ENC_WASM = await _preloadDracoEncWasm(); }
        catch(e){ nasLog('WARN', `XHR preload draco_encoder.wasm failed (${e.message}) — fallback to internal fetch()`); }
      }
    }
    _dracoEncInst = await DracoEncoderModule(window._DRACO_ENC_WASM ? { wasmBinary: window._DRACO_ENC_WASM } : {});
  }
  return _dracoEncInst;
}

// Encode un maillage INDEXÉ (POSITION + NORMAL) en un blob Draco, prêt à être
// écrit dans un bufferView GLB. Retourne aussi les unique IDs Draco par
// attribut — glTF exige un mapping EXPLICITE — et les comptes RÉELLEMENT
// encodés : l'edgebreaker peut dédoublonner des points, et les accessors du
// glTF doivent annoncer ce que le décodeur rendra (GetNumberOfEncodedPoints/
// Faces, même méthode que gltf-pipeline).
async function _encodeDracoMesh(pos, nor, idx){
  const dracoEnc = await _getDracoEncoder();
  const builder = new dracoEnc.MeshBuilder();
  const meshObj = new dracoEnc.Mesh();
  const vc = pos.length / 3;
  try{
    const idPos = builder.AddFloatAttributeToMesh(meshObj, dracoEnc.POSITION, vc, 3, pos);
    let idNor = null;
    if(nor) idNor = builder.AddFloatAttributeToMesh(meshObj, dracoEnc.NORMAL, vc, 3, nor);
    // [AUDIT 17/09] Les VRAIS indices du maillage (l'ancien code dépliait tout
    // en soupe, 3 sommets par triangle, puis numérotait 0..n-1).
    builder.AddFacesToMesh(meshObj, idx.length / 3, idx);

    const encoder = new dracoEnc.Encoder();
    encoder.SetSpeedOptions(5, 5); // équilibré, cohérent avec le défaut Three.js
    encoder.SetEncodingMethod(dracoEnc.MESH_EDGEBREAKER_ENCODING);
    // 14 bits sur la boîte de CE maillage : pas de 1/16383 de sa plus grande
    // dimension — ≈ 6 µm sur une pièce de 100 mm, 61 µm sur 1 m. (L'ancien
    // commentaire annonçait « sub-µm » : faux d'un facteur 6.)
    encoder.SetAttributeQuantization(dracoEnc.POSITION, 14);
    if(nor) encoder.SetAttributeQuantization(dracoEnc.NORMAL, 10);
    // Sans ce drapeau, GetNumberOfEncodedPoints/Faces rendent 0.
    if(typeof encoder.SetTrackEncodedProperties === 'function') encoder.SetTrackEncodedProperties(true);

    const encodedData = new dracoEnc.DracoInt8Array();
    const length = encoder.EncodeMeshToDracoBuffer(meshObj, encodedData);
    if(length === 0) throw new Error('Draco encoding failed (EncodeMeshToDracoBuffer returned 0)');
    let points = typeof encoder.GetNumberOfEncodedPoints === 'function' ? encoder.GetNumberOfEncodedPoints() : 0;
    let faces  = typeof encoder.GetNumberOfEncodedFaces  === 'function' ? encoder.GetNumberOfEncodedFaces()  : 0;

    const bytes = new Uint8Array(length);
    for(let i=0;i<length;i++) bytes[i] = encodedData.GetValue(i);

    dracoEnc.destroy(encodedData);
    dracoEnc.destroy(encoder);
    // Repli si le suivi n'est pas disponible : on décode le flux avec le
    // décodeur du même compagnon.
    if(!(points > 0 && faces > 0)){
      const dd = await _getDraco();
      const dec = new dd.Decoder(), db = new dd.DecoderBuffer(), dm = new dd.Mesh();
      try{
        db.Init(new Int8Array(bytes.buffer), length);
        const st = dec.DecodeBufferToMesh(db, dm);
        if(!st.ok()) throw new Error('Draco self-check failed: ' + st.error_msg());
        points = dm.num_points(); faces = dm.num_faces();
      } finally { dd.destroy(dm); dd.destroy(db); dd.destroy(dec); }
    }

    const attributes = { POSITION: idPos };
    if(idNor !== null) attributes.NORMAL = idNor;
    return { bytes, attributes, points, faces };
  } finally {
    dracoEnc.destroy(meshObj);
    dracoEnc.destroy(builder);
  }
}

// Sous-maillage compact (sommets réellement utilisés, renumérotés) — une
// primitive Draco par couleur doit être autonome.
function _ioSubMesh(pos, nor, tris){
  const map = new Map(), P = [], N = nor ? [] : null, I = new Uint32Array(tris.length);
  for(let k = 0; k < tris.length; k++){
    const v = tris[k];
    let r = map.get(v);
    if(r === undefined){
      r = map.size; map.set(v, r);
      P.push(pos[3*v], pos[3*v+1], pos[3*v+2]);
      if(N) N.push(nor[3*v], nor[3*v+1], nor[3*v+2]);
    }
    I[k] = r;
  }
  return {pos: new Float32Array(P), nor: N ? new Float32Array(N) : null, idx: I};
}

// Blinn-Phong (NASSCAD, three r128) → métal/rugosité (glTF) : α = √(2/(n+2)),
// roughness = √α. Métal si l'objet porte un matériau de la famille 'metal'
// (nasscad-materials.js) — sinon diélectrique. Sans ces valeurs, glTF prend
// metallicFactor = 1 par défaut : tout sortait en métal sombre dans les
// visionneuses PBR.
function _ioPbrOf(o, hex){
  const m = Array.isArray(o.mesh.material) ? o.mesh.material[0] : o.mesh.material;
  const n = (m && m.shininess > 0) ? m.shininess : 8;
  let metal = 0;
  if(o.matId && typeof NASSCAD_MATERIALS !== 'undefined'){
    const e = NASSCAD_MATERIALS.find(x => x.id === o.matId);
    if(e && e.family === 'metal') metal = 1;
  }
  const opacity = (m && m.transparent && m.opacity < 1 && !o.isHole) ? m.opacity : 1;
  return {hex, metal, rough: +Math.sqrt(Math.sqrt(2/(n + 2))).toFixed(3), opacity: +opacity.toFixed(3)};
}

// [14/11] asText : même document, écrit en .gltf (JSON lisible et éditable) —
// le tampon binaire y est embarqué en data: URI base64, donc toujours UN seul
// fichier (pas de .bin à côté à ne pas perdre). Sans Draco : un .gltf sert à
// être lu et retouché, pas à être petit — pour la taille, c'est le .glb.
async function expGLB(useDraco, list, asText){
  asText = !!asText; if(asText) useDraco = false;
  const _lbl = asText ? 'glTF' : 'GLB', _ext = asText ? '.gltf' : '.glb', _mime = asText ? 'model/gltf+json' : 'model/gltf-binary';
  let _fh=null;
  if(typeof showSaveFilePicker==='function' && !(window.electronAPI&&window.electronAPI.isElectron)){
    try{
      _fh=await showSaveFilePicker({suggestedName:_ioExportBaseName(list)+_ext,types:[{description:_lbl+' File',accept:{[_mime]:[_ext]}}]});
    }catch(e){
      if(e.name==='AbortError') return;
      nasLog('WARN','showSaveFilePicker: '+e.message+' — browser fallback');
    }
  }
  showSpinner('Export ' + _lbl, useDraco ? 'Compressing (Draco)…' : 'Preparing…');
  await new Promise(r => requestAnimationFrame(r));
  try{
  const t0 = performance.now();
  scene.updateMatrixWorld(true);
  const enc = new TextEncoder();
  // [AUDIT 17/09] UNITÉS. glTF 2.0 est en MÈTRES (spec §3.2) ; NASSCAD
  // écrivait ses millimètres tels quels : une pièce de 20 mm s'ouvrait à 20 m
  // dans Blender, Windows 3D Viewer, Sketchfab, model-viewer. Conversion
  // mm → m ici ; asset.extras.lengthUnit la signale, et l'import s'en sert
  // pour reconnaître les GLB NASSCAD antérieurs (écrits en mm).
  const S = 0.001;

  // ── Collecte : géométrie HD monde, indexée, normales, couleurs ────────────
  // Indexée + normales cohérentes → gardée telle quelle (fichier plus léger,
  // lissage conservé). Sinon → soupe à normales de face (comportement
  // d'origine, le seul correct sans normales fiables).
  const meshesIn = [];
  for(const so of _ioExportList(list)){
    let g = _ioBakeGeo(so);
    const P = g.attributes.position;
    if(!P || !P.count){ g.dispose(); continue; }
    const N = g.attributes.normal;
    if(!(g.index && N && N.count === P.count)){
      const gi = g.index ? g.toNonIndexed() : g;
      if(gi !== g) g.dispose();
      gi.computeVertexNormals();
      g = gi;
    }
    const pos = new Float32Array(g.attributes.position.array);
    for(let i = 0; i < pos.length; i++) pos[i] *= S;
    const nor = new Float32Array(g.attributes.normal.array);
    const nV = pos.length / 3;
    const soup = !g.index;
    const idx = g.index ? new Uint32Array(g.index.array) : (() => { const a = new Uint32Array(nV); for(let i = 0; i < nV; i++) a[i] = i; return a; })();
    // NORMAL doit être unitaire (spec §3.7.2.1, contrôlé par le validateur
    // Khronos). Sommets inutilisés ou triangles dégénérés laissent des normales
    // nulles : on les reprend des faces voisines, sinon (0, 0, 1).
    {
      const bad = new Uint8Array(nV); let nb = 0;
      for(let v = 0; v < nV; v++){
        const l = Math.hypot(nor[3*v], nor[3*v+1], nor[3*v+2]);
        if(l > 1e-6 && isFinite(l)){ nor[3*v] /= l; nor[3*v+1] /= l; nor[3*v+2] /= l; }
        else { bad[v] = 1; nb++; nor[3*v] = nor[3*v+1] = nor[3*v+2] = 0; }
      }
      if(nb){
        for(let t = 0; t + 2 < idx.length; t += 3){
          const a = idx[t], b = idx[t+1], c = idx[t+2];
          if(!(bad[a] | bad[b] | bad[c])) continue;
          const ux = pos[3*b]-pos[3*a], uy = pos[3*b+1]-pos[3*a+1], uz = pos[3*b+2]-pos[3*a+2];
          const vx = pos[3*c]-pos[3*a], vy = pos[3*c+1]-pos[3*a+1], vz = pos[3*c+2]-pos[3*a+2];
          const nx = uy*vz-uz*vy, ny = uz*vx-ux*vz, nz = ux*vy-uy*vx;
          for(const v of [a, b, c]) if(bad[v]){ nor[3*v] += nx; nor[3*v+1] += ny; nor[3*v+2] += nz; }
        }
        for(let v = 0; v < nV; v++) if(bad[v]){
          const l = Math.hypot(nor[3*v], nor[3*v+1], nor[3*v+2]);
          if(l > 1e-12 && isFinite(l)){ nor[3*v] /= l; nor[3*v+1] /= l; nor[3*v+2] /= l; }
          else { nor[3*v] = 0; nor[3*v+1] = 0; nor[3*v+2] = 1; }
        }
      }
    }
    // Primitives : une par couleur de face (corps multi-matériau), sinon une seule
    const base = _ioObjColorHex(so), pal = _ioFacePalette(so);
    const prims = [];
    if(pal){
      const tm = _ioTriMaterial(g);
      const byCol = new Map();
      for(let t = 0; t < tm.length; t++){
        const h = tm[t] >= 0 && pal[tm[t]] ? pal[tm[t]] : base;
        let L = byCol.get(h); if(!L){ L = []; byCol.set(h, L); }
        L.push(idx[3*t], idx[3*t+1], idx[3*t+2]);
      }
      for(const [h, L] of byCol) prims.push({hex: h, idx: new Uint32Array(L)});
    } else {
      prims.push({hex: base, idx});
    }
    g.dispose();
    meshesIn.push({name: _ioBodyName(so), pos, nor, prims, soup, pbr: _ioPbrOf(so, base)});
  }
  if(!meshesIn.length) throw new Error('nothing to export (no triangles)');

  // ── Matériaux (dédoublonnés) ──────────────────────────────────────────────
  const materials = [], matKey = new Map();
  const matOf = (hex, pbr) => {
    const k = hex + '|' + pbr.metal + '|' + pbr.rough + '|' + pbr.opacity;
    let i = matKey.get(k);
    if(i !== undefined) return i;
    const c = [0, 2, 4].map(o => +_ioSrgb2Lin(parseInt(hex.substr(o, 2), 16)/255).toFixed(5));
    const m = {name: '#' + hex, pbrMetallicRoughness: {baseColorFactor: [...c, pbr.opacity], metallicFactor: pbr.metal, roughnessFactor: pbr.rough}, doubleSided: true};
    if(pbr.opacity < 1) m.alphaMode = 'BLEND';
    i = materials.length; materials.push(m); matKey.set(k, i);
    return i;
  };

  // ── Buffer binaire + JSON ─────────────────────────────────────────────────
  const chunks = []; let binLen = 0;
  const pushView = (u8, target) => {
    const pad = (4 - (binLen % 4)) % 4;
    if(pad){ chunks.push(new Uint8Array(pad)); binLen += pad; }
    const bv = {buffer: 0, byteOffset: binLen, byteLength: u8.byteLength};
    if(target) bv.target = target;
    chunks.push(u8); binLen += u8.byteLength;
    bufferViews.push(bv);
    return bufferViews.length - 1;
  };
  const bufferViews = [], accessors = [], meshes = [], nodes = [];
  const u8of = ta => new Uint8Array(ta.buffer, ta.byteOffset, ta.byteLength);
  const idxArray = (a, nV) => nV > 65535 ? a : Uint16Array.from(a);
  const bboxOf = pos => {
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for(let i = 0; i < pos.length; i += 3) for(let k = 0; k < 3; k++){ const v = pos[i+k]; if(v < mn[k]) mn[k] = v; if(v > mx[k]) mx[k] = v; }
    return {min: mn, max: mx};
  };
  let nPrim = 0;
  for(let mi = 0; mi < meshesIn.length; mi++){
    const m = meshesIn[mi];
    const primitives = [];
    if(useDraco){
      for(const pr of m.prims){
        const sub = m.prims.length > 1 ? _ioSubMesh(m.pos, m.nor, pr.idx) : {pos: m.pos, nor: m.nor, idx: pr.idx};
        const d = await _encodeDracoMesh(sub.pos, sub.nor, sub.idx);
        const bb = bboxOf(sub.pos);
        const aPos = accessors.push({componentType: 5126, count: d.points, type: 'VEC3', min: bb.min, max: bb.max}) - 1;
        const aNor = accessors.push({componentType: 5126, count: d.points, type: 'VEC3'}) - 1;
        const aIdx = accessors.push({componentType: d.points > 65535 ? 5125 : 5123, count: d.faces*3, type: 'SCALAR'}) - 1;
        const bv = pushView(d.bytes, 0);
        const dAttr = {POSITION: d.attributes.POSITION};
        if(d.attributes.NORMAL !== undefined) dAttr.NORMAL = d.attributes.NORMAL;
        primitives.push({attributes: {POSITION: aPos, NORMAL: aNor}, indices: aIdx, mode: 4, material: matOf(pr.hex, m.pbr),
          extensions: {KHR_draco_mesh_compression: {bufferView: bv, attributes: dAttr}}});
        nPrim++;
      }
    } else {
      const nV = m.pos.length / 3, bb = bboxOf(m.pos);
      const vPos = pushView(u8of(m.pos), 34962), vNor = pushView(u8of(m.nor), 34962);
      const aPos = accessors.push({bufferView: vPos, componentType: 5126, count: nV, type: 'VEC3', min: bb.min, max: bb.max}) - 1;
      const aNor = accessors.push({bufferView: vNor, componentType: 5126, count: nV, type: 'VEC3'}) - 1;
      if(m.soup && m.prims.length === 1){
        // Soupe à une seule couleur : les indices 0..n-1 n'apportent rien (+12 o
        // par triangle) — primitive non indexée, comme avant.
        primitives.push({attributes: {POSITION: aPos, NORMAL: aNor}, mode: 4, material: matOf(m.prims[0].hex, m.pbr)});
        nPrim++;
      } else for(const pr of m.prims){
        const ia = idxArray(pr.idx, nV);
        const vIdx = pushView(u8of(ia), 34963);
        const aIdx = accessors.push({bufferView: vIdx, componentType: nV > 65535 ? 5125 : 5123, count: ia.length, type: 'SCALAR'}) - 1;
        primitives.push({attributes: {POSITION: aPos, NORMAL: aNor}, indices: aIdx, mode: 4, material: matOf(pr.hex, m.pbr)});
        nPrim++;
      }
    }
    meshes.push({name: m.name, primitives});
    nodes.push({mesh: mi, name: m.name});
    if(useDraco && (mi & 7) === 7){ showSpinner('Export GLB', `Compressing (Draco)… ${mi+1}/${meshesIn.length}`, (mi+1)/meshesIn.length); await new Promise(r => setTimeout(r, 0)); }
  }
  const binPad = (4 - (binLen % 4)) % 4;
  if(binPad){ chunks.push(new Uint8Array(binPad)); binLen += binPad; }
  const gltf = {
    asset: {version: '2.0', generator: 'NASSCAD V' + NASSCAD_VERSION, extras: {lengthUnit: 'meter'}},
    scene: 0,
    scenes: [{name: 'Scene', nodes: nodes.map((_, i) => i)}],
    nodes, meshes, materials, accessors, bufferViews,
    buffers: [{byteLength: binLen}]
  };
  if(useDraco){
    gltf.extensionsUsed = ['KHR_draco_mesh_compression'];
    gltf.extensionsRequired = ['KHR_draco_mesh_compression'];
  }

  if(asText){
    // ── .gltf : tampon en data: URI. Base64 par tranches de 3×16 Ko (multiple
    // de 3 : les tranches se concatènent sans bourrage intermédiaire).
    if(binLen > 300 * 1048576) throw new Error(`model too large for a text .gltf (${(binLen/1048576).toFixed(0)} MB of geometry) — export it as .GLB instead`);
    const all = new Uint8Array(binLen);
    { let o = 0; for(const c of chunks){ all.set(c, o); o += c.length; } }
    const b64 = [];
    for(let i = 0; i < all.length; i += 49152) b64.push(btoa(String.fromCharCode.apply(null, all.subarray(i, i + 49152))));
    gltf.buffers = [{byteLength: binLen, uri: 'data:application/octet-stream;base64,' + b64.join('')}];
    const blob = new Blob([JSON.stringify(gltf)], {type: _mime});
    await _nasSaveWithHandle(_ioExportBaseName(list)+_ext, blob, _mime, _fh);
    nasLog('OK',`Export glTF (text, embedded buffer) — ${meshesIn.length} object(s), ${nPrim} primitive(s), ${materials.length} material(s), metres — ${(blob.size/1024).toFixed(1)} KB — ${Math.round(performance.now()-t0)}ms`);
    return;
  }
  // ── Assemblage GLB : en-tête 12 o, chunk JSON (bourré d'espaces), chunk BIN
  const jsonBytes = enc.encode(JSON.stringify(gltf));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const jBuf = new Uint8Array(jsonBytes.length + jsonPad);
  jBuf.set(jsonBytes); jBuf.fill(0x20, jsonBytes.length);
  const totalLen = 12 + 8 + jBuf.length + 8 + binLen;
  const head = new DataView(new ArrayBuffer(20));
  head.setUint32(0, 0x46546C67, true); head.setUint32(4, 2, true); head.setUint32(8, totalLen, true);
  head.setUint32(12, jBuf.length, true); head.setUint32(16, 0x4E4F534A, true);
  const binHead = new DataView(new ArrayBuffer(8));
  binHead.setUint32(0, binLen, true); binHead.setUint32(4, 0x004E4942, true);
  const blob = new Blob([head.buffer, jBuf, binHead.buffer, ...chunks], {type: 'model/gltf-binary'});

  await _nasSaveWithHandle(_ioExportBaseName(list)+'.glb', blob, 'model/gltf-binary', _fh);
  nasLog('OK',`Export GLB${useDraco?' (Draco)':''} — ${meshesIn.length} object(s), ${nPrim} primitive(s), ${materials.length} material(s), metres — ${(totalLen/1024).toFixed(1)} KB — ${Math.round(performance.now()-t0)}ms`);
  } catch(err){
    nasLog('ERROR','Export ' + _lbl + ': '+err.message);
    _nasAlert('⚠ Export ' + _lbl + ' failed:\n'+err.message);
  } finally {
    hideSpinner();
  }
}

// ── io-glb-import.js ──────────────────────────────────────────────────────
// ── Import GLB (Binary GLTF 2.0) ─────────────────────────────────────────────
// Y-up natif GLTF — pas de conversion d'axe (contrairement à STL/OBJ Z-up)
// ═══════════════════════════════════════════════════════════════════════════
// [NEW V4.5.9] Support KHR_draco_mesh_compression — décodeur officiel Google
// (nasscad-draco.js, Apache 2.0), même famille de moteur WASM que
// occt-import-js/Manifold déjà embarqués. Companion OPT-IN comme les autres :
// absent = message clair, pas de crash ; présent = décodage réel.
// Séquence d'appels calquée sur THREE.DRACOLoader officiel (r128, celui déjà
// utilisé par NASSCAD) — Init(buffer) → DecodeBufferToMesh → GetAttributeByUniqueId
// (glTF fournit toujours des unique IDs, jamais un mapping 1:1 par nom) →
// GetAttributeDataArrayForAllPoints / GetTrianglesUInt32Array.
// ═══════════════════════════════════════════════════════════════════════════
function _decodeDracoWasmB64(){
  if(typeof window._DRACO_WASM_B64 !== 'string' || !window._DRACO_WASM_B64.length) return null;
  const bin = atob(window._DRACO_WASM_B64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for(let i=0;i<len;i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
function _preloadDracoWasm(){
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', 'draco_decoder_gltf.wasm', true);
    xhr.responseType = 'arraybuffer';
    xhr.onload = () => {
      if((xhr.status === 200 || xhr.status === 0) && xhr.response && xhr.response.byteLength)
        resolve(new Uint8Array(xhr.response));
      else
        reject(new Error(`XHR draco_decoder_gltf.wasm: HTTP ${xhr.status} or empty response`));
    };
    xhr.onerror = () => reject(new Error('XHR draco_decoder_gltf.wasm failed (network/CORS/file://)'));
    xhr.send();
  });
}
let _dracoInst = null;
async function _getDraco(){
  if(!_dracoInst){
    if(typeof DracoDecoderModule==='undefined')
      throw new Error("Companion missing — place nasscad-draco.js next to NASSCAD to read Draco-compressed GLB files (KHR_draco_mesh_compression).");
    if(!window._DRACO_WASM){
      const _b64Bytes = _decodeDracoWasmB64();
      if(_b64Bytes){
        window._DRACO_WASM = _b64Bytes;
        nasLog('DBG', `Draco WASM loaded from inline base64 (${(_b64Bytes.length/1024/1024).toFixed(1)} MB)`);
      } else {
        try { window._DRACO_WASM = await _preloadDracoWasm(); }
        catch(e){
          nasLog('WARN', `XHR preload draco_decoder_gltf.wasm failed (${e.message}) — fallback to internal fetch()`);
        }
      }
    }
    _dracoInst = await DracoDecoderModule(window._DRACO_WASM ? { wasmBinary: window._DRACO_WASM } : {});
  }
  return _dracoInst;
}

// ── Lecture d'un accessor glTF → tableau typé ────────────────────────────────
// [AUDIT 17/09] Réécrit. L'ancien lecteur annonçait les accessors épars sans
// les lire, ignorait `normalized` (KHR_mesh_quantization) et plantait sur un
// accessor sans bufferView. Couvre maintenant la spec 2.0 §3.6 :
//   · bufferView absent → zéros (puis valeurs éparses éventuelles) ;
//   · byteStride (entrelacé), tous les componentType ;
//   · normalized : int8 → max(c/127, −1), uint8 → c/255, int16 → max(c/32767, −1),
//     uint16 → c/65535 ;
//   · sparse : indices + valeurs substitués.
// float=true → Float32Array (attributs) ; false → Uint32Array (indices).
const _GLTF_NC = {SCALAR:1, VEC2:2, VEC3:3, VEC4:4, MAT2:4, MAT3:9, MAT4:16};
const _GLTF_CS = {5120:1, 5121:1, 5122:2, 5123:2, 5125:4, 5126:4};
function _gltfView(gltf, bufs, bvIdx){
  const bv = gltf.bufferViews && gltf.bufferViews[bvIdx];
  if(!bv) throw new Error(`glTF: bufferView ${bvIdx} missing`);
  if(bv.extensions && bv.extensions.EXT_meshopt_compression){
    const fb = gltf.buffers[bv.buffer];
    if(!bufs[bv.buffer] || (fb && fb.extensions && fb.extensions.EXT_meshopt_compression && fb.extensions.EXT_meshopt_compression.fallback))
      throw new Error('this glTF is compressed with EXT_meshopt_compression, which NASSCAD cannot decode — re-export it without meshopt (e.g. gltfpack without -c, or Blender)');
  }
  const buf = bufs[bv.buffer];
  if(!buf) throw new Error(`glTF: buffer ${bv.buffer} is not available`);
  const off = bv.byteOffset || 0;
  if(off + bv.byteLength > buf.byteLength) throw new Error(`glTF: bufferView ${bvIdx} exceeds its buffer`);
  return {buf, off, len: bv.byteLength, stride: bv.byteStride || 0};
}
function _gltfAccessor(gltf, bufs, accIdx, float){
  const acc = gltf.accessors && gltf.accessors[accIdx];
  if(!acc) throw new Error(`glTF: accessor ${accIdx} missing`);
  const nc = _GLTF_NC[acc.type] || 1, ct = acc.componentType, cs = _GLTF_CS[ct];
  if(!cs) throw new Error(`glTF: unsupported componentType ${ct}`);
  const cnt = acc.count, n = cnt * nc;
  const out = float ? new Float32Array(n) : new Uint32Array(n);
  const norm = float && acc.normalized
    ? ({5120: v => Math.max(v/127, -1), 5121: v => v/255, 5122: v => Math.max(v/32767, -1), 5123: v => v/65535}[ct] || (v => v))
    : null;
  const readInto = (view, base, stride, count, dstIdx) => {
    const dv = new DataView(view.buf);
    const rd = {5120: o => dv.getInt8(o), 5121: o => dv.getUint8(o), 5122: o => dv.getInt16(o, true),
                5123: o => dv.getUint16(o, true), 5125: o => dv.getUint32(o, true), 5126: o => dv.getFloat32(o, true)}[ct];
    for(let i = 0; i < count; i++){
      const d = dstIdx ? dstIdx[i] : i;
      for(let c = 0; c < nc; c++){
        const v = rd(base + i*stride + c*cs);
        out[d*nc + c] = norm ? norm(v) : v;
      }
    }
  };
  if(acc.bufferView !== undefined){
    const view = _gltfView(gltf, bufs, acc.bufferView);
    const base = view.off + (acc.byteOffset || 0);
    const stride = view.stride || nc*cs;
    if(base + (cnt ? (cnt - 1)*stride + nc*cs : 0) > view.off + view.len) throw new Error(`glTF: accessor ${accIdx} exceeds its bufferView`);
    // Chemin rapide : flottants contigus, alignés
    if(ct === 5126 && float && stride === nc*4 && (base & 3) === 0) out.set(new Float32Array(view.buf, base, n));
    else readInto(view, base, stride, cnt, null);
  }
  if(acc.sparse && acc.sparse.count > 0){
    const sp = acc.sparse;
    const iv = _gltfView(gltf, bufs, sp.indices.bufferView);
    const vv = _gltfView(gltf, bufs, sp.values.bufferView);
    const icsz = _GLTF_CS[sp.indices.componentType];
    const idv = new DataView(iv.buf);
    const irdr = {5121: o => idv.getUint8(o), 5123: o => idv.getUint16(o, true), 5125: o => idv.getUint32(o, true)}[sp.indices.componentType];
    if(!irdr) throw new Error('glTF: invalid sparse index type');
    const ids = new Uint32Array(sp.count);
    for(let i = 0; i < sp.count; i++){
      const k = irdr(iv.off + (sp.indices.byteOffset || 0) + i*icsz);
      if(k >= cnt) throw new Error(`glTF: sparse index ${k} out of range in accessor ${accIdx}`);
      ids[i] = k;
    }
    readInto(vv, vv.off + (sp.values.byteOffset || 0), nc*cs, sp.count, ids);
  }
  return {arr: out, nc};
}

// Parse UNE primitive glTF standard (non-Draco) → THREE.BufferGeometry indexée,
// mode ramené à TRIANGLES. Points et lignes (modes 0-3) : null — NASSCAD
// n'importe que des surfaces ; ils étaient jusqu'ici lus comme des triangles
// (triangles fantômes, cf. MeshPrimitiveModes du jeu d'essai Khronos).
function _gltfTriangulate(idx, mode){
  if(mode === 4) return idx;
  const n = idx.length, out = [];
  if(mode === 5){        // TRIANGLE_STRIP : p_i = {v_i, v_{i+1+i%2}, v_{i+2-i%2}}
    for(let i = 0; i + 2 < n; i++){
      const a = idx[i], b = idx[i + 1 + (i & 1)], c = idx[i + 2 - (i & 1)];
      if(a !== b && b !== c && a !== c) out.push(a, b, c);
    }
  } else if(mode === 6){ // TRIANGLE_FAN : p_i = {v_{i+1}, v_{i+2}, v_0}
    for(let i = 0; i + 2 < n; i++) out.push(idx[i+1], idx[i+2], idx[0]);
  }
  return Uint32Array.from(out);
}
function _parseGLTFPrimitive(gltf, prim, bufs){
  if(!bufs) return null;
  const mode = prim.mode === undefined ? 4 : prim.mode;
  if(mode < 4) return null;
  if(!prim.attributes || prim.attributes.POSITION === undefined) return null;
  const geo = new THREE.BufferGeometry();
  const pos = _gltfAccessor(gltf, bufs, prim.attributes.POSITION, true);
  if(pos.nc !== 3) throw new Error('glTF: POSITION must be VEC3');
  geo.setAttribute('position', new THREE.BufferAttribute(pos.arr, 3));
  if(prim.attributes.NORMAL !== undefined){
    const nor = _gltfAccessor(gltf, bufs, prim.attributes.NORMAL, true);
    if(nor.nc === 3 && nor.arr.length === pos.arr.length) geo.setAttribute('normal', new THREE.BufferAttribute(nor.arr, 3));
  }
  if(prim.attributes.COLOR_0 !== undefined){
    const col = _gltfAccessor(gltf, bufs, prim.attributes.COLOR_0, true);
    if(col.arr.length / col.nc === pos.arr.length / 3) geo.userData.gltfColor0 = col;
  }
  const nV = pos.arr.length / 3;
  let idx;
  if(prim.indices !== undefined) idx = _gltfAccessor(gltf, bufs, prim.indices, false).arr;
  else { idx = new Uint32Array(nV); for(let i = 0; i < nV; i++) idx[i] = i; }
  idx = _gltfTriangulate(idx, mode);
  for(let i = 0; i < idx.length; i++) if(idx[i] >= nV) throw new Error('glTF: vertex index out of range');
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  return geo;
}

// Décode UNE primitive Draco-compressée → THREE.BufferGeometry — MÊME contrat
// de sortie que _parseGLTFPrimitive : le reste d'importGLB (transforms de
// hiérarchie, recentrage 2-passes, pivot de groupe) ne change pas d'une ligne,
// peu importe lequel des deux décodeurs a produit la géométrie.
async function _decodeDracoPrimitive(gltf, prim, bufs){
  const draco = await _getDraco();
  const ext = prim.extensions.KHR_draco_mesh_compression;
  const view = _gltfView(gltf, bufs, ext.bufferView);
  const compressedBytes = new Int8Array(view.buf, view.off, view.len);

  const decoder = new draco.Decoder();
  const decoderBuffer = new draco.DecoderBuffer();
  decoderBuffer.Init(compressedBytes, compressedBytes.length);

  try{
    const geometryType = decoder.GetEncodedGeometryType(decoderBuffer);
    if(geometryType !== draco.TRIANGULAR_MESH)
      throw new Error('Draco: non-triangular geometry not supported (point cloud?)');
    const dracoGeom = new draco.Mesh();
    const status = decoder.DecodeBufferToMesh(decoderBuffer, dracoGeom);
    if(!status.ok() || dracoGeom.ptr === 0)
      throw new Error('Draco decode failed: ' + status.error_msg());

    const geo = new THREE.BufferGeometry();
    const attrMap = { POSITION:['position',3], NORMAL:['normal',3] };
    for(const gltfName in ext.attributes){
      const map = attrMap[gltfName]; if(!map) continue;
      const [threeName, numComp] = map;
      const uniqueId = ext.attributes[gltfName];
      const attribute = decoder.GetAttributeByUniqueId(dracoGeom, uniqueId);
      const numPoints = dracoGeom.num_points();
      const numValues = numPoints * numComp;
      const byteLength = numValues * 4; // Float32
      const ptr = draco._malloc(byteLength);
      try{
        decoder.GetAttributeDataArrayForAllPoints(dracoGeom, attribute, draco.DT_FLOAT32, byteLength, ptr);
        const arr = new Float32Array(draco.HEAPF32.buffer, ptr, numValues).slice();
        geo.setAttribute(threeName, new THREE.BufferAttribute(arr, numComp));
      } finally { draco._free(ptr); }
    }
    const numFaces = dracoGeom.num_faces();
    const numIndices = numFaces * 3;
    const idxByteLength = numIndices * 4;
    const idxPtr = draco._malloc(idxByteLength);
    try{
      decoder.GetTrianglesUInt32Array(dracoGeom, idxByteLength, idxPtr);
      const idx = new Uint32Array(draco.HEAPF32.buffer, idxPtr, numIndices).slice();
      geo.setIndex(new THREE.BufferAttribute(idx, 1));
    } finally { draco._free(idxPtr); }

    draco.destroy(dracoGeom);
    return geo;
  } finally {
    draco.destroy(decoderBuffer);
    draco.destroy(decoder);
  }
}

// ── Import GLB / glTF 2.0 ───────────────────────────────────────────────────
// [AUDIT 17/09] Corrigé contre le corpus (191 GLB NASA + échantillons Khronos) :
//   · UNITÉS : glTF est en mètres → ×1000 vers les mm de NASSCAD (même règle
//     qu'OCCT/FreeCAD). Exceptions : les GLB écrits par NASSCAD avant ce
//     correctif, en mm (generator « NASSCAD », sans extras.lengthUnit), et
//     les modèles qui dépasseraient 200 m (cf. _GLTF_MAX_MM) ;
//   · COULEURS : baseColorFactor (linéaire → sRGB) repris — 169 des 191 GLB
//     NASA arrivaient en couleurs de palette ; COLOR_0 moyen à défaut ;
//   · un objet par NŒUD (et non plus par primitive), primitives fusionnées en
//     faces colorées ;
//   · nœuds MIROIRS (déterminant < 0, ex. Dawn, Robonaut 2) : triangles
//     retournés, sinon la pièce entrait retournée comme un gant ;
//   · seule la scène active est importée (les nœuds des autres scènes
//     l'étaient aussi, avec une matrice identité) ;
//   · modes de primitive : bandes et éventails triangulés, points et lignes
//     écartés (ils devenaient des triangles fantômes) ;
//   · extensionsRequired vérifié : EXT_meshopt_compression donnait des
//     coordonnées de 5·10³⁸ ou un « Offset is outside the bounds » — message
//     clair désormais. Les extensions de pur rendu (matériaux, textures,
//     lumières) sont ignorées sans risque pour la géométrie ;
//   · sans NORMAL, la spec impose des normales de FACE (lissage auparavant) ;
//   · .gltf JSON accepté (tampons embarqués en data: URI) ;
//   · version GLB contrôlée, chunks parcourus proprement.
const _GLTF_MAX_MM = 200000;   // 200 m : au-delà, la vue ne permet plus de travailler
function _gltfDataUri(uri){
  const m = /^data:[^;,]*(;base64)?,(.*)$/s.exec(uri);
  if(!m) return null;
  if(!m[1]) return new TextEncoder().encode(decodeURIComponent(m[2])).buffer;
  const bin = atob(m[2]);
  const u8 = new Uint8Array(bin.length);
  for(let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8.buffer;
}
async function importGLB(file, opts){
  const _noUndo = !!(opts && opts.noUndo);
  const _fmt = /\.gltf$/i.test(file.name) ? 'glTF' : 'GLB';
  showSpinner('Import ' + _fmt, file.name);
  try{
    const buf = await file.arrayBuffer();
    const dv = new DataView(buf);
    let gltf, binChunk = null;
    if(buf.byteLength >= 12 && dv.getUint32(0, true) === 0x46546C67){
      const ver = dv.getUint32(4, true);
      if(ver !== 2) throw new Error(`GLB version ${ver} is not supported (glTF 2.0 only)`);
      const total = Math.min(dv.getUint32(8, true), buf.byteLength);
      let p = 12;
      while(p + 8 <= total){
        const len = dv.getUint32(p, true), type = dv.getUint32(p + 4, true);
        if(p + 8 + len > total) throw new Error('truncated GLB chunk');
        if(type === 0x4E4F534A && !gltf) gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, p + 8, len)));
        else if(type === 0x004E4942 && !binChunk) binChunk = buf.slice(p + 8, p + 8 + len);
        p += 8 + len;          // chunkLength inclut déjà le bourrage (spec §4.4.3)
      }
      if(!gltf) throw new Error('GLB without JSON chunk');
    } else {
      const head = new TextDecoder().decode(new Uint8Array(buf, 0, Math.min(64, buf.byteLength))).trimStart();
      if(head[0] !== '{') throw new Error('not a glTF/GLB file (wrong magic)');
      gltf = JSON.parse(new TextDecoder().decode(buf));
    }
    if(!gltf.asset || String(gltf.asset.version || '').split('.')[0] !== '2')
      throw new Error(`glTF version ${gltf.asset && gltf.asset.version} is not supported (2.0 only)`);

    // Extensions exigées : refuser ce qu'on ne sait pas lire, dire lequel
    const SUPPORTED = new Set(['KHR_draco_mesh_compression', 'KHR_mesh_quantization']);
    const cosmetic = e => /^(KHR_materials_|KHR_texture_|EXT_texture_|KHR_lights_|KHR_xmp|EXT_lights_)/.test(e);
    const missing = (gltf.extensionsRequired || []).filter(e => !SUPPORTED.has(e) && !cosmetic(e));
    if(missing.includes('EXT_meshopt_compression'))
      throw new Error('this glTF is compressed with EXT_meshopt_compression, which NASSCAD cannot decode — re-export it without meshopt (e.g. gltfpack without -c, or Blender)');
    if(missing.length) throw new Error('required glTF extension(s) not supported: ' + missing.join(', '));

    // Tampons : BIN du GLB (buffers[0] sans uri), data: URI ; fichiers externes indisponibles
    // [14/11] .gltf à tampons EXTERNES (.bin à côté) : lus dans les fichiers
    // sélectionnés avec lui (opts.siblings, fourni par importMesh) — un
    // navigateur ne peut pas ouvrir de lui-même le voisin d'un fichier choisi.
    const _sib = (opts && opts.siblings) || null;
    const _sibOf = uri => {
      if(!_sib) return null;
      const nm = _ioDecURI(String(uri)).replace(/\\/g, '/').split('/').pop().toLowerCase();
      return _sib.get(nm) || null;
    };
    const bufs = [];
    for(let i = 0; i < (gltf.buffers || []).length; i++){
      const b = gltf.buffers[i];
      if(b.uri === undefined){ bufs.push((i === 0) ? binChunk : null); continue; }
      const d = _gltfDataUri(b.uri);
      if(d){ bufs.push(d); continue; }
      const sf = _sibOf(b.uri);
      if(!sf) throw new Error(`external buffer "${b.uri}" not found — select the .gltf together with its .bin file(s) in the Import dialog, or export the model as .glb (binary)`);
      bufs.push(await sf.arrayBuffer());
    }

    // Unités
    const gen = String((gltf.asset && gltf.asset.generator) || '');
    const legacyMM = /^NASSCAD\b/.test(gen) && !(gltf.asset.extras && gltf.asset.extras.lengthUnit);
    const UNIT = legacyMM ? 1 : 1000;

    // Couleurs des matériaux (sRGB 'rrggbb' ou null si texture seule / absente)
    const matHex = (gltf.materials || []).map(m => {
      const pbr = m.pbrMetallicRoughness || {};
      const sg = m.extensions && m.extensions.KHR_materials_pbrSpecularGlossiness;
      let f = pbr.baseColorFactor || (sg && sg.diffuseFactor);
      const tex = pbr.baseColorTexture || (sg && sg.diffuseTexture);
      if(!f && tex) return null;
      if(!f) f = [1, 1, 1, 1];
      return f.slice(0, 3).map(c => Math.round(_ioLin2Srgb(c) * 255).toString(16).padStart(2, '0')).join('');
    });

    // Hiérarchie de la SCÈNE ACTIVE (sans scène : tous les nœuds racines)
    const nodes = gltf.nodes || [];
    let roots;
    if(gltf.scenes && gltf.scenes.length){
      const si = gltf.scene !== undefined ? gltf.scene : 0;
      roots = (gltf.scenes[si] && gltf.scenes[si].nodes) || [];
    } else {
      const child = new Set(); nodes.forEach(n => (n.children || []).forEach(c => child.add(c)));
      roots = nodes.map((_, i) => i).filter(i => !child.has(i));
    }
    const localMatrixOf = node => {
      const m = new THREE.Matrix4();
      if(node.matrix){ m.fromArray(node.matrix); return m; }
      const t = node.translation ? new THREE.Vector3(...node.translation) : new THREE.Vector3();
      const r = node.rotation ? new THREE.Quaternion(...node.rotation) : new THREE.Quaternion();
      const s = node.scale ? new THREE.Vector3(...node.scale) : new THREE.Vector3(1, 1, 1);
      return m.compose(t, r, s);
    };
    const visits = [];            // [nodeIdx, world]
    const seen = new Set();
    const walk = (ni, parent) => {
      if(seen.has(ni) || !nodes[ni]) return;   // la spec interdit les cycles ; on s'en protège
      seen.add(ni);
      const w = parent.clone().multiply(localMatrixOf(nodes[ni]));
      visits.push([ni, w]);
      (nodes[ni].children || []).forEach(c => walk(c, w));
    };
    const top = new THREE.Matrix4().makeScale(UNIT, UNIT, UNIT);
    roots.forEach(r => walk(r, top));

    // Dispatch PAR PRIMITIVE : Draco si présent sur cette primitive, sinon lecteur direct
    const geos = [];
    let skippedPrims = 0, flipped = 0, nPrim = 0;
    for(const [ni, world] of visits){
      const node = nodes[ni];
      if(node.mesh === undefined || node.mesh === null) continue;
      const mesh = gltf.meshes && gltf.meshes[node.mesh];
      if(!mesh) continue;
      const mirror = world.determinant() < 0;
      const prims = [];
      for(const prim of (mesh.primitives || [])){
        nPrim++;
        if(nPrim % 64 === 0){ showSpinner('Import ' + _fmt, `${file.name} — ${nPrim} primitive(s)…`); await new Promise(r => setTimeout(r, 0)); }
        const isDraco = prim.extensions && prim.extensions.KHR_draco_mesh_compression;
        let geo = isDraco ? await _decodeDracoPrimitive(gltf, prim, bufs) : _parseGLTFPrimitive(gltf, prim, bufs);
        if(!geo){ skippedPrims++; continue; }
        const c0 = geo.userData.gltfColor0;      // lu avant toNonIndexed, qui ne copie pas userData
        delete geo.userData.gltfColor0;
        // Normales absentes : normales de FACE (spec §3.7.2.1)
        if(!geo.attributes.normal){
          const gi = geo.toNonIndexed(); geo.dispose(); geo = gi;
          geo.computeVertexNormals();
        }
        geo.applyMatrix4(world);
        if(mirror){ _ioFlipWinding(geo); flipped++; }
        // Couleur : matériau, sinon COLOR_0 moyen, sinon palette
        let hex = prim.material !== undefined ? matHex[prim.material] : null;
        if(c0 && (hex === null || hex === 'ffffff')){
          let r = 0, g = 0, b = 0; const n = c0.arr.length / c0.nc;
          for(let i = 0; i < n; i++){ r += c0.arr[i*c0.nc]; g += c0.arr[i*c0.nc+1]; b += c0.arr[i*c0.nc+2]; }
          if(n) hex = [r, g, b].map(v => Math.round(_ioLin2Srgb(v/n)*255).toString(16).padStart(2, '0')).join('');
        }
        prims.push({geo, hex});
      }
      if(!prims.length) continue;
      // [AUDIT 17/09] Un nœud glTF = UN objet (comme Blender : un objet, un
      // emplacement de matériau par primitive). Ses primitives sont fusionnées
      // et leurs matériaux deviennent des couleurs de faces — le modèle des
      // corps STEP multi-couleurs. Avant : un objet NASSCAD par primitive, et
      // un corps bicolore exporté en GLB revenait coupé en deux.
      const name = node.name || mesh.name || ('mesh_' + node.mesh);
      if(prims.length === 1){ geos.push({geo: prims[0].geo, hex: prims[0].hex, rgb: null, name}); continue; }
      let nv = 0, nt = 0;
      for(const pr of prims){ nv += pr.geo.attributes.position.count; nt += pr.geo.index ? pr.geo.index.count/3 : pr.geo.attributes.position.count/3; }
      const P = new Float32Array(nv*3), N = new Float32Array(nv*3), I = new Uint32Array(nt*3), C = new Int32Array(nt);
      let vo = 0, to = 0;
      for(const pr of prims){
        const g = pr.geo, cnt = g.attributes.position.count;
        P.set(g.attributes.position.array, 3*vo);
        if(g.attributes.normal) N.set(g.attributes.normal.array, 3*vo);
        const ix = g.index ? g.index.array : null, n = ix ? ix.length/3 : cnt/3;
        for(let k = 0; k < 3*n; k++) I[3*to + k] = (ix ? ix[k] : k) + vo;
        C.fill(pr.hex ? parseInt(pr.hex, 16) : -1, to, to + n);
        vo += cnt; to += n;
        g.dispose();
      }
      const mg = new THREE.BufferGeometry();
      mg.setAttribute('position', new THREE.BufferAttribute(P, 3));
      mg.setAttribute('normal', new THREE.BufferAttribute(N, 3));
      mg.setIndex(new THREE.BufferAttribute(I, 1));
      const p0 = prims.find(pr => pr.hex);
      geos.push({geo: mg, hex: null, rgb: C, name, prefer: p0 ? parseInt(p0.hex, 16) : undefined});
    }
    if(!geos.length) throw new Error(skippedPrims ? 'this file only contains points or lines — NASSCAD imports surfaces' : 'No geometry found');
    if(skippedPrims) nasLog('WARN', `Import ${_fmt}: ${skippedPrims} point/line primitive(s) skipped`);
    if(flipped) nasLog('DBG', `Import ${_fmt}: ${flipped} mirrored primitive(s), winding restored`);

    // Recentrage 2-passes (V4.5.6/7) — l'assemblage garde ses positions relatives.
    if(!_noUndo) undoPush('import GLB');
    let gMinX=Infinity,gMinY=Infinity,gMinZ=Infinity,gMaxX=-Infinity,gMaxY=-Infinity,gMaxZ=-Infinity;
    geos.forEach(({geo})=>{
      geo.computeBoundingBox();
      const bb=geo.boundingBox;
      gMinX=Math.min(gMinX,bb.min.x); gMinY=Math.min(gMinY,bb.min.y); gMinZ=Math.min(gMinZ,bb.min.z);
      gMaxX=Math.max(gMaxX,bb.max.x); gMaxY=Math.max(gMaxY,bb.max.y); gMaxZ=Math.max(gMaxZ,bb.max.z);
    });
    // Garde-fou d'échelle. La spec dit mètres, mais nombre d'exporteurs
    // l'ignorent : sur les 191 GLB NASA, 36 dépasseraient 200 m une fois
    // convertis (jusqu'à 11 km), hors de la plage navigable de la vue (dolly
    // 600 m, plan lointain 2 km). Au-delà de _GLTF_MAX_MM, on garde les unités
    // du fichier telles quelles (1 unité = 1 mm, l'ancien comportement), et on
    // le dit.
    let unitNote = UNIT === 1000 ? 'metres → mm' : 'legacy NASSCAD file in mm';
    const extent = Math.max(gMaxX-gMinX, gMaxY-gMinY, gMaxZ-gMinZ);
    if(UNIT === 1000 && extent > _GLTF_MAX_MM)nasLog('WARN','Large glTF model: metre units were preserved.');
    const keep=window.NasscadImportSettings?.preserveCoordinates!==false;
    const ox=keep?0:-(gMinX+gMaxX)/2, oy=keep?0:-gMinY, oz=keep?0:-(gMinZ+gMaxZ)/2;
    // Place libre AVANT d'ajouter nos objets (sinon ils se gênent eux-mêmes)
    const fp=keep?{x:0,z:0}:_findFreePos(null, Math.max(gMaxX-gMinX, gMaxZ-gMinZ)+2);
    const groupObjs = [];
    geos.forEach(({geo,name,hex,rgb,prefer})=>{
      geo.translate(ox,oy,oz);
      objCnt++;
      const fc = rgb ? _ioApplyFaceRGB(geo, rgb, name, 256, prefer) : {mats:null, hex:null};
      const col = fc.hex || (hex ? '#' + hex : COL[objCnt%COL.length]);
      const mat=fc.mats || new THREE.MeshPhongMaterial({color:col,shininess:8,specular:0x1a1a1a,side:THREE.DoubleSide});
      const mesh=new THREE.Mesh(geo,mat); mesh.castShadow=true; scene.add(mesh);
      mesh.position.set(fp.x, 0, fp.z);
      mesh.updateMatrixWorld(true);
      const oname=name.replace(/[\x00-\x1f]/g,'')+'_'+objCnt;
      const obj={id:objCnt,name:oname,type:'csg',mesh,color:col,isHole:false};
      objs.push(obj); groupObjs.push(obj);
    });
    selObjs=groupObjs.slice(-1);
    nasLog('OK',`Import ${_fmt}: ${groupObjs.length} part(s), assembly preserved, ${unitNote} (${file.name})`);
    updProps();updOList();updStats();hideSpinner();
  }catch(err){
    hideSpinner();
    nasLog('ERROR',`Import ${_fmt}: `+err.message);
    _nasAlert(`⚠ Import ${_fmt} failed:\n`+err.message);
  }
}

// ═══════════════════════════════ OBJ ════════════════════════════════════
// ── io-obj-export.js ──────────────────────────────────────────────────────
// ⚠ PARTICULARITÉ (héritée) : expOBJ() n'avait PAS de bannière ══ dans
// l'original — il suivait directement expSTLascii() sans séparation
// visuelle. Frontière conservée par fidélité, plus significative ici
// puisque tout est déjà regroupé dans ce même fichier.
async function expOBJ(list){
  let _fh=null;
  if(typeof showSaveFilePicker==='function' && !(window.electronAPI&&window.electronAPI.isElectron)){
    try{
      _fh=await showSaveFilePicker({suggestedName:_ioExportBaseName(list)+'.obj',types:[{description:'OBJ File',accept:{'model/obj':['.obj']}}]});
    }catch(e){
      if(e.name==='AbortError') return;
      nasLog('WARN','showSaveFilePicker: '+e.message+' — browser fallback');
    }
  }
  showSpinner('Export OBJ','Preparing…');
  // [AUDIT 17/09] Le corps tournait dans un callback rAF non attendu : une
  // exception y restait non rattrapée et le spinner restait affiché.
  await new Promise(r => requestAnimationFrame(r));
  try{
  // Same axis conversion as STL: Three.js Y-up → Z-up (Blender/Cura)
  const cv=(x,y,z)=>({x:x,y:-z,z:y});
  const faceNormal=(pa,pb,pc)=>{
    const ax=pb.x-pa.x,ay=pb.y-pa.y,az=pb.z-pa.z;
    const bx=pc.x-pa.x,by=pc.y-pa.y,bz=pc.z-pa.z;
    const nx=ay*bz-az*by,ny=az*bx-ax*bz,nz=ax*by-ay*bx;
    const l=Math.sqrt(nx*nx+ny*ny+nz*nz)||1;
    return {x:nx/l,y:ny/l,z:nz/l};
  };
  // [PERF V4.7.1] Arrays + join('') at the end instead of += (O(n) instead of O(n²)).
  const vLines=[],vnLines=[],fLines=[]; let vo=0,no=0; // vo=vertex offset, no=normal offset
  scene.updateMatrixWorld(true);
  const _src=_ioExportList(list);
  for(const so of _src){
    const g=_ioWeldExact(_ioBakeGeo(so));
    const p=g.attributes.position,ix=g.index;
    // [AUDIT 17/09] Couleur de l'objet en couleur de sommet (« v x y z r g b »,
    // extension de fait lue par MeshLab, Blender, PrusaSlicer, three.js,
    // trimesh ; ignorée sans dommage par les autres) — l'OBJ sortait gris.
    const hex=_ioObjColorHex(so);
    const rgb=' '+[0,2,4].map(o=>(parseInt(hex.substr(o,2),16)/255).toFixed(4)).join(' ');
    fLines.push('o '+_ioBodyName(so).replace(/[\r\n]+/g,' ')+'\n');
    for(let i=0;i<p.count;i++){
      const v=cv(p.getX(i),p.getY(i),p.getZ(i));
      vLines.push('v '+v.x.toFixed(6)+' '+v.y.toFixed(6)+' '+v.z.toFixed(6)+rgb+'\n');
    }
    // Faces + normals computed per triangle (1 normal per face)
    const triCount=ix ? ix.count/3 : p.count/3;
    for(let i=0;i<triCount;i++){
      const ai=ix?ix.getX(i*3):i*3, bi=ix?ix.getX(i*3+1):i*3+1, ci=ix?ix.getX(i*3+2):i*3+2;
      const pa=cv(p.getX(ai),p.getY(ai),p.getZ(ai));
      const pb=cv(p.getX(bi),p.getY(bi),p.getZ(bi));
      const pc=cv(p.getX(ci),p.getY(ci),p.getZ(ci));
      const n=faceNormal(pa,pb,pc);
      const ni=no+i+1;
      vnLines.push('vn '+n.x.toFixed(6)+' '+n.y.toFixed(6)+' '+n.z.toFixed(6)+'\n');
      const a=ai+1+vo,b=bi+1+vo,c=ci+1+vo;
      fLines.push('f '+a+'//'+ni+' '+b+'//'+ni+' '+c+'//'+ni+'\n');
    }
    vo+=p.count;
    no+=triCount;
    g.dispose();
  }
  const o='# NASSCAD V'+NASSCAD_VERSION+'\n# Units: millimetres. Axis: Z-up (compatible Cura/Blender/FreeCAD)\n# Vertex colours: v x y z r g b\n'
          +vLines.join('')+vnLines.join('')+fLines.join('');
  await _nasSaveWithHandle(_ioExportBaseName(list)+'.obj', new Blob([o],{type:'model/obj'}), 'model/obj', _fh);
  nasLog('OK',`Export OBJ — ${_src.length} object(s), ${no.toLocaleString('en-US')} triangles — ${(o.length/1024).toFixed(1)} KB`);
  }catch(err){
    nasLog('ERROR','Export OBJ: '+err.message);
    _nasAlert('⚠ Export OBJ failed:\n'+err.message);
  }finally{
    hideSpinner();
  }
}

// ── io-obj-import.js ──────────────────────────────────────────────────────
// Parser bas niveau (parseOBJ) — ne fait QUE parser (texte → THREE.BufferGeometry).
// L'insertion en scène est gérée par le dispatcher importMesh() resté dans le host.
// [AUDIT 17/09] Réécrit — défauts reproduits :
//   · index NÉGATIFS (relatifs, spec OBJ, fréquents chez les exporteurs en
//     flux) : NaN dans les positions → géométrie invisible ;
//   · continuation « \ » en fin de ligne : NaN ;
//   · index hors bornes : NaN et triangles fantômes → face écartée, signalée ;
//   · o / g : tout fusionnait en un seul corps. Les parties sont rendues dans
//     geo.userData.parts ([{name, start, count}] en triangles) — importMesh
//     en fait des objets distincts, assemblage conservé (comme three.js et
//     Blender) ;
//   · couleurs de sommet « v x y z r g b » : geo.userData.faceRGB ;
//   · fichier sans aucune face (points/lignes) : message explicite.
// Contrat inchangé : Promise<BufferGeometry> non indexée, repère du fichier.
async function parseOBJ(txt, opts){
  const onP = (opts && opts.onProgress) || null;
  let _lastY = performance.now();
  if(txt.indexOf('\\') >= 0) txt = txt.replace(/\\[ \t]*\r?\n/g, ' ');
  const lines = txt.split('\n');
  const V = [];
  let VC = null;                                // couleurs de sommet 0..1, -1 = absente
  let out = new Float32Array(1 << 18), no = 0;  // positions dépliées
  let fc = null;                                // couleur par triangle (0xRRGGBB | -1)
  const parts = [];
  let oName = '', gName = '', partStart = 0, bad = 0;
  const partName = () => oName && gName ? oName + '_' + gName : (oName || gName);
  let curName = '';
  const boundary = () => {
    const tri = no / 9;
    if(tri > partStart){ parts.push({name: curName, start: partStart, count: tri - partStart}); partStart = tri; }
    curName = partName();
  };
  const grow = add => {
    if(no + add <= out.length) return;
    let n = out.length * 2; while(n < no + add) n *= 2;
    const o2 = new Float32Array(n); o2.set(out.subarray(0, no)); out = o2;
    if(fc){ const f2 = new Int32Array(n / 9 | 0).fill(-1); f2.set(fc.subarray(0, Math.min(fc.length, f2.length))); fc = f2; }
  };
  const WS = /\s+/;
  const corner = [];
  for(let li = 0; li < lines.length; li++){
    let s = lines[li];
    let k0 = s.charCodeAt(0);
    if(k0 === 32 || k0 === 9){ s = s.trimStart(); k0 = s.charCodeAt(0); }
    const k1 = s.charCodeAt(1);
    const sep = k1 === 32 || k1 === 9;
    if(k0 === 118 && sep){                                   // v
      const t = s.trim().split(WS);
      V.push(+t[1], +t[2], +t[3]);
      if(t.length >= 7){
        if(!VC){ VC = []; for(let i = 0; i < V.length - 3; i++) VC.push(-1); }
        VC.push(+t[4], +t[5], +t[6]);
      } else if(VC) VC.push(-1, -1, -1);
    } else if(k0 === 102 && sep){                            // f
      const t = s.trim().split(WS);
      const nv = V.length / 3;
      corner.length = 0;
      let ok = true;
      for(let k = 1; k < t.length; k++){
        if(!t[k]) continue;
        let i = parseInt(t[k], 10);                          // "12/5/3" → 12
        i = i > 0 ? i - 1 : (i < 0 ? nv + i : -1);
        if(!(i >= 0 && i < nv) || !isFinite(V[3*i] + V[3*i+1] + V[3*i+2])){ ok = false; break; }
        corner.push(i);
      }
      if(!ok || corner.length < 3){ bad++; continue; }
      const nt = corner.length - 2;
      grow(nt * 9);
      let rgb = -1;
      if(VC){
        const c = corner[0];
        if(VC[3*c] >= 0){
          const u = x => Math.max(0, Math.min(255, Math.round(x * 255)));
          rgb = (u(VC[3*c]) << 16) | (u(VC[3*c+1]) << 8) | u(VC[3*c+2]);
          if(!fc) fc = new Int32Array(out.length / 9 | 0).fill(-1);
        }
      }
      const c0 = corner[0];
      for(let k = 1; k <= nt; k++){                          // éventail (comme three.js, trimesh)
        if(fc) fc[no / 9] = rgb;
        const c1 = corner[k], c2 = corner[k+1];
        out[no++] = V[3*c0]; out[no++] = V[3*c0+1]; out[no++] = V[3*c0+2];
        out[no++] = V[3*c1]; out[no++] = V[3*c1+1]; out[no++] = V[3*c1+2];
        out[no++] = V[3*c2]; out[no++] = V[3*c2+1]; out[no++] = V[3*c2+2];
      }
    } else if(k0 === 111 && (sep || s.length === 1)){        // o
      oName = s.slice(1).trim(); gName = ''; boundary();
    } else if(k0 === 103 && (sep || s.length === 1)){        // g
      gName = s.slice(1).trim(); boundary();
    }
    if((li & 0x3FFF)===0 && performance.now()-_lastY>40){ _lastY=performance.now(); if(onP)onP(0.9*li/lines.length); await _breathe(); }
  }
  const nTri = no / 9;
  if(nTri > partStart) parts.push({name: curName, start: partStart, count: nTri - partStart});
  if(!nTri) throw new Error(bad ? `no valid face in this OBJ (${bad} face(s) with invalid vertex indices)` : 'no faces in this OBJ (points or lines only?)');
  if(bad) nasLog('WARN', `Import OBJ: ${bad} face(s) with invalid vertex indices skipped`);
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(out.slice(0, no),3));
  if(parts.length > 1 && parts.length <= 1000) geo.userData.parts = parts;
  else if(parts.length > 1000) nasLog('WARN', `Import OBJ: ${parts.length} groups — kept as a single object`);
  if(fc) geo.userData.faceRGB = fc.slice(0, nTri);
  if(onP) onP(1);
  if(!(opts && opts.skipNormals)) geo.computeVertexNormals();
  return geo;
}

// ═══════════════════════════════ PLY ════════════════════════════════════
// ── io-ply-export.js ──────────────────────────────────────────────────────
// ── Export PLY (Stanford Polygon File Format) ───────────────────────────────
// Compatible MeshLab, CloudCompare, Blender, Open3D. Axe Z-up (cohérent avec
// STL/OBJ).
// [AUDIT 17/09] Binaire little-endian (format par défaut de MeshLab, Open3D,
// CloudCompare et Blender) au lieu de l'ASCII à 6 décimales : ≈ 4× plus
// léger, lu sans perte. Maillage indexé conservé quand il l'est (les sommets
// n'étaient jamais partagés), couleur de l'objet en couleur de sommet, et
// couleur par face (red/green/blue) dès qu'un corps multi-couleur est exporté.
async function expPLY(list){
  let _fh=null;
  if(typeof showSaveFilePicker==='function' && !(window.electronAPI&&window.electronAPI.isElectron)){
    try{
      _fh=await showSaveFilePicker({suggestedName:_ioExportBaseName(list)+'.ply',types:[{description:'PLY File',accept:{'application/octet-stream':['.ply']}}]});
    }catch(e){
      if(e.name==='AbortError') return;
      nasLog('WARN','showSaveFilePicker: '+e.message+' — browser fallback');
    }
  }
  showSpinner('Export PLY','Preparing…');
  await new Promise(r => requestAnimationFrame(r));
  try{
    scene.updateMatrixWorld(true);
    const items = [];
    let nV = 0, nF = 0, anyPal = false;
    for(const so of _ioExportList(list)){
      let g = _ioBakeGeo(so);
      const P = g.attributes.position, N = g.attributes.normal;
      if(!P || !P.count){ g.dispose(); continue; }
      if(!(g.index && N && N.count === P.count)){
        const gi = g.index ? g.toNonIndexed() : g;
        if(gi !== g) g.dispose();
        gi.computeVertexNormals();
        g = gi;
      }
      const hex = _ioObjColorHex(so), pal = _ioFacePalette(so);
      const vc = g.attributes.position.count, fcnt = g.index ? g.index.count/3 : vc/3;
      items.push({g, rgb: [0, 2, 4].map(o => parseInt(hex.substr(o, 2), 16)), pal, base: nV});
      if(pal) anyPal = true;
      nV += vc; nF += fcnt;
    }
    const hdr = `ply\nformat binary_little_endian 1.0\ncomment Generated by NASSCAD V${NASSCAD_VERSION}\ncomment Units: millimetres, Z-up\n`
      + `element vertex ${nV}\nproperty float x\nproperty float y\nproperty float z\nproperty float nx\nproperty float ny\nproperty float nz\n`
      + `property uchar red\nproperty uchar green\nproperty uchar blue\n`
      + `element face ${nF}\nproperty list uchar int vertex_indices\n`
      + (anyPal ? `property uchar red\nproperty uchar green\nproperty uchar blue\n` : '')
      + `end_header\n`;
    const VS = 27, FS = anyPal ? 16 : 13;
    const body = new ArrayBuffer(nV*VS + nF*FS);
    const dv = new DataView(body), u8 = new Uint8Array(body);
    let off = 0;
    for(const it of items){                      // sommets : (x, y, z) three → (x, -z, y)
      const p = it.g.attributes.position.array, n = it.g.attributes.normal.array;
      for(let i = 0; i < p.length; i += 3){
        dv.setFloat32(off, p[i], true); dv.setFloat32(off+4, -p[i+2], true); dv.setFloat32(off+8, p[i+1], true);
        dv.setFloat32(off+12, n[i], true); dv.setFloat32(off+16, -n[i+2], true); dv.setFloat32(off+20, n[i+1], true);
        u8[off+24] = it.rgb[0]; u8[off+25] = it.rgb[1]; u8[off+26] = it.rgb[2];
        off += VS;
      }
    }
    for(const it of items){                      // faces
      const g = it.g, ix = g.index ? g.index.array : null;
      const nt = ix ? ix.length/3 : g.attributes.position.count/3;
      const tm = it.pal ? _ioTriMaterial(g) : null;
      for(let t = 0; t < nt; t++){
        u8[off] = 3;
        dv.setInt32(off+1, it.base + (ix ? ix[3*t] : 3*t), true);
        dv.setInt32(off+5, it.base + (ix ? ix[3*t+1] : 3*t+1), true);
        dv.setInt32(off+9, it.base + (ix ? ix[3*t+2] : 3*t+2), true);
        if(anyPal){
          let c = it.rgb;
          if(tm && tm[t] >= 0 && it.pal[tm[t]]){ const h = it.pal[tm[t]]; c = [parseInt(h.substr(0,2),16), parseInt(h.substr(2,2),16), parseInt(h.substr(4,2),16)]; }
          u8[off+13] = c[0]; u8[off+14] = c[1]; u8[off+15] = c[2];
        }
        off += FS;
      }
      g.dispose();
    }
    const blob = new Blob([hdr, body], {type:'application/octet-stream'});
    await _nasSaveWithHandle(_ioExportBaseName(list)+'.ply', blob, 'application/octet-stream', _fh);
    nasLog('OK',`Export PLY — ${items.length} object(s) — ${nV.toLocaleString('en-US')} vertices, ${nF.toLocaleString('en-US')} faces — ${(blob.size/1024).toFixed(1)} KB`);
  }catch(err){
    nasLog('ERROR','Export PLY: '+err.message);
    _nasAlert('⚠ Export PLY failed:\n'+err.message);
  }finally{
    hideSpinner();
  }
}

// ── io-ply-import.js ──────────────────────────────────────────────────────
// ── Import PLY (Stanford Polygon File Format) ────────────────────────────────
// Supporte : ASCII · binary_little_endian · binary_big_endian
// Retourne une BufferGeometry Z-up (même convention que STL/OBJ — conversion appliquée par importMesh)
// [NEW V4.4.0] async coopératif — cf. commentaire au-dessus de parseSTL.
// [AUDIT 17/09] Réécrit sur le modèle générique de la spec (Paul Bourke) —
// tous ces cas donnaient une géométrie fausse SANS message :
//   · types nommés par taille (float32, int32, uint8… — Open3D, VTK, PCL) :
//     taille supposée 4 et lecture en float → tous les sommets à 0 ;
//   · compteur de liste autre que uchar, index autres que int (ushort, uint) ;
//   · propriétés de face après la liste (couleurs), éléments intercalés entre
//     vertex et face, ou placés avant vertex : désynchronisation du binaire ;
//   · en-tête > 8 Ko refusé ; les CR/LF consommés APRÈS end_header mangeaient
//     le premier octet binaire quand il valait 10 ou 13 ;
//   · nuage de points (aucune face) : triangles fantômes → message clair ;
//   · signes : uint lu en int, char en uchar, ushort en short.
// Ajouts : tristrips (-1 = redémarrage), couleurs de sommet ou de face
// (geo.userData.faceRGB). Sortie : géométrie INDEXÉE.
async function parsePLY(buf, opts){
  const onP = (opts && opts.onProgress) || null;
  let _lastY = performance.now();
  const u8 = new Uint8Array(buf);
  // ── En-tête
  const lim = Math.min(u8.length, 16 * 1048576);
  let hdrEnd = -1, head = '';
  for(let sz = 65536; ; sz *= 8){
    head = new TextDecoder('latin1').decode(u8.subarray(0, Math.min(sz, lim)));
    const m = /end_header[ \t]*\r?\n/.exec(head);
    if(m){ hdrEnd = m.index + m[0].length; break; }
    if(sz >= lim) break;
  }
  if(!/^ply[ \t]*\r?\n/.test(head)) throw new Error('not a PLY file (missing "ply" signature)');
  if(hdrEnd < 0) throw new Error('invalid PLY: no end_header');
  const TY = {char:['Int8',1], int8:['Int8',1], uchar:['Uint8',1], uint8:['Uint8',1],
              short:['Int16',2], int16:['Int16',2], ushort:['Uint16',2], uint16:['Uint16',2],
              int:['Int32',4], int32:['Int32',4], uint:['Uint32',4], uint32:['Uint32',4],
              float:['Float32',4], float32:['Float32',4], double:['Float64',8], float64:['Float64',8]};
  let fmt = null; const els = []; let cur = null;
  for(const raw of head.slice(0, hdrEnd).split(/\r?\n/)){
    const t = raw.trim().split(/\s+/);
    if(t[0] === 'format') fmt = t[1];
    else if(t[0] === 'element'){ cur = {name: t[1], count: parseInt(t[2], 10), props: []}; els.push(cur); }
    else if(t[0] === 'property' && cur){
      const p = t[1] === 'list' ? {list: true, ct: t[2], it: t[3], name: t[4]} : {list: false, type: t[1], name: t[2]};
      for(const k of p.list ? [p.ct, p.it] : [p.type]) if(!TY[k]) throw new Error(`PLY: unknown property type "${k}"`);
      cur.props.push(p);
    }
  }
  if(!['ascii', 'binary_little_endian', 'binary_big_endian'].includes(fmt)) throw new Error(`PLY: unsupported format "${fmt}"`);
  for(const e of els) if(!(e.count >= 0)) throw new Error(`PLY: invalid count for element "${e.name}"`);
  const vEl = els.find(e => e.name === 'vertex');
  if(!vEl) throw new Error('PLY without vertex element');
  const nV = vEl.count;
  const pIdx = n => vEl.props.findIndex(p => !p.list && p.name === n);
  const xi = pIdx('x'), yi = pIdx('y'), zi = pIdx('z');
  if(xi < 0 || yi < 0 || zi < 0) throw new Error('PLY: missing x/y/z');
  const colNames = [['red','green','blue'], ['r','g','b'], ['diffuse_red','diffuse_green','diffuse_blue']];
  const colIdx = props => { for(const c of colNames){ const k = c.map(n => props.findIndex(p => !p.list && p.name === n)); if(k.every(i => i >= 0)) return k; } return null; };
  const vci = colIdx(vEl.props);
  const fEl = els.find(e => e.name === 'face'), sEl = els.find(e => e.name === 'tristrips');
  const nF = (fEl ? fEl.count : 0) + (sEl ? sEl.count : 0);
  if(!nF) throw new Error('PLY point cloud (no faces): NASSCAD imports surfaces only — mesh it first (e.g. surface reconstruction in MeshLab or CloudCompare)');

  const pos = new Float32Array(nV * 3);
  const vrgb = vci ? new Int32Array(nV) : null;
  let tri = new Uint32Array(Math.max(16, nF * 3)), nt = 0;
  let frgb = null, badF = 0;
  const pushTri = (a, b, c, col) => {
    if(nt * 3 + 3 > tri.length){ const t2 = new Uint32Array(tri.length * 2); t2.set(tri); tri = t2; if(frgb){ const f2 = new Int32Array(tri.length / 3 | 0).fill(-1); f2.set(frgb); frgb = f2; } }
    if(col >= 0 && !frgb) frgb = new Int32Array(tri.length / 3 | 0).fill(-1);
    if(frgb) frgb[nt] = col;
    tri[3*nt] = a; tri[3*nt+1] = b; tri[3*nt+2] = c; nt++;
  };
  const toByte = (v, type) => /float|double/.test(type) ? Math.max(0, Math.min(255, Math.round(v * 255))) : Math.max(0, Math.min(255, v));
  const listName = e => e.props.findIndex(p => p.list && (p.name === 'vertex_indices' || p.name === 'vertex_index'));
  // Traitement d'un élément lu : vals = valeurs scalaires/listes dans l'ordre des props
  const onFace = (e, vals) => {
    const L = vals[e._li];
    if(!L || (e.name === 'face' && L.length < 3)){ badF++; return; }
    let col = -1;
    if(e._ci) col = (toByte(vals[e._ci[0]], e.props[e._ci[0]].type) << 16) | (toByte(vals[e._ci[1]], e.props[e._ci[1]].type) << 8) | toByte(vals[e._ci[2]], e.props[e._ci[2]].type);
    for(const i of L) if(!(i >= 0 && i < nV) && !(e.name === 'tristrips' && i === -1)){ badF++; return; }
    const cv = i => col >= 0 ? col : (vrgb ? vrgb[i] : -1);
    if(e.name === 'face'){
      for(let k = 1; k + 1 < L.length; k++) pushTri(L[0], L[k], L[k+1], cv(L[0]));
    } else {                                     // tristrips, -1 = redémarrage
      let s = 0;
      for(let k = 0; k <= L.length; k++){
        if(k === L.length || L[k] < 0){
          for(let j = s; j + 2 < k; j++){
            const a = L[j], b = (j - s) & 1 ? L[j+2] : L[j+1], c = (j - s) & 1 ? L[j+1] : L[j+2];
            if(a !== b && b !== c && a !== c) pushTri(a, b, c, cv(a));
          }
          s = k + 1;
        }
      }
    }
  };
  for(const e of [fEl, sEl]) if(e){ e._li = listName(e); if(e._li < 0) throw new Error(`PLY: element "${e.name}" has no vertex_indices list`); e._ci = colIdx(e.props); }

  const tick = async (done, total, base, span) => {
    if(performance.now() - _lastY > 40){ _lastY = performance.now(); if(onP) onP(base + span * done / total); await _breathe(); }
  };
  let elBase = 0;
  const elSpan = e => (e.count || 0) / (els.reduce((s, x) => s + (x.count || 0), 0) || 1);

  if(fmt === 'ascii'){
    const lines = new TextDecoder('latin1').decode(u8.subarray(hdrEnd)).split(/\r?\n/);
    let li = 0;
    const nextTokens = () => {
      while(li < lines.length){ const s = lines[li++].trim(); if(s) return s.split(/\s+/); }
      throw new Error('truncated PLY (ASCII body shorter than announced)');
    };
    for(const e of els){
      const span = elSpan(e);
      for(let i = 0; i < e.count; i++){
        const t = nextTokens();
        if(e === vEl){
          pos[3*i] = +t[xi]; pos[3*i+1] = +t[yi]; pos[3*i+2] = +t[zi];
          if(vrgb) vrgb[i] = (toByte(+t[vci[0]], vEl.props[vci[0]].type) << 16) | (toByte(+t[vci[1]], vEl.props[vci[1]].type) << 8) | toByte(+t[vci[2]], vEl.props[vci[2]].type);
        } else if(e === fEl || e === sEl){
          const vals = []; let k = 0;
          for(const p of e.props){
            if(p.list){ const n = +t[k++]; vals.push(t.slice(k, k + n).map(Number)); k += n; }
            else vals.push(+t[k++]);
          }
          onFace(e, vals);
        }
        if((i & 0x3FFF) === 0) await tick(i, e.count, elBase, span);
      }
      elBase += span;
    }
  } else {
    const le = fmt === 'binary_little_endian';
    const dv = new DataView(buf);
    const rd = t => { const f = 'get' + TY[t][0]; return o => dv[f](o, le); };
    let off = hdrEnd;
    for(const e of els){
      const span = elSpan(e);
      const fixed = e.props.every(p => !p.list);
      if(fixed){
        const offs = []; let stride = 0;
        for(const p of e.props){ offs.push(stride); stride += TY[p.type][1]; }
        if(off + stride * e.count > buf.byteLength) throw new Error(`truncated PLY (element "${e.name}")`);
        if(e === vEl){
          const rx = rd(e.props[xi].type), ry = rd(e.props[yi].type), rz = rd(e.props[zi].type);
          const rc = vci ? vci.map(k => rd(e.props[k].type)) : null;
          for(let i = 0; i < e.count; i++){
            const b = off + i * stride;
            pos[3*i] = rx(b + offs[xi]); pos[3*i+1] = ry(b + offs[yi]); pos[3*i+2] = rz(b + offs[zi]);
            if(rc) vrgb[i] = (toByte(rc[0](b + offs[vci[0]]), e.props[vci[0]].type) << 16) | (toByte(rc[1](b + offs[vci[1]]), e.props[vci[1]].type) << 8) | toByte(rc[2](b + offs[vci[2]]), e.props[vci[2]].type);
            if((i & 0xFFFF) === 0) await tick(i, e.count, elBase, span);
          }
        } else if(e === fEl || e === sEl){
          throw new Error(`PLY: element "${e.name}" has no list property`);
        }
        off += stride * e.count;            // éléments inconnus : sautés en bloc
      } else {
        const R = e.props.map(p => p.list ? {c: rd(p.ct), cs: TY[p.ct][1], v: rd(p.it), vs: TY[p.it][1]} : {v: rd(p.type), vs: TY[p.type][1]});
        const use = e === fEl || e === sEl || e === vEl;
        // Chemin rapide : face = la liste d'abord, puis d'éventuels scalaires de
        // taille fixe (couleurs, attribut « stl » de trimesh…) — 99 % des fichiers.
        if(e === fEl && e._li === 0 && e.props.slice(1).every(p => !p.list)){
          const r = R[0];
          let tail = 0; const toff = [0];
          for(let k = 1; k < R.length; k++){ toff[k] = tail; tail += R[k].vs; }
          const ci = e._ci;
          const L = [];
          for(let i = 0; i < e.count; i++){
            if(off + r.cs > buf.byteLength) throw new Error('truncated PLY (element "face")');
            const n = r.c(off); off += r.cs;
            if(!(n >= 0) || off + n * r.vs + tail > buf.byteLength) throw new Error('corrupt PLY list in element "face"');
            const t0 = off + n * r.vs;
            if(n === 3 && !ci){
              const a = r.v(off), b = r.v(off + r.vs), c = r.v(off + 2*r.vs);
              if(a >= 0 && a < nV && b >= 0 && b < nV && c >= 0 && c < nV) pushTri(a, b, c, vrgb ? vrgb[a] : -1);
              else badF++;
            } else {
              L.length = n;
              for(let j = 0; j < n; j++) L[j] = r.v(off + j * r.vs);
              const vals = [L];
              for(let k = 1; k < R.length; k++) vals.push(ci && ci.includes(k) ? R[k].v(t0 + toff[k]) : 0);
              onFace(e, vals);
            }
            off = t0 + tail;
            if((i & 0x3FFF) === 0) await tick(i, e.count, elBase, span);
          }
          elBase += span;
          continue;
        }
        for(let i = 0; i < e.count; i++){
          const vals = use ? [] : null;
          for(let k = 0; k < R.length; k++){
            const r = R[k];
            if(off >= buf.byteLength) throw new Error(`truncated PLY (element "${e.name}")`);
            if(e.props[k].list){
              const n = r.c(off); off += r.cs;
              if(!(n >= 0) || off + n * r.vs > buf.byteLength) throw new Error(`corrupt PLY list in element "${e.name}"`);
              if(use){ const L = new Array(n); for(let j = 0; j < n; j++) L[j] = r.v(off + j * r.vs); vals.push(L); }
              off += n * r.vs;
            } else {
              if(use) vals.push(r.v(off));
              off += r.vs;
            }
          }
          if(e === vEl){
            pos[3*i] = vals[xi]; pos[3*i+1] = vals[yi]; pos[3*i+2] = vals[zi];
            if(vrgb) vrgb[i] = (toByte(vals[vci[0]], e.props[vci[0]].type) << 16) | (toByte(vals[vci[1]], e.props[vci[1]].type) << 8) | toByte(vals[vci[2]], e.props[vci[2]].type);
          } else if(use) onFace(e, vals);
          if((i & 0x3FFF) === 0) await tick(i, e.count, elBase, span);
        }
      }
      elBase += span;
    }
  }
  if(badF) nasLog('WARN', `Import PLY: ${badF} face(s) with invalid vertex indices skipped`);
  if(!nt) throw new Error('PLY without valid faces');
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(tri.slice(0, 3*nt), 1));
  if(frgb) geo.userData.faceRGB = frgb.slice(0, nt);
  if(onP) onP(1);
  if(!(opts && opts.skipNormals)) geo.computeVertexNormals();
  return geo;
}

// ═══════════════════════════════ STL ════════════════════════════════════
// ── io-stl-export.js ──────────────────────────────────────────────────────
// ── Export STL binaire — 4-5× plus compact que l'ASCII, natif pour les slicers
// Structure : 80B header · 4B uint32 triCount · N×50B (12B normal + 3×12B verts + 2B attr)
async function expSTL(list){
  const t0=performance.now();
  let _fh=null;
  if(typeof showSaveFilePicker==='function' && !(window.electronAPI&&window.electronAPI.isElectron)){
    try{
      _fh=await showSaveFilePicker({suggestedName:_ioExportBaseName(list)+'.stl',types:[{description:'STL File (Binary)',accept:{'model/stl':['.stl']}}]});
    }catch(e){
      if(e.name==='AbortError') return;
      nasLog('WARN','showSaveFilePicker: '+e.message+' — browser fallback');
    }
  }
  showSpinner('Export STL','Preparing…');
  // [02/09] rAF en await — voir exp3MF, même raison.
  await new Promise(_r => requestAnimationFrame(_r));
  try{
  const cv=(x,y,z)=>({x,y:-z,z:y}); // Three Y-up → Z-up
  scene.updateMatrixWorld(true);
  // Passe 1 : construire + transformer toutes les géos HD
  const _src=_ioExportList(list);
  const geos=_src.map(so=>_ioBakeGeo(so));

  // [02/09] Étanchéité — cf. _watertightGate.
  {
    const _wt = geos.map((g,i) => ({geo: g, name: (_src[i] && _src[i].name) || ('body '+(i+1))}));
    await _watertightGate(_wt, 'Export STL');
    for(let i=0;i<geos.length;i++) geos[i] = _wt[i].geo;   // la réparation rend une NOUVELLE géo
    showSpinner('Export STL','Writing…');
  }

  // triCount compté APRÈS la passe : souder et réparer change le maillage, et
  // un buffer STL dimensionné sur l'ancien compte serait tronqué ou trop grand.
  let triCount=0;
  for(const g of geos){ const ix=g.index; triCount += ix ? ix.count/3 : g.attributes.position.count/3; }

  // Allocation du buffer binaire
  const buf=new ArrayBuffer(80+4+triCount*50);
  const dv=new DataView(buf);
  new Uint8Array(buf).set(new TextEncoder().encode('NASSCAD V'+NASSCAD_VERSION+' Binary STL'),0);
  dv.setUint32(80,triCount,true);
  let off=84;
  const wf=v=>{dv.setFloat32(off,v,true);off+=4;};
  const wv=v=>{wf(v.x);wf(v.y);wf(v.z);};
  // Passe 2 : écrire les triangles
  geos.forEach(g=>{
    const pos=g.attributes.position,ix=g.index;
    const nTri=ix?ix.count/3:pos.count/3;
    for(let i=0;i<nTri;i++){
      const ai=ix?ix.getX(i*3):i*3, bi=ix?ix.getX(i*3+1):i*3+1, ci=ix?ix.getX(i*3+2):i*3+2;
      const va=cv(pos.getX(ai),pos.getY(ai),pos.getZ(ai));
      const vb=cv(pos.getX(bi),pos.getY(bi),pos.getZ(bi));
      const vc=cv(pos.getX(ci),pos.getY(ci),pos.getZ(ci));
      const ex=vb.x-va.x,ey=vb.y-va.y,ez=vb.z-va.z;
      const fx=vc.x-va.x,fy=vc.y-va.y,fz=vc.z-va.z;
      const nx=ey*fz-ez*fy,ny=ez*fx-ex*fz,nz=ex*fy-ey*fx;
      const nl=Math.sqrt(nx*nx+ny*ny+nz*nz)||1;
      wf(nx/nl);wf(ny/nl);wf(nz/nl); // normale
      wv(va);wv(vb);wv(vc);           // 3 sommets
      dv.setUint16(off,0,true);off+=2; // attr
    }
    g.dispose();
  });
  nasLog('OK',`Binary STL export — ${triCount} triangles — ${(buf.byteLength/1024).toFixed(0)} KB — ${Math.round(performance.now()-t0)}ms`);
  await _nasSaveWithHandle(_ioExportBaseName(list)+'.stl',new Blob([buf],{type:'model/stl'}),'model/stl', _fh);
  }catch(err){
    nasLog('ERROR','Export STL: '+err.message);
    _nasAlert('⚠ Export STL failed:\n'+err.message);
  }finally{
    hideSpinner();
  }
}

// ── Export STL ASCII — format texte, compatible outils legacy
// [AUDIT 17/09] Même contrôle d'étanchéité que le binaire (le format ne change
// rien à l'impression), rAF attendu + try/finally, et plus de `s +=` sur une
// chaîne de plusieurs centaines de Mo (O(n²)) : tableau + join.
async function expSTLascii(list){
  let _fh=null;
  if(typeof showSaveFilePicker==='function' && !(window.electronAPI&&window.electronAPI.isElectron)){
    try{
      _fh=await showSaveFilePicker({suggestedName:_ioExportBaseName(list)+'-ascii.stl',types:[{description:'STL File (ASCII)',accept:{'model/stl':['.stl']}}]});
    }catch(e){
      if(e.name==='AbortError') return;
      nasLog('WARN','showSaveFilePicker: '+e.message+' — browser fallback');
    }
  }
  showSpinner('Export STL (ASCII)','Preparing…');
  await new Promise(_r => requestAnimationFrame(_r));
  try{
  const cv=(x,y,z)=>({x:x,y:-z,z:y});
  const faceNormal=(pa,pb,pc)=>{const ax=pb.x-pa.x,ay=pb.y-pa.y,az=pb.z-pa.z,bx=pc.x-pa.x,by=pc.y-pa.y,bz=pc.z-pa.z;const nx=ay*bz-az*by,ny=az*bx-ax*bz,nz=ax*by-ay*bx;const l=Math.sqrt(nx*nx+ny*ny+nz*nz)||1;return (nx/l).toFixed(6)+' '+(ny/l).toFixed(6)+' '+(nz/l).toFixed(6);};
  scene.updateMatrixWorld(true);
  const _src=_ioExportList(list);
  const geos=_src.map(so=>_ioBakeGeo(so));
  {
    const _wt = geos.map((g,i) => ({geo: g, name: (_src[i] && _src[i].name) || ('body '+(i+1))}));
    await _watertightGate(_wt, 'Export STL (ASCII)');
    for(let i=0;i<geos.length;i++) geos[i] = _wt[i].geo;
    showSpinner('Export STL (ASCII)','Writing…');
  }
  // [19/11] Un « solid <nom> » par corps (lu en autant d'objets par l'import,
  // cf. parseSTL) au lieu d'un seul bloc qui fusionnait tout au retour.
  const L=[];
  let nT=0;
  for(let gi=0;gi<geos.length;gi++){
    const g=geos[gi];
    const sname=(_ioBodyName(_src[gi]).replace(/[\x00-\x1f]+/g,' ').trim()||('body_'+(gi+1)));
    L.push('solid '+sname+'\n');
    const p=g.attributes.position,ix=g.index;
    const vt=i=>{const v=cv(p.getX(i),p.getY(i),p.getZ(i));return'  vertex '+v.x.toFixed(6)+' '+v.y.toFixed(6)+' '+v.z.toFixed(6)+'\n';};
    const n=ix?ix.count/3:p.count/3;
    for(let t=0;t<n;t++){
      const a=ix?ix.getX(3*t):3*t, b=ix?ix.getX(3*t+1):3*t+1, c=ix?ix.getX(3*t+2):3*t+2;
      const pa=cv(p.getX(a),p.getY(a),p.getZ(a)),pb=cv(p.getX(b),p.getY(b),p.getZ(b)),pc=cv(p.getX(c),p.getY(c),p.getZ(c));
      L.push('facet normal '+faceNormal(pa,pb,pc)+'\n outer loop\n'+vt(a)+vt(b)+vt(c)+' endloop\nendfacet\n');
    }
    nT+=n;
    g.dispose();
    L.push('endsolid '+sname+'\n');
  }
  if(!L.length) L.push('solid empty\nendsolid empty\n');
  const blob=new Blob(L,{type:'model/stl'});
  await _nasSaveWithHandle(_ioExportBaseName(list)+'-ascii.stl',blob,'model/stl', _fh);
  nasLog('OK',`ASCII STL export — ${nT} triangles — ${(blob.size/1024).toFixed(0)} KB`);
  }catch(err){
    nasLog('ERROR','Export STL (ASCII): '+err.message);
    _nasAlert('⚠ Export STL (ASCII) failed:\n'+err.message);
  }finally{
    hideSpinner();
  }
}

// ── io-stl-import.js ──────────────────────────────────────────────────────
// Parser bas niveau (parseSTL) — binaire OU ASCII, auto-détecté.
// [NEW V4.4.0] Parsers coopératifs — parseSTL/parseOBJ/parsePLY sont async et
// rendent la main au navigateur (~toutes les 40ms de travail) au lieu de dérouler des
// millions d'itérations d'un seul tenant sur le main thread. Cause racine du symptôme
// constaté sur le David de Michel-Ange : spinner peint mais figé à 00:00 + bannière
// Firefox "cette page ralentit" — le setInterval du chrono, les events, tout était
// affamé pendant le parsing. Le masque binaire (i & 0x3FFF) évite d'appeler
// performance.now() à chaque itération (l'appel lui-même coûterait cher ×2M).
// opts.onProgress(0..1) : branché par importMesh sur la barre RÉELLE du spinner
// (triCount connu d'avance en STL binaire → vrai %, pas un scanner indéterminé).
// opts.skipNormals : importMesh applique une conversion d'axes juste après le parsing,
// qui invalide les normales — les calculer ici PUIS les recalculer après conversion
// était un double O(n) pur gâchis.
// NB NassScript : ces trois fonctions retournent désormais une Promise (await requis).
// [AUDIT 17/09] Détection et lecture revues :
//   · binaire reconnu seulement à la taille EXACTE : un binaire suivi de
//     quelques octets de bourrage (exporteurs réels) partait en ASCII → « Empty
//     geometry ». Règle de three.js/admesh : taille exacte, OU pas de texte STL
//     après la 1re ligne ; les octets en trop sont tolérés et signalés, un
//     binaire TRONQUÉ est refusé avec un message clair ;
//   · fichier de moins de 84 octets : RangeError « Offset is outside the bounds
//     of the DataView » → message explicite ;
//   · ASCII : mots-clés insensibles à la casse, 'nan'/'inf' écartés par
//     triangle (plus de décalage des triplets), boucles à plus de 3 sommets
//     triangulées en éventail ;
//   · plusieurs « solid » dans un ASCII → geo.userData.parts (un objet par
//     solide, comme les parties OBJ) ;
//   · couleurs VisCAM/SolidView/Materialise : « COLOR=r g b a » dans l'en-tête
//     binaire (couleur de l'objet) et 15 bits par facette (bit 15 à 0 = couleur
//     propre, convention Materialise suivie par three.js) → userData.
function _stlLooksAscii(u8){
  let i = 0;
  while(i < u8.length && i < 256 && (u8[i] === 32 || u8[i] === 9 || u8[i] === 10 || u8[i] === 13)) i++;
  const w = String.fromCharCode(...u8.subarray(i, i + 5)).toLowerCase();
  if(w !== 'solid') return false;
  // Au-delà de la 1re ligne, un ASCII contient « facet » ou « endsolid » ; un
  // binaire dont l'en-tête commence par « solid » n'y a que des flottants.
  let nl = i; const lim = Math.min(u8.length, i + 1024);
  while(nl < lim && u8[nl] !== 10) nl++;
  if(nl >= u8.length) return true;                     // une seule ligne : « solid x » vide
  const rest = new TextDecoder('latin1').decode(u8.subarray(nl + 1, Math.min(u8.length, nl + 1 + 512))).trimStart().toLowerCase();
  return rest.startsWith('facet') || rest.startsWith('endsolid') || rest.length === 0;
}
async function parseSTL(buf, opts){
  const onP = (opts && opts.onProgress) || null;
  let _lastY = performance.now();
  const geo=new THREE.BufferGeometry();
  const u8 = new Uint8Array(buf), n = u8.length;
  const dv=new DataView(buf);
  let binary = false, triCount = 0;
  if(n >= 84){
    triCount = dv.getUint32(80, true);
    const expect = 84 + triCount*50;
    if(expect === n) binary = true;
    else if(!_stlLooksAscii(u8)){
      if(expect > n) throw new Error(`truncated binary STL: header announces ${triCount.toLocaleString('en-US')} triangles (${expect.toLocaleString('en-US')} bytes), file has ${n.toLocaleString('en-US')} bytes`);
      binary = true;
      nasLog('WARN', `STL: ${n - expect} byte(s) after the last triangle — ignored`);
    }
  } else if(!_stlLooksAscii(u8)){
    throw new Error(n ? `not an STL file (${n} bytes, no "solid" header)` : 'empty file (0 bytes)');
  }
  if(binary){
    if(!triCount) throw new Error('binary STL with 0 triangles');
    // Couleur d'objet VisCAM/SolidView : "COLOR=" + R G B A dans l'en-tête
    let hdrRGB = -1;
    for(let i = 0; i + 10 <= 80; i++){
      if(u8[i] === 67 && u8[i+1] === 79 && u8[i+2] === 76 && u8[i+3] === 79 && u8[i+4] === 82 && u8[i+5] === 61){
        hdrRGB = (u8[i+6] << 16) | (u8[i+7] << 8) | u8[i+8]; break;
      }
    }
    const verts=new Float32Array(triCount*9);let vi=0;
    let fc = null;
    for(let i=0;i<triCount;i++){
      const base=84+i*50+12;
      for(let v=0;v<3;v++){verts[vi++]=dv.getFloat32(base+v*12,true);verts[vi++]=dv.getFloat32(base+v*12+4,true);verts[vi++]=dv.getFloat32(base+v*12+8,true);}
      if(hdrRGB >= 0){
        const a = dv.getUint16(base + 36, true);
        if((a & 0x8000) === 0){
          if(!fc) fc = new Int32Array(triCount).fill(-1);
          const k = x => Math.round((x & 31) * 255 / 31);
          fc[i] = (k(a) << 16) | (k(a >> 5) << 8) | k(a >> 10);
        }
      }
      if((i & 0x3FFF)===0 && performance.now()-_lastY>40){ _lastY=performance.now(); if(onP)onP(i/triCount); await _breathe(); }
    }
    geo.setAttribute('position',new THREE.Float32BufferAttribute(verts,3));
    if(hdrRGB >= 0) geo.userData.color = '#' + hdrRGB.toString(16).padStart(6, '0');
    if(fc) geo.userData.faceRGB = fc;
  } else {
    const txt=new TextDecoder().decode(buf);
    const verts=[];
    const parts=[];
    const loop=[]; let bad=0, curName='', partStart=0, nsolid=0;
    const re=/\b(endloop|solid|vertex)\b[ \t]*([^\r\n]*)/gi;
    let m, cnt=0;
    while((m=re.exec(txt))!==null){
      const kw=m[1].toLowerCase();
      if(kw==='vertex'){
        const t=m[2].trim().split(/\s+/);
        loop.push(+t[0], +t[1], +t[2]);
      } else if(kw==='endloop'){
        const k=loop.length/3;
        let ok = k >= 3;
        for(let j=0;j<loop.length && ok;j++) if(!isFinite(loop[j])) ok=false;
        if(ok){
          for(let j=1;j+1<k;j++) verts.push(loop[0],loop[1],loop[2], loop[3*j],loop[3*j+1],loop[3*j+2], loop[3*j+3],loop[3*j+4],loop[3*j+5]);
        } else bad++;
        loop.length=0;
      } else {                                   // solid <nom>
        const tri=verts.length/9;
        if(nsolid++ && tri>partStart){ parts.push({name:curName, start:partStart, count:tri-partStart}); partStart=tri; }
        curName=m[2].trim();
      }
      // Progression ASCII : position du curseur regex dans le texte (lastIndex/length)
      if(((++cnt) & 0xFFF)===0 && performance.now()-_lastY>40){ _lastY=performance.now(); if(onP)onP(re.lastIndex/txt.length); await _breathe(); }
    }
    const nTri=verts.length/9;
    if(nTri>partStart) parts.push({name:curName, start:partStart, count:nTri-partStart});
    if(bad) nasLog('WARN', `STL: ${bad} facet(s) with invalid coordinates skipped`);
    if(!nTri) throw new Error('no triangle in this STL file');
    geo.setAttribute('position',new THREE.Float32BufferAttribute(verts,3));
    if(parts.length > 1 && parts.length <= 1000) geo.userData.parts = parts;
  }
  if(!(opts && opts.skipNormals)) geo.computeVertexNormals();
  return geo;
}

// ═════════════════════════════════════════════════════════════════════════
// [14/11] FORMATS AJOUTÉS — AMF (import + export) · FBX (import)
// (glTF texte : voir expGLB/importGLB plus haut ; IGES : importIGES, step-import.js)
//
// Contrat de dépendances : identique à celui de l'en-tête du fichier, sans
// ajout — scene, objs, selObjs, objCnt, COL, THREE, nasLog, showSpinner,
// hideSpinner, _nasAlert, undoPush, updProps, updOList, updStats, _findFreePos,
// _csgLog, computeCenterOfGravity, _breathe, _nasSaveWithHandle, NASSCAD_VERSION
// et les helpers partagés du haut de ce fichier (_ioBakeGeo, _ioApplyFaceRGB,
// _ioZipIndex, _ioZipWrite, _watertightGate…).
// ═════════════════════════════════════════════════════════════════════════

// ── Mise en scène commune (AMF, FBX) ────────────────────────────────────────
// bodies : [{geo, rgb, hex, name, prefer}] — géométries en mm, Y-up, repère du
// fichier. Même règle que l'import 3MF/GLB : l'ensemble est posé comme un
// assemblage (positions relatives conservées), pivot de chaque corps à son
// centre de gravité. rgb : Int32Array par triangle (0xRRGGBB ou -1) ou null ;
// hex : 'rrggbb' du corps quand il n'a qu'une couleur.
function _ioStageBodies(bodies, noUndo){
  if(!noUndo) undoPush('import');
  let gMin = [Infinity, Infinity, Infinity], gMax = [-Infinity, -Infinity, -Infinity];
  for(const b of bodies){
    b.geo.computeBoundingBox();
    const bb = b.geo.boundingBox;
    gMin = [Math.min(gMin[0], bb.min.x), Math.min(gMin[1], bb.min.y), Math.min(gMin[2], bb.min.z)];
    gMax = [Math.max(gMax[0], bb.max.x), Math.max(gMax[1], bb.max.y), Math.max(gMax[2], bb.max.z)];
  }
  const keep = window.NasscadImportSettings?.preserveCoordinates !== false;
  const ox = keep ? 0 : -(gMin[0] + gMax[0])/2, oy = keep ? 0 : -gMin[1], oz = keep ? 0 : -(gMin[2] + gMax[2])/2;
  // Place libre calculée AVANT d'ajouter nos objets à objs (cf. import3MF).
  const fp = keep ? {x:0, z:0} : _findFreePos(null, Math.max(gMax[0] - gMin[0], gMax[2] - gMin[2]) + 2);
  const made = [];
  for(const b of bodies){
    const geo = b.geo;
    geo.translate(ox, oy, oz);
    const cg = computeCenterOfGravity(geo);
    geo.translate(-cg.x, -cg.y, -cg.z);
    objCnt++;
    const fc = b.rgb ? _ioApplyFaceRGB(geo, b.rgb, b.name, 256, b.prefer) : {mats:null, hex:null};
    geo.computeVertexNormals();
    const col = fc.hex || (b.hex ? '#' + b.hex : COL[objCnt % COL.length]);
    const mat = fc.mats || new THREE.MeshPhongMaterial({color: col, shininess: 8, specular: 0x1a1a1a, side: THREE.DoubleSide});
    const mesh = new THREE.Mesh(geo, mat); mesh.castShadow = true; mesh.receiveShadow = false; scene.add(mesh);
    mesh.position.set(cg.x + fp.x, cg.y, cg.z + fp.z);
    mesh.updateMatrixWorld(true);
    const o = {id: objCnt, name: String(b.name).replace(/[\x00-\x1f]/g, '') + '_' + objCnt, type: 'csg', mesh, color: col, isHole: false};
    objs.push(o); made.push(o);
  }
  selObjs = made.slice();
  return made;
}

// ═══════════════════════════════ AMF ════════════════════════════════════
// Additive Manufacturing File Format — ISO/ASTM 52915. XML, éventuellement
// compressé : un .amf qui commence par « PK » est une archive ZIP contenant le
// document (c'est ce qu'écrivent PrusaSlicer/Slic3r par défaut).
//
// ── Import AMF ──────────────────────────────────────────────────────────────
//   · unités : attribut unit de <amf> (millimeter, inch, feet, meter, micron)
//     → mm ;
//   · un objet NASSCAD par <object> (ses <volume> — régions de matière d'une
//     même pièce — deviennent des couleurs de faces, le modèle des corps STEP
//     multi-couleurs et des nœuds glTF multi-primitives) ;
//   · couleurs, de la plus précise à la plus générale : triangle, sommets
//     (moyenne des trois), volume, matériau du volume, objet. Les couleurs
//     données par formule (texte non numérique) sont ignorées ;
//   · <constellation> : instances placées (deltax/y/z, rx/ry/rz en degrés,
//     rotation X puis Y puis Z), constellations imbriquées comprises. Un objet
//     qu'aucune constellation ne référence est importé à sa place d'origine ;
//   · triangles courbes (<normal>/<edge>) : importés par leurs sommets — plans.
//   · Z-up (AMF) → Y-up (three) : (x, y, z) → (x, z, -y).
async function importAMF(file, opts){
  const _noUndo = !!(opts && opts.noUndo);
  showSpinner('Import AMF', file.name);
  try{
    const buf = await file.arrayBuffer();
    let u8 = new Uint8Array(buf), zipped = false;
    if(u8.length > 4 && u8[0] === 0x50 && u8[1] === 0x4B){
      const zip = _ioZipIndex(buf);
      const keys = [...zip.map.keys()].filter(k => !k.endsWith('/'));
      const k = keys.find(n => n.endsWith('.amf')) || keys[0];
      if(!k) throw new Error('empty AMF archive');
      u8 = await zip.read(k);
      zipped = true;
    }
    showSpinner('Import AMF', file.name + ' — parsing…', 'indeterminate');
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const xd = new DOMParser().parseFromString(new TextDecoder().decode(u8), 'application/xml');
    u8 = null;
    if(xd.getElementsByTagName('parsererror').length)
      throw new Error('malformed XML: ' + xd.getElementsByTagName('parsererror')[0].textContent.replace(/\s+/g, ' ').slice(0, 140));
    const root = xd.documentElement;
    if(!root || root.localName !== 'amf') throw new Error(`not an AMF file (root element is <${root ? root.localName : '?'}>)`);
    const UNIT = {millimeter: 1, mm: 1, inch: 25.4, feet: 304.8, foot: 304.8, meter: 1000, micron: 0.001, micrometer: 0.001, centimeter: 10};
    const unit = String(root.getAttribute('unit') || 'millimeter').toLowerCase();
    if(!(unit in UNIT)) nasLog('WARN', `Import AMF: unknown unit "${unit}" — millimetres assumed`);
    const S = UNIT[unit] || 1;

    const kid  = (el, n) => { for(let c = el.firstElementChild; c; c = c.nextElementSibling) if(c.localName === n) return c; return null; };
    const kids = (el, n) => { const r = []; for(let c = el.firstElementChild; c; c = c.nextElementSibling) if(c.localName === n) r.push(c); return r; };
    const num  = (el, n) => { const c = el && kid(el, n); if(!c) return NaN; const t = c.textContent.trim(); return t === '' ? NaN : Number(t); };
    const q8 = v => Math.max(0, Math.min(255, Math.round(v * 255)));
    const colorOf = el => {
      const c = el && kid(el, 'color'); if(!c) return -1;
      const r = num(c, 'r'), g = num(c, 'g'), b = num(c, 'b');
      return (isFinite(r) && isFinite(g) && isFinite(b)) ? ((q8(r) << 16) | (q8(g) << 8) | q8(b)) : -1;
    };
    const nameOf = el => {
      for(const m of kids(el, 'metadata')) if(String(m.getAttribute('type') || '').toLowerCase() === 'name'){ const t = m.textContent.trim(); if(t) return t; }
      return '';
    };
    const matRGB = new Map();
    for(const m of kids(root, 'material')) matRGB.set(m.getAttribute('id'), colorOf(m));

    // ── Objets : {name, pos (mm, Z-up, repère du fichier), tri, rgb, objRGB}
    const objMap = new Map();
    let badIdx = 0, badCo = 0, curved = 0, _lastY = performance.now();
    const objEls = kids(root, 'object');
    for(let oi = 0; oi < objEls.length; oi++){
      const oEl = objEls[oi];
      const mesh = kid(oEl, 'mesh'); if(!mesh) continue;
      const vs = kid(mesh, 'vertices'); if(!vs) continue;
      const vEls = kids(vs, 'vertex'), nV = vEls.length;
      if(kid(vs, 'edge')) curved++;
      const pos = new Float32Array(nV * 3);
      let vcol = null;
      for(let i = 0; i < nV; i++){
        const co = kid(vEls[i], 'coordinates');
        let x = num(co, 'x'), y = num(co, 'y'), z = num(co, 'z');
        if(!(isFinite(x) && isFinite(y) && isFinite(z))){ badCo++; x = y = z = 0; }
        pos[3*i] = x * S; pos[3*i+1] = y * S; pos[3*i+2] = z * S;
        const vc = colorOf(vEls[i]);
        if(vc >= 0){ if(!vcol) vcol = new Int32Array(nV).fill(-1); vcol[i] = vc; }
        if((i & 0x3FFF) === 0 && performance.now() - _lastY > 40){ _lastY = performance.now(); await _breathe(); }
      }
      const objRGB = colorOf(oEl);
      const vols = kids(mesh, 'volume').map(v => ({el: v, tris: kids(v, 'triangle')}));
      let nT = 0; for(const v of vols) nT += v.tris.length;
      if(!nV || !nT) continue;
      const tri = new Uint32Array(nT * 3);
      let rgb = null, n = 0;
      for(const v of vols){
        let volRGB = colorOf(v.el);
        if(volRGB < 0){ const mc = matRGB.get(v.el.getAttribute('materialid')); if(mc !== undefined && mc >= 0) volRGB = mc; }
        for(const t of v.tris){
          const a = num(t, 'v1'), b = num(t, 'v2'), c = num(t, 'v3');
          if(!(a >= 0 && a < nV && b >= 0 && b < nV && c >= 0 && c < nV) || a % 1 || b % 1 || c % 1){ badIdx++; continue; }
          tri[3*n] = a; tri[3*n+1] = b; tri[3*n+2] = c;
          let col = colorOf(t);
          if(col < 0 && vcol && vcol[a] >= 0 && vcol[b] >= 0 && vcol[c] >= 0){
            const A = vcol[a], B = vcol[b], C = vcol[c];
            col = (Math.round(((A >> 16 & 255) + (B >> 16 & 255) + (C >> 16 & 255)) / 3) << 16)
                | (Math.round(((A >> 8 & 255) + (B >> 8 & 255) + (C >> 8 & 255)) / 3) << 8)
                |  Math.round(((A & 255) + (B & 255) + (C & 255)) / 3);
          }
          if(col < 0) col = volRGB >= 0 ? volRGB : objRGB;
          if(col >= 0){ if(!rgb) rgb = new Int32Array(nT).fill(-1); rgb[n] = col; }
          n++;
          if((n & 0x3FFF) === 0 && performance.now() - _lastY > 40){ _lastY = performance.now(); await _breathe(); }
        }
      }
      if(!n) continue;
      objMap.set(oEl.getAttribute('id'), {name: nameOf(oEl), pos, tri: tri.subarray(0, 3*n), rgb: rgb ? rgb.subarray(0, n) : null, objRGB});
      if(objEls.length > 1) showSpinner('Import AMF', `${file.name} — object ${oi+1}/${objEls.length}`, (oi+1)/objEls.length);
    }
    if(badCo)  nasLog('WARN', `Import AMF: ${badCo} vertex(es) with invalid coordinates set to the origin`);
    if(badIdx) nasLog('WARN', `Import AMF: ${badIdx} triangle(s) with invalid vertex indices dropped`);
    if(curved) nasLog('WARN', `Import AMF: curved edges are not supported — ${curved} object(s) imported with flat triangles`);
    if(!objMap.size) throw new Error('no mesh object in this AMF');

    // ── Constellations → instances {o, M} (M : mm, Z-up)
    const D2R = Math.PI / 180;
    const cons = new Map(), referenced = new Set();
    for(const c of kids(root, 'constellation')){
      const list = kids(c, 'instance').map(i => ({ref: i.getAttribute('objectid'),
        d: [num(i, 'deltax') || 0, num(i, 'deltay') || 0, num(i, 'deltaz') || 0],
        r: [num(i, 'rx') || 0, num(i, 'ry') || 0, num(i, 'rz') || 0]}));
      cons.set(c.getAttribute('id'), list);
      for(const i of list) referenced.add(i.ref);
    }
    const inst = [];
    const place = (id, M, depth) => {
      if(depth > 32) throw new Error('circular constellation reference in AMF');
      const o = objMap.get(id);
      if(o){ inst.push({o, M}); return; }
      for(const i of (cons.get(id) || [])){
        const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(i.r[0]*D2R, i.r[1]*D2R, i.r[2]*D2R, 'ZYX'));
        m.setPosition(i.d[0]*S, i.d[1]*S, i.d[2]*S);
        place(i.ref, M.clone().multiply(m), depth + 1);
      }
    };
    if(cons.size){
      let roots = [...cons.keys()].filter(id => !referenced.has(id));
      if(!roots.length) roots = [...cons.keys()].slice(0, 1);
      for(const id of roots) place(id, new THREE.Matrix4(), 0);
      for(const [id, o] of objMap) if(!referenced.has(id)) inst.push({o, M: null});
    } else for(const o of objMap.values()) inst.push({o, M: null});
    if(!inst.length) throw new Error('AMF constellations reference no mesh object');

    // ── Corps : transformation d'instance, puis Z-up → Y-up
    const base = file.name.replace(/\.[^.]+$/, '');
    const bodies = [];
    for(const {o, M} of inst){
      const nV = o.pos.length / 3, P = new Float32Array(o.pos.length), e = M ? M.elements : null;
      for(let i = 0; i < nV; i++){
        let x = o.pos[3*i], y = o.pos[3*i+1], z = o.pos[3*i+2];
        if(e){ const X = e[0]*x + e[4]*y + e[8]*z + e[12], Y = e[1]*x + e[5]*y + e[9]*z + e[13], Z = e[2]*x + e[6]*y + e[10]*z + e[14]; x = X; y = Y; z = Z; }
        P[3*i] = x; P[3*i+1] = z; P[3*i+2] = -y;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
      geo.setIndex(new THREE.BufferAttribute(new Uint32Array(o.tri), 1));
      bodies.push({geo, rgb: o.rgb ? new Int32Array(o.rgb) : null, name: o.name || base, prefer: o.objRGB >= 0 ? o.objRGB : undefined});
    }
    const made = _ioStageBodies(bodies, _noUndo);
    updProps(); updOList(); updStats();
    hideSpinner();
    nasLog('OK', `Import AMF — ${made.length} object(s) from ${file.name}` + (zipped ? ' (compressed)' : '')
      + (S !== 1 ? ` (units converted to mm ×${S})` : '') + (cons.size ? ` — ${cons.size} constellation(s) applied` : ''));
    _csgLog(`✓ AMF imported: ${made.length} object(s)`);
  }catch(err){
    hideSpinner();
    nasLog('ERROR', 'Import AMF: ' + err.message);
    _nasAlert('⚠ Import AMF: ' + err.message);
  }
}

// ── Export AMF ──────────────────────────────────────────────────────────────
// Symétrique de l'import, calqué sur exp3MF (même destination : le slicer) :
// même contrôle d'étanchéité, même pose sur le plateau (Z mini = 0, XY
// inchangés), mêmes couleurs. Un <material> par couleur, déclaré avant les
// objets ; un <volume> par couleur de faces dans chaque objet. Fichier
// compressé (ZIP, une entrée .amf) comme le prévoit la norme et comme l'écrit
// PrusaSlicer : le XML brut d'un maillage pèse ~10× plus.
async function expAMF(list){
  let _fh = null;
  if(typeof showSaveFilePicker === 'function' && !(window.electronAPI && window.electronAPI.isElectron)){
    try{
      _fh = await showSaveFilePicker({suggestedName: _ioExportBaseName(list) + '.amf', types: [{description: 'AMF File', accept: {'application/x-amf': ['.amf']}}]});
    }catch(e){
      if(e.name === 'AbortError') return;
      nasLog('WARN', 'showSaveFilePicker: ' + e.message + ' — browser fallback');
    }
  }
  showSpinner('Export AMF', 'Preparing…');
  await new Promise(_r => requestAnimationFrame(_r));
  try{
    const t0 = performance.now();
    scene.updateMatrixWorld(true);
    const geoList = [];
    let bzMin = Infinity;
    for(const so of _ioExportList(list)){
      const gHD = _ioBakeGeo(so);
      const a = gHD.attributes.position.array;
      for(let i = 1; i < a.length; i += 3) if(a[i] < bzMin) bzMin = a[i];   // Y three = Z AMF
      geoList.push({so, gHD, base: _ioObjColorHex(so), faces: _ioFacePalette(so)});
    }
    if(!isFinite(bzMin)) bzMin = 0;
    {
      const _wt = geoList.map((e, i) => ({geo: e.gHD, name: (e.so && e.so.name) || ('body ' + (i+1))}));
      await _watertightGate(_wt, 'Export AMF');
      for(let i = 0; i < geoList.length; i++) geoList[i].gHD = _wt[i].geo;
      showSpinner('Export AMF', 'Writing…');
    }
    const ozShift = -bzMin;

    // Matériaux : un par couleur, id = rang + 1 (l'id 0 est « pas de matière »)
    const colIdx = new Map(), colList = [];
    const _ci = h => { let i = colIdx.get(h); if(i === undefined){ i = colList.length; colIdx.set(h, i); colList.push(h); } return i; };
    for(const e of geoList){ e.pi = _ci(e.base); if(e.faces) e.fi = e.faces.map(_ci); }

    const enc = new TextEncoder();
    const parts = [];
    const put = s => parts.push(enc.encode(s));
    const f4 = v => String(+v.toFixed(4));
    put(`<?xml version="1.0" encoding="UTF-8"?>\n<amf unit="millimeter" version="1.1">\n`
      + ` <metadata type="cad">NASSCAD V${_ioXml(NASSCAD_VERSION)}</metadata>\n`);
    for(let i = 0; i < colList.length; i++){
      const h = colList[i], c = k => f4(parseInt(h.substr(2*k, 2), 16) / 255);
      put(` <material id="${i+1}"><metadata type="name">#${h.toUpperCase()}</metadata><color><r>${c(0)}</r><g>${c(1)}</g><b>${c(2)}</b><a>1</a></color></material>\n`);
    }
    let nObj = 0, nTri = 0, nDegen = 0, nEmpty = 0;
    for(let k = 0; k < geoList.length; k++){
      const {so, gHD, pi, fi} = geoList[k];
      const pos = gHD.attributes.position.array, ix = gHD.index ? gHD.index.array : null;
      const nV = pos.length / 3, nT = ix ? ix.length / 3 : nV / 3;
      const tm = fi ? _ioTriMaterial(gHD) : null;
      // Triangles regroupés par matériau (ordre de première apparition) ; les
      // triangles dégénérés n'ont aucune aire : écartés, comme en 3MF.
      const byMat = new Map();
      let kept = 0;
      for(let t = 0; t < nT; t++){
        const a = ix ? ix[3*t] : 3*t, b = ix ? ix[3*t+1] : 3*t+1, c = ix ? ix[3*t+2] : 3*t+2;
        if(a === b || b === c || a === c) continue;
        const m = tm ? tm[t] : -1;
        const id = (m >= 0 && fi[m] !== undefined) ? fi[m] : pi;
        let L = byMat.get(id); if(!L){ L = []; byMat.set(id, L); }
        L.push(t); kept++;
      }
      nDegen += nT - kept;
      if(!kept){ nEmpty++; gHD.dispose(); continue; }
      const L = [];
      const flush = () => { if(L.length){ put(L.join('')); L.length = 0; } };
      L.push(` <object id="${nObj}">\n  <metadata type="name">${_ioXml(_ioBodyName(so))}</metadata>\n  <mesh>\n   <vertices>\n`);
      for(let i = 0; i < nV; i++){
        L.push(`<vertex><coordinates><x>${f4(pos[3*i])}</x><y>${f4(-pos[3*i+2])}</y><z>${f4(pos[3*i+1] + ozShift)}</z></coordinates></vertex>\n`);
        if(L.length >= 100000) flush();
      }
      L.push('   </vertices>\n');
      for(const [id, tl] of byMat){
        L.push(`   <volume materialid="${id+1}">\n`);
        for(const t of tl){
          const a = ix ? ix[3*t] : 3*t, b = ix ? ix[3*t+1] : 3*t+1, c = ix ? ix[3*t+2] : 3*t+2;
          L.push(`<triangle><v1>${a}</v1><v2>${b}</v2><v3>${c}</v3></triangle>\n`);
          if(L.length >= 100000) flush();
        }
        L.push('   </volume>\n');
      }
      L.push('  </mesh>\n </object>\n');
      flush();
      gHD.dispose();
      nObj++; nTri += kept;
      if((k & 7) === 7){ showSpinner('Export AMF', `Writing… ${k+1}/${geoList.length}`, (k+1)/geoList.length); await new Promise(r => setTimeout(r, 0)); }
    }
    put('</amf>\n');
    if(nDegen) nasLog('DBG', `Export AMF — ${nDegen} degenerate triangle(s) dropped`);
    if(nEmpty) nasLog('WARN', `Export AMF — ${nEmpty} object(s) without triangles skipped`);
    if(!nObj) throw new Error('nothing to write (no triangle)');
    showSpinner('Export AMF', 'Compressing…');
    const fname = _ioExportBaseName(list) + '.amf';
    const zip = await _ioZipWrite([{name: fname, parts}]);
    const blob = new Blob([zip], {type: 'application/x-amf'});
    await _nasSaveWithHandle(fname, blob, 'application/x-amf', _fh);
    nasLog('OK', `Export AMF — ${nObj} object(s), ${nTri.toLocaleString('en-US')} triangles, ${colList.length} material(s), compressed — ${(blob.size/1024).toFixed(1)} KB — ${Math.round(performance.now()-t0)}ms`);
  }catch(err){
    nasLog('ERROR', 'Export AMF: ' + err.message);
    _nasAlert('⚠ Export AMF failed:\n' + err.message);
  }finally{
    hideSpinner();
  }
}

// ═══════════════════════════════ FBX ════════════════════════════════════
// ── Import FBX (Autodesk Filmbox) ───────────────────────────────────────────
// Lecteur écrit pour NASSCAD : géométrie seule, aucun SDK. Couvre
//   · le binaire 7.x (enregistrements 32 bits jusqu'à 7.4, 64 bits à partir de
//     7.5 ; tableaux compressés zlib) et l'ASCII 7.x ;
//   · l'ancienne disposition 6.x, binaire et ASCII (géométrie portée par le
//     nœud Model, objets désignés par leur nom, Properties60).
// Ce qui est lu : maillages (polygones quelconques, triangulés), hiérarchie des
// Model avec la chaîne de transformation complète du SDK (translation, pivots,
// pré/post-rotation, ordre d'Euler, échelle, transformation géométrique),
// couleur diffuse des matériaux (par polygone → couleurs de faces), unité
// (UnitScaleFactor, en cm → mm) et axe vertical (UpAxis → Y-up).
// Ce qui ne l'est pas, et qui est dit : animation, squelette et skinning (pose
// de repos importée), textures, caméras, lumières, surfaces NURBS.
// Un objet NASSCAD par Model porteur de maillage — positions d'assemblage
// conservées, comme pour GLB et 3MF.

// Arbre de nœuds générique : {name, props:[…], kids:[…]}. Un tableau binaire
// reste paresseux ({fbxArr, len, enc, bytes}) : seuls ceux dont on a besoin
// sont décompressés (cf. _fbxNums).
function _fbxParseBinary(buf){
  const dv = new DataView(buf), u8 = new Uint8Array(buf);
  const version = dv.getUint32(23, true);
  const wide = version >= 7500;
  const dec = new TextDecoder();
  let p = 27;
  const need = n => { if(p + n > u8.length) throw new Error('truncated FBX file'); };
  function prop(){
    need(1);
    const t = String.fromCharCode(u8[p++]);
    let v, len;
    switch(t){
      case 'Y': need(2); v = dv.getInt16(p, true); p += 2; return v;
      case 'C': need(1); return u8[p++] !== 0;
      case 'I': need(4); v = dv.getInt32(p, true); p += 4; return v;
      case 'F': need(4); v = dv.getFloat32(p, true); p += 4; return v;
      case 'D': need(8); v = dv.getFloat64(p, true); p += 8; return v;
      case 'L': { need(8); const b = dv.getBigInt64(p, true); p += 8; const n = Number(b); return Number.isSafeInteger(n) ? n : b.toString(); }
      case 'f': case 'd': case 'l': case 'i': case 'b': {
        need(12);
        const n = dv.getUint32(p, true), enc = dv.getUint32(p + 4, true), cl = dv.getUint32(p + 8, true);
        p += 12; need(cl);
        const a = {fbxArr: t, len: n, enc, bytes: u8.subarray(p, p + cl)};
        p += cl; return a;
      }
      case 'S': need(4); len = dv.getUint32(p, true); p += 4; need(len); v = dec.decode(u8.subarray(p, p + len)); p += len; return v;
      case 'R': need(4); len = dv.getUint32(p, true); p += 4; need(len); v = u8.subarray(p, p + len); p += len; return v;
      default: throw new Error(`unknown FBX property type "${t}" (corrupt or encrypted file)`);
    }
  }
  function node(depth){
    if(depth > 64) throw new Error('FBX node tree too deep (corrupt file)');
    let end, np;
    if(wide){ need(25); end = Number(dv.getBigUint64(p, true)); np = Number(dv.getBigUint64(p + 8, true)); p += 24; }
    else    { need(13); end = dv.getUint32(p, true); np = dv.getUint32(p + 4, true); p += 12; }
    const nl = u8[p++];
    if(end === 0) return null;                       // enregistrement nul : fin de liste
    if(end > u8.length || end < p) throw new Error('corrupt FBX node record');
    const name = dec.decode(u8.subarray(p, p + nl)); p += nl;
    const props = new Array(np);
    for(let i = 0; i < np; i++) props[i] = prop();
    const kids = [];
    while(p < end){ const c = node(depth + 1); if(!c) break; kids.push(c); }
    p = end;
    return {name, props, kids};
  }
  const top = [];
  const sent = wide ? 25 : 13;
  while(p + sent <= u8.length){ const c = node(0); if(!c) break; top.push(c); }
  return {version, top, binary: true};
}

function _fbxParseAscii(text){
  const n = text.length;
  let i = 0;
  const vm = /FBXVersion:\s*(\d+)/.exec(text.slice(0, 4096)) || /FBX\s+(\d)\.(\d)\.(\d)/.exec(text.slice(0, 400));
  const version = vm ? (vm[2] !== undefined ? (+vm[1])*1000 + (+vm[2])*100 + (+vm[3])*10 : +vm[1]) : 0;
  const ws = () => {                 // blancs, sauts de ligne et commentaires « ; … »
    for(;;){
      const c = text.charCodeAt(i);
      if(c === 32 || c === 9 || c === 10 || c === 13){ i++; continue; }
      if(c === 59){ while(i < n && text.charCodeAt(i) !== 10) i++; continue; }
      return;
    }
  };
  const sp = () => { let c; while((c = text.charCodeAt(i)) === 32 || c === 9) i++; };
  function list(depth){
    const out = [];
    for(;;){
      ws();
      if(i >= n) break;
      if(text.charCodeAt(i) === 125){ i++; break; }      // }
      const nd = node(depth);
      if(nd) out.push(nd);
    }
    return out;
  }
  function node(depth){
    if(depth > 64) throw new Error('FBX node tree too deep (corrupt file)');
    const s = i;
    for(;;){
      if(i >= n) return null;
      const c = text.charCodeAt(i);
      if(c === 58) break;                                 // :
      if(c === 10 || c === 123 || c === 125){             // ligne sans « : » — ignorée
        if(c !== 125) i++;
        return null;
      }
      i++;
    }
    const name = text.slice(s, i).trim(); i++;
    const props = []; let kids = [];
    for(;;){
      sp();
      if(i >= n) break;
      const c = text.charCodeAt(i);
      if(c === 34){                                       // "chaîne"
        const e = text.indexOf('"', i + 1);
        if(e < 0) throw new Error('unterminated string in ASCII FBX');
        props.push(text.slice(i + 1, e)); i = e + 1;
      } else if(c === 123){ i++; kids = list(depth + 1); break; }
      else if(c === 10 || c === 13 || c === 125) break;
      else if(c === 59){ while(i < n && text.charCodeAt(i) !== 10) i++; break; }
      else if(c !== 44){
        const t0 = i;
        for(;;){ const k = text.charCodeAt(i); if(i >= n || k === 44 || k === 32 || k === 9 || k === 10 || k === 13 || k === 123 || k === 125) break; i++; }
        const tok = text.slice(t0, i), v = +tok;
        // un id 64 bits au-delà de 2^53 perdrait ses derniers chiffres en Number :
        // deux objets distincts recevraient le même id — gardé en chaîne
        props.push(tok !== '' && v === v ? ((tok.length > 15 && /^-?\d+$/.test(tok)) ? tok : v) : tok);
      }
      sp();
      if(text.charCodeAt(i) === 44){ i++; ws(); continue; }   // virgule : la liste continue, même à la ligne
      if(text.charCodeAt(i) === 123) continue;
      break;
    }
    return {name, props, kids};
  }
  return {version, top: list(0), binary: false};
}

// Tableau numérique d'un nœud (Vertices, PolygonVertexIndex, Materials…) :
// binaire (décompressé ici), ASCII 7.x (« *N { a: … } ») ou ASCII 6.x (valeurs
// directement en propriétés).
async function _fbxNums(nd){
  if(!nd) return null;
  const p0 = nd.props[0];
  if(p0 && p0.fbxArr){
    let raw = p0.bytes;
    if(p0.enc === 1){
      const s = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate'));
      raw = new Uint8Array(await new Response(s).arrayBuffer());
    } else if(p0.enc !== 0) throw new Error('unsupported FBX array encoding ' + p0.enc);
    const sz = {f: 4, d: 8, l: 8, i: 4, b: 1}[p0.fbxArr];
    if(raw.length < p0.len * sz) throw new Error('truncated FBX array');
    const ab = raw.buffer.slice(raw.byteOffset, raw.byteOffset + p0.len * sz);
    if(p0.fbxArr === 'f') return new Float32Array(ab);
    if(p0.fbxArr === 'd') return new Float64Array(ab);
    if(p0.fbxArr === 'i') return new Int32Array(ab);
    if(p0.fbxArr === 'b') return new Uint8Array(ab);
    return Array.from(new BigInt64Array(ab), Number);
  }
  const a = nd.kids.find(k => k.name === 'a');
  return (a ? a.props : nd.props).filter(v => typeof v === 'number');
}

async function importFBX(file, opts){
  const _noUndo = !!(opts && opts.noUndo);
  showSpinner('Import FBX', file.name);
  try{
    const buf = await file.arrayBuffer();
    showSpinner('Import FBX', file.name + ' — parsing…', 'indeterminate');
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const head = new TextDecoder('latin1').decode(new Uint8Array(buf, 0, Math.min(21, buf.byteLength)));
    let doc;
    if(head.startsWith('Kaydara FBX Binary')) doc = _fbxParseBinary(buf);
    else {
      const text = new TextDecoder().decode(buf);
      if(!/FBXHeaderExtension|FBXVersion|^\s*;\s*FBX/.test(text.slice(0, 4096))) throw new Error('not an FBX file (no FBX header found)');
      doc = _fbxParseAscii(text);
    }
    const top = doc.top;
    const find = (nd, name) => nd ? nd.kids.find(k => k.name === name) : undefined;
    const tfind = name => top.find(k => k.name === name);
    const propsOf = nd => {
      const out = {};
      const p7 = find(nd, 'Properties70'), p6 = find(nd, 'Properties60');
      if(p7) for(const p of p7.kids) if(p.name === 'P') out[p.props[0]] = p.props.slice(4);
      if(p6) for(const p of p6.kids) if(p.name === 'Property') out[p.props[0]] = p.props.slice(3);
      return out;
    };
    const cleanName = s => {
      s = String(s === undefined || s === null ? '' : s);
      const k = s.indexOf('\u0000\u0001'); if(k >= 0) s = s.slice(0, k);
      const c = s.indexOf('::'); if(c >= 0) s = s.slice(c + 2);
      return s;
    };
    const objsN = tfind('Objects');
    if(!objsN) throw new Error('FBX without an Objects section');

    // ── Réglages globaux : unité et axe vertical
    const gs = propsOf(tfind('GlobalSettings') || find(objsN, 'GlobalSettings') || {kids: []});
    const numOf = (a, d) => (a && typeof a[0] === 'number' && isFinite(a[0])) ? a[0] : d;
    let unitCm = numOf(gs.UnitScaleFactor, 1);
    if(!(unitCm > 0)) unitCm = 1;
    const upAxis = numOf(gs.UpAxis, 1);
    const A = new THREE.Matrix4();
    if(upAxis === 2)      A.set(1,0,0,0,  0,0,1,0,  0,-1,0,0,  0,0,0,1);    // Z-up : (x, y, z) → (x, z, -y)
    else if(upAxis === 0) A.set(0,-1,0,0, 1,0,0,0,  0,0,1,0,   0,0,0,1);    // X-up : (x, y, z) → (-y, x, z)
    const US = unitCm * 10;                                                 // cm → mm
    A.multiply(new THREE.Matrix4().makeScale(US, US, US));

    // ── Objets et connexions
    // 6.x : « Model: "Model::Nom", "Mesh" » (2 propriétés, l'objet est désigné par
    // son nom) ; 7.x : « Model: id, "Model::Nom", "Mesh" ». Le type de l'id ne
    // suffit pas : un id 64 bits au-delà de 2^53 (Blender) arrive en chaîne.
    const legacy = objsN.kids.some(k => k.name === 'Model' && k.props.length < 3);
    const models = new Map(), geoms = new Map(), mats = new Map();
    let nDeform = 0, nNurbs = 0;
    for(const k of objsN.kids){
      const id = String(k.props[0]);
      const nm = cleanName(legacy ? k.props[0] : k.props[1]);
      const sub = String((legacy ? k.props[1] : k.props[2]) || '');
      if(k.name === 'Model') models.set(id, {id, nd: k, name: nm, sub});
      else if(k.name === 'Geometry'){ if(find(k, 'Vertices')) geoms.set(id, k); else if(/nurb|patch/i.test(sub)) nNurbs++; }
      else if(k.name === 'Material') mats.set(id, {nd: k, name: nm});
      else if(k.name === 'Deformer') nDeform++;
    }
    const parentOf = new Map(), kidsOf = new Map();
    const conN = tfind('Connections');
    if(conN) for(const c of conN.kids){
      if((c.name !== 'C' && c.name !== 'Connect') || c.props[0] !== 'OO') continue;
      const ch = String(c.props[1]), pa = String(c.props[2]);
      if(!parentOf.has(ch)) parentOf.set(ch, []);
      parentOf.get(ch).push(pa);
      if(!kidsOf.has(pa)) kidsOf.set(pa, []);
      kidsOf.get(pa).push(ch);
    }

    // ── Transformations (chaîne du SDK FBX, cf. « Computing transformation matrices »)
    const D2R = Math.PI / 180;
    const ORD = ['ZYX', 'YZX', 'XZY', 'ZXY', 'YXZ', 'XYZ'];   // eEulerXYZ… → ordre three équivalent
    const v3 = (a, d) => (a && a.length >= 3 && typeof a[0] === 'number' && typeof a[1] === 'number' && typeof a[2] === 'number'
                          && isFinite(a[0]) && isFinite(a[1]) && isFinite(a[2])) ? a : d;
    const Z3 = [0, 0, 0], O3 = [1, 1, 1];
    const mT = a => new THREE.Matrix4().makeTranslation(a[0], a[1], a[2]);
    const mR = (a, o) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(a[0]*D2R, a[1]*D2R, a[2]*D2R, o));
    const mS = a => new THREE.Matrix4().makeScale(a[0], a[1], a[2]);
    const inv = m => { const r = m.clone(); return r.invert ? r.invert() : new THREE.Matrix4().getInverse(m); };
    const localOf = pr => {
      const order = ORD[numOf(pr.RotationOrder, 0)] || 'ZYX';
      const Rp = mT(v3(pr.RotationPivot, Z3)), Sp = mT(v3(pr.ScalingPivot, Z3));
      return mT(v3(pr['Lcl Translation'], Z3))
        .multiply(mT(v3(pr.RotationOffset, Z3))).multiply(Rp)
        .multiply(mR(v3(pr.PreRotation, Z3), 'ZYX')).multiply(mR(v3(pr['Lcl Rotation'], Z3), order))
        .multiply(inv(mR(v3(pr.PostRotation, Z3), 'ZYX'))).multiply(inv(Rp))
        .multiply(mT(v3(pr.ScalingOffset, Z3))).multiply(Sp)
        .multiply(mS(v3(pr['Lcl Scaling'], O3))).multiply(inv(Sp));
    };
    const worldOf = (m, depth) => {
      if(m.world) return m.world;
      if(depth > 256) throw new Error('circular Model hierarchy in FBX');
      if(!m.pr) m.pr = propsOf(m.nd);
      const L = localOf(m.pr);
      let pm = null;
      for(const pid of (parentOf.get(m.id) || [])){ const c = models.get(pid); if(c && c !== m){ pm = c; break; } }
      m.world = pm ? worldOf(pm, depth + 1).clone().multiply(L) : L;
      return m.world;
    };

    // ── Un corps par Model porteur de maillage
    const hexOfMat = mt => {
      if(mt.rgb !== undefined) return mt.rgb;
      const pr = propsOf(mt.nd);
      const c = v3(pr.DiffuseColor, null) || v3(pr.Diffuse, null);
      const q = v => Math.max(0, Math.min(255, Math.round(v * 255)));
      mt.rgb = c ? ((q(c[0]) << 16) | (q(c[1]) << 8) | q(c[2])) : -1;
      return mt.rgb;
    };
    const bodies = [];
    let badPoly = 0, nPolyTot = 0, done = 0;
    const meshModels = [];
    for(const m of models.values()){
      const srcs = [];
      if(find(m.nd, 'Vertices')) srcs.push(m.nd);                      // 6.x : géométrie dans le Model
      for(const cid of (kidsOf.get(m.id) || [])) if(geoms.has(cid)) srcs.push(geoms.get(cid));
      if(srcs.length) meshModels.push({m, srcs});
    }
    if(!meshModels.length) throw new Error(nNurbs ? 'this FBX only contains NURBS surfaces — NASSCAD imports FBX polygon meshes'
                                                  : 'no polygon mesh in this FBX (cameras, lights, skeleton or animation only?)');
    const P2 = [];
    for(const {m, srcs} of meshModels){
      const W = worldOf(m, 0);
      const G = mT(v3(m.pr.GeometricTranslation, Z3)).multiply(mR(v3(m.pr.GeometricRotation, Z3), 'ZYX')).multiply(mS(v3(m.pr.GeometricScaling, O3)));
      const M = A.clone().multiply(W).multiply(G), e = M.elements;
      const mirror = M.determinant() < 0;
      const mRGB = (kidsOf.get(m.id) || []).filter(id => mats.has(id)).map(id => hexOfMat(mats.get(id)));
      for(const g of srcs){
        const V = await _fbxNums(find(g, 'Vertices')), PVI = await _fbxNums(find(g, 'PolygonVertexIndex'));
        if(!V || !PVI || V.length < 9 || PVI.length < 3) continue;
        const nV = Math.floor(V.length / 3);
        const lm = find(g, 'LayerElementMaterial');
        const mapT = lm ? String((find(lm, 'MappingInformationType') || {props: ['']}).props[0]) : '';
        const MI = (lm && mRGB.length) ? await _fbxNums(find(lm, 'Materials')) : null;
        const byPoly = MI && mapT === 'ByPolygon';
        const allRGB = (MI && MI.length && !byPoly) ? (mRGB[MI[0]] !== undefined ? mRGB[MI[0]] : -1) : (mRGB.length === 1 ? mRGB[0] : -1);
        const pos = new Float32Array(nV * 3);
        for(let i = 0; i < nV; i++){
          const x = V[3*i], y = V[3*i+1], z = V[3*i+2];
          pos[3*i]   = e[0]*x + e[4]*y + e[8]*z  + e[12];
          pos[3*i+1] = e[1]*x + e[5]*y + e[9]*z  + e[13];
          pos[3*i+2] = e[2]*x + e[6]*y + e[10]*z + e[14];
        }
        // Triangulation : éventail pour 3 et 4 côtés, oreilles (earcut de three,
        // sur le plan de la normale de Newell) au-delà — un éventail casse les
        // polygones concaves.
        let tri = new Uint32Array(Math.max(3, PVI.length)), rgb = null, nt = 0, poly = [], pi = 0;
        const push = (a, b, c, col) => {
          if(3*nt + 3 > tri.length){ const t2 = new Uint32Array(tri.length * 2); t2.set(tri); tri = t2; if(rgb){ const r2 = new Int32Array(t2.length / 3).fill(-1); r2.set(rgb); rgb = r2; } }
          tri[3*nt] = a; tri[3*nt+1] = mirror ? c : b; tri[3*nt+2] = mirror ? b : c;
          if(col >= 0){ if(!rgb) rgb = new Int32Array(tri.length / 3).fill(-1); rgb[nt] = col; }
          nt++;
        };
        for(let k = 0; k < PVI.length; k++){
          let v = PVI[k];
          const last = v < 0;
          if(last) v = -v - 1;
          poly.push(v);
          if(!last) continue;
          const np = poly.length;
          let ok = np >= 3;
          for(let j = 0; ok && j < np; j++) if(!(poly[j] >= 0 && poly[j] < nV)) ok = false;
          if(!ok) badPoly++;
          else {
            let col = allRGB;
            if(byPoly){ const mi = MI[pi]; col = (mi >= 0 && mRGB[mi] !== undefined) ? mRGB[mi] : -1; }
            if(np <= 4){ for(let j = 1; j + 1 < np; j++) push(poly[0], poly[j], poly[j+1], col); }
            else {
              let nx = 0, ny = 0, nz = 0;
              for(let j = 0; j < np; j++){
                const a = 3*poly[j], b = 3*poly[(j+1) % np];
                nx += (pos[a+1] - pos[b+1]) * (pos[a+2] + pos[b+2]);
                ny += (pos[a+2] - pos[b+2]) * (pos[a] + pos[b]);
                nz += (pos[a] - pos[b]) * (pos[a+1] + pos[b+1]);
              }
              const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
              // projection sur le plan orthogonal à l'axe dominant de la normale
              const u = (ax >= ay && ax >= az) ? 1 : (ay >= az ? 2 : 0), w = (u + 1) % 3;
              P2.length = np;
              for(let j = 0; j < np; j++) P2[j] = new THREE.Vector2(pos[3*poly[j] + u], pos[3*poly[j] + w]);
              let faces = null;
              try{ faces = THREE.ShapeUtils.triangulateShape(P2, []); }catch(_e){ faces = null; }
              if(faces && faces.length === np - 2){
                // earcut peut inverser le sens de parcours : on garde celui du polygone
                let cross = 0;
                { const f = faces[0], a = P2[f[0]], b = P2[f[1]], c = P2[f[2]]; cross = (b.x - a.x)*(c.y - a.y) - (b.y - a.y)*(c.x - a.x); }
                let area = 0;
                for(let j = 0; j < np; j++){ const a = P2[j], b = P2[(j+1) % np]; area += a.x*b.y - b.x*a.y; }
                const same = (cross >= 0) === (area >= 0);
                for(const f of faces) same ? push(poly[f[0]], poly[f[1]], poly[f[2]], col) : push(poly[f[0]], poly[f[2]], poly[f[1]], col);
              } else for(let j = 1; j + 1 < np; j++) push(poly[0], poly[j], poly[j+1], col);
            }
          }
          poly.length = 0; pi++;
        }
        nPolyTot += pi;
        if(!nt) continue;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setIndex(new THREE.BufferAttribute(tri.slice(0, 3*nt), 1));
        const pref = mRGB.find(c => c >= 0);
        bodies.push({geo, rgb: rgb ? rgb.slice(0, nt) : null, name: m.name || cleanName(legacy ? g.props[0] : g.props[1]) || file.name.replace(/\.[^.]+$/, ''), prefer: pref});
      }
      done++;
      if((done & 15) === 0){ showSpinner('Import FBX', `${file.name} — mesh ${done}/${meshModels.length}`, done / meshModels.length); await _breathe(); }
    }
    if(badPoly) nasLog('WARN', `Import FBX: ${badPoly} polygon(s) with invalid vertex indices skipped`);
    if(!bodies.length) throw new Error('no usable polygon in this FBX');
    if(nNurbs)   nasLog('WARN', `Import FBX: ${nNurbs} NURBS/patch geometry(ies) skipped — polygon meshes only`);
    if(nDeform)  nasLog('INFO', 'Import FBX: skeleton / skinning ignored — meshes imported in their rest pose');
    // Garde-fou d'échelle, le même que pour glTF (_GLTF_MAX_MM) : l'unité déclarée
    // d'un FBX est souvent fausse (assets de jeu, convertisseurs). Si elle mène
    // hors de la plage navigable de la vue, on garde les unités du fichier telles
    // quelles (1 unité = 1 mm), et on le dit.
    let unitNote = `units ×${+US.toFixed(4)} → mm`;
    if(US !== 1){
      const bb = new THREE.Box3();
      for(const b of bodies){ b.geo.computeBoundingBox(); bb.union(b.geo.boundingBox); }
      const extent = Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z);
      if(extent > _GLTF_MAX_MM){
        for(const b of bodies) b.geo.scale(1/US, 1/US, 1/US);
        nasLog('WARN', `Large FBX model: its declared unit would make it ${(extent/1000).toFixed(0)} m wide — file units kept as millimetres (${(extent/US/1000).toFixed(1)} m).`);
        unitNote = 'file units kept as mm';
      }
    }
    const made = _ioStageBodies(bodies, _noUndo);
    updProps(); updOList(); updStats();
    hideSpinner();
    const ver = doc.version ? (doc.version / 1000).toFixed(1) : '?';
    nasLog('OK', `Import FBX — ${made.length} object(s), ${nPolyTot.toLocaleString('en-US')} polygon(s) from ${file.name} `
      + `(FBX ${ver} ${doc.binary ? 'binary' : 'ASCII'}, ${unitNote}`
      + (upAxis === 2 ? ', Z-up → Y-up' : upAxis === 0 ? ', X-up → Y-up' : '') + ')');
    _csgLog(`✓ FBX imported: ${made.length} object(s)`);
  }catch(err){
    hideSpinner();
    nasLog('ERROR', 'Import FBX: ' + err.message);
    _nasAlert('⚠ Import FBX: ' + err.message);
  }
}

// ============================================================================
// module: step-export.js
// ============================================================================
;
// ══════════════════════════════════════════════════════════════════════════
// step-export.js — module Export STEP (B-Rep analytique, multi-protocole)
//   AP203 CC · AP214 IS · AP242 Ed.1 — ISO 10303-21
//
// Contrat de dépendances externes (vérifié par ESLint no-undef, pas deviné) :
// Ne pas renommer ces identifiants dans le host sans relancer le scan.
//
//   scene, objs, PS                                — scene state
//   THREE                                            — Three.js global
//   nasLog, showSpinner, hideSpinner                 — app-wide helpers
//   makeGeoHD                                        — géométrie haute définition pour export
//   NASSCAD_VERSION                                  — utilisée dans le header STEP
//   _nasDownload                                     — helper de téléchargement partagé
//   _nasAlert                                        — boîte d'alerte (export IGES sans moteur)
//   _csgTree                                          — arbre CSG (pour la détection sphère/plan)
//   _ioBakeGeo, _ioObjColorHex, _ioFacePalette, _ioTriMaterial  — nasscad-io.js
//     (repli local si le module n'est pas chargé : cf. _stepBake / _stepHexOf)
//
//   _BOOSTER_URL                                     — step-import.js (URL de MEDUSA),
//     lu au moment de l'appel, repli http://127.0.0.1:8765 s'il est absent
//
//   [28/10] L'arbre de construction lu à l'import (sous-ensembles, pièces à
//   plusieurs corps, noms et occurrences, cf. _stepExportTree) redevient la
//   structure produit du fichier écrit — par MEDUSA (protocole NSX2) comme par
//   le writer JS de repli.
//
//   [24/09] L'export passe désormais par MEDUSA (POST /stepexport) : le
//   navigateur ne fait plus que cuire les triangles monde et les poster en
//   binaire ; B-Rep, assemblage, couleurs et texte Part 21 sont produits en
//   natif, en parallèle, et reviennent en flux écrit directement sur le disque.
//   Le writer JS ci-dessous (_expSTEPRunJS) reste intact : c'est le repli quand
//   le moteur ne tourne pas ou date d'avant /stepexport. Les deux écrivent le
//   même fichier (vérifié entité par entité et par relecture OCCT).
//   L'import et l'export ne partagent toujours aucun état : seule l'URL du
//   moteur est commune.
// ══════════════════════════════════════════════════════════════════════════
// ── Export STEP — B-Rep analytique — ISO 10303-21 / AP203 · AP214 · AP242
// Merge coplanaire : triangles coplanaires connexes → MANIFOLD_SOLID_BREP (ADVANCED_FACE/PLANE,
// EDGE_CURVE/LINE, VERTEX_POINT partagés). Fallback FACETED_BREP si mesh non-planaire (organique).
// Three.js Y-up → STEP Z-up : cv(x,y,z)=[x,-z,y]. Validé : Autodesk Viewer, FreeCAD.
//
// [AUDIT STEP 18/09] Structure et couleurs refaites d'après la référence
// OCCT 8.0 (STEPCAFControl_Writer + XCAFDoc_ColorTool), relue entité par entité :
//   • assemblage — 1 PRODUCT par corps + NEXT_ASSEMBLY_USAGE_OCCURRENCE, au lieu
//     d'un produit unique avalant tous les solides (les noms de corps étaient perdus) ;
//   • couleurs PAR FACE — OVER_RIDING_STYLED_ITEM sur l'ADVANCED_FACE, comme OCCT ;
//   • transparence — SURFACE_STYLE_RENDERING_WITH_PROPERTIES + SURFACE_STYLE_TRANSPARENT ;
//   • AP203 — appareil de configuration control (CC_DESIGN_*) et couleurs via
//     le schéma SHAPE_APPEARANCE_LAYER_MIM : AP203 n'est plus le protocole sans couleur ;
//   • ISO 10303-21 — chaînes échappées (\X2\ et antislash), lignes repliées à 72
//     caractères (la norme en interdit plus de 256), plus aucune liste vide à virgule.
const STEPFusionModes = {
  EXACT:   { name:'Exact',   tolerance:1e-6, decimals:6 },
  ROBUST:  { name:'Robust',  tolerance:1e-5, decimals:5 },
  FACETED: { name:'Faceted', tolerance:null, decimals:null }
};
// ── Descripteurs de protocoles STEP (Application Protocol) ───────────────
// Tout ce qui distingue AP203/AP214/AP242 est centralisé ici.
// Les entités géométriques (MANIFOLD_SOLID_BREP, ADVANCED_FACE, CLOSED_SHELL,
// SPHERICAL_SURFACE, etc.) sont COMMUNES aux trois protocoles — elles viennent
// du noyau géométrique ISO 10303 Part 42/43/44, normalisé séparément des AP.
//
// AP203 — CONFIG_CONTROL_DESIGN :
//   Compatibilité maximale (SolidWorks, CATIA, AutoCAD, tous lecteurs STEP).
//   [18/09] Le schéma déclaré était la MIM longue de l'édition 2 alors que le
//   fichier ne portait ni l'appareil de configuration control ni les sous-types
//   MECHANICAL_CONTEXT/DESIGN_CONTEXT : il n'était conforme à aucune des deux
//   éditions. On écrit désormais l'édition 1 complète — c'est elle que tous les
//   lecteurs attendent, et c'est ce qu'écrit OCCT pour 'AP203'.
//   Les couleurs passent par le second schéma SHAPE_APPEARANCE_LAYER_MIM.
// AP214 — 10303-214 IS :
//   Standard automobile/mécanique le plus répandu en industrie.
//   COLOUR_RGB + STYLED_ITEM + MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION.
// AP242 Ed.1 — 10303-442 MIM LF :
//   Standard actuel (2014), superset AP203+AP214 + MBD/PMI.
//   Même chaîne couleur que AP214, capacités MBD supplémentaires.
const STEPApVersions = {
  AP203: {
    name:       'AP203',
    label:      'Config Controlled Design',
    schema:     'CONFIG_CONTROL_DESIGN',
    schemaStyle:'SHAPE_APPEARANCE_LAYER_MIM',  // 2e schéma déclaré si le modèle a des couleurs
    appCtxText: 'configuration controlled 3D designs of mechanical parts and assemblies',
    apdStd:     'international standard',
    apdName:    'config_control_design',
    apdYear:    1994,
    ctxProduct: 'MECHANICAL_CONTEXT',
    ctxDefApi:  'DESIGN_CONTEXT',
    ctxDefName: '',
    srcSpec:    true,   // PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE
    ccDesign:   true,   // appareil CC_DESIGN_* (approbation, classement, personne)
    hasColors:  true
  },
  AP214: {
    name:       'AP214',
    label:      'Automotive Design',
    schema:     'AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }',
    schemaStyle:null,
    appCtxText: 'core data for automotive mechanical design processes',
    apdStd:     'international standard',
    apdName:    'automotive_design',
    apdYear:    2000,
    ctxProduct: 'PRODUCT_CONTEXT',
    ctxDefApi:  'PRODUCT_DEFINITION_CONTEXT',
    ctxDefName: 'part definition',
    srcSpec:    false,
    ccDesign:   false,
    hasColors:  true
  },
  AP242: {
    name:       'AP242',
    label:      'Managed Model 3D Eng.',
    schema:     'AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF { 1 0 10303 442 1 1 4 }',
    schemaStyle:null,
    appCtxText: 'Managed model based 3d engineering',
    apdStd:     'international standard',
    apdName:    'ap242_managed_model_based_3d_engineering',
    apdYear:    2013,
    ctxProduct: 'PRODUCT_CONTEXT',
    ctxDefApi:  'PRODUCT_DEFINITION_CONTEXT',
    ctxDefName: 'part definition',
    srcSpec:    false,
    ccDesign:   false,
    hasColors:  true
  }
};
// Au-delà de cette limite, les couleurs par face d'un corps sont abandonnées au
// profit de la seule couleur de corps : un OVER_RIDING_STYLED_ITEM pèse 8 entités
// et un maillage organique multicolore en produirait des centaines de milliers.
const _STEP_MAX_FACE_STYLES = 20000;

// ── ISO 10303-21 clause 7 — écriture des littéraux ────────────────────────
// Chaîne : seul l'ASCII imprimable est autorisé tel quel. L'apostrophe se
// double, l'antislash AUSSI (il ouvre les séquences d'échappement : 'C:\Bac'
// était lu comme un échappement \B invalide et cassait tout le fichier), et
// tout le reste passe en \X2\<UTF-16>\X0\. Les paires de substitution UTF-16
// s'écrivent comme deux unités consécutives dans le même \X2\ — c'est ce que
// lisent OCCT, FreeCAD et les traducteurs commerciaux.
// La chaîne encodée est plafonnée : la norme interdit les lignes de plus de
// 256 caractères et RIEN ne permet de couper une chaîne en deux lignes. Un nom
// de corps de 300 caractères produisait donc une ligne non conforme. 200
// caractères encodés laissent la place au préfixe '#123456 = PRODUCT(' et au
// repli (les deux occurrences du nom sont séparées par une virgule).
// _stepStr.truncated compte les noms rognés, pour le journal d'export.
function _stepStr(s, max){
  max = max || 200;
  s = (s === undefined || s === null) ? '' : String(s);
  let out = '', buf = '', cut = false;
  const flush = () => { if(buf){ out += '\\X2\\' + buf + '\\X0\\'; buf = ''; } };
  for(let i = 0; i < s.length; i++){
    const c = s.charCodeAt(i);
    const ascii = (c >= 32 && c <= 126);
    const len = ascii ? out.length + (buf ? buf.length + 8 : 0) + ((c === 39 || c === 92) ? 2 : 1)
                      : out.length + buf.length + 4 + 8;
    if(len > max){ cut = true; break; }
    if(c === 39){ flush(); out += "''"; }            // ' → ''
    else if(c === 92){ flush(); out += '\\\\'; }      // \ → \\
    else if(ascii){ flush(); out += s[i]; }
    else buf += c.toString(16).toUpperCase().padStart(4, '0');
  }
  // Ne jamais laisser une demi-paire de substitution en fin de chaîne : une
  // coupe pile entre les deux moitiés d'un emoji donnerait un caractère UTF-16
  // invalide au lecteur.
  if(cut && buf.length >= 4){
    const last = parseInt(buf.slice(-4), 16);
    if(last >= 0xD800 && last <= 0xDBFF) buf = buf.slice(0, -4);
  }
  flush();
  if(cut) _stepStr.truncated = (_stepStr.truncated || 0) + 1;
  return out;
}
_stepStr.truncated = 0;
// Réel Part 21 : un point décimal est OBLIGATOIRE. toFixed() suffit pour les
// magnitudes usuelles mais rend '1e+21' au-delà de 1e21 — littéral invalide.
// Les zéros de queue sont retirés : '8.000000' → '8.', ~15 % de fichier en moins.
function _stepReal(v, dec){
  if(!isFinite(v)) v = 0;
  const a = v < 0 ? -v : v;
  if(a !== 0 && (a >= 1e15 || a < 1e-9)){
    const parts = v.toExponential(Math.min(17, (dec || 6) + 3)).split('e');
    let m = parts[0].replace(/(\.\d*?)0+$/, '$1');
    if(m.indexOf('.') < 0) m += '.';
    const e = parts[1];
    return m + 'E' + (e[0] === '-' ? e : '+' + e.replace('+', ''));
  }
  // Coupe des zéros de queue à la main : appelée des millions de fois sur un
  // gros maillage, une expression régulière par coordonnée se paierait cher.
  let s = v.toFixed(dec), e = s.length;
  while(s.charCodeAt(e - 1) === 48) e--;             // 48 = '0'
  if(e < s.length) s = s.slice(0, e);                // le point décimal reste
  return s === '-0.' ? '0.' : s;
}
// Repli de ligne : ISO 10303-21 interdit plus de 256 caractères par ligne, et
// l'usage (OCCT, tous les traducteurs) est de replier autour de 72. Une seule
// CLOSED_SHELL de gros maillage faisait 3000 caractères sur une ligne.
// La coupe ne tombe qu'après une virgule HORS chaîne ('' bascule deux fois,
// l'état reste donc correct).
function _stepFold(s, max){
  max = max || 72;
  if(s.length <= max) return s;
  const out = []; let cur = '', q = false;
  for(let i = 0; i < s.length; i++){
    const c = s[i];
    cur += c;
    if(c === "'") q = !q;
    if(!q && c === ',' && cur.length >= max){ out.push(cur); cur = '  '; }
  }
  if(cur.trim()) out.push(cur);
  return out.join('\n');
}
// ── Sauvegarde STEP avec choix de destination ────────────────────────────
// [FIX] showSaveFilePicker doit être appelé AVANT le calcul B-Rep (dans la
// fenêtre user-gesture ~1s après le clic). Cette fonction se contente d'écrire
// dans un handle déjà obtenu, ou repli _nasDownload si pas de handle.
//
// fileHandle : FileSystemFileHandle obtenu dans doStepExport() pendant le clic.
//   null/undefined → repli download (API absente ou erreur picker).
// [15/11] mime : type du repli de téléchargement (l'export IGES passe par ici aussi).
async function _nasStepSave(suggestedName, blob, fileHandle, mime){
  if(fileHandle?.electronPath){const result=await electronAPI.writeFile(fileHandle.electronPath,new Uint8Array(await blob.arrayBuffer()));if(!result.ok)throw new Error(result.error);return;}
  if(fileHandle){
    try{
      const ws=await fileHandle.createWritable();
      await ws.write(blob);
      await ws.close();
      return; // fichier écrit dans le dossier choisi par l'utilisateur
    }catch(e){
      nasLog('WARN','FileHandle write: '+e.message+' — browser fallback');
    }
  }
  // Repli : download navigateur → dossier Téléchargements par défaut
  return await _nasDownload(suggestedName, blob, mime || 'application/step');
}
// Config globale lue par l'export — modifiable via la modale ou en console.
globalThis._stepExportConfig = globalThis._stepExportConfig || {
  fusionMode:      'ROBUST',  // EXACT | ROBUST | FACETED
  customTolerance: undefined, // override numérique si fourni
  logStats:        true,      // stats d'export en console
  apVersion:       'AP242'    // AP203 | AP214 | AP242
};
// Front-door : expSTEP ouvre la modale d'options ; _expSTEPRun fait l'export.
// [V4.7.1 — 29/09] Export sélectif : la liste des corps (menu Export ▸ Include)
// est retenue le temps que la modale reste ouverte, puis passée à _expSTEPRun.
// null = toute la scène (appel historique sans argument).
let _stepExportList = null;
function _stepListNow(){
  if(!_stepExportList) return undefined;
  return typeof _ioExportList === 'function' ? _ioExportList(_stepExportList) : _stepExportList;
}
function openStepExportModal(list){
  _stepExportList = Array.isArray(list) ? list.slice() : null;
  const m=document.getElementById('step-export-modal');
  if(!m){ const l=_stepListNow(); _stepExportList=null; _expSTEPRun(l); return; } // garde-fou si la modale est absente
  const sc=document.getElementById('step-export-scope');
  if(sc && typeof _expScopeText === 'function') sc.textContent=_expScopeText(_stepExportList);
  const cfg=globalThis._stepExportConfig||{};
  // Fusion mode
  const r=m.querySelector('input[name="stepFusionMode"][value="'+(cfg.fusionMode||'ROBUST')+'"]');
  if(r) r.checked=true;
  // AP version (nouveau)
  const av=m.querySelector('input[name="stepApVersion"][value="'+(cfg.apVersion||'AP242')+'"]');
  if(av) av.checked=true;
  // Custom tolerance + stats
  const t=document.getElementById('step-custom-tol'); if(t) t.value=(cfg.customTolerance!=null?cfg.customTolerance:'');
  const s=document.getElementById('step-show-stats'); if(s) s.checked=cfg.logStats!==false;
  m.style.display='flex';
}
function closeStepExportModal(){ const m=document.getElementById('step-export-modal'); if(m) m.style.display='none'; }
function cancelStepExportModal(){ _stepExportList=null; closeStepExportModal(); }
// [FIX] doStepExport est async : showSaveFilePicker est appelé ICI, immédiatement
// après le clic sur "Exporter" — on est encore dans la fenêtre user-gesture (~1s).
// Le calcul B-Rep dans _expSTEPRun peut durer plusieurs secondes ; si on appelait
// showSaveFilePicker APRÈS le calcul, Chrome lève NotAllowedError et le picker
// n'apparaît jamais. Le handle obtenu est passé à _expSTEPRun via opts.fileHandle.
async function doStepExport(){
  const sel=document.querySelector('input[name="stepFusionMode"]:checked');
  const avSel=document.querySelector('input[name="stepApVersion"]:checked');
  const tEl=document.getElementById('step-custom-tol');
  const tv=(tEl&&tEl.value!=='')?parseFloat(tEl.value):undefined;
  const sEl=document.getElementById('step-show-stats');
  const apVer=avSel?avSel.value:'AP242';
  const _apInfo=STEPApVersions[apVer]||STEPApVersions.AP242;
  // Périmètre figé AU CLIC : la liste ne peut plus changer pendant le picker.
  const list=_stepListNow();
  const baseName=(typeof _ioExportBaseName==='function') ? _ioExportBaseName(list) : 'model';
  if(list && !list.length){ nasLog('WARN','STEP export: the selected bodies are no longer in the scene'); cancelStepExportModal(); return; }
  // ── Picker pendant le geste ──────────────────────────────────────────────
  let fileHandle=null;
  if(window.electronAPI?.isElectron){const selected=await electronAPI.showSaveDialog({defaultPath:baseName+'_'+_apInfo.name+'.stp',filters:[{name:'STEP ('+_apInfo.name+')',extensions:['stp','step']}]});if(!selected){nasLog('INFO','STEP export canceled before calculation');return;}fileHandle={electronPath:selected};}
  if(typeof showSaveFilePicker==='function' && !(window.electronAPI&&window.electronAPI.isElectron)){
    try{
      fileHandle=await showSaveFilePicker({
        suggestedName:baseName+'_'+_apInfo.name+'.stp',
        types:[{
          description:'STEP File (.stp / .step)',
          accept:{'model/step':['.stp','.step'],'application/step':['.stp','.step']}
        }],
        excludeAcceptAllOption:false
      });
    }catch(e){
      if(e.name==='AbortError') return; // utilisateur a annulé → silencieux
      nasLog('WARN','showSaveFilePicker: '+e.message+' — browser fallback');
      // fileHandle reste null → _nasStepSave utilisera _nasDownload
    }
  }
  // ── Config + lancement calcul ────────────────────────────────────────────
  globalThis._stepExportConfig={
    fusionMode:      sel?sel.value:'ROBUST',
    customTolerance: (tv!=null&&isFinite(tv)&&tv>0)?tv:undefined,
    logStats:        sEl?sEl.checked:true,
    apVersion:       apVer
  };
  _stepExportList=null;
  closeStepExportModal();
  _expSTEPRun(list,{fileHandle, baseName});
}
function expSTEP(list){ openStepExportModal(list); }

// ── Géométrie monde d'un corps ────────────────────────────────────────────
// Même cuisson que les exports STL/OBJ/3MF/GLB (nasscad-io.js) : matrice monde,
// et inversion du bouclage quand le déterminant est négatif — un corps mis à
// l'échelle -1 sortait sinon avec ses normales retournées, donc un solide de
// volume négatif pour un lecteur STEP. Repli local si nasscad-io.js est absent.
function _stepBake(so){
  if(typeof _ioBakeGeo === 'function') return _ioBakeGeo(so);
  const g = makeGeoHD(so);
  let M = so.mesh.matrixWorld;
  if(so.type !== 'csg'){
    const _p=new THREE.Vector3(),_q=new THREE.Quaternion(),_s=new THREE.Vector3();
    so.mesh.matrixWorld.decompose(_p,_q,_s);
    M = new THREE.Matrix4().makeRotationFromQuaternion(_q); M.setPosition(_p);
  }
  g.applyMatrix4(M);
  return g;
}
// Couleur de corps 'rrggbb' (sans dièse) — même source que 3MF/GLB/OBJ.
function _stepHexOf(so){
  if(typeof _ioObjColorHex === 'function') return _ioObjColorHex(so);
  const m = Array.isArray(so.mesh.material) ? so.mesh.material[0] : so.mesh.material;
  if(m && m.color) return m.color.getHexString();
  if(typeof so.color === 'string' && /^#?[0-9a-f]{6}/i.test(so.color)) return so.color.replace('#','').slice(0,6).toLowerCase();
  return 'cccccc';
}
// Opacité d'un matériau : 1 si opaque. Un corps en mode trou garde son rouge
// d'interface opaque (sa transparence est un artefact d'affichage).
function _stepAlpha(m, so){
  return (m && m.transparent && typeof m.opacity === 'number' && m.opacity < 1 && !(so && so.isHole))
    ? Math.max(0, Math.min(1, m.opacity)) : 1;
}
// Style par index de matériau : [{hex,a}, …] ou null si le corps est uni.
function _stepFacePalette(so){
  const L = so.mesh && so.mesh.material;
  if(!Array.isArray(L) || L.length < 2) return null;
  const pal = (typeof _ioFacePalette === 'function') ? _ioFacePalette(so) : null;
  if(!pal) return null;
  return pal.map((h, i) => ({hex: String(h).replace('#','').slice(0,6).toLowerCase(), a: _stepAlpha(L[i], so)}));
}

// ── Sphères analytiques d'un objet ────────────────────────────────────────
// Rend [{x,y,z,R,name}] (centre MONDE, repère Three Y-up) si l'objet s'écrit
// en SPHERICAL_SURFACE, sinon null. Factorisé [24/09] : le writer JS et la
// requête MEDUSA prennent exactement la même décision.
//  • sphère à scale uniforme → une sphère ; ellipsoïde → null (tessellation) ;
//  • union CSG de sphères-feuilles DISJOINTES → une sphère par feuille.
//    Cas réel : box-select 25 sphères + Union → 1 objet CSG. Centre =
//    matrixWorld × (p_création − cg). Disjonction re-vérifiée par sphères
//    englobantes : une union OVERLAPPING n'est PAS décomposable en solides
//    séparés → null.
// [19/11] Cylindre primitif à section circulaire → CYLINDRICAL_SURFACE et deux
// plans, exacts (le cylindre partait en facettes alors que la sphère était exacte).
// Rend {x,y,z (centre de la base, monde, Three Y-up), ax,ay,az (axe unitaire),
// R, H, name} ou null : section elliptique (échelle X ≠ Z), géométrie qui n'est
// plus le CylinderGeometry d'origine, trou, échelle dégénérée.
function _stepAnalyticCylinder(so){
  if(!so || so.type !== 'cylinder' || so.isHole || !so.mesh) return null;
  const g = so.mesh.geometry, pr = g && g.parameters;
  if(!g || g.type !== 'CylinderGeometry' || !pr || !(pr.radiusTop > 0) || Math.abs(pr.radiusTop - pr.radiusBottom) > 1e-9 * pr.radiusTop || !(pr.height > 0)) return null;
  if(pr.openEnded || (pr.thetaLength != null && Math.abs(pr.thetaLength - 2 * Math.PI) > 1e-9)) return null;
  so.mesh.updateMatrixWorld(true);
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
  so.mesh.matrixWorld.decompose(p, q, sc);
  const sx = Math.abs(sc.x), sy = Math.abs(sc.y), sz = Math.abs(sc.z);
  if(!(sx > 0 && sy > 0 && sz > 0) || Math.abs(sx - sz) > 1e-6 * Math.max(sx, sz)) return null;
  // Repère sans cisaillement : la matrice reconstruite doit redonner l'originale.
  const M = new THREE.Matrix4().compose(p, q, sc), A = M.elements, B = so.mesh.matrixWorld.elements;
  for(let i = 0; i < 16; i++) if(Math.abs(A[i] - B[i]) > 1e-6 * (1 + Math.abs(B[i]))) return null;
  const ax = new THREE.Vector3(0, 1, 0).applyQuaternion(q).normalize();
  const R = pr.radiusTop * sx, H = pr.height * sy;
  const c = new THREE.Vector3(0, 0, 0).applyMatrix4(so.mesh.matrixWorld);   // CylinderGeometry : centrée
  return {x: c.x - ax.x * H / 2, y: c.y - ax.y * H / 2, z: c.z - ax.z * H / 2, ax: ax.x, ay: ax.y, az: ax.z, R, H, name: so.name};
}
function _stepAnalyticSpheres(so){
  if(so.type==='sphere'){
    const _lg=so.mesh.geometry; _lg.computeBoundingBox(); const _lb=_lg.boundingBox;
    const _sx=Math.abs(so.mesh.scale.x),_sy=Math.abs(so.mesh.scale.y),_sz=Math.abs(so.mesh.scale.z);
    const _W=(_lb.max.x-_lb.min.x)*_sx,_H=(_lb.max.y-_lb.min.y)*_sy,_D=(_lb.max.z-_lb.min.z)*_sz;
    const _mx=Math.max(_W,_H,_D)||1;
    if(Math.abs(_W-_H)/_mx<1e-3 && Math.abs(_H-_D)/_mx<1e-3 && Math.abs(_W-_D)/_mx<1e-3){
      const _wp=new THREE.Vector3(); so.mesh.getWorldPosition(_wp);
      return [{x:_wp.x, y:_wp.y, z:_wp.z, R:_W/2, name:_stepExportName(so)}];
    }
    return null;
  }
  if(so.type==='csg' && typeof _csgTree!=='undefined' && _csgTree.has(so.id)){
    const _nd=_csgTree.get(so.id), _kids=(_nd.children||[]).filter(c=>!c.off);   // [23/10] opérandes désactivés : hors du résultat
    const _allSph = _nd.op==='union' && _kids.length>0 && _kids.every(c=>
      c.type==='sphere' && !c.isHole && !c._csgTree && c.s &&
      Math.abs(Math.abs(c.s[0])-Math.abs(c.s[1]))<1e-6 &&
      Math.abs(Math.abs(c.s[1])-Math.abs(c.s[2]))<1e-6);
    if(!_allSph) return null;
    const _up=new THREE.Vector3(),_uq=new THREE.Quaternion(),_us=new THREE.Vector3();
    so.mesh.matrixWorld.decompose(_up,_uq,_us);
    const _unif = Math.abs(_us.x-_us.y)<1e-6 && Math.abs(_us.y-_us.z)<1e-6;
    if(!_unif) return null;
    const _hasCg = Array.isArray(_nd.cg);
    const _cg = _hasCg ? new THREE.Vector3(_nd.cg[0],_nd.cg[1],_nd.cg[2]) : null;
    const _S=_kids.map(c=>{
      const _wc = _hasCg
        ? new THREE.Vector3(c.p[0]-_cg.x,c.p[1]-_cg.y,c.p[2]-_cg.z).applyMatrix4(so.mesh.matrixWorld)
        : new THREE.Vector3(c.p[0],c.p[1],c.p[2]); // legacy (pré-cg) : p déjà en monde
      return {wc:_wc, R:(PS/2)*Math.abs(c.s[0])*(_hasCg?_us.x:1)};
    });
    for(let i=0;i<_S.length;i++)for(let j=i+1;j<_S.length;j++){
      if(_S[i].wc.distanceTo(_S[j].wc) < _S[i].R+_S[j].R-1e-4) return null;
    }
    return _S.map((s,k)=>({x:s.wc.x, y:s.wc.y, z:s.wc.z, R:s.R, name:so.name+'_'+(k+1)}));
  }
  return null;
}

// ── Paramètres communs aux deux writers ───────────────────────────────────
// [18/09] Le mode de fusion ne servait qu'à peupler le libellé du spinner :
// EXACT, ROBUST et FACETED rendaient trois fichiers identiques au octet près,
// et la tolérance personnalisée de la modale n'était lue par personne.
//   • decimals → quantification des sommets ET des plans dans le merge
//     coplanaire : c'est la tolérance de fusion, celle que le mode promet ;
//   • FACETED  → plus de merge du tout, une face par triangle ;
//   • tolerance → UNCERTAINTY_MEASURE_WITH_UNIT du contexte géométrique,
//     au lieu d'un 0.001 mm figé sans rapport avec le calcul.
// Les coordonnées, elles, restent écrites à 6 décimales quel que soit le mode.
function _stepExportParams(){
  const _cfg=globalThis._stepExportConfig||{};
  const mode=_cfg.fusionMode||'ROBUST';
  const mInfo=STEPFusionModes[mode]||STEPFusionModes.ROBUST;
  const apVersion=_cfg.apVersion||'AP242';
  const apInfo=STEPApVersions[apVersion]||STEPApVersions.AP242;
  const custom=(_cfg.customTolerance!=null && isFinite(_cfg.customTolerance) && _cfg.customTolerance>0);
  const tol = custom ? _cfg.customTolerance : (mInfo.tolerance!=null ? mInfo.tolerance : 1e-5);
  const keyDec = custom
    ? Math.max(1, Math.min(9, Math.round(-Math.log10(_cfg.customTolerance))))
    : (mInfo.decimals!=null ? mInfo.decimals : 6);
  return {cfg:_cfg, mode, mInfo, apInfo, tol, keyDec};
}

// ══════════════════════════════════════════════════════════════════════════
// [24/09] EXPORT VIA MEDUSA — POST /stepexport (protocole NSX1)
// ══════════════════════════════════════════════════════════════════════════
// Porte d'entrée unique, même contrat qu'avant : Promise résolue avec le texte
// si opts.returnText, sinon undefined après écriture du fichier.
// Choix du chemin :
//   • MEDUSA joignable et /ping annonce "stepexport" → export natif ;
//   • sinon (moteur absent, binaire antérieur au 24/09) → writer JS, avec une
//     ligne de journal qui dit pourquoi ;
//   • MEDUSA refuse la requête AVANT le flux (HTTP d'erreur) → writer JS aussi ;
//   • le flux casse EN COURS de route → erreur franche, pas de repli : le
//     fichier cible n'a pas été touché (écriture annulée), et relancer le
//     writer JS sur un modèle qui a justement demandé le moteur ne ferait que
//     figer l'onglet.
async function _expSTEPRun(objList, opts){
  opts = opts || {};
  const avail = await _stepMedusaProbe();
  if(avail.ok){
    try{
      return await _expSTEPRunMedusa(objList, opts, avail);
    }catch(e){
      if(!e || !e.preStream){
        if(!opts.silent) hideSpinner();
        nasLog('ERROR','STEP export via MEDUSA interrupted: '+(e&&e.message||e)+' — no file written');
        if(opts.returnText) throw e;
        return undefined;
      }
      nasLog('WARN','MEDUSA refused the STEP export ('+e.message+') — using the in-browser writer');
    }
  }else if(!opts.silent){
    nasLog('INFO','STEP export: '+avail.why+' — using the in-browser writer (slower on large models)');
  }
  return _expSTEPRunJS(objList, opts);
}

const _STEP_MEDUSA_URL = () => (typeof _BOOSTER_URL !== 'undefined' ? _BOOSTER_URL : 'http://127.0.0.1:8765');

// Une seule sonde /ping : joignabilité ET capacité. 2 s comme _medusaProbe
// (host) — la boucle de MEDUSA est série, un moteur occupé répond en retard ;
// un moteur absent, lui, refuse la connexion immédiatement en loopback.
async function _stepMedusaProbe(){
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2000);
  try{
    const res = await fetch(`${_STEP_MEDUSA_URL()}/ping`, (typeof _nasPingInit === 'function') ? _nasPingInit(ctrl.signal) : { signal: ctrl.signal });
    if(!res.ok) return {ok:false, why:'MEDUSA answered HTTP '+res.status};
    const j = await res.json();
    // [15/11] iges : export IGES natif (POST /igesexport), annoncé à part.
    if(j && j.stepexport === true) return {ok:true, stepload: j.stepload === true, tree: j.stepexporttree === true,
                                           iges: j.igesexport === true, cyl: j.stepcylinder === true, version: j.version || '?'};
    return {ok:false, why:'this MEDUSA build ('+(j&&j.version||'?')+') predates native STEP export'};
  }catch(e){
    return {ok:false, why:'MEDUSA is not running'};
  }finally{ clearTimeout(timer); }
}

// ── [24/09] Corps importés : réécriture du B-Rep EXACT d'origine ─────────
// Un corps importé par MEDUSA porte _medusaRef (cf. _stepExactRef dans
// step-import.js). Tant que sa géométrie est celle de l'import (empreinte
// identique : mêmes nombres de sommets et d'indices, même hash du contenu),
// on envoie la référence et sa transformation : MEDUSA réécrit le B-Rep
// d'origine, instancié, au lieu du maillage — la taille et la précision du
// fichier source. Sinon (booléenne, réparation, transformation cuite,
// édition), maillage.
function _stepExactUsable(so){
  const R = so && so._medusaRef, g = so && so.mesh && so.mesh.geometry;
  if(!R || !R.ref || !R.fp || !g || !g.attributes || !g.attributes.position) return false;
  if(typeof _stepGeoFingerprint !== 'function') return false;       // step-import.js absent
  if(g.attributes.position.count !== R.fp.n || (g.index ? g.index.count : 0) !== R.fp.i) return false;
  const now = _stepGeoFingerprint(g);
  return !!now && now.h === R.fp.h;
}

// [24/09, soir] Avant l'export : quels corps partent en B-Rep exact, et MEDUSA
// en tient-il encore le B-Rep ? Un fichier déjà importé ressort du cache du
// navigateur sans passer par MEDUSA, et MEDUSA a pu redémarrer depuis
// l'import : dans les deux cas le B-Rep n'est plus en mémoire. On demande donc
// au moteur ce qu'il tient (GET /stepheld) et on lui renvoie chaque fichier
// qui manque (POST /stepload) — une relecture SANS maillage, sous la même
// empreinte, qui rend aux mêmes références les mêmes pièces (le moteur vérifie
// la signature de chacune). Rend l'ensemble des objets à envoyer en exact.
async function _stepExactPrepare(list, avail, opts, P){
  const usable = new Set();
  let changed = 0, unloaded = 0;
  const byTag = new Map();                 // étiquette → {src, objs}
  for(const so of list){
    if(!so || !so._medusaRef) continue;
    if(/^w/.test(String(so._medusaRef.ref))) continue;   // [24/11] importé sans MEDUSA : maillage pour lui
    if(!_stepExactUsable(so)){ changed++; continue; }
    usable.add(so);
    const R = so._medusaRef, tag = String(R.ref).split(':')[0];
    if(!/^h[0-9a-f]{32}$/.test(tag)) continue;        // étiquette de session : rien à recharger
    let e = byTag.get(tag);
    if(!e) byTag.set(tag, e = {src: null, objs: []});
    e.objs.push(so);
    // Le fichier source, rangé par step-import.js (_stepExactSources).
    const src = R.src || (typeof _stepExactSources !== 'undefined' && _stepExactSources ? _stepExactSources.get(tag) : null);
    if(!e.src && src && typeof src.slice === 'function') e.src = src;
  }
  if(!byTag.size || !avail || !avail.stepload) return {usable, changed, unloaded};
  let held = null;
  try{
    const r = await fetch(`${_STEP_MEDUSA_URL()}/stepheld`);
    if(r.ok) held = new Set(((await r.json()) || {}).tags || []);
  }catch(_){ /* moteur injoignable : l'export lui-même le dira */ }
  if(!held) return {usable, changed, unloaded};
  for(const [tag, e] of byTag){
    if(held.has(tag)) continue;
    const drop = (why) => {
      unloaded += e.objs.length;
      for(const so of e.objs) usable.delete(so);
      nasLog('WARN', (P.what || 'STEP export')+': '+e.objs.length+' imported body(ies) '+why+' — written from their mesh');
    };
    if(!e.src){ drop('are no longer held by MEDUSA and their source file is not available to reload them'); continue; }
    const name = e.src.name || 'the source file';
    if(!opts.silent) showSpinner(P.title || ('Export STEP '+P.apInfo.name), 'MEDUSA — reloading the exact B-Rep of '+name+
      ' ('+(e.src.size/1048576).toFixed(1)+' MB)…', 'indeterminate');
    const t0 = performance.now();
    try{
      // Blob sans type : pas d'en-tête Content-Type, donc requête CORS simple
      // (pas de pré-vol), comme l'import ; le fichier est lu depuis le disque.
      const r = await fetch(`${_STEP_MEDUSA_URL()}/stepload?tag=${tag.slice(1)}`,
        { method: 'POST', body: (e.src.size>64*1048576 && window.electronAPI?.prepareStepFile ? await electronAPI.prepareStepFile(e.src) : null) || e.src.slice(0, e.src.size, '') });
      let j = null;
      try{ j = await r.json(); }catch(_){ /* corps illisible : on garde le statut */ }
      if(!r.ok || !j || !j.success) throw new Error((j && j.error) || ('HTTP '+r.status));
      nasLog('OK', (P.what || 'STEP export')+': exact B-Rep of '+name+' reloaded into MEDUSA — '+j.parts+' part(s) in '+
        ((performance.now() - t0)/1000).toFixed(1)+' s');
    }catch(err){
      drop('of '+name+' could not be reloaded into MEDUSA ('+((err && err.message) || err)+')');
    }
  }
  return {usable, changed, unloaded};
}
// Repère du FICHIER importé (mm, Z-up) → repère de SORTIE STEP, matrice 3x4
// en lignes : M = CV · W · T(off) · YUP. YUP est la bascule de l'import
// (x, z, -y), T le centrage global de l'import, W la matrice monde actuelle
// de l'objet (déplacements, rotations, échelle), CV la bascule de l'export
// (x, -z, y). Un miroir ou une échelle non uniforme sont refusés par MEDUSA,
// qui renvoie alors le corps au maillage.
function _stepExactMatrix(so){
  const R = so._medusaRef;
  const YUP = new THREE.Matrix4().set(1,0,0,0, 0,0,1,0, 0,-1,0,0, 0,0,0,1);
  const T   = new THREE.Matrix4().makeTranslation(R.off[0], R.off[1], R.off[2]);
  const CV  = new THREE.Matrix4().set(1,0,0,0, 0,0,-1,0, 0,1,0,0, 0,0,0,1);
  const M = CV.multiply(so.mesh.matrixWorld.clone()).multiply(T).multiply(YUP);
  const e = M.elements;                    // colonnes
  return [e[0], e[4], e[8], e[12],  e[1], e[5], e[9], e[13],  e[2], e[6], e[10], e[14]];
}

// ═════════════════════════════════════════════════════════════════════
// [24/11 — Nass] EXPORT STEP EXACT DANS LE NAVIGATEUR (sans MEDUSA).
// Noyau du Worker (sérialisé par toString) et des tests Node : relit le fichier
// source avec OpenCascade.js, retrouve le B-Rep de chaque corps importé, et rend
// les entités STEP de sa géométrie, prêtes à être greffées par step-export.js
// (même principe que planExact de MEDUSA).
//   · Appariement corps ↔ forme : un corps d'occt-import-js n'a pas d'identifiant
//     stable ; on le retrouve par son aire et le centre de gravité de sa peau (dans
//     le repère du fichier), invariants par déplacement — calculés UNE fois par
//     forme partagée (TShape), puis placés par la localisation de chaque instance.
//     Solides, coques et faces d'abord, composés ensuite (un corps peut réunir les
//     solides d'une pièce). Pas de candidat sûr = le corps reste en maillage.
//   · Prototypes : chaque forme partagée est écrite UNE fois par STEPControl_Writer,
//     sans localisation ; ses entités sont ensuite recopiées pour chaque instance,
//     points et directions déplacés en JS (déplacement rigide : rien d'autre ne
//     porte de coordonnées une fois les p-curves retirées). Une échelle ≠ 1 passe par
//     l'écrivain, forme transformée (BRepBuilderAPI_Transform, copie).
//   · Pas de p-curves : SURFACE_CURVE / SEAM_CURVE remplacées par leur courbe 3D
//     (MEDUSA : write.surfacecurve.mode = 0 ; Interface_Static n'est pas utilisable
//     dans cette build — ses chaînes C ne sont pas liées).
//   · Couleurs de faces d'origine (XCAF, comme MEDUSA) : lues sur le prototype, sans
//     localisation (c'est là qu'XCAF les range), dans l'ordre de TopExp ; rattachées
//     aux ADVANCED_FACE écrites par l'ordre de leur coque — ordre vérifié face par
//     face sur le type de surface, sinon le prototype garde la seule couleur de corps.
//   · [24/11, étape 2] Booléennes exactes : un corps issu d'un CSG NASSCAD (arbre
//     _csgTree) est rejoué en B-Rep — primitives (boîte, sphère, cylindre, cône,
//     polyèdres), corps importés (B-Rep source) et sous-arbres, fusion / coupe /
//     intersection d'OCCT. Le résultat n'est retenu que s'il redonne le maillage
//     affiché (aire de peau à 3 %, centre à 1 % de la diagonale) ; sinon maillage.
// Pas encore porté de MEDUSA : restoreSpindleTori (tores fuseaux, rares).
// ═════════════════════════════════════════════════════════════════════
function _stepExactCore(oc, files, targets, csgJobs, post, igesJob){
  const TA = oc.TopAbs_ShapeEnum;
  post = post || (() => {});
  csgJobs = csgJobs || [];
  const ID = new oc.TopLoc_Location_1();
  const trsfOf = (s) => {                     // localisation cumulée → matrice 3x4 (lignes)
    const t = s.Location_1().Transformation();
    const m = []; for (let r = 1; r <= 3; r++) for (let c = 1; c <= 4; c++) m.push(t.Value(r, c));
    return m;
  };
  const mul = (A, B) => {                     // A·B, matrices 3x4 affines
    const o = new Array(12);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++)
      o[r * 4 + c] = A[r * 4] * B[c] + A[r * 4 + 1] * B[4 + c] + A[r * 4 + 2] * B[8 + c] + (c === 3 ? A[r * 4 + 3] : 0);
    return o;
  };
  const app = (m, p) => [m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3], m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7], m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11]];
  // ── Prototypes (une entrée par TShape + orientation), tous fichiers ──
  const protos = [];
  const buckets = new Map();
  const protoOf = (s, ct) => {
    const loc0 = s.Located(ID);
    const key = loc0.HashCode(2147483647) + ':' + loc0.Orientation_1();
    let b = buckets.get(key); if (!b) buckets.set(key, b = []);
    for (const p of b) if (p.s.IsPartner(loc0) && p.s.Orientation_1() === loc0.Orientation_1()) return p;
    const p = { s: loc0, idx: protos.length, ct };
    b.push(p); protos.push(p); return p;
  };
  const props = (p) => {                       // aire + centre de la peau, repère du prototype
    if (p.ar !== undefined) return;
    try {
      const g = new oc.GProp_GProps_1(); oc.BRepGProp.SurfaceProperties_2(p.s, g, 1e-3, false);
      p.ar = g.Mass(); const c = g.CentreOfMass(); p.cg = [c.X(), c.Y(), c.Z()]; g.delete();
    } catch (_) { p.ar = -1; }
  };
  const leafKinds = new Set([TA.TopAbs_SOLID, TA.TopAbs_SHELL, TA.TopAbs_FACE]);
  // ── Un fichier source : relu une fois, candidats placés ──────────────
  const srcs = new Map();
  const loadSrc = (f) => {
  oc.FS.writeFile('/xin.stp', f.bytes);
  // Lecture XCAF (couleurs) ; la forme est celle du lecteur STEP interne. Repli :
  // lecteur STEP seul, sans couleur de face.
  let top = null, colorTool = null;
  try {
    const doc = new oc.TDocStd_Document(new oc.TCollection_ExtendedString_12(new oc.TCollection_AsciiString_2('MDTV-XCAF')));
    const hd = new oc.Handle_TDocStd_Document_2(doc);
    const cr = new oc.STEPCAFControl_Reader_1();
    cr.SetColorMode(true); cr.SetNameMode(false); cr.SetLayerMode(false);
    if (cr.ReadFile('/xin.stp') === oc.IFSelect_ReturnStatus.IFSelect_RetDone && cr.Transfer_1(hd)) {
      top = cr.Reader().OneShape();
      colorTool = oc.XCAFDoc_DocumentTool.ColorTool(doc.Main()).get();
    }
  } catch (_) { top = null; colorTool = null; }
  if (!top || top.IsNull()) {
    const rd = new oc.STEPControl_Reader_1();
    const st = rd.ReadFile('/xin.stp');
    if (st !== oc.IFSelect_ReturnStatus.IFSelect_RetDone) { try { oc.FS.unlink('/xin.stp'); } catch (_) {} throw new Error('source file not readable by OCCT'); }
    rd.TransferRoots();
    top = rd.OneShape();
  }
  try { oc.FS.unlink('/xin.stp'); } catch (_) {}
  const cands = [];
  const walk = (s) => {
    const t = s.ShapeType();
    if (t === TA.TopAbs_COMPOUND || t === TA.TopAbs_COMPSOLID) {
      const c = { comp: true, s, pieces: [] };
      const it = new oc.TopoDS_Iterator_2(s, true, true);
      const kids = [];
      while (it.More()) { kids.push(it.Value()); it.Next(); }
      it.delete();
      cands.push(c);
      for (const k of kids) { const r = walk(k); if (r) for (const p of r) c.pieces.push(p); }
      return c.pieces;
    }
    if (!leafKinds.has(t)) return [];
    const piece = { proto: protoOf(s, colorTool), m: trsfOf(s), t };
    cands.push({ comp: false, pieces: [piece] });
    return [piece];
  };
  walk(top);
  return { cands, used: new Set() };
  };
  for (const f of files) { srcs.set(f.tag, loadSrc(f)); f.bytes = null; post('source re-read', 0.3); }
  const candProps = (c) => {                   // aire et centre de gravité, repère du fichier
    if (c.ar !== undefined) return;
    let A = 0, cx = 0, cy = 0, cz = 0;
    for (const p of c.pieces) {
      props(p.proto); if (!(p.proto.ar > 0)) { c.ar = -1; return; }
      const g = app(p.m, p.proto.cg); A += p.proto.ar; cx += g[0] * p.proto.ar; cy += g[1] * p.proto.ar; cz += g[2] * p.proto.ar;
    }
    c.ar = A; c.cg = A > 0 ? [cx / A, cy / A, cz / A] : null;
  };
  post(protos.length + ' distinct shape(s)', 0.4);
  // ── Appariement : la forme du fichier `src` qui redonne la cible T ─────
  const findShape = (src, T, noMark) => {
    if (!src) return { fail: 'source file not available' };
    const cands = src.cands, used = src.used;
    const d = Math.hypot(T.bb[3] - T.bb[0], T.bb[4] - T.bb[1], T.bb[5] - T.bb[2]);
    const tolC = Math.max(1e-3, 0.01 * d);     // centre de la peau : 1 % de la diagonale
    let best = null, bestS = Infinity, second = Infinity;
    for (const pass of [false, true]) {
      for (const c of cands) {
        if (c.comp !== pass || !c.pieces.length) continue;
        candProps(c); if (!(c.ar > 0) || !c.cg) continue;
        const ae = Math.abs(c.ar - T.area) / c.ar;
        if (ae > 0.03) continue;
        const ce = Math.hypot(c.cg[0] - T.cg[0], c.cg[1] - T.cg[1], c.cg[2] - T.cg[2]);
        if (ce > tolC) continue;
        const s = ae / 0.03 + ce / tolC;
        if (s < bestS) { second = bestS; bestS = s; best = c; } else if (s < second) second = s;
      }
      if (best) break;
    }
    // [25/11] Petit corps courbe à maillage grossier : la corde du maillage retire plus
    // de 3 % à l'aire (Rocky_House : solides de 3 faces, 51,4 mm² exacts, 49,8 mm²
    // maillés). Dernière passe, aire à 10 % mais centre de la peau à 0,5 % de la
    // diagonale, et retenue seulement si aucun autre candidat ne s'en approche.
    if (!best) {
      const tolT = Math.max(1e-3, 0.005 * d), hits = [];
      for (const c of cands) {
        if (!c.pieces.length) continue;
        candProps(c); if (!(c.ar > 0) || !c.cg) continue;
        if (c.ar < T.area) continue;            // la corde ne peut que retirer de l'aire
        const ae = (c.ar - T.area) / c.ar; if (ae > 0.10) continue;
        const ce = Math.hypot(c.cg[0] - T.cg[0], c.cg[1] - T.cg[1], c.cg[2] - T.cg[2]);
        if (ce > tolC) continue;
        hits.push({ c, ce });
      }
      // Un seul candidat pour cette place (un solide et son composé d'une seule pièce comptent pour un).
      const solo = hits.filter(h => !h.c.comp);
      const pick = solo.length === 1 ? solo[0] : (solo.length === 0 && hits.length === 1 ? hits[0] : null);
      if (pick && pick.ce <= tolT) best = pick.c;
    }
    if (!best) return { fail: 'no matching shape in the source file' };
    if (noMark) return { c: best };
    if (used.has(best)) return { fail: 'two bodies match the same shape' };
    used.add(best);
    return { c: best };
  };
  const matches = targets.map((T) => Object.assign({ T }, findShape(srcs.get(T.tag), T)));
  post('bodies matched', 0.5);
  // ── Écriture des prototypes ──────────────────────────────────────────
  const rigid = (m) => {                       // 0 : refusé ; 1 : déplacement ; 2 : similitude (échelle)
    const c0 = [m[0], m[4], m[8]], c1 = [m[1], m[5], m[9]], c2 = [m[2], m[6], m[10]];
    const n0 = Math.hypot(...c0), n1 = Math.hypot(...c1), n2 = Math.hypot(...c2);
    const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], e = 1e-6;
    if (!(det > 0) || Math.abs(n1 - n0) > e * n0 || Math.abs(n2 - n0) > e * n0
        || Math.abs(dot(c0, c1)) > e * n0 * n0 || Math.abs(dot(c0, c2)) > e * n0 * n0 || Math.abs(dot(c1, c2)) > e * n0 * n0) return 0;
    return Math.abs(n0 - 1) <= 1e-9 ? 1 : 2;
  };
  // Couleur propre de chaque face d'un prototype (ordre TopExp), sRGB '#rrggbb' ou null.
  // Valeurs du fichier telles quelles : cette build d'OCCT ne convertit pas sRGB → linéaire
  // à la lecture (vérifié : COLOUR_RGB 0.5 → Red() 0.5, fichiers OCCT et NASSCAD).
  const lin2s = (c) => Math.max(0, Math.min(1, c));
  const CT = oc.XCAFDoc_ColorType;
  const STYP = {};
  { const G = oc.GeomAbs_SurfaceType;
    STYP[G.GeomAbs_Plane.value] = /^PLANE\(/; STYP[G.GeomAbs_Cylinder.value] = /^CYLINDRICAL_SURFACE\(/;
    STYP[G.GeomAbs_Cone.value] = /^CONICAL_SURFACE\(/; STYP[G.GeomAbs_Sphere.value] = /^SPHERICAL_SURFACE\(/;
    STYP[G.GeomAbs_Torus.value] = /^(DEGENERATE_)?TOROIDAL_SURFACE\(|^SURFACE_OF_REVOLUTION\(/;
    STYP[G.GeomAbs_BezierSurface.value] = /B_SPLINE_SURFACE|BEZIER_SURFACE/; STYP[G.GeomAbs_BSplineSurface.value] = /B_SPLINE_SURFACE/;
    STYP[G.GeomAbs_SurfaceOfRevolution.value] = /^SURFACE_OF_REVOLUTION\(/; STYP[G.GeomAbs_SurfaceOfExtrusion.value] = /^SURFACE_OF_LINEAR_EXTRUSION\(/;
    STYP[G.GeomAbs_OffsetSurface.value] = /^OFFSET_SURFACE\(/; }
  const faceInfo = (shape, ctool) => {
    const out = [];
    const fx = new oc.TopExp_Explorer_2(shape, TA.TopAbs_FACE, TA.TopAbs_SHAPE);
    while (fx.More()) {
      const f = fx.Current();
      let hex = null;
      if (ctool) for (const t of [CT.XCAFDoc_ColorSurf, CT.XCAFDoc_ColorGen]) {
        try { const c = new oc.Quantity_Color_1(); const ok = ctool.GetColor_7(f, t, c);
          if (ok) { hex = '#' + [c.Red(), c.Green(), c.Blue()].map(v => Math.round(lin2s(v) * 255).toString(16).padStart(2, '0')).join(''); }
          c.delete(); if (ok) break; } catch (_) {}
      }
      let ty = -1;
      try { const a = new oc.BRepAdaptor_Surface_2(oc.TopoDS.Face_1(f), true); ty = a.GetType().value; a.delete(); } catch (_) {}
      out.push({ hex, ty });
      fx.Next();
    }
    fx.delete();
    return out;
  };
  const writeShapes = (shapes) => {
    const wr = new oc.STEPControl_Writer_1();
    let n = 0;
    for (const s of shapes) {
      const mode = s.ShapeType() === TA.TopAbs_SOLID ? oc.STEPControl_StepModelType.STEPControl_ManifoldSolidBrep
                                                      : oc.STEPControl_StepModelType.STEPControl_ShellBasedSurfaceModel;
      if (wr.Transfer(s, mode, true) === oc.IFSelect_ReturnStatus.IFSelect_RetDone) n++;
    }
    if (!n) { wr.delete(); return null; }
    wr.Write('/xout.stp'); wr.delete();
    const txt = oc.FS.readFile('/xout.stp', { encoding: 'utf8' });
    try { oc.FS.unlink('/xout.stp'); } catch (_) {}
    return _stepExactSpindle(oc, _stepExactExtract(txt), shapes);
  };
  const out = [], xs = new Map();
  const volOf = (sh) => { try { const g = new oc.GProp_GProps_1(); oc.BRepGProp.VolumeProperties_2(sh, g, 1e-6, false, false);   /* adaptatif : B-splines (opérandes déformés) */ const v = g.Mass(); g.delete(); return v; } catch (_) { return -1; } };
  // Fichier STEP minimal autour d'une extraction (mêmes entités que celles greffées), relu par OCCT.
  const rereadVol = (x) => {
    const L = ['#1=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));', '#2=(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.));',
      '#3=(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT());', "#4=UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-07),#1,'distance_accuracy_value','');",
      "#5=(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#4)) GLOBAL_UNIT_ASSIGNED_CONTEXT((#1,#2,#3)) REPRESENTATION_CONTEXT('',''));",
      "#6=APPLICATION_CONTEXT('automotive design');", "#7=PRODUCT_CONTEXT('',#6,'mechanical');", "#8=PRODUCT_DEFINITION_CONTEXT('part definition',#6,'design');",
      "#9=PRODUCT('p','p','',(#7));", "#10=PRODUCT_DEFINITION_FORMATION('','',#9);", "#11=PRODUCT_DEFINITION('design','',#10,#8);", "#12=PRODUCT_DEFINITION_SHAPE('','',#11);"];
    let id = 12; const P = _stepExactPlace(x, null, () => ++id, (v) => { let t = String(+(+v).toPrecision(15)); if (t.indexOf('.') < 0) t = t.replace(/^(-?\d+)/, '$1.'); return t.replace('e', 'E'); });
    for (const [nid, t] of P.lines) L.push('#' + nid + '=' + t + ';');
    L.push('#' + (++id) + '=' + x.rep + "('',(" + P.roots.map(r => '#' + r).join(',') + '),#5);', '#' + (id + 1) + '=SHAPE_DEFINITION_REPRESENTATION(#12,#' + id + ');');
    oc.FS.writeFile('/xchk.stp', ["ISO-10303-21;", "HEADER;", "FILE_DESCRIPTION((''),'2;1');", "FILE_NAME('','',(''),(''),'','','');",
      "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));", "ENDSEC;", "DATA;", ...L, "ENDSEC;", "END-ISO-10303-21;", ""].join('\n'));
    try {
      const rd = new oc.STEPControl_Reader_1();
      if (rd.ReadFile('/xchk.stp') !== oc.IFSelect_ReturnStatus.IFSelect_RetDone) return -1;
      rd.TransferRoots(); const v = volOf(rd.OneShape()); rd.delete(); return v;
    } catch (_) { return -1; } finally { try { oc.FS.unlink('/xchk.stp'); } catch (_) {} }
  };
  // Couleur de chaque face (ordre TopExp des pièces) d'après le maillage coloré :
  // fc = { c: centres des triangles, n: normales, ci: indice de couleur, pal: '#rrggbb' }.
  // [24/11] Corps importés : ce qu'on écrit doit se relire avec le volume de la forme
  // tenue. Sinon (face sur surface fermée à une seule boucle : sphère, tore coupés),
  // faces coupées en deux comme pour les CSG, couleurs suivies face par face ; et si
  // ça ne suffit pas, le corps part en maillage plutôt que faux.
  const isSolidish = (s) => { const ex = new oc.TopExp_Explorer_2(s, TA.TopAbs_SOLID, TA.TopAbs_SHAPE); const r = ex.More(); ex.delete(); return r; };
  const readsBack = (x, s) => { if (!isSolidish(s)) return true; const v0 = volOf(s), v1 = rereadVol(x); return v1 > 0 && Math.abs(v1 - v0) <= 1e-3 * Math.abs(v0) + 1e-9; };   // 1e-3 : relecture d'OCCT à 1,5e-4 près sur des B-splines saines (Rocky_House)
  const divided = (s) => { try { const dv = new oc.ShapeUpgrade_ShapeDivideClosed(s); dv.SetNbSplitPoints(1); if (!dv.Perform(true)) { dv.delete(); return null; }
    return { s: dv.Result(), ctx: dv.GetContext().get(), dv }; } catch (_) { return null; } };
  // Couleurs d'origine (ordre TopExp de s) reportées sur les faces de la forme coupée.
  const remapCols = (s, d, fi) => {
    const pairs = [];
    let i = 0; const fx = new oc.TopExp_Explorer_2(s, TA.TopAbs_FACE, TA.TopAbs_SHAPE);
    while (fx.More()) { const v = d.ctx.Value(fx.Current()); const ex = new oc.TopExp_Explorer_2(v, TA.TopAbs_FACE, TA.TopAbs_SHAPE);
      while (ex.More()) { pairs.push([ex.Current(), i]); ex.Next(); } ex.delete(); i++; fx.Next(); }
    fx.delete();
    const out = []; const nx = new oc.TopExp_Explorer_2(d.s, TA.TopAbs_FACE, TA.TopAbs_SHAPE);
    while (nx.More()) { const f = nx.Current(); const hit = pairs.find(p => p[0].IsSame(f)); if (!hit) { nx.delete(); return null; }
      let ty = -1; try { const a = new oc.BRepAdaptor_Surface_2(oc.TopoDS.Face_1(f), true); ty = a.GetType().value; a.delete(); } catch (_) {}
      out.push({ hex: fi[hit[1]].hex, ty }); nx.Next(); }
    nx.delete();
    return out;
  };
  const setCols = (x, fi) => {
    if (!fi || !fi.some(f => f.hex)) return;
    if (x.nshell === 1 && x.faces.length === fi.length && x.faces.every((fid, i) => { const re = STYP[fi[i].ty]; return !re || re.test(x.surf[i] || ''); }))
      x.fcol = fi.map(f => f.hex);
    else x.fcolLost = true;
  };
  let nDivided = 0, nUnreadable = 0;
  let done = 0;
  for (const mt of matches) {
    const T = mt.T;
    if (mt.fail) { out.push({ k: T.k, fail: mt.fail }); continue; }
    const kind = rigid(T.m);
    if (!kind) { out.push({ k: T.k, fail: 'mirrored or non-uniformly scaled' }); continue; }
    const items = [];                          // [{proto extract, m}] ou extraction directe
    let fail = null;
    if (kind === 1) {
      for (const p of mt.c.pieces) {
        const P = p.proto;
        if (P.x === undefined) {
          P.x = writeShapes([P.s]);
          // Couleurs de faces : seulement si l'ordre des faces écrites est celui de
          // TopExp, vérifié sur le type de surface de chacune ; une seule coque (l'ordre
          // des coques, extérieure puis vides, pourrait différer de TopExp).
          const fi = P.ct ? faceInfo(P.s, P.ct) : null;
          if (P.x && !readsBack(P.x, P.s)) {
            const d = divided(P.s), x2 = d ? writeShapes([d.s]) : null;
            if (x2 && readsBack(x2, d.s)) {
              if (fi && fi.some(f => f.hex)) { const f2 = remapCols(P.s, d, fi); if (f2) setCols(x2, f2); else x2.fcolLost = true; }
              P.x = x2; nDivided++;
            } else { P.x = null; P.unread = true; nUnreadable++; }
          } else if (P.x) setCols(P.x, fi);
        }
        if (P.unread) { fail = 'exact body does not read back identically'; break; }
        if (!P.x || P.x.planar2d) { fail = 'OCCT could not write this body'; break; }
        items.push({ x: P.x, m: mul(T.m, p.m) });
      }
    } else {
      // Similitude : l'écrivain reçoit la forme transformée (copie) et la cuit.
      const shapes = [];
      for (const p of mt.c.pieces) {
        const tr = new oc.gp_Trsf_1(), m = mul(T.m, p.m);
        tr.SetValues(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], m[11]);
        const bt = new oc.BRepBuilderAPI_Transform_2(p.proto.s, tr, true);
        if (bt.IsDone()) shapes.push(bt.Shape());
        bt.delete(); tr.delete();
      }
      let x = shapes.length === mt.c.pieces.length ? writeShapes(shapes) : null;
      if (x && shapes.some(s => !readsBack(writeShapes([s]), s))) {
        const ds = shapes.map(divided);
        x = ds.every(d => d) ? writeShapes(ds.map(d => d.s)) : null;
        if (x && ds.every(d => readsBack(writeShapes([d.s]), d.s))) nDivided++; else { x = null; nUnreadable++; }
      }
      if (!x) fail = 'OCCT could not write this body';
      else items.push({ x, m: null });
    }
    if (fail) { out.push({ k: T.k, fail }); continue; }
    out.push({ k: T.k, items: items.map(it => ({ p: it.x.id, m: it.m })), solids: mt.c.pieces.length });
    for (const it of items) xs.set(it.x.id, it.x);
    done++;
    if (done % 25 === 0) post('bodies ' + done + '/' + matches.length, 0.5 + 0.5 * done / matches.length);
  }
  // ── Booléennes exactes : arbres CSG rejoués en B-Rep ─────────────────
  const P3 = (x, y, z) => new oc.gp_Pnt_3(x, y, z);
  const xform = (sh, m) => {
    if (!sh || rigid(m) === 0) return null;
    const tr = new oc.gp_Trsf_1();
    tr.SetValues(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], m[11]);
    const bt = new oc.BRepBuilderAPI_Transform_2(sh, tr, true);
    const r = bt.IsDone() ? bt.Shape() : null; bt.delete(); tr.delete(); return r;
  };
  const compound = (list) => {
    if (list.length === 1) return list[0];
    const b = new oc.BRep_Builder(), c = new oc.TopoDS_Compound(); b.MakeCompound(c);
    for (const x of list) b.Add(c, x);
    return c;
  };
  // Polyèdre (primitive à faces planes, maillage exact) : triangles cousus, solide
  // orienté, faces coplanaires réunies.
  const polySolid = (t) => {
    const sew = new oc.BRepBuilderAPI_Sewing(1e-6, true, true, true, false);
    for (let i = 0; i + 8 < t.length; i += 9) {
      const w = new oc.BRepBuilderAPI_MakePolygon_3(P3(t[i], t[i + 1], t[i + 2]), P3(t[i + 3], t[i + 4], t[i + 5]), P3(t[i + 6], t[i + 7], t[i + 8]), true);
      if (!w.IsDone()) { w.delete(); continue; }
      const f = new oc.BRepBuilderAPI_MakeFace_15(w.Wire(), true);
      if (f.IsDone()) sew.Add(f.Face());
      f.delete(); w.delete();
    }
    sew.Perform(new oc.Handle_Message_ProgressIndicator_1());
    const sh = sew.SewedShape(); sew.delete();
    if (sh.ShapeType() !== TA.TopAbs_SHELL) return null;
    const ms = new oc.BRepBuilderAPI_MakeSolid_3(oc.TopoDS.Shell_1(sh));
    if (!ms.IsDone()) { ms.delete(); return null; }
    const so = ms.Solid(); ms.delete();
    try { oc.BRepLib.OrientClosedSolid(so); } catch (_) {}
    try { const u = new oc.ShapeUpgrade_UnifySameDomain_2(so, true, true, false); u.Build(); const r = u.Shape(); u.delete(); return r; }
    catch (_) { return so; }
  };
  const bop = (op, a, b) => {
    if (!a || !b) return null;
    const o = new oc['BRepAlgoAPI_' + op + '_3'](a, b);
    const r = o.IsDone() ? o.Shape() : null; o.delete(); return r;
  };
  const fold = (op, arr) => arr.length ? arr.reduce((a, b) => bop(op, a, b)) : null;
  const build = (n) => {
    if (n.kids) {
      const parts = n.kids.map(build);
      if (parts.some(x => !x)) return null;
      if (parts.length === 1) return parts[0];
      if (n.mix) {
        const sol = fold('Fuse', parts.filter((_, i) => !n.kids[i].hole));
        const hol = fold('Fuse', parts.filter((_, i) => n.kids[i].hole));
        return bop('Cut', sol, hol);
      }
      if (n.op === 'union') return fold('Fuse', parts);
      if (n.op === 'intersect') return fold('Common', parts);
      if (n.op === 'subtract') return bop('Cut', parts[0], fold('Fuse', parts.slice(1)));
      return null;
    }
    const Y = new oc.gp_Dir_4(0, 1, 0);
    switch (n.k) {
      case 'box': return xform(new oc.BRepPrimAPI_MakeBox_2(P3(-n.d[0] / 2, -n.d[1] / 2, -n.d[2] / 2), n.d[0], n.d[1], n.d[2]).Shape(), n.m);
      case 'sphere': return xform(new oc.BRepPrimAPI_MakeSphere_5(P3(0, 0, 0), n.r).Shape(), n.m);
      case 'cyl': return xform(new oc.BRepPrimAPI_MakeCylinder_3(new oc.gp_Ax2_3(P3(0, -n.h / 2, 0), Y), n.r, n.h).Shape(), n.m);
      case 'cone': return xform(new oc.BRepPrimAPI_MakeCone_3(new oc.gp_Ax2_3(P3(0, -n.h / 2, 0), Y), n.r, 0, n.h).Shape(), n.m);
      case 'poly': return polySolid(n.tris);
      // [25/11] Opérande en miroir : retourné en x local, puis placé (reste analytique).
      case 'mir': {
        const s = build(n.node); if (!s) return null;
        const tr = new oc.gp_Trsf_1(); tr.SetMirror_3(new oc.gp_Ax2_3(P3(0, 0, 0), new oc.gp_Dir_4(1, 0, 0)));
        const bt = new oc.BRepBuilderAPI_Transform_2(s, tr, true); const r = bt.IsDone() ? bt.Shape() : null; bt.delete(); tr.delete();
        return r && xform(r, n.m);
      }
      // [25/11] Opérande déformé (échelle non uniforme, cisaillement) : matrice complète.
      case 'gt': {
        const s = build(n.node); if (!s) return null;
        const g = new oc.gp_GTrsf_1(), M = n.M;
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) g.SetValue(r + 1, c + 1, M[r * 4 + c]);
        g.SetTranslationPart(new oc.gp_XYZ_2(M[3], M[7], M[11]));
        const bt = new oc.BRepBuilderAPI_GTransform_2(s, g, true); const r = bt.IsDone() ? bt.Shape() : null; bt.delete(); g.delete();
        return r;
      }
      // [24/11] Primitives courbes de NASSCAD (repères locaux : cf. _stepExactCsgSpec).
      case 'tube': {
        const o = new oc.BRepPrimAPI_MakeCylinder_3(new oc.gp_Ax2_3(P3(0, -n.h / 2, 0), Y), n.ro, n.h).Shape();
        if (!(n.ri > 0)) return xform(o, n.m);
        const i = new oc.BRepPrimAPI_MakeCylinder_3(new oc.gp_Ax2_3(P3(0, -n.h / 2 - 1, 0), Y), n.ri, n.h + 2).Shape();
        const s = bop('Cut', o, i); return s && xform(s, n.m);
      }
      case 'hemi': return xform(new oc.BRepPrimAPI_MakeSphere_11(new oc.gp_Ax2_2(P3(0, n.cy, 0), Y, new oc.gp_Dir_4(1, 0, 0)), n.r, 0, Math.PI / 2).Shape(), n.m);
      case 'rarc': return xform(new oc.BRepPrimAPI_MakeCylinder_4(new oc.gp_Ax2_2(P3(0, n.cy, -n.len / 2), new oc.gp_Dir_4(0, 0, 1), new oc.gp_Dir_4(1, 0, 0)), n.r, n.len, Math.PI).Shape(), n.m);
      case 'hbox': {
        const o = new oc.BRepPrimAPI_MakeBox_2(P3(-n.o[0], 0, -n.o[2]), 2 * n.o[0], n.o[1], 2 * n.o[2]).Shape();
        if (!(n.i[0] > 0 && n.i[1] > 0)) return xform(o, n.m);
        const i = new oc.BRepPrimAPI_MakeBox_2(P3(-n.i[0], -1, -n.i[1]), 2 * n.i[0], n.o[1] + 2, 2 * n.i[1]).Shape();
        const s = bop('Cut', o, i); return s && xform(s, n.m);
      }
      case 'lathe': return xform(n.arc >= 359.99
        ? new oc.BRepPrimAPI_MakeCylinder_3(new oc.gp_Ax2_3(P3(0, 0, 0), Y), n.r, n.h).Shape()
        : new oc.BRepPrimAPI_MakeCylinder_4(new oc.gp_Ax2_2(P3(0, n.h, 0), new oc.gp_Dir_4(0, -1, 0), new oc.gp_Dir_4(1, 0, 0)), n.r, n.h, n.arc * Math.PI / 180).Shape(), n.m);
      case 'asph': return xform(n.arc >= 359.99
        ? new oc.BRepPrimAPI_MakeSphere_5(P3(0, n.r, 0), n.r).Shape()
        : new oc.BRepPrimAPI_MakeSphere_10(new oc.gp_Ax2_2(P3(0, n.r, 0), Y, new oc.gp_Dir_4(-1, 0, 0)), n.r, n.arc * Math.PI / 180).Shape(), n.m);
      case 'ref': {
        const f = findShape(srcs.get(n.tag), n.tgt, true);
        if (!f.c) return null;
        const list = f.c.pieces.map(p => xform(p.proto.s, mul(n.m, p.m)));
        return list.some(x => !x) ? null : compound(list);
      }
    }
    return null;
  };
  const csgFaceCols = (pcs, fc, T) => {
    const nT = fc.ci.length; if (!nT) return null;
    const d = Math.hypot(T.bb[3] - T.bb[0], T.bb[4] - T.bb[1], T.bb[5] - T.bb[2]) || 1;
    const h = d / 64, key = (x, y, z) => Math.floor(x / h) + ',' + Math.floor(y / h) + ',' + Math.floor(z / h);
    const grid = new Map();
    for (let i = 0; i < nT; i++) { const k = key(fc.c[3 * i], fc.c[3 * i + 1], fc.c[3 * i + 2]); let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(i); }
    const near = (p, n) => {
      const gx = Math.floor(p[0] / h), gy = Math.floor(p[1] / h), gz = Math.floor(p[2] / h);
      let best = -1, bd = Infinity;
      for (let r = 0; r <= 4; r++) {
        for (let ix = gx - r; ix <= gx + r; ix++) for (let iy = gy - r; iy <= gy + r; iy++) for (let iz = gz - r; iz <= gz + r; iz++) {
          if (Math.max(Math.abs(ix - gx), Math.abs(iy - gy), Math.abs(iz - gz)) !== r) continue;
          const a = grid.get(ix + ',' + iy + ',' + iz); if (!a) continue;
          for (const i of a) {
            if (n[0] * fc.n[3 * i] + n[1] * fc.n[3 * i + 1] + n[2] * fc.n[3 * i + 2] < 0.3) continue;
            const dx = fc.c[3 * i] - p[0], dy = fc.c[3 * i + 1] - p[1], dz = fc.c[3 * i + 2] - p[2], q = dx * dx + dy * dy + dz * dz;
            if (q < bd) { bd = q; best = i; }
          }
        }
        if (best >= 0 && Math.sqrt(bd) <= r * h) break;
      }
      return best >= 0 && Math.sqrt(bd) <= 0.05 * d && fc.ci[best] < fc.pal.length ? fc.ci[best] : -1;
    };
    const out = [];
    for (const pc of pcs) {
      try { new oc.BRepMesh_IncrementalMesh_2(pc, d / 400, false, 0.3, false); } catch (_) {}
      const fx = new oc.TopExp_Explorer_2(pc, TA.TopAbs_FACE, TA.TopAbs_SHAPE);
      while (fx.More()) {
        const f = oc.TopoDS.Face_1(fx.Current());
        let ty = -1;
        try { const a = new oc.BRepAdaptor_Surface_2(f, true); ty = a.GetType().value; a.delete(); } catch (_) {}
        const votes = new Map();
        try {
          const loc = new oc.TopLoc_Location_1(), H = oc.BRep_Tool.Triangulation(f, loc);
          if (!H.IsNull()) {
            const Tr = H.get(), N = Tr.Nodes(), TT = Tr.Triangles(), nt = Tr.NbTriangles(), tf = loc.Transformation();
            const rev = f.Orientation_1() === oc.TopAbs_Orientation.TopAbs_REVERSED;
            const step = Math.max(1, Math.floor(nt / 24));
            for (let k = 1; k <= nt; k += step) {
              const tri = TT.Value(k), P = [1, 2, 3].map(j => { const q = N.Value(tri.Value(j)).Transformed(tf); return [q.X(), q.Y(), q.Z()]; });
              const u = [P[1][0] - P[0][0], P[1][1] - P[0][1], P[1][2] - P[0][2]], v = [P[2][0] - P[0][0], P[2][1] - P[0][1], P[2][2] - P[0][2]];
              let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
              const ln = Math.hypot(n[0], n[1], n[2]); if (!(ln > 0)) continue;
              const s = (rev ? -1 : 1) / ln; n = [n[0] * s, n[1] * s, n[2] * s];
              const c = near([(P[0][0] + P[1][0] + P[2][0]) / 3, (P[0][1] + P[1][1] + P[2][1]) / 3, (P[0][2] + P[1][2] + P[2][2]) / 3], n);
              if (c >= 0) votes.set(c, (votes.get(c) || 0) + ln);
            }
          }
          loc.delete();
        } catch (_) {}
        let bc = -1, bv = 0; for (const [c, w] of votes) if (w > bv) { bv = w; bc = c; }
        out.push({ hex: bc >= 0 ? fc.pal[bc] : null, ty });
        fx.Next();
      }
      fx.delete();
    }
    return out.some(f => f.hex) ? out : null;
  };
  const csgOut = [];
  csgJobs.forEach((J, ji) => {
    let S = null, why = 'OCCT boolean failed';
    try { S = build(J.tree); } catch (e) { S = null; why = 'OCCT boolean failed (' + ((e && e.message) || e) + ')'; }
    if (S && !J.tgt.any) {
      // Contrôle : le B-Rep doit redonner le maillage affiché (any : tests seulement).
      let A = -1, C = null;
      try { const g = new oc.GProp_GProps_1(); oc.BRepGProp.SurfaceProperties_2(S, g, 1e-3, false); A = g.Mass(); const c = g.CentreOfMass(); C = [c.X(), c.Y(), c.Z()]; g.delete(); } catch (_) {}
      const T = J.tgt, d = Math.hypot(T.bb[3] - T.bb[0], T.bb[4] - T.bb[1], T.bb[5] - T.bb[2]);
      const ae = A > 0 ? Math.abs(A - T.area) / A : 1, ce = C ? Math.hypot(C[0] - T.cg[0], C[1] - T.cg[1], C[2] - T.cg[2]) : 1e300;
      if (ae > 0.03 || ce > Math.max(1e-3, 0.01 * d)) { why = 'exact result differs from the displayed mesh (area ' + (ae * 100).toFixed(1) + ' %)'; S = null; }
    }
    if (!S) { csgOut.push({ k: J.k, fail: why }); return; }
    // Faces sur surface fermée (sphère, tore…) coupées en deux : une seule boucle sur
    // une sphère ne dit pas de quel côté est la face, et la relecture d'OCCT prend
    // l'autre côté (vérifié : boîte ∪ sphère centrée sur un coin, volume relu
    // = volume − sphère entière, p-curves écrites ou non).
    try { const dv = new oc.ShapeUpgrade_ShapeDivideClosed(S); dv.SetNbSplitPoints(1); if (dv.Perform(true)) S = dv.Result(); dv.delete(); } catch (_) {}
    const pcs = [];
    for (const kind of [TA.TopAbs_SOLID, TA.TopAbs_SHELL]) {
      const ex = new oc.TopExp_Explorer_2(S, kind, kind === TA.TopAbs_SHELL ? TA.TopAbs_SOLID : TA.TopAbs_SHAPE);
      while (ex.More()) { pcs.push(ex.Current()); ex.Next(); } ex.delete();
    }
    const x = pcs.length ? writeShapes(pcs) : null;
    if (!x) { csgOut.push({ k: J.k, fail: 'OCCT could not write the exact result' }); return; }
    // Relecture de ce qui sera écrit (entités extraites, sans p-curves) : même volume.
    const v0 = volOf(S), v1 = rereadVol(x);
    if (!(v1 > 0) || Math.abs(v1 - v0) > 1e-4 * Math.abs(v0) + 1e-9) {
      csgOut.push({ k: J.k, fail: 'exact result does not read back identically (volume ' + (v1 > 0 ? ((v1 / v0 - 1) * 100).toFixed(2) + ' %' : 'unreadable') + ')' }); return;
    }
    // [24/11] Couleurs par face du résultat : chaque face B-Rep prend la couleur des
    // triangles du maillage affiché qui la recouvrent (vote, normale concordante).
    if (J.fc) {
      try {
        const fcl = csgFaceCols(pcs, J.fc, J.tgt);
        if (fcl && x.nshell === pcs.length && x.faces.length === fcl.length
            && x.faces.every((fid, i) => { const re = STYP[fcl[i].ty]; return !re || re.test(x.surf[i] || ''); }))
          x.fcol = fcl.map(f => f.hex);
        else x.fcolLost = true;
      } catch (_) { x.fcolLost = true; }
    }
    xs.set(x.id, x);
    csgOut.push({ k: J.k, items: [{ p: x.id, m: null }], solids: pcs.length, fcol: !!x.fcol, fcolLost: !!x.fcolLost });
    post('boolean ' + (ji + 1) + '/' + csgJobs.length, 0.9);
  });
  // ═══ [24/11, étape 3] EXPORT IGES 5.3 DANS LE NAVIGATEUR (port de /igesexport) ═══
  // Chaque corps est construit en B-Rep ici : B-Rep source (import), CSG exact,
  // sphère / cylindre analytiques, ou maillage (une face plane par triangle, cousues,
  // faces coplanaires réunies quand le corps est d'une seule couleur). Puis, comme
  // MEDUSA : faces périodiques coupées en deux (surfaces rognées), plans en B-spline
  // 128 (une 108 n'a pas de paramétrage), option « tout en NURBS ». L'écrivain IGES
  // d'OCCT n'a pas de version XCAF dans cette build : noms (406-15), couleurs (314),
  // section globale sont posés sur le texte écrit (_igesFinish), corps par corps,
  // grâce au nombre d'entités de chacun (écriture à blanc corps par corps).
  const igesBuild = (job) => {
    const st = { bodies: 0, exact: 0, csg: 0, planar: 0, faceted: 0, spheres: 0, cylinders: 0, open: 0, faces: 0, faceColors: 0, splitFaces: 0, failed: 0, exactFailed: 0 };
    const meshShape = (b) => {
      const t = b.tris, n = t.length / 9;
      const sew = new oc.BRepBuilderAPI_Sewing(Math.max(1e-7, 1e-7 * (b.diag || 1)), true, true, true, false);
      const faceMat = [];
      for (let i = 0; i < n; i++) {
        const k = i * 9;
        const w = new oc.BRepBuilderAPI_MakePolygon_3(P3(t[k], t[k + 1], t[k + 2]), P3(t[k + 3], t[k + 4], t[k + 5]), P3(t[k + 6], t[k + 7], t[k + 8]), true);
        if (!w.IsDone()) { w.delete(); continue; }
        const f = new oc.BRepBuilderAPI_MakeFace_15(w.Wire(), true);
        if (f.IsDone()) { sew.Add(f.Face()); faceMat.push(b.mat ? b.mat[i] : -1); }
        f.delete(); w.delete();
      }
      sew.Perform(new oc.Handle_Message_ProgressIndicator_1());
      let sh = sew.SewedShape();
      let nFree = 1; try { nFree = sew.NbFreeEdges(); } catch (_) {}
      sew.delete();
      // Coque sans bord libre → solide orienté ; sinon surfaces ouvertes.
      let closed = false;
      if (sh.ShapeType() === TA.TopAbs_SHELL && nFree === 0) {
        try { const ms = new oc.BRepBuilderAPI_MakeSolid_3(oc.TopoDS.Shell_1(sh)); if (ms.IsDone()) { const so = ms.Solid(); try { oc.BRepLib.OrientClosedSolid(so); } catch (_) {} sh = so; closed = true; } ms.delete(); } catch (_) {}
      }
      const uni = !b.mat || new Set(faceMat).size <= 1;
      if (uni && n <= 20000) {
        try { const u = new oc.ShapeUpgrade_UnifySameDomain_2(sh, true, true, false); u.Build(); sh = u.Shape(); u.delete(); } catch (_) {}
      }
      return { sh, closed, uni, faceMat };
    };
    const items = [];
    for (const b of job.bodies) {
      let sh = null, fhex = null, kind = b.kind;
      try {
        if (b.kind === 'ref') {
          const f = findShape(srcs.get(b.tag), b.tgt, true);
          if (f.c) {
            const list = []; fhex = [];
            for (const p of f.c.pieces) {
              const s = xform(p.proto.s, mul(b.m, p.m)); if (!s) { list.length = 0; break; }
              list.push(s);
              const fi = (!b.recol && p.proto.ct) ? faceInfo(p.proto.s, p.proto.ct) : null;
              const ex = new oc.TopExp_Explorer_2(p.proto.s, TA.TopAbs_FACE, TA.TopAbs_SHAPE); let i = 0;
              while (ex.More()) { fhex.push(fi && fi[i] ? fi[i].hex : null); i++; ex.Next(); } ex.delete();
            }
            if (list.length) { sh = compound(list); st.exact++; } else st.exactFailed++;
          } else st.exactFailed++;
        } else if (b.kind === 'csg') {
          sh = build(b.tree); if (sh) st.csg++; else st.exactFailed++;
        } else if (b.kind === 'sphere') {
          sh = new oc.BRepPrimAPI_MakeSphere_5(P3(b.c[0], b.c[1], b.c[2]), b.r).Shape(); st.spheres++;
        } else if (b.kind === 'cyl') {
          sh = new oc.BRepPrimAPI_MakeCylinder_3(new oc.gp_Ax2_3(P3(b.c[0], b.c[1], b.c[2]), new oc.gp_Dir_4(b.a[0], b.a[1], b.a[2])), b.r, b.h).Shape(); st.cylinders++;
        }
      } catch (_) { sh = null; }
      if (!sh && b.tris && b.tris.length >= 9) {
        try {
          const r = meshShape(b); sh = r.sh; kind = 'mesh';
          if (r.uni) { fhex = null; st.planar++; } else { fhex = r.faceMat.map(m => (b.pal && b.pal[m]) || null); st.faceted++; }
          if (!r.closed) st.open++;
        } catch (_) { sh = null; }
      }
      if (!sh) { st.failed++; continue; }
      items.push({ sh, fhex, name: b.name, hex: b.hex });
    }
    // Faces → couleur, suivies à travers les modifications (face → face(s)).
    const faceList = (s) => { const a = []; const ex = new oc.TopExp_Explorer_2(s, TA.TopAbs_FACE, TA.TopAbs_SHAPE); while (ex.More()) { a.push(ex.Current()); ex.Next(); } ex.delete(); return a; };
    for (const it of items) {
      let faces = faceList(it.sh);
      let cols = it.fhex && it.fhex.length === faces.length ? it.fhex.slice() : faces.map(() => null);
      if (job.split && !job.brep) {
        try {
          const dv = new oc.ShapeUpgrade_ShapeDivideClosed(it.sh); dv.SetNbSplitPoints(1);
          if (dv.Perform(true)) {
            const ctx = dv.GetContext().get(), res = dv.Result(), nf = faceList(res);
            const keyed = new Map();
            faces.forEach((f, i) => { const v = ctx.Value(f); for (const g of faceList(v)) { const k = g.HashCode(2147483647); let a = keyed.get(k); if (!a) keyed.set(k, a = []); a.push([g, cols[i]]); } });
            cols = nf.map(g => { const a = keyed.get(g.HashCode(2147483647)) || []; const m = a.find(x => x[0].IsSame(g)); return m ? m[1] : null; });
            st.splitFaces += Math.max(0, nf.length - faces.length);
            it.sh = res; faces = nf;
          }
          dv.delete();
        } catch (_) {}
      }
      // Géométrie : tout en NURBS (option), ou plans seulement en B-spline (surfaces rognées).
      try {
        let s2 = null;
        if (job.nurbs) { const nc = new oc.BRepBuilderAPI_NurbsConvert_2(it.sh, true); s2 = nc.Shape(); nc.delete(); }
        else if (!job.brep) s2 = oc.ShapeCustom.ConvertToBSpline(it.sh, false, false, false, true);
        if (s2 && faceList(s2).length === faces.length) { it.sh = s2; faces = faceList(s2); }
      } catch (_) {}
      it.cols = cols; it.nFaces = faces.length;
      st.faces += faces.length; st.faceColors += cols.filter(c => c && c !== it.hex).length;
    }
    // Écriture : à blanc corps par corps (nombre d'entités de chacun), puis le modèle.
    const writeIges = (shapes) => {
      const w = new oc.IGESControl_Writer_2(job.unit === 'INCH' ? 'IN' : 'MM', job.brep ? 1 : 0);
      for (const s of shapes) w.AddShape(s);
      w.ComputeModel();
      const ok = w.Write_2('/xout.igs', false); w.delete();
      if (!ok) return null;
      const t = oc.FS.readFile('/xout.igs', { encoding: 'utf8' }); try { oc.FS.unlink('/xout.igs'); } catch (_) {}
      return t;
    };
    const dCount = (t) => { let n = 0; for (const l of t.split(/\r?\n/)) if (l.length >= 73 && l[72] === 'D') n++; return n / 2; };
    for (const it of items) { const t = writeIges([it.sh]); it.nEnt = t ? dCount(t) : -1; }
    const keep = items.filter(it => it.nEnt > 0);
    st.failed += items.length - keep.length;
    const text = keep.length ? writeIges(keep.map(it => it.sh)) : null;
    if (!text) return { fail: 'OCCT could not write the IGES model', stats: st };
    st.bodies = keep.length;
    return { text, stats: st, meta: keep.map(it => ({ n: it.nEnt, name: it.name, hex: it.hex, cols: it.cols })) };
  };
  const iges = igesJob ? igesBuild(igesJob) : null;
  // Extractions référencées (une par prototype écrit, ou par corps mis à l'échelle).
  const shapes = {};
  for (const [id, x] of xs) shapes[id] = { ents: x.ents, roots: x.roots, rep: x.rep, faces: x.fcol ? x.faces : null, froot: x.fcol ? x.froot : null, fcol: x.fcol || null, fcolLost: !!x.fcolLost };
  return { bodies: out, csg: csgOut, shapes, iges, divided: nDivided, unreadable: nUnreadable };
}
// Fichier OCCT → entités de la fermeture des items géométriques, sans contexte,
// placement ni p-curve. Rend {id, ents: [[id, texte]], roots: [id], rep} ; null si
// rien d'exploitable.
function _stepExactExtract(txt){
  const i0 = txt.indexOf('DATA;'); if (i0 < 0) return null;
  const s = txt.slice(i0 + 5), n = s.length;
  const ents = new Map();
  const end = s.indexOf('ENDSEC;') < 0 ? n : s.indexOf('ENDSEC;');   // une fois : pas de rescan quadratique
  let i = 0;
  for (;;) {
    const h = s.indexOf('#', i);
    if (h < 0 || h > end) break;
    let j = h + 1; while (j < n && s.charCodeAt(j) >= 48 && s.charCodeAt(j) <= 57) j++;
    const id = +s.slice(h + 1, j);
    let k = s.indexOf('=', j); if (k < 0) break; k++;
    let q = false, m = k;
    for (; m < n; m++) { const c = s[m]; if (c === "'") q = !q; else if (c === ';' && !q) break; }
    ents.set(id, s.slice(k, m).replace(/[\r\n]+/g, '').trim());
    i = m + 1;
  }
  const refs = (b) => { const r = []; let q = false; for (let p = 0; p < b.length; p++) { const c = b[p]; if (c === "'") q = !q; else if (c === '#' && !q) { let e = p + 1; while (e < b.length && b.charCodeAt(e) >= 48 && b.charCodeAt(e) <= 57) e++; r.push(+b.slice(p + 1, e)); p = e - 1; } } return r; };
  // SURFACE_CURVE / SEAM_CURVE / INTERSECTION_CURVE → leur courbe 3D (sans p-curves).
  const alias = new Map();
  for (const [id, b] of ents) {
    const m = /^(?:SURFACE_CURVE|SEAM_CURVE|INTERSECTION_CURVE)\s*\(\s*'(?:[^']|'')*'\s*,\s*#(\d+)\s*,/.exec(b);
    if (m) alias.set(id, +m[1]);
  }
  const res = (x) => { let g = 0; while (alias.has(x) && g++ < 8) x = alias.get(x); return x; };
  if (alias.size) for (const [id, b] of ents) {
    if (alias.has(id) || b.indexOf('#') < 0) continue;
    let q = false, r = '', ch = false;
    for (let p = 0; p < b.length; p++) { const c = b[p]; if (c === "'") { q = !q; r += c; continue; }
      if (c === '#' && !q) { let e = p + 1; while (e < b.length && b.charCodeAt(e) >= 48 && b.charCodeAt(e) <= 57) e++; const o = +b.slice(p + 1, e), nn = res(o); if (nn !== o) ch = true; r += '#' + nn; p = e - 1; continue; }
      r += c; }
    if (ch) ents.set(id, r);
  }
  const roots = []; let rep = null;
  for (const [, b] of ents) {
    const mt = /^((?:ADVANCED_BREP|MANIFOLD_SURFACE|FACETED_BREP)_SHAPE_REPRESENTATION)\s*\(/.exec(b);
    if (!mt) continue;
    const rr = refs(b); rr.pop();                       // dernier : le contexte
    for (const r of rr) { const t = ents.get(r) || ''; if (/^AXIS2_PLACEMENT_3D/.test(t)) continue; roots.push(r); }
    rep = (rep && rep !== mt[1]) ? 'SHAPE_REPRESENTATION' : mt[1];
  }
  if (!roots.length) return null;
  const keep = new Set(), stack = roots.slice();
  while (stack.length) {
    const x = stack.pop(); if (keep.has(x)) continue;
    const b = ents.get(x); if (b === undefined) return null;
    keep.add(x); for (const r of refs(b)) stack.push(r);
  }
  // Faces dans l'ordre d'écriture : racine → coques → faces (CLOSED_SHELL, OPEN_SHELL,
  // BREP_WITH_VOIDS : coque extérieure puis vides), avec le texte de leur surface.
  const faces = [], froot = [], surf = [];
  let nshell = 0;
  const shellFaces = (sid, ri) => { const t = ents.get(sid) || ''; if (!/^(CLOSED_SHELL|OPEN_SHELL|ORIENTED_CLOSED_SHELL)\(/.test(t)) return;
    if (!/^ORIENTED_CLOSED_SHELL/.test(t)) nshell++;
    if (/^ORIENTED_CLOSED_SHELL/.test(t)) { const rr = refs(t); if (rr.length) shellFaces(rr[0], ri); return; }
    for (const f of refs(t)) { faces.push(f); froot.push(ri); const ft = ents.get(f) || ''; const fr = refs(ft); surf.push(fr.length ? (ents.get(fr[fr.length - 1]) || '') : ''); } };
  roots.forEach((r, ri) => { const t = ents.get(r) || ''; for (const sid of refs(t)) shellFaces(sid, ri); });
  const list = [];
  let planar2d = false;
  for (const id of [...keep].sort((a, b) => a - b)) {
    const b = ents.get(id);
    // Les coordonnées ne sont portées que par CARTESIAN_POINT et DIRECTION, en 3D :
    // une entité 2D ici voudrait dire qu'une p-curve est restée.
    if (/^(?:CARTESIAN_POINT|DIRECTION)\s*\(\s*'(?:[^']|'')*'\s*,\s*\(\s*[^,()]+,\s*[^,()]+\s*\)\s*\)$/.test(b)) planar2d = true;
    list.push([id, b]);
  }
  return { id: ++_stepExactSeq, ents: list, roots, rep, planar2d, faces, froot, surf, nshell };
}
// Recopie d'une extraction dans le fichier final : nouveaux #id (alloc), points et
// directions déplacés par m (3x4, déplacement rigide ; null = tel quel). Rend
// {lines, roots} — lignes sans '#id = ' de tête : [nouvel id, texte].
// [24/11] Tores fuseaux (grand rayon < petit rayon) : l'écrivain d'OCCT les écrit en
// SURFACE_OF_REVOLUTION d'un profil B-spline ; MEDUSA les réécrit en
// DEGENERATE_TOROIDAL_SURFACE (cf. restoreSpindleTori, nasscad_medusa.cpp), même
// règle ici : surface reconnue par son axe et son profil (cercle générateur), select_outer
// pris au milieu de la plage v de la face (R + r cos v > 0 : la « pomme »).
// Rend x, réécrit ou inchangé (aucun tore fuseau, ou un doute sur l'un d'eux).
function _stepExactSpindle(oc, x, shapes){
  if (!x) return x;
  try {
    const TA = oc.TopAbs_ShapeEnum, tori = [];
    for (const s of shapes) {
      const fx = new oc.TopExp_Explorer_2(s, TA.TopAbs_FACE, TA.TopAbs_SHAPE);
      while (fx.More()) {
        const f = oc.TopoDS.Face_1(fx.Current());
        const a = new oc.BRepAdaptor_Surface_2(f, true);
        if (a.GetType().value === oc.GeomAbs_SurfaceType.GeomAbs_Torus.value) {
          const T = a.Torus(), R = T.MajorRadius(), r = T.MinorRadius();
          if (R < r) {
            const P = T.Position(), O = P.Location(), Z = P.Direction(), X = P.XDirection();
            let outer = null;
            try {
              const loc = new oc.TopLoc_Location_1();
              let H = oc.BRep_Tool.Triangulation(f, loc);
              if (H.IsNull()) { new oc.BRepMesh_IncrementalMesh_2(f, 0.1 * r, false, 0.5, false); H = oc.BRep_Tool.Triangulation(f, loc); }
              if (!H.IsNull() && H.get().HasUVNodes()) {
                const U = H.get().UVNodes(); let sx = 0, sy = 0;
                for (let i = 1; i <= U.Length(); i++) { const v = U.Value(i).Y(); sx += Math.cos(v); sy += Math.sin(v); }
                outer = R + r * Math.cos(Math.atan2(sy, sx)) > 0;
              }
            } catch (_) { outer = null; }
            if (outer === null) return x;
            tori.push({ O: [O.X(), O.Y(), O.Z()], Z: [Z.X(), Z.Y(), Z.Z()], X: [X.X(), X.Y(), X.Z()], R, r, outer });
          }
        }
        a.delete();
        fx.Next();
      }
      fx.delete();
    }
    if (!tori.length) return x;
    const ents = new Map(x.ents), refs = (b) => { const o = []; b.replace(/#(\d+)/g, (_, d) => { o.push(+d); return ''; }); return o; };
    const num = (s) => parseFloat(String(s).replace(/D/i, 'E'));
    const vec = (id, kind) => { const b = ents.get(id) || ''; const m = new RegExp('^' + kind + "\\s*\\(\\s*'(?:[^']|'')*'\\s*,\\s*\\(([^()]*)\\)\\s*\\)$").exec(b); if (!m) return null; const v = m[1].split(',').map(num); return v.length === 3 && v.every(isFinite) ? v : null; };
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const len = (a) => Math.sqrt(dot(a, a)), crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const fmt = (v) => { if (Math.abs(v) < 1e-300) v = 0; let s = String(+(+v).toPrecision(15)); if (s.indexOf('.') < 0) s = s.replace(/^(-?\d+)/, '$1.'); return s.replace('e', 'E'); };
    let next = 0; for (const [id] of x.ents) next = Math.max(next, id);
    const used = new Set(), add = [];
    let changed = 0;
    for (const [id, b] of x.ents) {
      const m = /^SURFACE_OF_REVOLUTION\s*\(\s*('(?:[^']|'')*')\s*,\s*#(\d+)\s*,\s*#(\d+)\s*\)$/.exec(b);
      if (!m) continue;
      const ax = /^AXIS1_PLACEMENT\s*\(\s*'(?:[^']|'')*'\s*,\s*#(\d+)\s*,\s*#(\d+)\s*\)$/.exec(ents.get(+m[3]) || '');
      if (!ax) continue;
      const p = vec(+ax[1], 'CARTESIAN_POINT'), d = vec(+ax[2], 'DIRECTION');
      if (!p || !d || !(len(d) > 0)) continue;
      const prof = ents.get(+m[2]) || '';
      const k = tori.findIndex((T, i) => {
        if (used.has(i)) return false;
        const sc = Math.max(1, len(T.O) + T.R + T.r);
        if (len(sub(p, T.O)) > 1e-9 * sc || dot(d, T.Z) / len(d) < 1 - 1e-12) return false;
        const c = [T.O[0] + T.R * T.X[0], T.O[1] + T.R * T.X[1], T.O[2] + T.R * T.X[2]], Y = crs(T.Z, T.X), tol = 1e-6 * sc;
        const onC = (q) => q && Math.abs(len(sub(q, c)) - T.r) <= tol && Math.abs(dot(sub(q, T.O), Y)) <= tol;
        const ci = /^CIRCLE\s*\(\s*'(?:[^']|'')*'\s*,\s*#\d+\s*,\s*([^,()]+)\)$/.exec(prof);
        if (ci) return Math.abs(num(ci[1]) - T.r) <= tol;
        if (/^B_SPLINE_CURVE_WITH_KNOTS\s*\(/.test(prof)) {
          const cp = /\(\s*(#\d+(?:\s*,\s*#\d+)+)\s*\)/.exec(prof);
          if (!cp) return false;
          const ids = cp[1].split(',').map(s => +s.trim().slice(1));
          return onC(vec(ids[0], 'CARTESIAN_POINT')) && onC(vec(ids[ids.length - 1], 'CARTESIAN_POINT'));
        }
        return false;
      });
      if (k < 0) continue;
      used.add(k);
      const T = tori[k], idX = ++next, idA = ++next;
      add.push([idX, "DIRECTION('',(" + T.X.map(fmt).join(',') + '))'], [idA, "AXIS2_PLACEMENT_3D('',#" + ax[1] + ',#' + ax[2] + ',#' + idX + ')']);
      ents.set(id, 'DEGENERATE_TOROIDAL_SURFACE(' + m[1] + ',#' + idA + ',' + fmt(T.R) + ',' + fmt(T.r) + ',' + (T.outer ? '.T.' : '.F.') + ')');
      changed++;
    }
    if (!changed) return x;
    for (const [i, b] of add) ents.set(i, b);
    // Profils et axes de révolution devenus orphelins : retirés, comme à l'extraction.
    const keep = new Set(), st = x.roots.slice();
    while (st.length) { const i = st.pop(); if (keep.has(i)) continue; const b = ents.get(i); if (b === undefined) return x; keep.add(i); for (const r of refs(b)) st.push(r); }
    const list = [...keep].sort((a, b) => a - b).map(i => [i, ents.get(i)]);
    const surf = x.faces.map((f) => { const fr = refs(ents.get(f) || ''); return fr.length ? (ents.get(fr[fr.length - 1]) || '') : ''; });
    const y = Object.assign({}, x, { ents: list, surf, spindle: changed });
    // Garde-fou : la lecture d'OCCT ignore select_outer. Réécrit seulement si OCCT
    // relit la même forme (volume des solides, aire sinon) qu'avant la réécriture.
    const meas = (s) => { const g = new oc.GProp_GProps_1(); const sol = s.ShapeType() === TA.TopAbs_SOLID || s.ShapeType() === TA.TopAbs_COMPSOLID;
      if (sol) oc.BRepGProp.VolumeProperties_1(s, g, false, false, false); else oc.BRepGProp.SurfaceProperties_1(s, g, false, false);
      const v = g.Mass(); g.delete(); return v; };
    const reread = (z) => {
      const L = ['#1=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.));', '#2=(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.));',
        '#3=(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT());', "#4=UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-07),#1,'distance_accuracy_value','');",
        "#5=(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#4)) GLOBAL_UNIT_ASSIGNED_CONTEXT((#1,#2,#3)) REPRESENTATION_CONTEXT('',''));",
        "#6=APPLICATION_CONTEXT('automotive design');", "#7=PRODUCT_CONTEXT('',#6,'mechanical');", "#8=PRODUCT_DEFINITION_CONTEXT('part definition',#6,'design');",
        "#9=PRODUCT('p','p','',(#7));", "#10=PRODUCT_DEFINITION_FORMATION('','',#9);", "#11=PRODUCT_DEFINITION('design','',#10,#8);", "#12=PRODUCT_DEFINITION_SHAPE('','',#11);"];
      const off = 100;
      for (const [i, b] of z.ents) L.push('#' + (i + off) + '=' + b.replace(/#(\d+)/g, (_, d) => '#' + (+d + off)) + ';');
      L.push('#99=' + z.rep + "('',(" + z.roots.map(r => '#' + (r + off)).join(',') + '),#5);', '#98=SHAPE_DEFINITION_REPRESENTATION(#12,#99);');
      oc.FS.writeFile('/xsp.stp', ["ISO-10303-21;", "HEADER;", "FILE_DESCRIPTION((''),'2;1');", "FILE_NAME('','',(''),(''),'','','');",
        "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));", "ENDSEC;", "DATA;", ...L, "ENDSEC;", "END-ISO-10303-21;", ""].join('\n'));
      try { const rd = new oc.STEPControl_Reader_1(); if (rd.ReadFile('/xsp.stp') !== oc.IFSelect_ReturnStatus.IFSelect_RetDone) return null;
        rd.TransferRoots(); const s = rd.OneShape(); rd.delete(); return s; }
      catch (_) { return null; } finally { try { oc.FS.unlink('/xsp.stp'); } catch (_) {} }
    };
    const sum = (arr) => { let v = 0; for (const s of arr) { const ex = new oc.TopExp_Explorer_2(s, TA.TopAbs_SOLID, TA.TopAbs_SHAPE); let n = 0;
      while (ex.More()) { v += meas(ex.Current()); n++; ex.Next(); } ex.delete(); if (!n) v += meas(s); } return v; };
    const a = reread(x), b = reread(y);
    if (!a || !b) return x;
    const va = sum([a]), vb = sum([b]);
    // Jamais pire que la sortie d'OCCT : comparé à la forme tenue elle-même.
    const v0 = sum(shapes), tol = 1e-6 * Math.abs(v0) + 1e-9;
    if (!(Math.abs(vb - va) <= tol || Math.abs(vb - v0) <= Math.min(Math.abs(va - v0), tol))) return x;
    return y;
  } catch (_) { return x; }
}
function _stepExactPlace(x, m, alloc, fmt){
  const map = new Map();
  for (const [old] of x.ents) map.set(old, alloc());
  const num = (v) => fmt(v);
  const lines = [];
  const rx = /^(CARTESIAN_POINT|DIRECTION)\s*\(\s*('(?:[^']|'')*')\s*,\s*\(\s*([^,()]+),\s*([^,()]+),\s*([^,()]+)\s*\)\s*\)$/;
  for (const [old, b] of x.ents) {
    let t = b;
    const g = m && rx.exec(b);
    if (g) {
      const v = [parseFloat(g[3]), parseFloat(g[4]), parseFloat(g[5])];
      const w = g[1] === 'DIRECTION'
        ? [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[4] * v[0] + m[5] * v[1] + m[6] * v[2], m[8] * v[0] + m[9] * v[1] + m[10] * v[2]]
        : [m[0] * v[0] + m[1] * v[1] + m[2] * v[2] + m[3], m[4] * v[0] + m[5] * v[1] + m[6] * v[2] + m[7], m[8] * v[0] + m[9] * v[1] + m[10] * v[2] + m[11]];
      t = g[1] + '(' + g[2] + ',(' + num(w[0]) + ',' + num(w[1]) + ',' + num(w[2]) + '))';
    }
    if (t.indexOf('#') >= 0) {
      let q = false, r = '';
      for (let p = 0; p < t.length; p++) { const c = t[p]; if (c === "'") { q = !q; r += c; continue; }
        if (c === '#' && !q) { let e = p + 1; while (e < t.length && t.charCodeAt(e) >= 48 && t.charCodeAt(e) <= 57) e++; r += '#' + map.get(+t.slice(p + 1, e)); p = e - 1; continue; }
        r += c; }
      t = r;
    }
    lines.push([map.get(old), t]);
  }
  return { lines, roots: x.roots.map(r => map.get(r)), map };
}


// ── IGES : noms (406-15), couleurs (314), section globale, posés sur le texte d'OCCT ──
// meta : un élément par corps, dans l'ordre d'écriture : {n: nombre d'entités, name,
// hex '#rrggbb', cols: couleur de chaque face (ordre TopExp) ou null}. g : champs de la
// section globale à remplacer {3: …, 4: …} (chaînes ou nombres). Rend le texte final.
function _igesFinish(text, meta, g){
  const lines = text.split(/\r?\n/).filter(l => l.length >= 73);
  const sec = (c) => lines.filter(l => l[72] === c);
  const S = sec('S'), G = sec('G'), D = sec('D'), P = sec('P');
  // ── Section globale : champs (chaînes Hollerith comprises) ──
  const gs = G.map(l => l.slice(0, 72)).join('');
  const pd = gs[0] === ',' ? ',' : (gs.startsWith('1H') ? gs[2] : ',');
  const fields = []; { let i = 0, cur = '';
    const rd = ';';
    while (i < gs.length) {
      const m = /^\s*(\d+)H/.exec(gs.slice(i, i + 12));
      if (m) { const n = +m[1], st = i + m[0].length; cur = gs.slice(i, st + n); i = st + n; continue; }
      const c = gs[i];
      if (c === pd || c === rd) { fields.push(cur.trim()); cur = ''; i++; if (c === rd) break; continue; }
      cur += c; i++;
    } }
  const H = (v) => { const t = String(v); return t.length + 'H' + t; };
  for (const k of Object.keys(g)) { const i = +k - 1; while (fields.length <= i) fields.push(''); fields[i] = typeof g[k] === 'number' ? String(g[k]) : H(g[k]); }
  const pack = (tokens, width, sep, end) => {      // jetons → lignes de `width` colonnes, coupées entre jetons
    const out = []; let cur = '';
    tokens.forEach((t, i) => {
      const piece = t + (i === tokens.length - 1 ? end : sep);
      if (cur.length + piece.length > width && cur.length) { out.push(cur); cur = ''; }
      while (piece.length > width && !cur.length) { out.push(piece.slice(0, width)); return; }   // jeton trop long (rare)
      cur += piece;
    });
    if (cur.length) out.push(cur);
    return out;
  };
  const gLines = pack(fields, 72, ',', ';');
  // ── Entités ──
  const ents = [];
  for (let i = 0; i + 1 < D.length; i += 2) {
    const a = D[i], b = D[i + 1];
    const f = (l, k) => l.slice(k * 8, k * 8 + 8);
    ents.push({ d1: a.slice(0, 72), d2: b.slice(0, 72), type: +f(a, 0), pstart: +f(a, 1), pcount: +f(b, 3), form: +f(b, 4) });
  }
  const pByLine = P.map(l => l.slice(0, 64));
  for (const e of ents) e.params = pByLine.slice(e.pstart - 1, e.pstart - 1 + e.pcount);   // lignes d'origine
  const deOf = (idx) => 2 * idx + 1;                  // index d'entité (0..) → numéro DE
  // Couleurs 314 et noms 406-15, ajoutés en fin de section D.
  const colIdx = new Map();
  const color = (hex) => {
    if (!hex) return 0;
    let i = colIdx.get(hex);
    if (i === undefined) {
      const c = [1, 3, 5].map(k => (parseInt(hex.slice(k, k + 2), 16) / 255 * 100));
      const num = (v) => { let t = (+v.toFixed(4)).toString(); return t.indexOf('.') < 0 ? t + '.' : t; };
      i = ents.length;
      ents.push({ type: 314, form: 0, toks: ['314', num(c[0]), num(c[1]), num(c[2])], status: '00000200' });
      colIdx.set(hex, i);
    }
    return -deOf(i);
  };
  let start = 0, nNamed = 0, nCol = 0;
  for (const m of meta) {
    const end = Math.min(ents.length, start + m.n);
    const range = []; for (let i = start; i < end; i++) range.push(i);
    const roots = range.filter(i => ents[i].type === 402 || ents[i].type === 186);
    const faces = range.filter(i => ents[i].type === 144 || ents[i].type === 510);
    if (!roots.length && faces.length) roots.push(faces[0]);
    const base = color(m.hex);
    for (const i of roots) ents[i].color = base;
    const fc = m.cols && m.cols.length === faces.length ? m.cols : null;
    faces.forEach((i, k) => { const h = fc && fc[k]; ents[i].color = h ? color(h) : base; if (h && h !== m.hex) nCol++; });
    if (m.name) {
      const ni = ents.length;
      ents.push({ type: 406, form: 15, toks: ['406', '1', H(String(m.name).slice(0, 60))], status: '00000200' });
      for (const i of roots) (ents[i].props = ents[i].props || []).push(deOf(ni));
      nNamed++;
    }
    start = end;
  }
  // Jetons d'une entité d'origine modifiée (propriétés ajoutées) : ses paramètres relus.
  const tokenize = (str) => {
    const toks = []; let i = 0, cur = '';
    while (i < str.length) {
      const m = /^\s*(\d+)H/.exec(str.slice(i, i + 12));
      if (m && cur.trim() === '') { const n = +m[1], st = i + m[0].length; cur = str.slice(i, st + n).trim(); i = st + n; continue; }
      const c = str[i];
      if (c === ',' || c === ';') { toks.push(cur.trim()); cur = ''; i++; if (c === ';') break; continue; }
      cur += c; i++;
    }
    return toks;
  };
  // ── Réécriture D / P ──
  const pad = (v, w) => { const t = String(v); return t.length >= w ? t.slice(-w) : ' '.repeat(w - t.length) + t; };
  const seq = (c, n) => c + pad(n, 7);
  const outD = [], outP = [];
  ents.forEach((e, idx) => {
    const de = deOf(idx);
    let plines;
    if (e.toks || e.props) {
      const toks = e.toks ? e.toks.slice() : tokenize(e.params.join(''));
      if (e.props) {
        // Pointeurs de fin : associativités puis propriétés ; ajout à des comptes absents (0, n).
        toks.push('0', String(e.props.length), ...e.props.map(String));
      }
      plines = pack(toks, 64, ',', ';');
    } else plines = e.params;
    const pstart = outP.length + 1;
    for (const l of plines) outP.push(l.padEnd(64).slice(0, 64) + ' ' + pad(de, 7) + seq('P', outP.length + 1));
    let d1, d2;
    if (e.d1) {
      d1 = e.d1.slice(0, 8) + pad(pstart, 8) + e.d1.slice(16, 72);
      d2 = e.d2.slice(0, 16) + (e.color !== undefined ? pad(e.color, 8) : e.d2.slice(16, 24)) + pad(plines.length, 8) + e.d2.slice(32, 72);
    } else {
      d1 = pad(e.type, 8) + pad(pstart, 8) + pad(0, 8) + pad(0, 8) + pad(0, 8) + pad(0, 8) + pad(0, 8) + pad(0, 8) + e.status;
      d2 = pad(e.type, 8) + pad(0, 8) + pad(0, 8) + pad(plines.length, 8) + pad(e.form, 8) + ' '.repeat(16) + ' '.repeat(8) + pad(0, 8);
    }
    outD.push(d1.padEnd(72) + seq('D', outD.length + 1), d2.padEnd(72) + seq('D', outD.length + 2));
  });
  const outS = S.map((l, i) => l.slice(0, 72).padEnd(72) + seq('S', i + 1));
  const outG = gLines.map((l, i) => l.padEnd(72) + seq('G', i + 1));
  const T = ('S' + pad(outS.length, 7) + 'G' + pad(outG.length, 7) + 'D' + pad(outD.length, 7) + 'P' + pad(outP.length, 7)).padEnd(72) + seq('T', 1);
  return { text: [...outS, ...outG, ...outD, ...outP, T].join('\r\n') + '\r\n', named: nNamed, faceColors: nCol, entities: ents.length };
}

// [25/11] COULEURS DE FACES À L'IMPORT SANS MEDUSA. occt-import-js (le lecteur WASM
// de l'affichage) ne rend aucune couleur de face — brep_faces[].color vaut toujours
// null — ni, sur certains fichiers, celle des corps. L'OpenCascade complet du
// navigateur les lit (XCAF) : ce Worker relit le fichier et rend, pour chaque face
// B-Rep de chaque corps placé, son centre, son aire et sa couleur propre, plus la
// couleur propre de chaque corps. L'appariement aux faces affichées se fait côté
// page (centre + aire), cf. _stepWasmFaceColours.
// Valeurs telles qu'écrites dans le fichier (cette build ne convertit rien : cf. lin2s).
function _stepFaceColours(oc, bytes){
  const TA = oc.TopAbs_ShapeEnum, CT = oc.XCAFDoc_ColorType;
  oc.FS.writeFile('/fcol.stp', bytes);
  let top = null, ct = null;
  try {
    const doc = new oc.TDocStd_Document(new oc.TCollection_ExtendedString_12(new oc.TCollection_AsciiString_2('MDTV-XCAF')));
    const hd = new oc.Handle_TDocStd_Document_2(doc);
    const cr = new oc.STEPCAFControl_Reader_1();
    cr.SetColorMode(true); cr.SetNameMode(false); cr.SetLayerMode(false);
    if (cr.ReadFile('/fcol.stp') === oc.IFSelect_ReturnStatus.IFSelect_RetDone && cr.Transfer_1(hd)) {
      top = cr.Reader().OneShape(); ct = oc.XCAFDoc_DocumentTool.ColorTool(doc.Main()).get();
    }
  } finally { try { oc.FS.unlink('/fcol.stp'); } catch (_) {} }
  if (!top || top.IsNull() || !ct) return { n: 0 };
  const hexOf = (s) => {
    for (const t of [CT.XCAFDoc_ColorSurf, CT.XCAFDoc_ColorGen]) {
      try { const c = new oc.Quantity_Color_1(); const ok = ct.GetColor_7(s, t, c);
        const h = ok ? ((Math.round(Math.max(0, Math.min(1, c.Red())) * 255) << 16) | (Math.round(Math.max(0, Math.min(1, c.Green())) * 255) << 8) | Math.round(Math.max(0, Math.min(1, c.Blue())) * 255)) : -1;
        c.delete(); if (ok) return h; } catch (_) {}
    }
    return -1;
  };
  const ID = new oc.TopLoc_Location_1();
  const protos = new Map();                   // prototype (sans placement) → faces : centre, aire, couleur
  const protoOf = (s) => {
    const p0 = s.Located(ID), key = p0.HashCode(2147483647);
    let b = protos.get(key); if (!b) protos.set(key, b = []);
    for (const p of b) if (p.s.IsPartner(p0)) return p;
    const faces = [];
    const fx = new oc.TopExp_Explorer_2(p0, TA.TopAbs_FACE, TA.TopAbs_SHAPE);
    while (fx.More()) {
      const f = fx.Current(); fx.Next();
      let A = 0, c = [0, 0, 0];
      try { const g = new oc.GProp_GProps_1(); oc.BRepGProp.SurfaceProperties_1(f, g, false, false); A = g.Mass(); const q = g.CentreOfMass(); c = [q.X(), q.Y(), q.Z()]; g.delete(); } catch (_) {}
      faces.push({ c, A, h: hexOf(f) });
    }
    fx.delete();
    const p = { s: p0, faces, body: hexOf(p0) };
    b.push(p); return p;
  };
  const trsfOf = (s) => {
    const t = s.Location_1().Transformation();
    const r = []; for (let i = 1; i <= 3; i++) { for (let j = 1; j <= 4; j++) r.push(t.Value(i, j)); }
    return r;
  };
  const leaf = new Set([TA.TopAbs_SOLID, TA.TopAbs_SHELL, TA.TopAbs_FACE]);
  const F = [], H = [], B = [];
  let nStyled = 0;
  const walk = (s) => {
    const t = s.ShapeType();
    if (t === TA.TopAbs_COMPOUND || t === TA.TopAbs_COMPSOLID) {
      const it = new oc.TopoDS_Iterator_2(s, true, true);
      while (it.More()) { walk(it.Value()); it.Next(); }
      it.delete(); return;
    }
    if (!leaf.has(t)) return;
    const p = protoOf(s), m = trsfOf(s), bi = B.length;
    // couleur du corps : celle de l'occurrence si elle en porte une, sinon du prototype
    let bh = hexOf(s); if (bh < 0) bh = p.body;
    B.push(bh);
    for (const f of p.faces) {
      const x = f.c[0], y = f.c[1], z = f.c[2];
      F.push(m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11], f.A, bi);
      H.push(f.h); if (f.h >= 0) nStyled++;
    }
  };
  walk(top);
  return { n: H.length, styled: nStyled, faces: new Float64Array(F), hex: new Int32Array(H), body: new Int32Array(B) };
}

// ═════════════════════════════════════════════════════════════════════
// [24/11, étape 5] MESURE EXACTE DANS LE NAVIGATEUR — port de GET /measure
// (nasscad_medusa.cpp, namespace measure) : pick, entity, volume, pair, mêmes
// réponses JSON que MEDUSA, pour les corps importés sans MEDUSA (étiquette « w »).
// Worker persistant : OpenCascade.js chargé une fois, fichiers source relus une fois,
// pièces gardées (6, la plus ancienne sort) comme le PartCache de MEDUSA.
// Écarts connus : pas de ShapeAnalysis_CanonicalRecognition dans cette build
// (OCCT 7.4) — une face ou une arête écrite en B-spline est donnée « freeform »,
// MEDUSA (OCCT 7.9+) la reconnaît parfois comme plan / cylindre / cercle.
// ═════════════════════════════════════════════════════════════════════
function _msrCore(oc){
  const TA = oc.TopAbs_ShapeEnum, ST = oc.GeomAbs_SurfaceType, CTY = oc.GeomAbs_CurveType;
  const FLAG = oc.Extrema_ExtFlag.Extrema_ExtFlag_MIN, ALGO = oc.Extrema_ExtAlgo.Extrema_ExtAlgo_Grad;
  const SUP = oc.BRepExtrema_SupportType;
  const P3 = (x, y, z) => new oc.gp_Pnt_3(x, y, z);
  const xyz = (p) => [p.X(), p.Y(), p.Z()];
  const ID = new oc.TopLoc_Location_1();
  // ── Sources et appariement (même règle que l'export exact : aire + centre de peau) ──
  const srcs = new Map();
  const loadSrc = (tag, bytes) => {
    oc.FS.writeFile('/msr.stp', bytes);
    const rd = new oc.STEPControl_Reader_1();
    if (rd.ReadFile('/msr.stp') !== oc.IFSelect_ReturnStatus.IFSelect_RetDone) { try { oc.FS.unlink('/msr.stp'); } catch (_) {} throw new Error('source file not readable by OCCT'); }
    rd.TransferRoots(); const top = rd.OneShape(); try { oc.FS.unlink('/msr.stp'); } catch (_) {}
    const cands = [];
    const walk = (s) => {
      const t = s.ShapeType();
      if (t === TA.TopAbs_COMPOUND || t === TA.TopAbs_COMPSOLID) {
        const c = { comp: true, s, pieces: [] }; cands.push(c);
        const it = new oc.TopoDS_Iterator_2(s, true, true), kids = [];
        while (it.More()) { kids.push(it.Value()); it.Next(); } it.delete();
        for (const k of kids) for (const p of walk(k)) c.pieces.push(p);
        return c.pieces;
      }
      if (t !== TA.TopAbs_SOLID && t !== TA.TopAbs_SHELL && t !== TA.TopAbs_FACE) return [];
      const piece = { s }; cands.push({ comp: false, s, pieces: [piece] }); return [piece];
    };
    walk(top);
    srcs.set(tag, { cands });
  };
  const props = (s) => { const g = new oc.GProp_GProps_1(); oc.BRepGProp.SurfaceProperties_2(s, g, 1e-3, false); const r = { a: g.Mass(), c: xyz(g.CentreOfMass()) }; g.delete(); return r; };
  const candProps = (c) => {
    if (c.ar !== undefined) return;
    let A = 0, x = 0, y = 0, z = 0;
    for (const p of c.pieces) { if (!p.pr) { try { p.pr = props(p.s); } catch (_) { p.pr = { a: -1, c: [0, 0, 0] }; } } if (!(p.pr.a > 0)) { c.ar = -1; return; } A += p.pr.a; x += p.pr.c[0] * p.pr.a; y += p.pr.c[1] * p.pr.a; z += p.pr.c[2] * p.pr.a; }
    c.ar = A; c.cg = A > 0 ? [x / A, y / A, z / A] : null;
  };
  const findPart = (src, T) => {
    const d = Math.hypot(T.bb[3] - T.bb[0], T.bb[4] - T.bb[1], T.bb[5] - T.bb[2]), tolC = Math.max(1e-3, 0.01 * d);
    let best = null, bs = Infinity;
    for (const pass of [false, true]) {
      for (const c of src.cands) {
        if (c.comp !== pass || !c.pieces.length) continue;
        candProps(c); if (!(c.ar > 0) || !c.cg) continue;
        const ae = Math.abs(c.ar - T.area) / c.ar; if (ae > 0.03) continue;
        const ce = Math.hypot(c.cg[0] - T.cg[0], c.cg[1] - T.cg[1], c.cg[2] - T.cg[2]); if (ce > tolC) continue;
        const sc = ae / 0.03 + ce / tolC; if (sc < bs) { bs = sc; best = c; }
      }
      if (best) break;
    }
    return best;
  };
  // ── Pièces (PartCache) : forme, faces et arêtes numérotées (ordre de TopExp, sans doublon) ──
  const parts = [];
  const uniq = (s, kind) => {
    const out = [], buckets = new Map();
    const ex = new oc.TopExp_Explorer_2(s, kind, TA.TopAbs_SHAPE);
    while (ex.More()) {
      const x = ex.Current(), h = x.HashCode(2147483647);
      let b = buckets.get(h); if (!b) buckets.set(h, b = []);
      if (!b.some(y => y.IsSame(x))) { b.push(x); out.push(x); }
      ex.Next();
    }
    ex.delete();
    return { list: out, index: (y) => { const b = buckets.get(y.HashCode(2147483647)) || []; const m = b.find(z => z.IsSame(y)); return m ? out.indexOf(m) + 1 : 0; } };
  };
  const bboxOf = (s) => { const b = new oc.Bnd_Box_1(); oc.BRepBndLib.Add(s, b, false); if (b.IsVoid()) { b.delete(); return null; } const lo = b.CornerMin(), hi = b.CornerMax(); const r = [lo.X(), lo.Y(), lo.Z(), hi.X(), hi.Y(), hi.Z()]; b.delete(); return r; };
  const diagOf = (s) => { const b = bboxOf(s); return b ? Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) : 0; };
  const partOf = (ref, reg) => {
    let pc = parts.find(p => p.ref === ref);
    if (pc) { parts.splice(parts.indexOf(pc), 1); parts.unshift(pc); return pc; }
    if (!reg) return null;
    const src = srcs.get(reg.tag); if (!src) return null;
    const c = findPart(src, reg.tgt); if (!c) return null;
    let part = c.pieces[0].s;
    if (c.pieces.length > 1) { const b = new oc.BRep_Builder(), k = new oc.TopoDS_Compound(); b.MakeCompound(k); for (const p of c.pieces) b.Add(k, p.s); part = k; }
    const mf = uniq(part, TA.TopAbs_FACE), me = uniq(part, TA.TopAbs_EDGE);
    const bb = new oc.BRep_Builder(), skin = new oc.TopoDS_Compound(); bb.MakeCompound(skin);
    for (const f of mf.list) bb.Add(skin, f);
    const diag = diagOf(part);
    pc = { ref, part, mf, me, skin, diag, defl: Math.max(0.001, reg.defl || diag * 1e-3), edgeFaces: null };
    parts.unshift(pc); while (parts.length > 6) parts.pop();
    return pc;
  };
  const edgeFacesOf = (pc) => {
    if (pc.edgeFaces) return pc.edgeFaces;
    const m = new Map();    // index d'arête → faces
    pc.mf.list.forEach((f) => { const ex = new oc.TopExp_Explorer_2(f, TA.TopAbs_EDGE, TA.TopAbs_SHAPE); while (ex.More()) { const i = pc.me.index(ex.Current()); if (i) { let a = m.get(i); if (!a) m.set(i, a = []); if (!a.some(g => g.IsSame(f))) a.push(f); } ex.Next(); } ex.delete(); });
    return (pc.edgeFaces = m);
  };
  // ── [24/11] Reconnaissance des formes canoniques (ShapeAnalysis_CanonicalRecognition
  // de MEDUSA, absente de cette build d'OCCT) : moindres carrés sur des points de la
  // surface (ou de la courbe) même, retenus si l'écart maximal reste sous la tolérance
  // de MEDUSA (recogTol : 1e-5 × taille, bornée à [1e-6, 1e-3] mm).
  const eig3 = (A) => {                        // Jacobi, matrice 3×3 symétrique → {w, V (colonnes)}
    const a = A.map(r => r.slice()), V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    for (let it = 0; it < 50; it++) {
      let p = 0, q = 1; for (const [i, j] of [[0, 2], [1, 2]]) if (Math.abs(a[i][j]) > Math.abs(a[p][q])) { p = i; q = j; }
      if (Math.abs(a[p][q]) < 1e-300) break;
      const th = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]), c = Math.cos(th), s = Math.sin(th);
      for (let k = 0; k < 3; k++) { const x = a[k][p], y = a[k][q]; a[k][p] = c * x - s * y; a[k][q] = s * x + c * y; }
      for (let k = 0; k < 3; k++) { const x = a[p][k], y = a[q][k]; a[p][k] = c * x - s * y; a[q][k] = s * x + c * y; }
      for (let k = 0; k < 3; k++) { const x = V[k][p], y = V[k][q]; V[k][p] = c * x - s * y; V[k][q] = s * x + c * y; }
    }
    const w = [a[0][0], a[1][1], a[2][2]], ord = [0, 1, 2].sort((i, j) => w[i] - w[j]);
    return { w: ord.map(i => w[i]), v: ord.map(i => [V[0][i], V[1][i], V[2][i]]) };
  };
  const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const vlen = (a) => Math.sqrt(vdot(a, a)), vsc = (a, s) => [a[0] * s, a[1] * s, a[2] * s], vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const vcrs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const solve = (M, r) => {                    // Gauss, pivot partiel ; null si singulier
    const n = r.length, A = M.map((row, i) => row.concat([r[i]]));
    for (let c = 0; c < n; c++) {
      let p = c; for (let i = c + 1; i < n; i++) if (Math.abs(A[i][c]) > Math.abs(A[p][c])) p = i;
      if (!(Math.abs(A[p][c]) > 1e-300)) return null; [A[c], A[p]] = [A[p], A[c]];
      for (let i = 0; i < n; i++) if (i !== c) { const f = A[i][c] / A[c][c]; for (let k = c; k <= n; k++) A[i][k] -= f * A[c][k]; }
    }
    return A.map((row, i) => row[n] / row[i]);
  };
  const meanOf = (P) => { const c = [0, 0, 0]; for (const p of P) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; } return vsc(c, 1 / P.length); };
  const covOf = (P, c) => { const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; for (const p of P) { const d = vsub(p, c); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += d[i] * d[j]; } return C; };
  const planeFit = (P) => { const c = meanOf(P), n = eig3(covOf(P, c)).v[0]; let g = 0; for (const p of P) g = Math.max(g, Math.abs(vdot(vsub(p, c), n))); return { c, n, gap: g }; };
  // Cercle de moindres carrés (Kåsa) des points P dans le plan (c, n).
  const circleFit = (P, c, n) => {
    let ex = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]; ex = vcrs(n, ex); ex = vsc(ex, 1 / vlen(ex)); const ey = vcrs(n, ex);
    const Q = P.map(p => { const d = vsub(p, c); return [vdot(d, ex), vdot(d, ey)]; });
    const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], r = [0, 0, 0];
    for (const [x, y] of Q) { const row = [x, y, 1], z = -(x * x + y * y); for (let i = 0; i < 3; i++) { r[i] += row[i] * z; for (let j = 0; j < 3; j++) M[i][j] += row[i] * row[j]; } }
    const s = solve(M, r); if (!s) return null;
    const cx = -s[0] / 2, cy = -s[1] / 2, R2 = cx * cx + cy * cy - s[2]; if (!(R2 > 0)) return null;
    const R = Math.sqrt(R2); let g = 0; for (const [x, y] of Q) g = Math.max(g, Math.abs(Math.hypot(x - cx, y - cy) - R));
    return { center: vadd(c, vadd(vsc(ex, cx), vsc(ey, cy))), R, gap: g };
  };
  // [25/11] Ellipse de moindres carrés dans le plan (c, n) : conique
  // A x² + B xy + C y² + D x + E y + F = 0 normée par A + C = 1, puis demi-axes
  // et centre ; écart de chaque point mesuré sur l'ellipse même (paramètre le
  // plus proche, quelques pas de Newton), pas sur la valeur algébrique.
  const ellipseFit = (P, c, n) => {
    let ex = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]; ex = vcrs(n, ex); ex = vsc(ex, 1 / vlen(ex)); const ey = vcrs(n, ex);
    const Q = P.map(p => { const d = vsub(p, c); return [vdot(d, ex), vdot(d, ey)]; });
    let sc = 0; for (const [x, y] of Q) sc = Math.max(sc, Math.abs(x), Math.abs(y)); if (!(sc > 0)) return null;
    const M = [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]], r = [0, 0, 0, 0, 0];
    for (const [x0, y0] of Q) { const x = x0 / sc, y = y0 / sc, row = [y * y - x * x, x * y, x, y, 1], z = -x * x;
      for (let i = 0; i < 5; i++) { r[i] += row[i] * z; for (let j = 0; j < 5; j++) M[i][j] += row[i] * row[j]; } }
    const s = solve(M, r); if (!s) return null;
    const C = s[0], A = 1 - C, B = s[1], D = s[2], E = s[3], F = s[4];
    const det = 4 * A * C - B * B; if (!(det > 0)) return null;
    const x0 = (B * E - 2 * C * D) / det, y0 = (B * D - 2 * A * E) / det;
    const F0 = A * x0 * x0 + B * x0 * y0 + C * y0 * y0 + D * x0 + E * y0 + F;
    const th = 0.5 * Math.atan2(B, A - C), ct = Math.cos(th), st = Math.sin(th);
    const l1 = A * ct * ct + B * ct * st + C * st * st, l2 = A * st * st - B * ct * st + C * ct * ct;
    if (!(-F0 / l1 > 0 && -F0 / l2 > 0)) return null;
    let a = Math.sqrt(-F0 / l1) * sc, b = Math.sqrt(-F0 / l2) * sc, ux = [ct, st];
    if (b > a) { [a, b] = [b, a]; ux = [-st, ct]; }
    const cx = x0 * sc, cy = y0 * sc;
    let g = 0;
    for (const [x, y] of Q) {
      const dx = x - cx, dy = y - cy, u = dx * ux[0] + dy * ux[1], v = -dx * ux[1] + dy * ux[0];
      let tt = Math.atan2(a * v, b * u);
      for (let it = 0; it < 8; it++) { const ca = Math.cos(tt), sa = Math.sin(tt), ex2 = a * ca - u, ey2 = b * sa - v;
        const f1 = -a * sa * ex2 + b * ca * ey2, f2 = (a * a * sa * sa + b * b * ca * ca) - a * ca * ex2 - b * sa * ey2; if (!(Math.abs(f2) > 0)) break; tt -= f1 / f2; }
      g = Math.max(g, Math.hypot(a * Math.cos(tt) - u, b * Math.sin(tt) - v));
    }
    return { a, b, center: vadd(c, vadd(vsc(ex, cx), vsc(ey, cy))), gap: g };
  };
  const recogTol = (diag) => Math.min(1e-3, Math.max(1e-6, 1e-5 * diag));
  const recogFace = (f, sa) => {
    const u0 = sa.FirstUParameter(), u1 = sa.LastUParameter(), v0 = sa.FirstVParameter(), v1 = sa.LastVParameter();
    if (![u0, u1, v0, v1].every(isFinite)) return null;
    const P = [], N = [], K = 14;
    for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) {
      const u = u0 + (u1 - u0) * (i + 0.5) / K, v = v0 + (v1 - v0) * (j + 0.5) / K;
      const fc = new oc.BRepClass_FaceClassifier_3(f, new oc.gp_Pnt2d_3(u, v), 1e-7);
      const st = fc.State(); fc.delete();
      if (st !== oc.TopAbs_State.TopAbs_IN && st !== oc.TopAbs_State.TopAbs_ON) continue;
      const pp = new oc.BRepLProp_SLProps_1(sa, u, v, 1, 1e-9);
      if (pp.IsNormalDefined()) { P.push(xyz(pp.Value())); N.push(xyz(pp.Normal())); }
      pp.delete();
    }
    if (P.length < 12) return null;
    let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const p of P) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
    const tol = recogTol(vlen(vsub(hi, lo)));
    const pl = planeFit(P);
    if (pl.gap <= tol) return { type: 'plane', n: pl.n, c: pl.c, gap: pl.gap };
    // Axe : direction le long de laquelle les normales ne varient pas (cylindre :
    // normales ⟂ axe ; cône : angle constant avec l'axe).
    const ne = eig3(covOf(N, meanOf(N))), a = ne.v[0];
    let k = 0; for (const n of N) k += vdot(n, a); k /= N.length;
    if (Math.abs(k) < 1e-6) {
      const ci = circleFit(P, P[0], a);
      if (ci) {
        let g = 0; for (const p of P) { const d = vsub(p, ci.center), h = vdot(d, a); g = Math.max(g, Math.abs(vlen(vsub(d, vsc(a, h))) - ci.R)); }
        if (g <= tol) { const hm = meanOf(P.map(p => [vdot(vsub(p, ci.center), a), 0, 0]))[0]; return { type: 'cylinder', R: ci.R, loc: vadd(ci.center, vsc(a, hm)), dir: a, gap: g }; }
      }
    } else {
      // Sommet : (p − sommet)·n = 0 pour tout point (la génératrice passe par lui).
      const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], r = [0, 0, 0];
      P.forEach((p, i) => { const n = N[i], s = vdot(n, p); for (let x = 0; x < 3; x++) { r[x] += n[x] * s; for (let y = 0; y < 3; y++) M[x][y] += n[x] * n[y]; } });
      const apex = solve(M, r);
      if (apex) {
        const d = k > 0 ? vsc(a, -1) : a;   // axe orienté du sommet vers la nappe
        const sinA = Math.min(1, Math.abs(k)), ang = Math.asin(sinA);
        let g = 0, hs = 0;
        for (const p of P) { const q = vsub(p, apex), h = vdot(q, d), rho = vlen(vsub(q, vsc(d, h))); hs += h; g = Math.max(g, Math.abs(rho * Math.cos(ang) - Math.abs(h) * sinA)); }
        const hm = hs / P.length;
        if (g <= tol && hm > 0) return { type: 'cone', semi: ang, refR: hm * Math.tan(ang), apex, loc: vadd(apex, vsc(d, hm)), dir: d, gap: g };
      }
    }
    // Sphère : x² + y² + z² + Dx + Ey + Fz + G = 0.
    const M = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], r = [0, 0, 0, 0], c0 = meanOf(P);
    for (const p0 of P) { const p = vsub(p0, c0), row = [p[0], p[1], p[2], 1], z = -vdot(p, p); for (let i = 0; i < 4; i++) { r[i] += row[i] * z; for (let j = 0; j < 4; j++) M[i][j] += row[i] * row[j]; } }
    const s = solve(M, r);
    if (s) {
      const c = [-s[0] / 2, -s[1] / 2, -s[2] / 2], R2 = vdot(c, c) - s[3];
      if (R2 > 0) { const R = Math.sqrt(R2), C = vadd(c, c0); let g = 0; for (const p of P) g = Math.max(g, Math.abs(vlen(vsub(p, C)) - R)); if (g <= tol) return { type: 'sphere', R, c: C, gap: g }; }
    }
    return null;
  };
  const recogEdge = (ca, u0, u1) => {
    const P = []; for (let i = 0; i <= 32; i++) P.push(xyz(ca.Value(u0 + (u1 - u0) * i / 32)));
    let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const p of P) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
    if (!(vlen(vsub(hi, lo)) > 1e-9)) return null;   // arête dégénérée (pôle) : un point, pas une ligne
    const tol = recogTol(vlen(vsub(hi, lo))), c = meanOf(P), E = eig3(covOf(P, c));
    const dl = E.v[2]; let gl = 0; for (const p of P) { const q = vsub(p, c); gl = Math.max(gl, vlen(vsub(q, vsc(dl, vdot(q, dl))))); }
    if (gl <= tol) return { type: 'line', gap: gl };
    const n = E.v[0]; let gp = 0; for (const p of P) gp = Math.max(gp, Math.abs(vdot(vsub(p, c), n)));
    if (gp > tol) return null;
    const ci = circleFit(P, c, n);
    if (ci && Math.max(gp, ci.gap) <= tol) return { type: 'circle', R: ci.R, center: ci.center, n, gap: Math.max(gp, ci.gap) };
    const el = ellipseFit(P, c, n);
    if (el && Math.max(gp, el.gap) <= tol) return { type: 'ellipse', a: el.a, b: el.b, center: el.center, n, gap: Math.max(gp, el.gap) };
    return null;
  };
  // ── Analyse d'une face / d'une arête (analyseFace / analyseEdge de MEDUSA) ──
  const analyseFace = (f, o, fr) => {
    const sa = new oc.BRepAdaptor_Surface_2(f, true), t = sa.GetType();
    if (t === ST.GeomAbs_Plane) {
      const pl = sa.Plane(), ax = pl.Axis(); let n = xyz(ax.Direction());
      if (f.Orientation_1() === oc.TopAbs_Orientation.TopAbs_REVERSED) n = n.map(v => -v);
      Object.assign(o, { type: 'plane', normal: n, origin: xyz(pl.Location()) });
      Object.assign(fr, { kind: 'plane', p: xyz(pl.Location()), d: n });
    } else if (t === ST.GeomAbs_Cylinder) {
      const c = sa.Cylinder(), d = xyz(c.Axis().Direction());
      Object.assign(o, { type: 'cylinder', radius: c.Radius(), axis: { loc: xyz(c.Location()), dir: d } });
      Object.assign(fr, { kind: 'axis', p: xyz(c.Location()), d });
    } else if (t === ST.GeomAbs_Cone) {
      const c = sa.Cone(), d = xyz(c.Axis().Direction());
      Object.assign(o, { type: 'cone', semiAngle: Math.abs(c.SemiAngle()), refRadius: c.RefRadius(), apex: xyz(c.Apex()), axis: { loc: xyz(c.Location()), dir: d } });
      Object.assign(fr, { kind: 'axis', p: xyz(c.Location()), d });
    } else if (t === ST.GeomAbs_Sphere) {
      const s = sa.Sphere(), cc = xyz(s.Location());
      Object.assign(o, { type: 'sphere', radius: s.Radius(), center: cc });
      Object.assign(fr, { kind: 'point', p: cc, hasCenter: true, c: cc });
    } else if (t === ST.GeomAbs_Torus) {
      const s = sa.Torus(), cc = xyz(s.Location()), d = xyz(s.Axis().Direction());
      Object.assign(o, { type: 'torus', major: s.MajorRadius(), minor: s.MinorRadius(), axis: { loc: cc, dir: d } });
      Object.assign(fr, { kind: 'axis', p: cc, d, hasCenter: true, c: cc });
    } else {
      let rc = null; try { rc = recogFace(f, sa); } catch (_) { rc = null; }
      const rev = f.Orientation_1() === oc.TopAbs_Orientation.TopAbs_REVERSED;
      if (rc && rc.type === 'plane') {
        // Normale sortante : celle de la surface au centre, orientée comme la face.
        let n = rc.n; try { const pp = new oc.BRepLProp_SLProps_1(sa, 0.5 * (sa.FirstUParameter() + sa.LastUParameter()), 0.5 * (sa.FirstVParameter() + sa.LastVParameter()), 1, 1e-9);
          if (pp.IsNormalDefined() && vdot(xyz(pp.Normal()), n) < 0) n = vsc(n, -1); pp.delete(); } catch (_) {}
        if (rev) n = vsc(n, -1);
        Object.assign(o, { type: 'plane', normal: n, origin: rc.c }); Object.assign(fr, { kind: 'plane', p: rc.c, d: n });
      } else if (rc && rc.type === 'cylinder') {
        Object.assign(o, { type: 'cylinder', radius: rc.R, axis: { loc: rc.loc, dir: rc.dir } }); Object.assign(fr, { kind: 'axis', p: rc.loc, d: rc.dir });
      } else if (rc && rc.type === 'cone') {
        Object.assign(o, { type: 'cone', semiAngle: rc.semi, refRadius: rc.refR, apex: rc.apex, axis: { loc: rc.loc, dir: rc.dir } }); Object.assign(fr, { kind: 'axis', p: rc.loc, d: rc.dir });
      } else if (rc && rc.type === 'sphere') {
        Object.assign(o, { type: 'sphere', radius: rc.R, center: rc.c }); Object.assign(fr, { kind: 'point', p: rc.c, hasCenter: true, c: rc.c });
      } else o.type = (t === ST.GeomAbs_BezierSurface || t === ST.GeomAbs_BSplineSurface) ? 'freeform' : t === ST.GeomAbs_SurfaceOfRevolution ? 'revolution'
        : t === ST.GeomAbs_SurfaceOfExtrusion ? 'extrusion' : t === ST.GeomAbs_OffsetSurface ? 'offset' : 'other';
      if (rc) { o.recognized = true; o.gap = rc.gap; }
    }
    sa.delete();
    const g = new oc.GProp_GProps_1(); oc.BRepGProp.SurfaceProperties_1(f, g, false, false);
    o.area = g.Mass(); o.centroid = xyz(g.CentreOfMass()); g.delete();
  };
  const analyseEdge = (e, o, fr) => {
    const ca = new oc.BRepAdaptor_Curve_2(e), t = ca.GetType();
    const u0 = ca.FirstParameter(), u1 = ca.LastParameter();
    const p0 = xyz(ca.Value(u0)), p1 = xyz(ca.Value(u1)), pm = xyz(ca.Value(0.5 * (u0 + u1)));
    let len; try { len = oc.GCPnts_AbscissaPoint.Length_1(ca); } catch (_) { len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]); }
    if (t === CTY.GeomAbs_Line) {
      const v = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], l = Math.hypot(...v);
      const d = l > 1e-12 ? v.map(x => x / l) : xyz(ca.Line().Direction());
      o.type = 'line'; o.dir = d; Object.assign(fr, { kind: 'line', p: p0, d });
    } else if (t === CTY.GeomAbs_Circle) {
      const c = ca.Circle(), cc = xyz(c.Location()), n = xyz(c.Axis().Direction());
      const ang = Math.min(Math.abs(u1 - u0), 2 * Math.PI);
      Object.assign(o, { type: 'circle', radius: c.Radius(), center: cc, normal: n, angle: ang, closed: ang > 2 * Math.PI - 1e-9 });
      Object.assign(fr, { kind: 'axis', p: cc, d: n, hasCenter: true, c: cc });
    } else if (t === CTY.GeomAbs_Ellipse) {
      const c = ca.Ellipse(), cc = xyz(c.Location()), n = xyz(c.Axis().Direction());
      Object.assign(o, { type: 'ellipse', major: c.MajorRadius(), minor: c.MinorRadius(), center: cc, normal: n });
      Object.assign(fr, { kind: 'axis', p: cc, d: n, hasCenter: true, c: cc });
    } else {
      let rc = null; try { rc = recogEdge(ca, u0, u1); } catch (_) { rc = null; }
      if (rc && rc.type === 'line') {
        const v = vsub(p1, p0), l = vlen(v), d = l > 1e-12 ? vsc(v, 1 / l) : [1, 0, 0];
        o.type = 'line'; o.dir = d; Object.assign(fr, { kind: 'line', p: p0, d });
      } else if (rc && rc.type === 'circle') {
        // Angle balayé : extrémités et milieu, comme MEDUSA pour un cercle reconnu.
        const A = vsub(p0, rc.center), B = vsub(pm, rc.center), C = vsub(p1, rc.center);
        const an = (x, y) => Math.acos(Math.max(-1, Math.min(1, vdot(x, y) / (vlen(x) * vlen(y)))));
        let ang = an(A, B) + an(B, C);
        if (vlen(vsub(p0, p1)) < 1e-7 * Math.max(1, rc.R)) ang = 2 * Math.PI;
        ang = Math.min(ang, 2 * Math.PI);
        Object.assign(o, { type: 'circle', radius: rc.R, center: rc.center, normal: rc.n, angle: ang, closed: ang > 2 * Math.PI - 1e-9 });
        Object.assign(fr, { kind: 'axis', p: rc.center, d: rc.n, hasCenter: true, c: rc.center });
      } else if (rc && rc.type === 'ellipse') {
        Object.assign(o, { type: 'ellipse', major: rc.a, minor: rc.b, center: rc.center, normal: rc.n });
        Object.assign(fr, { kind: 'axis', p: rc.center, d: rc.n, hasCenter: true, c: rc.center });
      } else o.type = (t === CTY.GeomAbs_BezierCurve || t === CTY.GeomAbs_BSplineCurve) ? 'freeform' : 'other';
      if (rc) { o.recognized = true; o.gap = rc.gap; }
    }
    Object.assign(o, { length: len, p0, p1, mid: pm });
    ca.delete();
  };
  const faceMesh = (f, defl) => {
    const pos = [], idx = [];
    try {
      const c = oc.TopoDS.Face_1(new oc.BRepBuilderAPI_Copy_2(f, true, false).Shape());
      new oc.BRepMesh_IncrementalMesh_2(c, defl, false, 0.2, false);
      const loc = new oc.TopLoc_Location_1(), h = oc.BRep_Tool.Triangulation(c, loc);
      if (!h.IsNull()) {
        const tr = h.get(), T = loc.Transformation();
        if (tr.NbTriangles() <= 400000) {
          for (let i = 1; i <= tr.NbNodes(); i++) { const p = tr.Node(i).Transformed(T); pos.push(p.X(), p.Y(), p.Z()); }
          const rev = c.Orientation_1() === oc.TopAbs_Orientation.TopAbs_REVERSED;
          for (let i = 1; i <= tr.NbTriangles(); i++) { const T3 = tr.Triangle(i); const a = T3.Value(1) - 1, b = T3.Value(2) - 1, d = T3.Value(3) - 1; if (rev) idx.push(a, d, b); else idx.push(a, b, d); }
        }
      }
    } catch (_) {}
    return { pos, idx };
  };
  const edgePoly = (e, defl) => {
    const out = [];
    try { const ca = new oc.BRepAdaptor_Curve_2(e), q = new oc.GCPnts_QuasiUniformDeflection_2(ca, Math.max(1e-4, defl), oc.GeomAbs_Shape.GeomAbs_C0);
      if (q.IsDone()) for (let i = 1; i <= q.NbPoints(); i++) { const p = q.Value(i); out.push(p.X(), p.Y(), p.Z()); } q.delete(); ca.delete(); } catch (_) {}
    return out;
  };
  const snaps = (s, isFace) => {
    const out = [];
    const put = (t, p) => { if (out.length < 400) out.push([t, p[0], p[1], p[2]]); };
    const seenV = [], centres = [];
    const ex = new oc.TopExp_Explorer_2(s, TA.TopAbs_EDGE, TA.TopAbs_SHAPE);
    const edges = [];
    while (ex.More()) { const e = oc.TopoDS.Edge_1(ex.Current()); if (!edges.some(x => x.IsSame(e))) edges.push(e); ex.Next(); } ex.delete();
    for (const e of edges) {
      if (oc.BRep_Tool.Degenerated(e)) continue;
      const v0 = oc.TopExp.FirstVertex(e, false), v1 = oc.TopExp.LastVertex(e, false);
      if (v0.IsNull() || v1.IsNull() || v0.IsSame(v1)) continue;
      for (const v of [v0, v1]) if (!seenV.some(w => w.IsSame(v))) { seenV.push(v); put('v', xyz(oc.BRep_Tool.Pnt(v))); }
    }
    const addC = (c) => { if (centres.some(q => Math.hypot(q[0] - c[0], q[1] - c[1], q[2] - c[2]) < 1e-9 * Math.max(1, Math.hypot(...c)))) return; centres.push(c); put('c', c); };
    for (const e of edges) {
      if (oc.BRep_Tool.Degenerated(e)) continue;
      try {
        const ca = new oc.BRepAdaptor_Curve_2(e), u0 = ca.FirstParameter(), u1 = ca.LastParameter();
        const a = xyz(ca.Value(u0)), b = xyz(ca.Value(u1));
        const closed = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-7 * Math.max(1, Math.hypot(...a));
        if (!closed) put('m', xyz(ca.Value(0.5 * (u0 + u1))));
        const t = ca.GetType();
        if (t === CTY.GeomAbs_Circle) addC(xyz(ca.Circle().Location()));
        else if (t === CTY.GeomAbs_Ellipse) addC(xyz(ca.Ellipse().Location()));
        ca.delete();
      } catch (_) {}
    }
    if (isFace) { try { const sa = new oc.BRepAdaptor_Surface_2(s, false), t = sa.GetType(); if (t === ST.GeomAbs_Sphere) addC(xyz(sa.Sphere().Location())); else if (t === ST.GeomAbs_Torus) addC(xyz(sa.Torus().Location())); sa.delete(); } catch (_) {} }
    return out;
  };
  const dss = (a, b) => { const d = new oc.BRepExtrema_DistShapeShape_2(a, b, FLAG, ALGO); return d; };
  const distTo = (v, s) => { try { const d = dss(v, s); const r = d.IsDone() && d.NbSolution() > 0 ? d.Value() : 1e300; d.delete(); return r; } catch (_) { return 1e300; } };
  // Normale sortante de la face au plus près de P : (u, v) par ShapeAnalysis_Surface
  // (les paramètres par référence de GeomAPI_ProjectPointOnSurf ne passent pas embind).
  const normalNear = (f, P) => {
    try {
      const sas = new oc.ShapeAnalysis_Surface(oc.BRep_Tool.Surface_2(f));
      const uv = sas.ValueOfUV(P, 1e-7);
      const sa = new oc.BRepAdaptor_Surface_2(f, false);
      const pp = new oc.BRepLProp_SLProps_1(sa, uv.X(), uv.Y(), 1, 1e-9);
      let n = pp.IsNormalDefined() ? xyz(pp.Normal()) : null;
      if (n && f.Orientation_1() === oc.TopAbs_Orientation.TopAbs_REVERSED) n = n.map(x => -x);
      pp.delete(); sa.delete(); sas.delete();
      return n;
    } catch (_) { return null; }
  };
  const chordOf = (f, t, defl, ref) => {
    if (!t) return defl;
    try {
      const S = oc.BRep_Tool.Surface_2(f);
      const sd = (q) => { const pr = new oc.GeomAPI_ProjectPointOnSurf_2(P3(q[0], q[1], q[2]), S, ALGO); const r = pr.NbPoints() > 0 ? pr.LowerDistance() : -1; pr.delete(); return r; };
      const vtol = Math.max(2e-6 * ref, 0.02 * defl);
      for (let i = 0; i < 3; i++) { const d = sd(t[i]); if (d < 0 || d > vtol) return defl; }
      const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      const q = [[(t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][1] + t[1][1] + t[2][1]) / 3, (t[0][2] + t[1][2] + t[2][2]) / 3], mid(t[0], t[1]), mid(t[1], t[2]), mid(t[2], t[0])];
      let m = 0; for (const x of q) { const d = sd(x); if (d < 0) return defl; m = Math.max(m, d); }
      return m;
    } catch (_) { return defl; }
  };
  const edgeJson = (pc, e, dist) => {
    const o = { success: true, kind: 'edge', id: pc.me.index(e) }, fr = {};
    analyseEdge(e, o, fr);
    o.dist = dist; o.off = Math.max(1.25 * pc.defl, 1e-6 * Math.max(1, pc.diag));
    o.snaps = snaps(e, false); o.poly = edgePoly(e, Math.max(1e-3, pc.diag * 2e-4));
    return o;
  };
  const faceJson = (pc, f, dist, chord, lite) => {
    const o = { success: true, kind: 'face', id: pc.mf.index(f) }, fr = {};
    analyseFace(f, o, fr);
    o.dist = dist; o.chord = chord; o.off = Math.max(0.75 * pc.defl, 2.5 * chord, 1e-6 * Math.max(1, pc.diag));
    o.snaps = snaps(f, true);
    if (!lite) {
      o.mesh = faceMesh(f, 0.5 * pc.defl);
      const pd = Math.max(1e-3, pc.diag * 2e-4); o.edges = [];
      const ex = new oc.TopExp_Explorer_2(f, TA.TopAbs_EDGE, TA.TopAbs_SHAPE);
      while (ex.More()) { const ed = oc.TopoDS.Edge_1(ex.Current()); if (!oc.BRep_Tool.Degenerated(ed) && !oc.BRep_Tool.IsClosed_2(ed, f)) o.edges.push(edgePoly(ed, pd)); ex.Next(); } ex.delete();
    }
    return o;
  };
  const vec = (s, n) => { if (s == null) return null; const a = String(s).split(',').map(Number); return a.length === n && a.every(isFinite) ? a : null; };
  const fail = (why, stale) => Object.assign({ success: false, error: why }, stale ? { stale: true } : {});
  const pick = (q, reg) => {
    const p = vec(q.p, 3); if (!p) return fail('bad point');
    const tv = vec(q.tri, 9), tri = tv ? [tv.slice(0, 3), tv.slice(3, 6), tv.slice(6, 9)] : null;
    const tol = +q.tol > 0 ? +q.tol : 0, nv = vec(q.n, 3), lite = q.mesh === '0';
    const pc = partOf(q.ref, reg); if (!pc) return fail('exact geometry no longer held by the engine', true);
    const P = P3(p[0], p[1], p[2]), V = new oc.BRepBuilderAPI_MakeVertex(P).Shape();
    let sup, dmin, st;
    { const d = dss(V, pc.skin); if (!d.IsDone() || d.NbSolution() < 1) { d.delete(); return fail('no face under the point'); } dmin = d.Value(); sup = d.SupportOnShape2(1); st = d.SupportTypeShape2(1); d.delete(); }
    const cands = [];
    const addCand = (f) => { if (!cands.some(c => c.IsSame(f))) cands.push(oc.TopoDS.Face_1(f)); };
    const ef = () => edgeFacesOf(pc);
    const ancestorsOf = (s) => {
      if (s.ShapeType() === TA.TopAbs_EDGE) { const i = pc.me.index(s); for (const f of ef().get(i) || []) addCand(f); }
      else if (s.ShapeType() === TA.TopAbs_VERTEX) { for (const f of pc.mf.list) { const ex = new oc.TopExp_Explorer_2(f, TA.TopAbs_VERTEX, TA.TopAbs_SHAPE); while (ex.More()) { if (ex.Current().IsSame(s)) { addCand(f); break; } ex.Next(); } ex.delete(); } }
    };
    const N = nv && Math.hypot(...nv) > 1e-12 ? nv.map(x => x / Math.hypot(...nv)) : null;
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    if (st === SUP.BRepExtrema_IsInFace) {
      addCand(sup);
      const n0 = N ? normalNear(cands[0], P) : null;
      if (n0 && Math.abs(dot(n0, N)) < 0.9) { const ex = new oc.TopExp_Explorer_2(cands[0], TA.TopAbs_EDGE, TA.TopAbs_SHAPE); while (ex.More()) { ancestorsOf(ex.Current()); ex.Next(); } ex.delete(); }
    } else ancestorsOf(sup);
    if (!cands.length) return fail('no face under the point');
    const slack = Math.max(1e-6 * Math.max(1, pc.diag), Math.max(2 * pc.defl, 0.5 * tol));
    let face = cands[0], dFace = dmin;
    if (cands.length > 1) {
      let bS = -1, bD = 1e300;
      for (const c of cands) {
        const d = distTo(V, c); if (d > dmin + slack) continue;
        let score = 0; const nc = N ? normalNear(c, P) : null; if (nc) score = Math.abs(dot(nc, N));
        if (score > bS + 0.02 || (Math.abs(score - bS) <= 0.02 && d < bD)) { bS = score; bD = d; face = c; dFace = d; }
      }
    }
    // Arête : à l'écran (rayon de la caméra) si le client l'envoie, sinon à tol du point.
    let edge = null, dEdge = 1e300, pxEdge = 1e300;
    const ro = vec(q.ro, 3), rd = vec(q.rd, 3), kpx = +q.k > 0 ? +q.k : 0, tolpx = +q.tolpx > 0 ? +q.tolpx : 7;
    const hasRay = !!(ro && rd && kpx);
    if (hasRay && Math.hypot(...rd) > 1e-12) {
      const D = rd.map(x => x / Math.hypot(...rd)), O = ro;
      const tHit = (p[0] - O[0]) * D[0] + (p[1] - O[1]) * D[1] + (p[2] - O[2]) * D[2];
      const margin = Math.max(2 * pc.defl, 0.002 * Math.abs(tHit)), L = tHit + margin + 1;
      const ray = new oc.BRepBuilderAPI_MakeEdge_3(P3(O[0], O[1], O[2]), P3(O[0] + D[0] * L, O[1] + D[1] * L, O[2] + D[2] * L)).Edge();
      const around = [face];
      { const ex = new oc.TopExp_Explorer_2(face, TA.TopAbs_EDGE, TA.TopAbs_SHAPE); while (ex.More()) { for (const f of ef().get(pc.me.index(ex.Current())) || []) if (!around.some(g => g.IsSame(f))) around.push(oc.TopoDS.Face_1(f)); ex.Next(); } ex.delete(); }
      const done = new Set();
      for (const f of around) {
        const ex = new oc.TopExp_Explorer_2(f, TA.TopAbs_EDGE, TA.TopAbs_SHAPE);
        while (ex.More()) {
          const ed = oc.TopoDS.Edge_1(ex.Current()); ex.Next();
          const ix = pc.me.index(ed); if (done.has(ix)) continue; done.add(ix);
          if (oc.BRep_Tool.Degenerated(ed) || oc.BRep_Tool.IsClosed_2(ed, f)) continue;
          const b = bboxOf(ed); if (!b) continue;
          const c = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2], rad = 0.5 * Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]);
          const oc_ = [c[0] - O[0], c[1] - O[1], c[2] - O[2]], tc = dot(oc_, D);
          const dc = Math.hypot(oc_[0] - D[0] * tc, oc_[1] - D[1] * tc, oc_[2] - D[2] * tc);
          if (tc + rad <= 0 || (dc - rad) > tolpx * kpx * (tc + rad)) continue;
          const d = dss(ed, ray); if (!d.IsDone() || d.NbSolution() < 1) { d.delete(); continue; }
          const pr = xyz(d.PointOnShape2(1)), t = (pr[0] - O[0]) * D[0] + (pr[1] - O[1]) * D[1] + (pr[2] - O[2]) * D[2], val = d.Value(); d.delete();
          if (t <= 1e-9 || t > tHit + margin) continue;
          const px = val / (kpx * t);
          if (px < pxEdge) { pxEdge = px; edge = ed; dEdge = distTo(V, ed); }
        }
        ex.delete();
      }
    } else {
      const ex = new oc.TopExp_Explorer_2(face, TA.TopAbs_EDGE, TA.TopAbs_SHAPE);
      while (ex.More()) { const ed = oc.TopoDS.Edge_1(ex.Current()); ex.Next(); if (oc.BRep_Tool.Degenerated(ed) || oc.BRep_Tool.IsClosed_2(ed, face)) continue; const d = distTo(V, ed); if (d < dEdge) { dEdge = d; edge = ed; } }
      ex.delete();
    }
    if (edge && (hasRay ? pxEdge <= tolpx : dEdge <= tol)) return edgeJson(pc, edge, dEdge);
    const chord = chordOf(face, tri, pc.defl, Math.hypot(...p) + pc.diag);
    return faceJson(pc, face, dFace, chord, lite);
  };
  const entity = (q, reg) => {
    const pc = partOf(q.ref, reg); if (!pc) return fail('exact geometry no longer held by the engine', true);
    const id = parseInt(q.id, 10);
    if (q.kind === 'edge') { if (!(id >= 1 && id <= pc.me.list.length)) return fail('unknown entity', true); return edgeJson(pc, oc.TopoDS.Edge_1(pc.me.list[id - 1]), 0); }
    if (q.kind !== 'face' || !(id >= 1 && id <= pc.mf.list.length)) return fail('unknown entity', true);
    return faceJson(pc, oc.TopoDS.Face_1(pc.mf.list[id - 1]), 0, pc.defl, q.mesh === '0');
  };
  const volume = (q, reg) => {
    const pc = partOf(q.ref, reg); if (!pc) return fail('exact geometry no longer held by the engine', true);
    // Intégration adaptative (1e-12), comme MEDUSA ; Gauss par défaut si la pièce porte
    // des surfaces décalées (l'adaptative y dérive, cf. measure::volume).
    let offset = false;
    { const fx = new oc.TopExp_Explorer_2(pc.part, TA.TopAbs_FACE, TA.TopAbs_SHAPE);
      while (fx.More() && !offset) { try { const sa = new oc.BRepAdaptor_Surface_2(oc.TopoDS.Face_1(fx.Current()), false); offset = sa.GetType() === ST.GeomAbs_OffsetSurface; sa.delete(); } catch (_) {} fx.Next(); } fx.delete(); }
    let v = 0, nb = 0, err = 0;
    const vol = (sh) => { const g = new oc.GProp_GProps_1(); let e = 0; if (offset) oc.BRepGProp.VolumeProperties_1(sh, g, false, false, false); else e = oc.BRepGProp.VolumeProperties_2(sh, g, 1e-12, true, false); const m = Math.abs(g.Mass()); g.delete(); err = Math.max(err, e || 0); return m; };
    const ex = new oc.TopExp_Explorer_2(pc.part, TA.TopAbs_SOLID, TA.TopAbs_SHAPE);
    while (ex.More()) { v += vol(ex.Current()); nb++; ex.Next(); }
    ex.delete();
    if (nb === 0) { const sx = new oc.TopExp_Explorer_2(pc.part, TA.TopAbs_SHELL, TA.TopAbs_SHAPE); while (sx.More()) { if (oc.BRep_Tool.IsClosed_1(sx.Current())) { v += vol(sx.Current()); nb++; } sx.Next(); } sx.delete(); }
    const o = { success: true, kind: 'volume', bodies: nb };
    if (nb > 0 && v > 0 && isFinite(v)) { o.volume = v; o.err = err; }
    return o;
  };
  const pair = (q, regs) => {
    const E = [];
    for (const key of ['a', 'b']) {
      const v = String(q[key] || '');
      if (v.startsWith('pt|')) { const c = vec(v.slice(3), 3); if (!c) return fail('bad point'); E.push({ kind: 'point', s: new oc.BRepBuilderAPI_MakeVertex(P3(c[0], c[1], c[2])).Shape(), f: { kind: 'point', p: c } }); continue; }
      const parts_ = v.split('|'); if (parts_.length < 4) return fail('bad entity');
      const ref = parts_[0], kind = parts_[1], id = parseInt(parts_[2], 10), m = vec(parts_.slice(3).join('|'), 16);
      if ((kind !== 'face' && kind !== 'edge') || !m) return fail('bad entity');
      const pc = partOf(ref, regs[ref]); if (!pc) return fail('exact geometry no longer held by the engine', true);
      const mx = kind === 'edge' ? pc.me : pc.mf;
      if (!(id >= 1 && id <= mx.list.length)) return fail('unknown entity', true);
      const a = [[m[0], m[4], m[8]], [m[1], m[5], m[9]], [m[2], m[6], m[10]]];
      const det = a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
      if (!(Math.abs(det) > 1e-18)) return fail('stretched body: no exact measurement');
      const sc = Math.cbrt(Math.abs(det));
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { let d = 0; for (let k = 0; k < 3; k++) d += a[k][i] * a[k][j]; if (Math.abs(d - (i === j ? sc * sc : 0)) > 1e-6 * sc * sc) return fail('stretched body: no exact measurement'); }
      const tr = new oc.gp_Trsf_1(); tr.SetValues(a[0][0], a[0][1], a[0][2], m[12], a[1][0], a[1][1], a[1][2], m[13], a[2][0], a[2][1], a[2][2], m[14]);
      const bt = new oc.BRepBuilderAPI_Transform_2(mx.list[id - 1], tr, true); const s = bt.Shape(); bt.delete();
      const fr = {}, dummy = {};
      if (kind === 'edge') analyseEdge(oc.TopoDS.Edge_1(s), dummy, fr); else analyseFace(oc.TopoDS.Face_1(s), dummy, fr);
      E.push({ kind, s, f: fr });
    }
    const o = { success: true };
    { const d = dss(E[0].s, E[1].s); if (d.IsDone() && d.NbSolution() > 0) { o.min = d.Value(); o.pa = xyz(d.PointOnShape1(1)); o.pb = xyz(d.PointOnShape2(1)); } d.delete(); }
    const A = E[0].f, B = E[1].f, dot = (x, y) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
    const cross = (x, y) => [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
    const sub = (x, y) => [x[0] - y[0], x[1] - y[1], x[2] - y[2]];
    const directed = (f) => f.kind === 'plane' || f.kind === 'axis' || f.kind === 'line';
    if (directed(A) && directed(B)) {
      const c = Math.min(1, Math.abs(dot(A.d, B.d))), planeAxis = (A.kind === 'plane') !== (B.kind === 'plane');
      let ang = Math.acos(c); if (planeAxis) ang = Math.PI / 2 - ang;
      o.angle = ang * 180 / Math.PI; o.angleOf = (A.kind === 'plane' && B.kind === 'plane') ? 'planes' : planeAxis ? 'axis-plane' : 'axes';
      const w = sub(B.p, A.p);
      if (A.kind === 'plane' && B.kind === 'plane') { if (1 - c < 1e-9) { o.parallel = 'planes'; o.pdist = Math.abs(dot(w, A.d)); } }
      else if (!planeAxis) {
        if (1 - c < 1e-9) { o.parallel = 'axes'; o.pdist = Math.hypot(...cross(w, A.d)); }
        else { const x = cross(A.d, B.d); o.axisDist = Math.abs(dot(w, x)) / Math.hypot(...x); }
      } else if (c < 1e-6) { const Pl = A.kind === 'plane' ? A : B, L = A.kind === 'plane' ? B : A; o.parallel = 'axis-plane'; o.pdist = Math.abs(dot(sub(L.p, Pl.p), Pl.d)); }
    }
    const pointTo = (Pt, F, plane, axis) => { const w = sub(Pt, F.p); if (F.kind === 'plane') o[plane] = Math.abs(dot(w, F.d)); else if (F.kind === 'axis' || F.kind === 'line') o[axis] = Math.hypot(...cross(w, F.d)); };
    const clickA = A.kind === 'point' && !A.hasCenter, clickB = B.kind === 'point' && !B.hasCenter;
    if (clickA && !clickB) pointTo(A.p, B, 'pointPlane', 'pointAxis');
    else if (clickB && !clickA) pointTo(B.p, A, 'pointPlane', 'pointAxis');
    else if (A.hasCenter && !B.hasCenter) pointTo(A.c, B, 'centerPlane', 'centerAxis');
    else if (B.hasCenter && !A.hasCenter) pointTo(B.c, A, 'centerPlane', 'centerAxis');
    if (A.hasCenter && B.hasCenter) o.centerDist = Math.hypot(...sub(A.c, B.c));
    return o;
  };
  // ── [24/11, étape 6] Épaissir une tôle (port de GET /thicken) ──────────────
  // probe : jusqu'à 32 points de la peau et la normale de leur face (côté « out ») ;
  // thicken : MakeThickSolidBySimple (both : peau décalée de -t/2 puis épaissie de t),
  // résultat vérifié (solide, BRepCheck, volume > 0), puis rendu en texte STEP : le
  // client le garde comme un fichier importé (nouvelle étiquette « w ») — mesure et
  // exports exacts du corps épaissi, comme la référence que MEDUSA crée.
  const thick = (q, reg) => {
    const pc = partOf(q.ref, reg); if (!pc) return fail('exact geometry no longer held by the engine', true);
    { const ex = new oc.TopExp_Explorer_2(pc.part, TA.TopAbs_SOLID, TA.TopAbs_SHAPE); const has = ex.More(); ex.delete();
      if (has) return fail('this body is already a solid: only an open surface (sheet body) can be thickened'); }
    if (q.probe === '1') {
      const probes = [], F = pc.mf.list, n = F.length, want = Math.min(32, n);
      for (let k = 0; k < want; k++) {
        const f = oc.TopoDS.Face_1(F[Math.floor(k * n / want)]);
        try {
          const su = new oc.BRepAdaptor_Surface_2(f, true);
          const u0 = su.FirstUParameter(), u1 = su.LastUParameter(), v0 = su.FirstVParameter(), v1 = su.LastVParameter();
          for (let i = 0; i < 25; i++) {
            const u = u0 + (u1 - u0) * (0.5 + 0.2 * ((i % 5) - 2)), v = v0 + (v1 - v0) * (0.5 + 0.2 * (Math.floor(i / 5) - 2));
            const fc = new oc.BRepClass_FaceClassifier_3(f, new oc.gp_Pnt2d_3(u, v), 1e-7);
            const inside = fc.State() === oc.TopAbs_State.TopAbs_IN; fc.delete();
            if (!inside) continue;
            const pp = new oc.BRepLProp_SLProps_1(su, u, v, 1, 1e-9);
            if (!pp.IsNormalDefined()) { pp.delete(); continue; }
            let nn = xyz(pp.Normal()); if (f.Orientation_1() === oc.TopAbs_Orientation.TopAbs_REVERSED) nn = nn.map(x => -x);
            probes.push(xyz(pp.Value()).concat(nn)); pp.delete();   // [px,py,pz,nx,ny,nz], comme MEDUSA
            break;
          }
          su.delete();
        } catch (_) {}
      }
      return { success: true, probes };
    }
    const t = +q.t, side = q.side || 'out';
    if (!(t > 0) || !isFinite(t) || t > 1e5) return fail('thickness must be a positive number of mm');
    if (side !== 'out' && side !== 'in' && side !== 'both') return fail('side must be out, in or both');
    const skins = [];
    { const ex = new oc.TopExp_Explorer_2(pc.part, TA.TopAbs_SHELL, TA.TopAbs_SHAPE); while (ex.More()) { skins.push(ex.Current()); ex.Next(); } ex.delete(); }
    { const ex = new oc.TopExp_Explorer_2(pc.part, TA.TopAbs_FACE, TA.TopAbs_SHELL);
      while (ex.More()) { const b = new oc.BRep_Builder(), sh = new oc.TopoDS_Shell(); b.MakeShell(sh); b.Add(sh, ex.Current()); skins.push(sh); ex.Next(); } ex.delete(); }
    if (!skins.length) return fail('this body has no face to thicken');
    const B = new oc.BRep_Builder(), all = new oc.TopoDS_Compound(); B.MakeCompound(all);
    let nSolid = 0, vol = 0; const mom = [0, 0, 0]; let one = null;
    for (const skin0 of skins) {
      let skin = skin0, off = side === 'in' ? -t : t;
      if (side === 'both') {
        const mo = new oc.BRepOffsetAPI_MakeOffsetShape_1(); mo.PerformBySimple(skin, -0.5 * t);
        if (!mo.IsDone()) return fail('OCCT could not offset the surface by half the thickness');
        skin = mo.Shape(); off = t;
      }
      const mk = new oc.BRepOffsetAPI_MakeThickSolid_1(); mk.MakeThickSolidBySimple(skin, off); mk.Build();
      if (!mk.IsDone() || mk.Shape().IsNull()) return fail('OCCT could not thicken this surface (try a smaller thickness)');
      const ex = new oc.TopExp_Explorer_2(mk.Shape(), TA.TopAbs_SOLID, TA.TopAbs_SHAPE);
      while (ex.More()) {
        const so = oc.TopoDS.Solid_1(ex.Current());
        try { oc.BRepLib.OrientClosedSolid(so); } catch (_) {}
        const g = new oc.GProp_GProps_1(); oc.BRepGProp.VolumeProperties_1(so, g, false, false, false);
        const m = g.Mass(); if (!(m > 0) || !isFinite(m)) { g.delete(); return fail('the thickened body has no positive volume (the offset folds over itself: try a smaller thickness)'); }
        const c = xyz(g.CentreOfMass()); g.delete();
        vol += m; mom[0] += c[0] * m; mom[1] += c[1] * m; mom[2] += c[2] * m;
        B.Add(all, so); one = so; nSolid++; ex.Next();
      }
      ex.delete(); mk.delete();
    }
    if (!nSolid) return fail('OCCT returned no solid');
    const result = nSolid === 1 ? one : all;
    { const an = new oc.BRepCheck_Analyzer(result, true); const ok = an.IsValid_2 ? an.IsValid_2() : an.IsValid_1(); an.delete();
      if (!ok) return fail('the thickened body is not a valid solid (the offset intersects itself: try a smaller thickness)'); }
    let faces = 0; { const ex = new oc.TopExp_Explorer_2(result, TA.TopAbs_FACE, TA.TopAbs_SHAPE); while (ex.More()) { faces++; ex.Next(); } ex.delete(); }
    // Texte STEP du solide (repère du fichier source), relu pour vérification.
    const w = new oc.STEPControl_Writer_1();
    if (w.Transfer(result, oc.STEPControl_StepModelType.STEPControl_AsIs, true) !== oc.IFSelect_ReturnStatus.IFSelect_RetDone) return fail('OCCT could not write the thickened body');
    w.Write('/thick.stp'); w.delete();
    const step = oc.FS.readFile('/thick.stp', { encoding: 'utf8' });
    let back = -1;
    try { const rd = new oc.STEPControl_Reader_1(); if (rd.ReadFile('/thick.stp') === oc.IFSelect_ReturnStatus.IFSelect_RetDone) { rd.TransferRoots(); const g = new oc.GProp_GProps_1(); oc.BRepGProp.VolumeProperties_1(rd.OneShape(), g, false, false, false); back = g.Mass(); g.delete(); } rd.delete(); } catch (_) {}
    try { oc.FS.unlink('/thick.stp'); } catch (_) {}
    if (!(Math.abs(back - vol) <= 1e-4 * vol)) return fail('the thickened body does not read back identically (' + back + ' vs ' + vol + ')');
    // Contrôle de plus que MEDUSA : le volume exact doit être celui du maillage épaissi
    // par NASSCAD (vexp). Le décalage « simple » d'OCCT ne vaut que pour des peaux lisses :
    // sur des arêtes vives (boîte ouverte) il rend un solide BRepCheck-valide mais faux.
    const vexp = +q.vexp;
    if (vexp > 0 && Math.abs(vol - vexp) > 0.03 * vexp) return fail('the exact offset does not match the thickened mesh (' + (100 * (vol / vexp - 1)).toFixed(1) + ' % volume: sharp edges are not supported by the simple offset)');
    return { success: true, step, volume: vol, faces, centroid: mom.map(x => x / vol) };
  };
  return {
    hasSrc: (tag) => srcs.has(tag),
    loadSrc,
    run: (q, regs) => {
      try {
        if (q.op === 'pick') return pick(q, regs[q.ref]);
        if (q.op === 'entity') return entity(q, regs[q.ref]);
        if (q.op === 'volume') return volume(q, regs[q.ref]);
        if (q.op === 'pair') return pair(q, regs);
        if (q.op === 'thicken') return thick(q, regs[q.ref]);
        return fail('unknown op');
      } catch (e) { return fail((e && e.message) || String(e)); }
    }
  };
}

// ── [24/11] Worker de l'export exact (même chargement d'OCCT que la couture IGES) ──
// Corps du Worker : jamais appelé ici, seulement sérialisé (toString) dans un Blob,
// avec _stepExactExtract et _stepExactCore.
function _stepExactWorkerBody(){
  self.onmessage = async (ev) => {
    const d = ev.data;
    const post = (m) => self.postMessage(m);
    let oc;
    try {
      const opts = { print: () => {}, printErr: () => {} };
      if (d.module) opts.instantiateWasm = (imports, ok) => { WebAssembly.instantiate(d.module, imports).then((inst) => ok(inst, d.module), (e) => post({ type: 'error', msg: 'OCCT kernel failed to start: ' + ((e && e.message) || e) })); return {}; };
      else opts.wasmBinary = d.wasm;
      oc = await (new Function(d.code + '\nreturn opencascade;')())(opts);
      d.code = null; d.wasm = null;
    } catch (e) { post({ type: 'error', msg: 'OCCT kernel failed to start: ' + ((e && e.message) || e) }); return; }
    // [25/11] couleurs de faces d'un import sans MEDUSA (cf. _stepFaceColours)
    if (d.fcol) {
      try { post({ type: 'done', r: _stepFaceColours(oc, new Uint8Array(d.fcol)) }); }
      catch (e) { post({ type: 'error', msg: (e && e.message) || String(e) }); }
      return;
    }
    try {
      const files = d.files.map(f => ({ tag: f.tag, bytes: new Uint8Array(f.buf) }));
      const r = _stepExactCore(oc, files, d.targets || [], d.csg || [], (msg, frac) => post({ type: 'progress', msg, frac }), d.iges || null);
      post({ type: 'done', r });
    } catch (e) { post({ type: 'error', msg: (e && e.message) || String(e) }); }
  };
}
// Réel STEP à pleine précision (les coordonnées d'un B-Rep exact ne se
// tronquent pas à 6 décimales comme celles d'un maillage).
function _stepExactNum(v){
  if(!isFinite(v) || Math.abs(v) < 1e-300) v = 0;
  let t = String(+v.toPrecision(15));
  if(t.indexOf('.') < 0) t = t.replace(/^(-?\d+)/, '$1.');
  return t.replace('e', 'E');
}
// Aire, centre de la peau et boîte d'une géométrie, points passés par f (i → [x,y,z]).
function _stepExactProps(g, f){
  const pa = g.attributes.position.array, ix = g.index ? g.index.array : null;
  const nV = pa.length / 3, bb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for(let i = 0; i < nV; i++){ const p = f(i); for(let a = 0; a < 3; a++){ if(p[a] < bb[a]) bb[a] = p[a]; if(p[a] > bb[a + 3]) bb[a + 3] = p[a]; } }
  const nT = ix ? Math.floor(ix.length / 3) : Math.floor(nV / 3);
  let A = 0, cx = 0, cy = 0, cz = 0;
  for(let t = 0; t < nT; t++){
    const a = f(ix ? ix[t * 3] : t * 3), b = f(ix ? ix[t * 3 + 1] : t * 3 + 1), c = f(ix ? ix[t * 3 + 2] : t * 3 + 2);
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const w = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    A += w; cx += w * (a[0] + b[0] + c[0]) / 3; cy += w * (a[1] + b[1] + c[1]) / 3; cz += w * (a[2] + b[2] + c[2]) / 3;
  }
  return { bb, area: A, cg: A > 0 ? [cx / A, cy / A, cz / A] : [0, 0, 0] };
}
// Corps importé : propriétés dans le repère du FICHIER (mm, Z-up) — géométrie de
// l'import (empreinte vérifiée), moins le centrage, bascule inverse de YUP.
function _stepExactFileProps(so){
  const R = so._medusaRef, pa = so.mesh.geometry.attributes.position.array;
  const ox = R.off[0], oy = R.off[1], oz = R.off[2];
  return _stepExactProps(so.mesh.geometry, (i) => [pa[i * 3] - ox, -(pa[i * 3 + 2] - oz), pa[i * 3 + 1] - oy]);
}
function _stepExactTarget(so, k){
  return Object.assign({ k, tag: String(so._medusaRef.ref).split(':')[0], m: _stepExactMatrix(so) }, _stepExactFileProps(so));
}
// Opérande d'un CSG : un corps importé sans MEDUSA, inchangé, garde de quoi
// retrouver son B-Rep à l'export (appelé par doCSG au moment du snapshot).
function _stepExactSnap(o){
  try{
    const R = o && o._medusaRef;
    // [24/11] Boîte creuse : ses largeurs ne sont pas dans l'instantané CSG (seule sa géométrie l'est).
    if(o && o.type === 'hollowbox') return { _hbox: [o.hboxOw, o.hboxIw] };
    if(!R || !/^w[0-9a-f]{32}:/.test(String(R.ref || '')) || !_stepExactUsable(o)) return {};
    return { _xref: { ref: R.ref, off: R.off.slice(0, 3), tgt: _stepExactFileProps(o) } };
  }catch(_){ return {}; }
}
// Arbre CSG d'un corps → recette exacte pour le Worker, dans le repère de SORTIE
// STEP ; null si une feuille n'a pas d'équivalent exact (le corps reste en maillage).
// Placements : ceux de l'arbre de construction (_csgRootCg, _csgSubM, _m4Of).
function _stepExactCsgSpec(so){
  if(typeof _csgTree === 'undefined' || !(_csgTree instanceof Map) || typeof _csgActive !== 'function') return null;
  const node = _csgTree.get(so.id);
  if(!node || so._medusaRef) return null;
  so.mesh.updateMatrixWorld(true);
  const CV = new THREE.Matrix4().set(1,0,0,0, 0,0,-1,0, 0,1,0,0, 0,0,0,1);
  const YUP = new THREE.Matrix4().set(1,0,0,0, 0,0,1,0, 0,-1,0,0, 0,0,0,1);
  const cg = _csgRootCg(so, node);
  const W = CV.clone().multiply(so.mesh.matrixWorld).multiply(new THREE.Matrix4().makeTranslation(-cg[0], -cg[1], -cg[2]));
  const rows = (M) => { const e = M.elements; return [e[0], e[4], e[8], e[12], e[1], e[5], e[9], e[13], e[2], e[6], e[10], e[14]]; };
  const tags = new Set(), H = 20;            // PS : taille de base des primitives (makeGeo)
  let why = null;
  const leaf = (c, P) => {
    const M = P.clone().multiply(_m4Of(c));
    if(c._xref){
      const tag = String(c._xref.ref).split(':')[0];
      if(!_stepExactSources.has(tag)){ why = 'source file of an imported operand no longer in memory'; return null; }
      tags.add(tag);
      return { k: 'ref', tag, tgt: c._xref.tgt,
               m: rows(M.clone().multiply(new THREE.Matrix4().makeTranslation(c._xref.off[0], c._xref.off[1], c._xref.off[2])).multiply(YUP)) };
    }
    // [25/11] Trois chemins, du plus fidèle au plus général :
    //   1. forme analytique à ses cotes (cylindre, sphère, tore…), placée rigidement ;
    //   2. opérande en miroir : la même, retournée en x local avant le placement
    //      (THREE.Matrix4.decompose met le signe du déterminant sur x) — toujours analytique ;
    //   3. déformée (échelle non uniforme sur une forme courbe, cisaillement hérité
    //      d'un parent) : la forme à ses cotes natives, puis la matrice complète
    //      (gp_GTrsf) — ses faces deviennent des B-splines, exactes elles aussi.
    const t = _m4Trs(M);
    const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
    if(t){
      const a = [Math.abs(t.s.x), Math.abs(t.s.y), Math.abs(t.s.z)];
      const m = rows(new THREE.Matrix4().compose(t.p, t.q, new THREE.Vector3(1, 1, 1)));
      if(M.determinant() > 0){ const s = spec(c, a, m, M); if(s) return s; }
      else if(t.s.x < 0){
        const s = spec(c, a, I, M);
        if(s) return s.k === 'poly' ? s : { k: 'mir', node: s, m };
      }
    }
    const nat = spec(c, [1, 1, 1], I, M);
    if(nat){ if(nat.k === 'poly') return nat; return { k: 'gt', node: nat, M: rows(M) }; }
    if(!why) why = 'no exact equivalent for a "' + c.type + '" operand';
    return null;
  };
  // Forme exacte d'un opérande à l'échelle a (valeurs absolues), placée par m (lignes 3×4) ;
  // null si elle n'a pas d'équivalent à cette échelle. M : matrice complète (polyèdres).
  const spec = (c, a, m, M) => {
    const pos = true, eq = (x, y) => Math.abs(x - y) <= 1e-9 * Math.max(x, y);
    switch(c.type){
      case 'cube': return { k: 'box', d: [H * a[0], H * a[1], H * a[2]], m };
      case 'sphere': if(eq(a[0], a[1]) && eq(a[0], a[2])) return { k: 'sphere', r: H / 2 * a[0], m }; break;
      case 'cylinder': if(eq(a[0], a[2])) return { k: 'cyl', r: H / 2 * a[0], h: H * a[1], m }; break;
      case 'cone': if(eq(a[0], a[2]) && t.s.y > 0) return { k: 'cone', r: H / 2 * a[0], h: H * a[1], m }; break;
      // [24/11] Primitives à faces courbes : mêmes repères locaux que makeGeo / _makeTube /
      // _makeHalfSphere / _makeRoofArc / _makeHollowBox (avant mise à l'échelle), et pour les
      // générateurs ceux du Deep Re-run (_makeLatheGeo + H/2, _makeArcSphereGeo + R).
      // Formes non symétriques : refusées si l'opérande est en miroir (déterminant < 0).
      case 'tube': if(eq(a[0], a[2])){
        const ro = (c.tubeRo != null ? c.tubeRo : H / 2) * a[0], ri = (c.tubeRi != null ? c.tubeRi : H / 4) * a[0];
        if(ro > ri && ri >= 0) return { k: 'tube', ro, ri, h: H * a[1], m };
      } break;
      case 'halfsphere': if(eq(a[0], a[1]) && eq(a[0], a[2]) && pos) return { k: 'hemi', r: H / 2 * a[0], cy: -H / 2 * a[1], m }; break;
      case 'roofarc': if(eq(a[0], a[1]) && pos) return { k: 'rarc', r: H / 2 * a[0], cy: -H / 2 * a[1], len: H * a[2], m }; break;
      case 'hollowbox': if(pos && Array.isArray(c._hbox)){
        const ow = c._hbox[0] != null ? c._hbox[0] : H / 2, iw = c._hbox[1] != null ? c._hbox[1] : H / 4;
        if(ow > iw && iw >= 0) return { k: 'hbox', o: [ow * a[0], H * a[1], ow * a[2]], i: [iw * a[0], iw * a[2]], m };
      } break;
      case 'csg': {
        const gp = c.genParams || {};
        if(c.genType === 'lathe' && gp.R > 0 && gp.H > 0 && eq(a[0], a[2]) && pos)
          return { k: 'lathe', r: gp.R * a[0], h: gp.H * a[1], arc: Math.min(360, Math.max(1, gp.arc || 360)), m };
        if(c.genType === 'arcsphere' && gp.R > 0 && eq(a[0], a[1]) && eq(a[0], a[2]) && pos)
          return { k: 'asph', r: gp.R * a[0], arc: Math.min(360, Math.max(1, gp.arc || 360)), m };
        break;
      }
      case 'pyramid': case 'wedge': case 'roof': case 'tetrahedron': {
        // Faces planes : le maillage de makeGeo EST la forme exacte, quelle que soit la matrice.
        if(!M) return null;
        let g = makeGeo(c.type, H, _getSEGCSG());
        if(g.index){ const n = g.toNonIndexed(); g.dispose(); g = n; }
        const pa = g.attributes.position, v = new THREE.Vector3(), tris = new Array(pa.count * 3);
        const flip = M.determinant() < 0;
        for(let i = 0; i < pa.count; i++){
          const j = flip ? (i - i % 3) + [0, 2, 1][i % 3] : i;
          v.fromBufferAttribute(pa, j).applyMatrix4(M);
          tris[i * 3] = v.x; tris[i * 3 + 1] = v.y; tris[i * 3 + 2] = v.z;
        }
        g.dispose();
        return { k: 'poly', tris };
      }
    }
    return null;
  };
  const walk = (nd, P) => {
    const { act, mix, op } = _csgActive(nd);
    if(!act.length) return null;
    const kids = [];
    for(const c of act){
      let k;
      if(c._csgTree){ const sm = _csgSubM(c); k = walk(c._csgTree, sm ? P.clone().multiply(sm) : P); }
      else k = leaf(c, P);
      if(!k) return null;
      k.hole = !!c.isHole;
      kids.push(k);
    }
    return { op, mix, kids };
  };
  const tree = walk(node, W);
  if(!tree) return { why: why || 'unsupported construction' };
  const ME = CV.clone().multiply(so.mesh.matrixWorld), pa = so.mesh.geometry.attributes.position.array, v = new THREE.Vector3();
  const tgt = _stepExactProps(so.mesh.geometry, (i) => { v.set(pa[i * 3], pa[i * 3 + 1], pa[i * 3 + 2]).applyMatrix4(ME); return [v.x, v.y, v.z]; });
  // [24/11] Couleurs par face du résultat (opérandes de couleurs différentes, faces repeintes) :
  // centres et normales des triangles dans le repère de sortie, indice de couleur de chacun.
  let fc = null;
  const st = typeof _faceStyle === 'function' ? _faceStyle(so) : {};
  if(st.faceCols && new Set(st.faceCols).size > 1){
    const g = so.mesh.geometry, I = g.index, n = (I ? I.count : g.attributes.position.count) / 3;
    const c = new Float32Array(n * 3), nr = new Float32Array(n * 3), ci = new Uint16Array(n).fill(0xffff);
    for(let i = 0; i + 2 < st.faceGrp.length; i += 3){
      const t0 = Math.floor(st.faceGrp[i] / 3), t1 = Math.min(n, Math.floor((st.faceGrp[i] + st.faceGrp[i + 1]) / 3));
      for(let k = t0; k < t1; k++) ci[k] = st.faceGrp[i + 2];
    }
    const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), id = (k) => I ? I.getX(k) : k;
    for(let k = 0; k < n; k++){
      A.set(pa[id(3 * k) * 3], pa[id(3 * k) * 3 + 1], pa[id(3 * k) * 3 + 2]).applyMatrix4(ME);
      B.set(pa[id(3 * k + 1) * 3], pa[id(3 * k + 1) * 3 + 1], pa[id(3 * k + 1) * 3 + 2]).applyMatrix4(ME);
      C.set(pa[id(3 * k + 2) * 3], pa[id(3 * k + 2) * 3 + 1], pa[id(3 * k + 2) * 3 + 2]).applyMatrix4(ME);
      c[3 * k] = (A.x + B.x + C.x) / 3; c[3 * k + 1] = (A.y + B.y + C.y) / 3; c[3 * k + 2] = (A.z + B.z + C.z) / 3;
      B.sub(A); C.sub(A); B.cross(C); const l = B.length() || 1;
      nr[3 * k] = B.x / l; nr[3 * k + 1] = B.y / l; nr[3 * k + 2] = B.z / l;
    }
    // Maillage en miroir : les triangles affichés tournent dans l'autre sens.
    if(ME.determinant() < 0) for(let k = 0; k < nr.length; k++) nr[k] = -nr[k];
    fc = { c, n: nr, ci, pal: st.faceCols.map(h => '#' + Number(h).toString(16).padStart(6, '0')) };
  }
  return { tree, tgt, tags: [...tags], fc };
}
// [24/11 — Nass : « que NASSCAD importe et exporte les STEP comme MEDUSA »]
// Export exact SANS MEDUSA, dans un Worker OpenCascade.js :
//   · corps importés par le lecteur WASM, géométrie inchangée depuis l'import
//     (déplacés, tournés, recolorés compris) : B-Rep d'origine, fichier source relu ;
//   · [étape 2] corps issus d'un CSG NASSCAD : l'arbre de construction rejoué en
//     B-Rep (primitives exactes, corps importés, booléennes d'OCCT), retenu
//     seulement s'il redonne le maillage affiché.
// Entités greffées par _expSTEPRunJS. Tout corps que le Worker ne rend pas part en
// maillage, avec une ligne de journal qui dit pourquoi.
// Rend null (rien à faire) ou {map: Map objet → {items, shapes}}.
let _stepExactBrowserCode = null;
async function _stepExactBrowser(list, opts, title){
  if(typeof Worker === 'undefined' || typeof WebAssembly === 'undefined') return null;
  await _stepSrcRestore(list);
  const tags = new Set(), plain = [], csg = [], csgWhy = new Map();
  let nChanged = 0, nNoSrc = 0;
  for(const so of list){
    const R = so && so._medusaRef;
    if(R && /^w[0-9a-f]{32}:/.test(String(R.ref || ''))){
      if(!_stepExactUsable(so)){ nChanged++; continue; }
      const tag = String(R.ref).split(':')[0], src = _stepExactSources.get(tag);
      if(!src || typeof src.arrayBuffer !== 'function'){ nNoSrc++; continue; }
      tags.add(tag); plain.push(so);
      continue;
    }
    if(so && !R && so.type === 'csg'){
      const sp = _stepExactCsgSpec(so);
      if(!sp) continue;
      if(!sp.tree){ csgWhy.set(sp.why, (csgWhy.get(sp.why) || 0) + 1); continue; }
      sp.tags.forEach(t => tags.add(t)); csg.push({ so, sp });
    }
  }
  if(nChanged) nasLog('INFO', 'STEP export: ' + nChanged + ' imported body(ies) changed since import (repair, edit) — written from their mesh');
  if(nNoSrc) nasLog('WARN', 'STEP export: the source file of ' + nNoSrc + ' imported body(ies) is no longer in memory (project reopened) — written from their mesh');
  for(const [w, c] of csgWhy) nasLog('INFO', 'STEP export: ' + c + ' boolean result(s) written from their mesh — ' + w);
  if(!plain.length && !csg.length) return null;
  const code = _igesKnitLoaderCode();
  const bytes = code ? await _igesKnitWasmBytes() : null;
  if(!bytes){ nasLog('WARN', 'STEP export: full OCCT kernel (opencascade.wasm) not reachable — bodies written from their mesh'); return null; }
  if(!_igesKnitModule){
    try{ _igesKnitModule = await WebAssembly.compile(bytes); }
    catch(e){ nasLog('WARN', 'STEP export: OCCT kernel failed to compile (' + e.message + ') — bodies written from their mesh'); return null; }
  }
  if(!_stepExactBrowserCode)
    _stepExactBrowserCode = '(function(){\n' + [_stepExactExtract, _stepExactSpindle, _stepExactPlace, _stepExactCore, _stepFaceColours].map(String).join('\n') +
      '\nlet _stepExactSeq = 0;\n(' + _stepExactWorkerBody.toString() + ')();\n})();';
  const t0 = performance.now(), map = new Map();
  let mb = 0; for(const t of tags) mb += _stepExactSources.get(t).size / 1048576;
  if(!opts.silent) showSpinner(title, 'OCCT — exact B-Rep: ' + plain.length + ' imported body(ies), ' + csg.length + ' boolean(s)' +
    (tags.size ? ', ' + tags.size + ' source file(s) (' + mb.toFixed(1) + ' MB)' : '') + '…', 'indeterminate');
  let blobUrl = null, worker = null;
  try{
    const files = [], bufs = [];
    for(const t of tags){ const buf = await _stepExactSources.get(t).arrayBuffer(); files.push({ tag: t, buf }); bufs.push(buf); }
    const targets = plain.map((so, k) => _stepExactTarget(so, k));
    const jobs = csg.map((c, k) => ({ k, tree: c.sp.tree, tgt: c.sp.tgt, fc: c.sp.fc }));
    blobUrl = URL.createObjectURL(new Blob([_stepExactBrowserCode], { type: 'application/javascript' }));
    worker = new Worker(blobUrl);
    const r = await new Promise((resolve, reject) => {
      const wd = setTimeout(() => reject(new Error('timed out')), _STEP_WORKER_WATCHDOG_BASE);
      worker.onmessage = (ev) => {
        const d = ev.data;
        if(d.type === 'progress'){ if(!opts.silent) showSpinner(title, 'OCCT — ' + d.msg, typeof d.frac === 'number' ? d.frac : undefined); return; }
        clearTimeout(wd);
        if(d.type === 'done') resolve(d.r); else reject(new Error(d.msg || 'unknown error'));
      };
      worker.onerror = (ev) => { clearTimeout(wd); reject(new Error((ev && ev.message) || 'Worker crashed')); };
      const msg = { code, files, targets, csg: jobs };
      try{ worker.postMessage(Object.assign({ module: _igesKnitModule }, msg), bufs); }
      catch(_){ worker.postMessage(Object.assign({ wasm: bytes.slice(0) }, msg), bufs); }
    });
    const why = new Map();
    let nB = 0, nC = 0, nLost = 0;
    for(const b of r.bodies){
      if(b.fail){ why.set(b.fail, (why.get(b.fail) || 0) + 1); continue; }
      map.set(plain[b.k], { items: b.items, shapes: r.shapes }); nB++;
    }
    for(const b of r.csg){
      if(b.fail){ why.set(b.fail, (why.get(b.fail) || 0) + 1); continue; }
      map.set(csg[b.k].so, { items: b.items, shapes: r.shapes, csg: true }); nC++;
      if(b.fcolLost) nLost++;
    }
    nasLog('OK', 'STEP export: exact B-Rep rewritten in the browser (OCCT) — ' + nB + '/' + plain.length + ' imported body(ies), ' +
      nC + '/' + csg.length + ' boolean result(s) — ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s');
    for(const [w, c] of why) nasLog('WARN', 'STEP export: ' + c + ' body(ies) written from their mesh — ' + w);
    if(r.divided) nasLog('INFO', 'STEP export: ' + r.divided + ' imported body(ies) had faces on a closed surface (sphere, torus…) that OCCT reads back wrongly — those faces were split in two, as for boolean results');
    if(r.unreadable) nasLog('WARN', 'STEP export: ' + r.unreadable + ' imported body(ies) do not read back identically even after splitting their closed faces — written from their mesh');
    if(nLost) nasLog('INFO', 'STEP export: per-face colours of ' + nLost + ' boolean result(s) could not be matched to the exact faces — body colour used');
  }catch(err){
    nasLog('WARN', 'STEP export: exact B-Rep not available (' + ((err && err.message) || err) + ') — bodies written from their mesh');
  }finally{
    try{ if(worker) worker.terminate(); }catch(_){}
    if(blobUrl) URL.revokeObjectURL(blobUrl);
  }
  return map.size ? { map } : null;
}

// ═════════════════════════════════════════════════════════════════════
// [24/11, étape 3 — Nass : « les mêmes capacités que MEDUSA, la vitesse en moins »]
// EXPORT IGES 5.3 SANS MEDUSA — même résultat que POST /igesexport :
//   · corps importés inchangés : B-Rep d'origine (fichier source relu), couleurs de
//     faces d'origine sauf corps recoloré ; résultats de CSG : arbre rejoué en exact ;
//     sphères et cylindres analytiques ; maillages : faces planes cousues (fusion
//     coplanaire si le corps est d'une couleur), solide quand la coque est fermée ;
//   · « Surfaces » (144, plans en 128, faces périodiques coupées) ou « Solides »
//     (MSBO 186) ; option tout en NURBS ; mm ou pouce ;
//   · noms (406-15), couleurs par corps et par face (314), section globale.
// Tout se fait dans le Worker OpenCascade.js ; seuls les noms, couleurs et la
// section globale sont posés ensuite sur le texte (_igesFinish).
async function _expIGESRunJS(objList, opts){
  opts = opts || {};
  const t0 = performance.now();
  const P = _igesExportParams();
  const list = (objList || objs).filter(so => so && so.mesh && !so.isHole);
  const title = P.title;
  await _stepSrcRestore(list);
  if(!opts.silent) showSpinner(title, 'OCCT (in-browser) — preparing ' + list.length + ' object(s)…', 'indeterminate');
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  scene.updateMatrixWorld(true);
  const cv = (x, y, z) => [x, -z, y];
  const bodies = [], tags = new Set();
  let nChanged = 0, nNoSrc = 0;
  const meshOf = (so) => {
    const g = _stepBake(so), pa = g.attributes.position, ix = g.index;
    const nT = ix ? ix.count / 3 : pa.count / 3, tris = new Float64Array(nT * 9);
    const pal = _stepFacePalette(so), tm = (pal && typeof _ioTriMaterial === 'function') ? _ioTriMaterial(g) : null;
    let bb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for(let i = 0; i < nT * 3; i++){
      const k = ix ? ix.getX(i) : i, c = cv(pa.getX(k), pa.getY(k), pa.getZ(k));
      tris[i * 3] = c[0]; tris[i * 3 + 1] = c[1]; tris[i * 3 + 2] = c[2];
      for(let a = 0; a < 3; a++){ if(c[a] < bb[a]) bb[a] = c[a]; if(c[a] > bb[a + 3]) bb[a + 3] = c[a]; }
    }
    g.dispose();
    return { tris, mat: tm ? Array.from(tm) : null, pal: pal ? pal.map(p => '#' + p.hex) : null,
             diag: Math.hypot(bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2]) };
  };
  for(const so of list){
    const name = _stepExportName(so), hex = '#' + _stepHexOf(so);
    const R = so._medusaRef;
    if(R && /^w[0-9a-f]{32}:/.test(String(R.ref || ''))){
      const tag = String(R.ref).split(':')[0], src = _stepExactSources.get(tag);
      if(!_stepExactUsable(so)) nChanged++;
      else if(!src) nNoSrc++;
      else {
        tags.add(tag);
        const t = _stepExactTarget(so, 0);
        bodies.push(Object.assign({ kind: 'ref', tag, tgt: { bb: t.bb, area: t.area, cg: t.cg }, m: t.m, name, hex,
          recol: String(so.color || '').toLowerCase() !== String(R.col0 || '').toLowerCase() }, meshOf(so)));
        continue;
      }
    }
    if(!R && so.type === 'csg'){
      const sp = _stepExactCsgSpec(so);
      if(sp && sp.tree){ sp.tags.forEach(t => tags.add(t)); bodies.push(Object.assign({ kind: 'csg', tree: sp.tree, name, hex }, meshOf(so))); continue; }
    }
    const sph = _stepAnalyticSpheres(so);
    if(sph){ for(const s of sph) bodies.push({ kind: 'sphere', c: cv(s.x, s.y, s.z), r: s.R, name: s.name || name, hex }); continue; }
    const cy = _stepAnalyticCylinder(so);
    if(cy){ bodies.push({ kind: 'cyl', c: cv(cy.x, cy.y, cy.z), a: cv(cy.ax, cy.ay, cy.az), r: cy.R, h: cy.H, name, hex }); continue; }
    bodies.push(Object.assign({ kind: 'mesh', name, hex }, meshOf(so)));
  }
  if(nChanged) nasLog('INFO', 'IGES export: ' + nChanged + ' imported body(ies) changed since import — written from their mesh');
  if(nNoSrc) nasLog('WARN', 'IGES export: the source file of ' + nNoSrc + ' imported body(ies) is no longer in memory — written from their mesh');
  if(!bodies.length){ nasLog('WARN', 'IGES export: nothing to write'); if(!opts.silent) hideSpinner(); return undefined; }
  const code = _igesKnitLoaderCode();
  const bytes = code ? await _igesKnitWasmBytes() : null;
  if(!bytes){ if(!opts.silent) hideSpinner(); nasLog('ERROR', 'IGES export: the OCCT kernel (opencascade.wasm) is not reachable — no file written'); return undefined; }
  if(!_igesKnitModule){
    try{ _igesKnitModule = await WebAssembly.compile(bytes); }
    catch(e){ if(!opts.silent) hideSpinner(); nasLog('ERROR', 'IGES export: OCCT kernel failed to compile (' + e.message + ') — no file written'); return undefined; }
  }
  if(!_stepExactBrowserCode)
    _stepExactBrowserCode = '(function(){\n' + [_stepExactExtract, _stepExactSpindle, _stepExactPlace, _stepExactCore, _stepFaceColours].map(String).join('\n') +
      '\nlet _stepExactSeq = 0;\n(' + _stepExactWorkerBody.toString() + ')();\n})();';
  const repText = P.rep === 'SOLIDS' ? 'solids (MSBO 186)' : 'trimmed surfaces (144)';
  if(!opts.silent) showSpinner(title, 'OCCT (in-browser) — IGES ' + repText + ' of ' + bodies.length + ' body(ies)…', 'indeterminate');
  let blobUrl = null, worker = null, r = null;
  try{
    const files = [], bufs = [];
    for(const t of tags){ const buf = await _stepExactSources.get(t).arrayBuffer(); files.push({ tag: t, buf }); bufs.push(buf); }
    for(const b of bodies) if(b.tris) bufs.push(b.tris.buffer);
    blobUrl = URL.createObjectURL(new Blob([_stepExactBrowserCode], { type: 'application/javascript' }));
    worker = new Worker(blobUrl);
    const job = { bodies, brep: P.rep === 'SOLIDS', nurbs: P.nurbs, split: P.split, unit: P.unit };
    r = await new Promise((resolve, reject) => {
      const wd = setTimeout(() => reject(new Error('timed out')), _STEP_WORKER_WATCHDOG_BASE);
      worker.onmessage = (ev) => {
        const d = ev.data;
        if(d.type === 'progress'){ if(!opts.silent) showSpinner(title, 'OCCT — ' + d.msg, typeof d.frac === 'number' ? d.frac : undefined); return; }
        clearTimeout(wd);
        if(d.type === 'done') resolve(d.r); else reject(new Error(d.msg || 'unknown error'));
      };
      worker.onerror = (ev) => { clearTimeout(wd); reject(new Error((ev && ev.message) || 'Worker crashed')); };
      const msg = { code, files, iges: job };
      try{ worker.postMessage(Object.assign({ module: _igesKnitModule }, msg), bufs); }
      catch(_){ worker.postMessage(Object.assign({ wasm: bytes.slice(0) }, msg)); }
    });
  }catch(err){
    if(!opts.silent) hideSpinner();
    nasLog('ERROR', 'IGES export failed in the browser (' + ((err && err.message) || err) + ') — no file written');
    if(opts.returnText) throw err;
    return undefined;
  }finally{
    try{ if(worker) worker.terminate(); }catch(_){}
    if(blobUrl) URL.revokeObjectURL(blobUrl);
  }
  const ig = r && r.iges;
  if(!ig || !ig.text){
    if(!opts.silent) hideSpinner();
    nasLog('ERROR', 'IGES export: ' + ((ig && ig.fail) || 'OCCT wrote nothing') + ' — no file written');
    return undefined;
  }
  const now = new Date(), d2 = (n) => String(n).padStart(2, '0');
  const stamp = now.getFullYear() + d2(now.getMonth() + 1) + d2(now.getDate()) + '.' + d2(now.getHours()) + d2(now.getMinutes()) + d2(now.getSeconds());
  const base = String(opts.baseName || 'model').slice(0, 120);
  const fin = _igesFinish(ig.text, ig.meta, { 3: base, 4: base + '.igs', 5: 'NASSCAD', 6: 'NASSCAD V' + NASSCAD_VERSION + ' (in-browser, Open CASCADE WASM)',
    12: base, 18: stamp, 21: 'NASSCAD', 22: 'NassLab', 23: 11, 25: stamp });
  const st = ig.stats, ms = Math.round(performance.now() - t0);
  if(st.open) nasLog('WARN', 'IGES export: ' + st.open + ' body(ies) are not watertight — written as open surfaces, not solids');
  if(st.exactFailed) nasLog('WARN', 'IGES export: ' + st.exactFailed + ' exact body(ies) could not be rebuilt — written from their mesh');
  if(st.failed) nasLog('WARN', 'IGES export: ' + st.failed + ' body(ies) without usable geometry skipped');
  if(opts.returnText){ if(!opts.silent) hideSpinner(); return fin.text; }
  if(P.cfg.logStats !== false)
    nasLog('OK', 'Export IGES 5.3 (in-browser, OCCT) — ' + list.length + ' obj — ' + repText + (P.nurbs ? ', NURBS only' : '') + ', ' + (P.unit === 'INCH' ? 'inch' : 'mm') +
      ' — ' + st.bodies + ' bodies: ' + st.exact + ' EXACT / ' + st.csg + ' EXACT BOOLEAN / ' + st.planar + ' PLANAR B-Rep / ' + st.faceted + ' FACETED / ' +
      st.spheres + ' SPHERICAL / ' + st.cylinders + ' CYLINDRICAL — ' + st.faces.toLocaleString('en-US') + ' faces' + (fin.faceColors ? ' (' + fin.faceColors + ' coloured)' : '') +
      (st.splitFaces ? ', periodic faces split (+' + st.splitFaces + ')' : '') + ', ' + fin.entities.toLocaleString('en-US') + ' entities — ' +
      (fin.text.length / 1024).toFixed(1) + ' KB — ' + ms + 'ms');
  await _nasStepSave(base + '.igs', new Blob([fin.text], { type: 'model/iges' }), opts.fileHandle || null);
  if(!opts.silent) hideSpinner();
  return undefined;
}
// ═════════════════════════════════════════════════════════════════════
// [24/11, étape 4] FICHIERS SOURCE GARDÉS ENTRE DEUX SESSIONS (IndexedDB)
// Le lien d'un corps vers son B-Rep (étiquette « w ») voyage avec le projet ; le
// fichier STEP, lui, n'était qu'en mémoire : projet rouvert = export en maillage.
// Il est désormais rangé dans IndexedDB à l'import (une entrée par fichier), et
// relu avant un export exact. Plafond 2 Go, les plus anciens sortent d'abord.
// Pas de stockage (navigation privée, quota) : comportement d'avant, une ligne de
// journal.
// ═════════════════════════════════════════════════════════════════════
const _STEP_SRC_DB = 'nasscad-step-sources', _STEP_SRC_STORE = 'files', _STEP_SRC_MAX = 2 * 1024 * 1024 * 1024;
const _stepSrcSaved = new Set();
function _stepSrcDb(){
  return new Promise((res, rej) => {
    if(typeof indexedDB === 'undefined') return rej(new Error('IndexedDB unavailable'));
    const rq = indexedDB.open(_STEP_SRC_DB, 1);
    rq.onupgradeneeded = () => { if(!rq.result.objectStoreNames.contains(_STEP_SRC_STORE)) rq.result.createObjectStore(_STEP_SRC_STORE); };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error || new Error('IndexedDB open failed'));
  });
}
function _stepSrcTx(db, mode, fn){
  return new Promise((res, rej) => {
    const tx = db.transaction(_STEP_SRC_STORE, mode), st = tx.objectStore(_STEP_SRC_STORE);
    let out; try{ out = fn(st); }catch(e){ rej(e); return; }
    tx.oncomplete = () => res(out && out.result !== undefined ? out.result : out);
    tx.onerror = () => rej(tx.error || new Error('IndexedDB error'));
    tx.onabort = () => rej(tx.error || new Error('IndexedDB transaction aborted'));
  });
}
async function _stepSrcSave(tag, file){
  if(_stepSrcSaved.has(tag)) return;
  _stepSrcSaved.add(tag);
  let db = null;
  try{
    db = await _stepSrcDb();
    await _stepSrcTx(db, 'readwrite', st => st.put({ blob: file, name: file.name || '', size: file.size || 0, t: Date.now() }, tag));
    // Plafond : les entrées les plus anciennes sortent.
    const all = [];
    await _stepSrcTx(db, 'readonly', st => { const c = st.openCursor(); c.onsuccess = () => { const cur = c.result; if(cur){ all.push({ k: cur.key, s: cur.value.size || 0, t: cur.value.t || 0 }); cur.continue(); } }; return c; });
    let tot = all.reduce((a, e) => a + e.s, 0);
    all.sort((a, b) => a.t - b.t);
    const drop = [];
    while(tot > _STEP_SRC_MAX && all.length > 1){ const e = all.shift(); if(e.k === tag) continue; drop.push(e.k); tot -= e.s; }
    if(drop.length) await _stepSrcTx(db, 'readwrite', st => { for(const k of drop) st.delete(k); });
  }catch(e){
    _stepSrcSaved.delete(tag);
    nasLog('INFO', 'STEP import: source file not kept for exact export after reopening (' + ((e && e.message) || e) + ')');
  }finally{ try{ if(db) db.close(); }catch(_){} }
}
// Étiquettes « w » qu'un export exact demandera : corps importés, opérandes des CSG.
function _stepExactWantedTags(list){
  const tags = new Set();
  const walk = (node) => { for(const c of (node && node.children) || []){ if(!c) continue; if(c._xref) tags.add(String(c._xref.ref).split(':')[0]); if(c._csgTree) walk(c._csgTree); } };
  for(const so of list || []){
    const R = so && so._medusaRef;
    if(R && /^w[0-9a-f]{32}:/.test(String(R.ref || ''))) tags.add(String(R.ref).split(':')[0]);
    if(so && typeof _csgTree !== 'undefined' && _csgTree instanceof Map && _csgTree.has(so.id)) walk(_csgTree.get(so.id));
  }
  return [...tags].filter(t => /^w[0-9a-f]{32}$/.test(t));
}
// Remet en mémoire (_stepExactSources) les fichiers source rangés par une session précédente.
async function _stepSrcRestore(list){
  const want = _stepExactWantedTags(list).filter(t => !_stepExactSources.has(t));
  if(!want.length) return 0;
  let db = null, n = 0;
  try{
    db = await _stepSrcDb();
    for(const t of want){
      const v = await _stepSrcTx(db, 'readonly', st => st.get(t));
      if(v && v.blob){
        const f = (typeof File === 'function' && !(v.blob instanceof File)) ? new File([v.blob], v.name || 'source.stp') : v.blob;
        _stepExactSources.set(t, f); _stepSrcSaved.add(t); n++;
      }
    }
  }catch(e){
    nasLog('INFO', 'STEP export: stored source files not readable (' + ((e && e.message) || e) + ')');
  }finally{ try{ if(db) db.close(); }catch(_){} }
  if(n) nasLog('OK', 'STEP export: ' + n + ' source file(s) of earlier imports restored from browser storage — exact B-Rep available again');
  return n;
}
// ═════════════════════════════════════════════════════════════════════
// [24/11, étape 5] MESURE EXACTE SANS MEDUSA — même protocole que GET /measure
// (pick, entity, volume, pair) : _msrGet (mesure) l'envoie ici quand toutes ses
// références sont des imports navigateur (étiquette « w »). Worker persistant
// (_msrCore) : OCCT chargé une fois, fichier source relu une fois.
// ═════════════════════════════════════════════════════════════════════
const _msrWasm = { worker: null, ready: null, seq: 0, pend: new Map(), sent: new Set(), dead: false, code: null };
function _msrWasmRefs(q){
  const u = new URLSearchParams(q), refs = [];
  if(u.get('ref')) refs.push(u.get('ref'));
  for(const k of ['a', 'b']){ const v = u.get(k); if(v && !v.startsWith('pt|')) refs.push(v.split('|')[0]); }
  return refs;
}
function _msrWasmRoute(q){
  if(_msrWasm.dead || typeof Worker === 'undefined') return false;
  const refs = _msrWasmRefs(q);
  return refs.length > 0 && refs.every(r => /^w[0-9a-f]{32}:/.test(r));
}
function _msrWasmWorkerBody(){
  let oc = null, M = null;
  self.onmessage = async (ev) => {
    const d = ev.data;
    if(d.init){
      try{
        const opts = { print: () => {}, printErr: () => {} };
        if(d.module) opts.instantiateWasm = (imports, ok) => { WebAssembly.instantiate(d.module, imports).then((inst) => ok(inst, d.module)); return {}; };
        else opts.wasmBinary = d.wasm;
        oc = await (new Function(d.code + '\nreturn opencascade;')())(opts);
        M = _msrCore(oc);
        self.postMessage({ id: d.id, j: { success: true } });
      }catch(e){ self.postMessage({ id: d.id, j: { success: false, error: 'OCCT kernel failed to start: ' + ((e && e.message) || e) } }); }
      return;
    }
    try{
      for(const f of d.files || []) if(!M.hasSrc(f.tag)) M.loadSrc(f.tag, new Uint8Array(f.buf));
      self.postMessage({ id: d.id, j: M.run(d.q, d.regs || {}) });
    }catch(e){ self.postMessage({ id: d.id, j: { success: false, error: (e && e.message) || String(e) } }); }
  };
}
function _msrWasmCall(msg, transfer){
  return new Promise((resolve) => {
    const id = ++_msrWasm.seq;
    _msrWasm.pend.set(id, resolve);
    try{ _msrWasm.worker.postMessage(Object.assign({ id }, msg), transfer || []); }
    catch(e){ _msrWasm.pend.delete(id); resolve({ success: false, error: (e && e.message) || String(e) }); }
  });
}
async function _msrWasmStart(){
  if(_msrWasm.ready) return _msrWasm.ready;
  _msrWasm.ready = (async () => {
    const code = _igesKnitLoaderCode();
    const bytes = code ? await _igesKnitWasmBytes() : null;
    if(!bytes) return { success: false, error: 'OCCT kernel (opencascade.wasm) not reachable' };
    if(!_igesKnitModule){ try{ _igesKnitModule = await WebAssembly.compile(bytes); }catch(e){ return { success: false, error: 'OCCT kernel failed to compile' }; } }
    const src = '(function(){\n' + _msrCore.toString() + '\n(' + _msrWasmWorkerBody.toString() + ')();\n})();';
    const url = URL.createObjectURL(new Blob([src], { type: 'application/javascript' }));
    _msrWasm.worker = new Worker(url);
    URL.revokeObjectURL(url);
    _msrWasm.worker.onmessage = (ev) => { const r = _msrWasm.pend.get(ev.data.id); if(r){ _msrWasm.pend.delete(ev.data.id); r(ev.data.j); } };
    _msrWasm.worker.onerror = () => { for(const r of _msrWasm.pend.values()) r({ success: false, error: 'measure Worker crashed' }); _msrWasm.pend.clear(); _msrWasm.ready = null; _msrWasm.sent.clear(); try{ _msrWasm.worker.terminate(); }catch(_){} _msrWasm.worker = null; };
    let j;
    try{ j = await _msrWasmCall({ init: true, code, module: _igesKnitModule }); }
    catch(_){ j = await _msrWasmCall({ init: true, code, wasm: bytes.slice(0) }); }
    if(!j || !j.success){ _msrWasm.dead = true; nasLog('WARN', 'Measure: in-browser exact measurement unavailable (' + ((j && j.error) || 'unknown error') + ') — measuring on the mesh instead'); }
    return j;
  })();
  return _msrWasm.ready;
}
async function _msrWasmGet(q){
  const st = await _msrWasmStart();
  if(!st || !st.success) return { success: false, error: (st && st.error) || 'in-browser measurement unavailable' };
  const regs = {}, files = [], bufs = [], u = new URLSearchParams(q), qo = {};
  for(const [k, v] of u) qo[k] = v;
  for(const ref of _msrWasmRefs(q)){
    if(regs[ref]) continue;
    const o = objs.find(x => x && x._medusaRef && x._medusaRef.ref === ref);
    if(!o) return { success: false, error: 'exact geometry no longer held by the engine', stale: true };
    const tag = ref.split(':')[0];
    if(!_stepExactSources.has(tag)) await _stepSrcRestore([o]);
    const src = _stepExactSources.get(tag);
    if(!src) return { success: false, error: 'source file of this import is no longer available' };
    let rg = _msrWasm.regs && _msrWasm.regs.get(ref);
    if(!rg){ rg = { tag, tgt: _stepExactFileProps(o) }; (_msrWasm.regs || (_msrWasm.regs = new Map())).set(ref, rg); }   // géométrie d'import : fixe pour cette référence
    regs[ref] = rg;
    if(!_msrWasm.sent.has(tag)){ const buf = await src.arrayBuffer(); files.push({ tag, buf }); bufs.push(buf); _msrWasm.sent.add(tag); }
  }
  return _msrWasmCall({ q: qo, regs, files }, bufs);
}
// [24/11, étape 6] Épaissir le B-Rep exact d'un import sans MEDUSA (même chemin que
// GET /thicken) : côté accordé par les sondes, solide vérifié, puis gardé comme un
// fichier importé (texte STEP, nouvelle étiquette « w », IndexedDB).
// Rend {ref, faces, volume, file} ou {note}.
async function _thickWasm(src, t, side, skin, meshVol, sideVote){
  const ref = src._medusaRef.ref, off = src._medusaRef.off || [0, 0, 0];
  const q = 'op=thicken&ref=' + encodeURIComponent(ref);
  const pr = await _msrWasmGet(q + '&probe=1');
  const vote = pr && pr.success ? sideVote(skin, pr.probes, off) : null;
  if(vote === null) return { note: pr && !pr.success ? 'OCCT (in-browser): ' + pr.error : 'the exact B-Rep could not be matched with the mesh: kept as a mesh' };
  const sd = (vote >= 0 || side === 'both') ? side : (side === 'out' ? 'in' : 'out');
  const j = await _msrWasmGet(q + '&t=' + t + '&side=' + sd + '&vexp=' + meshVol);
  if(!j || !j.success) return { note: 'OCCT (in-browser): ' + ((j && j.error) || 'no answer') };
  const r = crypto.getRandomValues(new Uint8Array(16));
  const tag = 'w' + Array.from(r, b => b.toString(16).padStart(2, '0')).join('');
  const base = ((_stepExactSources.get(ref.split(':')[0]) || {}).name || 'body').replace(/\.[^.]+$/, '');
  const file = new File([j.step], base + '_thick_' + t + 'mm.stp', { type: 'model/step' });
  return { ref: tag + ':0', faces: j.faces, volume: j.volume, file };
}

// [25/11] Couleurs de faces (et de corps) d'un import STEP sans MEDUSA : relues par
// l'OpenCascade complet (XCAF), puis posées sur les faces affichées
// (brep_faces[].color, format d'occt-import-js) avant _srgbNormalizeMeshColors.
// Appariement de chaque face affichée à la face B-Rep de même centre (tolérance
// 5 % de sa taille) et d'aire voisine (la corde du maillage n'en retire qu'un peu).
// Rend une promesse de la table du Worker, ou null (pas de style dans le fichier,
// fichier trop gros pour cette build 32 bits, noyau indisponible).
function _stepBytesHas(u8, k){
  const c0 = k.charCodeAt(0), L = k.length;
  for(let i = u8.indexOf(c0); i >= 0 && i + L <= u8.length; i = u8.indexOf(c0, i + 1)){
    let j = 1; while(j < L && u8[i + j] === k.charCodeAt(j)) j++;
    if(j === L) return true;
  }
  return false;
}
// [26/11] Repli quand occt-import-js plante (WebAssembly.Exception, NIST stc_07) :
// lecture et maillage par l'OpenCascade complet. Un maillage par solide (à défaut
// par coque), au format d'occt-import-js : position, index, brep_faces.
function _stepFullMeshCore(oc, bytes, ratio, ang){
  const TA = oc.TopAbs_ShapeEnum, REV = oc.TopAbs_Orientation.TopAbs_REVERSED;
  oc.FS.writeFile('/fm.stp', new Uint8Array(bytes));
  const r = new oc.STEPControl_Reader_1();
  r.ReadFile('/fm.stp'); try{ oc.FS.unlink('/fm.stp'); }catch(_){}
  r.TransferRoots();
  const top = r.OneShape();
  // déflexion relative à la diagonale, comme occt-import-js ('bounding_box_ratio')
  const bx = new oc.Bnd_Box_1(); oc.BRepBndLib.Add(top, bx, false);
  let defl = 0.1;
  if(!bx.IsVoid()){ const c = bx.CornerMin(), C = bx.CornerMax(); defl = Math.max(1e-4, ratio * Math.hypot(C.X() - c.X(), C.Y() - c.Y(), C.Z() - c.Z())); }
  const bodies = [];
  for(const t of [TA.TopAbs_SOLID, TA.TopAbs_SHELL, TA.TopAbs_FACE]){
    const ex = new oc.TopExp_Explorer_2(top, t, t === TA.TopAbs_SOLID ? TA.TopAbs_SHAPE : (t === TA.TopAbs_SHELL ? TA.TopAbs_SOLID : TA.TopAbs_SHELL));
    while(ex.More()){ bodies.push(ex.Current()); ex.Next(); }
    ex.delete();
  }
  const out = [];
  for(const b of bodies){
    new oc.BRepMesh_IncrementalMesh_2(b, defl, false, ang, false);
    const pos = [], idx = [], bf = [];
    const fx = new oc.TopExp_Explorer_2(b, TA.TopAbs_FACE, TA.TopAbs_SHAPE);
    while(fx.More()){
      const f = oc.TopoDS.Face_1(fx.Current()), loc = new oc.TopLoc_Location_1();
      const h = oc.BRep_Tool.Triangulation(f, loc);
      if(!h.IsNull()){
        const T = h.get(), tr = loc.Transformation(), base = pos.length / 3, first = idx.length / 3;
        const nn = T.NbNodes(), nt = T.NbTriangles(), rev = f.Orientation_1() === REV;
        for(let i = 1; i <= nn; i++){ const p = T.Node(i).Transformed(tr); pos.push(p.X(), p.Y(), p.Z()); }
        for(let i = 1; i <= nt; i++){
          const q = T.Triangle(i), a = q.Value(1) - 1, c = q.Value(2) - 1, d = q.Value(3) - 1;
          if(rev) idx.push(base + a, base + d, base + c); else idx.push(base + a, base + c, base + d);
        }
        if(nt) bf.push({ first, last: first + nt - 1, color: null });
      }
      loc.delete(); fx.Next();
    }
    fx.delete();
    if(idx.length) out.push({ name: '', color: null, brep_faces: bf,
      attributes: { position: { array: new Float32Array(pos) } }, index: { array: new Uint32Array(idx) } });
  }
  return out;
}

function _stepFullMeshWorkerBody(){
  self.onmessage = async (ev) => {
    const d = ev.data;
    try{
      const opts = { print: () => {}, printErr: () => {} };
      if(d.module) opts.instantiateWasm = (imports, ok) => { WebAssembly.instantiate(d.module, imports).then((inst) => ok(inst, d.module), (e) => self.postMessage({ type: 'error', msg: String((e && e.message) || e) })); return {}; };
      else opts.wasmBinary = d.wasm;
      const oc = await (new Function(d.code + '\nreturn opencascade;')())(opts);
      const M = _stepFullMeshCore(oc, d.bytes, d.ratio, d.angular);
      const tr = []; for(const m of M){ tr.push(m.attributes.position.array.buffer, m.index.array.buffer); }
      self.postMessage({ type: 'done', meshes: M }, tr);
    }catch(e){ self.postMessage({ type: 'error', msg: String((e && e.message) || e) }); }
  };
}
async function _stepFullMeshWasm(bytes, params){
  if(typeof Worker === 'undefined' || typeof WebAssembly === 'undefined') return null;
  const code = _igesKnitLoaderCode(); if(!code) return null;
  const wasm = await _igesKnitWasmBytes(); if(!wasm) return null;
  if(!_igesKnitModule) _igesKnitModule = await WebAssembly.compile(wasm);
  const url = URL.createObjectURL(new Blob(['(function(){\n' + _stepFullMeshCore.toString() + '\n(' + _stepFullMeshWorkerBody.toString() + ')();\n})();'], { type: 'application/javascript' }));
  const worker = new Worker(url);
  try{
    return await new Promise((resolve, reject) => {
      const wd = setTimeout(() => reject(new Error('timed out')), _STEP_WORKER_WATCHDOG_BASE);
      worker.onmessage = (ev) => { clearTimeout(wd); const d = ev.data; if(d.type === 'done') resolve(d.meshes); else reject(new Error(d.msg || 'unknown error')); };
      worker.onerror = (ev) => { clearTimeout(wd); reject(new Error((ev && ev.message) || 'Worker crashed')); };
      const msg = { code, bytes, ratio: (params && params.linearDeflection) ?? _STEP_WASM_DEFLECTION, angular: (params && params.angularDeflection) ?? _STEP_WASM_ANGULAR };
      try{ worker.postMessage(Object.assign({ module: _igesKnitModule }, msg), [bytes]); }
      catch(_){ worker.postMessage(Object.assign({ wasm: wasm.slice(0) }, msg)); }
    });
  }finally{ try{ worker.terminate(); }catch(_){} URL.revokeObjectURL(url); }
}
async function _stepWasmFaceColours(buffer){
  try{
    if(!buffer || !buffer.byteLength || buffer.byteLength > 300 * 1048576) return null;
    if(!_stepBytesHas(new Uint8Array(buffer), 'STYLED_ITEM')) return null;
    const code = _igesKnitLoaderCode();
    const bytes = code ? await _igesKnitWasmBytes() : null;
    if(!bytes) return null;
    if(!_igesKnitModule) _igesKnitModule = await WebAssembly.compile(bytes);
    if(!_stepExactBrowserCode)
      _stepExactBrowserCode = '(function(){\n' + [_stepExactExtract, _stepExactSpindle, _stepExactPlace, _stepExactCore, _stepFaceColours].map(String).join('\n') +
        '\nlet _stepExactSeq = 0;\n(' + _stepExactWorkerBody.toString() + ')();\n})();';
    const buf = buffer;   // copie de l'appelant, transférée au Worker
    const blobUrl = URL.createObjectURL(new Blob([_stepExactBrowserCode], { type: 'application/javascript' }));
    const worker = new Worker(blobUrl);
    try{
      return await new Promise((resolve, reject) => {
        const wd = setTimeout(() => reject(new Error('timed out')), _STEP_WORKER_WATCHDOG_BASE);
        worker.onmessage = (ev) => { const d = ev.data; if(d.type === 'progress') return; clearTimeout(wd);
          if(d.type === 'done') resolve(d.r); else reject(new Error(d.msg || 'unknown error')); };
        worker.onerror = (ev) => { clearTimeout(wd); reject(new Error((ev && ev.message) || 'Worker crashed')); };
        const msg = { code, fcol: buf };
        try{ worker.postMessage(Object.assign({ module: _igesKnitModule }, msg), [buf]); }
        catch(_){ worker.postMessage(Object.assign({ wasm: bytes.slice(0) }, msg)); }
      });
    }finally{ try{ worker.terminate(); }catch(_){} URL.revokeObjectURL(blobUrl); }
  }catch(e){
    nasLog('INFO', 'STEP colours: per-face colours not read in the browser (' + ((e && e.message) || e) + ')');
    return null;
  }
}
function _stepApplyFaceColours(res, r){
  if(!res || !Array.isArray(res.meshes) || !r || !r.n || !r.faces) return 0;
  const F = r.faces, H = r.hex, BH = r.body, n = r.n;
  const s2l = (v) => { v = v / 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };   // inverse de _lin2srgb
  const lin = (h) => [s2l((h >> 16) & 255), s2l((h >> 8) & 255), s2l(h & 255)];
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for(let i = 0; i < n; i++){ const x = F[5 * i], y = F[5 * i + 1], z = F[5 * i + 2]; if(x < x0) x0 = x; if(x > x1) x1 = x; if(y < y0) y0 = y; if(y > y1) y1 = y; if(z < z0) z0 = z; if(z > z1) z1 = z; }
  const h = Math.max(1e-6, Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2048), K = (i, j, k) => i + ',' + j + ',' + k;
  const grid = new Map();
  for(let i = 0; i < n; i++){ const k = K(Math.floor(F[5 * i] / h), Math.floor(F[5 * i + 1] / h), Math.floor(F[5 * i + 2] / h)); let a = grid.get(k); if(!a) grid.set(k, a = []); a.push(i); }
  // [26/11] Grandes faces : leur tolérance (5 % de √aire) dépasse de loin les 4
  // cellules de grille parcourues — sur Rocky_House, le terrain (1,75 m², centre
  // décalé de 6 mm entre maillage et B-Rep pour 1,2 mm de cellule) restait sans
  // couleur, d'où des taches grises. Pour elles, on cherche par l'aire : index
  // trié, fenêtre [A/1,05 ; A/0,7], puis la même distance au centre.
  const byA = [];
  for(let i = 0; i < n; i++) if(F[5 * i + 3] > 0) byA.push(i);
  byA.sort((a, b) => F[5 * a + 3] - F[5 * b + 3]);
  const firstAbove = (v) => { let lo = 0, hi = byA.length; while(lo < hi){ const mid = (lo + hi) >> 1; if(F[5 * byA[mid] + 3] < v) lo = mid + 1; else hi = mid; } return lo; };
  let nFace = 0, nBody = 0;
  for(const m of res.meshes){
    const bf = m && m.brep_faces, P = m && m.attributes && m.attributes.position && m.attributes.position.array, I = m && m.index && m.index.array;
    if(!bf || !bf.length || !P) continue;
    const votes = new Map();
    for(const f of bf){
      if(!f || f.first === undefined || f.last === undefined) continue;
      let A = 0, cx = 0, cy = 0, cz = 0;
      for(let t = f.first; t <= f.last; t++){
        const a = 3 * (I ? I[3 * t] : 3 * t), b = 3 * (I ? I[3 * t + 1] : 3 * t + 1), c = 3 * (I ? I[3 * t + 2] : 3 * t + 2);
        const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
        const w = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
        A += w; cx += w * (P[a] + P[b] + P[c]) / 3; cy += w * (P[a + 1] + P[b + 1] + P[c + 1]) / 3; cz += w * (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
      }
      if(!(A > 0)) continue;
      cx /= A; cy /= A; cz /= A;
      const tol = Math.max(1e-4, 0.05 * Math.sqrt(A)), R = Math.ceil(tol / h);
      let best = -1, bd = Infinity;
      if(R <= 4){
        const gi = Math.floor(cx / h), gj = Math.floor(cy / h), gk = Math.floor(cz / h);
        for(let i = gi - R; i <= gi + R; i++) for(let j = gj - R; j <= gj + R; j++) for(let k = gk - R; k <= gk + R; k++){
          const a = grid.get(K(i, j, k)); if(!a) continue;
          for(const q of a){
            const ar = F[5 * q + 3]; if(!(ar > 0) || A > 1.05 * ar || A < 0.7 * ar) continue;
            const d = Math.hypot(F[5 * q] - cx, F[5 * q + 1] - cy, F[5 * q + 2] - cz);
            if(d <= tol && d < bd){ bd = d; best = q; }
          }
        }
      } else {
        for(let t = firstAbove(A / 1.05); t < byA.length; t++){
          const q = byA[t]; if(F[5 * q + 3] * 0.7 > A) break;
          const d = Math.hypot(F[5 * q] - cx, F[5 * q + 1] - cy, F[5 * q + 2] - cz);
          if(d <= tol && d < bd){ bd = d; best = q; }
        }
      }
      if(best < 0) continue;
      const bi = F[5 * best + 4]; votes.set(bi, (votes.get(bi) || 0) + 1);
      // la couleur PROPRE de la face (XCAF) prime : occt-import-js recopie parfois celle du corps sur toutes
      if(H[best] >= 0){ f.color = lin(H[best]); nFace++; }
    }
    // couleur du corps, si le lecteur n'en a pas rendu : celle du corps B-Rep d'où viennent ses faces
    if(!m.color && votes.size){
      let bb = -1, bv = 0; for(const [b, v] of votes) if(v > bv){ bv = v; bb = b; }
      if(bb >= 0 && BH[bb] >= 0){ m.color = lin(BH[bb]); nBody++; }
    }
  }
  return { nFace, nBody };
}

// ══════════════════════════════════════════════════════════════════════════
// [28/10 — Nass : « faire que l'export step conserve l'arbre de construction
// comme au chargement »] ARBRE DE L'EXPORT.
// L'import a rangé chaque corps dans l'arbre du fichier (o.stepRoot, o.stepPath :
// cf. _stepAsmPaths, step-import.js) ; l'export le réécrit : sous-ensembles,
// pièces à plusieurs corps, noms d'origine, noms d'occurrence. Rend null quand
// aucun corps n'en porte : le fichier est alors celui d'avant, un produit par
// corps sous « NASSCAD Model ».
//   nodes : [{p, flags, g, src, name, inst}] — parent AVANT enfant ; flags bit0
//           = sous-ensemble (sinon pièce à plusieurs corps) ; g = rang de
//           l'import dans l'export (1, 2…) ; src = rang du nœud dans la table
//           d'assemblage du fichier (c'est par lui que MEDUSA retrouve les
//           placements d'origine) ;
//   of    : Map objet → rang de son nœud, -1 = directement sous la racine.
// Le nœud d'un corps est son dossier le plus proche, ou la racine cachée de son
// import : une pièce à un corps est le corps lui-même. Un dossier de chemin
// ancien (projet d'avant le 28/10 : ni nom ni drapeaux) part en sous-ensemble
// sous son libellé — l'arbre reste juste, MEDUSA écrit alors ce groupe dans le
// repère monde.
// ══════════════════════════════════════════════════════════════════════════
const _STEP_TREE_KEY = /^[0-9A-Za-z_.:-]{1,64}$/;
function _stepExportTree(list){
  const nodes = [], at = new Map(), of = new Map(), grp = new Map();
  let any = false;
  const node = (g, key, parent, flags, name, inst) => {
    const fk = g + '\u0001' + key;
    let i = at.get(fk);
    if(i === undefined){
      i = nodes.length;
      nodes.push({ p: parent, flags: flags & 1, g: grp.get(g), src: /^\d+$/.test(key) ? parseInt(key, 10) : -1,
                   name: String(name == null ? '' : name).slice(0, 200), inst: String(inst == null ? '' : inst).slice(0, 200) });
      at.set(fk, i);
    }
    return i;
  };
  for(const so of list){
    if(!so) continue;
    let n = -1;
    const g = so.stepGroupId;
    if(g){
      if(!grp.has(g)) grp.set(g, grp.size + 1);
      const R = so.stepRoot;
      if(Array.isArray(R) && typeof R[0] === 'string' && _STEP_TREE_KEY.test(R[0]) && typeof R[1] === 'string'){
        n = node(g, R[0], -1, R[2] | 0, R[1], typeof R[3] === 'string' ? R[3] : '');
        any = true;
      }
      const sp = so.stepPath;
      if(Array.isArray(sp) && sp.length && sp.every(s => Array.isArray(s) && typeof s[0] === 'string' && _STEP_TREE_KEY.test(s[0]) && typeof s[1] === 'string')){
        for(const s of sp){
          const ext = typeof s[2] === 'string' && s[2] !== '';
          n = node(g, s[0], n, ext ? (s[3] | 0) : 1, ext ? s[2] : s[1].replace(/ <\d+>$/, ''), ext && typeof s[4] === 'string' ? s[4] : '');
        }
        any = true;
      }
    }
    of.set(so, n);
  }
  return any ? { nodes, of } : null;
}
// Nom de produit d'un corps : celui du fichier pour un corps importé que
// l'utilisateur n'a pas renommé — le nom affiché porte un suffixe « _N » propre
// à la scène (« Body_17 »), qui n'a rien à faire dans le fichier écrit.
function _stepExportName(so){
  const n = so && so.name != null ? String(so.name) : '';
  if(!so || !so.stepGroupId){
    // [19/11] corps de la scène : sans son suffixe « _<id> » (cf. _ioBodyName),
    // sinon chaque aller-retour STEP/IGES l'allonge (Cube_1 -> Cube_1_8).
    const suf = so && so.id != null ? '_' + so.id : null;
    return suf && n.length > suf.length && n.endsWith(suf) ? n.slice(0, -suf.length) : n;
  }
  const b = so.stepName;
  if(typeof b === 'string'){
    if(n === b) return b;
    if(n.length > b.length + 1 && n.startsWith(b + '_') && /^\d+$/.test(n.slice(b.length + 1))) return b;
    return n;
  }
  const m = /^(.*)_\d+$/.exec(n);   // corps importé avant le 28/10 (projet, journal) : seul le suffixe est connu
  return m && m[1] ? m[1] : n;
}
// Nom d'occurrence d'origine d'un corps (une pièce à un corps), tant qu'il garde son nom.
function _stepExportInst(so){
  return (so && typeof so.stepInst === 'string' && so.stepInst && typeof so.stepName === 'string'
          && _stepExportName(so) === so.stepName) ? so.stepInst : '';
}

// Requête NSX1 — cf. le bloc stepx:: de nasscad_medusa.cpp pour le format.
// Rendue en MORCEAUX (en-têtes + vues sur les tableaux de géométrie) passés
// tels quels à un Blob : aucun gros tampon recopié côté JS.
// [28/10] T (cf. _stepExportTree) : requête NSX2 = NSX1 + l'arbre — table des
// nœuds après la version, et dans chaque corps, après son nom, son nœud et son
// nom d'occurrence.
const _STEP_AP_CODE = {AP203:0, AP214:1, AP242:2};
const _STEP_MODE_CODE = {EXACT:0, ROBUST:1, FACETED:2};
function _stepMedusaRequest(list, P, exactSet, T){
  const enc = new TextEncoder();
  const chunks = [];
  let nBodies = 0, nTris = 0, nExactSent = 0;
  // Petit tampon d'en-têtes, vidé dans chunks avant chaque tableau de géométrie.
  let hb = new ArrayBuffer(4096), dv = new DataView(hb), ho = 0;
  const room = n => {
    if(ho + n <= hb.byteLength) return;
    chunks.push(new Uint8Array(hb, 0, ho));
    hb = new ArrayBuffer(Math.max(4096, n)); dv = new DataView(hb); ho = 0;
  };
  const u32 = v => { room(4); dv.setUint32(ho, v >>> 0, true); ho += 4; };
  const f64 = v => { room(8); dv.setFloat64(ho, v, true); ho += 8; };
  const str = s => {
    const b = enc.encode(s == null ? '' : String(s)), pad = (4 - (b.length & 3)) & 3;
    u32(b.length); room(b.length + pad);
    new Uint8Array(hb, ho, b.length).set(b); ho += b.length;
    for(let i = 0; i < pad; i++) dv.setUint8(ho++, 0);
  };
  const flush = () => { if(ho){ chunks.push(new Uint8Array(hb, 0, ho)); hb = new ArrayBuffer(4096); dv = new DataView(hb); ho = 0; } };
  const rgbOf = hex => parseInt(String(hex).slice(0, 6), 16) & 0xFFFFFF;
  // bodyCount n'est connu qu'à la fin : il vit dans son propre petit tampon.
  const countBuf = new DataView(new ArrayBuffer(4));
  room(4); new Uint8Array(hb, ho, 4).set([78, 83, 88, T ? 50 : 49]); ho += 4;   // 'NSX1', 'NSX2' [28/10]
  u32(_STEP_AP_CODE[P.apInfo.name]); u32(_STEP_MODE_CODE[P.mode] ?? 1); u32(P.keyDec); f64(P.tol);
  u32(list.length); str(typeof NASSCAD_VERSION !== 'undefined' ? NASSCAD_VERSION : '');
  if(T){
    u32(T.nodes.length);
    for(const n of T.nodes){ u32(n.p); u32(n.flags); u32(n.g); u32(n.src); str(n.name); str(n.inst); }
  }
  flush(); chunks.push(new Uint8Array(countBuf.buffer));
  const head = (kind, name, base, pal, node, inst) => {
    u32(kind); str(name);
    if(T){ u32(node); str(inst); }   // [28/10] place du corps dans l'arbre (-1 : sous la racine)
    u32(rgbOf(base.hex)); f64(base.a);
    u32(pal ? pal.length : 0);
    if(pal) for(const p of pal){ u32(rgbOf(p.hex)); f64(p.a); }
    nBodies++;
  };
  for(const so of list){
    const base = {hex:_stepHexOf(so), a:_stepAlpha(Array.isArray(so.mesh.material)?so.mesh.material[0]:so.mesh.material, so)};
    const node = T && T.of.has(so) ? T.of.get(so) : -1;   // [28/10]
    const sph = _stepAnalyticSpheres(so);
    if(sph){
      for(const s of sph){ head(1, s.name, base, null, node, ''); f64(s.x); f64(s.y); f64(s.z); f64(s.R); }
      continue;
    }
    // [19/11] kind 3 : cylindre exact — seulement si le moteur l'annonce (/ping stepcylinder)
    const cyl = P.cyl ? _stepAnalyticCylinder(so) : null;
    if(cyl){
      head(3, _stepExportName(so), base, null, node, T ? _stepExportInst(so) : '');
      f64(cyl.x); f64(cyl.y); f64(cyl.z); f64(cyl.ax); f64(cyl.ay); f64(cyl.az); f64(cyl.R); f64(cyl.H);
      continue;
    }
    const g = _stepBake(so);
    const pa = g.attributes.position, ix = g.index;
    let pos = pa.array;
    if(!(pos instanceof Float32Array) || pa.itemSize !== 3 || pa.isInterleavedBufferAttribute){
      pos = new Float32Array(pa.count * 3);
      for(let i = 0; i < pa.count; i++){ pos[i*3] = pa.getX(i); pos[i*3+1] = pa.getY(i); pos[i*3+2] = pa.getZ(i); }
    }
    let nT, nV = pa.count, idx = null;
    if(ix){
      nT = Math.floor(ix.count / 3);
      idx = (ix.array instanceof Uint32Array) ? ix.array.subarray(0, nT * 3) : Uint32Array.from(ix.array.subarray(0, nT * 3));
    }else{
      nT = Math.floor(nV / 3); nV = nT * 3;
    }
    const pal = _stepFacePalette(so);
    let tm = (pal && typeof _ioTriMaterial === 'function') ? _ioTriMaterial(g) : null;
    if(tm && !(tm instanceof Int32Array)) tm = Int32Array.from(tm);
    // kind 2 : référence exacte + transformation, le maillage suit comme repli.
    const exact = !!(exactSet && exactSet.has(so));
    head(exact ? 2 : 0, _stepExportName(so), base, pal, node, T ? _stepExportInst(so) : '');   // [28/10] nom d'origine
    if(exact){
      str(so._medusaRef.ref);
      for(const v of _stepExactMatrix(so)) f64(v);
      const recolored = String(so.color || '').toLowerCase() !== String(so._medusaRef.col0 || '').toLowerCase();
      u32(recolored ? 1 : 0);
      nExactSent++;
    }
    u32(nV); u32(nT); u32((idx ? 1 : 0) | (tm ? 2 : 0));
    flush();
    chunks.push(pos.subarray(0, nV * 3));
    if(idx) chunks.push(idx);
    if(tm) chunks.push(tm.subarray(0, nT));
    nTris += nT;
    g.dispose();                       // libère le GPU ; les tableaux restent vivants jusqu'à l'envoi
  }
  flush();
  countBuf.setUint32(0, nBodies, true);
  return {chunks, nBodies, nTris, nExactSent};
}

async function _expSTEPRunMedusa(objList, opts, avail){
  const t0 = performance.now();
  const P = _stepExportParams();
  const list = objList || objs;
  if(!opts.silent) showSpinner('Export STEP '+P.apInfo.name, 'MEDUSA — checking '+list.length+' object(s)…', 'indeterminate');
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  // Corps exacts d'abord : cette étape peut recharger un fichier dans MEDUSA.
  const ex = await _stepExactPrepare(list, avail, opts, P);
  if(!opts.silent) showSpinner('Export STEP '+P.apInfo.name, 'MEDUSA — baking '+list.length+' object(s)…', 'indeterminate');
  // Double rAF : le spinner est peint avant la cuisson synchrone des corps.
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  scene.updateMatrixWorld(true);
  // [28/10] Arbre de l'export : seulement vers un moteur qui sait l'écrire.
  const T = _stepExportTree(list);
  if(T && !avail.tree && !opts.silent)
    nasLog('INFO','STEP export: this MEDUSA build predates the assembly tree export — every body is written under one root product');
  P.cyl = !!avail.cyl;   // [19/11] cylindres exacts si le moteur les sait écrire
  const rq = _stepMedusaRequest(list, P, ex.usable, avail.tree ? T : null);
  const tBake = performance.now();
  if(!opts.silent) showSpinner('Export STEP '+P.apInfo.name, 'MEDUSA — B-Rep of '+rq.nBodies+' body(ies), '+rq.nTris.toLocaleString('en-US')+' triangles…', 'indeterminate');

  let res;
  try{
    res = await fetch(`${_STEP_MEDUSA_URL()}/stepexport`, { method:'POST', body: new Blob(rq.chunks) });
  }catch(e){
    const err = new Error('MEDUSA unreachable ('+e.message+')'); err.preStream = true; throw err;
  }
  rq.chunks.length = 0;                // la requête est partie : plus rien ne la retient
  const ctype = res.headers.get('content-type') || '';
  if(!res.ok || ctype.includes('application/json') || !res.body){
    let msg = 'HTTP '+res.status;
    try{ const j = await res.json(); if(j && j.error) msg = j.error; }catch(_){ /* corps illisible : on garde le statut */ }
    const err = new Error(msg); err.preStream = true; throw err;
  }

  // ── Lecture du flux : [u32 jsonLen][JSON], puis le texte STEP ──────────
  const sink = await _stepOpenSink(opts, P);
  const {meta, bytes, text} = await _medusaExportStream(res, sink, opts, 'Export STEP '+P.apInfo.name,
                                                        'MEDUSA: STEP export failed (unknown reason)');
  const ms = Math.round(performance.now() - t0);

  if(meta.faceStylesDropped)
    nasLog('WARN','STEP export: '+meta.faceStylesDropped+' face colors skipped (over '+meta.maxFaceStyles+' per body) — body color kept');
  if(meta.open)
    nasLog('WARN','STEP export: '+meta.open+' body(ies) are not watertight — written as open shells (surface model, not a solid)');
  if(ex.changed)
    nasLog('INFO','STEP export: '+ex.changed+' imported body(ies) changed since import — written from their mesh');
  if(meta.exactMissing)
    nasLog('WARN','STEP export: '+meta.exactMissing+' imported body(ies) could not be matched to their exact B-Rep in MEDUSA — written from their mesh');
  if(meta.exactNonRigid)
    nasLog('WARN','STEP export: '+meta.exactNonRigid+' imported body(ies) mirrored or non-uniformly scaled — written from their mesh');
  if(meta.exactFailed)
    nasLog('WARN','STEP export: '+meta.exactFailed+' exact body(ies) could not be written by OCCT — written from their mesh');
  if(meta.namesShortened)
    nasLog('WARN','STEP export: '+meta.namesShortened+' body name(s) shortened — ISO 10303-21 forbids lines over 256 characters and a string cannot be split');
  // [28/10] Arbre de l'export (champs absents d'un moteur antérieur).
  if(meta.treeNodes && !opts.silent)
    nasLog('OK','STEP export: assembly tree kept — '+(meta.assemblies||0)+' assembly product(s), '+(meta.multiBody||0)+' multi-body part(s), '+
      (meta.products||0)+' products, '+(meta.occurrences||0)+' occurrences ('+(meta.sharedOccurrences||0)+' reusing a product)');
  if(meta.treeUnmapped)
    nasLog('INFO','STEP export: '+meta.treeUnmapped+' import(s) written with world placements — the original assembly placements no longer apply (geometry edited or MEDUSA restarted)');
  if(!opts.returnText && P.cfg.logStats!==false)
    nasLog('OK','Export STEP '+P.apInfo.name+' B-Rep via MEDUSA — '+list.length+' obj — '+meta.parts+' parts — '+meta.triangles+' tris — '+
      meta.manifold+' MANIFOLD / '+meta.faceted+' FACETED / '+meta.spheres+' SPHERICAL'+
      (meta.tessellated?' / '+meta.tessellated+' TESSELLATED':'')+
      (meta.exact?' / '+meta.exact+' EXACT ('+meta.prototypes+' prototypes)':'')+(meta.open?' / '+meta.open+' OPEN':'')+
      (meta.styledItems?' / '+meta.styledItems+' styles'+(meta.faceStyles?' ('+meta.faceStyles+' per face)':''):'')+
      ' — '+(bytes/1024).toFixed(1)+' KB — '+ms+'ms (bake '+Math.round(tBake-t0)+'ms, B-Rep '+Math.round(meta.planMs)+'ms on '+
      meta.threads+' threads)');
  if(!opts.silent) hideSpinner();
  return opts.returnText ? text : undefined;
}

// Lecture d'un flux d'export de MEDUSA — [u32 jsonLen][JSON], puis le texte du
// fichier — écrit au fil de l'eau dans `sink` (cf. _stepOpenSink). Commun à
// /stepexport et /igesexport [15/11]. Rend {meta, bytes, text}.
// Garde-fou de silence : si plus un octet n'arrive pendant 120 s, le moteur
// est considéré figé et la lecture est annulée (le fichier n'est pas écrit).
async function _medusaExportStream(res, sink, opts, title, failMsg){
  const reader = res.body.getReader();
  let stall = null, stalled = false;
  const arm = () => { clearTimeout(stall); stall = setTimeout(() => { stalled = true; reader.cancel().catch(()=>{}); }, 120000); };
  let pend = new Uint8Array(0), meta = null;
  let bytes = 0, lastUi = 0;
  try{
    arm();
    for(;;){
      const {done, value} = await reader.read();
      if(stalled) throw new Error('MEDUSA stopped sending data for 120 s');
      if(done) break;
      arm();
      let chunk = value;
      if(!meta){
        const m = new Uint8Array(pend.length + chunk.length); m.set(pend); m.set(chunk, pend.length); pend = m;
        if(pend.length < 4) continue;
        const jl = new DataView(pend.buffer, pend.byteOffset, 4).getUint32(0, true);
        if(pend.length < 4 + jl) continue;
        meta = JSON.parse(new TextDecoder().decode(pend.subarray(4, 4 + jl)));
        if(!meta.success) throw new Error(meta.error || failMsg);
        chunk = pend.subarray(4 + jl); pend = null;
        if(!chunk.length) continue;
      }
      bytes += chunk.length;
      await sink.write(chunk);
      const now = performance.now();
      if(!opts.silent && now - lastUi > 250){
        lastUi = now;
        showSpinner(title, 'MEDUSA — writing '+(bytes/1048576).toFixed(1)+' MB · '+
          meta.entities.toLocaleString('en-US')+' entities', 'indeterminate');
      }
    }
    if(!meta) throw new Error('MEDUSA closed the connection before sending anything');
  }catch(e){
    clearTimeout(stall);
    await sink.abort();
    // Flux coupé sans le chunk terminal = fetch lève ici : jamais de fichier
    // tronqué qui aurait l'air entier.
    throw e;
  }
  clearTimeout(stall);
  const text = await sink.close();
  return {meta, bytes, text};
}

// Destination du flux. Trois cas, un seul contrat {write, close, abort} :
//   • handle du picker (Chrome/Edge) → écriture DIRECTE sur disque au fil de
//     l'eau : un STEP de plusieurs Go ne transite jamais en entier par la RAM
//     de l'onglet. abort() annule l'écriture, le fichier existant reste intact ;
//   • pas de handle → morceaux accumulés en Blob, puis _nasDownload (même
//     repli qu'avant : Téléchargements, ou dialogue natif sous Electron) ;
//   • returnText → morceaux décodés en texte (round-trip interne).
// [19/11] En-tête FILE_NAME : le vrai nom du fichier écrit (pas « model.stp »)
// et un auteur vide — le fichier est celui de l'utilisateur, pas de NassLab.
function _stepFileNameOf(opts, fallback){
  const fh = opts && opts.fileHandle;
  const n = (fh && fh.name) || (fh && fh.electronPath ? String(fh.electronPath).split(/[\\/]/).pop() : '') || fallback || 'model.stp';
  return String(n).replace(/[\x00-\x1f]/g, '');
}
// Réécrit la ligne FILE_NAME d'un en-tête STEP déjà produit (moteur MEDUSA,
// toutes versions) : nom réel, auteur et organisation vides.
function _stepFixHeaderText(head, fileName){
  return head.replace(/FILE_NAME\('(?:[^']|'')*','([^']*)',\((?:[^)]*)\),\((?:[^)]*)\),/,
    (m, ts) => "FILE_NAME('" + _stepStr(fileName) + "','" + ts + "',(''),(''),");
}
async function _stepOpenSink(opts, P){
  const parts = [];
  const sink0 = await _stepOpenSinkRaw(opts, P, parts);
  if(opts.mime && opts.mime !== 'application/step') return sink0;   // IGES : en-tête déjà juste
  // L'en-tête STEP tient dans les premiers octets : on le retient jusqu'à son ENDSEC;
  const fileName = _stepFileNameOf(opts, opts.fileName || ((opts.baseName||'model')+'_'+P.apInfo.name+'.stp'));
  const enc = new TextEncoder(), dec = new TextDecoder();
  let held = '', done = false;
  const flushHead = async () => { done = true; if(held){ const t = held; held = ''; await sink0.write(enc.encode(_stepFixHeaderText(t, fileName))); } };
  return {
    write: async c => {
      if(done) return sink0.write(c);
      held += typeof c === 'string' ? c : dec.decode(c instanceof Uint8Array ? c : new Uint8Array(c), {stream:true});
      if(held.indexOf('ENDSEC;') >= 0 || held.length > 65536) await flushHead();
    },
    close: async () => { if(!done) await flushHead(); return sink0.close(); },
    abort: async () => { held = ''; return sink0.abort(); }
  };
}
async function _stepOpenSinkRaw(opts, P, parts){
  if(!opts.returnText && opts.fileHandle && !opts.fileHandle.electronPath){
    try{
      const ws = await opts.fileHandle.createWritable();
      return {
        write: c => ws.write(c),
        close: async () => { await ws.close(); return undefined; },
        abort: async () => { try{ await ws.abort(); }catch(_){ /* déjà fermé */ } }
      };
    }catch(e){
      nasLog('WARN','FileHandle write: '+e.message+' — browser fallback');
    }
  }
  return {
    write: c => { parts.push(c); },
    close: async () => {
      if(opts.returnText){
        const dec = new TextDecoder(); let s = '';
        for(const c of parts) s += dec.decode(c, {stream:true});
        return s + dec.decode();
      }
      // [15/11] opts.fileName / opts.mime : nom et type d'un autre format (IGES).
      const mime = opts.mime || 'application/step';
      await _nasStepSave(opts.fileName || ((opts.baseName||'model')+'_'+P.apInfo.name+'.stp'), new Blob(parts, {type:mime}), opts.fileHandle, mime);
      parts.length=0;
      return undefined;
    },
    abort: async () => { parts.length = 0; }
  };
}

// ══════════════════════════════════════════════════════════════════════════
// [15/11 — Nass : « il faut aussi faire des exports iges, dans les règles de
// l'art »] EXPORT IGES 5.3 — POST /igesexport (MEDUSA)
// ══════════════════════════════════════════════════════════════════════════
// Même requête que l'export STEP (NSX1 : corps cuits, références aux B-Rep
// exacts que MEDUSA tient encore, sphères analytiques, palettes de faces), même
// flux de réponse ; le fichier IGES est écrit par MEDUSA (OCCT), avec :
//   • « Surfaces » (défaut) : une surface rognée 144 par face, courbes de bord
//     142 en 3D (et en 2D hors des plans) — la représentation la plus lue ;
//   • « Solides » : les corps fermés en MSBO 186, les autres en surfaces 144 ;
//   • option NURBS : toute la géométrie en B-splines 126/128 ;
//   • faces périodiques coupées en deux à leur couture (défaut, comme KeyCreator ;
//     option « Split periodic faces » de SolidWorks) — une couture de surface
//     rognée est mal lue par beaucoup de receveurs ;
//   • unités mm ou pouce, noms (406-15), couleurs par corps et par face (314),
//     section globale renseignée (système, résolution, auteur, date).
// [24/11] Sans moteur : même écriture, faite par OpenCascade.js dans le navigateur
// (_expIGESRunJS) — B-Rep exacts, noms, couleurs ; seule la vitesse diffère.
globalThis._igesExportConfig = globalThis._igesExportConfig || {
  rep:        'SURFACES',   // SURFACES (144) | SOLIDS (186 + 144)
  nurbs:      false,        // toute la géométrie en B-splines
  split:      true,         // faces périodiques coupées en deux (cylindre, sphère, tore…)
  unit:       'MM',         // MM | INCH
  fusionMode: 'ROBUST',     // corps maillés : EXACT | ROBUST | FACETED (cf. STEPFusionModes)
  logStats:   true
};
let _igesExportList = null;
let _igesProbe = null;      // dernière sonde du moteur (ouverture de la modale)
function _igesListNow(){
  if(!_igesExportList) return undefined;
  return typeof _ioExportList === 'function' ? _ioExportList(_igesExportList) : _igesExportList;
}
function _igesEngineText(a){
  if(!a) return 'Checking the MEDUSA engine…';
  if(!a.ok) return 'In-browser IGES 5.3 writer (Open CASCADE WASM) — '+a.why+'; slower on large models.';
  if(!a.iges) return 'In-browser IGES 5.3 writer (Open CASCADE WASM) — this MEDUSA build ('+a.version+') predates native IGES export.';
  return 'MEDUSA engine ready — native IGES 5.3 writer.';
}
function _igesEngineShow(a){
  const t = document.getElementById('iges-export-engine');
  if(t){ t.textContent = _igesEngineText(a); t.style.color = (a && a.ok && a.iges) ? 'var(--success)' : (a ? 'var(--warn)' : ''); }
  const b = document.getElementById('iges-export-go');
  if(b) b.disabled = !a;   // [24/11] moteur ou navigateur : seule la sonde en cours bloque
}
function openIgesExportModal(list){
  _igesExportList = Array.isArray(list) ? list.slice() : null;
  const m = document.getElementById('iges-export-modal');
  if(!m){ const l = _igesListNow(); _igesExportList = null; _expIGESRun(l); return; }   // garde-fou si la modale est absente
  const sc = document.getElementById('iges-export-scope');
  if(sc && typeof _expScopeText === 'function') sc.textContent = _expScopeText(_igesExportList);
  const cfg = globalThis._igesExportConfig || {};
  const pick = (name, v) => { const r = m.querySelector('input[name="'+name+'"][value="'+v+'"]'); if(r) r.checked = true; };
  pick('igesRep', cfg.rep || 'SURFACES');
  pick('igesUnit', cfg.unit || 'MM');
  pick('igesFusionMode', cfg.fusionMode || 'ROBUST');
  const nb = document.getElementById('iges-nurbs'); if(nb) nb.checked = !!cfg.nurbs;
  const spl = document.getElementById('iges-split'); if(spl) spl.checked = cfg.split !== false;
  const st = document.getElementById('iges-show-stats'); if(st) st.checked = cfg.logStats !== false;
  _igesProbe = null; _igesEngineShow(null);
  m.style.display = 'flex';
  _stepMedusaProbe().then(a => { _igesProbe = a; if(m.style.display !== 'none') _igesEngineShow(a); });
}
function closeIgesExportModal(){ const m = document.getElementById('iges-export-modal'); if(m) m.style.display = 'none'; }
function cancelIgesExportModal(){ _igesExportList = null; closeIgesExportModal(); }
// Même règle que doStepExport : le sélecteur de fichier s'ouvre DANS le geste
// du clic, avant tout calcul (sinon Chrome lève NotAllowedError).
async function doIgesExport(){
  const val = (name, d) => { const r = document.querySelector('input[name="'+name+'"]:checked'); return r ? r.value : d; };
  const nb = document.getElementById('iges-nurbs');
  const spl = document.getElementById('iges-split');
  const st = document.getElementById('iges-show-stats');
  const list = _igesListNow();
  const baseName = (typeof _ioExportBaseName === 'function') ? _ioExportBaseName(list) : 'model';
  if(list && !list.length){ nasLog('WARN','IGES export: the selected bodies are no longer in the scene'); cancelIgesExportModal(); return; }
  let fileHandle = null;
  if(window.electronAPI?.isElectron){
    const selected = await electronAPI.showSaveDialog({defaultPath: baseName+'.igs', filters:[{name:'IGES 5.3', extensions:['igs','iges']}]});
    if(!selected){ nasLog('INFO','IGES export canceled before calculation'); return; }
    fileHandle = {electronPath: selected};
  }
  if(typeof showSaveFilePicker === 'function' && !(window.electronAPI && window.electronAPI.isElectron)){
    try{
      fileHandle = await showSaveFilePicker({
        suggestedName: baseName+'.igs',
        types: [{ description:'IGES File (.igs / .iges)', accept:{'model/iges':['.igs','.iges']} }],
        excludeAcceptAllOption: false
      });
    }catch(e){
      if(e.name === 'AbortError') return;     // utilisateur a annulé → silencieux
      nasLog('WARN','showSaveFilePicker: '+e.message+' — browser fallback');
    }
  }
  globalThis._igesExportConfig = {
    rep:        val('igesRep', 'SURFACES'),
    nurbs:      !!(nb && nb.checked),
    split:      spl ? spl.checked : true,
    unit:       val('igesUnit', 'MM'),
    fusionMode: val('igesFusionMode', 'ROBUST'),
    logStats:   st ? st.checked : true
  };
  _igesExportList = null;
  closeIgesExportModal();
  _expIGESRun(list, {fileHandle, baseName});
}
function expIGES(list){ openIgesExportModal(list); }

// Paramètres de la requête NSX1 : ceux de l'export STEP (fusion, quantification),
// tirés du mode choisi pour les corps maillés. Le protocole porté par la requête
// (AP214) ne sert qu'à la fusion coplanaire côté moteur.
function _igesExportParams(){
  const cfg = globalThis._igesExportConfig || {};
  const mode = STEPFusionModes[cfg.fusionMode] ? cfg.fusionMode : 'ROBUST';
  const mInfo = STEPFusionModes[mode];
  const rep = cfg.rep === 'SOLIDS' ? 'SOLIDS' : 'SURFACES';
  return {cfg, mode, mInfo, apInfo: STEPApVersions.AP214, tol: mInfo.tolerance != null ? mInfo.tolerance : 1e-5,
          keyDec: mInfo.decimals != null ? mInfo.decimals : 6, rep, nurbs: !!cfg.nurbs, split: cfg.split !== false,
          unit: cfg.unit === 'INCH' ? 'INCH' : 'MM',
          title: 'Export IGES', what: 'IGES export'};
}

// Porte d'entrée : Promise résolue avec le texte si opts.returnText, sinon
// undefined après écriture du fichier. Erreur franche si le moteur manque.
async function _expIGESRun(objList, opts){
  opts = opts || {};
  const avail = await _stepMedusaProbe();
  if(!avail.ok || !avail.iges){
    if(!opts.silent) nasLog('INFO', 'IGES export: ' + (avail.ok ? 'this MEDUSA build predates native IGES export' : avail.why) + ' — using the in-browser writer (Open CASCADE WASM)');
    return _expIGESRunJS(objList, opts);
  }
  try{
    return await _expIGESRunMedusa(objList, opts, avail);
  }catch(e){
    if(!opts.silent) hideSpinner();
    nasLog('ERROR','IGES export via MEDUSA failed: '+(e&&e.message||e)+' — no file written');
    if(opts.returnText) throw e;
    return undefined;
  }
}

async function _expIGESRunMedusa(objList, opts, avail){
  const t0 = performance.now();
  const P = _igesExportParams();
  const list = objList || objs;
  const repText = P.rep === 'SOLIDS' ? 'solids (MSBO 186)' : 'trimmed surfaces (144)';
  if(!opts.silent) showSpinner(P.title, 'MEDUSA — checking '+list.length+' object(s)…', 'indeterminate');
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  // Corps exacts d'abord : cette étape peut recharger un fichier dans MEDUSA.
  const ex = await _stepExactPrepare(list, avail, opts, P);
  if(!opts.silent) showSpinner(P.title, 'MEDUSA — baking '+list.length+' object(s)…', 'indeterminate');
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  scene.updateMatrixWorld(true);
  P.cyl = !!avail.cyl;
  const rq = _stepMedusaRequest(list, P, ex.usable, null);
  const tBake = performance.now();
  if(!opts.silent) showSpinner(P.title, 'MEDUSA — IGES '+repText+' of '+rq.nBodies+' body(ies), '+rq.nTris.toLocaleString('en-US')+' triangles…', 'indeterminate');
  const q = new URLSearchParams({ brep: P.rep === 'SOLIDS' ? '1' : '0', nurbs: P.nurbs ? '1' : '0', split: P.split ? '1' : '0',
                                  unit: P.unit === 'INCH' ? 'in' : 'mm', name: String(opts.baseName || 'model').slice(0, 120) });
  let res;
  try{
    res = await fetch(`${_STEP_MEDUSA_URL()}/igesexport?${q}`, { method:'POST', body: new Blob(rq.chunks) });
  }catch(e){
    throw new Error('MEDUSA unreachable ('+e.message+')');
  }
  rq.chunks.length = 0;
  const ctype = res.headers.get('content-type') || '';
  if(!res.ok || ctype.includes('application/json') || !res.body){
    let msg = 'HTTP '+res.status;
    try{ const j = await res.json(); if(j && j.error) msg = j.error; }catch(_){ /* corps illisible : on garde le statut */ }
    throw new Error(msg);
  }
  const sink = await _stepOpenSink(Object.assign({}, opts, {fileName: (opts.baseName || 'model')+'.igs', mime: 'model/iges'}), P);
  const {meta, bytes, text} = await _medusaExportStream(res, sink, opts, P.title, 'MEDUSA: IGES export failed (unknown reason)');
  const ms = Math.round(performance.now() - t0);
  if(meta.open)
    nasLog('WARN','IGES export: '+meta.open+' body(ies) are not watertight — written as open surfaces, not solids');
  if(meta.openAsSurfaces && P.rep === 'SOLIDS')
    nasLog('INFO','IGES export: '+meta.openAsSurfaces+' body(ies) or body part(s) without a closed shell written as trimmed surfaces (144) — an MSBO solid (186) only holds closed shells');
  if(meta.nurbsWhole)
    nasLog('INFO','IGES export: '+meta.nurbsWhole+' body(ies) with a face closed in both directions (full torus) written with B-spline geometry — periodic faces kept whole');
  if(ex.changed)
    nasLog('INFO','IGES export: '+ex.changed+' imported body(ies) changed since import — written from their mesh');
  if(meta.exactMissing)
    nasLog('WARN','IGES export: '+meta.exactMissing+' imported body(ies) could not be matched to their exact B-Rep in MEDUSA — written from their mesh');
  if(meta.exactNonRigid)
    nasLog('WARN','IGES export: '+meta.exactNonRigid+' imported body(ies) mirrored or non-uniformly scaled — written from their mesh');
  if(meta.exactFailed)
    nasLog('WARN','IGES export: '+meta.exactFailed+' exact body(ies) could not be written by OCCT — written from their mesh');
  if(meta.empty)
    nasLog('WARN','IGES export: '+meta.empty+' body(ies) without usable geometry skipped');
  if(!opts.returnText && P.cfg.logStats !== false)
    nasLog('OK','Export IGES 5.3 via MEDUSA — '+list.length+' obj — '+repText+(meta.nurbs ? ', NURBS only' : '')+', '+(meta.unit === 'INCH' ? 'inch' : 'mm')+
      ' — '+meta.bodies+' bodies: '+meta.exact+' EXACT / '+meta.manifold+' PLANAR B-Rep / '+meta.faceted+' FACETED / '+meta.spheres+' SPHERICAL'+
      (meta.open ? ' / '+meta.open+' OPEN' : '')+' — '+meta.faces.toLocaleString('en-US')+' faces'+(meta.faceColors ? ' ('+meta.faceColors+' coloured)' : '')+
      (meta.splitFaces ? ', periodic faces split (+'+meta.splitFaces+')' : '')+
      ', '+meta.entities.toLocaleString('en-US')+' entities, resolution '+meta.resolution+(meta.unit === 'INCH' ? ' in' : ' mm')+
      ' — '+(bytes/1024).toFixed(1)+' KB — '+ms+'ms (bake '+Math.round(tBake-t0)+'ms, B-Rep '+Math.round(meta.buildMs)+'ms, IGES '+
      Math.round(meta.transferMs)+'ms on '+meta.threads+' threads)');
  if(!opts.silent) hideSpinner();
  return opts.returnText ? text : undefined;
}

// ══════════════════════════════════════════════════════════════════════════
// Writer JS — repli sans moteur. Inchangé sur le fond depuis l'audit du 18/09 ;
// seuls les paramètres (_stepExportParams) et la détection de sphères
// (_stepAnalyticSpheres) sont désormais partagés avec le chemin MEDUSA.
// ══════════════════════════════════════════════════════════════════════════
function _expSTEPRunJS(objList, opts){
  opts = opts || {};
  const t0=performance.now();
  // Mode de fusion, protocole, tolérance, clé de quantification : cf. _stepExportParams.
  const {cfg:_cfg, mode:_mode, mInfo:_mInfo, apInfo:_apInfo, tol:_tol, keyDec:_keyDec}=_stepExportParams();
  if(!opts.silent) showSpinner('Export STEP '+_apInfo.name,'Mode: '+_mInfo.name+' — B-Rep…');
  // Double rAF : garantit que le spinner est peint avant le traitement synchrone.
  // [FIX 17/07] Retourne désormais une Promise (résolue avec le texte STEP si
  // opts.returnText, sinon undefined) — 100% rétro-compatible : les appels
  // existants ignorent déjà la valeur de retour (fire-and-forget).
  return new Promise((resolve)=>{
  requestAnimationFrame(()=>requestAnimationFrame(async ()=>{
    scene.updateMatrixWorld(true);
    const cv=(x,y,z)=>[x,-z,y]; // Three.js Y-up → STEP Z-up
    const f=v=>_stepReal(v,6);            // coordonnées écrites
    // Clé de fusion (sommets, plans). Le zéro négatif est ramené à '0.…' :
    // sinon deux sommets distants de 2e-9 de part et d'autre de zéro portent
    // des clés différentes et la face refuse de se fermer.
    const q=v=>{const s=(+v).toFixed(_keyDec); return s.charCodeAt(0)===45&&+s===0?s.slice(1):s;};
    _stepStr.truncated=0;
    let id=0; const L=[];
    const E=()=>{ id++; return id; };
    const W=(s)=>{ L.push('#'+id+' = '+s+';'); };
    // [24/09] Entité déjà mise en lignes (listes tesselées : des milliers de
    // points) — écrite telle quelle, sans repli à 72 colonnes.
    const WR=(s)=>{ L.push({raw:s}); };
    const R=a=>'('+a.map(i=>'#'+i).join(',')+')';   // liste de références, jamais vide ici

    // ── Boilerplate AP — paramétré par _apInfo ────────────────────────────
    // Émet APPLICATION_CONTEXT, APPLICATION_PROTOCOL_DEFINITION, les unités et
    // le placement origine. Les PRODUCT sont émis plus bas, un par corps.
    // APPLICATION_PROTOCOL_DEFINITION n'est pas référencée en aval (métadonnée
    // de conformance — les validateurs STEP l'exigent, les parseurs géo non).
    const iAC =E(); W("APPLICATION_CONTEXT('"+_stepStr(_apInfo.appCtxText)+"')");
    E();            W("APPLICATION_PROTOCOL_DEFINITION('"+_stepStr(_apInfo.apdStd)+"','"+_stepStr(_apInfo.apdName)+"',"+_apInfo.apdYear+",#"+iAC+")");
    // [24/09] Unités sous leur forme NORMALISÉE (LENGTH_UNIT / PLANE_ANGLE_UNIT /
    // SOLID_ANGLE_UNIT), comme OCCT. L'ancienne forme « SI_UNIT(...) *_MEASURE_WITH_UNIT »
    // n'était pas reconnue comme radian par les lecteurs : sans effet sur un
    // maillage, fatale à tout angle (demi-angle d'un cône). Même correction dans MEDUSA.
    const iUL =E(); W("(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))");
    const iUA =E(); W("(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))");
    const iUS =E(); W("(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT())");
    const iUM =E(); W("UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE("+_stepReal(_tol,12)+"),#"+iUL+",'distance_accuracy_value','confusion accuracy')");
    const iGC =E(); W("(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#"+iUM+")) GLOBAL_UNIT_ASSIGNED_CONTEXT((#"+iUL+",#"+iUA+",#"+iUS+")) REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY'))");
    // Origine partagée : la géométrie est cuite en coordonnées monde, donc chaque
    // composant de l'assemblage porte la transformation identité.
    const iCP0=E(); W("CARTESIAN_POINT('',(0.,0.,0.))");
    const iDZ0=E(); W("DIRECTION('',(0.,0.,1.))");
    const iDX0=E(); W("DIRECTION('',(1.,0.,0.))");
    const iAX0=E(); W("AXIS2_PLACEMENT_3D('',#"+iCP0+",#"+iDZ0+",#"+iDX0+")");
    // Contextes de produit — partagés par tous les produits du fichier.
    const iPC =E(); W(_apInfo.ctxProduct+"('',#"+iAC+",'mechanical')");
    const iPDC=E(); W(_apInfo.ctxDefApi+"('"+_stepStr(_apInfo.ctxDefName)+"',#"+iAC+",'design')");

    // ── Styles (AP203 via SHAPE_APPEARANCE_LAYER_MIM, AP214, AP242) ───────
    // Chaîne normative ISO 10303-46 :
    //   COLOUR_RGB → FILL_AREA_STYLE_COLOUR → FILL_AREA_STYLE →
    //   SURFACE_STYLE_FILL_AREA → SURFACE_SIDE_STYLE → SURFACE_STYLE_USAGE →
    //   PRESENTATION_STYLE_ASSIGNMENT → STYLED_ITEM
    // Transparence : SURFACE_SIDE_STYLE porte en plus un
    //   SURFACE_STYLE_RENDERING_WITH_PROPERTIES(.NORMAL_SHADING.,#colour,(#transp))
    //   avec SURFACE_STYLE_TRANSPARENT(1 − alpha). C'est le couple que lisent
    //   OCCT (XCAFDoc_ColorTool, alpha), FreeCAD et les visionneuses.
    // La chaîne est mise en cache par (teinte, alpha) : un modèle de 500 corps
    // rouges opaques n'émet qu'une seule fois les 7 entités de style.
    const _styleCache=new Map();
    const styledItemIds=[];
    const _style=(hex,a)=>{
      const k=hex+'|'+a.toFixed(3);
      if(_styleCache.has(k)) return _styleCache.get(k);
      const r=parseInt(hex.slice(0,2),16)/255, g=parseInt(hex.slice(2,4),16)/255, b=parseInt(hex.slice(4,6),16)/255;
      const iRGB =E(); W("COLOUR_RGB('',"+f(r)+","+f(g)+","+f(b)+")");
      const iFASC=E(); W("FILL_AREA_STYLE_COLOUR('',#"+iRGB+")");
      const iFAS =E(); W("FILL_AREA_STYLE('',(#"+iFASC+"))");
      const iSSFA=E(); W("SURFACE_STYLE_FILL_AREA(#"+iFAS+")");
      const sides=[iSSFA];
      if(a<1){
        const iTR=E(); W("SURFACE_STYLE_TRANSPARENT("+f(1-a)+")");
        const iRP=E(); W("SURFACE_STYLE_RENDERING_WITH_PROPERTIES(.NORMAL_SHADING.,#"+iRGB+",(#"+iTR+"))");
        sides.push(iRP);
      }
      const iSSS =E(); W("SURFACE_SIDE_STYLE('',"+R(sides)+")");
      const iSSU =E(); W("SURFACE_STYLE_USAGE(.BOTH.,#"+iSSS+")");
      const iPSA =E(); W("PRESENTATION_STYLE_ASSIGNMENT((#"+iSSU+"))");
      _styleCache.set(k,iPSA); return iPSA;
    };
    // STYLED_ITEM de corps, puis OVER_RIDING_STYLED_ITEM pour chaque face qui
    // s'écarte de la teinte du corps — exactement la construction d'OCCT.
    // [FIX V4.2.7 19/06, même piège] _style() émet des entités : son id est
    // résolu AVANT le E() englobant, jamais dans l'argument du W().
    const _styleBody=(iItem,hex,a)=>{
      const iPSA=_style(hex,a);
      const iSI=E(); W("STYLED_ITEM('color',(#"+iPSA+"),#"+iItem+")");
      styledItemIds.push(iSI); return iSI;
    };
    const _styleFace=(iFace,hex,a,iParent)=>{
      const iPSA=_style(hex,a);
      const iSI=E(); W("OVER_RIDING_STYLED_ITEM('overriding color',(#"+iPSA+"),#"+iFace+",#"+iParent+")");
      styledItemIds.push(iSI); return iSI;
    };

    // ── B-Rep par objet : merge coplanaire → MANIFOLD_SOLID_BREP ──────
    // Triangles coplanaires connexes regroupés en faces planes (B-Rep) :
    // ADVANCED_FACE(PLANE) + EDGE_LOOP/ORIENTED_EDGE/EDGE_CURVE(LINE)/
    // VERTEX_POINT, arêtes+sommets dédupliqués (Map) → topologie partagée.
    // [FIX V4.2.7 19/06] Avant : une face avec >1 boucle (trou planaire — perçage qui
    // traverse une face plate, cas fréquent) faisait abandonner TOUT l'objet en
    // FACETED_BREP (1 face/triangle). Cause confirmée par audit du STEP exporté
    // (model.stp : 14562 FACE_SURFACE pour 14622 triangles — fallback déclenché par
    // une seule face à trou parmi des centaines de faces planes par ailleurs fusionnables).
    // Extension : chaque composante connexe trace TOUTES ses boucles de bord (pas juste
    // la première), classées outer/trou par aire 2D projetée (la plus grande en valeur
    // absolue = outer — le trou est mécaniquement plus petit). Le sens de bouclage sort
    // automatiquement correct (outer CCW, trou CW) du chaînage d'arêtes dirigées — propriété
    // topologique du maillage source, aucune logique de flip nécessaire (vérifié : normale
    // résultante pointe vers l'extérieur du solide sur le cas de test boîte+perçage,
    // volume recalculé après réimport OCCT exact à 336mm³ pour 10×10×4 − 4×4×4).
    // [18/09] La clé de plan inclut l'index de matériau : deux triangles coplanaires
    // de couleurs différentes ne fusionnent plus dans la même face, condition pour
    // que chaque ADVANCED_FACE porte une couleur unique.
    const _planarMerge=(tris)=>{
      if(!tris.length)return null;
      const vk=p=>q(p[0])+'|'+q(p[1])+'|'+q(p[2]);
      const pk=t=>q(t.nx)+','+q(t.ny)+','+q(t.nz)+','+
        q(t.nx*t.A[0]+t.ny*t.A[1]+t.nz*t.A[2])+','+t.m;
      const groups=new Map();
      tris.forEach((t,i)=>{const k=pk(t);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(i);});
      const faces=[]; let assigned=0;
      for(const idxs of groups.values()){
        const dirSet=new Map();
        idxs.forEach(i=>{const t=tris[i],P=[t.A,t.B,t.C];
          for(let e=0;e<3;e++){const dk=vk(P[e])+'>'+vk(P[(e+1)%3]);
            if(!dirSet.has(dk))dirSet.set(dk,[]);dirSet.get(dk).push(i);}});
        const adj=new Map(); idxs.forEach(i=>adj.set(i,new Set()));
        idxs.forEach(i=>{const t=tris[i],P=[t.A,t.B,t.C];
          for(let e=0;e<3;e++){const rk=vk(P[(e+1)%3])+'>'+vk(P[e]);
            (dirSet.get(rk)||[]).forEach(j=>{if(j!==i){adj.get(i).add(j);adj.get(j).add(i);}});}});
        const seen=new Set();
        for(const start of idxs){
          if(seen.has(start))continue;
          const comp=[],stk=[start]; seen.add(start);
          while(stk.length){const c=stk.pop();comp.push(c);
            for(const nb of adj.get(c))if(!seen.has(nb)){seen.add(nb);stk.push(nb);}}
          const dCount=new Map();
          comp.forEach(i=>{const t=tris[i],P=[t.A,t.B,t.C];
            for(let e=0;e<3;e++){const dk=vk(P[e])+'>'+vk(P[(e+1)%3]);
              dCount.set(dk,(dCount.get(dk)||0)+1);}});
          const bndPairs=[];
          comp.forEach(i=>{const t=tris[i],P=[t.A,t.B,t.C];
            for(let e=0;e<3;e++){const u=P[e],v=P[(e+1)%3];
              if(!dCount.has(vk(v)+'>'+vk(u)))bndPairs.push([u,v]);}});
          // [24/09] Plus de plafond à 5000 arêtes de bord : il ne protégeait que
          // la recherche linéaire du point de départ, remplacée par uPt ci-dessous.
          if(bndPairs.length===0)return null;
          // Trace TOUTES les boucles fermées de la composante (pas juste la première) —
          // même logique de chaînage que _traceNakedLoops (STEP import, cap-fill).
          const nextOf=new Map();
          const uPt=new Map();
          for(const [u,v] of bndPairs){
            const ku=vk(u);
            if(nextOf.has(ku))return null; // pincement : deux arêtes de bord sortantes → ambigu
            nextOf.set(ku,{v,vk:vk(v)}); uPt.set(ku,u);
          }
          const visited=new Set(), loops=[];
          for(const [startKey] of nextOf){
            if(visited.has(startKey))continue;
            const startPt=uPt.get(startKey);
            const loop=[startPt]; visited.add(startKey); let curKey=startKey;
            while(true){
              const nxt=nextOf.get(curKey);
              if(!nxt)return null; // chaîne cassée → topologie ambiguë
              if(nxt.vk===startKey){loop.closed=true;break;}
              if(visited.has(nxt.vk))return null; // collision → ambiguë
              loop.push(nxt.v); visited.add(nxt.vk); curKey=nxt.vk;
            }
            loops.push(loop);
          }
          if(loops.some(l=>!l.closed))return null;
          // Classification outer/trou par aire 2D projetée (plan de la composante)
          const nrm=[tris[comp[0]].nx,tris[comp[0]].ny,tris[comp[0]].nz];
          const arb=Math.abs(nrm[0])<0.9?[1,0,0]:[0,1,0];
          const crs=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
          const nrmz=a=>{const l=Math.hypot(...a)||1;return[a[0]/l,a[1]/l,a[2]/l];};
          const uAx=nrmz(crs(arb,nrm)), vAx=nrmz(crs(nrm,uAx));
          const dt=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
          const sgnArea2D=loop=>{const p2=loop.map(p=>[dt(p,uAx),dt(p,vAx)]);
            let a=0; for(let i=0;i<p2.length;i++){const[x1,y1]=p2[i],[x2,y2]=p2[(i+1)%p2.length];a+=x1*y2-x2*y1;}
            return a/2;};
          const withArea=loops.map(l=>({loop:l,area:sgnArea2D(l)}));
          withArea.sort((a,b)=>Math.abs(b.area)-Math.abs(a.area));
          const outer=withArea[0], holes=withArea.slice(1);
          faces.push({outerLoop:outer.loop, holeLoops:holes.map(h=>h.loop), n:nrm, m:tris[comp[0]].m});
          assigned+=comp.length;
        }
      }
      if(assigned!==tris.length || faces.length < 4) return null;
      // Validation edge-manifold étendue : compte les arêtes de TOUTES les boucles
      // (outer + trous), pas juste l'outer — garantit un CLOSED_SHELL valide.
      const _ev=new Map();
      faces.forEach(fc=>{
        [fc.outerLoop, ...fc.holeLoops].forEach(L=>{
          for(let i=0;i<L.length;i++){const a=vk(L[i]),b=vk(L[(i+1)%L.length]);
            const ek=a<b?a+'~'+b:b+'~'+a; _ev.set(ek,(_ev.get(ek)||0)+1);}
        });
      });
      if([..._ev.values()].some(v=>v!==2)) return null;
      return faces;
    };
    // Émission MANIFOLD_SOLID_BREP — faces planes + arêtes/sommets partagés.
    // Rend {brep, faces:[{id,m}]} : les ids de face servent aux couleurs par face.
    const _emitManifold=(faces,name)=>{
      const vk=p=>q(p[0])+'|'+q(p[1])+'|'+q(p[2]);
      const vtxMap=new Map();
      const mkVtx=p=>{const k=vk(p);if(vtxMap.has(k))return vtxMap.get(k);
        const cp=E();W("CARTESIAN_POINT('',("+f(p[0])+","+f(p[1])+","+f(p[2])+"))");
        const vp=E();W("VERTEX_POINT('',#"+cp+")");
        const ent={cp,vp,k};vtxMap.set(k,ent);return ent;};
      const edgeMap=new Map();
      const mkEdge=(pA,pB)=>{
        const vA=mkVtx(pA),vB=mkVtx(pB);
        const sk=vA.k<vB.k?vA.k+'/'+vB.k:vB.k+'/'+vA.k;
        if(edgeMap.has(sk)){const ex=edgeMap.get(sk);return{ec:ex.ec,or:(vA.k===ex.v1k)?'.T.':'.F.'};}
        const dx=pB[0]-pA[0],dy=pB[1]-pA[1],dz=pB[2]-pA[2];
        const dl=Math.sqrt(dx*dx+dy*dy+dz*dz)||1;
        const iDD=E();W("DIRECTION('',("+f(dx/dl)+","+f(dy/dl)+","+f(dz/dl)+"))");
        const iVEC=E();W("VECTOR('',#"+iDD+",1.)");
        const iLN=E();W("LINE('',#"+vA.cp+",#"+iVEC+")");
        const iEC=E();W("EDGE_CURVE('',#"+vA.vp+",#"+vB.vp+",#"+iLN+",.T.)");
        edgeMap.set(sk,{ec:iEC,v1k:vA.k});return{ec:iEC,or:'.T.'};
      };
      // EDGE_LOOP depuis une boucle ordonnée — factorisé (outer ET trous l'utilisent).
      // [FIX V4.2.7 19/06] iEL résolu et CAPTURÉ avant tout E() englobant — ne jamais
      // appeler un générateur d'id à l'intérieur de l'argument d'un W() (l'id lu par W()
      // est la variable globale courante : un appel imbriqué la fait avancer entre la
      // réservation et l'écriture → désalignement id réservé / id réellement écrit).
      const mkEdgeLoop=(Lp)=>{
        const n=Lp.length;
        const oeIds=Lp.map((p,i)=>{const{ec,or}=mkEdge(p,Lp[(i+1)%n]);
          const iOE=E();W("ORIENTED_EDGE('',*,*,#"+ec+","+or+")");return iOE;});
        const iEL=E();W("EDGE_LOOP('',"+R(oeIds)+")");
        return iEL;
      };
      const faceIds=[];
      faces.forEach(fc=>{
        const [nx,ny,nz]=fc.n;
        // [FIX V4.2.7 19/06] FACE_OUTER_BOUND (1) + FACE_BOUND par trou (0..N) — avant :
        // un seul bound, pas de notion de trou. Le sens de bouclage des trous sort déjà
        // correct (CW vs CCW outer) du chaînage d'arêtes dirigées de _planarMerge —
        // aucune inversion à faire ici, juste émettre FACE_BOUND au lieu de OUTER_BOUND.
        const outerEL=mkEdgeLoop(fc.outerLoop);
        const iFOB=E();W("FACE_OUTER_BOUND('',#"+outerEL+",.T.)");
        const boundIds=[iFOB];
        (fc.holeLoops||[]).forEach(hLoop=>{
          const holeEL=mkEdgeLoop(hLoop);
          const iFB=E();W("FACE_BOUND('',#"+holeEL+",.T.)");
          boundIds.push(iFB);
        });
        const Lp=fc.outerLoop,p0=Lp[0],p1=Lp[1];
        let rx=p1[0]-p0[0],ry=p1[1]-p0[1],rz=p1[2]-p0[2];
        const dot=rx*nx+ry*ny+rz*nz; rx-=dot*nx;ry-=dot*ny;rz-=dot*nz;
        const rl=Math.sqrt(rx*rx+ry*ry+rz*rz)||1; rx/=rl;ry/=rl;rz/=rl;
        const iCP=E();W("CARTESIAN_POINT('',("+f(p0[0])+","+f(p0[1])+","+f(p0[2])+"))");
        const iDN=E();W("DIRECTION('',("+f(nx)+","+f(ny)+","+f(nz)+"))");
        const iDR=E();W("DIRECTION('',("+f(rx)+","+f(ry)+","+f(rz)+"))");
        const iAX=E();W("AXIS2_PLACEMENT_3D('',#"+iCP+",#"+iDN+",#"+iDR+")");
        const iPLn=E();W("PLANE('',#"+iAX+")");
        const iAF=E();W("ADVANCED_FACE('',"+R(boundIds)+",#"+iPLn+",.T.)");
        faceIds.push({id:iAF,m:fc.m});
      });
      const iSH=E();W("CLOSED_SHELL('',"+R(faceIds.map(x=>x.id))+")");
      const iBR=E();W("MANIFOLD_SOLID_BREP('"+_stepStr(name)+"',#"+iSH+")");
      return {brep:iBR, faces:faceIds};
    };
    // Coque fermée ⇔ chaque arête non orientée partagée par exactement deux triangles.
    const _closedMesh=tris=>{
      const par=new Map();
      const bump=(a,b)=>{const k=a<b?a+'~'+b:b+'~'+a; par.set(k,(par.get(k)||0)+1);};
      for(const t of tris){ bump(t.ka,t.kb); bump(t.kb,t.kc); bump(t.kc,t.ka); }
      for(const v of par.values()) if(v!==2) return false;
      return true;
    };
    // Émission FACETED_BREP compacte — AP203 / AP214 (et repli JS).
    // [18/09] Une coque ouverte ne sort plus en CLOSED_SHELL. Un maillage non
    // étanche — la moitié des modèles NASA, tout ce qui est scanné ou décoratif —
    // était déclaré solide fermé : le lecteur y voit un solide invalide et en
    // calcule un volume qui ne veut rien dire. La parité des arêtes tranche, et
    // une coque ouverte part en OPEN_SHELL + SHELL_BASED_SURFACE_MODEL, ce qui
    // est la vérité et ce qu'écrit OCCT dans le même cas.
    // [24/09] 8 → 3 entités par triangle, dans ce que la norme permet : un PLANE
    // par plan DISTINCT partagé par les triangles coplanaires, origine du repère
    // sur un sommet déjà écrit, ref_direction (OPTIONAL) omise. Même règle que
    // MEDUSA (stepx::planFaceted).
    const _emitFaceted=(tris,name)=>{
      const ptMap=new Map(), plMap=new Map();
      const mkPt=(k,p)=>{let i=ptMap.get(k); if(i!==undefined)return i;
        i=E();W("CARTESIAN_POINT('',("+f(p[0])+","+f(p[1])+","+f(p[2])+"))");
        ptMap.set(k,i);return i;};
      const faceIds=[];
      tris.forEach(t=>{
        const iA=mkPt(t.ka,t.A),iB=mkPt(t.kb,t.B),iC=mkPt(t.kc,t.C);
        const pk=q(t.nx)+','+q(t.ny)+','+q(t.nz)+','+q(t.nx*t.A[0]+t.ny*t.A[1]+t.nz*t.A[2]);
        let iPL=plMap.get(pk);
        if(iPL===undefined){
          const iDN=E();W("DIRECTION('',("+f(t.nx)+","+f(t.ny)+","+f(t.nz)+"))");
          const iAX=E();W("AXIS2_PLACEMENT_3D('',#"+iA+",#"+iDN+",$)");
          iPL=E();W("PLANE('',#"+iAX+")");
          plMap.set(pk,iPL);
        }
        const iPLp=E();W("POLY_LOOP('',(#"+iA+",#"+iB+",#"+iC+"))");
        const iFOB=E();W("FACE_OUTER_BOUND('',#"+iPLp+",.T.)");
        const iFC=E();W("FACE_SURFACE('',(#"+iFOB+"),#"+iPL+",.T.)");
        faceIds.push({id:iFC,m:t.m});
      });
      if(_closedMesh(tris)){
        const iSH=E();W("CLOSED_SHELL('',"+R(faceIds.map(x=>x.id))+")");
        const iBR=E();W("FACETED_BREP('"+_stepStr(name)+"',#"+iSH+")");
        return {brep:iBR, faces:faceIds, open:false};
      }
      const iSH=E();W("OPEN_SHELL('',"+R(faceIds.map(x=>x.id))+")");
      const iBR=E();W("SHELL_BASED_SURFACE_MODEL('"+_stepStr(name)+"',(#"+iSH+"))");
      return {brep:iBR, faces:faceIds, open:true};
    };
    // Émission TESSELÉE AP242 — ISO 10303-42 éd.4 / CAx-IF « 3D Tessellated
    // Geometry » : un COORDINATES_LIST par corps, une TRIANGULATED_FACE par
    // matériau (pnindex vide si le corps est uni : les triangles visent alors
    // directement la liste), TESSELLATED_SOLID si fermé, sinon TESSELLATED_SHELL.
    // Normales non écrites (liste vide, autorisée). Même règle que MEDUSA
    // (stepx::planTess) ; lignes : 3 points, 16 indices ou 4 triangles.
    const _emitTess=(tris,name)=>{
      const vid=new Map(), pts=[];
      const idOf=(k,p)=>{let i=vid.get(k); if(i===undefined){i=pts.length; vid.set(k,i); pts.push(p);} return i;};
      const mats=[];
      for(const t of tris){ if(mats.indexOf(t.m)<0){ mats.push(t.m); if(mats.length>4096) break; } }
      const single=mats.length===1||mats.length>4096;
      const groups=(single?[tris[0].m]:mats).map(m=>({m, pn:[], tri:[]}));
      for(const G of groups){
        const local=single?null:new Map();
        for(const t of tris){
          if(!single && t.m!==G.m) continue;
          for(const [k,p] of [[t.ka,t.A],[t.kb,t.B],[t.kc,t.C]]){
            const gv=idOf(k,p);
            if(single){ G.tri.push(gv); continue; }
            let l=local.get(gv); if(l===undefined){ l=G.pn.length; local.set(gv,l); G.pn.push(gv); }
            G.tri.push(l);
          }
        }
      }
      const sep=(k,per)=>k===0?'\n  ':(k%per===0?',\n  ':',');
      const iCL=E();
      { const a=new Array(pts.length);
        for(let k=0;k<pts.length;k++){ const p=pts[k]; a[k]=sep(k,3)+'('+f(p[0])+','+f(p[1])+','+f(p[2])+')'; }
        WR('#'+iCL+" = COORDINATES_LIST('',"+pts.length+",("+a.join('')+'));'); }
      const faceIds=groups.map(G=>{
        const iTF=E();
        const pa=new Array(G.pn.length);
        for(let k=0;k<G.pn.length;k++) pa[k]=sep(k,16)+(G.pn[k]+1);
        const nt=G.tri.length/3, ta=new Array(nt);
        for(let k=0;k<nt;k++) ta[k]=sep(k,4)+'('+(G.tri[3*k]+1)+','+(G.tri[3*k+1]+1)+','+(G.tri[3*k+2]+1)+')';
        WR('#'+iTF+" = TRIANGULATED_FACE('',#"+iCL+","+(G.pn.length||pts.length)+",(),$,("+pa.join('')+"),("+ta.join('')+'));');
        return {id:iTF, m:G.m};
      });
      const open=!_closedMesh(tris);
      const iTS=E();W((open?"TESSELLATED_SHELL('":"TESSELLATED_SOLID('")+_stepStr(name)+"',"+R(faceIds.map(x=>x.id))+",$)");
      return {brep:iTS, faces:faceIds, open, tess:true};
    };
    // Nombre d'entités d'un B-Rep fusionné (même compte que stepx::planarMerge).
    const _manifoldCount=faces=>{
      const vs=new Set(), es=new Set(); let n=0;
      const vk=p=>q(p[0])+'|'+q(p[1])+'|'+q(p[2]);
      for(const fc of faces){
        n+=6;
        for(const Lp of [fc.outerLoop,...fc.holeLoops]){
          n+=Lp.length+2;
          for(let i=0;i<Lp.length;i++){ const a=vk(Lp[i]), b=vk(Lp[(i+1)%Lp.length]); vs.add(a); es.add(a<b?a+'~'+b:b+'~'+a); }
        }
      }
      return 2*vs.size+4*es.size+n+2;
    };
    // Émission sphère analytique — MANIFOLD_SOLID_BREP à 1 face SPHERICAL_SURFACE.
    // Topologie canonique OCCT : 1 face sphérique bornée par UNE couture méridienne
    // (demi-cercle pôle-sud → pôle-nord, plan X-Z) parcourue 2× (.T. puis .F.).
    // Pôles = sommets dégénérés (singularité v=±π/2 de la paramétrisation sphérique).
    // ~14 entités/sphère au lieu de ~100k (FACETED_BREP à res 128). Importé natif par
    // OCCT/FreeCAD/Fusion/Autodesk Viewer. NB orientation : si normales inversées au
    // réimport, flipper le flag .T. de l'ADVANCED_FACE en .F.
    const _emitSphere=(cx,cy,cz,Rd,name)=>{
      const iC =E();W("CARTESIAN_POINT('',("+f(cx)+","+f(cy)+","+f(cz)+"))");
      const iDZ=E();W("DIRECTION('',(0.,0.,1.))");
      const iDX=E();W("DIRECTION('',(1.,0.,0.))");
      const iAX=E();W("AXIS2_PLACEMENT_3D('',#"+iC+",#"+iDZ+",#"+iDX+")");
      const iSS=E();W("SPHERICAL_SURFACE('',#"+iAX+","+f(Rd)+")");
      const iCN=E();W("CARTESIAN_POINT('',("+f(cx)+","+f(cy)+","+f(cz+Rd)+"))");
      const iVN=E();W("VERTEX_POINT('',#"+iCN+")");
      const iCSp=E();W("CARTESIAN_POINT('',("+f(cx)+","+f(cy)+","+f(cz-Rd)+"))");
      const iVS=E();W("VERTEX_POINT('',#"+iCSp+")");
      // cercle couture : axe -Y (plan méridien X-Z), ref -Z (θ=0 → pôle sud)
      const iCC =E();W("CARTESIAN_POINT('',("+f(cx)+","+f(cy)+","+f(cz)+"))");
      const iCDz=E();W("DIRECTION('',(0.,-1.,0.))");
      const iCDx=E();W("DIRECTION('',(0.,0.,-1.))");
      const iCAX=E();W("AXIS2_PLACEMENT_3D('',#"+iCC+",#"+iCDz+",#"+iCDx+")");
      const iCIR=E();W("CIRCLE('',#"+iCAX+","+f(Rd)+")");
      const iEC =E();W("EDGE_CURVE('',#"+iVS+",#"+iVN+",#"+iCIR+",.T.)");
      const iO1 =E();W("ORIENTED_EDGE('',*,*,#"+iEC+",.T.)");
      const iO2 =E();W("ORIENTED_EDGE('',*,*,#"+iEC+",.F.)");
      const iEL =E();W("EDGE_LOOP('',(#"+iO1+",#"+iO2+"))");
      const iFB =E();W("FACE_OUTER_BOUND('',#"+iEL+",.T.)");
      const iAF =E();W("ADVANCED_FACE('',(#"+iFB+"),#"+iSS+",.T.)");
      const iSH =E();W("CLOSED_SHELL('',(#"+iAF+"))");
      const iBR =E();W("MANIFOLD_SOLID_BREP('"+_stepStr(name)+"',#"+iSH+")");
      return {brep:iBR, faces:[{id:iAF,m:-1}]};
    };

    // [19/11] Cylindre exact : CYLINDRICAL_SURFACE + deux PLANE, topologie
    // canonique OCCT (couture droite, deux cercles) — même schéma que MEDUSA.
    const _emitCylinder=(b,a,R,H,name)=>{   // b : centre de la base, a : axe unitaire (repère STEP)
      let xr=Math.abs(a[0])<0.9?[1,0,0]:[0,1,0];
      const dt=xr[0]*a[0]+xr[1]*a[1]+xr[2]*a[2];
      xr=[xr[0]-dt*a[0],xr[1]-dt*a[1],xr[2]-dt*a[2]]; const xl=Math.hypot(xr[0],xr[1],xr[2]); xr=xr.map(v=>v/xl);
      const t=[b[0]+a[0]*H,b[1]+a[1]*H,b[2]+a[2]*H];
      const P3=p=>"("+f(p[0])+","+f(p[1])+","+f(p[2])+")";
      const iB=E();W("CARTESIAN_POINT('',"+P3(b)+")");
      const iA=E();W("DIRECTION('',"+P3(a)+")");
      const iX=E();W("DIRECTION('',"+P3(xr)+")");
      const iAB=E();W("AXIS2_PLACEMENT_3D('',#"+iB+",#"+iA+",#"+iX+")");
      const iCS=E();W("CYLINDRICAL_SURFACE('',#"+iAB+","+f(R)+")");
      const iT=E();W("CARTESIAN_POINT('',"+P3(t)+")");
      const iAT=E();W("AXIS2_PLACEMENT_3D('',#"+iT+",#"+iA+",#"+iX+")");
      const iPB=E();W("PLANE('',#"+iAB+")");
      const iPT=E();W("PLANE('',#"+iAT+")");
      const iC1=E();W("CARTESIAN_POINT('',"+P3([b[0]+R*xr[0],b[1]+R*xr[1],b[2]+R*xr[2]])+")");
      const iV1=E();W("VERTEX_POINT('',#"+iC1+")");
      const iC2=E();W("CARTESIAN_POINT('',"+P3([t[0]+R*xr[0],t[1]+R*xr[1],t[2]+R*xr[2]])+")");
      const iV2=E();W("VERTEX_POINT('',#"+iC2+")");
      const iCB=E();W("CIRCLE('',#"+iAB+","+f(R)+")");
      const iCT=E();W("CIRCLE('',#"+iAT+","+f(R)+")");
      const iVE=E();W("VECTOR('',#"+iA+","+f(H)+")");
      const iLN=E();W("LINE('',#"+iC1+",#"+iVE+")");
      const iEB=E();W("EDGE_CURVE('',#"+iV1+",#"+iV1+",#"+iCB+",.T.)");
      const iET=E();W("EDGE_CURVE('',#"+iV2+",#"+iV2+",#"+iCT+",.T.)");
      const iES=E();W("EDGE_CURVE('',#"+iV1+",#"+iV2+",#"+iLN+",.T.)");
      const o1=E();W("ORIENTED_EDGE('',*,*,#"+iEB+",.T.)");
      const o2=E();W("ORIENTED_EDGE('',*,*,#"+iES+",.T.)");
      const o3=E();W("ORIENTED_EDGE('',*,*,#"+iET+",.F.)");
      const o4=E();W("ORIENTED_EDGE('',*,*,#"+iES+",.F.)");
      const iL1=E();W("EDGE_LOOP('',(#"+o1+",#"+o2+",#"+o3+",#"+o4+"))");
      const iB1=E();W("FACE_OUTER_BOUND('',#"+iL1+",.T.)");
      const iF1=E();W("ADVANCED_FACE('',(#"+iB1+"),#"+iCS+",.T.)");
      const o5=E();W("ORIENTED_EDGE('',*,*,#"+iEB+",.F.)");
      const iL2=E();W("EDGE_LOOP('',(#"+o5+"))");
      const iB2=E();W("FACE_OUTER_BOUND('',#"+iL2+",.T.)");
      const iF2=E();W("ADVANCED_FACE('',(#"+iB2+"),#"+iPB+",.F.)");
      const o6=E();W("ORIENTED_EDGE('',*,*,#"+iET+",.T.)");
      const iL3=E();W("EDGE_LOOP('',(#"+o6+"))");
      const iB3=E();W("FACE_OUTER_BOUND('',#"+iL3+",.T.)");
      const iF3=E();W("ADVANCED_FACE('',(#"+iB3+"),#"+iPT+",.T.)");
      const iSH=E();W("CLOSED_SHELL('',(#"+iF1+",#"+iF2+",#"+iF3+"))");
      const iBR=E();W("MANIFOLD_SOLID_BREP('"+_stepStr(name)+"',#"+iSH+")");
      return {brep:iBR, faces:[{id:iF1,m:-1},{id:iF2,m:-1},{id:iF3,m:-1}]};
    };

    // Clé de soudure d'un sommet (tolérance du mode), partagée par les émetteurs.
    const _vk=p=>q(p[0])+'|'+q(p[1])+'|'+q(p[2]);
    // ── boucle par objet — MANIFOLD_SOLID_BREP / TESSELLATED / FACETED_BREP ─
    // parts[] : un élément par SOLIDE émis = un PRODUCT dans l'assemblage.
    const parts=[];
    let totalTris=0, nManifold=0, nFaceted=0, nSphere=0, nCyl=0, nTess=0, nFaceStyled=0, nStyleDropped=0, nOpen=0;
    // [28/10] so : l'objet d'origine, pour l'arbre de l'export (cf. _stepExportTree).
    const _pushPart=(res,name,base,pal,faceted,so)=>{
      parts.push({brep:res.brep, faces:res.faces, name:name, base:base, pal:pal,
                  faceted:!!faceted, open:!!res.open, tess:!!res.tess, so:so||null});
      if(res.open) nOpen++;
    };
    // ISO 10303-514 : ADVANCED_BREP_SHAPE_REPRESENTATION n'accepte que des faces
    // avancees (ADVANCED_FACE, bords en EDGE_LOOP). Un FACETED_BREP, dont les
    // bords sont des POLY_LOOP, releve de FACETED_BREP_SHAPE_REPRESENTATION —
    // l'ancien export mettait les deux dans la meme entite.
    // Une coque ouverte n'est pas un solide : elle releve de
    // MANIFOLD_SURFACE_SHAPE_REPRESENTATION (SHELL_BASED_SURFACE_MODEL).
    // Tessellé : TESSELLATED_SHAPE_REPRESENTATION, reliée au produit comme les
    // autres (CAx-IF, cas « tessellated only »).
    const _repOf=pt=>pt.rep?pt.rep:(pt.tess?'TESSELLATED_SHAPE_REPRESENTATION':(pt.open?'MANIFOLD_SURFACE_SHAPE_REPRESENTATION'
      :(pt.faceted?'FACETED_BREP_SHAPE_REPRESENTATION':'ADVANCED_BREP_SHAPE_REPRESENTATION')));
    // Items géométriques d'une pièce : un corps exact peut en porter plusieurs (solides d'une pièce).
    const _itemsOf=pt=>[pt.brep].concat(pt.more||[]);
    // [24/11] Corps importés sans MEDUSA, inchangés : B-Rep d'origine réécrit par le
    // Worker OCCT (_stepExactBrowser), entités greffées ici avec nos #id. Pas pour le
    // texte interne (opts.returnText : aller-retour de réparation, qui veut le maillage).
    let nExact=0;
    const _xb=opts.returnText?null:await _stepExactBrowser(objList||objs, opts, 'Export STEP '+_apInfo.name);
    if(_xb && !opts.silent) showSpinner('Export STEP '+_apInfo.name,'Mode: '+_mInfo.name+' — B-Rep…');
    (objList||objs).forEach(so=>{
      const base={hex:_stepHexOf(so), a:_stepAlpha(Array.isArray(so.mesh.material)?so.mesh.material[0]:so.mesh.material, so)};
      const _x=_xb && _xb.map.get(so);
      if(_x){
        const roots=[]; let rep=null;
        // Couleurs de faces d'origine (XCAF), sauf si l'utilisateur a recoloré le corps
        // (même règle que MEDUSA : xflags bit0).
        const recol=_x.csg ? false : (!so._medusaRef || String(so.color||'').toLowerCase()!==String(so._medusaRef.col0||'').toLowerCase());   // [24/11] CSG : couleurs relevées sur le maillage
        const fcs=[], pal=[], palIx=new Map();
        for(const it of _x.items){
          const x=_x.shapes[it.p];
          const P=_stepExactPlace(x, it.m, E, _stepExactNum);
          for(const [nid,t] of P.lines) L.push('#'+nid+' = '+t+';');
          const r0=roots.length;
          roots.push(...P.roots);
          rep=(rep && rep!==x.rep)?'SHAPE_REPRESENTATION':x.rep;
          if(!recol && x.fcol) x.faces.forEach((fid,i)=>{
            const h=x.fcol[i] && x.fcol[i].slice(1); if(!h) return;   // _style attend 'rrggbb'
            let m=palIx.get(h); if(m===undefined){ m=pal.length; palIx.set(h,m); pal.push({hex:h, a:base.a}); }
            fcs.push({id:P.map.get(fid), m, r:r0+x.froot[i]});
          });
        }
        const _nm=_stepExportName(so);
        parts.push({brep:roots[0], more:roots.slice(1), faces:fcs, name:_nm, base:base, pal:pal.length?pal:null,
                    faceted:false, open:false, tess:false, so:so, rep:rep});
        nExact++;
        return;
      }
      // ── Sphère(s) analytique(s) → SPHERICAL_SURFACE ──────────────────────
      // Évite l'explosion FACETED_BREP (res 128 → ~32k triangles/sphère).
      // Décision partagée avec le chemin MEDUSA : cf. _stepAnalyticSpheres.
      const _sph=_stepAnalyticSpheres(so);
      if(_sph){
        _sph.forEach(s=>{
          const C=cv(s.x,s.y,s.z);
          _pushPart(_emitSphere(C[0],C[1],C[2],s.R,s.name), s.name, base, null, false, so);
          nSphere++;
        });
        return;
      }
      const _cyl=_stepAnalyticCylinder(so);
      if(_cyl){
        const nm=_stepExportName(so);
        _pushPart(_emitCylinder(cv(_cyl.x,_cyl.y,_cyl.z), cv(_cyl.ax,_cyl.ay,_cyl.az), _cyl.R, _cyl.H, nm), nm, base, null, false, so);
        nCyl++;
        return;
      }
      const gHD=_stepBake(so);
      const pos=gHD.attributes.position, ix=gHD.index;
      const nT=ix?ix.count/3:pos.count/3; totalTris+=nT;
      // Index de matériau par triangle : c'est lui qui portera la couleur de face.
      const pal=_stepFacePalette(so);
      const triMat=(pal && typeof _ioTriMaterial==='function') ? _ioTriMaterial(gHD) : null;
      const tris=[];
      for(let i=0;i<nT;i++){
        const ai=ix?ix.getX(i*3):i*3, bi=ix?ix.getX(i*3+1):i*3+1, ci=ix?ix.getX(i*3+2):i*3+2;
        const A=cv(pos.getX(ai),pos.getY(ai),pos.getZ(ai));
        const B=cv(pos.getX(bi),pos.getY(bi),pos.getZ(bi));
        const C=cv(pos.getX(ci),pos.getY(ci),pos.getZ(ci));
        const ex=B[0]-A[0],ey=B[1]-A[1],ez=B[2]-A[2],gx=C[0]-A[0],gy=C[1]-A[1],gz=C[2]-A[2];
        let nx=ey*gz-ez*gy,ny=ez*gx-ex*gz,nz=ex*gy-ey*gx;
        const nl=Math.sqrt(nx*nx+ny*ny+nz*nz);
        // [24/09] Triangle effondré à la soudure (deux sommets sur la même clé) :
        // écarté, il donnait une boucle à sommet répété — comme MEDUSA.
        const ka=_vk(A), kb=_vk(B), kc=_vk(C);
        if(ka===kb||kb===kc||ka===kc)continue;
        // [01/12 — audit manifold] Aiguille (aire ~0, trois sommets distincts) : GARDÉE.
        // L'ancien « nl<1e-10 → skip » ouvrait trois arêtes à nu par aiguille : un corps
        // fermé sortait en TESSELLATED_SHELL / OPEN_SHELL. Sa normale, indéfinie, est
        // empruntée plus bas au voisin de son arête la plus longue (même plan).
        if(nl<1e-10){ tris.push({A,B,C,nx:0,ny:0,nz:0,m:triMat?triMat[i]:-1,ka,kb,kc,needle:true}); continue; }
        nx/=nl;ny/=nl;nz/=nl;
        tris.push({A,B,C,nx,ny,nz,m:triMat?triMat[i]:-1,ka,kb,kc});
      }
      if(tris.some(t=>t.needle)){
        const eT=new Map(), ek=(u,v)=>u<v?u+'~'+v:v+'~'+u;
        for(const t of tris) if(!t.needle){ eT.set(ek(t.ka,t.kb),t); eT.set(ek(t.kb,t.kc),t); eT.set(ek(t.kc,t.ka),t); }
        for(let pass=0;pass<4;pass++){
          let left=0;
          for(const t of tris){
            if(!t.needle) continue;
            const P=[[t.A,t.B,t.ka,t.kb],[t.B,t.C,t.kb,t.kc],[t.C,t.A,t.kc,t.ka]]
              .map(([p,r,u,v])=>({d:Math.hypot(r[0]-p[0],r[1]-p[1],r[2]-p[2]),k:ek(u,v)})).sort((a,b)=>b.d-a.d);
            const nb=P.map(x=>eT.get(x.k)).find(x=>x);
            if(!nb){ left++; continue; }
            t.nx=nb.nx; t.ny=nb.ny; t.nz=nb.nz; t.needle=false;
            eT.set(ek(t.ka,t.kb),t); eT.set(ek(t.kb,t.kc),t); eT.set(ek(t.kc,t.ka),t);
          }
          if(!left) break;
        }
        for(const t of tris) if(t.needle){ t.nx=0; t.ny=0; t.nz=1; t.needle=false; }
      }
      if(!tris.length){gHD.dispose();return;}
      // ── Choix de la représentation (même règle que stepx::planBody) ─────
      // [24/09] L'ADVANCED_FACE par triangle courbe (~18 entités) faisait
      // grossir un STEP de 357 Mo à 2,2 Go. AP242 : tessellé ; AP203/214 :
      // FACETED_BREP compact ; le B-Rep à faces planes n'est gardé que s'il
      // reste proche en taille (pièces polyédriques), ou pour un petit corps.
      const ap242=_apInfo.name==='AP242';
      const vSet=new Set(), plSet=new Set();
      for(const t of tris){
        vSet.add(t.ka); vSet.add(t.kb); vSet.add(t.kc);
        plSet.add(q(t.nx)+','+q(t.ny)+','+q(t.nz)+','+q(t.nx*t.A[0]+t.ny*t.A[1]+t.nz*t.A[2]));
      }
      const alt=ap242 ? 300+34*vSet.size+24*tris.length : 65*vSet.size+135*plSet.size+130*tris.length;
      const budget=Math.max(16384,(ap242?8:2)*alt);
      let merged=null;
      if(_mode!=='FACETED' && 47*11*plSet.size<=budget){
        merged=_planarMerge(tris);
        if(merged && 47*_manifoldCount(merged)>budget) merged=null;
      }
      const _nm=_stepExportName(so);   // [28/10] nom d'origine d'un corps importé
      if(merged){_pushPart(_emitManifold(merged,_nm), _nm, base, pal, false, so); nManifold++;}
      else if(ap242){_pushPart(_emitTess(tris,_nm), _nm, base, pal, false, so); nTess++;}
      else{_pushPart(_emitFaceted(tris,_nm), _nm, base, pal, true, so); nFaceted++;}
      gHD.dispose();
    });

    // ── Produits, assemblage et styles ─────────────────────────────────────
    // Un PRODUCT par corps (choix de l'utilisateur), relié au produit racine par
    // NEXT_ASSEMBLY_USAGE_OCCURRENCE — c'est la structure que lisent XCAF (OCCT),
    // FreeCAD, SolidWorks : sans elle, les corps arrivaient anonymes dans un seul
    // produit fourre-tout et tous les noms de l'arbre NASSCAD étaient perdus.
    // Un seul corps → un seul produit, pas d'assemblage à un composant.
    const _usedIds=new Set();
    const _uniqueId=(n)=>{                      // PRODUCT.id doit rester distinctif
      let base=(n&&String(n).trim())||'Body', k=base, i=2;
      while(_usedIds.has(k)){ k=base+' ('+(i++)+')'; }
      _usedIds.add(k); return k;
    };
    // Squelette produit : PRODUCT → FORMATION → DEFINITION → DEFINITION_SHAPE.
    const _emitProduct=(name)=>{
      const pid=_uniqueId(name);
      const iPr =E(); W("PRODUCT('"+_stepStr(pid)+"','"+_stepStr(name||pid)+"','',(#"+iPC+"))");
      const iPDF=E(); W(_apInfo.srcSpec
        ? "PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE('','',#"+iPr+",.NOT_KNOWN.)"
        : "PRODUCT_DEFINITION_FORMATION('','',#"+iPr+")");
      const iPD =E(); W("PRODUCT_DEFINITION('design','',#"+iPDF+",#"+iPDC+")");
      const iPDS=E(); W("PRODUCT_DEFINITION_SHAPE('','',#"+iPD+")");
      return {iPr,iPDF,iPD,iPDS};
    };
    // ── AP203 : appareil de configuration control ─────────────────────────
    // CONFIG_CONTROL_DESIGN impose que chaque version de produit porte son
    // approbation, son classement de sécurité, son créateur et ses dates.
    // Ces entités manquaient : le fichier se disait AP203 sans en respecter le
    // contenu. Personne, organisation, rôles, approbation et date sont partagés ;
    // seul le classement de sécurité est propre à chaque produit (comme OCCT).
    let _cc=null;
    if(_apInfo.ccDesign){
      const d=new Date();
      const iPers=E(); W("PERSON('nasscad','','NASSCAD',$,$,$)");
      const iOrg =E(); W("ORGANIZATION('nasscad','NASSCAD','')");
      const iPO  =E(); W("PERSON_AND_ORGANIZATION(#"+iPers+",#"+iOrg+")");
      const iRCr =E(); W("PERSON_AND_ORGANIZATION_ROLE('creator')");
      const iROw =E(); W("PERSON_AND_ORGANIZATION_ROLE('design_owner')");
      const iRSu =E(); W("PERSON_AND_ORGANIZATION_ROLE('design_supplier')");
      const iRCl =E(); W("PERSON_AND_ORGANIZATION_ROLE('classification_officer')");
      const iLvl =E(); W("SECURITY_CLASSIFICATION_LEVEL('unclassified')");
      const iUTC =E(); W("COORDINATED_UNIVERSAL_TIME_OFFSET(0,$,.EXACT.)");
      const iCal =E(); W("CALENDAR_DATE("+d.getUTCFullYear()+","+d.getUTCDate()+","+(d.getUTCMonth()+1)+")");
      const iTim =E(); W("LOCAL_TIME("+d.getUTCHours()+","+d.getUTCMinutes()+",$,#"+iUTC+")");
      const iDT  =E(); W("DATE_AND_TIME(#"+iCal+",#"+iTim+")");
      const iRCrD=E(); W("DATE_TIME_ROLE('creation_date')");
      const iRClD=E(); W("DATE_TIME_ROLE('classification_date')");
      const iASt =E(); W("APPROVAL_STATUS('not_yet_approved')");
      const iApp =E(); W("APPROVAL(#"+iASt+",'')");
      const iARo =E(); W("APPROVAL_ROLE('approver')");
      E(); W("APPROVAL_PERSON_ORGANIZATION(#"+iPO+",#"+iApp+",#"+iARo+")");
      E(); W("APPROVAL_DATE_TIME(#"+iDT+",#"+iApp+")");
      _cc={iPO,iRCr,iROw,iRSu,iRCl,iLvl,iDT,iRCrD,iRClD,iApp};
    }
    // Catégorie de produit + données CC attachées à un produit donné.
    const _emitProductMeta=(P)=>{
      if(_apInfo.ccDesign){
        const iPRPC=E(); W("PRODUCT_RELATED_PRODUCT_CATEGORY('detail',$,(#"+P.iPr+"))");
        const iCat =E(); W("PRODUCT_CATEGORY('part',$)");
        E(); W("PRODUCT_CATEGORY_RELATIONSHIP('','',#"+iCat+",#"+iPRPC+")");
        const iSec =E(); W("SECURITY_CLASSIFICATION('','',#"+_cc.iLvl+")");
        E(); W("CC_DESIGN_PERSON_AND_ORGANIZATION_ASSIGNMENT(#"+_cc.iPO+",#"+_cc.iRCr+",(#"+P.iPDF+",#"+P.iPD+"))");
        E(); W("CC_DESIGN_PERSON_AND_ORGANIZATION_ASSIGNMENT(#"+_cc.iPO+",#"+_cc.iROw+",(#"+P.iPr+"))");
        E(); W("CC_DESIGN_PERSON_AND_ORGANIZATION_ASSIGNMENT(#"+_cc.iPO+",#"+_cc.iRSu+",(#"+P.iPDF+"))");
        E(); W("CC_DESIGN_PERSON_AND_ORGANIZATION_ASSIGNMENT(#"+_cc.iPO+",#"+_cc.iRCl+",(#"+iSec+"))");
        E(); W("CC_DESIGN_SECURITY_CLASSIFICATION(#"+iSec+",(#"+P.iPDF+"))");
        E(); W("CC_DESIGN_DATE_AND_TIME_ASSIGNMENT(#"+_cc.iDT+",#"+_cc.iRCrD+",(#"+P.iPD+"))");
        E(); W("CC_DESIGN_DATE_AND_TIME_ASSIGNMENT(#"+_cc.iDT+",#"+_cc.iRClD+",(#"+iSec+"))");
        E(); W("CC_DESIGN_APPROVAL(#"+_cc.iApp+",(#"+P.iPDF+",#"+P.iPD+",#"+iSec+"))");
      }else{
        E(); W("PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(#"+P.iPr+"))");
      }
    };
    // Styles d'un corps : STYLED_ITEM sur le solide, puis un
    // OVER_RIDING_STYLED_ITEM par face dont la teinte s'écarte du corps.
    const _stylePart=(pt)=>{
      if(!_apInfo.hasColors) return;
      const iSI=_styleBody(pt.brep, pt.base.hex, pt.base.a);
      const sis=[iSI].concat((pt.more||[]).map(it=>_styleBody(it, pt.base.hex, pt.base.a)));   // un STYLED_ITEM par item
      if(!pt.pal) return;
      const over=pt.faces.filter(fc=>{
        const s=pt.pal[fc.m]; return s && (s.hex!==pt.base.hex || Math.abs(s.a-pt.base.a)>1e-3);
      });
      if(over.length>_STEP_MAX_FACE_STYLES){ nStyleDropped+=over.length; return; }
      over.forEach(fc=>{ const s=pt.pal[fc.m]; _styleFace(fc.id, s.hex, s.a, sis[fc.r||0]||iSI); nFaceStyled++; });
    };

    const rootName='NASSCAD Model';
    let iRootRep;
    // [28/10] Arbre de l'export (cf. _stepExportTree) : même structure que MEDUSA
    // (stepx::prepareExport) dans son régime « monde » — la géométrie est cuite
    // en coordonnées monde, chaque placement est donc l'identité. Un sous-ensemble
    // = un produit dont les composants sont ses enfants ; une pièce à plusieurs
    // corps = un produit, tous ses corps dans une représentation (celle de leur
    // type commun, sinon une SHAPE_REPRESENTATION générique) ; un seul élément
    // sous la racine en est la racine. Chaque nœud a son produit (MEDUSA, lui,
    // partage les instances identiques).
    const _tree=_stepExportTree(objList||objs);
    let nTreeNodes=0, nTreeProducts=0, nTreeOcc=0;
    if(_tree && parts.length){
      const N=_tree.nodes, nN=N.length;
      const isAsm=N.map(n=>!!(n.flags&1));
      N.forEach(n=>{ if(n.p>=0) isAsm[n.p]=true; });
      const kids=Array.from({length:nN+1},()=>[]), items=Array.from({length:nN},()=>[]), reg=new Array(nN).fill(false);
      parts.forEach((pt,k)=>{
        let n=(pt.so && _tree.of.has(pt.so)) ? _tree.of.get(pt.so) : -1;
        if(!(n>=0 && n<nN)) n=-1;
        if(n<0){ kids[nN].push({part:k}); return; }
        const chain=[]; for(let m=n; m>=0 && !reg[m]; m=N[m].p) chain.push(m);
        for(let i=chain.length-1;i>=0;i--){ const m=chain[i]; reg[m]=true; const p=N[m].p; kids[p<0?nN:p].push({node:m}); }
        if(isAsm[n]) kids[n].push({part:k}); else items[n].push(k);
      });
      const _prod=(name)=>{ const P=_emitProduct(name); nTreeProducts++; return P; };
      const _partProduct=(pt,k,name)=>{
        const nm=name||pt.name||('Body '+(k+1));
        const P=_prod(nm);
        const iRep=E(); W(_repOf(pt)+"('"+_stepStr(name||pt.name||'')+"',"+R([iAX0].concat(_itemsOf(pt)))+",#"+iGC+")");
        E(); W("SHAPE_DEFINITION_REPRESENTATION(#"+P.iPDS+",#"+iRep+")");
        _emitProductMeta(P);
        return {P,iRep};
      };
      let nauoSeq=0;
      const _writeNode=(n)=>{
        const nm=N[n].name||(isAsm[n]?'Assembly':'Part');
        nTreeNodes++;
        if(!isAsm[n]){
          const its=items[n].map(k=>parts[k]);
          const P=_prod(nm);
          const types=new Set(its.map(_repOf));
          const iRep=E(); W((types.size===1?_repOf(its[0]):'SHAPE_REPRESENTATION')+"('"+_stepStr(nm)+"',"+R([iAX0].concat(...its.map(_itemsOf)))+",#"+iGC+")");
          E(); W("SHAPE_DEFINITION_REPRESENTATION(#"+P.iPDS+",#"+iRep+")");
          _emitProductMeta(P);
          its.forEach(_stylePart);
          return {P,iRep};
        }
        return _writeAsm(nm, kids[n]);
      };
      const _writeAsm=(nm,K)=>{
        const P=_prod(nm);
        const compAx=K.map(()=>{ const i=E(); W("AXIS2_PLACEMENT_3D('',#"+iCP0+",#"+iDZ0+",#"+iDX0+")"); return i; });
        const iRep=E(); W("SHAPE_REPRESENTATION('"+_stepStr(nm)+"',"+R([iAX0].concat(compAx))+",#"+iGC+")");
        E(); W("SHAPE_DEFINITION_REPRESENTATION(#"+P.iPDS+",#"+iRep+")");
        _emitProductMeta(P);
        K.forEach((c,j)=>{
          let C, occ, pt=null;
          if(c.node!==undefined){ C=_writeNode(c.node); occ=N[c.node].inst||N[c.node].name||''; }
          else { pt=parts[c.part]; C=_partProduct(pt,c.part); occ=(pt.so?_stepExportInst(pt.so):'')||pt.name||''; }
          const iNAUO=E(); W("NEXT_ASSEMBLY_USAGE_OCCURRENCE('"+(++nauoSeq)+"','"+_stepStr(occ)+"','',#"+P.iPD+",#"+C.P.iPD+",$)");
          const iPDSp=E(); W("PRODUCT_DEFINITION_SHAPE('Placement','Placement of an item',#"+iNAUO+")");
          const iIDT =E(); W("ITEM_DEFINED_TRANSFORMATION('','',#"+iAX0+",#"+compAx[j]+")");
          const iRR  =E(); W("(REPRESENTATION_RELATIONSHIP('','',#"+C.iRep+",#"+iRep+") REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#"+iIDT+") SHAPE_REPRESENTATION_RELATIONSHIP())");
          E(); W("CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(#"+iRR+",#"+iPDSp+")");
          nTreeOcc++;
          if(pt) _stylePart(pt);
        });
        return {P,iRep};
      };
      const top=kids[nN];
      if(top.length===1 && top[0].node!==undefined) _writeNode(top[0].node);
      else if(top.length===1){ const pt=parts[top[0].part]; _partProduct(pt,0,pt.name||rootName); _stylePart(pt); }
      else _writeAsm(rootName, top);
    }else if(parts.length===1){
      // Un seul corps : produit unique, pas de NAUO — un assemblage à un
      // composant n'apporte rien et alourdit l'arbre dans le lecteur.
      const P=_emitProduct(parts[0].name||rootName);
      iRootRep=E(); W(_repOf(parts[0])+"('"+_stepStr(parts[0].name||rootName)+"',"+R([iAX0].concat(_itemsOf(parts[0])))+",#"+iGC+")");
      E(); W("SHAPE_DEFINITION_REPRESENTATION(#"+P.iPDS+",#"+iRootRep+")");
      _emitProductMeta(P);
      _stylePart(parts[0]);
    }else{
      const Root=_emitProduct(rootName);
      // Un AXIS2_PLACEMENT_3D par composant : la géométrie étant déjà cuite en
      // coordonnées monde, chaque transformation est l'identité, mais un lecteur
      // qui déplace une pièce a besoin d'un placement qui lui appartient.
      const compAx=parts.map(()=>{ const i=E(); W("AXIS2_PLACEMENT_3D('',#"+iCP0+",#"+iDZ0+",#"+iDX0+")"); return i; });
      iRootRep=E(); W("SHAPE_REPRESENTATION('"+_stepStr(rootName)+"',"+R([iAX0].concat(compAx))+",#"+iGC+")");
      E(); W("SHAPE_DEFINITION_REPRESENTATION(#"+Root.iPDS+",#"+iRootRep+")");
      _emitProductMeta(Root);
      parts.forEach((pt,k)=>{
        const P=_emitProduct(pt.name||('Body '+(k+1)));
        const iRep=E(); W(_repOf(pt)+"('"+_stepStr(pt.name||'')+"',"+R([iAX0].concat(_itemsOf(pt)))+",#"+iGC+")");
        E(); W("SHAPE_DEFINITION_REPRESENTATION(#"+P.iPDS+",#"+iRep+")");
        _emitProductMeta(P);
        // Occurrence dans l'assemblage : NAUO + la relation de représentation
        // transformée qui la géométrise (schéma OCCT/XCAF à l'identique).
        const iNAUO=E(); W("NEXT_ASSEMBLY_USAGE_OCCURRENCE('"+(k+1)+"','"+_stepStr(pt.name||'')+"','',#"+Root.iPD+",#"+P.iPD+",$)");
        const iPDSp=E(); W("PRODUCT_DEFINITION_SHAPE('Placement','Placement of an item',#"+iNAUO+")");
        const iIDT =E(); W("ITEM_DEFINED_TRANSFORMATION('','',#"+iAX0+",#"+compAx[k]+")");
        const iRR  =E(); W("(REPRESENTATION_RELATIONSHIP('','',#"+iRep+",#"+iRootRep+") REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#"+iIDT+") SHAPE_REPRESENTATION_RELATIONSHIP())");
        E(); W("CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(#"+iRR+",#"+iPDSp+")");
        _stylePart(pt);
      });
    }
    // ── Conteneur de styles (ISO 10303-46) ────────────────────────────────
    // MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION regroupe tous les
    // STYLED_ITEM du modèle et les rattache au contexte géométrique. Toutes les
    // représentations partagent ici le même contexte : un seul conteneur suffit.
    if(styledItemIds.length){
      E(); W("MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',"+R(styledItemIds)+",#"+iGC+")");
    }
    if(nStyleDropped)
      nasLog('WARN','STEP export: '+nStyleDropped+' face colors skipped (over '+_STEP_MAX_FACE_STYLES+' per body) — body color kept');
    if(nOpen)
      nasLog('WARN','STEP export: '+nOpen+' body(ies) are not watertight — written as open shells (surface model, not a solid)');
    if(_stepStr.truncated)
      nasLog('WARN','STEP export: '+_stepStr.truncated+' name(s) shortened — ISO 10303-21 forbids lines over 256 characters and a string cannot be split');

    // ── Assemblage fichier ─────────────────────────────────────────────────
    const now=new Date().toISOString().slice(0,19);
    const nObj=(objList||objs).length;
    // FILE_SCHEMA : AP203 déclare en plus SHAPE_APPEARANCE_LAYER_MIM dès qu'il y
    // a des styles — c'est ce second schéma qui autorise la chaîne couleur.
    const schemas=[_apInfo.schema];
    if(_apInfo.schemaStyle && styledItemIds.length) schemas.push(_apInfo.schemaStyle);
    const step=[
      'ISO-10303-21;',
      'HEADER;',
      "FILE_DESCRIPTION(('"+_stepStr('NASSCAD V'+NASSCAD_VERSION+' STEP B-Rep '+_apInfo.name)+"'),'2;1');",
      "FILE_NAME('"+_stepStr(_stepFileNameOf(opts, (opts.baseName||'model')+'_'+_apInfo.name+'.stp'))+"','"+now+"',(''),(''),'NASSCAD V"+NASSCAD_VERSION+"','NASSCAD V"+NASSCAD_VERSION+"','');",
      "FILE_SCHEMA(("+schemas.map(s=>"'"+_stepStr(s)+"'").join(',')+"));",
      'ENDSEC;','DATA;',
      '/* NASSCAD V'+NASSCAD_VERSION+' - nasscad.com - '+nObj+' objects - '+parts.length+' parts - '+totalTris+' triangles - '+
        (nExact?nExact+' EXACT B-REP (source) / ':'')+nManifold+' MANIFOLD_SOLID_BREP / '+nFaceted+' FACETED_BREP / '+nSphere+' SPHERICAL_SURFACE'+(nCyl?' / '+nCyl+' CYLINDRICAL_SURFACE':'')+
        (nTess?' / '+nTess+' TESSELLATED':'')+
        (nOpen?' / '+nOpen+' OPEN_SHELL':'')+
        (styledItemIds.length?' / '+styledItemIds.length+' styled items':'')+' - '+_apInfo.name+' */',
      // [28/10] Ligne à part, comme MEDUSA : la première frôle déjà les 256 caractères.
      ...(nTreeNodes ? ['/* assembly tree: '+nTreeNodes+' sub-assembly / multi-body part product(s), '+nTreeProducts+' products, '+
        nTreeOcc+' occurrences (0 reusing a product) */'] : []),
      ...L.map(s=>typeof s==='string'?_stepFold(s,72):s.raw),
      'ENDSEC;','END-ISO-10303-21;',''
    ].join('\n');
    const kb=(step.length/1024).toFixed(1);
    if(opts.returnText){
      // Round-trip interne (repair) : pas de log Export STEP classique, pas de
      // téléchargement — le texte reste en mémoire, remonté par la Promise.
      if(!opts.silent) hideSpinner();
      resolve(step);
      return;
    }
    if(_cfg.logStats!==false)
      nasLog('OK','Export STEP '+_apInfo.name+' B-Rep — '+nObj+' obj — '+parts.length+' parts — '+totalTris+' tris — '+
        (nExact?nExact+' EXACT / ':'')+nManifold+' MANIFOLD / '+nFaceted+' FACETED / '+nSphere+' SPHERICAL'+(nCyl?' / '+nCyl+' CYLINDRICAL':'')+(nTess?' / '+nTess+' TESSELLATED':'')+(nOpen?' / '+nOpen+' OPEN':'')+
        (styledItemIds.length?' / '+styledItemIds.length+' styles'+(nFaceStyled?' ('+nFaceStyled+' per face)':''):'')+
        ' — '+kb+' KB — '+Math.round(performance.now()-t0)+'ms');
    // Nom suggéré : inclut le protocole pour aider l'utilisateur à identifier
    // le fichier dans son dossier (model_AP242.stp, model_AP214.stp…).
    const _suggestedName=(opts.baseName||'model')+'_'+_apInfo.name+'.stp';
    // opts.fileHandle : handle obtenu avant le calcul (dans doStepExport, pendant le clic).
    // null si API absente ou erreur picker → _nasStepSave replie sur _nasDownload.
    await _nasStepSave(_suggestedName, new Blob([step],{type:'application/step'}), opts.fileHandle||null);
    hideSpinner();
    resolve(undefined);
  }));
  });
}

// ============================================================================
// module: ifc-export.js
// ============================================================================
;
// ═════════════════════════════════════════════════════════════════════════════
// EXPORT IFC4 TESSELE — ISO 16739
//
// L'import IFC utilise web-ifc dans le navigateur. L'export part de triangles
// que la scene a DEJA : les faire faire un aller-retour
// jusqu'au moteur ne rendrait pas un triangle de mieux, et rendrait l'export
// impossible moteur eteint. Il vit donc dans le navigateur, comme l'export STEP.
//
// IFC N'EST PAS UN AUTRE FORMAT DE FICHIER. C'est le MEME conteneur Part-21
// qu'un STEP (ISO 10303-21) avec un autre schema dedans. Tout ce que
// step-export.js sait deja faire — echappement \X2\, doublage des quotes, repli
// a 72 colonnes, ecriture des reels — s'applique tel quel, et c'est reutilise
// ici sans une ligne de copie.
//
// CE QUI EST ECRIT, et pourquoi cette forme :
//   IfcTriangulatedFaceSet, le maillage indexe natif d'IFC4. Un IfcFacetedBrep
//   ecrirait CHAQUE sommet de CHAQUE triangle comme une entite IfcCartesianPoint
//   propre : sur un corps de 100 000 triangles, 300 000 entites au lieu d'une
//   liste. Le meme modele passe de dizaines de Mo a quelques Mo.
//
//   La structure spatiale minimale que la norme impose — IfcProject, IfcSite,
//   IfcBuilding, IfcBuildingStorey, relies par des IfcRelAggregates, et les
//   corps accroches a l'etage par un IfcRelContainedInSpatialStructure. Un
//   fichier sans elle s'ouvre dans un visualiseur permissif et se fait refuser
//   partout ailleurs.
//
//   Les couleurs PAR FACE. Un corps a plusieurs materiaux sort en plusieurs
//   IfcTriangulatedFaceSet dans la MEME representation, chacun avec son
//   IfcStyledItem. C'est ce qui ferme la boucle : ce qui sort colorie par face
//   revient colorie par face a la relecture.
//
// LE PIEGE DES INDICES : CoordIndex d'IFC4 est indexe A PARTIR DE 1, pas de 0.
// Un decalage d'un cran ne plante rien — il decale toute la topologie d'un
// sommet, et le corps sort en confettis.
//
// ATTRIBUTS DERIVES : Part 21 reserve un emplacement note '*' pour chaque
// attribut DERIVE de la norme — IfcSIUnit.Dimensions,
// IfcGeometricRepresentationSubContext.CoordinateSpaceDimension et les trois
// suivants. Ils sont ecrits ici. Ne pas les confondre avec un parametre de
// trop : un validateur qui compte les parametres d'un constructeur et oublie
// les derives signale des erreurs qui n'existent pas.
// ═════════════════════════════════════════════════════════════════════════════

// Identifiant IFC : 22 caracteres, pas un UUID en clair. La norme empaquette les
// 128 bits en base 64 avec son propre alphabet — un octet donne les deux
// premiers caracteres, puis cinq groupes de trois octets donnent quatre
// caracteres chacun : 2 + 5x4 = 22.
const _IFC64 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';
function _ifcGuid(){
  const b = new Uint8Array(16);
  if(globalThis.crypto && crypto.getRandomValues) crypto.getRandomValues(b);
  else for(let i=0;i<16;i++) b[i] = (Math.random()*256)|0;
  b[6] = (b[6] & 0x0f) | 0x40;                       // UUID version 4
  b[8] = (b[8] & 0x3f) | 0x80;                       // variante RFC 4122
  const chunk = (v, n) => { let s=''; for(let i=0;i<n;i++){ s = _IFC64[v % 64] + s; v = Math.floor(v/64); } return s; };
  let out = chunk(b[0], 2);
  for(let k=1;k<16;k+=3) out += chunk(b[k]*65536 + b[k+1]*256 + b[k+2], 4);
  return out;
}

globalThis._ifcExportConfig = globalThis._ifcExportConfig || {
  decimals:   6,      // decimales des coordonnees ecrites
  weldDigits: 6,      // decimales de la cle de soudure des sommets
  parametric: true,   // primitives en geometrie EXACTE (cf. plus bas)
  logStats:   true
};

// ═════════════════════════════════════════════════════════════════════════════
// GEOMETRIE PARAMETRIQUE — ce que FreeCAD fait avant de tesseller
//
// Son exportIFC.py essaie dans cet ordre : getExtrusionData() ->
// IfcExtrudedAreaSolid ; puis SERIALIZE -> brep ; et SEULEMENT en repli
// fcsolid.tessellate(). La raison n'est pas la taille du fichier, c'est que
// l'IFC sert a passer un modele a un autre logiciel de BIM : une boite ecrite
// en 12 triangles arrive comme 12 triangles, une boite ecrite en
// IfcExtrudedAreaSolid sur un IfcRectangleProfileDef arrive comme une boite,
// avec ses cotes, EDITABLE. C'est toute la difference entre exporter en IFC et
// exporter en STL.
//
// NASSCAD sait de quoi chaque corps est fait — so.type le dit. L'export STEP
// s'en sert deja pour les spheres (SPHERICAL_SURFACE analytique au lieu de
// 32 000 triangles) ; on applique ici le meme raisonnement a tout ce qui peut
// s'exprimer exactement.
//
// LES ORIGINES NE SONT PAS LES MEMES D'UNE PRIMITIVE A L'AUTRE, et ISO 16739
// est formel — verifie, pas suppose :
//   IfcRectangleProfileDef    centre du rectangle a l'origine
//   IfcSphere                 « the center of the sphere »
//   IfcRightCircularCone      « the center of the circular area being the
//                               bottom face », sommet a +Z
// Un profil extrude part de SON plan et monte vers +Z : le repere se pose donc
// a la BASE du corps, pas en son centre.
//
// GARDE-FOU : tout corps dont la mise a l'echelle rendrait la primitive fausse
// — un cylindre aplati en ellipse, une sphere en ellipsoide, un miroir —
// repart par le chemin tesselle. Mieux vaut des triangles justes qu'un cylindre
// qui n'en est pas un.
//
// TOUTES les entites ecrites ici ont ete verifiees contre la table du schema
// IFC4 telle que web-ifc 0.0.77 la porte : nombre de parametres exact pour
// IfcRectangleProfileDef, IfcRectangleHollowProfileDef, IfcCircleProfileDef,
// IfcCircleHollowProfileDef, IfcExtrudedAreaSolid, IfcSphere et
// IfcRightCircularCone. C'est le meme lecteur qui relit les fichiers a
// l'import : verifie par aller-retour, ce qui sort d'ici revient dans NASSCAD.
function _ifcParam(so){
  const cfg = globalThis._ifcExportConfig || {};
  if(cfg.parametric === false) return null;
  const t = so && so.type;
  if(!t || !so.mesh || !so.mesh.geometry) return null;
  if(['cube','cylinder','tube','hollowbox','sphere','cone'].indexOf(t) < 0) return null;

  const g = so.mesh.geometry;
  if(!g.boundingBox) g.computeBoundingBox();
  const bb = g.boundingBox;
  if(!bb) return null;
  so.mesh.updateMatrixWorld(true);
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  so.mesh.matrixWorld.decompose(p, q, s);
  // Miroir : le determinant est negatif, la primitive sortirait retournee.
  if(s.x * s.y * s.z < 0) return null;
  const sx = Math.abs(s.x), sy = Math.abs(s.y), sz = Math.abs(s.z);
  const W = (bb.max.x - bb.min.x) * sx;   // etendue locale X, a l'echelle
  const H = (bb.max.y - bb.min.y) * sy;   // hauteur locale Y = axe d'extrusion
  const D = (bb.max.z - bb.min.z) * sz;
  if(!(W > 1e-6 && H > 1e-6 && D > 1e-6)) return null;
  if(![W,H,D].every(Number.isFinite)) return null;

  // centre de la boite englobante, en coordonnees monde
  const c = new THREE.Vector3((bb.max.x+bb.min.x)/2, (bb.max.y+bb.min.y)/2, (bb.max.z+bb.min.z)/2);
  const ctr = c.clone().applyMatrix4(so.mesh.matrixWorld);
  const up    = new THREE.Vector3(0,1,0).applyQuaternion(q).normalize();  // axe local Y
  const right = new THREE.Vector3(1,0,0).applyQuaternion(q).normalize();  // axe local X
  const base  = ctr.clone().addScaledVector(up, -H/2);
  if(![ctr.x,ctr.y,ctr.z,up.x,up.y,up.z,right.x,right.y,right.z].every(Number.isFinite)) return null;

  const round = Math.abs(W - D) / Math.max(W, D) < 1e-3;   // section circulaire ?
  const out = { W:W, H:H, D:D, ctr:ctr, base:base, up:up, right:right };

  if(t === 'cube')      { out.kind = 'rect';   return out; }
  if(t === 'hollowbox') {
    const ow = so.hboxOw, iw = so.hboxIw;
    if(!(ow > 0) || !(iw > 0) || iw >= ow) return null;
    // IfcRectangleHollowProfileDef n'a QU'UNE epaisseur de paroi. Une paroi
    // uniforme dans le repere local ne le reste apres mise a l'echelle que si
    // X et Z sont mis a la meme echelle — sinon la paroi vaut t*sx d'un cote et
    // t*sz de l'autre, et aucun IfcRectangleHollowProfileDef ne dit cela.
    // Mesure : sans ce garde-fou, +6,67 % de volume sur une boite creuse mise
    // a l'echelle (1, 1.7, 0.6).
    if(Math.abs(sx - sz) / Math.max(sx, sz) > 1e-3) return null;
    out.kind = 'rectHollow';
    out.wall = (W * (1 - iw/ow)) / 2;      // epaisseur de paroi, a l'echelle
    return out;
  }
  if(t === 'cylinder')  { if(!round) return null; out.kind = 'circ'; out.r = W/2; return out; }
  if(t === 'tube')      {
    if(!round) return null;
    const ro = so.tubeRo, ri = so.tubeRi;
    if(!(ro > 0) || !(ri > 0) || ri >= ro) return null;
    out.kind = 'circHollow'; out.r = W/2; out.wall = (W/2) * (1 - ri/ro);
    return out;
  }
  if(t === 'sphere')    {
    // une sphere mise a l'echelle non uniformement est un ellipsoide
    const m = Math.max(W,H,D);
    if(Math.abs(W-H)/m > 1e-3 || Math.abs(H-D)/m > 1e-3) return null;
    out.kind = 'sphere'; out.r = W/2; return out;
  }
  if(t === 'cone')      { if(!round) return null; out.kind = 'cone'; out.r = W/2; return out; }
  return null;
}

// ── Export ────────────────────────────────────────────────────────────────
// Meme forme que _expSTEPRun : Promise + double rAF pour que le spinner soit
// peint avant le travail synchrone, et _nasStepSave pour ecrire ou l'utilisateur
// a choisi. opts.fileHandle vient du clic (fenetre user-gesture), opts.returnText
// rend le texte sans telecharger.
async function _expIFCRun(objList, opts){
  opts = opts || {};
  const t0 = performance.now();
  const cfg = globalThis._ifcExportConfig || {};
  const precision = v => Number.isFinite(Number(v)) ? Math.max(1, Math.min(12, Math.round(Number(v)))) : 6;
  const DEC = precision(cfg.decimals == null ? 6 : cfg.decimals);
  const WD  = Math.min(DEC, precision(cfg.weldDigits == null ? 6 : cfg.weldDigits));
  const source = objList || objs;

  if(typeof _stepReal !== 'function' || typeof _stepStr !== 'function' ||
     typeof _stepFold !== 'function' || typeof _stepBake !== 'function')
    throw new Error('IFC export needs step-export.js (Part 21 writer) — not loaded');
  if(!opts.silent) showSpinner('Export IFC4','Tessellation…');

  // Await the paint before entering the try/finally, so every asynchronous
  // failure rejects the returned Promise and releases the spinner.
  try {
    const paint = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : cb => setTimeout(cb, 0);
    await new Promise(resolve => paint(resolve));
    await new Promise(resolve => paint(resolve));
    scene.updateMatrixWorld(true);
    const cv = (x,y,z)=>[x,-z,y];          // Three.js Y-up -> IFC Z-up
    const f  = v => _stepReal(v, DEC);
    // Cle de soudure : le zero negatif est ramene a '0.' — sinon deux sommets
    // distants de 2e-9 de part et d'autre de zero portent des cles differentes
    // et le maillage ne se referme pas.
    const q  = v => { const s=(+v).toFixed(WD); return (s.charCodeAt(0)===45 && +s===0) ? s.slice(1) : s; };
    _stepStr.truncated = 0;

    let id = 0; const L = [];
    const E = () => { id++; return id; };
    const W = (s) => { L.push('#'+id+' = '+s+';'); };
    // [FIX 28/09 — audit] Position EXPLICITE des profils paramétrés. IFC4 la
    // déclare optionnelle, mais web-ifc (0.0.77 comme 0.0.78) attend une référence
    // et journalise « GetRefArgument() … expected REF » sur chaque profil à '$'.
    // Un seul IfcAxis2Placement2D à l'origine, partagé par tous les profils.
    // pos2D() écrit des entités : l'appeler AVANT le E() de l'entité qui la cite.
    let _iPos2D = 0;
    const pos2D = () => {
      if(!_iPos2D){ const ip = E(); W("IFCCARTESIANPOINT((0.,0.))"); _iPos2D = E(); W("IFCAXIS2PLACEMENT2D(#"+ip+",$)"); }
      return _iPos2D;
    };
    const R = a => '('+a.map(i=>'#'+i).join(',')+')';
    const G = () => "'"+_ifcGuid()+"'";

    // ── En-tete du modele : proprietaire, unites, contexte ────────────────
    const now = new Date().toISOString().slice(0,19);
    // [19/11] Le propriétaire du modèle est l'utilisateur, anonyme ici (nom
    // vide : la règle IdentifiablePerson veut un FamilyName présent) ; NassLab
    // n'apparaît que comme éditeur de l'application (IfcApplication).
    const iPer = E(); W("IFCPERSON($,'',$,$,$,$,$,$)");
    const iOrg = E(); W("IFCORGANIZATION($,'',$,$,$)");
    const iPAO = E(); W("IFCPERSONANDORGANIZATION(#"+iPer+",#"+iOrg+",$)");
    const iDev = E(); W("IFCORGANIZATION($,'NassLab',$,$,$)");
    const iApp = E(); W("IFCAPPLICATION(#"+iDev+",'"+_stepStr(String(globalThis.NASSCAD_VERSION||'4.7.0'))+"','NASSCAD','NASSCAD')");
    const iOwn = E(); W("IFCOWNERHISTORY(#"+iPAO+",#"+iApp+",$,.ADDED.,$,$,$,"+Math.floor(Date.now()/1000)+")");

    // La scene est en millimetres, comme l'export STEP. On le DECLARE : un
    // fichier sans IfcUnitAssignment est lu en metres par defaut, soit un
    // facteur 1000 sur tout le modele.
    const iUL = E(); W("IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)");
    const iUA = E(); W("IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)");
    const iUR = E(); W("IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)");
    const iUV = E(); W("IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)");
    const iUS = E(); W("IFCUNITASSIGNMENT("+R([iUL,iUA,iUR,iUV])+")");

    const iP0 = E(); W("IFCCARTESIANPOINT((0.,0.,0.))");
    const iDZ = E(); W("IFCDIRECTION((0.,0.,1.))");
    const iDX = E(); W("IFCDIRECTION((1.,0.,0.))");
    const iAX = E(); W("IFCAXIS2PLACEMENT3D(#"+iP0+",#"+iDZ+",#"+iDX+")");
    const iCTX= E(); W("IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#"+iAX+",$)");
    // Le sous-contexte 'Body' : c'est lui que cherche tout lecteur pour savoir
    // quelle representation est la geometrie solide (par opposition a 'Axis',
    // 'FootPrint', 'Annotation').
    const iSUB= E(); W("IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,#"+iCTX+",$,.MODEL_VIEW.,$)");

    // ── Structure spatiale ────────────────────────────────────────────────
    const iPlc = E(); W("IFCLOCALPLACEMENT($,#"+iAX+")");
    const iPrj = E(); W("IFCPROJECT("+G()+",#"+iOwn+",'NASSCAD Model',$,$,$,$,(#"+iCTX+"),#"+iUS+")");
    const iSite= E(); W("IFCSITE("+G()+",#"+iOwn+",'Site',$,$,#"+iPlc+",$,$,.ELEMENT.,$,$,$,$,$)");
    const iPlcB= E(); W("IFCLOCALPLACEMENT(#"+iPlc+",#"+iAX+")");
    const iBld = E(); W("IFCBUILDING("+G()+",#"+iOwn+",'Building',$,$,#"+iPlcB+",$,$,.ELEMENT.,$,$,$)");
    const iPlcS= E(); W("IFCLOCALPLACEMENT(#"+iPlcB+",#"+iAX+")");
    const iSto = E(); W("IFCBUILDINGSTOREY("+G()+",#"+iOwn+",'Storey',$,$,#"+iPlcS+",$,$,.ELEMENT.,0.)");
    E(); W("IFCRELAGGREGATES("+G()+",#"+iOwn+",$,$,#"+iPrj +",(#"+iSite+"))");
    E(); W("IFCRELAGGREGATES("+G()+",#"+iOwn+",$,$,#"+iSite+",(#"+iBld +"))");
    E(); W("IFCRELAGGREGATES("+G()+",#"+iOwn+",$,$,#"+iBld +",(#"+iSto +"))");

    // ── Styles, mis en cache par (teinte, alpha) ──────────────────────────
    // Chaine IFC4 : IfcColourRgb -> IfcSurfaceStyleRendering -> IfcSurfaceStyle,
    // pose sur l'item par un IfcStyledItem. IfcPresentationStyleAssignment est
    // deprecie depuis IFC4 : l'IfcSurfaceStyle va directement dans Styles.
    // La transparence d'IFC est l'INVERSE de l'opacite : 1 - alpha.
    const styleCache = new Map();
    const _style = (hex, a) => {
      const key = hex+'|'+a;
      if(styleCache.has(key)) return styleCache.get(key);
      const r = parseInt(hex.slice(0,2),16)/255;
      const g = parseInt(hex.slice(2,4),16)/255;
      const b = parseInt(hex.slice(4,6),16)/255;
      const iCol = E(); W("IFCCOLOURRGB($,"+_stepReal(r,6)+","+_stepReal(g,6)+","+_stepReal(b,6)+")");
      const tr = (a < 1) ? _stepReal(1-a,6) : '$';
      const iRen = E(); W("IFCSURFACESTYLERENDERING(#"+iCol+","+tr+",$,$,$,$,$,$,.NOTDEFINED.)");
      const iSty = E(); W("IFCSURFACESTYLE('"+_stepStr(hex)+"',.BOTH.,(#"+iRen+"))");
      styleCache.set(key, iSty);
      return iSty;
    };

    // ── Un corps ──────────────────────────────────────────────────────────
    // Soude les sommets sur la cle quantifiee, groupe les triangles par
    // materiau, et rend un IfcTriangulatedFaceSet par groupe.
    let nBody=0, nTris=0, nFaceSets=0, nStyled=0, nClosed=0, nOpen=0, nUnknown=0, nEmpty=0, nKeptRaw=0, nParam=0;
    // Au-dela de ce nombre de triangles, l'attribut Closed n'est pas calcule :
    // la table de parite des aretes couterait plus que tout le reste de
    // l'export. On ecrit alors '$' — « non renseigne » — et JAMAIS une valeur
    // supposee : un .T. faux ferait croire a un solide a tout lecteur en aval.
    const CLOSED_LIMIT = 300000;

    const elemIds = [];

    // Queue commune : ranger un ou plusieurs items dans une representation, en
    // faire un produit pose a l'etage. Partagee par le chemin parametrique et
    // le chemin tesselle — un seul endroit ou la structure produit est ecrite.
    const _emitProduct = (so, oi, items, repType) => {
      const nm = so.name || ('Body '+(oi+1));
      const iRep = E(); W("IFCSHAPEREPRESENTATION(#"+iSUB+",'Body','"+repType+"',"+R(items)+")");
      const iPDS = E(); W("IFCPRODUCTDEFINITIONSHAPE($,$,(#"+iRep+"))");
      // La geometrie est cuite en coordonnees monde : le placement de chaque
      // corps est l'identite, mais il doit EXISTER — un lecteur qui deplace une
      // piece a besoin d'un placement qui lui appartient.
      const iPlcE= E(); W("IFCLOCALPLACEMENT(#"+iPlcS+",#"+iAX+")");
      const iEl  = E(); W("IFCBUILDINGELEMENTPROXY("+G()+",#"+iOwn+",'"+_stepStr(nm)+"',$,$,#"+iPlcE+",#"+iPDS+",$,.NOTDEFINED.)");
      elemIds.push(iEl);
      nBody++;
    };

    source.forEach((so, oi) => {
      let geo;
      try {
      if(!so || !so.mesh){ nEmpty++; return; }

      // ── geometrie EXACTE quand le corps en est une ───────────────────────
      const par = _ifcParam(so);
      if(par){
        const st = { hex: _stepHexOf(so),
                     a: _stepAlpha(Array.isArray(so.mesh.material)?so.mesh.material[0]:so.mesh.material, so) };
        const AZ = cv(par.up.x,    par.up.y,    par.up.z);
        const AX = cv(par.right.x, par.right.y, par.right.z);
        const place = (P) => {
          const P3 = cv(P.x, P.y, P.z);
          const ip = E(); W("IFCCARTESIANPOINT(("+f(P3[0])+","+f(P3[1])+","+f(P3[2])+"))");
          const iz = E(); W("IFCDIRECTION(("+f(AZ[0])+","+f(AZ[1])+","+f(AZ[2])+"))");
          const ix = E(); W("IFCDIRECTION(("+f(AX[0])+","+f(AX[1])+","+f(AX[2])+"))");
          const ia = E(); W("IFCAXIS2PLACEMENT3D(#"+ip+",#"+iz+",#"+ix+")");
          return ia;
        };
        const extrude = (iProf) => {
          const iPl = place(par.base);
          const iS = E(); W("IFCEXTRUDEDAREASOLID(#"+iProf+",#"+iPl+",#"+iDZ+","+f(par.H)+")");
          return iS;
        };
        let item = 0, repType = 'SweptSolid';
        if(par.kind === 'rect'){
          const p2 = pos2D(); const ip = E(); W("IFCRECTANGLEPROFILEDEF(.AREA.,$,#"+p2+","+f(par.W)+","+f(par.D)+")");
          item = extrude(ip);
        } else if(par.kind === 'rectHollow'){
          const p2 = pos2D(); const ip = E(); W("IFCRECTANGLEHOLLOWPROFILEDEF(.AREA.,$,#"+p2+","+f(par.W)+","+f(par.D)+","+f(par.wall)+",$,$)");
          item = extrude(ip);
        } else if(par.kind === 'circ'){
          const p2 = pos2D(); const ip = E(); W("IFCCIRCLEPROFILEDEF(.AREA.,$,#"+p2+","+f(par.r)+")");
          item = extrude(ip);
        } else if(par.kind === 'circHollow'){
          const p2 = pos2D(); const ip = E(); W("IFCCIRCLEHOLLOWPROFILEDEF(.AREA.,$,#"+p2+","+f(par.r)+","+f(par.wall)+")");
          item = extrude(ip);
        } else if(par.kind === 'cone'){
          // LE CONE PASSE PAR UNE REVOLUTION, PAS PAR IfcRightCircularCone.
          // Mesure sur web-ifc 0.0.77 : des quatre primitives CSG d'IFC4, il
          // ne rend que IfcSphere et IfcRightCircularCylinder ; IfcBlock et
          // IfcRightCircularCone ne rendent aucune geometrie, avec ou sans
          // enveloppe IfcCsgSolid. Un cone est exactement la revolution d'un
          // triangle rectangle autour de son cote vertical : geometrie EXACTE
          // dans le fichier, et 'SweptSolid' est le type de representation le
          // mieux supporte de toute la norme. Relu a +0,40 % — la seule
          // tessellation du lecteur.
          //
          // Le profil vit dans le plan XY de sa Position, et l'axe de
          // revolution doit etre DANS ce plan. On oriente donc Position pour
          // que son Y local porte l'axe du cone et son X local une direction
          // radiale : Z local = X ^ Y, soit AX ^ AZ.
          const cx = AX[1]*AZ[2]-AX[2]*AZ[1],
                cy = AX[2]*AZ[0]-AX[0]*AZ[2],
                cz = AX[0]*AZ[1]-AX[1]*AZ[0];
          const B3 = cv(par.base.x, par.base.y, par.base.z);
          const ip = E(); W("IFCCARTESIANPOINT(("+f(B3[0])+","+f(B3[1])+","+f(B3[2])+"))");
          const iz = E(); W("IFCDIRECTION(("+f(cx)+","+f(cy)+","+f(cz)+"))");
          const ix = E(); W("IFCDIRECTION(("+f(AX[0])+","+f(AX[1])+","+f(AX[2])+"))");
          const ipos = E(); W("IFCAXIS2PLACEMENT3D(#"+ip+",#"+iz+",#"+ix+")");
          const q1 = E(); W("IFCCARTESIANPOINT((0.,0.))");
          const q2 = E(); W("IFCCARTESIANPOINT(("+f(par.r)+",0.))");
          const q3 = E(); W("IFCCARTESIANPOINT((0.,"+f(par.H)+"))");
          const ipl = E(); W("IFCPOLYLINE((#"+q1+",#"+q2+",#"+q3+",#"+q1+"))");
          const ipr = E(); W("IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#"+ipl+")");
          const iao = E(); W("IFCCARTESIANPOINT((0.,0.,0.))");
          const iad = E(); W("IFCDIRECTION((0.,1.,0.))");   // Y local = axe du cone
          const iax = E(); W("IFCAXIS1PLACEMENT(#"+iao+",#"+iad+")");
          // Angle en RADIANS : l'en-tete declare IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)
          item = E(); W("IFCREVOLVEDAREASOLID(#"+ipr+",#"+ipos+",#"+iax+",6.283185307179586)");
          repType = 'SweptSolid';
        } else if(par.kind === 'sphere'){
          // SPHERE NUE, SANS ENVELOPPE IfcCsgSolid — et ce n'est pas un
          // raccourci. Mesure sur web-ifc 0.0.77, le lecteur que NASSCAD
          // embarque pour l'import : IfcCsgSolid(IfcSphere) ne rend AUCUNE
          // geometrie, tandis que la meme IfcSphere posee directement en item
          // est lue (r=10 relue a -1,60 %, soit la seule tessellation du
          // lecteur). Un export que le logiciel ne sait pas relire lui-meme
          // n'est pas un export.
          // La norme l'autorise explicitement : la fiche « Body CSG Geometry »
          // d'IFC4 ADD2 pose Items = IfcCsgSolid, puis ajoute « the Items
          // IfcBooleanResult and IfcPrimitive3D shall also be allowed for
          // compatibility with previous releases ».
          const isp = place(par.ctr);          // origine = CENTRE de la sphere
          // [28/09 — audit] web-ifc 0.0.77 plaçait cette sphère deux fois et la retournait ;
          // corrigé en 0.0.78 (embarquée) — la relecture NASSCAD est de nouveau exacte.
          item = E(); W("IFCSPHERE(#"+isp+","+f(par.r)+")");
          repType = 'CSG';
        }
        if(item){
          // _style() consomme des numeros d'entite : l'appeler AVANT E(), sinon
          // le E() ci-dessous est deja perime quand W() l'utilise et l'entite
          // sort sous un mauvais numero. La couleur partait a la poubelle.
          const iSty = _style(st.hex, st.a);
          E(); W("IFCSTYLEDITEM(#"+item+",(#"+iSty+"),$)");
          nStyled++;
          _emitProduct(so, oi, [item], repType);
          nParam++;
          return;   // geo n'a pas ete cuite : le finally n'a rien a liberer
        }
      }

      geo = _stepBake(so);
      const pos = geo && geo.attributes && geo.attributes.position;
      if(!pos || !pos.count){ nEmpty++; return; }
      const idx = geo.index ? geo.index.array : null;
      const triCount = (idx ? idx.length : pos.count) / 3;
      if(triCount < 1){ nEmpty++; return; }
      if(pos.itemSize !== 3 || !Number.isInteger(triCount))
        throw new Error('invalid triangle geometry');
      // Reject malformed data instead of letting the STEP real writer turn
      // NaN / Infinity into zero and silently deform a body.
      for(let v=0;v<pos.count;v++)
        if(!Number.isFinite(pos.getX(v)) || !Number.isFinite(pos.getY(v)) || !Number.isFinite(pos.getZ(v)))
          throw new Error('non-finite vertex coordinates');
      if(idx) for(const v of idx)
        if(!Number.isInteger(v) || v < 0 || v >= pos.count) throw new Error('triangle index outside vertex list');

      // materiau par triangle (groups de three.js), sinon un seul groupe
      const pal = (typeof _stepFacePalette === 'function') ? _stepFacePalette(so) : null;
      const base = { hex: _stepHexOf(so),
                     a: _stepAlpha(Array.isArray(so.mesh.material)?so.mesh.material[0]:so.mesh.material, so) };
      const matOf = new Int32Array(triCount);
      if(pal && geo.groups && geo.groups.length){
        for(const gr of geo.groups){
          const s = Math.max(0, Math.floor(gr.start/3)), e = Math.min(triCount, Math.floor((gr.start+gr.count)/3));
          for(let t=s;t<e;t++) matOf[t] = gr.materialIndex|0;
        }
      }

      // ── SOUDER OU NON : la question n'a pas de reponse unique ───────────
      // Un cube de Three.js porte 24 sommets pour 8 coins — ses faces sont
      // separees pour que les normales soient dures. Sans soudure, aucune arete
      // ne se paire et le cube sort « ouvert ».
      // Mais la chaine de reparation de MEDUSA DESOUDE volontairement les
      // contacts (unweldContacts) pour que deux pieces qui se touchent restent
      // deux pieces. Souder par coordonnees les recolle et fabrique des aretes a
      // quatre triangles.
      // Mesure sur AC20-Institute-Var-2 : souder sans discernement faisait
      // tomber 1054 corps fermes a 951. Les deux regles simples sont donc
      // fausses chacune dans un sens.
      // On ne choisit pas a priori : on construit les deux indexations et on
      // garde celle qui laisse le MOINS d'aretes mal appariees. A egalite, la
      // soudee — elle donne un fichier plus petit.
      const buildWelded = () => {
        const map = new Map(), px=[], py=[], pz=[], tri=new Int32Array(triCount*3);
        for(let t=0;t<triCount;t++) for(let e=0;e<3;e++){
          const vi = idx ? idx[t*3+e] : t*3+e;
          const c = cv(pos.getX(vi), pos.getY(vi), pos.getZ(vi));
          const k = q(c[0])+','+q(c[1])+','+q(c[2]);
          let n = map.get(k);
          if(n === undefined){ px.push(c[0]); py.push(c[1]); pz.push(c[2]); n = px.length; map.set(k,n); }
          tri[t*3+e] = n;
        }
        return {px, py, pz, tri};
      };
      const buildRaw = () => {
        const n = pos.count, px=new Array(n), py=new Array(n), pz=new Array(n);
        for(let i=0;i<n;i++){ const c = cv(pos.getX(i), pos.getY(i), pos.getZ(i)); px[i]=c[0]; py[i]=c[1]; pz[i]=c[2]; }
        const tri = new Int32Array(triCount*3);
        for(let i=0;i<triCount*3;i++) tri[i] = idx[i] + 1;   // CoordIndex est 1-based
        return {px, py, pz, tri};
      };
      // Aretes mal appariees : tout ce qui n'est pas partage par exactement deux
      // triangles — bord libre comme jonction non-manifold.
      const badEdges = (tri) => {
        if(tri.length/3 > CLOSED_LIMIT) return -1;           // trop gros : on ne juge pas
        const par = new Map();
        for(let t=0;t<tri.length;t+=3){
          const v0=tri[t], v1=tri[t+1], v2=tri[t+2];
          if(v0===v1||v1===v2||v0===v2) continue;
          const pairs = [[v0,v1],[v1,v2],[v2,v0]];
          for(const [a,b] of pairs){
            // String keys remain exact beyond 2^21 vertices; multiplication
            // by 2^32 otherwise exceeds JavaScript's safe integer range.
            const k = a<b ? a+','+b : b+','+a;
            par.set(k, (par.get(k)||0)+1);
          }
        }
        let bad = 0;
        for(const c of par.values()) if(c!==2) bad++;
        return bad;
      };

      let build = buildWelded();
      let badW = badEdges(build.tri);
      if(idx && badW !== 0){
        const raw = buildRaw();
        const badR = badEdges(raw.tri);
        if(badR >= 0 && badW >= 0 && badR < badW){ build = raw; badW = badR; nKeptRaw++; }
      }
      const px = build.px, py = build.py, pz = build.pz, T = build.tri;

      const byMat = new Map();
      let degen = 0;
      for(let t=0;t<triCount;t++){
        const a = T[t*3], b = T[t*3+1], c = T[t*3+2];
        if(a===b || b===c || a===c){ degen++; continue; }   // triangle ecrase par la soudure
        const m = matOf[t];
        let arr = byMat.get(m);
        if(!arr){ arr = []; byMat.set(m, arr); }
        arr.push(a,b,c);
      }
      if(!px.length || !byMat.size){ nEmpty++; return; }

      // IfcCartesianPointList3D : UNE entite pour tout le nuage de points du
      // corps, partagee par tous ses jeux de faces.
      const coords = new Array(px.length);
      for(let i=0;i<px.length;i++) coords[i] = '('+f(px[i])+','+f(py[i])+','+f(pz[i])+')';
      // IFC4 has CoordList only. TagList (the second argument) is IFC4x3.
      const iPL = E(); W("IFCCARTESIANPOINTLIST3D(("+coords.join(',')+"))");

      const items = [];
      byMat.forEach((tri, m) => {
        // Closed : calcule quand c'est raisonnable, '$' sinon. Une arete
        // partagee par exactement deux triangles partout = coque fermee.
        let closed = '$';
        const nt = tri.length/3;
        // Un seul groupe : la topologie du groupe EST celle du corps, et
        // badEdges vient de la mesurer. Plusieurs groupes : chaque jeu de faces
        // n'est qu'un morceau de la peau, donc ouvert — et c'est exact, la
        // norme demande si CE jeu borne un volume, pas si le corps en borne un.
        const bad = (byMat.size === 1) ? badW : badEdges(tri);
        if(bad < 0) nUnknown++;
        else { closed = bad ? '.F.' : '.T.'; if(bad) nOpen++; else nClosed++; }

        const ci = new Array(nt);
        for(let t=0,k=0;t<tri.length;t+=3,k++) ci[k] = '('+tri[t]+','+tri[t+1]+','+tri[t+2]+')';
        const iFS = E(); W("IFCTRIANGULATEDFACESET(#"+iPL+",$,"+closed+",("+ci.join(',')+"),$)");
        items.push(iFS);
        nFaceSets++; nTris += nt;

        const st = (pal && pal[m]) ? pal[m] : base;
        const iSty = _style(st.hex, st.a);
        E(); W("IFCSTYLEDITEM(#"+iFS+",(#"+iSty+"),$)");
        nStyled++;
      });

      const nm = so.name || ('Body '+(oi+1));
      _emitProduct(so, oi, items, 'Tessellation');
      if(degen) nasLog('INFO','IFC export: '+nm+' — '+degen+' degenerate triangle(s) dropped by welding');
      } catch(e) {
        throw new Error('IFC export: '+((so && so.name)||('Body '+(oi+1)))+' — '+e.message);
      } finally {
        if(geo && geo.dispose) geo.dispose();
      }
    });

    if(!elemIds.length){
      nasLog('WARN','IFC export: nothing to write — no body carried triangles');
      return opts.returnText ? '' : undefined;
    }
    // C'est CETTE relation qui range les corps dans le modele. Sans elle, un
    // lecteur les trouve dans le fichier mais ne les montre dans aucun arbre.
    E(); W("IFCRELCONTAINEDINSPATIALSTRUCTURE("+G()+",#"+iOwn+",$,$,"+R(elemIds)+",#"+iSto+")");

    if(_stepStr.truncated)
      nasLog('WARN','IFC export: '+_stepStr.truncated+' name(s) shortened — ISO 10303-21 forbids lines over 256 characters and a string cannot be split');
    if(nUnknown)
      nasLog('INFO','IFC export: '+nUnknown+' face set(s) over '+CLOSED_LIMIT+' triangles — Closed left unset rather than guessed');
    if(nEmpty)
      nasLog('WARN','IFC export: '+nEmpty+' object(s) had no triangle and were skipped');
    if(nKeptRaw)
      nasLog('INFO','IFC export: '+nKeptRaw+' body(ies) kept their original vertex splitting — welding would have created non-manifold edges');

    const nObj = source.length;
    const ifc = [
      'ISO-10303-21;',
      'HEADER;',
      "FILE_DESCRIPTION(('"+_stepStr('ViewDefinition [ReferenceView_V1.2]')+"'),'2;1');",
      "FILE_NAME('"+_stepStr((opts.fileHandle && (opts.fileHandle.name || (opts.fileHandle.electronPath ? String(opts.fileHandle.electronPath).split(/[\\/]/).pop() : ''))) || ((opts.baseName||'model')+'.ifc'))+"','"+now+"',(''),(''),'NASSCAD V"+(globalThis.NASSCAD_VERSION||'4.7.0')+"','NASSCAD V"+(globalThis.NASSCAD_VERSION||'4.7.0')+"','');",
      "FILE_SCHEMA(('IFC4'));",
      'ENDSEC;','DATA;',
      '/* NASSCAD V'+(globalThis.NASSCAD_VERSION||'4.7.0')+' - nasscad.com - '+nObj+' objects - '+nBody+' elements - '+
        (nParam?nParam+' exact (SweptSolid/CSG) - ':'')+
        nFaceSets+' IfcTriangulatedFaceSet - '+nTris+' triangles - '+styleCache.size+' styles'+
        (nClosed?' - '+nClosed+' closed':'')+(nOpen?' / '+nOpen+' open':'')+
        ' - IFC4'+(nParam?' parametric + tessellated':' tessellated')+' */',
      ...L.map(s=>_stepFold(s,72)),
      'ENDSEC;','END-ISO-10303-21;',''
    ].join('\n');

    const kb = (ifc.length/1024).toFixed(1);
    if(opts.returnText) return ifc;
    if(cfg.logStats !== false)
      nasLog('OK','Export IFC4'+(nParam?' parametric+tessellated':' tessellated')+' — '+nObj+' obj — '+nBody+' elements'+
        (nParam?' — '+nParam+' exact':'')+' — '+nFaceSets+' face sets — '+
        nTris+' tris — '+styleCache.size+' styles'+(nClosed?' — '+nClosed+' closed':'')+(nOpen?' / '+nOpen+' open':'')+
        ' — '+kb+' KB — '+Math.round(performance.now()-t0)+'ms');
    await _nasStepSave((opts.baseName||'model')+'.ifc', new Blob([ifc],{type:'application/x-step'}), opts.fileHandle||null);
  } finally {
    if(!opts.silent) hideSpinner();
  }
}

// Front-door. Le picker DOIT etre ouvert pendant le clic (fenetre user-gesture
// ~1 s), donc avant le calcul — meme contrainte que doStepExport().
// [V4.7.1 — 29/09] list (optionnel) : corps a ecrire (export selectif, menu
// Export > Include). Absent = toute la scene, comme avant.
async function expIFC(list){
  const src = Array.isArray(list) ? (typeof _ioExportList === 'function' ? _ioExportList(list) : list) : null;
  if(!(src || objs).length){ nasLog('WARN','Export IFC: nothing to export'); return; }
  const baseName = (src && typeof _ioExportBaseName === 'function') ? _ioExportBaseName(src) : 'model';
  let fh = null;
  if(window.showSaveFilePicker && !(window.electronAPI && window.electronAPI.isElectron)){
    try{
      fh = await window.showSaveFilePicker({
        suggestedName: baseName + '.ifc',
        types: [{description:'IFC (BIM)', accept:{'application/x-step':['.ifc']}}]
      });
    }catch(e){
      if(e && e.name === 'AbortError'){ nasLog('INFO','Export cancelled'); return; }
      fh = null;                                     // API refusee : repli download
    }
  }
  try { return await _expIFCRun(src, {fileHandle: fh, baseName}); }
  catch(e){ nasLog('ERROR', e && e.message ? e.message : String(e)); }
}

// ============================================================================
// module: step-xcaf.js
// ============================================================================
;
// ══════════════════════════════════════════════════════════════════════════
// step-xcaf.js — import STEP via XDE (STEPCAFControl_Reader) : assemblage,
// noms de pièces et couleurs réels, en s'appuyant sur le kernel OCCT DÉJÀ
// chargé pour Quick Fillet (_occt / opencascade.wasm.wasm) — aucune
// dépendance nouvelle, aucune recompilation.
//
// PROVENANCE — chaque brique ci-dessous a été validée empiriquement sur un
// fichier NIST réel (nist_ctc_01_asme1_ap242-e1.stp, CTC-01, PMI+GD&T) au
// cours d'une session de reverse-engineering du binaire WASM (17 sondes +
// désassemblage manuel des tables d'enregistrement embind) :
//
//   - Construction de document XDE (AsciiString_2 → ExtendedString_12 →
//     TDocStd_Document → Handle_TDocStd_Document_2)               [validé]
//   - STEPCAFControl_Reader_1 + ReadFile + Transfer_1              [validé]
//   - Parcours d'arbre (TDF_ChildIterator_1, IsAssembly/IsReference/
//     IsSimpleShape, GetReferredShape)                             [validé]
//   - Géométrie : XCAFDoc_ShapeTool.GetShape_2(label)               [validé]
//   - Couleur : GetColor_4/GetColor_7 + enum XCAFDoc_ColorType      [validé]
//   - Nom : FindAttribute_1(TDataStd_Name.GetID(), Handle_TDF_Attribute_1)
//     → raw.Get() → TCollection_AsciiString_13(ext, 0) → Value(i)   [validé]
//
//   - Transformation de composant (GetLocation → gp_Trsf → rotation/
//     translation) : implémentée d'après l'API OCCT documentée et la
//     présence confirmée des symboles dans le binaire (GetRotation_1,
//     TranslationPart), mais PAS testée empiriquement — le fichier NIST
//     utilisé n'avait pas de transformation non-identité significative à
//     vérifier. À valider sur un vrai assemblage multi-instances avant de
//     considérer ce point comme acquis.
//
//   - Extraction PMI/GD&T (dimensions complètes, classification datum/
//     tolérance géométrique, type de tolérance géométrique décodé) — voir
//     le commentaire détaillé de _xcafExtractPMI() pour la provenance et
//     les limites précises (notamment : valeur numérique d'une tolérance
//     géométrique non disponible dans ce build, classe non bindée).
//
//   - Affichage : la PMI extraite est poussée dans _pmiState.sem (panneau
//     PMI existant de NASSCAD, section sémantique — voir _xcafPushPMIToPanel
//     pour le détail du mapping et pourquoi les datums n'y sont pas inclus).
//
// Contrat de dépendances externes (host) :
//   scene, objs, selObjs, objCnt, THREE, undoPush, updProps, updOList,
//   updStats, nasLog, _nasAlert, showSpinner, hideSpinner, _findFreePos,
//   _breathe, computeCenterOfGravity, _weldAndCheckManifold, _capStepGaps,
//   _manifoldRepair, _edgeManifoldCheck, postProcessCSGGeo (même pipeline
//   de lissage que step-import.js : réparation Manifold WASM + angle de
//   crête 30° via le Postprocess Worker),
//   GeometryPool, updPoolStats, _lin2srgb (step-import.js, chargé avant ce
//   fichier — voir l'ordre des <script> dans le host), _occt (kernel OCCT chargé,
//   via _occtLoad() — même mécanisme que Quick Fillet, quick-fillet.js)
//   _pmiState, _pmiEnsureUI (panneau PMI existant — section sémantique)
// ══════════════════════════════════════════════════════════════════════════

// Petit helper partagé : certaines exceptions issues du WASM/embind ne sont
// pas de vrais objets Error JS (pas de .message) — notamment après un état
// perturbé côté kernel OCCT. Ce helper évite d'afficher littéralement
// "undefined" dans les logs/alertes dans ce cas.
function _xcafErrMsg(e){
  return (e && e.message) ? e.message : (e ? String(e) : 'exception without a message (probably a WASM exception not converted to a JS Error)');
}

// ── Construction d'un document XDE frais (chemin validé) ──
function _xcafNewDocument(oc){
  const asciiFmt = new oc.TCollection_AsciiString_2('MDTV-XCAF');
  const extFmt = new oc.TCollection_ExtendedString_12(asciiFmt);
  const doc = new oc.TDocStd_Document(extFmt);
  const handleDoc = new oc.Handle_TDocStd_Document_2(doc);
  return {doc, handleDoc};
}

// ── Extraction du nom d'un label (chemin validé : Name attr -> AsciiString -> chars) ──
function _xcafGetName(oc, label, nameGuid){
  try{
    const outHandle = new oc.Handle_TDF_Attribute_1();
    const found = label.FindAttribute_1(nameGuid, outHandle);
    if(!found) return null;
    const raw = outHandle.get();
    const extNameObj = raw.Get();
    if(extNameObj.IsEmpty()) return null;
    const asciiVersion = new oc.TCollection_AsciiString_13(extNameObj, 0);
    const len = asciiVersion.Length();
    if(len === 0) return null;
    const chars = [];
    for(let i = 1; i <= len; i++){
      const v = asciiVersion.Value(i);
      chars.push(typeof v === 'number' ? String.fromCharCode(v) : String(v));
    }
    const str = chars.join('');
    return str || null;
  }catch(e){ return null; }
}

// ── Extraction de la couleur d'un label (chemin validé : priorité Surf > Gen > Curv) ──
function _xcafGetColor(oc, colorTool, label){
  const CT = oc.XCAFDoc_ColorType;
  if(!CT) return null;
  // [03/11] Sans ColorCurv : c'est la couleur des aretes et des courbes
  // (CURVE_STYLE, SURFACE_STYLE_BOUNDARY), jamais celle d'une surface — CAx-IF
  // Model Styling v1.10, 4.2.2 ; meme regle que MEDUSA (collectLeaves).
  const priorities = [CT.XCAFDoc_ColorSurf, CT.XCAFDoc_ColorGen]
    .filter(v => v !== undefined);
  for(const ctVal of priorities){
    try{
      const col = new oc.Quantity_Color_1();
      const ok = colorTool.GetColor_4(label, ctVal, col);
      if(ok){
        // [26/08] Red()/Green()/Blue() rendent du RGB LINÉAIRE depuis OCCT 7.5
        // (le lecteur STEP convertit les COLOUR_RGB sRGB du fichier à l'import).
        // _lin2srgb (défini dans step-import.js) restitue les valeurs du fichier.
        // Vérifié sur un STEP écrit par OCCT : COLOUR_RGB('',1.,0.4,0.) → #FF6600,
        // alors que les accesseurs bruts donnaient (1, 0.132868, 0) → #FF2200.
        // Conversion faite en JS et non via Values(..., Quantity_TOC_sRGB) : le
        // binding embind de Values() prend trois réels par référence, ce que le
        // WASM n'expose pas de façon fiable — la courbe sRGB, elle, est exacte.
        const hex = '#' + [col.Red(), col.Green(), col.Blue()]
          .map(c => Math.round(_lin2srgb(Math.max(0,Math.min(1,c)))*255).toString(16).padStart(2,'0'))
          .join('');
        return hex;
      }
    }catch(e){ /* essaie la priorité suivante */ }
  }
  return null;
}

// ── Couleur PAR FACE (surcharge embind non validée — voir l'avertissement) ──
//
// PROVENANCE : contrairement a GetColor_4(label, type, color), marque [validé]
// plus haut, la surcharge prenant une TopoDS_Shape n'a PAS ete validee
// empiriquement — la numerotation embind est generee, non documentee, et ce
// fichier ne retient par principe que ce qui a ete verifie sur un fichier reel.
//
// Plutot que de deviner, on SONDE : au premier appel, on essaie les surcharges
// numerotees presentes sur le ColorTool avec une vraie face, et on retient la
// premiere qui repond sans lever. Le resultat est memorise pour la session.
// Si aucune ne repond, _xcafFaceColors renvoie { faces:null, uniformHex:null }
// et le chemin retombe EXACTEMENT sur le comportement actuel : une seule
// couleur par corps. Aucune regression possible, seulement un gain quand la
// sonde aboutit.
//
// [31/08] RESERVE, a lever avant de considerer ce chemin comme sur : une
// surcharge embind qui repond sans lever n'est pas forcement celle qui a la
// bonne SEMANTIQUE. La sonde ne verifie que l'absence d'exception et le type de
// retour, pas que la couleur rendue est celle de la face demandee. Tant que le
// numero n'a pas ete observe sur un import reel et compare a la valeur lue dans
// le Part21, ce chemin peut memoriser pour toute la session une surcharge qui
// rend des couleurs plausibles mais fausses — et le log dira "validé".
// Le chemin MEDUSA (nasscad_medusa.cpp), lui, appelle un GetColor documente.
//
// Le log 'XCAF per-face color overload' dit lequel a ete retenu — c'est cette
// ligne qui permettra de figer le numero une fois observe sur un vrai import.
let _xcafFaceColorFn = undefined; // undefined = pas encore sonde, null = aucune
function _xcafResolveFaceColorFn(oc, colorTool, sampleFace){
  if(_xcafFaceColorFn !== undefined) return _xcafFaceColorFn;
  _xcafFaceColorFn = null;
  const CT = oc.XCAFDoc_ColorType;
  if(!CT) return null;
  const ctVal = CT.XCAFDoc_ColorSurf;
  for(const name of ['GetColor_5','GetColor_7','GetColor_8','GetColor_6','GetColor_9','GetColor_4']){
    if(typeof colorTool[name] !== 'function') continue;
    try{
      const col = new oc.Quantity_Color_1();
      const r = colorTool[name](sampleFace, ctVal, col);
      if(typeof r === 'boolean'){ _xcafFaceColorFn = name; break; }
    }catch(e){ /* mauvaise surcharge : embind leve, on essaie la suivante */ }
  }
  nasLog('DBG', `XCAF per-face color overload: ${_xcafFaceColorFn || 'none found — per-body color only'}`);
  return _xcafFaceColorFn;
}

// Renvoie un tableau [r,g,b,start,count] par face — meme format que le champ
// `faces` de MEDUSA — ou null si le fichier ne pose pas au moins deux couleurs
// distinctes sur les faces de ce corps.
// [31/08] Retourne desormais un OBJET { faces, uniformHex } et non plus un
// tableau-ou-null. Motif : l'ancien contrat rendait null dans DEUX situations
// que rien ne distinguait ensuite — "aucune couleur de face" et "toutes les
// faces de la meme couleur". Dans le second cas l'appelant retombait sur la
// couleur du SOLIDE, alors que la regle OCCT dit l'inverse : dans
// XCAFPrs::CollectStyleSettings le style d'une sous-forme ecrase celui de son
// parent, et la couleur du solide ne vaut que pour les faces qui n'ont pas la
// leur. `uniformHex` porte donc la couleur commune des faces quand il y en a
// une, et l'appelant s'en sert pour REMPLACER la couleur du corps.
//
// Ce que ca corrige, mesure sur Scania-Engine-V8-XT-Turbo.step : 79 corps y
// sont monochromes au niveau des faces avec une couleur DIFFERENTE de celle de
// leur solide. 41 d'entre eux ont un solide jaune #DDDD0D et des faces grises
// ou orange — ils s'affichaient en jaune vif.
function _xcafFaceColors(oc, colorTool, faceShapes, fallbackHex){
  const NONE = { faces: null, uniformHex: null };
  if(!faceShapes || !faceShapes.length){ _facDiag('xcaf-no-face', null, 'faceShapes empty'); return NONE; }
  const fn = _xcafResolveFaceColorFn(oc, colorTool, faceShapes[0].face);
  if(!fn){ _facDiag('xcaf-no-resolver', null, 'no GetColor overload answers for a face'); return NONE; }
  const CT = oc.XCAFDoc_ColorType;
  const types = [CT.XCAFDoc_ColorSurf, CT.XCAFDoc_ColorGen].filter(v => v !== undefined);   // [03/11] sans ColorCurv
  const fb = [parseInt(fallbackHex.slice(1,3),16)/255, parseInt(fallbackHex.slice(3,5),16)/255, parseInt(fallbackHex.slice(5,7),16)/255];
  const out = []; const seen = new Set();
  let nStyled = 0;                 // faces portant reellement un style propre
  for(const fs of faceShapes){
    let rgb = null;
    for(const t of types){
      try{
        const col = new oc.Quantity_Color_1();
        if(colorTool[fn](fs.face, t, col)){
          // Meme conversion lineaire -> sRGB que _xcafGetColor : OCCT >= 7.5
          // stocke du lineaire, cf. le commentaire de cette fonction.
          rgb = [_lin2srgb(col.Red()), _lin2srgb(col.Green()), _lin2srgb(col.Blue())];
          break;
        }
      }catch(e){ /* face sans style : couleur du corps */ }
    }
    // [31/08] `seen` ne compte plus que les couleurs REELLEMENT posees sur une
    // face. Avant, la couleur de repli y entrait aussi : un corps dont une
    // seule face etait stylee passait pour "multicolore" (2 entrees dans seen)
    // alors qu'une seule face portait une vraie information.
    if(rgb){ nStyled++; seen.add((Math.round(rgb[0]*255)<<16)|(Math.round(rgb[1]*255)<<8)|Math.round(rgb[2]*255)); }
    else rgb = fb;
    out.push([rgb[0], rgb[1], rgb[2], fs.start, fs.count]);
  }
  if(!nStyled){                    // aucune couleur de face : le solide gouverne
    _facDiag('xcaf-no-styled-face', null, `${faceShapes.length} face(s), 0 with colour (fn=${fn})`);
    return NONE;
  }
  if(seen.size === 1 && nStyled === faceShapes.length){
    // Toutes les faces s'accordent sur une seule couleur : elle ecrase celle du
    // solide (regle OCCT). Un seul materiau suffit, aucun groupe a produire.
    const k = [...seen][0];
    return { faces: null, uniformHex: '#' + k.toString(16).padStart(6, '0') };
  }
  // Melange : couleurs distinctes, ou faces stylees et non stylees cote a cote.
  return { faces: out.length > 1 ? out : null, uniformHex: null };
}

// ── Transformation d'un composant référencé (API documentée, pas testée empiriquement) ──
function _xcafGetLocationTransform(oc, label){
  try{
    const loc = oc.XCAFDoc_ShapeTool.GetLocation(label);
    if(!loc || loc.IsIdentity()) return null;
    const trsf = loc.Transformation();
    const rot = trsf.GetRotation_1 ? trsf.GetRotation_1() : null;
    const tr = trsf.TranslationPart ? trsf.TranslationPart() : null;
    if(!tr) return null;
    return {
      position: {x: tr.X(), y: tr.Y(), z: tr.Z()},
      quaternion: rot ? {x: rot.X(), y: rot.Y(), z: rot.Z(), w: rot.W()} : null,
    };
  }catch(e){ return null; }
}

// ── Tessellation TopoDS_Shape -> THREE.BufferGeometry (même pipeline que Quick Fillet) ──
// [27/08] outFaceShapes (optionnel) : recoit, dans l'ordre du TopExp_Explorer,
// { face, start, count } pour chaque face triangulee — start/count en INDEX.
// C'est la meme information que le tableau `faces` produit par MEDUSA, donc le
// meme format de sortie pour les deux importeurs. Sans ce parametre, la
// fonction se comporte exactement comme avant.
function _xcafMeshShape(oc, shape, deflection, outFaceShapes){
  new oc.BRepMesh_IncrementalMesh_2(shape, deflection, false, 0.5, false);
  // Construction INDEXÉE dès la tessellation (et non un triangle-soup à plat) :
  // les sommets partagés entre faces adjacentes (mêmes coordonnées exactes,
  // OCCT triangule à partir de la même topologie B-Rep sous-jacente) sont
  // dédupliqués via une table de hachage plutôt que dupliqués triangle par
  // triangle. Sans ça, le nombre de sommets bruts explose (chaque arête
  // partagée compte une fois par face adjacente), et les étapes suivantes
  // du pipeline (soudure Manifold, lissage par angle de crête) doivent
  // traiter un volume de données bien plus gros que nécessaire — c'est ce
  // qui causait un ralentissement de plusieurs minutes sur une pièce
  // pourtant modeste (constaté empiriquement : ~170s au lieu de <1s).
  const posMap = new Map();   // "x,y,z" arrondi -> index dans positions[]
  const positions = [];       // sommets UNIQUES, à plat (x,y,z,x,y,z,...)
  const indices = [];         // triangles, par index de sommet unique

  function vKey(x,y,z){ return x.toFixed(5)+','+y.toFixed(5)+','+z.toFixed(5); }
  function addVertex(x,y,z){
    const key = vKey(x,y,z);
    let idx = posMap.get(key);
    if(idx === undefined){
      idx = positions.length / 3;
      positions.push(x,y,z);
      posMap.set(key, idx);
    }
    return idx;
  }

  const fex = new oc.TopExp_Explorer_2(shape, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  while(fex.More()){
    const face = oc.TopoDS.Face_1(fex.Current());
    const loc = new oc.TopLoc_Location_1();
    const triH = oc.BRep_Tool.Triangulation(face, loc);
    if(!triH.IsNull()){
      const _fStart = indices.length;
      const tri = triH.get(), trsf = loc.Transformation();
      const rev = face.Orientation_1() === oc.TopAbs_Orientation.TopAbs_REVERSED;
      const nv = tri.NbNodes(), nt = tri.NbTriangles();
      const localIdx = new Array(nv + 1); // 1-indexé comme OCCT, translate vers l'index global dédupliqué
      for(let i=1; i<=nv; i++){
        const p = tri.Node(i).Transformed(trsf);
        localIdx[i] = addVertex(p.X(), p.Y(), p.Z());
      }
      for(let i=1; i<=nt; i++){
        const t = tri.Triangle(i);
        let a=t.Value(1), b=t.Value(2), c=t.Value(3);
        if(rev){ const w=b; b=c; c=w; }
        indices.push(localIdx[a], localIdx[b], localIdx[c]);
      }
      if(outFaceShapes && indices.length > _fStart){
        outFaceShapes.push({ face, start: _fStart, count: indices.length - _fStart });
      }
    }
    fex.Next();
  }
  if(!indices.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  return geo;
}

// ── Extraction PMI/GD&T — consolidation de 14 sondes de reverse-engineering ──
//
// PROVENANCE ET LIMITES (à lire avant de faire confiance aux données) :
//
//   - Dimensions (diamètre, distance, angle) + tolérances +/- : COMPLET et
//     VALIDÉ empiriquement — valeur, type, bornes de tolérance, tout extrait
//     via l'attribut XCAFDoc_Dimension → .GetObject() → objet riche.
//
//   - Classification datum / dimension / tolérance géométrique : COMPLET,
//     via DimTolTool.IsDatum/IsDimension/IsGeomTolerance.
//
//   - Type de tolérance géométrique (Flatness, Perpendicularity, etc.) :
//     décodé via une table de correspondance CONSTRUITE À LA MAIN (pas une
//     fonction OCCT) — le convertisseur officiel STEPCAFControl_GDTProperty
//     .GeomToleranceType existe comme nom de méthode statique mais n'est PAS
//     appelable dans ce build WASM ("is not a function"). La table ci-dessous
//     est la position (0-indexée) de chaque valeur dans l'énumération
//     XCAFDimTolObjects_GeomToleranceType telle qu'exposée par ce même build
//     — confirmée empiriquement : Flatness→7, Perpendicularity→9, correspond
//     exactement aux entiers bruts trouvés sur les labels testés.
//
//   - VALEUR NUMÉRIQUE d'une tolérance géométrique (ex: la largeur de zone
//     0.05mm d'une Flatness) : MUR CONFIRMÉ. La classe XCAFDoc_GeomTolerance
//     existe bien dans le binaire WASM (confirmé par recherche de strings)
//     mais n'a jamais été enregistrée via embind pour un accès JS — ce n'est
//     pas un nom à deviner, la classe est absente du binding, point final.
//     Balayage exhaustif effectué (79 classes candidates testées sur le
//     label lui-même ET sur ses 16 enfants) : aucun match autre que
//     TDataStd_Name (vide) et TDataStd_Integer (le type, déjà exploité).
//     → Pour cette donnée précise, s'appuyer sur le scanner PMI Part 21
//       existant de NASSCAD (parsing direct du texte STEP), qui la couvre
//       déjà. D'où le champ `value: null` ci-dessous, explicite plutôt que
//       silencieux.
//
//   - Lettre d'identification d'un datum (A, B, C...) : PAS extraite ici —
//     le nom générique récupéré est "DGT:Datum" (non informatif). Piste non
//     creusée faute de temps, pas confirmée impossible.
function _xcafExtractPMI(oc, doc){
  const GEOM_TOL_TYPES = [
    'None','Angularity','CircularRunout','CircularityOrRoundness','Coaxiality',
    'Concentricity','Cylindricity','Flatness','Parallelism','Perpendicularity',
    'Position','ProfileOfLine','ProfileOfSurface','Straightness','Symmetry','TotalRunout'
  ];

  function safe(fn){ try{ return fn(); }catch(e){ return undefined; } }

  const mainLabel = doc.Main();
  let dimTolTool, dgtsLabel;
  try{
    dimTolTool = oc.XCAFDoc_DocumentTool.DimTolTool(mainLabel).get();
    dgtsLabel = oc.XCAFDoc_DocumentTool.DGTsLabel(mainLabel);
  }catch(e){ return {entries:[], error: _xcafErrMsg(e)}; }

  const nameGuid = oc.TDataStd_Name.GetID();
  const dimensionGuid = oc.XCAFDoc_Dimension.GetID();
  const integerGuid = oc.TDataStd_Integer.GetID();

  function getName(lbl){
    try{
      const outHandle = new oc.Handle_TDF_Attribute_1();
      if(!lbl.FindAttribute_1(nameGuid, outHandle)) return null;
      const raw = outHandle.get();
      const ext = raw.Get();
      if(ext.IsEmpty()) return null;
      const ascii = new oc.TCollection_AsciiString_13(ext, 0);
      const len = ascii.Length();
      if(len === 0) return null;
      let s = '';
      for(let i=1;i<=len;i++){ const v = ascii.Value(i); s += typeof v==='number'?String.fromCharCode(v):String(v); }
      return s || null;
    }catch(e){ return null; }
  }

  const it = new oc.TDF_ChildIterator_1();
  it.Initialize(dgtsLabel, false);
  const entries = [];
  let idx = 0;
  const loopT0 = performance.now();

  while(it.More()){
    idx++;
    const entryT0 = performance.now();
    const lbl = it.Value();
    const name = getName(lbl);
    const tAfterName = performance.now();

    const isDatumResult = safe(() => dimTolTool.IsDatum(lbl));
    const tAfterIsDatum = performance.now();

    let kind = 'unknown';
    let tAfterIsDim = tAfterIsDatum, tAfterIsGeomTol = tAfterIsDatum, tAfterPayload = tAfterIsDatum;

    if(isDatumResult){
      kind = 'datum';
      entries.push({kind, name});
      tAfterPayload = performance.now();

    }else{
      const isDimResult = safe(() => dimTolTool.IsDimension(lbl));
      tAfterIsDim = performance.now();

      if(isDimResult){
        kind = 'dimension';
        const entry = {kind, name};
        try{
          const outHandle = new oc.Handle_TDF_Attribute_1();
          if(lbl.FindAttribute_1(dimensionGuid, outHandle)){
            const raw = outHandle.get();
            const objH = raw.GetObject();
            const obj = objH.get ? objH.get() : objH;
            entry.value = safe(() => obj.GetValue());
            entry.hasPlusMinusTol = safe(() => obj.IsDimWithPlusMinusTolerance());
            if(entry.hasPlusMinusTol){
              entry.upperTol = safe(() => obj.GetUpperTolValue());
              entry.lowerTol = safe(() => obj.GetLowerTolValue());
            }
            entry.nbDecimalPlaces = safe(() => obj.GetNbOfDecimalPlaces());
          }
        }catch(e){ entry.error = _xcafErrMsg(e); }
        entries.push(entry);
        tAfterPayload = performance.now();

      }else{
        const isGeomTolResult = safe(() => dimTolTool.IsGeomTolerance(lbl));
        tAfterIsGeomTol = performance.now();

        if(isGeomTolResult){
          kind = 'geomTolerance';
          // Le code de type (TDataStd_Integer) ne vit PAS sur ce label lui-
          // même mais sur l'un de ses enfants directs (validé empiriquement :
          // Flatness.1 → enfant[0], Perpendicularity.1 → enfant[0], sur le
          // fichier NIST CTC-01). On scanne tous les enfants directs plutôt
          // que de supposer l'index 0 pour rester robuste aux variations.
          let typeCode = null;
          try{
            const childIt = new oc.TDF_ChildIterator_1();
            childIt.Initialize(lbl, false);
            while(childIt.More() && typeCode === null){
              const child = childIt.Value();
              const outHandle = new oc.Handle_TDF_Attribute_1();
              if(child.FindAttribute_1(integerGuid, outHandle)){
                typeCode = outHandle.get().Get();
              }
              childIt.Next();
            }
          }catch(e){}
          entries.push({
            kind, name,
            type: (typeCode !== null && GEOM_TOL_TYPES[typeCode]) || null,
            typeCode,
            value: null, // non disponible dans ce build WASM — cf. commentaire de tête de fonction
          });
          tAfterPayload = performance.now();

        }else{
          entries.push({kind:'unknown', name});
          tAfterPayload = performance.now();
        }
      }
    }

    const entryTotal = tAfterPayload - entryT0;
    if(entryTotal > 50){
      // N'affiche en détail que les entrées anormalement lentes (>50ms) —
      // sinon 29 lignes de log à chaque import pour rien la plupart du temps.
      nasLog('DBG', `STEP-XCAF PMI: entry[${idx}] (${kind}) SLOW — total=${entryTotal.toFixed(0)}ms `+
        `(name=${(tAfterName-entryT0).toFixed(0)}ms IsDatum=${(tAfterIsDatum-tAfterName).toFixed(0)}ms `+
        `IsDimension=${(tAfterIsDim-tAfterIsDatum).toFixed(0)}ms IsGeomTolerance=${(tAfterIsGeomTol-tAfterIsDim).toFixed(0)}ms `+
        `payload=${(tAfterPayload-tAfterIsGeomTol).toFixed(0)}ms)`);
    }

    it.Next();
  }

  nasLog('DBG', `STEP-XCAF PMI: loop over ${idx} entry(ies) done in ${(performance.now()-loopT0).toFixed(0)}ms`);
  return {entries};
}


// Retourne un tableau plat de {label, name, worldTransform} pour chaque
// forme simple atteinte, en accumulant les transformations le long du chemin.
//
// ⚠ DÉDUPLICATION : sur au moins un fichier réel testé (NIST CTC-01), les
// composants d'un assemblage-wrapper référencent les MÊMES labels que des
// racines déjà listées indépendamment sous ShapesLabel (occt-import-js/XDE
// enregistre parfois la même forme à la fois comme racine libre ET comme
// composant d'assemblage — pas une anomalie du fichier, un artefact de la
// façon dont OCCT structure certains modèles AP242 multi-représentation).
// `knownRootLabels` permet de sauter une référence qui pointe vers une
// racine déjà traitée séparément, pour ne pas importer la pièce deux fois.
function _xcafWalkTree(oc, label, nameGuid, depth, maxDepth, accTransform, out, knownRootLabels){
  if(depth > maxDepth){
    nasLog('WARN', `STEP-XCAF: assembly depth > ${maxDepth} — stopping descent (possible cycle?)`);
    return;
  }
  if(oc.XCAFDoc_ShapeTool.IsSimpleShape(label)){
    out.push({label, name: _xcafGetName(oc, label, nameGuid), transform: accTransform});
    return;
  }
  if(oc.XCAFDoc_ShapeTool.IsReference(label)){
    const refOut = new oc.TDF_Label();
    const ok = oc.XCAFDoc_ShapeTool.GetReferredShape(label, refOut);
    if(ok){
      if(knownRootLabels && knownRootLabels.some(r => r.IsEqual(refOut))){
        // Référence vers une racine déjà (ou bientôt) traitée indépendamment — on
        // saute pour éviter le doublon, cette racine sera walkée à son propre tour.
        return;
      }
      const localT = _xcafGetLocationTransform(oc, label);
      const combined = localT || accTransform; // best-effort : pas de composition matricielle complète ici
      _xcafWalkTree(oc, refOut, nameGuid, depth+1, maxDepth, combined, out, knownRootLabels);
    }
    return;
  }
  // Assemblage ou compound : descendre dans les enfants
  const it = new oc.TDF_ChildIterator_1();
  it.Initialize(label, false);
  while(it.More()){
    _xcafWalkTree(oc, it.Value(), nameGuid, depth+1, maxDepth, accTransform, out, knownRootLabels);
    it.Next();
  }
}

// ── Pont vers le panneau PMI existant (_pmiState.sem + _pmiEnsureUI) ──
//
// Le panneau PMI de NASSCAD a deux sections : .items (annotations graphiques
// 3D, liées à des courbes tessellées — hors de portée pour XDE, qui ne
// fournit que la donnée sémantique, pas la présentation graphique) et .sem
// (PMI sémantique pure : label/valeur/unité, zéro dépendance 3D — c'est
// exactement ce que _xcafExtractPMI produit). On ne pousse que dans .sem.
//
// On ne vide QUE .sem avant de pousser (pas .items ni .subs), pour ne pas
// effacer d'éventuelles annotations graphiques déjà affichées par un import
// STEP classique fait plus tôt dans la même session — les deux mondes
// coexistent, chacun dans sa section du même panneau.
function _xcafPushPMIToPanel(pmi){
  _pmiState.sem.length = 0;
  for(const e of pmi.entries){
    if(e.kind === 'dimension'){
      let label = e.name || 'dimension';
      if(e.hasPlusMinusTol){
        const up = e.upperTol, lo = e.lowerTol;
        label += ` (+${up}/-${lo})`;
      }
      _pmiState.sem.push({
        kind: 'dim',
        label,
        value: (e.value !== undefined) ? e.value : null,
        unit: 'mm',
        dia: /diameter|diamètre/i.test(e.name || ''),
        datums: [],
      });
    }else if(e.kind === 'geomTolerance'){
      _pmiState.sem.push({
        kind: 'tol',
        label: (e.type || 'geometric tolerance') + (e.name ? ` (${e.name})` : ''),
        value: null, // non disponible via XDE dans ce build — cf. _xcafExtractPMI
        unit: '',
        datums: [],
      });
    }
    // Les entrées 'datum' ne sont volontairement PAS poussées ici : sans la
    // lettre d'identification réelle (A/B/C — jamais extraite, cf. limites
    // documentées dans _xcafExtractPMI), un datum générique "DGT:Datum" par
    // entrée n'apporterait rien d'utile dans ce panneau. Le compte total
    // reste visible via le résumé nasLog au moment de l'import.
  }
  if(typeof _pmiEnsureUI === 'function') _pmiEnsureUI();
}

// ── Point d'entrée principal ──
async function importSTEP_XCAF(file){
  // [FIX 20/08 — audit chir cardiaque] Plafond jamais câblé après la
  // simplification du routage automatique (cf. commentaire au-dessus de
  // _importSTEPUnified, plus bas dans ce fichier) : _STEP_XCAF_AUTO_MAX_BYTES
  // existe depuis le début (10 Mo, cf. sa propre déclaration/commentaire plus
  // bas) mais n'était plus vérifiée NULLE PART une fois le routage par taille
  // retiré de _importSTEPUnified. Cette fonction reste exposée sur window
  // pour un usage manuel/debug (cf. window.importSTEP_XCAF ci-dessous) — sans
  // cette garde, l'appeler à la main sur un gros fichier lance ReadFile puis
  // Transfer_1 en synchrone PUR sur le thread principal, aucun yield possible
  // entre les deux (cf. double rAF plus bas — protège seulement le PAINT du
  // spinner, pas le calcul lui-même) : gel de l'onglet GARANTI, pas juste
  // probable, sur un fichier assez gros. Le chemin automatique (importMesh →
  // _importSTEPUnified → importSTEP) n'est PAS concerné : protégé par
  // ailleurs, Worker dédié + watchdog scalable, cf. step-import.js.
  if(file.size > _STEP_XCAF_AUTO_MAX_BYTES){
    const mb = (file.size/1024/1024).toFixed(1), capMb = (_STEP_XCAF_AUTO_MAX_BYTES/1024/1024).toFixed(0);
    const msg = `file too large for the manual XDE path (${mb} MB > ${capMb} MB cap — synchronous, no Worker, no watchdog). Use the regular STEP import instead (Import → STEP) — it already handles any file size safely.`;
    nasLog('ERROR', `STEP-XCAF import: ${msg}`);
    _nasAlert(`⚠ Import STEP-XCAF: ${msg}`);
    return [];
  }
  if(!_occt){
    nasLog('WARN', 'STEP-XCAF : OCCT kernel not loaded — a fillet or a STEP-XCAF import triggers its loading (≈65 MB, once per session)');
  }
  showSpinner('Import STEP (XCAF)', file.name, 'indeterminate');
  // [FIX 01/08] Double rAF : garantit que ce message est PEINT avant le bloc
  // synchrone plus bas (FS.writeFile → ReadFile → Transfer_1, aucun yield
  // possible entre les deux — même limite documentée que occt.ReadStepFile
  // côté pipeline classique). Sans ça, si le gel dure, l'utilisateur reste
  // visuellement bloqué sur l'ancien message générique "… — reading…" de
  // l'étage d'import commun, sans savoir que XDE a bien démarré.
  await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  const t0 = performance.now();
  try{
    const oc = await _occtLoad();
    const {doc, handleDoc} = _xcafNewDocument(oc);

    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const fsPath = '/test.stp'; // chemin simple, identique à celui des 17 sondes validées
    oc.FS.writeFile(fsPath, bytes);

    const reader = new oc.STEPCAFControl_Reader_1();
    reader.SetColorMode(true);
    reader.SetNameMode(true);
    reader.SetLayerMode(true);
    reader.SetGDTMode(true);
    const readStatus = reader.ReadFile(fsPath);
    const statusVal = (readStatus && typeof readStatus.value === 'number') ? readStatus.value : readStatus;
    nasLog('DBG', `STEP-XCAF: ReadFile status = ${JSON.stringify(statusVal)} (1=Done expected)`);
    const nbRoots = reader.NbRootsForTransfer();
    nasLog('DBG', `STEP-XCAF: NbRootsForTransfer = ${nbRoots}`);
    if(nbRoots === 0) throw new Error(`STEP-XCAF: no root to transfer (ReadFile status=${JSON.stringify(statusVal)} — empty file, unrecognised, or read failed)`);
    const transferOk = reader.Transfer_1(handleDoc);
    if(!transferOk) throw new Error('STEP-XCAF: XDE transfer failed (Transfer_1 returned false)');

    try{ oc.FS.unlink(fsPath); }catch(e){ /* nettoyage best-effort */ }

    const mainLabel = doc.Main();
    const shapeTool = oc.XCAFDoc_DocumentTool.ShapeTool(mainLabel).get();
    const colorTool = oc.XCAFDoc_DocumentTool.ColorTool(mainLabel).get();
    const shapesLabel = oc.XCAFDoc_DocumentTool.ShapesLabel(mainLabel);
    const nameGuid = oc.TDataStd_Name.GetID();

    const it = new oc.TDF_ChildIterator_1();
    it.Initialize(shapesLabel, false);
    const roots = [];
    while(it.More()){ roots.push(it.Value()); it.Next(); }

    const leaves = [];
    for(const rootLabel of roots){
      _xcafWalkTree(oc, rootLabel, nameGuid, 0, 32, null, leaves, roots);
    }

    if(!leaves.length) throw new Error('STEP-XCAF: no shape found after walking the tree'); // [FIX AUDIT 18/08] message garbled (mix FR/EN + apostrophe perdue)

    undoPush('import');
    const imported = [];
    let idx = 0;
    for(const leaf of leaves){
      idx++;
      if(idx % 5 === 0){
        showSpinner('Import STEP (XCAF)', `${file.name} — part ${idx}/${leaves.length}`, idx/leaves.length);
        await _breathe();
      }
      let shape;
      try{ shape = oc.XCAFDoc_ShapeTool.GetShape_2(leaf.label); }
      catch(e){ nasLog('WARN', `STEP-XCAF: part ${idx} has no usable geometry (${_xcafErrMsg(e)})`); continue; }
      if(!shape) continue;

      const _faceShapes = [];
      let geo = _xcafMeshShape(oc, shape, 0.1, _faceShapes);
      if(!geo){ nasLog('WARN', `STEP-XCAF: part ${idx} — empty triangulation`); continue; }

      let isManifold = _weldAndCheckManifold(geo, 3);
      if(!isManifold && geo._nakedEdgePairs && geo._nakedEdgePairs.length && _capStepGaps(geo)){
        isManifold = true;
      }
      // Même pipeline que step-import.js : réparation Manifold WASM puis lissage
      // par angle de crête (30°) via le Postprocess Worker — préserve les arêtes
      // vives (chanfreins, coins) tout en lissant les surfaces courbes. Un simple
      // computeVertexNormals() sur un maillage non indexé donnerait un rendu
      // facetté/en blocs (chaque triangle garde sa propre normale).
      // [27/08] Couleurs par face resolues AVANT toute reparation : l'union
      // Manifold reconstruit le maillage et detruirait les plages d'index. Le
      // soudage, le gap-fill et le lissage, eux, preservent l'ordre des
      // triangles — meme raisonnement et meme arbitrage que dans step-import.js.
      // [03/11] Teinte par defaut commune aux lecteurs STEP (cf. _STEP_DEFAULT_COLOR).
      let _colorBody = _xcafGetColor(oc, colorTool, leaf.label)
                    || (typeof _STEP_DEFAULT_COLOR === 'string' ? _STEP_DEFAULT_COLOR : '#cccccc');
      const _fc = _xcafFaceColors(oc, colorTool, _faceShapes, _colorBody);
      // [31/08] Regle OCCT : le style des faces ecrase celui du solide. Quand
      // toutes les faces s'accordent sur une couleur, c'est ELLE la couleur du
      // corps — pas celle que le fichier a posee sur le MANIFOLD_SOLID_BREP.
      if(_fc.uniformHex && _fc.uniformHex !== _colorBody){
        nasLog('DBG', `XCAF face color overrides solid color — part ${idx} : `
          + `${_colorBody} -> ${_fc.uniformHex}`);
        _colorBody = _fc.uniformHex;
      }
      const _mFaces = _fc.faces;
      // [11/09] Cas MÉLANGÉ — pendant exact de _adoptBrepFaces (step-import.js),
      // même helper partagé. Les faces sont déjà peintes correctement ; ce qui
      // suit ne touche que la couleur du CORPS, restée celle du solide et donc
      // parfois en contradiction avec ce qui s'affiche. C'est elle que montrent
      // la pastille de l'Object List et l'export.
      if(_mFaces){
        const _dom = _dominantFaceHex(_mFaces);
        if(_dom !== null){
          const _domHex = '#' + _dom.toString(16).padStart(6, '0');
          if(_domHex !== _colorBody){
            nasLog('DBG', `XCAF mixed body — dominant face color wins over solid — part ${idx} : `
              + `${_colorBody} -> ${_domHex}`);
            _colorBody = _domHex;
          }
        }
      }

      if(!_mFaces){
        geo = await _manifoldRepair(geo);
        if(geo.index){
          const _rc = _edgeManifoldCheck(geo.index.array, geo.attributes.position.array);
          if(_rc.manifold !== isManifold) isManifold = _rc.manifold;
        }
      }
      geo = await postProcessCSGGeo(geo, 30);
      const cg = computeCenterOfGravity(geo);
      geo.translate(-cg.x, -cg.y, -cg.z);

      const color = _colorBody;
      // [26/08] _softenColor() retiré : c'est l'helper de rendu des RÉSULTATS CSG
      // (s *= 0.45, l *= 1.12 plafonné à 0.74). Appliqué à une couleur lue dans un
      // fichier STEP, il détruisait 55 % de la saturation et faisait diverger cet
      // importeur de celui de MEDUSA (step-import.js) sur le même fichier. Il reste
      // en place là où il a un sens, sur les résultats CSG (voir doCSG).
      const _col = color;
      // [27/08] Meme helper que step-import.js — une seule implementation des
      // couleurs par face pour les deux importeurs, par construction.
      const _faceMats = _applyFaceColors(geo, _mFaces, leaf && leaf.name);
      if(_faceMats){
        nasLog('DBG', `XCAF per-face colors — part ${idx} : ${_mFaces.length} face(s), `
          + `${new Set(_faceMats.map(m=>m.color.getHex())).size} color(s), ${geo.groups.length} draw group(s)`);
      }
      const mat = _faceMats || new THREE.MeshPhongMaterial({color:_col, shininess:8, specular:0x1a1a1a, side:THREE.DoubleSide});
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(cg.x, cg.y, cg.z);
      mesh.castShadow = true;

      if(leaf.transform && leaf.transform.position){
        mesh.position.x += leaf.transform.position.x;
        mesh.position.y += leaf.transform.position.z;   // Z-up -> Y-up, cohérent avec le reste du pipeline STEP
        mesh.position.z += -leaf.transform.position.y;
        if(leaf.transform.quaternion){
          const q = leaf.transform.quaternion;
          mesh.quaternion.set(q.x, q.z, -q.y, q.w);       // même conversion d'axe appliquée au repère
        }
      }

      const fp = _findFreePos(mesh, Math.max(geo.boundingBox?.max.x||10, 10)+2);
      mesh.position.x += fp.x; mesh.position.z += fp.z;
      scene.add(mesh);
      objCnt++;
      const name = leaf.name || ('STEP_Part_' + objCnt);
      const ro = {id:objCnt, name, type:'csg', mesh, isHole:false, color:_col, isOcctResult:true, isManifold};
      if(GeometryPool.initialized){ ro._poolSlot = GeometryPool.geoStore(geo); }
      objs.push(ro);
      imported.push(ro);
    }

    if(GeometryPool.initialized) updPoolStats();
    selObjs = imported;
    updProps(); updOList(); updStats();

    // ── Extraction PMI (best-effort — un échec ici ne doit jamais faire
    // échouer l'import géométrique, déjà réussi à ce stade) ──
    let pmi = {entries:[]};
    try{
      pmi = _xcafExtractPMI(oc, doc);
      const nbDim = pmi.entries.filter(e=>e.kind==='dimension').length;
      const nbDatum = pmi.entries.filter(e=>e.kind==='datum').length;
      const nbGeomTol = pmi.entries.filter(e=>e.kind==='geomTolerance').length;
      if(pmi.entries.length){
        nasLog('OK', `STEP-XCAF PMI: ${nbDim} dimension(s), ${nbDatum} datum(s), ${nbGeomTol} geometric tolerance(s) (type only, value via the existing PMI scanner)`);
        _xcafPushPMIToPanel(pmi);
      }
    }catch(e){ nasLog('WARN', 'STEP-XCAF PMI: extraction failed — '+_xcafErrMsg(e)); }

    hideSpinner();
    const dt = ((performance.now()-t0)/1000).toFixed(1);
    nasLog('OK', `STEP-XCAF: ${imported.length} part(s) imported — ${dt}s — ${file.name}`);
    imported.pmi = pmi; // attaché sur le tableau (non-cassant : .length/.forEach/etc. inchangés)
    return imported;
  }catch(err){
    hideSpinner();
    nasLog('ERROR', `STEP-XCAF import: ${_xcafErrMsg(err)}`);
    _nasAlert(`⚠ Import STEP-XCAF: ${_xcafErrMsg(err)}`);
    return [];
  }
}

// Attaché explicitement à window : nécessaire pour survivre à un Run NassScript
// isolé (chaque Run s'exécute dans sa propre IIFE jetable — cf. runScript() dans
// nassscript.js, `new Function('return (async()=>{...})()')`). Redondant mais
// inoffensif lors d'une intégration normale via <script src="step-xcaf.js">.
window.importSTEP_XCAF = importSTEP_XCAF;

// ── Plafond de routage automatique vers XDE ─────────────────────────────
// [FIX 01/08 — régression identifiée sur Stealthburner_CW2_Assembly.step,
// 25,5 Mo, 142 NEXT_ASSEMBLY_USAGE_OCCURRENCE] `reader.ReadFile()` et
// `reader.Transfer_1()` (ci-dessus, importSTEP_XCAF) tournent en synchrone
// PUR sur le thread principal — aucun Worker, contrairement au pipeline
// classique (_readStepFileUncached, step-import.js : Worker dédié +
// watchdog scalable qui tue/relance proprement). Un `Promise.race` avec
// setTimeout ne protège RIEN ici : tant que ReadFile n'a pas rendu la main,
// aucun timer ne peut se déclencher (JS single-thread) — un vrai watchdog
// exigerait un Worker, pas encore fait pour XDE (kernel opencascade.wasm.wasm
// chargé aujourd'hui uniquement côté thread principal, cf. Quick Fillet).
// En attendant : plafond conservateur, XDE tenté seulement sous cette
// taille (validé empiriquement seulement sur le NIST CTC-01, petit fichier
// PMI). Au-dessus, on part directement sur le pipeline classique — Worker +
// watchdog déjà éprouvés, sans perte de fonctionnalité géométrique (juste
// pas de noms/couleurs/PMI XDE automatiques pour ces fichiers-là).
const _STEP_XCAF_AUTO_MAX_BYTES = 10 * 1024 * 1024; // 10 Mo — à relever une fois XDE déchargé dans un Worker

// ══════════════════════════════════════════════════════════════════════════
// _importSTEPUnified — point d'entrée UNIQUE pour tout import STEP.
//
// [AUDIT 20/08] Le paragraphe qui suit décrit le routage automatique PAR
// TAILLE tel qu'il existait AVANT la simplification documentée par le
// commentaire [NEW] à l'intérieur de la fonction juste en dessous — conservé
// tel quel pour l'historique (explique pourquoi l'auto-routing XDE a été
// tenté puis abandonné : perte de fonctionnalité Turbo/découpage sur les gros
// assemblages), mais NE DÉCRIT PLUS le comportement actuel. Concrètement :
// _importSTEPUnified ignore désormais totalement _STEP_XCAF_AUTO_MAX_BYTES et
// part toujours sur le pipeline classique (importSTEP). La constante elle-
// même reste utilisée ailleurs (garde de taille dans importSTEP_XCAF,
// cf. plus haut dans ce fichier) — pas du code mort, juste plus l'usage
// décrit ci-dessous.
//
// Historique — routage automatique entre les deux pipelines plutôt que de
// laisser l'utilisateur choisir manuellement (source de confusion constatée :
// le pipeline XDE n'a aucun support de découpage/Turbo, essayé une fois sur
// le Voron 235 Mo/1438 corps sans succès, alors que le pipeline classique
// gère ce fichier — juste plus lentement, 18-19 min).
//
// Critère de routage (HISTORIQUE, plus actif) : _STEP_XCAF_AUTO_MAX_BYTES
// (10 Mo, cf. commentaire ci-dessus — PAS _STEP_SLICE_THRESHOLD, qui gouverne
// le Turbo du pipeline classique et n'a aucun rapport avec la sûreté du
// thread principal côté XDE) — sous ce seuil, XDE était tenté en premier
// (données plus riches : couleurs/noms/dimensions/PMI réels par pièce), avec
// repli AUTOMATIQUE (juste un WARN en log) vers le pipeline classique si XDE
// ÉCHOUAIT — return false/exception, PAS s'il restait bloqué en cours de
// route (aucun filet possible dans ce cas, cf. plus haut). Au-dessus du
// seuil, on partait directement sur le pipeline classique (XDE non protégé à
// cette échelle).
async function _importSTEPUnified(file){
  // [NEW] Routage unifié simplifié : TOUS les fichiers partent sur le pipeline
  // classique (MEDUSA natif si détecté, sinon Worker WASM). Le détour XDE
  // automatique pour les ≤10 Mo est retiré : depuis que MEDUSA extrait les
  // couleurs PAR SOLIDE via l'arbre XCAF natif (validé 198/198 sur le
  // Stealthburner, là où le XDE navigateur et occt-import-js en rataient),
  // le XDE main-thread n'apporte plus de données supplémentaires — il ne
  // reste que ses inconvénients : synchrone, sans Worker, sans watchdog,
  // gel d'UI possible sans aucun filet. importSTEP_XCAF reste exposé sur
  // window pour un usage manuel/debug si besoin.
  return importSTEP(file);
}
// [FIX AUDIT 18/08] Nom corrigé : window.importSTEP_Unified (sans underscore initial,
// underscore parasite avant Unified) ne correspond à AUCUN appelant — le seul site
// d'appel réel (NASSCAD_V4_7_0_DEV.htm, importMesh) utilise _importSTEPUnified(f), le
// nom exact de la fonction ci-dessus. En contexte page normale, la déclaration
// "async function _importSTEPUnified" suffit déjà (hissée sur window automatiquement) ;
// c'est justement dans le cas qui motive cette ligne — un Run NassScript isolé (IIFE
// sans accès au window réel pour ses déclarations top-level) — que l'ancien nom, erroné,
// ne réparait rien : le filet de sécurité était silencieusement inopérant.
window._importSTEPUnified = _importSTEPUnified; // même raison que window.importSTEP_XCAF ci-dessus
