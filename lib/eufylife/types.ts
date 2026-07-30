'use strict';

export type Logger = (...args: unknown[]) => void;

/** Account state: credentials plus the cached session token. */
export interface EufyAccount {
  email: string;
  password: string;
  accessToken?: string;
  /** Unix millis when the token expires. */
  expiresAt?: number;
  userId?: string;
}

/** Family member profile as returned (partially undocumented) by the login call. */
export interface EufyCustomer {
  id: string;
  name?: string;
  nick_name?: string;
  nickname?: string;
  [key: string]: unknown;
}

export interface LoginResponse {
  res_code: number;
  message?: string;
  access_token?: string;
  expires_in?: number;
  user_id?: string;
  devices?: { id: string; [key: string]: unknown }[];
  customers?: EufyCustomer[];
}

export interface ScaleData {
  weight?: number; // decigrams
  body_fat?: number; // %
  muscle_mass?: number; // kg
  bmi?: number;
  water?: number; // %
  bone_mass?: number; // kg
  bmr?: number; // kcal/day
  body_age?: number; // years
  visceral_fat?: number; // level
  protein_ratio?: number; // %
}

export interface DeviceDataRecord {
  customer_id?: string;
  device_id?: string;
  product_code?: string;
  update_time?: number; // unix seconds
  create_time?: number; // unix seconds
  scale_data?: ScaleData;
}

export interface DeviceDataResponse {
  res_code: number;
  message?: string;
  data?: DeviceDataRecord[];
}

/** A parsed weigh-in. All masses in kg; optional metrics missing when the scale didn't report them. */
export interface WeighIn {
  customerId: string;
  deviceId?: string;
  productCode?: string;
  /** Unix seconds of the measurement. */
  timestamp: number;
  weightKg: number;
  bodyFat?: number;
  muscleMassKg?: number;
  bmi?: number;
  bodyWater?: number;
  boneMassKg?: number;
  bmr?: number;
  bodyAge?: number;
  visceralFat?: number;
  proteinRatio?: number;
}
