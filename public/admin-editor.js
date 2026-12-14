// Editor en línea de una sección (/admin/textos/<sección>): se toca un texto de la parte de la página dibujada y se cambia en
// su lugar con un <textarea> (nunca contenteditable: no entra HTML pegado y el teclado del celular se porta bien). Todo lo que
// se escribe entra con .value / .textContent, jamás como HTML. Se pueden cambiar varios textos y guardar todos juntos con la barra
// de abajo (un solo envío al servidor, que valida todo). Archivo externo: la CSP del panel no admite scripts inline.
// Sin JS la página muestra la parte dibujada (inert) y los botones de siempre para cambiar cada texto.
(function () {
  var root = document.querySelector('[data-editor]');
  if (!root) return;
  var stage = root.querySelector('[data-ed-stage]');
  var bar = root.querySelector('[data-ed-bar]');
  if (!stage || !bar) return;
  var countEl = bar.querySelector('[data-ed-count]');
  var saveBtn = bar.querySelector('[data-ed-save]');
  var undoBtn = bar.querySelector('[data-ed-undo]');
  var ask = bar.querySelector('[data-ed-ask]');
  var btns = bar.querySelector('[data-ed-btns]');
  var PAIR = ['hero.title', 'hero.highlight'];

  function cps(v) { return Array.from(v); }
  function norm(v, kind) {
    var t = v.replace(/\r\n?/g, '\n').trim();
    return kind === 'line' ? t.replace(/\n+/g, ' ') : t.replace(/\n{3,}/g, '\n\n');
  }
  function plain(v) { return v.split(' ').join(' '); }
  function letras(n) { return n + (n === 1 ? ' letra' : ' letras'); }
  function textos(n) { return n + (n === 1 ? ' texto' : ' textos'); }

  // Datos de cada texto (los dejó el servidor en atributos data-*)
  var meta = {};
  Array.prototype.forEach.call(root.querySelectorAll('[data-ed-field]'), function (el) {
    var k = el.getAttribute('data-key');
    meta[k] = {
      key: k, label: el.getAttribute('data-label') || k, kind: el.getAttribute('data-kind') || 'line',
      max: Number(el.getAttribute('data-max')) || 0, rev: el.getAttribute('data-rev') || '0',
      base: el.getAttribute('data-base') || '', value: el.getAttribute('data-value') || '',
      help: el.getAttribute('data-help') || '', example: el.getAttribute('data-example') || '',
      error: el.getAttribute('data-error') || '',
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
    if (k === 'hero.highlight') k = 'hero.title';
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
  function changed(k) { return norm(meta[k].value, meta[k].kind) !== norm(meta[k].base, meta[k].kind); }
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
  // Los textos que viajan: lo cambiado (y el par título / palabra en verde, siempre juntos)
  function sendKeys() {
    var out = Object.keys(meta).filter(changed);
    if (out.some(function (k) { return PAIR.indexOf(k) >= 0; })) PAIR.forEach(function (k) { if (meta[k] && out.indexOf(k) < 0) out.push(k); });
    return out;
  }
  function units() {
    var set = {};
    Object.keys(meta).filter(changed).forEach(function (k) { set[k === 'hero.highlight' ? 'hero.title' : k] = 1; });
    return Object.keys(set).length;
  }

  var open = null; // { key, host, box, ta, hi, pairWarn }
  var guarded = false;
  // Aviso del navegador si se intenta salir con cambios sin guardar (el texto exacto lo pone el navegador)
  function warn(e) { e.preventDefault(); e.returnValue = 'Tenés cambios sin guardar. Si salís, se pierden.'; return e.returnValue; }
  function refresh() {
    var n = units();
    var bad = Object.keys(meta).some(function (k) { return changed(k) && problem(k) !== ''; });
    saveBtn.disabled = n === 0 || bad;
    undoBtn.disabled = n === 0;
    countEl.textContent = n === 0 ? 'Todavía no cambiaste nada.' : 'Cambiaste ' + textos(n) + '.' + (bad ? ' Hay uno para corregir antes de guardar.' : '');
    Object.keys(targets).forEach(function (k) {
      var t = targets[k].closest('a,button,summary') || targets[k];
      var on = changed(k) || (k === 'hero.title' && meta['hero.highlight'] && changed('hero.highlight'));
      t.classList.toggle('adm-ed-changed', !!on);
      t.classList.toggle('adm-ed-bad', !!meta[k].error || (!!on && problem(k) !== ''));
    });
    if (n > 0 && !guarded) { window.addEventListener('beforeunload', warn); guarded = true; }
    if (n === 0 && guarded) { window.removeEventListener('beforeunload', warn); guarded = false; }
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

  function field(m, id, labelText, sizeFrom, onInput) {
    var wrap = document.createElement('div');
    var label = document.createElement('label'); label.setAttribute('for', id); label.textContent = labelText;
    var ta = document.createElement('textarea');
    ta.id = id; ta.value = m.value; ta.rows = 1;
    ta.style.resize = 'none'; // (acá y no en el CSS: la hoja del panel no puede llevar esa palabra suelta, Tailwind la tomaría por una clase)
    if (sizeFrom) typo(ta, sizeFrom);
    var hint = para(counter(m, m.value)); hint.id = id + '-c';
    var help = para(m.help + ' Escribí solo texto, sin formato.'); help.id = id + '-h';
    var ex = document.createElement('p'); ex.id = id + '-x';
    ex.appendChild(document.createTextNode('Por ejemplo: '));
    var q = document.createElement('q'); q.textContent = m.example; ex.appendChild(q);
    var err = para(m.error || ''); err.id = id + '-e'; err.className = 'adm-ed-err'; err.hidden = !m.error; err.setAttribute('role', 'alert');
    ta.setAttribute('aria-describedby', [hint.id, help.id, ex.id, err.id].join(' '));
    if (m.error) ta.setAttribute('aria-invalid', 'true');
    [label, ta, hint, help, ex, err].forEach(function (n) { wrap.appendChild(n); });
    ta.addEventListener('input', function () {
      if (m.kind === 'line') { var f = ta.value.replace(/\n+/g, ' '); if (f !== ta.value) ta.value = f; }
      m.value = ta.value; m.error = '';
      hint.textContent = counter(m, ta.value);
      err.hidden = true; err.textContent = ''; ta.removeAttribute('aria-invalid');
      grow(ta); refresh(); if (onInput) onInput();
    });
    ta.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'Enter' && m.kind === 'line') { e.preventDefault(); close(); }
    });
    return { wrap: wrap, ta: ta };
  }

  function openEditor(k) {
    if (open) { if (open.key === k) { open.ta.focus(); return; } close(true); }
    var el = targets[k];
    if (!el) return;
    var m = meta[k];
    var host = el.closest('a,button,summary') || el;
    var box = document.createElement('div');
    box.className = 'adm-ed-box'; box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Cambiando: ' + m.label);
    var o = { key: k, host: host, box: box, ta: null, hi: null, pairWarn: null };
    var main = field(m, 'ed-' + k.replace(/\./g, '-'), 'Cambiando: ' + m.label, el, function () { if (o.pairWarn) o.pairWarn(); });
    o.ta = main.ta;
    box.appendChild(main.wrap);
    if (k === 'hero.title' && meta['hero.highlight']) {
      var warnP = document.createElement('p'); warnP.className = 'adm-ed-warn'; warnP.setAttribute('role', 'status'); warnP.hidden = true;
      o.pairWarn = function () { var p = problem('hero.highlight'); warnP.textContent = p; warnP.hidden = p === ''; };
      var h = field(meta['hero.highlight'], 'ed-hero-highlight', 'Cambiar la palabra en verde (opcional)', null, o.pairWarn);
      h.wrap.className = 'adm-ed-green';
      h.wrap.appendChild(warnP);
      box.appendChild(h.wrap);
      o.hi = h.ta;
      o.pairWarn();
    }
    var done = document.createElement('button');
    done.type = 'button'; done.className = 'btn btn-primary'; done.textContent = 'Listo';
    done.addEventListener('click', function () { close(); });
    box.appendChild(done);
    host.classList.add('adm-ed-gone');
    host.parentNode.insertBefore(box, host.nextSibling);
    open = o;
    grow(main.ta); if (o.hi) grow(o.hi);
    main.ta.focus();
    if (box.scrollIntoView) box.scrollIntoView({ block: 'center' });
  }
  // `quiet`: no se devuelve el foco al texto (se abre otro, o se está por guardar o deshacer)
  function close(quiet) {
    if (!open) return;
    var o = open; open = null;
    if (o.box.parentNode) o.box.parentNode.removeChild(o.box);
    o.host.classList.remove('adm-ed-gone');
    show(o.key);
    refresh();
    if (!quiet) o.host.focus();
  }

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

  // Barra de abajo: Deshacer pide una confirmación simple; Guardar manda todo junto
  var undoNo = ask.querySelector('[data-ed-undo-no]');
  undoBtn.addEventListener('click', function () {
    if (units() === 0) return;
    close(true);
    ask.hidden = false; btns.hidden = true; undoNo.focus();
  });
  undoNo.addEventListener('click', function () { ask.hidden = true; btns.hidden = false; undoBtn.focus(); });
  ask.querySelector('[data-ed-undo-yes]').addEventListener('click', function () {
    close(true);
    Object.keys(meta).forEach(function (k) { meta[k].value = meta[k].base; meta[k].error = ''; });
    Object.keys(targets).forEach(show);
    ask.hidden = true; btns.hidden = false;
    refresh();
    countEl.textContent = 'Listo: volvió todo a como estaba. Todavía no cambiaste nada.';
    undoBtn.focus();
  });
  bar.addEventListener('submit', function (e) {
    close(true);
    var keys = sendKeys();
    var bad = keys.filter(function (k) { return problem(k) !== ''; })[0];
    if (keys.length === 0 || bad) {
      e.preventDefault();
      if (bad) { meta[bad].error = problem(bad); refresh(); openEditor(bad === 'hero.highlight' ? 'hero.title' : bad); }
      return;
    }
    Array.prototype.forEach.call(bar.querySelectorAll('input[data-ed-in]'), function (i) { i.parentNode.removeChild(i); });
    keys.forEach(function (k) {
      [['v.' + k, meta[k].value], ['rev.' + k, meta[k].rev]].forEach(function (p) {
        var i = document.createElement('input'); i.type = 'hidden'; i.name = p[0]; i.value = p[1]; i.setAttribute('data-ed-in', ''); bar.appendChild(i);
      });
    });
    window.removeEventListener('beforeunload', warn); guarded = false;
    setTimeout(function () { saveBtn.disabled = true; }, 0);
  });

  // Listo: se muestra todo. Lo que volvió del servidor con errores se conserva y se abre el primero.
  stage.removeAttribute('inert');
  root.classList.add('is-on');
  var help = root.querySelector('[data-ed-help]');
  if (help) help.hidden = false;
  bar.hidden = false;
  Object.keys(meta).forEach(function (k) { if (meta[k].value !== meta[k].base) show(k); });
  refresh();
  var firstBad = Object.keys(meta).filter(function (k) { return meta[k].error && (targets[k] || k === 'hero.highlight'); })[0];
  if (firstBad) openEditor(firstBad === 'hero.highlight' ? 'hero.title' : firstBad);
})();
