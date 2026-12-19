import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FAILED_GRACE_MS,
  SLOW_GRACE_MS,
  SOCKET_DEADLINES_MS,
  SyncMonitor,
  initSyncDebug,
  isSyncInTrouble,
} from '../src/utils/syncMonitor.ts';

/** A socket that only does what the test tells it to. */
class FakeSocket extends EventTarget {
  static all = [];
  readyState = 0;
  constructor() {
    super();
    FakeSocket.all.push(this);
  }
  opens() {
    this.readyState = 1;
    this.dispatchEvent(new Event('open'));
  }
  sends() {
    this.dispatchEvent(new Event('message'));
  }
  close(code = 1006) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event('close'), { code, reason: '' }));
  }
}

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000 });
  FakeSocket.all = [];
  const monitor = new SyncMonitor();
  const tracked = monitor.track(FakeSocket);
  const connect = () => new tracked.WebSocketImpl('wss://example.test');
  return { monitor, tracked, connect };
}

test('the banner waits out a slow connect and speaks sooner once attempts fail', () => {
  const at = (downForMs, failures) => isSyncInTrouble({ live: false, downForMs, failures });
  assert.equal(at(FAILED_GRACE_MS, 0), false, 'still connecting is not a failure');
  assert.equal(at(FAILED_GRACE_MS, 1), false, 'one dropped attempt is normal');
  assert.equal(at(FAILED_GRACE_MS, 2), true);
  assert.equal(at(SLOW_GRACE_MS, 0), true);
  assert.equal(isSyncInTrouble({ live: true, downForMs: 999_999, failures: 9 }), false, 'live always clears it');
});

test('a handshake that hangs is closed, and the next one gets longer', (t) => {
  const { monitor, connect } = setup(t);
  const first = connect();
  t.mock.timers.tick(SOCKET_DEADLINES_MS[0] - 1);
  assert.equal(first.readyState, 0);
  t.mock.timers.tick(1);
  assert.equal(first.readyState, 3);
  assert.equal(monitor.getFailures(), 1);
  assert.equal(monitor.openSocketCount(), 0);

  const second = connect();
  t.mock.timers.tick(SOCKET_DEADLINES_MS[0]);
  assert.equal(second.readyState, 0, 'the second attempt is given more time');
  second.opens();
  second.sends();
  assert.equal(monitor.getFailures(), 0);
  t.mock.timers.tick(600_000);
  assert.equal(second.readyState, 1, 'a working socket is left alone');
});

test('a socket that opens but never says anything is closed too', (t) => {
  const { monitor, connect } = setup(t);
  const ws = connect();
  ws.opens();
  t.mock.timers.tick(SOCKET_DEADLINES_MS[0]);
  assert.equal(ws.readyState, 3);
  assert.equal(monitor.getFailures(), 1);
});

test('replacing a client frees its stuck handshake and leaves other clients alone', (t) => {
  const { monitor, tracked, connect } = setup(t);
  const stuck = connect();
  const next = monitor.track(FakeSocket);
  const fresh = new next.WebSocketImpl('wss://example.test');
  tracked.abort('client replaced');
  assert.equal(stuck.readyState, 3);
  assert.equal(fresh.readyState, 0);
  assert.equal(monitor.openSocketCount(), 1);
  assert.equal(monitor.getFailures(), 0, 'closing it ourselves is not a network failure');
});

test('coming back online only drops handshakes that began before', (t) => {
  const { monitor, connect } = setup(t);
  const old = connect();
  t.mock.timers.tick(5_000);
  const fresh = connect();
  monitor.abortStuckHandshakes();
  assert.equal(old.readyState, 3);
  assert.equal(fresh.readyState, 0);
});

test('the report names the first connect, close code and banner decision', (t) => {
  const { monitor, connect } = setup(t);
  const ws = connect();
  t.mock.timers.tick(300);
  ws.opens();
  ws.sends();
  ws.close(1011);
  monitor.recordBanner(true, 'down 12000ms');
  const report = monitor.summary();
  assert.match(report, /first connect: 300ms/);
  assert.match(report, /last close: code 1011/);
  assert.match(report, /banner: shown \(down 12000ms\)/);
});

test('debug flag sticks until it is switched off', () => {
  const data = new Map();
  const storage = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: (k) => data.delete(k),
  };
  assert.equal(initSyncDebug('', storage), false);
  assert.equal(initSyncDebug('?debug=sync', storage), true);
  assert.equal(initSyncDebug('', storage), true);
  assert.equal(initSyncDebug('?debug=off', storage), false);
});
