// public/admin-editor.js corrido con un DOM falso (tests/helpers/fake-dom.ts): cola de un solo pedido en vuelo, último valor de cada
// texto, reintento al volver internet, mandar lo pendiente antes de navegar, copia en sessionStorage, Deshacer del último cambio.
// El comportamiento en un Chrome real se probó aparte (docs/admin-design.md).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isFormToken } from '../src/lib/event-form';
import { boot, el, fire, type El } from './helpers/fake-dom';

const SRC = readFileSync(new URL('../public/admin-editor.js', import.meta.url), 'utf8');
const SAVED = 'Guardado. Tus clientas lo ven cuando tocás Publicar.';
const IDLE = 'Lo que cambiás queda guardado solo. Tus clientas lo ven cuando tocás Publicar.';

const FIELDS = [
  { key: 'hero.title', label: 'Título', kind: 'line', max: '100', base: 'Macetas pintadas a mano', rev: '0' },
  { key: 'hero.highlight', label: 'Palabra en verde', kind: 'line', max: '60', base: 'pintadas a mano', rev: '0' },
  { key: 'hero.subtitle', label: 'Subtítulo', kind: 'paragraph', max: '300', base: 'Un subtítulo', rev: '0' },
  { key: 'hero.cta', label: 'Botón', kind: 'line', max: '40', base: 'Escribinos', rev: '0' },
];
function build(body: El, o: { dirtyAtLoad?: boolean; desde?: string; data?: Record<string, Record<string, string>> } = {}) {
  const field = (f: (typeof FIELDS)[number]) => {
    const d = o.data?.[f.key] ?? {};
    return el('div', { hidden: '', 'data-ed-field': '', 'data-key': f.key, 'data-label': f.label, 'data-kind': f.kind, 'data-max': f.max, 'data-rev': d.rev ?? f.rev, 'data-base': d.base ?? f.base, 'data-value': d.value ?? d.base ?? f.base, 'data-error': '' });
  };
  const header = el('header', {}, el('div', { class: 'adm-tools' },
    el('a', { href: o.desde ? `/admin/vista-previa?desde=${o.desde}#hero-title` : '/admin/vista-previa#hero-title', class: 'btn btn-ghost' }, 'Ver cómo queda'),
    o.dirtyAtLoad
      ? el('a', { href: o.desde ? `/admin/publicar?desde=${o.desde}` : '/admin/publicar', class: 'btn btn-primary adm-publish', 'data-publish-open': '' }, 'Publicar')
      : el('button', { type: 'button', class: 'btn btn-primary adm-publish', disabled: '' }, 'Publicar')));
  const stage = el('div', { 'data-ed-stage': '', inert: '' },
    el('h1', { 'data-live-key': 'hero.title' }, 'Macetas pintadas a mano'),
    el('p', { 'data-live-key': 'hero.subtitle' }, 'Un subtítulo'),
    el('a', { href: 'https://wa.me/1', class: 'btn' }, el('span', { 'data-live-key': 'hero.cta' }, 'Escribinos')));
  const bar = el('div', { 'data-ed-bar': '', hidden: '' },
    el('p', { 'data-ed-count': '' }, IDLE),
    el('a', { href: '/api/auth/login', 'data-ed-login': '', hidden: '' }, 'Entrar de nuevo'),
    el('div', { 'data-ed-btns': '' }, el('button', { type: 'button', 'data-ed-undo': '' }, 'Deshacer el último cambio')));
  const form = el('form', { 'data-ed-discard': '' }, el('button', { type: 'submit' }, 'Sí'));
  body.appendChild(header);
  body.appendChild(el('section', { 'data-editor': '', 'data-section': 'portada' }, ...FIELDS.map(field), stage, bar));
  body.appendChild(form);
}
const start = (o: Parameters<typeof build>[1] = {}, opts: Parameters<typeof boot>[2] = {}) => {
  const h = boot(SRC, (b) => build(b, o), opts);
  const q = (s: string) => h.doc.querySelector(s)!;
  const status = () => q('[data-ed-count]').textContent;
  const textOf = (key: string) => q(`[data-live-key="${key}"]`);
  const edit = (key: string, v: string, how: 'listo' | 'enter' | 'escape' | 'other' = 'listo') => {
    fire(textOf(key), 'click');
    const ta = q('textarea');
    ta.value = v; fire(ta, 'input');
    if (how === 'listo') fire(q('.adm-ed-box button'), 'click');
    else if (how === 'enter') fire(ta, 'keydown', { key: 'Enter' });
    else if (how === 'escape') fire(ta, 'keydown', { key: 'Escape' });
  };
  return { ...h, q, status, textOf, edit, undoBtn: () => q('[data-ed-undo]') };
};
const ok = (revs: Record<string, number>) => ({ ok: true, revs, dirty: true, saved: Object.keys(revs) });

