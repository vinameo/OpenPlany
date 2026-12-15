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
} from './repositories/agentPats.repository.js';

const OWNER_PASSWORD = 'Secret123!';
const fixedNow = new Date('2026-12-10T10:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;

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
  calls = 0;
  lastParams?: Parameters<AgentPatsRepository['issueOwnedAgentPat']>[0];

  async issueOwnedAgentPat(
    params: Parameters<AgentPatsRepository['issueOwnedAgentPat']>[0],
  ): Promise<IssueOwnedAgentPatOutcome> {
    this.calls += 1;
    this.lastParams = params;
    return this.result;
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
