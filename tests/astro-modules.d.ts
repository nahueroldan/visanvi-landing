// Los tests importan páginas .astro para renderizarlas con el Container API.
declare module '*.astro' {
  const component: unknown;
  export default component;
}
