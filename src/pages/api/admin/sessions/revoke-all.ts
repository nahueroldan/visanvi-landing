import type { APIRoute } from 'astro';
import { audit } from '../../../../lib/audit';
import { getDb } from '../../../../lib/db';
import { json } from '../../../../lib/http';
import { serverEnv } from '../../../../lib/server-env';
import { clearSessionCookie, deleteSessionsForEmail } from '../../../../lib/session';

export const prerender = false;

// Cierra todas las sesiones de la usuaria actual, incluida esta.
export const POST: APIRoute = async ({ url, cookies, locals, redirect }) => {
  const user = locals.user;
  const db = await getDb('rw', serverEnv());
  if (!user || !db) return json(401, { error: 'unauthorized' });
  const count = await deleteSessionsForEmail(db, user.email);
  await audit(db, { actor: user.email, action: 'revoke_all_sessions', entity: 'session', detail: { count } });
  clearSessionCookie(cookies, url);
  return redirect('/es/', 303);
};
