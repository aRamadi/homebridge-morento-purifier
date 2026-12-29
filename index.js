'use strict';
/*
 * homebridge-morento-purifier
 * Author: aRamadi
 * Local (LAN) control of Morento HY4866-WF air purifiers (Tuya protocol 3.3/3.4/3.5).
 *
 * Data points used:
 *   1  power (bool)            2  PM2.5 ug/m3 (int)
 *   3  mode: auto|sleep|1F|2F|3F|4F
 *   5  filter life % (int)     7  child lock (bool)     11  filter reset (bool)
 */
const TuyAPI = require('tuyapi');

const PLUGIN_NAME = 'homebridge-morento-purifier';
const PLATFORM_NAME = 'MorentoPurifier';

const DP = { POWER: '1', PM25: '2', MODE: '3', FILTER: '5', LOCK: '7', FILTER_RESET: '11' };
// HomeKit fan slider: 25/50/75/100% = speeds 1-4 (0% = off). Sleep is its own toggle.
const SPEEDS = ['1F', '2F', '3F', '4F'];
const STEP = 100 / SPEEDS.length;

module.exports = (api) => {
  api.registerPlatform(PLUGIN_NAME, PLATFORM_NAME, MorentoPlatform);
};

class MorentoPlatform {
  constructor(log, config, api) {
    this.log = log;
    this.config = config || {};
    this.api = api;
    this.cached = new Map();
    this.purifiers = [];
    api.on('didFinishLaunching', () => this.setup());
    api.on('shutdown', () => this.purifiers.forEach((p) => p.stop()));
  }

  configureAccessory(accessory) {
    this.cached.set(accessory.UUID, accessory);
  }

  setup() {
    const devices = Array.isArray(this.config.devices) ? this.config.devices : [];
    const wanted = new Set();

    for (const entry of devices) {
      const dev = entry && typeof entry === 'object' ? entry : {};
      const uuid = typeof dev.id === 'string' && dev.id.trim() ? this.api.hap.uuid.generate(`${PLUGIN_NAME}:${dev.id}`) : null;
      if (uuid) wanted.add(uuid); // keep its room and automations, even if another setting is wrong
      const missing = ['name', 'id', 'key', 'ip'].filter((k) => typeof dev[k] !== 'string' || !dev[k].trim());
      if (missing.length) {
        this.log.error(`Skipping a purifier: missing or wrong ${missing.join(', ')} in the plugin settings.`);
        continue;
      }
      let accessory = this.cached.get(uuid);
      if (!accessory) {
        accessory = new this.api.platformAccessory(dev.name, uuid);
        this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
        this.log.info(`Added purifier: ${dev.name}`);
      }
      accessory.context.deviceId = dev.id;
      // A mistyped key or ID must not stop Homebridge. The accessory stays, so its room is kept.
      try {
        this.purifiers.push(new Purifier(this, accessory, dev));
      } catch (e) {
        this.log.error(`[${dev.name}] Could not start: ${e.message} Check its Device ID and 16-character Local Key in the plugin settings.`);
      }
    }

    const stale = [...this.cached.values()].filter((a) => !wanted.has(a.UUID));
    if (stale.length) {
      this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, stale);
      stale.forEach((a) => this.log.info(`Removed purifier no longer in settings: ${a.displayName}`));
    }
  }
}

class Purifier {
  constructor(platform, accessory, cfg) {
    this.hap = platform.api.hap;
    this.log = { info: (...a) => platform.log.info(`[${cfg.name}]`, ...a),
      warn: (...a) => platform.log.warn(`[${cfg.name}]`, ...a),
      debug: (...a) => platform.log.debug(`[${cfg.name}]`, ...a) };
    this.accessory = accessory;
    this.name = cfg.name;
    this.filterAlert = Number.isFinite(cfg.filterAlertPercent) ? cfg.filterAlertPercent : 10;
    this.showSleepSwitch = cfg.sleepSwitch !== false;
    this.showLockSwitch = cfg.childLockSwitch !== false;
    this.dps = {};
    this.lastManual = '1F';
    this.connected = false;
    this.retryDelay = 5000;

    this.device = new TuyAPI({
      id: cfg.id, key: cfg.key, ip: cfg.ip,
      version: String(cfg.version || '3.4'), issueRefreshOnConnect: true,
    });

    this.setupServices();
    this.bindDevice();
    this.connect();
  }

