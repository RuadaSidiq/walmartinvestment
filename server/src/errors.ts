export class AppError extends Error {
  status: number; code: string; extra?: unknown;
  constructor(status: number, code: string, message: string, extra?: unknown) { super(message); this.status = status; this.code = code; this.extra = extra; }
}
export const bad = (m: string, code = 'invalid') => new AppError(400, code, m);
export const denied = (m = 'You do not have permission to do that.') => new AppError(403, 'forbidden', m);
export const missing = (m = 'Not found.') => new AppError(404, 'not_found', m);
export const conflict = (m: string, code = 'conflict') => new AppError(409, code, m);
