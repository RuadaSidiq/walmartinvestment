import type { Db } from './db.ts';
export type Actor = { type: 'admin' | 'customer' | 'system'; id?: string | null; ip?: string };
export const SYSTEM: Actor = { type: 'system' };
export const audit = (c: Db, a: Actor, action: string, entity?: [string, string | number], details: object = {}) =>
  c.query('INSERT INTO audit_logs(actor_type,actor_id,action,entity_type,entity_id,details,ip) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [a.type, a.id ?? null, action, entity?.[0] ?? null, entity ? String(entity[1]) : null, JSON.stringify(details), a.ip ?? null]);
