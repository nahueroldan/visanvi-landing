import { describe, expect, it } from 'vitest';
import { isSameOrigin } from '../src/lib/origin';

const url = new URL('https://visanvi.example/api/admin/x');
const req = (method: string, origin?: string) => new Request(url, { method, headers: origin === undefined ? {} : { origin } });

describe('Origin (CSRF)', () => {
  it('GET y HEAD pasan sin Origin', () => {
    expect(isSameOrigin(req('GET'), url)).toBe(true);
    expect(isSameOrigin(req('HEAD'), url)).toBe(true);
  });
  it('POST con el mismo origen pasa', () => {
    expect(isSameOrigin(req('POST', 'https://visanvi.example'), url)).toBe(true);
  });
  it('POST de otro origen, sin Origin o con "null" se rechaza', () => {
    expect(isSameOrigin(req('POST', 'https://evil.example'), url)).toBe(false);
    expect(isSameOrigin(req('POST'), url)).toBe(false);
    expect(isSameOrigin(req('POST', 'null'), url)).toBe(false);
  });
  it('compara de forma estricta (esquema, subdominio, puerto, prefijo)', () => {
    for (const o of ['http://visanvi.example', 'https://www.visanvi.example', 'https://visanvi.example:8443', 'https://visanvi.example.evil.io', 'https://visanvi.example/']) {
      expect(isSameOrigin(req('POST', o), url)).toBe(false);
    }
  });
  it('PUT, PATCH y DELETE también se verifican', () => {
    for (const m of ['PUT', 'PATCH', 'DELETE', 'OPTIONS']) expect(isSameOrigin(req(m, 'https://evil.example'), url)).toBe(false);
  });
});
