// Panel admin: evita el doble envío deshabilitando el botón al enviar. Sin JS los formularios funcionan igual
// (en el alta, además, el token de un solo uso impide crear dos eventos). Archivo externo: la CSP no admite scripts inline.
document.querySelectorAll('form[data-once]').forEach(function (form) {
  form.addEventListener('submit', function () {
    var button = form.querySelector('button[type="submit"]');
    if (button) setTimeout(function () { button.disabled = true; }, 0);
  });
});
// Si la página vuelve desde la memoria del navegador (botón Atrás), los botones apagados al enviar se vuelven a encender.
// (El cartel de publicar no usa data-once: ver PublishModal.astro.)
window.addEventListener('pageshow', function () {
  document.querySelectorAll('form[data-once] button[type="submit"]:disabled').forEach(function (b) { b.disabled = false; });
});

// Contador de letras en vivo (sin JS el formulario muestra el texto al cargar y el navegador respeta maxlength).
document.querySelectorAll('[data-count]').forEach(function (field) {
  var id = field.getAttribute('data-count');
  var out = id ? document.getElementById(id) : field.closest('form').querySelector('[data-counter]');
  if (!out) return;
  var max = field.getAttribute('maxlength');
  function letras(n) { return n + (n === 1 ? ' letra' : ' letras'); }
  function update() {
    var left = Number(max) - Array.from(field.value).length;
    out.textContent = left < 0 ? 'Se pasó por ' + letras(-left) + '. Sacá un poco y listo.' : left === 0 ? 'Llegaste al máximo de letras.' : 'Te quedan ' + letras(left) + '.';
  }
  field.addEventListener('input', update);
});

// Subir o cambiar una foto: el ejemplo gris del cuadro "Contá qué se ve" sigue a la categoría elegida.
document.querySelectorAll('select[data-category]').forEach(function (select) {
  var form = select.closest('form');
  var alt = form && form.querySelector('[data-alt]');
  if (!alt) return;
  select.addEventListener('change', function () {
    var option = select.options[select.selectedIndex];
    var example = option && option.getAttribute('data-example');
    if (example) alt.setAttribute('placeholder', example);
  });
});

// Avisos de resultado: con JS se pueden cerrar (el botón viene oculto y se muestra acá; sin JS el aviso se queda).
document.querySelectorAll('[data-dismissible]').forEach(function (note) {
  var close = note.querySelector('[data-dismiss]');
  if (!close) return;
  close.hidden = false;
  close.addEventListener('click', function () { note.hidden = true; });
});
