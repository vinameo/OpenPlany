import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { workspaceSlugProblem } from '@repo/contracts';
import type { Request } from 'express';
import { ApiException } from '../common/apiException.js';
import { accessActorId } from '../auth/requestAuth.js';
import {
  type MemberWorkspace,
  WorkspacesRepository,
} from './repositories/workspaces.repository.js';

declare module 'express-serve-static-core' {
  interface Request {
    workspace?: MemberWorkspace;
  }
}

@Injectable()
export class WorkspaceMemberGuard implements CanActivate {
  constructor(private readonly workspacesRepository: WorkspacesRepository) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const slug = request.params?.slug;
    const auth = request.auth;

    if (
      !slug ||
      typeof slug !== 'string' ||
      workspaceSlugProblem(slug) === 'INVALID'
    ) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', {
        key: 'workspace:errors.notFound',
      });
    }

    if (auth === undefined) {
      throw new ApiException(HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED', {
        key: 'errors:http.unauthenticated',
      });
    }
    const userId = accessActorId(auth);

    const workspace = await this.workspacesRepository.findForMember(
      slug,
      userId,
    );
    if (!workspace) {
      throw new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', {
        key: 'workspace:errors.notFound',
      });
    }

    request.workspace = workspace;
    return true;
  }
}
