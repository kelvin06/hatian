export interface Env {
  DB: D1Database;
  /** Worker secret. Setup and admin recovery are refused while it is missing or empty. */
  SETUP_TOKEN?: string;
}

export interface SessionUser {
  id: number;
  username: string;
  displayName: string;
  isAdmin: boolean;
}

export type AppEnv = {
  Bindings: Env;
  Variables: { user: SessionUser };
};
