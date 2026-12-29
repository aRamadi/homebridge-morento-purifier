'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const hap = require(process.env.HAP || '@homebridge/hap-nodejs');
const register = require('..');

const GOOD = { name: 'Test', id: 'x'.repeat(22), key: 'k'.repeat(16), ip: '127.0.0.1' };

function start(config, cached = []) {
  const errors = [];
  const log = { info() {}, warn() {}, debug() {}, error: (m) => errors.push(m) };
  const api = new EventEmitter();
  let Platform;
  const added = [];
  const removed = [];
  Object.assign(api, {
    hap,
    registerPlatform: (_plugin, _platform, constructor) => { Platform = constructor; },
    registerPlatformAccessories: (_plugin, _platform, list) => added.push(...list),
    unregisterPlatformAccessories: (_plugin, _platform, list) => removed.push(...list),
    platformAccessory: class extends hap.Accessory {
      constructor(name, uuid) { super(name, uuid); this.context = {}; }
    },
  });
  register(api);
  const platform = new Platform(log, config, api);
  cached.forEach((a) => platform.configureAccessory(a));
  api.emit('didFinishLaunching');
  return { platform, errors, added, removed, stop: () => api.emit('shutdown') };
}

test('mistyped settings are reported and do not stop Homebridge', () => {
  for (const devices of [[{ ...GOOD, key: 'short' }], [{ ...GOOD, id: 5 }], [null], [{}], ['x']]) {
    const { errors, stop } = start({ devices });
    assert.strictEqual(errors.length, 1, JSON.stringify(devices));
    assert.ok(!errors[0].includes('short'), 'the key is not logged');
    stop();
  }
  for (const config of [{}, undefined, { devices: 'x' }]) {
    const { errors, stop } = start(config);
    assert.strictEqual(errors.length, 0);
    stop();
  }
});

test('one wrong purifier does not hold up the others', () => {
  const { platform, errors, added, stop } = start({ devices: [{ ...GOOD, key: 'short' }, { ...GOOD, id: 'y'.repeat(22) }] });
  assert.strictEqual(errors.length, 1);
  assert.strictEqual(added.length, 2);
  assert.strictEqual(platform.purifiers.length, 1);
  stop();
});

test('a failed command is an error in HomeKit and changes nothing', async () => {
  const { platform, stop } = start({ devices: [GOOD] });
  const [purifier] = platform.purifiers;
  purifier.connected = true;
  purifier.device.set = async () => { throw new Error('timeout'); };
  await assert.rejects(purifier.setDps({ 1: true }), (e) => e instanceof hap.HapStatusError);
  assert.strictEqual(purifier.isOn, false);
  purifier.connected = false;
  stop();
});

test('a cleared key keeps the accessory; deleting the purifier removes it', () => {
  const uuid = hap.uuid.generate(`homebridge-morento-purifier:${GOOD.id}`);
  const saved = () => Object.assign(new hap.Accessory('Test', uuid), { context: {} });
  const typo = start({ devices: [{ ...GOOD, key: '' }] }, [saved()]);
  assert.strictEqual(typo.removed.length, 0);
  typo.stop();
  const gone = start({ devices: [] }, [saved()]);
  assert.strictEqual(gone.removed.length, 1);
  gone.stop();
});
