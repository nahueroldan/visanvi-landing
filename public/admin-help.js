// Cartel de ayuda del panel: abre el <dialog> nativo (foco atrapado, Escape cierra) al tocar un enlace con data-help-open.
// Archivo externo: la CSP del panel no admite scripts inline. Sin JS (o sin <dialog>) esos enlaces llevan a /admin/ayuda.
// La primera vez el servidor dibuja el cartel abierto: acá se vuelve a abrir como cartel (con el fondo oscuro).
(function () {
  var dialog = document.querySelector('dialog[data-help-dialog]');
  if (!dialog || typeof dialog.showModal !== 'function') return;
  var opener = null;
  var closers = dialog.querySelectorAll('[data-help-close]');
  closers.forEach(function (b) { b.hidden = false; b.addEventListener('click', function () { dialog.close(); }); });
  function show(from) {
    opener = from || null;
    if (dialog.open) dialog.close();
    dialog.showModal();
    var first = dialog.querySelector('.hd-close');
    if (first) first.focus();
  }
  document.querySelectorAll('[data-help-open]').forEach(function (el) {
    el.addEventListener('click', function (e) { e.preventDefault(); show(e.currentTarget); });
  });
  // Un toque en el fondo oscuro también cierra (solo si el toque fue en el fondo, no dentro del cartel)
  dialog.addEventListener('click', function (e) { if (e.target === dialog) dialog.close(); });
  // Se devuelve el foco al botón que abrió el cartel (o al botón de Ayuda, si se abrió solo)
  dialog.addEventListener('close', function () {
    var back = opener && document.contains(opener) ? opener : document.querySelector('[data-help-open]');
    if (back) back.focus();
  });
  // "Entendido" la primera vez: avisa al servidor sin salir de la pantalla; si falla, manda el formulario como siempre.
  var form = dialog.querySelector('form[data-help-welcome]');
  if (form) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var body = new URLSearchParams(new FormData(form));
      fetch(form.action, { method: 'POST', body: body, credentials: 'same-origin', redirect: 'manual' })
        .then(function () { dialog.close(); })
        .catch(function () { form.submit(); });
    });
  }
  // Primera vez: el servidor lo dibujó abierto; con JS se abre como cartel
  if (dialog.hasAttribute('open')) { dialog.removeAttribute('open'); show(null); }
})();
