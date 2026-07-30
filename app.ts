'use strict';

import Homey from 'homey';
import { EufyAccount, EufyLifeClient } from './lib/eufylife';

type DeviceWithPoll = Homey.Device & { poll: () => Promise<void> };

const ACCOUNT_SETTINGS_KEY = 'account';

module.exports = class EufyLifeApp extends Homey.App {

  private client?: EufyLifeClient;

  async onInit(): Promise<void> {
    this.log('EufyLife app initialized');

    // Threshold triggers fire on every crossing candidate; the run listener
    // only lets them through when the configured threshold is actually crossed.
    this.homey.flow
      .getDeviceTriggerCard('weight_dropped_below')
      .registerRunListener(async (args: { threshold: number }, state: { current: number; previous: number }) => {
        return state.previous >= args.threshold && state.current < args.threshold;
      });

    this.homey.flow
      .getDeviceTriggerCard('weight_rose_above')
      .registerRunListener(async (args: { threshold: number }, state: { current: number; previous: number }) => {
        return state.previous <= args.threshold && state.current > args.threshold;
      });

    this.registerCompareCondition('weight_at_least', 'weight');
    this.registerCompareCondition('body_fat_at_least', 'body_fat');
    this.registerCompareCondition('bmi_at_least', 'bmi');

    this.homey.flow
      .getActionCard('refresh_data')
      .registerRunListener(async (args: { device: DeviceWithPoll }) => {
        await args.device.poll();
      });
  }

  /** Shared client for all devices; one login serves every family member. */
  getClient(): EufyLifeClient | undefined {
    if (this.client) return this.client;

    const account = this.homey.settings.get(ACCOUNT_SETTINGS_KEY) as EufyAccount | null;
    if (!account?.email || !account?.password) return undefined;

    this.client = this.buildClient(account);
    return this.client;
  }

  /** Called from the driver after a successful pair/repair login. */
  setAccount(account: EufyAccount): EufyLifeClient {
    this.homey.settings.set(ACCOUNT_SETTINGS_KEY, account);
    this.client = this.buildClient(account);
    return this.client;
  }

  private buildClient(account: EufyAccount): EufyLifeClient {
    return new EufyLifeClient({
      account,
      onAccount: (updated) => {
        this.homey.settings.set(ACCOUNT_SETTINGS_KEY, updated);
      },
      logger: (...args) => this.log('[eufylife]', ...args),
    });
  }

  private registerCompareCondition(cardId: string, capabilityId: string): void {
    this.homey.flow
      .getConditionCard(cardId)
      .registerRunListener(async (args: { device: Homey.Device; value: number }) => {
        const current = args.device.getCapabilityValue(capabilityId) as number | null;
        if (current === null) return false;
        return current >= args.value;
      });
  }
};
