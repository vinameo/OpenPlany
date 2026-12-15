import { IsString } from 'class-validator';
import { PAT_ADMIN_SEARCH_PREFIX_MIN } from '@repo/contracts';
import { validationMessage } from '../../../common/validation.js';

/**
 * Query of `GET /admin/ai-agents/tokens` (TC15): the `op_pat_` prefix shape
 * (`PAT_ADMIN_SEARCH_PREFIX_PATTERN`, `10..15` chars) is checked in the
 * service so short or malformed prefixes answer
 * `400 PAT_PREFIX_QUERY_TOO_SHORT` instead of the generic validation
 * error; only the field's type is validated here.
 */
export class AdminAgentPatSearchQueryDto {
  @IsString({
    message: validationMessage('agentPat:errors.prefixQueryTooShort', {
      min: PAT_ADMIN_SEARCH_PREFIX_MIN,
    }),
  })
  prefix!: string;
}
