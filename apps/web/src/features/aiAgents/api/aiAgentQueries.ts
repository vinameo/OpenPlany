import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import {
  AI_AGENT_ERROR_CODES,
  MAX_AI_AGENTS_PER_OWNER,
  type AdminAiAgentListQuery,
  type AdminAiAgentListResponse,
  type AgentPatCreatedResponse,
  type AgentPatItemResponse,
  type AgentPatListResponse,
  type AgentProjectScopeItemResponse,
  type AgentProjectScopesResponse,
  type CreateAiAgentRequest,
  type MyAiAgentListResponse,
  type ProjectAiAgentListResponse,
  type ProjectRole,
  type UpdateAiAgentRequest,
} from "@repo/contracts";
import { ApiRequestError } from "../../../lib/apiClient";
import { aiAgentApi } from "./aiAgentApi";

function applyPersonalScopeUpdate(
  queryClient: QueryClient,
  agentId: string,
  updated: AgentProjectScopeItemResponse,
) {
  queryClient.setQueryData<AgentProjectScopesResponse>(
    aiAgentKeys.personalScopes(agentId),
    (prev) =>
      prev
        ? {
            items: prev.items.map((item) =>
              item.projectId === updated.projectId ? updated : item,
            ),
          }
        : prev,
  );
  return Promise.all([
    queryClient.invalidateQueries({
      queryKey: aiAgentKeys.personalScopes(agentId),
    }),
    queryClient.invalidateQueries({ queryKey: aiAgentKeys.personal() }),
    queryClient.invalidateQueries({ queryKey: aiAgentKeys.projectAll() }),
    queryClient.invalidateQueries({ queryKey: aiAgentKeys.adminAll() }),
  ]);
}

export const aiAgentKeys = {
  all: ["aiAgents"] as const,
  personal: () => [...aiAgentKeys.all, "personal"] as const,
  personalScopes: (agentId: string) =>
    [...aiAgentKeys.personal(), "scopes", agentId] as const,
  agentPats: (agentId: string) =>
    [...aiAgentKeys.personal(), "tokens", agentId] as const,
  projectAll: () => [...aiAgentKeys.all, "project"] as const,
  project: (slug: string, identifier: string) =>
    [...aiAgentKeys.projectAll(), slug, identifier] as const,
  adminAll: () => [...aiAgentKeys.all, "admin"] as const,
  adminList: (query: AdminAiAgentListQuery) =>
    [
      ...aiAgentKeys.adminAll(),
      {
        search: query.search?.trim() ?? "",
        status: query.status ?? "all",
        page: query.page ?? 1,
        looping: query.looping === true,
      },
    ] as const,
  adminPats: () => [...aiAgentKeys.adminAll(), "tokens"] as const,
  adminPatSearch: (prefix: string) =>
    [...aiAgentKeys.adminPats(), prefix] as const,
};

export function useMyAiAgentsQuery(enabled = true) {
  return useQuery({
    queryKey: aiAgentKeys.personal(),
    queryFn: ({ signal }) => aiAgentApi.listMyAiAgents(signal),
    staleTime: 30_000,
    enabled,
  });
}

export function useMyAiAgentProjectScopesQuery(
  agentId: string | null,
  enabled = true,
) {
  return useQuery({
    queryKey: aiAgentKeys.personalScopes(agentId ?? ""),
    queryFn: ({ signal }) =>
      aiAgentApi.listMyAiAgentProjectScopes(agentId!, signal),
    staleTime: 30_000,
    enabled: enabled && Boolean(agentId),
  });
}

export function useMyAgentPatsQuery(agentId: string, enabled = true) {
  return useQuery({
    queryKey: aiAgentKeys.agentPats(agentId),
    queryFn: ({ signal }) => aiAgentApi.listMyAgentPats(agentId, signal),
    staleTime: 30_000,
    enabled,
  });
}

/**
 * Applies a freshly minted PAT to the token-list cache. Only the metadata row
 * enters the cache — `rawToken` is deliberately stripped and stays strictly in
 * the minting modal's ephemeral component state (design §4, memory hygiene).
 */
