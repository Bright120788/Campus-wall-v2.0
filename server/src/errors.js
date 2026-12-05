export class ApiError extends Error {
  constructor(status, code, message, details = undefined) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function assert(condition, status, code, message, details) {
  if (!condition) throw new ApiError(status, code, message, details);
}

export function errorBody(error, code, message, details) {
  // Accept either an error-like object or the legacy (status, code, message,
  // details) argument list used by a few middleware call sites.
  const source =
    typeof error === 'number'
      ? { code, message, details }
      : error && typeof error === 'object'
        ? error
        : {};
  return {
    error: {
      code: source.code || 'INTERNAL_ERROR',
      message: source.message || '服务器开小差了，请稍后再试。',
      ...(source.details !== undefined ? { details: source.details } : {}),
    },
  };
}
