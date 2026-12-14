import type { ProjectAccess } from '@repo/contracts';
import { IsNull, type EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { FakeProjectAccessResolver } from '../../../test/fakes/projectsFakes.js';
import { AgentProjectScope } from '../../aiAgents/entities/agentProjectScope.entity.js';
import { User } from '../../auth/entities/user.entity.js';
import { WorkspaceMember } from '../../workspaces/entities/workspaceMember.entity.js';
import { Project } from '../entities/project.entity.js';
import { ProjectMember } from '../entities/projectMember.entity.js';
import {
  lockProjectForActor,
  type LockProjectForActorOptions,
} from './lockProjectForActor.js';

describe('lockProjectForActor', () => {
  const defaultOptions: LockProjectForActorOptions = {
    workspaceId: 'ws-1',
    projectId: 'proj-1',
    actorId: 'user-1',
    projectLock: 'for_no_key_update',
  };

  function createMockManager(entities: {
    project?: Project | null;
    workspaceMember?: WorkspaceMember | null;
    projectMember?: ProjectMember | null;
    actor?: User | null;
  }) {
    const findOne = vi.fn().mockImplementation((entityClass: unknown) => {
      if (entityClass === Project)
        return Promise.resolve(entities.project ?? null);
      if (entityClass === WorkspaceMember)
        return Promise.resolve(entities.workspaceMember ?? null);
      if (entityClass === ProjectMember)
        return Promise.resolve(entities.projectMember ?? null);
      if (entityClass === User) return Promise.resolve(entities.actor ?? null);
      return Promise.resolve(null);
    });

    const manager = { findOne } as unknown as EntityManager;
    return { manager, findOne };
  }

  it('returns project_gone when project is not found or soft-deleted', async () => {
    const { manager, findOne } = createMockManager({ project: null });
    const resolver = new FakeProjectAccessResolver();

    const result = await lockProjectForActor(manager, resolver, defaultOptions);

    expect(result).toEqual({ kind: 'project_gone' });
    expect(findOne).toHaveBeenCalledWith(
      Project,
      expect.objectContaining({
        lock: { mode: 'for_no_key_update' },
      }),
    );
  });

  it('returns forbidden when workspace member is not found or inactive', async () => {
    const project = { id: 'proj-1', workspaceId: 'ws-1' } as Project;
    const { manager } = createMockManager({ project, workspaceMember: null });
    const resolver = new FakeProjectAccessResolver();

    const result = await lockProjectForActor(manager, resolver, defaultOptions);

    expect(result).toEqual({ kind: 'forbidden' });
  });

  it('returns actor_inactive when actor user row is missing or inactive/masked', async () => {
    const project = { id: 'proj-1', workspaceId: 'ws-1' } as Project;
    const workspaceMember = {
      workspaceId: 'ws-1',
      memberId: 'user-1',
      role: 'member',
      isActive: true,
    } as WorkspaceMember;

    const { manager } = createMockManager({
      project,
      workspaceMember,
      actor: null,
    });
    const resolver = new FakeProjectAccessResolver();

    const result = await lockProjectForActor(manager, resolver, defaultOptions);

    expect(result).toEqual({ kind: 'actor_inactive' });
  });

  it('returns forbidden when resolver.forMembership returns null', async () => {
    const project = { id: 'proj-1', workspaceId: 'ws-1' } as Project;
    const workspaceMember = {
      workspaceId: 'ws-1',
      memberId: 'user-1',
      role: 'member',
      isActive: true,
    } as WorkspaceMember;
    const projectMember = {
      workspaceId: 'ws-1',
      projectId: 'proj-1',
      memberId: 'user-1',
      role: 'viewer',
      isActive: true,
    } as ProjectMember;
    const actor = {
      id: 'user-1',
      isActive: true,
      maskedAt: null,
    } as User;

    const { manager } = createMockManager({
      project,
      workspaceMember,
      projectMember,
      actor,
    });
    const resolver = new FakeProjectAccessResolver();
    resolver.membershipAccess = null;

    const result = await lockProjectForActor(manager, resolver, defaultOptions);

    expect(result).toEqual({ kind: 'forbidden' });
    expect(resolver.lastMembership).toEqual({
      workspaceRole: 'member',
      assignedRole: 'viewer',
    });
  });

  it('returns ok with project and access when actor has membership and access', async () => {
    const project = { id: 'proj-1', workspaceId: 'ws-1' } as Project;
    const workspaceMember = {
      workspaceId: 'ws-1',
      memberId: 'user-1',
      role: 'member',
      isActive: true,
    } as WorkspaceMember;
    const projectMember = {
      workspaceId: 'ws-1',
      projectId: 'proj-1',
      memberId: 'user-1',
      role: 'contributor',
      isActive: true,
    } as ProjectMember;
    const actor = {
      id: 'user-1',
      isActive: true,
      maskedAt: null,
    } as User;

    const access: ProjectAccess = {
      role: 'contributor',
      permissions: ['project.workitems.create'],
    };

    const { manager } = createMockManager({
      project,
      workspaceMember,
      projectMember,
      actor,
    });
    const resolver = new FakeProjectAccessResolver();
    resolver.membershipAccess = access;

    const result = await lockProjectForActor(manager, resolver, defaultOptions);

    expect(result).toEqual({ kind: 'ok', project, access });
    expect(resolver.lastMembership).toEqual({
      workspaceRole: 'member',
      assignedRole: 'contributor',
    });
  });

  it('returns ok for workspace admin without direct project membership', async () => {
    const project = { id: 'proj-1', workspaceId: 'ws-1' } as Project;
    const workspaceMember = {
      workspaceId: 'ws-1',
      memberId: 'admin-1',
      role: 'admin',
      isActive: true,
    } as WorkspaceMember;
    const actor = {
      id: 'admin-1',
      isActive: true,
      maskedAt: null,
    } as User;

    const access: ProjectAccess = {
      role: 'admin',
      permissions: ['project.workitems.create'],
    };

    const { manager, findOne } = createMockManager({
      project,
      workspaceMember,
      projectMember: null, // No explicit project_members row
      actor,
    });
    const resolver = new FakeProjectAccessResolver();
    resolver.membershipAccess = access;

    const result = await lockProjectForActor(manager, resolver, {
      ...defaultOptions,
      actorId: 'admin-1',
      projectLock: 'pessimistic_write',
    });

    expect(result).toEqual({ kind: 'ok', project, access });
    expect(resolver.lastMembership).toEqual({
      workspaceRole: 'admin',
      assignedRole: null,
    });
    expect(findOne).toHaveBeenCalledWith(
      Project,
      expect.objectContaining({
        lock: { mode: 'pessimistic_write' },
      }),
    );
  });

  it('TC21: locks agent User and AgentProjectScope and passes agentScopedRole when agentUserId is set', async () => {
    const project = { id: 'proj-1', workspaceId: 'ws-1' } as Project;
    const workspaceMember = {
      workspaceId: 'ws-1',
      memberId: 'user-1',
      role: 'member',
      isActive: true,
    } as WorkspaceMember;
    const projectMember = {
      workspaceId: 'ws-1',
      projectId: 'proj-1',
      memberId: 'user-1',
      role: 'contributor',
      isActive: true,
    } as ProjectMember;
    const owner = {
      id: 'user-1',
      isActive: true,
      isBot: false,
      maskedAt: null,
    } as User;
    const agent = {
      id: 'agent-1',
      ownerUserId: 'user-1',
      isActive: true,
      isBot: true,
      maskedAt: null,
    } as User;
    const scope = {
      id: 'scope-1',
      workspaceId: 'ws-1',
      projectId: 'proj-1',
      agentUserId: 'agent-1',
      ownerUserId: 'user-1',
      scopedRole: 'commenter',
      isEnabled: true,
      blockedAt: null,
    } as AgentProjectScope;

    const findOne = vi
      .fn()
      .mockImplementation(
        (entityClass: unknown, opts?: { where?: { id?: string } }) => {
          if (entityClass === Project) return Promise.resolve(project);
          if (entityClass === WorkspaceMember)
            return Promise.resolve(workspaceMember);
          if (entityClass === ProjectMember)
            return Promise.resolve(projectMember);
          if (entityClass === User) {
            return Promise.resolve(
              opts?.where?.id === 'agent-1' ? agent : owner,
            );
          }
          if (entityClass === AgentProjectScope) return Promise.resolve(scope);
          return Promise.resolve(null);
        },
      );

    const manager = { findOne } as unknown as EntityManager;
    const resolver = new FakeProjectAccessResolver();
    const clampedAccess: ProjectAccess = {
      role: 'commenter',
      permissions: ['project.comments.create'],
    };
    resolver.membershipAccess = clampedAccess;

    const result = await lockProjectForActor(manager, resolver, {
      ...defaultOptions,
      agentUserId: 'agent-1',
    });

    expect(result).toEqual({ kind: 'ok', project, access: clampedAccess });
    expect(resolver.lastMembership).toEqual({
      workspaceRole: 'member',
      assignedRole: 'contributor',
      agentScopedRole: 'commenter',
    });
    expect(findOne).toHaveBeenCalledWith(User, {
      where: {
        isActive: true,
        maskedAt: IsNull(),
        id: 'agent-1',
        ownerUserId: 'user-1',
        isBot: true,
      },
      lock: { mode: 'pessimistic_read' },
    });
    expect(findOne).toHaveBeenCalledWith(AgentProjectScope, {
      where: {
        workspaceId: 'ws-1',
        projectId: 'proj-1',
        agentUserId: 'agent-1',
        ownerUserId: 'user-1',
        isEnabled: true,
        blockedAt: IsNull(),
      },
      lock: { mode: 'pessimistic_read' },
    });
  });

  it('TC21: returns actor_inactive when agent User is inactive and forbidden when AgentProjectScope is missing/blocked', async () => {
    const project = { id: 'proj-1', workspaceId: 'ws-1' } as Project;
    const workspaceMember = {
      workspaceId: 'ws-1',
      memberId: 'user-1',
      role: 'member',
      isActive: true,
    } as WorkspaceMember;
    const owner = {
      id: 'user-1',
      isActive: true,
      isBot: false,
      maskedAt: null,
    } as User;

    let agentRow: User | null = null;
    let scopeRow: AgentProjectScope | null = null;

    const findOne = vi
      .fn()
      .mockImplementation(
        (entityClass: unknown, opts?: { where?: { id?: string } }) => {
          if (entityClass === Project) return Promise.resolve(project);
          if (entityClass === WorkspaceMember)
            return Promise.resolve(workspaceMember);
          if (entityClass === ProjectMember) return Promise.resolve(null);
          if (entityClass === User) {
            return Promise.resolve(
              opts?.where?.id === 'agent-1' ? agentRow : owner,
            );
          }
          if (entityClass === AgentProjectScope)
            return Promise.resolve(scopeRow);
          return Promise.resolve(null);
        },
      );

    const manager = { findOne } as unknown as EntityManager;
    const resolver = new FakeProjectAccessResolver();

    expect(
      await lockProjectForActor(manager, resolver, {
        ...defaultOptions,
        agentUserId: 'agent-1',
      }),
    ).toEqual({ kind: 'actor_inactive' });

    agentRow = {
      id: 'agent-1',
      ownerUserId: 'user-1',
      isActive: true,
      isBot: true,
      maskedAt: null,
    } as User;
    scopeRow = null;

    expect(
      await lockProjectForActor(manager, resolver, {
        ...defaultOptions,
        agentUserId: 'agent-1',
      }),
    ).toEqual({ kind: 'forbidden' });
  });
});
