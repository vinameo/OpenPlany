import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  Optional,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  DEFAULT_LANGUAGE,
  type Language,
  type MessageKey,
  PAT_TOKEN_PREFIX_LENGTH,
} from '@repo/contracts';
import {
  ApiException,
  type ApiErrorBody,
  type ApiErrorCode,
  resolveApiFields,
} from './apiException.js';
import { PatRedisShieldService } from '../aiAgents/patRedisShield.service.js';
import { translateMessageRef } from '../i18n/i18n.js';
import { getRequestLanguage } from '../i18n/language.middleware.js';
import { redisErrorCode } from '../redis/redis.module.js';

const LOOP_TRACKED_STATUSES: ReadonlySet<number> = new Set([400, 409, 422]);

function routeTemplateOf(request: Request): string | null {
  const route: unknown = (request as { route?: unknown }).route;
  if (typeof route !== 'object' || route === null) return null;
  const path = (route as { path?: unknown }).path;
  return typeof path === 'string' && path.length > 0 ? path : null;
}

function bearerTokenPrefixOf(request: Request): string {
  const header = request.headers?.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return '';
  return header.slice(
    'Bearer '.length,
    'Bearer '.length + PAT_TOKEN_PREFIX_LENGTH,
  );
}

const DEFAULT_CODES: Partial<Record<number, ApiErrorCode>> = {
  [HttpStatus.BAD_REQUEST]: 'VALIDATION_ERROR',
  [HttpStatus.UNAUTHORIZED]: 'UNAUTHENTICATED',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.PAYLOAD_TOO_LARGE]: 'PAYLOAD_TOO_LARGE',
  [HttpStatus.UNSUPPORTED_MEDIA_TYPE]: 'UNSUPPORTED_MEDIA_TYPE',
};

/** Sentence for a Nest HttpException outside the default language (API B5.3). */
const HTTP_ERROR_KEYS: Partial<Record<ApiErrorCode, MessageKey>> = {
  VALIDATION_ERROR: 'errors:http.validationError',
  UNAUTHENTICATED: 'errors:http.unauthenticated',
  NOT_FOUND: 'errors:http.notFound',
  PAYLOAD_TOO_LARGE: 'errors:payloadTooLarge',
  UNSUPPORTED_MEDIA_TYPE: 'errors:unsupportedMediaType',
  MALFORMED_BODY: 'errors:malformedBody',
};
const INTERNAL_ERROR_KEY: MessageKey = 'errors:http.internalError';

interface BodyParserHttpError extends Error {
  status?: number;
  statusCode?: number;
  type?: string;
  expose?: boolean;
}

function isBodyParserError(err: unknown): err is BodyParserHttpError {
  if (typeof err !== 'object' || err === null || !(err instanceof Error)) {
    return false;
  }
  const candidate = err as BodyParserHttpError;
  const status = candidate.status ?? candidate.statusCode;
  return (
    candidate.expose === true &&
    typeof status === 'number' &&
    status >= 400 &&
    status < 500
  );
}

function mapBodyParserError(err: BodyParserHttpError): {
  statusCode: number;
  code: ApiErrorCode;
  messageKey: MessageKey;
} {
  const type = err.type ?? '';
  if (type === 'entity.too.large') {
    return {
      statusCode: HttpStatus.PAYLOAD_TOO_LARGE,
      code: 'PAYLOAD_TOO_LARGE',
      messageKey: 'errors:payloadTooLarge',
    };
  }
  if (type === 'charset.unsupported' || type === 'encoding.unsupported') {
    return {
      statusCode: HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      code: 'UNSUPPORTED_MEDIA_TYPE',
      messageKey: 'errors:unsupportedMediaType',
    };
  }
  const status = err.status ?? err.statusCode ?? HttpStatus.BAD_REQUEST;
  return {
    statusCode: status,
    code: 'MALFORMED_BODY',
    messageKey: 'errors:malformedBody',
  };
}

