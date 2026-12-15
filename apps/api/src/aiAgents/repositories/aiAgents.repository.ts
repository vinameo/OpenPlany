import type {
  AgentProjectScopeItemResponse,
  MyAiAgentResponse,
  ProjectAiAgentItemResponse,
  ProjectAiAgentListResponse,
  ProjectRole,
  WorkspaceRole,
} from '@repo/contracts';
import type { ProjectAccessResolver } from '../../projects/access/projectAccessResolver.js';

export type CreateOwnedAiAgentOutcome =
  | { kind: 'created'; agent: MyAiAgentResponse }
  | { kind: 'owner_inactive' }
  | { kind: 'owner_is_bot' }
  | { kind: 'quota_exceeded' }
  | { kind: 'handle_taken' };

export type UpdateOwnedAiAgentOutcome =
  | { kind: 'updated'; agent: MyAiAgentResponse }
  | { kind: 'owner_inactive' }
  | { kind: 'owner_is_bot' }
  | { kind: 'not_found' }
  | { kind: 'admin_deactivated' };

export type ListOwnedAiAgentsOutcome =
  | { kind: 'ok'; items: MyAiAgentResponse[] }
  | { kind: 'owner_inactive' }
  | { kind: 'owner_is_bot' };

export interface OwnerWorkspaceMembershipRow {
  workspaceId: string;
  workspaceSlug: string;
  workspaceName: string;
  workspaceRole: WorkspaceRole;
}

export interface StoredAgentScopeRow {
  projectId: string;
  scopedRole: ProjectRole;
  isEnabled: boolean;
  blockedAt: Date | null;
}

export type LoadOwnedAgentScopeContextOutcome =
  | {
      kind: 'ok';
      workspaces: OwnerWorkspaceMembershipRow[];
      scopesByProjectId: ReadonlyMap<string, StoredAgentScopeRow>;
    }
  | { kind: 'owner_inactive' }
  | { kind: 'owner_is_bot' }
  | { kind: 'agent_not_found' };

export type UpsertOwnedAgentProjectScopeOutcome =
  | { kind: 'ok'; item: AgentProjectScopeItemResponse }
  | { kind: 'owner_inactive' }
  | { kind: 'owner_is_bot' }
  | { kind: 'agent_not_found' }
  | { kind: 'project_not_found' }
  | { kind: 'project_forbidden' }
  | { kind: 'blocked_by_admin' }
  | { kind: 'exceeds_owner_role'; ownerEffectiveRole: ProjectRole };

export type DisableOwnedAgentProjectScopeOutcome =
  | { kind: 'ok'; item: AgentProjectScopeItemResponse }
  | { kind: 'owner_inactive' }
  | { kind: 'owner_is_bot' }
  | { kind: 'agent_not_found' }
  | { kind: 'project_not_found' }
  | { kind: 'project_forbidden' };

export type SetProjectAiAgentBlockedOutcome =
  | { kind: 'ok'; item: ProjectAiAgentItemResponse }
  | { kind: 'actor_inactive' }
  | { kind: 'project_not_found' }
  | { kind: 'project_forbidden' }
  | { kind: 'agent_not_found' };

export abstract class AiAgentsRepository {
  abstract listOwnedAgents(
    ownerUserId: string,
    now: Date,
  ): Promise<ListOwnedAiAgentsOutcome>;

  abstract createOwnedAgent(params: {
    ownerUserId: string;
    handle: string;
    displayName: string;
    now: Date;
  }): Promise<CreateOwnedAiAgentOutcome>;

  abstract updateOwnedAgent(params: {
    ownerUserId: string;
    agentId: string;
    displayName?: string;
    isActive?: boolean;
    now: Date;
  }): Promise<UpdateOwnedAiAgentOutcome>;

  abstract loadOwnedAgentScopeContext(params: {
    ownerUserId: string;
    agentId: string;
  }): Promise<LoadOwnedAgentScopeContextOutcome>;

  abstract upsertOwnedAgentProjectScope(params: {
    ownerUserId: string;
    agentId: string;
    projectId: string;
    scopedRole: ProjectRole;
    resolver: ProjectAccessResolver;
    now: Date;
  }): Promise<UpsertOwnedAgentProjectScopeOutcome>;

  abstract disableOwnedAgentProjectScope(params: {
    ownerUserId: string;
    agentId: string;
    projectId: string;
    resolver: ProjectAccessResolver;
    now: Date;
  }): Promise<DisableOwnedAgentProjectScopeOutcome>;

  abstract listProjectAiAgents(params: {
    workspaceId: string;
    projectId: string;
    includeOwnerEmail: boolean;
    now: Date;
  }): Promise<ProjectAiAgentListResponse>;

  abstract setProjectAiAgentBlocked(params: {
    workspaceId: string;
    projectId: string;
    actorId: string;
    agentId: string;
    blocked: boolean;
    includeOwnerEmail: boolean;
    resolver: ProjectAccessResolver;
    now: Date;
  }): Promise<SetProjectAiAgentBlockedOutcome>;
}
