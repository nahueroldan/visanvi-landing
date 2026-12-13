import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { guard, type GuardContext } from '../src/lib/guard';
import { ERROR_PAGE_CSS, errorPage } from '../src/lib/http';
import { isSameOrigin } from '../src/lib/origin';
import { blobOrigin, panelCsp, panelHeaders } from '../src/lib/security-headers';
import { fakeJar } from './helpers/http';

interface Rule { source: string; headers: { key: string; value: string }[] }
const cfg = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')) as { headers: Rule[] };
// Vercel interpreta `source` como path-to-regexp; para estos patrones alcanza con una regex anclada.
const matches = (rule: Rule, path: string) => new RegExp(`^${rule.source}$`).test(path);
const headersFor = (path: string) => {
  const out: Record<string, string[]> = {};
  for (const r of cfg.headers.filter((r) => matches(r, path))) for (const h of r.headers) (out[h.key] ??= []).push(h.value);
  return out;
};

describe('vercel.json headers', () => {
  it('todo el sitio: HSTS, nosniff y Permissions-Policy restrictiva', () => {
    for (const p of ['/', '/es/', '/es/privacidad', '/_astro/x.css', '/admin', '/api/cron/daily']) {
      const h = headersFor(p);
      expect(h['Strict-Transport-Security'], p).toEqual(['max-age=31536000']);
      expect(h['X-Content-Type-Options'], p).toEqual(['nosniff']);
      expect(h['Permissions-Policy']?.[0], p).toMatch(/camera=\(\).*microphone=\(\).*geolocation=\(\)/);
    }
  });

  it('sitio público: Referrer-Policy, X-Frame-Options y frame-ancestors, sin CSP de scripts que rompa el HTML', () => {
    for (const p of ['/', '/es/', '/es/privacidad', '/404', '/administracion', '/apiary', '/admin.js']) {
      const h = headersFor(p);
      expect(h['Referrer-Policy'], p).toEqual(['strict-origin-when-cross-origin']);
      expect(h['X-Frame-Options'], p).toEqual(['DENY']);
      expect(h['Content-Security-Policy'], p).toHaveLength(1);
      expect(h['Content-Security-Policy']![0], p).toContain("frame-ancestors 'none'");
      expect(h['Content-Security-Policy']![0], p).not.toMatch(/script-src|default-src/);
      expect(h['Cross-Origin-Opener-Policy'], p).toBeUndefined();
    }
  });

  it('panel: nada se define dos veces con valores distintos y la CSP estricta no está acá (la pone el guard)', () => {
    for (const p of ['/admin', '/admin/eventos', '/api/admin/publish', '/api/cron/daily', '/api']) {
      const h = headersFor(p);
      for (const [k, v] of Object.entries(h)) expect(new Set(v).size, `${p} ${k}`).toBe(1);
      expect(h['Referrer-Policy']).toEqual(['same-origin']);
      expect(h['Cross-Origin-Opener-Policy']).toEqual(['same-origin']);
      expect(h['Content-Security-Policy']).toBeUndefined();
    }
  });

  it('ningún valor de vercel.json contradice al guard en las cabeceras compartidas', () => {
    const guardH = panelHeaders({});
    for (const p of ['/admin', '/api/admin/media']) {
      for (const [k, v] of Object.entries(headersFor(p))) {
        if (guardH[k] !== undefined) expect(guardH[k], `${p} ${k}`).toBe(v[0]);
      }
    }
  });
});

describe('CSP en desarrollo', () => {
  it("solo `dev` permite 'unsafe-inline' en style-src; nunca en script-src y nunca por defecto", () => {
    const style = (c: string) => c.split('; ').find((d) => d.startsWith('style-src'))!;
    const script = (c: string) => c.split('; ').find((d) => d.startsWith('script-src'))!;
    expect(style(panelCsp(undefined, true))).toBe("style-src 'self' 'unsafe-inline'");
    expect(script(panelCsp(undefined, true))).toBe("script-src 'self'");
    for (const c of [panelCsp(), panelCsp(undefined, false), panelHeaders({})['Content-Security-Policy']!, panelHeaders({}, false)['Content-Security-Policy']!]) expect(c).not.toContain('unsafe-inline');
    expect(panelHeaders({}, true)['Content-Security-Policy']).toContain("'unsafe-inline'");
  });

  it('el guard solo lo habilita con dev === true (el middleware lo calcula de import.meta.env.DEV sin señales de producción)', async () => {
    const url = new URL('https://visanvi.example/api/admin/publish');
    const mk = () => ({ request: new Request(url, { method: 'POST', headers: { origin: url.origin } }), url, routePattern: '/api/admin/publish', cookies: fakeJar({}).jar, locals: {} }) as GuardContext;
    const csp = async (dev?: boolean) => (await guard(mk(), { db: null, env: {}, dev }, vi.fn(async () => new Response('ok')))).headers.get('Content-Security-Policy')!;
    expect(await csp()).not.toContain('unsafe-inline');
    expect(await csp(false)).not.toContain('unsafe-inline');
    expect(await csp(true)).toContain("'unsafe-inline'");
    const mw = readFileSync(new URL('../src/middleware.ts', import.meta.url), 'utf8');
    expect(mw).toMatch(/import\.meta\.env\.DEV === true && !import\.meta\.env\.PROD && process\.env\.NODE_ENV !== 'production' && !process\.env\.VERCEL_ENV/);
  });
});

