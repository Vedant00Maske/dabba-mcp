// Uniform error shape (PLAN.md 10): { error: { code, message, details, retryable } } + request id.
import type { FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';

export function registerErrorHandling(app: FastifyInstance) {
  app.setErrorHandler((err, request, reply) => {
    if (err instanceof AppError) {
      if (err.status === 429 && typeof err.details.retry_after_seconds === 'number') {
        reply.header('retry-after', String(err.details.retry_after_seconds));
      }
      return reply.status(err.status).send({ ...err.toJSON(), request_id: request.id });
    }
    if (err instanceof ZodError) {
      return reply.status(400).send({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Some fields are missing or invalid.',
          details: {
            issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
          },
          retryable: false,
        },
        request_id: request.id,
      });
    }
    const e = err as { statusCode?: number; code?: string; message?: string };
    if (e.statusCode && e.statusCode < 500) {
      const code =
        e.statusCode === 413
          ? 'BODY_TOO_LARGE'
          : e.statusCode === 415
            ? 'UNSUPPORTED_MEDIA_TYPE'
            : 'BAD_REQUEST';
      return reply.status(e.statusCode).send({
        error: { code, message: e.message ?? 'Bad request', details: {}, retryable: false },
        request_id: request.id,
      });
    }
    request.log.error({ err }, 'unhandled error');
    return reply.status(500).send({
      error: {
        code: 'INTERNAL',
        message: 'Something went wrong on our side.',
        details: {},
        retryable: true,
      },
      request_id: request.id,
    });
  });
  app.setNotFoundHandler((request, reply) =>
    reply.status(404).send({
      error: { code: 'NOT_FOUND', message: 'No such route.', details: {}, retryable: false },
      request_id: request.id,
    }),
  );
}
