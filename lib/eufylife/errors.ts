'use strict';

/** Login was rejected — bad credentials or revoked access. */
export class EufyLifeAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EufyLifeAuthError';
  }
}

/** Any other API failure (network errors are thrown as-is by fetch). */
export class EufyLifeApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'EufyLifeApiError';
    this.status = status;
  }
}
