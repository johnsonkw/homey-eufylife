'use strict';

import {
  API_BASE,
  CLIENT_ID,
  CLIENT_SECRET,
  DATA_USER_AGENT,
  DEFAULT_EXPIRES_IN_SECONDS,
  LOGIN_USER_AGENT,
  REQUEST_TIMEOUT_MS,
  TOKEN_EXPIRY_BUFFER_MS,
} from './constants';
import { EufyLifeApiError, EufyLifeAuthError } from './errors';
import {
  DeviceDataRecord,
  DeviceDataResponse,
  EufyAccount,
  EufyCustomer,
  LoginResponse,
  Logger,
  WeighIn,
} from './types';

export interface EufyLifeClientOptions {
  account: EufyAccount;
  /** Called whenever the token is (re)issued so the caller can persist it. */
  onAccount?: (account: EufyAccount) => Promise<void> | void;
  logger?: Logger;
}

/**
 * Client for the reverse-engineered EufyLife cloud API.
 * Tokens live ~30 days; an expired or rejected token is silently renewed
 * by re-logging in with the stored credentials.
 */
export class EufyLifeClient {

  private readonly account: EufyAccount;
  private readonly onAccount?: (account: EufyAccount) => Promise<void> | void;
  private loginPromise?: Promise<EufyCustomer[]>;
  logger: Logger;

  constructor(options: EufyLifeClientOptions) {
    this.account = options.account;
    this.onAccount = options.onAccount;
    this.logger = options.logger ?? (() => {});
  }

  /** Logs in with email/password. Returns the family member profiles. */
  async login(): Promise<EufyCustomer[]> {
    // Serialize concurrent logins (multiple devices poll independently).
    if (!this.loginPromise) {
      this.loginPromise = this.doLogin().finally(() => {
        this.loginPromise = undefined;
      });
    }
    return this.loginPromise;
  }

  private async doLogin(): Promise<EufyCustomer[]> {
    this.logger('Logging in to EufyLife');
    const res = await fetch(`${API_BASE}/v1/user/v2/email/login`, {
      method: 'POST',
      headers: {
        'Accept': '*/*',
        'Accept-Language': 'en-US,en;q=0.9',
        'User-Agent': LOGIN_USER_AGENT,
        'Category': 'Health',
        'Language': 'en',
        'Timezone': 'UTC',
        'Country': 'US',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
        email: this.account.email,
        password: this.account.password,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new EufyLifeApiError(res.status, `EufyLife login failed (HTTP ${res.status}): ${text}`);
    }

    const data = (await res.json()) as LoginResponse;
    if (data.res_code !== 1 || !data.access_token || !data.user_id) {
      throw new EufyLifeAuthError(data.message || `Login rejected (res_code ${data.res_code})`);
    }

    this.account.accessToken = data.access_token;
    this.account.userId = data.user_id;
    this.account.expiresAt = Date.now() + (data.expires_in ?? DEFAULT_EXPIRES_IN_SECONDS) * 1000;
    if (this.onAccount) await this.onAccount(this.account);

    this.logger(`EufyLife login OK, ${data.customers?.length ?? 0} profile(s), token valid until ${new Date(this.account.expiresAt).toISOString()}`);
    return data.customers ?? [];
  }

  private async ensureToken(): Promise<void> {
    const { accessToken, expiresAt } = this.account;
    if (!accessToken || !expiresAt || expiresAt - Date.now() < TOKEN_EXPIRY_BUFFER_MS) {
      await this.login();
    }
  }

  /**
   * Fetches weigh-ins for all family members, oldest first.
   * Without `afterSeconds` the API returns the full history.
   */
  async getWeighIns(afterSeconds?: number): Promise<WeighIn[]> {
    await this.ensureToken();

    const path = afterSeconds != null
      ? `/v1/device/data?after=${Math.floor(afterSeconds)}`
      : '/v1/device/data';

    let data = await this.fetchDeviceData(path);
    if (data.res_code !== 1) {
      // Token may have been revoked server-side; re-login once and retry.
      this.logger(`Device data returned res_code ${data.res_code} (${data.message ?? 'no message'}), re-authenticating`);
      await this.login();
      data = await this.fetchDeviceData(path);
      if (data.res_code !== 1) {
        throw new EufyLifeApiError(200, `EufyLife device data error: res_code ${data.res_code} (${data.message ?? 'no message'})`);
      }
    }

    return (data.data ?? [])
      .map((record) => parseRecord(record))
      .filter((w): w is WeighIn => w !== null)
      .sort((a, b) => a.timestamp - b.timestamp);
  }

  private async fetchDeviceData(path: string): Promise<DeviceDataResponse> {
    const res = await fetch(`${API_BASE}${path}`, {
      headers: {
        'Accept': '*/*',
        'Accept-Language': 'en-US,en;q=0.9',
        'User-Agent': DATA_USER_AGENT,
        'Uid': this.account.userId ?? '',
        'Token': this.account.accessToken ?? '',
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (res.status === 401 || res.status === 403) {
      // Map to a res_code failure so the caller's single re-login retry kicks in.
      return { res_code: -1, message: `HTTP ${res.status}` };
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new EufyLifeApiError(res.status, `EufyLife API error ${res.status} on ${path}: ${text}`);
    }
    return (await res.json()) as DeviceDataResponse;
  }
}

/** Converts a raw API record into a WeighIn; null when it holds no usable measurement. */
function parseRecord(record: DeviceDataRecord): WeighIn | null {
  const scale = record.scale_data;
  const timestamp = record.update_time ?? record.create_time;
  if (!record.customer_id || !scale || !timestamp) return null;

  const weightDecigrams = numberOrUndefined(scale.weight);
  if (weightDecigrams == null || weightDecigrams <= 0) return null;

  return {
    customerId: record.customer_id,
    deviceId: record.device_id,
    productCode: record.product_code,
    timestamp,
    weightKg: weightDecigrams / 10,
    bodyFat: numberOrUndefined(scale.body_fat),
    muscleMassKg: numberOrUndefined(scale.muscle_mass),
    bmi: numberOrUndefined(scale.bmi),
    bodyWater: numberOrUndefined(scale.water),
    boneMassKg: numberOrUndefined(scale.bone_mass),
    bmr: numberOrUndefined(scale.bmr),
    bodyAge: numberOrUndefined(scale.body_age),
    visceralFat: numberOrUndefined(scale.visceral_fat),
    proteinRatio: numberOrUndefined(scale.protein_ratio),
  };
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value !== 0 ? value : undefined;
}