export function applyIssuedAgentPatToCache(
  queryClient: QueryClient,
  agentId: string,
  created: AgentPatCreatedResponse,
): void {
  const createdItem: AgentPatItemResponse = {
    id: created.id,
    name: created.name,
    tokenPrefix: created.tokenPrefix,
    expiresAt: created.expiresAt,
    lastUsedAt: null,
    lastUsedIp: null,
    revokedAt: null,
    revokeReason: null,
    createdAt: created.createdAt,
  };
  queryClient.setQueryData<AgentPatListResponse>(
    aiAgentKeys.agentPats(agentId),
    (prev) =>
      prev
        ? {
            items: prev.items.some((item) => item.id === createdItem.id)
              ? prev.items
              : [createdItem, ...prev.items],
          }
        : prev,
  );
  void queryClient.invalidateQueries({
    queryKey: aiAgentKeys.agentPats(agentId),
  });
  void queryClient.invalidateQueries({ queryKey: aiAgentKeys.personal() });
}

export function useRevokeMyAgentPatMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { agentId: string; tokenId: string }) =>
      aiAgentApi.revokeMyAgentPat(params.agentId, params.tokenId),
    onSuccess: (updated, variables) => {
      queryClient.setQueryData<AgentPatListResponse>(
        aiAgentKeys.agentPats(variables.agentId),
        (prev) =>
          prev
            ? {
                items: prev.items.map((item) =>
                  item.id === updated.id ? updated : item,
                ),
              }
            : prev,
      );
      void queryClient.invalidateQueries({
        queryKey: aiAgentKeys.agentPats(variables.agentId),
      });
      void queryClient.invalidateQueries({ queryKey: aiAgentKeys.personal() });
    },
  });
}

/** Instance admin leaked-key lookup by a `10..15`-char `op_pat_` prefix. */
export function useAdminAgentPatSearchQuery(
  prefix: string | null,
  enabled = true,
) {
  return useQuery({
    queryKey: aiAgentKeys.adminPatSearch(prefix ?? ""),
    queryFn: ({ signal }) => aiAgentApi.listAdminAgentPats(prefix!, signal),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    enabled: enabled && prefix !== null,
  });
}

export function useRevokeAdminAgentPatMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (tokenId: string) => aiAgentApi.revokeAdminAgentPat(tokenId),
    onSuccess: () => {
      // Refetch every cached leaked-key lookup (card flips to Revoked) and the
      // admin directory (row Looping pill + Looping (N) chip clear at once).
      void queryClient.invalidateQueries({ queryKey: aiAgentKeys.adminAll() });
    },
  });
}

export function useProjectAiAgentsQuery(
  slug: string,
  identifier: string,
  enabled = true,
) {
  return useQuery({
    queryKey: aiAgentKeys.project(slug, identifier),
    queryFn: ({ signal }) =>
      aiAgentApi.listProjectAiAgents(slug, identifier, signal),
    staleTime: 30_000,
    enabled: enabled && Boolean(slug) && Boolean(identifier),
  });
}

export function useAdminAiAgentsQuery(
  query: AdminAiAgentListQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: aiAgentKeys.adminList(query),
    queryFn: ({ signal }) => aiAgentApi.listAdminAiAgents(query, signal),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    enabled,
  });
}

export function useCreateMyAiAgentMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateAiAgentRequest) =>
      aiAgentApi.createMyAiAgent(body),
    onSuccess: (created) => {
      queryClient.setQueryData<MyAiAgentListResponse>(
        aiAgentKeys.personal(),
        (prev) => {
          if (!prev) {
            return { items: [created], maxQuota: MAX_AI_AGENTS_PER_OWNER };
          }
          if (prev.items.some((item) => item.id === created.id)) {
            return prev;
          }
          return { ...prev, items: [...prev.items, created] };
        },
      );
      void queryClient.invalidateQueries({ queryKey: aiAgentKeys.personal() });
      void queryClient.invalidateQueries({ queryKey: aiAgentKeys.adminAll() });
    },
  });
}

export function useUpdateMyAiAgentMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { agentId: string; body: UpdateAiAgentRequest }) =>
      aiAgentApi.updateMyAiAgent(params.agentId, params.body),
    onSuccess: (updated) => {
      queryClient.setQueryData<MyAiAgentListResponse>(
        aiAgentKeys.personal(),
        (prev) =>
          prev
            ? {
                ...prev,
                items: prev.items.map((item) =>
                  item.id === updated.id ? updated : item,
                ),
              }
            : prev,
      );
      void queryClient.invalidateQueries({ queryKey: aiAgentKeys.personal() });
      void queryClient.invalidateQueries({
        queryKey: aiAgentKeys.projectAll(),
      });
      void queryClient.invalidateQueries({ queryKey: aiAgentKeys.adminAll() });
    },
    onError: (err) => {
      // A stale view can still offer reactivation of an admin-held agent.
      // The 403 AGENT_DEACTIVATED_BY_ADMIN refreshes the list so the hold
      // (disabled control + badge) shows instead of the stale state.
      if (
        err instanceof ApiRequestError &&
        err.code === AI_AGENT_ERROR_CODES.AGENT_DEACTIVATED_BY_ADMIN
      ) {
        void queryClient.invalidateQueries({
          queryKey: aiAgentKeys.personal(),
        });
      }
    },
  });
}

export function useUpsertMyAiAgentProjectScopeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: {
      agentId: string;
      projectId: string;
      scopedRole: ProjectRole;
    }) =>
      aiAgentApi.upsertMyAiAgentProjectScope(params.agentId, params.projectId, {
        scopedRole: params.scopedRole,
      }),
    onSuccess: (updated, variables) =>
      applyPersonalScopeUpdate(queryClient, variables.agentId, updated),
  });
}

export function useDisableMyAiAgentProjectScopeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { agentId: string; projectId: string }) =>
      aiAgentApi.disableMyAiAgentProjectScope(params.agentId, params.projectId),
    onSuccess: (updated, variables) =>
      applyPersonalScopeUpdate(queryClient, variables.agentId, updated),
  });
}

export function useSetProjectAiAgentBlockMutation(
  slug: string,
  identifier: string,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { agentId: string; blocked: boolean }) =>
      aiAgentApi.setProjectAiAgentBlock(
        slug,
        identifier,
        params.agentId,
        params.blocked,
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData<ProjectAiAgentListResponse>(
        aiAgentKeys.project(slug, identifier),
        (prev) =>
          prev
            ? {
                ...prev,
                items: prev.items.map((item) =>
                  item.agentId === updated.agentId ? updated : item,
                ),
              }
            : prev,
      );
      void queryClient.invalidateQueries({
        queryKey: aiAgentKeys.project(slug, identifier),
      });
      void queryClient.invalidateQueries({ queryKey: aiAgentKeys.personal() });
      void queryClient.invalidateQueries({ queryKey: aiAgentKeys.adminAll() });
    },
  });
}

export function useUpdateAdminAiAgentStatusMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { agentId: string; isActive: boolean }) =>
      aiAgentApi.updateAdminAiAgentStatus(params.agentId, {
        isActive: params.isActive,
      }),
    onSuccess: (updated) => {
      queryClient.setQueriesData<AdminAiAgentListResponse>(
        { queryKey: aiAgentKeys.adminAll() },
        (prev) =>
          prev
            ? {
                ...prev,
                items: prev.items.map((item) =>
                  item.id === updated.id ? updated : item,
                ),
              }
            : prev,
      );
      void queryClient.invalidateQueries({ queryKey: aiAgentKeys.adminAll() });
      void queryClient.invalidateQueries({ queryKey: aiAgentKeys.personal() });
      void queryClient.invalidateQueries({
        queryKey: aiAgentKeys.projectAll(),
      });
    },
  });
}
