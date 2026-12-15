import { HttpStatus } from '@nestjs/common';
import type { MyAiAgentResponse, ProjectRole } from '@repo/contracts';
import { FakeProjectAccessResolver } from '../../test/fakes/projectsFakes.js';
import type { Clock } from '../auth/clock.js';
import { ApiException } from '../common/apiException.js';
import type { ProjectAccessResolver } from '../projects/access/projectAccessResolver.js';
import { AiAgentsService } from './aiAgents.service.js';
import {
  assertValidCreateAiAgentHandle,
  CreateAiAgentDto,
} from './dto/createAiAgent.dto.js';
import { UpdateAiAgentDto } from './dto/updateAiAgent.dto.js';
import { UpsertAgentProjectScopeDto } from './dto/upsertAgentProjectScope.dto.js';
import {
  AiAgentsRepository,
  type CreateOwnedAiAgentOutcome,
  type DisableOwnedAgentProjectScopeOutcome,
  type ListOwnedAiAgentsOutcome,
  type LoadOwnedAgentScopeContextOutcome,
  type SetProjectAiAgentBlockedOutcome,
  type UpdateOwnedAiAgentOutcome,
  type UpsertOwnedAgentProjectScopeOutcome,
} from './repositories/aiAgents.repository.js';

class StubAiAgentsRepository extends AiAgentsRepository {
  listResult: ListOwnedAiAgentsOutcome = { kind: 'ok', items: [] };
  createResult: CreateOwnedAiAgentOutcome = { kind: 'quota_exceeded' };
  updateResult: UpdateOwnedAiAgentOutcome = { kind: 'not_found' };
  scopeCtxResult: LoadOwnedAgentScopeContextOutcome = {
    kind: 'agent_not_found',
  };
  upsertScopeResult: UpsertOwnedAgentProjectScopeOutcome = {
    kind: 'agent_not_found',
  };
  disableScopeResult: DisableOwnedAgentProjectScopeOutcome = {
    kind: 'agent_not_found',
  };

  lastCreateParams?: {
    ownerUserId: string;
    handle: string;
    displayName: string;
    now: Date;
  };

  async listOwnedAgents(
    _ownerUserId: string,
    _now: Date,
  ): Promise<ListOwnedAiAgentsOutcome> {
    return this.listResult;
  }

  async createOwnedAgent(params: {
    ownerUserId: string;
    handle: string;
    displayName: string;
    now: Date;
  }): Promise<CreateOwnedAiAgentOutcome> {
    this.lastCreateParams = params;
    return this.createResult;
  }

  async updateOwnedAgent(): Promise<UpdateOwnedAiAgentOutcome> {
    return this.updateResult;
  }

  async loadOwnedAgentScopeContext(): Promise<LoadOwnedAgentScopeContextOutcome> {
    return this.scopeCtxResult;
  }

  async upsertOwnedAgentProjectScope(_params: {
    ownerUserId: string;
    agentId: string;
    projectId: string;
    scopedRole: ProjectRole;
    resolver: ProjectAccessResolver;
    now: Date;
  }): Promise<UpsertOwnedAgentProjectScopeOutcome> {
    return this.upsertScopeResult;
  }

  async disableOwnedAgentProjectScope(): Promise<DisableOwnedAgentProjectScopeOutcome> {
    return this.disableScopeResult;
  }

  async listProjectAiAgents() {
    return { items: [], total: 0 };
  }

  async setProjectAiAgentBlocked(): Promise<SetProjectAiAgentBlockedOutcome> {
    return { kind: 'agent_not_found' };
  }
}

