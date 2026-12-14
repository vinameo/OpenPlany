import { IsIn } from 'class-validator';
import { PROJECT_ROLES, type ProjectRole } from '@repo/contracts';
import { validationMessage } from '../../common/validation.js';

export class UpsertAgentProjectScopeDto {
  @IsIn(PROJECT_ROLES, {
    message: validationMessage('aiAgent:errors.scopedRoleInvalid'),
  })
  scopedRole!: ProjectRole;
}
