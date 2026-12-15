import { HttpStatus, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiException } from '../common/apiException.js';

export function AiAgentIdParam(): ParameterDecorator {
  return Param(
    'agentId',
    new ParseUUIDPipe({
      version: '4',
      exceptionFactory: () =>
        new ApiException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          { key: 'errors:checkHighlightedFields' },
          {
            fields: {
              agentId: { key: 'aiAgent:errors.agentIdInvalid' },
            },
          },
        ),
    }),
  );
}

/** PAT route ID (`.../tokens/:tokenId/revoke`): a UUIDv4, else 400. */
export function PatTokenIdParam(): ParameterDecorator {
  return Param(
    'tokenId',
    new ParseUUIDPipe({
      version: '4',
      exceptionFactory: () =>
        new ApiException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          { key: 'errors:checkHighlightedFields' },
          {
            fields: {
              tokenId: { key: 'agentPat:errors.tokenIdInvalid' },
            },
          },
        ),
    }),
  );
}

export function ScopeProjectIdParam(): ParameterDecorator {
  return Param(
    'projectId',
    new ParseUUIDPipe({
      version: '4',
      exceptionFactory: () =>
        new ApiException(
          HttpStatus.BAD_REQUEST,
          'VALIDATION_ERROR',
          { key: 'errors:checkHighlightedFields' },
          {
            fields: {
              projectId: { key: 'aiAgent:errors.projectIdInvalid' },
            },
          },
        ),
    }),
  );
}
