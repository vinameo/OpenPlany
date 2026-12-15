import type {
  AdminAiAgentListQuery,
  AdminAiAgentListResponse,
  AdminAiAgentResponse,
} from '@repo/contracts';

export type UpdateAdminAiAgentStatusOutcome =
  | { kind: 'ok'; agent: AdminAiAgentResponse }
  | { kind: 'actor_forbidden' }
  | { kind: 'agent_not_found' };

export abstract class AdminAiAgentsRepository {
  abstract list(
    query: AdminAiAgentListQuery,
    now: Date,
  ): Promise<AdminAiAgentListResponse>;

  abstract updateStatus(params: {
    actorId: string;
    agentId: string;
    isActive: boolean;
    now: Date;
  }): Promise<UpdateAdminAiAgentStatusOutcome>;
}
