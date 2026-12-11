import {
  PROJECT_LIST_MAX,
  type ProjectAccess,
  type ProjectRole,
  type WorkspaceRole,
} from '@repo/contracts';
import type { EntityManager } from 'typeorm';
import {
  ProjectAccessResolver,
  type AccessibleProject,
  type AccessibleProjectList,
  type ProjectLookup,
  type ProjectViewer,
  type ResolvedMembershipInput,
} from '../../src/projects/access/projectAccessResolver.js';
import type {
  ProjectMemberRow,
  ProjectMembersPreview,
  ProjectRow,
} from '../../src/projects/dto/projectResponse.js';
import {
  ProjectEvents,
  type ProjectAccessDeniedEvent,
  type ProjectCreatedEvent,
  type ProjectDeletedEvent,
  type ProjectListTruncatedEvent,
  type ProjectLookupRateLimitedEvent,
  type ProjectMemberCandidatesSearchedEvent,
  type ProjectMemberRoleChangedEvent,
  type ProjectMemberRoleForbiddenEvent,
  type ProjectMembersAddedEvent,
  type ProjectAddRoleForbiddenEvent,
  type ProjectMembersListTruncatedEvent,
  type ProjectUpdatedEvent,
} from '../../src/projects/events/projectEvents.js';
import {
  ProjectsRepository,
  type CreateProjectInput,
  type CreateProjectResult,
  type MembersOfOpts,
  type SoftDeleteProjectInput,
  type UpdateProjectInput,
} from '../../src/projects/repositories/projects.repository.js';

export class FakeProjectAccessResolver extends ProjectAccessResolver {
  /** Accessible projects; forWorkspace returns the first PROJECT_LIST_MAX. */
  public rows: AccessibleProject[] = [];
  /** Overrides the total (defaults to rows.length) to simulate a cut list. */
  public total?: number;
  /** What forProject returns. */
  public project: AccessibleProject | null = null;
  public lastInput?: ProjectViewer;

  async forWorkspace(viewer: ProjectViewer): Promise<AccessibleProjectList> {
    this.lastInput = viewer;
    return {
      projects: this.rows.slice(0, PROJECT_LIST_MAX),
      total: this.total ?? this.rows.length,
    };
  }

  async forProject(
    viewer: ProjectViewer & { projectId: string },
  ): Promise<AccessibleProject | null> {
    this.lastInput = viewer;
    return this.project;
  }

  /** What forIdentifier returns. */
  public lookup: ProjectLookup = { kind: 'not_found' };
  public lastLookupInput?: ProjectViewer & { identifier: string };

  async forIdentifier(
    viewer: ProjectViewer & { identifier: string },
  ): Promise<ProjectLookup> {
    this.lastLookupInput = viewer;
    return this.lookup;
  }

  /** What forMembership returns. */
  public membershipAccess: ProjectAccess | null = null;
  public lastMembership?: ResolvedMembershipInput;

  async forMembership(
    _manager: EntityManager,
    membership: ResolvedMembershipInput,
  ): Promise<ProjectAccess | null> {
    this.lastMembership = membership;
    return this.membershipAccess;
  }

  /** What filterAccessible returns. When undefined, filters rows by id. */
  public accessibleProjectIds?: Set<string>;
  public lastFilterAccessibleInput?: {
    viewer: ProjectViewer;
    projectIds: readonly string[];
  };

  async filterAccessible(
    viewer: ProjectViewer,
    projectIds: readonly string[],
  ): Promise<Set<string>> {
    this.lastFilterAccessibleInput = { viewer, projectIds };
    if (this.accessibleProjectIds !== undefined) {
      return this.accessibleProjectIds;
    }
    const accessibleInRows = new Set(this.rows.map((r) => r.project.id));
    return new Set(projectIds.filter((id) => accessibleInRows.has(id)));
  }
}

export class FakeProjectsRepository extends ProjectsRepository {
  public membersByProjectId = new Map<string, ProjectMemberRow[]>();
  public createdProjects: CreateProjectInput[] = [];
  public updatedProjects: UpdateProjectInput[] = [];
  public updateResult: ProjectRow | null = null;
  public updateError?: Error;
  public lastMembersOfQuery?: {
    projectIds: readonly string[];
    opts: MembersOfOpts;
  };