describe('guardar solo: la cola', () => {
  it('no hay beforeunload ni botón Guardar; la barra y el texto nacen en su lugar', () => {
    const t = start();
    expect(t.windowListeners.has('beforeunload')).toBe(false);
    expect(t.windowListeners.has('pagehide')).toBe(true);
    expect(t.windowListeners.has('online')).toBe(true);
    expect(t.q('[data-ed-bar]').hidden).toBe(false);
    expect(t.status()).toBe(IDLE);
    expect(t.undoBtn().disabled).toBe(true);
    expect(t.doc.querySelectorAll('button').filter((b) => b.textContent === 'Guardar')).toEqual([]);
  });

  it('"Listo" guarda ese texto: un pedido JSON con la versión leída y un código nuevo de 24 letras; después avisa y prende "Publicar"', async () => {
    const t = start();
    expect(t.q('.adm-publish').tagName).toBe('BUTTON');
    t.edit('hero.subtitle', '  Un subtítulo nuevo ');
    expect(t.calls).toHaveLength(0); // espera un instante por si se toca algo más
    expect(t.status()).toBe('Guardando…');
    await t.advance(500);
    expect(t.calls).toHaveLength(1);
    const c = t.calls[0]!;
    expect(c.url).toBe('/api/admin/textos');
    expect(c.init).toMatchObject({ method: 'POST', keepalive: true, credentials: 'same-origin' });
    expect(c.init.headers.Accept).toBe('application/json');
    expect(Object.fromEntries(c.body)).toMatchObject({ modo: 'guardar-seccion', seccion: 'portada', 'v.hero.subtitle': '  Un subtítulo nuevo ', 'rev.hero.subtitle': '0' });
    expect(c.body.get('form_token')).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(isFormToken(c.body.get('form_token'))).toBe(true);
    // ya se puede tocar "Publicar" aunque todavía no haya vuelto la respuesta (es un enlace, sin el indicador)
    expect(t.q('.adm-publish').tagName).toBe('A');
    expect(t.q('.adm-publish').getAttribute('href')).toBe('/admin/publicar');
    expect(t.q('.adm-dot')).toBeNull();
    c.answer(200, ok({ 'hero.subtitle': 1 }));
    await t.settle();
    expect(t.status()).toBe(SAVED);
    expect(t.q('.adm-dot')).not.toBeNull();
    expect(t.q('.adm-publish').getAttribute('aria-label')).toBe('Publicar: hay cambios sin publicar');
    expect(t.store.has('adm-ed:portada')).toBe(false); // lo guardado no queda en la copia
    // el siguiente envío usa la versión nueva y otro código
    t.edit('hero.subtitle', 'Otro');
    await t.advance(500);
    expect(t.calls[1]!.body.get('rev.hero.subtitle')).toBe('1');
    expect(t.calls[1]!.body.get('form_token')).not.toBe(c.body.get('form_token'));
  });

  it('sin cambios no manda nada, y Enter (una línea) y tocar otro texto también guardan', async () => {
    const t = start();
    t.edit('hero.cta', 'Escribinos'); // igual a lo guardado
    await t.advance(1000);
    expect(t.calls).toHaveLength(0);
    t.edit('hero.cta', 'Hola', 'enter');
    expect(t.q('textarea', )).toBeNull();
    await t.advance(500);
    expect(t.calls[0]!.body.get('v.hero.cta')).toBe('Hola');
    // tocar otro texto con el cuadro abierto guarda el anterior
    fire(t.textOf('hero.subtitle'), 'click');
    const ta = t.q('textarea'); ta.value = 'Otro sub'; fire(ta, 'input');
    fire(t.textOf('hero.cta'), 'click');
    expect(t.q('textarea').value).toBe('Hola');
    expect(t.textOf('hero.subtitle').textContent).toBe('Otro sub');
    t.calls[0]!.answer(200, ok({ 'hero.cta': 1 }));
    await t.advance(500);
    expect(t.calls[1]!.body.get('v.hero.subtitle')).toBe('Otro sub');
  });

  it('Escape cancela y descarta ese cambio sin mandar nada', async () => {
    const t = start();
    t.edit('hero.subtitle', 'Me arrepentí', 'escape');
    expect(t.textOf('hero.subtitle').textContent).toBe('Un subtítulo');
    await t.advance(1000);
    expect(t.calls).toHaveLength(0);
    expect(t.store.has('adm-ed:portada')).toBe(false);
  });

  it('un único pedido en vuelo: lo nuevo espera y sale junto con el último valor de cada texto', async () => {
    const t = start();
    t.edit('hero.subtitle', 'Uno');
    await t.advance(500);
    expect(t.calls).toHaveLength(1);
    t.edit('hero.subtitle', 'Dos');
    t.edit('hero.subtitle', 'Tres');
    t.edit('hero.cta', 'Hola');
    await t.advance(2000);
    expect(t.calls).toHaveLength(1); // sigue habiendo uno solo en vuelo
    t.calls[0]!.answer(200, ok({ 'hero.subtitle': 1 }));
    await t.advance(10);
    expect(t.calls).toHaveLength(2);
    expect(Object.fromEntries(t.calls[1]!.body)).toMatchObject({ 'v.hero.subtitle': 'Tres', 'rev.hero.subtitle': '1', 'v.hero.cta': 'Hola', 'rev.hero.cta': '0' });
    expect([...t.calls[1]!.body.keys()].filter((k) => k.startsWith('v.'))).toHaveLength(2);
  });

  it('debounce: varios toques seguidos al mismo texto mandan un solo pedido con el último valor', async () => {
    const t = start();
    t.edit('hero.subtitle', 'a');
    await t.advance(100);
    t.edit('hero.subtitle', 'b');
    await t.advance(100);
    t.edit('hero.subtitle', 'c');
    await t.advance(1000);
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]!.body.get('v.hero.subtitle')).toBe('c');
  });

  it('el título y la palabra en verde viajan siempre juntos, cada uno con su versión', async () => {
    const t = start();
    fire(t.textOf('hero.title'), 'click');
    const [title, word] = t.doc.querySelectorAll('textarea');
    title!.value = 'Plantas con alma'; fire(title!, 'input');
    word!.value = 'con alma'; fire(word!, 'input');
    fire(t.q('.adm-ed-box button'), 'click');
    await t.advance(500);
    expect(Object.fromEntries(t.calls[0]!.body)).toMatchObject({ 'v.hero.title': 'Plantas con alma', 'v.hero.highlight': 'con alma', 'rev.hero.title': '0', 'rev.hero.highlight': '0' });
    // solo la palabra: viaja igual el título
    t.calls[0]!.answer(200, ok({ 'hero.title': 1, 'hero.highlight': 1 }));
    await t.settle();
    fire(t.textOf('hero.title'), 'click');
    const [, w2] = t.doc.querySelectorAll('textarea');
    w2!.value = 'alma'; fire(w2!, 'input');
    fire(t.q('.adm-ed-box button'), 'click');
    await t.advance(500);
    expect(t.calls[1]!.body.get('v.hero.title')).toBe('Plantas con alma');
    expect(t.calls[1]!.body.get('v.hero.highlight')).toBe('alma');
  });

  it('un texto que no se puede guardar (vacío, muy largo, con código) no se manda: el cuadro sigue abierto con el error y lo escrito', async () => {
    const t = start();
    t.edit('hero.cta', 'x'.repeat(45));
    expect(t.q('textarea').value).toBe('x'.repeat(45));
    expect(t.q('.adm-ed-err').textContent).toContain('Se pasó por 5 letras');
    t.q('textarea').value = '<b>hola</b>'; fire(t.q('textarea'), 'input');
    fire(t.q('.adm-ed-box button'), 'click');
    expect(t.q('.adm-ed-err').textContent).toContain('sin códigos raros');
    await t.advance(2000);
    expect(t.calls).toHaveLength(0);
    expect(JSON.parse(t.store.get('adm-ed:portada')!)['hero.cta'].v).toBe('<b>hola</b>');
  });
});

