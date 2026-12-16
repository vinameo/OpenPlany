import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ADMIN_AI_AGENT_STATUSES,
  ADMIN_USER_PAGE_MAX,
  ADMIN_USER_SEARCH_MAX,
  normalizeAdminUserSearch,
  USER_NAME_ALLOWED,
  type AdminAiAgentListQuery,
  type AdminAiAgentStatusFilter,
} from '@repo/contracts';
import { validationMessage } from '../../../common/validation.js';

export class ListAdminAiAgentsQueryDto implements AdminAiAgentListQuery {
  @IsOptional()
  @IsString({
    message: validationMessage('aiAgent:errors.searchInvalid', {
      max: ADMIN_USER_SEARCH_MAX,
    }),
  })
  @Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') return value;
    return normalizeAdminUserSearch(value);
  })
  @Matches(USER_NAME_ALLOWED, {
    message: validationMessage('aiAgent:errors.searchInvalid', {
      max: ADMIN_USER_SEARCH_MAX,
    }),
  })
  @MaxLength(ADMIN_USER_SEARCH_MAX, {
    message: validationMessage('aiAgent:errors.searchInvalid', {
      max: ADMIN_USER_SEARCH_MAX,
    }),
  })
  search?: string;

  @IsOptional()
  @IsIn(ADMIN_AI_AGENT_STATUSES, {
    message: validationMessage('aiAgent:errors.statusFilterInvalid'),
  })
  status?: AdminAiAgentStatusFilter;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (typeof value === 'string' && /^[0-9]+$/.test(value)) {
      return Number.parseInt(value, 10);
    }
    return value;
  })
  @IsInt({ message: validationMessage('aiAgent:errors.pageInvalid') })
  @Min(1, { message: validationMessage('aiAgent:errors.pageInvalid') })
  @Max(ADMIN_USER_PAGE_MAX, {
    message: validationMessage('aiAgent:errors.pageInvalid'),
  })
  page?: number;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (value === 'true' || value === '1') return true;
    if (value === 'false' || value === '0') return false;
    return value;
  })
  @IsBoolean({
    message: validationMessage('aiAgent:errors.loopingFilterInvalid'),
  })
  looping?: boolean;
}
