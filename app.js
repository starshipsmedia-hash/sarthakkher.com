/* ===== CONFIG — fill these in before launch ===== */
const CONFIG = {
  email: 'hello@sarthakkher.com',          // TODO: real inbox
  calendly: '',                             // TODO: e.g. https://calendly.com/sarthakkher/20min
  igCropTop: -54,                           // px to hide the Instagram embed header
};

const D = window.SITE_DATA;
const $ = s => document.querySelector(s);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
document.documentElement.style.setProperty('--igtop', CONFIG.igCropTop + 'px');

/* ---------- curation (open the site with ?curate to remove posts) ---------- */
const IS_LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);   // editing only works on your Mac
const PARAMS = new URLSearchParams(location.search);
const EDIT = IS_LOCAL && (PARAMS.has('edit') || PARAMS.has('arrange'));   // ?edit = x on everything, ?arrange = same page, opened in Rearrange
const CURATE = IS_LOCAL && (EDIT || PARAMS.has('curate'));    // ?curate = posts only
const HIDDEN = new Set(window.HIDDEN_IDS || []);
const HIDDEN_SLIDES = new Set(window.HIDDEN_SLIDES || []);   // single carousel photos, 'code/number'
let hideRemoved = false, arranging = false;
/* removed things disappear right away in edit mode (Undo brings them back);
   the "Show removed" button shows them faded, to restore one */
let showOld = false;
/* saved video order (order.js); anything not listed keeps its usual place at the end */
const SAVED_ORDER = { work: [], shorts: [], photos: [], ...(window.POST_ORDER || {}) };
function sortSaved(list, name) {
  const at = new Map(SAVED_ORDER[name].map((id, i) => [id, i]));
  return list.sort((a, b) => (at.get(a.id) ?? Infinity) - (at.get(b.id) ?? Infinity) || 0);
}
const pub = id => !HIDDEN.has(id);

/* ---------- text edits (texts.js): click any text in ?edit to change it ----------
   Page text is keyed by its original HTML, so it survives layout changes; video titles by "video:<id>". */
const TEXTS = { ...(window.TEXT_EDITS || {}) };
const norm = h => h.replace(/\s+/g, ' ').trim();
const INLINE = new Set(['EM', 'I', 'B', 'STRONG', 'BR', 'SPAN', 'SMALL', 'SUP', 'SUB', 'U']);
function cleanHTML(h) {   // keep only simple formatting tags
  const t = document.createElement('template'); t.innerHTML = h;
  (function walk(n) { [...n.childNodes].forEach(c => {
    if (c.nodeType === 3) return;
    if (c.nodeType !== 1 || !INLINE.has(c.tagName)) { c.replaceWith(...(c.nodeType === 1 ? [document.createTextNode(c.textContent)] : [])); return; }
    [...c.attributes].forEach(a => a.name !== 'class' && c.removeAttribute(a.name)); walk(c);
  }); })(t.content);
  return norm(t.innerHTML.replace(/&nbsp;/g, ' '));
}
const isTextBlock = e => e.textContent.trim() && [...e.querySelectorAll('*')].every(c => INLINE.has(c.tagName));
const textBlocks = [...document.body.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,a,button,label,span,small,figcaption,dt,dd,blockquote,em,b,strong')]
  .filter(e => !e.closest('script,style,template,select,option,.roles') && isTextBlock(e) && !(e.parentElement && isTextBlock(e.parentElement) && e.parentElement.closest('h1,h2,h3,h4,h5,h6,p,li,a,button,label,span,small,figcaption,dt,dd,blockquote,em,b,strong')));
textBlocks.forEach(e => { e._tkey = norm(e.innerHTML); if (TEXTS[e._tkey] != null) e.innerHTML = TEXTS[e._tkey]; });
function saveText(key, html) {
  if (html == null) delete TEXTS[key]; else TEXTS[key] = html;
  save('/api/text', () => ({ key, html }));
}
/* make one element editable; onSave(newHTML or null to go back to the original) */
function editable(e, keyArg, origArg, onSave) {
  if (!EDIT) return e;
  const K = () => typeof keyArg === 'function' ? keyArg() : keyArg, O = () => typeof origArg === 'function' ? origArg() : origArg;
  e.contentEditable = 'true';
  e.spellcheck = true; e.classList.add('txt-edit'); e.title = 'Click to edit text';
  e.addEventListener('click', ev => { ev.stopPropagation(); ev.preventDefault(); });
  e.addEventListener('keydown', ev => {
    if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); e.blur(); }
    if (ev.key === 'Escape') { ev.stopPropagation(); e.innerHTML = TEXTS[K()] ?? O(); e.blur(); }
  });
  e.addEventListener('paste', ev => { ev.preventDefault(); document.execCommand('insertText', false, ev.clipboardData.getData('text/plain')); });
  e.addEventListener('blur', () => {
    const key = K(), original = O(), h = cleanHTML(e.innerHTML), was = TEXTS[key] ?? original;
    if (h === norm(was)) return;
    const back = h === norm(original) || !h;
    if (!h) e.innerHTML = original;
    saveText(key, back ? null : h); onSave && onSave(back ? null : h);
  });
  return e;
}
textBlocks.forEach(e => editable(e, e._tkey, e._tkey));
const plainText = h => new DOMParser().parseFromString(h.replace(/<[^>]+>/g, ''), 'text/html').body.textContent;   // saved title HTML -> plain text (&amp; -> &)
const vTitle = (id, t) => TEXTS['video:' + id] != null ? plainText(TEXTS['video:' + id]) : t;

/* ---------- removable page elements ----------
   key -> { label, sel, also, pos }. Removed keys are saved in removed-elements.js. */
const GONE = new Set(window.REMOVED_ELEMENTS || []);
const slug = t => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const UI = new Map();
const ui = (key, label, sel, opt = {}) => UI.set(key, { label, sel, ...opt });
const uiStyle = document.head.appendChild(document.createElement('style'));
function applyElements() {
  const selsOf = keys => keys.map(k => UI.get(k) || (k.startsWith('css:') ? { sel: k.slice(4) } : null)).filter(Boolean).flatMap(u => [u.sel, u.also]).filter(Boolean).join(',');
  const sels = selsOf([...GONE]);
  const showing = EDIT && !hideRemoved && showOld;
  const faded = showing ? sels : '', gone = showing ? '' : sels;
  uiStyle.textContent = (gone ? `:is(${gone}){display:none!important}` : '') + (faded ? `:is(${faded}){opacity:.18!important}` : '');
  // a hidden required field would block the form, so switch removed fields off
  document.querySelectorAll('#inquiry input,#inquiry select,#inquiry textarea').forEach(f => { f.disabled = !!sels && !!f.closest(sels); });
}
const keep = id => !HIDDEN.has(id) || (CURATE && !hideRemoved && showOld);
function curatable(tile, id) {
  if (!CURATE) return tile;
  tile.dataset.cid = id; tile.classList.toggle('removed', HIDDEN.has(id));
  const x = el('span', 'cx'); x.setAttribute('role', 'button'); x.title = 'Remove / restore';
  x.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); toggleHidden(id); });
  x.addEventListener('pointerdown', e => e.stopPropagation());   // not a drag in Rearrange
  tile.appendChild(x); return tile;
}

/* ---------- see-through play button on every video: shines when it comes into view ---------- */
const playBtn = () => el('div', 'play', '<i></i>');
const shineIO = new IntersectionObserver(es => es.forEach(e => {
  const p = e.target.querySelector('.play'); if (!p) return;
  if (e.isIntersecting) { p.classList.remove('shine'); void p.offsetWidth; p.classList.add('shine'); }
}), { threshold: 0.6 });

/* ---------- thumbnails ---------- */
/* edit mode, Home Tours only: "Thumbnail" button, opens the frame picker (cover.html) on top of the page */
function thumbButton(box, v) {
  if (!EDIT || !v.id.startsWith('hometours-')) return;
  const b = el('span', 'thbtn', 'Thumbnail'); b.setAttribute('role', 'button'); b.title = 'Pick a frame for the thumbnail';
  b.addEventListener('pointerdown', e => e.stopPropagation());   // not a drag in Rearrange
  b.addEventListener('click', e => {
    e.stopPropagation(); e.preventDefault();
    const o = el('div', 'th-pop'), f = document.createElement('iframe');
    f.src = `cover.html?id=${encodeURIComponent(v.id)}&title=${encodeURIComponent(v.title)}`;
    const onMsg = m => {
      if (m.source !== f.contentWindow || m.origin !== location.origin) return;
      if (m.data === 'close') close();
      else if (m.data === 'saved') box.querySelector('img').src = `covers/${v.id}.jpg?t=${Date.now()}`;
    };
    const close = () => { removeEventListener('message', onMsg); o.remove(); };
    addEventListener('message', onMsg);
    o.addEventListener('click', x => { if (x.target === o) close(); });
    o.appendChild(f); document.body.appendChild(o); f.focus();
  });
  box.appendChild(b);
}
function ytThumb(img, id, vertical) {
  const order = vertical ? ['oardefault', 'oar2', 'hqdefault'] : ['maxresdefault', 'sddefault', 'hqdefault'];
  let i = 0;
  const next = () => { if (i < order.length) img.src = `https://i.ytimg.com/vi/${id}/${order[i++]}.jpg`; };
  img.addEventListener('error', next);
  img.addEventListener('load', () => { if (img.naturalWidth <= 120) next(); });
  next();
}
const igEmbed = code => `https://www.instagram.com/p/${code}/embed/`;
/* Instagram tiles just open the post on Instagram (not in edit/rearrange mode) */
const openIG = code => { if (CURATE || arranging) return; window.open(`https://www.instagram.com/p/${code}/`, '_blank', 'noopener'); };

/* lazy-mount iframes when near the viewport */
const lazyIO = new IntersectionObserver(entries => {
  entries.forEach(en => {
    if (!en.isIntersecting) return;
    const box = en.target; lazyIO.unobserve(box);
    const f = document.createElement('iframe');
    f.src = box.dataset.src; f.loading = 'lazy'; f.scrolling = 'no'; f.title = 'Instagram post';
    f.setAttribute('allowtransparency', 'true');
    f.onload = () => box.classList.remove('skeleton');
    box.appendChild(f);
  });
}, { rootMargin: '600px 0px' });
function igCrop(code, src) {
  /* saved cover image (covers/<code>.jpg); falls back to Instagram's embed if there isn't one */
  const box = el('div', 'igcrop skeleton');
  const img = new Image(); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.className = 'igcover';
  img.onload = () => box.classList.remove('skeleton');
  img.onerror = () => { img.remove(); box.classList.remove('has-cover'); box.dataset.src = igEmbed(code); lazyIO.observe(box); };
  img.src = src || `covers/${code}.jpg`;
  box.classList.add('has-cover'); box.appendChild(img); return box;
}

/* Instagram videos saved on the site (clips/<code>.mp4, listed in clips.js) play like normal videos */
const CLIPS = new Set(window.CLIP_FILES || []);
const clipSrc = code => `clips/${code}.mp4`;

/* ---------- hover-to-play previews (YouTube, or a saved Instagram clip) ----------
   Desktop: plays muted while the pointer is over a tile.
   Touch screens: plays the tile that sits in the middle of the screen. */
const CAN_HOVER = matchMedia('(hover: hover) and (pointer: fine)').matches;
let activePrev = null;
function attachPreview(tile, host, id, opts = {}) {
  let timer, frame;
  const start = () => {
    clearTimeout(timer);
    if (arranging) return;
    timer = setTimeout(() => {
      if (frame) return;
      if (activePrev && activePrev !== stop) activePrev();
      activePrev = stop;
      if (opts.mp4) {
        frame = document.createElement('video');
        frame.className = 'hoverplay clip';
        Object.assign(frame, { muted: true, loop: true, playsInline: true, autoplay: true, src: opts.mp4 });
        if (opts.start) frame.currentTime = opts.start;
        frame.addEventListener('playing', () => frame && frame.classList.add('on'), { once: true });
        host.appendChild(frame); tile.classList.add('previewing');
        frame.play().catch(() => {});
        return;
      }
      frame = document.createElement('iframe');
      frame.className = 'hoverplay' + (opts.cls ? ' ' + opts.cls : '');
      frame.allow = 'autoplay; encrypted-media';
      frame.tabIndex = -1;
      frame.src = `https://www.youtube.com/embed/${id}?autoplay=1&mute=1&controls=0&loop=1&playlist=${id}&playsinline=1&rel=0&modestbranding=1&iv_load_policy=3&disablekb=1&fs=0${opts.start ? '&start=' + opts.start : ''}`;
      frame.onload = () => setTimeout(() => frame && frame.classList.add('on'), 700);   // wait out YouTube's loading spinner
      host.appendChild(frame);
      const me = frame; setTimeout(() => me.classList.add('on'), 1500);   // onload is unreliable for the YT player
      tile.classList.add('previewing');
    }, CAN_HOVER ? 200 : 600);
  };
  function stop() { clearTimeout(timer); if (frame) { frame.remove(); frame = null; } tile.classList.remove('previewing'); if (activePrev === stop) activePrev = null; }
  if (CAN_HOVER) { tile.addEventListener('mouseenter', start); tile.addEventListener('mouseleave', stop); }
  /* phones: no scroll-triggered previews. Every extra YouTube player that loads makes YouTube more likely to ask visitors to sign in */
}
const centerIO = new IntersectionObserver(es => es.forEach(e => e.target._prev && (e.isIntersecting ? e.target._prev.start() : e.target._prev.stop())),
  { rootMargin: '-40% 0px -40% 0px' });

