import type {
  AdminAgentPatItemResponse,
  AdminAgentPatSearchResponse,
  AdminAiAgentListQuery,
  AdminAiAgentListResponse,
  AdminAiAgentResponse,
  AgentPatCreatedResponse,
  AgentPatItemResponse,
  AgentPatListResponse,
  AgentProjectScopeItemResponse,
  AgentProjectScopesResponse,
  CreateAgentPatRequest,
  CreateAiAgentRequest,
  MyAiAgentListResponse,
  MyAiAgentResponse,
  ProjectAiAgentItemResponse,
  ProjectAiAgentListResponse,
  UpdateAdminAiAgentStatusRequest,
  UpdateAiAgentRequest,
  UpsertAgentProjectScopeRequest,
} from "@repo/contracts";
import { request } from "../../../lib/apiClient";
import {
  adminAiAgentsApiPath,
  adminAiAgentStatusApiPath,
  adminAiAgentTokenRevokeApiPath,
  adminAiAgentTokensApiPath,
  MY_AI_AGENTS_API_PATH,
  myAiAgentApiPath,
  myAiAgentProjectScopeApiPath,
  myAiAgentProjectScopesApiPath,
  myAiAgentTokenRevokeApiPath,
  myAiAgentTokensApiPath,
  projectAiAgentBlockApiPath,
  projectAiAgentsApiPath,
} from "../aiAgentPaths";

export const aiAgentApi = {
  listMyAiAgents(signal?: AbortSignal): Promise<MyAiAgentListResponse> {
    return request<MyAiAgentListResponse>(
      MY_AI_AGENTS_API_PATH,
      { method: "GET", signal },
      "aiAgent:personal.loadError",
    );
  },

  createMyAiAgent(body: CreateAiAgentRequest): Promise<MyAiAgentResponse> {
    return request<MyAiAgentResponse>(
      MY_AI_AGENTS_API_PATH,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      "aiAgent:errors.genericSave",
    );
  },

  updateMyAiAgent(
    agentId: string,
    body: UpdateAiAgentRequest,
  ): Promise<MyAiAgentResponse> {
    return request<MyAiAgentResponse>(
      myAiAgentApiPath(agentId),
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      "aiAgent:errors.genericSave",
    );
  },

  listMyAiAgentProjectScopes(
    agentId: string,
    signal?: AbortSignal,
  ): Promise<AgentProjectScopesResponse> {
    return request<AgentProjectScopesResponse>(
      myAiAgentProjectScopesApiPath(agentId),
      { method: "GET", signal },
      "aiAgent:personal.scopesLoadError",
    );
  },

  /** Token metadata only: `rawToken` and `tokenHash` are never returned here. */
  listMyAgentPats(
    agentId: string,
    signal?: AbortSignal,
  ): Promise<AgentPatListResponse> {
    return request<AgentPatListResponse>(
      myAiAgentTokensApiPath(agentId),
      { method: "GET", signal },
      "agentPat:panel.loadError",
    );
  },

  /** `201 Created` — the one and only response that ever carries `rawToken`. */
  issueMyAgentPat(
    agentId: string,
    body: CreateAgentPatRequest,
  ): Promise<AgentPatCreatedResponse> {
    return request<AgentPatCreatedResponse>(
      myAiAgentTokensApiPath(agentId),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      "aiAgent:errors.genericSave",
    );
  },

  /** Passwordless 1-click soft-revocation, idempotent `200 OK`. */
  revokeMyAgentPat(
    agentId: string,
    tokenId: string,
  ): Promise<AgentPatItemResponse> {
    return request<AgentPatItemResponse>(
      myAiAgentTokenRevokeApiPath(agentId, tokenId),
      { method: "POST" },
      "aiAgent:errors.genericSave",
    );
  },

  /** Instance admin leaked-key lookup — the prefix is truncated to 15 chars client-side. */
  listAdminAgentPats(
    prefix: string,
    signal?: AbortSignal,
  ): Promise<AdminAgentPatSearchResponse> {
    return request<AdminAgentPatSearchResponse>(
      adminAiAgentTokensApiPath(prefix),
      { method: "GET", signal },
      "aiAgent:admin.loadError",
    );
  },

  /** Passwordless emergency revoke, idempotent `200 OK`. */
  revokeAdminAgentPat(tokenId: string): Promise<AdminAgentPatItemResponse> {
    return request<AdminAgentPatItemResponse>(
      adminAiAgentTokenRevokeApiPath(tokenId),
      { method: "POST" },
      "aiAgent:errors.genericSave",
    );
  },

  upsertMyAiAgentProjectScope(
    agentId: string,
    projectId: string,
    body: UpsertAgentProjectScopeRequest,
  ): Promise<AgentProjectScopeItemResponse> {
    return request<AgentProjectScopeItemResponse>(
      myAiAgentProjectScopeApiPath(agentId, projectId),
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      "aiAgent:errors.genericSave",
    );
  },

  disableMyAiAgentProjectScope(
    agentId: string,
    projectId: string,
  ): Promise<AgentProjectScopeItemResponse> {
    return request<AgentProjectScopeItemResponse>(
      myAiAgentProjectScopeApiPath(agentId, projectId),
      { method: "DELETE" },
      "aiAgent:errors.genericSave",
    );
  },

  listProjectAiAgents(
    workspaceSlug: string,
    projectIdentifier: string,
    signal?: AbortSignal,
  ): Promise<ProjectAiAgentListResponse> {
    return request<ProjectAiAgentListResponse>(
      projectAiAgentsApiPath(workspaceSlug, projectIdentifier),
      { method: "GET", signal },
      "aiAgent:project.loadError",
    );
  },

  setProjectAiAgentBlock(
    workspaceSlug: string,
    projectIdentifier: string,
    agentId: string,
    blocked: boolean,
  ): Promise<ProjectAiAgentItemResponse> {
    return request<ProjectAiAgentItemResponse>(
      projectAiAgentBlockApiPath(workspaceSlug, projectIdentifier, agentId),
      { method: blocked ? "POST" : "DELETE" },
      "aiAgent:errors.genericSave",
    );
  },

  listAdminAiAgents(
    query: AdminAiAgentListQuery,
    signal?: AbortSignal,
  ): Promise<AdminAiAgentListResponse> {
    return request<AdminAiAgentListResponse>(
      adminAiAgentsApiPath(query),
      { method: "GET", signal },
      "aiAgent:admin.loadError",
    );
  },

  updateAdminAiAgentStatus(
    agentId: string,
    body: UpdateAdminAiAgentStatusRequest,
  ): Promise<AdminAiAgentResponse> {
    return request<AdminAiAgentResponse>(
      adminAiAgentStatusApiPath(agentId),
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      "aiAgent:errors.genericSave",
    );
  },
};
