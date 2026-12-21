'use strict';
/* In-app PDF viewer (pdf.js, bundled in ./pdfjs so it works offline).
   Phones can't open blob PDFs in a new tab from an installed app, so we draw the pages here. */
let _pdfjs = null;
async function loadPdfJs() {
  if (!_pdfjs) {
    _pdfjs = await import('./pdfjs/pdf.min.mjs');
    _pdfjs.GlobalWorkerOptions.workerSrc = new URL('./pdfjs/pdf.worker.min.mjs', location.href).href;
  }
  return _pdfjs;
}
async function viewPdf(title, blob, actions) {
  openReader(title, `<div class="rbody pdfwrap"><div id="pdfv" class="pdfv"><div class="empty">Opening…</div></div></div>`, actions);
  const box = document.getElementById('pdfv');
  try {
    const lib = await loadPdfJs();
    const doc = await lib.getDocument({data: new Uint8Array(await blob.arrayBuffer())}).promise;
    if (!document.getElementById('pdfv')) return;
    box.innerHTML = `<div class="tiny mute" style="text-align:center;margin:4px 0 8px">${doc.numPages} page${doc.numPages === 1 ? '' : 's'} · pinch to zoom</div>`;
    const first = await doc.getPage(1); const vp1 = first.getViewport({scale: 1});
    const w = Math.min(box.clientWidth || window.innerWidth - 24, 900);
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const c = document.createElement('canvas'); c.className = 'pdfpage'; c.dataset.n = i;
      c.style.width = w + 'px'; c.style.height = Math.round(w * vp1.height / vp1.width) + 'px';
      box.appendChild(c); pages.push(c);
    }
    const draw = async c => {
      if (c.dataset.done) return; c.dataset.done = '1';
      const pg = await doc.getPage(+c.dataset.n); const v0 = pg.getViewport({scale: 1});
      const scale = w / v0.width * Math.min(window.devicePixelRatio || 1, 2);
      const vp = pg.getViewport({scale}); c.width = vp.width; c.height = vp.height;
      c.style.height = Math.round(w * v0.height / v0.width) + 'px';
      await pg.render({canvasContext: c.getContext('2d'), viewport: vp}).promise;
    };
    const io = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) draw(e.target) }, {root: box.closest('.rbody') || null, rootMargin: '600px 0px'});
    pages.forEach(c => io.observe(c));
  } catch (e) {
    console.warn(e);
    box.innerHTML = `<div class="empty">Couldn't show this PDF here (${esc(e.message || e)}). Use <b>Save</b> above to open it in another app.</div>`;
  }
}
