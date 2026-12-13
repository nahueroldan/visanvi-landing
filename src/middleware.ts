import { defineMiddleware } from 'astro:middleware';
import { getDb } from './lib/db';
import { guard, isGuardedPath } from './lib/guard';
import { serverEnv } from './lib/server-env';

export const onRequest = defineMiddleware(async (context, next) => {
  // Antes de tocar nada: el sitio público (y su prerender) no depende de la base ni de Google.
  if (!isGuardedPath(context.url.pathname, context.routePattern, new URL(context.request.url).pathname)) return next();
  const env = serverEnv();
  return guard(context, { db: await getDb('rw', env), env }, next);
});
