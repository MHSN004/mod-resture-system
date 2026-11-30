import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';

/** Turns database errors into clean HTTP errors; never leaks SQL or stack traces. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();

    if (exception instanceof HttpException) {
      const body = exception.getResponse();
      res.status(exception.getStatus()).json(typeof body === 'string' ? { statusCode: exception.getStatus(), message: body } : body);
      return;
    }

    const mapped = mapPrismaError(exception);
    if (mapped) {
      res.status(mapped.status).json({ statusCode: mapped.status, message: mapped.message });
      return;
    }

    this.logger.error(exception instanceof Error ? exception.stack ?? exception.message : String(exception));
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ statusCode: 500, message: 'Something went wrong' });
  }
}

function mapPrismaError(e: unknown): { status: number; message: string } | null {
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    switch (e.code) {
      case 'P2002': {
        const target = (e.meta?.target as string[] | string | undefined) ?? '';
        const field = Array.isArray(target) ? target.join(', ') : target;
        return { status: HttpStatus.CONFLICT, message: field ? `Already exists: ${field}` : 'Already exists' };
      }
      case 'P2025':
        return { status: HttpStatus.NOT_FOUND, message: 'Record not found' };
      case 'P2003':
        return { status: HttpStatus.BAD_REQUEST, message: 'Related record not found or still in use' };
      case 'P2004':
      case 'P2010':
        break;
      default:
        return null;
    }
  }
  if (e instanceof Prisma.PrismaClientKnownRequestError || e instanceof Prisma.PrismaClientUnknownRequestError) {
    const msg = e.message;
    if (msg.includes('cross-tenant') || msg.includes('violates check constraint') || msg.includes('check_violation')) {
      return { status: HttpStatus.BAD_REQUEST, message: 'Request breaks a data rule' };
    }
    if (msg.includes('append-only') || msg.includes('is frozen')) {
      return { status: HttpStatus.CONFLICT, message: 'This record can no longer be changed' };
    }
    if (msg.includes('row-level security')) {
      return { status: HttpStatus.FORBIDDEN, message: 'Not allowed' };
    }
  }
  return null;
}
