import type { AgentActivityTelemetry } from "./agentPatShield.js";
import { effectiveProjectRole, type ProjectAccess } from "./projectAccess.js";
import type { ProjectAccessPolicies } from "./projectAccessPolicy.js";
import type { ProjectRolePermissions } from "./projectPermissions.js";
import { lowerProjectRole, type ProjectRole } from "./projectRoles.js";
import { normalizeName, USER_NAME_ALLOWED } from "./user.js";
import { removeDiacritics, type WorkspaceRole } from "./workspace.js";

export const AI_AGENT_HANDLE_MIN = 4;
export const AI_AGENT_HANDLE_MAX = 64;
export const AI_AGENT_HANDLE_PREFIX_MAX = 31;
export const AI_AGENT_HANDLE_ROLE_MAX = 32;
export const AI_AGENT_DISPLAY_NAME_MIN = 1;
export const AI_AGENT_DISPLAY_NAME_MAX = 80;
export const MAX_AI_AGENTS_PER_OWNER = 20;
export const AI_AGENTS_PAGE_MAX = 100;

export const AI_AGENT_HANDLE_PATTERN =
  /^[a-z0-9][a-z0-9_-]{0,30}\.[a-z0-9][a-z0-9._-]{0,31}$/;

export const AI_AGENT_DISPLAY_NAME_ALLOWED = USER_NAME_ALLOWED;

export const AI_AGENT_ERROR_CODES = {
  AGENT_HANDLE_INVALID: "AGENT_HANDLE_INVALID",
  AGENT_HANDLE_TAKEN: "AGENT_HANDLE_TAKEN",
  AGENT_QUOTA_EXCEEDED: "AGENT_QUOTA_EXCEEDED",
  AGENT_NOT_FOUND: "AGENT_NOT_FOUND",
  AGENT_SCOPE_EXCEEDS_OWNER_ROLE: "AGENT_SCOPE_EXCEEDS_OWNER_ROLE",
  AGENT_BLOCKED_BY_PROJECT_ADMIN: "AGENT_BLOCKED_BY_PROJECT_ADMIN",
  AGENT_DEACTIVATED_BY_ADMIN: "AGENT_DEACTIVATED_BY_ADMIN",
} as const;

export type AiAgentErrorCode =
  (typeof AI_AGENT_ERROR_CODES)[keyof typeof AI_AGENT_ERROR_CODES];

export function normalizeAiAgentHandle(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidAiAgentHandle(value: string): boolean {
  if (typeof value !== "string") return false;
  if (
    value.length < AI_AGENT_HANDLE_MIN ||
    value.length > AI_AGENT_HANDLE_MAX
  ) {
    return false;
  }
  if (!AI_AGENT_HANDLE_PATTERN.test(value)) {
    return false;
  }
  if (value.includes("..")) {
    return false;
  }
  if (/[._-]$/.test(value)) {
    return false;
  }
  return true;
}

export type ValidateAiAgentHandleResult =
  | { ok: true; handle: string }
  | {
      ok: false;
      code: typeof AI_AGENT_ERROR_CODES.AGENT_HANDLE_INVALID;
    };

export function validateAiAgentHandle(
  raw: string,
): ValidateAiAgentHandleResult {
  if (typeof raw !== "string") {
    return {
      ok: false,
      code: AI_AGENT_ERROR_CODES.AGENT_HANDLE_INVALID,
    };
  }
  const handle = normalizeAiAgentHandle(raw);
  if (!isValidAiAgentHandle(handle)) {
    return {
      ok: false,
      code: AI_AGENT_ERROR_CODES.AGENT_HANDLE_INVALID,
    };
  }
  return { ok: true, handle };
}

/**
 * Derives a valid `<prefix>.` handle suggestion from an employee email's local part
 * (e.g., `binh.tran@openplany.dev` -> `"binh-tran."`).
 */
export function suggestAiAgentHandlePrefix(
  email: string | null | undefined,
): string {
  if (!email) return "";
  const localPart = email.trim().split("@")[0] ?? "";
  if (!localPart) return "";
  const ascii = removeDiacritics(localPart).toLowerCase();
  const sanitized = ascii
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .slice(0, AI_AGENT_HANDLE_PREFIX_MAX)
    .replace(/[-_]+$/, "");
  return sanitized.length > 0 ? `${sanitized}.` : "";
}

/**
 * Derives a lowercase ASCII `<emailPrefix>.<slug>` handle suggestion from an
 * employee email and a human display name. The slug segment is stripped of
 * diacritics, collapsed to hyphens, and clamped to `AI_AGENT_HANDLE_ROLE_MAX`
 * characters without trailing separators, falling back to `<emailPrefix>.` when
 * the display name yields no usable slug.
 */
export function suggestAiAgentHandleFromDisplayName(
  email: string,
  displayName: string,
): string {
  const prefix = suggestAiAgentHandlePrefix(email);
  if (!prefix) return "";
  const slug = removeDiacritics(displayName)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, AI_AGENT_HANDLE_ROLE_MAX)
    .replace(/[._-]+$/, "");
  return slug.length > 0 ? `${prefix}${slug}` : prefix;
}

