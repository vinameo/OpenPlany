import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { RequestActor } from './requestAuth.js';

/** The authenticated human or child-agent actor; set by SessionGuard. */
export const CurrentActor = createParamDecorator(
  (_data: unknown, context: ExecutionContext): RequestActor => {
    const auth = context.switchToHttp().getRequest<Request>().auth;
    if (auth === undefined) {
      throw new Error('CurrentActor used on a route without SessionGuard');
    }
    return {
      actorKind: auth.actorKind,
      userId: auth.userId,
      ownerUserId: auth.ownerUserId,
      patId: auth.patId,
    };
  },
);
