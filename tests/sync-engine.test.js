'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../sync-core.js');

const FUK = { cc: 'JP', city: '후쿠오카' }, TYO = { cc: 'JP', city: '도쿄' };
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setImmediate(r)); };
let clock = 1800000000000;

class Server {
  constructor() { this.data = {}; this.subs = []; this.hold = false; this.commits = 0; }
  docs(uid) { return this.data[uid] || (this.data[uid] = {}); }
  emit(uid) { this.subs.filter(s => s.uid === uid && s.dev.online && !this.hold).forEach(s => s.cb({ docs: structuredClone(this.docs(uid)), live: true })); }
}
class Device {
  constructor(server, name) {
    this.server = server; this.name = name; this.online = true; this.ls = {}; this.applied = []; this.states = []; this.full = false; this.hasPriv = false;
    this.open();
  }
  open() {
    const me = this;
    this.engine = C.createEngine({
      store: { getItem: k => (k in me.ls ? me.ls[k] : null), setItem: (k, v) => { if (me.full) throw new Error('QuotaExceeded'); me.ls[k] = String(v); } },
      prefix: 'app:', metaKey: 'meta', device: this.name, now: () => ++clock, def: () => FUK, priv: () => me.hasPriv,
      apply: i => me.applied.push(i), status: (s, d) => me.states.push(d ? s + ':' + d : s),
      backend: {
        listen(uid, cb) {
          const s = { uid, cb, dev: me }; me.server.subs.push(s); me.sub = s;
          setImmediate(() => cb(me.online ? { docs: structuredClone(me.server.docs(uid)), live: true } : { docs: {}, live: false }));
          return () => { me.server.subs = me.server.subs.filter(x => x !== s); };
        },
        async commit(uid, sets, dels, seen) {
          await null;
          if (!me.online) throw Object.assign(new Error('offline'), { code: 'unavailable' });
          if (me.deny) throw Object.assign(new Error('deny'), { code: 'permission-denied' });
          if (me.before) { const f = me.before; me.before = null; f(); }
          const d = me.server.docs(uid);
          for (const id of [...Object.keys(sets), ...dels]) if ((d[id] ? d[id].at : null) !== seen[id]) throw Object.assign(new Error('conflict'), { code: 'conflict' });
          Object.assign(d, structuredClone(sets)); dels.forEach(id => delete d[id]);
          me.server.commits++;
          setImmediate(() => me.server.emit(uid));
        }
      }
    });
  }
  get(k) { const v = this.ls['app:' + k]; return v == null ? null : JSON.parse(v); }
  set(k, v) { this.ls['app:' + k] = JSON.stringify(v); }
  add(id, a = 1) { this.set('ledger', [...(this.get('ledger') || []), { id, a }]); }
  ids() { return (this.get('ledger') || []).map(x => x.id).sort().join(); }
  async tick() { this.engine.scan(); await settle(); }
  async login(uid = 'u1') { this.engine.start(uid); await settle(); }
  net(on) { this.online = on; this.sub.cb({ docs: on ? structuredClone(this.server.docs(this.sub.uid)) : {}, live: on }); }
  reopen() { this.engine.stop(); this.open(); }
  swap(trip, id) {
    this.set('vault', [{ id, ...this.get('trip'), d: { trip: this.get('trip'), ledger: this.get('ledger') } }, ...(this.get('vault') || [])]);
    this.set('trip', trip); delete this.ls['app:ledger'];
  }
  get state() { return this.engine.state(); }
}
async function pair() {
  const s = new Server(), a = new Device(s, 'A'), b = new Device(s, 'B');
  a.set('trip', FUK); a.add('a'); await a.login(); await b.login();
  return { s, a, b };
}

test('기록이 있는 기기가 올리고 빈 기기는 묻지 않고 받는다', async () => {
  const { a, b } = await pair();
  assert.equal(b.ids(), 'a'); assert.equal(b.get('trip').city, '후쿠오카');
  assert.equal(a.state, 'ok'); assert.equal(b.state, 'ok');
  assert.ok(b.applied.length >= 1); assert.ok(!b.states.includes('choose'));
});

test('추가, 수정, 삭제가 서로 전달되고 조용할 때는 다시 올리지 않는다', async () => {
  const { s, a, b } = await pair();
  b.add('b'); await b.tick(); assert.equal(a.ids(), 'a,b');
  a.set('ledger', [{ id: 'a', a: 50 }, { id: 'b', a: 1 }]); await a.tick();
  assert.equal(b.get('ledger').find(x => x.id === 'a').a, 50);
  b.set('ledger', [{ id: 'b', a: 1 }]); await b.tick(); assert.equal(a.ids(), 'b');
  const n = s.commits; await a.tick(); await b.tick(); assert.equal(s.commits, n);
});

