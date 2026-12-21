// Editor en línea de una sección (/admin/textos/<sección>): se toca un texto de la parte de la página dibujada y se cambia en
// su lugar con un <textarea> (nunca contenteditable: no entra HTML pegado y el teclado del celular se porta bien). Todo lo que
// se escribe entra con .value / .textContent, jamás como HTML.
//
// No hay botón Guardar: cada texto se guarda solo (como borrador, todavía no se ve en la página) al tocar "Listo", al tocar otro
// texto, con Enter (en los de una línea), al tocar "Ver cómo queda" o "Publicar" y al salir de la pantalla. Escape cancela y
// descarta ese cambio. Los guardados van en una COLA con un único pedido en vuelo que manda el último valor de cada texto;
// si no hay internet se reintenta apenas vuelve. Lo pendiente además se copia en sessionStorage (por pantalla) para recuperarlo
// si se cierra la sesión o se recarga. Archivo externo: la CSP del panel no admite scripts inline.
// Sin JS la página muestra la parte dibujada (inert) y avisa que hace falta JavaScript: es el único camino para cambiar textos.
(function () {
  var root = document.querySelector('[data-editor]');
  if (!root) return;
  var stage = root.querySelector('[data-ed-stage]');
  var bar = root.querySelector('[data-ed-bar]');
  if (!stage || !bar) return;
  var countEl = bar.querySelector('[data-ed-count]');
  var undoBtn = bar.querySelector('[data-ed-undo]');
  var loginBtn = bar.querySelector('[data-ed-login]');
  var section = root.getAttribute('data-section') || '';
  var PAIR = ['hero.title', 'hero.highlight'];
  var DEBOUNCE = 400;
  var RETRY = [2000, 5000, 10000, 20000, 30000];
  var IDLE = 'Lo que cambiás queda guardado solo. Tus clientas lo ven cuando tocás Publicar.';
  var SAVED = 'Guardado. Tus clientas lo ven cuando tocás Publicar.';
  var STORE = 'adm-ed:' + section;

  function cps(v) { return Array.from(v); }
  function norm(v, kind) {
    var t = String(v).replace(/\r\n?/g, '\n').trim();
    return kind === 'line' ? t.replace(/\n+/g, ' ') : t.replace(/\n{3,}/g, '\n\n');
  }
  function plain(v) { return v.split(' ').join(' '); }
  function letras(n) { return n + (n === 1 ? ' letra' : ' letras'); }
  function pairOf(k) { return PAIR.indexOf(k) >= 0 ? PAIR : [k]; }
  function shown(k) { return k === 'hero.highlight' ? 'hero.title' : k; }

  // Datos de cada texto (los dejó el servidor en atributos data-*).
  // base: lo último guardado; committed: lo último que se mandó a guardar; value: lo que muestra el cuadro; orig: lo de al abrir.
  var meta = {};
  Array.prototype.forEach.call(root.querySelectorAll('[data-ed-field]'), function (el) {
    var k = el.getAttribute('data-key');
    var base = el.getAttribute('data-base') || '';
    meta[k] = {
      key: k, label: el.getAttribute('data-label') || k, kind: el.getAttribute('data-kind') || 'line',
      max: Number(el.getAttribute('data-max')) || 0, rev: Number(el.getAttribute('data-rev')) || 0,
      base: base, committed: base, orig: base, value: el.getAttribute('data-value') || '',
      error: el.getAttribute('data-error') || '', conflict: null,
    };
  });

  // Los textos editables de la parte dibujada
  var targets = {};
  Array.prototype.forEach.call(stage.querySelectorAll('[data-live-key]'), function (el) {
    var k = el.getAttribute('data-live-key');
    if (meta[k] && !targets[k]) targets[k] = el;
  });
  // Nada de la parte dibujada lleva a otra página
  Array.prototype.forEach.call(stage.querySelectorAll('a'), function (a) {
    a.removeAttribute('href'); a.removeAttribute('target'); a.removeAttribute('rel');
  });

  function buildTitle(h1, title, word) {
    var at = word === '' ? -1 : plain(title).indexOf(plain(word));
    while (h1.firstChild) h1.removeChild(h1.firstChild);
    if (at < 0) { h1.appendChild(document.createTextNode(title)); return; }
    var brush = document.createElement('span');
    brush.className = 'brush';
    brush.textContent = title.slice(at, at + word.length);
    h1.appendChild(document.createTextNode(title.slice(0, at)));
    h1.appendChild(brush);
    h1.appendChild(document.createTextNode(title.slice(at + word.length)));
  }
  function show(k) {
    k = shown(k);
    var el = targets[k];
    if (!el) return;
    var m = meta[k];
    var text = norm(m.value, m.kind);
    if (k === 'hero.title') {
      var hi = meta['hero.highlight'] ? norm(meta['hero.highlight'].value, 'line') : '';
      buildTitle(el, text === '' ? '(sin texto)' : text, hi);
    } else {
      el.textContent = text === '' ? '(sin texto)' : text;
    }
  }
  function differs(a, b, kind) { return norm(a, kind) !== norm(b, kind); }
  function problem(k) {
    var m = meta[k];
    var v = norm(m.value, m.kind);
    if (k === 'hero.highlight') {
      var t = norm(meta['hero.title'].value, 'line');
      if (v === '') return 'La palabra en verde no puede quedar vacía.';
      return plain(t).indexOf(plain(v)) < 0 ? 'La palabra en verde tiene que estar escrita igual dentro del título.' : '';
    }
    if (v === '') return 'No puede quedar vacío.';
    if (/<\/?[a-zA-Z!?]/.test(v)) return 'Escribí solo texto, sin códigos raros (como <b>).';
    if (m.max && cps(v).length > m.max) return 'Se pasó por ' + letras(cps(v).length - m.max) + '. Sacá un poco y listo.';
    return '';
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Copia de lo pendiente en sessionStorage (por pantalla): { clave: { v: texto, r: versión que se leyó } }
  function readStore() {
    try { var o = JSON.parse(window.sessionStorage.getItem(STORE) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
  }
  function writeStore(o) {
    try { if (Object.keys(o).length) window.sessionStorage.setItem(STORE, JSON.stringify(o)); else window.sessionStorage.removeItem(STORE); } catch (e) { /* sin almacenamiento: se sigue igual */ }
  }
  var pending = {};   // clave -> texto ya escrito, falta mandarlo
  var inflight = null; // { clave: texto } del único pedido en curso
  function waiting(k) { return pending[k] !== undefined || (inflight !== null && inflight[k] !== undefined); }
  function storeSync(k) {
    var o = readStore();
    pairOf(k).forEach(function (x) {
      if (!meta[x]) return;
      if (waiting(x) || differs(meta[x].value, meta[x].base, meta[x].kind)) o[x] = { v: meta[x].value, r: meta[x].rev };
      else delete o[x];
    });
    writeStore(o);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Estado de la barra de abajo
  var net = '';        // '' | 'offline' | 'later' (reintento programado)
  var blocked = '';    // '' | 'login' | 'error'
  var notice = '';
  var visitSaved = false;
  var undo = [];
  var open = null;     // { keys, host, box, ta, hi, pairWarn, errs }

  function hasPending() { return Object.keys(pending).some(function (k) { return !meta[k].conflict; }); }
  function hasWork() { return hasPending() || inflight !== null || (open !== null && openChanged()); }
  function openChanged() { return open.keys.some(function (k) { return differs(meta[k].value, meta[k].committed, meta[k].kind); }); }
  function flagged() {
    return Object.keys(meta).filter(function (k) { return meta[k].error && !(open && open.keys.indexOf(k) >= 0); })[0];
  }
  function statusText() {
    var f = flagged();
    if (blocked === 'login') return 'Tu sesión se cerró. Lo que escribiste queda en este celular: tocá Entrar de nuevo.';
    if (net === 'offline') return 'Sin internet: lo guardamos apenas vuelva';
    if (net === 'later') return 'No pudimos guardar ahora. Probamos de nuevo en unos segundos.';
    if (blocked === 'error') return 'No pudimos guardar. Lo que escribiste queda en este celular: recargá la página y probá de nuevo.';
    if (inflight || hasPending()) return (notice ? notice + ' ' : '') + 'Guardando…';
    if (f) return 'Revisá este texto: ' + meta[f].label + '. ' + meta[f].error;
    if (Object.keys(meta).some(function (k) { return meta[k].conflict; })) return 'Hay un texto que cambió otra persona. Mirá lo último que hay.';
    return (notice ? notice + ' ' : '') + (visitSaved ? SAVED : IDLE);
  }
  function renderStatus() {
    var t = statusText();
    if (countEl.textContent !== t) countEl.textContent = t;
    var bad = blocked !== '' || net !== '' || !!flagged();
    countEl.classList.toggle('adm-ed-count--bad', bad);
    if (loginBtn) loginBtn.hidden = blocked !== 'login';
  }
  function refresh() {
    undoBtn.disabled = undo.length === 0;
    Object.keys(targets).forEach(function (k) {
      var t = targets[k].closest('a,button,summary') || targets[k];
      var on = pairOf(k).some(function (x) { return meta[x] && differs(meta[x].value, meta[x].orig, meta[x].kind); });
      var badK = pairOf(k).some(function (x) { return meta[x] && (meta[x].error || meta[x].conflict); });
      t.classList.toggle('adm-ed-changed', !!on);
      t.classList.toggle('adm-ed-bad', !!badK);
    });
    renderStatus();
  }

  // El botón "Publicar" de arriba: se prende apenas se guarda algo, sin recargar (con el cartel viejo no: lleva a /admin/publicar)
  var tools = document.querySelector('.adm-tools');
  var pub = tools ? tools.querySelector('.adm-publish') : null;
  // A /admin/publicar se va con el mismo `?desde=` que lleva "Ver cómo queda" (así el "No, volver" de allá regresa a esta parte)
  function publishHref() {
    if (pub && pub.tagName === 'A' && pub.getAttribute('href')) return pub.getAttribute('href');
    var pv = tools ? Array.prototype.filter.call(tools.querySelectorAll('a'), function (x) { return !x.classList.contains('adm-publish'); })[0] : null;
    var m = pv && /[?&]desde=([\w-]+)/.exec(pv.getAttribute('href') || '');
    return '/admin/publicar' + (m ? '?desde=' + m[1] : '');
  }
  function ensurePublish(dot) {
    if (!pub) return;
    if (pub.tagName === 'BUTTON') {
      var a = document.createElement('a');
      a.setAttribute('href', publishHref());
      a.className = pub.className;
      a.textContent = 'Publicar';
      pub.parentNode.replaceChild(a, pub);
      pub = a;
    }
    if (dot && !pub.querySelector('.adm-dot')) {
      var d = document.createElement('span');
      d.className = 'adm-dot'; d.setAttribute('aria-hidden', 'true');
      pub.appendChild(d);
      pub.setAttribute('aria-label', 'Publicar: hay cambios sin publicar');
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // La cola: un único pedido en vuelo; lo nuevo espera y se manda junto, con el último valor de cada texto
  var timer = null, retryTimer = null, tries = 0;
  var watchers = [];
  function notify() { watchers.slice().forEach(function (w) { w(); }); }
  function token() {
    var b = new Uint8Array(18);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(b);
    else for (var i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256);
    var s = '';
    for (var j = 0; j < b.length; j++) s += String.fromCharCode(b[j]);
    return window.btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function schedule(now) {
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(drain, now ? 0 : DEBOUNCE);
  }
  function requeue(sent) {
    Object.keys(sent).forEach(function (k) { if (pending[k] === undefined) pending[k] = sent[k]; });
  }
  function body(vals) {
    var p = new URLSearchParams();
    p.set('modo', 'guardar-seccion'); p.set('seccion', section); p.set('form_token', token());
    Object.keys(vals).forEach(function (k) { p.set('v.' + k, vals[k]); p.set('rev.' + k, String(meta[k].rev)); });
    return p.toString();
  }
  function request(vals) {
    return window.fetch('/api/admin/textos', {
      method: 'POST', credentials: 'same-origin', keepalive: true,
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body(vals),
    });
  }
  // El par título / palabra en verde viaja siempre junto
  function withPair(keys) {
    var out = keys.slice();
    if (out.some(function (k) { return PAIR.indexOf(k) >= 0; })) PAIR.forEach(function (k) { if (meta[k] && out.indexOf(k) < 0) out.push(k); });
    return out;
  }
  function drain() {
    if (timer) { window.clearTimeout(timer); timer = null; }
    if (inflight || blocked === 'login') return;
    var keys = withPair(Object.keys(pending).filter(function (k) { return !meta[k].conflict; }));
    if (keys.length === 0) { renderStatus(); notify(); return; }
    if (window.navigator && window.navigator.onLine === false) { net = 'offline'; later(); return; }
    var vals = {};
    keys.forEach(function (k) { vals[k] = pending[k] !== undefined ? pending[k] : meta[k].value; delete pending[k]; });
    inflight = vals;
    renderStatus();
    var p;
    try { p = request(vals); } catch (e) { p = Promise.reject(e); }
    p.then(function (res) {
      return res.json().then(function (d) { return d; }, function () { return {}; }).then(function (d) { return { status: res.status, data: d || {} }; });
    }).then(handle, function () { fail('net'); });
  }
  function later() {
    if (retryTimer) window.clearTimeout(retryTimer);
    var wait = RETRY[Math.min(tries, RETRY.length - 1)];
    tries++;
    retryTimer = window.setTimeout(function () { retryTimer = null; drain(); }, wait);
    refresh(); notify();
  }
  function fail(kind) {
    var sent = inflight || {};
    inflight = null;
    requeue(sent);
    if (kind === 'net') net = window.navigator && window.navigator.onLine === false ? 'offline' : 'later';
    else net = 'later';
    later();
  }
  // El 401 trae `login` (el login con `?desde=` de esta página). Solo se usa si sigue siendo un link interno al login:
  // si no, queda el link fijo. Nunca se toma otra dirección del servidor ni del cliente.
  var LOGIN = '/api/auth/login';
  function setLoginHref(d) {
    if (!loginBtn) return;
    var l = d && d.login;
    var ok = typeof l === 'string' && (l === LOGIN || l.indexOf(LOGIN + '?') === 0) && l.indexOf('//') < 0 && l.indexOf('\\') < 0;
    loginBtn.setAttribute('href', ok ? l : LOGIN);
  }
  function handle(r) {
    var sent = inflight || {};
    var d = r.data;
    if (r.status === 200 && d.ok) {
      inflight = null; net = ''; blocked = ''; tries = 0; notice = '';
      Object.keys(sent).forEach(function (k) {
        meta[k].base = sent[k];
        if (d.revs && typeof d.revs[k] === 'number') meta[k].rev = d.revs[k];
        storeSync(k);
      });
      visitSaved = true;
      ensurePublish(true);
      refresh();
      if (hasPending()) schedule(true); else notify();
      return;
    }
    inflight = null;
    if (r.status === 401) { requeue(sent); blocked = 'login'; setLoginHref(d); refresh(); notify(); return; }
    if (r.status === 409 && d.conflict) {
      Object.keys(d.conflict).forEach(function (k) { if (meta[k]) meta[k].conflict = { value: String(d.conflict[k].value), rev: Number(d.conflict[k].rev) || 0 }; });
      requeue(sent);
      renderNotes(); refresh();
      if (hasPending()) schedule(true); else notify();
      return;
    }
    if (r.status === 400 && d.errors && Object.keys(d.errors).length) {
      var bad = {};
      Object.keys(d.errors).forEach(function (k) { if (meta[k]) { meta[k].error = String(d.errors[k]); pairOf(k).forEach(function (x) { bad[x] = 1; }); } });
      var rest = {};
      Object.keys(sent).forEach(function (k) { if (!bad[k]) rest[k] = sent[k]; });
      requeue(rest);
      refresh();
      var ko = Object.keys(d.errors).filter(function (k) { return meta[k]; })[0];
      if (ko && !open) openEditor(shown(ko));
      if (hasPending()) schedule(true); else notify();
      return;
    }
    if (r.status === 429 || r.status >= 500) { inflight = sent; fail('later'); return; }
    requeue(sent); blocked = 'error'; refresh(); notify();
  }

  // Termina de mandar lo pendiente (para "Ver cómo queda", "Publicar" y salir). Resuelve { ok } sin pasar de `limit` ms.
  function waitFor(cond, limit) {
    return new Promise(function (resolve) {
      var done = false, t = null;
      function end(v) { if (done) return; done = true; if (t) window.clearTimeout(t); watchers = watchers.filter(function (w) { return w !== check; }); resolve(v); }
      function check() { var v = cond(); if (v !== undefined) end(v); }
      watchers.push(check);
      t = window.setTimeout(function () { end(false); }, limit || 8000);
      check();
    });
  }
  function flush(limit) {
    if (open && !leave('save')) return Promise.resolve(false);
    if (blocked === 'login') return Promise.resolve(false);
    if (net) { net = ''; tries = 0; }
    drain();
    return waitFor(function () {
      if (blocked || net) return false;
      if (!inflight && !hasPending()) return !Object.keys(meta).some(function (k) { return meta[k].error || meta[k].conflict; });
      return undefined;
    }, limit);
  }

  // Cuando vuelve internet se manda enseguida
  window.addEventListener('online', function () { net = ''; tries = 0; if (retryTimer) { window.clearTimeout(retryTimer); retryTimer = null; } refresh(); drain(); });
  window.addEventListener('offline', function () { if (hasWork()) { net = 'offline'; refresh(); } });
  // Al salir de la pantalla o pasar a otra aplicación se manda todo lo que falte (un pedido propio que sobrevive a la página)
  function leaving() {
    if (open) leave('quiet');
    var vals = {};
    if (inflight) Object.keys(inflight).forEach(function (k) { vals[k] = inflight[k]; });
    Object.keys(pending).forEach(function (k) { if (!meta[k].conflict) vals[k] = pending[k]; });
    var keys = withPair(Object.keys(vals));
    if (keys.length === 0 || blocked === 'login') return;
    keys.forEach(function (k) { if (vals[k] === undefined) vals[k] = meta[k].value; });
    try { var p = request(vals); if (p && p.catch) p.catch(function () {}); } catch (e) { /* queda la copia en este celular */ }
  }
  window.addEventListener('pagehide', leaving);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') leaving(); });

  // ---------------------------------------------------------------------------------------------------------------
  // Guardar lo escrito en uno o varios textos (sin pedir nada al servidor todavía: entra en la cola)
  function commit(keys) {
    var ks = withPair(keys).filter(function (k) { return meta[k]; });
    if (!ks.some(function (k) { return differs(meta[k].value, meta[k].committed, meta[k].kind); })) return false;
    var prev = {};
    ks.forEach(function (k) {
      prev[k] = meta[k].committed;
      meta[k].committed = meta[k].value;
      pending[k] = meta[k].value;
      meta[k].error = '';
      storeSync(k);
    });
    undo.push(prev);
    if (undo.length > 50) undo.shift();
    ensurePublish(false);
    schedule();
    return true;
  }

  function grow(ta) {
    ta.style.height = 'auto';
    ta.style.height = ta.scrollHeight + 4 + 'px';
  }
  // El campo se escribe con la letra del texto que se está cambiando (tipo, tamaño, alineación)
  function typo(ta, el) {
    var cs = window.getComputedStyle(el);
    ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'textAlign', 'textTransform', 'fontStyle'].forEach(function (p) { ta.style[p] = cs[p]; });
  }
  function counter(m, v) {
    var left = m.max - cps(norm(v, m.kind)).length;
    return left < 0 ? 'Se pasó por ' + letras(-left) + '. Sacá un poco y listo.' : left === 0 ? 'Llegaste al máximo de letras.' : 'Te quedan ' + letras(left) + '.';
  }
  function para(text) { var p = document.createElement('p'); p.textContent = text; return p; }
  function button(text, cls) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = cls; b.textContent = text;
    return b;
  }

  // Un cuadro de edición (una línea o varias) de un texto
  function field(o, m, id, labelText, sizeFrom, onInput) {
    var wrap = document.createElement('div');
    var label = document.createElement('label'); label.setAttribute('for', id); label.textContent = labelText;
    var ta = document.createElement('textarea');
    ta.id = id; ta.value = m.value; ta.rows = 1;
    ta.style.setProperty('re' + 'size', 'none'); // partida a propósito: escrita entera, Tailwind la tomaría por una clase de la hoja pública
    if (sizeFrom) typo(ta, sizeFrom);
    var hint = para(counter(m, m.value)); hint.id = id + '-c';
    var err = para(m.error || ''); err.id = id + '-e'; err.className = 'adm-ed-err'; err.hidden = !m.error; err.setAttribute('role', 'alert');
    ta.setAttribute('aria-describedby', [hint.id, err.id].join(' '));
    if (m.error) ta.setAttribute('aria-invalid', 'true');
    [label, ta, hint, err].forEach(function (n) { wrap.appendChild(n); });
    o.errs[m.key] = { ta: ta, err: err };
    ta.addEventListener('input', function () {
      if (m.kind === 'line') { var f = ta.value.replace(/\n+/g, ' '); if (f !== ta.value) ta.value = f; }
      m.value = ta.value; m.error = '';
      hint.textContent = counter(m, ta.value);
      err.hidden = true; err.textContent = ''; ta.removeAttribute('aria-invalid');
      storeSync(m.key);
      grow(ta); refresh(); if (onInput) onInput();
    });
    ta.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); leave('cancel'); }
      else if (e.key === 'Enter' && m.kind === 'line' && !e.isComposing) { e.preventDefault(); leave('save'); }
    });
    return { wrap: wrap, ta: ta };
  }

  function openEditor(k) {
    k = shown(k);
    if (open) { if (open.keys[0] === k) { open.ta.focus(); return; } if (!leave('save-quiet')) return; }
    var el = targets[k];
    if (!el) return;
    var m = meta[k];
    var host = el.closest('a,button,summary') || el;
    var box = document.createElement('div');
    box.className = 'adm-ed-box'; box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Cambiando: ' + m.label);
    var o = { keys: [k], host: host, box: box, ta: null, hi: null, pairWarn: null, errs: {} };
    var main = field(o, m, 'ed-' + k.replace(/\./g, '-'), 'Cambiando: ' + m.label, el, function () { if (o.pairWarn) o.pairWarn(); });
    o.ta = main.ta;
    box.appendChild(main.wrap);
    if (k === 'hero.title' && meta['hero.highlight']) {
      var warnP = document.createElement('p'); warnP.className = 'adm-ed-warn'; warnP.setAttribute('role', 'status'); warnP.hidden = true;
      o.pairWarn = function () { var p = problem('hero.highlight'); warnP.textContent = p; warnP.hidden = p === ''; };
      var h = field(o, meta['hero.highlight'], 'ed-hero-highlight', 'Cambiar la palabra en verde (opcional)', null, o.pairWarn);
      h.wrap.className = 'adm-ed-green';
      h.wrap.appendChild(warnP);
      box.appendChild(h.wrap);
      o.hi = h.ta;
      o.keys.push('hero.highlight');
      o.pairWarn();
    }
    var done = button('Listo', 'btn btn-primary');
    done.addEventListener('click', function () { leave('save'); });
    box.appendChild(done);
    host.classList.add('adm-ed-gone');
    host.parentNode.insertBefore(box, host.nextSibling);
    open = o;
    grow(main.ta); if (o.hi) grow(o.hi);
    main.ta.focus();
    if (box.scrollIntoView) box.scrollIntoView({ block: 'center' });
    refresh();
  }

  // Cierra el cuadro. 'save': guarda lo escrito (si cambió); 'cancel': descarta ese cambio; 'quiet': igual que 'save' sin devolver
  // el foco; 'save-quiet': al pasar a otro texto. Con algo para corregir NO se cierra (devuelve false) y se muestra el error.
  function leave(mode) {
    if (!open) return true;
    var o = open;
    if (mode === 'cancel') {
      o.keys.forEach(function (k) { meta[k].value = meta[k].committed; meta[k].error = ''; storeSync(k); });
    } else {
      var changedKeys = o.keys.filter(function (k) { return differs(meta[k].value, meta[k].committed, meta[k].kind); });
      var check = changedKeys.length ? withPair(changedKeys).filter(function (k) { return meta[k]; }) : [];
      var bad = check.filter(function (k) { return problem(k) !== ''; })[0];
      if (bad) {
        meta[bad].error = problem(bad);
        var e = o.errs[bad];
        if (e) { e.err.textContent = meta[bad].error; e.err.hidden = false; e.ta.setAttribute('aria-invalid', 'true'); e.ta.focus(); }
        refresh();
        return false;
      }
      commit(changedKeys);
    }
    open = null;
    if (o.box.parentNode) o.box.parentNode.removeChild(o.box);
    o.host.classList.remove('adm-ed-gone');
    o.keys.forEach(show);
    refresh();
    if (mode === 'save' || mode === 'cancel') o.host.focus();
    return true;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Aviso junto al texto cuando otra persona lo cambió mientras tanto
  var notes = {};
  function renderNotes() {
    Object.keys(notes).forEach(function (k) { if (notes[k].parentNode) notes[k].parentNode.removeChild(notes[k]); delete notes[k]; });
    Object.keys(meta).forEach(function (k) {
      var d = shown(k);
      if (!meta[k].conflict || notes[d] || !targets[d]) return;
      var host = targets[d].closest('a,button,summary') || targets[d];
      var box = document.createElement('div');
      box.className = 'adm-ed-box'; box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Aviso: ' + meta[d].label);
      var p = para('Otra persona cambió este texto. Mirá lo último que hay.');
      p.className = 'adm-ed-note-text'; p.setAttribute('role', 'alert');
      var b = button('Traer lo último', 'btn btn-primary');
      b.addEventListener('click', function () { fetchLatest(d); });
      box.appendChild(p); box.appendChild(b);
      host.parentNode.insertBefore(box, host.nextSibling);
      notes[d] = box;
    });
  }
  function fetchLatest(d) {
    if (open) leave('cancel');
    pairOf(d).forEach(function (k) {
      var m = meta[k];
      if (!m || !m.conflict) return;
      m.value = m.base = m.committed = m.orig = m.conflict.value;
      m.rev = m.conflict.rev;
      m.conflict = null; m.error = '';
      delete pending[k];
      storeSync(k);
    });
    show(d);
    renderNotes(); refresh();
    if (targets[d]) (targets[d].closest('a,button,summary') || targets[d]).focus();
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Deshacer el último cambio (también lo ya guardado en esta visita): se vuelve a guardar el valor anterior
  undoBtn.addEventListener('click', function () {
    if (open) leave('save-quiet');
    var prev = undo.pop();
    if (!prev) { refresh(); return; }
    Object.keys(prev).forEach(function (k) {
      meta[k].value = prev[k]; meta[k].committed = prev[k]; meta[k].error = '';
      pending[k] = prev[k];
      storeSync(k);
      show(k);
    });
    refresh();
    schedule(true);
    undoBtn.focus();
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Cada texto editable es un botón (también para teclado y lector de pantalla)
  Object.keys(targets).forEach(function (k) {
    var ctl = targets[k].closest('a,button,summary') || targets[k];
    ctl.classList.add('adm-ed-target');
    ctl.setAttribute('role', 'button');
    ctl.setAttribute('tabindex', '0');
    ctl.setAttribute('aria-label', 'Tocá para cambiar: ' + meta[k].label);
    ctl.setAttribute('data-ed-open', k);
  });
  stage.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a');
    if (a) e.preventDefault();
    var c = e.target.closest && e.target.closest('[data-ed-open]');
    if (c) { e.preventDefault(); openEditor(c.getAttribute('data-ed-open')); }
  });
  stage.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var c = e.target.closest && e.target.closest('[data-ed-open]');
    if (c && c === e.target) { e.preventDefault(); openEditor(c.getAttribute('data-ed-open')); }
  });

  // (El botón "Ayuda" de la barra no navega: abre el cartel en esta misma pantalla.)
  // "Ver cómo queda" y "Publicar" (y cualquier otro enlace de la pantalla): primero se termina de guardar, después se navega.
  // Si "Publicar" se toca después de guardar algo en esta visita, lleva a la página completa de publicar (el cartel de arriba se
  // armó con la lista de antes).
  var going = false;
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a');
    var href = a ? a.getAttribute('href') : null;
    if (!a || !href || href.charAt(0) === '#' || stage.contains(a) || a.hasAttribute('data-ed-login') || a.hasAttribute('data-help-open')) return;
    if (a.getAttribute('target') === '_blank' || e.button > 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    var isPublish = a.classList.contains('adm-publish');
    if (!hasWork() && !going && !(isPublish && visitSaved)) return;
    e.preventDefault();
    if (e.stopPropagation) e.stopPropagation();
    if (going) return;
    going = true;
    var strict = isPublish || (tools && tools.contains(a));
    notice = '';
    if (hasWork() && !net && !blocked) renderStatus();
    flush(8000).then(function (ok) {
      going = false;
      refresh();
      if (ok || !strict) window.location.assign(isPublish ? publishHref() : href);
    });
  }, true);

  // "Volver a como está en la página": se suelta lo que falte mandar y se espera lo que ya salió, y recién ahí se manda el formulario
  var discard = document.querySelector('form[data-ed-discard]');
  if (discard) discard.addEventListener('submit', function (e) {
    if (discard.getAttribute('data-ed-go')) return;
    e.preventDefault();
    if (open) leave('cancel');
    pending = {};
    waitFor(function () { return inflight ? undefined : true; }, 8000).then(function () {
      writeStore({});
      discard.setAttribute('data-ed-go', '1');
      discard.submit();
    });
  });

  // ---------------------------------------------------------------------------------------------------------------
  // Arranque. Lo que volvió del servidor con errores se conserva y se abre el primero; lo que quedó en este celular se recupera.
  stage.removeAttribute('inert');
  bar.hidden = false;
  var saved = readStore();
  var recovered = false;
  Object.keys(saved).forEach(function (k) {
    var m = meta[k], s = saved[k];
    if (!m || !s || typeof s.v !== 'string') { delete saved[k]; return; }
    if (!differs(s.v, m.base, m.kind)) { delete saved[k]; return; }          // ya estaba guardado así
    if (differs(m.value, m.base, m.kind)) return;                             // la pantalla trae algo escrito: manda eso
    m.value = s.v;
    if (Number(s.r) === m.rev) recovered = true;
    else m.conflict = { value: m.base, rev: m.rev };                          // el servidor tiene algo más nuevo: no se pisa
  });
  writeStore(saved);
  Object.keys(meta).forEach(function (k) {
    if (differs(meta[k].value, meta[k].base, meta[k].kind)) show(k);
  });
  renderNotes();
  var toSave = Object.keys(meta).filter(function (k) { return differs(meta[k].value, meta[k].base, meta[k].kind) && !meta[k].conflict && !meta[k].error; });
  var badNow = toSave.filter(function (k) { return problem(k) !== ''; });
  if (recovered) notice = 'Recuperamos lo que escribiste.';
  toSave.filter(function (k) { return badNow.indexOf(k) < 0 && badNow.indexOf(pairOf(k)[0]) < 0; }).forEach(function (k) { commit([k]); });
  undo = []; // lo recuperado no se deshace: no es de esta visita
  refresh();
  var firstBad = Object.keys(meta).filter(function (k) { return (meta[k].error || badNow.indexOf(k) >= 0) && (targets[k] || k === 'hero.highlight'); })[0];
  if (firstBad) {
    if (!meta[firstBad].error) meta[firstBad].error = problem(firstBad);
    openEditor(shown(firstBad));
  }
})();
