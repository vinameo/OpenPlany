import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import type { WorkItemResponse } from '@repo/contracts';
import { Clock } from '../auth/clock.js';
import { ApiException } from '../common/apiException.js';
import type { AccessibleProject } from '../projects/access/projectAccessResolver.js';
import { toWorkItemResponse } from './dto/workItemResponse.js';
import { WorkItemEvents } from './events/workItemEvents.js';
import { WorkItemsRepository } from './repositories/workItems.repository.js';

export interface CreateWorkItemServiceInput {
  workspaceId: string;
  project: AccessibleProject;
  /** Human/owner id used for access checks (`ownerUserId` on PAT calls). */
  actorId: string;
  /** Child agent id on PAT calls, undefined on cookie calls. */
  agentUserId?: string;
  /** Audit attribution (`agent.id` on PAT calls); defaults to `actorId`. */
  createdById?: string;
  title: string;
  description: string;
  idempotencyKey: string;
  stateId?: string;
  priorityId?: string;
  requestId?: string;
}

export interface CreateWorkItemServiceResult {
  outcome: 'created' | 'replayed';
  workItem: WorkItemResponse;
}

@Injectable()
export class WorkItemsService {
  private readonly logger = new Logger(WorkItemsService.name);

  constructor(
    private readonly repository: WorkItemsRepository,
    private readonly events: WorkItemEvents,
    private readonly clock: Clock,
  ) {}

  async create(
    input: CreateWorkItemServiceInput,
  ): Promise<CreateWorkItemServiceResult> {
    const now = this.clock.now();
    const createdById = input.createdById ?? input.actorId;
    const result = await this.repository.create({
      workspaceId: input.workspaceId,
      projectId: input.project.project.id,
      actorId: input.actorId,
      ...(input.agentUserId === undefined
        ? {}
        : { agentUserId: input.agentUserId }),
      createdById,
      title: input.title,
      description: input.description,
      idempotencyKey: input.idempotencyKey,
      stateId: input.stateId,
      priorityId: input.priorityId,
      now,
    });

    switch (result.status) {
      case 'created':
        this.events.onWorkItemCreated({
          workItemId: result.workItem.id,
          projectId: input.project.project.id,
          workspaceId: input.workspaceId,
          actorId: createdById,
          number: result.workItem.number,
          requestId: input.requestId,
        });
        return {
          outcome: 'created',
          workItem: toWorkItemResponse(
            result.workItem,
            input.project.project.identifier,
          ),
        };

      case 'replayed':
        this.events.onWorkItemReplayed({
          workItemId: result.workItem.id,
          projectId: input.project.project.id,
          actorId: createdById,
          requestId: input.requestId,
        });
        return {
          outcome: 'replayed',
          workItem: toWorkItemResponse(
            result.workItem,
            input.project.project.identifier,
          ),
        };

      case 'project_gone':
        throw new ApiException(HttpStatus.NOT_FOUND, 'PROJECT_NOT_FOUND', {
          key: 'project:errors.notFound',
        });

      case 'forbidden':
        this.events.onWorkItemForbidden(
          input.project.project.id,
          createdById,
          input.requestId,
        );
        throw new ApiException(HttpStatus.FORBIDDEN, 'FORBIDDEN', {
          key: 'errors:forbidden',
        });

      case 'actor_inactive':
        throw new ApiException(HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED', {
          key: 'errors:http.unauthenticated',
        });

      case 'key_reused':
        this.events.onWorkItemKeyReused(
          input.project.project.id,
          createdById,
          input.requestId,
        );
        throw new ApiException(
          HttpStatus.CONFLICT,
          'WORK_ITEM_REQUEST_REUSED',
          {
            key: 'workItem:errors.requestReused',
          },
        );

      case 'state_unavailable':
        throw new ApiException(HttpStatus.CONFLICT, 'STATE_UNAVAILABLE', {
          key: 'workItem:errors.stateUnavailable',
        });

      case 'priority_unavailable':
        throw new ApiException(HttpStatus.CONFLICT, 'PRIORITY_UNAVAILABLE', {
          key: 'workItem:errors.priorityUnavailable',
        });

      case 'initial_priority_missing':
        this.logger.error(
          `Initial priority is missing for project ${input.project.project.id} (requestId: ${input.requestId})`,
        );
        throw new ApiException(
          HttpStatus.INTERNAL_SERVER_ERROR,
          'INTERNAL_ERROR',
          {
            key: 'workItem:errors.generic',
          },
        );
    }
  }
}
