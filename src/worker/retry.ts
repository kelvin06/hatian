import { errors } from './errors';

const ATTEMPTS = 5;

/**
 * For guarded writes. `attempt` reads fresh state, authorizes, validates and writes with the same
 * conditions inside the statements. It returns null when the state changed in between and nothing
 * was written; the next run then reports the real reason (404, 403, 409, 400) or succeeds.
 */
export async function retryGuarded<T>(attempt: () => Promise<T | null>): Promise<T> {
  for (let i = 0; i < ATTEMPTS; i += 1) {
    const result = await attempt();
    if (result !== null) return result;
  }
  throw errors.changedMeanwhile();
}
