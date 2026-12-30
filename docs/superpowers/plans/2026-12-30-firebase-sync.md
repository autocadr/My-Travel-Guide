# Firebase 동기화 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 구글 계정으로 로그인하면 그 사람의 기기끼리 여행 기록이 자동으로 맞춰진다.

**Architecture:** 앱 기록(localStorage)을 작은 문서 여러 개로 펼쳐 기기·계정·마지막으로 맞춘 상태를 문서마다 비교해 합친다. 합치기와 동기화 순서는 순수 JS(`sync-core.js`)에 두고 서버는 주입받아 가짜 서버로 시험한다. Firebase 연결과 화면은 `sync.js`가 맡고, 앱 본체는 다시 그리기용 함수 하나만 추가한다.

**Tech Stack:** 순수 JavaScript, Firebase JS SDK 13.5.1(gstatic CDN, 동적 import), `node --test`

**Spec:** docs/superpowers/specs/2026-12-30-firebase-sync-design.md

## Global Constraints
- 저장 위치 `users/{uid}/data/{문서}`, 문서 모양 `{v: JSON 문자열, at: ms 정수, by: 기기 id}`
- 올리는 키만 허용 목록으로 둔다: trip pack ver ovr plan visited pcheck pcustom budget pdone tcheck tcustom bingo favs kidon + 항목별 ledger journal wish + 여행별 vault
- 절대 올리지 않는 것: `tvk-p:*`(예약번호·아이 정보), `tvk-gk`/`tvk-gm`, IndexedDB 서류, pass(여권 만료일), rate, wx, opts, planprev
- firebaseConfig가 없으면 로그인 카드가 아예 보이지 않는다. 받기 전에는 main에 올리지 않는다.
- 고르기 전에는 기기도 계정도 바꾸지 않는다. 글자 16px 이상, 버튼 48px 이상, alert/confirm/prompt 금지.

## Review Focus
1. 같은 폰에서 다른 구글 계정으로 로그인 → 앞사람 기록을 올리지 않고 먼저 묻는다 (Task 2)
2. 오프라인에서 가계부를 쓰는 동안 다른 기기가 새 여행으로 바꿈 → 기록이 섞이거나 사라지지 않고 보관함에 남는다 (Task 1)
3. 방금 올린 뒤 옛 상태의 알림이 늦게 도착 → 새 기록이 되돌아가지 않는다 (Task 2)
4. 두 기기가 같은 문서를 거의 동시에 올림 → 늦은 쪽이 거절되고 다시 합친 뒤 올린다 (Task 2)
5. 저장 공간 부족이나 1MiB를 넘는 기록 → 삭제로 오해하지 않고 오류로 알린다 (Task 1, 2)

## Task 1: 펼치기와 합치기 — `sync-core.js`, `tests/sync-core.test.js`
**Produces** (`window.SyncCore` / `module.exports`):
- `hash(str) -> string`
- `flatten(read: key=>any) -> {docId: string}`; 항목은 `ledger_<id>`, 보관함은 `vault_<id>`, id 없는 항목은 제외
- `unflatten(docs, read) -> {key: any|null}`; 기존 순서를 지키고 새 항목은 id 순으로 뒤에, id 없는 기기 항목은 유지
- `hasContent(docs) -> boolean`
- `merge({base, local, remote, localAt, remoteAt, newId, today, priv}) -> {docs, archivedId, restoredId, swapped}`; base는 docId→hash, 없으면 null 불가
- `choose({side:'device'|'account', local, remote, ...}) -> merge와 같은 모양`; 밀린 여행은 보관함으로, 보관함은 합집합

문서별 규칙: 한쪽만 바뀌면 그쪽 / 둘 다 바뀌면 at이 큰 쪽 / 수정과 삭제가 겹치면 수정이 남음.
여행 묶음 규칙: `epoch`(새 여행을 시작할 때 생긴 보관함 id) + cc + city가 다르면 묶음째로 한쪽을 고르고, 양쪽 다 바뀌었으면 밀린 쪽을 보관함에 넣는다. 여행을 바꾼 쪽이 이기고, 둘 다 바꿨으면 계정 쪽이 이긴다.

- [ ] 실패하는 시험: 제외 키가 결과에 없음 / 왕복해도 같음 / 두 기기의 가계부 추가가 모두 남음 / 삭제가 전달됨 / 수정 대 삭제 / 같은 문서는 나중 것 / 여행 교체 중 기록이 보관함에 남음 / 날짜만 바꾼 것은 교체가 아님 / choose 양쪽
- [ ] `node --test tests/` → FAIL 확인, 구현, PASS 확인, 커밋

## Task 2: 동기화 순서 — `sync-core.js`의 `createEngine`
**Produces:** `createEngine({store, prefix, metaKey, backend, now, device, apply, status, priv}) -> {start(uid), stop(), scan(), choose(side), state()}`
- `backend.listen(uid, cb({docs:{id:{v,at,by}}, live:boolean}), err) -> stop`
- `backend.commit(uid, sets, dels, seen) -> Promise`; 서버 문서의 at이 `seen`과 다르면 `code:'conflict'`로 거절
- 상태: off connecting choose saving ok offline error
- `live:false`(캐시) 알림으로는 합치지 않는다. 올린 뒤에는 그 내용이 반영된 알림이 올 때까지 옛 알림을 무시한다.

- [ ] 실패하는 시험(가짜 서버, 기기 두 대): 추가·수정·삭제 전달 / 오프라인 뒤 합치기 / 앱을 껐다 켜도 이어짐 / 빈 기기는 받기만 / 양쪽에 있으면 choose 전 변화 없음 / Review Focus 1·3·4·5
- [ ] FAIL 확인, 구현, PASS 확인, 커밋

## Task 3: 보안 규칙 — `firestore.rules`
- [ ] `users/{uid}/data/{id}`만 본인에게 허용, 쓰기는 v·at·by 세 칸과 형식·크기(1,000,000자)를 검사, 나머지는 전부 거부. 커밋. 실제 확인은 Task 5에서.

## Task 4: 앱 연결과 화면 — `index.html`, `sync.js`, `sync-config.js`, `sw.js`
- `index.html`: TravelKit에 `syncApply({archivedId, restoredId, swapped})`와 `syncPriv()` 추가, 설정 화면에서만 보이는 `<section id="gSync">`, 스크립트 세 줄
- `sync-config.js`: `window.TVK_FIREBASE = null`
- `sync.js`: SDK는 설정 화면을 열었거나 로그인한 적이 있을 때만 불러온다. 팝업 로그인, 로그아웃, 상태 문구, 기록 고르기, 여러 탭 중 하나만 동기화(Web Locks). `backend.commit`은 `runTransaction`
- `sw.js`: 새 파일 셋을 캐시 목록에 넣고 캐시 이름을 v3으로

- [ ] 로컬 서버와 가짜 Firebase로 두 브라우저를 띄워 시험: 로그인 전 화면 그대로 / 추가가 다른 기기에 보임 / 오프라인 / 고르기 / 360px 넘침 없음 / 설정값이 없으면 카드 없음 / 올라간 내용에 제외 정보 없음
- [ ] 통과 확인, 커밋

## Task 5: 실제 Firebase 연결 (firebaseConfig를 받은 뒤)
- [ ] 설정값과 규칙 적용, 본인 읽기·쓰기 성공과 비로그인 접근 거절 확인, main에 합쳐 배포, 실제 사이트 확인
