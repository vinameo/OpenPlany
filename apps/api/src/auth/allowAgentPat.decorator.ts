import { SetMetadata } from '@nestjs/common';

export const ALLOW_AGENT_PAT_KEY = 'allowAgentPat';

/**
 * Opts a route (or controller) into Bearer PAT authentication. Deny-by-default:
 * every route without this metadata rejects Bearer tokens with
 * `403 AGENT_TOKEN_NOT_ALLOWED`.
 */
export const AllowAgentPat = (): ClassDecorator & MethodDecorator =>
  SetMetadata(ALLOW_AGENT_PAT_KEY, true);
