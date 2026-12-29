# maimai-friend-manage

maimai DX NET(`maimaidx-eng.com`) 로그인 세션에서 전체 친구의 최근 활동(Activity)과 레이팅을 한눈에 확인하고, 정렬·검색·개별 삭제할 수 있는 북마클릿입니다.

## 주요 기능

- **전체 친구 자동 수집**: 친구 목록의 모든 페이지를 순회하여 이름, 레이팅, 아이콘, `★ 즐겨찾기` / `RIVAL` 여부를 불러옵니다.
- **최근 Activity 조회**: 각 친구의 `friendDetail` 페이지에서 최신 활동 날짜(`YYYY/MM/DD HH:MM`), 경과 시간, 활동 내용을 자동으로 수집합니다.
- **접속 제한(ERROR CODE: 200001) 방지 및 이어서 조회**:
  - 순차 요청(동시 1건), 요청 간 지연(1.0~1.6초), 15건마다 4.5초 쿨다운으로 과도한 요청을 방지합니다.
  - `ERROR CODE: 200001`이 감지되면 재시도 없이 즉시 조회를 중단하고, 6시간 유효한 브라우저 `localStorage` 캐시에 저장된 항목을 유지해 `이어서 조회` / `새로고침`을 지원합니다.
- **정렬 및 필터**:
  - `최근 활동 ↓ / ↑` 정렬 (오래된 순 `↑`으로 정렬하면 미접속·활동 기록 없는 친구를 상단에서 바로 확인할 수 있습니다)
  - `레이팅 ↓ / ↑` 정렬
  - 이름 검색 및 `★/RIVAL 제외` 필터
- **개별 친구 삭제**: 확인 창(즐겨찾기·RIVAL 경고 포함) 후 최신 `token`을 조회해 안전하게 삭제 요청을 전송합니다.

## 북마클릿 등록 방법

브라우저 북마크바에서 **새 북마크 추가**를 누르고, URL 칸에 아래 코드를 그대로 붙여넣으세요.

```javascript
javascript:void((s=>{s.src='https://cdn.jsdelivr.net/gh/chogang/maimai-friend-manage@main/friend-manager.js?t='+Date.now();s.onerror=()=>alert('스크립트를 불러오지 못했습니다.');document.head.appendChild(s)})(document.createElement('script')))
```

## 사용 방법

1. 브라우저에서 [maimai DX NET](https://maimaidx-eng.com/maimai-mobile/friend/)에 로그인합니다.
2. 등록한 북마클릿을 클릭하면 화면 위에 친구 관리 오버레이가 열립니다.
3. 다시 클릭하거나 상단 `닫기` 버튼을 누르면 오버레이가 닫히고 진행 중인 조회도 중단됩니다.

## 참고

- `friend-manager.js`가 `main` 브랜치에 푸시되면 GitHub Actions가 jsDelivr 캐시를 자동으로 퍼지합니다. 수동으로 즉시 갱신하려면 `https://purge.jsdelivr.net/gh/chogang/maimai-friend-manage@main/friend-manager.js`에 접속하거나 `@main` 대신 특정 커밋 해시/태그(`@v1.0.0` 등)를 지정하세요.
- 이미 `ERROR CODE: 200001`로 접속이 잠긴 상태라면 브라우저에서 5~15분 정도 기다렸다가 `이어서 조회`를 눌러 남은 친구만 마저 불러올 수 있습니다.
