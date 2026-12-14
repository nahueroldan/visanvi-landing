// Panel admin: evita el doble envío deshabilitando el botón al enviar. Sin JS los formularios funcionan igual
// (en el alta, además, el token de un solo uso impide crear dos eventos). Archivo externo: la CSP no admite scripts inline.
document.querySelectorAll('form[data-once]').forEach(function (form) {
  form.addEventListener('submit', function () {
    var button = form.querySelector('button[type="submit"]');
    if (button) setTimeout(function () { button.disabled = true; }, 0);
  });
});

// Contador de caracteres en vivo (sin JS el formulario muestra el largo al cargar y el navegador respeta maxlength).
document.querySelectorAll('[data-count]').forEach(function (field) {
  var out = field.closest('form').querySelector('[data-counter]');
  if (!out) return;
  var max = field.getAttribute('maxlength');
  function update() { out.textContent = Array.from(field.value).length + ' de ' + max + ' caracteres.'; }
  field.addEventListener('input', update);
});
