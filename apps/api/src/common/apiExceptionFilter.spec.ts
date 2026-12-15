import {
  type ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import type { PatRedisShieldService } from '../aiAgents/patRedisShield.service.js';
import { ApiException } from './apiException.js';
import { ApiExceptionFilter } from './apiExceptionFilter.js';

function makeFilterResponse(): Partial<Response> {
  return {
    status: vi.fn().mockReturnThis(),
    setHeader: vi.fn(),
    vary: vi.fn(),
    json: vi.fn(),
  };
}

function createMockHost(
  req: Partial<Request>,
  res: Partial<Response>,
): ArgumentsHost {
  return {
    switchToHttp: () => ({
      getRequest: () => req as Request,
      getResponse: () => res as Response,
      getNext: vi.fn(),
    }),
  } as unknown as ArgumentsHost;
}

describe('ApiExceptionFilter (API B2.1, B4, B5.1, B5.3, INV-05, INV-07, AC-16)', () => {
  it('renders ApiException in English when no Accept-Language or en is provided', () => {
    const filter = new ApiExceptionFilter();
    const req: Partial<Request> = {
      requestId: 'req-123',
      headers: { 'accept-language': 'en-US,en;q=0.9' },
    };
    let jsonResult: unknown;
    let statusCode: number | undefined;
    const headersSet: Record<string, string> = {};
    const res: Partial<Response> = {
      status: vi.fn().mockImplementation((code: number) => {
        statusCode = code;
        return res;
      }),
      setHeader: vi.fn().mockImplementation((name: string, val: string) => {
        headersSet[name] = val;
      }),
      vary: vi.fn(),
      json: vi.fn().mockImplementation((val: unknown) => {
        jsonResult = val;
        return res;
      }),
    };

    const ex = new ApiException(
      HttpStatus.BAD_REQUEST,
      'VALIDATION_ERROR',
      { key: 'errors:checkHighlightedFields' },
      {
        fields: {
          email: { libraryText: 'email must be an email' },
          role: { key: 'common:roles.workspace.admin' },
        },
      },
    );

    // INV-07: Error.message is always in English
    expect(ex.message).toBe('Check the highlighted fields');

    filter.catch(ex, createMockHost(req, res));

    expect(statusCode).toBe(400);
    expect(headersSet['Content-Language']).toBe('en');
    expect(res.vary).toHaveBeenCalledWith('Accept-Language');
    expect(jsonResult).toEqual({
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: 'Check the highlighted fields',
      requestId: 'req-123',
      fields: {
        email: 'email must be an email',
        role: 'Admin',
      },
    });
  });

  it('renders ApiException in Vietnamese when Accept-Language is vi', () => {
    const filter = new ApiExceptionFilter();
    const req: Partial<Request> = {
      requestId: 'req-456',
      headers: { 'accept-language': 'vi-VN,vi;q=0.9' },
    };
    let jsonResult: unknown;
    const headersSet: Record<string, string> = {};
    const res: Partial<Response> = {
      status: vi.fn().mockReturnThis(),
      setHeader: vi.fn().mockImplementation((name: string, val: string) => {
        headersSet[name] = val;
      }),
      vary: vi.fn(),
      json: vi.fn().mockImplementation((val: unknown) => {
        jsonResult = val;
      }),
    };

    const ex = new ApiException(
      HttpStatus.BAD_REQUEST,
      'VALIDATION_ERROR',
      { key: 'errors:checkHighlightedFields' },
      {
        fields: {
          email: { libraryText: 'email must be an email' },
          role: { key: 'common:roles.workspace.admin' },
        },
      },
    );

    filter.catch(ex, createMockHost(req, res));

    expect(headersSet['Content-Language']).toBe('vi');
    expect(jsonResult).toEqual({
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: 'Kiểm tra các trường được đánh dấu',
      requestId: 'req-456',
      fields: {
        email: 'Dữ liệu gửi lên không hợp lệ',
        role: 'Admin',
      },
    });
  });

  it('maps HttpException per API B5.3 for English and Vietnamese', () => {
    const filter = new ApiExceptionFilter();
    const resEn: Partial<Response> = {
      status: vi.fn().mockReturnThis(),
      setHeader: vi.fn(),
      vary: vi.fn(),
      json: vi.fn(),
    };
    const reqEn: Partial<Request> = {
      requestId: 'req-en',
      headers: {},
    };

    filter.catch(
      new HttpException('Cannot GET /api/foo', HttpStatus.NOT_FOUND),
      createMockHost(reqEn, resEn),
    );
    expect(resEn.json).toHaveBeenCalledWith({
      statusCode: 404,
      code: 'NOT_FOUND',
      message: 'Cannot GET /api/foo',
      requestId: 'req-en',
    });

    const resVi: Partial<Response> = {
      status: vi.fn().mockReturnThis(),
      setHeader: vi.fn(),
      vary: vi.fn(),
      json: vi.fn(),
    };
    const reqVi: Partial<Request> = {
      requestId: 'req-vi',
      headers: { 'accept-language': 'vi' },
    };

    filter.catch(
      new HttpException('Cannot GET /api/foo', HttpStatus.NOT_FOUND),
      createMockHost(reqVi, resVi),
    );
    expect(resVi.json).toHaveBeenCalledWith({
      statusCode: 404,
      code: 'NOT_FOUND',
      message: 'Không tìm thấy nội dung bạn cần',
      requestId: 'req-vi',
    });
  });

  it('logs unhandled 5xx errors in English without header values (INV-07, AC-16)', () => {
    const filter = new ApiExceptionFilter();
    const loggerSpy = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});

    const acceptLanguageHeader = 'vi;q=1.0,fr;q=0.5';
    const req: Partial<Request> = {
      requestId: 'req-crash-789',
      headers: { 'accept-language': acceptLanguageHeader },
    };
    const res: Partial<Response> = {
      status: vi.fn().mockReturnThis(),
      setHeader: vi.fn(),
      vary: vi.fn(),
      json: vi.fn(),
    };

    const crashError = new Error('Database connection failed');
    filter.catch(crashError, createMockHost(req, res));

    expect(loggerSpy).toHaveBeenCalled();
    const [logMessage, logStack] = loggerSpy.mock.calls[0] as [string, string];

    // Log message and stack must be in English
    expect(logMessage).toContain('Unhandled error requestId=req-crash-789');
    expect(logStack).toContain('Database connection failed');

    // Header value must NOT be logged
    expect(logMessage).not.toContain(acceptLanguageHeader);
    expect(logStack).not.toContain(acceptLanguageHeader);

    loggerSpy.mockRestore();
  });

  describe('PAT error-loop tracking (TC11, TC13)', () => {
    it('records 400/409/422 agent failures with the route template, method, error code and token prefix', async () => {
      const recordBusinessError = vi.fn(
        async (_params: Record<string, unknown>) => false,
      );
      const shield = {
        recordBusinessError,
      } as unknown as PatRedisShieldService;
      const filter = new ApiExceptionFilter(shield);
      const res = makeFilterResponse();
      const req: Partial<Request> = {
        requestId: 'req-loop-1',
        method: 'POST',
        url: '/api/workspaces/ws-a/projects/OPS/work-items',
        route: {
          path: '/api/workspaces/:slug/projects/:identifier/work-items',
        },
        headers: {
          'accept-language': 'en',
          authorization:
            'Bearer op_pat_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        },
        auth: {
          actorKind: 'agent',
          userId: 'agent-1',
          ownerUserId: 'owner-1',
          patId: 'pat-1',
          isResetOnly: false,
          isInstanceAdmin: false,
        },
      } as Partial<Request>;

      filter.catch(
        new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', {
          key: 'errors:checkHighlightedFields',
        }),
        createMockHost(req, res),
      );

      await vi.waitFor(() =>
        expect(recordBusinessError).toHaveBeenCalledTimes(1),
      );
      expect(recordBusinessError).toHaveBeenCalledWith(
        expect.objectContaining({
          patId: 'pat-1',
          method: 'POST',
          routeTemplate:
            '/api/workspaces/:slug/projects/:identifier/work-items',
          tokenPrefix: 'op_pat_aaaaaaaa',
          errorCode: 'VALIDATION_ERROR',
        }),
      );
      expect(recordBusinessError.mock.calls[0]![0]).toMatchObject({
        now: expect.any(Date),
      });
      await vi.waitFor(() =>
        expect(res.json).toHaveBeenCalledWith(
          expect.objectContaining({ code: 'VALIDATION_ERROR' }),
        ),
      );
    });

    it('ignores non-tracked statuses, human requests, and Redis errors without breaking the response', async () => {
      const recordBusinessError = vi.fn(
        async (_params: Record<string, unknown>) => {
          throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' });
        },
      );
      const shield = {
        recordBusinessError,
      } as unknown as PatRedisShieldService;
      const filter = new ApiExceptionFilter(shield);
      const warnSpy = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => {});

      const humanRes = makeFilterResponse();
      const humanReq: Partial<Request> = {
        requestId: 'req-human',
        method: 'POST',
        route: { path: '/api/auth/sign-in' },
        headers: { 'accept-language': 'en' },
        auth: {
          actorKind: 'human',
          userId: 'user-1',
          ownerUserId: null,
          patId: null,
          isResetOnly: false,
          isInstanceAdmin: false,
        },
      } as Partial<Request>;
      filter.catch(
        new ApiException(HttpStatus.BAD_REQUEST, 'VALIDATION_ERROR', {
          key: 'errors:checkHighlightedFields',
        }),
        createMockHost(humanReq, humanRes),
      );
      expect(recordBusinessError).not.toHaveBeenCalled();
      expect(humanRes.json).toHaveBeenCalled();

      const notFoundRes = makeFilterResponse();
      const notFoundReq: Partial<Request> = {
        requestId: 'req-404',
        method: 'GET',
        route: { path: '/api/workspaces/:slug' },
        headers: { 'accept-language': 'en' },
        auth: {
          actorKind: 'agent',
          userId: 'agent-1',
          ownerUserId: 'owner-1',
          patId: 'pat-1',
          isResetOnly: false,
          isInstanceAdmin: false,
        },
      } as Partial<Request>;
      filter.catch(
        new ApiException(HttpStatus.NOT_FOUND, 'NOT_FOUND', {
          key: 'errors:http.notFound',
        }),
        createMockHost(notFoundReq, notFoundRes),
      );
      expect(recordBusinessError).not.toHaveBeenCalled();
      expect(notFoundRes.json).toHaveBeenCalled();

      const failingRes = makeFilterResponse();
      filter.catch(
        new ApiException(HttpStatus.CONFLICT, 'WORK_ITEM_REQUEST_REUSED', {
          key: 'workItem:errors.requestReused',
        }),
        createMockHost(notFoundReq, failingRes),
      );
      await vi.waitFor(() => expect(failingRes.json).toHaveBeenCalled());
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('pat_shield.loop_record_failed patId=pat-1'),
      );
      warnSpy.mockRestore();
    });
  });

  describe('body-parser http-errors mapping (API B2.2, INV-16, AC-33, AC-36)', () => {
    function makeHttpError(
      status: number,
      type?: string,
      message = 'body error',
    ): Error {
      const err = new Error(message) as Error & {
        status: number;
        statusCode: number;
        type?: string;
        expose: boolean;
      };
      err.status = status;
      err.statusCode = status;
      err.type = type;
      err.expose = true;
      return err;
    }

    it('maps entity.too.large to 413 PAYLOAD_TOO_LARGE and logs warn', () => {
      const filter = new ApiExceptionFilter();
      const warnSpy = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => {});
      const errorSpy = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => {});

      let jsonResult: unknown;
      let statusCode: number | undefined;
      const res: Partial<Response> = {
        status: vi.fn().mockImplementation((code: number) => {
          statusCode = code;
          return res;
        }),
        setHeader: vi.fn(),
        vary: vi.fn(),
        json: vi.fn().mockImplementation((val: unknown) => {
          jsonResult = val;
          return res;
        }),
      };
      const req: Partial<Request> = {
        requestId: 'req-large',
        headers: { 'accept-language': 'en' },
      };

      const err = makeHttpError(
        413,
        'entity.too.large',
        'request entity too large',
      );
      filter.catch(err, createMockHost(req, res));

      expect(statusCode).toBe(413);
      expect(jsonResult).toEqual({
        statusCode: 413,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'The request is too large.',
        requestId: 'req-large',
      });
      expect(warnSpy).toHaveBeenCalledWith(
        'http.body_rejected type=entity.too.large status=413 requestId=req-large',
      );
      expect(errorSpy).not.toHaveBeenCalled();

      warnSpy.mockRestore();
      errorSpy.mockRestore();
    });

    it('translates PAYLOAD_TOO_LARGE message according to Accept-Language', () => {
      const filter = new ApiExceptionFilter();
      vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});

      let jsonResult: unknown;
      const res: Partial<Response> = {
        status: vi.fn().mockReturnThis(),
        setHeader: vi.fn(),
        vary: vi.fn(),
        json: vi.fn().mockImplementation((val: unknown) => {
          jsonResult = val;
          return res;
        }),
      };
      const reqVi: Partial<Request> = {
        requestId: 'req-large-vi',
        headers: { 'accept-language': 'vi' },
      };

      const err = makeHttpError(413, 'entity.too.large');
      filter.catch(err, createMockHost(reqVi, res));

      expect(jsonResult).toEqual({
        statusCode: 413,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Yêu cầu quá lớn.',
        requestId: 'req-large-vi',
      });
    });

    it('maps charset.unsupported and encoding.unsupported to 415 UNSUPPORTED_MEDIA_TYPE', () => {
      const filter = new ApiExceptionFilter();
      vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});

      let jsonResult: unknown;
      let statusCode: number | undefined;
      const res: Partial<Response> = {
        status: vi.fn().mockImplementation((code: number) => {
          statusCode = code;
          return res;
        }),
        setHeader: vi.fn(),
        vary: vi.fn(),
        json: vi.fn().mockImplementation((val: unknown) => {
          jsonResult = val;
          return res;
        }),
      };
      const req: Partial<Request> = {
        requestId: 'req-encoding',
        headers: { 'accept-language': 'en' },
      };

      const err = makeHttpError(
        415,
        'encoding.unsupported',
        'unsupported content encoding',
      );
      filter.catch(err, createMockHost(req, res));

      expect(statusCode).toBe(415);
      expect(jsonResult).toEqual({
        statusCode: 415,
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: "This request format isn't supported.",
        requestId: 'req-encoding',
      });
    });

    it('maps other 4xx body-parser errors to MALFORMED_BODY with original status', () => {
      const filter = new ApiExceptionFilter();
      vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});

      let jsonResult: unknown;
      let statusCode: number | undefined;
      const res: Partial<Response> = {
        status: vi.fn().mockImplementation((code: number) => {
          statusCode = code;
          return res;
        }),
        setHeader: vi.fn(),
        vary: vi.fn(),
        json: vi.fn().mockImplementation((val: unknown) => {
          jsonResult = val;
          return res;
        }),
      };
      const req: Partial<Request> = {
        requestId: 'req-gzip',
        headers: { 'accept-language': 'en' },
      };

      // Decompression error / broken gzip (type is undefined or zlib error)
      const err = makeHttpError(400, undefined, 'incorrect header check');
      filter.catch(err, createMockHost(req, res));

      expect(statusCode).toBe(400);
      expect(jsonResult).toEqual({
        statusCode: 400,
        code: 'MALFORMED_BODY',
        message: "The request couldn't be read.",
        requestId: 'req-gzip',
      });
    });
  });
});
