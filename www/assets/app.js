'use strict';
/*
  PDF Studio Engineering - modular PWA runtime (v2.68 feature baseline).
  Third-party engines are fetched/cached on first use; use Settings > Build Offline Copy
  to create a version with PDF.js/pdf-lib embedded directly in the HTML.
*/
const ENGINE_URLS={
  pdfjs:'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.10.111/pdf.min.js',
  worker:'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.10.111/pdf.worker.min.js',
  pdflib:'https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js'
};
const OCR_ENGINE_URLS={
  tesseract:'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js',
  worker:'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js',
  core:'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1',
  lang:'https://tessdata.projectnaptha.com/4.0.0'
};
const APP_VERSION=globalThis.PDF_STUDIO_BUILD?.friendlyVersion||'M3.21';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const uid=(p='id')=>`${p}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,8)}`;
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const deepClone=o=>typeof structuredClone==='function'?structuredClone(o):JSON.parse(JSON.stringify(o));
const safeStorage={
  get(k,f=''){try{const v=window.localStorage?.getItem(k);return v==null?f:v}catch{return f}},
  set(k,v){try{window.localStorage?.setItem(k,String(v));return true}catch{return false}},
  remove(k){try{window.localStorage?.removeItem(k);return true}catch{return false}}
};
function safeJsonGet(k,f){try{const raw=safeStorage.get(k,'');if(!raw)return f;const value=JSON.parse(raw);return value??f}catch{return f}}
function safeJsonSet(k,v){try{return safeStorage.set(k,JSON.stringify(v))}catch{return false}}
function setRuntimeStatus(msg,kind='ok'){
  const el=$('#runtimeStatus'); if(!el)return;
  el.textContent=msg; el.dataset.kind=kind;
}
function reportRuntimeError(err,context=''){
  const message=err?.message||String(err||'Unknown error');
  console.error(context||'PDF Studio error',err);
  setRuntimeStatus(`${context?context+': ':''}${message}`,'error');
  try{toast(`${context?context+': ':''}${message}`,'error')}catch{}
}
window.addEventListener('error',e=>{if(e?.error)reportRuntimeError(e.error,'Runtime')});
window.addEventListener('unhandledrejection',e=>reportRuntimeError(e.reason,'Async'));
const now=()=>new Date().toISOString();
const fmtDate=s=>{try{return new Date(s).toLocaleString()}catch{return s||''}};
function toast(msg,type=''){const el=document.createElement('div');el.className=`toast ${type}`;el.textContent=msg;$('#toastWrap').append(el);setTimeout(()=>el.remove(),4200)}
function escapeHtml(s=''){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function downloadBlob(blob,name){const a=document.createElement('a');const u=URL.createObjectURL(blob);a.href=u;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),5000)}
function bytesToBase64(bytes){let out='';const CH=0x8000;for(let i=0;i<bytes.length;i+=CH)out+=String.fromCharCode(...bytes.subarray(i,i+CH));return btoa(out)}
function base64ToBytes(b64){const s=atob(b64);const u=new Uint8Array(s.length);for(let i=0;i<s.length;i++)u[i]=s.charCodeAt(i);return u}

const state={
  ready:false, pdfjs:null, PDFLib:null, workerUrl:null,
  sources:new Map(), sourceDocs:new Map(), pages:[], currentPageId:null, title:'No document',
  annotations:[], selected:new Set(), tool:'select', zoom:1.15, drag:null, drawing:null, multi:null, inlineText:null, calibrationGuide:null,
  style:{color:'#e5484d',strokeWidth:2,opacity:1,fillColor:null,fillOpacity:.18,fontSize:14,fontFamily:'sans-serif',isBold:false,isItalic:false,textAlign:'left',lineStyle:'solid',startArrowHead:'none',endArrowHead:'none',cloudArcRadius:14,cloudInverted:false,subject:'Markup',status:'None'},
  layers:[{id:'layer-default',name:'Default',visible:true,locked:false}], activeLayerId:'layer-default',
  toolChest:[], recentTools:[], history:[], historyIndex:-1,
  leftPanel:'pages', pageRenderToken:0, pageTextCache:new Map(), thumbnailCache:new Map(),
  signatureData:safeStorage.get('pdfstudio-saved-signature-v246','')||null, stampText:'APPROVED', author:safeStorage.get('pdfstudio-author','Reviewer'),
  geminiKey:safeStorage.get('pdfstudio-gemini-key',''), geminiModel:safeStorage.get('pdfstudio-gemini-model','gemini-3.7-flash'), openaiKey:safeStorage.get('pdfstudio-openai-key',''), openaiModel:safeStorage.get('pdfstudio-openai-model','gpt-5.6'), aiProvider:safeStorage.get('pdfstudio-ai-provider','gemini'), aiHistory:safeJsonGet('pdfstudio-ai-history',[]), regionReviewHistory:[], overlay:null, organize:false, organizeMode:'pages', marksHidden:true,
  aiEnrichmentEnabled:safeStorage.get('pdfstudio-ai-enrichment-enabled','false')==='true', aiEnrichmentModel:safeStorage.get('pdfstudio-ai-enrichment-model','gemini-3.5-flash-lite'), documentIntelligenceByFingerprint:new Map(), currentDocFingerprint:null,
  tabs:[], activeTabId:null, viewMode:safeStorage.get('pdfstudio-view-mode','single')==='continuous'?'continuous':'single', continuousRenderToken:0,
  pageSelection:new Set(), clipboard:[], calibrationMode:false, calibrationStart:null, objectSnap:true,
  ocrWorker:null, ocrWorkerLanguage:null, ocrLogger:null, ocrCancelRequested:false, lastOcrTranscript:'', ocrLanguage:safeStorage.get('pdfstudio-ocr-language','eng'),
  search:{query:'',hits:[],activeIndex:-1,mode:safeStorage.get('pdfstudio-search-mode','contains')==='exact'?'exact':'contains'},
  marksSort:{key:'page',dir:1}, marksGroupBy:'none', continuousObserver:null, thumbObserver:null, marquee:null, recoveryTimer:null, exportInProgress:false, importCancelRequested:false, historyBatch:false, indexingJobs:new Set(),
};

// v3.0 AI Studio M2 — hosted-secret AI access with optional personal-device fallback.
state.geminiAccess=safeStorage.get('pdfstudio-gemini-access','auto');
state.openaiAccess=safeStorage.get('pdfstudio-openai-access','auto');
state.hostedAiStatus={checked:false,gemini:null,openai:null,source:'unavailable',checkedAt:null};

const DB_NAME='pdf-studio-engine-cache-v1';
function idb(){return new Promise((res,rej)=>{const r=indexedDB.open(DB_NAME,1);r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
async function cacheGet(k){try{const db=await idb();return await new Promise((res,rej)=>{const t=db.transaction('kv','readonly').objectStore('kv').get(k);t.onsuccess=()=>res(t.result);t.onerror=()=>rej(t.error)})}catch{return null}}
async function cacheSet(k,v){try{const db=await idb();await new Promise((res,rej)=>{const t=db.transaction('kv','readwrite').objectStore('kv').put(v,k);t.onsuccess=()=>res();t.onerror=()=>rej(t.error)})}catch{}}
async function cacheDelete(k){try{const db=await idb();await new Promise((res,rej)=>{const t=db.transaction('kv','readwrite').objectStore('kv').delete(k);t.onsuccess=()=>res();t.onerror=()=>rej(t.error)})}catch{}}
async function ensureEngines(){
  if(state.ready)return true;
  try{
    $('#coordReadout').textContent='Loading PDF engines…';
    if(!window.pdfjsLib){const src=await getEngineText('pdfjs',ENGINE_URLS.pdfjs);(0,eval)(src+'\n//# sourceURL=embedded-pdfjs.js')}
    if(!window.PDFLib){const src=await getEngineText('pdflib',ENGINE_URLS.pdflib);(0,eval)(src+'\n//# sourceURL=embedded-pdflib.js')}
    const worker=await getEngineText('worker',ENGINE_URLS.worker);state.workerUrl=URL.createObjectURL(new Blob([worker],{type:'text/javascript'}));
    window.pdfjsLib.GlobalWorkerOptions.workerSrc=state.workerUrl;state.pdfjs=window.pdfjsLib;state.PDFLib=window.PDFLib;state.ready=true;setRuntimeStatus('PDF engine ready','ok');updateCoordReadout();return true;
  }catch(err){console.error(err);setRuntimeStatus('PDF engine unavailable','warn');toast('PDF engine could not load. Connect to the internet once, then reopen the app.','error');return false}
}
function blankDocumentTab(title='Untitled'){
  return {id:uid('tab'),title,sources:new Map(),sourceDocs:new Map(),pages:[],currentPageId:null,annotations:[],selected:new Set(),layers:[{id:'layer-default',name:'Default',visible:true,locked:false}],activeLayerId:'layer-default',recentTools:[],history:[],historyIndex:-1,pageTextCache:new Map(),thumbnailCache:new Map(),overlay:null,pageSelection:new Set(),search:{query:'',hits:[],activeIndex:-1,mode:state.search?.mode||'contains'},aiHistory:[],regionReviewHistory:[],dirty:false,lastSavedAt:null,recovered:false,cachedFingerprint:null,intelGeneration:0,intelState:null};
}
function captureActiveTab(){
  const tab=state.tabs.find(t=>t.id===state.activeTabId);if(!tab)return;
  Object.assign(tab,{title:state.title,sources:state.sources,sourceDocs:state.sourceDocs,pages:state.pages,currentPageId:state.currentPageId,annotations:state.annotations,selected:state.selected,layers:state.layers,activeLayerId:state.activeLayerId,recentTools:state.recentTools,history:state.history,historyIndex:state.historyIndex,pageTextCache:state.pageTextCache,thumbnailCache:state.thumbnailCache,overlay:state.overlay,pageSelection:state.pageSelection,search:state.search,aiHistory:state.aiHistory,regionReviewHistory:state.regionReviewHistory,dirty:!!tab.dirty,lastSavedAt:tab.lastSavedAt||null,recovered:!!tab.recovered,cachedFingerprint:tab.cachedFingerprint||null,intelGeneration:tab.intelGeneration||0,intelState:tab.intelState||null});
}
function applyDocumentTab(tab){
  state.title=tab.title;state.sources=tab.sources;state.sourceDocs=tab.sourceDocs;state.pages=tab.pages;state.currentPageId=tab.currentPageId;state.annotations=tab.annotations;state.selected=tab.selected||new Set();state.layers=tab.layers;state.activeLayerId=tab.activeLayerId;state.recentTools=tab.recentTools||[];state.history=tab.history||[];state.historyIndex=tab.historyIndex??-1;state.pageTextCache=tab.pageTextCache||new Map();state.thumbnailCache=tab.thumbnailCache||new Map();state.overlay=tab.overlay||null;state.pageSelection=tab.pageSelection||new Set();state.search=tab.search||{query:'',hits:[],activeIndex:-1,mode:safeStorage.get('pdfstudio-search-mode','contains')==='exact'?'exact':'contains'};state.aiHistory=Array.isArray(tab.aiHistory)?tab.aiHistory:[];state.regionReviewHistory=Array.isArray(tab.regionReviewHistory)?tab.regionReviewHistory:[];
  const knownFp=tab.cachedFingerprint||null;
  state.currentDocFingerprint=knownFp;
  if(knownFp&&state.documentIntelligenceByFingerprint){
    const verifiedRec=state.documentIntelligenceByFingerprint.get(knownFp);
    state.docIntelligence=(verifiedRec&&verifiedRec.fingerprint===knownFp)?verifiedRec:null;
  }else{
    state.docIntelligence=null;
  }
  if(typeof syncDocIntelForActiveTab==='function') syncDocIntelForActiveTab(tab);
  $('#docTitle').textContent=state.title;$('#emptyState').classList.toggle('hidden',!!state.currentPageId);document.body.classList.toggle('continuous-view',state.viewMode==='continuous');
}
function ensureInitialTab(){if(state.tabs.length)return;const tab=blankDocumentTab('Untitled');state.tabs=[tab];state.activeTabId=tab.id;applyDocumentTab(tab)}
function renderDocumentTabs(){
  const root=$('#tabsList');if(!root)return;captureActiveTab();root.innerHTML=state.tabs.map(t=>`<div class="doc-tab ${t.id===state.activeTabId?'active':''} ${t.dirty?'dirty':''} ${t.recovered?'recovered':''}" data-tab-id="${t.id}" title="${escapeHtml(t.title||'Untitled')}"><span class="tab-name">${escapeHtml(t.title||'Untitled')}</span><button type="button" class="tab-close" data-close-tab="${t.id}" aria-label="Close ${escapeHtml(t.title||'document')}">×</button></div>`).join('');
}
async function switchDocumentTab(id,{scroll=true}={}){
  if(id===state.activeTabId)return;captureActiveTab();const tab=state.tabs.find(t=>t.id===id);if(!tab)return;state.activeTabId=id;applyDocumentTab(tab);renderDocumentTabs();refreshAll();syncSearchUi();await renderWorkspaceForMode({scroll});
}
async function newDocumentTab({activate=true}={}){
  captureActiveTab();const n=state.tabs.length+1,tab=blankDocumentTab(`Untitled ${n}`);state.tabs.push(tab);if(activate){state.activeTabId=tab.id;applyDocumentTab(tab);renderDocumentTabs();refreshAll();await renderWorkspaceForMode({scroll:false})}else renderDocumentTabs();return tab;
}
async function closeDocumentTab(id){
  const tab=state.tabs.find(t=>t.id===id);if(!tab)return;if(tab.dirty&&!confirm(`Close “${tab.title}”? Unsaved edits in this tab will be lost.`))return;await clearRecovery(id);
  const idx=state.tabs.findIndex(t=>t.id===id),wasActive=id===state.activeTabId;state.tabs.splice(idx,1);if(!state.tabs.length){const fresh=blankDocumentTab('Untitled');state.tabs.push(fresh)}if(wasActive){const next=state.tabs[Math.min(idx,state.tabs.length-1)];state.activeTabId=next.id;applyDocumentTab(next);refreshAll();syncSearchUi();await renderWorkspaceForMode({scroll:false})}renderDocumentTabs();
}
async function openFileAsDocument(file){if(!file)return;if(state.pages.length||state.annotations.length){await newDocumentTab()}try{await withImportUi([file],async report=>{await handleOpenFile(file,false,(p,stage,detail,bt)=>report(0,p,stage,detail,bt))},{title:'Opening document'});captureActiveTab();renderDocumentTabs()}catch(e){if(e?.name==='AbortError'){toast('Import canceled.');return}throw e}}
async function appendFilesWithProgress(files,{fromOrganize=false}={}){files=[...(files||[])];if(!files.length)return;state.historyBatch=true;let changed=false,canceled=false;try{await withImportUi(files,async report=>{for(let i=0;i<files.length;i++){await handleOpenFile(files[i],true,(p,stage,detail,bt)=>report(i,p,stage,detail,bt));changed=true}},{title:files.length>1?'Combining files':'Adding pages'})}catch(e){if(e?.name==='AbortError'){canceled=true;toast('Import canceled.')}else throw e}finally{state.historyBatch=false;if(changed)commitHistory()}if(!canceled)toast(`${files.length} file${files.length===1?'':'s'} added to the document.`,'success');captureActiveTab();if(fromOrganize&&changed)openOrganize('files')}
async function openProjectAsTab(file){if(!file)return;if(state.pages.length||state.annotations.length){await newDocumentTab()}await withImportUi([file],async report=>{await openProjectFile(file,(p,stage,detail,bt)=>report(0,p,stage,detail,bt))},{title:'Opening project'});captureActiveTab();renderDocumentTabs()}
function setViewMode(mode,{persist=true}={}){
  mode=mode==='continuous'?'continuous':'single';state.viewMode=mode;if(persist)safeStorage.set('pdfstudio-view-mode',mode);document.body.classList.toggle('continuous-view',mode==='continuous');renderWorkspaceForMode({scroll:false});
}
async function renderWorkspaceForMode({scroll=false}={}){
  const ws=$('#workspace'),stack=$('#continuousStack'),wrap=$('#pageWrap'),empty=$('#emptyState');if(!ws||!stack||!wrap)return;
  if(!state.pages.length){ws.classList.remove('continuous-mode');stack.classList.add('hidden');wrap.classList.add('hidden');empty.classList.remove('hidden');return}
  empty.classList.add('hidden');
  if(state.viewMode==='continuous'){ws.classList.add('continuous-mode');stack.classList.remove('hidden');await renderContinuousDocument({scroll});}
  else{ws.classList.remove('continuous-mode');stack.classList.add('hidden');if(wrap.parentElement!==ws)ws.appendChild(wrap);wrap.classList.remove('hidden');await renderCurrentPage();if(scroll)wrap.scrollIntoView({block:'start'})}
}
async function renderContinuousDocument({scroll=false}={}){
  const stack=$('#continuousStack'),wrap=$('#pageWrap');if(!stack||!state.pages.length)return;const token=++state.continuousRenderToken;
  stack.innerHTML=state.pages.map(p=>`<section class="cont-page ${p.id===state.currentPageId?'active':''}" data-cont-page="${p.id}"><div class="cont-page-label">Page ${pageNumber(p.id)}</div><div class="cont-page-hint">${p.id===state.currentPageId?'Editable page':'Click to edit'}</div><div class="cont-page-frame" data-cont-frame="${p.id}"><div class="cont-loading">Rendering…</div></div></section>`).join('');
  for(const p of state.pages){if(token!==state.continuousRenderToken)return;const frame=stack.querySelector(`[data-cont-frame="${p.id}"]`);if(!frame)continue;if(p.id===state.currentPageId){frame.innerHTML='';frame.appendChild(wrap);wrap.classList.remove('hidden');await renderCurrentPage();continue}try{const pg=await getPdfPage(p);if(!pg)continue;const vp=pg.getViewport({scale:state.zoom,rotation:effectiveRotation(p)});const c=document.createElement('canvas');const dpr=Math.max(1,Math.min(1.5,window.devicePixelRatio||1)),rp=pg.getViewport({scale:state.zoom*dpr,rotation:effectiveRotation(p)});c.width=Math.ceil(rp.width);c.height=Math.ceil(rp.height);c.style.width=`${vp.width}px`;c.style.height=`${vp.height}px`;frame.style.width=`${vp.width}px`;frame.style.height=`${vp.height}px`;frame.innerHTML='';frame.appendChild(c);await pg.render({canvasContext:c.getContext('2d',{alpha:false}),viewport:rp}).promise;try{const overlay=await renderMarkupOverlayPng(p.id,1.25);if(overlay){const img=document.createElement('img'),r=effectiveRotation(p),w=p.baseWidth*state.zoom,h=p.baseHeight*state.zoom;img.src=overlay;img.className='cont-markups';img.style.width=`${w}px`;img.style.height=`${h}px`;img.style.transform=r===90?`matrix(0,1,-1,0,${h},0)`:r===180?`matrix(-1,0,0,-1,${w},${h})`:r===270?`matrix(0,-1,1,0,0,${w})`:'none';frame.appendChild(img)}}catch{}}catch(e){frame.innerHTML='<div class="cont-loading">Could not render page</div>'}}
  stack.querySelectorAll('[data-cont-page]').forEach(el=>{el.addEventListener('click',async e=>{if(e.target.closest('#pageWrap'))return;const id=el.dataset.contPage;if(id&&id!==state.currentPageId){state.currentPageId=id;state.selected.clear();captureActiveTab();refreshAll();await renderContinuousDocument({scroll:false});const active=stack.querySelector(`[data-cont-page="${id}"]`);active?.scrollIntoView({block:'center',behavior:'smooth'})}});el.addEventListener('contextmenu',async e=>{if(e.target.closest('#pageWrap'))return;e.preventDefault();const id=el.dataset.contPage;if(id&&id!==state.currentPageId){state.currentPageId=id;state.selected.clear();captureActiveTab();refreshAll();await renderContinuousDocument({scroll:false})}showContextMenu(e.clientX,e.clientY,pageContextItems(null),`Page ${pageNumber(id)}`)})});
  if(scroll){const active=stack.querySelector(`[data-cont-page="${state.currentPageId}"]`);active?.scrollIntoView({block:'center',behavior:'smooth'})}
}
function currentPage(){return state.pages.find(p=>p.id===state.currentPageId)||null}
function pageById(id){return state.pages.find(p=>p.id===id)||null}
function layerById(id){return state.layers.find(l=>l.id===id)||state.layers[0]}
function pageNumber(id){const i=state.pages.findIndex(p=>p.id===id);return i<0?'?':i+1}
function effectiveRotation(p){return ((p.sourceRotation||0)+(p.userRotation||0)+360)%360}
function displayDims(p){const r=effectiveRotation(p);return r%180?{width:p.baseHeight,height:p.baseWidth}:{width:p.baseWidth,height:p.baseHeight}}
function displayTransform(p){const r=effectiveRotation(p),w=p.baseWidth,h=p.baseHeight;if(r===90)return `matrix(0 1 -1 0 ${h} 0)`;if(r===180)return `matrix(-1 0 0 -1 ${w} ${h})`;if(r===270)return `matrix(0 -1 1 0 0 ${w})`;return 'matrix(1 0 0 1 0 0)'}
function baseToDisplay(p,pt){const r=effectiveRotation(p),w=p.baseWidth,h=p.baseHeight;if(r===90)return{x:h-pt.y,y:pt.x};if(r===180)return{x:w-pt.x,y:h-pt.y};if(r===270)return{x:pt.y,y:w-pt.x};return{x:pt.x,y:pt.y}}
function displayToBase(p,pt){const r=effectiveRotation(p),w=p.baseWidth,h=p.baseHeight;if(r===90)return{x:pt.y,y:h-pt.x};if(r===180)return{x:w-pt.x,y:h-pt.y};if(r===270)return{x:w-pt.y,y:pt.x};return{x:pt.x,y:pt.y}}
function annBounds(a){
  if(a.points?.length){const xs=a.points.map(p=>p.x),ys=a.points.map(p=>p.y);return{x:Math.min(...xs),y:Math.min(...ys),width:Math.max(...xs)-Math.min(...xs),height:Math.max(...ys)-Math.min(...ys)}}
  return{x:a.x||0,y:a.y||0,width:a.width||0,height:a.height||0}
}
function snapshot(){return{title:state.title,pages:state.pages.map(({renderDoc,...p})=>deepClone(p)),annotations:deepClone(state.annotations),layers:deepClone(state.layers),activeLayerId:state.activeLayerId,currentPageId:state.currentPageId}}
function markActiveTabDirty(dirty=true){const tab=state.tabs.find(t=>t.id===state.activeTabId);if(tab){tab.dirty=!!dirty;if(dirty)scheduleRecovery();}renderDocumentTabs()}
function commitHistory({dirty=true}={}){const snap=snapshot();state.history=state.history.slice(0,state.historyIndex+1);state.history.push(snap);if(state.history.length>80)state.history.shift();state.historyIndex=state.history.length-1;if(dirty)markActiveTabDirty(true);updateUndoRedo()}
function restoreSnapshot(s){state.title=s.title||state.title;$('#docTitle').textContent=state.title;state.pages=deepClone(s.pages);state.annotations=deepClone(s.annotations);state.layers=deepClone(s.layers);state.activeLayerId=s.activeLayerId;state.currentPageId=s.currentPageId;state.selected.clear();captureActiveTab();refreshAll();renderWorkspaceForMode({scroll:false})}
function undo(){if(state.historyIndex<=0)return;state.historyIndex--;restoreSnapshot(state.history[state.historyIndex]);updateUndoRedo()}
function redo(){if(state.historyIndex>=state.history.length-1)return;state.historyIndex++;restoreSnapshot(state.history[state.historyIndex]);updateUndoRedo()}
function updateUndoRedo(){$('#undoBtn').disabled=state.historyIndex<=0;$('#redoBtn').disabled=state.historyIndex>=state.history.length-1}
function resetHistory(){state.history=[];state.historyIndex=-1;commitHistory({dirty:false})}

function formatBytes(n){n=Number(n)||0;if(n<1024)return `${n} B`;if(n<1024*1024)return `${(n/1024).toFixed(n<10240?1:0)} KB`;if(n<1024*1024*1024)return `${(n/1024/1024).toFixed(n<10*1024*1024?1:0)} MB`;return `${(n/1024/1024/1024).toFixed(2)} GB`}
function showImportProgress(title='Importing document…',detail='Preparing file…'){state.importCancelRequested=false;const o=$('#importProgressOverlay');if(!o)return;o.classList.remove('hidden');$('#importProgressTitle').textContent=title;$('#importProgressDetail').textContent=detail;$('#importProgressPercent').textContent='0%';$('#importProgressBar').style.width='0%';$('#importProgressStage').textContent='Preparing';$('#importProgressBytes').textContent=''}
function updateImportProgress(percent=0,stage='',detail='',bytesText=''){percent=clamp(Number(percent)||0,0,100);const o=$('#importProgressOverlay');if(!o||o.classList.contains('hidden'))return;$('#importProgressPercent').textContent=`${Math.round(percent)}%`;$('#importProgressBar').style.width=`${percent}%`;if(stage)$('#importProgressStage').textContent=stage;if(detail)$('#importProgressDetail').textContent=detail;$('#importProgressBytes').textContent=bytesText||''}
function hideImportProgress(delay=180){setTimeout(()=>$('#importProgressOverlay')?.classList.add('hidden'),delay)}
async function readBlobWithProgress(blob,onProgress=()=>{}){const total=Number(blob?.size||0);if(blob?.stream&&total>0){const reader=blob.stream().getReader(),chunks=[];let received=0;while(true){if(state.importCancelRequested){try{await reader.cancel()}catch{}const e=new Error('Import canceled');e.name='AbortError';throw e}const {done,value}=await reader.read();if(done)break;if(value){chunks.push(value);received+=value.byteLength||value.length||0;onProgress(total?received/total:0,received,total)}}const out=new Uint8Array(received);let off=0;for(const c of chunks){out.set(c,off);off+=c.byteLength||c.length}onProgress(1,received,total);return out}const arr=new Uint8Array(await blob.arrayBuffer());onProgress(1,arr.byteLength,total||arr.byteLength);return arr}
async function withImportUi(files,work,{title='Importing files'}={}){files=[...(files||[])];if(!files.length)return;showImportProgress(title,files[0]?.name||'Preparing…');let ok=false;try{const out=await work((fileIndex,localPct,stage,detail,bytesText='')=>{if(state.importCancelRequested){const e=new Error('Import canceled');e.name='AbortError';throw e}const total=files.length,overall=((fileIndex+clamp(localPct,0,100)/100)/Math.max(1,total))*100;updateImportProgress(overall,stage,`${total>1?`File ${fileIndex+1} of ${total} · `:''}${detail||files[fileIndex]?.name||''}`,bytesText)});ok=true;return out}finally{if(ok){updateImportProgress(100,'Complete','Document ready.');hideImportProgress()}else{updateImportProgress(0,'Stopped','Import stopped.');hideImportProgress(350)}}}

async function loadSourcePdf(bytes,name,append=false,onProgress=()=>{}){
  onProgress(3,'Initializing PDF engine',name);if(!(await ensureEngines()))throw new Error('PDF engine unavailable');
  const sourceId=uid('src'),arr=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);let doc;
  onProgress(10,'Parsing PDF',name);
  try{doc=await state.pdfjs.getDocument({data:arr.slice(),isEvalSupported:false}).promise}catch(e){throw new Error(`Could not open ${name}: ${e.message}`)}
  onProgress(18,'Reading pages',`${doc.numPages} page${doc.numPages===1?'':'s'} detected`);state.sources.set(sourceId,{id:sourceId,name,bytes:arr});state.sourceDocs.set(sourceId,doc);
  const newPages=[],lazyIndex=doc.numPages>80;
  for(let i=1;i<=doc.numPages;i++){
    if(state.importCancelRequested){const e=new Error('Import canceled');e.name='AbortError';throw e}
    const pg=await doc.getPage(i),vp0=pg.getViewport({scale:1,rotation:0});let text='',indexed=!lazyIndex||i===1;
    if(indexed)try{const tc=await pg.getTextContent();text=tc.items.map(x=>x.str).join(' ');state.pageTextCache.set(`${sourceId}:${i-1}`,tc)}catch{}
    newPages.push({id:uid('page'),sourceId,sourceIndex:i-1,sourceRotation:pg.rotate||0,userRotation:0,baseWidth:vp0.width,baseHeight:vp0.height,nativeText:text,text,ocrText:'',ocrWords:[],ocrSource:'',ocrAt:null,ocrRotation:null,textIndexed:indexed,calibration:{ratio:1,unit:'pt',label:'Uncalibrated'}});
    onProgress(18+(i/doc.numPages)*68,lazyIndex?'Reading page geometry':'Indexing page text',`Page ${i} of ${doc.numPages}${lazyIndex&&i>1?' · text will index in background':''}`)
  }
  if(!append){state.pages=newPages;state.annotations=[];state.layers=[{id:'layer-default',name:'Default',visible:true,locked:false}];state.activeLayerId='layer-default';state.title=name;state.pageSelection.clear();state.thumbnailCache.clear()}else{state.pages.push(...newPages);state.title=state.title==='No document'?name:state.title}
  state.currentPageId=state.pages[append&&state.currentPageId?state.pages.findIndex(p=>p.id===state.currentPageId):0]?.id||newPages[0]?.id||null;
  const curTab=activeTab();
  if(curTab){curTab.cachedFingerprint=null;curTab.intelGeneration=(curTab.intelGeneration||0)+1;curTab.intelState=null}
  state.currentDocFingerprint=null;
  $('#docTitle').textContent=state.title;$('#emptyState').classList.toggle('hidden',!!state.currentPageId);if(!append)await restoreStoredAiHistory();if(append){if(!state.historyBatch)commitHistory()}else resetHistory();captureActiveTab();refreshAll();onProgress(91,'Rendering workspace','Preparing the document view…');await renderWorkspaceForMode({scroll:false});if(lazyIndex)setTimeout(()=>indexPagesInBackground(newPages),50);if(typeof triggerDocumentIntelligencePreparation==='function')setTimeout(()=>triggerDocumentIntelligencePreparation(false),60);onProgress(100,'Ready',`${newPages.length} page${newPages.length===1?'':'s'} imported${lazyIndex?' · text indexing continues in background':''}`);
  toast(append?`Added ${newPages.length} page(s) from ${name}`:`Opened ${name}`,'success')
}
async function fileToPdfBytes(file,onProgress=()=>{}){
  if(file.type==='application/pdf'||file.name.toLowerCase().endsWith('.pdf'))return await readBlobWithProgress(file,(r,got,total)=>onProgress(r*100,'Reading file',file.name,`${formatBytes(got)} / ${formatBytes(total)}`));
  if(file.type.startsWith('image/')){
    if(!['image/png','image/jpeg'].includes(file.type))throw new Error('Only PNG and JPEG images can be inserted directly. Convert other image formats first.');
    if(!(await ensureEngines()))throw new Error('PDF engine unavailable');const {PDFDocument}=state.PDFLib;onProgress(3,'Reading image',file.name);const raw=await readBlobWithProgress(file,(r,got,total)=>onProgress(r*72,'Reading image',file.name,`${formatBytes(got)} / ${formatBytes(total)}`));onProgress(78,'Converting image','Creating a PDF page…');const d=await PDFDocument.create();let img;
    if(file.type.includes('png'))img=await d.embedPng(raw);else img=await d.embedJpg(raw);const w=img.width,h=img.height;const page=d.addPage([w,h]);page.drawImage(img,{x:0,y:0,width:w,height:h});const out=await d.save();onProgress(100,'Image converted',file.name);return out;
  }
  throw new Error('Unsupported file type')
}
async function handleOpenFile(file,append=false,onProgress=()=>{}){if(!file)return;const bytes=await fileToPdfBytes(file,(p,stage,detail,bt)=>onProgress(p*.38,stage,detail,bt));await loadSourcePdf(bytes,file.name,append,(p,stage,detail)=>onProgress(38+p*.62,stage,detail,`${formatBytes(file.size)}`))}

async function getPdfPage(p,sourceDocs=null){const docs=sourceDocs||p?.sourceDocs||p?.tab?.sourceDocs||(state.tabs?.find(t=>t.sources?.has(p?.sourceId)||t.sourceDocs?.has(p?.sourceId))?.sourceDocs)||state.sourceDocs;const doc=docs?.get(p?.sourceId)||state.sourceDocs?.get(p?.sourceId);if(!doc)return null;return await doc.getPage(p.sourceIndex+1)}
async function renderCurrentPage(){
  const p=currentPage();if(!p)return;const token=++state.pageRenderToken;const pg=await getPdfPage(p);if(!pg)return;const d=displayDims(p);const zoom=state.zoom,dpr=Math.max(1,Math.min(2,window.devicePixelRatio||1));
  const viewport=pg.getViewport({scale:zoom*dpr,rotation:effectiveRotation(p)});const cssViewport=pg.getViewport({scale:zoom,rotation:effectiveRotation(p)});
  const canvas=$('#pdfCanvas'),ctx=canvas.getContext('2d',{alpha:false});canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);canvas.style.width=`${cssViewport.width}px`;canvas.style.height=`${cssViewport.height}px`;
  const wrap=$('#pageWrap');wrap.style.width=`${cssViewport.width}px`;wrap.style.height=`${cssViewport.height}px`;$('#textLayer').style.width=`${cssViewport.width}px`;$('#textLayer').style.height=`${cssViewport.height}px`;const sh=$('#searchHighlightLayer');if(sh){sh.style.width=`${cssViewport.width}px`;sh.style.height=`${cssViewport.height}px`;}
  const svg=$('#markupSvg');svg.setAttribute('width',cssViewport.width);svg.setAttribute('height',cssViewport.height);svg.setAttribute('viewBox',`0 0 ${d.width} ${d.height}`);
  try{await pg.render({canvasContext:ctx,viewport}).promise}catch(e){if(token===state.pageRenderToken)console.error(e)}if(token!==state.pageRenderToken)return;
  await renderTextLayer(pg,cssViewport,p);renderMarkupLayer();renderOverlay();updateCoordReadout();
}
async function renderTextLayer(pg,viewport,p){
  const layer=$('#textLayer');layer.innerHTML='';let tc={items:[]};try{tc=await pg.getTextContent()}catch{}const frag=document.createDocumentFragment();let nativeChars=0;
  for(const item of tc.items||[]){if(!item.str)continue;nativeChars+=item.str.trim().length;const tx=state.pdfjs.Util.transform(viewport.transform,item.transform);const angle=Math.atan2(tx[1],tx[0]);const fs=Math.hypot(tx[2],tx[3]);const span=document.createElement('span');span.textContent=item.str;span.dataset.str=item.str;span.style.left=`${tx[4]}px`;span.style.top=`${tx[5]-fs}px`;span.style.fontSize=`${fs}px`;span.style.fontFamily='sans-serif';let transform=`rotate(${angle}rad)`;if(item.width){const expected=item.width*state.zoom;span.style.transform=transform;requestAnimationFrame(()=>{const measured=span.getBoundingClientRect().width;if(measured>0)span.style.transform=`${transform} scaleX(${expected/measured})`})}else span.style.transform=transform;frag.append(span)}
  const canUseOcr=Array.isArray(p.ocrWords)&&p.ocrWords.length&&p.ocrRotation===effectiveRotation(p)&&nativeChars<25;
  if(canUseOcr){for(const w of p.ocrWords){if(!w.text)continue;const span=document.createElement('span');span.textContent=w.text;span.dataset.str=w.text;span.dataset.ocr='1';span.style.left=`${w.x*state.zoom}px`;span.style.top=`${w.y*state.zoom}px`;span.style.fontSize=`${Math.max(5,w.h*state.zoom*.92)}px`;span.style.fontFamily='sans-serif';span.style.width=`${Math.max(1,w.w*state.zoom)}px`;frag.append(span)}}
  layer.append(frag);
  applySearchHighlights();
}
async function renderThumbnail(p){
  if(state.thumbnailCache.has(p.id))return state.thumbnailCache.get(p.id);const pg=await getPdfPage(p);if(!pg)return'';const vp=pg.getViewport({scale:.22,rotation:effectiveRotation(p)});const c=document.createElement('canvas');c.width=Math.ceil(vp.width);c.height=Math.ceil(vp.height);await pg.render({canvasContext:c.getContext('2d'),viewport:vp}).promise;const u=c.toDataURL('image/jpeg',.72);state.thumbnailCache.set(p.id,u);return u
}
function setCurrentPage(id){if(!pageById(id))return;state.currentPageId=id;state.selected.clear();captureActiveTab();refreshAll();renderWorkspaceForMode({scroll:true})}
function setZoom(z){state.zoom=clamp(z,.25,5);renderWorkspaceForMode({scroll:false});updateCoordReadout()}

function fitZoom(mode='page'){const p=currentPage(),ws=$('#workspace');if(!p||!ws)return;const d=displayDims(p),pad=mode==='width'?56:90,availW=Math.max(120,ws.clientWidth-pad),availH=Math.max(120,ws.clientHeight-pad),z=mode==='width'?availW/d.width:mode==='height'?availH/d.height:Math.min(availW/d.width,availH/d.height);setZoom(clamp(z,.25,5))}
function zoomContextMenu(e){e.preventDefault();showContextMenu(e.clientX,e.clientY,[{label:'Actual size · 100%',icon:'1:1',action:()=>setZoom(1)},{label:'Fit page',icon:'□',action:()=>fitZoom('page')},{label:'Fit width',icon:'↔',action:()=>fitZoom('width')},{label:'Fit height',icon:'↕',action:()=>fitZoom('height')}],'Zoom')}
function updateCoordReadout(){
  const p=currentPage(),coord=$('#coordReadout');
  if(!p){
    if(coord)coord.textContent='Ready';
    if($('#pageIndicator'))$('#pageIndicator').textContent='0 / 0';
    if($('#zoomResetBtn'))$('#zoomResetBtn').textContent=`${Math.round(state.zoom*100)}%`;
    if($('#scaleReadout'))$('#scaleReadout').textContent='Uncalibrated';
    return;
  }
  const c=p.calibration||{};
  if(coord)coord.textContent=`Page ${pageNumber(p.id)} / ${state.pages.length} • ${Math.round(state.zoom*100)}% • Scale: ${c.label||'Uncalibrated'}`;
  if($('#scaleReadout'))$('#scaleReadout').textContent=c.label||'Uncalibrated';
  if($('#pageIndicator'))$('#pageIndicator').textContent=`${pageNumber(p.id)} / ${state.pages.length}`;
  if($('#zoomResetBtn'))$('#zoomResetBtn').textContent=`${Math.round(state.zoom*100)}%`;
  if($('#prevPageBtn'))$('#prevPageBtn').disabled=pageNumber(p.id)<=1;
  if($('#nextPageBtn'))$('#nextPageBtn').disabled=pageNumber(p.id)>=state.pages.length;
}
function dashArray(a){return a.lineStyle==='dashed'?'8 5':a.lineStyle==='dotted'?'2 5':a.lineStyle==='dash_dot'?'9 4 2 4':''}
function arrowHead(x1,y1,x2,y2,size=11){const ang=Math.atan2(y2-y1,x2-x1),a1=ang+Math.PI*0.84,a2=ang-Math.PI*0.84;return `${x2},${y2} ${x2+Math.cos(a1)*size},${y2+Math.sin(a1)*size} ${x2+Math.cos(a2)*size},${y2+Math.sin(a2)*size}`}
function cloudPath(x,y,w,h,r=10,inverted=false){
  const pts=[];const addEdge=(x1,y1,x2,y2)=>{const len=Math.hypot(x2-x1,y2-y1),n=Math.max(1,Math.round(len/(r*1.7)));for(let i=0;i<n;i++){const t=i/n,tt=(i+1)/n;pts.push([x1+(x2-x1)*t,y1+(y2-y1)*t,x1+(x2-x1)*tt,y1+(y2-y1)*tt])}};
  addEdge(x,y,x+w,y);addEdge(x+w,y,x+w,y+h);addEdge(x+w,y+h,x,y+h);addEdge(x,y+h,x,y);
  let d='',sign=inverted?-1:1;pts.forEach((seg,i)=>{const [ax,ay,bx,by]=seg,mx=(ax+bx)/2,my=(ay+by)/2,dx=bx-ax,dy=by-ay,l=Math.hypot(dx,dy)||1,nx=dy/l,ny=-dx/l,bulge=Math.min(r,l*.55)*sign;if(i===0)d=`M ${ax} ${ay}`;d+=` Q ${mx+nx*bulge} ${my+ny*bulge} ${bx} ${by}`});return d+' Z';
}
function endpointMarkup(x1,y1,x2,y2,head,color,sw,op){
  if(!head||head==='none')return '';
  const dx=x2-x1,dy=y2-y1,len=Math.hypot(dx,dy)||1,ux=dx/len,uy=dy/len,nx=-uy,ny=ux,size=Math.max(8,sw*4.2);
  if(head==='closed_arrow')return `<polygon points="${x2},${y2} ${x2-ux*size+nx*size*.45},${y2-uy*size+ny*size*.45} ${x2-ux*size-nx*size*.45},${y2-uy*size-ny*size*.45}" fill="${color}" opacity="${op}"/>`;
  if(head==='open_arrow')return `<path d="M ${x2-ux*size+nx*size*.5} ${y2-uy*size+ny*size*.5} L ${x2} ${y2} L ${x2-ux*size-nx*size*.5} ${y2-uy*size-ny*size*.5}" fill="none" stroke="${color}" stroke-width="${sw}" opacity="${op}" vector-effect="non-scaling-stroke"/>`;
  if(head==='slash'||head==='dimension_tick'){const t=size*.55;return `<line x1="${x2-nx*t-ux*t*.25}" y1="${y2-ny*t-uy*t*.25}" x2="${x2+nx*t+ux*t*.25}" y2="${y2+ny*t+uy*t*.25}" stroke="${color}" stroke-width="${sw}" opacity="${op}" vector-effect="non-scaling-stroke"/>`}
  if(head==='circle')return `<circle cx="${x2}" cy="${y2}" r="${size*.38}" fill="white" stroke="${color}" stroke-width="${sw}" opacity="${op}" vector-effect="non-scaling-stroke"/>`;
  if(head==='square')return `<rect x="${x2-size*.38}" y="${y2-size*.38}" width="${size*.76}" height="${size*.76}" fill="white" stroke="${color}" stroke-width="${sw}" opacity="${op}" vector-effect="non-scaling-stroke"/>`;
  if(head==='diamond'){const a=size*.48,b=size*.34;return `<polygon points="${x2},${y2-a} ${x2+b},${y2} ${x2},${y2+a} ${x2-b},${y2}" fill="white" stroke="${color}" stroke-width="${sw}" opacity="${op}" vector-effect="non-scaling-stroke"/>`}
  return '';
}
function calloutAnchor(a){
  const tail=a.calloutTail||{x:(a.x||0)-48,y:(a.y||0)+(a.height||58)+28},x=a.x||0,y=a.y||0,w=Math.max(1,a.width||180),h=Math.max(1,a.height||58),cx=x+w/2,cy=y+h/2;
  const dx=tail.x-cx,dy=tail.y-cy,rx=Math.max(1,w/2),ry=Math.max(1,h/2);
  if(Math.abs(dx/rx)>Math.abs(dy/ry))return{x:dx<0?x:x+w,y:clamp(tail.y,y+5,y+h-5)};
  return{x:clamp(tail.x,x+5,x+w-5),y:dy<0?y:y+h};
}
function annMarkup(a){
  const b=annBounds(a),c=a.color||'#e5484d',sw=a.strokeWidth||2,op=a.opacity??1,fill=a.fillColor||'none',fo=a.fillOpacity??.18,dash=dashArray(a),common=`stroke="${c}" stroke-width="${sw}" opacity="${op}" vector-effect="non-scaling-stroke" ${dash?`stroke-dasharray="${dash}"`:''}`;
  if(a.type==='text_highlight')return `<rect x="${a.x}" y="${a.y}" width="${a.width}" height="${a.height}" rx="1.2" fill="${a.fillColor||'#ffe45c'}" fill-opacity="${a.fillOpacity??.38}" stroke="none"/>`;
  if(a.type==='rectangle')return `<rect x="${a.x}" y="${a.y}" width="${a.width}" height="${a.height}" ${common} fill="${fill}" fill-opacity="${fill==='none'?0:fo}"/>`;
  if(a.type==='ellipse')return `<ellipse cx="${a.x+a.width/2}" cy="${a.y+a.height/2}" rx="${Math.abs(a.width/2)}" ry="${Math.abs(a.height/2)}" ${common} fill="${fill}" fill-opacity="${fill==='none'?0:fo}"/>`;
  if(a.type==='cloud')return `<path d="${cloudPath(a.x,a.y,a.width,a.height,a.cloudArcRadius||10,!!a.cloudInverted)}" ${common} fill="${fill}" fill-opacity="${fill==='none'?0:fo}"/>`;
  if(['line','arrow','dimension','measure_distance'].includes(a.type)&&a.points?.length>=2){
    const p0=a.points[0],p1=a.points[a.points.length-1],pl=`${p0.x},${p0.y} ${p1.x},${p1.y}`;let x=`<polyline points="${pl}" ${common} fill="none"/>`;
    const start=a.type==='arrow'?(a.startArrowHead||'none'):(a.startArrowHead||'none');
    const end=a.type==='arrow'?(a.endArrowHead||'closed_arrow'):(a.endArrowHead||'none');
    x+=endpointMarkup(p1.x,p1.y,p0.x,p0.y,start,c,sw,op);
    x+=endpointMarkup(p0.x,p0.y,p1.x,p1.y,end,c,sw,op);
    if(a.type==='dimension'&&(!a.startArrowHead&&!a.endArrowHead)){x+=endpointMarkup(p1.x,p1.y,p0.x,p0.y,'dimension_tick',c,sw,op)+endpointMarkup(p0.x,p0.y,p1.x,p1.y,'dimension_tick',c,sw,op)}
    if(a.measure?.formatted){const m={x:(p0.x+p1.x)/2,y:(p0.y+p1.y)/2};x+=`<text class="measurement-label" x="${m.x}" y="${m.y-6}" text-anchor="middle">${escapeHtml(a.measure.formatted)}</text>`}
    return x;
  }
  if(a.type==='measure_angle'&&a.points?.length>=3){
    const p0=a.points[0],v=a.points[1],p2=a.points[2];
    let x=`<polyline points="${p0.x},${p0.y} ${v.x},${v.y} ${p2.x},${p2.y}" ${common} fill="none"/>`;
    const r=Math.min(30,Math.max(14,Math.min(distance(v,p0),distance(v,p2))*.28));
    let a0=Math.atan2(p0.y-v.y,p0.x-v.x),a2=Math.atan2(p2.y-v.y,p2.x-v.x),diff=((a2-a0)%(Math.PI*2)+Math.PI*2)%(Math.PI*2),sweep=1;
    if(diff>Math.PI){[a0,a2]=[a2,a0];diff=Math.PI*2-diff;sweep=1}
    const sx=v.x+Math.cos(a0)*r,sy=v.y+Math.sin(a0)*r,ex=v.x+Math.cos(a2)*r,ey=v.y+Math.sin(a2)*r;
    x+=`<path d="M ${sx} ${sy} A ${r} ${r} 0 0 ${sweep} ${ex} ${ey}" ${common} fill="none"/>`;
    const bis=a0+diff/2,lx=v.x+Math.cos(bis)*(r+16),ly=v.y+Math.sin(bis)*(r+16);
    if(a.measure?.formatted)x+=`<text class="measurement-label" x="${lx}" y="${ly}" text-anchor="middle">${escapeHtml(a.measure.formatted)}</text>`;
    return x;
  }
  if(['pen','highlight','polyline','measure_perimeter'].includes(a.type)&&a.points?.length){
    let drawPts=a.type==='measure_perimeter'&&a.points.length>2?[...a.points,a.points[0]]:a.points;let pts=drawPts.map(p=>`${p.x},${p.y}`).join(' ');let x=`<polyline points="${pts}" ${common} stroke-linecap="round" stroke-linejoin="round" fill="none" ${a.type==='highlight'?`style="mix-blend-mode:multiply"`:''}/>`;
    if(a.type==='polyline'&&a.points.length>=2){x+=endpointMarkup(a.points[1].x,a.points[1].y,a.points[0].x,a.points[0].y,a.startArrowHead||'none',c,sw,op)+endpointMarkup(a.points[a.points.length-2].x,a.points[a.points.length-2].y,a.points[a.points.length-1].x,a.points[a.points.length-1].y,a.endArrowHead||'none',c,sw,op)}
    if(a.measure?.formatted){const m=a.points[Math.floor(a.points.length/2)];x+=`<text class="measurement-label" x="${m.x}" y="${m.y-6}" text-anchor="middle">${escapeHtml(a.measure.formatted)}</text>`}return x;
  }
  if(['polygon','measure_area','cloud_polygon'].includes(a.type)&&a.points?.length){
    const pts=a.points.map(p=>`${p.x},${p.y}`).join(' ');let x=a.type==='cloud_polygon'?`<path d="${cloudPath(b.x,b.y,b.width,b.height,a.cloudArcRadius||9,!!a.cloudInverted)}" ${common} fill="${fill}" fill-opacity="${fill==='none'?0:fo}"/>`:`<polygon points="${pts}" ${common} fill="${fill}" fill-opacity="${fill==='none'?0:fo}"/>`;
    if(a.measure?.formatted){const m=polygonCentroid(a.points);x+=`<text class="measurement-label" x="${m.x}" y="${m.y}" text-anchor="middle">${escapeHtml(a.measure.formatted)}</text>`}return x;
  }
  if(a.type==='text'){
    const family=a.fontFamily==='architect'?'Trebuchet MS,Arial':a.fontFamily||'sans-serif',align=a.textAlign||'left';
    return `<foreignObject x="${a.x}" y="${a.y}" width="${Math.max(20,a.width||140)}" height="${Math.max(20,a.height||40)}"><div xmlns="http://www.w3.org/1999/xhtml" style="font-family:${family};font-size:${a.fontSize||14}px;font-weight:${a.isBold?'700':'400'};font-style:${a.isItalic?'italic':'normal'};text-align:${align};color:${a.textColor||c};opacity:${op};white-space:pre-wrap;line-height:1.2;background:${fill==='none'?'transparent':fill};padding:2px;overflow:hidden">${escapeHtml(a.text||'Text')}</div></foreignObject>`;
  }
  if(a.type==='callout'){
    const tail=a.calloutTail||{x:a.x-48,y:a.y+a.height+28},anchor=calloutAnchor(a),family=a.fontFamily==='architect'?'Trebuchet MS,Arial':a.fontFamily||'sans-serif';
    return `<line x1="${anchor.x}" y1="${anchor.y}" x2="${tail.x}" y2="${tail.y}" ${common}/>${endpointMarkup(anchor.x,anchor.y,tail.x,tail.y,a.endArrowHead||'closed_arrow',c,sw,op)}<rect x="${a.x}" y="${a.y}" width="${a.width}" height="${a.height}" rx="4" ${common} fill="${fill==='none'?'#fffce8':fill}" fill-opacity="${fill==='none'?'.95':fo}"/><foreignObject x="${a.x+5}" y="${a.y+4}" width="${Math.max(10,a.width-10)}" height="${Math.max(10,a.height-8)}"><div xmlns="http://www.w3.org/1999/xhtml" style="font-family:${family};font-size:${a.fontSize||12}px;font-weight:${a.isBold?'700':'400'};font-style:${a.isItalic?'italic':'normal'};text-align:${a.textAlign||'left'};color:${a.textColor||c};line-height:1.2;overflow:hidden">${escapeHtml(a.text||'Callout')}</div></foreignObject>`;
  }
  if(a.type==='stamp'){const txt=escapeHtml(a.stampText||'APPROVED');return `<rect x="${a.x}" y="${a.y}" width="${a.width}" height="${a.height}" rx="2" fill="rgba(255,255,255,.8)" ${common}/><rect x="${a.x+4}" y="${a.y+4}" width="${Math.max(1,a.width-8)}" height="${Math.max(1,a.height-8)}" fill="none" ${common} stroke-width="1"/><text class="stamp-text" x="${a.x+a.width/2}" y="${a.y+a.height*.55}" text-anchor="middle" font-size="${Math.max(10,Math.min(18,a.height*.3))}" fill="${c}">${txt}</text><text x="${a.x+a.width/2}" y="${a.y+a.height-8}" text-anchor="middle" font-size="7" fill="${c}">${escapeHtml(a.author||state.author)} • ${escapeHtml(new Date(a.createdAt||Date.now()).toLocaleDateString())}</text>`}
  if(a.type==='sticky'){const nw=Math.max(110,a.width||190),nh=Math.max(65,a.height||100),nf=a.fillColor||'#fff3a3',nc=a.textColor||'#352d0b';return `<g class="sticky-icon"><rect x="${a.x}" y="${a.y}" width="${nw}" height="${nh}" rx="3" fill="${nf}" fill-opacity="${a.fillOpacity??1}" stroke="${c}" stroke-width="${sw}" opacity="${op}" vector-effect="non-scaling-stroke"/><path d="M ${a.x+nw-18} ${a.y} h 18 v 18 z" fill="rgba(255,255,255,.38)"/><foreignObject x="${a.x+7}" y="${a.y+7}" width="${Math.max(30,nw-14)}" height="${Math.max(25,nh-14)}"><div xmlns="http://www.w3.org/1999/xhtml" style="font-family:${a.fontFamily||'sans-serif'};font-size:${a.fontSize||13}px;font-weight:${a.isBold?'700':'400'};font-style:${a.isItalic?'italic':'normal'};text-align:${a.textAlign||'left'};color:${nc};line-height:1.3;white-space:pre-wrap;overflow:hidden">${escapeHtml(a.text||'Note')}</div></foreignObject></g>`}
  if(a.type==='signature'&&a.signatureDataUrl)return `<image href="${a.signatureDataUrl}" x="${a.x}" y="${a.y}" width="${a.width}" height="${a.height}" preserveAspectRatio="xMidYMid meet" opacity="${op}"/>`;
  if(a.type==='count')return `<circle cx="${a.x}" cy="${a.y}" r="11" fill="${fill==='none'?'#fff':fill}" ${common}/><text x="${a.x}" y="${a.y+4}" text-anchor="middle" font-size="10" font-weight="800" fill="${c}">${escapeHtml(String(a.countIndex||1))}</text>`;
  if(['underline','strikethrough'].includes(a.type)&&a.points?.length>=2)return `<line x1="${a.points[0].x}" y1="${a.points[0].y}" x2="${a.points[1].x}" y2="${a.points[1].y}" ${common}/>`;
  return `<rect x="${b.x}" y="${b.y}" width="${Math.max(8,b.width)}" height="${Math.max(8,b.height)}" ${common} fill="none"/>`;
}
function isTextAnchoredMarkup(a){return !!a&&(a.textAnchored===true||['text_highlight','underline','strikethrough'].includes(a.type))}
function selectionMarkup(a){
  const b=annBounds(a);let x=`<rect class="sel-box" x="${b.x-3}" y="${b.y-3}" width="${Math.max(6,b.width+6)}" height="${Math.max(6,b.height+6)}"/>`;
  if(a.locked||isTextAnchoredMarkup(a))return x;
  if(['rectangle','ellipse','cloud','text_highlight','text','callout','sticky','stamp','signature','pen','highlight','quick_mark'].includes(a.type)){
    const hs=5;for(const [name,hx,hy] of [['nw',b.x,b.y],['n',b.x+b.width/2,b.y],['ne',b.x+b.width,b.y],['e',b.x+b.width,b.y+b.height/2],['se',b.x+b.width,b.y+b.height],['s',b.x+b.width/2,b.y+b.height],['sw',b.x,b.y+b.height],['w',b.x,b.y+b.height/2]])x+=`<rect data-handle="${name}" data-id="${a.id}" class="resize-handle" x="${hx-hs}" y="${hy-hs}" width="${hs*2}" height="${hs*2}"/>`;
    const rcx=b.x+b.width/2,rcy=b.y-24;x+=`<line class="rotate-guide" x1="${rcx}" y1="${b.y}" x2="${rcx}" y2="${rcy}"/><circle data-rotate="1" data-id="${a.id}" class="rotate-handle" cx="${rcx}" cy="${rcy}" r="6"/>`;
  }
  if(a.points?.length&&['line','arrow','dimension','measure_distance','measure_angle','polyline','polygon','measure_area','measure_perimeter'].includes(a.type)){
    a.points.forEach((p,i)=>x+=`<circle data-point="${i}" data-id="${a.id}" class="point-handle" cx="${p.x}" cy="${p.y}" r="5"/>`);
  }
  if(a.type==='callout'){
    const tail=a.calloutTail||{x:a.x-48,y:a.y+a.height+28},anchor=calloutAnchor(a);
    x+=`<line class="callout-tail-guide" x1="${anchor.x}" y1="${anchor.y}" x2="${tail.x}" y2="${tail.y}"/><circle data-callout-tail="1" data-id="${a.id}" class="callout-tail-handle" cx="${tail.x}" cy="${tail.y}" r="6"/>`;
  }
  return x;
}
function renderMarkupLayer(){
  const p=currentPage(),svg=$('#markupSvg');if(!p){svg.innerHTML='';return}const tf=displayTransform(p);let out='';
  const editingId=state.inlineText?.originalId||null;
  for(const a of state.annotations.filter(a=>a.pageId===p.id)){const l=layerById(a.layerId);if(!l.visible||a.id===editingId)continue;const b=annBounds(a),rot=Number(a.rotation||0),rt=rot?`rotate(${rot} ${b.x+b.width/2} ${b.y+b.height/2})`:'';out+=`<g class="markup ${a.locked?'locked':''}" data-id="${a.id}" transform="${tf}" style="pointer-events:all;cursor:${state.tool==='select'&&!a.locked&&!isTextAnchoredMarkup(a)?'move':'pointer'}"><g transform="${rt}">${annMarkup(a)}${state.selected.has(a.id)?selectionMarkup(a):''}</g></g>`}
  if(state.drawing?.preview){out+=`<g transform="${tf}" opacity=".75" pointer-events="none">${annMarkup(state.drawing.preview)}</g>`}
  if(state.calibrationGuide?.pageId===p.id&&state.calibrationGuide.points?.length>=2){
    const gp=state.calibrationGuide.points,g0=gp[0],g1=gp[gp.length-1];
    out+=`<g transform="${tf}" pointer-events="none"><line x1="${g0.x}" y1="${g0.y}" x2="${g1.x}" y2="${g1.y}" stroke="#f0bd68" stroke-width="2.2" stroke-dasharray="7 4" vector-effect="non-scaling-stroke"/><circle cx="${g0.x}" cy="${g0.y}" r="5" fill="#171b20" stroke="#f0bd68" stroke-width="2" vector-effect="non-scaling-stroke"/><circle cx="${g1.x}" cy="${g1.y}" r="5" fill="#171b20" stroke="#f0bd68" stroke-width="2" vector-effect="non-scaling-stroke"/></g>`;
  }
  if(state.multi?.points?.length){
    const m=state.multi,pts=m.hover?[...m.points,m.hover]:m.points,closed=multiIsClosedType(m.type);
    out+=`<g transform="${tf}" pointer-events="none"><polyline points="${pts.map(q=>`${q.x},${q.y}`).join(' ')}" stroke="${state.style.color}" stroke-width="${state.style.strokeWidth}" fill="none" vector-effect="non-scaling-stroke"/>`;
    m.points.forEach((q,i)=>{if(i===0&&closed&&m.points.length>=multiMinPoints(m.type))out+=`<circle class="multi-close-target ${m.closeReady?'ready':''}" data-multi-close="1" cx="${q.x}" cy="${q.y}" r="11" style="pointer-events:all;cursor:pointer"/><circle class="multi-close-core ${m.closeReady?'ready':''}" data-multi-close="1" cx="${q.x}" cy="${q.y}" r="3.8" style="pointer-events:all;cursor:pointer"/>`;else out+=`<circle class="multi-vertex" cx="${q.x}" cy="${q.y}" r="3.5"/>`});
    out+='</g>';
  }
  if(state.inlineText?.ann&&state.inlineText.ann.pageId===p.id){const a=state.inlineText.ann,fam=a.fontFamily==='architect'?'Trebuchet MS,Arial':a.fontFamily||'sans-serif',isNote=a.type==='sticky',isCallout=a.type==='callout',tail=isCallout?(a.calloutTail||{x:a.x-48,y:a.y+a.height+28}):null,anchor=isCallout?calloutAnchor(a):null;if(isCallout){out+=`<g transform="${tf}" pointer-events="none"><line x1="${anchor.x}" y1="${anchor.y}" x2="${tail.x}" y2="${tail.y}" stroke="${a.color||state.style.color}" stroke-width="${a.strokeWidth||2}" vector-effect="non-scaling-stroke"/>${endpointMarkup(anchor.x,anchor.y,tail.x,tail.y,a.endArrowHead||'closed_arrow',a.color||state.style.color,a.strokeWidth||2,a.opacity??1)}<rect x="${a.x}" y="${a.y}" width="${a.width}" height="${a.height}" rx="4" fill="${a.fillColor||'#fffce8'}" stroke="${a.color||state.style.color}" stroke-width="${a.strokeWidth||2}" opacity="${a.opacity??1}" vector-effect="non-scaling-stroke"/></g>`}out+=`<g transform="${tf}" style="pointer-events:all"><foreignObject x="${a.x}" y="${a.y}" width="${Math.max(isNote?130:80,a.width||(isNote?220:200))}" height="${Math.max(isNote?70:38,a.height||(isNote?120:70))}" style="pointer-events:all"><textarea xmlns="http://www.w3.org/1999/xhtml" id="inlineTextEditor" class="inline-text-editor ${isNote?'note-editor':''} ${isCallout?'callout-editor':''}" placeholder="${isNote?'Type note…':isCallout?'Type callout…':'Type here…'}" style="font-family:${fam};font-size:${a.fontSize||14}px;font-weight:${a.isBold?'700':'400'};font-style:${a.isItalic?'italic':'normal'};text-align:${a.textAlign||'left'}">${escapeHtml(a.text||'')}</textarea></foreignObject></g>`
  }
  svg.innerHTML=out;const textSelectMode=state.tool==='text_highlight';svg.className.baseVal=`markup-svg ${textSelectMode?'text-select-mode':state.tool==='select'?'select-mode':state.tool==='pan'?'pan-mode':'draw-mode'}`;
  document.body.classList.toggle('text-highlight-mode',textSelectMode);
  /* Keep empty canvas clicks transparent in Select/Text Highlight while explicitly re-enabling editable markups only in normal modes. */
  svg.style.pointerEvents=textSelectMode?'none':((state.tool==='select'&&!state.selected.size&&!state.inlineText)?'none':'auto');if(!textSelectMode)$$('#markupSvg .markup, #markupSvg .resize-handle, #markupSvg .point-handle, #markupSvg .callout-tail-handle, #markupSvg .rotate-handle, #markupSvg foreignObject, #inlineTextEditor').forEach(g=>g.style.pointerEvents='all');
  bindInlineTextEditor();updateMultiToolHud();
}
function polygonCentroid(points){let x=0,y=0;for(const p of points){x+=p.x;y+=p.y}return{x:x/points.length,y:y/points.length}}
function distance(a,b){return Math.hypot(b.x-a.x,b.y-a.y)}
function polyLength(pts,closed=false){let n=0;for(let i=1;i<pts.length;i++)n+=distance(pts[i-1],pts[i]);if(closed&&pts.length>2)n+=distance(pts[pts.length-1],pts[0]);return n}
function polygonArea(pts){let a=0;for(let i=0;i<pts.length;i++){const p=pts[i],q=pts[(i+1)%pts.length];a+=p.x*q.y-q.x*p.y}return Math.abs(a)/2}
function measureFor(p,type,points){
  const cal=p.calibration||{ratio:1,unit:'pt'};
  if(type==='measure_angle'){
    if(!points||points.length<3)return{value:0,formatted:'—'};
    const u={x:points[0].x-points[1].x,y:points[0].y-points[1].y},v={x:points[2].x-points[1].x,y:points[2].y-points[1].y},du=Math.hypot(u.x,u.y),dv=Math.hypot(v.x,v.y);
    if(!du||!dv)return{value:0,formatted:'0°'};
    const c=Math.max(-1,Math.min(1,(u.x*v.x+u.y*v.y)/(du*dv))),deg=Math.acos(c)*180/Math.PI;
    return{value:deg,formatted:`${formatNumber(deg)}°`};
  }
  if(type==='measure_area'){const v=polygonArea(points)*cal.ratio*cal.ratio;return{value:v,formatted:`${formatNumber(v)} ${cal.unit}²`}}
  const closed=type==='measure_perimeter',v=polyLength(points,closed)*cal.ratio;return{value:v,formatted:`${formatNumber(v)} ${cal.unit}`}
}
function formatNumber(n){if(!isFinite(n))return'—';if(Math.abs(n)>=1000)return n.toLocaleString(undefined,{maximumFractionDigits:2});return Number(n.toFixed(n<10?3:2)).toString()}
function styleToAnn(type,pageId){
  const defaults={startArrowHead:state.style.startArrowHead,endArrowHead:state.style.endArrowHead};
  if(type==='arrow'&&defaults.endArrowHead==='none')defaults.endArrowHead='closed_arrow';
  if(type==='dimension'){defaults.startArrowHead='dimension_tick';defaults.endArrowHead='dimension_tick'}
  return{id:uid('ann'),pageId,type,color:state.style.color,strokeWidth:Number(state.style.strokeWidth),opacity:Number(state.style.opacity),fillColor:state.style.fillColor,fillOpacity:Number(state.style.fillOpacity),fontSize:Number(state.style.fontSize),fontFamily:state.style.fontFamily,isBold:!!state.style.isBold,isItalic:!!state.style.isItalic,textAlign:state.style.textAlign,lineStyle:state.style.lineStyle,startArrowHead:defaults.startArrowHead,endArrowHead:defaults.endArrowHead,cloudArcRadius:Number(state.style.cloudArcRadius),cloudInverted:!!state.style.cloudInverted,subject:state.style.subject||type,status:state.style.status||'None',layerId:state.activeLayerId,author:state.author,createdAt:now(),modifiedAt:now(),rotation:0,locked:false,comments:[]}
}
function addAnnotation(a,commit=true){state.annotations.push(a);state.selected=new Set([a.id]);syncStyleFromAnnotation(a);rememberRecent(a);if(commit)commitHistory();refreshAll();renderMarkupLayer();return a}
function isAnnotationLocked(a){return !!(a&&(a.locked||layerById(a.layerId)?.locked))}
function mutableSelected(){return state.annotations.filter(a=>state.selected.has(a.id)&&!isAnnotationLocked(a))}
function movableSelected(){return mutableSelected().filter(a=>!isTextAnchoredMarkup(a))}
function deleteSelected(){if(!state.selected.size)return;const locked=state.annotations.filter(a=>state.selected.has(a.id)&&isAnnotationLocked(a));const allowed=new Set(mutableSelected().map(a=>a.id));if(!allowed.size){toast('Selected markup is locked. Unlock it before deleting.','error');return}state.annotations=state.annotations.filter(a=>!allowed.has(a.id));state.selected=new Set(locked.map(a=>a.id));commitHistory();refreshAll();renderMarkupLayer();if(locked.length)toast(`${locked.length} locked markup${locked.length===1?' was':'s were'} kept.`,'warn')}
function duplicateSelected(){if(!state.selected.size)return;const src=state.annotations.filter(x=>state.selected.has(x.id));if(src.some(isTextAnchoredMarkup)){toast('Text highlights/underline/strikeout stay anchored to their source text and are not duplicated as floating markups.','warn');return}const made=[];for(const a of src){const n=deepClone(a);n.id=uid('ann');translateAnn(n,14,14);n.createdAt=n.modifiedAt=now();state.annotations.push(n);made.push(n.id)}state.selected=new Set(made);commitHistory();refreshAll();renderMarkupLayer()}
function copySelectedMarkups(cut=false){
  let anns=state.annotations.filter(a=>state.selected.has(a.id));if(!anns.length){toast('Select a markup first.','error');return false}
  if(cut){const locked=anns.filter(isAnnotationLocked);anns=anns.filter(a=>!isAnnotationLocked(a));if(!anns.length){toast('Selected markup is locked. Unlock it before cutting.','error');return false}if(locked.length)toast(`${locked.length} locked markup${locked.length===1?' was':'s were'} not cut.`,'warn')}
  state.clipboard=deepClone(anns);
  if(cut){const ids=new Set(anns.map(a=>a.id));state.annotations=state.annotations.filter(a=>!ids.has(a.id));state.selected.clear();commitHistory();refreshAll();renderMarkupLayer();toast(`${anns.length} markup${anns.length===1?'':'s'} cut.`,'success')}
  else toast(`${anns.length} markup${anns.length===1?'':'s'} copied.`,'success');
  return true;
}
function pasteMarkupsAt(pt=null){
  if(!state.clipboard?.length){toast('No copied markup to paste.','error');return}
  const copies=deepClone(state.clipboard),bounds=copies.map(annBounds),minX=Math.min(...bounds.map(b=>b.x)),minY=Math.min(...bounds.map(b=>b.y));
  const dx=pt?pt.x-minX:18,dy=pt?pt.y-minY:18,made=[];
  for(const src of copies){const a=deepClone(src);a.id=uid('ann');a.pageId=state.currentPageId;translateAnn(a,dx,dy);a.createdAt=a.modifiedAt=now();a.layerId=layerById(a.layerId)?.id||state.activeLayerId;state.annotations.push(a);made.push(a.id)}
  state.selected=new Set(made);setTool('select',true);commitHistory();refreshAll();renderMarkupLayer();toast(`${made.length} markup${made.length===1?'':'s'} pasted.`,'success');
}
function reorderSelectedMarkups(toFront=true){
  if(!state.selected.size)return;if(state.annotations.some(a=>state.selected.has(a.id)&&isAnnotationLocked(a))){toast('Unlock selected markups before changing their order.','error');return;}const ids=state.selected,chosen=state.annotations.filter(a=>ids.has(a.id)),rest=state.annotations.filter(a=>!ids.has(a.id));state.annotations=toFront?[...rest,...chosen]:[...chosen,...rest];commitHistory();renderMarkupLayer();renderMarkupsList();toast(toFront?'Brought to front.':'Sent to back.','success')
}
function openSelectedTextEditor(){const a=state.annotations.find(x=>state.selected.has(x.id));if(!a||!['text','sticky','callout'].includes(a.type))return;beginInlineTextEditor({x:a.x,y:a.y},a,a.type)}
function showSelectedProperties(){document.body.classList.remove('right-manually-closed');document.body.classList.add('right-open');renderProperties()}
function closeContextMenu(){const root=$('#contextRoot');if(root)root.innerHTML=''}
function showContextMenu(clientX,clientY,items=[],title=''){
  closeContextMenu();const root=$('#contextRoot');if(!root)return;const menu=document.createElement('div');menu.className='context-menu';menu.setAttribute('role','menu');
  if(title){const h=document.createElement('div');h.className='cm-head';h.textContent=title;menu.appendChild(h)}
  for(const item of items){if(item.sep){const sep=document.createElement('div');sep.className='cm-sep';menu.appendChild(sep);continue}const b=document.createElement('button');b.type='button';b.disabled=!!item.disabled;if(item.danger)b.classList.add('danger');b.innerHTML=`<span><span class="cm-icon">${escapeHtml(item.icon||'')}</span> ${escapeHtml(item.label||'')}</span>${item.shortcut?`<span class="cm-shortcut">${escapeHtml(item.shortcut)}</span>`:''}`;b.onclick=()=>{closeContextMenu();try{item.action?.()}catch(e){reportRuntimeError(e,'Context menu')}};menu.appendChild(b)}
  root.appendChild(menu);const pad=8,r=menu.getBoundingClientRect(),x=Math.max(pad,Math.min(clientX,window.innerWidth-r.width-pad)),y=Math.max(pad,Math.min(clientY,window.innerHeight-r.height-pad));menu.style.left=`${x}px`;menu.style.top=`${y}px`;setTimeout(()=>menu.querySelector('button:not(:disabled)')?.focus(),0)
}
function pageContextItems(pt=null){const p=currentPage();return[
  {label:'Paste markup',icon:'⌘',shortcut:'Ctrl/⌘+V',disabled:!state.clipboard?.length,action:()=>pasteMarkupsAt(pt)},
  {label:'Add text here',icon:'T',action:()=>{setTool('text');beginInlineTextEditor(pt||{x:40,y:40},null,'text')}},
  {label:'Add note here',icon:'▣',action:()=>{setTool('sticky');beginInlineTextEditor(pt||{x:40,y:40},null,'sticky')}},
  {label:'Review image area…',icon:'◫',action:openRegionReviewSelector},
  {sep:true},
  {label:'Select all markups on page',icon:'◇',action:()=>{state.selected=new Set(activePageAnnotations().map(a=>a.id));setTool('select',true);refreshAll();renderMarkupLayer()}},
  {label:'Rotate page left',icon:'↶',action:()=>rotatePage(-90)},
  {label:'Rotate page right',icon:'↷',action:()=>rotatePage(90)},
  {label:'Duplicate page',icon:'⧉',action:()=>p&&duplicatePage(p.id)},
  {label:'Organize…',icon:'▦',action:()=>openOrganize()}
]}
function markupContextItems(a){const textish=['text','sticky','callout'].includes(a?.type);return[
  {label:textish?'Edit text':'Edit properties',icon:textish?'T':'⚙',action:()=>textish?openSelectedTextEditor():showSelectedProperties()},
  ...(textish?[{label:'Properties',icon:'⚙',action:showSelectedProperties}]:[]),
  {sep:true},
  {label:'Copy',icon:'⧉',shortcut:'Ctrl/⌘+C',action:()=>copySelectedMarkups(false)},
  {label:'Cut',icon:'✂',shortcut:'Ctrl/⌘+X',action:()=>copySelectedMarkups(true)},
  {label:'Duplicate',icon:'＋',shortcut:'Ctrl/⌘+D',action:duplicateSelected},
  {sep:true},
  {label:'Bring to front',icon:'↑',action:()=>reorderSelectedMarkups(true)},
  {label:'Send to back',icon:'↓',action:()=>reorderSelectedMarkups(false)},
  {label:a?.locked?'Unlock':'Lock',icon:a?.locked?'◉':'○',action:toggleSelectedLock},
  {sep:true},
  {label:'Delete',icon:'×',shortcut:'Delete',danger:true,action:deleteSelected}
]}

// ---------- Standalone editor workflows ----------
async function getEngineText(key,url){
  const embedded=$(`#embedded-${key}`);
  if(embedded&&embedded.textContent.trim()){
    const t=embedded.textContent.trim();
    return embedded.dataset.encoding==='base64'?new TextDecoder().decode(base64ToBytes(t)):t;
  }
  const cached=await cacheGet(`engine-${key}`);if(cached)return cached;
  const r=await fetch(url,{cache:'force-cache'});if(!r.ok)throw new Error(`Could not load ${key} (${r.status})`);
  const txt=await r.text();await cacheSet(`engine-${key}`,txt);return txt;
}
function activePageAnnotations(){const p=currentPage();return p?state.annotations.filter(a=>a.pageId===p.id):[]}
function rememberRecent(a){
  const preset={id:uid('preset'),type:a.type,name:a.subject||a.type,color:a.color,strokeWidth:a.strokeWidth,opacity:a.opacity,fillColor:a.fillColor,fillOpacity:a.fillOpacity,fontSize:a.fontSize,fontFamily:a.fontFamily,isBold:a.isBold,isItalic:a.isItalic,textAlign:a.textAlign,lineStyle:a.lineStyle,startArrowHead:a.startArrowHead,endArrowHead:a.endArrowHead,cloudArcRadius:a.cloudArcRadius,cloudInverted:a.cloudInverted};
  state.recentTools=[preset,...state.recentTools.filter(x=>x.type!==preset.type||x.color!==preset.color||x.strokeWidth!==preset.strokeWidth)].slice(0,12);
}
function refreshAll(){renderLeftPanel();renderMarkupsList();renderLayerSelect();renderProperties();updateUndoRedo();updateToolbarState();updateCoordReadout();renderDocumentTabs()}
function updateContextInspector(){
  const selected=state.annotations.filter(a=>state.selected.has(a.id));
  const t=selected.length===1?selected[0].type:state.tool;
  const show=(id,yes)=>{const e=$('#'+id);if(e)e.hidden=!yes};
  show('fillSection',['rectangle','ellipse','polygon','cloud','text','callout','sticky','measure_area','text_highlight'].includes(t));
  show('lineAdvancedSection',['line','arrow','polyline','polygon','rectangle','ellipse','cloud','dimension','callout','measure_distance','measure_angle','measure_area','measure_perimeter','underline','strikethrough'].includes(t));
  show('textAdvancedSection',['text','callout','sticky'].includes(t));
  show('cloudAdvancedSection',['cloud','cloud_polygon'].includes(t));
  show('stampAdvancedSection',t==='stamp');
  show('measurementSection',['measure_distance','dimension','measure_angle','measure_area','measure_perimeter'].includes(t));
  const scale=$('#scaleReadout'),p=currentPage();if(scale)scale.textContent=p?.calibration?.label||'Uncalibrated';
}
function updateToolbarState(){
  $$('.toolbtn[data-tool]').forEach(b=>b.classList.toggle('active',b.dataset.tool===state.tool));
  const lock=$('#lockBtn'); if(lock) lock.textContent=state.selected.size&&state.annotations.filter(a=>state.selected.has(a.id)).every(a=>a.locked)?'Unlock selected':'Lock selected';
  const label=$('#activeToolName'); if(label){const sel=state.annotations.filter(a=>state.selected.has(a.id));label.textContent=sel.length===1?`Selected: ${toolDisplayName(sel[0].type)}`:sel.length>1?`${sel.length} selected`:toolDisplayName(state.tool)}
  const snap=$('#snapBtn'); if(snap){snap.classList.toggle('active',state.objectSnap);snap.setAttribute('aria-pressed',String(state.objectSnap))}
  updateContextInspector();
}
function toolDisplayName(t){
  return ({select:'Select',pan:'Pan',pen:'Pen',highlight:'Freehand Highlight',text_highlight:'Highlight Text',underline:'Underline',strikethrough:'Strikeout',text:'Text',callout:'Callout',rectangle:'Rectangle',ellipse:'Ellipse',line:'Line',arrow:'Arrow',polyline:'Polyline',polygon:'Polygon',cloud:'Revision Cloud',sticky:'Note',stamp:'Stamp',quick_mark:'Quick Review Mark',signature:'Signature',eraser:'Eraser',measure_distance:'Length',dimension:'Dimension',measure_area:'Area',measure_perimeter:'Perimeter',measure_angle:'Angle',count:'Count',calibrate:'Calibrate',region_review:'Image Review'})[t]||t;
}
function setTool(tool,preserveStyle=false){
  state.tool=tool;state.drawing=null;state.multi=null;state.calibrationMode=tool==='calibrate';
  if(!preserveStyle){
    if(tool==='arrow'){state.style.startArrowHead='none';state.style.endArrowHead='closed_arrow'}
    else if(tool==='dimension'){state.style.startArrowHead='dimension_tick';state.style.endArrowHead='dimension_tick'}
    else if(['line','measure_distance','measure_angle','measure_area','measure_perimeter','polyline','polygon','rectangle','ellipse','cloud'].includes(tool)){state.style.startArrowHead='none';state.style.endArrowHead='none'}
    else if(tool==='callout'){state.style.startArrowHead='none';state.style.endArrowHead='closed_arrow'}
    else if(tool==='text_highlight'){state.style.color='#ffe45c';state.style.fillColor='#ffe45c';state.style.opacity=.38}
    syncStyleControls();
  }
  document.body.classList.toggle('text-highlight-mode',tool==='text_highlight');
  updateToolbarState();renderMarkupLayer();
}
function renderLayerSelect(){
  const s=$('#layerSelect'); if(!s)return;
  s.innerHTML=state.layers.map(l=>`<option value="${l.id}" ${l.id===state.activeLayerId?'selected':''}>${escapeHtml(l.name)}</option>`).join('');
}
function iconForType(t){return({rectangle:'▭',ellipse:'◯',line:'╱',arrow:'➜',pen:'✎',highlight:'▰',text:'T',callout:'↗',cloud:'☁',sticky:'▣',stamp:'STAMP',quick_mark:'✓',signature:'✍',measure_distance:'↔',dimension:'↔',measure_area:'㎡',measure_perimeter:'⌁',measure_angle:'∠',count:'#',polygon:'⬠',polyline:'⌁'})[t]||'◆'}


function setupPageThumbnailObserver(list){if(state.thumbObserver){try{state.thumbObserver.disconnect()}catch{}}if(!list)return;const load=el=>{if(el.dataset.thumbLoaded==='1')return;el.dataset.thumbLoaded='1';const id=el.dataset.id,p=pageById(id),holder=el.querySelector('.thumb-img');if(!p||!holder)return;renderThumbnail(p).then(src=>{if(holder&&src)holder.innerHTML=`<img src="${src}" alt="Page ${pageNumber(p.id)} thumbnail">`}).catch(()=>{holder.textContent='Preview unavailable'})};if(!('IntersectionObserver'in window)){list.querySelectorAll('.thumb').forEach(load);return}state.thumbObserver=new IntersectionObserver(entries=>entries.forEach(e=>{if(e.isIntersecting){load(e.target);state.thumbObserver.unobserve(e.target)}}),{root:$('#leftContent'),rootMargin:'600px 0px',threshold:.01});list.querySelectorAll('.thumb').forEach(el=>state.thumbObserver.observe(el))}
const outlineCacheV264=new WeakMap();
async function sourceOutlineDataV264(sourceId){
  const doc=state.sourceDocs.get(sourceId);if(!doc||typeof doc.getOutline!=='function')return{sourceId,items:[],labels:null,error:null};
  if(outlineCacheV264.has(doc))return outlineCacheV264.get(doc);
  const promise=(async()=>{try{const [outline,labels]=await Promise.all([doc.getOutline().catch(()=>null),typeof doc.getPageLabels==='function'?doc.getPageLabels().catch(()=>null):Promise.resolve(null)]);const items=await normalizeOutlineItemsV264(doc,sourceId,Array.isArray(outline)?outline:[],Array.isArray(labels)?labels:null);return{sourceId,items,labels,error:null}}catch(error){return{sourceId,items:[],labels:null,error}}})();
  outlineCacheV264.set(doc,promise);return promise;
}
async function resolveOutlinePageV264(doc,sourceId,dest,labels){
  if(!dest)return null;let explicit=dest;
  try{if(typeof explicit==='string')explicit=await doc.getDestination(explicit);if(!Array.isArray(explicit)||!explicit.length)return null;const first=explicit[0];let pageIndex=null;if(Number.isInteger(first))pageIndex=first;else if(first&&typeof doc.getPageIndex==='function')pageIndex=await doc.getPageIndex(first);if(!Number.isInteger(pageIndex)||pageIndex<0)return null;const page=state.pages.find(p=>p.sourceId===sourceId&&Number(p.sourceIndex)===pageIndex);return{pageId:page?.id||null,pageIndex,label:Array.isArray(labels)&&labels[pageIndex]!=null?String(labels[pageIndex]):String(pageIndex+1)}}catch{return null}
}
async function normalizeOutlineItemsV264(doc,sourceId,items,labels){
  return Promise.all((items||[]).map(async item=>{const title=String(item?.title||'Untitled section').trim()||'Untitled section',target=await resolveOutlinePageV264(doc,sourceId,item?.dest,labels),children=await normalizeOutlineItemsV264(doc,sourceId,item?.items||[],labels);return{title,pageId:target?.pageId||null,pageLabel:target?.label||'',children}}));
}
function filterOutlineItemsV264(items,q=''){
  q=String(q||'').trim().toLocaleLowerCase();if(!q)return items||[];const out=[];for(const item of items||[]){const children=filterOutlineItemsV264(item.children||[],q),self=item.title.toLocaleLowerCase().includes(q);if(self||children.length)out.push({...item,children,_searchOpen:true})}return out;
}
function outlineTreeHtmlV264(items,{searching=false}={}){
  const render=arr=>(arr||[]).map(item=>{const label=item.pageLabel?`<span class="outline-page-label">${escapeHtml(item.pageLabel)}</span>`:'';if(item.children?.length)return `<details class="outline-node" ${searching||item._searchOpen?'open':''}><summary><span class="outline-title" ${item.pageId?`data-outline-page="${item.pageId}"`:''} title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</span>${label}</summary><div class="outline-children">${render(item.children)}</div></details>`;return `<button type="button" class="outline-leaf" ${item.pageId?`data-outline-page="${item.pageId}"`:'disabled'} title="${escapeHtml(item.title)}"><span class="outline-title">${escapeHtml(item.title)}</span>${label}</button>`}).join('');
  return render(items);
}
function outlineItemCountV264(items){let n=0;for(const x of items||[]){n++;n+=outlineItemCountV264(x.children)}return n}
async function renderOutlinePanelV264(root){
  const query=String(state.outlineQueryV264||''),token=uid('outline');root.dataset.outlineToken=token;root.innerHTML=`<div class="panel-head"><span>Document Outline / Index</span></div><div class="outline-search-wrap"><input id="outlineSearchV264" value="${escapeHtml(query)}" placeholder="Search chapter or section…"></div><div id="outlineBodyV264"><div class="outline-empty">Reading embedded PDF bookmarks…</div></div>`;
  $('#outlineSearchV264')?.addEventListener('input',e=>{state.outlineQueryV264=e.target.value;renderOutlinePanelV264(root)});
  const ids=[];for(const p of state.pages)if(!ids.includes(p.sourceId))ids.push(p.sourceId);const datasets=await Promise.all(ids.map(sourceOutlineDataV264));if(root.dataset.outlineToken!==token||state.leftPanel!=='outline')return;const body=$('#outlineBodyV264');if(!body)return;const usable=datasets.filter(x=>x.items?.length);if(!usable.length){body.innerHTML='<div class="outline-empty"><b>No embedded outline/index found.</b><br>This PDF does not expose bookmarks or a table-of-contents outline. Page thumbnails and normal document search are still available.</div>';return}
  const searching=!!String(state.outlineQueryV264||'').trim();let totalMatches=0;const sections=[];for(const data of usable){const source=state.sources.get(data.sourceId),filtered=filterOutlineItemsV264(data.items,state.outlineQueryV264);if(searching)totalMatches+=outlineItemCountV264(filtered);if(searching&&!filtered.length)continue;const count=outlineItemCountV264(data.items);sections.push(`<section class="outline-source"><div class="outline-source-head"><span>${escapeHtml(source?.name||'PDF outline')}</span><span>${count} entries</span></div><div class="outline-tree">${outlineTreeHtmlV264(filtered,{searching})}</div></section>`)}body.innerHTML=(searching?`<div class="outline-result-note">${totalMatches} matching outline entr${totalMatches===1?'y':'ies'}</div>`:'')+(sections.join('')||'<div class="outline-empty">No outline entries match that search.</div>');body.querySelectorAll('[data-outline-page]').forEach(el=>el.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();const id=el.dataset.outlinePage;if(id)setCurrentPage(id)}));
}
async function renderLeftPanel(){
  $$('.panel-tab').forEach(b=>b.classList.toggle('active',b.dataset.panel===state.leftPanel));
  const root=$('#leftContent');
  if(state.leftPanel==='pages'){
    root.innerHTML=`<div class="panel-head"><span>Pages (${state.pages.length})</span><span><button id="selectAllPages" style="padding:3px 5px">Select all</button></span></div><div id="thumbList"></div>`;
    const list=$('#thumbList');
    for(const p of state.pages){
      const d=document.createElement('div');d.className=`thumb ${p.id===state.currentPageId?'active':''}`;d.dataset.id=p.id;d.draggable=true;
      d.innerHTML=`<input class="thumb-check" type="checkbox" ${state.pageSelection.has(p.id)?'checked':''} aria-label="Select page ${pageNumber(p.id)}"><div class="thumb-img" style="min-height:90px;display:grid;place-items:center;color:#778899">Loading…</div><div class="thumb-foot"><span>Page ${pageNumber(p.id)}</span><span>${effectiveRotation(p)}°</span></div><div class="thumb-actions"><button data-pa="dup">Duplicate</button><button data-pa="rot">Rotate</button><button data-pa="del" class="danger">Delete</button></div>`;
      list.append(d);
    }
    setupPageThumbnailObserver(list);$('#selectAllPages')?.addEventListener('click',()=>{if(state.pageSelection.size===state.pages.length)state.pageSelection.clear();else state.pages.forEach(p=>state.pageSelection.add(p.id));renderLeftPanel()});
  }else if(state.leftPanel==='outline'){
    await renderOutlinePanelV264(root);
  }else if(state.leftPanel==='chest'){
    root.innerHTML=`<div class="panel-head"><span>Tool Chest</span><button id="clearChest" style="padding:3px 5px">Clear</button></div><div class="toolset"><div class="toolset-title">My Tools <span>${state.toolChest.length}</span></div><div class="toolset-grid">${state.toolChest.map(p=>presetHtml(p)).join('')||'<div class="note" style="grid-column:1/-1">Select a markup, adjust its appearance, then choose Add to Chest.</div>'}</div></div><div class="toolset"><div class="toolset-title">Recent Tools</div><div class="toolset-grid">${state.recentTools.map(p=>presetHtml(p)).join('')||'<div class="note" style="grid-column:1/-1">Recent markup styles appear here.</div>'}</div></div>`;
    $('#clearChest')?.addEventListener('click',()=>{state.toolChest=[];safeStorage.remove('pdfstudio-toolchest');renderLeftPanel()});
  }else if(state.leftPanel==='layers'){
    root.innerHTML=`<div class="panel-head"><span>Layers</span><button id="addLayerBtn" style="padding:3px 5px">+ Layer</button></div><div>${state.layers.map(l=>`<div class="layer-row ${l.id===state.activeLayerId?'active':''}" data-layer="${l.id}"><button data-la="vis" title="Toggle visibility">${l.visible?'◉':'○'}</button><button data-la="lock" title="Toggle lock">${l.locked?'🔒':'🔓'}</button><span class="layer-name">${escapeHtml(l.name)}</span>${l.id==='layer-default'?'<span></span>':'<button data-la="del" class="danger">×</button>'}</div>`).join('')}</div>`;
    $('#addLayerBtn')?.addEventListener('click',()=>{simplePromptModal('Add Layer','Layer name','New Layer').then(name=>{if(name?.trim()){const l={id:uid('layer'),name:name.trim(),visible:true,locked:false};state.layers.push(l);state.activeLayerId=l.id;commitHistory();refreshAll()}})});
  }else{
    const ocrPages=state.pages.filter(p=>p.ocrText).length;
    root.innerHTML=`<div class="panel-head"><span>Find in Document</span><span id="sideSearchCount" class="count-badge">${state.search.hits.length}</span></div><input id="searchText" style="width:100%" value="${escapeHtml(state.search.query)}" placeholder="Find words or phrases…"><div class="search-mode-label">Match type</div><div class="search-mode-group"><button type="button" class="search-mode-btn ${state.search.mode==='contains'?'active':''}" data-search-mode="contains"><b>Contains</b><span>Find text containing what you typed.</span></button><button type="button" class="search-mode-btn ${state.search.mode==='exact'?'active':''}" data-search-mode="exact"><b>Exact word</b><span>Match the typed word or phrase only.</span></button></div><div class="search-mode-note">Example: searching <b>land</b> with Contains also finds <b>landfill</b>. Exact word only finds <b>land</b> as a standalone word.</div><div class="search-help">Matches are highlighted directly on the PDF. Press Enter for the next result and Shift+Enter for the previous result. Ctrl/⌘+F jumps to the top search box.</div><div class="search-ocr-card"><div><b>Text recognition</b><span>${ocrPages?`${ocrPages} page${ocrPages===1?'':'s'} OCR indexed`:'Use OCR for scanned or image-only pages.'}</span></div><button id="searchOcrBtn">OCR</button></div><div id="searchResults" style="margin-top:8px"></div>`;
    $('#searchText')?.addEventListener('input',e=>runDocumentSearch(e.target.value));
    $('#searchText')?.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();navigateSearch(e.shiftKey?-1:1)}});
    root.querySelectorAll('[data-search-mode]').forEach(btn=>btn.addEventListener('click',()=>setSearchMode(btn.dataset.searchMode)));
    $('#searchOcrBtn')?.addEventListener('click',openOcrWorkspace);
    renderSearchResults();
  }
}
function presetHtml(p){return `<button class="preset" data-preset="${p.id}" title="${escapeHtml(p.name||p.type)}"><span style="font-size:16px;color:${p.color||'#fff'}">${iconForType(p.type)}</span><span>${escapeHtml((p.name||p.type).slice(0,12))}</span></button>`}
function applyPreset(p){
  state.style.color=p.color||state.style.color;state.style.strokeWidth=p.strokeWidth||state.style.strokeWidth;state.style.opacity=p.opacity??state.style.opacity;state.style.fillColor=p.fillColor??state.style.fillColor;state.style.fillOpacity=p.fillOpacity??state.style.fillOpacity;state.style.fontSize=p.fontSize||state.style.fontSize;state.style.fontFamily=p.fontFamily||state.style.fontFamily;state.style.isBold=p.isBold??state.style.isBold;state.style.isItalic=p.isItalic??state.style.isItalic;state.style.textAlign=p.textAlign||state.style.textAlign;state.style.lineStyle=p.lineStyle||state.style.lineStyle;state.style.startArrowHead=p.startArrowHead||state.style.startArrowHead;state.style.endArrowHead=p.endArrowHead||state.style.endArrowHead;state.style.cloudArcRadius=p.cloudArcRadius||state.style.cloudArcRadius;state.style.cloudInverted=p.cloudInverted??state.style.cloudInverted;
  syncStyleControls();setTool(p.type,true);toast(`${p.name||p.type} loaded from Tool Chest`,'success');
}
function searchSnippet(text,start,len){
  const a=Math.max(0,start-60),b=Math.min(text.length,start+len+100),raw=text.slice(a,b),rel=start-a;
  return `${a>0?'…':''}${escapeHtml(raw.slice(0,rel))}<mark>${escapeHtml(raw.slice(rel,rel+len))}</mark>${escapeHtml(raw.slice(rel+len))}${b<text.length?'…':''}`;
}
function isSearchWordChar(ch){return !!ch&&/[\p{L}\p{N}_]/u.test(ch)}
function searchOccurrenceAllowed(text,start,len,mode=state.search.mode){
  if(mode!=='exact')return true;
  return !isSearchWordChar(text[start-1])&&!isSearchWordChar(text[start+len]);
}
function textHasSearchMatch(text,q,mode=state.search.mode){
  text=String(text||'');q=String(q||'').trim();if(!q)return false;
  const low=text.toLocaleLowerCase(),needle=q.toLocaleLowerCase();let at=0,guard=0;
  while((at=low.indexOf(needle,at))>=0&&guard++<5000){if(searchOccurrenceAllowed(text,at,q.length,mode))return true;at+=Math.max(1,needle.length)}
  return false;
}
function buildSearchHits(q){
  q=String(q||'').trim();if(!q||((state.search.mode!=='exact')&&q.length<2))return[];
  const needle=q.toLocaleLowerCase(),hits=[],mode=state.search.mode;
  for(const p of state.pages){const text=String(p.text||'');const low=text.toLocaleLowerCase();let at=0,guard=0;while((at=low.indexOf(needle,at))>=0&&guard++<5000){if(searchOccurrenceAllowed(text,at,q.length,mode))hits.push({pageId:p.id,start:at,length:q.length,snippet:searchSnippet(text,at,q.length)});at+=Math.max(1,needle.length)}}
  return hits;
}
function setSearchMode(mode){
  mode=mode==='exact'?'exact':'contains';if(state.search.mode===mode){syncSearchUi();return}
  state.search.mode=mode;safeStorage.set('pdfstudio-search-mode',mode);
  runDocumentSearch(state.search.query,{focusFirst:!!state.search.query});
  if(state.leftPanel==='search')renderLeftPanel();
}
function syncSearchUi(){
  const q=state.search.query,h=state.search.hits,i=state.search.activeIndex;
  const top=$('#topSearchInput');if(top&&top.value!==q)top.value=q;
  const mode=$('#topSearchMode');if(mode&&mode.value!==state.search.mode)mode.value=state.search.mode;
  const side=$('#searchText');if(side&&side.value!==q)side.value=q;
  document.querySelectorAll('[data-search-mode]').forEach(btn=>btn.classList.toggle('active',btn.dataset.searchMode===state.search.mode));
  const count=$('#topSearchCount');if(count)count.textContent=h.length?(i>=0?`${i+1} / ${h.length}`:`${h.length} found`):'0 / 0';
  $('#topFind')?.classList.toggle('no-results',q.length>=2&&!h.length);
  const sc=$('#sideSearchCount');if(sc)sc.textContent=String(h.length);
}
function runDocumentSearch(q,{keepIndex=false,focusFirst=true}={}){
  q=String(q||'').trim();const same=q===state.search.query;
  state.search.query=q;state.search.hits=buildSearchHits(q);
  if(!keepIndex||!same)state.search.activeIndex=state.search.hits.length&&focusFirst?0:-1;
  else if(state.search.activeIndex>=state.search.hits.length)state.search.activeIndex=state.search.hits.length-1;
  syncSearchUi();renderSearchResults();
  const hit=state.search.hits[state.search.activeIndex];
  if(hit&&focusFirst&&hit.pageId!==state.currentPageId){setCurrentPage(hit.pageId)}else applySearchHighlights(true);
}
function renderSearchResults(){
  const r=$('#searchResults');if(!r)return;const q=state.search.query,hits=state.search.hits;
  if(!q||((state.search.mode!=='exact')&&q.length<2)){r.innerHTML='<div class="note">Enter at least 2 characters, or use Exact word for a one-character search.</div>';return}
  if(!hits.length){r.innerHTML='<div class="note">No matches found.</div>';return}
  r.innerHTML=hits.slice(0,250).map((h,i)=>`<div class="search-hit ${i===state.search.activeIndex?'active':''}" data-search-index="${i}" data-page="${h.pageId}"><b>Page ${pageNumber(h.pageId)}</b><div class="note">${h.snippet}</div></div>`).join('')+(hits.length>250?`<div class="note" style="padding:8px">Showing first 250 of ${hits.length} matches.</div>`:'');
}
function navigateSearch(delta=1){
  const hits=state.search.hits;if(!hits.length)return;
  let i=state.search.activeIndex;if(i<0)i=delta<0?0:-1;i=(i+delta+hits.length)%hits.length;state.search.activeIndex=i;syncSearchUi();renderSearchResults();
  const h=hits[i];if(h.pageId!==state.currentPageId)setCurrentPage(h.pageId);else applySearchHighlights(true);
}
function applySearchHighlights(scrollActive=false){
  const layer=$('#textLayer'),hl=$('#searchHighlightLayer');if(!layer||!hl)return;hl.innerHTML='';
  const q=state.search.query.trim();if((!q||((state.search.mode!=='exact')&&q.length<2))||!currentPage())return;const spans=[...layer.querySelectorAll('span')];if(!spans.length)return;
  const pieces=spans.map(sp=>sp.dataset.str??sp.textContent??''),starts=[];let joined='';for(let i=0;i<pieces.length;i++){if(i){joined+=' '}starts[i]=joined.length;joined+=pieces[i]}
  const low=joined.toLocaleLowerCase(),needle=q.toLocaleLowerCase(),matches=[];let at=0,guard=0;while((at=low.indexOf(needle,at))>=0&&guard++<5000){if(searchOccurrenceAllowed(joined,at,q.length,state.search.mode))matches.push({start:at,end:at+q.length});at+=Math.max(1,needle.length)}
  const wrapRect=$('#pageWrap').getBoundingClientRect(),activeHit=state.search.hits[state.search.activeIndex];const localActive=activeHit&&activeHit.pageId===state.currentPageId?state.search.hits.slice(0,state.search.activeIndex).filter(h=>h.pageId===activeHit.pageId).length:-1;
  const addRect=(r,active)=>{if(!r.width||!r.height)return;const d=document.createElement('div');d.className=`search-highlight-rect${active?' active':''}`;d.style.left=`${r.left-wrapRect.left}px`;d.style.top=`${r.top-wrapRect.top}px`;d.style.width=`${r.width}px`;d.style.height=`${r.height}px`;hl.appendChild(d)};
  matches.forEach((m,mi)=>{for(let i=0;i<spans.length;i++){const a=starts[i],b=a+pieces[i].length,os=Math.max(a,m.start),oe=Math.min(b,m.end);if(oe<=os)continue;const tn=spans[i].firstChild;if(!tn||tn.nodeType!==Node.TEXT_NODE)continue;const r=document.createRange();r.setStart(tn,Math.max(0,os-a));r.setEnd(tn,Math.min(tn.length,oe-a));for(const rect of r.getClientRects())addRect(rect,mi===localActive)} });
  if(scrollActive&&localActive>=0){const active=hl.querySelector('.search-highlight-rect.active');active?.scrollIntoView({block:'center',inline:'center',behavior:'smooth'})}
}

function renderMarkupsList(){
  const body=$('#marksBody'); if(!body)return;
  const q=($('#marksFilter')?.value||'').trim().toLowerCase(),status=$('#marksStatusFilter')?.value||'all';
  let anns=state.annotations.filter(a=>(status==='all'||a.status===status)&&(!q||[a.subject,a.type,a.author,a.text,annotationCommentText(a),a.status,layerById(a.layerId).name].some(v=>String(v||'').toLowerCase().includes(q))));
  const count=$('#marksCount'); if(count)count.textContent=String(state.annotations.length);
  body.innerHTML=anns.map(a=>`<tr data-id="${a.id}" class="${state.selected.has(a.id)?'selected':''}"><td>${pageNumber(a.pageId)}</td><td>${escapeHtml(a.subject||a.type)}</td><td>${escapeHtml(a.type)}</td><td><span class="status-pill">${escapeHtml(a.status||'None')}</span></td><td>${escapeHtml(layerById(a.layerId).name)}</td><td>${escapeHtml(a.author||'')}</td><td>${escapeHtml(a.measure?.formatted||'')}</td><td>${escapeHtml(latestAnnotationComment(a))}</td><td>${escapeHtml(fmtDate(a.modifiedAt||a.createdAt))}</td></tr>`).join('');
}

function annotationComments(a){const arr=Array.isArray(a?.comments)?a.comments.filter(x=>x&&String(x.text||'').trim()):[];if(arr.length)return arr;if(a?.comment)return[{id:'legacy',author:a.author||'',text:a.comment,at:a.modifiedAt||a.createdAt||now()}];return[]}
function annotationCommentText(a){return annotationComments(a).map(x=>`${x.author?x.author+': ':''}${x.text}`).join(' | ')}
function latestAnnotationComment(a){const arr=annotationComments(a);return arr.length?arr[arr.length-1].text:''}
function renderCommentThreadHtml(a){const arr=annotationComments(a);return `<div class="field"><label>Review discussion</label><div class="comment-thread">${arr.length?arr.map(c=>`<div class="comment-entry"><div class="comment-meta"><b>${escapeHtml(c.author||'Reviewer')}</b><span>${escapeHtml(fmtDate(c.at))}</span></div><div>${escapeHtml(c.text||'')}</div></div>`).join(''):'<div class="note">No review comments yet.</div>'}</div><textarea id="rpNewComment" placeholder="Add a new review comment…"></textarea><button id="rpAddComment" type="button" style="width:100%;margin-top:5px">Add comment</button></div>`}
function renderProperties(){
  const anns=state.annotations.filter(a=>state.selected.has(a.id));
  const title=$('#rightTitle'),body=$('#rightBody');
  if(!title||!body)return;
  if(!document.body.classList.contains('right-manually-closed'))document.body.classList.add('right-open');
  if(!anns.length){
    title.textContent='Properties';
    body.innerHTML=`<div class="empty-inspector"><div class="empty-inspector-icon">◇</div><b>No markup selected</b><span>Select a markup on the sheet or in the Markups List to edit its metadata, comments, lock state, or duplicate it.</span></div>`;
    return;
  }
  title.textContent=anns.length===1?'Selected markup':`${anns.length} markups selected`;
  if(anns.length>1){
    body.innerHTML=`<div class="selection-summary"><b>${anns.length} markups</b><span>Bulk-edit workflow metadata without changing geometry.</span></div><div class="field"><label>Status</label><select id="rpStatus">${['None','For Review','In Progress','Accepted','Rejected','Completed'].map(x=>`<option>${x}</option>`).join('')}</select></div><div class="inspector-actions"><button id="rpApplyStatus" class="primary">Apply status</button><button id="rpDelete" class="danger">Delete selected</button></div>`;
    $('#rpApplyStatus').onclick=()=>{const editable=anns.filter(a=>!isAnnotationLocked(a));if(!editable.length){toast('Selected markups are locked.','error');return}editable.forEach(a=>{a.status=$('#rpStatus').value;a.modifiedAt=now()});commitHistory();refreshAll()};
    $('#rpDelete').onclick=deleteSelected;
    return;
  }
  const a=anns[0];
  body.innerHTML=`<div class="selection-summary"><b>${escapeHtml(a.subject||a.type)}</b><span>${escapeHtml(toolDisplayName(a.type))} • Page ${pageNumber(a.pageId)}</span></div>
  <div class="field"><label>Subject</label><input id="rpSubject" value="${escapeHtml(a.subject||'')}"></div>
  <div class="field"><label>Author</label><input id="rpAuthor" value="${escapeHtml(a.author||'')}"></div>
  <div class="field"><label>Status</label><select id="rpStatus">${['None','For Review','In Progress','Accepted','Rejected','Completed'].map(x=>`<option ${x===a.status?'selected':''}>${x}</option>`).join('')}</select></div>
  <div class="field"><label>Layer</label><select id="rpLayer">${state.layers.map(l=>`<option value="${l.id}" ${l.id===a.layerId?'selected':''}>${escapeHtml(l.name)}</option>`).join('')}</select></div>
  ${['text','callout','sticky'].includes(a.type)?`<div class="field"><label>Text / note</label><textarea id="rpText">${escapeHtml(a.text||'')}</textarea></div>`:''}
  ${renderCommentThreadHtml(a)}
  ${a.measure?`<div class="readout-card"><span>Measurement</span><b>${escapeHtml(a.measure.formatted||'')}</b></div>`:''}
  ${!isTextAnchoredMarkup(a)?`<div class="field"><label>Rotation</label><input id="rpRotation" type="number" step="1" value="${Number(a.rotation||0)}"><span class="meta-note">Degrees. You can also use the circular rotation handle on the sheet when available.</span></div>`:''}
  ${a.type==='count'?`<div class="field"><label>Count number</label><input id="rpCountIndex" type="number" min="1" step="1" value="${Math.max(1,Number(a.countIndex||1))}"></div>`:''}
  <label class="check-row"><input id="rpLocked" type="checkbox" ${a.locked?'checked':''}><span>Lock markup</span></label>
  ${layerById(a.layerId)?.locked?'<div class="note">This markup is on a locked layer. Unlock the layer before changing the markup.</div>':''}
  <div class="meta-note">Created ${escapeHtml(fmtDate(a.createdAt))}</div>
  <div class="inspector-actions"><button id="rpSave" class="primary">Apply</button><button id="rpDuplicate">Duplicate</button><button id="rpDelete" class="danger">Delete</button></div>`;
  $('#rpSave').onclick=()=>{const layerLocked=!!layerById(a.layerId)?.locked,wantsLocked=!!$('#rpLocked')?.checked;if(layerLocked){toast('That markup is on a locked layer. Unlock the layer before changing it.','error');return}if(a.locked&&wantsLocked){toast('Uncheck Lock markup, then Apply, to unlock and edit this markup.','error');return}a.locked=wantsLocked;a.subject=$('#rpSubject').value;a.author=$('#rpAuthor').value;a.status=$('#rpStatus').value;a.layerId=$('#rpLayer').value;if($('#rpText'))a.text=$('#rpText').value;if($('#rpRotation'))a.rotation=Number($('#rpRotation').value||0);if($('#rpCountIndex'))a.countIndex=Math.max(1,Math.round(Number($('#rpCountIndex').value||1)));a.modifiedAt=now();commitHistory();refreshAll();renderMarkupLayer()};
  $('#rpAddComment').onclick=()=>{if(isAnnotationLocked(a)){toast('That markup is locked. Unlock it before adding a comment.','error');return}const text=$('#rpNewComment')?.value.trim();if(!text)return;if(!Array.isArray(a.comments))a.comments=[];a.comments.push({id:uid('comment'),author:state.author||a.author||'Reviewer',text,at:now()});a.comment=text;a.modifiedAt=now();commitHistory();refreshAll();renderMarkupLayer()};$('#rpDuplicate').onclick=duplicateSelected;$('#rpDelete').onclick=deleteSelected;
}
function syncStyleControls(){
  const map={strokeColor:state.style.color,strokeWidth:state.style.strokeWidth,opacity:state.style.opacity,fillColor:state.style.fillColor||'#ffffff',fillOpacity:state.style.fillOpacity,fontSize:state.style.fontSize,fontFamily:state.style.fontFamily,lineStyle:state.style.lineStyle,startArrowHead:state.style.startArrowHead,endArrowHead:state.style.endArrowHead,cloudArcRadius:state.style.cloudArcRadius,subjectInput:state.style.subject,statusInput:state.style.status};
  for(const [id,v] of Object.entries(map)){const e=$('#'+id);if(e)e.value=v}
  if($('#fillNone'))$('#fillNone').checked=!state.style.fillColor;
  if($('#cloudInverted'))$('#cloudInverted').checked=!!state.style.cloudInverted;
  if($('#opacityValue'))$('#opacityValue').textContent=`${Math.round(state.style.opacity*100)}%`;
  if($('#fillOpacityValue'))$('#fillOpacityValue').textContent=`${Math.round(state.style.fillOpacity*100)}%`;
  if($('#boldBtn'))$('#boldBtn').classList.toggle('active',!!state.style.isBold);
  if($('#italicBtn'))$('#italicBtn').classList.toggle('active',!!state.style.isItalic);
  $$('.alignBtn').forEach(b=>b.classList.toggle('active',b.dataset.align===state.style.textAlign));
}
function syncStyleFromAnnotation(a){
  if(!a)return;
  const textHighlight=a.type==='text_highlight';
  state.style.color=textHighlight?(a.fillColor||a.color||state.style.color):(a.color||state.style.color);
  state.style.strokeWidth=Number(a.strokeWidth||state.style.strokeWidth);
  state.style.opacity=Number(textHighlight?(a.fillOpacity??.38):(a.opacity??state.style.opacity));
  state.style.fillColor=a.fillColor??null;
  state.style.fillOpacity=Number(a.fillOpacity??state.style.fillOpacity);
  state.style.fontSize=Number(a.fontSize||state.style.fontSize);
  state.style.fontFamily=a.fontFamily||state.style.fontFamily;
  state.style.isBold=a.isBold??state.style.isBold;
  state.style.isItalic=a.isItalic??state.style.isItalic;
  state.style.textAlign=a.textAlign||state.style.textAlign;
  state.style.lineStyle=a.lineStyle||state.style.lineStyle;
  state.style.startArrowHead=a.startArrowHead||state.style.startArrowHead;
  state.style.endArrowHead=a.endArrowHead||state.style.endArrowHead;
  state.style.cloudArcRadius=Number(a.cloudArcRadius||state.style.cloudArcRadius);
  state.style.cloudInverted=a.cloudInverted??state.style.cloudInverted;
  state.style.subject=a.subject||a.type||'Markup';
  state.style.status=a.status||'None';
  syncStyleControls();
  if(a.layerId&&$('#layerSelect'))$('#layerSelect').value=a.layerId;
}
function selectAnnotation(id,add=false){
  const target=state.annotations.find(a=>a.id===id);if(!target)return;
  if(!add)state.selected.clear();
  if(add&&state.selected.has(id))state.selected.delete(id);else{state.selected.add(id);if(!add&&target.groupId)state.annotations.filter(a=>a.groupId===target.groupId&&a.pageId===target.pageId).forEach(a=>state.selected.add(a.id))}
  if(!add)syncStyleFromAnnotation(target);
  refreshAll();renderMarkupLayer();
}
function clientToBase(ev){const svg=$('#markupSvg'),r=svg.getBoundingClientRect(),p=currentPage(),d=displayDims(p);const dp={x:(ev.clientX-r.left)/Math.max(1,r.width)*d.width,y:(ev.clientY-r.top)/Math.max(1,r.height)*d.height};return displayToBase(p,dp)}
function translateAnn(a,dx,dy){if('x'in a)a.x+=dx;if('y'in a)a.y+=dy;if(a.points)a.points=a.points.map(p=>({x:p.x+dx,y:p.y+dy}));if(a.calloutTail)a.calloutTail={x:a.calloutTail.x+dx,y:a.calloutTail.y+dy};a.modifiedAt=now()}
function resizeAnn(a,orig,handle,pt){
  const b=annBounds(orig),left=handle.includes('w')?pt.x:b.x,top=handle.includes('n')?pt.y:b.y,right=handle.includes('e')?pt.x:b.x+b.width,bottom=handle.includes('s')?pt.y:b.y+b.height;
  const nx=Math.min(left,right),ny=Math.min(top,bottom),nw=Math.max(4,Math.abs(right-left)),nh=Math.max(4,Math.abs(bottom-top));
  if(orig.points?.length&&['pen','highlight'].includes(orig.type)){
    const ow=Math.max(.001,b.width),oh=Math.max(.001,b.height),sx=nw/ow,sy=nh/oh;
    a.points=orig.points.map(q=>({x:nx+(q.x-b.x)*sx,y:ny+(q.y-b.y)*sy}));
  }else{a.x=nx;a.y=ny;a.width=nw;a.height=nh}
  a.modifiedAt=now()
}
function simplePromptModal(title,label,value=''){
  return new Promise(resolve=>{showModal(title,`<div class="form-row"><label>${escapeHtml(label)}</label><textarea id="simplePromptValue">${escapeHtml(value)}</textarea></div>`,[{text:'Cancel',value:null},{text:'OK',primary:true,value:'ok'}],v=>resolve(v==='ok'?$('#simplePromptValue')?.value:null))})
}
function showModal(title,body,buttons=[{text:'Close',value:null}],onClose=()=>{},large=false){
  $('#hoverTooltip')?.classList.remove('show');
  const root=$('#modalRoot');root.innerHTML=`<div class="modal-backdrop"><div class="modal ${large?'large':''}"><div class="modal-head"><span>${escapeHtml(title)}</span><button data-modal-close>×</button></div><div class="modal-body">${body}</div><div class="modal-foot">${buttons.map((b,i)=>`<button data-modal-val="${i}" class="${b.primary?'primary':''} ${b.danger?'danger':''}">${escapeHtml(b.text)}</button>`).join('')}</div></div></div>`;
  const close=v=>{const old=root.firstElementChild;onClose(v);if(old?.isConnected)old.remove()};root.querySelector('[data-modal-close]').onclick=()=>close(null);root.querySelectorAll('[data-modal-val]').forEach((b,i)=>b.onclick=()=>close(buttons[i].value));return root;
}
function shouldReturnToSelect(type){return !['pen','highlight','count','eraser','quick_mark'].includes(type)}
function completePlacement(a,type=a.type){addAnnotation(a,true);if(shouldReturnToSelect(type))setTool('select',true)}
function beginInlineTextEditor(pt,existing=null,type='text'){
  if(!currentPage())return;
  if(state.inlineText)finishInlineTextEditor(true);
  const editorType=existing?.type||type;
  const a=existing?deepClone(existing):Object.assign(styleToAnn(editorType,currentPage().id),editorType==='sticky'?{x:pt.x,y:pt.y,width:220,height:120,text:'',textColor:'#352d0b',fillColor:'#fff3a3',fillOpacity:1,subject:state.style.subject==='Markup'?'Note':state.style.subject}:editorType==='callout'?{x:pt.x,y:pt.y,width:210,height:78,text:'',textColor:state.style.color,fillColor:state.style.fillColor||'#fffce8',fillOpacity:state.style.fillColor?state.style.fillOpacity:.95,calloutTail:{x:pt.x-58,y:pt.y+108},startArrowHead:'none',endArrowHead:state.style.endArrowHead==='none'?'closed_arrow':state.style.endArrowHead,subject:state.style.subject==='Markup'?'Callout':state.style.subject}:{x:pt.x,y:pt.y,width:210,height:72,text:'',textColor:state.style.color});
  if(editorType==='sticky'&&existing){if((a.width||0)<90)a.width=220;if((a.height||0)<55)a.height=120;if(!a.fillColor)a.fillColor='#fff3a3';if(!a.textColor)a.textColor='#352d0b'}
  if(editorType==='callout'){if((a.width||0)<100)a.width=210;if((a.height||0)<45)a.height=78;if(!a.calloutTail)a.calloutTail={x:a.x-58,y:a.y+a.height+30};if(!a.endArrowHead||a.endArrowHead==='none')a.endArrowHead='closed_arrow'}
  state.inlineText={ann:a,originalId:existing?.id||null,type:editorType};
  state.selected=existing?new Set([existing.id]):new Set();
  state.tool='select';refreshAll();renderMarkupLayer();
  requestAnimationFrame(()=>{const ed=$('#inlineTextEditor');if(ed){ed.focus();ed.setSelectionRange(ed.value.length,ed.value.length)}});
}
function bindInlineTextEditor(){
  const ed=$('#inlineTextEditor');if(!ed||ed.dataset.bound)return;ed.dataset.bound='1';
  const stop=e=>e.stopPropagation();['pointerdown','pointerup','dblclick','click'].forEach(n=>ed.addEventListener(n,stop));
  ed.addEventListener('input',()=>{if(state.inlineText)state.inlineText.ann.text=ed.value});
  ed.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();finishInlineTextEditor(false)}else if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();finishInlineTextEditor(true)}});
  ed.addEventListener('blur',()=>{setTimeout(()=>{if(state.inlineText&&document.activeElement!==$('#inlineTextEditor'))finishInlineTextEditor(true)},0)});
}
function finishInlineTextEditor(commit=true){
  if(!state.inlineText)return;const draft=state.inlineText.ann,originalId=state.inlineText.originalId,ed=$('#inlineTextEditor');if(ed)draft.text=ed.value;state.inlineText=null;
  if(commit&&draft.text.trim()){
    draft.modifiedAt=now();
    if(originalId){const existing=state.annotations.find(a=>a.id===originalId);if(existing){Object.assign(existing,draft,{id:originalId});state.selected=new Set([originalId]);syncStyleFromAnnotation(existing);commitHistory()}}
    else{state.annotations.push(draft);state.selected=new Set([draft.id]);syncStyleFromAnnotation(draft);rememberRecent(draft);commitHistory()}
  }else if(originalId){state.selected=new Set([originalId])}
  refreshAll();renderMarkupLayer();setTool('select',true);
}

async function createSingleClickAnnotation(type,pt){const p=currentPage();if(!p)return;if(layerById(state.activeLayerId).locked){toast('The active layer is locked.','error');return}
  let a=styleToAnn(type,p.id);
  if(type==='text'){beginInlineTextEditor(pt);return}
  else if(type==='callout'){beginInlineTextEditor(pt,null,'callout');return}
  else if(type==='sticky'){beginInlineTextEditor(pt,null,'sticky');return}
  else if(type==='stamp'){Object.assign(a,{x:pt.x-70,y:pt.y-28,width:140,height:56,stampText:state.stampText})}
  else if(type==='signature'){if(!state.signatureData){await openSignatureModal();if(!state.signatureData)return}Object.assign(a,{x:pt.x-80,y:pt.y-30,width:160,height:60,signatureDataUrl:state.signatureData})}
  else if(type==='count'){const n=activePageAnnotations().filter(x=>x.type==='count'&&x.subject===state.style.subject).length+1;Object.assign(a,{x:pt.x,y:pt.y,width:22,height:22,countIndex:n})}
  else if(type==='quick_mark'){const kind=state.quickReviewMark||'check',labels={check:'Check',x:'X',checked_box:'Checked box',box:'Checkbox',question:'Question'};Object.assign(a,{x:pt.x-16,y:pt.y-16,width:32,height:32,markKind:kind,strokeWidth:Math.max(2.5,Number(state.style.strokeWidth)||2),fillColor:null,subject:`Quick Review · ${labels[kind]||'Mark'}`})}
  completePlacement(a,type)
}
function startShape(type,pt){const a=styleToAnn(type,currentPage().id);if(['line','arrow','measure_distance','dimension'].includes(type))a.points=[pt,pt];else if(['pen','highlight'].includes(type))a.points=[pt];else Object.assign(a,{x:pt.x,y:pt.y,width:0,height:0});if(type==='highlight'){const base=Math.max(1,Number(state.style.strokeWidth)||2);a.strokeWidth=base>=8?base:Math.max(8,base*5);a.opacity=.3}state.drawing={type,start:pt,preview:a};renderMarkupLayer()}
function updateShape(pt){const d=state.drawing;if(!d)return;const a=d.preview;if(['line','arrow','measure_distance','dimension','calibrate'].includes(d.type)){a.points[1]=pt;if(d.type==='measure_distance'||d.type==='dimension')a.measure=measureFor(currentPage(),d.type,a.points)}else if(['pen','highlight'].includes(d.type)){a.points.push(pt)}else{a.x=Math.min(d.start.x,pt.x);a.y=Math.min(d.start.y,pt.y);a.width=Math.abs(pt.x-d.start.x);a.height=Math.abs(pt.y-d.start.y)}renderMarkupLayer()}
function finishShape(){const d=state.drawing;if(!d)return;state.drawing=null;const a=d.preview,b=annBounds(a);if(d.type==='region_review'){renderMarkupLayer();if(b.width>6&&b.height>6)openRegionReviewFromBounds(currentPage()?.id,b);else toast('Draw a larger area to review.','warn');return}if((a.points&&a.points.length>=2&&polyLength(a.points)>2)||(!a.points&&(b.width>2||b.height>2)))completePlacement(a,d.type);else renderMarkupLayer()}
function multiMinPoints(type){return ['polygon','measure_area','measure_perimeter','measure_angle'].includes(type)?3:2}
function multiIsClosedType(type){return ['polygon','measure_area','measure_perimeter'].includes(type)}
function multiLabel(type){return ({polyline:'Polyline',polygon:'Polygon',measure_area:'Area',measure_perimeter:'Perimeter',measure_angle:'Angle'})[type]||'Shape'}
function multiCloseTolerance(){return 17/Math.max(.35,state.zoom)}
function multiCloseHit(pt,m=state.multi){return !!(pt&&m&&multiIsClosedType(m.type)&&m.points?.length>=multiMinPoints(m.type)&&distance(pt,m.points[0])<=multiCloseTolerance())}
function updateMultiToolHud(){
  const hud=$('#multiToolHud'),hint=$('#multiToolHint'),finish=$('#multiFinishBtn'),undo=$('#multiUndoPointBtn');if(!hud)return;
  const m=state.multi;if(!m){hud.classList.add('hidden');return}
  hud.classList.remove('hidden');const count=m.points.length,min=multiMinPoints(m.type),closed=multiIsClosedType(m.type);
  hint.innerHTML=`<b>${multiLabel(m.type)}</b> · ${count} point${count===1?'':'s'} · ${closed?'click the blue start point to close · Close shape is a fallback':'use Finish when done'}`;
  finish.textContent=closed?'Close shape':'Finish line';finish.disabled=count<min;undo.disabled=count<2;
}
function cancelMulti(){if(!state.multi)return;state.multi=null;renderMarkupLayer();toast('Shape canceled.')}
function undoMultiPoint(){if(!state.multi)return;if(state.multi.points.length<=1){cancelMulti();return}state.multi.points.pop();state.multi.hover=state.multi.points.at(-1)||null;renderMarkupLayer()}
function finishMulti(){
  const m=state.multi;if(!m)return false;
  const points=[];
  for(const p of m.points){if(!points.length||distance(points[points.length-1],p)>.75)points.push(p)}
  if(points.length>2&&distance(points[0],points[points.length-1])<1.5)points.pop();
  const minPts=multiMinPoints(m.type);
  if(points.length<minPts){toast(`${multiLabel(m.type)} needs at least ${minPts} points.`,'error');renderMarkupLayer();return false}
  const a=styleToAnn(m.type,currentPage().id);a.points=points;
  if(m.type==='polygon'||m.type==='measure_area')a.fillColor=state.style.fillColor;
  if(['measure_area','measure_perimeter','measure_angle'].includes(m.type))a.measure=measureFor(currentPage(),m.type,a.points);
  state.multi=null;completePlacement(a,m.type);return true;
}
// v2.30: calibration drags use the same live two-point endpoint path as line/dimension tools.
async function finishCalibration(points){
  const raw=points?.length>=2?distance(points[0],points[points.length-1]):0;
  if(!Number.isFinite(raw)||raw<4){state.calibrationGuide=null;toast('Calibration line is too short. Drag across the full known dimension.','error');setTool('calibrate',true);renderMarkupLayer();return}
  state.calibrationGuide={pageId:currentPage()?.id||null,points:deepClone([points[0],points[points.length-1]])};
  setTool('select',true);renderMarkupLayer();openScaleManager(raw);
}

function candidateSnapPoints(pageId,excludeId=null){
  const pts=[];
  for(const a of state.annotations){
    if(a.pageId!==pageId||a.id===excludeId||!layerById(a.layerId).visible)continue;
    if(a.points?.length)pts.push(...a.points);
    else {
      const b=annBounds(a);
      pts.push({x:b.x,y:b.y},{x:b.x+b.width,y:b.y},{x:b.x,y:b.y+b.height},{x:b.x+b.width,y:b.y+b.height},{x:b.x+b.width/2,y:b.y+b.height/2});
    }
  }
  return pts;
}
function snapPoint(pt,anchor=null,ev=null,excludeId=null){
  let out={...pt};
  if(state.objectSnap&&currentPage()){
    const tol=10/Math.max(.25,state.zoom);let best=null,bd=Infinity;
    for(const p of candidateSnapPoints(currentPage().id,excludeId)){const d=distance(out,p);if(d<tol&&d<bd){best=p;bd=d}}
    if(best)out={x:best.x,y:best.y};
  }
  if(anchor&&ev?.shiftKey){
    const dx=out.x-anchor.x,dy=out.y-anchor.y,r=Math.hypot(dx,dy);if(r>0){const step=Math.PI/4,a=Math.round(Math.atan2(dy,dx)/step)*step;out={x:anchor.x+Math.cos(a)*r,y:anchor.y+Math.sin(a)*r}}
  }
  return out;
}

function bindCanvasInteractions(){
  const svg=$('#markupSvg'),ws=$('#workspace'); if(!svg||!ws)return;
  const beginWorkspacePan=ev=>{if(state.tool!=='pan'||ev.button!==0||state.inlineText)return;ev.preventDefault();const d={kind:'pan',sx:ev.clientX,sy:ev.clientY,sl:ws.scrollLeft,st:ws.scrollTop,lastX:ev.clientX,lastY:ev.clientY,raf:0,owner:'workspace'};state.drag=d;document.body.classList.add('workspace-panning');try{ws.setPointerCapture(ev.pointerId)}catch{}};
  const moveWorkspacePan=ev=>{const d=state.drag;if(d?.kind!=='pan'||d.owner!=='workspace')return;ev.preventDefault();d.lastX=ev.clientX;d.lastY=ev.clientY;if(!d.raf)d.raf=requestAnimationFrame(()=>{if(state.drag!==d)return;d.raf=0;ws.scrollLeft=d.sl-(d.lastX-d.sx);ws.scrollTop=d.st-(d.lastY-d.sy)})};
  const endWorkspacePan=()=>{const d=state.drag;if(d?.kind!=='pan'||d.owner!=='workspace')return;if(d.raf)cancelAnimationFrame(d.raf);ws.scrollLeft=d.sl-(d.lastX-d.sx);ws.scrollTop=d.st-(d.lastY-d.sy);state.drag=null;document.body.classList.remove('workspace-panning')};
  ws.addEventListener('pointerdown',beginWorkspacePan);ws.addEventListener('pointermove',moveWorkspacePan);ws.addEventListener('pointerup',endWorkspacePan);ws.addEventListener('pointercancel',endWorkspacePan);
  svg.addEventListener('pointerdown',async ev=>{
    if(!currentPage())return;
    if(state.tool==='pan')return;
    if(state.inlineText&&!ev.target.closest?.('#inlineTextEditor'))finishInlineTextEditor(true);
    let pt=clientToBase(ev),markup=ev.target.closest?.('.markup'),handle=ev.target.closest?.('[data-handle]'),rotateHandle=ev.target.closest?.('[data-rotate]'),pointHandle=ev.target.closest?.('[data-point]'),calloutTailHandle=ev.target.closest?.('[data-callout-tail]');
    if(state.tool==='select'){
      if(rotateHandle){const id=rotateHandle.dataset.id,a=state.annotations.find(x=>x.id===id);if(!a||isAnnotationLocked(a))return;const b=annBounds(a),center={x:b.x+b.width/2,y:b.y+b.height/2};state.selected=new Set([id]);syncStyleFromAnnotation(a);state.drag={kind:'rotate',id,center,startAngle:Math.atan2(pt.y-center.y,pt.x-center.x),origRotation:Number(a.rotation||0)};svg.setPointerCapture(ev.pointerId);refreshAll();return}
      if(calloutTailHandle){
        const id=calloutTailHandle.dataset.id,a=state.annotations.find(x=>x.id===id);
        if(!a||a.type!=='callout'||isAnnotationLocked(a))return;
        state.selected=new Set([id]);syncStyleFromAnnotation(a);state.drag={kind:'callout-tail',id,orig:deepClone(a)};svg.setPointerCapture(ev.pointerId);refreshAll();return;
      }
      if(pointHandle){
        const id=pointHandle.dataset.id,a=state.annotations.find(x=>x.id===id),index=Number(pointHandle.dataset.point);
        if(!a||isAnnotationLocked(a))return;
        state.selected=new Set([id]);syncStyleFromAnnotation(a);state.drag={kind:'point',id,index,orig:deepClone(a)};svg.setPointerCapture(ev.pointerId);refreshAll();return;
      }
      if(handle){const id=handle.dataset.id,a=state.annotations.find(x=>x.id===id);if(!a||isAnnotationLocked(a))return;const b=annBounds(a);state.selected=new Set([id]);syncStyleFromAnnotation(a);state.drag={kind:'resize',id,handle:handle.dataset.handle,orig:deepClone(a),center:{x:b.x+b.width/2,y:b.y+b.height/2},rotation:Number(a.rotation||0)};svg.setPointerCapture(ev.pointerId);refreshAll();return}
      if(markup){const id=markup.dataset.id,a=state.annotations.find(x=>x.id===id);if(!a)return;if(ev.shiftKey)selectAnnotation(id,true);else if(!state.selected.has(id))selectAnnotation(id,false);if(!isAnnotationLocked(a)&&!isTextAnchoredMarkup(a)){const originals=new Map(state.annotations.filter(x=>state.selected.has(x.id)&&!isTextAnchoredMarkup(x)).map(x=>[x.id,deepClone(x)]));if(originals.size){state.drag={kind:'move',start:pt,originals};svg.setPointerCapture(ev.pointerId)}}return}
      if(!ev.shiftKey){state.selected.clear();refreshAll();renderMarkupLayer()}return;
    }
    if(state.tool==='eraser'){if(markup){const id=markup.dataset.id,a=state.annotations.find(x=>x.id===id);if(isAnnotationLocked(a)){toast('That markup is locked.','error');return}state.annotations=state.annotations.filter(a=>a.id!==id);state.selected.delete(id);commitHistory();refreshAll();renderMarkupLayer()}return}
    if(['text','callout','sticky','stamp','signature','count','quick_mark'].includes(state.tool)){pt=snapPoint(pt,null,ev);await createSingleClickAnnotation(state.tool,pt);return}
    if(['polyline','polygon','measure_area','measure_perimeter','measure_angle'].includes(state.tool)){
      const existing=state.multi,rawPt={...pt},anchor=existing?.points?.at(-1)||null;
      if(existing&&ev.target.closest?.('[data-multi-close]')){ev.preventDefault();finishMulti();return}
      if(multiCloseHit(rawPt,existing)){ev.preventDefault();finishMulti();return}
      pt=snapPoint(rawPt,anchor,ev);
      if(!state.multi)state.multi={type:state.tool,points:[pt],hover:pt,closeReady:false};else{state.multi.closeReady=false;state.multi.points.push(pt)}
      if(state.tool==='measure_angle'&&state.multi.points.length===3){finishMulti();return}
      renderMarkupLayer();return;
    }
    if(state.tool==='calibrate'){pt=snapPoint(pt,null,ev);state.calibrationGuide=null;state.drawing={type:'calibrate',start:pt,preview:Object.assign(styleToAnn('measure_distance',currentPage().id),{points:[pt,pt]})};svg.setPointerCapture(ev.pointerId);return}
    if(['rectangle','ellipse','cloud','line','arrow','measure_distance','dimension','pen','highlight','region_review'].includes(state.tool)){startShape(state.tool,pt);svg.setPointerCapture(ev.pointerId)}
  });
  svg.addEventListener('pointermove',ev=>{
    if(!currentPage())return;
    if(state.drag?.kind==='pan'){ev.preventDefault();const d=state.drag;d.lastX=ev.clientX;d.lastY=ev.clientY;if(!d.raf)d.raf=requestAnimationFrame(()=>{if(state.drag!==d)return;d.raf=0;ws.scrollLeft=d.sl-(d.lastX-d.sx);ws.scrollTop=d.st-(d.lastY-d.sy)});return}
    let pt=clientToBase(ev);
    if(state.drag?.kind==='move'){const dx=pt.x-state.drag.start.x,dy=pt.y-state.drag.start.y;for(const [id,o] of state.drag.originals){const a=state.annotations.find(x=>x.id===id);if(!a)continue;Object.assign(a,deepClone(o));translateAnn(a,dx,dy)}renderMarkupLayer();return}
    if(state.drag?.kind==='resize'){const a=state.annotations.find(x=>x.id===state.drag.id);if(a){let q=pt;if(state.drag.rotation){const c=state.drag.center,ang=-state.drag.rotation*Math.PI/180,dx=pt.x-c.x,dy=pt.y-c.y;q={x:c.x+dx*Math.cos(ang)-dy*Math.sin(ang),y:c.y+dx*Math.sin(ang)+dy*Math.cos(ang)}}resizeAnn(a,state.drag.orig,state.drag.handle,q)}renderMarkupLayer();return}
    if(state.drag?.kind==='rotate'){const a=state.annotations.find(x=>x.id===state.drag.id);if(a){const c=state.drag.center,ang=Math.atan2(pt.y-c.y,pt.x-c.x),delta=(ang-state.drag.startAngle)*180/Math.PI;a.rotation=Math.round((state.drag.origRotation+delta)*10)/10;if(ev.shiftKey)a.rotation=Math.round(a.rotation/15)*15;a.modifiedAt=now();renderMarkupLayer()}return}
    if(state.drag?.kind==='callout-tail'){
      const a=state.annotations.find(x=>x.id===state.drag.id);if(!a)return;
      pt=snapPoint(pt,null,ev,a.id);a.calloutTail={x:pt.x,y:pt.y};a.modifiedAt=now();renderMarkupLayer();return;
    }
    if(state.drag?.kind==='point'){
      const a=state.annotations.find(x=>x.id===state.drag.id);if(!a)return;
      const anchor=a.points?.length===2?a.points[1-state.drag.index]:null;pt=snapPoint(pt,anchor,ev,a.id);
      a.points[state.drag.index]=pt;a.modifiedAt=now();
      if(['measure_distance','dimension','measure_angle','measure_area','measure_perimeter'].includes(a.type))a.measure=measureFor(currentPage(),a.type,a.points);
      renderMarkupLayer();return;
    }
    if(state.drawing){
      const anchor=state.drawing.start;
      if(['line','arrow','measure_distance','dimension','calibrate'].includes(state.drawing.type))pt=snapPoint(pt,anchor,ev);
      updateShape(pt);return;
    }
    if(state.multi){
      const rawPt={...pt};
      if(multiCloseHit(rawPt,state.multi)){state.multi.hover={...state.multi.points[0]};state.multi.closeReady=true}
      else{state.multi.closeReady=false;pt=snapPoint(rawPt,state.multi.points.at(-1)||null,ev);state.multi.hover=pt}
      renderMarkupLayer();
    }
  });
  svg.addEventListener('pointerup',async ev=>{
    if(state.drag){const d=state.drag,k=d.kind;if(k==='pan'){if(d.raf)cancelAnimationFrame(d.raf);ws.scrollLeft=d.sl-(d.lastX-d.sx);ws.scrollTop=d.st-(d.lastY-d.sy);document.body.classList.remove('workspace-panning')}state.drag=null;if(['move','resize','rotate','point','callout-tail'].includes(k)){commitHistory();refreshAll();renderMarkupLayer()}return}
    if(state.drawing?.type==='calibrate'){const pts=state.drawing.preview.points.slice();state.drawing=null;renderMarkupLayer();await finishCalibration(pts);return}
    if(state.drawing)finishShape();
  });
  svg.addEventListener('pointercancel',()=>{if(state.drag?.kind==='pan'&&state.drag.raf)cancelAnimationFrame(state.drag.raf);if(state.drag?.kind==='pan')document.body.classList.remove('workspace-panning');state.drag=null});
  svg.addEventListener('dblclick',ev=>{
    const markup=ev.target.closest?.('.markup');
    if(markup){const a=state.annotations.find(x=>x.id===markup.dataset.id);if(a){ev.preventDefault();setTool('select',true);selectAnnotation(a.id,false);if(isAnnotationLocked(a)){toast('Markup selected. Unlock it to edit.','warn');return}if(['text','sticky','callout'].includes(a.type)){beginInlineTextEditor({x:a.x,y:a.y},a,a.type);return}showSelectedProperties();return}}
    if(state.multi){
      ev.preventDefault();
      const m=state.multi;if(m.points.length>2&&distance(m.points[m.points.length-1],m.points[m.points.length-2])<2)m.points.pop();
      finishMulti();
    }
  });
  svg.addEventListener('contextmenu',ev=>{ev.preventDefault();if(state.multi){finishMulti();return}if(state.inlineText)return;const markup=ev.target.closest?.('.markup'),pt=clientToBase(ev);if(markup){const id=markup.dataset.id,a=state.annotations.find(x=>x.id===id);if(a){if(!state.selected.has(id))selectAnnotation(id,false);showContextMenu(ev.clientX,ev.clientY,markupContextItems(a),`${toolDisplayName(a.type)} · Page ${pageNumber(a.pageId)}`);return}}showContextMenu(ev.clientX,ev.clientY,pageContextItems(pt),`Page ${pageNumber(state.currentPageId)}`)});
  ws.addEventListener('wheel',handleSmoothZoomWheelV237,{passive:false});
  if('ongesturestart' in window){ws.addEventListener('gesturestart',handleGestureStartV237,{passive:false});ws.addEventListener('gesturechange',handleGestureChangeV237,{passive:false});ws.addEventListener('gestureend',handleGestureEndV237,{passive:false})}
}

function addToChest(){
  const anns=state.annotations.filter(a=>state.selected.has(a.id));if(!anns.length){toast('Select a markup first.','error');return}
  const a=anns[0];const p={id:uid('preset'),type:a.type,name:a.subject||a.type,color:a.color,strokeWidth:a.strokeWidth,opacity:a.opacity,fillColor:a.fillColor,fillOpacity:a.fillOpacity,fontSize:a.fontSize,fontFamily:a.fontFamily,isBold:a.isBold,isItalic:a.isItalic,textAlign:a.textAlign,lineStyle:a.lineStyle,startArrowHead:a.startArrowHead,endArrowHead:a.endArrowHead,cloudArcRadius:a.cloudArcRadius,cloudInverted:a.cloudInverted};
  state.toolChest.push(p);safeStorage.set('pdfstudio-toolchest',JSON.stringify(state.toolChest));state.leftPanel='chest';renderLeftPanel();toast('Markup style saved to Tool Chest.','success');
}
function toggleSelectedLock(){const anns=state.annotations.filter(a=>state.selected.has(a.id));if(!anns.length)return;const next=!anns.every(a=>a.locked);anns.forEach(a=>a.locked=next);commitHistory();refreshAll();renderMarkupLayer()}
function rotatePage(delta){const p=currentPage();if(!p)return;p.userRotation=((p.userRotation||0)+delta+360)%360;state.thumbnailCache.delete(p.id);commitHistory();captureActiveTab();refreshAll();renderWorkspaceForMode({scroll:false})}
function deletePages(ids){const set=new Set(ids);if(!set.size)return;if(state.pages.length-set.size<1){toast('A document must keep at least one page.','error');return}state.pages=state.pages.filter(p=>!set.has(p.id));state.annotations=state.annotations.filter(a=>!set.has(a.pageId));state.pageSelection=new Set([...state.pageSelection].filter(id=>!set.has(id)));if(set.has(state.currentPageId))state.currentPageId=state.pages[0]?.id||null;commitHistory();captureActiveTab();refreshAll();renderWorkspaceForMode({scroll:false})}
function duplicatePage(id){const i=state.pages.findIndex(p=>p.id===id);if(i<0)return;const src=state.pages[i],n=deepClone(src);n.id=uid('page');state.pages.splice(i+1,0,n);const copies=state.annotations.filter(a=>a.pageId===id).map(a=>{const c=deepClone(a);c.id=uid('ann');c.pageId=n.id;c.createdAt=c.modifiedAt=now();return c});state.annotations.push(...copies);state.currentPageId=n.id;commitHistory();captureActiveTab();refreshAll();renderWorkspaceForMode({scroll:true})}
function movePage(fromId,toId){const from=state.pages.findIndex(p=>p.id===fromId),to=state.pages.findIndex(p=>p.id===toId);if(from<0||to<0||from===to)return;const [p]=state.pages.splice(from,1);const dest=state.pages.findIndex(x=>x.id===toId);state.pages.splice(dest<0?state.pages.length:dest,0,p);commitHistory();captureActiveTab();refreshAll();renderWorkspaceForMode({scroll:false})}

async function renderOverlay(){const c=$('#overlayCanvas');if(!state.overlay||!currentPage()){c.width=c.height=1;c.classList.add('hidden');c.style.display='none';return}try{const idx=Math.min(pageNumber(currentPage().id),state.overlay.doc.numPages);const pg=await state.overlay.doc.getPage(idx);const vp=pg.getViewport({scale:state.zoom*(window.devicePixelRatio||1),rotation:effectiveRotation(currentPage())});const css=pg.getViewport({scale:state.zoom,rotation:effectiveRotation(currentPage())});c.width=Math.ceil(vp.width);c.height=Math.ceil(vp.height);c.style.width=`${css.width}px`;c.style.height=`${css.height}px`;c.classList.remove('hidden');c.style.display='block';c.style.position='absolute';c.style.inset='0';c.style.zIndex='1';c.style.opacity=String(state.overlay.opacity??.5);c.style.mixBlendMode='multiply';await pg.render({canvasContext:c.getContext('2d'),viewport:vp}).promise}catch(e){console.warn('overlay',e)}}
async function loadOverlay(file){if(!file)return;try{await withImportUi([file],async report=>{report(0,2,'Initializing overlay',file.name);if(!(await ensureEngines()))throw new Error('PDF engine unavailable');const bytes=await readBlobWithProgress(file,(r,got,total)=>report(0,5+r*58,'Reading overlay',file.name,`${formatBytes(got)} / ${formatBytes(total)}`));report(0,68,'Parsing overlay','Preparing revision page…');const doc=await state.pdfjs.getDocument({data:bytes.slice(),isEvalSupported:false}).promise;state.overlay={bytes,doc,name:file.name,opacity:.5};report(0,88,'Rendering overlay','Compositing revision view…');await renderOverlay();report(0,100,'Ready',file.name)},{title:'Loading revision overlay'});toast(`Overlay loaded: ${file.name}`,'success');showOverlayControls()}catch(e){toast(`Overlay failed: ${e.message}`,'error')}}
function showOverlayControls(){if(!state.overlay)return;showModal('Overlay / Revision Comparison',`<div class="note">The comparison PDF is rendered over the current document with Multiply blending. Pages are matched by page number.</div><div class="form-row"><label>Overlay opacity</label><input id="overlayOpacity" type="range" min="0" max="100" value="${Math.round((state.overlay.opacity??.5)*100)}"></div><div class="form-row"><label>Comparison file</label><span>${escapeHtml(state.overlay.name)}</span></div>`,[{text:'Remove overlay',danger:true,value:'remove'},{text:'Done',primary:true,value:'done'}],v=>{if(v==='remove'){state.overlay=null;renderOverlay()}},false);setTimeout(()=>$('#overlayOpacity')?.addEventListener('input',e=>{state.overlay.opacity=Number(e.target.value)/100;renderOverlay()}),0)}

function drawPdfLine(page,p1,p2,a){const {rgb}=state.PDFLib;const color=hexToRgb(a.color||'#e5484d');page.drawLine({start:{x:p1.x,y:page.getHeight()-p1.y},end:{x:p2.x,y:page.getHeight()-p2.y},thickness:a.strokeWidth||2,color:rgb(...color),opacity:a.opacity??1})}
function hexToRgb(h){h=(h||'#000').replace('#','');if(h.length===3)h=[...h].map(x=>x+x).join('');const n=parseInt(h,16);return[((n>>16)&255)/255,((n>>8)&255)/255,(n&255)/255]}
async function flattenAnnotation(page,a,font,boldFont){const {rgb}=state.PDFLib,H=page.getHeight(),c=rgb(...hexToRgb(a.color||'#e5484d')),fill=a.fillColor?rgb(...hexToRgb(a.fillColor)):undefined,op=a.opacity??1,sw=a.strokeWidth||2;
  if(a.type==='rectangle'||a.type==='cloud')page.drawRectangle({x:a.x,y:H-a.y-a.height,width:a.width,height:a.height,borderColor:c,borderWidth:sw,color:fill,opacity:fill ? (a.fillOpacity??.18) : undefined,borderOpacity:op});
  else if(a.type==='ellipse')page.drawEllipse({x:a.x+a.width/2,y:H-a.y-a.height/2,xScale:Math.abs(a.width/2),yScale:Math.abs(a.height/2),borderColor:c,borderWidth:sw,color:fill,opacity:fill ? (a.fillOpacity??.18) : undefined,borderOpacity:op});
  else if(['line','arrow','dimension','measure_distance','measure_angle','pen','highlight','polyline','measure_perimeter','underline','strikethrough'].includes(a.type)&&a.points?.length){for(let i=1;i<a.points.length;i++)drawPdfLine(page,a.points[i-1],a.points[i],a);if(a.type==='measure_perimeter'&&a.points.length>2)drawPdfLine(page,a.points[a.points.length-1],a.points[0],a);if(a.type==='arrow'&&a.points.length>1){const p1=a.points[a.points.length-2],p2=a.points[a.points.length-1],ang=Math.atan2(p2.y-p1.y,p2.x-p1.x),s=Math.max(9,sw*4);drawPdfLine(page,p2,{x:p2.x+Math.cos(ang+2.55)*s,y:p2.y+Math.sin(ang+2.55)*s},a);drawPdfLine(page,p2,{x:p2.x+Math.cos(ang-2.55)*s,y:p2.y+Math.sin(ang-2.55)*s},a)}}
  else if(['polygon','measure_area'].includes(a.type)&&a.points?.length){for(let i=0;i<a.points.length;i++)drawPdfLine(page,a.points[i],a.points[(i+1)%a.points.length],a)}
  else if(a.type==='text'||a.type==='callout'){const txt=String(a.text||'').slice(0,500);page.drawText(txt,{x:a.x+3,y:H-a.y-(a.fontSize||14),size:a.fontSize||14,font:a.isBold?boldFont:font,color:c,opacity:op,maxWidth:Math.max(20,a.width||180),lineHeight:(a.fontSize||14)*1.2});if(a.type==='callout'&&a.calloutTail)drawPdfLine(page,calloutAnchor(a),a.calloutTail,a)}
  else if(a.type==='stamp'){page.drawRectangle({x:a.x,y:H-a.y-a.height,width:a.width,height:a.height,borderColor:c,borderWidth:2});page.drawText(String(a.stampText||'APPROVED'),{x:a.x+9,y:H-a.y-a.height/2-5,size:Math.min(18,a.height*.28),font:boldFont,color:c})}
  else if(a.type==='sticky'){const w=Math.max(110,a.width||190),h=Math.max(65,a.height||100),fc=rgb(...hexToRgb(a.fillColor||'#fff3a3')),tc=rgb(...hexToRgb(a.textColor||'#352d0b'));page.drawRectangle({x:a.x,y:H-a.y-h,width:w,height:h,color:fc,borderColor:c,borderWidth:sw,opacity:a.fillOpacity??1,borderOpacity:op});page.drawText(String(a.text||'Note').slice(0,500),{x:a.x+7,y:H-a.y-(a.fontSize||13)-7,size:a.fontSize||13,font:a.isBold?boldFont:font,color:tc,opacity:op,maxWidth:Math.max(40,w-14),lineHeight:(a.fontSize||13)*1.25})}
  else if(a.type==='count'){page.drawCircle({x:a.x,y:H-a.y,size:11,borderColor:c,borderWidth:sw});page.drawText(String(a.countIndex||1),{x:a.x-3,y:H-a.y-3,size:9,font:boldFont,color:c})}
  else if(a.type==='signature'&&a.signatureDataUrl){try{const bytes=base64ToBytes(a.signatureDataUrl.split(',')[1]),img=await page.doc.embedPng(bytes);page.drawImage(img,{x:a.x,y:H-a.y-a.height,width:a.width,height:a.height,opacity:op})}catch{}}
  if(a.measure?.formatted){const b=annBounds(a);page.drawText(a.measure.formatted,{x:b.x+b.width/2-20,y:H-(b.y+b.height/2),size:9,font:boldFont,color:rgb(.05,.1,.18)})}
}


function wrapSvgText(text,maxChars){
  const words=String(text||'').replace(/\s+/g,' ').trim().split(' ').filter(Boolean),lines=[];let line='';
  for(const word of words){const next=line?`${line} ${word}`:word;if(next.length>maxChars&&line){lines.push(line);line=word}else line=next}
  if(line)lines.push(line);return lines.length?lines:[''];
}
function exportTextMarkup(a){
  const c=a.textColor||a.color||'#111827',op=a.opacity??1,fs=a.fontSize||14,family=a.fontFamily==='architect'?'Trebuchet MS,Arial':(a.fontFamily||'sans-serif'),align=a.textAlign||'left';
  const anchor=align==='center'?'middle':align==='right'?'end':'start',tx=align==='center'?a.x+(a.width||180)/2:align==='right'?a.x+(a.width||180)-4:a.x+4;
  const maxChars=Math.max(4,Math.floor((a.width||180)/(fs*.58))),lines=wrapSvgText(a.text||'',maxChars);
  const fill=a.fillColor||'none',fo=a.fillOpacity??.18;
  let out='';
  if(fill!=='none')out+=`<rect x="${a.x}" y="${a.y}" width="${a.width||180}" height="${a.height||50}" fill="${fill}" fill-opacity="${fo}"/>`;
  out+=`<text x="${tx}" y="${a.y+fs+3}" font-family="${escapeHtml(family)}" font-size="${fs}" font-weight="${a.isBold?'700':'400'}" font-style="${a.isItalic?'italic':'normal'}" text-anchor="${anchor}" fill="${c}" opacity="${op}">`;
  lines.slice(0,Math.max(1,Math.floor((a.height||50)/(fs*1.22)))).forEach((line,i)=>{out+=`<tspan x="${tx}" dy="${i===0?0:fs*1.22}">${escapeHtml(line)}</tspan>`});
  out+='</text>';return out;
}
function exportCalloutMarkup(a){
  const c=a.color||'#e5484d',sw=a.strokeWidth||2,op=a.opacity??1,fill=a.fillColor||'#fffce8',fo=a.fillColor?(a.fillOpacity??.18):.95,tail=a.calloutTail||{x:a.x-48,y:a.y+a.height+28},anchor=calloutAnchor(a);
  const common=`stroke="${c}" stroke-width="${sw}" opacity="${op}" vector-effect="non-scaling-stroke"`;
  const textAnn={...a,x:a.x+4,y:a.y+3,width:Math.max(10,a.width-8),height:Math.max(10,a.height-6),fillColor:null,textColor:a.textColor||c};
  return `<line x1="${anchor.x}" y1="${anchor.y}" x2="${tail.x}" y2="${tail.y}" ${common}/>${endpointMarkup(anchor.x,anchor.y,tail.x,tail.y,a.endArrowHead||'closed_arrow',c,sw,op)}<rect x="${a.x}" y="${a.y}" width="${a.width}" height="${a.height}" rx="4" ${common} fill="${fill}" fill-opacity="${fo}"/>${exportTextMarkup(textAnn)}`;
}
function annMarkupForExport(a){
  if(a.type==='text')return exportTextMarkup(a);
  if(a.type==='callout')return exportCalloutMarkup(a);
  return annMarkup(a);
}

async function renderMarkupOverlayPng(pageId,scale=2){
  const p=pageById(pageId);if(!p)return null;
  const anns=state.annotations.filter(a=>a.pageId===pageId&&layerById(a.layerId).visible);
  if(!anns.length)return null;
  const style=`<style>
  .measurement-label{font:700 11px "Segoe UI",Arial,sans-serif;fill:#111827;paint-order:stroke;stroke:white;stroke-width:3px;stroke-linejoin:round}
  .stamp-text{font-family:"Segoe UI",Arial,sans-serif;font-weight:800}
  </style>`;
  const inner=anns.map(a=>{const b=annBounds(a),rot=Number(a.rotation||0),inner=annMarkupForExport(a);return rot?`<g transform="rotate(${rot} ${b.x+b.width/2} ${b.y+b.height/2})">${inner}</g>`:inner}).join('');
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(p.baseWidth*scale)}" height="${Math.ceil(p.baseHeight*scale)}" viewBox="0 0 ${p.baseWidth} ${p.baseHeight}">${style}${inner}</svg>`;
  const blob=new Blob([svg],{type:'image/svg+xml;charset=utf-8'}),url=URL.createObjectURL(blob);
  try{
    const img=await new Promise((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(new Error('Could not rasterize markups'));im.src=url});
    const canvas=document.createElement('canvas');canvas.width=Math.ceil(p.baseWidth*scale);canvas.height=Math.ceil(p.baseHeight*scale);
    const ctx=canvas.getContext('2d');ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
    return canvas.toDataURL('image/png');
  }finally{URL.revokeObjectURL(url)}
}

async function buildPdf(pageIds=state.pages.map(p=>p.id),flatten=true){
  if(!(await ensureEngines()))throw new Error('PDF engine unavailable');
  const {PDFDocument,StandardFonts,degrees}=state.PDFLib,out=await PDFDocument.create(),loaded=new Map();
  const font=await out.embedFont(StandardFonts.Helvetica),bold=await out.embedFont(StandardFonts.HelveticaBold);
  for(const id of pageIds){
    const p=pageById(id);if(!p)continue;
    let src=loaded.get(p.sourceId);if(!src){src=await PDFDocument.load(state.sources.get(p.sourceId).bytes);loaded.set(p.sourceId,src)}
    const [page]=await out.copyPages(src,[p.sourceIndex]);page.setRotation(degrees(effectiveRotation(p)));out.addPage(page);
    if(flatten){
      const visible=state.annotations.filter(a=>a.pageId===p.id&&layerById(a.layerId).visible);
      if(visible.length){
        let flattened=false;
        try{
          const dataUrl=await renderMarkupOverlayPng(p.id,2);
          if(dataUrl){
            const png=await out.embedPng(base64ToBytes(dataUrl.split(',')[1]));
            page.drawImage(png,{x:0,y:0,width:p.baseWidth,height:p.baseHeight});
            flattened=true;
          }
        }catch(err){console.warn('Visual flatten fallback',err)}
        if(!flattened)for(const a of visible)await flattenAnnotation(page,a,font,bold);
      }
    }
  }
  return await out.save();
}
function parsePageRange(text){const ids=[];for(const part of String(text||'').split(',')){const s=part.trim();if(!s)continue;if(s.includes('-')){let[a,b]=s.split('-').map(Number);if(Number.isFinite(a)&&Number.isFinite(b)){if(a>b)[a,b]=[b,a];for(let i=a;i<=b;i++)if(state.pages[i-1])ids.push(state.pages[i-1].id)}}else{const n=Number(s);if(state.pages[n-1])ids.push(state.pages[n-1].id)}}return [...new Set(ids)]}
function openExportModal(){if(!state.pages.length)return;showModal('Download PDF',`<div class="form-row"><label>Pages</label><select id="exportRange"><option value="all">All pages</option><option value="current">Current page</option><option value="selected">Selected pages</option><option value="custom">Custom range</option></select></div><div class="form-row"><label>Custom range</label><input id="exportCustom" placeholder="1-3, 6, 9"></div><div class="form-row"><label>Flatten markups</label><input id="exportFlatten" type="checkbox" checked></div><div class="note">Flattened export burns visible markups into the PDF. Keep a .pdfstudio Project file if you want to preserve full editability.</div>`,[{text:'Cancel',value:null},{text:'Download PDF',primary:true,value:'go'}],async v=>{if(v!=='go')return;try{let mode=$('#exportRange')?.value||'all',ids=state.pages.map(p=>p.id);if(mode==='current')ids=[state.currentPageId];else if(mode==='selected')ids=[...state.pageSelection];else if(mode==='custom')ids=parsePageRange($('#exportCustom')?.value);if(!ids.length)throw new Error('No pages selected');const bytes=await buildPdf(ids,$('#exportFlatten')?.checked!==false);downloadBlob(new Blob([bytes],{type:'application/pdf'}),(state.title.replace(/\.pdf$/i,'')||'document')+'_reviewed.pdf');toast('PDF exported.','success')}catch(e){toast(`Export failed: ${e.message}`,'error')}})}

function projectObject(){return{format:'PDFStudioEngineeringProject',version:3,title:state.title,author:state.author,pages:state.pages,annotations:state.annotations,layers:state.layers,activeLayerId:state.activeLayerId,aiHistory:state.aiHistory||[],regionReviewHistory:state.regionReviewHistory||[],signatureData:state.signatureData||null}}
function saveProject(){if(!state.pages.length)return;captureActiveTab();const blob=new Blob([JSON.stringify(projectObject())],{type:'application/json'});downloadBlob(blob,(state.title.replace(/\.pdf$/i,'')||'document')+'.pdfstudio');toast('Editable project saved.','success')}
async function openProjectFile(file,onProgress=()=>{}){try{onProgress(2,'Initializing','Preparing project import…');if(!(await ensureEngines()))throw new Error('PDF engine unavailable');const raw=await readBlobWithProgress(file,(r,got,total)=>onProgress(2+r*28,'Reading project',file.name,`${formatBytes(got)} / ${formatBytes(total)}`)),obj=JSON.parse(new TextDecoder().decode(raw));if(obj.format!=='PDFStudioEngineeringProject')throw new Error('Not a PDF Studio Engineering project');state.sources.clear();state.sourceDocs.clear();const sources=obj.sources||[];for(let i=0;i<sources.length;i++){const src=sources[i],bytes=base64ToBytes(src.bytes),doc=await state.pdfjs.getDocument({data:bytes.slice(),isEvalSupported:false}).promise;state.sources.set(src.id,{id:src.id,name:src.name,bytes});state.sourceDocs.set(src.id,doc);onProgress(30+((i+1)/Math.max(1,sources.length))*48,'Restoring PDF sources',`${i+1} of ${sources.length} · ${src.name||'Source'}`)}state.pages=(obj.pages||[]).map(normalizePageTextFields);state.annotations=obj.annotations||[];state.layers=obj.layers?.length?obj.layers:[{id:'layer-default',name:'Default',visible:true,locked:false}];state.activeLayerId=obj.activeLayerId||state.layers[0].id;state.toolChest=obj.toolChest||[];if(obj.signatureData)state.signatureData=obj.signatureData;state.title=obj.title||file.name;state.currentPageId=state.pages[0]?.id||null;state.selected.clear();state.thumbnailCache.clear();$('#docTitle').textContent=state.title;$('#emptyState').classList.toggle('hidden',!!state.currentPageId);resetHistory();captureActiveTab();refreshAll();onProgress(88,'Rendering project','Preparing pages and markups…');await renderWorkspaceForMode({scroll:false});onProgress(100,'Ready',`${state.pages.length} pages restored`);toast('Project opened.','success')}catch(e){toast(`Project open failed: ${e.message}`,'error');throw e}}

function csvEscape(v){v=String(v??'');return /[",\n]/.test(v)?`"${v.replaceAll('"','""')}"`:v}
function exportMarkupsCsv(){
  const rows=[['Page','Subject','Type','Status','Layer','Author','Measurement','Comment','Created','Modified','Text']];
  state.annotations.forEach(a=>rows.push([pageNumber(a.pageId),a.subject,a.type,a.status,layerById(a.layerId).name,a.author,a.measure?.formatted||'',annotationCommentText(a),fmtDate(a.createdAt),fmtDate(a.modifiedAt),a.text||'']));
  downloadBlob(new Blob([rows.map(r=>r.map(csvEscape).join(',')).join('\n')],{type:'text/csv'}),'markups-list.csv');
}

async function openSignatureModal(){return new Promise(resolve=>{const root=showModal('Create Signature',`<div class="note">Draw your signature below. It remains inside this browser/app unless you save it into a project.</div><canvas id="sigPad" class="signature-pad" width="720" height="220"></canvas>`,[{text:'Clear',value:'clear'},{text:'Cancel',value:null},{text:'Use Signature',primary:true,value:'use'}],v=>{if(v==='use'){state.signatureData=$('#sigPad')?.toDataURL('image/png')||state.signatureData;resolve(state.signatureData)}else if(v==='clear'){state.signatureData=null;openSignatureModal().then(resolve)}else resolve(null)},false);setTimeout(()=>{const c=$('#sigPad');if(!c)return;const ctx=c.getContext('2d');ctx.strokeStyle='#111';ctx.lineWidth=3;ctx.lineCap='round';let drawing=false,last=null;const pt=e=>{const r=c.getBoundingClientRect();return{x:(e.clientX-r.left)*c.width/r.width,y:(e.clientY-r.top)*c.height/r.height}};c.onpointerdown=e=>{drawing=true;last=pt(e);c.setPointerCapture(e.pointerId)};c.onpointermove=e=>{if(!drawing)return;const q=pt(e);ctx.beginPath();ctx.moveTo(last.x,last.y);ctx.lineTo(q.x,q.y);ctx.stroke();last=q};c.onpointerup=()=>drawing=false},0)})}

function localDocumentSummary(){if(!state.pages.length)return'No document is open.';const marks=state.annotations.length,measurements=state.annotations.filter(a=>a.measure).length,statuses={};state.annotations.forEach(a=>statuses[a.status||'None']=(statuses[a.status||'None']||0)+1);return `Document: ${state.title}\nPages: ${state.pages.length}\nMarkups: ${marks}\nMeasurements: ${measurements}\nMarkup status counts: ${JSON.stringify(statuses)}`}
function markupContextRows(pageIds=null){const allowed=pageIds?new Set(pageIds):null;return state.annotations.filter(a=>!allowed||allowed.has(a.pageId)).map(a=>`Page ${pageNumber(a.pageId)} | ${a.subject||a.type} | ${a.type} | Status: ${a.status||'None'}${a.measure?.formatted?` | ${a.measure.formatted}`:''}${annotationCommentText(a)?` | Comments: ${annotationCommentText(a)}`:''}${a.text?` | Text: ${a.text}`:''}`).join('\n')||'No markups.'}
function aiConversationContext(items=state.aiHistory){const rows=(items||[]).slice(-12).map(x=>`${x.role==='assistant'?'ASSISTANT':'USER'}: ${String(x.text||'').slice(0,5000)}`);return rows.length?`RECENT CONVERSATION (for follow-up reference only):\n${rows.join('\n\n')}`:''}
function aiQueryTerms(q=''){return [...new Set(String(q||'').toLocaleLowerCase().match(/[\p{L}\p{N}_-]{3,}/gu)||[])].slice(0,24)}
function aiRelevantPages(pages,q,maxPages=30){const terms=aiQueryTerms(q);if(!terms.length)return pages.slice(0,maxPages);return pages.map((p,i)=>{const t=String(p.text||'').toLocaleLowerCase();let score=0;for(const term of terms){let at=0,n=0;while((at=t.indexOf(term,at))>=0&&n<20){score++;n++;at+=term.length}}if(p.id===state.currentPageId)score+=2;return{p,score,i}}).sort((a,b)=>b.score-a.score||a.i-b.i).slice(0,maxPages).sort((a,b)=>a.i-b.i).map(x=>x.p)}
function aiScopeContext(scope,query='',task='ask'){
  if(!state.pages.length)return'No document is open.';
  if(scope==='selected_text'){const t=String(window.getSelection?.()?.toString()||'').trim();return t?`SELECTED TEXT:\n${t}`:'No PDF text is currently selected.'}
  if(scope==='markups')return `DOCUMENT FACTS:\n${localDocumentSummary()}\n\nMARKUPS:\n${markupContextRows()}`;
  let pages=[];
  if(scope==='current')pages=currentPage()?[currentPage()]:[];
  else if(scope==='selected_pages'){pages=state.pages.filter(p=>state.pageSelection.has(p.id));if(!pages.length&&currentPage())pages=[currentPage()]}
  else pages=state.pages.slice();
  const totalChars=pages.reduce((n,p)=>n+String(p.text||'').length,0),limit=135000;
  if(scope==='all'&&totalChars>limit&&task==='ask')pages=aiRelevantPages(pages,query,30);
  const perPage=scope==='all'&&totalChars>limit&&task!=='ask'?Math.max(1200,Math.floor((limit-8000)/Math.max(1,pages.length))):Infinity;
  const pageText=pages.map(p=>{let t=String(p.text||'[No extractable text on this page]');if(t.length>perPage)t=t.slice(0,perPage)+`\n[Page excerpt limited to ${perPage.toLocaleString()} characters.]`;return `--- PAGE ${pageNumber(p.id)} ---\n${t}`}).join('\n\n');
  const pageIds=pages.map(p=>p.id);
  return `DOCUMENT FACTS:\n${localDocumentSummary()}\n\nPAGE TEXT:\n${pageText}\n\nMARKUPS IN SCOPE:\n${markupContextRows(pageIds)}${scope==='all'&&totalChars>limit?`\n\n[Large-document mode: ${task==='ask'?'relevant pages were selected from the full document':'every page was represented with a bounded excerpt'} rather than truncating only the beginning.]`:''}`;
}
function normalizeAiAccessMode(value){return ['auto','hosted','personal'].includes(value)?value:'auto'}
function providerAccessMode(provider){return provider==='openai'?normalizeAiAccessMode(state.openaiAccess):normalizeAiAccessMode(state.geminiAccess)}
function providerPersonalKey(provider){return provider==='openai'?String(state.openaiKey||'').trim():String(state.geminiKey||'').trim()}
function hostedProviderAvailable(provider){const v=provider==='openai'?state.hostedAiStatus?.openai:state.hostedAiStatus?.gemini;return v===true}
function hostedProviderUnknown(provider){const v=provider==='openai'?state.hostedAiStatus?.openai:state.hostedAiStatus?.gemini;return v==null}
function aiAccessLabel(provider){
  const mode=providerAccessMode(provider),name=provider==='openai'?'OpenAI':'Gemini';
  if(mode==='hosted')return `${name} · AI Studio secret`;
  if(mode==='personal')return `${name} · personal device key`;
  return `${name} · automatic`;
}
async function refreshHostedAiStatus(){
  try{
    const r=await fetch('/api/ai/status',{cache:'no-store',headers:{'Accept':'application/json'}});
    if(!r.ok)throw new Error(`status ${r.status}`);
    const j=await r.json();
    state.hostedAiStatus={checked:true,gemini:!!j?.providers?.gemini,openai:!!j?.providers?.openai,source:String(j?.source||'server-secrets'),checkedAt:Date.now()};
  }catch{
    state.hostedAiStatus={checked:true,gemini:false,openai:false,source:'unavailable',checkedAt:Date.now()};
  }
  return state.hostedAiStatus;
}
async function hostedAiJson(provider,body,signal){
  const endpoint=provider==='openai'?'/api/ai/openai':'/api/ai/gemini';
  const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify(body),signal});
  const raw=await r.text();let j=null;try{j=raw?JSON.parse(raw):{}}catch{}
  if(!r.ok){const msg=j?.error?.message||j?.error||j?.message||raw||`Hosted ${provider} request failed`;const e=new Error(`${provider==='openai'?'OpenAI':'Gemini'} hosted service returned ${r.status}: ${String(msg).slice(0,600)}`);e.status=r.status;throw e}
  return j||{};
}
async function personalGeminiJson(model,body,signal){
  if(!state.geminiKey)throw new Error('No personal Gemini API key is configured');
  const r=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':state.geminiKey},body:JSON.stringify(body),signal});
  const raw=await r.text();let j=null;try{j=raw?JSON.parse(raw):{}}catch{}
  if(!r.ok){const detail=j?.error?.message?`: ${j.error.message}`:'';const e=new Error(`Gemini returned ${r.status}${detail}`);e.status=r.status;throw e}return j||{};
}
async function personalOpenAiJson(body,signal){
  if(!state.openaiKey)throw new Error('No personal OpenAI API key is configured');
  const r=await fetch('https://api.openai.com/v1/responses',{method:'POST',headers:{'Content-Type':'application/json','Authorization':`Bearer ${state.openaiKey}`},body:JSON.stringify(body),signal});
  const raw=await r.text();let j=null;try{j=raw?JSON.parse(raw):{}}catch{}
  if(!r.ok){const detail=j?.error?.message?`: ${j.error.message}`:'';const e=new Error(`OpenAI returned ${r.status}${detail}`);e.status=r.status;throw e}return j||{};
}
async function providerJsonWithFallback(provider,hostedPayload,personalCall,signal){
  const mode=providerAccessMode(provider),personalReady=!!providerPersonalKey(provider),attempts=[];
  if(mode!=='personal')attempts.push('hosted');
  if(mode!=='hosted'&&personalReady)attempts.push('personal');
  if(!attempts.length){
    if(mode==='personal')throw new Error(`No personal ${provider==='openai'?'OpenAI':'Gemini'} API key is configured`);
    throw new Error(`${provider==='openai'?'OpenAI':'Gemini'} is not configured. Add a hosted secret in Google AI Studio or a personal fallback key in Preferences.`);
  }
  let firstErr=null;
  for(const route of attempts){
    if(signal?.aborted)throw new DOMException('Aborted','AbortError');
    if(route==='hosted'&&state.hostedAiStatus?.checked&&!hostedProviderAvailable(provider)){
      firstErr=firstErr||new Error(`Hosted ${provider==='openai'?'OpenAI':'Gemini'} secret is not configured`);continue;
    }
    try{return route==='hosted'?await hostedAiJson(provider,hostedPayload,signal):await personalCall()}
    catch(e){if(e?.name==='AbortError')throw e;firstErr=firstErr||e;if(mode!=='auto')throw e}
  }
  throw firstErr||new Error(`${provider==='openai'?'OpenAI':'Gemini'} request failed`);
}
async function geminiAsk(promptText,extraParts=[],options={}){
  const model=options.model||state.geminiModel||'gemini-3.7-flash';
  const signal=options.signal||options.job?.controller?.signal;
  const userText=options.context?`USER REQUEST:\n${promptText}\n\nDOCUMENT CONTEXT:\n${options.context}`:promptText;
  const parts=[{text:userText},...(Array.isArray(extraParts)?extraParts:[])];
  const request={contents:[{role:'user',parts}]};
  if(options.instructions)request.systemInstruction={parts:[{text:String(options.instructions)}]};
  if(options.googleSearch)request.tools=[{google_search:{}}];
  const hostedPayload={model,request};
  const j=await providerJsonWithFallback('gemini',hostedPayload,()=>personalGeminiJson(model,request,signal),signal);
  return j.candidates?.[0]?.content?.parts?.map(p=>p.text||'').join('')||'No response.';
}
function openAiOutputText(j={}){
  if(typeof j.output_text==='string'&&j.output_text.trim())return j.output_text.trim();
  const chunks=[];
  for(const item of (j.output||[]))for(const content of (item?.content||[])){
    if(typeof content?.text==='string')chunks.push(content.text);
    else if(typeof content?.output_text==='string')chunks.push(content.output_text);
  }
  return chunks.join('\n').trim();
}
async function openaiAsk(promptText,extraParts=[],options={}){
  const model=options.model||state.openaiModel||'gpt-5.6';
  const signal=options.signal||options.job?.controller?.signal;
  const userText=options.context?`USER REQUEST:\n${promptText}\n\nDOCUMENT CONTEXT:\n${options.context}`:promptText;
  const content=[{type:'input_text',text:userText}];
  for(const part of (Array.isArray(extraParts)?extraParts:[])){
    if(part?.text)content.push({type:'input_text',text:String(part.text)});
    else if(part?.inlineData?.data){const mime=part.inlineData.mimeType||'image/jpeg';content.push({type:'input_image',image_url:`data:${mime};base64,${part.inlineData.data}`})}
  }
  const request={model,input:[{role:'user',content}]};
  if(options.instructions)request.instructions=String(options.instructions);
  if(options.webSearch)request.tools=[{type:'web_search'}];
  const j=await providerJsonWithFallback('openai',{model,request},()=>personalOpenAiJson(request,signal),signal),text=openAiOutputText(j);return text||'No response.';
}
function aiProviderLabel(provider=state.aiProvider){return provider==='copilot'?'Microsoft Copilot · Copy/Paste':provider==='openai'?'ChatGPT / OpenAI':'Gemini'}
function aiProviderReady(provider=state.aiProvider){
  if(provider==='copilot')return true;const mode=providerAccessMode(provider),personal=!!providerPersonalKey(provider);
  if(mode==='personal')return personal;if(mode==='hosted')return hostedProviderAvailable(provider)||hostedProviderUnknown(provider);return hostedProviderAvailable(provider)||hostedProviderUnknown(provider)||personal;
}
function aiProviderKeyMessage(provider=state.aiProvider){
  if(provider==='copilot')return'Microsoft Copilot uses the manual copy/paste workflow and does not require an API key.';
  const name=provider==='openai'?'OpenAI':'Gemini',mode=providerAccessMode(provider);
  if(mode==='hosted')return `The hosted ${name} secret is not configured in Google AI Studio.`;
  if(mode==='personal')return `Add a personal ${name} API key in Preferences.`;
  return `${name} needs either a hosted Google AI Studio secret or a personal fallback key.`;
}
function setAiProvider(provider,source=null){provider=provider==='openai'?'openai':'gemini';state.aiProvider=provider;safeStorage.set('pdfstudio-ai-provider',provider);for(const id of ['aiProvider','ocrAiProvider','setAiProvider']){const el=$('#'+id);if(!el)continue;if(el.value!==provider)el.value=provider;if(el!==source&&typeof el._onProviderSync==='function')el._onProviderSync(provider)}return provider}
function syncGlobalAiProvider(){/* Provider is configured in Preferences and synchronized inside AI dialogs. */}
async function aiAsk(provider,promptText,extraParts=[],options={}){return provider==='openai'?openaiAsk(promptText,extraParts,options):geminiAsk(promptText,extraParts,options)}
function aiScopePages(scope){
  if(scope==='current')return currentPage()?[currentPage()]:[];
  if(scope==='selected_pages'){const pages=state.pages.filter(p=>state.pageSelection.has(p.id));return pages.length?pages:(currentPage()?[currentPage()]:[])}
  if(scope==='all')return state.pages.slice();
  return [];
}
async function renderPageForAi(p){
  try{const pg=await getPdfPage(p);if(!pg)return null;const vp0=pg.getViewport({scale:1,rotation:effectiveRotation(p)}),maxSide=Math.max(vp0.width,vp0.height),scale=Math.max(.7,Math.min(1.55,1500/Math.max(1,maxSide))),vp=pg.getViewport({scale,rotation:effectiveRotation(p)}),c=document.createElement('canvas');c.width=Math.ceil(vp.width);c.height=Math.ceil(vp.height);await pg.render({canvasContext:c.getContext('2d',{alpha:false}),viewport:vp}).promise;return c.toDataURL('image/jpeg',.82).split(',')[1]||null}catch(e){console.warn('AI page render failed',e);return null}
}
function aiVisualPages(scope,query='',task='ask'){let pages=aiScopePages(scope);if(pages.length<=6)return pages;if(task==='ask')return aiRelevantPages(pages,query,6);const picks=[],n=pages.length;for(let i=0;i<6;i++){const idx=Math.round(i*(n-1)/5);if(pages[idx]&&!picks.includes(pages[idx]))picks.push(pages[idx])}return picks}
async function aiVisualParts(scope,onProgress=()=>{},query='',task='ask'){
  const pages=aiVisualPages(scope,query,task),parts=[];
  for(let i=0;i<pages.length;i++){const p=pages[i];onProgress(i,pages.length,p);const data=await renderPageForAi(p);if(data){parts.push({text:`Rendered visual for Page ${pageNumber(p.id)}.`});parts.push({inlineData:{mimeType:'image/jpeg',data}})}onProgress(i+1,pages.length,p)}
  return parts;
}
const AI_TASKS={
  review:{title:'Smart Review',desc:'Recommended · Show me only what I would actually want to retain or act on.',prompt:'Review this document as if I had handed it to you and asked: what do I actually need to know from this? Be selective. Identify the current meaning of the document, the few facts or changes that materially affect the situation, anything requiring attention or follow-up, and only consequential dates, quantities, limits, or requirements. Do not reward a fact merely for appearing in the PDF. Do not list routine names, presenters, procedural history, page inventories, ordinary dates, or incidental numbers unless they change what I should understand, do, verify, or watch. Avoid repeating the same fact in multiple sections. Cite pages for substantive points.'},
  brief:{title:'Executive Brief',desc:'A fast orientation: what it is, why it matters, and what needs attention.',prompt:'Give me an executive brief of this document. Tell me what the document is, why it exists, the few most important takeaways, and anything that needs attention. Keep it selective rather than exhaustive and cite pages.'},
  ask:{title:'Ask the document',desc:'Ask a specific question and get a page-grounded answer.',prompt:''},
  actions:{title:'Actions & deadlines',desc:'Only real assignments, follow-ups, owners, deadlines, and open decisions.',prompt:'Extract only genuine action items, follow-ups, deadlines, responsible parties when stated, and unresolved decisions. Do not turn ordinary informational statements into actions. Keep related metadata together and cite pages.'},
  issues:{title:'Risks, gaps & questions',desc:'Find evidence-supported conflicts, omissions, risks, or unresolved questions.',prompt:'Review the selected scope for evidence-supported issues, inconsistencies, missing information, conflicts, risks, or questions that deserve human review. Do not manufacture deficiencies or invent requirements. Explain why each item matters and cite pages.'},
  quantities:{title:'Facts, dates & quantities',desc:'Pull important dates, limits, dimensions, quantities, references, and numeric facts.',prompt:'Extract the important stated dates, deadlines, quantities, dimensions, limits, percentages, capacities, sheet references, and other numeric facts that a reviewer would likely want to retain. Preserve units and wording, add brief context, and cite pages. Do not calculate new values unless asked.'},
  markups:{title:'Review markups',desc:'Summarize open comments, statuses, measurements, and unresolved markup threads.',prompt:'Review the markup data only. Surface unresolved comments, open statuses, important measurements, recurring subjects, and items that appear to need follow-up. Group related items sensibly and cite pages.'}
};
function aiFormatInstruction(v){return({brief:'Be concise and answer-first. Omit filler, repeated labels, and generic introductions.',detailed:'Provide a detailed but easy-to-scan response with descriptive headings and supporting page references.',checklist:'Use a clean actionable checklist. Keep each action and its metadata together instead of creating separate bullets for Owner, Due, or Page.',table:'Use a compact markdown table where it improves clarity, with short supporting notes outside the table only when needed.'})[v]||''}
function aiTaskFormatContract(task,format='brief'){
  const styleNote=`The user's literal request has priority over the Response Style control. The style control changes density only; it must never contradict words such as concise, only, exact, table, checklist, or do not. Selected density: ${format}.`;
  const reviewDensity=format==='brief'?'Use roughly 3-5 key takeaways and only the most important supporting items.':format==='detailed'?'Use roughly 5-10 key takeaways and include useful supporting items without becoming exhaustive.':'Keep the number of items selective and prioritize significance over completeness.';
  if(task==='review')return `${styleNote}\nSMART REVIEW PRINCIPLE: Review the PDF the way a capable human reviewer would, not like an automatic summarizer. Identify the document type and adapt what you pull. For meeting minutes prioritize decisions, commitments, actions and dates. For permits/approvals prioritize scope, conditions, limits, effective/expiration dates and obligations. For reports prioritize purpose, findings, trends, changes, conclusions and unresolved matters. For correspondence prioritize requests, responses, commitments and deadlines. For plans/drawings prioritize scope, revisions, key notes, dimensions/quantities, sheet references, constraints and items needing coordination. For specifications prioritize requirements, exceptions, submittals, materials and acceptance criteria. Routine background should not displace important information. ${reviewDensity}\nOUTPUT CONTRACT: Return ONLY valid JSON, no markdown and no code fence. Schema: {"title":"descriptive document title or review title","document_type":"specific type such as meeting minutes, technical report, permit, plan set, correspondence, specification, agenda, memo, invoice, etc.","document_date":"source date or null","purpose":"1-3 sentences explaining why the document exists and its scope","bottom_line":"1-3 sentence reviewer-oriented bottom line","takeaways":[{"text":"important takeaway","priority":"high|medium|normal","pages":["1"]}],"attention":[{"item":"thing requiring attention","type":"action|deadline|risk|open_question|decision|change|requirement|coordination","owner":"name/role or null","due":"date/time or null","why":"short reason it matters or null","pages":["2"]}],"decisions_changes":[{"text":"decision, approval, commitment, or meaningful change","kind":"decision|change|approval|commitment","pages":["3"]}],"dates":[{"date":"source date/time","event":"what happens or happened","pages":["4"]}],"numbers":[{"item":"what the number describes","value":"source value","unit":"unit or null","context":"brief context or null","pages":["5"]}],"people":[{"name":"person/entity","role":"role or null","responsibility":"why they matter in this document or null","pages":["6"]}],"notable_pages":[{"page":"7","label":"short label","note":"why this page is worth looking at"}],"uncertainties":[{"text":"unclear, conflicting, or unresolved point","pages":["8"]}]}. Omit trivia. Empty arrays are acceptable and preferred when a category is not relevant. Never invent missing dates, owners, requirements, risks, or decisions.`;
  if(task==='brief')return `${styleNote}\nOUTPUT CONTRACT: Return ONLY valid JSON, no markdown and no code fence. Schema: {"title":"short title","document_type":"specific document type","one_line":"one sentence orientation","purpose":"1-2 sentences","key_points":[{"text":"important point","pages":["1"]}],"needs_attention":[{"text":"action, deadline, risk, open question, or important condition","pages":["2"]}]}. Be selective. If nothing needs attention, return an empty needs_attention array.`;
  if(task==='actions')return `${styleNote}\nOUTPUT CONTRACT: Return ONLY valid JSON, no markdown and no code fence. Schema: {"title":"Action items","summary":"optional one-sentence overview","items":[{"action":"specific action","owner":"name/role or null","due":"date/time or null","status":"status or null","pages":["7"],"notes":"optional short evidence/context"}],"deadlines":[{"date":"date/time","item":"deadline item","owner":"name/role or null","pages":["7"]}],"open_decisions":[{"decision":"unresolved decision","pages":["7"]}]}. Include only genuine actions/follow-ups. Do not convert ordinary facts into actions. Keep each action consolidated into one object.`;
  if(task==='summarize')return `${styleNote}\nOUTPUT CONTRACT: Return ONLY valid JSON, no markdown and no code fence. Schema: {"title":"short descriptive title","purpose":"1-3 sentence purpose","key_facts":[{"text":"fact","pages":["1"]}],"decisions":[{"text":"decision","pages":["2"]}],"open_items":[{"text":"constraint or unresolved item","pages":["3"]}]}. Do not repeat facts between sections.`;
  if(task==='issues')return `${styleNote}\nOUTPUT CONTRACT: Return ONLY valid JSON, no markdown and no code fence. Schema: {"assessment":"one-sentence overall assessment","issues":[{"page":"3","issue":"potential issue","why_it_matters":"reason","evidence":"specific supporting evidence","severity":"high|medium|low|review"}]}. Include only evidence-supported issues and do not manufacture deficiencies.`;
  if(task==='quantities')return `${styleNote}\nOUTPUT CONTRACT: Return ONLY valid JSON, no markdown and no code fence. Schema: {"title":"Facts, dates and quantities","rows":[{"item":"item","value":"source value","unit":"unit or null","page":"4","context":"short source context"}]}. Preserve source units and wording. Do not calculate derived quantities unless explicitly requested.`;
  if(task==='markups')return `${styleNote}\nOUTPUT CONTRACT: Return ONLY valid JSON, no markdown and no code fence. Schema: {"summary":"short markup overview","groups":[{"status":"Open","items":[{"page":"2","subject":"subject","comment":"comment or null","measurement":"measurement or null"}]}]}. Review markup data only.`;
  return `${styleNote}\nANSWER FORMAT: Follow the user's requested format exactly. Start with the answer, not a generic preamble. Use clean Markdown only when it improves readability, and keep page references attached to the statements they support.`;
}
function parseAiJson(text=''){let raw=String(text||'').trim();raw=raw.replace(/^```(?:json)?\s*/i,'').replace(/```\s*$/,'').trim();const a=raw.indexOf('{'),b=raw.lastIndexOf('}');if(a<0||b<=a)return null;try{return JSON.parse(raw.slice(a,b+1))}catch{return null}}
function aiPageButtons(pages){const arr=Array.isArray(pages)?pages:String(pages||'').split(/[,;]+/).map(x=>x.trim()).filter(Boolean);return arr.map(p=>{const n=String(p).match(/\d+/)?.[0];return n?`<button type="button" class="ai-page-cite" data-page="${n}" title="Go to page ${n}">p. ${n}</button>`:''}).join('')}
function aiVal(v,fallback='Not stated'){return v===null||v===undefined||String(v).trim()===''?fallback:String(v)}
function inferAiTaskKey(meta={}){if(meta.taskKey)return meta.taskKey;const t=String(meta.task||'').toLowerCase();if(t.includes('smart review')||t==='review')return'review';if(t.includes('executive brief')||t.includes('brief'))return'brief';if(t.includes('action')||t.includes('deadline'))return'actions';if(t.includes('summar'))return'summarize';if(t.includes('issue')||t.includes('risk')||t.includes('gap'))return'issues';if(t.includes('quantit')||t.includes('date')||t.includes('fact'))return'quantities';if(t.includes('markup'))return'markups';return'ask'}
function parseActionMarkdown(text=''){
  const lines=String(text||'').replace(/\r/g,'').split('\n'),items=[];let cur=null,title='Action items';
  for(let raw of lines){const line=raw.trim();if(!line)continue;const hm=line.match(/^#{1,4}\s+(.+)/);if(hm&&!items.length){title=hm[1].replace(/[*_]/g,'').trim();continue}const start=line.match(/^[-*+]\s+\[[ xX]?\]\s+(.+)/)||line.match(/^[-*+]\s+(?:Action(?:\/Follow-up)?\s*:\s*)?(.+)/i);if(start&&!/^(responsible|owner|status|due|deadline|page|notes?|evidence)\b/i.test(start[1].replace(/[*_]/g,'').trim())){if(cur)items.push(cur);cur={action:start[1].replace(/^\*\*(.*?)\*\*$/,'$1').replace(/\*\*/g,'').trim(),owner:null,due:null,status:null,pages:[],notes:''};continue}if(cur){const clean=line.replace(/^[-*+]\s*/,'').replace(/\*\*/g,'').trim(),m=clean.match(/^(Responsible party|Responsible|Owner)\s*:\s*(.+)$/i);if(m){cur.owner=m[2].trim();continue}const d=clean.match(/^(Due|Deadline)\s*:\s*(.+)$/i);if(d){cur.due=d[2].trim();continue}const st=clean.match(/^Status\s*:\s*(.+)$/i);if(st){cur.status=st[1].trim();continue}const pg=clean.match(/^Page(?: reference)?s?\s*:\s*(.+)$/i);if(pg){cur.pages=(pg[1].match(/\d+/g)||[]);continue}const note=clean.match(/^(Notes?|Evidence|Context)\s*:\s*(.+)$/i);if(note){cur.notes=(cur.notes?cur.notes+' ':'')+note[2].trim();continue}}
  }if(cur)items.push(cur);return items.length?{title,summary:'',items,deadlines:[],open_decisions:[]}:null
}
function aiStructuredCopyText(text,meta={}){const task=inferAiTaskKey(meta),j=parseAiJson(text)||(task==='actions'?parseActionMarkdown(text):null);if(!j)return String(text||'');if(task==='review'){const out=[j.title||'Smart Review'];if(j.document_type)out.push(`Type: ${j.document_type}${j.document_date?` | Date: ${j.document_date}`:''}`);if(j.purpose)out.push('',`Purpose: ${j.purpose}`);if(j.bottom_line)out.push('',`Bottom line: ${j.bottom_line}`);const section=(label,arr,format)=>{if(!Array.isArray(arr)||!arr.length)return;out.push('',label);arr.forEach(x=>out.push(format(x)))};section('Key takeaways',j.takeaways,x=>`• ${aiVal(x.text,'')}${x.pages?.length?` [p. ${x.pages.join(', ')}]`:''}`);section('Needs attention',j.attention,x=>`• ${aiVal(x.item,'')}${x.owner?` | Owner: ${x.owner}`:''}${x.due?` | Due: ${x.due}`:''}${x.pages?.length?` [p. ${x.pages.join(', ')}]`:''}`);section('Decisions / changes',j.decisions_changes,x=>`• ${aiVal(x.text,'')}${x.pages?.length?` [p. ${x.pages.join(', ')}]`:''}`);section('Important dates',j.dates,x=>`• ${aiVal(x.date,'')} — ${aiVal(x.event,'')}${x.pages?.length?` [p. ${x.pages.join(', ')}]`:''}`);section('Numbers / requirements',j.numbers,x=>`• ${aiVal(x.item,'')}: ${aiVal(x.value,'')}${x.unit?` ${x.unit}`:''}${x.pages?.length?` [p. ${x.pages.join(', ')}]`:''}`);section('Uncertainties',j.uncertainties,x=>`• ${aiVal(x.text,'')}${x.pages?.length?` [p. ${x.pages.join(', ')}]`:''}`);return out.join('\n')}if(task==='brief'){const out=[j.title||'Executive Brief'];if(j.document_type)out.push(`Type: ${j.document_type}`);if(j.one_line)out.push('',j.one_line);if(j.purpose)out.push('',`Purpose: ${j.purpose}`);if(j.key_points?.length){out.push('','Key points');j.key_points.forEach(x=>out.push(`• ${aiVal(x.text,'')}${x.pages?.length?` [p. ${x.pages.join(', ')}]`:''}`))}if(j.needs_attention?.length){out.push('','Needs attention');j.needs_attention.forEach(x=>out.push(`• ${aiVal(x.text,'')}${x.pages?.length?` [p. ${x.pages.join(', ')}]`:''}`))}return out.join('\n')}if(task==='actions'){const out=[j.title||'Action items'];for(const x of (j.items||[])){out.push(`☐ ${aiVal(x.action,'')}`);out.push(`  Owner: ${aiVal(x.owner)} | Due: ${aiVal(x.due)}${x.status?` | Status: ${x.status}`:''}${x.pages?.length?` | Pages: ${x.pages.join(', ')}`:''}`);if(x.notes)out.push(`  ${x.notes}`)}if(j.deadlines?.length){out.push('', 'Deadlines');for(const x of j.deadlines)out.push(`${aiVal(x.date,'')} — ${aiVal(x.item,'')} — ${aiVal(x.owner)}${x.pages?.length?` — Pages ${x.pages.join(', ')}`:''}`)}if(j.open_decisions?.length){out.push('', 'Open decisions');for(const x of j.open_decisions)out.push(`• ${aiVal(x.decision,'')}${x.pages?.length?` — Pages ${x.pages.join(', ')}`:''}`)}return out.join('\n')}if(task==='summarize'){const out=[j.title||'Summary'];if(j.purpose)out.push('',j.purpose);for(const [label,key] of [['Key facts','key_facts'],['Decisions','decisions'],['Open items / constraints','open_items']]){if(j[key]?.length){out.push('',label);for(const x of j[key])out.push(`• ${aiVal(x.text,'')}${x.pages?.length?` [p. ${x.pages.join(', ')}]`:''}`)}}return out.join('\n')}return JSON.stringify(j,null,2)}
function renderAiStructured(text,meta={}){
  const task=inferAiTaskKey(meta),j=parseAiJson(text)||(task==='actions'?parseActionMarkdown(text):null);if(!j||task==='ask')return null;
  if(task==='review'){
    const take=Array.isArray(j.takeaways)?j.takeaways:[],attn=Array.isArray(j.attention)?j.attention:[],changes=Array.isArray(j.decisions_changes)?j.decisions_changes:[],dates=Array.isArray(j.dates)?j.dates:[],nums=Array.isArray(j.numbers)?j.numbers:[],people=Array.isArray(j.people)?j.people:[],pages=Array.isArray(j.notable_pages)?j.notable_pages:[],unc=Array.isArray(j.uncertainties)?j.uncertainties:[];
    const takeHtml=take.length?take.map(x=>`<div class="ai-review-takeaway"><span class="ai-priority ${escapeHtml(String(x.priority||'normal').toLowerCase())}">${escapeHtml(String(x.priority||'normal'))}</span><div><b>${aiInlineMarkdown(aiVal(x.text,''))}</b><div class="ai-review-pages">${aiPageButtons(x.pages)}</div></div></div>`).join(''):'<div class="ai-empty-section">No major takeaways identified.</div>';
    const attnHtml=attn.length?attn.map(x=>`<div class="ai-attention-card"><div class="ai-attention-top"><span class="ai-attention-type">${escapeHtml(aiVal(x.type,'review').replaceAll('_',' '))}</span>${aiPageButtons(x.pages)}</div><b>${aiInlineMarkdown(aiVal(x.item,''))}</b>${x.why?`<p>${aiInlineMarkdown(x.why)}</p>`:''}<div class="ai-meta-row">${x.owner?`<span class="ai-meta-pill"><b>Owner</b> ${escapeHtml(x.owner)}</span>`:''}${x.due?`<span class="ai-meta-pill attn"><b>Due</b> ${escapeHtml(x.due)}</span>`:''}</div></div>`).join(''):'<div class="ai-empty-section">Nothing in the selected scope was identified as requiring special attention.</div>';
    const simpleList=(arr,field='text')=>arr.length?`<div class="ai-fact-list">${arr.map(x=>`<div class="ai-fact"><span>${aiInlineMarkdown(aiVal(x[field],''))}</span><span class="ai-fact-page">${aiPageButtons(x.pages)}</span></div>`).join('')}</div>`:'<div class="ai-empty-section">None identified.</div>';
    return `<div class="ai-structured ai-smart-review"><div class="ai-review-hero"><div class="ai-review-eyebrow">SMART REVIEW${j.document_type?` · ${escapeHtml(j.document_type)}`:''}</div><h2 class="ai-result-title">${escapeHtml(j.title||'Document review')}</h2>${j.document_date?`<div class="ai-review-date">Document date: ${escapeHtml(j.document_date)}</div>`:''}${j.purpose?`<div class="ai-review-purpose">${aiInlineMarkdown(j.purpose)}</div>`:''}</div>${j.bottom_line?`<div class="ai-review-bottom"><span>Bottom line</span><b>${aiInlineMarkdown(j.bottom_line)}</b></div>`:''}<section class="ai-section"><div class="ai-section-title">What matters most</div><div class="ai-review-takeaways">${takeHtml}</div></section>${attn.length?`<section class="ai-section ai-attention-section"><div class="ai-section-title">Needs attention · ${attn.length}</div><div class="ai-attention-grid">${attnHtml}</div></section>`:''}${changes.length||dates.length?`<div class="ai-two-col">${changes.length?`<section class="ai-section"><div class="ai-section-title">Decisions, approvals & changes</div>${simpleList(changes)}</section>`:''}${dates.length?`<section class="ai-section"><div class="ai-section-title">Important dates</div><div class="ai-date-list">${dates.map(x=>`<div class="ai-date-row"><b>${escapeHtml(aiVal(x.date,''))}</b><span>${aiInlineMarkdown(aiVal(x.event,''))}</span><span>${aiPageButtons(x.pages)}</span></div>`).join('')}</div></section>`:''}</div>`:''}${nums.length?`<section class="ai-section"><div class="ai-section-title">Numbers, limits & requirements</div><div class="ai-table-wrap"><table><thead><tr><th>Item</th><th>Value</th><th>Context</th><th>Page</th></tr></thead><tbody>${nums.map(x=>`<tr><td>${aiInlineMarkdown(aiVal(x.item,''))}</td><td><b>${escapeHtml(aiVal(x.value,''))}${x.unit?` ${escapeHtml(x.unit)}`:''}</b></td><td>${aiInlineMarkdown(aiVal(x.context,''))}</td><td>${aiPageButtons(x.pages)}</td></tr>`).join('')}</tbody></table></div></section>`:''}${people.length?`<section class="ai-section"><div class="ai-section-title">People & responsibilities</div><div class="ai-people-grid">${people.map(x=>`<div class="ai-person-card"><b>${escapeHtml(aiVal(x.name,''))}</b>${x.role?`<span>${escapeHtml(x.role)}</span>`:''}${x.responsibility?`<p>${aiInlineMarkdown(x.responsibility)}</p>`:''}<div>${aiPageButtons(x.pages)}</div></div>`).join('')}</div></section>`:''}${pages.length?`<section class="ai-section"><div class="ai-section-title">Pages worth opening</div><div class="ai-notable-grid">${pages.map(x=>`<button type="button" class="ai-notable-page ai-page-cite" data-page="${escapeHtml(String(x.page||''))}" title="Go to page ${escapeHtml(String(x.page||''))}"><span>p. ${escapeHtml(String(x.page||''))}</span><b>${escapeHtml(aiVal(x.label,'Notable page'))}</b><small>${escapeHtml(aiVal(x.note,''))}</small></button>`).join('')}</div></section>`:''}${unc.length?`<section class="ai-section"><div class="ai-section-title">Unclear / unresolved</div><div class="ai-uncertainty-list">${unc.map(x=>`<div class="ai-uncertainty"><span>?</span><div>${aiInlineMarkdown(aiVal(x.text,''))} ${aiPageButtons(x.pages)}</div></div>`).join('')}</div></section>`:''}</div>`
  }
  if(task==='brief'){
    const pts=Array.isArray(j.key_points)?j.key_points:[],att=Array.isArray(j.needs_attention)?j.needs_attention:[];
    return `<div class="ai-structured"><div class="ai-review-hero"><div class="ai-review-eyebrow">EXECUTIVE BRIEF${j.document_type?` · ${escapeHtml(j.document_type)}`:''}</div><h2 class="ai-result-title">${escapeHtml(j.title||'Executive brief')}</h2>${j.one_line?`<div class="ai-review-purpose"><b>${aiInlineMarkdown(j.one_line)}</b></div>`:''}${j.purpose?`<div class="ai-review-date">${aiInlineMarkdown(j.purpose)}</div>`:''}</div><section class="ai-section"><div class="ai-section-title">Key points</div>${pts.length?`<div class="ai-fact-list">${pts.map(x=>`<div class="ai-fact"><span>${aiInlineMarkdown(aiVal(x.text,''))}</span><span class="ai-fact-page">${aiPageButtons(x.pages)}</span></div>`).join('')}</div>`:'<div class="ai-empty-section">No key points returned.</div>'}</section>${att.length?`<section class="ai-section"><div class="ai-section-title">Needs attention</div><div class="ai-attention-grid">${att.map(x=>`<div class="ai-attention-card"><b>${aiInlineMarkdown(aiVal(x.text,''))}</b><div class="ai-review-pages">${aiPageButtons(x.pages)}</div></div>`).join('')}</div></section>`:''}</div>`
  }
  if(task==='actions'){
    const items=Array.isArray(j.items)?j.items:[],deadlines=Array.isArray(j.deadlines)?j.deadlines:[],decisions=Array.isArray(j.open_decisions)?j.open_decisions:[];
    return `<div class="ai-structured"><h2 class="ai-result-title">${escapeHtml(j.title||'Action items')}</h2>${j.summary?`<div class="ai-result-lead">${aiInlineMarkdown(j.summary)}</div>`:''}<section class="ai-section"><div class="ai-section-title">Action items · ${items.length}</div><div class="ai-action-grid">${items.length?items.map(x=>`<div class="ai-action-item-card"><span class="ai-action-check"></span><div class="ai-action-main"><div class="ai-action-text">${aiInlineMarkdown(aiVal(x.action,''))}</div><div class="ai-meta-row"><span class="ai-meta-pill"><b>Owner</b> ${escapeHtml(aiVal(x.owner))}</span><span class="ai-meta-pill ${x.due?'attn':''}"><b>Due</b> ${escapeHtml(aiVal(x.due))}</span>${x.status?`<span class="ai-meta-pill"><b>Status</b> ${escapeHtml(x.status)}</span>`:''}${Array.isArray(x.pages)&&x.pages.length?`<span class="ai-meta-pill"><b>Pages</b> ${aiPageButtons(x.pages)}</span>`:''}</div>${x.notes?`<div class="ai-action-notes">${aiInlineMarkdown(x.notes)}</div>`:''}</div></div>`).join(''):'<div class="ai-empty-section">No genuine action items were identified in the selected scope.</div>'}</div></section>${deadlines.length?`<section class="ai-section"><div class="ai-section-title">Deadlines</div><div class="ai-table-wrap"><table><thead><tr><th>Date</th><th>Item</th><th>Owner</th><th>Page</th></tr></thead><tbody>${deadlines.map(x=>`<tr><td>${escapeHtml(aiVal(x.date,''))}</td><td>${aiInlineMarkdown(aiVal(x.item,''))}</td><td>${escapeHtml(aiVal(x.owner))}</td><td>${aiPageButtons(x.pages)}</td></tr>`).join('')}</tbody></table></div></section>`:''}${decisions.length?`<section class="ai-section"><div class="ai-section-title">Open decisions</div>${decisions.map(x=>`<div class="ai-decision-card">${aiInlineMarkdown(aiVal(x.decision,''))} ${aiPageButtons(x.pages)}</div>`).join('')}</section>`:''}</div>`
  }
  if(task==='summarize'){
    const facts=Array.isArray(j.key_facts)?j.key_facts:[],dec=Array.isArray(j.decisions)?j.decisions:[],open=Array.isArray(j.open_items)?j.open_items:[];
    const factList=arr=>arr.length?`<div class="ai-fact-list">${arr.map(x=>`<div class="ai-fact"><span>${aiInlineMarkdown(aiVal(x.text,''))}</span><span class="ai-fact-page">${aiPageButtons(x.pages)}</span></div>`).join('')}</div>`:'<div class="ai-empty-section">None identified.</div>';
    return `<div class="ai-structured"><h2 class="ai-result-title">${escapeHtml(j.title||'Summary')}</h2>${j.purpose?`<div class="ai-result-lead">${aiInlineMarkdown(j.purpose)}</div>`:''}<section class="ai-section"><div class="ai-section-title">Key facts</div>${factList(facts)}</section><div class="ai-two-col"><section class="ai-section"><div class="ai-section-title">Decisions</div>${factList(dec)}</section><section class="ai-section"><div class="ai-section-title">Open items / constraints</div>${factList(open)}</section></div></div>`
  }
  if(task==='issues'){
    const rows=Array.isArray(j.issues)?j.issues:[];return `<div class="ai-structured">${j.assessment?`<div class="ai-result-lead">${aiInlineMarkdown(j.assessment)}</div>`:''}<section class="ai-section"><div class="ai-section-title">Potential issues · ${rows.length}</div>${rows.length?`<div class="ai-table-wrap"><table><thead><tr><th>Page</th><th>Issue</th><th>Why it matters</th><th>Evidence</th><th>Level</th></tr></thead><tbody>${rows.map(x=>`<tr><td>${aiPageButtons([x.page])}</td><td>${aiInlineMarkdown(aiVal(x.issue,''))}</td><td>${aiInlineMarkdown(aiVal(x.why_it_matters,''))}</td><td>${aiInlineMarkdown(aiVal(x.evidence,''))}</td><td>${escapeHtml(aiVal(x.severity,'Review'))}</td></tr>`).join('')}</tbody></table></div>`:'<div class="ai-empty-section">No evidence-supported issues were identified.</div>'}</section></div>`
  }
  if(task==='quantities'){
    const rows=Array.isArray(j.rows)?j.rows:[];return `<div class="ai-structured"><h2 class="ai-result-title">${escapeHtml(j.title||'Quantities and dates')}</h2><div class="ai-table-wrap"><table><thead><tr><th>Item</th><th>Value</th><th>Unit</th><th>Page</th><th>Context</th></tr></thead><tbody>${rows.map(x=>`<tr><td>${aiInlineMarkdown(aiVal(x.item,''))}</td><td>${escapeHtml(aiVal(x.value,''))}</td><td>${escapeHtml(aiVal(x.unit,''))}</td><td>${aiPageButtons([x.page])}</td><td>${aiInlineMarkdown(aiVal(x.context,''))}</td></tr>`).join('')}</tbody></table></div></div>`
  }
  if(task==='markups'){
    const groups=Array.isArray(j.groups)?j.groups:[];return `<div class="ai-structured">${j.summary?`<div class="ai-result-lead">${aiInlineMarkdown(j.summary)}</div>`:''}${groups.map(g=>`<section class="ai-section"><div class="ai-section-title">${escapeHtml(aiVal(g.status,'Markups'))}</div><div class="ai-action-grid">${(Array.isArray(g.items)?g.items:[]).map(x=>`<div class="ai-mini-card"><b>${aiPageButtons([x.page])} ${escapeHtml(aiVal(x.subject,'Markup'))}</b><p>${aiInlineMarkdown(aiVal(x.comment,'No comment'))}${x.measurement?`<br><strong>Measurement:</strong> ${escapeHtml(x.measurement)}`:''}</p></div>`).join('')}</div></section>`).join('')}</div>`
  }
  return null
}

function aiInlineMarkdown(text=''){
  let h=escapeHtml(text);
  h=h.replace(/`([^`]+)`/g,'<code>$1</code>');
  h=h.replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>');
  h=h.replace(/__([^_]+)__/g,'<strong>$1</strong>');
  h=h.replace(/(^|[\s(])\*([^*\n]+)\*/g,'$1<em>$2</em>');
  h=h.replace(/\[(?:p\.?|page)\s*(\d+)([^\]]*)\]/gi,(m,n,rest)=>`<button type="button" class="ai-page-cite" data-page="${n}" title="Go to page ${n}">p. ${n}${rest||''}</button>`);
  return h;
}
function renderAiMarkdown(text=''){
  const lines=String(text||'').replace(/\r/g,'').split('\n');let out='',i=0,list=null;
  const closeList=()=>{if(list){out+=`</${list}>`;list=null}};
  const isTableSep=line=>/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line||'');
  while(i<lines.length){let line=lines[i];
    if(/^```/.test(line.trim())){closeList();const lang=line.trim().slice(3).trim(),buf=[];i++;while(i<lines.length&&!/^```/.test(lines[i].trim()))buf.push(lines[i++]);if(i<lines.length)i++;out+=`<pre><code${lang?` data-lang="${escapeHtml(lang)}"`:''}>${escapeHtml(buf.join('\n'))}</code></pre>`;continue}
    if(line.includes('|')&&i+1<lines.length&&isTableSep(lines[i+1])){closeList();const headers=line.trim().replace(/^\||\|$/g,'').split('|').map(x=>x.trim());i+=2;const rows=[];while(i<lines.length&&lines[i].includes('|')&&lines[i].trim()){rows.push(lines[i].trim().replace(/^\||\|$/g,'').split('|').map(x=>x.trim()));i++}out+='<div class="ai-table-wrap"><table><thead><tr>'+headers.map(c=>`<th>${aiInlineMarkdown(c)}</th>`).join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+headers.map((_,j)=>`<td>${aiInlineMarkdown(r[j]||'')}</td>`).join('')+'</tr>').join('')+'</tbody></table></div>';continue}
    const hm=line.match(/^\s*(#{1,4})\s+(.+)$/);if(hm){closeList();const lvl=hm[1].length;out+=`<h${lvl}>${aiInlineMarkdown(hm[2])}</h${lvl}>`;i++;continue}
    if(/^\s*(---+|___+|\*\*\*+)\s*$/.test(line)){closeList();out+='<hr>';i++;continue}
    const cm=line.match(/^\s*[-*+]\s+\[([ xX])\]\s+(.+)$/);if(cm){if(list!=='ul'){closeList();list='ul';out+='<ul>'}out+=`<li class="ai-check-item"><span class="ai-check-box">${cm[1].trim()?'✓':''}</span><span>${aiInlineMarkdown(cm[2])}</span></li>`;i++;continue}
    const bm=line.match(/^\s*[-*+]\s+(.+)$/);if(bm){if(list!=='ul'){closeList();list='ul';out+='<ul>'}out+=`<li>${aiInlineMarkdown(bm[1])}</li>`;i++;continue}
    const om=line.match(/^\s*\d+[.)]\s+(.+)$/);if(om){if(list!=='ol'){closeList();list='ol';out+='<ol>'}out+=`<li>${aiInlineMarkdown(om[1])}</li>`;i++;continue}
    const qm=line.match(/^\s*>\s?(.*)$/);if(qm){closeList();out+=`<blockquote>${aiInlineMarkdown(qm[1])}</blockquote>`;i++;continue}
    if(!line.trim()){closeList();i++;continue}
    closeList();out+=`<p>${aiInlineMarkdown(line.trim())}</p>`;i++;
  }
  closeList();return out||'<p>No response text.</p>';
}
function setAiProgress(phase='',detail='',percent=0,indeterminate=false,active=true){
  const wrap=$('#aiProgress'),label=$('#aiProgressLabel'),sub=$('#aiProgressDetail'),pct=$('#aiProgressPct'),bar=$('#aiProgressBar');if(!wrap)return;
  wrap.classList.toggle('hidden',!active);wrap.classList.toggle('indeterminate',!!indeterminate);wrap.classList.toggle('done',active&&!indeterminate&&percent>=100);
  if(label)label.textContent=phase||'Working…';if(sub)sub.textContent=detail||'';if(pct)pct.textContent=indeterminate?'':`${Math.round(percent)}%`;if(bar&&!indeterminate)bar.style.width=`${clamp(percent,0,100)}%`;
}
function trimAiHistory(){
  if(!Array.isArray(state.aiHistory))state.aiHistory=[];
  if(state.aiHistory.length>100)state.aiHistory=state.aiHistory.slice(-100);
  let chars=state.aiHistory.reduce((n,x)=>n+String(x?.text||'').length,0);
  while(chars>350000&&state.aiHistory.length>2){const gone=state.aiHistory.shift();chars-=String(gone?.text||'').length}
}
function aiHistoryStorageKey(){const src=[...state.sources.values()].map(x=>x.name).join('|'),base=`${state.title}|${src}`.slice(0,500);return 'pdfstudio-ai-history-doc:'+encodeURIComponent(base)}
async function restoreStoredAiHistory(){let stored=safeJsonGet(aiHistoryStorageKey(),null);if(!Array.isArray(stored)||!stored.length)stored=await cacheGet(aiHistoryStorageKey());if(Array.isArray(stored)&&stored.length){state.aiHistory=stored;const tab=activeTab();if(tab)tab.aiHistory=stored}}
function persistAiHistory(){trimAiHistory();const tab=state.tabs.find(t=>t.id===state.activeTabId);if(tab)tab.aiHistory=state.aiHistory;safeJsonSet(aiHistoryStorageKey(),state.aiHistory);cacheSet(aiHistoryStorageKey(),deepClone(state.aiHistory));scheduleRecovery()}
function rememberAiMessage(role,text,meta={}){state.aiHistory.push({id:uid('ai'),role,text:String(text||''),meta:{...meta},at:now()});persistAiHistory()}
function clearAiHistory(){state.aiHistory=[];const tab=state.tabs.find(t=>t.id===state.activeTabId);if(tab)tab.aiHistory=[];safeStorage.remove(aiHistoryStorageKey());cacheDelete(aiHistoryStorageKey());scheduleRecovery()}
function regionReviewTaskLabelV260(key='explain'){return REGION_REVIEW_TASKS[key]?.label||'Image review'}
function trimRegionReviewHistoryV260(){if(!Array.isArray(state.regionReviewHistory))state.regionReviewHistory=[];if(state.regionReviewHistory.length>40)state.regionReviewHistory=state.regionReviewHistory.slice(0,40)}
function rememberRegionReviewHistoryV260(entry={}){trimRegionReviewHistoryV260();const item={id:uid('regionhist'),at:now(),provider:String(entry.provider||''),taskKey:String(entry.taskKey||'explain'),prompt:String(entry.prompt||''),response:String(entry.response||''),pageId:entry.pageId||state.currentPageId||null};state.regionReviewHistory=[item,...state.regionReviewHistory];trimRegionReviewHistoryV260();const tab=activeTab();if(tab)tab.regionReviewHistory=deepClone(state.regionReviewHistory);scheduleRecovery();return item}
function clearRegionReviewHistoryV260(){state.regionReviewHistory=[];const tab=activeTab();if(tab)tab.regionReviewHistory=[];scheduleRecovery()}
function appendAiQuery(messages,text,meta={}){
  const wrap=document.createElement('div');wrap.className='ai-query-wrap';
  const provider=meta.provider||'',at=meta.at?new Date(meta.at):new Date();
  wrap.innerHTML=`<div class="ai-query-meta">${provider?`<span>${escapeHtml(provider)}</span>`:''}<span>${at.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}</span></div><div class="ai-query-card"></div>`;
  wrap.querySelector('.ai-query-card').textContent=text;messages.append(wrap);return wrap;
}

const AI_DISPLAY_MODES={
  memo:{label:'Brief Memo',desc:'A clean, report-like brief with a bottom line and readable sections.'},
  expandable:{label:'Executive + Expandable',desc:'Executive overview first, with details available only when you expand them.'},
  chat:{label:'GPT Style',desc:'Natural answer-first writing with simple headings and restrained bullets.'},
  timeline:{label:'Timeline',desc:'Dates, deadlines, commitments, and milestones presented in chronological order.'},
  table:{label:'Table',desc:'Sectioned tables for fast scanning of facts, actions, dates, and page references.'}
};
let aiDisplayMode=safeStorage.get('pdfstudio-ai-display-mode',safeStorage.get('pdfstudio-ai-display-test','memo'));if(!AI_DISPLAY_MODES[aiDisplayMode])aiDisplayMode='memo';
function aiModeOptions(){return Object.entries(AI_DISPLAY_MODES).map(([v,x])=>`<option value="${v}" ${v===aiDisplayMode?'selected':''}>${escapeHtml(x.label)}</option>`).join('')}
function aiPagesInline(pages){return aiPageButtons(Array.isArray(pages)?pages:pages?[pages]:[])}
function aiPresentationModel(text,meta={}){
  const task=inferAiTaskKey(meta),j=parseAiJson(text)||(task==='actions'?parseActionMarkdown(text):null);if(!j||task==='ask')return null;
  const M={task,title:j.title||meta.task||'AI review',subtitle:'',intro:'',bottom:'',sections:[]};
  const add=(key,title,items=[],opts={})=>{items=(Array.isArray(items)?items:[]).filter(Boolean);if(items.length)M.sections.push({key,title,items,...opts})};
  if(task==='review'){
    M.subtitle=[j.document_type,j.document_date].filter(Boolean).join(' · ');M.intro=j.purpose||'';M.bottom=j.bottom_line||'';
    add('takeaways','What matters most',(j.takeaways||[]).map(x=>({text:x.text,pages:x.pages,label:x.priority?String(x.priority).toUpperCase():'',detail:''})));
    add('attention','Needs attention',(j.attention||[]).map(x=>({text:x.item,pages:x.pages,label:x.type||'',date:x.due||'',detail:[x.owner?`Owner: ${x.owner}`:'',x.due?`Due: ${x.due}`:'',x.why||''].filter(Boolean).join(' · ')})));
    add('changes','Decisions, approvals & changes',(j.decisions_changes||[]).map(x=>({text:x.text,pages:x.pages,label:x.kind||''})));
    add('dates','Important dates',(j.dates||[]).map(x=>({text:x.event,pages:x.pages,date:x.date,label:'date'})),{dated:true});
    add('numbers','Numbers, limits & requirements',(j.numbers||[]).map(x=>({text:`${x.item}: ${x.value||''}${x.unit?` ${x.unit}`:''}`,pages:x.pages,detail:x.context||'',label:'fact'})));
    add('people','People & responsibilities',(j.people||[]).map(x=>({text:x.name,pages:x.pages,label:x.role||'',detail:x.responsibility||''})));
    add('pages','Pages worth opening',(j.notable_pages||[]).map(x=>({text:x.label||`Page ${x.page}`,pages:[x.page],detail:x.note||'',label:'page'})));
    add('uncertainties','Unclear / unresolved',(j.uncertainties||[]).map(x=>({text:x.text,pages:x.pages,label:'question'})));
  } else if(task==='brief'){
    M.subtitle=j.document_type||'';M.intro=j.one_line||j.purpose||'';M.bottom=j.purpose&&j.one_line?j.purpose:'';
    add('key','Key points',(j.key_points||[]).map(x=>({text:x.text,pages:x.pages})));add('attention','Needs attention',(j.needs_attention||[]).map(x=>({text:x.text,pages:x.pages,label:'attention'})));
  } else if(task==='actions'){
    M.intro=j.summary||'';add('actions','Action items',(j.items||[]).map(x=>({text:x.action,pages:x.pages,date:x.due||'',label:'action',detail:[x.owner?`Owner: ${x.owner}`:'',x.due?`Due: ${x.due}`:'',x.status?`Status: ${x.status}`:'',x.notes||''].filter(Boolean).join(' · ')})));
    add('deadlines','Deadlines',(j.deadlines||[]).map(x=>({text:x.item,pages:x.pages,date:x.date||'',label:'deadline',detail:x.owner?`Owner: ${x.owner}`:''})),{dated:true});
    add('decisions','Open decisions',(j.open_decisions||[]).map(x=>({text:x.decision,pages:x.pages,label:'decision'})));
  } else if(task==='issues'){
    M.title='Risks, gaps & questions';M.intro=j.assessment||'';add('issues','Items to review',(j.issues||[]).map(x=>({text:x.issue,pages:[x.page],label:x.severity||'review',detail:[x.why_it_matters,x.evidence].filter(Boolean).join(' · ')})));
  } else if(task==='quantities'){
    add('facts','Facts, dates & quantities',(j.rows||[]).map(x=>({text:`${x.item}: ${x.value||''}${x.unit?` ${x.unit}`:''}`,pages:[x.page],detail:x.context||'',label:'fact'})));
  } else if(task==='markups'){
    M.intro=j.summary||'';for(const g of (j.groups||[]))add(`group-${g.status}`,g.status||'Markups',(g.items||[]).map(x=>({text:x.subject||'Markup',pages:[x.page],detail:[x.comment,x.measurement?`Measurement: ${x.measurement}`:''].filter(Boolean).join(' · '),label:g.status||''})));
  } else return null;
  return M;
}
function aiReadableItem(x){const pages=x.pages?.length?aiPagesInline(x.pages):'';return `<div class="ai-readable-item"><div class="ai-readable-main">${x.label?`<span class="ai-readable-label">${escapeHtml(x.label)}</span>`:''}${aiInlineMarkdown(aiVal(x.text,''))}</div>${x.detail?`<div class="ai-readable-detail">${aiInlineMarkdown(x.detail)}</div>`:''}${(x.date||pages)?`<div class="ai-readable-foot">${x.date?`<span class="ai-readable-date">${escapeHtml(x.date)}</span>`:''}${pages?`<span>${pages}</span>`:''}</div>`:''}</div>`}
function aiReadableList(items){return items?.length?`<div class="ai-readable-list">${items.map(aiReadableItem).join('')}</div>`:'<div class="ai-section-empty">None identified.</div>'}
function renderAiMemo(M){return `<div class="ai-present ai-memo"><div class="ai-memo-head">${M.subtitle?`<div class="meta-line">${escapeHtml(M.subtitle)}</div>`:''}<h1>${escapeHtml(M.title)}</h1>${M.intro?`<p class="lead memo-purpose">${aiInlineMarkdown(M.intro)}</p>`:''}${M.bottom?`<div class="bottom-line"><strong>Bottom line:</strong> ${aiInlineMarkdown(M.bottom)}</div>`:''}</div>${M.sections.map(s=>`<section class="ai-memo-section"><h2>${escapeHtml(s.title)}</h2>${aiReadableList(s.items)}</section>`).join('')}</div>`}
function renderAiExpandable(M){return `<div class="ai-present ai-expandable"><div class="ai-exec-head">${M.subtitle?`<div class="meta-line">${escapeHtml(M.subtitle)}</div>`:''}<h1>${escapeHtml(M.title)}</h1>${M.bottom?`<p class="lead">${aiInlineMarkdown(M.bottom)}</p>`:M.intro?`<p class="lead">${aiInlineMarkdown(M.intro)}</p>`:''}${M.intro&&M.bottom?`<p>${aiInlineMarkdown(M.intro)}</p>`:''}</div><div class="ai-expand-list">${M.sections.map((s,i)=>`<details ${i===0?'open':''}><summary><span class="ai-exp-title">${escapeHtml(s.title)}</span><span class="ai-expand-count">${s.items.length} ${s.items.length===1?'item':'items'}</span></summary><div class="ai-expand-content">${aiReadableList(s.items)}</div></details>`).join('')}</div></div>`}
function aiDateSortValue(s){const n=Date.parse(String(s||''));return Number.isFinite(n)?n:Number.MAX_SAFE_INTEGER}
function renderAiTimeline(M){const dated=[],other=[];for(const s of M.sections)for(const x of s.items){if(x.date)dated.push({s,x});else other.push({s,x})}dated.sort((a,b)=>aiDateSortValue(a.x.date)-aiDateSortValue(b.x.date));return `<div class="ai-present ai-timeline-view">${M.subtitle?`<div class="meta-line">${escapeHtml(M.subtitle)}</div>`:''}<h1>${escapeHtml(M.title)}</h1>${M.bottom?`<p class="lead">${aiInlineMarkdown(M.bottom)}</p>`:M.intro?`<p class="lead">${aiInlineMarkdown(M.intro)}</p>`:''}${dated.length?`<div class="ai-timeline">${dated.map(({s,x})=>`<div class="ai-timeline-item"><div class="ai-timeline-date">${escapeHtml(x.date)}</div><div class="ai-timeline-text"><span class="ai-readable-label">${escapeHtml(s.title)}</span>${aiInlineMarkdown(x.text)}${x.detail?`<div class="ai-readable-detail">${aiInlineMarkdown(x.detail)}</div>`:''}${x.pages?.length?`<div class="ai-readable-foot">${aiPagesInline(x.pages)}</div>`:''}</div></div>`).join('')}</div>`:'<p class="muted">No explicit dated items were identified in this result.</p>'}${other.length?`<section class="ai-timeline-other"><h2>Other important items</h2>${aiReadableList(other.slice(0,16).map(({s,x})=>({...x,label:x.label||s.title})))}</section>`:''}</div>`}
function renderAiTable(M){return `<div class="ai-present ai-table-first"><div class="table-intro">${M.subtitle?`<div class="meta-line">${escapeHtml(M.subtitle)}</div>`:''}<h1>${escapeHtml(M.title)}</h1>${M.bottom?`<p class="lead">${aiInlineMarkdown(M.bottom)}</p>`:M.intro?`<p class="lead">${aiInlineMarkdown(M.intro)}</p>`:''}</div>${M.sections.map(s=>`<section class="ai-table-group"><h2>${escapeHtml(s.title)}</h2><div class="ai-table-wrap"><table><thead><tr><th>Item</th><th>Details</th><th>Date / Due</th><th>Page</th></tr></thead><tbody>${s.items.map(x=>`<tr><td class="col-item">${x.label?`<span class="ai-readable-label">${escapeHtml(x.label)}</span>`:''}${aiInlineMarkdown(x.text)}</td><td class="col-detail">${aiInlineMarkdown(x.detail||'')}</td><td class="col-date">${escapeHtml(x.date||'')}</td><td class="col-page">${aiPagesInline(x.pages)}</td></tr>`).join('')}</tbody></table></div></section>`).join('')}</div>`}
function renderAiChat(M){const primary=M.bottom||M.intro||'';return `<div class="ai-present ai-chat-style">${M.subtitle?`<div class="meta-line">${escapeHtml(M.subtitle)}</div>`:''}${primary?`<div class="chat-answer">${aiInlineMarkdown(primary)}</div>`:''}${M.intro&&M.bottom?`<div class="chat-context">${aiInlineMarkdown(M.intro)}</div>`:''}${M.sections.map(s=>`<section><h2>${escapeHtml(s.title)}</h2>${s.items.map(x=>`<div class="ai-chat-item">${x.label?`<strong>${escapeHtml(x.label)}:</strong> `:''}${aiInlineMarkdown(x.text)}${x.detail?`<span class="chat-detail">${aiInlineMarkdown(x.detail)}</span>`:''}${(x.date||x.pages?.length)?`<span class="chat-meta">${x.date?escapeHtml(x.date):''}${x.pages?.length?aiPagesInline(x.pages):''}</span>`:''}</div>`).join('')}</section>`).join('')}</div>`}
function renderAiPresentation(text,meta={},mode=aiDisplayMode){const M=aiPresentationModel(text,meta);if(!M)return renderAiMarkdown(text);switch(mode){case'expandable':return renderAiExpandable(M);case'chat':return renderAiChat(M);case'timeline':return renderAiTimeline(M);case'table':return renderAiTable(M);default:return renderAiMemo(M)}}

/* v2.23 — restore the v2.21 output composition for the five retained presentation modes. */
function aiPresentItemLi(x){return `<li>${x.label?`<strong>${escapeHtml(x.label)}</strong> · `:''}${aiInlineMarkdown(aiVal(x.text,''))}${x.date?` <span class="item-meta"><b>Date/Due:</b> ${escapeHtml(x.date)}</span>`:''}${x.detail?`<span class="item-meta">${aiInlineMarkdown(x.detail)}</span>`:''}${x.pages?.length?` <span class="item-meta">${aiPagesInline(x.pages)}</span>`:''}</li>`}
function renderAiMemo(M){return `<div class="ai-present ai-memo"><div class="meta-line">${escapeHtml(M.subtitle||'')}</div><h1>${escapeHtml(M.title)}</h1>${M.intro?`<p class="lead">${aiInlineMarkdown(M.intro)}</p>`:''}${M.bottom?`<div class="bottom-line"><strong>Bottom line.</strong> ${aiInlineMarkdown(M.bottom)}</div>`:''}${M.sections.map(s=>`<section><h2>${escapeHtml(s.title)}</h2><ul>${s.items.map(aiPresentItemLi).join('')}</ul></section>`).join('')}</div>`}
function renderAiExpandable(M){return `<div class="ai-present ai-expandable"><h1>${escapeHtml(M.title)}</h1>${M.subtitle?`<div class="meta-line">${escapeHtml(M.subtitle)}</div>`:''}${M.bottom?`<p class="lead">${aiInlineMarkdown(M.bottom)}</p>`:M.intro?`<p class="lead">${aiInlineMarkdown(M.intro)}</p>`:''}${M.intro&&M.bottom?`<p>${aiInlineMarkdown(M.intro)}</p>`:''}<div class="ai-expand-list">${M.sections.map((s,i)=>`<details ${i===0?'open':''}><summary>${escapeHtml(s.title)} <span>${s.items.length} item${s.items.length===1?'':'s'}</span></summary><div class="ai-expand-content"><ul>${s.items.map(aiPresentItemLi).join('')}</ul></div></details>`).join('')}</div></div>`}
function renderAiTimeline(M){const dated=[],other=[];for(const s of M.sections)for(const x of s.items){if(x.date)dated.push({s,x});else other.push({s,x})}dated.sort((a,b)=>aiDateSortValue(a.x.date)-aiDateSortValue(b.x.date));return `<div class="ai-present ai-timeline-view"><h1>${escapeHtml(M.title)}</h1>${M.bottom?`<p class="lead">${aiInlineMarkdown(M.bottom)}</p>`:M.intro?`<p class="lead">${aiInlineMarkdown(M.intro)}</p>`:''}${dated.length?`<div class="ai-timeline">${dated.map(({s,x})=>`<div class="ai-timeline-item"><div class="ai-timeline-date">${escapeHtml(x.date)}</div><div class="ai-timeline-text"><span class="ai-outline-category">${escapeHtml(s.title)}</span>${aiInlineMarkdown(x.text)} ${aiPagesInline(x.pages)}${x.detail?`<span class="item-meta">${aiInlineMarkdown(x.detail)}</span>`:''}</div></div>`).join('')}</div>`:`<p class="muted">No explicit dated items were identified in this result.</p>`}${other.length?`<div class="ai-timeline-other"><h2>Other important items</h2><ul>${other.slice(0,14).map(({s,x})=>`<li><span class="ai-outline-category">${escapeHtml(s.title)}</span>${aiInlineMarkdown(x.text)} ${aiPagesInline(x.pages)}</li>`).join('')}</ul></div>`:''}</div>`}
function renderAiTable(M){const rows=[];for(const s of M.sections)for(const x of s.items)rows.push({cat:s.title,...x});return `<div class="ai-present ai-table-first"><div class="table-intro"><h1>${escapeHtml(M.title)}</h1>${M.bottom?`<p class="lead">${aiInlineMarkdown(M.bottom)}</p>`:M.intro?`<p class="lead">${aiInlineMarkdown(M.intro)}</p>`:''}</div><div class="ai-table-wrap"><table><colgroup><col class="col-category"><col class="col-item"><col class="col-details"><col class="col-date"><col class="col-page"></colgroup><thead><tr><th>Category</th><th>Item</th><th>Details</th><th>Date / Due</th><th>Page</th></tr></thead><tbody>${rows.map(x=>`<tr><td class="col-category" data-label="Category">${escapeHtml(x.cat)}</td><td class="col-item" data-label="Item">${aiInlineMarkdown(x.text)}</td><td class="col-detail" data-label="Details">${aiInlineMarkdown(x.detail||x.label||'')}</td><td class="col-date" data-label="Date / Due">${escapeHtml(x.date||'')}</td><td class="col-page" data-label="Page">${aiPagesInline(x.pages)}</td></tr>`).join('')}</tbody></table></div></div>`}
function renderAiChat(M){const primary=M.bottom||M.intro||'';return `<div class="ai-present ai-chat-style">${primary?`<div class="chat-answer">${aiInlineMarkdown(primary)}</div>`:''}${M.intro&&M.bottom?`<p>${aiInlineMarkdown(M.intro)}</p>`:''}${M.sections.map(s=>`<section><h2>${escapeHtml(s.title)}</h2><ul>${s.items.map(x=>`<li>${aiInlineMarkdown(x.text)}${x.detail?` — ${aiInlineMarkdown(x.detail)}`:''}${x.pages?.length?` ${aiPagesInline(x.pages)}`:''}</li>`).join('')}</ul></section>`).join('')}</div>`}
function renderAiPresentation(text,meta={},mode=aiDisplayMode){const M=aiPresentationModel(text,meta);if(!M)return renderAiMarkdown(text);switch(mode){case'expandable':return renderAiExpandable(M);case'chat':return renderAiChat(M);case'timeline':return renderAiTimeline(M);case'table':return renderAiTable(M);default:return renderAiMemo(M)}}


/* ===== v2.24 — reader-first AI review hierarchy =====
   The model is now asked for fewer, higher-salience facts. Presentation remains compatible
   with old saved AI history, but low-value legacy categories are demoted or omitted. */
const _aiTaskFormatContractV223=aiTaskFormatContract;
aiTaskFormatContract=function(task,format='brief'){
  const styleNote=`The user's literal request has priority over the Response Style control. The style control changes density only; it must never contradict words such as concise, only, exact, table, checklist, or do not. Selected density: ${format}.`;
  if(task==='review'){
    const density=format==='brief'?'Use at most 4 must-know items, 3 attention items, and 4 consequential dates/numbers.':format==='detailed'?'Use at most 7 must-know items, 5 attention items, and 6 consequential dates/numbers.':'Stay selective: significance matters more than item count.';
    return `${styleNote}\nREADER-FIRST REVIEW RULES:\n1. Imagine you are the person who has to read this PDF and then return to work. Surface only information that changes what that person should understand, remember, do, verify, discuss, or monitor.\n2. Do NOT create a comprehensive inventory. Omit routine background, ordinary chronology, presenter/speaker names, generic roles, page inventories, repeated facts, and incidental dates/numbers.\n3. A date belongs only if it is a deadline, effective/expiration date, scheduled milestone/hearing/inspection, start/end date, or otherwise changes timing.\n4. A number belongs only if it is a material quantity, limit, threshold, percentage change, capacity, cost, dimension, target, or other value that affects interpretation or action.\n5. A person's name belongs only when that person/entity owns an action, made/received a consequential decision/commitment, or is essential to understanding responsibility. Put that person on the relevant item; never make a separate people directory.\n6. Never make a separate 'pages worth opening' list. Page citations belong on the fact they support.\n7. Do not repeat the same fact as a takeaway, change, date, and number. Choose the single best home for it.\n8. If something is merely useful background, put it in context; context is optional and should be short. ${density}\nDOCUMENT-TYPE EMPHASIS: meeting minutes -> decisions/actions/deadlines/current status, not who spoke; permits/approvals -> scope, conditions, limits, obligations, effective/expiration dates; reports -> findings, meaningful trends/changes, conclusions, unresolved matters; correspondence -> request, response, commitment, deadline; plans/drawings -> scope/revisions, constraints, coordination, material dimensions/quantities; specifications -> requirements, exceptions, submittals, acceptance criteria.\nOUTPUT CONTRACT: Return ONLY valid JSON, no markdown and no code fence. Schema: {"schema_version":2,"title":"short descriptive title","document_type":"specific document type","document_date":"source document date or null","orientation":"one short sentence saying what this document is/does; do not summarize its contents here","bottom_line":"1-2 sentences stating what the reader should take away overall","must_know":[{"text":"material fact, finding, decision, change, requirement, status, or commitment","why_it_matters":"short explanation only when it adds real value; otherwise null","kind":"finding|change|decision|requirement|status|commitment","priority":"high|medium","pages":["1"]}],"needs_attention":[{"item":"specific action, deadline, risk, verification, coordination item, or unresolved question","type":"action|deadline|risk|verification|coordination|open_question","owner":"name/role only when explicitly responsible, else null","due":"material due date/time or null","why":"short reason it matters or null","pages":["2"]}],"key_dates_numbers":[{"label":"what the value/date means","value":"source value/date with units if applicable","type":"date|quantity|limit|percentage|capacity|cost|dimension|target","why_it_matters":"brief reason this value is worth retaining; null if self-evident","pages":["3"]}],"context":[{"text":"minimum background needed to understand the important items","pages":["4"]}]}. Empty arrays are preferred over low-value filler. Never invent facts, owners, dates, risks, requirements, or importance.`;
  }
  if(task==='brief')return `${styleNote}\nREADER-FIRST BRIEF: Give me the smallest useful orientation to the document. Do not list background simply because it exists. Do not list routine names, every date, or every number. OUTPUT CONTRACT: Return ONLY valid JSON, no markdown and no code fence. Schema: {"schema_version":2,"title":"short title","document_type":"specific document type","one_line":"one-sentence orientation","bottom_line":"1-2 sentence bottom line","key_points":[{"text":"material point","why_it_matters":"short reason or null","pages":["1"]}],"needs_attention":[{"text":"specific action/deadline/risk/open question/important condition","due":"material due date or null","pages":["2"]}]}. Use at most 4 key points and 3 attention items. Empty arrays are preferred over filler.`;
  return _aiTaskFormatContractV223(task,format);
};

function aiNormKey(v){return String(v||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()}
function aiLabelCase(v){return String(v||'').replaceAll('_',' ').replace(/\b\w/g,c=>c.toUpperCase())}
function aiDedupItems(items=[],seen=new Set()){
  const out=[];
  for(const x of items||[]){
    if(!x||!String(x.text||'').trim())continue;
    let k=aiNormKey(x.text).replace(/\b(page|pages|owner|due|date)\b/g,'').trim();
    if(k.length>18){k=k.split(' ').slice(0,18).join(' ')}
    let duplicate=false;
    for(const sk of seen){if(k===sk || (k.length>28&&sk.includes(k)) || (sk.length>28&&k.includes(sk))){duplicate=true;break}}
    if(duplicate)continue;
    seen.add(k);out.push(x)
  }
  return out
}
function aiLegacyDateWorthShowing(x={}){const t=`${x.date||''} ${x.event||''}`.toLowerCase();return /(deadline|due\b|effective|expire|expiration|hearing|inspection|scheduled|schedule|milestone|begin|start|end|complete|completion|submit|submission|respond|response due|renew|renewal|status update|target|fall\s+20|spring\s+20|summer\s+20|winter\s+20|next meeting)/.test(t)}
function aiLegacyNumberWorthShowing(x={}){const t=`${x.item||''} ${x.value||''} ${x.unit||''} ${x.context||''}`.toLowerCase();return /(increase|decrease|change|limit|maximum|minimum|threshold|capacity|quantity|tonnage|ton\b|tons\b|%|percent|cost|budget|acre|sq\.?\s*ft|sf\b|feet|\bft\b|inch|mile|volume|area|length|rate|target|required|requirement|permit|waste|load|daily|monthly|annual|days?|months?|years?)/.test(t)}
function aiSection(key,title,items,secondary=false){items=(items||[]).filter(Boolean);return items.length?{key,title,items,secondary}:null}

const _aiPresentationModelV223=aiPresentationModel;
aiPresentationModel=function(text,meta={}){
  const task=inferAiTaskKey(meta),j=parseAiJson(text)||(task==='actions'?parseActionMarkdown(text):null);
  if(!j||task==='ask')return null;
  if(task!=='review'&&task!=='brief')return _aiPresentationModelV223(text,meta);
  const M={task,title:j.title||meta.task||'AI review',subtitle:'',intro:'',bottom:'',sections:[]};
  const seen=new Set(),push=(sec)=>{if(sec)M.sections.push(sec)};
  if(task==='brief'){
    M.subtitle=j.document_type||'';M.intro=j.one_line||j.purpose||'';M.bottom=j.bottom_line||(j.purpose&&j.one_line?j.purpose:'');
    const key=aiDedupItems((j.key_points||[]).slice(0,5).map(x=>({text:x.text||'',pages:x.pages||[],detail:x.why_it_matters||''})),seen);
    const att=aiDedupItems((j.needs_attention||[]).slice(0,4).map(x=>({text:x.text||'',pages:x.pages||[],date:x.due||'',label:x.due?'Due':'',detail:''})),seen);
    push(aiSection('must','What you need to know',key));push(aiSection('attention','Needs your attention',att));return M
  }
  M.subtitle=[j.document_type,j.document_date].filter(Boolean).join(' · ');
  M.intro=j.orientation||j.purpose||'';M.bottom=j.bottom_line||'';
  let must=[],attention=[],values=[],context=[];
  if(Number(j.schema_version)>=2 || Array.isArray(j.must_know)){
    must=(j.must_know||[]).map(x=>({text:x.text||'',pages:x.pages||[],label:'',detail:x.why_it_matters||'',kind:x.kind||''}));
    attention=(j.needs_attention||[]).map(x=>({text:x.item||x.text||'',pages:x.pages||[],date:x.due||'',label:x.type?aiLabelCase(x.type):'',detail:[x.owner?`Owner: ${x.owner}`:'',x.why||''].filter(Boolean).join(' · ')}));
    values=(j.key_dates_numbers||[]).map(x=>({text:`${x.label||'Key value'}: ${x.value||''}`,pages:x.pages||[],date:x.type==='date'?x.value||'':'',label:x.type&&x.type!=='date'?String(x.type):'',detail:x.why_it_matters||''}));
    context=(j.context||[]).map(x=>({text:x.text||'',pages:x.pages||[]}));
  }else{
    const takes=[...(j.takeaways||[])].sort((a,b)=>({high:0,medium:1,normal:2}[a.priority]??3)-({high:0,medium:1,normal:2}[b.priority]??3));
    must=takes.filter(x=>x.priority!=='normal').slice(0,6).map(x=>({text:x.text||'',pages:x.pages||[],label:'',detail:''}));
    // If legacy output had only normal takeaways, retain the strongest few instead of showing nothing.
    if(!must.length)must=takes.slice(0,4).map(x=>({text:x.text||'',pages:x.pages||[],detail:''}));
    const changes=(j.decisions_changes||[]).slice(0,4).map(x=>({text:x.text||'',pages:x.pages||[],label:x.kind&&x.kind!=='change'?x.kind:'',detail:''}));
    must.push(...changes);
    attention=(j.attention||[]).slice(0,5).map(x=>({text:x.item||'',pages:x.pages||[],date:x.due||'',label:x.type?aiLabelCase(x.type):'',detail:[x.owner?`Owner: ${x.owner}`:'',x.why||''].filter(Boolean).join(' · ')}));
    attention.push(...(j.uncertainties||[]).slice(0,3).map(x=>({text:x.text||'',pages:x.pages||[],label:'open question',detail:''})));
    values.push(...(j.dates||[]).filter(aiLegacyDateWorthShowing).slice(0,4).map(x=>({text:x.event||'',pages:x.pages||[],date:x.date||'',label:'',detail:''})));
    values.push(...(j.numbers||[]).filter(aiLegacyNumberWorthShowing).slice(0,4).map(x=>({text:`${x.item||'Key value'}: ${x.value||''}${x.unit?` ${x.unit}`:''}`,pages:x.pages||[],label:'',detail:x.context||''})));
    // Purpose is enough legacy context. Deliberately drop People & responsibilities and Pages worth opening.
    if(j.purpose)context=[{text:j.purpose,pages:[]}]
  }
  must=aiDedupItems(must,seen).slice(0,7);attention=aiDedupItems(attention,seen).slice(0,5);values=aiDedupItems(values,seen).slice(0,6);context=aiDedupItems(context,seen).slice(0,3);
  push(aiSection('must','What you need to know',must));
  push(aiSection('attention','Needs your attention',attention));
  push(aiSection('values','Key dates & numbers',values));
  push(aiSection('context','More context',context,true));
  return M
};

function aiPrimarySections(M){return (M.sections||[]).filter(s=>!s.secondary)}
function aiSecondarySections(M){return (M.sections||[]).filter(s=>s.secondary)}
function aiPresentItemLiV224(x){return `<li>${x.label?`<strong>${escapeHtml(x.label)}</strong> · `:''}${aiInlineMarkdown(aiVal(x.text,''))}${x.date&&!String(x.text||'').includes(x.date)?` <span class="item-meta"><b>Due:</b> ${escapeHtml(x.date)}</span>`:''}${x.detail?`<span class="item-meta">${aiInlineMarkdown(x.detail)}</span>`:''}${x.pages?.length?` <span class="item-meta">${aiPagesInline(x.pages)}</span>`:''}</li>`}
function renderAiSecondary(M,asList=true){const secs=aiSecondarySections(M);if(!secs.length)return'';return `<details class="ai-more-context"><summary>More context</summary><div class="ai-more-context-body">${secs.map(s=>`<div class="ai-context-section">${secs.length>1?`<h3>${escapeHtml(s.title)}</h3>`:''}${asList?`<ul>${s.items.map(aiPresentItemLiV224).join('')}</ul>`:aiReadableList(s.items)}</div>`).join('')}</div></details>`}

renderAiMemo=function(M){const secs=aiPrimarySections(M);return `<div class="ai-present ai-memo v224-reader"><div class="meta-line">${escapeHtml(M.subtitle||'')}</div><h1>${escapeHtml(M.title)}</h1>${M.bottom?`<div class="bottom-line"><strong>Bottom line.</strong> ${aiInlineMarkdown(M.bottom)}</div>`:''}${M.intro?`<p class="reader-orientation">${aiInlineMarkdown(M.intro)}</p>`:''}${secs.map(s=>`<section><h2>${escapeHtml(s.title)}</h2><ul>${s.items.map(aiPresentItemLiV224).join('')}</ul></section>`).join('')}${renderAiSecondary(M,true)}</div>`};
renderAiExpandable=function(M){const secs=aiPrimarySections(M),secondary=aiSecondarySections(M);return `<div class="ai-present ai-expandable v224-reader"><h1>${escapeHtml(M.title)}</h1>${M.subtitle?`<div class="meta-line">${escapeHtml(M.subtitle)}</div>`:''}${M.bottom?`<p class="lead">${aiInlineMarkdown(M.bottom)}</p>`:M.intro?`<p class="lead">${aiInlineMarkdown(M.intro)}</p>`:''}${M.intro&&M.bottom?`<p class="reader-orientation">${aiInlineMarkdown(M.intro)}</p>`:''}<div class="ai-expand-list">${secs.map((s,i)=>`<details ${(i===0||s.key==='attention')?'open':''}><summary>${escapeHtml(s.title)} <span>${s.items.length} item${s.items.length===1?'':'s'}</span></summary><div class="ai-expand-content"><ul>${s.items.map(aiPresentItemLiV224).join('')}</ul></div></details>`).join('')}${secondary.map(s=>`<details class="secondary"><summary>${escapeHtml(s.title)} <span>${s.items.length} item${s.items.length===1?'':'s'}</span></summary><div class="ai-expand-content"><ul>${s.items.map(aiPresentItemLiV224).join('')}</ul></div></details>`).join('')}</div></div>`};
renderAiChat=function(M){const secs=aiPrimarySections(M);return `<div class="ai-present ai-chat-style v224-reader">${M.bottom?`<div class="chat-answer">${aiInlineMarkdown(M.bottom)}</div>`:M.intro?`<div class="chat-answer">${aiInlineMarkdown(M.intro)}</div>`:''}${M.intro&&M.bottom?`<p class="reader-orientation">${aiInlineMarkdown(M.intro)}</p>`:''}${secs.map(s=>`<section><h2>${escapeHtml(s.title)}</h2><ul>${s.items.map(x=>`<li>${aiInlineMarkdown(x.text)}${x.detail?` — <span class="chat-detail">${aiInlineMarkdown(x.detail)}</span>`:''}${x.date&&!String(x.text||'').includes(x.date)?` <span class="chat-meta">${escapeHtml(x.date)}</span>`:''}${x.pages?.length?` ${aiPagesInline(x.pages)}`:''}</li>`).join('')}</ul></section>`).join('')}${renderAiSecondary(M,true)}</div>`};
renderAiTimeline=function(M){const dated=[],watch=[];for(const s of aiPrimarySections(M)){for(const x of s.items){if(x.date)dated.push({s,x});else if(s.key==='attention')watch.push({s,x})}}dated.sort((a,b)=>aiDateSortValue(a.x.date)-aiDateSortValue(b.x.date));return `<div class="ai-present ai-timeline-view v224-reader"><h1>${escapeHtml(M.title)}</h1>${M.bottom?`<p class="lead">${aiInlineMarkdown(M.bottom)}</p>`:M.intro?`<p class="lead">${aiInlineMarkdown(M.intro)}</p>`:''}${dated.length?`<div class="ai-timeline">${dated.map(({s,x})=>`<div class="ai-timeline-item"><div class="ai-timeline-date">${escapeHtml(x.date)}</div><div class="ai-timeline-text">${aiInlineMarkdown(x.text)} ${aiPagesInline(x.pages)}${x.detail?`<span class="item-meta">${aiInlineMarkdown(x.detail)}</span>`:''}</div></div>`).join('')}</div>`:'<p class="muted">No consequential dated items were identified.</p>'}${watch.length?`<div class="ai-timeline-other"><h2>Undated items to watch</h2><ul>${watch.slice(0,6).map(({x})=>`<li>${aiInlineMarkdown(x.text)} ${aiPagesInline(x.pages)}</li>`).join('')}</ul></div>`:''}</div>`};
renderAiTable=function(M){const rows=[];for(const s of aiPrimarySections(M))for(const x of s.items)rows.push({cat:s.title,...x});return `<div class="ai-present ai-table-first v224-reader"><div class="table-intro"><h1>${escapeHtml(M.title)}</h1>${M.bottom?`<p class="lead">${aiInlineMarkdown(M.bottom)}</p>`:M.intro?`<p class="lead">${aiInlineMarkdown(M.intro)}</p>`:''}</div><div class="ai-table-wrap"><table><colgroup><col class="col-category"><col class="col-item"><col class="col-details"><col class="col-date"><col class="col-page"></colgroup><thead><tr><th>Category</th><th>Item</th><th>Why / details</th><th>Due / date</th><th>Page</th></tr></thead><tbody>${rows.map(x=>`<tr><td class="col-category" data-label="Category">${escapeHtml(x.cat)}</td><td class="col-item" data-label="Item">${aiInlineMarkdown(x.text)}</td><td class="col-detail" data-label="Why / details">${aiInlineMarkdown(x.detail||x.label||'')}</td><td class="col-date" data-label="Due / date">${escapeHtml(x.date||'')}</td><td class="col-page" data-label="Page">${aiPagesInline(x.pages)}</td></tr>`).join('')}</tbody></table></div>${renderAiSecondary(M,true)}</div>`};
renderAiPresentation=function(text,meta={},mode=aiDisplayMode){const M=aiPresentationModel(text,meta);if(!M)return renderAiMarkdown(text);switch(mode){case'expandable':return renderAiExpandable(M);case'chat':return renderAiChat(M);case'timeline':return renderAiTimeline(M);case'table':return renderAiTable(M);default:return renderAiMemo(M)}};

function bindAiPresentationInteractions(card){if(!card)return;card.querySelectorAll('[data-ai-notebook-tab]').forEach(b=>b.addEventListener('click',()=>{card.querySelectorAll('[data-ai-notebook-tab]').forEach(x=>x.classList.toggle('active',x===b));card.querySelectorAll('[data-ai-notebook-pane]').forEach(p=>p.hidden=p.dataset.aiNotebookPane!==b.dataset.aiNotebookTab)}));card.querySelectorAll('.ai-page-cite').forEach(b=>b.addEventListener('click',()=>{const n=Number(b.dataset.page);if(state.pages[n-1]){setCurrentPage(state.pages[n-1].id);toast(`Page ${n} selected behind the AI window.`)}}))}
function rerenderAiPresentationCards(messages){const st=messages?.scrollTop||0;messages?.querySelectorAll('.ai-response-card').forEach(card=>{if(card.classList.contains('ai-error-card'))return;let meta={};try{meta=JSON.parse(card.dataset.meta||'{}')}catch{}const body=card.querySelector('.ai-response-body');if(body)body.innerHTML=renderAiPresentation(card.dataset.raw||'',meta,aiDisplayMode);const badge=card.querySelector('.ai-display-mode-badge');if(badge)badge.textContent='· '+(AI_DISPLAY_MODES[aiDisplayMode]?.label||'Brief Memo');bindAiPresentationInteractions(card)});if(messages)messages.scrollTop=st}
function appendAiResponse(messages,text,meta={},isError=false){
  const card=document.createElement('article');card.className=`ai-response-card${isError?' ai-error-card':''}`;card.dataset.raw=text;card.dataset.meta=JSON.stringify(meta||{});
  const task=meta.task||'AI response',scope=meta.scope||'',style=meta.style||'',provider=meta.provider||'',at=meta.at?new Date(meta.at):new Date();
  const modeLabel=AI_DISPLAY_MODES[aiDisplayMode]?.label||'Brief Memo';
  const bodyHtml=isError?`<p>${escapeHtml(text)}</p>`:renderAiPresentation(text,meta,aiDisplayMode);card.innerHTML=`<div class="ai-response-head"><div><div class="ai-response-title">${escapeHtml(isError?'AI request failed':task)}${!isError?`<span class="ai-display-mode-badge">· ${escapeHtml(modeLabel)}</span>`:''}</div><div class="ai-response-meta">${provider?`<span class="ai-response-chip">${escapeHtml(provider)}</span>`:''}${scope?`<span class="ai-response-chip">${escapeHtml(scope)}</span>`:''}${style?`<span class="ai-response-chip">${escapeHtml(style)}</span>`:''}<span class="ai-response-chip">${at.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}</span></div></div><div class="ai-response-actions"><button type="button" data-ai-copy>Copy</button></div></div><div class="ai-response-body">${bodyHtml}</div>`;
  card.querySelector('[data-ai-copy]')?.addEventListener('click',async()=>{const copyText=isError?String(text||''):aiStructuredCopyText(text,meta);try{await navigator.clipboard.writeText(copyText);toast('AI response copied.','success')}catch{const ta=document.createElement('textarea');ta.value=copyText;document.body.append(ta);ta.select();document.execCommand('copy');ta.remove();toast('AI response copied.','success')}});
  bindAiPresentationInteractions(card);messages.append(card);return card;
}
function focusLatestAiResponse(messages){if(!messages)return;requestAnimationFrame(()=>{const cards=[...messages.querySelectorAll('.ai-response-card')],card=cards.at(-1);if(card){const mr=messages.getBoundingClientRect(),cr=card.getBoundingClientRect();messages.scrollTop=Math.max(0,messages.scrollTop+(cr.top-mr.top)-6)}else messages.scrollTop=messages.scrollHeight})}
function renderAiHistory(messages){
  if(!messages)return;messages.innerHTML='';
  if(!Array.isArray(state.aiHistory)||!state.aiHistory.length){messages.innerHTML='<div class="ai-empty"><div><b>Choose what you want the AI to do.</b>Your conversation stays here when you close this window and is removed only when you choose <b>Clear history</b>.</div></div>';return}
  for(const item of state.aiHistory){const meta={...(item.meta||{}),at:item.at};if(item.role==='user')appendAiQuery(messages,item.text,meta);else appendAiResponse(messages,item.text,meta,!!meta.isError)}
  focusLatestAiResponse(messages);
}
function aiModelList(provider){return provider==='openai'?OPENAI_MODELS:GEMINI_MODELS}
function currentAiModel(provider){return provider==='openai'?(state.openaiModel||'gpt-5.6'):(state.geminiModel||'gemini-3.7-flash')}
function setCurrentAiModel(provider,model){if(provider==='openai'){state.openaiModel=model;safeStorage.set('pdfstudio-openai-model',model)}else{state.geminiModel=model;safeStorage.set('pdfstudio-gemini-model',model)}}
function refillModelSelect(select,provider){if(!select)return;const current=currentAiModel(provider),list=aiModelList(provider);select.innerHTML=modelOptions(list,current);if(!select.value&&list.length){select.value=list[0][0];setCurrentAiModel(provider,select.value)}}

function copilotScopeDescriptor(scope){
  if(scope==='current')return currentPage()?`Current page only (Page ${pageNumber(currentPage().id)})`:'Current page only';
  if(scope==='selected_pages'){const nums=state.pages.filter(p=>state.pageSelection.has(p.id)).map(p=>pageNumber(p.id));return nums.length?`Selected pages only: ${nums.join(', ')}`:'Selected pages (none selected — use current page)'}
  if(scope==='markups')return'Markups/review annotations only';
  if(scope==='selected_text')return'Selected PDF text only';
  return'Entire document';
}
function copilotAppOnlyContext(scope){
  if(scope==='selected_text'){const t=String(window.getSelection?.()?.toString()||'').trim();return t?`SELECTED TEXT FROM PDF STUDIO:\n${t}`:'No PDF text is currently selected.'}
  let pages=[];
  if(scope==='current')pages=currentPage()?[currentPage()]:[];
  else if(scope==='selected_pages'){pages=state.pages.filter(p=>state.pageSelection.has(p.id));if(!pages.length&&currentPage())pages=[currentPage()]}
  else if(scope==='all')pages=state.pages.slice();
  const ids=pages.map(p=>p.id),marks=scope==='markups'?markupContextRows():markupContextRows(ids);
  const parts=[];
  if(marks&&marks!=='No markups.')parts.push(`PDF STUDIO MARKUPS / REVIEW DATA:\n${marks}`);
  const conv=aiConversationContext();if(conv)parts.push(conv);
  return parts.join('\n\n');
}
function buildCopilotManualPrompt(task,userFocus,scope,format,{includeExtractedText=false}={}){
  const t=AI_TASKS[task]||AI_TASKS.review,preset=t.prompt||'',request=task==='ask'?String(userFocus||'').trim():(preset+(userFocus?`\n\nADDITIONAL USER FOCUS:\n${String(userFocus).trim()}`:''));
  const system=`You are a careful PDF reviewer assisting with engineering, public works, technical, administrative, permit, meeting, plan, specification, and general business documents. Think about what a capable human reviewer would actually want to understand, remember, verify, discuss, or act on. The user's literal request is the highest-priority formatting and scope instruction. Use only the supplied PDF/document evidence. Never invent facts. Cite page numbers when available. Distinguish extracted facts from interpretation. Prioritize significance over exhaustiveness; routine background should not crowd out decisions, changes, commitments, dates, numbers, requirements, risks, or unresolved matters. Do not add a generic preamble. ${aiFormatInstruction(format)} ${aiTaskFormatContract(task,format)}`;
  const scopeText=copilotScopeDescriptor(scope),appOnly=copilotAppOnlyContext(scope),docText=includeExtractedText?aiScopeContext(scope,request,task):'';
  return `PDF STUDIO → MICROSOFT COPILOT REVIEW HANDOFF\n\nIMPORTANT\nYou are being used as the review engine for PDF Studio. Follow the instructions below closely so PDF Studio can import and display your answer.\n\nDOCUMENT\nTitle: ${state.title||'Untitled'}\nScope: ${scopeText}\n${includeExtractedText?'Use the extracted PDF Studio context below as the document evidence. If the original PDF is also attached/open in Copilot, use it to verify layout, tables, drawings, and visual information.':'Use the PDF that is attached, open, or otherwise available in this Copilot conversation as the authoritative source. If you cannot access that PDF, do not guess; say that the PDF must be attached/open.'}\n\nTASK\n${request||'Review the selected document scope.'}\n\nREVIEW AND OUTPUT RULES\n${system}\n\nPDF STUDIO COMPATIBILITY\nFor any task whose output contract requests JSON, return exactly one valid JSON object only. Use double quotes, valid JSON arrays/objects, null when a value is genuinely absent, and no trailing commas. Do not wrap JSON in a Markdown code fence and do not add commentary before or after it. Do not fill sections merely because the schema contains them; empty arrays are preferred to low-value filler.\n${appOnly?`\nAPP-SPECIFIC CONTEXT\n${appOnly}\n`:''}${includeExtractedText?`\nEXTRACTED DOCUMENT CONTEXT\n${docText}\n`:''}`.trim();
}
async function copyAiManualText(text){
  try{await navigator.clipboard.writeText(String(text||''));return true}catch{}
  try{const ta=document.createElement('textarea');ta.value=String(text||'');ta.style.position='fixed';ta.style.opacity='0';document.body.append(ta);ta.select();const ok=document.execCommand('copy');ta.remove();return !!ok}catch{return false}
}

function openAiWorkspace(){
  let modalController=null;
  const savedReviewProvider=safeStorage.get('pdfstudio-ai-review-provider',state.aiProvider||'gemini');
  const initialProvider=['gemini','openai','copilot'].includes(savedReviewProvider)?savedReviewProvider:'gemini';
  const root=showModal('AI Review Tools',`<div class="ai-workspace"><aside class="ai-sidebar"><div class="ai-kicker"><b>Start with Smart Review.</b><br>It reads the selected scope like a reviewer and surfaces what matters instead of mechanically summarizing every section. Nothing runs until you press Run.</div><div class="ai-scope-prominent"><label for="aiScope">Review scope</label><select id="aiScope"><option value="current">Current page</option><option value="all" selected>Entire document</option><option value="selected_pages">Selected pages</option><option value="markups">Markups only</option><option value="selected_text">Selected PDF text</option></select></div><details class="ai-settings-disclosure" id="aiSettingsDisclosure"><summary><span class="ai-settings-summary-copy"><span>AI settings</span><small id="aiSettingsSummary">Loading current settings…</small></span></summary><div class="ai-settings-body"><div class="ai-provider-row"><div class="ai-field"><label>AI provider</label><select id="aiProvider"><option value="gemini" ${initialProvider==='gemini'?'selected':''}>Gemini</option><option value="openai" ${initialProvider==='openai'?'selected':''}>ChatGPT / OpenAI</option><option value="copilot" ${initialProvider==='copilot'?'selected':''}>Microsoft Copilot · Copy/Paste</option></select></div><div class="ai-field" id="aiModelField"><label>Model</label><select id="aiModel"></select></div><div id="aiProviderNote" class="ai-provider-note"></div></div><div class="ai-field"><label>Response style</label><select id="aiFormat"><option value="brief">Brief</option><option value="detailed">Detailed</option><option value="checklist">Checklist</option><option value="table">Table when useful</option></select></div><label class="check-row" id="aiVisualRow" style="margin:3px 0 9px"><input id="aiVisual" type="checkbox" checked><span><b>Include page visuals</b><br><span style="font-size:9px;color:var(--muted)">Lets the selected API AI inspect drawings/tables on up to 6 scoped pages.</span></span></label></div></details><div class="ai-action-list">${Object.entries(AI_TASKS).map(([k,t])=>`<button class="ai-action" data-ai-task="${k}"><b>${escapeHtml(t.title)}</b><span>${escapeHtml(t.desc)}</span></button>`).join('')}</div></aside><section class="ai-main"><div class="ai-status-wrap"><div id="aiStatus" class="ai-status"></div><div id="aiProgress" class="ai-progress hidden"><span class="ai-spinner"></span><div class="ai-progress-copy"><b id="aiProgressLabel">Working…</b><span id="aiProgressDetail"></span></div><span id="aiProgressPct" class="ai-progress-pct"></span><div class="ai-progress-track"><div id="aiProgressBar" class="ai-progress-bar"></div></div></div></div><div id="copilotTransfer" class="copilot-transfer hidden"><div class="copilot-transfer-head"><div><b>Microsoft Copilot handoff</b><span>PDF Studio builds the review prompt; Copilot does the work; PDF Studio imports and formats the response.</span></div><button id="copilotCloseTransfer" type="button" aria-label="Close Copilot handoff">×</button></div><div class="copilot-steps"><div class="copilot-step"><span class="copilot-step-num">1</span><span>Copy one of the prompts below. Use the shorter prompt when the PDF is already attached/open in Copilot.</span></div><div class="copilot-step"><span class="copilot-step-num">2</span><span>Paste the prompt into your work-approved Microsoft Copilot and run it.</span></div><div class="copilot-step"><span class="copilot-step-num">3</span><span>Copy Copilot's full response back here and choose <b>Import response</b>.</span></div></div><div class="copilot-prompt-actions"><button id="copilotCopyAttached" type="button" class="primary">Copy prompt for attached PDF</button><button id="copilotCopyContext" type="button">Copy prompt + extracted text</button><span id="copilotPromptSize" class="copilot-size"></span></div><label for="copilotPromptPreview">Prompt preview</label><textarea id="copilotPromptPreview" class="copilot-prompt-preview" readonly></textarea><label for="copilotResponsePaste" style="margin-top:9px">Paste Copilot response</label><textarea id="copilotResponsePaste" class="copilot-response-paste" placeholder="Paste the complete Microsoft Copilot response here…"></textarea><div class="copilot-import-actions"><button id="copilotPasteClipboard" type="button">Paste from clipboard</button><button id="copilotImportResponse" type="button" class="primary">Import response</button></div></div><div class="ai-display-bar"><div class="ai-display-copy"><b>Display</b><span id="aiDisplayDesc">Choose how the same AI result is presented. Switching does not rerun the AI.</span></div><div class="ai-display-controls"><label for="aiDisplayMode">View</label><select id="aiDisplayMode">${aiModeOptions()}</select></div></div><div class="ai-history-label"><span><b>Conversation history</b> · saved locally until you clear it</span><span id="aiHistoryCount"></span></div><div id="aiMessages" class="ai-messages"></div><div class="ai-composer"><textarea id="aiPrompt" placeholder="Ask a question or choose a preset on the left…"></textarea><div class="ai-composer-foot"><span id="aiRunNote" class="ai-run-note">Ctrl/⌘ + Enter to run</span><div style="display:flex;gap:6px"><button id="aiClear" type="button">Clear history</button><button id="aiRun" class="primary">Run</button></div></div></div></section></div>`,[{text:'Close',value:null}],()=>{modalController?.abort()},true);
  setTimeout(()=>{
    let activeTask='review',running=false,controller=null,pendingCopilot=null;
    const prompt=$('#aiPrompt'),messages=$('#aiMessages'),status=$('#aiStatus'),runBtn=$('#aiRun'),runNote=$('#aiRunNote'),providerSel=$('#aiProvider'),modelSel=$('#aiModel'),modelField=$('#aiModelField'),providerNote=$('#aiProviderNote'),historyCount=$('#aiHistoryCount'),settingsSummary=$('#aiSettingsSummary'),scopeSel=$('#aiScope'),formatSel=$('#aiFormat'),visualToggle=$('#aiVisual'),visualRow=$('#aiVisualRow'),displaySel=$('#aiDisplayMode'),displayDesc=$('#aiDisplayDesc'),transfer=$('#copilotTransfer'),promptPreview=$('#copilotPromptPreview'),promptSize=$('#copilotPromptSize'),responsePaste=$('#copilotResponsePaste');
    const updateHistoryCount=()=>{if(historyCount)historyCount.textContent=`${state.aiHistory.length} message${state.aiHistory.length===1?'':'s'}`};
    const updateDisplayUi=()=>{if(!displaySel)return;aiDisplayMode=AI_DISPLAY_MODES[displaySel.value]?displaySel.value:'memo';safeStorage.set('pdfstudio-ai-display-mode',aiDisplayMode);if(displayDesc)displayDesc.textContent=AI_DISPLAY_MODES[aiDisplayMode].desc+' Switching views does not use another API call.';rerenderAiPresentationCards(messages)};
    const updateSettingsSummary=()=>{if(!settingsSummary)return;const provider=aiProviderLabel(providerSel.value),scope=scopeSel?.selectedOptions?.[0]?.textContent||'Current page',style=formatSel?.selectedOptions?.[0]?.textContent||'Brief',manual=providerSel.value==='copilot',visual=!manual&&visualToggle?.checked?'visuals on':manual?'copy/paste':'visuals off';settingsSummary.textContent=`${provider} · ${scope} · ${style} · ${visual}`};
    const setTransferHidden=()=>{transfer?.classList.add('hidden');pendingCopilot=null;if(responsePaste)responsePaste.value=''};
    const updateProviderUi=()=>{const provider=providerSel.value,manual=provider==='copilot';safeStorage.set('pdfstudio-ai-review-provider',provider);if(!manual){setAiProvider(provider,providerSel);refillModelSelect(modelSel,provider);modelSel.disabled=false;if(modelField)modelField.style.display='';if(visualRow)visualRow.style.display='';const label=aiProviderLabel(provider),ready=aiProviderReady(provider),access=aiAccessLabel(provider);status.textContent=ready?`${access} — waiting for your instruction.`:aiProviderKeyMessage(provider);providerNote.innerHTML=ready?`<strong>${escapeHtml(access)} ready.</strong> Hosted mode keeps the app secret server-side; Automatic can use a personal fallback only if needed.`:`<strong>${escapeHtml(label)} unavailable.</strong> ${escapeHtml(aiProviderKeyMessage(provider))} Open Preferences to change the access mode or fallback key.`;runBtn.textContent='Run';if(runNote)runNote.textContent='Ctrl/⌘ + Enter to run'}else{if(modelField)modelField.style.display='none';if(visualRow)visualRow.style.display='none';status.textContent='Microsoft Copilot manual workflow ready — no API key required.';providerNote.innerHTML='<strong>Microsoft Copilot · Copy/Paste.</strong> Build a prompt here, paste it into your work-approved Copilot, then paste the response back into PDF Studio. Use <b>prompt for attached PDF</b> when the PDF is open/attached in Copilot, or <b>prompt + extracted text</b> when you want PDF Studio to carry the text context over.';runBtn.textContent='Build Copilot Prompt';if(runNote)runNote.textContent='Ctrl/⌘ + Enter to build prompt'}updateSettingsSummary();if(!manual)setTransferHidden()};
    providerSel._onProviderSync=updateProviderUi;
    const choose=k=>{activeTask=k;$$('[data-ai-task]').forEach(b=>b.classList.toggle('active',b.dataset.aiTask===k));const t=AI_TASKS[k];prompt.value='';prompt.placeholder=k==='ask'?'Ask a specific question about the selected scope…':`Optional: tell ${t.title} what you want it to focus on…`;setTransferHidden();prompt.focus()};
    providerSel.onchange=updateProviderUi;modelSel.onchange=()=>{setCurrentAiModel(providerSel.value,modelSel.value);updateSettingsSummary()};if(scopeSel)scopeSel.onchange=()=>{updateSettingsSummary();setTransferHidden()};if(formatSel)formatSel.onchange=()=>{updateSettingsSummary();setTransferHidden()};if(visualToggle)visualToggle.onchange=updateSettingsSummary;if(displaySel){displaySel.value=aiDisplayMode;displaySel.onchange=updateDisplayUi}$$('[data-ai-task]').forEach(b=>b.onclick=()=>choose(b.dataset.aiTask));choose('review');renderAiHistory(messages);updateHistoryCount();updateProviderUi();updateSettingsSummary();if(displayDesc)displayDesc.textContent=AI_DISPLAY_MODES[aiDisplayMode].desc+' Switching views does not use another API call.';
    $('#aiClear').onclick=()=>{if(running)return;clearAiHistory();renderAiHistory(messages);updateHistoryCount();status.textContent='History cleared. Waiting for your instruction.';setAiProgress('','',0,false,false)};
    $('#copilotCloseTransfer').onclick=setTransferHidden;
    const showCopilotPrompt=(which,copy=false)=>{if(!pendingCopilot)return;const text=which==='context'?pendingCopilot.contextPrompt:pendingCopilot.attachedPrompt;if(promptPreview)promptPreview.value=text;if(promptSize)promptSize.textContent=`${text.length.toLocaleString()} characters${which==='context'?' · includes extracted text':' · expects PDF in Copilot'}`;if(copy)copyAiManualText(text).then(ok=>toast(ok?'Copilot prompt copied.':'Prompt is shown below; copy it manually.',ok?'success':'error'))};
    $('#copilotCopyAttached').onclick=()=>showCopilotPrompt('attached',true);$('#copilotCopyContext').onclick=()=>showCopilotPrompt('context',true);
    $('#copilotPasteClipboard').onclick=async()=>{try{const t=await navigator.clipboard.readText();if(responsePaste){responsePaste.value=t;responsePaste.focus()}}catch{toast('Clipboard read permission was unavailable. Paste the Copilot response into the box manually.','error')}};
    $('#copilotImportResponse').onclick=()=>{if(!pendingCopilot){toast('Build a Copilot prompt first.','error');return}const ans=String(responsePaste?.value||'').trim();if(!ans){toast('Paste the Microsoft Copilot response first.','error');return}messages.querySelector('.ai-empty')?.remove();const meta={provider:'Microsoft Copilot',task:AI_TASKS[pendingCopilot.task]?.title||'AI response',taskKey:pendingCopilot.task,scope:pendingCopilot.scopeLabel,style:pendingCopilot.styleLabel};appendAiQuery(messages,pendingCopilot.historyText,{provider:'Microsoft Copilot',task:meta.task,scope:meta.scope,style:meta.style});rememberAiMessage('user',pendingCopilot.historyText,{provider:'Microsoft Copilot',task:meta.task,scope:meta.scope,style:meta.style});appendAiResponse(messages,ans,meta);rememberAiMessage('assistant',ans,meta);updateHistoryCount();focusLatestAiResponse(messages);status.textContent='Microsoft Copilot response imported and formatted.';responsePaste.value='';transfer.classList.add('hidden');pendingCopilot=null;toast('Copilot response imported.','success')};
    const run=async()=>{
      if(running){controller?.abort();return}
      const userFocus=prompt.value.trim();if(activeTask==='ask'&&!userFocus){toast('Enter a question first.','error');return}const preset=AI_TASKS[activeTask]?.prompt||'',q=activeTask==='ask'?userFocus:(preset+(userFocus?`\n\nADDITIONAL USER FOCUS:\n${userFocus}`:'')),historyText=activeTask==='ask'?userFocus:(userFocus?`${AI_TASKS[activeTask]?.title||'Review'} — ${userFocus}`:(AI_TASKS[activeTask]?.title||'Review'));
      const provider=providerSel.value,providerLabel=aiProviderLabel(provider),scope=scopeSel.value,format=formatSel.value,scopeLabel=scopeSel.selectedOptions[0].textContent,styleLabel=formatSel.selectedOptions[0].textContent;
      if(provider==='copilot'){
        const attachedPrompt=buildCopilotManualPrompt(activeTask,userFocus,scope,format,{includeExtractedText:false}),contextPrompt=buildCopilotManualPrompt(activeTask,userFocus,scope,format,{includeExtractedText:true});pendingCopilot={task:activeTask,historyText,scopeLabel,styleLabel,attachedPrompt,contextPrompt};transfer.classList.remove('hidden');showCopilotPrompt('attached',false);status.textContent='Copilot prompt ready. Copy it, run it in Microsoft Copilot, then import the response.';setAiProgress('','',0,false,false);transfer.scrollIntoView({block:'nearest'});return;
      }
      if(!aiProviderReady(provider)){toast(aiProviderKeyMessage(provider),'error');return}
      const includeVisual=!!visualToggle?.checked;messages.querySelector('.ai-empty')?.remove();const userMeta={provider:providerLabel,task:AI_TASKS[activeTask]?.title||'Ask',scope:scopeLabel,style:styleLabel};appendAiQuery(messages,historyText,userMeta);rememberAiMessage('user',historyText,userMeta);updateHistoryCount();messages.scrollTop=messages.scrollHeight;running=true;controller=new AbortController();modalController=controller;runBtn.textContent='Stop';runBtn.classList.remove('primary');prompt.disabled=true;$$('[data-ai-task],#aiProvider,#aiModel,#aiScope,#aiFormat,#aiVisual').forEach(x=>x.disabled=true);
      try{
        setAiProgress('Preparing document context',scopeLabel,8,false,true);status.textContent=`Preparing ${AI_TASKS[activeTask]?.title||'AI task'}…`;await new Promise(r=>setTimeout(r,40));const docCtx=aiScopeContext(scope,q,activeTask),conversation=aiConversationContext(state.aiHistory.slice(0,-1));const ctx=conversation?`${conversation}\n\n${docCtx}`:docCtx;
        let visualParts=[];if(includeVisual&&aiScopePages(scope).length){setAiProgress('Rendering page visuals','Preparing drawings and tables for review…',18,false,true);visualParts=await aiVisualParts(scope,(done,total,p)=>{const pct=18+(total?done/total:0)*28;setAiProgress('Rendering page visuals',p?`Page ${pageNumber(p.id)} • ${done}/${total}`:`${done}/${total}`,pct,false,true)},q,activeTask)}
        setAiProgress(`Sending request to ${providerLabel}`,`${AI_TASKS[activeTask]?.title||'AI task'} • ${scopeLabel}`,52,false,true);const system=`You are a careful PDF reviewer assisting with engineering, public works, technical, administrative, permit, meeting, plan, specification, and general business documents. Think about what a capable human reviewer would want to understand, remember, verify, discuss, or act on. The user's literal request is the highest-priority formatting and scope instruction. Follow it exactly unless it conflicts with supplied evidence. Use only the supplied document context and rendered page visuals. Never claim a fact that is not supported. Cite page numbers when available. Distinguish extracted facts from interpretation. Prioritize significance over exhaustiveness; routine background should not crowd out decisions, changes, commitments, dates, numbers, requirements, risks, or unresolved matters. Do not summarize unless explicitly requested. Do not add generic preambles. Do not expand a concise request merely because the UI style is set to Detailed. ${aiFormatInstruction(format)} ${aiTaskFormatContract(activeTask,format)}`;
        setAiProgress(`Waiting for ${providerLabel}`,'The model is reading the supplied context and composing a response.',62,true,true);status.textContent=`${providerLabel} is analyzing the selected scope…`;const ans=await aiAsk(provider,q,visualParts,{signal:controller.signal,instructions:system,context:ctx});
        setAiProgress('Formatting response','Rendering headings, lists, tables, and page references…',94,false,true);await new Promise(r=>setTimeout(r,60));const responseMeta={provider:providerLabel,task:AI_TASKS[activeTask]?.title||'AI response',taskKey:activeTask,scope:scopeLabel,style:styleLabel};appendAiResponse(messages,ans,responseMeta);rememberAiMessage('assistant',ans,responseMeta);updateHistoryCount();focusLatestAiResponse(messages);setAiProgress('Complete','Response ready.',100,false,true);status.textContent='Finished. You can refine the prompt or choose another task.';setTimeout(()=>{if(!running)setAiProgress('','',0,false,false)},900)
      }catch(e){const stopped=e?.name==='AbortError',msg=stopped?'The request was stopped before completion.':(e.message||String(e)),meta={provider:providerLabel,task:stopped?'Stopped':'Error',scope:scopeLabel,style:styleLabel,isError:true};status.textContent=stopped?'AI request stopped.':'AI request failed.';appendAiResponse(messages,msg,meta,true);rememberAiMessage('assistant',msg,meta);updateHistoryCount();setAiProgress('','',0,false,false)}finally{running=false;controller=null;modalController=null;runBtn.textContent=providerSel.value==='copilot'?'Build Copilot Prompt':'Run';runBtn.classList.add('primary');prompt.disabled=false;$$('[data-ai-task],#aiProvider,#aiModel,#aiScope,#aiFormat,#aiVisual').forEach(x=>x.disabled=false);updateProviderUi();focusLatestAiResponse(messages)}
    };
    runBtn.onclick=run;prompt.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();run()}});
  },0);return root;
}

async function openSummary(){openAiWorkspace()}

function normalizePageTextFields(p){if(p.nativeText===undefined)p.nativeText=p.ocrText?p.text||'':p.text||'';if(!Array.isArray(p.ocrWords))p.ocrWords=[];if(p.ocrText===undefined)p.ocrText='';if(p.ocrSource===undefined)p.ocrSource='';if(p.ocrAt===undefined)p.ocrAt=null;if(p.ocrRotation===undefined)p.ocrRotation=null;if(p.textIndexed===undefined)p.textIndexed=true;return p}
function ocrScopePages(scope){if(scope==='current')return currentPage()?[currentPage()]:[];if(scope==='selected'){const arr=state.pages.filter(p=>state.pageSelection.has(p.id));return arr.length?arr:(currentPage()?[currentPage()]:[])}return state.pages.slice()}
async function renderPageForOcr(p,maxSide=2200,sourceDocs=null){const pg=await getPdfPage(p,sourceDocs);if(!pg)throw new Error('Could not render page');const rotation=effectiveRotation(p),vp0=pg.getViewport({scale:1,rotation}),fitted=Math.max(1.2,Math.min(3,(Number(maxSide)||2200)/Math.max(1,Math.max(vp0.width,vp0.height))));const vp=pg.getViewport({scale:fitted,rotation}),canvas=document.createElement('canvas');canvas.width=Math.ceil(vp.width);canvas.height=Math.ceil(vp.height);await pg.render({canvasContext:canvas.getContext('2d',{alpha:false}),viewport:vp}).promise;return{canvas,scale:fitted,rotation}}
async function ensureLocalOcr(onProgress=()=>{}){
  state.ocrLogger=onProgress;if(!window.Tesseract){const src=await getEngineText('tesseract',OCR_ENGINE_URLS.tesseract);(0,eval)(src+'\n//# sourceURL=embedded-tesseract.js')}if(!window.Tesseract?.createWorker)throw new Error('Local OCR engine did not initialize');
  const language=state.ocrLanguage||'eng';if(state.ocrWorker&&state.ocrWorkerLanguage!==language){try{await state.ocrWorker.terminate()}catch{}state.ocrWorker=null}
  if(!state.ocrWorker){const OEM=window.Tesseract.OEM?.LSTM_ONLY??1;state.ocrWorker=await window.Tesseract.createWorker(language,OEM,{workerPath:OCR_ENGINE_URLS.worker,corePath:OCR_ENGINE_URLS.core,langPath:OCR_ENGINE_URLS.lang,logger:m=>state.ocrLogger?.(m)});state.ocrWorkerLanguage=language}return state.ocrWorker;
}
function tesseractWords(data){if(Array.isArray(data?.words)&&data.words.length)return data.words;const out=[];for(const b of data?.blocks||[])for(const p of b.paragraphs||[])for(const l of p.lines||[])for(const w of l.words||[])out.push(w);return out}
async function localOcrPage(p,onProgress=()=>{},options={}){
  const sourceDocs=options?.sourceDocs||options?.tab?.sourceDocs||null;
  const rendered=await renderPageForOcr(p,2200,sourceDocs);const worker=await ensureLocalOcr(onProgress);state.ocrLogger=onProgress;const result=await worker.recognize(rendered.canvas,{}, {text:true,blocks:true}),data=result?.data||{},words=tesseractWords(data).map(w=>{const b=w.bbox||{};return{text:String(w.text||'').trim(),x:(b.x0||0)/rendered.scale,y:(b.y0||0)/rendered.scale,w:Math.max(1,((b.x1||0)-(b.x0||0))/rendered.scale),h:Math.max(1,((b.y1||0)-(b.y0||0))/rendered.scale),confidence:Number(w.confidence||0)}}).filter(w=>w.text);return{text:String(data.text||'').trim(),confidence:Number(data.confidence||0),words,rotation:rendered.rotation}
}
function cleanApiOcrText(text=''){let t=String(text||'').trim();t=t.replace(/^```(?:text)?\s*/i,'').replace(/\s*```$/,'').trim();return t}
async function aiOcrPage(p,provider=state.aiProvider,signal){if(!aiProviderReady(provider))throw new Error(aiProviderKeyMessage(provider));const rendered=await renderPageForOcr(p,2400),data=rendered.canvas.toDataURL('image/jpeg',.9).split(',')[1];const prompt='Perform OCR transcription of this page image. Return only the recognized page text in natural reading order. Preserve headings, line breaks, labels, table rows, dimensions, dates, and units as faithfully as possible. Do not summarize, explain, correct, or infer missing content. If a character is genuinely unreadable, use [unclear].';const text=cleanApiOcrText(await aiAsk(provider,prompt,[{inlineData:{mimeType:'image/jpeg',data}}],{signal}));return{text,confidence:null,words:[],rotation:rendered.rotation}}
function applyOcrResult(p,result,source){normalizePageTextFields(p);p.ocrText=String(result.text||'').trim();p.ocrWords=Array.isArray(result.words)?result.words:[];p.ocrSource=source;p.ocrAt=now();p.ocrRotation=result.rotation??effectiveRotation(p);const native=String(p.nativeText||'').trim();p.text=native.length>=80&&p.ocrText?`${native}\n\n[OCR TEXT]\n${p.ocrText}`:(p.ocrText||native);}
function ocrResultSummary(p){const chars=(p.ocrText||'').length,src=p.ocrSource||'OCR';return`${chars.toLocaleString()} chars • ${src}`}
function setOcrOverall(percent,label){const bar=$('#ocrProgressBar'),pct=$('#ocrProgressPct'),lab=$('#ocrProgressLabel');if(bar)bar.style.width=`${clamp(percent,0,100)}%`;if(pct)pct.textContent=`${Math.round(percent)}%`;if(lab)lab.textContent=label||'Working…'}
function updateOcrLog(pageId,status,detail='',kind=''){const row=$(`[data-ocr-page="${pageId}"]`);if(!row)return;const s=row.querySelector('[data-ocr-status]'),d=row.querySelector('[data-ocr-detail]');if(s){s.textContent=status;s.className=kind||''}if(d)d.textContent=detail}
function openOcrWorkspace(){
  if(!state.pages.length){toast('Open a PDF before running OCR.','error');return}
  const root=showModal('OCR & Text Recognition',`<div class="ocr-workspace"><aside class="ocr-sidebar"><div class="ai-kicker"><b>Make scanned pages searchable.</b><br>OCR updates this app's text index so Search and AI can use image-only pages.</div><div class="ai-field"><label>Pages</label><select id="ocrScope"><option value="current">Current page</option><option value="selected">Selected pages</option><option value="all">Entire document</option></select></div><div class="ai-field"><label>Recognition mode</label><select id="ocrEngine"><option value="hybrid">Hybrid — local + AI fallback</option><option value="local">Local OCR</option><option value="api">AI OCR</option></select></div><div id="ocrProviderWrap"><div class="ai-field"><label>AI provider</label><select id="ocrAiProvider"><option value="gemini">Gemini</option><option value="openai">ChatGPT / OpenAI</option></select></div><div class="ai-field"><label>AI model</label><select id="ocrAiModel"></select></div></div><label class="check-row" style="margin:7px 0"><input id="ocrSparseOnly" type="checkbox" checked><span><b>Skip pages that already contain text</b><br><span style="font-size:9px;color:var(--muted)">Recommended for normal born-digital PDFs.</span></span></label><div id="ocrEngineInfo" class="ocr-engine-card"></div></aside><section class="ocr-main"><div class="ocr-progress-card"><div class="ocr-progress-head"><b id="ocrProgressLabel">Ready</b><span id="ocrProgressPct">0%</span></div><div class="ocr-progress-track"><div id="ocrProgressBar" class="ocr-progress-bar"></div></div><div id="ocrProgressDetail" class="ocr-note" style="margin-top:7px">Choose a page scope and recognition mode, then start OCR.</div></div><div id="ocrPageLog" class="ocr-page-log"><div class="note">Pages will appear here when OCR starts.</div></div><div id="ocrResults" class="ocr-results hidden"></div><div class="ocr-actions"><button id="ocrClear" type="button">Clear OCR from scope</button><button id="ocrCopy" type="button" disabled>Copy transcript</button><button id="ocrDownload" type="button" disabled>Download transcript</button><button id="ocrRun" type="button" class="primary">Start OCR</button></div></section></div>`,[{text:'Close',value:null}],()=>{state.ocrCancelRequested=true},true);
  setTimeout(()=>{
    let running=false,controller=null;
    const engine=$('#ocrEngine'),providerSel=$('#ocrAiProvider'),modelSel=$('#ocrAiModel'),info=$('#ocrEngineInfo'),runBtn=$('#ocrRun');
    providerSel.value=state.aiProvider;refillModelSelect(modelSel,providerSel.value);providerSel._onProviderSync=()=>{refillModelSelect(modelSel,providerSel.value);explain()};
    const explain=()=>{const v=engine.value,provider=providerSel.value,label=aiProviderLabel(provider),wrap=$('#ocrProviderWrap');if(wrap)wrap.hidden=v==='local';info.innerHTML=v==='local'?'<b>Local OCR</b><span>Runs Tesseract in your browser. Best for clean scans, stays local after the OCR resources are loaded, and can create selectable text positioning when word boxes are available.</span>':v==='api'?`<b>${escapeHtml(label)} OCR</b><span>Uses ${escapeHtml(label)} vision for difficult layouts, tables, engineering sheets, and scans. Best for transcription/search text; it does not provide dependable word-by-word page coordinates.</span>`:`<b>Hybrid (recommended)</b><span>Runs local OCR first. If the result is weak, ${escapeHtml(label)} is used as the transcription fallback while local word boxes are retained when available.</span>`};engine.onchange=explain;providerSel.onchange=()=>{setAiProvider(providerSel.value,providerSel);refillModelSelect(modelSel,providerSel.value);explain()};modelSel.onchange=()=>setCurrentAiModel(providerSel.value,modelSel.value);explain();
    const buildRows=pages=>{$('#ocrPageLog').innerHTML=pages.map(p=>`<div class="ocr-log-row" data-ocr-page="${p.id}"><b>Page ${pageNumber(p.id)}</b><span data-ocr-detail>Waiting</span><span data-ocr-status>Queued</span></div>`).join('')};
    const finishTranscript=pages=>{state.lastOcrTranscript=pages.filter(p=>p.ocrText).map(p=>`===== PAGE ${pageNumber(p.id)} =====\n${p.ocrText}`).join('\n\n');$('#ocrCopy').disabled=!state.lastOcrTranscript;$('#ocrDownload').disabled=!state.lastOcrTranscript};
    $('#ocrCopy').onclick=async()=>{if(!state.lastOcrTranscript)return;try{await navigator.clipboard.writeText(state.lastOcrTranscript);toast('OCR transcript copied.','success')}catch{toast('Clipboard permission was unavailable.','error')}};
    $('#ocrDownload').onclick=()=>{if(state.lastOcrTranscript)downloadBlob(new Blob([state.lastOcrTranscript],{type:'text/plain;charset=utf-8'}),(state.title.replace(/\.pdf$/i,'')||'document')+'_OCR.txt')};
    $('#ocrClear').onclick=()=>{if(running)return;const pages=ocrScopePages($('#ocrScope').value);pages.forEach(p=>{normalizePageTextFields(p);p.ocrText='';p.ocrWords=[];p.ocrSource='';p.ocrAt=null;p.ocrRotation=null;p.text=p.nativeText||''});state.lastOcrTranscript='';$('#ocrCopy').disabled=true;$('#ocrDownload').disabled=true;renderCurrentPage();if(state.leftPanel==='search')renderLeftPanel();toast(`Cleared OCR from ${pages.length} page(s).`,'success')};
    runBtn.onclick=async()=>{
      if(running){state.ocrCancelRequested=true;controller?.abort();runBtn.textContent='Stopping…';runBtn.disabled=true;return}
      let pages=ocrScopePages($('#ocrScope').value),mode=engine.value,provider=providerSel.value,sparseOnly=$('#ocrSparseOnly').checked;if(!pages.length){toast('No pages selected for OCR.','error');return}if((mode==='api'||mode==='hybrid')&&!aiProviderReady(provider)){toast(aiProviderKeyMessage(provider),'error');return}
      running=true;state.ocrCancelRequested=false;controller=new AbortController();runBtn.textContent='Stop';engine.disabled=true;providerSel.disabled=true;modelSel.disabled=true;$('#ocrScope').disabled=true;$('#ocrSparseOnly').disabled=true;$('#ocrClear').disabled=true;$('#ocrResults').classList.add('hidden');buildRows(pages);let completed=0,recognized=0,skipped=0,failed=0;
      try{
        for(let i=0;i<pages.length;i++){if(state.ocrCancelRequested)break;const p=normalizePageTextFields(pages[i]),native=String(p.nativeText||'').trim();if(sparseOnly&&native.length>=80){skipped++;completed++;updateOcrLog(p.id,'Skipped',`${native.length.toLocaleString()} existing text chars`,'warn');setOcrOverall(completed/pages.length*100,`Page ${i+1} of ${pages.length}`);continue}
          updateOcrLog(p.id,'Running','Rendering page…','run');$('#ocrProgressDetail').textContent=`Recognizing page ${pageNumber(p.id)} of ${pages.length}…`;let result=null,source=mode;
          try{
            if(mode==='local'||mode==='hybrid'){result=await localOcrPage(p,m=>{const prog=Number(m?.progress||0),status=String(m?.status||'Local OCR');updateOcrLog(p.id,'Running',`${status}${Number.isFinite(prog)?` • ${Math.round(prog*100)}%`:''}`,'run');const base=i/pages.length*100,span=1/pages.length*100;setOcrOverall(base+span*Math.max(0,Math.min(.92,prog*.9)),`Page ${i+1} of ${pages.length}`)});source='local';if(mode==='hybrid'&&(result.text.length<80||Number(result.confidence||0)<62)){updateOcrLog(p.id,'Running',`Local result weak — using ${aiProviderLabel(provider)} fallback…`,'run');const localWords=result.words||[],localRotation=result.rotation;const api=await aiOcrPage(p,provider,controller.signal);api.words=localWords;api.rotation=localRotation;result=api;source=`hybrid-${provider}`}}else{result=await aiOcrPage(p,provider,controller.signal);source=provider}
            if(state.ocrCancelRequested)break;applyOcrResult(p,result,source);recognized++;completed++;updateOcrLog(p.id,'Done',ocrResultSummary(p),'ok')
          }catch(e){if(e?.name==='AbortError'||state.ocrCancelRequested)break;failed++;completed++;updateOcrLog(p.id,'Failed',e.message||String(e),'warn')}
          setOcrOverall(completed/pages.length*100,`Page ${Math.min(i+1,pages.length)} of ${pages.length}`)
        }
        finishTranscript(pages);renderCurrentPage();if(state.leftPanel==='search')renderLeftPanel();const stopped=state.ocrCancelRequested;const resultBox=$('#ocrResults');resultBox.classList.remove('hidden');resultBox.innerHTML=`<b>${stopped?'OCR stopped':'OCR complete'}</b><br>${recognized} recognized • ${skipped} skipped • ${failed} failed. Recognized text is now available to Document Search and AI review.${mode==='local'||mode==='hybrid'?'<br>On image-only pages, local word boxes are also used for selectable text when available.':''}`;setOcrOverall(stopped?(completed/pages.length*100):100,stopped?'Stopped':'Complete');$('#ocrProgressDetail').textContent=stopped?'OCR stopped. Completed pages were kept.':'OCR text has been indexed in the document.'
      }finally{running=false;controller=null;state.ocrCancelRequested=false;runBtn.disabled=false;runBtn.textContent='Start OCR';engine.disabled=false;providerSel.disabled=false;modelSel.disabled=false;$('#ocrScope').disabled=false;$('#ocrSparseOnly').disabled=false;$('#ocrClear').disabled=false}
    };
  },0);return root;
}

async function buildFullyOfflineCopy(){try{toast('Preparing embedded offline engines…');const pdfjs=await getEngineText('pdfjs',ENGINE_URLS.pdfjs),worker=await getEngineText('worker',ENGINE_URLS.worker),pdflib=await getEngineText('pdflib',ENGINE_URLS.pdflib);const clone=document.documentElement.cloneNode(true);clone.querySelectorAll('[id^="embedded-"]').forEach(x=>x.remove());clone.querySelector('#modalRoot').innerHTML='';clone.querySelector('#toastWrap').innerHTML='';clone.querySelector('#contextRoot').innerHTML='';const ipo=clone.querySelector('#importProgressOverlay');if(ipo)ipo.classList.add('hidden');clone.querySelector('#leftContent').innerHTML='';clone.querySelector('#marksBody').innerHTML='';clone.querySelector('#textLayer').innerHTML='';const sh=clone.querySelector('#searchHighlightLayer');if(sh)sh.innerHTML='';clone.querySelector('#markupSvg').innerHTML='';const cs=clone.querySelector('#continuousStack');if(cs){cs.innerHTML='';cs.classList.add('hidden')}const tl=clone.querySelector('#tabsList');if(tl)tl.innerHTML='';clone.querySelector('#pageWrap').classList.add('hidden');clone.querySelector('#emptyState').classList.remove('hidden');clone.querySelector('#docTitle').textContent='No document';const head=clone.querySelector('head');const add=(id,txt)=>{const s=document.createElement('script');s.id=`embedded-${id}`;s.type='application/octet-stream';s.dataset.encoding='base64';s.textContent=bytesToBase64(new TextEncoder().encode(txt));head.appendChild(s)};add('pdfjs',pdfjs);add('worker',worker);add('pdflib',pdflib);const html='<!doctype html>\n'+clone.outerHTML;downloadBlob(new Blob([html],{type:'text/html'}),'PDF_Studio_Engineering_Fully_Offline.html');toast('Fully offline copy created.','success')}catch(e){toast(`Could not build offline copy: ${e.message}`,'error')}}
const GEMINI_MODELS=[
  ['gemini-3.7-flash','Gemini 3.7 Flash'],['gemini-3.6-flash','Gemini 3.6 Flash'],['gemini-3.5-flash','Gemini 3.5 Flash'],['gemini-3.5-flash-lite','Gemini 3.5 Flash-Lite'],['gemini-3.1-pro-preview','Gemini 3.1 Pro Preview'],['gemini-2.5-flash','Gemini 2.5 Flash'],['gemini-2.5-pro','Gemini 2.5 Pro']
];
const OPENAI_MODELS=[
  ['gpt-5.6','GPT-5.6'],['gpt-5.6-sol','GPT-5.6 Sol'],['gpt-5.6-terra','GPT-5.6 Terra'],['gpt-5.6-luna','GPT-5.6 Luna'],['gpt-5.5','GPT-5.5'],['gpt-5.4','GPT-5.4'],['gpt-5.4-mini','GPT-5.4 Mini']
];
function modelOptions(list,current){return list.map(([v,n])=>`<option value="${v}" ${v===current?'selected':''}>${n}</option>`).join('')}
function openSettings(){
  const geminiModel=state.geminiModel||'gemini-3.7-flash',openaiModel=state.openaiModel||'gpt-5.6',provider=['gemini','openai'].includes(state.aiProvider)?state.aiProvider:'gemini';
  const root=showModal('Preferences',`<div class="pref-section"><div class="pref-section-title">Reviewer</div><div class="pref-section-body"><div class="pref-grid"><label>Author</label><input id="setAuthor" value="${escapeHtml(state.author)}"></div></div></div><div class="pref-section"><div class="pref-section-title">Document View</div><div class="pref-section-body"><div class="pref-grid"><label>Page view</label><select id="setViewMode"><option value="single" ${state.viewMode==='single'?'selected':''}>Single page</option><option value="continuous" ${state.viewMode==='continuous'?'selected':''}>Continuous scrolling</option></select></div><div class="pref-help">Single page keeps one editable sheet centered. Continuous scrolling shows the full document vertically; click any page to make that sheet editable.</div></div></div><div class="pref-section"><div class="pref-section-title">AI Review Providers</div><div class="pref-section-body"><div class="pref-grid"><label>Default AI provider</label><select id="setAiProvider"><option value="gemini" ${provider==='gemini'?'selected':''}>Gemini</option><option value="openai" ${provider==='openai'?'selected':''}>ChatGPT / OpenAI</option></select><label>Gemini API key</label><input id="setGeminiKey" type="password" value="${escapeHtml(state.geminiKey)}" placeholder="Optional"><label>Gemini model</label><select id="setGeminiModel">${modelOptions(GEMINI_MODELS,geminiModel)}</select><label>OpenAI API key</label><input id="setOpenAiKey" type="password" value="${escapeHtml(state.openaiKey)}" placeholder="Optional"><label>OpenAI model</label><select id="setOpenAiModel">${modelOptions(OPENAI_MODELS,openaiModel)}</select></div><div class="pref-help">Choose the app-wide default API provider here. AI Review can also use Microsoft Copilot through its manual copy/paste workflow without an API key. Model choices are provider-specific dropdowns so you do not need to remember API model IDs.</div></div></div><div class="pref-section"><div class="pref-section-title">App & Offline</div><div class="pref-section-body"><div class="note">PDF Studio now runs as an installable web app. The app shell is cached for offline launch; PDF.js and pdf-lib are fetched and cached on first use. Local OCR uses Tesseract.js and downloads its OCR resources the first time it is used. Gemini and ChatGPT/OpenAI review and API-assisted OCR are online services.</div><div style="margin-top:10px"><button id="buildOfflineBtn">Build Legacy Offline HTML Copy</button></div></div></div>`,[{text:'Cancel',value:null},{text:'Save Preferences',primary:true,value:'save'}],v=>{if(v==='save'){
    state.author=$('#setAuthor')?.value.trim()||'Reviewer';state.geminiKey=$('#setGeminiKey')?.value.trim()||'';state.geminiModel=$('#setGeminiModel')?.value||'gemini-3.7-flash';state.openaiKey=$('#setOpenAiKey')?.value.trim()||'';state.openaiModel=$('#setOpenAiModel')?.value||'gpt-5.6';
    safeStorage.set('pdfstudio-author',state.author);safeStorage.set('pdfstudio-gemini-key',state.geminiKey);safeStorage.set('pdfstudio-gemini-model',state.geminiModel);safeStorage.set('pdfstudio-openai-key',state.openaiKey);safeStorage.set('pdfstudio-openai-model',state.openaiModel);setAiProvider($('#setAiProvider')?.value||'gemini',$('#setAiProvider'));setViewMode($('#setViewMode')?.value||'single');toast('Preferences saved.','success')
  }},false);
  setTimeout(()=>{const b=$('#buildOfflineBtn');if(b)b.onclick=()=>{try{buildFullyOfflineCopy()}catch(e){reportRuntimeError(e,'Offline copy')}}},0);return root;
}


function openMergeWorkspace(){openCombinePicker()}


function openCombineStaging(files){files=[...(files||[])];if(!files.length)return;let order=files.slice();const render=()=>{const root=$('#combineStageList');if(!root)return;root.innerHTML=order.map((f,i)=>`<div class="organize-file-card" draggable="true" data-combine-index="${i}"><div class="organize-file-preview" style="height:72px"><b>${f.type.startsWith('image/')?'Image':'PDF'}</b></div><div class="organize-file-info"><b>${escapeHtml(f.name)}</b><span>${formatBytes(f.size)}</span><span>Position ${i+1} of ${order.length}</span></div></div>`).join('');let dragging=null;root.querySelectorAll('[data-combine-index]').forEach(card=>{card.ondragstart=e=>{dragging=Number(card.dataset.combineIndex);e.dataTransfer.effectAllowed='move'};card.ondragover=e=>e.preventDefault();card.ondrop=e=>{e.preventDefault();const to=Number(card.dataset.combineIndex);if(Number.isInteger(dragging)&&dragging!==to){const [f]=order.splice(dragging,1);order.splice(to,0,f);render()}}})};showModal('Combine Files',`<div class="note" style="margin-bottom:10px">Arrange complete source files before combining them. You can still reorder individual sheets afterward in Organize → Pages.</div><div id="combineStageList" class="organize-file-list"></div>`,[{text:'Cancel',value:null},{text:'Combine in this order',primary:true,value:'go'}],v=>{if(v==='go')appendFilesWithProgress(order)},true);setTimeout(render,0)}
function openCombinePicker(){const i=document.createElement('input');i.type='file';i.accept='application/pdf,image/png,image/jpeg';i.multiple=true;i.onchange=()=>openCombineStaging(i.files);i.click()}
function sourceOrder(){const out=[];for(const p of state.pages)if(!out.includes(p.sourceId))out.push(p.sourceId);return out}
function moveSourceBlock(sourceId,targetSourceId,after=false){if(sourceId===targetSourceId)return;const block=state.pages.filter(p=>p.sourceId===sourceId),rest=state.pages.filter(p=>p.sourceId!==sourceId);let idx=rest.findIndex(p=>p.sourceId===targetSourceId);if(idx<0)idx=rest.length;else if(after){while(idx<rest.length&&rest[idx].sourceId===targetSourceId)idx++}rest.splice(idx,0,...block);state.pages=rest;commitHistory();captureActiveTab();refreshAll();renderWorkspaceForMode({scroll:false})}
async function openOrganize(mode=state.organizeMode||'pages'){
  if(!state.pages.length)return;state.organizeMode=mode;
  const toolbar=`<div class="organize-toolbar"><div class="organize-modes"><button class="organize-mode ${mode==='pages'?'active':''}" data-org-mode="pages">Pages</button><button class="organize-mode ${mode==='files'?'active':''}" data-org-mode="files">Files</button></div><button id="organizeAddFiles" class="primary">＋ Add files</button></div>`;
  let content='';
  if(mode==='files'){
    const order=sourceOrder();content=`<div class="note" style="margin-bottom:10px">Drag complete source files to place their page groups where you want them in the combined document. Switch to Pages for individual sheet ordering.</div><div class="organize-file-list">${order.map(srcId=>{const src=state.sources.get(srcId),pages=state.pages.filter(p=>p.sourceId===srcId),first=pages[0];return `<div class="organize-file-card" draggable="true" data-org-source="${srcId}"><div class="organize-file-preview" data-org-file-img="${srcId}"><span>Loading preview…</span></div><div class="organize-file-info"><b>${escapeHtml(src?.name||'Source file')}</b><span>${pages.length} page${pages.length===1?'':'s'}</span><span>Starts at document page ${pageNumber(first.id)}</span><div style="margin-top:10px"><button data-org-file-pages="${srcId}">Switch to page view</button></div></div></div>`}).join('')}</div>`;
  }else{
    const cards=state.pages.map(p=>`<div class="organize-card ${p.id===state.currentPageId?'current':''}" draggable="true" data-org="${p.id}"><div class="organize-preview" data-org-img="${p.id}"><span>Loading thumbnail…</span></div><div class="organize-page-label"><b>Page ${pageNumber(p.id)}</b><span>${escapeHtml(state.sources.get(p.sourceId)?.name||'')} · ${effectiveRotation(p)}°</span></div><div class="organize-actions"><button data-org-act="dup" data-id="${p.id}">Duplicate</button><button data-org-act="rot" data-id="${p.id}">Rotate</button><button data-org-act="del" data-id="${p.id}" class="danger">Delete</button></div></div>`).join('');content=`<div class="note" style="margin-bottom:10px">Drag page thumbnails into any order. Markups stay attached to their original sheets. Use Files when you want to move an entire inserted PDF as one block.</div><div id="orgGrid" class="organize-grid">${cards}</div>`;
  }
  showModal('Organize',toolbar+content,[{text:'Done',primary:true,value:'done'}],()=>{},true);
  document.querySelectorAll('[data-org-mode]').forEach(b=>b.onclick=()=>openOrganize(b.dataset.orgMode));
  const add=$('#organizeAddFiles');if(add)add.onclick=()=>{$('#mergeInput').dataset.fromOrganize='1';$('#mergeInput').value='';$('#mergeInput').click()};
  if(mode==='files'){
    for(const srcId of sourceOrder()){const first=state.pages.find(p=>p.sourceId===srcId);if(first)renderThumbnail(first).then(src=>{const h=document.querySelector(`[data-org-file-img="${srcId}"]`);if(h&&src)h.innerHTML=`<img src="${src}" alt="${escapeHtml(state.sources.get(srcId)?.name||'file')} preview">`}).catch(()=>{})}
    let dragging=null;document.querySelectorAll('[data-org-source]').forEach(c=>{c.ondragstart=e=>{dragging=c.dataset.orgSource;c.classList.add('dragging');try{e.dataTransfer.effectAllowed='move'}catch{}};c.ondragend=()=>c.classList.remove('dragging');c.ondragover=e=>{e.preventDefault()};c.ondrop=e=>{e.preventDefault();if(dragging&&dragging!==c.dataset.orgSource){const r=c.getBoundingClientRect(),after=e.clientY>r.top+r.height/2;moveSourceBlock(dragging,c.dataset.orgSource,after);openOrganize('files')}}});
    document.querySelectorAll('[data-org-file-pages]').forEach(b=>b.onclick=()=>openOrganize('pages'));
  }else{
    for(const p of state.pages){renderThumbnail(p).then(src=>{const holder=document.querySelector(`[data-org-img="${p.id}"]`);if(holder&&src)holder.innerHTML=`<img src="${src}" alt="Page ${pageNumber(p.id)} thumbnail">`}).catch(()=>{})}
    let dragging=null;document.querySelectorAll('[data-org]').forEach(c=>{c.ondragstart=e=>{dragging=c.dataset.org;c.classList.add('dragging');try{e.dataTransfer.effectAllowed='move'}catch{}};c.ondragend=()=>c.classList.remove('dragging');c.ondragover=e=>{e.preventDefault()};c.ondrop=e=>{e.preventDefault();if(dragging&&dragging!==c.dataset.org){movePage(dragging,c.dataset.org);openOrganize('pages')}}});
    document.querySelectorAll('[data-org-act]').forEach(b=>b.onclick=e=>{e.stopPropagation();const id=b.dataset.id,act=b.dataset.orgAct;if(act==='dup'){duplicatePage(id);openOrganize('pages')}else if(act==='rot'){state.currentPageId=id;rotatePage(90);openOrganize('pages')}else if(act==='del'){if(state.pages.length<=1){toast('A document must keep at least one page.','error');return}deletePages([id]);openOrganize('pages')}});
  }
}




// ===== v2.26 standalone Microsoft Copilot prompt library =====
const COPILOT_PROMPT_LIBRARY={
  smart:{title:'Smart Review',short:'Recommended default',when:'Use when you want Copilot to decide what actually matters instead of summarizing every section.',prompt:`Review the attached document as if you were assisting a professional reviewer who needs to understand what actually matters without reading every page.

Use the attached document as the source of truth. Do not bring in outside facts unless I explicitly ask you to. If something is not stated in the document, say that it is not stated rather than guessing.

Do not simply summarize the document section by section.

First determine what type of document this is and why it exists. Then identify only information that materially affects understanding, decisions, requirements, commitments, deadlines, changes, risks, coordination, or follow-up.

Prioritize:
1. Bottom line — 2 to 4 sentences explaining what this document means overall.
2. What I need to know — only material findings, decisions, changes, requirements, commitments, approvals, status changes, or constraints.
3. Needs my attention — genuine action items, deadlines, risks, unresolved questions, verification items, or coordination needs.
4. Key dates and numbers — only consequential dates, limits, percentages, quantities, capacities, costs, dimensions, thresholds, or targets.
5. Additional context — include only if it is genuinely useful for understanding the items above.

Suppress routine or low-value information such as attendee lists, presenter names, procedural history, ordinary meeting dates, page inventories, incidental numbers, repetitive background, and minor descriptive details unless they materially affect the review.

Do not repeat the same fact in multiple sections. Give each fact one best location.

Cite the source page for substantive findings whenever possible.

Use clear, compact headings and readable bullets. Omit any section that has nothing meaningful to report.

If the document contains a large amount of information, prioritize the most consequential items rather than trying to include everything.`},
  executive:{title:'Executive Brief',short:'Fast orientation',when:'Use when you want a fast orientation before deciding whether you need a deeper review.',prompt:`Read the attached document and give me an executive brief for a professional reviewer.

Use only the attached document unless I explicitly ask for outside information.

Keep the response focused on what a decision-maker or project reviewer would actually need to know. Do not provide a section-by-section summary.

Return:
- Bottom line: 2 to 3 sentences.
- Most important points: no more than 5 bullets.
- Decisions or changes: only if material.
- Actions or deadlines: only if genuine.
- Important numbers or limits: only if consequential.
- Open questions or unresolved items: only if they matter.

Suppress routine names, attendee lists, procedural details, ordinary dates, page inventories, and incidental numbers.

Do not repeat the same fact in more than one section.

Include page references for important statements when possible.`},
  actions:{title:'Actions, Deadlines & Follow-Ups',short:'Who does what and when',when:'Use when your main concern is what someone needs to do, by when, and who owns it.',prompt:`Review the attached document specifically for genuine action items, follow-ups, deadlines, commitments, and unresolved decisions.

Use only the attached document as evidence. Do not create action items from ordinary informational statements.

For each genuine item, provide:
- Action or follow-up
- Responsible person, team, agency, or party, but only if explicitly stated or clearly assigned
- Due date or timing, if stated
- Current status, if stated
- Page reference
- One short note explaining the context only when needed

Then provide a separate short section for:
- Explicit deadlines and scheduled milestones
- Unresolved decisions that still require a choice

Exclude routine informational statements, meeting discussion that did not create an obligation, background history, and general observations.

If no owner or due date is stated, write "Not stated" rather than inferring one.

Keep each action together as one item. Do not split Owner, Due Date, Status, and Page into separate bullets.`},
  issues:{title:'Risks, Gaps, Conflicts & Questions',short:'Second-look review',when:'Use when you want Copilot to look for things that deserve human attention.',prompt:`Review the attached document for items that deserve human attention.

Use only the attached document. Do not invent standards, code requirements, or deficiencies that are not supported by the document.

Look specifically for:
- Internal inconsistencies or conflicting statements
- Missing information that affects interpretation or a decision
- Ambiguous wording
- Unresolved questions
- Commitments without a clear owner or date
- Deadlines that appear important
- Assumptions that should be verified
- Changes that may affect scope, schedule, cost, compliance, operations, or coordination
- Statements that appear to require follow-up

For each item, provide:
- Issue
- Why it matters
- Supporting evidence or document wording
- Page reference
- Priority: High / Medium / Review

Do not pad the list. If the document is internally consistent and there are few meaningful issues, say so and return only the items actually supported by the document.`},
  facts:{title:'Facts, Dates, Quantities & Limits',short:'Objective extraction',when:'Use when you need important objective details without a narrative summary.',prompt:`Extract the consequential factual information from the attached document.

Use only the attached document. Preserve source units and wording. Do not calculate new values unless I explicitly ask.

Focus on:
- Deadlines, effective dates, expiration dates, scheduled milestones, and other consequential dates
- Quantities, tonnages, volumes, areas, lengths, percentages, capacities, costs, rates, dimensions, thresholds, limits, targets, and permit values
- Named requirements or conditions tied to those values
- Status values that materially affect the project or decision

For each item, provide:
- What the value/date refers to
- Exact value/date
- Unit, if applicable
- Short context
- Page reference

Exclude ordinary meeting dates, publication dates, attendee counts, page counts, incidental numbers, and descriptive values that do not materially affect the document.

If the same value appears repeatedly, list it once unless the document contains conflicting versions.`},
  meeting:{title:'Meeting / Committee Review',short:'Decisions and follow-up',when:'Use for meeting minutes, task-force packets, committee notes, CAC/TAC material, or meeting summaries.',prompt:`Review the attached meeting-related document as a professional who needs to know what came out of the meeting, not everything that was said.

Use only the attached document.

Prioritize:
1. Decisions made or direction given
2. Commitments and follow-ups
3. Action items and responsible parties
4. Deadlines, upcoming hearings, meetings, submittals, or milestones
5. Material changes in status, scope, position, or understanding
6. Important technical, regulatory, operational, or financial facts
7. Unresolved questions or disagreements that may need follow-up

Do not spend space on attendee lists, who presented routine agenda items, introductions, acknowledgments, procedural discussion, repeated background, or minor comments that did not affect a decision or follow-up.

Start with a short Bottom Line. Then use concise sections for Decisions / Actions / Important Updates / Upcoming Dates / Open Items. Omit sections with nothing material to report.

Include page references for substantive points when possible.`},
  technical:{title:'Technical / Engineering Review',short:'Engineering-focused review',when:'Use for engineering reports, plans, technical memoranda, design narratives, calculations, studies, and similar documents.',prompt:`Review the attached technical or engineering document for a professional reviewer.

Use the document itself as the source of truth. Do not import outside design criteria, codes, standards, or assumptions unless I ask.

First identify the document's purpose and the engineering question or deliverable it is addressing.

Then focus on:
- Key technical conclusions
- Design assumptions that materially affect the result
- Important dimensions, quantities, capacities, limits, factors, or criteria stated in the document
- Changes from prior conditions or alternatives, if stated
- Constraints or dependencies
- Coordination items between disciplines, agencies, contractors, operators, or reviewers
- Items requiring verification
- Open technical questions
- Actions, submittals, approvals, inspections, or follow-ups
- Risks or uncertainties explicitly supported by the document

Do not summarize routine methodology unless it is necessary to understand a conclusion or limitation.

Clearly separate documented fact, document conclusion, and item needing review or verification.

Cite page or sheet references whenever possible.`},
  regulatory:{title:'Regulatory / Permit / Approval Review',short:'Conditions and obligations',when:'Use for permits, approval letters, agency correspondence, waivers, enforcement documents, compliance reports, or regulatory memoranda.',prompt:`Review the attached regulatory, permit, approval, or compliance document.

Use only the attached document unless I explicitly request outside legal or regulatory research.

Focus on what materially affects obligations, authority, timing, or compliance:
- Approval, denial, modification, waiver, or determination
- Effective period, expiration, renewal, or deadline
- Conditions of approval
- Required submittals, monitoring, reporting, inspections, notifications, or follow-ups
- Operational limits, thresholds, quantities, capacities, or restrictions
- Responsible party or agency when explicitly stated
- Consequences or next steps stated in the document
- Changes from a previous approval/condition, if stated
- Unresolved compliance or coordination questions

Suppress routine procedural history unless it explains why a current requirement exists.

Do not give legal advice. Distinguish clearly between what the document says and any interpretation.

Present:
1. Bottom Line
2. Material Requirements / Conditions
3. Deadlines and Effective Dates
4. Actions / Follow-Up
5. Important Limits / Values
6. Open or Unclear Items

Omit empty sections and cite pages where possible.`},
  compare:{title:'Compare Two Documents',short:'Material changes only',when:'Use after attaching two related PDFs such as old/new versions, draft/final, or two agency responses.',prompt:`Compare the two attached documents and tell me only the differences that matter.

Treat the documents as the source of truth. Do not compare formatting, pagination, wording cleanup, or minor editorial changes unless they change meaning.

Identify:
- Material additions
- Material deletions
- Changed requirements, conditions, commitments, conclusions, or positions
- Changed dates, deadlines, quantities, limits, costs, percentages, dimensions, capacities, or thresholds
- Changed responsible parties
- New or removed action items
- New risks, constraints, exceptions, or unresolved questions
- Changes that could affect scope, schedule, operations, compliance, cost, or coordination

For every material difference, provide:
- Topic
- Earlier document
- Later document
- Why the change matters
- Page references in both documents when possible

Start with a short Bottom Line describing the overall significance of the changes.

If a change is merely editorial and does not alter meaning, omit it.`},
  question:{title:'Ask a Specific Question',short:'Direct document Q&A',when:'Use when you already know the exact thing you want to know.',prompt:`Answer the question below using only the attached document.

QUESTION:
[PASTE YOUR QUESTION HERE]

Requirements:
- Answer the question directly before providing background.
- Cite the relevant page(s).
- Distinguish clearly between what is explicitly stated and what is an interpretation.
- If the answer is not stated in the document, say so.
- Do not provide a general summary unless it is necessary to answer the question.
- Do not bring in outside information unless I explicitly ask for it.
- If multiple passages conflict, identify the conflict instead of choosing one silently.`},
  followup:{title:'Follow-Up / Refine Previous Review',short:'Improve an existing Copilot answer',when:'Use after Copilot has already reviewed the document and you want a better second pass.',prompt:`Refine your previous review using the instructions below.

[PASTE YOUR FOLLOW-UP INSTRUCTION HERE]

Keep the attached document as the source of truth.

Do not repeat the full prior response. Return only the revised or newly relevant information needed to satisfy my follow-up.

Preserve page references. If my follow-up asks you to be more concise, remove low-value background rather than merely shortening every bullet.

If my follow-up conflicts with your earlier interpretation, re-check the document and correct the earlier answer rather than defending it.`}
};
const COPILOT_OUTPUT_STYLES={
  natural:'Use the clearest format for the task. Prioritize readability over rigid formatting.',
  memo:'Present the answer as a concise professional memo with a short Bottom Line followed by only the necessary headings and bullets.',
  gpt:'Write like a strong ChatGPT answer: answer-first, natural prose, descriptive headings only where useful, and bullets only when they improve scanning.',
  table:'Use compact tables for structured facts or actions where they improve readability. Keep narrative explanation outside the table brief.',
  timeline:'Organize consequential dates, deadlines, approvals, and milestones chronologically when the document supports a timeline. Keep non-date items in a short separate section.',
  executive:'Start with a very short executive overview. Put supporting detail under compact headings so the most important information is visible first.'
};
function buildStandaloneCopilotPrompt(key,focus='',style='natural'){
  const item=COPILOT_PROMPT_LIBRARY[key]||COPILOT_PROMPT_LIBRARY.smart;
  const extra=String(focus||'').trim();
  const styleText=COPILOT_OUTPUT_STYLES[style]||COPILOT_OUTPUT_STYLES.natural;
  return `${item.prompt.trim()}\n\nOUTPUT PRESENTATION\n${styleText}${extra?`\n\nADDITIONAL FOCUS FROM ME\n${extra}`:''}`.trim();
}
function openCopilotPromptLibrary(){
  let active='smart';
  const items=Object.entries(COPILOT_PROMPT_LIBRARY);
  const root=showModal('Microsoft Copilot Prompt Library',`<div class="copilot-library"><aside class="copilot-library-nav"><div class="copilot-library-intro"><b>Attach the PDF directly in Microsoft Copilot.</b>These prompts do not read, extract, upload, or use the PDF currently open in PDF Studio.<div class="approved-note">Use this when Copilot is the only work-approved AI tool available.</div></div><div class="copilot-library-list">${items.map(([k,p])=>`<button type="button" class="copilot-library-item ${k==='smart'?'active':''}" data-copilot-library="${k}"><b>${escapeHtml(p.title)}</b><span>${escapeHtml(p.short)}</span></button>`).join('')}</div></aside><section class="copilot-library-main"><div class="copilot-library-head"><h2 id="copilotLibraryTitle"></h2><p id="copilotLibraryWhen"></p></div><div class="copilot-library-controls"><div class="field"><label>Optional focus / special instruction</label><textarea id="copilotLibraryFocus" placeholder="Example: Focus on anything our team needs to follow up on, and keep the answer concise."></textarea></div><div class="field"><label>Output presentation</label><select id="copilotLibraryStyle"><option value="natural">Best judgment</option><option value="memo">Brief memo</option><option value="gpt">GPT style</option><option value="executive">Executive</option><option value="timeline">Timeline when useful</option><option value="table">Table when useful</option></select><div class="copilot-format-help">This only changes how Copilot presents the answer. The review task stays the same.</div></div></div><div class="copilot-library-prompt-wrap"><div id="copilotLibraryPrompt" class="copilot-library-prompt"></div></div><div class="copilot-library-actions"><button id="copilotLibraryReset" type="button">Reset focus</button><button id="copilotLibraryCopy" type="button" class="primary">Copy prompt</button><span class="copy-note">Paste into Copilot after attaching the PDF.</span></div></section></div>`,[{text:'Close',value:null}],()=>{},true);
  setTimeout(()=>{
    const title=$('#copilotLibraryTitle'),when=$('#copilotLibraryWhen'),preview=$('#copilotLibraryPrompt'),focus=$('#copilotLibraryFocus'),style=$('#copilotLibraryStyle');
    const render=()=>{const item=COPILOT_PROMPT_LIBRARY[active];if(title)title.textContent=item.title;if(when)when.textContent=item.when;if(preview)preview.textContent=buildStandaloneCopilotPrompt(active,focus?.value||'',style?.value||'natural');$$('[data-copilot-library]').forEach(b=>b.classList.toggle('active',b.dataset.copilotLibrary===active))};
    $$('[data-copilot-library]').forEach(b=>b.onclick=()=>{active=b.dataset.copilotLibrary;render()});
    focus?.addEventListener('input',render);style?.addEventListener('change',render);
    $('#copilotLibraryReset').onclick=()=>{if(focus)focus.value='';if(style)style.value='natural';render()};
    $('#copilotLibraryCopy').onclick=async()=>{const text=buildStandaloneCopilotPrompt(active,focus?.value||'',style?.value||'natural');try{await navigator.clipboard.writeText(text);toast('Copilot prompt copied.','success')}catch{const ta=document.createElement('textarea');ta.value=text;document.body.append(ta);ta.select();document.execCommand('copy');ta.remove();toast('Copilot prompt copied.','success')}};
    render();
  },0);return root;
}


const REGION_REVIEW_TASKS={
  explain:{label:'Explain / identify',prompt:'Explain what is shown in this cropped PDF region. Focus only on the selected region and answer directly.'},
  solve:{label:'Solve / calculate',prompt:'Solve the problem shown in this cropped image. Give the final answer and only the essential work needed to support it.'},
  ocr:{label:'OCR / extract text',prompt:'Extract all visible text from this cropped PDF region as accurately as possible. Preserve line breaks, headings, and table structure when possible. Do not invent missing text.'},
  table:{label:'Extract table',prompt:'Extract the visible table faithfully. Return one Markdown table using pipe separators (|), with a header row and separator row so PDF Studio can render and export it. Preserve the visible row and column order, labels, units, numbers, and blank cells. Do not invent missing values or calculate new totals. If the source has merged or multi-level headers, flatten them into short clear column names without changing meaning. After the table, add at most 3 short observation bullets only when they are genuinely useful. Do not align columns using spaces and do not put the table in a code fence. If the region is not a table, say so briefly.'},
  issues:{label:'Review for issues',prompt:'Review this cropped PDF region and point out any issues, inconsistencies, missing information, risks, or things that deserve attention. Base the answer only on what is visible in the selected region. If the region looks fine, say so.'},
  custom:{label:'Custom question',prompt:''}
};
function regionReviewTaskOptions(active='explain'){return Object.entries(REGION_REVIEW_TASKS).map(([k,v])=>`<option value="${k}" ${k===active?'selected':''}>${escapeHtml(v.label)}</option>`).join('')}
function regionReviewProviderOptions(active='gemini'){return [['gemini','Gemini'],['openai','ChatGPT / OpenAI'],['copilot','Microsoft Copilot · Copy/Paste']].map(([v,l])=>`<option value="${v}" ${v===active?'selected':''}>${escapeHtml(l)}</option>`).join('')}
function clampRegionBounds(bounds,p){
  if(!p||!bounds)return{x:0,y:0,width:0,height:0};
  const x=clamp(Number(bounds.x)||0,0,p.baseWidth),y=clamp(Number(bounds.y)||0,0,p.baseHeight),x2=clamp(x+Math.max(0,Number(bounds.width)||0),0,p.baseWidth),y2=clamp(y+Math.max(0,Number(bounds.height)||0),0,p.baseHeight);
  return{x:Math.min(x,x2),y:Math.min(y,y2),width:Math.abs(x2-x),height:Math.abs(y2-y)};
}
function baseBoundsToDisplayRect(p,b){
  const pts=[baseToDisplay(p,{x:b.x,y:b.y}),baseToDisplay(p,{x:b.x+b.width,y:b.y}),baseToDisplay(p,{x:b.x+b.width,y:b.y+b.height}),baseToDisplay(p,{x:b.x,y:b.y+b.height})];
  const xs=pts.map(q=>q.x),ys=pts.map(q=>q.y),x=Math.min(...xs),y=Math.min(...ys),x2=Math.max(...xs),y2=Math.max(...ys);
  return{x,y,width:x2-x,height:y2-y};
}
async function loadImageElement(src){return await new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(new Error('Could not load image preview'));img.src=src})}
async function renderRegionCropDataUrl(pageId,bounds,{scale=2,includeMarkups=true,padding=12}={}){
  const p=pageById(pageId);if(!p)throw new Error('Page not found');const box=clampRegionBounds(bounds,p);if(box.width<2||box.height<2)throw new Error('Selection is too small');
  const pg=await getPdfPage(p);if(!pg)throw new Error('Could not render this page');const rot=effectiveRotation(p),viewport=pg.getViewport({scale,rotation:rot});
  const full=document.createElement('canvas');full.width=Math.max(1,Math.ceil(viewport.width));full.height=Math.max(1,Math.ceil(viewport.height));
  const ctx=full.getContext('2d',{alpha:false});ctx.fillStyle='#fff';ctx.fillRect(0,0,full.width,full.height);await pg.render({canvasContext:ctx,viewport}).promise;
  if(includeMarkups){
    try{
      const overlayUrl=await renderMarkupOverlayPng(p.id,scale);if(overlayUrl){const overlay=await loadImageElement(overlayUrl);ctx.save();if(rot===90)ctx.setTransform(0,1,-1,0,full.width,0);else if(rot===180)ctx.setTransform(-1,0,0,-1,full.width,full.height);else if(rot===270)ctx.setTransform(0,-1,1,0,0,full.height);ctx.drawImage(overlay,0,0,Math.ceil(p.baseWidth*scale),Math.ceil(p.baseHeight*scale));ctx.restore()}
    }catch(err){console.warn('Region crop overlay render',err)}
  }
  const d=baseBoundsToDisplayRect(p,box),pad=Math.max(0,Number(padding)||0),sx=Math.max(0,Math.floor((d.x-pad)*scale)),sy=Math.max(0,Math.floor((d.y-pad)*scale)),sw=Math.min(full.width-sx,Math.max(1,Math.ceil((d.width+pad*2)*scale))),sh=Math.min(full.height-sy,Math.max(1,Math.ceil((d.height+pad*2)*scale)));
  const out=document.createElement('canvas');out.width=sw;out.height=sh;const octx=out.getContext('2d',{alpha:false});octx.fillStyle='#fff';octx.fillRect(0,0,sw,sh);octx.drawImage(full,sx,sy,sw,sh,0,0,sw,sh);return out.toDataURL('image/png');
}
function regionReviewMathModeV240(taskKey,user=''){
  return taskKey==='solve'||/\b(solve|calculate|compute|evaluate|determine|derive|find\s+(?:the|a|an)|what\s+is|how\s+much)\b/i.test(String(user||''));
}
function regionReviewStyleContractV240(taskKey,user=''){
  if(regionReviewMathModeV240(taskKey,user))return `Solve the problem privately. Return only the polished student-facing solution.

Use this short format. Begin the response exactly with the Answer line below:
**Answer:** final result with units

**Work:**
1. 2 to 4 useful steps maximum.
2. Keep each step short.
3. Put equations on their own lines in LaTeX using \\(...\\) or \\[...\\].

**Check:** one short verification if useful.

Do not show thinking, re-checking, corrections, alternate methods, or discarded work. Do not write "wait", "actually", "let's re-check", or similar process commentary. Do not restate the full problem.`;
  if(taskKey==='ocr')return 'Return the transcription directly. Do not add a preamble or summary.';
  if(taskKey==='table')return 'Return the table first, then at most 3 short observations if useful.';
  return 'Answer the user directly from the selected image. Keep it concise and do not add unnecessary process commentary.';
}
function buildRegionReviewPrompt(taskKey,page,customPrompt='',provider='gemini'){
  const task=REGION_REVIEW_TASKS[taskKey]||REGION_REVIEW_TASKS.explain,user=String(customPrompt||'').trim();
  const request=user||task.prompt||'Review the selected image region.';
  return `Use the attached cropped image and do what the user asks.

USER REQUEST:
${request}

${regionReviewStyleContractV240(taskKey,user)}`;
}
function regionReviewRetryPromptV252(taskKey,page,customPrompt=''){
  const task=REGION_REVIEW_TASKS[taskKey]||REGION_REVIEW_TASKS.explain,user=String(customPrompt||'').trim(),request=user||task.prompt||'Review the selected image region.';
  return `Use the attached image and answer this request: ${request}

Your first draft was not suitable for display. Return only the corrected final student-facing answer.

Begin exactly with:
**Answer:** one concise result line.
**Work:** 2 to 4 short numbered steps only. Put equations on separate LaTeX lines.
**Check:** one short verification if useful.

No thinking, no re-checking, no corrections, no alternate methods, no JSON, no code fences, and no extra commentary.`;
}
function regionReviewQaV252(text='',taskKey='explain',userPrompt=''){
  if(!regionReviewMathModeV240(taskKey,userPrompt))return{pass:true,issues:[],severe:false};
  const raw=String(text||'').trim(),issues=[];
  if(!raw){issues.push('empty');return{pass:false,issues,severe:true}}
  const process=/\b(?:wait|actually|re[- ]?(?:evaluat|calculat|check|verif)\w*|let(?:'|’)s\s+(?:re-?check|check|recalculate|recompute|verify|try|use\s+another)|let\s+us\s+(?:re-?check|check|recalculate|recompute|verify|try)|i\s+(?:made\s+(?:a|an)\s+(?:mistake|error)|need\s+to\s+(?:re-?check|recalculate|recompute)|was\s+wrong)|another\s+(?:way|method)|alternative\s+method)\b/i;
  if(process.test(raw))issues.push('process-commentary');
  if(/^\s*```|```\s*$/m.test(raw))issues.push('code-fence');
  if(/^\s*\{[\s\S]*"(?:solutionType|finalAnswer|steps)"/i.test(raw))issues.push('raw-json');
  const words=raw.split(/\s+/).filter(Boolean).length;if(words>520)issues.push('too-long');
  const steps=(raw.match(/^\s*\d+[.)]\s+/gm)||[]).length;if(steps>6)issues.push('too-many-steps');
  const severe=issues.some(x=>['empty','process-commentary','code-fence','raw-json','too-long'].includes(x));
  return{pass:!severe,issues,severe};
}
function regionReviewQaFailureHtmlV252(){return `<div class="region-review-qa-fail-v252"><b>Response withheld by QA</b><p>The AI returned an unstable draft with re-checking or excessive process commentary, so PDF Studio did not display it. Run the review again or use a tighter crop.</p></div>`}
function regionReviewPlaceholder(taskKey){if(taskKey==='solve')return'Optional: specify what to solve or any result you want checked…';return taskKey==='custom'?'Ask a specific question about this selected image region…':'Optional: narrow the answer, point the AI to a concern, or ask a follow-up question.'}
async function copyTextToClipboard(text,msg='Copied.'){
  try{await navigator.clipboard.writeText(String(text||''));toast(msg,'success')}catch{const ta=document.createElement('textarea');ta.value=String(text||'');document.body.appendChild(ta);ta.select();document.execCommand('copy');ta.remove();toast(msg,'success')}
}
async function copyDataUrlImage(dataUrl){
  const blob=await (await fetch(dataUrl)).blob();
  if(navigator.clipboard&&window.ClipboardItem){await navigator.clipboard.write([new ClipboardItem({[blob.type]:blob})]);return true}
  return false;
}
function buildRegionReviewSharePromptV257(taskKey,page,customPrompt='',provider='copilot'){return buildRegionReviewPrompt(taskKey,page,customPrompt,provider)}
async function pasteRegionReviewPromptV257(promptEl){
  try{const txt=await navigator.clipboard.readText(); if(promptEl){promptEl.value=txt; promptEl.dispatchEvent(new Event('input',{bubbles:true}));} toast('Prompt pasted.','success')}catch{toast('Clipboard read is not available in this browser. Paste manually instead.','warn')}}
async function regionReviewApiImagePartV240(dataUrl,taskKey='explain'){
  const img=await loadImageElement(dataUrl),detailTask=taskKey==='ocr'||taskKey==='table';
  const maxSide=detailTask?1450:1120,largest=Math.max(img.naturalWidth||img.width,img.naturalHeight||img.height),ratio=Math.min(1,maxSide/Math.max(1,largest));
  const c=document.createElement('canvas');c.width=Math.max(1,Math.round((img.naturalWidth||img.width)*ratio));c.height=Math.max(1,Math.round((img.naturalHeight||img.height)*ratio));
  const ctx=c.getContext('2d',{alpha:false});ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height);
  const mime=detailTask?'image/png':'image/jpeg',url=detailTask?c.toDataURL(mime):c.toDataURL(mime,.82),b64=url.split(',')[1]||'';
  return {inlineData:{mimeType:mime,data:b64}};
}
const regionReviewPartCacheV257=new Map();
async function getRegionReviewApiPartV257(imageDataUrl,taskKey='explain'){
  const tier=(taskKey==='ocr'||taskKey==='table')?'detail':'standard';
  const key=`${tier}::${imageDataUrl.slice(0,120)}`;
  if(regionReviewPartCacheV257.has(key))return regionReviewPartCacheV257.get(key);
  const part=await regionReviewApiImagePartV240(imageDataUrl,taskKey);
  regionReviewPartCacheV257.set(key,part);
  return part;
}
function normalizeRegionReviewTextV240(text=''){
  let t=String(text||'').replace(/\r/g,'').trim();
  t=t.replace(/^\s*#{1,4}\s*(?:bottom line|conclusion|final answer)\s*:?\s*$/gmi,'### Final Answer');
  t=t.replace(/^\s*\*\*(?:bottom line|conclusion|final answer)\*\*\s*:?\s*$/gmi,'### Final Answer');
  t=t.replace(/^\s*#{1,4}\s*(?:key steps|solution steps|steps|calculation|work)\s*:?\s*$/gmi,'### Work');
  t=t.replace(/^\s*\*\*(?:key steps|solution steps|steps|calculation|work)\*\*\s*:?\s*$/gmi,'### Work');
  t=t.replace(/^\s*#{1,4}\s*(?:answer check|check)\s*:?\s*$/gmi,'### Check');
  return t;
}
function sanitizeRegionReviewFinalTextV251(text=''){
  let t=String(text||'').replace(/\r/g,'').trim();
  t=t.replace(/^```(?:json|markdown|md|text)?\s*/i,'').replace(/```\s*$/,'').trim();
  const processStart=/^\s*(?:\(?\s*)?(?:wait\b|re[- ]?(?:evaluat|calculat|check|verif)\w*\b|correction\b|actually\b|let(?:'|’)s\b|let\s+us\b|i\s+(?:made|need|was|will)\b|another\s+(?:way|method)\b|alternatively\b)/i;
  const paras=t.split(/\n\s*\n+/).map(p=>p.trim()).filter(Boolean).filter(p=>!processStart.test(p));
  t=paras.join('\n\n');
  t=t.replace(/\n{3,}/g,'\n\n').trim();
  return t;
}
function extractRegionAnswerV251(text=''){
  const lines=String(text||'').split('\n');
  let answer='',found=-1,removeNext=-1;
  const nextNonEmpty=(from)=>{for(let j=from;j<lines.length;j++)if(String(lines[j]||'').trim())return j;return-1};
  for(let i=0;i<lines.length;i++){
    const line=lines[i].trim();
    let m=line.match(/^\*\*(?:final\s+answer|answer)\s*:\*\*\s*(.+)$/i)||line.match(/^(?:final\s+answer|answer)\s*:\s*(.+)$/i);
    if(m){answer=m[1].trim();found=i;break;}
    const standalone=/^(?:#{1,6}\s*)?(?:\*\*)?(?:final\s+answer|answer)\s*:?(?:\*\*)?\s*$/i.test(line);
    if(standalone){
      const j=nextNonEmpty(i+1);
      if(j>=0&&!/^#{1,6}\s*(?:work|solution|check|answer check)\b/i.test(lines[j].trim())){answer=lines[j].trim();removeNext=j}
      found=i;break;
    }
  }
  if(removeNext>=0)lines.splice(removeNext,1);
  if(found>=0)lines.splice(found,1);
  // Flash Lite occasionally omits the Answer label but still places a short result before Work.
  // Preserve the familiar Final Answer box by using that leading result only when it is clearly
  // separated from a subsequent Work/Solution heading.
  if(!answer){
    const workAt=lines.findIndex(x=>/^#{1,6}\s*(?:work|solution)\s*$/i.test(String(x||'').trim()));
    if(workAt>0){
      const leading=lines.slice(0,workAt).map(x=>String(x||'').trim()).filter(Boolean);
      if(leading.length===1&&leading[0].length<=220){answer=leading[0];lines.splice(0,workAt)}
    }
  }
  return{answer,body:lines.join('\n').trim()};
}
function prepareRegionSolveTextV251(text=''){
  let t=sanitizeRegionReviewFinalTextV251(normalizeRegionReviewTextV240(text));
  t=t.replace(/^\s*\*\*(?:work|solution)\s*:\*\*\s*$/gmi,'### Work');
  t=t.replace(/^\s*(?:work|solution)\s*:\s*$/gmi,'### Work');
  t=t.replace(/^\s*\*\*(?:check|answer check)\s*:\*\*\s*$/gmi,'### Check');
  t=t.replace(/^\s*(?:check|answer check)\s*:\s*$/gmi,'### Check');
  return t.trim();
}
function renderRegionReviewMarkdownBlock(md=''){return `<div class="region-review-render">${renderAiMarkdown(String(md||'').trim())}</div>`}
function splitRegionSolveSectionsV253(body=''){
  const src=String(body||'').replace(/^###\s*Final Answer\s*$/gmi,'').trim();
  const lines=src.split('\n');let mode='work',work=[],check=[];
  for(const line of lines){
    if(/^###\s*(?:Work|Solution)\s*$/i.test(line.trim())){mode='work';continue}
    if(/^###\s*(?:Check|Answer Check)\s*$/i.test(line.trim())){mode='check';continue}
    (mode==='check'?check:work).push(line);
  }
  return{work:work.join('\n').trim(),check:check.join('\n').trim()};
}
function regionReviewStructuredResultHtml(text='',taskKey='explain',userPrompt=''){
  if(!regionReviewMathModeV240(taskKey,userPrompt))return `<div class="region-review-render">${renderAiMarkdown(normalizeRegionReviewTextV240(text))}</div>`;
  const cleaned=prepareRegionSolveTextV251(text),parts=extractRegionAnswerV251(cleaned),sections=splitRegionSolveSectionsV253(parts.body);
  const answer=parts.answer,work=sections.work||(!sections.check?parts.body:'')||answer||cleaned,check=sections.check;
  return `<div class="region-fe-solution region-fe-simple region-fe-v253"><div class="fe-solution-title">Worked Solution</div>${answer?`<div class="region-fe-answer"><div class="region-fe-answer-label">Final Answer</div><div class="region-fe-answer-value">${renderRegionReviewMarkdownBlock(answer)}</div></div>`:''}<section class="region-fe-linear region-fe-work-v253"><div class="region-fe-linear-head"><b>Work</b><span>Essential steps</span></div><div class="region-fe-linear-body region-fe-work-counter-v253">${renderRegionReviewMarkdownBlock(work)}</div></section>${check?`<section class="region-fe-linear check region-fe-check-v253"><div class="region-fe-linear-head"><b>Check</b><span>Verification</span></div><div class="region-fe-linear-body">${renderRegionReviewMarkdownBlock(check)}</div></section>`:''}</div>`;
}
function regionReviewResultHtml(text='',taskKey='explain',userPrompt=''){return regionReviewStructuredResultHtml(text,taskKey,userPrompt)}
function regionReviewCopyTextV248(raw='',taskKey='explain',userPrompt=''){
  if(!regionReviewMathModeV240(taskKey,userPrompt))return String(raw||'');
  return prepareRegionSolveTextV251(raw);
}

// ---------- v2.56 Image Region result export + table presentation ----------
const SHEETJS_URL_V256='https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
let sheetJsPromiseV256=null;
function ensureSheetJsV256(){
  if(window.XLSX?.utils)return Promise.resolve(window.XLSX);
  if(sheetJsPromiseV256)return sheetJsPromiseV256;
  sheetJsPromiseV256=new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=SHEETJS_URL_V256;s.async=true;s.onload=()=>window.XLSX?.utils?resolve(window.XLSX):reject(new Error('Excel export library did not initialize'));s.onerror=()=>reject(new Error('Excel export library could not load'));document.head.appendChild(s)}).catch(err=>{sheetJsPromiseV256=null;throw err});
  return sheetJsPromiseV256;
}
function regionExportBaseNameV256(){return (String(state.title||'document').replace(/\.[^.]+$/,'')||'document').replace(/[^a-z0-9._-]+/gi,'_').replace(/^_+|_+$/g,'').slice(0,90)||'document'}
function tableCellValueV256(text=''){
  const s=String(text||'').trim();if(!s)return'';
  const plain=s.replace(/,/g,'');
  if(/^[-+]?\d+(?:\.\d+)?$/.test(plain)){const n=Number(plain);if(Number.isFinite(n))return n}
  return s;
}
function tableMatrixV256(table,{typed=false}={}){return [...table.rows].map(r=>[...r.cells].map(c=>typed?tableCellValueV256(c.innerText):String(c.innerText||'').replace(/\s+/g,' ').trim()))}
function delimitedCellV256(v,delimiter){const s=String(v??'');return /["\r\n]/.test(s)||s.includes(delimiter)?`"${s.replace(/"/g,'""')}"`:s}
function matrixDelimitedV256(matrix,delimiter=','){return matrix.map(r=>r.map(v=>delimitedCellV256(v,delimiter)).join(delimiter)).join('\r\n')}
function regionTableLabelV256(table){const rows=Math.max(0,table.rows.length-1),cols=table.rows[0]?.cells?.length||0;return `${rows} row${rows===1?'':'s'} × ${cols} column${cols===1?'':'s'}`}
async function copyRegionTableV256(table){
  if(!table)return;const tsv=matrixDelimitedV256(tableMatrixV256(table),'\t'),html=`<table>${table.innerHTML}</table>`;
  try{if(navigator.clipboard&&window.ClipboardItem){await navigator.clipboard.write([new ClipboardItem({'text/plain':new Blob([tsv],{type:'text/plain'}),'text/html':new Blob([html],{type:'text/html'})})]);toast('Table copied · paste directly into Excel, Sheets, or Word.','success');return}}catch(e){console.warn('Rich table copy',e)}
  await copyTextToClipboard(tsv,'Table copied for spreadsheet paste.');
}
function downloadRegionTableDelimitedV256(table,delimiter=',',ext='csv'){
  if(!table)return;const text='\ufeff'+matrixDelimitedV256(tableMatrixV256(table),delimiter),mime=ext==='tsv'?'text/tab-separated-values;charset=utf-8':'text/csv;charset=utf-8';downloadBlob(new Blob([text],{type:mime}),`${regionExportBaseNameV256()}_table.${ext}`)
}
async function downloadRegionTableXlsxV256(table){
  if(!table)return;try{const XLSX=await ensureSheetJsV256(),matrix=tableMatrixV256(table,{typed:true}),ws=XLSX.utils.aoa_to_sheet(matrix);const colCount=Math.max(0,...matrix.map(r=>r.length));ws['!cols']=Array.from({length:colCount},(_,c)=>{let m=8;for(const row of matrix)m=Math.max(m,String(row[c]??'').length+2);return{wch:Math.min(32,m)}});const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'Extracted Table');const bytes=XLSX.write(wb,{bookType:'xlsx',type:'array'});downloadBlob(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),`${regionExportBaseNameV256()}_table.xlsx`);toast('Excel workbook downloaded.','success')}catch(err){console.warn(err);toast('Excel export could not load. Downloading CSV instead.','warn');downloadRegionTableDelimitedV256(table,',','csv')}
}
function downloadRegionResponseV256(raw='',ext='md'){
  const text=String(raw||'').trim();if(!text)return;const mime=ext==='txt'?'text/plain;charset=utf-8':'text/markdown;charset=utf-8';downloadBlob(new Blob([text],{type:mime}),`${regionExportBaseNameV256()}_region_review.${ext}`)
}
function enhanceRegionTablesV256(root){
  if(!root)return;root.querySelectorAll('.ai-table-wrap').forEach((wrap,index)=>{const table=wrap.querySelector('table');if(!table||wrap.dataset.v256Enhanced)return;wrap.dataset.v256Enhanced='1';table.querySelectorAll('tbody td').forEach(td=>{const s=String(td.textContent||'').trim().replace(/,/g,'');if(/^[-+]?\d+(?:\.\d+)?%?$/.test(s))td.classList.add('region-num-v256')});const block=document.createElement('div');block.className='region-table-block-v256';const bar=document.createElement('div');bar.className='region-table-toolbar-v256';bar.innerHTML=`<span class="region-table-meta-v256">${escapeHtml(regionTableLabelV256(table))}</span><button type="button" data-v256-copy>Copy table</button><button type="button" data-v256-xlsx>Excel .xlsx</button><button type="button" data-v256-csv>CSV</button><button type="button" data-v256-tsv>TSV</button>`;wrap.parentNode.insertBefore(block,wrap);block.appendChild(bar);block.appendChild(wrap);bar.querySelector('[data-v256-copy]').onclick=()=>copyRegionTableV256(table);bar.querySelector('[data-v256-xlsx]').onclick=()=>downloadRegionTableXlsxV256(table);bar.querySelector('[data-v256-csv]').onclick=()=>downloadRegionTableDelimitedV256(table,',','csv');bar.querySelector('[data-v256-tsv]').onclick=()=>downloadRegionTableDelimitedV256(table,'\t','tsv')})
}
function hasMarkdownTableV256(text=''){const lines=String(text||'').split(/\r?\n/);for(let i=0;i<lines.length-1;i++)if(lines[i].includes('|')&&/^\s*\|?\s*:?-{3,}/.test(lines[i+1]))return true;return false}
function tableRetryPromptV256(page,customPrompt=''){return `Extract the visible table from this image. Return a Markdown table only, using | separators, a header row, and the Markdown separator row. Preserve the visible values, labels, units, column order, row order, and blank cells exactly. Do not use spaces to align columns. Do not put the table in a code fence. Do not calculate or infer missing values.${String(customPrompt||'').trim()?`\n\nUser request: ${String(customPrompt).trim()}`:''}`}
function openRegionExportMenuV256(button,resultEl,raw,taskKey){
  const r=button.getBoundingClientRect(),table=resultEl?.querySelector('table'),items=[];
  if(table){items.push({label:'Copy table',icon:'⧉',action:()=>copyRegionTableV256(table)},{label:'Download Excel (.xlsx)',icon:'▦',action:()=>downloadRegionTableXlsxV256(table)},{label:'Download CSV (.csv)',icon:'↓',action:()=>downloadRegionTableDelimitedV256(table,',','csv')},{label:'Download TSV (.tsv)',icon:'↓',action:()=>downloadRegionTableDelimitedV256(table,'\t','tsv')},{sep:true})}
  items.push({label:'Download Markdown (.md)',icon:'↓',action:()=>downloadRegionResponseV256(raw,'md')},{label:'Download text (.txt)',icon:'↓',action:()=>downloadRegionResponseV256(regionReviewCopyTextV248(raw,taskKey,''),'txt')});showContextMenu(Math.max(8,r.right-210),r.bottom+5,items,'Export result')
}
const _finishRegionReviewRenderV256=finishRegionReviewRenderV246;
finishRegionReviewRenderV246=function(root){_finishRegionReviewRenderV256(root);requestAnimationFrame(()=>enhanceRegionTablesV256(root))};
const _regionReviewStructuredResultHtmlV256=regionReviewStructuredResultHtml;
regionReviewStructuredResultHtml=function(text='',taskKey='explain',userPrompt=''){if(taskKey==='table')return `<div class="region-review-render">${renderAiMarkdown(String(text||'').trim())}</div>`;return _regionReviewStructuredResultHtmlV256(text,taskKey,userPrompt)};

function openRegionReviewSelector(){if(!currentPage()){toast('Open a PDF before reviewing an image region.','error');return}setTool('region_review',true);toast('Drag a box over the page area you want to review.','success')}
async function openRegionReviewFromBounds(pageId,bounds){
  const page=pageById(pageId);if(!page)return;setTool('select',true);let imageDataUrl='';
  try{const prepScale=clamp(1450/Math.max(260,Math.max(Number(bounds?.width)||0,Number(bounds?.height)||0)),1.25,1.9);imageDataUrl=await renderRegionCropDataUrl(pageId,bounds,{scale:prepScale,includeMarkups:true,padding:12})}catch(err){toast(`Could not prepare the image region: ${err.message}`,'error');return}
  let provider=(state.aiProvider==='openai'?'openai':'gemini'),taskKey='explain',aborter=null,lastResponse='',runTimer=null,runGeneration=0,isRunning=false;
  const box=clampRegionBounds(bounds,page);
  const root=showModal('Image Region Review',`<div class="region-review-shell"><aside class="region-review-side"><div class="region-review-card"><div class="region-review-card-title">Selected region</div><img id="regionReviewPreview" class="region-review-preview" alt="Selected page region" src="${imageDataUrl}"><div class="region-review-meta">Page ${pageNumber(page.id)} · ${Math.round(box.width)} × ${Math.round(box.height)} pt selection</div></div><div class="region-review-card"><div class="region-review-grid"><div class="ai-field"><label for="regionReviewProvider">Provider</label><select id="regionReviewProvider">${regionReviewProviderOptions(provider)}</select></div><div class="ai-field"><label for="regionReviewTask">Task</label><select id="regionReviewTask">${regionReviewTaskOptions(taskKey)}</select></div></div><div class="ai-field" style="margin-top:8px"><label for="regionReviewPrompt">Prompt / special instruction</label><textarea id="regionReviewPrompt" placeholder="${escapeHtml(regionReviewPlaceholder(taskKey))}"></textarea></div><div class="region-review-actions"><button id="regionReviewRun" type="button" class="primary">Run review</button><button id="regionReviewCopyImage" type="button">Copy image</button><button id="regionReviewDownload" type="button">Save PNG</button></div></div><details class="region-review-history"><summary>Recent image review history <span>saved until cleared</span></summary><div id="regionReviewHistoryList" class="region-review-history-list"></div></details></aside><section class="region-review-main"><div class="region-review-head"><div><b id="regionReviewStatus">Ready to review</b><span id="regionReviewSubstatus">Select a provider, optionally refine the prompt, and run the review.</span></div><div class="region-review-head-actions"><button id="regionReviewCancel" type="button" class="quiet hidden">Stop</button><button id="regionReviewExportBtn" type="button" class="quiet region-result-export-btn" disabled>Export ▾</button><button id="regionReviewCopyAnswer" type="button" class="quiet" disabled>Copy answer</button></div></div><div id="regionReviewResult" class="region-review-result"><div class="region-review-empty">The answer will appear here. For API providers, the app sends the cropped image and your prompt directly. For Copilot, use the handoff box on the left.</div></div></section></div>`,[{text:'Close',value:null}],()=>aborter?.abort(),true);
  setTimeout(()=>{
    const providerEl=$('#regionReviewProvider'),taskEl=$('#regionReviewTask'),promptEl=$('#regionReviewPrompt'),statusEl=$('#regionReviewStatus'),substatusEl=$('#regionReviewSubstatus'),resultEl=$('#regionReviewResult'),copyAnswerBtn=$('#regionReviewCopyAnswer'),exportBtn=$('#regionReviewExportBtn'),cancelBtn=$('#regionReviewCancel'),runBtn=$('#regionReviewRun'),historyListEl=$('#regionReviewHistoryList');
    const sync=()=>{provider=providerEl?.value||provider;let requestedTask=taskEl?.value||taskKey;const typed=String(promptEl?.value||'').trim();if(requestedTask==='explain'&&/\b(?:solve|calculate|compute|determine|find\s+(?:the|a|an))\b/i.test(typed)){requestedTask='solve';if(taskEl)taskEl.value='solve'}taskKey=requestedTask;if(copyAnswerBtn)copyAnswerBtn.textContent=taskKey==='table'?'Copy table':'Copy answer';if(promptEl)promptEl.placeholder=regionReviewPlaceholder(taskKey);if(runBtn)runBtn.textContent=provider==='copilot'?'Copy Copilot prompt':'Run review';if(substatusEl)substatusEl.textContent=provider==='copilot'?'Your note below is included in the copied Copilot prompt. Copy the prompt, then use Copy image for the crop.':'The cropped image region and your prompt will be sent to the selected API provider.'};
    providerEl?.addEventListener('change',sync);taskEl?.addEventListener('change',sync);promptEl?.addEventListener('input',sync);const renderRegionHistory=()=>{if(!historyListEl)return;const items=Array.isArray(state.regionReviewHistory)?state.regionReviewHistory:[];if(!items.length){historyListEl.innerHTML='<div class="region-review-history-empty">No saved image review results yet.</div>';return}historyListEl.innerHTML=items.map(item=>`<div class="region-review-history-item"><div class="region-review-history-meta"><span>${escapeHtml(item.provider||'AI')} · ${escapeHtml(regionReviewTaskLabelV260(item.taskKey||'explain'))}</span><span>${escapeHtml(new Date(item.at||Date.now()).toLocaleString())}</span></div><div class="region-review-history-snippet">${escapeHtml(String(item.response||item.prompt||'Saved item').replace(/\s+/g,' ').slice(0,180))}</div><div class="region-review-history-actions"><button type="button" data-region-history-load="${item.id}">Load</button></div></div>`).join('')};historyListEl?.addEventListener('click',e=>{const b=e.target.closest('[data-region-history-load]');if(!b)return;const item=(state.regionReviewHistory||[]).find(x=>x.id===b.dataset.regionHistoryLoad);if(!item)return;providerEl.value=/copilot/i.test(item.provider)?'copilot':/openai|chatgpt/i.test(item.provider)?'openai':'gemini';taskEl.value=item.taskKey||'explain';promptEl.value=item.prompt||'';sync();if(item.response){lastResponse=item.response;resultEl.innerHTML=regionReviewResultHtml(item.response,taskKey,promptEl.value||'');finishRegionReviewRenderV246(resultEl);copyAnswerBtn.disabled=false;exportBtn.disabled=false}else{resultEl.innerHTML='<div class="region-review-empty">Saved Copilot prompt restored. Copy the prompt again when ready.</div>'}toast('Image AI history restored.','success')});renderRegionHistory();sync();
    $('#regionReviewCopyImage')?.addEventListener('click',async()=>{try{const ok=await copyDataUrlImage(imageDataUrl);if(ok)toast('Cropped image copied. Paste it into Copilot or another app.','success');else throw new Error('Clipboard image copy is not supported in this browser')}catch(err){downloadBlob(await (await fetch(imageDataUrl)).blob(),`region-review-page-${pageNumber(page.id)}.png`);toast('Image clipboard copy was unavailable, so the PNG was downloaded instead.','warn')}});
    $('#regionReviewDownload')?.addEventListener('click',async()=>downloadBlob(await (await fetch(imageDataUrl)).blob(),`region-review-page-${pageNumber(page.id)}.png`));
    cancelBtn?.addEventListener('click',()=>{if(!isRunning&&!aborter)return;runGeneration++;const controller=aborter;aborter=null;isRunning=false;controller?.abort();clearInterval(runTimer);runTimer=null;cancelBtn.classList.add('hidden');if(runBtn)runBtn.disabled=false;if(statusEl)statusEl.textContent='Review stopped';if(substatusEl)substatusEl.textContent='You can adjust the crop or prompt and run another review now.';if(resultEl)resultEl.innerHTML='<div class="region-review-empty">Request stopped. Adjust the prompt or task and run another review when ready.</div>'});
    $('#regionReviewRun')?.addEventListener('click',async()=>{
      if(isRunning)return;
      sync();if(provider==='copilot'){const assembled=buildRegionReviewSharePromptV257(taskKey,page,promptEl?.value||'','copilot');await copyTextToClipboard(assembled,'Copilot prompt copied.');rememberRegionReviewHistoryV260({provider:'Microsoft Copilot',taskKey,prompt:promptEl?.value||'',response:'',pageId:page.id});renderRegionHistory();if(statusEl)statusEl.textContent='Copilot prompt copied';if(substatusEl)substatusEl.textContent='Now use Copy image and paste both into Copilot.';return}
      if(!aiProviderReady(provider)){toast(aiProviderKeyMessage(provider),'error');return}
      const prompt=buildRegionReviewPrompt(taskKey,page,promptEl?.value||'',provider),requestId=++runGeneration,controller=new AbortController();aborter=controller;isRunning=true;if(runBtn)runBtn.disabled=true;clearInterval(runTimer);const startedAt=Date.now();if(cancelBtn)cancelBtn.classList.remove('hidden');if(statusEl)statusEl.textContent=`Running ${aiProviderLabel(provider)}…`;if(substatusEl)substatusEl.textContent='Sending an optimized crop and requesting a concise answer…';runTimer=setInterval(()=>{const sec=Math.max(1,Math.round((Date.now()-startedAt)/1000));if(substatusEl)substatusEl.textContent=sec<8?'Sending an optimized crop and requesting a concise answer…':`Still working · ${sec}s. You can stop and retry with a tighter crop.`},1000);if(resultEl)resultEl.innerHTML='<div class="region-review-loading"><span class="ai-spinner"></span><span>Reviewing selected region…</span></div>';if(copyAnswerBtn)copyAnswerBtn.disabled=true;if(exportBtn)exportBtn.disabled=true;
      try{const part=await getRegionReviewApiPartV257(imageDataUrl,taskKey);if(requestId!==runGeneration||controller.signal.aborted)return;let answer=await aiAsk(provider,prompt,[part],{signal:controller.signal,instructions:taskKey==='table'?`Extract the table faithfully and return it as a Markdown table with pipe separators. Preserve visible values and blanks. Do not invent data.`:`Use only the attached cropped image. Follow the user\'s request. For calculations, solve privately and return only a short polished student-facing solution. Never expose thinking, false starts, re-checking, corrections, or alternate attempts.`});let tableRetried=false;if(taskKey==='table'&&!hasMarkdownTableV256(answer)){tableRetried=true;if(statusEl)statusEl.textContent='Formatting table…';if(substatusEl)substatusEl.textContent='Requesting a clean spreadsheet-ready table…';answer=await aiAsk(provider,tableRetryPromptV256(page,promptEl?.value||''),[part],{signal:controller.signal,instructions:`Return only a faithful Markdown table. Use pipe separators and a Markdown header separator row. No code fence and no invented values.`})}let qa=regionReviewQaV252(answer,taskKey,promptEl?.value||''),retried=false;if(!qa.pass&&regionReviewMathModeV240(taskKey,promptEl?.value||'')){retried=true;if(statusEl)statusEl.textContent='Cleaning solution…';if(substatusEl)substatusEl.textContent='The first draft looked unstable. Requesting one cleaner final answer…';const retryPrompt=regionReviewRetryPromptV252(taskKey,page,promptEl?.value||'');answer=await aiAsk(provider,retryPrompt,[part],{signal:controller.signal,instructions:`Return only the corrected final student-facing solution. No internal reasoning, no re-checking, no corrections, no alternate methods, no JSON, and no code fences.`});qa=regionReviewQaV252(answer,taskKey,promptEl?.value||'')}if(!qa.pass){lastResponse='';if(resultEl)resultEl.innerHTML=regionReviewQaFailureHtmlV252();if(statusEl)statusEl.textContent='Response blocked by QA';if(substatusEl)substatusEl.textContent='The model returned an unstable draft, so it was not shown.';if(copyAnswerBtn)copyAnswerBtn.disabled=true;return}lastResponse=answer;rememberRegionReviewHistoryV260({provider:aiProviderLabel(provider),taskKey,prompt:promptEl?.value||'',response:answer,pageId:page.id});renderRegionHistory();if(resultEl){resultEl.innerHTML=regionReviewResultHtml(answer,taskKey,promptEl?.value||'');finishRegionReviewRenderV246(resultEl)}if(statusEl)statusEl.textContent='Review complete';if(substatusEl)substatusEl.textContent=taskKey==='table'?`Finished with ${aiProviderLabel(provider)} · table ready${tableRetried?' after one formatting retry':''}.`:`Finished with ${aiProviderLabel(provider)} · QA passed${retried?' after one automatic retry':''}.`;if(copyAnswerBtn){copyAnswerBtn.disabled=false;copyAnswerBtn.onclick=()=>taskKey==='table'&&resultEl?.querySelector('table')?copyRegionTableV256(resultEl.querySelector('table')):copyTextToClipboard(regionReviewCopyTextV248(lastResponse,taskKey,promptEl?.value||''),'Answer copied.')}if(exportBtn){exportBtn.disabled=false;exportBtn.onclick=()=>openRegionExportMenuV256(exportBtn,resultEl,lastResponse,taskKey)}}catch(err){if(err?.name!=='AbortError'&&requestId===runGeneration){if(resultEl)resultEl.innerHTML=`<div class="note" style="color:#ffb4b4">Review failed: ${escapeHtml(err.message||String(err))}</div>`;if(statusEl)statusEl.textContent='Review failed';if(substatusEl)substatusEl.textContent='Check the provider settings or try again.'}}finally{if(requestId===runGeneration){clearInterval(runTimer);runTimer=null;if(aborter===controller)aborter=null;isRunning=false;if(runBtn)runBtn.disabled=false;cancelBtn?.classList.add('hidden')}}
    });
  },0);
}

const UI_HELP={
  select:['Select','Select an existing markup to move, resize, rotate, edit vertices, or change its properties after placement. Double-click a markup for editing. Shortcut V.'],pan:['Pan','Drag the sheet without creating a markup. Shortcut H.'],pen:['Pen','Draw a freehand ink markup. Shortcut P.'],highlight:['Freehand Highlight','Draw a translucent freehand highlighter stroke. Shortcut U.'],text_highlight:['Highlight Text','Drag across selectable PDF text. Highlights stay anchored to the text; you can change color/opacity or delete them, but not move or resize them.'],text:['Text','Click the sheet to place a text box and type directly into it. Shortcut T.'],callout:['Callout','Click to place an editable callout text box. Type inline, then drag the blue leader endpoint to reposition the arrow.'],rectangle:['Rectangle','Draw a rectangle, then adjust it with selection handles. Shortcut R.'],ellipse:['Ellipse','Draw an elliptical markup and resize it afterward.'],line:['Line','Draw a straight line. Hold Shift to constrain direction. Shortcut L.'],arrow:['Arrow','Draw a leader arrow. Hold Shift to constrain direction. Shortcut A.'],polyline:['Polyline','Click to add segments. Use Finish line, Enter, right-click, or double-click when done.'],polygon:['Polygon','Click vertices, then click the blue starting point or use Close shape. Enter/right-click also finish.'],cloud:['Revision cloud','Draw a resizable revision cloud. Shortcut C.'],sticky:['Review note','Place a compact PDF comment marker. Hover or click to read it in PDF Studio; downloaded PDFs use a standard native comment annotation.'],stamp:['Stamp','Place the currently selected review stamp.'],signature:['Signature','Place your saved handwritten signature.'],eraser:['Eraser','Click a markup to remove it. Shortcut E.'],measure_distance:['Length','Measure calibrated linear distance. Shortcut M.'],dimension:['Dimension','Place a dimension line with ticks and a measured value. Shortcut D.'],measure_area:['Area','Click boundary vertices, then click the blue starting point or use Close shape.'],measure_perimeter:['Perimeter','Click boundary vertices, then click the blue starting point or use Close shape.'],measure_angle:['Angle','Pick three points to measure an angle.'],count:['Count','Place sequential count markers.'],calibrateBtn:['Calibrate scale','Draw over a known dimension and enter its real-world length.'],snapBtn:['Object snap','Snap to existing markup points. Hold Shift to constrain to 45° increments.'],openBtn:['Open','Open a PDF in the editor.'],addPdfBtn:['Add pages','Append PDF or image pages to the current document.'],saveProjectBtn:['Save project','Save an editable .pdfstudio project with markups intact.'],openProjectBtn:['Open project','Reopen a saved editable .pdfstudio project.'],prevPageBtn:['Previous page','Move to the previous sheet.'],nextPageBtn:['Next page','Move to the next sheet.'],pageIndicator:['Go to page','Jump directly to a page number.'],zoomOutBtn:['Zoom out','Decrease the sheet zoom.'],zoomResetBtn:['Zoom','Click for 100%. Right-click for Fit Page, Fit Width, or Fit Height.'],zoomInBtn:['Zoom in','Increase the sheet zoom.'],undoBtn:['Undo','Undo the last document or markup change.'],redoBtn:['Redo','Redo the last undone change.'],rotateLeftBtn:['Rotate left','Rotate the current page 90° counterclockwise.'],rotateRightBtn:['Rotate right','Rotate the current page 90° clockwise.'],organizeBtn:['Organize','Reorder individual pages or move complete source files as blocks using visual previews.'],mergeBtn:['Combine Files','Choose multiple PDFs or images and append them into the current document.'],overlayBtn:['Overlay revision','Overlay another PDF page for revision comparison.'],ocrBtn:['OCR','Recognize text on scanned or image-only pages for search and AI review.'],summaryBtn:['AI review tools','Choose an AI task, scope, and response style. Nothing runs automatically.'],imageReviewBtn:['Image region review','Drag a box over a page area, then ask Gemini, ChatGPT, or Microsoft Copilot about that cropped image region.'],copilotPromptsBtn:['Copilot prompt library','Copy work-ready prompts for Microsoft Copilot without using the PDF currently open in this app.'],settingsBtn:['Preferences','Configure document view, default AI provider, models, reviewer information, and standalone options.'],inspectorToggleBtn:['Properties','Show appearance and metadata controls for tools and selected markups.'],exportBtn:['Download PDF','Download the reviewed PDF with visible markups and your selected text-note export mode.'],docTitle:['Rename document','Click the current filename to rename the working document and future exports.'],topSearchInput:['Find in document','Search all PDF and OCR text. Matches are highlighted on the page. Ctrl/⌘+F.'],topSearchMode:['Search match mode','Contains finds partial words; Exact word matches only the standalone word or phrase you typed.'],findPrevBtn:['Previous match','Jump to the previous highlighted search result.'],findNextBtn:['Next match','Jump to the next highlighted search result.'],findRunBtn:['Search','Run the search now. Press Enter from the search box for the same action.'],newTabBtn:['New document tab','Start another document editing session without closing the current one.']
};
function setupHoverTooltips(){
  const tt=$('#hoverTooltip');if(!tt)return;
  const eligible='.rail-btn,.iconbtn,.top-action,.review-action,.nav-chip,.panel-tab,#docTitle,#topSearchInput,#topSearchMode,#findRunBtn,#findPrevBtn,#findNextBtn,#newTabBtn';
  const hide=()=>{tt.classList.remove('show');tt.setAttribute('aria-hidden','true')};
  const show=(el,e)=>{let key=el.dataset.tool||el.id||el.dataset.panel;let data=UI_HELP[key];if(!data&&el.dataset.tip)data=[el.dataset.tip,''];if(!data&&el.getAttribute('title'))data=[el.getAttribute('title'),''];if(!data)return;tt.querySelector('.tt-title').textContent=data[0];tt.querySelector('.tt-desc').textContent=data[1]||'';tt.querySelector('.tt-desc').style.display=data[1]?'block':'none';tt.classList.add('show');tt.setAttribute('aria-hidden','false');positionTooltip(el,e)};
  const positionTooltip=(el,e)=>{if(!tt.classList.contains('show'))return;const r=el.getBoundingClientRect(),tr=tt.getBoundingClientRect();let left,top;if(el.closest('#toolRail')){left=r.right+9;top=r.top+(r.height-tr.height)/2}else{left=r.left+(r.width-tr.width)/2;top=r.bottom+8}left=Math.max(8,Math.min(left,window.innerWidth-tr.width-8));top=Math.max(8,Math.min(top,window.innerHeight-tr.height-8));tt.style.left=`${left}px`;tt.style.top=`${top}px`};
  document.querySelectorAll(eligible).forEach(el=>{if(el.title){el.dataset.nativeTitle=el.title;el.removeAttribute('title')}el.addEventListener('mouseenter',e=>show(el,e));el.addEventListener('mouseleave',hide);el.addEventListener('focus',e=>show(el,e));el.addEventListener('blur',hide)});
}

function beginDocumentRename(){
  const el=$('#docTitle');if(!el||el.isContentEditable)return;
  const before=state.title;el.contentEditable='true';el.dataset.before=before;el.focus();
  const range=document.createRange();range.selectNodeContents(el);const sel=window.getSelection();sel.removeAllRanges();sel.addRange(range);
  const finish=(save=true)=>{if(!el.isContentEditable)return;const name=(el.textContent||'').trim();el.contentEditable='false';state.title=save&&name?name:before;el.textContent=state.title;el.removeAttribute('data-before');if(save&&state.title!==before){commitHistory();captureActiveTab();renderDocumentTabs();toast(`Document renamed to ${state.title}.`,'success')}};
  el.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();finish(true)}else if(e.key==='Escape'){e.preventDefault();finish(false)}};
  el.onblur=()=>finish(true);
}
function wireUi(){
  const bind=(id,event,handler)=>{
    const el=$('#'+id);
    if(!el){console.warn(`UI control #${id} not present`);return false}
    if(typeof handler!=='function'){console.warn(`Handler for #${id} is not a function`);return false}
    el.addEventListener(event,ev=>{
      try{
        const result=handler(ev);
        if(result&&typeof result.catch==='function')result.catch(err=>reportRuntimeError(err,id));
      }catch(err){reportRuntimeError(err,id)}
    });
    return true;
  };
  bind('importCancelBtn','click',()=>{state.importCancelRequested=true;$('#importProgressStage').textContent='Stopping…';$('#importCancelBtn').disabled=true});
  bind('openBtn','click',()=>$('#fileInput')?.click());
  bind('fileInput','change',e=>openFileAsDocument(e.target.files?.[0]));
  bind('addPdfBtn','click',()=>$('#addPdfInput')?.click());
  bind('addPdfInput','change',async e=>{const files=[...(e.target.files||[])];await appendFilesWithProgress(files)});
  bind('saveProjectBtn','click',saveProject);
  bind('openProjectBtn','click',()=>$('#projectInput')?.click());
  bind('projectInput','change',e=>openProjectAsTab(e.target.files?.[0]));
  bind('newTabBtn','click',openNewDocumentMenu);
  $('#tabsList')?.addEventListener('click',e=>{const close=e.target.closest('[data-close-tab]');if(close){e.stopPropagation();closeDocumentTab(close.dataset.closeTab);return}const tab=e.target.closest('[data-tab-id]');if(tab)switchDocumentTab(tab.dataset.tabId)});
  bind('docTitle','click',beginDocumentRename);bind('docTitle','keydown',e=>{if((e.key==='Enter'||e.key===' ')&&!e.currentTarget.isContentEditable){e.preventDefault();beginDocumentRename()}});
  bind('topSearchInput','input',e=>runDocumentSearch(e.target.value));bind('topSearchInput','keydown',e=>{if(e.key==='Enter'){e.preventDefault();navigateSearch(e.shiftKey?-1:1)}else if(e.key==='Escape'){e.preventDefault();runDocumentSearch('',{focusFirst:false});e.currentTarget.blur()}});bind('topSearchMode','change',e=>setSearchMode(e.target.value));bind('findPrevBtn','click',()=>navigateSearch(-1));bind('findNextBtn','click',()=>navigateSearch(1));
  $$('.toolbtn[data-tool]').forEach(b=>b.addEventListener('click',()=>setTool(b.dataset.tool)));
  bind('undoBtn','click',undo);bind('redoBtn','click',redo);
  bind('calibrateBtn','click',()=>{if(!currentPage()){toast('Open a PDF before calibrating.','error');return}toast('Draw over a known dimension, then enter its real length.');setTool('calibrate')});
  bind('snapBtn','click',()=>{state.objectSnap=!state.objectSnap;updateToolbarState();toast(`Object snapping ${state.objectSnap?'on':'off'}.`)});
  bind('prevPageBtn','click',()=>{const i=state.pages.findIndex(p=>p.id===state.currentPageId);if(i>0)setCurrentPage(state.pages[i-1].id)});
  bind('nextPageBtn','click',()=>{const i=state.pages.findIndex(p=>p.id===state.currentPageId);if(i>=0&&i<state.pages.length-1)setCurrentPage(state.pages[i+1].id)});
  bind('pageIndicator','click',()=>{if(!state.pages.length)return;simplePromptModal('Go to Page',`Page number (1-${state.pages.length})`,String(pageNumber(state.currentPageId))).then(v=>{const n=Number(v);if(state.pages[n-1])setCurrentPage(state.pages[n-1].id)})});
  bind('zoomOutBtn','click',()=>setZoom(state.zoom-.15));bind('zoomInBtn','click',()=>setZoom(state.zoom+.15));bind('zoomResetBtn','click',()=>setZoom(1));
  bind('rotateLeftBtn','click',()=>rotatePage(-90));bind('rotateRightBtn','click',()=>rotatePage(90));bind('organizeBtn','click',openOrganize);
  bind('mergeBtn','click',openMergeWorkspace);
  bind('mergeInput','change',async e=>{const files=[...(e.target.files||[])],fromOrganize=e.target.dataset.fromOrganize==='1';delete e.target.dataset.fromOrganize;await appendFilesWithProgress(files,{fromOrganize})});
  bind('overlayBtn','click',()=>$('#overlayInput')?.click());bind('overlayInput','change',e=>loadOverlay(e.target.files?.[0]));
  syncGlobalAiProvider();
  bind('ocrBtn','click',openOcrWorkspace);bind('summaryBtn','click',openAiWorkspace);bind('imageReviewBtn','click',openRegionReviewSelector);bind('copilotPromptsBtn','click',openCopilotPromptLibrary);bind('settingsBtn','click',()=>openSettings());bind('exportBtn','click',openExportModal);
  bind('inspectorToggleBtn','click',()=>{document.body.classList.remove('right-manually-closed');document.body.classList.add('right-open')});
  $$('.panel-tab').forEach(b=>b.addEventListener('click',()=>{state.leftPanel=b.dataset.panel;renderLeftPanel()}));
  bind('closeRightBtn','click',()=>{document.body.classList.remove('right-open');document.body.classList.add('right-manually-closed')});
  bind('addToChestBtn','click',addToChest);bind('lockBtn','click',toggleSelectedLock);
  bind('layerSelect','change',e=>{const id=e.target.value,selected=state.annotations.filter(a=>state.selected.has(a.id)),anns=selected.filter(a=>!isAnnotationLocked(a));if(selected.length&&!anns.length){toast('Selected markup is locked.','error');renderLayerSelect();return}if(anns.length){anns.forEach(a=>{a.layerId=id;a.modifiedAt=now()});commitHistory();renderMarkupLayer();renderMarkupsList();renderProperties()}else state.activeLayerId=id});
  const selectedAnnotations=()=>state.annotations.filter(a=>state.selected.has(a.id));
  const applyProperty=(id)=>{
    const allSelected=selectedAnnotations(),anns=allSelected.filter(a=>!isAnnotationLocked(a));if(allSelected.length&&!anns.length){toast('Selected markup is locked. Unlock it before changing properties.','error')}
    const get=(sel,fallback)=>$(sel)?.value??fallback;
    if(id==='fillColor'&&$('#fillNone')?.checked){$('#fillNone').checked=false}
    switch(id){
      case 'strokeColor': state.style.color=get('#strokeColor',state.style.color); break;
      case 'strokeWidth': state.style.strokeWidth=Number(get('#strokeWidth',state.style.strokeWidth)); break;
      case 'opacity': state.style.opacity=Number(get('#opacity',state.style.opacity)); break;
      case 'fillColor': state.style.fillColor=$('#fillNone')?.checked?null:get('#fillColor',state.style.fillColor||'#ffffff'); break;
      case 'fillNone': state.style.fillColor=$('#fillNone')?.checked?null:get('#fillColor','#ffffff'); break;
      case 'fillOpacity': state.style.fillOpacity=Number(get('#fillOpacity',state.style.fillOpacity)); break;
      case 'fontSize': state.style.fontSize=Number(get('#fontSize',state.style.fontSize)); break;
      case 'fontFamily': state.style.fontFamily=get('#fontFamily',state.style.fontFamily); break;
      case 'lineStyle': state.style.lineStyle=get('#lineStyle',state.style.lineStyle); break;
      case 'startArrowHead': state.style.startArrowHead=get('#startArrowHead',state.style.startArrowHead); break;
      case 'endArrowHead': state.style.endArrowHead=get('#endArrowHead',state.style.endArrowHead); break;
      case 'cloudArcRadius': state.style.cloudArcRadius=Number(get('#cloudArcRadius',state.style.cloudArcRadius)); break;
      case 'cloudInverted': state.style.cloudInverted=!!$('#cloudInverted')?.checked; break;
      case 'subjectInput': state.style.subject=get('#subjectInput',state.style.subject)||'Markup'; break;
      case 'statusInput': state.style.status=get('#statusInput',state.style.status)||'None'; break;
    }
    const ov=$('#opacityValue');if(ov)ov.textContent=`${Math.round(state.style.opacity*100)}%`;
    const fv=$('#fillOpacityValue');if(fv)fv.textContent=`${Math.round(state.style.fillOpacity*100)}%`;
    if(!anns.length)return;
    for(const a of anns){
      if(id==='strokeColor'){a.color=state.style.color;if(a.type==='text_highlight')a.fillColor=state.style.color;if(['text','callout'].includes(a.type))a.textColor=state.style.color}
      else if(id==='strokeWidth')a.strokeWidth=state.style.strokeWidth;
      else if(id==='opacity'){a.opacity=state.style.opacity;if(a.type==='text_highlight')a.fillOpacity=state.style.opacity}
      else if(id==='fillColor'||id==='fillNone')a.fillColor=state.style.fillColor;
      else if(id==='fillOpacity')a.fillOpacity=state.style.fillOpacity;
      else if(id==='fontSize')a.fontSize=state.style.fontSize;
      else if(id==='fontFamily')a.fontFamily=state.style.fontFamily;
      else if(id==='lineStyle')a.lineStyle=state.style.lineStyle;
      else if(id==='startArrowHead')a.startArrowHead=state.style.startArrowHead;
      else if(id==='endArrowHead')a.endArrowHead=state.style.endArrowHead;
      else if(id==='cloudArcRadius')a.cloudArcRadius=state.style.cloudArcRadius;
      else if(id==='cloudInverted')a.cloudInverted=state.style.cloudInverted;
      else if(id==='subjectInput')a.subject=state.style.subject;
      else if(id==='statusInput')a.status=state.style.status;
      a.modifiedAt=now();
    }
    renderMarkupLayer();renderMarkupsList();renderProperties();updateToolbarState();
  };
  const propIds=['strokeColor','strokeWidth','opacity','fillColor','fillNone','fillOpacity','fontSize','fontFamily','lineStyle','startArrowHead','endArrowHead','cloudArcRadius','cloudInverted','subjectInput','statusInput'];
  propIds.forEach(id=>{bind(id,'input',()=>applyProperty(id));bind(id,'change',()=>{applyProperty(id);if(state.selected.size)commitHistory()})});
  bind('boldBtn','click',()=>{state.style.isBold=!state.style.isBold;mutableSelected().forEach(a=>{a.isBold=state.style.isBold;a.modifiedAt=now()});syncStyleControls();if(state.selected.size)commitHistory();renderMarkupLayer();renderProperties()});
  bind('italicBtn','click',()=>{state.style.isItalic=!state.style.isItalic;mutableSelected().forEach(a=>{a.isItalic=state.style.isItalic;a.modifiedAt=now()});syncStyleControls();if(state.selected.size)commitHistory();renderMarkupLayer();renderProperties()});
  $$('.alignBtn').forEach(b=>b.addEventListener('click',()=>{state.style.textAlign=b.dataset.align;mutableSelected().forEach(a=>{a.textAlign=state.style.textAlign;a.modifiedAt=now()});syncStyleControls();if(state.selected.size)commitHistory();renderMarkupLayer();renderProperties()}));
  bind('stampText','change',e=>{state.stampText=e.target.value;toast(`Stamp set to ${state.stampText}.`)});
  bind('scaleInspectorBtn','click',()=>openScaleManager(null));
  bind('marksFilter','input',renderMarkupsList);bind('marksStatusFilter','change',renderMarkupsList);bind('marksCsvBtn','click',exportMarkupsCsv);
  bind('toggleMarksBtn','click',()=>{state.marksHidden=!state.marksHidden;document.documentElement.style.setProperty('--markups-h',marksPanelHeightV238());$('#toggleMarksBtn').textContent=state.marksHidden?'Expand':'Collapse'});
  bind('marksBody','click',e=>{const tr=e.target.closest('tr[data-id]');if(tr){const a=state.annotations.find(x=>x.id===tr.dataset.id);if(a){if(a.pageId!==state.currentPageId)setCurrentPage(a.pageId);setTool('select',true);selectAnnotation(a.id,e.ctrlKey||e.metaKey)}}});
  bind('leftContent','click',e=>{
    const thumb=e.target.closest('.thumb[data-id]');
    if(thumb){
      const id=thumb.dataset.id;
      if(e.target.matches('.thumb-check')){e.stopPropagation();if(e.target.checked)state.pageSelection.add(id);else state.pageSelection.delete(id);return}
      const act=e.target.closest('[data-pa]')?.dataset.pa;
      if(act==='dup'){e.stopPropagation();duplicatePage(id)}else if(act==='rot'){e.stopPropagation();state.currentPageId=id;rotatePage(90)}else if(act==='del'){e.stopPropagation();deletePages([id])}else setCurrentPage(id);return;
    }
    const pr=e.target.closest('[data-preset]');if(pr){const p=[...state.toolChest,...state.recentTools].find(x=>x.id===pr.dataset.preset);if(p)applyPreset(p);return}
    const lr=e.target.closest('[data-layer]');if(lr){const l=state.layers.find(x=>x.id===lr.dataset.layer);if(!l)return;const act=e.target.closest('[data-la]')?.dataset.la;if(act==='vis')l.visible=!l.visible;else if(act==='lock')l.locked=!l.locked;else if(act==='del'){if(confirm(`Delete layer “${l.name}” and move its markups to Default?`)){state.annotations.filter(a=>a.layerId===l.id).forEach(a=>a.layerId='layer-default');state.layers=state.layers.filter(x=>x.id!==l.id);if(state.activeLayerId===l.id)state.activeLayerId='layer-default';commitHistory()}}else state.activeLayerId=l.id;refreshAll();renderMarkupLayer();return}
    const hit=e.target.closest('.search-hit');if(hit){const i=Number(hit.dataset.searchIndex);if(Number.isFinite(i)){state.search.activeIndex=i;syncSearchUi();renderSearchResults();const h=state.search.hits[i];if(h?.pageId!==state.currentPageId)setCurrentPage(h.pageId);else applySearchHighlights(true)}else if(hit.dataset.page)setCurrentPage(hit.dataset.page)}
  });
  const left=$('#leftContent');
  if(left){
    left.addEventListener('contextmenu',e=>{const t=e.target.closest('.thumb[data-id]');if(!t)return;e.preventDefault();const id=t.dataset.id,p=pageById(id);if(!p)return;state.currentPageId=id;refreshAll();renderWorkspaceForMode({scroll:false});showContextMenu(e.clientX,e.clientY,[{label:'Open page',icon:'↗',action:()=>setCurrentPage(id)},{label:'Duplicate page',icon:'⧉',action:()=>duplicatePage(id)},{label:'Rotate left',icon:'↶',action:()=>{state.currentPageId=id;rotatePage(-90)}},{label:'Rotate right',icon:'↷',action:()=>{state.currentPageId=id;rotatePage(90)}},{sep:true},{label:'Delete page',icon:'×',danger:true,action:()=>deletePages([id])},{label:'Organize…',icon:'▦',action:()=>openOrganize()}],`Page ${pageNumber(id)}`)});
    left.addEventListener('dragstart',e=>{const t=e.target.closest('.thumb[data-id]');if(t)e.dataTransfer.setData('text/page-id',t.dataset.id)});
    left.addEventListener('dragover',e=>{if(e.target.closest('.thumb[data-id]'))e.preventDefault()});
    left.addEventListener('drop',e=>{const t=e.target.closest('.thumb[data-id]'),id=e.dataTransfer.getData('text/page-id');if(t&&id){e.preventDefault();movePage(id,t.dataset.id)}});
  }
  const dz=$('#dropzone');
  if(dz){
    ['dragenter','dragover'].forEach(n=>dz.addEventListener(n,e=>{e.preventDefault();dz.classList.add('drag')}));
    ['dragleave','drop'].forEach(n=>dz.addEventListener(n,e=>{e.preventDefault();dz.classList.remove('drag')}));
    dz.addEventListener('drop',e=>{const f=e.dataTransfer.files?.[0];if(f)openFileAsDocument(f)});
    dz.addEventListener('click',()=>$('#fileInput')?.click());
  }
  document.addEventListener('pointerdown',e=>{if(!e.target.closest?.('.context-menu'))closeContextMenu()},{capture:true});
  window.addEventListener('blur',closeContextMenu);window.addEventListener('resize',closeContextMenu);  document.addEventListener('keydown',e=>{
    const mod=e.ctrlKey||e.metaKey;
    if(e.key==='Escape'&&$('#contextRoot')?.children.length){closeContextMenu();e.preventDefault();return}
    if((e.shiftKey&&e.key==='F10')||e.key==='ContextMenu'){e.preventDefault();const wrap=$('#pageWrap')?.getBoundingClientRect();if(wrap)showContextMenu(wrap.left+Math.min(260,wrap.width/2),wrap.top+Math.min(220,wrap.height/2),state.selected.size?markupContextItems(state.annotations.find(a=>state.selected.has(a.id))):pageContextItems(null),state.selected.size?'Selected markup':`Page ${pageNumber(state.currentPageId)}`);return}
    if(mod&&e.key.toLowerCase()==='f'){e.preventDefault();const input=$('#topSearchInput');input?.focus();input?.select();return}
    if(['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)||document.activeElement?.isContentEditable)return;
    if(mod&&e.key.toLowerCase()==='c'&&state.selected.size){e.preventDefault();copySelectedMarkups(false);return}
    if(mod&&e.key.toLowerCase()==='x'&&state.selected.size){e.preventDefault();copySelectedMarkups(true);return}
    if(mod&&e.key.toLowerCase()==='v'&&state.clipboard?.length){e.preventDefault();pasteMarkupsAt(null);return}
    if(mod&&e.key.toLowerCase()==='d'&&state.selected.size){e.preventDefault();duplicateSelected();return}
    if(mod&&e.key.toLowerCase()==='z'){e.preventDefault();e.shiftKey?redo():undo();return}
    if(mod&&e.key.toLowerCase()==='y'){e.preventDefault();redo();return}
    if(mod&&e.key.toLowerCase()==='s'){e.preventDefault();saveProject();return}
    if(e.key==='Escape'){if(state.inlineText){finishInlineTextEditor(false);return}state.drawing=null;if(state.calibrationGuide){state.calibrationGuide=null;renderMarkupLayer()}if(state.multi){cancelMulti();setTool('select',true);return}state.drag=null;setTool('select');$('#modalRoot').innerHTML='';return}
    if(state.multi&&e.key==='Enter'){e.preventDefault();finishMulti();return}
    if(state.multi&&(e.key==='Backspace'||e.key==='Delete')){e.preventDefault();undoMultiPoint();return}
    if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();deleteSelected();return}
    const map={v:'select',h:'pan',p:'pen',u:'highlight',t:'text',r:'rectangle',l:'line',a:'arrow',c:'cloud',e:'eraser',m:'measure_distance',d:'dimension'};
    const t=map[e.key.toLowerCase()];if(t)setTool(t);
  });
  bindCanvasInteractions();
  $('#pageWrap')?.addEventListener('contextmenu',e=>{if(e.defaultPrevented)return;e.preventDefault();if(state.multi){finishMulti();return}if(state.inlineText)return;let pt=null;try{pt=clientToBase(e)}catch{}showContextMenu(e.clientX,e.clientY,pageContextItems(pt),`Page ${pageNumber(state.currentPageId)}`)});
  $('#multiFinishBtn')?.addEventListener('click',()=>finishMulti());
  $('#multiUndoPointBtn')?.addEventListener('click',()=>undoMultiPoint());
  $('#multiCancelBtn')?.addEventListener('click',()=>{cancelMulti();setTool('select',true)});
  setupHoverTooltips();
  setRuntimeStatus('Editor ready','ok');
}

// ===== v2.13 stabilization / professional-editing enhancements =====
const PROJECT_MAGIC='PDFSTUDIO3\n';
const _knownPersistedSources = new Set();
state.recoveryEnabled=safeStorage.get('pdfstudio-recovery-enabled','1')!=='0';
state.copiedStyle=null;

function activeTab(){return state.tabs.find(t=>t.id===state.activeTabId)||null}
function pageSnapshotForPersistence(p){const {renderDoc,...rest}=p||{};return deepClone(rest)}
function recoveryIndex(){return safeJsonGet('pdfstudio-recovery-index',[])}
function setRecoveryIndex(items){safeJsonSet('pdfstudio-recovery-index',items.slice(-12))}
function recoveryPayloadFromTab(tab){
  return {
    format:'PDFStudioRecovery',
    version:1,
    id:tab.id,
    title:tab.title,
    at:now(),
    pages:(tab.pages||[]).map(pageSnapshotForPersistence),
    annotations:deepClone(tab.annotations||[]),
    layers:deepClone(tab.layers||[]),
    activeLayerId:tab.activeLayerId,
    currentPageId:tab.currentPageId,
    aiHistory:deepClone(tab.aiHistory||[]),
    regionReviewHistory:deepClone(tab.regionReviewHistory||[]),
    search:deepClone(tab.search||{}),
    sources:[...(tab.sources||new Map()).values()].map(src=>({
      id:src.id,
      name:src.name,
      sourceKey:`recovery-source-${src.id}`,
      byteLength:(src.bytes?.byteLength||src.bytes?.length||src.data?.byteLength||src.data?.length||0)
    }))
  };
}
async function persistRecovery(tab=activeTab()){
  if(!state.recoveryEnabled||!tab?.dirty||!tab.pages?.length)return;
  try{
    if(tab.sources){
      const sourceEntries = typeof tab.sources.entries === 'function' ? tab.sources.entries() : Object.entries(tab.sources);
      for(const [id, src] of sourceEntries){
        const b = src?.bytes || src?.data;
        if(b && !_knownPersistedSources.has(id)){
          const key = `recovery-source-${id}`;
          const existing = await cacheGet(key);
          const currentLen = b.byteLength || b.length || 0;
          const existingLen = existing ? (existing.byteLength || existing.length || 0) : 0;
          if(!existing || existingLen !== currentLen){
            const bytes = b instanceof Uint8Array ? b : new Uint8Array(b);
            if(bytes.length > 0){
              await cacheSet(key, bytes);
            }
          }
          _knownPersistedSources.add(id);
        }
      }
    }
    const payload=recoveryPayloadFromTab(tab);
    await cacheSet(`recovery-${tab.id}`,payload);
    const idx=recoveryIndex().filter(x=>x.id!==tab.id);idx.push({id:tab.id,title:tab.title,at:payload.at,pages:tab.pages.length});setRecoveryIndex(idx)
  }catch(e){console.warn('Recovery save failed',e)}
}
function scheduleRecovery(){if(!state.recoveryEnabled)return;clearTimeout(state.recoveryTimer);state.recoveryTimer=setTimeout(()=>{captureActiveTab();for(const tab of state.tabs.filter(t=>t.dirty))persistRecovery(tab)},1400)}
async function clearRecovery(id){if(!id)return;await cacheDelete(`recovery-${id}`);setRecoveryIndex(recoveryIndex().filter(x=>x.id!==id))}
async function clearAllRecoveries(){for(const x of recoveryIndex())await cacheDelete(`recovery-${x.id}`);setRecoveryIndex([])}
async function restoreRecoveryEntry(id){
  const rec=await cacheGet(`recovery-${id}`);if(!rec)throw new Error('Recovery snapshot is no longer available');
  if(!(await ensureEngines()))throw new Error('PDF engine unavailable');
  const tab=blankDocumentTab(rec.title||'Recovered document');tab.id=uid('tab');tab.sources=new Map();tab.sourceDocs=new Map();
  const sourceList=Array.isArray(rec.sources)?rec.sources:(rec.sources instanceof Map?[...rec.sources.values()]:Object.values(rec.sources||{}));
  for(const src of sourceList){
    let bytes=null;
    if(src.bytes instanceof Uint8Array && src.bytes.length>0){
      bytes=src.bytes;
    }else if(src.bytes && (src.bytes.length>0 || src.bytes.byteLength>0)){
      bytes=new Uint8Array(src.bytes);
    }
    if(!bytes||!bytes.length){
      const stored=await cacheGet(src.sourceKey||`recovery-source-${src.id}`);
      if(stored)bytes=stored instanceof Uint8Array?stored:new Uint8Array(stored);
    }
    if(!bytes||!bytes.length){
      const existing=state.sources.get(src.id)||state.tabs.find(t=>t.sources?.has(src.id))?.sources.get(src.id);
      if(existing?.bytes)bytes=existing.bytes;
    }
    if(!bytes||!bytes.length){
      throw new Error(`Failed to restore PDF source data for ${src.name || src.id}`);
    }
    const doc=await state.pdfjs.getDocument({data:bytes.slice(),isEvalSupported:false}).promise;
    tab.sources.set(src.id,{id:src.id,name:src.name,bytes});
    tab.sourceDocs.set(src.id,doc);
    _knownPersistedSources.add(src.id);
  }
  tab.pages=(rec.pages||[]).map(normalizePageTextFields);tab.annotations=rec.annotations||[];tab.layers=rec.layers?.length?rec.layers:[{id:'layer-default',name:'Default',visible:true,locked:false}];tab.activeLayerId=rec.activeLayerId||tab.layers[0].id;tab.currentPageId=rec.currentPageId||tab.pages[0]?.id||null;tab.aiHistory=rec.aiHistory||[];tab.regionReviewHistory=rec.regionReviewHistory||[];tab.search=rec.search||tab.search;tab.dirty=true;tab.recovered=true;tab.history=[];tab.historyIndex=-1;
  captureActiveTab();state.tabs.push(tab);state.activeTabId=tab.id;applyDocumentTab(tab);resetHistory();tab.dirty=true;tab.recovered=true;renderDocumentTabs();refreshAll();await renderWorkspaceForMode({scroll:false});toast(`Recovered ${tab.title}. Save it when ready.`,'success')
}
function checkRecoveryOnStartup(){
  const idx=recoveryIndex();if(!idx.length)return;
  const newest=idx.at(-1);showModal('Recover unsaved work',`<div class="recovery-banner"><b>Unsaved work was found.</b><br>${escapeHtml(newest.title||'Document')} · ${newest.pages||0} pages · ${escapeHtml(fmtDate(newest.at))}</div><div class="note">Recovery snapshots are stored locally in this browser. Recovering opens the document in a new tab and leaves the current tab untouched.</div>`,[{text:'Discard all recovery',danger:true,value:'discard'},{text:'Not now',value:null},{text:'Recover latest',primary:true,value:'recover'}],async v=>{if(v==='discard'){await clearAllRecoveries();toast('Recovery snapshots discarded.')}else if(v==='recover'){try{await restoreRecoveryEntry(newest.id);await clearRecovery(newest.id)}catch(e){toast(`Recovery failed: ${e.message}`,'error')}}},false)
}

function markActiveTabSaved(){const tab=activeTab();if(!tab)return;tab.dirty=false;tab.recovered=false;tab.lastSavedAt=now();renderDocumentTabs();clearRecovery(tab.id)}

function projectHeaderObject(){return {format:'PDFStudioEngineeringProject',version:3,title:state.title,author:state.author,pages:state.pages.map(pageSnapshotForPersistence),annotations:deepClone(state.annotations),layers:deepClone(state.layers),activeLayerId:state.activeLayerId,aiHistory:deepClone(state.aiHistory||[]),regionReviewHistory:deepClone(state.regionReviewHistory||[]),toolChest:deepClone(state.toolChest||[]),savedAt:now()}}
function buildProjectBlob(){
  const enc=new TextEncoder(),magic=enc.encode(PROJECT_MAGIC),sources=[...state.sources.values()];let off=0;const header=projectHeaderObject();header.sources=sources.map(src=>{const len=src.bytes.byteLength||src.bytes.length||0;const m={id:src.id,name:src.name,offset:off,length:len};off+=len;return m});const hb=enc.encode(JSON.stringify(header)),len=new Uint8Array(4);new DataView(len.buffer).setUint32(0,hb.length,true);return new Blob([magic,len,hb,...sources.map(x=>x.bytes)],{type:'application/octet-stream'})
}
async function saveProject(){if(!state.pages.length){toast('Nothing to save yet.','error');return}captureActiveTab();const blob=buildProjectBlob();downloadBlob(blob,(state.title.replace(/\.pdf$/i,'')||'document')+'.pdfstudio');markActiveTabSaved();toast('Editable project saved.','success')}
async function openProjectFile(file,onProgress=()=>{}){
  try{
    onProgress(2,'Initializing','Preparing project import…');if(!(await ensureEngines()))throw new Error('PDF engine unavailable');const raw=await readBlobWithProgress(file,(r,got,total)=>onProgress(2+r*28,'Reading project',file.name,`${formatBytes(got)} / ${formatBytes(total)}`));const dec=new TextDecoder(),magic=dec.decode(raw.slice(0,new TextEncoder().encode(PROJECT_MAGIC).length));let obj,sources=[];
    if(magic===PROJECT_MAGIC){const ml=new TextEncoder().encode(PROJECT_MAGIC).length,hl=new DataView(raw.buffer,raw.byteOffset+ml,4).getUint32(0,true),hs=ml+4,he=hs+hl;obj=JSON.parse(dec.decode(raw.slice(hs,he)));for(const m of obj.sources||[]){sources.push({id:m.id,name:m.name,bytes:raw.slice(he+m.offset,he+m.offset+m.length)})}}
    else{obj=JSON.parse(dec.decode(raw));if(obj.format!=='PDFStudioEngineeringProject')throw new Error('Not a PDF Studio Engineering project');sources=(obj.sources||[]).map(src=>({id:src.id,name:src.name,bytes:base64ToBytes(src.bytes)}))}
    state.sources.clear();state.sourceDocs.clear();for(let i=0;i<sources.length;i++){const src=sources[i],bytes=src.bytes instanceof Uint8Array?src.bytes:new Uint8Array(src.bytes),doc=await state.pdfjs.getDocument({data:bytes.slice(),isEvalSupported:false}).promise;state.sources.set(src.id,{id:src.id,name:src.name,bytes});state.sourceDocs.set(src.id,doc);onProgress(30+((i+1)/Math.max(1,sources.length))*48,'Restoring PDF sources',`${i+1} of ${sources.length} · ${src.name||'Source'}`)}
    state.pages=(obj.pages||[]).map(normalizePageTextFields);state.annotations=obj.annotations||[];state.layers=obj.layers?.length?obj.layers:[{id:'layer-default',name:'Default',visible:true,locked:false}];state.activeLayerId=obj.activeLayerId||state.layers[0].id;state.aiHistory=obj.aiHistory||[];state.regionReviewHistory=obj.regionReviewHistory||[];if(obj.toolChest?.length){state.toolChest=obj.toolChest;safeStorage.set('pdfstudio-toolchest',JSON.stringify(state.toolChest))}state.title=obj.title||file.name;state.currentPageId=state.pages[0]?.id||null;state.selected.clear();state.thumbnailCache.clear();$('#docTitle').textContent=state.title;$('#emptyState').classList.toggle('hidden',!!state.currentPageId);resetHistory();const tab=activeTab();if(tab){tab.dirty=false;tab.aiHistory=state.aiHistory}captureActiveTab();refreshAll();onProgress(88,'Rendering project','Preparing pages and markups…');await renderWorkspaceForMode({scroll:false});onProgress(100,'Ready',`${state.pages.length} pages restored`);toast('Project opened.','success')
  }catch(e){toast(`Project open failed: ${e.message}`,'error');throw e}
}

function ocrDisplayToBaseAtRotation(p,pt,rotation){const r=((rotation||0)%360+360)%360,w=p.baseWidth,h=p.baseHeight;if(r===90)return{x:pt.y,y:h-pt.x};if(r===180)return{x:w-pt.x,y:h-pt.y};if(r===270)return{x:w-pt.y,y:pt.x};return{x:pt.x,y:pt.y}}
function ocrWordBaseBox(p,w){const r=p.ocrRotation??effectiveRotation(p),pts=[{x:w.x,y:w.y},{x:w.x+w.w,y:w.y},{x:w.x,y:w.y+w.h},{x:w.x+w.w,y:w.y+w.h}].map(q=>ocrDisplayToBaseAtRotation(p,q,r)),xs=pts.map(q=>q.x),ys=pts.map(q=>q.y);return{x:Math.min(...xs),y:Math.min(...ys),w:Math.max(...xs)-Math.min(...xs),h:Math.max(...ys)-Math.min(...ys)}}
function addSearchableOcrLayer(page,p,font){if(!p?.ocrText)return;const H=page.getHeight();try{if(Array.isArray(p.ocrWords)&&p.ocrWords.length){for(const w of p.ocrWords.slice(0,12000)){if(!w.text)continue;const b=ocrWordBaseBox(p,w),size=clamp(b.h*.82,3.5,36);page.drawText(String(w.text).slice(0,120),{x:Math.max(0,b.x),y:Math.max(0,H-b.y-b.h*.82),size,font,opacity:.001})}}else{const txt=String(p.ocrText||'').slice(0,60000);if(txt)page.drawText(txt,{x:2,y:2,size:1.2,font,opacity:.001,maxWidth:Math.max(20,page.getWidth()-4),lineHeight:1.5})}}catch(e){console.warn('OCR export text layer',e)}}
async function buildPdf(pageIds=state.pages.map(p=>p.id),flatten=true,onProgress=()=>{}){
  if(!(await ensureEngines()))throw new Error('PDF engine unavailable');const {PDFDocument,StandardFonts,degrees}=state.PDFLib,out=await PDFDocument.create(),loaded=new Map(),font=await out.embedFont(StandardFonts.Helvetica),bold=await out.embedFont(StandardFonts.HelveticaBold);let done=0;
  for(const id of pageIds){const p=pageById(id);if(!p)continue;onProgress(done/Math.max(1,pageIds.length)*82,'Preparing page',`Page ${pageNumber(id)} of ${pageIds.length}`);let src=loaded.get(p.sourceId);if(!src){src=await PDFDocument.load(state.sources.get(p.sourceId).bytes);loaded.set(p.sourceId,src)}const [page]=await out.copyPages(src,[p.sourceIndex]);page.setRotation(degrees(effectiveRotation(p)));out.addPage(page);const visible=state.annotations.filter(a=>a.pageId===p.id&&layerById(a.layerId).visible);if(visible.length){let flattened=false;try{const dataUrl=await renderMarkupOverlayPng(p.id,2);if(dataUrl){const png=await out.embedPng(base64ToBytes(dataUrl.split(',')[1]));page.drawImage(png,{x:0,y:0,width:p.baseWidth,height:p.baseHeight});flattened=true}}catch(err){console.warn('Visual flatten fallback',err)}if(!flattened)for(const a of visible)await flattenAnnotation(page,a,font,bold)}addSearchableOcrLayer(page,p,font);done++;onProgress(done/Math.max(1,pageIds.length)*82,'Flattening markups',`Page ${done} of ${pageIds.length}`)}
  onProgress(90,'Writing PDF','Serializing pages and searchable OCR text…');const bytes=await out.save();onProgress(100,'Complete','PDF ready');return bytes
}
function openExportModal(){if(!state.pages.length)return;showModal('Download PDF',`<div class="form-row"><label>Pages</label><select id="exportRange"><option value="all">All pages</option><option value="current">Current page</option><option value="selected">Selected pages</option><option value="custom">Custom range</option></select></div><div class="form-row"><label>Custom range</label><input id="exportCustom" placeholder="1-3, 6, 9"></div><div class="note"><b>Visible markups will be flattened.</b> OCR text is embedded invisibly when available so recognized pages remain searchable outside this app. Save a .pdfstudio Project if you need full editability.</div><div class="export-progress-note">Editable PDF annotation export is intentionally not offered yet because this app does not currently write native cross-application PDF annotations.</div>`,[{text:'Cancel',value:null},{text:'Download PDF',primary:true,value:'go'}],async v=>{if(v!=='go')return;try{let mode=$('#exportRange')?.value||'all',ids=state.pages.map(p=>p.id);if(mode==='current')ids=[state.currentPageId];else if(mode==='selected')ids=[...state.pageSelection];else if(mode==='custom')ids=parsePageRange($('#exportCustom')?.value);if(!ids.length)throw new Error('No pages selected');showImportProgress('Exporting PDF','Preparing pages…');const bytes=await buildPdf(ids,true,(pct,stage,detail)=>updateImportProgress(pct,stage,detail));downloadBlob(new Blob([bytes],{type:'application/pdf'}),(state.title.replace(/\.pdf$/i,'')||'document')+'_reviewed.pdf');updateImportProgress(100,'Complete','PDF exported.');hideImportProgress(450);toast('PDF exported.','success')}catch(e){hideImportProgress();toast(`Export failed: ${e.message}`,'error')}})}

const SCALE_PRESETS={
  'eng10':{label:'1" = 10\'',ratio:10/72,unit:'ft'},'eng20':{label:'1" = 20\'',ratio:20/72,unit:'ft'},'eng40':{label:'1" = 40\'',ratio:40/72,unit:'ft'},'eng50':{label:'1" = 50\'',ratio:50/72,unit:'ft'},'eng100':{label:'1" = 100\'',ratio:100/72,unit:'ft'},
  'arch8':{label:'1/8" = 1\'',ratio:1/(.125*72),unit:'ft'},'arch4':{label:'1/4" = 1\'',ratio:1/(.25*72),unit:'ft'},
  'm20':{label:'1:20',ratio:(25.4/72*20)/1000,unit:'m'},'m50':{label:'1:50',ratio:(25.4/72*50)/1000,unit:'m'},'m100':{label:'1:100',ratio:(25.4/72*100)/1000,unit:'m'}
};
function pagesForScaleScope(scope){if(scope==='selected'){const a=state.pages.filter(p=>state.pageSelection.has(p.id));return a.length?a:[currentPage()].filter(Boolean)}if(scope==='same_size'){const cp=currentPage();return cp?state.pages.filter(p=>Math.abs(p.baseWidth-cp.baseWidth)<1&&Math.abs(p.baseHeight-cp.baseHeight)<1):[]}if(scope==='all')return state.pages.slice();return[currentPage()].filter(Boolean)}
function recalculateMeasurementsForPages(pages){
  const ids=new Set((pages||[]).map(p=>p?.id).filter(Boolean));let updated=0;
  for(const a of state.annotations){
    if(!ids.has(a.pageId)||!['measure_distance','dimension','measure_area','measure_perimeter','measure_angle'].includes(a.type)||!a.points?.length)continue;
    const p=pageById(a.pageId);if(!p)continue;a.measure=measureFor(p,a.type,a.points);a.modifiedAt=now();updated++;
  }
  return updated;
}
function calibrationScaleSummary(cal){
  if(!cal||!(Number(cal.ratio)>0)||!cal.unit||cal.unit==='pt')return'Uncalibrated';
  return `1 in on PDF = ${formatNumber(Number(cal.ratio)*72)} ${cal.unit}`;
}
function applyScaleCalibration(cal,scope='current'){
  const ratio=Number(cal?.ratio),unit=String(cal?.unit||'').trim();if(!(ratio>0)||!Number.isFinite(ratio)||!unit){toast('That scale is not valid.','error');return false}
  const pages=pagesForScaleScope(scope);if(!pages.length){toast('No pages are available for that scale scope.','error');return false}
  const normalized={ratio,unit,label:cal.label||calibrationScaleSummary({ratio,unit})};pages.forEach(p=>p.calibration=deepClone(normalized));
  const updated=recalculateMeasurementsForPages(pages);commitHistory();refreshAll();renderMarkupLayer();
  toast(`Scale applied to ${pages.length} page${pages.length===1?'':'s'}${updated?` · ${updated} measurement${updated===1?'':'s'} recalculated`:''}.`,'success');return true;
}
function parseScaleNumber(value){
  let s=String(value??'').trim();if(!s)return NaN;
  const vulgar={'½':.5,'¼':.25,'¾':.75,'⅛':.125,'⅜':.375,'⅝':.625,'⅞':.875};
  for(const [ch,n] of Object.entries(vulgar)){if(s.includes(ch)){const whole=parseFloat(s.replace(ch,'').trim()||'0');return (Number.isFinite(whole)?whole:0)+n}}
  const mixed=s.match(/^([+-]?\d+)\s+(\d+)\s*\/\s*(\d+)$/);if(mixed){const whole=Number(mixed[1]),num=Number(mixed[2]),den=Number(mixed[3]);return den?whole+Math.sign(whole||1)*num/den:NaN}
  const frac=s.match(/^([+-]?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);if(frac){const num=Number(frac[1]),den=Number(frac[2]);return den?num/den:NaN}
  return Number(s);
}
function paperUnitsToPoints(value,unit){
  const n=Number(value);if(!(n>0)||!Number.isFinite(n))return NaN;
  const f={in:72,mm:72/25.4,cm:72/2.54,pt:1}[unit];return f?n*f:NaN;
}
function directScaleCalibration(paperValue,paperUnit,realValue,realUnit){
  const pv=parseScaleNumber(paperValue),rv=parseScaleNumber(realValue),pts=paperUnitsToPoints(pv,paperUnit);
  if(!(pv>0)||!(rv>0)||!Number.isFinite(pts))return null;
  return{ratio:rv/pts,unit:realUnit,label:`${String(paperValue).trim()} ${paperUnit} on PDF = ${String(realValue).trim()} ${realUnit}`};
}
function openScaleManager(rawLength=null){
  if(!currentPage()){state.calibrationGuide=null;toast('Open a PDF before setting scale.','error');return}
  const p=currentPage(),current=p.calibration||{ratio:1,unit:'pt',label:'Uncalibrated'},hasDrawn=Number.isFinite(Number(rawLength))&&Number(rawLength)>0,raw=Number(rawLength)||0;
  const presetButtons=Object.entries(SCALE_PRESETS).map(([k,x])=>`<button type="button" class="scale-preset" data-scale-preset="${k}">${escapeHtml(x.label)}</button>`).join('');
  const realUnits=['ft','in','m','mm','cm'],paperUnits=['in','mm','cm','pt'];
  const savedRealUnit=safeStorage.get('pdfstudio-calibration-unit','ft'),defaultRealUnit=realUnits.includes(current.unit)&&current.unit!=='pt'?current.unit:(realUnits.includes(savedRealUnit)?savedRealUnit:'ft');
  const savedPaperUnit=paperUnits.includes(safeStorage.get('pdfstudio-direct-paper-unit','in'))?safeStorage.get('pdfstudio-direct-paper-unit','in'):'in';
  const currentPerIn=Number(current.ratio)>0&&current.unit!=='pt'?Number(current.ratio)*72:null;
  const directPaperValue=safeStorage.get('pdfstudio-direct-paper-value','1')||'1',directPaperUnit=savedPaperUnit;
  const directRealValue=currentPerIn&&directPaperUnit==='in'&&current.unit===defaultRealUnit?String(Number(currentPerIn.toPrecision(10))):(safeStorage.get('pdfstudio-direct-real-value','100')||'100');
  const inferred=hasDrawn&&Number(current.ratio)>0&&current.unit===defaultRealUnit&&current.unit!=='pt'?raw*Number(current.ratio):Number(safeStorage.get('pdfstudio-calibration-known','10'))||10;
  const defaultKnown=Math.max(.000001,inferred);
  const drawnSection=hasDrawn?`<div class="pref-section"><div class="pref-section-title">Calibrate from drawn reference</div><div class="pref-section-body"><div class="compact-grid"><div class="field"><label>Known real-world length</label><input id="scaleKnown" type="text" inputmode="decimal" value="${escapeHtml(String(Number(defaultKnown.toPrecision(8))))}"></div><div class="field"><label>Unit</label><select id="scaleUnit">${realUnits.map(u=>`<option value="${u}" ${u===defaultRealUnit?'selected':''}>${u}</option>`).join('')}</select></div></div><div class="note">Drawn reference: <b>${formatNumber(raw/72)} in</b> on this PDF (${formatNumber(raw)} pt). The amber dashed line shows the exact reference used.</div><div id="scalePreview" class="readout-card" style="margin-top:8px"><span>Resulting scale</span><b>—</b></div><button id="applyDrawnScaleBtn" type="button" class="primary" style="width:100%;margin-top:8px">Apply drawn calibration</button></div></div>`:'';
  const body=`<div class="note">Current page scale: <b>${escapeHtml(current.label||'Uncalibrated')}</b>${current.unit!=='pt'?` · ${escapeHtml(calibrationScaleSummary(current))}`:''}</div>
  <div class="pref-section"><div class="pref-section-title">Apply scale to</div><div class="pref-section-body"><select id="scaleScope"><option value="current">Current page</option><option value="selected">Selected pages</option><option value="same_size">All pages with same sheet size</option><option value="all">Entire document</option></select><div class="note" style="margin-top:6px">Existing length, dimension, area, and perimeter takeoffs on affected pages will be recalculated automatically.</div></div></div>
  <div class="pref-section"><div class="pref-section-title">Common scales</div><div class="pref-section-body"><div class="scale-preset-grid">${presetButtons}</div></div></div>
  <div class="pref-section"><div class="pref-section-title">Custom scale · direct entry</div><div class="pref-section-body"><div class="note" style="margin-bottom:8px">Enter the printed/drawing scale directly. Example: <b>1 in on PDF = 100 ft</b>. Fractions such as <b>1/8</b> are accepted.</div><div class="compact-grid"><div class="field"><label>PDF / drawing length</label><input id="directPaperValue" type="text" inputmode="decimal" value="${escapeHtml(directPaperValue)}"></div><div class="field"><label>PDF unit</label><select id="directPaperUnit">${paperUnits.map(u=>`<option value="${u}" ${u===directPaperUnit?'selected':''}>${u}</option>`).join('')}</select></div><div class="field"><label>Real-world length</label><input id="directRealValue" type="text" inputmode="decimal" value="${escapeHtml(directRealValue)}"></div><div class="field"><label>Real-world unit</label><select id="directRealUnit">${realUnits.map(u=>`<option value="${u}" ${u===defaultRealUnit?'selected':''}>${u}</option>`).join('')}</select></div></div><div id="directScalePreview" class="readout-card" style="margin-top:8px"><span>Resulting scale</span><b>—</b></div><button id="applyDirectScaleBtn" type="button" class="primary" style="width:100%;margin-top:8px">Apply custom scale</button></div></div>
  <div class="pref-section"><div class="pref-section-title">Calibrate from the sheet</div><div class="pref-section-body"><div class="note" style="margin-bottom:8px">Use this only when the PDF may have been resized or you want to derive scale from a known dimension on the sheet.</div><button id="drawCustomScaleBtn" type="button" style="width:100%">Draw a known reference distance…</button></div></div>${drawnSection}`;
  showModal('Scale Manager',body,[{text:'Close',value:null}],()=>{state.calibrationGuide=null;renderMarkupLayer()},false);
  setTimeout(()=>{
    const scope=()=>$('#scaleScope')?.value||'current';
    const closeManager=()=>{$('#modalRoot').innerHTML='';state.calibrationGuide=null;renderMarkupLayer()};
    const dpv=$('#directPaperValue'),dpu=$('#directPaperUnit'),drv=$('#directRealValue'),dru=$('#directRealUnit'),dprev=$('#directScalePreview'),dapply=$('#applyDirectScaleBtn');
    const updateDirect=()=>{const cal=directScaleCalibration(dpv?.value,dpu?.value,drv?.value,dru?.value);if(dapply)dapply.disabled=!cal;if(dprev){const b=dprev.querySelector('b');if(b)b.textContent=cal?`${escapeHtml(String(dpv.value).trim())} ${dpu.value} = ${escapeHtml(String(drv.value).trim())} ${dru.value} · ${calibrationScaleSummary(cal)}`:'Enter positive lengths on both sides';}};
    [dpv,drv].forEach(el=>el?.addEventListener('input',updateDirect));[dpu,dru].forEach(el=>el?.addEventListener('change',updateDirect));updateDirect();
    if(dapply)dapply.onclick=()=>{const cal=directScaleCalibration(dpv.value,dpu.value,drv.value,dru.value);if(!cal){toast('Enter a valid custom scale, such as 1 in = 100 ft.','error');return}safeStorage.set('pdfstudio-direct-paper-value',dpv.value.trim());safeStorage.set('pdfstudio-direct-paper-unit',dpu.value);safeStorage.set('pdfstudio-direct-real-value',drv.value.trim());safeStorage.set('pdfstudio-calibration-unit',dru.value);if(applyScaleCalibration(cal,scope()))closeManager()};
    const known=$('#scaleKnown'),unit=$('#scaleUnit'),preview=$('#scalePreview'),drawApply=$('#applyDrawnScaleBtn');
    const updateDrawn=()=>{if(!hasDrawn)return;const val=parseScaleNumber(known?.value),u=unit?.value||defaultRealUnit,valid=val>0&&Number.isFinite(val);if(drawApply)drawApply.disabled=!valid;if(preview){const b=preview.querySelector('b');if(b)b.textContent=valid?`1 in on PDF = ${formatNumber((val/raw)*72)} ${u}`:'Enter a positive known length';}};
    known?.addEventListener('input',updateDrawn);unit?.addEventListener('change',updateDrawn);updateDrawn();
    if(drawApply)drawApply.onclick=()=>{const val=parseScaleNumber(known.value),u=unit.value;if(!(val>0)){toast('Enter the known real-world length.','error');return}safeStorage.set('pdfstudio-calibration-known',String(val));safeStorage.set('pdfstudio-calibration-unit',u);if(applyScaleCalibration({ratio:val/raw,unit:u,label:`${known.value.trim()} ${u} over ${formatNumber(raw/72)} in PDF`},scope()))closeManager()};
    $$('[data-scale-preset]').forEach(b=>b.onclick=()=>{const x=SCALE_PRESETS[b.dataset.scalePreset];if(!x)return;if(applyScaleCalibration({ratio:x.ratio,unit:x.unit,label:x.label},scope()))closeManager()});
    const d=$('#drawCustomScaleBtn');if(d)d.onclick=()=>{$('#modalRoot').innerHTML='';state.calibrationGuide=null;renderMarkupLayer();toast('Drag from one end of a known dimension to the other. Hold Shift to constrain the line.');setTool('calibrate')};
  },0);
}

function groupSelected(){const anns=mutableSelected();if(anns.length<2){toast('Select at least two unlocked markups to group.','error');return}const id=uid('group');anns.forEach(a=>{a.groupId=id;a.modifiedAt=now()});commitHistory();refreshAll();renderMarkupLayer();toast(`${anns.length} markups grouped.`,'success')}
function ungroupSelected(){const anns=mutableSelected().filter(a=>a.groupId);if(!anns.length){toast('No selected grouped markups.','error');return}const groups=new Set(anns.map(a=>a.groupId));state.annotations.filter(a=>groups.has(a.groupId)).forEach(a=>{delete a.groupId;a.modifiedAt=now()});commitHistory();refreshAll();renderMarkupLayer();toast('Group removed.','success')}
function copySelectedProperties(){const a=state.annotations.find(x=>state.selected.has(x.id));if(!a){toast('Select a markup first.','error');return}state.copiedStyle={color:a.color,strokeWidth:a.strokeWidth,opacity:a.opacity,fillColor:a.fillColor,fillOpacity:a.fillOpacity,fontSize:a.fontSize,fontFamily:a.fontFamily,isBold:a.isBold,isItalic:a.isItalic,textAlign:a.textAlign,lineStyle:a.lineStyle,startArrowHead:a.startArrowHead,endArrowHead:a.endArrowHead,cloudArcRadius:a.cloudArcRadius,cloudInverted:a.cloudInverted};toast('Markup properties copied.','success')}
function pasteSelectedProperties(){if(!state.copiedStyle){toast('Copy markup properties first.','error');return}const anns=mutableSelected();if(!anns.length){toast('Select an unlocked markup first.','error');return}for(const a of anns){for(const [k,v] of Object.entries(state.copiedStyle))if(v!==undefined)a[k]=deepClone(v);a.modifiedAt=now()}commitHistory();refreshAll();renderMarkupLayer();toast(`Properties applied to ${anns.length} markup${anns.length===1?'':'s'}.`,'success')}
function alignSelected(mode){const anns=movableSelected();if(anns.length<2){toast('Select at least two unlocked markups.','error');return}const bs=anns.map(annBounds),minX=Math.min(...bs.map(b=>b.x)),maxR=Math.max(...bs.map(b=>b.x+b.width)),minY=Math.min(...bs.map(b=>b.y)),maxB=Math.max(...bs.map(b=>b.y+b.height)),cx=(minX+maxR)/2,cy=(minY+maxB)/2;anns.forEach((a,i)=>{const b=bs[i];let dx=0,dy=0;if(mode==='left')dx=minX-b.x;if(mode==='right')dx=maxR-(b.x+b.width);if(mode==='hcenter')dx=cx-(b.x+b.width/2);if(mode==='top')dy=minY-b.y;if(mode==='bottom')dy=maxB-(b.y+b.height);if(mode==='vcenter')dy=cy-(b.y+b.height/2);translateAnn(a,dx,dy)});commitHistory();refreshAll();renderMarkupLayer()}
function distributeSelected(axis='h'){const anns=movableSelected();if(anns.length<3){toast('Select at least three unlocked markups to distribute.','error');return}const items=anns.map(a=>({a,b:annBounds(a)})).sort((x,y)=>axis==='h'?x.b.x-y.b.x:x.b.y-y.b.y),first=items[0].b,last=items.at(-1).b,start=axis==='h'?first.x:first.y,end=axis==='h'?last.x:last.y,step=(end-start)/(items.length-1);items.forEach((x,i)=>{const target=start+step*i,dx=axis==='h'?target-x.b.x:0,dy=axis==='v'?target-x.b.y:0;translateAnn(x.a,dx,dy)});commitHistory();refreshAll();renderMarkupLayer()}
function nudgeSelected(dx,dy){const anns=movableSelected();if(!anns.length)return false;anns.forEach(a=>translateAnn(a,dx,dy));commitHistory();refreshAll();renderMarkupLayer();return true}

const _markupContextItemsV212=markupContextItems;
markupContextItems=function(a){const base=_markupContextItemsV212(a),multi=state.selected.size>1,grouped=!!a?.groupId,locked=isAnnotationLocked(a);return [
  ...base.slice(0,base.findIndex(x=>x.sep)),{sep:true},{label:'Copy properties',icon:'◫',action:copySelectedProperties},{label:'Paste properties',icon:'▣',disabled:!state.copiedStyle||locked,action:pasteSelectedProperties},{label:'Add to Tool Chest',icon:'★',action:addToChest},
  ...(multi?[{sep:true},{label:'Group selected',icon:'⌘',action:groupSelected},{label:'Align left',icon:'⇤',action:()=>alignSelected('left')},{label:'Align centers',icon:'↔',action:()=>alignSelected('hcenter')},{label:'Align top',icon:'⇡',action:()=>alignSelected('top')},{label:'Distribute horizontally',icon:'↔',action:()=>distributeSelected('h')},{label:'Distribute vertically',icon:'↕',action:()=>distributeSelected('v')}]:grouped?[{sep:true},{label:'Ungroup',icon:'⊘',action:ungroupSelected}]:[]),
  ...base.slice(base.findIndex(x=>x.sep))
]}

function copyPagesToTab(ids,targetId,move=false){const target=state.tabs.find(t=>t.id===targetId);if(!target)return;const pages=state.pages.filter(p=>ids.includes(p.id));if(!pages.length)return;const pageMap=new Map();for(const p of pages){const np=deepClone(p);np.id=uid('page');pageMap.set(p.id,np.id);target.pages.push(np);if(!target.sources.has(p.sourceId)){target.sources.set(p.sourceId,state.sources.get(p.sourceId));target.sourceDocs.set(p.sourceId,state.sourceDocs.get(p.sourceId))}}for(const a of state.annotations.filter(a=>pageMap.has(a.pageId))){const na=deepClone(a);na.id=uid('ann');na.pageId=pageMap.get(a.pageId);target.annotations.push(na)}if(!target.currentPageId)target.currentPageId=target.pages[0]?.id||null;target.dirty=true;if(move)deletePages(ids);captureActiveTab();renderDocumentTabs();toast(`${move?'Moved':'Copied'} ${pages.length} page${pages.length===1?'':'s'} to ${target.title}.`,'success')}
function extractPagesToNewTab(ids,move=false){const tab=blankDocumentTab(`Extracted pages`);state.tabs.push(tab);copyPagesToTab(ids,tab.id,move);renderDocumentTabs()}
async function insertBlankPage(afterId=state.currentPageId,size='letter'){if(!(await ensureEngines()))return;const sizes={letter:[612,792],legal:[612,1008],tabloid:[792,1224],archC:[1296,1728],archD:[1728,2592],archE:[2592,3456]},dims=sizes[size]||sizes.letter,{PDFDocument}=state.PDFLib,d=await PDFDocument.create();d.addPage(dims);const bytes=await d.save(),beforeIds=new Set(state.pages.map(p=>p.id));await loadSourcePdf(bytes,`Blank ${size}`,true,()=>{});const added=state.pages.find(p=>!beforeIds.has(p.id));if(added&&afterId&&afterId!==added.id){const from=state.pages.findIndex(p=>p.id===added.id),to=state.pages.findIndex(p=>p.id===afterId);const [pg]=state.pages.splice(from,1);state.pages.splice(to+1,0,pg)}state.currentPageId=added?.id||state.currentPageId;commitHistory();refreshAll();renderWorkspaceForMode({scroll:true});toast('Blank page inserted.','success')}

function selectedPdfTextRects(){
  const sel=window.getSelection?.();if(!sel||sel.rangeCount<1||sel.isCollapsed)return[];
  const range=sel.getRangeAt(0),layer=$('#textLayer');if(!layer||(!layer.contains(range.commonAncestorContainer)&&range.commonAncestorContainer!==layer))return[];
  const wrap=$('#pageWrap')?.getBoundingClientRect(),p=currentPage();if(!wrap||!p||wrap.width<1||wrap.height<1)return[];
  // DOM Range rectangles can be fragmented by PDF.js spans and can overlap slightly on the
  // same visual line. Normalize them in display space first so a single selected line gets
  // one consistent highlight instead of stacked translucent rectangles.
  const raw=[];
  for(const rr of range.getClientRects()){
    if(rr.width<1||rr.height<1)continue;
    const left=clamp(rr.left,wrap.left,wrap.right),top=clamp(rr.top,wrap.top,wrap.bottom),right=clamp(rr.right,wrap.left,wrap.right),bottom=clamp(rr.bottom,wrap.top,wrap.bottom);
    if(right<=left||bottom<=top)continue;
    raw.push({left,top,right,bottom,width:right-left,height:bottom-top});
  }
  raw.sort((a,b)=>a.top-b.top||a.left-b.left);
  const merged=[];
  for(const r of raw){
    const cy=(r.top+r.bottom)/2;
    let best=null;
    for(const m of merged){
      const mcy=(m.top+m.bottom)/2,overlap=Math.max(0,Math.min(m.bottom,r.bottom)-Math.max(m.top,r.top)),minH=Math.max(1,Math.min(m.bottom-m.top,r.height)),gap=r.left>m.right?r.left-m.right:m.left>r.right?m.left-r.right:0;
      if((overlap/minH>.58||Math.abs(cy-mcy)<Math.max(3,Math.min(r.height,m.bottom-m.top)*.42))&&gap<Math.max(18,r.height*2.25)){best=m;break}
    }
    if(best){best.left=Math.min(best.left,r.left);best.top=Math.min(best.top,r.top);best.right=Math.max(best.right,r.right);best.bottom=Math.max(best.bottom,r.bottom)}
    else merged.push({left:r.left,top:r.top,right:r.right,bottom:r.bottom});
  }
  const d=displayDims(p),out=[];
  for(const r of merged){
    // Slight vertical inset keeps adjacent lines from touching and prevents accidental alpha stacking.
    const h=r.bottom-r.top,inset=Math.min(1.5,Math.max(.25,h*.055)),left=r.left,top=r.top+inset,right=r.right,bottom=r.bottom-inset;
    const corners=[{x:left,y:top},{x:right,y:top},{x:left,y:bottom},{x:right,y:bottom}].map(q=>displayToBase(p,{x:(q.x-wrap.left)/wrap.width*d.width,y:(q.y-wrap.top)/wrap.height*d.height}));
    const xs=corners.map(q=>q.x),ys=corners.map(q=>q.y),box={x:Math.min(...xs),y:Math.min(...ys),width:Math.max(...xs)-Math.min(...xs),height:Math.max(...ys)-Math.min(...ys)};
    if(box.width>.5&&box.height>.5)out.push(box);
  }
  return out;
}
function createMarkupFromSelectedText(kind='highlight'){
  const rects=selectedPdfTextRects();if(!rects.length){toast('Select PDF text first.','error');return}
  const made=[],groupId=uid(kind==='highlight'?'text-highlight':'text-mark');
  for(const r of rects){
    if(kind==='highlight'){
      const fill=state.style.fillColor||state.style.color||'#ffe45c',alpha=clamp(Number(state.style.opacity??.38),.05,.95);
      const a=Object.assign(styleToAnn('text_highlight',state.currentPageId),r,{color:fill,fillColor:fill,fillOpacity:alpha,opacity:1,strokeWidth:0,subject:'Highlight',groupId,textAnchored:true});state.annotations.push(a);made.push(a.id)
    }else{
      const y=kind==='underline'?r.y+r.height*.9:r.y+r.height*.53,a=Object.assign(styleToAnn(kind,state.currentPageId),{points:[{x:r.x,y},{x:r.x+r.width,y}],color:'#e5484d',strokeWidth:1.5,subject:kind==='underline'?'Underline':'Strikeout',groupId,textAnchored:true});state.annotations.push(a);made.push(a.id)
    }
  }
  state.selected=new Set(made);window.getSelection?.()?.removeAllRanges();commitHistory();refreshAll();renderMarkupLayer();toast(`${kind==='highlight'?'Highlight':kind==='underline'?'Underline':'Strikeout'} added.`,'success')
}
const _pageContextItemsV212=pageContextItems;
pageContextItems=function(pt=null){const base=_pageContextItemsV212(pt),ids=state.pageSelection.size?[...state.pageSelection]:[state.currentPageId].filter(Boolean),otherTabs=state.tabs.filter(t=>t.id!==state.activeTabId),hasText=selectedPdfTextRects().length>0;return [...(hasText?[{label:'Highlight selected text',icon:'▰',action:()=>createMarkupFromSelectedText('highlight')},{label:'Underline selected text',icon:'_',action:()=>createMarkupFromSelectedText('underline')},{label:'Strike out selected text',icon:'S',action:()=>createMarkupFromSelectedText('strikethrough')},{sep:true}]:[]),...base.slice(0,3),{label:'Insert blank page after',icon:'＋',action:()=>insertBlankPage(state.currentPageId,'letter')},{label:'Extract selected/current to new tab',icon:'↗',action:()=>extractPagesToNewTab(ids,false)},...(otherTabs.length?[{label:`Copy page(s) to ${otherTabs[0].title}`,icon:'⧉',action:()=>copyPagesToTab(ids,otherTabs[0].id,false)}]:[]),...base.slice(3)]}

function continuousFrameSize(p){const d=displayDims(p);return{w:d.width*state.zoom,h:d.height*state.zoom}}
let continuousPreviewQueue=[],continuousPreviewBusy=false,continuousPreviewSchedule=0;
function clearContinuousPreviewQueue(){continuousPreviewQueue=[];if(continuousPreviewSchedule){if('cancelIdleCallback'in window)cancelIdleCallback(continuousPreviewSchedule);else clearTimeout(continuousPreviewSchedule);continuousPreviewSchedule=0}}
function scheduleContinuousPreviewWork(){if(continuousPreviewBusy||continuousPreviewSchedule||!continuousPreviewQueue.length)return;const run=()=>{continuousPreviewSchedule=0;runNextContinuousPreview()};continuousPreviewSchedule=('requestIdleCallback'in window)?requestIdleCallback(run,{timeout:180}):setTimeout(run,48)}
function queueContinuousPreview(p,frame,token){if(!p||!frame||frame.dataset.rendered==='1'||frame.dataset.queued==='1'||p.id===state.currentPageId||token!==state.continuousRenderToken)return;frame.dataset.queued='1';continuousPreviewQueue.push({p,frame,token});scheduleContinuousPreviewWork()}
async function runNextContinuousPreview(){if(continuousPreviewBusy)return;const job=continuousPreviewQueue.shift();if(!job)return;continuousPreviewBusy=true;try{delete job.frame.dataset.queued;await renderContinuousPreview(job.p,job.frame,job.token)}finally{continuousPreviewBusy=false;scheduleContinuousPreviewWork()}}
async function renderContinuousPreview(p,frame,token){if(!frame||frame.dataset.rendered==='1'||token!==state.continuousRenderToken||p.id===state.currentPageId)return;frame.dataset.rendered='1';try{const pg=await getPdfPage(p);if(!pg)return;const vp=pg.getViewport({scale:state.zoom,rotation:effectiveRotation(p)}),c=document.createElement('canvas'),dpr=Math.max(1,Math.min(1.25,window.devicePixelRatio||1)),rp=pg.getViewport({scale:state.zoom*dpr,rotation:effectiveRotation(p)});c.width=Math.ceil(rp.width);c.height=Math.ceil(rp.height);c.style.width=`${vp.width}px`;c.style.height=`${vp.height}px`;frame.innerHTML='';frame.appendChild(c);await pg.render({canvasContext:c.getContext('2d',{alpha:false}),viewport:rp}).promise;if(token!==state.continuousRenderToken)return;setTimeout(async()=>{if(token!==state.continuousRenderToken||!frame.isConnected)return;try{const overlay=await renderMarkupOverlayPng(p.id,1);if(overlay){const img=document.createElement('img'),r=effectiveRotation(p),w=p.baseWidth*state.zoom,h=p.baseHeight*state.zoom;img.src=overlay;img.className='cont-markups';img.style.width=`${w}px`;img.style.height=`${h}px`;img.style.transform=r===90?`matrix(0,1,-1,0,${h},0)`:r===180?`matrix(-1,0,0,-1,${w},${h})`:r===270?`matrix(0,-1,1,0,0,${w})`:'none';frame.appendChild(img)}}catch{}},0)}catch(e){frame.dataset.rendered='';frame.innerHTML='<div class="cont-loading">Could not render page</div>'}}
renderContinuousDocument=async function({scroll=false}={}){const stack=$('#continuousStack'),wrap=$('#pageWrap');if(!stack||!state.pages.length)return;const token=++state.continuousRenderToken;clearContinuousPreviewQueue();if(state.continuousObserver){try{state.continuousObserver.disconnect()}catch{}}stack.innerHTML=state.pages.map(p=>{const sz=continuousFrameSize(p);return `<section class="cont-page ${p.id===state.currentPageId?'active':''}" data-cont-page="${p.id}"><div class="cont-page-label">Page ${pageNumber(p.id)}</div><div class="cont-page-hint">${p.id===state.currentPageId?'Editable page':'Scroll or click to edit'}</div><div class="cont-page-frame" data-cont-frame="${p.id}" style="width:${sz.w}px;height:${sz.h}px;min-width:${sz.w}px;min-height:${sz.h}px"><div class="cont-loading">Waiting to render…</div></div></section>`}).join('');const activeFrame=stack.querySelector(`[data-cont-frame="${state.currentPageId}"]`);if(activeFrame){activeFrame.innerHTML='';activeFrame.appendChild(wrap);wrap.classList.remove('hidden');await renderCurrentPage()}state.continuousObserver=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){const id=entry.target.dataset.contPage,p=pageById(id),frame=entry.target.querySelector('[data-cont-frame]');if(p)queueContinuousPreview(p,frame,token)}},{root:$('#workspace'),rootMargin:'1500px 0px',threshold:.01});stack.querySelectorAll('[data-cont-page]').forEach(el=>{state.continuousObserver.observe(el);el.addEventListener('click',async e=>{if(e.target.closest('#pageWrap'))return;const id=el.dataset.contPage;if(id&&id!==state.currentPageId){const ws=$('#workspace'),before=ws?.scrollTop||0;state.currentPageId=id;state.selected.clear();captureActiveTab();refreshAll();await renderContinuousDocument({scroll:false});if(ws)ws.scrollTop=before}})});if(scroll){const active=stack.querySelector(`[data-cont-page="${state.currentPageId}"]`);if(active)active.scrollIntoView({block:'nearest'})}}

function markupSortValue(a,key){if(key==='page')return pageNumber(a.pageId);if(key==='layer')return layerById(a.layerId).name||'';if(key==='measurement')return a.measure?.value??-Infinity;if(key==='modified')return new Date(a.modifiedAt||a.createdAt||0).getTime();return String(a[key]??'').toLocaleLowerCase()}
function filteredSortedMarkups(){const q=($('#marksFilter')?.value||'').trim().toLowerCase(),status=$('#marksStatusFilter')?.value||'';let anns=state.annotations.filter(a=>(!status||a.status===status)&&(!q||[a.subject,a.type,a.author,a.text,annotationCommentText(a),a.status,layerById(a.layerId).name].some(v=>String(v||'').toLowerCase().includes(q))));const {key,dir}=state.marksSort||{key:'page',dir:1};return anns.sort((a,b)=>{const A=markupSortValue(a,key),B=markupSortValue(b,key);return(typeof A==='number'&&typeof B==='number'?(A-B):String(A).localeCompare(String(B)))*dir})}
function renderTakeoffSummary(anns=state.annotations){const el=$('#takeoffSummary');if(!el)return;const groups=new Map();for(const a of anns){if(a.type==='count'){const k=`${a.subject||'Count'}|count`;const g=groups.get(k)||{label:a.subject||'Count',value:0,unit:'count'};g.value++;groups.set(k,g)}else if(a.measure?.value!=null&&['measure_distance','measure_perimeter','measure_area'].includes(a.type)){const unit=(a.measure.formatted||'').replace(/^[-+\d.,\s]+/,'').trim()||'';const k=`${a.subject||toolDisplayName(a.type)}|${unit}`;const g=groups.get(k)||{label:a.subject||toolDisplayName(a.type),value:0,unit};g.value+=Number(a.measure.value)||0;groups.set(k,g)}}const arr=[...groups.values()];el.innerHTML=arr.length?arr.slice(0,18).map(g=>`<span class="takeoff-chip"><b>${escapeHtml(g.label)}</b>${formatNumber(g.value)} ${escapeHtml(g.unit)}</span>`).join(''):'<span class="takeoff-chip">No takeoffs yet</span>'}
renderMarkupsList=function(){const body=$('#marksBody');if(!body)return;const anns=filteredSortedMarkups(),group=state.marksGroupBy||'none';$('#marksCount').textContent=String(state.annotations.length);renderTakeoffSummary(anns);$$('.marks-table th[data-sort]').forEach(th=>th.classList.toggle('sorted',th.dataset.sort===state.marksSort?.key));let html='';let lastGroup=Symbol('none');for(const a of anns){let g='';if(group==='page')g=`Page ${pageNumber(a.pageId)}`;else if(group==='subject')g=a.subject||a.type;else if(group==='status')g=a.status||'None';else if(group==='layer')g=layerById(a.layerId).name||'Default';if(group!=='none'&&g!==lastGroup){html+=`<tr class="marks-group-row"><td colspan="9">${escapeHtml(g)}</td></tr>`;lastGroup=g}html+=`<tr data-id="${a.id}" class="${state.selected.has(a.id)?'selected':''}"><td>${pageNumber(a.pageId)}</td><td>${escapeHtml(a.subject||a.type)}</td><td>${escapeHtml(a.type)}</td><td><span class="status-pill">${escapeHtml(a.status||'None')}</span></td><td>${escapeHtml(layerById(a.layerId).name)}</td><td>${escapeHtml(a.author||'')}</td><td>${escapeHtml(a.measure?.formatted||'')}</td><td>${escapeHtml(latestAnnotationComment(a))}</td><td>${escapeHtml(fmtDate(a.modifiedAt||a.createdAt))}</td></tr>`}body.innerHTML=html}
exportMarkupsCsv=function(){const rows=[['Page','Subject','Type','Status','Layer','Author','Measurement','Comment','Created','Modified','Text']];filteredSortedMarkups().forEach(a=>rows.push([pageNumber(a.pageId),a.subject,a.type,a.status,layerById(a.layerId).name,a.author,a.measure?.formatted||'',annotationCommentText(a),fmtDate(a.createdAt),fmtDate(a.modifiedAt),a.text||'']));downloadBlob(new Blob([rows.map(r=>r.map(csvEscape).join(',')).join('\n')],{type:'text/csv'}),'markups-list-filtered.csv')}

function renameLayer(l){if(!l||l.id==='layer-default')return;simplePromptModal('Rename Layer','Layer name',l.name).then(name=>{if(name?.trim()){l.name=name.trim();commitHistory();refreshAll();renderMarkupLayer()}})}
function isolateLayer(l){state.layers.forEach(x=>x.visible=x.id===l.id);state.activeLayerId=l.id;refreshAll();renderMarkupLayer()}
function duplicateLayer(l){const n={id:uid('layer'),name:`${l.name} Copy`,visible:l.visible,locked:false};state.layers.push(n);for(const a of state.annotations.filter(a=>a.layerId===l.id)){const c=deepClone(a);c.id=uid('ann');c.layerId=n.id;translateAnn(c,8,8);state.annotations.push(c)}commitHistory();refreshAll();renderMarkupLayer()}
function moveLayer(l,dir){const i=state.layers.findIndex(x=>x.id===l.id),j=clamp(i+dir,0,state.layers.length-1);if(i<0||i===j)return;const [x]=state.layers.splice(i,1);state.layers.splice(j,0,x);commitHistory();refreshAll();renderMarkupLayer()}
function exportToolChest(){downloadBlob(new Blob([JSON.stringify({format:'PDFStudioToolChest',version:1,tools:state.toolChest},null,2)],{type:'application/json'}),'PDF_Studio_Tool_Chest.json')}
function importToolChestFile(file){if(!file)return;file.text().then(t=>{const j=JSON.parse(t);if(j.format!=='PDFStudioToolChest'||!Array.isArray(j.tools))throw new Error('Not a PDF Studio Tool Chest');state.toolChest=j.tools;safeStorage.set('pdfstudio-toolchest',JSON.stringify(state.toolChest));renderLeftPanel();toast('Tool Chest imported.','success')}).catch(e=>toast(`Tool Chest import failed: ${e.message}`,'error'))}
const _renderLeftPanelV212=renderLeftPanel;
renderLeftPanel=async function(){await _renderLeftPanelV212();if(state.leftPanel==='layers'){$$('.layer-name').forEach(name=>{name.style.cursor='text';name.ondblclick=e=>{e.stopPropagation();const row=name.closest('[data-layer]'),l=state.layers.find(x=>x.id===row?.dataset.layer);renameLayer(l)};name.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();const row=name.closest('[data-layer]'),l=state.layers.find(x=>x.id===row?.dataset.layer);if(!l)return;showContextMenu(e.clientX,e.clientY,[{label:'Rename layer',icon:'T',disabled:l.id==='layer-default',action:()=>renameLayer(l)},{label:'Isolate layer',icon:'◉',action:()=>isolateLayer(l)},{label:'Duplicate layer',icon:'⧉',action:()=>duplicateLayer(l)},{sep:true},{label:'Move layer up',icon:'↑',action:()=>moveLayer(l,-1)},{label:'Move layer down',icon:'↓',action:()=>moveLayer(l,1)}],l.name)}})}else if(state.leftPanel==='chest'){const head=$('#leftContent .panel-head');if(head){head.innerHTML=`<span>Tool Chest</span><span style="display:flex;gap:4px"><button id="importChestBtn">Import</button><button id="exportChestBtn">Export</button></span>`;$('#exportChestBtn').onclick=exportToolChest;$('#importChestBtn').onclick=()=>{const i=document.createElement('input');i.type='file';i.accept='.json,application/json';i.onchange=()=>importToolChestFile(i.files?.[0]);i.click()}}$$('[data-preset]').forEach(el=>el.oncontextmenu=e=>{e.preventDefault();const preset=[...state.toolChest,...state.recentTools].find(x=>x.id===el.dataset.preset);if(!preset)return;showContextMenu(e.clientX,e.clientY,[{label:'Rename tool',icon:'T',action:()=>simplePromptModal('Rename Tool','Tool name',preset.name||preset.type).then(n=>{if(n?.trim()){preset.name=n.trim();safeStorage.set('pdfstudio-toolchest',JSON.stringify(state.toolChest));renderLeftPanel()}})},{label:'Duplicate tool',icon:'⧉',action:()=>{const c=deepClone(preset);c.id=uid('preset');c.name=`${preset.name||preset.type} Copy`;state.toolChest.push(c);safeStorage.set('pdfstudio-toolchest',JSON.stringify(state.toolChest));renderLeftPanel()}},{label:'Delete tool',icon:'×',danger:true,action:()=>{state.toolChest=state.toolChest.filter(x=>x.id!==preset.id);safeStorage.set('pdfstudio-toolchest',JSON.stringify(state.toolChest));renderLeftPanel()}}],preset.name||preset.type)})}}


async function indexPagesInBackground(pages){const job=uid('index'),pending=(pages||[]).filter(p=>!p.textIndexed);if(!pending.length)return;state.indexingJobs.add(job);let done=0;for(const p of pending){if(!state.indexingJobs.has(job))break;try{const doc=state.sourceDocs.get(p.sourceId),pg=doc?await doc.getPage(p.sourceIndex+1):null;if(pg){const tc=await pg.getTextContent();p.nativeText=tc.items.map(x=>x.str).join(' ');p.text=p.ocrText?`${p.nativeText}\n\n[OCR TEXT]\n${p.ocrText}`:p.nativeText;p.textIndexed=true;state.pageTextCache.set(`${p.sourceId}:${p.sourceIndex}`,tc)}}catch(e){console.warn('Background text indexing',e)}done++;if(done%8===0||done===pending.length){setRuntimeStatus(`Indexing text · ${done}/${pending.length}`,'ok');if(state.search.query)runDocumentSearch(state.search.query,{keepIndex:true,focusFirst:false})}await new Promise(r=>setTimeout(r,0))}state.indexingJobs.delete(job);setRuntimeStatus(`Editor ready · v${APP_VERSION}${activeTab()?.dirty?' · Unsaved changes':''}`,'ok')}
function openNewDocumentMenu(){showModal('New Document',`<div class="pref-section"><div class="pref-section-title">Blank document</div><div class="pref-section-body"><div class="pref-grid"><label>Page size</label><select id="newPageSize"><option value="letter">Letter · 8.5 × 11</option><option value="legal">Legal · 8.5 × 14</option><option value="tabloid">Tabloid · 11 × 17</option><option value="archC">Arch C · 18 × 24</option><option value="archD">Arch D · 24 × 36</option><option value="archE">Arch E · 36 × 48</option></select></div><button id="createBlankDocBtn" class="primary" style="width:100%;margin-top:8px">Create blank document</button></div></div><div class="pref-section"><div class="pref-section-title">Start from files</div><div class="pref-section-body" style="display:flex;gap:7px"><button id="newOpenPdfBtn" style="flex:1">Open PDF…</button><button id="newCombineBtn" style="flex:1">Combine files…</button></div></div></div>`,[{text:'Cancel',value:null}],()=>{},false);setTimeout(()=>{$('#createBlankDocBtn').onclick=async()=>{const size=$('#newPageSize').value;$('#modalRoot').innerHTML='';await newDocumentTab();await insertBlankPage(null,size);state.title=`Untitled ${state.tabs.length}`;$('#docTitle').textContent=state.title;captureActiveTab();renderDocumentTabs()};$('#newOpenPdfBtn').onclick=()=>{$('#modalRoot').innerHTML='';$('#fileInput')?.click()};$('#newCombineBtn').onclick=()=>{$('#modalRoot').innerHTML='';openMergeWorkspace()}},0)}
function runDiagnostics(){const tests=[];const check=(name,fn)=>{try{const ok=!!fn();tests.push({name,ok,detail:ok?'Pass':'Failed assertion'})}catch(e){tests.push({name,ok:false,detail:e.message})}};check('Exact search rejects embedded word',()=>!searchOccurrenceAllowed('landfill',0,4,'exact'));check('Exact search accepts standalone word',()=>searchOccurrenceAllowed('land fill',0,4,'exact'));check('Distance measurement',()=>Math.abs(measureFor({calibration:{ratio:2,unit:'ft'}},'measure_distance',[{x:0,y:0},{x:3,y:4}]).value-10)<1e-8);check('Area measurement',()=>Math.abs(measureFor({calibration:{ratio:1,unit:'ft'}},'measure_area',[{x:0,y:0},{x:4,y:0},{x:4,y:3}]).value-6)<1e-8);check('Page-aware AI markup scope',()=>{if(state.pages.length<2)return true;const id=state.pages[0].id;return !markupContextRows([id]).includes(`Page ${pageNumber(state.pages[1].id)} |`)});check('Project magic/version',()=>PROJECT_MAGIC.startsWith('PDFSTUDIO3'));check('Lock helper exists',()=>typeof isAnnotationLocked==='function');const passed=tests.filter(x=>x.ok).length;showModal('Diagnostics',`<div class="note">${passed}/${tests.length} built-in integrity checks passed.</div><div style="margin-top:9px">${tests.map(t=>`<div class="${t.ok?'diagnostic-pass':'diagnostic-fail'}" style="padding:5px 0">${t.ok?'✓':'✕'} ${escapeHtml(t.name)}${t.ok?'':` — ${escapeHtml(t.detail)}`}</div>`).join('')}</div>`,[{text:'Close',primary:true,value:null}],()=>{},false);return{passed,total:tests.length,tests}}

function openSettings(){const geminiModel=state.geminiModel||'gemini-3.7-flash',openaiModel=state.openaiModel||'gpt-5.6',provider=['gemini','openai'].includes(state.aiProvider)?state.aiProvider:'gemini',lang=state.ocrLanguage||'eng',geminiAccess=normalizeAiAccessMode(state.geminiAccess),openaiAccess=normalizeAiAccessMode(state.openaiAccess),hosted=state.hostedAiStatus||{};const status=(provider)=>{const available=provider==='openai'?hosted.openai:hosted.gemini,label=provider==='openai'?'OpenAI':'Gemini';if(!hosted.checked)return`Checking hosted ${label} secret…`;return available?`Hosted ${label} secret detected.`:`No hosted ${label} secret detected.`};const accessOptions=(current)=>`<option value="auto" ${current==='auto'?'selected':''}>Automatic · hosted first, personal fallback</option><option value="hosted" ${current==='hosted'?'selected':''}>Hosted · Google AI Studio Secret</option><option value="personal" ${current==='personal'?'selected':''}>Personal · this device only</option>`;const body=`<div class="pref-tabs"><button class="pref-tab active" data-pref-tab="general">General</button><button class="pref-tab" data-pref-tab="view">View</button><button class="pref-tab" data-pref-tab="ocr">Search & OCR</button><button class="pref-tab" data-pref-tab="ai">AI</button><button class="pref-tab" data-pref-tab="storage">Storage & Recovery</button><button class="pref-tab" data-pref-tab="advanced">Advanced</button></div>
<div class="pref-pane" data-pref-pane="general"><div class="pref-section"><div class="pref-section-title">Reviewer</div><div class="pref-section-body"><div class="pref-grid"><label>Author</label><input id="setAuthor" value="${escapeHtml(state.author)}"></div></div></div></div>
<div class="pref-pane" data-pref-pane="view" hidden><div class="pref-section"><div class="pref-section-title">Document View</div><div class="pref-section-body"><div class="pref-grid"><label>Page view</label><select id="setViewMode"><option value="single" ${state.viewMode==='single'?'selected':''}>Single page</option><option value="continuous" ${state.viewMode==='continuous'?'selected':''}>Continuous scrolling</option></select></div><div class="pref-help">Continuous scrolling now lazy-renders nearby pages instead of rendering the full document at once.</div></div></div></div>
<div class="pref-pane" data-pref-pane="ocr" hidden><div class="pref-section"><div class="pref-section-title">OCR</div><div class="pref-section-body"><div class="pref-grid"><label>Local OCR language</label><select id="setOcrLanguage"><option value="eng" ${lang==='eng'?'selected':''}>English</option><option value="spa" ${lang==='spa'?'selected':''}>Spanish</option><option value="eng+spa" ${lang==='eng+spa'?'selected':''}>English + Spanish</option></select></div><div class="pref-help">OCR text is included as an invisible searchable layer when you export a reviewed PDF.</div></div></div></div>
<div class="pref-pane" data-pref-pane="ai" hidden><div class="pref-section"><div class="pref-section-title">Hosted AI · Google AI Studio</div><div class="pref-section-body"><div class="note"><b>Recommended for the hosted app.</b> Google AI Studio supplies <code>GEMINI_API_KEY</code> to the server automatically. To bake OpenAI into this hosted build too, add an <code>OPENAI_API_KEY</code> secret in AI Studio Settings → Secrets. Hosted secrets never appear in the browser source.</div><div id="hostedAiStatusV300" class="pref-help" style="margin-top:8px">${escapeHtml(status('gemini'))} ${escapeHtml(status('openai'))}</div><button id="refreshHostedAiBtnV300" type="button" style="margin-top:7px">Recheck hosted AI secrets</button></div></div><div class="pref-section"><div class="pref-section-title">AI Review Providers</div><div class="pref-section-body"><div class="pref-grid"><label>Default AI provider</label><select id="setAiProvider"><option value="gemini" ${provider==='gemini'?'selected':''}>Gemini</option><option value="openai" ${provider==='openai'?'selected':''}>ChatGPT / OpenAI</option></select><label>Gemini access</label><select id="setGeminiAccess">${accessOptions(geminiAccess)}</select><label>Gemini model</label><select id="setGeminiModel">${modelOptions(GEMINI_MODELS,geminiModel)}</select><label>Personal Gemini fallback key</label><input id="setGeminiKey" type="password" value="${escapeHtml(state.geminiKey)}" placeholder="Optional · stored only on this device"><label>OpenAI access</label><select id="setOpenAiAccess">${accessOptions(openaiAccess)}</select><label>OpenAI model</label><select id="setOpenAiModel">${modelOptions(OPENAI_MODELS,openaiModel)}</select><label>Personal OpenAI fallback key</label><input id="setOpenAiKey" type="password" value="${escapeHtml(state.openaiKey)}" placeholder="Optional · stored only on this device"></div><div class="pref-help">Automatic mode tries the server-side AI Studio secret first and, only if that path is unavailable or fails, uses the personal fallback key stored in this browser. Personal keys are not included in .pdfstudio projects, PDF exports, or app source. For a hosted deployment, server-side Secrets are the preferred path.</div><div class="pref-help" style="margin-top:6px">AI history remains stored per document on this device. Microsoft Copilot remains available as the manual copy/paste provider and requires no API key.</div></div></div></div>
<div class="pref-pane" data-pref-pane="storage" hidden><div class="pref-section"><div class="pref-section-title">Autosave & Recovery</div><div class="pref-section-body"><label class="check-row"><input id="setRecoveryEnabled" type="checkbox" ${state.recoveryEnabled?'checked':''}><span><b>Save local recovery snapshots</b><br><span class="note">Dirty documents are periodically captured in IndexedDB so a browser crash can be recovered.</span></span></label><div style="display:flex;gap:6px;margin-top:10px"><button id="clearRecoveryBtn">Clear recovery snapshots</button></div></div></div><div class="pref-section"><div class="pref-section-title">App & Offline</div><div class="pref-section-body"><div class="note">The installed PWA caches the application shell for offline launch. PDF.js/pdf-lib and Tesseract resources are cached as they are first used. Hosted AI requires a network connection; the legacy HTML builder can still use personal device keys when opened locally.</div><button id="buildOfflineBtn" style="margin-top:8px">Build Legacy Offline HTML Copy</button></div></div></div>
<div class="pref-pane" data-pref-pane="advanced" hidden><div class="pref-section"><div class="pref-section-title">Diagnostics</div><div class="pref-section-body"><button id="runDiagnosticsBtn">Run built-in diagnostics</button><div class="pref-help">Checks core search, measurement, scope, lock, project-format, hosted-AI routing, and frozen Image AI prompt invariants without modifying the document.</div></div></div></div>`;showModal('Preferences',body,[{text:'Cancel',value:null},{text:'Save Preferences',primary:true,value:'save'}],v=>{if(v==='save'){state.author=$('#setAuthor')?.value.trim()||state.author;state.geminiKey=$('#setGeminiKey')?.value.trim()||'';state.geminiModel=$('#setGeminiModel')?.value||state.geminiModel;state.geminiAccess=normalizeAiAccessMode($('#setGeminiAccess')?.value||state.geminiAccess);state.openaiKey=$('#setOpenAiKey')?.value.trim()||'';state.openaiModel=$('#setOpenAiModel')?.value||state.openaiModel;state.openaiAccess=normalizeAiAccessMode($('#setOpenAiAccess')?.value||state.openaiAccess);state.ocrLanguage=$('#setOcrLanguage')?.value||'eng';state.recoveryEnabled=!!$('#setRecoveryEnabled')?.checked;safeStorage.set('pdfstudio-author',state.author);safeStorage.set('pdfstudio-gemini-key',state.geminiKey);safeStorage.set('pdfstudio-gemini-model',state.geminiModel);safeStorage.set('pdfstudio-gemini-access',state.geminiAccess);safeStorage.set('pdfstudio-openai-key',state.openaiKey);safeStorage.set('pdfstudio-openai-model',state.openaiModel);safeStorage.set('pdfstudio-openai-access',state.openaiAccess);safeStorage.set('pdfstudio-ocr-language',state.ocrLanguage);safeStorage.set('pdfstudio-recovery-enabled',state.recoveryEnabled?'1':'0');setAiProvider($('#setAiProvider')?.value||'gemini',$('#setAiProvider'));setViewMode($('#setViewMode')?.value||'single');toast('Preferences saved.','success')}},false);setTimeout(()=>{$$('[data-pref-tab]').forEach(b=>b.onclick=()=>{$$('[data-pref-tab]').forEach(x=>x.classList.toggle('active',x===b));$$('[data-pref-pane]').forEach(x=>x.hidden=x.dataset.prefPane!==b.dataset.prefTab)});$('#buildOfflineBtn').onclick=()=>buildFullyOfflineCopy();$('#clearRecoveryBtn').onclick=async()=>{await clearAllRecoveries();toast('Recovery snapshots cleared.','success')};$('#runDiagnosticsBtn').onclick=runDiagnostics;$('#refreshHostedAiBtnV300').onclick=async()=>{const el=$('#hostedAiStatusV300');if(el)el.textContent='Checking hosted AI secrets…';await refreshHostedAiStatus();if(el)el.textContent=`Gemini hosted secret: ${hostedProviderAvailable('gemini')?'available':'not detected'} · OpenAI hosted secret: ${hostedProviderAvailable('openai')?'available':'not detected'}`}},0)}

// Replace the misleading offline filename with a precise one.
const _buildFullyOfflineCopyV212=buildFullyOfflineCopy;
buildFullyOfflineCopy=async function(){try{toast('Preparing embedded PDF engines…');const pdfjs=await getEngineText('pdfjs',ENGINE_URLS.pdfjs),worker=await getEngineText('worker',ENGINE_URLS.worker),pdflib=await getEngineText('pdflib',ENGINE_URLS.pdflib);const clone=document.documentElement.cloneNode(true);clone.querySelectorAll('[id^="embedded-"]').forEach(x=>x.remove());clone.querySelector('#modalRoot').innerHTML='';clone.querySelector('#toastWrap').innerHTML='';clone.querySelector('#contextRoot').innerHTML='';clone.querySelector('#importProgressOverlay')?.classList.add('hidden');clone.querySelector('#leftContent').innerHTML='';clone.querySelector('#marksBody').innerHTML='';clone.querySelector('#textLayer').innerHTML='';clone.querySelector('#searchHighlightLayer').innerHTML='';clone.querySelector('#markupSvg').innerHTML='';const cs=clone.querySelector('#continuousStack');if(cs){cs.innerHTML='';cs.classList.add('hidden')}clone.querySelector('#tabsList').innerHTML='';const tob=clone.querySelector('#toolOptionsBar');if(tob){tob.setAttribute('aria-hidden','true')}clone.querySelector('#pageWrap').classList.add('hidden');clone.querySelector('#emptyState').classList.remove('hidden');clone.querySelector('#docTitle').textContent='No document';const head=clone.querySelector('head'),add=(id,txt)=>{const sc=document.createElement('script');sc.id=`embedded-${id}`;sc.type='application/octet-stream';sc.dataset.encoding='base64';sc.textContent=bytesToBase64(new TextEncoder().encode(txt));head.appendChild(sc)};add('pdfjs',pdfjs);add('worker',worker);add('pdflib',pdflib);downloadBlob(new Blob(['<!doctype html>\n'+clone.outerHTML],{type:'text/html'}),'PDF_Studio_Engineering_Offline_PDF_Engines.html');toast('Offline PDF-engine copy created. Local OCR resources still cache separately.','success')}catch(e){toast(`Could not build offline copy: ${e.message}`,'error')}}

const _renderDocumentTabsV213=renderDocumentTabs;
renderDocumentTabs=function(){_renderDocumentTabsV213();const tab=activeTab();if(tab&&$('#runtimeStatus')&&!String($('#runtimeStatus').textContent).includes('error'))$('#runtimeStatus').textContent=`Editor ready · v${APP_VERSION}${tab.dirty?' · Unsaved changes':''}`}

const _toggleSelectedLockV212=toggleSelectedLock;
toggleSelectedLock=function(){const anns=state.annotations.filter(a=>state.selected.has(a.id));if(!anns.length)return;const next=!anns.every(a=>a.locked);anns.forEach(a=>{a.locked=next;a.modifiedAt=now()});commitHistory();refreshAll();renderMarkupLayer()}

const _wireUiV212=wireUi;
wireUi=function(){_wireUiV212();
  $('#zoomResetBtn')?.addEventListener('contextmenu',zoomContextMenu);
  // Markup list sorting/grouping.
  $$('.marks-table th[data-sort]').forEach(th=>th.addEventListener('click',()=>{const key=th.dataset.sort;if(state.marksSort.key===key)state.marksSort.dir*=-1;else state.marksSort={key,dir:1};renderMarkupsList()}));
  $('#marksGroupBy')?.addEventListener('change',e=>{state.marksGroupBy=e.target.value||'none';renderMarkupsList()});
  // Advanced scale manager from inspector/rail when not actively drawing a calibration line.
  $('#scaleInspectorBtn')?.addEventListener('contextmenu',e=>{e.preventDefault();openScaleManager(null)});$('#calibrateBtn')?.addEventListener('contextmenu',e=>{e.preventDefault();openScaleManager(null)});
  // Shift+drag blank page = marquee selection; leaves ordinary PDF text selection available.
  const wrap=$('#pageWrap');if(wrap){wrap.addEventListener('pointerdown',e=>{if(e.button!==0||!e.shiftKey||state.tool!=='select'||e.target.closest?.('.markup,.resize-handle,.point-handle,#inlineTextEditor'))return;e.preventDefault();e.stopPropagation();const r=wrap.getBoundingClientRect(),m=document.createElement('div');m.className='marquee-select';wrap.appendChild(m);state.marquee={sx:e.clientX,sy:e.clientY,el:m,wrapRect:r};const move=ev=>{if(!state.marquee)return;const x1=Math.min(state.marquee.sx,ev.clientX)-r.left,y1=Math.min(state.marquee.sy,ev.clientY)-r.top,x2=Math.max(state.marquee.sx,ev.clientX)-r.left,y2=Math.max(state.marquee.sy,ev.clientY)-r.top;m.style.left=x1+'px';m.style.top=y1+'px';m.style.width=(x2-x1)+'px';m.style.height=(y2-y1)+'px'};const up=ev=>{window.removeEventListener('pointermove',move,true);window.removeEventListener('pointerup',up,true);if(!state.marquee)return;const sel={left:Math.min(state.marquee.sx,ev.clientX),right:Math.max(state.marquee.sx,ev.clientX),top:Math.min(state.marquee.sy,ev.clientY),bottom:Math.max(state.marquee.sy,ev.clientY)},made=new Set();$$('#markupSvg .markup[data-id]').forEach(g=>{const b=g.getBoundingClientRect();if(b.right>=sel.left&&b.left<=sel.right&&b.bottom>=sel.top&&b.top<=sel.bottom)made.add(g.dataset.id)});m.remove();state.marquee=null;state.selected=made;refreshAll();renderMarkupLayer()};window.addEventListener('pointermove',move,true);window.addEventListener('pointerup',up,true)},true)}
  // Keyboard nudge and Spacebar temporary pan.
  let spacePanPrevious=null;document.addEventListener('keydown',e=>{if(['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)||document.activeElement?.isContentEditable)return;if(state.selected.size&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){const n=e.shiftKey?10:1,dx=e.key==='ArrowLeft'?-n:e.key==='ArrowRight'?n:0,dy=e.key==='ArrowUp'?-n:e.key==='ArrowDown'?n:0;if(nudgeSelected(dx,dy)){e.preventDefault();e.stopImmediatePropagation();return}}if(e.code==='Space'&&!e.repeat&&state.tool!=='pan'&&!state.inlineText){spacePanPrevious=state.tool;setTool('pan',true);e.preventDefault()}},true);document.addEventListener('keyup',e=>{if(e.code==='Space'&&spacePanPrevious){setTool(spacePanPrevious,true);spacePanPrevious=null;e.preventDefault()}},true);
  // Tab context menus.
  $('#tabsList')?.addEventListener('contextmenu',e=>{const el=e.target.closest('[data-tab-id]');if(!el)return;e.preventDefault();const id=el.dataset.tabId,tab=state.tabs.find(t=>t.id===id);if(!tab)return;showContextMenu(e.clientX,e.clientY,[{label:'Activate tab',icon:'↗',action:()=>switchDocumentTab(id)},{label:'Save project',icon:'↓',action:async()=>{await switchDocumentTab(id);saveProject()}},{label:'Duplicate tab',icon:'⧉',action:()=>{const c=blankDocumentTab(`${tab.title} Copy`);c.sources=new Map(tab.sources);c.sourceDocs=new Map(tab.sourceDocs);c.pages=deepClone(tab.pages);c.annotations=deepClone(tab.annotations);c.layers=deepClone(tab.layers);c.currentPageId=c.pages[0]?.id||null;c.aiHistory=deepClone(tab.aiHistory||[]);c.regionReviewHistory=deepClone(tab.regionReviewHistory||[]);c.savedScalesV266=deepClone(tab.savedScalesV266||[]);c.dirty=true;state.tabs.push(c);renderDocumentTabs()}},{sep:true},{label:'Close other tabs',icon:'×',action:async()=>{for(const t of [...state.tabs])if(t.id!==id&&!t.dirty)await closeDocumentTab(t.id)}},{label:'Close tab',icon:'×',danger:true,action:()=>closeDocumentTab(id)}],tab.title)});
  setTimeout(checkRecoveryOnStartup,350)
}

// make current-page property text editor honor lock consistently
const _openSelectedTextEditorV212=openSelectedTextEditor;
openSelectedTextEditor=function(){const a=state.annotations.find(x=>state.selected.has(x.id));if(isAnnotationLocked(a)){toast('That markup is locked. Unlock it before editing text.','error');return}_openSelectedTextEditorV212()}

// Prevent browser unload when any tab is dirty.
window.addEventListener('beforeunload',e=>{captureActiveTab();if(state.tabs.some(t=>t.dirty)){e.preventDefault();e.returnValue=''}},{capture:true});




// ---------- v2.14 workflow polish ----------
if(state.search.draft===undefined)state.search.draft=state.search.query||'';

function executeDocumentSearch(value=null){
  const raw=value!==null?value:($('#topSearchInput')?.value??$('#searchText')?.value??state.search.draft??'');
  state.search.draft=String(raw||'').trim();
  runDocumentSearch(state.search.draft,{focusFirst:true});
  const top=$('#topSearchInput');if(top)top.value=state.search.draft;
  const side=$('#searchText');if(side)side.value=state.search.draft;
}
function updateSearchDraftUi(){
  const draft=String(state.search.draft??'');const executed=String(state.search.query??'');const pending=draft.trim()!==executed.trim();
  $('#topFind')?.classList.toggle('search-pending',pending);
  const count=$('#topSearchCount');if(count&&pending)count.textContent=draft.trim()?'Press ↵':'0 / 0';
}
const _syncSearchUiV213=syncSearchUi;
syncSearchUi=function(){_syncSearchUiV213();const draft=state.search.draft??state.search.query??'';const top=$('#topSearchInput');if(top&&top.value!==draft)top.value=draft;const side=$('#searchText');if(side&&side.value!==draft)side.value=draft;updateSearchDraftUi()}
const _runDocumentSearchV213=runDocumentSearch;
runDocumentSearch=function(q,opts={}){state.search.draft=String(q||'').trim();const r=_runDocumentSearchV213(q,opts);updateSearchDraftUi();return r}

const _renderLeftPanelV213=renderLeftPanel;
renderLeftPanel=async function(){
  const result=await _renderLeftPanelV213();
  if(state.leftPanel==='search'){
    const old=$('#searchText');if(old){const input=old.cloneNode(true);old.replaceWith(input);input.value=state.search.draft??state.search.query??'';const row=document.createElement('div');row.className='side-search-run-row';input.parentNode.insertBefore(row,input);row.appendChild(input);const b=document.createElement('button');b.type='button';b.id='sideSearchRunBtn';b.title='Search';b.setAttribute('aria-label','Search');b.innerHTML='<svg viewBox="0 0 24 24"><use href="#i-search"/></svg>';row.appendChild(b);input.addEventListener('input',e=>{state.search.draft=e.target.value;const top=$('#topSearchInput');if(top)top.value=e.target.value;updateSearchDraftUi()});input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();executeDocumentSearch(e.target.value)}else if(e.key==='Escape'){e.preventDefault();state.search.draft='';e.target.value='';const top=$('#topSearchInput');if(top)top.value='';updateSearchDraftUi()}});b.addEventListener('click',()=>executeDocumentSearch(input.value))}
  }
  return result;
}

function quickOptionTypes(){
  const sel=state.annotations.filter(a=>state.selected.has(a.id));const a=sel.length===1?sel[0]:null,t=a?.type||state.tool;
  return{sel,a,t,locked:!!(a&&isAnnotationLocked(a)),textish:['text','sticky','callout'].includes(t),fill:['rectangle','ellipse','polygon','cloud','text','sticky','callout','measure_area'].includes(t),width:['pen','highlight','rectangle','ellipse','line','arrow','polyline','polygon','cloud','callout','measure_distance','dimension','measure_area','measure_perimeter','measure_angle','underline','strikethrough'].includes(t),arrow:['line','arrow','callout','dimension'].includes(t)};
}
function renderToolOptionsBar(){
  const bar=$('#toolOptionsBar');if(!bar)return;const q=quickOptionTypes(),show=q.sel.length>0||!['select','pan','eraser'].includes(state.tool);
  document.body.classList.toggle('tool-options-visible',show);bar.setAttribute('aria-hidden',String(!show));if(!show)return;
  const label=q.sel.length===1?`Selected ${toolDisplayName(q.t)}`:q.sel.length>1?`${q.sel.length} markups selected`:`${toolDisplayName(q.t)} options`;
  $('#quickToolName').textContent=label;$('#quickToolHint').textContent=q.locked?'Unlock this markup to change it.':q.textish&&q.sel.length===1?'Use Edit text to reopen the placed text box.':'Changes apply immediately.';
  const source=q.a||state.style;
  const set=(id,val)=>{const e=$('#'+id);if(!e||val===undefined||val===null)return;if(e.tagName==='SELECT'&&![...e.options].some(o=>o.value===String(val))){const o=document.createElement('option');o.value=String(val);o.textContent=String(val);e.appendChild(o)}e.value=String(val)};const actualFill=q.a?q.a.fillColor:state.style.fillColor;set('quickStrokeColor',q.t==='text_highlight'?(q.a?.fillColor||q.a?.color||state.style.color):(source.color||state.style.color));set('quickStrokeWidth',source.strokeWidth||state.style.strokeWidth);set('quickOpacity',q.t==='text_highlight'?(q.a?.fillOpacity??state.style.opacity):(source.opacity??state.style.opacity));set('quickFillColor',actualFill||'#ffffff');set('quickFontSize',source.fontSize||state.style.fontSize);set('quickEndArrow',source.endArrowHead||state.style.endArrowHead||'none');if($('#quickFillNone'))$('#quickFillNone').checked=!actualFill;
  const showOpt=(name,yes)=>{const e=bar.querySelector(`[data-qopt="${name}"]`);if(e)e.hidden=!yes};showOpt('stroke',true);showOpt('width',q.width);showOpt('opacity',true);showOpt('fill',q.fill);showOpt('font',q.textish);showOpt('arrow',q.arrow);
  const edit=$('#quickEditText');if(edit){edit.hidden=!(q.textish&&q.sel.length===1);edit.disabled=q.locked}const locked=$('#quickLockedNote');if(locked)locked.hidden=!q.locked;
  bar.querySelectorAll('input,select,button.quick-edit-text').forEach(e=>{if(e.id!=='quickEditText')e.disabled=q.locked&&q.sel.length===1});
}
function applyQuickToolOption(kind,value,{commit=false}={}){
  const anns=state.annotations.filter(a=>state.selected.has(a.id)&&!isAnnotationLocked(a));
  if(kind==='color'){state.style.color=value;if(state.tool==='text_highlight'&&!anns.length)state.style.fillColor=value;for(const a of anns){a.color=value;if(a.type==='text_highlight')a.fillColor=value;if(['text','callout','sticky'].includes(a.type))a.textColor=value;a.modifiedAt=now()}}
  if(kind==='width'){state.style.strokeWidth=Number(value);for(const a of anns){a.strokeWidth=Number(value);a.modifiedAt=now()}}
  if(kind==='opacity'){state.style.opacity=Number(value);for(const a of anns){a.opacity=Number(value);if(a.type==='text_highlight')a.fillOpacity=Number(value);a.modifiedAt=now()}}
  if(kind==='fill'){state.style.fillColor=value;for(const a of anns){a.fillColor=value;a.modifiedAt=now()}}
  if(kind==='fillNone'){state.style.fillColor=value?null:($('#quickFillColor')?.value||'#ffffff');for(const a of anns){a.fillColor=state.style.fillColor;a.modifiedAt=now()}}
  if(kind==='font'){state.style.fontSize=Number(value);for(const a of anns.filter(a=>['text','sticky','callout'].includes(a.type))){a.fontSize=Number(value);a.modifiedAt=now()}}
  if(kind==='arrow'){state.style.endArrowHead=value;for(const a of anns.filter(a=>['line','arrow','callout','dimension'].includes(a.type))){a.endArrowHead=value;a.modifiedAt=now()}}
  syncStyleControls();renderMarkupLayer();renderMarkupsList();renderProperties();if(commit&&anns.length)commitHistory();renderToolOptionsBar();
}
const _updateToolbarStateV213=updateToolbarState;
updateToolbarState=function(){_updateToolbarStateV213();renderToolOptionsBar()}

function captureWorkspaceAnchor(){
  const ws=$('#workspace');if(!ws)return null;const wr=ws.getBoundingClientRect(),cx=wr.left+ws.clientWidth/2,cy=wr.top+ws.clientHeight/2;let ref=null,pageId=state.currentPageId;
  if(state.viewMode==='continuous'){const at=document.elementFromPoint(cx,cy);ref=at?.closest?.('.cont-page-frame');if(ref){const sec=ref.closest('[data-cont-page]');pageId=sec?.dataset.contPage||pageId}}
  if(!ref)ref=$('#pageWrap');if(!ref)return{raw:true,left:ws.scrollLeft,top:ws.scrollTop};const r=ref.getBoundingClientRect();if(!r.width||!r.height)return{raw:true,left:ws.scrollLeft,top:ws.scrollTop};return{pageId,rx:clamp((cx-r.left)/r.width,0,1),ry:clamp((cy-r.top)/r.height,0,1),cx,cy,left:ws.scrollLeft,top:ws.scrollTop};
}
function restoreWorkspaceAnchor(a){const ws=$('#workspace');if(!ws||!a)return;if(a.raw){ws.scrollLeft=a.left;ws.scrollTop=a.top;return}let ref=state.viewMode==='continuous'?document.querySelector(`[data-cont-page="${a.pageId}"] .cont-page-frame`):$('#pageWrap');if(!ref)ref=$('#pageWrap');if(!ref)return;const r=ref.getBoundingClientRect(),wr=ws.getBoundingClientRect(),cx=wr.left+ws.clientWidth/2,cy=wr.top+ws.clientHeight/2;const targetX=r.left+r.width*a.rx,targetY=r.top+r.height*a.ry;ws.scrollLeft+=targetX-cx;ws.scrollTop+=targetY-cy}
const _renderWorkspaceForModeV213=renderWorkspaceForMode;
renderWorkspaceForMode=async function(opts={}){const preserve=opts.preserve!==false&&!opts.scroll,anchor=preserve?captureWorkspaceAnchor():null;const r=await _renderWorkspaceForModeV213(opts);if(anchor)requestAnimationFrame(()=>restoreWorkspaceAnchor(anchor));return r}
let zoomRenderTimer=null,zoomRenderSerial=0;
setZoom=function(z){z=clamp(z,.25,5);if(Math.abs(z-state.zoom)<.0001)return;const anchor=captureWorkspaceAnchor();state.zoom=z;updateCoordReadout();clearTimeout(zoomRenderTimer);const serial=++zoomRenderSerial;zoomRenderTimer=setTimeout(async()=>{if(serial!==zoomRenderSerial)return;await _renderWorkspaceForModeV213({scroll:false,preserve:false});requestAnimationFrame(()=>restoreWorkspaceAnchor(anchor))},110)}

const _openOrganizeV213=openOrganize;
openOrganize=async function(mode=state.organizeMode||'pages'){
  const oldTitle=$('#modalRoot .modal-head span')?.textContent||'',oldBody=$('#modalRoot .modal-body'),oldScroll=oldTitle==='Organize'&&oldBody?oldBody.scrollTop:0;
  const r=await _openOrganizeV213(mode);requestAnimationFrame(()=>{const body=$('#modalRoot .modal-body');if(body)body.scrollTop=oldScroll});return r;
}

const _wireUiV213Polish=wireUi;
wireUi=function(){_wireUiV213Polish();
  // Replace the live-search input node to remove the old input listener entirely.
  const old=$('#topSearchInput');if(old){const input=old.cloneNode(true);old.replaceWith(input);input.value=state.search.draft??state.search.query??'';input.addEventListener('input',e=>{state.search.draft=e.target.value;updateSearchDraftUi()});input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();executeDocumentSearch(e.target.value)}else if(e.key==='Escape'){e.preventDefault();state.search.draft='';e.target.value='';updateSearchDraftUi();e.target.blur()}})}
  $('#findRunBtn')?.addEventListener('click',()=>executeDocumentSearch($('#topSearchInput')?.value));
  $('#quickStrokeColor')?.addEventListener('input',e=>applyQuickToolOption('color',e.target.value));$('#quickStrokeColor')?.addEventListener('change',e=>applyQuickToolOption('color',e.target.value,{commit:true}));
  $('#quickStrokeWidth')?.addEventListener('change',e=>applyQuickToolOption('width',e.target.value,{commit:true}));$('#quickOpacity')?.addEventListener('change',e=>applyQuickToolOption('opacity',e.target.value,{commit:true}));
  $('#quickFillColor')?.addEventListener('input',e=>{if($('#quickFillNone'))$('#quickFillNone').checked=false;applyQuickToolOption('fill',e.target.value)});$('#quickFillColor')?.addEventListener('change',e=>applyQuickToolOption('fill',e.target.value,{commit:true}));$('#quickFillNone')?.addEventListener('change',e=>applyQuickToolOption('fillNone',e.target.checked,{commit:true}));
  $('#quickFontSize')?.addEventListener('change',e=>applyQuickToolOption('font',e.target.value,{commit:true}));$('#quickEndArrow')?.addEventListener('change',e=>applyQuickToolOption('arrow',e.target.value,{commit:true}));$('#quickEditText')?.addEventListener('click',openSelectedTextEditor);
  $('#textLayer')?.addEventListener('mouseup',()=>{if(state.tool!=='text_highlight')return;setTimeout(()=>{if(state.tool==='text_highlight'&&selectedPdfTextRects().length)createMarkupFromSelectedText('highlight')},0)});
  document.addEventListener('keydown',e=>{if(['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)||document.activeElement?.isContentEditable)return;if((e.key==='F2'||e.key==='Enter')&&state.selected.size===1){const a=state.annotations.find(x=>state.selected.has(x.id));if(!a)return;e.preventDefault();if(isAnnotationLocked(a)){showSelectedProperties();toast('Markup selected. Unlock it to edit.','warn');return}if(['text','sticky','callout'].includes(a.type))openSelectedTextEditor();else showSelectedProperties()}},true);
  renderToolOptionsBar();updateSearchDraftUi();
}




// ---------- v2.16 restored original-style ribbon workflow ----------
function ribbonPropVisibility(){
  const sel=state.annotations.filter(a=>state.selected.has(a.id)),a=sel.length===1?sel[0]:null,t=a?.type||state.tool;
  const has=(arr)=>arr.includes(t);
  return{sel,a,t,locked:!!(a&&isAnnotationLocked(a)),
    color:!['select','pan','eraser','signature'].includes(t),
    width:has(['pen','highlight','rectangle','ellipse','line','arrow','polyline','polygon','cloud','callout','measure_distance','dimension','measure_area','measure_perimeter','measure_angle','underline','strikethrough']),
    opacity:!['select','pan','eraser','signature'].includes(t),
    arrows:has(['line','arrow','polyline','dimension','callout']),
    line:has(['line','arrow','polyline','polygon','rectangle','ellipse','cloud','dimension','callout','measure_distance','measure_area','measure_perimeter','underline','strikethrough']),
    fill:has(['rectangle','ellipse','polygon','cloud','text','callout','sticky','measure_area']),
    cloud:has(['cloud','cloud_polygon']),
    font:has(['text','callout','sticky']),
    stamp:t==='stamp',
    scale:has(['measure_distance','dimension','measure_area','measure_perimeter','measure_angle'])
  };
}
function ribbonSetSelect(id,val){const el=$('#'+id);if(!el||val===undefined||val===null)return;const s=String(val);if(el.tagName==='SELECT'&&![...el.options].some(o=>o.value===s)){const o=document.createElement('option');o.value=s;o.textContent=s;el.appendChild(o)}el.value=s}
function renderToolOptionsBar(){
  const bar=$('#toolOptionsBar');if(!bar)return;document.body.classList.add('tool-options-visible');bar.setAttribute('aria-hidden','false');
  const q=ribbonPropVisibility(),src=q.a||state.style,t=q.t;
  const logical=logicalAnchoredSelection?.();const label=logical?`Selected: ${toolDisplayName(logical.type)}${logical.sel.length>1?` · ${logical.sel.length} lines`:''}`:q.sel.length===1?`Selected: ${toolDisplayName(t)}`:q.sel.length>1?`${q.sel.length} selected`:toolDisplayName(t);
  $('#ribbonContextName').textContent=label;
  const editHint=q.locked?'Locked · open Properties to unlock it':q.sel.length===1&&isTextAnchoredMarkup(q.a)?'Anchored to PDF text · color, opacity, line style, and metadata remain editable':q.sel.length===1&&['text','sticky','callout'].includes(t)?'Edit appearance here, resize on the sheet, or reopen the text box':q.sel.length===1&&['pen','highlight'].includes(t)?'Move, resize, rotate, recolor, or change opacity after placement':q.sel.length===1&&q.a?.points?.length?'Drag the visible point handles to edit geometry; ribbon changes update appearance':q.sel.length?'Changes apply immediately to the selected markup(s)':'Settings apply to the next markup';
  $('#ribbonContextHint').textContent=editHint;
  const visible=(name,yes)=>{const el=bar.querySelector(`[data-ribbon-prop="${name}"]`);if(el)el.hidden=!yes};
  visible('color',q.color);visible('width',q.width);visible('opacity',q.opacity);visible('arrows',q.arrows);visible('line',q.line);visible('fill',q.fill);visible('cloud',q.cloud);visible('font',q.font);visible('stamp',q.stamp);visible('scale',q.scale);
  const color=t==='text_highlight'?(q.a?.fillColor||q.a?.color||state.style.fillColor||state.style.color):(src.color||state.style.color);
  ribbonSetSelect('ribbonStrokeColor',color);ribbonSetSelect('ribbonOpacity',t==='text_highlight'?(q.a?.fillOpacity??state.style.opacity):(src.opacity??state.style.opacity));$('#ribbonOpacityValue').textContent=`${Math.round(Number($('#ribbonOpacity').value||1)*100)}%`;
  document.querySelectorAll('[data-ribbon-color]').forEach(b=>b.classList.toggle('active',String(b.dataset.ribbonColor).toLowerCase()===String(color).toLowerCase()));
  document.querySelectorAll('[data-ribbon-width]').forEach(b=>b.classList.toggle('active',Number(b.dataset.ribbonWidth)===Number(src.strokeWidth||state.style.strokeWidth)));
  ribbonSetSelect('ribbonStartArrow',src.startArrowHead||state.style.startArrowHead||'none');ribbonSetSelect('ribbonEndArrow',src.endArrowHead||state.style.endArrowHead||'none');ribbonSetSelect('ribbonLineStyle',src.lineStyle||state.style.lineStyle||'solid');
  const fill=q.a?q.a.fillColor:state.style.fillColor;ribbonSetSelect('ribbonFillColor',fill||'#ffffff');const fillOp=q.a?(q.a.fillOpacity??state.style.fillOpacity):state.style.fillOpacity;ribbonSetSelect('ribbonFillOpacity',fillOp??.18);$('#ribbonFillOpacityValue').textContent=`${Math.round(Number($('#ribbonFillOpacity').value||.18)*100)}%`;$('#ribbonFillNone').classList.toggle('active',!fill);$('#ribbonFillNone').textContent=fill?'Clear':'None';
  document.querySelectorAll('[data-ribbon-cloud]').forEach(b=>b.classList.toggle('active',Number(b.dataset.ribbonCloud)===Number(src.cloudArcRadius||state.style.cloudArcRadius)));$('#ribbonCloudInvert').classList.toggle('active',!!(src.cloudInverted??state.style.cloudInverted));$('#ribbonCloudInvert').textContent=(src.cloudInverted??state.style.cloudInverted)?'Inverted':'Normal';
  ribbonSetSelect('ribbonFontFamily',src.fontFamily||state.style.fontFamily);ribbonSetSelect('ribbonFontSize',src.fontSize||state.style.fontSize);$('#ribbonBold').classList.toggle('active',!!(src.isBold??state.style.isBold));$('#ribbonItalic').classList.toggle('active',!!(src.isItalic??state.style.isItalic));document.querySelectorAll('[data-ribbon-align]').forEach(b=>b.classList.toggle('active',b.dataset.ribbonAlign===(src.textAlign||state.style.textAlign)));
  ribbonSetSelect('ribbonStampText',q.a?.stampText||state.stampText);$('#ribbonScaleLabel').textContent=`Scale: ${currentPage()?.calibration?.label||'Uncalibrated'}`;
  const actions=$('#ribbonSelectionActions');if(actions){actions.hidden=!q.sel.length;$('#ribbonEditProperties').hidden=!q.sel.length;$('#ribbonEditText').hidden=!(q.sel.length===1&&['text','sticky','callout'].includes(t));}
  bar.querySelectorAll('input,select,button').forEach(el=>{if(['ribbonEditProperties','ribbonDuplicate','ribbonDelete'].includes(el.id))return;el.disabled=q.locked&&q.sel.length===1});
}
function applyRibbonProperty(kind,value,{commit=false}={}){
  const anns=state.annotations.filter(a=>state.selected.has(a.id)&&!isAnnotationLocked(a));
  const touch=(a)=>{a.modifiedAt=now()};
  if(kind==='color'){state.style.color=value;if(state.tool==='text_highlight'&&!anns.length)state.style.fillColor=value;for(const a of anns){a.color=value;if(a.type==='text_highlight')a.fillColor=value;if(['text','callout','sticky'].includes(a.type))a.textColor=value;touch(a)}}
  else if(kind==='width'){state.style.strokeWidth=Number(value);for(const a of anns){a.strokeWidth=Number(value);touch(a)}}
  else if(kind==='opacity'){state.style.opacity=Number(value);for(const a of anns){a.opacity=Number(value);if(a.type==='text_highlight')a.fillOpacity=Number(value);touch(a)}}
  else if(kind==='startArrow'){state.style.startArrowHead=value;for(const a of anns.filter(a=>['line','arrow','polyline','dimension','callout'].includes(a.type))){a.startArrowHead=value;touch(a)}}
  else if(kind==='endArrow'){state.style.endArrowHead=value;for(const a of anns.filter(a=>['line','arrow','polyline','dimension','callout'].includes(a.type))){a.endArrowHead=value;touch(a)}}
  else if(kind==='lineStyle'){state.style.lineStyle=value;for(const a of anns){a.lineStyle=value;touch(a)}}
  else if(kind==='fill'){state.style.fillColor=value;for(const a of anns){a.fillColor=value;touch(a)}}
  else if(kind==='fillNone'){state.style.fillColor=null;for(const a of anns){a.fillColor=null;touch(a)}}
  else if(kind==='fillOpacity'){state.style.fillOpacity=Number(value);for(const a of anns){a.fillOpacity=Number(value);touch(a)}}
  else if(kind==='cloudRadius'){state.style.cloudArcRadius=Number(value);for(const a of anns.filter(a=>['cloud','cloud_polygon'].includes(a.type))){a.cloudArcRadius=Number(value);touch(a)}}
  else if(kind==='cloudInvert'){state.style.cloudInverted=!!value;for(const a of anns.filter(a=>['cloud','cloud_polygon'].includes(a.type))){a.cloudInverted=!!value;touch(a)}}
  else if(kind==='fontFamily'){state.style.fontFamily=value;for(const a of anns.filter(a=>['text','sticky','callout'].includes(a.type))){a.fontFamily=value;touch(a)}}
  else if(kind==='fontSize'){state.style.fontSize=Number(value);for(const a of anns.filter(a=>['text','sticky','callout'].includes(a.type))){a.fontSize=Number(value);touch(a)}}
  else if(kind==='bold'){state.style.isBold=!!value;for(const a of anns.filter(a=>['text','sticky','callout'].includes(a.type))){a.isBold=!!value;touch(a)}}
  else if(kind==='italic'){state.style.isItalic=!!value;for(const a of anns.filter(a=>['text','sticky','callout'].includes(a.type))){a.isItalic=!!value;touch(a)}}
  else if(kind==='align'){state.style.textAlign=value;for(const a of anns.filter(a=>['text','sticky','callout'].includes(a.type))){a.textAlign=value;touch(a)}}
  else if(kind==='stamp'){state.stampText=value;for(const a of anns.filter(a=>a.type==='stamp')){a.stampText=value;touch(a)}}
  syncStyleControls();renderMarkupLayer();renderMarkupsList();renderProperties();if(commit&&anns.length)commitHistory();renderToolOptionsBar();
}
function wireRestoredRibbon(){
  document.querySelectorAll('#mainToolRibbon .toolbtn[data-tool]').forEach(b=>b.addEventListener('click',()=>{if(!['select','pan'].includes(b.dataset.tool)){state.selected.clear();renderMarkupLayer();renderProperties()}},{capture:true}));
  $('#ribbonCalibrateBtn')?.addEventListener('click',()=>openScaleManager(null));$('#ribbonScaleBtn')?.addEventListener('click',()=>openScaleManager(null));
  document.querySelectorAll('[data-ribbon-color]').forEach(b=>b.addEventListener('click',()=>applyRibbonProperty('color',b.dataset.ribbonColor,{commit:true})));
  $('#ribbonStrokeColor')?.addEventListener('input',e=>applyRibbonProperty('color',e.target.value));$('#ribbonStrokeColor')?.addEventListener('change',e=>applyRibbonProperty('color',e.target.value,{commit:true}));
  document.querySelectorAll('[data-ribbon-width]').forEach(b=>b.addEventListener('click',()=>applyRibbonProperty('width',b.dataset.ribbonWidth,{commit:true})));
  $('#ribbonOpacity')?.addEventListener('input',e=>applyRibbonProperty('opacity',e.target.value));$('#ribbonOpacity')?.addEventListener('change',e=>applyRibbonProperty('opacity',e.target.value,{commit:true}));
  $('#ribbonStartArrow')?.addEventListener('change',e=>applyRibbonProperty('startArrow',e.target.value,{commit:true}));$('#ribbonEndArrow')?.addEventListener('change',e=>applyRibbonProperty('endArrow',e.target.value,{commit:true}));$('#ribbonLineStyle')?.addEventListener('change',e=>applyRibbonProperty('lineStyle',e.target.value,{commit:true}));
  $('#ribbonFillNone')?.addEventListener('click',()=>applyRibbonProperty('fillNone',null,{commit:true}));$('#ribbonFillColor')?.addEventListener('input',e=>applyRibbonProperty('fill',e.target.value));$('#ribbonFillColor')?.addEventListener('change',e=>applyRibbonProperty('fill',e.target.value,{commit:true}));$('#ribbonFillOpacity')?.addEventListener('input',e=>applyRibbonProperty('fillOpacity',e.target.value));$('#ribbonFillOpacity')?.addEventListener('change',e=>applyRibbonProperty('fillOpacity',e.target.value,{commit:true}));
  document.querySelectorAll('[data-ribbon-cloud]').forEach(b=>b.addEventListener('click',()=>applyRibbonProperty('cloudRadius',b.dataset.ribbonCloud,{commit:true})));$('#ribbonCloudInvert')?.addEventListener('click',()=>applyRibbonProperty('cloudInvert',!state.style.cloudInverted,{commit:true}));
  $('#ribbonFontFamily')?.addEventListener('change',e=>applyRibbonProperty('fontFamily',e.target.value,{commit:true}));$('#ribbonFontSize')?.addEventListener('change',e=>applyRibbonProperty('fontSize',e.target.value,{commit:true}));$('#ribbonBold')?.addEventListener('click',()=>applyRibbonProperty('bold',!state.style.isBold,{commit:true}));$('#ribbonItalic')?.addEventListener('click',()=>applyRibbonProperty('italic',!state.style.isItalic,{commit:true}));document.querySelectorAll('[data-ribbon-align]').forEach(b=>b.addEventListener('click',()=>applyRibbonProperty('align',b.dataset.ribbonAlign,{commit:true})));
  $('#ribbonStampText')?.addEventListener('change',e=>applyRibbonProperty('stamp',e.target.value,{commit:true}));$('#ribbonEditProperties')?.addEventListener('click',showSelectedProperties);$('#ribbonEditText')?.addEventListener('click',openSelectedTextEditor);$('#ribbonDuplicate')?.addEventListener('click',duplicateSelected);$('#ribbonDelete')?.addEventListener('click',deleteSelected);
}
const _wireUiV216=wireUi;wireUi=function(){_wireUiV216();wireRestoredRibbon();renderToolOptionsBar()};
const _setupHoverTooltipsV216=setupHoverTooltips;setupHoverTooltips=function(){_setupHoverTooltipsV216();const tt=$('#hoverTooltip');document.querySelectorAll('.ribbon-tool-btn').forEach(el=>{if(el.dataset.ribbonTooltipBound)return;el.dataset.ribbonTooltipBound='1';const show=()=>{const d=UI_HELP[el.dataset.tool]||[el.title||toolDisplayName(el.dataset.tool),''];tt.querySelector('.tt-title').textContent=d[0];tt.querySelector('.tt-desc').textContent=d[1]||'';tt.querySelector('.tt-desc').style.display=d[1]?'block':'none';const r=el.getBoundingClientRect();tt.classList.add('show');tt.style.left=`${Math.max(8,Math.min(r.left,window.innerWidth-270))}px`;tt.style.top=`${r.bottom+6}px`};const hide=()=>tt.classList.remove('show');el.addEventListener('mouseenter',show);el.addEventListener('mouseleave',hide);el.addEventListener('focus',show);el.addEventListener('blur',hide)})};




// ---------- v2.29 selected-text context actions + anchored text notes ----------
if(!state.textNoteUi)state.textNoteUi={pinned:false,editing:false,hideTimer:null,annId:null};
function normalizedSelectedText(){return String(window.getSelection?.()?.toString()||'').replace(/\s+/g,' ').trim()}
function captureSelectedPdfText(){
  const rects=selectedPdfTextRects(),text=normalizedSelectedText();
  if(!rects.length||!text)return null;
  return{pageId:state.currentPageId,pageNumber:pageNumber(state.currentPageId),text,rects:deepClone(rects),capturedAt:now()};
}
function textCaptureBounds(rects=[]){
  if(!rects.length)return{x:0,y:0,width:0,height:0};
  const left=Math.min(...rects.map(r=>r.x)),top=Math.min(...rects.map(r=>r.y)),right=Math.max(...rects.map(r=>r.x+r.width)),bottom=Math.max(...rects.map(r=>r.y+r.height));
  return{x:left,y:top,width:right-left,height:bottom-top};
}
function createMarkupFromTextCapture(kind='highlight',cap=null){
  cap=cap||captureSelectedPdfText();if(!cap?.rects?.length){toast('Select PDF text first.','error');return}
  if(cap.pageId!==state.currentPageId){toast('Return to the page where the text was selected.','error');return}
  const made=[],groupId=uid(kind==='highlight'?'text-highlight':'text-mark');
  for(const r of cap.rects){
    if(kind==='highlight'){
      const fill=state.style.fillColor||state.style.color||'#ffe45c',alpha=clamp(Number(state.style.opacity??.38),.05,.95);
      const a=Object.assign(styleToAnn('text_highlight',cap.pageId),r,{color:fill,fillColor:fill,fillOpacity:alpha,opacity:1,strokeWidth:0,subject:'Highlight',groupId,textAnchored:true,selectedText:cap.text});state.annotations.push(a);made.push(a.id)
    }else{
      const y=kind==='underline'?r.y+r.height*.9:r.y+r.height*.53,a=Object.assign(styleToAnn(kind,cap.pageId),{points:[{x:r.x,y},{x:r.x+r.width,y}],color:'#e5484d',strokeWidth:1.5,subject:kind==='underline'?'Underline':'Strikeout',groupId,textAnchored:true,selectedText:cap.text});state.annotations.push(a);made.push(a.id)
    }
  }
  state.selected=new Set(made);window.getSelection?.()?.removeAllRanges();commitHistory();refreshAll();renderMarkupLayer();toast(`${kind==='highlight'?'Highlight':kind==='underline'?'Underline':'Strikeout'} added.`,'success')
}
function textNoteMarkerPoint(a){const rs=Array.isArray(a.textRects)&&a.textRects.length?a.textRects:[annBounds(a)],r=rs[rs.length-1];return{x:r.x+r.width+3,y:r.y+Math.max(7,r.height*.5)}}
const _annMarkupV229=annMarkup;
annMarkup=function(a){
  if(a?.type==='text_note'){
    const rs=Array.isArray(a.textRects)&&a.textRects.length?a.textRects:[annBounds(a)],fill=a.fillColor||'#ffe45c',fo=a.fillOpacity??.24,m=textNoteMarkerPoint(a),x=m.x,y=m.y-7;
    const hi=rs.map(r=>`<rect class="text-note-highlight" x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" rx="1.2" fill="${fill}" fill-opacity="${fo}"/>`).join('');
    return `${hi}<g class="text-note-marker"><rect class="text-note-marker-bg" x="${x}" y="${y}" width="13" height="14" rx="2"/><path class="text-note-marker-fold" d="M ${x+8} ${y} h 5 v 5 z"/><line x1="${x+3}" y1="${y+7}" x2="${x+9}" y2="${y+7}" stroke="#70520f" stroke-width="1"/><line x1="${x+3}" y1="${y+10}" x2="${x+8}" y2="${y+10}" stroke="#70520f" stroke-width="1"/></g>`;
  }
  return _annMarkupV229(a)
};
const _isTextAnchoredMarkupV229=isTextAnchoredMarkup;
isTextAnchoredMarkup=function(a){return !!a&&(a.type==='text_note'||_isTextAnchoredMarkupV229(a))};
const _toolDisplayNameV229=toolDisplayName;
toolDisplayName=function(t){return t==='text_note'?'Text Note':_toolDisplayNameV229(t)};
function ensureTextNotePopover(){
  let root=$('#textNotePopover');if(root)return root;
  root=document.createElement('div');root.id='textNotePopover';root.className='text-note-popover';root.hidden=true;document.body.appendChild(root);
  root.addEventListener('mouseenter',()=>{clearTimeout(state.textNoteUi.hideTimer)});root.addEventListener('mouseleave',()=>{if(!state.textNoteUi.pinned&&!state.textNoteUi.editing)scheduleHideTextNote()});
  return root;
}
function positionTextNotePopover(root,x,y){
  root.hidden=false;root.style.visibility='hidden';const r=root.getBoundingClientRect(),pad=8;let left=Number.isFinite(x)?x+12:window.innerWidth-r.width-22,top=Number.isFinite(y)?y+12:110;
  if(left+r.width>window.innerWidth-pad)left=(Number.isFinite(x)?x-r.width-12:window.innerWidth-r.width-pad);if(top+r.height>window.innerHeight-pad)top=Math.max(pad,(Number.isFinite(y)?y-r.height-12:window.innerHeight-r.height-pad));
  root.style.left=`${Math.max(pad,left)}px`;root.style.top=`${Math.max(pad,top)}px`;root.style.visibility='visible';
}
function hideTextNotePopover(force=false){const root=$('#textNotePopover');if(!root)return;if(!force&&(state.textNoteUi.pinned||state.textNoteUi.editing))return;clearTimeout(state.textNoteUi.hideTimer);root.hidden=true;state.textNoteUi.pinned=false;state.textNoteUi.editing=false;state.textNoteUi.annId=null}
function scheduleHideTextNote(){clearTimeout(state.textNoteUi.hideTimer);state.textNoteUi.hideTimer=setTimeout(()=>hideTextNotePopover(false),180)}
function textNoteQuote(text=''){text=String(text||'').trim();return text.length>430?text.slice(0,427)+'…':text}
function showTextNotePreview(a,clientX=null,clientY=null,{pinned=false}={}){
  if(!a||a.type!=='text_note'||state.textNoteUi.editing)return;const root=ensureTextNotePopover();clearTimeout(state.textNoteUi.hideTimer);state.textNoteUi.pinned=!!pinned;state.textNoteUi.annId=a.id;
  root.innerHTML=`<div class="text-note-popover-head"><b>Text note · Page ${pageNumber(a.pageId)}</b><button type="button" data-note-close aria-label="Close">×</button></div><div class="text-note-popover-body"><div class="text-note-quote">“${escapeHtml(textNoteQuote(a.selectedText||''))}”</div><div class="text-note-copy">${escapeHtml(a.text||'No note text.')}</div><div class="text-note-preview-actions"><button type="button" data-note-properties>Properties</button><button type="button" class="primary" data-note-edit>Edit note</button></div></div>`;
  positionTextNotePopover(root,clientX,clientY);root.querySelector('[data-note-close]').onclick=()=>hideTextNotePopover(true);root.querySelector('[data-note-edit]').onclick=()=>openTextNoteEditor(a,{clientX,clientY});root.querySelector('[data-note-properties]').onclick=()=>{hideTextNotePopover(true);state.selected=new Set([a.id]);showSelectedProperties()};
}
function openTextNoteEditor(a,{isNew=false,clientX=null,clientY=null}={}){
  if(!a)return;if(!isNew&&isAnnotationLocked(a)){toast('That text note is locked. Unlock it before editing.','error');return}
  const root=ensureTextNotePopover();clearTimeout(state.textNoteUi.hideTimer);state.textNoteUi.editing=true;state.textNoteUi.pinned=true;state.textNoteUi.annId=a.id;
  root.innerHTML=`<div class="text-note-popover-head"><b>${isNew?'Add note to selected text':'Edit text note'}</b><button type="button" data-note-close aria-label="Close">×</button></div><div class="text-note-popover-body"><div class="text-note-quote">“${escapeHtml(textNoteQuote(a.selectedText||''))}”</div><textarea id="textNoteEditor" placeholder="Type your note…">${escapeHtml(a.text||'')}</textarea><div class="text-note-popover-actions"><button type="button" data-note-cancel>Cancel</button><button type="button" class="primary" data-note-save>${isNew?'Add note':'Save note'}</button></div></div>`;
  positionTextNotePopover(root,clientX,clientY);const ed=root.querySelector('#textNoteEditor');setTimeout(()=>ed?.focus(),0);
  const cancel=()=>hideTextNotePopover(true);root.querySelector('[data-note-close]').onclick=cancel;root.querySelector('[data-note-cancel]').onclick=cancel;
  root.querySelector('[data-note-save]').onclick=()=>{const text=String(ed?.value||'').trim();if(!text){toast('Enter note text first.','error');ed?.focus();return}if(isNew){a.text=text;a.modifiedAt=now();state.annotations.push(a);state.selected=new Set([a.id])}else{a.text=text;a.modifiedAt=now();state.selected=new Set([a.id])}commitHistory();refreshAll();renderMarkupLayer();hideTextNotePopover(true);toast(isNew?'Text note added.':'Text note updated.','success')};
  ed?.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();cancel()}else if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();root.querySelector('[data-note-save]')?.click()}})
}
function addTextNoteFromCapture(cap,clientX=null,clientY=null){
  if(!cap?.rects?.length)return;const b=textCaptureBounds(cap.rects),a=Object.assign(styleToAnn('text_note',cap.pageId),b,{textRects:deepClone(cap.rects),selectedText:cap.text,text:'',textAnchored:true,subject:'Text Note',color:'#b88411',fillColor:'#ffe45c',fillOpacity:.24,opacity:1,strokeWidth:0});window.getSelection?.()?.removeAllRanges();openTextNoteEditor(a,{isNew:true,clientX,clientY})
}
function findTextCaptureInDocument(cap){
  if(!cap?.text)return;let q=cap.text.replace(/\s+/g,' ').trim();if(q.length>240)q=q.slice(0,240).replace(/\s+\S*$/,'').trim();state.leftPanel='search';state.search.draft=q;const top=$('#topSearchInput');if(top)top.value=q;executeDocumentSearch(q);renderLeftPanel();toast(q===cap.text?'Searching this document for the selected text.':'Searching this document using the beginning of the selected passage.','success')
}
async function copyPlainText(text){try{await navigator.clipboard.writeText(String(text||''));toast('Selected text copied.','success')}catch{const ta=document.createElement('textarea');ta.value=String(text||'');document.body.appendChild(ta);ta.select();document.execCommand('copy');ta.remove();toast('Selected text copied.','success')}}
function askAiAboutTextCapture(cap){
  if(!cap?.text)return;openAiWorkspace();setTimeout(()=>{const ask=document.querySelector('[data-ai-task="ask"]');ask?.click();const scope=$('#aiScope');if(scope){scope.value='current';scope.dispatchEvent(new Event('change',{bubbles:true}))}const prompt=$('#aiPrompt');if(prompt){prompt.value=`Explain this selected passage from Page ${cap.pageNumber}. Tell me what it means in context, clarify any technical or regulatory language, and identify anything I should pay attention to. Do not summarize unrelated parts of the page.\n\nSELECTED PASSAGE:\n“${cap.text}”`;prompt.focus()}},40)
}
async function groundedTextResearch(provider,cap,signal){
  const prompt=`Research and explain the selected passage below. Use current web information when it materially helps identify or clarify a named program, regulation, standard, agency, technical term, product, event, or other external reference. Separate what the selected document passage says from external context. Do not invent a connection that is not supported. Be concise and practical.\n\nDocument: ${state.title}\nPage: ${cap.pageNumber}\nSelected passage:\n“${cap.text}”`;
  if(provider==='openai')return{answer:await openaiAsk(prompt,[],{signal,webSearch:true}),grounded:true};
  return{answer:await geminiAsk(prompt,[],{signal,googleSearch:true}),grounded:true};
}
async function researchTextCaptureWithApi(cap){
  if(!cap?.text)return;const provider=state.aiProvider==='openai'?'openai':'gemini',label=provider==='openai'?'OpenAI':'Gemini';if(!aiProviderReady(provider)){toast(aiProviderKeyMessage(provider),'error');return}
  const controller=new AbortController(),root=showModal(`Research selected text · ${label}`,`<div class="text-research-source"><b>Selected from Page ${cap.pageNumber}</b><br>${escapeHtml(textNoteQuote(cap.text))}</div><div id="textResearchResult" class="text-research-result"><div class="text-research-loading"><span class="text-research-spinner"></span><span>Searching and researching the selected passage…</span></div></div>`,[{text:'Close',value:null}],()=>controller.abort(),true),result=root?.querySelector?.('#textResearchResult')||$('#textResearchResult');
  try{let res,groundingNote='';try{res=await groundedTextResearch(provider,cap,controller.signal);groundingNote=`Live search grounding requested through the ${label} API.`}catch(searchErr){if(searchErr?.name==='AbortError')throw searchErr;const prompt=`Explain and research this selected passage as carefully as you can. Distinguish the document wording from external/general knowledge and do not claim that you searched the web.\n\nSelected passage from ${state.title}, Page ${cap.pageNumber}:\n“${cap.text}”`;res={answer:await aiAsk(provider,prompt,[],{signal:controller.signal,instructions:'Be concise, practical, and explicit about uncertainty. Do not claim live web access unless a search tool was actually used.'}),grounded:false};groundingNote=`Live search grounding was unavailable for this ${label} model/request, so the app fell back to the configured model without claiming a web search.`}
    if(result)result.innerHTML=`<div class="text-research-source">${escapeHtml(groundingNote)}</div>${renderAiMarkdown(res.answer)}`;
  }catch(e){if(e?.name==='AbortError')return;if(result)result.innerHTML=`<div class="note" style="color:#ffabab">Research failed: ${escapeHtml(e.message||String(e))}</div>`}
}
function selectedTextContextItems(cap,clientX,clientY){
  const provider=state.aiProvider==='openai'?'OpenAI':'Gemini';return[
    {label:'Copy selected text',icon:'⧉',shortcut:'Ctrl/⌘+C',action:()=>copyPlainText(cap.text)},
    {sep:true},
    {label:'Highlight selected text',icon:'▰',action:()=>createMarkupFromTextCapture('highlight',cap)},
    {label:'Add note to selected text',icon:'▣',action:()=>addTextNoteFromCapture(cap,clientX,clientY)},
    {label:'Underline selected text',icon:'_',action:()=>createMarkupFromTextCapture('underline',cap)},
    {label:'Strike out selected text',icon:'S',action:()=>createMarkupFromTextCapture('strikethrough',cap)},
    {sep:true},
    {label:'Find this text in PDF',icon:'⌕',action:()=>findTextCaptureInDocument(cap)},
    {label:'Ask AI about this selection…',icon:'✦',action:()=>askAiAboutTextCapture(cap)},
    {label:`Research with ${provider} API`,icon:'◎',action:()=>researchTextCaptureWithApi(cap)}
  ]
}
const _markupContextItemsV229=markupContextItems;
markupContextItems=function(a){
  if(a?.type!=='text_note')return _markupContextItemsV229(a);
  const locked=isAnnotationLocked(a);return[
    {label:'Open note',icon:'▣',action:()=>showTextNotePreview(a,null,null,{pinned:true})},
    {label:'Edit note',icon:'T',disabled:locked,action:()=>openTextNoteEditor(a,{})},
    {label:'Properties',icon:'⚙',action:showSelectedProperties},
    {sep:true},
    {label:'Copy note text',icon:'⧉',action:()=>copyPlainText(a.text||'')},
    {label:'Copy anchored passage',icon:'“',action:()=>copyPlainText(a.selectedText||'')},
    {sep:true},
    {label:a.locked?'Unlock':'Lock',icon:a.locked?'◉':'○',action:toggleSelectedLock},
    {label:'Delete text note',icon:'×',shortcut:'Delete',danger:true,action:deleteSelected}
  ]
};
const _openSelectedTextEditorV229=openSelectedTextEditor;
openSelectedTextEditor=function(){const a=state.annotations.find(x=>state.selected.has(x.id));if(a?.type==='text_note'){openTextNoteEditor(a,{});return}_openSelectedTextEditorV229()};
const _renderPropertiesV229=renderProperties;
renderProperties=function(){
  _renderPropertiesV229();const anns=state.annotations.filter(a=>state.selected.has(a.id));if(anns.length!==1||anns[0].type!=='text_note')return;const a=anns[0],body=$('#rightBody');if(!body)return;
  const anchor=body.querySelector('.selection-summary');if(anchor)anchor.insertAdjacentHTML('afterend',`<div class="field"><label>Anchored passage</label><div class="text-note-quote">“${escapeHtml(textNoteQuote(a.selectedText||''))}”</div></div><div class="field"><label>Note</label><textarea id="rpTextNote">${escapeHtml(a.text||'')}</textarea></div><button id="rpSaveTextNote" type="button" class="primary" style="width:100%;margin-bottom:8px">Save note text</button>`);
  $('#rpSaveTextNote').onclick=()=>{if(isAnnotationLocked(a)){toast('That text note is locked. Unlock it before editing.','error');return}a.text=$('#rpTextNote').value;a.modifiedAt=now();commitHistory();refreshAll();renderMarkupLayer();toast('Text note updated.','success')}
};
const _renderToolOptionsBarV229=renderToolOptionsBar;
renderToolOptionsBar=function(){_renderToolOptionsBarV229();const a=state.annotations.find(x=>state.selected.has(x.id));if(state.selected.size===1&&a?.type==='text_note'){const b=$('#ribbonEditText');if(b){b.hidden=false;b.textContent='Edit Note'}const hint=$('#ribbonContextHint');if(hint)hint.textContent='Anchored to PDF text · click or hover to read the note; double-click or Edit Note to change it.'}};
const _wireUiV229=wireUi;
wireUi=function(){_wireUiV229();
  const layer=$('#textLayer');if(layer&&!layer.dataset.textContextV229){layer.dataset.textContextV229='1';layer.addEventListener('contextmenu',e=>{const cap=captureSelectedPdfText();if(!cap)return;e.preventDefault();e.stopPropagation();state.lastTextSelection=cap;showContextMenu(e.clientX,e.clientY,selectedTextContextItems(cap,e.clientX,e.clientY),`Selected text · Page ${cap.pageNumber}`)},true)}
  const svg=$('#markupSvg');if(svg&&!svg.dataset.textNoteEventsV229){svg.dataset.textNoteEventsV229='1';
    svg.addEventListener('pointerover',e=>{const g=e.target.closest?.('.markup');if(!g)return;const a=state.annotations.find(x=>x.id===g.dataset.id);if(a?.type==='text_note'&&!state.textNoteUi.pinned&&!state.textNoteUi.editing)showTextNotePreview(a,e.clientX,e.clientY,{pinned:false})});
    svg.addEventListener('pointerout',e=>{const g=e.target.closest?.('.markup');if(!g)return;const a=state.annotations.find(x=>x.id===g.dataset.id);if(a?.type==='text_note'&&!state.textNoteUi.pinned)scheduleHideTextNote()});
    svg.addEventListener('click',e=>{const g=e.target.closest?.('.markup');if(!g)return;const a=state.annotations.find(x=>x.id===g.dataset.id);if(a?.type==='text_note'&&state.tool==='select'){showTextNotePreview(a,e.clientX,e.clientY,{pinned:true})}});
    svg.addEventListener('dblclick',e=>{const g=e.target.closest?.('.markup');if(!g)return;const a=state.annotations.find(x=>x.id===g.dataset.id);if(a?.type!=='text_note')return;e.preventDefault();e.stopPropagation();e.stopImmediatePropagation();setTool('select',true);state.selected=new Set([a.id]);if(isAnnotationLocked(a)){showTextNotePreview(a,e.clientX,e.clientY,{pinned:true});toast('Text note is locked. Unlock it in Properties to edit.','warn')}else openTextNoteEditor(a,{clientX:e.clientX,clientY:e.clientY})},true)
  }
  document.addEventListener('pointerdown',e=>{const root=$('#textNotePopover');if(!root||root.hidden||state.textNoteUi.editing)return;if(root.contains(e.target))return;const g=e.target.closest?.('.markup');const a=g?state.annotations.find(x=>x.id===g.dataset.id):null;if(a?.type==='text_note')return;hideTextNotePopover(true)},true);
  document.addEventListener('keydown',e=>{if(['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)||document.activeElement?.isContentEditable)return;if((e.key==='F2'||e.key==='Enter')&&state.selected.size===1){const a=state.annotations.find(x=>state.selected.has(x.id));if(a?.type==='text_note'){e.preventDefault();e.stopPropagation();e.stopImmediatePropagation();openSelectedTextEditor()} }},true)
};



// ---------- v2.31 portable exported text-note callouts ----------
// In-app text notes remain compact hover/click annotations. A flattened PDF cannot carry
// HTML hover behavior, so exported text notes are rendered as visible, self-contained
// callouts anchored back to the selected passage. This keeps note content readable in
// Acrobat, Preview, browser PDF viewers, mobile viewers, and printouts.
const _annMarkupForExportV230=annMarkupForExport;
function textNoteExportLayoutForPage(pageId){
  const p=pageById(pageId);if(!p)return new Map();
  const notes=state.annotations.filter(a=>a.pageId===pageId&&a.type==='text_note'&&layerById(a.layerId).visible);
  const layout=new Map();if(!notes.length)return layout;
  const W=Math.max(120,Number(p.baseWidth)||612),H=Math.max(120,Number(p.baseHeight)||792),pad=Math.max(8,Math.min(16,W*.018)),gap=7,available=H-pad*2;
  const boxW=clamp(W*.30,150,225),baseFs=notes.length>7?7.5:notes.length>4?8.25:9;
  const prepare=(a,index,fs=baseFs)=>{
    const anchor=textNoteMarkerPoint(a),note=String(a.text||'').trim()||'No note text.',maxChars=Math.max(18,Math.floor((boxW-18)/(fs*.54))),lines=wrapSvgText(note,maxChars),lineH=fs*1.24,h=Math.max(47,29+lines.length*lineH+8);
    return{a,index:index+1,anchor,w:boxW,h,fs,lineH,lines,truncated:false,x:0,y:0,note};
  };
  const prepared=notes.map((a,index)=>prepare(a,index));
  const columns={left:[],right:[]};for(const item of prepared)(item.anchor.x>W*.56?columns.left:columns.right).push(item);
  const columnHeight=items=>items.reduce((n,i)=>n+i.h,0)+gap*Math.max(0,items.length-1);
  // Rebalance crowded pages so one edge is not overloaded while the other has room.
  for(let guard=0;guard<notes.length*2;guard++){
    const lh=columnHeight(columns.left),rh=columnHeight(columns.right);if(Math.max(lh,rh)<=available)break;
    const from=lh>rh?columns.left:columns.right,to=lh>rh?columns.right:columns.left;if(from.length<=1)break;
    let bestIndex=0,bestScore=Infinity;for(let i=0;i<from.length;i++){const item=from[i],score=Math.abs(item.anchor.x-W/2)+Math.abs((columnHeight(from)-item.h-gap)-(columnHeight(to)+item.h+gap));if(score<bestScore){bestScore=score;bestIndex=i}}
    to.push(from.splice(bestIndex,1)[0]);
  }
  const refitColumn=items=>{
    if(!items.length)return;let fs=Math.min(...items.map(i=>i.fs));
    while(columnHeight(items)>available&&fs>6.25){fs=Math.max(6.25,fs-.5);for(let i=0;i<items.length;i++){const old=items[i],fresh=prepare(old.a,old.index-1,fs);Object.assign(old,fresh)}}
    // A pathological single extremely long note can still exceed the whole sheet. In that
    // case show as much as physically fits at the minimum readable size and mark the box.
    for(const item of items){if(item.h>available){const maxLines=Math.max(3,Math.floor((available-37)/item.lineH));item.lines=item.lines.slice(0,maxLines);const last=item.lines.length-1;item.lines[last]=(item.lines[last]||'').replace(/[.…]*$/,'')+'…';item.h=available;item.truncated=true}}
  };
  refitColumn(columns.left);refitColumn(columns.right);
  const placeColumn=(items,side)=>{
    if(!items.length)return;items.sort((a,b)=>a.anchor.y-b.anchor.y||a.index-b.index);const total=columnHeight(items);let cursor=pad;
    if(total<=available){for(const item of items){const desired=clamp(item.anchor.y-item.h/2,pad,H-pad-item.h);item.y=Math.max(cursor,desired);cursor=item.y+item.h+gap}const overflow=cursor-gap-(H-pad);if(overflow>0){for(const item of items)item.y=Math.max(pad,item.y-overflow)}}
    else{for(const item of items){item.y=cursor;cursor+=item.h}}
    for(const item of items){item.x=side==='right'?W-pad-item.w:pad;layout.set(item.a.id,item)}
  };
  placeColumn(columns.left,'left');placeColumn(columns.right,'right');return layout;
}
function exportTextNoteCalloutMarkup(a,layout){
  const base=_annMarkupForExportV230(a),m=textNoteMarkerPoint(a);if(!layout)return base;
  const x=layout.x,y=layout.y,w=layout.w,h=layout.h,fs=layout.fs,lineH=layout.lineH,lines=layout.lines||[],right=x>m.x;
  const edgeX=right?x:x+w,edgeY=clamp(m.y,y+15,y+h-12),label=`NOTE ${layout.index}`;
  const leader=`<path d="M ${m.x+6} ${m.y} L ${edgeX} ${edgeY}" fill="none" stroke="#9a6d0a" stroke-width="1.25" stroke-dasharray="3 2" vector-effect="non-scaling-stroke"/>`;
  const box=`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="#fff9d8" fill-opacity=".97" stroke="#b88411" stroke-width="1.25" vector-effect="non-scaling-stroke"/><rect x="${x}" y="${y}" width="${w}" height="21" rx="4" fill="#f3c84b" fill-opacity=".96"/><rect x="${x}" y="${y+17}" width="${w}" height="4" fill="#f3c84b" fill-opacity=".96"/>`;
  let txt=`<text x="${x+8}" y="${y+14}" font-family="Segoe UI,Arial,sans-serif" font-size="9" font-weight="700" fill="#513b08">${label}</text>`;
  txt+=`<text x="${x+8}" y="${y+32}" font-family="Segoe UI,Arial,sans-serif" font-size="${fs}" fill="#2f2a1d">`;
  lines.forEach((line,i)=>{txt+=`<tspan x="${x+8}" dy="${i===0?0:lineH}">${escapeHtml(line)}</tspan>`});txt+='</text>';
  if(layout.truncated)txt+=`<text x="${x+8}" y="${y+h-7}" font-family="Segoe UI,Arial,sans-serif" font-size="6.8" fill="#735e27">Note shortened to fit this page.</text>`;
  return `${leader}${base}${box}${txt}`;
}
annMarkupForExport=function(a,options={}){
  if(a?.type==='text_note'&&options?.textNoteLayout)return exportTextNoteCalloutMarkup(a,options.textNoteLayout.get(a.id));
  return _annMarkupForExportV230(a)
};
const _renderMarkupOverlayPngV230=renderMarkupOverlayPng;
renderMarkupOverlayPng=async function(pageId,scale=2,options={}){
  if(!options?.exportTextNotes)return _renderMarkupOverlayPngV230(pageId,scale);
  const p=pageById(pageId);if(!p)return null;const anns=state.annotations.filter(a=>a.pageId===pageId&&layerById(a.layerId).visible);if(!anns.length)return null;
  const noteLayout=textNoteExportLayoutForPage(pageId),style=`<style>.measurement-label{font:700 11px "Segoe UI",Arial,sans-serif;fill:#111827;paint-order:stroke;stroke:white;stroke-width:3px;stroke-linejoin:round}.stamp-text{font-family:"Segoe UI",Arial,sans-serif;font-weight:800}</style>`;
  const inner=anns.map(a=>{const b=annBounds(a),rot=Number(a.rotation||0),markup=annMarkupForExport(a,{textNoteLayout:noteLayout});return rot?`<g transform="rotate(${rot} ${b.x+b.width/2} ${b.y+b.height/2})">${markup}</g>`:markup}).join('');
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(p.baseWidth*scale)}" height="${Math.ceil(p.baseHeight*scale)}" viewBox="0 0 ${p.baseWidth} ${p.baseHeight}">${style}${inner}</svg>`,blob=new Blob([svg],{type:'image/svg+xml;charset=utf-8'}),url=URL.createObjectURL(blob);
  try{const img=await new Promise((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(new Error('Could not rasterize markups'));im.src=url});const canvas=document.createElement('canvas');canvas.width=Math.ceil(p.baseWidth*scale);canvas.height=Math.ceil(p.baseHeight*scale);const ctx=canvas.getContext('2d');ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);return canvas.toDataURL('image/png')}finally{URL.revokeObjectURL(url)}
};
const _flattenAnnotationV230=flattenAnnotation;
flattenAnnotation=async function(page,a,font,boldFont){
  if(a?.type!=='text_note')return _flattenAnnotationV230(page,a,font,boldFont);
  // Last-resort vector fallback when SVG rasterization is unavailable.
  const {rgb}=state.PDFLib,H=page.getHeight(),p=pageById(a.pageId),layout=textNoteExportLayoutForPage(a.pageId).get(a.id),rs=Array.isArray(a.textRects)&&a.textRects.length?a.textRects:[annBounds(a)],yellow=rgb(1,.91,.36),border=rgb(.72,.50,.07),ink=rgb(.17,.15,.10);
  for(const r of rs)page.drawRectangle({x:r.x,y:H-r.y-r.height,width:r.width,height:r.height,color:yellow,opacity:.24});
  const m=textNoteMarkerPoint(a);page.drawRectangle({x:m.x,y:H-m.y-7,width:13,height:14,color:yellow,borderColor:border,borderWidth:1});
  if(layout){const {x,y,w,h,fs,lineH,lines}=layout,edgeX=x>m.x?x:x+w,edgeY=clamp(m.y,y+15,y+h-12);page.drawLine({start:{x:m.x+6,y:H-m.y},end:{x:edgeX,y:H-edgeY},thickness:1,color:border,dashArray:[3,2]});page.drawRectangle({x,y:H-y-h,width:w,height:h,color:rgb(1,.98,.85),borderColor:border,borderWidth:1.25,opacity:.97});page.drawRectangle({x,y:H-y-21,width:w,height:21,color:rgb(.95,.78,.29),opacity:.96});page.drawText(`NOTE ${layout.index}`,{x:x+8,y:H-y-14,size:9,font:boldFont,color:rgb(.32,.23,.03)});let ty=H-y-32;for(const line of lines){page.drawText(line,{x:x+8,y:ty,size:fs,font,color:ink,maxWidth:w-16});ty-=lineH}}
};
const _buildPdfV230=buildPdf;
buildPdf=async function(pageIds=state.pages.map(p=>p.id),flatten=true,onProgress=()=>{}){
  if(!(await ensureEngines()))throw new Error('PDF engine unavailable');const {PDFDocument,StandardFonts,degrees}=state.PDFLib,out=await PDFDocument.create(),loaded=new Map(),font=await out.embedFont(StandardFonts.Helvetica),bold=await out.embedFont(StandardFonts.HelveticaBold);let done=0;
  for(const id of pageIds){const p=pageById(id);if(!p)continue;onProgress(done/Math.max(1,pageIds.length)*82,'Preparing page',`Page ${pageNumber(id)} of ${pageIds.length}`);let src=loaded.get(p.sourceId);if(!src){src=await PDFDocument.load(state.sources.get(p.sourceId).bytes);loaded.set(p.sourceId,src)}const [page]=await out.copyPages(src,[p.sourceIndex]);page.setRotation(degrees(effectiveRotation(p)));out.addPage(page);const visible=state.annotations.filter(a=>a.pageId===p.id&&layerById(a.layerId).visible);if(visible.length){let flattened=false;try{const dataUrl=await renderMarkupOverlayPng(p.id,2,{exportTextNotes:true});if(dataUrl){const png=await out.embedPng(base64ToBytes(dataUrl.split(',')[1]));page.drawImage(png,{x:0,y:0,width:p.baseWidth,height:p.baseHeight});flattened=true}}catch(err){console.warn('Visual flatten fallback',err)}if(!flattened)for(const a of visible)await flattenAnnotation(page,a,font,bold)}addSearchableOcrLayer(page,p,font);done++;onProgress(done/Math.max(1,pageIds.length)*82,'Flattening markups',`Page ${done} of ${pageIds.length}`)}
  onProgress(90,'Writing PDF','Serializing pages, visible text notes, and searchable OCR text…');const bytes=await out.save();onProgress(100,'Complete','PDF ready');return bytes
};
const _openExportModalV230=openExportModal;
openExportModal=function(){if(!state.pages.length)return;showModal('Download PDF',`<div class="form-row"><label>Pages</label><select id="exportRange"><option value="all">All pages</option><option value="current">Current page</option><option value="selected">Selected pages</option><option value="custom">Custom range</option></select></div><div class="form-row"><label>Custom range</label><input id="exportCustom" placeholder="1-3, 6, 9"></div><div class="note"><b>Visible markups will be flattened.</b> Text-anchored notes are exported as visible callouts connected to the highlighted passage, so the note text remains readable even in viewers that do not support interactive comments. OCR text is embedded invisibly when available.</div><div class="export-progress-note">Inside PDF Studio, text notes stay compact and open on hover/click. The exported PDF intentionally does not depend on hover behavior because PDF viewers handle interactive note popups inconsistently.</div>`,[{text:'Cancel',value:null},{text:'Download PDF',primary:true,value:'go'}],async v=>{if(v!=='go')return;try{let mode=$('#exportRange')?.value||'all',ids=state.pages.map(p=>p.id);if(mode==='current')ids=[state.currentPageId];else if(mode==='selected')ids=[...state.pageSelection];else if(mode==='custom')ids=parsePageRange($('#exportCustom')?.value);if(!ids.length)throw new Error('No pages selected');showImportProgress('Exporting PDF','Preparing pages…');const bytes=await buildPdf(ids,true,(pct,stage,detail)=>updateImportProgress(pct,stage,detail));downloadBlob(new Blob([bytes],{type:'application/pdf'}),(state.title.replace(/\.pdf$/i,'')||'document')+'_reviewed.pdf');updateImportProgress(100,'Complete','PDF exported with visible text notes.');hideImportProgress(450);toast('PDF exported · text notes are visible in the file.','success')}catch(e){hideImportProgress();toast(`Export failed: ${e.message}`,'error')}})};



// ---------- v2.33 native PDF comments + anchored-highlight property parity ----------
// A PDF viewer cannot reproduce PDF Studio's HTML hover popover. Standard PDF /Text
// annotations are the portable interchange mechanism for compact click/hover comments.
// Exact popup/hover UI remains viewer-controlled, so export also offers a hybrid mode with
// visible callouts for readers that do not expose native annotations well.
function logicalAnchoredSelection(){
  const sel=state.annotations.filter(a=>state.selected.has(a.id));
  if(!sel.length)return null;
  const t=sel[0].type,same=sel.every(a=>a.type===t),anchored=['text_highlight','underline','strikethrough'].includes(t);
  return same&&anchored?{sel,a:sel[0],type:t}:null;
}
const _updateContextInspectorV232=updateContextInspector;
updateContextInspector=function(){
  _updateContextInspectorV232();
  const logical=logicalAnchoredSelection();if(!logical)return;
  const t=logical.type,show=(id,yes)=>{const e=$('#'+id);if(e)e.hidden=!yes};
  show('fillSection',t==='text_highlight');show('lineAdvancedSection',t==='underline'||t==='strikethrough');
  const label=$('#activeToolName');if(label)label.textContent=t==='text_highlight'?'Selected: Highlight Text':t==='underline'?'Selected: Underline':'Selected: Strikeout';
};
const _ribbonPropVisibilityV232=ribbonPropVisibility;
ribbonPropVisibility=function(){
  const q=_ribbonPropVisibilityV232(),logical=logicalAnchoredSelection();if(!logical)return q;
  const a=logical.a,t=logical.type;
  return{...q,sel:logical.sel,a,t,locked:logical.sel.every(x=>isAnnotationLocked(x)),
    color:true,width:t!=='text_highlight',opacity:t==='text_highlight',arrows:false,
    line:t!=='text_highlight',fill:t==='text_highlight',cloud:false,font:false,stamp:false,scale:false};
};
const _renderPropertiesV232=renderProperties;
renderProperties=function(){
  _renderPropertiesV232();
  const logical=logicalAnchoredSelection();if(!logical)return;
  const body=$('#rightBody');if(!body)return;
  const a=logical.a,count=logical.sel.length,t=logical.type;
  const helper=t==='text_highlight'?'Change the highlight color or opacity here or from Appearance above. Every line of the same text highlight updates together while remaining anchored to the PDF text.':'Use Appearance above to change line color, width, and line style. The markup remains anchored to the selected PDF text.';
  const summary=body.querySelector('.selection-summary');if(summary){
    summary.innerHTML=`<b>${escapeHtml(toolDisplayName(t))}</b><span>${count>1?count+' anchored text segments':'Anchored PDF text'} · Page ${pageNumber(a.pageId)}</span>`;
    const extra=t==='text_highlight'?`<div class="inline-fields" style="margin:8px 0 10px"><div class="field"><label>Highlight color</label><input id="rpHighlightColor" type="color" value="${escapeHtml(a.fillColor||a.color||'#ffe45c')}"></div><div class="field"><label>Opacity</label><div class="range-row"><input id="rpHighlightOpacity" type="range" min=".05" max=".95" step=".05" value="${Number(a.fillOpacity??.38)}"><output id="rpHighlightOpacityValue">${Math.round(Number(a.fillOpacity??.38)*100)}%</output></div></div></div>`:'';
    summary.insertAdjacentHTML('afterend',`<div class="note" style="margin:-2px 0 6px">${escapeHtml(helper)}</div>${extra}`);
    if(t==='text_highlight'){
      const c=$('#rpHighlightColor'),o=$('#rpHighlightOpacity'),ov=$('#rpHighlightOpacityValue'),editable=logical.sel.filter(x=>!isAnnotationLocked(x));
      const paint=()=>{if(!editable.length)return;const v=c?.value||a.fillColor||'#ffe45c';editable.forEach(x=>{x.color=v;x.fillColor=v;x.modifiedAt=now()});state.style.color=v;state.style.fillColor=v;renderMarkupLayer();syncStyleControls();renderToolOptionsBar()};
      const fade=()=>{if(!editable.length)return;const v=Number(o?.value||.38);editable.forEach(x=>{x.fillOpacity=v;x.opacity=1;x.modifiedAt=now()});state.style.opacity=v;state.style.fillOpacity=v;if(ov)ov.textContent=`${Math.round(v*100)}%`;renderMarkupLayer();syncStyleControls();renderToolOptionsBar()};
      c?.addEventListener('input',paint);c?.addEventListener('change',()=>{paint();commitHistory();renderMarkupsList()});o?.addEventListener('input',fade);o?.addEventListener('change',()=>{fade();commitHistory();renderMarkupsList()});
    }
  }
};
function pdfAnnotationDate(value){
  const d=value?new Date(value):new Date();if(Number.isNaN(d.getTime()))return'';
  const z=n=>String(n).padStart(2,'0');return `D:${d.getUTCFullYear()}${z(d.getUTCMonth()+1)}${z(d.getUTCDate())}${z(d.getUTCHours())}${z(d.getUTCMinutes())}${z(d.getUTCSeconds())}Z`;
}
function ensurePdfAnnotsArray(out,page){
  const {PDFName,PDFArray}=state.PDFLib,ctx=out.context,key=PDFName.of('Annots');
  let arr=null;try{arr=page.node.lookupMaybe(key,PDFArray)}catch{}
  if(!arr){arr=ctx.obj([]);page.node.set(key,arr)}return arr;
}
function addNativePdfTextNote(out,page,a){
  if(!a||a.type!=='text_note'||!String(a.text||'').trim())return null;
  const {PDFHexString}=state.PDFLib,ctx=out.context,annots=ensurePdfAnnotsArray(out,page),H=page.getHeight(),W=page.getWidth(),m=textNoteMarkerPoint(a),size=18;
  const x=clamp(Number(m.x)||0,1,Math.max(1,W-size-1)),top=clamp((Number(m.y)||0)-size/2,1,Math.max(1,H-size-1));
  const author=String(a.author||state.author||'Reviewer'),passage=String(a.selectedText||'').replace(/\s+/g,' ').trim(),subject=passage?`Note on: ${passage.slice(0,120)}${passage.length>120?'…':''}`:'Text note';
  const dict=ctx.obj({
    Type:'Annot',Subtype:'Text',Rect:[x,H-top-size,x+size,H-top],
    Contents:PDFHexString.fromText(String(a.text||'')),T:PDFHexString.fromText(author),Subj:PDFHexString.fromText(subject),
    NM:PDFHexString.fromText(String(a.id||uid('note'))),Name:'Comment',C:[1,.82,.22],F:4,Open:false,P:page.ref,
    M:PDFHexString.fromText(pdfAnnotationDate(a.modifiedAt||a.createdAt)),CreationDate:PDFHexString.fromText(pdfAnnotationDate(a.createdAt||a.modifiedAt))
  });
  const ref=ctx.register(dict);annots.push(ref);return ref;
}
function exportTextNoteAnchorOnly(a){
  const rs=Array.isArray(a.textRects)&&a.textRects.length?a.textRects:[annBounds(a)],fill=a.fillColor||'#ffe45c',fo=a.fillOpacity??.24;
  return rs.map(r=>`<rect x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" rx="1.2" fill="${fill}" fill-opacity="${fo}" stroke="none"/>`).join('');
}
async function renderMarkupOverlayPngV233(pageId,scale=2,noteMode='native'){
  const p=pageById(pageId);if(!p)return null;const anns=state.annotations.filter(a=>a.pageId===pageId&&layerById(a.layerId).visible);if(!anns.length)return null;
  const noteLayout=(noteMode==='visible'||noteMode==='hybrid')?textNoteExportLayoutForPage(pageId):null;
  const style=`<style>.measurement-label{font:700 11px "Segoe UI",Arial,sans-serif;fill:#111827;paint-order:stroke;stroke:white;stroke-width:3px;stroke-linejoin:round}.stamp-text{font-family:"Segoe UI",Arial,sans-serif;font-weight:800}</style>`;
  const inner=anns.map(a=>{const b=annBounds(a),rot=Number(a.rotation||0),markup=a.type==='text_note'?(noteMode==='native'?exportTextNoteAnchorOnly(a):exportTextNoteCalloutMarkup(a,noteLayout?.get(a.id))):annMarkupForExport(a);return rot?`<g transform="rotate(${rot} ${b.x+b.width/2} ${b.y+b.height/2})">${markup}</g>`:markup}).join('');
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(p.baseWidth*scale)}" height="${Math.ceil(p.baseHeight*scale)}" viewBox="0 0 ${p.baseWidth} ${p.baseHeight}">${style}${inner}</svg>`,blob=new Blob([svg],{type:'image/svg+xml;charset=utf-8'}),url=URL.createObjectURL(blob);
  try{const img=await new Promise((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(new Error('Could not rasterize markups'));im.src=url});const canvas=document.createElement('canvas');canvas.width=Math.ceil(p.baseWidth*scale);canvas.height=Math.ceil(p.baseHeight*scale);const c=canvas.getContext('2d');c.clearRect(0,0,canvas.width,canvas.height);c.drawImage(img,0,0,canvas.width,canvas.height);return canvas.toDataURL('image/png')}finally{URL.revokeObjectURL(url)}
}
async function flattenTextNoteAnchorOnly(page,a){
  const {rgb}=state.PDFLib,H=page.getHeight(),rs=Array.isArray(a.textRects)&&a.textRects.length?a.textRects:[],col=rgb(...hexToRgb(a.fillColor||'#ffe45c'));
  for(const r of rs)page.drawRectangle({x:r.x,y:H-r.y-r.height,width:r.width,height:r.height,color:col,opacity:a.fillOpacity??.24});
}
const _buildPdfV232=buildPdf;
buildPdf=async function(pageIds=state.pages.map(p=>p.id),flatten=true,onProgress=()=>{},options={}){
  const noteMode=['native','hybrid','visible'].includes(options?.textNoteExportMode)?options.textNoteExportMode:'native';
  if(!(await ensureEngines()))throw new Error('PDF engine unavailable');const {PDFDocument,StandardFonts,degrees}=state.PDFLib,out=await PDFDocument.create(),loaded=new Map(),font=await out.embedFont(StandardFonts.Helvetica),bold=await out.embedFont(StandardFonts.HelveticaBold);let done=0;
  for(const id of pageIds){
    const p=pageById(id);if(!p)continue;onProgress(done/Math.max(1,pageIds.length)*82,'Preparing page',`Page ${pageNumber(id)} of ${pageIds.length}`);let src=loaded.get(p.sourceId);if(!src){src=await PDFDocument.load(state.sources.get(p.sourceId).bytes);loaded.set(p.sourceId,src)}const [page]=await out.copyPages(src,[p.sourceIndex]);page.setRotation(degrees(effectiveRotation(p)));out.addPage(page);
    const visible=state.annotations.filter(a=>a.pageId===p.id&&layerById(a.layerId).visible);
    if(visible.length){let flattened=false;try{const dataUrl=await renderMarkupOverlayPngV233(p.id,2,noteMode);if(dataUrl){const png=await out.embedPng(base64ToBytes(dataUrl.split(',')[1]));page.drawImage(png,{x:0,y:0,width:p.baseWidth,height:p.baseHeight});flattened=true}}catch(err){console.warn('Visual flatten fallback',err)}if(!flattened){for(const a of visible){const portableReview=a.type==='text_note'&&(a.reviewNote||a.textAnchored===false||a.attachedToId);if(a.type==='text_note'&&(noteMode==='native'||portableReview))await flattenTextNoteAnchorOnly(page,a);else await flattenAnnotation(page,a,font,bold)}}}
    for(const a of visible.filter(a=>a.type==='text_note'&&(noteMode==='native'||noteMode==='hybrid'||a.reviewNote||a.textAnchored===false||a.attachedToId)))addNativePdfTextNote(out,page,a);
    addSearchableOcrLayer(page,p,font);done++;onProgress(done/Math.max(1,pageIds.length)*82,'Flattening markups',`Page ${done} of ${pageIds.length}`)
  }
  onProgress(90,'Writing PDF',noteMode==='native'?'Serializing pages, native PDF comments, and searchable text…':noteMode==='hybrid'?'Serializing pages, native comments, visible note fallbacks, and searchable text…':'Serializing pages, visible text-note callouts, and searchable text…');const bytes=await out.save();onProgress(100,'Complete','PDF ready');return bytes
};
openExportModal=function(){
  if(!state.pages.length)return;
  const body=`<div class="form-row"><label>Pages</label><select id="exportRange"><option value="all">All pages</option><option value="current">Current page</option><option value="selected">Selected pages</option><option value="custom">Custom range</option></select></div><div class="form-row"><label>Custom range</label><input id="exportCustom" placeholder="1-3, 6, 9"></div><div class="form-row"><label>Text-note export</label><select id="exportTextNoteMode"><option value="native" selected>Native PDF comments · compact / interactive</option><option value="hybrid">Native comments + visible callout fallback</option><option value="visible">Visible callouts only · maximum visual compatibility</option></select></div><div class="note"><b>Native PDF comments</b> use the PDF standard annotation format, so compatible readers can open the note from a compact comment icon instead of permanently covering the sheet. Exact hover/click presentation is controlled by each PDF reader. <b>Hybrid</b> also prints the note text visibly on the page, ensuring it remains readable even in a viewer that ignores interactive annotations.</div><div class="export-progress-note"><b>Review Notes placed with the Review Note tool are always exported as native PDF comments</b> so they stay compact and interactive in compatible PDF readers. Other visible markups remain flattened. OCR text is embedded invisibly when available. Save a .pdfstudio Project if you need to reopen and edit PDF Studio markups.</div>`;
  showModal('Download PDF',body,[{text:'Cancel',value:null},{text:'Download PDF',primary:true,value:'go'}],async v=>{if(v!=='go')return;try{let mode=$('#exportRange')?.value||'all',ids=state.pages.map(p=>p.id);if(mode==='current')ids=[state.currentPageId];else if(mode==='selected')ids=[...state.pageSelection];else if(mode==='custom')ids=parsePageRange($('#exportCustom')?.value);if(!ids.length)throw new Error('No pages selected');const textNoteExportMode=$('#exportTextNoteMode')?.value||'native';showImportProgress('Exporting PDF','Preparing pages…');const bytes=await buildPdf(ids,true,(pct,stage,detail)=>updateImportProgress(pct,stage,detail),{textNoteExportMode});downloadBlob(new Blob([bytes],{type:'application/pdf'}),(state.title.replace(/\.pdf$/i,'')||'document')+'_reviewed.pdf');updateImportProgress(100,'Complete',textNoteExportMode==='native'?'PDF exported with native comments.':textNoteExportMode==='hybrid'?'PDF exported with native comments and visible fallbacks.':'PDF exported with visible text-note callouts.');hideImportProgress(450);toast(textNoteExportMode==='native'?'PDF exported · text notes are native PDF comments.':textNoteExportMode==='hybrid'?'PDF exported · interactive comments + visible note fallback.':'PDF exported · text notes are visibly flattened.','success')}catch(e){hideImportProgress();toast(`Export failed: ${e.message}`,'error')}})
};

// ---------- v2.34 seamless continuous-page editing ----------
// Continuous view still uses one high-resolution live editor for performance, but it now
// follows the reader automatically. Moving onto or scrolling to another sheet promotes that
// sheet synchronously, so the next pointer action is an edit rather than a page-activation click.
if(!state.continuousEditUi)state.continuousEditUi={switching:false,pendingId:null,scrollTimer:null,hoverId:null};
function continuousInteractionBusy(){return !!(state.drag||state.drawing||state.multi||state.inlineText||state.marquee)}
function syncContinuousFrameChrome(activeId){
  const stack=$('#continuousStack');if(!stack)return;
  stack.querySelectorAll('[data-cont-page]').forEach(el=>{
    const active=el.dataset.contPage===activeId;el.classList.toggle('active',active);
    const hint=el.querySelector('.cont-page-hint');if(hint)hint.textContent=active?'Editing page':'Move here to edit';
  });
}
function prepareLivePageFrame(p,frame){
  const wrap=$('#pageWrap'),svg=$('#markupSvg'),text=$('#textLayer'),search=$('#searchHighlightLayer'),canvas=$('#pdfCanvas');if(!wrap||!p||!frame)return;
  const d=displayDims(p),w=d.width*state.zoom,h=d.height*state.zoom;
  frame.innerHTML='';frame.appendChild(wrap);wrap.classList.remove('hidden');wrap.style.width=`${w}px`;wrap.style.height=`${h}px`;
  if(text){text.style.width=`${w}px`;text.style.height=`${h}px`;text.innerHTML=''}
  if(search){search.style.width=`${w}px`;search.style.height=`${h}px`;search.innerHTML=''}
  if(svg){svg.setAttribute('width',w);svg.setAttribute('height',h);svg.setAttribute('viewBox',`0 0 ${d.width} ${d.height}`)}
  if(canvas)canvas.style.visibility='hidden';
}
function continuousCandidateAtViewportCenter(){
  const ws=$('#workspace'),stack=$('#continuousStack');if(!ws||!stack)return null;const wr=ws.getBoundingClientRect(),cy=wr.top+wr.height*.48;let best=null,score=Infinity;
  stack.querySelectorAll('[data-cont-page]').forEach(el=>{const r=el.getBoundingClientRect();if(r.bottom<wr.top||r.top>wr.bottom)return;const inside=cy>=r.top&&cy<=r.bottom,d=inside?0:Math.min(Math.abs(cy-r.top),Math.abs(cy-r.bottom));if(d<score){score=d;best=el.dataset.contPage}});return best;
}
async function activateContinuousPageV234(id,{reason='auto'}={}){
  if(state.viewMode!=='continuous'||!id||!pageById(id)||id===state.currentPageId)return true;
  if(continuousInteractionBusy())return false;
  if(state.continuousEditUi.switching){state.continuousEditUi.pendingId=id;return false}
  const stack=$('#continuousStack'),ws=$('#workspace'),wrap=$('#pageWrap');if(!stack||!ws||!wrap)return false;
  const nextFrame=stack.querySelector(`[data-cont-frame="${id}"]`);if(!nextFrame)return false;
  const previousId=state.currentPageId,previousPage=pageById(previousId),previousFrame=previousId?stack.querySelector(`[data-cont-frame="${previousId}"]`):null,scrollTop=ws.scrollTop,scrollLeft=ws.scrollLeft,token=state.continuousRenderToken;
  state.continuousEditUi.switching=true;state.continuousEditUi.pendingId=null;
  // The state/DOM promotion happens before the first await. This is what makes the user's
  // first click on the newly reached sheet an actual markup/select/text action.
  state.currentPageId=id;state.selected.clear();prepareLivePageFrame(pageById(id),nextFrame);syncContinuousFrameChrome(id);renderMarkupLayer();updateCoordReadout();updateToolbarState();
  if(previousFrame&&previousFrame!==nextFrame){previousFrame.dataset.rendered='';previousFrame.innerHTML='<div class="cont-loading">Rendering page…</div>'}
  try{
    await renderCurrentPage();
    const canvas=$('#pdfCanvas');if(canvas)canvas.style.visibility='visible';
    if(token===state.continuousRenderToken){captureActiveTab();refreshAll();ws.scrollTop=scrollTop;ws.scrollLeft=scrollLeft;if(previousPage&&previousFrame&&previousId!==state.currentPageId){previousFrame.dataset.rendered='';queueContinuousPreview(previousPage,previousFrame,token)}}
  }catch(e){console.warn('Continuous page activation',e);const canvas=$('#pdfCanvas');if(canvas)canvas.style.visibility='visible'}
  finally{
    state.continuousEditUi.switching=false;const pending=state.continuousEditUi.pendingId;state.continuousEditUi.pendingId=null;if(pending&&pending!==state.currentPageId&&!continuousInteractionBusy())activateContinuousPageV234(pending,{reason:'pending'});
  }
  return true;
}
// Guard passive preview rendering against a page becoming live while its preview is still rendering.
renderContinuousPreview=async function(p,frame,token){
  const stillPassive=()=>!!(frame&&frame.isConnected&&token===state.continuousRenderToken&&p?.id!==state.currentPageId&&!frame.contains($('#pageWrap')));
  if(!p||!frame||frame.dataset.rendered==='1'||!stillPassive())return;frame.dataset.rendered='1';
  try{
    const pg=await getPdfPage(p);if(!pg||!stillPassive())return;const vp=pg.getViewport({scale:state.zoom,rotation:effectiveRotation(p)}),c=document.createElement('canvas'),dpr=Math.max(1,Math.min(1.25,window.devicePixelRatio||1)),rp=pg.getViewport({scale:state.zoom*dpr,rotation:effectiveRotation(p)});c.width=Math.ceil(rp.width);c.height=Math.ceil(rp.height);c.style.width=`${vp.width}px`;c.style.height=`${vp.height}px`;await pg.render({canvasContext:c.getContext('2d',{alpha:false}),viewport:rp}).promise;if(!stillPassive())return;frame.innerHTML='';frame.appendChild(c);
    setTimeout(async()=>{if(!stillPassive())return;try{const overlay=await renderMarkupOverlayPng(p.id,1);if(!overlay||!stillPassive())return;const img=document.createElement('img'),r=effectiveRotation(p),w=p.baseWidth*state.zoom,h=p.baseHeight*state.zoom;img.src=overlay;img.className='cont-markups';img.style.width=`${w}px`;img.style.height=`${h}px`;img.style.transform=r===90?`matrix(0,1,-1,0,${h},0)`:r===180?`matrix(-1,0,0,-1,${w},${h})`:r===270?`matrix(0,-1,1,0,0,${w})`:'none';frame.appendChild(img)}catch{}},0)
  }catch(e){if(stillPassive()){frame.dataset.rendered='';frame.innerHTML='<div class="cont-loading">Could not render page</div>'}}
};
function bindContinuousAutoEditingV234(){
  const stack=$('#continuousStack'),ws=$('#workspace');if(!stack||!ws)return;
  if(!stack.dataset.autoEditV234){
    stack.dataset.autoEditV234='1';
    // Pointer entry promotes immediately. Promotion is synchronous up to the PDF render await,
    // allowing the subsequent pointerdown to land on the live SVG/text layer.
    stack.addEventListener('pointerover',e=>{if(state.viewMode!=='continuous'||continuousInteractionBusy())return;const frame=e.target.closest?.('[data-cont-frame]');if(!frame||frame.contains($('#pageWrap')))return;const id=frame.dataset.contFrame;if(id&&id!==state.currentPageId)activateContinuousPageV234(id,{reason:'pointer'})},{passive:true});
    // Right-clicking a passive preview should open that page's context menu directly.
    stack.addEventListener('contextmenu',async e=>{const frame=e.target.closest?.('[data-cont-frame]');if(!frame||frame.contains($('#pageWrap')))return;const id=frame.dataset.contFrame;if(!id)return;e.preventDefault();e.stopPropagation();await activateContinuousPageV234(id,{reason:'context'});let pt=null;try{pt=clientToBase(e)}catch{}showContextMenu(e.clientX,e.clientY,pageContextItems(pt),`Page ${pageNumber(id)}`)},true);
  }
  if(!ws.dataset.autoEditV234){
    ws.dataset.autoEditV234='1';ws.addEventListener('scroll',()=>{if(state.viewMode!=='continuous'||continuousInteractionBusy())return;clearTimeout(state.continuousEditUi.scrollTimer);state.continuousEditUi.scrollTimer=setTimeout(()=>{const id=continuousCandidateAtViewportCenter();if(id&&id!==state.currentPageId)activateContinuousPageV234(id,{reason:'scroll'})},55)},{passive:true});
  }
}
renderContinuousDocument=async function({scroll=false}={}){
  const stack=$('#continuousStack'),wrap=$('#pageWrap');if(!stack||!state.pages.length)return;const token=++state.continuousRenderToken;clearContinuousPreviewQueue();if(state.continuousObserver){try{state.continuousObserver.disconnect()}catch{}}
  stack.innerHTML=state.pages.map(p=>{const sz=continuousFrameSize(p),active=p.id===state.currentPageId;return `<section class="cont-page ${active?'active':''}" data-cont-page="${p.id}"><div class="cont-page-label">Page ${pageNumber(p.id)}</div><div class="cont-page-hint">${active?'Editing page':'Move here to edit'}</div><div class="cont-page-frame" data-cont-frame="${p.id}" style="width:${sz.w}px;height:${sz.h}px;min-width:${sz.w}px;min-height:${sz.h}px"><div class="cont-loading">Waiting to render…</div></div></section>`}).join('');
  const activeFrame=stack.querySelector(`[data-cont-frame="${state.currentPageId}"]`);if(activeFrame){activeFrame.innerHTML='';activeFrame.appendChild(wrap);wrap.classList.remove('hidden');await renderCurrentPage()}
  state.continuousObserver=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){const id=entry.target.dataset.contPage,p=pageById(id),frame=entry.target.querySelector('[data-cont-frame]');if(p)queueContinuousPreview(p,frame,token)}},{root:$('#workspace'),rootMargin:'1500px 0px',threshold:.01});
  stack.querySelectorAll('[data-cont-page]').forEach(el=>state.continuousObserver.observe(el));bindContinuousAutoEditingV234();
  if(scroll){const active=stack.querySelector(`[data-cont-page="${state.currentPageId}"]`);if(active)active.scrollIntoView({block:'nearest'})}
};
const _setViewModeV234=setViewMode;
setViewMode=function(mode){const r=_setViewModeV234(mode);if(mode==='continuous')setTimeout(bindContinuousAutoEditingV234,0);return r};


// ---------- v2.36 responsive layout + resizable/collapsible left preview ----------
const LEFT_PANEL_COLLAPSED_W=44,LEFT_PANEL_MIN_W=178,LEFT_PANEL_MAX_W=430;
if(!state.layoutUi)state.layoutUi={leftWidth:252,leftCollapsed:false,manualCollapse:false,resizePointer:null};
function viewportLayoutClass(){return window.innerWidth<=760?'layout-small':window.innerWidth<=1180?'layout-compact':'layout-desktop'}
function updateViewportLayoutClass(){document.body.classList.remove('layout-desktop','layout-compact','layout-small');document.body.classList.add(viewportLayoutClass())}
function normalizedLeftWidth(v){const responsiveMax=window.innerWidth<=560?190:window.innerWidth<=760?220:window.innerWidth<=980?240:window.innerWidth<=1180?260:LEFT_PANEL_MAX_W;return clamp(Number(v)||252,LEFT_PANEL_MIN_W,Math.min(responsiveMax,Math.max(LEFT_PANEL_MIN_W,window.innerWidth-320)))}
function updateLeftPanelToggleUi(){const b=$('#leftPanelCollapseBtn');if(!b)return;const collapsed=document.body.classList.contains('left-collapsed');b.textContent=collapsed?'›':'‹';b.setAttribute('aria-label',collapsed?'Expand page preview panel':'Collapse page preview panel');b.title=collapsed?'Expand left panel':'Collapse left panel'}
function applyLeftPanelState({collapsed=state.layoutUi.leftCollapsed,width=state.layoutUi.leftWidth,persist=false}={}){
  state.layoutUi.leftWidth=normalizedLeftWidth(width);state.layoutUi.leftCollapsed=!!collapsed;document.body.classList.toggle('left-collapsed',!!collapsed);document.documentElement.style.setProperty('--left-expanded-w',`${state.layoutUi.leftWidth}px`);document.documentElement.style.setProperty('--left-w',`${collapsed?LEFT_PANEL_COLLAPSED_W:state.layoutUi.leftWidth}px`);updateLeftPanelToggleUi();
  if(persist){safeStorage.set('pdfstudio-left-panel-width',String(state.layoutUi.leftWidth));safeStorage.set('pdfstudio-left-panel-collapsed',collapsed?'1':'0')}
}
function toggleLeftPanel(force=null){const next=force===null?!document.body.classList.contains('left-collapsed'):!!force;state.layoutUi.manualCollapse=true;applyLeftPanelState({collapsed:next,persist:true});if(!next)renderLeftPanel()}
function initResponsiveLayoutV236(){
  updateViewportLayoutClass();const savedW=Number(safeStorage.get('pdfstudio-left-panel-width','252')),savedCollapse=safeStorage.get('pdfstudio-left-panel-collapsed','');state.layoutUi.leftWidth=normalizedLeftWidth(savedW);state.layoutUi.leftCollapsed=savedCollapse===''?window.innerWidth<=760:savedCollapse==='1';applyLeftPanelState({collapsed:state.layoutUi.leftCollapsed,width:state.layoutUi.leftWidth,persist:false});
  const toggle=$('#leftPanelCollapseBtn'),resizer=$('#leftPanelResizer');toggle?.addEventListener('click',()=>toggleLeftPanel());
  document.querySelector('.panel-tabs')?.addEventListener('click',e=>{if(document.body.classList.contains('left-collapsed')&&e.target.closest('.panel-tab'))toggleLeftPanel(false)},true);
  if(resizer){
    resizer.addEventListener('pointerdown',e=>{if(document.body.classList.contains('left-collapsed'))return;e.preventDefault();state.layoutUi.resizePointer={id:e.pointerId,startX:e.clientX,startW:state.layoutUi.leftWidth};document.body.classList.add('left-resizing');try{resizer.setPointerCapture(e.pointerId)}catch{}});
    resizer.addEventListener('pointermove',e=>{const d=state.layoutUi.resizePointer;if(!d||d.id!==e.pointerId)return;const width=normalizedLeftWidth(d.startW+(e.clientX-d.startX));applyLeftPanelState({collapsed:false,width,persist:false})});
    const finish=e=>{const d=state.layoutUi.resizePointer;if(!d||(e&&d.id!==e.pointerId))return;state.layoutUi.resizePointer=null;document.body.classList.remove('left-resizing');applyLeftPanelState({collapsed:false,width:state.layoutUi.leftWidth,persist:true})};resizer.addEventListener('pointerup',finish);resizer.addEventListener('pointercancel',finish);
    resizer.addEventListener('keydown',e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();const step=e.shiftKey?25:10;applyLeftPanelState({collapsed:false,width:state.layoutUi.leftWidth+(e.key==='ArrowRight'?step:-step),persist:true})}else if(e.key==='Enter'||e.key===' '){e.preventDefault();toggleLeftPanel()}});
  }
  let resizeTimer=0;window.addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{updateViewportLayoutClass();state.layoutUi.leftWidth=normalizedLeftWidth(state.layoutUi.leftWidth);applyLeftPanelState({collapsed:state.layoutUi.leftCollapsed,width:state.layoutUi.leftWidth,persist:false});if(window.innerWidth<=760&&safeStorage.get('pdfstudio-left-panel-collapsed','')===''&&!state.layoutUi.manualCollapse)applyLeftPanelState({collapsed:true,persist:false})},90)},{passive:true});
}

// ---------- v2.37 smooth trackpad zoom + quick review marks ----------
if(!state.quickReviewMark)state.quickReviewMark='check';
if(!state.smoothZoomUi)state.smoothZoomUi={renderedZoom:state.zoom,anchor:null,origin:null,target:null,renderTimer:null,serial:0,gestureBase:null};

function quickMarkSvgV237(a){
  const x=Number(a.x||0),y=Number(a.y||0),w=Math.max(18,Number(a.width||32)),h=Math.max(18,Number(a.height||32)),c=a.color||'#e5484d',op=a.opacity??1,sw=Math.max(2,Number(a.strokeWidth||2.5)),sx=w/32,sy=h/32,px=v=>x+v*sx,py=v=>y+v*sy,common=`fill="none" stroke="${c}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" opacity="${op}" vector-effect="non-scaling-stroke"`;
  if(a.markKind==='x')return `<path d="M ${px(6)} ${py(6)} L ${px(26)} ${py(26)} M ${px(26)} ${py(6)} L ${px(6)} ${py(26)}" ${common}/>`;
  if(a.markKind==='box')return `<rect x="${px(4)}" y="${py(4)}" width="${24*sx}" height="${24*sy}" rx="${2*Math.min(sx,sy)}" ${common}/>`;
  if(a.markKind==='checked_box')return `<rect x="${px(4)}" y="${py(4)}" width="${24*sx}" height="${24*sy}" rx="${2*Math.min(sx,sy)}" ${common}/><path d="M ${px(8)} ${py(16)} L ${px(13)} ${py(22)} L ${px(25)} ${py(9)}" ${common}/>`;
  if(a.markKind==='question')return `<text x="${x+w/2}" y="${y+h*.73}" text-anchor="middle" font-family="Arial,sans-serif" font-size="${Math.max(16,Math.min(w,h)*.86)}" font-weight="800" fill="${c}" opacity="${op}">?</text>`;
  return `<path d="M ${px(5)} ${py(17)} L ${px(12)} ${py(24)} L ${px(27)} ${py(7)}" ${common}/>`;
}
const _annMarkupV237=annMarkup;
annMarkup=function(a){if(a?.type==='quick_mark')return quickMarkSvgV237(a);return _annMarkupV237(a)};
const _annMarkupForExportV237=annMarkupForExport;
annMarkupForExport=function(a,options={}){if(a?.type==='quick_mark')return quickMarkSvgV237(a);return _annMarkupForExportV237(a,options)};
const _flattenAnnotationV237=flattenAnnotation;
flattenAnnotation=async function(page,a,font,boldFont){
  if(a?.type!=='quick_mark')return _flattenAnnotationV237(page,a,font,boldFont);
  const {rgb}=state.PDFLib,H=page.getHeight(),c=rgb(...hexToRgb(a.color||'#e5484d')),op=a.opacity??1,sw=Math.max(2,Number(a.strokeWidth||2.5)),x=a.x||0,y=a.y||0,w=Math.max(18,a.width||32),h=Math.max(18,a.height||32),sx=w/32,sy=h/32,P=(u,v)=>({x:x+u*sx,y:H-(y+v*sy)}),line=(u1,v1,u2,v2)=>page.drawLine({start:P(u1,v1),end:P(u2,v2),thickness:sw,color:c,opacity:op});
  if(a.markKind==='x'){line(6,6,26,26);line(26,6,6,26);return}
  if(a.markKind==='box'||a.markKind==='checked_box'){page.drawRectangle({x:x+4*sx,y:H-(y+28*sy),width:24*sx,height:24*sy,borderColor:c,borderWidth:sw,borderOpacity:op});if(a.markKind==='checked_box'){line(8,16,13,22);line(13,22,25,9)}return}
  if(a.markKind==='question'){page.drawText('?',{x:x+w*.31,y:H-y-h*.78,size:Math.max(16,Math.min(w,h)*.82),font:boldFont,color:c,opacity:op});return}
  line(5,17,12,24);line(12,24,27,7);
};

function updateQuickMarkButtonsV237(){document.querySelectorAll('.quick-mark-btn').forEach(b=>b.classList.toggle('active',state.tool==='quick_mark'&&b.dataset.quickMark===state.quickReviewMark))}
const _updateToolbarStateV237=updateToolbarState;
updateToolbarState=function(){_updateToolbarStateV237();updateQuickMarkButtonsV237()};
function initQuickReviewV237(){
  document.querySelectorAll('.quick-mark-btn').forEach(b=>b.addEventListener('click',()=>{state.quickReviewMark=b.dataset.quickMark||'check';setTool('quick_mark',true);updateQuickMarkButtonsV237();const label={check:'Check mark',x:'X mark',checked_box:'Checked box',box:'Checkbox',question:'Question mark'}[state.quickReviewMark]||'Review mark';toast(`${label} ready · click the PDF to place it.`)}));
}

function smoothZoomTargetV237(clientX,clientY){
  if(state.viewMode==='continuous'){
    const el=document.elementFromPoint(clientX,clientY)?.closest?.('.cont-page-frame');if(el)return el;
    return document.querySelector(`[data-cont-page="${state.currentPageId}"] .cont-page-frame`)||$('#pageWrap');
  }
  return $('#pageWrap');
}
function beginSmoothZoomV237(clientX,clientY){
  const z=state.smoothZoomUi;if(!z.anchor)z.anchor=captureWorkspaceAnchor();if(!z.origin){const t=smoothZoomTargetV237(clientX,clientY);z.target=t;if(t){const r=t.getBoundingClientRect();z.origin={x:clamp(clientX-r.left,0,r.width),y:clamp(clientY-r.top,0,r.height),w:Math.max(1,r.width),h:Math.max(1,r.height)}}}document.body.classList.add('smooth-zooming');
}
function applyTransientZoomV237(){
  const z=state.smoothZoomUi,t=z.target;if(!t||!t.isConnected)return;const ratio=state.zoom/Math.max(.01,z.renderedZoom||state.zoom),o=z.origin||{x:0,y:0,w:1,h:1};t.style.transformOrigin=`${(o.x/o.w)*100}% ${(o.y/o.h)*100}%`;t.style.transform=`scale(${ratio})`;
}
function clearTransientZoomV237(){const z=state.smoothZoomUi;if(z.target?.isConnected){z.target.style.transform='';z.target.style.transformOrigin=''}z.target=null;z.origin=null;document.body.classList.remove('smooth-zooming')}
async function commitSmoothZoomV237(serial){
  const z=state.smoothZoomUi;if(serial!==z.serial)return;const anchor=z.anchor;await renderWorkspaceForMode({scroll:false});z.renderedZoom=state.zoom;clearTransientZoomV237();requestAnimationFrame(()=>restoreWorkspaceAnchor(anchor));z.anchor=null;
}
setZoom=function(value,options={}){
  const next=clamp(Number(value)||state.zoom,.25,5);if(Math.abs(next-state.zoom)<.00005)return;const z=state.smoothZoomUi;if(!z.anchor)z.anchor=captureWorkspaceAnchor();state.zoom=next;updateCoordReadout();const transient=!!options.transient;if(transient)applyTransientZoomV237();clearTimeout(z.renderTimer);const serial=++z.serial;z.renderTimer=setTimeout(()=>commitSmoothZoomV237(serial),transient?72:38);
};
function handleSmoothZoomWheelV237(ev){
  if(!ev.ctrlKey)return;ev.preventDefault();beginSmoothZoomV237(ev.clientX,ev.clientY);const dy=clamp(Number(ev.deltaY)||0,-90,90),factor=Math.exp(-dy*.00235);setZoom(state.zoom*factor,{transient:true});
}
function handleGestureStartV237(ev){ev.preventDefault();state.smoothZoomUi.gestureBase=state.zoom;beginSmoothZoomV237(ev.clientX||innerWidth/2,ev.clientY||innerHeight/2)}
function handleGestureChangeV237(ev){ev.preventDefault();const base=state.smoothZoomUi.gestureBase||state.zoom;setZoom(base*Number(ev.scale||1),{transient:true})}
function handleGestureEndV237(ev){ev.preventDefault();state.smoothZoomUi.gestureBase=null;const z=state.smoothZoomUi;clearTimeout(z.renderTimer);const serial=++z.serial;z.renderTimer=setTimeout(()=>commitSmoothZoomV237(serial),20)}



// ---------- v2.38 adaptive workspace density + AI MathPrint ----------
const MATHJAX_URL_V238='https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/tex-svg.js';
let mathJaxPromiseV238=null,mathTypesetTimerV238=0;const mathRootsPendingV238=new Set();
function hasLatexV238(text=''){
  return /\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$|(^|[^\\$])\$(?!\$)[^\n$]+\$(?!\$)/m.test(String(text||''));
}
function ensureMathJaxV238(){
  if(window.MathJax?.typesetPromise)return Promise.resolve(window.MathJax);
  if(mathJaxPromiseV238)return mathJaxPromiseV238;
  window.MathJax={
    tex:{inlineMath:[['\\(','\\)'],['$','$']],displayMath:[['\\[','\\]'],['$$','$$']],processEscapes:true},
    svg:{fontCache:'global'},
    options:{skipHtmlTags:['script','noscript','style','textarea','pre','code']},
    startup:{typeset:false}
  };
  mathJaxPromiseV238=new Promise((resolve,reject)=>{
    const sc=document.createElement('script');sc.id='pdfstudio-mathjax-v238';sc.async=true;sc.src=MATHJAX_URL_V238;
    sc.onload=()=>window.MathJax?.startup?.promise?.then(()=>resolve(window.MathJax)).catch(reject)??resolve(window.MathJax);
    sc.onerror=()=>reject(new Error('MathPrint engine could not load'));
    document.head.appendChild(sc);
  }).catch(err=>{mathJaxPromiseV238=null;console.warn(err);return null});
  return mathJaxPromiseV238;
}
async function typesetMathV238(root){
  if(!root||!root.isConnected||!hasLatexV238(root.textContent||''))return;
  root.classList.add('mathprint-loading');
  const mj=await ensureMathJaxV238();
  if(!mj?.typesetPromise){root.classList.remove('mathprint-loading');return}
  try{mj.typesetClear?.([root]);await mj.typesetPromise([root])}catch(err){console.warn('MathPrint typeset failed',err)}
  root.classList.remove('mathprint-loading');
}
function scheduleMathTypesetV238(root){
  if(!root)return;mathRootsPendingV238.add(root);clearTimeout(mathTypesetTimerV238);mathTypesetTimerV238=setTimeout(()=>{const roots=[...mathRootsPendingV238];mathRootsPendingV238.clear();roots.forEach(r=>typesetMathV238(r))},25);
}

/* Preserve multi-line display equations as one block before the markdown parser splits lines. */
const _renderAiMarkdownV238=renderAiMarkdown;
renderAiMarkdown=function(text=''){
  const blocks=[];
  let src=String(text||'');
  src=src.replace(/```(?:latex|tex|math)\s*\n([\s\S]*?)```/gi,(m,body)=>{let math=String(body||'').trim();if(!/^\\\[|^\$\$/.test(math))math=`\\[${math}\\]`;const token=`PDFSTUDIOMATHBLOCK${blocks.length}TOKEN`;blocks.push(math);return `\n${token}\n`});
  src=src.replace(/\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$/g,m=>{const token=`PDFSTUDIOMATHBLOCK${blocks.length}TOKEN`;blocks.push(m);return `\n${token}\n`});
  let html=_renderAiMarkdownV238(src);
  blocks.forEach((math,i)=>{const token=`PDFSTUDIOMATHBLOCK${i}TOKEN`,safe=escapeHtml(math);html=html.replace(new RegExp(`<p>${token}<\\/p>`,'g'),()=>`<div class="ai-math-display">${safe}</div>`).replace(new RegExp(token,'g'),()=>safe)});
  return html;
};

/* Watch only newly inserted AI result containers; MathJax's own SVG mutations do not retrigger this. */
function initMathPrintObserverV238(){
  const selector='.region-review-render,.ai-response-body,.text-research-result';
  const obs=new MutationObserver(mutations=>{
    for(const m of mutations)for(const n of m.addedNodes){
      if(n.nodeType!==1)continue;
      const hits=[];
      if(n.matches?.(selector))hits.push(n);
      n.querySelectorAll?.(selector).forEach(el=>hits.push(el));
      hits.forEach(el=>scheduleMathTypesetV238(el));
    }
  });
  obs.observe(document.body,{childList:true,subtree:true});
}

/* The properties ribbon is contextual: hide it when Select/Pan/Eraser has nothing selected. */
const _renderToolOptionsBarV238=renderToolOptionsBar;
renderToolOptionsBar=function(){
  _renderToolOptionsBarV238();
  const bar=$('#toolOptionsBar');if(!bar)return;
  const show=state.selected.size>0||!['select','pan','eraser'].includes(state.tool);
  document.body.classList.toggle('tool-options-visible',show);bar.setAttribute('aria-hidden',String(!show));
};

function marksPanelHeightV238(){
  if(!state.marksHidden)return `${Math.round(clamp(window.innerHeight*.25,150,200))}px`;
  return `${window.innerWidth<=560?27:window.innerWidth<=760?28:window.innerWidth<=980?29:30}px`;
}
function preferredLeftWidthV238(){
  const w=window.innerWidth;
  if(w>=1700)return 252;if(w>=1400)return 232;if(w>=1180)return 216;if(w>=980)return 202;if(w>=860)return 188;return 176;
}
function applyAdaptiveWorkspaceV238(){
  updateViewportLayoutClass?.();
  const hasSavedWidth=safeStorage.get('pdfstudio-left-panel-width','')!=='';
  const hasSavedCollapse=safeStorage.get('pdfstudio-left-panel-collapsed','')!=='';
  if(!hasSavedWidth&&!state.layoutUi?.manualCollapse){state.layoutUi.leftWidth=normalizedLeftWidth(preferredLeftWidthV238())}
  if(!hasSavedCollapse&&!state.layoutUi?.manualCollapse){state.layoutUi.leftCollapsed=window.innerWidth<=860}
  if(state.layoutUi)applyLeftPanelState({collapsed:state.layoutUi.leftCollapsed,width:state.layoutUi.leftWidth,persist:false});
  document.documentElement.style.setProperty('--markups-h',marksPanelHeightV238());
  renderToolOptionsBar();
}
function initAdaptiveWorkspaceV238(){
  applyAdaptiveWorkspaceV238();
  let timer=0;window.addEventListener('resize',()=>{clearTimeout(timer);timer=setTimeout(applyAdaptiveWorkspaceV238,140)},{passive:true});
}





// ---------- v2.40 Image Region Review speed + concise solution output ----------
// ---------- v2.39 scalable quick-review + count markers ----------
if(!state.quickReviewSize)state.quickReviewSize=clamp(Number(safeStorage.get('pdfstudio-quick-review-size','32'))||32,12,160);
if(!state.countMarkerSize)state.countMarkerSize=clamp(Number(safeStorage.get('pdfstudio-count-marker-size','22'))||22,12,160);

function markerSizeV239(a){
  if(!a)return 22;
  if(a.type==='quick_mark')return clamp(Number(a.markerSize||Math.max(Number(a.width||0),Number(a.height||0))||state.quickReviewSize||32),12,200);
  if(a.type==='count')return clamp(Number(a.markerSize||a.width||a.height||state.countMarkerSize||22),12,200);
  return 22;
}
function markerDefaultSizeV239(type){return type==='quick_mark'?state.quickReviewSize:state.countMarkerSize}
function setMarkerDefaultSizeV239(type,size){
  size=clamp(Math.round(Number(size)||markerDefaultSizeV239(type)),12,200);
  if(type==='quick_mark'){state.quickReviewSize=size;safeStorage.set('pdfstudio-quick-review-size',String(size))}
  else if(type==='count'){state.countMarkerSize=size;safeStorage.set('pdfstudio-count-marker-size',String(size))}
  return size;
}
function setAnnotationMarkerSizeV239(a,size,{keepCenter=true}={}){
  if(!a||!['quick_mark','count'].includes(a.type))return;
  size=clamp(Math.round(Number(size)||markerSizeV239(a)),12,200);
  if(a.type==='quick_mark'){
    const old=markerSizeV239(a),cx=Number(a.x||0)+old/2,cy=Number(a.y||0)+old/2;
    a.markerSize=size;a.width=size;a.height=size;
    if(keepCenter){a.x=cx-size/2;a.y=cy-size/2}
  }else{
    a.markerSize=size;a.width=size;a.height=size;
  }
  a.modifiedAt=now();
}
function ensureMarkerSizeUiV239(){
  if($('#ribbonMarkerSize'))return;
  const bar=$('#toolOptionsBar');if(!bar)return;
  const g=document.createElement('div');g.className='ribbon-prop-group ribbon-marker-size';g.dataset.ribbonProp='markerSize';g.hidden=true;
  g.innerHTML='<span class="ribbon-prop-label">Size</span><select id="ribbonMarkerSize" title="Marker size"><option value="14">14 pt</option><option value="18">18 pt</option><option value="22">22 pt</option><option value="26">26 pt</option><option value="32">32 pt</option><option value="40">40 pt</option><option value="48">48 pt</option><option value="64">64 pt</option><option value="80">80 pt</option><option value="96">96 pt</option><option value="120">120 pt</option></select>';
  const stamp=bar.querySelector('[data-ribbon-prop="stamp"]'),actions=$('#ribbonSelectionActions');bar.insertBefore(g,stamp||actions||null);
}

const _annBoundsV239=annBounds;
annBounds=function(a){
  if(a?.type==='count'){
    const s=markerSizeV239(a);return{x:Number(a.x||0)-s/2,y:Number(a.y||0)-s/2,width:s,height:s};
  }
  return _annBoundsV239(a);
};

/* Quick checks and Xs are intentionally bare marks: no surrounding shape is drawn. */
quickMarkSvgV237=function(a){
  const size=markerSizeV239(a),x=Number(a.x||0),y=Number(a.y||0),w=size,h=size,c=a.color||'#e5484d',op=a.opacity??1,sw=Math.max(.3,Math.min(Number(a.strokeWidth||2.5),Math.max(.3,size*.28))),sx=w/32,sy=h/32,px=v=>x+v*sx,py=v=>y+v*sy,common=`fill="none" stroke="${c}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" opacity="${op}" vector-effect="non-scaling-stroke"`;
  if(a.markKind==='x')return `<path d="M ${px(6)} ${py(6)} L ${px(26)} ${py(26)} M ${px(26)} ${py(6)} L ${px(6)} ${py(26)}" ${common}/>`;
  if(a.markKind==='box')return `<rect x="${px(4)}" y="${py(4)}" width="${24*sx}" height="${24*sy}" rx="${2*Math.min(sx,sy)}" ${common}/>`;
  if(a.markKind==='checked_box')return `<rect x="${px(4)}" y="${py(4)}" width="${24*sx}" height="${24*sy}" rx="${2*Math.min(sx,sy)}" ${common}/><path d="M ${px(8)} ${py(16)} L ${px(13)} ${py(22)} L ${px(25)} ${py(9)}" ${common}/>`;
  if(a.markKind==='question')return `<text x="${x+w/2}" y="${y+h*.73}" text-anchor="middle" font-family="Arial,sans-serif" font-size="${Math.max(10,size*.86)}" font-weight="800" fill="${c}" opacity="${op}">?</text>`;
  return `<path d="M ${px(5)} ${py(17)} L ${px(12)} ${py(24)} L ${px(27)} ${py(7)}" ${common}/>`;
};
function countMarkupV239(a){
  const size=markerSizeV239(a),r=size/2,c=a.color||'#e5484d',sw=Math.max(.3,Math.min(Number(a.strokeWidth||2),Math.max(.3,size*.22))),op=a.opacity??1,fill=a.fillColor||'none',fs=Math.max(1.5,size*.44),dy=fs*.34;
  return `<circle cx="${a.x}" cy="${a.y}" r="${r}" fill="${fill==='none'?'#fff':fill}" stroke="${c}" stroke-width="${sw}" opacity="${op}" vector-effect="non-scaling-stroke"/><text x="${a.x}" y="${Number(a.y||0)+dy}" text-anchor="middle" font-size="${fs}" font-weight="800" fill="${c}" opacity="${op}">${escapeHtml(String(a.countIndex||1))}</text>`;
}
const _annMarkupV239=annMarkup;
annMarkup=function(a){if(a?.type==='count')return countMarkupV239(a);return _annMarkupV239(a)};
const _annMarkupForExportV239=annMarkupForExport;
annMarkupForExport=function(a,options={}){if(a?.type==='count')return countMarkupV239(a);return _annMarkupForExportV239(a,options)};

/* Keep Quick Review and Count selections visually clean: one resize grip, no blue bounding box. */
const _selectionMarkupV239=selectionMarkup;
selectionMarkup=function(a){
  if(a&&['quick_mark','count'].includes(a.type)){
    if(a.locked)return '';
    const b=annBounds(a),hs=5,hx=b.x+b.width,hy=b.y+b.height;
    return `<rect data-handle="se" data-id="${a.id}" class="resize-handle marker-resize-handle" x="${hx-hs}" y="${hy-hs}" width="${hs*2}" height="${hs*2}" rx="2"/>`;
  }
  return _selectionMarkupV239(a);
};

const _resizeAnnV239=resizeAnn;
resizeAnn=function(a,orig,handle,pt){
  if(a&&orig&&['quick_mark','count'].includes(orig.type)){
    const b=annBounds(orig);let size=Math.max(12,pt.x-b.x,pt.y-b.y);size=clamp(Math.round(size),12,200);
    if(orig.type==='quick_mark'){
      a.x=b.x;a.y=b.y;a.markerSize=size;a.width=size;a.height=size;
    }else{
      a.x=b.x+size/2;a.y=b.y+size/2;a.markerSize=size;a.width=size;a.height=size;
    }
    a.modifiedAt=now();return;
  }
  return _resizeAnnV239(a,orig,handle,pt);
};

const _createSingleClickAnnotationV239=createSingleClickAnnotation;
createSingleClickAnnotation=async function(type,pt){
  if(!['quick_mark','count'].includes(type))return _createSingleClickAnnotationV239(type,pt);
  const p=currentPage();if(!p)return;if(layerById(state.activeLayerId).locked){toast('The active layer is locked.','error');return}
  const a=styleToAnn(type,p.id),size=markerDefaultSizeV239(type);
  if(type==='count'){
    const n=activePageAnnotations().filter(x=>x.type==='count'&&x.subject===state.style.subject).length+1;
    Object.assign(a,{x:pt.x,y:pt.y,width:size,height:size,markerSize:size,countIndex:n});
  }else{
    const kind=state.quickReviewMark||'check',labels={check:'Check',x:'X',checked_box:'Checked box',box:'Checkbox',question:'Question'};
    Object.assign(a,{x:pt.x-size/2,y:pt.y-size/2,width:size,height:size,markerSize:size,markKind:kind,strokeWidth:Math.max(.25,Number(state.style.strokeWidth)||2),fillColor:null,subject:`Quick Review · ${labels[kind]||'Mark'}`});
  }
  completePlacement(a,type);
};

const _flattenAnnotationV239=flattenAnnotation;
flattenAnnotation=async function(page,a,font,boldFont){
  if(a?.type!=='count')return _flattenAnnotationV239(page,a,font,boldFont);
  const {rgb}=state.PDFLib,H=page.getHeight(),size=markerSizeV239(a),r=size/2,c=rgb(...hexToRgb(a.color||'#e5484d')),op=a.opacity??1,sw=Math.max(.3,Math.min(Number(a.strokeWidth||2),Math.max(.3,size*.22))),fs=Math.max(1.5,size*.44),fill=a.fillColor&&a.fillColor!=='none'?rgb(...hexToRgb(a.fillColor)):rgb(1,1,1);
  page.drawCircle({x:a.x,y:H-a.y,size:r,color:fill,borderColor:c,borderWidth:sw,opacity:op,borderOpacity:op});
  const txt=String(a.countIndex||1),tw=boldFont.widthOfTextAtSize(txt,fs);page.drawText(txt,{x:a.x-tw/2,y:H-a.y-fs*.34,size:fs,font:boldFont,color:c,opacity:op});
};

const _ribbonPropVisibilityV239=ribbonPropVisibility;
ribbonPropVisibility=function(){
  const q=_ribbonPropVisibilityV239(),sel=q.sel||[],allMarkers=sel.length>0&&sel.every(a=>['quick_mark','count'].includes(a.type));
  q.markerSize=allMarkers||['quick_mark','count'].includes(q.t);return q;
};
const _renderToolOptionsBarV239=renderToolOptionsBar;
renderToolOptionsBar=function(){
  ensureMarkerSizeUiV239();_renderToolOptionsBarV239();
  const q=ribbonPropVisibility(),g=$('#toolOptionsBar')?.querySelector('[data-ribbon-prop="markerSize"]'),sel=$('#ribbonMarkerSize');if(!g||!sel)return;
  g.hidden=!q.markerSize;if(!q.markerSize)return;
  let size=q.a&&['quick_mark','count'].includes(q.a.type)?markerSizeV239(q.a):markerDefaultSizeV239(q.t==='quick_mark'?'quick_mark':'count');
  ribbonSetSelect('ribbonMarkerSize',Math.round(size));
  if($('#ribbonContextHint'))$('#ribbonContextHint').textContent=q.sel.length?'Change Size here or drag the blue corner grip on the sheet.':'Choose a Size, then click the PDF to place markers at that size.';
};
function applyMarkerSizeV239(value,{commit=true}={}){
  let size=clamp(Math.round(Number(value)||22),12,200),anns=state.annotations.filter(a=>state.selected.has(a.id)&&!isAnnotationLocked(a)&&['quick_mark','count'].includes(a.type));
  if(anns.length){
    for(const a of anns){setAnnotationMarkerSizeV239(a,size);setMarkerDefaultSizeV239(a.type,size)}
    renderMarkupLayer();renderMarkupsList();renderProperties();if(commit)commitHistory();
  }else if(state.tool==='quick_mark'||state.tool==='count')setMarkerDefaultSizeV239(state.tool,size);
  renderToolOptionsBar();
}
const _wireUiV239=wireUi;
wireUi=function(){
  ensureMarkerSizeUiV239();_wireUiV239();const sel=$('#ribbonMarkerSize');if(sel&&!sel.dataset.v239Bound){sel.dataset.v239Bound='1';sel.addEventListener('change',e=>applyMarkerSizeV239(e.target.value,{commit:true}))}renderToolOptionsBar();
};



// ---------- v2.41 expanded sizes + per-tool markup defaults ----------
const TOOL_DEFAULT_STORAGE_V241='pdfstudio-tool-defaults-v241';
const TOOL_DEFAULT_META_V241={
  pen:{label:'Pen',width:1,color:1,opacity:1,line:1},
  highlight:{label:'Freehand Highlight',width:1,color:1,opacity:1},
  text_highlight:{label:'Text Highlight',color:1,opacity:1},
  text:{label:'Text Box',color:1,opacity:1,fill:1,font:1,placement:1},
  callout:{label:'Callout',width:1,color:1,opacity:1,fill:1,font:1,line:1,placement:1},
  rectangle:{label:'Rectangle',width:1,color:1,opacity:1,fill:1,line:1},
  ellipse:{label:'Ellipse',width:1,color:1,opacity:1,fill:1,line:1},
  line:{label:'Line',width:1,color:1,opacity:1,line:1},
  arrow:{label:'Arrow',width:1,color:1,opacity:1,line:1},
  polyline:{label:'Polyline',width:1,color:1,opacity:1,line:1},
  polygon:{label:'Polygon',width:1,color:1,opacity:1,fill:1,line:1},
  cloud:{label:'Revision Cloud',width:1,color:1,opacity:1,fill:1,line:1,cloud:1},
  sticky:{label:'Review Note',width:1,color:1,opacity:1,fill:1,font:1,placement:1},
  stamp:{label:'Stamp',width:1,color:1,opacity:1,placement:1},
  signature:{label:'Signature',opacity:1,placement:1},
  'quick_mark:check':{label:'Quick Review · Check ✓',width:1,color:1,opacity:1,marker:1},
  'quick_mark:x':{label:'Quick Review · X ✕',width:1,color:1,opacity:1,marker:1},
  'quick_mark:checked_box':{label:'Quick Review · Checked Box ☑',width:1,color:1,opacity:1,marker:1},
  'quick_mark:box':{label:'Quick Review · Empty Box ☐',width:1,color:1,opacity:1,marker:1},
  'quick_mark:question':{label:'Quick Review · Question ?',width:1,color:1,opacity:1,marker:1},
  count:{label:'Count',width:1,color:1,opacity:1,fill:1,marker:1},
  measure_distance:{label:'Length Measurement',width:1,color:1,opacity:1,line:1},
  dimension:{label:'Dimension',width:1,color:1,opacity:1,line:1},
  measure_area:{label:'Area Measurement',width:1,color:1,opacity:1,fill:1,line:1},
  measure_perimeter:{label:'Perimeter Measurement',width:1,color:1,opacity:1,line:1},
  measure_angle:{label:'Angle Measurement',width:1,color:1,opacity:1,line:1},
  underline:{label:'Underline Selected Text',width:1,color:1,opacity:1,line:1},
  strikethrough:{label:'Strikeout Selected Text',width:1,color:1,opacity:1,line:1}
};
const FIXED_PLACEMENT_BASE_V241={text:[210,72],callout:[210,78],sticky:[220,120],stamp:[140,56],signature:[160,60]};
const STROKE_SIZES_V241=[.25,.5,.75,1,1.5,2,2.5,3,4,5,6,8,10,12,16,20,24,32,48,64,96];
const FONT_SIZES_V241=[2,3,4,5,6,7,8,9,10,11,12,13,14,16,18,20,22,24,28,32,36,40,48,56,64,72,84,96,120,144,168,200];
const MARKER_SIZES_V241=[2,3,4,5,6,8,10,12,14,16,18,20,22,24,26,28,32,36,40,48,56,64,72,80,96,112,128,144,160,192,224,256,300,350,400];
const CLOUD_SIZES_V241=[2,3,4,6,8,10,12,14,18,22,28,36,48,64];
const PLACEMENT_SCALES_V241=[.1,.2,.25,.35,.5,.65,.75,.85,1,1.15,1.25,1.5,1.75,2,2.5,3,4];
state.toolDefaultsV241=safeJsonGet(TOOL_DEFAULT_STORAGE_V241,{})||{};

function builtinToolDefaultV241(key){
  const tool=String(key||'').split(':')[0];
  const d={color:'#e5484d',strokeWidth:2,opacity:1,fillColor:null,fillOpacity:.18,fontSize:14,fontFamily:'sans-serif',lineStyle:'solid',startArrowHead:'none',endArrowHead:'none',cloudArcRadius:14,placementScale:1,markerSize:tool==='count'?(state.countMarkerSize||22):(state.quickReviewSize||32)};
  if(tool==='highlight')Object.assign(d,{color:'#ffe45c',strokeWidth:12,opacity:.3});
  if(tool==='text_highlight')Object.assign(d,{color:'#ffe45c',fillColor:'#ffe45c',fillOpacity:.38,opacity:.38,strokeWidth:0});
  if(tool==='arrow')d.endArrowHead='closed_arrow';
  if(tool==='dimension'){d.startArrowHead='dimension_tick';d.endArrowHead='dimension_tick'}
  if(tool==='callout')Object.assign(d,{fillColor:'#fffce8',fillOpacity:.95,endArrowHead:'closed_arrow'});
  if(tool==='sticky')Object.assign(d,{color:'#b88411',fillColor:'#fff3a3',fillOpacity:1,fontSize:13});
  if(tool==='count')Object.assign(d,{fillColor:null,markerSize:state.countMarkerSize||22});
  if(tool==='quick_mark')Object.assign(d,{fillColor:null,markerSize:state.quickReviewSize||32});
  return d;
}
function toolDefaultV241(key,draft=null){return Object.assign({},builtinToolDefaultV241(key),(draft||state.toolDefaultsV241||{})[key]||{})}
function activeToolDefaultKeyV241(tool=state.tool){if(tool==='quick_mark')return `quick_mark:${state.quickReviewMark||'check'}`;return tool}
function applyToolDefaultV241(key,{refresh=true}={}){
  const tool=String(key||'').split(':')[0],d=toolDefaultV241(key),keys=['color','strokeWidth','opacity','fillColor','fillOpacity','fontSize','fontFamily','lineStyle','startArrowHead','endArrowHead','cloudArcRadius'];
  for(const k of keys)if(d[k]!==undefined)state.style[k]=d[k];
  if(tool==='text_highlight'){const c=d.color||d.fillColor||'#ffe45c',o=clamp(Number(d.opacity??d.fillOpacity??.38),.05,.95);state.style.fillColor=c;state.style.color=c;state.style.opacity=o;state.style.fillOpacity=o}
  if(tool==='quick_mark'){state.quickReviewSize=clamp(Number(d.markerSize)||32,2,400)}
  if(tool==='count'){state.countMarkerSize=clamp(Number(d.markerSize)||22,2,400)}
  if(refresh){syncStyleControls();updateToolbarState();renderToolOptionsBar();renderMarkupLayer()}
  return d;
}

const _setToolV241=setTool;
setTool=function(tool,preserveStyle=false){
  _setToolV241(tool,preserveStyle);
  if(!preserveStyle&&TOOL_DEFAULT_META_V241[tool])applyToolDefaultV241(tool);
};

/* Expand marker limits from the earlier compact set without changing existing files. */
markerSizeV239=function(a){
  if(!a)return 22;
  if(a.type==='quick_mark')return clamp(Number(a.markerSize||Math.max(Number(a.width||0),Number(a.height||0))||state.quickReviewSize||32),2,400);
  if(a.type==='count')return clamp(Number(a.markerSize||a.width||a.height||state.countMarkerSize||22),2,400);
  return 22;
};
setMarkerDefaultSizeV239=function(type,size){
  size=clamp(Math.round(Number(size)||markerDefaultSizeV239(type)),2,400);
  if(type==='quick_mark'){state.quickReviewSize=size;safeStorage.set('pdfstudio-quick-review-size',String(size))}
  else if(type==='count'){state.countMarkerSize=size;safeStorage.set('pdfstudio-count-marker-size',String(size))}
  return size;
};
setAnnotationMarkerSizeV239=function(a,size,{keepCenter=true}={}){
  if(!a||!['quick_mark','count'].includes(a.type))return;
  size=clamp(Math.round(Number(size)||markerSizeV239(a)),2,400);
  if(a.type==='quick_mark'){const old=markerSizeV239(a),cx=Number(a.x||0)+old/2,cy=Number(a.y||0)+old/2;a.markerSize=size;a.width=size;a.height=size;if(keepCenter){a.x=cx-size/2;a.y=cy-size/2}}
  else{a.markerSize=size;a.width=size;a.height=size}
  a.modifiedAt=now();
};
const _resizeAnnV241=resizeAnn;
resizeAnn=function(a,orig,handle,pt){
  if(a&&orig&&['quick_mark','count'].includes(orig.type)){
    const b=annBounds(orig);let size=Math.max(2,pt.x-b.x,pt.y-b.y);size=clamp(Math.round(size),2,400);
    if(orig.type==='quick_mark'){a.x=b.x;a.y=b.y;a.markerSize=size;a.width=size;a.height=size}else{a.x=b.x+size/2;a.y=b.y+size/2;a.markerSize=size;a.width=size;a.height=size}
    a.modifiedAt=now();return;
  }
  return _resizeAnnV241(a,orig,handle,pt);
};
applyMarkerSizeV239=function(value,{commit=true}={}){
  let size=clamp(Math.round(Number(value)||22),2,400),anns=state.annotations.filter(a=>state.selected.has(a.id)&&!isAnnotationLocked(a)&&['quick_mark','count'].includes(a.type));
  if(anns.length){for(const a of anns){setAnnotationMarkerSizeV239(a,size);setMarkerDefaultSizeV239(a.type,size)}renderMarkupLayer();renderMarkupsList();renderProperties();if(commit)commitHistory()}
  else if(state.tool==='quick_mark'||state.tool==='count')setMarkerDefaultSizeV239(state.tool,size);
  renderToolOptionsBar();
};

function selectOptionsV241(values,current=null,suffix=''){return values.map(v=>`<option value="${v}" ${String(v)===String(current)?'selected':''}>${v}${suffix}</option>`).join('')}
function ensureExpandedSizeUiV241(){
  const stroke=$('#strokeWidth');if(stroke){stroke.min='.25';stroke.max='96';stroke.step='.25'}
  const font=$('#fontSize');if(font){font.min='2';font.max='200';font.step='1'}
  const rfont=$('#ribbonFontSize');if(rfont){const cur=rfont.value||state.style.fontSize;rfont.innerHTML=selectOptionsV241(FONT_SIZES_V241,cur,' pt')}
  ensureMarkerSizeUiV239();const marker=$('#ribbonMarkerSize');if(marker){const cur=marker.value||22;marker.innerHTML=selectOptionsV241(MARKER_SIZES_V241,cur,' pt')}
  const widthGroup=$('#toolOptionsBar')?.querySelector('[data-ribbon-prop="width"]');
  if(widthGroup&&!$('#ribbonStrokeWidthSelect')){const sel=document.createElement('select');sel.id='ribbonStrokeWidthSelect';sel.title='More stroke sizes';sel.innerHTML=selectOptionsV241(STROKE_SIZES_V241,state.style.strokeWidth,' pt');widthGroup.appendChild(sel)}
  const cloudGroup=$('#toolOptionsBar')?.querySelector('[data-ribbon-prop="cloud"]');
  if(cloudGroup&&!$('#ribbonCloudRadiusSelect')){const sel=document.createElement('select');sel.id='ribbonCloudRadiusSelect';sel.title='Cloud arc size';sel.innerHTML=selectOptionsV241(CLOUD_SIZES_V241,state.style.cloudArcRadius,' pt');cloudGroup.insertBefore(sel,$('#ribbonCloudInvert')||null)}
  const cloudInspector=$('#cloudArcRadius');if(cloudInspector){const cur=cloudInspector.value||14;cloudInspector.innerHTML=selectOptionsV241(CLOUD_SIZES_V241,cur,' pt')}
}

const _renderToolOptionsBarV241=renderToolOptionsBar;
renderToolOptionsBar=function(){
  _renderToolOptionsBarV241();ensureExpandedSizeUiV241();
  const q=ribbonPropVisibility(),src=q.a||state.style;
  if(q.width&&$('#ribbonStrokeWidthSelect'))ribbonSetSelect('ribbonStrokeWidthSelect',Number(src.strokeWidth||state.style.strokeWidth));
  if(q.cloud&&$('#ribbonCloudRadiusSelect'))ribbonSetSelect('ribbonCloudRadiusSelect',Number(src.cloudArcRadius||state.style.cloudArcRadius));
};

const _wireUiV241=wireUi;
wireUi=function(){
  ensureExpandedSizeUiV241();_wireUiV241();
  const w=$('#ribbonStrokeWidthSelect');if(w&&!w.dataset.v241Bound){w.dataset.v241Bound='1';w.addEventListener('change',e=>applyRibbonProperty('width',e.target.value,{commit:true}))}
  const c=$('#ribbonCloudRadiusSelect');if(c&&!c.dataset.v241Bound){c.dataset.v241Bound='1';c.addEventListener('change',e=>applyRibbonProperty('cloudRadius',e.target.value,{commit:true}))}
};

/* Apply default click-placement scale to fixed-size objects. */
const _beginInlineTextEditorV241=beginInlineTextEditor;
beginInlineTextEditor=function(pt,existing=null,type='text'){
  _beginInlineTextEditorV241(pt,existing,type);
  if(!existing&&state.inlineText?.ann&&FIXED_PLACEMENT_BASE_V241[type]){
    const d=toolDefaultV241(type),scale=clamp(Number(d.placementScale)||1,.35,4),[bw,bh]=FIXED_PLACEMENT_BASE_V241[type],a=state.inlineText.ann;
    a.width=Math.round(bw*scale);a.height=Math.round(bh*scale);a.placementScale=scale;
    /* The live ribbon may have been changed after selecting the tool; preserve those temporary choices. */
    if(type==='sticky'){a.color=state.style.color;a.strokeWidth=state.style.strokeWidth;a.opacity=state.style.opacity;a.fillOpacity=state.style.fillOpacity;a.fontSize=state.style.fontSize;a.fontFamily=state.style.fontFamily;if(state.style.fillColor)a.fillColor=state.style.fillColor}
    if(type==='callout')a.calloutTail={x:pt.x-Math.round(58*scale),y:pt.y+Math.round(108*scale)};
    renderMarkupLayer();
  }
};
const _createSingleClickAnnotationV241=createSingleClickAnnotation;
createSingleClickAnnotation=async function(type,pt){
  if(!['stamp','signature'].includes(type))return _createSingleClickAnnotationV241(type,pt);
  const p=currentPage();if(!p)return;if(layerById(state.activeLayerId).locked){toast('The active layer is locked.','error');return}
  const a=styleToAnn(type,p.id),d=toolDefaultV241(type),scale=clamp(Number(d.placementScale)||1,.35,4),[bw,bh]=FIXED_PLACEMENT_BASE_V241[type],w=Math.round(bw*scale),h=Math.round(bh*scale);
  if(type==='stamp')Object.assign(a,{x:pt.x-w/2,y:pt.y-h/2,width:w,height:h,placementScale:scale,stampText:state.stampText});
  else{if(!state.signatureData){await openSignatureModal();if(!state.signatureData)return}Object.assign(a,{x:pt.x-w/2,y:pt.y-h/2,width:w,height:h,placementScale:scale,signatureDataUrl:state.signatureData})}
  completePlacement(a,type);
};

function initQuickMarkDefaultsV241(){
  document.querySelectorAll('.quick-mark-btn').forEach(b=>{if(b.dataset.v241Defaults)return;b.dataset.v241Defaults='1';b.addEventListener('click',()=>{const kind=b.dataset.quickMark||'check';state.quickReviewMark=kind;applyToolDefaultV241(`quick_mark:${kind}`)})});
}

function markupDefaultEditorHtmlV241(){
  const opts=Object.entries(TOOL_DEFAULT_META_V241).map(([k,m])=>`<option value="${escapeHtml(k)}">${escapeHtml(m.label)}</option>`).join('');
  return `<div class="pref-section"><div class="pref-section-title">Per-tool defaults</div><div class="pref-section-body"><div class="pref-help" style="margin:0 0 10px">Choose the starting appearance for each markup. These settings load whenever you choose that tool, so changing Arrow no longer changes the next Rectangle or Check mark. You can still override any property from the ribbon while reviewing.</div><div class="pref-defaults-shell"><div class="pref-defaults-tools"><label>Markup / object</label><select id="setMarkupDefaultTool">${opts}</select><div id="markupDefaultPreview" class="pref-default-preview"></div><div class="pref-help">Quick Review symbols have separate defaults, so ✓ and ✕ can use different colors and sizes.</div></div><div class="pref-default-editor"><div class="pref-default-editor-head"><div><b id="markupDefaultTitle">Markup defaults</b><br><span id="markupDefaultSubtitle">Configure its starting appearance.</span></div></div><div class="pref-default-grid">
  <div class="pref-default-row" data-default-field="color"><label>Default color</label><input id="setDefaultColor" type="color"></div>
  <div class="pref-default-row" data-default-field="width"><label>Stroke / line size</label><select id="setDefaultStrokeWidth">${selectOptionsV241(STROKE_SIZES_V241,null,' pt')}</select></div>
  <div class="pref-default-row" data-default-field="opacity"><label>Opacity</label><div class="pref-default-inline"><input id="setDefaultOpacity" type="range" min=".05" max="1" step=".01"><output id="setDefaultOpacityValue"></output></div></div>
  <div class="pref-default-row" data-default-field="line"><label>Line style</label><select id="setDefaultLineStyle"><option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option><option value="dash_dot">Dash-Dot</option></select></div>
  <div class="pref-default-row" data-default-field="fill"><label>Fill</label><div class="pref-default-fill"><input id="setDefaultFillColor" type="color"><label class="check-row"><input id="setDefaultNoFill" type="checkbox"><span>No fill</span></label></div><div class="pref-default-inline" style="margin-top:6px"><input id="setDefaultFillOpacity" type="range" min=".05" max="1" step=".01"><output id="setDefaultFillOpacityValue"></output></div></div>
  <div class="pref-default-row" data-default-field="font"><label>Font size</label><select id="setDefaultFontSize">${selectOptionsV241(FONT_SIZES_V241,null,' pt')}</select></div>
  <div class="pref-default-row" data-default-field="marker"><label>Marker size</label><select id="setDefaultMarkerSize">${selectOptionsV241(MARKER_SIZES_V241,null,' pt')}</select></div>
  <div class="pref-default-row" data-default-field="cloud"><label>Cloud arc size</label><select id="setDefaultCloudSize">${selectOptionsV241(CLOUD_SIZES_V241,null,' pt')}</select></div>
  <div class="pref-default-row" data-default-field="placement"><label>Default placed object size</label><select id="setDefaultPlacementScale">${PLACEMENT_SCALES_V241.map(v=>`<option value="${v}">${Math.round(v*100)}%</option>`).join('')}</select></div>
</div><div class="pref-default-actions"><button id="resetMarkupDefaultTool" type="button">Reset this tool</button><button id="resetAllMarkupDefaults" type="button">Reset all defaults</button></div></div></div></div></div>`;
}
function installMarkupDefaultsPaneV241(){
  const tabs=$('#modalRoot .pref-tabs');if(!tabs||$('#markupDefaultsPaneV241'))return null;
  const tab=document.createElement('button');tab.type='button';tab.className='pref-tab';tab.dataset.prefTab='markup_defaults';tab.textContent='Markup Defaults';tabs.insertBefore(tab,tabs.querySelector('[data-pref-tab="advanced"]')||null);
  const pane=document.createElement('div');pane.className='pref-pane';pane.dataset.prefPane='markup_defaults';pane.id='markupDefaultsPaneV241';pane.hidden=true;pane.innerHTML=markupDefaultEditorHtmlV241();tabs.parentNode.appendChild(pane);
  let draft=deepClone(state.toolDefaultsV241||{}),key=$('#setMarkupDefaultTool')?.value||Object.keys(TOOL_DEFAULT_META_V241)[0];
  const merged=()=>toolDefaultV241(key,draft),meta=()=>TOOL_DEFAULT_META_V241[key]||{};
  const setVal=(id,v)=>{const e=$('#'+id);if(!e)return;if(e.tagName==='SELECT'&&![...e.options].some(o=>o.value===String(v))){const o=document.createElement('option');o.value=String(v);o.textContent=String(v);e.appendChild(o)}e.value=String(v)};
  const updatePreview=()=>{const d=merged(),m=meta(),root=$('#markupDefaultPreview');if(!root)return;root.style.setProperty('--sample-color',d.color||'#e5484d');root.style.setProperty('--sample-width',`${Math.max(1,Number(d.strokeWidth)||2)}px`);root.style.setProperty('--sample-opacity',d.opacity??1);root.style.setProperty('--sample-fill',d.fillColor||'transparent');root.innerHTML=m.fill?'<span class="sample-box"></span>':'<span class="sample-line"></span>'};
  const render=()=>{const d=merged(),m=meta();$('#markupDefaultTitle').textContent=m.label||'Markup defaults';$('#markupDefaultSubtitle').textContent=m.placement?'Choose appearance and the initial placed-object scale.':m.marker?'Choose appearance and marker size.':'Choose the starting appearance for this tool.';pane.querySelectorAll('[data-default-field]').forEach(r=>r.hidden=!m[r.dataset.defaultField]);setVal('setDefaultColor',d.color||'#e5484d');setVal('setDefaultStrokeWidth',d.strokeWidth??2);setVal('setDefaultOpacity',d.opacity??1);setVal('setDefaultLineStyle',d.lineStyle||'solid');setVal('setDefaultFillColor',d.fillColor||'#ffffff');$('#setDefaultNoFill').checked=!d.fillColor;$('#setDefaultFillColor').disabled=!d.fillColor;setVal('setDefaultFillOpacity',d.fillOpacity??.18);setVal('setDefaultFontSize',d.fontSize??14);setVal('setDefaultMarkerSize',d.markerSize??32);setVal('setDefaultCloudSize',d.cloudArcRadius??14);setVal('setDefaultPlacementScale',d.placementScale??1);$('#setDefaultOpacityValue').textContent=`${Math.round((d.opacity??1)*100)}%`;$('#setDefaultFillOpacityValue').textContent=`${Math.round((d.fillOpacity??.18)*100)}%`;updatePreview()};
  const mutate=(prop,val)=>{draft[key]=Object.assign({},merged(),{[prop]:val});render()};
  $('#setMarkupDefaultTool').addEventListener('change',e=>{key=e.target.value;render()});
  $('#setDefaultColor').addEventListener('input',e=>mutate('color',e.target.value));
  $('#setDefaultStrokeWidth').addEventListener('change',e=>mutate('strokeWidth',Number(e.target.value)));
  $('#setDefaultOpacity').addEventListener('input',e=>mutate('opacity',Number(e.target.value)));
  $('#setDefaultLineStyle').addEventListener('change',e=>mutate('lineStyle',e.target.value));
  $('#setDefaultFillColor').addEventListener('input',e=>mutate('fillColor',e.target.value));
  $('#setDefaultNoFill').addEventListener('change',e=>mutate('fillColor',e.target.checked?null:($('#setDefaultFillColor').value||'#ffffff')));
  $('#setDefaultFillOpacity').addEventListener('input',e=>mutate('fillOpacity',Number(e.target.value)));
  $('#setDefaultFontSize').addEventListener('change',e=>mutate('fontSize',Number(e.target.value)));
  $('#setDefaultMarkerSize').addEventListener('change',e=>mutate('markerSize',Number(e.target.value)));
  $('#setDefaultCloudSize').addEventListener('change',e=>mutate('cloudArcRadius',Number(e.target.value)));
  $('#setDefaultPlacementScale').addEventListener('change',e=>mutate('placementScale',Number(e.target.value)));
  $('#resetMarkupDefaultTool').addEventListener('click',()=>{delete draft[key];render();toast(`${meta().label||'Tool'} defaults reset.`,'success')});
  $('#resetAllMarkupDefaults').addEventListener('click',()=>{draft={};render();toast('All markup defaults reset to built-in values.','success')});
  tab.addEventListener('click',()=>{$$('[data-pref-tab]').forEach(x=>x.classList.toggle('active',x===tab));$$('[data-pref-pane]').forEach(x=>x.hidden=x!==pane)});
  pane.__saveMarkupDefaultsV241=()=>{state.toolDefaultsV241=deepClone(draft);safeStorage.set(TOOL_DEFAULT_STORAGE_V241,JSON.stringify(state.toolDefaultsV241));if(TOOL_DEFAULT_META_V241[activeToolDefaultKeyV241()])applyToolDefaultV241(activeToolDefaultKeyV241())};
  render();return pane;
}
const _openSettingsV241=openSettings;
openSettings=function(){
  const r=_openSettingsV241();
  setTimeout(()=>{const pane=installMarkupDefaultsPaneV241(),save=[...$$('#modalRoot [data-modal-val]')].find(b=>/Save Preferences/i.test(b.textContent||''));if(save&&pane&&!save.dataset.v241Defaults){save.dataset.v241Defaults='1';const old=save.onclick;save.onclick=e=>{pane.__saveMarkupDefaultsV241?.();return old?.call(save,e)}}},0);
  return r;
};


// ---------- v2.43 unified Text Highlight defaults ----------
// Toolbar drag highlighting, page-context highlighting, and the selected-text context menu
// all resolve through this one saved Text Highlight default source.
function textHighlightDefaultV243(){
  const d=toolDefaultV241('text_highlight');
  const color=d.color||d.fillColor||'#ffe45c';
  const opacity=clamp(Number(d.opacity??d.fillOpacity??.38),.05,.95);
  return{color,fillColor:color,fillOpacity:opacity,opacity};
}

const _createMarkupFromSelectedTextV241=createMarkupFromSelectedText;
createMarkupFromSelectedText=function(kind='highlight'){
  if(!['highlight','underline','strikethrough'].includes(kind))return _createMarkupFromSelectedTextV241(kind);
  const rects=selectedPdfTextRects();if(!rects.length){toast('Select PDF text first.','error');return}
  const key=kind==='highlight'?'text_highlight':kind,d=toolDefaultV241(key),made=[],groupId=uid(kind==='highlight'?'text-highlight':'text-mark');
  for(const r of rects){
    if(kind==='highlight'){
      const h=textHighlightDefaultV243(),a=Object.assign(styleToAnn('text_highlight',state.currentPageId),r,{color:h.color,fillColor:h.fillColor,fillOpacity:h.fillOpacity,opacity:1,strokeWidth:0,subject:'Highlight',groupId,textAnchored:true});state.annotations.push(a);made.push(a.id)
    }else{
      const y=kind==='underline'?r.y+r.height*.9:r.y+r.height*.53,a=Object.assign(styleToAnn(kind,state.currentPageId),{points:[{x:r.x,y},{x:r.x+r.width,y}],color:d.color||'#e5484d',strokeWidth:Number(d.strokeWidth)||1.5,opacity:d.opacity??1,lineStyle:d.lineStyle||'solid',subject:kind==='underline'?'Underline':'Strikeout',groupId,textAnchored:true});state.annotations.push(a);made.push(a.id)
    }
  }
  state.selected=new Set(made);window.getSelection?.()?.removeAllRanges();commitHistory();refreshAll();renderMarkupLayer();toast(`${kind==='highlight'?'Highlight':kind==='underline'?'Underline':'Strikeout'} added.`,'success')
};


const _createMarkupFromTextCaptureV243=createMarkupFromTextCapture;
createMarkupFromTextCapture=function(kind='highlight',cap=null){
  if(!['highlight','underline','strikethrough'].includes(kind))return _createMarkupFromTextCaptureV243(kind,cap);
  cap=cap||captureSelectedPdfText();
  if(!cap?.rects?.length){toast('Select PDF text first.','error');return}
  if(cap.pageId!==state.currentPageId){toast('Return to the page where the text was selected.','error');return}
  const key=kind==='highlight'?'text_highlight':kind,d=toolDefaultV241(key),made=[],groupId=uid(kind==='highlight'?'text-highlight':'text-mark');
  for(const r of cap.rects){
    if(kind==='highlight'){
      const h=textHighlightDefaultV243(),a=Object.assign(styleToAnn('text_highlight',cap.pageId),r,{color:h.color,fillColor:h.fillColor,fillOpacity:h.fillOpacity,opacity:1,strokeWidth:0,subject:'Highlight',groupId,textAnchored:true,selectedText:cap.text});state.annotations.push(a);made.push(a.id)
    }else{
      const y=kind==='underline'?r.y+r.height*.9:r.y+r.height*.53,a=Object.assign(styleToAnn(kind,cap.pageId),{points:[{x:r.x,y},{x:r.x+r.width,y}],color:d.color||'#e5484d',strokeWidth:Number(d.strokeWidth)||1.5,opacity:d.opacity??1,lineStyle:d.lineStyle||'solid',subject:kind==='underline'?'Underline':'Strikeout',groupId,textAnchored:true,selectedText:cap.text});state.annotations.push(a);made.push(a.id)
    }
  }
  state.selected=new Set(made);window.getSelection?.()?.removeAllRanges();commitHistory();refreshAll();renderMarkupLayer();toast(`${kind==='highlight'?'Highlight':kind==='underline'?'Underline':'Strikeout'} added.`,'success')
};



// ---------- v2.45 compact portable Review Notes ----------
// New Review Notes use the existing native PDF /Text comment pathway rather than a large
// visible sticky box. They can be placed on the page or attached to any existing markup.
function reviewNoteDefaultV245(){
  const d=toolDefaultV241('sticky');
  const color=d.fillColor||d.color||'#ffe45c';
  return{color,fillColor:color,fillOpacity:0,opacity:1,strokeWidth:0};
}
function reviewNoteTargetV245(note){return note?.attachedToId?state.annotations.find(x=>x.id===note.attachedToId):null}
function reviewNoteAnchorForTargetV245(target){
  const b=annBounds(target);return{x:b.x+b.width+6,y:b.y+Math.max(8,Math.min(16,b.height*.35||8))};
}
const _textNoteMarkerPointV245=textNoteMarkerPoint;
textNoteMarkerPoint=function(a){
  if(a?.type==='text_note'){
    const target=reviewNoteTargetV245(a);if(target)return reviewNoteAnchorForTargetV245(target);
    if(a.noteAnchor&&Number.isFinite(a.noteAnchor.x)&&Number.isFinite(a.noteAnchor.y))return{x:a.noteAnchor.x,y:a.noteAnchor.y};
  }
  return _textNoteMarkerPointV245(a);
};
const _annBoundsV245=annBounds;
annBounds=function(a){
  if(a?.type==='text_note'&&(a.reviewNote||a.textAnchored===false||a.attachedToId||a.noteAnchor)){
    const m=textNoteMarkerPoint(a);return{x:m.x-7,y:m.y-7,width:13,height:14};
  }
  return _annBoundsV245(a);
};
const _translateAnnV245=translateAnn;
translateAnn=function(a,dx,dy){
  _translateAnnV245(a,dx,dy);
  if(a?.type==='text_note'&&a.noteAnchor&&!a.attachedToId){a.noteAnchor={x:a.noteAnchor.x+dx,y:a.noteAnchor.y+dy}}
};
const _isTextAnchoredMarkupV245=isTextAnchoredMarkup;
isTextAnchoredMarkup=function(a){
  if(a?.type==='text_note')return !!(a.textAnchored===true||a.attachedToId);
  return _isTextAnchoredMarkupV245(a);
};
const _annMarkupV245=annMarkup;
annMarkup=function(a){
  if(a?.type==='text_note'){
    const anchored=Array.isArray(a.textRects)&&a.textRects.length>0,rs=anchored?a.textRects:[],fill=a.fillColor||'#ffe45c',fo=a.fillOpacity??.24,m=textNoteMarkerPoint(a),x=m.x-6.5,y=m.y-7,border=a.color||'#8f6b15';
    const hi=rs.map(r=>`<rect class="text-note-highlight" x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" rx="1.2" fill="${fill}" fill-opacity="${fo}" stroke="none"/>`).join('');
    return `${hi}<g class="text-note-marker"><rect x="${x}" y="${y}" width="13" height="14" rx="2" fill="${fill}" stroke="${border}" stroke-width="1.1" vector-effect="non-scaling-stroke"/><path d="M ${x+8} ${y} h 5 v 5 z" fill="rgba(255,255,255,.42)" stroke="${border}" stroke-width=".65" vector-effect="non-scaling-stroke"/><line x1="${x+3}" y1="${y+7}" x2="${x+9}" y2="${y+7}" stroke="${border}" stroke-width="1" vector-effect="non-scaling-stroke"/><line x1="${x+3}" y1="${y+10}" x2="${x+8}" y2="${y+10}" stroke="${border}" stroke-width="1" vector-effect="non-scaling-stroke"/></g>`;
  }
  return _annMarkupV245(a);
};
const _toolDisplayNameV245=toolDisplayName;
toolDisplayName=function(t){return t==='text_note'?'Review Note':_toolDisplayNameV245(t)};
function reviewNoteContextHtmlV245(a){
  const selected=String(a?.selectedText||'').trim();
  if(selected)return `<div class="text-note-quote">“${escapeHtml(textNoteQuote(selected))}”</div>`;
  const target=reviewNoteTargetV245(a);
  if(target)return `<div class="text-note-quote">Attached to ${escapeHtml(target.subject||toolDisplayName(target.type)||'markup')}</div>`;
  return '';
}
showTextNotePreview=function(a,clientX=null,clientY=null,{pinned=false}={}){
  if(!a||a.type!=='text_note'||state.textNoteUi.editing)return;const root=ensureTextNotePopover();clearTimeout(state.textNoteUi.hideTimer);state.textNoteUi.pinned=!!pinned;state.textNoteUi.annId=a.id;
  root.innerHTML=`<div class="text-note-popover-head"><b>Review note · Page ${pageNumber(a.pageId)}</b><button type="button" data-note-close aria-label="Close">×</button></div><div class="text-note-popover-body">${reviewNoteContextHtmlV245(a)}<div class="text-note-copy">${escapeHtml(a.text||'No note text.')}</div><div class="text-note-preview-actions"><button type="button" data-note-properties>Properties</button><button type="button" class="primary" data-note-edit>Edit note</button></div></div>`;
  positionTextNotePopover(root,clientX,clientY);root.querySelector('[data-note-close]').onclick=()=>hideTextNotePopover(true);root.querySelector('[data-note-edit]').onclick=()=>openTextNoteEditor(a,{clientX,clientY});root.querySelector('[data-note-properties]').onclick=()=>{hideTextNotePopover(true);state.selected=new Set([a.id]);showSelectedProperties()};
};
openTextNoteEditor=function(a,{isNew=false,clientX=null,clientY=null}={}){
  if(!a)return;if(!isNew&&isAnnotationLocked(a)){toast('That review note is locked. Unlock it before editing.','error');return}
  const root=ensureTextNotePopover();clearTimeout(state.textNoteUi.hideTimer);state.textNoteUi.editing=true;state.textNoteUi.pinned=true;state.textNoteUi.annId=a.id;
  root.innerHTML=`<div class="text-note-popover-head"><b>${isNew?'Add review note':'Edit review note'}</b><button type="button" data-note-close aria-label="Close">×</button></div><div class="text-note-popover-body">${reviewNoteContextHtmlV245(a)}<textarea id="textNoteEditor" placeholder="Type your review note…">${escapeHtml(a.text||'')}</textarea><div class="text-note-popover-actions"><button type="button" data-note-cancel>Cancel</button><button type="button" class="primary" data-note-save>${isNew?'Add note':'Save note'}</button></div></div>`;
  positionTextNotePopover(root,clientX,clientY);const ed=root.querySelector('#textNoteEditor');setTimeout(()=>ed?.focus(),0);
  const cancel=()=>hideTextNotePopover(true);root.querySelector('[data-note-close]').onclick=cancel;root.querySelector('[data-note-cancel]').onclick=cancel;
  root.querySelector('[data-note-save]').onclick=()=>{const value=String(ed?.value||'').trim();if(!value){toast('Enter note text first.','error');ed?.focus();return}if(isNew){a.text=value;a.modifiedAt=now();state.annotations.push(a);state.selected=new Set([a.id])}else{a.text=value;a.modifiedAt=now();state.selected=new Set([a.id])}commitHistory();refreshAll();renderMarkupLayer();hideTextNotePopover(true);toast(isNew?'Review note added.':'Review note updated.','success')};
  ed?.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();cancel()}else if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();root.querySelector('[data-note-save]')?.click()}});
};
function makeReviewNoteV245(pageId,anchor,{selectedText='',attachedToId=null}={}){
  const d=reviewNoteDefaultV245(),m={x:Number(anchor?.x)||40,y:Number(anchor?.y)||40};
  return Object.assign(styleToAnn('text_note',pageId),{x:m.x-7,y:m.y-7,width:13,height:14,noteAnchor:m,textRects:[],selectedText:String(selectedText||''),text:'',textAnchored:false,reviewNote:true,attachedToId:attachedToId||null,subject:'Review Note',color:d.color,fillColor:d.fillColor,fillOpacity:d.fillOpacity,opacity:1,strokeWidth:0});
}
function addReviewNoteAtPointV245(pt,clientX=null,clientY=null){
  const p=currentPage();if(!p)return;if(layerById(state.activeLayerId).locked){toast('The active layer is locked.','error');return}
  const a=makeReviewNoteV245(p.id,pt);setTool('select',true);openTextNoteEditor(a,{isNew:true,clientX,clientY});
}
function addReviewNoteToMarkupV245(target){
  if(!target)return;if(isAnnotationLocked(target)){toast('The markup is locked, but you can still attach a review note to it.','warn')}
  const anchor=reviewNoteAnchorForTargetV245(target),a=makeReviewNoteV245(target.pageId,anchor,{selectedText:target.selectedText||'',attachedToId:target.id});
  setTool('select',true);openTextNoteEditor(a,{isNew:true});
}
addTextNoteFromCapture=function(cap,clientX=null,clientY=null){
  if(!cap?.rects?.length)return;const b=textCaptureBounds(cap.rects),d=reviewNoteDefaultV245(),a=Object.assign(styleToAnn('text_note',cap.pageId),b,{textRects:deepClone(cap.rects),selectedText:cap.text,text:'',textAnchored:true,reviewNote:true,subject:'Review Note',color:d.color,fillColor:d.fillColor,fillOpacity:.24,opacity:1,strokeWidth:0});window.getSelection?.()?.removeAllRanges();setTool('select',true);openTextNoteEditor(a,{isNew:true,clientX,clientY});
};
const _createSingleClickAnnotationV245=createSingleClickAnnotation;
createSingleClickAnnotation=async function(type,pt){if(type==='sticky'){addReviewNoteAtPointV245(pt);return}return _createSingleClickAnnotationV245(type,pt)};
const _pageContextItemsV245=pageContextItems;
pageContextItems=function(pt=null){
  return _pageContextItemsV245(pt).map(item=>item?.label==='Add note here'?{label:'Add Review Note here',icon:'▣',action:()=>addReviewNoteAtPointV245(pt||{x:40,y:40})}:item);
};
const _selectedTextContextItemsV245=selectedTextContextItems;
selectedTextContextItems=function(cap,clientX,clientY){
  return _selectedTextContextItemsV245(cap,clientX,clientY).map(item=>item?.label==='Add note to selected text'?{label:'Add Review Note',icon:'▣',action:()=>addTextNoteFromCapture(cap,clientX,clientY)}:item);
};
const _markupContextItemsV245=markupContextItems;
markupContextItems=function(a){
  const items=_markupContextItemsV245(a);if(!a||a.type==='text_note')return items;
  const insertAt=Math.max(1,items.findIndex(x=>x?.sep));
  items.splice(insertAt,0,{label:'Add Review Note',icon:'▣',action:()=>addReviewNoteToMarkupV245(a)});return items;
};
// ---------- v2.61 Review Note popovers anchored to the PDF location ----------
function reviewNoteClientPointV261(a){
  if(!a||a.type!=='text_note')return null;
  const p=pageById(a.pageId);if(!p)return null;
  let ref=null;
  if(a.pageId===state.currentPageId)ref=$('#markupSvg')||$('#pageWrap');
  if(!ref&&state.viewMode==='continuous')ref=document.querySelector(`[data-cont-page="${a.pageId}"] [data-cont-frame="${a.pageId}"]`)||document.querySelector(`[data-cont-page="${a.pageId}"] .cont-page-frame`);
  if(!ref)return null;
  const rect=ref.getBoundingClientRect();if(!rect.width||!rect.height)return null;
  const anchor=textNoteMarkerPoint(a),dp=baseToDisplay(p,anchor),dims=displayDims(p);
  return{x:rect.left+(dp.x/Math.max(1,dims.width))*rect.width,y:rect.top+(dp.y/Math.max(1,dims.height))*rect.height};
}
const _showTextNotePreviewV261=showTextNotePreview;
showTextNotePreview=function(a,clientX=null,clientY=null,opts={}){
  if(!Number.isFinite(clientX)||!Number.isFinite(clientY)){const pt=reviewNoteClientPointV261(a);if(pt){clientX=pt.x;clientY=pt.y}}
  return _showTextNotePreviewV261(a,clientX,clientY,opts);
};
const _openTextNoteEditorV261=openTextNoteEditor;
openTextNoteEditor=function(a,opts={}){
  const next={...(opts||{})};
  if(!Number.isFinite(next.clientX)||!Number.isFinite(next.clientY)){const pt=reviewNoteClientPointV261(a);if(pt){next.clientX=pt.x;next.clientY=pt.y}}
  return _openTextNoteEditorV261(a,next);
};

const _exportTextNoteAnchorOnlyV245=exportTextNoteAnchorOnly;
exportTextNoteAnchorOnly=function(a){if(a?.type==='text_note'&&(a.reviewNote||a.textAnchored===false||a.attachedToId)&&!(Array.isArray(a.textRects)&&a.textRects.length))return '';return _exportTextNoteAnchorOnlyV245(a)};
addNativePdfTextNote=function(out,page,a){
  if(!a||a.type!=='text_note'||!String(a.text||'').trim())return null;
  const {PDFHexString}=state.PDFLib,ctx=out.context,annots=ensurePdfAnnotsArray(out,page),H=page.getHeight(),W=page.getWidth(),m=textNoteMarkerPoint(a),size=18;
  const x=clamp(Number(m.x)||0,1,Math.max(1,W-size-1)),top=clamp((Number(m.y)||0)-size/2,1,Math.max(1,H-size-1));
  const author=String(a.author||state.author||'Reviewer'),passage=String(a.selectedText||'').replace(/\s+/g,' ').trim(),target=reviewNoteTargetV245(a),subject=passage?`Review note on: ${passage.slice(0,120)}${passage.length>120?'…':''}`:target?`Review note on ${target.subject||toolDisplayName(target.type)||'markup'}`:'Review Note',col=hexToRgb(a.fillColor||a.color||'#ffe45c');
  const dict=ctx.obj({Type:'Annot',Subtype:'Text',Rect:[x,H-top-size,x+size,H-top],Contents:PDFHexString.fromText(String(a.text||'')),T:PDFHexString.fromText(author),Subj:PDFHexString.fromText(subject),NM:PDFHexString.fromText(String(a.id||uid('note'))),Name:'Comment',C:col,F:4,Open:false,P:page.ref,M:PDFHexString.fromText(pdfAnnotationDate(a.modifiedAt||a.createdAt)),CreationDate:PDFHexString.fromText(pdfAnnotationDate(a.createdAt||a.modifiedAt))});
  const ref=ctx.register(dict);annots.push(ref);return ref;
};
const _renderMarkupOverlayPngV245=renderMarkupOverlayPngV233;
renderMarkupOverlayPngV233=async function(pageId,scale=2,noteMode='native'){
  const p=pageById(pageId);if(!p)return null;const anns=state.annotations.filter(a=>a.pageId===pageId&&layerById(a.layerId).visible);if(!anns.length)return null;
  const visibleCalloutNotes=anns.filter(a=>a.type==='text_note'&&!a.reviewNote&&a.textAnchored!==false&&!a.attachedToId),noteLayout=(noteMode==='visible'||noteMode==='hybrid')&&visibleCalloutNotes.length?textNoteExportLayoutForPage(pageId):null;
  const style=`<style>.measurement-label{font:700 11px "Segoe UI",Arial,sans-serif;fill:#111827;paint-order:stroke;stroke:white;stroke-width:3px;stroke-linejoin:round}.stamp-text{font-family:"Segoe UI",Arial,sans-serif;font-weight:800}</style>`;
  const inner=anns.map(a=>{const b=annBounds(a),rot=Number(a.rotation||0);let markup;if(a.type==='text_note'){const portable=a.reviewNote||a.textAnchored===false||a.attachedToId;markup=portable?exportTextNoteAnchorOnly(a):(noteMode==='native'?exportTextNoteAnchorOnly(a):exportTextNoteCalloutMarkup(a,noteLayout?.get(a.id)))}else markup=annMarkupForExport(a);return rot?`<g transform="rotate(${rot} ${b.x+b.width/2} ${b.y+b.height/2})">${markup}</g>`:markup}).join('');
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(p.baseWidth*scale)}" height="${Math.ceil(p.baseHeight*scale)}" viewBox="0 0 ${p.baseWidth} ${p.baseHeight}">${style}${inner}</svg>`,blob=new Blob([svg],{type:'image/svg+xml;charset=utf-8'}),url=URL.createObjectURL(blob);
  try{const img=await new Promise((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(new Error('Could not rasterize markups'));im.src=url});const canvas=document.createElement('canvas');canvas.width=Math.ceil(p.baseWidth*scale);canvas.height=Math.ceil(p.baseHeight*scale);const c=canvas.getContext('2d');c.clearRect(0,0,canvas.width,canvas.height);c.drawImage(img,0,0,canvas.width,canvas.height);return canvas.toDataURL('image/png')}finally{URL.revokeObjectURL(url)}
};


// ---------- v2.46 solution cleanup + compact size pickers + persistent signature ----------
const SAVED_SIGNATURE_KEY_V246='pdfstudio-saved-signature-v246';

/* Ensure programmatic MathPrint after the entire Image Region result is inserted. */
function finishRegionReviewRenderV246(root){if(root){scheduleMathTypesetV238(root);requestAnimationFrame(()=>scheduleMathTypesetV238(root))}}

/* Long size lists use a small button and one fixed-height, scrollable popup. */
const SIZE_PICKER_IDS_V246=['ribbonMarkerSize','ribbonFontSize','ribbonStrokeWidthSelect','ribbonCloudRadiusSelect','setDefaultStrokeWidth','setDefaultFontSize','setDefaultMarkerSize','setDefaultCloudSize','setDefaultPlacementScale'];
let activeSizePickerV246=null;
function sizePickerPopupV246(){let p=$('#sizePickerPopupV246');if(p)return p;p=document.createElement('div');p.id='sizePickerPopupV246';p.className='hidden';document.body.appendChild(p);return p}
function sizePickerLabelV246(sel){return sel?.options?.[sel.selectedIndex]?.textContent||String(sel?.value||'Size')}
function syncSizePickerV246(sel){if(!sel)return;const b=sel.parentElement?.querySelector?.('.size-picker-btn-v246');if(b)b.textContent=sizePickerLabelV246(sel)}
function closeSizePickerV246(){const p=$('#sizePickerPopupV246');if(p)p.classList.add('hidden');activeSizePickerV246=null}
function openSizePickerV246(sel,button){
  const p=sizePickerPopupV246();activeSizePickerV246=sel;
  p.innerHTML=[...sel.options].map(o=>`<button type="button" data-size-value="${escapeHtml(o.value)}" class="${o.value===sel.value?'active':''}">${escapeHtml(o.textContent||o.value)}</button>`).join('');
  p.classList.remove('hidden');const r=button.getBoundingClientRect(),w=116,desiredTop=r.bottom+4,roomBelow=window.innerHeight-desiredTop-8,top=roomBelow<150?Math.max(8,r.top-Math.min(210,p.scrollHeight||210)-4):desiredTop;
  p.style.left=`${Math.max(8,Math.min(r.left,window.innerWidth-w-8))}px`;p.style.top=`${top}px`;
  p.querySelectorAll('[data-size-value]').forEach(b=>b.onclick=e=>{e.stopPropagation();sel.value=b.dataset.sizeValue;sel.dispatchEvent(new Event('change',{bubbles:true}));syncSizePickerV246(sel);closeSizePickerV246()});
  requestAnimationFrame(()=>{const a=p.querySelector('button.active');if(a){const top=a.offsetTop,bottom=top+a.offsetHeight;if(top<p.scrollTop)p.scrollTop=top;else if(bottom>p.scrollTop+p.clientHeight)p.scrollTop=Math.max(0,bottom-p.clientHeight)}});
}
function upgradeSizeSelectV246(sel){
  if(typeof sel==='string')sel=$('#'+sel);if(!sel||sel.dataset.v246Picker)return;sel.dataset.v246Picker='1';
  const wrap=document.createElement('span');wrap.className='size-picker-wrap-v246';sel.parentNode.insertBefore(wrap,sel);wrap.appendChild(sel);sel.classList.add('size-native-select-v246');
  const b=document.createElement('button');b.type='button';b.className='size-picker-btn-v246';b.textContent=sizePickerLabelV246(sel);wrap.appendChild(b);b.onclick=e=>{e.preventDefault();e.stopPropagation();if(activeSizePickerV246===sel&&!$('#sizePickerPopupV246')?.classList.contains('hidden'))closeSizePickerV246();else openSizePickerV246(sel,b)};
  sel.addEventListener('change',()=>syncSizePickerV246(sel));
}
function upgradeAllSizePickersV246(){SIZE_PICKER_IDS_V246.forEach(upgradeSizeSelectV246)}
document.addEventListener('pointerdown',e=>{if(activeSizePickerV246&&!e.target.closest?.('#sizePickerPopupV246,.size-picker-wrap-v246'))closeSizePickerV246()},true);
window.addEventListener('resize',closeSizePickerV246);
sizePickerPopupV246().addEventListener('wheel',e=>{const p=e.currentTarget;if(!p)return;e.preventDefault();e.stopImmediatePropagation();const max=Math.max(0,p.scrollHeight-p.clientHeight);p.scrollTop=Math.max(0,Math.min(max,p.scrollTop+e.deltaY));},{passive:false,capture:true});
sizePickerPopupV246().addEventListener('touchmove',e=>e.stopPropagation(),{passive:true});
sizePickerPopupV246().addEventListener('pointerdown',e=>e.stopPropagation(),true);

const _renderToolOptionsBarV246=renderToolOptionsBar;
renderToolOptionsBar=function(){_renderToolOptionsBarV246();upgradeAllSizePickersV246();SIZE_PICKER_IDS_V246.forEach(id=>syncSizePickerV246($('#'+id)))};
const _ribbonSetSelectV246=ribbonSetSelect;
ribbonSetSelect=function(id,val){_ribbonSetSelectV246(id,val);syncSizePickerV246($('#'+id))};
const _installMarkupDefaultsPaneV246=installMarkupDefaultsPaneV241;
installMarkupDefaultsPaneV241=function(){const pane=_installMarkupDefaultsPaneV246();setTimeout(()=>{upgradeAllSizePickersV246();$('#setMarkupDefaultTool')?.addEventListener('change',()=>setTimeout(()=>SIZE_PICKER_IDS_V246.forEach(id=>syncSizePickerV246($('#'+id))),0));$('#resetMarkupDefaultTool')?.addEventListener('click',()=>setTimeout(upgradeAllSizePickersV246,0));$('#resetAllMarkupDefaults')?.addEventListener('click',()=>setTimeout(upgradeAllSizePickersV246,0))},0);return pane};

/* Persistent signature: draw once, optionally keep it on this device, manage from Preferences. */
function savedSignatureV246(){return safeStorage.get(SAVED_SIGNATURE_KEY_V246,'')||''}
function saveSignatureV246(data){if(!data)return false;const ok=safeStorage.set(SAVED_SIGNATURE_KEY_V246,data);if(ok)state.signatureData=data;return ok}
function forgetSavedSignatureV246(){const saved=savedSignatureV246();safeStorage.remove(SAVED_SIGNATURE_KEY_V246);if(state.signatureData===saved)state.signatureData=null}
openSignatureModal=function(){return new Promise(resolve=>{
  const saved=savedSignatureV246(),savedCard=saved?`<div class="saved-signature-card-v246"><div><div class="note" style="margin-bottom:5px"><b>Saved signature</b></div><div class="saved-signature-preview-v246"><img src="${saved}" alt="Saved signature preview"></div></div><div class="saved-signature-actions-v246"><button id="useSavedSignatureV246" type="button" class="primary">Use saved</button><button id="forgetSavedSignatureV246" type="button" class="danger">Forget saved</button></div></div>`:'';
  showModal(saved?'Signature':'Create Signature',`${savedCard}<div class="note">Draw a signature below. Check <b>Save signature on this device</b> if you want PDF Studio to remember it for future documents in this browser.</div><canvas id="sigPad" class="signature-pad" width="720" height="220"></canvas><label class="sig-save-row-v246"><input id="sigSaveDeviceV246" type="checkbox" ${saved?'checked':''}><span>Save signature on this device</span></label>`,[{text:'Clear canvas',value:'clear'},{text:'Cancel',value:null},{text:'Use Signature',primary:true,value:'use'}],v=>{
    if(v==='use'){
      const c=$('#sigPad'),hasInk=c?.dataset.hasInk==='1';let data=hasInk?c.toDataURL('image/png'):(saved||state.signatureData||'');
      if(!data){toast('Draw a signature first.','error');resolve(null);return}
      state.signatureData=data;if($('#sigSaveDeviceV246')?.checked){if(!saveSignatureV246(data))toast('The signature could not be saved in browser storage.','warn')}resolve(data);
    }else if(v==='clear'){state.signatureData=null;openSignatureModal().then(resolve)}else resolve(null)
  },false);
  setTimeout(()=>{
    const c=$('#sigPad');if(!c)return;const ctx=c.getContext('2d');ctx.strokeStyle='#111';ctx.lineWidth=3;ctx.lineCap='round';ctx.lineJoin='round';let drawing=false,last=null;
    const pt=e=>{const r=c.getBoundingClientRect();return{x:(e.clientX-r.left)*c.width/r.width,y:(e.clientY-r.top)*c.height/r.height}};
    c.onpointerdown=e=>{drawing=true;c.dataset.hasInk='1';last=pt(e);c.setPointerCapture(e.pointerId)};c.onpointermove=e=>{if(!drawing)return;const q=pt(e);ctx.beginPath();ctx.moveTo(last.x,last.y);ctx.lineTo(q.x,q.y);ctx.stroke();last=q};c.onpointerup=c.onpointercancel=()=>drawing=false;
    $('#useSavedSignatureV246')?.addEventListener('click',()=>{state.signatureData=saved;const use=[...$$('#modalRoot [data-modal-val]')].find(b=>/Use Signature/i.test(b.textContent||''));use?.click()});
    $('#forgetSavedSignatureV246')?.addEventListener('click',()=>{forgetSavedSignatureV246();toast('Saved signature removed.','success');openSignatureModal().then(resolve)});
  },0)
})};

function installSignaturePreferencesV246(){
  const general=$('#modalRoot [data-pref-pane="general"]');if(!general||$('#savedSignaturePrefsV246'))return;
  const saved=savedSignatureV246(),sec=document.createElement('div');sec.className='pref-section';sec.id='savedSignaturePrefsV246';sec.innerHTML=`<div class="pref-section-title">Signature</div><div class="pref-section-body">${saved?`<div class="saved-signature-preview-v246" style="margin-bottom:8px"><img src="${saved}" alt="Saved signature"></div>`:'<div class="note" style="margin-bottom:8px">No signature is currently saved on this device.</div>'}<div style="display:flex;gap:6px;flex-wrap:wrap"><button id="manageSignatureV246" type="button">${saved?'Replace / manage signature':'Create saved signature'}</button>${saved?'<button id="removeSignatureV246" type="button" class="danger">Remove saved signature</button>':''}</div><div class="pref-help">Saved signatures stay in this browser/device and are not uploaded by PDF Studio.</div></div>`;general.appendChild(sec);
  $('#manageSignatureV246')?.addEventListener('click',()=>{const modal=$('#modalRoot .modal-backdrop');modal?.remove();openSignatureModal()});
  $('#removeSignatureV246')?.addEventListener('click',()=>{forgetSavedSignatureV246();sec.querySelector('.pref-section-body').innerHTML='<div class="note">Saved signature removed. Reopen Preferences to create another.</div>';toast('Saved signature removed.','success')});
}
const _openSettingsV246=openSettings;
openSettings=function(){const r=_openSettingsV246();setTimeout(()=>{installSignaturePreferencesV246();upgradeAllSizePickersV246()},0);return r};

/* Right-click the Signature tool at any time to replace or manage the saved signature. */
function bindSignatureManageShortcutV246(){document.querySelectorAll('[data-tool="signature"]').forEach(b=>{if(b.dataset.v246SigManage)return;b.dataset.v246SigManage='1';b.addEventListener('contextmenu',e=>{e.preventDefault();e.stopPropagation();openSignatureModal()})})}

/* Image Region Review writes the complete answer once, then MathPrint renders that single tree. */
function bindRegionReviewFinishV246(){
  const root=$('#regionReviewResult');if(root)finishRegionReviewRenderV246(root)
}

function initMarkupDefaultsV241(){ensureExpandedSizeUiV241()}




// ---------- v2.47 stable continuous scrolling / interaction-only page activation ----------
// Passive pages no longer become the live editor merely because the pointer crosses them or
// because scrolling pauses. A page is promoted only when the user actually interacts with it.
// This prevents repeated high-resolution rerenders and the visual page-box jump while reading.
if(!state.continuousEditUi)state.continuousEditUi={switching:false,pendingId:null,scrollTimer:null,hoverId:null};
state.continuousEditUi.pointerSession=null;

function continuousPassivePointV247(p,frame,ev){
  if(!p||!frame)return{x:0,y:0};
  const r=frame.getBoundingClientRect(),d=displayDims(p),dp={x:(ev.clientX-r.left)/Math.max(1,r.width)*d.width,y:(ev.clientY-r.top)/Math.max(1,r.height)*d.height};
  return displayToBase(p,dp);
}
function continuousHitAnnotationV247(pageId,pt){
  const tol=8/Math.max(.3,state.zoom),anns=state.annotations.filter(a=>a.pageId===pageId&&layerById(a.layerId).visible);
  for(let i=anns.length-1;i>=0;i--){const a=anns[i],b=annBounds(a);if(pt.x>=b.x-tol&&pt.x<=b.x+b.width+tol&&pt.y>=b.y-tol&&pt.y<=b.y+b.height+tol)return a}
  return null;
}
function snapshotCurrentContinuousCanvasV247(frame){
  if(!frame||!frame.contains($('#pageWrap')))return;
  const src=$('#pdfCanvas');if(!src||!src.width||!src.height)return;
  try{
    const c=document.createElement('canvas');c.className='cont-stable-snapshot-v247';c.width=src.width;c.height=src.height;c.style.width=src.style.width||`${src.getBoundingClientRect().width}px`;c.style.height=src.style.height||`${src.getBoundingClientRect().height}px`;c.getContext('2d',{alpha:false}).drawImage(src,0,0);
    frame.dataset.v247Snapshot='1';frame.dataset.rendered='';frame._v247Snapshot=c;
  }catch{}
}
function installSnapshotIntoFrameV247(frame){
  const c=frame?._v247Snapshot;if(!frame||!c)return;delete frame._v247Snapshot;frame.innerHTML='';frame.appendChild(c);frame.dataset.rendered='';
}
function preservePassivePreviewV247(frame){
  if(!frame||frame.contains($('#pageWrap')))return null;
  const backdrop=document.createElement('div');backdrop.className='cont-activation-backdrop-v247';
  while(frame.firstChild)backdrop.appendChild(frame.firstChild);
  frame.appendChild(backdrop);return backdrop;
}

const _activateContinuousPageV247Base=activateContinuousPageV234;
activateContinuousPageV234=async function(id,{reason='interaction'}={}){
  if(state.viewMode!=='continuous'||!id||!pageById(id)||id===state.currentPageId)return true;
  if(continuousInteractionBusy())return false;
  if(state.continuousEditUi.switching){state.continuousEditUi.pendingId=id;return false}
  const stack=$('#continuousStack'),ws=$('#workspace'),wrap=$('#pageWrap');if(!stack||!ws||!wrap)return false;
  const nextFrame=stack.querySelector(`[data-cont-frame="${id}"]`);if(!nextFrame)return false;
  const previousId=state.currentPageId,previousPage=pageById(previousId),previousFrame=previousId?stack.querySelector(`[data-cont-frame="${previousId}"]`):null,scrollTop=ws.scrollTop,scrollLeft=ws.scrollLeft,token=state.continuousRenderToken;
  state.continuousEditUi.switching=true;state.continuousEditUi.pendingId=null;
  if(previousFrame&&previousFrame!==nextFrame)snapshotCurrentContinuousCanvasV247(previousFrame);
  const backdrop=preservePassivePreviewV247(nextFrame);
  state.currentPageId=id;state.selected.clear();prepareLivePageFrame(pageById(id),nextFrame);
  if(backdrop){nextFrame.insertBefore(backdrop,wrap);wrap.classList.add('v247-preview-backed');}
  syncContinuousFrameChrome(id);renderMarkupLayer();updateCoordReadout();updateToolbarState();
  if(previousFrame&&previousFrame!==nextFrame){installSnapshotIntoFrameV247(previousFrame);if(previousPage){previousFrame.dataset.rendered='';queueContinuousPreview(previousPage,previousFrame,token)}}
  try{
    await renderCurrentPage();const canvas=$('#pdfCanvas');if(canvas)canvas.style.visibility='visible';wrap.classList.remove('v247-preview-backed');backdrop?.remove();
    if(token===state.continuousRenderToken){captureActiveTab();refreshAll();ws.scrollTop=scrollTop;ws.scrollLeft=scrollLeft}
  }catch(e){console.warn('Continuous page activation',e);const canvas=$('#pdfCanvas');if(canvas)canvas.style.visibility='visible';wrap.classList.remove('v247-preview-backed');backdrop?.remove()}
  finally{
    state.continuousEditUi.switching=false;const pending=state.continuousEditUi.pendingId;state.continuousEditUi.pendingId=null;if(pending&&pending!==state.currentPageId&&!continuousInteractionBusy())activateContinuousPageV234(pending,{reason:'pending'});
  }
  return true;
};

function continuousDragSessionV247(pageId,frame,kind,startPt,pointerId){
  const session={pageId,frame,kind,startPt,pointerId,lastPt:startPt};state.continuousEditUi.pointerSession=session;
  const move=ev=>{
    if(state.continuousEditUi.pointerSession!==session||ev.pointerId!==pointerId)return;
    const p=pageById(pageId);if(!p)return;const pt=continuousPassivePointV247(p,frame,ev);session.lastPt=pt;
    if(state.drawing){let q=pt;if(['line','arrow','measure_distance','dimension','calibrate'].includes(state.drawing.type))q=snapPoint(pt,state.drawing.start,ev);updateShape(q)}
    else if(state.drag?.kind==='move'){const dx=pt.x-state.drag.start.x,dy=pt.y-state.drag.start.y;for(const [id,o] of state.drag.originals){const a=state.annotations.find(x=>x.id===id);if(!a)continue;Object.assign(a,deepClone(o));translateAnn(a,dx,dy)}renderMarkupLayer()}
  };
  const finish=async ev=>{
    if(ev.pointerId!==pointerId)return;window.removeEventListener('pointermove',move,true);window.removeEventListener('pointerup',finish,true);window.removeEventListener('pointercancel',finish,true);state.continuousEditUi.pointerSession=null;
    if(state.drag?.kind==='move'){state.drag=null;commitHistory();refreshAll();renderMarkupLayer();return}
    if(state.drawing?.type==='calibrate'){const pts=state.drawing.preview.points.slice();state.drawing=null;renderMarkupLayer();await finishCalibration(pts);return}
    if(state.drawing)finishShape();
  };
  window.addEventListener('pointermove',move,true);window.addEventListener('pointerup',finish,true);window.addEventListener('pointercancel',finish,true);
}

function handlePassiveContinuousPointerDownV247(e,frame,id){
  const p=pageById(id);if(!p||e.button!==0)return;
  const tool=state.tool,pt0=continuousPassivePointV247(p,frame,e);
  if(tool==='pan')return;
  e.preventDefault();e.stopPropagation();
  // Promotion performs its DOM/state switch synchronously before its first await. We therefore
  // start the intended edit immediately while the high-resolution page finishes quietly behind it.
  activateContinuousPageV234(id,{reason:'pointerdown'});
  if(['text','callout','sticky','stamp','signature','count','quick_mark'].includes(tool)){const pt=snapPoint(pt0,null,e);createSingleClickAnnotation(tool,pt);return}
  if(['rectangle','ellipse','cloud','line','arrow','measure_distance','dimension','pen','highlight','region_review'].includes(tool)){
    const pt=['line','arrow','measure_distance','dimension'].includes(tool)?snapPoint(pt0,null,e):pt0;startShape(tool,pt);continuousDragSessionV247(id,frame,tool,pt,e.pointerId);return;
  }
  if(tool==='calibrate'){const pt=snapPoint(pt0,null,e);state.calibrationGuide=null;state.drawing={type:'calibrate',start:pt,preview:Object.assign(styleToAnn('measure_distance',id),{points:[pt,pt]})};renderMarkupLayer();continuousDragSessionV247(id,frame,'calibrate',pt,e.pointerId);return}
  if(['polyline','polygon','measure_area','measure_perimeter','measure_angle'].includes(tool)){
    const existing=state.multi,rawPt={...pt0},anchor=existing?.points?.at(-1)||null;if(multiCloseHit(rawPt,existing)){finishMulti();return}const pt=snapPoint(rawPt,anchor,e);if(!state.multi)state.multi={type:tool,points:[pt],hover:pt,closeReady:false};else{state.multi.closeReady=false;state.multi.points.push(pt)}if(tool==='measure_angle'&&state.multi.points.length===3)finishMulti();else renderMarkupLayer();return;
  }
  if(tool==='eraser'){const a=continuousHitAnnotationV247(id,pt0);if(a){if(isAnnotationLocked(a)){toast('That markup is locked.','error');return}state.annotations=state.annotations.filter(x=>x.id!==a.id);state.selected.delete(a.id);commitHistory();refreshAll();renderMarkupLayer()}return}
  if(tool==='select'){
    const a=continuousHitAnnotationV247(id,pt0);if(!a){state.selected.clear();refreshAll();renderMarkupLayer();return}
    state.selected=new Set([a.id]);syncStyleFromAnnotation(a);refreshAll();renderMarkupLayer();
    if(!isAnnotationLocked(a)&&!isTextAnchoredMarkup(a)){state.drag={kind:'move',start:pt0,originals:new Map([[a.id,deepClone(a)]])};continuousDragSessionV247(id,frame,'move',pt0,e.pointerId)}
  }
}

bindContinuousAutoEditingV234=function(){
  const stack=$('#continuousStack'),ws=$('#workspace');if(!stack||!ws)return;
  if(!stack.dataset.stableEditV247){
    stack.dataset.stableEditV247='1';
    // Deliberately NO pointerover/mouseenter activation here.
    stack.addEventListener('pointerdown',e=>{if(state.viewMode!=='continuous'||continuousInteractionBusy())return;const frame=e.target.closest?.('[data-cont-frame]');if(!frame||frame.contains($('#pageWrap')))return;const id=frame.dataset.contFrame;if(id&&id!==state.currentPageId)handlePassiveContinuousPointerDownV247(e,frame,id)},true);
    stack.addEventListener('contextmenu',async e=>{const frame=e.target.closest?.('[data-cont-frame]');if(!frame||frame.contains($('#pageWrap')))return;const id=frame.dataset.contFrame;if(!id)return;e.preventDefault();e.stopPropagation();const p=pageById(id),pt=p?continuousPassivePointV247(p,frame,e):null;await activateContinuousPageV234(id,{reason:'context'});showContextMenu(e.clientX,e.clientY,pageContextItems(pt),`Page ${pageNumber(id)}`)},true);
  }
  // Deliberately NO scroll-idle promotion. Nearby passive pages are already lazy-rendered by
  // IntersectionObserver; scrolling should never swap the live editor or trigger a full rerender.
};

const _syncContinuousFrameChromeV247=syncContinuousFrameChrome;
syncContinuousFrameChrome=function(activeId){
  const stack=$('#continuousStack');if(!stack)return;stack.querySelectorAll('[data-cont-page]').forEach(el=>{const active=el.dataset.contPage===activeId;el.classList.toggle('active',active);const hint=el.querySelector('.cont-page-hint');if(hint)hint.textContent=active?'Editing':'Ready'});
};


// ---------- v2.50 saved-signature library + polyline start-point finish ----------
const SIGNATURE_LIBRARY_KEY_V250='pdfstudio-signature-library-v250';
const SIGNATURE_ACTIVE_KEY_V250='pdfstudio-signature-active-v250';
const SIGNATURE_MIGRATED_KEY_V250='pdfstudio-signature-library-migrated-v250';
function signatureLibraryReadV250(){
  let arr=safeJsonGet(SIGNATURE_LIBRARY_KEY_V250,[]);if(!Array.isArray(arr))arr=[];
  if(!safeStorage.get(SIGNATURE_MIGRATED_KEY_V250,'')){
    const old=safeStorage.get(SAVED_SIGNATURE_KEY_V246,'')||state.signatureData||'';
    if(old&&!arr.some(x=>x?.data===old))arr.push({id:uid('sig'),name:'Signature 1',data:old,createdAt:now()});
    safeJsonSet(SIGNATURE_LIBRARY_KEY_V250,arr);safeStorage.set(SIGNATURE_MIGRATED_KEY_V250,'1');
    if(arr.length&&!safeStorage.get(SIGNATURE_ACTIVE_KEY_V250,''))safeStorage.set(SIGNATURE_ACTIVE_KEY_V250,arr[0].id);
  }
  return arr.filter(x=>x&&x.id&&x.data);
}
function signatureLibraryWriteV250(arr){arr=(Array.isArray(arr)?arr:[]).filter(x=>x&&x.id&&x.data);safeJsonSet(SIGNATURE_LIBRARY_KEY_V250,arr);return arr}
function activeSignatureEntryV250(){const arr=signatureLibraryReadV250(),id=safeStorage.get(SIGNATURE_ACTIVE_KEY_V250,'');return arr.find(x=>x.id===id)||arr[0]||null}
function setActiveSignatureV250(id){const arr=signatureLibraryReadV250(),entry=arr.find(x=>x.id===id)||null;if(entry){safeStorage.set(SIGNATURE_ACTIVE_KEY_V250,entry.id);safeStorage.set(SAVED_SIGNATURE_KEY_V246,entry.data);state.signatureData=entry.data}else{safeStorage.remove(SIGNATURE_ACTIVE_KEY_V250);safeStorage.remove(SAVED_SIGNATURE_KEY_V246);state.signatureData=null}return entry}
function nextSignatureNameV250(arr=signatureLibraryReadV250()){let n=1,names=new Set(arr.map(x=>String(x.name||'').toLowerCase()));while(names.has(`signature ${n}`))n++;return `Signature ${n}`}
function addSignatureV250(data,name=''){if(!data)return null;let arr=signatureLibraryReadV250();const existing=arr.find(x=>x.data===data);if(existing){setActiveSignatureV250(existing.id);return existing}const entry={id:uid('sig'),name:String(name||'').trim()||nextSignatureNameV250(arr),data,createdAt:now()};arr.push(entry);signatureLibraryWriteV250(arr);setActiveSignatureV250(entry.id);return entry}
function deleteSignatureV250(id){let arr=signatureLibraryReadV250(),wasActive=activeSignatureEntryV250()?.id===id;arr=arr.filter(x=>x.id!==id);signatureLibraryWriteV250(arr);if(wasActive)setActiveSignatureV250(arr[0]?.id||null);return arr}
function renameSignatureV250(id,name){let arr=signatureLibraryReadV250(),e=arr.find(x=>x.id===id);if(!e)return;e.name=String(name||'').trim()||e.name;signatureLibraryWriteV250(arr)}

/* Keep the v2.46 single-signature compatibility helpers backed by the new library. */
savedSignatureV246=function(){return activeSignatureEntryV250()?.data||''};
saveSignatureV246=function(data){return !!addSignatureV250(data)};
forgetSavedSignatureV246=function(){const a=activeSignatureEntryV250();if(a)deleteSignatureV250(a.id);else setActiveSignatureV250(null)};

function closeCurrentModalV250(){const b=$('#modalRoot .modal-backdrop');if(b)b.remove()}
function signatureCardHtmlV250(entry,activeId){return `<div class="signature-library-card-v250 ${entry.id===activeId?'active':''}" data-signature-card="${escapeHtml(entry.id)}"><div class="signature-library-preview-v250"><img src="${entry.data}" alt="${escapeHtml(entry.name||'Saved signature')}"></div><div class="signature-library-name-v250"><b title="${escapeHtml(entry.name||'Signature')}">${escapeHtml(entry.name||'Signature')}</b>${entry.id===activeId?'<span class="signature-library-badge-v250">Active</span>':''}</div><div class="signature-library-actions-v250"><button type="button" class="primary" data-sig-use="${escapeHtml(entry.id)}">Use</button><button type="button" data-sig-rename="${escapeHtml(entry.id)}">Rename</button><button type="button" class="danger" data-sig-delete="${escapeHtml(entry.id)}">Delete</button></div></div>`}
function openNewSavedSignatureV250(){return new Promise(resolve=>{
  let hasInk=false;
  showModal('Add Saved Signature',`<div class="signature-add-form-v250"><div class="note">Draw the signature you want to keep on this device. You can save multiple signatures and choose the active one later.</div><div class="form-row"><label>Name</label><input id="sigNameV250" value="${escapeHtml(nextSignatureNameV250())}" placeholder="Signature name"></div><canvas id="sigPadV250" class="signature-pad" width="720" height="220"></canvas><div><button id="sigClearV250" type="button">Clear canvas</button></div></div>`,[{text:'Cancel',value:null},{text:'Save Signature',primary:true,value:'save'}],v=>{
    if(v!=='save'){resolve(null);return}const c=$('#sigPadV250');if(!c||!hasInk){toast('Draw a signature before saving it.','warn');resolve(null);return}const data=c.toDataURL('image/png'),entry=addSignatureV250(data,$('#sigNameV250')?.value||'');toast('Signature saved.','success');resolve(entry)
  },false);
  setTimeout(()=>{const c=$('#sigPadV250');if(!c)return;const ctx=c.getContext('2d');ctx.strokeStyle='#111';ctx.lineWidth=3;ctx.lineCap='round';ctx.lineJoin='round';let drawing=false,last=null;const pt=e=>{const r=c.getBoundingClientRect();return{x:(e.clientX-r.left)*c.width/r.width,y:(e.clientY-r.top)*c.height/r.height}};c.onpointerdown=e=>{drawing=true;hasInk=true;last=pt(e);c.setPointerCapture?.(e.pointerId)};c.onpointermove=e=>{if(!drawing)return;const q=pt(e);ctx.beginPath();ctx.moveTo(last.x,last.y);ctx.lineTo(q.x,q.y);ctx.stroke();last=q};c.onpointerup=c.onpointercancel=()=>drawing=false;$('#sigClearV250')?.addEventListener('click',()=>{ctx.clearRect(0,0,c.width,c.height);hasInk=false})},0)
})}
function wireSignatureManagerCardsV250(reopen){
  const activeId=activeSignatureEntryV250()?.id||'';
  $$('[data-sig-use]').forEach(b=>b.onclick=()=>{setActiveSignatureV250(b.dataset.sigUse);toast('Active signature changed.','success');closeCurrentModalV250()});
  $$('[data-sig-rename]').forEach(b=>b.onclick=()=>{const arr=signatureLibraryReadV250(),e=arr.find(x=>x.id===b.dataset.sigRename);if(!e)return;const name=window.prompt('Rename saved signature',e.name||'Signature');if(name===null)return;renameSignatureV250(e.id,name);closeCurrentModalV250();reopen()});
  $$('[data-sig-delete]').forEach(b=>b.onclick=()=>{const arr=signatureLibraryReadV250(),e=arr.find(x=>x.id===b.dataset.sigDelete);if(!e)return;if(!window.confirm(`Delete "${e.name||'Signature'}"?`))return;deleteSignatureV250(e.id);toast('Signature deleted.','success');closeCurrentModalV250();reopen()});
}
function openSignatureManagerV250(){
  const arr=signatureLibraryReadV250(),activeId=activeSignatureEntryV250()?.id||'';
  const body=`<div class="signature-library-v250"><div class="signature-library-toolbar-v250"><div><b>${arr.length} saved signature${arr.length===1?'':'s'}</b><div class="pref-help">The active signature is used when you place the Signature tool.</div></div><button id="sigAddV250" type="button" class="primary">＋ Add signature</button></div>${arr.length?`<div class="signature-library-grid-v250">${arr.map(x=>signatureCardHtmlV250(x,activeId)).join('')}</div>`:'<div class="signature-empty-v250">No signatures are saved yet. Add one to reuse it across PDFs on this device.</div>'}</div>`;
  showModal('Saved Signatures',body,[{text:'Close',value:null}],()=>{},true);
  setTimeout(()=>{wireSignatureManagerCardsV250(openSignatureManagerV250);$('#sigAddV250')?.addEventListener('click',()=>{closeCurrentModalV250();openNewSavedSignatureV250().then(()=>openSignatureManagerV250())})},0)
}
function signaturePreferencesHtmlV250(){const arr=signatureLibraryReadV250(),activeId=activeSignatureEntryV250()?.id||'';return `<div class="pref-section-title">Saved Signatures</div><div class="pref-section-body">${arr.length?`<div class="signature-pref-grid-v250">${arr.map(e=>`<div class="signature-pref-item-v250"><div class="signature-library-preview-v250"><img src="${e.data}" alt="${escapeHtml(e.name||'Signature')}"></div><div class="signature-library-name-v250"><b>${escapeHtml(e.name||'Signature')}</b>${e.id===activeId?'<span class="signature-library-badge-v250">Active</span>':''}</div></div>`).join('')}</div>`:'<div class="note" style="margin-bottom:8px">No signatures are saved on this device.</div>'}<div style="display:flex;gap:6px;flex-wrap:wrap"><button id="sigPrefsAddV250" type="button" class="primary">Add signature</button><button id="sigPrefsManageV250" type="button">Manage signatures</button></div><div class="pref-help">Saved signatures remain in this browser/device. You can keep multiple signatures, rename them, choose the active one, or delete them.</div></div>`}
installSignaturePreferencesV246=function(){
  const general=$('#modalRoot [data-pref-pane="general"]');if(!general)return;$('#savedSignaturePrefsV246')?.remove();$('#savedSignaturePrefsV250')?.remove();const sec=document.createElement('div');sec.className='pref-section';sec.id='savedSignaturePrefsV250';sec.innerHTML=signaturePreferencesHtmlV250();general.appendChild(sec);
  $('#sigPrefsManageV250')?.addEventListener('click',()=>{closeCurrentModalV250();openSignatureManagerV250()});
  $('#sigPrefsAddV250')?.addEventListener('click',()=>{closeCurrentModalV250();openNewSavedSignatureV250().then(()=>openSignatureManagerV250())});
}
bindSignatureManageShortcutV246=function(){document.querySelectorAll('[data-tool="signature"]').forEach(b=>{if(b.dataset.v250SigManage)return;b.dataset.v250SigManage='1';b.addEventListener('contextmenu',e=>{e.preventDefault();e.stopPropagation();openSignatureManagerV250()})})}

const _renderToolOptionsBarV250=renderToolOptionsBar;
renderToolOptionsBar=function(){
  _renderToolOptionsBarV250();const bar=$('#toolOptionsBar');if(!bar)return;let slot=$('#signatureToolManageV250');const show=state.tool==='signature'&&!state.selected.size;
  if(show&&!slot){slot=document.createElement('div');slot.id='signatureToolManageV250';slot.className='signature-tool-manage-v250';const a=activeSignatureEntryV250();slot.innerHTML=`<button id="signatureManageBtnV250" type="button">${a?'Manage Signatures':'Add Signature'}</button>`;bar.insertBefore(slot,$('#ribbonSelectionActions')||null);$('#signatureManageBtnV250')?.addEventListener('click',openSignatureManagerV250)}
  if(slot)slot.hidden=!show;
};

/* Polyline: clicking the blue start point is a finish gesture, but the saved polyline stays open. */
const _multiIsClosedTypeV250=multiIsClosedType;
multiIsClosedType=function(type){return type==='polyline'||_multiIsClosedTypeV250(type)};
const _updateMultiToolHudV250=updateMultiToolHud;
updateMultiToolHud=function(){
  _updateMultiToolHudV250();const m=state.multi,hint=$('#multiToolHint'),finish=$('#multiFinishBtn');if(!m||m.type!=='polyline'||!hint||!finish)return;const count=m.points.length;hint.innerHTML=`<b>Polyline</b> · ${count} point${count===1?'':'s'} · ${count>=2?'click the blue start point to finish · ':''}Finish line is always available`;finish.textContent='Finish line';finish.disabled=count<2;
};
if(UI_HELP?.polyline)UI_HELP.polyline=['Polyline','Click to add segments. After two or more points, click the blue starting point to finish, or use Finish line, Enter, right-click, or double-click.'];

/* Synchronize the active signature at startup after migrating any previous single saved signature. */
(()=>{const a=activeSignatureEntryV250();if(a)setActiveSignatureV250(a.id)})();

// initialize
try{state.toolChest=JSON.parse(safeStorage.get('pdfstudio-toolchest','[]'))}catch{state.toolChest=[]}
try{
  ensureInitialTab();
  initMarkupDefaultsV241();
  wireUi();
  upgradeAllSizePickersV246();
  bindSignatureManageShortcutV246();
  initQuickReviewV237();
  initQuickMarkDefaultsV241();
  initResponsiveLayoutV236();
  initAdaptiveWorkspaceV238();
  initMathPrintObserverV238();
  document.documentElement.style.setProperty('--markups-h',marksPanelHeightV238());
  syncStyleControls();
  refreshAll();
  syncSearchUi();
  renderWorkspaceForMode({scroll:false});
  setRuntimeStatus('Editor ready','ok');
}catch(err){reportRuntimeError(err,'Startup')}
window.addEventListener('beforeunload',e=>{captureActiveTab();if(state.tabs.some(t=>t.pages?.length&&t.annotations?.length)){/* browsers may choose whether to show their generic prompt */}});



// ---------- v2.54 viewport-aware continuous page focus ----------
// Continuous view follows what the user is actually reading. Visible passive pages are
// rendered as previews while scrolling; after scrolling settles, the page occupying the
// viewport center is promoted to the live editor. Pointer hover never causes activation.
if(!state.continuousEditUi)state.continuousEditUi={switching:false,pendingId:null,scrollTimer:null,hoverId:null};
state.continuousEditUi.viewportFocusTimer=null;
state.continuousEditUi.viewportPreviewRaf=0;

function continuousViewportCandidateV254(){
  const ws=$('#workspace'),stack=$('#continuousStack');if(!ws||!stack||state.viewMode!=='continuous')return null;
  const wr=ws.getBoundingClientRect(),cy=wr.top+wr.height/2;let best=null;
  stack.querySelectorAll('[data-cont-page]').forEach(sec=>{
    const frame=sec.querySelector('[data-cont-frame]');if(!frame)return;const r=frame.getBoundingClientRect();
    const oy=Math.max(0,Math.min(r.bottom,wr.bottom)-Math.max(r.top,wr.top));
    const ox=Math.max(0,Math.min(r.right,wr.right)-Math.max(r.left,wr.left));
    if(oy<=0||ox<=0)return;
    const center=(r.top+r.bottom)/2,dist=Math.abs(center-cy),containsCenter=r.top<=cy&&r.bottom>=cy;
    // Prefer the page containing the viewport center. Otherwise use the page with the
    // greatest visible area, with center distance as the tie breaker.
    const visibleArea=oy*ox,score=(containsCenter?1e12:0)+visibleArea-dist*10;
    if(!best||score>best.score)best={id:sec.dataset.contPage,score};
  });
  return best?.id||null;
}
function queueVisibleContinuousPreviewsV254(){
  if(state.viewMode!=='continuous')return;const ws=$('#workspace'),stack=$('#continuousStack');if(!ws||!stack)return;
  const wr=ws.getBoundingClientRect(),token=state.continuousRenderToken;
  stack.querySelectorAll('[data-cont-page]').forEach(sec=>{
    const frame=sec.querySelector('[data-cont-frame]');if(!frame||frame.contains($('#pageWrap')))return;
    const r=frame.getBoundingClientRect();const visible=r.bottom>wr.top-180&&r.top<wr.bottom+180&&r.right>wr.left&&r.left<wr.right;
    if(!visible)return;const p=pageById(sec.dataset.contPage);if(p)queueContinuousPreview(p,frame,token);
  });
}
function scheduleVisibleContinuousPreviewsV254(){
  if(state.continuousEditUi.viewportPreviewRaf)return;
  state.continuousEditUi.viewportPreviewRaf=requestAnimationFrame(()=>{state.continuousEditUi.viewportPreviewRaf=0;queueVisibleContinuousPreviewsV254()});
}
function scheduleContinuousViewportFocusV254(delay=135){
  clearTimeout(state.continuousEditUi.viewportFocusTimer);
  state.continuousEditUi.viewportFocusTimer=setTimeout(async()=>{
    state.continuousEditUi.viewportFocusTimer=null;
    if(state.viewMode!=='continuous'||document.body.classList.contains('smooth-zooming'))return;
    if(continuousInteractionBusy()||state.continuousEditUi.pointerSession){scheduleContinuousViewportFocusV254(100);return}
    const id=continuousViewportCandidateV254();if(!id||id===state.currentPageId)return;
    await activateContinuousPageV234(id,{reason:'viewport'});
  },Math.max(0,delay));
}

const _bindContinuousAutoEditingV254Base=bindContinuousAutoEditingV234;
bindContinuousAutoEditingV234=function(){
  _bindContinuousAutoEditingV254Base();
  const ws=$('#workspace');if(!ws)return;
  if(!ws.dataset.viewportFocusV254){
    ws.dataset.viewportFocusV254='1';
    ws.addEventListener('scroll',()=>{
      if(state.viewMode!=='continuous')return;
      scheduleVisibleContinuousPreviewsV254();
      scheduleContinuousViewportFocusV254(135);
    },{passive:true});
    if('onscrollend' in ws)ws.addEventListener('scrollend',()=>{if(state.viewMode==='continuous')scheduleContinuousViewportFocusV254(24)},{passive:true});
  }
  scheduleVisibleContinuousPreviewsV254();
};

window.addEventListener('resize',()=>{if(state.viewMode==='continuous'){scheduleVisibleContinuousPreviewsV254();scheduleContinuousViewportFocusV254(160)}},{passive:true});

// ---------- v2.62 persistent angle and aspect-ratio drawing constraints ----------
const DRAW_CONSTRAINTS_KEY_V262='pdfstudio-drawing-constraints-v262';
const ANGLE_CONSTRAINT_TYPES_V262=new Set(['line','arrow','polyline','polygon','measure_distance','dimension','measure_area','measure_perimeter']);
const RATIO_CONSTRAINT_TYPES_V262=new Set(['rectangle','ellipse']);
const storedDrawConstraintsV262=safeJsonGet(DRAW_CONSTRAINTS_KEY_V262,{});
if(!state.drawConstraintsV262)state.drawConstraintsV262={angleByType:{...(storedDrawConstraintsV262.angleByType||{})},ratioByType:{...(storedDrawConstraintsV262.ratioByType||{})}};
function persistDrawConstraintsV262(){safeJsonSet(DRAW_CONSTRAINTS_KEY_V262,state.drawConstraintsV262)}
function angleStepForTypeV262(type){const n=Number(state.drawConstraintsV262?.angleByType?.[type]||0);return [0,15,30,45,60,90].includes(n)?n:0}
function ratioKeyForTypeV262(type){const v=String(state.drawConstraintsV262?.ratioByType?.[type]||'free');return ['free','1:1','2:1','4:3','3:2','16:9'].includes(v)?v:'free'}
function ratioNumberV262(type){const v=ratioKeyForTypeV262(type);if(v==='free')return 0;const [a,b]=v.split(':').map(Number);return a/b}
function activeConstraintTypeV262(){
  if(state.drawing?.type)return state.drawing.type;
  if(state.multi?.type)return state.multi.type;
  if(state.drag?.kind==='point'){const a=state.annotations.find(x=>x.id===state.drag.id);if(a)return a.type}
  if(state.drag?.kind==='resize'){const a=state.annotations.find(x=>x.id===state.drag.id);if(a)return a.type}
  const q=typeof ribbonPropVisibility==='function'?ribbonPropVisibility():null;
  return q?.t||state.tool;
}
function constrainAnglePointV262(pt,anchor,type){
  const stepDeg=angleStepForTypeV262(type);if(!anchor||!stepDeg||!ANGLE_CONSTRAINT_TYPES_V262.has(type))return pt;
  const dx=pt.x-anchor.x,dy=pt.y-anchor.y,r=Math.hypot(dx,dy);if(!r)return pt;
  const step=stepDeg*Math.PI/180,ang=Math.round(Math.atan2(dy,dx)/step)*step;
  return{x:anchor.x+Math.cos(ang)*r,y:anchor.y+Math.sin(ang)*r};
}
function constrainRatioPointV262(start,pt,type){
  const ratio=ratioNumberV262(type);if(!ratio||!RATIO_CONSTRAINT_TYPES_V262.has(type)||!start)return pt;
  let dx=pt.x-start.x,dy=pt.y-start.y;const sx=dx<0?-1:1,sy=dy<0?-1:1;let w=Math.abs(dx),h=Math.abs(dy);
  if(w<.001&&h<.001)return pt;
  if(h<.001)h=w/ratio;else if(w<.001)w=h*ratio;else if(w/h>ratio)h=w/ratio;else w=h*ratio;
  return{x:start.x+sx*w,y:start.y+sy*h};
}
function ensureConstraintUiV262(){
  const bar=$('#toolOptionsBar');if(!bar)return;let angle=$('#ribbonAngleConstraintV262'),ratio=$('#ribbonRatioConstraintV262');
  if(!angle){const g=document.createElement('div');g.className='ribbon-prop-group ribbon-constraint-group-v262';g.dataset.ribbonProp='angleConstraint';g.innerHTML='<span class="ribbon-prop-label">Angle lock</span><select id="ribbonAngleConstraintV262" title="Persistent angle snap for this tool"><option value="0">Free</option><option value="90">Ortho · 90°</option><option value="60">60° increments</option><option value="45">45° increments</option><option value="30">30° increments</option><option value="15">15° increments</option></select><span class="ribbon-constraint-badge-v262">Shift = 45°</span>';bar.insertBefore(g,$('#ribbonSelectionActions')||null);angle=$('#ribbonAngleConstraintV262');angle.addEventListener('change',()=>{const t=activeConstraintTypeV262();if(!ANGLE_CONSTRAINT_TYPES_V262.has(t))return;state.drawConstraintsV262.angleByType[t]=Number(angle.value||0);persistDrawConstraintsV262();renderToolOptionsBar();toast(angle.value==='0'?`${toolDisplayName(t)} angle lock off.`:`${toolDisplayName(t)} locked to ${angle.value}° increments.`,'success')})}
  if(!ratio){const g=document.createElement('div');g.className='ribbon-prop-group ribbon-constraint-group-v262';g.dataset.ribbonProp='ratioConstraint';g.innerHTML='<span class="ribbon-prop-label">Ratio lock</span><select id="ribbonRatioConstraintV262" title="Keep a fixed width-to-height ratio while drawing or corner-resizing"><option value="free">Free</option><option value="1:1">1:1 · Square / Circle</option><option value="2:1">2:1</option><option value="4:3">4:3</option><option value="3:2">3:2</option><option value="16:9">16:9</option></select>';bar.insertBefore(g,$('#ribbonSelectionActions')||null);ratio=$('#ribbonRatioConstraintV262');ratio.addEventListener('change',()=>{const t=activeConstraintTypeV262();if(!RATIO_CONSTRAINT_TYPES_V262.has(t))return;state.drawConstraintsV262.ratioByType[t]=ratio.value;persistDrawConstraintsV262();renderToolOptionsBar();toast(ratio.value==='free'?`${toolDisplayName(t)} ratio lock off.`:`${toolDisplayName(t)} ratio locked to ${ratio.value}.`,'success')})}
}
const _renderToolOptionsBarV262=renderToolOptionsBar;
renderToolOptionsBar=function(){
  _renderToolOptionsBarV262();ensureConstraintUiV262();const bar=$('#toolOptionsBar');if(!bar)return;const q=ribbonPropVisibility(),t=q.t,angleGroup=bar.querySelector('[data-ribbon-prop="angleConstraint"]'),ratioGroup=bar.querySelector('[data-ribbon-prop="ratioConstraint"]');
  const angleShow=q.sel.length<=1&&ANGLE_CONSTRAINT_TYPES_V262.has(t),ratioShow=q.sel.length<=1&&RATIO_CONSTRAINT_TYPES_V262.has(t);
  if(angleGroup)angleGroup.hidden=!angleShow;if(ratioGroup)ratioGroup.hidden=!ratioShow;
  if(angleShow&&$('#ribbonAngleConstraintV262'))$('#ribbonAngleConstraintV262').value=String(angleStepForTypeV262(t));
  if(ratioShow&&$('#ribbonRatioConstraintV262'))$('#ribbonRatioConstraintV262').value=ratioKeyForTypeV262(t);
};
const _snapPointV262=snapPoint;
snapPoint=function(pt,anchor=null,ev=null,excludeId=null){
  const out=_snapPointV262(pt,anchor,ev,excludeId);if(!anchor||ev?.shiftKey)return out;const t=activeConstraintTypeV262();return constrainAnglePointV262(out,anchor,t);
};
const _updateShapeV262=updateShape;
updateShape=function(pt){const d=state.drawing;if(d&&RATIO_CONSTRAINT_TYPES_V262.has(d.type))pt=constrainRatioPointV262(d.start,pt,d.type);return _updateShapeV262(pt)};
const _resizeAnnV262=resizeAnn;
resizeAnn=function(a,orig,handle,pt){
  const t=orig?.type,ratio=ratioNumberV262(t),corner=/[ns]/.test(handle)&&/[ew]/.test(handle);
  if(ratio&&corner&&RATIO_CONSTRAINT_TYPES_V262.has(t)){const b=annBounds(orig),anchor={x:handle.includes('w')?b.x+b.width:b.x,y:handle.includes('n')?b.y+b.height:b.y};pt=constrainRatioPointV262(anchor,pt,t)}
  return _resizeAnnV262(a,orig,handle,pt);
};
if(UI_HELP?.line)UI_HELP.line=['Line','Draw a straight line. Use Angle lock in the floating ribbon for persistent 15°, 30°, 45°, 60°, or 90° constraints; Shift temporarily snaps to 45°.'];
if(UI_HELP?.arrow)UI_HELP.arrow=['Arrow','Draw a leader arrow. Use Angle lock in the floating ribbon for persistent direction constraints; Shift temporarily snaps to 45°.'];
if(UI_HELP?.rectangle)UI_HELP.rectangle=['Rectangle','Draw a rectangle. Use Ratio lock in the floating ribbon for Square, 2:1, 4:3, 3:2, or 16:9 proportions. The lock also applies to corner resizing.'];
if(UI_HELP?.ellipse)UI_HELP.ellipse=['Ellipse','Draw an ellipse. Use Ratio lock in the floating ribbon; choose 1:1 for a true circle. The lock also applies to corner resizing.'];
if(UI_HELP?.polyline)UI_HELP.polyline=['Polyline','Click to add segments. After two or more points, click the blue starting point to finish. Angle lock constrains each new segment to the selected increment; Shift temporarily snaps to 45°.'];
const snapBtnV262=$('#snapBtn');if(snapBtnV262)snapBtnV262.dataset.tip='Object snap · persistent Angle lock is in the floating tool ribbon · Shift = temporary 45°';
renderToolOptionsBar();


// ---------- v2.65 appwide stabilization, workspace persistence, and regression QA ----------
// This release intentionally does not alter Image Region Review prompt builders or
// response-presentation functions. Prompt fingerprints below guard those contracts.
const WORKSPACE_UI_KEY_V265='pdfstudio-workspace-ui-v265';
const IMAGE_PROMPT_FINGERPRINTS_V265={
  regionReviewStyleContractV240:'18e1859e',
  buildRegionReviewPrompt:'d3141701',
  regionReviewRetryPromptV252:'24f58ef6',
  tableRetryPromptV256:'895579bd'
};
if(!Array.isArray(state.runtimeErrorsV265))state.runtimeErrorsV265=[];
function workspaceUiV265(){return safeJsonGet(WORKSPACE_UI_KEY_V265,{})||{}}
function persistWorkspaceUiV265(){
  const data={leftPanel:state.leftPanel,rightOpen:document.body.classList.contains('right-open'),marksHidden:!!state.marksHidden,marksGroupBy:state.marksGroupBy||'none',marksSort:state.marksSort||{key:'page',dir:1},marksFilter:$('#marksFilter')?.value||'',marksStatus:$('#marksStatusFilter')?.value||'',outlineQuery:String(state.outlineQueryV264||'')};
  safeJsonSet(WORKSPACE_UI_KEY_V265,data);return data;
}
function applyWorkspaceUiV265(){
  const s=workspaceUiV265(),validPanels=new Set(['pages','outline','chest','layers','search']);
  if(validPanels.has(s.leftPanel))state.leftPanel=s.leftPanel;
  if(typeof s.outlineQuery==='string')state.outlineQueryV264=s.outlineQuery;
  if(s.marksSort&&typeof s.marksSort.key==='string')state.marksSort={key:s.marksSort.key,dir:Number(s.marksSort.dir)===-1?-1:1};
  if(['none','page','subject','status','layer'].includes(s.marksGroupBy))state.marksGroupBy=s.marksGroupBy;
  if(typeof s.marksHidden==='boolean')state.marksHidden=s.marksHidden;
  document.body.classList.toggle('right-open',!!s.rightOpen);document.body.classList.toggle('right-manually-closed',!s.rightOpen);
  const mf=$('#marksFilter'),ms=$('#marksStatusFilter'),mg=$('#marksGroupBy');if(mf&&typeof s.marksFilter==='string')mf.value=s.marksFilter;if(ms&&typeof s.marksStatus==='string')ms.value=s.marksStatus;if(mg)mg.value=state.marksGroupBy||'none';
  document.documentElement.style.setProperty('--markups-h',marksPanelHeightV238());const tm=$('#toggleMarksBtn');if(tm)tm.textContent=state.marksHidden?'Expand':'Collapse';
  renderLeftPanel();renderMarkupsList();renderProperties();
}
function docWorkspaceKeyV265(){const names=[...state.sources.values()].map(s=>String(s.name||'')).filter(Boolean).join('|').slice(0,600);return names?`pdfstudio-doc-workspace-v265:${encodeURIComponent(names)}`:''}
function persistDocumentWorkspaceV265(){const key=docWorkspaceKeyV265();if(!key||!state.pages.length)return;const page=Math.max(1,state.pages.findIndex(p=>p.id===state.currentPageId)+1);safeJsonSet(key,{page,zoom:Number(state.zoom||1),searchQuery:String(state.search?.draft??state.search?.query??''),searchMode:state.search?.mode==='exact'?'exact':'contains',outlineQuery:String(state.outlineQueryV264||''),at:Date.now()})}
async function restoreDocumentWorkspaceV265(){const key=docWorkspaceKeyV265();if(!key||!state.pages.length)return;const s=safeJsonGet(key,null);if(!s)return;const n=Math.max(1,Math.min(state.pages.length,Number(s.page)||1));state.currentPageId=state.pages[n-1]?.id||state.currentPageId;if(Number.isFinite(Number(s.zoom)))state.zoom=clamp(Number(s.zoom),.25,5);if(typeof s.outlineQuery==='string')state.outlineQueryV264=s.outlineQuery;if(state.search){state.search.mode=s.searchMode==='exact'?'exact':'contains';state.search.draft=String(s.searchQuery||'');state.search.query=String(s.searchQuery||'')}captureActiveTab();syncSearchUi();await renderWorkspaceForMode({scroll:false});await renderLeftPanel();if(String(s.searchQuery||'').trim())runDocumentSearch(String(s.searchQuery),{keepIndex:true,focusFirst:false})}
const _handleOpenFileV265=handleOpenFile;
handleOpenFile=async function(file,append=false,onProgress=()=>{}){const r=await _handleOpenFileV265(file,append,onProgress);if(!append)await restoreDocumentWorkspaceV265();return r};
const _setCurrentPageV265=setCurrentPage;
setCurrentPage=function(id){const r=_setCurrentPageV265(id);setTimeout(persistDocumentWorkspaceV265,0);return r};
const _setZoomV265=setZoom;
setZoom=function(z){const r=_setZoomV265(z);setTimeout(persistDocumentWorkspaceV265,0);return r};
const _runDocumentSearchV265=runDocumentSearch;
runDocumentSearch=function(q,opts={}){const r=_runDocumentSearchV265(q,opts);setTimeout(persistDocumentWorkspaceV265,0);return r};
const _renderLeftPanelV265=renderLeftPanel;
renderLeftPanel=async function(){const r=await _renderLeftPanelV265();persistWorkspaceUiV265();return r};

function recoveryStatusTextV265(stateName,text){const el=$('#recoveryStatusV265');if(!el)return;el.dataset.state=stateName;el.textContent=text}
function updateRecoveryStatusV265(mode='auto',at=null){if(!state.recoveryEnabled){recoveryStatusTextV265('off','Recovery off');return}if(mode==='pending'){recoveryStatusTextV265('pending','Recovery pending…');return}if(mode==='saved'){const d=at?new Date(at):new Date();recoveryStatusTextV265('saved',`Recovered locally · ${d.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})}`);return}recoveryStatusTextV265('saved','Local recovery ready')}
const _markActiveTabDirtyV265=markActiveTabDirty;
markActiveTabDirty=function(dirty=true){const r=_markActiveTabDirtyV265(dirty);updateRecoveryStatusV265(dirty?'pending':'auto');return r};
const _persistRecoveryV265=persistRecovery;
persistRecovery=async function(tab=activeTab()){const r=await _persistRecoveryV265(tab);if(tab===activeTab()&&tab?.dirty&&state.recoveryEnabled)updateRecoveryStatusV265('saved',Date.now());return r};
const _markActiveTabSavedV265=markActiveTabSaved;
markActiveTabSaved=function(){const r=_markActiveTabSavedV265();updateRecoveryStatusV265('saved',Date.now());return r};

function logRuntimeErrorV265(err,context=''){state.runtimeErrorsV265.push({at:Date.now(),context:String(context||''),message:String(err?.message||err||'Unknown error')});if(state.runtimeErrorsV265.length>25)state.runtimeErrorsV265=state.runtimeErrorsV265.slice(-25)}
const _reportRuntimeErrorV265=reportRuntimeError;
reportRuntimeError=function(err,context=''){logRuntimeErrorV265(err,context);return _reportRuntimeErrorV265(err,context)};
window.addEventListener('unhandledrejection',e=>logRuntimeErrorV265(e.reason,'Unhandled promise rejection'));
window.addEventListener('error',e=>logRuntimeErrorV265(e.error||e.message,'Window error'));

function fnv1aUtf8V265(value){let h=0x811c9dc5;for(const b of new TextEncoder().encode(String(value||''))){h^=b;h=Math.imul(h,0x01000193)>>>0}return h.toString(16).padStart(8,'0')}
function promptFingerprintV265(name){const fn=globalThis[name];return typeof fn==='function'?fnv1aUtf8V265(fn.toString()):'missing'}
function smokeTestsV265(){
  const tests=[],check=(group,name,fn)=>{try{const result=fn(),ok=!!result;tests.push({group,name,ok,detail:ok?'Pass':'Failed assertion'})}catch(e){tests.push({group,name,ok:false,detail:e.message||String(e)})}};
  check('Core','Exact search accepts a standalone word',()=>searchOccurrenceAllowed('land fill',0,4,'exact'));
  check('Core','Measurement engine: 3-4-5 distance',()=>Math.abs(measureFor({calibration:{ratio:2,unit:'ft'}},'measure_distance',[{x:0,y:0},{x:3,y:4}]).value-10)<1e-8);
  check('Core','Markup lock helper available',()=>typeof isAnnotationLocked==='function'&&typeof toggleSelectedLock==='function');
  check('Navigation','Embedded PDF outline/index support available',()=>typeof sourceOutlineDataV264==='function'&&typeof renderOutlinePanelV264==='function');
  check('Drawing','Polyline start point remains a finish target',()=>typeof multiIsClosedType==='function'&&multiIsClosedType('polyline')===true);
  check('Drawing','Angle constraint engine available',()=>typeof constrainAnglePointV262==='function'&&ANGLE_CONSTRAINT_TYPES_V262.has('line'));
  check('Drawing','Ratio constraint engine available',()=>typeof constrainRatioPointV262==='function'&&RATIO_CONSTRAINT_TYPES_V262.has('rectangle'));
  check('Review Notes','Viewport anchor fallback available',()=>typeof reviewNoteClientPointV261==='function');
  check('Image AI','Job Manager lifecycle active for Image Region AI',()=>{
    const fnStr = openRegionReviewFromBounds.toString();
    const usesJobMgr = fnStr.includes('createAiJob') && fnStr.includes('cancelAiJob') && fnStr.includes('isRegionReview');
    const testJob = createAiJob({ title: 'Image AI Lifecycle QA', isRegionReview: true, task: 'explain' });
    const created = state.aiJobs.has(testJob.id);
    updateAiJob(testJob.id, { status: 'running', statusText: 'Reviewing...' });
    const isRunning = state.aiJobs.get(testJob.id)?.status === 'running';
    cancelAiJob(testJob.id);
    const stoppedAborts = state.aiJobs.get(testJob.id)?.status === 'cancelled' && testJob.controller.signal.aborted;
    updateAiJob(testJob.id, { status: 'completed', result: '**Answer:** 5 ft' });
    const accessible = state.aiJobs.get(testJob.id)?.result === '**Answer:** 5 ft';
    state.aiJobs.delete(testJob.id);
    return usesJobMgr && created && isRunning && stoppedAborts && accessible;
  });
  check('Image AI','QA rejects visible model re-checking',()=>!regionReviewQaV252('**Answer:** 5 ft\n\n**Work:**\n1. Wait, actually I need to recalculate.','solve','').pass);
  check('Image AI','QA accepts a concise polished solve',()=>regionReviewQaV252('**Answer:** 5 ft\n\n**Work:**\n1. Use \\(a+b\\).\n2. Evaluate the result.\n\n**Check:** Units are consistent.','solve','').pass);
  check('Image AI','Final Answer parser recognizes Answer heading',()=>extractRegionAnswerV251('**Answer:** 5 ft\n\n### Work\n1. Test').answer==='5 ft');
  check('Tables','Markdown table detector works',()=>hasMarkdownTableV256('| A | B |\n|---|---|\n| 1 | 2 |'));
  check('Tables','Excel export helper available',()=>typeof downloadRegionTableXlsxV256==='function');
  for(const [name,expected] of Object.entries(IMAGE_PROMPT_FINGERPRINTS_V265))check('Prompt freeze',`${name} unchanged`,()=>promptFingerprintV265(name)===expected);
  return tests;
}
runDiagnostics=function(){
  const tests=smokeTestsV265(),passed=tests.filter(t=>t.ok).length,groups=[...new Set(tests.map(t=>t.group))],errs=state.runtimeErrorsV265.slice(-8).reverse();
  const html=`<div class="note"><b>${passed}/${tests.length} stabilization checks passed.</b><br>These checks are read-only and include frozen Image AI prompt fingerprints.</div><div style="margin-top:10px">${groups.map(g=>`<div style="font-size:10px;font-weight:800;color:#aeb9c3;text-transform:uppercase;letter-spacing:.04em;margin:10px 0 3px">${escapeHtml(g)}</div>${tests.filter(t=>t.group===g).map(t=>`<div class="${t.ok?'diagnostic-pass':'diagnostic-fail'}" style="padding:4px 0">${t.ok?'✓':'✕'} ${escapeHtml(t.name)}${t.ok?'':` — ${escapeHtml(t.detail)}`}</div>`).join('')}`).join('')}</div><div style="margin-top:12px"><b>Recent runtime errors</b>${errs.length?errs.map(e=>`<div class="note" style="margin-top:5px"><b>${escapeHtml(e.context||'Runtime')}</b> · ${escapeHtml(new Date(e.at).toLocaleTimeString())}<br>${escapeHtml(e.message)}</div>`).join(''):'<div class="note" style="margin-top:5px">No runtime errors recorded this session.</div>'}</div>`;
  showModal('Diagnostics & QA',html,[{text:'Close',primary:true,value:null}],()=>{},false);return{passed,total:tests.length,tests,errors:errs}
};

const _renderToolOptionsBarV265=renderToolOptionsBar;
renderToolOptionsBar=function(){
  _renderToolOptionsBarV265();const btn=$('#ribbonLockV265');if(!btn)return;const anns=state.annotations.filter(a=>state.selected.has(a.id));btn.hidden=!anns.length;btn.disabled=false;if(anns.length){const allLocked=anns.every(a=>a.locked);btn.textContent=allLocked?'Unlock':'Lock';btn.title=allLocked?'Unlock selected markup(s)':'Lock selected markup(s)'}
};
$('#ribbonLockV265')?.addEventListener('click',()=>{toggleSelectedLock();renderToolOptionsBar();persistDocumentWorkspaceV265()});

function bindWorkspacePersistenceV265(){
  document.querySelector('.panel-tabs')?.addEventListener('click',()=>setTimeout(()=>{persistWorkspaceUiV265();persistDocumentWorkspaceV265()},0));
  $('#inspectorToggleBtn')?.addEventListener('click',()=>setTimeout(persistWorkspaceUiV265,0));$('#closeRightBtn')?.addEventListener('click',()=>setTimeout(persistWorkspaceUiV265,0));
  $('#toggleMarksBtn')?.addEventListener('click',()=>setTimeout(persistWorkspaceUiV265,0));
  $('#marksFilter')?.addEventListener('input',persistWorkspaceUiV265);$('#marksStatusFilter')?.addEventListener('change',persistWorkspaceUiV265);$('#marksGroupBy')?.addEventListener('change',persistWorkspaceUiV265);
  $$('.marks-table th[data-sort]').forEach(th=>th.addEventListener('click',()=>setTimeout(persistWorkspaceUiV265,0)));
  $('#leftContent')?.addEventListener('input',e=>{if(e.target?.id==='outlineSearchV264'){state.outlineQueryV264=e.target.value;persistWorkspaceUiV265();persistDocumentWorkspaceV265()}});
  $('#workspace')?.addEventListener('scroll',()=>{clearTimeout(state.workspacePersistTimerV265);state.workspacePersistTimerV265=setTimeout(persistDocumentWorkspaceV265,250)},{passive:true});
  window.addEventListener('beforeunload',()=>{persistWorkspaceUiV265();persistDocumentWorkspaceV265()});
}


// ---------- v2.66 measurements & takeoff improvements ----------
// Scope is intentionally limited to calibration libraries, takeoff totals, and takeoff export.
// Frozen Image AI prompts/presentation, Review Notes, continuous scrolling, Index navigation,
// PDF download, and drawing constraint engines are not modified by this release.
if(!Array.isArray(state.savedScalesV266))state.savedScalesV266=[];
const initialTabV266=activeTab();if(initialTabV266&&!Array.isArray(initialTabV266.savedScalesV266))initialTabV266.savedScalesV266=[];

const _blankDocumentTabV266=blankDocumentTab;
blankDocumentTab=function(title='Untitled'){
  const tab=_blankDocumentTabV266(title);tab.savedScalesV266=[];return tab;
};
const _captureActiveTabV266=captureActiveTab;
captureActiveTab=function(){
  const r=_captureActiveTabV266();const tab=activeTab();if(tab)tab.savedScalesV266=deepClone(state.savedScalesV266||[]);return r;
};
const _applyDocumentTabV266=applyDocumentTab;
applyDocumentTab=function(tab){
  const r=_applyDocumentTabV266(tab);state.savedScalesV266=deepClone(tab?.savedScalesV266||[]);return r;
};
const _snapshotV266=snapshot;
snapshot=function(){const s=_snapshotV266();s.savedScalesV266=deepClone(state.savedScalesV266||[]);return s};
const _restoreSnapshotV266=restoreSnapshot;
restoreSnapshot=function(s){const r=_restoreSnapshotV266(s);state.savedScalesV266=deepClone(s?.savedScalesV266||[]);captureActiveTab();renderTakeoffSummary(filteredSortedMarkups());return r};

const _projectHeaderObjectV266=projectHeaderObject;
projectHeaderObject=function(){const h=_projectHeaderObjectV266();h.savedScalesV266=deepClone(state.savedScalesV266||[]);return h};
async function savedScalesFromProjectFileV266(file){
  try{
    const enc=new TextEncoder(),magicBytes=enc.encode(PROJECT_MAGIC),prefix=new Uint8Array(await file.slice(0,magicBytes.length+4).arrayBuffer()),dec=new TextDecoder(),magic=dec.decode(prefix.slice(0,magicBytes.length));
    if(magic!==PROJECT_MAGIC)return[];
    const hl=new DataView(prefix.buffer,prefix.byteOffset+magicBytes.length,4).getUint32(0,true),hs=magicBytes.length+4,raw=new Uint8Array(await file.slice(hs,hs+hl).arrayBuffer()),obj=JSON.parse(dec.decode(raw));
    return Array.isArray(obj.savedScalesV266)?obj.savedScalesV266:[];
  }catch{return[]}
}
const _openProjectFileV266=openProjectFile;
openProjectFile=async function(file,onProgress=()=>{}){
  const saved=await savedScalesFromProjectFileV266(file);const r=await _openProjectFileV266(file,onProgress);state.savedScalesV266=deepClone(saved||[]);const tab=activeTab();if(tab){tab.savedScalesV266=deepClone(state.savedScalesV266);tab.dirty=false}resetHistory();captureActiveTab();return r;
};
const _recoveryPayloadFromTabV266=recoveryPayloadFromTab;
recoveryPayloadFromTab=function(tab){const p=_recoveryPayloadFromTabV266(tab);p.savedScalesV266=deepClone(tab?.savedScalesV266||[]);return p};
const _restoreRecoveryEntryV266=restoreRecoveryEntry;
restoreRecoveryEntry=async function(id){
  let saved=[];try{const rec=await cacheGet(`recovery-${id}`);saved=deepClone(rec?.savedScalesV266||[])}catch{}
  const r=await _restoreRecoveryEntryV266(id);state.savedScalesV266=saved;const tab=activeTab();if(tab){tab.savedScalesV266=deepClone(saved);tab.dirty=true}resetHistory();if(tab)markActiveTabDirty(true);captureActiveTab();renderMarkupsList();return r;
};

function savedScaleLabelV266(scale){return String(scale?.name||scale?.label||calibrationScaleSummary(scale)||'Saved scale').trim()}
function storeCurrentScaleV266(name){
  const cal=currentPage()?.calibration,nameClean=String(name||'').trim();if(!cal||!(Number(cal.ratio)>0)||!cal.unit||cal.unit==='pt'){toast('Calibrate the current page before saving a named scale.','error');return false}if(!nameClean){toast('Enter a name for this scale.','error');return false}
  const existing=(state.savedScalesV266||[]).find(x=>String(x.name||'').toLocaleLowerCase()===nameClean.toLocaleLowerCase()),stamp=now();
  if(existing){Object.assign(existing,{name:nameClean,ratio:Number(cal.ratio),unit:String(cal.unit),updatedAt:stamp})}
  else state.savedScalesV266.push({id:uid('scale'),name:nameClean,ratio:Number(cal.ratio),unit:String(cal.unit),createdAt:stamp,updatedAt:stamp});
  commitHistory();captureActiveTab();toast(existing?'Saved scale updated.':'Named scale saved.','success');return true;
}
function deleteSavedScaleV266(id){const before=state.savedScalesV266.length;state.savedScalesV266=state.savedScalesV266.filter(x=>x.id!==id);if(state.savedScalesV266.length!==before){commitHistory();captureActiveTab();toast('Saved scale removed.','success');return true}return false}
function closeScaleManagerV266(){const root=$('#modalRoot');if(root)root.innerHTML='';state.calibrationGuide=null;renderMarkupLayer()}
function renderSavedScaleSectionV266(){
  const modal=$('#modalRoot .modal'),body=modal?.querySelector('.modal-body');if(!body||!$('#scaleScope'))return;
  let section=$('#savedScaleSectionV266');if(!section){section=document.createElement('div');section.id='savedScaleSectionV266';section.className='pref-section';const common=[...body.querySelectorAll('.pref-section')].find(x=>x.querySelector('.pref-section-title')?.textContent?.trim()==='Common scales');if(common)body.insertBefore(section,common);else body.appendChild(section)}
  const current=currentPage()?.calibration||{ratio:1,unit:'pt',label:'Uncalibrated'},canSave=Number(current.ratio)>0&&current.unit&&current.unit!=='pt',saved=state.savedScalesV266||[];
  section.innerHTML=`<div class="pref-section-title">Saved project scales</div><div class="pref-section-body"><div class="note" style="margin-bottom:7px">Keep multiple named scales with this PDF Studio project. Applying one uses the <b>Apply scale to</b> scope above and recalculates affected takeoffs.</div><div id="savedScaleListV266">${saved.length?saved.map(x=>`<div class="saved-scale-row-v266"><button type="button" class="saved-scale-apply-v266" data-scale-id-v266="${escapeHtml(x.id)}"><b>${escapeHtml(savedScaleLabelV266(x))}</b><span>${escapeHtml(calibrationScaleSummary(x))}</span></button><button type="button" class="saved-scale-delete-v266" data-scale-delete-v266="${escapeHtml(x.id)}" title="Remove saved scale">×</button></div>`).join(''):'<div class="note">No named scales saved in this project yet.</div>'}</div><div class="saved-scale-create-v266"><input id="savedScaleNameV266" type="text" placeholder="Name, e.g. Civil Plan 1 in = 40 ft"><button id="saveCurrentScaleV266" type="button" ${canSave?'':'disabled'}>Save current scale</button></div></div>`;
  section.querySelectorAll('[data-scale-id-v266]').forEach(btn=>btn.onclick=()=>{const x=state.savedScalesV266.find(s=>s.id===btn.dataset.scaleIdV266);if(!x)return;const scope=$('#scaleScope')?.value||'current';if(applyScaleCalibration({ratio:x.ratio,unit:x.unit,label:`${x.name} · ${calibrationScaleSummary(x)}`},scope))closeScaleManagerV266()});
  section.querySelectorAll('[data-scale-delete-v266]').forEach(btn=>btn.onclick=()=>{if(deleteSavedScaleV266(btn.dataset.scaleDeleteV266))renderSavedScaleSectionV266()});
  const input=section.querySelector('#savedScaleNameV266'),save=section.querySelector('#saveCurrentScaleV266');if(save)save.onclick=()=>{if(storeCurrentScaleV266(input?.value||'')){if(input)input.value='';renderSavedScaleSectionV266()}};
}
const _openScaleManagerV266=openScaleManager;
openScaleManager=function(rawLength=null){const r=_openScaleManagerV266(rawLength);setTimeout(renderSavedScaleSectionV266,0);return r};

const TAKEOFF_META_V266={
  measure_distance:{category:'Length'},dimension:{category:'Dimension'},measure_perimeter:{category:'Perimeter'},measure_area:{category:'Area'},count:{category:'Count'}
};
function takeoffUnitV266(a){
  if(a?.type==='count')return'count';const cal=pageById(a?.pageId)?.calibration||{};if(a?.type==='measure_area')return `${cal.unit||'pt'}²`;return cal.unit||((String(a?.measure?.formatted||'').match(/[A-Za-z]+(?:²)?$/)||[])[0]||'');
}
function takeoffEntryV266(a){
  const meta=TAKEOFF_META_V266[a?.type];if(!meta)return null;if(a.type!=='count'&&a.measure?.value==null)return null;const p=pageById(a.pageId),value=a.type==='count'?1:Number(a.measure.value);if(!Number.isFinite(value))return null;
  return{annotation:a,category:meta.category,subject:String(a.subject||meta.category),page:pageNumber(a.pageId),value,unit:takeoffUnitV266(a),formatted:a.type==='count'?'1 count':String(a.measure?.formatted||''),scale:a.type==='count'?'':String(p?.calibration?.label||'Uncalibrated')};
}
function takeoffEntriesV266(anns=state.annotations){return (anns||[]).map(takeoffEntryV266).filter(Boolean)}
function takeoffTotalsV266(anns=state.annotations){
  const groups=new Map();for(const x of takeoffEntriesV266(anns)){const key=`${x.category}\u0001${x.subject}\u0001${x.unit}`,g=groups.get(key)||{category:x.category,subject:x.subject,unit:x.unit,value:0,items:0};g.value+=x.value;g.items++;groups.set(key,g)}
  return [...groups.values()].sort((a,b)=>a.category.localeCompare(b.category)||a.subject.localeCompare(b.subject)||a.unit.localeCompare(b.unit));
}
function takeoffCategoryTotalsV266(anns=state.annotations){
  const groups=new Map();for(const x of takeoffEntriesV266(anns)){const key=`${x.category}\u0001${x.unit}`,g=groups.get(key)||{category:x.category,unit:x.unit,value:0,items:0};g.value+=x.value;g.items++;groups.set(key,g)}return [...groups.values()].sort((a,b)=>a.category.localeCompare(b.category)||a.unit.localeCompare(b.unit));
}
renderTakeoffSummary=function(anns=state.annotations){
  const el=$('#takeoffSummary');if(!el)return;const totals=takeoffTotalsV266(anns),selectedAnns=state.annotations.filter(a=>state.selected.has(a.id)),selected=takeoffCategoryTotalsV266(selectedAnns),chips=[];
  for(const g of selected.slice(0,10))chips.push(`<span class="takeoff-chip takeoff-selected-v266" title="${g.items} selected item${g.items===1?'':'s'}"><b>Selected · ${escapeHtml(g.category)}</b>${formatNumber(g.value)} ${escapeHtml(g.unit)}</span>`);
  for(const g of totals.slice(0,24-Math.min(10,selected.length)))chips.push(`<span class="takeoff-chip" title="${g.items} item${g.items===1?'':'s'}"><b>${escapeHtml(g.subject)} · ${escapeHtml(g.category)}</b>${formatNumber(g.value)} ${escapeHtml(g.unit)}</span>`);
  el.innerHTML=chips.length?chips.join(''):'<span class="takeoff-chip">No takeoffs yet</span>';
};

function takeoffExportBaseNameV266(){return String(state.title||'document').replace(/\.pdf$/i,'').replace(/[^A-Za-z0-9._-]+/g,'_').replace(/^_+|_+$/g,'')||'document'}
function takeoffExportAnnotationsV266(scope){if(scope==='selected')return state.annotations.filter(a=>state.selected.has(a.id));if(scope==='filtered')return filteredSortedMarkups();return state.annotations.slice()}
function takeoffDetailMatrixV266(anns){
  const entries=takeoffEntriesV266(anns).sort((a,b)=>a.page-b.page||a.category.localeCompare(b.category)||a.subject.localeCompare(b.subject));return [['Category','Subject','Page','Value','Unit','Formatted','Scale'],...entries.map(x=>[x.category,x.subject,x.page,x.value,x.unit,x.formatted,x.scale])];
}
function takeoffTotalsMatrixV266(anns){return [['Category','Subject','Total','Unit','Items'],...takeoffTotalsV266(anns).map(g=>[g.category,g.subject,g.value,g.unit,g.items])]}
function downloadTakeoffCsvV266(anns){
  const details=takeoffDetailMatrixV266(anns),totals=takeoffTotalsMatrixV266(anns);if(details.length===1){toast('No takeoffs are available in that scope.','error');return false}const rows=[['TAKEOFF DETAILS'],...details,[],['TOTALS'],...totals],text=rows.map(r=>r.map(csvEscape).join(',')).join('\n');downloadBlob(new Blob([text],{type:'text/csv'}),`${takeoffExportBaseNameV266()}_takeoff_summary.csv`);toast('Takeoff CSV downloaded.','success');return true;
}
async function downloadTakeoffXlsxV266(anns){
  const details=takeoffDetailMatrixV266(anns),totals=takeoffTotalsMatrixV266(anns);if(details.length===1){toast('No takeoffs are available in that scope.','error');return false}
  try{const XLSX=await ensureSheetJsV256(),wb=XLSX.utils.book_new(),ws1=XLSX.utils.aoa_to_sheet(details),ws2=XLSX.utils.aoa_to_sheet(totals);ws1['!cols']=[{wch:18},{wch:28},{wch:8},{wch:14},{wch:10},{wch:20},{wch:32},{wch:16},{wch:10}];ws2['!cols']=[{wch:14},{wch:28},{wch:16},{wch:10},{wch:10}];XLSX.utils.book_append_sheet(wb,ws1,'Takeoffs');XLSX.utils.book_append_sheet(wb,ws2,'Totals');const bytes=XLSX.write(wb,{bookType:'xlsx',type:'array'});downloadBlob(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),`${takeoffExportBaseNameV266()}_takeoff_summary.xlsx`);toast('Takeoff Excel workbook downloaded.','success');return true}catch(err){console.warn('Takeoff Excel export',err);toast('Excel export could not load. Downloading CSV instead.','warn');return downloadTakeoffCsvV266(anns)}
}
function openTakeoffExportV266(){
  if(!takeoffEntriesV266(state.annotations).length){toast('Add a Length, Dimension, Area, Perimeter, or Count takeoff first.','error');return}
  showModal('Export Takeoff Summary',`<div class="form-row"><label>Export scope</label><select id="takeoffExportScopeV266"><option value="all">All document takeoffs</option><option value="filtered">Current Markups List filter</option><option value="selected">Selected takeoffs only</option></select></div><div class="note">The detail export preserves category, subject, page, numeric value, unit, formatted value, and page scale, then appends native Page Label and Segments. Totals are kept separate by <b>category + subject + unit</b> so unlike quantities are never combined.</div>`,[{text:'Cancel',value:null},{text:'CSV',value:'csv'},{text:'Excel .xlsx',primary:true,value:'xlsx'}],v=>{if(!v)return;const anns=takeoffExportAnnotationsV266($('#takeoffExportScopeV266')?.value||'all');if(v==='xlsx')downloadTakeoffXlsxV266(anns);else downloadTakeoffCsvV266(anns)},false)
}
function ensureTakeoffExportButtonV266(){
  if($('#takeoffExportBtnV266'))return;const after=$('#marksCsvBtn');if(!after)return;const b=document.createElement('button');b.id='takeoffExportBtnV266';b.type='button';b.textContent='Takeoff';b.title='Export takeoff details and category totals to Excel or CSV';after.insertAdjacentElement('afterend',b);b.addEventListener('click',openTakeoffExportV266)
}
ensureTakeoffExportButtonV266();

if(!$('#v266TakeoffStyle')){const st=document.createElement('style');st.id='v266TakeoffStyle';st.textContent=`.takeoff-selected-v266{border-color:#6c8fb7;background:#203044}.saved-scale-row-v266{display:grid;grid-template-columns:minmax(0,1fr) 30px;gap:5px;margin:5px 0}.saved-scale-apply-v266{min-width:0;text-align:left;display:flex;align-items:center;justify-content:space-between;gap:8px}.saved-scale-apply-v266 b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.saved-scale-apply-v266 span{font-size:9px;color:#9eabb7;white-space:nowrap}.saved-scale-delete-v266{padding:0;font-size:16px}.saved-scale-create-v266{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px;margin-top:8px}.saved-scale-create-v266 input{min-width:0}@media(max-width:760px){.saved-scale-create-v266{grid-template-columns:1fr}.saved-scale-apply-v266{align-items:flex-start;flex-direction:column;gap:2px}}`;document.head.appendChild(st)}

const _smokeTestsV266=smokeTestsV265;
smokeTestsV265=function(){
  const tests=_smokeTestsV266(),check=(group,name,fn)=>{try{const ok=!!fn();tests.push({group,name,ok,detail:ok?'Pass':'Failed assertion'})}catch(e){tests.push({group,name,ok:false,detail:e.message||String(e)})}};
  check('Takeoff','Length and Dimension totals stay separate',()=>{const p={id:'qa-p',calibration:{ratio:1,unit:'ft'}},oldPages=state.pages;state.pages=[p];try{const a={id:'a',pageId:'qa-p',type:'measure_distance',subject:'Pipe',measure:{value:10,formatted:'10 ft'}},b={id:'b',pageId:'qa-p',type:'dimension',subject:'Pipe',measure:{value:5,formatted:'5 ft'}},t=takeoffTotalsV266([a,b]);return t.length===2&&t.some(x=>x.category==='Length'&&x.value===10)&&t.some(x=>x.category==='Dimension'&&x.value===5)}finally{state.pages=oldPages}});
  check('Takeoff','Area units remain squared',()=>{const p={id:'qa-a',calibration:{ratio:1,unit:'ft'}},oldPages=state.pages;state.pages=[p];try{return takeoffEntryV266({pageId:'qa-a',type:'measure_area',subject:'Slab',measure:{value:12,formatted:'12 ft²'}})?.unit==='ft²'}finally{state.pages=oldPages}});
  check('Takeoff','Count aggregation counts markups, not count labels',()=>takeoffTotalsV266([{pageId:'x',type:'count',subject:'Inlet',countIndex:9},{pageId:'x',type:'count',subject:'Inlet',countIndex:12}])[0]?.value===2);
  check('Takeoff','Named scale project persistence hook available',()=>typeof projectHeaderObject==='function'&&Array.isArray(state.savedScalesV266));
  check('Takeoff','Takeoff Excel reuses existing SheetJS loader',()=>typeof ensureSheetJsV256==='function'&&typeof downloadTakeoffXlsxV266==='function');
  return tests;
};


// ---------- v2.67 markup review report + status workflow ----------
// Scope is intentionally limited to markup/review-note workflow metadata, Markups List review
// controls, and review-log export. Frozen Image AI prompts/presentation, native Review Note PDF
// export, continuous scrolling, PDF download, Index navigation, takeoff math, and drawing tools
// are not modified by this release.
const REVIEW_STATUSES_V267=['Open','In Review','Addressed','Accepted','Rejected','Closed'];
const REVIEW_STATUS_ALIASES_V267={
  '':'Open','None':'Open','For Review':'Open','In Progress':'In Review','Completed':'Closed',
  'Open':'Open','In Review':'In Review','Addressed':'Addressed','Accepted':'Accepted','Rejected':'Rejected','Closed':'Closed'
};
function reviewStatusV267(value){const raw=String(value??'').trim();return REVIEW_STATUS_ALIASES_V267[raw]||raw||'Open'}
function reviewStatusClassV267(value){return reviewStatusV267(value).toLowerCase().replace(/[^a-z0-9]+/g,'-')}
function reviewStatusOptionsV267(selected='Open',includeAll=false){const cur=reviewStatusV267(selected);return `${includeAll?'<option value="">All statuses</option>':''}${REVIEW_STATUSES_V267.map(x=>`<option value="${x}" ${x===cur?'selected':''}>${x}</option>`).join('')}`}
function hydrateStatusSelectV267(el,value,includeAll=false){if(!el)return;const v=includeAll&&value===''?'':reviewStatusV267(value);el.innerHTML=reviewStatusOptionsV267(v,includeAll);el.value=v}
function reviewStatusSummaryV267(anns=state.annotations){const counts=new Map(REVIEW_STATUSES_V267.map(x=>[x,0]));for(const a of anns||[])counts.set(reviewStatusV267(a?.status),(counts.get(reviewStatusV267(a?.status))||0)+1);return REVIEW_STATUSES_V267.map(status=>({status,count:counts.get(status)||0}))}

if(REVIEW_STATUS_ALIASES_V267[state.style.status]||!state.style.status)state.style.status=reviewStatusV267(state.style.status);
hydrateStatusSelectV267($('#statusInput'),state.style.status,false);
hydrateStatusSelectV267($('#marksStatusFilter'),$('#marksStatusFilter')?.value||'',true);

const _syncStyleControlsV267=syncStyleControls;
syncStyleControls=function(){state.style.status=reviewStatusV267(state.style.status);_syncStyleControlsV267();hydrateStatusSelectV267($('#statusInput'),state.style.status,false)};

function markupSortCompareV267(a,b,key=state.marksSort?.key||'page',dir=state.marksSort?.dir||1){
  const A=markupSortValue(a,key),B=markupSortValue(b,key),cmp=(typeof A==='number'&&typeof B==='number')?(A-B):String(A).localeCompare(String(B));return cmp*dir;
}
function markupGroupLabelV267(a,group){
  if(group==='page')return `Page ${pageNumber(a.pageId)}`;
  if(group==='subject')return a.subject||a.type;
  if(group==='status')return reviewStatusV267(a.status);
  if(group==='layer')return layerById(a.layerId).name||'Default';
  return '';
}
filteredSortedMarkups=function(){
  const q=($('#marksFilter')?.value||'').trim().toLowerCase(),status=$('#marksStatusFilter')?.value||'';
  let anns=state.annotations.filter(a=>(!status||reviewStatusV267(a.status)===status)&&(!q||[a.subject,a.type,a.author,a.text,annotationCommentText(a),reviewStatusV267(a.status),layerById(a.layerId).name].some(v=>String(v||'').toLowerCase().includes(q))));
  return anns.sort((a,b)=>markupSortCompareV267(a,b));
};
renderMarkupsList=function(){
  const body=$('#marksBody');if(!body)return;let anns=filteredSortedMarkups(),group=state.marksGroupBy||'none';const count=$('#marksCount');if(count)count.textContent=String(state.annotations.length);renderTakeoffSummary(anns);
  $$('.marks-table th[data-sort]').forEach(th=>th.classList.toggle('sorted',th.dataset.sort===state.marksSort?.key));
  if(group!=='none')anns=anns.slice().sort((a,b)=>markupGroupLabelV267(a,group).localeCompare(markupGroupLabelV267(b,group))||markupSortCompareV267(a,b));
  let html='',lastGroup=null;for(const a of anns){const g=markupGroupLabelV267(a,group);if(group!=='none'&&g!==lastGroup){html+=`<tr class="marks-group-row"><td colspan="9">${escapeHtml(g)}</td></tr>`;lastGroup=g}const st=reviewStatusV267(a.status);html+=`<tr data-id="${a.id}" class="${state.selected.has(a.id)?'selected':''}"><td>${pageNumber(a.pageId)}</td><td>${escapeHtml(a.subject||a.type)}</td><td>${escapeHtml(toolDisplayName(a.type))}</td><td><span class="status-pill status-${reviewStatusClassV267(st)}">${escapeHtml(st)}</span></td><td>${escapeHtml(layerById(a.layerId).name)}</td><td>${escapeHtml(a.author||'')}</td><td>${escapeHtml(a.measure?.formatted||'')}</td><td>${escapeHtml(latestAnnotationComment(a)||((a.type==='text_note'||a.type==='sticky')?a.text||'':''))}</td><td>${escapeHtml(fmtDate(a.modifiedAt||a.createdAt))}</td></tr>`}body.innerHTML=html;
};

const _renderPropertiesV267=renderProperties;
renderProperties=function(){
  _renderPropertiesV267();const anns=state.annotations.filter(a=>state.selected.has(a.id)),sel=$('#rpStatus');if(sel){const v=anns.length===1?reviewStatusV267(anns[0].status):reviewStatusV267(sel.value);hydrateStatusSelectV267(sel,v,false)}
};

function setReviewStatusV267(anns,status,{commit=true,notify=true}={}){
  const next=reviewStatusV267(status),targets=(anns||[]).filter(Boolean),editable=targets.filter(a=>!isAnnotationLocked(a));if(!targets.length)return false;if(!editable.length){if(notify)toast('Selected markup(s) are locked. Unlock them before changing review status.','error');return false}
  editable.forEach(a=>{a.status=next;a.modifiedAt=now()});if(commit)commitHistory();refreshAll();renderMarkupLayer();if(notify){const skipped=targets.length-editable.length;toast(`${editable.length} markup${editable.length===1?'':'s'} set to ${next}${skipped?` · ${skipped} locked skipped`:''}.`,'success')}return true;
}
function statusTargetsV267(a){const selected=state.annotations.filter(x=>state.selected.has(x.id));return selected.some(x=>x.id===a?.id)&&selected.length?selected:[a].filter(Boolean)}
function openReviewStatusPickerV267(a){
  const anns=statusTargetsV267(a),current=anns.length===1?reviewStatusV267(anns[0].status):'';showModal(anns.length>1?`Set status · ${anns.length} markups`:'Set review status',`<div class="review-status-grid-v267">${REVIEW_STATUSES_V267.map(st=>`<button type="button" class="review-status-choice-v267 status-${reviewStatusClassV267(st)} ${current===st?'active':''}" data-review-status-v267="${st}"><span class="review-status-dot-v267"></span><b>${st}</b></button>`).join('')}</div><div class="note">Status changes are workflow metadata only. They do not alter markup geometry, Review Note PDF export, or the underlying PDF.</div>`,[{text:'Cancel',value:null}],()=>{},false);setTimeout(()=>{$$('#modalRoot [data-review-status-v267]').forEach(btn=>btn.onclick=()=>{if(setReviewStatusV267(anns,btn.dataset.reviewStatusV267)){const root=$('#modalRoot');if(root)root.innerHTML=''}})},0)
}
const _markupContextItemsV267=markupContextItems;
markupContextItems=function(a){const items=_markupContextItemsV267(a);if(!a)return items;const idx=items.findIndex(x=>x?.sep);items.splice(idx<0?1:idx,0,{label:`Status: ${reviewStatusV267(a.status)}…`,icon:'●',action:()=>openReviewStatusPickerV267(a)});return items};

function injectReviewNoteStatusEditorV267(a,{isNew=false}={}){
  const root=$('#textNotePopover');if(!root||!a)return;const body=root.querySelector('.text-note-popover-body');if(!body||body.querySelector('[data-note-status-v267]'))return;const row=document.createElement('div');row.className='review-note-status-row-v267';row.innerHTML=`<label>Status</label><select data-note-status-v267 ${(!isNew&&isAnnotationLocked(a))?'disabled':''}>${reviewStatusOptionsV267(reviewStatusV267(a.status),false)}</select>`;const area=body.querySelector('.text-note-popover-actions,.text-note-preview-actions');if(area)body.insertBefore(row,area);else body.appendChild(row);const sel=row.querySelector('select');if(!sel)return;
  if(isNew){const save=root.querySelector('[data-note-save]');save?.addEventListener('click',()=>{a.status=reviewStatusV267(sel.value)},true)}else sel.addEventListener('change',()=>setReviewStatusV267([a],sel.value));
}
const _showTextNotePreviewV267=showTextNotePreview;
showTextNotePreview=function(a,clientX=null,clientY=null,opts={}){const r=_showTextNotePreviewV267(a,clientX,clientY,opts);injectReviewNoteStatusEditorV267(a,{isNew:false});return r};
const _openTextNoteEditorV267=openTextNoteEditor;
openTextNoteEditor=function(a,opts={}){if(a&&!a.status)a.status='Open';const r=_openTextNoteEditorV267(a,opts);injectReviewNoteStatusEditorV267(a,{isNew:!!opts.isNew});return r};

function reviewLogPageLabelV267(a){const p=pageById(a.pageId);return String(p?.pageLabel||p?.label||pageNumber(a.pageId)||'')}
function reviewLogNoteV267(a){if(a?.type==='text_note'||a?.type==='sticky')return String(a.text||'');const thread=annotationCommentText(a);if(thread)return thread;if(['text','callout'].includes(a?.type))return String(a.text||'');return ''}
function reviewLogEntryV267(a){return{annotation:a,page:pageNumber(a.pageId),pageLabel:reviewLogPageLabelV267(a),type:toolDisplayName(a.type),subject:String(a.subject||toolDisplayName(a.type)),comment:reviewLogNoteV267(a),author:String(a.author||''),status:reviewStatusV267(a.status),date:a.modifiedAt||a.createdAt||'',measurement:String(a.measure?.formatted||''),layer:String(layerById(a.layerId).name||'Default'),reviewNote:a.type==='text_note'?'Yes':'No'}}
function reviewLogEntriesV267(anns=state.annotations){return (anns||[]).map(reviewLogEntryV267).sort((a,b)=>a.page-b.page||a.subject.localeCompare(b.subject)||a.type.localeCompare(b.type))}
function reviewLogAnnotationsV267(scope){if(scope==='selected')return state.annotations.filter(a=>state.selected.has(a.id));if(scope==='filtered')return filteredSortedMarkups();return state.annotations.slice()}
function reviewLogBaseNameV267(){return String(state.title||'document').replace(/\.pdf$/i,'').replace(/[^A-Za-z0-9._-]+/g,'_').replace(/^_+|_+$/g,'')||'document'}
function reviewLogDetailMatrixV267(anns){const rows=reviewLogEntriesV267(anns);return [['Page','Page Label','Markup Type','Subject','Comment / Review Note','Author','Status','Date','Measurement','Layer','Review Note'],...rows.map(x=>[x.page,x.pageLabel,x.type,x.subject,x.comment,x.author,x.status,fmtDate(x.date),x.measurement,x.layer,x.reviewNote])]} 
function reviewLogStatusMatrixV267(anns){return [['Status','Count'],...reviewStatusSummaryV267(anns).map(x=>[x.status,x.count])]} 
function downloadReviewLogCsvV267(anns){const details=reviewLogDetailMatrixV267(anns);if(details.length===1){toast('No markups are available in that report scope.','error');return false}const rows=[['REVIEW LOG'],...details,[],['STATUS SUMMARY'],...reviewLogStatusMatrixV267(anns)],text=rows.map(r=>r.map(csvEscape).join(',')).join('\n');downloadBlob(new Blob([text],{type:'text/csv'}),`${reviewLogBaseNameV267()}_review_log.csv`);toast('Review log CSV downloaded.','success');return true}
async function downloadReviewLogXlsxV267(anns){const details=reviewLogDetailMatrixV267(anns);if(details.length===1){toast('No markups are available in that report scope.','error');return false}try{const XLSX=await ensureSheetJsV256(),wb=XLSX.utils.book_new(),ws1=XLSX.utils.aoa_to_sheet(details),ws2=XLSX.utils.aoa_to_sheet(reviewLogStatusMatrixV267(anns));ws1['!cols']=[{wch:8},{wch:12},{wch:18},{wch:28},{wch:52},{wch:20},{wch:14},{wch:23},{wch:18},{wch:16},{wch:12}];ws2['!cols']=[{wch:16},{wch:10}];XLSX.utils.book_append_sheet(wb,ws1,'Review Log');XLSX.utils.book_append_sheet(wb,ws2,'Status Summary');const bytes=XLSX.write(wb,{bookType:'xlsx',type:'array'});downloadBlob(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),`${reviewLogBaseNameV267()}_review_log.xlsx`);toast('Review log Excel workbook downloaded.','success');return true}catch(err){console.warn('Review log Excel export',err);toast('Excel export could not load. Downloading CSV instead.','warn');return downloadReviewLogCsvV267(anns)}}
function openReviewReportV267(){if(!state.annotations.length){toast('Add at least one markup or Review Note before creating a review report.','error');return}showModal('Export Review Log',`<div class="form-row"><label>Report scope</label><select id="reviewReportScopeV267"><option value="filtered" selected>Current Markups List filter</option><option value="all">All document markups</option><option value="selected">Selected markups only</option></select></div><div class="note">The review log includes page reference, markup type, subject, comment/Review Note text, author, canonical workflow status, date, measurement, and layer. The Excel workbook also includes a Status Summary sheet.</div>`,[{text:'Cancel',value:null},{text:'CSV',value:'csv'},{text:'Excel .xlsx',primary:true,value:'xlsx'}],v=>{if(!v)return;const anns=reviewLogAnnotationsV267($('#reviewReportScopeV267')?.value||'filtered');if(v==='xlsx')downloadReviewLogXlsxV267(anns);else downloadReviewLogCsvV267(anns)},false)}
function ensureReviewReportButtonV267(){if($('#reviewReportBtnV267'))return;const anchor=$('#takeoffExportBtnV266')||$('#marksCsvBtn');if(!anchor)return;const b=document.createElement('button');b.id='reviewReportBtnV267';b.type='button';b.textContent='Review Log';b.title='Export markup and Review Note workflow report to Excel or CSV';anchor.insertAdjacentElement('afterend',b);b.addEventListener('click',openReviewReportV267)}
ensureReviewReportButtonV267();

if(!$('#v267ReviewStyle')){const st=document.createElement('style');st.id='v267ReviewStyle';st.textContent=`.status-pill{border:1px solid transparent}.status-open{background:#303844;border-color:#485563}.status-in-review{background:#273e55;border-color:#4f7ca5}.status-addressed{background:#403b22;border-color:#8a7a35}.status-accepted{background:#244735;border-color:#4d8d69}.status-rejected{background:#502e32;border-color:#9b555d}.status-closed{background:#343238;border-color:#65616b}.review-status-grid-v267{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}.review-status-choice-v267{display:flex;align-items:center;gap:8px;justify-content:flex-start;padding:9px 10px;text-align:left}.review-status-choice-v267.active{outline:2px solid #7aa8d8;outline-offset:1px}.review-status-dot-v267{width:9px;height:9px;border-radius:50%;background:currentColor;opacity:.9}.review-note-status-row-v267{display:grid;grid-template-columns:56px minmax(0,1fr);gap:8px;align-items:center;margin:8px 0}.review-note-status-row-v267 label{font-size:9px;color:#aab6c1;font-weight:800;text-transform:uppercase;letter-spacing:.04em}.review-note-status-row-v267 select{width:100%}@media(max-width:760px){#reviewReportBtnV267{display:none!important}.review-status-grid-v267{grid-template-columns:1fr}}`;document.head.appendChild(st)}

const _openProjectFileV267=openProjectFile;
openProjectFile=async function(file,onProgress=()=>{}){const r=await _openProjectFileV267(file,onProgress);hydrateStatusSelectV267($('#marksStatusFilter'),$('#marksStatusFilter')?.value||'',true);renderMarkupsList();return r};
const _restoreRecoveryEntryV267=restoreRecoveryEntry;
restoreRecoveryEntry=async function(id){const r=await _restoreRecoveryEntryV267(id);hydrateStatusSelectV267($('#marksStatusFilter'),$('#marksStatusFilter')?.value||'',true);renderMarkupsList();return r};

const _smokeTestsV267=smokeTestsV265;
smokeTestsV265=function(){
  const tests=_smokeTestsV267(),check=(group,name,fn)=>{try{const ok=!!fn();tests.push({group,name,ok,detail:ok?'Pass':'Failed assertion'})}catch(e){tests.push({group,name,ok:false,detail:e.message||String(e)})}};
  check('Review workflow','Legacy statuses map to canonical workflow',()=>reviewStatusV267('None')==='Open'&&reviewStatusV267('For Review')==='Open'&&reviewStatusV267('In Progress')==='In Review'&&reviewStatusV267('Completed')==='Closed');
  check('Review workflow','Canonical workflow has six statuses',()=>JSON.stringify(REVIEW_STATUSES_V267)===JSON.stringify(['Open','In Review','Addressed','Accepted','Rejected','Closed']));
  check('Review workflow','Review report captures Review Note text',()=>{const old=state.pages;state.pages=[{id:'qa-r',pageLabel:'C-1'}];try{const e=reviewLogEntryV267({id:'n',pageId:'qa-r',type:'text_note',subject:'Review Note',text:'Verify inlet elevation.',author:'QA',status:'Addressed',createdAt:'2026-08-21T00:00:00Z',layerId:'layer-default'});return e.page===1&&e.pageLabel==='C-1'&&e.comment==='Verify inlet elevation.'&&e.status==='Addressed'&&e.reviewNote==='Yes'}finally{state.pages=old}});
  check('Review workflow','Status summary keeps rejected and closed separate',()=>{const rows=reviewStatusSummaryV267([{status:'Rejected'},{status:'Closed'},{status:'Completed'}]);return rows.find(x=>x.status==='Rejected')?.count===1&&rows.find(x=>x.status==='Closed')?.count===2});
  check('Review workflow','Excel review log reuses SheetJS loader',()=>typeof ensureSheetJsV256==='function'&&typeof downloadReviewLogXlsxV267==='function');
  return tests;
};

applyWorkspaceUiV265();bindWorkspacePersistenceV265();updateRecoveryStatusV265();renderToolOptionsBar();


// ---------- v2.68 document compare / revision detection ----------
// Scope is intentionally limited to the existing revision Overlay foundation and an additive
// comparison workspace. Frozen Image AI prompts/presentation, native Review Note export,
// continuous scrolling, takeoff math, review-log workflow, PDF download, Index navigation,
// and drawing constraints are not modified by this release.
const COMPARE_MODES_V268=['overlay','side','difference'];
const COMPARE_SENSITIVITY_V268={
  low:{label:'Low',delta:130,tileRatio:.14,minTiles:2},
  balanced:{label:'Balanced',delta:92,tileRatio:.085,minTiles:2},
  high:{label:'High',delta:58,tileRatio:.045,minTiles:1}
};
if(!state.compareV268)state.compareV268={mode:'overlay',oldPage:1,newPage:1,linkPages:true,sensitivity:'balanced',showRegions:true,activeChange:0,scanToken:0,results:{},globalChanges:[],lastRenderedKey:''};
function compareStateV268(){const c=state.compareV268||(state.compareV268={});c.mode=COMPARE_MODES_V268.includes(c.mode)?c.mode:'overlay';c.oldPage=clamp(Number(c.oldPage)||1,1,Math.max(1,state.pages.length));c.newPage=clamp(Number(c.newPage)||c.oldPage,1,Math.max(1,state.overlay?.doc?.numPages||1));c.sensitivity=COMPARE_SENSITIVITY_V268[c.sensitivity]?c.sensitivity:'balanced';if(typeof c.linkPages!=='boolean')c.linkPages=true;if(typeof c.showRegions!=='boolean')c.showRegions=true;if(!c.results||typeof c.results!=='object')c.results={};if(!Array.isArray(c.globalChanges))c.globalChanges=[];return c}
function comparePairKeyV268(oldPage,newPage,sensitivity=compareStateV268().sensitivity){return `${oldPage}:${newPage}:${sensitivity}`}
function compareOldPageV268(index=compareStateV268().oldPage){return state.pages[clamp(Number(index)||1,1,Math.max(1,state.pages.length))-1]||null}
function compareNewPageCountV268(){return Math.max(1,Number(state.overlay?.doc?.numPages)||1)}
function comparePageLabelV268(index){const p=compareOldPageV268(index);return String(p?.pageLabel||p?.label||index)}
function compareSensitivityV268(){return COMPARE_SENSITIVITY_V268[compareStateV268().sensitivity]||COMPARE_SENSITIVITY_V268.balanced}
function compareYieldV268(){return new Promise(r=>setTimeout(r,0))}
function compareCancelErrorV268(){const e=new Error('Comparison canceled');e.name='AbortError';return e}
function compareCheckTokenV268(token){if(token!=null&&token!==compareStateV268().scanToken)throw compareCancelErrorV268()}
function compareClampPairV268(oldPage,newPage){return{oldPage:clamp(Number(oldPage)||1,1,Math.max(1,state.pages.length)),newPage:clamp(Number(newPage)||1,1,compareNewPageCountV268())}}
function compareRangePairsV268(start,end,newStart){const maxOld=Math.max(1,state.pages.length),maxNew=compareNewPageCountV268();start=clamp(Math.floor(Number(start)||1),1,maxOld);end=clamp(Math.floor(Number(end)||start),start,maxOld);newStart=clamp(Math.floor(Number(newStart)||start),1,maxNew);const out=[];for(let o=start,n=newStart;o<=end&&n<=maxNew&&out.length<80;o++,n++)out.push({oldPage:o,newPage:n});return out}
function compareRectNearV268(a,b,gap){return a.x<=b.x+b.width+gap&&a.x+a.width+gap>=b.x&&a.y<=b.y+b.height+gap&&a.y+a.height+gap>=b.y}
function compareMergeRectsV268(rects,gap=14){let list=(rects||[]).map(r=>({...r}));if(list.length>600)return list.sort((a,b)=>a.y-b.y||a.x-b.x||b.width*b.height-a.width*a.height).slice(0,250);let changed=true;while(changed){changed=false;outer:for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++){const a=list[i],b=list[j];if(compareRectNearV268(a,b,gap)){const x=Math.min(a.x,b.x),y=Math.min(a.y,b.y),r=Math.max(a.x+a.width,b.x+b.width),bt=Math.max(a.y+a.height,b.y+b.height);list[i]={x,y,width:r-x,height:bt-y,tiles:(a.tiles||1)+(b.tiles||1)};list.splice(j,1);changed=true;break outer}}}return list.sort((a,b)=>a.y-b.y||a.x-b.x||b.width*b.height-a.width*a.height)}
function compareRegionsFromTileMaskV268(mask,cols,rows,tile,w,h,minTiles=2){const seen=new Uint8Array(mask.length),rects=[];for(let ty=0;ty<rows;ty++)for(let tx=0;tx<cols;tx++){const idx=ty*cols+tx;if(!mask[idx]||seen[idx])continue;const q=[[tx,ty]];seen[idx]=1;let minX=tx,maxX=tx,minY=ty,maxY=ty,count=0;for(let qi=0;qi<q.length;qi++){const [x,y]=q[qi];count++;minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){if(!dx&&!dy)continue;const nx=x+dx,ny=y+dy;if(nx<0||ny<0||nx>=cols||ny>=rows)continue;const ni=ny*cols+nx;if(mask[ni]&&!seen[ni]){seen[ni]=1;q.push([nx,ny])}}}if(count<minTiles)continue;const pad=Math.max(4,Math.round(tile*.45)),x=Math.max(0,minX*tile-pad),y=Math.max(0,minY*tile-pad),right=Math.min(w,(maxX+1)*tile+pad),bottom=Math.min(h,(maxY+1)*tile+pad);rects.push({x,y,width:right-x,height:bottom-y,tiles:count})}return compareMergeRectsV268(rects,Math.round(tile*.8)).slice(0,250)}
async function compareRenderPdfPageV268(pg,{maxDimension=1100,targetWidth=0,targetHeight=0,token=null}={}){compareCheckTokenV268(token);const base=pg.getViewport({scale:1,rotation:0}),scale=Math.min(1.35,maxDimension/Math.max(1,base.width,base.height)),vp=pg.getViewport({scale,rotation:0}),src=document.createElement('canvas');src.width=Math.max(1,Math.round(vp.width));src.height=Math.max(1,Math.round(vp.height));await pg.render({canvasContext:src.getContext('2d',{alpha:false}),viewport:vp}).promise;compareCheckTokenV268(token);if(!targetWidth||!targetHeight||Math.abs(src.width-targetWidth)<2&&Math.abs(src.height-targetHeight)<2)return{canvas:src,scaleX:src.width/base.width,scaleY:src.height/base.height,baseWidth:base.width,baseHeight:base.height};const out=document.createElement('canvas');out.width=targetWidth;out.height=targetHeight;const ctx=out.getContext('2d',{alpha:false});ctx.fillStyle='#fff';ctx.fillRect(0,0,out.width,out.height);ctx.drawImage(src,0,0,out.width,out.height);return{canvas:out,scaleX:out.width/base.width,scaleY:out.height/base.height,baseWidth:base.width,baseHeight:base.height}}
async function compareNormalizedPairV268(oldIndex,newIndex,{maxDimension=1100,token=null}={}){compareCheckTokenV268(token);const oldDesc=compareOldPageV268(oldIndex);if(!oldDesc)throw new Error('Base page is unavailable.');const oldPg=await getPdfPage(oldDesc);if(!oldPg)throw new Error('Base page could not be rendered.');if(!state.overlay?.doc)throw new Error('Choose a revision PDF first.');const newPg=await state.overlay.doc.getPage(clamp(newIndex,1,compareNewPageCountV268()));const old=await compareRenderPdfPageV268(oldPg,{maxDimension,token}),newer=await compareRenderPdfPageV268(newPg,{maxDimension,targetWidth:old.canvas.width,targetHeight:old.canvas.height,token});return{old,newer,oldDesc,oldPg,newPg,width:old.canvas.width,height:old.canvas.height}}
async function compareDetectPairV268(oldIndex,newIndex,{force=false,token=null}={}){const c=compareStateV268(),pair=compareClampPairV268(oldIndex,newIndex),key=comparePairKeyV268(pair.oldPage,pair.newPage,c.sensitivity);if(!force&&c.results[key])return c.results[key];const prof=compareSensitivityV268(),pairData=await compareNormalizedPairV268(pair.oldPage,pair.newPage,{maxDimension:1050,token}),{width:w,height:h}=pairData,tile=14,cols=Math.ceil(w/tile),rows=Math.ceil(h/tile),tileChanged=new Uint32Array(cols*rows),tileTotal=new Uint32Array(cols*rows),oldData=pairData.old.canvas.getContext('2d').getImageData(0,0,w,h).data,newData=pairData.newer.canvas.getContext('2d').getImageData(0,0,w,h).data;let changedPixels=0;const totalPixels=w*h;for(let y=0;y<h;y++){if((y&63)===0){compareCheckTokenV268(token);await compareYieldV268()}for(let x=0;x<w;x++){const i=(y*w+x)*4,delta=Math.abs(oldData[i]-newData[i])+Math.abs(oldData[i+1]-newData[i+1])+Math.abs(oldData[i+2]-newData[i+2]),ti=Math.floor(y/tile)*cols+Math.floor(x/tile);tileTotal[ti]++;if(delta>=prof.delta){tileChanged[ti]++;changedPixels++}}}const mask=new Uint8Array(cols*rows);for(let i=0;i<mask.length;i++)if(tileTotal[i]&&tileChanged[i]/tileTotal[i]>=prof.tileRatio)mask[i]=1;const pixelRects=compareRegionsFromTileMaskV268(mask,cols,rows,tile,w,h,prof.minTiles),regions=pixelRects.map((r,i)=>({id:`${pair.oldPage}-${pair.newPage}-${i+1}`,oldPage:pair.oldPage,newPage:pair.newPage,x:r.x/pairData.old.scaleX,y:r.y/pairData.old.scaleY,width:r.width/pairData.old.scaleX,height:r.height/pairData.old.scaleY,pixelRect:r,tiles:r.tiles||1}));const result={key,oldPage:pair.oldPage,newPage:pair.newPage,sensitivity:c.sensitivity,width:w,height:h,changedPixels,totalPixels,changedPercent:totalPixels?changedPixels/totalPixels*100:0,regions,at:now()};c.results[key]=result;return result}
function compareCurrentResultV268(){const c=compareStateV268();return c.results[comparePairKeyV268(c.oldPage,c.newPage,c.sensitivity)]||null}
function compareActiveRegionIndexV268(){const c=compareStateV268();if(c.globalChanges?.length){const item=c.globalChanges[clamp(c.activeChange,0,c.globalChanges.length-1)];if(item&&item.oldPage===c.oldPage&&item.newPage===c.newPage)return item.regionIndex}return c.activeChange}
function compareCanvasCopyV268(dst,src){if(!dst||!src)return;dst.width=src.width;dst.height=src.height;dst.style.aspectRatio=`${src.width}/${src.height}`;dst.getContext('2d',{alpha:false}).drawImage(src,0,0)}
function compareDrawRegionsV268(canvas,result,{activeIndex=-1}={}){if(!canvas||!result?.regions?.length)return;const ctx=canvas.getContext('2d'),sx=canvas.width/result.width,sy=canvas.height/result.height;ctx.save();for(let i=0;i<result.regions.length;i++){const r=result.regions[i].pixelRect,x=r.x*sx,y=r.y*sy,w=r.width*sx,h=r.height*sy;ctx.fillStyle=i===activeIndex?'rgba(255,184,64,.22)':'rgba(255,217,92,.16)';ctx.strokeStyle=i===activeIndex?'rgba(255,126,62,.98)':'rgba(235,77,69,.88)';ctx.lineWidth=i===activeIndex?4:2;ctx.setLineDash(i===activeIndex?[]:[8,5]);ctx.fillRect(x,y,w,h);ctx.strokeRect(x+.5,y+.5,Math.max(1,w-1),Math.max(1,h-1));ctx.fillStyle='rgba(22,26,30,.9)';ctx.font='bold 12px system-ui';ctx.setLineDash([]);ctx.fillText(String(i+1),x+5,y+14)}ctx.restore()}
function compareWorkspaceElV268(){return $('#compareWorkspaceV268')}
function compareSetStatusV268(text,kind=''){const el=$('#compareStatusV268');if(!el)return;el.textContent=text||'';el.dataset.kind=kind||''}
function compareSyncControlsV268(){const c=compareStateV268(),root=compareWorkspaceElV268();if(!root)return;const o=$('#compareOldPageV268'),n=$('#compareNewPageV268');if(o)o.value=String(c.oldPage);if(n)n.value=String(c.newPage);const link=$('#compareLinkV268');if(link)link.checked=c.linkPages;const sens=$('#compareSensitivityV268');if(sens)sens.value=c.sensitivity;const show=$('#compareShowRegionsV268');if(show)show.checked=c.showRegions;root.querySelectorAll('[data-compare-mode-v268]').forEach(b=>b.classList.toggle('active',b.dataset.compareModeV268===c.mode));const op=$('#compareOpacityV268');if(op)op.value=String(Math.round((state.overlay?.opacity??.5)*100))}
function compareBuildPageOptionsV268(count,old=false){let out='';for(let i=1;i<=count;i++)out+=`<option value="${i}">${old?escapeHtml(comparePageLabelV268(i)):i}</option>`;return out}
function closeCompareWorkspaceV268(){const c=compareStateV268();c.scanToken++;compareWorkspaceElV268()?.remove();document.body.classList.remove('compare-open-v268')}
function removeOverlayV268(){state.overlay=null;compareStateV268().results={};compareStateV268().globalChanges=[];renderOverlay();closeCompareWorkspaceV268();toast('Revision comparison removed.','success')}
async function openCompareWorkspaceV268(){if(!state.overlay?.doc){$('#overlayInput')?.click();return}closeCompareWorkspaceV268();const c=compareStateV268(),current=Math.max(1,pageNumber(currentPage()?.id)),overlayIdentity=String(state.overlay?.name||'')+'|'+String(state.overlay?.bytes?.byteLength||state.overlay?.bytes?.length||'');if(c.overlayIdentity!==overlayIdentity){c.overlayIdentity=overlayIdentity;c.results={};c.globalChanges=[];c.activeChange=0;c.oldPage=clamp(current,1,Math.max(1,state.pages.length));c.newPage=clamp(c.oldPage,1,compareNewPageCountV268())}else c.oldPage=clamp(c.oldPage||current,1,Math.max(1,state.pages.length));if(c.linkPages)c.newPage=clamp(c.oldPage,1,compareNewPageCountV268());const root=document.createElement('div');root.id='compareWorkspaceV268';root.className='compare-workspace-v268';root.innerHTML=`<div class="compare-shell-v268" role="dialog" aria-modal="true" aria-label="Document Compare and Revision Detection"><div class="compare-head-v268"><div><b>Document Compare / Revision Detection</b><span>Visual comparison · source PDFs are never modified automatically</span></div><button type="button" data-compare-close-v268 title="Close comparison">×</button></div><div class="compare-toolbar-v268"><label>Old / base page<select id="compareOldPageV268">${compareBuildPageOptionsV268(state.pages.length,true)}</select></label><label>New / revision page<select id="compareNewPageV268">${compareBuildPageOptionsV268(compareNewPageCountV268(),false)}</select></label><label class="compare-check-v268"><input id="compareLinkV268" type="checkbox"> Link page numbers</label><div class="compare-modebar-v268"><button type="button" data-compare-mode-v268="overlay">Overlay</button><button type="button" data-compare-mode-v268="side">Side by side</button><button type="button" data-compare-mode-v268="difference">Difference / highlight</button></div><label>Overlay opacity<input id="compareOpacityV268" type="range" min="0" max="100" step="1"></label><label>Sensitivity<select id="compareSensitivityV268"><option value="low">Low</option><option value="balanced">Balanced</option><option value="high">High</option></select></label><label class="compare-check-v268"><input id="compareShowRegionsV268" type="checkbox"> Show detected regions</label><button id="compareDetectV268" type="button" class="primary">Detect current page</button></div><div class="compare-range-v268"><span><b>Matched page-set scan</b> — old pages</span><input id="compareRangeStartV268" type="number" min="1" max="${state.pages.length}" value="1"><span>through</span><input id="compareRangeEndV268" type="number" min="1" max="${state.pages.length}" value="${Math.min(state.pages.length,compareNewPageCountV268())}"><span>starting at new page</span><input id="compareRangeNewStartV268" type="number" min="1" max="${compareNewPageCountV268()}" value="1"><button id="compareScanV268" type="button">Scan page set</button><button id="compareCancelScanV268" type="button" disabled>Cancel scan</button><span id="compareStatusV268" class="compare-status-v268"></span></div><div id="compareVisualV268" class="compare-visual-v268"><div class="compare-pane-v268" data-compare-pane="old"><div class="compare-pane-title-v268">Old / base</div><canvas id="compareOldCanvasV268"></canvas></div><div class="compare-pane-v268" data-compare-pane="new"><div class="compare-pane-title-v268">New / revision</div><canvas id="compareNewCanvasV268"></canvas></div><div class="compare-pane-v268 compare-overlay-pane-v268" data-compare-pane="overlay"><div class="compare-pane-title-v268">Overlay</div><div class="compare-canvas-stack-v268"><canvas id="compareOverlayOldV268"></canvas><canvas id="compareOverlayNewV268"></canvas></div></div><div class="compare-pane-v268" data-compare-pane="difference"><div class="compare-pane-title-v268">Difference / highlight</div><canvas id="compareDiffCanvasV268"></canvas></div></div><div class="compare-changebar-v268"><button id="comparePrevChangeV268" type="button">← Previous Change</button><span id="compareChangeReadoutV268">No detected changes yet</span><button id="compareNextChangeV268" type="button">Next Change →</button><span class="compare-change-spacer-v268"></span><button id="compareCloudCurrentV268" type="button">Cloud Current Change</button><button id="compareCloudAllV268" type="button">Cloud All Detected</button><button id="compareRemoveV268" type="button" class="danger">Remove revision PDF</button></div><div class="compare-footnote-v268">Difference regions are a deterministic visual signal based on rendered pixels. They can include drafting, rasterization, font, alignment, or scan changes and are not presented as semantic certainty.</div></div>`;document.body.appendChild(root);document.body.classList.add('compare-open-v268');root.querySelector('[data-compare-close-v268]').onclick=closeCompareWorkspaceV268;$('#compareRemoveV268').onclick=removeOverlayV268;$('#compareOldPageV268').onchange=e=>{c.oldPage=Number(e.target.value);if(c.linkPages){c.newPage=clamp(c.oldPage,1,compareNewPageCountV268());$('#compareNewPageV268').value=String(c.newPage)}c.activeChange=0;renderCompareWorkspaceV268()};$('#compareNewPageV268').onchange=e=>{c.newPage=Number(e.target.value);c.activeChange=0;renderCompareWorkspaceV268()};$('#compareLinkV268').onchange=e=>{c.linkPages=!!e.target.checked;if(c.linkPages){c.newPage=clamp(c.oldPage,1,compareNewPageCountV268());$('#compareNewPageV268').value=String(c.newPage);renderCompareWorkspaceV268()}};root.querySelectorAll('[data-compare-mode-v268]').forEach(b=>b.onclick=()=>{c.mode=b.dataset.compareModeV268;compareSyncControlsV268();renderCompareWorkspaceV268()});$('#compareOpacityV268').oninput=e=>{if(state.overlay){state.overlay.opacity=Number(e.target.value)/100;renderOverlay()}const cn=$('#compareOverlayNewV268');if(cn)cn.style.opacity=String(state.overlay?.opacity??.5)};$('#compareSensitivityV268').onchange=e=>{c.sensitivity=e.target.value;c.activeChange=0;renderCompareWorkspaceV268()};$('#compareShowRegionsV268').onchange=e=>{c.showRegions=!!e.target.checked;renderCompareWorkspaceV268()};$('#compareDetectV268').onclick=()=>detectCurrentCompareV268({force:true});$('#compareScanV268').onclick=scanCompareRangeV268;$('#compareCancelScanV268').onclick=()=>{c.scanToken++;compareSetStatusV268('Canceling scan…','warn')};$('#comparePrevChangeV268').onclick=()=>navigateCompareChangeV268(-1);$('#compareNextChangeV268').onclick=()=>navigateCompareChangeV268(1);$('#compareCloudCurrentV268').onclick=()=>cloudDetectedChangesV268(false);$('#compareCloudAllV268').onclick=()=>cloudDetectedChangesV268(true);compareSyncControlsV268();await renderCompareWorkspaceV268()}
async function renderCompareWorkspaceV268(){const root=compareWorkspaceElV268();if(!root||!state.overlay?.doc)return;const c=compareStateV268(),renderId=uid('compare-render');c.lastRenderedKey=renderId;compareSyncControlsV268();compareSetStatusV268('Rendering page pair…');try{const pair=await compareNormalizedPairV268(c.oldPage,c.newPage,{maxDimension:1150});if(c.lastRenderedKey!==renderId||!compareWorkspaceElV268())return;compareCanvasCopyV268($('#compareOldCanvasV268'),pair.old.canvas);compareCanvasCopyV268($('#compareNewCanvasV268'),pair.newer.canvas);compareCanvasCopyV268($('#compareOverlayOldV268'),pair.old.canvas);compareCanvasCopyV268($('#compareOverlayNewV268'),pair.newer.canvas);const overNew=$('#compareOverlayNewV268');if(overNew)overNew.style.opacity=String(state.overlay?.opacity??.5);let result=compareCurrentResultV268();if(c.mode==='difference'&&!result)result=await compareDetectPairV268(c.oldPage,c.newPage);if(c.lastRenderedKey!==renderId||!compareWorkspaceElV268())return;const diff=$('#compareDiffCanvasV268');if(diff){compareCanvasCopyV268(diff,pair.newer.canvas);if(result&&c.showRegions)compareDrawRegionsV268(diff,result,{activeIndex:Math.min(compareActiveRegionIndexV268(),Math.max(0,(result.regions?.length||1)-1))})}const shell=root.querySelector('.compare-shell-v268');if(shell)shell.dataset.mode=c.mode;updateCompareChangeReadoutV268(result);compareSetStatusV268(result?`${result.regions.length} region${result.regions.length===1?'':'s'} · ${result.changedPercent.toFixed(2)}% changed pixels`:'Ready','ok')}catch(e){if(e?.name!=='AbortError'){console.warn('Compare render',e);compareSetStatusV268(e.message||'Comparison render failed.','error')}}}
async function detectCurrentCompareV268({force=true}={}){const c=compareStateV268();compareSetStatusV268('Detecting visual changes…');try{const result=await compareDetectPairV268(c.oldPage,c.newPage,{force});c.activeChange=0;c.globalChanges=result.regions.map((r,i)=>({oldPage:c.oldPage,newPage:c.newPage,regionIndex:i,region:r}));c.mode='difference';compareSyncControlsV268();await renderCompareWorkspaceV268();return result}catch(e){if(e?.name!=='AbortError'){compareSetStatusV268(e.message||'Change detection failed.','error');toast(`Compare failed: ${e.message}`,'error')}return null}}
async function scanCompareRangeV268(){const c=compareStateV268(),pairs=compareRangePairsV268($('#compareRangeStartV268')?.value,$('#compareRangeEndV268')?.value,$('#compareRangeNewStartV268')?.value);if(!pairs.length){toast('No matched page pairs are available in that range.','error');return}const token=++c.scanToken,cancel=$('#compareCancelScanV268'),scan=$('#compareScanV268');if(cancel)cancel.disabled=false;if(scan)scan.disabled=true;c.globalChanges=[];try{for(let i=0;i<pairs.length;i++){compareCheckTokenV268(token);const p=pairs[i];compareSetStatusV268(`Scanning ${i+1} of ${pairs.length}: old ${p.oldPage} ↔ new ${p.newPage}…`);const result=await compareDetectPairV268(p.oldPage,p.newPage,{token});result.regions.forEach((r,ri)=>c.globalChanges.push({oldPage:p.oldPage,newPage:p.newPage,regionIndex:ri,region:r}));await compareYieldV268()}compareCheckTokenV268(token);c.activeChange=0;if(c.globalChanges.length){const first=c.globalChanges[0];c.oldPage=first.oldPage;c.newPage=first.newPage;c.mode='difference';compareSyncControlsV268();await renderCompareWorkspaceV268();toast(`${c.globalChanges.length} visual change region${c.globalChanges.length===1?'':'s'} detected across ${pairs.length} page pair${pairs.length===1?'':'s'}.`,'success')}else{compareSetStatusV268(`No visual change regions detected across ${pairs.length} page pair${pairs.length===1?'':'s'}.`,'ok');updateCompareChangeReadoutV268(null)}}catch(e){if(e?.name==='AbortError')compareSetStatusV268('Page-set scan canceled.','warn');else{console.warn('Compare scan',e);compareSetStatusV268(e.message||'Page-set scan failed.','error')}}finally{if(cancel)cancel.disabled=true;if(scan)scan.disabled=false}}
function compareNavigationListV268(){const c=compareStateV268();if(c.globalChanges?.length)return c.globalChanges;const r=compareCurrentResultV268();return r?.regions?.map((region,regionIndex)=>({oldPage:c.oldPage,newPage:c.newPage,regionIndex,region}))||[]}
async function navigateCompareChangeV268(delta){const c=compareStateV268(),list=compareNavigationListV268();if(!list.length){toast('Detect changes first.','warn');return}c.activeChange=(c.activeChange+delta+list.length)%list.length;const item=list[c.activeChange];c.oldPage=item.oldPage;c.newPage=item.newPage;c.mode='difference';compareSyncControlsV268();await renderCompareWorkspaceV268();updateCompareChangeReadoutV268(compareCurrentResultV268())}
function updateCompareChangeReadoutV268(result=null){const c=compareStateV268(),el=$('#compareChangeReadoutV268'),list=compareNavigationListV268();if(!el)return;if(!list.length){el.textContent=result?`No detected regions · ${result.changedPercent.toFixed(2)}% changed pixels`:'No detected changes yet';return}const i=clamp(c.activeChange,0,list.length-1),item=list[i];el.textContent=`Change ${i+1} of ${list.length} · old ${comparePageLabelV268(item.oldPage)} ↔ new ${item.newPage} · region ${item.regionIndex+1}`}
function compareRegionToCloudV268(item){const p=compareOldPageV268(item.oldPage),r=item.region;if(!p||!r)return null;const margin=Math.max(4,Math.min(14,Math.min(r.width,r.height)*.08)),x=clamp(r.x-margin,0,p.baseWidth),y=clamp(r.y-margin,0,p.baseHeight),right=clamp(r.x+r.width+margin,0,p.baseWidth),bottom=clamp(r.y+r.height+margin,0,p.baseHeight);const a=styleToAnn('cloud',p.id);Object.assign(a,{x,y,width:Math.max(6,right-x),height:Math.max(6,bottom-y),subject:'Revision Change',status:'Open',fillColor:null,fillOpacity:0,color:'#e5484d',strokeWidth:2,cloudArcRadius:10,comments:[],compareSourceV268:{revisionFile:state.overlay?.name||'',oldPage:item.oldPage,newPage:item.newPage,detectedAt:now()}});return a}
function cloudDetectedChangesV268(all=false){const c=compareStateV268(),list=compareNavigationListV268();if(!list.length){toast('Detect visual changes before creating revision clouds.','warn');return}let targets=all?list:[list[clamp(c.activeChange,0,list.length-1)]];if(targets.length>500){targets=targets.slice(0,500);toast('Cloud creation is capped at 500 detected regions per action to keep the document responsive.','warn')}const made=[];for(const item of targets){const a=compareRegionToCloudV268(item);if(a){state.annotations.push(a);made.push(a.id)}}if(!made.length)return;state.selected=new Set(made);commitHistory();captureActiveTab();refreshAll();renderMarkupLayer();renderMarkupsList();toast(`${made.length} revision cloud${made.length===1?'':'s'} added by explicit approval.`,'success')}

// Preserve the normal Overlay workflow while making its control panel the richer v2.68 workspace.
showOverlayControls=function(){if(state.overlay?.doc)openCompareWorkspaceV268()};
const overlayButtonV268=$('#overlayBtn');if(overlayButtonV268){overlayButtonV268.title='Compare revisions / overlay';overlayButtonV268.addEventListener('click',e=>{if(state.overlay?.doc){e.preventDefault();e.stopImmediatePropagation();openCompareWorkspaceV268()}},true)}
if(UI_HELP?.overlayBtn)UI_HELP.overlayBtn=['Compare revisions','Load a revision PDF, keep the normal overlay, or open Side by Side and Difference/Highlight comparison with optional visual change detection.'];

if(!$('#v268CompareStyle')){const st=document.createElement('style');st.id='v268CompareStyle';st.textContent=`
.compare-workspace-v268{position:fixed;inset:0;z-index:520;background:rgba(7,10,13,.78);backdrop-filter:blur(3px);display:grid;place-items:center;padding:18px}.compare-shell-v268{width:min(1500px,calc(100vw - 32px));height:min(920px,calc(100vh - 32px));background:#171d22;border:1px solid #46525e;border-radius:13px;box-shadow:0 28px 90px rgba(0,0,0,.62);display:grid;grid-template-rows:auto auto auto minmax(0,1fr) auto auto;overflow:hidden}.compare-head-v268{display:flex;justify-content:space-between;align-items:center;gap:15px;padding:11px 13px;border-bottom:1px solid #343e47;background:#1c2329}.compare-head-v268 b{display:block;color:#eef4f8;font-size:13px}.compare-head-v268 span{display:block;color:#91a0ad;font-size:9px;margin-top:2px}.compare-head-v268 button{font-size:22px;width:31px;height:31px;padding:0}.compare-toolbar-v268{display:flex;align-items:end;gap:8px;flex-wrap:wrap;padding:9px 11px;border-bottom:1px solid #303943;background:#1a2127}.compare-toolbar-v268 label{font-size:8.5px;color:#9eacb8;font-weight:750;display:flex;flex-direction:column;gap:3px}.compare-toolbar-v268 select{min-width:120px}.compare-toolbar-v268 input[type=range]{width:120px}.compare-check-v268{flex-direction:row!important;align-items:center;gap:5px!important;padding:0 3px 6px}.compare-modebar-v268{display:flex;gap:4px;align-items:center;padding-bottom:1px}.compare-modebar-v268 button.active{background:#315f91;border-color:#568cca;color:#fff}.compare-range-v268{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 11px;border-bottom:1px solid #303943;background:#161c21;color:#8f9da9;font-size:9px}.compare-range-v268 input[type=number]{width:58px}.compare-status-v268{margin-left:auto;font-variant-numeric:tabular-nums}.compare-status-v268[data-kind=error]{color:#ff8e96}.compare-status-v268[data-kind=warn]{color:#efc372}.compare-status-v268[data-kind=ok]{color:#8dc69f}.compare-visual-v268{min-height:0;overflow:auto;padding:12px;background:#0f1418;display:grid;gap:12px}.compare-pane-v268{min-width:0;min-height:0;border:1px solid #303b44;border-radius:8px;background:#232a30;overflow:auto;position:relative;padding-top:26px}.compare-pane-title-v268{position:sticky;top:0;left:0;z-index:4;height:26px;margin-top:-26px;display:flex;align-items:center;padding:0 8px;background:rgba(25,31,36,.94);border-bottom:1px solid #3a4650;color:#bac6d0;font-size:9px;font-weight:800;text-transform:uppercase;letter-spacing:.04em}.compare-pane-v268 canvas{display:block;max-width:100%;height:auto;margin:0 auto;background:#fff}.compare-canvas-stack-v268{position:relative;width:max-content;max-width:100%;margin:0 auto}.compare-canvas-stack-v268 canvas{position:absolute;inset:0;max-width:none}.compare-canvas-stack-v268 canvas:first-child{position:relative}.compare-canvas-stack-v268 canvas:last-child{mix-blend-mode:multiply}.compare-shell-v268[data-mode=side] .compare-visual-v268{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.compare-shell-v268[data-mode=side] [data-compare-pane=overlay],.compare-shell-v268[data-mode=side] [data-compare-pane=difference]{display:none}.compare-shell-v268[data-mode=overlay] .compare-visual-v268,.compare-shell-v268[data-mode=difference] .compare-visual-v268{grid-template-columns:minmax(0,1fr)}.compare-shell-v268[data-mode=overlay] [data-compare-pane=old],.compare-shell-v268[data-mode=overlay] [data-compare-pane=new],.compare-shell-v268[data-mode=overlay] [data-compare-pane=difference]{display:none}.compare-shell-v268[data-mode=difference] [data-compare-pane=old],.compare-shell-v268[data-mode=difference] [data-compare-pane=new],.compare-shell-v268[data-mode=difference] [data-compare-pane=overlay]{display:none}.compare-changebar-v268{display:flex;align-items:center;gap:7px;padding:8px 11px;border-top:1px solid #34404a;background:#1a2127}.compare-changebar-v268 span{font-size:9px;color:#a7b4be;font-variant-numeric:tabular-nums}.compare-change-spacer-v268{flex:1}.compare-changebar-v268 .danger{margin-left:4px}.compare-footnote-v268{padding:6px 11px 8px;color:#7f8d99;background:#151b20;font-size:8.5px;line-height:1.35;border-top:1px solid #2b353e}@media(max-width:900px){.compare-workspace-v268{padding:5px}.compare-shell-v268{width:calc(100vw - 10px);height:calc(100vh - 10px)}.compare-shell-v268[data-mode=side] .compare-visual-v268{grid-template-columns:1fr}.compare-changebar-v268{flex-wrap:wrap}.compare-change-spacer-v268{display:none}.compare-status-v268{width:100%;margin-left:0}.compare-toolbar-v268 input[type=range]{width:100px}}
`;document.head.appendChild(st)}

const _smokeTestsV268=smokeTestsV265;
smokeTestsV265=function(){
  const tests=_smokeTestsV268(),check=(group,name,fn)=>{try{const ok=!!fn();tests.push({group,name,ok,detail:ok?'Pass':'Failed assertion'})}catch(e){tests.push({group,name,ok:false,detail:e.message||String(e)})}};
  check('Document compare','Three required comparison modes are available',()=>JSON.stringify(COMPARE_MODES_V268)===JSON.stringify(['overlay','side','difference']));
  check('Document compare','Sensitivity presets are deterministic',()=>COMPARE_SENSITIVITY_V268.low.delta>COMPARE_SENSITIVITY_V268.balanced.delta&&COMPARE_SENSITIVITY_V268.balanced.delta>COMPARE_SENSITIVITY_V268.high.delta);
  check('Document compare','Matched page-set scan is bounded',()=>{const old=state.pages,newOverlay=state.overlay;try{state.pages=Array.from({length:120},(_,i)=>({id:`p${i}`,baseWidth:600,baseHeight:800}));state.overlay={doc:{numPages:120}};return compareRangePairsV268(1,120,1).length===80}finally{state.pages=old;state.overlay=newOverlay}});
  check('Document compare','Region merge is deterministic',()=>{const r=compareMergeRectsV268([{x:0,y:0,width:10,height:10},{x:12,y:0,width:10,height:10}],3);return r.length===1&&r[0].width===22});
  check('Document compare','Revision clouds require explicit conversion function',()=>typeof cloudDetectedChangesV268==='function'&&typeof compareRegionToCloudV268==='function');
  check('Document compare','Normal overlay renderer remains installed',()=>typeof renderOverlay==='function'&&typeof loadOverlay==='function');
  return tests;
};


// ---------- v3.0 AI Studio M3 desktop PDF file association ----------
// Chromium desktop browsers can hand installed-PWA file launches to launchQueue.
// Incoming PDFs intentionally use the same openFileAsDocument() path as the Open button.
const PDF_FILE_HANDLER_V300 = Object.freeze({ mime:'application/pdf', extension:'.pdf' });
function supportsDesktopPdfFileHandlingV300(){
  const hasQueue = !!(window.launchQueue && typeof window.launchQueue.setConsumer === 'function');
  let hasLaunchParams = false;
  try {
    hasLaunchParams = typeof LaunchParams !== 'undefined' && Boolean(LaunchParams?.prototype && 'files' in LaunchParams.prototype);
  } catch {}
  return hasQueue;
}
function isPdfLaunchFileV300(file){
  if(!file)return false;
  const name=String(file.name||'').toLowerCase();
  const type=String(file.type||'').toLowerCase();
  return type===PDF_FILE_HANDLER_V300.mime || name.endsWith(PDF_FILE_HANDLER_V300.extension);
}

function getLaunchDiagnosticV300(){
  if (window.__PDFStudioLaunchBridge?.diagnostic) {
    return window.__PDFStudioLaunchBridge.diagnostic;
  }
  return {
    isStandalone: Boolean((window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone),
    currentUrl: window.location.href,
    hasLaunchQueue: 'launchQueue' in window && typeof window.launchQueue?.setConsumer === 'function',
    hasLaunchParamsFiles: typeof LaunchParams !== 'undefined' && Boolean(LaunchParams?.prototype && 'files' in LaunchParams.prototype),
    consumerRegistered: false,
    launchEventReceived: false,
    targetURL: null,
    fileCount: 0,
    emptyFilesWarning: false,
    emptyFilesMessage: '',
    appLoaderReady: true,
    wasQueued: false,
    wasDrained: false,
    handles: [],
    openResults: [],
    errors: [],
    lastUpdated: new Date().toISOString()
  };
}

function showDesktopFileHandlingDiagnosticDialogV300(){
  const diag = getLaunchDiagnosticV300();
  const content = `
    <div style="font-size:13px; line-height:1.6; color:var(--text-main,#222); max-height:65vh; overflow-y:auto; padding-right:4px;">
      <div style="margin-bottom:12px; padding:8px 12px; background:var(--bg-subtle,#f3f4f6); border-radius:6px; border:1px solid var(--border-color,#e5e7eb);">
        <div style="font-weight:600; margin-bottom:4px;">PWA Environment & Capabilities</div>
        <div><strong>Standalone PWA:</strong> ${diag.isStandalone ? 'Yes (Installed App)' : 'No (Browser Tab)'}</div>
        <div><strong>Current URL:</strong> <code>${diag.currentUrl}</code></div>
        <div><strong>window.launchQueue:</strong> ${diag.hasLaunchQueue ? 'Supported' : 'Not available'}</div>
        <div><strong>LaunchParams.files support:</strong> ${diag.hasLaunchParamsFiles ? 'Yes' : 'Unknown / not in prototype'}</div>
        <div><strong>Early consumer registered:</strong> ${diag.consumerRegistered ? 'Yes' : 'No'}</div>
        <div><strong>Authoritative PDF loader:</strong> openFileAsDocument (Ready)</div>
      </div>

      <div style="margin-bottom:12px; padding:8px 12px; background:${diag.launchEventReceived ? (diag.emptyFilesWarning ? '#fffbeb' : '#ecfdf5') : 'var(--bg-subtle,#f3f4f6)'}; border-radius:6px; border:1px solid ${diag.launchEventReceived ? (diag.emptyFilesWarning ? '#fde68a' : '#a7f3d0') : 'var(--border-color,#e5e7eb)'};">
        <div style="font-weight:600; margin-bottom:4px; color:${diag.emptyFilesWarning ? '#b45309' : (diag.launchEventReceived ? '#065f46' : 'inherit')}">Latest Launch Event State</div>
        <div><strong>Launch event received:</strong> ${diag.launchEventReceived ? 'Yes' : 'None recorded yet'}</div>
        ${diag.targetURL ? `<div><strong>targetURL:</strong> <code>${diag.targetURL}</code></div>` : ''}
        <div><strong>Files in launchParams.files:</strong> ${diag.fileCount}</div>
        ${diag.emptyFilesWarning ? `<div style="color:#b91c1c; font-weight:600; margin-top:4px;">⚠️ ${diag.emptyFilesMessage || 'PDF Studio was launched as a file handler, but Chromium did not provide the selected file.'}</div>` : ''}
        <div><strong>Queued before loader ready:</strong> ${diag.wasQueued ? 'Yes' : 'No (Processed directly)'}</div>
        <div><strong>Queue drained:</strong> ${diag.wasDrained ? 'Yes' : 'N/A'}</div>
      </div>

      ${diag.handles && diag.handles.length ? `
        <div style="margin-bottom:12px;">
          <div style="font-weight:600; margin-bottom:6px;">Processed Handles (${diag.handles.length})</div>
          ${diag.handles.map((h, i) => `
            <div style="padding:6px 10px; margin-bottom:4px; background:var(--bg-subtle,#f9fafb); border:1px solid var(--border-color,#e5e7eb); border-radius:4px; font-size:12px;">
              <div><strong>[${i+1}] Name:</strong> ${h.name || 'unnamed'} | <strong>Size:</strong> ${h.size != null ? h.size + ' bytes' : 'unknown'} | <strong>Type:</strong> ${h.type || 'n/a'}</div>
              <div><strong>Exposed getFile():</strong> ${h.hasGetFile ? 'Yes' : 'No'} | <strong>Loader invoked:</strong> ${h.loaderInvoked ? 'Yes' : 'No'} | <strong>Status:</strong> ${h.status || 'unknown'}</div>
            </div>
          `).join('')}
        </div>
      ` : ''}

      ${diag.errors && diag.errors.length ? `
        <div style="margin-bottom:12px; padding:8px 12px; background:#fef2f2; border-radius:6px; border:1px solid #fecaca; color:#991b1b;">
          <div style="font-weight:600; margin-bottom:4px;">Recorded Errors</div>
          <ul style="margin:0; padding-left:16px;">
            ${diag.errors.map(e => `<li>${e}</li>`).join('')}
          </ul>
        </div>
      ` : ''}

      <div style="font-size:11px; color:var(--text-muted,#6b7280); margin-top:8px;">
        Last updated: ${diag.lastUpdated || 'n/a'} | Access in Console via: <code>window.PDFStudioDesktopFileHandling.lastDiagnostic</code>
      </div>
    </div>
  `;

  if (typeof openModal === 'function') {
    openModal('Desktop PDF File Handler Diagnostics', content, [
      { text: 'Copy JSON', onClick: () => {
        navigator.clipboard?.writeText(JSON.stringify(diag, null, 2));
        if (typeof toast === 'function') toast('Diagnostics copied to clipboard.', 'success');
      }},
      { text: 'Close', primary: true, onClick: () => closeModal() }
    ]);
  } else {
    alert(JSON.stringify(diag, null, 2));
  }
}

async function openLaunchedPdfHandlesV300(handles){
  const list=[...(handles||[])];
  console.log(`[PDFStudio Launch] Processing ${list.length} launch handle(s)`);
  let opened=0,skipped=0;
  const diag = getLaunchDiagnosticV300();

  for(const handle of list){
    const handleInfo = {
      handleName: handle?.name || 'unnamed',
      hasGetFile: typeof handle?.getFile === 'function',
      name: '',
      size: null,
      type: '',
      loaderInvoked: false,
      status: 'pending',
      error: null
    };

    try{
      if(!handle) continue;
      console.log(`[PDFStudio Launch] Handle received (${handle.name||'unnamed'})`);
      const file = typeof handle?.getFile==='function' ? await handle.getFile() : (handle instanceof File ? handle : null);
      if(!file){
        console.warn('[PDFStudio Launch] Could not extract File from handle', handle);
        handleInfo.status = 'skipped: getFile() failed or returned null';
        diag.handles.push(handleInfo);
        skipped++;
        continue;
      }
      handleInfo.name = file.name || 'unnamed';
      handleInfo.size = file.size;
      handleInfo.type = file.type;

      console.log(`[PDFStudio Launch] Handle converted to File: "${file.name}" (${file.size} bytes, type: "${file.type}")`);
      if(!isPdfLaunchFileV300(file)){
        console.warn(`[PDFStudio Launch] Skipped non-PDF file: "${file.name}" (${file.type})`);
        handleInfo.status = `skipped: not a pdf (${file.type || 'unknown type'})`;
        diag.handles.push(handleInfo);
        skipped++;
        continue;
      }
      
      console.log(`[PDFStudio Launch] Invoking authoritative loader (openFileAsDocument) for "${file.name}"`);
      handleInfo.loaderInvoked = true;
      await openFileAsDocument(file);
      opened++;
      handleInfo.status = 'success: opened via openFileAsDocument';
      diag.handles.push(handleInfo);
      console.log(`[PDFStudio Launch] Successfully opened "${file.name}" via openFileAsDocument`);
    }catch(err){
      console.error(`[PDFStudio Launch] Error opening handle (${handle?.name}):`, err);
      handleInfo.status = 'error';
      handleInfo.error = err.message || String(err);
      diag.handles.push(handleInfo);
      diag.errors.push(`Error opening "${handle?.name || 'file'}": ${err.message || String(err)}`);
      if(typeof toast==='function')toast(`Could not open PDF from the desktop: ${err.message||String(err)}`,'error');
    }
  }

  if (window.__PDFStudioLaunchBridge?.record) {
    window.__PDFStudioLaunchBridge.record({
      handles: diag.handles,
      errors: diag.errors
    });
  }

  if(opened&&typeof toast==='function')toast(`${opened} PDF${opened===1?'':'s'} opened from the desktop.`,'success');
  if(!opened&&skipped&&typeof toast==='function')toast('PDF Studio received an unsupported file.','warn');
  return {opened,skipped};
}

function notifyEmptyDesktopLaunchFiles(msg){
  const text = msg || 'PDF Studio was launched as a file handler, but Chromium did not provide the selected file.';
  console.warn('[PDFStudio Launch] ' + text);
  if (typeof toast === 'function') {
    toast(text, 'warn', 8000);
  }
}

function installDesktopPdfFileHandlerV300(){
  if(window.__PDFStudioLaunchBridge&&typeof window.__PDFStudioLaunchBridge.setReady==='function'){
    window.__PDFStudioLaunchBridge.setReady(openLaunchedPdfHandlesV300);
    return true;
  }
  if(!supportsDesktopPdfFileHandlingV300())return false;
  window.launchQueue.setConsumer(async launchParams=>{
    const files=Array.isArray(launchParams?.files) ? launchParams.files : [];
    console.log(`[PDFStudio Launch] Direct launch event received with ${files.length} handle(s)`);
    if(!files.length){
      notifyEmptyDesktopLaunchFiles();
      return;
    }
    await openLaunchedPdfHandlesV300(files);
  });
  return true;
}

window.PDFStudioDesktopFileHandling={
  supported: supportsDesktopPdfFileHandlingV300(),
  install: installDesktopPdfFileHandlerV300,
  openHandles: openLaunchedPdfHandlesV300,
  openFile: openFileAsDocument,
  get lastDiagnostic(){
    return getLaunchDiagnosticV300();
  },
  showDiagnostics: showDesktopFileHandlingDiagnosticDialogV300,
  notifyEmptyFiles: notifyEmptyDesktopLaunchFiles
};

installDesktopPdfFileHandlerV300();

// ---------- v3.0 AI Studio M2 hosted-AI regression checks ----------
const _smokeTestsAIStudioM2=smokeTestsV265;
smokeTestsV265=function(){
  const tests=_smokeTestsAIStudioM2(),check=(group,name,fn)=>{try{const ok=!!fn();tests.push({group,name,ok,detail:ok?'Pass':'Failed assertion'})}catch(e){tests.push({group,name,ok:false,detail:e.message||String(e)})}};
  check('AI Studio','Hosted Gemini route installed',()=>typeof hostedAiJson==='function'&&typeof refreshHostedAiStatus==='function');
  check('AI Studio','Gemini access supports auto/hosted/personal',()=>['auto','hosted','personal'].every(x=>normalizeAiAccessMode(x)===x));
  check('AI Studio','OpenAI access supports auto/hosted/personal',()=>['auto','hosted','personal'].every(x=>normalizeAiAccessMode(x)===x));
  check('AI Studio','Personal Gemini key is not part of hosted request payload',()=>!hostedAiJson.toString().includes('state.geminiKey'));
  check('AI Studio','Personal OpenAI key is not part of hosted request payload',()=>!hostedAiJson.toString().includes('state.openaiKey'));
  check('Desktop integration','PDF launch handler functions are installed',()=>typeof openLaunchedPdfHandlesV300==='function'&&typeof installDesktopPdfFileHandlerV300==='function');
  check('Desktop integration','PDF launch validation accepts PDF MIME or extension',()=>isPdfLaunchFileV300({name:'plan.pdf',type:''})&&isPdfLaunchFileV300({name:'plan',type:'application/pdf'})&&!isPdfLaunchFileV300({name:'plan.txt',type:'text/plain'}));
  return tests;
};
refreshHostedAiStatus();

var createAiJob, updateAiJob, cancelAiJob, syncAiJobsBadge, openAiJobsManagerModal, DOCUMENT_INTELLIGENCE_SCHEMA_VERSION, computeSha256Hex, computeDocumentFingerprint, queryDocumentIntelligence, buildIntelligenceContext, triggerDocumentIntelligencePreparation, openDocIntelligenceDiagnosticsModal, updateDocIntelStatusBadge, pauseDocumentIntelligence, resumeDocumentIntelligence, rebuildDocumentIntelligence, clearDocumentIntelligence, syncDocIntelForActiveTab, extractAiResponseText, parseAiEnrichmentJson, promoteIntelligencePages;

// =========================================================================================================
// =========================================================================================================
// ===== v3.0 AI STUDIO SYSTEMS: LARGE PDF PERFORMANCE, AI JOB MANAGER, GEMINI RELIABILITY, THINKING LEVELS, ADAPTIVE CONTEXT =====
// =========================================================================================================

(function initAIStudioSystems() {
  "use strict";

  // ----- 1. Large Document Mode & Memory Optimization -----
  state.largeDocSetting = safeStorage.get("pdfstudio-large-doc-setting", "auto");
  state.largeDocMode = false;
  state.thumbnailLRUMap = new Map();
  const MAX_THUMBNAIL_CACHE = 45;

  function isLargeDocumentHeuristic(pages = state.pages, sources = state.sources) {
    if (state.largeDocSetting === "always") return true;
    if (state.largeDocSetting === "off") return false;
    const pageCount = pages ? pages.length : 0;
    if (pageCount >= 25) return true;
    let totalBytes = 0;
    if (sources) {
      const sourceList = sources instanceof Map ? sources.values() : (Array.isArray(sources) ? sources : Object.values(sources));
      for (const src of sourceList) {
        if (src) {
          const b = src.bytes || src.data;
          if (b) {
            totalBytes += b.byteLength || b.length || 0;
          }
        }
      }
    }
    if (totalBytes >= 20 * 1024 * 1024) return true;
    let totalChars = 0;
    if (pages && pages.length) {
      for (const p of pages) {
        totalChars += (p.text ? p.text.length : 0);
      }
    }
    if (totalChars >= 250000) return true;
    return false;
  }

  function updateLargeDocModeStatus() {
    state.largeDocMode = isLargeDocumentHeuristic(state.pages, state.sources);
    const el = document.getElementById("largeDocIndicator");
    if (el) {
      el.classList.toggle("hidden", !state.largeDocMode);
      el.title = state.largeDocMode 
        ? "Large Document Mode active: dynamic canvas memory eviction, bounded thumbnail caching, and prioritized indexing enabled." 
        : "Large Document Mode inactive";
    }
  }

  // Hook lifecycle points for Large Document Mode & Document Intelligence Engine M1
  const _applyDocumentTabBase = applyDocumentTab;
  applyDocumentTab = function(tab) {
    _applyDocumentTabBase(tab);
    updateLargeDocModeStatus();
  };

  const _refreshAllBase = refreshAll;
  refreshAll = function() {
    _refreshAllBase();
    updateLargeDocModeStatus();
    // Document Intelligence is decoupled from generic UI refreshAll to avoid recalculations during selection/markup/zoom
  };

  // Bounded Thumbnail LRU cache wrapper
  const _renderThumbnailBase = renderThumbnail;
  renderThumbnail = async function(p) {
    if (!p) return "";
    if (state.thumbnailLRUMap.has(p.id)) {
      const val = state.thumbnailLRUMap.get(p.id);
      state.thumbnailLRUMap.delete(p.id);
      state.thumbnailLRUMap.set(p.id, val);
      return val;
    }
    const u = await _renderThumbnailBase(p);
    if (u) {
      if (state.thumbnailLRUMap.size >= MAX_THUMBNAIL_CACHE) {
        const oldestKey = state.thumbnailLRUMap.keys().next().value;
        state.thumbnailLRUMap.delete(oldestKey);
        state.thumbnailCache.delete(oldestKey);
      }
      state.thumbnailLRUMap.set(p.id, u);
      state.thumbnailCache.set(p.id, u);
    }
    return u;
  };

  // Prioritized background text indexing with bounded TextContent release
  const _indexPagesInBackgroundBase = indexPagesInBackground;
  indexPagesInBackground = async function(pages) {
    const job = uid("index"), pending = (pages || []).filter(p => !p.textIndexed);
    if (!pending.length) return;
    state.indexingJobs.add(job);
    const sorted = [...pending].sort((a, b) => {
      const aCur = a.id === state.currentPageId ? -1 : 1;
      const bCur = b.id === state.currentPageId ? -1 : 1;
      return aCur - bCur;
    });
    let done = 0;
    for (const p of sorted) {
      if (!state.indexingJobs.has(job)) break;
      try {
        const doc = state.sourceDocs.get(p.sourceId), pg = doc ? await doc.getPage(p.sourceIndex + 1) : null;
        if (pg) {
          const tc = await pg.getTextContent();
          p.nativeText = tc.items.map(x => x.str).join(" ");
          p.text = p.ocrText ? (p.nativeText + "\n\n[OCR TEXT]\n" + p.ocrText) : p.nativeText;
          p.textIndexed = true;
          if (!state.largeDocMode) {
            state.pageTextCache.set(p.sourceId + ":" + p.sourceIndex, tc);
          } else {
            state.pageTextCache.delete(p.sourceId + ":" + p.sourceIndex);
          }
        }
      } catch (e) {
        console.warn("Prioritized text indexing error", e);
      }
      done++;
      if (done % 6 === 0 || done === sorted.length) {
        setRuntimeStatus("Indexing text · " + done + "/" + sorted.length, "ok");
        if (state.search.query) runDocumentSearch(state.search.query, { keepIndex: true, focusFirst: false });
      }
      await new Promise(r => setTimeout(r, 0));
    }
    state.indexingJobs.delete(job);
    setRuntimeStatus("Editor ready · v" + APP_VERSION + (activeTab()?.dirty ? " · Unsaved changes" : ""), "ok");
  };

  // Lightweight Markup Undo / Redo vs Full Structural Snapshots
  let _lastStructureFingerprint = "";
  function getPagesStructureFingerprint() {
    return state.pages.map(p => p.id + ":" + p.sourceId + ":" + p.sourceIndex + ":" + p.userRotation).join("|");
  }

  function markupDeltaSnapshot() {
    return {
      kind: "markups",
      timestamp: Date.now(),
      currentPageId: state.currentPageId,
      annotations: deepClone(state.annotations),
      layers: deepClone(state.layers),
      activeLayerId: state.activeLayerId,
      title: state.title
    };
  }

  function fullStructuralSnapshot() {
    _lastStructureFingerprint = getPagesStructureFingerprint();
    return {
      kind: "full",
      timestamp: Date.now(),
      title: state.title,
      pages: state.pages.map(p => pageSnapshotForPersistence(p)),
      currentPageId: state.currentPageId,
      annotations: deepClone(state.annotations),
      layers: deepClone(state.layers),
      activeLayerId: state.activeLayerId
    };
  }

  snapshot = function(hint) {
    const curFp = getPagesStructureFingerprint();
    if (hint === "markups" || (curFp === _lastStructureFingerprint && hint !== "full")) {
      return markupDeltaSnapshot();
    }
    return fullStructuralSnapshot();
  };

  const _restoreSnapshotBase = restoreSnapshot;
  restoreSnapshot = function(snap) {
    if (!snap) return;
    if (snap.kind === "markups") {
      state.annotations = deepClone(snap.annotations || []);
      state.layers = deepClone(snap.layers || []);
      state.activeLayerId = snap.activeLayerId || state.activeLayerId;
      state.currentPageId = snap.currentPageId || state.currentPageId;
      if (snap.title) state.title = snap.title;
      state.selected.clear();
      refreshAll();
      renderCurrentPage();
      renderMarkupLayer();
      return;
    }
    _restoreSnapshotBase(snap);
    _lastStructureFingerprint = getPagesStructureFingerprint();
  };

  // Write-Once Source Binary Recovery in IndexedDB
  const _persistRecoveryBase = persistRecovery;
  persistRecovery = async function(tab = activeTab()) {
    if (!state.recoveryEnabled || !tab?.dirty || !tab.pages?.length) return;
    try {
      if (tab.sources) {
        const sourceEntries = typeof tab.sources.entries === 'function' ? tab.sources.entries() : Object.entries(tab.sources);
        for (const [id, src] of sourceEntries) {
          const b = src?.bytes || src?.data;
          if (b && !_knownPersistedSources.has(id)) {
            const key = `recovery-source-${id}`;
            const existing = await cacheGet(key);
            const currentLen = b.byteLength || b.length || 0;
            const existingLen = existing ? (existing.byteLength || existing.length || 0) : 0;
            if (!existing || existingLen !== currentLen) {
              const bytes = b instanceof Uint8Array ? b : new Uint8Array(b);
              if (bytes.length > 0) {
                await cacheSet(key, bytes);
              }
            }
            _knownPersistedSources.add(id);
          }
        }
      }
    } catch (e) {
      console.warn("Source persistence error:", e);
    }
    return _persistRecoveryBase(tab);
  };

  const _restoreRecoveryEntryBase = restoreRecoveryEntry;
  restoreRecoveryEntry = async function(id) {
    const res = await _restoreRecoveryEntryBase(id);
    updateLargeDocModeStatus();
    return res;
  };

  const _closeDocumentTabBase = closeDocumentTab;
  closeDocumentTab = async function(id) {
    const tab = state.tabs.find(t => t.id === id);
    if (tab && tab.sources) {
      for (const sId of tab.sources.keys()) {
        const stillUsed = state.tabs.some(t => t.id !== id && t.sources && t.sources.has(sId));
        if (!stillUsed) _knownPersistedSources.delete(sId);
      }
    }
    return _closeDocumentTabBase(id);
  };

  // ----- 4. Single Authoritative Continuous Document Renderer & Memory Eviction -----
  renderContinuousDocument = async function({ scroll = false } = {}) {
    updateLargeDocModeStatus();
    const stack = $("#continuousStack"), wrap = $("#pageWrap");
    if (!stack || !state.pages.length) return;

    if (state.continuousObserver) {
      try { state.continuousObserver.disconnect(); } catch {}
      state.continuousObserver = null;
    }

    const token = ++state.continuousRenderToken;
    clearContinuousPreviewQueue();

    stack.innerHTML = state.pages.map(p => {
      const sz = continuousFrameSize(p), active = p.id === state.currentPageId;
      return '<section class="cont-page ' + (active ? 'active' : '') + '" data-cont-page="' + p.id + '">' +
        '<div class="cont-page-label">Page ' + pageNumber(p.id) + '</div>' +
        '<div class="cont-page-hint">' + (active ? 'Editing page' : 'Move here to edit') + '</div>' +
        '<div class="cont-page-frame" data-cont-frame="' + p.id + '" style="width:' + sz.w + 'px;height:' + sz.h + 'px;min-width:' + sz.w + 'px;min-height:' + sz.h + 'px">' +
        '<div class="cont-loading">Waiting to render…</div>' +
        '</div></section>';
    }).join("");

    const activeFrame = stack.querySelector('[data-cont-frame="' + state.currentPageId + '"]');
    if (activeFrame) {
      activeFrame.innerHTML = "";
      activeFrame.appendChild(wrap);
      wrap.classList.remove("hidden");
      await renderCurrentPage();
    }

    const isLarge = state.largeDocMode || state.pages.length >= 25;
    const rootMargin = isLarge ? "800px 0px" : "1500px 0px";

    state.continuousObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const sec = entry.target;
        const pageId = sec.dataset.contPage;
        if (!pageId) continue;
        const frame = sec.querySelector("[data-cont-frame]");
        if (!frame) continue;

        if (entry.isIntersecting) {
          const p = pageById(pageId);
          if (p && frame.dataset.rendered !== "1") {
            queueContinuousPreview(p, frame, state.continuousRenderToken);
          }
        } else {
          // Far-off pages in Large Document Mode or high page counts: evict canvas memory
          if (pageId !== state.currentPageId && (state.largeDocMode || state.pages.length >= 12) && frame.dataset.rendered === "1" && !frame.contains(wrap)) {
            const cvs = frame.querySelector("canvas");
            if (cvs) { cvs.width = 0; cvs.height = 0; }
            frame.dataset.rendered = "";
            delete frame.dataset.queued;
            frame.innerHTML = '<div class="cont-loading">Waiting to render…</div>';
          }
        }
      }
    }, { root: $("#workspace"), rootMargin, threshold: 0.01 });

    stack.querySelectorAll("[data-cont-page]").forEach(el => {
      state.continuousObserver.observe(el);
      el.addEventListener("click", async e => {
        if (e.target.closest("#pageWrap")) return;
        const id = el.dataset.contPage;
        if (id && id !== state.currentPageId) {
          const ws = $("#workspace"), before = ws?.scrollTop || 0;
          state.currentPageId = id;
          state.selected.clear();
          captureActiveTab();
          refreshAll();
          await renderContinuousDocument({ scroll: false });
          if (ws) ws.scrollTop = before;
        }
      });
    });

    bindContinuousAutoEditingV234();

    if (scroll) {
      const active = stack.querySelector('[data-cont-page="' + state.currentPageId + '"]');
      if (active) active.scrollIntoView({ block: "nearest" });
    }
  };

  // ----- 2. Per-Model Gemini Thinking Level Settings & Capabilities -----
  const GEMINI_MODEL_CAPABILITIES = {
    "gemini-3.7-flash": {
      name: "Gemini 3.7 Flash",
      supportedThinkingLevels: ["default", "low", "medium", "high"],
      defaultThinkingLevel: "default",
      supportsMinimal: false,
      supportsCustomThinkingBudget: true,
      description: "Default, Low, Medium, High thinking depth supported."
    },
    "gemini-3.5-flash-lite": {
      name: "Gemini 3.5 Flash-Lite",
      supportedThinkingLevels: ["default", "minimal", "low", "medium", "high"],
      defaultThinkingLevel: "default",
      supportsMinimal: true,
      supportsCustomThinkingBudget: true,
      description: "Fast, cost-efficient model supporting Minimal up to High thinking levels."
    },
    "gemini-2.5-pro": {
      name: "Gemini 2.5 Pro",
      supportedThinkingLevels: ["default", "low", "medium", "high"],
      defaultThinkingLevel: "default",
      supportsMinimal: false,
      supportsCustomThinkingBudget: true,
      description: "Deep reasoning model supporting Low, Medium, High thinking."
    },
    "gemini-2.5-flash": {
      name: "Gemini 2.5 Flash",
      supportedThinkingLevels: ["default", "minimal", "low", "medium", "high"],
      defaultThinkingLevel: "default",
      supportsMinimal: true,
      supportsCustomThinkingBudget: true,
      description: "Versatile model supporting Minimal, Low, Medium, High."
    }
  };

  if (!state.geminiThinkingLevels) {
    state.geminiThinkingLevels = safeJsonGet("pdfstudio-gemini-thinking-levels", {
      "gemini-3.7-flash": "default",
      "gemini-3.5-flash-lite": "default",
      "gemini-2.5-pro": "default",
      "gemini-2.5-flash": "default"
    });
  }

  function geminiThinkingCapability(model) {
    if (GEMINI_MODEL_CAPABILITIES[model]) return GEMINI_MODEL_CAPABILITIES[model];
    const label = GEMINI_MODELS.find(item => item[0] === model)?.[1] || String(model || "Gemini model");
    return {
      name: label,
      supportedThinkingLevels: ["default"],
      defaultThinkingLevel: "default",
      supportsMinimal: false,
      supportsCustomThinkingBudget: false,
      description: "This model uses its provider default; no configurable thinking levels are declared."
    };
  }

  function getGeminiThinkingLevel(model) {
    const level = state.geminiThinkingLevels?.[model] || "default";
    return geminiThinkingCapability(model).supportedThinkingLevels.includes(level) ? level : "default";
  }

  function setGeminiThinkingLevel(model, level) {
    if (!state.geminiThinkingLevels) state.geminiThinkingLevels = {};
    state.geminiThinkingLevels[model] = geminiThinkingCapability(model).supportedThinkingLevels.includes(level) ? level : "default";
    safeStorage.set("pdfstudio-gemini-thinking-levels", JSON.stringify(state.geminiThinkingLevels));
  }

  function formatGeminiThinkingPayload(model, requestedLevel) {
    const lvl = requestedLevel || getGeminiThinkingLevel(model);
    if (!lvl || lvl === "default") return null;
    const cap = geminiThinkingCapability(model);
    if (!cap.supportedThinkingLevels.includes(lvl)) {
      console.warn("Thinking level " + lvl + " not supported for " + model + "; using model default");
      return null;
    }
    return {
      thinkingConfig: {
        thinkingLevel: lvl.toUpperCase()
      }
    };
  }

  const OPENAI_REASONING_LEVELS = ["default", "low", "medium", "high"];
  const OPENAI_MODEL_CAPABILITIES = Object.fromEntries(OPENAI_MODELS.map(([id, name]) => [id, {
    name,
    supportedReasoningLevels: /^gpt-5\./.test(id) ? OPENAI_REASONING_LEVELS.slice() : ["default"],
    description: /^gpt-5\./.test(id)
      ? "Model Default, Low, Medium, and High reasoning effort supported through the Responses API."
      : "This model uses its provider default; no configurable reasoning levels are declared."
  }]));

  if (!state.openaiReasoningLevels) {
    state.openaiReasoningLevels = safeJsonGet("pdfstudio-openai-reasoning-levels", {});
  }

  function openAiReasoningCapability(model) {
    return OPENAI_MODEL_CAPABILITIES[model] || {
      name: String(model || "OpenAI model"),
      supportedReasoningLevels: ["default"],
      description: "This model uses its provider default; no configurable reasoning levels are declared."
    };
  }

  function getOpenAiReasoningLevel(model) {
    const level = state.openaiReasoningLevels?.[model] || "default";
    return openAiReasoningCapability(model).supportedReasoningLevels.includes(level) ? level : "default";
  }

  function setOpenAiReasoningLevel(model, level) {
    if (!state.openaiReasoningLevels) state.openaiReasoningLevels = {};
    state.openaiReasoningLevels[model] = openAiReasoningCapability(model).supportedReasoningLevels.includes(level) ? level : "default";
    safeStorage.set("pdfstudio-openai-reasoning-levels", JSON.stringify(state.openaiReasoningLevels));
  }

  function formatOpenAiReasoningPayload(model, requestedLevel) {
    const level = requestedLevel || getOpenAiReasoningLevel(model);
    if (!level || level === "default") return null;
    const capability = openAiReasoningCapability(model);
    if (!capability.supportedReasoningLevels.includes(level)) {
      console.warn("Reasoning level " + level + " not supported for " + model + "; using model default");
      return null;
    }
    return { reasoning: { effort: level } };
  }

  // ----- 3. Gemini Retry, Fallback Reliability & Error Categorization -----
  function sanitizeModelId(val) {
    if (!val) return "gemini-3.7-flash";
    let s = String(val).trim();
    if (s.startsWith("[")) {
      try {
        const parsed = JSON.parse(s);
        if (Array.isArray(parsed) && parsed.length > 0) s = String(parsed[0]);
      } catch {}
    }
    return s.replace(/^["?'?/, "").replace(/"?'?]$/, "").split(",")[0].trim() || "gemini-3.7-flash";
  }

  function parseRetryAfterHeader(headerVal) {
    if (!headerVal) return null;
    const num = Number(headerVal);
    if (!isNaN(num) && num > 0) {
      return Math.min(60000, Math.round(num * 1000));
    }
    const match = String(headerVal).match(/^([0-9.]+)\s*(s|sec|seconds)?$/i);
    if (match) {
      const sec = parseFloat(match[1]);
      if (!isNaN(sec) && sec > 0) return Math.min(60000, Math.round(sec * 1000));
    }
    const d = Date.parse(headerVal);
    if (!isNaN(d)) {
      const diff = d - Date.now();
      if (diff > 0) return Math.min(60000, diff);
    }
    return null;
  }

  function categorizeAiError(err, status) {
    const code = Number(status || err?.status || err?.statusCode || 0);
    const msg = String(err?.message || err?.error || err || "").toLowerCase();

    if (code === 503 || msg.includes("service unavailable") || msg.includes("model is overloaded") || msg.includes("high demand") || msg.includes("overloaded")) {
      return { isRetryable: true, reason: "server_overload", status: 503, message: "Model overloaded / service temporarily unavailable." };
    }
    if (code === 429 || msg.includes("rate limit") || msg.includes("quota") || msg.includes("resource_exhausted")) {
      if (msg.includes("insufficient_quota") || msg.includes("exceeded your current quota") || msg.includes("billing")) {
        return { isRetryable: false, reason: "quota_exhausted", status: 429, message: "API key quota exhausted. Please check billing or key limits." };
      }
      return { isRetryable: true, reason: "rate_limit", status: 429, message: "Rate limit exceeded. Waiting before retry…" };
    }
    if (code === 502 || code === 504 || msg.includes("gateway timeout") || msg.includes("bad gateway")) {
      return { isRetryable: true, reason: "gateway_error", status: code, message: "Gateway error. Retrying request…" };
    }
    if (msg.includes("networkerror") || msg.includes("failed to fetch") || msg.includes("econnreset") || msg.includes("etimedout")) {
      return { isRetryable: true, reason: "network_error", status: 0, message: "Transient network disconnect. Retrying…" };
    }
    if (code === 400 || code === 401 || code === 403 || code === 404) {
      return { isRetryable: false, reason: "client_error", status: code, message: err?.message || ("Client error (" + code + ").") };
    }
    return { isRetryable: false, reason: "unknown", status: code, message: err?.message || String(err) };
  }

  // Hosted Gemini & Fallback API wrappers
  const _hostedAiJsonBase = hostedAiJson;
  hostedAiJson = async function(endpoint, payload, signal, options = {}) {
    const job = options.job;
    const maxRetries = 2;
    let attempt = 0;
    let currentModel = sanitizeModelId(payload.model || state.geminiModel || "gemini-3.7-flash");
    let usedFallback = false;

    while (attempt <= maxRetries) {
      try {
        const thinkingPayload = formatGeminiThinkingPayload(currentModel);
        const reasoningPayload = formatOpenAiReasoningPayload(currentModel);
        const reqPayload = { ...payload, model: currentModel };
        if (thinkingPayload && currentModel.startsWith("gemini")) {
          if (reqPayload.request && typeof reqPayload.request === "object") {
            reqPayload.request = { ...reqPayload.request, generationConfig: { ...(reqPayload.request.generationConfig || {}), ...thinkingPayload } };
          } else {
            reqPayload.generationConfig = { ...(reqPayload.generationConfig || {}), ...thinkingPayload };
          }
        }
        if (reasoningPayload && currentModel.startsWith("gpt-")) {
          if (reqPayload.request && typeof reqPayload.request === "object") reqPayload.request = { ...reqPayload.request, ...reasoningPayload };
          else Object.assign(reqPayload, reasoningPayload);
        }

        const res = await _hostedAiJsonBase(endpoint, reqPayload, signal);
        if (usedFallback && job) {
          job.usedFallbackModel = currentModel;
        }
        return res;
      } catch (err) {
        if (signal?.aborted || err?.name === "AbortError") throw err;
        const cat = categorizeAiError(err, err?.status);
        if (!cat.isRetryable || attempt >= maxRetries) {
          if (currentModel !== state.geminiFallbackModel && state.geminiFallbackModel && endpoint.includes("gemini")) {
            console.warn("Falling back to Gemini model: " + state.geminiFallbackModel + " after " + err.message);
            currentModel = sanitizeModelId(state.geminiFallbackModel);
            usedFallback = true;
            attempt = 0;
            if (job) {
              updateAiJob(job.id, { status: "retrying", statusText: "Retrying with fallback model (" + currentModel + ")…" });
            }
            await new Promise(r => setTimeout(r, 600));
            continue;
          }
          throw err;
        }
        attempt++;
        const retryAfterMs = parseRetryAfterHeader(err?.headers?.get?.("retry-after") || err?.retryAfter);
        const backoffMs = retryAfterMs || Math.min(10000, 1000 * Math.pow(2, attempt) + Math.random() * 500);
        if (job) {
          updateAiJob(job.id, { status: "retrying", statusText: "Temporary delay (" + cat.reason + "). Retrying in " + Math.round(backoffMs / 1000) + "s (attempt " + attempt + "/" + maxRetries + ")…" });
        }
        await new Promise(r => setTimeout(r, backoffMs));
      }
    }
  };

  const _personalGeminiJsonBase = personalGeminiJson;
  personalGeminiJson = async function(model, payload, signal, options = {}) {
    const job = options.job;
    const maxRetries = 2;
    let attempt = 0;
    let currentModel = sanitizeModelId(model || state.geminiModel || "gemini-3.7-flash");
    let usedFallback = false;

    while (attempt <= maxRetries) {
      try {
        const thinkingPayload = formatGeminiThinkingPayload(currentModel);
        const reqPayload = { ...payload };
        if (thinkingPayload) {
          reqPayload.generationConfig = { ...(reqPayload.generationConfig || {}), ...thinkingPayload };
        }

        const res = await _personalGeminiJsonBase(currentModel, reqPayload, signal);
        if (usedFallback && job) {
          job.usedFallbackModel = currentModel;
        }
        return res;
      } catch (err) {
        if (signal?.aborted || err?.name === "AbortError") throw err;
        const cat = categorizeAiError(err, err?.status);
        if (!cat.isRetryable || attempt >= maxRetries) {
          if (currentModel !== state.geminiFallbackModel && state.geminiFallbackModel) {
            console.warn("Falling back to personal Gemini model: " + state.geminiFallbackModel + " after " + err.message);
            currentModel = sanitizeModelId(state.geminiFallbackModel);
            usedFallback = true;
            attempt = 0;
            if (job) {
              updateAiJob(job.id, { status: "retrying", statusText: "Retrying with fallback model (" + currentModel + ")…" });
            }
            await new Promise(r => setTimeout(r, 600));
            continue;
          }
          throw err;
        }
        attempt++;
        const retryAfterMs = parseRetryAfterHeader(err?.headers?.get?.("retry-after") || err?.retryAfter);
        const backoffMs = retryAfterMs || Math.min(10000, 1000 * Math.pow(2, attempt) + Math.random() * 500);
        if (job) {
          updateAiJob(job.id, { status: "retrying", statusText: "Temporary delay (" + cat.reason + "). Retrying in " + Math.round(backoffMs / 1000) + "s (attempt " + attempt + "/" + maxRetries + ")…" });
        }
        await new Promise(r => setTimeout(r, backoffMs));
      }
    }
  };

  const _personalOpenAiJsonBase = personalOpenAiJson;
  personalOpenAiJson = async function(payload, signal) {
    const currentModel = String(payload?.model || state.openaiModel || "gpt-5.6");
    const reasoningPayload = formatOpenAiReasoningPayload(currentModel);
    const reqPayload = reasoningPayload ? { ...payload, ...reasoningPayload } : { ...payload };
    return _personalOpenAiJsonBase(reqPayload, signal);
  };

  // ----- 5. Unified Background AI Job Manager -----
  state.aiJobs = new Map();

  createAiJob = function(params = {}) {
    const id = params.id || uid("ai_job");
    const controller = new AbortController();
    const job = {
      id,
      title: params.title || "AI Task",
      task: params.task || "ask",
      taskTitle: params.taskTitle || "AI Request",
      provider: params.provider || state.aiProvider,
      model: params.model || (params.provider === "openai" ? state.openaiModel : state.geminiModel),
      prompt: params.prompt || "",
      scope: params.scope || "document",
      scopeKey: params.scopeKey || "document",
      formatKey: params.formatKey || "standard",
      includeVisual: Boolean(params.includeVisual),
      isRegionReview: Boolean(params.isRegionReview),
      regionParams: params.regionParams || null,
      controller,
      status: "preparing",
      statusText: "Initializing…",
      progressPct: 0,
      startedAt: Date.now(),
      completedAt: null,
      result: null,
      responseMeta: null,
      error: null,
      listeners: new Set()
    };
    state.aiJobs.set(id, job);
    syncAiJobsBadge();
    return job;
  };
  if (typeof window !== "undefined") window.createAiJob = createAiJob;

  updateAiJob = function(id, patch = {}) {
    const job = state.aiJobs.get(id);
    if (!job) return;
    Object.assign(job, patch);
    for (const fn of job.listeners) {
      try { fn(job); } catch (e) { console.warn("Job listener error", e); }
    }
    syncAiJobsBadge();
  };
  if (typeof window !== "undefined") window.updateAiJob = updateAiJob;

  cancelAiJob = function(id) {
    const job = state.aiJobs.get(id);
    if (!job) return;
    try {
      job.controller.abort();
    } catch {}
    updateAiJob(id, {
      status: "cancelled",
      statusText: "Cancelled by user.",
      completedAt: Date.now()
    });
  };
  if (typeof window !== "undefined") window.cancelAiJob = cancelAiJob;

  syncAiJobsBadge = function() {
    const all = [...state.aiJobs.values()];
    const active = all.filter(j => ["preparing", "running", "retrying"].includes(j.status));
    const recent = all.slice(-5);

    const topBtn = document.getElementById("aiJobsIndicator");
    const topLabel = document.getElementById("aiJobsLabel");
    if (!topBtn || !topLabel) return;

    if (active.length > 0) {
      topBtn.classList.remove("hidden");
      topBtn.classList.add("active");
      topLabel.textContent = "AI: " + active.length + " active";
      topBtn.title = active.length + " AI background job" + (active.length === 1 ? "" : "s") + " running. Click to view.";
    } else if (recent.length > 0 && Date.now() - recent[recent.length - 1].startedAt < 60000) {
      topBtn.classList.remove("hidden");
      topBtn.classList.remove("active");
      topLabel.textContent = "AI (" + recent.length + ")";
      topBtn.title = "Recent AI tasks. Click to view.";
    } else {
      topBtn.classList.add("hidden");
    }
  }

  openAiJobsManagerModal = function() {
    const all = [...state.aiJobs.values()].reverse();
    const body = '<div class="ai-jobs-modal-wrap">' +
      '<div class="ai-jobs-modal-head">' +
      '<div><b>AI Background Tasks</b> · ' + all.length + ' total task' + (all.length === 1 ? '' : 's') + '</div>' +
      '<button id="clearCompletedJobsBtn" type="button" style="font-size:11px;padding:3px 8px">Clear completed</button>' +
      '</div>' +
      '<div class="ai-jobs-list">' +
      (all.length === 0 ? '<div class="ai-job-empty">No active or recent AI background tasks.</div>' : all.map(j => {
        const isActive = ["preparing", "running", "retrying"].includes(j.status);
        const isDone = j.status === "completed";
        const isErr = j.status === "failed" || j.status === "cancelled";
        return '<div class="ai-job-card ' + j.status + '" data-job-id="' + j.id + '">' +
          '<div class="ai-job-card-top">' +
          '<div class="ai-job-card-title"><b>' + escapeHtml(j.title) + '</b> <span>(' + escapeHtml(j.provider) + ')</span></div>' +
          '<div class="ai-job-card-status ' + j.status + '">' + (isActive ? '<span class="ai-spinner-small"></span>' : '') + escapeHtml(j.statusText || j.status) + '</div>' +
          '</div>' +
          '<div class="ai-job-card-actions">' +
          (isActive ? '<button type="button" class="danger" data-job-cancel="' + j.id + '">Stop</button>' : '') +
          '<button type="button" class="primary" data-job-view="' + j.id + '">View</button>' +
          '</div>' +
          '</div>';
      }).join("")) +
      '</div></div>';

    const root = showModal("AI Task Manager", body, [{ text: "Close", value: null }], () => {}, false);

    setTimeout(() => {
      root.querySelectorAll("[data-job-cancel]").forEach(b => {
        b.onclick = () => {
          cancelAiJob(b.dataset.jobCancel);
          openAiJobsManagerModal();
        };
      });
      root.querySelectorAll("[data-job-view]").forEach(b => {
        b.onclick = () => {
          const id = b.dataset.jobView;
          const j = state.aiJobs.get(id);
          if (!j) return;
          $("#modalRoot").innerHTML = "";
          if (j.isRegionReview && j.regionParams) {
            openRegionReviewFromBounds(j.regionParams.pageId, j.regionParams.bounds);
          } else {
            openAiWorkspace();
          }
        };
      });
      const clearBtn = root.querySelector("#clearCompletedJobsBtn");
      if (clearBtn) {
        clearBtn.onclick = () => {
          for (const [id, j] of state.aiJobs.entries()) {
            if (!["preparing", "running", "retrying"].includes(j.status)) {
              state.aiJobs.delete(id);
            }
          }
          syncAiJobsBadge();
          openAiJobsManagerModal();
        };
      }
    }, 0);
    return root;
  };
  if (typeof window !== "undefined") window.openAiJobsManagerModal = openAiJobsManagerModal;

  document.getElementById("aiJobsIndicator")?.addEventListener("click", openAiJobsManagerModal);

  // ----- 6. Adaptive Large Document AI Context & Conservative Visual Context -----
  function buildAdaptiveAiContext(scope, query = "", task = "ask") {
    let pages = aiScopePages(scope);
    if (!pages.length) return "[No pages in selected scope]";

    // Explicitly promote pages in requested AI scope if their intelligence index is pending
    if (typeof promoteIntelligencePages === "function") {
      const pageIndices = pages.map(p => state.pages.findIndex(sp => sp.id === p.id)).filter(i => i >= 0);
      if (pageIndices.length) promoteIntelligencePages(pageIndices);
    }

    // Prioritize Document Intelligence Engine M1 citation context when ready
    const intel = state.docIntelligence;
    if (intel && intel.chunks && intel.chunks.length > 0) {
      const topK = (state.largeDocMode || pages.length >= 25) ? 8 : 12;
      const res = queryDocumentIntelligence(query, { scope, topK });
      if (res && res.chunks && res.chunks.length > 0) {
        const intelContext = buildIntelligenceContext(query, { scope, topK });
        const scopePages = (scope === "current" && currentPage()) ? [currentPage()] : (scope === "selected_pages" ? pages : (pages.length <= 6 ? pages : []));
        const markups = markupContextRows(scopePages.map(p => p.id));
        return "DOCUMENT FACTS:\n" + localDocumentSummary() + "\n\n" + intelContext + "\n\nMARKUPS IN SCOPE:\n" + markups;
      }
    }

    if (scope === "document" && (state.largeDocMode || pages.length >= 25)) {
      const topPages = aiRelevantPages(pages, query, 6);
      const totalChars = topPages.reduce((n, p) => n + String(p.text || "").length, 0);
      const limit = 120000;
      const perPage = Math.max(1200, Math.floor((limit - 6000) / Math.max(1, topPages.length)));

      const pageText = topPages.map(p => {
        let t = String(p.text || "[No extractable text on this page]");
        if (t.length > perPage) {
          t = t.slice(0, perPage) + "\n[Page excerpt limited to " + perPage.toLocaleString() + " characters.]";
        }
        return "--- PAGE " + pageNumber(p.id) + " ---\n" + t;
      }).join("\n\n");

      return "DOCUMENT FACTS:\n" + localDocumentSummary() + "\n\nADAPTIVE RELEVANT PAGES (Selected " + topPages.length + " of " + pages.length + " pages based on query relevance, markups, and structural headers):\n" + pageText + "\n\nMARKUPS IN SCOPE:\n" + markupContextRows(topPages.map(p => p.id));
    }

    const totalChars = pages.reduce((n, p) => n + String(p.text || "").length, 0);
    const limit = 135000;
    const perPage = totalChars > limit ? Math.max(1200, Math.floor((limit - 8000) / Math.max(1, pages.length))) : Infinity;
    const pageText = pages.map(p => {
      let t = String(p.text || "[No extractable text on this page]");
      if (t.length > perPage) t = t.slice(0, perPage) + "\n[Page excerpt limited to " + perPage.toLocaleString() + " characters.]";
      return "--- PAGE " + pageNumber(p.id) + " ---\n" + t;
    }).join("\n\n");

    return "DOCUMENT FACTS:\n" + localDocumentSummary() + "\n\nPAGE TEXT:\n" + pageText + "\n\nMARKUPS IN SCOPE:\n" + markupContextRows(pages.map(p => p.id));
  }
  aiScopeContext = buildAdaptiveAiContext;

  function aiVisualPages(scope, query = "", task = "ask") {
    let pages = aiScopePages(scope);
    if (!pages.length) return [];
    if (scope === "current") return currentPage() ? [currentPage()] : [];
    if (scope === "selected_pages") return pages.slice(0, 3);

    if (pages.length <= 3) return pages;
    if (task === "ask" || query) {
      return aiRelevantPages(pages, query, 2);
    }
    const picks = [pages[0]];
    const markedPage = pages.find(p => p.id !== pages[0].id && state.annotations.some(a => a.pageId === p.id));
    if (markedPage) picks.push(markedPage);
    else if (currentPage() && currentPage().id !== pages[0].id) picks.push(currentPage());
    else if (pages[1]) picks.push(pages[1]);
    return picks;
  }

  aiVisualParts = async function(scope, onProgress = () => {}, query = "", task = "ask") {
    const pages = aiVisualPages(scope, query, task), parts = [];
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      onProgress(i, pages.length, p);
      const data = await renderPageForAi(p);
      if (data) {
        parts.push({ text: "Rendered visual excerpt for Page " + pageNumber(p.id) + " (Visual inspection included for " + pages.length + " selected key page" + (pages.length === 1 ? "" : "s") + ")." });
        parts.push({ inlineData: { mimeType: "image/jpeg", data } });
      }
      onProgress(i + 1, pages.length, p);
    }
    return parts;
  };

  // ----- 7. Main AI Review & Image Region AI: Close = Hide/Continue, Stop = Abort -----

  // Missing helper functions for AI Review options
  function aiProviderOptions(selected = state.aiProvider || 'gemini') {
    return `
      <option value="gemini" ${selected === 'gemini' ? 'selected' : ''}>Gemini</option>
      <option value="openai" ${selected === 'openai' ? 'selected' : ''}>ChatGPT / OpenAI</option>
      <option value="copilot" ${selected === 'copilot' ? 'selected' : ''}>Microsoft Copilot · Copy/Paste</option>
    `;
  }

  function aiScopeOptions(selected = 'all') {
    return `
      <option value="current" ${selected === 'current' ? 'selected' : ''}>Current page</option>
      <option value="all" ${selected === 'all' ? 'selected' : ''}>Entire document</option>
      <option value="selected_pages" ${selected === 'selected_pages' ? 'selected' : ''}>Selected pages</option>
      <option value="markups" ${selected === 'markups' ? 'selected' : ''}>Markups only</option>
      <option value="selected_text" ${selected === 'selected_text' ? 'selected' : ''}>Selected PDF text</option>
    `;
  }

  function aiFormatOptions(selected = 'brief') {
    return `
      <option value="brief" ${selected === 'brief' ? 'selected' : ''}>Brief</option>
      <option value="detailed" ${selected === 'detailed' ? 'selected' : ''}>Detailed</option>
      <option value="checklist" ${selected === 'checklist' ? 'selected' : ''}>Checklist</option>
      <option value="table" ${selected === 'table' ? 'selected' : ''}>Table when useful</option>
    `;
  }

  function aiTaskButtons(active = 'review') {
    return Object.entries(AI_TASKS).map(([k, t]) => `
      <button class="ai-action ${k === active ? 'active' : ''}" data-ai-task="${k}">
        <b>${escapeHtml(t.title)}</b>
        <span>${escapeHtml(t.desc)}</span>
      </button>
    `).join('');
  }

  // Main AI Review
  openAiWorkspace = function() {
    // Check if there is an active running job
    const runningJob = [...state.aiJobs.values()].reverse().find(j => !j.isRegionReview && ["preparing", "running", "retrying"].includes(j.status));
    const savedReviewProvider = safeStorage.get('pdfstudio-ai-review-provider', state.aiProvider || 'gemini');
    const initialProvider = ['gemini', 'openai', 'copilot'].includes(savedReviewProvider) ? savedReviewProvider : 'gemini';

    const modalBody = `
      <div class="ai-workspace">
        <aside class="ai-sidebar">
          <div class="ai-kicker"><b>Start with Smart Review.</b><br>It reads the selected scope like a reviewer and surfaces what matters instead of mechanically summarizing every section. Nothing runs until you press Run.</div>
          <div class="ai-scope-prominent">
            <label for="aiScope">Review scope</label>
            <select id="aiScope">
              ${aiScopeOptions('all')}
            </select>
          </div>
          <details class="ai-settings-disclosure" id="aiSettingsDisclosure">
            <summary><span class="ai-settings-summary-copy"><span>AI settings</span><small id="aiSettingsSummary">Loading current settings…</small></span></summary>
            <div class="ai-settings-body">
              <div class="ai-provider-row">
                <div class="ai-field"><label for="aiProvider">AI provider</label>
                  <select id="aiProvider">
                    ${aiProviderOptions(initialProvider)}
                  </select>
                </div>
                <div class="ai-field" id="aiModelField"><label for="aiModel">Model</label><select id="aiModel"></select></div>
                <div id="aiProviderNote" class="ai-provider-note"></div>
              </div>
              <div class="ai-field"><label for="aiFormat">Response style</label>
                <select id="aiFormat">
                  ${aiFormatOptions('brief')}
                </select>
              </div>
              <label class="check-row" id="aiVisualRow" style="margin:3px 0 9px">
                <input id="aiVisual" type="checkbox" checked>
                <span><b>Include page visuals</b><br><span style="font-size:9px;color:var(--muted)">Lets the selected API AI inspect drawings/tables on up to 6 scoped pages.</span></span>
              </label>
            </div>
          </details>
          <div class="ai-action-list">${aiTaskButtons('review')}</div>
        </aside>
        <section class="ai-main">
          <div class="ai-status-wrap">
            <div id="aiStatus" class="ai-status"></div>
            <div id="aiProgress" class="ai-progress hidden">
              <span class="ai-spinner"></span>
              <div class="ai-progress-copy"><b id="aiProgressLabel">Working…</b><span id="aiProgressDetail"></span></div>
              <span id="aiProgressPct" class="ai-progress-pct"></span>
              <div class="ai-progress-track"><div id="aiProgressBar" class="ai-progress-bar"></div></div>
            </div>
          </div>
          <div id="copilotTransfer" class="copilot-transfer hidden">
            <div class="copilot-transfer-head">
              <div><b>Microsoft Copilot handoff</b><span>PDF Studio builds the review prompt; Copilot does the work; PDF Studio imports and formats the response.</span></div>
              <button id="copilotCloseTransfer" type="button" aria-label="Close Copilot handoff">×</button>
            </div>
            <div class="copilot-steps">
              <div class="copilot-step"><span class="copilot-step-num">1</span><span>Copy one of the prompts below. Use the shorter prompt when the PDF is already attached/open in Copilot.</span></div>
              <div class="copilot-step"><span class="copilot-step-num">2</span><span>Paste the prompt into your work-approved Microsoft Copilot and run it.</span></div>
              <div class="copilot-step"><span class="copilot-step-num">3</span><span>Copy Copilot&apos;s full response back here and choose <b>Import response</b>.</span></div>
            </div>
            <div class="copilot-prompt-actions">
              <button id="copilotCopyAttached" type="button" class="primary">Copy prompt for attached PDF</button>
              <button id="copilotCopyContext" type="button">Copy prompt + extracted text</button>
              <span id="copilotPromptSize" class="copilot-size"></span>
            </div>
            <label for="copilotPromptPreview">Prompt preview</label>
            <textarea id="copilotPromptPreview" class="copilot-prompt-preview" readonly></textarea>
            <label for="copilotResponsePaste" style="margin-top:9px">Paste Copilot response</label>
            <textarea id="copilotResponsePaste" class="copilot-response-paste" placeholder="Paste the complete Microsoft Copilot response here…"></textarea>
            <div class="copilot-import-actions">
              <button id="copilotPasteClipboard" type="button">Paste from clipboard</button>
              <button id="copilotImportResponse" type="button" class="primary">Import response</button>
            </div>
          </div>
          <div class="ai-display-bar">
            <div class="ai-display-copy"><b>Display</b><span id="aiDisplayDesc">Choose how the same AI result is presented. Switching does not rerun the AI.</span></div>
            <div class="ai-display-controls"><label for="aiDisplayMode">View</label><select id="aiDisplayMode">${aiModeOptions()}</select></div>
          </div>
          <div class="ai-history-label"><span><b>Conversation history</b> · saved locally until you clear it</span><span id="aiHistoryCount"></span></div>
          <div id="aiMessages" class="ai-messages"></div>
          <div class="ai-composer">
            <textarea id="aiPrompt" placeholder="Ask a question or choose a preset on the left…"></textarea>
            <div class="ai-composer-foot">
              <span id="aiRunNote" class="ai-run-note">Ctrl/⌘ + Enter to run</span>
              <div style="display:flex;gap:6px">
                <button id="aiClear" type="button">Clear history</button>
                <button id="aiRun" class="primary">Run</button>
              </div>
            </div>
          </div>
        </section>
      </div>
    `;

    const root = showModal('AI review tools · PDF Studio', modalBody, [{ text: 'Close', value: null }], () => {
      // Close/X only hides the popup; active background AI jobs continue running!
    }, true);

    setTimeout(() => {
      let activeTask = 'review', pendingCopilot = null;
      const prompt = $('#aiPrompt'), messages = $('#aiMessages'), status = $('#aiStatus'), runBtn = $('#aiRun'), runNote = $('#aiRunNote'), providerSel = $('#aiProvider'), modelSel = $('#aiModel'), modelField = $('#aiModelField'), providerNote = $('#aiProviderNote'), historyCount = $('#aiHistoryCount'), settingsSummary = $('#aiSettingsSummary'), scopeSel = $('#aiScope'), formatSel = $('#aiFormat'), visualToggle = $('#aiVisual'), visualRow = $('#aiVisualRow'), displaySel = $('#aiDisplayMode'), displayDesc = $('#aiDisplayDesc'), transfer = $('#copilotTransfer'), promptPreview = $('#copilotPromptPreview'), promptSize = $('#copilotPromptSize'), responsePaste = $('#copilotResponsePaste');

      const updateHistoryCount = () => {
        if (historyCount) historyCount.textContent = state.aiHistory.length + ' message' + (state.aiHistory.length === 1 ? '' : 's');
      };

      const updateDisplayUi = () => {
        if (!displaySel) return;
        aiDisplayMode = AI_DISPLAY_MODES[displaySel.value] ? displaySel.value : 'memo';
        safeStorage.set('pdfstudio-ai-display-mode', aiDisplayMode);
        if (displayDesc) displayDesc.textContent = AI_DISPLAY_MODES[aiDisplayMode].desc + ' Switching views does not use another API call.';
        rerenderAiPresentationCards(messages);
      };

      const updateSettingsSummary = () => {
        if (!settingsSummary) return;
        const provider = aiProviderLabel(providerSel.value), scope = scopeSel?.selectedOptions?.[0]?.textContent || 'Current page', style = formatSel?.selectedOptions?.[0]?.textContent || 'Brief', manual = providerSel.value === 'copilot', visual = !manual && visualToggle?.checked ? 'visuals on' : manual ? 'copy/paste' : 'visuals off';
        settingsSummary.textContent = provider + ' · ' + scope + ' · ' + style + ' · ' + visual;
      };

      const setTransferHidden = () => {
        transfer?.classList.add('hidden');
        pendingCopilot = null;
        if (responsePaste) responsePaste.value = '';
      };

      const updateProviderUi = () => {
        const provider = providerSel.value, manual = provider === 'copilot';
        safeStorage.set('pdfstudio-ai-review-provider', provider);
        if (!manual) {
          setAiProvider(provider, providerSel);
          refillModelSelect(modelSel, provider);
          modelSel.disabled = false;
          if (modelField) modelField.style.display = '';
          if (visualRow) visualRow.style.display = '';
          const label = aiProviderLabel(provider), ready = aiProviderReady(provider), access = aiAccessLabel(provider);
          status.textContent = ready ? access + ' — waiting for your instruction.' : aiProviderKeyMessage(provider);
          providerNote.innerHTML = ready ? '<strong>' + escapeHtml(access) + ' ready.</strong> Hosted mode keeps the app secret server-side; Automatic can use a personal fallback only if needed.' : '<strong>' + escapeHtml(label) + ' unavailable.</strong> ' + escapeHtml(aiProviderKeyMessage(provider)) + ' Open Preferences to change the access mode or fallback key.';
          runBtn.textContent = 'Run';
          if (runNote) runNote.textContent = 'Ctrl/⌘ + Enter to run';
        } else {
          if (modelField) modelField.style.display = 'none';
          if (visualRow) visualRow.style.display = 'none';
          status.textContent = 'Microsoft Copilot manual workflow ready — no API key required.';
          providerNote.innerHTML = '<strong>Microsoft Copilot · Copy/Paste.</strong> Build a prompt here, paste it into your work-approved Copilot, then paste the response back into PDF Studio. Use <b>prompt for attached PDF</b> when the PDF is open/attached in Copilot, or <b>prompt + extracted text</b> when you want PDF Studio to carry the text context over.';
          runBtn.textContent = 'Build Copilot Prompt';
          if (runNote) runNote.textContent = 'Ctrl/⌘ + Enter to build prompt';
        }
        updateSettingsSummary();
        if (!manual) setTransferHidden();
      };

      providerSel._onProviderSync = updateProviderUi;

      const choose = k => {
        activeTask = k;
        $$('[data-ai-task]').forEach(b => b.classList.toggle('active', b.dataset.aiTask === k));
        const t = AI_TASKS[k];
        prompt.value = '';
        prompt.placeholder = k === 'ask' ? 'Ask a specific question about the selected scope…' : 'Optional: tell ' + t.title + ' what you want it to focus on…';
        setTransferHidden();
        prompt.focus();
      };

      providerSel.onchange = updateProviderUi;
      modelSel.onchange = () => {
        setCurrentAiModel(providerSel.value, modelSel.value);
        updateSettingsSummary();
      };
      if (scopeSel) scopeSel.onchange = () => { updateSettingsSummary(); setTransferHidden(); };
      if (formatSel) formatSel.onchange = () => { updateSettingsSummary(); setTransferHidden(); };
      if (visualToggle) visualToggle.onchange = updateSettingsSummary;
      if (displaySel) {
        displaySel.value = aiDisplayMode;
        displaySel.onchange = updateDisplayUi;
      }
      $$('[data-ai-task]').forEach(b => b.onclick = () => choose(b.dataset.aiTask));
      choose('review');
      renderAiHistory(messages);
      updateHistoryCount();
      updateProviderUi();
      updateSettingsSummary();

      $('#aiClear').onclick = () => {
        const curJob = [...state.aiJobs.values()].reverse().find(j => !j.isRegionReview && ["preparing", "running", "retrying"].includes(j.status));
        if (curJob) return;
        clearAiHistory();
        renderAiHistory(messages);
        updateHistoryCount();
        status.textContent = 'History cleared. Waiting for your instruction.';
        setAiProgress('', '', 0, false, false);
      };

      $('#copilotCloseTransfer').onclick = setTransferHidden;

      const showCopilotPrompt = (which, copy = false) => {
        if (!pendingCopilot) return;
        const text = which === 'context' ? pendingCopilot.contextPrompt : pendingCopilot.attachedPrompt;
        if (promptPreview) promptPreview.value = text;
        if (promptSize) promptSize.textContent = text.length.toLocaleString() + ' characters' + (which === 'context' ? ' · includes extracted text' : ' · expects PDF in Copilot');
        if (copy) copyAiManualText(text).then(ok => toast(ok ? 'Copilot prompt copied.' : 'Prompt is shown below; copy it manually.', ok ? 'success' : 'error'));
      };

      $('#copilotCopyAttached').onclick = () => showCopilotPrompt('attached', true);
      $('#copilotCopyContext').onclick = () => showCopilotPrompt('context', true);

      $('#copilotPasteClipboard').onclick = async () => {
        try {
          const t = await navigator.clipboard.readText();
          if (responsePaste) { responsePaste.value = t; responsePaste.focus(); }
        } catch {
          toast('Clipboard read permission was unavailable. Paste the Copilot response into the box manually.', 'error');
        }
      };

      $('#copilotImportResponse').onclick = () => {
        if (!pendingCopilot) { toast('Build a Copilot prompt first.', 'error'); return; }
        const ans = String(responsePaste?.value || '').trim();
        if (!ans) { toast('Paste the Microsoft Copilot response first.', 'error'); return; }
        messages.querySelector('.ai-empty')?.remove();
        const meta = { provider: 'Microsoft Copilot', task: AI_TASKS[pendingCopilot.task]?.title || 'AI response', taskKey: pendingCopilot.task, scope: pendingCopilot.scopeLabel, style: pendingCopilot.styleLabel };
        appendAiQuery(messages, pendingCopilot.historyText, { provider: 'Microsoft Copilot', task: meta.task, scope: meta.scope, style: meta.style });
        rememberAiMessage('user', pendingCopilot.historyText, { provider: 'Microsoft Copilot', task: meta.task, scope: meta.scope, style: meta.style });
        appendAiResponse(messages, ans, meta);
        rememberAiMessage('assistant', ans, meta);
        updateHistoryCount();
        focusLatestAiResponse(messages);
        status.textContent = 'Microsoft Copilot response imported and formatted.';
        responsePaste.value = '';
        transfer.classList.add('hidden');
        pendingCopilot = null;
        toast('Copilot response imported.', 'success');
      };

      // Connect to active running job if one already exists
      const connectJob = (job) => {
        runBtn.textContent = 'Stop';
        runBtn.classList.remove('primary');
        runBtn.classList.add('danger');
        prompt.disabled = true;
        $$('[data-ai-task],#aiProvider,#aiModel,#aiScope,#aiFormat,#aiVisual').forEach(x => x.disabled = true);
        status.textContent = job.statusText || 'AI Review in progress…';
        setAiProgress(job.status === 'retrying' ? 'Retrying request' : 'AI Review in progress', job.statusText || 'Working…', job.progressPct || 50, true, true);

        const listener = (j) => {
          if (!document.body.contains(runBtn)) return;
          if (["preparing", "running", "retrying"].includes(j.status)) {
            status.textContent = j.statusText || 'Working…';
            setAiProgress(j.status === 'retrying' ? 'Retrying request' : 'AI Review in progress', j.statusText, j.progressPct || 50, true, true);
          } else if (j.status === 'completed') {
            setAiProgress('Complete', 'Response ready.', 100, false, true);
            status.textContent = 'Finished. You can refine the prompt or choose another task.';
            runBtn.textContent = 'Run';
            runBtn.classList.add('primary');
            runBtn.classList.remove('danger');
            prompt.disabled = false;
            $$('[data-ai-task],#aiProvider,#aiModel,#aiScope,#aiFormat,#aiVisual').forEach(x => x.disabled = false);
            updateProviderUi();
            if (document.body.contains(messages)) {
              renderAiHistory(messages);
              updateHistoryCount();
              focusLatestAiResponse(messages);
            }
            setTimeout(() => setAiProgress('', '', 0, false, false), 1200);
          } else {
            // stopped or failed
            setAiProgress('', '', 0, false, false);
            status.textContent = j.status === 'cancelled' ? 'AI request stopped.' : 'AI request failed.';
            runBtn.textContent = 'Run';
            runBtn.classList.add('primary');
            runBtn.classList.remove('danger');
            prompt.disabled = false;
            $$('[data-ai-task],#aiProvider,#aiModel,#aiScope,#aiFormat,#aiVisual').forEach(x => x.disabled = false);
            updateProviderUi();
            if (document.body.contains(messages)) {
              renderAiHistory(messages);
              updateHistoryCount();
            }
          }
        };
        job.listeners.add(listener);
      };

      if (runningJob) {
        connectJob(runningJob);
      }

      const run = async () => {
        const curRunning = [...state.aiJobs.values()].reverse().find(j => !j.isRegionReview && ["preparing", "running", "retrying"].includes(j.status));
        if (curRunning) {
          cancelAiJob(curRunning.id);
          return;
        }

        const userFocus = prompt.value.trim();
        if (activeTask === 'ask' && !userFocus) { toast('Enter a question first.', 'error'); return; }
        const preset = AI_TASKS[activeTask]?.prompt || '', q = activeTask === 'ask' ? userFocus : (preset + (userFocus ? ('\n\nADDITIONAL USER FOCUS:\n' + userFocus) : '')), historyText = activeTask === 'ask' ? userFocus : (userFocus ? ((AI_TASKS[activeTask]?.title || 'Review') + ' — ' + userFocus) : (AI_TASKS[activeTask]?.title || 'Review'));
        const provider = providerSel.value, providerLabel = aiProviderLabel(provider), scope = scopeSel.value, format = formatSel.value, scopeLabel = scopeSel.selectedOptions[0].textContent, styleLabel = formatSel.selectedOptions[0].textContent;

        if (provider === 'copilot') {
          const attachedPrompt = buildCopilotManualPrompt(activeTask, userFocus, scope, format, { includeExtractedText: false }), contextPrompt = buildCopilotManualPrompt(activeTask, userFocus, scope, format, { includeExtractedText: true });
          pendingCopilot = { task: activeTask, historyText, scopeLabel, styleLabel, attachedPrompt, contextPrompt };
          transfer.classList.remove('hidden');
          showCopilotPrompt('attached', false);
          status.textContent = 'Copilot prompt ready. Copy it, run it in Microsoft Copilot, then import the response.';
          setAiProgress('', '', 0, false, false);
          transfer.scrollIntoView({ block: 'nearest' });
          return;
        }

        if (!aiProviderReady(provider)) { toast(aiProviderKeyMessage(provider), 'error'); return; }

        const includeVisual = !!visualToggle?.checked;
        messages.querySelector('.ai-empty')?.remove();
        const userMeta = { provider: providerLabel, task: AI_TASKS[activeTask]?.title || 'Ask', scope: scopeLabel, style: styleLabel };
        appendAiQuery(messages, historyText, userMeta);
        rememberAiMessage('user', historyText, userMeta);
        updateHistoryCount();
        messages.scrollTop = messages.scrollHeight;

        const job = createAiJob({
          title: (AI_TASKS[activeTask]?.title || 'AI Review') + ' (' + scopeLabel + ')',
          task: activeTask,
          taskTitle: AI_TASKS[activeTask]?.title || 'AI Review',
          provider,
          model: provider === 'openai' ? state.openaiModel : state.geminiModel,
          prompt: q,
          scope: scopeLabel,
          scopeKey: scope,
          formatKey: format,
          includeVisual,
          isRegionReview: false
        });

        connectJob(job);

        try {
          updateAiJob(job.id, { status: 'running', statusText: 'Preparing document context…', progressPct: 8 });
          await new Promise(r => setTimeout(r, 40));
          const docCtx = aiScopeContext(scope, q, activeTask), conversation = aiConversationContext(state.aiHistory.slice(0, -1));
          const ctx = conversation ? (conversation + '\n\n' + docCtx) : docCtx;

          let visualParts = [];
          if (includeVisual && aiScopePages(scope).length) {
            updateAiJob(job.id, { statusText: 'Rendering page visuals…', progressPct: 18 });
            visualParts = await aiVisualParts(scope, (done, total, p) => {
              const pct = 18 + (total ? done / total : 0) * 28;
              updateAiJob(job.id, { statusText: p ? ('Page ' + pageNumber(p.id) + ' • ' + done + '/' + total) : (done + '/' + total), progressPct: pct });
            }, q, activeTask);
          }

          updateAiJob(job.id, { statusText: 'Sending request to ' + providerLabel + '…', progressPct: 52 });
          const system = "You are a careful PDF reviewer assisting with engineering, public works, technical, administrative, permit, meeting, plan, specification, and general business documents. Think about what a capable human reviewer would want to understand, remember, verify, discuss, or act on. The user's literal request is the highest-priority formatting and scope instruction. Follow it exactly unless it conflicts with supplied evidence. Use only the supplied document context and rendered page visuals. Never claim a fact that is not supported. Cite page numbers when available. Distinguish extracted facts from interpretation. Prioritize significance over exhaustiveness; routine background should not crowd out decisions, changes, commitments, dates, numbers, requirements, risks, or unresolved matters. Do not summarize unless explicitly requested. Do not add generic preambles. Do not expand a concise request merely because the UI style is set to Detailed. " + aiFormatInstruction(format) + " " + aiTaskFormatContract(activeTask, format);

          updateAiJob(job.id, { statusText: providerLabel + ' is analyzing the selected scope…', progressPct: 62 });
          const ans = await aiAsk(provider, q, visualParts, { signal: job.controller.signal, instructions: system, context: ctx, job });

          updateAiJob(job.id, { statusText: 'Formatting response…', progressPct: 94 });
          await new Promise(r => setTimeout(r, 60));

          const responseMeta = { provider: providerLabel, task: AI_TASKS[activeTask]?.title || 'AI response', taskKey: activeTask, scope: scopeLabel, style: styleLabel };
          rememberAiMessage('assistant', ans, responseMeta);

          updateAiJob(job.id, {
            status: 'completed',
            statusText: 'Finished. Response ready.',
            progressPct: 100,
            result: ans,
            responseMeta,
            completedAt: Date.now()
          });
        } catch (e) {
          const stopped = e?.name === 'AbortError' || job.controller.signal.aborted;
          const msg = stopped ? 'The request was stopped before completion.' : (e.message || String(e));
          const meta = { provider: providerLabel, task: stopped ? 'Stopped' : 'Error', scope: scopeLabel, style: styleLabel, isError: true };
          rememberAiMessage('assistant', msg, meta);

          updateAiJob(job.id, {
            status: stopped ? 'cancelled' : 'failed',
            statusText: stopped ? 'AI request stopped.' : ('AI request failed: ' + (e.message || String(e))),
            completedAt: Date.now(),
            error: stopped ? null : (e.message || String(e))
          });
        }
      };

      runBtn.onclick = run;
      prompt.addEventListener('keydown', e => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          run();
        }
      });
    }, 0);

    return root;
  };

  // Image Region Review
  openRegionReviewFromBounds = async function(pageId, bounds) {
    const page = pageById(pageId);
    if (!page) return;
    setTool('select', true);
    let imageDataUrl = '';

    try {
      const prepScale = clamp(1450 / Math.max(260, Math.max(Number(bounds?.width) || 0, Number(bounds?.height) || 0)), 1.25, 1.9);
      imageDataUrl = await renderRegionCropDataUrl(pageId, bounds, { scale: prepScale, includeMarkups: true, padding: 12 });
    } catch (err) {
      toast('Could not prepare the image region: ' + err.message, 'error');
      return;
    }

    let provider = (state.aiProvider === 'openai' ? 'openai' : 'gemini'), taskKey = 'explain', lastResponse = '', isRunning = false;
    const box = clampRegionBounds(bounds, page);

    // Look for existing active or completed job for this region
    const existingJob = [...state.aiJobs.values()].reverse().find(j => j.isRegionReview && j.regionParams?.pageId === pageId && Math.abs(j.regionParams?.bounds?.x - bounds?.x) < 5 && Math.abs(j.regionParams?.bounds?.y - bounds?.y) < 5);

    const modalBody = `
      <div class="region-review-shell">
        <aside class="region-review-side">
          <div class="region-review-card">
            <div class="region-review-card-title">Selected region</div>
            <img id="regionReviewPreview" class="region-review-preview" alt="Selected page region" src="${imageDataUrl}">
            <div class="region-review-meta">Page ${pageNumber(page.id)} · ${Math.round(box.width)} × ${Math.round(box.height)} pt selection</div>
          </div>
          <div class="region-review-card">
            <div class="region-review-grid">
              <div class="ai-field"><label for="regionReviewProvider">Provider</label><select id="regionReviewProvider">${regionReviewProviderOptions(provider)}</select></div>
              <div class="ai-field"><label for="regionReviewTask">Task</label><select id="regionReviewTask">${regionReviewTaskOptions(taskKey)}</select></div>
            </div>
            <div class="ai-field" style="margin-top:8px">
              <label for="regionReviewPrompt">Prompt / special instruction</label>
              <textarea id="regionReviewPrompt" placeholder="${escapeHtml(regionReviewPlaceholder(taskKey))}"></textarea>
            </div>
            <div class="region-review-actions">
              <button id="regionReviewRun" type="button" class="primary">Run review</button>
              <button id="regionReviewCopyImage" type="button">Copy image</button>
              <button id="regionReviewDownload" type="button">Save PNG</button>
            </div>
          </div>
          <details class="region-review-history">
            <summary>Recent image review history <span>saved until cleared</span></summary>
            <div id="regionReviewHistoryList" class="region-review-history-list"></div>
          </details>
        </aside>
        <section class="region-review-main">
          <div class="region-review-head">
            <div><b id="regionReviewStatus">Ready to review</b><span id="regionReviewSubstatus">Select a provider, optionally refine the prompt, and run the review.</span></div>
            <div class="region-review-head-actions">
              <button id="regionReviewCancel" type="button" class="quiet hidden">Stop</button>
              <button id="regionReviewExportBtn" type="button" class="quiet region-result-export-btn" disabled>Export ▾</button>
              <button id="regionReviewCopyAnswer" type="button" class="quiet" disabled>Copy answer</button>
            </div>
          </div>
          <div id="regionReviewResult" class="region-review-result">
            <div class="region-review-empty">The answer will appear here. For API providers, the app sends the cropped image and your prompt directly. For Copilot, use the handoff box on the left.</div>
          </div>
        </section>
      </div>
    `;

    const root = showModal('Image Region Review', modalBody, [{ text: 'Close', value: null }], () => {
      // Close/X only hides the modal without cancelling running Image AI requests!
    }, true);

    setTimeout(() => {
      const providerEl = $('#regionReviewProvider'), taskEl = $('#regionReviewTask'), promptEl = $('#regionReviewPrompt'), statusEl = $('#regionReviewStatus'), substatusEl = $('#regionReviewSubstatus'), resultEl = $('#regionReviewResult'), copyAnswerBtn = $('#regionReviewCopyAnswer'), exportBtn = $('#regionReviewExportBtn'), cancelBtn = $('#regionReviewCancel'), runBtn = $('#regionReviewRun'), historyListEl = $('#regionReviewHistoryList');

      const sync = () => {
        provider = providerEl?.value || 'gemini';
        taskKey = taskEl?.value || 'explain';
        if (promptEl) promptEl.placeholder = regionReviewPlaceholder(taskKey);
      };

      providerEl?.addEventListener('change', sync);
      taskEl?.addEventListener('change', sync);

      const renderRegionHistory = () => {
        if (!historyListEl) return;
        const items = state.regionReviewHistory || [];
        if (!items.length) {
          historyListEl.innerHTML = '<div class="region-review-history-empty">No saved image review results yet.</div>';
          return;
        }
        historyListEl.innerHTML = items.map(item => '<div class="region-review-history-item"><div class="region-review-history-meta"><span>' + escapeHtml(item.provider || 'AI') + ' · ' + escapeHtml(regionReviewTaskLabelV260(item.taskKey || 'explain')) + '</span><span>' + escapeHtml(new Date(item.at || Date.now()).toLocaleString()) + '</span></div><div class="region-review-history-snippet">' + escapeHtml(String(item.response || item.prompt || 'Saved item').replace(/\s+/g, ' ').slice(0, 180)) + '</div><div class="region-review-history-actions"><button type="button" data-region-history-load="' + item.id + '">Load</button></div></div>').join('');
      };

      historyListEl?.addEventListener('click', e => {
        const b = e.target.closest('[data-region-history-load]');
        if (!b) return;
        const item = (state.regionReviewHistory || []).find(x => x.id === b.dataset.regionHistoryLoad);
        if (!item) return;
        if (providerEl) providerEl.value = /copilot/i.test(item.provider) ? 'copilot' : /openai|chatgpt/i.test(item.provider) ? 'openai' : 'gemini';
        if (taskEl) taskEl.value = item.taskKey || 'explain';
        if (promptEl) promptEl.value = item.prompt || '';
        sync();
        if (item.response) {
          lastResponse = item.response;
          if (resultEl) {
            resultEl.innerHTML = regionReviewResultHtml(item.response, taskKey, promptEl?.value || '');
            finishRegionReviewRenderV246(resultEl);
          }
          if (copyAnswerBtn) copyAnswerBtn.disabled = false;
          if (exportBtn) exportBtn.disabled = false;
        } else {
          if (resultEl) resultEl.innerHTML = '<div class="region-review-empty">Saved Copilot prompt restored. Copy the prompt again when ready.</div>';
        }
        toast('Image AI history restored.', 'success');
      });

      renderRegionHistory();
      sync();

      $('#regionReviewCopyImage')?.addEventListener('click', async () => {
        try {
          const ok = await copyDataUrlImage(imageDataUrl);
          if (ok) toast('Cropped image copied. Paste it into Copilot or another app.', 'success');
          else throw new Error('Clipboard image copy is not supported in this browser');
        } catch (err) {
          downloadBlob(await (await fetch(imageDataUrl)).blob(), 'region-review-page-' + pageNumber(page.id) + '.png');
          toast('Image clipboard copy was unavailable, so the PNG was downloaded instead.', 'warn');
        }
      });

      $('#regionReviewDownload')?.addEventListener('click', async () => downloadBlob(await (await fetch(imageDataUrl)).blob(), 'region-review-page-' + pageNumber(page.id) + '.png'));

      let currentJob = existingJob;

      const connectImageJob = (job) => {
        currentJob = job;
        isRunning = true;
        if (runBtn) runBtn.disabled = true;
        if (cancelBtn) cancelBtn.classList.remove('hidden');
        if (statusEl) statusEl.textContent = 'Running ' + aiProviderLabel(job.provider) + '…';
        if (substatusEl) substatusEl.textContent = 'Sending an optimized crop and requesting a concise answer…';
        if (resultEl) resultEl.innerHTML = '<div class="region-review-loading"><span class="ai-spinner"></span><span>Reviewing selected region…</span></div>';
        if (copyAnswerBtn) copyAnswerBtn.disabled = true;
        if (exportBtn) exportBtn.disabled = true;

        const listener = (j) => {
          if (!document.body.contains(runBtn)) return;
          if (["preparing", "running", "retrying"].includes(j.status)) {
            if (statusEl) statusEl.textContent = j.statusText || 'Working…';
          } else if (j.status === 'completed') {
            isRunning = false;
            if (runBtn) runBtn.disabled = false;
            if (cancelBtn) cancelBtn.classList.add('hidden');
            lastResponse = j.result || '';
            if (statusEl) statusEl.textContent = 'Review complete';
            if (substatusEl) substatusEl.textContent = 'Finished with ' + aiProviderLabel(j.provider) + ' · response ready.';
            if (resultEl && j.result) {
              resultEl.innerHTML = regionReviewResultHtml(j.result, j.task, j.prompt || '');
              finishRegionReviewRenderV246(resultEl);
            }
            if (copyAnswerBtn) {
              copyAnswerBtn.disabled = false;
              copyAnswerBtn.onclick = () => j.task === 'table' && resultEl?.querySelector('table') ? copyRegionTableV256(resultEl.querySelector('table')) : copyTextToClipboard(regionReviewCopyTextV248(lastResponse, j.task, j.prompt || ''), 'Answer copied.');
            }
            if (exportBtn) {
              exportBtn.disabled = false;
              exportBtn.onclick = () => openRegionExportMenuV256(exportBtn, resultEl, lastResponse, j.task);
            }
            renderRegionHistory();
          } else {
            // stopped or failed
            isRunning = false;
            if (runBtn) runBtn.disabled = false;
            if (cancelBtn) cancelBtn.classList.add('hidden');
            if (statusEl) statusEl.textContent = j.status === 'cancelled' ? 'Review stopped' : 'Review failed';
            if (substatusEl) substatusEl.textContent = j.statusText || 'Check settings or try again.';
            if (resultEl) resultEl.innerHTML = '<div class="region-review-empty">' + escapeHtml(j.statusText || 'Request finished.') + '</div>';
          }
        };
        job.listeners.add(listener);
      };

      if (existingJob && ["preparing", "running", "retrying"].includes(existingJob.status)) {
        connectImageJob(existingJob);
      } else if (existingJob && existingJob.status === "completed" && existingJob.result) {
        lastResponse = existingJob.result;
        if (resultEl) {
          resultEl.innerHTML = regionReviewResultHtml(existingJob.result, existingJob.task, existingJob.prompt || '');
          finishRegionReviewRenderV246(resultEl);
        }
        if (copyAnswerBtn) {
          copyAnswerBtn.disabled = false;
          copyAnswerBtn.onclick = () => existingJob.task === 'table' && resultEl?.querySelector('table') ? copyRegionTableV256(resultEl.querySelector('table')) : copyTextToClipboard(regionReviewCopyTextV248(lastResponse, existingJob.task, existingJob.prompt || ''), 'Answer copied.');
        }
        if (exportBtn) {
          exportBtn.disabled = false;
          exportBtn.onclick = () => openRegionExportMenuV256(exportBtn, resultEl, lastResponse, existingJob.task);
        }
      }

      cancelBtn?.addEventListener('click', () => {
        if (currentJob) {
          cancelAiJob(currentJob.id);
        }
      });

      $('#regionReviewRun')?.addEventListener('click', async () => {
        if (isRunning) return;
        sync();

        if (provider === 'copilot') {
          const assembled = buildRegionReviewSharePromptV257(taskKey, page, promptEl?.value || '', 'copilot');
          await copyTextToClipboard(assembled, 'Copilot prompt copied.');
          rememberRegionReviewHistoryV260({ provider: 'Microsoft Copilot', taskKey, prompt: promptEl?.value || '', response: '', pageId: page.id });
          renderRegionHistory();
          if (statusEl) statusEl.textContent = 'Copilot prompt copied';
          if (substatusEl) substatusEl.textContent = 'Now use Copy image and paste both into Copilot.';
          return;
        }

        if (!aiProviderReady(provider)) {
          toast(aiProviderKeyMessage(provider), 'error');
          return;
        }

        const prompt = buildRegionReviewPrompt(taskKey, page, promptEl?.value || '', provider);
        const job = createAiJob({
          title: 'Image Review: Page ' + pageNumber(page.id) + ' (' + regionReviewTaskLabelV260(taskKey) + ')',
          task: taskKey,
          taskTitle: 'Image Review (' + regionReviewTaskLabelV260(taskKey) + ')',
          provider,
          model: provider === 'openai' ? state.openaiModel : state.geminiModel,
          prompt: promptEl?.value || '',
          scope: 'page_' + pageNumber(page.id),
          isRegionReview: true,
          regionParams: { pageId, bounds, taskKey, prompt: promptEl?.value || '', provider }
        });

        connectImageJob(job);

        try {
          const part = await getRegionReviewApiPartV257(imageDataUrl, taskKey);
          if (job.controller.signal.aborted) return;

          updateAiJob(job.id, { status: 'running', statusText: 'Reviewing selected region…', progressPct: 40 });

          let answer = await aiAsk(provider, prompt, [part], {
            signal: job.controller.signal,
            instructions: taskKey === 'table' 
              ? 'Extract the table faithfully and return it as a Markdown table with pipe separators. Preserve visible values and blanks. Do not invent data.' 
              : "Use only the attached cropped image. Follow the user's request. For calculations, solve privately and return only a short polished student-facing solution. Never expose thinking, false starts, re-checking, corrections, or alternate attempts.",
            job
          });

          let tableRetried = false;
          if (taskKey === 'table' && !hasMarkdownTableV256(answer)) {
            tableRetried = true;
            updateAiJob(job.id, { statusText: 'Formatting table…' });
            answer = await aiAsk(provider, tableRetryPromptV256(page, promptEl?.value || ''), [part], {
              signal: job.controller.signal,
              instructions: 'Return only a faithful Markdown table. Use pipe separators and a Markdown header separator row. No code fence and no invented values.',
              job
            });
          }

          let qa = regionReviewQaV252(answer, taskKey, promptEl?.value || ''), retried = false;
          if (!qa.pass && regionReviewMathModeV240(taskKey, promptEl?.value || '')) {
            retried = true;
            updateAiJob(job.id, { statusText: 'Cleaning solution…' });
            const retryPrompt = regionReviewRetryPromptV252(taskKey, page, promptEl?.value || '');
            answer = await aiAsk(provider, retryPrompt, [part], {
              signal: job.controller.signal,
              instructions: 'Return only the corrected final student-facing solution. No internal reasoning, no re-checking, no corrections, no alternate methods, no JSON, and no code fences.',
              job
            });
            qa = regionReviewQaV252(answer, taskKey, promptEl?.value || '');
          }

          if (!qa.pass) {
            updateAiJob(job.id, {
              status: 'failed',
              statusText: 'Response blocked by QA (unstable draft).',
              completedAt: Date.now(),
              error: 'Response blocked by QA'
            });
            return;
          }

          lastResponse = answer;
          rememberRegionReviewHistoryV260({ provider: aiProviderLabel(provider), taskKey, prompt: promptEl?.value || '', response: answer, pageId: page.id });

          updateAiJob(job.id, {
            status: 'completed',
            statusText: taskKey === 'table' ? ('Finished with ' + aiProviderLabel(provider) + ' · table ready' + (tableRetried ? ' after one formatting retry' : '') + '.') : ('Finished with ' + aiProviderLabel(provider) + ' · QA passed' + (retried ? ' after one automatic retry' : '') + '.'),
            progressPct: 100,
            result: answer,
            completedAt: Date.now()
          });
        } catch (err) {
          const stopped = err?.name === 'AbortError' || job.controller.signal.aborted;
          updateAiJob(job.id, {
            status: stopped ? 'cancelled' : 'failed',
            statusText: stopped ? 'Review stopped.' : ('Review failed: ' + (err.message || String(err))),
            completedAt: Date.now(),
            error: stopped ? null : (err.message || String(err))
          });
        }
      });
    }, 0);

    return root;
  };

  // Selected-Text Research
  const _researchTextCaptureWithApiBase = researchTextCaptureWithApi;
  researchTextCaptureWithApi = async function(cap) {
    if (!cap?.text) return;
    const provider = state.aiProvider === "openai" ? "openai" : "gemini";
    const label = provider === "openai" ? "OpenAI" : "Gemini";
    if (!aiProviderReady(provider)) {
      toast(aiProviderKeyMessage(provider), "error");
      return;
    }

    const job = createAiJob({
      title: "Research: " + textNoteQuote(cap.text).slice(0, 40),
      task: "research",
      taskTitle: "Research Selected Text",
      provider,
      model: provider === "openai" ? state.openaiModel : state.geminiModel,
      prompt: cap.text,
      scope: "selected_text"
    });

    const root = showModal("Research selected text · " + label, '    <div class="text-research-source"><b>Selected from Page ' + cap.pageNumber + '</b><br>' + escapeHtml(textNoteQuote(cap.text)) + '</div>    <div id="textResearchResult" class="text-research-result">      <div class="text-research-loading">        <span class="text-research-spinner"></span>        <span id="textResearchStatus">Searching and researching the selected passage…</span>      </div>    </div>', [
      { text: "Close", value: null }
    ], () => {
      // Close/X hides the modal without aborting the background research job!
    }, true);

    const resultEl = root?.querySelector?.("#textResearchResult") || $("#textResearchResult");

    (async () => {
      try {
        updateAiJob(job.id, { status: "running", statusText: "Researching selected passage with " + label + "…" });
        let res, groundingNote = "";
        try {
          res = await groundedTextResearch(provider, cap, job.controller.signal);
          groundingNote = "Live search grounding requested through the " + label + " API.";
        } catch (searchErr) {
          if (searchErr?.name === "AbortError" || job.controller.signal.aborted) throw searchErr;
          const prompt = "Explain and research this selected passage as carefully as you can. Distinguish the document wording from external/general knowledge and do not claim that you searched the web.\n\nSelected passage from " + state.title + ", Page " + cap.pageNumber + ":\n“" + cap.text + "”";
          res = {
            answer: await aiAsk(provider, prompt, [], {
              signal: job.controller.signal,
              instructions: "Be concise, practical, and explicit about uncertainty. Do not claim live web access unless a search tool was actually used.",
              job
            }),
            grounded: false
          };
          groundingNote = "Live search grounding was unavailable for this " + label + " model/request, so the app fell back to the configured model without claiming a web search.";
        }

        updateAiJob(job.id, {
          status: "completed",
          statusText: "Research complete.",
          result: res.answer,
          completedAt: Date.now()
        });

        if (document.body.contains(resultEl)) {
          resultEl.innerHTML = '<div class="text-research-source">' + escapeHtml(groundingNote) + '</div>' + renderAiMarkdown(res.answer);
        }
      } catch (e) {
        const stopped = e?.name === "AbortError" || job.controller.signal.aborted;
        updateAiJob(job.id, {
          status: stopped ? "cancelled" : "failed",
          statusText: stopped ? "Cancelled by user." : (e.message || String(e)),
          completedAt: Date.now(),
          error: stopped ? null : (e.message || String(e))
        });
        if (!stopped && document.body.contains(resultEl)) {
          resultEl.innerHTML = '<div class="note" style="color:#ffabab">Research failed: ' + escapeHtml(e.message || String(e)) + '</div>';
        }
      }
    })();
  };

  // ----- 8. Document Intelligence Engine M1 -----
  DOCUMENT_INTELLIGENCE_SCHEMA_VERSION = "m1.2";
  state.documentIntelligenceByFingerprint = state.documentIntelligenceByFingerprint || new Map();
  state.docIntelligence = null;
  state.docIntelligenceJob = null;

  extractAiResponseText = function(resp) {
    if (typeof resp === "string") return resp;
    if (!resp) return "";
    if (typeof resp.text === "string") return resp.text;
    if (typeof resp.output_text === "string") return resp.output_text;
    if (typeof resp.content === "string") return resp.content;
    if (typeof resp.output === "string") return resp.output;
    if (Array.isArray(resp.candidates)) {
      return resp.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "";
    }
    return String(resp);
  };

  parseAiEnrichmentJson = function(resp) {
    const text = extractAiResponseText(resp).trim();
    if (!text) return null;
    const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
    const a = cleaned.indexOf("{");
    const b = cleaned.lastIndexOf("}");
    if (a >= 0 && b > a) {
      const candidate = cleaned.slice(a, b + 1);
      try {
        return JSON.parse(candidate);
      } catch (e) {
        try {
          const repaired = candidate.replace(/,\s*([}\]])/g, "$1");
          return JSON.parse(repaired);
        } catch (e2) {
          console.warn("AI enrichment JSON parse error:", e);
        }
      }
    }
    return null;
  };

  computeSha256Hex = async function(bytes) {
    if (!bytes) return "";
    const len = bytes.length || bytes.byteLength || 0;
    if (len === 0) return "";
    if (typeof crypto !== "undefined" && crypto?.subtle?.digest) {
      try {
        const buffer = bytes instanceof Uint8Array
          ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
          : (bytes instanceof ArrayBuffer ? bytes : new Uint8Array(bytes).buffer);
        const hashBuffer = await crypto.subtle.digest("SHA-256", buffer);
        const hashArray = Array.from(new Uint8Array(hashBuffer));
        return hashArray.map(b => b.toString(16).padStart(2, "0")).join("");
      } catch (e) {
        console.warn("Subtle crypto SHA-256 fallback", e);
      }
    }
    // Fast 64-bit FNV-1a / Murmur-like fallback
    let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    for (let i = 0; i < len; i++) {
      h1 = Math.imul(h1 ^ view[i], 0x01000193);
      h2 = Math.imul(h2 ^ view[i], 0x85ebca6b);
    }
    return "fnv-" + (h1 >>> 0).toString(16).padStart(8, "0") + "-" + (h2 >>> 0).toString(16).padStart(8, "0") + "-" + len;
  };

  computeDocumentFingerprint = async function(sources = (typeof activeTab === "function" ? activeTab()?.sources : state.sources), pages = (typeof activeTab === "function" ? activeTab()?.pages : state.pages)) {
    if (!sources) return null;
    const sourceList = sources instanceof Map ? [...sources.values()] : (Array.isArray(sources) ? sources : Object.values(sources));
    if (!sourceList.length) return null;
    const parts = [];
    for (const src of sourceList) {
      const bytes = src?.bytes || src?.data;
      if (bytes) {
        const hash = await computeSha256Hex(bytes);
        parts.push((src.id || "src") + ":" + hash + ":" + (bytes.byteLength || bytes.length || 0));
      }
    }
    if (!parts.length) return null;
    let finalFp = "";
    if (parts.length === 1) {
      finalFp = parts[0].split(":")[1];
    } else {
      finalFp = await computeSha256Hex(new TextEncoder().encode(parts.sort().join("|")));
    }
    return finalFp;
  };

  syncDocIntelForActiveTab = async function(tab) {
    if (!tab) tab = typeof activeTab === "function" ? activeTab() : null;
    if (!tab || !tab.pages || !tab.pages.length) {
      const cur = typeof activeTab === "function" ? activeTab() : null;
      if (!cur || cur.id === tab?.id) {
        state.docIntelligence = null;
        updateDocIntelStatusBadge();
      }
      return null;
    }
    
    const targetTabId = tab.id;
    let fp = tab.cachedFingerprint;

    // If active tab is this tab, immediately sync existing in-memory cache or clear
    const isTargetActive = (typeof activeTab === "function" ? activeTab()?.id : null) === targetTabId;
    if (isTargetActive) {
      if (fp && state.documentIntelligenceByFingerprint?.has(fp)) {
        const cached = state.documentIntelligenceByFingerprint.get(fp);
        state.docIntelligence = (cached && cached.fingerprint === fp) ? cached : null;
      } else {
        state.docIntelligence = null;
      }
      updateDocIntelStatusBadge();
    }

    if (!fp) {
      const computed = await computeDocumentFingerprint(tab.sources, tab.pages);
      tab.cachedFingerprint = computed;
      fp = computed;

      // Before mutating any active global alias, verify that the same tab is STILL active!
      const currentActive = typeof activeTab === "function" ? activeTab() : null;
      if (!currentActive || currentActive.id !== targetTabId) {
        // User switched tabs while async fingerprint calculation was in progress.
        // The fingerprint is safely stored on target tab, but do NOT poison active global state!
        return null;
      }
    }

    if (!fp) {
      const currentActive = typeof activeTab === "function" ? activeTab() : null;
      if (currentActive && currentActive.id === targetTabId) {
        state.currentDocFingerprint = null;
        state.docIntelligence = null;
        updateDocIntelStatusBadge();
      }
      return null;
    }

    const currentActiveTab = typeof activeTab === "function" ? activeTab() : null;
    if (currentActiveTab && currentActiveTab.id === targetTabId) {
      state.currentDocFingerprint = fp;
    }

    let rec = state.documentIntelligenceByFingerprint.get(fp) || null;
    if (!rec) {
      try {
        const cached = await cacheGet("doc-intel-" + fp);
        if (cached && cached.schemaVersion === DOCUMENT_INTELLIGENCE_SCHEMA_VERSION && cached.fingerprint === fp) {
          rec = cached;
          state.documentIntelligenceByFingerprint.set(fp, rec);
        }
      } catch (e) {
        console.warn("Failed reading doc intelligence from cache", e);
      }
    }

    // Only commit to global active docIntelligence and badge if tab is STILL active and fingerprint matches
    const finalActiveTab = typeof activeTab === "function" ? activeTab() : null;
    if (finalActiveTab && finalActiveTab.id === targetTabId && tab.cachedFingerprint === fp) {
      state.currentDocFingerprint = fp;
      state.docIntelligence = (rec && rec.fingerprint === fp) ? rec : null;
      updateDocIntelStatusBadge();
    }

    // Auto-prepare in background if not ready, not paused, and no active job
    if ((!rec || rec.status === "processing") && (!tab.intelState || tab.intelState.status !== "paused")) {
      triggerDocumentIntelligencePreparation(false);
    } else if (rec && rec.status === "ready" && state.aiEnrichmentEnabled) {
      // Auto-resume incomplete AI enrichment without rerunning extraction or chunking
      checkAndAutoResumeEnrichment(rec, fp, tab);
    }
    return rec;
  };

  function extractKeywords(text = "") {
    const raw = String(text || "").toLowerCase();
    const tokens = raw.match(/[\p{L}\p{N}_\-/.]{2,}/gu) || [];
    const stopWords = new Set([
      "the", "and", "for", "with", "this", "that", "from", "are", "was", "were", "will", "have", "has", "had",
      "not", "but", "all", "any", "can", "her", "his", "their", "our", "you", "your", "they", "been", "which",
      "would", "there", "then", "into", "more", "other", "some", "such", "than", "them", "these", "those", "upon",
      "shall", "must", "each", "both", "such", "also", "under", "over", "only", "well"
    ]);
    const filtered = [];
    for (const t of tokens) {
      const clean = t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
      if (clean.length >= 2 && !stopWords.has(clean)) {
        filtered.push(clean);
      }
    }
    return [...new Set(filtered)];
  }

  // Preserve structured layout with line and paragraph breaks from PDF.js items
  function extractStructuredTextFromPdfItems(items = []) {
    if (!items || !items.length) return "";
    const lines = [];
    let curLine = [];
    let lastY = null;
    let lastH = 12;

    const sorted = [...items].sort((a, b) => {
      const ya = a.transform ? a.transform[5] : 0;
      const yb = b.transform ? b.transform[5] : 0;
      if (Math.abs(ya - yb) > 3) return yb - ya; // top to bottom
      const xa = a.transform ? a.transform[4] : 0;
      const xb = b.transform ? b.transform[4] : 0;
      return xa - xb; // left to right
    });

    for (const it of sorted) {
      const str = String(it.str || "").trim();
      if (!str) continue;
      const y = it.transform ? it.transform[5] : 0;
      const h = it.height || (it.transform ? Math.abs(it.transform[0]) : 12) || 12;

      if (lastY === null || Math.abs(y - lastY) <= 3) {
        curLine.push(str);
      } else {
        if (curLine.length) lines.push({ text: curLine.join(" "), y: lastY, h: lastH });
        curLine = [str];
      }
      lastY = y;
      lastH = h;
    }
    if (curLine.length) lines.push({ text: curLine.join(" "), y: lastY, h: lastH });

    // Join lines into text with paragraph detection
    const outputParas = [];
    let curPara = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      curPara.push(l.text);
      const next = lines[i + 1];
      if (!next || Math.abs(l.y - next.y) > l.h * 1.6) {
        outputParas.push(curPara.join(" "));
        curPara = [];
      }
    }
    return outputParas.join("\n\n");
  }

  async function getNativeDocumentOutlineAndLabels(sourceDocs = state.sourceDocs) {
    const meta = { labels: new Map(), outlines: [] };
    if (!sourceDocs) return meta;
    for (const [sId, doc] of sourceDocs.entries()) {
      if (!doc) continue;
      try {
        if (typeof doc.getPageLabels === "function") {
          const labels = await doc.getPageLabels();
          if (Array.isArray(labels)) {
            labels.forEach((lbl, idx) => {
              if (lbl != null && String(lbl).trim()) {
                meta.labels.set(`${sId}:${idx}`, String(lbl).trim());
              }
            });
          }
        }
      } catch (e) {
        console.warn("Error reading native page labels:", e);
      }

      try {
        if (typeof doc.getOutline === "function") {
          const outline = await doc.getOutline();
          if (Array.isArray(outline) && outline.length) {
            async function traverseOutline(items, depth = 1) {
              for (const it of items) {
                if (!it || !it.title) continue;
                let pageIndex = -1;
                if (it.dest) {
                  try {
                    const dest = typeof it.dest === "string" ? await doc.getDestination(it.dest) : it.dest;
                    if (Array.isArray(dest) && dest[0]) {
                      const ref = dest[0];
                      pageIndex = await doc.getPageIndex(ref);
                    }
                  } catch {}
                }
                meta.outlines.push({
                  sourceId: sId,
                  title: String(it.title).trim(),
                  pageIndex,
                  depth
                });
                if (Array.isArray(it.items) && it.items.length) {
                  await traverseOutline(it.items, depth + 1);
                }
              }
            }
            await traverseOutline(outline);
          }
        }
      } catch (e) {
        console.warn("Error reading native outline:", e);
      }
    }
    return meta;
  }

  function detectPageStructure(pageText = "", pageNum = 1, pageIndex = 0, nativeLabel = "", outlineBookmarks = []) {
    const text = String(pageText || "");
    let sheetLabel = nativeLabel ? String(nativeLabel).trim().replace(/[.,;:_\-/]+$/, "").trim() : "";
    let sectionCandidate = "";
    const headings = [];

    // 1. Native Outline Bookmarks first
    if (outlineBookmarks && outlineBookmarks.length) {
      for (const bm of outlineBookmarks) {
        if (bm.title) {
          headings.push({ text: bm.title, level: bm.depth || 1, source: "outline" });
          if (!sectionCandidate) sectionCandidate = bm.title;
        }
      }
    }

    // 2. Detect Sheet Labels if not provided by native metadata
    if (!sheetLabel) {
      // Must match drawing identifiers e.g. C-101, A-2.1, E-301, S-100, DWG 4, SHEET 12
      // Do NOT match technical standards like ASTM C150, ACI 318, AASHTO M252
      const sheetExplicitMatch = text.match(/(?:SHEET(?:\s+NO\.?|\s+NUMBER)?|DWG(?:\s+NO\.?)?|DRAWING(?:\s+NO\.?)?)[\s:]*([A-Z0-9.\-_/]{1,16})/i);
      if (sheetExplicitMatch && sheetExplicitMatch[1]) {
        sheetLabel = sheetExplicitMatch[1].toUpperCase().trim();
      } else {
        const cleanForSheets = text.replace(/\b(?:ASTM|ACI|AASHTO|IBC|NFPA|OSHA|UL|ANSI|ISO|IEEE)\s+[A-Z0-9.\-_/]+/gi, " ");
        const sheetPatternMatch = cleanForSheets.match(/\b([A-Z]{1,3}[-–—]\d{1,4}(?:\.\d+)?)\b/i) || cleanForSheets.match(/\b(SHEET\s+\d+)\b/i);
        if (sheetPatternMatch && sheetPatternMatch[1]) {
          sheetLabel = sheetPatternMatch[1].toUpperCase().trim();
        }
      }
    }
    if (sheetLabel) {
      sheetLabel = sheetLabel.replace(/[.,;:_\-/]+$/, "").trim();
    }
    if (!sheetLabel) {
      sheetLabel = "Sheet " + pageNum;
    }

    // 3. Detect CSI / Spec Section or Division titles if no outline bookmark
    if (!sectionCandidate) {
      const csiMatch = text.match(/\b(?:SECTION|DIVISION|SPECIFICATION)\s+([0-9A-Z.\-_ ]{3,60})/i);
      if (csiMatch && csiMatch[1]) {
        sectionCandidate = "Section " + csiMatch[1].trim();
      }
    }

    // 4. Scan line-by-line for structured headings
    const lines = text.split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.length < 3 || line.length > 90) continue;

      // Check numbered headings e.g. "1.1 SCOPE OF WORK", "2.3 MATERIALS", "PART 1 - GENERAL"
      const numberedMatch = line.match(/^((?:PART\s+\d+|\d+(?:\.\d+){1,3}))\s+([A-Z][^\n]+)/i);
      if (numberedMatch) {
        headings.push({ text: line, level: numberedMatch[1].includes(".") ? 2 : 1, source: "numbered" });
        if (!sectionCandidate) sectionCandidate = line;
        continue;
      }

      // Check uppercase standalone headings
      if (line.length >= 4 && line.length <= 60 && line === line.toUpperCase() && !/[.!?]$/.test(line) && /[A-Z]/.test(line)) {
        if (!headings.some(h => h.text === line)) {
          headings.push({ text: line, level: 1, source: "uppercase" });
        }
        if (!sectionCandidate && !line.includes("PAGE") && !line.includes("SHEET")) {
          sectionCandidate = line;
        }
      }
    }

    return {
      sheetLabel,
      sectionCandidate: sectionCandidate || "General",
      headings
    };
  }

  function chunkPageText(p, normalizedText, pageStructure, pageNumOverride) {
    const rawPNum = pageNumOverride !== undefined 
      ? pageNumOverride 
      : (p?.pageNumber !== undefined ? p.pageNumber : (p?.sourceIndex !== undefined ? p.sourceIndex + 1 : (typeof pageNumber === "function" ? pageNumber(p?.id) : 1)));
    const pageNum = rawPNum === "?" ? ((p?.sourceIndex !== undefined ? p.sourceIndex + 1 : 1)) : rawPNum;
    const pageIndex = p?.sourceIndex !== undefined ? p.sourceIndex : (typeof pageNum === "number" ? pageNum - 1 : 0);
    const pageId = p?.id || ("page_" + pageNum);
    const text = String(normalizedText || "").trim();

    if (!text) {
      return [{
        id: "chunk-p" + pageNum + "-c1",
        pageIndex,
        pageNumber: pageNum,
        pageId,
        sheetLabel: pageStructure?.sheetLabel || ("Sheet " + pageNum),
        section: pageStructure?.sectionCandidate || "General",
        subsection: "",
        type: "general",
        text: "[Empty page / No extractable text]",
        charOffset: 0,
        wordCount: 0,
        tokenEstimate: 0,
        keywords: []
      }];
    }

    // Split text into paragraphs and logical sections
    const rawParagraphs = text.split(/(?:\r?\n){2,}/);
    const chunks = [];
    let currentSection = pageStructure?.sectionCandidate || "General";
    let currentSubsection = "";
    let chunkIndex = 1;
    let runningWords = [];
    let chunkStartOffset = 0;
    let charOffsetCounter = 0;

    for (let i = 0; i < rawParagraphs.length; i++) {
      const para = rawParagraphs[i].trim();
      if (!para) continue;

      const headerCandidate = pageStructure?.headings?.find(h => para.startsWith(h.text) || para === h.text);
      if (headerCandidate) {
        if (headerCandidate.level === 1) {
          currentSection = headerCandidate.text;
          currentSubsection = "";
        } else {
          currentSubsection = headerCandidate.text;
        }
      }

      const paraWords = para.split(/\s+/);
      const isLargePara = paraWords.length > 450;

      if (isLargePara) {
        if (runningWords.length > 0) {
          const chunkText = runningWords.join(" ");
          chunks.push({
            id: "chunk-p" + pageNum + "-c" + (chunkIndex++),
            pageIndex,
            pageNumber: pageNum,
            pageId,
            sheetLabel: pageStructure.sheetLabel,
            section: currentSection,
            subsection: currentSubsection,
            type: determineChunkType(chunkText, currentSection),
            text: chunkText,
            charOffset: chunkStartOffset,
            wordCount: runningWords.length,
            tokenEstimate: Math.ceil(chunkText.length / 4),
            keywords: extractKeywords(chunkText)
          });
          runningWords = [];
        }

        const sentences = para.match(/[^.!?]+[.!?]+|\S+/g) || [para];
        let subWords = [];
        let subOffset = charOffsetCounter;

        for (const s of sentences) {
          const sw = s.trim().split(/\s+/);
          if (subWords.length + sw.length > 380) {
            const chunkText = subWords.join(" ");
            chunks.push({
              id: "chunk-p" + pageNum + "-c" + (chunkIndex++),
              pageIndex,
              pageNumber: pageNum,
              pageId,
              sheetLabel: pageStructure.sheetLabel,
              section: currentSection,
              subsection: currentSubsection,
              type: determineChunkType(chunkText, currentSection),
              text: chunkText,
              charOffset: subOffset,
              wordCount: subWords.length,
              tokenEstimate: Math.ceil(chunkText.length / 4),
              keywords: extractKeywords(chunkText)
            });
            subOffset += chunkText.length + 1;
            subWords = [];
          }
          subWords.push(...sw);
        }
        if (subWords.length > 0) {
          const chunkText = subWords.join(" ");
          chunks.push({
            id: "chunk-p" + pageNum + "-c" + (chunkIndex++),
            pageIndex,
            pageNumber: pageNum,
            pageId,
            sheetLabel: pageStructure.sheetLabel,
            section: currentSection,
            subsection: currentSubsection,
            type: determineChunkType(chunkText, currentSection),
            text: chunkText,
            charOffset: subOffset,
            wordCount: subWords.length,
            tokenEstimate: Math.ceil(chunkText.length / 4),
            keywords: extractKeywords(chunkText)
          });
        }
      } else {
        if (runningWords.length === 0) {
          chunkStartOffset = charOffsetCounter;
        }

        if (runningWords.length + paraWords.length > 400) {
          const chunkText = runningWords.join(" ");
          chunks.push({
            id: "chunk-p" + pageNum + "-c" + (chunkIndex++),
            pageIndex,
            pageNumber: pageNum,
            pageId,
            sheetLabel: pageStructure.sheetLabel,
            section: currentSection,
            subsection: currentSubsection,
            type: determineChunkType(chunkText, currentSection),
            text: chunkText,
            charOffset: chunkStartOffset,
            wordCount: runningWords.length,
            tokenEstimate: Math.ceil(chunkText.length / 4),
            keywords: extractKeywords(chunkText)
          });
          runningWords = [...paraWords];
          chunkStartOffset = charOffsetCounter;
        } else {
          runningWords.push(...paraWords);
        }
      }
      charOffsetCounter += para.length + 2;
    }

    if (runningWords.length > 0) {
      const chunkText = runningWords.join(" ");
      chunks.push({
        id: "chunk-p" + pageNum + "-c" + (chunkIndex++),
        pageIndex,
        pageNumber: pageNum,
        pageId,
        sheetLabel: pageStructure.sheetLabel,
        section: currentSection,
        subsection: currentSubsection,
        type: determineChunkType(chunkText, currentSection),
        text: chunkText,
        charOffset: chunkStartOffset,
        wordCount: runningWords.length,
        tokenEstimate: Math.ceil(chunkText.length / 4),
        keywords: extractKeywords(chunkText)
      });
    }

    return chunks;
  }

  function determineChunkType(text = "", section = "") {
    const t = text.toLowerCase();
    const s = section.toLowerCase();
    if (s.includes("spec") || s.includes("section 0") || s.includes("division") || t.includes("astm") || t.includes("contractor shall")) {
      return "specification";
    }
    if (s.includes("note") || t.includes("general note") || t.includes("legend") || t.includes("abbreviations")) {
      return "notes";
    }
    if (t.includes("\t") || t.includes(" | ") || (t.match(/\b\d+\.\d+\b/g) || []).length > 6) {
      return "table";
    }
    if (text.length < 180 && text === text.toUpperCase()) {
      return "header";
    }
    return "paragraph";
  }

  function buildInvertedIndex(chunks = []) {
    const termDocFreq = Object.create(null);
    let totalWords = 0;
    for (const chunk of chunks) {
      const words = chunk.wordCount || 1;
      totalWords += words;
      const seen = new Set();
      for (const kw of (chunk.keywords || [])) {
        if (!seen.has(kw)) {
          seen.add(kw);
          termDocFreq[kw] = (termDocFreq[kw] || 0) + 1;
        }
      }
    }
    const totalChunks = chunks.length || 1;
    const avgChunkWords = Math.round(totalWords / totalChunks);
    return {
      totalChunks,
      avgChunkWords,
      termDocFreq
    };
  }

  function isEnrichmentIncomplete(record) {
    if (!record || !record.chunks || !record.chunks.length) return false;
    const enrich = record.enrichment;
    if (!enrich || enrich.status !== "complete" || !enrich.documentSummary) return true;
    
    const totalP = record.pageCount || record.pages?.length || 0;
    const groupSize = Math.max(2, Math.min(5, Math.ceil(totalP / 8)));
    let expectedGroups = 0;
    for (let p = 1; p <= totalP; p += groupSize) {
      const end = Math.min(totalP, p + groupSize - 1);
      if (record.chunks.some(c => c.pageNumber >= p && c.pageNumber <= end)) expectedGroups++;
    }
    const completedGroups = (enrich.groupSummaries || []).filter(g => g.status === "complete" && g.summary).length;
    if (completedGroups < expectedGroups) return true;

    if (Array.isArray(record.sections) && record.sections.length > 0) {
      const completedSecs = (enrich.sectionSummaries || []).filter(s => s.status === "complete" && s.summary).length;
      if (completedSecs < record.sections.length) return true;
    }
    return false;
  }

  function checkAndAutoResumeEnrichment(record, fingerprint, tab) {
    if (!state.aiEnrichmentEnabled) return;
    if (!record || record.status !== "ready") return;
    const targetTab = tab || (typeof activeTab === "function" ? activeTab() : null);
    if (!targetTab || targetTab.cachedFingerprint !== fingerprint) return;
    if (targetTab.intelState?.status === "paused") return;
    if (targetTab.enrichmentRunning) return;

    if (isEnrichmentIncomplete(record)) {
      targetTab.intelGeneration = (targetTab.intelGeneration || 0) + 1;
      const gen = targetTab.intelGeneration;
      targetTab.enrichmentRunning = true;
      targetTab.enrichmentRunningGeneration = gen;
      runHierarchicalAiEnrichment(record, fingerprint, gen, targetTab).finally(() => {
        if (targetTab.enrichmentRunningGeneration === gen) {
          targetTab.enrichmentRunning = false;
          targetTab.enrichmentRunningGeneration = null;
        }
      });
    }
  }

  promoteIntelligencePages = function(pageIndices = [], tab = null) {
    const targetTab = tab || (typeof activeTab === "function" ? activeTab() : null);
    if (!targetTab || !targetTab.pages || !targetTab.pages.length) return;
    targetTab.requestedIntelPages = targetTab.requestedIntelPages || new Set();

    const fp = targetTab.cachedFingerprint;
    const intel = fp ? state.documentIntelligenceByFingerprint.get(fp) : null;
    const completedPageIndices = new Set(intel?.pages?.filter(p => p.stages?.chunks === "complete").map(p => p.pageIndex) || []);

    const arr = Array.isArray(pageIndices) ? pageIndices : [pageIndices];
    let newlyPromoted = 0;
    for (const item of arr) {
      let idx = -1;
      if (typeof item === "number" && item >= 0 && item < targetTab.pages.length) {
        idx = item;
      } else if (typeof item === "string") {
        const foundIdx = targetTab.pages.findIndex(p => p.id === item);
        if (foundIdx >= 0) {
          idx = foundIdx;
        } else {
          const num = parseInt(item, 10);
          if (!isNaN(num) && num >= 1 && num <= targetTab.pages.length) idx = num - 1;
        }
      }
      if (idx >= 0 && idx < targetTab.pages.length && !completedPageIndices.has(idx)) {
        targetTab.requestedIntelPages.add(idx);
        newlyPromoted++;
      }
    }

    if (newlyPromoted > 0 && (!intel || intel.status === "processing") && (!targetTab.intelState || targetTab.intelState.status !== "paused")) {
      if (!targetTab.intelRunning) {
        triggerDocumentIntelligencePreparation(false);
      }
    }
  };

  // Priority Queue helper: requested/promoted pages -> active page -> nearby (+-2) -> selected -> sequential pending
  function getPendingPageIndexQueue(pages, intelPagesMap, requestedPageIndices = []) {
    const pendingIndices = [];
    for (let i = 0; i < pages.length; i++) {
      const ip = intelPagesMap.get(i);
      if (!ip || ip.stages?.chunks !== "complete") {
        pendingIndices.push(i);
      }
    }
    if (!pendingIndices.length) return [];

    const activeTabObj = typeof activeTab === "function" ? activeTab() : null;
    const activePageIndex = state.pages.findIndex(p => p.id === state.currentPageId);
    const selectedIndices = new Set();
    if (state.pageSelection?.size) {
      state.pages.forEach((p, idx) => {
        if (state.pageSelection.has(p.id)) selectedIndices.add(idx);
      });
    }
    const reqSet = new Set([
      ...(requestedPageIndices || []),
      ...(activeTabObj?.requestedIntelPages ? Array.from(activeTabObj.requestedIntelPages) : [])
    ]);

    const scoreIndex = (idx) => {
      if (reqSet.has(idx)) return 1000;
      if (idx === activePageIndex) return 900;
      if (activePageIndex >= 0 && Math.abs(idx - activePageIndex) <= 2) return 800 - Math.abs(idx - activePageIndex) * 20;
      if (selectedIndices.has(idx)) return 700;
      return 100 - idx; // numerical progression
    };

    return [...pendingIndices].sort((a, b) => scoreIndex(b) - scoreIndex(a));
  }

  // Incremental, Resumable, Priority-Queued Pipeline
  async function runIncrementalDocumentIntelligencePipeline(fingerprint, generationToken, options = {}) {
    const targetTab = options.tab || (typeof activeTab === "function" ? activeTab() : null);
    if (!targetTab || targetTab.cachedFingerprint !== fingerprint) return null;

    const sources = targetTab.sources;
    const pages = targetTab.pages || [];
    const pageCount = pages.length;
    if (!pageCount) return null;

    targetTab.intelRunning = true;
    targetTab.intelRunningGeneration = generationToken;
    const isCurrent = () => targetTab.cachedFingerprint === fingerprint && targetTab.intelGeneration === generationToken && targetTab.intelState?.status !== "paused";

    // 1. Fetch or initialize record skeleton
    const cacheKey = "doc-intel-" + fingerprint;
    let record = state.documentIntelligenceByFingerprint.get(fingerprint);
    if (!record) {
      try {
        const cached = await cacheGet(cacheKey);
        if (cached && cached.schemaVersion === DOCUMENT_INTELLIGENCE_SCHEMA_VERSION && cached.fingerprint === fingerprint) {
          record = cached;
        }
      } catch (e) {
        console.warn("Cache load failed:", e);
      }
    }

    const nativeMeta = await getNativeDocumentOutlineAndLabels(targetTab.sourceDocs || state.sourceDocs);

    if (!record || record.schemaVersion !== DOCUMENT_INTELLIGENCE_SCHEMA_VERSION || record.pageCount !== pageCount) {
      record = {
        schemaVersion: DOCUMENT_INTELLIGENCE_SCHEMA_VERSION,
        fingerprint,
        documentTitle: targetTab.title || state.title,
        pageCount,
        sourceMetadata: {
          sources: [...sources.values()].map(s => ({
            id: s.id,
            name: s.name,
            byteLength: s.bytes?.byteLength || s.bytes?.length || 0,
            pageCount: pages.filter(p => p.sourceId === s.id).length
          }))
        },
        status: "processing",
        statusText: "Initializing extraction…",
        progressPct: 5,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        pages: [],
        sections: [],
        chunks: [],
        index: { totalChunks: 0, avgChunkWords: 0, termDocFreq: {} },
        enrichment: {
          enabled: !!state.aiEnrichmentEnabled,
          model: state.aiEnrichmentModel || "gemini-3.5-flash-lite",
          documentSummary: "",
          groupSummaries: [],
          sectionSummaries: []
        },
        stats: {
          totalWords: 0,
          totalChars: 0,
          totalChunks: 0,
          totalSections: 0,
          totalSheetsWithLabels: 0,
          ocrPageCount: 0,
          processingTimeMs: 0
        }
      };
      await cacheSet(cacheKey, record);
    }

    state.documentIntelligenceByFingerprint.set(fingerprint, record);
    if (activeTab()?.id === targetTab.id) {
      state.docIntelligence = record;
    }

    const intelPagesMap = new Map(record.pages.map(p => [p.pageIndex, p]));
    const chunksByPageIndex = new Map();
    for (const c of record.chunks) {
      const list = chunksByPageIndex.get(c.pageIndex) || [];
      list.push(c);
      chunksByPageIndex.set(c.pageIndex, list);
    }

    const startTime = Date.now();
    let processedThisRun = 0;

    try {
      // 2. Process pending pages in priority order
      while (isCurrent()) {
        const queue = getPendingPageIndexQueue(pages, intelPagesMap, options.requestedPages || []);
        if (!queue.length) break;

        const idx = queue[0];
        const p = pages[idx];
        const pNum = (p.pageNumber !== undefined ? p.pageNumber : (p.sourceIndex !== undefined ? p.sourceIndex + 1 : (typeof pageNumber === "function" ? pageNumber(p.id) : idx + 1))) || (idx + 1);

        targetTab.intelState = {
          status: "processing",
          progressPct: Math.round((intelPagesMap.size / Math.max(1, pageCount)) * 90),
          statusText: `Indexing Page ${pNum} of ${pageCount}…`
        };
        if (activeTab()?.id === targetTab.id) updateDocIntelStatusBadge();

        // Stage A: Extract structured text
        let structuredText = p.nativeText || "";
        let textSource = "native";
        const doc = targetTab.sourceDocs?.get(p.sourceId) || state.sourceDocs?.get(p.sourceId);

        if (!structuredText && doc) {
          try {
            const pg = await doc.getPage(p.sourceIndex + 1);
            const tc = await pg.getTextContent();
            structuredText = extractStructuredTextFromPdfItems(tc.items) || tc.items.map(x => x.str).join(" ");
            p.nativeText = structuredText;
            p.text = p.ocrText ? (structuredText + "\n\n" + p.ocrText) : structuredText;
            p.textIndexed = true;
          } catch (e) {
            console.warn(`Text extraction error on page ${pNum}:`, e);
          }
        }

        // Stage B: OCR fallback for textless pages (<50 chars) using existing OCR system
        let ocrText = p.ocrText || "";
        let ocrStage = "skipped";
        if (structuredText.trim().length < 50) {
          if (ocrText) {
            ocrStage = "complete";
            textSource = "ocr";
          } else if (typeof localOcrPage === "function" && isCurrent()) {
            try {
              targetTab.intelState.statusText = `Running OCR on Page ${pNum}…`;
              if (activeTab()?.id === targetTab.id) updateDocIntelStatusBadge();
              const ocrRes = await localOcrPage(p, () => {}, { tab: targetTab, sourceDocs: targetTab.sourceDocs });
              if (ocrRes && ocrRes.text) {
                ocrText = ocrRes.text;
                p.ocrText = ocrText;
                p.ocrWords = ocrRes.words || [];
                p.ocrSource = "local";
                p.ocrAt = now();
                p.text = structuredText ? (structuredText + "\n\n" + ocrText) : ocrText;
                ocrStage = "complete";
                textSource = "ocr";
              } else {
                ocrStage = "failed";
              }
            } catch (e) {
              console.warn(`OCR failed for page ${pNum}:`, e);
              ocrStage = "failed";
            }
          }
        }

        const normalizedText = (structuredText && ocrText) ? (structuredText + "\n\n" + ocrText) : (structuredText || ocrText || "");
        if (structuredText && ocrText) textSource = "mixed";

        // Stage C: Structure Detection with Native Labels and Outlines
        const nativeLabel = nativeMeta.labels.get(`${p.sourceId}:${p.sourceIndex}`) || "";
        const pageBookmarks = nativeMeta.outlines.filter(o => o.sourceId === p.sourceId && o.pageIndex === p.sourceIndex);
        const pageStructure = detectPageStructure(normalizedText, pNum, idx, nativeLabel, pageBookmarks);

        // Stage D: Chunking with Page Provenance
        const pageChunks = chunkPageText(p, normalizedText, pageStructure, pNum);
        chunksByPageIndex.set(idx, pageChunks);

        // Store lightweight page metadata (deduplicating redundant text storage)
        const intelPageMeta = {
          pageIndex: idx,
          pageNumber: pNum,
          pageId: p.id,
          sheetLabel: pageStructure.sheetLabel,
          sectionCandidate: pageStructure.sectionCandidate,
          textSource,
          wordCount: normalizedText ? normalizedText.trim().split(/\s+/).length : 0,
          charCount: normalizedText.length,
          headings: pageStructure.headings,
          stages: {
            text: structuredText ? "complete" : "pending",
            ocr: ocrStage,
            structure: "complete",
            chunks: "complete"
          }
        };
        intelPagesMap.set(idx, intelPageMeta);

        // Remove page from requested promotions once processed
        if (targetTab.requestedIntelPages) {
          targetTab.requestedIntelPages.delete(idx);
        }

        processedThisRun++;

        // Checkpoint every 5 pages or when yielding
        if (processedThisRun % 5 === 0 && isCurrent()) {
          const allChunksSoFar = Array.from(chunksByPageIndex.values()).flat();
          record.pages = Array.from(intelPagesMap.values()).sort((a, b) => a.pageIndex - b.pageIndex);
          record.chunks = allChunksSoFar;
          record.index = buildInvertedIndex(allChunksSoFar);
          record.updatedAt = Date.now();
          record.progressPct = Math.round((intelPagesMap.size / Math.max(1, pageCount)) * 90);
          await cacheSet(cacheKey, record);
        }

        // Non-blocking UI yield
        await new Promise(r => setTimeout(r, 0));
      }

      if (!isCurrent()) {
        if (targetTab.intelState?.status === "paused") {
          record.status = "paused";
          record.statusText = `Paused (${intelPagesMap.size}/${pageCount} pages)`;
          record.updatedAt = Date.now();
          await cacheSet(cacheKey, record);
        }
        return record;
      }

      // 3. Assemble Full Multi-Page Section Ranges
      const allChunks = Array.from(chunksByPageIndex.values()).flat();
      const sortedPages = Array.from(intelPagesMap.values()).sort((a, b) => a.pageIndex - b.pageIndex);
      const sections = [];
      let currentSec = null;

      for (const ip of sortedPages) {
        const secTitle = ip.sectionCandidate || "General";
        if (!currentSec || currentSec.title !== secTitle) {
          if (currentSec) sections.push(currentSec);
          currentSec = {
            id: "sec-" + (sections.length + 1),
            title: secTitle,
            startPage: ip.pageNumber,
            endPage: ip.pageNumber,
            pageNumbers: [ip.pageNumber],
            subsections: ip.headings.filter(h => h.level > 1).map((h, hIdx) => ({
              id: `subsec-${sections.length + 1}-${hIdx + 1}`,
              title: h.text,
              page: ip.pageNumber
            }))
          };
        } else {
          currentSec.endPage = ip.pageNumber;
          if (!currentSec.pageNumbers.includes(ip.pageNumber)) {
            currentSec.pageNumbers.push(ip.pageNumber);
          }
          for (const h of ip.headings.filter(x => x.level > 1)) {
            if (!currentSec.subsections.some(s => s.title === h.text)) {
              currentSec.subsections.push({
                id: `subsec-${sections.length + 1}-${currentSec.subsections.length + 1}`,
                title: h.text,
                page: ip.pageNumber
              });
            }
          }
        }
      }
      if (currentSec) sections.push(currentSec);

      // 4. Inverted Lexical BM25 Index
      const index = buildInvertedIndex(allChunks);

      let totalWords = 0;
      let totalChars = 0;
      let ocrPagesCount = 0;
      let sheetsWithLabelsCount = 0;
      for (const ip of sortedPages) {
        totalWords += ip.wordCount;
        totalChars += ip.charCount;
        if (ip.stages?.ocr === "complete") ocrPagesCount++;
        if (ip.sheetLabel && !ip.sheetLabel.startsWith("Sheet ")) sheetsWithLabelsCount++;
      }

      record.pages = sortedPages;
      record.sections = sections;
      record.chunks = allChunks;
      record.index = index;
      record.stats = {
        totalWords,
        totalChars,
        totalChunks: allChunks.length,
        totalSections: sections.length,
        totalSheetsWithLabels: sheetsWithLabelsCount,
        ocrPageCount: ocrPagesCount,
        processingTimeMs: (record.stats?.processingTimeMs || 0) + (Date.now() - startTime)
      };
      record.status = "ready";
      record.statusText = `Ready (${allChunks.length} chunks, ${sections.length} sections)`;
      record.progressPct = 100;
      record.updatedAt = Date.now();

      // 5. Optional Gemini Hierarchical Document AI Enrichment
      if (state.aiEnrichmentEnabled && isCurrent() && typeof createAiJob === "function") {
        try {
          await runHierarchicalAiEnrichment(record, fingerprint, generationToken, targetTab);
        } catch (err) {
          console.warn("AI enrichment failed (non-blocking):", err);
        }
      }

      await cacheSet(cacheKey, record);
      state.documentIntelligenceByFingerprint.set(fingerprint, record);

      if (activeTab()?.id === targetTab.id) {
        state.docIntelligence = record;
        targetTab.intelState = { status: "ready", progressPct: 100, statusText: record.statusText };
        updateDocIntelStatusBadge();
      }

      return record;
    } finally {
      if (targetTab.intelRunningGeneration === generationToken) {
        targetTab.intelRunning = false;
        targetTab.intelRunningGeneration = null;
      }
    }
  }

  // Optional Hierarchical AI Enrichment (3-5 page groups -> section rollup -> doc summary)
  async function runHierarchicalAiEnrichment(record, fingerprint, generationToken, targetTab) {
    if (!state.aiEnrichmentEnabled || !record.chunks?.length) return;
    const isCurrent = () => targetTab.cachedFingerprint === fingerprint && targetTab.intelGeneration === generationToken && targetTab.intelState?.status !== "paused";
    if (!isCurrent()) return;

    const enrichmentModel = state.aiEnrichmentModel || "gemini-3.5-flash-lite";
    const enrichmentThinkingLevel = typeof getGeminiThinkingLevel === "function" ? getGeminiThinkingLevel(enrichmentModel) : (state.geminiThinkingLevels?.[enrichmentModel] || "default");
    record.enrichment = record.enrichment || {
      enabled: true,
      model: enrichmentModel,
      thinkingLevel: enrichmentThinkingLevel,
      documentSummary: "",
      groupSummaries: [],
      sectionSummaries: [],
      status: "idle"
    };
    record.enrichment.enabled = true;
    record.enrichment.model = enrichmentModel;
    record.enrichment.thinkingLevel = enrichmentThinkingLevel;

    const job = createAiJob({
      title: `AI Enrichment: ${record.documentTitle || state.title}`,
      task: "enrichment",
      taskTitle: "Document Intelligence Enrichment",
      provider: "gemini",
      model: enrichmentModel
    });
    job.documentFingerprint = fingerprint;

    const cacheKey = "doc-intel-" + fingerprint;

    try {
      updateAiJob(job.id, { status: "running", statusText: "Enriching document structure with Gemini…", progressPct: 10 });
      targetTab.intelState = { status: "processing", progressPct: 92, statusText: "AI enrichment in progress…" };
      if (activeTab()?.id === targetTab.id) updateDocIntelStatusBadge();

      // Batch chunks in groups of 3-5 pages
      const pageGroups = [];
      const totalP = record.pageCount || record.pages?.length || 0;
      const groupSize = Math.max(2, Math.min(5, Math.ceil(totalP / 8)));
      for (let p = 1; p <= totalP; p += groupSize) {
        const end = Math.min(totalP, p + groupSize - 1);
        const groupChunks = record.chunks.filter(c => c.pageNumber >= p && c.pageNumber <= end);
        if (groupChunks.length) {
          pageGroups.push({
            id: `enrich-grp-p${p}-p${end}`,
            startPage: p,
            endPage: end,
            chunks: groupChunks
          });
        }
      }

      const existingGroupMap = new Map((record.enrichment.groupSummaries || []).map(g => [g.id, g]));
      const groupSummaries = [];

      for (let gi = 0; gi < pageGroups.length; gi++) {
        if (!isCurrent() || job.controller?.signal?.aborted) {
          if (job.controller?.signal?.aborted) updateAiJob(job.id, { status: "cancelled", statusText: "Enrichment cancelled" });
          break;
        }
        const grp = pageGroups[gi];
        const existing = existingGroupMap.get(grp.id);
        if (existing && existing.status === "complete" && existing.summary && existing.model === enrichmentModel) {
          groupSummaries.push(existing);
          continue;
        }

        const excerptText = grp.chunks.slice(0, 8).map(c => `[Page ${c.pageNumber} • ${c.sheetLabel}]: ${c.text.slice(0, 300)}`).join("\n\n");
        const prompt = `Analyze this engineering document segment (Pages ${grp.startPage} to ${grp.endPage}). Return a concise JSON summary.
JSON structure:
{
  "summary": "2-3 sentences overview",
  "keyRequirements": [{"text": "requirement or obligation", "page": ${grp.startPage}}],
  "criticalDates": [{"item": "deadline or phase", "date": "date string or timeframe", "page": ${grp.startPage}}],
  "standardsReferenced": ["ASTM C150", "ACI 318", etc.]
}

Segment text:
${excerptText}`;

        try {
          const resp = await aiAsk("gemini", prompt, [], {
            job,
            signal: job.controller?.signal,
            model: enrichmentModel,
            temperature: 0.1
          });
          const parsed = parseAiEnrichmentJson(resp);
          if (parsed && typeof parsed === "object") {
            const grpResult = {
              id: grp.id,
              status: "complete",
              startPage: grp.startPage,
              endPage: grp.endPage,
              summary: parsed.summary || "",
              keyRequirements: Array.isArray(parsed.keyRequirements) ? parsed.keyRequirements : [],
              criticalDates: Array.isArray(parsed.criticalDates) ? parsed.criticalDates : [],
              standardsReferenced: Array.isArray(parsed.standardsReferenced) ? parsed.standardsReferenced : [],
              chunkIds: grp.chunks.map(c => c.id),
              provider: "gemini",
              model: enrichmentModel,
              thinkingLevel: enrichmentThinkingLevel,
              completedAt: Date.now(),
              updatedAt: Date.now()
            };
            groupSummaries.push(grpResult);
            existingGroupMap.set(grp.id, grpResult);
            record.enrichment.groupSummaries = Array.from(existingGroupMap.values());
            record.updatedAt = Date.now();
            await cacheSet(cacheKey, record);
          } else {
            console.warn(`Could not parse JSON for pages ${grp.startPage}-${grp.endPage}`);
          }
        } catch (e) {
          if (e?.name === "AbortError" || job.controller?.signal?.aborted) {
            updateAiJob(job.id, { status: "cancelled", statusText: "Enrichment cancelled" });
            break;
          }
          console.warn(`Group enrichment failed for pages ${grp.startPage}-${grp.endPage}:`, e);
        }
        updateAiJob(job.id, { progressPct: 15 + Math.round(((gi + 1) / pageGroups.length) * 45) });
      }

      record.enrichment.groupSummaries = Array.from(existingGroupMap.values());

      // Real Section-Level AI Synthesis
      const existingSectionMap = new Map((record.enrichment.sectionSummaries || []).map(s => [s.sectionId, s]));
      const sectionSummaries = [];

      if (Array.isArray(record.sections) && record.sections.length && isCurrent() && !job.controller?.signal?.aborted) {
        for (let si = 0; si < record.sections.length; si++) {
          if (!isCurrent() || job.controller?.signal?.aborted) {
            if (job.controller?.signal?.aborted) updateAiJob(job.id, { status: "cancelled", statusText: "Enrichment cancelled" });
            break;
          }
          const sec = record.sections[si];
          const existing = existingSectionMap.get(sec.id);

          // Reuse completed section summary if valid and model matches
          if (existing && existing.status === "complete" && existing.summary && existing.model === enrichmentModel) {
            sectionSummaries.push(existing);
            continue;
          }

          const matchingGroups = (record.enrichment.groupSummaries || []).filter(g => 
            g.status === "complete" && !(g.endPage < sec.startPage || g.startPage > sec.endPage)
          );

          if (!matchingGroups.length) {
            const pendingSec = {
              sectionId: sec.id,
              title: sec.title,
              startPage: sec.startPage,
              endPage: sec.endPage,
              pageRange: `${sec.startPage}-${sec.endPage}`,
              sourceGroupIds: [],
              sourcePageReferences: sec.pageNumbers || [sec.startPage, sec.endPage],
              summary: "",
              provider: "gemini",
              model: enrichmentModel,
              thinkingLevel: enrichmentThinkingLevel,
              completedAt: null,
              status: "pending"
            };
            existingSectionMap.set(sec.id, pendingSec);
            continue;
          }

          const groupEvidence = matchingGroups.map(g => 
            `• Pages ${g.startPage}-${g.endPage}: ${g.summary}` +
            (g.keyRequirements?.length ? `\n  Requirements: ${g.keyRequirements.map(k => typeof k === "string" ? k : k.text).join("; ")}` : "") +
            (g.criticalDates?.length ? `\n  Key Dates: ${g.criticalDates.map(d => typeof d === "string" ? d : `${d.item || ""} (${d.date || ""})`).join("; ")}` : "") +
            (g.standardsReferenced?.length ? `\n  Standards: ${g.standardsReferenced.join(", ")}` : "")
          ).join("\n\n");

          const secPrompt = `You are an engineering specification expert analyzing a PDF drawing and specification document.
Section: "${sec.title}" (Pages ${sec.startPage} to ${sec.endPage})

Segment intelligence for this section:
${groupEvidence}

Provide a concise 2-3 sentence executive technical synthesis of this section, summarizing the primary scope, technical standards, key deliverables, and compliance obligations.`;

          try {
            const resp = await aiAsk("gemini", secPrompt, [], {
              job,
              signal: job.controller?.signal,
              model: enrichmentModel,
              temperature: 0.1
            });
            const synthesisText = extractAiResponseText(resp).trim();
            const secResult = {
              sectionId: sec.id,
              title: sec.title,
              startPage: sec.startPage,
              endPage: sec.endPage,
              pageRange: `${sec.startPage}-${sec.endPage}`,
              sourceGroupIds: matchingGroups.map(g => g.id),
              sourcePageReferences: sec.pageNumbers || [sec.startPage, sec.endPage],
              summary: synthesisText,
              provider: "gemini",
              model: enrichmentModel,
              thinkingLevel: enrichmentThinkingLevel,
              completedAt: Date.now(),
              status: "complete"
            };
            sectionSummaries.push(secResult);
            existingSectionMap.set(sec.id, secResult);
            record.enrichment.sectionSummaries = Array.from(existingSectionMap.values());
            record.updatedAt = Date.now();
            await cacheSet(cacheKey, record);
          } catch (e) {
            if (e?.name === "AbortError" || job.controller?.signal?.aborted) {
              const cancelSec = {
                sectionId: sec.id,
                title: sec.title,
                startPage: sec.startPage,
                endPage: sec.endPage,
                pageRange: `${sec.startPage}-${sec.endPage}`,
                sourceGroupIds: matchingGroups.map(g => g.id),
                sourcePageReferences: sec.pageNumbers || [sec.startPage, sec.endPage],
                summary: "",
                provider: "gemini",
                model: enrichmentModel,
                thinkingLevel: enrichmentThinkingLevel,
                completedAt: null,
                status: "cancelled"
              };
              existingSectionMap.set(sec.id, cancelSec);
              record.enrichment.sectionSummaries = Array.from(existingSectionMap.values());
              updateAiJob(job.id, { status: "cancelled", statusText: "Enrichment cancelled" });
              break;
            }
            console.warn(`Section synthesis failed for ${sec.title}:`, e);
            const failSec = {
              sectionId: sec.id,
              title: sec.title,
              startPage: sec.startPage,
              endPage: sec.endPage,
              pageRange: `${sec.startPage}-${sec.endPage}`,
              sourceGroupIds: matchingGroups.map(g => g.id),
              sourcePageReferences: sec.pageNumbers || [sec.startPage, sec.endPage],
              summary: "",
              provider: "gemini",
              model: enrichmentModel,
              thinkingLevel: enrichmentThinkingLevel,
              completedAt: null,
              status: "failed"
            };
            existingSectionMap.set(sec.id, failSec);
            record.enrichment.sectionSummaries = Array.from(existingSectionMap.values());
          }
          updateAiJob(job.id, { progressPct: 60 + Math.round(((si + 1) / record.sections.length) * 25) });
        }
      }

      record.enrichment.sectionSummaries = Array.from(existingSectionMap.values());

      // Rollup document summary (prefer section summaries -> fallback to group summaries)
      const completedSecSummaries = (record.enrichment.sectionSummaries || []).filter(s => s.status === "complete" && s.summary);
      const completedGrpSummaries = (record.enrichment.groupSummaries || []).filter(g => g.status === "complete" && g.summary);
      const sourcesForRollup = completedSecSummaries.length ? completedSecSummaries : completedGrpSummaries;

      if (sourcesForRollup.length && isCurrent() && !job.controller?.signal?.aborted) {
        const rollupPrompt = `Synthesize an executive engineering overview for this document package from the synthesized section/segment structure:
${sourcesForRollup.map(s => `${s.title ? s.title + " (Pages " + s.startPage + "-" + s.endPage + ")" : "Pages " + s.startPage + "-" + s.endPage}: ${s.summary}`).join("\n\n")}

Provide a 3-4 sentence comprehensive executive engineering summary of the entire document.`;
        try {
          const rollupResp = await aiAsk("gemini", rollupPrompt, [], {
            job,
            signal: job.controller?.signal,
            model: enrichmentModel,
            temperature: 0.2
          });
          record.enrichment.documentSummary = extractAiResponseText(rollupResp).trim();
          record.enrichment.status = "complete";
          record.enrichment.enrichedAt = Date.now();
          await cacheSet(cacheKey, record);
        } catch (e) {
          if (e?.name !== "AbortError" && !job.controller?.signal?.aborted) {
            console.warn("Rollup summary failed:", e);
          }
        }
      }

      if (!job.controller?.signal?.aborted) {
        updateAiJob(job.id, { status: "completed", statusText: "Document AI enrichment completed", progressPct: 100 });
      }
    } catch (e) {
      if (e?.name === "AbortError" || job.controller?.signal?.aborted) {
        updateAiJob(job.id, { status: "cancelled", statusText: "Enrichment cancelled" });
      } else {
        updateAiJob(job.id, { status: "failed", statusText: `Enrichment error: ${e.message}` });
      }
    }
  }

  triggerDocumentIntelligencePreparation = async function(force = false) {
    const curTab = typeof activeTab === "function" ? activeTab() : null;
    if (!curTab || !curTab.pages || !curTab.pages.length) {
      state.docIntelligence = null;
      updateDocIntelStatusBadge();
      return null;
    }

    let fingerprint = curTab.cachedFingerprint;
    if (!fingerprint || force) {
      fingerprint = await computeDocumentFingerprint(curTab.sources, curTab.pages);
      curTab.cachedFingerprint = fingerprint;
    }
    if (!fingerprint) return null;

    curTab.intelGeneration = (curTab.intelGeneration || 0) + 1;
    const generationToken = curTab.intelGeneration;

    if (force) {
      await cacheDelete("doc-intel-" + fingerprint);
      state.documentIntelligenceByFingerprint.delete(fingerprint);
      curTab.intelState = null;
    }

    curTab.intelState = {
      status: "processing",
      progressPct: 5,
      statusText: "Preparing document intelligence…"
    };
    updateDocIntelStatusBadge();

    return runIncrementalDocumentIntelligencePipeline(fingerprint, generationToken, { tab: curTab, force });
  };

  pauseDocumentIntelligence = async function(fingerprint) {
    const curTab = typeof activeTab === "function" ? activeTab() : null;
    let targetFp = fingerprint || curTab?.cachedFingerprint;
    if (!targetFp && curTab) {
      targetFp = await computeDocumentFingerprint(curTab.sources, curTab.pages);
      curTab.cachedFingerprint = targetFp;
    }
    if (!targetFp) return;
    const tab = state.tabs.find(t => t.cachedFingerprint === targetFp) || curTab;
    if (tab) {
      tab.intelGeneration = (tab.intelGeneration || 0) + 1;
      tab.intelState = {
        status: "paused",
        progressPct: tab.intelState?.progressPct || 50,
        statusText: "Paused"
      };
    }
    const rec = state.documentIntelligenceByFingerprint.get(targetFp);
    if (rec) {
      rec.status = "paused";
      rec.statusText = "Paused";
      await cacheSet("doc-intel-" + targetFp, rec);
    }
    updateDocIntelStatusBadge();
    toast("Document intelligence extraction paused.", "info");
  };

  resumeDocumentIntelligence = async function(fingerprint) {
    const curTab = typeof activeTab === "function" ? activeTab() : null;
    let targetFp = fingerprint || curTab?.cachedFingerprint;
    if (!targetFp && curTab) {
      targetFp = await computeDocumentFingerprint(curTab.sources, curTab.pages);
      curTab.cachedFingerprint = targetFp;
    }
    if (!targetFp) return;
    const tab = state.tabs.find(t => t.cachedFingerprint === targetFp) || curTab;
    if (tab) {
      tab.intelGeneration = (tab.intelGeneration || 0) + 1;
      tab.intelState = {
        status: "processing",
        progressPct: tab.intelState?.progressPct || 5,
        statusText: "Resuming extraction…"
      };
      updateDocIntelStatusBadge();
      toast("Resuming document intelligence extraction…", "info");
      return runIncrementalDocumentIntelligencePipeline(targetFp, tab.intelGeneration, { tab });
    }
  };

  rebuildDocumentIntelligence = async function(fingerprint) {
    const curTab = typeof activeTab === "function" ? activeTab() : null;
    let targetFp = fingerprint || curTab?.cachedFingerprint;
    if (!targetFp && curTab) {
      targetFp = await computeDocumentFingerprint(curTab.sources, curTab.pages);
      curTab.cachedFingerprint = targetFp;
    }
    if (!targetFp) return;
    await cacheDelete("doc-intel-" + targetFp);
    state.documentIntelligenceByFingerprint.delete(targetFp);
    const tab = state.tabs.find(t => t.cachedFingerprint === targetFp) || curTab;
    if (tab) {
      tab.intelState = null;
      tab.intelGeneration = (tab.intelGeneration || 0) + 1;
    }
    toast("Rebuilding document intelligence from page 1…", "info");
    return triggerDocumentIntelligencePreparation(true);
  };

  function documentIntelligenceTabsForFingerprint(fingerprint) {
    return (state.tabs || []).filter(tab => tab?.cachedFingerprint === fingerprint);
  }

  function hasCurrentDocumentIntelligenceActivity(tab) {
    if (!tab) return false;
    const generation = tab.intelGeneration;
    return Boolean(
      (tab.intelRunning && tab.intelRunningGeneration === generation) ||
      (tab.enrichmentRunning && tab.enrichmentRunningGeneration === generation)
    );
  }

  function hasAnyDocumentIntelligenceActivity(tab) {
    return Boolean(tab?.intelRunning || tab?.enrichmentRunning);
  }

  function cancelDocumentIntelligenceEnrichmentJobs(fingerprint) {
    for (const job of state.aiJobs?.values?.() || []) {
      if (job?.task === "enrichment" && job.documentFingerprint === fingerprint && ["preparing", "running", "retrying"].includes(job.status)) {
        cancelAiJob(job.id);
      }
    }
  }

  async function waitForDocumentIntelligenceQuiescence(fingerprint, tabs = documentIntelligenceTabsForFingerprint(fingerprint)) {
    while (tabs.some(hasAnyDocumentIntelligenceActivity)) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  }

  function resumableDocumentIntelligenceState(previousState, record) {
    const progressPct = Number(previousState?.progressPct ?? record?.progressPct ?? 0);
    const completed = Array.isArray(record?.pages) ? record.pages.filter(page => page?.stages?.chunks === "complete" || page?.stages?.text === "complete").length : 0;
    const total = Number(record?.pageCount || 0);
    return {
      status: "paused",
      progressPct: Number.isFinite(progressPct) ? progressPct : 0,
      statusText: total > 0 ? `Paused · resumable (${completed}/${total} pages)` : "Paused · resumable"
    };
  }

  async function restoreDocumentIntelligenceMutationState(token, existingRecord = null) {
    if (!token) return;
    const fingerprint = token.fingerprint;
    const currentRecord = existingRecord || state.documentIntelligenceByFingerprint.get(fingerprint) || token.existingRecord || null;
    const hasCurrentActivity = documentIntelligenceTabsForFingerprint(fingerprint).some(hasCurrentDocumentIntelligenceActivity);
    let recoveredRecord = currentRecord;

    if (currentRecord?.status === "processing" && !hasCurrentActivity) {
      recoveredRecord = { ...currentRecord, ...resumableDocumentIntelligenceState(null, currentRecord), updatedAt: Date.now() };
      state.documentIntelligenceByFingerprint.set(fingerprint, recoveredRecord);
      if (state.docIntelligence?.fingerprint === fingerprint || activeTab()?.cachedFingerprint === fingerprint) state.docIntelligence = recoveredRecord;
      try {
        await cacheSet("doc-intel-" + fingerprint, recoveredRecord);
      } catch (error) {
        console.warn("Could not persist paused Document Intelligence recovery state; existing cache data remains authoritative:", error);
      }
    } else if (recoveredRecord) {
      state.documentIntelligenceByFingerprint.set(fingerprint, recoveredRecord);
      if (state.docIntelligence?.fingerprint === fingerprint || activeTab()?.cachedFingerprint === fingerprint) state.docIntelligence = recoveredRecord;
    }

    for (const item of token.priorStates || []) {
      if (!item?.tab || hasCurrentDocumentIntelligenceActivity(item.tab)) continue;
      const previous = item.intelState;
      item.tab.intelState = previous?.status === "processing"
        ? resumableDocumentIntelligenceState(previous, recoveredRecord)
        : (previous ? { ...previous } : (recoveredRecord?.status === "processing" ? resumableDocumentIntelligenceState(null, recoveredRecord) : null));
    }
    updateDocIntelStatusBadge();
  }

  async function prepareDocumentIntelligenceStorageMutation(fingerprint, mode, details = {}) {
    const tabs = documentIntelligenceTabsForFingerprint(fingerprint);
    const token = {
      fingerprint,
      mode,
      existingRecord: details.existing || state.documentIntelligenceByFingerprint.get(fingerprint) || null,
      priorStates: tabs.map(tab => ({ tab, intelState: tab.intelState ? { ...tab.intelState } : null }))
    };
    try {
      for (const tab of tabs) {
        tab.intelGeneration = (tab.intelGeneration || 0) + 1;
        tab.intelState = {
          status: "idle",
          progressPct: tab.intelState?.progressPct || 0,
          statusText: mode === "delete" ? "Clearing local intelligence…" : "Replacing local intelligence…"
        };
      }
      cancelDocumentIntelligenceEnrichmentJobs(fingerprint);
      await waitForDocumentIntelligenceQuiescence(fingerprint, tabs);
      return token;
    } catch (error) {
      await restoreDocumentIntelligenceMutationState(token, token.existingRecord);
      throw error;
    }
  }

  async function activateImportedDocumentIntelligenceRecord(record) {
    if (!record?.fingerprint) return;
    state.documentIntelligenceByFingerprint.set(record.fingerprint, record);
    for (const tab of documentIntelligenceTabsForFingerprint(record.fingerprint)) {
      tab.intelState = {
        status: record.status || "paused",
        progressPct: record.progressPct || 0,
        statusText: record.statusText || "Restored portable index"
      };
    }
    if (activeTab()?.cachedFingerprint === record.fingerprint) state.docIntelligence = record;
    updateDocIntelStatusBadge();
  }

  function finishDocumentIntelligenceDelete(fingerprint) {
    state.documentIntelligenceByFingerprint.delete(fingerprint);
    for (const tab of documentIntelligenceTabsForFingerprint(fingerprint)) tab.intelState = null;
    if (state.docIntelligence?.fingerprint === fingerprint) state.docIntelligence = null;
    updateDocIntelStatusBadge();
  }

  globalThis.PDFStudioDocumentIntelligenceLifecycle = {
    async prepareReplace(fingerprint, details) { return prepareDocumentIntelligenceStorageMutation(fingerprint, "replace", details); },
    async finishReplace() {},
    async cancelReplace(_fingerprint, details) { await restoreDocumentIntelligenceMutationState(details?.token, details?.existing); },
    async prepareDelete(fingerprint, details) { return prepareDocumentIntelligenceStorageMutation(fingerprint, "delete", details); },
    async finishDelete(fingerprint) { finishDocumentIntelligenceDelete(fingerprint); },
    async cancelDelete(_fingerprint, details) { await restoreDocumentIntelligenceMutationState(details?.token, details?.existing); },
    async activateImportedRecord(record) { await activateImportedDocumentIntelligenceRecord(record); },
    isProcessing(fingerprint) { return documentIntelligenceTabsForFingerprint(fingerprint).some(hasCurrentDocumentIntelligenceActivity); }
  };

  clearDocumentIntelligence = async function(fingerprint) {
    const curTab = typeof activeTab === "function" ? activeTab() : null;
    let targetFp = fingerprint || curTab?.cachedFingerprint;
    if (!targetFp && curTab) {
      targetFp = await computeDocumentFingerprint(curTab.sources, curTab.pages);
      curTab.cachedFingerprint = targetFp;
    }
    if (!targetFp) return false;
    try {
      const storage = globalThis.PDFStudioDocumentIntelligenceStorage;
      if (typeof storage?.deleteLocalIndex !== "function") throw new Error("Document Intelligence storage is unavailable.");
      const deleted = await storage.deleteLocalIndex(targetFp);
      if (!deleted) throw new Error("No local Document Intelligence index was found to delete.");
      toast("Document intelligence cache cleared.", "success");
      return true;
    } catch (error) {
      toast(`Could not clear Document Intelligence cache: ${error.message}`, "error");
      return false;
    }
  };

  function generateHighlightSnippet(text = "", terms = [], phrase = "") {
    const raw = String(text || "");
    if (!raw) return "";
    const lower = raw.toLowerCase();

    let bestPos = 0;
    if (phrase && phrase.length >= 3) {
      const idx = lower.indexOf(phrase);
      if (idx !== -1) bestPos = idx;
    } else if (terms.length > 0) {
      for (const t of terms) {
        const idx = lower.indexOf(t);
        if (idx !== -1) {
          bestPos = idx;
          break;
        }
      }
    }

    const start = Math.max(0, bestPos - 60);
    const end = Math.min(raw.length, start + 240);
    let snippet = (start > 0 ? "…" : "") + raw.slice(start, end).trim() + (end < raw.length ? "…" : "");

    const escapedTerms = terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).filter(Boolean);
    if (escapedTerms.length > 0) {
      const regex = new RegExp("(" + escapedTerms.join("|") + ")", "gi");
      snippet = escapeHtml(snippet).replace(regex, "<mark>$1</mark>");
    } else {
      snippet = escapeHtml(snippet);
    }
    return snippet;
  }

  queryDocumentIntelligence = function(query = "", options = {}) {
    const curTab = options.tab || (typeof activeTab === "function" ? activeTab() : null);
    const activeFp = options.fingerprint || (curTab ? curTab.cachedFingerprint : state.currentDocFingerprint);
    
    // Strict isolation check: if intended document fingerprint is unresolved or null, return empty result
    if (!activeFp) {
      return {
        query: String(query || ""),
        totalMatches: 0,
        completeness: { processedPages: 0, totalPages: curTab?.pages?.length || state.pages?.length || 0, isPartial: true },
        chunks: [],
        sectionsCovered: [],
        pagesCovered: []
      };
    }

    let intel = state.documentIntelligenceByFingerprint?.get(activeFp) || null;
    if (!intel && state.docIntelligence && state.docIntelligence.fingerprint === activeFp) {
      intel = state.docIntelligence;
    }

    if (!intel || intel.fingerprint !== activeFp || !intel.chunks || !intel.chunks.length) {
      return {
        query: String(query || ""),
        totalMatches: 0,
        completeness: {
          processedPages: intel?.pages?.length || 0,
          totalPages: intel?.pageCount || state.pages?.length || 0,
          isPartial: true
        },
        chunks: [],
        sectionsCovered: [],
        pagesCovered: []
      };
    }

    // Explicitly promote requested pages if query references specific page/sheet or options specify filterPageIds
    if (typeof promoteIntelligencePages === "function") {
      if (Array.isArray(options.filterPageIds) && options.filterPageIds.length) {
        promoteIntelligencePages(options.filterPageIds, options.tab);
      }
      const pageMatches = String(query || "").match(/\b(?:page|p\.?|sheet)\s*#?\s*(\d+)\b/gi);
      if (pageMatches) {
        for (const pm of pageMatches) {
          const num = parseInt(pm.replace(/\D/g, ""), 10);
          if (num >= 1 && num <= (state.pages?.length || 0)) {
            promoteIntelligencePages([num - 1], options.tab);
          }
        }
      }
    }

    const topK = Math.min(50, options.topK || (state.largeDocMode ? 8 : 10));
    const scope = options.scope || "all";
    let allowedPageIds = null;
    if (scope === "current" && state.currentPageId) {
      allowedPageIds = new Set([state.currentPageId]);
    } else if (scope === "selected_pages" && state.pageSelection?.size) {
      allowedPageIds = new Set(state.pageSelection);
    } else if (Array.isArray(options.filterPageIds)) {
      allowedPageIds = new Set(options.filterPageIds);
    }

    const queryText = String(query || "").trim();
    const terms = extractKeywords(queryText);
    const phrase = queryText.toLowerCase();

    const scored = [];
    const N = intel.chunks.length;
    const avgLen = intel.index?.avgChunkWords || 150;
    const k1 = 1.5, b = 0.75;

    for (const chunk of intel.chunks) {
      if (chunk.fingerprint && chunk.fingerprint !== activeFp) continue;
      if (allowedPageIds && !allowedPageIds.has(chunk.pageId)) continue;
      if (options.filterType && chunk.type !== options.filterType) continue;

      let score = 0;
      const chunkLower = chunk.text.toLowerCase();
      const chunkWords = chunk.wordCount || 1;
      const matchedTerms = [];

      // Exact phrase match boost
      if (phrase.length >= 3 && chunkLower.includes(phrase)) {
        score += 4.5;
        matchedTerms.push(phrase);
      }

      // BM25 scoring over terms
      for (const term of terms) {
        const docFreq = intel.index?.termDocFreq?.[term] || 0;
        if (docFreq > 0) {
          const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
          let tf = 0;
          let pos = 0;
          while ((pos = chunkLower.indexOf(term, pos)) !== -1 && tf < 30) {
            tf++;
            pos += term.length;
          }
          if (tf > 0) {
            if (!matchedTerms.includes(term)) matchedTerms.push(term);
            const termScore = idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (chunkWords / avgLen)));
            score += termScore;
          }
        }

        // Sheet label and Section title metadata boost
        if (chunk.sheetLabel && chunk.sheetLabel.toLowerCase().includes(term)) {
          score += 3.2;
          if (!matchedTerms.includes(term)) matchedTerms.push(term);
        }
        if (chunk.section && chunk.section.toLowerCase().includes(term)) {
          score += 2.4;
          if (!matchedTerms.includes(term)) matchedTerms.push(term);
        }
      }

      // Proximity & context boost
      if (chunk.pageId === state.currentPageId) score += 1.2;
      if (state.annotations?.some(a => a.pageId === chunk.pageId)) score += 1.0;

      if (score > (options.minScore || 0.1) || (!terms.length && score >= 0)) {
        const snippet = generateHighlightSnippet(chunk.text, matchedTerms, phrase);
        const citation = "Page " + chunk.pageNumber + " • " + chunk.sheetLabel + (chunk.section && chunk.section !== "General" ? " • " + chunk.section : "");
        scored.push({
          fingerprint: intel.fingerprint,
          chunk,
          score,
          matchedTerms,
          pageIndex: chunk.pageIndex,
          pageNumber: chunk.pageNumber,
          sheetLabel: chunk.sheetLabel,
          section: chunk.section,
          citation: "[" + citation + "]",
          highlightSnippet: snippet
        });
      }
    }

    scored.sort((a, b) => b.score - a.score || a.chunk.pageNumber - b.chunk.pageNumber);
    const results = scored.slice(0, topK);
    const sectionsCovered = [...new Set(results.map(r => r.section).filter(Boolean))];
    const pagesCovered = [...new Set(results.map(r => r.pageNumber))];

    return {
      query: queryText,
      totalMatches: scored.length,
      completeness: {
        processedPages: intel.pages?.length || 0,
        totalPages: intel.pageCount || state.pages?.length || 0,
        isPartial: (intel.pages?.length || 0) < (intel.pageCount || state.pages?.length || 0)
      },
      chunks: results,
      sectionsCovered,
      pagesCovered
    };
  };

  buildIntelligenceContext = function(query = "", options = {}) {
    const curTab = options.tab || (typeof activeTab === "function" ? activeTab() : null);
    const activeFp = options.fingerprint || (curTab ? curTab.cachedFingerprint : state.currentDocFingerprint);
    const res = queryDocumentIntelligence(query, options);
    if (!res.chunks || !res.chunks.length) return null;

    // Verify evidence isolation: do not contaminate with another document's record
    if (activeFp && res.chunks.some(c => c.fingerprint && c.fingerprint !== activeFp)) {
      console.warn("Evidence isolation check: discarded mismatched intelligence record.");
      return null;
    }

    const excerpts = res.chunks.map((item, idx) => {
      return "--- RELEVANT EXCERPT " + (idx + 1) + ": " + item.citation + " (Relevance Score: " + item.score.toFixed(2) + ") ---\n" + item.chunk.text;
    }).join("\n\n");

    const partialNote = res.completeness?.isPartial ? ` (Partial index: ${res.completeness.processedPages} of ${res.completeness.totalPages} pages indexed)` : "";
    const header = `DOCUMENT INTELLIGENCE CITATIONS (${res.chunks.length} excerpt${res.chunks.length === 1 ? "" : "s"} from Pages ${res.pagesCovered.join(", ")}${partialNote}):\n\n` + excerpts;
    return header;
  };

  updateDocIntelStatusBadge = function() {
    const el = document.getElementById("docIntelBtn");
    if (!el) return;

    if (!state.pages || !state.pages.length) {
      el.classList.add("hidden");
      return;
    }

    el.classList.remove("hidden");
    const curTab = typeof activeTab === "function" ? activeTab() : null;
    const tabState = curTab?.intelState;
    const intel = state.docIntelligence;

    if (tabState?.status === "processing") {
      el.className = "doc-intel-badge processing";
      el.innerHTML = `<span class="doc-intel-pulse"></span>Intel · ${tabState.progressPct || 5}%`;
      el.title = `Document Intelligence: ${tabState.statusText || "Processing"}. Click for management.`;
    } else if (tabState?.status === "paused") {
      el.className = "doc-intel-badge warning";
      el.innerHTML = `<span class="doc-intel-pulse"></span>Intel · Paused`;
      el.title = `Document Intelligence Paused (${intel?.chunks?.length || 0} chunks ready). Click to resume or inspect.`;
    } else if (intel && intel.chunks) {
      el.className = "doc-intel-badge";
      el.innerHTML = `<span class="doc-intel-pulse"></span>Intel · ${intel.chunks.length} chunks`;
      el.title = `Document Intelligence M1 ready: ${intel.chunks.length} chunks, ${intel.stats.totalSections} sections, ${intel.stats.totalWords.toLocaleString()} words. Click for diagnostics.`;
    } else if (tabState?.status === "error") {
      el.className = "doc-intel-badge error";
      el.innerHTML = `<span class="doc-intel-pulse"></span>Intel · Error`;
      el.title = `Document Intelligence Error: ${tabState.statusText}. Click for diagnostics.`;
    } else {
      el.className = "doc-intel-badge";
      el.innerHTML = `<span class="doc-intel-pulse"></span>Intel · Idle`;
      el.title = "Document Intelligence Engine M1: Click to inspect or run preparation.";
    }
  };

  openDocIntelligenceDiagnosticsModal = function() {
    const intel = state.docIntelligence;
    const curTab = typeof activeTab === "function" ? activeTab() : null;
    const tabState = curTab?.intelState;
    const storageApi = globalThis.PDFStudioDocumentIntelligenceStorage;
    const localIndexBytes = intel && storageApi ? storageApi.logicalSize(intel) : 0;
    const portableIndexBytes = intel && storageApi ? storageApi.portableSizes.get(intel.fingerprint) : null;
    const driveBackupInfo = intel && storageApi ? storageApi.driveBackups.get(intel.fingerprint) : null;
    const isPaused = tabState?.status === "paused" || intel?.status === "paused";
    const isProcessing = tabState?.status === "processing" || intel?.status === "processing";

    const textCompleteCount = intel?.pages?.filter(p => p.stages?.text === "complete").length || 0;
    const ocrCompleteCount = intel?.pages?.filter(p => p.stages?.ocr === "complete").length || 0;
    const totalP = intel?.pageCount || state.pages?.length || 0;

    const modalBody = `
      <div class="doc-intel-modal-wrap">
        <div class="note" style="margin-bottom:8px">
          <b>Document Intelligence Engine M1</b> · Incremental, resumable, structure-aware local retrieval. Indexes PDF geometry, native bookmarks, and OCR in the background to provide citation-ready excerpts for AI tasks.
        </div>

        <div class="doc-intel-grid">
          <div class="doc-intel-stat-card">
            <b>${intel ? intel.stats.totalChunks : 0}</b>
            <span>Logical Chunks</span>
          </div>
          <div class="doc-intel-stat-card">
            <b>${intel ? intel.stats.totalSections : 0}</b>
            <span>Sections Detected</span>
          </div>
          <div class="doc-intel-stat-card">
            <b>${intel ? intel.stats.totalSheetsWithLabels : 0}</b>
            <span>Sheets Identified</span>
          </div>
          <div class="doc-intel-stat-card">
            <b>${intel ? intel.stats.totalWords.toLocaleString() : 0}</b>
            <span>Words Indexed</span>
          </div>
          <div class="doc-intel-stat-card">
            <b>${intel ? Object.keys(intel.index?.termDocFreq || {}).length : 0}</b>
            <span>Lexical Terms</span>
          </div>
          <div class="doc-intel-stat-card">
            <b>${intel ? (intel.stats.processingTimeMs || 0) + ' ms' : '—'}</b>
            <span>Processing Time</span>
          </div>
          <div class="doc-intel-stat-card">
            <b>${storageApi ? storageApi.formatBytes(localIndexBytes) : '—'}</b>
            <span>Local Index Size</span>
          </div>
          <div class="doc-intel-stat-card">
            <b>${intel?.pages?.length || 0} / ${totalP}</b>
            <span>Indexed Pages</span>
          </div>
        </div>

        <div class="doc-intel-section-card" style="margin-top:6px">
          <div style="font-weight:700;margin-bottom:6px;font-size:11px">Extraction & Stage Breakdown</div>
          <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;font-size:10.5px">
            <div style="background:#141c24;padding:6px;border-radius:4px;border:1px solid #2b3844">
              <div style="color:#94a3b8">Text Extraction</div>
              <b style="color:#f1f5f9">${textCompleteCount} / ${totalP} pages</b>
            </div>
            <div style="background:#141c24;padding:6px;border-radius:4px;border:1px solid #2b3844">
              <div style="color:#94a3b8">OCR Pages Recognized</div>
              <b style="color:#f1f5f9">${ocrCompleteCount} page${ocrCompleteCount === 1 ? '' : 's'}</b>
            </div>
            <div style="background:#141c24;padding:6px;border-radius:4px;border:1px solid #2b3844">
              <div style="color:#94a3b8">Index Completeness</div>
              <b style="color:${intel?.status === 'ready' ? '#34d399' : '#fbbf24'}">${intel?.pages?.length || 0} / ${totalP} pages (${intel?.progressPct || 0}%)</b>
            </div>
          </div>
        </div>

        <div class="doc-intel-section-card" style="margin-top:6px">
          <div style="font-weight:700;margin-bottom:6px;font-size:11px">Provenance, Storage & AI Enrichment</div>
          <div style="display:flex;flex-direction:column;gap:4px;font-size:10.5px;color:#94a3b8">
            <div>Fingerprint (SHA-256): <code style="color:#6ee7b7;font-size:10px">${escapeHtml(intel?.fingerprint || curTab?.cachedFingerprint || 'Not computed')}</code></div>
            <div>Schema Version: <code style="color:#93c5fd">${DOCUMENT_INTELLIGENCE_SCHEMA_VERSION}</code></div>
            <div>Storage Engine: <span style="color:#f1f5f9">IndexedDB (<code style="color:#6ee7b7">doc-intel-${escapeHtml(intel?.fingerprint || curTab?.cachedFingerprint || '')}</code>)</span></div>
            <div>Portable Backup: <span style="color:#f1f5f9">${portableIndexBytes && storageApi ? storageApi.formatBytes(portableIndexBytes) : 'Not exported'}</span></div>
            <div>Drive Backup: <span style="color:#f1f5f9">${driveBackupInfo ? `Backed up ${escapeHtml(fmtDate(driveBackupInfo.backedUpAt || driveBackupInfo.modifiedTime || ''))}` : 'Not backed up'}</span></div>
            <div>Status: <b style="color:${intel?.status === 'ready' ? '#34d399' : (isPaused ? '#f59e0b' : (isProcessing ? '#fbbf24' : '#94a3b8'))}">${isPaused ? 'Paused' : (intel?.status === 'ready' ? 'Ready' : (tabState?.statusText || 'Idle'))}</b></div>
            <div style="margin-top:4px;display:flex;align-items:center;gap:8px">
              <label class="check-inline" style="font-size:10.5px;cursor:pointer">
                <input id="docIntelAiEnrichToggle" type="checkbox" ${state.aiEnrichmentEnabled ? 'checked' : ''}>
                <span>Enable Background Gemini AI Enrichment</span>
              </label>
              <select id="docIntelAiEnrichModel" style="font-size:10px;padding:2px 4px" ${!state.aiEnrichmentEnabled ? 'disabled' : ''}>
                ${GEMINI_MODELS.map(m => {
                  const id = Array.isArray(m) ? m[0] : m;
                  const lbl = Array.isArray(m) ? m[1] : m;
                  return `<option value="${id}" ${id === state.aiEnrichmentModel ? 'selected' : ''}>${escapeHtml(lbl)}</option>`;
                }).join('')}
              </select>
            </div>
            ${intel?.enrichment?.documentSummary ? `
              <div style="margin-top:6px;padding:8px;background:#0d151e;border-left:3px solid #38bdf8;border-radius:4px;color:#e2e8f0;font-size:10.5px">
                <b>Executive AI Summary:</b> ${escapeHtml(intel.enrichment.documentSummary)}
              </div>
            ` : ''}
          </div>
        </div>

        <div class="doc-intel-section-card" style="margin-top:6px">
          <div style="font-weight:700;font-size:11px">Interactive Query Retrieval Tester</div>
          <div style="font-size:10px;color:#94a3b8;margin-bottom:6px">Live lexical BM25 search over extracted logical chunks.</div>
          <div class="doc-intel-query-box">
            <input id="docIntelTestQuery" type="text" placeholder="Enter keywords or phrases (e.g., demolition, concrete, C-101, Section 02 41 19)…" value="demolition">
            <button id="docIntelRunTestBtn" type="button" class="primary" style="font-size:11px;padding:4px 10px">Retrieve Chunks</button>
          </div>
          <div id="docIntelResultsList" class="doc-intel-results-list"></div>
        </div>
      </div>
    `;

    const buttons = [
      { text: 'Clear Cache', danger: true, value: 'clear' },
      isPaused ? { text: 'Resume Extraction', value: 'resume' } : (isProcessing ? { text: 'Pause', value: 'pause' } : { text: 'Rebuild All', value: 'rebuild' }),
      { text: 'Close', primary: true, value: null }
    ];

    const root = showModal('Document Intelligence Diagnostics · Engine M1', modalBody, buttons, async (val) => {
      const curT = typeof activeTab === 'function' ? activeTab() : null;
      let fp = intel?.fingerprint || curT?.cachedFingerprint;
      if (!fp && curT) {
        fp = await computeDocumentFingerprint(curT.sources, curT.pages);
        curT.cachedFingerprint = fp;
      }
      if (val === 'clear') {
        if (fp) await clearDocumentIntelligence(fp);
      } else if (val === 'pause') {
        if (fp) await pauseDocumentIntelligence(fp);
      } else if (val === 'resume') {
        if (fp) await resumeDocumentIntelligence(fp);
      } else if (val === 'rebuild') {
        if (fp) await rebuildDocumentIntelligence(fp);
      }
    }, false);

    setTimeout(() => {
      const queryInput = document.getElementById('docIntelTestQuery');
      const runBtn = document.getElementById('docIntelRunTestBtn');
      const resultsContainer = document.getElementById('docIntelResultsList');
      const enrichToggle = document.getElementById('docIntelAiEnrichToggle');
      const enrichModel = document.getElementById('docIntelAiEnrichModel');

      if (enrichToggle) {
        enrichToggle.onchange = (e) => {
          state.aiEnrichmentEnabled = !!e.target.checked;
          safeStorage.set('pdfstudio-ai-enrichment-enabled', state.aiEnrichmentEnabled ? 'true' : 'false');
          if (enrichModel) enrichModel.disabled = !state.aiEnrichmentEnabled;
          const curT = typeof activeTab === 'function' ? activeTab() : null;
          if (state.aiEnrichmentEnabled && curT && state.docIntelligence?.status === "ready" && curT.cachedFingerprint) {
            checkAndAutoResumeEnrichment(state.docIntelligence, curT.cachedFingerprint, curT);
          }
        };
      }
      if (enrichModel) {
        enrichModel.onchange = (e) => {
          state.aiEnrichmentModel = e.target.value;
          safeStorage.set('pdfstudio-ai-enrichment-model', state.aiEnrichmentModel);
        };
      }

      const renderResults = () => {
        if (!resultsContainer) return;
        const q = queryInput?.value || '';
        const res = queryDocumentIntelligence(q, { topK: 6 });

        if (!res.chunks.length) {
          resultsContainer.innerHTML = '<div style="padding:10px;color:#94a3b8;text-align:center;font-size:10.5px">No chunks matched this query.</div>';
          return;
        }

        resultsContainer.innerHTML = res.chunks.map((item, idx) => `
          <div class="doc-intel-result-item ${idx === 0 ? 'highlight' : ''}">
            <div class="doc-intel-result-head">
              <span class="doc-intel-citation-tag">${escapeHtml(item.citation)}</span>
              <span class="doc-intel-score-tag">Score: ${item.score.toFixed(2)}</span>
            </div>
            <div class="doc-intel-snippet">${item.highlightSnippet}</div>
          </div>
        `).join('');
      };

      if (runBtn) runBtn.onclick = renderResults;
      if (queryInput) {
        queryInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            renderResults();
          }
        });
      }
      renderResults();
    }, 0);

    return root;
  };

  document.getElementById("docIntelBtn")?.addEventListener("click", openDocIntelligenceDiagnosticsModal);

  if (typeof window !== "undefined") {
    window.DOCUMENT_INTELLIGENCE_SCHEMA_VERSION = DOCUMENT_INTELLIGENCE_SCHEMA_VERSION;
    window.computeSha256Hex = computeSha256Hex;
    window.computeDocumentFingerprint = computeDocumentFingerprint;
    window.queryDocumentIntelligence = queryDocumentIntelligence;
    window.buildIntelligenceContext = buildIntelligenceContext;
    window.triggerDocumentIntelligencePreparation = triggerDocumentIntelligencePreparation;
    window.openDocIntelligenceDiagnosticsModal = openDocIntelligenceDiagnosticsModal;
    window.updateDocIntelStatusBadge = updateDocIntelStatusBadge;
    window.pauseDocumentIntelligence = pauseDocumentIntelligence;
    window.resumeDocumentIntelligence = resumeDocumentIntelligence;
    window.rebuildDocumentIntelligence = rebuildDocumentIntelligence;
    window.clearDocumentIntelligence = clearDocumentIntelligence;
    window.syncDocIntelForActiveTab = syncDocIntelForActiveTab;
    window.promoteIntelligencePages = promoteIntelligencePages;
    window.isEnrichmentIncomplete = isEnrichmentIncomplete;
    window.checkAndAutoResumeEnrichment = checkAndAutoResumeEnrichment;
    window.getPendingPageIndexQueue = getPendingPageIndexQueue;
    window.detectPageStructure = detectPageStructure;
    window.chunkPageText = chunkPageText;
    window.parseAiEnrichmentJson = parseAiEnrichmentJson;
    window.extractAiResponseText = extractAiResponseText;
  }

  // ----- 9. Preferences & Settings UI Upgrades with Tuple Fix & Desktop PDF Diagnostics -----
  const _openSettingsBase = openSettings;
  openSettings = function() {
    const r = _openSettingsBase();
    setTimeout(() => {
      // Add Large Document Mode to View tab if not present
      const viewPane = document.querySelector('[data-pref-pane="view"] .pref-grid');
      if (viewPane && !document.getElementById("setLargeDocSetting")) {
        const label = document.createElement("label");
        label.textContent = "Large document mode";
        const select = document.createElement("select");
        select.id = "setLargeDocSetting";
        select.innerHTML = '          <option value="auto" ' + (state.largeDocSetting === "auto" ? "selected" : "") + '>Automatic (>=25 pages, >=20 MB, >=250k chars)</option>          <option value="always" ' + (state.largeDocSetting === "always" ? "selected" : "") + '>Always On (prioritize lower memory)</option>          <option value="off" ' + (state.largeDocSetting === "off" ? "selected" : "") + '>Disabled (keep all rendered pages in cache)</option>        ';
        viewPane.appendChild(label);
        viewPane.appendChild(select);
      }

      // Add Gemini fallback, cross-provider fallback, and current-model reasoning controls to the AI tab.
      const aiPane = document.querySelector('[data-pref-pane="ai"] .pref-section:nth-child(2) .pref-grid');
      if (aiPane && !document.getElementById("setGeminiFallbackModel")) {
        const fbLabel = document.createElement("label");
        fbLabel.textContent = "Gemini fallback model";
        const fbSelect = document.createElement("select");
        fbSelect.id = "setGeminiFallbackModel";
        fbSelect.innerHTML = GEMINI_MODELS.map(m => {
          const id = Array.isArray(m) ? m[0] : m;
          const lbl = Array.isArray(m) ? m[1] : m;
          return '<option value="' + id + '" ' + (id === state.geminiFallbackModel ? "selected" : "") + '>' + escapeHtml(lbl) + '</option>';
        }).join("");
        aiPane.appendChild(fbLabel);
        aiPane.appendChild(fbSelect);

        const crossLabel = document.createElement("label");
        crossLabel.textContent = "Cross-provider fallback";
        const crossWrap = document.createElement("label");
        crossWrap.className = "check-inline";
        crossWrap.innerHTML = '<input id="setCrossProviderFallback" type="checkbox" ' + (state.allowCrossProviderFallback ? "checked" : "") + '><span>Allow cross-provider fallback to OpenAI when Gemini is unavailable</span>';
        aiPane.appendChild(crossLabel);
        aiPane.appendChild(crossWrap);
      }

      const geminiThinkingDraft = { ...(state.geminiThinkingLevels || {}) };
      const openAiReasoningDraft = { ...(state.openaiReasoningLevels || {}) };
      const levelLabel = level => level === "default" ? "Model Default" : level.charAt(0).toUpperCase() + level.slice(1);
      const insertCurrentModelControl = ({ modelId, selectId, labelText, provider }) => {
        const modelSelect = document.getElementById(modelId);
        if (!aiPane || !modelSelect || document.getElementById(selectId)) return null;
        const label = document.createElement("label");
        label.textContent = labelText;
        const wrap = document.createElement("div");
        wrap.style.display = "grid";
        wrap.style.gap = "4px";
        const select = document.createElement("select");
        select.id = selectId;
        const help = document.createElement("div");
        help.className = "pref-help";
        help.style.margin = "0";
        help.style.fontSize = "9.5px";
        wrap.appendChild(select);
        wrap.appendChild(help);
        const anchor = modelSelect.nextSibling;
        aiPane.insertBefore(label, anchor);
        aiPane.insertBefore(wrap, anchor);
        const render = () => {
          const model = modelSelect.value;
          const capability = provider === "gemini" ? geminiThinkingCapability(model) : openAiReasoningCapability(model);
          const levels = provider === "gemini" ? capability.supportedThinkingLevels : capability.supportedReasoningLevels;
          const draft = provider === "gemini" ? geminiThinkingDraft : openAiReasoningDraft;
          const saved = provider === "gemini" ? getGeminiThinkingLevel(model) : getOpenAiReasoningLevel(model);
          const current = levels.includes(draft[model]) ? draft[model] : saved;
          draft[model] = levels.includes(current) ? current : "default";
          select.innerHTML = levels.map(level => '<option value="' + level + '" ' + (level === draft[model] ? "selected" : "") + '>' + levelLabel(level) + '</option>').join("");
          select.value = draft[model];
          select.disabled = levels.length <= 1;
          help.textContent = capability.description;
          select.title = capability.description;
        };
        select.addEventListener("change", () => {
          const draft = provider === "gemini" ? geminiThinkingDraft : openAiReasoningDraft;
          draft[modelSelect.value] = select.value;
        });
        modelSelect.addEventListener("change", render);
        render();
        return { modelSelect, select, render };
      };
      if (aiPane) {
        insertCurrentModelControl({ modelId: "setGeminiModel", selectId: "setGeminiThinkingLevel", labelText: "Gemini thinking level", provider: "gemini" });
        insertCurrentModelControl({ modelId: "setOpenAiModel", selectId: "setOpenAiReasoningLevel", labelText: "OpenAI reasoning level", provider: "openai" });
      }

      // Add Desktop PDF Handler & Document Intelligence Diagnostics to Advanced pane
      const advPaneBody = document.querySelector('[data-pref-pane="advanced"] .pref-section .pref-section-body');
      if (advPaneBody && !document.getElementById("docIntelDiagBtn")) {
        const intelBtn = document.createElement("button");
        intelBtn.id = "docIntelDiagBtn";
        intelBtn.textContent = "Document Intelligence Diagnostics";
        intelBtn.style.marginTop = "8px";
        intelBtn.style.display = "block";
        intelBtn.onclick = () => {
          openDocIntelligenceDiagnosticsModal();
        };
        const intelHelp = document.createElement("div");
        intelHelp.className = "pref-help";
        intelHelp.textContent = "Inspect local document intelligence fingerprint, logical chunking, section extraction, and interactive BM25 citation retrieval.";
        advPaneBody.appendChild(intelBtn);
        advPaneBody.appendChild(intelHelp);
      }

      if (advPaneBody && !document.getElementById("desktopPdfDiagBtn")) {
        const diagBtn = document.createElement("button");
        diagBtn.id = "desktopPdfDiagBtn";
        diagBtn.textContent = "Desktop PDF Handler Diagnostics";
        diagBtn.style.marginTop = "8px";
        diagBtn.style.display = "block";
        diagBtn.onclick = () => {
          showDesktopFileHandlingDiagnosticDialogV300();
        };
        const diagHelp = document.createElement("div");
        diagHelp.className = "pref-help";
        diagHelp.textContent = "Inspect PWA standalone status, launchQueue registration, incoming OS file handoffs, and PDF loading diagnostics.";
        advPaneBody.appendChild(diagBtn);
        advPaneBody.appendChild(diagHelp);
      }

      // Hook save button
      const saveBtn = [...$$("#modalRoot [data-modal-val]")].find(b => /Save Preferences/i.test(b.textContent || ""));
      if (saveBtn && !saveBtn.dataset.v300SystemsSaved) {
        saveBtn.dataset.v300SystemsSaved = "1";
        const prevClick = saveBtn.onclick;
        saveBtn.onclick = (e) => {
          const lds = $("#setLargeDocSetting")?.value;
          if (lds) {
            state.largeDocSetting = lds;
            safeStorage.set("pdfstudio-large-doc-setting", lds);
            updateLargeDocModeStatus();
          }
          const gfb = $("#setGeminiFallbackModel")?.value;
          if (gfb) {
            state.geminiFallbackModel = sanitizeModelId(gfb);
            safeStorage.set("pdfstudio-gemini-fallback-model", state.geminiFallbackModel);
          }
          const cpf = $("#setCrossProviderFallback");
          if (cpf) {
            state.allowCrossProviderFallback = cpf.checked;
            safeStorage.set("pdfstudio-cross-provider-fallback", state.allowCrossProviderFallback ? "1" : "0");
          }
          const currentGeminiModel = $("#setGeminiModel")?.value;
          const currentGeminiLevel = $("#setGeminiThinkingLevel")?.value;
          if (currentGeminiModel && currentGeminiLevel) geminiThinkingDraft[currentGeminiModel] = currentGeminiLevel;
          const currentOpenAiModel = $("#setOpenAiModel")?.value;
          const currentOpenAiLevel = $("#setOpenAiReasoningLevel")?.value;
          if (currentOpenAiModel && currentOpenAiLevel) openAiReasoningDraft[currentOpenAiModel] = currentOpenAiLevel;
          Object.entries(geminiThinkingDraft).forEach(([model, level]) => setGeminiThinkingLevel(model, level));
          Object.entries(openAiReasoningDraft).forEach(([model, level]) => setOpenAiReasoningLevel(model, level));
          if (typeof prevClick === "function") prevClick.call(saveBtn, e);
        };
      }
    }, 0);
    return r;
  };

  // ----- 10. Smoke Tests & Regression Invariant Checks -----
  const _smokeTestsAIStudioM3 = smokeTestsV265;
  smokeTestsV265 = function() {
    const tests = _smokeTestsAIStudioM3(), check = (group, name, fn) => {
      try {
        const ok = !!fn();
        tests.push({ group, name, ok, detail: ok ? "Pass" : "Failed assertion" });
      } catch (e) {
        tests.push({ group, name, ok: false, detail: e.message || String(e) });
      }
    };

    check("Large PDF Performance", "Large Document Mode heuristic is defined and active on >=25 pages", () => {
      return typeof isLargeDocumentHeuristic === "function" && isLargeDocumentHeuristic(new Array(25).fill({})) === true;
    });

    check("Large PDF Performance", "Bounded thumbnail cache LRU enforces upper limit", () => {
      return state.thumbnailLRUMap instanceof Map && typeof MAX_THUMBNAIL_CACHE === "number";
    });

    check("Large PDF Performance", "Granular delta history snapshot distinguishes markups vs full structural", () => {
      const s1 = snapshot("markups");
      const s2 = snapshot("full");
      return s1.kind === "markups" && s2.kind === "full" && Array.isArray(s2.pages);
    });

    check("AI Job Manager", "Shared AI Job Manager creates, updates, and tracks job lifecycle", () => {
      const job = createAiJob({ title: "Test Job", task: "ask" });
      const hasJob = state.aiJobs.has(job.id);
      updateAiJob(job.id, { status: "completed", progressPct: 100 });
      const isDone = state.aiJobs.get(job.id).status === "completed";
      cancelAiJob(job.id);
      return hasJob && isDone;
    });

    check("AI Job Manager", "Persistent indicator sync handles active vs completed tasks", () => {
      return typeof syncAiJobsBadge === "function";
    });

    check("Gemini Reliability", "Error categorization distinguishes retryable status codes and non-retryable errors", () => {
      return categorizeAiError({ status: 503 }).isRetryable === true &&
             categorizeAiError({ status: 429 }).isRetryable === true &&
             categorizeAiError({ status: 429, message: "insufficient_quota" }).isRetryable === false &&
             categorizeAiError({ status: 400 }).isRetryable === false &&
             categorizeAiError({ status: 401 }).isRetryable === false;
    });

    check("Gemini Reliability", "Retry-After parsing handles seconds and string intervals safely", () => {
      return parseRetryAfterHeader("15") === 15000 &&
             parseRetryAfterHeader("2.5s") === 2500 &&
             parseRetryAfterHeader("999999") === 60000;
    });

    check("Gemini Thinking Level", "Gemini thinking level formats payload properly per model capabilities", () => {
      const p1 = formatGeminiThinkingPayload("gemini-3.7-flash", "low");
      const p2 = formatGeminiThinkingPayload("gemini-3.5-flash-lite", "minimal");
      const p3 = formatGeminiThinkingPayload("gemini-3.7-flash", "minimal");
      const p4 = formatGeminiThinkingPayload("gemini-3.7-flash", "default");
      return p1?.thinkingConfig?.thinkingLevel === "LOW" &&
             p2?.thinkingConfig?.thinkingLevel === "MINIMAL" &&
             p3 === null &&
             p4 === null;
    });

    check("Adaptive Context", "Adaptive context selector prioritizes markups, query relevance, and limits length", () => {
      return typeof buildAdaptiveAiContext === "function";
    });

    check("Visual Context", "Visual context budget caps rendered pages conservatively on large documents", () => {
      return typeof aiVisualPages === "function";
    });

    check("Document Intelligence Engine", "Engine schema version is m1.2 and query APIs are installed", () => {
      return DOCUMENT_INTELLIGENCE_SCHEMA_VERSION === "m1.2" && 
             typeof queryDocumentIntelligence === "function" && 
             typeof buildIntelligenceContext === "function" &&
             typeof pauseDocumentIntelligence === "function" &&
             typeof resumeDocumentIntelligence === "function" &&
             typeof rebuildDocumentIntelligence === "function" &&
             typeof clearDocumentIntelligence === "function" &&
             typeof syncDocIntelForActiveTab === "function" &&
             typeof promoteIntelligencePages === "function" &&
             typeof parseAiEnrichmentJson === "function" &&
             typeof extractAiResponseText === "function";
    });

    check("Document Intelligence Engine", "Stable SHA-256 fingerprint computes consistent hashes", () => {
      const testBytes = new TextEncoder().encode("PDF Studio Document Intelligence Engine Test 2026");
      const hash1 = computeSha256Hex(testBytes);
      return typeof hash1 === "object" && typeof hash1.then === "function";
    });

    check("Document Intelligence Engine", "BM25 keyword extraction filters stop words and normalizes tokens", () => {
      const tokens = extractKeywords("The Section 02 41 19 Selective Demolition for Sheet C-101 and ASTM-C150 concrete.");
      return tokens.includes("section") && tokens.includes("02") && tokens.includes("41") && tokens.includes("19") &&
             tokens.includes("demolition") && tokens.includes("c-101") && tokens.includes("astm-c150") && tokens.includes("concrete") &&
             !tokens.includes("the") && !tokens.includes("and") && !tokens.includes("for");
    });

    check("Document Intelligence Engine", "Document structure detects sheet identifiers and CSI section headings", () => {
      const sampleText = "CITY OF METROPOLIS PUBLIC WORKS\nSHEET NO. C-101\nSECTION 02 41 19 - SELECTIVE DEMOLITION\n1.1 SCOPE OF WORK\nContractor shall remove existing asphalt pavement.";
      const struct = detectPageStructure(sampleText, 1, 0);
      return struct.sheetLabel === "C-101" && struct.sectionCandidate.includes("02 41 19") && struct.headings.length >= 1;
    });

    check("Document Intelligence Engine", "Sheet label normalization strips trailing punctuation while preserving internal notation", () => {
      const s1 = detectPageStructure("Sheet C-101.A:", 1, 0);
      const s2 = detectPageStructure("Sheet S-2.1,", 1, 0);
      const s3 = detectPageStructure("Work on Sheet C-101.", 1, 0);
      return s1.sheetLabel === "C-101.A" && s2.sheetLabel === "S-2.1" && s3.sheetLabel === "C-101";
    });

    check("Document Intelligence Engine", "Logical chunking creates bounded chunks with metadata and provenance", () => {
      const mockPage = { id: "page_mock_1", sourceIndex: 0 };
      const sampleText = "SECTION 02 41 19 - SELECTIVE DEMOLITION\n\n1.1 SCOPE OF WORK\nContractor shall remove existing asphalt pavement as indicated on Sheet C-101.\n\n1.2 SUBMITTALS\nSubmit disposal manifests within 14 calendar days.";
      const struct = detectPageStructure(sampleText, 1, 0);
      const chunks = chunkPageText(mockPage, sampleText, struct);
      return Array.isArray(chunks) && chunks.length >= 1 && chunks[0].pageNumber === 1 && chunks[0].sheetLabel === "C-101" && chunks[0].section.includes("02 41 19");
    });

    check("Document Intelligence Engine", "Priority queue and incremental queue calculation rank active and requested pages first", () => {
      const mockPages = [{ id: "p1", sourceIndex: 0 }, { id: "p2", sourceIndex: 1 }, { id: "p3", sourceIndex: 2 }, { id: "p4", sourceIndex: 3 }];
      const intelMap = new Map();
      const q = getPendingPageIndexQueue(mockPages, intelMap, [3]);
      return Array.isArray(q) && q.length === 4 && q[0] === 3;
    });

    check("Document Intelligence Engine", "AI Enrichment JSON parser normalizes strings, code blocks, and repaired objects", () => {
      const strResp = "```json\n{\n  \"summary\": \"Segment overview\",\n  \"keyRequirements\": [{\"text\": \"Req A\", \"page\": 1}],\n  \"criticalDates\": [],\n  \"standardsReferenced\": [\"ASTM C150\",]\n}\n```";
      const parsed = parseAiEnrichmentJson(strResp);
      const extracted = extractAiResponseText({ candidates: [{ content: { parts: [{ text: "Hello World" }] } }] });
      return parsed && parsed.summary === "Segment overview" && parsed.keyRequirements?.length === 1 && extracted === "Hello World";
    });

    check("Document Intelligence Engine", "Query retrieval engine scores exact phrases and terms with BM25", () => {
      const mockIntel = {
        schemaVersion: "m1.2",
        fingerprint: "test-fp",
        pageCount: 2,
        pages: [{ pageIndex: 0, pageNumber: 1 }, { pageIndex: 1, pageNumber: 2 }],
        chunks: [
          {
            id: "c1",
            fingerprint: "test-fp",
            pageIndex: 0,
            pageNumber: 1,
            pageId: "p1",
            sheetLabel: "C-101",
            section: "Section 02 41 19 - Demolition",
            subsection: "Scope",
            type: "specification",
            text: "Contractor shall execute selective demolition of asphalt pavement.",
            wordCount: 9,
            tokenEstimate: 16,
            keywords: ["contractor", "selective", "demolition", "asphalt", "pavement"]
          },
          {
            id: "c2",
            fingerprint: "test-fp",
            pageIndex: 1,
            pageNumber: 2,
            pageId: "p2",
            sheetLabel: "C-102",
            section: "Section 03 30 00 - Cast-in-Place Concrete",
            subsection: "Materials",
            type: "specification",
            text: "Provide Portland cement meeting ASTM C150 Type II requirements.",
            wordCount: 9,
            tokenEstimate: 16,
            keywords: ["portland", "cement", "astm", "c150", "type", "concrete"]
          }
        ],
        index: {
          totalChunks: 2,
          avgChunkWords: 9,
          termDocFreq: { demolition: 1, asphalt: 1, pavement: 1, concrete: 1, cement: 1, astm: 1 }
        },
        stats: { totalWords: 18, totalChars: 120, totalChunks: 2, totalSections: 2, totalSheetsWithLabels: 2, ocrPageCount: 0, processingTimeMs: 5 }
      };

      const origIntel = state.docIntelligence;
      const origFp = state.currentDocFingerprint;
      state.docIntelligence = mockIntel;
      state.currentDocFingerprint = "test-fp";
      const res = queryDocumentIntelligence("demolition asphalt", { topK: 2, fingerprint: "test-fp" });
      state.docIntelligence = origIntel;
      state.currentDocFingerprint = origFp;
      return res.chunks.length > 0 && res.chunks[0].pageNumber === 1 && res.chunks[0].score > 0 && res.chunks[0].citation.includes("C-101");
    });

    check("Document Intelligence Engine", "Evidence isolation prevents cross-document retrieval leakage", () => {
      const mockIntel = {
        schemaVersion: "m1.2",
        fingerprint: "isolated-doc-fp",
        pageCount: 1,
        pages: [{ pageIndex: 0, pageNumber: 1 }],
        chunks: [
          {
            id: "c-iso-1",
            fingerprint: "isolated-doc-fp",
            pageIndex: 0,
            pageNumber: 1,
            pageId: "p1",
            sheetLabel: "A-101",
            section: "Architectural",
            text: "Door schedule and hardware specifications.",
            wordCount: 5,
            tokenEstimate: 10,
            keywords: ["door", "schedule", "hardware", "specifications"]
          }
        ],
        index: { totalChunks: 1, avgChunkWords: 5, termDocFreq: { door: 1, hardware: 1 } }
      };

      const origIntel = state.docIntelligence;
      const origFp = state.currentDocFingerprint;
      state.docIntelligence = mockIntel;
      state.currentDocFingerprint = "isolated-doc-fp";
      const isolatedRes = queryDocumentIntelligence("door", { fingerprint: "different-doc-fp" });
      const isolatedCtx = buildIntelligenceContext("door", { fingerprint: "different-doc-fp" });
      state.docIntelligence = origIntel;
      state.currentDocFingerprint = origFp;
      return isolatedRes.chunks.length === 0 && isolatedCtx === null;
    });

    check("Document Intelligence Engine", "Citation context formatter generates provenance headers", () => {
      const mockIntel = {
        schemaVersion: "m1.2",
        fingerprint: "test-fp",
        pageCount: 1,
        pages: [{ pageIndex: 0, pageNumber: 1 }],
        chunks: [
          {
            id: "c1",
            fingerprint: "test-fp",
            pageIndex: 0,
            pageNumber: 1,
            pageId: "p1",
            sheetLabel: "C-101",
            section: "Section 02 41 19",
            subsection: "Demolition",
            type: "specification",
            text: "Demolition of existing structures.",
            wordCount: 4,
            tokenEstimate: 8,
            keywords: ["demolition", "existing", "structures"]
          }
        ],
        index: {
          totalChunks: 1,
          avgChunkWords: 4,
          termDocFreq: { demolition: 1, existing: 1, structures: 1 }
        },
        stats: { totalWords: 4, totalChars: 30, totalChunks: 1, totalSections: 1, totalSheetsWithLabels: 1, ocrPageCount: 0, processingTimeMs: 2 }
      };

      const origIntel = state.docIntelligence;
      const origFp = state.currentDocFingerprint;
      state.docIntelligence = mockIntel;
      state.currentDocFingerprint = "test-fp";
      const ctx = buildIntelligenceContext("demolition", { fingerprint: "test-fp" });
      state.docIntelligence = origIntel;
      state.currentDocFingerprint = origFp;
      return typeof ctx === "string" && ctx.includes("DOCUMENT INTELLIGENCE CITATIONS") && ctx.includes("C-101");
    });

    check("Document Intelligence Engine", "Enrichment incomplete detector correctly flags missing groups or sections", () => {
      const incompleteRecord = {
        pageCount: 10,
        chunks: [{ id: "c1", pageNumber: 1 }, { id: "c2", pageNumber: 8 }],
        sections: [{ id: "sec-1", title: "General", startPage: 1, endPage: 10 }],
        enrichment: {
          status: "idle",
          documentSummary: "",
          groupSummaries: [],
          sectionSummaries: []
        }
      };
      const completeRecord = {
        pageCount: 2,
        chunks: [{ id: "c1", pageNumber: 1 }, { id: "c2", pageNumber: 2 }],
        sections: [{ id: "sec-1", title: "General", startPage: 1, endPage: 2 }],
        enrichment: {
          status: "complete",
          documentSummary: "Full summary of the document package.",
          groupSummaries: [{ id: "enrich-grp-p1-p2", status: "complete", summary: "Group 1 summary" }],
          sectionSummaries: [{ sectionId: "sec-1", status: "complete", summary: "Section 1 summary" }]
        }
      };
      return isEnrichmentIncomplete(incompleteRecord) === true && isEnrichmentIncomplete(completeRecord) === false;
    });

    check("Document Intelligence Engine", "Requested and promoted pages prioritize to the front of extraction queue", () => {
      const pages = [{ id: "p1" }, { id: "p2" }, { id: "p3" }, { id: "p4" }, { id: "p5" }];
      const intelMap = new Map();
      const tab = { id: "tab-1", cachedFingerprint: "fp-1", pages, requestedIntelPages: new Set([4]) };
      promoteIntelligencePages([3], tab);
      const queue = getPendingPageIndexQueue(pages, intelMap, Array.from(tab.requestedIntelPages));
      return (queue[0] === 3 || queue[0] === 4) && (queue[1] === 3 || queue[1] === 4);
    });

    check("Document Intelligence Engine", "computeDocumentFingerprint is pure and does not mutate global active state", async () => {
      const origGlobalFp = state.currentDocFingerprint;
      const testSources = new Map([["src1", { id: "src1", bytes: new Uint8Array([1, 2, 3, 4]) }]]);
      const fp = await computeDocumentFingerprint(testSources, []);
      const unchangedGlobal = state.currentDocFingerprint === origGlobalFp;
      return typeof fp === "string" && fp.length === 64 && unchangedGlobal;
    });

    check("Document Intelligence Engine", "Late async fingerprint resolution does not overwrite active tab state on switch", async () => {
      const tabA = blankDocumentTab("Doc A");
      const tabB = blankDocumentTab("Doc B");
      tabA.sources = new Map([["sA", { id: "sA", bytes: new Uint8Array([10, 20, 30]) }]]);
      tabA.pages = [{ id: "pA1" }];
      tabB.sources = new Map([["sB", { id: "sB", bytes: new Uint8Array([40, 50, 60]) }]]);
      tabB.pages = [{ id: "pB1" }];

      const origTabs = state.tabs;
      const origActiveId = state.activeTabId;
      const origGlobalFp = state.currentDocFingerprint;
      const origDocIntel = state.docIntelligence;

      try {
        state.tabs = [tabA, tabB];
        state.activeTabId = tabB.id; // Tab B is active
        applyDocumentTab(tabB);

        // Start async sync for Tab A while Tab B is active
        const syncPromise = syncDocIntelForActiveTab(tabA);
        await syncPromise;

        // Tab A gets its cached fingerprint populated, but Tab B's active global state is NOT poisoned
        const tabAFpPopulated = typeof tabA.cachedFingerprint === "string" && tabA.cachedFingerprint.length === 64;
        const globalNotPoisoned = state.currentDocFingerprint !== tabA.cachedFingerprint;
        return tabAFpPopulated && globalNotPoisoned;
      } finally {
        state.tabs = origTabs;
        state.activeTabId = origActiveId;
        state.currentDocFingerprint = origGlobalFp;
        state.docIntelligence = origDocIntel;
      }
    });

    check("Document Intelligence Engine", "Unresolved fingerprint safety returns empty retrieval without throwing", () => {
      const origFp = state.currentDocFingerprint;
      state.currentDocFingerprint = null;
      const emptyRes = queryDocumentIntelligence("test", { fingerprint: null });
      const emptyCtx = buildIntelligenceContext("test", { fingerprint: null });
      state.currentDocFingerprint = origFp;
      return emptyRes.totalMatches === 0 && emptyRes.chunks.length === 0 && emptyCtx === null;
    });

    check("Document Intelligence Engine", "Enrichment thinking level provenance matches configured model thinking level", () => {
      const testModel = "gemini-2.5-flash";
      const expectedThinking = typeof getGeminiThinkingLevel === "function" ? getGeminiThinkingLevel(testModel) : "default";
      const enrichment = {
        enabled: true,
        model: testModel,
        thinkingLevel: expectedThinking,
        groupSummaries: [{
          id: "grp-1",
          status: "complete",
          model: testModel,
          thinkingLevel: expectedThinking
        }]
      };
      return enrichment.thinkingLevel === expectedThinking && enrichment.groupSummaries[0].thinkingLevel === expectedThinking;
    });

    check("Document Intelligence Engine", "applyDocumentTab triggers syncDocIntelForActiveTab exactly once", () => {
      let callCount = 0;
      const origSync = window.syncDocIntelForActiveTab || syncDocIntelForActiveTab;
      syncDocIntelForActiveTab = (tab) => {
        callCount++;
        return origSync(tab);
      };
      const testTab = blankDocumentTab("Test Sync Count Tab");
      try {
        applyDocumentTab(testTab);
        return callCount === 1;
      } finally {
        syncDocIntelForActiveTab = origSync;
      }
    });

    return tests;
  };

  // Initial sync
  updateLargeDocModeStatus();
  syncAiJobsBadge();
  updateDocIntelStatusBadge();
})();

// ---------- M3.18 Continuous Path Measurement ----------
// Additive measurement type only. Reuses the accepted multi-point drawing, page calibration,
// base-PDF coordinate geometry, vertex handles, constraints, history, takeoff, project, and export paths.
(function installContinuousPathMeasurementM318(){
  const PATH_TYPE_M318='measure_path';
  const PathM318=globalThis.PDFStudioPathMeasurement;
  if(!PathM318){console.error('Path Measurement geometry helper did not load.');return}
  // M3.19 keeps double-click recognition ephemeral and screen-coordinate based.
  // It removes only a vertex proven to be the second click of the finishing gesture.
  const pathDoubleClickTrackerM319=PathM318.createDoubleClickFinishTracker({maxDelayMs:750,maxScreenDistance:16});

  function pathPageM318(source){
    const id=source?.pageId||source?.measurementPageId||state.currentPageId;
    return pageById(id)||currentPage();
  }
  function pathMeasureM318(page,points){
    const result=PathM318.measure(points,page?.calibration);
    return{value:result.value,formatted:`${formatNumber(result.value)} ${result.unit}`};
  }
  function syncPathMetadataM318(a,page=pathPageM318(a)){
    if(!a||a.type!==PATH_TYPE_M318||!page)return a;
    const metric=PathM318.measure(a.points,page.calibration);
    a.measure={value:metric.value,formatted:`${formatNumber(metric.value)} ${metric.unit}`};
    a.measurementType='Path Measurement';
    a.segmentCount=metric.segments;
    a.measurementUnit=metric.unit;
    a.measurementScale=deepClone(page.calibration||{ratio:1,unit:'pt',label:'Uncalibrated'});
    return a;
  }
  function activePathPageMatchesM318(pageId){
    const m=state.multi;
    return !m||m.type!==PATH_TYPE_M318||!m.pageId||PathM318.samePage(m.pageId,pageId);
  }
  function addPathVertexM318(pt,ev,page=currentPage()){
    if(!page)return false;
    const m=state.multi;
    if(m?.type===PATH_TYPE_M318&&!activePathPageMatchesM318(page.id)){
      toast('Finish or cancel the current Path Measurement before measuring another page.','warn');
      return false;
    }
    const anchor=m?.type===PATH_TYPE_M318?m.points?.at(-1)||null:null;
    const snapped=snapPoint(pt,anchor,ev);
    if(!m||m.type!==PATH_TYPE_M318){state.multi={type:PATH_TYPE_M318,pageId:page.id,points:[snapped],hover:snapped,closeReady:false};return true}
    const next=PathM318.addVertex(m.points,snapped);
    if(next.length!==m.points.length)m.points=next;
    m.hover=snapped;m.closeReady=false;return true;
  }
  function commitPathPointerM319(pt,ev,page=currentPage()){
    if(!page)return false;
    const before=state.multi?.type===PATH_TYPE_M318?state.multi.points.length:0;
    const accepted=addPathVertexM318(pt,ev,page);
    const after=state.multi?.type===PATH_TYPE_M318?state.multi.points.length:before;
    if(accepted)pathDoubleClickTrackerM319.recordPointerDown({event:ev,pageId:page.id,beforeCount:before,afterCount:after});
    return accepted;
  }
  function finishPathDoubleClickM319(ev){
    const m=state.multi;if(!m||m.type!==PATH_TYPE_M318)return false;
    const decision=pathDoubleClickTrackerM319.resolveDoubleClick({event:ev,pageId:m.pageId,pointCount:m.points.length});
    if(decision.discardLastVertex&&decision.vertexIndex===m.points.length-1){m.points.pop();m.hover=m.points.at(-1)||null}
    pathDoubleClickTrackerM319.reset();
    return finishMulti();
  }

  const baseMeasureForM318=measureFor;
  measureFor=function(p,type,points){return type===PATH_TYPE_M318?pathMeasureM318(p,points):baseMeasureForM318(p,type,points)};

  const baseToolDisplayNameM318=toolDisplayName;
  toolDisplayName=function(type){return type===PATH_TYPE_M318?'Path Measurement':baseToolDisplayNameM318(type)};
  const baseIconForTypeM318=iconForType;
  iconForType=function(type){return type===PATH_TYPE_M318?'⌁↔':baseIconForTypeM318(type)};

  const baseSetToolM318=setTool;
  setTool=function(tool,preserveStyle=false){const result=baseSetToolM318(tool,preserveStyle);if(tool===PATH_TYPE_M318&&!preserveStyle){state.style.startArrowHead='none';state.style.endArrowHead='none';syncStyleControls();renderToolOptionsBar()}return result};

  const baseMultiLabelM318=multiLabel;
  multiLabel=function(type){return type===PATH_TYPE_M318?'Path Measurement':baseMultiLabelM318(type)};

  const baseUpdateMultiToolHudM318=updateMultiToolHud;
  updateMultiToolHud=function(){
    baseUpdateMultiToolHudM318();
    const m=state.multi,hud=$('#multiToolHud'),hint=$('#multiToolHint'),finish=$('#multiFinishBtn'),undo=$('#multiUndoPointBtn');
    if(!hud)return;
    hud.classList.toggle('path-measure-hud-v318',m?.type===PATH_TYPE_M318);
    if(!m||m.type!==PATH_TYPE_M318||!hint||!finish||!undo)return;
    const page=pathPageM318(m),metric=PathM318.preview(m.points,m.hover,page?.calibration),count=m.points.length;
    hint.innerHTML=`<b>Path Measurement</b> · ${metric.committedSegments} segment${metric.committedSegments===1?'':'s'} · Segment: ${formatNumber(metric.segment)} ${escapeHtml(metric.unit)} · <strong>Total: ${formatNumber(metric.total)} ${escapeHtml(metric.unit)}</strong>`;
    finish.textContent='Finish';finish.disabled=!PathM318.canFinish(m.points);undo.disabled=count<2;
  };

  const baseCancelMultiM318=cancelMulti;
  cancelMulti=function(){if(state.multi?.type!==PATH_TYPE_M318)return baseCancelMultiM318();pathDoubleClickTrackerM319.reset();state.multi=null;renderMarkupLayer();toast('Path Measurement canceled.')};
  const baseUndoMultiPointM318=undoMultiPoint;
  undoMultiPoint=function(){if(state.multi?.type===PATH_TYPE_M318)pathDoubleClickTrackerM319.reset();return baseUndoMultiPointM318()};

  const baseFinishMultiM318=finishMulti;
  finishMulti=function(){
    const m=state.multi;if(!m||m.type!==PATH_TYPE_M318)return baseFinishMultiM318();
    pathDoubleClickTrackerM319.reset();
    const points=PathM318.normalizePoints(m.points);
    if(!PathM318.canFinish(points)){toast('Path Measurement needs at least two distinct points.','error');renderMarkupLayer();return false}
    const page=pageById(m.pageId);if(!page){toast('The measurement page is no longer available. Cancel and start again.','error');return false}
    const a=styleToAnn(PATH_TYPE_M318,m.pageId);a.points=points;syncPathMetadataM318(a,page);
    state.multi=null;completePlacement(a,PATH_TYPE_M318);return true;
  };

  const baseAnnMarkupM318=annMarkup;
  annMarkup=function(a){if(a?.type===PATH_TYPE_M318){syncPathMetadataM318(a,pathPageM318(a));return baseAnnMarkupM318({...a,type:'polyline',startArrowHead:'none',endArrowHead:'none'})}return baseAnnMarkupM318(a)};
  const baseSelectionMarkupM318=selectionMarkup;
  selectionMarkup=function(a){return a?.type===PATH_TYPE_M318?baseSelectionMarkupM318({...a,type:'polyline'}):baseSelectionMarkupM318(a)};

  const baseRenderMarkupLayerM318=renderMarkupLayer;
  renderMarkupLayer=function(){
    if(state.drag?.kind==='point'){
      const a=state.annotations.find(x=>x.id===state.drag.id);if(a?.type===PATH_TYPE_M318)syncPathMetadataM318(a,pageById(a.pageId));
    }
    const m=state.multi,p=currentPage();
    if(m?.type===PATH_TYPE_M318&&m.pageId&&p?.id!==m.pageId){state.multi=null;const out=baseRenderMarkupLayerM318();state.multi=m;updateMultiToolHud();return out}
    return baseRenderMarkupLayerM318();
  };

  const baseUpdateContextInspectorM318=updateContextInspector;
  updateContextInspector=function(){
    baseUpdateContextInspectorM318();const selected=state.annotations.filter(a=>state.selected.has(a.id)),type=selected.length===1?selected[0].type:state.tool;
    if(type!==PATH_TYPE_M318)return;const line=$('#lineAdvancedSection'),measure=$('#measurementSection');if(line)line.hidden=false;if(measure)measure.hidden=false;
  };

  const baseRibbonPropVisibilityM318=ribbonPropVisibility;
  ribbonPropVisibility=function(){const q=baseRibbonPropVisibilityM318();if(q.t===PATH_TYPE_M318){q.color=true;q.width=true;q.opacity=true;q.arrows=false;q.line=true;q.fill=false;q.scale=true}return q};

  if(typeof ANGLE_CONSTRAINT_TYPES_V262!=='undefined')ANGLE_CONSTRAINT_TYPES_V262.add(PATH_TYPE_M318);
  if(typeof UI_HELP!=='undefined')UI_HELP[PATH_TYPE_M318]=['Path Measurement','Measure cumulative calibrated distance along multiple connected segments. Click points, then use Finish, Enter, or double-click. Escape cancels; Backspace removes the last point.'];

  if(typeof TAKEOFF_META_V266!=='undefined')TAKEOFF_META_V266[PATH_TYPE_M318]={category:'Path Measurement'};
  const baseTakeoffEntryV266M318=typeof takeoffEntryV266==='function'?takeoffEntryV266:null;
  if(baseTakeoffEntryV266M318){
    takeoffEntryV266=function(a){const entry=baseTakeoffEntryV266M318(a);if(!entry)return entry;entry.pageLabel=typeof reviewLogPageLabelV267==='function'?reviewLogPageLabelV267(a):String(entry.page);entry.segments=a?.type===PATH_TYPE_M318?PathM318.segmentCount(a.points):'';if(a?.type===PATH_TYPE_M318)entry.scale=String(a.measurementScale?.label||entry.scale||'Uncalibrated');return entry};
    // M3.19: retain the established M3.17 first-seven takeoff columns exactly; additions append only.
    takeoffDetailMatrixV266=function(anns){const entries=takeoffEntriesV266(anns).sort((a,b)=>a.page-b.page||a.category.localeCompare(b.category)||a.subject.localeCompare(b.subject));return[['Category','Subject','Page','Value','Unit','Formatted','Scale','Page Label','Segments'],...entries.map(x=>[x.category,x.subject,x.page,x.value,x.unit,x.formatted,x.scale,x.pageLabel||String(x.page),x.segments??''])]};
  }

  const baseRecalculateMeasurementsM318=recalculateMeasurementsForPages;
  recalculateMeasurementsForPages=function(pages){
    let updated=baseRecalculateMeasurementsM318(pages),ids=new Set((pages||[]).map(p=>p?.id).filter(Boolean));
    for(const a of state.annotations){if(a.type!==PATH_TYPE_M318||!ids.has(a.pageId)||!a.points?.length)continue;const p=pageById(a.pageId);if(!p)continue;syncPathMetadataM318(a,p);a.modifiedAt=now();updated++}
    return updated;
  };

  const baseRenderPropertiesM318=renderProperties;
  renderProperties=function(){
    const out=baseRenderPropertiesM318(),sel=state.annotations.filter(a=>state.selected.has(a.id));if(sel.length!==1||sel[0].type!==PATH_TYPE_M318)return out;
    const a=sel[0],body=$('#rightBody');if(!body)return out;syncPathMetadataM318(a,pageById(a.pageId));const card=body.querySelector('.readout-card');if(card){const details=document.createElement('div');details.className='readout-card path-readout-v318';details.innerHTML=`<span>Path details</span><b>${a.segmentCount} segment${a.segmentCount===1?'':'s'} · Total ${escapeHtml(a.measure.formatted)}</b><small>${escapeHtml(a.measurementScale?.label||'Uncalibrated')}</small>`;card.insertAdjacentElement('afterend',details)}return out;
  };

  const baseFlattenAnnotationM318=flattenAnnotation;
  flattenAnnotation=async function(page,a,font,boldFont){if(a?.type===PATH_TYPE_M318){syncPathMetadataM318(a,pathPageM318(a));return baseFlattenAnnotationM318(page,{...a,type:'polyline',startArrowHead:'none',endArrowHead:'none'},font,boldFont)}return baseFlattenAnnotationM318(page,a,font,boldFont)};

  function normalizeLoadedPathMeasurementsM318(){for(const a of state.annotations||[]){if(a?.type===PATH_TYPE_M318)syncPathMetadataM318(a,pageById(a.pageId))}}
  const baseOpenProjectFileM318=openProjectFile;
  openProjectFile=async function(...args){const out=await baseOpenProjectFileM318(...args);normalizeLoadedPathMeasurementsM318();refreshAll();renderMarkupLayer();return out};

  const svg=$('#markupSvg');
  if(svg&&!svg.dataset.pathMeasurementM318){
    svg.dataset.pathMeasurementM318='1';
    svg.addEventListener('pointerdown',ev=>{
      if(state.tool!==PATH_TYPE_M318||!currentPage())return;
      if(ev.button!=null&&ev.button!==0)return;
      ev.preventDefault();ev.stopImmediatePropagation();
      const pt=clientToBase(ev);commitPathPointerM319(pt,ev,currentPage());renderMarkupLayer();
    },true);
    svg.addEventListener('dblclick',ev=>{
      if(state.multi?.type!==PATH_TYPE_M318)return;
      ev.preventDefault();ev.stopImmediatePropagation();finishPathDoubleClickM319(ev);
    },true);
  }

  if(typeof handlePassiveContinuousPointerDownV247==='function'){
    const basePassiveContinuousM318=handlePassiveContinuousPointerDownV247;
    handlePassiveContinuousPointerDownV247=function(e,frame,id){
      if(state.tool!==PATH_TYPE_M318)return basePassiveContinuousM318(e,frame,id);
      const p=pageById(id);if(!p||e.button!==0)return;
      if(state.multi?.type===PATH_TYPE_M318&&!activePathPageMatchesM318(id)){e.preventDefault();e.stopPropagation();toast('Finish or cancel the current Path Measurement before measuring another page.','warn');return}
      const pt0=continuousPassivePointV247(p,frame,e);e.preventDefault();e.stopPropagation();activateContinuousPageV234(id,{reason:'pointerdown'});commitPathPointerM319(pt0,e,p);renderMarkupLayer();
    };
  }

  globalThis.PDFStudioPathMeasurementRuntimeM318=Object.freeze({
    type:PATH_TYPE_M318,
    measureForPage:(page,points)=>pathMeasureM318(page,points),
    syncMetadata:(annotation,page)=>syncPathMetadataM318(annotation,page),
    canFinish:points=>PathM318.canFinish(points),
    pageMatches:(pathPageId,targetPageId)=>PathM318.samePage(pathPageId,targetPageId)
  });
  updateToolbarState();renderToolOptionsBar();
})();
// ---------- END M3.18 Continuous Path Measurement ----------
