import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatArgentina, getLastCronRun, recordCronRun, summarizeCronRun, type CronRun } from '../src/lib/cron-run';
import { orphanPurgeEnabled, purgeAll, purgeAuditLog, type PurgeResult } from '../src/lib/purge';
import { createTestDb } from './helpers/pglite';
import CronSummary from '../src/components/CronSummary.astro';

const h = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('../src/lib/db', () => ({ getDb: async () => h.db }));
import { GET as cron } from '../src/pages/api/cron/daily';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); h.db = t.db; });
afterAll(async () => { await t.pg.close(); });
beforeEach(async () => {
  await t.pg.exec('TRUNCATE audit_log, events, sessions, rate_limits, form_tokens; UPDATE site_state SET dirty = true, last_change_at = now(), last_publish_at = NULL');
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.stubEnv('CRON_SECRET', 's3cret-s3cret-s3cret');
  vi.stubEnv('DEPLOY_HOOK_URL', 'https://api.vercel.com/v1/integrations/deploy/prj_x/tok');
});

const zero: PurgeResult = { events: 0, media: 0, orphan_blobs: 0, rate_limits: 0, sessions: 0, form_tokens: 0, audit_log: 0, blob_errors: 0 };
const at = new Date('2026-12-13T06:00:00Z');
const run = (over: Partial<PurgeResult> | null, publish = 'published', when = at): CronRun => ({ at: when, detail: { purged: over === null ? null : { ...zero, ...over }, purge_ok: over !== null, publish } });

describe('resumen de la última corrida', () => {
  it('formatea la fecha en hora de Argentina', () => {
    expect(formatArgentina(at)).toBe('13/12/2026 03:00');
  });

  it('todo bien y nada para borrar: sin errores ni lista', () => {
    const s = summarizeCronRun(run({}), new Date('2026-12-13T08:00:00Z'));
    expect(s).toEqual({ when: '13/12/2026 03:00', purged: [], problems: [], notes: ['La página se actualizó.'] });
  });

  it('cuenta lo que purgó, con singular y plural', () => {
    const s = summarizeCronRun(run({ events: 1, media: 2, sessions: 3, orphan_blobs: 1, audit_log: 4 }), at);
    expect(s.purged).toEqual([
      '1 taller o feria sacado de la página hace más de 30 días', '2 fotos o videos sacados de la página hace más de 30 días', '1 archivo suelto sin usar',
      '3 sesiones vencidas', '4 registros de actividad de más de un año',
    ]);
  });

  it('errores: purga caída, archivos que no se borraron, huérfanos frenados y deploy fallido', () => {
    expect(summarizeCronRun(run(null, 'hook_failed'), at).problems).toEqual([
      'La limpieza falló y no se borró nada. Avisale a quien te armó la página.',
      'La página no se pudo actualizar: falló el aviso de publicación.',
    ]);
    const s = summarizeCronRun(run({ blob_errors: 2 }, 'not_configured'), at);
    expect(s.problems).toHaveLength(2);
    expect(s.problems.join(' ')).toMatch(/2 archivos o lotes/);
    // La guarda de huérfanos que frena la purga no es un fallo: va como nota, sin errores del store
    const g = summarizeCronRun(run({ orphans_skipped: 'too_many' }), at);
    expect(g.problems).toEqual([]);
    expect(g.notes.join(' ')).toMatch(/más de la mitad/);
    expect(summarizeCronRun(run({ orphans_skipped: 'empty_media' }), at)).toMatchObject({ problems: [], notes: [expect.stringMatching(/no hay fotos ni videos cargados/), 'La página se actualizó.'] });
  });

  it('avisa si la última corrida es de hace más de 36 horas', () => {
    const s = summarizeCronRun(run({}), new Date(at.getTime() + 37 * 3600 * 1000));
    expect(s.problems[0]).toMatch(/no corre desde hace más de un día/);
    expect(summarizeCronRun(run({}), new Date(at.getTime() + 35 * 3600 * 1000)).problems).toEqual([]);
  });

  it('el componente muestra fecha, borrados y errores; sin corrida, dice que todavía no corrió', async () => {
    const c = await AstroContainer.create({ astroConfig: { site: 'https://visanvi.example' } as never });
    const html = await c.renderToString(CronSummary as never, { props: { summary: summarizeCronRun(run({ sessions: 2, blob_errors: 1 }), at) } });
    expect(html).toContain('13/12/2026 03:00');
    expect(html).toContain('2 sesiones vencidas');
    expect(html).toContain('role="alert"');
    expect(await c.renderToString(CronSummary as never, { props: { summary: null } })).toContain('Todavía no corrió');
  });
});

