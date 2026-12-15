import type { AiAgentSponsorSummary } from "./aiAgent.js";
import { normalizeName, USER_NAME_ALLOWED } from "./user.js";

/** Literal bearer-token prefix: every raw key looks like `op_pat_<43 base64url chars>`. */
export const PAT_PREFIX = "op_pat_";
/** Raw token total length: 7-char literal prefix + 43 base64url secret chars. */
export const PAT_RAW_LENGTH = 50;
/** Persisted and displayed prefix: the first 15 chars of a raw token. */
export const PAT_TOKEN_PREFIX_LENGTH = 15;
/** Full raw-token shape: `op_pat_` + exactly 43 base64url characters. */
export const PAT_RAW_PATTERN = /^op_pat_[A-Za-z0-9_-]{43}$/;

export const PAT_NAME_MIN = 1;
export const PAT_NAME_MAX = 100;
/** Control (Cc) and invisible format (Cf) characters are rejected, like user names. */
export const PAT_NAME_ALLOWED = USER_NAME_ALLOWED;

export const PAT_EXPIRES_DAYS_MIN = 1;
export const PAT_EXPIRES_DAYS_MAX = 365;
export const PAT_EXPIRES_DAYS_DEFAULT = 90;
export const PAT_EXPIRES_PRESETS = [30, 60, 90, 180, 365] as const;

export const PAT_MAX_ACTIVE_PER_AGENT = 2;

/** Shortest Instance admin leaked-key lookup: `op_pat_` + 3 secret chars. */
export const PAT_ADMIN_SEARCH_PREFIX_MIN = 10;
/** Admin lookup shape: `op_pat_` + 3..8 base64url chars (10..15 chars total). */
export const PAT_ADMIN_SEARCH_PREFIX_PATTERN = /^op_pat_[A-Za-z0-9_-]{3,8}$/;
/** Admin prefix lookup response bound. */
export const PAT_ADMIN_SEARCH_LIMIT = 25;

/** Active keys expiring within this many days get the amber warning. */
export const PAT_EXPIRING_SOON_DAYS = 7;

export const AGENT_PAT_ERROR_CODES = {
  PAT_ACTIVE_LIMIT_REACHED: "PAT_ACTIVE_LIMIT_REACHED",
  AGENT_INACTIVE: "AGENT_INACTIVE",
  PAT_NOT_FOUND: "PAT_NOT_FOUND",
  PAT_PREFIX_QUERY_TOO_SHORT: "PAT_PREFIX_QUERY_TOO_SHORT",
} as const;

export type AgentPatErrorCode =
  (typeof AGENT_PAT_ERROR_CODES)[keyof typeof AGENT_PAT_ERROR_CODES];

/** Soft-revocation reasons, preserved on the row for forensic attribution. */
export type AgentPatRevokeReason =
  "owner_revoked" | "admin_emergency" | "cascade";

/** NFC + trim — the same cleanup on the web form and in the API DTO. */
export function normalizeAgentPatName(raw: string): string {
  return normalizeName(raw);
}

/** Trimmed PAT device name of `1..100` chars without control or hidden characters. */
export function isValidAgentPatName(raw: string): boolean {
  if (typeof raw !== "string") return false;
  const name = normalizeAgentPatName(raw);
  if (name.length < PAT_NAME_MIN || name.length > PAT_NAME_MAX) {
    return false;
  }
  return PAT_NAME_ALLOWED.test(name);
}

/** Whole-day expiration: an integer in `1..365` (never 0, negative, fractional, or null). */
export function isValidPatExpiresInDays(value: unknown): boolean {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= PAT_EXPIRES_DAYS_MIN &&
    value <= PAT_EXPIRES_DAYS_MAX
  );
}

/** Instance admin leaked-key lookup prefix: a well-formed `op_pat_` prefix of `10..15` chars. */
export function isValidPatAdminSearchPrefix(value: string): boolean {
  if (typeof value !== "string") return false;
  return PAT_ADMIN_SEARCH_PREFIX_PATTERN.test(value);
}

/** Request body of `POST /users/me/ai-agents/:agentId/tokens`. */
export interface CreateAgentPatRequest {
  /** Device name the key is minted for, `1..100` chars after trimming. */
  name: string;
  /** Whole days until expiry, `1..365`; the web form defaults to `90`. */
  expiresInDays: number;
  /** Step-up Re-authentication password, verified outside the DB lock. */
  currentPassword: string;
}

/** `201 Created` body: `rawToken` is revealed exactly once, never again. */
export interface AgentPatCreatedResponse {
  id: string;
  name: string;
  tokenPrefix: string;
  rawToken: string;
  expiresAt: string;
  createdAt: string;
}

/** Token metadata row: `rawToken` and `tokenHash` are never included. */
export interface AgentPatItemResponse {
  id: string;
  name: string;
  tokenPrefix: string;
  expiresAt: string;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  revokedAt: string | null;
  revokeReason: AgentPatRevokeReason | null;
  createdAt: string;
}

/** `GET /users/me/ai-agents/:agentId/tokens`. */
export interface AgentPatListResponse {
  items: AgentPatItemResponse[];
}

/** `GET /admin/ai-agents/tokens?prefix=...` query (`10..15` chars, `PAT_ADMIN_SEARCH_PREFIX_PATTERN`). */
export interface AdminAgentPatSearchQuery {
  prefix: string;
}

/** Leaked-key match row for the Instance admin incident card. */
export interface AdminAgentPatItemResponse {
  id: string;
  name: string;
  tokenPrefix: string;
  handle: string;
  owner: AiAgentSponsorSummary;
  expiresAt: string;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  revokedAt: string | null;
  revokeReason: AgentPatRevokeReason | null;
  createdAt: string;
}

/** `GET /admin/ai-agents/tokens?prefix=...` — bounded to `PAT_ADMIN_SEARCH_LIMIT` rows. */
export interface AdminAgentPatSearchResponse {
  items: AdminAgentPatItemResponse[];
}

/**
 * Builds the Remote HTTP MCP config JSON for an AI tool: an `"openplany"` server at
 * `<origin>/api/mcp` authenticated with `Bearer <rawToken>`. `JSON.stringify` does all
 * the escaping, so characters in `origin` or `rawToken` can never break the JSON
 * structure. A trailing slash on `origin` is normalized away.
 */
export function buildOpenPlanyMcpConfigSnippet(
  origin: string,
  rawToken: string,
): string {
  const base = origin.trim().replace(/\/+$/, "");
  return JSON.stringify({
    mcpServers: {
      openplany: {
        type: "http",
        url: `${base}/api/mcp`,
        headers: {
          Authorization: `Bearer ${rawToken}`,
        },
      },
    },
  });
}
