// ============================================================================
// nasscad-ui.js - NASSCAD 4.7.0 - NassLab - AGPL-3.0-only
// Application modules: NassScript, materials, build volume, generators and sketcher, desktop shell, audit fixes, object range.
// Modules, in their original load order (each one starts at a "module:" banner):
//   nassscript.js
//   nasscad-materials.js
//   nasscad-buildvolume.js
//   nasscad-gens.js
//   nasscad-desktop.js
//   nasscad-audit-fixes.js
//   nasscad-object-range.js
// Mode: sloppy (non-strict) for the whole file; the former file-level 'use strict' lines are kept as comments.
// ============================================================================

// ============================================================================
// module: nassscript.js
// ============================================================================
;
// ══════════════════════════════════════════════════════════════════════════
// nassscript.js — module NassScript (console JS intégrée) extrait du host NASSCAD
// Contrat de dépendances externes (vérifié par ESLint no-undef, pas deviné) :
// Ne pas renommer cet identifiant dans le host sans relancer le scan.
//
//   nasLog — app-wide logging helper
//
//   Note : NassScript fonctionne par eval() sur le scope global à l'exécution
//   (accès à TOUTES les fonctions globales NASSCAD par design). Cette liste
//   de dépendances statique ne couvre que le code de l'infra NassScript
//   elle-même (historique, stringify sûr, flux de logs,
//   stop coopératif) — pas le code que l'utilisateur tape et exécute.
// ══════════════════════════════════════════════════════════════════════════
// ── NassScript — Console JS intégrée ─────────────────────────────────────
// Accès complet à toutes les fonctions globales NASSCAD via eval()
// Usage : coller un script dans le modal ⚡ Script → Run
// ──────────────────────────────────────────────────────────────────────────

// ── NassScript — accès (verrou mot de passe retiré le 12/09) ──────────────
// Le prompt de mot de passe a été supprimé : en 100% client-side (zéro
// serveur, c'est toute l'archi NASSCAD) il ne filtrait que le clic casual,
// et n'importe qui pouvait le contourner via les devtools dans ce même scope
// global. L'avertissement UI « ⚠ Dev tool / full JS scope » du modal reste la
// bonne barrière : elle informe sans prétendre protéger.
//
// À GARDER EN TÊTE : le jour où une vraie clé d'API IA passe par ce point
// d'entrée, elle ne doit JAMAIS être codée en dur ici — il faudra un proxy
// serveur qui la garde côté back, sinon n'importe qui la récupère et
// consomme ton quota. Un verrou client-side n'y aurait rien changé.

function showScriptEditor(){
  const el = document.getElementById('script-modal');
  el.style.left = Math.max(0, (innerWidth  - 560) / 2) + 'px';
  el.style.top  = Math.max(28,(innerHeight - 460) / 2) + 'px';
  el.classList.add('open');
  document.getElementById('script-code').focus();
}

function hideScriptEditor(){
  document.getElementById('script-modal').classList.remove('open');
}

function clearScriptEditor(){
  document.getElementById('script-code').value = '';
  _scriptLogBuf = [];
  document.getElementById('script-output').textContent = '';
}

// ── NassScript — historique des 20 dernières exécutions (sessionStorage + cache RAM)
// M2 FIX : _scriptHistCache évite JSON.parse/stringify à chaque frappe Ctrl+↑/↓
const _SCRIPT_HIST_KEY='nasscad_script_hist';
let _scriptHistIdx=-1;
let _scriptHistCache=null; // cache RAM — invalidé par _scriptHistPush
function _scriptHistLoad(){
  if(_scriptHistCache!==null)return _scriptHistCache;
  try{_scriptHistCache=JSON.parse(sessionStorage.getItem(_SCRIPT_HIST_KEY)||'[]');}catch(e){_scriptHistCache=[];}
  return _scriptHistCache;
}
function _scriptHistPush(code){
  const h=_scriptHistLoad();
  if(h[0]!==code)h.unshift(code);
  if(h.length>20)h.length=20;
  _scriptHistCache=h; // cache mis à jour
  try{sessionStorage.setItem(_SCRIPT_HIST_KEY,JSON.stringify(h));}catch(e){}
  _scriptHistIdx=-1;
}
function _scriptHistNav(dir){
  const h=_scriptHistLoad();
  if(!h.length)return null;
  if(dir>0)_scriptHistIdx=Math.min(h.length-1,_scriptHistIdx+1);
  else _scriptHistIdx=Math.max(-1,_scriptHistIdx-1);
  return _scriptHistIdx<0?'':h[_scriptHistIdx];
}

// ── NassScript — stringify sûr : évite le crash JSON.stringify sur refs
// circulaires (ex: un mesh Three.js retourné tel quel — .parent ↔ .children
// font planter JSON.stringify natif, ce qui affichait un faux "✗ error" alors
// que le script avait très bien tourné — seul l'affichage choquait).
function _scriptSafeStringify(v){
  try{ return JSON.stringify(v); }
  catch(e){
    try{
      const seen=new WeakSet();
      return JSON.stringify(v,(k,val)=>{
        if(val&&typeof val==='object'){
          if(seen.has(val))return '[Circular]';
          seen.add(val);
        }
        return val;
      });
    }catch(e2){ return String(v); }
  }
}

// ── NassScript — flux de logs : accumule des lignes PENDANT l'exécution
// (au lieu d'attendre uniquement la valeur de retour finale) + rendu dans
// #script-output avec auto-scroll. Accessible depuis le code du script :
// scriptLog('étape 1', someObj, 42) — args non-string passés par
// _scriptSafeStringify.
let _scriptLogBuf=[];
function _scriptRenderOutput(){
  const out=document.getElementById('script-output');
  out.textContent=_scriptLogBuf.join('\n');
  out.scrollTop=out.scrollHeight;
}
function scriptLog(...args){
  const line=args.map(a=>typeof a==='string'?a:_scriptSafeStringify(a)).join(' ');
  _scriptLogBuf.push(line);
  _scriptRenderOutput();
}

// ── NassScript — durée de vie gérée, sans modifier les APIs du host.
// Les callbacks créés par le script utilisent des bindings locaux. Le renderer
// NASSCAD et les autres scripts du host conservent leurs RAF/timers natifs.
// Du JS synchrone qui bloque le main thread reste coopératif : appeler
// scriptCheckStop() après avoir rendu la main (await) dans les longues boucles.
let _scriptStopRequested=false;
let _scriptRuntime=null;

function _scriptStoppedError(){
  const error=new Error('⏹ Stopped by user');
  error.name='NassScriptStopped';
  return error;
}
function scriptCheckStop(){
  if(_scriptStopRequested)throw _scriptStoppedError();
}
function _scriptRefreshStopButton(runtime){
  if(runtime!==_scriptRuntime)return;
  const button=document.getElementById('script-stop-btn');
  if(button)button.disabled=!runtime.isLive();
}

// Instrumenter les noeuds AST, pas le texte : une chaîne, une regexp ou un
// commentaire contenant « await » n'est jamais modifié. Le second contrôle
// s'exécute APRÈS la reprise, même si Stop arrive entre deux microtasks.
function _scriptInstrumentAwaits(code){
  let base='_nassScriptManaged';
  while(code.includes(base))base+='_';
  const awaitName=base+'Await',resumeName=base+'Resume',iterateName=base+'Iterate',checkName=base+'Check';
  const prefix='async function _nassScriptSource(){\n';
  const ast=_scriptParser.parse(prefix+code+'\n}',{ecmaVersion:'latest'});
  const edits=[];
  const insert=(position,text,side,depth)=>edits.push({position:position-prefix.length,text,side,depth});
  const visit=(node,depth)=>{
    if(!node||typeof node.type!=='string')return;
    if(node.type==='AwaitExpression'){
      insert(node.start,resumeName+'(','open',depth);
      insert(node.argument.start,awaitName+'(','open',depth+1);
      insert(node.argument.end,')','close',depth+1);
      insert(node.end,')','close',depth);
    }else if(node.type==='ForOfStatement'&&node.await){
      insert(node.right.start,iterateName+'(','open',depth);
      insert(node.right.end,')','close',depth);
      if(node.body.type==='BlockStatement')insert(node.body.start+1,checkName+'();','open',depth);
      else{insert(node.body.start,'{'+checkName+'();','open',depth);insert(node.body.end,'}','close',depth);}
    }
    for(const value of Object.values(node)){
      if(Array.isArray(value))for(const child of value)visit(child,depth+2);
      else if(value&&typeof value==='object')visit(value,depth+2);
    }
  };
  visit(ast,0);
  const groups=new Map();
  for(const edit of edits){
    if(edit.position<0||edit.position>code.length)continue;
    if(!groups.has(edit.position))groups.set(edit.position,[]);
    groups.get(edit.position).push(edit);
  }
  for(const position of Array.from(groups.keys()).sort((a,b)=>b-a)){
    const ordered=groups.get(position).sort((a,b)=>{
      if(a.side!==b.side)return a.side==='close'?-1:1;
      return a.side==='open'?a.depth-b.depth:b.depth-a.depth;
    });
    code=code.slice(0,position)+ordered.map(e=>e.text).join('')+code.slice(position);
  }
  return {code,names:[awaitName,resumeName,iterateName,checkName]};
}

function _scriptCreateRuntime(){
  const realWindow=window,realDocument=document;
  const native={
    raf:realWindow.requestAnimationFrame.bind(realWindow),
    cancelRaf:realWindow.cancelAnimationFrame.bind(realWindow),
    timeout:realWindow.setTimeout.bind(realWindow),
    clearTimeout:realWindow.clearTimeout.bind(realWindow),
    interval:realWindow.setInterval.bind(realWindow),
    clearInterval:realWindow.clearInterval.bind(realWindow)
  };
  const runtime={
    aborted:false,pending:true,inStopHook:false,
    frames:new Set(),timeouts:new Set(),intervals:new Set(),
    listeners:new Set(),hooks:new Set(),tasks:new Set(),awaiters:new Set(),
    controller:typeof realWindow.AbortController==='function'?new realWindow.AbortController():null,
    isLive(){return !this.aborted&&(this.pending||this.frames.size>0||this.timeouts.size>0||this.intervals.size>0||this.listeners.size>0||this.hooks.size>0||this.tasks.size>0||this.awaiters.size>0);},
    check(){if(this.aborted)throw _scriptStoppedError();},
    await(value){
      this.check();
      return new Promise((resolve,reject)=>{
        const stopped=()=>{this.awaiters.delete(stopped);reject(_scriptStoppedError());};
        this.awaiters.add(stopped);_scriptRefreshStopButton(this);
        Promise.resolve(value).then(result=>{
          this.awaiters.delete(stopped);_scriptRefreshStopButton(this);
          if(this.aborted)reject(_scriptStoppedError());else resolve(result);
        },error=>{
          this.awaiters.delete(stopped);_scriptRefreshStopButton(this);
          reject(this.aborted?_scriptStoppedError():error);
        });
      });
    },
    resume(value){this.check();return value;},
    iterate(value){
      this.check();const owner=this;
      return {[Symbol.asyncIterator](){
        const factory=value!=null&&(value[Symbol.asyncIterator]||value[Symbol.iterator]);
        if(typeof factory!=='function')throw new TypeError('Value is not async iterable');
        const iterator=factory.call(value);
        return {
          next(...args){owner.check();return owner.await(iterator.next(...args)).then(result=>owner.resume(result));},
          return(...args){return typeof iterator.return==='function'?iterator.return(...args):Promise.resolve({done:true,value:args[0]});},
          throw(...args){if(typeof iterator.throw==='function')return iterator.throw(...args);return Promise.reject(args[0]);}
        };
      }};
    },
    log(...args){if(this===_scriptRuntime&&(!this.aborted||this.inStopHook))scriptLog(...args);},
    fail(error){
      if(this.aborted||this!==_scriptRuntime)return;
      const message=error&&error.message?error.message:String(error);
      const output=realDocument.getElementById('script-output');
      if(output)output.style.color='var(--danger)';
      scriptLog('✗ '+message);nasLog('ERROR','NassScript: '+message);
      this.stop('error');
    },
    observe(value){
      if(!value||typeof value.then!=='function')return value;
      const task=Promise.resolve(value);this.tasks.add(task);
      _scriptRefreshStopButton(this);
      task.then(()=>{this.tasks.delete(task);_scriptRefreshStopButton(this);},error=>{
        this.tasks.delete(task);if(!this.aborted)this.fail(error);_scriptRefreshStopButton(this);
      });
      return value;
    },
    invoke(callback,args,thisArg){
      if(this.aborted)return;
      try{return this.observe(callback.apply(thisArg,args));}
      catch(error){this.fail(error);}
      finally{_scriptRefreshStopButton(this);}
    },
    removeListener(record){
      if(!this.listeners.delete(record))return;
      record.target.removeEventListener(record.type,record.wrapped,record.capture);
      if(record.signal&&record.abortListener)record.signal.removeEventListener('abort',record.abortListener);
      _scriptRefreshStopButton(this);
    },
    addListener(target,type,listener,options){
      target=target===this.window?realWindow:target===this.document?realDocument:target;
      if(this.aborted||!listener||(options&&options.signal&&options.signal.aborted))return ()=>{};
      const capture=typeof options==='boolean'?options:!!(options&&options.capture);
      const existing=Array.from(this.listeners).find(r=>r.target===target&&r.type===type&&r.listener===listener&&r.capture===capture);
      if(existing)return ()=>this.removeListener(existing);
      const record={target,type,listener,capture,wrapped:null,signal:options&&options.signal};
      record.wrapped=(...args)=>{
        if(options&&options.once)this.removeListener(record);
        const receiver=target===realWindow?this.window:target===realDocument?this.document:target;
        this.invoke(typeof listener==='function'?listener:function(...events){return listener.handleEvent(...events);},args,receiver);
      };
      target.addEventListener(type,record.wrapped,options);
      this.listeners.add(record);
      if(record.signal){
        record.abortListener=()=>this.removeListener(record);
        record.signal.addEventListener('abort',record.abortListener,{once:true});
      }
      _scriptRefreshStopButton(this);
      return ()=>this.removeListener(record);
    },
    removeOwnedListener(target,type,listener,options){
      target=target===this.window?realWindow:target===this.document?realDocument:target;
      const capture=typeof options==='boolean'?options:!!(options&&options.capture);
      const record=Array.from(this.listeners).find(r=>r.target===target&&r.type===type&&r.listener===listener&&r.capture===capture);
      if(record)this.removeListener(record);
      else target.removeEventListener(type,listener,options);
    },
    stop(reason){
      if(this.aborted)return;
      this.aborted=true;
      if(this===_scriptRuntime)_scriptStopRequested=true;
      for(const handle of this.frames)native.cancelRaf(handle);
      for(const handle of this.timeouts)native.clearTimeout(handle);
      for(const handle of this.intervals)native.clearInterval(handle);
      this.frames.clear();this.timeouts.clear();this.intervals.clear();
      for(const stopped of Array.from(this.awaiters))stopped();
      for(const record of Array.from(this.listeners))this.removeListener(record);
      if(this.controller)this.controller.abort();
      const hooks=Array.from(this.hooks).reverse();this.hooks.clear();
      this.inStopHook=true;
      for(const hook of hooks){
        try{
          const value=hook(reason||'user');
          if(value&&typeof value.then==='function')Promise.resolve(value).catch(error=>{
            if(this===_scriptRuntime)scriptLog('✗ Stop hook: '+(error&&error.message?error.message:String(error)));
          });
        }catch(error){if(this===_scriptRuntime)scriptLog('✗ Stop hook: '+(error&&error.message?error.message:String(error)));}
      }
      this.inStopHook=false;
      _scriptRefreshStopButton(this);
    }
  };
  const scoped={
    requestAnimationFrame(callback){
      if(runtime.aborted)return 0;
      if(typeof callback!=='function')throw new TypeError('requestAnimationFrame requires a function');
      const handle=native.raf(time=>{runtime.frames.delete(handle);runtime.invoke(callback,[time],runtime.window);});
      runtime.frames.add(handle);_scriptRefreshStopButton(runtime);return handle;
    },
    cancelAnimationFrame(handle){runtime.frames.delete(handle);native.cancelRaf(handle);_scriptRefreshStopButton(runtime);},
    setTimeout(callback,delay,...args){
      if(runtime.aborted)return 0;
      const fn=typeof callback==='function'?callback:()=>runtime.run(String(callback));
      const handle=native.timeout(()=>{runtime.timeouts.delete(handle);runtime.invoke(fn,args,runtime.window);},delay);
      runtime.timeouts.add(handle);_scriptRefreshStopButton(runtime);return handle;
    },
    clearTimeout(handle){runtime.timeouts.delete(handle);runtime.intervals.delete(handle);native.clearTimeout(handle);_scriptRefreshStopButton(runtime);},
    setInterval(callback,delay,...args){
      if(runtime.aborted)return 0;
      const fn=typeof callback==='function'?callback:()=>runtime.run(String(callback));
      const handle=native.interval(()=>runtime.invoke(fn,args,runtime.window),delay);
      runtime.intervals.add(handle);_scriptRefreshStopButton(runtime);return handle;
    },
    clearInterval(handle){runtime.intervals.delete(handle);runtime.timeouts.delete(handle);native.clearInterval(handle);_scriptRefreshStopButton(runtime);},
    scriptCheckStop:()=>runtime.check(),
    scriptAwait:value=>runtime.await(value),
    stopScript:()=>{runtime.stop('user');if(runtime===_scriptRuntime)scriptLog('⏹ Script stopped');},
    scriptLog:(...args)=>runtime.log(...args),
    registerScriptStop(callback){
      if(typeof callback!=='function')throw new TypeError('registerScriptStop requires a function');
      if(runtime.aborted)return ()=>{};
      runtime.hooks.add(callback);_scriptRefreshStopButton(runtime);
      return ()=>{runtime.hooks.delete(callback);_scriptRefreshStopButton(runtime);};
    },
    scriptOn:(target,type,listener,options)=>runtime.addListener(target,type,listener,options)
  };
  const proxy=(target,isWindow)=>{
    const bound=new WeakMap();
    return new Proxy(target,{
      get(object,key){
        if(isWindow&&Object.prototype.hasOwnProperty.call(scoped,key))return scoped[key];
        if(isWindow&&(key==='window'||key==='self'||key==='globalThis'))return runtime.window;
        if(isWindow&&key==='document')return runtime.document;
        if(isWindow&&key==='scriptSignal')return runtime.controller?runtime.controller.signal:null;
        if(!isWindow&&key==='defaultView')return runtime.window;
        if(key==='addEventListener')return (type,listener,options)=>runtime.addListener(object,type,listener,options);
        if(key==='removeEventListener')return (type,listener,options)=>runtime.removeOwnedListener(object,type,listener,options);
        const value=Reflect.get(object,key,object);
        if(value===realWindow)return runtime.window;
        // Browser native methods require their real receiver. Constructors and
        // ordinary global functions retain their prototype and global access.
        if(typeof value==='function'&&(object===realDocument||!value.prototype)){
          if(!bound.has(value))bound.set(value,value.bind(object));return bound.get(value);
        }
        return value;
      },
      set(object,key,value){return Reflect.set(object,key,value,object);}
    });
  };
  runtime.window=proxy(realWindow,true);runtime.document=proxy(realDocument,false);
  const names=Object.keys(scoped).concat(['window','self','globalThis','document','scriptSignal']);
  const values=Object.values(scoped).concat([runtime.window,runtime.window,runtime.window,runtime.document,runtime.controller?runtime.controller.signal:null]);
  runtime.run=code=>{
    runtime.check();
    const managed=_scriptInstrumentAwaits(code);
    const fn=new Function(...names,...managed.names,'return (async()=>{\n'+managed.code+'\n})()');
    return fn.apply(runtime.window,values.concat([scoped.scriptAwait,value=>runtime.resume(value),value=>runtime.iterate(value),scoped.scriptCheckStop]));
  };
  return runtime;
}

function stopScript(){
  const runtime=_scriptRuntime;
  if(!runtime||!runtime.isLive())return;
  runtime.stop('user');scriptLog('⏹ Script stopped');
}

async function runScript(){
  const code=document.getElementById('script-code').value.trim();
  const out=document.getElementById('script-output');
  if(!code){out.textContent='— no code —';return;}
  // Stop the previous managed lifetime before resetting logs or starting code.
  if(_scriptRuntime)_scriptRuntime.stop('rerun');
  _scriptHistPush(code);_scriptLogBuf=[];_scriptStopRequested=false;
  const runtime=_scriptCreateRuntime();_scriptRuntime=runtime;
  _scriptRefreshStopButton(runtime);
  out.style.color='var(--muted)';scriptLog('▶ Running…');
  nasLog('OK','NassScript ▶ '+code.split('\n')[0].substring(0,60)+(code.split('\n').length>1?'…':''));
  try{
    const result=await runtime.run(code);
    if(!runtime.aborted&&runtime===_scriptRuntime){
      out.style.color='var(--success)';
      scriptLog(result!==undefined?'→ '+_scriptSafeStringify(result):'✓ OK');
      nasLog('OK','NassScript ✓ done');
    }
  }catch(error){
    if(!runtime.aborted&&runtime===_scriptRuntime)runtime.fail(error);
  }finally{
    runtime.pending=false;_scriptRefreshStopButton(runtime);
  }
}

/*
 * Acorn 8.17.0, vendored from the bundled Node.js runtime.
 * https://github.com/acornjs/acorn
 * MIT License
 * Copyright (C) 2012-2022 by various contributors (see AUTHORS)
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */
const _scriptParser=(()=>{
  const exports={},module={exports};
(function (global, factory) {
  typeof exports === 'object' && typeof module !== 'undefined' ? factory(exports) :
  typeof define === 'function' && define.amd ? define(['exports'], factory) :
  (global = typeof globalThis !== 'undefined' ? globalThis : global || self, factory(global.acorn = {}));
})(this, (function (exports) { 'use strict';

  // This file was generated. Do not modify manually!
  var astralIdentifierCodes = [509, 0, 227, 0, 150, 4, 294, 9, 1368, 2, 2, 1, 6, 3, 41, 2, 5, 0, 166, 1, 574, 3, 9, 9, 7, 9, 32, 4, 318, 1, 78, 5, 71, 10, 50, 3, 123, 2, 54, 14, 32, 10, 3, 1, 11, 3, 46, 10, 8, 0, 46, 9, 7, 2, 37, 13, 2, 9, 6, 1, 45, 0, 13, 2, 49, 13, 9, 3, 2, 11, 83, 11, 7, 0, 3, 0, 158, 11, 6, 9, 7, 3, 56, 1, 2, 6, 3, 1, 3, 2, 10, 0, 11, 1, 3, 6, 4, 4, 68, 8, 2, 0, 3, 0, 2, 3, 2, 4, 2, 0, 15, 1, 83, 17, 10, 9, 5, 0, 82, 19, 13, 9, 214, 6, 3, 8, 28, 1, 83, 16, 16, 9, 82, 12, 9, 9, 7, 19, 58, 14, 5, 9, 243, 14, 166, 9, 71, 5, 2, 1, 3, 3, 2, 0, 2, 1, 13, 9, 120, 6, 3, 6, 4, 0, 29, 9, 41, 6, 2, 3, 9, 0, 10, 10, 47, 15, 199, 7, 137, 9, 54, 7, 2, 7, 17, 9, 57, 21, 2, 13, 123, 5, 4, 0, 2, 1, 2, 6, 2, 0, 9, 9, 49, 4, 2, 1, 2, 4, 9, 9, 55, 9, 266, 3, 10, 1, 2, 0, 49, 6, 4, 4, 14, 10, 5350, 0, 7, 14, 11465, 27, 2343, 9, 87, 9, 39, 4, 60, 6, 26, 9, 535, 9, 470, 0, 2, 54, 8, 3, 82, 0, 12, 1, 19628, 1, 4178, 9, 519, 45, 3, 22, 543, 4, 4, 5, 9, 7, 3, 6, 31, 3, 149, 2, 1418, 49, 513, 54, 5, 49, 9, 0, 15, 0, 23, 4, 2, 14, 1361, 6, 2, 16, 3, 6, 2, 1, 2, 4, 101, 0, 161, 6, 10, 9, 357, 0, 62, 13, 499, 13, 245, 1, 2, 9, 233, 0, 3, 0, 8, 1, 6, 0, 475, 6, 110, 6, 6, 9, 4759, 9, 787719, 239];

  // This file was generated. Do not modify manually!
  var astralIdentifierStartCodes = [0, 11, 2, 25, 2, 18, 2, 1, 2, 14, 3, 13, 35, 122, 70, 52, 268, 28, 4, 48, 48, 31, 14, 29, 6, 37, 11, 29, 3, 35, 5, 7, 2, 4, 43, 157, 19, 35, 5, 35, 5, 39, 9, 51, 13, 10, 2, 14, 2, 6, 2, 1, 2, 10, 2, 14, 2, 6, 2, 1, 4, 51, 13, 310, 10, 21, 11, 7, 25, 5, 2, 41, 2, 8, 70, 5, 3, 0, 2, 43, 2, 1, 4, 0, 3, 22, 11, 22, 10, 30, 66, 18, 2, 1, 11, 21, 11, 25, 7, 25, 39, 55, 7, 1, 65, 0, 16, 3, 2, 2, 2, 28, 43, 28, 4, 28, 36, 7, 2, 27, 28, 53, 11, 21, 11, 18, 14, 17, 111, 72, 56, 50, 14, 50, 14, 35, 39, 27, 10, 22, 251, 41, 7, 1, 17, 5, 57, 28, 11, 0, 9, 21, 43, 17, 47, 20, 28, 22, 13, 52, 58, 1, 3, 0, 14, 44, 33, 24, 27, 35, 30, 0, 3, 0, 9, 34, 4, 0, 13, 47, 15, 3, 22, 0, 2, 0, 36, 17, 2, 24, 20, 1, 64, 6, 2, 0, 2, 3, 2, 14, 2, 9, 8, 46, 39, 7, 3, 1, 3, 21, 2, 6, 2, 1, 2, 4, 4, 0, 19, 0, 13, 4, 31, 9, 2, 0, 3, 0, 2, 37, 2, 0, 26, 0, 2, 0, 45, 52, 19, 3, 21, 2, 31, 47, 21, 1, 2, 0, 185, 46, 42, 3, 37, 47, 21, 0, 60, 42, 14, 0, 72, 26, 38, 6, 186, 43, 117, 63, 32, 7, 3, 0, 3, 7, 2, 1, 2, 23, 16, 0, 2, 0, 95, 7, 3, 38, 17, 0, 2, 0, 29, 0, 11, 39, 8, 0, 22, 0, 12, 45, 20, 0, 19, 72, 200, 32, 32, 8, 2, 36, 18, 0, 50, 29, 113, 6, 2, 1, 2, 37, 22, 0, 26, 5, 2, 1, 2, 31, 15, 0, 24, 43, 261, 18, 16, 0, 2, 12, 2, 33, 125, 0, 80, 921, 103, 110, 18, 195, 2637, 96, 16, 1071, 18, 5, 26, 3994, 6, 582, 6842, 29, 1763, 568, 8, 30, 18, 78, 18, 29, 19, 47, 17, 3, 32, 20, 6, 18, 433, 44, 212, 63, 33, 24, 3, 24, 45, 74, 6, 0, 67, 12, 65, 1, 2, 0, 15, 4, 10, 7381, 42, 31, 98, 114, 8702, 3, 2, 6, 2, 1, 2, 290, 16, 0, 30, 2, 3, 0, 15, 3, 9, 395, 2309, 106, 6, 12, 4, 8, 8, 9, 5991, 84, 2, 70, 2, 1, 3, 0, 3, 1, 3, 3, 2, 11, 2, 0, 2, 6, 2, 64, 2, 3, 3, 7, 2, 6, 2, 27, 2, 3, 2, 4, 2, 0, 4, 6, 2, 339, 3, 24, 2, 24, 2, 30, 2, 24, 2, 30, 2, 24, 2, 30, 2, 24, 2, 30, 2, 24, 2, 7, 1845, 30, 7, 5, 262, 61, 147, 44, 11, 6, 17, 0, 322, 29, 19, 43, 485, 27, 229, 29, 3, 0, 208, 30, 2, 2, 2, 1, 2, 6, 3, 4, 10, 1, 225, 6, 2, 3, 2, 1, 2, 14, 2, 196, 60, 67, 8, 0, 1205, 3, 2, 26, 2, 1, 2, 0, 3, 0, 2, 9, 2, 3, 2, 0, 2, 0, 7, 0, 5, 0, 2, 0, 2, 0, 2, 2, 2, 1, 2, 0, 3, 0, 2, 0, 2, 0, 2, 0, 2, 0, 2, 1, 2, 0, 3, 3, 2, 6, 2, 3, 2, 3, 2, 0, 2, 9, 2, 16, 6, 2, 2, 4, 2, 16, 4421, 42719, 33, 4381, 3, 5773, 3, 7472, 16, 621, 2467, 541, 1507, 4938, 6, 8489];

  // This file was generated. Do not modify manually!
  var nonASCIIidentifierChars = "\u200c\u200d\xb7\u0300-\u036f\u0387\u0483-\u0487\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u0610-\u061a\u064b-\u0669\u0670\u06d6-\u06dc\u06df-\u06e4\u06e7\u06e8\u06ea-\u06ed\u06f0-\u06f9\u0711\u0730-\u074a\u07a6-\u07b0\u07c0-\u07c9\u07eb-\u07f3\u07fd\u0816-\u0819\u081b-\u0823\u0825-\u0827\u0829-\u082d\u0859-\u085b\u0897-\u089f\u08ca-\u08e1\u08e3-\u0903\u093a-\u093c\u093e-\u094f\u0951-\u0957\u0962\u0963\u0966-\u096f\u0981-\u0983\u09bc\u09be-\u09c4\u09c7\u09c8\u09cb-\u09cd\u09d7\u09e2\u09e3\u09e6-\u09ef\u09fe\u0a01-\u0a03\u0a3c\u0a3e-\u0a42\u0a47\u0a48\u0a4b-\u0a4d\u0a51\u0a66-\u0a71\u0a75\u0a81-\u0a83\u0abc\u0abe-\u0ac5\u0ac7-\u0ac9\u0acb-\u0acd\u0ae2\u0ae3\u0ae6-\u0aef\u0afa-\u0aff\u0b01-\u0b03\u0b3c\u0b3e-\u0b44\u0b47\u0b48\u0b4b-\u0b4d\u0b55-\u0b57\u0b62\u0b63\u0b66-\u0b6f\u0b82\u0bbe-\u0bc2\u0bc6-\u0bc8\u0bca-\u0bcd\u0bd7\u0be6-\u0bef\u0c00-\u0c04\u0c3c\u0c3e-\u0c44\u0c46-\u0c48\u0c4a-\u0c4d\u0c55\u0c56\u0c62\u0c63\u0c66-\u0c6f\u0c81-\u0c83\u0cbc\u0cbe-\u0cc4\u0cc6-\u0cc8\u0cca-\u0ccd\u0cd5\u0cd6\u0ce2\u0ce3\u0ce6-\u0cef\u0cf3\u0d00-\u0d03\u0d3b\u0d3c\u0d3e-\u0d44\u0d46-\u0d48\u0d4a-\u0d4d\u0d57\u0d62\u0d63\u0d66-\u0d6f\u0d81-\u0d83\u0dca\u0dcf-\u0dd4\u0dd6\u0dd8-\u0ddf\u0de6-\u0def\u0df2\u0df3\u0e31\u0e34-\u0e3a\u0e47-\u0e4e\u0e50-\u0e59\u0eb1\u0eb4-\u0ebc\u0ec8-\u0ece\u0ed0-\u0ed9\u0f18\u0f19\u0f20-\u0f29\u0f35\u0f37\u0f39\u0f3e\u0f3f\u0f71-\u0f84\u0f86\u0f87\u0f8d-\u0f97\u0f99-\u0fbc\u0fc6\u102b-\u103e\u1040-\u1049\u1056-\u1059\u105e-\u1060\u1062-\u1064\u1067-\u106d\u1071-\u1074\u1082-\u108d\u108f-\u109d\u135d-\u135f\u1369-\u1371\u1712-\u1715\u1732-\u1734\u1752\u1753\u1772\u1773\u17b4-\u17d3\u17dd\u17e0-\u17e9\u180b-\u180d\u180f-\u1819\u18a9\u1920-\u192b\u1930-\u193b\u1946-\u194f\u19d0-\u19da\u1a17-\u1a1b\u1a55-\u1a5e\u1a60-\u1a7c\u1a7f-\u1a89\u1a90-\u1a99\u1ab0-\u1abd\u1abf-\u1add\u1ae0-\u1aeb\u1b00-\u1b04\u1b34-\u1b44\u1b50-\u1b59\u1b6b-\u1b73\u1b80-\u1b82\u1ba1-\u1bad\u1bb0-\u1bb9\u1be6-\u1bf3\u1c24-\u1c37\u1c40-\u1c49\u1c50-\u1c59\u1cd0-\u1cd2\u1cd4-\u1ce8\u1ced\u1cf4\u1cf7-\u1cf9\u1dc0-\u1dff\u200c\u200d\u203f\u2040\u2054\u20d0-\u20dc\u20e1\u20e5-\u20f0\u2cef-\u2cf1\u2d7f\u2de0-\u2dff\u302a-\u302f\u3099\u309a\u30fb\ua620-\ua629\ua66f\ua674-\ua67d\ua69e\ua69f\ua6f0\ua6f1\ua802\ua806\ua80b\ua823-\ua827\ua82c\ua880\ua881\ua8b4-\ua8c5\ua8d0-\ua8d9\ua8e0-\ua8f1\ua8ff-\ua909\ua926-\ua92d\ua947-\ua953\ua980-\ua983\ua9b3-\ua9c0\ua9d0-\ua9d9\ua9e5\ua9f0-\ua9f9\uaa29-\uaa36\uaa43\uaa4c\uaa4d\uaa50-\uaa59\uaa7b-\uaa7d\uaab0\uaab2-\uaab4\uaab7\uaab8\uaabe\uaabf\uaac1\uaaeb-\uaaef\uaaf5\uaaf6\uabe3-\uabea\uabec\uabed\uabf0-\uabf9\ufb1e\ufe00-\ufe0f\ufe20-\ufe2f\ufe33\ufe34\ufe4d-\ufe4f\uff10-\uff19\uff3f\uff65";

  // This file was generated. Do not modify manually!
  var nonASCIIidentifierStartChars = "\xaa\xb5\xba\xc0-\xd6\xd8-\xf6\xf8-\u02c1\u02c6-\u02d1\u02e0-\u02e4\u02ec\u02ee\u0370-\u0374\u0376\u0377\u037a-\u037d\u037f\u0386\u0388-\u038a\u038c\u038e-\u03a1\u03a3-\u03f5\u03f7-\u0481\u048a-\u052f\u0531-\u0556\u0559\u0560-\u0588\u05d0-\u05ea\u05ef-\u05f2\u0620-\u064a\u066e\u066f\u0671-\u06d3\u06d5\u06e5\u06e6\u06ee\u06ef\u06fa-\u06fc\u06ff\u0710\u0712-\u072f\u074d-\u07a5\u07b1\u07ca-\u07ea\u07f4\u07f5\u07fa\u0800-\u0815\u081a\u0824\u0828\u0840-\u0858\u0860-\u086a\u0870-\u0887\u0889-\u088f\u08a0-\u08c9\u0904-\u0939\u093d\u0950\u0958-\u0961\u0971-\u0980\u0985-\u098c\u098f\u0990\u0993-\u09a8\u09aa-\u09b0\u09b2\u09b6-\u09b9\u09bd\u09ce\u09dc\u09dd\u09df-\u09e1\u09f0\u09f1\u09fc\u0a05-\u0a0a\u0a0f\u0a10\u0a13-\u0a28\u0a2a-\u0a30\u0a32\u0a33\u0a35\u0a36\u0a38\u0a39\u0a59-\u0a5c\u0a5e\u0a72-\u0a74\u0a85-\u0a8d\u0a8f-\u0a91\u0a93-\u0aa8\u0aaa-\u0ab0\u0ab2\u0ab3\u0ab5-\u0ab9\u0abd\u0ad0\u0ae0\u0ae1\u0af9\u0b05-\u0b0c\u0b0f\u0b10\u0b13-\u0b28\u0b2a-\u0b30\u0b32\u0b33\u0b35-\u0b39\u0b3d\u0b5c\u0b5d\u0b5f-\u0b61\u0b71\u0b83\u0b85-\u0b8a\u0b8e-\u0b90\u0b92-\u0b95\u0b99\u0b9a\u0b9c\u0b9e\u0b9f\u0ba3\u0ba4\u0ba8-\u0baa\u0bae-\u0bb9\u0bd0\u0c05-\u0c0c\u0c0e-\u0c10\u0c12-\u0c28\u0c2a-\u0c39\u0c3d\u0c58-\u0c5a\u0c5c\u0c5d\u0c60\u0c61\u0c80\u0c85-\u0c8c\u0c8e-\u0c90\u0c92-\u0ca8\u0caa-\u0cb3\u0cb5-\u0cb9\u0cbd\u0cdc-\u0cde\u0ce0\u0ce1\u0cf1\u0cf2\u0d04-\u0d0c\u0d0e-\u0d10\u0d12-\u0d3a\u0d3d\u0d4e\u0d54-\u0d56\u0d5f-\u0d61\u0d7a-\u0d7f\u0d85-\u0d96\u0d9a-\u0db1\u0db3-\u0dbb\u0dbd\u0dc0-\u0dc6\u0e01-\u0e30\u0e32\u0e33\u0e40-\u0e46\u0e81\u0e82\u0e84\u0e86-\u0e8a\u0e8c-\u0ea3\u0ea5\u0ea7-\u0eb0\u0eb2\u0eb3\u0ebd\u0ec0-\u0ec4\u0ec6\u0edc-\u0edf\u0f00\u0f40-\u0f47\u0f49-\u0f6c\u0f88-\u0f8c\u1000-\u102a\u103f\u1050-\u1055\u105a-\u105d\u1061\u1065\u1066\u106e-\u1070\u1075-\u1081\u108e\u10a0-\u10c5\u10c7\u10cd\u10d0-\u10fa\u10fc-\u1248\u124a-\u124d\u1250-\u1256\u1258\u125a-\u125d\u1260-\u1288\u128a-\u128d\u1290-\u12b0\u12b2-\u12b5\u12b8-\u12be\u12c0\u12c2-\u12c5\u12c8-\u12d6\u12d8-\u1310\u1312-\u1315\u1318-\u135a\u1380-\u138f\u13a0-\u13f5\u13f8-\u13fd\u1401-\u166c\u166f-\u167f\u1681-\u169a\u16a0-\u16ea\u16ee-\u16f8\u1700-\u1711\u171f-\u1731\u1740-\u1751\u1760-\u176c\u176e-\u1770\u1780-\u17b3\u17d7\u17dc\u1820-\u1878\u1880-\u18a8\u18aa\u18b0-\u18f5\u1900-\u191e\u1950-\u196d\u1970-\u1974\u1980-\u19ab\u19b0-\u19c9\u1a00-\u1a16\u1a20-\u1a54\u1aa7\u1b05-\u1b33\u1b45-\u1b4c\u1b83-\u1ba0\u1bae\u1baf\u1bba-\u1be5\u1c00-\u1c23\u1c4d-\u1c4f\u1c5a-\u1c7d\u1c80-\u1c8a\u1c90-\u1cba\u1cbd-\u1cbf\u1ce9-\u1cec\u1cee-\u1cf3\u1cf5\u1cf6\u1cfa\u1d00-\u1dbf\u1e00-\u1f15\u1f18-\u1f1d\u1f20-\u1f45\u1f48-\u1f4d\u1f50-\u1f57\u1f59\u1f5b\u1f5d\u1f5f-\u1f7d\u1f80-\u1fb4\u1fb6-\u1fbc\u1fbe\u1fc2-\u1fc4\u1fc6-\u1fcc\u1fd0-\u1fd3\u1fd6-\u1fdb\u1fe0-\u1fec\u1ff2-\u1ff4\u1ff6-\u1ffc\u2071\u207f\u2090-\u209c\u2102\u2107\u210a-\u2113\u2115\u2118-\u211d\u2124\u2126\u2128\u212a-\u2139\u213c-\u213f\u2145-\u2149\u214e\u2160-\u2188\u2c00-\u2ce4\u2ceb-\u2cee\u2cf2\u2cf3\u2d00-\u2d25\u2d27\u2d2d\u2d30-\u2d67\u2d6f\u2d80-\u2d96\u2da0-\u2da6\u2da8-\u2dae\u2db0-\u2db6\u2db8-\u2dbe\u2dc0-\u2dc6\u2dc8-\u2dce\u2dd0-\u2dd6\u2dd8-\u2dde\u3005-\u3007\u3021-\u3029\u3031-\u3035\u3038-\u303c\u3041-\u3096\u309b-\u309f\u30a1-\u30fa\u30fc-\u30ff\u3105-\u312f\u3131-\u318e\u31a0-\u31bf\u31f0-\u31ff\u3400-\u4dbf\u4e00-\ua48c\ua4d0-\ua4fd\ua500-\ua60c\ua610-\ua61f\ua62a\ua62b\ua640-\ua66e\ua67f-\ua69d\ua6a0-\ua6ef\ua717-\ua71f\ua722-\ua788\ua78b-\ua7dc\ua7f1-\ua801\ua803-\ua805\ua807-\ua80a\ua80c-\ua822\ua840-\ua873\ua882-\ua8b3\ua8f2-\ua8f7\ua8fb\ua8fd\ua8fe\ua90a-\ua925\ua930-\ua946\ua960-\ua97c\ua984-\ua9b2\ua9cf\ua9e0-\ua9e4\ua9e6-\ua9ef\ua9fa-\ua9fe\uaa00-\uaa28\uaa40-\uaa42\uaa44-\uaa4b\uaa60-\uaa76\uaa7a\uaa7e-\uaaaf\uaab1\uaab5\uaab6\uaab9-\uaabd\uaac0\uaac2\uaadb-\uaadd\uaae0-\uaaea\uaaf2-\uaaf4\uab01-\uab06\uab09-\uab0e\uab11-\uab16\uab20-\uab26\uab28-\uab2e\uab30-\uab5a\uab5c-\uab69\uab70-\uabe2\uac00-\ud7a3\ud7b0-\ud7c6\ud7cb-\ud7fb\uf900-\ufa6d\ufa70-\ufad9\ufb00-\ufb06\ufb13-\ufb17\ufb1d\ufb1f-\ufb28\ufb2a-\ufb36\ufb38-\ufb3c\ufb3e\ufb40\ufb41\ufb43\ufb44\ufb46-\ufbb1\ufbd3-\ufd3d\ufd50-\ufd8f\ufd92-\ufdc7\ufdf0-\ufdfb\ufe70-\ufe74\ufe76-\ufefc\uff21-\uff3a\uff41-\uff5a\uff66-\uffbe\uffc2-\uffc7\uffca-\uffcf\uffd2-\uffd7\uffda-\uffdc";

  // These are a run-length and offset encoded representation of the
  // >0xffff code points that are a valid part of identifiers. The
  // offset starts at 0x10000, and each pair of numbers represents an
  // offset to the next range, and then a size of the range.

  // Reserved word lists for various dialects of the language

  var reservedWords = {
    3: "abstract boolean byte char class double enum export extends final float goto implements import int interface long native package private protected public short static super synchronized throws transient volatile",
    5: "class enum extends super const export import",
    6: "enum",
    strict: "implements interface let package private protected public static yield",
    strictBind: "eval arguments"
  };

  // And the keywords

  var ecma5AndLessKeywords = "break case catch continue debugger default do else finally for function if return switch throw try var while with null true false instanceof typeof void delete new in this";

  var keywords$1 = {
    5: ecma5AndLessKeywords,
    "5module": ecma5AndLessKeywords + " export import",
    6: ecma5AndLessKeywords + " const class extends export import super"
  };

  var keywordRelationalOperator = /^in(stanceof)?$/;

  // ## Character categories

  var nonASCIIidentifierStart = new RegExp("[" + nonASCIIidentifierStartChars + "]");
  var nonASCIIidentifier = new RegExp("[" + nonASCIIidentifierStartChars + nonASCIIidentifierChars + "]");

  // This has a complexity linear to the value of the code. The
  // assumption is that looking up astral identifier characters is
  // rare.
  function isInAstralSet(code, set) {
    var pos = 0x10000;
    for (var i = 0; i < set.length; i += 2) {
      pos += set[i];
      if (pos > code) { return false }
      pos += set[i + 1];
      if (pos >= code) { return true }
    }
    return false
  }

  // Test whether a given character code starts an identifier.

  function isIdentifierStart(code, astral) {
    if (code < 65) { return code === 36 }
    if (code < 91) { return true }
    if (code < 97) { return code === 95 }
    if (code < 123) { return true }
    if (code <= 0xffff) { return code >= 0xaa && nonASCIIidentifierStart.test(String.fromCharCode(code)) }
    if (astral === false) { return false }
    return isInAstralSet(code, astralIdentifierStartCodes)
  }

  // Test whether a given character is part of an identifier.

  function isIdentifierChar(code, astral) {
    if (code < 48) { return code === 36 }
    if (code < 58) { return true }
    if (code < 65) { return false }
    if (code < 91) { return true }
    if (code < 97) { return code === 95 }
    if (code < 123) { return true }
    if (code <= 0xffff) { return code >= 0xaa && nonASCIIidentifier.test(String.fromCharCode(code)) }
    if (astral === false) { return false }
    return isInAstralSet(code, astralIdentifierStartCodes) || isInAstralSet(code, astralIdentifierCodes)
  }

  // ## Token types

  // The assignment of fine-grained, information-carrying type objects
  // allows the tokenizer to store the information it has about a
  // token in a way that is very cheap for the parser to look up.

  // All token type variables start with an underscore, to make them
  // easy to recognize.

  // The `beforeExpr` property is used to disambiguate between regular
  // expressions and divisions. It is set on all token types that can
  // be followed by an expression (thus, a slash after them would be a
  // regular expression).
  //
  // The `startsExpr` property is used to check if the token ends a
  // `yield` expression. It is set on all token types that either can
  // directly start an expression (like a quotation mark) or can
  // continue an expression (like the body of a string).
  //
  // `isLoop` marks a keyword as starting a loop, which is important
  // to know when parsing a label, in order to allow or disallow
  // continue jumps to that label.

  var TokenType = function TokenType(label, conf) {
    if ( conf === void 0 ) conf = {};

    this.label = label;
    this.keyword = conf.keyword;
    this.beforeExpr = !!conf.beforeExpr;
    this.startsExpr = !!conf.startsExpr;
    this.isLoop = !!conf.isLoop;
    this.isAssign = !!conf.isAssign;
    this.prefix = !!conf.prefix;
    this.postfix = !!conf.postfix;
    this.binop = conf.binop || null;
    this.updateContext = null;
  };

  function binop(name, prec) {
    return new TokenType(name, {beforeExpr: true, binop: prec})
  }
  var beforeExpr = {beforeExpr: true}, startsExpr = {startsExpr: true};

  // Map keyword names to token types.

  var keywords = {};

  // Succinct definitions of keyword token types
  function kw(name, options) {
    if ( options === void 0 ) options = {};

    options.keyword = name;
    return keywords[name] = new TokenType(name, options)
  }

  var types$1 = {
    num: new TokenType("num", startsExpr),
    regexp: new TokenType("regexp", startsExpr),
    string: new TokenType("string", startsExpr),
    name: new TokenType("name", startsExpr),
    privateId: new TokenType("privateId", startsExpr),
    eof: new TokenType("eof"),

    // Punctuation token types.
    bracketL: new TokenType("[", {beforeExpr: true, startsExpr: true}),
    bracketR: new TokenType("]"),
    braceL: new TokenType("{", {beforeExpr: true, startsExpr: true}),
    braceR: new TokenType("}"),
    parenL: new TokenType("(", {beforeExpr: true, startsExpr: true}),
    parenR: new TokenType(")"),
    comma: new TokenType(",", beforeExpr),
    semi: new TokenType(";", beforeExpr),
    colon: new TokenType(":", beforeExpr),
    dot: new TokenType("."),
    question: new TokenType("?", beforeExpr),
    questionDot: new TokenType("?."),
    arrow: new TokenType("=>", beforeExpr),
    template: new TokenType("template"),
    invalidTemplate: new TokenType("invalidTemplate"),
    ellipsis: new TokenType("...", beforeExpr),
    backQuote: new TokenType("`", startsExpr),
    dollarBraceL: new TokenType("${", {beforeExpr: true, startsExpr: true}),

    // Operators. These carry several kinds of properties to help the
    // parser use them properly (the presence of these properties is
    // what categorizes them as operators).
    //
    // `binop`, when present, specifies that this operator is a binary
    // operator, and will refer to its precedence.
    //
    // `prefix` and `postfix` mark the operator as a prefix or postfix
    // unary operator.
    //
    // `isAssign` marks all of `=`, `+=`, `-=` etcetera, which act as
    // binary operators with a very low precedence, that should result
    // in AssignmentExpression nodes.

    eq: new TokenType("=", {beforeExpr: true, isAssign: true}),
    assign: new TokenType("_=", {beforeExpr: true, isAssign: true}),
    incDec: new TokenType("++/--", {prefix: true, postfix: true, startsExpr: true}),
    prefix: new TokenType("!/~", {beforeExpr: true, prefix: true, startsExpr: true}),
    logicalOR: binop("||", 1),
    logicalAND: binop("&&", 2),
    bitwiseOR: binop("|", 3),
    bitwiseXOR: binop("^", 4),
    bitwiseAND: binop("&", 5),
    equality: binop("==/!=/===/!==", 6),
    relational: binop("</>/<=/>=", 7),
    bitShift: binop("<</>>/>>>", 8),
    plusMin: new TokenType("+/-", {beforeExpr: true, binop: 9, prefix: true, startsExpr: true}),
    modulo: binop("%", 10),
    star: binop("*", 10),
    slash: binop("/", 10),
    starstar: new TokenType("**", {beforeExpr: true}),
    coalesce: binop("??", 1),

    // Keyword token types.
    _break: kw("break"),
    _case: kw("case", beforeExpr),
    _catch: kw("catch"),
    _continue: kw("continue"),
    _debugger: kw("debugger"),
    _default: kw("default", beforeExpr),
    _do: kw("do", {isLoop: true, beforeExpr: true}),
    _else: kw("else", beforeExpr),
    _finally: kw("finally"),
    _for: kw("for", {isLoop: true}),
    _function: kw("function", startsExpr),
    _if: kw("if"),
    _return: kw("return", beforeExpr),
    _switch: kw("switch"),
    _throw: kw("throw", beforeExpr),
    _try: kw("try"),
    _var: kw("var"),
    _const: kw("const"),
    _while: kw("while", {isLoop: true}),
    _with: kw("with"),
    _new: kw("new", {beforeExpr: true, startsExpr: true}),
    _this: kw("this", startsExpr),
    _super: kw("super", startsExpr),
    _class: kw("class", startsExpr),
    _extends: kw("extends", beforeExpr),
    _export: kw("export"),
    _import: kw("import", startsExpr),
    _null: kw("null", startsExpr),
    _true: kw("true", startsExpr),
    _false: kw("false", startsExpr),
    _in: kw("in", {beforeExpr: true, binop: 7}),
    _instanceof: kw("instanceof", {beforeExpr: true, binop: 7}),
    _typeof: kw("typeof", {beforeExpr: true, prefix: true, startsExpr: true}),
    _void: kw("void", {beforeExpr: true, prefix: true, startsExpr: true}),
    _delete: kw("delete", {beforeExpr: true, prefix: true, startsExpr: true})
  };

  // Matches a whole line break (where CRLF is considered a single
  // line break). Used to count lines.

  var lineBreak = /\r\n?|\n|\u2028|\u2029/;
  var lineBreakG = new RegExp(lineBreak.source, "g");

  function isNewLine(code) {
    return code === 10 || code === 13 || code === 0x2028 || code === 0x2029
  }

  function nextLineBreak(code, from, end) {
    if ( end === void 0 ) end = code.length;

    for (var i = from; i < end; i++) {
      var next = code.charCodeAt(i);
      if (isNewLine(next))
        { return i < end - 1 && next === 13 && code.charCodeAt(i + 1) === 10 ? i + 2 : i + 1 }
    }
    return -1
  }

  var nonASCIIwhitespace = /[\u1680\u2000-\u200a\u202f\u205f\u3000\ufeff]/;

  var skipWhiteSpace = /(?:\s|\/\/.*|\/\*[^]*?\*\/)*/g;

  var ref = Object.prototype;
  var hasOwnProperty = ref.hasOwnProperty;
  var toString = ref.toString;

  var hasOwn = Object.hasOwn || (function (obj, propName) { return (
    hasOwnProperty.call(obj, propName)
  ); });

  var isArray = Array.isArray || (function (obj) { return (
    toString.call(obj) === "[object Array]"
  ); });

  var regexpCache = Object.create(null);

  function wordsRegexp(words) {
    return regexpCache[words] || (regexpCache[words] = new RegExp("^(?:" + words.replace(/ /g, "|") + ")$"))
  }

  function codePointToString(code) {
    // UTF-16 Decoding
    if (code <= 0xFFFF) { return String.fromCharCode(code) }
    code -= 0x10000;
    return String.fromCharCode((code >> 10) + 0xD800, (code & 1023) + 0xDC00)
  }

  var loneSurrogate = /(?:[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF])/;

  // These are used when `options.locations` is on, for the
  // `startLoc` and `endLoc` properties.

  var Position = function Position(line, col) {
    this.line = line;
    this.column = col;
  };

  Position.prototype.offset = function offset (n) {
    return new Position(this.line, this.column + n)
  };

  var SourceLocation = function SourceLocation(p, start, end) {
    this.start = start;
    this.end = end;
    if (p.sourceFile !== null) { this.source = p.sourceFile; }
  };

  // The `getLineInfo` function is mostly useful when the
  // `locations` option is off (for performance reasons) and you
  // want to find the line/column position for a given character
  // offset. `input` should be the code string that the offset refers
  // into.

  function getLineInfo(input, offset) {
    for (var line = 1, cur = 0;;) {
      var nextBreak = nextLineBreak(input, cur, offset);
      if (nextBreak < 0) { return new Position(line, offset - cur) }
      ++line;
      cur = nextBreak;
    }
  }

  // A second argument must be given to configure the parser process.
  // These options are recognized (only `ecmaVersion` is required):

  var defaultOptions = {
    // `ecmaVersion` indicates the ECMAScript version to parse. Must be
    // either 3, 5, 6 (or 2015), 7 (2016), 8 (2017), 9 (2018), 10
    // (2019), 11 (2020), 12 (2021), 13 (2022), 14 (2023), or `"latest"`
    // (the latest version the library supports). This influences
    // support for strict mode, the set of reserved words, and support
    // for new syntax features.
    ecmaVersion: null,
    // `sourceType` indicates the mode the code should be parsed in.
    // Can be either `"script"`, `"module"` or `"commonjs"`. This influences global
    // strict mode and parsing of `import` and `export` declarations.
    sourceType: "script",
    // When set to true, enable strict parsing mode even if `sourceType`
    // is `"script"`.
    strict: false,
    // `onInsertedSemicolon` can be a callback that will be called when
    // a semicolon is automatically inserted. It will be passed the
    // position of the inserted semicolon as an offset, and if
    // `locations` is enabled, it is given the location as a `{line,
    // column}` object as second argument.
    onInsertedSemicolon: null,
    // `onTrailingComma` is similar to `onInsertedSemicolon`, but for
    // trailing commas.
    onTrailingComma: null,
    // By default, reserved words are only enforced if ecmaVersion >= 5.
    // Set `allowReserved` to a boolean value to explicitly turn this on
    // an off. When this option has the value "never", reserved words
    // and keywords can also not be used as property names.
    allowReserved: null,
    // When enabled, a return at the top level is not considered an
    // error.
    allowReturnOutsideFunction: false,
    // When enabled, import/export statements are not constrained to
    // appearing at the top of the program, and an import.meta expression
    // in a script isn't considered an error.
    allowImportExportEverywhere: false,
    // By default, await identifiers are allowed to appear at the top-level scope only if ecmaVersion >= 2022.
    // When enabled, await identifiers are allowed to appear at the top-level scope,
    // but they are still not allowed in non-async functions.
    allowAwaitOutsideFunction: null,
    // When enabled, super identifiers are not constrained to
    // appearing in methods and do not raise an error when they appear elsewhere.
    allowSuperOutsideMethod: null,
    // When enabled, hashbang directive in the beginning of file is
    // allowed and treated as a line comment. Enabled by default when
    // `ecmaVersion` >= 2023.
    allowHashBang: false,
    // By default, the parser will verify that private properties are
    // only used in places where they are valid and have been declared.
    // Set this to false to turn such checks off.
    checkPrivateFields: true,
    // When `locations` is on, `loc` properties holding objects with
    // `start` and `end` properties in `{line, column}` form (with
    // line being 1-based and column 0-based) will be attached to the
    // nodes.
    locations: false,
    // A function can be passed as `onToken` option, which will
    // cause Acorn to call that function with object in the same
    // format as tokens returned from `tokenizer().getToken()`. Note
    // that you are not allowed to call the parser from the
    // callback—that will corrupt its internal state.
    onToken: null,
    // A function can be passed as `onComment` option, which will
    // cause Acorn to call that function with `(block, text, start,
    // end)` parameters whenever a comment is skipped. `block` is a
    // boolean indicating whether this is a block (`/* */`) comment,
    // `text` is the content of the comment, and `start` and `end` are
    // character offsets that denote the start and end of the comment.
    // When the `locations` option is on, two more parameters are
    // passed, the full `{line, column}` locations of the start and
    // end of the comments. Note that you are not allowed to call the
    // parser from the callback—that will corrupt its internal state.
    // When this option has an array as value, objects representing the
    // comments are pushed to it.
    onComment: null,
    // Nodes have their start and end characters offsets recorded in
    // `start` and `end` properties (directly on the node, rather than
    // the `loc` object, which holds line/column data. To also add a
    // [semi-standardized][range] `range` property holding a `[start,
    // end]` array with the same numbers, set the `ranges` option to
    // `true`.
    //
    // [range]: https://bugzilla.mozilla.org/show_bug.cgi?id=745678
    ranges: false,
    // It is possible to parse multiple files into a single AST by
    // passing the tree produced by parsing the first file as
    // `program` option in subsequent parses. This will add the
    // toplevel forms of the parsed file to the `Program` (top) node
    // of an existing parse tree.
    program: null,
    // When `locations` is on, you can pass this to record the source
    // file in every node's `loc` object.
    sourceFile: null,
    // This value, if given, is stored in every node, whether
    // `locations` is on or off.
    directSourceFile: null,
    // When enabled, parenthesized expressions are represented by
    // (non-standard) ParenthesizedExpression nodes
    preserveParens: false
  };

  // Interpret and default an options object

  var warnedAboutEcmaVersion = false;

  function getOptions(opts) {
    var options = {};

    for (var opt in defaultOptions)
      { options[opt] = opts && hasOwn(opts, opt) ? opts[opt] : defaultOptions[opt]; }

    if (options.ecmaVersion === "latest") {
      options.ecmaVersion = 1e8;
    } else if (options.ecmaVersion == null) {
      if (!warnedAboutEcmaVersion && typeof console === "object" && console.warn) {
        warnedAboutEcmaVersion = true;
        console.warn("Since Acorn 8.0.0, options.ecmaVersion is required.\nDefaulting to 2020, but this will stop working in the future.");
      }
      options.ecmaVersion = 11;
    } else if (options.ecmaVersion >= 2015) {
      options.ecmaVersion -= 2009;
    }

    if (options.allowReserved == null)
      { options.allowReserved = options.ecmaVersion < 5; }

    if (!opts || opts.allowHashBang == null)
      { options.allowHashBang = options.ecmaVersion >= 14; }

    if (isArray(options.onToken)) {
      var tokens = options.onToken;
      options.onToken = function (token) { return tokens.push(token); };
    }
    if (isArray(options.onComment))
      { options.onComment = pushComment(options, options.onComment); }

    if (options.sourceType === "commonjs" && options.allowAwaitOutsideFunction)
      { throw new Error("Cannot use allowAwaitOutsideFunction with sourceType: commonjs") }

    return options
  }

  function pushComment(options, array) {
    return function(block, text, start, end, startLoc, endLoc) {
      var comment = {
        type: block ? "Block" : "Line",
        value: text,
        start: start,
        end: end
      };
      if (options.locations)
        { comment.loc = new SourceLocation(this, startLoc, endLoc); }
      if (options.ranges)
        { comment.range = [start, end]; }
      array.push(comment);
    }
  }

  // Each scope gets a bitset that may contain these flags
  var
      SCOPE_TOP = 1,
      SCOPE_FUNCTION = 2,
      SCOPE_ASYNC = 4,
      SCOPE_GENERATOR = 8,
      SCOPE_ARROW = 16,
      SCOPE_SIMPLE_CATCH = 32,
      SCOPE_SUPER = 64,
      SCOPE_DIRECT_SUPER = 128,
      SCOPE_CLASS_STATIC_BLOCK = 256,
      SCOPE_CLASS_FIELD_INIT = 512,
      SCOPE_SWITCH = 1024,
      SCOPE_VAR = SCOPE_TOP | SCOPE_FUNCTION | SCOPE_CLASS_STATIC_BLOCK;

  function functionFlags(async, generator) {
    return SCOPE_FUNCTION | (async ? SCOPE_ASYNC : 0) | (generator ? SCOPE_GENERATOR : 0)
  }

  // Used in checkLVal* and declareName to determine the type of a binding
  var
      BIND_NONE = 0, // Not a binding
      BIND_VAR = 1, // Var-style binding
      BIND_LEXICAL = 2, // Let- or const-style binding
      BIND_FUNCTION = 3, // Function declaration
      BIND_SIMPLE_CATCH = 4, // Simple (identifier pattern) catch binding
      BIND_OUTSIDE = 5; // Special case for function names as bound inside the function

  var Parser = function Parser(options, input, startPos) {
    this.options = options = getOptions(options);
    this.sourceFile = options.sourceFile;
    this.keywords = wordsRegexp(keywords$1[options.ecmaVersion >= 6 ? 6 : options.sourceType === "module" ? "5module" : 5]);
    var reserved = "";
    if (options.allowReserved !== true) {
      reserved = reservedWords[options.ecmaVersion >= 6 ? 6 : options.ecmaVersion === 5 ? 5 : 3];
      if (options.sourceType === "module") { reserved += " await"; }
    }
    this.reservedWords = wordsRegexp(reserved);
    var reservedStrict = (reserved ? reserved + " " : "") + reservedWords.strict;
    this.reservedWordsStrict = wordsRegexp(reservedStrict);
    this.reservedWordsStrictBind = wordsRegexp(reservedStrict + " " + reservedWords.strictBind);
    this.input = String(input);

    // Used to signal to callers of `readWord1` whether the word
    // contained any escape sequences. This is needed because words with
    // escape sequences must not be interpreted as keywords.
    this.containsEsc = false;

    // Set up token state

    // The current position of the tokenizer in the input.
    if (startPos) {
      this.pos = startPos;
      this.lineStart = this.input.lastIndexOf("\n", startPos - 1) + 1;
      this.curLine = this.input.slice(0, this.lineStart).split(lineBreak).length;
    } else {
      this.pos = this.lineStart = 0;
      this.curLine = 1;
    }

    // Properties of the current token:
    // Its type
    this.type = types$1.eof;
    // For tokens that include more information than their type, the value
    this.value = null;
    // Its start and end offset
    this.start = this.end = this.pos;
    // And, if locations are used, the {line, column} object
    // corresponding to those offsets
    this.startLoc = this.endLoc = this.curPosition();

    // Position information for the previous token
    this.lastTokEndLoc = this.lastTokStartLoc = null;
    this.lastTokStart = this.lastTokEnd = this.pos;

    // The context stack is used to superficially track syntactic
    // context to predict whether a regular expression is allowed in a
    // given position.
    this.context = this.initialContext();
    this.exprAllowed = true;

    // Figure out if it's a module code.
    this.inModule = options.sourceType === "module";
    this.strict = this.inModule || options.strict === true || this.strictDirective(this.pos);

    // Used to signify the start of a potential arrow function
    this.potentialArrowAt = -1;
    this.potentialArrowInForAwait = false;

    // Positions to delayed-check that yield/await does not exist in default parameters.
    this.yieldPos = this.awaitPos = this.awaitIdentPos = 0;
    // Labels in scope.
    this.labels = [];
    // Thus-far undefined exports.
    this.undefinedExports = Object.create(null);

    // If enabled, skip leading hashbang line.
    if (this.pos === 0 && options.allowHashBang && this.input.slice(0, 2) === "#!")
      { this.skipLineComment(2); }

    // Scope tracking for duplicate variable names (see scope.js)
    this.scopeStack = [];
    this.enterScope(
      this.options.sourceType === "commonjs"
        // In commonjs, the top-level scope behaves like a function scope
        ? SCOPE_FUNCTION
        : SCOPE_TOP
    );

    // For RegExp validation
    this.regexpState = null;

    // The stack of private names.
    // Each element has two properties: 'declared' and 'used'.
    // When it exited from the outermost class definition, all used private names must be declared.
    this.privateNameStack = [];
  };

  var prototypeAccessors = { inFunction: { configurable: true },inGenerator: { configurable: true },inAsync: { configurable: true },canAwait: { configurable: true },allowReturn: { configurable: true },allowSuper: { configurable: true },allowDirectSuper: { configurable: true },treatFunctionsAsVar: { configurable: true },allowNewDotTarget: { configurable: true },allowUsing: { configurable: true },inClassStaticBlock: { configurable: true } };

  Parser.prototype.parse = function parse () {
      var this$1$1 = this;

    var node = this.options.program || this.startNode();
    this.nextToken();
    return this.catchStackOverflow(function () { return this$1$1.parseTopLevel(node); })
  };

  prototypeAccessors.inFunction.get = function () { return (this.currentVarScope().flags & SCOPE_FUNCTION) > 0 };

  prototypeAccessors.inGenerator.get = function () { return (this.currentVarScope().flags & SCOPE_GENERATOR) > 0 };

  prototypeAccessors.inAsync.get = function () { return (this.currentVarScope().flags & SCOPE_ASYNC) > 0 };

  prototypeAccessors.canAwait.get = function () {
    for (var i = this.scopeStack.length - 1; i >= 0; i--) {
      var ref = this.scopeStack[i];
        var flags = ref.flags;
      if (flags & (SCOPE_CLASS_STATIC_BLOCK | SCOPE_CLASS_FIELD_INIT)) { return false }
      if (flags & SCOPE_FUNCTION) { return (flags & SCOPE_ASYNC) > 0 }
    }
    return (this.inModule && this.options.ecmaVersion >= 13) || this.options.allowAwaitOutsideFunction
  };

  prototypeAccessors.allowReturn.get = function () {
    if (this.inFunction) { return true }
    if (this.options.allowReturnOutsideFunction && this.currentVarScope().flags & SCOPE_TOP) { return true }
    return false
  };

  prototypeAccessors.allowSuper.get = function () {
    var ref = this.currentThisScope();
      var flags = ref.flags;
    return (flags & SCOPE_SUPER) > 0 || this.options.allowSuperOutsideMethod
  };

  prototypeAccessors.allowDirectSuper.get = function () { return (this.currentThisScope().flags & SCOPE_DIRECT_SUPER) > 0 };

  prototypeAccessors.treatFunctionsAsVar.get = function () { return this.treatFunctionsAsVarInScope(this.currentScope()) };

  prototypeAccessors.allowNewDotTarget.get = function () {
    for (var i = this.scopeStack.length - 1; i >= 0; i--) {
      var ref = this.scopeStack[i];
        var flags = ref.flags;
      if (flags & (SCOPE_CLASS_STATIC_BLOCK | SCOPE_CLASS_FIELD_INIT) ||
          ((flags & SCOPE_FUNCTION) && !(flags & SCOPE_ARROW))) { return true }
    }
    return false
  };

  prototypeAccessors.allowUsing.get = function () {
    var ref = this.currentScope();
      var flags = ref.flags;
    if (flags & SCOPE_SWITCH) { return false }
    if (!this.inModule && flags & SCOPE_TOP) { return false }
    return true
  };

  prototypeAccessors.inClassStaticBlock.get = function () {
    return (this.currentVarScope().flags & SCOPE_CLASS_STATIC_BLOCK) > 0
  };

  Parser.extend = function extend () {
      var plugins = [], len = arguments.length;
      while ( len-- ) plugins[ len ] = arguments[ len ];

    var cls = this;
    for (var i = 0; i < plugins.length; i++) { cls = plugins[i](cls); }
    return cls
  };

  Parser.parse = function parse (input, options) {
    return new this(options, input).parse()
  };

  Parser.parseExpressionAt = function parseExpressionAt (input, pos, options) {
    var parser = new this(options, input, pos);
    parser.nextToken();
    return parser.parseExpression()
  };

  Parser.tokenizer = function tokenizer (input, options) {
    return new this(options, input)
  };

  Object.defineProperties( Parser.prototype, prototypeAccessors );

  var pp$9 = Parser.prototype;

  // ## Parser utilities

  var literal = /^(?:'((?:\\[^]|[^'\\])*?)'|"((?:\\[^]|[^"\\])*?)")/;
  pp$9.strictDirective = function(start) {
    if (this.options.ecmaVersion < 5) { return false }
    for (;;) {
      // Try to find string literal.
      skipWhiteSpace.lastIndex = start;
      start += skipWhiteSpace.exec(this.input)[0].length;
      var match = literal.exec(this.input.slice(start));
      if (!match) { return false }
      if ((match[1] || match[2]) === "use strict") {
        skipWhiteSpace.lastIndex = start + match[0].length;
        var spaceAfter = skipWhiteSpace.exec(this.input), end = spaceAfter.index + spaceAfter[0].length;
        var next = this.input.charAt(end);
        return next === ";" || next === "}" ||
          (lineBreak.test(spaceAfter[0]) &&
           !(/[(`.[+\-/*%<>=,?^&]/.test(next) || next === "!" && this.input.charAt(end + 1) === "="))
      }
      start += match[0].length;

      // Skip semicolon, if any.
      skipWhiteSpace.lastIndex = start;
      start += skipWhiteSpace.exec(this.input)[0].length;
      if (this.input[start] === ";")
        { start++; }
    }
  };

  // Predicate that tests whether the next token is of the given
  // type, and if yes, consumes it as a side effect.

  pp$9.eat = function(type) {
    if (this.type === type) {
      this.next();
      return true
    } else {
      return false
    }
  };

  // Tests whether parsed token is a contextual keyword.

  pp$9.isContextual = function(name) {
    return this.type === types$1.name && this.value === name && !this.containsEsc
  };

  // Consumes contextual keyword if possible.

  pp$9.eatContextual = function(name) {
    if (!this.isContextual(name)) { return false }
    this.next();
    return true
  };

  pp$9.catchStackOverflow = function(f) {
    try {
      return f()
    } catch (e) {
      if (e instanceof Error && (/\bstack\b.*\b(exceeded|overflow)\b/i.test(e.message) || /\btoo much recursion\b/i.test(e.message)))
        { this.raise(this.start, "Not enough stack space to parse input"); }
      else
        { throw e }
    }
  };

  // Asserts that following token is given contextual keyword.

  pp$9.expectContextual = function(name) {
    if (!this.eatContextual(name)) { this.unexpected(); }
  };

  // Test whether a semicolon can be inserted at the current position.

  pp$9.canInsertSemicolon = function() {
    return this.type === types$1.eof ||
      this.type === types$1.braceR ||
      lineBreak.test(this.input.slice(this.lastTokEnd, this.start))
  };

  pp$9.insertSemicolon = function() {
    if (this.canInsertSemicolon()) {
      if (this.options.onInsertedSemicolon)
        { this.options.onInsertedSemicolon(this.lastTokEnd, this.lastTokEndLoc); }
      return true
    }
  };

  // Consume a semicolon, or, failing that, see if we are allowed to
  // pretend that there is a semicolon at this position.

  pp$9.semicolon = function() {
    if (!this.eat(types$1.semi) && !this.insertSemicolon()) { this.unexpected(); }
  };

  pp$9.afterTrailingComma = function(tokType, notNext) {
    if (this.type === tokType) {
      if (this.options.onTrailingComma)
        { this.options.onTrailingComma(this.lastTokStart, this.lastTokStartLoc); }
      if (!notNext)
        { this.next(); }
      return true
    }
  };

  // Expect a token of a given type. If found, consume it, otherwise,
  // raise an unexpected token error.

  pp$9.expect = function(type) {
    this.eat(type) || this.unexpected();
  };

  // Raise an unexpected token error.

  pp$9.unexpected = function(pos) {
    this.raise(pos != null ? pos : this.start, "Unexpected token");
  };

  var DestructuringErrors = function DestructuringErrors() {
    this.shorthandAssign =
    this.trailingComma =
    this.parenthesizedAssign =
    this.parenthesizedBind =
    this.doubleProto =
      -1;
  };

  pp$9.checkPatternErrors = function(refDestructuringErrors, isAssign) {
    if (!refDestructuringErrors) { return }
    if (refDestructuringErrors.trailingComma > -1)
      { this.raiseRecoverable(refDestructuringErrors.trailingComma, "Comma is not permitted after the rest element"); }
    var parens = isAssign ? refDestructuringErrors.parenthesizedAssign : refDestructuringErrors.parenthesizedBind;
    if (parens > -1) { this.raiseRecoverable(parens, isAssign ? "Assigning to rvalue" : "Parenthesized pattern"); }
  };

  pp$9.checkExpressionErrors = function(refDestructuringErrors, andThrow) {
    if (!refDestructuringErrors) { return false }
    var shorthandAssign = refDestructuringErrors.shorthandAssign;
    var doubleProto = refDestructuringErrors.doubleProto;
    if (!andThrow) { return shorthandAssign >= 0 || doubleProto >= 0 }
    if (shorthandAssign >= 0)
      { this.raise(shorthandAssign, "Shorthand property assignments are valid only in destructuring patterns"); }
    if (doubleProto >= 0)
      { this.raiseRecoverable(doubleProto, "Redefinition of __proto__ property"); }
  };

  pp$9.checkYieldAwaitInDefaultParams = function() {
    if (this.yieldPos && (!this.awaitPos || this.yieldPos < this.awaitPos))
      { this.raise(this.yieldPos, "Yield expression cannot be a default value"); }
    if (this.awaitPos)
      { this.raise(this.awaitPos, "Await expression cannot be a default value"); }
  };

  pp$9.isSimpleAssignTarget = function(expr) {
    if (expr.type === "ParenthesizedExpression")
      { return this.isSimpleAssignTarget(expr.expression) }
    return expr.type === "Identifier" || expr.type === "MemberExpression"
  };

  var pp$8 = Parser.prototype;

  // ### Statement parsing

  // Parse a program. Initializes the parser, reads any number of
  // statements, and wraps them in a Program node.  Optionally takes a
  // `program` argument.  If present, the statements will be appended
  // to its body instead of creating a new node.

  pp$8.parseTopLevel = function(node) {
    var exports$1 = Object.create(null);
    if (!node.body) { node.body = []; }
    while (this.type !== types$1.eof) {
      var stmt = this.parseStatement(null, true, exports$1);
      node.body.push(stmt);
    }
    if (this.inModule)
      { for (var i = 0, list = Object.keys(this.undefinedExports); i < list.length; i += 1)
        {
          var name = list[i];

          this.raiseRecoverable(this.undefinedExports[name].start, ("Export '" + name + "' is not defined"));
        } }
    this.adaptDirectivePrologue(node.body);
    this.next();
    node.sourceType = this.options.sourceType === "commonjs" ? "script" : this.options.sourceType;
    return this.finishNode(node, "Program")
  };

  var loopLabel = {kind: "loop"}, switchLabel = {kind: "switch"};

  pp$8.isLet = function(context) {
    if (this.options.ecmaVersion < 6 || !this.isContextual("let")) { return false }
    skipWhiteSpace.lastIndex = this.pos;
    var skip = skipWhiteSpace.exec(this.input);
    var next = this.pos + skip[0].length, nextCh = this.fullCharCodeAt(next);
    // For ambiguous cases, determine if a LexicalDeclaration (or only a
    // Statement) is allowed here. If context is not empty then only a Statement
    // is allowed. However, `let [` is an explicit negative lookahead for
    // ExpressionStatement, so special-case it first.
    if (nextCh === 91 || nextCh === 92) { return true } // '[', '\'
    if (context) { return false }

    if (nextCh === 123) { return true } // '{'
    if (isIdentifierStart(nextCh)) {
      var start = next;
      do { next += nextCh <= 0xffff ? 1 : 2; }
      while (isIdentifierChar(nextCh = this.fullCharCodeAt(next)))
      if (nextCh === 92) { return true }
      var ident = this.input.slice(start, next);
      if (!keywordRelationalOperator.test(ident)) { return true }
    }
    return false
  };

  // check 'async [no LineTerminator here] function'
  // - 'async /*foo*/ function' is OK.
  // - 'async /*\n*/ function' is invalid.
  pp$8.isAsyncFunction = function() {
    if (this.options.ecmaVersion < 8 || !this.isContextual("async"))
      { return false }

    skipWhiteSpace.lastIndex = this.pos;
    var skip = skipWhiteSpace.exec(this.input);
    var next = this.pos + skip[0].length, after;
    return !lineBreak.test(this.input.slice(this.pos, next)) &&
      this.input.slice(next, next + 8) === "function" &&
      (next + 8 === this.input.length ||
       !(isIdentifierChar(after = this.fullCharCodeAt(next + 8)) || after === 92 /* '\' */))
  };

  pp$8.isUsingKeyword = function(isAwaitUsing, isFor) {
    if (this.options.ecmaVersion < 17 || !this.isContextual(isAwaitUsing ? "await" : "using"))
      { return false }

    skipWhiteSpace.lastIndex = this.pos;
    var skip = skipWhiteSpace.exec(this.input);
    var next = this.pos + skip[0].length;

    if (lineBreak.test(this.input.slice(this.pos, next))) { return false }

    if (isAwaitUsing) {
      var usingEndPos = next + 5 /* using */, after;
      if (this.input.slice(next, usingEndPos) !== "using" ||
        usingEndPos === this.input.length ||
        isIdentifierChar(after = this.fullCharCodeAt(usingEndPos)) ||
        after === 92 /* '\' */
      ) { return false }

      skipWhiteSpace.lastIndex = usingEndPos;
      var skipAfterUsing = skipWhiteSpace.exec(this.input);
      next = usingEndPos + skipAfterUsing[0].length;
      if (skipAfterUsing && lineBreak.test(this.input.slice(usingEndPos, next))) { return false }
    }

    var ch = this.fullCharCodeAt(next);
    if (!isIdentifierStart(ch) && ch !== 92 /* '\' */) { return false }
    var idStart = next;
    do { next += ch <= 0xffff ? 1 : 2; }
    while (isIdentifierChar(ch = this.fullCharCodeAt(next)))
    if (ch === 92) { return true }
    var id = this.input.slice(idStart, next);
    if (keywordRelationalOperator.test(id)) { return false }
    if (isFor && !isAwaitUsing && id === "of") {
      // Look ahead for using declaration with initializer, i.e., `for (using of = ...)`
      skipWhiteSpace.lastIndex = next;
      var skipAfterOf = skipWhiteSpace.exec(this.input);
      next = next + skipAfterOf[0].length;
      if (this.input.charCodeAt(next) !== 61 /* '=' */ ||
        // Check for ==, === and => operators
        (ch = this.input.charCodeAt(next + 1)) === 61 /* '=' */ || ch === 62 /* '>' */) {
        return false
      }
    }
    return true
  };

  pp$8.isAwaitUsing = function(isFor) {
    return this.isUsingKeyword(true, isFor)
  };

  pp$8.isUsing = function(isFor) {
    return this.isUsingKeyword(false, isFor)
  };

  // Parse a single statement.
  //
  // If expecting a statement and finding a slash operator, parse a
  // regular expression literal. This is to handle cases like
  // `if (foo) /blah/.exec(foo)`, where looking at the previous token
  // does not help.

  pp$8.parseStatement = function(context, topLevel, exports$1) {
    var starttype = this.type, node = this.startNode(), kind;

    if (this.isLet(context)) {
      starttype = types$1._var;
      kind = "let";
    }

    // Most types of statements are recognized by the keyword they
    // start with. Many are trivial to parse, some require a bit of
    // complexity.

    switch (starttype) {
    case types$1._break: case types$1._continue: return this.parseBreakContinueStatement(node, starttype.keyword)
    case types$1._debugger: return this.parseDebuggerStatement(node)
    case types$1._do: return this.parseDoStatement(node)
    case types$1._for: return this.parseForStatement(node)
    case types$1._function:
      // Function as sole body of either an if statement or a labeled statement
      // works, but not when it is part of a labeled statement that is the sole
      // body of an if statement.
      if ((context && (this.strict || context !== "if" && context !== "label")) && this.options.ecmaVersion >= 6) { this.unexpected(); }
      return this.parseFunctionStatement(node, false, !context)
    case types$1._class:
      if (context) { this.unexpected(); }
      return this.parseClass(node, true)
    case types$1._if: return this.parseIfStatement(node)
    case types$1._return: return this.parseReturnStatement(node)
    case types$1._switch: return this.parseSwitchStatement(node)
    case types$1._throw: return this.parseThrowStatement(node)
    case types$1._try: return this.parseTryStatement(node)
    case types$1._const: case types$1._var:
      kind = kind || this.value;
      if (context && kind !== "var") { this.unexpected(); }
      return this.parseVarStatement(node, kind)
    case types$1._while: return this.parseWhileStatement(node)
    case types$1._with: return this.parseWithStatement(node)
    case types$1.braceL: return this.parseBlock(true, node)
    case types$1.semi: return this.parseEmptyStatement(node)
    case types$1._export:
    case types$1._import:
      if (this.options.ecmaVersion > 10 && starttype === types$1._import) {
        skipWhiteSpace.lastIndex = this.pos;
        var skip = skipWhiteSpace.exec(this.input);
        var next = this.pos + skip[0].length, nextCh = this.input.charCodeAt(next);
        if (nextCh === 40 || nextCh === 46) // '(' or '.'
          { return this.parseExpressionStatement(node, this.parseExpression()) }
      }

      if (!this.options.allowImportExportEverywhere) {
        if (!topLevel)
          { this.raise(this.start, "'import' and 'export' may only appear at the top level"); }
        if (!this.inModule)
          { this.raise(this.start, "'import' and 'export' may appear only with 'sourceType: module'"); }
      }
      return starttype === types$1._import ? this.parseImport(node) : this.parseExport(node, exports$1)

      // If the statement does not start with a statement keyword or a
      // brace, it's an ExpressionStatement or LabeledStatement. We
      // simply start parsing an expression, and afterwards, if the
      // next token is a colon and the expression was a simple
      // Identifier node, we switch to interpreting it as a label.
    default:
      if (this.isAsyncFunction()) {
        if (context) { this.unexpected(); }
        this.next();
        return this.parseFunctionStatement(node, true, !context)
      }

      var usingKind = this.isAwaitUsing(false) ? "await using" : this.isUsing(false) ? "using" : null;
      if (usingKind) {
        if (!this.allowUsing) {
          this.raise(this.start, "Using declaration cannot appear in the top level when source type is `script` or in the bare case statement");
        }
        if (context) {
          // Cases like `for (;;) using x = ...;`, `if (true) await using x = ...;`, etc. are not allowed.
          this.raise(this.start, "Using declaration is not allowed in single-statement positions");
        }
        if (usingKind === "await using") {
          if (!this.canAwait) {
            this.raise(this.start, "Await using cannot appear outside of async function");
          }
          this.next();
        }
        this.next();
        this.parseVar(node, false, usingKind);
        this.semicolon();
        return this.finishNode(node, "VariableDeclaration")
      }

      var maybeName = this.value, expr = this.parseExpression();
      if (starttype === types$1.name && expr.type === "Identifier" && this.eat(types$1.colon))
        { return this.parseLabeledStatement(node, maybeName, expr, context) }
      else { return this.parseExpressionStatement(node, expr) }
    }
  };

  pp$8.parseBreakContinueStatement = function(node, keyword) {
    var isBreak = keyword === "break";
    this.next();
    if (this.eat(types$1.semi) || this.insertSemicolon()) { node.label = null; }
    else if (this.type !== types$1.name) { this.unexpected(); }
    else {
      node.label = this.parseIdent();
      this.semicolon();
    }

    // Verify that there is an actual destination to break or
    // continue to.
    var i = 0;
    for (; i < this.labels.length; ++i) {
      var lab = this.labels[i];
      if (node.label == null || lab.name === node.label.name) {
        if (lab.kind != null && (isBreak || lab.kind === "loop")) { break }
        if (node.label && isBreak) { break }
      }
    }
    if (i === this.labels.length) { this.raise(node.start, "Unsyntactic " + keyword); }
    return this.finishNode(node, isBreak ? "BreakStatement" : "ContinueStatement")
  };

  pp$8.parseDebuggerStatement = function(node) {
    this.next();
    this.semicolon();
    return this.finishNode(node, "DebuggerStatement")
  };

  pp$8.parseDoStatement = function(node) {
    this.next();
    this.labels.push(loopLabel);
    node.body = this.parseStatement("do");
    this.labels.pop();
    this.expect(types$1._while);
    node.test = this.parseParenExpression();
    if (this.options.ecmaVersion >= 6)
      { this.eat(types$1.semi); }
    else
      { this.semicolon(); }
    return this.finishNode(node, "DoWhileStatement")
  };

  // Disambiguating between a `for` and a `for`/`in` or `for`/`of`
  // loop is non-trivial. Basically, we have to parse the init `var`
  // statement or expression, disallowing the `in` operator (see
  // the second parameter to `parseExpression`), and then check
  // whether the next token is `in` or `of`. When there is no init
  // part (semicolon immediately after the opening parenthesis), it
  // is a regular `for` loop.

  pp$8.parseForStatement = function(node) {
    this.next();
    var awaitAt = (this.options.ecmaVersion >= 9 && this.canAwait && this.eatContextual("await")) ? this.lastTokStart : -1;
    this.labels.push(loopLabel);
    this.enterScope(0);
    this.expect(types$1.parenL);
    if (this.type === types$1.semi) {
      if (awaitAt > -1) { this.unexpected(awaitAt); }
      return this.parseFor(node, null)
    }
    var isLet = this.isLet();
    if (this.type === types$1._var || this.type === types$1._const || isLet) {
      var init$1 = this.startNode(), kind = isLet ? "let" : this.value;
      this.next();
      this.parseVar(init$1, true, kind);
      this.finishNode(init$1, "VariableDeclaration");
      return this.parseForAfterInit(node, init$1, awaitAt)
    }
    var startsWithLet = this.isContextual("let"), isForOf = false;

    var usingKind = this.isUsing(true) ? "using" : this.isAwaitUsing(true) ? "await using" : null;
    if (usingKind) {
      var init$2 = this.startNode();
      this.next();
      if (usingKind === "await using") {
        if (!this.canAwait) {
          this.raise(this.start, "Await using cannot appear outside of async function");
        }
        this.next();
      }
      this.parseVar(init$2, true, usingKind);
      this.finishNode(init$2, "VariableDeclaration");
      return this.parseForAfterInit(node, init$2, awaitAt)
    }
    var containsEsc = this.containsEsc;
    var refDestructuringErrors = new DestructuringErrors;
    var initPos = this.start;
    var init = awaitAt > -1
      ? this.parseExprSubscripts(refDestructuringErrors, "await")
      : this.parseExpression(true, refDestructuringErrors);
    if (this.type === types$1._in || (isForOf = this.options.ecmaVersion >= 6 && this.isContextual("of"))) {
      if (awaitAt > -1) { // implies `ecmaVersion >= 9` (see declaration of awaitAt)
        if (this.type === types$1._in) { this.unexpected(awaitAt); }
        node.await = true;
      } else if (isForOf && this.options.ecmaVersion >= 8) {
        if (init.start === initPos && !containsEsc && init.type === "Identifier" && init.name === "async") { this.unexpected(); }
        else if (this.options.ecmaVersion >= 9) { node.await = false; }
      }
      if (startsWithLet && isForOf) { this.raise(init.start, "The left-hand side of a for-of loop may not start with 'let'."); }
      this.toAssignable(init, false, refDestructuringErrors);
      this.checkLValPattern(init);
      return this.parseForIn(node, init)
    } else {
      this.checkExpressionErrors(refDestructuringErrors, true);
    }
    if (awaitAt > -1) { this.unexpected(awaitAt); }
    return this.parseFor(node, init)
  };

  // Helper method to parse for loop after variable initialization
  pp$8.parseForAfterInit = function(node, init, awaitAt) {
    if ((this.type === types$1._in || (this.options.ecmaVersion >= 6 && this.isContextual("of"))) && init.declarations.length === 1) {
      if (this.type === types$1._in) {
        if ((init.kind === "using" || init.kind === "await using") && !init.declarations[0].init) {
          this.raise(this.start, "Using declaration is not allowed in for-in loops");
        }
        if (this.options.ecmaVersion >= 9 && awaitAt > -1) { this.unexpected(awaitAt); }
      } else if (this.options.ecmaVersion >= 9) { node.await = awaitAt > -1; }
      return this.parseForIn(node, init)
    }
    if (awaitAt > -1) { this.unexpected(awaitAt); }
    return this.parseFor(node, init)
  };

  pp$8.parseFunctionStatement = function(node, isAsync, declarationPosition) {
    this.next();
    return this.parseFunction(node, FUNC_STATEMENT | (declarationPosition ? 0 : FUNC_HANGING_STATEMENT), false, isAsync)
  };

  pp$8.parseIfStatement = function(node) {
    this.next();
    node.test = this.parseParenExpression();
    // allow function declarations in branches, but only in non-strict mode
    node.consequent = this.parseStatement("if");
    node.alternate = this.eat(types$1._else) ? this.parseStatement("if") : null;
    return this.finishNode(node, "IfStatement")
  };

  pp$8.parseReturnStatement = function(node) {
    if (!this.allowReturn)
      { this.raise(this.start, "'return' outside of function"); }
    this.next();

    // In `return` (and `break`/`continue`), the keywords with
    // optional arguments, we eagerly look for a semicolon or the
    // possibility to insert one.

    if (this.eat(types$1.semi) || this.insertSemicolon()) { node.argument = null; }
    else { node.argument = this.parseExpression(); this.semicolon(); }
    return this.finishNode(node, "ReturnStatement")
  };

  pp$8.parseSwitchStatement = function(node) {
    this.next();
    node.discriminant = this.parseParenExpression();
    node.cases = [];
    this.expect(types$1.braceL);
    this.labels.push(switchLabel);
    this.enterScope(SCOPE_SWITCH);

    // Statements under must be grouped (by label) in SwitchCase
    // nodes. `cur` is used to keep the node that we are currently
    // adding statements to.

    var cur;
    for (var sawDefault = false; this.type !== types$1.braceR;) {
      if (this.type === types$1._case || this.type === types$1._default) {
        var isCase = this.type === types$1._case;
        if (cur) { this.finishNode(cur, "SwitchCase"); }
        node.cases.push(cur = this.startNode());
        cur.consequent = [];
        this.next();
        if (isCase) {
          cur.test = this.parseExpression();
        } else {
          if (sawDefault) { this.raiseRecoverable(this.lastTokStart, "Multiple default clauses"); }
          sawDefault = true;
          cur.test = null;
        }
        this.expect(types$1.colon);
      } else {
        if (!cur) { this.unexpected(); }
        cur.consequent.push(this.parseStatement(null));
      }
    }
    this.exitScope();
    if (cur) { this.finishNode(cur, "SwitchCase"); }
    this.next(); // Closing brace
    this.labels.pop();
    return this.finishNode(node, "SwitchStatement")
  };

  pp$8.parseThrowStatement = function(node) {
    this.next();
    if (lineBreak.test(this.input.slice(this.lastTokEnd, this.start)))
      { this.raise(this.lastTokEnd, "Illegal newline after throw"); }
    node.argument = this.parseExpression();
    this.semicolon();
    return this.finishNode(node, "ThrowStatement")
  };

  // Reused empty array added for node fields that are always empty.

  var empty$1 = [];

  pp$8.parseCatchClauseParam = function() {
    var param = this.parseBindingAtom();
    var simple = param.type === "Identifier";
    this.enterScope(simple ? SCOPE_SIMPLE_CATCH : 0);
    this.checkLValPattern(param, simple ? BIND_SIMPLE_CATCH : BIND_LEXICAL);
    this.expect(types$1.parenR);

    return param
  };

  pp$8.parseTryStatement = function(node) {
    this.next();
    node.block = this.parseBlock();
    node.handler = null;
    if (this.type === types$1._catch) {
      var clause = this.startNode();
      this.next();
      if (this.eat(types$1.parenL)) {
        clause.param = this.parseCatchClauseParam();
      } else {
        if (this.options.ecmaVersion < 10) { this.unexpected(); }
        clause.param = null;
        this.enterScope(0);
      }
      clause.body = this.parseBlock(false);
      this.exitScope();
      node.handler = this.finishNode(clause, "CatchClause");
    }
    node.finalizer = this.eat(types$1._finally) ? this.parseBlock() : null;
    if (!node.handler && !node.finalizer)
      { this.raise(node.start, "Missing catch or finally clause"); }
    return this.finishNode(node, "TryStatement")
  };

  pp$8.parseVarStatement = function(node, kind, allowMissingInitializer) {
    this.next();
    this.parseVar(node, false, kind, allowMissingInitializer);
    this.semicolon();
    return this.finishNode(node, "VariableDeclaration")
  };

  pp$8.parseWhileStatement = function(node) {
    this.next();
    node.test = this.parseParenExpression();
    this.labels.push(loopLabel);
    node.body = this.parseStatement("while");
    this.labels.pop();
    return this.finishNode(node, "WhileStatement")
  };

  pp$8.parseWithStatement = function(node) {
    if (this.strict) { this.raise(this.start, "'with' in strict mode"); }
    this.next();
    node.object = this.parseParenExpression();
    node.body = this.parseStatement("with");
    return this.finishNode(node, "WithStatement")
  };

  pp$8.parseEmptyStatement = function(node) {
    this.next();
    return this.finishNode(node, "EmptyStatement")
  };

  pp$8.parseLabeledStatement = function(node, maybeName, expr, context) {
    for (var i$1 = 0, list = this.labels; i$1 < list.length; i$1 += 1)
      {
      var label = list[i$1];

      if (label.name === maybeName)
        { this.raise(expr.start, "Label '" + maybeName + "' is already declared");
    } }
    var kind = this.type.isLoop ? "loop" : this.type === types$1._switch ? "switch" : null;
    for (var i = this.labels.length - 1; i >= 0; i--) {
      var label$1 = this.labels[i];
      if (label$1.statementStart === node.start) {
        // Update information about previous labels on this node
        label$1.statementStart = this.start;
        label$1.kind = kind;
      } else { break }
    }
    this.labels.push({name: maybeName, kind: kind, statementStart: this.start});
    node.body = this.parseStatement(context ? context.indexOf("label") === -1 ? context + "label" : context : "label");
    this.labels.pop();
    node.label = expr;
    return this.finishNode(node, "LabeledStatement")
  };

  pp$8.parseExpressionStatement = function(node, expr) {
    node.expression = expr;
    this.semicolon();
    return this.finishNode(node, "ExpressionStatement")
  };

  // Parse a semicolon-enclosed block of statements, handling `"use
  // strict"` declarations when `allowStrict` is true (used for
  // function bodies).

  pp$8.parseBlock = function(createNewLexicalScope, node, exitStrict) {
    if ( createNewLexicalScope === void 0 ) createNewLexicalScope = true;
    if ( node === void 0 ) node = this.startNode();

    node.body = [];
    this.expect(types$1.braceL);
    if (createNewLexicalScope) { this.enterScope(0); }
    while (this.type !== types$1.braceR) {
      var stmt = this.parseStatement(null);
      node.body.push(stmt);
    }
    if (exitStrict) { this.strict = false; }
    this.next();
    if (createNewLexicalScope) { this.exitScope(); }
    return this.finishNode(node, "BlockStatement")
  };

  // Parse a regular `for` loop. The disambiguation code in
  // `parseStatement` will already have parsed the init statement or
  // expression.

  pp$8.parseFor = function(node, init) {
    node.init = init;
    this.expect(types$1.semi);
    node.test = this.type === types$1.semi ? null : this.parseExpression();
    this.expect(types$1.semi);
    node.update = this.type === types$1.parenR ? null : this.parseExpression();
    this.expect(types$1.parenR);
    node.body = this.parseStatement("for");
    this.exitScope();
    this.labels.pop();
    return this.finishNode(node, "ForStatement")
  };

  // Parse a `for`/`in` and `for`/`of` loop, which are almost
  // same from parser's perspective.

  pp$8.parseForIn = function(node, init) {
    var isForIn = this.type === types$1._in;
    this.next();

    if (
      init.type === "VariableDeclaration" &&
      init.declarations[0].init != null &&
      (
        !isForIn ||
        this.options.ecmaVersion < 8 ||
        this.strict ||
        init.kind !== "var" ||
        init.declarations[0].id.type !== "Identifier"
      )
    ) {
      this.raise(
        init.start,
        ((isForIn ? "for-in" : "for-of") + " loop variable declaration may not have an initializer")
      );
    }
    node.left = init;
    node.right = isForIn ? this.parseExpression() : this.parseMaybeAssign();
    this.expect(types$1.parenR);
    node.body = this.parseStatement("for");
    this.exitScope();
    this.labels.pop();
    return this.finishNode(node, isForIn ? "ForInStatement" : "ForOfStatement")
  };

  // Parse a list of variable declarations.

  pp$8.parseVar = function(node, isFor, kind, allowMissingInitializer) {
    node.declarations = [];
    node.kind = kind;
    for (;;) {
      var decl = this.startNode();
      this.parseVarId(decl, kind);
      if (this.eat(types$1.eq)) {
        decl.init = this.parseMaybeAssign(isFor);
      } else if (!allowMissingInitializer && kind === "const" && !(this.type === types$1._in || (this.options.ecmaVersion >= 6 && this.isContextual("of")))) {
        this.unexpected();
      } else if (!allowMissingInitializer && (kind === "using" || kind === "await using") && this.options.ecmaVersion >= 17 && this.type !== types$1._in && !this.isContextual("of")) {
        this.raise(this.lastTokEnd, ("Missing initializer in " + kind + " declaration"));
      } else if (!allowMissingInitializer && decl.id.type !== "Identifier" && !(isFor && (this.type === types$1._in || this.isContextual("of")))) {
        this.raise(this.lastTokEnd, "Complex binding patterns require an initialization value");
      } else {
        decl.init = null;
      }
      node.declarations.push(this.finishNode(decl, "VariableDeclarator"));
      if (!this.eat(types$1.comma)) { break }
    }
    return node
  };

  pp$8.parseVarId = function(decl, kind) {
    decl.id = kind === "using" || kind === "await using"
      ? this.parseIdent()
      : this.parseBindingAtom();

    this.checkLValPattern(decl.id, kind === "var" ? BIND_VAR : BIND_LEXICAL, false);
  };

  var FUNC_STATEMENT = 1, FUNC_HANGING_STATEMENT = 2, FUNC_NULLABLE_ID = 4;

  // Parse a function declaration or literal (depending on the
  // `statement & FUNC_STATEMENT`).

  // Remove `allowExpressionBody` for 7.0.0, as it is only called with false
  pp$8.parseFunction = function(node, statement, allowExpressionBody, isAsync, forInit) {
    this.initFunction(node);
    if (this.options.ecmaVersion >= 9 || this.options.ecmaVersion >= 6 && !isAsync) {
      if (this.type === types$1.star && (statement & FUNC_HANGING_STATEMENT))
        { this.unexpected(); }
      node.generator = this.eat(types$1.star);
    }
    if (this.options.ecmaVersion >= 8)
      { node.async = !!isAsync; }

    if (statement & FUNC_STATEMENT) {
      node.id = (statement & FUNC_NULLABLE_ID) && this.type !== types$1.name ? null : this.parseIdent();
      if (node.id && !(statement & FUNC_HANGING_STATEMENT))
        // If it is a regular function declaration in sloppy mode, then it is
        // subject to Annex B semantics (BIND_FUNCTION). Otherwise, the binding
        // mode depends on properties of the current scope (see
        // treatFunctionsAsVar).
        { this.checkLValSimple(node.id, (this.strict || node.generator || node.async) ? this.treatFunctionsAsVar ? BIND_VAR : BIND_LEXICAL : BIND_FUNCTION); }
    }

    var oldYieldPos = this.yieldPos, oldAwaitPos = this.awaitPos, oldAwaitIdentPos = this.awaitIdentPos;
    this.yieldPos = 0;
    this.awaitPos = 0;
    this.awaitIdentPos = 0;
    this.enterScope(functionFlags(node.async, node.generator));

    if (!(statement & FUNC_STATEMENT))
      { node.id = this.type === types$1.name ? this.parseIdent() : null; }

    this.parseFunctionParams(node);
    this.parseFunctionBody(node, allowExpressionBody, false, forInit);

    this.yieldPos = oldYieldPos;
    this.awaitPos = oldAwaitPos;
    this.awaitIdentPos = oldAwaitIdentPos;
    return this.finishNode(node, (statement & FUNC_STATEMENT) ? "FunctionDeclaration" : "FunctionExpression")
  };

  pp$8.parseFunctionParams = function(node) {
    this.expect(types$1.parenL);
    node.params = this.parseBindingList(types$1.parenR, false, this.options.ecmaVersion >= 8);
    this.checkYieldAwaitInDefaultParams();
  };

  // Parse a class declaration or literal (depending on the
  // `isStatement` parameter).

  pp$8.parseClass = function(node, isStatement) {
    this.next();

    // ecma-262 14.6 Class Definitions
    // A class definition is always strict mode code.
    var oldStrict = this.strict;
    this.strict = true;

    this.parseClassId(node, isStatement);
    this.parseClassSuper(node);
    var privateNameMap = this.enterClassBody();
    var classBody = this.startNode();
    var hadConstructor = false;
    classBody.body = [];
    this.expect(types$1.braceL);
    while (this.type !== types$1.braceR) {
      var element = this.parseClassElement(node.superClass !== null);
      if (element) {
        classBody.body.push(element);
        if (element.type === "MethodDefinition" && element.kind === "constructor") {
          if (hadConstructor) { this.raiseRecoverable(element.start, "Duplicate constructor in the same class"); }
          hadConstructor = true;
        } else if (element.key && element.key.type === "PrivateIdentifier" && isPrivateNameConflicted(privateNameMap, element)) {
          this.raiseRecoverable(element.key.start, ("Identifier '#" + (element.key.name) + "' has already been declared"));
        }
      }
    }
    this.strict = oldStrict;
    this.next();
    node.body = this.finishNode(classBody, "ClassBody");
    this.exitClassBody();
    return this.finishNode(node, isStatement ? "ClassDeclaration" : "ClassExpression")
  };

  pp$8.parseClassElement = function(constructorAllowsSuper) {
    if (this.eat(types$1.semi)) { return null }

    var ecmaVersion = this.options.ecmaVersion;
    var node = this.startNode();
    var keyName = "";
    var isGenerator = false;
    var isAsync = false;
    var kind = "method";
    var isStatic = false;

    if (this.eatContextual("static")) {
      // Parse static init block
      if (ecmaVersion >= 13 && this.eat(types$1.braceL)) {
        this.parseClassStaticBlock(node);
        return node
      }
      if (this.isClassElementNameStart() || this.type === types$1.star) {
        isStatic = true;
      } else {
        keyName = "static";
      }
    }
    node.static = isStatic;
    if (!keyName && ecmaVersion >= 8 && this.eatContextual("async")) {
      if ((this.isClassElementNameStart() || this.type === types$1.star) && !this.canInsertSemicolon()) {
        isAsync = true;
      } else {
        keyName = "async";
      }
    }
    if (!keyName && (ecmaVersion >= 9 || !isAsync) && this.eat(types$1.star)) {
      isGenerator = true;
    }
    if (!keyName && !isAsync && !isGenerator) {
      var lastValue = this.value;
      if (this.eatContextual("get") || this.eatContextual("set")) {
        if (this.isClassElementNameStart()) {
          kind = lastValue;
        } else {
          keyName = lastValue;
        }
      }
    }

    // Parse element name
    if (keyName) {
      // 'async', 'get', 'set', or 'static' were not a keyword contextually.
      // The last token is any of those. Make it the element name.
      node.computed = false;
      node.key = this.startNodeAt(this.lastTokStart, this.lastTokStartLoc);
      node.key.name = keyName;
      this.finishNode(node.key, "Identifier");
    } else {
      this.parseClassElementName(node);
    }

    // Parse element value
    if (ecmaVersion < 13 || this.type === types$1.parenL || kind !== "method" || isGenerator || isAsync) {
      var isConstructor = !node.static && checkKeyName(node, "constructor");
      var allowsDirectSuper = isConstructor && constructorAllowsSuper;
      // Couldn't move this check into the 'parseClassMethod' method for backward compatibility.
      if (isConstructor && kind !== "method") { this.raise(node.key.start, "Constructor can't have get/set modifier"); }
      node.kind = isConstructor ? "constructor" : kind;
      this.parseClassMethod(node, isGenerator, isAsync, allowsDirectSuper);
    } else {
      this.parseClassField(node);
    }

    return node
  };

  pp$8.isClassElementNameStart = function() {
    return (
      this.type === types$1.name ||
      this.type === types$1.privateId ||
      this.type === types$1.num ||
      this.type === types$1.string ||
      this.type === types$1.bracketL ||
      this.type.keyword
    )
  };

  pp$8.parseClassElementName = function(element) {
    if (this.type === types$1.privateId) {
      if (this.value === "constructor") {
        this.raise(this.start, "Classes can't have an element named '#constructor'");
      }
      element.computed = false;
      element.key = this.parsePrivateIdent();
    } else {
      this.parsePropertyName(element);
    }
  };

  pp$8.parseClassMethod = function(method, isGenerator, isAsync, allowsDirectSuper) {
    // Check key and flags
    var key = method.key;
    if (method.kind === "constructor") {
      if (isGenerator) { this.raise(key.start, "Constructor can't be a generator"); }
      if (isAsync) { this.raise(key.start, "Constructor can't be an async method"); }
    } else if (method.static && checkKeyName(method, "prototype")) {
      this.raise(key.start, "Classes may not have a static property named prototype");
    }

    // Parse value
    var value = method.value = this.parseMethod(isGenerator, isAsync, allowsDirectSuper);

    // Check value
    if (method.kind === "get" && value.params.length !== 0)
      { this.raiseRecoverable(value.start, "getter should have no params"); }
    if (method.kind === "set" && value.params.length !== 1)
      { this.raiseRecoverable(value.start, "setter should have exactly one param"); }
    if (method.kind === "set" && value.params[0].type === "RestElement")
      { this.raiseRecoverable(value.params[0].start, "Setter cannot use rest params"); }

    return this.finishNode(method, "MethodDefinition")
  };

  pp$8.parseClassField = function(field) {
    if (checkKeyName(field, "constructor")) {
      this.raise(field.key.start, "Classes can't have a field named 'constructor'");
    } else if (field.static && checkKeyName(field, "prototype")) {
      this.raise(field.key.start, "Classes can't have a static field named 'prototype'");
    }

    if (this.eat(types$1.eq)) {
      // To raise SyntaxError if 'arguments' exists in the initializer.
      this.enterScope(SCOPE_CLASS_FIELD_INIT | SCOPE_SUPER);
      field.value = this.parseMaybeAssign();
      this.exitScope();
    } else {
      field.value = null;
    }
    this.semicolon();

    return this.finishNode(field, "PropertyDefinition")
  };

  pp$8.parseClassStaticBlock = function(node) {
    node.body = [];

    var oldLabels = this.labels;
    this.labels = [];
    this.enterScope(SCOPE_CLASS_STATIC_BLOCK | SCOPE_SUPER);
    while (this.type !== types$1.braceR) {
      var stmt = this.parseStatement(null);
      node.body.push(stmt);
    }
    this.next();
    this.exitScope();
    this.labels = oldLabels;

    return this.finishNode(node, "StaticBlock")
  };

  pp$8.parseClassId = function(node, isStatement) {
    if (this.type === types$1.name) {
      node.id = this.parseIdent();
      if (isStatement)
        { this.checkLValSimple(node.id, BIND_LEXICAL, false); }
    } else {
      if (isStatement === true)
        { this.unexpected(); }
      node.id = null;
    }
  };

  pp$8.parseClassSuper = function(node) {
    node.superClass = this.eat(types$1._extends) ? this.parseExprSubscripts(null, false) : null;
  };

  pp$8.enterClassBody = function() {
    var element = {declared: Object.create(null), used: []};
    this.privateNameStack.push(element);
    return element.declared
  };

  pp$8.exitClassBody = function() {
    var ref = this.privateNameStack.pop();
    var declared = ref.declared;
    var used = ref.used;
    if (!this.options.checkPrivateFields) { return }
    var len = this.privateNameStack.length;
    var parent = len === 0 ? null : this.privateNameStack[len - 1];
    for (var i = 0; i < used.length; ++i) {
      var id = used[i];
      if (!hasOwn(declared, id.name)) {
        if (parent) {
          parent.used.push(id);
        } else {
          this.raiseRecoverable(id.start, ("Private field '#" + (id.name) + "' must be declared in an enclosing class"));
        }
      }
    }
  };

  function isPrivateNameConflicted(privateNameMap, element) {
    var name = element.key.name;
    var curr = privateNameMap[name];

    var next = "true";
    if (element.type === "MethodDefinition" && (element.kind === "get" || element.kind === "set")) {
      next = (element.static ? "s" : "i") + element.kind;
    }

    // `class { get #a(){}; static set #a(_){} }` is also conflict.
    if (
      curr === "iget" && next === "iset" ||
      curr === "iset" && next === "iget" ||
      curr === "sget" && next === "sset" ||
      curr === "sset" && next === "sget"
    ) {
      privateNameMap[name] = "true";
      return false
    } else if (!curr) {
      privateNameMap[name] = next;
      return false
    } else {
      return true
    }
  }

  function checkKeyName(node, name) {
    var computed = node.computed;
    var key = node.key;
    return !computed && (
      key.type === "Identifier" && key.name === name ||
      key.type === "Literal" && key.value === name
    )
  }

  // Parses module export declaration.

  pp$8.parseExportAllDeclaration = function(node, exports$1) {
    if (this.options.ecmaVersion >= 11) {
      if (this.eatContextual("as")) {
        node.exported = this.parseModuleExportName();
        this.checkExport(exports$1, node.exported, this.lastTokStart);
      } else {
        node.exported = null;
      }
    }
    this.expectContextual("from");
    if (this.type !== types$1.string) { this.unexpected(); }
    node.source = this.parseExprAtom();
    if (this.options.ecmaVersion >= 16)
      { node.attributes = this.parseWithClause(); }
    this.semicolon();
    return this.finishNode(node, "ExportAllDeclaration")
  };

  pp$8.parseExport = function(node, exports$1) {
    this.next();
    // export * from '...'
    if (this.eat(types$1.star)) {
      return this.parseExportAllDeclaration(node, exports$1)
    }
    if (this.eat(types$1._default)) { // export default ...
      this.checkExport(exports$1, "default", this.lastTokStart);
      node.declaration = this.parseExportDefaultDeclaration();
      return this.finishNode(node, "ExportDefaultDeclaration")
    }
    // export var|const|let|function|class ...
    if (this.shouldParseExportStatement()) {
      node.declaration = this.parseExportDeclaration(node);
      if (node.declaration.type === "VariableDeclaration")
        { this.checkVariableExport(exports$1, node.declaration.declarations); }
      else
        { this.checkExport(exports$1, node.declaration.id, node.declaration.id.start); }
      node.specifiers = [];
      node.source = null;
      if (this.options.ecmaVersion >= 16)
        { node.attributes = []; }
    } else { // export { x, y as z } [from '...']
      node.declaration = null;
      node.specifiers = this.parseExportSpecifiers(exports$1);
      if (this.eatContextual("from")) {
        if (this.type !== types$1.string) { this.unexpected(); }
        node.source = this.parseExprAtom();
        if (this.options.ecmaVersion >= 16)
          { node.attributes = this.parseWithClause(); }
      } else {
        for (var i = 0, list = node.specifiers; i < list.length; i += 1) {
          // check for keywords used as local names
          var spec = list[i];

          this.checkUnreserved(spec.local);
          // check if export is defined
          this.checkLocalExport(spec.local);

          if (spec.local.type === "Literal") {
            this.raise(spec.local.start, "A string literal cannot be used as an exported binding without `from`.");
          }
        }

        node.source = null;
        if (this.options.ecmaVersion >= 16)
          { node.attributes = []; }
      }
      this.semicolon();
    }
    return this.finishNode(node, "ExportNamedDeclaration")
  };

  pp$8.parseExportDeclaration = function(node) {
    return this.parseStatement(null)
  };

  pp$8.parseExportDefaultDeclaration = function() {
    var isAsync;
    if (this.type === types$1._function || (isAsync = this.isAsyncFunction())) {
      var fNode = this.startNode();
      this.next();
      if (isAsync) { this.next(); }
      return this.parseFunction(fNode, FUNC_STATEMENT | FUNC_NULLABLE_ID, false, isAsync)
    } else if (this.type === types$1._class) {
      var cNode = this.startNode();
      return this.parseClass(cNode, "nullableID")
    } else {
      var declaration = this.parseMaybeAssign();
      this.semicolon();
      return declaration
    }
  };

  pp$8.checkExport = function(exports$1, name, pos) {
    if (!exports$1) { return }
    if (typeof name !== "string")
      { name = name.type === "Identifier" ? name.name : name.value; }
    if (hasOwn(exports$1, name))
      { this.raiseRecoverable(pos, "Duplicate export '" + name + "'"); }
    exports$1[name] = true;
  };

  pp$8.checkPatternExport = function(exports$1, pat) {
    var type = pat.type;
    if (type === "Identifier")
      { this.checkExport(exports$1, pat, pat.start); }
    else if (type === "ObjectPattern")
      { for (var i = 0, list = pat.properties; i < list.length; i += 1)
        {
          var prop = list[i];

          this.checkPatternExport(exports$1, prop);
        } }
    else if (type === "ArrayPattern")
      { for (var i$1 = 0, list$1 = pat.elements; i$1 < list$1.length; i$1 += 1) {
        var elt = list$1[i$1];

          if (elt) { this.checkPatternExport(exports$1, elt); }
      } }
    else if (type === "Property")
      { this.checkPatternExport(exports$1, pat.value); }
    else if (type === "AssignmentPattern")
      { this.checkPatternExport(exports$1, pat.left); }
    else if (type === "RestElement")
      { this.checkPatternExport(exports$1, pat.argument); }
  };

  pp$8.checkVariableExport = function(exports$1, decls) {
    if (!exports$1) { return }
    for (var i = 0, list = decls; i < list.length; i += 1)
      {
      var decl = list[i];

      this.checkPatternExport(exports$1, decl.id);
    }
  };

  pp$8.shouldParseExportStatement = function() {
    return this.type.keyword === "var" ||
      this.type.keyword === "const" ||
      this.type.keyword === "class" ||
      this.type.keyword === "function" ||
      this.isLet() ||
      this.isAsyncFunction()
  };

  // Parses a comma-separated list of module exports.

  pp$8.parseExportSpecifier = function(exports$1) {
    var node = this.startNode();
    node.local = this.parseModuleExportName();

    node.exported = this.eatContextual("as") ? this.parseModuleExportName() : node.local;
    this.checkExport(
      exports$1,
      node.exported,
      node.exported.start
    );

    return this.finishNode(node, "ExportSpecifier")
  };

  pp$8.parseExportSpecifiers = function(exports$1) {
    var nodes = [], first = true;
    // export { x, y as z } [from '...']
    this.expect(types$1.braceL);
    while (!this.eat(types$1.braceR)) {
      if (!first) {
        this.expect(types$1.comma);
        if (this.afterTrailingComma(types$1.braceR)) { break }
      } else { first = false; }

      nodes.push(this.parseExportSpecifier(exports$1));
    }
    return nodes
  };

  // Parses import declaration.

  pp$8.parseImport = function(node) {
    this.next();

    // import '...'
    if (this.type === types$1.string) {
      node.specifiers = empty$1;
      node.source = this.parseExprAtom();
    } else {
      node.specifiers = this.parseImportSpecifiers();
      this.expectContextual("from");
      node.source = this.type === types$1.string ? this.parseExprAtom() : this.unexpected();
    }
    if (this.options.ecmaVersion >= 16)
      { node.attributes = this.parseWithClause(); }
    this.semicolon();
    return this.finishNode(node, "ImportDeclaration")
  };

  // Parses a comma-separated list of module imports.

  pp$8.parseImportSpecifier = function() {
    var node = this.startNode();
    node.imported = this.parseModuleExportName();

    if (this.eatContextual("as")) {
      node.local = this.parseIdent();
    } else {
      this.checkUnreserved(node.imported);
      node.local = node.imported;
    }
    this.checkLValSimple(node.local, BIND_LEXICAL);

    return this.finishNode(node, "ImportSpecifier")
  };

  pp$8.parseImportDefaultSpecifier = function() {
    // import defaultObj, { x, y as z } from '...'
    var node = this.startNode();
    node.local = this.parseIdent();
    this.checkLValSimple(node.local, BIND_LEXICAL);
    return this.finishNode(node, "ImportDefaultSpecifier")
  };

  pp$8.parseImportNamespaceSpecifier = function() {
    var node = this.startNode();
    this.next();
    this.expectContextual("as");
    node.local = this.parseIdent();
    this.checkLValSimple(node.local, BIND_LEXICAL);
    return this.finishNode(node, "ImportNamespaceSpecifier")
  };

  pp$8.parseImportSpecifiers = function() {
    var nodes = [], first = true;
    if (this.type === types$1.name) {
      nodes.push(this.parseImportDefaultSpecifier());
      if (!this.eat(types$1.comma)) { return nodes }
    }
    if (this.type === types$1.star) {
      nodes.push(this.parseImportNamespaceSpecifier());
      return nodes
    }
    this.expect(types$1.braceL);
    while (!this.eat(types$1.braceR)) {
      if (!first) {
        this.expect(types$1.comma);
        if (this.afterTrailingComma(types$1.braceR)) { break }
      } else { first = false; }

      nodes.push(this.parseImportSpecifier());
    }
    return nodes
  };

  pp$8.parseWithClause = function() {
    var nodes = [];
    if (!this.eat(types$1._with)) {
      return nodes
    }
    this.expect(types$1.braceL);
    var attributeKeys = {};
    var first = true;
    while (!this.eat(types$1.braceR)) {
      if (!first) {
        this.expect(types$1.comma);
        if (this.afterTrailingComma(types$1.braceR)) { break }
      } else { first = false; }

      var attr = this.parseImportAttribute();
      var keyName = attr.key.type === "Identifier" ? attr.key.name : attr.key.value;
      if (hasOwn(attributeKeys, keyName))
        { this.raiseRecoverable(attr.key.start, "Duplicate attribute key '" + keyName + "'"); }
      attributeKeys[keyName] = true;
      nodes.push(attr);
    }
    return nodes
  };

  pp$8.parseImportAttribute = function() {
    var node = this.startNode();
    node.key = this.type === types$1.string ? this.parseExprAtom() : this.parseIdent(this.options.allowReserved !== "never");
    this.expect(types$1.colon);
    if (this.type !== types$1.string) {
      this.unexpected();
    }
    node.value = this.parseExprAtom();
    return this.finishNode(node, "ImportAttribute")
  };

  pp$8.parseModuleExportName = function() {
    if (this.options.ecmaVersion >= 13 && this.type === types$1.string) {
      var stringLiteral = this.parseLiteral(this.value);
      if (loneSurrogate.test(stringLiteral.value)) {
        this.raise(stringLiteral.start, "An export name cannot include a lone surrogate.");
      }
      return stringLiteral
    }
    return this.parseIdent(true)
  };

  // Set `ExpressionStatement#directive` property for directive prologues.
  pp$8.adaptDirectivePrologue = function(statements) {
    for (var i = 0; i < statements.length && this.isDirectiveCandidate(statements[i]); ++i) {
      statements[i].directive = statements[i].expression.raw.slice(1, -1);
    }
  };
  pp$8.isDirectiveCandidate = function(statement) {
    return (
      this.options.ecmaVersion >= 5 &&
      statement.type === "ExpressionStatement" &&
      statement.expression.type === "Literal" &&
      typeof statement.expression.value === "string" &&
      // Reject parenthesized strings.
      (this.input[statement.start] === "\"" || this.input[statement.start] === "'")
    )
  };

  var pp$7 = Parser.prototype;

  // Convert existing expression atom to assignable pattern
  // if possible.

  pp$7.toAssignable = function(node, isBinding, refDestructuringErrors) {
    if (this.options.ecmaVersion >= 6 && node) {
      switch (node.type) {
      case "Identifier":
        if (this.inAsync && node.name === "await")
          { this.raise(node.start, "Cannot use 'await' as identifier inside an async function"); }
        break

      case "ObjectPattern":
      case "ArrayPattern":
      case "AssignmentPattern":
      case "RestElement":
        break

      case "ObjectExpression":
        node.type = "ObjectPattern";
        if (refDestructuringErrors) { this.checkPatternErrors(refDestructuringErrors, true); }
        for (var i = 0, list = node.properties; i < list.length; i += 1) {
          var prop = list[i];

        this.toAssignable(prop, isBinding);
          // Early error:
          //   AssignmentRestProperty[Yield, Await] :
          //     `...` DestructuringAssignmentTarget[Yield, Await]
          //
          //   It is a Syntax Error if |DestructuringAssignmentTarget| is an |ArrayLiteral| or an |ObjectLiteral|.
          if (
            prop.type === "RestElement" &&
            (prop.argument.type === "ArrayPattern" || prop.argument.type === "ObjectPattern")
          ) {
            this.raise(prop.argument.start, "Unexpected token");
          }
        }
        break

      case "Property":
        // AssignmentProperty has type === "Property"
        if (node.kind !== "init") { this.raise(node.key.start, "Object pattern can't contain getter or setter"); }
        this.toAssignable(node.value, isBinding);
        break

      case "ArrayExpression":
        node.type = "ArrayPattern";
        if (refDestructuringErrors) { this.checkPatternErrors(refDestructuringErrors, true); }
        this.toAssignableList(node.elements, isBinding);
        break

      case "SpreadElement":
        node.type = "RestElement";
        this.toAssignable(node.argument, isBinding);
        if (node.argument.type === "AssignmentPattern")
          { this.raise(node.argument.start, "Rest elements cannot have a default value"); }
        break

      case "AssignmentExpression":
        if (node.operator !== "=") { this.raise(node.left.end, "Only '=' operator can be used for specifying default value."); }
        node.type = "AssignmentPattern";
        delete node.operator;
        this.toAssignable(node.left, isBinding);
        break

      case "ParenthesizedExpression":
        this.toAssignable(node.expression, isBinding, refDestructuringErrors);
        break

      case "ChainExpression":
        this.raiseRecoverable(node.start, "Optional chaining cannot appear in left-hand side");
        break

      case "MemberExpression":
        if (!isBinding) { break }

      default:
        this.raise(node.start, "Assigning to rvalue");
      }
    } else if (refDestructuringErrors) { this.checkPatternErrors(refDestructuringErrors, true); }
    return node
  };

  // Convert list of expression atoms to binding list.

  pp$7.toAssignableList = function(exprList, isBinding) {
    var end = exprList.length;
    for (var i = 0; i < end; i++) {
      var elt = exprList[i];
      if (elt) { this.toAssignable(elt, isBinding); }
    }
    if (end) {
      var last = exprList[end - 1];
      if (this.options.ecmaVersion === 6 && isBinding && last && last.type === "RestElement" && last.argument.type !== "Identifier")
        { this.unexpected(last.argument.start); }
    }
    return exprList
  };

  // Parses spread element.

  pp$7.parseSpread = function(refDestructuringErrors) {
    var node = this.startNode();
    this.next();
    node.argument = this.parseMaybeAssign(false, refDestructuringErrors);
    return this.finishNode(node, "SpreadElement")
  };

  pp$7.parseRestBinding = function() {
    var node = this.startNode();
    this.next();

    // RestElement inside of a function parameter must be an identifier
    if (this.options.ecmaVersion === 6 && this.type !== types$1.name)
      { this.unexpected(); }

    node.argument = this.parseBindingAtom();

    return this.finishNode(node, "RestElement")
  };

  // Parses lvalue (assignable) atom.

  pp$7.parseBindingAtom = function() {
    if (this.options.ecmaVersion >= 6) {
      switch (this.type) {
      case types$1.bracketL:
        var node = this.startNode();
        this.next();
        node.elements = this.parseBindingList(types$1.bracketR, true, true);
        return this.finishNode(node, "ArrayPattern")

      case types$1.braceL:
        return this.parseObj(true)
      }
    }
    return this.parseIdent()
  };

  pp$7.parseBindingList = function(close, allowEmpty, allowTrailingComma, allowModifiers) {
    var elts = [], first = true;
    while (!this.eat(close)) {
      if (first) { first = false; }
      else { this.expect(types$1.comma); }
      if (allowEmpty && this.type === types$1.comma) {
        elts.push(null);
      } else if (allowTrailingComma && this.afterTrailingComma(close)) {
        break
      } else if (this.type === types$1.ellipsis) {
        var rest = this.parseRestBinding();
        this.parseBindingListItem(rest);
        elts.push(rest);
        if (this.type === types$1.comma) { this.raiseRecoverable(this.start, "Comma is not permitted after the rest element"); }
        this.expect(close);
        break
      } else {
        elts.push(this.parseAssignableListItem(allowModifiers));
      }
    }
    return elts
  };

  pp$7.parseAssignableListItem = function(allowModifiers) {
    var elem = this.parseMaybeDefault(this.start, this.startLoc);
    this.parseBindingListItem(elem);
    return elem
  };

  pp$7.parseBindingListItem = function(param) {
    return param
  };

  // Parses assignment pattern around given atom if possible.

  pp$7.parseMaybeDefault = function(startPos, startLoc, left) {
    left = left || this.parseBindingAtom();
    if (this.options.ecmaVersion < 6 || !this.eat(types$1.eq)) { return left }
    var node = this.startNodeAt(startPos, startLoc);
    node.left = left;
    node.right = this.parseMaybeAssign();
    return this.finishNode(node, "AssignmentPattern")
  };

  // The following three functions all verify that a node is an lvalue —
  // something that can be bound, or assigned to. In order to do so, they perform
  // a variety of checks:
  //
  // - Check that none of the bound/assigned-to identifiers are reserved words.
  // - Record name declarations for bindings in the appropriate scope.
  // - Check duplicate argument names, if checkClashes is set.
  //
  // If a complex binding pattern is encountered (e.g., object and array
  // destructuring), the entire pattern is recursively checked.
  //
  // There are three versions of checkLVal*() appropriate for different
  // circumstances:
  //
  // - checkLValSimple() shall be used if the syntactic construct supports
  //   nothing other than identifiers and member expressions. Parenthesized
  //   expressions are also correctly handled. This is generally appropriate for
  //   constructs for which the spec says
  //
  //   > It is a Syntax Error if AssignmentTargetType of [the production] is not
  //   > simple.
  //
  //   It is also appropriate for checking if an identifier is valid and not
  //   defined elsewhere, like import declarations or function/class identifiers.
  //
  //   Examples where this is used include:
  //     a += …;
  //     import a from '…';
  //   where a is the node to be checked.
  //
  // - checkLValPattern() shall be used if the syntactic construct supports
  //   anything checkLValSimple() supports, as well as object and array
  //   destructuring patterns. This is generally appropriate for constructs for
  //   which the spec says
  //
  //   > It is a Syntax Error if [the production] is neither an ObjectLiteral nor
  //   > an ArrayLiteral and AssignmentTargetType of [the production] is not
  //   > simple.
  //
  //   Examples where this is used include:
  //     (a = …);
  //     const a = …;
  //     try { … } catch (a) { … }
  //   where a is the node to be checked.
  //
  // - checkLValInnerPattern() shall be used if the syntactic construct supports
  //   anything checkLValPattern() supports, as well as default assignment
  //   patterns, rest elements, and other constructs that may appear within an
  //   object or array destructuring pattern.
  //
  //   As a special case, function parameters also use checkLValInnerPattern(),
  //   as they also support defaults and rest constructs.
  //
  // These functions deliberately support both assignment and binding constructs,
  // as the logic for both is exceedingly similar. If the node is the target of
  // an assignment, then bindingType should be set to BIND_NONE. Otherwise, it
  // should be set to the appropriate BIND_* constant, like BIND_VAR or
  // BIND_LEXICAL.
  //
  // If the function is called with a non-BIND_NONE bindingType, then
  // additionally a checkClashes object may be specified to allow checking for
  // duplicate argument names. checkClashes is ignored if the provided construct
  // is an assignment (i.e., bindingType is BIND_NONE).

  pp$7.checkLValSimple = function(expr, bindingType, checkClashes) {
    if ( bindingType === void 0 ) bindingType = BIND_NONE;

    var isBind = bindingType !== BIND_NONE;

    switch (expr.type) {
    case "Identifier":
      if (this.strict && this.reservedWordsStrictBind.test(expr.name))
        { this.raiseRecoverable(expr.start, (isBind ? "Binding " : "Assigning to ") + expr.name + " in strict mode"); }
      if (isBind) {
        if (bindingType === BIND_LEXICAL && expr.name === "let")
          { this.raiseRecoverable(expr.start, "let is disallowed as a lexically bound name"); }
        if (checkClashes) {
          if (hasOwn(checkClashes, expr.name))
            { this.raiseRecoverable(expr.start, "Argument name clash"); }
          checkClashes[expr.name] = true;
        }
        if (bindingType !== BIND_OUTSIDE) { this.declareName(expr.name, bindingType, expr.start); }
      }
      break

    case "ChainExpression":
      this.raiseRecoverable(expr.start, "Optional chaining cannot appear in left-hand side");
      break

    case "MemberExpression":
      if (isBind) { this.raiseRecoverable(expr.start, "Binding member expression"); }
      break

    case "ParenthesizedExpression":
      if (isBind) { this.raiseRecoverable(expr.start, "Binding parenthesized expression"); }
      return this.checkLValSimple(expr.expression, bindingType, checkClashes)

    default:
      this.raise(expr.start, (isBind ? "Binding" : "Assigning to") + " rvalue");
    }
  };

  pp$7.checkLValPattern = function(expr, bindingType, checkClashes) {
    if ( bindingType === void 0 ) bindingType = BIND_NONE;

    switch (expr.type) {
    case "ObjectPattern":
      for (var i = 0, list = expr.properties; i < list.length; i += 1) {
        var prop = list[i];

      this.checkLValInnerPattern(prop, bindingType, checkClashes);
      }
      break

    case "ArrayPattern":
      for (var i$1 = 0, list$1 = expr.elements; i$1 < list$1.length; i$1 += 1) {
        var elem = list$1[i$1];

      if (elem) { this.checkLValInnerPattern(elem, bindingType, checkClashes); }
      }
      break

    default:
      this.checkLValSimple(expr, bindingType, checkClashes);
    }
  };

  pp$7.checkLValInnerPattern = function(expr, bindingType, checkClashes) {
    if ( bindingType === void 0 ) bindingType = BIND_NONE;

    switch (expr.type) {
    case "Property":
      // AssignmentProperty has type === "Property"
      this.checkLValInnerPattern(expr.value, bindingType, checkClashes);
      break

    case "AssignmentPattern":
      this.checkLValPattern(expr.left, bindingType, checkClashes);
      break

    case "RestElement":
      this.checkLValPattern(expr.argument, bindingType, checkClashes);
      break

    default:
      this.checkLValPattern(expr, bindingType, checkClashes);
    }
  };

  // The algorithm used to determine whether a regexp can appear at a
  // given point in the program is loosely based on sweet.js' approach.
  // See https://github.com/mozilla/sweet.js/wiki/design


  var TokContext = function TokContext(token, isExpr, preserveSpace, override, generator) {
    this.token = token;
    this.isExpr = !!isExpr;
    this.preserveSpace = !!preserveSpace;
    this.override = override;
    this.generator = !!generator;
  };

  var types = {
    b_stat: new TokContext("{", false),
    b_expr: new TokContext("{", true),
    b_tmpl: new TokContext("${", false),
    p_stat: new TokContext("(", false),
    p_expr: new TokContext("(", true),
    q_tmpl: new TokContext("`", true, true, function (p) { return p.tryReadTemplateToken(); }),
    f_stat: new TokContext("function", false),
    f_expr: new TokContext("function", true),
    f_expr_gen: new TokContext("function", true, false, null, true),
    f_gen: new TokContext("function", false, false, null, true)
  };

  var pp$6 = Parser.prototype;

  pp$6.initialContext = function() {
    return [types.b_stat]
  };

  pp$6.curContext = function() {
    return this.context[this.context.length - 1]
  };

  pp$6.braceIsBlock = function(prevType) {
    var parent = this.curContext();
    if (parent === types.f_expr || parent === types.f_stat)
      { return true }
    if (prevType === types$1.colon && (parent === types.b_stat || parent === types.b_expr))
      { return !parent.isExpr }

    // The check for `tt.name && exprAllowed` detects whether we are
    // after a `yield` or `of` construct. See the `updateContext` for
    // `tt.name`.
    if (prevType === types$1._return || prevType === types$1.name && this.exprAllowed)
      { return lineBreak.test(this.input.slice(this.lastTokEnd, this.start)) }
    if (prevType === types$1._else || prevType === types$1.semi || prevType === types$1.eof || prevType === types$1.parenR || prevType === types$1.arrow)
      { return true }
    if (prevType === types$1.braceL)
      { return parent === types.b_stat }
    if (prevType === types$1._var || prevType === types$1._const || prevType === types$1.name)
      { return false }
    return !this.exprAllowed
  };

  pp$6.inGeneratorContext = function() {
    for (var i = this.context.length - 1; i >= 1; i--) {
      var context = this.context[i];
      if (context.token === "function")
        { return context.generator }
    }
    return false
  };

  pp$6.updateContext = function(prevType) {
    var update, type = this.type;
    if (type.keyword && prevType === types$1.dot)
      { this.exprAllowed = false; }
    else if (update = type.updateContext)
      { update.call(this, prevType); }
    else
      { this.exprAllowed = type.beforeExpr; }
  };

  // Used to handle edge cases when token context could not be inferred correctly during tokenization phase

  pp$6.overrideContext = function(tokenCtx) {
    if (this.curContext() !== tokenCtx) {
      this.context[this.context.length - 1] = tokenCtx;
    }
  };

  // Token-specific context update code

  types$1.parenR.updateContext = types$1.braceR.updateContext = function() {
    if (this.context.length === 1) {
      this.exprAllowed = true;
      return
    }
    var out = this.context.pop();
    if (out === types.b_stat && this.curContext().token === "function") {
      out = this.context.pop();
    }
    this.exprAllowed = !out.isExpr;
  };

  types$1.braceL.updateContext = function(prevType) {
    this.context.push(this.braceIsBlock(prevType) ? types.b_stat : types.b_expr);
    this.exprAllowed = true;
  };

  types$1.dollarBraceL.updateContext = function() {
    this.context.push(types.b_tmpl);
    this.exprAllowed = true;
  };

  types$1.parenL.updateContext = function(prevType) {
    var statementParens = prevType === types$1._if || prevType === types$1._for || prevType === types$1._with || prevType === types$1._while;
    this.context.push(statementParens ? types.p_stat : types.p_expr);
    this.exprAllowed = true;
  };

  types$1.incDec.updateContext = function() {
    // tokExprAllowed stays unchanged
  };

  types$1._function.updateContext = types$1._class.updateContext = function(prevType) {
    if (prevType.beforeExpr && prevType !== types$1._else &&
        !(prevType === types$1.semi && this.curContext() !== types.p_stat) &&
        !(prevType === types$1._return && lineBreak.test(this.input.slice(this.lastTokEnd, this.start))) &&
        !((prevType === types$1.colon || prevType === types$1.braceL) && this.curContext() === types.b_stat))
      { this.context.push(types.f_expr); }
    else
      { this.context.push(types.f_stat); }
    this.exprAllowed = false;
  };

  types$1.colon.updateContext = function() {
    if (this.curContext().token === "function") { this.context.pop(); }
    this.exprAllowed = true;
  };

  types$1.backQuote.updateContext = function() {
    if (this.curContext() === types.q_tmpl)
      { this.context.pop(); }
    else
      { this.context.push(types.q_tmpl); }
    this.exprAllowed = false;
  };

  types$1.star.updateContext = function(prevType) {
    if (prevType === types$1._function) {
      var index = this.context.length - 1;
      if (this.context[index] === types.f_expr)
        { this.context[index] = types.f_expr_gen; }
      else
        { this.context[index] = types.f_gen; }
    }
    this.exprAllowed = true;
  };

  types$1.name.updateContext = function(prevType) {
    var allowed = false;
    if (this.options.ecmaVersion >= 6 && prevType !== types$1.dot) {
      if (this.value === "of" && !this.exprAllowed ||
          this.value === "yield" && this.inGeneratorContext())
        { allowed = true; }
    }
    this.exprAllowed = allowed;
  };

  // A recursive descent parser operates by defining functions for all
  // syntactic elements, and recursively calling those, each function
  // advancing the input stream and returning an AST node. Precedence
  // of constructs (for example, the fact that `!x[1]` means `!(x[1])`
  // instead of `(!x)[1]` is handled by the fact that the parser
  // function that parses unary prefix operators is called first, and
  // in turn calls the function that parses `[]` subscripts — that
  // way, it'll receive the node for `x[1]` already parsed, and wraps
  // *that* in the unary operator node.
  //
  // Acorn uses an [operator precedence parser][opp] to handle binary
  // operator precedence, because it is much more compact than using
  // the technique outlined above, which uses different, nesting
  // functions to specify precedence, for all of the ten binary
  // precedence levels that JavaScript defines.
  //
  // [opp]: http://en.wikipedia.org/wiki/Operator-precedence_parser


  var pp$5 = Parser.prototype;

  // Check if property name clashes with already added.
  // Object/class getters and setters are not allowed to clash —
  // either with each other or with an init property — and in
  // strict mode, init properties are also not allowed to be repeated.

  pp$5.checkPropClash = function(prop, propHash, refDestructuringErrors) {
    if (this.options.ecmaVersion >= 9 && prop.type === "SpreadElement")
      { return }
    if (this.options.ecmaVersion >= 6 && (prop.computed || prop.method || prop.shorthand))
      { return }
    var key = prop.key;
    var name;
    switch (key.type) {
    case "Identifier": name = key.name; break
    case "Literal": name = String(key.value); break
    default: return
    }
    var kind = prop.kind;
    if (this.options.ecmaVersion >= 6) {
      if (name === "__proto__" && kind === "init") {
        if (propHash.proto) {
          if (refDestructuringErrors) {
            if (refDestructuringErrors.doubleProto < 0) {
              refDestructuringErrors.doubleProto = key.start;
            }
          } else {
            this.raiseRecoverable(key.start, "Redefinition of __proto__ property");
          }
        }
        propHash.proto = true;
      }
      return
    }
    name = "$" + name;
    var other = propHash[name];
    if (other) {
      var redefinition;
      if (kind === "init") {
        redefinition = this.strict && other.init || other.get || other.set;
      } else {
        redefinition = other.init || other[kind];
      }
      if (redefinition)
        { this.raiseRecoverable(key.start, "Redefinition of property"); }
    } else {
      other = propHash[name] = {
        init: false,
        get: false,
        set: false
      };
    }
    other[kind] = true;
  };

  // ### Expression parsing

  // These nest, from the most general expression type at the top to
  // 'atomic', nondivisible expression types at the bottom. Most of
  // the functions will simply let the function(s) below them parse,
  // and, *if* the syntactic construct they handle is present, wrap
  // the AST node that the inner parser gave them in another node.

  // Parse a full expression. The optional arguments are used to
  // forbid the `in` operator (in for loops initalization expressions)
  // and provide reference for storing '=' operator inside shorthand
  // property assignment in contexts where both object expression
  // and object pattern might appear (so it's possible to raise
  // delayed syntax error at correct position).

  pp$5.parseExpression = function(forInit, refDestructuringErrors) {
    var this$1$1 = this;

    return this.catchStackOverflow(function () {
      var startPos = this$1$1.start, startLoc = this$1$1.startLoc;
      var expr = this$1$1.parseMaybeAssign(forInit, refDestructuringErrors);
      if (this$1$1.type === types$1.comma) {
        var node = this$1$1.startNodeAt(startPos, startLoc);
        node.expressions = [expr];
        while (this$1$1.eat(types$1.comma)) { node.expressions.push(this$1$1.parseMaybeAssign(forInit, refDestructuringErrors)); }
        return this$1$1.finishNode(node, "SequenceExpression")
      }
      return expr
    })
  };

  // Parse an assignment expression. This includes applications of
  // operators like `+=`.

  pp$5.parseMaybeAssign = function(forInit, refDestructuringErrors, afterLeftParse) {
    if (this.isContextual("yield")) {
      if (this.inGenerator) { return this.parseYield(forInit) }
      // The tokenizer will assume an expression is allowed after
      // `yield`, but this isn't that kind of yield
      else { this.exprAllowed = false; }
    }

    var ownDestructuringErrors = false, oldParenAssign = -1, oldTrailingComma = -1, oldDoubleProto = -1;
    if (refDestructuringErrors) {
      oldParenAssign = refDestructuringErrors.parenthesizedAssign;
      oldTrailingComma = refDestructuringErrors.trailingComma;
      oldDoubleProto = refDestructuringErrors.doubleProto;
      refDestructuringErrors.parenthesizedAssign = refDestructuringErrors.trailingComma = -1;
    } else {
      refDestructuringErrors = new DestructuringErrors;
      ownDestructuringErrors = true;
    }

    var startPos = this.start, startLoc = this.startLoc;
    if (this.type === types$1.parenL || this.type === types$1.name) {
      this.potentialArrowAt = this.start;
      this.potentialArrowInForAwait = forInit === "await";
    }
    var left = this.parseMaybeConditional(forInit, refDestructuringErrors);
    if (afterLeftParse) { left = afterLeftParse.call(this, left, startPos, startLoc); }
    if (this.type.isAssign) {
      var node = this.startNodeAt(startPos, startLoc);
      node.operator = this.value;
      if (this.type === types$1.eq)
        { left = this.toAssignable(left, false, refDestructuringErrors); }
      if (!ownDestructuringErrors) {
        refDestructuringErrors.parenthesizedAssign = refDestructuringErrors.trailingComma = refDestructuringErrors.doubleProto = -1;
      }
      if (refDestructuringErrors.shorthandAssign >= left.start)
        { refDestructuringErrors.shorthandAssign = -1; } // reset because shorthand default was used correctly
      if (this.type === types$1.eq)
        { this.checkLValPattern(left); }
      else
        { this.checkLValSimple(left); }
      node.left = left;
      this.next();
      node.right = this.parseMaybeAssign(forInit);
      if (oldDoubleProto > -1) { refDestructuringErrors.doubleProto = oldDoubleProto; }
      return this.finishNode(node, "AssignmentExpression")
    } else {
      if (ownDestructuringErrors) { this.checkExpressionErrors(refDestructuringErrors, true); }
    }
    if (oldParenAssign > -1) { refDestructuringErrors.parenthesizedAssign = oldParenAssign; }
    if (oldTrailingComma > -1) { refDestructuringErrors.trailingComma = oldTrailingComma; }
    return left
  };

  // Parse a ternary conditional (`?:`) operator.

  pp$5.parseMaybeConditional = function(forInit, refDestructuringErrors) {
    var startPos = this.start, startLoc = this.startLoc;
    var expr = this.parseExprOps(forInit, refDestructuringErrors);
    if (this.checkExpressionErrors(refDestructuringErrors)) { return expr }
    if (!(expr.type === "ArrowFunctionExpression" && expr.start === startPos) && this.eat(types$1.question)) {
      var node = this.startNodeAt(startPos, startLoc);
      node.test = expr;
      node.consequent = this.parseMaybeAssign();
      this.expect(types$1.colon);
      node.alternate = this.parseMaybeAssign(forInit);
      return this.finishNode(node, "ConditionalExpression")
    }
    return expr
  };

  // Start the precedence parser.

  pp$5.parseExprOps = function(forInit, refDestructuringErrors) {
    var startPos = this.start, startLoc = this.startLoc;
    var expr = this.parseMaybeUnary(refDestructuringErrors, false, false, forInit);
    if (this.checkExpressionErrors(refDestructuringErrors)) { return expr }
    return expr.start === startPos && expr.type === "ArrowFunctionExpression" ? expr : this.parseExprOp(expr, startPos, startLoc, -1, forInit)
  };

  // Parse binary operators with the operator precedence parsing
  // algorithm. `left` is the left-hand side of the operator.
  // `minPrec` provides context that allows the function to stop and
  // defer further parser to one of its callers when it encounters an
  // operator that has a lower precedence than the set it is parsing.

  pp$5.parseExprOp = function(left, leftStartPos, leftStartLoc, minPrec, forInit) {
    var prec = this.type.binop;
    if (prec != null && (!forInit || this.type !== types$1._in)) {
      if (prec > minPrec) {
        var logical = this.type === types$1.logicalOR || this.type === types$1.logicalAND;
        var coalesce = this.type === types$1.coalesce;
        if (coalesce) {
          // Handle the precedence of `tt.coalesce` as equal to the range of logical expressions.
          // In other words, `node.right` shouldn't contain logical expressions in order to check the mixed error.
          prec = types$1.logicalAND.binop;
        }
        var op = this.value;
        this.next();
        var startPos = this.start, startLoc = this.startLoc;
        var right = this.parseExprOp(this.parseMaybeUnary(null, false, false, forInit), startPos, startLoc, prec, forInit);
        var node = this.buildBinary(leftStartPos, leftStartLoc, left, right, op, logical || coalesce);
        if ((logical && this.type === types$1.coalesce) || (coalesce && (this.type === types$1.logicalOR || this.type === types$1.logicalAND))) {
          this.raiseRecoverable(this.start, "Logical expressions and coalesce expressions cannot be mixed. Wrap either by parentheses");
        }
        return this.parseExprOp(node, leftStartPos, leftStartLoc, minPrec, forInit)
      }
    }
    return left
  };

  pp$5.buildBinary = function(startPos, startLoc, left, right, op, logical) {
    if (right.type === "PrivateIdentifier") { this.raise(right.start, "Private identifier can only be left side of binary expression"); }
    var node = this.startNodeAt(startPos, startLoc);
    node.left = left;
    node.operator = op;
    node.right = right;
    return this.finishNode(node, logical ? "LogicalExpression" : "BinaryExpression")
  };

  // Parse unary operators, both prefix and postfix.

  pp$5.parseMaybeUnary = function(refDestructuringErrors, sawUnary, incDec, forInit) {
    var startPos = this.start, startLoc = this.startLoc, expr;
    if (this.isContextual("await") && this.canAwait) {
      expr = this.parseAwait(forInit);
      sawUnary = true;
    } else if (this.type.prefix) {
      var node = this.startNode(), update = this.type === types$1.incDec;
      node.operator = this.value;
      node.prefix = true;
      this.next();
      node.argument = this.parseMaybeUnary(null, true, update, forInit);
      this.checkExpressionErrors(refDestructuringErrors, true);
      if (update) { this.checkLValSimple(node.argument); }
      else if (this.strict && node.operator === "delete" && isLocalVariableAccess(node.argument))
        { this.raiseRecoverable(node.start, "Deleting local variable in strict mode"); }
      else if (node.operator === "delete" && isPrivateFieldAccess(node.argument))
        { this.raiseRecoverable(node.start, "Private fields can not be deleted"); }
      else { sawUnary = true; }
      expr = this.finishNode(node, update ? "UpdateExpression" : "UnaryExpression");
    } else if (!sawUnary && this.type === types$1.privateId) {
      if ((forInit || this.privateNameStack.length === 0) && this.options.checkPrivateFields) { this.unexpected(); }
      expr = this.parsePrivateIdent();
      // only could be private fields in 'in', such as #x in obj
      if (this.type !== types$1._in) { this.unexpected(); }
    } else {
      expr = this.parseExprSubscripts(refDestructuringErrors, forInit);
      if (this.checkExpressionErrors(refDestructuringErrors)) { return expr }
      while (this.type.postfix && !this.canInsertSemicolon()) {
        var node$1 = this.startNodeAt(startPos, startLoc);
        node$1.operator = this.value;
        node$1.prefix = false;
        node$1.argument = expr;
        this.checkLValSimple(expr);
        this.next();
        expr = this.finishNode(node$1, "UpdateExpression");
      }
    }

    if (!incDec && this.eat(types$1.starstar)) {
      if (sawUnary)
        { this.unexpected(this.lastTokStart); }
      else
        { return this.buildBinary(startPos, startLoc, expr, this.parseMaybeUnary(null, false, false, forInit), "**", false) }
    } else {
      return expr
    }
  };

  function isLocalVariableAccess(node) {
    return (
      node.type === "Identifier" ||
      node.type === "ParenthesizedExpression" && isLocalVariableAccess(node.expression)
    )
  }

  function isPrivateFieldAccess(node) {
    return (
      node.type === "MemberExpression" && node.property.type === "PrivateIdentifier" ||
      node.type === "ChainExpression" && isPrivateFieldAccess(node.expression) ||
      node.type === "ParenthesizedExpression" && isPrivateFieldAccess(node.expression)
    )
  }

  // Parse call, dot, and `[]`-subscript expressions.

  pp$5.parseExprSubscripts = function(refDestructuringErrors, forInit) {
    var startPos = this.start, startLoc = this.startLoc;
    var expr = this.parseExprAtom(refDestructuringErrors, forInit);
    if (expr.type === "ArrowFunctionExpression" && this.input.slice(this.lastTokStart, this.lastTokEnd) !== ")")
      { return expr }
    var result = this.parseSubscripts(expr, startPos, startLoc, false, forInit);
    if (refDestructuringErrors && result.type === "MemberExpression") {
      if (refDestructuringErrors.parenthesizedAssign >= result.start) { refDestructuringErrors.parenthesizedAssign = -1; }
      if (refDestructuringErrors.parenthesizedBind >= result.start) { refDestructuringErrors.parenthesizedBind = -1; }
      if (refDestructuringErrors.trailingComma >= result.start) { refDestructuringErrors.trailingComma = -1; }
    }
    return result
  };

  pp$5.parseSubscripts = function(base, startPos, startLoc, noCalls, forInit) {
    var maybeAsyncArrow = this.options.ecmaVersion >= 8 && base.type === "Identifier" && base.name === "async" &&
        this.lastTokEnd === base.end && !this.canInsertSemicolon() && base.end - base.start === 5 &&
        this.potentialArrowAt === base.start;
    var optionalChained = false;

    while (true) {
      var element = this.parseSubscript(base, startPos, startLoc, noCalls, maybeAsyncArrow, optionalChained, forInit);

      if (element.optional) { optionalChained = true; }
      if (element === base || element.type === "ArrowFunctionExpression") {
        if (optionalChained) {
          var chainNode = this.startNodeAt(startPos, startLoc);
          chainNode.expression = element;
          element = this.finishNode(chainNode, "ChainExpression");
        }
        return element
      }

      base = element;
    }
  };

  pp$5.shouldParseAsyncArrow = function() {
    return !this.canInsertSemicolon() && this.eat(types$1.arrow)
  };

  pp$5.parseSubscriptAsyncArrow = function(startPos, startLoc, exprList, forInit) {
    return this.parseArrowExpression(this.startNodeAt(startPos, startLoc), exprList, true, forInit)
  };

  pp$5.parseSubscript = function(base, startPos, startLoc, noCalls, maybeAsyncArrow, optionalChained, forInit) {
    var optionalSupported = this.options.ecmaVersion >= 11;
    var optional = optionalSupported && this.eat(types$1.questionDot);
    if (noCalls && optional) { this.raise(this.lastTokStart, "Optional chaining cannot appear in the callee of new expressions"); }

    var computed = this.eat(types$1.bracketL);
    if (computed || (optional && this.type !== types$1.parenL && this.type !== types$1.backQuote) || this.eat(types$1.dot)) {
      var node = this.startNodeAt(startPos, startLoc);
      node.object = base;
      if (computed) {
        node.property = this.parseExpression();
        this.expect(types$1.bracketR);
      } else if (this.type === types$1.privateId && base.type !== "Super") {
        node.property = this.parsePrivateIdent();
      } else {
        node.property = this.parseIdent(this.options.allowReserved !== "never");
      }
      node.computed = !!computed;
      if (optionalSupported) {
        node.optional = optional;
      }
      base = this.finishNode(node, "MemberExpression");
    } else if (!noCalls && this.eat(types$1.parenL)) {
      var refDestructuringErrors = new DestructuringErrors, oldYieldPos = this.yieldPos, oldAwaitPos = this.awaitPos, oldAwaitIdentPos = this.awaitIdentPos;
      this.yieldPos = 0;
      this.awaitPos = 0;
      this.awaitIdentPos = 0;
      var exprList = this.parseExprList(types$1.parenR, this.options.ecmaVersion >= 8, false, refDestructuringErrors);
      if (maybeAsyncArrow && !optional && this.shouldParseAsyncArrow()) {
        this.checkPatternErrors(refDestructuringErrors, false);
        this.checkYieldAwaitInDefaultParams();
        if (this.awaitIdentPos > 0)
          { this.raise(this.awaitIdentPos, "Cannot use 'await' as identifier inside an async function"); }
        this.yieldPos = oldYieldPos;
        this.awaitPos = oldAwaitPos;
        this.awaitIdentPos = oldAwaitIdentPos;
        return this.parseSubscriptAsyncArrow(startPos, startLoc, exprList, forInit)
      }
      this.checkExpressionErrors(refDestructuringErrors, true);
      this.yieldPos = oldYieldPos || this.yieldPos;
      this.awaitPos = oldAwaitPos || this.awaitPos;
      this.awaitIdentPos = oldAwaitIdentPos || this.awaitIdentPos;
      var node$1 = this.startNodeAt(startPos, startLoc);
      node$1.callee = base;
      node$1.arguments = exprList;
      if (optionalSupported) {
        node$1.optional = optional;
      }
      base = this.finishNode(node$1, "CallExpression");
    } else if (this.type === types$1.backQuote) {
      if (optional || optionalChained) {
        this.raise(this.start, "Optional chaining cannot appear in the tag of tagged template expressions");
      }
      var node$2 = this.startNodeAt(startPos, startLoc);
      node$2.tag = base;
      node$2.quasi = this.parseTemplate({isTagged: true});
      base = this.finishNode(node$2, "TaggedTemplateExpression");
    }
    return base
  };

  // Parse an atomic expression — either a single token that is an
  // expression, an expression started by a keyword like `function` or
  // `new`, or an expression wrapped in punctuation like `()`, `[]`,
  // or `{}`.

  pp$5.parseExprAtom = function(refDestructuringErrors, forInit, forNew) {
    // If a division operator appears in an expression position, the
    // tokenizer got confused, and we force it to read a regexp instead.
    if (this.type === types$1.slash) { this.readRegexp(); }

    var node, canBeArrow = this.potentialArrowAt === this.start;
    switch (this.type) {
    case types$1._super:
      if (!this.allowSuper)
        { this.raise(this.start, "'super' keyword outside a method"); }
      node = this.startNode();
      this.next();
      if (this.type === types$1.parenL && !this.allowDirectSuper)
        { this.raise(node.start, "super() call outside constructor of a subclass"); }
      // The `super` keyword can appear at below:
      // SuperProperty:
      //     super [ Expression ]
      //     super . IdentifierName
      // SuperCall:
      //     super ( Arguments )
      if (this.type !== types$1.dot && this.type !== types$1.bracketL && this.type !== types$1.parenL)
        { this.unexpected(); }
      return this.finishNode(node, "Super")

    case types$1._this:
      node = this.startNode();
      this.next();
      return this.finishNode(node, "ThisExpression")

    case types$1.name:
      var startPos = this.start, startLoc = this.startLoc, containsEsc = this.containsEsc;
      var id = this.parseIdent(false);
      if (this.options.ecmaVersion >= 8 && !containsEsc && id.name === "async" && !this.canInsertSemicolon() && this.eat(types$1._function)) {
        this.overrideContext(types.f_expr);
        return this.parseFunction(this.startNodeAt(startPos, startLoc), 0, false, true, forInit)
      }
      if (canBeArrow && !this.canInsertSemicolon()) {
        if (this.eat(types$1.arrow))
          { return this.parseArrowExpression(this.startNodeAt(startPos, startLoc), [id], false, forInit) }
        if (this.options.ecmaVersion >= 8 && id.name === "async" && this.type === types$1.name && !containsEsc &&
            (!this.potentialArrowInForAwait || this.value !== "of" || this.containsEsc)) {
          id = this.parseIdent(false);
          if (this.canInsertSemicolon() || !this.eat(types$1.arrow))
            { this.unexpected(); }
          return this.parseArrowExpression(this.startNodeAt(startPos, startLoc), [id], true, forInit)
        }
      }
      return id

    case types$1.regexp:
      var value = this.value;
      node = this.parseLiteral(value.value);
      node.regex = {pattern: value.pattern, flags: value.flags};
      return node

    case types$1.num: case types$1.string:
      return this.parseLiteral(this.value)

    case types$1._null: case types$1._true: case types$1._false:
      node = this.startNode();
      node.value = this.type === types$1._null ? null : this.type === types$1._true;
      node.raw = this.type.keyword;
      this.next();
      return this.finishNode(node, "Literal")

    case types$1.parenL:
      var start = this.start, expr = this.parseParenAndDistinguishExpression(canBeArrow, forInit);
      if (refDestructuringErrors) {
        if (refDestructuringErrors.parenthesizedAssign < 0 && !this.isSimpleAssignTarget(expr))
          { refDestructuringErrors.parenthesizedAssign = start; }
        if (refDestructuringErrors.parenthesizedBind < 0)
          { refDestructuringErrors.parenthesizedBind = start; }
      }
      return expr

    case types$1.bracketL:
      node = this.startNode();
      this.next();
      node.elements = this.parseExprList(types$1.bracketR, true, true, refDestructuringErrors);
      return this.finishNode(node, "ArrayExpression")

    case types$1.braceL:
      this.overrideContext(types.b_expr);
      return this.parseObj(false, refDestructuringErrors)

    case types$1._function:
      node = this.startNode();
      this.next();
      return this.parseFunction(node, 0)

    case types$1._class:
      return this.parseClass(this.startNode(), false)

    case types$1._new:
      return this.parseNew()

    case types$1.backQuote:
      return this.parseTemplate()

    case types$1._import:
      if (this.options.ecmaVersion >= 11) {
        return this.parseExprImport(forNew)
      } else {
        return this.unexpected()
      }

    default:
      return this.parseExprAtomDefault()
    }
  };

  pp$5.parseExprAtomDefault = function() {
    this.unexpected();
  };

  pp$5.parseExprImport = function(forNew) {
    var node = this.startNode();

    // Consume `import` as an identifier for `import.meta`.
    // Because `this.parseIdent(true)` doesn't check escape sequences, it needs the check of `this.containsEsc`.
    if (this.containsEsc) { this.raiseRecoverable(this.start, "Escape sequence in keyword import"); }
    this.next();

    if (this.type === types$1.parenL && !forNew) {
      return this.parseDynamicImport(node)
    } else if (this.type === types$1.dot) {
      var meta = this.startNodeAt(node.start, node.loc && node.loc.start);
      meta.name = "import";
      node.meta = this.finishNode(meta, "Identifier");
      return this.parseImportMeta(node)
    } else {
      this.unexpected();
    }
  };

  pp$5.parseDynamicImport = function(node) {
    this.next(); // skip `(`

    // Parse node.source.
    node.source = this.parseMaybeAssign();

    if (this.options.ecmaVersion >= 16) {
      if (!this.eat(types$1.parenR)) {
        this.expect(types$1.comma);
        if (!this.afterTrailingComma(types$1.parenR)) {
          node.options = this.parseMaybeAssign();
          if (!this.eat(types$1.parenR)) {
            this.expect(types$1.comma);
            if (!this.afterTrailingComma(types$1.parenR)) {
              this.unexpected();
            }
          }
        } else {
          node.options = null;
        }
      } else {
        node.options = null;
      }
    } else {
      // Verify ending.
      if (!this.eat(types$1.parenR)) {
        var errorPos = this.start;
        if (this.eat(types$1.comma) && this.eat(types$1.parenR)) {
          this.raiseRecoverable(errorPos, "Trailing comma is not allowed in import()");
        } else {
          this.unexpected(errorPos);
        }
      }
    }

    return this.finishNode(node, "ImportExpression")
  };

  pp$5.parseImportMeta = function(node) {
    this.next(); // skip `.`

    var containsEsc = this.containsEsc;
    node.property = this.parseIdent(true);

    if (node.property.name !== "meta")
      { this.raiseRecoverable(node.property.start, "The only valid meta property for import is 'import.meta'"); }
    if (containsEsc)
      { this.raiseRecoverable(node.start, "'import.meta' must not contain escaped characters"); }
    if (this.options.sourceType !== "module" && !this.options.allowImportExportEverywhere)
      { this.raiseRecoverable(node.start, "Cannot use 'import.meta' outside a module"); }

    return this.finishNode(node, "MetaProperty")
  };

  pp$5.parseLiteral = function(value) {
    var node = this.startNode();
    node.value = value;
    node.raw = this.input.slice(this.start, this.end);
    if (node.raw.charCodeAt(node.raw.length - 1) === 110)
      { node.bigint = node.value != null ? node.value.toString() : node.raw.slice(0, -1).replace(/_/g, ""); }
    this.next();
    return this.finishNode(node, "Literal")
  };

  pp$5.parseParenExpression = function() {
    this.expect(types$1.parenL);
    var val = this.parseExpression();
    this.expect(types$1.parenR);
    return val
  };

  pp$5.shouldParseArrow = function(exprList) {
    return !this.canInsertSemicolon()
  };

  pp$5.parseParenAndDistinguishExpression = function(canBeArrow, forInit) {
    var startPos = this.start, startLoc = this.startLoc, val, allowTrailingComma = this.options.ecmaVersion >= 8;
    if (this.options.ecmaVersion >= 6) {
      this.next();

      var innerStartPos = this.start, innerStartLoc = this.startLoc;
      var exprList = [], first = true, lastIsComma = false;
      var refDestructuringErrors = new DestructuringErrors, oldYieldPos = this.yieldPos, oldAwaitPos = this.awaitPos, spreadStart;
      this.yieldPos = 0;
      this.awaitPos = 0;
      // Do not save awaitIdentPos to allow checking awaits nested in parameters
      while (this.type !== types$1.parenR) {
        first ? first = false : this.expect(types$1.comma);
        if (allowTrailingComma && this.afterTrailingComma(types$1.parenR, true)) {
          lastIsComma = true;
          break
        } else if (this.type === types$1.ellipsis) {
          spreadStart = this.start;
          exprList.push(this.parseParenItem(this.parseRestBinding()));
          if (this.type === types$1.comma) {
            this.raiseRecoverable(
              this.start,
              "Comma is not permitted after the rest element"
            );
          }
          break
        } else {
          exprList.push(this.parseMaybeAssign(false, refDestructuringErrors, this.parseParenItem));
        }
      }
      var innerEndPos = this.lastTokEnd, innerEndLoc = this.lastTokEndLoc;
      this.expect(types$1.parenR);

      if (canBeArrow && this.shouldParseArrow(exprList) && this.eat(types$1.arrow)) {
        this.checkPatternErrors(refDestructuringErrors, false);
        this.checkYieldAwaitInDefaultParams();
        this.yieldPos = oldYieldPos;
        this.awaitPos = oldAwaitPos;
        return this.parseParenArrowList(startPos, startLoc, exprList, forInit)
      }

      if (!exprList.length || lastIsComma) { this.unexpected(this.lastTokStart); }
      if (spreadStart) { this.unexpected(spreadStart); }
      this.checkExpressionErrors(refDestructuringErrors, true);
      this.yieldPos = oldYieldPos || this.yieldPos;
      this.awaitPos = oldAwaitPos || this.awaitPos;

      if (exprList.length > 1) {
        val = this.startNodeAt(innerStartPos, innerStartLoc);
        val.expressions = exprList;
        this.finishNodeAt(val, "SequenceExpression", innerEndPos, innerEndLoc);
      } else {
        val = exprList[0];
      }
    } else {
      val = this.parseParenExpression();
    }

    if (this.options.preserveParens) {
      var par = this.startNodeAt(startPos, startLoc);
      par.expression = val;
      return this.finishNode(par, "ParenthesizedExpression")
    } else {
      return val
    }
  };

  pp$5.parseParenItem = function(item) {
    return item
  };

  pp$5.parseParenArrowList = function(startPos, startLoc, exprList, forInit) {
    return this.parseArrowExpression(this.startNodeAt(startPos, startLoc), exprList, false, forInit)
  };

  // New's precedence is slightly tricky. It must allow its argument to
  // be a `[]` or dot subscript expression, but not a call — at least,
  // not without wrapping it in parentheses. Thus, it uses the noCalls
  // argument to parseSubscripts to prevent it from consuming the
  // argument list.

  var empty = [];

  pp$5.parseNew = function() {
    if (this.containsEsc) { this.raiseRecoverable(this.start, "Escape sequence in keyword new"); }
    var node = this.startNode();
    this.next();
    if (this.options.ecmaVersion >= 6 && this.type === types$1.dot) {
      var meta = this.startNodeAt(node.start, node.loc && node.loc.start);
      meta.name = "new";
      node.meta = this.finishNode(meta, "Identifier");
      this.next();
      var containsEsc = this.containsEsc;
      node.property = this.parseIdent(true);
      if (node.property.name !== "target")
        { this.raiseRecoverable(node.property.start, "The only valid meta property for new is 'new.target'"); }
      if (containsEsc)
        { this.raiseRecoverable(node.start, "'new.target' must not contain escaped characters"); }
      if (!this.allowNewDotTarget)
        { this.raiseRecoverable(node.start, "'new.target' can only be used in functions and class static block"); }
      return this.finishNode(node, "MetaProperty")
    }
    var startPos = this.start, startLoc = this.startLoc;
    node.callee = this.parseSubscripts(this.parseExprAtom(null, false, true), startPos, startLoc, true, false);
    if (node.callee.type === "Super")
      { this.raiseRecoverable(startPos, "Invalid use of 'super'"); }
    if (this.eat(types$1.parenL)) { node.arguments = this.parseExprList(types$1.parenR, this.options.ecmaVersion >= 8, false); }
    else { node.arguments = empty; }
    return this.finishNode(node, "NewExpression")
  };

  // Parse template expression.

  pp$5.parseTemplateElement = function(ref) {
    var isTagged = ref.isTagged;

    var elem = this.startNode();
    if (this.type === types$1.invalidTemplate) {
      if (!isTagged) {
        this.raiseRecoverable(this.start, "Bad escape sequence in untagged template literal");
      }
      elem.value = {
        raw: this.value.replace(/\r\n?/g, "\n"),
        cooked: null
      };
    } else {
      elem.value = {
        raw: this.input.slice(this.start, this.end).replace(/\r\n?/g, "\n"),
        cooked: this.value
      };
    }
    this.next();
    elem.tail = this.type === types$1.backQuote;
    return this.finishNode(elem, "TemplateElement")
  };

  pp$5.parseTemplate = function(ref) {
    if ( ref === void 0 ) ref = {};
    var isTagged = ref.isTagged; if ( isTagged === void 0 ) isTagged = false;

    var node = this.startNode();
    this.next();
    node.expressions = [];
    var curElt = this.parseTemplateElement({isTagged: isTagged});
    node.quasis = [curElt];
    while (!curElt.tail) {
      if (this.type === types$1.eof) { this.raise(this.pos, "Unterminated template literal"); }
      this.expect(types$1.dollarBraceL);
      node.expressions.push(this.parseExpression());
      this.expect(types$1.braceR);
      node.quasis.push(curElt = this.parseTemplateElement({isTagged: isTagged}));
    }
    this.next();
    return this.finishNode(node, "TemplateLiteral")
  };

  pp$5.isAsyncProp = function(prop) {
    return !prop.computed && prop.key.type === "Identifier" && prop.key.name === "async" &&
      (this.type === types$1.name || this.type === types$1.num || this.type === types$1.string || this.type === types$1.bracketL || this.type.keyword || (this.options.ecmaVersion >= 9 && this.type === types$1.star)) &&
      !lineBreak.test(this.input.slice(this.lastTokEnd, this.start))
  };

  // Parse an object literal or binding pattern.

  pp$5.parseObj = function(isPattern, refDestructuringErrors) {
    var node = this.startNode(), first = true, propHash = {};
    node.properties = [];
    this.next();
    while (!this.eat(types$1.braceR)) {
      if (!first) {
        this.expect(types$1.comma);
        if (this.options.ecmaVersion >= 5 && this.afterTrailingComma(types$1.braceR)) { break }
      } else { first = false; }

      var prop = this.parseProperty(isPattern, refDestructuringErrors);
      if (!isPattern) { this.checkPropClash(prop, propHash, refDestructuringErrors); }
      node.properties.push(prop);
    }
    return this.finishNode(node, isPattern ? "ObjectPattern" : "ObjectExpression")
  };

  pp$5.parseProperty = function(isPattern, refDestructuringErrors) {
    var prop = this.startNode(), isGenerator, isAsync, startPos, startLoc;
    if (this.options.ecmaVersion >= 9 && this.eat(types$1.ellipsis)) {
      if (isPattern) {
        prop.argument = this.parseIdent(false);
        if (this.type === types$1.comma) {
          this.raiseRecoverable(this.start, "Comma is not permitted after the rest element");
        }
        return this.finishNode(prop, "RestElement")
      }
      // Parse argument.
      prop.argument = this.parseMaybeAssign(false, refDestructuringErrors);
      // To disallow trailing comma via `this.toAssignable()`.
      if (this.type === types$1.comma && refDestructuringErrors && refDestructuringErrors.trailingComma < 0) {
        refDestructuringErrors.trailingComma = this.start;
      }
      // Finish
      return this.finishNode(prop, "SpreadElement")
    }
    if (this.options.ecmaVersion >= 6) {
      prop.method = false;
      prop.shorthand = false;
      if (isPattern || refDestructuringErrors) {
        startPos = this.start;
        startLoc = this.startLoc;
      }
      if (!isPattern)
        { isGenerator = this.eat(types$1.star); }
    }
    var containsEsc = this.containsEsc;
    this.parsePropertyName(prop);
    if (!isPattern && !containsEsc && this.options.ecmaVersion >= 8 && !isGenerator && this.isAsyncProp(prop)) {
      isAsync = true;
      isGenerator = this.options.ecmaVersion >= 9 && this.eat(types$1.star);
      this.parsePropertyName(prop);
    } else {
      isAsync = false;
    }
    this.parsePropertyValue(prop, isPattern, isGenerator, isAsync, startPos, startLoc, refDestructuringErrors, containsEsc);
    return this.finishNode(prop, "Property")
  };

  pp$5.parseGetterSetter = function(prop) {
    var kind = prop.key.name;
    this.parsePropertyName(prop);
    prop.value = this.parseMethod(false);
    prop.kind = kind;
    var paramCount = prop.kind === "get" ? 0 : 1;
    if (prop.value.params.length !== paramCount) {
      var start = prop.value.start;
      if (prop.kind === "get")
        { this.raiseRecoverable(start, "getter should have no params"); }
      else
        { this.raiseRecoverable(start, "setter should have exactly one param"); }
    } else {
      if (prop.kind === "set" && prop.value.params[0].type === "RestElement")
        { this.raiseRecoverable(prop.value.params[0].start, "Setter cannot use rest params"); }
    }
  };

  pp$5.parsePropertyValue = function(prop, isPattern, isGenerator, isAsync, startPos, startLoc, refDestructuringErrors, containsEsc) {
    if ((isGenerator || isAsync) && this.type === types$1.colon)
      { this.unexpected(); }

    if (this.eat(types$1.colon)) {
      prop.value = isPattern ? this.parseMaybeDefault(this.start, this.startLoc) : this.parseMaybeAssign(false, refDestructuringErrors);
      prop.kind = "init";
    } else if (this.options.ecmaVersion >= 6 && this.type === types$1.parenL) {
      if (isPattern) { this.unexpected(); }
      prop.method = true;
      prop.value = this.parseMethod(isGenerator, isAsync);
      prop.kind = "init";
    } else if (!isPattern && !containsEsc &&
               this.options.ecmaVersion >= 5 && !prop.computed && prop.key.type === "Identifier" &&
               (prop.key.name === "get" || prop.key.name === "set") &&
               (this.type !== types$1.comma && this.type !== types$1.braceR && this.type !== types$1.eq)) {
      if (isGenerator || isAsync) { this.unexpected(); }
      this.parseGetterSetter(prop);
    } else if (this.options.ecmaVersion >= 6 && !prop.computed && prop.key.type === "Identifier") {
      if (isGenerator || isAsync) { this.unexpected(); }
      this.checkUnreserved(prop.key);
      if (prop.key.name === "await" && !this.awaitIdentPos)
        { this.awaitIdentPos = startPos; }
      if (isPattern) {
        prop.value = this.parseMaybeDefault(startPos, startLoc, this.copyNode(prop.key));
      } else if (this.type === types$1.eq && refDestructuringErrors) {
        if (refDestructuringErrors.shorthandAssign < 0)
          { refDestructuringErrors.shorthandAssign = this.start; }
        prop.value = this.parseMaybeDefault(startPos, startLoc, this.copyNode(prop.key));
      } else {
        prop.value = this.copyNode(prop.key);
      }
      prop.kind = "init";
      prop.shorthand = true;
    } else { this.unexpected(); }
  };

  pp$5.parsePropertyName = function(prop) {
    if (this.options.ecmaVersion >= 6) {
      if (this.eat(types$1.bracketL)) {
        prop.computed = true;
        prop.key = this.parseMaybeAssign();
        this.expect(types$1.bracketR);
        return prop.key
      } else {
        prop.computed = false;
      }
    }
    return prop.key = this.type === types$1.num || this.type === types$1.string ? this.parseExprAtom() : this.parseIdent(this.options.allowReserved !== "never")
  };

  // Initialize empty function node.

  pp$5.initFunction = function(node) {
    node.id = null;
    if (this.options.ecmaVersion >= 6) { node.generator = node.expression = false; }
    if (this.options.ecmaVersion >= 8) { node.async = false; }
  };

  // Parse object or class method.

  pp$5.parseMethod = function(isGenerator, isAsync, allowDirectSuper) {
    var node = this.startNode(), oldYieldPos = this.yieldPos, oldAwaitPos = this.awaitPos, oldAwaitIdentPos = this.awaitIdentPos;

    this.initFunction(node);
    if (this.options.ecmaVersion >= 6)
      { node.generator = isGenerator; }
    if (this.options.ecmaVersion >= 8)
      { node.async = !!isAsync; }

    this.yieldPos = 0;
    this.awaitPos = 0;
    this.awaitIdentPos = 0;
    this.enterScope(functionFlags(isAsync, node.generator) | SCOPE_SUPER | (allowDirectSuper ? SCOPE_DIRECT_SUPER : 0));

    this.expect(types$1.parenL);
    node.params = this.parseBindingList(types$1.parenR, false, this.options.ecmaVersion >= 8);
    this.checkYieldAwaitInDefaultParams();
    this.parseFunctionBody(node, false, true, false);

    this.yieldPos = oldYieldPos;
    this.awaitPos = oldAwaitPos;
    this.awaitIdentPos = oldAwaitIdentPos;
    return this.finishNode(node, "FunctionExpression")
  };

  // Parse arrow function expression with given parameters.

  pp$5.parseArrowExpression = function(node, params, isAsync, forInit) {
    var oldYieldPos = this.yieldPos, oldAwaitPos = this.awaitPos, oldAwaitIdentPos = this.awaitIdentPos;

    this.enterScope(functionFlags(isAsync, false) | SCOPE_ARROW);
    this.initFunction(node);
    if (this.options.ecmaVersion >= 8) { node.async = !!isAsync; }

    this.yieldPos = 0;
    this.awaitPos = 0;
    this.awaitIdentPos = 0;

    node.params = this.toAssignableList(params, true);
    this.parseFunctionBody(node, true, false, forInit);

    this.yieldPos = oldYieldPos;
    this.awaitPos = oldAwaitPos;
    this.awaitIdentPos = oldAwaitIdentPos;
    return this.finishNode(node, "ArrowFunctionExpression")
  };

  // Parse function body and check parameters.

  pp$5.parseFunctionBody = function(node, isArrowFunction, isMethod, forInit) {
    var isExpression = isArrowFunction && this.type !== types$1.braceL;
    var oldStrict = this.strict, useStrict = false;

    if (isExpression) {
      node.body = this.parseMaybeAssign(forInit);
      node.expression = true;
      this.checkParams(node, false);
    } else {
      var nonSimple = this.options.ecmaVersion >= 7 && !this.isSimpleParamList(node.params);
      if (!oldStrict || nonSimple) {
        useStrict = this.strictDirective(this.end);
        // If this is a strict mode function, verify that argument names
        // are not repeated, and it does not try to bind the words `eval`
        // or `arguments`.
        if (useStrict && nonSimple)
          { this.raiseRecoverable(node.start, "Illegal 'use strict' directive in function with non-simple parameter list"); }
      }
      // Start a new scope with regard to labels and the `inFunction`
      // flag (restore them to their old value afterwards).
      var oldLabels = this.labels;
      this.labels = [];
      if (useStrict) { this.strict = true; }

      // Add the params to varDeclaredNames to ensure that an error is thrown
      // if a let/const declaration in the function clashes with one of the params.
      this.checkParams(node, !oldStrict && !useStrict && !isArrowFunction && !isMethod && this.isSimpleParamList(node.params));
      // Ensure the function name isn't a forbidden identifier in strict mode, e.g. 'eval'
      if (this.strict && node.id) { this.checkLValSimple(node.id, BIND_OUTSIDE); }
      node.body = this.parseBlock(false, undefined, useStrict && !oldStrict);
      node.expression = false;
      this.adaptDirectivePrologue(node.body.body);
      this.labels = oldLabels;
    }
    this.exitScope();
  };

  pp$5.isSimpleParamList = function(params) {
    for (var i = 0, list = params; i < list.length; i += 1)
      {
      var param = list[i];

      if (param.type !== "Identifier") { return false
    } }
    return true
  };

  // Checks function params for various disallowed patterns such as using "eval"
  // or "arguments" and duplicate parameters.

  pp$5.checkParams = function(node, allowDuplicates) {
    var nameHash = Object.create(null);
    for (var i = 0, list = node.params; i < list.length; i += 1)
      {
      var param = list[i];

      this.checkLValInnerPattern(param, BIND_VAR, allowDuplicates ? null : nameHash);
    }
  };

  // Parses a comma-separated list of expressions, and returns them as
  // an array. `close` is the token type that ends the list, and
  // `allowEmpty` can be turned on to allow subsequent commas with
  // nothing in between them to be parsed as `null` (which is needed
  // for array literals).

  pp$5.parseExprList = function(close, allowTrailingComma, allowEmpty, refDestructuringErrors) {
    var elts = [], first = true;
    while (!this.eat(close)) {
      if (!first) {
        this.expect(types$1.comma);
        if (allowTrailingComma && this.afterTrailingComma(close)) { break }
      } else { first = false; }

      var elt = (void 0);
      if (allowEmpty && this.type === types$1.comma)
        { elt = null; }
      else if (this.type === types$1.ellipsis) {
        elt = this.parseSpread(refDestructuringErrors);
        if (refDestructuringErrors && this.type === types$1.comma && refDestructuringErrors.trailingComma < 0)
          { refDestructuringErrors.trailingComma = this.start; }
      } else {
        elt = this.parseMaybeAssign(false, refDestructuringErrors);
      }
      elts.push(elt);
    }
    return elts
  };

  pp$5.checkUnreserved = function(ref) {
    var start = ref.start;
    var end = ref.end;
    var name = ref.name;

    if (this.inGenerator && name === "yield")
      { this.raiseRecoverable(start, "Cannot use 'yield' as identifier inside a generator"); }
    if (this.inAsync && name === "await")
      { this.raiseRecoverable(start, "Cannot use 'await' as identifier inside an async function"); }
    if (!(this.currentThisScope().flags & SCOPE_VAR) && name === "arguments")
      { this.raiseRecoverable(start, "Cannot use 'arguments' in class field initializer"); }
    if (this.inClassStaticBlock && (name === "arguments" || name === "await"))
      { this.raise(start, ("Cannot use " + name + " in class static initialization block")); }
    if (this.keywords.test(name))
      { this.raise(start, ("Unexpected keyword '" + name + "'")); }
    if (this.options.ecmaVersion < 6 &&
      this.input.slice(start, end).indexOf("\\") !== -1) { return }
    var re = this.strict ? this.reservedWordsStrict : this.reservedWords;
    if (re.test(name)) {
      if (!this.inAsync && name === "await")
        { this.raiseRecoverable(start, "Cannot use keyword 'await' outside an async function"); }
      this.raiseRecoverable(start, ("The keyword '" + name + "' is reserved"));
    }
  };

  // Parse the next token as an identifier. If `liberal` is true (used
  // when parsing properties), it will also convert keywords into
  // identifiers.

  pp$5.parseIdent = function(liberal) {
    var node = this.parseIdentNode();
    this.next(!!liberal);
    this.finishNode(node, "Identifier");
    if (!liberal) {
      this.checkUnreserved(node);
      if (node.name === "await" && !this.awaitIdentPos)
        { this.awaitIdentPos = node.start; }
    }
    return node
  };

  pp$5.parseIdentNode = function() {
    var node = this.startNode();
    if (this.type === types$1.name) {
      node.name = this.value;
    } else if (this.type.keyword) {
      node.name = this.type.keyword;

      // To fix https://github.com/acornjs/acorn/issues/575
      // `class` and `function` keywords push new context into this.context.
      // But there is no chance to pop the context if the keyword is consumed as an identifier such as a property name.
      // If the previous token is a dot, this does not apply because the context-managing code already ignored the keyword
      if ((node.name === "class" || node.name === "function") &&
        (this.lastTokEnd !== this.lastTokStart + 1 || this.input.charCodeAt(this.lastTokStart) !== 46)) {
        this.context.pop();
      }
      this.type = types$1.name;
    } else {
      this.unexpected();
    }
    return node
  };

  pp$5.parsePrivateIdent = function() {
    var node = this.startNode();
    if (this.type === types$1.privateId) {
      node.name = this.value;
    } else {
      this.unexpected();
    }
    this.next();
    this.finishNode(node, "PrivateIdentifier");

    // For validating existence
    if (this.options.checkPrivateFields) {
      if (this.privateNameStack.length === 0) {
        this.raise(node.start, ("Private field '#" + (node.name) + "' must be declared in an enclosing class"));
      } else {
        this.privateNameStack[this.privateNameStack.length - 1].used.push(node);
      }
    }

    return node
  };

  // Parses yield expression inside generator.

  pp$5.parseYield = function(forInit) {
    if (!this.yieldPos) { this.yieldPos = this.start; }

    var node = this.startNode();
    this.next();
    if (this.type === types$1.semi || this.canInsertSemicolon() || (this.type !== types$1.star && !this.type.startsExpr)) {
      node.delegate = false;
      node.argument = null;
    } else {
      node.delegate = this.eat(types$1.star);
      node.argument = this.parseMaybeAssign(forInit);
    }
    return this.finishNode(node, "YieldExpression")
  };

  pp$5.parseAwait = function(forInit) {
    if (!this.awaitPos) { this.awaitPos = this.start; }

    var node = this.startNode();
    this.next();
    node.argument = this.parseMaybeUnary(null, true, false, forInit);
    return this.finishNode(node, "AwaitExpression")
  };

  var pp$4 = Parser.prototype;

  // This function is used to raise exceptions on parse errors. It
  // takes an offset integer (into the current `input`) to indicate
  // the location of the error, attaches the position to the end
  // of the error message, and then raises a `SyntaxError` with that
  // message.

  pp$4.raise = function(pos, message) {
    var loc = getLineInfo(this.input, pos);
    message += " (" + loc.line + ":" + loc.column + ")";
    if (this.sourceFile) {
      message += " in " + this.sourceFile;
    }
    var err = new SyntaxError(message);
    err.pos = pos; err.loc = loc; err.raisedAt = this.pos;
    throw err
  };

  pp$4.raiseRecoverable = pp$4.raise;

  pp$4.curPosition = function() {
    if (this.options.locations) {
      return new Position(this.curLine, this.pos - this.lineStart)
    }
  };

  var pp$3 = Parser.prototype;

  var Scope = function Scope(flags) {
    this.flags = flags;
    // A list of var-declared names in the current lexical scope
    this.var = [];
    // A list of lexically-declared names in the current lexical scope
    this.lexical = [];
    // A list of lexically-declared FunctionDeclaration names in the current lexical scope
    this.functions = [];
  };

  // The functions in this module keep track of declared variables in the current scope in order to detect duplicate variable names.

  pp$3.enterScope = function(flags) {
    this.scopeStack.push(new Scope(flags));
  };

  pp$3.exitScope = function() {
    this.scopeStack.pop();
  };

  // The spec says:
  // > At the top level of a function, or script, function declarations are
  // > treated like var declarations rather than like lexical declarations.
  pp$3.treatFunctionsAsVarInScope = function(scope) {
    return (scope.flags & SCOPE_FUNCTION) || !this.inModule && (scope.flags & SCOPE_TOP)
  };

  pp$3.declareName = function(name, bindingType, pos) {
    var redeclared = false;
    if (bindingType === BIND_LEXICAL) {
      var scope = this.currentScope();
      redeclared = scope.lexical.indexOf(name) > -1 || scope.functions.indexOf(name) > -1 || scope.var.indexOf(name) > -1;
      scope.lexical.push(name);
      if (this.inModule && (scope.flags & SCOPE_TOP))
        { delete this.undefinedExports[name]; }
    } else if (bindingType === BIND_SIMPLE_CATCH) {
      var scope$1 = this.currentScope();
      scope$1.lexical.push(name);
    } else if (bindingType === BIND_FUNCTION) {
      var scope$2 = this.currentScope();
      if (this.treatFunctionsAsVar)
        { redeclared = scope$2.lexical.indexOf(name) > -1; }
      else
        { redeclared = scope$2.lexical.indexOf(name) > -1 || scope$2.var.indexOf(name) > -1; }
      scope$2.functions.push(name);
    } else {
      for (var i = this.scopeStack.length - 1; i >= 0; --i) {
        var scope$3 = this.scopeStack[i];
        if (scope$3.lexical.indexOf(name) > -1 && !((scope$3.flags & SCOPE_SIMPLE_CATCH) && scope$3.lexical[0] === name) ||
            !this.treatFunctionsAsVarInScope(scope$3) && scope$3.functions.indexOf(name) > -1) {
          redeclared = true;
          break
        }
        scope$3.var.push(name);
        if (this.inModule && (scope$3.flags & SCOPE_TOP))
          { delete this.undefinedExports[name]; }
        if (scope$3.flags & SCOPE_VAR) { break }
      }
    }
    if (redeclared) { this.raiseRecoverable(pos, ("Identifier '" + name + "' has already been declared")); }
  };

  pp$3.checkLocalExport = function(id) {
    // scope.functions must be empty as Module code is always strict.
    if (this.scopeStack[0].lexical.indexOf(id.name) === -1 &&
        this.scopeStack[0].var.indexOf(id.name) === -1) {
      this.undefinedExports[id.name] = id;
    }
  };

  pp$3.currentScope = function() {
    return this.scopeStack[this.scopeStack.length - 1]
  };

  pp$3.currentVarScope = function() {
    for (var i = this.scopeStack.length - 1;; i--) {
      var scope = this.scopeStack[i];
      if (scope.flags & (SCOPE_VAR | SCOPE_CLASS_FIELD_INIT | SCOPE_CLASS_STATIC_BLOCK)) { return scope }
    }
  };

  // Could be useful for `this`, `new.target`, `super()`, `super.property`, and `super[property]`.
  pp$3.currentThisScope = function() {
    for (var i = this.scopeStack.length - 1;; i--) {
      var scope = this.scopeStack[i];
      if (scope.flags & (SCOPE_VAR | SCOPE_CLASS_FIELD_INIT | SCOPE_CLASS_STATIC_BLOCK) &&
          !(scope.flags & SCOPE_ARROW)) { return scope }
    }
  };

  var Node = function Node(parser, pos, loc) {
    this.type = "";
    this.start = pos;
    this.end = 0;
    if (parser.options.locations)
      { this.loc = new SourceLocation(parser, loc); }
    if (parser.options.directSourceFile)
      { this.sourceFile = parser.options.directSourceFile; }
    if (parser.options.ranges)
      { this.range = [pos, 0]; }
  };

  // Start an AST node, attaching a start offset.

  var pp$2 = Parser.prototype;

  pp$2.startNode = function() {
    return new Node(this, this.start, this.startLoc)
  };

  pp$2.startNodeAt = function(pos, loc) {
    return new Node(this, pos, loc)
  };

  // Finish an AST node, adding `type` and `end` properties.

  function finishNodeAt(node, type, pos, loc) {
    node.type = type;
    node.end = pos;
    if (this.options.locations)
      { node.loc.end = loc; }
    if (this.options.ranges)
      { node.range[1] = pos; }
    return node
  }

  pp$2.finishNode = function(node, type) {
    return finishNodeAt.call(this, node, type, this.lastTokEnd, this.lastTokEndLoc)
  };

  // Finish node at given position

  pp$2.finishNodeAt = function(node, type, pos, loc) {
    return finishNodeAt.call(this, node, type, pos, loc)
  };

  pp$2.copyNode = function(node) {
    var newNode = new Node(this, node.start, this.startLoc);
    for (var prop in node) { newNode[prop] = node[prop]; }
    return newNode
  };

  // This file was generated by "bin/generate-unicode-script-values.js". Do not modify manually!
  var scriptValuesAddedInUnicode = "Berf Beria_Erfe Gara Garay Gukh Gurung_Khema Hrkt Katakana_Or_Hiragana Kawi Kirat_Rai Krai Nag_Mundari Nagm Ol_Onal Onao Sidetic Sidt Sunu Sunuwar Tai_Yo Tayo Todhri Todr Tolong_Siki Tols Tulu_Tigalari Tutg Unknown Zzzz";

  // This file contains Unicode properties extracted from the ECMAScript specification.
  // The lists are extracted like so:
  // $$('#table-binary-unicode-properties > figure > table > tbody > tr > td:nth-child(1) code').map(el => el.innerText)

  // #table-binary-unicode-properties
  var ecma9BinaryProperties = "ASCII ASCII_Hex_Digit AHex Alphabetic Alpha Any Assigned Bidi_Control Bidi_C Bidi_Mirrored Bidi_M Case_Ignorable CI Cased Changes_When_Casefolded CWCF Changes_When_Casemapped CWCM Changes_When_Lowercased CWL Changes_When_NFKC_Casefolded CWKCF Changes_When_Titlecased CWT Changes_When_Uppercased CWU Dash Default_Ignorable_Code_Point DI Deprecated Dep Diacritic Dia Emoji Emoji_Component Emoji_Modifier Emoji_Modifier_Base Emoji_Presentation Extender Ext Grapheme_Base Gr_Base Grapheme_Extend Gr_Ext Hex_Digit Hex IDS_Binary_Operator IDSB IDS_Trinary_Operator IDST ID_Continue IDC ID_Start IDS Ideographic Ideo Join_Control Join_C Logical_Order_Exception LOE Lowercase Lower Math Noncharacter_Code_Point NChar Pattern_Syntax Pat_Syn Pattern_White_Space Pat_WS Quotation_Mark QMark Radical Regional_Indicator RI Sentence_Terminal STerm Soft_Dotted SD Terminal_Punctuation Term Unified_Ideograph UIdeo Uppercase Upper Variation_Selector VS White_Space space XID_Continue XIDC XID_Start XIDS";
  var ecma10BinaryProperties = ecma9BinaryProperties + " Extended_Pictographic";
  var ecma11BinaryProperties = ecma10BinaryProperties;
  var ecma12BinaryProperties = ecma11BinaryProperties + " EBase EComp EMod EPres ExtPict";
  var ecma13BinaryProperties = ecma12BinaryProperties;
  var ecma14BinaryProperties = ecma13BinaryProperties;

  var unicodeBinaryProperties = {
    9: ecma9BinaryProperties,
    10: ecma10BinaryProperties,
    11: ecma11BinaryProperties,
    12: ecma12BinaryProperties,
    13: ecma13BinaryProperties,
    14: ecma14BinaryProperties
  };

  // #table-binary-unicode-properties-of-strings
  var ecma14BinaryPropertiesOfStrings = "Basic_Emoji Emoji_Keycap_Sequence RGI_Emoji_Modifier_Sequence RGI_Emoji_Flag_Sequence RGI_Emoji_Tag_Sequence RGI_Emoji_ZWJ_Sequence RGI_Emoji";

  var unicodeBinaryPropertiesOfStrings = {
    9: "",
    10: "",
    11: "",
    12: "",
    13: "",
    14: ecma14BinaryPropertiesOfStrings
  };

  // #table-unicode-general-category-values
  var unicodeGeneralCategoryValues = "Cased_Letter LC Close_Punctuation Pe Connector_Punctuation Pc Control Cc cntrl Currency_Symbol Sc Dash_Punctuation Pd Decimal_Number Nd digit Enclosing_Mark Me Final_Punctuation Pf Format Cf Initial_Punctuation Pi Letter L Letter_Number Nl Line_Separator Zl Lowercase_Letter Ll Mark M Combining_Mark Math_Symbol Sm Modifier_Letter Lm Modifier_Symbol Sk Nonspacing_Mark Mn Number N Open_Punctuation Ps Other C Other_Letter Lo Other_Number No Other_Punctuation Po Other_Symbol So Paragraph_Separator Zp Private_Use Co Punctuation P punct Separator Z Space_Separator Zs Spacing_Mark Mc Surrogate Cs Symbol S Titlecase_Letter Lt Unassigned Cn Uppercase_Letter Lu";

  // #table-unicode-script-values
  var ecma9ScriptValues = "Adlam Adlm Ahom Anatolian_Hieroglyphs Hluw Arabic Arab Armenian Armn Avestan Avst Balinese Bali Bamum Bamu Bassa_Vah Bass Batak Batk Bengali Beng Bhaiksuki Bhks Bopomofo Bopo Brahmi Brah Braille Brai Buginese Bugi Buhid Buhd Canadian_Aboriginal Cans Carian Cari Caucasian_Albanian Aghb Chakma Cakm Cham Cham Cherokee Cher Common Zyyy Coptic Copt Qaac Cuneiform Xsux Cypriot Cprt Cyrillic Cyrl Deseret Dsrt Devanagari Deva Duployan Dupl Egyptian_Hieroglyphs Egyp Elbasan Elba Ethiopic Ethi Georgian Geor Glagolitic Glag Gothic Goth Grantha Gran Greek Grek Gujarati Gujr Gurmukhi Guru Han Hani Hangul Hang Hanunoo Hano Hatran Hatr Hebrew Hebr Hiragana Hira Imperial_Aramaic Armi Inherited Zinh Qaai Inscriptional_Pahlavi Phli Inscriptional_Parthian Prti Javanese Java Kaithi Kthi Kannada Knda Katakana Kana Kayah_Li Kali Kharoshthi Khar Khmer Khmr Khojki Khoj Khudawadi Sind Lao Laoo Latin Latn Lepcha Lepc Limbu Limb Linear_A Lina Linear_B Linb Lisu Lisu Lycian Lyci Lydian Lydi Mahajani Mahj Malayalam Mlym Mandaic Mand Manichaean Mani Marchen Marc Masaram_Gondi Gonm Meetei_Mayek Mtei Mende_Kikakui Mend Meroitic_Cursive Merc Meroitic_Hieroglyphs Mero Miao Plrd Modi Mongolian Mong Mro Mroo Multani Mult Myanmar Mymr Nabataean Nbat New_Tai_Lue Talu Newa Newa Nko Nkoo Nushu Nshu Ogham Ogam Ol_Chiki Olck Old_Hungarian Hung Old_Italic Ital Old_North_Arabian Narb Old_Permic Perm Old_Persian Xpeo Old_South_Arabian Sarb Old_Turkic Orkh Oriya Orya Osage Osge Osmanya Osma Pahawh_Hmong Hmng Palmyrene Palm Pau_Cin_Hau Pauc Phags_Pa Phag Phoenician Phnx Psalter_Pahlavi Phlp Rejang Rjng Runic Runr Samaritan Samr Saurashtra Saur Sharada Shrd Shavian Shaw Siddham Sidd SignWriting Sgnw Sinhala Sinh Sora_Sompeng Sora Soyombo Soyo Sundanese Sund Syloti_Nagri Sylo Syriac Syrc Tagalog Tglg Tagbanwa Tagb Tai_Le Tale Tai_Tham Lana Tai_Viet Tavt Takri Takr Tamil Taml Tangut Tang Telugu Telu Thaana Thaa Thai Thai Tibetan Tibt Tifinagh Tfng Tirhuta Tirh Ugaritic Ugar Vai Vaii Warang_Citi Wara Yi Yiii Zanabazar_Square Zanb";
  var ecma10ScriptValues = ecma9ScriptValues + " Dogra Dogr Gunjala_Gondi Gong Hanifi_Rohingya Rohg Makasar Maka Medefaidrin Medf Old_Sogdian Sogo Sogdian Sogd";
  var ecma11ScriptValues = ecma10ScriptValues + " Elymaic Elym Nandinagari Nand Nyiakeng_Puachue_Hmong Hmnp Wancho Wcho";
  var ecma12ScriptValues = ecma11ScriptValues + " Chorasmian Chrs Diak Dives_Akuru Khitan_Small_Script Kits Yezi Yezidi";
  var ecma13ScriptValues = ecma12ScriptValues + " Cypro_Minoan Cpmn Old_Uyghur Ougr Tangsa Tnsa Toto Vithkuqi Vith";
  var ecma14ScriptValues = ecma13ScriptValues + " " + scriptValuesAddedInUnicode;

  var unicodeScriptValues = {
    9: ecma9ScriptValues,
    10: ecma10ScriptValues,
    11: ecma11ScriptValues,
    12: ecma12ScriptValues,
    13: ecma13ScriptValues,
    14: ecma14ScriptValues
  };

  var data = {};
  function buildUnicodeData(ecmaVersion) {
    var d = data[ecmaVersion] = {
      binary: wordsRegexp(unicodeBinaryProperties[ecmaVersion] + " " + unicodeGeneralCategoryValues),
      binaryOfStrings: wordsRegexp(unicodeBinaryPropertiesOfStrings[ecmaVersion]),
      nonBinary: {
        General_Category: wordsRegexp(unicodeGeneralCategoryValues),
        Script: wordsRegexp(unicodeScriptValues[ecmaVersion])
      }
    };
    d.nonBinary.Script_Extensions = d.nonBinary.Script;

    d.nonBinary.gc = d.nonBinary.General_Category;
    d.nonBinary.sc = d.nonBinary.Script;
    d.nonBinary.scx = d.nonBinary.Script_Extensions;
  }

  for (var i = 0, list = [9, 10, 11, 12, 13, 14]; i < list.length; i += 1) {
    var ecmaVersion = list[i];

    buildUnicodeData(ecmaVersion);
  }

  var pp$1 = Parser.prototype;

  // Track disjunction structure to determine whether a duplicate
  // capture group name is allowed because it is in a separate branch.
  var BranchID = function BranchID(parent, base) {
    // Parent disjunction branch
    this.parent = parent;
    // Identifies this set of sibling branches
    this.base = base || this;
  };

  BranchID.prototype.separatedFrom = function separatedFrom (alt) {
    // A branch is separate from another branch if they or any of
    // their parents are siblings in a given disjunction
    for (var self = this; self; self = self.parent) {
      for (var other = alt; other; other = other.parent) {
        if (self.base === other.base && self !== other) { return true }
      }
    }
    return false
  };

  BranchID.prototype.sibling = function sibling () {
    return new BranchID(this.parent, this.base)
  };

  var RegExpValidationState = function RegExpValidationState(parser) {
    this.parser = parser;
    this.validFlags = "gim" + (parser.options.ecmaVersion >= 6 ? "uy" : "") + (parser.options.ecmaVersion >= 9 ? "s" : "") + (parser.options.ecmaVersion >= 13 ? "d" : "") + (parser.options.ecmaVersion >= 15 ? "v" : "");
    this.unicodeProperties = data[parser.options.ecmaVersion >= 14 ? 14 : parser.options.ecmaVersion];
    this.source = "";
    this.flags = "";
    this.start = 0;
    this.switchU = false;
    this.switchV = false;
    this.switchN = false;
    this.pos = 0;
    this.lastIntValue = 0;
    this.lastStringValue = "";
    this.lastAssertionIsQuantifiable = false;
    this.numCapturingParens = 0;
    this.maxBackReference = 0;
    this.groupNames = Object.create(null);
    this.backReferenceNames = [];
    this.branchID = null;
  };

  RegExpValidationState.prototype.reset = function reset (start, pattern, flags) {
    var unicodeSets = flags.indexOf("v") !== -1;
    var unicode = flags.indexOf("u") !== -1;
    this.start = start | 0;
    this.source = pattern + "";
    this.flags = flags;
    if (unicodeSets && this.parser.options.ecmaVersion >= 15) {
      this.switchU = true;
      this.switchV = true;
      this.switchN = true;
    } else {
      this.switchU = unicode && this.parser.options.ecmaVersion >= 6;
      this.switchV = false;
      this.switchN = unicode && this.parser.options.ecmaVersion >= 9;
    }
  };

  RegExpValidationState.prototype.raise = function raise (message) {
    this.parser.raiseRecoverable(this.start, ("Invalid regular expression: /" + (this.source) + "/: " + message));
  };

  // If u flag is given, this returns the code point at the index (it combines a surrogate pair).
  // Otherwise, this returns the code unit of the index (can be a part of a surrogate pair).
  RegExpValidationState.prototype.at = function at (i, forceU) {
      if ( forceU === void 0 ) forceU = false;

    var s = this.source;
    var l = s.length;
    if (i >= l) {
      return -1
    }
    var c = s.charCodeAt(i);
    if (!(forceU || this.switchU) || c <= 0xD7FF || c >= 0xE000 || i + 1 >= l) {
      return c
    }
    var next = s.charCodeAt(i + 1);
    return next >= 0xDC00 && next <= 0xDFFF ? (c << 10) + next - 0x35FDC00 : c
  };

  RegExpValidationState.prototype.nextIndex = function nextIndex (i, forceU) {
      if ( forceU === void 0 ) forceU = false;

    var s = this.source;
    var l = s.length;
    if (i >= l) {
      return l
    }
    var c = s.charCodeAt(i), next;
    if (!(forceU || this.switchU) || c <= 0xD7FF || c >= 0xE000 || i + 1 >= l ||
        (next = s.charCodeAt(i + 1)) < 0xDC00 || next > 0xDFFF) {
      return i + 1
    }
    return i + 2
  };

  RegExpValidationState.prototype.current = function current (forceU) {
      if ( forceU === void 0 ) forceU = false;

    return this.at(this.pos, forceU)
  };

  RegExpValidationState.prototype.lookahead = function lookahead (forceU) {
      if ( forceU === void 0 ) forceU = false;

    return this.at(this.nextIndex(this.pos, forceU), forceU)
  };

  RegExpValidationState.prototype.advance = function advance (forceU) {
      if ( forceU === void 0 ) forceU = false;

    this.pos = this.nextIndex(this.pos, forceU);
  };

  RegExpValidationState.prototype.eat = function eat (ch, forceU) {
      if ( forceU === void 0 ) forceU = false;

    if (this.current(forceU) === ch) {
      this.advance(forceU);
      return true
    }
    return false
  };

  RegExpValidationState.prototype.eatChars = function eatChars (chs, forceU) {
      if ( forceU === void 0 ) forceU = false;

    var pos = this.pos;
    for (var i = 0, list = chs; i < list.length; i += 1) {
      var ch = list[i];

        var current = this.at(pos, forceU);
      if (current === -1 || current !== ch) {
        return false
      }
      pos = this.nextIndex(pos, forceU);
    }
    this.pos = pos;
    return true
  };

  /**
   * Validate the flags part of a given RegExpLiteral.
   *
   * @param {RegExpValidationState} state The state to validate RegExp.
   * @returns {void}
   */
  pp$1.validateRegExpFlags = function(state) {
    var validFlags = state.validFlags;
    var flags = state.flags;

    var u = false;
    var v = false;

    for (var i = 0; i < flags.length; i++) {
      var flag = flags.charAt(i);
      if (validFlags.indexOf(flag) === -1) {
        this.raise(state.start, "Invalid regular expression flag");
      }
      if (flags.indexOf(flag, i + 1) > -1) {
        this.raise(state.start, "Duplicate regular expression flag");
      }
      if (flag === "u") { u = true; }
      if (flag === "v") { v = true; }
    }
    if (this.options.ecmaVersion >= 15 && u && v) {
      this.raise(state.start, "Invalid regular expression flag");
    }
  };

  function hasProp(obj) {
    for (var _ in obj) { return true }
    return false
  }

  /**
   * Validate the pattern part of a given RegExpLiteral.
   *
   * @param {RegExpValidationState} state The state to validate RegExp.
   * @returns {void}
   */
  pp$1.validateRegExpPattern = function(state) {
    this.regexp_pattern(state);

    // The goal symbol for the parse is |Pattern[~U, ~N]|. If the result of
    // parsing contains a |GroupName|, reparse with the goal symbol
    // |Pattern[~U, +N]| and use this result instead. Throw a *SyntaxError*
    // exception if _P_ did not conform to the grammar, if any elements of _P_
    // were not matched by the parse, or if any Early Error conditions exist.
    if (!state.switchN && this.options.ecmaVersion >= 9 && hasProp(state.groupNames)) {
      state.switchN = true;
      this.regexp_pattern(state);
    }
  };

  // https://www.ecma-international.org/ecma-262/8.0/#prod-Pattern
  pp$1.regexp_pattern = function(state) {
    state.pos = 0;
    state.lastIntValue = 0;
    state.lastStringValue = "";
    state.lastAssertionIsQuantifiable = false;
    state.numCapturingParens = 0;
    state.maxBackReference = 0;
    state.groupNames = Object.create(null);
    state.backReferenceNames.length = 0;
    state.branchID = null;

    this.regexp_disjunction(state);

    if (state.pos !== state.source.length) {
      // Make the same messages as V8.
      if (state.eat(0x29 /* ) */)) {
        state.raise("Unmatched ')'");
      }
      if (state.eat(0x5D /* ] */) || state.eat(0x7D /* } */)) {
        state.raise("Lone quantifier brackets");
      }
    }
    if (state.maxBackReference > state.numCapturingParens) {
      state.raise("Invalid escape");
    }
    for (var i = 0, list = state.backReferenceNames; i < list.length; i += 1) {
      var name = list[i];

      if (!state.groupNames[name]) {
        state.raise("Invalid named capture referenced");
      }
    }
  };

  // https://www.ecma-international.org/ecma-262/8.0/#prod-Disjunction
  pp$1.regexp_disjunction = function(state) {
    var trackDisjunction = this.options.ecmaVersion >= 16;
    if (trackDisjunction) { state.branchID = new BranchID(state.branchID, null); }
    this.regexp_alternative(state);
    while (state.eat(0x7C /* | */)) {
      if (trackDisjunction) { state.branchID = state.branchID.sibling(); }
      this.regexp_alternative(state);
    }
    if (trackDisjunction) { state.branchID = state.branchID.parent; }

    // Make the same message as V8.
    if (this.regexp_eatQuantifier(state, true)) {
      state.raise("Nothing to repeat");
    }
    if (state.eat(0x7B /* { */)) {
      state.raise("Lone quantifier brackets");
    }
  };

  // https://www.ecma-international.org/ecma-262/8.0/#prod-Alternative
  pp$1.regexp_alternative = function(state) {
    while (state.pos < state.source.length && this.regexp_eatTerm(state)) {}
  };

  // https://www.ecma-international.org/ecma-262/8.0/#prod-annexB-Term
  pp$1.regexp_eatTerm = function(state) {
    if (this.regexp_eatAssertion(state)) {
      // Handle `QuantifiableAssertion Quantifier` alternative.
      // `state.lastAssertionIsQuantifiable` is true if the last eaten Assertion
      // is a QuantifiableAssertion.
      if (state.lastAssertionIsQuantifiable && this.regexp_eatQuantifier(state)) {
        // Make the same message as V8.
        if (state.switchU) {
          state.raise("Invalid quantifier");
        }
      }
      return true
    }

    if (state.switchU ? this.regexp_eatAtom(state) : this.regexp_eatExtendedAtom(state)) {
      this.regexp_eatQuantifier(state);
      return true
    }

    return false
  };

  // https://www.ecma-international.org/ecma-262/8.0/#prod-annexB-Assertion
  pp$1.regexp_eatAssertion = function(state) {
    var start = state.pos;
    state.lastAssertionIsQuantifiable = false;

    // ^, $
    if (state.eat(0x5E /* ^ */) || state.eat(0x24 /* $ */)) {
      return true
    }

    // \b \B
    if (state.eat(0x5C /* \ */)) {
      if (state.eat(0x42 /* B */) || state.eat(0x62 /* b */)) {
        return true
      }
      state.pos = start;
    }

    // Lookahead / Lookbehind
    if (state.eat(0x28 /* ( */) && state.eat(0x3F /* ? */)) {
      var lookbehind = false;
      if (this.options.ecmaVersion >= 9) {
        lookbehind = state.eat(0x3C /* < */);
      }
      if (state.eat(0x3D /* = */) || state.eat(0x21 /* ! */)) {
        this.regexp_disjunction(state);
        if (!state.eat(0x29 /* ) */)) {
          state.raise("Unterminated group");
        }
        state.lastAssertionIsQuantifiable = !lookbehind;
        return true
      }
    }

    state.pos = start;
    return false
  };

  // https://www.ecma-international.org/ecma-262/8.0/#prod-Quantifier
  pp$1.regexp_eatQuantifier = function(state, noError) {
    if ( noError === void 0 ) noError = false;

    if (this.regexp_eatQuantifierPrefix(state, noError)) {
      state.eat(0x3F /* ? */);
      return true
    }
    return false
  };

  // https://www.ecma-international.org/ecma-262/8.0/#prod-QuantifierPrefix
  pp$1.regexp_eatQuantifierPrefix = function(state, noError) {
    return (
      state.eat(0x2A /* * */) ||
      state.eat(0x2B /* + */) ||
      state.eat(0x3F /* ? */) ||
      this.regexp_eatBracedQuantifier(state, noError)
    )
  };
  pp$1.regexp_eatBracedQuantifier = function(state, noError) {
    var start = state.pos;
    if (state.eat(0x7B /* { */)) {
      var min = 0, max = -1;
      if (this.regexp_eatDecimalDigits(state)) {
        min = state.lastIntValue;
        if (state.eat(0x2C /* , */) && this.regexp_eatDecimalDigits(state)) {
          max = state.lastIntValue;
        }
        if (state.eat(0x7D /* } */)) {
          // SyntaxError in https://www.ecma-international.org/ecma-262/8.0/#sec-term
          if (max !== -1 && max < min && !noError) {
            state.raise("numbers out of order in {} quantifier");
          }
          return true
        }
      }
      if (state.switchU && !noError) {
        state.raise("Incomplete quantifier");
      }
      state.pos = start;
    }
    return false
  };

  // https://www.ecma-international.org/ecma-262/8.0/#prod-Atom
  pp$1.regexp_eatAtom = function(state) {
    return (
      this.regexp_eatPatternCharacters(state) ||
      state.eat(0x2E /* . */) ||
      this.regexp_eatReverseSolidusAtomEscape(state) ||
      this.regexp_eatCharacterClass(state) ||
      this.regexp_eatUncapturingGroup(state) ||
      this.regexp_eatCapturingGroup(state)
    )
  };
  pp$1.regexp_eatReverseSolidusAtomEscape = function(state) {
    var start = state.pos;
    if (state.eat(0x5C /* \ */)) {
      if (this.regexp_eatAtomEscape(state)) {
        return true
      }
      state.pos = start;
    }
    return false
  };
  pp$1.regexp_eatUncapturingGroup = function(state) {
    var start = state.pos;
    if (state.eat(0x28 /* ( */)) {
      if (state.eat(0x3F /* ? */)) {
        if (this.options.ecmaVersion >= 16) {
          var addModifiers = this.regexp_eatModifiers(state);
          var hasHyphen = state.eat(0x2D /* - */);
          if (addModifiers || hasHyphen) {
            for (var i = 0; i < addModifiers.length; i++) {
              var modifier = addModifiers.charAt(i);
              if (addModifiers.indexOf(modifier, i + 1) > -1) {
                state.raise("Duplicate regular expression modifiers");
              }
            }
            if (hasHyphen) {
              var removeModifiers = this.regexp_eatModifiers(state);
              if (!addModifiers && !removeModifiers && state.current() === 0x3A /* : */) {
                state.raise("Invalid regular expression modifiers");
              }
              for (var i$1 = 0; i$1 < removeModifiers.length; i$1++) {
                var modifier$1 = removeModifiers.charAt(i$1);
                if (
                  removeModifiers.indexOf(modifier$1, i$1 + 1) > -1 ||
                  addModifiers.indexOf(modifier$1) > -1
                ) {
                  state.raise("Duplicate regular expression modifiers");
                }
              }
            }
          }
        }
        if (state.eat(0x3A /* : */)) {
          this.regexp_disjunction(state);
          if (state.eat(0x29 /* ) */)) {
            return true
          }
          state.raise("Unterminated group");
        }
      }
      state.pos = start;
    }
    return false
  };
  pp$1.regexp_eatCapturingGroup = function(state) {
    if (state.eat(0x28 /* ( */)) {
      if (this.options.ecmaVersion >= 9) {
        this.regexp_groupSpecifier(state);
      } else if (state.current() === 0x3F /* ? */) {
        state.raise("Invalid group");
      }
      this.regexp_disjunction(state);
      if (state.eat(0x29 /* ) */)) {
        state.numCapturingParens += 1;
        return true
      }
      state.raise("Unterminated group");
    }
    return false
  };
  // RegularExpressionModifiers ::
  //   [empty]
  //   RegularExpressionModifiers RegularExpressionModifier
  pp$1.regexp_eatModifiers = function(state) {
    var modifiers = "";
    var ch = 0;
    while ((ch = state.current()) !== -1 && isRegularExpressionModifier(ch)) {
      modifiers += codePointToString(ch);
      state.advance();
    }
    return modifiers
  };
  // RegularExpressionModifier :: one of
  //   `i` `m` `s`
  function isRegularExpressionModifier(ch) {
    return ch === 0x69 /* i */ || ch === 0x6d /* m */ || ch === 0x73 /* s */
  }

  // https://www.ecma-international.org/ecma-262/8.0/#prod-annexB-ExtendedAtom
  pp$1.regexp_eatExtendedAtom = function(state) {
    return (
      state.eat(0x2E /* . */) ||
      this.regexp_eatReverseSolidusAtomEscape(state) ||
      this.regexp_eatCharacterClass(state) ||
      this.regexp_eatUncapturingGroup(state) ||
      this.regexp_eatCapturingGroup(state) ||
      this.regexp_eatInvalidBracedQuantifier(state) ||
      this.regexp_eatExtendedPatternCharacter(state)
    )
  };

  // https://www.ecma-international.org/ecma-262/8.0/#prod-annexB-InvalidBracedQuantifier
  pp$1.regexp_eatInvalidBracedQuantifier = function(state) {
    if (this.regexp_eatBracedQuantifier(state, true)) {
      state.raise("Nothing to repeat");
    }
    return false
  };

  // https://www.ecma-international.org/ecma-262/8.0/#prod-SyntaxCharacter
  pp$1.regexp_eatSyntaxCharacter = function(state) {
    var ch = state.current();
    if (isSyntaxCharacter(ch)) {
      state.lastIntValue = ch;
      state.advance();
      return true
    }
    return false
  };
  function isSyntaxCharacter(ch) {
    return (
      ch === 0x24 /* $ */ ||
      ch >= 0x28 /* ( */ && ch <= 0x2B /* + */ ||
      ch === 0x2E /* . */ ||
      ch === 0x3F /* ? */ ||
      ch >= 0x5B /* [ */ && ch <= 0x5E /* ^ */ ||
      ch >= 0x7B /* { */ && ch <= 0x7D /* } */
    )
  }

  // https://www.ecma-international.org/ecma-262/8.0/#prod-PatternCharacter
  // But eat eager.
  pp$1.regexp_eatPatternCharacters = function(state) {
    var start = state.pos;
    var ch = 0;
    while ((ch = state.current()) !== -1 && !isSyntaxCharacter(ch)) {
      state.advance();
    }
    return state.pos !== start
  };

  // https://www.ecma-international.org/ecma-262/8.0/#prod-annexB-ExtendedPatternCharacter
  pp$1.regexp_eatExtendedPatternCharacter = function(state) {
    var ch = state.current();
    if (
      ch !== -1 &&
      ch !== 0x24 /* $ */ &&
      !(ch >= 0x28 /* ( */ && ch <= 0x2B /* + */) &&
      ch !== 0x2E /* . */ &&
      ch !== 0x3F /* ? */ &&
      ch !== 0x5B /* [ */ &&
      ch !== 0x5E /* ^ */ &&
      ch !== 0x7C /* | */
    ) {
      state.advance();
      return true
    }
    return false
  };

  // GroupSpecifier ::
  //   [empty]
  //   `?` GroupName
  pp$1.regexp_groupSpecifier = function(state) {
    if (state.eat(0x3F /* ? */)) {
      if (!this.regexp_eatGroupName(state)) { state.raise("Invalid group"); }
      var trackDisjunction = this.options.ecmaVersion >= 16;
      var known = state.groupNames[state.lastStringValue];
      if (known) {
        if (trackDisjunction) {
          for (var i = 0, list = known; i < list.length; i += 1) {
            var altID = list[i];

            if (!altID.separatedFrom(state.branchID))
              { state.raise("Duplicate capture group name"); }
          }
        } else {
          state.raise("Duplicate capture group name");
        }
      }
      if (trackDisjunction) {
        (known || (state.groupNames[state.lastStringValue] = [])).push(state.branchID);
      } else {
        state.groupNames[state.lastStringValue] = true;
      }
    }
  };

  // GroupName ::
  //   `<` RegExpIdentifierName `>`
  // Note: this updates `state.lastStringValue` property with the eaten name.
  pp$1.regexp_eatGroupName = function(state) {
    state.lastStringValue = "";
    if (state.eat(0x3C /* < */)) {
      if (this.regexp_eatRegExpIdentifierName(state) && state.eat(0x3E /* > */)) {
        return true
      }
      state.raise("Invalid capture group name");
    }
    return false
  };

  // RegExpIdentifierName ::
  //   RegExpIdentifierStart
  //   RegExpIdentifierName RegExpIdentifierPart
  // Note: this updates `state.lastStringValue` property with the eaten name.
  pp$1.regexp_eatRegExpIdentifierName = function(state) {
    state.lastStringValue = "";
    if (this.regexp_eatRegExpIdentifierStart(state)) {
      state.lastStringValue += codePointToString(state.lastIntValue);
      while (this.regexp_eatRegExpIdentifierPart(state)) {
        state.lastStringValue += codePointToString(state.lastIntValue);
      }
      return true
    }
    return false
  };

  // RegExpIdentifierStart ::
  //   UnicodeIDStart
  //   `$`
  //   `_`
  //   `\` RegExpUnicodeEscapeSequence[+U]
  pp$1.regexp_eatRegExpIdentifierStart = function(state) {
    var start = state.pos;
    var forceU = this.options.ecmaVersion >= 11;
    var ch = state.current(forceU);
    state.advance(forceU);

    if (ch === 0x5C /* \ */ && this.regexp_eatRegExpUnicodeEscapeSequence(state, forceU)) {
      ch = state.lastIntValue;
    }
    if (isRegExpIdentifierStart(ch)) {
      state.lastIntValue = ch;
      return true
    }

    state.pos = start;
    return false
  };
  function isRegExpIdentifierStart(ch) {
    return isIdentifierStart(ch, true) || ch === 0x24 /* $ */ || ch === 0x5F /* _ */
  }

  // RegExpIdentifierPart ::
  //   UnicodeIDContinue
  //   `$`
  //   `_`
  //   `\` RegExpUnicodeEscapeSequence[+U]
  //   <ZWNJ>
  //   <ZWJ>
  pp$1.regexp_eatRegExpIdentifierPart = function(state) {
    var start = state.pos;
    var forceU = this.options.ecmaVersion >= 11;
    var ch = state.current(forceU);
    state.advance(forceU);

    if (ch === 0x5C /* \ */ && this.regexp_eatRegExpUnicodeEscapeSequence(state, forceU)) {
      ch = state.lastIntValue;
    }
    if (isRegExpIdentifierPart(ch)) {
      state.lastIntValue = ch;
      return true
    }

    state.pos = start;
    return false
  };
  function isRegExpIdentifierPart(ch) {
    return isIdentifierChar(ch, true) || ch === 0x24 /* $ */ || ch === 0x5F /* _ */ || ch === 0x200C /* <ZWNJ> */ || ch === 0x200D /* <ZWJ> */
  }

  // https://www.ecma-international.org/ecma-262/8.0/#prod-annexB-AtomEscape
  pp$1.regexp_eatAtomEscape = function(state) {
    if (
      this.regexp_eatBackReference(state) ||
      this.regexp_eatCharacterClassEscape(state) ||
      this.regexp_eatCharacterEscape(state) ||
      (state.switchN && this.regexp_eatKGroupName(state))
    ) {
      return true
    }
    if (state.switchU) {
      // Make the same message as V8.
      if (state.current() === 0x63 /* c */) {
        state.raise("Invalid unicode escape");
      }
      state.raise("Invalid escape");
    }
    return false
  };
  pp$1.regexp_eatBackReference = function(state) {
    var start = state.pos;
    if (this.regexp_eatDecimalEscape(state)) {
      var n = state.lastIntValue;
      if (state.switchU) {
        // For SyntaxError in https://www.ecma-international.org/ecma-262/8.0/#sec-atomescape
        if (n > state.maxBackReference) {
          state.maxBackReference = n;
        }
        return true
      }
      if (n <= state.numCapturingParens) {
        return true
      }
      state.pos = start;
    }
    return false
  };
  pp$1.regexp_eatKGroupName = function(state) {
    if (state.eat(0x6B /* k */)) {
      if (this.regexp_eatGroupName(state)) {
        state.backReferenceNames.push(state.lastStringValue);
        return true
      }
      state.raise("Invalid named reference");
    }
    return false
  };

  // https://www.ecma-international.org/ecma-262/8.0/#prod-annexB-CharacterEscape
  pp$1.regexp_eatCharacterEscape = function(state) {
    return (
      this.regexp_eatControlEscape(state) ||
      this.regexp_eatCControlLetter(state) ||
      this.regexp_eatZero(state) ||
      this.regexp_eatHexEscapeSequence(state) ||
      this.regexp_eatRegExpUnicodeEscapeSequence(state, false) ||
      (!state.switchU && this.regexp_eatLegacyOctalEscapeSequence(state)) ||
      this.regexp_eatIdentityEscape(state)
    )
  };
  pp$1.regexp_eatCControlLetter = function(state) {
    var start = state.pos;
    if (state.eat(0x63 /* c */)) {
      if (this.regexp_eatControlLetter(state)) {
        return true
      }
      state.pos = start;
    }
    return false
  };
  pp$1.regexp_eatZero = function(state) {
    if (state.current() === 0x30 /* 0 */ && !isDecimalDigit(state.lookahead())) {
      state.lastIntValue = 0;
      state.advance();
      return true
    }
    return false
  };

  // https://www.ecma-international.org/ecma-262/8.0/#prod-ControlEscape
  pp$1.regexp_eatControlEscape = function(state) {
    var ch = state.current();
    if (ch === 0x74 /* t */) {
      state.lastIntValue = 0x09; /* \t */
      state.advance();
      return true
    }
    if (ch === 0x6E /* n */) {
      state.lastIntValue = 0x0A; /* \n */
      state.advance();
      return true
    }
    if (ch === 0x76 /* v */) {
      state.lastIntValue = 0x0B; /* \v */
      state.advance();
      return true
    }
    if (ch === 0x66 /* f */) {
      state.lastIntValue = 0x0C; /* \f */
      state.advance();
      return true
    }
    if (ch === 0x72 /* r */) {
      state.lastIntValue = 0x0D; /* \r */
      state.advance();
      return true
    }
    return false
  };

  // https://www.ecma-international.org/ecma-262/8.0/#prod-ControlLetter
  pp$1.regexp_eatControlLetter = function(state) {
    var ch = state.current();
    if (isControlLetter(ch)) {
      state.lastIntValue = ch % 0x20;
      state.advance();
      return true
    }
    return false
  };
  function isControlLetter(ch) {
    return (
      (ch >= 0x41 /* A */ && ch <= 0x5A /* Z */) ||
      (ch >= 0x61 /* a */ && ch <= 0x7A /* z */)
    )
  }

  // https://www.ecma-international.org/ecma-262/8.0/#prod-RegExpUnicodeEscapeSequence
  pp$1.regexp_eatRegExpUnicodeEscapeSequence = function(state, forceU) {
    if ( forceU === void 0 ) forceU = false;

    var start = state.pos;
    var switchU = forceU || state.switchU;

    if (state.eat(0x75 /* u */)) {
      if (this.regexp_eatFixedHexDigits(state, 4)) {
        var lead = state.lastIntValue;
        if (switchU && lead >= 0xD800 && lead <= 0xDBFF) {
          var leadSurrogateEnd = state.pos;
          if (state.eat(0x5C /* \ */) && state.eat(0x75 /* u */) && this.regexp_eatFixedHexDigits(state, 4)) {
            var trail = state.lastIntValue;
            if (trail >= 0xDC00 && trail <= 0xDFFF) {
              state.lastIntValue = (lead - 0xD800) * 0x400 + (trail - 0xDC00) + 0x10000;
              return true
            }
          }
          state.pos = leadSurrogateEnd;
          state.lastIntValue = lead;
        }
        return true
      }
      if (
        switchU &&
        state.eat(0x7B /* { */) &&
        this.regexp_eatHexDigits(state) &&
        state.eat(0x7D /* } */) &&
        isValidUnicode(state.lastIntValue)
      ) {
        return true
      }
      if (switchU) {
        state.raise("Invalid unicode escape");
      }
      state.pos = start;
    }

    return false
  };
  function isValidUnicode(ch) {
    return ch >= 0 && ch <= 0x10FFFF
  }

  // https://www.ecma-international.org/ecma-262/8.0/#prod-annexB-IdentityEscape
  pp$1.regexp_eatIdentityEscape = function(state) {
    if (state.switchU) {
      if (this.regexp_eatSyntaxCharacter(state)) {
        return true
      }
      if (state.eat(0x2F /* / */)) {
        state.lastIntValue = 0x2F; /* / */
        return true
      }
      return false
    }

    var ch = state.current();
    if (ch !== 0x63 /* c */ && (!state.switchN || ch !== 0x6B /* k */)) {
      state.lastIntValue = ch;
      state.advance();
      return true
    }

    return false
  };

  // https://www.ecma-international.org/ecma-262/8.0/#prod-DecimalEscape
  pp$1.regexp_eatDecimalEscape = function(state) {
    state.lastIntValue = 0;
    var ch = state.current();
    if (ch >= 0x31 /* 1 */ && ch <= 0x39 /* 9 */) {
      do {
        state.lastIntValue = 10 * state.lastIntValue + (ch - 0x30 /* 0 */);
        state.advance();
      } while ((ch = state.current()) >= 0x30 /* 0 */ && ch <= 0x39 /* 9 */)
      return true
    }
    return false
  };

  // Return values used by character set parsing methods, needed to
  // forbid negation of sets that can match strings.
  var CharSetNone = 0; // Nothing parsed
  var CharSetOk = 1; // Construct parsed, cannot contain strings
  var CharSetString = 2; // Construct parsed, can contain strings

  // https://www.ecma-international.org/ecma-262/8.0/#prod-CharacterClassEscape
  pp$1.regexp_eatCharacterClassEscape = function(state) {
    var ch = state.current();

    if (isCharacterClassEscape(ch)) {
      state.lastIntValue = -1;
      state.advance();
      return CharSetOk
    }

    var negate = false;
    if (
      state.switchU &&
      this.options.ecmaVersion >= 9 &&
      ((negate = ch === 0x50 /* P */) || ch === 0x70 /* p */)
    ) {
      state.lastIntValue = -1;
      state.advance();
      var result;
      if (
        state.eat(0x7B /* { */) &&
        (result = this.regexp_eatUnicodePropertyValueExpression(state)) &&
        state.eat(0x7D /* } */)
      ) {
        if (negate && result === CharSetString) { state.raise("Invalid property name"); }
        return result
      }
      state.raise("Invalid property name");
    }

    return CharSetNone
  };

  function isCharacterClassEscape(ch) {
    return (
      ch === 0x64 /* d */ ||
      ch === 0x44 /* D */ ||
      ch === 0x73 /* s */ ||
      ch === 0x53 /* S */ ||
      ch === 0x77 /* w */ ||
      ch === 0x57 /* W */
    )
  }

  // UnicodePropertyValueExpression ::
  //   UnicodePropertyName `=` UnicodePropertyValue
  //   LoneUnicodePropertyNameOrValue
  pp$1.regexp_eatUnicodePropertyValueExpression = function(state) {
    var start = state.pos;

    // UnicodePropertyName `=` UnicodePropertyValue
    if (this.regexp_eatUnicodePropertyName(state) && state.eat(0x3D /* = */)) {
      var name = state.lastStringValue;
      if (this.regexp_eatUnicodePropertyValue(state)) {
        var value = state.lastStringValue;
        this.regexp_validateUnicodePropertyNameAndValue(state, name, value);
        return CharSetOk
      }
    }
    state.pos = start;

    // LoneUnicodePropertyNameOrValue
    if (this.regexp_eatLoneUnicodePropertyNameOrValue(state)) {
      var nameOrValue = state.lastStringValue;
      return this.regexp_validateUnicodePropertyNameOrValue(state, nameOrValue)
    }
    return CharSetNone
  };

  pp$1.regexp_validateUnicodePropertyNameAndValue = function(state, name, value) {
    if (!hasOwn(state.unicodeProperties.nonBinary, name))
      { state.raise("Invalid property name"); }
    if (!state.unicodeProperties.nonBinary[name].test(value))
      { state.raise("Invalid property value"); }
  };

  pp$1.regexp_validateUnicodePropertyNameOrValue = function(state, nameOrValue) {
    if (state.unicodeProperties.binary.test(nameOrValue)) { return CharSetOk }
    if (state.switchV && state.unicodeProperties.binaryOfStrings.test(nameOrValue)) { return CharSetString }
    state.raise("Invalid property name");
  };

  // UnicodePropertyName ::
  //   UnicodePropertyNameCharacters
  pp$1.regexp_eatUnicodePropertyName = function(state) {
    var ch = 0;
    state.lastStringValue = "";
    while (isUnicodePropertyNameCharacter(ch = state.current())) {
      state.lastStringValue += codePointToString(ch);
      state.advance();
    }
    return state.lastStringValue !== ""
  };

  function isUnicodePropertyNameCharacter(ch) {
    return isControlLetter(ch) || ch === 0x5F /* _ */
  }

  // UnicodePropertyValue ::
  //   UnicodePropertyValueCharacters
  pp$1.regexp_eatUnicodePropertyValue = function(state) {
    var ch = 0;
    state.lastStringValue = "";
    while (isUnicodePropertyValueCharacter(ch = state.current())) {
      state.lastStringValue += codePointToString(ch);
      state.advance();
    }
    return state.lastStringValue !== ""
  };
  function isUnicodePropertyValueCharacter(ch) {
    return isUnicodePropertyNameCharacter(ch) || isDecimalDigit(ch)
  }

  // LoneUnicodePropertyNameOrValue ::
  //   UnicodePropertyValueCharacters
  pp$1.regexp_eatLoneUnicodePropertyNameOrValue = function(state) {
    return this.regexp_eatUnicodePropertyValue(state)
  };

  // https://www.ecma-international.org/ecma-262/8.0/#prod-CharacterClass
  pp$1.regexp_eatCharacterClass = function(state) {
    if (state.eat(0x5B /* [ */)) {
      var negate = state.eat(0x5E /* ^ */);
      var result = this.regexp_classContents(state);
      if (!state.eat(0x5D /* ] */))
        { state.raise("Unterminated character class"); }
      if (negate && result === CharSetString)
        { state.raise("Negated character class may contain strings"); }
      return true
    }
    return false
  };

  // https://tc39.es/ecma262/#prod-ClassContents
  // https://www.ecma-international.org/ecma-262/8.0/#prod-ClassRanges
  pp$1.regexp_classContents = function(state) {
    if (state.current() === 0x5D /* ] */) { return CharSetOk }
    if (state.switchV) { return this.regexp_classSetExpression(state) }
    this.regexp_nonEmptyClassRanges(state);
    return CharSetOk
  };

  // https://www.ecma-international.org/ecma-262/8.0/#prod-NonemptyClassRanges
  // https://www.ecma-international.org/ecma-262/8.0/#prod-NonemptyClassRangesNoDash
  pp$1.regexp_nonEmptyClassRanges = function(state) {
    while (this.regexp_eatClassAtom(state)) {
      var left = state.lastIntValue;
      if (state.eat(0x2D /* - */) && this.regexp_eatClassAtom(state)) {
        var right = state.lastIntValue;
        if (state.switchU && (left === -1 || right === -1)) {
          state.raise("Invalid character class");
        }
        if (left !== -1 && right !== -1 && left > right) {
          state.raise("Range out of order in character class");
        }
      }
    }
  };

  // https://www.ecma-international.org/ecma-262/8.0/#prod-ClassAtom
  // https://www.ecma-international.org/ecma-262/8.0/#prod-ClassAtomNoDash
  pp$1.regexp_eatClassAtom = function(state) {
    var start = state.pos;

    if (state.eat(0x5C /* \ */)) {
      if (this.regexp_eatClassEscape(state)) {
        return true
      }
      if (state.switchU) {
        // Make the same message as V8.
        var ch$1 = state.current();
        if (ch$1 === 0x63 /* c */ || isOctalDigit(ch$1)) {
          state.raise("Invalid class escape");
        }
        state.raise("Invalid escape");
      }
      state.pos = start;
    }

    var ch = state.current();
    if (ch !== 0x5D /* ] */) {
      state.lastIntValue = ch;
      state.advance();
      return true
    }

    return false
  };

  // https://www.ecma-international.org/ecma-262/8.0/#prod-annexB-ClassEscape
  pp$1.regexp_eatClassEscape = function(state) {
    var start = state.pos;

    if (state.eat(0x62 /* b */)) {
      state.lastIntValue = 0x08; /* <BS> */
      return true
    }

    if (state.switchU && state.eat(0x2D /* - */)) {
      state.lastIntValue = 0x2D; /* - */
      return true
    }

    if (!state.switchU && state.eat(0x63 /* c */)) {
      if (this.regexp_eatClassControlLetter(state)) {
        return true
      }
      state.pos = start;
    }

    return (
      this.regexp_eatCharacterClassEscape(state) ||
      this.regexp_eatCharacterEscape(state)
    )
  };

  // https://tc39.es/ecma262/#prod-ClassSetExpression
  // https://tc39.es/ecma262/#prod-ClassUnion
  // https://tc39.es/ecma262/#prod-ClassIntersection
  // https://tc39.es/ecma262/#prod-ClassSubtraction
  pp$1.regexp_classSetExpression = function(state) {
    var result = CharSetOk, subResult;
    if (this.regexp_eatClassSetRange(state)) ; else if (subResult = this.regexp_eatClassSetOperand(state)) {
      if (subResult === CharSetString) { result = CharSetString; }
      // https://tc39.es/ecma262/#prod-ClassIntersection
      var start = state.pos;
      while (state.eatChars([0x26, 0x26] /* && */)) {
        if (
          state.current() !== 0x26 /* & */ &&
          (subResult = this.regexp_eatClassSetOperand(state))
        ) {
          if (subResult !== CharSetString) { result = CharSetOk; }
          continue
        }
        state.raise("Invalid character in character class");
      }
      if (start !== state.pos) { return result }
      // https://tc39.es/ecma262/#prod-ClassSubtraction
      while (state.eatChars([0x2D, 0x2D] /* -- */)) {
        if (this.regexp_eatClassSetOperand(state)) { continue }
        state.raise("Invalid character in character class");
      }
      if (start !== state.pos) { return result }
    } else {
      state.raise("Invalid character in character class");
    }
    // https://tc39.es/ecma262/#prod-ClassUnion
    for (;;) {
      if (this.regexp_eatClassSetRange(state)) { continue }
      subResult = this.regexp_eatClassSetOperand(state);
      if (!subResult) { return result }
      if (subResult === CharSetString) { result = CharSetString; }
    }
  };

  // https://tc39.es/ecma262/#prod-ClassSetRange
  pp$1.regexp_eatClassSetRange = function(state) {
    var start = state.pos;
    if (this.regexp_eatClassSetCharacter(state)) {
      var left = state.lastIntValue;
      if (state.eat(0x2D /* - */) && this.regexp_eatClassSetCharacter(state)) {
        var right = state.lastIntValue;
        if (left !== -1 && right !== -1 && left > right) {
          state.raise("Range out of order in character class");
        }
        return true
      }
      state.pos = start;
    }
    return false
  };

  // https://tc39.es/ecma262/#prod-ClassSetOperand
  pp$1.regexp_eatClassSetOperand = function(state) {
    if (this.regexp_eatClassSetCharacter(state)) { return CharSetOk }
    return this.regexp_eatClassStringDisjunction(state) || this.regexp_eatNestedClass(state)
  };

  // https://tc39.es/ecma262/#prod-NestedClass
  pp$1.regexp_eatNestedClass = function(state) {
    var start = state.pos;
    if (state.eat(0x5B /* [ */)) {
      var negate = state.eat(0x5E /* ^ */);
      var result = this.regexp_classContents(state);
      if (state.eat(0x5D /* ] */)) {
        if (negate && result === CharSetString) {
          state.raise("Negated character class may contain strings");
        }
        return result
      }
      state.pos = start;
    }
    if (state.eat(0x5C /* \ */)) {
      var result$1 = this.regexp_eatCharacterClassEscape(state);
      if (result$1) {
        return result$1
      }
      state.pos = start;
    }
    return null
  };

  // https://tc39.es/ecma262/#prod-ClassStringDisjunction
  pp$1.regexp_eatClassStringDisjunction = function(state) {
    var start = state.pos;
    if (state.eatChars([0x5C, 0x71] /* \q */)) {
      if (state.eat(0x7B /* { */)) {
        var result = this.regexp_classStringDisjunctionContents(state);
        if (state.eat(0x7D /* } */)) {
          return result
        }
      } else {
        // Make the same message as V8.
        state.raise("Invalid escape");
      }
      state.pos = start;
    }
    return null
  };

  // https://tc39.es/ecma262/#prod-ClassStringDisjunctionContents
  pp$1.regexp_classStringDisjunctionContents = function(state) {
    var result = this.regexp_classString(state);
    while (state.eat(0x7C /* | */)) {
      if (this.regexp_classString(state) === CharSetString) { result = CharSetString; }
    }
    return result
  };

  // https://tc39.es/ecma262/#prod-ClassString
  // https://tc39.es/ecma262/#prod-NonEmptyClassString
  pp$1.regexp_classString = function(state) {
    var count = 0;
    while (this.regexp_eatClassSetCharacter(state)) { count++; }
    return count === 1 ? CharSetOk : CharSetString
  };

  // https://tc39.es/ecma262/#prod-ClassSetCharacter
  pp$1.regexp_eatClassSetCharacter = function(state) {
    var start = state.pos;
    if (state.eat(0x5C /* \ */)) {
      if (
        this.regexp_eatCharacterEscape(state) ||
        this.regexp_eatClassSetReservedPunctuator(state)
      ) {
        return true
      }
      if (state.eat(0x62 /* b */)) {
        state.lastIntValue = 0x08; /* <BS> */
        return true
      }
      state.pos = start;
      return false
    }
    var ch = state.current();
    if (ch < 0 || ch === state.lookahead() && isClassSetReservedDoublePunctuatorCharacter(ch)) { return false }
    if (isClassSetSyntaxCharacter(ch)) { return false }
    state.advance();
    state.lastIntValue = ch;
    return true
  };

  // https://tc39.es/ecma262/#prod-ClassSetReservedDoublePunctuator
  function isClassSetReservedDoublePunctuatorCharacter(ch) {
    return (
      ch === 0x21 /* ! */ ||
      ch >= 0x23 /* # */ && ch <= 0x26 /* & */ ||
      ch >= 0x2A /* * */ && ch <= 0x2C /* , */ ||
      ch === 0x2E /* . */ ||
      ch >= 0x3A /* : */ && ch <= 0x40 /* @ */ ||
      ch === 0x5E /* ^ */ ||
      ch === 0x60 /* ` */ ||
      ch === 0x7E /* ~ */
    )
  }

  // https://tc39.es/ecma262/#prod-ClassSetSyntaxCharacter
  function isClassSetSyntaxCharacter(ch) {
    return (
      ch === 0x28 /* ( */ ||
      ch === 0x29 /* ) */ ||
      ch === 0x2D /* - */ ||
      ch === 0x2F /* / */ ||
      ch >= 0x5B /* [ */ && ch <= 0x5D /* ] */ ||
      ch >= 0x7B /* { */ && ch <= 0x7D /* } */
    )
  }

  // https://tc39.es/ecma262/#prod-ClassSetReservedPunctuator
  pp$1.regexp_eatClassSetReservedPunctuator = function(state) {
    var ch = state.current();
    if (isClassSetReservedPunctuator(ch)) {
      state.lastIntValue = ch;
      state.advance();
      return true
    }
    return false
  };

  // https://tc39.es/ecma262/#prod-ClassSetReservedPunctuator
  function isClassSetReservedPunctuator(ch) {
    return (
      ch === 0x21 /* ! */ ||
      ch === 0x23 /* # */ ||
      ch === 0x25 /* % */ ||
      ch === 0x26 /* & */ ||
      ch === 0x2C /* , */ ||
      ch === 0x2D /* - */ ||
      ch >= 0x3A /* : */ && ch <= 0x3E /* > */ ||
      ch === 0x40 /* @ */ ||
      ch === 0x60 /* ` */ ||
      ch === 0x7E /* ~ */
    )
  }

  // https://www.ecma-international.org/ecma-262/8.0/#prod-annexB-ClassControlLetter
  pp$1.regexp_eatClassControlLetter = function(state) {
    var ch = state.current();
    if (isDecimalDigit(ch) || ch === 0x5F /* _ */) {
      state.lastIntValue = ch % 0x20;
      state.advance();
      return true
    }
    return false
  };

  // https://www.ecma-international.org/ecma-262/8.0/#prod-HexEscapeSequence
  pp$1.regexp_eatHexEscapeSequence = function(state) {
    var start = state.pos;
    if (state.eat(0x78 /* x */)) {
      if (this.regexp_eatFixedHexDigits(state, 2)) {
        return true
      }
      if (state.switchU) {
        state.raise("Invalid escape");
      }
      state.pos = start;
    }
    return false
  };

  // https://www.ecma-international.org/ecma-262/8.0/#prod-DecimalDigits
  pp$1.regexp_eatDecimalDigits = function(state) {
    var start = state.pos;
    var ch = 0;
    state.lastIntValue = 0;
    while (isDecimalDigit(ch = state.current())) {
      state.lastIntValue = 10 * state.lastIntValue + (ch - 0x30 /* 0 */);
      state.advance();
    }
    return state.pos !== start
  };
  function isDecimalDigit(ch) {
    return ch >= 0x30 /* 0 */ && ch <= 0x39 /* 9 */
  }

  // https://www.ecma-international.org/ecma-262/8.0/#prod-HexDigits
  pp$1.regexp_eatHexDigits = function(state) {
    var start = state.pos;
    var ch = 0;
    state.lastIntValue = 0;
    while (isHexDigit(ch = state.current())) {
      state.lastIntValue = 16 * state.lastIntValue + hexToInt(ch);
      state.advance();
    }
    return state.pos !== start
  };
  function isHexDigit(ch) {
    return (
      (ch >= 0x30 /* 0 */ && ch <= 0x39 /* 9 */) ||
      (ch >= 0x41 /* A */ && ch <= 0x46 /* F */) ||
      (ch >= 0x61 /* a */ && ch <= 0x66 /* f */)
    )
  }
  function hexToInt(ch) {
    if (ch >= 0x41 /* A */ && ch <= 0x46 /* F */) {
      return 10 + (ch - 0x41 /* A */)
    }
    if (ch >= 0x61 /* a */ && ch <= 0x66 /* f */) {
      return 10 + (ch - 0x61 /* a */)
    }
    return ch - 0x30 /* 0 */
  }

  // https://www.ecma-international.org/ecma-262/8.0/#prod-annexB-LegacyOctalEscapeSequence
  // Allows only 0-377(octal) i.e. 0-255(decimal).
  pp$1.regexp_eatLegacyOctalEscapeSequence = function(state) {
    if (this.regexp_eatOctalDigit(state)) {
      var n1 = state.lastIntValue;
      if (this.regexp_eatOctalDigit(state)) {
        var n2 = state.lastIntValue;
        if (n1 <= 3 && this.regexp_eatOctalDigit(state)) {
          state.lastIntValue = n1 * 64 + n2 * 8 + state.lastIntValue;
        } else {
          state.lastIntValue = n1 * 8 + n2;
        }
      } else {
        state.lastIntValue = n1;
      }
      return true
    }
    return false
  };

  // https://www.ecma-international.org/ecma-262/8.0/#prod-OctalDigit
  pp$1.regexp_eatOctalDigit = function(state) {
    var ch = state.current();
    if (isOctalDigit(ch)) {
      state.lastIntValue = ch - 0x30; /* 0 */
      state.advance();
      return true
    }
    state.lastIntValue = 0;
    return false
  };
  function isOctalDigit(ch) {
    return ch >= 0x30 /* 0 */ && ch <= 0x37 /* 7 */
  }

  // https://www.ecma-international.org/ecma-262/8.0/#prod-Hex4Digits
  // https://www.ecma-international.org/ecma-262/8.0/#prod-HexDigit
  // And HexDigit HexDigit in https://www.ecma-international.org/ecma-262/8.0/#prod-HexEscapeSequence
  pp$1.regexp_eatFixedHexDigits = function(state, length) {
    var start = state.pos;
    state.lastIntValue = 0;
    for (var i = 0; i < length; ++i) {
      var ch = state.current();
      if (!isHexDigit(ch)) {
        state.pos = start;
        return false
      }
      state.lastIntValue = 16 * state.lastIntValue + hexToInt(ch);
      state.advance();
    }
    return true
  };

  // Object type used to represent tokens. Note that normally, tokens
  // simply exist as properties on the parser object. This is only
  // used for the onToken callback and the external tokenizer.

  var Token = function Token(p) {
    this.type = p.type;
    this.value = p.value;
    this.start = p.start;
    this.end = p.end;
    if (p.options.locations)
      { this.loc = new SourceLocation(p, p.startLoc, p.endLoc); }
    if (p.options.ranges)
      { this.range = [p.start, p.end]; }
  };

  // ## Tokenizer

  var pp = Parser.prototype;

  // Move to the next token

  pp.next = function(ignoreEscapeSequenceInKeyword) {
    if (!ignoreEscapeSequenceInKeyword && this.type.keyword && this.containsEsc)
      { this.raiseRecoverable(this.start, "Escape sequence in keyword " + this.type.keyword); }
    if (this.options.onToken)
      { this.options.onToken(new Token(this)); }

    this.lastTokEnd = this.end;
    this.lastTokStart = this.start;
    this.lastTokEndLoc = this.endLoc;
    this.lastTokStartLoc = this.startLoc;
    this.nextToken();
  };

  pp.getToken = function() {
    this.next();
    return new Token(this)
  };

  // If we're in an ES6 environment, make parsers iterable
  if (typeof Symbol !== "undefined")
    { pp[Symbol.iterator] = function() {
      var this$1$1 = this;

      return {
        next: function () {
          var token = this$1$1.getToken();
          return {
            done: token.type === types$1.eof,
            value: token
          }
        }
      }
    }; }

  // Toggle strict mode. Re-reads the next number or string to please
  // pedantic tests (`"use strict"; 010;` should fail).

  // Read a single token, updating the parser object's token-related
  // properties.

  pp.nextToken = function() {
    var curContext = this.curContext();
    if (!curContext || !curContext.preserveSpace) { this.skipSpace(); }

    this.start = this.pos;
    if (this.options.locations) { this.startLoc = this.curPosition(); }
    if (this.pos >= this.input.length) { return this.finishToken(types$1.eof) }

    if (curContext.override) { return curContext.override(this) }
    else { this.readToken(this.fullCharCodeAtPos()); }
  };

  pp.readToken = function(code) {
    // Identifier or keyword. '\uXXXX' sequences are allowed in
    // identifiers, so '\' also dispatches to that.
    if (isIdentifierStart(code, this.options.ecmaVersion >= 6) || code === 92 /* '\' */)
      { return this.readWord() }

    return this.getTokenFromCode(code)
  };

  pp.fullCharCodeAt = function(pos) {
    var code = this.input.charCodeAt(pos);
    if (code <= 0xd7ff || code >= 0xdc00) { return code }
    var next = this.input.charCodeAt(pos + 1);
    return next <= 0xdbff || next >= 0xe000 ? code : (code << 10) + next - 0x35fdc00
  };

  pp.fullCharCodeAtPos = function() {
    return this.fullCharCodeAt(this.pos)
  };

  pp.skipBlockComment = function() {
    var startLoc = this.options.onComment && this.curPosition();
    var start = this.pos, end = this.input.indexOf("*/", this.pos += 2);
    if (end === -1) { this.raise(this.pos - 2, "Unterminated comment"); }
    this.pos = end + 2;
    if (this.options.locations) {
      for (var nextBreak = (void 0), pos = start; (nextBreak = nextLineBreak(this.input, pos, this.pos)) > -1;) {
        ++this.curLine;
        pos = this.lineStart = nextBreak;
      }
    }
    if (this.options.onComment)
      { this.options.onComment(true, this.input.slice(start + 2, end), start, this.pos,
                             startLoc, this.curPosition()); }
  };

  pp.skipLineComment = function(startSkip) {
    var start = this.pos;
    var startLoc = this.options.onComment && this.curPosition();
    var ch = this.input.charCodeAt(this.pos += startSkip);
    while (this.pos < this.input.length && !isNewLine(ch)) {
      ch = this.input.charCodeAt(++this.pos);
    }
    if (this.options.onComment)
      { this.options.onComment(false, this.input.slice(start + startSkip, this.pos), start, this.pos,
                             startLoc, this.curPosition()); }
  };

  // Called at the start of the parse and after every token. Skips
  // whitespace and comments, and.

  pp.skipSpace = function() {
    loop: while (this.pos < this.input.length) {
      var ch = this.input.charCodeAt(this.pos);
      switch (ch) {
      case 32: case 160: // ' '
        ++this.pos;
        break
      case 13:
        if (this.input.charCodeAt(this.pos + 1) === 10) {
          ++this.pos;
        }
      case 10: case 8232: case 8233:
        ++this.pos;
        if (this.options.locations) {
          ++this.curLine;
          this.lineStart = this.pos;
        }
        break
      case 47: // '/'
        switch (this.input.charCodeAt(this.pos + 1)) {
        case 42: // '*'
          this.skipBlockComment();
          break
        case 47:
          this.skipLineComment(2);
          break
        default:
          break loop
        }
        break
      default:
        if (ch > 8 && ch < 14 || ch >= 5760 && nonASCIIwhitespace.test(String.fromCharCode(ch))) {
          ++this.pos;
        } else {
          break loop
        }
      }
    }
  };

  // Called at the end of every token. Sets `end`, `val`, and
  // maintains `context` and `exprAllowed`, and skips the space after
  // the token, so that the next one's `start` will point at the
  // right position.

  pp.finishToken = function(type, val) {
    this.end = this.pos;
    if (this.options.locations) { this.endLoc = this.curPosition(); }
    var prevType = this.type;
    this.type = type;
    this.value = val;

    this.updateContext(prevType);
  };

  // ### Token reading

  // This is the function that is called to fetch the next token. It
  // is somewhat obscure, because it works in character codes rather
  // than characters, and because operator parsing has been inlined
  // into it.
  //
  // All in the name of speed.
  //
  pp.readToken_dot = function() {
    var next = this.input.charCodeAt(this.pos + 1);
    if (next >= 48 && next <= 57) { return this.readNumber(true) }
    var next2 = this.input.charCodeAt(this.pos + 2);
    if (this.options.ecmaVersion >= 6 && next === 46 && next2 === 46) { // 46 = dot '.'
      this.pos += 3;
      return this.finishToken(types$1.ellipsis)
    } else {
      ++this.pos;
      return this.finishToken(types$1.dot)
    }
  };

  pp.readToken_slash = function() { // '/'
    var next = this.input.charCodeAt(this.pos + 1);
    if (this.exprAllowed) { ++this.pos; return this.readRegexp() }
    if (next === 61) { return this.finishOp(types$1.assign, 2) }
    return this.finishOp(types$1.slash, 1)
  };

  pp.readToken_mult_modulo_exp = function(code) { // '%*'
    var next = this.input.charCodeAt(this.pos + 1);
    var size = 1;
    var tokentype = code === 42 ? types$1.star : types$1.modulo;

    // exponentiation operator ** and **=
    if (this.options.ecmaVersion >= 7 && code === 42 && next === 42) {
      ++size;
      tokentype = types$1.starstar;
      next = this.input.charCodeAt(this.pos + 2);
    }

    if (next === 61) { return this.finishOp(types$1.assign, size + 1) }
    return this.finishOp(tokentype, size)
  };

  pp.readToken_pipe_amp = function(code) { // '|&'
    var next = this.input.charCodeAt(this.pos + 1);
    if (next === code) {
      if (this.options.ecmaVersion >= 12) {
        var next2 = this.input.charCodeAt(this.pos + 2);
        if (next2 === 61) { return this.finishOp(types$1.assign, 3) }
      }
      return this.finishOp(code === 124 ? types$1.logicalOR : types$1.logicalAND, 2)
    }
    if (next === 61) { return this.finishOp(types$1.assign, 2) }
    return this.finishOp(code === 124 ? types$1.bitwiseOR : types$1.bitwiseAND, 1)
  };

  pp.readToken_caret = function() { // '^'
    var next = this.input.charCodeAt(this.pos + 1);
    if (next === 61) { return this.finishOp(types$1.assign, 2) }
    return this.finishOp(types$1.bitwiseXOR, 1)
  };

  pp.readToken_plus_min = function(code) { // '+-'
    var next = this.input.charCodeAt(this.pos + 1);
    if (next === code) {
      if (next === 45 && !this.inModule && this.input.charCodeAt(this.pos + 2) === 62 &&
          (this.lastTokEnd === 0 || lineBreak.test(this.input.slice(this.lastTokEnd, this.pos)))) {
        // A `-->` line comment
        this.skipLineComment(3);
        this.skipSpace();
        return this.nextToken()
      }
      return this.finishOp(types$1.incDec, 2)
    }
    if (next === 61) { return this.finishOp(types$1.assign, 2) }
    return this.finishOp(types$1.plusMin, 1)
  };

  pp.readToken_lt_gt = function(code) { // '<>'
    var next = this.input.charCodeAt(this.pos + 1);
    var size = 1;
    if (next === code) {
      size = code === 62 && this.input.charCodeAt(this.pos + 2) === 62 ? 3 : 2;
      if (this.input.charCodeAt(this.pos + size) === 61) { return this.finishOp(types$1.assign, size + 1) }
      return this.finishOp(types$1.bitShift, size)
    }
    if (next === 33 && code === 60 && !this.inModule && this.input.charCodeAt(this.pos + 2) === 45 &&
        this.input.charCodeAt(this.pos + 3) === 45) {
      // `<!--`, an XML-style comment that should be interpreted as a line comment
      this.skipLineComment(4);
      this.skipSpace();
      return this.nextToken()
    }
    if (next === 61) { size = 2; }
    return this.finishOp(types$1.relational, size)
  };

  pp.readToken_eq_excl = function(code) { // '=!'
    var next = this.input.charCodeAt(this.pos + 1);
    if (next === 61) { return this.finishOp(types$1.equality, this.input.charCodeAt(this.pos + 2) === 61 ? 3 : 2) }
    if (code === 61 && next === 62 && this.options.ecmaVersion >= 6) { // '=>'
      this.pos += 2;
      return this.finishToken(types$1.arrow)
    }
    return this.finishOp(code === 61 ? types$1.eq : types$1.prefix, 1)
  };

  pp.readToken_question = function() { // '?'
    var ecmaVersion = this.options.ecmaVersion;
    if (ecmaVersion >= 11) {
      var next = this.input.charCodeAt(this.pos + 1);
      if (next === 46) {
        var next2 = this.input.charCodeAt(this.pos + 2);
        if (next2 < 48 || next2 > 57) { return this.finishOp(types$1.questionDot, 2) }
      }
      if (next === 63) {
        if (ecmaVersion >= 12) {
          var next2$1 = this.input.charCodeAt(this.pos + 2);
          if (next2$1 === 61) { return this.finishOp(types$1.assign, 3) }
        }
        return this.finishOp(types$1.coalesce, 2)
      }
    }
    return this.finishOp(types$1.question, 1)
  };

  pp.readToken_numberSign = function() { // '#'
    var ecmaVersion = this.options.ecmaVersion;
    var code = 35; // '#'
    if (ecmaVersion >= 13) {
      ++this.pos;
      code = this.fullCharCodeAtPos();
      if (isIdentifierStart(code, true) || code === 92 /* '\' */) {
        return this.finishToken(types$1.privateId, this.readWord1())
      }
    }

    this.raise(this.pos, "Unexpected character '" + codePointToString(code) + "'");
  };

  pp.getTokenFromCode = function(code) {
    switch (code) {
    // The interpretation of a dot depends on whether it is followed
    // by a digit or another two dots.
    case 46: // '.'
      return this.readToken_dot()

    // Punctuation tokens.
    case 40: ++this.pos; return this.finishToken(types$1.parenL)
    case 41: ++this.pos; return this.finishToken(types$1.parenR)
    case 59: ++this.pos; return this.finishToken(types$1.semi)
    case 44: ++this.pos; return this.finishToken(types$1.comma)
    case 91: ++this.pos; return this.finishToken(types$1.bracketL)
    case 93: ++this.pos; return this.finishToken(types$1.bracketR)
    case 123: ++this.pos; return this.finishToken(types$1.braceL)
    case 125: ++this.pos; return this.finishToken(types$1.braceR)
    case 58: ++this.pos; return this.finishToken(types$1.colon)

    case 96: // '`'
      if (this.options.ecmaVersion < 6) { break }
      ++this.pos;
      return this.finishToken(types$1.backQuote)

    case 48: // '0'
      var next = this.input.charCodeAt(this.pos + 1);
      if (next === 120 || next === 88) { return this.readRadixNumber(16) } // '0x', '0X' - hex number
      if (this.options.ecmaVersion >= 6) {
        if (next === 111 || next === 79) { return this.readRadixNumber(8) } // '0o', '0O' - octal number
        if (next === 98 || next === 66) { return this.readRadixNumber(2) } // '0b', '0B' - binary number
      }

    // Anything else beginning with a digit is an integer, octal
    // number, or float.
    case 49: case 50: case 51: case 52: case 53: case 54: case 55: case 56: case 57: // 1-9
      return this.readNumber(false)

    // Quotes produce strings.
    case 34: case 39: // '"', "'"
      return this.readString(code)

    // Operators are parsed inline in tiny state machines. '=' (61) is
    // often referred to. `finishOp` simply skips the amount of
    // characters it is given as second argument, and returns a token
    // of the type given by its first argument.
    case 47: // '/'
      return this.readToken_slash()

    case 37: case 42: // '%*'
      return this.readToken_mult_modulo_exp(code)

    case 124: case 38: // '|&'
      return this.readToken_pipe_amp(code)

    case 94: // '^'
      return this.readToken_caret()

    case 43: case 45: // '+-'
      return this.readToken_plus_min(code)

    case 60: case 62: // '<>'
      return this.readToken_lt_gt(code)

    case 61: case 33: // '=!'
      return this.readToken_eq_excl(code)

    case 63: // '?'
      return this.readToken_question()

    case 126: // '~'
      return this.finishOp(types$1.prefix, 1)

    case 35: // '#'
      return this.readToken_numberSign()
    }

    this.raise(this.pos, "Unexpected character '" + codePointToString(code) + "'");
  };

  pp.finishOp = function(type, size) {
    var str = this.input.slice(this.pos, this.pos + size);
    this.pos += size;
    return this.finishToken(type, str)
  };

  pp.readRegexp = function() {
    var escaped, inClass, start = this.pos;
    for (;;) {
      if (this.pos >= this.input.length) { this.raise(start, "Unterminated regular expression"); }
      var ch = this.input.charAt(this.pos);
      if (lineBreak.test(ch)) { this.raise(start, "Unterminated regular expression"); }
      if (!escaped) {
        if (ch === "[") { inClass = true; }
        else if (ch === "]" && inClass) { inClass = false; }
        else if (ch === "/" && !inClass) { break }
        escaped = ch === "\\";
      } else { escaped = false; }
      ++this.pos;
    }
    var pattern = this.input.slice(start, this.pos);
    ++this.pos;
    var flagsStart = this.pos;
    var flags = this.readWord1();
    if (this.containsEsc) { this.unexpected(flagsStart); }

    // Validate pattern
    var state = this.regexpState || (this.regexpState = new RegExpValidationState(this));
    state.reset(start, pattern, flags);
    this.validateRegExpFlags(state);
    this.validateRegExpPattern(state);

    // Create Literal#value property value.
    var value = null;
    try {
      value = new RegExp(pattern, flags);
    } catch (e) {
      // ESTree requires null if it failed to instantiate RegExp object.
      // https://github.com/estree/estree/blob/a27003adf4fd7bfad44de9cef372a2eacd527b1c/es5.md#regexpliteral
    }

    return this.finishToken(types$1.regexp, {pattern: pattern, flags: flags, value: value})
  };

  // Read an integer in the given radix. Return null if zero digits
  // were read, the integer value otherwise. When `len` is given, this
  // will return `null` unless the integer has exactly `len` digits.

  pp.readInt = function(radix, len, maybeLegacyOctalNumericLiteral) {
    // `len` is used for character escape sequences. In that case, disallow separators.
    var allowSeparators = this.options.ecmaVersion >= 12 && len === undefined;

    // `maybeLegacyOctalNumericLiteral` is true if it doesn't have prefix (0x,0o,0b)
    // and isn't fraction part nor exponent part. In that case, if the first digit
    // is zero then disallow separators.
    var isLegacyOctalNumericLiteral = maybeLegacyOctalNumericLiteral && this.input.charCodeAt(this.pos) === 48;

    var start = this.pos, total = 0, lastCode = 0;
    for (var i = 0, e = len == null ? Infinity : len; i < e; ++i, ++this.pos) {
      var code = this.input.charCodeAt(this.pos), val = (void 0);

      if (allowSeparators && code === 95) {
        if (isLegacyOctalNumericLiteral) { this.raiseRecoverable(this.pos, "Numeric separator is not allowed in legacy octal numeric literals"); }
        if (lastCode === 95) { this.raiseRecoverable(this.pos, "Numeric separator must be exactly one underscore"); }
        if (i === 0) { this.raiseRecoverable(this.pos, "Numeric separator is not allowed at the first of digits"); }
        lastCode = code;
        continue
      }

      if (code >= 97) { val = code - 97 + 10; } // a
      else if (code >= 65) { val = code - 65 + 10; } // A
      else if (code >= 48 && code <= 57) { val = code - 48; } // 0-9
      else { val = Infinity; }
      if (val >= radix) { break }
      lastCode = code;
      total = total * radix + val;
    }

    if (allowSeparators && lastCode === 95) { this.raiseRecoverable(this.pos - 1, "Numeric separator is not allowed at the last of digits"); }
    if (this.pos === start || len != null && this.pos - start !== len) { return null }

    return total
  };

  function stringToNumber(str, isLegacyOctalNumericLiteral) {
    if (isLegacyOctalNumericLiteral) {
      return parseInt(str, 8)
    }

    // `parseFloat(value)` stops parsing at the first numeric separator then returns a wrong value.
    return parseFloat(str.replace(/_/g, ""))
  }

  function stringToBigInt(str) {
    if (typeof BigInt !== "function") {
      return null
    }

    // `BigInt(value)` throws syntax error if the string contains numeric separators.
    return BigInt(str.replace(/_/g, ""))
  }

  pp.readRadixNumber = function(radix) {
    var start = this.pos;
    this.pos += 2; // 0x
    var val = this.readInt(radix);
    if (val == null) { this.raise(this.start + 2, "Expected number in radix " + radix); }
    if (this.options.ecmaVersion >= 11 && this.input.charCodeAt(this.pos) === 110) {
      val = stringToBigInt(this.input.slice(start, this.pos));
      ++this.pos;
    } else if (isIdentifierStart(this.fullCharCodeAtPos())) { this.raise(this.pos, "Identifier directly after number"); }
    return this.finishToken(types$1.num, val)
  };

  // Read an integer, octal integer, or floating-point number.

  pp.readNumber = function(startsWithDot) {
    var start = this.pos;
    if (!startsWithDot && this.readInt(10, undefined, true) === null) { this.raise(start, "Invalid number"); }
    var octal = this.pos - start >= 2 && this.input.charCodeAt(start) === 48;
    if (octal && this.strict) { this.raise(start, "Invalid number"); }
    var next = this.input.charCodeAt(this.pos);
    if (!octal && !startsWithDot && this.options.ecmaVersion >= 11 && next === 110) {
      var val$1 = stringToBigInt(this.input.slice(start, this.pos));
      ++this.pos;
      if (isIdentifierStart(this.fullCharCodeAtPos())) { this.raise(this.pos, "Identifier directly after number"); }
      return this.finishToken(types$1.num, val$1)
    }
    if (octal && /[89]/.test(this.input.slice(start, this.pos))) { octal = false; }
    if (next === 46 && !octal) { // '.'
      ++this.pos;
      this.readInt(10);
      next = this.input.charCodeAt(this.pos);
    }
    if ((next === 69 || next === 101) && !octal) { // 'eE'
      next = this.input.charCodeAt(++this.pos);
      if (next === 43 || next === 45) { ++this.pos; } // '+-'
      if (this.readInt(10) === null) { this.raise(start, "Invalid number"); }
    }
    if (isIdentifierStart(this.fullCharCodeAtPos())) { this.raise(this.pos, "Identifier directly after number"); }

    var val = stringToNumber(this.input.slice(start, this.pos), octal);
    return this.finishToken(types$1.num, val)
  };

  // Read a string value, interpreting backslash-escapes.

  pp.readCodePoint = function() {
    var ch = this.input.charCodeAt(this.pos), code;

    if (ch === 123) { // '{'
      if (this.options.ecmaVersion < 6) { this.unexpected(); }
      var codePos = ++this.pos;
      code = this.readHexChar(this.input.indexOf("}", this.pos) - this.pos);
      ++this.pos;
      if (code > 0x10FFFF) { this.invalidStringToken(codePos, "Code point out of bounds"); }
    } else {
      code = this.readHexChar(4);
    }
    return code
  };

  pp.readString = function(quote) {
    var out = "", chunkStart = ++this.pos;
    for (;;) {
      if (this.pos >= this.input.length) { this.raise(this.start, "Unterminated string constant"); }
      var ch = this.input.charCodeAt(this.pos);
      if (ch === quote) { break }
      if (ch === 92) { // '\'
        out += this.input.slice(chunkStart, this.pos);
        out += this.readEscapedChar(false);
        chunkStart = this.pos;
      } else if (ch === 0x2028 || ch === 0x2029) {
        if (this.options.ecmaVersion < 10) { this.raise(this.start, "Unterminated string constant"); }
        ++this.pos;
        if (this.options.locations) {
          this.curLine++;
          this.lineStart = this.pos;
        }
      } else {
        if (isNewLine(ch)) { this.raise(this.start, "Unterminated string constant"); }
        ++this.pos;
      }
    }
    out += this.input.slice(chunkStart, this.pos++);
    return this.finishToken(types$1.string, out)
  };

  // Reads template string tokens.

  var INVALID_TEMPLATE_ESCAPE_ERROR = {};

  pp.tryReadTemplateToken = function() {
    this.inTemplateElement = true;
    try {
      this.readTmplToken();
    } catch (err) {
      if (err === INVALID_TEMPLATE_ESCAPE_ERROR) {
        this.readInvalidTemplateToken();
      } else {
        throw err
      }
    }

    this.inTemplateElement = false;
  };

  pp.invalidStringToken = function(position, message) {
    if (this.inTemplateElement && this.options.ecmaVersion >= 9) {
      throw INVALID_TEMPLATE_ESCAPE_ERROR
    } else {
      this.raise(position, message);
    }
  };

  pp.readTmplToken = function() {
    var out = "", chunkStart = this.pos;
    for (;;) {
      if (this.pos >= this.input.length) { this.raise(this.start, "Unterminated template"); }
      var ch = this.input.charCodeAt(this.pos);
      if (ch === 96 || ch === 36 && this.input.charCodeAt(this.pos + 1) === 123) { // '`', '${'
        if (this.pos === this.start && (this.type === types$1.template || this.type === types$1.invalidTemplate)) {
          if (ch === 36) {
            this.pos += 2;
            return this.finishToken(types$1.dollarBraceL)
          } else {
            ++this.pos;
            return this.finishToken(types$1.backQuote)
          }
        }
        out += this.input.slice(chunkStart, this.pos);
        return this.finishToken(types$1.template, out)
      }
      if (ch === 92) { // '\'
        out += this.input.slice(chunkStart, this.pos);
        out += this.readEscapedChar(true);
        chunkStart = this.pos;
      } else if (isNewLine(ch)) {
        out += this.input.slice(chunkStart, this.pos);
        ++this.pos;
        switch (ch) {
        case 13:
          if (this.input.charCodeAt(this.pos) === 10) { ++this.pos; }
        case 10:
          out += "\n";
          break
        default:
          out += String.fromCharCode(ch);
          break
        }
        if (this.options.locations) {
          ++this.curLine;
          this.lineStart = this.pos;
        }
        chunkStart = this.pos;
      } else {
        ++this.pos;
      }
    }
  };

  // Reads a template token to search for the end, without validating any escape sequences
  pp.readInvalidTemplateToken = function() {
    for (; this.pos < this.input.length; this.pos++) {
      switch (this.input[this.pos]) {
      case "\\":
        ++this.pos;
        break

      case "$":
        if (this.input[this.pos + 1] !== "{") { break }
        // fall through
      case "`":
        return this.finishToken(types$1.invalidTemplate, this.input.slice(this.start, this.pos))

      case "\r":
        if (this.input[this.pos + 1] === "\n") { ++this.pos; }
        // fall through
      case "\n": case "\u2028": case "\u2029":
        ++this.curLine;
        this.lineStart = this.pos + 1;
        break
      }
    }
    this.raise(this.start, "Unterminated template");
  };

  // Used to read escaped characters

  pp.readEscapedChar = function(inTemplate) {
    var ch = this.input.charCodeAt(++this.pos);
    ++this.pos;
    switch (ch) {
    case 110: return "\n" // 'n' -> '\n'
    case 114: return "\r" // 'r' -> '\r'
    case 120: return String.fromCharCode(this.readHexChar(2)) // 'x'
    case 117: return codePointToString(this.readCodePoint()) // 'u'
    case 116: return "\t" // 't' -> '\t'
    case 98: return "\b" // 'b' -> '\b'
    case 118: return "\u000b" // 'v' -> '\u000b'
    case 102: return "\f" // 'f' -> '\f'
    case 13: if (this.input.charCodeAt(this.pos) === 10) { ++this.pos; } // '\r\n'
    case 10: // ' \n'
      if (this.options.locations) { this.lineStart = this.pos; ++this.curLine; }
      return ""
    case 56:
    case 57:
      if (this.strict) {
        this.invalidStringToken(
          this.pos - 1,
          "Invalid escape sequence"
        );
      }
      if (inTemplate) {
        var codePos = this.pos - 1;

        this.invalidStringToken(
          codePos,
          "Invalid escape sequence in template string"
        );
      }
    default:
      if (ch >= 48 && ch <= 55) {
        var octalStr = this.input.substr(this.pos - 1, 3).match(/^[0-7]+/)[0];
        var octal = parseInt(octalStr, 8);
        if (octal > 255) {
          octalStr = octalStr.slice(0, -1);
          octal = parseInt(octalStr, 8);
        }
        this.pos += octalStr.length - 1;
        ch = this.input.charCodeAt(this.pos);
        if ((octalStr !== "0" || ch === 56 || ch === 57) && (this.strict || inTemplate)) {
          this.invalidStringToken(
            this.pos - 1 - octalStr.length,
            inTemplate
              ? "Octal literal in template string"
              : "Octal literal in strict mode"
          );
        }
        return String.fromCharCode(octal)
      }
      if (isNewLine(ch)) {
        // Unicode new line characters after \ get removed from output in both
        // template literals and strings
        if (this.options.locations) { this.lineStart = this.pos; ++this.curLine; }
        return ""
      }
      return String.fromCharCode(ch)
    }
  };

  // Used to read character escape sequences ('\x', '\u', '\U').

  pp.readHexChar = function(len) {
    var codePos = this.pos;
    var n = this.readInt(16, len);
    if (n === null) { this.invalidStringToken(codePos, "Bad character escape sequence"); }
    return n
  };

  // Read an identifier, and return it as a string. Sets `this.containsEsc`
  // to whether the word contained a '\u' escape.
  //
  // Incrementally adds only escaped chars, adding other chunks as-is
  // as a micro-optimization.

  pp.readWord1 = function() {
    this.containsEsc = false;
    var word = "", first = true, chunkStart = this.pos;
    var astral = this.options.ecmaVersion >= 6;
    while (this.pos < this.input.length) {
      var ch = this.fullCharCodeAtPos();
      if (isIdentifierChar(ch, astral)) {
        this.pos += ch <= 0xffff ? 1 : 2;
      } else if (ch === 92) { // "\"
        this.containsEsc = true;
        word += this.input.slice(chunkStart, this.pos);
        var escStart = this.pos;
        if (this.input.charCodeAt(++this.pos) !== 117) // "u"
          { this.invalidStringToken(this.pos, "Expecting Unicode escape sequence \\uXXXX"); }
        ++this.pos;
        var esc = this.readCodePoint();
        if (!(first ? isIdentifierStart : isIdentifierChar)(esc, astral))
          { this.invalidStringToken(escStart, "Invalid Unicode escape"); }
        word += codePointToString(esc);
        chunkStart = this.pos;
      } else {
        break
      }
      first = false;
    }
    return word + this.input.slice(chunkStart, this.pos)
  };

  // Read an identifier or keyword token. Will check for reserved
  // words when necessary.

  pp.readWord = function() {
    var word = this.readWord1();
    var type = types$1.name;
    if (this.keywords.test(word)) {
      type = keywords[word];
    }
    return this.finishToken(type, word)
  };

  // Acorn is a tiny, fast JavaScript parser written in JavaScript.
  //
  // Acorn was written by Marijn Haverbeke, Ingvar Stepanyan, and
  // various contributors and released under an MIT license.
  //
  // Git repositories for Acorn are available at
  //
  //     http://marijnhaverbeke.nl/git/acorn
  //     https://github.com/acornjs/acorn.git
  //
  // Please use the [github bug tracker][ghbt] to report issues.
  //
  // [ghbt]: https://github.com/acornjs/acorn/issues


  var version = "8.17.0";

  Parser.acorn = {
    Parser: Parser,
    version: version,
    defaultOptions: defaultOptions,
    Position: Position,
    SourceLocation: SourceLocation,
    getLineInfo: getLineInfo,
    Node: Node,
    TokenType: TokenType,
    tokTypes: types$1,
    keywordTypes: keywords,
    TokContext: TokContext,
    tokContexts: types,
    isIdentifierChar: isIdentifierChar,
    isIdentifierStart: isIdentifierStart,
    Token: Token,
    isNewLine: isNewLine,
    lineBreak: lineBreak,
    lineBreakG: lineBreakG,
    nonASCIIwhitespace: nonASCIIwhitespace
  };

  // The main exported interface (under `self.acorn` when in the
  // browser) is a `parse` function that takes a code string and returns
  // an abstract syntax tree as specified by the [ESTree spec][estree].
  //
  // [estree]: https://github.com/estree/estree

  function parse(input, options) {
    return Parser.parse(input, options)
  }

  // This function tries to parse a single expression at a given
  // offset in a string. Useful for parsing mixed-language formats
  // that embed JavaScript expressions.

  function parseExpressionAt(input, pos, options) {
    return Parser.parseExpressionAt(input, pos, options)
  }

  // Acorn is organized as a tokenizer and a recursive-descent parser.
  // The `tokenizer` export provides an interface to the tokenizer.

  function tokenizer(input, options) {
    return Parser.tokenizer(input, options)
  }

  exports.Node = Node;
  exports.Parser = Parser;
  exports.Position = Position;
  exports.SourceLocation = SourceLocation;
  exports.TokContext = TokContext;
  exports.Token = Token;
  exports.TokenType = TokenType;
  exports.defaultOptions = defaultOptions;
  exports.getLineInfo = getLineInfo;
  exports.isIdentifierChar = isIdentifierChar;
  exports.isIdentifierStart = isIdentifierStart;
  exports.isNewLine = isNewLine;
  exports.keywordTypes = keywords;
  exports.lineBreak = lineBreak;
  exports.lineBreakG = lineBreakG;
  exports.nonASCIIwhitespace = nonASCIIwhitespace;
  exports.parse = parse;
  exports.parseExpressionAt = parseExpressionAt;
  exports.tokContexts = types;
  exports.tokTypes = types$1;
  exports.tokenizer = tokenizer;
  exports.version = version;

}));

  return exports;
})();

// ── Fin NassScript ────────────────────────────────────────────────────────

// ============================================================================
// module: nasscad-materials.js
// ============================================================================
;
// ═══════════════════════════════════════════════════════════════════════════
// nasscad-materials.js — CAD material palette for NASSCAD V4.7.0
//
// ORIGIN. Extended from the « STEP — TYPICAL MATERIALS » section of the
// FreeCAD/STEP → Three.js colour correspondence table. The `step` floats are
// the sRGB values as written in the file; the hex are stored verbatim rather
// than recomputed (see why below), and are checked by nasscadMaterialSelfCheck().
//
// PURPOSE. A STEP import very often arrives with no colour: hundreds of
// identical grey bodies whose function and material are indistinguishable.
// These entries render a part in one click with an appearance that looks like
// its material rather than tinted plastic.
//
// ─── ON THE TWO DOCUMENTED PITFALLS OF THE TABLE ────────────────────────────
//
// 1. LINEAR vs sRGB. The floats below are the ones WRITTEN IN THE .STEP FILE
//    (so sRGB), not those returned by OCCT's Quantity_Color::Red()/Green()/
//    Blue(), which are LINEAR RGB since OCCT 7.5. Applying round(x*255) to
//    linear values yields a wrong colour with no error raised. See
//    occtColorToSRGB() in nasscad_medusa.cpp.
//
// 2. ROUNDING. The table was generated with Python's round(), which rounds
//    halves TO EVEN. A JS reimplementation with Math.round() (halves up)
//    diverges as soon as a product lands exactly on .5 — one case in the
//    palette, Glass: 0.70 × 255 = 178.5 → 178 (Python) vs 179 (Math.round).
//    Hence STORING the hex rather than recomputing them: no rounding at
//    runtime, so no rounding to get wrong. nasscadMaterialSelfCheck() reports
//    any divergence instead of hiding it.
//
// ─── ON RENDERING ────────────────────────────────────────────────────────────
//
// NASSCAD renders with THREE.MeshPhongMaterial (three.js r128): no metalness/
// roughness, but shininess + specular, which is enough to separate a metal
// from a plastic. The rule applied here is physical, not decorative:
//
//   • a METAL has a specular highlight OF THE METAL'S OWN COLOUR — that is why
//     a highlight on copper is orange, not white. specular = base colour ×
//     SPEC_METAL.
//   • a DIELECTRIC (plastic, rubber, glass, composite, wood, ceramic, stone)
//     has a WHITE/NEUTRAL specular highlight whatever its base colour.
// ═══════════════════════════════════════════════════════════════════════════

// Specular highlight intensity, by family. Metal reuses its own colour (0.78:
// a real metal does not reflect at 100%); dielectrics take a neutral grey whose
// intensity alone changes.
const NASSCAD_SPEC_METAL = 0.78;

const NASSCAD_MATERIALS = [
  // id           name                       step .STEP (sRGB)       hex        family        shininess opacity
  { id:'alu',         name:'Aluminium',               step:[0.73,0.73,0.73], hex:0xBABABA, family:'metal', shininess: 60, opacity:1    },
  { id:'inox',        name:'Stainless steel',         step:[0.65,0.65,0.67], hex:0xA6A6AB, family:'metal', shininess: 90, opacity:1    },
  { id:'acier',       name:'Steel',                   step:[0.45,0.45,0.45], hex:0x737373, family:'metal', shininess: 25, opacity:1    },
  { id:'laiton',      name:'Brass',                   step:[0.83,0.68,0.21], hex:0xD4AD36, family:'metal', shininess: 85, opacity:1    },
  { id:'cuivre',      name:'Copper',                  step:[0.72,0.45,0.20], hex:0xB87333, family:'metal', shininess: 80, opacity:1    },
  { id:'or',          name:'Gold',                    step:[1.00,0.84,0.00], hex:0xFFD600, family:'metal', shininess:110, opacity:1    },
  { id:'titane',      name:'Titanium',                step:[0.60,0.60,0.65], hex:0x9999A6, family:'metal', shininess: 55, opacity:1    },
  { id:'bronze',      name:'Bronze',                  step:[0.55,0.47,0.33], hex:0x8C7854, family:'metal', shininess: 70, opacity:1    },
  { id:'chrome',      name:'Chrome',                  step:[0.85,0.87,0.90], hex:0xD9DEE6, family:'metal', shininess:120, opacity:1    },
  { id:'nickel',      name:'Nickel',                  step:[0.71,0.69,0.66], hex:0xB5B0A8, family:'metal', shininess: 85, opacity:1    },
  { id:'silver',      name:'Silver',                  step:[0.90,0.91,0.92], hex:0xE6E8EB, family:'metal', shininess:115, opacity:1    },
  { id:'zinc',        name:'Zinc',                    step:[0.78,0.80,0.82], hex:0xC7CCD1, family:'metal', shininess: 50, opacity:1    },
  { id:'castiron',    name:'Cast iron',               step:[0.28,0.28,0.31], hex:0x47474F, family:'metal', shininess: 20, opacity:1    },
  { id:'abs-noir',    name:'Black plastic',           step:[0.10,0.10,0.10], hex:0x1A1A1A, family:'plastic', shininess: 30, opacity:1    },
  { id:'abs-blanc',   name:'White plastic',           step:[0.95,0.95,0.95], hex:0xF2F2F2, family:'plastic', shininess: 35, opacity:1    },
  { id:'pla-grey',    name:'Grey plastic',            step:[0.55,0.55,0.55], hex:0x8C8C8C, family:'plastic', shininess: 32, opacity:1    },
  { id:'pl-red',      name:'Red plastic',             step:[0.80,0.15,0.13], hex:0xCC2621, family:'plastic', shininess: 34, opacity:1    },
  { id:'pl-blue',     name:'Blue plastic',            step:[0.13,0.33,0.72], hex:0x2154B8, family:'plastic', shininess: 34, opacity:1    },
  { id:'pl-green',    name:'Green plastic',           step:[0.18,0.55,0.28], hex:0x2E8C47, family:'plastic', shininess: 34, opacity:1    },
  { id:'pl-yellow',   name:'Yellow plastic',          step:[0.90,0.75,0.10], hex:0xE6BF1A, family:'plastic', shininess: 34, opacity:1    },
  { id:'pl-orange',   name:'Orange plastic',          step:[0.90,0.45,0.10], hex:0xE6731A, family:'plastic', shininess: 34, opacity:1    },
  { id:'nylon',       name:'Nylon (PA)',              step:[0.90,0.88,0.82], hex:0xE6E0D1, family:'plastic', shininess: 40, opacity:1    },
  { id:'pom',         name:'POM / Delrin',            step:[0.92,0.92,0.92], hex:0xEBEBEB, family:'plastic', shininess: 45, opacity:1    },
  { id:'pc',          name:'Polycarbonate',           step:[0.80,0.82,0.85], hex:0xCCD1D9, family:'plastic', shininess: 60, opacity:0.7 },
  { id:'pvc',         name:'PVC',                     step:[0.75,0.76,0.74], hex:0xBFC2BD, family:'plastic', shininess: 30, opacity:1    },
  { id:'pp',          name:'Polypropylene',           step:[0.86,0.86,0.84], hex:0xDBDBD6, family:'plastic', shininess: 28, opacity:1    },
  { id:'petg',        name:'PETG',                    step:[0.80,0.85,0.88], hex:0xCCD9E0, family:'plastic', shininess: 55, opacity:0.85 },
  { id:'caoutchouc',  name:'Rubber (black)',          step:[0.20,0.20,0.20], hex:0x333333, family:'rubber', shininess:  6, opacity:1    },
  { id:'silicone',    name:'Silicone',                step:[0.85,0.85,0.83], hex:0xD9D9D4, family:'rubber', shininess: 10, opacity:0.95 },
  { id:'sil-red',     name:'Silicone (red)',          step:[0.75,0.20,0.20], hex:0xBF3333, family:'rubber', shininess: 12, opacity:1    },
  { id:'tpu',         name:'TPU',                     step:[0.31,0.31,0.32], hex:0x4F4F52, family:'rubber', shininess: 14, opacity:1    },
  { id:'nbr',         name:'Nitrile (NBR)',           step:[0.12,0.14,0.16], hex:0x1F2429, family:'rubber', shininess:  8, opacity:1    },
  { id:'foam',        name:'Foam',                    step:[0.80,0.78,0.72], hex:0xCCC7B8, family:'rubber', shininess:  3, opacity:1    },
  { id:'carbone',     name:'Carbon fiber / CFRP',     step:[0.15,0.15,0.15], hex:0x262626, family:'composite', shininess: 45, opacity:1    },
  { id:'carbon-gl',   name:'Carbon fiber (gloss)',    step:[0.10,0.10,0.11], hex:0x1A1A1C, family:'composite', shininess: 90, opacity:1    },
  { id:'fiberglass',  name:'Fiberglass (GFRP)',       step:[0.85,0.85,0.80], hex:0xD9D9CC, family:'composite', shininess: 40, opacity:1    },
  { id:'kevlar',      name:'Kevlar / Aramid',         step:[0.80,0.68,0.15], hex:0xCCAD26, family:'composite', shininess: 35, opacity:1    },
  { id:'g10',         name:'G10 / FR4',               step:[0.45,0.55,0.31], hex:0x738C4F, family:'composite', shininess: 40, opacity:1    },
  { id:'verre',       name:'Glass',                   step:[0.70,0.85,0.90], hex:0xB2D9E6, family:'glass', shininess:100, opacity:0.35 },
  { id:'glass-clr',   name:'Clear glass',             step:[0.88,0.92,0.94], hex:0xE0EBF0, family:'glass', shininess:110, opacity:0.25 },
  { id:'glass-frs',   name:'Frosted glass',           step:[0.85,0.88,0.90], hex:0xD9E0E6, family:'glass', shininess: 40, opacity:0.55 },
  { id:'glass-grn',   name:'Tinted glass (green)',    step:[0.55,0.71,0.60], hex:0x8CB599, family:'glass', shininess:100, opacity:0.4 },
  { id:'glass-gry',   name:'Tinted glass (grey)',     step:[0.55,0.57,0.60], hex:0x8C9199, family:'glass', shininess:100, opacity:0.4 },
  { id:'acrylic',     name:'Acrylic (PMMA)',          step:[0.85,0.88,0.90], hex:0xD9E0E6, family:'glass', shininess: 90, opacity:0.5 },
  { id:'oak',         name:'Oak',                     step:[0.71,0.55,0.35], hex:0xB58C59, family:'wood', shininess: 12, opacity:1    },
  { id:'walnut',      name:'Walnut',                  step:[0.40,0.28,0.18], hex:0x66472E, family:'wood', shininess: 12, opacity:1    },
  { id:'pine',        name:'Pine',                    step:[0.82,0.68,0.45], hex:0xD1AD73, family:'wood', shininess: 10, opacity:1    },
  { id:'mdf',         name:'MDF',                     step:[0.72,0.60,0.44], hex:0xB89970, family:'wood', shininess:  6, opacity:1    },
  { id:'plywood',     name:'Plywood',                 step:[0.78,0.65,0.46], hex:0xC7A675, family:'wood', shininess:  8, opacity:1    },
  { id:'bamboo',      name:'Bamboo',                  step:[0.80,0.71,0.48], hex:0xCCB57A, family:'wood', shininess: 10, opacity:1    },
  { id:'cer-white',   name:'Ceramic (white)',         step:[0.93,0.93,0.90], hex:0xEDEDE6, family:'ceramic', shininess: 90, opacity:1    },
  { id:'porcelain',   name:'Porcelain',               step:[0.95,0.95,0.93], hex:0xF2F2ED, family:'ceramic', shininess:100, opacity:1    },
  { id:'cer-black',   name:'Ceramic (black)',         step:[0.12,0.12,0.13], hex:0x1F1F21, family:'ceramic', shininess: 85, opacity:1    },
  { id:'terracotta',  name:'Terracotta',              step:[0.75,0.40,0.28], hex:0xBF6647, family:'ceramic', shininess: 20, opacity:1    },
  { id:'marble',      name:'Marble',                  step:[0.90,0.90,0.87], hex:0xE6E6DE, family:'stone', shininess: 70, opacity:1    },
  { id:'granite',     name:'Granite',                 step:[0.45,0.45,0.47], hex:0x737378, family:'stone', shininess: 30, opacity:1    },
  { id:'concrete',    name:'Concrete',                step:[0.62,0.62,0.60], hex:0x9E9E99, family:'stone', shininess:  6, opacity:1    },
  { id:'slate',       name:'Slate',                   step:[0.25,0.27,0.31], hex:0x40454F, family:'stone', shininess: 10, opacity:1    },
];

// Neutral specular intensity of dielectrics (0–1 on a grey).
const NASSCAD_SPEC_DIELECTRIC = {
  plastic:0.16, rubber:0.05, composite:0.12, glass:0.33,
  wood:0.05, ceramic:0.22, stone:0.10
};

const NASSCAD_MATERIALS_BY_ID = Object.fromEntries(NASSCAD_MATERIALS.map(m => [m.id, m]));

// ── Specular colour derived from the family (see rule at top of file) ────────
function nasscadSpecularOf(m){
  if(m.family === 'metal'){
    const r = ((m.hex >> 16) & 255), g = ((m.hex >> 8) & 255), b = (m.hex & 255);
    const k = NASSCAD_SPEC_METAL;
    return ((Math.round(r*k) << 16) | (Math.round(g*k) << 8) | Math.round(b*k));
  }
  const lvl = Math.round(255 * (NASSCAD_SPEC_DIELECTRIC[m.family] ?? 0.12));
  return (lvl << 16) | (lvl << 8) | lvl;
}

function nasscadHexString(hex){ return '#' + hex.toString(16).toUpperCase().padStart(6, '0'); }

// ── Self-check: do the stored hex match the .STEP floats? ────────────────────
// Recomputes with BOTH rounding conventions and reports divergences, rather
// than leaving a silent gap between the paper table and the code. Called once
// at startup; never fails, only logs.
function nasscadMaterialSelfCheck(){
  const half = [], mismatch = [];
  for(const m of NASSCAD_MATERIALS){
    const pyRound = v => { // halves to even, like Python's round()
      const f = Math.floor(v), d = v - f;
      if(d > 0.5) return f + 1;
      if(d < 0.5) return f;
      return (f % 2 === 0) ? f : f + 1;
    };
    const toHex = fn => m.step.reduce((acc, c) => (acc << 8) | fn(c * 255), 0) >>> 0;
    const hPy = toHex(pyRound), hJs = toHex(v => Math.round(v));
    if(hPy !== m.hex) mismatch.push(`${m.name}: table ${nasscadHexString(m.hex)} vs computed ${nasscadHexString(hPy)}`);
    if(hPy !== hJs)   half.push(`${m.name} (${nasscadHexString(hPy)} / ${nasscadHexString(hJs)})`);
  }
  if(typeof nasLog === 'function'){
    if(mismatch.length) nasLog('WARN', 'Materials — hex inconsistent with STEP floats: ' + mismatch.join(' · '));
    if(half.length)     nasLog('DBG',  'Materials — value exactly on .5, Python rounding kept: ' + half.join(' · '));
    nasLog('OK', `Materials palette: ${NASSCAD_MATERIALS.length} entries${mismatch.length ? ' — ' + mismatch.length + ' MISMATCH' : ' ✓'}`);
  }
  return { mismatch, half };
}

// ── Apply to the selection ───────────────────────────────────────────────────
// Modelled on setCol(): same undo, and above all same handling of per-face
// colours — a multi-material STEP body is reduced to ONE material and its
// geometry groups are cleared, otherwise the new colour would stay invisible
// under the existing groups.
function applyNasscadMaterial(id){
  const m = NASSCAD_MATERIALS_BY_ID[id];
  if(!m) return;
  if(!selObjs.length){
    if(typeof _csgStatus === 'function') _csgStatus('⚠ Select an object first');
    return;
  }
  undoPush('material');
  const spec = nasscadSpecularOf(m);
  const hexStr = nasscadHexString(m.hex);
  selObjs.forEach(o => {
    const L = _matAll(o.mesh.material);
    if(L.length > 1){
      L.slice(1).forEach(x => x.dispose());
      o.mesh.material = L[0];
      if(o.mesh.geometry){ o.mesh.geometry.clearGroups(); delete o.mesh.geometry.userData.faceRanges; }
    }
    const mat = L[0];
    if(!mat) return;
    mat.color.setHex(m.hex);
    mat.specular.setHex(spec);
    mat.shininess = m.shininess;
    mat.opacity = m.opacity;
    mat.transparent = m.opacity < 1;
    mat.needsUpdate = true;
    o.color = hexStr;
    o.matId = m.id;   // remembered for the session (see persistence note)
  });
  _camDirty = true;
  if(typeof updProps === 'function') updProps();
  if(typeof nasLog === 'function')
    nasLog('OK', `Material "${m.name}" → ${selObjs.length} object(s) — ${hexStr}, shininess ${m.shininess}, specular ${nasscadHexString(spec)} (${m.family})`);
}

// ── Populate the Properties panel selector ───────────────────────────────────
// The list is built HERE and not in the HTML: the palette exists in a single
// place, adding a material does not require touching the HTM.
function nasscadBuildMaterialUI(){
  const sel = document.getElementById('p-mat');
  if(!sel) return;
  const fam = {
    metal:'Metals', plastic:'Plastics', rubber:'Elastomers', composite:'Composites',
    glass:'Glass', wood:'Wood', ceramic:'Ceramics', stone:'Stone'
  };
  sel.innerHTML = '<option value="">— material —</option>';
  for(const key of ['metal','plastic','rubber','composite','glass','wood','ceramic','stone']){
    const items = NASSCAD_MATERIALS.filter(m => m.family === key);
    if(!items.length) continue;
    const g = document.createElement('optgroup');
    g.label = fam[key] || key;
    for(const m of items){
      const o = document.createElement('option');
      o.value = m.id;
      o.textContent = m.name;
      o.title = `${nasscadHexString(m.hex)} — STEP (${m.step.map(v => v.toFixed(2)).join(', ')}) — shininess ${m.shininess}`;
      g.appendChild(o);
    }
    sel.appendChild(g);
  }
  nasscadMaterialSelfCheck();
}

// ============================================================================
// module: nasscad-buildvolume.js
// ============================================================================
;
// ═══════════════════════════════════════════════════════════════════════════
// nasscad-buildvolume.js — matérialisation du volume d'impression (Nass, 23/09)
//
// Compagnon OPTIONNEL, chargé par <script src> comme nasscad-materials.js.
// Absent → le bouton de la boîte à outils ne fait rien, NASSCAD reste intact.
// Retirer la ligne <script> suffit à revenir exactement à l'état d'avant.
//
// CE QUE ÇA DESSINE
//   Une boîte aux dimensions du plateau de l'imprimante choisie, posée sur la
//   grille (elle suit la grille quand on la déplace). On ne montre QUE les deux
//   murs du fond — ceux qui sont derrière le modèle vu de la caméra — et ils
//   basculent tout seuls quand on tourne : rien ne passe jamais devant la pièce.
//   Plafond masqué par défaut. Le contour du plateau reste toujours visible.
//
// ALERTE DE DÉPASSEMENT
//   Si un objet sort du volume, le mur concerné passe en rouge et s'affiche
//   même s'il est côté caméra — c'est une alerte, elle doit se voir.
//
// LE « MONDE » (ajouté le 23/09 — ce que Nass voulait au départ)
//   Une grande pièce quadrillée — sol, murs, plafond — qui matérialise l'espace
//   autour du travail. Tant que la caméra est DANS la pièce, tout se dessine :
//   un mur est soit derrière la caméra, soit derrière le modèle, jamais entre
//   les deux. Si on recule assez pour sortir, seuls les murs du fond restent.
//   La taille s'adapte à la scène (1 m minimum, par paliers 1-2-5), maillage à
//   1/10 de la demi-largeur : une vis ou le Scania ont chacun une pièce à leur
//   échelle.
//
// REPÈRE : NASSCAD est Y-up. Imprimante X → scène X, imprimante Y (profondeur)
// → scène Z, imprimante Z (hauteur) → scène Y. Plateau centré sur l'origine de
// la grille, comme dans les slicers.
// ═══════════════════════════════════════════════════════════════════════════
// 'use strict';  (file-level directive: see the bundle header)

// [23/09 — Claude] Imprimantes les plus vendues (volumes constructeur, X × Y × Z mm).
// Les id existants sont conservés pour ne pas perdre le choix déjà mémorisé.
const BV_BRANDS = [
  { brand: 'Bambu Lab', items: [
    { id: 'bambu256',   name: 'X1 / P1 / P2S / A1',          x: 256, y: 256, z: 256 },
    { id: 'bambumini',  name: 'A1 mini',                     x: 180, y: 180, z: 180 },
    { id: 'bambuh2d',   name: 'H2D (single nozzle)',         x: 325, y: 320, z: 325 },
    { id: 'bambuh2s',   name: 'H2S',                         x: 340, y: 320, z: 340 },
  ]},
  { brand: 'Creality', items: [
    { id: 'ender3v1',   name: 'Ender-3 (V1) / Pro / V2',     x: 220, y: 220, z: 250 },
    { id: 'ender3neo',  name: 'Ender-3 Neo / V2 Neo',        x: 220, y: 220, z: 250 },
    { id: 'ender3s1',   name: 'Ender-3 S1 / S1 Pro',         x: 220, y: 220, z: 270 },
    { id: 'ender3v3se', name: 'Ender-3 V3 SE',               x: 220, y: 220, z: 250 },
    { id: 'ender3v3ke', name: 'Ender-3 V3 KE',               x: 220, y: 220, z: 240 },
    { id: 'ender3v3',   name: 'Ender-3 V3',                  x: 220, y: 220, z: 250 },
    { id: 'ender3maxn', name: 'Ender-3 Max Neo',             x: 300, y: 300, z: 320 },
    { id: 'k1c',        name: 'K1 / K1C',                    x: 220, y: 220, z: 250 },
    { id: 'k1max',      name: 'K1 Max',                      x: 300, y: 300, z: 300 },
    { id: 'crhi',       name: 'Hi',                          x: 260, y: 260, z: 300 },
    { id: 'k2',         name: 'K2',                          x: 260, y: 260, z: 260 },
    { id: 'k2pro',      name: 'K2 Pro',                      x: 300, y: 300, z: 300 },
    { id: 'k2plus',     name: 'K2 Plus',                     x: 350, y: 350, z: 350 },
  ]},
  { brand: 'Prusa', items: [
    { id: 'prusamk4',   name: 'MK4 / MK4S',                  x: 250, y: 210, z: 220 },
    { id: 'prusamk3',   name: 'i3 MK3S+',                    x: 250, y: 210, z: 210 },
    { id: 'prusacore',  name: 'CORE One',                    x: 250, y: 220, z: 270 },
    { id: 'prusamini',  name: 'MINI+',                       x: 180, y: 180, z: 180 },
    { id: 'prusaxl',    name: 'XL',                          x: 360, y: 360, z: 360 },
  ]},
  { brand: 'Elegoo', items: [
    { id: 'centauri',   name: 'Centauri Carbon',             x: 256, y: 256, z: 256 },
    { id: 'neptune4',   name: 'Neptune 4 / 4 Pro',           x: 225, y: 225, z: 265 },
  ]},
  { brand: 'Anycubic', items: [
    { id: 'kobra3',     name: 'Kobra 3',                     x: 250, y: 250, z: 260 },
    { id: 'kobras1',    name: 'Kobra S1',                    x: 250, y: 250, z: 250 },
  ]},
  { brand: 'Open source', items: [
    { id: 'voron350',   name: 'Voron 2.4 — 350',             x: 350, y: 350, z: 340 },
    { id: 'sovolsv08',  name: 'Sovol SV08',                  x: 350, y: 350, z: 345 },
  ]},
];
// Liste à plat (nom complet marque + modèle, pour le journal et l'infobulle).
const BV_PRESETS = BV_BRANDS.flatMap(b => b.items.map(p => Object.assign({}, p, { model: p.name, name: b.brand + ' ' + p.name })));
const BV_STEP = 10;           // pas du maillage des murs, en mm
const BV_KEY  = 'nasscad_buildvolume';

const _bv = {
  on: false, preset: 'bambu256', ceiling: false,     // [23/09] désactivés par défaut (Nass)
  world: false, wGroup: null, wFaces: {}, wS: 0, wDark: null, wSig: '', wExt: 0,
  group: null, walls: {}, plate: null, ceil: null,
  lastSig: '', over: { nx: 0, px: 0, nz: 0, pz: 0, py: 0 }, overSig: '',
  dark: null, ready: false,
};

function _bvLoad() {
  try {
    const s = JSON.parse(localStorage.getItem(BV_KEY) || 'null');
    if (s) { _bv.on = s.on === true; if (BV_PRESETS.some(p => p.id === s.preset)) _bv.preset = s.preset; _bv.ceiling = !!s.ceiling; _bv.world = s.world === true; }
  } catch (e) {}
}
function _bvSave() {
  try { localStorage.setItem(BV_KEY, JSON.stringify({ on: _bv.on, preset: _bv.preset, ceiling: _bv.ceiling, world: _bv.world })); } catch (e) {}
  _bvOffButton();
}

// [23/09 — Claude] Bouton « tout débrayer » (à droite du bouton Build volume) :
// 1 clic = masque volume d'impression + grille monde (la grille de travail reste),
// 2e clic = remet ce qui était affiché. Rien d'affiché et rien à remettre = bouton grisé.
let _bvRestore = null;
function _bvOffButton() {
  const b = document.getElementById('tool-bvoff');
  if (!b) return;
  const shown = _bv.on || _bv.world;
  b.style.opacity = (shown || _bvRestore) ? '1' : '0.35';
  b.style.color = shown ? 'var(--danger)' : (_bvRestore ? 'var(--success)' : '');
  b.title = shown
    ? 'Hide build volume + world grid in one click (the work grid stays)'
    : (_bvRestore ? 'Show again: ' + [_bvRestore.on ? 'build volume' : '', _bvRestore.world ? 'world grid' : ''].filter(Boolean).join(' + ')
                  : 'Build volume and world grid are already hidden');
}
function buildVolumeAllOff() {
  if (_bv.on || _bv.world) {
    _bvRestore = { on: _bv.on, world: _bv.world };
    _bv.on = false; _bv.world = false;
    if (typeof nasLog === 'function') nasLog('OK', 'Build volume + world grid hidden (click again to restore)');
  } else if (_bvRestore) {
    _bv.on = _bvRestore.on; _bv.world = _bvRestore.world; _bvRestore = null;
    if (typeof nasLog === 'function') nasLog('OK', 'Build volume / world grid restored');
  } else return;
  _bvSave(); _bvBuild(); _wBuild();
  const dd = document.getElementById('bvdd');
  if (dd && dd.style.display === 'block') _bvMenuRender();
}
window.buildVolumeAllOff = buildVolumeAllOff;
const _bvPreset = () => BV_PRESETS.find(p => p.id === _bv.preset) || BV_PRESETS[0];
const _bvIsDark = () => document.documentElement.getAttribute('data-theme') === 'dark';

// Couleurs : même famille que la grille de NASSCAD, un cran plus discrètes.
function _bvColors() {
  const dk = _bvIsDark();
  return {
    line:  dk ? 0x4a6aa0 : 0x7d95b8, lineOp:  dk ? 0.38 : 0.45,
    edge:  dk ? 0x6f8fc8 : 0x5d7aa6, edgeOp:  dk ? 0.85 : 0.90,
    fill:  dk ? 0x2a3a5c : 0xc9d6ea, fillOp:  dk ? 0.10 : 0.12,
    alert: 0xe5484d,
  };
}

// Un mur = un maillage de lignes + un cadre + un voile très léger.
// a0/a1 : étendue sur le premier axe du mur, b0/b1 sur le second, plan à `c`.
function _bvWall(axis, c, a0, a1, b0, b1, col) {
  const g = new THREE.Group();
  const pt = (a, b) => axis === 'x' ? new THREE.Vector3(c, b, a)      // mur ⟂ X : a=Z, b=Y
                     : axis === 'z' ? new THREE.Vector3(a, b, c)      // mur ⟂ Z : a=X, b=Y
                                    : new THREE.Vector3(a, c, b);     // plafond ⟂ Y : a=X, b=Z
  const grid = [];
  for (let a = Math.ceil(a0 / BV_STEP) * BV_STEP; a <= a1 + 1e-6; a += BV_STEP) grid.push(pt(a, b0), pt(a, b1));
  for (let b = Math.ceil(b0 / BV_STEP) * BV_STEP; b <= b1 + 1e-6; b += BV_STEP) grid.push(pt(a0, b), pt(a1, b));
  const lm = new THREE.LineBasicMaterial({ color: col.line, transparent: true, opacity: col.lineOp, depthWrite: false });
  g.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(grid), lm));
  const em = new THREE.LineBasicMaterial({ color: col.edge, transparent: true, opacity: col.edgeOp, depthWrite: false });
  g.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([pt(a0, b0), pt(a1, b0), pt(a1, b1), pt(a0, b1)]), em));
  const fg = new THREE.BufferGeometry().setFromPoints([pt(a0, b0), pt(a1, b0), pt(a1, b1), pt(a0, b0), pt(a1, b1), pt(a0, b1)]);
  const fm = new THREE.MeshBasicMaterial({ color: col.fill, transparent: true, opacity: col.fillOp, side: THREE.DoubleSide, depthWrite: false });
  g.add(new THREE.Mesh(fg, fm));
  g.userData = { lm, em, fm };
  g.renderOrder = -1;
  return g;
}

function _bvDispose() {
  if (!_bv.group) return;
  scene.remove(_bv.group);
  _bv.group.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  _bv.group = null; _bv.walls = {}; _bv.plate = null; _bv.ceil = null;
}

function _bvBuild() {
  _bvDispose();
  _bv.lastSig = ''; _bv.overSig = '';
  _bv.dark = _bvIsDark();
  if (!_bv.on) { _bvButton(); if (typeof _camDirty !== 'undefined') _camDirty = true; return; }
  const p = _bvPreset(), col = _bvColors();
  const hx = p.x / 2, hz = p.y / 2, H = p.z;
  const G = new THREE.Group();
  G.name = 'nasscad-buildvolume';
  _bv.walls.nx = _bvWall('x', -hx, -hz, hz, 0, H, col);   // mur gauche  (-X)
  _bv.walls.px = _bvWall('x',  hx, -hz, hz, 0, H, col);   // mur droit   (+X)
  _bv.walls.nz = _bvWall('z', -hz, -hx, hx, 0, H, col);   // mur arrière (-Z)
  _bv.walls.pz = _bvWall('z',  hz, -hx, hx, 0, H, col);   // mur avant   (+Z)
  _bv.ceil     = _bvWall('y',  H,  -hx, hx, -hz, hz, col); // plafond     (+Y)
  Object.values(_bv.walls).forEach(w => G.add(w));
  G.add(_bv.ceil);
  // Contour du plateau : toujours visible, léger relief au-dessus de la grille.
  const pm = new THREE.LineBasicMaterial({ color: col.edge, transparent: true, opacity: col.edgeOp, depthWrite: false });
  _bv.plate = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-hx, 0.05, -hz), new THREE.Vector3(hx, 0.05, -hz),
    new THREE.Vector3(hx, 0.05, hz), new THREE.Vector3(-hx, 0.05, hz)]), pm);
  G.add(_bv.plate);
  G.traverse(o => { o.castShadow = false; o.receiveShadow = false; o.raycast = () => {}; });
  _bv.group = G;
  scene.add(G);
  _bvButton();
  _bvTick(true);
}

// Recolore un mur : normal ou alerte.
function _bvTint(w, alert) {
  if (!w) return;
  const col = _bvColors(), u = w.userData;
  u.lm.color.setHex(alert ? col.alert : col.line); u.lm.opacity = alert ? 0.55 : col.lineOp;
  u.em.color.setHex(alert ? col.alert : col.edge); u.em.opacity = alert ? 1 : col.edgeOp;
  u.fm.color.setHex(alert ? col.alert : col.fill); u.fm.opacity = alert ? 0.14 : col.fillOp;
}

// Contrôle de dépassement — boîtes englobantes des objets (8 coins transformés),
// pas de parcours des sommets : reste instantané même sur 2000 objets.
const _bvC = new THREE.Vector3(), _bvBB = new THREE.Box3();
function _bvCheckOverflow() {
  const res = { nx: 0, px: 0, nz: 0, pz: 0, py: 0 };
  if (!_bv.on || !_bv.group || typeof objs === 'undefined' || !objs.length) return res;
  const p = _bvPreset(), o0 = _bv.group.position;
  const hx = p.x / 2, hz = p.y / 2, H = p.z, tol = 0.01;
  for (const o of objs) {
    const m = o && o.mesh; if (!m || !m.geometry || m.visible === false) continue;
    const g = m.geometry; if (!g.boundingBox) g.computeBoundingBox();
    const b = g.boundingBox; if (!b) continue;
    m.updateMatrixWorld(); _bvBB.makeEmpty();
    for (let i = 0; i < 8; i++) {
      _bvC.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(m.matrixWorld);
      _bvBB.expandByPoint(_bvC);
    }
    res.nx = Math.max(res.nx, (-hx + o0.x) - _bvBB.min.x);
    res.px = Math.max(res.px, _bvBB.max.x - (hx + o0.x));
    res.nz = Math.max(res.nz, (-hz + o0.z) - _bvBB.min.z);
    res.pz = Math.max(res.pz, _bvBB.max.z - (hz + o0.z));
    res.py = Math.max(res.py, _bvBB.max.y - (H + o0.y));
  }
  for (const k in res) if (res[k] <= tol) res[k] = 0;
  return res;
}

// Appelé à chaque image, mais ne touche la scène que si quelque chose change.
function _bvTick(force) {
  if (!_bv.on || !_bv.group || typeof cam === 'undefined') return;
  if (_bv.dark !== _bvIsDark()) { _bvBuild(); return; }          // thème basculé
  if (typeof _gridGroup !== 'undefined' && _gridGroup) {
    const gp = _gridGroup.position;
    if (!_bv.group.position.equals(gp)) { _bv.group.position.copy(gp); force = true; }
    _bv.group.visible = true;
  }
  const c = _bv.group.position;
  const cx = cam.position.x - c.x, cz = cam.position.z - c.z;
  const ov = _bv.over;
  // Murs du fond : celui qui est à l'opposé de la caméra sur chaque axe.
  const vis = {
    nx: cx >= 0 || ov.nx > 0, px: cx < 0 || ov.px > 0,
    nz: cz >= 0 || ov.nz > 0, pz: cz < 0 || ov.pz > 0,
  };
  const ceilVis = _bv.ceiling || ov.py > 0;
  const sig = [vis.nx, vis.px, vis.nz, vis.pz, ceilVis, ov.nx > 0, ov.px > 0, ov.nz > 0, ov.pz > 0, ov.py > 0].join('');
  if (!force && sig === _bv.lastSig) return;
  _bv.lastSig = sig;
  for (const k in _bv.walls) { _bv.walls[k].visible = vis[k]; _bvTint(_bv.walls[k], ov[k] > 0); }
  _bv.ceil.visible = ceilVis; _bvTint(_bv.ceil, ov.py > 0);
  if (typeof _camDirty !== 'undefined') _camDirty = true;
}

function _bvLoop() {
  try { _bvTick(false); } catch (e) {}
  try { _wTick(false); } catch (e) {}
  requestAnimationFrame(_bvLoop);
}

// Le contrôle de dépassement tourne à part, 2 fois par seconde — les objets ne
// bougent pas à chaque image, et le calcul n'a aucune raison d'être par frame.
function _bvWatch() {
  try {
    if (_bv.on && _bv.group) {
      const r = _bvCheckOverflow();
      const s = Object.keys(r).map(k => r[k] > 0 ? k + ':' + r[k].toFixed(1) : '').join('');
      if (s !== _bv.overSig) {
        const was = !!_bv.overSig;
        _bv.overSig = s; _bv.over = r;
        const names = { nx: 'left', px: 'right', nz: 'back', pz: 'front', py: 'top' };
        const parts = Object.keys(r).filter(k => r[k] > 0).map(k => names[k] + ' by ' + r[k].toFixed(1) + ' mm');
        if (typeof nasLog === 'function') {
          if (parts.length) nasLog('WARN', 'Build volume (' + _bvPreset().name + '): model exceeds ' + parts.join(', '));
          else if (was) nasLog('OK', 'Build volume: model fits in ' + _bvPreset().name);
        }
        _bvTick(true);
        _bvButton();
      }
    }
  } catch (e) {}
  setTimeout(_bvWatch, 500);
}


// ── LE MONDE : pièce quadrillée (sol, murs, plafond) ───────────────────────
function _wColors() {
  const dk = _bvIsDark();
  return { line: dk ? 0x3f5a88 : 0x8fa4c4, op: dk ? 0.30 : 0.38, edge: dk ? 0x5b78ae : 0x6f89b0, eop: dk ? 0.60 : 0.65 };
}
// Demi-largeur de la pièce : 1 m minimum, sinon 1.5 × l'étendue de la scène,
// arrondie au palier 1-2-5 supérieur (1 m, 2 m, 5 m, 10 m, 20 m…).
function _wSizeFor(ext) {
  const need = Math.max(1000, ext * 1.5);
  let d = Math.pow(10, Math.floor(Math.log10(need)));
  for (const k of [1, 2, 5, 10]) if (k * d >= need) return k * d;
  return 10 * d;
}
function _wFace(axis, c, a0, a1, b0, b1, step, col) {
  const pt = (a, b) => axis === 'x' ? new THREE.Vector3(c, b, a)
                     : axis === 'z' ? new THREE.Vector3(a, b, c)
                                    : new THREE.Vector3(a, c, b);
  const L = [];
  for (let a = a0; a <= a1 + 1e-6; a += step) L.push(pt(a, b0), pt(a, b1));
  for (let b = b0; b <= b1 + 1e-6; b += step) L.push(pt(a0, b), pt(a1, b));
  const g = new THREE.Group();
  g.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(L),
    new THREE.LineBasicMaterial({ color: col.line, transparent: true, opacity: col.op, depthWrite: false })));
  g.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([pt(a0, b0), pt(a1, b0), pt(a1, b1), pt(a0, b1)]),
    new THREE.LineBasicMaterial({ color: col.edge, transparent: true, opacity: col.eop, depthWrite: false })));
  g.renderOrder = -2;
  return g;
}
function _wDispose() {
  if (!_bv.wGroup) return;
  scene.remove(_bv.wGroup);
  _bv.wGroup.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  _bv.wGroup = null; _bv.wFaces = {};
}
function _wBuild() {
  _wDispose();
  _bv.wSig = ''; _bv.wDark = _bvIsDark();
  if (!_bv.world) { if (typeof _camDirty !== 'undefined') _camDirty = true; return; }
  if (!_bv.wS) _bv.wS = _wSizeFor(_bv.wExt);
  const S = _bv.wS, H = S, st = S / 10, col = _wColors();
  const G = new THREE.Group(); G.name = 'nasscad-world';
  const F = _bv.wFaces;
  F.nx = _wFace('x', -S, -S, S, 0, H, st, col);   // mur gauche
  F.px = _wFace('x',  S, -S, S, 0, H, st, col);   // mur droit
  F.nz = _wFace('z', -S, -S, S, 0, H, st, col);   // mur du fond
  F.pz = _wFace('z',  S, -S, S, 0, H, st, col);   // mur avant
  F.py = _wFace('y',  H, -S, S, -S, S, st, col);  // plafond
  F.ny = _wFace('y', -0.3, -S, S, -S, S, st, col); // sol (sous la grille NASSCAD)
  Object.values(F).forEach(f => G.add(f));
  G.traverse(o => { o.castShadow = false; o.receiveShadow = false; o.raycast = () => {}; });
  _bv.wGroup = G; scene.add(G);
  _wTick(true);
}
// Règle unique : une face se dessine si la caméra est du côté INTÉRIEUR de son
// plan. Caméra dans la pièce → tout. Caméra sortie → seules les faces du fond.
function _wTick(force) {
  if (!_bv.world || !_bv.wGroup || typeof cam === 'undefined') return;
  if (_bv.wDark !== _bvIsDark()) { _wBuild(); return; }
  if (typeof _gridGroup !== 'undefined' && _gridGroup && !_bv.wGroup.position.equals(_gridGroup.position)) {
    _bv.wGroup.position.copy(_gridGroup.position); force = true;
  }
  const S = _bv.wS, c = _bv.wGroup.position;
  const x = cam.position.x - c.x, y = cam.position.y - c.y, z = cam.position.z - c.z;
  const v = { nx: x > -S, px: x < S, nz: z > -S, pz: z < S, py: y < S, ny: y > 0 };
  const sig = Object.values(v).join('');
  if (!force && sig === _bv.wSig) return;
  _bv.wSig = sig;
  for (const k in v) _bv.wFaces[k].visible = v[k];
  if (typeof _camDirty !== 'undefined') _camDirty = true;
}
// Étendue de la scène autour de l'origine de la grille (boîtes englobantes).
function _wExtent() {
  if (typeof objs === 'undefined' || !objs.length) return 0;
  const o0 = (typeof _gridGroup !== 'undefined' && _gridGroup) ? _gridGroup.position : new THREE.Vector3();
  let e = 0;
  for (const o of objs) {
    const m = o && o.mesh; if (!m || !m.geometry) continue;
    const g = m.geometry; if (!g.boundingBox) g.computeBoundingBox();
    const b = g.boundingBox; if (!b) continue;
    m.updateMatrixWorld();
    for (let i = 0; i < 8; i++) {
      _bvC.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(m.matrixWorld).sub(o0);
      e = Math.max(e, Math.abs(_bvC.x), Math.abs(_bvC.z), _bvC.y);
    }
  }
  return e;
}
function _wWatch() {
  try {
    if (_bv.world) {
      _bv.wExt = _wExtent();
      const want = _wSizeFor(_bv.wExt);
      // Grandit dès qu'il faut ; ne rétrécit que si la scène tient dans le quart
      // de la pièce — pas de pièce qui « respire » à chaque petit déplacement.
      if (!_bv.wGroup || want > _bv.wS || want * 4 <= _bv.wS) {
        if (want !== _bv.wS || !_bv.wGroup) { _bv.wS = want; _wBuild(); }
      }
    }
  } catch (e) {}
  setTimeout(_wWatch, 700);
}

// ── Bouton + menu ───────────────────────────────────────────────────────────
function _bvButton() {
  _bvOffButton();
  const b = document.getElementById('tool-buildvol');
  if (!b) return;
  const p = _bvPreset(), bad = _bv.on && _bv.overSig;
  b.classList.toggle('active', _bv.on);
  b.style.opacity = _bv.on ? '1' : '0.35';
  b.style.color = bad ? 'var(--danger)' : '';
  b.title = 'Build volume — ' + (_bv.on ? p.name + ' (' + p.x + '×' + p.y + '×' + p.z + ' mm)' : 'hidden')
          + (bad ? ' — ⚠ model exceeds the volume' : '') + ' · click for printer / options';
}

function _bvMenuEl() {
  let dd = document.getElementById('bvdd');
  if (dd) return dd;
  dd = document.createElement('div');
  dd.id = 'bvdd';
  dd.className = 'vb-win';
  dd.style.cssText = 'position:absolute;display:none;z-index:300;background:var(--panel);border:1px solid var(--lo);'
    + 'border-radius:var(--radius-sm);box-shadow:0 4px 16px var(--shadow);overflow:auto;max-height:calc(100vh - 40px);width:660px;max-width:96vw;padding:2px';
  document.body.appendChild(dd);
  const st = document.createElement('style');
  st.textContent = '#bvdd .exi{padding:5px 10px}#bvdd .exi .bvd{margin-left:auto;padding-left:12px;color:var(--muted)}'
    + '#bvdd .exi.bvsel{font-weight:700;color:var(--accent)}#bvdd .exi:hover,#bvdd .exi:hover .bvd{color:#fff}';
  document.head.appendChild(st);
  document.addEventListener('click', e => {
    // composedPath et non closest : un clic dans le menu le re-rend (innerHTML),
    // la cible est alors détachée du DOM et closest() ne trouverait plus #bvdd.
    const path = e.composedPath ? e.composedPath() : [];
    if (!path.includes(dd) && !e.target.closest('#tool-buildvol')) dd.style.display = 'none';
  });
  return dd;
}

function _bvMenuRender() {
  const dd = _bvMenuEl();
  const row = (html, act, on) => `<div class="exi${on ? ' bvsel' : ''}" data-bv="${act}">${html}</div>`;
  let h = '<div style="padding:6px 14px 4px;font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:var(--accent)">Build volume — printer</div>';
  h += '<div style="columns:2;column-gap:4px;column-rule:1px solid var(--lo)">';
  for (const b of BV_BRANDS) {
    h += '<div style="break-inside:avoid;padding-bottom:4px"><div style="padding:5px 14px 2px;font-size:11px;font-weight:700;color:var(--muted)">' + b.brand + '</div>';
    for (const p of b.items)
      h += row(`${_bv.on && _bv.preset === p.id ? '●' : '○'}&nbsp; ${p.name} <span class="bvd">${p.x}×${p.y}×${p.z}</span>`, 'p:' + p.id, _bv.on && _bv.preset === p.id);
    h += '</div>';
  }
  h += '</div>';
  h += '<div style="height:1px;background:var(--lo);margin:3px 0"></div>';
  h += row(`${_bv.ceiling ? '☑' : '☐'}&nbsp; Show ceiling`, 'ceil', false);
  h += row(`${_bv.on ? '☐' : '☑'}&nbsp; Hide build volume`, 'off', !_bv.on);
  h += '<div style="height:1px;background:var(--lo);margin:3px 0"></div>';
  h += '<div style="padding:6px 14px 4px;font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:var(--accent)">World</div>';
  h += row(`${_bv.world ? '☑' : '☐'}&nbsp; World grid — floor, walls, ceiling <span class="bvd">${_bv.wS ? (_bv.wS * 2 / 1000) + ' m' : ''}</span>`, 'world', false);
  dd.innerHTML = h;
  dd.querySelectorAll('[data-bv]').forEach(el => el.onclick = () => {
    const a = el.dataset.bv;
    _bvRestore = null;
    if (a.startsWith('p:')) { _bv.preset = a.slice(2); _bv.on = true; }
    else if (a === 'ceil') { _bv.ceiling = !_bv.ceiling; }
    else if (a === 'off') { _bv.on = !_bv.on; }
    else if (a === 'world') { _bv.world = !_bv.world; _bvSave(); _wBuild(); _bvMenuRender();
      if (typeof nasLog === 'function') nasLog('OK', _bv.world ? 'World grid on' : 'World grid hidden'); return; }
    _bvSave(); _bvBuild(); _bvMenuRender();
    if (typeof nasLog === 'function')
      nasLog('OK', _bv.on ? 'Build volume: ' + _bvPreset().name + ' (' + _bvPreset().x + '×' + _bvPreset().y + '×' + _bvPreset().z + ' mm)' : 'Build volume hidden');
  });
}

// Point d'entrée du bouton de la boîte à outils.
function buildVolumeMenu(btn) {
  const dd = _bvMenuEl();
  if (dd.style.display === 'block') { dd.style.display = 'none'; return; }
  _bvMenuRender();
  dd.style.display = 'block';
  const r = btn.getBoundingClientRect();
  let left = r.right + 4, top = r.top;
  const w = dd.offsetWidth;
  if (left + w > window.innerWidth) left = Math.max(0, r.left - w - 4);
  if (top + dd.offsetHeight > window.innerHeight) top = Math.max(28, window.innerHeight - dd.offsetHeight - 8);
  dd.style.left = left + 'px'; dd.style.top = top + 'px';
}
window.buildVolumeMenu = buildVolumeMenu;

// ── Démarrage : attendre que la scène existe (init() tourne au load) ────────
(function _bvStart() {
  _bvLoad();
  const go = () => {
    if (typeof scene === 'undefined' || !scene || typeof cam === 'undefined' || !cam) { setTimeout(go, 200); return; }
    _bvBuild();
    _bv.wExt = _wExtent(); _bv.wS = _wSizeFor(_bv.wExt); _wBuild();
    setTimeout(_wWatch, 700);
    _bv.ready = true;
    requestAnimationFrame(_bvLoop);
    setTimeout(_bvWatch, 500);
  };
  if (document.readyState === 'complete') go(); else window.addEventListener('load', go);
})();

// ============================================================================
// module: nasscad-gens.js
// ============================================================================
;
// ══════════════════════════════════════════════════════════════════════════
// nasscad-gens.js — TOUS les modules *-gen.js de NASSCAD regroupés en un seul
// fichier (Nass, 30/08 : « les .gen, tout en un »). Ce fichier remplace les
// 11 fichiers d'origine :
//   cubechanfrein-gen.js · arcsphere-gen.js · screw-gen.js · nut-gen.js
//   revsolid-gen.js · cylind-gen.js · tore-gen.js · pipe-gen.js · gear-gen.js
//   circulartext-gen.js · sketch-gen.js
// Regroupement MÉCANIQUE : concaténation seule, aucune ligne de logique
// modifiée. Chaque section garde son nom de fichier d'origine et son banner
// de contrat de dépendances (traçabilité).
//
// Vérifié avant fusion : ZÉRO collision de nom entre les 11 modules (contrôle
// automatisé sur les déclarations top-level). Sketch.Gen est de toute façon
// enfermé dans une IIFE et n'expose que window.openSketcher, window.closeSketcher
// et window.SK — ses ~120 identifiants internes ne peuvent rien écraser.
//
// ORDRE DE CONCATÉNATION = ordre <script src> d'origine dans le htm, préservé
// à l'identique. Trois raisons, toutes vérifiées et non devinées :
//   · cylind-gen.js utilise _slerp3, déclarée dans cubechanfrein-gen.js
//     → CubeChanfrein doit précéder Cylind.
//   · nut-gen.js utilise _SCREW_DB, déclarée dans screw-gen.js
//     → Screw doit précéder Nut.
//   · CircularText.Gen était chargé AVANT les 9 générateurs → il reste en tête.
//
// ⚠ POSITION DE LA BALISE <script src> DANS LE HTM — NE PAS LA REMONTER.
// Sketch.Gen touche le DOM dès son chargement (hors de toute fonction) :
//   const _skRoot = document.getElementById('sk-overlay');
//   const canvas  = document.getElementById('sk-sketch-canvas');
//   const ctx     = canvas.getContext('2d');            // ← null.getContext() si trop tôt
//   ro.observe(wrap);  +  _skRoot.querySelectorAll('.tool-btn[data-tool]')
// Ce fichier doit donc être chargé APRÈS le markup <div id="sk-overlay">, en
// fin de <body> — exactement là où se trouvait sketch-gen.js. Le remonter à
// l'ancienne place de nasscad-gens.js casserait le sketcher au chargement.
// Les 9 générateurs et CircularText.Gen, eux, n'ont aucun accès DOM top-level
// (vérifié) : les déplacer plus bas est sans effet.
//
// _finalizeGenToScene (helper partagé, vit dans le htm) reste le point de
// sortie commun aux générateurs — inchangé par ce regroupement.
// ══════════════════════════════════════════════════════════════════════════

// ══════════════════════════════════════════════════════════════════════════
// circulartext-gen.js — module CircularText.Gen extrait du host NASSCAD
// Contrat de dépendances externes (vérifié par ESLint no-undef, pas deviné) :
// Ne pas renommer ces identifiants dans le host sans relancer le scan.
//
//   scene, objs, selObjs, objCnt, COL, PS, isHoleMode          — scene state
//   THREE                                                       — Three.js global
//   undoPush, updProps, updOList, updStats, nasLog, _nasAlert   — app-wide helpers
//   _findFreePos, _csgLog                                       — placement/log helpers
//   _FONTS_DEF, _fontCaches, _initFontSelect                    — font loading (shared w/ other text-capable gens)
//   _genEditBegin, _genEditApply, _genEditCancel, _genEditObj,
//   _genDialogMode, _genLiveUpdate, _previewDispose              — generic "Gen Edit Mode" infra
//                                                                   (lives elsewhere in the host file,
//                                                                   shared by every primitive dialog)
// ══════════════════════════════════════════════════════════════════════════
// ══════════════════ CircularText.Gen — texte 3D courbe (arche/sourire) ══════════════════
// Principe conservé du prototype fourni : slider de courbure, preview live, sens +/- = arche/sourire.
// "Courbure ++" : paramétrage par ANGLE D'ARC (0→340°) au lieu du sagitta à corde fixe du proto
// d'origine (limité géométriquement à un demi-cercle, R min = w/2) — permet d'aller bien plus loin,
// jusqu'à un texte qui s'enroule presque en cercle complet.
//
// Preview : ghost 3D live dans le viewport (_previewShow/_genLiveUpdate), même mécanisme que
// Cubic.Gen/ArcSphere.Gen — plus de preview SVG séparée, ce qu'on voit dans le modal EST ce qui
// sera créé, sous n'importe quel angle de caméra.
//
// Modèle géométrique : arc VERTICAL vu de face, pas un médaillon vu du dessus. Chaque lettre subit
// une simple rotation 2D dans le plan (X,Y) du texte ; l'axe Z (épaisseur d'extrusion) n'est JAMAIS
// transformé → aucune réflexion possible, aucun risque de mirroir (garanti par construction : la
// base [right,up] est toujours une rotation propre, déterminant +1, vérifié par harnais de test).

const _CT_MAXSPAN_DEG = 340; // laisse un petit espace pour ne pas refermer le texte sur lui-même

function _ctCurveParams(val, L){
  const amt = Math.abs(val)/100;
  const spanDeg = amt*_CT_MAXSPAN_DEG;
  const spanRad = spanDeg*Math.PI/180;
  const R = spanRad>1e-6 ? L/spanRad : Infinity;
  const sign = val>=0 ? 1 : -1; // +1 = arche ∩ (texte au sommet, tourné vers l'extérieur)
                                 // -1 = sourire ∪ (texte en creux, tourné vers l'intérieur)
  return {R, spanRad, spanDeg, sign};
}

// Base 2D [right,up] pour un caractère à l'angle theta — rotation propre garantie (det=+1)
// flatX : position X en mode plat (R infini)
function _ctCharBasis(theta, R, sign, flatX){
  if(!isFinite(R)) return {pos:[flatX||0,0], right:[1,0], up:[0,1]}; // plat (courbure ≈ 0)
  if(sign>=0){ // arche ∩ — centre du cercle en dessous, theta=0 = sommet
    return {
      pos:   [R*Math.sin(theta), R*(Math.cos(theta)-1)],
      right: [Math.cos(theta), -Math.sin(theta)],
      up:    [Math.sin(theta),  Math.cos(theta)]
    };
  }
  // sourire ∪ — centre du cercle au dessus, theta=0 = creux du bas
  return {
    pos:   [R*Math.sin(theta), R*(1-Math.cos(theta))],
    right: [Math.cos(theta), Math.sin(theta)],
    up:    [-Math.sin(theta), Math.cos(theta)]
  };
}

function _ctAdvance(font, ch, size){
  const scale = size/font.data.resolution;
  const g = font.data.glyphs[ch] || font.data.glyphs[' '] || font.data.glyphs['?'];
  const ha = g ? g.ha : font.data.resolution*0.5;
  return ha*scale;
}

// Layout complet : position angulaire (ou X si plat) de chaque caractère
function _ctLayout(font, text, size, curveVal){
  const chars = [...text];
  const advances = chars.map(ch=>_ctAdvance(font, ch, size));
  const L = advances.reduce((a,b)=>a+b, 0) || size;
  const {R, spanRad, spanDeg, sign} = _ctCurveParams(curveVal, L);
  const items = [];
  if(!isFinite(R)){
    let running = -L/2;
    chars.forEach((ch,i)=>{
      const adv=advances[i];
      items.push({ch, adv, theta:0, flatX:running+adv/2});
      running += adv;
    });
  } else {
    const angPerMM = spanRad/L;
    let runningTheta = -spanRad/2;
    chars.forEach((ch,i)=>{
      const adv=advances[i];
      const angW = adv*angPerMM;
      items.push({ch, adv, theta:runningTheta+angW/2, flatX:0});
      runningTheta += angW;
    });
  }
  return {items, L, R, spanRad, spanDeg, sign};
}

// Construit la géométrie fusionnée à plat {vPos, tris} — réutilisé par le ghost preview live
// ET par la création finale (source unique de vérité, jamais de désync preview/résultat).
function _ctBuildGeo(font, text, size, depth, curveVal){
  const {items, R, spanDeg, L} = _ctLayout(font, text, size, curveVal);
  const sign = curveVal>=0 ? 1 : -1;
  const pieces = [];
  items.forEach(it=>{
    const shapes = font.generateShapes(it.ch, size);
    if(!shapes || !shapes.length) return; // espace / glyphe vide → avance seulement, pas de géo
    const g = new THREE.ExtrudeGeometry(shapes, {depth:depth, bevelEnabled:false, curveSegments:6});
    g.translate(-it.adv/2, 0, 0); // centre le glyphe sur son propre axe avant placement
    const {pos, right, up} = _ctCharBasis(it.theta, R, sign, it.flatX);
    const m4 = new THREE.Matrix4();
    m4.makeBasis(
      new THREE.Vector3(right[0], right[1], 0),
      new THREE.Vector3(up[0],    up[1],    0),
      new THREE.Vector3(0, 0, 1) // profondeur = toujours l'axe Z local pur → jamais de mirroir
    );
    m4.setPosition(pos[0], pos[1], 0);
    g.applyMatrix4(m4);
    pieces.push(g);
  });
  if(!pieces.length) return {vPos:new Float32Array(0), tris:new Uint32Array(0), R, spanDeg, L};

  let totalV=0, totalI=0;
  pieces.forEach(g=>{
    totalV += g.attributes.position.count;
    totalI += g.index ? g.index.count : g.attributes.position.count;
  });
  const vPos = new Float32Array(totalV*3);
  const tris = new Uint32Array(totalI);
  let vBase=0, iOff=0;
  pieces.forEach(g=>{
    vPos.set(g.attributes.position.array, vBase*3);
    const gi = g.index ? g.index.array : null;
    if(gi){
      for(let k=0;k<gi.length;k++) tris[iOff+k]=gi[k]+vBase;
      iOff += gi.length;
    } else {
      const cnt=g.attributes.position.count;
      for(let k=0;k<cnt;k++) tris[iOff+k]=vBase+k;
      iOff += cnt;
    }
    vBase += g.attributes.position.count;
  });

  // Centrage bbox (X,Y,Z) — cohérent avec create3DText
  let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity,minZ=Infinity,maxZ=-Infinity;
  for(let i=0;i<vPos.length;i+=3){
    const x=vPos[i],y=vPos[i+1],z=vPos[i+2];
    if(x<minX)minX=x; if(x>maxX)maxX=x;
    if(y<minY)minY=y; if(y>maxY)maxY=y;
    if(z<minZ)minZ=z; if(z>maxZ)maxZ=z;
  }
  const cx=(maxX+minX)/2, cy=(maxY+minY)/2, cz=(maxZ+minZ)/2;
  for(let i=0;i<vPos.length;i+=3){ vPos[i]-=cx; vPos[i+1]-=cy; vPos[i+2]-=cz; }

  return {vPos, tris, R, spanDeg, L};
}

function _ctEnsureFont(fontKey, cb){
  if(_fontCaches[fontKey]){ cb(_fontCaches[fontKey]); return; }
  const fontDef=_FONTS_DEF.find(f=>f.key===fontKey)||_FONTS_DEF[0];
  const _fontData=window[fontDef.data];
  if(!_fontData){
    nasLog('ERROR','Font "'+fontDef.label+'" unavailable — missing file '+fontKey+'.js');
    document.getElementById('ct-stats').textContent = 'font unavailable';
    return;
  }
  const _loader=new THREE.FontLoader();
  _fontCaches[fontKey]=_loader.parse(_fontData);
  nasLog('OK','Font '+fontDef.label+' loaded');
  cb(_fontCaches[fontKey]);
}

function _ctFontChange(){
  const fontKey=document.getElementById('ct-font').value;
  _ctEnsureFont(fontKey, ()=>_ctRebuild());
}

// ── Rebuild live — appelé à chaque frappe/slider, alimente le ghost preview ────────────────
function _ctRebuild(){
  const text = document.getElementById('ct-text').value || 'TEXT';
  const curveVal = +document.getElementById('ct-curve').value;
  document.getElementById('ct-vcurve').value = curveVal;
  const size  = +document.getElementById('ct-size').value;
  const depth = +document.getElementById('ct-depth').value;
  const fontKey = document.getElementById('ct-font').value;
  const font = _fontCaches[fontKey];
  if(!font){ document.getElementById('ct-stats').textContent = 'loading font…'; return; }

  const {vPos, tris, R, spanDeg, L} = _ctBuildGeo(font, text, size, depth, curveVal);
  if(!vPos.length){
    document.getElementById('ct-stats').textContent = 'empty text';
    _previewDispose();
    return;
  }
  document.getElementById('ct-stats').textContent = isFinite(R)
    ? `L≈${L.toFixed(1)}mm · R≈${R.toFixed(1)}mm · arc ${spanDeg.toFixed(0)}°`
    : `L≈${L.toFixed(1)}mm · flat`;
  // _previewShow/_genLiveUpdate font geo.setIndex(tris) — THREE ne le wrap en BufferAttribute
  // que si Array.isArray(tris)===true ; un Uint32Array (typed array) échoue ce test et produit
  // une géométrie invalide/invisible → conversion explicite en Array ici.
  _genLiveUpdate({vPos, tris:Array.from(tris)});
}

function showCircularTextDialog(obj){
  const editMode = !!obj;
  if(editMode) _genEditBegin(obj);
  else _genEditObj = null;

  const p = editMode && obj.genParams ? obj.genParams
    : {text:'NASSLAB', fontKey:'helvetiker_bold', size:20, depth:4, curve:45};

  document.getElementById('ct-text').value = p.text;
  document.getElementById('ct-curve').value = p.curve;
  document.getElementById('ct-vcurve').value = p.curve;
  document.getElementById('ct-size').value = p.size;
  document.getElementById('ct-vsize').value = p.size;
  document.getElementById('ct-depth').value = p.depth;
  document.getElementById('ct-vdepth').value = p.depth;

  _initFontSelect('ct-font');
  const fontSel=document.getElementById('ct-font');
  if(fontSel && p.fontKey && [...fontSel.options].some(o=>o.value===p.fontKey)) fontSel.value=p.fontKey;

  _genDialogMode('ctext-modal', editMode, '◠ CircularText.Gen — Curved 3D Text', 'ctext-apply-btn');
  _ctEnsureFont(fontSel.value, ()=>_ctRebuild());

  const _el = document.getElementById('ctext-modal');
  _el.style.left = Math.max(196, innerWidth  - 355 - 332) + 'px';
  _el.style.top  = Math.max(34,  innerHeight - 480 - 32)  + 'px';
  _el.classList.add('open');
  document.getElementById('ct-text').focus();
  document.getElementById('ct-text').select();
}

function hideCircularTextDialog(cancel){
  _previewDispose();
  if(cancel) _genEditCancel(); else _genEditApply();
  document.getElementById('ctext-modal').classList.remove('open');
}

function _ctToScene(){
  const text  = (document.getElementById('ct-text').value||'TEXT').substring(0,48);
  const curveVal = +document.getElementById('ct-curve').value;
  const size  = Math.max(1, +document.getElementById('ct-size').value||20);
  const depth = Math.max(0.1, +document.getElementById('ct-depth').value||4);
  const fontKey = document.getElementById('ct-font').value;

  // ── MODE ÉDITION : géo déjà live-updatée sur l'objet réel par _genLiveUpdate → finaliser ──
  if(_genEditObj){
    _genEditObj.genParams = {text, fontKey, size, depth, curve:curveVal};
    nasLog('OK','CircularText.Gen edited: '+_genEditObj.name);
    _csgLog && _csgLog('✏ CircularText.Gen edited → '+_genEditObj.name);
    hideCircularTextDialog(false);
    return;
  }

  // ── MODE CRÉATION ──
  const font = _fontCaches[fontKey];
  if(!font){ nasLog('ERROR','CircularText.Gen : font not loaded'); return; }
  try {
    const {vPos, tris} = _ctBuildGeo(font, text, size, depth, curveVal);
    if(!vPos.length){ nasLog('ERROR','CircularText.Gen : empty text'); return; }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(vPos,3));
    geo.setIndex(new THREE.BufferAttribute(tris,1));
    geo.computeVertexNormals();
    geo.computeBoundingBox();

    undoPush('CircularText.Gen');
    objCnt++;
    const isHole = isHoleMode;
    const col = COL[objCnt%COL.length];
    const colNum = isHole ? _holeDisplayColor() : parseInt(col.replace('#',''),16);
    const mat = new THREE.MeshPhongMaterial({color:colNum, shininess:8, specular:0x1a1a1a, side:THREE.DoubleSide, transparent:isHole, opacity:isHole?0.45:1});
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow=true; mesh.receiveShadow=false;
    scene.add(mesh);
    mesh.updateMatrixWorld(true);

    const freePos = _findFreePos(mesh, PS+2);
    const _bb = new THREE.Box3().setFromObject(mesh);
    mesh.position.set(freePos.x, -_bb.min.y, freePos.z);

    const name = `circtext_${text.replace(/[^A-Za-z0-9]/g,'').substring(0,12)||'txt'}_${objCnt}`;
    const obj = {id:objCnt, name, type:'csg', mesh, color:col, isHole,
      genType:'circtext', genParams:{text, fontKey, size, depth, curve:curveVal}};
    objs.push(obj); selObjs=[obj];
    updProps(); updOList(); updStats();
    _csgLog && _csgLog('✓ CircularText.Gen → '+name);
    nasLog('OK','CircularText.Gen added to scene: '+name);
    hideCircularTextDialog(false);
  } catch(err){
    nasLog('ERROR','CircularText.Gen : '+err.message);
    _nasAlert && _nasAlert('⚠ CircularText.Gen : '+err.message);
  }
}
// ══════════════════ /CircularText.Gen ══════════════════

// ══════════════════════════════════════════════════════════════════════════
// cubechanfrein-gen.js — module CubeChanfrein.Gen ("Cubic.Gen") extrait du host NASSCAD
// Contrat de dépendances externes (vérifié par ESLint no-undef, pas deviné) :
// Ne pas renommer ces identifiants dans le host sans relancer le scan.
//
//   scene, objs, selObjs, objCnt, COL, PS, isHoleMode           — scene state
//   THREE                                                        — Three.js global
//   undoPush, updProps, updOList, updStats, nasLog, _nasAlert    — app-wide helpers
//   _findFreePos, _csgLog                                        — placement/log helpers
//   showSpinner, hideSpinner                                     — loading UI
//   _genEditBegin, _genEditApply, _genEditCancel, _genEditObj,
//   _genDialogMode, _genLiveUpdate, _previewDispose                — generic "Gen Edit Mode" infra
//                                                                    (lives elsewhere in the host file,
//                                                                    shared by every primitive dialog)
//
//   ⚠ PARTICULARITÉ : _ccSegs, _ccMode_val (let, déclarées ligne ~15458 du
//     host original, PAS dans ce module) — contrairement aux autres générateurs,
//     l'état propre de Cubic.Gen a été historiquement déclaré en dehors de son
//     propre bloc de code (avant l'adoption de la convention bannière ══).
//     Ce module n'a pas de bannière d'ouverture ══ dans l'original — il
//     commence directement par showCubeChanfreinDialog().
// ══════════════════════════════════════════════════════════════════════════
function showCubeChanfreinDialog(obj){
  const editMode = !!obj;
  if(editMode) _genEditBegin(obj);
  else _genEditObj = null;

  const p = editMode && obj.genParams ? obj.genParams : {W:60,H:60,D:60,c:8,segs:6,mode:'bevel'};
  document.getElementById('cc-sw').value = p.W;
  document.getElementById('cc-sh').value = p.H;
  document.getElementById('cc-sd').value = p.D;
  document.getElementById('cc-sc').value = p.c;
  document.getElementById('cc-vw').value = p.W;
  document.getElementById('cc-vh').value = p.H;
  document.getElementById('cc-vd').value = p.D;
  document.getElementById('cc-vc').value = (+p.c).toFixed(1);
  _ccSegs = p.segs || 6;
  _ccMode_val = p.mode || 'bevel';
  document.getElementById('cc-mbevel').classList.toggle('active', _ccMode_val==='bevel');
  document.getElementById('cc-mround').classList.toggle('active', _ccMode_val==='round');
  document.getElementById('cc-vs').textContent = _ccSegs;
  document.querySelectorAll('#cc-segbtns .vb-btn').forEach(b=>b.classList.toggle('active', +b.textContent===_ccSegs));
  _genDialogMode('cubechan-modal', editMode, '✦ Chamfered / Rounded Cube', 'cubechan-apply-btn');
  _ccRebuild();
  const _cel = document.getElementById('cubechan-modal');
  _cel.style.left = Math.max(196, innerWidth - 335 - 332) + 'px';
  _cel.style.top  = Math.max(34,  innerHeight - 470 - 32) + 'px';
  _cel.classList.add('open');
}

function hideCubeChanfreinDialog(cancel){
  _previewDispose();
  if(cancel) _genEditCancel(); else _genEditApply();
  document.getElementById('cubechan-modal').classList.remove('open');
}

function _ccMode(m){
  _ccMode_val = m;
  document.getElementById('cc-mbevel').classList.toggle('active', m==='bevel');
  document.getElementById('cc-mround').classList.toggle('active', m==='round');
  _ccRebuild();
}

function _ccSeg(v){
  _ccSegs = v;
  document.getElementById('cc-vs').textContent = v;
  document.querySelectorAll('#cc-segbtns .vb-btn').forEach(b=>b.classList.remove('active'));
  [...document.querySelectorAll('#cc-segbtns .vb-btn')].find(b=>+b.textContent===v)?.classList.add('active');
  _ccRebuild();
}

function _ccRebuild(){
  const W=+document.getElementById('cc-sw').value;
  const H=+document.getElementById('cc-sh').value;
  const D=+document.getElementById('cc-sd').value;
  let c=+document.getElementById('cc-sc').value;
  // clamp chanfrein
  const maxC=Math.min(W,H,D)*0.4999;
  if(c>maxC){ c=maxC; document.getElementById('cc-sc').value=c.toFixed(1); document.getElementById('cc-vc').value=c.toFixed(1); }
  const mesh=_ccBuildBox(W,H,D,c,_ccSegs,_ccMode_val);
  const triCount=mesh.tris.length/3;
  const vtxCount=mesh.vPos.length/3;
  const vol=(W*H*D/1000).toFixed(1);
  document.getElementById('cc-stats').textContent=
    `▲ ${triCount.toLocaleString('fr-FR')} triangles · ◎ ${vtxCount.toLocaleString('fr-FR')} vertices · Vol ≈ ${vol} cm³`;
  _genLiveUpdate(mesh);
}

function _cubeChanfreinToScene(){
  const W=+document.getElementById('cc-sw').value;
  const H=+document.getElementById('cc-sh').value;
  const D=+document.getElementById('cc-sd').value;
  let c=+document.getElementById('cc-sc').value;
  const maxC=Math.min(W,H,D)*0.4999;
  if(c>maxC) c=maxC;

  if(!_numsOK(W,H,D,c) || W<=0 || H<=0 || D<=0){
    nasLog('ERROR','Cubic.Gen: invalid values (W='+W+', H='+H+', D='+D+')');
    _nasAlert('⚠ Cubic.Gen: check the numeric fields (empty, non-numeric or out-of-range value).');
    return;
  }

  // ── MODE ÉDITION : géo déjà live-updatée par _genLiveUpdate → finaliser seulement ──
  if(_genEditObj){
    _genEditObj.genParams = {W,H,D,c,segs:_ccSegs,mode:_ccMode_val};
    nasLog('OK','Cubic.Gen edited: '+_genEditObj.name);
    _csgLog && _csgLog('✏ Cubic.Gen edited → '+_genEditObj.name);
    hideCubeChanfreinDialog(false);
    return;
  }

  // ── MODE CRÉATION ──
  showSpinner('Cubic.Gen', `${W}×${H}×${D} c=${c.toFixed(1)}`);
  try {
    const {vPos, tris} = _ccBuildBox(W, H, D, c, _ccSegs, _ccMode_val);

    // Géométrie INDEXÉE — préserve le partage exact des sommets → watertight manifold
    // _ccBuildBox retourne vPos dédupliqué + tris indexé (même garantie que Cubic.Gen)
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(vPos), 3));
    geo.setIndex(tris);
    geo.computeVertexNormals();
    geo.computeBoundingBox();

    // [REFACTOR V4.7.1] cf. tore-gen.js — bloc mutualisé dans _finalizeGenToScene (htm).
    const modeName = _ccMode_val==='bevel' ? 'bvl' : 'rnd';
    _finalizeGenToScene({
      label: 'Cubic.Gen', geo,
      name: (n) => `cubechan_${modeName}_${W}x${H}x${D}_c${c.toFixed(0)}_${n}`,
      genType: 'cubic', genParams: {W,H,D,c,segs:_ccSegs,mode:_ccMode_val},
      hideDialogFn: () => hideCubeChanfreinDialog(false)
    });
  } catch(err) {
    hideSpinner();
    nasLog('ERROR', 'Cubic.Gen : ' + err.message);
    _nasAlert('⚠ Cubic.Gen : ' + err.message);
  }
}

// [FIX B6] _slerp3 — interpolation sphérique sur vecteur 3D unitaire, factorisé
// depuis les implémentations locales de _ccBuildBox et _ccBuildFrustum (anciennement dupliqué)
function _slerp3(a, b, t){
  if(t<=0)return[a[0],a[1],a[2]];if(t>=1)return[b[0],b[1],b[2]];
  let d=a[0]*b[0]+a[1]*b[1]+a[2]*b[2];d=Math.max(-1,Math.min(1,d));
  const om=Math.acos(d);if(om<1e-9)return[a[0],a[1],a[2]];
  const s=1/Math.sin(om);const f0=Math.sin((1-t)*om)*s,f1=Math.sin(t*om)*s;
  return[f0*a[0]+f1*b[0],f0*a[1]+f1*b[1],f0*a[2]+f1*b[2]];
}

// ── Algorithme buildBox (Cubic.Gen) — verified-manifold ──────────────────
function _ccBuildBox(W, H, D, chamfer, segments, mode) {
  const hw=W/2, hh=H/2, hd=D/2;
  const maxC=Math.min(hw,hh,hd)*0.9999;
  const c=Math.max(0.0,Math.min(chamfer,maxC));
  const S=Math.max(1,Math.round(segments));

  const PREC=1e5;
  const pool=new Map();
  const vPos=[];

  function V(x,y,z){
    const ix=Math.round(x*PREC),iy=Math.round(y*PREC),iz=Math.round(z*PREC);
    const k=`${ix}|${iy}|${iz}`;
    let i=pool.get(k);
    if(i===undefined){i=vPos.length/3;vPos.push(ix/PREC,iy/PREC,iz/PREC);pool.set(k,i);}
    return i;
  }
  const tris=[];
  function emitQ(a,b,c2,d){tris.push(a,b,c2,a,c2,d);}
  function emitT(a,b,c2){tris.push(a,b,c2);}

  function sphericalTriPt(nA,nB,nC,u,v){
    const uv=u+v;if(uv<1e-9)return[nA[0],nA[1],nA[2]];
    const pBC=_slerp3(nB,nC,v/uv);return _slerp3(nA,pBC,uv);
  }
  function cross(a,b){return[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];}
  function dot(a,b){return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];}

  const h=[hw,hh,hd];
  const cyclicPairs=[[1,2],[2,0],[0,1]];

  // 6 faces plates
  for(const ax of[0,1,2]){
    const[a1,a2]=cyclicPairs[ax];const h1=h[a1]-c,h2=h[a2]-c;
    for(const sg of[+1,-1]){
      const p=(s1,s2)=>{const v=[0,0,0];v[ax]=sg*h[ax];
        if(sg>0){v[a1]=s1*h1;v[a2]=s2*h2;}
        else    {v[a1]=s2*h1;v[a2]=s1*h2;}
        return V(v[0],v[1],v[2]);};
      emitQ(p(-1,-1),p(+1,-1),p(+1,+1),p(-1,+1));
    }
  }
  if(c<1e-9)return{vPos:new Float32Array(vPos),tris};

  function edgePt(fA,sA,fB,sB,eAx,t,eVal){
    const nA=[0,0,0];nA[fA]=sA;const nB=[0,0,0];nB[fB]=sB;
    const n=(mode==='round')?_slerp3(nA,nB,t):(t<0.5?nA:nB);
    const pt=[0,0,0];pt[fA]=sA*(h[fA]-c);pt[fB]=sB*(h[fB]-c);pt[eAx]=eVal;
    return[pt[0]+c*n[0],pt[1]+c*n[1],pt[2]+c*n[2]];
  }
  function buildEdge(fA,sA,fB,sB){
    const eAx=[0,1,2].find(a=>a!==fA&&a!==fB);const eH=h[eAx]-c;
    const steps=(mode==='round')?S:1;
    const nA=[0,0,0];nA[fA]=sA;const nB=[0,0,0];nB[fB]=sB;
    const dU=[nB[0]-nA[0],nB[1]-nA[1],nB[2]-nA[2]];
    const dV=[0,0,0];dV[eAx]=1;
    const sign=dot(cross(dU,dV),[nA[0]+nB[0],nA[1]+nB[1],nA[2]+nB[2]]);
    for(let i=0;i<steps;i++){
      const t0=i/steps,t1=(i+1)/steps;
      const A0=V(...edgePt(fA,sA,fB,sB,eAx,t0,-eH));
      const A1=V(...edgePt(fA,sA,fB,sB,eAx,t0,+eH));
      const B0=V(...edgePt(fA,sA,fB,sB,eAx,t1,-eH));
      const B1=V(...edgePt(fA,sA,fB,sB,eAx,t1,+eH));
      if(sign>=0)emitQ(A0,B0,B1,A1);else emitQ(A0,A1,B1,B0);
    }
  }
  for(const sA of[-1,+1])for(const sB of[-1,+1]){buildEdge(0,sA,1,sB);buildEdge(0,sA,2,sB);buildEdge(1,sA,2,sB);}

  function buildCorner(sx,sy,sz){
    const Seff=(mode==='bevel')?1:S;
    const base=[sx*(hw-c),sy*(hh-c),sz*(hd-c)];
    const nX=[sx,0,0],nY=[0,sy,0],nZ=[0,0,sz];
    const grid=[];
    for(let i=0;i<=Seff;i++){grid[i]=[];for(let j=0;j<=Seff-i;j++){
      const n=(mode==='round')?sphericalTriPt(nZ,nX,nY,i/Seff,j/Seff):(i===Seff?nX:(j===Seff?nY:nZ));
      grid[i][j]=V(base[0]+c*n[0],base[1]+c*n[1],base[2]+c*n[2]);
    }}
    const parity=sx*sy*sz;
    for(let i=0;i<Seff;i++)for(let j=0;j<Seff-i;j++){
      const A=grid[i][j],B=grid[i+1][j],C=grid[i][j+1];
      if(parity>0)emitT(A,B,C);else emitT(A,C,B);
      if(i+j<Seff-1){const Bp=grid[i+1][j+1];if(parity>0)emitT(B,Bp,C);else emitT(B,C,Bp);}
    }
  }
  for(const sx of[-1,+1])for(const sy of[-1,+1])for(const sz of[-1,+1])buildCorner(sx,sy,sz);
  return{vPos:new Float32Array(vPos),tris};
}

// (backdrop-click supprimé — dialog devient fenêtre flottante draggable)

// ══════════════════════════════════════════════════════════════════════════
// arcsphere-gen.js — module ArcSphere.Gen extrait du host NASSCAD
// Contrat de dépendances externes (vérifié par ESLint no-undef, pas deviné) :
// Ne pas renommer ces identifiants dans le host sans relancer le scan.
//
//   scene, objs, selObjs, objCnt, COL, PS, isHoleMode           — scene state
//   THREE                                                        — Three.js global
//   undoPush, updProps, updOList, updStats, nasLog, _nasAlert    — app-wide helpers
//   _findFreePos, _csgLog                                        — placement/log helpers
//   showSpinner, hideSpinner                                     — loading UI
//   _genEditBegin, _genEditApply, _genEditCancel, _genEditObj,
//   _genDialogMode, _genLiveUpdateNorm, _previewDispose            — generic "Gen Edit Mode" infra
//                                                                    (lives elsewhere in the host file,
//                                                                    shared by every primitive dialog)
// ══════════════════════════════════════════════════════════════════════════
// ══════════════════════════════════════════════════════════════════
// ◑ ArcSphere.Gen — Secteur sphérique watertight
// Arc longitudinal (phi) configurable 1–360°
// Bouchons demi-disques depuis le centre — manifold garanti
// Normales vérifiées algébriquement (convention Three.js SphereGeometry)
// ══════════════════════════════════════════════════════════════════

// BUG-C FIX V4.2.5 : sentinelle pour exclure c2 du mergeVertices positionnel
// (c1 et c2 sont à (0,0,0) mais ont des normales différentes — voir commentaire inline)
let _arcSphNoMerge = -1;

// ── Constructeur géométrie ─────────────────────────────────────
// R      : rayon (mm)
// Wphi   : segments en longitude (phi)
// Htheta : segments en latitude  (theta)
// arcDeg : angle d'arc 1–360° en longitude
// Centre sphère à Y=0 → translater +R pour poser sur grille
function _makeArcSphereGeo(R, Wphi, Htheta, arcDeg) {
  // ── Générateur watertight manifold ──
  // Coque : SphereGeometry (rapide) + bouchons par push
  // mergeVertices intégré : fusionne les doublons coque/bouchons/pôles → manifold garanti
  const arcDegC = Math.min(360, Math.max(1, arcDeg));
  const full    = arcDegC >= 359.99;
  const arcRad  = arcDegC * Math.PI / 180;

  // A. Coque sphérique — extraction des arrays natifs
  const sGeo    = new THREE.SphereGeometry(R, Wphi, Htheta, 0, arcRad);
  const vPos    = Array.from(sGeo.attributes.position.array);
  const normals = Array.from(sGeo.attributes.normal.array);
  const tris    = Array.from(sGeo.index.array);
  sGeo.dispose();

  if (!full) {
    // B. Bouchon début (phi = 0) — normale analytique (0, 0, −1)
    const c1 = vPos.length / 3;
    vPos.push(0, 0, 0);  normals.push(0, 0, -1);
    const e1 = vPos.length / 3;
    for (let i = 0; i <= Htheta; i++) {
      const t = (i / Htheta) * Math.PI;
      vPos.push(-R * Math.sin(t),  R * Math.cos(t), 0);
      normals.push(0, 0, -1);
    }
    for (let i = 0; i < Htheta; i++) {
      tris.push(c1, e1 + i + 1, e1 + i);
    }

    // C. Bouchon fin (phi = arcRad) — normale analytique (sin(arc), 0, cos(arc))
    const c2 = vPos.length / 3;
    vPos.push(0, 0, 0);
    const nx = Math.sin(arcRad), nz = Math.cos(arcRad);
    normals.push(nx, 0, nz);
    const e2 = vPos.length / 3;
    for (let i = 0; i <= Htheta; i++) {
      const t = (i / Htheta) * Math.PI;
      const sinT = Math.sin(t);
      vPos.push(
        -R * Math.cos(arcRad) * sinT,
         R * Math.cos(t),
         R * Math.sin(arcRad) * sinT
      );
      normals.push(nx, 0, nz);
    }
    for (let i = 0; i < Htheta; i++) {
      tris.push(c2, e2 + i, e2 + i + 1);
    }

    // BUG-C FIX V4.2.5 : c1 et c2 sont tous deux à (0,0,0) mais avec des normales
    // différentes. Sans protection, mergeVertices (positional-only) les fusionne et
    // c2 hérite de la normale de c1 → artefact de shading au centre du bouchon fin.
    // Solution : exclure c2 du merge (force un slot propre quel que soit le vmap).
    _arcSphNoMerge = c2;
  }

  // ── mergeVertices intégré ────────────────────────────────────────
  // Fusion des doublons positionnels : pôles SphereGeometry (UV-split)
  // + jonctions coque/bouchons → arêtes partagées → manifold ✓
  // Tolérance 0.001 mm (largement > floating-point noise pour R ≥ 2 mm)
  // _arcSphNoMerge : index de c2 à exclure du merge (BUG-C FIX — normale différente)
  // try/finally : garantit le reset même si une exception est levée dans le merge
  const PREC   = 1000;
  const vmap   = new Map();
  const mPos   = [], mNorm = [];
  const remap  = new Int32Array(vPos.length / 3);

  try {
    for (let i = 0; i < vPos.length / 3; i++) {
      const key = Math.round(vPos[i*3]   * PREC) + ',' +
                  Math.round(vPos[i*3+1] * PREC) + ',' +
                  Math.round(vPos[i*3+2] * PREC);
      // c2 (centre bouchon fin) : même position que c1 mais normale différente
      // → forcer un slot distinct en rendant la clé unique pour cet index
      const lookupKey = (i === _arcSphNoMerge) ? key + '_c2' : key;
      if (vmap.has(lookupKey)) {
        remap[i] = vmap.get(lookupKey);
      } else {
        const idx = mPos.length / 3;
        mPos.push( vPos[i*3],     vPos[i*3+1],     vPos[i*3+2]   );
        mNorm.push(normals[i*3], normals[i*3+1], normals[i*3+2]);
        vmap.set(lookupKey, idx);
        remap[i] = idx;
      }
    }
  } finally {
    _arcSphNoMerge = -1; // reset garanti (BUG-C fix — even on exception)
  }

  // Remap indices + éliminer triangles dégénérés (issus des pôles dupliqués)
  const mTris = [];
  for (let i = 0; i < tris.length; i += 3) {
    const a = remap[tris[i]], b = remap[tris[i+1]], c = remap[tris[i+2]];
    if (a !== b && b !== c && a !== c) mTris.push(a, b, c);
  }

  return { vPos: mPos, normals: mNorm, tris: mTris };
}

// ── Live rebuild (utilise les normales analytiques) ───────────────
function _arcSphRebuild() {
  const R      = +document.getElementById('as-sr').value;
  const arc    = +document.getElementById('as-sarc').value;
  const Wphi   = +document.getElementById('as-swphi').value;
  const Htheta = +document.getElementById('as-shtheta').value;
  const geo    = _makeArcSphereGeo(R, Wphi, Htheta, arc);
  const triCount = geo.tris.length / 3;
  const vtxCount = geo.vPos.length / 3;
  const vol = (4/3 * Math.PI * R * R * R * arc / 360) / 1000;
  document.getElementById('as-stats').textContent =
    `▲ ${triCount.toLocaleString('fr-FR')} triangles · ◎ ${vtxCount.toLocaleString('fr-FR')} vertices · Vol ≈ ${vol.toFixed(1)} cm³`;
  // Décalage Y pour poser sur grille (preview)
  const n = geo.vPos.length;
  const vS = new Float32Array(n), nS = new Float32Array(geo.normals.length);
  for (let i = 0; i < n; i++) vS[i] = (i % 3 === 1) ? geo.vPos[i] + R : geo.vPos[i];
  for (let i = 0; i < geo.normals.length; i++) nS[i] = geo.normals[i];
  _genLiveUpdateNorm({ vPos: vS, normals: nS, tris: geo.tris });
}

// ── Preset arc ───────────────────────────────────────────────────
function _arcSphArcPreset(v) {
  const sl  = document.getElementById('as-sarc');
  const lbl = document.getElementById('as-varc');
  if (sl)  sl.value = v;
  if (lbl) lbl.textContent = v + '°';
  _arcSphRebuild();
}

// ── Ouverture / fermeture dialog ─────────────────────────────────
function showArcSphereDialog(obj) {
  const editMode = !!obj;
  if (editMode) _genEditBegin(obj);
  else _genEditObj = null;

  const p = editMode && obj.genParams ? obj.genParams
    : { R: 20, Wphi: 64, Htheta: 32, arc: 270 };

  document.getElementById('as-sr').value      = p.R;
  document.getElementById('as-vr').value = p.R;
  document.getElementById('as-sarc').value    = p.arc;
  document.getElementById('as-varc').value = p.arc;
  document.getElementById('as-swphi').value   = p.Wphi;
  document.getElementById('as-vwphi').value = p.Wphi;
  document.getElementById('as-shtheta').value = p.Htheta;
  document.getElementById('as-vhtheta').value = p.Htheta;

  _genDialogMode('arcsphere-modal', editMode, '◑ Arc-Sphere · Spherical Sector', 'arcsphere-apply-btn');
  _arcSphRebuild();

  const _el = document.getElementById('arcsphere-modal');
  _el.style.left = Math.max(196, innerWidth  - 345 - 332) + 'px';
  _el.style.top  = Math.max(34,  innerHeight - 440 - 32)  + 'px';
  _el.classList.add('open');
}

function hideArcSphereDialog(cancel) {
  _previewDispose();
  if (cancel) _genEditCancel(); else _genEditApply();
  document.getElementById('arcsphere-modal').classList.remove('open');
}

// ── Validation et ajout en scène ─────────────────────────────────
function _arcSphereToScene() {
  const R      = +document.getElementById('as-sr').value;
  const arc    = +document.getElementById('as-sarc').value;
  const Wphi   = +document.getElementById('as-swphi').value;
  const Htheta = +document.getElementById('as-shtheta').value;

  if(!_numsOK(R,arc,Wphi,Htheta) || R<=0){
    nasLog('ERROR','ArcSphere.Gen: invalid values (R='+R+', arc='+arc+')');
    _nasAlert('⚠ ArcSphere.Gen: check the numeric fields (empty, non-numeric or out-of-range value).');
    return;
  }

  // MODE ÉDITION
  if (_genEditObj) {
    _genEditObj.genParams = { R, Wphi, Htheta, arc };
    nasLog('OK', 'ArcSphere.Gen edited: ' + _genEditObj.name);
    _csgLog && _csgLog('✏ ArcSphere.Gen edited → ' + _genEditObj.name);
    hideArcSphereDialog(false);
    return;
  }

  // MODE CRÉATION
  showSpinner('ArcSphere.Gen', `R${R}·arc${arc}°·${Wphi}×${Htheta}`);
  try {
    const _asgr = _makeArcSphereGeo(R, Wphi, Htheta, arc);

    // Translater pour poser la base sur Y=0 (centre → +R)
    const _asn  = _asgr.vPos.length;
    const _asVS = new Float32Array(_asn);
    for (let _i = 0; _i < _asn; _i++)
      _asVS[_i] = (_i % 3 === 1) ? _asgr.vPos[_i] + R : _asgr.vPos[_i];

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(_asVS, 3));
    geo.setAttribute('normal',   new THREE.Float32BufferAttribute(new Float32Array(_asgr.normals), 3));
    geo.setIndex(_asgr.tris);
    // Normales analytiques déjà présentes — pas de computeVertexNormals()
    geo.computeBoundingBox();

    // [REFACTOR V4.7.1] cf. tore-gen.js — bloc mutualisé dans _finalizeGenToScene (htm).
    _finalizeGenToScene({
      label: 'ArcSphere.Gen', geo,
      name: (n) => `arcsph_R${R}_arc${arc}_${n}`,
      genType: 'arcsphere', genParams: { R, Wphi, Htheta, arc },
      hideDialogFn: () => hideArcSphereDialog(false)
    });
  } catch (err) {
    hideSpinner();
    nasLog('ERROR', 'ArcSphere.Gen : ' + err.message);
    _nasAlert('⚠ ArcSphere.Gen : ' + err.message);
  }
}
// ══ Fin ArcSphere.Gen ══════════════════════════════════════════════

// ══════════════════════════════════════════════════════════════════════════
// screw-gen.js — module Screw.Gen extrait du host NASSCAD
// Contrat de dépendances externes (vérifié par ESLint no-undef, pas deviné) :
// Ne pas renommer ces identifiants dans le host sans relancer le scan.
//
//   scene, objs, selObjs, objCnt, COL, PS, isHoleMode           — scene state
//   THREE                                                        — Three.js global
//   undoPush, updProps, updOList, updStats, nasLog, _nasAlert    — app-wide helpers
//   _findFreePos, _csgLog                                        — placement/log helpers
//   showSpinner, hideSpinner                                     — loading UI
//   _genEditBegin, _genEditApply, _genEditCancel, _genEditObj,
//   _genDialogMode, _genLiveUpdate, _previewDispose                — generic "Gen Edit Mode" infra
//                                                                    (lives elsewhere in the host file,
//                                                                    shared by every primitive dialog)
// ══════════════════════════════════════════════════════════════════════════
// ══════════════════════════════════════════════════════════════════
// 🔩 Screw.Gen — Parametric fastener ISO 68-1 / ASME B1.1
// Profil de base 60° · Tête H ISO 4017 / CHC ISO 4762 / aucune
// Pas à DROITE par défaut (ISO : « LH » est l'exception désignée)
// Maillage aligné sur l'hélice · arêtes vives · Watertight manifold
// ══════════════════════════════════════════════════════════════════
//
// [FIX V4.7.1 — 27/09 — Nass : « sens de vissage » + « l'aspect du nut,
// c'est affreux »] REFONTE Screw.Gen + Nut.Gen. Ce qui était faux, mesuré :
//
//  1. SENS DE VISSAGE — vis ET écrou sortaient avec un pas À GAUCHE.
//     Sommet (r·cosθ, y, r·sinθ) avec φ = y/P − θ/2π : quand y monte, θ croît,
//     le point tourne de +X vers +Z = rotation NÉGATIVE autour de +Y dans le
//     repère direct de three.js → hélice gauche (mesuré : dα/dy = −2π/P).
//     Piège classique : la formule Z-up (x=r cosθ, y=r sinθ, z=Pθ/2π, qui est
//     à droite) recopiée en Y-up en PERMUTANT y et z. Une permutation est un
//     miroir (dét. −1) : elle retourne la chiralité. Les exports STL/OBJ/3MF
//     font (x,y,z)→(x,−z,y), une rotation (dét. +1) : les pièces imprimées
//     étaient donc bien à gauche. Vis et écrou cohérents entre eux, mais
//     incompatibles avec toute visserie du commerce.
//     → φ = y/P + s·θ/2π, s = +1 (RH, défaut) / −1 (LH, option).
//  2. PROFIL CRÉNELÉ — anneaux à 32/pas pour 48 colonnes : les cassures du
//     profil (φ = 1/16, 6/16, 10/16, 15/16) tombaient au milieu des triangles
//     → crêtes en dents de scie, effet « disques empilés ». Ici : anneaux
//     espacés de P/N et quads cisaillés qui SUIVENT l'hélice ; chaque triangle
//     couvre exactement un pas de phase 1/N, N multiple de 16 → chaque cassure
//     est une arête. Profil ISO exact, sans sur-échantillonnage.
//  3. ENTRÉE DE FILET DE LA VIS — le « fade » remontait le fond du filet
//     jusqu'au Ø majeur sur le premier pas : la gorge était bouchée à
//     l'endroit précis où la crête de l'écrou doit s'engager (interférence
//     ≈ 0,4·H1 même avec le chanfrein). Règle : une entrée de filet se fait
//     vers le FOND du filet (vis : Ø mineur ; écrou : Ø majeur). Ici :
//     chanfrein ISO 4753 « CH » 45° jusque sous le Ø mineur (≈ d − 1,6P),
//     fond de filet intact. Le raccord sous tête garde un dégagement 1P.
//  4. ÉCROU — « phase +0,5 = filet femelle » : le profil de base ISO 68-1 est
//     COMMUN à la vis et à l'écrou ; le même rayon r(φ) sépare la matière de
//     la vis (r < r(φ)) de celle de l'écrou (r > r(φ)). Le +0,5 ne rendait pas
//     le filet « femelle », il le décalait d'un demi-pas : écrou posé à un
//     multiple du pas = interférence maximale. Supprimé (phase 0 → une vis et
//     un écrou décalés de k·P s'emboîtent exactement).
//  5. ASPECT DE L'ÉCROU — trois défauts cumulés : (a) computeVertexNormals sur
//     un maillage indexé qui partage les sommets entre pans, chanfreins et
//     faces → normales moyennées à travers les arêtes vives = « savon » ;
//     (b) « chanfrein » = décalage radial constant de tout le contour
//     hexagonal (biseau de gemme) au lieu du cône 30° qui ne mord que les
//     coins et dessine les arcs caractéristiques sur les pans ; (c) coins
//     échantillonnés par N_RAD : 32 et 64 ne sont pas multiples de 6 → quatre
//     coins sur six rognés. Et cotes « à la louche » (s = 1,7d, m = 0,8d :
//     M12 → s 20,4 au lieu de 18). Ici : cotes ISO 4032/4033/4017/4762
//     tabulées, contour hexagonal exact et indépendant de N, chanfreins
//     coniques 30° (ISO 4032 β 15..30°, cercle ≥ dw), fraisures 120° (ISO 4032
//     θ 90..120°, Ø da), et un jeu de sommets PAR FACE lisse (pans, cônes,
//     faces planes, segments du profil) → arêtes vives au rendu. La soudure
//     par position (_prepCSGMeshes/MEDUSA, _weldAndCheckManifold) referme le
//     tout : le solide reste étanche.
//  6. CHC sans six pans creux ni cotes ISO 4762 → ajoutés (dk, k, s, t).
//
// COMPAT PROJETS : un objet sauvegardé AVANT ce correctif n'a pas de champ
// « hand » dans genParams. Il a été généré à gauche : à la ré-édition (et au
// Deep re-run) il le RESTE, et le dialog l'affiche « LH » — on ne retourne pas
// en silence le sens d'une pièce qui s'accouple peut-être déjà avec une autre
// pièce gauche de la même scène. Idem pour l'ancien décalage d'écrou (+0,5),
// conservé dans genParams.phase. Mêmes principes que chamferAbout (V4.5.2).
// ══════════════════════════════════════════════════════════════════

const _IN = 25.4;
// s, m, mH, dw, da : écrou ISO 4032 (style 1) / ISO 4033 (style 2) — s nominal,
//   m et mH = m max, dw = Ø d'appui min, da = Ø de fraisure max.
// k, dwH, c : tête hexagonale ISO 4017 (k nominal, dw min, c max de la collerette).
// dk, kS, sS, tS : tête cylindrique six pans creux ISO 4762 (dk max, k max,
//   s nominal de la clé, t min).
// Impérial : écrous ASME B18.2.2 (hex nut / hex thick nut), écrous de vis à
//   métaux B18.6.3 (#4..#10), têtes H B18.2.1 (sH = plats de tête, ≠ écrou en
//   7/16"), CHC B18.3. Têtes H #4..#10 : vis à métaux B18.6.3, tête hexagonale
//   normale (A et H max) — plats de tête ≠ plats d'écrou sur ces tailles.
const _SCREW_DB = {
  metric: [
    { name:'M2',   dia: 2.0, coarse:0.40, fine:0.25, s: 4.0, m: 1.6,          dw: 3.1,  da: 2.3,  k: 1.4, dwH: 2.95, c:0.25, dk: 3.8, kS: 2.0, sS: 1.5, tS: 1.0 },
    { name:'M2.5', dia: 2.5, coarse:0.45, fine:0.35, s: 5.0, m: 2.0,          dw: 4.1,  da: 2.9,  k: 1.7, dwH: 3.95, c:0.25, dk: 4.5, kS: 2.5, sS: 2.0, tS: 1.1 },
    { name:'M3',   dia: 3.0, coarse:0.50, fine:0.35, s: 5.5, m: 2.4,          dw: 4.6,  da: 3.45, k: 2.0, dwH: 4.45, c:0.40, dk: 5.5, kS: 3.0, sS: 2.5, tS: 1.3 },
    { name:'M4',   dia: 4.0, coarse:0.70, fine:0.50, s: 7.0, m: 3.2,          dw: 5.9,  da: 4.6,  k: 2.8, dwH: 5.74, c:0.40, dk: 7.0, kS: 4.0, sS: 3.0, tS: 2.0 },
    { name:'M5',   dia: 5.0, coarse:0.80, fine:0.50, s: 8.0, m: 4.7, mH: 5.1, dw: 6.9,  da: 5.75, k: 3.5, dwH: 6.74, c:0.50, dk: 8.5, kS: 5.0, sS: 4.0, tS: 2.5 },
    { name:'M6',   dia: 6.0, coarse:1.00, fine:0.75, s:10.0, m: 5.2, mH: 5.7, dw: 8.9,  da: 6.75, k: 4.0, dwH: 8.74, c:0.50, dk:10.0, kS: 6.0, sS: 5.0, tS: 3.0 },
    { name:'M8',   dia: 8.0, coarse:1.25, fine:1.00, s:13.0, m: 6.8, mH: 7.5, dw:11.6,  da: 8.75, k: 5.3, dwH:11.47, c:0.60, dk:13.0, kS: 8.0, sS: 6.0, tS: 4.0 },
    { name:'M10',  dia:10.0, coarse:1.50, fine:1.25, s:16.0, m: 8.4, mH: 9.3, dw:14.6,  da:10.8,  k: 6.4, dwH:14.47, c:0.60, dk:16.0, kS:10.0, sS: 8.0, tS: 5.0 },
    { name:'M12',  dia:12.0, coarse:1.75, fine:1.50, s:18.0, m:10.8, mH:12.0, dw:16.6,  da:13.0,  k: 7.5, dwH:16.47, c:0.60, dk:18.0, kS:12.0, sS:10.0, tS: 6.0 },
    { name:'M14',  dia:14.0, coarse:2.00, fine:1.50, s:21.0, m:12.8, mH:14.1, dw:19.6,  da:15.1,  k: 8.8, dwH:19.15, c:0.60, dk:21.0, kS:14.0, sS:12.0, tS: 7.0 },
    { name:'M16',  dia:16.0, coarse:2.00, fine:1.50, s:24.0, m:14.8, mH:16.4, dw:22.5,  da:17.3,  k:10.0, dwH:22.0,  c:0.80, dk:24.0, kS:16.0, sS:14.0, tS: 8.0 },
    { name:'M20',  dia:20.0, coarse:2.50, fine:1.50, s:30.0, m:18.0, mH:20.3, dw:27.7,  da:21.6,  k:12.5, dwH:27.7,  c:0.80, dk:30.0, kS:20.0, sS:17.0, tS:10.0 },
    { name:'M24',  dia:24.0, coarse:3.00, fine:2.00, s:36.0, m:21.5, mH:23.9, dw:33.3,  da:25.9,  k:15.0, dwH:33.25, c:0.80, dk:36.0, kS:24.0, sS:19.0, tS:12.0 },
  ],
  imperial: [
    { name:'#4  — 0.112"', dia: 2.845, coarse:40, fine:48, s:1/4*_IN,   m:3/32*_IN,  sH:0.188*_IN, k:0.060*_IN,     dk:0.183*_IN,  kS:0.112*_IN,  sS:3/32*_IN, tS:0.055*_IN },
    { name:'#6  — 0.138"', dia: 3.505, coarse:32, fine:40, s:5/16*_IN,  m:7/64*_IN,  sH:0.250*_IN, k:0.093*_IN,     dk:0.226*_IN,  kS:0.138*_IN,  sS:7/64*_IN, tS:0.064*_IN },
    { name:'#8  — 0.164"', dia: 4.166, coarse:32, fine:36, s:11/32*_IN, m:1/8*_IN,   sH:0.250*_IN, k:0.110*_IN,     dk:0.270*_IN,  kS:0.164*_IN,  sS:9/64*_IN, tS:0.077*_IN },
    { name:'#10 — 0.190"', dia: 4.826, coarse:24, fine:32, s:3/8*_IN,   m:1/8*_IN,   sH:0.312*_IN, k:0.120*_IN,     dk:0.312*_IN,  kS:0.190*_IN,  sS:5/32*_IN, tS:0.087*_IN },
    { name:'1/4"',  dia: 6.350, coarse:20, fine:28, s:7/16*_IN,  m:7/32*_IN,  mH:9/32*_IN,  sH:7/16*_IN,  k:5/32*_IN,  dk:0.375*_IN,  kS:0.250*_IN,  sS:3/16*_IN, tS:0.120*_IN },
    { name:'5/16"', dia: 7.938, coarse:18, fine:24, s:1/2*_IN,   m:17/64*_IN, mH:21/64*_IN, sH:1/2*_IN,   k:13/64*_IN, dk:0.469*_IN,  kS:0.3125*_IN, sS:1/4*_IN,  tS:0.151*_IN },
    { name:'3/8"',  dia: 9.525, coarse:16, fine:24, s:9/16*_IN,  m:21/64*_IN, mH:13/32*_IN, sH:9/16*_IN,  k:15/64*_IN, dk:0.5625*_IN, kS:0.375*_IN,  sS:5/16*_IN, tS:0.182*_IN },
    { name:'7/16"', dia:11.113, coarse:14, fine:20, s:11/16*_IN, m:3/8*_IN,   mH:29/64*_IN, sH:5/8*_IN,   k:9/32*_IN,  dk:0.656*_IN,  kS:0.4375*_IN, sS:3/8*_IN,  tS:0.213*_IN },
    { name:'1/2"',  dia:12.700, coarse:13, fine:20, s:3/4*_IN,   m:7/16*_IN,  mH:9/16*_IN,  sH:3/4*_IN,   k:5/16*_IN,  dk:0.750*_IN,  kS:0.500*_IN,  sS:3/8*_IN,  tS:0.245*_IN },
    { name:'5/8"',  dia:15.875, coarse:11, fine:18, s:15/16*_IN, m:35/64*_IN, mH:23/32*_IN, sH:15/16*_IN, k:25/64*_IN, dk:0.938*_IN,  kS:0.625*_IN,  sS:1/2*_IN,  tS:0.307*_IN },
    { name:'3/4"',  dia:19.050, coarse:10, fine:16, s:9/8*_IN,   m:41/64*_IN, mH:13/16*_IN, sH:9/8*_IN,   k:15/32*_IN, dk:1.125*_IN,  kS:0.750*_IN,  sS:5/8*_IN,  tS:0.370*_IN },
    { name:'7/8"',  dia:22.225, coarse: 9, fine:14, s:21/16*_IN, m:3/4*_IN,   mH:29/32*_IN, sH:21/16*_IN, k:35/64*_IN, dk:1.312*_IN,  kS:0.875*_IN,  sS:3/4*_IN,  tS:0.432*_IN },
    { name:'1"',    dia:25.400, coarse: 8, fine:12, s:3/2*_IN,   m:55/64*_IN, mH:1*_IN,     sH:3/2*_IN,   k:39/64*_IN, dk:1.500*_IN,  kS:1.000*_IN,  sS:3/4*_IN,  tS:0.495*_IN },
  ],
};

// ══ Noyau filetage partagé Screw/Nut ════════════════════════════════
// (Nut.Gen dépend déjà de _SCREW_DB déclaré ici — même contrat d'ordre de
// chargement, rien de nouveau : Screw doit précéder Nut.)

// Pas du filet (mm) — même convention qu'avant pour genParams.
function _thrPitch(spec, sys, thread, pitchCustom) {
  if (thread === 'none')   return 0;
  if (thread === 'custom') return Math.max(0.05, pitchCustom || 1.0);
  const v = thread === 'fine' ? spec.fine : spec.coarse;
  return sys === 'metric' ? v : 25.4 / v;
}

// Colonnes par tour : multiple de 16 obligatoire (les cassures du profil de
// base sont des multiples de P/16). 32/48/64/96 d'avant passent tels quels.
function _thrN(n) {
  const v = Math.round((+n || 48) / 16) * 16;
  return Math.max(16, Math.min(192, v));
}

// Profil de base ISO 68-1 (identique UNC/UNF, ASME B1.1), phase φ de période 1 :
//   [15/16, 1/16] plat au Ø majeur (P/8) · [1/16, 6/16] flanc 30°
//   [6/16, 10/16] plat au Ø mineur (P/4) · [10/16, 15/16] flanc 30°
// Vis : matière pour r < r(φ). Écrou : matière pour r > r(φ). MÊME profil.
function _thrProfileR(phi, rMaj, rMin) {
  const p  = phi - Math.floor(phi);
  const HR = rMaj - rMin;
  if (p < 1/16 || p >= 15/16) return rMaj;
  if (p < 6/16)   return rMaj - HR * (p - 1/16)  / (5/16);
  if (p <= 10/16) return rMin;
  return rMin + HR * (p - 10/16) / (5/16);
}
// Profil de CONCEPTION du filet extérieur (ISO 965-1, fond arrondi au rayon
// max) : identique au profil de base sauf le fond, où le plat P/4 au Ø d1 est
// remplacé par un arc de rayon R = H/6 tangent aux deux flancs, qui descend à
// d3 = d − 1,2269·P (d1 − H/6). L'arc part pile des extrémités du plat
// (φ = 6/16 et 10/16, au rayon rMin) : continu et tangent aux flancs.
function _thrProfileExtR(phi, rMaj, rMin, H, P) {
  const p = phi - Math.floor(phi);
  if (p <= 6/16 || p >= 10/16) return _thrProfileR(p, rMaj, rMin);
  const u = (p - 0.5) * P, R = H / 6;
  return rMin + H / 12 - Math.sqrt(Math.max(0, R * R - u * u));
}
// Groupes de lissage du profil arrondi : crête vive (0) | flanc–arc–flanc (1),
// tangents entre eux, donc lissés ensemble.
function _thrSegExt(phi) {
  const p = phi - Math.floor(phi);
  return (p < 1/16 || p >= 15/16) ? 0 : 1;
}
// Segment du profil (0 plat majeur, 1 flanc, 2 plat mineur, 3 flanc) → groupe
// de lissage : les normales ne sont jamais moyennées à travers une cassure.
function _thrSeg(phi) {
  const p = phi - Math.floor(phi);
  if (p < 1/16 || p >= 15/16) return 0;
  if (p < 6/16)  return 1;
  if (p < 10/16) return 2;
  return 3;
}

// Mini-constructeur de maillage : sommets DUPLIQUÉS entre faces lisses
// différentes (arêtes vives au rendu), soudés par position côté CSG/export.
function _fbV(M, x, y, z) { M.P.push(x, y, z); return M.P.length / 3 - 1; }
// Bande entre deux anneaux de même taille. L « bas », U « haut » ; normale =
// (U−L) × tangente(θ croissant). closed : anneaux fermés. flip : inverse.
function _fbBand(M, L, U, closed, flip) {
  const n = L.length, last = closed ? n : n - 1;
  for (let j = 0; j < last; j++) {
    const j1 = (j + 1) % n;
    if (!flip) M.T.push(L[j], U[j], U[j1],  L[j], U[j1], L[j1]);
    else       M.T.push(L[j], U[j1], U[j],  L[j], L[j1], U[j1]);
  }
}
// Couronne plane entre un anneau intérieur I et un anneau extérieur O
// d'échantillonnages différents (angles croissants, tous deux partant de 0).
// up : normale +Y (face du haut) ; sinon −Y.
function _fbZip(M, I, aI, O, aO, up) {
  const nI = I.length, nO = O.length, TAU = Math.PI * 2;
  const angI = t => t < nI ? aI[t] : aI[t - nI] + TAU;
  const angO = t => t < nO ? aO[t] : aO[t - nO] + TAU;
  let i = 0, k = 0;
  while (i < nI || k < nO) {
    const Ii = I[i % nI], Ok = O[k % nO];
    if (k >= nO || (i < nI && angI(i + 1) <= angO(k + 1))) {
      const In = I[(i + 1) % nI];
      if (up) M.T.push(Ii, In, Ok); else M.T.push(Ii, Ok, In);
      i++;
    } else {
      const On = O[(k + 1) % nO];
      if (up) M.T.push(Ii, On, Ok); else M.T.push(Ii, Ok, On);
      k++;
    }
  }
}
// Éventail plan depuis un centre (disque). up : normale +Y.
function _fbFan(M, C, R, up) {
  const n = R.length;
  for (let j = 0; j < n; j++) {
    const j1 = (j + 1) % n;
    if (up) M.T.push(C, R[j1], R[j]); else M.T.push(C, R[j], R[j1]);
  }
}
// Anneau circulaire de n sommets (angles 2πj/n), y constant.
function _fbCircle(M, r, y, n) {
  const idx = [], ang = [];
  for (let j = 0; j < n; j++) {
    const t = (j / n) * Math.PI * 2;
    idx.push(_fbV(M, Math.cos(t) * r, y, Math.sin(t) * r)); ang.push(t);
  }
  return { idx, ang };
}
function _fbCopy(M, pts) { return pts.map(p => _fbV(M, p[0], p[1], p[2])); }

// Contour hexagonal exact : coins à θ = 0°, 60°… (orientation inchangée),
// nPer segments par pan, resserrés vers les coins (où l'arc de chanfrein
// tourne le plus). Indépendant de N : les 6 coins sont TOUJOURS des sommets.
function _hexOutline(s, nPer) {
  const Rc = s / Math.sqrt(3), pts = [];
  for (let f = 0; f < 6; f++) {
    const a0 = f * Math.PI / 3, a1 = (f + 1) * Math.PI / 3;
    const x0 = Rc * Math.cos(a0), z0 = Rc * Math.sin(a0);
    const x1 = Rc * Math.cos(a1), z1 = Rc * Math.sin(a1);
    for (let k = 0; k < nPer; k++) {
      const u = k / nPer, t = 0.5 * u + 0.25 * (1 - Math.cos(Math.PI * u));
      const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
      let a = (f === 0 && k === 0) ? 0 : Math.atan2(z, x);
      if (a < 0) a += Math.PI * 2;
      pts.push({ x, z, rho: Math.hypot(x, z), a });
    }
  }
  return pts;
}

// Prisme hexagonal + chanfreins CONIQUES 30° (ISO 4032 : β 15..30°, cône qui
// ne mord que les coins → arcs sur les pans, face d'appui circulaire Ø 2·rc).
// chB/chT : chanfrein bas/haut. Construit pans + cônes ; renvoie les anneaux
// de bord des deux faces planes (positions + angles) pour les couronnes.
function _hexShell(M, pts, y0, y1, rc, chB, chT) {
  const n = pts.length, nPer = n / 6, T30 = Math.tan(Math.PI / 6);
  const hMax = 0.45 * (y1 - y0);
  const dep = pts.map(p => Math.min(hMax, Math.max(0, (p.rho - rc) * T30)));
  const yb = pts.map((p, k) => chB ? y0 + dep[k] : y0);
  const yt = pts.map((p, k) => chT ? y1 - dep[k] : y1);
  // Pans : un jeu de sommets par pan (plan) → coins vifs.
  for (let f = 0; f < 6; f++) {
    const L = [], U = [];
    for (let k = 0; k <= nPer; k++) {
      const q = (f * nPer + k) % n, p = pts[q];
      L.push(_fbV(M, p.x, yb[q], p.z)); U.push(_fbV(M, p.x, yt[q], p.z));
    }
    _fbBand(M, L, U, false, false);
  }
  const ang = pts.map(p => p.a);
  const ringOf = (r, y) => pts.map(p => [Math.cos(p.a) * r, y, Math.sin(p.a) * r]);
  const bot = { pts: chB ? ringOf(rc, y0) : pts.map(p => [p.x, y0, p.z]), ang };
  const top = { pts: chT ? ringOf(rc, y1) : pts.map(p => [p.x, y1, p.z]), ang };
  // Cônes : un seul jeu de sommets par cône (surface lisse), génératrices radiales.
  if (chB) {
    const C = _fbCopy(M, bot.pts), E = pts.map((p, k) => _fbV(M, p.x, yb[k], p.z));
    _fbBand(M, C, E, true, false);
  }
  if (chT) {
    const E = pts.map((p, k) => _fbV(M, p.x, yt[k], p.z)), C = _fbCopy(M, top.pts);
    _fbBand(M, E, C, true, false);
  }
  return { bot, top };
}

// Surface filetée : anneaux y = ys[i], colonnes θj = 2πj/N. Les anneaux
// « réguliers » sont espacés de q·P/N : l'anneau i+1 est décalé de −s·q
// colonnes, donc les côtés de chaque quad suivent l'hélice (phase constante)
// et chaque triangle couvre UN pas de phase 1/N → cassures du profil = arêtes.
// o = { N, ys, reg(i) → anneau régulier ?, iPhase(i) → q·i (entier),
//       yPhase(y) → phase flottante (anneaux non réguliers), sgn, q, phase0,
//       rad(y, φ) → [r, code] (0 profil, 1 enveloppe cône/fraisure, 2 dent
//       supprimée par le démarrage émoussé), seg(φ) optionnel, inward }
// Retourne ringPts(i) : positions de l'anneau i (pour les faces/bouchons).
function _thrSurface(M, o) {
  const { N, ys, sgn, q, inward } = o, nR = ys.length, TAU = Math.PI * 2;
  const bx = new Float64Array(nR * N), by = new Float64Array(nR * N), bz = new Float64Array(nR * N);
  const ph = new Float64Array(nR * N), env = new Uint8Array(nR * N);
  const cs = [], sn = [];
  for (let j = 0; j < N; j++) { const t = (j / N) * TAU; cs.push(Math.cos(t)); sn.push(Math.sin(t)); }
  for (let i = 0; i < nR; i++) {
    const y = ys[i];
    for (let j = 0; j < N; j++) {
      let phi;
      if (o.reg(i)) { // entier exact → cassures pile sur les multiples de 1/16
        const Phi = ((o.iPhase(i) + sgn * j) % N + N) % N;
        phi = Phi / N + o.phase0;
      } else {
        phi = o.yPhase(y) + sgn * j / N + o.phase0;
      }
      const k = i * N + j, rr = o.rad(y, phi);
      bx[k] = cs[j] * rr[0]; by[k] = y; bz[k] = sn[j] * rr[0];
      ph[k] = phi; env[k] = rr[1] ? +rr[1] : 0;
    }
  }
  const G = 6, map = new Int32Array(nR * N * G).fill(-1);
  const segOf = o.seg || _thrSeg;
  const vid = (k, g) => {
    const key = k * G + g;
    let v = map[key];
    if (v < 0) { v = map[key] = _fbV(M, bx[k], by[k], bz[k]); }
    return v;
  };
  const sh = -sgn * q;
  for (let i = 0; i < nR - 1; i++) {
    for (let j = 0; j < N; j++) {
      const j1 = (j + 1) % N;
      const u0 = ((j + sh) % N + N) % N, u1 = (u0 + 1) % N;
      const kA = i * N + j, kD = i * N + j1, kB = (i + 1) * N + u0, kC = (i + 1) * N + u1;
      const e = env[kA];
      const g = (e && env[kB] === e && env[kC] === e && env[kD] === e) ? 3 + e
              : (o.plain ? 0 : segOf(ph[kA] + sgn * 0.5 / N));
      const a = vid(kA, g), b = vid(kB, g), c = vid(kC, g), d = vid(kD, g);
      // Diagonale a–c (RH) ou b–d (LH) : le maillage LH est le miroir EXACT du RH.
      if (sgn > 0) { if (!inward) M.T.push(a, b, c,  a, c, d); else M.T.push(a, c, b,  a, d, c); }
      else         { if (!inward) M.T.push(a, b, d,  b, c, d); else M.T.push(a, d, b,  b, d, c); }
    }
  }
  return {
    ringPts(i) { const r = []; for (let j = 0; j < N; j++) { const k = i * N + j; r.push([bx[k], by[k], bz[k]]); } return r; },
    ringAng() { const a = []; for (let j = 0; j < N; j++) a.push((j / N) * TAU); return a; },
  };
}

// Anneaux axiaux : pas q·P/N depuis y0 (réguliers), dernier anneau calé sur y1.
// Budget : on élargit q (diviseur de N) tant que le maillage dépasse ~800k tri.
function _thrRings(y0, y1, pitch, N) {
  let q = 1;
  for (const d of [1, 2, 3, 4, 6, 8, 12, 16]) {
    if (N % d) continue;
    q = d;
    const rings = Math.ceil((y1 - y0) / (pitch * d / N)) + 1;
    if (rings * N * 2 <= 800000 || N / d <= 8) break;
  }
  const dy = pitch * q / N, ys = [], nReg = Math.floor((y1 - y0) / dy + 1e-9);
  for (let i = 0; i <= nReg; i++) ys.push(y0 + i * dy);
  let regCount = ys.length;
  if (y1 - ys[ys.length - 1] > 0.25 * dy) ys.push(y1);
  else { ys[ys.length - 1] = y1; regCount--; }
  return { ys, q, regCount };
}
// Anneaux d'un fût lisse (sans filet) : seulement là où l'enveloppe casse.
function _plainRings(y0, y1, cuts) {
  const ys = [y0, y1];
  for (const c of cuts) if (c > y0 + 1e-6 && c < y1 - 1e-6) ys.push(c);
  ys.sort((a, b) => a - b);
  return ys.filter((y, i) => i === 0 || y - ys[i - 1] > 1e-6);
}

// ── Constructeur géométrie pure (sans Three.js) ────────────────────
// params: { system, specIdx, thread, pitchCustom, length, head, nRad,
//           chamferAbout, hand ('right'|'left', défaut 'right'), clearance (mm, radial),
//           bluntStart (démarrage émoussé / Higbee aux bouts libres) }
// Retourne { vPos: Float32Array, tris: number[] }
// Géométrie posée sur Y=0 (bout libre). Tête vers Y = length + k.
function _makeScrew(params) {
  const sys      = params.system   || 'metric';
  const spIdx    = params.specIdx  !== undefined ? params.specIdx : 5; // M6 défaut
  const db       = _SCREW_DB[sys]  || _SCREW_DB.metric;
  const spec     = db[Math.min(Math.max(0, spIdx), db.length - 1)];
  const D        = spec.dia;
  const thread   = params.thread   || 'coarse';
  const length   = Math.max(1, params.length || 20);
  const headType = params.head     || 'hex';
  const N        = _thrN(params.nRad || 48);
  const sgn      = params.hand === 'left' ? -1 : 1;
  const clr      = Math.max(0, +params.clearance || 0);
  const pitch    = _thrPitch(spec, sys, thread, params.pitchCustom);
  const hasHead  = headType !== 'none';

  // Profil : Ø majeur/mineur de base, décalés vers l'axe du jeu radial.
  const H       = (Math.sqrt(3) / 2) * pitch;
  const rMaj    = D / 2 - clr;
  const rMinRaw = D / 2 - (5 / 8) * H - clr;
  const rMin    = pitch > 0 ? Math.max(0.2 * D / 2, rMinRaw) : rMaj;
  // Fond de filet ARRONDI (profil de conception ISO 965-1) — sauf pas « custom »
  // absurde où rMin a dû être borné (flancs plus à 60° : l'arc ne serait plus
  // tangent) : on garde alors le plat du profil de base.
  const rounded = pitch > 0 && rMin === rMinRaw;
  const prof = rounded ? (phi => _thrProfileExtR(phi, rMaj, rMin, H, pitch))
                       : (phi => _thrProfileR(phi, rMaj, rMin));

  // Bout(s) libre(s) : chanfrein ISO 4753 « CH » — 45°, jusque sous le Ø
  // mineur (≈ d − 1,6P), filet incomplet u < 2P. Fond de filet intact.
  const cham   = !!params.chamferAbout;
  const rEnd   = Math.max(0.3 * rMaj, (pitch > 0 ? D / 2 - 0.8 * pitch : D / 2 - 0.08 * D) - clr);
  const chLen  = rMaj - rEnd;                       // 45° : axial = radial
  const runLen = (hasHead && pitch > 0) ? pitch : 0; // dégagement sous tête
  const Y0 = 0, Y1 = length;

  // Démarrage émoussé (« Higbee cut », ASME B1.7 « blunt start ») : on retire
  // la dent sur sa première spire incomplète, celle qui finit en lame de rasoir
  // dans le chanfrein. La dent commence d'un coup, à profil complet, sur une
  // face radiale : pas d'amorce fragile, pas de départ de travers. Seuil yB =
  // hauteur du centre de la première dent entière : sa crête (±P/16) doit être
  // au-dessus du chanfrein, ses flancs (±6P/16) au-dessus du bout.
  const yB    = cham ? chLen + pitch / 16 : pitch * 6 / 16;
  const blunt = !!params.bluntStart && pitch > 0
             && (Y1 - Y0) - yB * (hasHead ? 1 : 2) > pitch;   // garder ≥ 1 spire
  function rad(y, phi) {
    let r = pitch > 0 ? prof(phi) : rMaj;
    let code = 0;
    if (blunt) {
      const d = phi - Math.round(phi);             // écart au centre de la dent
      if (Math.abs(d) < 6 / 16) {
        const yc = y - d * pitch;                  // hauteur du centre de la dent ici
        if ((yc - Y0 < yB || (!hasHead && Y1 - yc < yB)) && r > rMin) { r = rMin; code = 2; }
      }
    }
    if (runLen > 0 && Y1 - y < runLen) {           // filet qui s'éteint sous la tête
      const f = Math.max(0, (Y1 - y) / runLen);
      r = rMaj - (rMaj - r) * f;
    }
    if (cham) {
      const e0 = rEnd + (y - Y0);
      if (e0 < r) { r = e0; code = 1; }
      if (!hasHead) { const e1 = rEnd + (Y1 - y); if (e1 < r) { r = e1; code = 1; } }
    }
    return [r, code];
  }

  const M = { P: [], T: [] };
  let surf;
  if (pitch > 0) {
    const R = _thrRings(Y0, Y1, pitch, N);
    surf = _thrSurface(M, {
      N, ys: R.ys, sgn, q: R.q, phase0: 0, inward: false,
      reg: i => i < R.regCount, iPhase: i => R.q * i,
      yPhase: y => (y - Y0) / pitch, rad, seg: rounded ? _thrSegExt : _thrSeg,
    });
    surf.nR = R.ys.length;
  } else {
    const cuts = cham ? [Y0 + chLen, hasHead ? Y1 : Y1 - chLen] : [];
    const ys = _plainRings(Y0, Y1, cuts);
    surf = _thrSurface(M, {
      N, ys, sgn: 1, q: 0, phase0: 0, inward: false, plain: true,
      reg: () => false, iPhase: () => 0, yPhase: () => 0, rad,
    });
    surf.nR = ys.length;
  }
  const angN = surf.ringAng();

  // Bout libre bas (normale −Y).
  _fbFan(M, _fbV(M, 0, Y0, 0), _fbCopy(M, surf.ringPts(0)), false);

  const shankTop = surf.ringPts(surf.nR - 1);
  if (headType === 'hex') {
    // ── Tête H ISO 4017 : collerette d'appui Ø dw × c, hexagone s × k,
    //    chanfrein conique 30° en haut (cercle ≈ (dw+s)/2), dessous plat.
    const sH  = spec.sH || spec.s || D * 1.7;
    const kH  = spec.k  || D * 0.65;
    const cW  = spec.dwH && spec.c ? spec.c * 0.6 : 0;          // collerette : ~60 % de c max
    const rW  = spec.dwH ? spec.dwH / 2 : 0;
    const rcT = ((spec.dwH || 0.9 * sH) + sH) / 4;               // cercle du chanfrein haut
    const nPer = Math.max(8, Math.ceil(N / 4));
    const pts = _hexOutline(sH, nPer);
    const yHex = Y1 + cW, yTop = Y1 + kH;
    const shell = _hexShell(M, pts, yHex, yTop, rcT, false, true);
    if (cW > 0) {
      const w0 = _fbCircle(M, rW, Y1, N);
      _fbBand(M, _fbCopy(M, shankTop), w0.idx, true, false);        // dessous collerette (−Y)
      const w0b = _fbCircle(M, rW, Y1, N), w1 = _fbCircle(M, rW, yHex, N);
      _fbBand(M, w0b.idx, w1.idx, true, false);                     // flanc collerette
      const w1b = _fbCircle(M, rW, yHex, N);
      _fbZip(M, w1b.idx, w1b.ang, _fbCopy(M, shell.bot.pts), shell.bot.ang, false); // dessous hexagone
    } else {
      _fbZip(M, _fbCopy(M, shankTop), angN, _fbCopy(M, shell.bot.pts), shell.bot.ang, false);
    }
    _fbFan(M, _fbV(M, 0, yTop, 0), _fbCopy(M, shell.top.pts), true); // face du haut (+Y)
  } else if (headType === 'chc') {
    // ── Tête cylindrique six pans creux ISO 4762 : Ø dk × k, arête haute
    //    chanfreinée, empreinte hexagonale s × t, fond conique 118°.
    const dk  = spec.dk || D * 1.5, kS = spec.kS || D;
    const sS  = spec.sS || D * 0.8, tS = Math.min(spec.tS || D * 0.5, kS * 0.7);
    const rk  = dk / 2, ch = Math.min(0.06 * dk, 0.15 * kS);
    const yTop = Y1 + kS, yCh = yTop - ch;
    const c0 = _fbCircle(M, rk, Y1, N);
    _fbBand(M, _fbCopy(M, shankTop), c0.idx, true, false);          // dessous de tête (−Y)
    const c0b = _fbCircle(M, rk, Y1, N), c1 = _fbCircle(M, rk, yCh, N);
    _fbBand(M, c0b.idx, c1.idx, true, false);                        // fût de tête
    const c1b = _fbCircle(M, rk, yCh, N), c2 = _fbCircle(M, rk - ch, yTop, N);
    _fbBand(M, c1b.idx, c2.idx, true, false);                        // chanfrein 45°
    const sp = _hexOutline(sS, Math.max(2, Math.ceil(N / 16)));
    const c2b = _fbCircle(M, rk - ch, yTop, N);
    _fbZip(M, sp.map(p => _fbV(M, p.x, yTop, p.z)), sp.map(p => p.a), c2b.idx, c2b.ang, true); // face haut (+Y)
    const ySb = yTop - tS, nS = sp.length, nPs = nS / 6;
    for (let f = 0; f < 6; f++) {                                    // parois de l'empreinte
      const L = [], U = [];
      for (let k = 0; k <= nPs; k++) {
        const p = sp[(f * nPs + k) % nS];
        L.push(_fbV(M, p.x, ySb, p.z)); U.push(_fbV(M, p.x, yTop, p.z));
      }
      _fbBand(M, L, U, false, true);                                 // normales vers l'axe
    }
    const apex = _fbV(M, 0, ySb - (sS / Math.sqrt(3)) * Math.tan(31 * Math.PI / 180), 0);
    const B = sp.map(p => _fbV(M, p.x, ySb, p.z));
    for (let k = 0; k < nS; k++) M.T.push(apex, B[(k + 1) % nS], B[k]); // fond (normale vers le haut)
  } else {
    // ── Sans tête (goujon) : bout libre haut (+Y).
    _fbFan(M, _fbV(M, 0, Y1, 0), _fbCopy(M, shankTop), true);
  }

  return { vPos: new Float32Array(M.P), tris: M.T };
}

// ── État dialog ───────────────────────────────────────────────────
let _screwSys    = 'metric';
let _screwThread = 'coarse';
let _screwHead   = 'hex';
let _screwNRad   = 48;
let _screwHand   = 'right';

// Petits utilitaires DOM tolérants : ce fichier doit rester utilisable avec un
// htm antérieur qui n'a pas encore les rangées HAND / CLEARANCE.
function _gToggle(id, on) { const e = document.getElementById(id); if (e) e.classList.toggle('active', on); }
function _gNum(id, dflt) { const e = document.getElementById(id); const v = e ? +e.value : NaN; return isNaN(v) ? dflt : v; }
// Champ affiché : .value pour un <input>, .textContent sinon (span d'un htm ancien).
function _gChk(id, dflt) { const e = document.getElementById(id); return e ? !!e.checked : dflt; }
function _gSetChk(id, v) { const e = document.getElementById(id); if (e) e.checked = !!v; }
function _gSetVal(id, v) {
  const e = document.getElementById(id); if (!e) return;
  if (e.tagName === 'INPUT' || e.tagName === 'SELECT') e.value = v; else e.textContent = v;
}

// ── Populate le select taille selon le système ─────────────────────
function _screwPopulateSpec(targetIdx) {
  const sel = document.getElementById('sc-spec');
  if (!sel) return;
  const db = _SCREW_DB[_screwSys] || _SCREW_DB.metric;
  sel.innerHTML = '';
  db.forEach((s, i) => {
    const opt = document.createElement('option');
    opt.value = i;
    opt.textContent = s.name;
    sel.appendChild(opt);
  });
  // Par défaut : M6 métrique (idx 5), 1/4" impérial (idx 4)
  sel.selectedIndex = targetIdx !== undefined ? targetIdx
    : (_screwSys === 'metric' ? 5 : 4);
}

// ── Setters ────────────────────────────────────────────────────────
function _screwSetSys(v) {
  _screwSys = v;
  document.getElementById('sc-sys-metric').classList.toggle('active',   v === 'metric');
  document.getElementById('sc-sys-imperial').classList.toggle('active', v === 'imperial');
  _screwPopulateSpec();
  _screwRebuild();
}

function _screwSetThread(v) {
  _screwThread = v;
  ['coarse','fine','custom','none'].forEach(t =>
    document.getElementById('sc-th-'+t).classList.toggle('active', t === v));
  document.getElementById('sc-pitch-row').style.display = (v === 'custom') ? 'grid' : 'none';
  _screwRebuild();
}

function _screwSetHand(v) {
  _screwHand = v === 'left' ? 'left' : 'right';
  _gToggle('sc-hand-right', _screwHand === 'right');
  _gToggle('sc-hand-left',  _screwHand === 'left');
  _screwRebuild();
}

function _screwSetHead(v) {
  _screwHead = v;
  ['none','hex','chc'].forEach(h =>
    document.getElementById('sc-hd-'+h).classList.toggle('active', h === v));
  _screwRebuild();
}

function _screwSetNRad(v) {
  _screwNRad = v;
  document.getElementById('sc-vnrad').textContent = v;
  [32,48,64,96].forEach(n => {
    const b = document.getElementById('sc-nrad-'+n);
    if (b) b.classList.toggle('active', n === v);
  });
  _screwRebuild();
}

function _screwLenPreset(v) {
  const sl = document.getElementById('sc-slen');
  if (sl) sl.value = v;
  // [FIX V4.7.1] sc-vlen est un <input type=number> : .textContent ne l'affichait
  // pas → le champ restait sur l'ancienne longueur après un clic 5/10/20/30/50.
  _gSetVal('sc-vlen', v);
  _screwRebuild();
}

// ── Live rebuild ───────────────────────────────────────────────────
function _screwRebuild() {
  const specIdx     = +document.getElementById('sc-spec').value;
  const length      = +document.getElementById('sc-slen').value;
  const pitchCustom = +document.getElementById('sc-spitch').value;
  const chamferAbout = document.getElementById('sc-chamfer-about').checked;
  const clearance   = _gNum('sc-sclr', 0);
  const bluntStart  = _gChk('sc-blunt', false);
  const geo = _makeScrew({
    system:_screwSys, specIdx, thread:_screwThread,
    pitchCustom, length, head:_screwHead, nRad:_screwNRad, chamferAbout,
    hand:_screwHand, clearance, bluntStart
  });
  const triCnt = geo.tris.length / 3;
  const vtxCnt = geo.vPos.length / 3;
  const db   = _SCREW_DB[_screwSys] || _SCREW_DB.metric;
  const spec = db[Math.min(specIdx, db.length-1)] || {};
  const P    = _thrPitch(spec, _screwSys, _screwThread, pitchCustom);
  document.getElementById('sc-stats').textContent =
    `${spec.name||'?'}${P > 0 ? '×' + (+P.toFixed(3)) : ''} ${P > 0 ? (_screwHand === 'left' ? 'LH' : 'RH') : ''} · ▲ ${triCnt.toLocaleString('fr-FR')} tri · ◎ ${vtxCnt.toLocaleString('fr-FR')} vtx`;
  _genLiveUpdate({ vPos: geo.vPos, tris: geo.tris });
}

// ── Ouverture / fermeture dialog ───────────────────────────────────
function showScrewDialog(obj) {
  const editMode = !!obj;
  if (editMode) _genEditBegin(obj);
  else _genEditObj = null;

  const p = editMode && obj.genParams ? obj.genParams
    : { system:'metric', specIdx:5, thread:'coarse', pitchCustom:1.0, length:20, head:'hex', nRad:48,
        chamferAbout:true, hand:'right', clearance:0, bluntStart:true };

  _screwSys    = p.system || 'metric';
  _screwThread = p.thread || 'coarse';
  _screwHead   = p.head   || 'hex';
  _screwNRad   = p.nRad   || 48;
  // [FIX V4.7.1] Vis antérieures (genParams sans « hand ») : générées À GAUCHE
  // par le bug de chiralité → elles le restent à la ré-édition, affichées LH.
  // Les vis neuves ont hand:'right' via le littéral ci-dessus.
  _screwHand   = p.hand || 'left';
  // [NEW V4.5.2] Vis anciennes sans ce champ (projets sauvegardés avant cette
  // version) -> false par défaut : zéro changement de géométrie surprise à la
  // ré-édition. Les vis neuves l'ont à true via le littéral ci-dessus.
  document.getElementById('sc-chamfer-about').checked =
    p.chamferAbout !== undefined ? p.chamferAbout : false;
  // [NEW V4.7.1] Démarrage émoussé : true pour les vis neuves (littéral
  // ci-dessus), false pour les vis d'avant — même règle que chamferAbout.
  _gSetChk('sc-blunt', p.bluntStart !== undefined ? p.bluntStart : false);
  _gSetVal('sc-sclr', p.clearance || 0);
  _gSetVal('sc-vclr', (p.clearance || 0).toFixed(2));

  // Sync boutons système (avant populateSpec pour le bon filtre)
  document.getElementById('sc-sys-metric').classList.toggle('active',   _screwSys === 'metric');
  document.getElementById('sc-sys-imperial').classList.toggle('active', _screwSys === 'imperial');
  _screwPopulateSpec(p.specIdx !== undefined ? p.specIdx : (_screwSys === 'metric' ? 5 : 4));

  _gToggle('sc-hand-right', _screwHand === 'right');
  _gToggle('sc-hand-left',  _screwHand === 'left');
  _screwSetThread(_screwThread);
  _screwSetHead(_screwHead);
  _screwSetNRad(_screwNRad);

  // [FIX V4.7.1] Champs numériques : .value (c'étaient des .textContent sur des
  // <input> → à la ré-édition, le champ montrait 20 / 1.00 quelle que soit la vis).
  _gSetVal('sc-slen',   p.length || 20);
  _gSetVal('sc-vlen',   p.length || 20);
  _gSetVal('sc-spitch', (p.pitchCustom || 1.0).toFixed(2));
  _gSetVal('sc-vpitch', (p.pitchCustom || 1.0).toFixed(2));

  _genDialogMode('screw-modal', editMode, '🔩 Screw.Gen — Parametric fastener', 'screw-apply-btn');
  _screwRebuild();

  const el = document.getElementById('screw-modal');
  el.style.left = Math.max(196, innerWidth  - 360 - 332) + 'px';
  el.style.top  = Math.max(34,  innerHeight - 640 - 32)  + 'px';
  el.classList.add('open');
}

function hideScrewDialog(cancel) {
  _previewDispose();
  if (cancel) _genEditCancel(); else _genEditApply();
  document.getElementById('screw-modal').classList.remove('open');
}

// ── Validation et ajout en scène ───────────────────────────────────
// Keep canonical automatic names current, preserving user labels and copy suffixes.
function _fastenerAutoRename(obj, oldLabel, newLabel) {
  const prefix = oldLabel + '_';
  if (typeof obj.name !== 'string' || !obj.name.startsWith(prefix)) return;
  const suffix = obj.name.slice(prefix.length);
  if (suffix === String(obj.id) || /^\d+_Cp\d+$/.test(suffix)) {
    obj.name = newLabel + '_' + suffix;
  }
}
function _screwAutoLabel(p) {
  const db = _SCREW_DB[p.system] || _SCREW_DB.metric;
  const spec = db[Math.min(p.specIdx, db.length - 1)] || {};
  return `screw_${spec.name || p.specIdx}_L${p.length}`;
}
function _nutAutoLabel(p) {
  const db = _SCREW_DB[p.system] || _SCREW_DB.metric;
  const spec = db[Math.min(p.specIdx, db.length - 1)] || {};
  return 'nut_' + (spec.name || ('spec_' + p.specIdx)).replace(/[^A-Za-z0-9]/g, '_');
}
function _screwToScene() {
  const specIdx     = +document.getElementById('sc-spec').value;
  const length      = +document.getElementById('sc-slen').value;
  const pitchCustom = +document.getElementById('sc-spitch').value;
  const db   = _SCREW_DB[_screwSys] || _SCREW_DB.metric;
  const spec = db[Math.min(specIdx, db.length-1)] || {};

  if(!_numsOK(specIdx,length) || length<=0){
    nasLog('ERROR','Screw.Gen: invalid values (spec='+specIdx+', length='+length+')');
    _nasAlert('⚠ Screw.Gen: check the specification and the length.');
    return;
  }

  // MODE ÉDITION
  const chamferAbout = document.getElementById('sc-chamfer-about').checked;
  const clearance    = _gNum('sc-sclr', 0);
  const bluntStart   = _gChk('sc-blunt', false);
  const genParams = { system:_screwSys, specIdx, thread:_screwThread,
                      pitchCustom, length, head:_screwHead, nRad:_screwNRad, chamferAbout,
                      hand:_screwHand, clearance, bluntStart };
  if (_genEditObj) {
    if (_genEditObj.genParams) _fastenerAutoRename(_genEditObj,
      _screwAutoLabel(_genEditObj.genParams), _screwAutoLabel(genParams));
    _genEditObj.genParams = genParams;
    updOList(); updProps();
    nasLog('OK','Screw.Gen edited: '+_genEditObj.name);
    _csgLog && _csgLog('✏ Screw.Gen edited → '+_genEditObj.name);
    hideScrewDialog(false);
    return;
  }

  // MODE CRÉATION
  const label = `${spec.name||specIdx}_L${length}`;
  showSpinner('Screw.Gen', label);
  try {
    const sgr = _makeScrew(genParams);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(sgr.vPos, 3));
    geo.setIndex(sgr.tris);
    geo.computeVertexNormals();
    geo.computeBoundingBox();

    // [REFACTOR V4.7.1] cf. tore-gen.js — bloc mutualisé dans _finalizeGenToScene (htm).
    _finalizeGenToScene({
      label: 'Screw.Gen', geo,
      name: (n) => _screwAutoLabel(genParams) + '_' + n,
      genType: 'screw',
      genParams,
      hideDialogFn: () => hideScrewDialog(false)
    });
  } catch(err) {
    hideSpinner();
    nasLog('ERROR','Screw.Gen : '+err.message);
    _nasAlert('⚠ Screw.Gen : '+err.message);
  }
}
// ══ Fin Screw.Gen ══════════════════════════════════════════════════

// ══════════════════════════════════════════════════════════════════════════
// nut-gen.js — module Nut.Gen extrait du host NASSCAD
// Contrat de dépendances externes (vérifié par ESLint no-undef, pas deviné) :
// Ne pas renommer ces identifiants dans le host sans relancer le scan.
//
//   scene, objs, selObjs, objCnt, COL, PS, isHoleMode           — scene state
//   THREE                                                        — Three.js global
//   undoPush, updProps, updOList, updStats, nasLog, _nasAlert    — app-wide helpers
//   _findFreePos, _csgLog                                        — placement/log helpers
//   showSpinner, hideSpinner                                     — loading UI
//   _genEditBegin, _genEditApply, _genEditCancel, _genEditObj,
//   _genDialogMode, _genLiveUpdate, _previewDispose                — generic "Gen Edit Mode" infra
//                                                                    (lives elsewhere in the host file,
//                                                                    shared by every primitive dialog)
//
//   ⚠ COUPLAGE INTER-MODULES : _SCREW_DB (const déclarée dans screw-gen.js)
//     Nut.Gen réutilise la base de filetage ISO/ASME de Screw.Gen.
//     Fonctionne via l'environnement lexical global partagé entre balises
//     <script> classiques du même document — MAIS EXIGE que screw-gen.js
//     soit chargé (balise <script src>) AVANT nut-gen.js dans le HTML.
//     Ne pas réordonner les <script src> sans recontrôler ce point.
// ══════════════════════════════════════════════════════════════════════════
// ══════════════════════════════════════════════════════════════════
// ⬡ NUT.GEN — Écrou paramétrique ISO 4032/4033 · ASME B18.2.2
// Géométrie watertight : hexagone ISO + chanfreins coniques 30° + fraisures
// 120° + alésage fileté au profil de base ISO 68-1 (le MÊME que Screw.Gen)
// [FIX V4.7.1 — 27/09] Refonte : voir le bandeau de Screw.Gen (points 1, 4, 5).
// ══════════════════════════════════════════════════════════════════

// ── Constructeur géométrie pure ────────────────────────────────────
// params: { system, specIdx, thread, pitchCustom, style, mCustom, chamfer, nRad,
//           hand ('right'|'left', défaut 'right'), clearance (mm, radial),
//           phase (décalage de phase du filet, 0 ; 0.5 = écrous d'avant V4.7.1),
//           bluntStart (démarrage émoussé / Higbee sur les deux faces) }
// Retourne { vPos: Float32Array, tris: number[] }
// Géométrie posée sur Y=0 (face bas). Face haut à Y = m.
function _makeNut(params) {
  const sys     = params.system  || 'metric';
  const spIdx   = params.specIdx !== undefined ? params.specIdx : 5; // M6 défaut
  const db      = _SCREW_DB[sys] || _SCREW_DB.metric;
  const spec    = db[Math.min(Math.max(0, spIdx), db.length - 1)];
  const D       = spec.dia;
  const thread  = params.thread  || 'coarse';
  const style   = params.style   || 'normal';
  const chamfer = params.chamfer !== false;
  const N       = _thrN(params.nRad || 48);
  const sgn     = params.hand === 'left' ? -1 : 1;
  const clr     = Math.max(0, +params.clearance || 0);
  const phase0  = +params.phase || 0;
  const pitch   = _thrPitch(spec, sys, thread, params.pitchCustom);

  // ── Hauteur : ISO 4032 (style 1, « normal ») / ISO 4033 (style 2, « high »)
  let m;
  if      (style === 'custom') m = Math.max(1, params.mCustom || D * 0.8);
  else if (style === 'high')   m = spec.mH !== undefined ? spec.mH : (spec.m || D * 0.8) * 1.2;
  else                         m = spec.m  !== undefined ? spec.m  : D * 0.8;
  m = Math.max(1, m);

  // ── Hexagone et faces d'appui
  const s   = spec.s !== undefined ? spec.s : D * 1.7;
  const a   = s / 2;                                   // apothème
  // Cercle de chanfrein : entre dw min (ISO 4032) et s ; défaut ≈ 0,95·s.
  const rc  = Math.min(0.985 * a, ((spec.dw || 0.9 * s) + s) / 4);

  // ── Filet intérieur : même profil de base que la vis, écarté du jeu radial.
  const rMaj = D / 2 + clr;                            // fond du filet d'écrou
  const rMin = pitch > 0
    ? Math.max(0.2 * D / 2, D / 2 - (5 / 8) * (Math.sqrt(3) / 2) * pitch) + clr
    : rMaj;                                            // « Plain » : alésage Ø d
  // Fraisure 120° (ISO 4032 : θ 90..120°), Ø à la face = milieu [d ; da max].
  const daMax = spec.da || D * 1.08;
  const rDa   = Math.min(Math.max(rMaj + 0.02 * D, (D + daMax) / 4 + clr), 0.92 * rc);
  const S3    = Math.sqrt(3);                          // 120° inclus → 30° / face

  // Démarrage émoussé (Higbee) des deux côtés : la dent d'écrou (centrée sur
  // φ ≡ 0,5, crête ±P/8, flancs ±7P/16) est retirée sur sa spire incomplète.
  // Seuil : sa crête doit être sous la fraisure (profondeur où le cône 120°
  // atteint le Ø mineur) + P/8. Désactivé s'il ne resterait pas une spire.
  const yB    = (rDa - rMin) / S3 + pitch / 8;
  const blunt = !!params.bluntStart && pitch > 0 && m - 2 * yB > pitch;
  function rad(y, phi) {
    let r = pitch > 0 ? _thrProfileR(phi, rMaj, rMin) : rMaj;
    let code = 0;
    if (blunt) {
      const d = phi - 0.5 - Math.round(phi - 0.5); // écart au centre de la dent
      if (Math.abs(d) < 7 / 16) {
        const yc = y - d * pitch;
        if ((yc < yB || m - yc < yB) && r < rMaj) { r = rMaj; code = 2; }
      }
    }
    const cB = rDa - y * S3, cT = rDa - (m - y) * S3; // fraisures bas / haut
    if (cB > r) { r = cB; code = 1; }
    if (cT > r) { r = cT; code = 1; }
    return [r, code];
  }

  const M = { P: [], T: [] };
  let surf, nR;
  if (pitch > 0) {
    const R = _thrRings(0, m, pitch, N);
    surf = _thrSurface(M, {
      N, ys: R.ys, sgn, q: R.q, phase0, inward: true,
      reg: i => i < R.regCount, iPhase: i => R.q * i,
      yPhase: y => y / pitch, rad,
    });
    nR = R.ys.length;
  } else {
    const dC = (rDa - rMaj) / S3;
    const ys = _plainRings(0, m, [dC, m - dC, m / 2]);
    surf = _thrSurface(M, {
      N, ys, sgn: 1, q: 0, phase0: 0, inward: true, plain: true,
      reg: () => false, iPhase: () => 0, yPhase: () => 0, rad,
    });
    nR = ys.length;
  }
  const angN = surf.ringAng();

  // ── Enveloppe extérieure : pans + chanfreins coniques 30° (si activés)
  const nPer  = Math.max(8, Math.ceil(N / 4));
  const shell = _hexShell(M, _hexOutline(s, nPer), 0, m, rc, chamfer, chamfer);

  // ── Faces d'appui (couronnes planes) : fraisure → cercle de chanfrein
  _fbZip(M, _fbCopy(M, surf.ringPts(0)),      angN, _fbCopy(M, shell.bot.pts), shell.bot.ang, false);
  _fbZip(M, _fbCopy(M, surf.ringPts(nR - 1)), angN, _fbCopy(M, shell.top.pts), shell.top.ang, true);

  return { vPos: new Float32Array(M.P), tris: M.T };
}

// ── État dialog ────────────────────────────────────────────────────
let _nutSys     = 'metric';
let _nutThread  = 'coarse';
let _nutStyle   = 'normal';
let _nutChamfer = true;
let _nutNRad    = 48;
let _nutHand    = 'right';
let _nutPhase   = 0;

function _nutPopulateSpec(targetIdx) {
  const sel = document.getElementById('nt-spec');
  if (!sel) return;
  const db = _SCREW_DB[_nutSys] || _SCREW_DB.metric;
  sel.innerHTML = '';
  db.forEach((s, i) => {
    const o = document.createElement('option');
    o.value = i;
    o.textContent = s.name;
    sel.appendChild(o);
  });
  sel.selectedIndex = targetIdx !== undefined ? targetIdx
    : (_nutSys === 'metric' ? 5 : 4); // défaut M6 / 1/4"
}

function _nutSetSys(v) {
  _nutSys = v;
  document.getElementById('nt-sys-metric').classList.toggle('active',   v === 'metric');
  document.getElementById('nt-sys-imperial').classList.toggle('active', v === 'imperial');
  _nutPopulateSpec();
  _nutRebuild();
}

function _nutSetThread(v) {
  _nutThread = v;
  ['coarse','fine','custom','none'].forEach(t =>
    document.getElementById('nt-th-'+t).classList.toggle('active', t === v));
  document.getElementById('nt-pitch-row').style.display = (v === 'custom') ? 'grid' : 'none';
  _nutRebuild();
}

function _nutSetHand(v) {
  _nutHand = v === 'left' ? 'left' : 'right';
  _gToggle('nt-hand-right', _nutHand === 'right');
  _gToggle('nt-hand-left',  _nutHand === 'left');
  _nutRebuild();
}

function _nutSetStyle(v) {
  _nutStyle = v;
  ['normal','high','custom'].forEach(s =>
    document.getElementById('nt-st-'+s).classList.toggle('active', s === v));
  document.getElementById('nt-height-row').style.display = (v === 'custom') ? 'grid' : 'none';
  _nutRebuild();
}

function _nutSetChamfer(v) {
  _nutChamfer = v;
  document.getElementById('nt-ch-on').classList.toggle('active',  v);
  document.getElementById('nt-ch-off').classList.toggle('active', !v);
  _nutRebuild();
}

function _nutSetNRad(v) {
  _nutNRad = v;
  document.getElementById('nt-vnrad').textContent = v;
  [32, 48, 64].forEach(n => {
    const b = document.getElementById('nt-nrad-'+n);
    if (b) b.classList.toggle('active', n === v);
  });
  _nutRebuild();
}

function _nutParamsFromUI() {
  return {
    system: _nutSys, specIdx: +document.getElementById('nt-spec').value,
    thread: _nutThread, pitchCustom: +document.getElementById('nt-spitch').value,
    style:  _nutStyle,  mCustom: +document.getElementById('nt-sheight').value,
    chamfer: _nutChamfer, nRad: _nutNRad,
    hand: _nutHand, clearance: _gNum('nt-sclr', 0), phase: _nutPhase,
    bluntStart: _gChk('nt-blunt', false)
  };
}

function _nutRebuild() {
  const p   = _nutParamsFromUI();
  const geo = _makeNut(p);
  const db   = _SCREW_DB[_nutSys] || _SCREW_DB.metric;
  const spec = db[Math.min(p.specIdx, db.length - 1)] || {};
  const mVal = _nutStyle === 'custom' ? p.mCustom
             : _nutStyle === 'high'   ? (spec.mH !== undefined ? spec.mH : (spec.m || (spec.dia || 0) * 0.8) * 1.2)
             : (spec.m !== undefined ? spec.m : (spec.dia || 0) * 0.8);
  const sVal = spec.s !== undefined ? spec.s : (spec.dia || 0) * 1.7;
  const P    = _thrPitch(spec, _nutSys, _nutThread, p.pitchCustom);
  document.getElementById('nt-stats').textContent =
    `${spec.name || '?'}${P > 0 ? '×' + (+P.toFixed(3)) + ' ' + (_nutHand === 'left' ? 'LH' : 'RH') : ''}`
    + ` · s=${+sVal.toFixed(2)} · m=${+(+mVal).toFixed(2)} mm`
    + ` · ▲ ${(geo.tris.length / 3).toLocaleString('fr-FR')} tri`;
  _genLiveUpdate({ vPos: geo.vPos, tris: geo.tris });
}

function showNutDialog(obj) {
  const editMode = !!obj;
  if (editMode) _genEditBegin(obj); else _genEditObj = null;

  const p = (editMode && obj.genParams) ? obj.genParams
    : { system:'metric', specIdx:5, thread:'coarse', pitchCustom:1.0,
        style:'normal', mCustom:5, chamfer:true, nRad:48,
        hand:'right', clearance:0, phase:0, bluntStart:true };

  _nutSys     = p.system  || 'metric';
  _nutThread  = p.thread  || 'coarse';
  _nutStyle   = p.style   || 'normal';
  _nutChamfer = p.chamfer !== false;
  _nutNRad    = p.nRad    || 48;
  // [FIX V4.7.1] Écrous antérieurs (sans « hand ») : générés À GAUCHE avec un
  // décalage de phase de 0,5 → conservés tels quels à la ré-édition (affichés
  // LH) pour rester accouplés aux vis d'avant de la même scène.
  _nutHand    = p.hand || 'left';
  _nutPhase   = p.hand ? (+p.phase || 0) : 0.5;

  document.getElementById('nt-sys-metric').classList.toggle('active',   _nutSys === 'metric');
  document.getElementById('nt-sys-imperial').classList.toggle('active', _nutSys === 'imperial');
  _nutPopulateSpec(p.specIdx !== undefined ? p.specIdx : (_nutSys === 'metric' ? 5 : 4));
  _gToggle('nt-hand-right', _nutHand === 'right');
  _gToggle('nt-hand-left',  _nutHand === 'left');
  _gSetChk('nt-blunt', p.bluntStart !== undefined ? p.bluntStart : false);
  _gSetVal('nt-sclr', p.clearance || 0);
  _gSetVal('nt-vclr', (p.clearance || 0).toFixed(2));
  _nutSetThread(_nutThread);
  _nutSetStyle(_nutStyle);
  _nutSetChamfer(_nutChamfer);
  _nutSetNRad(_nutNRad);

  const sh = document.getElementById('nt-sheight'); if (sh) sh.value = (p.mCustom || 5);
  const vh = document.getElementById('nt-vheight'); if (vh) vh.value = +(p.mCustom || 5).toFixed(1);
  const sp = document.getElementById('nt-spitch');  if (sp) sp.value = (p.pitchCustom || 1.0).toFixed(2);
  const vp = document.getElementById('nt-vpitch');  if (vp) vp.value = (p.pitchCustom || 1.0).toFixed(2);

  _genDialogMode('nut-modal', editMode, '⬡ Nut.Gen', 'nut-apply-btn');
  _nutRebuild();

  const el = document.getElementById('nut-modal');
  el.style.left = Math.max(196, innerWidth  - 390 - 332) + 'px';
  el.style.top  = Math.max(34,  innerHeight - 740 - 32)  + 'px';
  el.classList.add('open');
}

function hideNutDialog(cancel) {
  _previewDispose();
  if (cancel) _genEditCancel(); else _genEditApply();
  document.getElementById('nut-modal').classList.remove('open');
}

function _nutToScene() {
  const p    = _nutParamsFromUI();
  const db   = _SCREW_DB[_nutSys] || _SCREW_DB.metric;
  const spec = db[Math.min(p.specIdx, db.length - 1)] || {};

  if(!_numsOK(p.specIdx)){
    nasLog('ERROR','Nut.Gen: invalid specification');
    _nasAlert('⚠ Nut.Gen: check the specification field.');
    return;
  }

  if (_genEditObj) {
    if (_genEditObj.genParams) _fastenerAutoRename(_genEditObj,
      _nutAutoLabel(_genEditObj.genParams), _nutAutoLabel(p));
    _genEditObj.genParams = p;
    updOList(); updProps();
    nasLog && nasLog('OK', 'Nut.Gen edited: ' + _genEditObj.name);
    hideNutDialog(false);
    return;
  }

  const label = spec.name || ('spec_' + p.specIdx);
  showSpinner && showSpinner('Nut.Gen', label);
  try {
    const ngr = _makeNut(p);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(ngr.vPos, 3));
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(ngr.tris), 1));
    geo.computeVertexNormals();
    geo.computeBoundingBox();

    // [REFACTOR V4.7.1] cf. tore-gen.js — bloc mutualisé dans _finalizeGenToScene
    // (htm). Seul fichier des 9 à garder ses gardes défensives (nasLog && …,
    // hideSpinner && …) avant ce refactor — le helper les appelle nu comme les
    // 8 autres générateurs (ce sont des globales toujours définies à ce point
    // du cycle de vie de la page ; aucune régression).
    _finalizeGenToScene({
      label: 'Nut.Gen', geo,
      name: (n) => _nutAutoLabel(p) + '_' + n,
      genType: 'nut',
      genParams: p,
      hideDialogFn: () => hideNutDialog(false)
    });
  } catch(err) {
    hideSpinner && hideSpinner();
    nasLog && nasLog('ERROR', 'Nut.Gen: ' + err.message);
    _nasAlert && _nasAlert('⚠ Nut.Gen: ' + err.message);
  }
}
// ══ Fin Nut.Gen ═════════════════════════════════════════════════════

// ══════════════════════════════════════════════════════════════════════════
// revsolid-gen.js — module RevSolid.Gen extrait du host NASSCAD
// Contrat de dépendances externes (vérifié par ESLint no-undef, pas deviné) :
// Ne pas renommer ces identifiants dans le host sans relancer le scan.
//
//   scene, objs, selObjs, objCnt, COL, PS, isHoleMode           — scene state
//   THREE                                                        — Three.js global
//   undoPush, updProps, updOList, updStats, nasLog, _nasAlert    — app-wide helpers
//   _findFreePos, _csgLog                                        — placement/log helpers
//   showSpinner, hideSpinner                                     — loading UI
//   _genEditBegin, _genEditApply, _genEditCancel, _genEditObj,
//   _genDialogMode, _genLiveUpdateNorm, _previewDispose            — generic "Gen Edit Mode" infra
//                                                                    (lives elsewhere in the host file,
//                                                                    shared by every primitive dialog)
// ══════════════════════════════════════════════════════════════════════════
// ══════════════════════════════════════════════════════════════════
// ⌀ RevSolid.Gen — Solide de révolution watertight
// Arc configurable 1–360° · Fermeture angulaire manifold garantie
// ══════════════════════════════════════════════════════════════════

let _latheN_val   = 64;    // Nb facettes radiales
let _latheArc_val = 270;   // Angle d'arc (degrés)

// ── Constructeur géométrie ─────────────────────────────────────
// Retourne {vPos, tris} compatible _genLiveUpdate / _cylindToScene
// Profil : disque plein (0 → R) tourné de arcDeg° autour de l'axe Y
// Pool de vertices pour garantir le watertight manifold
function _makeLatheGeo(R, H, N, arcDeg) {
  // ── BUG-01 fix V4.2.5 : normales analytiques ──────────────────────────
  // Vertices NON-mergés aux arêtes vives (paroi↔caps, bouchons arc) :
  // chaque surface a ses propres vertices + normales analytiques correctes.
  // Manifold garanti : positions identiques aux arêtes → topologie fermée.
  // Retourne {vPos, normals, tris} — consommé par _genLiveUpdateNorm.
  const arcDegC = Math.min(360, Math.max(1, arcDeg));
  const full    = arcDegC >= 359.99;
  const arcRad  = arcDegC * Math.PI / 180;
  const halfH   = H / 2;
  const count   = full ? N : N + 1;

  const vPos    = [];
  const normals = [];
  const tris    = [];

  // Pré-calculer cos/sin pour chaque anneau
  const cosT = new Float32Array(count);
  const sinT = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const theta = full ? (i / N) * 2 * Math.PI : (i / N) * arcRad;
    cosT[i] = Math.cos(theta);
    sinT[i] = Math.sin(theta);
  }

  function addV(x, y, z, nx, ny, nz) {
    const idx = vPos.length / 3;
    vPos.push(x, y, z);
    normals.push(nx, ny, nz);
    return idx;
  }
  function addTri(a, b, c) { tris.push(a, b, c); }

  // ── Paroi latérale — normale radiale (cosT, 0, sinT) ────────────────
  const wallBot = new Int32Array(count);
  const wallTop = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    const nx = cosT[i], nz = sinT[i];
    wallBot[i] = addV(R * cosT[i], -halfH, R * sinT[i], nx, 0, nz);
    wallTop[i] = addV(R * cosT[i],  halfH, R * sinT[i], nx, 0, nz);
  }
  for (let i = 0; i < N; i++) {
    const i1 = full ? (i + 1) % N : i + 1;
    addTri(wallBot[i], wallTop[i],  wallTop[i1]);
    addTri(wallBot[i], wallTop[i1], wallBot[i1]);
  }

  // ── Cap bas — normale (0, −1, 0) ─────────────────────────────────────
  const cBot = addV(0, -halfH, 0, 0, -1, 0);
  const capBotRing = new Int32Array(count);
  for (let i = 0; i < count; i++)
    capBotRing[i] = addV(R * cosT[i], -halfH, R * sinT[i], 0, -1, 0);
  for (let i = 0; i < N; i++) {
    const i1 = full ? (i + 1) % N : i + 1;
    addTri(cBot, capBotRing[i], capBotRing[i1]);
  }

  // ── Cap haut — normale (0, +1, 0) ────────────────────────────────────
  const cTop = addV(0, halfH, 0, 0, 1, 0);
  const capTopRing = new Int32Array(count);
  for (let i = 0; i < count; i++)
    capTopRing[i] = addV(R * cosT[i], halfH, R * sinT[i], 0, 1, 0);
  for (let i = 0; i < N; i++) {
    const i1 = full ? (i + 1) % N : i + 1;
    addTri(cTop, capTopRing[i1], capTopRing[i]);
  }

  // ── Bouchons angulaires pour arc < 360° ─────────────────────────────
  // Normales analytiques vérifiées algébriquement :
  //   début (theta=0)   : (0,  0, -1)
  //   fin   (theta=arc) : (−sin arc, 0, cos arc)
  if (!full) {
    // Face début (theta = 0) — plan XY, normale vers −Z
    const s0B = addV(0, -halfH, 0,  0, 0, -1);
    const s0T = addV(0,  halfH, 0,  0, 0, -1);
    const s0t = addV(R, -halfH, 0,  0, 0, -1);
    const s0u = addV(R,  halfH, 0,  0, 0, -1);
    addTri(s0B, s0T, s0u);
    addTri(s0B, s0u, s0t);

    // Face fin (theta = arcRad) — normale (−sin arc, 0, cos arc)
    const fnx = -Math.sin(arcRad), fnz = Math.cos(arcRad);
    const s1B = addV(0,           -halfH, 0,             fnx, 0, fnz);
    const s1T = addV(0,            halfH, 0,             fnx, 0, fnz);
    const s1b = addV(R*cosT[N],  -halfH, R*sinT[N],      fnx, 0, fnz);
    const s1t = addV(R*cosT[N],   halfH, R*sinT[N],      fnx, 0, fnz);
    addTri(s1B, s1b, s1T);
    addTri(s1b, s1t, s1T);
  }

  return { vPos, normals, tris };
}

// ── Rebuild live (preview fantôme ou édition directe) ────────────
function _latheRebuild() {
  const R   = +document.getElementById('lt-sr').value;
  const H   = +document.getElementById('lt-sh').value;
  const arc = +document.getElementById('lt-sarc').value;
  const geo = _makeLatheGeo(R, H, _latheN_val, arc);
  const triCount = geo.tris.length / 3;
  const vtxCount = geo.vPos.length / 3;
  const vol = (Math.PI * R * R * H * (arc / 360)) / 1000;
  document.getElementById('lt-stats').textContent =
    `▲ ${triCount.toLocaleString('fr-FR')} triangles · ◎ ${vtxCount.toLocaleString('fr-FR')} vertices · Vol ≈ ${vol.toFixed(1)} cm³`;
  // Recentrage pour preview (base à Y=0) — normales inchangées (directionnelles)
  const vShifted = geo.vPos.map((v, i) => (i % 3 === 1) ? v + H/2 : v);
  _genLiveUpdateNorm({ vPos: vShifted, normals: geo.normals, tris: geo.tris });
}

// ── Preset boutons arc ───────────────────────────────────────────
function _latheArcPreset(v) {
  _latheArc_val = v;
  const sl  = document.getElementById('lt-sarc');
  const lbl = document.getElementById('lt-varc');
  if (sl)  sl.value = v;
  if (lbl) lbl.textContent = v + '°';
  _latheRebuild();
}

// ── Preset boutons N facettes ────────────────────────────────────
function _latheN(v) {
  _latheN_val = v;
  document.getElementById('lt-vn').textContent = v;
  document.querySelectorAll('#lathe-modal .vb-win .vb-btn[onclick^="_latheN"]').forEach(b => {
    b.classList.toggle('active', +b.textContent === v);
  });
  _latheRebuild();
}

// ── Ouverture / fermeture du dialog ─────────────────────────────
function showLatheDialog(obj) {
  const editMode = !!obj;
  if (editMode) _genEditBegin(obj);
  else _genEditObj = null;

  const p = editMode && obj.genParams ? obj.genParams
    : { R: 30, H: 40, N: 64, arc: 270 };

  document.getElementById('lt-sr').value    = p.R;
  document.getElementById('lt-vr').value = p.R;
  document.getElementById('lt-sh').value    = p.H;
  document.getElementById('lt-vh').value = p.H;
  document.getElementById('lt-sarc').value  = p.arc;
  document.getElementById('lt-varc').value = p.arc;

  _latheN_val   = p.N   || 64;
  _latheArc_val = p.arc || 270;

  document.getElementById('lt-vn').textContent = _latheN_val;
  document.querySelectorAll('#lathe-modal .vb-win .vb-btn[onclick^="_latheN"]').forEach(b => {
    b.classList.toggle('active', +b.textContent === _latheN_val);
  });

  _genDialogMode('lathe-modal', editMode, '⌀ Revolved Solid · Arc configurable', 'lathe-apply-btn');
  _latheRebuild();

  const _lel = document.getElementById('lathe-modal');
  _lel.style.left = Math.max(196, innerWidth  - 345 - 332) + 'px';
  _lel.style.top  = Math.max(34,  innerHeight - 440 - 32)  + 'px';
  _lel.classList.add('open');
}

function hideLatheDialog(cancel) {
  _previewDispose();
  if (cancel) _genEditCancel(); else _genEditApply();
  document.getElementById('lathe-modal').classList.remove('open');
}

// ── Validation et ajout en scène ─────────────────────────────────
function _latheToScene() {
  const R   = +document.getElementById('lt-sr').value;
  const H   = +document.getElementById('lt-sh').value;
  const arc = +document.getElementById('lt-sarc').value;

  if(!_numsOK(R,H,arc) || R<=0 || H<=0 || arc<=0){
    nasLog('ERROR','RevSolid.Gen: invalid values (R='+R+', H='+H+', arc='+arc+')');
    _nasAlert('⚠ RevSolid.Gen: check the numeric fields (empty, non-numeric or out-of-range value).');
    return;
  }

  // MODE ÉDITION — géo déjà live-updatée, on finalise
  if (_genEditObj) {
    _genEditObj.genParams = { R, H, N: _latheN_val, arc };
    nasLog('OK', 'RevSolid.Gen edited: ' + _genEditObj.name);
    _csgLog && _csgLog('✏ RevSolid.Gen edited → ' + _genEditObj.name);
    hideLatheDialog(false);
    return;
  }

  // MODE CRÉATION
  showSpinner('RevSolid.Gen', `R${R}·H${H}·arc${arc}°`);
  try {
    const { vPos, normals, tris } = _makeLatheGeo(R, H, _latheN_val, arc);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(vPos), 3));
    geo.setAttribute('normal',   new THREE.Float32BufferAttribute(new Float32Array(normals), 3));
    geo.setIndex(tris);
    // Base à Y=0 (convention NASSCAD) — translate n'affecte pas les normales
    geo.translate(0, H / 2, 0);
    geo.computeBoundingBox();

    // [REFACTOR V4.7.1] cf. tore-gen.js — bloc mutualisé dans _finalizeGenToScene (htm).
    _finalizeGenToScene({
      label: 'RevSolid.Gen', geo,
      name: (n) => `lathe_R${R}_H${H}_arc${arc}_${n}`,
      genType: 'lathe', genParams: { R, H, N: _latheN_val, arc },
      hideDialogFn: () => hideLatheDialog(false)
    });
  } catch (err) {
    hideSpinner();
    nasLog('ERROR', 'RevSolid.Gen : ' + err.message);
    _nasAlert('⚠ RevSolid.Gen : ' + err.message);
  }
}
// ══ Fin RevSolid.Gen ══════════════════════════════════════════════

// ══════════════════════════════════════════════════════════════════════════
// cylind-gen.js — module Cylind.Gen extrait du host NASSCAD
// Contrat de dépendances externes (vérifié par ESLint no-undef, pas deviné) :
// Ne pas renommer ces identifiants dans le host sans relancer le scan.
//
//   scene, objs, selObjs, objCnt, COL, PS, isHoleMode           — scene state
//   THREE                                                        — Three.js global
//   undoPush, updProps, updOList, updStats, nasLog, _nasAlert    — app-wide helpers
//   _findFreePos, _csgLog                                        — placement/log helpers
//   showSpinner, hideSpinner                                     — loading UI
//   _genEditBegin, _genEditApply, _genEditCancel, _genEditObj,
//   _genDialogMode, _genLiveUpdate, _previewDispose                — generic "Gen Edit Mode" infra
//                                                                    (lives elsewhere in the host file,
//                                                                    shared by every primitive dialog)
//
//   ⚠ PARTICULARITÉ : _cylSegs, _cylMode_val, _cylN_val (let, déclarées
//     ligne ~15859 du host original, PAS dans ce module) — même schéma que
//     CubeChanfrein.Gen : état déclaré en dehors du bloc de code, avant la
//     convention bannière.
//
//   ⚠ COUPLAGE INTER-MODULES : _slerp3 (function déclarée dans
//     cubechanfrein-gen.js) — interpolation sphérique partagée entre
//     _ccBuildBox (CubeChanfrein.Gen) et _ccBuildFrustum (ce module).
//     EXIGE que cubechanfrein-gen.js soit chargé AVANT cylind-gen.js
//     dans le HTML. Ne pas réordonner les <script src> sans recontrôler.
// ══════════════════════════════════════════════════════════════════════════
function showCylindDialog(obj){
  const editMode = !!obj;
  if(editMode) _genEditBegin(obj);
  else _genEditObj = null;

  const p = editMode && obj.genParams ? obj.genParams : {H:60,Rt:40,Rb:40,ct:5,cb:5,segs:6,mode:'bevel',N:32};
  document.getElementById('cy-sh').value  = p.H;   document.getElementById('cy-vh').value  = p.H;
  document.getElementById('cy-srt').value = p.Rt;  document.getElementById('cy-vrt').value = p.Rt;
  document.getElementById('cy-srb').value = p.Rb;  document.getElementById('cy-vrb').value = p.Rb;
  document.getElementById('cy-sct').value = p.ct;  document.getElementById('cy-vct').value = (+p.ct).toFixed(1);
  document.getElementById('cy-scb').value = p.cb;  document.getElementById('cy-vcb').value = (+p.cb).toFixed(1);
  _cylSegs = p.segs || 6; _cylMode_val = p.mode || 'bevel'; _cylN_val = p.N || 32;
  document.getElementById('cy-vs').textContent = _cylSegs;
  document.getElementById('cy-vn').textContent = _cylN_val;
  document.getElementById('cy-mbevel').classList.toggle('active', _cylMode_val==='bevel');
  document.getElementById('cy-mround').classList.toggle('active', _cylMode_val==='round');
  document.querySelectorAll('#cy-segbtns .vb-btn').forEach(b=>b.classList.toggle('active', +b.textContent===_cylSegs));
  document.querySelectorAll('#cylind-modal .vb-win .vb-btn[onclick^="_cylN"]').forEach(b=>{
    b.classList.toggle('active', +b.textContent===_cylN_val);
  });
  _genDialogMode('cylind-modal', editMode, '⌾ Truncated Cylinder · Double Chamfer', 'cylind-apply-btn');
  _cylRebuild();
  const _cel = document.getElementById('cylind-modal');
  _cel.style.left = Math.max(196, innerWidth - 345 - 332) + 'px';
  _cel.style.top  = Math.max(34,  innerHeight - 510 - 32) + 'px';
  _cel.classList.add('open');
}

function hideCylindDialog(cancel){
  _previewDispose();
  if(cancel) _genEditCancel(); else _genEditApply();
  document.getElementById('cylind-modal').classList.remove('open');
}

function _cylMode(m){
  _cylMode_val = m;
  document.getElementById('cy-mbevel').classList.toggle('active', m==='bevel');
  document.getElementById('cy-mround').classList.toggle('active', m==='round');
  _cylRebuild();
}

function _cylSeg(v){
  _cylSegs = v;
  document.getElementById('cy-vs').textContent = v;
  document.querySelectorAll('#cy-segbtns .vb-btn').forEach(b=>b.classList.remove('active'));
  [...document.querySelectorAll('#cy-segbtns .vb-btn')].find(b=>+b.textContent===v)?.classList.add('active');
  _cylRebuild();
}

function _cylN(v){
  _cylN_val = v;
  document.getElementById('cy-vn').textContent = v;
  document.querySelectorAll('#cylind-modal .vb-win .vb-btn[onclick^="_cylN"]').forEach(b=>{
    b.classList.toggle('active', +b.textContent===v);
  });
  _cylRebuild();
}

function _cylClamp(slId, dispId, Rend, halfH){
  const max = Math.min(Rend, halfH) * 0.9999;
  const sl  = document.getElementById(slId);
  if(+sl.max < max || +sl.max > max) sl.max = max.toFixed(1);
  if(+sl.value > max){ sl.value = max.toFixed(1); document.getElementById(dispId).textContent = max.toFixed(1); }
  return +sl.value;
}

function _cylRebuild(){
  const H  = +document.getElementById('cy-sh').value;
  const Rt = +document.getElementById('cy-srt').value;
  const Rb = +document.getElementById('cy-srb').value;
  const ct = _cylClamp('cy-sct','cy-vct', Rt, H/2);
  const cb = _cylClamp('cy-scb','cy-vcb', Rb, H/2);
  const mesh = _ccBuildFrustum(Rt, Rb, H, ct, cb, _cylN_val, _cylSegs, _cylMode_val);
  const triCount = mesh.tris.length/3;
  const vtxCount = mesh.vPos.length/3;
  const vol = (Math.PI/3)*H*(Rt**2+Rt*Rb+Rb**2)/1000;
  document.getElementById('cy-stats').textContent =
    `▲ ${triCount.toLocaleString('fr-FR')} triangles · ◎ ${vtxCount.toLocaleString('fr-FR')} vertices · Vol ≈ ${vol.toFixed(1)} cm³`;
  _genLiveUpdate(mesh);
}

function _cylindToScene(){
  const H  = +document.getElementById('cy-sh').value;
  const Rt = +document.getElementById('cy-srt').value;
  const Rb = +document.getElementById('cy-srb').value;
  const ct = _cylClamp('cy-sct','cy-vct', Rt, H/2);
  const cb = _cylClamp('cy-scb','cy-vcb', Rb, H/2);

  if(!_numsOK(H,Rt,Rb,ct,cb) || H<=0 || (Rt<=0 && Rb<=0)){
    nasLog('ERROR','Cylind.Gen: invalid values (H='+H+', Rt='+Rt+', Rb='+Rb+')');
    _nasAlert('⚠ Cylind.Gen: check the numeric fields (empty, non-numeric or out-of-range value).');
    return;
  }

  // ── MODE ÉDITION : géo déjà live-updatée par _genLiveUpdate → finaliser seulement ──
  if(_genEditObj){
    _genEditObj.genParams = {H,Rt,Rb,ct,cb,segs:_cylSegs,mode:_cylMode_val,N:_cylN_val};
    nasLog('OK','Cylind.Gen edited: '+_genEditObj.name);
    _csgLog && _csgLog('✏ Cylind.Gen edited → '+_genEditObj.name);
    hideCylindDialog(false);
    return;
  }

  // ── MODE CRÉATION ──
  showSpinner('Cylind.Gen', `Rt${Rt}·Rb${Rb}·H${H}`);
  try {
    const {vPos, tris} = _ccBuildFrustum(Rt, Rb, H, ct, cb, _cylN_val, _cylSegs, _cylMode_val);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(vPos), 3));
    geo.setIndex(tris);
    geo.computeVertexNormals();
    geo.computeBoundingBox();

    // [REFACTOR V4.7.1] cf. tore-gen.js — bloc mutualisé dans _finalizeGenToScene (htm).
    const modeName = _cylMode_val==='bevel' ? 'bvl' : 'rnd';
    _finalizeGenToScene({
      label: 'Cylind.Gen', geo,
      name: (n) => `cylind_${modeName}_Rt${Rt}_Rb${Rb}_H${H}_${n}`,
      genType: 'cylind', genParams: {H,Rt,Rb,ct,cb,segs:_cylSegs,mode:_cylMode_val,N:_cylN_val},
      hideDialogFn: () => hideCylindDialog(false)
    });
  } catch(err) {
    hideSpinner();
    nasLog('ERROR', 'Cylind.Gen : ' + err.message);
    _nasAlert('⚠ Cylind.Gen : ' + err.message);
  }
}

// ── Algorithme buildFrustum (Cylind.Gen) — watertight manifold ───────────
function _ccBuildFrustum(Rt, Rb, H, ct, cb, N, S, mode) {
  const hh = H / 2;
  const arcSteps = (mode === 'round') ? Math.max(1, Math.round(S)) : 1;

  const PREC = 1e5;
  const pool = new Map();
  const vPos = [];

  function V(x,y,z){
    const ix=Math.round(x*PREC),iy=Math.round(y*PREC),iz=Math.round(z*PREC);
    const k=`${ix}|${iy}|${iz}`;
    let i=pool.get(k);
    if(i===undefined){i=vPos.length/3;vPos.push(ix/PREC,iy/PREC,iz/PREC);pool.set(k,i);}
    return i;
  }
  const tris=[];
  function emitQ(a,b,c,d){tris.push(a,b,c,a,c,d);}
  function emitT(a,b,c){tris.push(a,b,c);}

  function chamferPt(theta,t,sy,R,c){
    const nA=[Math.cos(theta),0,Math.sin(theta)];
    const nB=[0,sy,0];
    const n=(mode==='round')?_slerp3(nA,nB,t):(t<0.5?nA:nB);
    return[(R-c)*Math.cos(theta)+c*n[0], sy*(hh-c)+c*n[1], (R-c)*Math.sin(theta)+c*n[2]];
  }

  const yTop= hh-ct;
  const yBot=-hh+cb;

  // 1. Lateral frustum
  for(let i=0;i<N;i++){
    const th0=(i/N)*2*Math.PI, th1=((i+1)/N)*2*Math.PI;
    const P00=V(Rb*Math.cos(th0),yBot,Rb*Math.sin(th0));
    const P01=V(Rt*Math.cos(th0),yTop,Rt*Math.sin(th0));
    const P11=V(Rt*Math.cos(th1),yTop,Rt*Math.sin(th1));
    const P10=V(Rb*Math.cos(th1),yBot,Rb*Math.sin(th1));
    emitQ(P00,P01,P11,P10);
  }

  // Top
  if(ct<1e-9){
    const ctr=V(0,hh,0);
    for(let i=0;i<N;i++){
      const th0=(i/N)*2*Math.PI,th1=((i+1)/N)*2*Math.PI;
      emitT(ctr,V(Rt*Math.cos(th1),hh,Rt*Math.sin(th1)),V(Rt*Math.cos(th0),hh,Rt*Math.sin(th0)));
    }
  } else {
    for(let i=0;i<N;i++){
      const th0=(i/N)*2*Math.PI,th1=((i+1)/N)*2*Math.PI;
      for(let j=0;j<arcSteps;j++){
        const t0=j/arcSteps,t1=(j+1)/arcSteps;
        const P00=V(...chamferPt(th0,t0,+1,Rt,ct));
        const P01=V(...chamferPt(th0,t1,+1,Rt,ct));
        const P10=V(...chamferPt(th1,t0,+1,Rt,ct));
        const P11=V(...chamferPt(th1,t1,+1,Rt,ct));
        emitQ(P00,P01,P11,P10);
      }
    }
    const ctr=V(0,hh,0);
    for(let i=0;i<N;i++){
      const th0=(i/N)*2*Math.PI,th1=((i+1)/N)*2*Math.PI;
      emitT(ctr,V((Rt-ct)*Math.cos(th1),hh,(Rt-ct)*Math.sin(th1)),
                V((Rt-ct)*Math.cos(th0),hh,(Rt-ct)*Math.sin(th0)));
    }
  }

  // Bottom
  if(cb<1e-9){
    const ctr=V(0,-hh,0);
    for(let i=0;i<N;i++){
      const th0=(i/N)*2*Math.PI,th1=((i+1)/N)*2*Math.PI;
      emitT(ctr,V(Rb*Math.cos(th0),-hh,Rb*Math.sin(th0)),V(Rb*Math.cos(th1),-hh,Rb*Math.sin(th1)));
    }
  } else {
    for(let i=0;i<N;i++){
      const th0=(i/N)*2*Math.PI,th1=((i+1)/N)*2*Math.PI;
      for(let j=0;j<arcSteps;j++){
        const t0=j/arcSteps,t1=(j+1)/arcSteps;
        const P00=V(...chamferPt(th0,t0,-1,Rb,cb));
        const P01=V(...chamferPt(th0,t1,-1,Rb,cb));
        const P10=V(...chamferPt(th1,t0,-1,Rb,cb));
        const P11=V(...chamferPt(th1,t1,-1,Rb,cb));
        emitQ(P00,P10,P11,P01); // reversed winding
      }
    }
    const ctr=V(0,-hh,0);
    for(let i=0;i<N;i++){
      const th0=(i/N)*2*Math.PI,th1=((i+1)/N)*2*Math.PI;
      emitT(ctr,V((Rb-cb)*Math.cos(th0),-hh,(Rb-cb)*Math.sin(th0)),
                V((Rb-cb)*Math.cos(th1),-hh,(Rb-cb)*Math.sin(th1)));
    }
  }

  return {vPos:new Float32Array(vPos), tris};
}

// (backdrop-click supprimé — dialog devient fenêtre flottante draggable)

// ══════════════════════════════════════════════════════════════════════════
// tore-gen.js — module Tore.Gen extrait du host NASSCAD
// Contrat de dépendances externes (vérifié par ESLint no-undef, pas deviné) :
// Ne pas renommer ces identifiants dans le host sans relancer le scan.
//
//   scene, objs, selObjs, objCnt, COL, PS, isHoleMode           — scene state
//   THREE                                                        — Three.js global
//   undoPush, updProps, updOList, updStats, nasLog, _nasAlert    — app-wide helpers
//   _findFreePos, _csgLog                                        — placement/log helpers
//   showSpinner, hideSpinner                                     — loading UI
//   _genEditBegin, _genEditApply, _genEditCancel, _genEditObj,
//   _genDialogMode, _genLiveUpdate, _previewDispose                — generic "Gen Edit Mode" infra
//                                                                    (lives elsewhere in the host file,
//                                                                    shared by every primitive dialog)
// ══════════════════════════════════════════════════════════════════════════
// ── TORE.GEN — Tore Ultra-HD intégré ─────────────────────────────────────
// Algorithme watertight manifold — NassLab 2026 (AGPL-3.0-only)
// Topologie torique périodique : pas de couture, maillage fermé garanti.
// ─────────────────────────────────────────────────────────────────────────

function showToreDialog(obj){
  const editMode = !!obj;
  if(editMode) _genEditBegin(obj);
  else _genEditObj = null;

  const p = editMode && obj.genParams ? obj.genParams : {R:34,r:5.3,N:64,M:32};
  document.getElementById('tore-sr').value = p.R;
  document.getElementById('tore-st').value = p.r;
  document.getElementById('tore-sn').value = p.N;
  document.getElementById('tore-sm').value = p.M;
  document.getElementById('tore-vr').value = (+p.R).toFixed(1);
  document.getElementById('tore-vt').value = (+p.r).toFixed(1);
  document.getElementById('tore-vn').value = p.N;
  document.getElementById('tore-vm').value = p.M;
  _genDialogMode('tore-modal', editMode, '◎ Torus Ultra-HD', 'tore-apply-btn');
  _toreRebuild();
  const _tel = document.getElementById('tore-modal');
  _tel.style.left = Math.max(196, innerWidth - 355 - 332) + 'px';
  _tel.style.top  = Math.max(34,  innerHeight - 310 - 32) + 'px';
  _tel.classList.add('open');
}

function hideToreDialog(cancel){
  _previewDispose();
  if(cancel) _genEditCancel(); else _genEditApply();
  document.getElementById('tore-modal').classList.remove('open');
}

function _toreRebuild(){
  const R = +document.getElementById('tore-sr').value;
  let   r = +document.getElementById('tore-st').value;
  const N = +document.getElementById('tore-sn').value;
  const M = +document.getElementById('tore-sm').value;
  if(r >= R){
    const rClamped = (R * 0.9999).toFixed(1);
    document.getElementById('tore-st').value = rClamped;
    document.getElementById('tore-vt').value = rClamped;
    r = +rClamped;
  }
  const triCount = N * M * 2;
  const vtxCount = N * M;
  const vol = (2 * Math.PI * Math.PI * R * r * r / 1000).toFixed(1);
  document.getElementById('tore-stats').textContent =
    '\u25b2 ' + triCount.toLocaleString('fr-FR') + ' triangles \u00b7 \u25ce ' + vtxCount.toLocaleString('fr-FR') + ' vertices \u00b7 Vol \u2248 ' + vol + ' cm\u00b3';
  _genLiveUpdate(_toreBuild(R, r, N, M));
}

function _toreToScene(){
  const R = +document.getElementById('tore-sr').value;
  let   r = +document.getElementById('tore-st').value;
  const N = +document.getElementById('tore-sn').value;
  const M = +document.getElementById('tore-sm').value;
  if(r >= R) r = R * 0.9999;

  if(!_numsOK(R,r,N,M) || R<=0 || r<=0 || N<3 || M<3){
    nasLog('ERROR','Tore.Gen: invalid values (R='+R+', r='+r+', N='+N+', M='+M+')');
    _nasAlert('⚠ Tore.Gen: check the numeric fields (empty, non-numeric or out-of-range value).');
    return;
  }

  // ── MODE ÉDITION : géo déjà live-updatée par _genLiveUpdate → finaliser seulement ──
  if(_genEditObj){
    _genEditObj.genParams = {R,r,N,M};
    nasLog('OK','Tore.Gen edited: '+_genEditObj.name);
    _csgLog && _csgLog('✏ Tore.Gen edited → '+_genEditObj.name);
    hideToreDialog(false);
    return;
  }

  // ── MODE CRÉATION ──
  showSpinner('Tore.Gen', 'R'+R+'.r'+r.toFixed(1)+'.N'+N+'.M'+M);
  try {
    const {vPos, tris} = _toreBuild(R, r, N, M);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(vPos), 3));
    geo.setIndex(tris);
    geo.computeVertexNormals();
    geo.computeBoundingBox();

    // [REFACTOR V4.7.1] Bloc undoPush\u2192placement\u2192objs.push\u2192logs\u2192hideDialog
    // mutualis\u00e9 dans _finalizeGenToScene (htm, cf. commentaire l\u00e0-bas) \u2014 9
    // g\u00e9n\u00e9rateurs copiaient ce m\u00eame bloc quasi \u00e0 l'identique.
    _finalizeGenToScene({
      label: 'Tore.Gen', geo,
      name: (n) => 'tore_R'+R+'_r'+r.toFixed(1)+'_N'+N+'_M'+M+'_'+n,
      genType: 'tore', genParams: {R,r,N,M},
      hideDialogFn: () => hideToreDialog(false)
    });
  } catch(err) {
    hideSpinner();
    nasLog('ERROR', 'Tore.Gen : ' + err.message);
    _nasAlert('⚠ Tore.Gen : ' + err.message);
  }
}

// ── _toreBuild — watertight manifold ─────────────────────────────────────
// Topologie périodique i∈[0,N), j∈[0,M) — tous les quads partagent leurs arêtes
// → surface fermée, 0 bord, Euler = 0 → Manifold OK pour Manifold WASM
// Axe Y haut : tore couché dans le plan XZ
function _toreBuild(R, r, N, M){
  const TWO_PI = 2 * Math.PI;
  const PREC   = 1e5;
  const pool   = new Map();
  const vPos   = [];

  function V(x, y, z){
    const ix = Math.round(x * PREC);
    const iy = Math.round(y * PREC);
    const iz = Math.round(z * PREC);
    const k  = ix + '|' + iy + '|' + iz;
    let   vi = pool.get(k);
    if(vi === undefined){
      vi = vPos.length / 3;
      vPos.push(ix / PREC, iy / PREC, iz / PREC);
      pool.set(k, vi);
    }
    return vi;
  }

  // Précalcul angles
  const cosT = new Float64Array(N);
  const sinT = new Float64Array(N);
  const cosP = new Float64Array(M);
  const sinP = new Float64Array(M);
  for(let i = 0; i < N; i++){ const a=(TWO_PI*i)/N; cosT[i]=Math.cos(a); sinT[i]=Math.sin(a); }
  for(let j = 0; j < M; j++){ const a=(TWO_PI*j)/M; cosP[j]=Math.cos(a); sinP[j]=Math.sin(a); }

  // Grille d'indices
  const gi = new Int32Array(N * M);
  for(let i = 0; i < N; i++){
    for(let j = 0; j < M; j++){
      const rho = R + r * cosP[j];
      gi[i * M + j] = V(rho * cosT[i], r * sinP[j], rho * sinT[i]);
    }
  }

  // Triangulation quads → triangles (CCW extérieur)
  const tris = [];
  for(let i = 0; i < N; i++){
    const i1 = (i + 1) % N;
    for(let j = 0; j < M; j++){
      const j1 = (j + 1) % M;
      const a  = gi[ i * M + j ];
      const b  = gi[i1 * M + j ];
      const c  = gi[i1 * M + j1];
      const d  = gi[ i * M + j1];
      // FIX winding : (a,b,c) donne normales entrantes car (b-a)×(c-a) pointe vers l'intérieur
      // du tore. Inversion → (a,c,b) + (a,d,c) = normales sortantes CCW pour Manifold WASM
      tris.push(a, c, b,  a, d, c);
    }
  }
  return { vPos, tris };
}
// ── Fin Tore.Gen ──────────────────────────────────────────────────────────

// ══════════════════════════════════════════════════════════════════════════
// pipe-gen.js — module Pipe.Gen extrait du host NASSCAD
// Contrat de dépendances externes (vérifié par ESLint no-undef, pas deviné) :
// Ne pas renommer ces identifiants dans le host sans relancer le scan.
//
//   scene, objs, selObjs, objCnt, COL, PS, isHoleMode           — scene state
//   THREE                                                        — Three.js global
//   undoPush, updProps, updOList, updStats, nasLog, _nasAlert    — app-wide helpers
//   _findFreePos, _csgLog                                        — placement/log helpers
//   showSpinner, hideSpinner                                     — loading UI
//   _genEditBegin, _genEditApply, _genEditCancel, _genEditObj,
//   _genDialogMode, _genLiveUpdate, _previewDispose                — generic "Gen Edit Mode" infra
//                                                                    (lives elsewhere in the host file,
//                                                                    shared by every primitive dialog)
// ══════════════════════════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════════════════════════
// PIPE.GEN — Tuyau creux CatmullRom watertight — NassLab 2026 (AGPL-3.0-only)
// Algo Pipe_Gen préservé intégralement : Shape+hole extrudée sur CatmullRomCurve3
// toNonIndexed() appliqué avant insertion → Manifold WASM compatible
// ═══════════════════════════════════════════════════════════════════════════

function showPipeDialog(obj){
  const editMode = !!obj;
  if(editMode) _genEditBegin(obj);
  else _genEditObj = null;

  const defs = editMode && obj.genParams ? {
    're':obj.genParams.re,'ep':obj.genParams.ep,'rb':obj.genParams.rb,
    'sc':obj.genParams.sc,'sr':obj.genParams.sr,
    'l1':obj.genParams.l1,'v1y':obj.genParams.v1y,'v1z':obj.genParams.v1z,
    'l2':obj.genParams.l2,'v2y':obj.genParams.v2y,'v2z':obj.genParams.v2z,
    'l3':obj.genParams.l3
  } : {'re':5,'ep':1.2,'rb':12,'sc':40,'sr':16,'l1':30,'v1y':90,'v1z':0,'l2':20,'v2y':0,'v2z':45,'l3':30};

  for(const [k,v] of Object.entries(defs)){
    const el = document.getElementById('pipe-'+k);
    if(el) el.value = v;
  }
  document.getElementById('pipe-vre').value  = (+defs.re).toFixed(1);
  document.getElementById('pipe-vep').value  = (+defs.ep).toFixed(1);
  document.getElementById('pipe-vrb').value  = (+defs.rb).toFixed(1);
  document.getElementById('pipe-vsc').value  = defs.sc;
  document.getElementById('pipe-vsr').value  = defs.sr;
  document.getElementById('pipe-vl1').value  = defs.l1;
  document.getElementById('pipe-vv1y').value = defs.v1y;
  document.getElementById('pipe-vv1z').value = defs.v1z;
  document.getElementById('pipe-vl2').value  = defs.l2;
  document.getElementById('pipe-vv2y').value = defs.v2y;
  document.getElementById('pipe-vv2z').value = defs.v2z;
  document.getElementById('pipe-vl3').value  = defs.l3;
  _genDialogMode('pipe-modal', editMode, '⌁ Pipe.Gen', 'pipe-apply-btn');
  _pipeRebuild();
  const el = document.getElementById('pipe-modal');
  el.style.left = Math.max(196, innerWidth - 365 - 332) + 'px';
  el.style.top  = Math.max(34,  innerHeight - 490 - 32) + 'px';
  el.classList.add('open');
}

function hidePipeDialog(cancel){
  _previewDispose();
  if(cancel) _genEditCancel(); else _genEditApply();
  document.getElementById('pipe-modal').classList.remove('open');
}

function _getPipeParams(){
  return {
    rayonExterieur:   +document.getElementById('pipe-re').value,
    epaisseurMur:     +document.getElementById('pipe-ep').value,
    rayonCintrage:    +document.getElementById('pipe-rb').value,
    resolutionCurve:  +document.getElementById('pipe-sc').value,
    resolutionRadial: +document.getElementById('pipe-sr').value,
    longueur1:        +document.getElementById('pipe-l1').value,
    angleVirage1Y:    +document.getElementById('pipe-v1y').value,
    angleVirage1Z:    +document.getElementById('pipe-v1z').value,
    longueur2:        +document.getElementById('pipe-l2').value,
    angleVirage2Y:    +document.getElementById('pipe-v2y').value,
    angleVirage2Z:    +document.getElementById('pipe-v2z').value,
    longueur3:        +document.getElementById('pipe-l3').value
  };
}

// ── _pipeBuild — Bishop frame + arcs circulaires tangents — Gemini/NassLab 2026
// Segments droits + arcs circulaires de rayon R_bend aux coudes (cintreuse réelle).
// Repère de Bishop (parallel transport) : zéro vrillage de la section le long du chemin.
// Caps bouchés aux deux extrémités → watertight manifold.
// Retourne {vPos, tris} — même contrat que _toreBuild.
function _pipeBuild(p){
  const R_ext  = p.rayonExterieur;
  const t_wall = Math.min(p.epaisseurMur, R_ext - 0.1);
  const R_int  = R_ext - t_wall;
  const R_bend = Math.max(R_ext + 0.1, p.rayonCintrage);
  const resA   = Math.max(4,  Math.floor(p.resolutionCurve));
  const nR     = Math.max(6,  Math.floor(p.resolutionRadial));

  // ── 1. Chemin : segments droits + arcs circulaires tangents ──────────────
  const pts = [new THREE.Vector3(0,0,0)];
  let curPos = new THREE.Vector3(0,0,0);
  let curDir = new THREE.Vector3(1,0,0);

  const addSegmentAndBend = (L, ay, az) => {
    const end = curPos.clone().add(curDir.clone().multiplyScalar(L));
    pts.push(end.clone());
    curPos.copy(end);
    const m = new THREE.Matrix4().makeRotationFromEuler(
      new THREE.Euler(0, THREE.MathUtils.degToRad(ay), THREE.MathUtils.degToRad(az), 'YXZ')
    );
    const nextDir = curDir.clone().applyMatrix4(m).normalize();
    const axis = new THREE.Vector3().crossVectors(curDir, nextDir);
    if(axis.length() > 0.001){
      axis.normalize();
      const angle = Math.acos(Math.min(1, Math.max(-1, curDir.dot(nextDir))));
      for(let i = 1; i <= resA; i++){
        const ratio = i / resA;
        const stepDir = curDir.clone().applyAxisAngle(axis, ratio * angle);
        curPos.add(stepDir.clone().multiplyScalar((angle * R_bend) / resA));
        pts.push(curPos.clone());
      }
      curDir.copy(nextDir);
    }
  };

  addSegmentAndBend(p.longueur1, p.angleVirage1Y, p.angleVirage1Z);
  addSegmentAndBend(p.longueur2, p.angleVirage2Y, p.angleVirage2Z);
  pts.push(curPos.clone().add(curDir.clone().multiplyScalar(p.longueur3)));

  // ── 2. Repères de Bishop (parallel transport) — zéro vrillage ────────────
  const frames = [];
  let T = new THREE.Vector3().subVectors(pts[1], pts[0]).normalize();
  const initVec = Math.abs(T.y) < 0.9 ? new THREE.Vector3(0,1,0) : new THREE.Vector3(1,0,0);
  let N = new THREE.Vector3().crossVectors(T, initVec).normalize();
  let B = new THREE.Vector3().crossVectors(T, N).normalize();
  frames.push({t:T.clone(), n:N.clone(), b:B.clone()});

  for(let i = 1; i < pts.length; i++){
    const T0 = frames[i-1].t;
    const T1 = (i < pts.length-1)
      ? new THREE.Vector3().subVectors(pts[i+1], pts[i]).normalize()
      : T0.clone();
    const ax2 = new THREE.Vector3().crossVectors(T0, T1);
    if(ax2.length() > 0.0001){
      ax2.normalize();
      N.applyAxisAngle(ax2, Math.acos(Math.min(1, Math.max(-1, T0.dot(T1)))));
    }
    B.crossVectors(T1, N).normalize();
    frames.push({t:T1.clone(), n:N.clone(), b:B.clone()});
  }

  // ── 3. Sommets — paroi ext + paroi int ────────────────────────────────────
  const vertices = [];
  const indices  = [];

  pts.forEach((pt, i) => {
    const f = frames[i];
    for(let j = 0; j < nR; j++){
      const a = (j/nR)*Math.PI*2, c = Math.cos(a), s = Math.sin(a);
      vertices.push(
        pt.x + f.n.x*c*R_ext + f.b.x*s*R_ext,
        pt.y + f.n.y*c*R_ext + f.b.y*s*R_ext,
        pt.z + f.n.z*c*R_ext + f.b.z*s*R_ext
      );
    }
    for(let j = 0; j < nR; j++){
      const a = (j/nR)*Math.PI*2, c = Math.cos(a), s = Math.sin(a);
      vertices.push(
        pt.x + f.n.x*c*R_int + f.b.x*s*R_int,
        pt.y + f.n.y*c*R_int + f.b.y*s*R_int,
        pt.z + f.n.z*c*R_int + f.b.z*s*R_int
      );
    }
  });

  // ── 4. Quads parois + caps ────────────────────────────────────────────────
  const stride = nR * 2;
  for(let i = 0; i < pts.length-1; i++){
    const curr = i*stride, next = (i+1)*stride;
    for(let j = 0; j < nR; j++){
      const nj = (j+1)%nR;
      indices.push(curr+j, next+j, next+nj,   curr+j, next+nj, curr+nj);       // ext CCW
      indices.push(curr+nR+j, next+nR+nj, next+nR+j,  curr+nR+j, curr+nR+nj, next+nR+nj); // int
    }
  }
  const buildCap = (ptIdx, isStart) => {
    const off = ptIdx * stride;
    for(let j = 0; j < nR; j++){
      const nj = (j+1)%nR;
      if(isStart) indices.push(off+j, off+nR+nj, off+nR+j,   off+j, off+nj, off+nR+nj);
      else        indices.push(off+j, off+nR+j,  off+nR+nj,  off+j, off+nR+nj, off+nj);
    }
  };
  buildCap(0, true);
  buildCap(pts.length-1, false);

  // [FIX 28/09 — audit] Le repère (N, B = T×N) fait tourner les anneaux de sorte
  // que TOUS les triangles ci-dessus regardent vers l'intérieur : le tuyau sortait
  // retourné (volume signé négatif, ex. −3195 mm³ avec les réglages par défaut),
  // masqué à l'écran par le DoubleSide mais faux à l'export STL et en booléen
  // (union tuyau ∪ cube = −2195 mm³). On inverse le sens de chaque triangle :
  // étanchéité inchangée, volume positif.
  for(let k = 0; k < indices.length; k += 3){ const t = indices[k+1]; indices[k+1] = indices[k+2]; indices[k+2] = t; }

  return { vPos: Array.from(vertices), tris: Array.from(indices) };
}

function _pipeRebuild(){
  const p = _getPipeParams();
  try{
    const {vPos, tris} = _pipeBuild(p);
    const triCount = tris.length / 3;
    const vtxCount = vPos.length / 3;
    document.getElementById('pipe-stats').textContent =
      '\u25b2 '+triCount.toLocaleString('fr-FR')+' tri \u00b7 \u25ce '+vtxCount.toLocaleString('fr-FR')+' vtx \u00b7 \u00d8ext '+(p.rayonExterieur*2)+' mm';
    _genLiveUpdate({vPos, tris});
  } catch(err){
    document.getElementById('pipe-stats').textContent = '\u26a0 '+err.message;
  }
}

function _pipeToScene(){
  const p = _getPipeParams();
  const tag = 'pipe_Re'+p.rayonExterieur+'_e'+p.epaisseurMur+'_L'+p.longueur1+'+'+p.longueur2+'+'+p.longueur3;

  if(!_numsOK(...Object.values(p)) || p.rayonExterieur<=0 || p.epaisseurMur<=0){
    nasLog('ERROR','Pipe.Gen: invalid values');
    _nasAlert('⚠ Pipe.Gen: check the numeric fields (empty, non-numeric or out-of-range value).');
    return;
  }

  // ── MODE ÉDITION : géo déjà live-updatée par _genLiveUpdate → finaliser seulement ──
  if(_genEditObj){
    _genEditObj.genParams = {re:p.rayonExterieur,ep:p.epaisseurMur,rb:p.rayonCintrage,
      sc:p.resolutionCurve,sr:p.resolutionRadial,
      l1:p.longueur1,v1y:p.angleVirage1Y,v1z:p.angleVirage1Z,
      l2:p.longueur2,v2y:p.angleVirage2Y,v2z:p.angleVirage2Z,l3:p.longueur3};
    nasLog('OK','Pipe.Gen edited: '+_genEditObj.name);
    _csgLog && _csgLog('✏ Pipe.Gen edited → '+_genEditObj.name);
    hidePipeDialog(false);
    return;
  }

  // ── MODE CRÉATION ──
  showSpinner('Pipe.Gen', tag);
  try{
    const {vPos, tris} = _pipeBuild(p);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(vPos), 3));
    geo.setIndex(tris);
    geo.computeVertexNormals();
    geo.computeBoundingBox();

    // [REFACTOR V4.7.1] cf. tore-gen.js \u2014 bloc mutualis\u00e9 dans _finalizeGenToScene (htm).
    const _pp = _getPipeParams();
    _finalizeGenToScene({
      label: 'Pipe.Gen', geo,
      name: (n) => tag+'_'+n,
      genType: 'pipe', genParams: {re:_pp.rayonExterieur,ep:_pp.epaisseurMur,rb:_pp.rayonCintrage,
        sc:_pp.resolutionCurve,sr:_pp.resolutionRadial,
        l1:_pp.longueur1,v1y:_pp.angleVirage1Y,v1z:_pp.angleVirage1Z,
        l2:_pp.longueur2,v2y:_pp.angleVirage2Y,v2z:_pp.angleVirage2Z,l3:_pp.longueur3},
      hideDialogFn: () => hidePipeDialog(false)
    });
  } catch(err){
    hideSpinner();
    nasLog('ERROR','Pipe.Gen : '+err.message);
    _nasAlert('\u26a0 Pipe.Gen : '+err.message);
  }
}
// ── Fin Pipe.Gen ──────────────────────────────────────────────────────────

// ══════════════════════════════════════════════════════════════════════════
// gear-gen.js — module Gear.Gen extrait du host NASSCAD
// Contrat de dépendances externes (vérifié par ESLint no-undef, pas deviné) :
//   [01/09] +3 pour le mode Pair : _numsOK, _invalidateBbox, _finalizeGenToScene
// Ne pas renommer ces identifiants dans le host sans relancer le scan.
//
//   scene, objs, selObjs, objCnt, COL, PS, isHoleMode           — scene state
//   THREE                                                        — Three.js global
//   undoPush, updProps, updOList, updStats, nasLog, _nasAlert    — app-wide helpers
//   _findFreePos, _csgLog                                        — placement/log helpers
//   showSpinner, hideSpinner                                     — loading UI
//   _genEditBegin, _genEditApply, _genEditCancel, _genEditObj,
//   _genDialogMode, _genLiveUpdate, _previewDispose                — generic "Gen Edit Mode" infra
//                                                                    (lives elsewhere in the host file,
//                                                                    shared by every primitive dialog)
// ══════════════════════════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════════════════════════
// GEAR.GEN — Engrenages involute ISO + Poulies watertight — NassLab 2026
// Engrenage : développante de cercle (ISO 53, α=20°), module standard
//   ra=rp+m, rf=rp-1.25m, rb=rp·cos(α) — droit/hélicoïdal/chevrons
// Poulie V   : lathe manuel + caps annulaires → watertight garanti
// Poulie T   : ExtrudeGeometry crantée → toNonIndexed
// Brique Gemini corrigée (profil triangulaire → involute, LatheGeo → caps)
// ═══════════════════════════════════════════════════════════════════════════

let _gearMode   = 'gear';
let _gearModVal = 2; // module courant (mm)
const _GEAR_MODS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8];
// [01/09] Rapports rapides du mode Pair. Ce ne sont que des raccourcis de
// saisie : le parametre reel reste z2 (entier), le rapport en est deduit.
const _GEAR_RATIOS = [1, 1.5, 2, 2.5, 3, 4, 5];

function showGearDialog(obj){
  const editMode = !!obj;
  if(editMode) _genEditBegin(obj);
  else _genEditObj = null;

  // Créer les boutons de module si pas encore fait
  const row = document.getElementById('gear-modbtn-row');
  if(!row.children.length){
    _GEAR_MODS.forEach(m => {
      const b = document.createElement('button');
      b.className = 'vb-btn';
      b.textContent = m;
      b.style.cssText = 'font-size:11px;padding:2px 6px;min-width:32px;';
      b.onclick = () => { _gearModVal = m; _gearModBtnActive(); _gearRebuild(); };
      row.appendChild(b);
    });
  }
  _gearRatioBtns();
  const p = editMode && obj.genParams ? obj.genParams : null;
  if(p){
    _gearModVal = p.gearModule || 2;
    _gearModeSwitch(p.gearMode || 'gear');
    document.getElementById('gear-gtype').value = p.gearType || 'spur';
    document.getElementById('gear-teeth').value = p.gearTeeth || 24;
    document.getElementById('gear-vteeth').value = p.gearTeeth || 24;
    document.getElementById('gear-h').value = p.gearHeight || 20;
    document.getElementById('gear-vh').value = p.gearHeight || 20;
    document.getElementById('gear-hr').value = p.gearHoleR || 6;
    document.getElementById('gear-vhr').value = (+( p.gearHoleR||6)).toFixed(1);
    document.getElementById('gear-tw').value = p.gearTwist || 20;
    document.getElementById('gear-vtw').value = p.gearTwist || 20;
    document.getElementById('gear-res').value = p.gearRes || 96;
    document.getElementById('gear-vres').value = p.gearRes || 96;
    document.getElementById('gear-bl').value  = p.gearBacklash || 0;
    document.getElementById('gear-vbl').value = (+(p.gearBacklash || 0)).toFixed(2);
    // Le mode Pair fabrique DEUX objets : il n'a pas de sens en edition, ou
    // l'on ne modifie que l'objet deja selectionne. Toujours decoche ici.
    document.getElementById('gear-pair').checked = false;
    document.getElementById('gear-z2').value  = p.gearTeeth2 || (p.gearTeeth || 24) * 2;
    document.getElementById('gear-vz2').value = p.gearTeeth2 || (p.gearTeeth || 24) * 2;
    if(p.gearMode==='pulley'){
      document.getElementById('gear-pty').value = p.pulleyType || 'v';
      document.getElementById('gear-pdext').value = (p.pulleyDExtR||40)*2;
      document.getElementById('gear-vpdext').value = (p.pulleyDExtR||40)*2;
      document.getElementById('gear-ph').value = p.pulleyH || 20;
      document.getElementById('gear-vph').value = p.pulleyH || 20;
      document.getElementById('gear-phr').value = p.pulleyHoleR || 8;
      document.getElementById('gear-vphr').value = (+( p.pulleyHoleR||8)).toFixed(1);
      if(p.pulleyType==='v'){
        document.getElementById('gear-gd').value = p.grooveDepth || 8;
        document.getElementById('gear-vgd').value = (+( p.grooveDepth||8)).toFixed(1);
        document.getElementById('gear-gw').value = p.grooveWidth || 12;
        document.getElementById('gear-vgw').value = (+( p.grooveWidth||12)).toFixed(1);
      }
      _gearPulleyRow();
    }
    _gearTwistRow();
  } else {
    _gearModeSwitch('gear');
    document.getElementById('gear-teeth').value = 24;
    document.getElementById('gear-vteeth').value = '24';
    document.getElementById('gear-h').value = 20;
    document.getElementById('gear-vh').value = '20';
    document.getElementById('gear-hr').value = 6;
    document.getElementById('gear-vhr').value = '6.0';
    document.getElementById('gear-tw').value = 20;
    document.getElementById('gear-vtw').value = '20';
    document.getElementById('gear-res').value = 96;
    document.getElementById('gear-vres').value = '96';
    document.getElementById('gear-bl').value = 0;
    document.getElementById('gear-vbl').value = '0.00';
    document.getElementById('gear-pair').checked = false;
    document.getElementById('gear-z2').value = 48;
    document.getElementById('gear-vz2').value = '48';
  }
  _gearPairRow(editMode);
  _gearModBtnActive();
  _genDialogMode('gear-modal', editMode, '⚙ Gear.Gen / Pulley.Gen', 'gear-apply-btn');
  _gearRebuild();
  const el = document.getElementById('gear-modal');
  // Open below Objects, near the upper-right of the canvas.
  el.style.left = Math.max(16, innerWidth - 636) + 'px';
  el.style.top = '235px';
  el.style.right = el.style.bottom = 'auto';
  el.classList.add('open');
  _gearKeepVisible();
}

function _gearKeepVisible(){
  const el = document.getElementById('gear-modal');
  if(!el?.classList.contains('open')) return;
  const r = el.getBoundingClientRect();
  const left = Math.max(16, Math.min(r.left, innerWidth - r.width - 16));
  const top = Math.max(34, Math.min(r.top, innerHeight - r.height - 32));
  el.style.left = left + 'px';
  el.style.top = top + 'px';
  el.style.right = el.style.bottom = 'auto';
}
window.addEventListener('resize', _gearKeepVisible);

function hideGearDialog(cancel){
  _previewDispose();
  if(cancel) _genEditCancel(); else _genEditApply();
  document.getElementById('gear-modal').classList.remove('open');
}

function _gearModBtnActive(){
  const row = document.getElementById('gear-modbtn-row');
  Array.from(row.children).forEach((b, i) => {
    b.style.color = _GEAR_MODS[i] === _gearModVal ? 'var(--success)' : '';
    b.style.fontWeight = _GEAR_MODS[i] === _gearModVal ? '700' : '';
  });
}

function _gearModeSwitch(mode){
  _gearMode = mode;
  document.getElementById('gear-sec-gear').style.display   = mode === 'gear'   ? '' : 'none';
  document.getElementById('gear-sec-pulley').style.display = mode === 'pulley' ? '' : 'none';
  document.getElementById('gear-btn-gear').style.color   = mode === 'gear'   ? 'var(--success)' : '';
  document.getElementById('gear-btn-gear').style.fontWeight   = mode === 'gear'   ? '700' : '';
  document.getElementById('gear-btn-pulley').style.color = mode === 'pulley' ? 'var(--success)' : '';
  document.getElementById('gear-btn-pulley').style.fontWeight = mode === 'pulley' ? '700' : '';
  _gearRebuild();
  requestAnimationFrame(_gearKeepVisible);
}

function _gearTwistRow(){
  const t = document.getElementById('gear-gtype').value;
  const dim = (t === 'spur') ? 'var(--muted)' : 'var(--fg)';
  document.getElementById('gear-tw-lbl').style.color = dim;
}

// ── Mode Pair : boutons de rapport, affichage conditionnel ───────────────
function _gearRatioBtns(){
  const row = document.getElementById('gear-ratiobtn-row');
  if(!row || row.children.length) return;
  _GEAR_RATIOS.forEach(r => {
    const b = document.createElement('button');
    b.className = 'vb-btn';
    b.textContent = (Number.isInteger(r) ? r : r.toFixed(1)) + ':1';
    b.style.cssText = 'font-size:11px;padding:2px 6px;min-width:40px;';
    b.onclick = () => _gearSetRatio(r);
    row.appendChild(b);
  });
}

// Le rapport n'est qu'un raccourci de saisie : il fixe z2 = round(z1*r), et
// c'est z2 qui fait foi. Le rapport REELLEMENT obtenu (z2/z1) est reaffiche
// juste apres, parce que l'arrondi le decale des que z1*r n'est pas entier.
function _gearSetRatio(r){
  const z1 = +document.getElementById('gear-teeth').value;
  const rg = document.getElementById('gear-z2');
  const z2 = Math.min(+rg.max, Math.max(+rg.min, Math.round(z1 * r)));
  rg.value = z2;
  document.getElementById('gear-vz2').value = z2;
  _gearRebuild();
}

function _gearPairRow(editMode){
  const on = document.getElementById('gear-pair').checked;
  document.getElementById('gear-pair-body').style.display = on ? '' : 'none';
  requestAnimationFrame(_gearKeepVisible);
  // En edition le mode Pair est indisponible (il creerait un second objet).
  const box = document.getElementById('gear-pair');
  const lock = !!editMode;
  box.disabled = lock;
  document.getElementById('gear-pair-lbl').style.color = lock ? 'var(--muted)' : '';
  document.getElementById('gear-pair-lbl').title = lock
    ? 'Unavailable while editing an existing gear \u2014 a pair creates two objects.'
    : 'Also generate the mating gear, at the exact centre distance and clocking.';
}

function _gearPulleyRow(){
  const t = document.getElementById('gear-pty').value;
  document.getElementById('gear-sec-vgroove').style.display = t === 'v' ? '' : 'none';
  _gearRebuild();
}

function _getGearParams(){
  return {
    gearMode:    _gearMode,
    gearType:    document.getElementById('gear-gtype').value,
    gearModule:  _gearModVal,
    gearTeeth:   +document.getElementById('gear-teeth').value,
    gearHeight:  +document.getElementById('gear-h').value,
    gearHoleR:   +document.getElementById('gear-hr').value,
    gearTwist:   +document.getElementById('gear-tw').value,
    gearRes:     +document.getElementById('gear-res').value,
    gearBacklash:+document.getElementById('gear-bl').value,
    // [01/09 - 2e passe] Le SENS d'helice ne peut pas voyager dans gearTwist :
    // le curseur gear-tw est un <input type=range min="5">, il CLAMPE toute
    // valeur negative a 5. Une roue conjuguee stockee a -20 revenait donc a
    // +5 des qu'on la rouvrait en edition — mauvais sens ET mauvais angle, et
    // la paire cessait d'engrener. Verifie en executant le chemin : le curseur
    // relisait bien "5". Le sens vit donc a part, dans gearHand (+1 / -1), et
    // se conserve a travers l'edition puisqu'il est repris de l'objet edite.
    gearHand:    (_genEditObj && _genEditObj.genParams && _genEditObj.genParams.gearHand) || 1,
    gearPair:    document.getElementById('gear-pair').checked,
    gearTeeth2:  +document.getElementById('gear-z2').value,
    pulleyType:  document.getElementById('gear-pty').value,
    pulleyDExtR: +document.getElementById('gear-pdext').value / 2,
    pulleyH:     +document.getElementById('gear-ph').value,
    pulleyHoleR: +document.getElementById('gear-phr').value,
    grooveDepth: +document.getElementById('gear-gd').value,
    grooveWidth: +document.getElementById('gear-gw').value
  };
}

// ── _gearInvoluteShape — développante de cercle ISO α=20° ────────────────
// Formules ISO 53 :
//   rp = m·z/2 (primitif) · ra = rp+m (tête) · rf = rp-1.25m (pied)
//   rb = rp·cos(α) (base) · inv(α) = tan(α)-α
// Profil complet : arc pied → segment radial → développante → arc tête → retour
//
// ═══ [01/09] CORRECTION DU PIED — interférence mesurée, pas supposée ═══
// AVANT : rRoot = max(rf, rb). La développante n'existant pas sous le cercle
// de base, le fond de dent était simplement REMONTÉ à rb dès que rf < rb —
// c'est-à-dire pour TOUT z < 42. Conséquence : la tête de la roue conjuguée
// descend jusqu'à (a - ra2) = rp - m du centre, or rb = rp·cos20° est plus
// GRAND que rp - m tant que z < 2/(1-cos20°) = 33,16. Donc sous 34 dents la
// tête d'en face labourait le fond de dent. Mesuré sur le profil réel :
//     m2 z12 : -1,276 mm · m2 z17 : -0,975 · m2 z24 : -0,553 (défaut !)
//     m2 z30 : -0,191   · m2 z33 : -0,010  · m2 z34 : +0,050 (seuil)
//     m1 z24 : -0,276   · m4 z24 : -1,105
// MAINTENANT : la développante démarre toujours à rb (elle ne peut pas faire
// autrement), mais le flanc REDESCEND radialement jusqu'à rf. Jeu en fond de
// dent rétabli à 0,25·m exactement — la valeur ISO — vérifié de m0,5 à m4 et
// de z12 à z50. Sur z ≥ 42 (rf ≥ rb) rien ne change : le segment n'existe pas.
// Contrôlé inchangés : diamètre de tête (19,000 / 26,000 / 52,000 exacts) et
// épaisseur de dent au primitif (π·m/2 par construction : φ place le flanc à
// pitch/4 du centre de dent, inv(α) s'annulant exactement sur le primitif).
//
// nPts     : points sur la développante. Piloté par le slider Quality — avant
//            c'était une constante 8 que la résolution n'atteignait jamais.
//            96 (défaut) redonne 8 : aucun engrenage existant ne bouge.
// backlash : jeu d'entredent total en mm, mesuré sur le primitif. 0 = denture
//            théorique (deux flancs en contact permanent, convention CAO, même
//            défaut que FreeCAD). Retire backlash/2 d'épaisseur à chaque flanc.
function _gearInvoluteShape(m, z, rHole, nPts, backlash){
  const alpha = Math.PI / 9;  // 20°
  const N  = Math.max(4, (nPts | 0) || 8);
  const bl = Math.max(0, +backlash || 0);
  const rp  = m * z / 2;
  const ra  = rp + m;
  const rb  = rp * Math.cos(alpha);
  const rf  = Math.max(rp - 1.25 * m, 0.1);

  const invAlpha = Math.tan(alpha) - alpha;
  const pitch = 2 * Math.PI / z;

  // Paramètre t de la développante : elle part de max(rf, rb) et monte à ra.
  const t0 = rf > rb ? Math.sqrt((rf/rb)**2 - 1) : 0;
  const ta = Math.sqrt((ra/rb)**2 - 1);

  // Offset angulaire pour centrer la dent : φ = pitch/4 + inv(α) − jeu/2
  const phi = pitch / 4 + invAlpha - (bl / 2) / rp;
  const cp = Math.cos(-phi), sp = Math.sin(-phi);

  // Flanc droit (repère local centré)
  const rF = [];
  // Pied : sous rb la développante n'est pas définie — on descend droit au
  // fond, radialement, depuis son point de départ (rb, 0) déjà tourné de −φ.
  if(rf < rb) rF.push([rf*cp, rf*sp]);
  for(let k = 0; k <= N; k++){
    const t = t0 + (ta - t0) * k / N;
    const x0 = rb*(Math.cos(t)+t*Math.sin(t));
    const y0 = rb*(Math.sin(t)-t*Math.cos(t));
    rF.push([x0*cp - y0*sp, x0*sp + y0*cp]);
  }
  // Flanc gauche = miroir Y, inversé
  const lF = rF.map(([x,y])=>[x,-y]).reverse();
  const M  = rF.length - 1;   // dernier index (sommet de dent) — N+1 si radial

  const rot = (a,[x,y]) => [x*Math.cos(a)-y*Math.sin(a), x*Math.sin(a)+y*Math.cos(a)];
  const ang = ([x,y]) => Math.atan2(y,x);

  // Précalcul des points d'attache inter-dents
  const anchors = Array.from({length:z}, (_,i)=>{
    const a = i*pitch;
    return { a, rs:rot(a,rF[0]), le:rot(a,lF[M]) };
  });

  const sh = new THREE.Shape();
  sh.moveTo(...anchors[0].rs);

  for(let i = 0; i < z; i++){
    const a = anchors[i].a;
    if(i > 0) sh.absarc(0,0,rf, ang(anchors[i-1].le), ang(anchors[i].rs), false);
    rF.forEach(p => sh.lineTo(...rot(a,p)));                             // flanc droit
    const [tx1,ty1]=rot(a,rF[M]), [tx2,ty2]=rot(a,lF[0]);
    sh.absarc(0,0,ra, ang([tx1,ty1]), ang([tx2,ty2]), false);            // arc de tête
    lF.forEach(p => sh.lineTo(...rot(a,p)));                             // flanc gauche
  }
  // Fermeture : arc de pied dernière dent → première dent
  sh.absarc(0,0,rf, ang(anchors[z-1].le), ang(anchors[0].rs), false);
  sh.closePath();

  // Trou axial
  if(rHole > 0.5 && rHole < rf*0.85){
    const hole = new THREE.Path();
    hole.absarc(0,0,rHole, 0, Math.PI*2, true);
    sh.holes.push(hole);
  }
  // ExtrudeGeometry's triangulator must not receive repeated arc/line junctions.
  const clean=points=>{const result=[];for(const pt of points){if(!result.length || pt.distanceToSquared(result[result.length-1])>1e-16)result.push(pt);}if(result.length>1 && result[0].distanceToSquared(result[result.length-1])<1e-16)result.pop();return result;};
  const polygon=new THREE.Shape(clean(sh.getPoints(12)));
  polygon.holes=sh.holes.map(h=>new THREE.Path(clean(h.getPoints(12))));
  return polygon;
}

// ── Couple d'engrenages — entraxe et calage ──────────────────────────────
// Deux dentures n'engrènent que si TROIS conditions tiennent ensemble :
//   1. même module — garanti ici, la roue conjuguée reprend p.gearModule ;
//   2. entraxe exact  a = m(z1+z2)/2  — ce n'est pas un réglage, c'est un
//      calcul : trop près ça coince, trop loin ça a du jeu et ça tape ;
//   3. calage angulaire : une DENT doit tomber en face d'un CREUX.
//      Dans ce profil la dent 0 est centrée sur +X (vérifié numériquement :
//      0,000° pour z = 17, 20 et 24). La roue 2 est posée sur +X, elle
//      présente donc son angle π à la roue 1. Or π est un centre de dent
//      si et seulement si z2 est PAIR (π = i·2π/z2 ⇔ i = z2/2 entier).
//      D'où la règle : demi-pas de rotation (180/z2) si z2 est pair, rien
//      si z2 est impair.
// Vérifié : 0 collision sur 8 couples (20/80, 17/34, 21/80, 24/24, 20/21,
// 24/36, 4:1 en m4...), contre 44 à 70 avant la correction du pied, et 107
// à 114 si l'on retire volontairement le calage — il ne fait pas rien.
function _gearPairInfo(p){
  const m = p.gearModule, z1 = p.gearTeeth, z2 = p.gearTeeth2;
  const gcd = (x,y) => y ? gcd(y, x % y) : x;
  return {
    m, z1, z2,
    a:     m * (z1 + z2) / 2,
    clock: (z2 % 2 === 0) ? Math.PI / z2 : 0,
    ratio: z2 / z1,
    gcd:   gcd(z1, z2)
  };
}

// Géométrie de la roue conjuguée. Rend le maillage BRUT (pour en faire un
// objet placé par sa matrice) ET le maillage déjà transformé (pour le fantôme
// de prévisualisation, qui n'a qu'un seul buffer de positions).
function _gearMateGeom(p){
  const inf = _gearPairInfo(p);
  const rf2 = inf.m * inf.z2 / 2 - 1.25 * inf.m;
  const q = Object.assign({}, p, {
    gearTeeth: inf.z2,
    // Hélice de sens OPPOSÉ : condition d'engrènement des dentures
    // hélicoïdales et à chevrons. Sans ça les deux hélices se croisent.
    // C'est gearHand qui porte le sens, PAS gearTwist — voir _getGearParams.
    gearHand: ((p.gearHand || 1) < 0 ? 1 : -1),
    // La roue conjuguée est un objet ordinaire une fois posée : elle ne doit
    // pas se rouvrir en réclamant, elle aussi, une conjuguée.
    gearPair: false,
    // Le perçage saisi pour le pignon peut être absurde sur la grande roue
    // (ou l'inverse) : on le borne au pied de CETTE roue-là.
    gearHoleR: Math.min(p.gearHoleR, Math.max(1, rf2 * 0.8))
  });
  const { vPos } = _gearBuildSpur(q);
  const c = Math.cos(inf.clock), s = Math.sin(inf.clock);
  const moved = new Array(vPos.length);
  for(let i = 0; i < vPos.length; i += 3){
    const x = vPos[i], y = vPos[i+1];
    moved[i]   = x*c - y*s + inf.a;
    moved[i+1] = x*s + y*c;
    moved[i+2] = vPos[i+2];
  }
  return { raw: vPos, moved, info: inf, params: q };
}

// ── _gearBuildSpur — extrusion + torsion (droit/hélicoïdal/chevrons) ─────
function _gearBuildSpur(p){
  // [01/09] Le nombre de points de développante suit enfin le slider Quality.
  // 96 (défaut) → 8, soit exactement la constante d'avant : les engrenages
  // déjà en scène sont bit-à-bit identiques tant qu'on ne touche pas au slider.
  const nPts = Math.max(6, Math.round((p.gearRes || 96) / 12));
  // Angle d'helice SIGNE : magnitude au curseur, sens dans gearHand.
  const twist = Math.abs(p.gearTwist) * ((p.gearHand || 1) < 0 ? -1 : 1);
  const sh = _gearInvoluteShape(p.gearModule, p.gearTeeth, p.gearHoleR, nPts, p.gearBacklash);
  const H  = p.gearHeight;
  const steps = Math.max(2, Math.floor(p.gearRes / 16));
  const extGeo = new THREE.ExtrudeGeometry(sh, {
    depth:H, bevelEnabled:false, steps, curveSegments:12
  });

  // Torsion hélicoïdal / chevrons
  // [01/09] Math.abs() : un twist NÉGATIF est légitime — c'est l'hélice de
  // sens opposé, obligatoire sur la roue conjuguée (deux hélices de même sens
  // ne peuvent pas engrener). Avant, `> 0` la désactivait silencieusement et
  // la roue 2 d'une paire hélicoïdale sortait droite.
  if(p.gearType !== 'spur' && Math.abs(twist) > 0){
    const twRad = twist * Math.PI / 180;
    const pos = extGeo.attributes.position;
    for(let i = 0; i < pos.count; i++){
      const zv = pos.getZ(i);
      const zn = zv / H;
      const a = p.gearType === 'helical'
        ? zn * twRad
        : (zn < 0.5 ? zn : 1-zn) * twRad * 2;
      const x=pos.getX(i), y=pos.getY(i);
      pos.setX(i, x*Math.cos(a)-y*Math.sin(a));
      pos.setY(i, x*Math.sin(a)+y*Math.cos(a));
    }
    extGeo.computeVertexNormals();
  }

  const gNI = extGeo.toNonIndexed(); extGeo.dispose();
  const vPos = Array.from(gNI.attributes.position.array);
  gNI.dispose();
  return {vPos, tris:null}; // non-indexé : toNonIndexed() garantit le triangle soup
}

// ── _gearBuildPulleyV — lathe manuel watertight manifold ──────────────────
// Profil 2D [r,z] → révolution nS segments (wrap-around, sans ring dupliqué)
// Le lathe couvre déjà k=0 (cap bas) et k=5 (cap haut) → pas d'addCap
// La paroi intérieure du trou (prof[6]→prof[0]) est fermée explicitement
// Résultat : surface fermée, 0 bord ouvert → Manifold WASM safe
function _gearBuildPulleyV(p){
  const rE  = p.pulleyDExtR;
  const rH  = Math.min(p.pulleyHoleR, rE - 2);
  const H   = p.pulleyH;
  const gd  = Math.min(p.grooveDepth, rE - rH - 1);
  const gw2 = Math.min(p.grooveWidth / 2, H/2 - 1);
  const nS  = Math.max(24, p.gearRes);

  // Profil [r, z] — de bas en haut
  // k=0→1 : cap bas  annulaire (z=-H/2, rH→rE) → normale -z produite par lathe
  // k=1→5 : flanc extérieur + gorge V
  // k=5→6 : cap haut annulaire (z=+H/2, rE→rH) → normale +z produite par lathe
  const prof = [
    [rH,    -H/2],  // 0 — inner bas
    [rE,    -H/2],  // 1 — outer bas
    [rE,    -gw2],  // 2
    [rE-gd,  0  ],  // 3 — fond gorge
    [rE,     gw2],  // 4
    [rE,     H/2],  // 5 — outer haut
    [rH,     H/2],  // 6 — inner haut
  ];
  const nP = prof.length; // 7

  const verts = [];
  const idx   = [];

  // ── Surface de révolution — nS anneaux, wrap-around (seam partagé) ────────
  for(let seg = 0; seg < nS; seg++){
    const a = (seg / nS) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    for(let k = 0; k < nP; k++){
      const [r, z] = prof[k];
      verts.push(r*c, r*s, z);
    }
  }
  // Quads → tris avec wrap-around au seam
  // Inclut automatiquement cap bas (k=0) normale -z et cap haut (k=5) normale +z
  for(let seg = 0; seg < nS; seg++){
    const ns = (seg + 1) % nS;
    for(let k = 0; k < nP - 1; k++){
      const a = seg * nP + k, b = ns * nP + k;
      idx.push(a, b, b+1,  a, b+1, a+1);
    }
  }

  // ── Paroi intérieure du trou — ferme le cylindre entre prof[6] et prof[0] ──
  // Normale vers -r (intérieur du trou)
  for(let seg = 0; seg < nS; seg++){
    const ns = (seg + 1) % nS;
    const b0 = seg * nP + 0;  // inner bas, angle seg
    const b1 = ns  * nP + 0;  // inner bas, angle ns
    const t0 = seg * nP + 6;  // inner haut, angle seg
    const t1 = ns  * nP + 6;  // inner haut, angle ns
    idx.push(b0, t0, t1,  b0, t1, b1);
  }

  return {vPos: verts, tris: idx};
}

// ── _gearBuildPulleyT — poulie timing crantée → ExtrudeGeometry ───────────
function _gearBuildPulleyT(p){
  const rE = p.pulleyDExtR;
  const rH = Math.min(p.pulleyHoleR, rE - 2);
  const H  = p.pulleyH;
  const nT = Math.max(12, Math.floor(p.pulleyDExtR * 2 / 2.5));

  const sh = new THREE.Shape();
  for(let i=0; i<nT*2; i++){
    const a=(i/(nT*2))*Math.PI*2;
    const r = i%2===0 ? rE : rE-2.5;
    if(i===0) sh.moveTo(Math.cos(a)*r, Math.sin(a)*r);
    else sh.lineTo(Math.cos(a)*r, Math.sin(a)*r);
  }
  sh.closePath();
  if(rH > 0.5){ const hole=new THREE.Path(); hole.absarc(0,0,rH,0,Math.PI*2,true); sh.holes.push(hole); }

  const ext = new THREE.ExtrudeGeometry(sh,{depth:H, bevelEnabled:false, steps:1, curveSegments:16});
  const gNI = ext.toNonIndexed(); ext.dispose();
  const vPos = Array.from(gNI.attributes.position.array);
  gNI.dispose();
  return {vPos, tris:null}; // non-indexé
}

// ── Dispatch principal ────────────────────────────────────────────────────
function _gearBuild(p){
  if(p.gearMode === 'pulley')
    return p.pulleyType === 'v' ? _gearBuildPulleyV(p) : _gearBuildPulleyT(p);
  return _gearBuildSpur(p);
}

function _gearRebuild(){
  const p = _getGearParams();
  const pairInfoEl = document.getElementById('gear-pair-info');
  try{
    const {vPos, tris} = _gearBuild(p);
    // Le fantôme montre le COUPLE, en fusionnant les deux soupes de triangles
    // dans un seul buffer de positions — _genLiveUpdate n'en accepte qu'un.
    // Interdit en ÉDITION : là, ce buffer remplace la géométrie de l'objet
    // sélectionné, et on y collerait une seconde roue.
    const pairOn = (p.gearMode === 'gear' && p.gearPair && !_genEditObj);
    let shownPos = vPos;
    if(pairOn) shownPos = vPos.concat(_gearMateGeom(p).moved);

    const triCount = tris ? tris.length/3 : shownPos.length/9;
    const vtxCount = shownPos.length/3;
    let info = '';
    if(p.gearMode === 'gear'){
      const rp = p.gearModule * p.gearTeeth / 2;
      info = `m${p.gearModule} · z${p.gearTeeth} · Ø${(rp*2).toFixed(1)}mm`;
    } else {
      info = `Ø${(p.pulleyDExtR*2).toFixed(0)}mm · H${p.pulleyH}mm`;
    }
    document.getElementById('gear-stats').textContent =
      `▲ ${triCount.toLocaleString('fr-FR')} tri · ◎ ${vtxCount.toLocaleString('fr-FR')} vtx · ${info}`;

    if(pairInfoEl){
      if(p.gearMode === 'gear' && p.gearPair){
        const i = _gearPairInfo(p);
        // gcd > 1 : chaque dent du pignon ne rencontrera jamais que z2/gcd
        // dents de la roue, toujours les mêmes — un défaut d'usinage s'y use
        // en boucle. gcd = 1 (« hunting tooth ») répartit l'usure sur tout.
        const wear = i.gcd > 1
          ? `⚠ gcd ${i.gcd} — each pinion tooth only ever meets ${i.z2/i.gcd} wheel teeth`
          : `✔ hunting tooth (gcd 1) — wear spread over every tooth`;
        pairInfoEl.innerHTML =
          `z${i.z1}/${i.z2} · ratio <b>${i.ratio.toFixed(3)}:1</b> · Ø${(i.m*i.z1).toFixed(1)}/${(i.m*i.z2).toFixed(1)}mm<br>`
        + `centre distance <b>${i.a.toFixed(2)} mm</b> · clocking ${(i.clock*180/Math.PI).toFixed(2)}°<br>`
        + `<span style="opacity:.75">${wear}</span>`;
      } else pairInfoEl.textContent = '—';
    }
    _genLiveUpdate({vPos: shownPos, tris});
  } catch(err){
    document.getElementById('gear-stats').textContent = '⚠ '+err.message;
    if(pairInfoEl) pairInfoEl.textContent = '—';
  }
}

function _gearToScene(){
  const p = _getGearParams();
  const tag = p.gearMode==='gear'
    ? `gear_m${p.gearModule}_z${p.gearTeeth}_${p.gearType}`
    : `pulley_${p.pulleyType}_D${(p.pulleyDExtR*2).toFixed(0)}`;

  const _pNums = Object.values(p).filter(v => typeof v === 'number');
  const _pairOn = (p.gearMode === 'gear' && p.gearPair && !_genEditObj);
  if(!_numsOK(..._pNums) || (p.gearMode==='gear' && p.gearTeeth<3) || (_pairOn && p.gearTeeth2 < 3)){
    nasLog('ERROR','Gear.Gen: invalid values');
    _nasAlert('⚠ Gear.Gen: check the numeric fields (empty, non-numeric or out-of-range value).');
    return;
  }

  // ── MODE ÉDITION : géo déjà live-updatée par _genLiveUpdate → finaliser seulement ──
  if(_genEditObj){
    _genEditObj.genParams = _getGearParams();
    nasLog('OK','Gear.Gen edited: '+_genEditObj.name);
    _csgLog && _csgLog('✏ Gear.Gen edited → '+_genEditObj.name);
    hideGearDialog(false);
    return;
  }

  // ── MODE CRÉATION ──
  showSpinner('Gear.Gen', tag);
  try{
    const _geoFrom = (vPos, tris) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(vPos),3));
      if(tris) g.setIndex(Array.from({length:tris.length},(_,i)=>tris[i]));
      g.computeVertexNormals();
      g.computeBoundingBox();
      return g;
    };
    const {vPos, tris} = _gearBuild(p);

    // [REFACTOR V4.7.1] cf. tore-gen.js — bloc mutualisé dans _finalizeGenToScene
    // (htm). shininess/specular passés explicitement : Gear.Gen est le SEUL des
    // 9 générateurs à s'écarter des défauts 8/0x1a1a1a (12/0x2a2a2a — rendu
    // dents plus net), variation volontaire préservée, pas effacée.
    const o1 = _finalizeGenToScene({
      label: _pairOn ? 'Gear.Gen pair (pinion)' : 'Gear.Gen',
      geo: _geoFrom(vPos, tris),
      name: (n) => tag+'_'+n,
      genType: 'gear', genParams: _getGearParams(),
      // En mode Pair on garde le dialogue ouvert : c'est la roue conjuguée,
      // créée juste après, qui le fermera.
      hideDialogFn: _pairOn ? (()=>{}) : (() => hideGearDialog(false)),
      shininess: 12, specular: 0x2a2a2a
    });

    if(_pairOn){
      const mate = _gearMateGeom(p);
      const i    = mate.info;
      const tag2 = `gear_m${p.gearModule}_z${i.z2}_${p.gearType}`;
      const o2 = _finalizeGenToScene({
        label: 'Gear.Gen pair (wheel)',
        geo: _geoFrom(mate.raw, null),
        name: (n) => tag2+'_'+n,
        genType: 'gear', genParams: mate.params,
        hideDialogFn: () => hideGearDialog(false),
        shininess: 12, specular: 0x2a2a2a
      });

      // ── Placement MÉCANIQUE, pas esthétique ──
      // Axes parallèles, entraxe exact a, et donc MÊME hauteur de centre pour
      // les deux : c'est la distance entre CENTRES qui vaut a, pas la distance
      // entre deux objets posés chacun sur la grille. On aligne les deux
      // centres sur le rayon de tête le plus grand → la grande roue touche la
      // grille, le pignon flotte. C'est exactement l'allure d'un train réel.
      const ra1 = i.m * (i.z1/2 + 1), ra2 = i.m * (i.z2/2 + 1);
      const yC  = Math.max(ra1, ra2);
      const x1  = o1.mesh.position.x, z1 = o1.mesh.position.z;
      o1.mesh.position.set(x1,       yC, z1);
      o2.mesh.position.set(x1 + i.a, yC, z1);
      o2.mesh.rotation.z = i.clock;   // demi-pas si z2 pair — cf. _gearPairInfo
      o1.mesh.updateMatrixWorld(true);
      o2.mesh.updateMatrixWorld(true);
      if(typeof _invalidateBbox === 'function'){ _invalidateBbox(o1.mesh); _invalidateBbox(o2.mesh); }

      selObjs = [o1, o2];
      updProps(); updOList(); updStats();
      nasLog('OK', `Gear.Gen pair: z${i.z1}/${i.z2} ratio ${i.ratio.toFixed(3)}:1, centre distance ${i.a.toFixed(2)}mm`);
      _csgLog && _csgLog(`⚙ Gear pair z${i.z1}/${i.z2} · i=${i.ratio.toFixed(3)} · a=${i.a.toFixed(2)}mm`);
    }
  } catch(err){
    hideSpinner();
    nasLog('ERROR','Gear.Gen : '+err.message);
    _nasAlert('⚠ Gear.Gen : '+err.message);
  }
}
// ── Fin Gear.Gen ──────────────────────────────────────────────────────────

// ══════════════════════════════════════════════════════════════════════════
// sketch-gen.js — module Sketch.Gen extrait du host NASSCAD
// Contrat de dépendances externes (vérifié par ESLint no-undef, pas deviné) :
// Ne pas renommer ces identifiants dans le host sans relancer le scan.
//
//   scene, objs, selObjs, objCnt, COL, PS, GS, isHoleMode   — scene state
//   THREE                                                    — Three.js global
//   undoPush, updProps, updOList, updStats, nasLog           — app-wide helpers
//   _findFreePos, _invalidateBbox                            — placement/bbox helpers
//   _xrayActive, _applyXRay                                   — X-ray view mode
//
// Public surface exposed to the host: window.openSketcher, window.closeSketcher,
// window.SK (see bottom of file).
// ══════════════════════════════════════════════════════════════════════════
// ════════ NASSCAD Sketch.Gen — 2D Sketcher module (IIFE-isolated) ════════
(function(){
'use strict';
const _skRoot = document.getElementById('sk-overlay');
let   _skOpen = false;
// ────────────────────────────────────────────────────────────
//  CONSTANTS & CONFIG
// ────────────────────────────────────────────────────────────
const GRID_MINOR  = 5;    // minor grid every 5px world
const GRID_MAJOR  = 50;   // major grid every 50px world
const SNAP_THRESH = 10;   // pixels to snap
const CLOSE_THRESH = 14;  // pixels to snap-close a chain back to its start point

// ────────────────────────────────────────────────────────────
//  STATE
// ────────────────────────────────────────────────────────────
let entities  = [];
let selected  = new Set();
let nextId    = 1;

let activeTool = 'select';
let drawState  = null;   // in-progress drawing data
let chain      = null;   // { x, y, links } — tracks the start point of the current multi-segment chain (line/arc/bezier) for auto-closing

let view = { x: 0, y: 0, scale: 1 };  // world-to-screen

let mouse = { wx: 0, wy: 0, sx: 0, sy: 0 };  // world & screen coords
let snapInfo = null;  // { wx, wy, type }

let snaps = { grid: true, endpoint: true, midpoint: true, center: true, intersection: true };

let showGrid = true;
let isPanning = false;
let panStart  = null;
// [V4.7.2] Fillet : première ligne mémorisée entre les deux clics (null = en attente du 1er).
// Déclaré ici, avec le reste de l'état, pour qu'il soit initialisé avant tout appel à setTool().
let _skFilletPick = null;

// [V4.7.3] Historique d'annulation PROPRE AU SKETCHER.
// Avant : un seul undoPush dans tout Sketch.Gen, au moment de l'extrusion — il
// protégeait la scène 3D, pas l'esquisse. Supprimer, déplacer, contraindre, et
// depuis la V4.7.2 trimmer/congé : tout était irréversible, et le ✕ "Clear all"
// vidait l'esquisse sans filet. On empile ici des INSTANTANÉS complets
// {entities, nextId, selected}. Une esquisse fait quelques dizaines d'entités :
// le clone JSON est négligeable devant le confort, et c'est infaillible face aux
// mutations en place — trim et les contraintes réécrivent les coordonnées
// d'entités existantes, un journal de deltas se serait désynchronisé bien plus
// facilement.
let _skUndo = [], _skRedo = [];
let _skUndoLock = false;   // une opération composée (congé = 2 lignes + 1 arc) ne doit empiler qu'UNE entrée
const _SK_UNDO_MAX = 120;

// [V4.7.3] Poignées d'extrémité (grips) + sélection par rectangle élastique
let _skGrip = null;   // { id, key } — point unique en cours de déplacement
let _skBand = null;   // { sx0, sy0, sx1, sy1, add } — rectangle de sélection en cours

// ────────────────────────────────────────────────────────────
//  CANVAS SETUP
// ────────────────────────────────────────────────────────────
const canvas = document.getElementById('sk-sketch-canvas');
const ctx    = canvas.getContext('2d');
const wrap   = document.getElementById('sk-canvas-wrap');

function resize() {
  canvas.width  = wrap.clientWidth;
  canvas.height = wrap.clientHeight;
  // Center origin on first load
  if (view.x === 0 && view.y === 0) {
    view.x = canvas.width  / 2;
    view.y = canvas.height / 2;
  }
  render();
}

const ro = new ResizeObserver(resize);
ro.observe(wrap);

// ────────────────────────────────────────────────────────────
//  COORDINATE TRANSFORMS
// ────────────────────────────────────────────────────────────
function worldToScreen(wx, wy) {
  return { sx: view.x + wx * view.scale, sy: view.y - wy * view.scale };
}
function screenToWorld(sx, sy) {
  return { wx: (sx - view.x) / view.scale, wy: -(sy - view.y) / view.scale };
}
function wdist(d) { return d * view.scale; }

// ────────────────────────────────────────────────────────────
//  SNAP ENGINE
// ────────────────────────────────────────────────────────────
function closeEligible() {
  if (!chain || chain.links < 1) return false;
  if (activeTool === 'line') return !!drawState;
  if (activeTool === 'arc' || activeTool === 'bezier') return !!drawState && drawState.phase === 1;
  return false;
}

function findSnap(sx, sy) {
  // Chain auto-close: highest priority — snap onto the chain's start point
  // so the next click closes the loop instead of starting a new free point.
  if (closeEligible()) {
    const ps = worldToScreen(chain.x, chain.y);
    const d  = Math.hypot(ps.sx - sx, ps.sy - sy);
    if (d < CLOSE_THRESH) return { wx: chain.x, wy: chain.y, type: 'close' };
  }

  const raw = screenToWorld(sx, sy);
  let best = null, bestD = SNAP_THRESH;

  // Endpoint snap
  if (snaps.endpoint) {
    for (const e of entities) {
      const pts = entityPoints(e);
      for (const [wx, wy] of pts) {
        const ps = worldToScreen(wx, wy);
        const d  = Math.hypot(ps.sx - sx, ps.sy - sy);
        if (d < bestD) { best = { wx, wy, type: 'endpoint' }; bestD = d; }
      }
    }
  }

  // Midpoint snap
  if (snaps.midpoint) {
    for (const e of entities) {
      if (e.type === 'line') {
        const mx = (e.x1 + e.x2) / 2, my = (e.y1 + e.y2) / 2;
        const ps = worldToScreen(mx, my);
        const d  = Math.hypot(ps.sx - sx, ps.sy - sy);
        if (d < bestD) { best = { wx: mx, wy: my, type: 'midpoint' }; bestD = d; }
      }
    }
  }

  // Center snap
  if (snaps.center) {
    for (const e of entities) {
      if (e.type === 'circle' || e.type === 'arc') {
        const ps = worldToScreen(e.cx, e.cy);
        const d  = Math.hypot(ps.sx - sx, ps.sy - sy);
        if (d < bestD) { best = { wx: e.cx, wy: e.cy, type: 'center' }; bestD = d; }
      }
    }
  }

  // [V4.7.3] Intersection snap — arrivé en même temps que trim/extend/congé, qui
  // rendent les intersections centrales dans le flux de travail.
  // Coût maîtrisé : on ne croise QUE les entités déjà sous le curseur (hitTest),
  // typiquement 2. Croiser toutes les paires à chaque mousemove serait en O(n²)
  // par image, injouable dès quelques dizaines d'entités.
  if (snaps.intersection) {
    const near = [];
    for (const e of entities) if (hitTest(e, raw.wx, raw.wy)) near.push(e);
    for (let i = 0; i < near.length; i++)
      for (let j = i + 1; j < near.length; j++)
        for (const p of _skXsect(near[i], near[j])) {
          const ps = worldToScreen(p.x, p.y);
          const d  = Math.hypot(ps.sx - sx, ps.sy - sy);
          if (d < bestD) { best = { wx: p.x, wy: p.y, type: 'intersection' }; bestD = d; }
        }
  }

  // Grid snap (lowest priority)
  if (snaps.grid && !best) {
    const gs  = GRID_MINOR;
    const gwx = Math.round(raw.wx / gs) * gs;
    const gwy = Math.round(raw.wy / gs) * gs;
    const ps  = worldToScreen(gwx, gwy);
    const d   = Math.hypot(ps.sx - sx, ps.sy - sy);
    if (d < SNAP_THRESH * 1.5) best = { wx: gwx, wy: gwy, type: 'grid' };
  }

  return best || { wx: raw.wx, wy: raw.wy, type: null };
}

function entityPoints(e) {
  switch (e.type) {
    case 'point':  return [[e.x, e.y]];
    case 'line':   return [[e.x1, e.y1], [e.x2, e.y2]];
    case 'rect':   return [[e.x1, e.y1], [e.x2, e.y1], [e.x2, e.y2], [e.x1, e.y2]];
    case 'circle': return [[e.cx, e.cy]];
    case 'arc': {
      const p1 = arcStartPoint(e), p2 = arcEndPoint(e);
      return [[p1.x, p1.y], [p2.x, p2.y]];
    }
    case 'bezier':
      return [[e.x0, e.y0], [e.x1, e.y1], [e.x2, e.y2], [e.x3, e.y3]];
    default: return [];
  }
}

function arcStartPoint(e) { return { x: e.cx + e.r * Math.cos(e.a1), y: e.cy + e.r * Math.sin(e.a1) }; }
function arcEndPoint(e)   { return { x: e.cx + e.r * Math.cos(e.a2), y: e.cy + e.r * Math.sin(e.a2) }; }

// ────────────────────────────────────────────────────────────
//  TOOL DEFINITIONS
// ────────────────────────────────────────────────────────────
const toolHints = {
  select:  'Click to select. Shift+click multi-select. Middle-drag to pan.',
  point:   'Click to place a point.',
  line:    'Click start point. Click end to finish (chains automatically). Click back near the chain start to close the loop. ESC to cancel.',
  rect:    'Click first corner. Click opposite corner.',
  circle:  'Click center. Click to set radius.',
  arc:     'Click start. Click end. Click apex to bend the arc (chains automatically). Click end near the chain start to close the loop.',
  bezier:  'Click start. Click end. Click 2 control points to bend the curve (chains automatically). Click end near the chain start to close the loop.',
  trim:    'Click the piece to remove. The entity is cut at its intersections with the others. A rectangle is exploded into 4 lines first.',
  extend:  'Click near the end of a line or arc to stretch it up to the next intersection.',
  fillet:  'Pick line 1, then line 2. The corner is replaced by a tangent arc of radius R (set R in the toolbar).',
};

function setTool(name) {
  activeTool = name;
  drawState  = null;
  chain      = null;
  _skFilletPick = null;   // [V4.7.2] abandonne un congé commencé mais non validé
  _skRoot.querySelectorAll('.tool-btn[data-tool]').forEach(b =>
    b.classList.toggle('active', b.dataset.tool === name));
  document.getElementById('sk-sb-tool').textContent = name.toUpperCase();
  document.getElementById('sk-hint-text').textContent = toolHints[name] || '';
  updateCursor();
}

function updateCursor() {
  if (isPanning) { canvas.className = 'grabbing'; return; }
  canvas.className = activeTool === 'select' ? '' : '';
  canvas.style.cursor = activeTool === 'select' ? 'default' : 'crosshair';
}

// ────────────────────────────────────────────────────────────
//  ENTITY CREATION
// ────────────────────────────────────────────────────────────
function addEntity(e) {
  const _u = _skSnapshot();                 // [V4.7.3] undo
  e.id = nextId++;
  e.constraints = [];
  entities.push(e);
  _skCommit(_u);
  updateEntityList();
  updateStatusCount();
  render();
  return e;
}

function deleteSelected() {
  if (!selected.size) { _skHint('Nothing selected to delete.'); return; }
  const _u = _skSnapshot();                 // [V4.7.3] undo
  const n = selected.size;
  entities = entities.filter(e => !selected.has(e.id));
  selected.clear();
  _skCommit(_u);
  _skHint(`${n} entity(ies) deleted — Ctrl+Z undoes it.`);
  updateEntityList();
  updateProps();
  updateStatusCount();
  render();
}

function clearAll(force) {
  // [V4.7.3] Le ✕ vidait l'esquisse instantanément et sans retour possible.
  // Il est maintenant annulable ET confirmé. force=true pour les appels internes
  // (openSketcher, scripts) qui ne doivent pas ouvrir de boîte de dialogue.
  if (!force && entities.length &&
      !confirm(`Clear all ${entities.length} entities?\n\n(Ctrl+Z undoes it.)`)) return;
  const _u = _skSnapshot();                 // [V4.7.3] undo
  entities = []; selected.clear(); nextId = 1; drawState = null; chain = null;
  _skCommit(_u);
  updateEntityList(); updateProps(); updateStatusCount(); render();
}

// ────────────────────────────────────────────────────────────
//  SELECTION
// ────────────────────────────────────────────────────────────
function hitTest(e, wx, wy) {
  const t = 6 / view.scale;  // world-space tolerance
  switch (e.type) {
    case 'point': return Math.hypot(e.x - wx, e.y - wy) < t * 1.5;
    case 'line': {
      const dx = e.x2 - e.x1, dy = e.y2 - e.y1;
      const len = Math.hypot(dx, dy); if (!len) return false;
      const t2  = ((wx - e.x1) * dx + (wy - e.y1) * dy) / (len * len);
      const tc  = Math.max(0, Math.min(1, t2));
      const px  = e.x1 + tc * dx, py = e.y1 + tc * dy;
      return Math.hypot(wx - px, wy - py) < t;
    }
    case 'rect': {
      const minx = Math.min(e.x1,e.x2), maxx = Math.max(e.x1,e.x2);
      const miny = Math.min(e.y1,e.y2), maxy = Math.max(e.y1,e.y2);
      const onEdge = (wx >= minx - t && wx <= maxx + t && wy >= miny - t && wy <= maxy + t) &&
                     (wx <= minx + t || wx >= maxx - t || wy <= miny + t || wy >= maxy - t);
      return onEdge;
    }
    case 'circle': {
      const d = Math.hypot(wx - e.cx, wy - e.cy);
      return Math.abs(d - e.r) < t;
    }
    case 'arc': {
      const d  = Math.hypot(wx - e.cx, wy - e.cy);
      if (Math.abs(d - e.r) > t) return false;
      const ang = Math.atan2(wy - e.cy, wx - e.cx);
      const total = angNorm(e.ccw ? (e.a2 - e.a1) : (e.a1 - e.a2));
      const toAng = angNorm(e.ccw ? (ang - e.a1) : (e.a1 - ang));
      return toAng <= total + 0.01;
    }
    case 'bezier': {
      let prev = bezierPointAt(e, 0);
      for (let i = 1; i <= 24; i++) {
        const pt = bezierPointAt(e, i / 24);
        if (distToSegment(wx, wy, prev.x, prev.y, pt.x, pt.y) < t) return true;
        prev = pt;
      }
      return false;
    }
    default: return false;
  }
}

// ────────────────────────────────────────────────────────────
//  MOUSE EVENTS
// ────────────────────────────────────────────────────────────
canvas.addEventListener('mousedown', onMouseDown);
canvas.addEventListener('mousemove', onMouseMove);
canvas.addEventListener('mouseup',   onMouseUp);
canvas.addEventListener('wheel',     onWheel, { passive: false });
canvas.addEventListener('contextmenu', e => e.preventDefault());

function getMouseScreen(e) {
  const r = canvas.getBoundingClientRect();
  return { sx: e.clientX - r.left, sy: e.clientY - r.top };
}

function onMouseDown(e) {
  const ms = getMouseScreen(e);
  const snap = findSnap(ms.sx, ms.sy);
  const { wx, wy } = snap;

  // Middle click, right-click, or Alt+drag → pan
  if (e.button === 1 || e.button === 2 || (e.button === 0 && e.altKey)) {
    isPanning = true; panStart = { sx: ms.sx, sy: ms.sy, vx: view.x, vy: view.y };
    updateCursor(); return;
  }
  if (e.button !== 0) return;

  switch (activeTool) {
    case 'select': {
      // [V4.7.3] 1) une poignée d'une entité déjà sélectionnée l'emporte sur tout
      const grip = _skGripAt(ms.sx, ms.sy);
      if (grip) {
        _skGrip = { ...grip, undo: _skSnapshot(), moved: false };
        break;
      }
      let hit = null;
      for (let i = entities.length - 1; i >= 0; i--) {
        if (hitTest(entities[i], wx, wy)) { hit = entities[i]; break; }
      }
      if (hit) {
        if (e.shiftKey) {
          if (selected.has(hit.id)) selected.delete(hit.id);
          else selected.add(hit.id);
        } else {
          if (!selected.has(hit.id)) { selected.clear(); selected.add(hit.id); }
        }
        // start drag: snapshot selected entity positions
        _skDrag = { startWx: wx, startWy: wy, moved: false,
                    undo: _skSnapshot(),
                    snap: [...selected].map(id => _skClone(entities.find(en => en.id === id))).filter(Boolean) };
      } else {
        // [V4.7.3] 2) clic dans le vide → rectangle élastique (Shift = ajout)
        if (!e.shiftKey) selected.clear();
        _skDrag = null;
        _skBand = { sx0: ms.sx, sy0: ms.sy, sx1: ms.sx, sy1: ms.sy, add: e.shiftKey };
      }
      updateProps();
      break;
    }
    case 'point':
      addEntity({ type: 'point', x: wx, y: wy });
      break;
    case 'line':
      if (!drawState) {
        drawState = { phase: 1, x1: wx, y1: wy };
        if (!chain) chain = { x: wx, y: wy, links: 0 };
      } else {
        const closing = snap.type === 'close';
        const ex = closing ? chain.x : wx, ey = closing ? chain.y : wy;
        addEntity({ type: 'line', x1: drawState.x1, y1: drawState.y1, x2: ex, y2: ey });
        chain.links++;
        if (closing) { chain = null; drawState = null; }
        else drawState = { phase: 1, x1: ex, y1: ey };
      }
      break;
    case 'rect':
      if (!drawState) {
        drawState = { phase: 1, x1: wx, y1: wy };
      } else {
        addEntity({ type: 'rect', x1: drawState.x1, y1: drawState.y1, x2: wx, y2: wy });
        drawState = null;
      }
      break;
    case 'circle':
      if (!drawState) {
        drawState = { phase: 1, cx: wx, cy: wy };
      } else {
        const r = Math.hypot(wx - drawState.cx, wy - drawState.cy);
        if (r > 0.1) addEntity({ type: 'circle', cx: drawState.cx, cy: drawState.cy, r });
        drawState = null;
      }
      break;
    case 'arc':
      if (!drawState) {
        drawState = { phase: 1, x1: wx, y1: wy };
        if (!chain) chain = { x: wx, y: wy, links: 0 };
      } else if (drawState.phase === 1) {
        const closing = snap.type === 'close';
        drawState.phase = 2;
        drawState.x2 = closing ? chain.x : wx;
        drawState.y2 = closing ? chain.y : wy;
        drawState.closing = closing;
      } else {
        const arc = arcFrom3Points(drawState.x1, drawState.y1, drawState.x2, drawState.y2, wx, wy);
        if (arc) addEntity({ type: 'arc', ...arc });
        chain.links++;
        if (drawState.closing) { chain = null; drawState = null; }
        else drawState = { phase: 1, x1: drawState.x2, y1: drawState.y2 };
      }
      break;
    case 'bezier':
      if (!drawState) {
        drawState = { phase: 1, x0: wx, y0: wy };
        if (!chain) chain = { x: wx, y: wy, links: 0 };
      } else if (drawState.phase === 1) {
        const closing = snap.type === 'close';
        drawState.phase = 2;
        drawState.x3 = closing ? chain.x : wx;
        drawState.y3 = closing ? chain.y : wy;
        drawState.closing = closing;
      } else if (drawState.phase === 2) {
        drawState.phase = 3;
        drawState.x1 = wx; drawState.y1 = wy;
      } else {
        drawState.x2 = wx; drawState.y2 = wy;
        addEntity({ type: 'bezier',
          x0: drawState.x0, y0: drawState.y0,
          x1: drawState.x1, y1: drawState.y1,
          x2: drawState.x2, y2: drawState.y2,
          x3: drawState.x3, y3: drawState.y3 });
        chain.links++;
        if (drawState.closing) { chain = null; drawState = null; }
        else drawState = { phase: 1, x0: drawState.x3, y0: drawState.y3 };
      }
      break;

    // ── [V4.7.2] MODIFICATION TOOLS ──────────────────────────────────────
    // Ces trois outils désignent une entité EXISTANTE : on veut la position
    // réelle du curseur, pas la position accrochée. findSnap() aurait pu
    // déplacer le point sur la grille ou sur une extrémité voisine et faire
    // rater le picking (ou pire, désigner le mauvais tronçon à couper).
    case 'trim': {
      const rw  = screenToWorld(ms.sx, ms.sy);
      const hit = _skPick(rw.wx, rw.wy);
      if (hit) _skTrimAt(hit, rw.wx, rw.wy);
      else _skHint('Trim: click ON the piece you want to remove.');
      break;
    }
    case 'extend': {
      const rw  = screenToWorld(ms.sx, ms.sy);
      const hit = _skPick(rw.wx, rw.wy);
      if (hit) _skExtendAt(hit, rw.wx, rw.wy);
      else _skHint('Extend: click near the end of a line or arc.');
      break;
    }
    case 'fillet': {
      const rw  = screenToWorld(ms.sx, ms.sy);
      const hit = _skPick(rw.wx, rw.wy);
      if (!hit) { _skHint('Fillet: click on a line.'); break; }
      if (!_skFilletPick) {
        _skFilletPick = hit;
        selected.clear(); selected.add(hit.id);
        _skHint('Fillet: line 1 selected — now pick line 2.');
        updateProps();
      } else if (hit.id === _skFilletPick.id) {
        _skHint('Fillet: pick a DIFFERENT second line.');
      } else {
        const rEl = document.getElementById('sk-fillet-r');
        const R   = Math.abs(parseFloat(rEl && rEl.value)) || 5;
        _skFillet(_skFilletPick, hit, R);
        _skFilletPick = null;
        selected.clear();
        updateProps();
      }
      break;
    }
  }
  render();
}

function onMouseMove(e) {
  const ms  = getMouseScreen(e);
  const snap = findSnap(ms.sx, ms.sy);
  snapInfo = snap;
  mouse.wx = snap.wx; mouse.wy = snap.wy;
  mouse.sx = ms.sx;   mouse.sy = ms.sy;

  document.getElementById('sk-sb-x').textContent    = snap.wx.toFixed(2);
  document.getElementById('sk-sb-y').textContent    = snap.wy.toFixed(2);
  document.getElementById('sk-sb-snap').textContent = snap.type || '—';

  document.getElementById('sk-hint-text').textContent =
    snap.type === 'close' ? '◉ Click to close the loop back to the chain start.' : (toolHints[activeTool] || '');

  if (isPanning && panStart) {
    view.x = panStart.vx + (ms.sx - panStart.sx);
    view.y = panStart.vy + (ms.sy - panStart.sy);
    canvas.style.cursor = 'grabbing';
  } else if (_skGrip) {                      // [V4.7.3] déplacement d'un point unique
    const ent = entities.find(en => en.id === _skGrip.id);
    if (ent) { _skMoveGrip(ent, _skGrip.key, snap.wx, snap.wy); _skGrip.moved = true; }
    canvas.style.cursor = 'grabbing';
  } else if (_skBand) {                      // [V4.7.3] rectangle élastique
    _skBand.sx1 = ms.sx; _skBand.sy1 = ms.sy;
    canvas.style.cursor = 'crosshair';
  } else if (_skDrag && activeTool === 'select') {
    const dx = snap.wx - _skDrag.startWx;
    const dy = snap.wy - _skDrag.startWy;
    if (Math.hypot(dx, dy) > 0.5 / view.scale) {   // threshold: 0.5px
      _skDrag.moved = true;
      _skApplyDrag(dx, dy);
      canvas.style.cursor = 'grabbing';
    }
  } else {
    // hover cursor: show grab when over a selectable entity
    if (activeTool === 'select') {
      let hovered = false;
      for (let i = entities.length - 1; i >= 0; i--) {
        if (hitTest(entities[i], snap.wx, snap.wy)) { hovered = true; break; }
      }
      canvas.style.cursor = hovered ? 'grab' : 'default';
    }
  }

  render();
}

function onMouseUp(e) {
  if (isPanning) { isPanning = false; canvas.style.cursor = 'default'; }

  // [V4.7.3] fin de déplacement d'une poignée
  if (_skGrip) {
    if (_skGrip.moved) { _skCommit(_skGrip.undo); updateProps(); }
    _skGrip = null;
    canvas.style.cursor = activeTool === 'select' ? 'default' : 'crosshair';
    render();
    return;
  }

  // [V4.7.3] fin du rectangle élastique
  if (_skBand) {
    const b = _skBand; _skBand = null;
    const dragged = Math.hypot(b.sx1 - b.sx0, b.sy1 - b.sy0) > 3;   // sinon c'était un simple clic
    if (dragged) {
      const p0 = screenToWorld(b.sx0, b.sy0), p1 = screenToWorld(b.sx1, b.sy1);
      if (!b.add) selected.clear();
      let n = 0;
      for (const en of entities)
        if (_skEntInBand(en, p0.wx, p0.wy, p1.wx, p1.wy)) { selected.add(en.id); n++; }
      _skHint(n ? `${n} entity(ies) selected.` : 'Nothing inside the selection box.');
      updateProps();
    }
    canvas.style.cursor = 'default';
    render();
    return;
  }

  if (_skDrag) {
    if (_skDrag.moved) { _skCommit(_skDrag.undo); updateProps(); }
    _skDrag = null;
    canvas.style.cursor = activeTool === 'select' ? 'default' : 'crosshair';
  }
}

function onWheel(e) {
  e.preventDefault();
  const ms = getMouseScreen(e);
  const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
  const wx = (ms.sx - view.x) / view.scale;
  const wy = (ms.sy - view.y) / view.scale;
  view.scale *= factor;
  view.scale  = Math.max(0.05, Math.min(200, view.scale));
  view.x = ms.sx - wx * view.scale;
  view.y = ms.sy - wy * view.scale;
  document.getElementById('sk-sb-zoom').textContent = Math.round(view.scale * 100) + '%';
  render();
}

// ────────────────────────────────────────────────────────────
//  KEYBOARD
// ────────────────────────────────────────────────────────────
document.addEventListener('keydown', e => {
  if (!_skOpen) return;
  if (e.target.tagName === 'INPUT') return;
  // ── numeric dimension entry when a drawing tool is active ──────────────
  if (drawState && activeTool !== 'select' && activeTool !== 'point') {
    if (/^[0-9\.\-]$/.test(e.key) || (e.key === ',' && !_skNumBuf.includes(','))) {
      _skNumBuf += e.key; _skNumShow(); e.preventDefault(); return;
    }
    if (e.key === 'Backspace' && _skNumBuf) {
      _skNumBuf = _skNumBuf.slice(0, -1); _skNumShow(); e.preventDefault(); return;
    }
    if (e.key === 'Enter' && _skNumBuf) { _skNumCommit(); e.preventDefault(); return; }
    if (e.key === 'Escape') { _skNumBuf = ''; _skNumShow(); drawState = null; chain = null; render(); return; }
  }
  // [V4.7.3] Ctrl/Cmd d'abord — et surtout AVANT le switch des raccourcis à une
  // lettre : sans ce garde, Ctrl+C sélectionnait l'outil Cercle, Ctrl+S l'outil
  // Select, Ctrl+F recadrait… tous les raccourcis système du navigateur
  // déclenchaient un changement d'outil.
  if (e.ctrlKey || e.metaKey) {
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { skUndo(); e.preventDefault(); }
    else if (k === 'y' || (k === 'z' && e.shiftKey)) { skRedo(); e.preventDefault(); }
    return;   // aucun raccourci à une lettre ne doit passer avec un modificateur
  }

  switch (e.key) {
    case 'Escape': _skNumBuf = ''; _skNumShow(); drawState = null; chain = null;
                   _skBand = null; _skGrip = null; _skFilletPick = null; render(); break;
    case 's': case 'S': setTool('select'); break;
    case 'l': case 'L': setTool('line');   break;
    case 'c': case 'C': setTool('circle'); break;
    case 'r': case 'R': setTool('rect');   break;
    case 'a': case 'A': setTool('arc');    break;
    case 'p': case 'P': setTool('point');  break;
    case 'b': case 'B': setTool('bezier'); break;
    case 'x': case 'X': setTool('trim');   break;
    case 'e': case 'E': setTool('extend'); break;
    case 'k': case 'K': setTool('fillet'); break;
    case 'f': case 'F': fitView();         break;
    case 'g': case 'G': toggleGrid();      break;
    case 't': case 'T': toggleTheme();     break;
    case 'Delete': case 'Backspace': deleteSelected(); break;
  }
});

// ────────────────────────────────────────────────────────────
//  ARC FROM 3 POINTS  (start, end, apex/through-point)
//  Fits the circle through all 3 points, then picks whichever of the
//  two possible sweeps (CW / CCW) from start->end actually passes
//  through the apex, so the arc always closes correctly on its own.
// ────────────────────────────────────────────────────────────
function angNorm(a) { let v = a % (Math.PI * 2); if (v < 0) v += Math.PI * 2; return v; }

function arcFrom3Points(x1, y1, x2, y2, x3, y3) {
  // (x1,y1)=start A, (x2,y2)=end B, (x3,y3)=apex/through-point C
  const ax = x1, ay = y1, bx = x2, by = y2, cx = x3, cy = y3;
  const d  = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-9) return null;
  const ux = ((ax*ax + ay*ay)*(by - cy) + (bx*bx + by*by)*(cy - ay) + (cx*cx + cy*cy)*(ay - by)) / d;
  const uy = ((ax*ax + ay*ay)*(cx - bx) + (bx*bx + by*by)*(ax - cx) + (cx*cx + cy*cy)*(bx - ax)) / d;
  const r  = Math.hypot(ax - ux, ay - uy);
  if (!isFinite(r) || r < 1e-9) return null;

  const aA = Math.atan2(ay - uy, ax - ux);
  const aB = Math.atan2(by - uy, bx - ux);
  const aC = Math.atan2(cy - uy, cx - ux);

  const ccwSpanAB = angNorm(aB - aA);   // CCW sweep amount from A to B
  const ccwSpanAC = angNorm(aC - aA);   // CCW sweep amount from A to C
  const ccw = ccwSpanAC <= ccwSpanAB;   // does the apex lie on the CCW(A->B) path?

  return { cx: ux, cy: uy, r, a1: aA, a2: aB, ccw };
}

// ────────────────────────────────────────────────────────────
//  BEZIER HELPERS (cubic: P0 start, P1/P2 controls, P3 end)
// ────────────────────────────────────────────────────────────
function bezierPointAt(e, t) {
  const mt = 1 - t;
  const x = mt*mt*mt*e.x0 + 3*mt*mt*t*e.x1 + 3*mt*t*t*e.x2 + t*t*t*e.x3;
  const y = mt*mt*mt*e.y0 + 3*mt*mt*t*e.y1 + 3*mt*t*t*e.y2 + t*t*t*e.y3;
  return { x, y };
}
function bezierLength(e, N = 24) {
  let len = 0, prev = bezierPointAt(e, 0);
  for (let i = 1; i <= N; i++) { const p = bezierPointAt(e, i / N); len += Math.hypot(p.x - prev.x, p.y - prev.y); prev = p; }
  return len;
}
function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx*dx + dy*dy;
  let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx, cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

// ────────────────────────────────────────────────────────────
//  RENDER
// ────────────────────────────────────────────────────────────
const THEMES = {
  dark: {
    canvasBg:        '#0b0d13',
    gridMinor:       'rgba(255,255,255,0.035)',
    gridMajor:       'rgba(255,255,255,0.08)',
    axis:            'rgba(255,255,255,0.18)',
    axisText:        'rgba(255,255,255,0.35)',
    entity:          '#4a8fff',
    sel:             '#ff9f43',
    hover:           '#7dd3fc',
    temp:            'rgba(74,143,255,0.55)',
    point:           '#4a8fff',
    dimText:         '#ffc24d',
    dimBg:           'rgba(10,12,18,0.85)',
    snap:            '#2ecc71',
    constr:          '#a78bfa',
    close:           '#ffd23f',
    workspaceBorder: 'rgba(255,180,50,0.30)',
  },
  light: {
    canvasBg:        '#ffffff',
    gridMinor:       'rgba(20,26,40,0.06)',
    gridMajor:       'rgba(20,26,40,0.13)',
    axis:            'rgba(20,26,40,0.32)',
    axisText:        'rgba(20,26,40,0.5)',
    entity:          '#2f6fed',
    sel:             '#c2670a',
    hover:           '#0284c7',
    temp:            'rgba(47,111,237,0.55)',
    point:           '#2f6fed',
    dimText:         '#14181f',
    dimBg:           'rgba(255,255,255,0.92)',
    snap:            '#15803d',
    constr:          '#7c3aed',
    close:           '#b45309',
    workspaceBorder: 'rgba(50,90,180,0.28)',
  },
};
let theme  = 'light';
let COLORS = THEMES.light;

function setTheme(name) {
  theme  = (name === 'light') ? 'light' : 'dark';
  COLORS = THEMES[theme];
  _skRoot.setAttribute('data-theme', theme);
  try { localStorage.setItem('nasscad-sketch-theme', theme); } catch (err) { /* storage unavailable */ }
  const btn = document.getElementById('sk-btn-theme');
  if (btn) btn.textContent = theme === 'dark' ? '🌙' : '☀️';
  render();
}
function toggleTheme() { setTheme(theme === 'dark' ? 'light' : 'dark'); }

function render() {
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  // Background
  ctx.fillStyle = COLORS.canvasBg;
  ctx.fillRect(0, 0, W, H);

  // Grid
  if (showGrid) drawGrid();

  // 3D workspace border (liseré pointillé = empreinte grille 3D GS×GS mm)
  drawWorkspaceBorder();

  // Axes
  drawAxes();

  // Entities
  for (const e of entities) {
    const isSel   = selected.has(e.id);
    const isHover = !isSel && activeTool === 'select' && snapInfo && hitTest(e, snapInfo.wx, snapInfo.wy);
    drawEntity(e, isSel, isHover);
  }

  // In-progress drawing
  drawTemp();

  // [V4.7.3] poignées des entités sélectionnées + rectangle élastique
  drawGrips();
  drawBand();

  // Snap indicator
  if (snapInfo && snapInfo.type) drawSnapIndicator(snapInfo);
}

function drawWorkspaceBorder() {
  const gs   = (typeof GS !== 'undefined' ? GS : 220); // récupère GS du scope global
  const half = gs / 2;
  const tl   = worldToScreen(-half,  half);
  const br   = worldToScreen( half, -half);
  const w    = br.sx - tl.sx;
  const h    = br.sy - tl.sy;
  if (w < 4 || h < 4) return; // trop petit à l'écran, ne pas dessiner
  ctx.save();
  ctx.strokeStyle = COLORS.workspaceBorder;
  ctx.lineWidth   = 1.5;
  ctx.setLineDash([8, 5]);
  ctx.strokeRect(tl.sx, tl.sy, w, h);
  ctx.setLineDash([]);
  ctx.font          = '10px system-ui';
  ctx.fillStyle     = COLORS.workspaceBorder;
  ctx.textAlign     = 'left';
  ctx.textBaseline  = 'bottom';
  ctx.fillText('\u2B21 3D grid ' + gs + '\xD7' + gs + ' mm', tl.sx + 4, tl.sy - 3);
  ctx.restore();
}

function drawGrid() {
  const W = canvas.width, H = canvas.height;
  const tl = screenToWorld(0, 0);
  const br = screenToWorld(W, H);

  function drawLines(step, color) {
    ctx.strokeStyle = color;
    ctx.lineWidth   = 0.5;
    ctx.beginPath();
    const x0 = Math.floor(tl.wx / step) * step;
    const x1 = Math.ceil(br.wx  / step) * step;
    const y0 = Math.floor(br.wy / step) * step;
    const y1 = Math.ceil(tl.wy  / step) * step;
    for (let x = x0; x <= x1; x += step) {
      const s = worldToScreen(x, 0);
      ctx.moveTo(s.sx, 0); ctx.lineTo(s.sx, H);
    }
    for (let y = y0; y <= y1; y += step) {
      const s = worldToScreen(0, y);
      ctx.moveTo(0, s.sy); ctx.lineTo(W, s.sy);
    }
    ctx.stroke();
  }

  if (view.scale > 0.3) drawLines(GRID_MINOR, COLORS.gridMinor);
  drawLines(GRID_MAJOR, COLORS.gridMajor);
}

function drawAxes() {
  const W = canvas.width, H = canvas.height;
  const ox = worldToScreen(0, 0);
  ctx.strokeStyle = COLORS.axis;
  ctx.lineWidth   = 1;
  ctx.beginPath();
  ctx.moveTo(0, ox.sy); ctx.lineTo(W, ox.sy);
  ctx.moveTo(ox.sx, 0); ctx.lineTo(ox.sx, H);
  ctx.stroke();

  // Axis labels
  ctx.fillStyle = COLORS.axisText;
  ctx.font = '10px system-ui';
  ctx.fillText('X', W - 14, ox.sy - 5);
  ctx.fillText('Y', ox.sx + 5, 12);
  ctx.fillText('O', ox.sx + 3, ox.sy - 3);
}

function drawEntity(e, isSel, isHover) {
  const color = isSel ? COLORS.sel : (isHover ? COLORS.hover : COLORS.entity);
  ctx.strokeStyle = color;
  ctx.fillStyle   = color;
  ctx.lineWidth   = isSel ? 2 : 1.5;

  switch (e.type) {
    case 'point': {
      const p = worldToScreen(e.x, e.y);
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, isSel ? 5 : 3.5, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'line': {
      const p1 = worldToScreen(e.x1, e.y1), p2 = worldToScreen(e.x2, e.y2);
      ctx.beginPath(); ctx.moveTo(p1.sx, p1.sy); ctx.lineTo(p2.sx, p2.sy); ctx.stroke();
      // Endpoint dots
      [p1, p2].forEach(p => {
        ctx.beginPath(); ctx.arc(p.sx, p.sy, 2.5, 0, Math.PI * 2); ctx.fill();
      });
      // Dimension if selected
      if (isSel) {
        const len = Math.hypot(e.x2 - e.x1, e.y2 - e.y1).toFixed(2);
        const mx = (p1.sx + p2.sx) / 2, my = (p1.sy + p2.sy) / 2;
        drawDimLabel(mx, my - 10, `${len}`);
      }
      break;
    }
    case 'rect': {
      const p1 = worldToScreen(e.x1, e.y1), p2 = worldToScreen(e.x2, e.y2);
      const rx = Math.min(p1.sx, p2.sx), ry = Math.min(p1.sy, p2.sy);
      const rw = Math.abs(p2.sx - p1.sx), rh = Math.abs(p2.sy - p1.sy);
      ctx.strokeRect(rx, ry, rw, rh);
      const _COT = 18;
      _skDrawCot(rx, ry + rh + _COT, rx + rw, ry + rh + _COT,
                 Math.abs(e.x2-e.x1).toFixed(1), isSel);   // W below
      _skDrawCot(rx + rw + _COT, ry, rx + rw + _COT, ry + rh,
                 Math.abs(e.y2-e.y1).toFixed(1), isSel);   // H right
      break;
    }
    case 'circle': {
      const pc = worldToScreen(e.cx, e.cy), rs = wdist(e.r);
      ctx.beginPath(); ctx.arc(pc.sx, pc.sy, rs, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.arc(pc.sx, pc.sy, 2.5, 0, Math.PI * 2); ctx.fill();
      // Radius cot at 45° (top-right)
      const _C45 = 0.7071;
      _skDrawCot(pc.sx, pc.sy,
                 pc.sx + rs * _C45, pc.sy - rs * _C45,
                 `R ${e.r.toFixed(1)}`, isSel);
      break;
    }
    case 'arc': {
      const pc = worldToScreen(e.cx, e.cy), rs = wdist(e.r);
      ctx.beginPath(); ctx.arc(pc.sx, pc.sy, rs, -e.a1, -e.a2, e.ccw); ctx.stroke();
      const sp = arcStartPoint(e), ep = arcEndPoint(e);
      [sp, ep].forEach(p => {
        const ps = worldToScreen(p.x, p.y);
        ctx.beginPath(); ctx.arc(ps.sx, ps.sy, 2, 0, Math.PI * 2); ctx.fill();
      });
      break;
    }
    case 'bezier': {
      const p0 = worldToScreen(e.x0, e.y0), p1 = worldToScreen(e.x1, e.y1);
      const p2 = worldToScreen(e.x2, e.y2), p3 = worldToScreen(e.x3, e.y3);
      ctx.beginPath();
      ctx.moveTo(p0.sx, p0.sy);
      ctx.bezierCurveTo(p1.sx, p1.sy, p2.sx, p2.sy, p3.sx, p3.sy);
      ctx.stroke();
      [p0, p3].forEach(p => { ctx.beginPath(); ctx.arc(p.sx, p.sy, 2.5, 0, Math.PI * 2); ctx.fill(); });
      if (isSel) {
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = COLORS.constr;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(p0.sx, p0.sy); ctx.lineTo(p1.sx, p1.sy);
        ctx.moveTo(p3.sx, p3.sy); ctx.lineTo(p2.sx, p2.sy);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = COLORS.constr;
        [p1, p2].forEach(p => { ctx.beginPath(); ctx.arc(p.sx, p.sy, 3, 0, Math.PI * 2); ctx.fill(); });
        ctx.restore();
        const len = bezierLength(e).toFixed(2);
        const mid = bezierPointAt(e, 0.5);
        const pm  = worldToScreen(mid.x, mid.y);
        drawDimLabel(pm.sx, pm.sy - 10, `${len}`);
      }
      break;
    }
  }

  // Constraint badges
  if (e.constraints && e.constraints.length) {
    const cp = entityCenterScreen(e);
    ctx.fillStyle = COLORS.constr;
    ctx.font = '8px system-ui';
    ctx.fillText(e.constraints.map(c => c[0].toUpperCase()).join(' '), cp.sx + 6, cp.sy - 4);
  }
}

function entityCenterScreen(e) {
  switch (e.type) {
    case 'point':  return worldToScreen(e.x, e.y);
    case 'line':   return worldToScreen((e.x1+e.x2)/2, (e.y1+e.y2)/2);
    case 'rect':   return worldToScreen((e.x1+e.x2)/2, (e.y1+e.y2)/2);
    case 'circle':
    case 'arc':    return worldToScreen(e.cx, e.cy);
    case 'bezier': { const m = bezierPointAt(e, 0.5); return worldToScreen(m.x, m.y); }
    default:       return { sx: 0, sy: 0 };
  }
}

function drawDimLabel(sx, sy, text) {
  ctx.save();
  ctx.font = 'bold 10px "JetBrains Mono", Consolas, monospace';
  const w = ctx.measureText(text).width;
  ctx.fillStyle = COLORS.dimBg;
  ctx.fillRect(sx - w/2 - 3, sy - 10, w + 6, 13);
  ctx.fillStyle = COLORS.dimText;
  ctx.textAlign = 'center';
  ctx.fillText(text, sx, sy);
  ctx.restore();
}

function drawTemp() {
  if (!drawState) return;
  const { wx: mx, wy: my } = snapInfo || mouse;

  ctx.strokeStyle = COLORS.temp;
  ctx.fillStyle   = COLORS.temp;
  ctx.lineWidth   = 1;
  ctx.setLineDash([5, 4]);

  switch (activeTool) {
    case 'line': {
      const p1 = worldToScreen(drawState.x1, drawState.y1);
      const p2 = worldToScreen(mx, my);
      ctx.beginPath(); ctx.moveTo(p1.sx, p1.sy); ctx.lineTo(p2.sx, p2.sy); ctx.stroke();
      ctx.setLineDash([]);
      // Start point
      ctx.beginPath(); ctx.arc(p1.sx, p1.sy, 3, 0, Math.PI*2); ctx.fill();
      const len = Math.hypot(mx - drawState.x1, my - drawState.y1).toFixed(2);
      const ang = (Math.atan2(my - drawState.y1, mx - drawState.x1) * 180 / Math.PI).toFixed(1);
      drawDimLabel((p1.sx+p2.sx)/2, (p1.sy+p2.sy)/2 - 12, `${len}  ${ang}°`);
      break;
    }
    case 'rect': {
      const p1 = worldToScreen(drawState.x1, drawState.y1);
      const p2 = worldToScreen(mx, my);
      ctx.strokeRect(Math.min(p1.sx,p2.sx), Math.min(p1.sy,p2.sy),
                     Math.abs(p2.sx-p1.sx), Math.abs(p2.sy-p1.sy));
      break;
    }
    case 'circle': {
      const pc = worldToScreen(drawState.cx, drawState.cy);
      const r  = wdist(Math.hypot(mx - drawState.cx, my - drawState.cy));
      ctx.beginPath(); ctx.arc(pc.sx, pc.sy, r, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(pc.sx, pc.sy, 3, 0, Math.PI*2); ctx.fill();
      drawDimLabel(pc.sx, pc.sy - r - 10, `r=${(r/view.scale).toFixed(2)}`);
      break;
    }
    case 'arc': {
      if (drawState.phase === 1) {
        const p1 = worldToScreen(drawState.x1, drawState.y1);
        const p2 = worldToScreen(mx, my);
        ctx.beginPath(); ctx.moveTo(p1.sx, p1.sy); ctx.lineTo(p2.sx, p2.sy); ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath(); ctx.arc(p1.sx, p1.sy, 3, 0, Math.PI*2); ctx.fill();
      } else if (drawState.phase === 2) {
        ctx.setLineDash([]);
        const arc = arcFrom3Points(drawState.x1, drawState.y1, drawState.x2, drawState.y2, mx, my);
        if (arc) {
          const pc = worldToScreen(arc.cx, arc.cy);
          ctx.strokeStyle = COLORS.temp;
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(pc.sx, pc.sy, wdist(arc.r), -arc.a1, -arc.a2, arc.ccw); ctx.stroke();
        }
      }
      break;
    }
    case 'bezier': {
      ctx.setLineDash([]);
      if (drawState.phase === 1) {
        const p0 = worldToScreen(drawState.x0, drawState.y0);
        const p3 = worldToScreen(mx, my);
        ctx.beginPath(); ctx.moveTo(p0.sx, p0.sy); ctx.lineTo(p3.sx, p3.sy); ctx.stroke();
        ctx.beginPath(); ctx.arc(p0.sx, p0.sy, 3, 0, Math.PI*2); ctx.fill();
      } else if (drawState.phase === 2) {
        const p0 = worldToScreen(drawState.x0, drawState.y0);
        const p3 = worldToScreen(drawState.x3, drawState.y3);
        const pm = worldToScreen(mx, my);
        ctx.beginPath();
        ctx.moveTo(p0.sx, p0.sy);
        ctx.quadraticCurveTo(pm.sx, pm.sy, p3.sx, p3.sy);
        ctx.stroke();
        ctx.beginPath(); ctx.arc(p0.sx, p0.sy, 3, 0, Math.PI*2); ctx.arc(p3.sx, p3.sy, 3, 0, Math.PI*2); ctx.fill();
      } else if (drawState.phase === 3) {
        const p0 = worldToScreen(drawState.x0, drawState.y0);
        const p1 = worldToScreen(drawState.x1, drawState.y1);
        const p3 = worldToScreen(drawState.x3, drawState.y3);
        const p2 = worldToScreen(mx, my);
        ctx.beginPath();
        ctx.moveTo(p0.sx, p0.sy);
        ctx.bezierCurveTo(p1.sx, p1.sy, p2.sx, p2.sy, p3.sx, p3.sy);
        ctx.stroke();
        ctx.beginPath(); ctx.arc(p0.sx, p0.sy, 3, 0, Math.PI*2); ctx.arc(p3.sx, p3.sy, 3, 0, Math.PI*2); ctx.fill();
      }
      break;
    }
  }
  ctx.setLineDash([]);
}

function drawSnapIndicator(snap) {
  const p = worldToScreen(snap.wx, snap.wy);

  if (snap.type === 'close') {
    ctx.strokeStyle = COLORS.close;
    ctx.lineWidth   = 2;
    ctx.beginPath(); ctx.arc(p.sx, p.sy, 8, 0, Math.PI*2); ctx.stroke();
    ctx.beginPath(); ctx.arc(p.sx, p.sy, 3, 0, Math.PI*2); ctx.stroke();
    return;
  }

  ctx.strokeStyle = COLORS.snap;
  ctx.lineWidth   = 1;

  switch (snap.type) {
    case 'endpoint':
      ctx.strokeRect(p.sx - 5, p.sy - 5, 10, 10);
      break;
    case 'midpoint':
      ctx.beginPath();
      ctx.moveTo(p.sx - 5, p.sy + 5);
      ctx.lineTo(p.sx, p.sy - 5);
      ctx.lineTo(p.sx + 5, p.sy + 5);
      ctx.closePath(); ctx.stroke();
      break;
    case 'center':
      ctx.beginPath(); ctx.arc(p.sx, p.sy, 5, 0, Math.PI*2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(p.sx - 7, p.sy); ctx.lineTo(p.sx + 7, p.sy); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(p.sx, p.sy - 7); ctx.lineTo(p.sx, p.sy + 7); ctx.stroke();
      break;
    case 'grid':
      ctx.beginPath();
      ctx.moveTo(p.sx - 4, p.sy); ctx.lineTo(p.sx + 4, p.sy);
      ctx.moveTo(p.sx, p.sy - 4); ctx.lineTo(p.sx, p.sy + 4);
      ctx.stroke();
      break;
    case 'intersection':   // [V4.7.3] croix en X, distincte de la croix droite de la grille
      ctx.beginPath();
      ctx.moveTo(p.sx - 6, p.sy - 6); ctx.lineTo(p.sx + 6, p.sy + 6);
      ctx.moveTo(p.sx + 6, p.sy - 6); ctx.lineTo(p.sx - 6, p.sy + 6);
      ctx.stroke();
      break;
  }
}

// ────────────────────────────────────────────────────────────
//  UI UPDATES
// ────────────────────────────────────────────────────────────
function updateEntityList() {
  const list = document.getElementById('sk-entity-list');
  if (!entities.length) { list.innerHTML = '<div class="empty-hint">No entities yet</div>'; return; }
  list.innerHTML = entities.map(e => {
    const dotClass = `dot-${e.type === 'point' ? 'line' : e.type}`;
    const label = entityLabel(e);
    return `<div class="entity-item${selected.has(e.id)?' selected':''}" onclick="SK.selectEntity(${e.id})">
      <div class="entity-dot ${dotClass}"></div>${label}</div>`;
  }).join('');
}

function entityLabel(e) {
  switch (e.type) {
    case 'point':  return `Pt #${e.id}`;
    case 'line':   return `Ln #${e.id}`;
    case 'rect':   return `Rc #${e.id}`;
    case 'circle': return `Ci #${e.id} r=${e.r.toFixed(1)}`;
    case 'arc':    return `Ar #${e.id}`;
    case 'bezier': return `Bz #${e.id}`;
    default: return `#${e.id}`;
  }
}

function selectEntity(id) {
  selected.clear(); selected.add(id);
  updateProps(); updateEntityList(); render();
}

function updateProps() {
  updateEntityList();
  const box = document.getElementById('sk-props-content');
  if (!selected.size) { box.innerHTML = '<div class="empty-hint">Select an entity</div>'; return; }
  const e = entities.find(en => selected.has(en.id));
  if (!e) { box.innerHTML = '<div class="empty-hint">Select an entity</div>'; return; }

  let rows = '';
  const field = (label, key, val) =>
    `<div class="prop-row"><span class="prop-label">${label}</span>
     <input class="prop-val" value="${parseFloat(val).toFixed(3)}"
       onchange="SK.updateProp(${e.id},'${key}',this.value)"></div>`;

  switch (e.type) {
    case 'point':  rows = field('X', 'x', e.x) + field('Y', 'y', e.y); break;
    case 'line':   rows = field('X1','x1',e.x1)+field('Y1','y1',e.y1)+field('X2','x2',e.x2)+field('Y2','y2',e.y2); break;
    case 'rect': { const _rx=Math.min(e.x1,e.x2),_ry=Math.min(e.y1,e.y2); rows=field('X','rx',_rx)+field('Y','ry',_ry)+field('W','rw',Math.abs(e.x2-e.x1))+field('H','rh',Math.abs(e.y2-e.y1)); } break;
    case 'circle': rows = field('CX','cx',e.cx)+field('CY','cy',e.cy)+field('R','r',e.r); break;
    case 'arc':    rows = field('CX','cx',e.cx)+field('CY','cy',e.cy)+field('R','r',e.r); break;
    case 'bezier':
      rows = field('X0','x0',e.x0)+field('Y0','y0',e.y0)+field('X1','x1',e.x1)+field('Y1','y1',e.y1)+
             field('X2','x2',e.x2)+field('Y2','y2',e.y2)+field('X3','x3',e.x3)+field('Y3','y3',e.y3);
      break;
  }
  box.innerHTML = `<div style="color:var(--text-dim);font-size:10px;margin-bottom:4px;font-weight:700;letter-spacing:0.05em">${e.type.toUpperCase()} #${e.id}</div>${rows}`;
}

function updateProp(id, key, val) {
  const e = entities.find(en => en.id === id);
  if (!e) return;
  const _u = _skSnapshot();   // [V4.7.3] undo — éditer une cote au clavier s'annule aussi
  const v = parseFloat(val);
  if (!Number.isFinite(v)) {
    updateProps(); _skHint('Enter a finite number.'); return;
  }
  if (e.type === 'rect' && (key === 'rx' || key === 'ry' || key === 'rw' || key === 'rh')) {
    const x1 = Math.min(e.x1, e.x2), x2 = Math.max(e.x1, e.x2);
    const y1 = Math.min(e.y1, e.y2), y2 = Math.max(e.y1, e.y2);
    if      (key === 'rx') { const d = v - x1; e.x1 += d; e.x2 += d; }
    else if (key === 'ry') { const d = v - y1; e.y1 += d; e.y2 += d; }
    else if (key === 'rw') { e.x1 = x1; e.x2 = x1 + Math.max(0.1, v); }
    else if (key === 'rh') { e.y1 = y1; e.y2 = y1 + Math.max(0.1, v); }
  } else {
    e[key] = v;
  }
  _skCommit(_u);
  updateProps(); render();
}

function updateStatusCount() {
  document.getElementById('sk-sb-count').textContent = entities.length;
}

// ────────────────────────────────────────────────────────────
//  CONSTRAINTS
// ────────────────────────────────────────────────────────────
// [V4.7.2] Avant : seuls 'horizontal' et 'vertical' agissaient réellement ; les 6
// autres boutons se contentaient d'empiler une étiquette dans e.constraints —
// le bouton s'allumait, la géométrie ne bougeait pas. Ils sont maintenant tous
// appliqués immédiatement, dans l'esprit du module : application directe, PAS de
// solveur itératif (pas de résolution simultanée d'un système de contraintes —
// une contrainte s'applique au moment du clic et n'est pas re-maintenue ensuite
// si l'entité est déplacée après coup). C'est volontaire : un vrai solveur est un
// chantier disproportionné ici, et ce comportement-là est déjà celui qu'avaient
// horizontal/vertical depuis le début.
//
// Convention multi-sélection : la PREMIÈRE entité sélectionnée est la RÉFÉRENCE,
// elle ne bouge pas ; les suivantes s'y alignent. Une entité marquée 'fixed'
// n'est jamais déplacée, ni par une contrainte ni par un drag souris.
function _skIsFixed(e) { return !!(e && e.constraints && e.constraints.includes('fixed')); }
function _skHint(msg) {
  const el = document.getElementById('sk-hint-text');
  if (el) el.textContent = msg;
}
// Points d'ancrage significatifs (≠ entityPoints : exclut les poignées de Bézier)
function _skAnchors(e) {
  switch (e.type) {
    case 'point':  return [[e.x, e.y]];
    case 'line':   return [[e.x1, e.y1], [e.x2, e.y2]];
    case 'rect':   return [[e.x1, e.y1], [e.x2, e.y1], [e.x2, e.y2], [e.x1, e.y2]];
    case 'circle': return [[e.cx, e.cy]];
    case 'arc': {
      const p1 = arcStartPoint(e), p2 = arcEndPoint(e);
      return [[p1.x, p1.y], [p2.x, p2.y]];
    }
    case 'bezier': return [[e.x0, e.y0], [e.x3, e.y3]];
    default: return [];
  }
}
// Angle ramené dans ]-π, π] — pour comparer deux directions sans saut de 2π
function _skWrapPi(v) {
  let x = v % (Math.PI * 2);
  if (x >  Math.PI) x -= Math.PI * 2;
  if (x < -Math.PI) x += Math.PI * 2;
  return x;
}
// Fait pivoter une ligne autour de son milieu jusqu'à l'angle voulu, en gardant
// sa longueur ET en choisissant celle des deux orientations (a ou a+π) la plus
// proche de l'actuelle — sinon appliquer "parallèle" retournerait la ligne bout
// pour bout une fois sur deux, ce qui casserait les chaînes déjà tracées.
function _skRotateLineTo(e, ang) {
  const mx = (e.x1 + e.x2) / 2, my = (e.y1 + e.y2) / 2;
  const L   = Math.hypot(e.x2 - e.x1, e.y2 - e.y1);
  if (L < 1e-9) return;
  const cur = Math.atan2(e.y2 - e.y1, e.x2 - e.x1);
  const a   = Math.abs(_skWrapPi(cur - ang)) <= Math.abs(_skWrapPi(cur - ang - Math.PI))
            ? ang : ang + Math.PI;
  e.x1 = mx - L / 2 * Math.cos(a); e.y1 = my - L / 2 * Math.sin(a);
  e.x2 = mx + L / 2 * Math.cos(a); e.y2 = my + L / 2 * Math.sin(a);
}
// Mesure caractéristique : longueur (ligne) ou rayon (cercle/arc)
function _skMeasure(e) {
  if (e.type === 'line')   return { kind: 'len', v: Math.hypot(e.x2 - e.x1, e.y2 - e.y1) };
  if (e.type === 'circle' || e.type === 'arc') return { kind: 'rad', v: e.r };
  return null;
}
function _skSetMeasure(e, m) {
  if (m.kind === 'len' && e.type === 'line') {
    const L = Math.hypot(e.x2 - e.x1, e.y2 - e.y1);
    if (L < 1e-9) return false;
    e.x2 = e.x1 + (e.x2 - e.x1) / L * m.v;   // garde le point de départ et la direction
    e.y2 = e.y1 + (e.y2 - e.y1) / L * m.v;
    return true;
  }
  if (m.kind === 'rad' && (e.type === 'circle' || e.type === 'arc')) { e.r = m.v; return true; }
  return false;
}
// Déplace l'entité e pour que son ancrage le plus proche vienne sur celui de ref.
// Ligne/Bézier : seule l'extrémité concernée bouge (la poignée Bézier suit, sinon
// la tangente de départ partirait n'importe où). Arc/cercle/rect/point : translation
// complète, car déplacer un seul point déformerait l'entité.
function _skSnapTogether(ref, e) {
  const A = _skAnchors(ref), B = _skAnchors(e);
  if (!A.length || !B.length) return false;
  let best = null;
  for (const a of A) for (const b of B) {
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (!best || d < best.d) best = { d, a, b };
  }
  const dx = best.a[0] - best.b[0], dy = best.a[1] - best.b[1];
  const near = (px, py) => Math.hypot(px - best.b[0], py - best.b[1]) < 1e-9;
  switch (e.type) {
    case 'point': e.x += dx; e.y += dy; break;
    case 'line':
      if (near(e.x1, e.y1)) { e.x1 += dx; e.y1 += dy; }
      else                  { e.x2 += dx; e.y2 += dy; }
      break;
    case 'bezier':
      if (near(e.x0, e.y0)) { e.x0 += dx; e.y0 += dy; e.x1 += dx; e.y1 += dy; }
      else                  { e.x3 += dx; e.y3 += dy; e.x2 += dx; e.y2 += dy; }
      break;
    case 'circle': case 'arc': e.cx += dx; e.cy += dy; break;
    case 'rect': e.x1 += dx; e.y1 += dy; e.x2 += dx; e.y2 += dy; break;
    default: return false;
  }
  return true;
}

function applyConstraint(type) {
  const ents = [...selected].map(id => entities.find(en => en.id === id)).filter(Boolean);
  if (!ents.length) { _skHint('Select at least one entity first.'); return; }
  const _u = _skSnapshot();   // [V4.7.3] undo — _skCommit ignore les cas sans effet
  const ref  = ents[0];
  const rest = ents.slice(1);
  const tag  = (e, t) => { if (!e.constraints.includes(t)) e.constraints.push(t); };
  let n = 0;

  switch (type) {
    // 'fixed' est la seule contrainte à 1 entité, et la seule qui bascule
    case 'fixed':
      for (const e of ents) {
        const i = e.constraints.indexOf('fixed');
        if (i >= 0) e.constraints.splice(i, 1); else e.constraints.push('fixed');
      }
      _skHint(`Fixed toggled on ${ents.length} entity(ies) — they no longer move on drag.`);
      break;

    case 'horizontal':
    case 'vertical':
      for (const e of ents) {
        if (e.type !== 'line' || _skIsFixed(e)) continue;
        if (type === 'horizontal') e.y2 = e.y1; else e.x2 = e.x1;
        tag(e, type); n++;
      }
      _skHint(n ? `${type} applied to ${n} line(s).` : `${type}: select at least one non-fixed line.`);
      break;

    case 'equal': {
      if (rest.length < 1) { _skHint('Equal: select 2+ entities — the first one is the reference.'); break; }
      const m = _skMeasure(ref);
      if (!m) { _skHint('Equal: the reference must be a line, a circle or an arc.'); break; }
      for (const e of rest) {
        if (_skIsFixed(e)) continue;
        if (_skSetMeasure(e, m)) { tag(e, 'equal'); n++; }
      }
      if (n) tag(ref, 'equal');
      _skHint(n ? `Equal: ${n} entity(ies) matched to ${m.kind === 'len' ? 'length' : 'radius'} ${m.v.toFixed(2)}.`
                : 'Equal: no compatible entity (line↔line, or circle/arc↔circle/arc).');
      break;
    }

    case 'parallel':
    case 'perp': {
      if (rest.length < 1) { _skHint('Parallel/Perp: select 2+ entities — the first one is the reference.'); break; }
      if (ref.type !== 'line') { _skHint('Parallel/Perp: the reference (first selected) must be a line.'); break; }
      const base = Math.atan2(ref.y2 - ref.y1, ref.x2 - ref.x1)
                 + (type === 'perp' ? Math.PI / 2 : 0);
      for (const e of rest) {
        if (e.type !== 'line' || _skIsFixed(e)) continue;
        _skRotateLineTo(e, base); tag(e, type); n++;
      }
      if (n) tag(ref, type);
      _skHint(n ? `${type === 'perp' ? 'Perpendicular' : 'Parallel'} applied to ${n} line(s).`
                : 'Parallel/Perp: no other non-fixed line selected.');
      break;
    }

    case 'tangent': {
      const line = ents.find(e => e.type === 'line');
      const circ = ents.find(e => e.type === 'circle' || e.type === 'arc');
      if (!line || !circ) { _skHint('Tangent: select one line AND one circle/arc.'); break; }
      if (_skIsFixed(line)) { _skHint('Tangent: that line is fixed — unfix it first.'); break; }
      const dx = line.x2 - line.x1, dy = line.y2 - line.y1;
      const L  = Math.hypot(dx, dy);
      if (L < 1e-9) { _skHint('Tangent: degenerate line.'); break; }
      // Translation de la ligne le long de sa propre normale jusqu'à ce que sa
      // distance au centre vaille exactement r. On garde le côté d'origine
      // (signe de d) pour ne pas faire sauter la ligne de l'autre côté du cercle.
      const nx = -dy / L, ny = dx / L;
      const d  = (circ.cx - line.x1) * nx + (circ.cy - line.y1) * ny;
      const s  = d - (d >= 0 ? 1 : -1) * circ.r;
      line.x1 += nx * s; line.y1 += ny * s;
      line.x2 += nx * s; line.y2 += ny * s;
      tag(line, 'tangent'); tag(circ, 'tangent');
      _skHint(`Tangent: line moved onto the circle (r=${circ.r.toFixed(2)}).`);
      break;
    }

    case 'coincident': {
      if (rest.length < 1) { _skHint('Coincident: select 2+ entities — the first one is the reference.'); break; }
      for (const e of rest) {
        if (_skIsFixed(e)) continue;
        if (_skSnapTogether(ref, e)) { tag(e, 'coincident'); n++; }
      }
      if (n) tag(ref, 'coincident');
      _skHint(n ? `Coincident: ${n} entity(ies) snapped onto the reference.`
                : 'Coincident: no movable entity to snap.');
      break;
    }

    default:
      for (const e of ents) tag(e, type);
      break;
  }
  _skCommit(_u);
  updateProps(); updateEntityList(); render();
}

// ────────────────────────────────────────────────────────────
//  SNAP TOGGLES
// ────────────────────────────────────────────────────────────
function toggleSnap(key, el) {
  snaps[key] = !snaps[key];
  el.classList.toggle('on', snaps[key]);
}

// ────────────────────────────────────────────────────────────
//  VIEW CONTROLS
// ────────────────────────────────────────────────────────────
function fitView() {
  if (!entities.length) {
    // Frame the 3D workspace footprint when the sketch has no entities yet.
    const W = canvas.width, H = canvas.height;
    const gs = typeof GS === 'number' && GS > 0 ? GS : 220;
    const pad = 48;
    view = {
      x: W / 2,
      y: H / 2,
      scale: Math.max(0.05, Math.min((W - 2 * pad) / gs, (H - 2 * pad) / gs, 50)),
    };
    document.getElementById('sk-sb-zoom').textContent = Math.round(view.scale * 100) + '%';
    render();
    return;
  }
  let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
  for (const e of entities) {
    for (const [px, py] of entityPoints(e)) {
      minx = Math.min(minx, px); maxx = Math.max(maxx, px);
      miny = Math.min(miny, py); maxy = Math.max(maxy, py);
    }
    if (e.type === 'circle' || e.type === 'arc') {
      minx = Math.min(minx, e.cx - e.r); maxx = Math.max(maxx, e.cx + e.r);
      miny = Math.min(miny, e.cy - e.r); maxy = Math.max(maxy, e.cy + e.r);
    }
  }
  const W = canvas.width, H = canvas.height;
  const pad = 60;
  const sx = (W - pad*2) / (maxx - minx || 1);
  const sy = (H - pad*2) / (maxy - miny || 1);
  view.scale = Math.min(sx, sy, 50);
  view.x = W/2 - ((minx + maxx) / 2) * view.scale;
  view.y = H/2 + ((miny + maxy) / 2) * view.scale;
  document.getElementById('sk-sb-zoom').textContent = Math.round(view.scale * 100) + '%';
  render();
}

function toggleGrid() {
  showGrid = !showGrid;
  document.getElementById('sk-btn-grid').classList.toggle('active', showGrid);
  render();
}

// ────────────────────────────────────────────────────────────
//  EXPORT NASSSCRIPT
// ────────────────────────────────────────────────────────────
function exportNass() {
  if (!entities.length) { alert('No entities to export.'); return; }
  let lines = ['// NASSCAD 2D Sketch — exported from Sketcher v0.1', ''];
  for (const e of entities) {
    switch (e.type) {
      case 'point':
        lines.push(`Sketch.Point({ x:${e.x.toFixed(3)}, y:${e.y.toFixed(3)} });`); break;
      case 'line':
        lines.push(`Sketch.Line({ x1:${e.x1.toFixed(3)}, y1:${e.y1.toFixed(3)}, x2:${e.x2.toFixed(3)}, y2:${e.y2.toFixed(3)} });`); break;
      case 'rect':
        lines.push(`Sketch.Rect({ x1:${e.x1.toFixed(3)}, y1:${e.y1.toFixed(3)}, x2:${e.x2.toFixed(3)}, y2:${e.y2.toFixed(3)} });`); break;
      case 'circle':
        lines.push(`Sketch.Circle({ cx:${e.cx.toFixed(3)}, cy:${e.cy.toFixed(3)}, r:${e.r.toFixed(3)} });`); break;
      case 'arc':
        lines.push(`Sketch.Arc({ cx:${e.cx.toFixed(3)}, cy:${e.cy.toFixed(3)}, r:${e.r.toFixed(3)}, a1:${e.a1.toFixed(4)}, a2:${e.a2.toFixed(4)}, ccw:${!!e.ccw} });`); break;
      case 'bezier':
        lines.push(`Sketch.Bezier({ x0:${e.x0.toFixed(3)}, y0:${e.y0.toFixed(3)}, x1:${e.x1.toFixed(3)}, y1:${e.y1.toFixed(3)}, x2:${e.x2.toFixed(3)}, y2:${e.y2.toFixed(3)}, x3:${e.x3.toFixed(3)}, y3:${e.y3.toFixed(3)} });`); break;
    }
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'sketch.nass';
  a.click();
}

// ────────────────────────────────────────────────────────────
//  TOOLBAR CLICK BINDINGS
// ────────────────────────────────────────────────────────────
_skRoot.querySelectorAll('.tool-btn[data-tool]').forEach(btn => {
  btn.addEventListener('click', () => setTool(btn.dataset.tool));
});

// ════════════════════════════════════════════════════════════════════════════
//  NASSCAD INTEGRATION LAYER — open/close + edit round-trip + extrusion pipeline
//  (_skRoot / _skOpen are declared at the top of the IIFE)
// ════════════════════════════════════════════════════════════════════════════
let _skEditObj = null;   // object being re-edited (null = create-new)
function _skClone(o){ return JSON.parse(JSON.stringify(o)); }

// ── Entity drag state + apply ─────────────────────────────────────────────
let _skDrag = null;   // { startWx, startWy, moved, snap:[...cloned entities] }
function _skApplyDrag(dx, dy) {
  for (const snap of _skDrag.snap) {
    const e = entities.find(en => en.id === snap.id);
    if (!e) continue;
    if (_skIsFixed(e)) continue;   // [V4.7.2] la contrainte 'fixed' bloque le drag
    switch (e.type) {
      case 'point':
        e.x = snap.x + dx; e.y = snap.y + dy; break;
      case 'line': case 'rect':
        e.x1 = snap.x1+dx; e.y1 = snap.y1+dy;
        e.x2 = snap.x2+dx; e.y2 = snap.y2+dy; break;
      case 'circle': case 'arc':
        e.cx = snap.cx+dx; e.cy = snap.cy+dy; break;
      case 'bezier':
        e.x0=snap.x0+dx; e.y0=snap.y0+dy;
        e.x1=snap.x1+dx; e.y1=snap.y1+dy;
        e.x2=snap.x2+dx; e.y2=snap.y2+dy;
        e.x3=snap.x3+dx; e.y3=snap.y3+dy; break;
    }
  }
}

// ── Numeric dimension input ──────────────────────────────────────────────────
let _skNumBuf = '';
function _skNumShow() {
  const el = document.getElementById('sk-dim-input');
  if (!el) return;
  if (!drawState || !_skNumBuf) {
    el.classList.remove('sk-dim-active'); el.innerHTML = ''; return;
  }
  el.classList.add('sk-dim-active');
  const vals = _skNumBuf.split(',');
  let html = '';
  switch (activeTool) {
    case 'rect':
      html = `W <span class="sk-dim-field">${vals[0]||''}</span>`
           + (vals.length > 1 ? `  H <span class="sk-dim-field">${vals[1]}</span>` : '  ,H')
           + ` <span class="sk-dim-cursor"></span>`
           + `  <span style="opacity:.45;font-size:10px">Enter=commit · Esc=cancel</span>`;
      break;
    case 'circle':
      html = `R <span class="sk-dim-field">${vals[0]||''}</span>`
           + `<span class="sk-dim-cursor"></span>`
           + `  <span style="opacity:.45;font-size:10px">Enter=commit · Esc=cancel</span>`;
      break;
    case 'line':
      html = `L <span class="sk-dim-field">${vals[0]||''}</span>`
           + (vals.length > 1 ? `  A° <span class="sk-dim-field">${vals[1]}</span>` : '  ,A°')
           + `<span class="sk-dim-cursor"></span>`
           + `  <span style="opacity:.45;font-size:10px">Enter=commit · Esc=cancel</span>`;
      break;
    default:
      html = `<span class="sk-dim-field">${_skNumBuf}</span><span class="sk-dim-cursor"></span>`;
  }
  el.innerHTML = html;
}
function _skNumCommit() {
  if (!drawState || !_skNumBuf) return;
  const vals = _skNumBuf.split(',').map(v => parseFloat(v));
  const { wx: mx, wy: my } = snapInfo || mouse;
  switch (activeTool) {
    case 'rect': {
      const W = Math.abs(vals[0] || 0), H = Math.abs(isNaN(vals[1]) ? W : vals[1]);
      if (W < 0.01) break;
      addEntity({ type:'rect', x1:drawState.x1, y1:drawState.y1,
                  x2:drawState.x1 + W, y2:drawState.y1 + H });
      drawState = null; break;
    }
    case 'circle': {
      const R = Math.abs(vals[0] || 0);
      if (R < 0.01) break;
      addEntity({ type:'circle', cx:drawState.cx, cy:drawState.cy, r:R });
      drawState = null; break;
    }
    case 'line': {
      const L = Math.abs(vals[0] || 0);
      if (L < 0.01) break;
      // angle: explicit (deg) or current mouse direction
      const A = (!isNaN(vals[1]))
        ? (vals[1] * Math.PI / 180)
        : Math.atan2(my - drawState.y1, mx - drawState.x1);
      const ex = drawState.x1 + L * Math.cos(A);
      const ey = drawState.y1 + L * Math.sin(A);
      addEntity({ type:'line', x1:drawState.x1, y1:drawState.y1, x2:ex, y2:ey });
      if (chain) chain.links++;
      drawState = { phase:1, x1:ex, y1:ey };  // continue chain from end-point
      break;
    }
  }
  _skNumBuf = ''; _skNumShow(); render();
}

// ── CAO-style dimension line : two screen points + label ─────────────────
function _skDrawCot(x1s, y1s, x2s, y2s, label, isSel) {
  const dxs = x2s - x1s, dys = y2s - y1s;
  const lens = Math.hypot(dxs, dys);
  if (lens < 24) return;          // too small to draw
  const nx = dxs / lens, ny = dys / lens;   // unit along cot
  const ARROW = 6;                // arrowhead size px

  ctx.save();
  // colour + opacity : bright accent when selected, dim ghost otherwise
  const cotCol = isSel ? (COLORS.sel || '#4af') : (COLORS.dimText || '#888');
  ctx.strokeStyle = cotCol; ctx.fillStyle = cotCol;
  ctx.lineWidth   = isSel ? 1.2 : 0.8;
  ctx.globalAlpha = isSel ? 0.92 : 0.35;
  ctx.setLineDash([]);

  // Dimension line
  ctx.beginPath();
  ctx.moveTo(x1s, y1s); ctx.lineTo(x2s, y2s);
  ctx.stroke();

  // Arrowheads (filled triangles, pointing inward)
  const drawArrow = (ax, ay, dx, dy) => {
    const px = -dy, py = dx;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(ax + dx * ARROW + px * ARROW * 0.38, ay + dy * ARROW + py * ARROW * 0.38);
    ctx.lineTo(ax + dx * ARROW - px * ARROW * 0.38, ay + dy * ARROW - py * ARROW * 0.38);
    ctx.closePath(); ctx.fill();
  };
  drawArrow(x1s, y1s,  nx,  ny);   // arrow at start pointing inward →
  drawArrow(x2s, y2s, -nx, -ny);   // arrow at end pointing inward ←

  // Label (reuse existing drawDimLabel, temporarily bump alpha)
  ctx.globalAlpha = isSel ? 1 : 0.55;
  const mx = (x1s + x2s) / 2, my = (y1s + y2s) / 2;
  // offset label perpendicular (away from entity)
  const perpX = -ny * 12, perpY = nx * 12;
  drawDimLabel(mx + perpX, my + perpY, label);

  ctx.globalAlpha = 1;
  ctx.restore();
}

function openSketcher(editObj) {
  // edit round-trip: reload the object's stored 2D sketch into the canvas
  _skEditObj = (editObj && editObj.genType === 'sketch' && editObj.genParams) ? editObj : null;
  if (_skEditObj && Array.isArray(_skEditObj.genParams.entities)) {
    entities = _skClone(_skEditObj.genParams.entities);
    selected.clear();
    nextId = entities.reduce((m, e) => Math.max(m, e.id || 0), 0) + 1;
    const dEl = document.getElementById('sk-depth');
    if (dEl && _skEditObj.genParams.depth > 0) dEl.value = _skEditObj.genParams.depth;
    updateEntityList(); updateProps(); updateStatusCount();
  }
  _skRoot.style.display = 'flex';
  _skOpen = true;
  resize();
  fitView();
  render();
}
function closeSketcher() {
  _skRoot.style.display = 'none';
  _skOpen = false;
}

// ── contour tracing : entities -> array of closed loops (tessellated 2D points)
const _SK_CIRC_SEG = 64, _SK_ARC_SEG = 48, _SK_BEZ_SEG = 32, _SK_WELD = 1e-3;

function _skTessArc(e) {
  let a1 = e.a1, a2 = e.a2;
  // sweep direction: ccw flag from arcFrom3Points
  if (e.ccw) { if (a2 < a1) a2 += Math.PI * 2; }
  else       { if (a2 > a1) a2 -= Math.PI * 2; }
  const pts = [];
  for (let i = 0; i <= _SK_ARC_SEG; i++) {
    const a = a1 + (a2 - a1) * (i / _SK_ARC_SEG);
    pts.push([e.cx + e.r * Math.cos(a), e.cy + e.r * Math.sin(a)]);
  }
  return pts;
}
function _skTessBez(e) {
  const pts = [];
  for (let i = 0; i <= _SK_BEZ_SEG; i++) {
    const p = bezierPointAt(e, i / _SK_BEZ_SEG);
    pts.push([p.x, p.y]);
  }
  return pts;
}
// an "edge" = ordered list of points with welded endpoints
function _skEdgePts(e) {
  switch (e.type) {
    case 'line':   return [[e.x1, e.y1], [e.x2, e.y2]];
    case 'arc':    return _skTessArc(e);
    case 'bezier': return _skTessBez(e);
    default: return null;
  }
}
function _skKey(p) {
  return Math.round(p[0] / _SK_WELD) + '|' + Math.round(p[1] / _SK_WELD);
}
// build closed loops from open edges (line/arc/bezier) by endpoint chaining.
// each edge = { pts, ent } ; each loop = { pts:[...], ents:[...] }
function _skTraceLoops(edges) {
  const loops = [];
  const used = new Array(edges.length).fill(false);
  const adj = new Map();
  edges.forEach((edge, ei) => {
    const pts = edge.pts;
    const a = _skKey(pts[0]), b = _skKey(pts[pts.length - 1]);
    (adj.get(a) || adj.set(a, []).get(a)).push({ ei, rev: false });
    (adj.get(b) || adj.set(b, []).get(b)).push({ ei, rev: true });
  });
  for (let start = 0; start < edges.length; start++) {
    if (used[start]) continue;
    let loop = [], ents = [];
    let ei = start, rev = false, guard = 0;
    const startKey = _skKey(edges[start].pts[0]);
    while (ei != null && guard++ < edges.length + 2) {
      if (used[ei]) break;
      used[ei] = true;
      let pts = edges[ei].pts;
      if (edges[ei].ent) ents.push(edges[ei].ent);
      if (rev) pts = pts.slice().reverse();
      for (let k = (loop.length ? 1 : 0); k < pts.length; k++) loop.push(pts[k]);
      const tailKey = _skKey(loop[loop.length - 1]);
      if (tailKey === startKey && loop.length > 2) break; // closed
      const cand = (adj.get(tailKey) || []).find(c => !used[c.ei]);
      if (!cand) { ei = null; break; }
      ei = cand.ei; rev = cand.rev;
    }
    if (loop.length > 2 && _skKey(loop[0]) === _skKey(loop[loop.length - 1])) {
      loop.pop();              // drop closing duplicate
      loops.push({ pts: loop, ents });
    }
  }
  return loops;
}
function _skSignedArea(loop) {
  let a = 0;
  for (let i = 0, n = loop.length; i < n; i++) {
    const p = loop[i], q = loop[(i + 1) % n];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}
function _skCentroid(loop) {
  let x = 0, y = 0;
  for (const p of loop) { x += p[0]; y += p[1]; }
  return [x / loop.length, y / loop.length];
}
function _skPointInLoop(pt, loop) {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const xi = loop[i][0], yi = loop[i][1], xj = loop[j][0], yj = loop[j][1];
    if (((yi > pt[1]) !== (yj > pt[1])) &&
        (pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}
// gather every closed loop (circles, rects, traced chains) with its source entities
function _skCollectLoops() {
  const loops = [];
  const openEdges = [];
  for (const e of entities) {
    if (e.type === 'circle') {
      const lp = [];
      for (let i = 0; i < _SK_CIRC_SEG; i++) {
        const a = (i / _SK_CIRC_SEG) * Math.PI * 2;
        lp.push([e.cx + e.r * Math.cos(a), e.cy + e.r * Math.sin(a)]);
      }
      loops.push({ pts: lp, ents: [e] });
    } else if (e.type === 'rect') {
      loops.push({ pts: [[e.x1, e.y1], [e.x2, e.y1], [e.x2, e.y2], [e.x1, e.y2]], ents: [e] });
    } else if (e.type === 'line' || e.type === 'arc' || e.type === 'bezier') {
      const pts = _skEdgePts(e);
      if (pts) openEdges.push({ pts, ent: e });
    }
  }
  for (const L of _skTraceLoops(openEdges)) loops.push(L);
  return loops;
}

// ── extrude : each disjoint region (outer + its holes) -> its OWN object ──────
function extrudeSketch() {
  const rawLoops = _skCollectLoops();
  if (!rawLoops.length) {
    alert('No closed contour to extrude.\n\nDraw a closed loop (rectangle, circle, or a line/arc/bezier chain snapped back to its start point), then Extrude.');
    return;
  }
  const depthEl = document.getElementById('sk-depth');
  let depth = parseFloat(depthEl && depthEl.value);
  if (!(depth > 0)) depth = 10;

  // sort by |area| descending so outers come before the loops they may contain
  const items = rawLoops.map(L => ({ lp: L.pts, ents: L.ents, area: Math.abs(_skSignedArea(L.pts)) }))
                        .filter(it => it.area > 1e-6)
                        .sort((a, b) => b.area - a.area);
  if (!items.length) { alert('Contour area is degenerate (zero area).'); return; }

  // nesting depth via centroid-in-loop count -> even = solid (outer), odd = hole
  for (const it of items) {
    const c = _skCentroid(it.lp);
    it.depthLevel = 0;
    for (const other of items) {
      if (other === it) continue;
      if (other.area > it.area && _skPointInLoop(c, other.lp)) it.depthLevel++;
    }
  }
  const outers = items.filter(it => it.depthLevel % 2 === 0);
  const holes  = items.filter(it => it.depthLevel % 2 === 1);
  if (!outers.length) { alert('No solid region found in the sketch.'); return; }

  // each outer + the holes it directly contains = one independent region
  const regions = [];
  for (const o of outers) {
    const sh = new THREE.Shape();
    o.lp.forEach((p, i) => i ? sh.lineTo(p[0], p[1]) : sh.moveTo(p[0], p[1]));
    sh.closePath();
    const ents = o.ents.slice();
    for (const h of holes) {
      const c = _skCentroid(h.lp);
      if (h.depthLevel === o.depthLevel + 1 && _skPointInLoop(c, o.lp)) {
        const path = new THREE.Path();
        h.lp.forEach((p, i) => i ? path.lineTo(p[0], p[1]) : path.moveTo(p[0], p[1]));
        path.closePath();
        sh.holes.push(path);
        for (const e of h.ents) ents.push(e);
      }
    }
    regions.push({ shape: sh, ents });
  }

  undoPush(_skEditObj ? 'Sketch.Edit' : 'Sketch.Extrude');

  // shape -> grounded, normal-computed BufferGeometry
  function _skMakeGeo(shape) {
    const ext = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, steps: 1, curveSegments: 24 });
    ext.rotateX(-Math.PI / 2);            // stand up : sketch plane -> XZ ground, extrude -> +Y
    const gNI = ext.toNonIndexed(); ext.dispose();
    const vPos = gNI.attributes.position.array; gNI.dispose();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(vPos), 3));
    geo.computeVertexNormals(); geo.computeBoundingBox();
    return geo;
  }
  const _xr = (typeof _xrayActive !== 'undefined' && _xrayActive && typeof _applyXRay === 'function');

  const created = [];
  regions.forEach((region, idx) => {
    const geo     = _skMakeGeo(region.shape);
    const rParams = { entities: _skClone(region.ents), depth };

    // EDIT MODE : first region swaps the existing object's geometry in place ;
    // any extra regions the user added become brand-new objects.
    if (idx === 0 && _skEditObj && _skEditObj.mesh) {
      const m = _skEditObj.mesh;
      m.geometry.dispose(); m.geometry = geo;
      if (typeof _invalidateBbox === 'function') _invalidateBbox(m);
      m.updateMatrixWorld(true);
      const bb = new THREE.Box3().setFromObject(m);
      m.position.y = -bb.min.y;
      _skEditObj.genParams = rParams;
      if (_xr) _applyXRay(_skEditObj);
      created.push(_skEditObj);
      return;
    }

    // CREATE : one independent watertight solid per region (NASSCAD convention)
    objCnt++;
    const isHole = isHoleMode;
    const col    = COL[objCnt % COL.length];
    const colNum = isHole ? _holeDisplayColor() : parseInt(col.replace('#', ''), 16);
    const mat = new THREE.MeshPhongMaterial({
      color: colNum, shininess: 12, specular: 0x2a2a2a,
      side: THREE.DoubleSide, transparent: isHole, opacity: isHole ? 0.45 : 1
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true; mesh.receiveShadow = false;
    scene.add(mesh); mesh.updateMatrixWorld(true);
    const freePos = _findFreePos(mesh, PS + 2);
    const _bb = new THREE.Box3().setFromObject(mesh);
    mesh.position.set(freePos.x, -_bb.min.y, freePos.z);
    const name = 'Sketch_' + objCnt;
    const obj  = { id: objCnt, name, type: 'csg', mesh, color: col, isHole, genType: 'sketch', genParams: rParams };
    objs.push(obj);
    if (_xr) _applyXRay(obj);
    created.push(obj);
  });

  selObjs = created.slice();
  updProps(); updOList(); updStats();
  nasLog('OK', `Sketch -> ${created.length} object(s) (H=${depth}mm)`);
  closeSketcher();
}

// ══════════════════════════════════════════════════════════════════════════
// [V4.7.2] TRIM · EXTEND · FILLET — outils de modification 2D
//
// Socle commun : un moteur d'intersection ANALYTIQUE (pas d'approximation par
// polylignes pour les cas courants). C'est indispensable ici : les points de
// coupe deviennent des extrémités d'entités, et _skTraceLoops/_skKey soudent
// les chaînes avec une tolérance de 1e-3 (_SK_WELD) au moment de l'extrusion.
// Un point de coupe approché à 1e-2 près ferait silencieusement échouer la
// fermeture du contour — donc "ça a l'air bon à l'écran mais Extrude ne trouve
// rien". Seules les Béziers sont traitées par discrétisation (48 segments),
// faute de solution fermée raisonnable.
// ══════════════════════════════════════════════════════════════════════════

// Un arc contient-il cet angle ? (même convention de balayage que hitTest)
function _skArcHasAngle(e, ang) {
  const total = angNorm(e.ccw ? (e.a2 - e.a1) : (e.a1 - e.a2));
  const to    = angNorm(e.ccw ? (ang  - e.a1) : (e.a1 - ang));
  return to <= total + 1e-9;
}

// Décomposition d'une entité en primitives intersectables
function _skPrims(e) {
  switch (e.type) {
    case 'line': return [{ k:'seg', x1:e.x1, y1:e.y1, x2:e.x2, y2:e.y2 }];
    case 'rect': return [
      { k:'seg', x1:e.x1, y1:e.y1, x2:e.x2, y2:e.y1 },
      { k:'seg', x1:e.x2, y1:e.y1, x2:e.x2, y2:e.y2 },
      { k:'seg', x1:e.x2, y1:e.y2, x2:e.x1, y2:e.y2 },
      { k:'seg', x1:e.x1, y1:e.y2, x2:e.x1, y2:e.y1 }];
    case 'circle': return [{ k:'circ', cx:e.cx, cy:e.cy, r:e.r, arc:null }];
    case 'arc':    return [{ k:'circ', cx:e.cx, cy:e.cy, r:e.r, arc:e }];
    case 'bezier': {
      const out = []; let p = bezierPointAt(e, 0);
      for (let i = 1; i <= 48; i++) {
        const q = bezierPointAt(e, i / 48);
        out.push({ k:'seg', x1:p.x, y1:p.y, x2:q.x, y2:q.y });
        p = q;
      }
      return out;
    }
    default: return [];
  }
}

function _xSegSeg(a, b, out) {
  const r1x = a.x2-a.x1, r1y = a.y2-a.y1, r2x = b.x2-b.x1, r2y = b.y2-b.y1;
  const den = r1x*r2y - r1y*r2x;
  if (Math.abs(den) < 1e-12) return;                  // parallèles / colinéaires
  const t = ((b.x1-a.x1)*r2y - (b.y1-a.y1)*r2x) / den;
  const u = ((b.x1-a.x1)*r1y - (b.y1-a.y1)*r1x) / den;
  if (t < -1e-9 || t > 1+1e-9 || u < -1e-9 || u > 1+1e-9) return;
  out.push({ x: a.x1 + t*r1x, y: a.y1 + t*r1y });
}

function _xSegCirc(s, c, out) {
  const dx = s.x2-s.x1, dy = s.y2-s.y1;
  const fx = s.x1-c.cx, fy = s.y1-c.cy;
  const A = dx*dx + dy*dy;
  if (A < 1e-18) return;
  const B = 2*(fx*dx + fy*dy);
  const C = fx*fx + fy*fy - c.r*c.r;
  let disc = B*B - 4*A*C;
  if (disc < 0) return;
  disc = Math.sqrt(disc);
  for (const t of [(-B - disc)/(2*A), (-B + disc)/(2*A)]) {
    if (t < -1e-9 || t > 1+1e-9) continue;
    const x = s.x1 + t*dx, y = s.y1 + t*dy;
    if (c.arc && !_skArcHasAngle(c.arc, Math.atan2(y - c.cy, x - c.cx))) continue;
    out.push({ x, y });
  }
}

function _xCircCirc(c1, c2, out) {
  const dx = c2.cx-c1.cx, dy = c2.cy-c1.cy;
  const d  = Math.hypot(dx, dy);
  if (d < 1e-9) return;                                       // concentriques
  if (d > c1.r + c2.r + 1e-9) return;                         // disjoints
  if (d < Math.abs(c1.r - c2.r) - 1e-9) return;               // l'un dans l'autre
  const a  = (c1.r*c1.r - c2.r*c2.r + d*d) / (2*d);
  const h  = Math.sqrt(Math.max(0, c1.r*c1.r - a*a));
  const mx = c1.cx + a*dx/d, my = c1.cy + a*dy/d;
  const rx = -dy*h/d,        ry = dx*h/d;
  for (const p of [{ x:mx+rx, y:my+ry }, { x:mx-rx, y:my-ry }]) {
    if (c1.arc && !_skArcHasAngle(c1.arc, Math.atan2(p.y-c1.cy, p.x-c1.cx))) continue;
    if (c2.arc && !_skArcHasAngle(c2.arc, Math.atan2(p.y-c2.cy, p.x-c2.cx))) continue;
    out.push(p);
  }
}

function _skXsect(A, B) {
  const out = [];
  for (const pa of _skPrims(A)) for (const pb of _skPrims(B)) {
    if      (pa.k === 'seg'  && pb.k === 'seg')  _xSegSeg(pa, pb, out);
    else if (pa.k === 'seg'  && pb.k === 'circ') _xSegCirc(pa, pb, out);
    else if (pa.k === 'circ' && pb.k === 'seg')  _xSegCirc(pb, pa, out);
    else                                          _xCircCirc(pa, pb, out);
  }
  const uniq = [];
  for (const p of out) if (!uniq.some(q => Math.hypot(q.x-p.x, q.y-p.y) < 1e-6)) uniq.push(p);
  return uniq;
}

// Paramètre d'un point le long d'une entité :
//   ligne/bézier → t ∈ [0,1] · arc → angle parcouru depuis a1 · cercle → angle absolu
function _skParamAt(e, p) {
  switch (e.type) {
    case 'line': {
      const dx = e.x2-e.x1, dy = e.y2-e.y1, L2 = dx*dx + dy*dy;
      if (L2 < 1e-18) return 0;
      return ((p.x-e.x1)*dx + (p.y-e.y1)*dy) / L2;
    }
    case 'circle': return angNorm(Math.atan2(p.y-e.cy, p.x-e.cx));
    case 'arc': {
      const ang = Math.atan2(p.y-e.cy, p.x-e.cx);
      return angNorm(e.ccw ? (ang - e.a1) : (e.a1 - ang));
    }
    case 'bezier': {
      let bt = 0, bd = Infinity;
      for (let i = 0; i <= 200; i++) {
        const t = i/200, q = bezierPointAt(e, t);
        const d = Math.hypot(q.x-p.x, q.y-p.y);
        if (d < bd) { bd = d; bt = t; }
      }
      return bt;
    }
    default: return 0;
  }
}

function _skPointAtParam(e, t) {
  switch (e.type) {
    case 'line':   return { x: e.x1 + t*(e.x2-e.x1), y: e.y1 + t*(e.y2-e.y1) };
    case 'circle': return { x: e.cx + e.r*Math.cos(t), y: e.cy + e.r*Math.sin(t) };
    case 'arc': {
      const ang = e.a1 + (e.ccw ? t : -t);
      return { x: e.cx + e.r*Math.cos(ang), y: e.cy + e.r*Math.sin(ang) };
    }
    case 'bezier': return bezierPointAt(e, t);
    default: return { x:0, y:0 };
  }
}

// Sous-courbe de Bézier sur [a,b] — De Casteljau, exact (pas de ré-échantillonnage)
function _bezSplit(P, t) {
  const L = (p, q, u) => ({ x: p.x + (q.x-p.x)*u, y: p.y + (q.y-p.y)*u });
  const p01 = L(P[0],P[1],t), p12 = L(P[1],P[2],t), p23 = L(P[2],P[3],t);
  const p012 = L(p01,p12,t),  p123 = L(p12,p23,t);
  const mid  = L(p012,p123,t);
  return { left: [P[0], p01, p012, mid], right: [mid, p123, p23, P[3]] };
}
function _bezSub(e, a, b) {
  let P = [{x:e.x0,y:e.y0},{x:e.x1,y:e.y1},{x:e.x2,y:e.y2},{x:e.x3,y:e.y3}];
  if (a > 1e-9) P = _bezSplit(P, a).right;
  const denom = 1 - a;
  const bb = denom > 1e-9 ? (b - a) / denom : 1;
  if (bb < 1 - 1e-9) P = _bezSplit(P, Math.max(0, Math.min(1, bb))).left;
  return P;
}

// Restreint une entité à sa portion [a,b] (en son propre paramétrage)
function _skSetRange(e, a, b) {
  if (e.type === 'line') {
    const p0 = _skPointAtParam(e, a), p1 = _skPointAtParam(e, b);  // AVANT mutation
    e.x1 = p0.x; e.y1 = p0.y; e.x2 = p1.x; e.y2 = p1.y;
  } else if (e.type === 'arc') {
    const s = e.ccw ? 1 : -1;
    const na1 = e.a1 + s*a, na2 = e.a1 + s*b;
    e.a1 = na1; e.a2 = na2;
  } else if (e.type === 'bezier') {
    const P = _bezSub(e, a, b);
    e.x0=P[0].x; e.y0=P[0].y; e.x1=P[1].x; e.y1=P[1].y;
    e.x2=P[2].x; e.y2=P[2].y; e.x3=P[3].x; e.y3=P[3].y;
  }
}

function _skPick(wx, wy) {
  for (let i = entities.length - 1; i >= 0; i--) if (hitTest(entities[i], wx, wy)) return entities[i];
  return null;
}

// ══════════════════════════════════════════════════════════════════════════
// [V4.7.3] UNDO / REDO · POIGNÉES · SÉLECTION RECTANGLE · ACCROCHAGE INTERSECTION
// ══════════════════════════════════════════════════════════════════════════

// ── Undo / Redo ───────────────────────────────────────────────────────────
function _skSnapshot() {
  return { entities: _skClone(entities), nextId, selected: [...selected] };
}
// Ne consigne l'instantané QUE si l'état a réellement changé. Sans ce test, un
// trim sans intersection ou un congé refusé laisserait une entrée fantôme et le
// premier Ctrl+Z semblerait "ne rien faire".
function _skCommit(snap) {
  if (_skUndoLock) return false;
  if (snap.nextId === nextId &&
      JSON.stringify(snap.entities) === JSON.stringify(entities)) return false;
  _skUndo.push(snap);
  if (_skUndo.length > _SK_UNDO_MAX) _skUndo.shift();
  _skRedo.length = 0;
  _skUndoUI();
  return true;
}
function _skRestore(s) {
  entities = _skClone(s.entities);
  nextId   = s.nextId;
  selected = new Set(s.selected.filter(id => entities.some(e => e.id === id)));
  // toute action en cours devient caduque après un saut dans l'historique
  drawState = null; chain = null; _skDrag = null; _skGrip = null;
  _skBand = null; _skFilletPick = null; _skNumBuf = '';
  _skNumShow(); updateEntityList(); updateProps(); updateStatusCount(); render();
  _skUndoUI();
}
function _skUndoUI() {
  const u = document.getElementById('sk-btn-undo'), r = document.getElementById('sk-btn-redo');
  if (u) u.disabled = !_skUndo.length;
  if (r) r.disabled = !_skRedo.length;
}
function skUndo() {
  if (!_skUndo.length) { _skHint('Nothing to undo.'); return; }
  _skRedo.push(_skSnapshot());
  if (_skRedo.length > _SK_UNDO_MAX) _skRedo.shift();
  _skRestore(_skUndo.pop());
  _skHint(`Undo — ${_skUndo.length} step(s) left.`);
}
function skRedo() {
  if (!_skRedo.length) { _skHint('Nothing to redo.'); return; }
  _skUndo.push(_skSnapshot());
  _skRestore(_skRedo.pop());
  _skHint(`Redo — ${_skRedo.length} step(s) left.`);
}

// ── Poignées d'extrémité ──────────────────────────────────────────────────
// Uniquement sur les entités SÉLECTIONNÉES : sinon le canvas se couvrirait de
// carrés et on attraperait un point en croyant déplacer l'entité entière.
function _skGripPts(e) {
  switch (e.type) {
    case 'point':  return [{ k:'p',  x:e.x,  y:e.y  }];
    case 'line':   return [{ k:'p1', x:e.x1, y:e.y1 }, { k:'p2', x:e.x2, y:e.y2 }];
    case 'rect':   return [{ k:'c11', x:e.x1, y:e.y1 }, { k:'c21', x:e.x2, y:e.y1 },
                           { k:'c22', x:e.x2, y:e.y2 }, { k:'c12', x:e.x1, y:e.y2 }];
    case 'circle': return [{ k:'c', x:e.cx, y:e.cy }, { k:'r', x:e.cx + e.r, y:e.cy }];
    case 'arc': {
      const s = arcStartPoint(e), t = arcEndPoint(e);
      return [{ k:'c', x:e.cx, y:e.cy }, { k:'a1', x:s.x, y:s.y }, { k:'a2', x:t.x, y:t.y }];
    }
    case 'bezier': return [{ k:'b0', x:e.x0, y:e.y0 }, { k:'b1', x:e.x1, y:e.y1 },
                           { k:'b2', x:e.x2, y:e.y2 }, { k:'b3', x:e.x3, y:e.y3 }];
    default: return [];
  }
}
function _skGripAt(sx, sy) {
  for (const e of entities) {
    if (!selected.has(e.id) || _skIsFixed(e)) continue;
    for (const g of _skGripPts(e)) {
      const p = worldToScreen(g.x, g.y);
      if (Math.hypot(p.sx - sx, p.sy - sy) < 8) return { id: e.id, key: g.k };
    }
  }
  return null;
}
function _skMoveGrip(e, key, wx, wy) {
  switch (key) {
    case 'p':   e.x  = wx; e.y  = wy; break;
    case 'p1':  e.x1 = wx; e.y1 = wy; break;
    case 'p2':  e.x2 = wx; e.y2 = wy; break;
    case 'c11': e.x1 = wx; e.y1 = wy; break;
    case 'c21': e.x2 = wx; e.y1 = wy; break;
    case 'c22': e.x2 = wx; e.y2 = wy; break;
    case 'c12': e.x1 = wx; e.y2 = wy; break;
    case 'c':   e.cx = wx; e.cy = wy; break;
    case 'r':   e.r  = Math.max(0.01, Math.hypot(wx - e.cx, wy - e.cy)); break;
    // arc : on ne déplace que l'angle, centre et rayon inchangés — tirer une
    // extrémité fait balayer l'arc sur son propre cercle, comportement attendu.
    case 'a1':  e.a1 = Math.atan2(wy - e.cy, wx - e.cx); break;
    case 'a2':  e.a2 = Math.atan2(wy - e.cy, wx - e.cx); break;
    case 'b0':  e.x0 = wx; e.y0 = wy; break;
    case 'b1':  e.x1 = wx; e.y1 = wy; break;
    case 'b2':  e.x2 = wx; e.y2 = wy; break;
    case 'b3':  e.x3 = wx; e.y3 = wy; break;
  }
}
function drawGrips() {
  if (activeTool !== 'select') return;
  ctx.lineWidth = 1.5;
  for (const e of entities) {
    if (!selected.has(e.id)) continue;
    const fixed = _skIsFixed(e);
    for (const g of _skGripPts(e)) {
      const p = worldToScreen(g.x, g.y);
      ctx.fillStyle   = fixed ? COLORS.canvasBg : COLORS.sel;
      ctx.strokeStyle = fixed ? COLORS.axis : COLORS.sel;
      ctx.beginPath();
      ctx.rect(p.sx - 3.5, p.sy - 3.5, 7, 7);
      ctx.fill(); ctx.stroke();
    }
  }
}

// ── Sélection par rectangle élastique ─────────────────────────────────────
// Points échantillonnés le long de l'entité (le cercle est échantillonné sur sa
// circonférence, pas sur son centre : un rectangle posé au milieu d'un grand
// cercle ne doit pas le sélectionner).
function _skSamples(e) {
  const pts = [];
  if (e.type === 'point') return [[e.x, e.y]];
  for (const pr of _skPrims(e)) {
    if (pr.k === 'seg') { pts.push([pr.x1, pr.y1], [pr.x2, pr.y2]); continue; }
    const a  = pr.arc;
    const a1 = a ? a.a1 : 0;
    const tot = a ? angNorm(a.ccw ? (a.a2 - a.a1) : (a.a1 - a.a2)) : Math.PI * 2;
    const sg = (a && !a.ccw) ? -1 : 1;
    for (let i = 0; i <= 32; i++) {
      const ang = a1 + sg * tot * i / 32;
      pts.push([pr.cx + pr.r * Math.cos(ang), pr.cy + pr.r * Math.sin(ang)]);
    }
  }
  return pts;
}
function _skEntInBand(e, x0, y0, x1, y1) {
  const minx = Math.min(x0,x1), maxx = Math.max(x0,x1);
  const miny = Math.min(y0,y1), maxy = Math.max(y0,y1);
  for (const [px, py] of _skSamples(e))
    if (px >= minx && px <= maxx && py >= miny && py <= maxy) return true;
  // sélection "crossing" : une longue ligne qui traverse la fenêtre sans y avoir
  // de point échantillonné doit quand même être prise
  return _skXsect(e, { type:'rect', id:-2, x1:minx, y1:miny, x2:maxx, y2:maxy }).length > 0;
}
function drawBand() {
  if (!_skBand) return;
  const x = Math.min(_skBand.sx0, _skBand.sx1), y = Math.min(_skBand.sy0, _skBand.sy1);
  const w = Math.abs(_skBand.sx1 - _skBand.sx0), h = Math.abs(_skBand.sy1 - _skBand.sy0);
  ctx.save();
  ctx.setLineDash([4, 3]);
  ctx.strokeStyle = COLORS.sel;
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, w, h);
  ctx.fillStyle = COLORS.temp;
  ctx.globalAlpha = 0.12;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

// Un rectangle est une entité unique : on ne peut pas en couper un seul côté.
// On l'éclate donc en 4 lignes (comportement CAO standard) et on renvoie celle
// que l'utilisateur visait.
function _skExplodeRect(e, wx, wy) {
  const idx = entities.findIndex(en => en.id === e.id);
  if (idx < 0) return null;
  const S = [[e.x1,e.y1,e.x2,e.y1],[e.x2,e.y1,e.x2,e.y2],
             [e.x2,e.y2,e.x1,e.y2],[e.x1,e.y2,e.x1,e.y1]];
  const made = S.map(s => ({ type:'line', x1:s[0], y1:s[1], x2:s[2], y2:s[3],
                             id: nextId++, constraints: [] }));
  entities.splice(idx, 1, ...made);
  selected.delete(e.id);
  let best = null;
  for (const m of made) {
    const t = Math.max(0, Math.min(1, _skParamAt(m, { x:wx, y:wy })));
    const p = _skPointAtParam(m, t);
    const d = Math.hypot(p.x-wx, p.y-wy);
    if (!best || d < best.d) best = { d, m };
  }
  _skHint('Rectangle exploded into 4 lines so it could be trimmed.');
  return best ? best.m : null;
}

function _skTrimAt(target, wx, wy) {
  if (target.type === 'point') { _skHint('Trim: nothing to trim on a point.'); return false; }
  if (_skIsFixed(target))      { _skHint('Trim: that entity is fixed — unfix it first.'); return false; }
  // [V4.7.3] undo — instantané pris AVANT l'éclatement éventuel du rectangle, et
  // consigné seulement si quelque chose a bougé (_skCommit compare les états).
  const _u = _skSnapshot();
  const _done = (ok) => { _skCommit(_u); return ok; };
  if (target.type === 'rect') {
    target = _skExplodeRect(target, wx, wy);
    if (!target) return _done(false);
  }

  const cuts = [];
  for (const o of entities) {
    if (o.id === target.id) continue;
    for (const p of _skXsect(target, o)) cuts.push(_skParamAt(target, p));
  }
  const click = _skParamAt(target, { x:wx, y:wy });

  // ── cercle : pas d'extrémités, le paramétrage est cyclique ──
  if (target.type === 'circle') {
    const s = cuts.map(a => angNorm(a)).sort((p, q) => p - q);
    const u = s.filter((a, i) => i === 0 || Math.abs(a - s[i-1]) > 1e-6);
    if (u.length < 2) { _skHint('Trim: a circle needs at least 2 intersections to be cut.'); return _done(false); }
    let lo = null, hi = null;
    for (let i = 0; i < u.length; i++) {
      const a = u[i], b = u[(i+1) % u.length];
      if (angNorm(click - a) <= angNorm(b - a) + 1e-9) { lo = a; hi = b; break; }
    }
    if (lo === null) return _done(false);
    // on retire le secteur [lo,hi] → il reste l'arc complémentaire hi → lo (ccw)
    target.type = 'arc'; target.a1 = hi; target.a2 = lo; target.ccw = true;
    updateEntityList(); updateProps(); updateStatusCount(); render();
    _skHint('Trim: circle cut into an arc.');
    return _done(true);
  }

  const maxP = (target.type === 'arc')
             ? angNorm(target.ccw ? (target.a2-target.a1) : (target.a1-target.a2))
             : 1;
  const ps = cuts.filter(t => t > 1e-6 && t < maxP - 1e-6).sort((a, b) => a - b);
  if (!ps.length) { _skHint('Trim: no intersection on that entity — nothing to cut.'); return _done(false); }

  let lo = 0, hi = maxP;
  for (const t of ps) { if (t <= click && t > lo) lo = t; }
  for (const t of ps) { if (t >= click && t < hi) hi = t; }

  if (lo <= 1e-9 && hi >= maxP - 1e-9) {              // tout le tronçon → suppression
    entities = entities.filter(e => e.id !== target.id);
    selected.delete(target.id);
    _skHint('Trim: entity fully removed.');
  } else if (lo <= 1e-9) {
    _skSetRange(target, hi, maxP);
    _skHint('Trim: head removed.');
  } else if (hi >= maxP - 1e-9) {
    _skSetRange(target, 0, lo);
    _skHint('Trim: tail removed.');
  } else {                                            // trou au milieu → 2 entités
    const tail = _skClone(target); tail.id = nextId++;
    _skSetRange(target, 0, lo);
    _skSetRange(tail, hi, maxP);
    entities.push(tail);
    _skHint('Trim: middle removed — entity split in two.');
  }
  updateEntityList(); updateProps(); updateStatusCount(); render();
  return _done(true);
}

// Intersections de la droite PORTEUSE (prolongée) avec une autre entité
function _skXsectExtended(line, other) {
  const dx = line.x2-line.x1, dy = line.y2-line.y1, L = Math.hypot(dx, dy);
  if (L < 1e-9) return [];
  const K = 1e4 / L;   // ~10 000 unités de part et d'autre : largement assez,
                       // et bien mieux conditionné qu'un 1e6 pour la précision
  const big = { type:'line', id:-1,
                x1: line.x1 - dx*K, y1: line.y1 - dy*K,
                x2: line.x2 + dx*K, y2: line.y2 + dy*K };
  return _skXsect(big, other);
}

function _skExtendAt(target, wx, wy) {
  if (_skIsFixed(target)) { _skHint('Extend: that entity is fixed — unfix it first.'); return false; }
  const _u = _skSnapshot();   // [V4.7.3] undo (consigné seulement si ça bouge)

  if (target.type === 'line') {
    const atStart = _skParamAt(target, { x:wx, y:wy }) < 0.5;
    const cands = [];
    for (const o of entities) {
      if (o.id === target.id) continue;
      for (const p of _skXsectExtended(target, o)) {
        const tp = _skParamAt(target, p);
        if (atStart ? tp < -1e-6 : tp > 1 + 1e-6) cands.push({ d: atStart ? -tp : tp - 1, p });
      }
    }
    if (!cands.length) { _skHint('Extend: nothing to reach on that side.'); return false; }
    cands.sort((a, b) => a.d - b.d);
    const p = cands[0].p;
    if (atStart) { target.x1 = p.x; target.y1 = p.y; }
    else         { target.x2 = p.x; target.y2 = p.y; }
    updateEntityList(); updateProps(); render();
    _skHint('Extend: line stretched to the next intersection.');
    _skCommit(_u);
    return true;
  }

  if (target.type === 'arc') {
    const total = angNorm(target.ccw ? (target.a2-target.a1) : (target.a1-target.a2));
    const atStart = _skParamAt(target, { x:wx, y:wy }) < total / 2;
    const full = { type:'circle', id:-1, cx:target.cx, cy:target.cy, r:target.r };
    const cands = [];
    for (const o of entities) {
      if (o.id === target.id) continue;
      for (const p of _skXsect(full, o)) {
        const ang = Math.atan2(p.y-target.cy, p.x-target.cx);
        const u   = angNorm(target.ccw ? (ang-target.a1) : (target.a1-ang));
        if (u <= total + 1e-6) continue;                  // déjà sur l'arc
        cands.push({ d: atStart ? (2*Math.PI - u) : (u - total), ang });
      }
    }
    if (!cands.length) { _skHint('Extend: nothing to reach on that side.'); return false; }
    cands.sort((a, b) => a.d - b.d);
    if (atStart) target.a1 = cands[0].ang; else target.a2 = cands[0].ang;
    updateEntityList(); updateProps(); render();
    _skHint('Extend: arc stretched to the next intersection.');
    _skCommit(_u);
    return true;
  }

  _skHint('Extend: only lines and arcs can be extended.');
  return false;
}

// Congé entre deux lignes : arc tangent de rayon R, les deux lignes étant
// raccourcies jusqu'à leurs points de tangence. Les lignes n'ont pas besoin de
// se toucher — on travaille sur leurs droites porteuses, comme en CAO.
function _skFillet(A, B, R) {
  if (A.type !== 'line' || B.type !== 'line') { _skHint('Fillet: pick two LINES.'); return false; }
  if (_skIsFixed(A) || _skIsFixed(B))         { _skHint('Fillet: one of the lines is fixed.'); return false; }
  const X = (() => {
    const r1x=A.x2-A.x1, r1y=A.y2-A.y1, r2x=B.x2-B.x1, r2y=B.y2-B.y1;
    const den = r1x*r2y - r1y*r2x;
    if (Math.abs(den) < 1e-12) return null;
    const t = ((B.x1-A.x1)*r2y - (B.y1-A.y1)*r2x) / den;
    return { x: A.x1 + t*r1x, y: A.y1 + t*r1y };
  })();
  if (!X) { _skHint('Fillet: the two lines are parallel — no corner to round.'); return false; }

  // vecteur unitaire partant du coin vers l'extrémité LA PLUS LOIN de chaque ligne
  const arm = (L) => {
    const d1 = Math.hypot(L.x1-X.x, L.y1-X.y), d2 = Math.hypot(L.x2-X.x, L.y2-X.y);
    const farIsP1 = d1 > d2;
    const fx = farIsP1 ? L.x1 : L.x2, fy = farIsP1 ? L.y1 : L.y2;
    const vx = fx-X.x, vy = fy-X.y, n = Math.hypot(vx, vy) || 1;
    return { ux: vx/n, uy: vy/n, farIsP1, len: n };
  };
  const a = arm(A), b = arm(B);
  const theta = Math.acos(Math.max(-1, Math.min(1, a.ux*b.ux + a.uy*b.uy)));
  if (theta < 1e-4 || Math.PI - theta < 1e-4) { _skHint('Fillet: lines are collinear.'); return false; }

  const half = theta / 2;
  const d    = R / Math.tan(half);                 // coin → point de tangence
  if (d > a.len - 1e-9 || d > b.len - 1e-9) {
    _skHint(`Fillet: R=${R} is too large for these lines (max ≈ ${(Math.min(a.len,b.len)*Math.tan(half)).toFixed(2)}).`);
    return false;
  }
  const TA = { x: X.x + a.ux*d, y: X.y + a.uy*d };
  const TB = { x: X.x + b.ux*d, y: X.y + b.uy*d };
  let bx = a.ux + b.ux, by = a.uy + b.uy;
  const bn = Math.hypot(bx, by) || 1; bx /= bn; by /= bn;
  const C  = { x: X.x + bx*(R/Math.sin(half)), y: X.y + by*(R/Math.sin(half)) };

  // [V4.7.3] Toutes les validations sont passées : à partir d'ici on mute.
  // _skUndoLock empêche addEntity() d'empiler une 2e entrée pour l'arc — un congé
  // doit s'annuler d'un seul Ctrl+Z (2 lignes raccourcies + 1 arc = 1 opération).
  const _u = _skSnapshot();
  _skUndoLock = true;
  try {
    // l'extrémité côté coin de chaque ligne devient le point de tangence
    if (a.farIsP1) { A.x2 = TA.x; A.y2 = TA.y; } else { A.x1 = TA.x; A.y1 = TA.y; }
    if (b.farIsP1) { B.x2 = TB.x; B.y2 = TB.y; } else { B.x1 = TB.x; B.y1 = TB.y; }

    const a1 = Math.atan2(TA.y-C.y, TA.x-C.x);
    const a2 = Math.atan2(TB.y-C.y, TB.x-C.x);
    addEntity({ type:'arc', cx:C.x, cy:C.y, r:R, a1, a2,
                ccw: angNorm(a2-a1) <= Math.PI });   // toujours le petit arc
  } finally { _skUndoLock = false; }
  _skCommit(_u);
  updateProps();
  _skHint(`Fillet R${R} applied.`);
  return true;
}

// ── public surface (everything else stays private inside this IIFE) ──────────
window.openSketcher  = openSketcher;
window.closeSketcher = closeSketcher;
window.SK = {
  setTool, applyConstraint, clearAll, deleteSelected, exportNass, fitView,
  selectEntity, toggleGrid, toggleSnap, toggleTheme, updateProp,
  extrude: extrudeSketch, close: closeSketcher,
  // [V4.7.2] lecture seule — pratique en console NassScript, et utilisé par les tests
  getEntities: () => entities.map(_skClone),
  // [V4.7.3] annulation
  undo: skUndo, redo: skRedo,
  canUndo: () => _skUndo.length, canRedo: () => _skRedo.length
};

})();
// ════════ /Sketch.Gen ════════

// ============================================================================
// module: nasscad-desktop.js
// ============================================================================
;
(() => {
  const api = window.electronAPI;
  if (!api?.isElectron) return;
  const style = document.createElement('style');
  style.textContent = `
#desktop-medusa-button{border:0;background:transparent;appearance:none;font-family:inherit}
#desktop-medusa-button[data-running="true"]{color:var(--success)}
#desktop-medusa-button[data-running="false"]{color:var(--danger)}
#desktop-medusa-button:hover{background:var(--accent);color:#fff}
#desktop-medusa-button:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
#desktop-medusa{box-sizing:border-box;position:fixed;z-index:9001;min-width:420px;min-height:200px;max-width:calc(100vw - 180px);max-height:calc(100vh - 92px);border:1px solid #455268;border-radius:8px;background:#0c0c0c;color:#ccc;box-shadow:0 8px 30px #0008;font:12px system-ui;display:flex;flex-direction:column;overflow:hidden;resize:both}
#desktop-medusa[hidden]{display:none}#desktop-medusa[data-maximized=true]{resize:none}
#desktop-medusa header{display:flex;gap:8px;align-items:center;padding:10px;background:#192230;border-bottom:1px solid #455268;cursor:move;user-select:none;touch-action:none}
#desktop-medusa-status{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#e0e8f1}
#desktop-medusa pre{white-space:pre-wrap;overflow:auto;flex:1;min-height:0;margin:0;padding:12px;font:var(--medusa-font-size,13px)/1.35 Consolas,monospace;user-select:text;tab-size:4}
#desktop-medusa .mdz-bar{display:flex;align-items:center;white-space:pre;min-width:0;overflow:hidden}
#desktop-medusa .mdz-bar>span{flex:none}
#desktop-medusa .mdz-bar-track{flex:0 4 24ch !important;min-width:8ch;height:1.05em;position:relative;background:repeating-conic-gradient(#5a5a5a 0 25%,transparent 0 50%) 0 0/2px 2px}
#desktop-medusa .mdz-bar-fill{position:absolute;left:0;top:0;bottom:0;background:#ccc}
#desktop-medusa .mdz-bar-text{flex:0 1 auto !important;min-width:0;overflow:hidden;text-overflow:ellipsis}
#desktop-medusa button{cursor:pointer;background:#29384a;color:#e0e8f1;border:1px solid #53627a;border-radius:4px;padding:4px 8px;font:12px system-ui}
#desktop-medusa button:disabled{opacity:.6;cursor:wait}#desktop-medusa footer{display:flex;align-items:center;gap:8px;padding:5px 16px 5px 10px;border-top:1px solid #455268;background:#192230;color:#b9c7d7}#desktop-medusa-updated{flex:1}
`;
  document.head.append(style);
  const button = document.createElement('button');
  button.id = 'desktop-medusa-button'; button.className = 'mi'; button.type = 'button'; button.textContent = '● MEDUSA';
  button.title = 'Integrated engine status and log'; button.setAttribute('aria-controls', 'desktop-medusa'); button.setAttribute('aria-expanded', 'false');
  const panel = document.createElement('section');
  panel.id = 'desktop-medusa'; panel.hidden = true; panel.setAttribute('aria-label', 'Integrated Medusa engine');
  const header = document.createElement('header');
  const status = document.createElement('span'); status.id = 'desktop-medusa-status';
  const makeButton = (text, title) => { const b = document.createElement('button'); b.textContent = text; b.title = title; b.setAttribute('aria-label', title); return b; };
  const refresh = makeButton('Refresh', 'Refresh the Medusa log');
  const maximize = makeButton('Maximize', 'Maximize the Medusa window');
  const close = makeButton('Close', 'Close the Medusa window');
  const log = document.createElement('pre'); log.setAttribute('aria-label', 'Medusa console output');
  const footer = document.createElement('footer');
  const updated = document.createElement('span'); updated.id = 'desktop-medusa-updated'; updated.textContent = 'Live log';
  const smaller = makeButton('A−', 'Decrease console font size'), larger = makeButton('A+', 'Increase console font size');
  header.append(status, refresh, maximize, close); footer.append(updated, smaller, larger); panel.append(header, log, footer);
  const separator = document.createElement('div'); separator.className = 'msep'; separator.setAttribute('aria-hidden', 'true');
  document.getElementById('thm-btn').after(separator, button);
  document.body.append(panel);
  const storageKey = 'nasscad.medusa.window.v1';
  let normalBounds, fontSize = 13, maximized = false, lastLog, saveTimer, refreshing = false, pendingForce = false;
  const bounds = () => { const r = panel.getBoundingClientRect(); return { x:r.x, y:r.y, width:r.width, height:r.height }; };
  function applyBounds(value) {
    const width = Math.min(Math.max(420,value.width),innerWidth-180), height = Math.min(Math.max(200,value.height),innerHeight-92);
    const x = Math.max(12,Math.min(value.x,innerWidth-width-168)), y = Math.max(48,Math.min(value.y,innerHeight-height-44));
    Object.assign(panel.style,{left:x+'px',top:y+'px',width:width+'px',height:height+'px'});
  }
  function save() {
    if (!panel.hidden && !maximized) normalBounds = bounds();
    try { localStorage.setItem(storageKey,JSON.stringify({bounds:normalBounds,fontSize})); } catch {}
  }
  try { const saved=JSON.parse(localStorage.getItem(storageKey)); if(saved?.bounds && Object.values(saved.bounds).every(Number.isFinite)) normalBounds=saved.bounds; if(Number.isFinite(saved?.fontSize))fontSize=Math.max(10,Math.min(24,saved.fontSize)); } catch {}
  normalBounds ||= {x:12,y:innerHeight-445,width:Math.min(760,innerWidth-180),height:380};
  applyBounds(normalBounds); panel.style.setProperty('--medusa-font-size',fontSize+'px');
  function toggleMaximize() {
    if(!maximized)normalBounds=bounds(); maximized=!maximized; panel.dataset.maximized=String(maximized);
    applyBounds(maximized?{x:12,y:48,width:innerWidth-180,height:innerHeight-92}:normalBounds);
    maximize.textContent=maximized?'Restore':'Maximize'; maximize.title=maximized?'Restore the Medusa window':'Maximize the Medusa window'; maximize.setAttribute('aria-label',maximize.title); save();
  }
  maximize.onclick=toggleMaximize;
  header.ondblclick=event=>{if(!event.target.closest('button'))toggleMaximize()};
  let drag;
  header.onpointerdown=event=>{if(event.button!==0 || maximized || event.target.closest('button'))return;const r=bounds();drag={id:event.pointerId,x:event.clientX,y:event.clientY,bounds:r};header.setPointerCapture(event.pointerId);event.preventDefault()};
  header.onpointermove=event=>{if(!drag)return;applyBounds({...drag.bounds,x:drag.bounds.x+event.clientX-drag.x,y:drag.bounds.y+event.clientY-drag.y})};
  header.onpointerup=header.onpointercancel=event=>{if(!drag)return;drag=null;if(header.hasPointerCapture(event.pointerId))header.releasePointerCapture(event.pointerId);save()};
  new ResizeObserver(()=>{if(!panel.hidden&&!maximized)applyBounds(bounds());clearTimeout(saveTimer);saveTimer=setTimeout(save,250)}).observe(panel);
  window.addEventListener('resize',()=>{if(!panel.hidden)applyBounds(maximized?{x:12,y:48,width:innerWidth-180,height:innerHeight-92}:bounds())});
  function changeFont(delta){fontSize=Math.max(10,Math.min(24,fontSize+delta));panel.style.setProperty('--medusa-font-size',fontSize+'px');save()}
  smaller.onclick=()=>changeFont(-1);larger.onclick=()=>changeFont(1);
  // Render only text nodes: imported model names cannot become HTML.
  // [21/10] Progress lines (drawBarLine côté moteur : "  LABEL [█████░░░] 92%  détail") ne sont plus
  // rendues en texte brut : 24 blocs + suffixe jusqu'à 78 colonnes passaient à la ligne dès que la
  // fenêtre était plus étroite que la ligne (pre-wrap) → barre coupée en deux, "]" orphelin.
  // Rendu adaptatif : libellé fixe, piste CSS qui se rétrécit (24ch → 8ch, elle cède avant le détail), pourcentage toujours
  // visible, détail tronqué en "…" — jamais de retour à la ligne, quelle que soit la largeur.
  // \r : sémantique console — seule la dernière frame d'une ligne réécrite sur place est gardée.
  const barLine=/^(.*?)\[([█-▓]{4,})\](.*)$/;
  function renderBar(fragment,line){
    const m=barLine.exec(line);const cells=[...m[2]];const filled=cells.filter(c=>c>='█'&&c<='▏').length;
    const pm=/^(\s*)(\d+(?:\.\d+)?)%(.*)$/.exec(m[3]);const frac=Math.max(0,Math.min(1,pm?Number(pm[2])/100:filled/cells.length));
    const row=document.createElement('span');row.className='mdz-bar';row.title=line.trim();
    const part=(cls,value)=>{const s=document.createElement('span');if(cls)s.className=cls;if(value!=null)s.textContent=value;row.append(s);return s};
    part('',m[1]+'[');const track=part('mdz-bar-track');const fill=document.createElement('span');fill.className='mdz-bar-fill';fill.style.width=(frac*100).toFixed(2)+'%';track.append(fill);
    part('',']'+(pm?pm[1]+pm[2]+'%':''));part('mdz-bar-text',(pm?pm[3]:m[3]).trimEnd());fragment.append(row);
  }
  function renderConsole(text) {
    const palette=['#0c0c0c','#c50f1f','#13a10e','#c19c00','#0037da','#881798','#3a96dd','#ccc','#767676','#e74856','#16c60c','#f9f1a5','#3b78ff','#b4009e','#61d6d6','#f2f2f2'];
    const fragment=document.createDocumentFragment();let color='',bold=false;const sgr=/\x1b\[([0-9;]*)m/g;
    const append=value=>{if(!value)return;const span=document.createElement('span');span.textContent=value;if(color)span.style.color=color;if(bold)span.style.fontWeight='700';fragment.append(span)};
    const flush=chunk=>{let offset=0,match;sgr.lastIndex=0;while((match=sgr.exec(chunk))){append(chunk.slice(offset,match.index));offset=sgr.lastIndex;for(const n of match[1].split(';').map(v=>Number(v||0))){if(n===0){color='';bold=false}else if(n===1)bold=true;else if(n===22)bold=false;else if(n===39)color='';else if(n>=30&&n<=37)color=palette[n-30];else if(n>=90&&n<=97)color=palette[n-90+8]}}append(chunk.slice(offset))};
    const lines=text.split('\n');let chunk=[];
    for(let line of lines){
      if(line.includes('\r')){const frames=line.split('\r').filter(f=>f.length);line=frames.length?frames[frames.length-1]:''}
      const plain=line.includes('\x1b')?line.replace(/\x1b\[[0-9;]*m/g,''):line;
      if(barLine.test(plain)){if(chunk.length){flush(chunk.join('\n'));chunk=[]}renderBar(fragment,plain)}
      else chunk.push(line);
    }
    if(chunk.length)flush(chunk.join('\n'));log.replaceChildren(fragment);
  }
  async function update(force=false) {
    if(refreshing){pendingForce ||= force;return}refreshing=true;
    if(force){refresh.disabled=true;refresh.textContent='Refreshing…';updated.textContent='Refreshing log…'}
    try {
      const state=await api.medusaStatus();
      button.textContent=state.running?'● MEDUSA · running':'● MEDUSA · stopped';button.dataset.running=String(!!state.running);
      status.textContent=state.running?'MEDUSA · internal pipe · PID '+state.pid:'MEDUSA · '+state.error;status.title=status.textContent;
      if(!panel.hidden){const nearEnd=log.scrollHeight-log.scrollTop-log.clientHeight<60;const text=await api.medusaLog(force);if(text!==lastLog){renderConsole(text);lastLog=text}if(nearEnd||force)log.scrollTop=log.scrollHeight;if(force)updated.textContent='Refreshed '+new Date().toLocaleTimeString('en-GB')}
    } catch(error){updated.textContent='Refresh failed: '+error.message}
    finally{refreshing=false;refresh.disabled=false;refresh.textContent='Refresh';if(pendingForce){pendingForce=false;update(true)}}
  }
  button.onclick=()=>{panel.hidden=!panel.hidden;button.setAttribute('aria-expanded',String(!panel.hidden));if(!panel.hidden){applyBounds(maximized?{x:12,y:48,width:innerWidth-180,height:innerHeight-92}:normalBounds);update()}};
  close.onclick=()=>{save();panel.hidden=true;button.setAttribute('aria-expanded','false')};refresh.onclick=()=>update(true);
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!panel.hidden)close.click()});
  update();setInterval(()=>update(),3000);
})();

// ============================================================================
// module: nasscad-audit-fixes.js
// ============================================================================
;
// Data integrity and import conventions shared by desktop and browser builds.
function _nasValidateProject(d){
  if(!d || !Array.isArray(d.objects))throw new Error('Invalid project: objects array is required.');
  const ids=new Set();
  for(const o of d.objects){
    if(!o || typeof o.type!=='string')throw new Error('Invalid project object.');
    if(typeof o.name!=='string')throw new Error('Invalid project object name.');
    if(!Number.isSafeInteger(o.id) || o.id<1 || ids.has(o.id))throw new Error('Invalid or duplicate project object ID.');
    ids.add(o.id);
    for(const [key,legacy] of [['p','position'],['r','rotation'],['s','scale']]){
      const a=o[key] || (o[legacy] && ['x','y','z'].map(k=>o[legacy][k]));
      if(!Array.isArray(a) || a.length!==3 || !a.every(Number.isFinite))throw new Error('Invalid '+key+' transform in project.');
      if(key==='s' && a.some(x=>x===0))throw new Error('Project scale cannot be zero.');
    }
    if(o.type==='csg' && !o.geo && !o.geoPos && !o.geometry)throw new Error('Missing mesh geometry in project.');
    if(o.faceCols && !Array.isArray(o.faceCols))throw new Error('Invalid face colour palette.');
    if(o.faceGrp && (!Array.isArray(o.faceGrp) || o.faceGrp.length%3 || !o.faceGrp.every(Number.isFinite)))throw new Error('Invalid face material ranges.');
    if(o.opacity!==undefined && (!Number.isFinite(o.opacity)||o.opacity<0||o.opacity>1))throw new Error('Invalid project opacity.');
  }
  if(d.camera){
    if(!['theta','phi','dist'].every(k=>Number.isFinite(d.camera[k])) || d.camera.dist<=0)throw new Error('Invalid project camera.');
    const t=d.camera.target;if(t){const a=Array.isArray(t)?t:['x','y','z'].map(k=>t[k]);if(a.length!==3||!a.every(Number.isFinite))throw new Error('Invalid camera target.');}
  }
  if(d.csgTree!==undefined && (!Array.isArray(d.csgTree) || !d.csgTree.every(e=>Array.isArray(e)&&e.length===2&&Number.isSafeInteger(e[0])&&e[1]&&typeof e[1]==='object')))throw new Error('Invalid CSG history.');
}
function _nasValidateMeshGeometry(g){
  const p=g.attributes.position;
  if(!p || p.itemSize!==3 || !Number.isInteger(p.count) || p.count<3)throw new Error('Invalid mesh positions.');
  for(const value of p.array)if(!Number.isFinite(value))throw new Error('Mesh coordinates must be finite.');
  const normal=g.attributes.normal;
  if(normal){if(normal.itemSize!==3 || normal.count!==p.count)throw new Error('Mesh normals do not match its vertices.');for(const value of normal.array)if(!Number.isFinite(value))throw new Error('Mesh normals must be finite.');}
  if(g.index){
    if(g.index.count<3 || g.index.count%3)throw new Error('Mesh indices must describe complete triangles.');
    for(const index of g.index.array)if(!Number.isInteger(index)||index<0||index>=p.count)throw new Error('Mesh index is outside its vertex array.');
  }else if(p.count%3)throw new Error('Mesh vertices must describe complete triangles.');
}
function _nasDisposePreparedObjects(objects){
  for(const o of objects){o.mesh.geometry.dispose();_matAll(o.mesh.material).forEach(m=>m.dispose());}
}

(() => {
  const api=window.electronAPI,isDesktop=!!api?.isElectron;
  let dirty=false,revision=0,timer,writing=null,closing=false,restoring=false,confirming=false;
  async function backup(){
    if(!isDesktop || !dirty || restoring)return;
    if(writing)return writing;
    const rev=revision;
    writing=(async()=>{
      try{await api.saveRecovery({savedAt:Date.now(),name:_currentProjectName,data:_journalData()});}
      catch(error){nasLog('ERROR','Automatic recovery backup failed: '+error.message);}
    })();
    try{await writing;}finally{writing=null;if(dirty && rev!==revision)schedule();}
  }
  function schedule(){if(!isDesktop)return;clearTimeout(timer);timer=setTimeout(backup,1500);}
  function markDirty(){if(restoring)return;dirty=true;revision++;schedule();}
  async function markClean(expected){
    if(expected!==undefined && expected!==revision)return false;
    const cleanRevision=revision;
    clearTimeout(timer);
    if(writing)await writing;
    // A change while a save/recovery write is pending must stay protected.
    if(cleanRevision!==revision)return false;
    dirty=false;
    if(isDesktop)await api.clearRecovery();
    return true;
  }
  function browserChoice(){
    return new Promise(resolve=>{
      const active=document.activeElement,dialog=document.createElement('dialog');
      dialog.id='nas-project-confirm';dialog.className='vb-win';
      dialog.setAttribute('aria-labelledby','nas-project-confirm-title');
      dialog.style.cssText='padding:0;width:min(390px,calc(100vw - 24px));max-height:calc(100vh - 24px);color:var(--text);background:var(--panel);font:inherit;border:1px solid var(--lo);';
      dialog.innerHTML='<div class="vb-tbar"><span id="nas-project-confirm-title">Unsaved project</span></div><div style="padding:14px;line-height:1.5">Save your changes before continuing?<div style="margin-top:14px;display:flex;gap:6px;justify-content:flex-end;flex-wrap:wrap"><button class="vb-btn" id="nas-project-save" data-nas-project-choice="0">Save</button><button class="vb-btn" id="nas-project-discard" data-nas-project-choice="1">Discard</button><button class="vb-btn" id="nas-project-cancel" data-nas-project-choice="2" autofocus>Cancel</button></div></div>';
      function finish(value){window.removeEventListener('keydown',keyboard,true);dialog.close();dialog.remove();if(active?.isConnected)active.focus();resolve(value);}
      function keyboard(event){
        // Application shortcuts must never modify the scene behind this dialog.
        event.stopImmediatePropagation();
        if(event.key==='Escape'){event.preventDefault();finish(2);}
      }
      dialog.addEventListener('cancel',event=>{event.preventDefault();finish(2);});
      dialog.addEventListener('click',event=>{const button=event.target.closest('[data-nas-project-choice]');if(button)finish(Number(button.dataset.nasProjectChoice));});
      document.body.append(dialog);window.addEventListener('keydown',keyboard,true);
      dialog.showModal();dialog.querySelector('#nas-project-cancel').focus();
    });
  }
  async function confirmChange(){
    if(confirming)return false;
    if(!dirty)return true;
    confirming=true;
    try{
      await backup();
      const answer=isDesktop ? await api.confirmUnsaved() : await browserChoice();
      if(answer===2)return false;
      if(answer===0){
        const saved=await saveProjectAs();
        if(saved==='download')_nasAlert('Project download started. Keep this project open until the file is saved. To continue afterwards, choose Discard.');
        return saved===true && !dirty;
      }
      return answer===1;
    }finally{confirming=false;}
  }
  window.NasscadProjectGuard={markDirty,markClean,confirmChange,backup,get dirty(){return dirty},get revision(){return revision}};
  const push=undoPush;undoPush=function(...args){markDirty();return push.apply(this,args)};
  for(const name of ['setTr','setDim','setColor','setOpacity']){
    const fn=window[name];if(typeof fn==='function')window[name]=function(...args){const result=fn.apply(this,args);if(selObjs.length)markDirty();return result};
  }
  const updateList=updOList;updOList=function(...args){const value=updateList.apply(this,args);if(dirty&&!restoring){revision++;schedule();}return value;};
  if(!isDesktop){
    window.addEventListener('beforeunload',event=>{if(!dirty)return;event.preventDefault();event.returnValue='';});
    return;
  }
  api.onCloseRequest(async()=>{
    if(closing)return;closing=true;
    try{if(await confirmChange()){await markClean();api.approveClose();}}finally{closing=false;}
  });
  setTimeout(async()=>{
    try{
      const saved=await api.readRecovery();if(!saved?.data)return;
      if(!confirm('An automatic project backup is available from '+new Date(saved.savedAt).toLocaleString()+'.\nRecover your work?')){await api.clearRecovery();return;}
      restoring=true;_buildSceneFromData(saved.data);_currentProjectName=saved.name||'recovered-project';restoring=false;markDirty();
      nasLog('OK','Project recovered from automatic backup');
    }catch(error){restoring=false;nasLog('ERROR','Project recovery failed: '+error.message);}
  },750);
})();
window.NasscadImportSettings={preserveCoordinates:true,objUp:'y'};
try{Object.assign(NasscadImportSettings,JSON.parse(localStorage.getItem('nasscad.import.settings')||'{}'));}catch{}
(() => {
  const menu=document.getElementById('impdd');if(!menu)return;
  const box=document.createElement('div');box.style.cssText='padding:8px;border-top:1px solid #657085;font-size:12px;display:grid;gap:6px';
  box.innerHTML='<label><input type="checkbox" id="nas-keep-coordinates"> Preserve source coordinates</label><label>OBJ up axis <select id="nas-obj-up"><option value="y">Y-up</option><option value="z">Z-up</option></select></label>';
  box.onclick=event=>event.stopPropagation();menu.append(box);
  const keep=box.querySelector('input'),up=box.querySelector('select');keep.checked=NasscadImportSettings.preserveCoordinates;up.value=NasscadImportSettings.objUp;
  keep.onchange=up.onchange=()=>{NasscadImportSettings.preserveCoordinates=keep.checked;NasscadImportSettings.objUp=up.value;localStorage.setItem('nasscad.import.settings',JSON.stringify(NasscadImportSettings));};
})();
// Remove topologically degenerate faces while retaining face/material ranges and vertex attributes.
// [01/12 — audit manifold] Seuls les triangles dont DEUX sommets coïncident (même index,
// ou mêmes coordonnées au bit près) sont retirés : leurs voisins se recollent d'eux-mêmes.
// Un triangle d'aire nulle à trois sommets DISTINCTS (aiguille : sommets alignés, fréquent
// dans les maillages OCCT et Manifold) fait partie de la topologie : le retirer ouvrait
// trois arêtes à nu. Mesuré : NIST ctc_02 (corps fermé, 35 aiguilles) → 105 arêtes à nu
// à l'export ; exemple BOSL2 intégré → 3. Toutes les exportations maillées passent ici.
function _nasCleanTriangles(geo){
  const p=geo.attributes.position;if(!p)return geo;const src=geo.index?.array,n=src?src.length:p.count;
  let indices=null;const removed=new Uint32Array(geo.groups.length);
  const same=(i,j)=>i===j||(p.getX(i)===p.getX(j)&&p.getY(i)===p.getY(j)&&p.getZ(i)===p.getZ(j));
  for(let t=0;t+2<n;t+=3){
    const a=src?src[t]:t,b=src?src[t+1]:t+1,c=src?src[t+2]:t+2;
    if(same(a,b)||same(b,c)||same(a,c)){
      if(!indices){indices=[];for(let i=0;i<t;i++)indices.push(src?src[i]:i);}
      geo.groups.forEach((g,i)=>{if(t>=g.start && t<g.start+g.count)removed[i]+=3});
      continue;
    }
    if(indices)indices.push(a,b,c);
  }
  if(indices){geo.setIndex(new THREE.BufferAttribute(new Uint32Array(indices),1));let dropped=0;geo.groups.forEach((g,i)=>{g.start-=dropped;g.count-=removed[i];dropped+=removed[i]});}
  return geo;
}
function _nasNormalizeClosedMesh(geo,closed){
  if(!closed || !geo.index)return geo;
  const p=geo.attributes.position,ix=geo.index.array;let v=0;
  const ox=p.getX(ix[0]),oy=p.getY(ix[0]),oz=p.getZ(ix[0]);
  for(let t=0;t+2<ix.length;t+=3){
    const a=ix[t],b=ix[t+1],c=ix[t+2];
    const ax=p.getX(a)-ox,ay=p.getY(a)-oy,az=p.getZ(a)-oz,bx=p.getX(b)-ox,by=p.getY(b)-oy,bz=p.getZ(b)-oz,cx=p.getX(c)-ox,cy=p.getY(c)-oy,cz=p.getZ(c)-oz;
    v+=ax*(by*cz-bz*cy)+ay*(bz*cx-bx*cz)+az*(bx*cy-by*cx);
  }
  if(v<0){for(let t=0;t+2<ix.length;t+=3){const b=ix[t+1];ix[t+1]=ix[t+2];ix[t+2]=b;}geo.index.needsUpdate=true;geo.computeVertexNormals();nasLog('WARN','Reversed closed mesh detected: outward orientation restored.');}
  return geo;
}

// ============================================================================
// module: nasscad-object-range.js
// ============================================================================
;
/* Objects panel: contiguous selection in visible display order. */
(()=>{'use strict';
const panel=document.getElementById('olist-c');if(!panel)return;
panel.tabIndex=0;panel.setAttribute('aria-label','Objects — Shift click or Shift Up/Down selects a range');
let anchor=null,cursor=null,base=[],ranging=false;
const order=()=>Array.from(panel.querySelectorAll('.oi[data-id]')).map(row=>_idMap.get(Number(row.dataset.id))).filter(Boolean);
function focusRow(id){panel.focus({preventScroll:true});const row=panel.querySelector(`.oi[data-id="${id}"]`);if(row)row.scrollIntoView({block:'nearest'});}
function publish(){hideAlignDots();updProps();updOList(true);updCSG();if(alignMode)updateAlignDots();}
function range(list,target,add){
 let start=list.findIndex(o=>o.id===anchor);
 if(start<0){const selected=list.find(o=>selObjs.includes(o));anchor=(selected||target).id;start=list.findIndex(o=>o.id===anchor);}
 if(!ranging){base=add?selObjs.slice():[];ranging=true;}
 const end=list.indexOf(target),span=list.slice(Math.min(start,end),Math.max(start,end)+1);
 selObjs=Array.from(new Set([...base,...span]));cursor=target.id;publish();focusRow(cursor);
}
hOC=function(e,id){
 const o=_idMap.get(id);if(!o)return;
 const list=order();if(!list.includes(o))return;
 if(e.shiftKey){range(list,o,e.ctrlKey||e.metaKey);return;}
 ranging=false;base=[];anchor=cursor=id;selObj(o,e.ctrlKey||e.metaKey);focusRow(id);
};
panel.addEventListener('keydown',e=>{
 if(e.target.closest('input,textarea,select,[contenteditable="true"]')||e.altKey)return;
 if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
 const list=order();if(!list.length)return;
 e.preventDefault();e.stopImmediatePropagation();
 let index=list.findIndex(o=>o.id===cursor);
 if(index<0){index=list.findIndex(o=>selObjs.includes(o));if(index<0)index=e.key==='ArrowUp'?list.length: -1;anchor=list[Math.max(0,Math.min(list.length-1,index))].id;}
 const next=e.key==='Home'?0:e.key==='End'?list.length-1:Math.max(0,Math.min(list.length-1,index+(e.key==='ArrowDown'?1:-1))),o=list[next];
 if(e.shiftKey){range(list,o,e.ctrlKey||e.metaKey);return;}
 ranging=false;base=[];cursor=o.id;
 if(!(e.ctrlKey||e.metaKey)){anchor=o.id;selObj(o,false);}
 focusRow(o.id);
});
panel.addEventListener('keyup',e=>{if(e.key==='Shift'){ranging=false;base=[];}});
})();
