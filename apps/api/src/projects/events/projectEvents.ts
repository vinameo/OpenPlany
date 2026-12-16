import type { ProjectRole } from '@repo/contracts';

export interface ProjectCreatedEvent {
  projectId: string;
  workspaceId: string;
  actorId: string;
  requestId?: string;
}

export interface ProjectUpdatedEvent {
  projectId: string;
  workspaceId: string;
  actorId: string;
  fields: readonly string[];
  requestId?: string;
}

export interface ProjectListTruncatedEvent {
  workspaceId: string;
  userId: string;
  requestId?: string;
  count: number;
}

export interface ProjectAccessDeniedEvent {
  projectId: string;
  workspaceId: string;
  userId: string;
  requestId?: string;
}

export interface ProjectLookupRateLimitedEvent {
  workspaceId: string;
  userId: string;
  agentUserId?: string;
  patId?: string;
  requestId?: string;
}

export interface ProjectDeletedEvent {
  projectId: string;
  workspaceId: string;
  actorId: string;
  requestId?: string;
}

export interface ProjectMembersListTruncatedEvent {
  projectId: string;
  total: number;
  source: 'assigned' | 'inherited';
  requestId?: string;
}

export interface ProjectMemberCandidatesSearchedEvent {
  projectId: string;
  workspaceId: string;
  actorId: string;
  mode: 'contains' | 'exact';
  resultCount: number;
  requestId?: string;
}

export interface ProjectMembersAddedEvent {
  projectId: string;
  workspaceId: string;
  actorId: string;
  actorRole: ProjectRole | null;
  count: number;
  reactivatedCount: number;
  roles: readonly ProjectRole[];
  requestId?: string;
}

export interface ProjectAddRoleForbiddenEvent {
  projectId: string;
  actorId: string;
  requestId?: string;
}

export interface ProjectMemberRoleChangedEvent {
  projectId: string;
  actorId: string;
  targetId: string;
  fromRole: ProjectRole;
  toRole: ProjectRole;
  requestId?: string;
}

export interface ProjectMemberRoleForbiddenEvent {
  projectId: string;
  actorId: string;
  targetId: string;
  requestId?: string;
}

export abstract class ProjectEvents {
  abstract created(event: ProjectCreatedEvent): Promise<void>;
  abstract updated(event: ProjectUpdatedEvent): Promise<void>;
  abstract deleted(event: ProjectDeletedEvent): Promise<void>;
  abstract listTruncated(event: ProjectListTruncatedEvent): Promise<void>;
  abstract accessDenied(event: ProjectAccessDeniedEvent): Promise<void>;
  abstract lookupRateLimited(
    event: ProjectLookupRateLimitedEvent,
  ): Promise<void>;
  abstract membersListTruncated(
    event: ProjectMembersListTruncatedEvent,
  ): Promise<void>;
  abstract memberCandidatesSearched(
    event: ProjectMemberCandidatesSearchedEvent,
  ): Promise<void>;
  abstract membersAdded(event: ProjectMembersAddedEvent): Promise<void>;
  abstract addRoleForbidden(event: ProjectAddRoleForbiddenEvent): Promise<void>;
  abstract roleChanged(event: ProjectMemberRoleChangedEvent): Promise<void>;
  abstract roleForbidden(event: ProjectMemberRoleForbiddenEvent): Promise<void>;
}
