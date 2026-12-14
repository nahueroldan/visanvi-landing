// Panel admin: evita el doble envío deshabilitando el botón al enviar. Sin JS los formularios funcionan igual
// (en el alta, además, el token de un solo uso impide crear dos eventos). Archivo externo: la CSP no admite scripts inline.
document.querySelectorAll('form[data-once]').forEach(function (form) {
  form.addEventListener('submit', function () {
    var button = form.querySelector('button[type="submit"]');
    if (button) setTimeout(function () { button.disabled = true; }, 0);
  });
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
