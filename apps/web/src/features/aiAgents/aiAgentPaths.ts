import type { AdminAiAgentListQuery } from "@repo/contracts";

export const AI_AGENTS_PATH = "/ai-agents";
export const ADMIN_AI_AGENTS_PATH = "/admin/ai-agents";

export function aiAgentDetailPath(agentId: string): string {
  return `${AI_AGENTS_PATH}/${encodeURIComponent(agentId)}`;
}

export const MY_AI_AGENTS_API_PATH = "/api/users/me/ai-agents";

export function myAiAgentApiPath(agentId: string): string {
  return `/api/users/me/ai-agents/${encodeURIComponent(agentId)}`;
}

export function myAiAgentProjectScopesApiPath(agentId: string): string {
  return `/api/users/me/ai-agents/${encodeURIComponent(agentId)}/project-scopes`;
}

export function myAiAgentTokensApiPath(agentId: string): string {
  return `/api/users/me/ai-agents/${encodeURIComponent(agentId)}/tokens`;
}

export function myAiAgentTokenRevokeApiPath(
  agentId: string,
  tokenId: string,
): string {
  return `/api/users/me/ai-agents/${encodeURIComponent(agentId)}/tokens/${encodeURIComponent(tokenId)}/revoke`;
}

export function myAiAgentProjectScopeApiPath(
  agentId: string,
  projectId: string,
): string {
  return `/api/users/me/ai-agents/${encodeURIComponent(agentId)}/project-scopes/${encodeURIComponent(projectId)}`;
}

export function projectAiAgentsApiPath(
  workspaceSlug: string,
  projectIdentifier: string,
): string {
  return `/api/workspaces/${encodeURIComponent(workspaceSlug)}/projects/${encodeURIComponent(projectIdentifier)}/ai-agents`;
}

export function projectAiAgentBlockApiPath(
  workspaceSlug: string,
  projectIdentifier: string,
  agentId: string,
): string {
  return `/api/workspaces/${encodeURIComponent(workspaceSlug)}/projects/${encodeURIComponent(projectIdentifier)}/ai-agents/${encodeURIComponent(agentId)}/block`;
}

export function adminAiAgentsApiPath(
  query: AdminAiAgentListQuery = {},
): string {
  const searchParams = new URLSearchParams();
  if (query.search && query.search.trim().length > 0) {
    searchParams.set("search", query.search.trim());
  }
  if (query.status && query.status !== "all") {
    searchParams.set("status", query.status);
  }
  if (query.looping === true) {
    searchParams.set("looping", "true");
  }
  if (query.page && query.page > 1) {
    searchParams.set("page", String(query.page));
  }
  const qs = searchParams.toString();
  return qs ? `/api/admin/ai-agents?${qs}` : "/api/admin/ai-agents";
}

export function adminAiAgentStatusApiPath(agentId: string): string {
  return `/api/admin/ai-agents/${encodeURIComponent(agentId)}/status`;
}

/** `GET /admin/ai-agents/tokens?prefix=...` — the prefix is already truncated to `15` chars. */
export function adminAiAgentTokensApiPath(prefix: string): string {
  const searchParams = new URLSearchParams();
  searchParams.set("prefix", prefix);
  return `/api/admin/ai-agents/tokens?${searchParams.toString()}`;
}

export function adminAiAgentTokenRevokeApiPath(tokenId: string): string {
  return `/api/admin/ai-agents/tokens/${encodeURIComponent(tokenId)}/revoke`;
}
