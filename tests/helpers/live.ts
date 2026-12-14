// La tarjeta "Así se va a ver" lleva dentro un trozo de la página pública (con sus enlaces a WhatsApp, su título h1, etc.).
// Es contenido del sitio, no del panel: las pruebas de lo que escribe el panel lo sacan antes de mirar.
const BODY = /<div class="adm-live-body"[\s\S]*?(?=<div class="adm-actions"><a [^>]*>Ver la página completa<\/a>)/g;
export const withoutPreview = (html: string): string => html.replace(BODY, '');
