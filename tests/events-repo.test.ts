import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EVENT_ID_RE, emptyValues, parseEventForm, parseEventId, type EventInput } from '../src/lib/event-form';
import { createEvent, deleteEvent, getEvent, listEvents, newEventId, restoreEvent, setEventStatus, updateEvent } from '../src/lib/events-repo';
import { createTestDb } from './helpers/pglite';

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { t = await createTestDb(); });
afterAll(async () => { await t.pg.close(); });
beforeEach(async () => {
  await t.pg.exec(`TRUNCATE events, audit_log, form_tokens; UPDATE site_state SET dirty = false, last_change_at = NULL, last_publish_at = NULL`);
});

const ANA = 'ana@example.com';
const input = (over: Partial<EventInput> = {}): EventInput => ({
  title: 'Taller de macetas', type: 'taller', date: '2026-12-20', start_time: '10:00', end_time: '12:30', place: 'Casa Visanvi',
  description: 'Trae ganas', reserve_url: 'https://example.com/reservar', whatsapp_message: null, status: 'draft', ...over,
});
const state = async () => (await t.db.query<{ dirty: boolean; last_change_at: unknown }>('SELECT dirty, last_change_at FROM site_state'))[0]!;
const audits = () => t.db.query<{ actor: string; action: string; entity: string; entity_id: string; detail: unknown }>('SELECT actor, action, entity, entity_id, detail FROM audit_log ORDER BY id');
const make = async (over: Partial<EventInput> = {}) => (await createEvent(t.db, ANA, input(over)))!;
const clean = () => t.pg.exec('UPDATE site_state SET dirty = false, last_change_at = NULL; TRUNCATE audit_log');