describe('cabeceras del panel (guard)', () => {
  const csp = panelCsp();
  const dir = (name: string) => csp.split('; ').find((d) => d.startsWith(`${name} `) || d === name);

  it('CSP estricta: sin unsafe-inline ni unsafe-eval y con las directivas pedidas', () => {
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval|\*(?!\.public)/);
    expect(dir('default-src')).toBe("default-src 'self'");
    expect(dir('script-src')).toBe("script-src 'self'");
    expect(dir('frame-ancestors')).toBe("frame-ancestors 'none'");
    expect(dir('base-uri')).toBe("base-uri 'none'");
    expect(dir('form-action')).toBe("form-action 'self'");
    expect(dir('object-src')).toBe("object-src 'none'");
    expect(dir('img-src')).toBe("img-src 'self' data: blob: https://*.public.blob.vercel-storage.com");
    expect(dir('media-src')).toContain('blob: https://*.public.blob.vercel-storage.com');
    // @vercel/blob/client sube a https://vercel.com/api/blob
    expect(dir('connect-src')).toBe("connect-src 'self' https://vercel.com");
  });

  it('el único estilo inline permitido es el de la página de error, por su hash', async () => {
    const hash = `'sha256-${createHash('sha256').update(ERROR_PAGE_CSS).digest('base64')}'`;
    expect(dir('style-src')).toBe(`style-src 'self' ${hash}`);
    const t = await errorPage(500, 't', 'x').text();
    expect([...t.matchAll(/<style>(.*?)<\/style>/gs)].map((m) => m[1])).toEqual([ERROR_PAGE_CSS]);
    expect(t).not.toMatch(/<script/i);
  });

  it('BLOB_PUBLIC_BASE_URL suma su origen a img-src y media-src (solo https)', () => {
    expect(blobOrigin('https://cdn.example.com/x/y')).toBe('https://cdn.example.com');
    expect(blobOrigin('http://cdn.example.com')).toBeUndefined();
    expect(blobOrigin('basura')).toBeUndefined();
    const h = panelHeaders({ BLOB_PUBLIC_BASE_URL: 'https://cdn.example.com' })['Content-Security-Policy']!;
    expect(h).toMatch(/img-src [^;]*https:\/\/cdn\.example\.com/);
    expect(h).toMatch(/media-src [^;]*https:\/\/cdn\.example\.com/);
  });

  it('las cabeceras salen también en las respuestas de error del guard (sin sesión)', async () => {
    const url = new URL('https://visanvi.example/api/admin/publish');
    const ctx: GuardContext = { request: new Request(url, { method: 'POST', headers: { origin: url.origin } }), url, routePattern: '/api/admin/publish', cookies: fakeJar({}).jar, locals: {} };
    const res = await guard(ctx, { db: null, env: {} }, vi.fn(async () => new Response('ok')));
    expect(res.status).toBe(401);
    for (const [k, v] of Object.entries(panelHeaders({}))) expect(res.headers.get(k), k).toBe(v);
  });

  it('Referrer-Policy es same-origin: con no-referrer los POST mandarían `Origin: null` y el guard los rechaza', () => {
    expect(panelHeaders({})['Referrer-Policy']).toBe('same-origin');
    const url = new URL('https://visanvi.example/api/admin/publish');
    const post = (origin: string) => new Request(url, { method: 'POST', headers: { origin } });
    expect(isSameOrigin(post(url.origin), url)).toBe(true);
    // Lo que enviaría el navegador bajo `Referrer-Policy: no-referrer`:
    expect(isSameOrigin(post('null'), url)).toBe(false);
  });
});