test('오프라인에서 적은 것은 앱을 껐다 켜도 연결되면 합쳐진다', async () => {
  const { a, b } = await pair();
  a.net(false); a.add('off'); await a.tick(); assert.equal(a.state, 'offline');
  b.add('b'); await b.tick();
  a.reopen(); await a.login(); assert.equal(a.state, 'offline');
  a.net(true); await settle();
  assert.equal(a.ids(), 'a,b,off'); assert.equal(b.ids(), 'a,b,off');
});

test('양쪽에 기록이 있으면 고르기 전에는 아무것도 바뀌지 않는다', async () => {
  const s = new Server(), a = new Device(s, 'A'), b = new Device(s, 'B');
  a.set('trip', FUK); a.add('a'); await a.login();
  b.set('trip', TYO); b.add('z');
  const srv = JSON.stringify(s.data), records = () => JSON.stringify(Object.entries(b.ls).filter(([k]) => k !== 'meta')), loc = records();
  await b.login(); await b.tick();
  assert.equal(b.state, 'choose'); assert.equal(JSON.stringify(s.data), srv); assert.equal(records(), loc);
  assert.deepEqual(b.engine.sides(), { device: { city: '도쿄', ledger: 1, journal: 0, vault: 0 }, account: { city: '후쿠오카', ledger: 1, journal: 0, vault: 0 } });
  b.engine.choose('device'); await settle();
  assert.equal(a.get('trip').city, '도쿄'); assert.equal(a.ids(), 'z');
  assert.equal(a.get('vault')[0].d.ledger[0].id, 'a'); assert.equal(a.state, 'ok'); assert.equal(b.state, 'ok');
});

test('다른 구글 계정으로 로그인하면 앞사람 기록을 올리지 않고 묻는다', async () => {
  const { s, a } = await pair();
  s.data.u2 = { trip: { v: JSON.stringify(TYO), at: 5, by: 'X' } };
  a.reopen(); await a.login('u2');
  assert.equal(a.state, 'choose'); assert.deepEqual(Object.keys(s.data.u2), ['trip']);
  a.engine.choose('account'); await settle();
  assert.equal(a.get('trip').city, '도쿄'); assert.equal(a.get('vault').length, 1);
});

test('비어 있는 다른 계정이라도 앞 계정의 기록은 묻고 나서 올린다', async () => {
  const { s, a } = await pair();
  a.reopen(); await a.login('u3');
  assert.equal(a.state, 'choose'); assert.deepEqual(s.docs('u3'), {});
  a.engine.choose('device'); await settle(); assert.ok(s.docs('u3').ledger_a);
});

test('올린 뒤 늦게 온 옛 알림이 새 기록을 되돌리지 않는다', async () => {
  const { s, a } = await pair();
  const old = structuredClone(s.docs('u1'));
  s.hold = true; a.set('ledger', [{ id: 'a', a: 77 }]); a.add('b'); await a.tick();
  a.sub.cb({ docs: old, live: true }); await settle();
  assert.equal(a.get('ledger')[0].a, 77); assert.equal(a.ids(), 'a,b');
  s.hold = false; s.emit('u1'); await settle(); assert.equal(a.ids(), 'a,b');
});

test('거의 동시에 올리면 늦은 쪽이 다시 합쳐서 올린다', async () => {
  const { s, a, b } = await pair();
  a.set('budget', 100);
  a.before = () => { b.set('budget', 200); s.docs('u1').budget = { v: '200', at: ++clock, by: 'B' }; };
  await a.tick(); s.emit('u1'); await settle(); await a.tick();
  assert.equal(a.get('budget'), 200); assert.equal(s.docs('u1').budget.v, '200'); assert.equal(a.state, 'ok');
});

test('저장 공간이 부족하면 계정 기록을 지우지 않고 오류로 알린다', async () => {
  const { s, a, b } = await pair();
  b.full = true; a.add('b'); await a.tick(); await b.tick();
  assert.equal(b.state, 'error'); assert.ok(b.states.includes('error:full')); assert.ok(s.docs('u1').ledger_b);
  b.full = false; await b.tick(); assert.equal(b.ids(), 'a,b'); assert.equal(b.state, 'ok');
});

test('너무 큰 기록은 빼고 나머지를 올린다', async () => {
  const { s, a, b } = await pair();
  a.set('pack', { x: '가'.repeat(400000) }); a.add('b'); await a.tick();
  assert.ok(!s.docs('u1').pack); assert.equal(b.ids(), 'a,b'); assert.equal(a.state, 'error'); assert.ok(a.states.includes('error:big')); assert.ok(a.get('pack'));
});