/* infinite scroll that hands back to a button after a cap, so the page still has an end */
/* every section starts folded to about two screens: "Show more" opens the next batch, "Show less" folds it back */
const SMALL = () => innerWidth <= 720;
function lessBtn(moreBtn, section, reset) {
  let b = moreBtn.parentNode.querySelector('.less-btn');
  if (!b) {
    b = el('button', 'btn btn-ghost less-btn', 'Show less'); b.type = 'button';
    b.onclick = () => { reset(); jumpTo($(section), 'start'); };
    moreBtn.parentNode.appendChild(b);
  }
  return b;
}
function paintMore(moreBtn, shown, total, first, section, reset) {
  moreBtn.style.display = shown >= total ? 'none' : '';
  moreBtn.textContent = `Show more (${total - shown})`;
  lessBtn(moreBtn, section, reset).style.display = !CURATE && shown > first ? '' : 'none';
}
function autoLoad(btn, ok) { new IntersectionObserver(es => es.forEach(e => e.isIntersecting && !jumping && btn.offsetParent && ok() && btn.click()), { rootMargin: '300px' }).observe(btn); }

/* in-page links (#book etc.): hold off loading more posts while jumping, then land exactly on the section */
let jumping = false;
function jumpTo(target, block = 'start') {
  if (!target) return;
  jumping = true;
  const y = () => block === 'center'
    ? target.getBoundingClientRect().top + scrollY - (innerHeight - target.offsetHeight) / 2
    : target.getBoundingClientRect().top + scrollY - 72;
  scrollTo({ top: y(), behavior: 'smooth' });
  const settle = () => { if (Math.abs(y() - scrollY) > 4) scrollTo({ top: y(), behavior: 'smooth' }); };   // content above may have moved
  [700, 1300, 2000].forEach(t => setTimeout(settle, t));
  setTimeout(() => { jumping = false; }, 2400);
}
document.addEventListener('click', e => {
  const a = e.target.closest && e.target.closest('a[href^="#"]');
  if (!a || a.getAttribute('href').length < 2 || e.target.isContentEditable) return;
  const t = document.querySelector(a.getAttribute('href'));
  if (!t) return;
  e.preventDefault(); history.replaceState(null, '', a.getAttribute('href')); jumpTo(t);
});
/* reveal on scroll */
const revIO = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); revIO.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px' });
const reveal = n => { n.classList.add('rv'); revIO.observe(n); return n; };

/* ---------- nav + hero ---------- */
const nav = $('#nav');
addEventListener('scroll', () => nav.classList.toggle('solid', scrollY > 40), { passive: true });

const ROLES = ['Director of Photography', 'Filmmaker', 'Creative Director', 'Photographer', 'Editor', 'Podcast Producer', 'Video Producer'];
const roleEl = $('#role');
const roleName = r => TEXTS['role:' + slug(r)] != null ? TEXTS['role:' + slug(r)].replace(/<[^>]+>/g, '') : r;
ROLES.forEach(r => ui('role-' + slug(r), `Job title: ${r}`, `[data-role="${slug(r)}"]`));
if (EDIT) {   // show every title at once so each one can be crossed out
  roleEl.innerHTML = ROLES.map(r => `<span class="role-chip" data-role="${slug(r)}">${esc(roleName(r))}</span>`).join('');
  roleEl.querySelectorAll('.role-chip').forEach((c, i) => editable(c, 'role:' + slug(ROLES[i]), esc(ROLES[i])));
} else {
  const live = ROLES.filter(r => !GONE.has('role-' + slug(r))).map(roleName);
  let ri = 0; roleEl.textContent = live[0] || '';
  if (!live.length) roleEl.parentElement.style.display = 'none';
  if (live.length > 1) setInterval(() => { roleEl.classList.add('out'); setTimeout(() => { ri = (ri + 1) % live.length; roleEl.textContent = live[ri]; roleEl.classList.remove('out'); }, 500); }, 2400);
}

/* moving thumbnail rows: strips.js (picked in ?edit › "Moving rows"), else an automatic mix */
const ROW_KEYS = ['top', 'mid', 'bot'];
function defaultRows() {
  const FEAT = ['XA_CdOkiuKU', 'eRgc3C3ymCU', '0ZmqQtWxeck'];   // Netflix x2 + Khichdi: middle row
  const ids = D.longform.map(v => v.id).filter(id => pub(id) && !FEAT.includes(id));
  const half = Math.ceil(ids.length / 2);
  return { top: ids.slice(0, half), mid: FEAT.slice(), bot: ids.slice(half) };
}
let ROWS = window.STRIP_ROWS || defaultRows();
const IG_CODES = new Set([...D.clientIG, ...D.ownIG].map(p => p.code));
const thumbOf = (id, big) => IG_CODES.has(id) ? `covers/${id}.jpg` : `https://i.ytimg.com/vi/${id}/${big ? 'hqdefault' : 'mqdefault'}.jpg`;
function buildStrips() {
  ROW_KEYS.forEach((k, n) => {
    const strip = $('#strip' + (n + 1)); strip.innerHTML = '';
    let row = (ROWS[k] || []).filter(pub);
    if (!row.length) return;
    while (row.length < 10) row = row.concat(row);   // enough to fill the screen
    strip.style.animationDuration = row.length * [7, 6, 8][n] + 's';   // same speed per thumb, whatever the length
    [...row, ...row].forEach(id => { const im = new Image(); im.alt = ''; im.loading = 'eager'; im.src = thumbOf(id, true); strip.appendChild(im); });
  });
}
buildStrips();

(function clients() {
  const names = ['Netflix', 'Nimesh Patel', 'Vir Das', 'Rolling Stone', 'Food52', 'Schoolhouse', 'Sam Morril', 'Chris Distefano', 'Second Hand Exchange', 'Brownstone Boys', 'Complex', 'Andrew Schulz', 'Rohan Joshi', 'Amit Tandon', 'Matteo Lane', 'Gaurav Kapoor'];
  const t = $('#clients');
  names.forEach(n => ui('client-' + slug(n), `Client: ${n}`, `[data-client="${slug(n)}"]`));
  const add = () => names.forEach((n, i) => { const x = el('span', i % 2 ? 'alt' : null, esc(n)); x.dataset.client = slug(n); t.appendChild(x); });
  add();
  /* One short set of names that loops: whatever leaves on the left goes to the back of the line.
     (A long repeated strip as one CSS animation got too wide for some browsers to move.) */
  const SPEED = 55;   // pixels per second
  let x = 0, last = 0, still = false;
  const tick = now => {
    requestAnimationFrame(tick);
    const dt = Math.min(now - last, 100) / 1000; last = now;
    if (EDIT && !arranging) { if (!still) { t.style.transform = ''; x = 0; still = true; } return; }   // names sit still while being edited
    still = false;
    const first = t.firstElementChild; if (!first || document.hidden) return;
    const gap = parseFloat(getComputedStyle(t).columnGap) || 0, w = first.offsetWidth ? first.offsetWidth + gap : 0;
    x -= SPEED * dt;
    if (-x >= w) { x += w; t.appendChild(first); }
    t.style.transform = `translate3d(${x}px,0,0)`;
  };
  if (!EDIT) for (let i = 0; i < 3 && t.scrollWidth < innerWidth + 700; i++) add();   // very wide screens or short lists
  requestAnimationFrame(now => { last = now; tick(now); });
})();

/* ---------- chips helper ---------- */
function chips(host, items, onPick) {
  host.innerHTML = '';
  items.forEach((it, i) => {
    const b = el('button', 'chip' + (i === 0 ? ' on' : ''), `${esc(it.label)}<small>${it.count}</small>`);
    b.onclick = () => { host.querySelectorAll('.chip').forEach(c => c.classList.remove('on')); b.classList.add('on'); onPick(it.key); };
    b.dataset.chip = slug(it.key);
    ui(`${host.id}-${slug(it.key)}`, `Filter: ${it.label}`, `#${host.id} [data-chip="${slug(it.key)}"]`);
    host.appendChild(b);
  });
}

