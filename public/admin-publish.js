// Modal "¿Publicamos los cambios?": abre el <dialog> nativo (foco atrapado, Escape cierra y devuelve el foco) al tocar un
// botón con data-publish-open. Archivo externo: la CSP del panel no admite scripts inline. Sin JS (o si el navegador no
// tiene <dialog>) esos botones son enlaces a /admin/publicar, la misma confirmación en una página.
(function () {
  var dialog = document.querySelector('dialog[data-publish-dialog]');
  if (!dialog || typeof dialog.showModal !== 'function') return;
  var opener = null;
  function open(e) {
    e.preventDefault();
    if (dialog.open) return;
    opener = e.currentTarget;
    dialog.showModal();
    var first = dialog.querySelector('button[data-publish-close]');
    if (first) first.focus();
  }
  document.querySelectorAll('[data-publish-open]').forEach(function (el) { el.addEventListener('click', open); });
  var close = dialog.querySelector('[data-publish-close]');
  if (close) close.addEventListener('click', function () { dialog.close(); });
  // Un toque en el fondo oscuro también cierra (solo si el toque fue en el fondo, no dentro del cartel)
  dialog.addEventListener('click', function (e) { if (e.target === dialog) dialog.close(); });
  // Se devuelve el foco al botón que abrió el cartel (los navegadores nuevos ya lo hacen; así es igual en todos)
  dialog.addEventListener('close', function () { if (opener && document.contains(opener)) opener.focus(); });
})();