describe('sin internet, sesión vencida y conflictos', () => {
  it('sin internet: avisa, reintenta con espera creciente y apenas vuelve (evento online) lo manda', async () => {
    const t = start();
    t.edit('hero.subtitle', 'Sin señal');
    await t.advance(500);
    t.navigator.onLine = false;
    t.calls[0]!.fail();
    await t.settle();
    expect(t.status()).toBe('Sin internet: lo guardamos apenas vuelva');
    expect(JSON.parse(t.store.get('adm-ed:portada')!)['hero.subtitle'].v).toBe('Sin señal');
    await t.advance(60000);
    expect(t.calls).toHaveLength(1); // sin conexión no se insiste
    t.navigator.onLine = true;
    t.emitWindow('online');
    await t.settle();
    expect(t.calls).toHaveLength(2);
    expect(t.calls[1]!.body.get('v.hero.subtitle')).toBe('Sin señal');
    expect(t.calls[1]!.body.get('form_token')).not.toBe(t.calls[0]!.body.get('form_token'));
    t.calls[1]!.answer(200, ok({ 'hero.subtitle': 1 }));
    await t.settle();
    expect(t.status()).toBe(SAVED);
    expect(t.store.has('adm-ed:portada')).toBe(false);
  });

  it('un error del servidor o del pedido se reintenta solo, con espera cada vez más larga', async () => {
    const t = start();
    t.edit('hero.cta', 'Hola');
    await t.advance(500);
    t.calls[0]!.answer(503, { error: 'not_configured' });
    await t.settle();
    expect(t.status()).toBe('No pudimos guardar ahora. Probamos de nuevo en unos segundos.');
    await t.advance(2000);
    expect(t.calls).toHaveLength(2);
    t.calls[1]!.answer(200, ok({ 'hero.cta': 1 }));
    await t.settle();
    expect(t.status()).toBe(SAVED);
  });

  it('sesión vencida (401): lo escrito queda en este celular, aparece "Entrar de nuevo" y no se insiste', async () => {
    const t = start();
    t.edit('hero.subtitle', 'Escrito a las apuradas');
    await t.advance(500);
    t.calls[0]!.answer(401, { error: 'unauthorized', message: 'Tu sesión se cerró. Entrá de nuevo para seguir.', login: '/api/auth/login' });
    await t.settle();
    expect(t.status()).toBe('Tu sesión se cerró. Lo que escribiste queda en este celular: tocá Entrar de nuevo.');
    expect(t.q('[data-ed-login]').hidden).toBe(false);
    expect(t.q('[data-ed-login]').getAttribute('href')).toBe('/api/auth/login');
    await t.advance(60000);
    expect(t.calls).toHaveLength(1);
    expect(JSON.parse(t.store.get('adm-ed:portada')!)['hero.subtitle']).toEqual({ v: 'Escrito a las apuradas', r: 0 });
    // tocar "Entrar de nuevo" no se frena (es el camino a entrar)
    expect(fire(t.q('[data-ed-login]'), 'click').defaultPrevented).toBe(false);
  });

  it('401: el botón "Entrar de nuevo" usa el login con ?desde= que trae la respuesta, si es interno', async () => {
    const t = start();
    t.edit('hero.subtitle', 'Escrito a las apuradas');
    await t.advance(500);
    t.calls[0]!.answer(401, { error: 'unauthorized', message: 'x', login: '/api/auth/login?desde=%2Fadmin%2Ftextos%2Fportada' });
    await t.settle();
    expect(t.q('[data-ed-login]').getAttribute('href')).toBe('/api/auth/login?desde=%2Fadmin%2Ftextos%2Fportada');
  });

  it('401: un login ajeno, raro o ausente en la respuesta se ignora y queda el link fijo', async () => {
    for (const login of ['https://evil.com/api/auth/login', '//evil.com', '/api/auth/login/../x', '/api/auth/loginx', '/api/auth/login?desde=//evil.com', '/api/auth/login\\evil', 'javascript:alert(1)', 42, null, undefined]) {
      const t = start();
      t.edit('hero.subtitle', 'Escrito a las apuradas');
      await t.advance(500);
      t.calls[0]!.answer(401, { error: 'unauthorized', ...(login === undefined ? {} : { login }) });
      await t.settle();
      expect(t.q('[data-ed-login]').getAttribute('href'), String(login)).toBe('/api/auth/login');
    }
  });

  it('al volver con la sesión nueva se recupera lo guardado en el celular y se avisa; no pisa lo que el servidor tiene más nuevo', async () => {
    const storage = { 'adm-ed:portada': JSON.stringify({ 'hero.subtitle': { v: 'Lo que escribí', r: 0 }, 'hero.cta': { v: 'Mi botón', r: 0 } }) };
    const t = start({ data: { 'hero.cta': { base: 'El de otra persona', rev: '3' } } }, { storage });
    expect(t.textOf('hero.subtitle').textContent).toBe('Lo que escribí');
    expect(t.status()).toContain('Recuperamos lo que escribiste.');
    await t.advance(500);
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]!.body.get('v.hero.subtitle')).toBe('Lo que escribí');
    expect(t.calls[0]!.body.has('v.hero.cta')).toBe(false); // el servidor tiene algo más nuevo: no se pisa
    // y ese texto avisa con "Traer lo último"; lo escrito sigue a la vista
    expect(t.doc.querySelectorAll('button').some((b) => b.textContent === 'Traer lo último')).toBe(true);
    expect(t.textOf('hero.cta').textContent).toBe('Mi botón');
    expect(JSON.parse(t.store.get('adm-ed:portada')!)['hero.cta'].v).toBe('Mi botón');
    // una copia igual a lo ya guardado se descarta en silencio
    const same = start({}, { storage: { 'adm-ed:portada': JSON.stringify({ 'hero.cta': { v: 'Escribinos', r: 0 } }) } });
    expect(same.status()).toBe(IDLE);
    expect(same.store.has('adm-ed:portada')).toBe(false);
  });

  it('conflicto (409): aviso junto al texto, no se pierde lo escrito y "Traer lo último" trae lo del servidor con su versión', async () => {
    const t = start();
    t.edit('hero.cta', 'Mi botón');
    await t.advance(500);
    t.calls[0]!.answer(409, { ok: false, errors: { 'hero.cta': 'otra persona' }, conflict: { 'hero.cta': { value: 'El de otra persona', rev: 4 } } });
    await t.settle();
    const note = t.doc.querySelectorAll('.adm-ed-box').find((b) => b.textContent.includes('Otra persona cambió este texto. Mirá lo último que hay.'))!;
    expect(note).toBeTruthy();
    expect(t.textOf('hero.cta').textContent).toBe('Mi botón');
    await t.advance(3000);
    expect(t.calls).toHaveLength(1); // no se insiste con lo mismo
    fire(note.querySelector('button')!, 'click');
    expect(t.textOf('hero.cta').textContent).toBe('El de otra persona');
    expect(t.doc.querySelectorAll('.adm-ed-box')).toHaveLength(0);
    expect(t.store.has('adm-ed:portada')).toBe(false);
    t.edit('hero.cta', 'Ahora sí');
    await t.advance(500);
    expect(t.calls[1]!.body.get('rev.hero.cta')).toBe('4');
  });

  it('si un texto tiene conflicto, los demás igual se guardan', async () => {
    const t = start();
    t.edit('hero.cta', 'Mi botón');
    t.edit('hero.subtitle', 'Mi sub');
    await t.advance(500);
    t.calls[0]!.answer(409, { ok: false, errors: { 'hero.cta': 'x' }, conflict: { 'hero.cta': { value: 'Otro', rev: 2 } } });
    await t.advance(10);
    expect(t.calls).toHaveLength(2);
    expect([...t.calls[1]!.body.keys()].filter((k) => k.startsWith('v.'))).toEqual(['v.hero.subtitle']);
  });

  it('un error de validación del servidor queda junto al texto, sin perder lo escrito', async () => {
    const t = start();
    t.edit('hero.cta', 'Hola');
    await t.advance(500);
    t.calls[0]!.answer(400, { ok: false, errors: { 'hero.cta': 'Se pasó por 3 letras. Sacá un poco y listo.' } });
    await t.settle();
    expect(t.q('textarea').value).toBe('Hola');
    expect(t.q('.adm-ed-err').textContent).toBe('Se pasó por 3 letras. Sacá un poco y listo.');
  });
});

