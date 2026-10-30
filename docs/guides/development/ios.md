# 타이밍 iOS

기존 React 게임을 Capacitor 8.5와 Swift 네이티브 기능으로 묶은 별도 iPhone 앱입니다. 앱인토스와 게임·밸런스 코드는 공유하지만 빌드, 인증, 사용자 기록, 랭킹, 광고 설정은 분리합니다. 토스 이용 기록을 이전하거나 계정을 연결하지 않습니다.

2026-10-24 App Store 공개 조회에서 iOS 1.0.0 출시를 확인했습니다. 다음 업데이트는 **1.0.1 (7)**이며 공유 티켓, AdMob 보상형·스테이지 전면 광고, 실행·복귀 시 시간 동기화 개선, 상단 계정 시트 및 보상 없는 스테이지 랭킹을 포함합니다. ‘타이밍’ 단독 이름의 중복으로 사용자가 선택한 ‘타이밍: 인간 초시계’, 부제 ‘인간 초시계 도전기’를 새 버전에 저장했습니다. 최종 build 7의 Archive·배포 서명·App Store 업로드 및 처리 `VALID`를 확인하고 스토어 이미지·메타데이터와 함께 심사 초안에 추가했습니다. 운영 AdMob SSV의 실제 Google 서명 검증·사용자 저장 확인도 완료했습니다. 개인정보 표시 갱신과 최종 심사 제출은 아직 남아 있습니다. 실제 업로드·심사·운영 반영 상태는 [운영 가이드](../operations/ios-production.md), 스토어 입력 자료는 [1.0.1 출시 자료](../operations/ios-1.0.1-release.md)를 확인합니다.

## 프로젝트

| 항목 | 설정 |
| --- | --- |
| 앱 이름 | 타이밍 |
| Bundle ID / Team | `com.leemae.timing` / `UH7S85QNZ8`, Sign in with Apple 활성화 |
| App Store Connect | Apple ID `6825631821` |
| Xcode | `src/client/ios/App/App.xcodeproj`, scheme `App` |
| 첫 iOS 버전 | 1.0.0 (build 1), 웹 게임 버전과 별도 관리 |
| 지원 | iPhone, iOS 15 이상, 세로 화면 |
| 웹 산출물 | iOS `dist-ios/`, 앱인토스 `dist/`와 `.ait` |
| 인증 | Swift AuthenticationServices → 서버 Apple 검증 → Keychain 세션 |
| 저장 | 별도 Redis, `timing:ios:*` 접두사, 영속 Data Protection 키 |

