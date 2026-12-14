// El editor en línea lleva dentro un trozo de la página pública (con sus enlaces a WhatsApp, su título h1, etc.).
// Es contenido del sitio, no del panel: las pruebas de lo que escribe el panel lo sacan antes de mirar.
// El editor dibuja la parte de la página dentro de `.adm-ed-stage` (termina antes de la barra de guardar).
const STAGE = /<div class="adm-ed-stage"[\s\S]*?(?=<form method="post" action="\/api\/admin\/textos" class="adm-ed-bar")/g;
export const withoutPreview = (html: string): string => html.replace(STAGE, '');
