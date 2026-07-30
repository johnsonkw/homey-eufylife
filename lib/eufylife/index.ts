'use strict';

export * from './constants';
export * from './errors';
export * from './types';
export * from './EufyLifeClient';

import { KG_PER_LB } from './constants';
import { EufyCustomer } from './types';

export type WeightUnit = 'kg' | 'lb';

export function kgToUnit(kg: number, unit: WeightUnit): number {
  return unit === 'lb' ? kg / KG_PER_LB : kg;
}

export function round(value: number, decimals = 1): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/** Best-effort display name for a family member profile (fields are undocumented). */
export function customerName(customer: EufyCustomer, index: number): string {
  const name = customer.name ?? customer.nick_name ?? customer.nickname;
  if (typeof name === 'string' && name.trim().length > 0) return name.trim();
  return `Member ${index + 1}`;
}
