'use strict';

export const API_BASE = 'https://api.eufylife.com';

// Extracted from the EufyLife mobile app; shared by all users of the
// reverse-engineered API (same values as the Home Assistant integration).
export const CLIENT_ID = 'eufy-app';
export const CLIENT_SECRET = '8FHf22gaTKu7MZXqz5zytw';

export const LOGIN_USER_AGENT = 'EufyLife-iOS-3.3.7';
export const DATA_USER_AGENT = 'Eufylife-iOS-3.3.7-281';

/** Default token lifetime (30 days) when the API omits expires_in. */
export const DEFAULT_EXPIRES_IN_SECONDS = 2592000;

/** Re-login this long before the token actually expires. */
export const TOKEN_EXPIRY_BUFFER_MS = 5 * 60 * 1000;

export const REQUEST_TIMEOUT_MS = 30000;

export const MS_PER_MINUTE = 60 * 1000;

export const KG_PER_LB = 0.45359237;
