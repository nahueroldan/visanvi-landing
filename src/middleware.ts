import { defineMiddleware } from 'astro:middleware';
import { getDb } from './lib/db';
import { guard, isGuardedPath } from './lib/guard';
import { serverEnv } from './lib/server-env';

export const onRequest = defineMiddleware(async (context, next) => {
  // Antes de tocar nada: el sitio público (y su prerender) no depende de la base ni de Google.
  if (!isGuardedPath(context.url.pathname, context.routePattern, new URL(context.request.url).pathname)) return next();
  const env = serverEnv();
  // Solo `astro dev` explícito, sin ninguna señal de producción (mismo criterio que el rate limit por IP).
  const dev = import.meta.env.DEV === true && !import.meta.env.PROD && process.env.NODE_ENV !== 'production' && !process.env.VERCEL_ENV;
  return guard(context, { db: await getDb('rw', env), env, dev }, next);
});