test('여행을 바꾸면 다른 기기도 바뀌고 예약번호가 옮겨 갈 보관함을 알려 준다', async () => {
  const { a, b } = await pair();
  a.swap(TYO, 'v1'); await a.tick();
  assert.equal(b.get('trip').city, '도쿄'); assert.equal(b.ids(), ''); assert.equal(b.get('vault')[0].id, 'v1');
  const i = b.applied.at(-1); assert.equal(i.swapped, true); assert.equal(i.archivedId, 'v1');
  b.add('t'); await b.tick(); assert.equal(a.ids(), 't');
});

test('권한 오류를 알리고, 로그아웃하면 기기 기록은 남고 더 올리지 않는다', async () => {
  const { s, a } = await pair();
  a.deny = true; a.add('b'); await a.tick(); assert.ok(a.states.includes('error:permission-denied'));
  a.deny = false; a.engine.stop(); const n = s.commits; a.add('c'); await a.tick();
  assert.equal(s.commits, n); assert.equal(a.ids(), 'a,b,c'); assert.equal(a.state, 'off');
});

test('앱이 열려 있는 채로 사이트 데이터를 지워도 계정 기록은 남고 다시 받아 온다', async () => {
  const { s, a, b } = await pair();
  a.add('b'); await a.tick();
  a.ls = {}; await a.tick(); await b.tick();
  assert.deepEqual(Object.keys(s.docs('u1')).filter(k => k.startsWith('ledger_')), ['ledger_a', 'ledger_b']);
  assert.equal(a.ids(), 'a,b'); assert.equal(b.ids(), 'a,b'); assert.equal(a.state, 'ok');
  a.set('ledger', [{ id: 'b', a: 1 }]); await a.tick(); assert.equal(b.ids(), 'b');
});

test('올리는 도중에 사이트 데이터를 지워도 계정 기록은 남는다', async () => {
  const { s, a, b } = await pair();
  a.before = () => { a.ls = {}; };
  a.add('b'); await a.tick(); await a.tick(); await b.tick();
  assert.equal(b.ids(), 'a,b'); assert.equal(a.ids(), 'a,b'); assert.ok(s.docs('u1').ledger_a);
});

test('오프라인에서 지운 뒤 새로 적으면 섞거나 지우지 않고 묻는다', async () => {
  const { s, a } = await pair();
  a.net(false); a.ls = {}; await a.tick(); a.add('new'); await a.tick();
  a.net(true); await settle();
  assert.equal(a.state, 'choose'); assert.ok(s.docs('u1').ledger_a); assert.equal(a.ids(), 'new');
});

test('무작위: 기기 3대가 오프라인을 오가며 고쳐도 같아지고, 적은 기록이 사라지지 않는다', async () => {
  for (let seed = 1; seed <= 150; seed++) {
    let x = seed * 7919; const rnd = n => (x = (x * 1103515245 + 12345) % 2147483648) % 2147483647 % n;
    const s = new Server(), ds = ['A', 'B', 'C'].map(n => new Device(s, n)), added = new Set(), removed = new Set();
    ds[0].set('trip', FUK); ds[0].add('i0'); added.add('i0');
    for (const d of ds) await d.login();
    let n = 0;
    for (let step = 0; step < 40; step++) {
      const d = ds[rnd(3)], op = rnd(12);
      if (op < 5) { const id = 'i' + (++n); d.add(id); added.add(id); }
      else if (op === 5) { const l = d.get('ledger') || []; if (l.length) { const v = l[rnd(l.length)].id; removed.add(v); d.set('ledger', l.filter(y => y.id !== v)); } }
      else if (op === 6) d.set('budget', rnd(1000));
      else if (op === 7 && rnd(3) === 0) d.swap(rnd(2) ? TYO : FUK, (++clock).toString(36));
      else if (op < 10) d.net(!d.online);
      else if (op === 10) { d.reopen(); await d.login(); }
      if (rnd(2)) await d.tick(); else d.engine.scan();
    }
    for (const d of ds) if (!d.online) d.net(true);
    for (let i = 0; i < 6; i++) for (const d of ds) await d.tick();
    clock += 20000;
    for (let i = 0; i < 6; i++) for (const d of ds) await d.tick();
    const view = d => JSON.stringify(['trip', 'budget', 'vault'].map(k => d.get(k))) + d.ids();
    ds.forEach(d => { assert.equal(d.state, 'ok', 'seed ' + seed); assert.equal(view(d), view(ds[0]), 'seed ' + seed); });
    const text = JSON.stringify(ds[0].ls);
    for (const id of added) if (!removed.has(id)) assert.ok(text.includes('\\"' + id + '\\"'), 'seed ' + seed + ' 잃어버린 기록 ' + id);
    const c = s.commits; for (const d of ds) await d.tick(); assert.equal(s.commits, c, 'seed ' + seed + ' 계속 올림');
  }
});
