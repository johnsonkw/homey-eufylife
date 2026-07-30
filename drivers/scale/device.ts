'use strict';

import Homey from 'homey';
import {
  EufyLifeAuthError,
  EufyLifeClient,
  kgToUnit,
  MS_PER_MINUTE,
  round,
  WeighIn,
  WeightUnit,
} from '../../lib/eufylife';

type EufyLifeApp = Homey.App & {
  getClient: () => EufyLifeClient | undefined;
};

/** Capabilities that hold a mass and follow the configured weight unit. */
const MASS_CAPABILITIES = ['weight', 'muscle_mass', 'bone_mass'] as const;

module.exports = class EufyLifeDevice extends Homey.Device {

  private pollTimer?: NodeJS.Timeout;
  private polling = false;

  async onInit(): Promise<void> {
    this.log('EufyLife scale device initializing');
    await this.applyWeightUnit();
    await this.reconnect();
  }

  /** Starts (or restarts) polling. Also called by the driver after repair. */
  async reconnect(): Promise<void> {
    this.stopPolling();

    if (!this.getClient()) {
      await this.setUnavailable('Not logged in to EufyLife — please repair this device.').catch(this.error);
      return;
    }

    await this.setAvailable().catch(this.error);
    this.startPolling();
  }

  private getClient(): EufyLifeClient | undefined {
    return (this.homey.app as EufyLifeApp).getClient();
  }

  private getWeightUnit(): WeightUnit {
    return this.getSetting('weight_unit') === 'lb' ? 'lb' : 'kg';
  }

  private startPolling(): void {
    this.stopPolling();
    const minutes = Math.max(1, Number(this.getSetting('poll_interval')) || 5);
    this.poll().catch((err) => this.error('Initial poll failed:', err));
    this.pollTimer = this.homey.setInterval(
      () => this.poll().catch((err) => this.error('Poll failed:', err)),
      minutes * MS_PER_MINUTE,
    );
    this.log(`Polling EufyLife every ${minutes} min`);
  }

  private stopPolling(): void {
    if (this.pollTimer) {
      this.homey.clearInterval(this.pollTimer);
      this.pollTimer = undefined;
    }
  }

  /** Public so the "Refresh EufyLife data" flow action can call it. */
  async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      const client = this.getClient();
      if (!client) return;

      // The very first poll pulls the full history to establish a baseline
      // (and seed capabilities) without replaying old weigh-ins as triggers.
      const lastTs = this.getStoreValue('lastTs') as number | null;
      const firstPoll = lastTs === null;

      const records = await client.getWeighIns(firstPoll ? undefined : lastTs + 1);
      await this.processRecords(records, firstPoll);
      await this.setAvailable().catch(this.error);
    } catch (err) {
      if (err instanceof EufyLifeAuthError) {
        this.error('Authentication failed:', err.message);
        await this.setUnavailable('EufyLife login failed — please repair this device.').catch(this.error);
        this.stopPolling();
        return;
      }
      throw err;
    } finally {
      this.polling = false;
    }
  }

  private async processRecords(records: WeighIn[], firstPoll: boolean): Promise<void> {
    if (records.length === 0) return;

    // Advance the cursor across ALL fetched records (other family members'
    // weigh-ins are handled by their own device with its own cursor).
    const maxTs = records[records.length - 1].timestamp;
    await this.setStoreValue('lastTs', maxTs).catch(this.error);

    const customerId = (this.getData() as { id: string }).id;
    const mine = records.filter((r) => r.customerId === customerId);
    if (mine.length === 0) return;

    let previous = this.getStoreValue('lastWeighIn') as WeighIn | null;

    if (!firstPoll) {
      for (const weighIn of mine) {
        await this.fireTriggers(weighIn, previous);
        previous = weighIn;
      }
    }

    const latest = mine[mine.length - 1];
    await this.updateCapabilities(latest);
    await this.setStoreValue('lastWeighIn', latest).catch(this.error);
    this.log(`Processed ${mine.length} weigh-in(s), latest at ${new Date(latest.timestamp * 1000).toISOString()}`);
  }

  private async fireTriggers(weighIn: WeighIn, previous: WeighIn | null): Promise<void> {
    const unit = this.getWeightUnit();
    const weight = round(kgToUnit(weighIn.weightKg, unit), 1);
    const previousWeight = previous ? round(kgToUnit(previous.weightKg, unit), 1) : null;

    await this.homey.flow
      .getDeviceTriggerCard('weigh_in_recorded')
      .trigger(this, {
        weight,
        weight_change: previousWeight !== null ? round(weight - previousWeight, 1) : 0,
        unit,
        bmi: round(weighIn.bmi ?? 0, 1),
        body_fat: round(weighIn.bodyFat ?? 0, 1),
        muscle_mass: round(kgToUnit(weighIn.muscleMassKg ?? 0, unit), 1),
        body_water: round(weighIn.bodyWater ?? 0, 1),
        bone_mass: round(kgToUnit(weighIn.boneMassKg ?? 0, unit), 2),
        bmr: Math.round(weighIn.bmr ?? 0),
        visceral_fat: round(weighIn.visceralFat ?? 0, 1),
        protein: round(weighIn.proteinRatio ?? 0, 1),
        body_age: Math.round(weighIn.bodyAge ?? 0),
      })
      .catch((err) => this.error('weigh_in_recorded trigger failed:', err));

    if (previousWeight !== null && weight !== previousWeight) {
      const state = { current: weight, previous: previousWeight };
      const tokens = { weight };
      for (const cardId of ['weight_dropped_below', 'weight_rose_above']) {
        await this.homey.flow
          .getDeviceTriggerCard(cardId)
          .trigger(this, tokens, state)
          .catch((err) => this.error(`${cardId} trigger failed:`, err));
      }
    }
  }

  private async updateCapabilities(weighIn: WeighIn, unit: WeightUnit = this.getWeightUnit()): Promise<void> {
    const set = async (capability: string, value: number | undefined) => {
      if (value === undefined) return;
      await this.setCapabilityValue(capability, value).catch(this.error);
    };

    await set('weight', round(kgToUnit(weighIn.weightKg, unit), 1));
    await set('bmi', weighIn.bmi !== undefined ? round(weighIn.bmi, 1) : undefined);
    await set('body_fat', weighIn.bodyFat !== undefined ? round(weighIn.bodyFat, 1) : undefined);
    await set('muscle_mass', weighIn.muscleMassKg !== undefined ? round(kgToUnit(weighIn.muscleMassKg, unit), 1) : undefined);
    await set('body_water', weighIn.bodyWater !== undefined ? round(weighIn.bodyWater, 1) : undefined);
    await set('bone_mass', weighIn.boneMassKg !== undefined ? round(kgToUnit(weighIn.boneMassKg, unit), 2) : undefined);
    await set('bmr', weighIn.bmr !== undefined ? Math.round(weighIn.bmr) : undefined);
    await set('visceral_fat', weighIn.visceralFat !== undefined ? round(weighIn.visceralFat, 1) : undefined);
    await set('protein_ratio', weighIn.proteinRatio !== undefined ? round(weighIn.proteinRatio, 1) : undefined);
    await set('body_age', weighIn.bodyAge !== undefined ? Math.round(weighIn.bodyAge) : undefined);
  }

  /** Sets the displayed unit on the mass capabilities and re-renders stored values. */
  private async applyWeightUnit(unit: WeightUnit = this.getWeightUnit()): Promise<void> {
    for (const capability of MASS_CAPABILITIES) {
      await this.setCapabilityOptions(capability, { units: { en: unit } }).catch(this.error);
    }
    const last = this.getStoreValue('lastWeighIn') as WeighIn | null;
    if (last) await this.updateCapabilities(last, unit);
  }

  async onSettings({ newSettings, changedKeys }: {
    newSettings: { [key: string]: unknown };
    changedKeys: string[];
  }): Promise<void> {
    if (changedKeys.includes('weight_unit')) {
      // getSetting() still returns the old value here, so take the new one directly.
      await this.applyWeightUnit(newSettings.weight_unit === 'lb' ? 'lb' : 'kg');
    }
    if (changedKeys.includes('poll_interval')) {
      this.startPolling();
    }
  }

  async onDeleted(): Promise<void> {
    this.stopPolling();
    this.log('EufyLife scale device deleted');
  }

  async onUninit(): Promise<void> {
    this.stopPolling();
  }
};