/**
 * Renders every error in the api-spec 2.1 shape.
 * Translates message and fields according to the request language.
 * Unknown errors become a generic 500 so stack traces and SQL never reach the client.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  constructor(@Optional() private readonly patShield?: PatRedisShieldService) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const requestId = request.requestId;
    const lang = getRequestLanguage(request);

    response.setHeader('Content-Language', lang);
    response.vary('Accept-Language');

    const body = this.toBody(exception, requestId, lang);
    if (body.statusCode >= 500) {
      this.logger.error(
        `Unhandled error requestId=${requestId}`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    if (this.shouldTrackPatLoopError(request, body)) {
      void this.trackPatLoopError(request, body, requestId).then(() => {
        this.writeResponse(response, body);
      });
      return;
    }
    this.writeResponse(response, body);
  }

  private writeResponse(response: Response, body: ApiErrorBody): void {
    if (body.retryAfterSeconds !== undefined) {
      response.setHeader('Retry-After', String(body.retryAfterSeconds));
    }
    response.status(body.statusCode).json(body);
  }

  private shouldTrackPatLoopError(
    request: Request,
    body: ApiErrorBody,
  ): boolean {
    if (this.patShield === undefined) return false;
    if (!LOOP_TRACKED_STATUSES.has(body.statusCode)) return false;
    const auth = request.auth;
    return (
      auth?.actorKind === 'agent' &&
      typeof auth.patId === 'string' &&
      auth.patId.length > 0 &&
      routeTemplateOf(request) !== null
    );
  }

  private async trackPatLoopError(
    request: Request,
    body: ApiErrorBody,
    requestId: string,
  ): Promise<void> {
    const auth = request.auth;
    const routeTemplate = routeTemplateOf(request);
    if (
      this.patShield === undefined ||
      auth?.actorKind !== 'agent' ||
      typeof auth.patId !== 'string' ||
      routeTemplate === null
    ) {
      return;
    }
    const method =
      typeof request.method === 'string' ? request.method.toUpperCase() : '';
    try {
      const tripped = await this.patShield.recordBusinessError({
        patId: auth.patId,
        method,
        routeTemplate,
        tokenPrefix: bearerTokenPrefixOf(request),
        errorCode: body.code,
        now: new Date(),
      });
      if (tripped) {
        this.logger.warn(
          `pat_shield.loop_tripped patId=${auth.patId} method=${method} route=${routeTemplate} code=${body.code} requestId=${requestId}`,
        );
      }
    } catch (error) {
      this.logger.warn(
        `pat_shield.loop_record_failed patId=${auth.patId} requestId=${requestId} code=${redisErrorCode(error)}`,
      );
    }
  }

  private toBody(
    exception: unknown,
    requestId: string,
    lang: Language,
  ): ApiErrorBody {
    if (exception instanceof ApiException) {
      const message = translateMessageRef(exception.messageRef, lang);
      const fields = resolveApiFields(exception.fieldErrors, lang);

      return {
        statusCode: exception.getStatus(),
        code: exception.code,
        message,
        requestId,
        ...(fields && { fields }),
        ...(exception.retryAfterSeconds !== undefined && {
          retryAfterSeconds: exception.retryAfterSeconds,
        }),
        ...(exception.count !== undefined && { count: exception.count }),
      };
    }
    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const code = DEFAULT_CODES[statusCode] ?? 'INTERNAL_ERROR';
      let message: string;
      if (statusCode >= 500) {
        message = translateMessageRef({ key: INTERNAL_ERROR_KEY }, lang);
      } else if (lang === DEFAULT_LANGUAGE) {
        message = exception.message;
      } else {
        message = translateMessageRef(
          { key: HTTP_ERROR_KEYS[code] ?? INTERNAL_ERROR_KEY },
          lang,
        );
      }
      return {
        statusCode,
        code,
        message,
        requestId,
      };
    }
    if (isBodyParserError(exception)) {
      const mapped = mapBodyParserError(exception);
      this.logger.warn(
        `http.body_rejected type=${exception.type ?? ''} status=${mapped.statusCode} requestId=${requestId}`,
      );
      return {
        statusCode: mapped.statusCode,
        code: mapped.code,
        message: translateMessageRef({ key: mapped.messageKey }, lang),
        requestId,
      };
    }
    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_ERROR',
      message: translateMessageRef({ key: INTERNAL_ERROR_KEY }, lang),
      requestId,
    };
  }
}
