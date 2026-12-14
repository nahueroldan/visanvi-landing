// Tarjeta "Así se va a ver" (pantalla de cada texto): al escribir, el mismo texto cambia en la parte de la página dibujada
// por el servidor. Archivo externo: la CSP del panel no admite scripts inline. Solo se escribe con textContent (nunca HTML):
// lo que se escribe es texto, aunque parezca un código. Sin JS la tarjeta se queda con el texto guardado y el formulario
// funciona igual. Las listas (mensajes y preguntas) no se actualizan en vivo.
(function () {
  var card = document.querySelector('[data-live-card]');
  var form = document.getElementById('editar');
  if (!card || !form) return;
  var fields = Array.prototype.slice.call(form.querySelectorAll('[data-live]'));
  var status = card.querySelector('[data-live-status]');
  var warn = card.querySelector('[data-live-warn]');
  var motion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: no-preference)');
  var lastFlash = new WeakMap();
  var statusTimer = 0;

  function codePoints(text) { return Array.from(text); }
  function normalize(field) {
    var kind = field.tagName === 'TEXTAREA' ? 'paragraph' : 'line';
    var v = field.value.replace(/\r\n?/g, '\n').trim();
    return kind === 'line' ? v.replace(/\n+/g, ' ') : v;
  }
  // Lo que se ve de un campo: el texto (cortado al máximo), o el de siempre en gris si está vacío
  function read(field) {
    var max = Number(field.getAttribute('data-live-max')) || 0;
    var raw = normalize(field);
    if (raw === '') return { text: field.getAttribute('data-live-default') || '', state: 'empty' };
    var cps = codePoints(raw);
    if (max && cps.length > max) return { text: cps.slice(0, max).join(''), state: 'over' };
    return { text: raw, state: 'ok' };
  }
  function elementsFor(key) {
    return Array.prototype.filter.call(card.querySelectorAll('[data-live-key]'), function (el) { return el.getAttribute('data-live-key') === key; });
  }
  // Un destello suave del fondo (solo si la persona no pidió menos movimiento; no mueve nada de lugar)
  function flash(el) {
    if (!motion || !motion.matches || !el.animate) return;
    var now = Date.now();
    if (now - (lastFlash.get(el) || 0) < 500) return;
    lastFlash.set(el, now);
    el.animate([{ backgroundColor: 'rgba(156, 176, 143, 0.55)' }, { backgroundColor: 'rgba(156, 176, 143, 0)' }], { duration: 800, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  }
  function mark(el, state) {
    el.classList.toggle('adm-live-empty', state === 'empty');
  }

  // Título con la palabra en verde: primera aparición, tomando el espacio de no separar (U+00A0) como un espacio común
  function plain(v) { return v.split(' ').join(' '); }
  function buildTitle(h1, title, highlight) {
    var at = highlight === '' ? -1 : plain(title).indexOf(plain(highlight));
    while (h1.firstChild) h1.removeChild(h1.firstChild);
    if (at < 0) { h1.appendChild(document.createTextNode(title)); return at; }
    var brush = document.createElement('span');
    brush.className = 'brush';
    brush.textContent = title.slice(at, at + highlight.length);
    h1.appendChild(document.createTextNode(title.slice(0, at)));
    h1.appendChild(brush);
    h1.appendChild(document.createTextNode(title.slice(at + highlight.length)));
    return at;
  }

  var byKey = {};
  fields.forEach(function (f) { byKey[f.getAttribute('data-live')] = f; });
  var message = '';

  function update(initial) {
    var warning = '';
    fields.forEach(function (f) {
      var key = f.getAttribute('data-live');
      if (key === 'hero.highlight') return;
      var r = read(f);
      elementsFor(key).forEach(function (el) {
        var changed;
        if (key === 'hero.title') {
          var hf = byKey['hero.highlight'];
          var word = hf ? normalize(hf) : '';
          // Vacío: se muestra el título de siempre con su palabra en verde de siempre
          var shownWord = r.state === 'empty' ? (hf ? hf.getAttribute('data-live-default') || '' : '') : word;
          var next = r.text + '\u0000' + shownWord;
          changed = el.getAttribute('data-live-last') !== next;
          if (changed) {
            el.setAttribute('data-live-last', next);
            buildTitle(el, r.text, shownWord);
          }
          if (r.state !== 'empty' && hf) {
            if (word === '') warning = 'La palabra en verde no puede quedar vacía.';
            else if (plain(r.text).indexOf(plain(word)) < 0) warning = 'La palabra en verde tiene que estar escrita igual dentro del título.';
          }
        } else {
          changed = el.textContent !== r.text;
          if (changed) el.textContent = r.text;
        }
        mark(el, r.state);
        el.classList.add('adm-live-on');
        if (changed && !initial) flash(el);
      });
    });
    if (warn) { warn.textContent = warning; warn.hidden = warning === ''; }
    // Resumen para lectores de pantalla: una sola vez, cuando se deja de escribir (no letra por letra)
    var fieldMain = fields[0] ? read(fields[0]) : null;
    if (warning) message = warning;
    else if (fieldMain && fieldMain.state === 'empty') message = 'Todavía no escribiste nada: se ve el texto de siempre.';
    else if (fieldMain && fieldMain.state === 'over') message = 'Se pasó del máximo de letras: lo que sobra no se ve acá.';
    else if (fieldMain) message = 'Así queda: ' + (codePoints(fieldMain.text).length > 80 ? codePoints(fieldMain.text).slice(0, 80).join('') + '…' : fieldMain.text);
    if (initial) return;
    window.clearTimeout(statusTimer);
    statusTimer = window.setTimeout(function () { if (status) status.textContent = message; }, 1500);
  }

  fields.forEach(function (f) {
    f.addEventListener('input', function () { update(false); });
    f.addEventListener('change', function () { update(false); });
  });
  update(true);
})();
