(() => {
  'use strict';
  const root = document.documentElement;
  root.classList.add('pwa-runtime');
  const body = document.body;
  const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
  body.classList.toggle('pwa-installed', isStandalone());

  let installPrompt = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; updateInstallLabel(); });
  window.addEventListener('appinstalled', () => { installPrompt = null; body.classList.add('pwa-installed'); updateInstallLabel(); });

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => navigator.serviceWorker.register('./service-worker.js', { updateViaCache: 'none' }).catch(err => console.warn('PWA service worker', err)));
  }

  const html = `
    <div id="mobileBackdropV300" aria-hidden="true"></div>
    <nav id="mobileNavV300" class="mobile-only-v300" aria-label="PDF Studio mobile navigation">
      <button class="mobile-nav-btn-v300" data-mobile-action="open" type="button"><span class="mobile-nav-icon-v300">＋</span><span>Open</span></button>
      <button class="mobile-nav-btn-v300" data-mobile-action="pages" type="button"><span class="mobile-nav-icon-v300">▤</span><span>Pages</span></button>
      <button class="mobile-nav-btn-v300" data-mobile-action="tools" type="button"><span class="mobile-nav-icon-v300">✎</span><span>Tools</span></button>
      <button class="mobile-nav-btn-v300" data-mobile-action="markups" type="button"><span class="mobile-nav-icon-v300">☷</span><span>Markups</span></button>
      <button class="mobile-nav-btn-v300" data-mobile-action="more" type="button"><span class="mobile-nav-icon-v300">•••</span><span>More</span></button>
    </nav>
    <section id="mobileMoreSheetV300" aria-label="More PDF Studio actions">
      <div class="mobile-sheet-title-v300">More</div>
      <div class="mobile-more-grid-v300">
        <button class="mobile-more-action-v300" data-proxy-id="docChatBtn" type="button"><b>▣</b><span>Document Chat</span></button>
        <button class="mobile-more-action-v300" data-proxy-id="summaryBtn" type="button"><b>AI</b><span>AI Review</span></button>
        <button class="mobile-more-action-v300" data-proxy-id="imageReviewBtn" type="button"><b>▧</b><span>Image AI</span></button>
        <button class="mobile-more-action-v300" data-proxy-id="ocrBtn" type="button"><b>OCR</b><span>Recognize text</span></button>
        <button class="mobile-more-action-v300" data-proxy-id="overlayBtn" type="button"><b>⇄</b><span>Compare</span></button>
        <button class="mobile-more-action-v300" data-proxy-id="saveProjectBtn" type="button"><b>◇</b><span>Save Project</span></button>
        <button class="mobile-more-action-v300" data-proxy-id="openProjectBtn" type="button"><b>◆</b><span>Open Project</span></button>
        <button class="mobile-more-action-v300" data-proxy-id="exportBtn" type="button"><b>↓</b><span>Download PDF</span></button>
        <button class="mobile-more-action-v300" data-proxy-id="settingsBtn" type="button"><b>⚙</b><span>Settings</span></button>
        <button class="mobile-more-action-v300" id="pwaInstallBtnV300" type="button"><b>⌂</b><span>Install App</span></button>
      </div>
      <div class="mobile-install-note-v300" id="pwaConnectionV300"></div>
    </section>
    <section id="pwaInstallSheetV300" aria-label="Install PDF Studio">
      <div class="mobile-sheet-title-v300">Install PDF Studio</div>
      <div id="pwaInstallBodyV300"></div>
      <div class="mobile-install-actions-v300"><button id="pwaInstallCloseV300" type="button">Close</button><button id="pwaInstallNativeV300" class="primary" type="button" hidden>Install</button></div>
    </section>`;
  document.body.insertAdjacentHTML('beforeend', html);

  const sheetClasses = ['mobile-left-open','mobile-tools-open','mobile-marks-open','mobile-more-open'];
  function closeDocumentChat(){
    if (!body.classList.contains('doc-chat-open')) return;
    const close = document.getElementById('docChatCloseBtn');
    if (close) close.click(); else body.classList.remove('doc-chat-open');
  }
  function closeMobileSheets(keep=''){
    sheetClasses.forEach(c => { if (c !== keep) body.classList.remove(c); });
    if (!keep && body.classList.contains('right-open')) {
      const close = document.getElementById('closeRightBtn');
      if (close) close.click(); else body.classList.remove('right-open');
    }
    syncNav();
  }
  function toggleSheet(cls){
    const willOpen = !body.classList.contains(cls);
    if (willOpen) closeDocumentChat();
    closeMobileSheets(cls);
    body.classList.toggle(cls, willOpen);
    if (willOpen && cls !== 'mobile-more-open' && body.classList.contains('right-open')) {
      const close = document.getElementById('closeRightBtn'); if (close) close.click(); else body.classList.remove('right-open');
    }
    syncNav();
  }
  function syncNav(){
    document.querySelectorAll('[data-mobile-action]').forEach(b => {
      const a = b.dataset.mobileAction;
      const cls = a === 'pages' ? 'mobile-left-open' : a === 'tools' ? 'mobile-tools-open' : a === 'markups' ? 'mobile-marks-open' : a === 'more' ? 'mobile-more-open' : '';
      b.classList.toggle('active', !!cls && body.classList.contains(cls));
    });
  }

  document.getElementById('mobileBackdropV300')?.addEventListener('click', () => closeMobileSheets());
  document.getElementById('mobileNavV300')?.addEventListener('click', e => {
    const btn = e.target.closest('[data-mobile-action]'); if (!btn) return;
    const action = btn.dataset.mobileAction;
    if (action === 'open') { closeDocumentChat(); closeMobileSheets(); document.getElementById('openBtn')?.click(); }
    if (action === 'pages') toggleSheet('mobile-left-open');
    if (action === 'tools') toggleSheet('mobile-tools-open');
    if (action === 'markups') toggleSheet('mobile-marks-open');
    if (action === 'more') toggleSheet('mobile-more-open');
  });
  document.getElementById('mobileMoreSheetV300')?.addEventListener('click', e => {
    const proxy = e.target.closest('[data-proxy-id]'); if (!proxy) return;
    const target = document.getElementById(proxy.dataset.proxyId);
    closeMobileSheets(); target?.click();
  });

  // Selecting a drawing tool closes the tool drawer but leaves contextual properties available.
  document.getElementById('mainToolRibbon')?.addEventListener('click', e => {
    if (e.target.closest('.ribbon-tool-btn')) setTimeout(() => { body.classList.remove('mobile-tools-open'); syncNav(); }, 20);
  });

  function updateInstallLabel(){
    const label = document.querySelector('#pwaInstallBtnV300 span');
    if (!label) return;
    label.textContent = isStandalone() ? 'Installed' : 'Install App';
  }
  function updateConnection(){
    const el = document.getElementById('pwaConnectionV300'); if (!el) return;
    el.textContent = navigator.onLine ? 'Online · app shell is available for offline launch after first load.' : 'Offline · local app shell active. Online AI services remain unavailable.';
  }
  window.addEventListener('online', updateConnection); window.addEventListener('offline', updateConnection); updateConnection(); updateInstallLabel();

  async function openInstall(){
    closeMobileSheets();
    const sheet = document.getElementById('pwaInstallSheetV300');
    const content = document.getElementById('pwaInstallBodyV300');
    const native = document.getElementById('pwaInstallNativeV300');
    if (!sheet || !content || !native) return;
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    if (isStandalone()) {
      content.innerHTML = '<div class="mobile-install-note-v300">PDF Studio is already running as an installed app on this device.</div>'; native.hidden = true;
    } else if (installPrompt) {
      content.innerHTML = '<div class="mobile-install-note-v300">Install PDF Studio so it launches from your Home Screen or app launcher in its own window.</div>'; native.hidden = false;
    } else if (ios) {
      content.innerHTML = '<div class="mobile-install-note-v300">On iPhone or iPad:</div><div class="pwa-install-step-v300"><div class="pwa-install-num-v300">1</div><div>Open this site in Safari and tap the <b>Share</b> button.</div></div><div class="pwa-install-step-v300"><div class="pwa-install-num-v300">2</div><div>Choose <b>Add to Home Screen</b>.</div></div><div class="pwa-install-step-v300"><div class="pwa-install-num-v300">3</div><div>Turn on <b>Open as Web App</b> if shown, then tap <b>Add</b>.</div></div>'; native.hidden = true;
    } else {
      content.innerHTML = '<div class="mobile-install-note-v300">Use Chrome or Edge and choose <b>Install app</b>. Installation is available when PDF Studio is served over HTTPS.</div><div class="pwa-install-step-v300"><div class="pwa-install-num-v300">PDF</div><div>On supported Chromium desktop browsers, the installed PDF Studio registers as a PDF file handler. After installation, use your operating system&#39;s <b>Default apps</b> / <b>Open with</b> controls to make PDF Studio the default for <code>.pdf</code> files.</div></div>'; native.hidden = true;
    }
    sheet.classList.add('open');
  }
  document.getElementById('pwaInstallBtnV300')?.addEventListener('click', openInstall);
  document.getElementById('pwaInstallCloseV300')?.addEventListener('click', () => document.getElementById('pwaInstallSheetV300')?.classList.remove('open'));
  document.getElementById('pwaInstallNativeV300')?.addEventListener('click', async () => {
    if (!installPrompt) return; const p = installPrompt; installPrompt = null; await p.prompt(); await p.userChoice; document.getElementById('pwaInstallSheetV300')?.classList.remove('open'); updateInstallLabel();
  });

  // Reconcile UI if crossing the phone breakpoint through rotation / Stage Manager.
  const mq = matchMedia('(max-width:700px)');
  const reconcile = () => { if (!mq.matches) { closeMobileSheets(); document.getElementById('pwaInstallSheetV300')?.classList.remove('open'); } };
  mq.addEventListener?.('change', reconcile); window.addEventListener('orientationchange', () => setTimeout(reconcile, 80));

  // Preserve the legacy self-contained HTML escape hatch after modularization.
  // The old v2.x builder cloned inline CSS/JS; v3.0 must explicitly inline the local modules first.
  if (typeof buildFullyOfflineCopy === 'function') {
    buildFullyOfflineCopy = async function(){
      try{
        if (typeof toast === 'function') toast('Preparing standalone compatibility copy…');
        const getText = async path => { const r = await fetch(path, {cache:'no-store'}); if(!r.ok) throw new Error(`Could not read ${path}`); return r.text(); };
        const [pdfjs,worker,pdflib,baseCss,mobileCss,buildSource,appSource,storageSource,chatSource,shellSource] = await Promise.all([
          getEngineText('pdfjs',ENGINE_URLS.pdfjs),getEngineText('worker',ENGINE_URLS.worker),getEngineText('pdflib',ENGINE_URLS.pdflib),
          getText('assets/app.css'),getText('assets/mobile-pwa.css'),getText('assets/build-info.js'),getText('assets/app.js'),getText('assets/document-intelligence-storage.js'),getText('assets/document-chat.js'),getText('assets/pwa-shell.js')
        ]);
        const clone=document.documentElement.cloneNode(true);
        clone.querySelectorAll('link[rel="stylesheet"],link[rel="manifest"],link[rel="apple-touch-icon"],script[src]').forEach(x=>x.remove());
        ['mobileBackdropV300','mobileNavV300','mobileMoreSheetV300','pwaInstallSheetV300'].forEach(id=>clone.querySelector('#'+id)?.remove());
        clone.querySelector('#modalRoot')?.replaceChildren();clone.querySelector('#toastWrap')?.replaceChildren();clone.querySelector('#contextRoot')?.replaceChildren();
        clone.querySelector('body')?.classList.remove('doc-chat-open');clone.querySelector('#docChatPanel')?.setAttribute('aria-hidden','true');clone.querySelector('#docChatMessages')?.replaceChildren();if(clone.querySelector('#docChatInput'))clone.querySelector('#docChatInput').value='';
        clone.querySelector('#importProgressOverlay')?.classList.add('hidden');
        clone.querySelector('#leftContent')?.replaceChildren();clone.querySelector('#marksBody')?.replaceChildren();clone.querySelector('#textLayer')?.replaceChildren();clone.querySelector('#searchHighlightLayer')?.replaceChildren();clone.querySelector('#markupSvg')?.replaceChildren();
        const cs=clone.querySelector('#continuousStack');if(cs){cs.replaceChildren();cs.classList.add('hidden')}
        clone.querySelector('#tabsList')?.replaceChildren();clone.querySelector('#toolOptionsBar')?.setAttribute('aria-hidden','true');clone.querySelector('#pageWrap')?.classList.add('hidden');clone.querySelector('#emptyState')?.classList.remove('hidden');
        if(clone.querySelector('#docTitle'))clone.querySelector('#docTitle').textContent='No document';
        const style=document.createElement('style');style.textContent=baseCss+'\n'+mobileCss;clone.querySelector('head').appendChild(style);
        const addEngine=(id,txt)=>{const sc=document.createElement('script');sc.id='embedded-'+id;sc.type='application/octet-stream';sc.dataset.encoding='base64';sc.textContent=bytesToBase64(new TextEncoder().encode(txt));clone.querySelector('head').appendChild(sc)};
        addEngine('pdfjs',pdfjs);addEngine('worker',worker);addEngine('pdflib',pdflib);
        const buildTag=document.createElement('script');buildTag.textContent=buildSource;clone.querySelector('body').appendChild(buildTag);
        const appTag=document.createElement('script');appTag.textContent=appSource;clone.querySelector('body').appendChild(appTag);
        const storageTag=document.createElement('script');storageTag.textContent=storageSource;clone.querySelector('body').appendChild(storageTag);
        const chatTag=document.createElement('script');chatTag.textContent=chatSource;clone.querySelector('body').appendChild(chatTag);
        const shellTag=document.createElement('script');shellTag.textContent=shellSource;clone.querySelector('body').appendChild(shellTag);
        const standalone='<!doctype html>\n'+clone.outerHTML;
        downloadBlob(new Blob([standalone],{type:'text/html'}),'PDF_Studio_Engineering_v3.0_Standalone_Compatibility.html');
        if (typeof toast === 'function') toast('Standalone compatibility copy created.','success');
      }catch(e){
        console.warn('Standalone compatibility copy',e);
        if (typeof toast === 'function') toast(`Could not build compatibility copy: ${e.message}`,'error');
      }
    };
  }
})();