/* ---------- LONG FORM (YouTube + landscape IG films) ---------- */
const ORDER = ['0ZmqQtWxeck', 'NNvZDzLW-Kk', 'X3SKWCKHrxc', 'SPshX3nl4ow', 'ssliGdpJxQ8', 'vAkU_aO-0NQ', 'S0txIF33ydc', '8TrbzPEi-so'];   // Khichdi first, then stand-up, then #TenOnTen
const rank = v => { const i = ORDER.indexOf(v.id); return i >= 0 ? i : v.series === '#TenOnTen' ? 100 : v.client === 'Personal' ? 300 : 200; };
const WORK = [
  ...D.longform.map(v => ({ ...v, src: v.file ? 'file' : 'yt' })).sort((a, b) => rank(a) - rank(b)),
  ...D.clientIG.filter(p => p.kind === 'film').map(p => ({ src: 'ig', id: p.code, r: p.r, title: 'Tour film', client: p.client, roles: ['DP', 'Video Production'] })),
  ...D.ownIG.filter(p => p.kind === 'film').map(p => ({ src: 'ig', id: p.code, r: p.r, title: (p.alt || 'Short film').replace(/\s*#.*$/, '').replace(/\.mp4$/, '').slice(0, 60), client: 'Personal', roles: ['Filmmaker'] })),
];
WORK.forEach(v => { v.origTitle = v.title; v.title = vTitle(v.id, v.title); });
sortSaved(WORK, 'work');
/* the first video that's showing gets the big spot */
function markFeature() {
  const show = $('#workGrid .showcase');
  const cards = [...$('#workGrid').children].filter(t => t !== show), first = show ? null : cards.find(t => !t.classList.contains('removed'));
  cards.forEach(t => t.classList.toggle('feature', t === first));
  /* three-across layout: widen the last cards (two per row) so the final row has no gap */
  const rest = cards.filter(t => t !== first), left = rest.length % 3;
  const wide = left === 2 ? 2 : left === 1 && rest.length >= 4 ? 4 : 0;
  cards.forEach(t => t.classList.toggle('half', wide > 0 && rest.indexOf(t) >= rest.length - wide));
}
/* ---------- SHOWCASE: the big first spot, auto-playing these videos in a loop ---------- */
const SHOWCASE = ['XA_CdOkiuKU', 'eRgc3C3ymCU', '0ZmqQtWxeck', 'fsnxb9LnCSY'];   // Fool Volume, Buy The Dip, Khichdi, Rolling Stone (Chase Infiniti)
let ytApi;
function loadYT() {
  return ytApi || (ytApi = new Promise(res => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev && prev(); res(window.YT); };
    const sc = document.createElement('script'); sc.src = 'https://www.youtube.com/iframe_api'; document.head.appendChild(sc);
  }));
}
let showcaseKill = null;
function buildShowcase(reel) {
  if (showcaseKill) showcaseKill();
  const box = el('div', 'vcard showcase');
  /* the track holds a copy of the last video before the first and of the first after the last,
     so going back from the first (or on from the last) slides ONE step, then quietly jumps to the real slide */
  const LOOP = reel.length > 1, slides = LOOP ? [reel[reel.length - 1], ...reel, reel[0]] : reel, OFF = LOOP ? 1 : 0;
  box.innerHTML = `<div class="thumb"><div class="sc-track">${slides.map(v => `<div class="sc-slide"><img alt="${esc(v.title)}"></div>`).join('')}</div>
      <div class="sc-player"><div></div></div><div class="sc-hit" title="Play with sound"></div>
      <button class="sc-arrow sc-prev" aria-label="Previous video">‹</button><button class="sc-arrow sc-next" aria-label="Next video">›</button>
      <button class="sc-sound" aria-label="Unmute">Sound off</button>
      <div class="sc-dots">${reel.map((_, i) => `<button aria-label="Video ${i + 1}"></button>`).join('')}</div></div>
    <div class="vmeta"><h4></h4><span></span></div>`;
  box.querySelectorAll('.sc-slide img').forEach((img, k) => ytThumb(img, slides[k].id));
  const track = box.querySelector('.sc-track'), pw = box.querySelector('.sc-player'), dots = [...box.querySelectorAll('.sc-dots button')];
  const sound = box.querySelector('.sc-sound');
  let i = 0, yt = null, muted = true, visible = true, alive = true;
  const h4 = box.querySelector('h4');
  editable(h4, () => 'video:' + reel[i].id, () => esc(reel[i].origTitle), h => { const v = reel[i]; v.title = h == null ? v.origTitle : plainText(h); });
  const meta = v => { h4.textContent = v.title; box.querySelector('.vmeta span').innerHTML = v.netflix ? '' : `${esc(v.client)}<i class="vrole"> · ${esc(v.roles[0])}</i>`; };
  let snapT = null;
  const place = (p, glide) => {
    if (!glide) track.style.transition = 'none';
    track.style.transform = `translateX(-${p * 100}%)`;
    if (!glide) { void track.offsetWidth; track.style.transition = ''; }
  };
  function go(n, glide = true) {
    if (snapT) { clearTimeout(snapT); snapT = null; place(i + OFF, false); }   // finish an unfinished wrap first
    i = (n + reel.length) % reel.length;
    const p = LOOP && n < 0 ? 0 : LOOP && n >= reel.length ? reel.length + 1 : i + OFF;   // wrapping: slide onto the copy
    place(p, glide);
    if (p !== i + OFF) snapT = setTimeout(() => { snapT = null; place(i + OFF, false); }, 750);   // then jump to the real one (looks identical)
    dots.forEach((d, k) => d.classList.toggle('on', k === i));
    meta(reel[i]);
    pw.classList.add('cut'); pw.classList.remove('on'); void pw.offsetWidth; pw.classList.remove('cut');
    clearTimeout(showT); clearTimeout(stillT); slidePlaying = false;
    if (yt && yt.loadVideoById && !blocked) { yt.loadVideoById(reel[i].id); if (!visible) yt.pauseVideo(); }
    if (clip && !blocked) { clip.src = clipSrc(reel[i].id); clip.muted = muted; if (visible) clip.play().catch(() => {}); }
    armStill();
  }
  /* If the phone blocks autoplay (e.g. Low Power Mode), keep the covers sliding instead of a frozen box */
  let showT, stillT, blocked = false, played = false, slidePlaying = false;
  const LIVE = CAN_HOVER && !PARAMS.has('phone');   // ?phone previews the phone version on a computer. YouTube autoplay on phones is unreliable (sign-in prompts, Low Power Mode)
  /* phones: play the saved clips (clips/<id>.mp4, with sound) instead of YouTube; without them, a sliding cover show */
  /* computers too: YouTube embeds often refuse to play ("confirm you're not a bot"), which made the showcase skip every few seconds */
  const CLIPMODE = reel.every(v => CLIPS.has(v.id));
  let clip = null, firstShown = false;
  function armStill() {
    clearTimeout(stillT);
    if (CLIPMODE) {   // autoplay blocked (Low Power Mode): fall back to sliding covers
      stillT = setTimeout(() => {
        if (!alive || !visible) return armStill();
        if (!played) { blocked = true; if (clip) clip.pause(); go(i + 1); }
        else if (!slidePlaying) go(i + 1);
      }, blocked ? 5000 : 7000);
      return;
    }
    if (!LIVE) { stillT = setTimeout(() => { if (alive && visible && !player.classList.contains('open')) go(i + 1); else armStill(); }, 5000); return; }
    stillT = setTimeout(() => {
      if (!alive || !visible) return armStill();
      if (!played) { blocked = true; if (yt && yt.stopVideo) yt.stopVideo(); go(i + 1); }
      else if (!slidePlaying) go(i + 1);
    }, blocked ? 6000 : 9000);
  }
  box.querySelector('.sc-prev').onclick = e => { e.stopPropagation(); go(i - 1); };
  box.querySelector('.sc-next').onclick = e => { e.stopPropagation(); go(i + 1); };
  dots.forEach((d, k) => d.onclick = e => { e.stopPropagation(); go(k); });
  const setSound = m => {
    muted = m;
    if (yt) muted ? yt.mute() : yt.unMute();
    if (clip) { clip.muted = muted; if (!muted) { blocked = false; clip.play().catch(() => {}); } }
    sound.textContent = muted ? (CLIPMODE ? (LIVE ? 'Click for sound' : 'Tap for sound') : 'Sound off') : 'Sound on';
    sound.setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
  };
  sound.onclick = e => { e.stopPropagation(); if (yt || clip) setSound(!muted); };
  let hitBlock = 0;
  box.querySelector('.sc-hit').onclick = () => {
    if (arranging || CURATE || Date.now() - hitBlock < 400) return;
    if (clip) { setSound(!muted); return; }   // phones: tap the video to hear it (tap again to mute)
    const v = reel[i]; if (yt && yt.pauseVideo) yt.pauseVideo();
    openPlayer({ type: 'yt', id: v.id, title: v.netflix ? v.title : `${v.title} — ${v.client}` });
  };
  /* swipe on phones */
  let sx = null, sy = 0;
  box.addEventListener('touchstart', e => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  box.addEventListener('touchend', e => {
    if (sx == null) return;
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy; sx = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 2) { hitBlock = Date.now(); go(i + (dx < 0 ? 1 : -1)); }
  }, { passive: true });
  /* two-finger swipe on a trackpad: one slide per gesture (the trackpad keeps sending scroll after the fingers lift) */
  let wx = 0, wLock = 0, wIdle;
  box.addEventListener('wheel', e => {
    if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;   // vertical scrolling: leave the page alone
    e.preventDefault();                                     // and don't let the browser treat it as Back/Forward
    clearTimeout(wIdle); wIdle = setTimeout(() => { wx = 0; wLock = 0; }, 180);   // gesture over
    if (wLock) return;
    wx += e.deltaX;
    if (Math.abs(wx) > 40) { const dir = wx > 0 ? 1 : -1; wLock = 1; wx = 0; hitBlock = Date.now(); go(i + dir); }   // fingers left = next
  }, { passive: false });
  /* swipe hint: 1 s into the first video, nudge the slides so the next one peeks in, with a "Swipe" prompt (once per visit) */
  const swipeTip = box.querySelector('.thumb').appendChild(el('div', 'sc-swipe', '<span>Swipe</span><i></i>'));
  let hinted = false, hintT;
  function hintSoon() {
    if (hinted || reel.length < 2 || CURATE) return;
    clearTimeout(hintT);
    hintT = setTimeout(() => {
      if (hinted || !alive || !visible) return;
      hinted = true;
      const base = `translateX(-${(i + OFF) * 100}%)`, peekTo = `translateX(calc(-${(i + OFF) * 100}% - 16%))`;
      const opts = { duration: 3000, easing: 'cubic-bezier(.37,0,.63,1)' };   // slow, gentle peek
      track.animate([{ transform: base }, { transform: peekTo, offset: .45 }, { transform: peekTo, offset: .6 }, { transform: base }], opts);
      pw.animate([{ transform: 'none' }, { transform: 'translateX(-16%)', offset: .45 }, { transform: 'translateX(-16%)', offset: .6 }, { transform: 'none' }], opts);
      swipeTip.classList.add('on'); setTimeout(() => swipeTip.classList.remove('on'), 4400);
    }, 5500);   // after the cover has faded into the video
  }
  if (!LIVE && !CLIPMODE) hintSoon();   // cover slideshow: nudge after a second too
  /* only play while it's on screen */
  const io = new IntersectionObserver(es => es.forEach(en => {
    visible = en.isIntersecting;
    if (yt && yt.playVideo) visible ? yt.playVideo() : yt.pauseVideo();
    if (clip && !blocked) visible ? clip.play().catch(() => {}) : clip.pause();
  }), { threshold: .25 });
  io.observe(box);
  if (CLIPMODE) {
    clip = el('video', 'sc-clip');
    Object.assign(clip, { muted: true, playsInline: true, autoplay: true, preload: 'auto' });
    clip.setAttribute('playsinline', ''); clip.setAttribute('muted', '');
    pw.replaceChildren(clip);
    clip.addEventListener('playing', () => { played = slidePlaying = true; blocked = false; clearTimeout(stillT); clearTimeout(showT); showT = setTimeout(() => {
      pw.classList.add('on'); hintSoon();
      if (!firstShown) { firstShown = true; setTimeout(() => pw.classList.add('quick'), 5000); }   // later videos: no hold, quick fade
    }, firstShown ? 250 : 2690); });   // first video only: hold the thumbnail 2.69 s, then the slow 5 s fade
    clip.addEventListener('ended', () => go(i + 1));
    clip.addEventListener('error', () => setTimeout(() => go(i + 1), 1500));
    setSound(true);
  } else if (!LIVE) { sound.remove(); box.classList.add('still'); }
  if (LIVE && !CLIPMODE) loadYT().then(YT => {
    if (!alive) return;
    yt = new YT.Player(pw.firstElementChild, {
      host: 'https://www.youtube.com', videoId: reel[i].id,
      playerVars: { autoplay: 1, mute: 1, controls: 0, playsinline: 1, rel: 0, modestbranding: 1, iv_load_policy: 3, disablekb: 1, fs: 0, cc_load_policy: 0, cc_lang_pref: 'xx' },
      events: {
        onReady: e => { e.target.mute(); visible ? e.target.playVideo() : e.target.pauseVideo(); },
        onStateChange: e => {
          if (e.data === YT.PlayerState.PLAYING) { played = slidePlaying = true; blocked = false; clearTimeout(stillT); clearTimeout(showT); showT = setTimeout(() => { pw.classList.add('on'); hintSoon(); }, 3200); }   // keep the cover up while YouTube shows its spinner and title bar
          if (e.data === YT.PlayerState.PAUSED || e.data === YT.PlayerState.BUFFERING) { if (!visible) pw.classList.remove('on'); }
          if (e.data === YT.PlayerState.ENDED) go(i + 1);
        },
        onError: () => { if (!blocked) setTimeout(() => go(i + 1), 1500); },
      },
    });
  });
  box._resume = () => { if (yt && yt.playVideo && visible) yt.playVideo(); if (clip && visible) clip.play().catch(() => {}); };
  showcaseKill = () => { alive = false; io.disconnect(); if (yt && yt.destroy) yt.destroy(); if (clip) { clip.pause(); clip.removeAttribute('src'); clip.load(); } showcaseKill = null; };
  go(0, false);
  return box;
}
let curW = 'all';
/* phones: a Selected work video plays right in its own card (no pop-up); only one at a time */
let inlineCard = null;
function stopInline() {
  if (!inlineCard) return;
  inlineCard.querySelectorAll('.inline-play').forEach(f => f.remove());
  inlineCard.classList.remove('playing-inline'); inlineCard = null;
}
function playInline(card, th, v) {
  if (card.classList.contains('playing-inline')) return true;
  let html;
  if (v.src === 'yt') html = `<div class="inline-play inline-yt"><div></div></div>`;
  else if (CLIPS.has(v.id)) html = `<video class="inline-play" src="${clipSrc(v.id)}" poster="covers/${v.id}.jpg" controls autoplay playsinline></video>`;
  else return false;   // Instagram post without a saved clip: use the full-screen player
  stopInline();
  th.insertAdjacentHTML('beforeend', html);
  card.classList.add('playing-inline'); inlineCard = card;
  const vid = th.querySelector('video.inline-play'); if (vid) vid.play().catch(() => {});
  const ytBox = th.querySelector('.inline-yt > div');
  if (ytBox) loadYT().then(YT => {
    if (!ytBox.isConnected) return;
    /* one tap plays: start muted (phones block sound until the video itself is touched), then try sound;
       if the phone pauses it for that, go back to muted playing - YouTube shows its own "tap to unmute" */
    new YT.Player(ytBox, {
      videoId: v.id, host: 'https://www.youtube.com',
      playerVars: { autoplay: 1, mute: 1, playsinline: 1, rel: 0, modestbranding: 1 },
      events: { onReady: e => {
        const p = e.target; p.playVideo();
        setTimeout(() => { p.unMute(); setTimeout(() => { if (p.getPlayerState && p.getPlayerState() !== 1) { p.mute(); p.playVideo(); } }, 700); }, 600);
      } },
    });
  });
  return true;
}
/* Selected work: show about two screens of videos, then a "Show more" button, so Shorts isn't far away */
let workOpen = false;
const workMoreBtn = el('div', 'more work-more', '<button class="btn btn-ghost" type="button"></button>');
function collapseWork(n) {
  const g = $('#workGrid'), cards = [...g.children].filter(c => !c.classList.contains('showcase'));
  const show = innerWidth <= 720 ? 4 : 6;   // phone: 4 cards, computer: 2 rows of 3
  const fold = !CURATE && !arranging && !workOpen && cards.length > show;
  cards.forEach((c, k) => c.classList.toggle('folded', fold && k >= show));
  if (!workMoreBtn.isConnected) g.after(workMoreBtn);
  const b = workMoreBtn.querySelector('button');
  workMoreBtn.hidden = CURATE || arranging || cards.length <= show;
  b.textContent = workOpen ? 'Show less' : `Show more (${cards.length - show})`;
  b.onclick = () => {
    workOpen = !workOpen; collapseWork(n);
    if (!workOpen) jumpTo($('#work'), 'start');
  };
}
function renderWork(filter) {
  const g = $('#workGrid'); g.innerHTML = ''; inlineCard = null;
  curW = filter;
  const reel = filter === 'all' ? SHOWCASE.map(id => WORK.find(v => v.id === id)).filter(v => v && pub(v.id) && CLIPS.has(v.id)) : [];   // only videos with a saved clip (YouTube embeds often refuse to play)
  if (reel.length) g.appendChild(buildShowcase(reel));
  const list = WORK.filter(v => keep(v.id) && !reel.includes(v) && (filter === 'all' || (filter === 'Netflix' && v.netflix) || v.client === filter || v.roles.includes(filter)));
  list.forEach((v, i) => {
    const c = el('div', 'vcard'); c.tabIndex = 0; c.setAttribute('role', 'button');
    c.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === c) { e.preventDefault(); c.click(); } });
    c.innerHTML = `<div class="thumb">${v.src === 'yt' || v.src === 'file' ? '<img alt="' + esc(v.title) + '">' : ''}<div class="play"><i></i></div></div>
      <div class="vmeta"><h4>${esc(v.title)}</h4>${v.netflix ? '' : `<span>${esc(v.client)}<i class="vrole"> · ${esc(v.roles[0])}</i></span>`}</div>`;
    editable(c.querySelector('h4'), 'video:' + v.id, esc(v.origTitle), h => { v.title = h == null ? v.origTitle : plainText(h); });
    const th = c.querySelector('.thumb');
    if (v.src === 'yt') { ytThumb(th.querySelector('img'), v.id); attachPreview(c, th, v.id, { cls: 'wide' }); }
    else if (v.src === 'file') { th.querySelector('img').src = `covers/${v.id}.jpg`; attachPreview(c, th, v.id, { mp4: clipSrc(v.id), cls: 'wide' }); }
    else { const crop = igCrop(v.id); crop.classList.add('film'); th.prepend(crop); if (CLIPS.has(v.id)) attachPreview(c, th, v.id, { mp4: clipSrc(v.id) }); }
    thumbButton(th, v);
    shineIO.observe(c);
    c.onclick = () => (PHONE_UI && !CURATE && playInline(c, th, v)) || (v.src === 'ig' ? (!CURATE && openFeed([v], 0)) : openPlayer(v.src === 'file' ? { type: 'file', id: v.id, title: `${v.title} — ${v.client}` } : v.src === 'yt' ? { type: 'yt', id: v.id, title: v.netflix ? v.title : `${v.title} — ${v.client}` } : { type: 'ig', id: v.id, title: `${v.title} — ${v.client}` }));
    g.appendChild(reveal(arrangeable(curatable(c, v.id), 'work', v.id, v.title)));
  });
  collapseWork(list.length);
  markFeature(); renumber('work');
}
(function () {
  const cnt = k => WORK.filter(v => pub(v.id) && (v.client === k || v.roles.includes(k))).length;
  chips($('#chips'), [
    { key: 'all', label: 'All', count: WORK.filter(v => pub(v.id)).length },
    { key: 'Netflix', label: 'Netflix', count: WORK.filter(v => pub(v.id) && v.netflix).length },
    ...['Vir Das', 'Nimesh Patel', 'Personal'].map(k => ({ key: k, label: k === 'Personal' ? 'Personal films' : k, count: cnt(k) })),
  ], renderWork);
  renderWork('all');
})();