Capacitor의 네이티브 런타임 및 Swift 브릿지 구조는 [공식 iOS 문서](https://capacitorjs.com/docs/ios)를 따릅니다. 화면 작업은 OpenDesign MCP의 `timing-ios-app-store/brand-spec.md` 컨텍스트를 확인하고 기존 게임 스타일을 유지했습니다.

## 시뮬레이터에서 실행

저장소 루트에서 로컬 전용 서버를 시작합니다. 아래 실행은 메모리 저장소를 사용하므로 서버를 재시작하면 테스트 기록이 초기화됩니다.

```bash
env ASPNETCORE_ENVIRONMENT=Development \
  ASPNETCORE_URLS=http://127.0.0.1:5089 \
  Storage__Mode=Memory Storage__PointLedgerMode=Memory \
  Authentication__Mode=Development \
  dotnet run --project src/server/Timing.Server --no-launch-profile
```

다른 터미널에서:

```bash
npm --prefix src/client ci
npm --prefix src/client run build:ios:simulator
npm --prefix src/client run ios:open
```

Xcode에서 iPhone 시뮬레이터를 선택해 Run 합니다. `Debug + simulator + ios-simulator` 조합에서만 `dev:ios-simulator`를 사용합니다. 실기기와 Release에서는 이 분기가 컴파일되지 않으며, 운영 Apple 서버는 개발 토큰을 거부합니다. 기본 광고 ID는 비어 있어 광고가 표시되지 않습니다.

Swift 패키지를 처음 받으려면 네트워크가 필요합니다. `CapApp-SPM/Package.swift`는 `cap sync ios`가 관리합니다. 네이티브 `App/public`과 `capacitor.config.json`은 생성 파일이므로 `build:ios*`를 먼저 실행합니다.

## Apple 로그인과 계정

1. 서버가 5분짜리 일회용 challenge를 발급합니다.
2. 네이티브 요청에 challenge의 SHA-256 nonce와 무작위 state를 연결합니다. 이름·이메일 scope는 요청하지 않습니다.
3. 서버가 Apple 서명, issuer, Bundle ID audience, 만료, nonce를 검사하고 authorization code를 Apple과 교환합니다. 두 identity token의 subject도 일치해야 합니다.
4. 앱은 불투명한 세션 토큰을 Keychain에 보관합니다. Apple refresh token은 서버에서 Data Protection으로 암호화합니다. 세션은 30일이며 활성 세션의 Apple 연결 상태는 하루마다 갱신합니다.
5. 로그아웃은 해당 세션을 무효화합니다. 살아 있는 WebSocket도 10초 간격으로 인증 상태를 확인합니다. 이 검사는 시작·정지 판정 경로와 별도로 실행합니다.

1.0.1에서는 상단 왼쪽 원형 프로필 버튼으로 **내 계정**을 엽니다. 칭호 버튼은 바로 옆에 유지하고, 사운드 설정은 계정 시트로 옮깁니다. 개인정보 처리방침, 고객 지원, 광고 개인정보 설정(광고 사용 시), 로그아웃, 계정 삭제에 접근합니다. 삭제는 기존 네이티브 확인 창을 거칩니다. Apple 이름·이메일·사진을 요청하지 않고 기존 자동 생성 이름과 기본 프로필 아이콘을 유지합니다. 1.0.0의 홈 하단 **계정 및 설정** 경로도 공개 지원 페이지에 남깁니다.

이번 UI 작업은 OpenDesign 연결·실행 앱을 사용할 수 없어 사용자가 명시적으로 허용한 **‘이번 UI는 기존 스타일로 진행’** 예외에 따라 기존 색상과 컴포넌트를 사용했습니다.

## 스테이지 랭킹

일일·주간·월간·통산 다음에 스테이지 탭을 표시합니다. 서버가 저장한 연속 클리어 기록으로 최대 도달 단계를 계산하며, 같은 단계는 공동순위(1, 1, 3)입니다. 포인트나 티켓 보상·기간 초기화는 없습니다. 기존 이용자 기록은 서버 시작 시 색인에 반영하므로 다시 플레이할 필요가 없습니다. 순위 페이지 이동은 공동순위 숫자가 아닌 이용자 수로 계산합니다. 계정 삭제 시 이 색인도 제거합니다. 데이터 규격은 [WebSocket 문서](../../architecture/websocket-protocol.md)를 따릅니다.

삭제 요청은 즉시 새 로그인과 모든 기존 세션을 차단합니다. 진행 중인 쓰기를 정리할 시간을 60초 확보한 뒤, 30초 주기 작업이 Apple 토큰을 revoke하고 스테이지·칭호·티켓·활성 라운드·랭킹·포인트 원장·광고 증빙·서버 세션을 지웁니다. 외부 장애 시 작업을 보존하고 재시도합니다. 만료 전 세션이나 과거 정산이 기록을 되살리지 않도록 해시 기반 무효화 표식만 31일 유지합니다. 삭제 작업 경고를 운영에서 확인하고 장애를 처리해야 합니다.

이 흐름은 [Apple의 앱 내 계정 삭제 안내](https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion)에 따라 Apple 연결 해제와 사용자 데이터 삭제를 함께 처리합니다. 서버·Redis 백업의 보관 기간과 삭제 정책은 공개 개인정보 처리방침에 별도로 반영합니다.

## iOS 서버 구성

앱인토스 운영 Compose를 재사용하거나 덮어쓰지 않습니다. 별도 템플릿은 `src/server/deploy/ios/compose.yaml`입니다.

```bash
cd src/server/deploy/ios
cp server.env.example .env
# .env에 실제 Apple 값과 서버의 .p8 파일 경로를 입력
docker compose config --quiet
docker compose up -d --build
```

템플릿은 서버를 호스트 `127.0.0.1:5090`에만 노출하고 `IOS_DATA_DIR` 아래에 Redis와 Data Protection 키를 별도 보관합니다. 키 디렉터리는 서버 컨테이너의 UID 1654가 읽고 쓸 수 있어야 합니다. `172.30.50.0/24`가 현재 Docker 네트워크와 겹치지 않는지 확인합니다. 호스트의 HTTPS 프록시에서 별도 iOS 도메인을 이 포트로 전달합니다. 프록시가 컨테이너라면 실제 소스 IP와 네트워크 경로에 맞춰 `IOS_PROXY_IP`와 연결 방식을 설정합니다. 기존 토스 도메인·TLS·라우팅은 유지합니다. 공유 운영 호스트에서는 이미지를 빌드하지 말고 로컬/CI에서 만든 고정 이미지를 전달합니다.

필수 서버 값은 `TIMING_PLATFORM=ios`, Apple Team ID, Key ID, Bundle ID, `.p8` 키입니다. Bundle ID를 바꾸면 Capacitor 설정·Xcode·`Apple:BundleId`를 함께 변경합니다. Apple Developer에서 해당 App ID의 **Sign in with Apple** 기능과 키 연결을 활성화합니다.

`appsettings.iOS.json`은 Redis 원장과 `timing:ios:*` 저장소를 강제하며 사용자 분석 수집의 기본값은 비활성화입니다. 운영에서는 2026-10-30부터 일별 합산 통계를 별도 접두사와 90일 만료로 활성화했습니다. [iOS 지표 운영 가이드](../operations/ios-game-metrics.md)를 참고하세요. Apple 인증 모드는 Postgres 원장이나 토스 저장소 접두사로 시작할 수 없습니다. 템플릿은 단일 Redis 구성입니다. Redis Cluster용 다중 키 슬롯 처리는 포함하지 않습니다. Redis와 `/data/ios-keys`를 함께 영속 보관하고 복구해야 기존 암호화 세션을 읽을 수 있습니다.

프록시는 `/ws`, `/api/ios/*`, `/health/ready`를 iOS 서버로 전달해야 합니다. 네이티브 WebSocket Origin은 `capacitor://localhost`입니다. 공개 서버에 `Authentication__Mode=Development`를 적용하지 않습니다.

## 광고

출시된 1.0.0은 광고가 비활성화되어 있습니다. 새 iOS 앱은 인증 시 `iosRewardTickets: true`를 보내며 서버는 이 표시가 없는 구버전에 AdMob ID를 전달하지 않습니다. `/`를 거부하는 구버전의 초기 데이터 검사를 보호합니다. 광고 단위가 비어 있으면 `capacitor.config.ts`는 AdMob을 네이티브 패키지에서 제외합니다. AdMob의 iOS 앱 ID(`~` 포함)를 `IOS_ADMOB_APP_ID`, 보상형 광고 단위 ID(`/` 포함)를 `IOS_REWARDED_AD_ID`에 설정합니다. 앱과 서버의 보상형 광고 단위 ID는 같아야 합니다. 스테이지 전면 광고 단위는 별도의 `IOS_INTERSTITIAL_AD_ID`에 설정하며 앱과 서버의 ID가 같아야 합니다. 보상형 ID를 재사용하거나 보상형 전면 광고 단위를 설정하지 않습니다.

`npm run build:ios`는 기본 `Info.plist`에서 `Info.generated.plist`를 생성합니다. 광고 사용 시 실제 앱 ID와 Google의 SKAdNetwork 목록을 넣으며, 광고 미사용 시 광고·추적 권한 항목을 넣지 않습니다. 잘못된 ID, 서로 다른 게시자, Google 테스트 ID가 포함된 출시 빌드는 차단합니다. Xcode는 생성된 파일을 사용하므로 `cap sync`만 실행하지 말고 빌드 스크립트를 실행해야 합니다. 광고 도입은 새 앱 빌드와 스토어 개인정보·연령 설정 갱신이 필요한 별도 출시입니다.

UMP 동의 상태를 확인한 뒤에만 광고 SDK를 초기화합니다. 추적 권한을 자동 요청하지 않습니다. 광고가 없는 첫 버전의 `Info.plist`에는 `GADApplicationIdentifier`, `SKAdNetworkItems`, `NSUserTrackingUsageDescription`을 넣지 않습니다. 빌드가 추가하는 네이티브 설정은 [Google 초기 설정 문서](https://developers.google.com/admob/ios/quick-start)를 따릅니다. 요청은 비개인화(`npa`) 및 일반 이용자용 콘텐츠 등급을 사용합니다. AdMob 콘솔의 지역별 동의 메시지와 App Store 개인정보 표시는 별도로 구성해야 합니다. SDK가 수집할 수 있는 IP 기반 대략적 위치, 기기·광고 데이터, 상호작용 및 진단 정보는 [Google 공개 안내](https://developers.google.com/admob/ios/privacy/data-disclosure)를 기준으로 실제 설정과 함께 반영합니다. 사용하지 않는 추적 권한 안내 문구만 남겨 두어도 App Store 제출 검사가 막힐 수 있습니다.

보상 광고는 서버의 일회용 opportunity를 `user_id`, `custom_data`로 전달합니다. AdMob의 Server-side verification URL을 `https://<iOS 도메인>/api/ios/ads/ssv`로 지정하고 보상은 `랭킹전 티켓`, 수량 `1`로 설정합니다. 서버가 [Google SSV 서명](https://developers.google.com/admob/ios/ssv), 광고 단위, 계정, 날짜, 거래 ID를 검증한 후 기존 원자적 티켓 지급 경로를 사용합니다. 콜백이 지연되면 보상 증빙을 유지해 재시도하며, 클라이언트 완료 이벤트만으로 티켓을 지급하지 않습니다.

### 스테이지 전면 광고

AdMob에서 일반 **전면** 형식, 이름 **스테이지 전환**으로 생성합니다. 별도 보상이나 SSV 설정은 없습니다. [Google 전면 광고 안내](https://developers.google.com/admob/ios/interstitial)의 자연스러운 단계 전환 시점에만 표시합니다.

- 성공한 스테이지 4회 이후, 다시 4회 간격으로 검사합니다. 결과 화면의 다음 단계 버튼을 누를 때만 표시합니다.
- 하루 최대 2회, 노출 사이 최소 300초, 보상형 광고 노출·닫힘 후 600초 동안 제외합니다. 날짜가 바뀌어도 직전 광고의 대기 시간은 유지합니다.
- 튜토리얼 101~103, 보스, 새 업적 및 별 보상 결과를 제외합니다. 타이머 진행 중·실패 재도전·랭킹전에서는 표시하지 않습니다.
- 미리 준비된 광고가 없으면 기다리지 않고 다음 단계로 갑니다. 55분 이상 된 광고나 개인정보 동의 변경 전 광고는 표시하지 않습니다.
- iOS는 AdMob의 실제 닫힘 이벤트를 기다립니다. 광고에서 외부 앱을 열었다 돌아오는 것을 광고 닫힘으로 처리하지 않습니다.
- 구버전에는 비활성 정책과 null ID를 전달하는 서버 기능 협상을 유지합니다. 구버전 호환성을 확인한 뒤 iOS 전용 운영 환경에만 반영합니다.

### 실행·복귀 시 시간 동기화

iOS가 비활성화되면 연결된 세션을 정리하고 복귀 시 새로 인증·동기화합니다. 최초 Apple 로그인 시트가 앱을 일시 비활성화하는 경우에는 진행 중인 로그인을 취소하지 않습니다. 화면 복귀 시 시간 응답이 없는 연결은 자동으로 교체하고, 동기화를 마친 뒤에만 게임을 시작합니다.

왕복 시간은 기기 시각 변경에 영향을 받는 `Date.now()` 차이 대신 `performance.now()`로 계산합니다. 초기 동기화와 동시 새로고침은 한 요청 묶음을 공유하며, 끊긴 이전 연결의 결과는 새 연결에 반영하지 않습니다. 서버 판정·어뷰징 검증은 변경하지 않습니다. 네이티브 인증의 URLError와 HTTP 408/429/5xx는 재시도 가능한 실패로 전달하며, Apple 로그인 취소·일반 인증 실패는 자동으로 로그인 창을 반복하지 않습니다. 실제 iPhone에서 잠금·앱 전환·Apple 로그인 후 복귀를 추가 확인해야 합니다.

## iOS 공유 티켓

`IOS_SHARE_URL`의 App Store 링크를 iOS 공유창으로 전달합니다. 기본값은 `https://apps.apple.com/kr/app/id6825631821`입니다. 남은 티켓을 소진한 뒤 공유 완료 1회당 1장, 한국 시간 기준 하루 최대 5장을 받을 수 있습니다. 광고 보상은 별도로 하루 2장입니다.

서버는 `/api/ios/share/opportunity`에서 Apple 세션에 연결된 서명·암호화 영수증을 발급합니다. 공유창이 완료를 반환한 뒤 같은 영수증으로 `claimShareReward`를 보냅니다. 취소·복사·인쇄·저장 작업에는 보상하지 않습니다. iOS 공유 완료 콜백은 상대방의 수신이나 앱 설치를 보증하지 않으며, 기기 변조에 대한 독립적인 공유 증명이 아닙니다. 서버는 계정·날짜·만료·삭제 세대·보상량을 검증하고 원자적 티켓 원장에서 중복 지급과 하루 한도를 제한합니다. 네트워크 단절 후에는 같은 계정·날짜의 보류 영수증을 재사용합니다.

`IosShareReward:Enabled`로 노출·발급·검증을 함께 끌 수 있습니다. Compose 템플릿의 `IOS_SHARE_REWARD_ENABLED`도 이 값에 연결됩니다. 기존 1.0.0 앱은 새 서버에서도 공유 보상 버튼을 활성화하지 않으며 새 앱 업데이트가 필요합니다.

## AdMob 앱 인증과 외부 설정

개발자 웹사이트는 `https://timing-ios-168-107-10-139.sslip.io/support.html`, 인증 파일은 같은 호스트의 `/app-ads.txt`입니다. `src/client/public/ios/app-ads.txt`를 웹서버 `/var/www/timing-ios/app-ads.txt`에 배포합니다. 계정의 게시자 ID는 `pub-9406708857321655`입니다. 여러 단계의 하위 도메인을 축약하는 크롤러를 고려해 API의 점으로 구분된 IP 호스트와 별도인 단일 라벨 호스트를 사용합니다.

App Store Connect의 새 버전 한국어 정보에 **마케팅 URL**로 개발자 웹사이트를 입력해야 합니다. 지원 URL만 등록한 것으로는 충분하지 않습니다. 공개 스토어에 개발자 웹사이트가 반영된 뒤 AdMob에서 파일 업데이트 확인을 요청합니다. 파일 게시와 Google의 인증 완료는 별개입니다.

사용자가 제공한 실제 앱 ID는 `ca-app-pub-9406708857321655~5024776059`, 보상형 광고 단위 ID는 `ca-app-pub-9406708857321655/4269475464`입니다. 클라이언트 `.env.ios.local`과 별도 검증 서버 환경에 반영했습니다. 운영 server6는 구버전 호환 게이트를 유지하며 새 앱용 광고를 활성화했습니다. 전면 광고 단위 ID는 `ca-app-pub-9406708857321655/7250862024`이며 새 iOS 빌드와 검증·운영 서버에 연결합니다.

보상형 광고의 서버 측 확인(SSV) URL을 `https://ios.168.107.10.139.sslip.io/api/ios/ads/ssv`로 지정합니다. 리워드 이름은 정확히 `랭킹전 티켓`, 수량은 `1`입니다. AdMob 콘솔의 **사용자 ID**와 **맞춤 데이터**에 각각 `timing-admob-setup`을 입력하고 **URL 확인 → 확인된 URL 사용 → 저장**합니다. 이 검증 요청도 Google 서명·광고 단위·보상·시간을 모두 확인하며 티켓이나 보상 영수증을 생성하지 않습니다. 실제 앱은 서버에서 받은 계정 ID와 일회용 claim ID를 전달하며 이 설정 확인용 문자열을 사용하지 않습니다. Google 콘솔은 검증 시 `ad_unit=1234567890`을 사용하므로 위 마커와 유효한 Google 서명이 있는 연결 검사에만 해당 값을 허용합니다. 별도 검증용 호스트 `timing-ios-preview-168-107-10-139.sslip.io`의 URL 확인은 성공했습니다. 운영 server6 반영 후 운영 URL 확인·저장을 요청한 상태이며, 검증용 URL을 운영용으로 사용하지 않습니다. 실제 시청 완료·취소·동의·콜백 지연을 실기기에서 검증하기 전에는 광고가 출시된 것으로 간주하지 않습니다.

## 출시 빌드

```bash
cp src/client/ios.env.example src/client/.env.ios.local
# IOS_SERVER_WS_URL, IOS_PRIVACY_URL, IOS_SUPPORT_URL을 실제 공개 주소로 설정
# 광고를 사용할 경우 광고 ID도 설정; 앱 등록 후 IOS_SHARE_URL에 App Store URL 지정
npm --prefix src/client run build:ios
npm --prefix src/client run ios:open
```

Xcode에서 실제 Developer Team과 Bundle ID를 선택하고 Sign in with Apple entitlement를 포함해 Archive합니다. Release 검사 단계는 시뮬레이터·토스 번들, 개발 인증, 비보안 WebSocket, 미설정 Team·개인정보·지원 URL, 광고 사용 시 Google 테스트 App ID를 거부합니다. iOS 버전·빌드 번호는 Xcode에서 관리합니다.

현재 등록된 Bundle ID와 Team을 사용합니다. 전용 Apple 키는 비공개 파일로 운영 서버에 배치되어 있으며 Git에 포함하지 않습니다. 공개 지원·개인정보 페이지는 `public/ios/`에서 관리하며 기존 `public/legal`의 토스 정책과 분리합니다. 실제 운영 주소와 재배포 명령은 운영 가이드를 참고합니다.

## 검증 상태와 남은 확인

2026-10-22 로컬 검증:

- 클라이언트 타입 검사 및 332개 테스트 통과. 광고를 미리 불러와도 현재 시청 중인 광고의 보상 증빙이 바뀌지 않는지 포함해 검사.
- 서버 279개·계약 9개 테스트 통과. 실제 임시 Redis에서 삭제 격리·랭킹 정리, Apple JWT 위조·nonce·일회용 challenge, SSV 위조·계정 혼용을 검사.
- iOS 시뮬레이터에서 홈 → 스테이지 → 시작 → 정지 → 실제 판정 결과 확인. App Store 크기의 스크린샷 촬영.
- 운영 프로필의 시뮬레이터 빌드에서 실제 Apple 계정 인증, 운영 서버의 세션 발급, 스테이지 시작·정지·결과와 서버 기록 저장을 확인했습니다. 앱 종료·재실행 후 저장한 세션으로 다시 연결됐습니다. Apple 인증 검증용 시뮬레이터 빌드에는 `CODE_SIGNING_ALLOWED=NO`를 사용하지 않습니다. Xcode가 `App.app-Simulated.xcent`에 앱 식별자와 Apple 로그인 entitlement를 넣어야 합니다.
- `iphoneos` Release Archive와 App Store 배포 서명·업로드 성공. iOS 1.0.0 (1).
- 앱인토스 `build:ait`와 기존 production artifact 검사 통과.
- 별도 iOS Compose 서버와 Redis를 OCI에 배포하고 HTTPS/WSS, 인증 거부, 백업 실행을 확인.

실제 Apple 계정으로 로그인·취소·재로그인·다른 기기 복구, 운영 서버에서 시작·정지·랭킹, 백그라운드 복귀, 로그아웃, 계정 삭제 후 재가입을 확인해야 합니다. 로컬 개발 인증 플레이 결과를 실제 Apple 로그인 성공으로 간주하지 않습니다. 첫 버전에는 광고가 없었습니다. 1.0.1에서는 동의 차단·개인정보 설정 변경 중 광고 로딩·SSV 지연·위조 및 보상 중복 방지의 자동 검증을 완료했습니다. Google에서 받은 실제 SSV와 실기기 광고 시청 확인은 별도입니다.


## 1.0.1 제출 준비

2026-10-24 검증: 클라이언트 384개, 서버 296개, 계약 9개(총 689개) 통과. 구버전 기능 협상과 게임 시작, SSV 콘솔 시험 ID 및 한글 서명, 시간 동기화·재연결, 스테이지 공동순위·기존 기록·계정 삭제를 포함합니다. 기존 기록 마이그레이션 색인 보완 후 Redis 테스트 2개 및 배포 관련 서버 테스트 52개를 추가 확인했습니다. 실제 AdMob ID가 들어간 iOS Release Archive **1.0.1 (6)**의 서명·앱 ID·광고 단위·SKAdNetwork 50개·SDK 개인정보 매니페스트를 검증했습니다. Archive는 `Local/iOS/Release-20261024/Timing-1.0.1-6.xcarchive`, IPA는 `AppStore-6/App.ipa`이며 SHA-256은 `9ca7a28bd1c4627361e485aa76e25127565f08e985996858c60c1fef99807977`입니다. 320·375·430px 화면에서 프로필·칭호·계정 시트·스테이지 랭킹 및 복귀 재연결을 검증했습니다. 화면 검사의 서버와 네이티브 응답은 모의 환경이며 실기기 광고 노출 증거가 아닙니다.

App Store Connect의 새 버전 `1.0.1`에서 마케팅 URL을 `https://timing-ios-168-107-10-139.sslip.io/support.html`로 등록합니다. 출시된 1.0.0에서는 잠겨 있으며 초안 저장 후 새 빌드 제출·출시가 필요합니다. 공개 등록정보에 개발자 웹사이트가 반영된 다음 AdMob에서 app-ads.txt 업데이트를 확인합니다.

최종 이름·부제·버전 소개·심사 참고사항은 [1.0.1 출시 자료](../operations/ios-1.0.1-release.md)를 사용합니다.

공유·광고 기능 설명:

> 랭킹전 티켓을 모두 사용한 뒤 공유하기 또는 보상형 광고 시청으로 추가 티켓을 받을 수 있어요. 공유 보상은 하루 최대 5장, 광고 보상은 하루 최대 2장입니다. 보상 확인 중 연결이 끊겨도 다시 시도할 수 있도록 개선했어요.

심사 참고사항 초안:

> Apple로 로그인한 뒤 데일리 랭킹전을 이용할 수 있습니다. 기본 티켓 3장을 모두 사용하면 공유 또는 광고 보상 버튼을 이용할 수 있습니다. 보상형 광고는 사용자가 보상 버튼을 눌렀을 때 표시되며, 서버가 Google의 시청 완료 알림을 검증한 후 티켓 1장을 지급합니다. 일반 전면 광고는 스테이지 성공 결과에서 다음 단계로 이동할 때만 제한적으로 표시하며 티켓을 지급하지 않습니다. 공유창을 취소하거나 링크만 복사한 경우에는 보상을 지급하지 않습니다. 상단 왼쪽 프로필 버튼의 내 계정에서 개인정보 처리방침, 광고 개인정보 설정과 계정 삭제에 접근할 수 있습니다.

제출 전에는 AdMob의 지역별 개인정보 메시지, App Store의 광고 포함 여부와 실제 SDK 수집 항목을 업데이트해야 합니다. SDK의 IP 기반 대략적 위치·기기 ID·광고 데이터·상호작용·진단 데이터 및 목적을 [Google 공개 안내](https://developers.google.com/admob/ios/privacy/data-disclosure)와 실제 콘솔 설정에 대조합니다. 앱은 ATT 요청을 하지 않고 비개인화 광고를 요청합니다. 이 설정만으로 모든 SDK 데이터가 수집되지 않는 것으로 표시해서는 안 됩니다.
