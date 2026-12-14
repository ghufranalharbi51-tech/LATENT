import { record } from './decision-contract.ts';
import { readIdentity, type IdentityState } from './identity-contract.ts';

export const sessionPath = '/api/session';
export const maxEmailLength = 254;
export const maxPasswordLength = 256;
export const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export type SessionInfo = { expiresAt: string } & ({ mode?: undefined; identity?: undefined }
  | { mode: 'operational'; identity: IdentityState });

export function readSessionInfo(value: unknown): SessionInfo | undefined {
  const data = record(value);
  if (!data) return;
  const { expiresAt } = data;
  if (typeof expiresAt !== 'string' || !Number.isFinite(Date.parse(expiresAt))) return;
  if (data.mode === undefined && data.identity === undefined) return { expiresAt };
  const identity = readIdentity(data.identity);
  if (data.mode === 'operational' && identity) return { expiresAt, mode: 'operational', identity };
}
