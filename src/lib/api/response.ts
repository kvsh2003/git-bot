import crypto from "crypto";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { logger } from "@/lib/logger";
import { AppError } from "@/lib/errors";
import type { ApiErrorResponse, ApiSuccessResponse } from "@/types";

export { AppError };

export function getCorrelationId(headers?: Headers): string {
  return headers?.get("x-correlation-id") || crypto.randomUUID();
}

export function apiSuccess<T>(
  data: T,
  status = 200,
  meta?: ApiSuccessResponse<T>["meta"]
): NextResponse<ApiSuccessResponse<T>> {
  const correlationId = meta?.correlationId || crypto.randomUUID();
  const res = NextResponse.json<ApiSuccessResponse<T>>(
    {
      success: true,
      data,
      meta: { ...meta, correlationId },
    },
    { status }
  );
  res.headers.set("x-correlation-id", correlationId);
  return res;
}

export function apiError(
  status: number,
  code: string,
  message: string,
  details?: unknown,
  correlationId?: string
): NextResponse<ApiErrorResponse> {
  const corrId = correlationId || crypto.randomUUID();
  const res = NextResponse.json<ApiErrorResponse>(
    {
      success: false,
      error: {
        code,
        message,
        ...(details !== undefined ? { details } : {}),
      },
      meta: { correlationId: corrId },
    },
    { status }
  );
  res.headers.set("x-correlation-id", corrId);
  return res;
}

export function handleRouteError(err: unknown, correlationId?: string): NextResponse<ApiErrorResponse> {
  const corrId = correlationId || crypto.randomUUID();

  if (err instanceof AppError) {
    return apiError(err.statusCode, err.code, err.message, err.details, corrId);
  }

  if (err instanceof ZodError) {
    return apiError(
      400,
      "VALIDATION_ERROR",
      "Request validation failed",
      err.issues.map((i) => ({
        path: i.path.join("."),
        message: i.message,
      })),
      corrId
    );
  }

  logger.error(
    {
      correlationId: corrId,
      err: err instanceof Error ? { name: err.name, message: err.message } : String(err),
    },
    "Unhandled API route error"
  );

  return apiError(
    500,
    "INTERNAL_SERVER_ERROR",
    "An unexpected internal error occurred",
    undefined,
    corrId
  );
}