describe('AiAgentsService & CreateAiAgentDto handle boundaries', () => {
  const fixedNow = new Date('2026-12-10T10:00:00.000Z');
  const clock: Clock = { now: () => fixedNow, sleep: async () => {} };

  const sampleAgent: MyAiAgentResponse = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    handle: 'binh.coder-1',
    displayName: 'Binh Coder 1',
    isActive: true,
    deactivatedByAdmin: false,
    enabledProjectCount: 0,
    activeTokenCount: 0,
    lastSeenAt: null,
    loopAlert: null,
    createdAt: fixedNow.toISOString(),
    updatedAt: fixedNow.toISOString(),
  };

  function buildService() {
    const repo = new StubAiAgentsRepository();
    const resolver = new FakeProjectAccessResolver();
    const service = new AiAgentsService(repo, resolver, clock);
    return { repo, resolver, service };
  }

  it('TC01–TC04: assertValidCreateAiAgentHandle enforces 4..64 dot-separated boundaries with AGENT_HANDLE_INVALID', () => {
    expect(assertValidCreateAiAgentHandle('  A.B1  ')).toBe('a.b1');
    const max64 = `a${'b'.repeat(30)}.${'c'.repeat(31)}1`;
    expect(max64.length).toBe(64);
    expect(assertValidCreateAiAgentHandle(max64)).toBe(max64);

    for (const bad of [
      'a.b',
      `a${'b'.repeat(30)}.${'c'.repeat(32)}1`,
      'binhcoder',
      'binh..coder',
      'binh.coder-',
    ]) {
      try {
        assertValidCreateAiAgentHandle(bad);
        expect.unreachable(`Expected "${bad}" to throw AGENT_HANDLE_INVALID`);
      } catch (err) {
        expect(err).toBeInstanceOf(ApiException);
        const apiErr = err as ApiException;
        expect(apiErr.getStatus()).toBe(HttpStatus.BAD_REQUEST);
        expect(apiErr.code).toBe('AGENT_HANDLE_INVALID');
      }
    }
  });

  it('creates an owned AI agent with normalized handle and maps repository outcomes to spec error codes', async () => {
    const { repo, service } = buildService();

    repo.createResult = { kind: 'created', agent: sampleAgent };
    const dto = Object.assign(new CreateAiAgentDto(), {
      handle: '  Binh.Coder-1 ',
      displayName: 'Binh Coder 1',
    });
    const created = await service.createMine('owner-1', dto, 'req-1');
    expect(created).toEqual(sampleAgent);
    expect(repo.lastCreateParams?.handle).toBe('binh.coder-1');

    repo.createResult = { kind: 'quota_exceeded' };
    await expect(
      service.createMine('owner-1', dto, 'req-2'),
    ).rejects.toMatchObject({
      code: 'AGENT_QUOTA_EXCEEDED',
    });

    repo.createResult = { kind: 'handle_taken' };
    await expect(
      service.createMine('owner-1', dto, 'req-3'),
    ).rejects.toMatchObject({
      code: 'AGENT_HANDLE_TAKEN',
    });

    repo.createResult = { kind: 'owner_is_bot' };
    await expect(
      service.createMine('bot-1', dto, 'req-4'),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('updates owned agent displayName/isActive, rejects empty PATCH, and returns 404 AGENT_NOT_FOUND for unknown/unowned agents', async () => {
    const { repo, service } = buildService();

    await expect(
      service.updateMine('owner-1', sampleAgent.id, new UpdateAiAgentDto()),
    ).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });

    repo.updateResult = { kind: 'not_found' };
    await expect(
      service.updateMine(
        'owner-2',
        sampleAgent.id,
        Object.assign(new UpdateAiAgentDto(), { isActive: false }),
      ),
    ).rejects.toMatchObject({
      code: 'AGENT_NOT_FOUND',
    });

    // Change 0005: an Instance admin hold refuses the owner's reactivation
    repo.updateResult = { kind: 'admin_deactivated' };
    const heldErr = await service
      .updateMine(
        'owner-1',
        sampleAgent.id,
        Object.assign(new UpdateAiAgentDto(), {
          displayName: 'New name',
          isActive: true,
        }),
      )
      .catch((err: unknown) => err);
    expect(heldErr).toBeInstanceOf(ApiException);
    expect((heldErr as ApiException).getStatus()).toBe(HttpStatus.FORBIDDEN);
    expect((heldErr as ApiException).code).toBe('AGENT_DEACTIVATED_BY_ADMIN');

    repo.updateResult = {
      kind: 'updated',
      agent: { ...sampleAgent, displayName: 'Binh Reviewer', isActive: false },
    };
    const updated = await service.updateMine(
      'owner-1',
      sampleAgent.id,
      Object.assign(new UpdateAiAgentDto(), {
        displayName: 'Binh Reviewer',
        isActive: false,
      }),
    );
    expect(updated.displayName).toBe('Binh Reviewer');
    expect(updated.isActive).toBe(false);
  });

  it('lists owned agents along with MAX_AI_AGENTS_PER_OWNER = 20', async () => {
    const { repo, service } = buildService();
    repo.listResult = { kind: 'ok', items: [sampleAgent] };

    const listed = await service.listMine('owner-1');
    expect(listed).toEqual({
      items: [sampleAgent],
      maxQuota: 20,
    });
  });

  it('TC18–TC20: maps project-scope ceiling, admin block, and clamping rules in AiAgentsService', async () => {
    const { repo, resolver, service } = buildService();

    repo.upsertScopeResult = {
      kind: 'exceeds_owner_role',
      ownerEffectiveRole: 'commenter',
    };
    await expect(
      service.upsertProjectScope(
        'owner-1',
        sampleAgent.id,
        'proj-1',
        Object.assign(new UpsertAgentProjectScopeDto(), {
          scopedRole: 'contributor' as const,
        }),
      ),
    ).rejects.toMatchObject({
      code: 'AGENT_SCOPE_EXCEEDS_OWNER_ROLE',
    });

    repo.upsertScopeResult = { kind: 'blocked_by_admin' };
    await expect(
      service.upsertProjectScope(
        'owner-1',
        sampleAgent.id,
        'proj-1',
        Object.assign(new UpsertAgentProjectScopeDto(), {
          scopedRole: 'viewer' as const,
        }),
      ),
    ).rejects.toMatchObject({
      code: 'AGENT_BLOCKED_BY_PROJECT_ADMIN',
    });

    resolver.rows = [
      {
        project: {
          id: 'proj-1',
          name: 'Operations',
          identifier: 'OPS',
          description: '',
          iconName: 'square-check',
          iconColor: '#868E96',
          coverKey: 'cover-01',
          timezone: null,
          createdAt: fixedNow,
          updatedAt: fixedNow,
        },
        access: {
          role: 'viewer',
          permissions: ['project.workitems.view'],
        },
      },
    ];
    repo.scopeCtxResult = {
      kind: 'ok',
      workspaces: [
        {
          workspaceId: 'ws-1',
          workspaceSlug: 'acme',
          workspaceName: 'Acme',
          workspaceRole: 'member',
        },
      ],
      scopesByProjectId: new Map([
        [
          'proj-1',
          {
            projectId: 'proj-1',
            scopedRole: 'contributor',
            isEnabled: true,
            blockedAt: null,
          },
        ],
      ]),
    };

    const scopes = await service.listProjectScopes('owner-1', sampleAgent.id);
    expect(scopes.items).toEqual([
      {
        projectId: 'proj-1',
        projectIdentifier: 'OPS',
        projectName: 'Operations',
        workspaceId: 'ws-1',
        workspaceSlug: 'acme',
        workspaceName: 'Acme',
        ownerEffectiveRole: 'viewer',
        isEnabled: true,
        scopedRole: 'contributor',
        effectiveRole: 'viewer',
        blockedAt: null,
      },
    ]);
  });
});
