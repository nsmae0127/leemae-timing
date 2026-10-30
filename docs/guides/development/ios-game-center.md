# iOS Game Center

iOS 1.0.5 (11)에 선택형 Game Center 연결을 추가했다. ‘내 계정’에서 친구 랭킹 또는 도전 과제를 누르고 기록 공유에 동의한 뒤 Apple Game Center에 로그인한다. 연결하지 않아도 기존 게임·서버 랭킹을 이용할 수 있다.

## 기록 흐름

`게임 결과의 서버 검증·저장 → GET /api/ios/game-center/progress → 네이티브 GameKit → Apple Game Center`

- 서버는 Apple 세션의 사용자에 해당하는 오늘의 데일리 최고 기록과 이미 달성한 업적만 읽는다. 사용자 ID·점수 입력을 받지 않으며 응답 캐시를 금지한다. 앱인토스 서버에는 이 경로가 없다.
- Game Center 조회는 로그인과 별도의 IP당 분당 120회 제한을 사용한다. 기존 로그인 제한은 분당 30회로 유지한다.
- JavaScript는 초기화·동기화·화면 열기만 요청한다. 점수·업적 ID는 네이티브에 넘기지 않는다. 네이티브가 Keychain의 Apple 세션으로 서버를 조회하며, App Store Connect 관리 키를 앱이나 서버에 배포하지 않는다.
- 게임 시작·진행·결과 계산 중과 백그라운드에서는 새 동기화를 예약하지 않는다. 요청은 15초 간격으로 합치고, 일시적인 실패는 최대 세 번 시도한다. 연결 복귀나 새 결과 때 다시 동기화한다.
- 로그아웃·계정 삭제·새 Apple 로그인에서는 공유 동의를 해제한다. 비동기 작업은 시작 당시 Apple 세션과 Game Center 플레이어가 여전히 같은지 확인한다.

이는 정상 앱의 기록 전달 경로를 제한하는 설계다. 변조된 네이티브 바이너리의 GameKit 직접 호출까지 서버가 보증하는 구조는 아니다. 게임 자체의 순위·티켓·보상은 기존 서버 판정을 계속 사용하며 Game Center 순위로 지급하지 않는다.

## 일일 친구 랭킹

- ID: `com.leemae.timing.daily.precision`
- 기준: 데일리 랭킹전의 최소 오차, 정수 밀리초, 오름차순, 최고 기록 유지. 0ms도 유효한 기록이다.
- 한국 시간 매일 자정부터 24시간. Apple의 과거 시작일 제한으로 첫 회차는 **2026-10-30 00:00 KST**에 시작한다.
- 표시 화면은 GameKit의 친구 범위로 열리며 사용자는 Apple UI에서 전체 범위도 볼 수 있다. 앱 서버는 친구 목록을 조회하지 않는다.
- 서버가 반환한 날짜 구간과 GameKit의 현재 회차 시작·기간이 일치해야 한다. 서버 시각과 단조 시간으로 구한 요청 경과 시간을 확인하고, 60초 이상 지난 응답이나 끝난 날짜의 점수는 보내지 않는다. 특정 회차의 `submitScore`를 사용해 자정에 이전 기록이 새 회차로 넘어가는 것을 막는다.

## 도전 과제

| 서버 업적 | Game Center ID 끝부분 | 이름 | 점수 |
| --- | --- | --- | ---: |
| `firstRound` | `firstRound` | 첫 발걸음 | 10 |
| `tenRounds` | `tenRounds` | 시간 여행자 | 10 |
| `perfectZero` | `perfectZero` | 무오차의 순간 | 30 |
| `metronome100` | `firstBoss` | 인간 메트로놈 | 20 |
| `starCollector` | `starCollector` | 별 수집가 | 30 |

ID 접두사는 `com.leemae.timing.`이다. 기존 서버 업적을 재사용하며 Game Center만의 별도 달성 판정을 만들지 않는다. 첫 연결에서는 기존 달성 기록을 조용히 반영하고, 이후 새 달성에는 Apple 배너를 사용한다. 서버 응답·앱·App Store Connect의 식별자는 `src/client/public/data/game-center.json`을 기준으로 맞춘다. 아이콘의 SVG 원본과 1024×1024 RGB PNG는 `src/client/ios/GameCenter/Assets/`에 있다.

## 검증과 남은 기기 확인

클라이언트 408개, 서버 325개, Swift 날짜·점수 정책 17개 검사와 배포용 Archive·IPA 검증을 통과했다. Chromium·WebKit에서 320×568, 375×812, 430×932 크기의 계정 메뉴·스크롤·44px 이상 터치 영역을 확인했다. 디자인은 OpenDesign MCP의 기존 브랜드 문맥을 사용했다.

실제 Apple 계정에서의 Game Center 로그인, 친구 목록이 있는 계정 간 순위 표시, 실제 업적 수신은 TestFlight 기기에서 확인해야 한다. 자동 검사와 컴파일 성공을 이 확인의 대체 증거로 사용하지 않는다. 첫 일일 랭킹은 위 시작일 이후 확인할 수 있다.

```bash
cd src/client
npm run typecheck
npm test
```

저장소 루트에서 서버 테스트와 네이티브 정책 검사를 실행한다.

```bash
dotnet test tests/server/Timing.Server.Tests/Timing.Server.Tests.csproj
swiftc src/client/ios/App/App/GameCenterSyncPolicy.swift tests/client/ios/GameCenterPolicyChecks.swift -o /tmp/timing-gamecenter-policy
/tmp/timing-gamecenter-policy
```

Game Center는 Apple 계정의 별도 기록이다. 타이밍 계정 삭제로 이미 Apple에 전달한 기록이 자동 삭제되지는 않으며, 연결 화면·삭제 안내·개인정보 처리방침에 이 구분을 반영했다.

참고: [Game Center](https://developer.apple.com/game-center/), [반복 리더보드](https://developer.apple.com/documentation/gamekit/creating-recurring-leaderboards), [Apple의 Game Center 개인정보 안내](https://www.apple.com/legal/privacy/data/en/game-center/).