describe('repositorio de eventos', () => {
  it('crea un evento como borrador con id seguro, auditoría y dirty', async () => {
    const id = await make();
    expect(id).toMatch(EVENT_ID_RE);
    expect(id).toMatch(/^taller-de-macetas-[0-9a-f]{6}$/);
    const e = await getEvent(t.db, id);
    expect(e).toMatchObject({ id, type: 'taller', title: 'Taller de macetas', date: '2026-12-20', start_time: '10:00', end_time: '12:30', place: 'Casa Visanvi', description: 'Trae ganas', reserve_url: 'https://example.com/reservar', whatsapp_message: null, status: 'draft', deleted_on: null });
    expect(await audits()).toEqual([{ actor: ANA, action: 'event_create', entity: 'event', entity_id: id, detail: { title: 'Taller de macetas' } }]);
    const s = await state();
    expect(s.dirty).toBe(true);
    expect(s.last_change_at).not.toBeNull();
  });

  it('guarda comillas y SQL como texto (consultas parametrizadas)', async () => {
    const title = `Robert'); DROP TABLE events;-- "x"`;
    const id = await make({ title });
    expect((await getEvent(t.db, id))!.title).toBe(title);
    expect(await t.db.query('SELECT 1 FROM events')).toHaveLength(1);
    expect(newEventId('Ñandú & Árbol: ¡feria!')).toMatch(/^nandu-arbol-feria-[0-9a-f]{6}$/);
    expect(newEventId('¡¡¡')).toMatch(/^evento-[0-9a-f]{6}$/);
  });

  it('rechaza datos inválidos antes de tocar la base', async () => {
    await expect(createEvent(t.db, ANA, input({ reserve_url: 'http://x.test' }))).rejects.toThrow();
    await expect(createEvent(t.db, ANA, input({ end_time: '09:00' }))).rejects.toThrow();
    expect(await t.db.query('SELECT 1 FROM events')).toEqual([]);
    expect(await audits()).toEqual([]);
    expect((await state()).dirty).toBe(false);
  });

  it('edita y audita; un id inexistente no escribe nada', async () => {
    const id = await make();
    await clean();
    expect(await updateEvent(t.db, 'vivi@example.com', id, input({ title: 'Feria de otoño', type: 'feria', end_time: null, description: null, status: 'published' }))).toBe(true);
    expect(await getEvent(t.db, id)).toMatchObject({ title: 'Feria de otoño', type: 'feria', end_time: null, description: null, status: 'published' });
    expect(await audits()).toEqual([{ actor: 'vivi@example.com', action: 'event_update', entity: 'event', entity_id: id, detail: { title: 'Feria de otoño' } }]);
    expect((await state()).dirty).toBe(true);

    await clean();
    expect(await updateEvent(t.db, ANA, 'no-existe', input())).toBe(false);
    expect(await audits()).toEqual([]);
    expect((await state()).dirty).toBe(false);
  });

  it('pasa a borrador y publicado, con auditoría y dirty', async () => {
    const id = await make();
    await clean();
    expect(await setEventStatus(t.db, ANA, id, 'published')).toBe(true);
    expect((await getEvent(t.db, id))!.status).toBe('published');
    expect((await t.db.query('SELECT id FROM v_public_events')).map((r) => (r as { id: string }).id)).toEqual([id]);
    expect(await setEventStatus(t.db, ANA, id, 'draft')).toBe(true);
    expect(await t.db.query('SELECT id FROM v_public_events')).toEqual([]);
    expect((await audits()).map((a) => [a.action, a.detail])).toEqual([['event_status', { status: 'published' }], ['event_status', { status: 'draft' }]]);
    expect((await state()).dirty).toBe(true);
    await expect(setEventStatus(t.db, ANA, id, 'deleted' as never)).rejects.toThrow();
  });

  it('soft delete: sale de la lista y de las vistas públicas, queda en la papelera', async () => {
    const id = await make({ status: 'published' });
    const other = await make({ title: 'Otro' });
    await clean();
    expect(await deleteEvent(t.db, ANA, id)).toBe(true);
    expect(await deleteEvent(t.db, ANA, id)).toBe(false); // ya borrado
    expect((await listEvents(t.db)).map((e) => e.id)).toEqual([other]);
    const trash = await listEvents(t.db, 'trash');
    expect(trash.map((e) => e.id)).toEqual([id]);
    expect(trash[0]!.deleted_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await t.db.query('SELECT id FROM v_public_events')).toEqual([]);
    expect(await t.db.query('SELECT 1 FROM events WHERE id = $1', [id])).toHaveLength(1); // la fila sigue
    expect(await audits()).toEqual([{ actor: ANA, action: 'event_delete', entity: 'event', entity_id: id, detail: null }]);
    expect((await state()).dirty).toBe(true);
  });

  it('un borrado no se edita ni cambia de estado; restaurar lo devuelve como borrador', async () => {
    const id = await make({ status: 'published' });
    await deleteEvent(t.db, ANA, id);
    await clean();
    expect(await updateEvent(t.db, ANA, id, input({ title: 'Cambiado' }))).toBe(false);
    expect(await setEventStatus(t.db, ANA, id, 'published')).toBe(false);
    expect((await getEvent(t.db, id))!.title).toBe('Taller de macetas');
    expect((await state()).dirty).toBe(false);

    expect(await restoreEvent(t.db, ANA, id)).toBe(true);
    expect(await restoreEvent(t.db, ANA, id)).toBe(false); // ya no está en la papelera
    expect(await getEvent(t.db, id)).toMatchObject({ status: 'draft', deleted_on: null });
    expect((await t.db.query<{ deleted_at: unknown }>('SELECT deleted_at FROM events'))[0]!.deleted_at).toBeNull();
    expect((await audits()).map((a) => a.action)).toEqual(['event_restore']);
    expect((await state()).dirty).toBe(true);
    expect(await listEvents(t.db, 'trash')).toEqual([]);
  });

  it('token de un solo uso: dos altas con el mismo token crean un solo evento, una sola auditoría', async () => {
    const [a, b] = await Promise.all([createEvent(t.db, ANA, input(), 'T'.repeat(22)), createEvent(t.db, ANA, input(), 'T'.repeat(22))]);
    expect([a, b].filter((x) => x !== null)).toHaveLength(1);
    expect(await t.db.query('SELECT 1 FROM events')).toHaveLength(1);
    expect(await audits()).toHaveLength(1);
    expect(await createEvent(t.db, ANA, input(), 'T'.repeat(22))).toBeNull();
    expect(await createEvent(t.db, ANA, input(), 'U'.repeat(22))).not.toBeNull(); // otro token, otro evento
    expect(await t.db.query('SELECT 1 FROM events')).toHaveLength(2);
    // solo se guarda el hash
    expect((await t.db.query<{ token_hash: string }>('SELECT token_hash FROM form_tokens')).every((r) => /^[0-9a-f]{64}$/.test(r.token_hash))).toBe(true);
  });

  it('un alta inválida no consume el token', async () => {
    await expect(createEvent(t.db, ANA, input({ end_time: '09:00' }), 'V'.repeat(22))).rejects.toThrow();
    expect(await t.db.query('SELECT 1 FROM form_tokens')).toEqual([]);
    expect(await createEvent(t.db, ANA, input(), 'V'.repeat(22))).not.toBeNull();
  });

  it('lista ordenada por fecha descendente', async () => {
    const a = await make({ date: '2026-12-01' });
    const b = await make({ date: '2027-01-15' });
    expect((await listEvents(t.db)).map((e) => e.id)).toEqual([b, a]);
  });
});

