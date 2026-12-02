
const { app, BrowserWindow, ipcMain, dialog, shell, session, protocol, Menu } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const v8 = require('node:v8');
const crypto=require('node:crypto');
const selectedStepFiles=new Map();
let closeApproved=false;
const { MedusaPipe } = require('./medusa-pipe.cjs');
// [20/11] Titre des boites natives (confirm/alert) = 'NASSCAD' au lieu du nom npm du paquet.
// Dossier de donnees : %APPDATA%\NASSCAD au lieu de %APPDATA%\nasscad-ui-test (nom npm du paquet).
// Migration au premier lancement par renommage (meme volume : atomique, rien n'est copie ni supprime) :
// reglages, localStorage et recuperation suivent. Un dossier NASSCAD existant sans marqueur (ancienne
// version) est mis de cote en NASSCAD.old-<date>. Si un renommage echoue (fichiers verrouilles par une
// instance encore ouverte), on garde l'ancien dossier pour cette session et on reessaie au lancement suivant.
// [userdata-begin]
const USERDATA_MARK='.nasscad-userdata';
function resolveUserData(legacy, target, f=fs){
  const notes=[];
  const isDir=d=>{try{return f.statSync(d).isDirectory();}catch{return false;}};
  const ours=d=>{try{f.statSync(path.join(d,USERDATA_MARK));return true;}catch{return false;}};
  const mark=d=>{try{f.mkdirSync(d,{recursive:true});f.writeFileSync(path.join(d,USERDATA_MARK),'NASSCAD user data\n');}catch{}};
  // un ancien dossier reste vide (recree par une ancienne version) : on le retire, rmdir refuse tout dossier non vide
  const dropEmpty=d=>{try{if(f.readdirSync(d).length===0){f.rmdirSync(d);notes.push('user data: removed empty '+d);}}catch{}};
  if(ours(target)){ if(path.resolve(legacy).toLowerCase()!==path.resolve(target).toLowerCase()) dropEmpty(legacy); return {dir:target,notes}; }
  const same=path.resolve(legacy).toLowerCase()===path.resolve(target).toLowerCase();
  if(!same && isDir(legacy)){
    mark(legacy); // le marqueur suit le dossier : une instance concurrente reconnaitra le dossier migre
    if(isDir(target)){
      const aside=target+'.old-'+new Date().toISOString().replace(/[-:]/g,'').slice(0,15);
      try{f.renameSync(target,aside);notes.push('user data: existing '+target+' moved aside to '+aside);}
      catch(e){
        if(ours(target)) return {dir:target,notes};
        notes.push('user data: cannot move '+target+' aside ('+(e.code||e.message)+'), keeping '+legacy);
        return {dir:legacy,notes};
      }
    }
    try{f.renameSync(legacy,target);notes.push('user data: migrated '+legacy+' -> '+target);return {dir:target,notes};}
    catch(e){
      if(ours(target)) return {dir:target,notes};
      notes.push('user data: migration deferred ('+(e.code||e.message)+'), keeping '+legacy);
      return {dir:legacy,notes};
    }
  }
  mark(target);
  return {dir:target,notes};
}
// [userdata-end]
// Ancien chemin calcule sans app.getPath('userData'), qui creerait le dossier s'il n'existe pas.
const legacyUserData=path.join(app.getPath('appData'),app.getName());
app.setName('NASSCAD');
const userDataInfo=resolveUserData(legacyUserData, path.join(app.getPath('appData'),'NASSCAD'));
app.setPath('userData', userDataInfo.dir);
protocol.registerSchemesAsPrivileged([{ scheme: 'nasscad', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
const root = path.resolve(__dirname, '..');
const assets = app.isPackaged ? path.join(process.resourcesPath, 'nasscad') : path.resolve(root, '..');
const engineDir = app.isPackaged ? path.join(process.resourcesPath, 'medusa') : path.resolve(root, '..', 'Medusa_Engine_MSVC_3.1');
let win, supervisor, enginePID, origin, quitting = false, cleaned = false;
let engine, engineInfo;
let stopOpenSCAD=null; // arret du moteur OpenSCAD (processus natif openscad.exe), appele par cleanup()
// [20/11] Journal de demarrage/fermeture (userData/quit-trace.log, ecriture synchrone : il survit a
// un blocage). Sert a verifier qu'aucun processus NASSCAD ne reste en memoire apres fermeture.
let traceFile=null;
function trace(msg){
  try{
    if(!traceFile){traceFile=path.join(app.getPath('userData'),'quit-trace.log');
      try{if(fs.statSync(traceFile).size>262144)fs.writeFileSync(traceFile,'');}catch{}}
    fs.appendFileSync(traceFile,new Date().toISOString()+' pid '+process.pid+' '+msg+'\n');
  }catch{}
}
for(const n of userDataInfo.notes) trace(n);
const activeRequests = new Map();
const allowedWrites = new Set();
const mime = { '.htm': 'text/html; charset=utf-8', '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm',
  '.png': 'image/png', '.ico': 'image/x-icon', '.pdf': 'application/pdf',
  '.css': 'text/css; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
  '.zip': 'application/zip', '.json': 'application/json; charset=utf-8' };   // [20/11] polices et bibliothèques OpenSCAD
async function startMedusa() {
  const enginePath = path.join(engineDir, app.isPackaged ? 'Medusa_Internal.exe' : 'Nasscad_Medusa_Engine_3.1.exe');
  if (!fs.existsSync(enginePath)) throw new Error('Medusa engine not found: ' + enginePath);
  engine = new MedusaPipe(process.execPath, path.join(__dirname,'supervisor.cjs'), enginePath, app.getPath('userData'));
  supervisor = engine.child;
  const chunks=[];
  const ready=new Promise((resolve,reject)=> {
    engine.request('GET','/ping',null,{onData:bytes=>chunks.push(Buffer.from(bytes)),onEnd:()=>{
      try { engineInfo=JSON.parse(Buffer.concat(chunks).toString());resolve(); } catch(error) {reject(error);}
    },onError:message=>reject(new Error(String(message)))}).catch(reject);
  });
  await Promise.race([ready, new Promise((_,reject)=>{const t=setTimeout(()=>reject(new Error('Medusa did not start within 30 seconds.')),30000);ready.finally(()=>clearTimeout(t)).catch(()=>{});})]);
  enginePID = engine.pid;
}
async function serveAssets() {
  origin = 'nasscad://app';
  protocol.handle('nasscad', async request => {
    try {
      const url = new URL(request.url), name = decodeURIComponent(url.pathname).slice(1);
      if(url.host!=='app' || !name || path.basename(name)!==name || !mime[path.extname(name).toLowerCase()]) return new Response(null,{status:404});
      const bytes=await fs.promises.readFile(path.join(assets,name));
      return new Response(request.method==='HEAD'?null:bytes,{headers:{'Content-Type':mime[path.extname(name).toLowerCase()], 'Content-Security-Policy':"default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' data: blob: ws://127.0.0.1:*; worker-src 'self' blob: data:; object-src 'none'; base-uri 'self'",'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'credentialless'}});
    } catch { return new Response(null,{status:404}); }
  });
}
function trusted(event) {
  if (!win || event.sender !== win.webContents ||
      !event.senderFrame?.url.startsWith(origin + '/')) throw new Error('IPC source denied');
}
function registerIPC() {
  ipcMain.handle('nasscad:prepare-step-file',async(event,selected,size,modified)=>{
    trusted(event);if(typeof selected!=='string' || !/\.(stp|step|p21)$/i.test(selected))throw new Error('Select a STEP file.');
    const stat=await fs.promises.stat(selected);if(!stat.isFile() || stat.size!==size || Math.abs(stat.mtimeMs-modified)>2)throw new Error('Source file changed. Select it again.');
    const hash=crypto.createHash('sha256');for await(const chunk of fs.createReadStream(selected,{highWaterMark:1048576}))hash.update(chunk);
    const handle=await fs.promises.open(selected,'r'),head=Buffer.alloc(Math.min(4096,stat.size));try{await handle.read(head,0,head.length,0)}finally{await handle.close()}
    const token=crypto.randomUUID();selectedStepFiles.set(token,{path:selected,size:stat.size,mtime:stat.mtimeMs});
    if(selectedStepFiles.size>128)selectedStepFiles.delete(selectedStepFiles.keys().next().value);
    return {nasscadFileToken:token,byteLength:stat.size,hashHex:hash.digest('hex'),head:new Uint8Array(head)};
  });
  const recoveryPath=path.join(app.getPath('userData'),'project-recovery.bin');
  let recoveryWrites=Promise.resolve();
  ipcMain.handle('nasscad:confirm-unsaved', async event => {trusted(event);return (await dialog.showMessageBox(win,{type:'warning',title:'Unsaved changes',message:'Save changes to your project?',detail:'Your current work will be replaced or closed.',buttons:['Save As','Discard','Cancel'],defaultId:0,cancelId:2,noLink:true})).response;});
  ipcMain.handle('nasscad:recovery-save', (event,data) => {trusted(event);recoveryWrites=recoveryWrites.catch(()=>{}).then(async()=>{const tmp=recoveryPath+'.tmp';await fs.promises.writeFile(tmp,v8.serialize(data));await fs.promises.rename(tmp,recoveryPath);});return recoveryWrites.then(()=>true);});
  ipcMain.handle('nasscad:recovery-read', async event => {trusted(event);try{return v8.deserialize(await fs.promises.readFile(recoveryPath))}catch(error){if(error.code==='ENOENT')return null;throw error;}});
  ipcMain.handle('nasscad:recovery-clear', event => {trusted(event);recoveryWrites=recoveryWrites.catch(()=>{}).then(()=>fs.promises.unlink(recoveryPath).catch(error=>{if(error.code!=='ENOENT')throw error}));return recoveryWrites;});
  ipcMain.on('nasscad:close-approved', event=>{trusted(event);closeApproved=true;trace('close approved by the page');armQuitWatchdog('window closed by the user');win.close();});
  const { OpenSCADNative } = require('./openscad-native.cjs');
  const openscad = new OpenSCADNative({
    executable: path.join(app.isPackaged ? process.resourcesPath : root, 'openscad-native', 'openscad.exe'),
    assets,
    tempDirectory: app.getPath('temp')
  });
  ipcMain.handle('nasscad:openscad-run', (event, job) => {
    trusted(event);
    if (!job || typeof job.id !== 'number' || !Array.isArray(job.args)) throw new Error('Bad OpenSCAD job');
    return openscad.run(job, (line, err) => {
      if (!event.sender.isDestroyed()) event.sender.send('nasscad:openscad-line', job.id, line, err);
    });
  });
  ipcMain.on('nasscad:openscad-stop', event => { trusted(event); openscad.stop(); });
  stopOpenSCAD = () => openscad.stop();
  app.on('will-quit', () => { openscad.stop(); });

  ipcMain.handle('nasscad:downloads', event => { trusted(event); return app.getPath('downloads'); });
  ipcMain.handle('nasscad:save-dialog', async (event, options = {}) => {
    trusted(event);
    const suggested = typeof options.defaultPath === 'string' ? options.defaultPath : 'nasscad-project.json';
    const result = await dialog.showSaveDialog(win, {
      defaultPath: path.isAbsolute(suggested) ? suggested : path.join(app.getPath('documents'), path.basename(suggested)),
      title: 'Save As', buttonLabel: 'Save', filters: options.filters, properties: ['createDirectory', 'showOverwriteConfirmation']
    });
    if (result.canceled || !result.filePath) return null;
    allowedWrites.add(path.resolve(result.filePath));
    return result.filePath;
  });
  ipcMain.handle('nasscad:write', async (event, filePath, data) => {
    trusted(event);
    try {
      if (typeof filePath !== 'string' || !allowedWrites.has(path.resolve(filePath))) {
        throw new Error('Choose a destination in the Save As dialog.');
      }
      let bytes;
      if (typeof data === 'string') bytes = Buffer.from(data, 'utf8');
      else if (data instanceof ArrayBuffer) bytes = Buffer.from(data);
      else if (ArrayBuffer.isView(data)) bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
      else throw new Error('Unsupported data format.');
      const tempPath = filePath + '.nasscad-' + process.pid + '-' + Date.now() + '.tmp';
      try {
        const handle = await fs.promises.open(tempPath, 'wx');
        try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
        await fs.promises.rename(tempPath, filePath);
      } finally { await fs.promises.unlink(tempPath).catch(()=>{}); }
      allowedWrites.delete(path.resolve(filePath));
      return { ok: true };
    } catch (error) { return { ok: false, error: error.message }; }
  });
  ipcMain.handle('nasscad:medusa-status', event => {
    trusted(event); return { running: !engine.error, pid: engine.pid, engine: engineInfo, error: engine.error, transport: 'internal pipe' };
  });
  ipcMain.handle('nasscad:medusa-log', (event,force=false) => { trusted(event); return force ? engine.refreshLog() : engine.log; });
  ipcMain.handle('nasscad:medusa-request', async (event,id,method,route,body) => {
    trusted(event);
    if (!Number.isSafeInteger(id) || activeRequests.has(id) || !['GET','POST','OPTIONS'].includes(method) || !/^\/(ping|log|step|ifc|stepstream|stepexport|stepheld|stepload|csg|csgtree|smooth|repair|measure)(\?|$)/.test(route)) throw new Error('Invalid Medusa request.');
    const job = { canceled: false, id }; activeRequests.set(id,job);
    let payload=body;
    if(body?.nasscadFileToken){
      if(method!=='POST'||!/^\/(step|stepstream|stepload)(\?|$)/.test(route))throw new Error('File transport is restricted to STEP routes.');
      const source=selectedStepFiles.get(body.nasscadFileToken);if(!source)throw new Error('Selected source file has expired.');
      const stat=await fs.promises.stat(source.path);if(stat.size!==source.size || stat.mtimeMs!==source.mtime)throw new Error('Source file changed during import.');
      payload={filePath:source.path,size:source.size};
    }
    return engine.request(method,route,payload,{id,
      onData: bytes => job.canceled ? undefined : new Promise(resolve => {
        job.resume=()=>{clearTimeout(job.ackTimer);resolve()};
        job.ackTimer=setTimeout(()=>{ if(!job.canceled && !event.sender.isDestroyed())event.sender.send('nasscad:medusa-frame',id,{error:'Response was not consumed for 30 seconds.'});job.canceled=true;job.resume?.(); },30000);
        if (event.sender.isDestroyed()) { job.canceled=true;resolve();return; }
        event.sender.send('nasscad:medusa-frame',id,{bytes});
      }),
      onEnd: () => { activeRequests.delete(id); if(!job.canceled && !event.sender.isDestroyed()) event.sender.send('nasscad:medusa-frame',id,{end:true}); },
      onError: error => { const deliver=!job.canceled;job.canceled=true;job.resume?.();activeRequests.delete(id); if(deliver && !event.sender.isDestroyed()) event.sender.send('nasscad:medusa-frame',id,{error:String(error)}); }
    });
  });
  ipcMain.on('nasscad:medusa-ack', (event,id) => { if (!win || event.sender!==win.webContents) return; trusted(event); const job=activeRequests.get(id); const resume=job?.resume; if(job)job.resume=null;resume?.(); });
  ipcMain.on('nasscad:medusa-cancel', (event,id) => { trusted(event); const job=activeRequests.get(id);if(job){job.canceled=true;job.resume?.();activeRequests.delete(id);engine.cancel(id);} });

}
async function cleanup() {
  if (cleaned) return;
  cleaned = true;
  trace('cleanup: start');
  if (stopOpenSCAD) { trace('cleanup: stopping OpenSCAD'); await Promise.race([stopOpenSCAD(), new Promise(r=>setTimeout(r,3000))]); trace('cleanup: OpenSCAD stopped'); }
  if(engine)engine.stopping=true;
  for (const job of activeRequests.values()) { job.canceled=true;job.resume?.(); }
  supervisor=engine?.child;enginePID=engine?.pid;
  if (supervisor && supervisor.exitCode === null) {
    trace('cleanup: waiting for MEDUSA supervisor pid '+supervisor.pid+' (engine '+enginePID+')');
    await new Promise(resolve => {
      const timer = setTimeout(() => {
        trace('cleanup: MEDUSA did not stop within 7 s, taskkill');
        if (enginePID) {
          const killer = spawn('taskkill.exe', ['/PID', String(enginePID), '/T', '/F'],
            { windowsHide: true, stdio: 'ignore' });
          killer.once('exit', resolve); killer.once('error', resolve);
        } else resolve();
      }, 7000);
      supervisor.once('exit', () => { clearTimeout(timer); trace('cleanup: MEDUSA supervisor exited'); resolve(); });
      supervisor.stdin.end();
    });
  }
  for (const job of activeRequests.values()) { job.canceled=true;job.resume?.(); }
  trace('cleanup: done');
}
// Filet de securite : une fois la fermeture lancee, le processus DOIT disparaitre. Si un
// element (thread, moteur, fenetre) le retient, on force la sortie au bout de 15 s.
let quitWatchdog=null, windowGone=false;
function armQuitWatchdog(reason){
  if(quitWatchdog)return;
  trace('quit requested ('+reason+')');
  quitWatchdog=setTimeout(()=>{
    trace('watchdog: still alive 15 s after quit, forcing exit');
    try{ if(engine?.pid) spawn('taskkill.exe',['/PID',String(engine.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'}); }catch{}
    app.exit(0);
    setTimeout(()=>{ trace('watchdog: app.exit did not end the process, killing it'); process.kill(process.pid,'SIGKILL'); },3000).unref();
  },15000);
  quitWatchdog.unref();
}
// Instance unique. Si une instance precedente est encore en train de se fermer, elle recoit
// 'second-instance' et se termine (voir plus bas) : on retente donc le verrou quelques fois
// avant d'abandonner, pour que ce lancement ouvre bien une fenetre.
function startApp() {
  trace('start, NASSCAD '+app.getVersion()+', Electron '+process.versions.electron+', '+process.execPath);
  app.on('second-instance', () => {
    if (win && !win.isDestroyed()) { trace('second-instance: focusing the existing window'); if (win.isMinimized()) win.restore(); win.show(); win.focus(); return; }
    // Encore en demarrage (fenetre pas encore creee) : elle va s'afficher, rien a faire.
    if (!windowGone && !quitWatchdog) { trace('second-instance received while starting'); return; }
    // Fenetre fermee : instance en cours de fermeture (ou bloquee). Elle ne doit pas confisquer
    // le lancement : on la termine tout de suite, le lancement suivant ouvrira une fenetre neuve.
    trace('second-instance received after the window was closed, exiting now');
    app.exit(0);
  });
  app.on('window-all-closed', () => { trace('window-all-closed'); app.quit(); });
  app.on('will-quit', () => trace('will-quit'));
  app.on('quit', (_e, code) => trace('quit, exit code '+code));
  app.on('before-quit', event => {
    armQuitWatchdog('before-quit');
    if (cleaned) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    cleanup().finally(() => app.quit());
  });
  app.whenReady().then(async () => {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    await startMedusa();
    await serveAssets();
    registerIPC();
    win = new BrowserWindow({
      width: 1440, height: 950, minWidth: 960, minHeight: 640, show: false,
      title: 'NASSCAD Â· MEDUSA', icon: path.join(assets, 'Nasscad_V4.ico'),
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
    });
    win.setMenuBarVisibility(false);
    // Restore the default size on every load, even if Chromium persisted a host zoom.
    win.webContents.on('did-finish-load', () => win.webContents.setZoomFactor(1));
    win.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || !input.control || input.alt || input.meta || input.isComposing) return;
      const key = input.key, code = input.code;
      let next;
      if (key === '0' || code === 'Digit0' || code === 'Numpad0') next = 1;
      else if (key === '+' || key === '=' || code === 'Equal' || code === 'NumpadAdd')
        next = win.webContents.getZoomFactor() + 0.1;
      else if (key === '-' || code === 'Minus' || code === 'NumpadSubtract')
        next = win.webContents.getZoomFactor() - 0.1;
      else return;
      event.preventDefault();
      win.webContents.setZoomFactor(Math.min(1.5, Math.max(0.8, Math.round(next * 10) / 10)));
    });
    win.webContents.on('context-menu', (_event, params) => {
      if (!params.isEditable) return;
      const flags=params.editFlags;
      Menu.buildFromTemplate([
        { role: 'undo', enabled: flags.canUndo },
        { role: 'redo', enabled: flags.canRedo },
        { type: 'separator' },
        { role: 'cut', enabled: flags.canCut },
        { role: 'copy', enabled: flags.canCopy },
        { role: 'paste', enabled: flags.canPaste },
        { type: 'separator' },
        { role: 'selectAll', enabled: flags.canSelectAll }
      ]).popup({window:win});
    });
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith(origin + '/') && /\.(html?|pdf)(?:[?#]|$)/i.test(url)) {
        return { action: 'allow', overrideBrowserWindowOptions: {
          autoHideMenuBar: true, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, spellcheck: false }
        }};
      }
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    win.webContents.on('will-navigate', (event, url) => {
      if (url !== origin + '/NASSCAD_V4_7_0.htm') {
        event.preventDefault();
        if (/^https?:\/\//i.test(url) && !url.startsWith(origin)) shell.openExternal(url);
      }
    });
    win.on('close', event=>{if(!closeApproved && !quitting && !win.webContents.isDestroyed()){event.preventDefault();trace('window close: asking the page');win.webContents.send('nasscad:close-request');}else trace('window close: approved');});
    win.on('closed', () => {
      trace('window closed');
      win = null; windowGone = true;
      for (const other of BrowserWindow.getAllWindows()) other.destroy();
      app.quit();
    });
    session.defaultSession.on('will-download', (_event, item) => {
      item.setSaveDialogOptions({
        defaultPath: path.join(app.getPath('downloads'), path.basename(item.getFilename()))
      });
    });
    win.webContents.on('render-process-gone', (_event,details) => { dialog.showErrorBox('NASSCAD - renderer stopped', 'The 3D view stopped ('+details.reason+'). Restart NASSCAD to recover the latest automatic backup.');app.quit(); });
    await win.loadURL(origin + '/NASSCAD_V4_7_0.htm');
    win.maximize();
    win.show();
  }).catch(async error => {
    quitting = true;
    await cleanup();
    try { dialog.showErrorBox('NASSCAD - unable to start', error?.message || String(error || 'Unknown startup error')); } finally { app.quit(); }
  });
}
if (app.requestSingleInstanceLock()) startApp();
else {
  trace('single-instance lock busy: the running instance was notified');
  let tries = 0;
  const retry = setInterval(() => {
    tries++;
    if (app.requestSingleInstanceLock()) { clearInterval(retry); trace('single-instance lock acquired after '+tries+' retries'); startApp(); }
    else if (tries >= 4) { clearInterval(retry); trace('single-instance lock still busy after '+tries+' retries, this launch exits'); app.quit(); }
  }, 800);
}

