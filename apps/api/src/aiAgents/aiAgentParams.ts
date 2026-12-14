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
