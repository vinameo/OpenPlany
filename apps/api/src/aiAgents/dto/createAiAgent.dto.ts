import { HttpStatus } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';
import {
  AI_AGENT_DISPLAY_NAME_ALLOWED,
  AI_AGENT_DISPLAY_NAME_MAX,
  AI_AGENT_DISPLAY_NAME_MIN,
  normalizeAiAgentDisplayName,
  normalizeAiAgentHandle,
  validateAiAgentHandle,
} from '@repo/contracts';
import { ApiException } from '../../common/apiException.js';
import { validationMessage } from '../../common/validation.js';

const toNormalizedHandle = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? normalizeAiAgentHandle(value) : value;

const toNormalizedDisplayName = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? normalizeAiAgentDisplayName(value) : value;

export class CreateAiAgentDto {
  @Transform(toNormalizedHandle)
  @IsString({ message: validationMessage('aiAgent:errors.handleRequired') })
  handle!: string;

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
  displayName!: string;
}

/**
 * Validates `CreateAiAgentDto.handle` against `@repo/contracts` handle rules,
 * throwing `400 AGENT_HANDLE_INVALID` on malformed or out-of-range handles.
 */
export function assertValidCreateAiAgentHandle(rawHandle: string): string {
  const checked = validateAiAgentHandle(rawHandle);
  if (!checked.ok) {
    throw new ApiException(
      HttpStatus.BAD_REQUEST,
      checked.code,
      { key: 'aiAgent:errors.handleInvalid' },
      {
        fields: {
          handle: { key: 'aiAgent:errors.handleInvalid' },
        },
      },
    );
  }
  return checked.handle;
}
