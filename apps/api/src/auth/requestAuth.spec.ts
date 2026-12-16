import { describe, expect, it } from 'vitest';
import { rateLimitActorKey } from './requestAuth.js';

describe('rateLimitActorKey', () => {
  it('TC10/TC11: keys agent PAT requests by pat:<patId> and human cookie requests by <userId>', () => {
    expect(
      rateLimitActorKey({
        actorKind: 'human',
        userId: 'user-1',
        patId: null,
      }),
    ).toBe('user-1');
    expect(
      rateLimitActorKey({
        actorKind: 'agent',
        userId: 'agent-1',
        patId: 'pat-1',
      }),
    ).toBe('pat:pat-1');
    expect(
      rateLimitActorKey({
        actorKind: 'agent',
        userId: 'agent-2',
        patId: 'pat-2',
      }),
    ).toBe('pat:pat-2');
  });

  it('falls back to agent:<userId> when an agent request has no patId', () => {
    expect(
      rateLimitActorKey({
        actorKind: 'agent',
        userId: 'agent-1',
        patId: null,
      }),
    ).toBe('agent:agent-1');
  });
});