/* ---------- SHORTS (YT shorts + IG reels) ---------- */
const yts = D.ytShorts.map(s => ({ src: 'yt', id: s.id, title: s.title, who: s.client || 'Personal', tag: s.client || 'YouTube' }));
const clientReels = D.clientIG.filter(p => p.kind === 'reel').map(p => ({ src: 'ig', id: p.code, title: p.client, who: p.client, tag: p.client }));
const ownReels = D.ownIG.filter(p => p.kind === 'reel').map(p => ({ src: 'ig', id: p.code, r: p.r, title: p.alt || 'Reel', who: 'Personal', tag: 'Instagram' }));
function mix(...lists) { const out = []; const m = Math.max(...lists.map(l => l.length)); for (let i = 0; i < m; i++) lists.forEach(l => l[i] && out.push(l[i])); return out; }
const SHORTS = sortSaved(mix(clientReels, yts, ownReels), 'shorts');

let shortList = SHORTS, shortShown = 0;
const fmtViews = n => n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'K' : String(n);
function shortTile(s, idx) {
  const t = el('div', 'stile');
  if (s.src === 'yt') { const im = new Image(); im.alt = s.title; im.loading = 'lazy'; ytThumb(im, s.id, true); t.appendChild(im); attachPreview(t, t, s.id); }
  else { const c = igCrop(s.id); c.classList.add(s.r ? 'wide' : 'reel'); if (s.r) c.style.aspectRatio = 1 / s.r; t.appendChild(c); if (CLIPS.has(s.id)) attachPreview(t, c, s.id, { mp4: clipSrc(s.id) }); }   // r = not vertical: show it whole, centred
  t.appendChild(el('span', 'tag', esc(s.tag)));
  const nv = (window.VIEWS || {})[s.id];
  if (nv >= 1000) t.appendChild(el('span', 'views', fmtViews(nv) + ' views'));   // small counts would undersell
  if (s.src === 'yt' || s.who === 'Personal') t.appendChild(editable(el('div', 'cap', esc(vTitle(s.id, s.title))), 'video:' + s.id, esc(s.title)));
  t.appendChild(el('div', 'shield')); t.appendChild(playBtn()); shineIO.observe(t);
  t.onclick = () => { if (CURATE || arranging) return; openFeed(shortList, shortList.indexOf(s)); };
  return arrangeable(curatable(t, s.id), 'shorts', s.id, s.title);
}
const shortCols = () => getComputedStyle($('#shortsGrid')).gridTemplateColumns.split(' ').length;
const shortFirst = () => CURATE ? 16 : shortCols() * 2;   // two rows
function moreShorts(n = arranging ? SHORTS.length : 16) {
  const g = $('#shortsGrid');
  const cols = shortCols();
  n = Math.ceil((shortShown + n) / cols) * cols - shortShown;   // always load full rows
  shortList.slice(shortShown, shortShown + n).forEach((s, i) => g.appendChild(reveal(shortTile(s, shortShown + i))));
  renumber('shorts');
  shortShown += n; paintMore($('#moreShorts'), shortShown, shortList.length, shortFirst(), '#shorts', () => setShorts(curS));
}
let curS = 'all';
function setShorts(key) {
  curS = key;
  shortList = SHORTS.filter(s => keep(s.id) && (key === 'all' || (key === 'client') === (s.who !== 'Personal')));
  shortShown = 0; $('#shortsGrid').innerHTML = ''; moreShorts(arranging ? SHORTS.length : shortFirst());
}
chips($('#shortChips'), [
  { key: 'all', label: 'All', count: SHORTS.filter(s => pub(s.id)).length },
  { key: 'client', label: 'Client work', count: SHORTS.filter(s => pub(s.id) && s.who !== 'Personal').length },
  { key: 'personal', label: 'Personal', count: SHORTS.filter(s => pub(s.id) && s.who === 'Personal').length },
], setShorts);
setShorts('all');
$('#moreShorts').onclick = () => moreShorts();

/* infinite scroll: auto-load when the "more" button approaches */
autoLoad($('#moreShorts'), () => CURATE && !EDIT);

