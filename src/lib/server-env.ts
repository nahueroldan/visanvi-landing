import type { Env } from './auth';

/** Variables del servidor: process.env (Vercel) y, en dev, las que Vite carga del .env. */
export const serverEnv = (): Env => ({ ...import.meta.env, ...process.env }) as Env;
