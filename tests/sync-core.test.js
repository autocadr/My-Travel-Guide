'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../sync-core.js');

const J = JSON.stringify;
const reader = o => k => (k in o ? o[k] : null);
const flat = (o, epoch) => { const d = C.flatten(reader(o)); if (epoch) d.epoch = J(epoch); return d; };
const hashes = d => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, C.hash(v)]));
const FUK = { cc: 'JP', city: '후쿠오카', country: '일본', start: '2027-01-03', end: '2027-01-06' };
const TYO = { cc: 'JP', city: '도쿄', country: '일본', start: '', end: '' };
const led = (id, a) => ({ id, d: '2027-01-03', n: '점심', a });
const run = ({ b, ...o }) => C.merge({ base: hashes(b), baseId: C.identity(b, o.def), localAt: {}, remoteAt: {}, newId: 'new1', today: '2026-12-30', priv: false, ...o });

test('개인정보와 기기별 값은 펼친 결과에 들어가지 않는다', () => {
  const d = flat({ trip: FUK, pass: { exp: '2030-01-01' }, rate: { v: 8 }, wx: {}, opts: { big: 1 }, planprev: { p: [] }, stay: { n: 'x' }, kid: { en: 'x' } });
  assert.deepEqual(Object.keys(d), ['trip']);
});

test('펼쳤다가 되돌리면 같다', () => {
  const src = { trip: FUK, plan: [{ day: 1, items: [] }], visited: { a: '2027-01-03' }, kidon: false,
    ledger: [led('b', 1), led('a', 2)], wish: [{ id: 'w1', n: '과자', ok: 0 }], vault: [{ id: 'v2', d: {} }, { id: 'v1', d: {} }] };
  const back = C.unflatten(flat(src), reader(src));
  for (const k of Object.keys(src)) assert.deepEqual(back[k], src[k], k);
  assert.equal(back.pack, null);
});

test('되돌릴 때 새 항목은 뒤에 붙고 id 없는 기기 항목은 남는다', () => {
  const local = { ledger: [led('b', 1), { n: '옛 기록' }] };
  const back = C.unflatten({ ledger_b: J(led('b', 1)), ledger_c: J(led('c', 3)) }, reader(local));
  assert.deepEqual(back.ledger, [led('b', 1), { n: '옛 기록' }, led('c', 3)]);
});

test('보관함은 새 여행이 앞에 온다', () => {
  const back = C.unflatten({ vault_a1: J({ id: 'a1' }), vault_b2: J({ id: 'b2' }) }, reader({}));
  assert.deepEqual(back.vault.map(x => x.id), ['b2', 'a1']);
});

test('두 기기에서 따로 적은 가계부가 모두 남는다', () => {
  const b = flat({ trip: FUK, ledger: [led('a', 1)] });
  const m = run({ b, local: flat({ trip: FUK, ledger: [led('a', 1), led('b', 2)] }), remote: flat({ trip: FUK, ledger: [led('a', 1), led('c', 3)] }) });
  assert.deepEqual(Object.keys(m.docs).sort(), ['ledger_a', 'ledger_b', 'ledger_c', 'trip']);
  assert.equal(m.swapped, false);
});

test('지운 것은 지워지고, 수정과 삭제가 겹치면 수정이 남는다', () => {
  const b = flat({ trip: FUK, ledger: [led('a', 1), led('b', 2), led('c', 3)] });
  const m = run({ b, local: flat({ trip: FUK, ledger: [led('b', 2), led('c', 99)] }), remote: flat({ trip: FUK, ledger: [led('a', 1)] }) });
  assert.deepEqual(Object.keys(m.docs).sort(), ['ledger_c', 'trip']);
  assert.equal(JSON.parse(m.docs.ledger_c).a, 99);
});

test('같은 것을 둘 다 고치면 나중에 고친 쪽이 남는다', () => {
  const b = flat({ trip: FUK, budget: 100 });
  const o = { b, local: flat({ trip: FUK, budget: 200 }), remote: flat({ trip: FUK, budget: 300 }) };
  assert.equal(run({ ...o, localAt: { budget: 20 }, remoteAt: { budget: 10 } }).docs.budget, '200');
  assert.equal(run({ ...o, localAt: { budget: 10 }, remoteAt: { budget: 20 } }).docs.budget, '300');
});

test('날짜만 바꾼 것은 여행을 바꾼 것이 아니다', () => {
  const b = flat({ trip: FUK });
  const m = run({ b, local: flat({ trip: FUK, ledger: [led('a', 1)] }), remote: flat({ trip: { ...FUK, start: '2027-02-01' } }) });
  assert.equal(m.swapped, false);
  assert.ok(m.docs.ledger_a);
  assert.equal(JSON.parse(m.docs.trip).start, '2027-02-01');
});

test('다른 기기가 여행을 바꿨고 여기는 그대로면 새 여행을 받는다', () => {
  const b = flat({ trip: FUK, ledger: [led('a', 1)] });
  const old = { id: 'v1', city: '후쿠오카', cc: 'JP', d: { trip: FUK, ledger: [led('a', 1)] } };
  const m = run({ b, local: { ...b }, remote: flat({ trip: TYO, vault: [old] }, 'v1') });
  assert.deepEqual(Object.keys(m.docs).sort(), ['epoch', 'trip', 'vault_v1']);
  assert.equal(m.swapped, true);
  assert.equal(m.archivedId, 'v1');
});

