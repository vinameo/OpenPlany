import { Transform } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  normalizeAgentPatName,
  PAT_EXPIRES_DAYS_MAX,
  PAT_EXPIRES_DAYS_MIN,
  PAT_NAME_ALLOWED,
  PAT_NAME_MAX,
  PAT_NAME_MIN,
  PASSWORD_MAX,
} from '@repo/contracts';
import { validationMessage } from '../../common/validation.js';

const toNormalizedName = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? normalizeAgentPatName(value) : value;

/** Body of `POST /users/me/ai-agents/:agentId/tokens` (TC01–TC03 boundaries). */
export class CreateAgentPatDto {
  @Transform(toNormalizedName)
  @IsString({ message: validationMessage('agentPat:errors.nameRequired') })
  @MinLength(PAT_NAME_MIN, {
    message: validationMessage('agentPat:errors.nameRequired'),
  })
  @MaxLength(PAT_NAME_MAX, {
    message: validationMessage('agentPat:errors.nameTooLong', {
      max: PAT_NAME_MAX,
    }),
  })
  @Matches(PAT_NAME_ALLOWED, {
    message: validationMessage('agentPat:errors.nameHiddenChars'),
  })
  name!: string;

  @IsInt({
    message: validationMessage('agentPat:errors.expiresInDaysInvalid', {
      min: PAT_EXPIRES_DAYS_MIN,
      max: PAT_EXPIRES_DAYS_MAX,
    }),
  })
  @Min(PAT_EXPIRES_DAYS_MIN, {
    message: validationMessage('agentPat:errors.expiresInDaysInvalid', {
      min: PAT_EXPIRES_DAYS_MIN,
      max: PAT_EXPIRES_DAYS_MAX,
    }),
  })
  @Max(PAT_EXPIRES_DAYS_MAX, {
    message: validationMessage('agentPat:errors.expiresInDaysInvalid', {
      min: PAT_EXPIRES_DAYS_MIN,
      max: PAT_EXPIRES_DAYS_MAX,
    }),
  })
  expiresInDays!: number;

  @MaxLength(PASSWORD_MAX, {
    message: validationMessage('auth:errors.passwordTooLong'),
  })
  @IsNotEmpty({
    message: validationMessage('agentPat:errors.currentPasswordRequired'),
  })
  @IsString({
    message: validationMessage('agentPat:errors.currentPasswordRequired'),
  })
  currentPassword!: string;
}
