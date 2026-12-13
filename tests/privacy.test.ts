import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const es = JSON.parse(readFileSync(new URL('../src/content/site/es.json', import.meta.url), 'utf8')) as { privacy: { description: string; sections: { title: string; text: string }[] } };
const all = es.privacy.sections.map((s) => `${s.title}. ${s.text}`).join('\n');
const section = (title: string) => es.privacy.sections.find((s) => s.title === title)?.text ?? '';

describe('texto fuente de la política de privacidad (es.json): refleja que el panel existe', () => {
  it('el sitio público sigue sin cookies ni analítica y las cookies técnicas son solo del panel', () => {
    const t = section('Cookies y analítica');
    expect(t).toMatch(/sitio público no usa cookies/);
    expect(t).toMatch(/Solo el panel de administración usa cookies técnicas/);
  });

  it('explica el inicio de sesión con Google, el hash de la sesión y la auditoría sin datos de visitantes', () => {
    const t = section('Panel de administración');
    expect(t).toMatch(/cuenta de Google/);
    expect(t).toMatch(/huella cifrada de la sesión/);
    expect(t).toMatch(/no tiene datos personales de visitantes/);
  });

  it('dice que las fotos pierden la ubicación, que los videos no se procesan y cómo pedir que se saque una', () => {
    const t = section('Fotos y videos');
    expect(t).toMatch(/elimina la ubicación/);
    expect(t).toMatch(/videos no se procesan: pueden conservar la ubicación \(GPS\)/);
    expect(t).toMatch(/hasta 30 días/);
    expect(t).toMatch(/de inmediato/);
    expect(t).toMatch(/WhatsApp/);
  });

  it('no promete que la visita no deja rastro: el hosting guarda registros con la IP; y la IP de los intentos de ingreso se borra en un día como máximo', () => {
    expect(all).not.toMatch(/ningún rastro/);
    expect(section('Cookies y analítica')).toMatch(/Vercel\) guarda registros técnicos de acceso, que incluyen la dirección IP/);
    expect(section('Panel de administración')).toMatch(/se borra en un día como máximo/);
    expect(section('Panel de administración')).not.toMatch(/una hora/);
  });

  it('nombra los servicios que guardan datos', () => {
    const t = section('Servicios que usamos');
    for (const s of ['Vercel', 'Neon', 'Vercel Blob', 'Google']) expect(t).toContain(s);
  });

  it('no promete lo que ya no es cierto', () => {
    expect(all).not.toMatch(/No usamos cookies ni herramientas/);
    expect(es.privacy.description).toMatch(/panel/);
  });
});