test('오프라인에서 적는 동안 다른 기기가 여행을 바꾸면 적은 것은 보관함에 남는다', () => {
  const b = flat({ trip: FUK, ledger: [led('a', 1)] });
  const old = { id: 'v1', city: '후쿠오카', cc: 'JP', d: { trip: FUK, ledger: [led('a', 1)] } };
  const m = run({ b, local: flat({ trip: FUK, ledger: [led('a', 1), led('b', 2)] }), remote: flat({ trip: TYO, vault: [old] }, 'v1') });
  assert.equal(JSON.parse(m.docs.trip).city, '도쿄');
  assert.ok(!Object.keys(m.docs).some(k => k.startsWith('ledger_')));
  assert.ok(m.docs.vault_v1);
  assert.deepEqual(JSON.parse(m.docs.vault_new1).d.ledger.map(x => x.id), ['a', 'b']);
  assert.equal(m.archivedId, 'new1');
});

test('여기서 여행을 바꾸는 동안 다른 기기가 적은 것도 보관함에 남는다', () => {
  const b = flat({ trip: FUK });
  const m = run({ b, local: flat({ trip: TYO, vault: [{ id: 'v1', cc: 'JP', city: '후쿠오카', d: { trip: FUK } }] }, 'v1'), remote: flat({ trip: FUK, ledger: [led('z', 5)] }) });
  assert.equal(JSON.parse(m.docs.trip).city, '도쿄');
  assert.equal(m.swapped, false);
  assert.deepEqual(JSON.parse(m.docs.vault_new1).d.ledger.map(x => x.id), ['z']);
});

test('같은 도시로 새 여행을 시작해도 옛 기록과 섞이지 않는다', () => {
  const b = flat({ trip: FUK, ledger: [led('a', 1)] });
  const m = run({ b, local: flat({ trip: FUK, ledger: [led('a', 1), led('b', 2)] }), remote: flat({ trip: FUK, vault: [{ id: 'v9', cc: 'JP', city: '후쿠오카', d: { trip: FUK, ledger: [led('a', 1)] } }] }, 'v9') });
  assert.equal(m.swapped, true);
  assert.ok(!m.docs.ledger_b);
  assert.equal(JSON.parse(m.docs.vault_new1).d.ledger.length, 2);
});

test('다른 기기에서 보관함 여행을 다시 열면 어느 여행인지 알려 준다', () => {
  const v = { id: 'v1', cc: 'JP', city: '후쿠오카', d: { trip: FUK } };
  const b = flat({ trip: TYO, vault: [v] }, 'v1');
  const m = run({ b, local: { ...b }, remote: flat({ trip: FUK, vault: [{ id: 'v2', cc: 'JP', city: '도쿄', d: { trip: TYO } }] }, 'v2') });
  assert.equal(m.restoredId, 'v1');
  assert.equal(m.archivedId, 'v2');
});

test('기록이 있는지 판단한다', () => {
  assert.equal(C.hasContent({}), false);
  assert.equal(C.hasContent(flat({ visited: {}, ledger: [], pcustom: [], kidon: false })), false);
  assert.equal(C.hasContent(flat({ trip: FUK })), true);
  assert.equal(C.hasContent(flat({ wish: [{ id: 'a' }] })), true);
});

test('첫 로그인에서 고르지 않은 쪽은 보관함에 남고 보관함은 합쳐진다', () => {
  const o = { local: flat({ trip: FUK, ledger: [led('a', 1)], vault: [{ id: 'v1', d: {} }] }), remote: flat({ trip: TYO, ledger: [led('z', 9)], vault: [{ id: 'v2', d: {} }] }), localAt: {}, remoteAt: {}, newId: 'new1', today: '2026-12-30', priv: false };
  const dev = C.choose({ ...o, side: 'device' });
  assert.equal(JSON.parse(dev.docs.trip).city, '후쿠오카');
  assert.equal(dev.swapped, false);
  assert.equal(JSON.parse(dev.docs.vault_new1).d.ledger[0].id, 'z');
  assert.ok(dev.docs.vault_v1 && dev.docs.vault_v2 && dev.docs.ledger_a && !dev.docs.ledger_z);
  const acc = C.choose({ ...o, side: 'account' });
  assert.equal(JSON.parse(acc.docs.trip).city, '도쿄');
  assert.equal(acc.swapped, true);
  assert.equal(acc.archivedId, 'new1');
  assert.equal(JSON.parse(acc.docs.vault_new1).city, '후쿠오카');
  assert.ok(acc.docs.ledger_z && !acc.docs.ledger_a);
});

test('예약번호만 있는 여행도 밀려날 때 보관함 자리를 만든다', () => {
  const m = C.choose({ side: 'account', local: {}, remote: flat({ trip: TYO }), localAt: {}, remoteAt: {}, newId: 'new1', today: '2026-12-30', priv: true });
  assert.ok(m.docs.vault_new1);
  assert.equal(m.archivedId, 'new1');
});

test('여행지를 한 번도 안 바꾼 기기는 기본 여행지로 본다', () => {
  const m = run({ b: {}, def: FUK, local: flat({ ledger: [led('a', 1)] }), remote: flat({ trip: FUK, ledger: [led('b', 2)] }) });
  assert.equal(m.swapped, false);
  assert.ok(m.docs.ledger_a && m.docs.ledger_b);
});

test('기록 없는 여행에서 도시만 바뀌어도 옛 도시에 적은 것과 섞이지 않는다', () => {
  const b = flat({ trip: FUK });
  const m = run({ b, local: flat({ trip: FUK, ledger: [led('a', 1)] }), remote: flat({ trip: TYO }) });
  assert.equal(JSON.parse(m.docs.trip).city, '도쿄');
  assert.ok(!m.docs.ledger_a && m.docs.vault_new1);
});
