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
  validation: (fields?: Record<string, string>, message = 'Paki-check ang mga field na may error.') =>
    new ApiError(400, 'validation', message, fields),
  unauthorized: () => new ApiError(401, 'unauthorized', 'Please log in.'),
  badCredentials: () => new ApiError(401, 'bad_credentials', 'Mali ang username o password.'),
  forbidden: () => new ApiError(403, 'forbidden', 'Hindi mo ito puwedeng gawin.'),
  badToken: () => new ApiError(403, 'bad_token', 'Mali ang setup key.'),
  notFound: (message = 'Not found.') => new ApiError(404, 'not_found', message),
  setupDone: () => new ApiError(409, 'setup_done', 'Tapos na ang setup.'),
  usernameTaken: () => new ApiError(409, 'username_taken', 'Taken na ang username. Pumili ng iba.', { username: 'Taken na ang username. Pumili ng iba.' }),
  rideClosed: () => new ApiError(409, 'ride_closed', 'Closed na ang ride na ito.'),
  rideHasExpenses: () => new ApiError(409, 'ride_has_expenses', 'Hindi puwedeng i-delete: may expenses ang ride na ito.'),
  memberHasExpenses: () =>
    new ApiError(409, 'member_has_expenses', 'Hindi puwedeng i-remove: may in-add siyang expense, o kasama siya sa hati sa ride na ito.'),
  changedMeanwhile: () => new ApiError(409, 'conflict', 'May ibang nag-change nito. Try ulit.'),
  linkInvalid: () => new ApiError(410, 'link_invalid', 'Hindi na valid ang link na ito. Humingi ng bago sa admin.'),
  locked: () => new ApiError(429, 'locked', 'Masyadong maraming tries. Try ulit after 15 minutes.'),
  rateLimited: () => new ApiError(429, 'rate_limited', 'Masyadong maraming tries. Try ulit after 10 minutes.'),
};
