// Vista previa del panel: comportamiento mínimo de la home (archivo externo: la CSP del panel no admite scripts inline).
// No agrega la clase `js` ni las animaciones de entrada: todo se ve de una vez. La ampliación de fotos no está disponible.
(function () {
  // Filtro de la galería por categoría
  var root = document.querySelector('[data-gallery]');
  if (root) {
    var tiles = Array.prototype.slice.call(root.querySelectorAll('[data-tile]'));
    var chips = Array.prototype.slice.call(root.querySelectorAll('[data-filter]'));
    chips.forEach(function (chip) {
      chip.addEventListener('click', function () {
        chips.forEach(function (c) { c.setAttribute('aria-pressed', String(c === chip)); });
        tiles.forEach(function (t) { t.hidden = chip.dataset.filter !== 'all' && t.dataset.category !== chip.dataset.filter; });
      });
    });
  }
  // Menú mobile: se cierra al elegir un enlace
  var menu = document.querySelector('[data-menu]');
  if (menu) menu.addEventListener('click', function (e) { if (e.target.closest('a')) menu.open = false; });
})();
