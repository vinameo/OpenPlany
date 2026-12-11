import type { MyAiAgentResponse } from '@repo/contracts';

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
  | { kind: 'not_found' };

export type ListOwnedAiAgentsOutcome =
  | { kind: 'ok'; items: MyAiAgentResponse[] }
  | { kind: 'owner_inactive' }
  | { kind: 'owner_is_bot' };

export abstract class AiAgentsRepository {
  abstract listOwnedAgents(ownerUserId: string): Promise<ListOwnedAiAgentsOutcome>;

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
}