describe('"Ver cómo queda", "Publicar" y salir', () => {
  it('"Ver cómo queda" primero termina de guardar y recién después navega', async () => {
    const t = start();
    t.edit('hero.subtitle', 'Para ver');
    const link = t.q('.adm-tools a');
    const ev = fire(link, 'click');
    expect(ev.defaultPrevented).toBe(true);
    expect(t.status()).toBe('Guardando…');
    await t.settle();
    expect(t.calls).toHaveLength(1); // sale enseguida, sin esperar el instante de la cola
    expect(t.assigned).toEqual([]);
    t.calls[0]!.answer(200, ok({ 'hero.subtitle': 1 }));
    await t.settle();
    expect(t.assigned).toEqual(['/admin/vista-previa#hero-title']);
  });

  it('con el cuadro todavía abierto también se guarda lo escrito antes de navegar', async () => {
    const t = start();
    fire(t.textOf('hero.subtitle'), 'click');
    t.q('textarea').value = 'Sin tocar Listo'; fire(t.q('textarea'), 'input');
    fire(t.q('.adm-tools a'), 'click');
    await t.settle();
    expect(t.calls[0]!.body.get('v.hero.subtitle')).toBe('Sin tocar Listo');
  });

  it('si no se puede guardar (sin internet) no navega a la vista previa ni a publicar, y lo avisa', async () => {
    const t = start();
    t.edit('hero.subtitle', 'Sin señal');
    fire(t.q('.adm-tools a'), 'click');
    await t.settle();
    t.navigator.onLine = false;
    t.calls[0]!.fail();
    await t.settle();
    expect(t.assigned).toEqual([]);
    expect(t.status()).toBe('Sin internet: lo guardamos apenas vuelva');
    // los demás enlaces sí dejan salir: lo escrito queda en el celular
    fire(t.q('.adm-publish'), 'click');
    await t.settle();
    expect(t.assigned).toEqual([]);
    const other = el('a', { href: '/admin' }, 'Inicio'); t.doc.children[0]!.appendChild(other);
    fire(other, 'click');
    await t.settle();
    expect(t.assigned).toEqual(['/admin']);
  });

  it('"Publicar" justo después de escribir: guarda y lleva a la página completa de publicar, sin abrir el cartel de antes', async () => {
    const t = start({ dirtyAtLoad: true });
    let modal = 0;
    t.q('.adm-publish').addEventListener('click', (e) => { e.preventDefault(); modal++; }); // el cartel que abre admin-publish.js
    t.edit('hero.subtitle', 'Recién escrito');
    fire(t.q('.adm-publish'), 'click');
    await t.settle();
    t.calls[0]!.answer(200, ok({ 'hero.subtitle': 1 }));
    await t.settle();
    expect(t.assigned).toEqual(['/admin/publicar']);
    expect(modal).toBe(0);
    // y con algo guardado en la visita, aunque no quede nada pendiente, tampoco se abre el cartel viejo
    fire(t.q('.adm-publish'), 'click');
    await t.settle();
    expect(t.assigned).toEqual(['/admin/publicar', '/admin/publicar']);
    expect(modal).toBe(0);
  });

  it('sin cambios en la visita no se mete en el camino: el cartel de siempre se abre', () => {
    const t = start({ dirtyAtLoad: true });
    let modal = 0;
    t.q('.adm-publish').addEventListener('click', (e) => { e.preventDefault(); modal++; });
    expect(fire(t.q('.adm-publish'), 'click').defaultPrevented).toBe(true);
    expect(modal).toBe(1);
    expect(t.assigned).toEqual([]);
  });

  it('al salir (pagehide) y al pasar a otra aplicación (visibilitychange) se manda lo pendiente con keepalive', async () => {
    const t = start();
    t.edit('hero.subtitle', 'Antes de irme');
    t.emitWindow('pagehide');
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]!.init.keepalive).toBe(true);
    expect(t.calls[0]!.body.get('v.hero.subtitle')).toBe('Antes de irme');
    // con el cuadro abierto y algo escrito también
    const u = start();
    fire(u.textOf('hero.cta'), 'click');
    u.q('textarea').value = 'A medio escribir'; fire(u.q('textarea'), 'input');
    u.doc.visibilityState = 'hidden';
    (u.doc.listeners.get('visibilitychange') ?? []).forEach((l) => l.fn({} as never));
    expect(u.calls[0]!.body.get('v.hero.cta')).toBe('A medio escribir');
  });
});

