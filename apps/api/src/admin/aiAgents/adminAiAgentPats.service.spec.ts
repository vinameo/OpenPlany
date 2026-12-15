import { HttpStatus } from '@nestjs/common';
import {
  PAT_ADMIN_SEARCH_PREFIX_MIN,
  type AdminAgentPatItemResponse,
} from '@repo/contracts';
import type { Clock } from '../../auth/clock.js';
import { ApiException, type ApiErrorCode } from '../../common/apiException.js';
import { AdminAiAgentPatsService } from './adminAiAgentPats.service.js';
import { AdminAgentPatSearchQueryDto } from './dto/adminAgentPatSearchQuery.dto.js';
import {
  AdminAiAgentPatsRepository,
  type RevokeAdminAgentPatOutcome,
} from './repositories/adminAiAgentPats.repository.js';

const fixedNow = new Date('2026-12-10T10:00:00.000Z');

const sampleItem: AdminAgentPatItemResponse = {
  id: '44444444-4444-4444-8444-444444444444',
  name: 'Leaked workstation key',
  tokenPrefix: 'op_pat_7f_12345',
  handle: 'binh.coder-1',
  owner: {
    id: '55555555-5555-4555-8555-555555555555',
    displayName: 'Binh Tran',
    email: 'binh.tran@openplany.dev',
    avatarUrl: null,
    isActive: true,
  },
  expiresAt: '2027-03-10T10:00:00.000Z',
  lastUsedAt: '2026-12-09T10:00:00.000Z',
  lastUsedIp: '203.0.113.7',
  revokedAt: null,
  revokeReason: null,
  createdAt: '2026-12-10T10:00:00.000Z',
};

class StubRepository extends AdminAiAgentPatsRepository {
  searchCalls = 0;
  lastPrefix?: string;
  searchResult: AdminAgentPatItemResponse[] = [sampleItem];

  revokeCalls = 0;
  lastRevokeParams?: Parameters<AdminAiAgentPatsRepository['revokeByAdmin']>[0];
  revokeResult: RevokeAdminAgentPatOutcome = {
    kind: 'ok',
    pat: {
      ...sampleItem,
      revokedAt: fixedNow.toISOString(),
      revokeReason: 'admin_emergency',
    },
  };

  async searchByPrefix(prefix: string): Promise<AdminAgentPatItemResponse[]> {
    this.searchCalls += 1;
    this.lastPrefix = prefix;
    return this.searchResult;
  }

  async revokeByAdmin(
    params: Parameters<AdminAiAgentPatsRepository['revokeByAdmin']>[0],
  ): Promise<RevokeAdminAgentPatOutcome> {
    this.revokeCalls += 1;
    this.lastRevokeParams = params;
    return this.revokeResult;
  }
}

function makeQuery(prefix: string): AdminAgentPatSearchQueryDto {
  const query = new AdminAgentPatSearchQueryDto();
  query.prefix = prefix;
  return query;
}

async function expectApiError(
  promise: Promise<unknown>,
  status: HttpStatus,
  code: ApiErrorCode,
): Promise<void> {
  try {
    await promise;
    expect.unreachable(`Expected an ApiException with ${code}`);
  } catch (err) {
    expect(err).toBeInstanceOf(ApiException);
    const apiErr = err as ApiException;
    expect(apiErr.getStatus()).toBe(status);
    expect(apiErr.code).toBe(code);
  }
}

describe('AdminAiAgentPatsService (T03)', () => {
  const clock: Clock = { now: () => fixedNow, sleep: async () => {} };

  it('TC14: a well-formed 10..15-char prefix reaches the repository verbatim and returns its items', async () => {
    const repo = new StubRepository();
    const service = new AdminAiAgentPatsService(repo, clock);

    const response = await service.search(makeQuery('op_pat_7f_'));
    expect(response).toEqual({ items: [sampleItem] });
    expect(repo.searchCalls).toBe(1);
    expect(repo.lastPrefix).toBe('op_pat_7f_');

    // The 15-char full-prefix branch takes the same path.
    await service.search(makeQuery('op_pat_7f_12345'));
    expect(repo.searchCalls).toBe(2);
    expect(repo.lastPrefix).toBe('op_pat_7f_12345');
  });

  it('TC15: short or malformed prefixes answer 400 PAT_PREFIX_QUERY_TOO_SHORT before the repository is touched', async () => {
    const repo = new StubRepository();
    const service = new AdminAiAgentPatsService(repo, clock);

    // 9 chars, 16 chars, wrong characters, wrong literal — all malformed.
    for (const prefix of [
      'op_pat_12',
      'op_pat_123456789',
      'op_pat_7$',
      'not-a-prefix',
      'op_pat__%',
    ]) {
      await expectApiError(
        service.search(makeQuery(prefix)),
        HttpStatus.BAD_REQUEST,
        'PAT_PREFIX_QUERY_TOO_SHORT',
      );
    }
    expect(repo.searchCalls).toBe(0);

    // The message names the minimum so the admin search UI can echo it.
    try {
      await service.search(makeQuery('op_pat_12'));
      expect.unreachable('Expected PAT_PREFIX_QUERY_TOO_SHORT');
    } catch (err) {
      const apiErr = err as ApiException;
      expect(apiErr.messageRef.key).toBe('agentPat:errors.prefixQueryTooShort');
      expect(apiErr.messageRef.params).toEqual({
        min: PAT_ADMIN_SEARCH_PREFIX_MIN,
      });
    }
  });

  it('TC14: emergency revoke returns the stored row and stamps the call with the clock now', async () => {
    const repo = new StubRepository();
    const service = new AdminAiAgentPatsService(repo, clock);

    const revoked = await service.revoke({
      actorId: '66666666-6666-4666-8666-666666666666',
      tokenId: '44444444-4444-4444-8444-444444444444',
      requestId: 'req-admin-revoke-1',
    });

    expect(revoked.revokedAt).toBe(fixedNow.toISOString());
    expect(revoked.revokeReason).toBe('admin_emergency');
    expect(repo.revokeCalls).toBe(1);
    expect(repo.lastRevokeParams?.actorId).toBe(
      '66666666-6666-4666-8666-666666666666',
    );
    expect(repo.lastRevokeParams?.tokenId).toBe(
      '44444444-4444-4444-8444-444444444444',
    );
    expect(repo.lastRevokeParams?.now).toBe(fixedNow);
  });

  it('TC14/TC15 (mapping): emergency revoke failure outcomes map to their spec status and code', async () => {
    const repo = new StubRepository();
    const service = new AdminAiAgentPatsService(repo, clock);

    repo.revokeResult = { kind: 'actor_forbidden' };
    await expectApiError(
      service.revoke({
        actorId: '66666666-6666-4666-8666-666666666666',
        tokenId: '44444444-4444-4444-8444-444444444444',
        requestId: 'req-admin-revoke-2',
      }),
      HttpStatus.FORBIDDEN,
      'FORBIDDEN',
    );

    repo.revokeResult = { kind: 'pat_not_found' };
    try {
      await service.revoke({
        actorId: '66666666-6666-4666-8666-666666666666',
        tokenId: '44444444-4444-4444-8444-444444444444',
        requestId: 'req-admin-revoke-3',
      });
      expect.unreachable('Expected PAT_NOT_FOUND');
    } catch (err) {
      const apiErr = err as ApiException;
      expect(apiErr.getStatus()).toBe(HttpStatus.NOT_FOUND);
      expect(apiErr.code).toBe('PAT_NOT_FOUND');
      expect(apiErr.messageRef.key).toBe('agentPat:errors.patNotFound');
    }
  });
});
