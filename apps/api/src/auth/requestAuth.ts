/** How the current request authenticated (`design.md` §2). */
export type RequestActorKind = 'human' | 'agent';

/** The authenticated principal attached by `SessionGuard`. */
export interface RequestAuth {
  actorKind: RequestActorKind;
  /**
   * Human: the session user. Agent: the child agent's user id (used for
   * audit attribution such as `created_by_id`).
   */
  userId: string;
  /** Human: null. Agent: the sponsoring employee id used for access checks. */
  ownerUserId: string | null;
  /** Human: null. Agent: the Personal Access Token id. */
  patId: string | null;
  isResetOnly: boolean;
  isInstanceAdmin: boolean;
}

/** Actor fields exposed to controllers through `@CurrentActor()`. */
export interface RequestActor {
  actorKind: RequestActorKind;
  userId: string;
  ownerUserId: string | null;
  patId: string | null;
}

declare module 'express-serve-static-core' {
  interface Request {
    auth?: RequestAuth;
  }
}

/** The human/owner id used for membership, workspace and project access checks. */
export function accessActorId(
  auth: Pick<RequestAuth, 'actorKind' | 'userId' | 'ownerUserId'>,
): string {
  return auth.actorKind === 'agent'
    ? (auth.ownerUserId ?? auth.userId)
    : auth.userId;
}

/** The child agent id on PAT calls, undefined on human cookie calls. */
export function agentUserIdOf(
  auth: Pick<RequestAuth, 'actorKind' | 'userId'>,
): string | undefined {
  return auth.actorKind === 'agent' ? auth.userId : undefined;
}

/**
 * Route-level rate-limit bucket key (`design.md` §2): each AI agent PAT gets
 * its own `pat:<patId>` bucket so an agent can never exhaust its sponsoring
 * employee's `<userId>` cookie bucket or a sibling PAT's bucket.
 */
export function rateLimitActorKey(
  auth: Pick<RequestAuth, 'actorKind' | 'userId' | 'patId'>,
): string {
  if (auth.actorKind === 'agent') {
    return auth.patId === null || auth.patId === undefined
      ? `agent:${auth.userId}`
      : `pat:${auth.patId}`;
  }
  return auth.userId;
}
