import type { CookieJar } from '../../src/lib/session';

/** Jar de cookies en memoria con la misma forma que `Astro.cookies`. */
export function fakeJar(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  const sets: { name: string; value: string; options?: Record<string, unknown> }[] = [];
  const deleted: string[] = [];
  const deletes: { name: string; options?: Record<string, unknown> }[] = [];
  const jar: CookieJar = {
    get: (name) => (values.has(name) ? { value: values.get(name)! } : undefined),
    set: (name, value, options) => { values.set(name, value); sets.push({ name, value, options }); },
    delete: (name, options) => { values.delete(name); deleted.push(name); deletes.push({ name, options }); },
  };
  return { jar, sets, deleted, deletes, values };
}

export const CLIENT_ID = 'client-123.apps.googleusercontent.com';
export const goodClaims = (over: Record<string, unknown> = {}, nowMs = Date.now()) => ({
  iss: 'https://accounts.google.com',
  aud: CLIENT_ID,
  sub: '1234567890',
  email: 'Ana@Example.com',
  email_verified: true,
  exp: Math.floor(nowMs / 1000) + 3600,
  ...over,
});