export function normalizeAiAgentDisplayName(raw: string): string {
  return normalizeName(raw);
}

export function isValidAiAgentDisplayName(raw: string): boolean {
  if (typeof raw !== "string") return false;
  const normalized = normalizeAiAgentDisplayName(raw);
  if (
    normalized.length < AI_AGENT_DISPLAY_NAME_MIN ||
    normalized.length > AI_AGENT_DISPLAY_NAME_MAX
  ) {
    return false;
  }
  return AI_AGENT_DISPLAY_NAME_ALLOWED.test(normalized);
}

export interface EffectiveAgentProjectAccessInput {
  ownerWorkspaceRole: WorkspaceRole | null;
  ownerAssignedRole: ProjectRole | null;
  agentScopedRole: ProjectRole | null;
}

/**
 * Evaluates `EffectiveAgentRole = MIN(OwnerEffectiveProjectRole, AgentScopedRole)`
 * and resolves permissions solely from the database-loaded `ProjectRolePermissions` matrix.
 */
export function resolveEffectiveAgentProjectAccess(
  {
    ownerWorkspaceRole,
    ownerAssignedRole,
    agentScopedRole,
  }: EffectiveAgentProjectAccessInput,
  policies: ProjectAccessPolicies,
  matrix: ProjectRolePermissions,
): ProjectAccess | null {
  if (agentScopedRole === null) return null;
  const ownerRole = effectiveProjectRole(
    {
      workspaceRole: ownerWorkspaceRole,
      assignedRole: ownerAssignedRole,
    },
    policies,
  );
  if (ownerRole === null) return null;
  const role = lowerProjectRole(ownerRole, agentScopedRole);
  return { role, permissions: matrix[role] };
}

export interface CreateAiAgentRequest {
  handle: string;
  displayName: string;
}

export interface UpdateAiAgentRequest {
  displayName?: string;
  isActive?: boolean;
}

export interface MyAiAgentResponse extends AgentActivityTelemetry {
  id: string;
  handle: string;
  displayName: string;
  isActive: boolean;
  /** True while an Instance admin hold (users.admin_deactivated_at) is set. */
  deactivatedByAdmin: boolean;
  enabledProjectCount: number;
  /**
   * Active connection keys (`revoked_at IS NULL AND expires_at > now()`),
   * counted the same way the minting cap counts, so it never exceeds
   * `PAT_MAX_ACTIVE_PER_AGENT`.
   */
  activeTokenCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface MyAiAgentListResponse {
  items: MyAiAgentResponse[];
  maxQuota: number;
}

export interface UpsertAgentProjectScopeRequest {
  scopedRole: ProjectRole;
}

export interface AgentProjectScopeItemResponse {
  projectId: string;
  projectIdentifier: string;
  projectName: string;
  workspaceId: string;
  workspaceSlug: string;
  workspaceName: string;
  ownerEffectiveRole: ProjectRole;
  isEnabled: boolean;
  scopedRole: ProjectRole | null;
  effectiveRole: ProjectRole | null;
  blockedAt: string | null;
}

export interface AgentProjectScopesResponse {
  items: AgentProjectScopeItemResponse[];
}

export interface AiAgentSponsorSummary {
  id: string;
  displayName: string;
  email: string | null;
  avatarUrl: string | null;
  isActive: boolean;
}

export interface ProjectAiAgentItemResponse extends AgentActivityTelemetry {
  agentId: string;
  handle: string;
  displayName: string;
  isAgentActive: boolean;
  isEnabled: boolean;
  scopedRole: ProjectRole;
  effectiveRole: ProjectRole | null;
  blockedAt: string | null;
  blockedById: string | null;
  owner: AiAgentSponsorSummary;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectAiAgentListResponse {
  items: ProjectAiAgentItemResponse[];
  total: number;
}

export const ADMIN_AI_AGENT_STATUSES = ["all", "active", "inactive"] as const;
export type AdminAiAgentStatusFilter = (typeof ADMIN_AI_AGENT_STATUSES)[number];

export interface AdminAiAgentListQuery {
  search?: string;
  status?: AdminAiAgentStatusFilter;
  page?: number;
  looping?: boolean;
}

export interface UpdateAdminAiAgentStatusRequest {
  isActive: boolean;
}

export interface AdminAiAgentResponse extends AgentActivityTelemetry {
  id: string;
  handle: string;
  displayName: string;
  isActive: boolean;
  /** When the Instance admin hold was stamped, ISO string; null when unheld. */
  adminDeactivatedAt: string | null;
  enabledProjectCount: number;
  owner: AiAgentSponsorSummary;
  createdAt: string;
  updatedAt: string;
}

export interface AdminAiAgentListResponse {
  items: AdminAiAgentResponse[];
  total: number;
  page: number;
  pageSize: number;
  loopingCount: number;
}
