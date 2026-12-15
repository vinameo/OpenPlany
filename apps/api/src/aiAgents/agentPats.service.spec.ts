import { createHash } from 'node:crypto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { HttpStatus } from '@nestjs/common';
import {
  PAT_EXPIRES_DAYS_MAX,
  PAT_EXPIRES_DAYS_MIN,
  PAT_MAX_ACTIVE_PER_AGENT,
  PAT_RAW_LENGTH,
  PAT_RAW_PATTERN,
  PAT_TOKEN_PREFIX_LENGTH,
  type AgentPatItemResponse,
} from '@repo/contracts';
import {
  FakeClock,
  FakePasswordHasher,
  FakeUsersRepository,
  makeUser,
} from '../../test/fakes/authFakes.js';
import { type Clock } from '../auth/clock.js';
import {
  PasswordConfirmation,
  passwordConfirmationProvider,
} from '../auth/passwordConfirmation.js';
import { ApiException, type ApiErrorCode } from '../common/apiException.js';
import { MY_PASSWORD_CONFIRMATION_OPTIONS } from '../users/myPasswordConfirmation.js';
import { mintAgentPatSecret } from './agentPatSecrets.js';
import { AgentPatsService } from './agentPats.service.js';
import { CreateAgentPatDto } from './dto/createAgentPat.dto.js';
import { PAT_ISSUE_REAUTH_CONFIRMATION_OPTIONS } from './patIssueConfirmation.js';
import {
  AgentPatsRepository,
  type IssueOwnedAgentPatOutcome,
  type ListOwnedAgentPatsOutcome,
  type RevokeOwnedAgentPatOutcome,
} from './repositories/agentPats.repository.js';