  // ---------- connection ----------
  bindDevice() {
    this.device.on('connected', () => {
      this.connected = true; this.retryDelay = 5000;
      this.log.info('Connected');
    });
    this.device.on('disconnected', () => {
      if (this.connected) this.log.warn('Disconnected; will reconnect');
      this.connected = false;
      this.scheduleReconnect();
    });
    this.device.on('error', (err) => this.log.debug('Device error:', err && err.message ? err.message : err));
    const onData = (data) => { if (data && data.dps) this.applyDps(data.dps); };
    this.device.on('data', onData);
    this.device.on('dp-refresh', onData);
  }

  async connect() {
    if (this.stopping) return;
    try {
      await this.device.find({ timeout: 10 });
      await this.device.connect();
    } catch (e) {
      this.log.warn(`Could not connect (${e.message}); retrying in ${this.retryDelay / 1000}s`);
      this.scheduleReconnect();
    }
  }

  scheduleReconnect() {
    if (this.stopping || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.connected) this.connect();
    }, this.retryDelay);
    this.retryDelay = Math.min(this.retryDelay * 2, 60000);
  }

  stop() {
    this.stopping = true;
    clearTimeout(this.reconnectTimer);
    this.device.disconnect();
  }

  requireConn() {
    if (!this.connected) {
      throw new this.hap.HapStatusError(this.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
    }
  }

  async setDps(data) {
    this.requireConn();
    this.log.debug('Set', data);
    try {
      await this.device.set({ multiple: true, data });
    } catch (e) {
      this.log.warn(`Command failed (${e.message})`);
      throw new this.hap.HapStatusError(this.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
    }
    this.applyDps(data);
  }

  // ---------- state ----------
  get isOn() { return this.dps[DP.POWER] === true; }

  applyDps(changes) {
    Object.assign(this.dps, changes);
    if (SPEEDS.includes(this.dps[DP.MODE])) this.lastManual = this.dps[DP.MODE];
    this.refresh();
  }

  airQualityFromPm25(pm) {
    const AQ = this.hap.Characteristic.AirQuality;
    if (typeof pm !== 'number') return AQ.UNKNOWN;
    if (pm <= 12) return AQ.EXCELLENT;
    if (pm <= 35) return AQ.GOOD;
    if (pm <= 55) return AQ.FAIR;
    if (pm <= 150) return AQ.INFERIOR;
    return AQ.POOR;
  }

  refresh() {
    const C = this.hap.Characteristic;
    const p = this.purifierService;
    p.updateCharacteristic(C.Active, this.isOn ? C.Active.ACTIVE : C.Active.INACTIVE);
    p.updateCharacteristic(C.CurrentAirPurifierState,
      this.isOn ? C.CurrentAirPurifierState.PURIFYING_AIR : C.CurrentAirPurifierState.INACTIVE);
    p.updateCharacteristic(C.TargetAirPurifierState,
      this.dps[DP.MODE] === 'auto' ? C.TargetAirPurifierState.AUTO : C.TargetAirPurifierState.MANUAL);
    p.updateCharacteristic(C.RotationSpeed, this.isOn ? (SPEEDS.indexOf(this.lastManual) + 1) * STEP : 0);
    if (this.lockService) {
      p.updateCharacteristic(C.LockPhysicalControls, this.dps[DP.LOCK] ? 1 : 0);
      this.lockService.updateCharacteristic(C.On, !!this.dps[DP.LOCK]);
    }
    if (this.sleepService) this.sleepService.updateCharacteristic(C.On, this.isOn && this.dps[DP.MODE] === 'sleep');

    const pm = this.dps[DP.PM25];
    this.aqService.updateCharacteristic(C.AirQuality, this.airQualityFromPm25(pm));
    if (typeof pm === 'number') this.aqService.updateCharacteristic(C.PM2_5Density, Math.min(pm, 1000));

    const life = this.dps[DP.FILTER];
    if (typeof life === 'number') {
      this.filterService.updateCharacteristic(C.FilterLifeLevel, Math.max(0, Math.min(100, life)));
      this.filterService.updateCharacteristic(C.FilterChangeIndication,
        life <= this.filterAlert ? C.FilterChangeIndication.CHANGE_FILTER : C.FilterChangeIndication.FILTER_OK);
    }
  }

  // ---------- HomeKit ----------

  linkedSwitch(acc, primary, subtype, label, enabled, get, set) {
    const { Service: S, Characteristic: C } = this.hap;
    const existing = acc.getServiceById(S.Switch, subtype);
    if (!enabled) { if (existing) acc.removeService(existing); return null; }
    const sw = existing || acc.addService(S.Switch, label, subtype);
    sw.setCharacteristic(C.Name, label);
    if (!sw.testCharacteristic(C.ConfiguredName)) sw.addOptionalCharacteristic(C.ConfiguredName);
    sw.setCharacteristic(C.ConfiguredName, label);
    if (!primary.linkedServices.includes(sw)) primary.addLinkedService(sw);
    sw.getCharacteristic(C.On)
      .onGet(() => { this.requireConn(); return get(); })
      .onSet(set);
    return sw;
  }
  setupServices() {
    const { Service: S, Characteristic: C } = this.hap;
    const acc = this.accessory;

    acc.getService(S.AccessoryInformation)
      .setCharacteristic(C.Manufacturer, 'Morento')
      .setCharacteristic(C.Model, 'HY4866-WF')
      .setCharacteristic(C.SerialNumber, acc.context.deviceId || 'tuya-local');

    const p = this.purifierService = acc.getService(S.AirPurifier) || acc.addService(S.AirPurifier, this.name);
    p.setPrimaryService(true);
    this.aqService = acc.getService(S.AirQualitySensor) || acc.addService(S.AirQualitySensor, `${this.name} Air Quality`);
    this.filterService = acc.getService(S.FilterMaintenance) || acc.addService(S.FilterMaintenance, `${this.name} Filter`);
    if (!p.linkedServices.includes(this.filterService)) p.addLinkedService(this.filterService);

    p.getCharacteristic(C.RotationSpeed).setProps({ minValue: 0, maxValue: 100, minStep: STEP });

    p.getCharacteristic(C.Active)
      .onGet(() => { this.requireConn(); return this.isOn ? 1 : 0; })
      .onSet(async (v) => { await this.setDps({ [DP.POWER]: v === 1 }); });

    p.getCharacteristic(C.TargetAirPurifierState)
      .onSet(async (v) => {
        const data = { [DP.MODE]: v === C.TargetAirPurifierState.AUTO ? 'auto' : this.lastManual };
        if (!this.isOn) data[DP.POWER] = true;
        await this.setDps(data);
      });

    p.getCharacteristic(C.RotationSpeed)
      .onSet(async (v) => {
        if (v <= 0) return; // "off" arrives separately as Active = 0
        const idx = Math.min(SPEEDS.length - 1, Math.max(0, Math.round(v / STEP) - 1));
        const data = { [DP.MODE]: SPEEDS[idx] };
        if (!this.isOn) data[DP.POWER] = true;
        await this.setDps(data);
      });

    // The purifier also has a built-in child lock control, so hide both when it's turned off
    if (this.showLockSwitch) {
      p.getCharacteristic(C.LockPhysicalControls)
        .onSet(async (v) => { await this.setDps({ [DP.LOCK]: v === 1 }); });
    } else if (p.testCharacteristic(C.LockPhysicalControls)) {
      p.removeCharacteristic(p.getCharacteristic(C.LockPhysicalControls));
    }

    // Extra toggles, linked to the purifier so Apple Home groups them in its tile
    this.sleepService = this.linkedSwitch(acc, p, 'sleep', 'Sleep Mode', this.showSleepSwitch,
      () => this.isOn && this.dps[DP.MODE] === 'sleep',
      async (on) => {
        if (on) await this.setDps({ [DP.POWER]: true, [DP.MODE]: 'sleep' });
        else if (this.dps[DP.MODE] === 'sleep') await this.setDps({ [DP.MODE]: this.lastManual });
      });
    this.lockService = this.linkedSwitch(acc, p, 'childlock', 'Child Lock', this.showLockSwitch,
      () => !!this.dps[DP.LOCK],
      async (on) => { await this.setDps({ [DP.LOCK]: !!on }); });

    this.filterService.getCharacteristic(C.ResetFilterIndication)
      .onSet(async () => { await this.setDps({ [DP.FILTER_RESET]: true }); });
  }
}