  async membersOf(
    projectIds: readonly string[],
    opts: MembersOfOpts,
  ): Promise<Map<string, ProjectMembersPreview>> {
    this.lastMembersOfQuery = { projectIds, opts };
    const res = new Map<string, ProjectMembersPreview>();
    for (const id of projectIds) {
      const list = this.membersByProjectId.get(id) ?? [];
      if (list.length === 0) continue;
      res.set(id, {
        total: list.length,
        members: list.slice(0, opts.limitPerProject).map((m) => {
          const { email, ...rest } = m;
          return opts.includeEmail && email !== undefined
            ? { ...rest, email }
            : rest;
        }),
      });
    }
    return res;
  }

  /** The creator's workspace role as the create transaction reads it; null: membership gone. */
  public creatorWorkspaceRole: WorkspaceRole | null = 'admin';
  public createdCreatorRoles: (ProjectRole | null)[] = [];

  async create(input: CreateProjectInput): Promise<CreateProjectResult> {
    this.createdProjects.push(input);
    if (this.creatorWorkspaceRole === null) return { status: 'creator_gone' };
    this.createdCreatorRoles.push(
      input.creatorRoleFor(this.creatorWorkspaceRole),
    );
    return {
      status: 'created',
      projectId: 'project-new-id',
      creatorWorkspaceRole: this.creatorWorkspaceRole,
    };
  }

  async update(input: UpdateProjectInput): Promise<ProjectRow | null> {
    this.updatedProjects.push(input);
    if (this.updateError) {
      throw this.updateError;
    }
    return this.updateResult;
  }

  public softDeleteResult = true;
  public softDeletedProjects: SoftDeleteProjectInput[] = [];

  async softDelete(input: SoftDeleteProjectInput): Promise<boolean> {
    this.softDeletedProjects.push(input);
    return this.softDeleteResult;
  }
}

export class FakeProjectEvents extends ProjectEvents {
  public createdEvents: ProjectCreatedEvent[] = [];
  public updatedEvents: ProjectUpdatedEvent[] = [];
  public deletedEvents: ProjectDeletedEvent[] = [];
  public truncatedEvents: ProjectListTruncatedEvent[] = [];
  public accessDeniedEvents: ProjectAccessDeniedEvent[] = [];
  public rateLimitedEvents: ProjectLookupRateLimitedEvent[] = [];
  public membersListTruncatedEvents: ProjectMembersListTruncatedEvent[] = [];
  public candidateSearchedEvents: ProjectMemberCandidatesSearchedEvent[] = [];
  public membersAddedEvents: ProjectMembersAddedEvent[] = [];
  public addRoleForbiddenEvents: ProjectAddRoleForbiddenEvent[] = [];
  public roleChangedEvents: ProjectMemberRoleChangedEvent[] = [];
  public roleForbiddenEvents: ProjectMemberRoleForbiddenEvent[] = [];

  async created(event: ProjectCreatedEvent): Promise<void> {
    this.createdEvents.push(event);
  }

  async updated(event: ProjectUpdatedEvent): Promise<void> {
    this.updatedEvents.push(event);
  }

  async deleted(event: ProjectDeletedEvent): Promise<void> {
    this.deletedEvents.push(event);
  }

  async listTruncated(event: ProjectListTruncatedEvent): Promise<void> {
    this.truncatedEvents.push(event);
  }

  async accessDenied(event: ProjectAccessDeniedEvent): Promise<void> {
    this.accessDeniedEvents.push(event);
  }

  async lookupRateLimited(event: ProjectLookupRateLimitedEvent): Promise<void> {
    this.rateLimitedEvents.push(event);
  }

  async membersListTruncated(
    event: ProjectMembersListTruncatedEvent,
  ): Promise<void> {
    this.membersListTruncatedEvents.push(event);
  }

  async memberCandidatesSearched(
    event: ProjectMemberCandidatesSearchedEvent,
  ): Promise<void> {
    this.candidateSearchedEvents.push(event);
  }

  async membersAdded(event: ProjectMembersAddedEvent): Promise<void> {
    this.membersAddedEvents.push(event);
  }

  async addRoleForbidden(event: ProjectAddRoleForbiddenEvent): Promise<void> {
    this.addRoleForbiddenEvents.push(event);
  }

  async roleChanged(event: ProjectMemberRoleChangedEvent): Promise<void> {
    this.roleChangedEvents.push(event);
  }

  async roleForbidden(event: ProjectMemberRoleForbiddenEvent): Promise<void> {
    this.roleForbiddenEvents.push(event);
  }
}
