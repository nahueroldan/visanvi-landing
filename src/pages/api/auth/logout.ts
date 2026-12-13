import type { APIRoute } from 'astro';
import { audit } from '../../../lib/audit';
import { getDb } from '../../../lib/db';
import { serverEnv } from '../../../lib/server-env';
import { clearSessionCookie, deleteSession, hashToken, isWellFormedToken, readSessionToken } from '../../../lib/session';

export const prerender = false;

// El middleware ya verificó el Origin. Cierra la sesión actual aunque ya estuviera vencida.
export const POST: APIRoute = async ({ url, cookies, redirect }) => {
  const token = readSessionToken(cookies, url);
  const db = await getDb('rw', serverEnv());
  if (token && db && isWellFormedToken(token)) {
    const email = await deleteSession(db, hashToken(token));
    if (email) await audit(db, { actor: email, action: 'logout', entity: 'session' });
  }
  clearSessionCookie(cookies, url);
  return redirect('/es/', 303);
};
