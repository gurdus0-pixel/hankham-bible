/* 한캄성경 독립 웹앱(PWA) 서비스 워커
   - install 시 앱의 모든 정적 파일을 캐시에 저장
   - fetch 시 캐시 우선(Cache-First)으로 응답 → 비행기 모드/오프라인에서도 성경 전체 열람
   - 모든 경로는 상대 경로(./)만 사용 → GitHub Pages 하위 경로(https://<user>.github.io/<repo>/)에서도 동작
   - v7: 후 목소리(녹음 MP3) 재생 중 절 자동 강조·스크롤 추적 추가(이전 hankham-bible-v6 캐시는 activate에서 삭제)
   - v6: 앱 아이콘을 흰 바탕 버건디 가죽 성경책 아이콘으로 교체(icons/icon-180·192·512.png, 이전 hankham-bible-v5 캐시는 activate에서 삭제)
   - v5: 창세기 1장 ‘후 목소리’ MP3를 절 번호 없는 녹음으로 교체(audio/ko/01_001.mp3?v=5, 이전 hankham-bible-v4 캐시는 activate에서 삭제)
   - v4: 창세기 1장 ‘후 목소리’ 녹음 재생(audio/manifest.json + audio/*.mp3) 지원 (이전 hankham-bible-v3 캐시는 activate에서 삭제)
   - 녹음 MP3는 ASSETS에 넣지 않는다(용량 증가로 인한 초기 설치 부담 방지).
     /audio/ 아래의 미디어 파일 요청은 서비스 워커가 가로채지 않고 네트워크로 바로 통과시켜
     브라우저가 Range 요청(탐색)을 그대로 처리하고 캐시에도 쌓지 않는다.
     /audio/manifest.json 은 새 장을 추가하면 즉시 반영되도록 네트워크 우선(오프라인 시 캐시)으로 읽는다.
*/
const VERSION = 'v7';
const CACHE = 'hankham-bible-' + VERSION;

/* 캐시할 정적 파일 목록 (상대 경로). MP3 오디오는 여기에 넣지 않는다. */
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './audio/manifest.json',
  './bible_ot_1.js',
  './bible_ot_2.js',
  './bible_ot_3.js',
  './bible_nt_1.js',
  './bible_front.js',
  './fonts/NotoSerifKR-Regular.woff',
  './fonts/NotoSerifKR-Bold.woff',
  './fonts/NotoSerifKhmer-Regular.woff',
  './fonts/NotoSerifKhmer-Bold.woff',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

/* 설치: 모든 정적 파일을 새 캐시에 담고 바로 활성화 단계로 */
self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(ASSETS.map(function (path) {
        // HTTP 캐시를 건너뛰고 서버의 최신 파일을 받아 둔다
        return new Request(path, { cache: 'reload' });
      }));
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

/* 활성화: 이전 버전 캐시 정리 후 모든 탭을 즉시 제어 */
self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        if (key.indexOf('hankham-bible-') === 0 && key !== CACHE) {
          return caches.delete(key);
        }
        return null;
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

/* 요청 처리 */
self.addEventListener('fetch', function (event) {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  /* ===== 녹음 오디오(/audio/) =====
     - MP3 등 미디어 파일: respondWith를 호출하지 않고 그대로 통과 →
       네트워크에서 직접 받아 스트리밍/Range 탐색을 그대로 지원하고 캐시에 쌓지 않는다.
     - manifest.json: 네트워크 우선(성공 시 캐시 갱신) → 실패(오프라인) 시 캐시 사용. */
  if (url.pathname.indexOf('/audio/') >= 0) {
    if (!/\.json$/i.test(url.pathname)) return; // 미디어 파일은 서비스 워커를 거치지 않음
    event.respondWith(
      fetch(req).then(function (res) {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then(function (cache) { cache.put(req, copy); });
        }
        return res;
      }).catch(function () {
        return caches.open(CACHE).then(function (cache) {
          return cache.match(req, { ignoreSearch: true }).then(function (hit) {
            return hit || Response.error();
          });
        });
      })
    );
    return;
  }

  /* ===== 그 밖의 정적 파일: 캐시 우선(Cache-First) ===== */
  event.respondWith(
    caches.open(CACHE).then(function (cache) {
      // 쿼리스트링을 무시하고 캐시에서 찾는다 (예: ?v=... 로 접근해도 캐시 적중)
      return cache.match(req, { ignoreSearch: true }).then(function (hit) {
        if (hit) return hit;

        // 캐시에 없으면 네트워크에서 받고, 같은 출처의 정상 응답이면 캐시에 보관
        return fetch(req).then(function (res) {
          if (res && res.ok && res.type === 'basic') {
            cache.put(req, res.clone());
          }
          return res;
        }).catch(function () {
          // 오프라인 폴백: 페이지 이동 요청은 index.html로 응답
          if (req.mode === 'navigate') {
            return cache.match('./index.html');
          }
          return Response.error();
        });
      });
    })
  );
});

/* 페이지에서 업데이트를 요청하면 즉시 새 워커로 교체 */
self.addEventListener('message', function (event) {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