describe('enlaces con ?desde= (Volver con origen)', () => {
  it('"Ver cómo queda" navega con su ?desde= y el ancla; "Publicar" va a /admin/publicar?desde= (encendido sin recargar o ya encendido)', async () => {
    for (const dirtyAtLoad of [false, true]) {
      const t = start({ desde: 'portada', dirtyAtLoad });
      t.edit('hero.subtitle', 'Con origen');
      fire(t.q('.adm-tools a'), 'click');
      await t.settle();
      t.calls[0]!.answer(200, ok({ 'hero.subtitle': 1 }));
      await t.settle();
      expect(t.assigned).toEqual(['/admin/vista-previa?desde=portada#hero-title']);
      fire(t.q('.adm-publish'), 'click');
      await t.settle();
      expect(t.assigned[1]).toBe('/admin/publicar?desde=portada');
    }
  });
});

describe('Deshacer el último cambio', () => {
  it('vuelve a guardar el valor anterior, también de lo ya guardado en esta visita, de a un cambio por vez', async () => {
    const t = start();
    expect(t.undoBtn().disabled).toBe(true);
    t.edit('hero.subtitle', 'Primero');
    await t.advance(500);
    t.calls[0]!.answer(200, ok({ 'hero.subtitle': 1 }));
    await t.settle();
    t.edit('hero.subtitle', 'Segundo');
    t.edit('hero.cta', 'Hola');
    await t.advance(500);
    t.calls[1]!.answer(200, ok({ 'hero.subtitle': 2, 'hero.cta': 1 }));
    await t.settle();
    expect(t.undoBtn().disabled).toBe(false);
    fire(t.undoBtn(), 'click'); // deshace el botón
    expect(t.textOf('hero.cta').textContent).toBe('Escribinos');
    await t.advance(500);
    expect(t.calls[2]!.body.get('v.hero.cta')).toBe('Escribinos');
    t.calls[2]!.answer(200, ok({ 'hero.cta': 2 }));
    await t.settle();
    fire(t.undoBtn(), 'click'); // deshace "Segundo": vuelve "Primero", que ya estaba guardado
    expect(t.textOf('hero.subtitle').textContent).toBe('Primero');
    await t.advance(500);
    expect(t.calls[3]!.body.get('v.hero.subtitle')).toBe('Primero');
    expect(t.calls[3]!.body.get('rev.hero.subtitle')).toBe('2');
    t.calls[3]!.answer(200, ok({ 'hero.subtitle': 3 }));
    await t.settle();
    fire(t.undoBtn(), 'click'); // y otra vez: vuelve lo de antes de esta visita
    expect(t.textOf('hero.subtitle').textContent).toBe('Un subtítulo');
    expect(t.undoBtn().disabled).toBe(true);
  });
});

describe('"Volver a como está en la página"', () => {
  it('suelta lo que falta mandar, espera el pedido en curso y recién ahí manda el formulario', async () => {
    const t = start();
    t.edit('hero.subtitle', 'Se va a descartar');
    await t.advance(500);
    t.edit('hero.cta', 'Tampoco');
    const form = t.q('form[data-ed-discard]');
    expect(fire(form, 'submit').defaultPrevented).toBe(true);
    expect((form as unknown as { submitted?: number }).submitted).toBeUndefined();
    t.calls[0]!.answer(200, ok({ 'hero.subtitle': 1 }));
    await t.settle();
    expect((form as unknown as { submitted?: number }).submitted).toBe(1);
    expect(t.calls).toHaveLength(1); // lo pendiente no salió
    expect(t.store.has('adm-ed:portada')).toBe(false);
  });
});

describe('el script escribe solo con textContent y value', () => {
  it('el DOM falso rechaza innerHTML y todo el recorrido anterior corrió sin tocarlo', () => {
    expect(() => { new El_('p').innerHTML = 'x'; }).toThrow();
    expect(SRC.replace(/\/\/.*$/gm, '')).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|beforeunload/);
  });
});
import { El as El_ } from './helpers/fake-dom';
