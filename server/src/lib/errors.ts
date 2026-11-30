export class HttpError extends Error {
  constructor(public status: number, message: string, public code = "error", public details?: unknown) {
    super(message);
  }
}

export const badRequest = (msg: string, details?: unknown) => new HttpError(400, msg, "bad_request", details);
export const unauthorized = (msg = "Authentication required") => new HttpError(401, msg, "unauthorized");
export const forbidden = (msg = "You don't have permission to do that") => new HttpError(403, msg, "forbidden");
// Used for cross-tenant access too, so the response doesn't confirm the record exists.
export const notFound = (msg = "Not found") => new HttpError(404, msg, "not_found");
