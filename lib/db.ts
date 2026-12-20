import type { D1Database } from '@cloudflare/workers-types';
import { getCloudflareContext } from '@opennextjs/cloudflare';

export async function getD1(): Promise<D1Database> {
  const { env } = await getCloudflareContext({ async: true });
  return env.DB;
}

/** 24 hex chars: 4-byte unix seconds + 8 random bytes, so ids sort by creation time. */
export function newId(): string {
  const time = Math.floor(Date.now() / 1000)
    .toString(16)
    .padStart(8, '0');
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');
  return time + rand;
}

export const isId = (id: string) => /^[0-9a-f]{24}$/.test(id);

/** True for a SQLite UNIQUE violation (D1 surfaces it as an Error message). */
export function isUniqueError(err: unknown): boolean {
  return err instanceof Error && /UNIQUE constraint failed/i.test(`${err.message} ${err.cause ?? ''}`);
}

export const iso = (d: Date | undefined | null) => (d ? d.toISOString() : null);
export const date = (s: string | null | undefined) => (s ? new Date(s) : undefined);
export const json = <T>(s: string | null | undefined, fallback: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : fallback;
  } catch {
    return fallback;
  }
};
