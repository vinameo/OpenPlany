import { createHash, randomBytes } from 'node:crypto';
import { PAT_PREFIX, PAT_TOKEN_PREFIX_LENGTH } from '@repo/contracts';

/** A freshly minted secret: everything derived from the one-time raw token. */
export interface MintedAgentPatSecret {
  /** `op_pat_<43 base64url chars>` — revealed exactly once, never persisted. */
  rawToken: string;
  /** First 15 chars of `rawToken` — safe to store, display, and search. */
  tokenPrefix: string;
  /** 64-char lowercase SHA-256 hex of `rawToken` — the persisted verifier. */
  tokenHash: string;
}

/**
 * Mints a 256-bit Agent Personal Access Token secret (`node:crypto` only):
 * `randomBytes(32)` → 43-char `base64url`, prefixed with `op_pat_` (50 chars
 * total). Only `tokenPrefix` and the SHA-256 `tokenHash` ever reach the
 * database (design.md §2).
 */
export function mintAgentPatSecret(): MintedAgentPatSecret {
  const rawToken = `${PAT_PREFIX}${randomBytes(32).toString('base64url')}`;
  return {
    rawToken,
    tokenPrefix: rawToken.slice(0, PAT_TOKEN_PREFIX_LENGTH),
    tokenHash: createHash('sha256').update(rawToken, 'utf8').digest('hex'),
  };
}
