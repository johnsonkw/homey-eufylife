'use strict';

import Homey from 'homey';
import { customerName, EufyCustomer, EufyLifeAuthError, EufyLifeClient } from '../../lib/eufylife';

type EufyLifeApp = Homey.App & {
  setAccount: (account: { email: string; password: string }) => EufyLifeClient;
};

module.exports = class EufyLifeDriver extends Homey.Driver {

  async onInit(): Promise<void> {
    this.log('EufyLife driver initialized');
  }

  async onPair(session: Homey.Driver.PairSession): Promise<void> {
    let customers: EufyCustomer[] = [];

    this.registerLoginHandler(session, async (found) => {
      customers = found;
      await session.emit('logged_in', true);
    });

    session.setHandler('list_devices', async () => {
      return customers.map((customer, index) => ({
        name: `${customerName(customer, index)} (eufy scale)`,
        data: { id: customer.id },
        settings: {
          poll_interval: 5,
          weight_unit: 'kg',
        },
      }));
    });
  }

  async onRepair(session: Homey.Driver.PairSession, device: Homey.Device): Promise<void> {
    this.registerLoginHandler(session, async (customers) => {
      if (!customers.some((c) => c.id === device.getData().id)) {
        await session.emit('login_error', 'This EufyLife account does not contain the paired profile.');
        return;
      }
      // Re-init the device so it picks up the new account and resumes polling.
      const anyDevice = device as unknown as { reconnect?: () => Promise<void> };
      if (anyDevice.reconnect) await anyDevice.reconnect();
      await session.emit('repair_done', true);
    });
  }

  /** Shared pair/repair handler: email/password → cloud login → account stored app-wide. */
  private registerLoginHandler(
    session: Homey.Driver.PairSession,
    onLoggedIn: (customers: EufyCustomer[]) => Promise<void>,
  ): void {
    session.setHandler('get_email', async () => {
      const account = this.homey.settings.get('account') as { email?: string } | null;
      return account?.email ?? '';
    });

    session.setHandler('login', async (data: { email: string; password: string }) => {
      const email = data.email.trim();
      const password = data.password;
      try {
        const app = this.homey.app as EufyLifeApp;
        const client = app.setAccount({ email, password });
        const customers = await client.login();
        if (customers.length === 0) {
          await session.emit('login_error', 'Login succeeded but no profiles were found on this account. Weigh in once with the EufyLife app, then try again.');
          return false;
        }
        this.log(`Pair login OK, ${customers.length} profile(s) found`);
        await onLoggedIn(customers);
        return true;
      } catch (err) {
        this.error('Pair login failed:', err);
        const message = err instanceof EufyLifeAuthError
          ? 'Login failed — check your email address and password.'
          : (err as Error).message || 'Could not reach the EufyLife cloud.';
        await session.emit('login_error', message).catch(this.error);
        return false;
      }
    });
  }
};