describe('persistencia y cron', () => {
  it('guarda y lee la última corrida (la más reciente), sin datos personales', async () => {
    expect(await getLastCronRun(t.db)).toBeNull();
    await recordCronRun(t.db, { purged: { ...zero, events: 1 }, purge_ok: true, publish: 'published' });
    await t.pg.exec(`UPDATE audit_log SET at = now() - interval '2 days'`);
    await recordCronRun(t.db, { purged: { ...zero, sessions: 5 }, purge_ok: true, publish: 'cooldown' });
    const last = await getLastCronRun(t.db);
    expect(last?.detail.purged?.sessions).toBe(5);
    expect(last?.detail.publish).toBe('cooldown');
    expect(JSON.stringify(await t.db.query('SELECT actor, detail FROM audit_log'))).not.toMatch(/@/);
  });

  it('GET /api/cron/daily deja el resumen aunque el hook falle, y marca el error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { status: 500 })));
    const res = await cron({ request: new Request('https://visanvi.example/api/cron/daily', { headers: { authorization: 'Bearer s3cret-s3cret-s3cret' } }) } as never);
    expect(res.status).toBe(502);
    const last = await getLastCronRun(t.db);
    expect(last?.detail).toMatchObject({ purge_ok: true, publish: 'hook_failed' });
    expect(summarizeCronRun(last!, new Date()).problems.join(' ')).toMatch(/falló el aviso/);
  });

  it('un 401 no deja resumen', async () => {
    await cron({ request: new Request('https://visanvi.example/api/cron/daily', { headers: { authorization: 'Bearer mal' } }) } as never);
    expect(await getLastCronRun(t.db)).toBeNull();
  });
});

describe('purga de auditoría', () => {
  it('borra los registros de más de un año y conserva los recientes (incluidas las corridas)', async () => {
    await t.pg.exec(`INSERT INTO audit_log (at, actor, action, entity) VALUES (now() - interval '400 days', 'a', 'x', 'e'), (now() - interval '364 days', 'a', 'y', 'e')`);
    expect(await purgeAuditLog(t.db, new Date())).toBe(1);
    expect((await t.db.query<{ action: string }>('SELECT action FROM audit_log')).map((r) => r.action)).toEqual(['y']);
    expect((await purgeAll(t.db, new Date())).audit_log).toBe(0);
  });
});

describe('interruptor de la purga de huérfanos', () => {
  it('producción la activa, BLOB_PURGE_ORPHANS=1 la activa fuera de producción y =0 la apaga siempre', () => {
    expect(orphanPurgeEnabled({})).toBe(false);
    expect(orphanPurgeEnabled({ VERCEL_ENV: 'preview' })).toBe(false);
    expect(orphanPurgeEnabled({ VERCEL_ENV: 'production' })).toBe(true);
    expect(orphanPurgeEnabled({ BLOB_PURGE_ORPHANS: '1' })).toBe(true);
    expect(orphanPurgeEnabled({ VERCEL_ENV: 'production', BLOB_PURGE_ORPHANS: '0' })).toBe(false);
    expect(orphanPurgeEnabled({ VERCEL_ENV: 'production', BLOB_PURGE_ORPHANS: '' })).toBe(true);
  });
});
