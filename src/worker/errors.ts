export type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 410 | 429 | 500;

export class ApiError extends Error {
  constructor(
    readonly status: ErrorStatus,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
  }

  toBody() {
    return { error: { code: this.code, message: this.message, ...(this.fields && { fields: this.fields }) } };
  }
}

export const errors = {
  validation: (fields?: Record<string, string>, message = 'Check the highlighted fields.') =>
    new ApiError(400, 'validation', message, fields),
  unauthorized: () => new ApiError(401, 'unauthorized', 'Please log in.'),
  badCredentials: () => new ApiError(401, 'bad_credentials', 'Wrong username or password.'),
  forbidden: () => new ApiError(403, 'forbidden', "You're not allowed to do that."),
  badToken: () => new ApiError(403, 'bad_token', 'That setup key is not correct.'),
  notFound: (message = 'Not found.') => new ApiError(404, 'not_found', message),
  setupDone: () => new ApiError(409, 'setup_done', 'Setup is already done.'),
  usernameTaken: () => new ApiError(409, 'username_taken', 'Username is taken.', { username: 'Username is taken.' }),
  rideClosed: () => new ApiError(409, 'ride_closed', 'This ride is closed.'),
  rideHasExpenses: () => new ApiError(409, 'ride_has_expenses', "Can't delete: this ride has expenses."),
  memberHasExpenses: () =>
    new ApiError(409, 'member_has_expenses', "Can't remove: this member has expenses in this ride."),
  changedMeanwhile: () => new ApiError(409, 'conflict', 'This was changed by someone else. Try again.'),
  linkInvalid: () => new ApiError(410, 'link_invalid', 'This link is no longer valid. Ask the admin for a new one.'),
  locked: () => new ApiError(429, 'locked', 'Too many tries. Try again in 15 minutes.'),
  rateLimited: () => new ApiError(429, 'rate_limited', 'Too many tries. Try again in 10 minutes.'),
};
