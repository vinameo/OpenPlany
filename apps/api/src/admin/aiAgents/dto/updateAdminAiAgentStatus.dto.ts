import { IsBoolean } from 'class-validator';
import type { UpdateAdminAiAgentStatusRequest } from '@repo/contracts';
import { validationMessage } from '../../../common/validation.js';

export class UpdateAdminAiAgentStatusDto
  implements UpdateAdminAiAgentStatusRequest
{
  @IsBoolean({
    message: validationMessage('aiAgent:errors.isActiveBoolean'),
  })
  isActive!: boolean;
}
