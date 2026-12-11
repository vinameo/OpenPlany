import { HttpStatus } from '@nestjs/common';
import type { MyAiAgentResponse } from '@repo/contracts';
import type { Clock } from '../auth/clock.js';
import { ApiException } from '../common/apiException.js';
import { AiAgentsService } from './aiAgents.service.js';
import {
  assertValidCreateAiAgentHandle,
  CreateAiAgentDto,
} from './dto/createAiAgent.dto.js';
import { UpdateAiAgentDto } from './dto/updateAiAgent.dto.js';
import {
  AiAgentsRepository,
  type CreateOwnedAiAgentOutcome,
  type ListOwnedAiAgentsOutcome,
  type UpdateOwnedAiAgentOutcome,
} from './repositories/aiAgents.repository.js';

class StubAiAgentsRepository extends AiAgentsRepository {
  listResult: ListOwnedAiAgentsOutcome = { kind: 'ok', items: [] };
  createResult: CreateOwnedAiAgentOutcome = { kind: 'quota_exceeded' };
  updateResult: UpdateOwnedAiAgentOutcome = { kind: 'not_found' };
  lastCreateParams?: {
    ownerUserId: string;
    handle: string;
    displayName: string;
    now: Date;
  };
  lastUpdateParams?: {
    ownerUserId: string;
    agentId: string;
    displayName?: string;
    isActive?: boolean;
    now: Date;
  };

  async listOwnedAgents(): Promise<ListOwnedAiAgentsOutcome> {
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

  async updateOwnedAgent(params: {
    ownerUserId: string;
    agentId: string;
    displayName?: string;
    isActive?: boolean;
    now: Date;
  }): Promise<UpdateOwnedAiAgentOutcome> {
    this.lastUpdateParams = params;
    return this.updateResult;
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
    enabledProjectCount: 0,
    createdAt: fixedNow.toISOString(),
    updatedAt: fixedNow.toISOString(),
  };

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
    const repo = new StubAiAgentsRepository();
    const service = new AiAgentsService(repo, clock);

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
    const repo = new StubAiAgentsRepository();
    const service = new AiAgentsService(repo, clock);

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
    const repo = new StubAiAgentsRepository();
    repo.listResult = { kind: 'ok', items: [sampleAgent] };
    const service = new AiAgentsService(repo, clock);

    const listed = await service.listMine('owner-1');
    expect(listed).toEqual({
      items: [sampleAgent],
      maxQuota: 20,
    });
  });
});
