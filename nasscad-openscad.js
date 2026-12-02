/* NASSCAD — OpenSCAD workspace.
 *
 * The official OpenSCAD engine (2026.07.26, WebAssembly, GPL-2.0-or-later sources) runs in
 * nasscad-openscad-worker.js. This file is the editor window: code editor with syntax
 * colours, F5 preview (with # and % ghosts) / F6 render, console, Customizer read by
 * OpenSCAD itself, animation ($t), user files, engine exports (STL, 3MF, OBJ, OFF, WRL, AMF, POV, DXF, SVG,
 * PDF, CSG), and the scene object it drives (genType 'openscad', re-editable).
 *
 * Commentaires en français, textes visibles en anglais.
 */
(function () {
  'use strict';
  var VERSION = '2026.07.26';
  var LIBS = ['MCAD', 'BOSL2', 'BOSL', 'NopSCADlib'];
  var DEFAULT_RGB = 0xf9d72c;            // couleur de rendu par défaut d'OpenSCAD (Cornfield)
  var STORE = 'nasscad.openscad.code';
  var MAX_FILES_IN_PROJECT = 256 * 1024; // fichiers utilisateur gardés dans le projet jusqu'à 256 Ko

  // Mesure hébergée uniquement. Le chargeur GA4 filtre les paramètres et les
  // éditions locales ne définissent pas nasscadTrackEvent. Aucun code ni nom de fichier.
  function trackOpenSCAD(name, parameters) {
    try {
      var data = Object.assign({ feature: 'openscad', engine_version: VERSION, backend: S.backend,
        runtime: desktopEngine() ? 'native' : 'wasm' }, parameters || {});
      if (typeof _gaTrack === 'function') _gaTrack(name, data);
      else if (typeof window.nasscadTrackEvent === 'function') window.nasscadTrackEvent(name, data);
    } catch (_) { /* La mesure ne doit pas interrompre un calcul. */ }
  }

  var EXAMPLES = {
    'Flange': [
      '// Flange: disc, bolt circle and bore',
      'outer_diameter = 100; // [40:1:200]',
      'thickness = 12;       // [3:0.5:40]',
      'bolt_count = 8;       // [3:1:16]',
      'bolt_circle = 80;     // [20:1:180]',
      'bolt_diameter = 9;    // [2:0.5:20]',
      'bore = 30;            // [0:1:120]',
      '',
      '$fn = 96;',
      '',
      'difference() {',
      '    cylinder(d = outer_diameter, h = thickness);',
      '    translate([0, 0, -1]) cylinder(d = bore, h = thickness + 2);',
      '    for (i = [0 : bolt_count - 1])',
      '        rotate(i * 360 / bolt_count)',
      '            translate([bolt_circle / 2, 0, -1])',
      '                cylinder(d = bolt_diameter, h = thickness + 2);',
      '}'
    ].join('\n'),
    'Box with lid (Customizer)': [
      '/* [Box] */',
      '// Inside width',
      'width = 60;   // [20:1:200]',
      '// Inside depth',
      'depth = 40;   // [20:1:200]',
      '// Inside height',
      'height = 30;  // [10:1:150]',
      'wall = 2;     // [1:0.2:5]',
      '',
      '/* [Lid] */',
      'make_lid = true;',
      'lid_clearance = 0.3; // [0:0.05:1]',
      'corner = "round"; // [round, square]',
      '',
      '/* [Hidden] */',
      '$fn = 48;',
      '',
      'module rbox(size, r) {',
      '    if (corner == "round" && r > 0)',
      '        hull() for (x = [r, size.x - r], y = [r, size.y - r])',
      '            translate([x, y, 0]) cylinder(r = r, h = size.z);',
      '    else cube(size);',
      '}',
      '',
      'difference() {',
      '    rbox([width + 2 * wall, depth + 2 * wall, height + wall], wall * 2);',
      '    translate([wall, wall, wall]) rbox([width, depth, height + 1], wall);',
      '}',
      '',
      'if (make_lid)',
      '    translate([0, depth + 2 * wall + 10, 0]) {',
      '        rbox([width + 2 * wall, depth + 2 * wall, wall], wall * 2);',
      '        translate([wall + lid_clearance, wall + lid_clearance, wall])',
      '            difference() {',
      '                rbox([width - 2 * lid_clearance, depth - 2 * lid_clearance, 4], wall);',
      '                translate([wall, wall, 0]) rbox([width - 2 * lid_clearance - 2 * wall, depth - 2 * lid_clearance - 2 * wall, 5], 0);',
      '            }',
      '    }'
    ].join('\n'),
    'Gear pair (MCAD)': [
      'use <MCAD/involute_gears.scad>',
      '',
      'teeth_a = 15;   // [8:1:60]',
      'teeth_b = 30;   // [8:1:120]',
      'module_mm = 2;  // [0.5:0.25:5]',
      '',
      '// MCAD: pitch radius = teeth * circular_pitch / (2 * PI)',
      'pitch = module_mm * PI;',
      '',
      'gear(number_of_teeth = teeth_a, circular_pitch = pitch, bore_diameter = 5,',
      '     gear_thickness = 6, rim_thickness = 6, hub_thickness = 10);',
      '',
      'translate([(teeth_a + teeth_b) * module_mm / 2, 0, 0])',
      '    rotate(180 / teeth_b)',
      '        gear(number_of_teeth = teeth_b, circular_pitch = pitch, bore_diameter = 8,',
      '             gear_thickness = 6, rim_thickness = 6, hub_thickness = 10);'
    ].join('\n'),
    'Rounded part (BOSL2)': [
      'include <BOSL2/std.scad>',
      '',
      'diff()',
      '    cuboid([60, 40, 20], rounding = 4, edges = "Z")',
      '        attach(TOP) tag("remove") #cyl(d = 12, h = 30, anchor = CENTER);'
    ].join('\n'),
    'Key ring with text': [
      'label = "NASSCAD"; // A name',
      'size = 8;          // [4:0.5:16]',
      '',
      '$fn = 64;',
      'linear_extrude(3)',
      '    offset(r = 2) hull() {',
      '        text(label, size = size, font = "Liberation Sans:style=Bold", valign = "center");',
      '        translate([-6, 0]) circle(d = size + 2);',
      '    }',
      'color("black") translate([0, 0, 3]) linear_extrude(1)',
      '    text(label, size = size, font = "Liberation Sans:style=Bold", valign = "center");',
      '%translate([-6, 0, -1]) cylinder(d = 3, h = 6);'
    ].join('\n'),
    'Laser-cut plate (2D)': [
      '// A 2D result exports straight to DXF or SVG (Export menu).',
      'difference() {',
      '    offset(r = 5) square([80, 50], center = true);',
      '    for (x = [-35, 35], y = [-20, 20]) translate([x, y]) circle(d = 4, $fn = 32);',
      '    circle(d = 20, $fn = 64);',
      '}'
    ].join('\n'),
    'Animation ($t)': [
      '// Use Animate: $t goes from 0 to 1.',
      'angle = $t * 360;',
      'rotate([0, 0, angle]) {',
      '    cube([40, 4, 4], center = true);',
      '    color("red") translate([20, 0, 0]) sphere(4, $fn = 32);',
      '}'
    ].join('\n')
  };

  // Exemples officiels d'OpenSCAD (dossier examples/ du dépôt, CC0), chargés à la demande
  var OFFICIAL = {"Basics":["CSG-modules","CSG","LetterBlock","hull","linear_extrude","logo","logo_and_text","projection","rotate_extrude","text_on_cube"],"Functions":["echo","functions","list_comprehensions","polygon_areas","recursion"],"Advanced":["GEB","animation","assert","children","children_indexed","module_recursion","offset","surface_image"],"Parametric":["candleStand","sign"],"Old":["example001","example002","example003","example004","example005","example006","example007","example008","example009","example010","example011","example012","example013","example014","example015","example016","example017","example018","example019","example020","example021","example022","example023","example024"]};
  var officialData = null;
  function loadOfficial(cat, name) {
    var p = officialData || (officialData = fetch('openscad-examples.json?v=20261120c').then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(function (j) { return j.examples; }));
    p.catch(function () { officialData = null; });
    return p.then(function (all) {
      var dir = all[cat], main = dir && dir[name + '.scad'];
      if (!main) throw new Error('example not found');
      // fichiers du même dossier qu'il lit : import(), surface(), use<>/include<>, jeux de paramètres
      var code = main.t, files = new Map(), sets = {};
      Object.keys(dir).forEach(function (f) {
        if (f === name + '.scad') return;
        var e = dir[f], data;
        if (e.t != null) data = enc(e.t); else { var b = atob(e.b); data = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) data[i] = b.charCodeAt(i); }
        if (f === name + '.json') { try { sets = readSets(e.t); } catch (_) {} return; }
        if (code.indexOf('"' + f + '"') >= 0 || code.indexOf('<' + f + '>') >= 0) files.set(f, data);
      });
      return { code: code, files: files, sets: sets };
    });
  }

  // ════════════════════════════ Moteur ════════════════════════════
  var worker = null, jobSeq = 0, pending = new Map(), generation = 0, parameterRequest = 0;
  function getWorker() {
    if (!worker) {
      worker = new Worker('nasscad-openscad-worker.js?v=20261123-rounding2', { type: 'module' });
      worker.onmessage = function (ev) {
        var m = ev.data, p = pending.get(m.id);
        if (!p) return;
        if (m.done) { pending.delete(m.id); p.resolve(m); }
        else if (p.onLine) p.onLine(m.line, m.err);
      };
      worker.onerror = function (e) {
        var msg = (e && e.message) || 'OpenSCAD worker failed to start';
        pending.forEach(function (p) { p.resolve({ done: true, error: msg }); });
        pending.clear(); worker = null;
      };
    }
    return worker;
  }
  // Version de bureau : le moteur tourne dans un thread Node à grosse pile (récursion profonde
  // comme OpenSCAD natif) ; sur le site, dans le Worker web ci-dessus.
  function desktopEngine() { var d = window.electronAPI; return d && typeof d.openscadRun === 'function' ? d : null; }
  function killWorker() {
    generation++; parameterRequest++;
    clearTimeout(S.paramTimer); clearTimeout(S.autoTimer);
    S.queued = null; S.anim.play = false;
    if (UI.play) UI.play.textContent = "▶";
    setBusy(false);
    if (desktopEngine()) desktopEngine().openscadStop();
    if (worker) { worker.terminate(); worker = null; }
    pending.forEach(function (p) { p.resolve({ done: true, error: 'stopped' }); });
    pending.clear();
  }
  function engine(job, onLine) {
    if (typeof job.files === 'function') {
      try { job.files = job.files(); }
      catch (error) { return Promise.resolve({ done: true, error: error.message }); }
    }
    return new Promise(function (resolve) {
      var id = ++jobSeq;
      pending.set(id, { resolve: resolve, onLine: onLine });
      job.id = id;
      var d = desktopEngine();
      if (d) {
        d.openscadRun(job, function (line, err) { var p = pending.get(id); if (p && p.onLine) p.onLine(line, err); })
          .then(function (m) { var p = pending.get(id); if (p) { pending.delete(id); p.resolve(m); } },
                function (e) { var p = pending.get(id); if (p) { pending.delete(id); p.resolve({ done: true, error: String(e && e.message || e) }); } });
        return;
      }
      try { getWorker().postMessage(job); }
      catch (error) { pending.delete(id); resolve({ done: true, error: error.message }); }
    });
  }

  // ════════════════════════════ État ════════════════════════════
  var S = {
    name: 'untitled', mainPath: 'main.scad', inferPaths: true, missingFiles: [], code: '', files: new Map(), values: {}, params: null,
    obj: null, cg: null, ghosts: [], busy: false, queued: null, auto: true,
    backend: 'manifold', anim: { on: false, play: false, t: 0, fps: 10, steps: 20, frame: 0 },
    lastMode: 'preview', paramTimer: 0, autoTimer: 0, sets: {}, setName: '',
    geom: null, conPref: 58, conGrown: false, runErr: false
  };
  var UI = {};

  function enc(s) { return new TextEncoder().encode(s); }
  function dec(u8) { return new TextDecoder().decode(u8); }

  function literal(v) {
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (typeof v === 'number') return isFinite(v) ? String(v) : '0';
    if (Array.isArray(v)) return '[' + v.map(literal).join(', ') + ']';
    return JSON.stringify(String(v));
  }
  // Fichiers .scad des bibliothèques fournies : sert à retrouver un include relatif
  // (« ../../vitamins/x.scad ») quand le fichier vient d'un exemple de bibliothèque
  var LIBFILES = {"MCAD":["2Dshapes.scad","3d_triangle.scad","array.scad","bearing.scad","bitmap/alphabet_block.scad","bitmap/bitmap.scad","bitmap/height_map.scad","bitmap/letter_necklace.scad","bitmap/name_tag.scad","bitmap/test_name_tag.scad","boxes.scad","constants.scad","curves.scad","fonts.scad","gears.scad","gridbeam.scad","hardware.scad","involute_gears.scad","layouts.scad","lego_compatibility.scad","libtriangles.scad","linear_bearing.scad","materials.scad","math.scad","metric_fastners.scad","motors.scad","multiply.scad","nuts_and_bolts.scad","polyholes.scad","profiles.scad","regular_shapes.scad","screw.scad","servos.scad","shapes.scad","stepper.scad","teardrop.scad","transformations.scad","triangles.scad","trochoids.scad","units.scad","unregular_shapes.scad","utilities.scad"],"BOSL":["acme_screws.scad","beziers.scad","compat.scad","constants.scad","convex_hull.scad","debug.scad","examples/bezier_patches.scad","examples/orientations.scad","involute_gears.scad","joiners.scad","linear_bearings.scad","masks.scad","math.scad","metric_screws.scad","nema_steppers.scad","paths.scad","phillips_drive.scad","quaternions.scad","shapes.scad","sliders.scad","tests/test_convex_hull.scad","tests/test_math.scad","threading.scad","torx_drive.scad","transforms.scad","triangulation.scad","wiring.scad"],"BOSL2":["affine.scad","attachments.scad","ball_bearings.scad","beziers.scad","bosl1compat.scad","bottlecaps.scad","builtins.scad","color.scad","comparisons.scad","constants.scad","coords.scad","cubetruss.scad","distributors.scad","drawing.scad","examples/BOSL2logo.scad","examples/attachments.scad","examples/boolean_geometry.scad","examples/fractal_tree.scad","examples/lsystems.scad","examples/orientations.scad","examples/spherical_patch.scad","examples/spring_handle.scad","examples/worldmap_360x180.scad","fnliterals.scad","gears.scad","geometry.scad","hinges.scad","isosurface.scad","joiners.scad","linalg.scad","linear_bearings.scad","lists.scad","masks.scad","math.scad","metric_screws.scad","miscellaneous.scad","modular_hose.scad","nema_steppers.scad","nurbs.scad","partitions.scad","paths.scad","polyhedra.scad","regions.scad","rounding.scad","screw_drive.scad","screws.scad","shapes2d.scad","shapes3d.scad","skin.scad","sliders.scad","std.scad","strings.scad","structs.scad","tests/polyhedra.scad","tests/test_affine.scad","tests/test_attachments.scad","tests/test_comparisons.scad","tests/test_coords.scad","tests/test_cubetruss.scad","tests/test_distributors.scad","tests/test_drawing.scad","tests/test_edges.scad","tests/test_fnliterals.scad","tests/test_geometry.scad","tests/test_linalg.scad","tests/test_linear_bearings.scad","tests/test_lists.scad","tests/test_masks2d.scad","tests/test_math.scad","tests/test_miscellaneous.scad","tests/test_paths.scad","tests/test_regions.scad","tests/test_rounding.scad","tests/test_screw_drive.scad","tests/test_shapes2d.scad","tests/test_shapes3d.scad","tests/test_skin.scad","tests/test_strings.scad","tests/test_structs.scad","tests/test_transforms.scad","tests/test_trigonometry.scad","tests/test_utility.scad","tests/test_vectors.scad","tests/test_version.scad","tests/test_vnf.scad","threading.scad","transforms.scad","trigonometry.scad","tripod_mounts.scad","turtle3d.scad","utility.scad","vectors.scad","version.scad","vnf.scad","walls.scad","wiring.scad"],"NopSCADlib":["core.scad","examples/EnviroPlus/scad/fan_controller.scad","examples/EnviroPlus/scad/main.scad","examples/Gridfinity/scad/123_block_stand.scad","examples/Gridfinity/scad/1x1_bin.scad","examples/Gridfinity/scad/MT2_stand.scad","examples/Gridfinity/scad/chuck_jaw_bin.scad","examples/Gridfinity/scad/chuck_stand.scad","examples/Gridfinity/scad/faceplate_stand.scad","examples/Gridfinity/scad/lathe_tool_stand.scad","examples/Gridfinity/scad/main.scad","examples/MainsBreakOutBox/platters/all.scad","examples/MainsBreakOutBox/scad/bob_main.scad","examples/PT_camera/PT_camera.scad","global_defs.scad","lib.scad","printed/box.scad","printed/box_assembly.scad","printed/butt_box.scad","printed/cable_clip.scad","printed/cable_grommets.scad","printed/camera_housing.scad","printed/carriers.scad","printed/corner_block.scad","printed/door_hinge.scad","printed/door_latch.scad","printed/drag_chain.scad","printed/fan_guard.scad","printed/fixing_block.scad","printed/flat_hinge.scad","printed/foot.scad","printed/gridfinity.scad","printed/handle.scad","printed/knob.scad","printed/led_bezel.scad","printed/pcb_mount.scad","printed/pocket_handle.scad","printed/press_fit.scad","printed/printed_box.scad","printed/printed_pulleys.scad","printed/psu_shroud.scad","printed/ribbon_clamp.scad","printed/screw_knob.scad","printed/socket_box.scad","printed/ssr_shroud.scad","printed/strap_handle.scad","tests/7_segments.scad","tests/BLDC_motors.scad","tests/BOM.scad","tests/DIP.scad","tests/HT_pipes.scad","tests/IECs.scad","tests/LDRs.scad","tests/LED_bezel.scad","tests/LED_meters.scad","tests/LEDs.scad","tests/PCB.scad","tests/PCB_mount.scad","tests/PCB_utils.scad","tests/PCBs.scad","tests/PSU_shroud.scad","tests/PSUs.scad","tests/SBR_rails.scad","tests/SK_brackets.scad","tests/SMDs.scad","tests/SSR_shroud.scad","tests/SSRs.scad","tests/Swiss_clips.scad","tests/annotation.scad","tests/antennas.scad","tests/axials.scad","tests/ball_bearings.scad","tests/batteries.scad","tests/bearing_blocks.scad","tests/belts.scad","tests/bezier.scad","tests/blowers.scad","tests/box.scad","tests/box_sections.scad","tests/bulldogs.scad","tests/butt_box.scad","tests/buttons.scad","tests/cable_clip.scad","tests/cable_grommets.scad","tests/cable_strips.scad","tests/camera_housing.scad","tests/cameras.scad","tests/carriers.scad","tests/catenary.scad","tests/chamfer.scad","tests/circlips.scad","tests/clip.scad","tests/components.scad","tests/core_xy.scad","tests/corner_block.scad","tests/d_connectors.scad","tests/dimension.scad","tests/displays.scad","tests/dogbones.scad","tests/door_hinge.scad","tests/door_latch.scad","tests/drag_chain.scad","tests/extrusion_brackets.scad","tests/extrusions.scad","tests/fan_guard.scad","tests/fans.scad","tests/fastons.scad","tests/fillet.scad","tests/fixing_block.scad","tests/flat_hinge.scad","tests/foot.scad","tests/fuseholder.scad","tests/gear_motors.scad","tests/geared_steppers.scad","tests/gears.scad","tests/global.scad","tests/green_terminals.scad","tests/gridfinity.scad","tests/handle.scad","tests/hanging_hole.scad","tests/horiholes.scad","tests/hot_ends.scad","tests/hygrometer.scad","tests/inserts.scad","tests/jack.scad","tests/knob.scad","tests/layout.scad","tests/leadnuts.scad","tests/light_strips.scad","tests/linear_bearings.scad","tests/magnets.scad","tests/mains_sockets.scad","tests/maths.scad","tests/microswitches.scad","tests/microview.scad","tests/modules.scad","tests/nuts.scad","tests/o_ring.scad","tests/offset.scad","tests/opengrab.scad","tests/panel_meters.scad","tests/photo_interrupters.scad","tests/pillars.scad","tests/pillow_blocks.scad","tests/pin_headers.scad","tests/pocket_handle.scad","tests/polyholes.scad","tests/potentiometers.scad","tests/press_fit.scad","tests/printed_box.scad","tests/printed_pulleys.scad","tests/pulleys.scad","tests/quadrant.scad","tests/radials.scad","tests/rails.scad","tests/ribbon_clamp.scad","tests/ring_terminals.scad","tests/rockers.scad","tests/rod.scad","tests/rod_ends.scad","tests/round.scad","tests/rounded_cylinder.scad","tests/rounded_polygon.scad","tests/rounded_rectangle.scad","tests/rounded_triangle.scad","tests/screw_knob.scad","tests/screws.scad","tests/sealing_strip.scad","tests/sector.scad","tests/servo_motors.scad","tests/shaft_couplings.scad","tests/sheets.scad","tests/socket_box.scad","tests/spades.scad","tests/sphere.scad","tests/splines.scad","tests/spools.scad","tests/springs.scad","tests/stepper_motors.scad","tests/strap_handle.scad","tests/sweep.scad","tests/teardrops.scad","tests/terminals.scad","tests/thread.scad","tests/toggles.scad","tests/transformers.scad","tests/ttracks.scad","tests/tube.scad","tests/tubings.scad","tests/variacs.scad","tests/veroboard.scad","tests/washers.scad","tests/wire.scad","tests/zipties.scad","utils/annotation.scad","utils/bezier.scad","utils/catenary.scad","utils/chamfer.scad","utils/core/bom.scad","utils/core/clip.scad","utils/core/core.scad","utils/core/global.scad","utils/core/polyholes.scad","utils/core/rounded_rectangle.scad","utils/core/sphere.scad","utils/core/teardrops.scad","utils/core_xy.scad","utils/dimension.scad","utils/dogbones.scad","utils/fillet.scad","utils/gears.scad","utils/hanging_hole.scad","utils/horiholes.scad","utils/layout.scad","utils/maths.scad","utils/offset.scad","utils/pcb_utils.scad","utils/quadrant.scad","utils/round.scad","utils/rounded_cylinder.scad","utils/rounded_polygon.scad","utils/rounded_triangle.scad","utils/sector.scad","utils/splines.scad","utils/sweep.scad","utils/thread.scad","utils/tube.scad","vitamins/7_segment.scad","vitamins/7_segments.scad","vitamins/antenna.scad","vitamins/antennas.scad","vitamins/axial.scad","vitamins/axials.scad","vitamins/ball_bearing.scad","vitamins/ball_bearings.scad","vitamins/batteries.scad","vitamins/battery.scad","vitamins/bearing_block.scad","vitamins/bearing_blocks.scad","vitamins/belt.scad","vitamins/belts.scad","vitamins/bldc_motor.scad","vitamins/bldc_motors.scad","vitamins/blower.scad","vitamins/blowers.scad","vitamins/box_section.scad","vitamins/box_sections.scad","vitamins/bulldog.scad","vitamins/bulldogs.scad","vitamins/button.scad","vitamins/buttons.scad","vitamins/cable_strip.scad","vitamins/camera.scad","vitamins/cameras.scad","vitamins/circlip.scad","vitamins/circlips.scad","vitamins/component.scad","vitamins/components.scad","vitamins/d_connector.scad","vitamins/d_connectors.scad","vitamins/dip.scad","vitamins/display.scad","vitamins/displays.scad","vitamins/e3d.scad","vitamins/extrusion.scad","vitamins/extrusion_bracket.scad","vitamins/extrusion_brackets.scad","vitamins/extrusions.scad","vitamins/fan.scad","vitamins/fans.scad","vitamins/faston.scad","vitamins/fastons.scad","vitamins/fuseholder.scad","vitamins/gear_motor.scad","vitamins/gear_motors.scad","vitamins/geared_stepper.scad","vitamins/geared_steppers.scad","vitamins/green_terminal.scad","vitamins/green_terminals.scad","vitamins/hot_end.scad","vitamins/hot_ends.scad","vitamins/ht_pipe.scad","vitamins/ht_pipes.scad","vitamins/hygrometer.scad","vitamins/iec.scad","vitamins/iecs.scad","vitamins/insert.scad","vitamins/inserts.scad","vitamins/jack.scad","vitamins/jhead.scad","vitamins/ldr.scad","vitamins/ldrs.scad","vitamins/leadnut.scad","vitamins/leadnuts.scad","vitamins/led.scad","vitamins/led_meter.scad","vitamins/led_meters.scad","vitamins/leds.scad","vitamins/light_strip.scad","vitamins/light_strips.scad","vitamins/linear_bearing.scad","vitamins/linear_bearings.scad","vitamins/magnet.scad","vitamins/magnets.scad","vitamins/mains_socket.scad","vitamins/mains_sockets.scad","vitamins/microswitch.scad","vitamins/microswitches.scad","vitamins/microview.scad","vitamins/module.scad","vitamins/modules.scad","vitamins/nut.scad","vitamins/nuts.scad","vitamins/o_ring.scad","vitamins/opengrab.scad","vitamins/panel_meter.scad","vitamins/panel_meters.scad","vitamins/pcb.scad","vitamins/pcbs.scad","vitamins/photo_interrupter.scad","vitamins/photo_interrupters.scad","vitamins/pillar.scad","vitamins/pillars.scad","vitamins/pillow_block.scad","vitamins/pillow_blocks.scad","vitamins/pin_header.scad","vitamins/pin_headers.scad","vitamins/potentiometer.scad","vitamins/potentiometers.scad","vitamins/psu.scad","vitamins/psus.scad","vitamins/pulley.scad","vitamins/pulleys.scad","vitamins/radial.scad","vitamins/radials.scad","vitamins/rail.scad","vitamins/rails.scad","vitamins/ring_terminal.scad","vitamins/ring_terminals.scad","vitamins/rocker.scad","vitamins/rockers.scad","vitamins/rod.scad","vitamins/rod_end.scad","vitamins/rod_ends.scad","vitamins/sbr_rail.scad","vitamins/sbr_rails.scad","vitamins/screw.scad","vitamins/screws.scad","vitamins/sealing_strip.scad","vitamins/servo_motor.scad","vitamins/servo_motors.scad","vitamins/shaft_coupling.scad","vitamins/shaft_couplings.scad","vitamins/sheet.scad","vitamins/sheets.scad","vitamins/sk_bracket.scad","vitamins/sk_brackets.scad","vitamins/smd.scad","vitamins/smds.scad","vitamins/spade.scad","vitamins/spades.scad","vitamins/spool.scad","vitamins/spools.scad","vitamins/spring.scad","vitamins/springs.scad","vitamins/ssr.scad","vitamins/ssrs.scad","vitamins/stepper_motor.scad","vitamins/stepper_motors.scad","vitamins/swiss_clip.scad","vitamins/swiss_clips.scad","vitamins/terminal.scad","vitamins/toggle.scad","vitamins/toggles.scad","vitamins/transformer.scad","vitamins/transformers.scad","vitamins/ttrack.scad","vitamins/ttracks.scad","vitamins/tubing.scad","vitamins/tubings.scad","vitamins/variac.scad","vitamins/variacs.scad","vitamins/veroboard.scad","vitamins/washer.scad","vitamins/washers.scad","vitamins/wire.scad","vitamins/ziptie.scad","vitamins/zipties.scad"]};
  // Un use<>/include<> introuvable tel quel (fichier sorti du dossier de sa bibliothèque, ex.
  // NopSCADlib/examples/PT_camera.scad copié ailleurs) est réécrit vers la bibliothèque fournie qui
  // contient ce chemin — même ligne, donc mêmes numéros dans les messages. OpenSCAD échouerait ;
  // une NOTE l'indique dans la console.
  function libFix(code) {
    var notes = [];
    var out = code.replace(/\b(use|include)(\s*)<([^>]+)>/g, function (all, kw, sp, p) {
      if (p.indexOf('/') < 0) return all;                          // simple nom de fichier : on n'y touche pas
      if (S.files.has(resolvePath(S.mainPath, p)) || (S.inferPaths && S.files.has(p.split('/').pop()))) return all;
      if (LIBS.indexOf(p.split('/')[0]) >= 0) return all;
      var rel = p.replace(/^(\.\.?\/)+/, '');
      if (rel === p && S.files.has(p)) return all;
      for (var i = 0; i < LIBS.length; i++) {
        var L = LIBS[i];
        if (LIBFILES[L] && LIBFILES[L].indexOf(rel) >= 0) {
          notes.push('NOTE: <' + p + '> was not found next to the design; using ' + L + '/' + rel + ' from the bundled ' + L + ' library.');
          return kw + sp + '<' + L + '/' + rel + '>';
        }
      }
      return all;
    });
    return { code: out, notes: notes };
  }
  function usedLibs(code) {
    var all = libFix(code).code;
    S.files.forEach(function (data, name) { if (/\.scad$/i.test(name)) all += '\n' + dec(data); });
    var out = [], re = /\b(?:use|include)\s*<\s*([^/>\s]+)\//g, m;
    while ((m = re.exec(all))) if (LIBS.indexOf(m[1]) >= 0 && out.indexOf(m[1]) < 0) out.push(m[1]);
    return out;
  }
  function needFonts(code, libs) { return libs.length > 0 || /\b(text|textmetrics|fontmetrics)\s*\(/.test(code) || S.files.size > 0; }

  // $preview et $t : OpenSCAD les fixe AVANT d'évaluer le fichier. Un « -D $t=… » de la ligne de
  // commande, lui, s'ajoute à la fin du fichier : les affectations du haut (« pos = f($t); »,
  // « $fn = $preview ? 24 : 96; ») verraient encore 0 / false. On les place donc en tête de
  // main.scad, sur la ligne 1 (les numéros de ligne des messages ne bougent pas).
  function specialPrefix(mode) {
    var p = '';
    if (mode === 'preview') p += '$preview=true;';
    if (mode && S.anim.on) p += '$t=' + (+S.anim.t || 0) + ';';
    return p;
  }
  // Les chemins des sources sont relatifs à la racine sélectionnée. Les résultats
  // sont écrits dans /work, en dehors de /work/project : un STL joint reste intact.
  function resolvePath(source, target) {
    target = target.replace(/\\/g, '/');
    if (!target || /^(?:\/|[A-Za-z]:)/.test(target) || target.indexOf('\0') !== -1) return null;
    var parts = source.split('/'); parts.pop();
    for (var part of target.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') { if (!parts.length) return null; parts.pop(); }
      else parts.push(part);
    }
    return parts.length ? parts.join('/') : null;
  }
  function fileRefs(code) {
    // Ignorer les commentaires et les chaînes ordinaires ; seuls les arguments
    // littéraux peuvent être déduits lors d'une sélection sans dossier.
    var refs = [], match;
    var tokens = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|\b(?:include|use)\s*<([^>\n]+)>|\b(?:import|surface)\s*\(\s*(?:file\s*=\s*)?"([^"\n]+)"/g;
    while ((match = tokens.exec(code))) if (match[1] || match[2]) refs.push((match[1] || match[2]).trim());
    return refs;
  }
  function mainFile() { return '/work/project/' + S.mainPath; }
  function jobFiles(code, mode) {
    var inputs = new Map(S.files);
    inputs.set(S.mainPath, enc(specialPrefix(mode) + libFix(code).code));
    if (S.inferPaths) {
      // Le sélecteur de fichiers masque les dossiers. Reconstituer les chemins
      // depuis les références du code, sans remplacer un chemin connu.
      var queue = [[S.mainPath, S.mainPath]], seen = new Set(), locations = new Map();
      for (var i = 0; i < queue.length; i++) {
        var entry = queue[i], actual = entry[0], at = entry[1];
        if (seen.has(actual) || !/\.scad$/i.test(actual)) continue;
        seen.add(actual);
        fileRefs(dec(inputs.get(actual))).forEach(function (ref) {
          var target = resolvePath(at, ref);
          if (!target) return;
          var key = target;
          if (!S.files.has(target)) {
            if (LIBS.indexOf(ref.split('/')[0]) >= 0) return;
            key = target.split('/').pop();
            if (!S.files.has(key)) return;
          }
          var previous = locations.get(key);
          if (previous && previous !== target) throw new Error('"' + key + '" matches both "' + previous + '" and "' + target + '". Open the project with Folder to keep its paths.');
          locations.set(key, target);
          inputs.set(target, S.files.get(key));
          queue.push([key, target]);
        });
      }
    }
    return Array.from(inputs, function (entry) { return { path: '/work/project/' + entry[0], data: entry[1].slice() }; });
  }
  function defines(mode, extra) {
    var a = [];
    if (S.params) S.params.parameters.forEach(function (p) {
      if (Object.prototype.hasOwnProperty.call(S.values, p.name)) a.push('-D', p.name + '=' + literal(S.values[p.name]));
    });
    return a.concat(extra || []);
  }

  // ════════════════════════════ Console ════════════════════════════
  function clearConsole() { if (UI.con) UI.con.textContent = ''; }
  function sourceLine(text) {
    var m = /\bfile (.+?), line (\d+)/.exec(text);
    if (!m) return 0;
    var name = m[1].replace(/^\/work\/project\//, '');
    if (name === S.mainPath) return +m[2];
    if (name !== S.mainPath.split('/').pop() || m[1].includes('/')) return 0;
    for (var path of S.files.keys()) if (path.split('/').pop() === name) return 0;
    return +m[2];
  }
  function say(text, cls) {
    if (!UI.con) return;
    var d = document.createElement('div');
    d.className = 'osc-l' + (cls ? ' ' + cls : '');
    var line = sourceLine(text);
    d.textContent = text;
    if (line) { d.classList.add('osc-link'); d.title = 'Go to line ' + line; d.addEventListener('click', function () { gotoLine(line); }); }
    UI.con.appendChild(d);
    // une erreur ou un avertissement agrandit la console si elle est réduite ; elle reprend sa
    // hauteur au premier rendu sans message (voir run)
    if (cls === 'osc-err' || cls === 'osc-warn') {
      S.runErr = true;
      if (UI.con.offsetHeight < 110) { setConsole(120, true); S.conGrown = true; }
    }
    // l'animation écrit à chaque image : on borne la console (les plus anciennes lignes partent)
    while (UI.con.childNodes.length > 2000) UI.con.removeChild(UI.con.firstChild);
    UI.con.scrollTop = UI.con.scrollHeight;
  }
  function engineLine(t) {
    if (/Could not initialize localization/.test(t)) return;       // bruit propre à la version WebAssembly
    var cls = /^ECHO:/.test(t) ? 'osc-echo' : /^(WARNING|DEPRECATED)/.test(t) ? 'osc-warn' : /^(ERROR|TRACE)|Can't parse|Parser error/.test(t) ? 'osc-err' : '';
    say(t.replace(/\/work\/project\//g, ''), cls);
    if (cls === 'osc-err') { var line = sourceLine(t); if (line) markLine(line); }
  }

  // ════════════════════════════ Rendu ════════════════════════════
  function hasModifiers(code) {
    var s = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/"(?:\\.|[^"\\])*"/g, '""');
    return /(^|[;{}\s)])[#%]\s*[A-Za-z_]/.test(s);
  }

  function status(t) { if (UI.status) UI.status.textContent = t; }
  function setBusy(b) {
    S.busy = b;
    if (UI.stop) UI.stop.disabled = !b;
    if (UI.root) UI.root.classList.toggle('osc-busy', b);
  }

  function run(mode) {
    if (S.busy) { S.queued = mode; return Promise.resolve(); }
    var ticket = generation;
    var code = UI.ed ? UI.ed.value : S.code;
    S.code = code; save();
    S.lastMode = mode;
    setBusy(true); clearMarks(); S.runErr = false;
    if (!S.anim.on || !S.anim.play) clearConsole();
    var libs = usedLibs(code), fonts = needFonts(code, libs);
    say('Parsing design (AST generation)...', 'osc-info');
    libFix(code).notes.forEach(function (n) { say(n, 'osc-info'); });
    say(mode === 'preview' ? 'Compiling design (CSG Products generation)...' : 'Compiling design (CSG Tree generation)...', 'osc-info');
    if (mode === 'render') say('Rendering Polygon Mesh using ' + (S.backend === 'cgal' ? 'CGAL' : 'Manifold') + '...', 'osc-info');
    var t0 = performance.now(), lines = [], measured = false;
    var measureRun = !(S.anim.on && S.anim.play), runBackend = S.backend;
    function measureResult(result, triangles) {
      if (measured || !measureRun || ticket !== generation) return;
      measured = true;
      trackOpenSCAD(mode === 'preview' ? 'openscad_preview' : 'openscad_render', {
        backend: runBackend, result: result, duration_ms: Math.round(performance.now() - t0), triangle_count: triangles || 0
      });
    }
    return engine({
      files: jobFiles.bind(null, code, mode), libs: libs, fonts: fonts,
      args: [mainFile(), '-o', '/work/out.off', '--backend=' + S.backend].concat(defines(mode)),
      outputs: ['/work/out.off']
    }, function (t, e) { if (ticket === generation) { lines.push(t); engineLine(t, e); } }).then(function (r) {
      if (ticket !== generation) return null;
      if (r.error) { if (r.error !== 'stopped') say('ERROR: ' + r.error, 'osc-err'); return null; }
      var off = r.outputs && r.outputs['/work/out.off'];
      if (off && off.length) return { kind: '3d', off: dec(off), ms: r.ms };
      // résultat 2D : OpenSCAD l'exporte en SVG, affiché comme une plaque fine
      if (lines.some(function (t) { return /not a 3D object/.test(t); })) {
        return engine({ files: jobFiles.bind(null, code, mode), libs: libs, fonts: fonts,
          args: [mainFile(), '-o', '/work/out.svg', '--backend=' + S.backend].concat(defines(mode)),
          outputs: ['/work/out.svg'] }, function () {}).then(function (r2) {
          var svg = r2.outputs && r2.outputs['/work/out.svg'];
          return svg && svg.length ? { kind: '2d', svg: dec(svg), ms: r.ms + r2.ms } : null;
        });
      }
      return null;
    }).then(function (res) {
      if (ticket !== generation) return;
      // pas de géométrie : OpenSCAD vide la vue — on masque l'objet (il revient au prochain résultat)
      if (!res) { measureResult(S.runErr ? 'error' : 'empty'); status('No geometry — see the console.'); hideResult(); return; }
      var built = res.kind === '3d' ? fromOFF(res.off) : fromSVG(res.svg);
      if (!built) { measureResult('empty'); say('WARNING: the design produced no geometry.', 'osc-warn'); status('Empty result'); hideResult(); return; }
      applyResult(built, res.kind === '2d');
      measureResult('success', built.tris);
      var ms = Math.round(performance.now() - t0);
      say(mode === 'preview' ? 'Compile and preview finished.' : 'Rendering finished.', 'osc-info');
      say('Total time: ' + fmtMs(ms) + (res.kind === '2d' ? ' — 2D result shown as a 0.1 mm plate; export it as DXF or SVG.' : ''), 'osc-info');
      status((res.kind === '2d' ? '2D · ' : '') + built.tris + ' triangles · ' + fmtMs(ms) + ' · OpenSCAD ' + VERSION + ' (' + S.backend + ')');
      if (mode === 'preview' && hasModifiers(code)) return ghosts(code, libs, fonts);
      clearGhosts();
    }).catch(function (e) {
      measureResult('error');
      if (ticket === generation) say('ERROR: ' + (e && e.message || e), 'osc-err');
    }).then(function () {
      if (ticket !== generation) return;
      setBusy(false);
      if (S.conGrown && !S.runErr) { setConsole(S.conPref, true); S.conGrown = false; }
      if (S.anim.on && S.anim.play) return scheduleFrame();
      if (S.queued) { var q = S.queued; S.queued = null; run(q); }
    });
  }
  function hideResult() {
    clearGhosts();
    if (S.obj && objs.indexOf(S.obj) >= 0) { S.obj.mesh.visible = false; _camDirty = true; }
  }
  function fmtMs(ms) { return ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(2) + ' s'; }

  // ── Fantômes # (surlignage) et % (arrière-plan), comme l'aperçu F5 d'OpenSCAD ──
  function parseCSG(src) {
    var i = 0, n = src.length;
    function ws() { while (i < n && /\s/.test(src[i])) i++; }
    function node() {
      ws();
      var mods = '';
      while (i < n && '#%!*'.indexOf(src[i]) >= 0) { mods += src[i++]; ws(); }
      var st = i;
      while (i < n && /[A-Za-z0-9_$]/.test(src[i])) i++;
      var name = src.slice(st, i);
      ws();
      if (src[i] !== '(') throw new Error('CSG parse');
      var depth = 0;
      for (; i < n; i++) {
        var c = src[i];
        if (c === '"') { i++; while (i < n && src[i] !== '"') { if (src[i] === '\\') i++; i++; } continue; }
        if (c === '(' || c === '[') depth++;
        else if (c === ')' || c === ']') { depth--; if (depth === 0) { i++; break; } }
      }
      var head = src.slice(st, i);
      ws();
      var kids = null;
      if (src[i] === '{') { i++; kids = []; for (;;) { ws(); if (src[i] === '}') { i++; break; } if (i >= n) break; kids.push(node()); } }
      else if (src[i] === ';') i++;
      return { mods: mods, name: name, head: head, kids: kids };
    }
    var out = [];
    for (;;) { ws(); if (i >= n) break; out.push(node()); }
    return out;
  }
  function ghostSource(tree, kind) {
    function full(nd) { return nd.head + (nd.kids ? '{' + nd.kids.map(full).join('') + '}' : ';'); }
    function emit(nd) {
      if (nd.mods.indexOf(kind) >= 0) return full(nd);
      if (!nd.kids) return '';
      var k = nd.kids.map(emit).filter(Boolean);
      if (!k.length) return '';
      var head = /^(union|difference|intersection|hull|minkowski|render|group|intersection_for)$/.test(nd.name) ? 'group()' : nd.head;
      return head + '{' + k.join('') + '}';
    }
    return tree.map(emit).join('\n');
  }
  function ghosts(code, libs, fonts) {
    var ticket = generation;
    return engine({ files: jobFiles.bind(null, code, 'preview'), libs: libs, fonts: fonts,
      args: [mainFile(), '-o', '/work/out.csg'].concat(defines('preview')), outputs: ['/work/out.csg'] }, function () {})
      .then(function (r) {
        if (ticket !== generation) return;
        var csg = r.outputs && r.outputs['/work/out.csg'];
        if (!csg) return;
        var tree = parseCSG(dec(csg));
        var jobs = ['#', '%'].map(function (kind) {
          var src = ghostSource(tree, kind);
          if (!src.trim()) return Promise.resolve(null);
          return engine({ files: [{ path: '/work/ghost.csg', data: enc(src) }], libs: [], fonts: fonts,
            args: ['/work/ghost.csg', '-o', '/work/g.off', '--backend=' + S.backend], outputs: ['/work/g.off'] }, function () {})
            .then(function (g) { var o = g.outputs && g.outputs['/work/g.off']; return o && o.length ? { kind: kind, built: fromOFF(dec(o)) } : null; });
        });
        return Promise.all(jobs).then(function (list) {
          if (ticket === generation) showGhosts(list);
          else list.forEach(function (it) { if (it) it.built.geo.dispose(); });
        });
      }).catch(function () { /* l'aperçu des fantômes est un plus : jamais bloquant */ });
  }
  function clearGhosts() {
    S.ghosts.forEach(function (g) { if (g.parent) g.parent.remove(g); g.geometry.dispose(); g.material.dispose(); });
    S.ghosts = [];
    if (typeof _camDirty !== 'undefined') _camDirty = true;
  }
  function showGhosts(list) {
    clearGhosts();
    if (!S.obj || typeof scene === 'undefined') return;
    list.forEach(function (it) {
      if (!it || !it.built) return;
      var mat = new THREE.MeshPhongMaterial({ color: it.kind === '#' ? 0xff5555 : 0x9aa0a6, transparent: true,
        opacity: it.kind === '#' ? 0.4 : 0.25, depthWrite: false, side: THREE.DoubleSide });
      var m = new THREE.Mesh(it.built.geo, mat);
      m.raycast = function () {};                 // jamais sélectionnable
      m.renderOrder = 10;
      m.position.copy(offsetOf());
      m.userData.oscadGhost = true;
      scene.add(m); S.ghosts.push(m);
    });
    _camDirty = true;
  }

  // ── Lecture des sorties OpenSCAD (repère Z-up → Y-up de NASSCAD) ──
  function fromOFF(text) {
    var L = text.split('\n').map(function (x) { return x.replace(/#.*/, '').trim(); }).filter(Boolean);
    if (!L.length || !/^[A-Z]*OFF\b/.test(L[0])) return null;
    var head = L[0].split(/\s+/), k = 1, counts;
    if (head.length >= 3) counts = head.slice(1); else counts = L[k++].split(/\s+/);
    var nv = +counts[0], nf = +counts[1];
    var V = new Float32Array(nv * 3);
    for (var i = 0; i < nv; i++) {
      var a = L[k++].split(/\s+/);
      V[3 * i] = +a[0]; V[3 * i + 1] = +a[2]; V[3 * i + 2] = -a[1];     // (x, y, z) → (x, z, -y)
    }
    var idx = [], rgb = [], any = false, alpha = {}, anyAlpha = false;
    for (var f = 0; f < nf && k < L.length; f++) {
      var b = L[k++].split(/\s+/), c = +b[0], col = -1;
      if (b.length >= c + 4) {
        var r = b[c + 1], g = b[c + 2], bl = b[c + 3], fl = /\./.test(r + g + bl);
        col = (Math.round(fl ? r * 255 : +r) << 16) | (Math.round(fl ? g * 255 : +g) << 8) | Math.round(fl ? bl * 255 : +bl);
        any = true;
        // 4e composante = alpha de color(c, a) : l'aperçu d'OpenSCAD l'affiche translucide
        if (b.length >= c + 5) {
          var al = fl ? Math.round(b[c + 4] * 255) : +b[c + 4];
          if (al < 255) { alpha[col] = Math.min(al, alpha[col] == null ? 255 : alpha[col]); anyAlpha = true; }
        }
      }
      if (c === 3) { idx.push(+b[1], +b[2], +b[3]); rgb.push(col); continue; }
      // Project onto the dominant plane before triangulating a possibly concave face.
      var ids = b.slice(1, c + 1).map(Number);
      var normal = [0, 0, 0];
      ids.forEach(function (id, i) {
        var next = ids[(i + 1) % c];
        for (var k = 0; k < 3; k++) {
          var x = (k + 1) % 3, y = (k + 2) % 3;
          normal[k] += (V[3*id+x] - V[3*next+x]) * (V[3*id+y] + V[3*next+y]);
        }
      });
      var abs = normal.map(Math.abs), axis = abs.indexOf(Math.max.apply(null, abs));
      var points = ids.map(function (id) { return new THREE.Vector2(V[3*id+(axis+1)%3], V[3*id+(axis+2)%3]); });
      THREE.ShapeUtils.triangulateShape(points, []).forEach(function (tri) {
        if (normal[axis] < 0) tri.reverse();
        idx.push(ids[tri[0]], ids[tri[1]], ids[tri[2]]); rgb.push(col);
      });
    }
    if (!idx.length) return null;
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(V, 3));
    geo.setIndex(new THREE.BufferAttribute(nv > 65535 ? new Uint32Array(idx) : new Uint16Array(idx), 1));
    // facettes à plat, comme l'affichage d'OpenSCAD (pas de normales lissées entre faces)
    var flat = geo.toNonIndexed(); geo.dispose();
    return { geo: flat, faceRGB: any ? new Int32Array(rgb) : null, alpha: anyAlpha ? alpha : null, tris: idx.length / 3 };
  }
  function svgPaths(svg) {
    var re = /<path[^>]*\sd="([^"]*)"/g, m, d = '';
    while ((m = re.exec(svg))) d += ' ' + m[1];
    return d;
  }
  function fromSVG(svg) {
    var dd = svgPaths(svg);
    if (!dd.trim()) return null;
    var loops = [], cur = null;
    dd.replace(/([ML])\s*([-+\d.eE]+)[,\s]+([-+\d.eE]+)/g, function (_, c, x, y) {
      if (c === 'M') { cur = [new THREE.Vector2(+x, -y)]; loops.push(cur); }
      else if (c === 'L' && cur) cur.push(new THREE.Vector2(+x, -y));
      return '';
    });
    loops = loops.filter(function (l) { return l.length >= 3; });
    if (!loops.length) return null;
    // Après l'inversion de Y, le SVG d'OpenSCAD oriente les contours pleins dans
    // le sens trigonométrique et les trous dans le sens horaire. Deux contours
    // pleins peuvent partager un sommet sans que l'un soit un trou de l'autre.
    function inside(p, poly) {
      var c = false;
      for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        var a = poly[i], b = poly[j];
        if (((a.y > p.y) !== (b.y > p.y)) && (p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x)) c = !c;
      }
      return c;
    }
    function interiorPoint(points) {
      // Couper dans une bande horizontale entre deux ordonnées de sommets.
      // Le milieu d'un intervalle pair de la coupe est strictement intérieur,
      // même pour un trou concave ou tangent au contour extérieur.
      var ys = Array.from(new Set(points.map(function (p) { return p.y; }))).sort(function (a, b) { return a - b; });
      var mid = Math.floor(ys.length / 2), y = ys[mid - 1] + (ys[mid] - ys[mid - 1]) / 2;
      var xs = [];
      for (var i = 0, j = points.length - 1; i < points.length; j = i++) {
        var a = points[j], b = points[i];
        if ((a.y > y) !== (b.y > y)) xs.push(a.x + (b.x - a.x) * ((y - a.y) / (b.y - a.y)));
      }
      xs.sort(function (a, b) { return a - b; });
      var width = 0, x;
      for (var k = 0; k + 1 < xs.length; k += 2) {
        var w = xs[k + 1] - xs[k];
        if (w > width) { width = w; x = xs[k] + w / 2; }
      }
      return width > 0 ? { x: x, y: y } : null;
    }
    var outers = [], holes = [];
    loops.forEach(function (points) {
      var area = THREE.ShapeUtils.area(points);
      if (area > 0) outers.push({ points: points, area: area, shape: new THREE.Shape(points) });
      else if (area < 0) holes.push({ points: points, area: -area });
    });
    // Le plus petit contour englobant est le parent direct. Un îlot situé
    // dans le trou peut contenir le point témoin, mais son aire est moindre.
    outers.sort(function (a, b) { return a.area - b.area; });
    holes.forEach(function (hole) {
      var p = interiorPoint(hole.points);
      var owner = p && outers.find(function (outer) { return outer.area > hole.area && inside(p, outer.points); });
      if (owner) owner.shape.holes.push(new THREE.Path(hole.points));
    });
    var shapes = outers.map(function (outer) { return outer.shape; });
    if (!shapes.length) return null;
    var g = new THREE.ExtrudeGeometry(shapes, { depth: 0.1, bevelEnabled: false, curveSegments: 1 });
    g.rotateX(-Math.PI / 2);                       // plan XY d'OpenSCAD → plan XZ, épaisseur vers +Y
    return { geo: g, faceRGB: null, tris: (g.index ? g.index.count : g.attributes.position.count) / 3 };
  }

  // ════════════════════════════ Objet de la scène ════════════════════════════
  function offsetOf() {
    if (!S.obj || !S.cg) return new THREE.Vector3();
    return S.obj.mesh.position.clone().sub(S.cg);
  }
  function genParams() {
    var gp = { code: S.code, values: JSON.parse(JSON.stringify(S.values)), name: S.name, mainPath: S.mainPath, inferPaths: S.inferPaths, backend: S.backend, version: VERSION,
      sets: JSON.parse(JSON.stringify(S.sets)), setName: S.setName,
      cg: S.cg ? [S.cg.x, S.cg.y, S.cg.z] : null };
    var size = 0, files = S.missingFiles.slice();
    S.files.forEach(function (d, n) { size += d.length; files.push(n); });
    if (S.files.size && size <= MAX_FILES_IN_PROJECT) {
      gp.files = Object.create(null);
      S.files.forEach(function (d, n) { var s = ''; for (var i = 0; i < d.length; i += 8192) s += String.fromCharCode.apply(null, d.subarray(i, i + 8192)); gp.files[n] = btoa(s); });
      if (S.missingFiles.length) gp.fileNames = S.missingFiles.slice();
    } else if (files.length) gp.fileNames = files;
    return gp;
  }
  function applyResult(built, flat) {
    var geo = built.geo;
    var cg = typeof computeCenterOfGravity === 'function' ? computeCenterOfGravity(geo) : (geo.computeBoundingBox(), geo.boundingBox.getCenter(new THREE.Vector3()));
    cg = new THREE.Vector3(cg.x, cg.y, cg.z);
    geo.translate(-cg.x, -cg.y, -cg.z);
    var name = S.name + (flat ? ' (2D)' : '');
    var fc = built.faceRGB && typeof _ioApplyFaceRGB === 'function' ? _ioApplyFaceRGB(geo, built.faceRGB, name, 32, DEFAULT_RGB) : { mats: null, hex: null };
    geo.computeVertexNormals();
    var hex = fc.hex || '#' + DEFAULT_RGB.toString(16);
    var mat = fc.mats || new THREE.MeshPhongMaterial({ color: hex, shininess: 8, specular: 0x1a1a1a, side: THREE.DoubleSide });
    if (built.alpha) (Array.isArray(mat) ? mat : [mat]).forEach(function (m) {
      var al = built.alpha[m.color.getHex()];
      if (al != null) { m.transparent = true; m.opacity = Math.max(0.05, al / 255); m.depthWrite = false; }
    });
    var alive = S.obj && objs.indexOf(S.obj) >= 0;
    if (!alive) {
      if (typeof undoPush === 'function') undoPush('OpenSCAD');
      objCnt++;
      var mesh = new THREE.Mesh(geo, mat); mesh.castShadow = true; scene.add(mesh);
      mesh.position.copy(cg);
      mesh.updateMatrixWorld(true);
      S.obj = { id: objCnt, name: name + '_' + objCnt, type: 'csg', mesh: mesh, color: hex, isHole: false, genType: 'openscad' };
      objs.push(S.obj);
      selObjs = [S.obj];
      S.cg = cg;
      nasLog('OK', 'OpenSCAD: ' + S.obj.name + ' added to the scene');
    } else {
      var off = offsetOf(), m2 = S.obj.mesh;
      var old = m2.material;
      m2.geometry.dispose();
      m2.geometry = geo;
      m2.material = mat;
      (Array.isArray(old) ? old : [old]).forEach(function (x) { if (x && x !== mat) x.dispose(); });
      m2.position.copy(cg).add(off);
      m2.visible = true;
      S.cg = cg;
      S.obj.color = hex;
      S.obj.name = name + '_' + S.obj.id;
      if (typeof _invalidateBbox === 'function') _invalidateBbox(m2);
      m2.updateMatrixWorld(true);
    }
    S.obj._oscadCG = [cg.x, cg.y, cg.z];
    S.obj.genParams = genParams();
    if (typeof updProps === 'function') { updProps(); updOList(); updStats(); }
    _camDirty = true;
  }

  // ════════════════════════════ Customizer ════════════════════════════
  function refreshParams() {
    var request = ++parameterRequest, ticket = generation;
    var code = UI.ed.value, libs = usedLibs(code);
    return engine({ files: jobFiles.bind(null, code), libs: libs, fonts: false,
      args: [mainFile(), '-o', '/work/p.param'], outputs: ['/work/p.param'] }, function () {})
      .then(function (r) {
        if (ticket !== generation || request !== parameterRequest || code !== UI.ed.value) return;
        var p = r.outputs && r.outputs['/work/p.param'];
        var json = null;
        try { json = p ? JSON.parse(dec(p)) : null; } catch (_) {}
        S.params = json && json.parameters && json.parameters.length ? json : null;
        if (S.params) {
          var names = S.params.parameters.map(function (x) { return x.name; });
          Object.keys(S.values).forEach(function (k) { if (names.indexOf(k) < 0) delete S.values[k]; });
          spinSteps(code);
        }
        buildCustomizer();
      });
  }
  // « x = 7.5; // 0.5 » : OpenSCAD en fait une boîte numérique au pas de 0.5, mais le JSON
  // exporté par -o .param ne transmet pas ce pas — on le relit dans le source.
  function spinSteps(code) {
    var re = /^[ \t]*([A-Za-z_$][\w$]*)[ \t]*=[^;\n]*;[ \t]*\/\/[ \t]*([0-9]*\.?[0-9]+)[ \t]*$/gm, m, st = {};
    while ((m = re.exec(code))) st[m[1]] = +m[2];
    S.params.parameters.forEach(function (p) {
      if (p.type === 'number' && p.step == null && p.min == null && !p.options && st[p.name] > 0) p.step = st[p.name];
    });
  }

  // ── Jeux de paramètres (Parameter sets), au format .json d'OpenSCAD ──
  function paramOf(name) {
    if (!S.params) return null;
    for (var i = 0; i < S.params.parameters.length; i++) if (S.params.parameters[i].name === name) return S.params.parameters[i];
    return null;
  }
  function valueOf(p) { return Object.prototype.hasOwnProperty.call(S.values, p.name) ? S.values[p.name] : p.initial; }
  function toSetString(v) {          // OpenSCAD range les valeurs en chaînes : "40", "true", "[1, 2, 3]"
    if (Array.isArray(v)) return '[' + v.map(toSetString).join(', ') + ']';
    return String(v);
  }
  function fromSetString(p, s) {
    s = String(s);
    if (p.type === 'boolean') return s === 'true';
    if (p.type === 'number') {
      if (Array.isArray(p.initial)) { try { var a = JSON.parse(s); if (Array.isArray(a)) return a.map(Number); } catch (_) {} return p.initial; }
      var n = Number(s); return isFinite(n) ? n : p.initial;
    }
    return s;
  }
  function readSets(text) {
    var j = JSON.parse(text);
    if (!j || typeof j.parameterSets !== 'object') throw new Error('no parameterSets');
    return j.parameterSets;
  }
  function applySet(name) {
    S.setName = name || '';
    S.values = {};
    var set = name && S.sets[name];
    if (set && S.params) Object.keys(set).forEach(function (k) { var p = paramOf(k); if (p) S.values[k] = fromSetString(p, set[k]); });
    buildCustomizer(); autoRun();
  }
  function saveSet(name) {
    name = String(name || '').trim();
    if (!name || !S.params) return;
    var set = {};
    S.params.parameters.forEach(function (p) { set[p.name] = toSetString(valueOf(p)); });
    S.sets[name] = set; S.setName = name;
    buildCustomizer(); touchObj();
    say('Parameter set "' + name + '" saved.', 'osc-info');
  }
  function deleteSet(name) {
    if (!name || !S.sets[name]) return;
    delete S.sets[name]; S.setName = '';
    buildCustomizer(); touchObj();
    say('Parameter set "' + name + '" deleted.', 'osc-info');
  }
  function exportSets() {
    var names = Object.keys(S.sets);
    if (!names.length) { say('No parameter sets to save — add one in the Customizer first.', 'osc-warn'); return; }
    var out = { parameterSets: S.sets, fileFormatVersion: '1' };
    download(S.name + '.json', JSON.stringify(out, null, 4), 'application/json');
  }
  function touchObj() { if (S.obj && objs.indexOf(S.obj) >= 0) S.obj.genParams = genParams(); }

  function buildCustomizer() {
    var box = UI.cust;
    box.textContent = '';
    UI.ctl = {};
    if (!S.params) {
      var e = document.createElement('div'); e.className = 'osc-empty';
      e.innerHTML = 'No parameters.<br><br>Variables assigned at the top of the file appear here, as in OpenSCAD:<br><code>width = 40; // [10:1:100]</code>';
      box.appendChild(e); return;
    }
    // barre des jeux de paramètres
    var sel = el('select', { title: 'Parameter set' }, [el('option', { value: '', text: 'design default values' })]);
    Object.keys(S.sets).forEach(function (n) { sel.appendChild(el('option', { value: n, text: n })); });
    sel.value = S.sets[S.setName] ? S.setName : '';
    sel.addEventListener('change', function () { applySet(sel.value); });
    var nm = el('input', { type: 'text', placeholder: 'set name', value: S.setName || '', title: 'Name of the parameter set to save' });
    var add = btn('Save', 'Save the current values as a parameter set (same name = overwrite)', function () { saveSet(nm.value || ('set ' + (Object.keys(S.sets).length + 1))); });
    var del = btn('Delete', 'Delete the selected parameter set', function () { deleteSet(sel.value); });
    nm.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); add.click(); } });
    box.appendChild(el('div', { 'class': 'osc-sets' }, [sel, el('div', { 'class': 'osc-setrow' }, [nm, add, del])]));

    var groups = {}, order = [], global = [];
    S.params.parameters.forEach(function (p) {
      var g = p.group || 'Parameters';
      if (g === 'Global') { global.push(p); return; }
      if (!groups[g]) { groups[g] = []; order.push(g); }
      groups[g].push(p);
    });
    // [Global] : comme dans OpenSCAD, ces paramètres apparaissent dans chaque groupe
    if (!order.length && global.length) { groups.Global = []; order.push('Global'); }
    order.forEach(function (g) {
      var det = document.createElement('details'); det.open = true;
      var sum = document.createElement('summary'); sum.textContent = g; det.appendChild(sum);
      groups[g].concat(global).forEach(function (p) { det.appendChild(paramRow(p)); });
      box.appendChild(det);
    });
    var reset = document.createElement('button'); reset.className = 'vb-btn osc-small'; reset.textContent = 'Reset to defaults';
    reset.title = 'Back to the values written in the design';
    reset.addEventListener('click', function () { S.values = {}; S.setName = ''; buildCustomizer(); autoRun(); });
    box.appendChild(reset);
  }
  function paramRow(p) {
    var row = document.createElement('div'); row.className = 'osc-prm';
    var lab = document.createElement('label'); lab.textContent = p.name.replace(/_/g, ' ');
    lab.title = p.name + (p.caption ? ' — ' + p.caption : '');
    row.appendChild(lab);
    if (p.caption) { var cap = document.createElement('div'); cap.className = 'osc-cap'; cap.textContent = p.caption; row.appendChild(cap); }
    var val = valueOf(p);
    var sync = (UI.ctl[p.name] = UI.ctl[p.name] || []);
    function set(v, from) {
      S.values[p.name] = v;
      sync.forEach(function (f) { if (f !== from) f(v); });      // copies du même paramètre (groupe Global)
      autoRun();
    }
    var ctl, upd;
    if (p.options) {
      ctl = document.createElement('select');
      p.options.forEach(function (o) { var op = document.createElement('option'); op.value = JSON.stringify(o.value); op.textContent = o.name; ctl.appendChild(op); });
      upd = function (v) { ctl.value = JSON.stringify(v); };
      ctl.addEventListener('change', function () { set(JSON.parse(ctl.value), upd); });
    } else if (p.type === 'boolean') {
      ctl = document.createElement('input'); ctl.type = 'checkbox';
      upd = function (v) { ctl.checked = !!v; };
      ctl.addEventListener('change', function () { set(ctl.checked, upd); });
    } else if (p.type === 'number' && Array.isArray(p.initial)) {
      ctl = document.createElement('span'); ctl.className = 'osc-vec';
      var cells = val.map(function (x, i) {
        var n = document.createElement('input'); n.type = 'number';
        if (p.step != null) n.step = p.step; else n.step = 'any';
        if (p.min != null) n.min = p.min; if (p.max != null) n.max = p.max;
        n.addEventListener('change', function () { var arr = valueOf(p).slice(); arr[i] = +n.value; set(arr, upd); });
        ctl.appendChild(n); return n;
      });
      upd = function (v) { cells.forEach(function (n, i) { n.value = v[i]; }); };
    } else if (p.type === 'number') {
      ctl = document.createElement('span'); ctl.className = 'osc-num';
      var num = document.createElement('input'); num.type = 'number';
      num.step = p.step != null ? p.step : 'any';
      var sl = null;
      if (p.min != null && p.max != null) {
        sl = document.createElement('input'); sl.type = 'range'; sl.min = p.min; sl.max = p.max; sl.step = p.step != null ? p.step : 'any';
        num.min = p.min; num.max = p.max;
        sl.addEventListener('input', function () { num.value = sl.value; set(+sl.value, upd); });
        ctl.appendChild(sl);
      }
      num.addEventListener('change', function () { if (sl) sl.value = num.value; set(+num.value, upd); });
      ctl.appendChild(num);
      upd = function (v) { num.value = v; if (sl) sl.value = v; };
    } else {
      ctl = document.createElement('input'); ctl.type = 'text';
      var ml = p.maxLength != null ? p.maxLength : p.max;
      if (ml != null) ctl.maxLength = ml;
      upd = function (v) { ctl.value = v; };
      ctl.addEventListener('change', function () { set(ctl.value, upd); });
    }
    upd(val);
    sync.push(upd);
    row.appendChild(ctl);
    return row;
  }

  // ════════════════════════════ Éditeur ════════════════════════════
  var KW = /^(module|function|if|else|for|let|each|assert|echo|include|use|true|false|undef|intersection_for|PI)$/;
  var BI = /^(cube|sphere|cylinder|polyhedron|square|circle|polygon|text|surface|import|projection|linear_extrude|rotate_extrude|union|difference|intersection|translate|rotate|scale|resize|mirror|multmatrix|color|offset|hull|minkowski|render|children|roof|abs|sign|sin|cos|tan|asin|acos|atan|atan2|floor|round|ceil|ln|log|pow|sqrt|exp|len|min|max|norm|cross|concat|lookup|str|chr|ord|search|version|version_num|parent_module|rands|is_undef|is_bool|is_num|is_string|is_list|is_function|object|has_key|textmetrics|fontmetrics)$/;
  function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function highlight(src) {
    var re = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:\\.|[^"\\\n])*"?)|(\$[A-Za-z_]\w*)|(\b\d+\.?\d*(?:e[-+]?\d+)?\b|\.\d+)|([A-Za-z_]\w*)|([#%!*](?=\s*[A-Za-z_]))/g;
    var out = '', last = 0, m;
    while ((m = re.exec(src))) {
      out += esc(src.slice(last, m.index));
      var t = esc(m[0]);
      if (m[1]) out += '<i class="c">' + t + '</i>';
      else if (m[2]) out += '<i class="s">' + t + '</i>';
      else if (m[3]) out += '<i class="v">' + t + '</i>';
      else if (m[4]) out += '<i class="n">' + t + '</i>';
      else if (m[5]) out += KW.test(m[5]) ? '<i class="k">' + t + '</i>' : BI.test(m[5]) ? '<i class="b">' + t + '</i>' : t;
      else if (m[6]) out += '<i class="m">' + t + '</i>';
      last = re.lastIndex;
    }
    return out + esc(src.slice(last)) + '\n';
  }
  var hlPending = false;
  function syncEditor() {
    if (hlPending) return; hlPending = true;
    requestAnimationFrame(function () {
      hlPending = false;
      var v = UI.ed.value;
      UI.hl.innerHTML = highlight(v);
      var n = v.split('\n').length, g = '';
      for (var i = 1; i <= n; i++) g += i + '\n';
      UI.gut.textContent = g;
      // une erreur a pu marquer une ligne entre la demande et cette image : on remet la marque
      if (marked) markLine(marked);
      syncScroll();
    });
  }
  function syncScroll() { UI.hl.scrollTop = UI.ed.scrollTop; UI.hl.scrollLeft = UI.ed.scrollLeft; UI.gut.scrollTop = UI.ed.scrollTop; }
  function gotoLine(n) {
    var lines = UI.ed.value.split('\n'), pos = 0;
    for (var i = 0; i < n - 1 && i < lines.length; i++) pos += lines[i].length + 1;
    UI.ed.focus();
    UI.ed.setSelectionRange(pos, pos + (lines[n - 1] || '').length);
    var lh = parseFloat(getComputedStyle(UI.ed).lineHeight) || 18;
    UI.ed.scrollTop = Math.max(0, (n - 4) * lh);
    syncScroll();
  }
  var marked = 0;
  function markLine(n) {
    marked = n;
    var lines = UI.gut.textContent.split('\n');
    UI.gut.innerHTML = lines.map(function (x) { return +x === n ? '<b>' + x + '</b>' : x; }).join('\n');
  }
  function clearMarks() { if (marked) { marked = 0; syncEditor(); } }

  function onKey(e) {
    var ed = UI.ed;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(e.shiftKey ? 'render' : 'preview'); return; }
    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) { e.preventDefault(); saveScad(); return; }
    if (globalKey(e)) return;
    var mod = e.ctrlKey || e.metaKey, k = (e.key || '').toLowerCase();
    // raccourcis d'édition d'OpenSCAD : Ctrl+D commenter, Ctrl+Shift+D décommenter, Ctrl+I / Ctrl+Shift+I indenter
    if (mod && !e.altKey && (k === 'd' || k === 'i')) {
      e.preventDefault();
      var a0 = ed.selectionStart, b0 = ed.selectionEnd, w0 = ed.value, s0 = w0.lastIndexOf('\n', a0 - 1) + 1;
      var blk0 = w0.slice(s0, b0);
      var out = k === 'd' ? (e.shiftKey ? blk0.replace(/^([ \t]*)\/\/ ?/gm, '$1') : blk0.replace(/^/gm, '//'))
                          : (e.shiftKey ? blk0.replace(/^( {1,4}|\t)/gm, '') : blk0.replace(/^/gm, '    '));
      ed.setRangeText(out, s0, b0, 'select');
      changed(); return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      var s = ed.selectionStart, en = ed.selectionEnd, v = ed.value;
      if (s === en && !e.shiftKey) { ed.setRangeText('    ', s, en, 'end'); }
      else {
        var ls = v.lastIndexOf('\n', s - 1) + 1, block = v.slice(ls, en);
        var nb = e.shiftKey ? block.replace(/^ {1,4}/gm, '') : block.replace(/^/gm, '    ');
        ed.setRangeText(nb, ls, en, 'select');
      }
      changed(); return;
    }
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      var p = ed.selectionStart, val = ed.value, ls2 = val.lastIndexOf('\n', p - 1) + 1;
      var ind = /^[ \t]*/.exec(val.slice(ls2, p))[0];
      if (/[{(\[]\s*$/.test(val.slice(ls2, p))) ind += '    ';
      ed.setRangeText('\n' + ind, p, ed.selectionEnd, 'end');
      changed(); return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === '/') {        // commenter / décommenter
      e.preventDefault();
      var a = ed.selectionStart, b = ed.selectionEnd, w = ed.value, st = w.lastIndexOf('\n', a - 1) + 1;
      var blk = w.slice(st, b), all = /^(\s*\/\/.*(\n|$))+$/.test(blk);
      ed.setRangeText(all ? blk.replace(/^([ \t]*)\/\/ ?/gm, '$1') : blk.replace(/^/gm, '// '), st, b, 'select');
      changed();
    }
  }
  // touches de fonction d'OpenSCAD : F4 recharger et prévisualiser, F5 aperçu, F6 rendu, F7 export STL
  function globalKey(e) {
    var f = { F4: function () { run('preview'); }, F5: function () { run('preview'); }, F6: function () { run('render'); }, F7: function () { engineExport('stl'); } }[e.key];
    if (!f || e.ctrlKey || e.altKey || e.metaKey) return false;
    e.preventDefault(); f(); return true;
  }
  function changed() {
    syncEditor();
    S.code = UI.ed.value; save();
    clearTimeout(S.paramTimer);
    S.paramTimer = setTimeout(refreshParams, 450);
    autoRun();
  }
  function autoRun() {
    if (!S.auto) return;
    clearTimeout(S.autoTimer);
    S.autoTimer = setTimeout(function () { run('preview'); }, 600);
  }
  function save() { try { localStorage.setItem(STORE, S.code); } catch (_) {} }

  // ════════════════════════════ Fichiers et exports ════════════════════════════
  function download(name, data, mime) {
    var blob = new Blob([data], { type: mime });
    if (typeof _nasSaveWithHandle === 'function') return _nasSaveWithHandle(name, blob, mime);
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }
  function saveScad() { trackOpenSCAD('openscad_export', { file_format: 'scad', result: 'generated' }); download(S.name + '.scad', UI.ed.value, 'text/plain'); }
  // PDF : cette version du moteur est compilée sans le module PDF (cairo). On exporte le SVG
  // d'OpenSCAD et on l'écrit en PDF nous-mêmes : contours à l'échelle 1:1 (mm), centrés sur
  // une page A4 (agrandie si la pièce dépasse), comme l'export PDF d'OpenSCAD.
  function svgToPDF(svg) {
    var loops = [], cur = null;
    svgPaths(svg).replace(/([MLz])\s*([-\d.e+]+)?,?([-\d.e+]+)?/g, function (_, c, x, y) {
      if (c === 'M') { cur = [[+x, +y]]; loops.push(cur); } else if (c === 'L' && cur) cur.push([+x, +y]);
      return '';
    });
    loops = loops.filter(function (l) { return l.length >= 2; });
    if (!loops.length) return null;
    var mn = [1e9, 1e9], mx = [-1e9, -1e9];
    loops.forEach(function (l) { l.forEach(function (q) { for (var k = 0; k < 2; k++) { mn[k] = Math.min(mn[k], q[k]); mx[k] = Math.max(mx[k], q[k]); } }); });
    var PT = 72 / 25.4, w = (mx[0] - mn[0]) * PT, h = (mx[1] - mn[1]) * PT, M = 10 * PT;
    var pw = 595.28, ph = 841.89;
    if (w > h) { pw = 841.89; ph = 595.28; }
    pw = Math.max(pw, w + 2 * M); ph = Math.max(ph, h + 2 * M);
    var ox = (pw - w) / 2, oy = (ph - h) / 2, f = function (v) { return (+v.toFixed(3)).toString(); };
    var ops = ['0.5 w 0 0 0 RG 1 J 1 j'];
    loops.forEach(function (l) {
      l.forEach(function (q, i) {
        // SVG : y vers le bas ; PDF : y vers le haut
        ops.push(f(ox + (q[0] - mn[0]) * PT) + ' ' + f(oy + (mx[1] - q[1]) * PT) + (i ? ' l' : ' m'));
      });
      ops.push('h');
    });
    ops.push('S');
    var stream = ops.join('\n');
    var objsTxt = ['<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + f(pw) + ' ' + f(ph) + '] /Contents 4 0 R /Resources << >> >>',
      '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
      '<< /Producer (NASSCAD - OpenSCAD 2D export) /Title (' + S.name.replace(/[()\\]/g, '') + ') >>'];
    var out = '%PDF-1.4\n', offs = [];
    objsTxt.forEach(function (o, i) { offs.push(out.length); out += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
    var xref = out.length;
    out += 'xref\n0 ' + (objsTxt.length + 1) + '\n0000000000 65535 f \n';
    offs.forEach(function (o) { out += ('0000000000' + o).slice(-10) + ' 00000 n \n'; });
    out += 'trailer\n<< /Size ' + (objsTxt.length + 1) + ' /Root 1 0 R /Info 5 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
    return enc(out);
  }
  function engineExport(ext) {
    if (S.busy) { say('Wait for the current render to finish.', 'osc-warn'); return; }
    var code = UI.ed.value, libs = usedLibs(code);
    var mimes = { stl: 'model/stl', '3mf': 'model/3mf', obj: 'model/obj', wrl: 'model/vrml', pov: 'text/plain', off: 'text/plain', amf: 'application/xml', dxf: 'image/vnd.dxf', svg: 'image/svg+xml', pdf: 'application/pdf', csg: 'text/plain' };
    setBusy(true); clearConsole(); say('Exporting ' + ext.toUpperCase() + ' with OpenSCAD...', 'osc-info');
    var ticket = generation, exportStart = performance.now(), exportBackend = S.backend;
    function measureExport(result, bytes) {
      if (ticket !== generation) return;
      trackOpenSCAD('openscad_export', { backend: exportBackend, file_format: ext, result: result,
        bytes: bytes || 0, duration_ms: Math.round(performance.now() - exportStart) });
    }
    var asPDF = ext === 'pdf', eext = asPDF ? 'svg' : ext;
    var args = [mainFile(), '-o', '/work/out.' + eext, '--backend=' + S.backend].concat(defines('render'));
    if (ext === 'stl') args.push('--export-format=binstl');
    engine({ files: jobFiles.bind(null, code, 'render'), libs: libs, fonts: needFonts(code, libs), args: args, outputs: ['/work/out.' + eext] }, engineLine)
      .then(function (r) {
        if (ticket !== generation) return;
        if (r.error) { measureExport('error'); say('ERROR: ' + r.error, 'osc-err'); return; }
        var d = r.outputs && r.outputs['/work/out.' + eext];
        if (asPDF && d && d.length) d = svgToPDF(dec(d));
        if (d && d.length) { measureExport('generated', d.length); download(S.name + '.' + ext, d, mimes[ext]); say('Exported ' + S.name + '.' + ext + ' (' + d.length + ' bytes)', 'osc-info'); nasLog('OK', 'OpenSCAD export: ' + S.name + '.' + ext); }
        else { measureExport('empty'); say('ERROR: nothing exported — ' + (ext === 'dxf' || ext === 'svg' || ext === 'pdf' ? 'DXF, SVG and PDF need a 2D design.' : 'STL, 3MF, OBJ, OFF, WRL, AMF and POV need a 3D design.'), 'osc-err'); }
      }).then(function () { if (ticket === generation) setBusy(false); });
  }
  function readFile(f) {
    return new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res(new Uint8Array(r.result)); }; r.onerror = rej; r.readAsArrayBuffer(f); });
  }
  function importEntries(list) {
    var paths = new Set();
    return Promise.all(Array.from(list, function (f) {
      var rel = f.webkitRelativePath;
      var name = resolvePath('', rel ? rel.slice(rel.indexOf('/') + 1) : f.name);
      if (!name) throw new Error('Invalid project path: ' + (rel || f.name));
      if (paths.has(name)) throw new Error('Duplicate file "' + name + '". Open the project with Folder to keep its paths.');
      paths.add(name);
      return readFile(f).then(function (data) { return { file: f, path: name, data: data }; });
    }));
  }
  function addEntry(entry) {
    if (/\.json$/i.test(entry.path)) {
      try {
        var sets = readSets(dec(entry.data)), names = Object.keys(sets);
        names.forEach(function (k) { S.sets[k] = sets[k]; });
        say('Loaded ' + names.length + ' parameter set(s) from ' + entry.path + '.', 'osc-info');
        return;
      } catch (_) {}
    }
    S.files.set(entry.path, entry.data);
  }
  function freeMainPath(preferred) {
    var path = preferred;
    for (var i = 1; S.files.has(path); i++) path = preferred.replace(/[^/]+$/, '__nasscad_' + i + '.scad');
    return path;
  }
  function addFiles(list) {
    return Promise.resolve().then(function () { return importEntries(list); }).then(function (entries) {
      entries.forEach(function (entry) {
        var expected = S.missingFiles.filter(function (path) { return path.split('/').pop() === entry.path; });
        if (expected.length > 1) throw new Error('Multiple project files are named "' + entry.path + '". Open the project with Folder to keep its paths.');
        entry.path = expected[0] || resolvePath(S.mainPath, entry.path);
      });
      entries.forEach(addEntry);
      S.missingFiles = S.missingFiles.filter(function (path) { return !S.files.has(path); });
      S.mainPath = freeMainPath(S.mainPath);
      drawFiles(); refreshParams(); autoRun();
    }).catch(importError);
  }
  function importError(error) { say('ERROR: ' + (error.message || error), 'osc-err'); }
  function drawFiles() {
    UI.files.textContent = '';
    S.files.forEach(function (d, n) {
      var c = document.createElement('span'); c.className = 'osc-chip'; c.textContent = n + ' ';
      var x = document.createElement('button'); x.textContent = '×'; x.title = 'Remove ' + n;
      x.addEventListener('click', function () { S.files.delete(n); drawFiles(); autoRun(); });
      c.appendChild(x); UI.files.appendChild(c);
    });
    UI.files.style.display = S.files.size ? '' : 'none';
  }
  function loadCode(code, name, keepSets, path, inferPaths) {
    killWorker();
    var ticket = generation;
    S.mainPath = path || freeMainPath(name + '.scad'); S.inferPaths = !!inferPaths; S.missingFiles = [];
    UI.ed.value = code; S.code = code; S.values = {}; S.name = name || S.name;
    if (!keepSets) { S.sets = {}; S.setName = ''; }
    UI.title.textContent = S.name + '.scad';
    syncEditor(); save(); refreshParams().then(function () { if (ticket === generation) run('preview'); });
  }

  // ════════════════════════════ Animation ════════════════════════════
  function scheduleFrame() {
    if (!S.anim.on || !S.anim.play) return;
    setTimeout(function () {
      if (!S.anim.on || !S.anim.play) return;
      S.anim.frame = (S.anim.frame + 1) % Math.max(1, S.anim.steps);
      S.anim.t = +(S.anim.frame / Math.max(1, S.anim.steps)).toFixed(6);
      UI.animT.value = S.anim.t;
      run(S.lastMode === 'render' ? 'render' : 'preview');
    }, 1000 / Math.max(1, S.anim.fps));
  }

  // ════════════════════════════ Fenêtre ════════════════════════════
  var CSS = [
    '#oscad-win{position:fixed;left:8px;top:34px;width:clamp(620px,53vw,1200px);height:max(380px,48vh);z-index:3000;display:none;min-width:620px;min-height:380px;resize:both;overflow:hidden}',
    '#oscad-win .vb-win{height:100%;display:flex;flex-direction:column;padding:0;box-sizing:border-box}',
    '#oscad-win .osc-bar{display:flex;flex-wrap:wrap;gap:5px;align-items:center;padding:6px 8px;border-bottom:1px solid var(--dklo)}',
    '#oscad-win .osc-bar .vb-btn{font-size:12px;padding:3px 8px}',
    '#oscad-win .osc-sep{width:1px;height:18px;background:var(--dklo);margin:0 3px}',
    '#oscad-win select,#oscad-win input{font-size:12px;background:var(--input-bg);color:var(--fg);border:1px solid var(--dklo);border-radius:3px}',
    '#oscad-win .osc-main{flex:1;display:grid;grid-template-columns:minmax(0,1fr) 240px;min-height:0}',
    '#oscad-win .osc-edwrap{position:relative;display:flex;min-height:0;border-right:1px solid var(--dklo);background:var(--input-bg)}',
    '#oscad-win .osc-gut{margin:0;padding:8px 6px 8px 4px;min-width:34px;text-align:right;color:var(--muted);opacity:.7;overflow:hidden;user-select:none;border-right:1px solid var(--dklo)}',
    '#oscad-win .osc-gut b{color:#fff;background:var(--danger);border-radius:2px;padding:0 2px}',
    '#oscad-win .osc-ed,#oscad-win .osc-hl,#oscad-win .osc-gut{font:13px/1.5 "JetBrains Mono",Consolas,"Courier New",monospace;tab-size:4;white-space:pre}',
    '#oscad-win .osc-area{position:relative;flex:1;min-width:0}',
    '#oscad-win .osc-hl,#oscad-win .osc-ed{position:absolute;inset:0;margin:0;padding:8px;box-sizing:border-box;overflow:auto;border:0}',
    '#oscad-win .osc-hl{pointer-events:none;color:var(--fg)}',
    '#oscad-win .osc-ed{color:transparent;caret-color:var(--fg);background:transparent;resize:none;outline:none}',
    '#oscad-win .osc-ed::selection{background:rgba(66,133,244,.35);color:transparent}',
    '#oscad-win .osc-hl i{font-style:normal}#oscad-win .osc-hl .c{color:#6a9955}#oscad-win .osc-hl .s{color:#ce9178}#oscad-win .osc-hl .n{color:#b5a642}',
    '#oscad-win .osc-hl .k{color:#c586c0;font-weight:600}#oscad-win .osc-hl .b{color:#4fa3e0}#oscad-win .osc-hl .v{color:#e5a03c}#oscad-win .osc-hl .m{color:#ff5555;font-weight:700}',
    '#oscad-win .osc-cust{overflow:auto;padding:6px 8px;font-size:12px}',
    '#oscad-win .osc-cust summary{font-weight:700;color:var(--accent);cursor:pointer;margin:4px 0}',
    '#oscad-win .osc-prm{margin:0 0 8px}#oscad-win .osc-prm label{display:block;font-weight:600;margin-bottom:2px}',
    '#oscad-win .osc-cap{color:var(--muted);font-size:11px;margin-bottom:2px}',
    '#oscad-win .osc-num{display:flex;gap:4px;align-items:center}#oscad-win .osc-num input[type=range]{flex:1;min-width:0}#oscad-win .osc-num input[type=number]{width:62px}',
    '#oscad-win .osc-vec{display:flex;gap:3px}#oscad-win .osc-vec input{width:52px}#oscad-win .osc-prm select,#oscad-win .osc-prm input[type=text]{width:100%;box-sizing:border-box}',
    '#oscad-win .osc-empty{color:var(--muted);font-size:11px;line-height:1.5}#oscad-win .osc-empty code{font-size:11px}',
    '#oscad-win .osc-head{font-size:9px;letter-spacing:2px;color:var(--accent);font-weight:700;margin:2px 0 6px}',
    '#oscad-win .osc-split{flex:none;height:5px;cursor:row-resize;background:var(--dklo);opacity:.45}#oscad-win .osc-split:hover{opacity:1}',
    '#oscad-win .osc-con{height:58px;flex:none;overflow:auto;border-top:1px solid var(--dklo);padding:4px 8px;font:11px/1.45 Consolas,monospace;background:var(--input-bg)}',
    '#oscad-win .osc-l{white-space:pre-wrap;overflow-wrap:anywhere}#oscad-win .osc-info{color:var(--muted)}#oscad-win .osc-echo{color:var(--success)}',
    '#oscad-win .osc-warn{color:var(--warn)}#oscad-win .osc-err{color:var(--danger);font-weight:600}#oscad-win .osc-link{cursor:pointer;text-decoration:underline dotted}',
    '#oscad-win .osc-foot{display:flex;gap:8px;align-items:center;padding:4px 8px;border-top:1px solid var(--dklo);font-size:11px;color:var(--muted)}',
    '#oscad-win .osc-foot .osc-status{flex:1}#oscad-win .osc-foot a{color:var(--accent);cursor:pointer}',
    '#oscad-win .osc-anim{display:none;gap:6px;align-items:center;padding:4px 8px;border-bottom:1px solid var(--dklo);font-size:12px}',
    '#oscad-win .osc-anim input{width:64px}#oscad-win.osc-animating .osc-anim{display:flex}',
    '#oscad-win .osc-files{display:flex;flex-wrap:wrap;gap:4px;padding:4px 8px;border-bottom:1px solid var(--dklo)}',
    '#oscad-win .osc-chip{font-size:11px;background:var(--sel-bg);color:var(--sel-fg);border-radius:10px;padding:1px 4px 1px 8px}',
    '#oscad-win .osc-chip button{border:0;background:transparent;color:inherit;cursor:pointer;font-weight:700}',
    '#oscad-win .osc-spin{display:none;width:12px;height:12px;border:2px solid var(--accent);border-right-color:transparent;border-radius:50%;animation:oscspin .8s linear infinite}',
    '#oscad-win.osc-busy .osc-spin{display:inline-block}@keyframes oscspin{to{transform:rotate(360deg)}}',
    '#oscad-win .osc-small{font-size:11px;margin-top:4px}',
    '#oscad-win .osc-sets{display:flex;flex-direction:column;gap:3px;margin:0 0 8px;padding:0 0 6px;border-bottom:1px solid var(--dklo)}',
    '#oscad-win .osc-sets select{width:100%}#oscad-win .osc-setrow{display:flex;gap:3px}#oscad-win .osc-setrow input{flex:1;min-width:0}',
    '#oscad-win .osc-setrow .vb-btn{font-size:11px;padding:1px 6px}'
  ].join('\n');

  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') e.textContent = attrs[k]; else if (k === 'on') Object.keys(attrs.on).forEach(function (t) { e.addEventListener(t, attrs.on[t]); });
      else e.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) e.appendChild(c); });
    return e;
  }
  function btn(label, title, fn, extra) {
    return el('button', Object.assign({ 'class': 'vb-btn', type: 'button', title: title, text: label, on: { click: fn } }, extra || {}));
  }

  // ════════════════════════ Géométrie de la fenêtre et vue 3D ════════════════════════
  // La taille et la place réglées à la main sont retenues d'une session à l'autre. Premier lancement :
  // large et basse, en haut à gauche — l'éditeur tient la barre d'outils sur une ligne et la scène
  // reste libre en dessous et à droite.
  var GEOM_KEY = 'nasscad.openscad.window.v2',   /* [28/11] v2 : nouvelle disposition par défaut, anciennes positions oubliées */ CON_MIN = 22, CON_DEFAULT = 58;
  function clampN(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function readGeom() {
    try { var g = JSON.parse(localStorage.getItem(GEOM_KEY) || 'null'); if (g && typeof g === 'object') return g; } catch (_) {}
    return S.geom;
  }
  function writeGeom() {
    if (!UI.root || UI.root.style.display === 'none' || !UI.root.offsetWidth) return;
    S.geom = { l: UI.root.offsetLeft, t: UI.root.offsetTop, w: UI.root.offsetWidth, h: UI.root.offsetHeight, c: S.conPref };
    try { localStorage.setItem(GEOM_KEY, JSON.stringify(S.geom)); } catch (_) {}
  }
  function applyGeom() {
    var g = readGeom() || {}, W = innerWidth, H = innerHeight;
    // [28/11] par défaut : ancrée à gauche, toute la hauteur sous la barre de menus et au-dessus
    // de la barre d'état, ~43 % de la largeur — la scène garde la partie droite, l'objet y est centré
    var w = clampN(+g.w || Math.min(1200, Math.round(W * 0.43)), 620, Math.max(620, W - 16));
    var h = clampN(+g.h || (H - 34 - 46), 380, Math.max(380, H - 40));
    UI.root.style.width = w + 'px'; UI.root.style.height = h + 'px';
    UI.root.style.left = clampN(g.l != null ? +g.l : 8, 0, Math.max(0, W - 80)) + 'px';
    UI.root.style.top = clampN(g.t != null ? +g.t : 34, 28, Math.max(28, H - 40)) + 'px';
    S.conPref = g.c != null ? +g.c : CON_DEFAULT;
    setConsole(S.conPref, true);
  }
  // Hauteur de la console, bornée pour laisser au moins ~200 px à la barre d'outils et à l'éditeur
  function setConsole(px, keep) {
    if (!UI.con || !UI.root) return;
    var max = Math.max(CON_MIN, (UI.root.clientHeight || 400) - 200);
    var h = clampN(Math.round(px), CON_MIN, max);
    UI.con.style.height = h + 'px';
    if (!keep) S.conPref = h;
  }
  // Le résultat s'affiche à l'origine de la scène : sans correction il peut tomber sous la fenêtre.
  // Tant qu'elle est ouverte, le centre de la vue passe au centre de la partie de la scène qu'elle ne
  // couvre pas — décalage de projection (camera.setViewOffset) : la caméra, la scène, la sélection
  // et le pointage (Raycaster) restent cohérents, rien d'autre ne bouge.
  var viewRaf = 0;
  function placeView() {
    if (viewRaf) return;
    viewRaf = requestAnimationFrame(function () { viewRaf = 0; applyViewOffset(); });
  }
  function clearViewOffset() {
    if (typeof cam !== 'undefined' && cam && cam.view && cam.view.enabled) { cam.clearViewOffset(); _camDirty = true; }
  }
  function applyViewOffset() {
    if (typeof cam === 'undefined' || !cam || !cam.setViewOffset) return;
    var vp = document.getElementById('vp');
    if (!vp || !UI.root || UI.root.style.display === 'none') { clearViewOffset(); return; }
    var v = vp.getBoundingClientRect(), r = UI.root.getBoundingClientRect(), W = v.width, H = v.height;
    if (W < 50 || H < 50) return;
    var x0 = clampN(r.left - v.left, 0, W), x1 = clampN(r.right - v.left, 0, W);
    var y0 = clampN(r.top - v.top, 0, H), y1 = clampN(r.bottom - v.top, 0, H);
    var aw = (x1 - x0) * (y1 - y0), av = W * H, cx = W / 2, cy = H / 2;
    if (aw > 0 && aw < av * 0.95) {
      // [28/11] centre de la plus grande bande libre (à droite, à gauche, dessous, dessus de la
      // fenêtre) : l'objet tombe entièrement hors de la fenêtre dès l'ouverture — le centre de
      // gravité de la partie libre le laissait à moitié dessous.
      var b = [[x1, 0, W, H], [0, 0, x0, H], [0, y1, W, H], [0, 0, W, y0]].map(function (q) {
        return { q: q, a: Math.max(0, q[2] - q[0]) * Math.max(0, q[3] - q[1]) };
      }).sort(function (p, q) { return q.a - p.a; })[0].q;
      cx = (b[0] + b[2]) / 2; cy = (b[1] + b[3]) / 2;
    }
    var dx = clampN(cx - W / 2, -0.4 * W, 0.4 * W), dy = clampN(cy - H / 2, -0.4 * H, 0.4 * H);
    if (Math.abs(dx) < 2 && Math.abs(dy) < 2) { clearViewOffset(); return; }
    cam.setViewOffset(W, H, -dx, -dy, W, H);
    _camDirty = true;
  }

  function build() {
    if (UI.root) return;
    var st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    var fileIn = el('input', { type: 'file', multiple: '', style: 'display:none' });
    var addIn = el('input', { type: 'file', multiple: '', style: 'display:none' });
    var folderIn = el('input', { type: 'file', webkitdirectory: '', style: 'display:none' });
    function openSelection(input) {
      // comme Fichier > Ouvrir : le .scad, plus son .json de jeux de paramètres et les fichiers qu'il utilise
      var all = Array.from(input.files); input.value = '';
      var main = pickMain(all);
      if (main) openFile(main, all); else if (all.length) say('Choose a .scad file (other files can be selected with it).', 'osc-warn');
    }
    fileIn.addEventListener('change', function () { openSelection(fileIn); });
    folderIn.addEventListener('change', function () { openSelection(folderIn); });
    addIn.addEventListener('change', function () { var all = Array.from(addIn.files); addIn.value = ''; addFiles(all); });

    var ex = el('select', { title: 'Examples — NASSCAD\'s and the official OpenSCAD examples (File > Examples)' }, [el('option', { value: '', text: 'Examples…' })]);
    var g0 = el('optgroup', { label: 'NASSCAD' });
    Object.keys(EXAMPLES).forEach(function (k) { g0.appendChild(el('option', { value: 'n:' + k, text: k })); });
    ex.appendChild(g0);
    Object.keys(OFFICIAL).forEach(function (cat) {
      var g = el('optgroup', { label: 'OpenSCAD — ' + cat });
      OFFICIAL[cat].forEach(function (n) { g.appendChild(el('option', { value: 'o:' + cat + '/' + n, text: n })); });
      ex.appendChild(g);
    });
    ex.addEventListener('change', function () {
      var v = ex.value; ex.value = '';
      if (!v) return;
      var label = v.slice(2).split('/').pop();
      if (UI.ed.value.trim() !== '' && UI.ed.value !== S.loadedExample && !window.confirm('Replace the editor content with the "' + label + '" example?')) return;
      if (v[0] === 'n') { S.files = new Map(); drawFiles(); loadCode(EXAMPLES[label], label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')); S.loadedExample = UI.ed.value; return; }
      var cat = v.slice(2).split('/')[0];
      status('Loading example ' + label + '…');
      loadOfficial(cat, label).then(function (x) {
        S.files = x.files; drawFiles();
        S.sets = x.sets; S.setName = '';
        loadCode(x.code, label, true); S.loadedExample = UI.ed.value;
      }).catch(function (e) { say('ERROR: could not load the example — ' + (e && e.message || e), 'osc-err'); });
    });
    var exp = el('select', { title: 'Export with the OpenSCAD engine' }, [el('option', { value: '', text: 'Export…' })]);
    [['stl', 'STL (binary)'], ['3mf', '3MF (with colours)'], ['obj', 'OBJ'], ['off', 'OFF'], ['wrl', 'WRL (VRML)'], ['amf', 'AMF'], ['pov', 'POV-Ray'], ['dxf', 'DXF (2D)'], ['svg', 'SVG (2D)'], ['pdf', 'PDF (2D)'], ['csg', 'CSG tree'], ['json', 'Parameter sets (.json)'], ['scad', 'Save .scad']].forEach(function (o) { exp.appendChild(el('option', { value: o[0], text: o[1] })); });
    exp.addEventListener('change', function () { var v = exp.value; exp.value = ''; if (v === 'scad') saveScad(); else if (v === 'json') exportSets(); else if (v) engineExport(v); });
    var be = UI.backend = el('select', { title: '3D rendering backend' }, [el('option', { value: 'manifold', text: 'Manifold (fast)' }), el('option', { value: 'cgal', text: 'CGAL' })]);
    be.addEventListener('change', function () { S.backend = be.value; run(S.lastMode); });
    var auto = el('input', { type: 'checkbox', checked: '' });
    auto.addEventListener('change', function () { S.auto = auto.checked; });
    UI.stop = btn('⏹ Stop', 'Stop the running render', function () { killWorker(); setBusy(false); say('Render stopped.', 'osc-warn'); });
    UI.stop.disabled = true;

    var bar = el('div', { 'class': 'osc-bar' }, [
      btn('📂 Open', 'Open a .scad file — select its .json parameter sets and data files with it', function () { fileIn.click(); }),
      btn('Folder', 'Open a project folder with its relative paths', function () { folderIn.click(); }),
      btn('💾 Save', 'Save the design as .scad (Ctrl+S)', saveScad),
      btn('📎 Files', 'Add files used by use<>, include<>, import() or surface()', function () { addIn.click(); }),
      ex, el('span', { 'class': 'osc-sep' }),
      btn('▶ Preview', 'Preview (F5 or Ctrl+Enter) — # and % shown as ghosts', function () { run('preview'); }, { style: 'color:var(--success);font-weight:700' }),
      btn('⬛ Render', 'Render (F6 or Ctrl+Shift+Enter)', function () { run('render'); }),
      UI.stop, el('span', { 'class': 'osc-spin' }), el('span', { 'class': 'osc-sep' }),
      el('label', { title: 'Preview automatically while you type, like OpenSCAD\'s Automatic Reload and Preview', style: 'font-size:12px;display:flex;gap:3px;align-items:center' }, [auto, document.createTextNode('Auto')]),
      btn('⏱ Animate', 'Show the animation bar ($t)', function () { S.anim.on = !S.anim.on; S.anim.play = false; UI.root.classList.toggle('osc-animating', S.anim.on); UI.play.textContent = '▶'; if (!S.anim.on) run('preview'); }),
      be, exp, fileIn, addIn, folderIn
    ]);
    UI.animT = el('input', { type: 'number', min: '0', max: '1', step: '0.01', value: '0' });
    UI.animT.addEventListener('change', function () { S.anim.t = +UI.animT.value; run('preview'); });
    var fps = el('input', { type: 'number', min: '1', max: '60', value: '10' }); fps.addEventListener('change', function () { S.anim.fps = +fps.value || 10; });
    var steps = el('input', { type: 'number', min: '1', max: '1000', value: '20' }); steps.addEventListener('change', function () { S.anim.steps = +steps.value || 20; });
    UI.play = btn('▶', 'Play / pause', function () {
      S.anim.play = !S.anim.play; UI.play.textContent = S.anim.play ? '⏸' : '▶';
      // repart de l'instant affiché (champ Time modifié à la main, ou nombre d'images changé)
      S.anim.frame = Math.round(S.anim.t * Math.max(1, S.anim.steps)) % Math.max(1, S.anim.steps);
      if (S.anim.play && !S.busy) scheduleFrame();
    });
    var anim = el('div', { 'class': 'osc-anim' }, [document.createTextNode('Time $t'), UI.animT, document.createTextNode('FPS'), fps, document.createTextNode('Steps'), steps, UI.play]);
    UI.files = el('div', { 'class': 'osc-files', style: 'display:none' });

    UI.gut = el('pre', { 'class': 'osc-gut' });
    UI.hl = el('pre', { 'class': 'osc-hl', 'aria-hidden': 'true' });
    UI.ed = el('textarea', { 'class': 'osc-ed', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', 'aria-label': 'OpenSCAD code' });
    UI.ed.addEventListener('input', changed);
    UI.ed.addEventListener('scroll', syncScroll);
    UI.ed.addEventListener('keydown', onKey);
    var edwrap = el('div', { 'class': 'osc-edwrap' }, [UI.gut, el('div', { 'class': 'osc-area' }, [UI.hl, UI.ed])]);
    UI.cust = el('div');
    UI.custWrap = el('div', { 'class': 'osc-cust' }, [el('div', { 'class': 'osc-head', text: 'CUSTOMIZER' }), UI.cust]);
    var main = el('div', { 'class': 'osc-main' }, [edwrap, UI.custWrap]);
    UI.con = el('div', { 'class': 'osc-con', role: 'log', 'aria-live': 'polite' });
    // séparateur glissant entre l'éditeur et la console ; double-clic : console réduite / rétablie
    UI.split = el('div', { 'class': 'osc-split', role: 'separator', 'aria-orientation': 'horizontal', title: 'Drag to resize the console — double-click to fold it' });
    UI.split.addEventListener('mousedown', function (e) {
      var y0 = e.clientY, h0 = UI.con.offsetHeight;
      e.preventDefault();
      function mv(ev) { setConsole(h0 - (ev.clientY - y0)); S.conGrown = false; }
      function up() { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); writeGeom(); }
      document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
    });
    UI.split.addEventListener('dblclick', function () {
      if (UI.con.offsetHeight > CON_MIN + 4) { S.conFolded = UI.con.offsetHeight; setConsole(CON_MIN); }
      else setConsole(S.conFolded > CON_MIN + 4 ? S.conFolded : CON_DEFAULT);
      S.conGrown = false; writeGeom();
    });
    UI.status = el('span', { 'class': 'osc-status', text: 'OpenSCAD ' + VERSION + ' · F5 preview · F6 render' });
    var js = el('a', { title: 'NASSCAD\'s JavaScript console', text: 'JavaScript (NassScript)' });
    js.addEventListener('click', function () { if (typeof showScriptEditor === 'function') showScriptEditor(); });
    var foot = el('div', { 'class': 'osc-foot' }, [UI.status, js]);

    UI.title = el('span', { text: 'untitled.scad' });
    var tbar = el('div', { 'class': 'vb-tbar', 'data-drag': 'oscad-win' }, [
      el('span', {}, [document.createTextNode('⬡ OpenSCAD — '), UI.title]),
      el('div', { 'class': 'vb-tbar-btns' }, [el('button', { 'class': 'vb-tbtn', type: 'button', 'aria-label': 'Close OpenSCAD', text: '✕', on: { click: close } })])
    ]);
    UI.root = el('div', { id: 'oscad-win', role: 'dialog', 'aria-label': 'OpenSCAD' }, [el('div', { 'class': 'vb-win' }, [tbar, bar, anim, UI.files, main, UI.split, UI.con, foot])]);
    document.body.appendChild(UI.root);
    // déplacement par la barre de titre, comme les autres fenêtres
    var d = false, ox = 0, oy = 0;
    tbar.addEventListener('mousedown', function (e) { if (e.target.closest('.vb-tbtn')) return; d = true; ox = e.clientX - UI.root.offsetLeft; oy = e.clientY - UI.root.offsetTop; e.preventDefault(); });
    document.addEventListener('mouseup', function () { if (d) { d = false; writeGeom(); /* [28/11] déplacer la fenêtre ne bouge plus le plan */ } });
    // redimensionnement (poignée en bas à droite) : mémorisé, console bornée, vue recentrée
    if (typeof ResizeObserver === 'function') {
      var geomTimer = 0;
      new ResizeObserver(function () {
        if (UI.root.style.display === 'none' || !UI.root.offsetWidth) return;
        setConsole(UI.con.offsetHeight, true);
        clearTimeout(geomTimer); geomTimer = setTimeout(writeGeom, 300);
        // [28/11] plus de recentrage pendant le redimensionnement : le plan restait à suivre la
        // poignée. La vue est placée à l'ouverture, au déplacement de la fenêtre et au resize du navigateur.
      }).observe(UI.root);
    }
    window.addEventListener('resize', placeView);
    document.addEventListener('mousemove', function (e) { if (!d) return; UI.root.style.left = Math.max(0, Math.min(innerWidth - 80, e.clientX - ox)) + 'px'; UI.root.style.top = Math.max(28, Math.min(innerHeight - 40, e.clientY - oy)) + 'px'; });
    // les raccourcis F5 / F6 marchent aussi hors de l'éditeur tant que la fenêtre est ouverte
    // Les touches tapées dans la fenêtre OpenSCAD ne vont jamais aux raccourcis de la scène :
    // sans cela, Retour arrière ou Suppr effaceraient l'objet choisi, Ctrl+D le dupliquerait…
    UI.root.addEventListener('keydown', function (e) { if (e.target !== UI.ed) globalKey(e); e.stopPropagation(); });
    // F4–F7 marchent aussi depuis la vue 3D tant que la fenêtre est ouverte (sinon F5 rechargerait la page)
    document.addEventListener('keydown', function (e) {
      if (UI.root.style.display === 'none' || UI.root.contains(e.target)) return;
      if (/^F[4-7]$/.test(e.key) && !(e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))) globalKey(e);
    }, true);
  }

  // Tant que la fenêtre est ouverte, Tools, Objects et Properties / CSG sont repliés (barre de titre
  // seule, « _ » pour les rouvrir) ; à la fermeture chacun reprend l'état qu'il avait avant.
  var PANELS = ['tbx', 'opn', 'ppn'], folded = {};
  function foldPanels(fold) {
    PANELS.forEach(function (id) {
      var p = document.getElementById(id), b = p && p.querySelector('.vb-body');
      if (!b) return;
      var extras = [];
      for (var i = 0; i < p.children.length; i++) {
        var k = p.children[i];
        if (k === b || k.classList.contains('vb-tbar')) continue;
        extras.push(k);
      }
      if (fold) {
        if (!(id in folded)) {
          folded[id] = b.classList.contains('hid');
          b.classList.add('hid');
          extras.forEach(function (k) { k.classList.add('hid'); });
        }
      } else if (id in folded) {
        b.classList.toggle('hid', folded[id]);
        extras.forEach(function (k) { k.classList.toggle('hid', folded[id]); });
        delete folded[id];
      }
    });
  }
  // La conception est-elle déjà dans la scène ? (fenêtre rouverte : on ne rend pas un doublon)
  function designInScene(code) {
    return objs.some(function (o) { return o && o.genType === 'openscad' && o.genParams && o.genParams.code === code; });
  }
  // quiet : n'affiche pas le rendu d'ouverture (Ouvrir un fichier charge aussitôt un autre code)
  function open(obj, quiet) {
    build();
    var shown = UI.root.style.display === 'block';
    UI.root.style.display = 'block';
    if (!shown) { applyGeom(); foldPanels(true); }
    placeView();
    if (obj && obj.genType === 'openscad' && obj.genParams) {
      killWorker();
      var ticket = generation;
      var gp = obj.genParams;
      S.obj = obj;
      var c0 = obj._oscadCG || gp.cg;
      S.cg = c0 ? new THREE.Vector3(c0[0], c0[1], c0[2]) : obj.mesh.position.clone();
      S.values = gp.values || {}; S.name = gp.name || 'untitled'; S.inferPaths = gp.inferPaths !== false; S.backend = gp.backend || 'manifold';
      S.sets = gp.sets || {}; S.setName = gp.setName || '';
      if (UI.backend) UI.backend.value = S.backend;
      S.files = new Map();
      if (gp.files) Object.keys(gp.files).forEach(function (n) { var b = atob(gp.files[n]), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); var path = resolvePath('', n); if (path) S.files.set(path, u); });
      S.mainPath = freeMainPath(resolvePath('', gp.mainPath || (S.name + '.scad')) || 'main.scad');
      S.missingFiles = (gp.fileNames || []).map(function (name) { return resolvePath('', name); }).filter(Boolean);
      if (gp.fileNames && gp.fileNames.length) say('Add again the files this design uses: ' + gp.fileNames.join(', '), 'osc-warn');
      if (typeof undoPush === 'function') undoPush('edit OpenSCAD');
      UI.ed.value = gp.code || ''; S.code = UI.ed.value;
      UI.title.textContent = S.name + '.scad';
      drawFiles(); syncEditor(); refreshParams().then(function () { if (ticket === generation) run('preview'); });
    } else if (!shown) {
      var first = !UI.ed.value;
      if (first) {
        var saved = null; try { saved = localStorage.getItem(STORE); } catch (_) {}
        UI.ed.value = saved || EXAMPLES['Flange']; S.code = UI.ed.value;
        syncEditor();
      }
      S.obj = null;          // une nouvelle conception crée un nouvel objet au premier rendu
      // Rendu dès l'ouverture quand Auto est coché (comme l'Automatic Reload and Preview d'OpenSCAD),
      // sauf si cette conception est déjà dans la scène
      var ready = first ? refreshParams() : Promise.resolve();
      if (!quiet && S.auto && UI.ed.value.trim() && !designInScene(UI.ed.value)) ready.then(function () { run('preview'); });
    }
    UI.ed.focus();
    trackOpenSCAD('openscad_open', { edit: !!obj });
  }
  function close() {
    if (!UI.root) return;
    UI.root.style.display = 'none';
    clearViewOffset();
    foldPanels(false);
    S.anim.play = false;
    if (S.obj && objs.indexOf(S.obj) >= 0 && !S.obj.mesh.visible) { S.obj.mesh.visible = true; _camDirty = true; }
    clearGhosts();
  }
  function pickMain(list) { return list.filter(function (f) { return /\.scad$/i.test(f.name); })[0] || null; }
  function openFile(file, extras) {
    killWorker();
    var ticket = generation;
    open(null, true);
    var all = [file].concat(Array.from(extras || []).filter(function (f) { return f !== file; }));
    return Promise.resolve().then(function () { return importEntries(all); }).then(function (entries) {
      if (ticket !== generation) return;
      var scad = entries.filter(function (e) { return /\.scad$/i.test(e.path); });
      if (!scad.length) throw new Error('Choose a .scad file.');
      var flat = !all.some(function (f) { return !!f.webkitRelativePath; });
      var used = new Set();
      scad.forEach(function (entry) {
        fileRefs(dec(entry.data)).forEach(function (ref) {
          var dest = resolvePath(entry.path, ref);
          if (dest) used.add(flat ? dest.split('/').pop() : dest);
        });
      });
      var roots = scad.filter(function (e) { return !used.has(e.path); });
      if (!roots.length) roots = scad;
      // La sélection de fichiers conserve la préférence de l'appelant. Le sélecteur
      // de dossier n'a pas de premier fichier choisi : privilégier la racine, puis main.
      if (!flat) roots.sort(function (a, b) {
        return a.path.split('/').length - b.path.split('/').length ||
          Number(!/(^|\/)main\.scad$/i.test(a.path)) - Number(!/(^|\/)main\.scad$/i.test(b.path)) || a.path.localeCompare(b.path);
      });
      var main = roots[0];
      S.files = new Map(); S.sets = {}; S.setName = '';
      entries.forEach(function (e) { if (e !== main) addEntry(e); });
      drawFiles(); S.obj = null;
      loadCode(dec(main.data), main.path.split('/').pop().replace(/\.scad$/i, ''), true, main.path, flat);
    }).catch(importError);
  }

  window.NASSOpenSCAD = { examples: EXAMPLES, open: open, close: close, openFile: openFile, run: run, version: VERSION, _parseCSG: parseCSG, _ghostSource: ghostSource, _fromOFF: fromOFF, _state: S };
})();
