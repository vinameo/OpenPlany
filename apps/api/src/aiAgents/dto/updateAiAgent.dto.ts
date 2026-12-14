import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import {
  AI_AGENT_DISPLAY_NAME_ALLOWED,
  AI_AGENT_DISPLAY_NAME_MAX,
  AI_AGENT_DISPLAY_NAME_MIN,
  normalizeAiAgentDisplayName,
} from '@repo/contracts';
import { validationMessage } from '../../common/validation.js';

const isProvided = (_obj: unknown, value: unknown): boolean =>
  value !== undefined;

const toNormalizedDisplayName = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? normalizeAiAgentDisplayName(value) : value;

export class UpdateAiAgentDto {
  @ValidateIf(isProvided)
  @Transform(toNormalizedDisplayName)
  @IsString({
    message: validationMessage('aiAgent:errors.displayNameRequired'),
  })
  @MinLength(AI_AGENT_DISPLAY_NAME_MIN, {
    message: validationMessage('aiAgent:errors.displayNameRequired'),
  })
  @MaxLength(AI_AGENT_DISPLAY_NAME_MAX, {
    message: validationMessage('aiAgent:errors.displayNameTooLong', {
      max: AI_AGENT_DISPLAY_NAME_MAX,
    }),
  })
  @Matches(AI_AGENT_DISPLAY_NAME_ALLOWED, {
    message: validationMessage('aiAgent:errors.displayNameHiddenChars'),
  })
  displayName?: string;

  @ValidateIf(isProvided)
  @IsBoolean({
    message: validationMessage('aiAgent:errors.isActiveBoolean'),
  })
  isActive?: boolean;
}