const OWNER_PASSWORD = 'Secret123!';
const fixedNow = new Date('2026-12-10T10:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

const samplePatItem: AgentPatItemResponse = {
  id: '33333333-3333-4333-8333-333333333333',
  name: 'MacBook M3',
  tokenPrefix: 'op_pat_seed0001',
  expiresAt: new Date(fixedNow.getTime() + 90 * DAY_MS).toISOString(),
  lastUsedAt: null,
  lastUsedIp: null,
  revokedAt: null,
  revokeReason: null,
  createdAt: fixedNow.toISOString(),
};

class StubAgentPatsRepository extends AgentPatsRepository {
  result: IssueOwnedAgentPatOutcome = {
    kind: 'created',
    pat: {
      id: '11111111-1111-4111-8111-111111111111',
      name: 'MacBook M3',
      tokenPrefix: 'op_pat_xxxxxxxx',
      expiresAt: new Date(fixedNow.getTime() + 90 * DAY_MS),
      createdAt: fixedNow,
    },
  };
  listResult: ListOwnedAgentPatsOutcome = {
    kind: 'ok',
    items: [samplePatItem],
  };
  revokeResult: RevokeOwnedAgentPatOutcome = {
    kind: 'ok',
    pat: {
      ...samplePatItem,
      revokedAt: fixedNow.toISOString(),
      revokeReason: 'owner_revoked',
    },
  };
  calls = 0;
  listCalls = 0;
  revokeCalls = 0;
  lastParams?: Parameters<AgentPatsRepository['issueOwnedAgentPat']>[0];
  lastListParams?: Parameters<AgentPatsRepository['listOwnedAgentPats']>[0];
  lastRevokeParams?: Parameters<AgentPatsRepository['revokeOwnedAgentPat']>[0];

  async issueOwnedAgentPat(
    params: Parameters<AgentPatsRepository['issueOwnedAgentPat']>[0],
  ): Promise<IssueOwnedAgentPatOutcome> {
    this.calls += 1;
    this.lastParams = params;
    return this.result;
  }

  async listOwnedAgentPats(
    params: Parameters<AgentPatsRepository['listOwnedAgentPats']>[0],
  ): Promise<ListOwnedAgentPatsOutcome> {
    this.listCalls += 1;
    this.lastListParams = params;
    return this.listResult;
  }

  async revokeOwnedAgentPat(
    params: Parameters<AgentPatsRepository['revokeOwnedAgentPat']>[0],
  ): Promise<RevokeOwnedAgentPatOutcome> {
    this.revokeCalls += 1;
    this.lastRevokeParams = params;
    return this.revokeResult;
  }
}

function makeDto(
  overrides: Partial<CreateAgentPatDto> = {},
): CreateAgentPatDto {
  const dto = new CreateAgentPatDto();
  dto.name = 'MacBook M3';
  dto.expiresInDays = 90;
  dto.currentPassword = OWNER_PASSWORD;
  return Object.assign(dto, overrides);
}

/**
 * The two confirmations wired exactly as their modules wire them
 * (`passwordConfirmationProvider`): same users/hasher/clock, separate
 * failure limiters.
 */
function buildConfirmations(): {
  users: FakeUsersRepository;
  pat: PasswordConfirmation;
  my: PasswordConfirmation;
} {
  const users = new FakeUsersRepository();
  users.users.push(
    makeUser({ id: 'owner-1', password: `hash:${OWNER_PASSWORD}` }),
  );
  const hasher = new FakePasswordHasher();
  const clock: Clock = new FakeClock(fixedNow);
  const patProvider = passwordConfirmationProvider(
    'pat-confirmation-test',
    PAT_ISSUE_REAUTH_CONFIRMATION_OPTIONS,
  );
  const myProvider = passwordConfirmationProvider(
    'my-password-confirmation-test',
    MY_PASSWORD_CONFIRMATION_OPTIONS,
  );
  // The factory is synchronous: it only news up the limiter and the class.
  const build = (
    provider: ReturnType<typeof passwordConfirmationProvider>,
  ): PasswordConfirmation =>
    provider.useFactory(users, hasher, clock) as PasswordConfirmation;
  return {
    users,
    pat: build(patProvider),
    my: build(myProvider),
  };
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

describe('mintAgentPatSecret (TC06 crypto shape)', () => {
  it('mints a 50-char op_pat_ raw token, a 15-char prefix, and its 64-char SHA-256 hex hash', () => {
    const secret = mintAgentPatSecret();
    expect(secret.rawToken).toMatch(PAT_RAW_PATTERN);
    expect(secret.rawToken).toHaveLength(PAT_RAW_LENGTH);
    expect(secret.tokenPrefix).toBe(
      secret.rawToken.slice(0, PAT_TOKEN_PREFIX_LENGTH),
    );
    expect(secret.tokenPrefix).toHaveLength(PAT_TOKEN_PREFIX_LENGTH);
    expect(secret.tokenHash).toBe(
      createHash('sha256').update(secret.rawToken, 'utf8').digest('hex'),
    );
    expect(secret.tokenHash).toMatch(/^[0-9a-f]{64}$/);

    const other = mintAgentPatSecret();
    expect(other.rawToken).not.toBe(secret.rawToken);
    expect(other.tokenHash).not.toBe(secret.tokenHash);
  });
});

describe('AgentPatsService (T02 minting)', () => {
  it('TC06: returns the one-time rawToken with repo-derived metadata and never hands rawToken to the repository', async () => {
    const { pat } = buildConfirmations();
    const clock: Clock = new FakeClock(fixedNow);
    const repo = new StubAgentPatsRepository();
    const service = new AgentPatsService(repo, pat, clock);

    const response = await service.issueForOwnedAgent({
      actorId: 'owner-1',
      agentId: '22222222-2222-4222-8222-222222222222',
      dto: makeDto(),
      requestId: 'req-1',
    });

    expect(response.rawToken).toMatch(PAT_RAW_PATTERN);
    expect(response.id).toBe('11111111-1111-4111-8111-111111111111');
    expect(response.name).toBe('MacBook M3');
    // The response echoes the stored row, whose prefix is the raw token's
    // first 15 chars — checked against what the repository received below.
    expect(response.tokenPrefix).toBe('op_pat_xxxxxxxx');
    // Expiration is whole days after the minting moment.
    expect(response.expiresAt).toBe(
      new Date(fixedNow.getTime() + 90 * DAY_MS).toISOString(),
    );

    // The repository row carries only the prefix and the SHA-256 hash.
    expect(repo.lastParams?.tokenPrefix).toBe(response.rawToken.slice(0, 15));
    expect(repo.lastParams?.tokenHash).toBe(
      createHash('sha256').update(response.rawToken, 'utf8').digest('hex'),
    );
    expect(repo.lastParams?.verifiedPasswordHash).toBe(
      `hash:${OWNER_PASSWORD}`,
    );
    expect(JSON.stringify(repo.lastParams)).not.toContain(response.rawToken);
  });

  it('TC07: a wrong currentPassword fails with 400 CURRENT_PASSWORD_INCORRECT before the repository is touched', async () => {
    const { pat } = buildConfirmations();
    const clock: Clock = new FakeClock(fixedNow);
    const repo = new StubAgentPatsRepository();
    const service = new AgentPatsService(repo, pat, clock);

    await expectApiError(
      service.issueForOwnedAgent({
        actorId: 'owner-1',
        agentId: '22222222-2222-4222-8222-222222222222',
        dto: makeDto({ currentPassword: 'WrongPassword999!' }),
        requestId: 'req-2',
      }),
      HttpStatus.BAD_REQUEST,
      'CURRENT_PASSWORD_INCORRECT',
    );
    expect(repo.calls).toBe(0);
  });

  it('maps every repository outcome to its spec status and code', async () => {
    const { pat } = buildConfirmations();
    const clock: Clock = new FakeClock(fixedNow);
    const repo = new StubAgentPatsRepository();
    const service = new AgentPatsService(repo, pat, clock);

    const cases: readonly (readonly [
      IssueOwnedAgentPatOutcome,
      HttpStatus,
      ApiErrorCode,
    ])[] = [
      [{ kind: 'owner_inactive' }, HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED'],
      [{ kind: 'owner_is_bot' }, HttpStatus.FORBIDDEN, 'FORBIDDEN'],
      [
        { kind: 'confirmation_stale' },
        HttpStatus.CONFLICT,
        'PASSWORD_CHANGED_ELSEWHERE',
      ],
      [{ kind: 'agent_not_found' }, HttpStatus.NOT_FOUND, 'AGENT_NOT_FOUND'],
      [
        { kind: 'agent_inactive' },
        HttpStatus.UNPROCESSABLE_ENTITY,
        'AGENT_INACTIVE',
      ],
      [
        { kind: 'active_limit_reached' },
        HttpStatus.CONFLICT,
        'PAT_ACTIVE_LIMIT_REACHED',
      ],
    ];

    for (const [result, status, code] of cases) {
      repo.result = result;
      await expectApiError(
        service.issueForOwnedAgent({
          actorId: 'owner-1',
          agentId: '22222222-2222-4222-8222-222222222222',
          dto: makeDto(),
          requestId: 'req-3',
        }),
        status,
        code,
      );
    }

    // The active-limit message carries the cap for the UI sentence.
    repo.result = { kind: 'active_limit_reached' };
    try {
      await service.issueForOwnedAgent({
        actorId: 'owner-1',
        agentId: '22222222-2222-4222-8222-222222222222',
        dto: makeDto(),
        requestId: 'req-4',
      });
      expect.unreachable('Expected PAT_ACTIVE_LIMIT_REACHED');
    } catch (err) {
      const apiErr = err as ApiException;
      expect(apiErr.messageRef.key).toBe('agentPat:errors.activeLimitReached');
      expect(apiErr.messageRef.params).toEqual({
        max: PAT_MAX_ACTIVE_PER_AGENT,
      });
    }
  });

  it('TC07 (unit): PAT_ISSUE_REAUTH_CONFIRMATION lockout never consumes the PUT /users/me/password budget (A2)', async () => {
    const { pat, my } = buildConfirmations();

    // 5 wrong PAT confirmations → 400 CURRENT_PASSWORD_INCORRECT each.
    for (let i = 1; i <= 5; i++) {
      await expectApiError(
        pat.confirm('owner-1', 'WrongPassword999!', `req-pat-${i}`),
        HttpStatus.BAD_REQUEST,
        'CURRENT_PASSWORD_INCORRECT',
      );
    }

    // 6th PAT attempt → 429 TOO_MANY_PASSWORD_ATTEMPTS with a retry hint.
    try {
      await pat.confirm('owner-1', OWNER_PASSWORD, 'req-pat-6');
      expect.unreachable('Expected TOO_MANY_PASSWORD_ATTEMPTS');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiException);
      const apiErr = err as ApiException;
      expect(apiErr.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect(apiErr.code).toBe('TOO_MANY_PASSWORD_ATTEMPTS');
      expect(apiErr.retryAfterSeconds).toBeGreaterThan(0);
    }

    // The MY_PASSWORD_CONFIRMATION limiter never saw those failures: the
    // correct password still confirms, and its own budget is still fresh.
    const ok = await my.confirm('owner-1', OWNER_PASSWORD, 'req-my-ok');
    expect(ok.status).toBe('ok');
    await expectApiError(
      my.confirm('owner-1', 'WrongPassword999!', 'req-my-1'),
      HttpStatus.BAD_REQUEST,
      'CURRENT_PASSWORD_INCORRECT',
    );
  });

  it('TC12 (unit): listOwnedAgentPats returns the repository items untouched, with the clock as of now', async () => {
    const { pat } = buildConfirmations();
    const clock: Clock = new FakeClock(fixedNow);
    const repo = new StubAgentPatsRepository();
    const service = new AgentPatsService(repo, pat, clock);

    const response = await service.listOwnedAgentPats({
      actorId: 'owner-1',
      agentId: '22222222-2222-4222-8222-222222222222',
    });

    expect(response).toEqual({ items: [samplePatItem] });
    expect(repo.listCalls).toBe(1);
    expect(repo.lastListParams?.ownerUserId).toBe('owner-1');
    expect(repo.lastListParams?.agentId).toBe(
      '22222222-2222-4222-8222-222222222222',
    );
    expect(repo.lastListParams?.now).toBe(fixedNow);
  });

  it('TC12 (unit): revokeOwnedAgentPat returns the stored row and stamps the call with the clock now (idempotent mapping)', async () => {
    const { pat } = buildConfirmations();
    const clock: Clock = new FakeClock(fixedNow);
    const repo = new StubAgentPatsRepository();
    const service = new AgentPatsService(repo, pat, clock);

    const revoked = await service.revokeOwnedAgentPat({
      actorId: 'owner-1',
      agentId: '22222222-2222-4222-8222-222222222222',
      tokenId: '33333333-3333-4333-8333-333333333333',
      requestId: 'req-revoke-1',
    });

    expect(revoked.revokedAt).toBe(fixedNow.toISOString());
    expect(revoked.revokeReason).toBe('owner_revoked');
    expect(repo.revokeCalls).toBe(1);
    expect(repo.lastRevokeParams?.ownerUserId).toBe('owner-1');
    expect(repo.lastRevokeParams?.tokenId).toBe(
      '33333333-3333-4333-8333-333333333333',
    );
    expect(repo.lastRevokeParams?.now).toBe(fixedNow);
    // The one-time secret and its hash never appear in what the service
    // hands back or forwards.
    expect(JSON.stringify(revoked)).not.toContain('rawToken');
    expect(JSON.stringify(revoked)).not.toContain('tokenHash');
  });

  it('TC12/TC13 (unit): list and revoke map every failure outcome to its spec status and code', async () => {
    const { pat } = buildConfirmations();
    const clock: Clock = new FakeClock(fixedNow);
    const repo = new StubAgentPatsRepository();
    const service = new AgentPatsService(repo, pat, clock);

    const listCases: readonly (readonly [
      ListOwnedAgentPatsOutcome,
      HttpStatus,
      ApiErrorCode,
    ])[] = [
      [{ kind: 'owner_inactive' }, HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED'],
      [{ kind: 'owner_is_bot' }, HttpStatus.FORBIDDEN, 'FORBIDDEN'],
      [{ kind: 'agent_not_found' }, HttpStatus.NOT_FOUND, 'AGENT_NOT_FOUND'],
    ];
    for (const [result, status, code] of listCases) {
      repo.listResult = result;
      await expectApiError(
        service.listOwnedAgentPats({ actorId: 'owner-1', agentId: 'a' }),
        status,
        code,
      );
    }

    const revokeCases: readonly (readonly [
      RevokeOwnedAgentPatOutcome,
      HttpStatus,
      ApiErrorCode,
    ])[] = [
      [{ kind: 'owner_inactive' }, HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED'],
      [{ kind: 'owner_is_bot' }, HttpStatus.FORBIDDEN, 'FORBIDDEN'],
      [{ kind: 'agent_not_found' }, HttpStatus.NOT_FOUND, 'AGENT_NOT_FOUND'],
      [{ kind: 'pat_not_found' }, HttpStatus.NOT_FOUND, 'PAT_NOT_FOUND'],
    ];
    for (const [result, status, code] of revokeCases) {
      repo.revokeResult = result;
      await expectApiError(
        service.revokeOwnedAgentPat({
          actorId: 'owner-1',
          agentId: '22222222-2222-4222-8222-222222222222',
          tokenId: '33333333-3333-4333-8333-333333333333',
          requestId: 'req-revoke-2',
        }),
        status,
        code,
      );
    }

    // The PAT_NOT_FOUND message is the PAT catalog sentence.
    repo.revokeResult = { kind: 'pat_not_found' };
    try {
      await service.revokeOwnedAgentPat({
        actorId: 'owner-1',
        agentId: '22222222-2222-4222-8222-222222222222',
        tokenId: '33333333-3333-4333-8333-333333333333',
        requestId: 'req-revoke-3',
      });
      expect.unreachable('Expected PAT_NOT_FOUND');
    } catch (err) {
      const apiErr = err as ApiException;
      expect(apiErr.messageRef.key).toBe('agentPat:errors.patNotFound');
    }
  });
});

describe('CreateAgentPatDto boundaries (TC01–TC03)', () => {
  async function invalidFields(
    body: Record<string, unknown>,
  ): Promise<string[]> {
    const errors = await validate(plainToInstance(CreateAgentPatDto, body));
    return errors.map((e) => e.property);
  }

  it('accepts 1..100-char names and 1..365 whole-day expiries, trimming the name', async () => {
    expect(
      await invalidFields({
        name: 'M',
        expiresInDays: 1,
        currentPassword: 'x',
      }),
    ).toEqual([]);
    expect(
      await invalidFields({
        name: 'M'.repeat(100),
        expiresInDays: PAT_EXPIRES_DAYS_MAX,
        currentPassword: 'x',
      }),
    ).toEqual([]);

    const normalized = plainToInstance(CreateAgentPatDto, {
      name: '  MacBook M3  ',
      expiresInDays: PAT_EXPIRES_DAYS_MIN,
      currentPassword: 'x',
    });
    expect(normalized.name).toBe('MacBook M3');
  });

  it('rejects empty, 101-char, and control-char names, and 0/-1/1.5/366/null expiries', async () => {
    for (const name of ['   ', 'M'.repeat(101), 'Mac\u0000Book']) {
      expect(
        await invalidFields({ name, expiresInDays: 90, currentPassword: 'x' }),
      ).toEqual(['name']);
    }
    for (const expiresInDays of [0, -1, 1.5, 366, null]) {
      expect(
        await invalidFields({ name: 'M', expiresInDays, currentPassword: 'x' }),
      ).toEqual(['expiresInDays']);
    }
  });
});