describe('validación del formulario', () => {
  const form = (over: Record<string, string> = {}) => parseEventForm({ ...emptyValues(), title: 'Taller', date: '2026-12-20', start_time: '10:00', place: 'Casa', ...over });
  const errorsOf = (over: Record<string, string>) => { const r = form(over); return r.ok ? {} : r.errors; };

  it('acepta un formulario completo y normaliza vacíos a null', () => {
    const r = form({ end_time: '', description: '  ', reserve_url: '', whatsapp_message: '' });
    expect(r).toMatchObject({ ok: true, value: { title: 'Taller', end_time: null, description: null, reserve_url: null, whatsapp_message: null, status: 'published' } });
  });
  it('fin igual o anterior al inicio se rechaza; posterior se acepta', () => {
    expect(errorsOf({ end_time: '09:59' }).end_time).toMatch(/después de la hora en que empieza/);
    expect(errorsOf({ end_time: '10:00' }).end_time).toMatch(/después de la hora en que empieza/);
    expect(form({ end_time: '10:01' }).ok).toBe(true);
  });
  it('solo https en el link de reserva', () => {
    for (const bad of ['http://x.test', 'javascript:alert(1)', 'ftp://x.test', 'https:/x', 'x.test', 'HTTP://x.test']) expect(errorsOf({ reserve_url: bad }).reserve_url, bad).toBeTruthy();
    expect(form({ reserve_url: 'https://x.test/a?b=1' }).ok).toBe(true);
  });
  it('link de reserva: sin usuario ni contraseña, sin espacios, tabs ni comillas; se guarda normalizado', () => {
    for (const bad of ['https://user:pw@x.test/', 'https://user@x.test/', 'https://x.test/a b', 'https://x.test/a\tb', 'https://x.test/"x', "https://x.test/'x", 'https://x.test/`x', 'https://x.test/<x>', 'https:// x.test']) {
      expect(errorsOf({ reserve_url: bad }).reserve_url, JSON.stringify(bad)).toBeTruthy();
    }
    const r = form({ reserve_url: ' https://EXAMPLE.com:443/a/../b?x=1#f ' });
    expect(r.ok && r.value.reserve_url).toBe('https://example.com/b?x=1#f');
    expect(form({ reserve_url: 'https://x.test' }).ok && (form({ reserve_url: 'https://x.test' }) as { value: { reserve_url: string } }).value.reserve_url).toBe('https://x.test/');
  });
  it('año de la fecha entre 2020 y 2100, con mensaje claro (0000-01-01 ya no llega a la base)', () => {
    for (const bad of ['0000-01-01', '1999-12-31', '2019-12-31', '2101-01-01', '9999-12-31']) expect(errorsOf({ date: bad }).date, bad).toMatch(/entre 2020 y 2100/);
    for (const good of ['2020-01-01', '2026-12-20', '2100-12-31']) expect(form({ date: good }).ok, good).toBe(true);
  });
  it('límites de longitud', () => {
    expect(errorsOf({ title: 'a'.repeat(121) }).title).toMatch(/120/);
    expect(errorsOf({ place: 'a'.repeat(161) }).place).toBeTruthy();
    expect(errorsOf({ description: 'a'.repeat(2001) }).description).toBeTruthy();
    expect(errorsOf({ whatsapp_message: 'a'.repeat(301) }).whatsapp_message).toBeTruthy();
    expect(errorsOf({ reserve_url: `https://x.test/${'a'.repeat(500)}` }).reserve_url).toBeTruthy();
    expect(form({ title: 'a'.repeat(120), description: 'a'.repeat(2000) }).ok).toBe(true);
  });
  it('obligatorios, fecha real, hora y tipo', () => {
    expect(errorsOf({ title: '   ' }).title).toMatch(/obligatorio/);
    expect(errorsOf({ place: '' }).place).toMatch(/obligatorio/);
    expect(errorsOf({ date: '2026-02-31' }).date).toBeTruthy();
    expect(errorsOf({ date: '' }).date).toBeTruthy();
    expect(errorsOf({ start_time: '25:00' }).start_time).toBeTruthy();
    expect(errorsOf({ type: 'fiesta' }).type).toBeTruthy();
    expect(errorsOf({ status: 'deleted' }).status).toBeTruthy(); // borrar es otra acción
  });
  it('rechaza NUL (Postgres no lo admite) y devuelve los valores para volver a mostrarlos', () => {
    const r = form({ title: 'a\u0000b' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.values.title).toBe('a\u0000b');
  });
});

describe('ids de ruta', () => {
  it('aceptan solo minúsculas, números y guiones', () => {
    for (const ok of ['taller-1', 'a', '0', 'taller-de-macetas-a1b2c3']) expect(parseEventId(ok), ok).toBe(ok);
  });
  it('rechazan evasiones, mayúsculas, vacíos y largos', () => {
    for (const bad of ['', 'A', 'a/b', '..', '.', 'a%2fb', 'a%252fb', '%25', 'a b', 'a\\b', 'a\u0000', 'ñ', 'a'.repeat(81), "a'--", undefined, null, 5]) expect(parseEventId(bad), String(bad)).toBeNull();
  });
});
