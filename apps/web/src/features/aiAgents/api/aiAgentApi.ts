import type {
  AdminAiAgentListQuery,
  AdminAiAgentListResponse,
  AdminAiAgentResponse,
  AgentProjectScopeItemResponse,
  AgentProjectScopesResponse,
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
  MY_AI_AGENTS_API_PATH,
  myAiAgentApiPath,
  myAiAgentProjectScopeApiPath,
  myAiAgentProjectScopesApiPath,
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