/* ---------- PHOTOS (justified rows, like a contact sheet) ---------- */
const ownPhotos = D.ownIG.filter(p => p.kind === 'p').map(p => ({ id: p.code, code: p.code, r: p.r || 1.25, who: 'Personal' }));
const clientPhotos = D.clientIG.filter(p => p.kind === 'p').map(p => ({ id: p.code, code: p.code, r: p.r || 1.25, who: p.client }));
const PHOTOS = []; { let c = 0; ownPhotos.forEach((p, i) => { PHOTOS.push(p); if (i % 5 === 4 && clientPhotos[c]) PHOTOS.push(clientPhotos[c++]); }); PHOTOS.push(...clientPhotos.slice(c)); }
sortSaved(PHOTOS, 'photos');
let photoList = PHOTOS, photoShown = 0, photoTiles = [];
const pg = $('#photoGrid');
function layoutPhotos() {
  const W = pg.clientWidth, small = W < 600, gap = small ? 6 : 10, H = Math.max(200, Math.min(380, W / 4.2));
  const PH = W * 0.9;   // phones: tall rows, so a landscape photo gets the full width and portraits pair up
  let y = 0, row = [];
  const flush = (full) => {
    const sumA = row.reduce((a, t) => a + 1 / t.r, 0);
    const h = full ? (W - gap * (row.length - 1)) / sumA : (small ? Math.min(PH, (W - gap * (row.length - 1)) / sumA) : H);
    let x = 0;
    row.forEach(t => { const w = h / t.r; Object.assign(t.el.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' }); x += w + gap; });
    y += h + gap; row = [];
  };
  const H2 = small ? PH : H;
  photoTiles.forEach(t => { row.push(t); const sumA = row.reduce((a, q) => a + 1 / q.r, 0); if (sumA * H2 + gap * (row.length - 1) >= W) flush(true); });
  if (row.length) flush(false);
  pg.style.height = Math.max(0, y - gap) + 'px';
}
const photoFirst = () => arranging ? PHOTOS.length : CURATE ? 24 : SMALL() ? 6 : 12;
function morePhotos(n = 24) {
  photoList.slice(photoShown, photoShown + n).forEach(p => {
    const t = el('div', 'ptile'), sl = slidesOf(p), first = sl[0];
    t.appendChild(igCrop(p.code, first && first.n !== 1 && !first.gone ? first.src : null)); t.appendChild(el('div', 'shield'));
    if (p.who !== 'Personal') t.appendChild(el('span', 'ptag', esc(p.who)));
    const kept = sl.filter(g => !g.gone).length;
    if (kept > 1) t.appendChild(el('span', 'pmulti', `<i></i>${kept}`));
    t.onclick = e => { if (arranging || (CURATE && !EDIT) || e.target.closest('.cx')) return; openLightbox(photoList, photoList.indexOf(p)); };
    pg.appendChild(arrangeable(curatable(t, p.code), 'photos', p.code, 'Photo')); t._pt = { el: t, r: first && first.n !== 1 && first.r ? first.r : p.r }; photoTiles.push(t._pt);
  });
  photoShown += n; layoutPhotos(); renumber('photos');
  paintMore($('#morePhotos'), Math.min(photoShown, photoList.length), photoList.length, photoFirst(), '#photo', () => setPhotos(curP));
}

/* photo viewer: full-screen, on the site (no trip to Instagram) */
const lb = el('div', 'lb'); lb.setAttribute('aria-hidden', 'true'); lb.innerHTML = `
  <button class="lb-x" aria-label="Close">×</button>
  <button class="lb-nav lb-prev" aria-label="Previous photo"></button>
  <figure class="lb-fig"><img class="lb-img" alt=""><figcaption><span class="lb-who"></span><span class="lb-n"></span></figcaption></figure>
  <button class="lb-nav lb-next" aria-label="Next photo"></button>`;
document.body.appendChild(lb);
let lbList = [], lbI = 0, lbJ = 0;
const lbImg = lb.querySelector('.lb-img'), lbDots = el('div', 'lb-dots'); lb.querySelector('.lb-fig').insertBefore(lbDots, lb.querySelector('figcaption'));
const GALLERY = window.GALLERY || {};
/* a post's photos: {src, id ('code/number'), n, r, gone}; photos crossed out in edit mode are left out (shown faded under "Show removed") */
const slidesOf = p => {
  const g = GALLERY[p.code];
  if (!g || !g.length) return [{ src: `covers/${p.code}.jpg`, id: null, n: 1 }];
  const all = g.map(([src, r]) => { const n = +src.match(/(\d+)\.\w+$/)[1], id = `${p.code}/${n}`; return { src, id, n, r, gone: HIDDEN_SLIDES.has(id) }; });
  const ord = SLIDE_ORDER[p.code];
  if (ord) { const at = n => { const k = ord.indexOf(n); return k < 0 ? 1000 + n : k; }; all.sort((a, b) => at(a.n) - at(b.n)); }
  const shown = all.filter(x => !x.gone || (EDIT && !hideRemoved && showOld));
  return shown.length ? shown : all.slice(0, 1);
};
const SLIDE_ORDER = window.SLIDE_ORDER || {};
/* edit mode: thumbnails of the open carousel; drag one, or use the arrows, to change the order */
const lbStrip = el('div', 'lb-strip'); lbStrip.hidden = true; lb.querySelector('.lb-fig').insertBefore(lbStrip, lb.querySelector('figcaption'));
const fullOrder = p => { const g = GALLERY[p.code] || [], cur = SLIDE_ORDER[p.code], ns = g.map(([src]) => +src.match(/(\d+)\.\w+$/)[1]);
  return cur ? [...cur.filter(n => ns.includes(n)), ...ns.filter(n => !cur.includes(n))] : ns; };
function setSlideOrder(code, order, fromUndo) {
  const p = lbList.find(q => q.code === code) || PHOTOS.find(q => q.code === code); if (!p) return;
  const before = fullOrder(p);
  if (!fromUndo) undoStack.push(['slideorder', code, before]);
  const natural = before.slice().sort((a, b) => a - b);
  if (order.join() === natural.join()) delete SLIDE_ORDER[code]; else SLIDE_ORDER[code] = order;
  save('/api/slideorder', () => ({ code, order: SLIDE_ORDER[code] || [] }));
  photosDirty = true;
  if (lb.classList.contains('open')) {
    const i = lbList.findIndex(q => q.code === code), curN = slidesOf(lbList[lbI])[lbJ]?.n;
    if (i >= 0) { const k = slidesOf(lbList[i]).findIndex(x => x.n === curN); lbShow(i, 0, Math.max(0, k)); }
  } else { photosDirty = false; setPhotos(curP); }
  updateBar();
}
function moveSlide(from, to) {   // positions in the visible list -> new full order
  const p = lbList[lbI], sl = slidesOf(p); if (to < 0 || to >= sl.length || from === to) return;
  const vis = sl.map(x => x.n), [m] = vis.splice(from, 1); vis.splice(to, 0, m);
  const rest = fullOrder(p).filter(n => !vis.includes(n));   // removed photos keep their place at the end
  setSlideOrder(p.code, [...vis, ...rest]);
}
function paintStrip(sl) {
  lbStrip.hidden = !(EDIT && !hideRemoved && !arranging && sl.length > 1 && sl[0].id);
  if (lbStrip.hidden) { lbStrip.innerHTML = ''; return; }
  lbStrip.innerHTML = `<button type="button" class="lb-mv" data-d="-1" ${lbJ === 0 ? 'disabled' : ''}>← Move earlier</button>` +
    sl.map((x, k) => `<img draggable="true" data-k="${k}" src="${x.src}" class="${k === lbJ ? 'on' : ''}${x.gone ? ' gone' : ''}" alt="">`).join('') +
    `<button type="button" class="lb-mv" data-d="1" ${lbJ === sl.length - 1 ? 'disabled' : ''}>Move later →</button>`;
}
lbStrip.addEventListener('click', e => { e.stopPropagation();
  const b = e.target.closest('.lb-mv'); if (b) return moveSlide(lbJ, lbJ + +b.dataset.d);
  const im = e.target.closest('img'); if (im) lbShow(lbI, 0, +im.dataset.k); });
{ let dragK = -1;
  lbStrip.addEventListener('dragstart', e => { const im = e.target.closest('img'); if (!im) return; dragK = +im.dataset.k; e.dataTransfer.effectAllowed = 'move'; im.classList.add('dragging'); });
  lbStrip.addEventListener('dragover', e => { if (dragK < 0) return; e.preventDefault();
    lbStrip.querySelectorAll('img').forEach(i => i.classList.remove('drop-l', 'drop-r'));
    const im = e.target.closest('img'); if (im) { const r = im.getBoundingClientRect(); im.classList.add(e.clientX < r.left + r.width / 2 ? 'drop-l' : 'drop-r'); } });
  lbStrip.addEventListener('drop', e => { e.preventDefault(); const im = e.target.closest('img'); if (!im || dragK < 0) return;
    const r = im.getBoundingClientRect(); let to = +im.dataset.k + (e.clientX < r.left + r.width / 2 ? 0 : 1); if (to > dragK) to--;
    const from = dragK; dragK = -1; lbJ = from; moveSlide(from, to); });
  lbStrip.addEventListener('dragend', () => { dragK = -1; lbStrip.querySelectorAll('img').forEach(i => i.classList.remove('dragging', 'drop-l', 'drop-r')); }); }
const lbRm = el('button', 'lb-rm'); lbRm.type = 'button'; lbRm.hidden = true; lb.appendChild(lbRm);
lbRm.onclick = e => { e.stopPropagation(); const s = slidesOf(lbList[lbI])[lbJ]; if (s?.id) toggleSlide(s.id); };
function toggleSlide(id, fromUndo) {
  HIDDEN_SLIDES.has(id) ? HIDDEN_SLIDES.delete(id) : HIDDEN_SLIDES.add(id);
  if (!fromUndo) undoStack.push(['slide', id]);
  saveToggle('slide', id, HIDDEN_SLIDES.has(id));
  photosDirty = true;
  if (lb.classList.contains('open')) {
    const code = id.split('/')[0], i = lbList.findIndex(q => q.code === code);
    if (i >= 0) { const sl = slidesOf(lbList[i]), k = sl.findIndex(x => x.id === id); lbShow(i, 0, k >= 0 ? k : Math.min(lbJ, sl.length - 1)); }
  } else { photosDirty = false; setPhotos(curP); }
  updateBar();
}
let photosDirty = false;
function lbShow(i, dir = 0, j = 0) {
  lbI = (i + lbList.length) % lbList.length; const p = lbList[lbI], sl = slidesOf(p); lbJ = j < 0 ? sl.length - 1 : Math.min(j, sl.length - 1);
  lbImg.classList.remove('in', 'from-l', 'from-r'); if (dir) lbImg.classList.add(dir > 0 ? 'from-r' : 'from-l');
  const src = sl[lbJ].src, go = () => requestAnimationFrame(() => requestAnimationFrame(() => { if (lbImg.getAttribute('src') === src) lbImg.classList.remove('from-l', 'from-r'), lbImg.classList.add('in'); }));
  lbImg.onload = go; lbImg.src = src; if (lbImg.complete) go();
  lb.querySelector('.lb-who').textContent = p.who === 'Personal' ? '' : p.who;
  lb.querySelector('.lb-n').textContent = `${lbI + 1} / ${lbList.length}`;
  lbDots.innerHTML = sl.length > 1 ? sl.map((x, k) => `<i class="${k === lbJ ? 'on' : ''}${x.gone ? ' gone' : ''}"></i>`).join('') : '';
  [sl[lbJ + 1], sl[lbJ - 1], slidesOf(lbList[(lbI + 1) % lbList.length])[0], slidesOf(lbList[(lbI - 1 + lbList.length) % lbList.length]).slice(-1)[0]].forEach(u => { if (u) new Image().src = u.src; });
  if (EDIT) paintStrip(sl);
  if (EDIT) {   // edit mode: cross out this one photo of the carousel
    const cur = sl[lbJ], left = sl.filter(x => !x.gone).length;
    lbImg.classList.toggle('gone', !!cur.gone);
    lbRm.hidden = !cur.id || hideRemoved || arranging;
    lbRm.classList.toggle('restore', !!cur.gone);
    lbRm.disabled = !cur.gone && left <= 1;
    lbRm.textContent = cur.gone ? '↺ Put this photo back' : left <= 1 ? 'Last photo: remove the whole post with × on its tile' : '× Remove this photo';
  }
}
function lbStep(d) {   // next/previous image; walks through a post's carousel, then on to the next post
  const sl = slidesOf(lbList[lbI]);
  if (lbJ + d >= 0 && lbJ + d < sl.length) lbShow(lbI, d, lbJ + d); else lbShow(lbI + d, d, d > 0 ? 0 : -1);
}
function openLightbox(list, i) { lbList = list; lb.classList.add('open'); lb.setAttribute('aria-hidden', 'false'); document.body.style.overflow = 'hidden'; lbShow(i); }
function closeLightbox() { if (!lb.classList.contains('open')) return; lb.classList.remove('open'); lb.setAttribute('aria-hidden', 'true'); document.body.style.overflow = ''; lbImg.removeAttribute('src');
  if (photosDirty) { photosDirty = false; const y = scrollY, n = photoShown; setPhotos(curP); if (n > photoShown) morePhotos(n - photoShown); scrollTo(0, y); } }
lb.querySelector('.lb-prev').onclick = e => { e.stopPropagation(); lbStep(-1); };
lb.querySelector('.lb-next').onclick = e => { e.stopPropagation(); lbStep(1); };
lb.querySelector('.lb-x').onclick = closeLightbox;
lb.addEventListener('click', e => { if (e.target === lb || e.target.classList.contains('lb-fig')) closeLightbox(); });
addEventListener('keydown', e => { if (!lb.classList.contains('open')) return;
  if (e.key === 'Escape') closeLightbox(); else if (e.key === 'ArrowRight') lbStep(1); else if (e.key === 'ArrowLeft') lbStep(-1); });
{ let x0 = null, y0 = 0;   // swipe on phones: left/right = next/previous, down = close
  lb.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  lb.addEventListener('touchend', e => { if (x0 === null) return; const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) lbStep(dx < 0 ? 1 : -1); else if (dy > 90) closeLightbox(); }, { passive: true });
  let wl = 0; lb.addEventListener('wheel', e => { if (e.target.closest('.lb-strip')) return; e.preventDefault(); const now = Date.now(); if (now - wl < 450 || Math.abs(e.deltaX) < 25 || Math.abs(e.deltaX) < Math.abs(e.deltaY)) return; wl = now; lbStep(e.deltaX > 0 ? 1 : -1); }, { passive: false }); }
let curP = 'all';
function setPhotos(key) { curP = key; photoList = PHOTOS.filter(p => keep(p.code) && (key === 'all' || (key === 'client') === (p.who !== 'Personal'))); photoShown = 0; photoTiles = []; pg.innerHTML = ''; morePhotos(photoFirst()); }
chips($('#photoChips'), [
  { key: 'all', label: 'All', count: PHOTOS.filter(p => pub(p.code)).length },
  { key: 'personal', label: 'Street & film', count: ownPhotos.filter(p => pub(p.code)).length },
  { key: 'client', label: 'Tour & stage', count: clientPhotos.filter(p => pub(p.code)).length },
], setPhotos);
setPhotos('all');
$('#morePhotos').onclick = () => morePhotos();
autoLoad($('#morePhotos'), () => CURATE && !EDIT);
let rsz; addEventListener('resize', () => { clearTimeout(rsz); rsz = setTimeout(layoutPhotos, 120); });

/* ---------- PLAYER MODAL ---------- */
const player = $('#player'), frame = $('#playerFrame');
function openPlayer({ type, id, title }) {
  frame.className = 'player-frame' + (type === 'ig' ? ' ig' : '');
  frame.innerHTML = type === 'file'
    ? `<video src="${clipSrc(id)}" poster="covers/${id}.jpg" controls autoplay playsinline></video>`
    : type === 'yt'
    ? `<iframe src="https://www.youtube.com/embed/${id}?autoplay=1&rel=0&modestbranding=1" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen title="${esc(title)}"></iframe>`
    : `<iframe src="${igEmbed(id)}captioned/" title="Instagram post"></iframe>`;
  $('#playerCap').innerHTML = esc(title || '') + (type === 'yt' ? ` <a class="yt-out" href="https://www.youtube.com/watch?v=${id}" target="_blank" rel="noopener">Watch on YouTube ↗</a>` : '');
  player.classList.add('open'); document.body.style.overflow = 'hidden';
}
function closeAll() {
  [player, feed].forEach(m => m.classList.remove('open'));
  const sc = $('#workGrid .showcase'); if (sc && sc._resume) sc._resume();
  if (document.fullscreenElement === feed) document.exitFullscreen().catch(() => {});
  frame.innerHTML = ''; [...feedTrack.children].forEach(unmountFeed); feedTrack.innerHTML = ''; document.body.style.overflow = '';
}
document.querySelectorAll('.close').forEach(b => b.onclick = closeAll);
player.addEventListener('click', e => { if (e.target === player) closeAll(); });
addEventListener('keydown', e => e.key === 'Escape' && closeAll());

/* ---------- FULL-SCREEN FEED (FYP style) ----------
   One video at a time; each plays and moves on to the next when it ends.
   Phones: scrolling past the "Reels & shorts" title opens it by itself. */
const feed = $('#feed'), feedTrack = $('#feedTrack');
let feedSound = false, feedAuto = false, feedCur = null;
const soundBtn = feed.appendChild(el('button', 'feed-sound', ''));
soundBtn.type = 'button';
const paintSound = () => { soundBtn.textContent = feedSound ? 'Sound on' : 'Tap for sound'; soundBtn.classList.toggle('on', feedSound); };
soundBtn.onclick = () => {
  feedSound = !feedSound; paintSound();
  if (!feedCur) return;
  if (feedCur.v) { feedCur.v.muted = !feedSound; feedCur.v.play().catch(() => {}); }
  if (feedCur.yt && feedCur.yt.unMute) feedSound ? feedCur.yt.unMute() : feedCur.yt.mute();
};
function feedNext(item) {
  const nx = item.nextElementSibling;
  if (nx) feedTrack.scrollTo({ top: nx.offsetTop, behavior: 'smooth' });
}
function mountFeed(item) {
  const fr = item.querySelector('.feed-frame'), s = item._s;
  if (!s || fr.firstChild) return;
  const cur = { item };
  if (s.src === 'ig' && CLIPS.has(s.id)) {
    const v = el('video', 'feed-clip');
    Object.assign(v, { src: clipSrc(s.id), poster: `covers/${s.id}.jpg`, playsInline: true, controls: false, muted: !feedSound });
    v.addEventListener('ended', () => feedNext(item));
    v.addEventListener('click', () => v.paused ? v.play() : v.pause());
    fr.appendChild(v); cur.v = v;
    // with sound if allowed, else muted (the speaker button turns sound on)
    v.play().catch(() => { v.muted = true; if (feedSound) { feedSound = false; paintSound(); } v.play().catch(() => {}); });
  } else if (s.src === 'yt') {
    const box = fr.appendChild(el('div', 'feed-yt'));
    loadYT().then(YT => {
      if (!fr.contains(box)) return;   // scrolled away before the player loaded
      cur.yt = new YT.Player(box, {
        videoId: s.id, host: 'https://www.youtube.com',
        playerVars: { autoplay: 1, mute: feedSound ? 0 : 1, playsinline: 1, rel: 0, modestbranding: 1, iv_load_policy: 3, fs: 0 },
        events: {
          onReady: e => { feedSound ? e.target.unMute() : e.target.mute(); e.target.playVideo(); },
          onStateChange: e => { if (e.data === 0) feedNext(item); },
          onError: () => feedNext(item),
        },
      });
    });
  } else {
    fr.innerHTML = `<div class="igcrop ${s.r ? 'wide' : 'reel'} live"${s.r ? ` style="aspect-ratio:${1 / s.r}"` : ''}><iframe src="${igEmbed(s.id)}" scrolling="no"></iframe></div>`;
  }
  item._cur = cur; feedCur = cur;
}
function unmountFeed(item) {
  const c = item._cur; if (!c) return;
  if (c.yt && c.yt.destroy) c.yt.destroy();
  item.querySelector('.feed-frame').innerHTML = '';
  item._cur = null; if (feedCur === c) feedCur = null;
}
const feedIO = new IntersectionObserver(es => es.forEach(e => {
  if (e.isIntersecting) mountFeed(e.target); else unmountFeed(e.target);   // only the one on screen plays
}), { root: feedTrack, threshold: 0.6 });
function openFeed(list, start = 0, auto = false) {
  feedTrack.innerHTML = ''; feedAuto = auto;
  if (!auto) feedSound = !PHONE_UI;   // computer: sound right away. Phones only let videos start muted (speaker button turns sound on)
  paintSound();
  list.forEach((s, i) => {
    const item = el('div', 'feed-item'); item._s = s;
    const fr = el('div', 'feed-frame');
    const link = s.src === 'yt' ? `https://youtube.com/shorts/${s.id}` : `https://www.instagram.com/p/${s.id}/`;
    const info = el('div', 'feed-info', `<p class="feed-count">${String(i + 1).padStart(3, '0')} / ${list.length}</p><h4>${esc(s.title)}</h4><a href="${link}" target="_blank" rel="noopener">Open on ${s.src === 'yt' ? 'YouTube' : 'Instagram'} ↗</a>`);
    item.append(fr, info); feedTrack.appendChild(item); feedIO.observe(item);
  });
  // last card: back to the page
  const end = el('div', 'feed-item feed-end', `<div><p class="feed-count">That's all the shorts</p><button type="button" class="btn">Keep scrolling ↓</button></div>`);
  end.querySelector('button').onclick = () => leaveFeed();
  feedTrack.appendChild(end);
  feed.classList.toggle('auto', auto);
  feed.classList.add('open'); document.body.style.overflow = 'hidden';
  if (PHONE_UI && feed.requestFullscreen && !document.fullscreenElement) feed.requestFullscreen().catch(() => {});
  requestAnimationFrame(() => { const t = feedTrack.children[start]; if (t) feedTrack.scrollTop = t.offsetTop; });
  showFeedHint();
}
/* close the feed and carry on down the page, past the shorts */
function leaveFeed() {
  closeAll();
  const nx = $('#shorts').nextElementSibling; if (nx) jumpTo(nx, 'start');
}
$('#openFeed').onclick = () => openFeed(shortList, 0);

const PHONE_UI = !CAN_HOVER || PARAMS.has('phone');
/* full screen on a phone: point down so people know to keep scrolling */
const feedHint = feed.appendChild(el('div', 'feed-hint', '<span>Continue scrolling</span><i>↓</i>'));
function showFeedHint() {
  if (!PHONE_UI) return;
  feedHint.classList.add('on');
  const off = () => { feedHint.classList.remove('on'); feedTrack.removeEventListener('scroll', off); };
  setTimeout(() => feedTrack.addEventListener('scroll', off, { passive: true }), 400);   // ignore the jump to the first video
  setTimeout(off, 6000);
}

/* ---------- BOOKING ---------- */

$('#yr').textContent = new Date().getFullYear();

/* the inquiry form posts to a Google Form (starshipsmedia@gmail.com > "sarthakkher.com inquiries");
   Google doesn't let the page read the reply, so a sent request counts as delivered */
const GFORM = 'https://docs.google.com/forms/d/e/1FAIpQLSc4Aw3jnjzQoVUPIEcRs7TKJVoh6DrjWZmeI1uN8yPmSOP60w/formResponse';
/* Google Form questions: Name, Email, Subject, Phone, How did you hear about me?, Message */
const GFIELDS = { name: 'entry.971509284', email: 'entry.1242915104', subject: 'entry.1749947109', phone: 'entry.49906272', heard: 'entry.837431444', message: 'entry.1297327249' };
$('#inquiry').addEventListener('submit', async e => {
  e.preventDefault();
  if (EDIT) return;   // never send the form while editing
  const f = e.target, status = $('#formStatus'), d = Object.fromEntries(new FormData(f)), btn = f.querySelector('button[type=submit]');
  d.name = [d.first, d.last].filter(Boolean).join(' ');
  const done = () => { status.textContent = "Got it — I'll get back to you within 48 hours."; f.reset(); };
  if (d['bot-field']) return done();   // bots fill the hidden field: pretend it worked
  const body = new URLSearchParams();
  Object.entries(GFIELDS).forEach(([k, entry]) => body.append(entry, d[k] || ''));
  status.textContent = 'Sending…'; btn.disabled = true;
  try {
    await fetch(GFORM, { method: 'POST', mode: 'no-cors', body });
    done();
  } catch {
    const text = ['name', 'email', 'phone', 'subject', 'heard', 'message'].filter(k => d[k]).map(k => `${k}: ${d[k]}`).join('\n');
    status.textContent = 'Opening your email app…';
    location.href = `mailto:${CONFIG.email}?subject=${encodeURIComponent(d.subject || ('Project inquiry' + (d.name ? ' — ' + d.name : '')))}&body=${encodeURIComponent(text)}`;
  } finally { btn.disabled = false; }
});



/* ---------- REARRANGE VIDEOS ---------- */
function gridOf(name) { return $(name === 'work' ? '#workGrid' : name === 'photos' ? '#photoGrid' : '#shortsGrid'); }
function listOf(name) { return name === 'work' ? WORK : name === 'photos' ? PHOTOS : SHORTS; }
function renumber(name) {
  if (EDIT) [...gridOf(name).children].forEach((t, i) => { const n = t.querySelector('.mv-n'); if (n) n.textContent = i + 1; });
}
function arrangeable(tile, name, id, title) {
  if (!EDIT) return tile;
  const bar = el('span', 'mv', '<span class="mv-grab" title="Drag to move">⠿ <b class="mv-n"></b></span><span class="mv-b" data-d="first" title="Move to first">⇤</span><span class="mv-b" data-d="-1" title="Move earlier">←</span><span class="mv-b" data-d="1" title="Move later">→</span>');
  bar.addEventListener('click', e => {
    e.stopPropagation(); e.preventDefault();
    const d = e.target.closest('.mv-b')?.dataset.d; if (!d || !arranging) return;
    const tiles = [...tile.parentElement.children], i = tiles.indexOf(tile);
    if (d === 'first') { if (i > 0) moveTile(name, tile, tiles[0], false); }
    else { const ref = tiles[i + Number(d)]; if (ref) moveTile(name, tile, ref, d === '1'); }
  });
  tile.dataset.vid = id; tile.appendChild(bar);
  tile.addEventListener('dragstart', e => e.preventDefault());
  tile.addEventListener('pointerdown', e => {
    if (!arranging || e.button || e.target.closest('.mv-b')) return;
    if (e.pointerType !== 'mouse' && !e.target.closest('.mv-grab')) return;   // on touch, drag by the handle so scrolling still works
    startDrag(e, name, tile, title);
  });
  return tile;
}
/* put a tile before/after another, update the real list (removed posts keep their place) and save */
function moveTile(name, tile, ref, after) {
  if (ref && !ref.dataset.vid) { ref = ref.nextElementSibling; after = false; }   // the showcase isn't in the order: the first spot is right after it
  if (!ref || ref === tile) return;
  const list = listOf(name), before = list.map(x => x.id);
  const [item] = list.splice(list.findIndex(x => x.id === tile.dataset.vid), 1);
  list.splice(list.findIndex(x => x.id === ref.dataset.vid) + (after ? 1 : 0), 0, item);
  const g = gridOf(name), next = after ? ref.nextSibling : ref;
  if (next !== tile) { if (g.moveBefore) g.moveBefore(tile, next); else g.insertBefore(tile, next); }   // moveBefore keeps Instagram embeds loaded
  const ids = list.map(x => x.id);
  if (ids.join() === before.join()) return;
  if (name === 'work') markFeature();
  if (name === 'photos') { photoTiles = [...pg.children].map(t => t._pt).filter(Boolean); layoutPhotos(); }   // photos are laid out by position, not by the page flow
  renumber(name);
  undoStack.push(['order', name, before]);
  saveOrder(name, ids);
}
function restoreOrder(name, ids) {
  const at = new Map(ids.map((id, i) => [id, i]));
  listOf(name).sort((a, b) => at.get(a.id) - at.get(b.id));
  if (name === 'work') renderWork(curW); else if (name === 'photos') setPhotos(curP); else setShorts(curS);
  saveOrder(name, ids);
}
let dropLine, dragChip;
function startDrag(e0, name, tile, title) {
  const g = gridOf(name), id = e0.pointerId;
  let x = e0.clientX, y = e0.clientY, on = false, target = null, after = false, raf = 0;
  const aim = () => {
    target = null; dropLine.style.display = 'none';
    const box = g.getBoundingClientRect();
    if (x < box.left - 40 || x > box.right + 40 || y < box.top - 60 || y > box.bottom + 60) return;
    let best = Infinity, r;
    for (const t of g.children) {
      const q = t.getBoundingClientRect();
      const d = Math.hypot(Math.max(q.left - x, 0, x - q.right), Math.max(q.top - y, 0, y - q.bottom));
      if (d < best) { best = d; target = t; r = q; }
    }
    if (!target || target === tile) { target = null; return; }
    const wide = r.width > box.width * .7;   // full-width card: aim above/below instead of left/right
    after = wide ? y > r.top + r.height / 2 : x > r.left + r.width / 2;
    Object.assign(dropLine.style, wide
      ? { display: 'block', left: r.left + 'px', top: (after ? r.bottom + 3 : r.top - 9) + 'px', width: r.width + 'px', height: '6px' }
      : { display: 'block', left: (after ? r.right + 2 : r.left - 8) + 'px', top: r.top + 'px', width: '6px', height: r.height + 'px' });
  };
  const tick = () => {
    const dy = y < 110 ? -16 : y > innerHeight - 110 ? 16 : 0;
    if (dy) scrollBy({ top: dy, behavior: 'instant' });
    aim(); raf = requestAnimationFrame(tick);
  };
  const move = e => {
    if (e.pointerId !== id) return;
    x = e.clientX; y = e.clientY;
    if (!on) {
      if (Math.hypot(x - e0.clientX, y - e0.clientY) < 6) return;
      on = true; tile.setPointerCapture?.(id); tile.classList.add('dragging');
      dragChip.textContent = title; dragChip.style.display = 'block'; tick();
    }
    e.preventDefault();
    dragChip.style.transform = `translate(${Math.min(x + 14, innerWidth - dragChip.offsetWidth - 8)}px,${y + 14}px)`;
  };
  const end = e => {
    if (e.pointerId !== undefined && e.pointerId !== id) return;
    if (e.type === 'keydown' && e.key !== 'Escape') return;
    removeEventListener('pointermove', move); removeEventListener('pointerup', end); removeEventListener('pointercancel', end); removeEventListener('keydown', end);
    cancelAnimationFrame(raf); tile.classList.remove('dragging');
    dropLine.style.display = dragChip.style.display = 'none';
    if (on && e.type === 'pointerup' && target) moveTile(name, tile, target, after);
  };
  addEventListener('pointermove', move, { passive: false }); addEventListener('pointerup', end); addEventListener('pointercancel', end); addEventListener('keydown', end);
}
function setArranging(v) {
  arranging = hideRemoved = v;
  document.body.classList.toggle('arranging', v);
  document.body.classList.toggle('clean-preview', v);
  if (activePrev) activePrev();
  hideOutline(); applyElements(); rerender(); updateBar(); placeCrosses();
}

/* ---------- ELEMENT LIST ---------- */
const SECTIONS = { work: 'Work', shorts: 'Shorts', photo: 'Photo', about: 'About', book: 'Book' };
ui('section-hero', 'Whole top section', '#top', { pos: 'section' });
ui('section-clients', 'Whole client strip', '.clients', { pos: 'section' });
Object.entries(SECTIONS).forEach(([id, n]) => {
  ui('section-' + id, `Whole ${n} section`, '#' + id, { pos: 'section', also: `a[href="#${id}"]` });
  ui(id + '-label', `${n}: small label`, id === 'book' ? '#book .section-head .label' : `#${id} .label`);
  ui(id + '-title', `${n}: heading`, `#${id} h2`);
  ui('nav-' + id, `Menu: ${n}`, id === 'book' ? '.nav-right .btn' : `.nav nav a[href="#${id}"]`, { also: `.mobile-menu a[href="#${id}"]` });
});
[
  ['nav-logo', 'SK logo', '.mark'], ['nav-menu', 'Phone menu button', '.menu-btn'],
  ['hero-thumbnails', 'Moving thumbnails', '.strips', { pos: 'mid' }], ['film-grain', 'Film grain texture', '.grain', { pos: 'corner' }],
  ['hero-film', 'KODAK film line', '.hero .edge'], ['hero-name', 'Your name', '.hero h1'], ['hero-roles', 'All job titles', '.roles'],
  ['hero-intro', 'Intro sentence', '.hero-sub'], ['hero-see-work', 'See the work button', '.hero-cta a:nth-child(1)'],
  ['hero-start', 'Start a project button', '.hero-cta a:nth-child(2)'], ['hero-scroll', 'Scroll hint', '.scroll-hint'],
  ['clients-label', '"Worked with" label', '.clients .label'],
  ['work-filters', 'Work: all filters', '#chips'], ['work-titles', 'Titles on ALL work cards', '#workGrid .vmeta h4'], ['work-credits', 'Credits on ALL work cards', '#workGrid .vmeta span'], ['work-roles', 'Job titles (DP, Filmmaker…) on ALL work cards', '.vmeta .vrole'],
  ['shorts-play-all', 'Play all button', '#openFeed'], ['shorts-filters', 'Shorts: all filters', '#shortChips'],
  ['shorts-tags', 'Tags on ALL shorts', '.stile .tag'], ['shorts-views', 'View counts on ALL shorts', '.stile .views'], ['shorts-captions', 'Captions on ALL shorts', '.stile .cap'],
  ['shorts-more', 'Shorts: Load more (the rest of the shorts will not show)', '#moreShorts'],
  ['photo-filters', 'Photo: all filters', '#photoChips'], ['photo-tags', 'Client tags on ALL photos', '.ptag'],
  ['photo-more', 'Photo: Load more (the rest of the photos will not show)', '#morePhotos'],
  ['about-p1', 'About: first paragraph', '.about-copy > p:nth-of-type(1)'], ['about-p2', 'About: second paragraph', '.about-copy > p:nth-of-type(2)'],
  ['services', 'Whole services list', '.services'], ['service-numbers', 'ALL service numbers', '.services span'],
  ['form', 'Whole inquiry form', '#inquiry'], ['form-submit', 'Send inquiry button', '#inquiry button[type=submit]'],
  ...[['first', 'First name'], ['last', 'Last name'], ['email', 'Email'], ['phone', 'Phone'], ['subject', 'Subject'], ['message', 'Message'], ['heard', 'How did you hear about me?']]
    .map(([n, l]) => ['field-' + n, `Form field: ${l}`, `#inquiry label:has([name="${n}"])`]),
  ['call-card', 'Whole call box', '.book-side .card:nth-child(1)'], ['call-label', 'Call box: label', '.book-side .card:nth-child(1) .label'],
  ['call-title', 'Call box: heading', '.book-side h3'], ['call-text', 'Call box: text', '.book-side .card:nth-child(1) p:not(.label)'], ['call-button', 'Pick a time button', '#openCal'],
  ['direct-card', 'Whole Direct box', '.book-side .card:nth-child(2)'], ['direct-label', 'Direct box: label', '.book-side .card:nth-child(2) .label'],
  ['direct-email', 'Email link', '#emailLink'], ['direct-instagram', 'Instagram link', '.direct[href*="ig.me"]'], ['direct-youtube', 'YouTube link', '.direct[href*="youtube"]'],
  ['footer', 'Whole footer', '.foot', { pos: 'section' }], ['footer-copyright', 'Copyright', '.foot > span:first-child'],
  ['footer-film', 'END OF ROLL line', '.foot .edge'], ['footer-top', 'Back to top link', '.foot > a'],
].forEach(a => ui(...a));
document.querySelectorAll('.services li').forEach(li => {
  const n = li.lastChild.textContent.trim(); li.dataset.service = slug(n);
  ui('service-' + slug(n), `Service: ${n}`, `[data-service="${slug(n)}"]`);
});
applyElements();
layoutPhotos();

/* ---------- MOVING ROWS PICKER (?edit) ---------- */
function openRowPicker() {
  if ($('.rp')) return;
  const names = { top: 'Top', mid: 'Middle', bot: 'Bottom' };
  const igName = p => p.client || (p.alt || '').replace(/\s*#.*$/, '').replace(/\.mp4$/, '').slice(0, 60) || 'Instagram post';
  const allIG = [...D.clientIG, ...D.ownIG].filter(p => pub(p.code));
  const groups = [
    ['Videos', WORK.filter(v => pub(v.id)).map(v => [v.id, v.title + (v.src === 'ig' ? ' · Instagram' : '')])],
    ['Shorts & reels', [...D.ytShorts.filter(v => pub(v.id)).map(v => [v.id, v.title]),
                        ...allIG.filter(p => p.kind === 'reel').map(p => [p.code, igName(p) + ' · reel'])]],
    ['Photos', allIG.filter(p => p.kind === 'p').map(p => [p.code, igName(p) + ' · photo'])],
  ];
  const box = el('div', 'rp', `<div class="rp-card"><div class="rp-head"><div><b>Moving rows</b><span>Pick which projects loop in each row at the top of the page. One can be in more than one row.</span></div>
    <button class="rp-close" type="button">Done</button></div><div class="rp-tabs"></div><div class="rp-counts"></div><div class="rp-list"></div></div>`);
  const list = box.querySelector('.rp-list'), counts = box.querySelector('.rp-counts');
  const paint = () => {
    counts.textContent = ROW_KEYS.map(k => `${names[k]}: ${ROWS[k].filter(pub).length}`).join('  ·  ');
    list.querySelectorAll('[data-row]').forEach(b => b.classList.toggle('on', ROWS[b.dataset.row].includes(b.closest('.rp-item').dataset.id)));
  };
  const tabs = box.querySelector('.rp-tabs');
  const show = g => {
    list.innerHTML = '';
    tabs.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', i === g));
    groups[g][1].forEach(([id, title]) => {
      const it = el('div', 'rp-item', `<img src="${thumbOf(id)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'"><span class="rp-t">${esc(title)}</span>
        <span class="rp-btns">${ROW_KEYS.map(k => `<button type="button" data-row="${k}">${names[k]}</button>`).join('')}</span>`);
      it.dataset.id = id; list.appendChild(it);
    });
    list.scrollTop = 0; paint();
  };
  groups.forEach(([name, items], i) => { const b = el('button', '', `${name} <small>${items.length}</small>`); b.type = 'button'; b.onclick = () => show(i); tabs.appendChild(b); });
  list.addEventListener('click', e => {
    const b = e.target.closest('[data-row]'); if (!b) return;
    const id = b.closest('.rp-item').dataset.id, r = ROWS[b.dataset.row];
    ROWS = { ...ROWS, [b.dataset.row]: r.includes(id) ? r.filter(x => x !== id) : [...r, id] };
    window.STRIP_ROWS = ROWS;
    paint(); buildStrips();
    save('/api/strips', () => ({ rows: ROWS }));
  });
  const close = () => { box.remove(); removeEventListener('keydown', esc_); };
  const esc_ = e => { if (e.key === 'Escape') close(); };
  box.querySelector('.rp-close').onclick = close;
  box.addEventListener('click', e => { if (e.target === box) close(); });
  addEventListener('keydown', esc_);
  document.body.appendChild(box); show(0);
}

/* ---------- REMOVE ANYTHING (?edit) ----------
   Hover any part of the page: it gets an outline and a × (saved as "css:<path>" with the other removed elements).
   "Bigger" selects the box around it. */
function cssPath(e) {
  const parts = [];
  while (e && e !== document.body && e !== document.documentElement) {
    if (e.id) { parts.unshift('#' + CSS.escape(e.id)); break; }
    let n = 1, p = e; while ((p = p.previousElementSibling)) if (p.tagName === e.tagName) n++;
    parts.unshift(`${e.tagName.toLowerCase()}:nth-of-type(${n})`);
    e = e.parentElement;
  }
  if (!parts.length) return null;
  if (!parts[0].startsWith('#')) parts.unshift('body');
  return parts.join(' > ');
}
function anyRemover() {
  const SKIP = '.curate-bar, .ux-layer, .nx-ui, .rp, .stile, .vcard, .ptile, .lb, .strips, .marquee, .modal, .feed, .drop-line, .drag-chip';
  const box = document.body.appendChild(el('div', 'nx-box nx-ui'));
  const bar = document.body.appendChild(el('div', 'nx-bar nx-ui', '<button type="button" class="nx-x"></button><button type="button" class="nx-up">Bigger ↑</button>'));
  let cur = null, held = false;
  const key = () => cur && 'css:' + cssPath(cur);
  const paint = () => {
    if (!cur || arranging || hideRemoved) { box.style.display = bar.style.display = 'none'; return; }
    const r = cur.getBoundingClientRect();
    Object.assign(box.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    bar.style.display = 'flex';
    const gone = GONE.has(key());
    bar.querySelector('.nx-x').textContent = gone ? '↺ Restore' : '× Remove';
    bar.classList.toggle('restore', gone);
    const top = r.top > 40 ? r.top - 34 : r.top + 4;
    bar.style.left = Math.max(6, Math.min(r.right - bar.offsetWidth, innerWidth - bar.offsetWidth - 6)) + 'px';
    bar.style.top = Math.max(6, top) + 'px';
  };
  let raf = 0;
  document.addEventListener('mousemove', e => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const t = e.target;
      if (!(t instanceof Element) || t.closest('.nx-ui')) return;          // on the × bar: keep the current pick
      if (held && cur && cur.contains(t)) return;                          // "Bigger" pick sticks while inside it
      held = false;
      const pick = t.closest(SKIP) || t === document.body || t === document.documentElement ? null : t;
      if (pick !== cur) { cur = pick; paint(); }
    });
  });
  addEventListener('scroll', paint, { passive: true });
  document.addEventListener('mouseleave', () => { cur = null; paint(); });
  bar.querySelector('.nx-x').onclick = e => {
    e.stopPropagation(); const k = key(); if (!k) return;
    toggleElement(k); if (GONE.has(k) && !showOld) cur = null; paint();
  };
  bar.querySelector('.nx-up').onclick = e => {
    e.stopPropagation();
    const up = cur && cur.parentElement;
    if (up && up !== document.body && !up.closest(SKIP)) { cur = up; held = true; paint(); }
  };
}

/* ---------- EDIT BAR ---------- */
const undoStack = [];
let saveState = '', saveQueue = Promise.resolve(), saveFailed = '', bar;
/* saves one change at a time, so two open tabs can't overwrite each other's lists */
function save(url, body, done) {
  saveState = saveFailed || 'Saving…'; updateBar();
  saveQueue = saveQueue.then(async () => {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body()) });
      if (r.status === 409) saveFailed = 'Not saved: order changed in another tab, refresh';
      else if (!r.ok) throw 0;
      else if (done) done();
    } catch { saveFailed = 'Not saved: restart serve.py, then refresh'; }
    saveState = saveFailed || 'Saved'; updateBar();
  });
}
function saveToggle(kind, id, removed) { save('/api/toggle', () => ({ kind, id, removed })); }
function saveOrder(name, ids) { save('/api/order', () => ({ list: name, ids, base: SAVED_ORDER[name] }), () => { SAVED_ORDER[name] = ids; }); }
function toggleHidden(id, fromUndo) {
  HIDDEN.has(id) ? HIDDEN.delete(id) : HIDDEN.add(id);
  if (!fromUndo) undoStack.push(['post', id]);
  const tiles = document.querySelectorAll(`[data-cid="${CSS.escape(id)}"]`);
  if (HIDDEN.has(id) && !showOld) {   // gone at once, no greyed-out tile
    tiles.forEach(t => t.remove());
    photoTiles = photoTiles.filter(p => p.el.isConnected); layoutPhotos();
    renumber('work'); renumber('shorts'); renumber('photos');
  } else if (!HIDDEN.has(id) && !tiles.length) rerender();   // undo: put it back
  else tiles.forEach(t => t.classList.toggle('removed', HIDDEN.has(id)));
  markFeature();
  saveToggle('post', id, HIDDEN.has(id));
}
function toggleElement(key, fromUndo) {
  GONE.has(key) ? GONE.delete(key) : GONE.add(key);
  if (!fromUndo) undoStack.push(['element', key]);
  applyElements(); placeCrosses();
  saveToggle('element', key, GONE.has(key));
}
function rerender() { renderWork(curW); setShorts(curS); setPhotos(curP); }
function updateBar() {
  if (!bar) return;
  if (EDIT) {
    bar.querySelector('.cb-arrange').textContent = arranging ? 'Back to editing' : 'Rearrange videos';
    bar.querySelector('b').textContent = arranging ? 'Rearrange' : 'Edit mode';
    bar.querySelector('.cb-toggle').hidden = arranging;
    const old = bar.querySelector('.cb-old');
    old.hidden = arranging || hideRemoved || !(HIDDEN.size + GONE.size + HIDDEN_SLIDES.size);
    old.textContent = showOld ? 'Hide removed' : `Show removed (${HIDDEN.size + GONE.size + HIDDEN_SLIDES.size})`;
  }
  bar.querySelector('.cb-count').textContent = arranging ? 'Drag videos or use the arrows' : EDIT ? `Click any text to change it · ${GONE.size} elements · ${HIDDEN.size} posts · ${HIDDEN_SLIDES.size} carousel photos removed` : `${HIDDEN.size} removed`;
  bar.querySelector('.cb-save').textContent = saveState;
  bar.querySelector('.cb-undo').disabled = !undoStack.length;
  bar.querySelector('.cb-toggle').textContent = hideRemoved ? (EDIT ? 'Back to editing' : 'Show removed') : 'Preview without removed';
}

