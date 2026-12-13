// Panel admin: evita el doble envío deshabilitando el botón al enviar. Sin JS los formularios funcionan igual
// (en el alta, además, el token de un solo uso impide crear dos eventos). Archivo externo: la CSP no admite scripts inline.
document.querySelectorAll('form[data-once]').forEach(function (form) {
  form.addEventListener('submit', function () {
    var button = form.querySelector('button[type="submit"]');
    if (button) setTimeout(function () { button.disabled = true; }, 0);
  });
});
