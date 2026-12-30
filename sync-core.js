/* 여행 기록 합치기와 동기화 순서. 화면이나 Firebase를 모르는 순수 코드라서 node로 시험할 수 있습니다. */
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.SyncCore = make();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  /* 여기 적힌 것만 올립니다. 예약번호·아이 정보·여권 만료일·Gemini 키·서류는 넣지 마세요. */
  var SINGLE = ['trip', 'pack', 'ver', 'ovr', 'plan', 'visited', 'pcheck', 'pcustom', 'budget', 'pdone', 'tcheck', 'tcustom', 'bingo', 'favs', 'kidon'];
  var LISTS = ['ledger', 'journal', 'wish'];
  var KEYS = SINGLE.concat(LISTS, ['vault']);

  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function hash(s) {
    var a = 0xdeadbeef, b = 0x41c6ce57;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (b >>> 0).toString(36) + '.' + (a >>> 0).toString(36) + '.' + s.length.toString(36);
  }
  function parse(s) { try { return JSON.parse(s); } catch (e) { return null; } }
  function listOf(id) {
    var name = id.slice(0, id.indexOf('_'));
    return LISTS.indexOf(name) >= 0 ? name : '';
  }
  function isVault(id) { return id.indexOf('vault_') === 0; }
  function isTrip(id) { return SINGLE.indexOf(id) >= 0 || !!listOf(id); }
  function hasId(x) { return !!x && typeof x === 'object' && x.id != null && x.id !== ''; }
  function docId(name, id) { return name + '_' + encodeURIComponent(String(id)); }

  function flatten(read) {
    var d = {};
    SINGLE.forEach(function (k) { var v = read(k); if (v != null) d[k] = JSON.stringify(v); });
    LISTS.concat('vault').forEach(function (k) {
      var v = read(k);
      if (Array.isArray(v)) v.forEach(function (x) { if (hasId(x)) d[docId(k, x.id)] = JSON.stringify(x); });
    });
    return d;
  }
  function idOrder(a, b) {
    a = String(a.id); b = String(b.id);
    return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
  }
  function unflatten(docs, read) {
    var out = {};
    SINGLE.forEach(function (k) { out[k] = has(docs, k) ? parse(docs[k]) : null; });
    LISTS.concat('vault').forEach(function (k) {
      var left = {}, list = [], old = read(k);
      Object.keys(docs).forEach(function (id) {
        if (id.indexOf(k + '_') === 0) { var x = parse(docs[id]); if (hasId(x)) left[docId(k, x.id)] = x; }
      });
      (Array.isArray(old) ? old : []).forEach(function (x) {
        if (!hasId(x)) { list.push(x); return; }
        var id = docId(k, x.id);
        if (has(left, id)) { list.push(left[id]); delete left[id]; }
      });
      list = list.concat(Object.keys(left).map(function (id) { return left[id]; }).sort(idOrder));
      if (k === 'vault') list.sort(function (a, b) { return idOrder(b, a); });
      out[k] = list.length ? list : null;
    });
    return out;
  }

  function filled(s) {
    var v = parse(s);
    return v && typeof v === 'object' ? Object.keys(v).length > 0 : !!v;
  }
  function hasRecords(d) {
    return Object.keys(d).some(function (id) { return id !== 'trip' && isTrip(id) && filled(d[id]); });
  }
  function hasContent(d) {
    return has(d, 'trip') || hasRecords(d) || Object.keys(d).some(isVault);
  }
  function tripOf(d, def) { return (has(d, 'trip') && parse(d.trip)) || def || {}; }
  function identity(d, def) {
    var t = tripOf(d, def);
    return [(has(d, 'epoch') && parse(d.epoch)) || '', t.cc || '', t.city || ''].join('|');
  }
  function pick(d, test) {
    var o = {};
    Object.keys(d).forEach(function (id) { if (test(id)) o[id] = d[id]; });
    return o;
  }
  function archive(d, o) {
    var t = tripOf(d, o.def), v = unflatten(d, function () { return null; }), keep = { trip: t };
    SINGLE.concat(LISTS).forEach(function (k) { if (k !== 'trip' && v[k] != null) keep[k] = v[k]; });
    return JSON.stringify({ id: o.newId, city: t.city || '', country: t.country || '', cc: t.cc || '', start: t.start || '', end: t.end || '', at: o.today, d: keep });
  }
  function mergeDocs(ids, o) {
    var out = {};
    ids.forEach(function (id) {
      var l = o.local[id], r = o.remote[id], b = o.base[id], v;
      if (l === r) v = l;
      else if ((l === undefined ? undefined : hash(l)) === b) v = r;
      else if ((r === undefined ? undefined : hash(r)) === b) v = l;
      else if (l === undefined) v = r;
      else if (r === undefined) v = l;
      else v = (o.localAt[id] || 0) > (o.remoteAt[id] || 0) ? l : r;
      if (v !== undefined) out[id] = v;
    });
    return out;
  }
  function union(a, b) {
    var o = {};
    Object.keys(a).concat(Object.keys(b)).forEach(function (id) { o[id] = 1; });
    return Object.keys(o);
  }
  function tripChanged(d, base) {
    return union(d, base).some(function (id) {
      return isTrip(id) && (has(d, id) ? hash(d[id]) : undefined) !== base[id];
    });
  }
  /* 기기의 현재 여행이 다른 여행으로 바뀔 때, 예약번호 같은 기기 전용 정보가 따라갈 자리를 찾습니다 */
  function swapInfo(docs, o, archivedId) {
    var ep = has(docs, 'epoch') ? parse(docs.epoch) : null, t = tripOf(docs, o.def), restored = null;
    if (!archivedId && ep && has(docs, docId('vault', ep))) archivedId = ep;
    if (!archivedId && o.priv) { docs[docId('vault', o.newId)] = archive(o.local, o); archivedId = o.newId; }
    Object.keys(o.local).forEach(function (id) {
      if (!isVault(id) || has(docs, id)) return;
      var v = parse(o.local[id]) || {};
      if (v.cc === t.cc && v.city === t.city) restored = v.id;
    });
    return { docs: docs, swapped: true, archivedId: archivedId || null, restoredId: restored };
  }

  function merge(o) {
    var ids = union(o.local, o.remote), same = identity(o.local, o.def) === identity(o.remote, o.def);
    if (same) return { docs: mergeDocs(ids, o), swapped: false, archivedId: null, restoredId: null };
    var docs = mergeDocs(ids.filter(isVault), o);
    /* 계정 쪽 여행이 바뀌었으면 계정이, 기기 쪽만 바뀌었으면 기기가 이깁니다 */
    var useLocal = identity(o.remote, o.def) === o.baseId;
    var win = useLocal ? o.local : o.remote, lose = useLocal ? o.remote : o.local;
    var part = pick(win, function (id) { return isTrip(id) || id === 'epoch'; });
    Object.keys(part).forEach(function (id) { docs[id] = part[id]; });
    var arc = null;
    if (tripChanged(lose, o.base) && hasRecords(lose)) { docs[docId('vault', o.newId)] = archive(lose, o); arc = o.newId; }
    return useLocal ? { docs: docs, swapped: false, archivedId: null, restoredId: null } : swapInfo(docs, o, arc);
  }
  function choose(o) {
    var dev = o.side === 'device', win = dev ? o.local : o.remote, lose = dev ? o.remote : o.local;
    var docs = pick(win, function (id) { return isTrip(id) || id === 'epoch'; });
    [o.local, o.remote].forEach(function (d) { Object.keys(d).forEach(function (id) { if (isVault(id)) docs[id] = d[id]; }); });
    var arc = null;
    if (hasRecords(lose)) { docs[docId('vault', o.newId)] = archive(lose, o); arc = o.newId; }
    if (dev) {
      docs.epoch = JSON.stringify(o.newId);
      return { docs: docs, swapped: false, archivedId: null, restoredId: null };
    }
    return swapInfo(docs, o, arc);
  }

  /* ── 동기화 순서 ──
     기기에 "마지막으로 계정과 맞춘 상태"를 적어 두고(meta), 기기·계정·그 상태를 비교해 합칩니다. */
  var LIMIT = 900000, WAIT = 10000;
  function bytes(s) {
    var n = 0;
    for (var i = 0; i < s.length; i++) { var c = s.charCodeAt(i); n += c < 128 ? 1 : c < 2048 ? 2 : c >= 0xd800 && c < 0xe000 ? 2 : 3; }
    return n;
  }
  function hashAll(d) { var o = {}; Object.keys(d).forEach(function (id) { o[id] = hash(d[id]); }); return o; }
  function sameDocs(a, b) { return union(a, b).every(function (id) { return id === 'epoch' || a[id] === b[id]; }); }

  function createEngine(o) {
    var store = o.store, uid = null, off = null, gen = 0, state = 'off', detail = '';
    var remote = null, live = false, busy = false, asking = false, wait = null, late = null;
    var meta = load();

    function load() {
      var m = parse(store.getItem(o.metaKey) || '') || {};
      return { uid: m.uid || null, base: m.base || {}, baseId: m.baseId || '', at: m.at || {}, epoch: m.epoch || null, vids: m.vids || null };
    }
    function save() { store.setItem(o.metaKey, JSON.stringify(meta)); }
    function read(k) { return parse(store.getItem(o.prefix + k) || 'null'); }
    function set(s, d) {
      d = d || '';
      if (s === state && d === detail) return;
      state = s; detail = d;
      if (o.status) o.status(s, d);
    }
    function vaultIds() { return (read('vault') || []).filter(hasId).map(function (x) { return String(x.id); }); }

    /* 기기에서 바뀐 것과 바뀐 때를 적어 둡니다. 로그아웃이나 오프라인 중에도 불러도 됩니다. */
    function look() {
      /* 맞춘 기록(meta)까지 사라졌다면 브라우저에서 사이트 데이터를 통째로 지운 것입니다.
         사용자가 기록을 하나씩 지운 것이 아니므로, 처음 쓰는 기기처럼 계정에서 다시 받습니다. */
      if (meta.uid && store.getItem(o.metaKey) == null) meta = load();
      var ids = vaultIds(), fresh = meta.vids ? ids.filter(function (id) { return meta.vids.indexOf(id) < 0; }) : [], dirty = false;
      if (fresh.length) meta.epoch = fresh.map(function (id) { return { id: id }; }).sort(idOrder).pop().id;
      if (!meta.vids || meta.vids.join() !== ids.join()) { meta.vids = ids; dirty = true; }
      var docs = flatten(read), now = o.now();
      if (meta.epoch) docs.epoch = JSON.stringify(meta.epoch);
      union(docs, meta.base).concat(Object.keys(meta.at)).forEach(function (id) {
        var h = has(docs, id) ? hash(docs[id]) : '', b = meta.base[id] || '';
        if (h === b) { if (meta.at[id]) { delete meta.at[id]; dirty = true; } }
        else if (!meta.at[id] || meta.at[id].h !== h) { meta.at[id] = { h: h, t: now }; dirty = true; }
      });
      if (dirty) save();
      return docs;
    }
    function texts() { var d = {}; Object.keys(remote).forEach(function (id) { d[id] = remote[id].v; }); return d; }
    function options(local) {
      var t = {}, r = {}, n = o.now();
      Object.keys(meta.at).forEach(function (id) { t[id] = meta.at[id].t; });
      Object.keys(remote).forEach(function (id) { r[id] = remote[id].at; });
      var used = vaultIds().concat(Object.keys(remote).filter(isVault).map(function (id) { return decodeURIComponent(id.slice(6)); }));
      while (used.indexOf(n.toString(36)) >= 0) n++;
      var d = new Date(n), two = function (x) { return (x < 10 ? '0' : '') + x; };
      return { base: meta.base, baseId: meta.baseId, local: local, remote: texts(), localAt: t, remoteAt: r, newId: n.toString(36),
        today: d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()), priv: !!(o.priv && o.priv()), def: o.def && o.def() };
    }

    function sync() {
      if (!uid) return;
      var local;
      try { local = look(); } catch (e) { return set('error', 'full'); }
      if (wait && o.now() > wait.until) { wait = null; if (late) { remote = late; late = null; } }
      if (!live) return set(remote || state !== 'connecting' ? 'offline' : 'connecting');
      if (!remote || busy) return;
      var opt = options(local);
      if (meta.uid !== uid && !sameDocs(local, opt.remote)) {
        var mine = hasContent(local) || opt.priv, theirs = Object.keys(remote).length > 0;
        if (mine && (theirs || meta.uid)) { asking = true; return set('choose'); }
        opt.base = {}; opt.baseId = '';
        return settle(mine ? { docs: local } : { docs: opt.remote, swapped: false }, local);
      }
      if (meta.uid !== uid) { opt.base = {}; opt.baseId = identity(opt.remote, opt.def); }
      asking = false;
      settle(merge(opt), local);
    }

    function settle(result, local) {
      var docs = result.docs, def = o.def && o.def(), changed = !sameDocs(docs, local) || docs.epoch !== local.epoch;
      if (changed) {
        var vals = unflatten(docs, read), undo = [];
        try {
          KEYS.forEach(function (k) {
            var key = o.prefix + k, was = store.getItem(key), next = JSON.stringify(vals[k]);
            if (was === next || (was == null && vals[k] == null)) return;
            undo.push([key, was]);
            store.setItem(key, next);
          });
        } catch (e) {
          undo.reverse().forEach(function (u) { try { store.setItem(u[0], u[1] == null ? 'null' : u[1]); } catch (e2) {} });
          return set('error', 'full');
        }
      }
      var now = texts();
      meta.uid = uid; meta.base = hashAll(now); meta.baseId = identity(now, def);
      meta.epoch = has(docs, 'epoch') ? parse(docs.epoch) : null; meta.vids = vaultIds();
      try { docs = look(); save(); } catch (e) { return set('error', 'full'); }
      if (changed && o.apply) o.apply({ swapped: !!result.swapped, archivedId: result.archivedId || null, restoredId: result.restoredId || null });
      push(docs);
    }

    function push(docs) {
      var sets = {}, dels = [], seen = {}, big = false, t = o.now(), my = gen;
      union(docs, remote).forEach(function (id) {
        var r = remote[id];
        if (r && r.v === docs[id]) return;
        if (!has(docs, id)) dels.push(id);
        else if (bytes(docs[id]) > LIMIT) { big = true; return; }
        else sets[id] = { v: docs[id], at: Math.max(t, r ? r.at + 1 : 0), by: o.device };
        seen[id] = r ? r.at : null;
      });
      var done = function () { set(big ? 'error' : 'ok', big ? 'big' : ''); };
      if (!Object.keys(sets).length && !dels.length) return done();
      busy = true; set('saving');
      o.backend.commit(uid, sets, dels, seen).then(function () {
        if (my !== gen) return;
        busy = false;
        wait = wait || { sets: {}, dels: {} };
        wait.until = o.now() + WAIT;
        Object.keys(sets).forEach(function (id) { remote[id] = sets[id]; wait.sets[id] = sets[id].at; delete wait.dels[id]; });
        dels.forEach(function (id) { wait.dels[id] = remote[id].at; delete wait.sets[id]; delete remote[id]; });
        meta.base = hashAll(texts()); meta.baseId = identity(texts(), o.def && o.def());
        try { look(); save(); } catch (e) { return set('error', 'full'); }
        done();
        sync();
      }, function (e) {
        if (my !== gen) return;
        busy = false;
        var code = (e && e.code) || 'unknown';
        /* 다른 기기가 먼저 올렸으면 새 알림을 받은 뒤 다시 합칩니다 */
        if (code === 'conflict') return;
        if (code === 'unavailable' || code === 'deadline-exceeded') return set('offline');
        set('error', code);
      });
    }
    function reflected(d) {
      return Object.keys(wait.sets).every(function (id) { return d[id] && d[id].at >= wait.sets[id]; }) &&
        Object.keys(wait.dels).every(function (id) { return !d[id] || d[id].at > wait.dels[id]; });
    }

    return {
      start: function (id) {
        this.stop();
        var my = gen;
        uid = id; set('connecting');
        off = o.backend.listen(id, function (s) {
          if (my !== gen) return;
          live = !!s.live;
          if (!live) return set('offline');
          if (wait && !reflected(s.docs)) { late = s.docs; return; }
          wait = null; late = null; remote = s.docs;
          sync();
        }, function (e) { if (my === gen) { live = false; set('error', (e && e.code) || 'unknown'); } });
      },
      stop: function () {
        gen++;
        if (off) off();
        off = null; uid = null; remote = null; live = false; busy = false; asking = false; wait = null; late = null;
        meta = load();
        set('off');
      },
      scan: function () { if (uid) sync(); else if (meta.uid) { try { look(); } catch (e) {} } },
      choose: function (side) {
        if (!uid || !asking || !live || busy) return false;
        var local = look(), opt = options(local);
        opt.side = side; asking = false;
        settle(choose(opt), local);
        return true;
      },
      /* 어느 쪽을 쓸지 고를 때 보여 줄 요약 */
      sides: function () {
        if (!remote) return null;
        var sum = function (d) {
          var n = function (k) { return Object.keys(d).filter(function (id) { return id.indexOf(k + '_') === 0; }).length; };
          return { city: tripOf(d, o.def && o.def()).city || '', ledger: n('ledger'), journal: n('journal'), vault: n('vault') };
        };
        return { device: sum(flatten(read)), account: sum(texts()) };
      },
      state: function () { return state; }
    };
  }

  return { KEYS: KEYS, hash: hash, flatten: flatten, unflatten: unflatten, hasContent: hasContent, identity: identity, merge: merge, choose: choose, createEngine: createEngine };
});
