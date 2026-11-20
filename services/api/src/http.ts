import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from "@nestjs/common";
import type { Response } from "express";

const errors = {
  400: ["INVALID_REQUEST", "The request is invalid."],
  401: ["UNAUTHENTICATED", "Bearer authentication is required."],
  403: ["FORBIDDEN", "Scene access denied."],
  404: ["NOT_FOUND", "Scene or route not found."],
  412: ["REVISION_MISMATCH", "The submitted revision is out of date."],
  422: ["VALIDATION_FAILED", "The scene snapshot does not match its schema."],
  428: ["REVISION_REQUIRED", "If-Match is required."],
  429: ["RATE_LIMITED", "Too many requests."],
  500: ["INTERNAL_ERROR", "An unexpected server error occurred."],
  503: ["SERVICE_UNAVAILABLE", "Mock SSO is unavailable."],
} as const;

type ErrorStatus = keyof typeof errors;

export function failure(status: ErrorStatus): HttpException {
  return new HttpException(errors[status][1], status);
}

function isErrorStatus(status: number): status is ErrorStatus {
  return Object.hasOwn(errors, status);
}

@Catch()
export class ApiErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiErrorFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const requestedStatus = exception instanceof HttpException ? exception.getStatus() : 500;
    const status = isErrorStatus(requestedStatus)
      ? requestedStatus
      : requestedStatus < 500
        ? 400
        : 500;

    if (status === 500) {
      this.logger.error(exception instanceof Error ? exception.name : "Unknown error");
    }
    const [code, message] = errors[status];
    response.status(status).set("Cache-Control", "no-store").json({ code, message });
  }
}
