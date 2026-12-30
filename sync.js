/* 구글 로그인과 자동 동기화 화면. 합치는 규칙은 sync-core.js에 있습니다. */
(function () {
  'use strict';
  var cfg = window.TVK_FIREBASE, Core = window.SyncCore, Kit = window.TravelKit;
  var box = document.getElementById('gSync'), note = document.getElementById('gSyncNote');
  if (!cfg || !Core || !Kit || !Kit.syncApply || !box) return;

  var CDN = 'https://www.gstatic.com/firebasejs/13.5.1/firebase-';
  var app = (Kit.config && Kit.config.id) || 'app', PREFIX = 'tvk1:' + app + ':';
  var META = 'tvk-sync:' + app, ON = META + ':on', DEV = META + ':device';
  var fb = null, loading = null, user = null, screen = 'home', message = '', working = false;
  var state = 'off', detail = '', okAt = null, engine = null, owner = false, release = null, hideTimer = 0, dirtyPaint = false, retryAt = 0;

  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function put(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
  function device() {
    var d = get(DEV);
    if (!d) { d = Date.now().toString(36) + Math.random().toString(36).slice(2, 8); put(DEV, d); }
    return d;
  }

  /* ── Firebase ── 설정 화면을 열었거나 로그인한 적이 있을 때만 불러옵니다 */
  function loadFirebase() {
    if (loading) return loading;
    loading = Promise.all(['app', 'auth', 'firestore'].map(function (n) { return import(CDN + n + '.js'); })).then(function (m) {
      var a = m[0].initializeApp(cfg);
      fb = { auth: m[1].getAuth(a), A: m[1], db: m[2].getFirestore(a), F: m[2] };
      m[1].onAuthStateChanged(fb.auth, function (u) {
        user = u;
        put(ON, u ? '1' : null);
        if (u) begin(); else end();
        draw();
      });
      draw();
    }).catch(function () { loading = null; fb = null; draw(true); });
    return loading;
  }
  function col(uid) { return fb.F.collection(fb.db, 'users', uid, 'data'); }
  var backend = {
    listen: function (uid, cb, err) {
      return fb.F.onSnapshot(col(uid), { includeMetadataChanges: true }, function (s) {
        var docs = {};
        s.forEach(function (d) { docs[d.id] = d.data(); });
        cb({ docs: docs, live: !s.metadata.fromCache });
      }, err);
    },
    commit: function (uid, sets, dels, seen) {
      var F = fb.F, c = col(uid), ids = Object.keys(sets).concat(dels);
      return F.runTransaction(fb.db, function (tx) {
        return Promise.all(ids.map(function (id) { return tx.get(F.doc(c, id)); })).then(function (snaps) {
          snaps.forEach(function (s, i) {
            if ((s.exists() ? s.data().at : null) !== seen[ids[i]]) throw Object.assign(new Error('conflict'), { code: 'conflict' });
          });
          Object.keys(sets).forEach(function (id) { tx.set(F.doc(c, id), sets[id]); });
          dels.forEach(function (id) { tx.delete(F.doc(c, id)); });
        });
      }).catch(function (e) {
        if (e && (e.code === 'aborted' || e.code === 'failed-precondition')) e = Object.assign(new Error('conflict'), { code: 'conflict' });
        throw e;
      });
    }
  };

  /* ── 동기화 켜고 끄기 ── 창이 여러 개면 하나만 맡습니다 */
  function begin() {
    if (!user || document.hidden) return;
    if (!engine) engine = Core.createEngine({
      store: localStorage, prefix: PREFIX, metaKey: META, device: device(), now: Date.now, backend: backend,
      def: function () { return Kit.config.trip; }, priv: Kit.syncPriv,
      apply: function (i) { if (i.swapped) Kit.syncApply(i); dirtyPaint = true; paint(); },
      status: function (s, d) { state = s; detail = d; if (s === 'ok') okAt = new Date(); draw(); }
    });
    if (owner) { engine.start(user.uid); return; }
    if (release) return;
    if (!navigator.locks) { owner = true; release = function () {}; engine.start(user.uid); return; }
    var cancel = new AbortController();
    release = function () { cancel.abort(); };
    navigator.locks.request(META, { signal: cancel.signal }, function () {
      return new Promise(function (free) {
        owner = true; release = free;
        engine.start(user.uid);
      });
    }).catch(function () {});
  }
  function end() {
    if (engine) engine.stop();
    if (release) release();
    release = null; owner = false; state = 'off'; detail = '';
  }

  /* 입력하던 글자가 있으면 지워지지 않게, 다 쓴 뒤에 화면을 다시 그립니다 */
  function typing() {
    return Array.prototype.some.call(document.querySelectorAll('.tvk input, .tvk textarea'), function (el) {
      return !/^(checkbox|radio|button|file|hidden)$/.test(el.type) && (el === document.activeElement || el.value !== el.defaultValue);
    });
  }
  function paint() { if (dirtyPaint && !typing()) { dirtyPaint = false; Kit.syncApply(null); } }

  setInterval(function () {
    if (document.hidden) return;
    paint();
    if (!owner || !user) return;
    if (state === 'error' && detail !== 'full' && detail !== 'big') {
      if (Date.now() > retryAt) { retryAt = Date.now() + 30000; engine.start(user.uid); }
      return;
    }
    engine.scan();
  }, 2000);
  window.addEventListener('storage', function (e) { if (e.key && e.key.indexOf(PREFIX) === 0 && !owner) { dirtyPaint = true; paint(); } });
  window.addEventListener('online', function () { if (!fb && get(ON)) loadFirebase(); });
  document.addEventListener('visibilitychange', function () {
    clearTimeout(hideTimer);
    if (document.hidden) { if (owner) { engine.scan(); hideTimer = setTimeout(function () { end(); }, 3000); } }
    else if (user) { if (owner) engine.scan(); else begin(); }
    else if (!fb && get(ON)) loadFirebase();
  });
  window.addEventListener('pagehide', function () { if (owner) engine.scan(); });

  /* ── 화면 ── */
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }
  function button(text, cls, run) {
    var b = el('button', 'g-btn ' + cls, text);
    b.type = 'button';
    b.addEventListener('click', run);
    return b;
  }
  function login() {
    if (!fb || working) return;
    working = true; message = '';
    /* 팝업이 막히지 않도록 누른 즉시 엽니다 */
    var p = new fb.A.GoogleAuthProvider();
    p.setCustomParameters({ prompt: 'select_account' });
    fb.A.signInWithPopup(fb.auth, p).catch(function (e) {
      var c = (e && e.code) || '';
      message = /popup-closed|cancelled-popup/.test(c) ? '' :
        /popup-blocked/.test(c) ? '로그인 창이 막혔어요. 브라우저에서 팝업을 허용한 뒤 다시 눌러 주세요.' :
        /unauthorized-domain/.test(c) ? '이 주소는 아직 로그인이 허용되지 않았어요. Firebase의 승인된 도메인에 추가해 주세요.' :
        /network/.test(c) ? '인터넷 연결을 확인한 뒤 다시 눌러 주세요.' : '로그인하지 못했어요. 잠시 뒤 다시 눌러 주세요. (' + (c || '알 수 없음') + ')';
    }).then(function () { working = false; draw(); });
    draw();
  }
  function logout() {
    if (!fb) return;
    if (owner) engine.scan();
    fb.A.signOut(fb.auth).catch(function () { message = '로그아웃하지 못했어요. 다시 눌러 주세요.'; draw(); });
  }
  function statusText() {
    if (!owner) return '⏸️ 다른 창에서 맞추고 있어요. 이 창에도 곧 보여요.';
    if (state === 'ok') return '✅ 모두 맞춰졌어요' + (okAt ? ' (' + okAt.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' }) + ')' : '');
    if (state === 'saving') return '🔄 올리는 중이에요…';
    if (state === 'offline') return '📴 인터넷이 연결되면 자동으로 맞출게요. 기록은 이 기기에 저장돼 있어요.';
    if (state === 'error') return detail === 'full' ? '⚠️ 이 기기의 저장 공간이 부족해서 멈췄어요. 백업 파일을 받은 뒤 오래된 보관 여행을 지워 주세요.' :
      detail === 'big' ? '⚠️ 너무 큰 기록 하나는 올리지 못했어요. 나머지는 맞춰졌어요.' :
      detail === 'permission-denied' ? '⚠️ 계정에 접근할 권한이 없어요. Firebase 보안 규칙을 확인해 주세요. 기록은 이 기기에 그대로 있어요.' :
      '⚠️ 맞추지 못했어요. 잠시 뒤 자동으로 다시 할게요. (' + detail + ')';
    return '🔄 계정의 기록을 확인하는 중이에요…';
  }
  function sideText(s) { return (s.city || '여행지 미정') + ' · 가계부 ' + s.ledger + '건 · 일기 ' + s.journal + '개 · 지난 여행 ' + s.vault + '개'; }
  function draw(failed) {
    box.hidden = screen !== 'settings';
    if (note) note.hidden = state !== 'choose' || screen === 'settings';
    if (box.hidden) return;
    var had = box.contains(document.activeElement) ? document.activeElement.textContent : '';
    box.textContent = '';
    box.appendChild(el('h2', '', '☁️ 내 기기끼리 맞추기'));
    if (message) box.appendChild(el('p', 'g-sync-bad', message));
    if (!user) {
      box.appendChild(el('p', '', '구글로 로그인하면 휴대폰과 PC의 여행 기록이 자동으로 같아져요. 로그인하지 않아도 앱은 지금처럼 쓸 수 있어요.'));
      if (failed || (!fb && !loading)) {
        box.appendChild(el('p', 'g-sync-bad', '로그인 기능을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.'));
        box.appendChild(button('다시 시도', 'g-sync-main', function () { loadFirebase(); draw(); }));
      } else {
        var b = button(!fb ? '준비하는 중…' : working ? '로그인 창을 확인해 주세요…' : '구글로 로그인', 'g-sync-main', login);
        b.disabled = !fb || working;
        box.appendChild(b);
      }
    } else {
      box.appendChild(el('p', 'g-sync-who', user.email || '로그인됨'));
      var sides = state === 'choose' && owner && engine.sides();
      if (sides) {
        box.appendChild(el('p', '', '이 기기와 계정에 서로 다른 기록이 있어요. 어느 쪽 여행으로 이어 갈까요? 고르지 않은 쪽의 여행은 “지난 여행 보관함”에 들어가요.'));
        [['device', '📱 이 기기의 여행 쓰기', sides.device], ['account', '☁️ 계정의 여행 쓰기', sides.account]].forEach(function (x) {
          var c = button('', 'g-sync-pick', function () { engine.choose(x[0]); draw(); });
          c.appendChild(el('strong', '', x[1]));
          c.appendChild(el('span', '', sideText(x[2])));
          box.appendChild(c);
        });
      } else box.appendChild(el('p', '', statusText()));
      box.appendChild(button('로그아웃', 'g-sync-sub', logout));
      box.appendChild(el('p', 'g-sync-small', '로그아웃해도 이 기기의 기록은 지워지지 않아요.'));
    }
    box.appendChild(el('p', 'g-sync-small', '🔒 예약번호, 아이 정보, 여권 만료일, 서류 사진, Gemini 키는 올리지 않아요. 이 기기에만 남아요.'));
    if (had) Array.prototype.some.call(box.querySelectorAll('button'), function (x) { if (x.textContent === had) { x.focus({ preventScroll: true }); return true; } });
  }
  document.addEventListener('tvk-screen', function (e) {
    screen = e.detail;
    if (screen === 'settings' && !fb) loadFirebase();
    draw();
  });
  if (get(ON)) loadFirebase();
})();
