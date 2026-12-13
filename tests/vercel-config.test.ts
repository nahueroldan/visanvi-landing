import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('vercel.json programa el cron diario de madrugada (hora de Argentina) sobre la ruta exacta', () => {
  const cfg = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')) as { crons: { path: string; schedule: string }[] };
  expect(cfg.crons).toEqual([{ path: '/api/cron/daily', schedule: '0 6 * * *' }]);
  // Vercel interpreta el cron en UTC: 06:00 UTC = 03:00 en Argentina (UTC-3, sin horario de verano)
  const [min, hour] = cfg.crons[0]!.schedule.split(' ').map(Number);
  expect(((hour! - 3 + 24) % 24) * 60 + min!).toBe(3 * 60);
});
