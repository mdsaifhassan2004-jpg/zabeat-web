export class AppError extends Error {
  constructor(statusCode, code, message, details = undefined) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message, code = 'BAD_REQUEST', details) => new AppError(400, code, message, details);
export const unauthorized = (message = 'Authentication required', code = 'UNAUTHORIZED') => new AppError(401, code, message);
export const forbidden = (message = 'You do not have permission to perform this action', code = 'FORBIDDEN') => new AppError(403, code, message);
export const notFound = (message = 'Resource not found', code = 'NOT_FOUND') => new AppError(404, code, message);
export const conflict = (message, code = 'CONFLICT', details) => new AppError(409, code, message, details);
export const unprocessable = (message, code = 'VALIDATION_ERROR', details) => new AppError(422, code, message, details);
export const tooManyRequests = (message = 'Too many requests. Please try again later.') => new AppError(429, 'RATE_LIMITED', message);
export const serviceUnavailable = (message, code = 'SERVICE_UNAVAILABLE', details) => new AppError(503, code, message, details);