/* one x per element, drawn in a layer above the page */
const crosses = new Map();
let layer, outline;
function placeCrosses() {
  if (!layer || hideRemoved) return;
  const navH = nav.getBoundingClientRect().bottom, used = [], S = 26;
  crosses.forEach((btn, key) => {
    const u = UI.get(key);
    const t = [...document.querySelectorAll(u.sel)].find(n => n.getClientRects().length);
    btn._target = t; btn.hidden = true;
    if (!t) return;
    const r = t.getBoundingClientRect();
    let x = Math.min(r.right, innerWidth - 4) - S / 2, y = r.top - 6;
    if (t.matches('h1,h2,h3,h4,p,span:not(.tag):not(.ptag),.nav nav a,.mark,.foot > a')) {   // text: sit just after the words, not the box edge
      const range = document.createRange(); range.selectNodeContents(t);
      x = Math.min(range.getBoundingClientRect().right, r.right) + 2; y = r.top - 8;
    }
    if (u.pos === 'section') { x = 16; y = r.top + (key === 'section-hero' ? 84 : 8); }
    if (u.pos === 'mid') { x = innerWidth * .62; y = r.top + r.height * .5; }
    if (u.pos === 'corner') { x = innerWidth; y = innerHeight - 60; }
    if (r.left > innerWidth || r.right < 0 || y > innerHeight || y < (nav.contains(t) ? -10 : navH)) return;
    btn.hidden = false;
    const w = btn.offsetWidth || S;
    x = Math.max(4, Math.min(x, innerWidth - w - 4)); y = Math.max(4, y);
    const hit = () => used.some(q => x < q.x + q.w + 2 && x + w + 2 > q.x && y < q.y + S && y + S > q.y);
    for (let i = 0; i < 12 && hit(); i++) { if (u.pos === 'section') y += S + 2; else if (x - S - 2 >= 4) x -= S + 2; else { x = innerWidth - w - 4; y += S + 2; } }
    used.push({ x, y, w });
    btn.style.transform = `translate(${x}px,${y}px)`;
    const gone = GONE.has(key);
    btn.classList.toggle('gone', gone);
    btn.firstChild.textContent = gone ? '↺' : '×';
    btn.setAttribute('aria-label', `${gone ? 'Restore' : 'Remove'}: ${u.label}`);
  });
}
function showOutline(btn, label) {
  const r = btn._target?.getBoundingClientRect(); if (!r) return;
  Object.assign(outline.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
  const tip = outline.nextSibling; tip.textContent = label; tip.style.display = 'block';
  const b = btn.getBoundingClientRect();
  tip.style.left = Math.max(6, Math.min(b.left, innerWidth - tip.offsetWidth - 6)) + 'px';
  tip.style.top = (b.bottom + 34 > innerHeight ? b.top - 34 : b.bottom + 6) + 'px';
}
function hideOutline() { outline.style.display = outline.nextSibling.style.display = 'none'; }

if (CURATE) {
  document.body.classList.add('curating');
  bar = el('div', 'curate-bar', `<span class="cb-dot"></span><b>Edit mode</b><span class="cb-count"></span>
    ${EDIT ? '<button class="cb-arrange"></button><button class="cb-rows">Moving rows</button><button class="cb-old"></button>' : ''}<button class="cb-undo">Undo</button><button class="cb-toggle"></button><span class="cb-save" role="status"></span>
    <a class="cb-done" href="./">Done ↗</a>`);
  document.body.appendChild(bar);
  bar.querySelector('.cb-undo').onclick = () => { const u = undoStack.pop(); if (!u) return; if (u[0] === 'order') restoreOrder(u[1], u[2]); else if (u[0] === 'slideorder') setSlideOrder(u[1], u[2], true); else (u[0] === 'post' ? toggleHidden : u[0] === 'slide' ? toggleSlide : toggleElement)(u[1], true); };
  bar.querySelector('.cb-toggle').onclick = () => {
    hideRemoved = !hideRemoved;
    document.body.classList.toggle('clean-preview', EDIT && hideRemoved);
    applyElements(); rerender(); updateBar(); placeCrosses();
  };
  addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'z' && !/^(INPUT|TEXTAREA)$/.test(e.target.tagName) && !e.target.isContentEditable) { e.preventDefault(); bar.querySelector('.cb-undo').click(); }
  });
  updateBar();
}
if (EDIT) {
  document.body.classList.add('editing');
  layer = el('div', 'ux-layer');
  outline = el('div', 'ux-outline');
  layer.append(outline, el('div', 'ux-tip'));
  UI.forEach((u, key) => {
    const x = el('button', 'ux' + (u.pos ? ' wide' : ''), '<i>×</i>' + (u.pos ? `<span>${esc(u.label)}</span>` : ''));
    x.type = 'button'; x.dataset.key = key;
    x.onclick = () => toggleElement(key);
    x.onmouseenter = x.onfocus = () => showOutline(x, u.label);
    x.onmouseleave = x.onblur = hideOutline;
    crosses.set(key, x); layer.appendChild(x);
  });
  document.body.appendChild(layer);
  dropLine = document.body.appendChild(el('div', 'drop-line'));
  dragChip = document.body.appendChild(el('div', 'drag-chip'));
  bar.querySelector('.cb-arrange').onclick = () => setArranging(!arranging);
  bar.querySelector('.cb-rows').onclick = openRowPicker;
  anyRemover();
  bar.querySelector('.cb-old').onclick = () => { showOld = !showOld; applyElements(); rerender(); updateBar(); placeCrosses(); };
  // while rearranging, clicking a video shouldn't open it
  ['work', 'shorts'].forEach(n => gridOf(n).addEventListener('click', e => {
    if (arranging && !e.target.closest('.mv, .cx, .thbtn, .th-pop')) { e.stopPropagation(); e.preventDefault(); }
  }, true));
  let queued = false;
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; placeCrosses(); }); } };
  addEventListener('scroll', () => { hideOutline(); queue(); }, { passive: true });
  addEventListener('resize', queue);
  setInterval(queue, 500);   // catches posts and fonts loading in
  queue();
  if (PARAMS.has('arrange')) { setArranging(true); $('#work').scrollIntoView({ behavior: 'instant' }); }
}

