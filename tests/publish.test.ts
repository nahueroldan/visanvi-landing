import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { publish, validHookUrl, PUBLISH_COOLDOWN_SECONDS } from '../src/lib/publish';
import { createTestDb } from './helpers/pglite';

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', () => ({ getDb: async () => h.db }));

import AdminIndex from '../src/pages/admin/index.astro';
import { POST as publishEndpoint } from '../src/pages/api/admin/publish';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); h.db = t.db; });
afterAll(async () => { await t.pg.close(); });

const HOOK = 'https://api.vercel.com/v1/integrations/deploy/prj_x/secret-token-123';
const setState = (sql: string) => t.pg.exec(`UPDATE site_state SET ${sql} WHERE id = 1`);
const dirtyState = () => setState(`dirty = true, last_change_at = now() - interval '1 hour', last_publish_at = NULL`);
const state = async () => (await t.db.query<{ dirty: boolean; last_publish_at: unknown }>('SELECT dirty, last_publish_at FROM site_state'))[0]!;
const actions = async () => (await t.db.query<{ action: string }>('SELECT action FROM audit_log ORDER BY id')).map((r) => r.action);
const ok = () => vi.fn(async () => new Response('{}', { status: 201 }));
const run = (fetchImpl: typeof fetch, over: Partial<Parameters<typeof publish>[1]> = {}) =>
  publish(t.db, { hookUrl: HOOK, actor: 'ana@example.com', onlyIfDirty: true, fetchImpl, ...over });

beforeEach(async () => {
  await t.pg.exec('TRUNCATE audit_log');
  await dirtyState();
  vi.unstubAllEnvs();
});

describe('publish', () => {
  it('llama al hook con POST, limpia dirty, guarda last_publish_at y audita', async () => {
    const f = ok();
    expect(await run(f as never)).toEqual({ status: 'published' });
    expect(f).toHaveBeenCalledOnce();
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(HOOK);
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const s = await state();
    expect(s.dirty).toBe(false);
    expect(s.last_publish_at).not.toBeNull();
    expect(await actions()).toEqual(['publish']);
  });

  it('sin hook (o con uno que no es https) responde un error claro y conserva dirty', async () => {
    const f = ok();
    for (const hookUrl of [undefined, '', 'http://x.test/hook', 'no-es-una-url', 'javascript:alert(1)']) {
      expect(await run(f as never, { hookUrl })).toEqual({ status: 'not_configured' });
    }
    expect(f).not.toHaveBeenCalled();
    const s = await state();
    expect(s.dirty).toBe(true);
    expect(s.last_publish_at).toBeNull(); // ni siquiera se reservó el turno
    expect(validHookUrl(' https://x.test/h ')).toBe('https://x.test/h');
  });

  it('sin cambios pendientes no dispara nada', async () => {
    await setState('dirty = false');
    const f = ok();
    expect(await run(f as never)).toEqual({ status: 'nothing_to_publish' });
    expect(f).not.toHaveBeenCalled();
  });

  it('cooldown de 2 minutos: otro publicar dentro de la ventana no llama al hook', async () => {
    const f = ok();
    await run(f as never);
    await setState(`dirty = true, last_change_at = now()`); // se guardó otro cambio justo después
    const r = await run(f as never);
    expect(r.status).toBe('cooldown');
    expect(r.status === 'cooldown' && r.retryAfterSeconds).toBeGreaterThan(0);
    expect(r.status === 'cooldown' && r.retryAfterSeconds).toBeLessThanOrEqual(PUBLISH_COOLDOWN_SECONDS);
    expect(f).toHaveBeenCalledOnce();
    expect((await state()).dirty).toBe(true);

    await setState(`last_publish_at = now() - interval '${PUBLISH_COOLDOWN_SECONDS - 5} seconds'`);
    expect((await run(f as never)).status).toBe('cooldown');
    await setState(`last_publish_at = now() - interval '${PUBLISH_COOLDOWN_SECONDS + 1} seconds'`);
    expect(await run(f as never)).toEqual({ status: 'published' });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('atómico: pedidos simultáneos disparan un solo hook', async () => {
    const f = vi.fn(async () => { await new Promise((r) => setTimeout(r, 30)); return new Response('{}', { status: 201 }); });
    const results = await Promise.all(Array.from({ length: 5 }, () => run(f as never)));
    expect(results.filter((r) => r.status === 'published')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'cooldown')).toHaveLength(4);
    expect(f).toHaveBeenCalledOnce();
    expect(await actions()).toEqual(['publish']);
  });

  it('hook con error de red, timeout, 500 o redirección: dirty se conserva y el turno se devuelve', async () => {
    const prev = new Date(Date.now() - 3600_000).toISOString();
    const cases: [string, typeof fetch][] = [
      ['red', (async () => { throw new TypeError('fetch failed'); }) as never],
      ['500', (async () => new Response('boom', { status: 500 })) as never],
      ['redirección', (async () => new Response(null, { status: 302, headers: { Location: 'https://evil.example' } })) as never],
      ['timeout', ((_u: string, init: RequestInit) => new Promise((_res, rej) => init.signal!.addEventListener('abort', () => rej(init.signal!.reason)))) as never],
    ];
    for (const [name, f] of cases) {
      await t.pg.exec('TRUNCATE audit_log');
      await setState(`dirty = true, last_publish_at = '${prev}'`);
      const r = await run(f, { timeoutMs: 20 });
      expect([name, r.status]).toEqual([name, 'hook_failed']);
      const s = await state();
      expect(s.dirty).toBe(true);
      expect(new Date(s.last_publish_at as string).toISOString()).toBe(prev); // se puede reintentar enseguida
      expect(await actions()).toEqual(['publish_failed']);
    }
    // y reintentar enseguida funciona
    expect(await run(ok() as never)).toEqual({ status: 'published' });
  });

  it('la URL del hook nunca queda en la auditoría ni en los logs', async () => {
    const spies = (['log', 'warn', 'error', 'info'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    await run((async () => { throw new Error(`fallo conectando a ${HOOK}`); }) as never);
    await setState('last_publish_at = NULL');
    await run(ok() as never);
    const rows = JSON.stringify(await t.db.query('SELECT * FROM audit_log'));
    expect(rows).not.toContain('secret-token');
    expect(rows).not.toContain('api.vercel.com');
    for (const s of spies) { expect(JSON.stringify(s.mock.calls)).not.toContain('secret-token'); s.mockRestore(); }
  });

  it('un cambio guardado mientras corre el hook sigue pendiente', async () => {
    const f = vi.fn(async () => { await setState('last_change_at = clock_timestamp()'); return new Response('{}', { status: 201 }); });
    expect(await run(f as never)).toEqual({ status: 'published' });
    expect((await state()).dirty).toBe(true);
  });

  it('modo cron (sin exigir dirty): reconstruye igual pero respeta el cooldown', async () => {
    await setState('dirty = false');
    const f = ok();
    expect(await run(f as never, { onlyIfDirty: false, actor: 'cron' })).toEqual({ status: 'published' });
    expect((await run(f as never, { onlyIfDirty: false, actor: 'cron' })).status).toBe('cooldown');
    expect(f).toHaveBeenCalledOnce();
  });
});

describe('POST /api/admin/publish', () => {
  const user = { email: 'ana@example.com', tokenHash: 'h' };
  const post = async (o: { json?: boolean; user?: boolean } = {}) =>
    publishEndpoint({
      request: new Request('https://visanvi.example/api/admin/publish', { method: 'POST', headers: { origin: 'https://visanvi.example', ...(o.json ? { accept: 'application/json' } : {}) } }),
      locals: o.user === false ? {} : { user },
    } as never);

  it('formulario: 303 al panel con el resultado y no-store', async () => {
    vi.stubEnv('DEPLOY_HOOK_URL', HOOK);
    const f = ok();
    vi.stubGlobal('fetch', f);
    const res = await post();
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/admin?p=ok');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(f).toHaveBeenCalledOnce();
    // doble clic: no hay segundo deploy
    expect((await post()).headers.get('Location')).toBe('/admin?p=nada');
    await setState(`dirty = true, last_change_at = now()`);
    expect((await post()).headers.get('Location')).toBe('/admin?p=espera');
    expect(f).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });

  it('JSON: estados HTTP claros', async () => {
    vi.stubEnv('DEPLOY_HOOK_URL', '');
    let res = await post({ json: true });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: 'not_configured' });
    expect((await state()).dirty).toBe(true);

    vi.stubEnv('DEPLOY_HOOK_URL', HOOK);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 500 })));
    res = await post({ json: true });
    expect(res.status).toBe(502);
    expect((await state()).dirty).toBe(true);

    vi.stubGlobal('fetch', ok());
    expect((await post({ json: true })).status).toBe(200);
    await setState(`dirty = true, last_change_at = now()`);
    res = await post({ json: true });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0);
    vi.unstubAllGlobals();
  });

  it('sin usuario: 401 y no toca el hook', async () => {
    const f = ok();
    vi.stubGlobal('fetch', f);
    expect((await post({ user: false })).status).toBe(401);
    expect(f).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe('banner del panel', () => {
  const render = async (query = '') => {
    const c = await AstroContainer.create({ astroConfig: { site: 'https://visanvi.example' } as never });
    return c.renderToString(AdminIndex as never, { request: new Request(`http://localhost:4321/admin${query}`), locals: { user: { email: 'ana@example.com', tokenHash: 'h' } } });
  };

  it('con cambios pendientes muestra la tarjeta destacada con UN botón "Publicar en la página" que lleva a ver cómo queda', async () => {
    const html = await render();
    expect(html).toContain('Hiciste cambios que todavía NO se ven en la página');
    expect(html).toMatch(/<a href="\/admin\/publicar\?desde=inicio" class="btn btn-primary" data-publish-open>Publicar en la página<\/a>/);
    expect(html.match(/Publicar en la página/g)).toHaveLength(1);
    expect(html.match(/<dialog/g)).toHaveLength(1); // el modal de confirmación, una sola vez
    expect(html).toContain('Todavía no se publicó desde el panel');
  });

  it('sin cambios: "Todo está al día", último publicado en hora de Argentina y sin botón de publicar', async () => {
    await setState(`dirty = false, last_publish_at = '2026-12-13 15:30:00+00'`);
    const html = await render();
    expect(html).toContain('Todo está al día. Lo que ves en la página es lo último que guardaste.');
    expect(html).not.toContain('Publicar en la página');
    expect(html).not.toContain('Hiciste cambios');
    expect(html).toContain('Última vez que se publicó: 13/12/2026 12:30');
  });

  it('muestra el resultado solo para claves conocidas', async () => {
    {
      const ok = await render('?p=ok');
      expect(ok).toContain('Listo: la página se está actualizando');
      expect(ok).toContain('avisanos por WhatsApp');
      expect(ok).not.toContain('2 minutos');
    }
    expect(await render('?p=fallo')).toContain('role="alert"');
    expect(await render(`?p=${encodeURIComponent('<b>x</b>')}`)).not.toContain('<b>x</b>');
  });
});