/* ---------- mobile menu ---------- */
const menuBtn = $('#menuBtn'), mm = $('#mobileMenu');
menuBtn.onclick = () => { const o = mm.classList.toggle('open'); menuBtn.setAttribute('aria-expanded', o); document.body.classList.toggle('menu-open', o); };
mm.querySelectorAll('a').forEach(a => a.onclick = () => { mm.classList.remove('open'); document.body.classList.remove('menu-open'); menuBtn.setAttribute('aria-expanded', false); });

/* Layout (layout.js): size + position of a few elements; ?layout (or ?video) on localhost opens an editor that saves it */
(() => {
  const ITEMS = {
    heroName: { name: 'Name', sel: '.hero h1', def: { s: 170, x: 0, y: 0 }, size: ['Size', 60, 260], vars: v => ({ '--hn-fs': v.s + 'px', '--hn-x': v.x + 'px', '--hn-y': v.y + 'px' }) },
    heroRoles: { name: 'Job title', sel: '.hero .roles', def: { s: 32, x: 0, y: 0 }, size: ['Size', 14, 64], vars: v => ({ '--hr-fs': v.s + 'px', '--hr-x': v.x + 'px', '--hr-y': v.y + 'px' }) },
    heroSub: { name: 'Intro text', sel: '.hero .hero-sub', def: { s: 21, x: 0, y: 0 }, size: ['Text size', 14, 40], vars: v => ({ '--hs-fs': v.s + 'px', '--hs-x': v.x + 'px', '--hs-y': v.y + 'px' }) },
    bookVideo: { name: 'Book video', sel: '.book-media', drag: '.book-media video', def: { s: 560, x: 0, y: 0 }, size: ['Size', 200, 800], vars: v => ({ '--bv-w': v.s + 'px', '--bv-x': v.x + 'px', '--bv-y': v.y + 'px' }) },
  };
  const L = window.LAYOUT || {};
  if (window.BOOK_VIDEO && !L.bookVideo) { const b = window.BOOK_VIDEO; L.bookVideo = { s: b.w, x: b.x, y: b.y }; }
  const V = {};
  const apply = k => { const it = ITEMS[k], n = document.querySelector(it.sel); if (!n) return; Object.entries(it.vars(V[k])).forEach(([p, val]) => n.style.setProperty(p, val)); };
  Object.keys(ITEMS).forEach(k => { V[k] = Object.assign({}, ITEMS[k].def, L[k] || {}); apply(k); });
  if (!/[?&](layout|video)\b/.test(location.search) || !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return;
  document.body.classList.add('vlayout');
  let saved = JSON.parse(JSON.stringify(V)), cur = /[?&]video\b/.test(location.search) ? 'bookVideo' : 'heroSub';
  const p = document.createElement('div'); p.className = 'vpanel';
  p.innerHTML = `<b>Layout</b><div class="pick">${Object.entries(ITEMS).map(([k, it]) => `<button type="button" data-pick="${k}">${it.name}</button>`).join('')}</div>
    <label><span data-l="s"></span><input type="range" data-k="s"><span data-o="s"></span></label>
    <label>Left / right<input type="range" data-k="x" min="-600" max="600"><span data-o="x"></span></label>
    <label>Up / down<input type="range" data-k="y" min="-400" max="400"><span data-o="y"></span></label>
    <div class="row"><button class="reset" type="button">Undo changes</button><button class="save" type="button">Save</button></div><small></small>`;
  document.body.appendChild(p);
  const msg = p.querySelector('small');
  const sync = () => {
    const it = ITEMS[cur], v = V[cur], s = p.querySelector('[data-k="s"]');
    p.querySelector('[data-l="s"]').textContent = it.size[0]; s.min = it.size[1]; s.max = it.size[2];
    p.querySelectorAll('input').forEach(i => { i.value = v[i.dataset.k]; p.querySelector(`[data-o="${i.dataset.k}"]`).textContent = v[i.dataset.k]; });
    p.querySelectorAll('[data-pick]').forEach(b => b.classList.toggle('on', b.dataset.pick === cur));
    document.querySelectorAll('.vsel').forEach(n => n.classList.remove('vsel'));
    document.querySelector(it.drag || it.sel)?.classList.add('vsel');
    apply(cur);
  };
  const changed = () => { sync(); msg.textContent = 'Not saved yet'; };
  const select = k => { cur = k; sync(); const n = document.querySelector(ITEMS[k].sel); n && n.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
  p.addEventListener('click', e => { const k = e.target.dataset.pick; if (k) select(k); });
  p.addEventListener('input', e => { const k = e.target.dataset.k; if (k) { V[cur][k] = +e.target.value; changed(); } });
  p.querySelector('.reset').onclick = () => { Object.keys(ITEMS).forEach(k => { V[k] = { ...saved[k] }; apply(k); }); sync(); msg.textContent = 'Back to the last saved layout'; };
  p.querySelector('.save').onclick = async () => {
    try { const r = await fetch('/api/layout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(V) });
      if (!r.ok) throw 0; saved = JSON.parse(JSON.stringify(V)); msg.textContent = 'Saved ✓'; } catch { msg.textContent = 'Could not save, is serve.py running?'; }
  };
  Object.entries(ITEMS).forEach(([k, it]) => {
    const n = document.querySelector(it.drag || it.sel); if (!n) return;
    let d = null;
    n.addEventListener('pointerdown', e => { if (cur !== k) { cur = k; sync(); } d = { sx: e.clientX, sy: e.clientY, x: V[k].x, y: V[k].y }; n.setPointerCapture(e.pointerId); e.preventDefault(); });
    n.addEventListener('pointermove', e => { if (!d) return; V[k].x = Math.round(d.x + e.clientX - d.sx); V[k].y = Math.round(d.y + e.clientY - d.sy); changed(); });
    n.addEventListener('pointerup', () => { d = null; });
  });
  sync(); msg.textContent = 'Pick an item, then drag it or use the sliders. Position applies on computers.';
  setTimeout(() => select(cur), 600);
})();
