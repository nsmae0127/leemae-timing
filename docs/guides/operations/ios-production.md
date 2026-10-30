# 타이밍 iOS 운영

2026-10-30 API 및 웹 조회에서 **1.0.5 (11)은 `READY_FOR_SALE` / 배포 준비됨**이다. [Game Center 구현·설정·검증 및 제출 기록](ios-1.0.5-game-center.md), [1.0.4 제출 기록](ios-1.0.4-release.md)을 참고한다. 아래 날짜별 기록의 이미지·심사 상태는 해당 시점의 이력이다.

## 2026-10-30 iOS 일별 통계 활성화

공개 개인정보처리방침과 App Store Connect의 분석 목적·계정 연결 표시를 반영한 뒤 **11:40:44 KST**에 서버 `ios-analytics-20261030-1` 전환을 완료했다. 클라이언트 바이너리와 스토어 버전을 새로 제출하지 않았다. 수집 시작 시각은 새 인스턴스로 경로를 바꾼 **11:40:29 KST**이며 첫날은 부분 집계다.

DAU·플레이·스테이지·광고 보상 결과를 iOS 전용 접두사에 최대 90일 보관하며 운영 환경에서만 활성화했다. 조회 도구 `/opt/timing/ios/report-metrics.py`를 설치했고 `collectionEnabled=true`를 확인했다. 첫 보고서는 실제 이용 전의 `not_available`로, 0명이나 0판을 의미하지 않는다. [지표 정의·조회·검증·복구 기록](ios-game-metrics.md)을 따른다.

공개 readiness 64회 모두 HTTP 200, 서버 재시작·OOM·Error/Critical 로그 0회를 확인했다. 기존 Redis 키 166개의 값·존재 여부, 다른 서비스와 Apple/Data Protection 키를 유지했다. 미인증 Game Center 조회는 계속 `401`이다.

## 2026-10-26 배포 기록

2026-10-26 현재 공개 앱은 **1.0.2 (8)**이며 **1.0.3 (9)는 심사 대기 중**입니다.
같은 날 **17:17:26 KST**에 랭킹 서버 `ios-ranking-20261026-1` 적용을 완료하고,
**17:20:52 KST**에 1.0.3을 심사 제출했습니다. 승인 후 자동 출시되며,
새 랭킹 UI는 1.0.3에서 활성화됩니다. 기존 1.0.2는 같은 서버에서 기존 동작을 유지합니다.
[1.0.3 배포·심사·복구 기록](ios-1.0.3-release.md),
[앞선 서버 최적화 기록](ios-server-performance-20261026.md), [1.0.2 출시 기록](ios-1.0.2-release.md)을 참고하세요.
이번 배포 관찰에서 공개 접속 점검 실패·기존 데이터 변경·누락은 없었습니다.
공용 프록시 연결 한도는 그대로이며 별도 격리 부하 결과가 운영 수용량을 보장하지는 않습니다.
AdMob 앱 인증 상태는 이번 배포 범위에 포함하지 않았습니다. 아래 이전 기록은 당시 상태를 보존합니다.

## 2026-10-24 출시 후 광고와 뒤로가기 점검

- 운영 readiness는 `ready`, `shareRewardEnabled=true`, `adRewardEnabled=true`, `storyInterstitialAdEnabled=true`입니다. 광고 비활성화 설정 때문에 차단된 상태는 아닙니다.
- AdMob 앱 `5024776059`의 앱 인증은 ‘확인 안됨’, 승인 상태는 ‘검토 필요’, 상태 세부정보는 ‘광고 게재가 제한됨 / Verify app to lift limit’입니다. 보상형 단위 `4269475464`, 전면 단위 `7250862024`는 앱 설정과 일치합니다.
- AdMob의 **앱 인증 → 업데이트 확인**을 실행했으나 ‘app-ads.txt 파일을 설정했지만 세부정보가 AdMob 계정의 정보와 일치하지 않는 것 같습니다’가 다시 표시됐습니다. app-ads.txt 목록에는 크롤링 URL이나 최종 크롤링 데이터가 아직 없습니다.
- 공개 `https://timing-ios-168-107-10-139.sslip.io/app-ads.txt`는 정상 응답하며 게시자 행은 `google.com, pub-9406708857321655, DIRECT, f08c47fec0942fa0`입니다. 최신 App Store 응답의 1.0.1 `sellerUrl`도 같은 호스트의 `/support.html`입니다. 캐시된 lookup 응답에는 여전히 1.0.0과 빈 `sellerUrl`이 나타나고, 캐시를 구분한 최신 응답에는 1.0.1과 올바른 URL이 나타났습니다. 스토어 정보 전파·Google 재수집 지연은 가능한 원인이며, AdMob에서 실제 인식한 URL이 없어 확정할 수 없습니다.
- Google의 [앱 인증 안내](https://support.google.com/admob/answer/14538460?hl=en)에 따르면 app-ads.txt 인증 후 앱 준비 검토가 시작됩니다. 인증·승인 완료와 실제 기기의 광고 시청·SSV 보상 지급은 아직 확인하지 못했습니다. 파일 배포나 SSV 콘솔 연결 검사 성공을 광고 게재 정상화로 간주하지 않습니다.
- 별도 시뮬레이터에서 운영 AdMob 앱 ID로 UMP를 호출해 `no form(s) configured for the input app ID` 오류(code 4)와 동시에 `canRequestAds=true`가 반환되는 것을 재현했습니다. AdMob 콘솔에도 게시된 유럽 규정 동의 메시지가 없었습니다. 기존 Capacitor AdMob 브리지는 오류가 나면 이 허용 상태를 전달하지 않고 거부하므로, 앱은 실제 광고 로드 전에 중단됐습니다.
- `TimingNative.adConsentStatus()`를 추가해 UMP 자체의 `canRequestAds`를 읽고, 동의 정보·양식 조회 오류가 발생했을 때 이 값이 명시적으로 `true`인 경우에만 광고 초기화를 이어가도록 수정했습니다. [Google UMP 안내](https://developers.google.com/admob/ios/privacy)의 오류 처리 방식에 따르며, 지역·오류 문구·앱의 자체 캐시로 동의를 추정하지 않습니다. 네이티브 조회 실패·요청 불가·조회 중 개인정보 설정 변경 시에는 계속 차단합니다. 동의 메시지를 새로 게시하거나 광고 설정을 변경하지 않았습니다.
- 뒤로가기 버튼은 `TimingGame.tsx`의 `isIosApp ? 프로필 : onBack ? 뒤로가기` 조건에 가려져 있었습니다. 뒤로가기와 프로필을 독립적으로 표시하고, 둘 다 있는 화면에서는 칭호를 포함한 세 열로 배치했습니다. 홈에서는 기존 프로필·칭호를 유지합니다.
- OpenDesign MCP의 `timing-ios-app-store/brand-spec.md`를 확인했습니다. 실제 수정한 iOS 번들을 Safari에서 샘플 인증·WebSocket으로 검증했으며 320·375·430px 모두 스테이지 대기 → 목록 → 홈, 데일리 대기 → 랭킹 → 대기 → 홈 이동이 동작했습니다. 뒤로가기·프로필 버튼은 44×44px이고 가로 넘침이 없습니다. 운영 사용자 데이터는 사용하지 않았습니다.
- 광고 회귀 사례 5개를 추가해 수정 전 실패를 확인한 뒤 `iosAds.test.ts` 13개를 모두 통과했습니다. 관련 광고 설정·릴리스·인증·보상형·전면·로드 조정기 테스트 67개와 기존 화면·상태·프로토콜 검사도 통과했습니다. 타입 검사, `npm run build:ios`, Xcode iOS Simulator Debug 빌드가 성공했습니다.
- 실제 수정된 네이티브 앱의 복사본으로 별도 시뮬레이터에서 `requestConsentInfo` 오류 → `TimingNative.adConsentStatus`의 `true` → 초기화 → Google 공식 iOS 테스트 보상형 단위 `ca-app-pub-3940256099942544/1712485313` 로드 성공을 확인했습니다. 테스트 복사본은 게임 인증·운영 서버·티켓 지급을 호출하지 않았으며 원본 번들의 웹 자산은 교체하지 않았습니다. 진단 결과는 로컬 `Local/iOS/AdsNavigationQA-20261024/`에 보관합니다.
- 후속 시뮬레이터 화면 검증에서는 실제 게임 번들 복사본에 테스트 인증·WebSocket 데이터만 연결하고, 네이티브 광고 SDK는 그대로 사용하되 Google 테스트 광고 단위로 교체했습니다. 화면 제어 도구의 `cgWindowNotFound` 오류로 중단됐다가 2026-10-24 23:17 KST부터 접근이 복구되어 검증을 재개했습니다.
- iOS 27 시뮬레이터의 실제 앱 화면에서 뒤로가기 버튼을 눌러 **스테이지 대기 → 스테이지 목록 → 홈**, **데일리 대기 → 랭킹 → 데일리 대기 → 홈** 전환을 모두 확인했습니다. 광고 검증 전에는 이전 실행에서 시간이 오래 지난 캐시를 사용하지 않도록 테스트 앱을 재실행했습니다.
- 같은 시뮬레이터에서 **광고 시청 버튼 → Google 테스트 보상형 동영상 재생 → SDK 보상 이벤트 → 광고 닫기 → 게임 복귀**를 확인했습니다. `onRewardedVideoAdShowed`, `onRewardedVideoAdImpression`, `onRewardedVideoAdReward` 이벤트와 앱의 `claimAdReward` 요청이 기록됐고, 테스트 WebSocket의 응답 뒤 티켓 표시가 **0 → 1**, 하단 버튼이 **광고 보고 한 번 더 도전 → 게임 시작하기**로 변경됐습니다. 보상 응답은 로컬 테스트 데이터이므로 운영 서버의 SSV 검증·실제 티켓 지급 성공을 뜻하지 않습니다. 실제 운영 광고 게재·SSV 보상 검증은 별도로 남아 있습니다.
- 광고·뒤로가기 수정은 1.0.2 (8)로 업로드·심사 제출했으며 출시된 1.0.1 바이너리에는 아직 없습니다. Apple 심사 승인 후 자동 출시됩니다. 테스트 광고 성공은 운영 광고 게재·SSV 보상 검증 완료를 뜻하지 않습니다.

## 서비스와 배포 위치

| 항목 | 값 |
| --- | --- |
| 앱 | 타이밍: 인간 초시계, iOS 1.0.5 (11) |
| Apple | Bundle `com.leemae.timing`, Team `UH7S85QNZ8`, App ID `6825631821` |
| App Store Connect | https://appstoreconnect.apple.com/apps/6825631821/distribution/ios/version/deliverable |
| 1.0.5 심사 제출 기록 | https://appstoreconnect.apple.com/apps/6825631821/distribution/reviewsubmissions/details/70c448fb-3f7a-4574-9a1b-059e4bc1eb49 |
| 서버 | OCI 춘천, `168.107.10.139`, Compose 프로젝트 `timing-ios` |
| API / WebSocket | `https://ios.168.107.10.139.sslip.io/api/ios/` / `wss://ios.168.107.10.139.sslip.io/ws` |
| 지원 / 개인정보 | 위 도메인의 `/support.html` / `/privacy.html` |
| Compose / 환경 | `/opt/timing/ios/compose.yaml` / `/etc/timing/ios/server.env` |
| 저장소 | `/srv/timing-ios/data/redis`, `/srv/timing-ios/data/keys` |
| 전용 Apple 키 | `/srv/timing-ios/secrets/apple-signin.p8`, Key ID `3A6C9P4547` |
| 프록시 / 문서 | `/etc/nginx/sites-available/timing-ios` / `/var/www/timing-ios` |
| 백업 | `/srv/timing-ios/backups`, `timing-ios-backup.timer` |
| TLS 갱신 | `timing-ios-certbot-renew.timer`, 최초 인증서 만료 2027-01-20 |

Apple 개인 키·환경 파일·백업 내용은 저장소, 로그, 채팅 또는 스토어 제출 자료에 넣지 않습니다. 서버 환경 파일은 root 0600, 개인 키는 root:1654 0640, 키 상위 디렉터리는 0700입니다. Data Protection 키는 UID 1654 소유 0700 디렉터리에 저장합니다.

첫 출시 시점에는 광고·인앱결제·공유 보상·사용자 분석을 비활성화했습니다. iOS Redis·인증·랭킹은 앱인토스와 분리됩니다. 현재 `health/ready`의 `releaseId`는 `ios-analytics-20261030-1`입니다. 서버의 공유·광고 설정은 활성화했지만 `iosRewardTickets`가 없는 1.0.0 앱에는 비활성 상태와 null 광고 ID를 전달합니다. 광고·공유 기능은 지원하는 새 iOS 앱에서 표시되며, 서버의 일별 합산 통계는 기존 앱에서도 수집합니다.

## 재배포와 복귀

현재 운영 이미지: `timing-ios:20261030-analytics1`, 이미지 ID `sha256:bede59b01556d85e3cdf5c767afd4a80374c118bcde94797964382f713b75555`. 직전 정상 이미지는 `timing-ios:20261029-gamecenter2`, ID `sha256:c10c08aa9f817758fc54d09fdaece34bfad5449fbcbf4da85518e15c1430871e`입니다. 현재 복구 자료는 `/var/backups/timing-ios/app-updates/20261030-analytics1/`에 있으며, 그 안의 `deploy.py rollback`을 사용하면 이전 Compose·환경과 분석 비활성 상태를 함께 복원하고 연결을 비우며 전환합니다. 사용자 데이터를 덮어쓰지 않습니다. 이전 날짜의 배포 자료는 해당 이력의 복구용입니다.
Redis: `redis:8.0.5@sha256:dbd4be0dd40f16bd91486087680fc2d25666e807b937774906dc111a621ce556`.

최초 이미지 `timing-ios:1.0.0-20261022-1`에는 광고 비활성화 시 iOS 전면 광고 ID를 빈 문자열로 보내 로그인 후 bootstrap이 클라이언트 검증에서 거부되는 문제가 있었습니다. `-2`에서 광고 비활성화 시 ID를 `null`로 보내도록 수정했습니다. 앱 바이너리는 변경하지 않아 심사 빌드는 (2)를 유지합니다. `-1`은 해당 오류가 있어 정상 복귀 대상으로 사용하지 않습니다.

이미지는 로컬 또는 CI에서 `src/server/deploy/ios/Dockerfile`로 빌드합니다. 환경 파일의 `IOS_IMAGE`를 검증한 고정 태그/다이제스트로 바꾼 뒤 다음 명령을 사용합니다. 이전 이미지와 환경 파일 사본을 보존해 복귀할 수 있게 합니다. 앱인토스·다른 서비스의 Compose에는 명령을 실행하지 않습니다.

```bash
sudo docker compose --env-file /etc/timing/ios/server.env \
  -f /opt/timing/ios/compose.yaml config --quiet
sudo docker compose --env-file /etc/timing/ios/server.env \
  -f /opt/timing/ios/compose.yaml up -d --no-build --no-deps server
curl --fail https://ios.168.107.10.139.sslip.io/health/ready
```

서버만 복귀할 때는 현재 배포의 복구 절차로 이전 이미지와 환경을 함께 되돌립니다. **2026-10-30 이전 이미지는 분석이 활성화된 상태로 시작할 수 없으므로 `IOS_ANALYTICS_ENABLED=false`가 먼저 필요합니다.** 데이터 형식 변경이 있으면 이전 서버의 호환성을 먼저 확인합니다. `down -v`를 사용하지 않습니다. Nginx 변경은 `nginx -t` 후 reload하고 iOS와 기존 Toss 도메인을 모두 점검합니다.

## 2026-10-24 초기 공유 보상과 광고 준비 (복구 전 기록)

- AdMob 게시자 `pub-9406708857321655`의 `app-ads.txt`를 `/var/www/timing-ios/app-ads.txt`에 배포했습니다. 계정의 앱 ID·보상형 광고 단위 ID는 아직 제공되지 않았습니다.
- 개발자 웹사이트: `https://timing-ios-168-107-10-139.sslip.io/support.html`. 같은 호스트 `/app-ads.txt`에서 HTTPS 200, `text/plain` 및 정확한 게시자 행을 확인했습니다. 기존 iOS API 도메인에서도 파일을 제공합니다.
- 정적 사이트 Nginx 설정은 `/etc/nginx/sites-available/timing-ios-website`이며 별도 API를 노출하지 않습니다. 인증서 이름은 `timing-ios-website`, 최초 만료일은 2027-01-21입니다. `timing-ios-website-certbot-renew.timer`를 활성화하고 서비스 수동 실행 성공을 확인했습니다.
- App Store의 공개 `sellerUrl`은 확인 당시 비어 있었습니다. 새 iOS 버전의 **마케팅 URL**에 개발자 웹사이트를 등록하고 실제 스토어에 반영해야 합니다. Google의 앱 인증 완료는 확인하지 않았습니다.
- 공유는 서버가 발급한 영수증과 기존 원자적 티켓 원장을 사용합니다. 1회 1장·하루 5장, 취소·복사 시 미지급, 다른 계정·날짜·변조·삭제 후 영수증 거부, 중복 청구를 검증했습니다. 광고 한도는 별도 하루 2장입니다.
- 서버 이미지는 로컬 ARM64 Docker에서 빌드·기동 확인 후 전송 체크섬을 검증했습니다. 배포 직전 iOS 백업을 실행하고 기존 이미지·환경을 보존한 뒤 iOS 서버만 교체했습니다. 공개 readiness, 공유 엔드포인트의 미인증 401, 광고 엔드포인트 비활성 404를 확인했습니다.
- 클라이언트 350개, 서버 284개, 계약 9개 테스트가 통과했습니다. 광고 미포함 운영 프로필과 Google 테스트 광고를 포함한 시뮬레이터 프로필의 웹·Swift 네이티브 빌드가 성공했습니다. 실제 기기에서 광고를 표시하거나 Google SSV를 받은 검증은 아직 하지 않았습니다. 마지막 작업 트리는 실제 광고 ID가 없는 운영 프로필로 되돌렸습니다.
- 공개 개인정보 처리방침에 선택형 공유·광고 보상과 Google SDK 데이터 처리를 반영했습니다. 기존 1.0.0의 광고 비활성 상태와 광고 포함 업데이트를 구분했고 서버 게시본과 원본의 일치를 확인했습니다. 이전 정책 사본은 `/var/backups/timing-ios-privacy-before-rewards-20261024.html`입니다.
- 앱과 서버 설정, SSV·동의 메시지·개인정보 표시, 실기기 QA와 App Store 업데이트 단계는 [개발 가이드](../development/ios.md)의 광고·공유 절을 따릅니다. 이번 변경은 서명된 앱을 업로드하거나 새 스토어 버전을 출시하지 않았습니다.

## 2026-10-24 구버전 복구와 검증 환경 분리

운영 서버의 광고를 활성화한 뒤 사용자가 출시 앱의 이용 장애를 보고했습니다. 원인은 클라이언트의 광고 ID 검사가 `/` 문자를 허용하지 않아 AdMob ID가 포함된 bootstrap/playerState 전체를 거부한 것입니다. 운영 서버를 `timing-ios:1.0.0-20261022-2` 및 `/etc/timing/ios/server.env.before-rewards-20261024`로 복구했습니다. Redis·사용자 기록은 복구하거나 초기화하지 않았습니다. 사용자가 앱 정상 이용을 확인했습니다. 장애 당시 광고 설정은 `/etc/timing/ios/server.env.before-isolation-20261024`에 보존했습니다.

새 앱은 엄격한 AdMob 단위 ID 형식을 인식하며 인증 페이로드에 `iosRewardTickets: true`를 보냅니다. 새 서버는 이 필드가 없는 출시 앱에 광고 ID와 새 보상 기능을 보내지 않습니다. 광고가 서버에 설정되어 있어도 구버전의 bootstrap/playerState가 광고 비활성·ID null 상태이고 게임 시작이 가능한지 통합 테스트합니다. 이 수정은 아래 server6 반영 단계에서 운영에 배포했습니다.

검증 환경:

- 초기 SSV 검증 이미지: `timing-ios:1.0.1-20261024-preview2`, readiness `ios-preview2`. 이미지 전달 SHA-256: `9c9156996849eaad83b9b969d8da6c2b0c744a0dcc26b89e2cbf09e7b31acabe`.
- 프로젝트: `timing-ios-preview`, `/opt/timing/ios-preview/compose.yaml`, `/etc/timing/ios-preview/server.env`.
- Redis·Data Protection 키: `/srv/timing-ios-preview/data/redis`, `/srv/timing-ios-preview/data/keys`. 운영 데이터 경로를 마운트하지 않습니다.
- 네트워크: `172.30.51.0/24`; 로컬 포트 `127.0.0.1:15091`. 같은 호스트의 다른 서비스가 사용하는 5091은 사용하지 않습니다.
- HTTPS: `https://timing-ios-preview-168-107-10-139.sslip.io`. SSV `/api/ios/ads/ssv`와 `/health/ready`만 공개하며, Apple 로그인·계정 삭제·게임 WebSocket은 Nginx에서 404 처리합니다. Apple 계정에 영향을 주는 검증 요청을 받지 않습니다.
- 인증서: `/etc/letsencrypt/live/timing-ios-preview/`, 만료 2027-01-21. `timing-ios-preview-certbot-renew.timer` 활성화.
- 진단 로그: `/var/log/nginx/timing_ios_preview_ssv.log`. 광고 단위·수량·리워드명·시간·키 ID 및 설정용 마커 일치 여부만 기록합니다. 전체 쿼리, 사용자 ID, 서명, IP는 기록하지 않습니다.
- 실제 Google 콘솔 요청에서 `ad_unit=1234567890` 시험값을 확인했습니다. `timing-admob-setup`이 사용자 ID와 맞춤 데이터에 모두 있고 Google 서명이 유효한 연결 검사에만 이 값을 허용하며 보상 데이터를 만들지 않습니다. 실제 게임 보상에는 정확한 광고 단위·계정·일회용 영수증을 요구합니다.

당시 산출물은 `Local/iOS/Release-20261024/Timing-1.0.1-4.xcarchive` 및 `Local/iOS/Release-20261024/AppStore-4/App.ipa`입니다. build 3은 호환성 수정 전 파일이므로 `Rejected-*`로 분리했으며 업로드하지 않습니다. build 4 IPA SHA-256은 `4feb140404fd5c31d79d67c6e8d99f4ad331f8bebbf8440b5afabb1792fe875c`입니다.

수정 후 클라이언트 356개·서버 293개·계약 9개, 총 658개 테스트를 통과했습니다. 사용자와 함께 검증 서버의 AdMob 콘솔 URL 확인을 성공시켰습니다. Nginx의 HTTP 200, 서버의 실제 Google 서명 검증 성공, 검증으로 생성된 광고 보상 레코드 0개를 확인했습니다. 운영 readiness는 여전히 `ios-1.0.0-server2`이며 공유·광고 비활성 상태입니다.

이 초기 검증 이후 서버 운영 반영과 빌드 업로드는 아래 기록대로 진행했습니다. 운영 SSV URL의 확인·저장, 실기기 광고 시청과 App Store 개인정보 갱신·심사 제출은 남아 있습니다. 검증용 SSV URL을 운영 앱에 저장한 상태로 출시하지 않습니다.


## 2026-10-24 server6 운영 반영과 build 7 준비

- 사용자 요청에 따라 상단 프로필·칭호 유지, 사운드 계정 시트 이동, 보상 없는 스테이지 공동순위, 전면 광고, 시간 동기화를 구현했습니다. 기존 스타일로 UI 작업하라는 명시적 예외 승인을 적용했습니다.
- 클라이언트 384개·서버 296개·계약 9개, 총 689개 테스트 통과. 실제 Redis의 기존 기록 색인·공동순위·계정 삭제, 광고를 설정한 서버에서 구버전 bootstrap/playerState와 게임 시작을 검사했습니다.
- server6를 로컬 ARM64에서 빌드했습니다. 전송 아카이브 SHA-256은 `e47008fcbe4ade827728a8d31fe59839c15b8d520d07c4d86f2b78a3fb50ad27`입니다. preview에 먼저 반영해 `ios-1.0.1-server6-preview`와 healthy를 확인했습니다. 공개 preview `/ws`는 계속 404입니다.
- 운영 전 Redis·Data Protection·환경·Apple 키 백업 서비스 성공을 확인했습니다. 기존 환경은 `/etc/timing/ios/server.env.before-server6-20261024`, Compose는 `/opt/timing/ios/compose.yaml.before-server6-20261024`에 보존했습니다. 사용자 데이터를 과거 백업으로 되돌리거나 초기화하지 않았습니다.
- 첫 직접 교체에서 구버전 시뮬레이터의 자동 재연결 중 로그인 실패가 보여 즉시 이전 서버로 복귀했습니다. old/new 배포 DLL을 비교한 결과 Apple 세션·저장소·인증 클라이언트·옵션·암호화 목적과 키 경로는 동일했습니다. 구버전 네이티브 브릿지가 HTTP 연결 실패까지 `retryable: false`로 전달하는 경로를 확인했습니다.
- `timing-ios-rollout` 임시 서버를 동일 iOS 네트워크의 `127.0.0.1:15092`에 준비한 뒤 healthy 확인 → iOS Nginx만 임시 서버로 전환 → 기존 메인 서버 교체 → 메인 readiness 확인 → Nginx를 5090으로 복귀하는 순서로 반영했습니다. Nginx 변경마다 설정 검사 후 reload했습니다. 다른 서비스·iOS Redis·preview 컨테이너 ID는 동일하게 유지했습니다. 임시 서버는 정상 전환 후 중단·제거했습니다.
- 전환 중 공개 readiness 136건 전부 HTTP 200 / `ios-1.0.1-server6`였습니다. 구버전 1.0.0 (2)의 저장된 실제 Apple 세션으로 새 서버 접속과 재연결 후 정상 준비 상태를 확인했습니다. 짧은 WebSocket 재연결 알림은 있었으며 모든 플레이 상황에서 연결이 전혀 끊기지 않았다는 검증은 아닙니다. 시뮬레이터 자체의 Apple 계정 재확인 창은 별개로 남아 있어 대화형 게임 플레이 검증은 제한됐습니다.
- 운영 스테이지 원본 프로필 4개와 색인 4개가 일치했습니다. 기존 별·티켓·정산 기록은 유지합니다. 스테이지 순위 조회는 보상을 지급하지 않습니다.
- 최종 Nginx는 5090으로 원복되어 있고 기존 Compose 파일도 동일합니다. 임시 전환 구성 `/opt/timing/ios/rollout-server6.json`은 root 0600이며 재시작하지 않습니다. 프록시 백업은 `/etc/nginx/sites-available/timing-ios.before-server6-rollout-20261024`입니다.
- 공개 개인정보·지원 페이지를 수정해 두 iOS 호스트에서 200 및 원본 바이트 일치를 확인했습니다. 정적 파일 백업은 `/var/backups/timing-ios/site-20261024-build6`입니다. 앱의 Google Fonts 요청 안내도 포함했습니다.
- build 6은 2026-10-24 05:03 KST에 `Upload succeeded / Uploaded App`을 확인했습니다. IPA SHA-256은 `9ca7a28bd1c4627361e485aa76e25127565f08e985996858c60c1fef99807977`입니다. GoogleMobileAds·UserMessagingPlatform의 공급사 dSYM 누락 경고가 있었지만 업로드는 성공했습니다. 처리 완료·심사 제출은 확인하지 않았습니다.
- 추가 수정한 build 7은 네이티브 네트워크 오류·HTTP 408/429/5xx만 자동 재시도하고 Apple 로그인 취소·인증 실패는 자동 팝업을 반복하지 않습니다. Swift Release Archive·운영 프로필의 시뮬레이터 빌드 및 클라이언트 인증 테스트 6개를 확인했습니다. 실제 저장된 Apple 세션으로 build 7을 실행해 새 프로필·칭호 헤더와 운영 서버 연결도 확인했습니다. 긴 칭호를 포함해 Chromium·WebKit 각각 320·375·393·430px 화면에서 계정 시트·스테이지 순위·복귀 재연결을 확인했습니다. 배포용 export에서 `Invalid credentials in keychain ... missing Xcode-Username`, `No Accounts`, `No signing certificate iOS Distribution`이 반복되어 사용자에게 Xcode 재로그인을 요청했습니다. 계정 데이터를 삭제하거나 새 키를 임의로 생성하지 않았습니다.
- App Store Connect 브라우저 연결도 `Sky Computer Use native pipe startup failed`로 사용할 수 없고, 기존 App Store Connect API 키를 찾지 못했습니다. 메타데이터·앱 개인정보·최종 심사 제출을 위해 계정 연결이 필요합니다. 사용자에게 운영 AdMob SSV URL 확인·저장도 요청한 상태입니다.
- 2026-10-24 10:36 KST, 사용자 Xcode 재로그인 후 최종 build 7의 export와 업로드에 성공했습니다. Archive는 `Local/iOS/Release-20261024/Timing-1.0.1-7.xcarchive`, 배포 IPA는 `Local/iOS/Release-20261024/AppStore-7/App.ipa`, IPA SHA-256은 `57abe781a2b4f2eca6784ca6cff5cc23260a1f506c1fba4c19f4f87004eb1d5b`입니다. IPA에서 1.0.1 (7), 번들 `com.leemae.timing`, 팀 `UH7S85QNZ8`, 배포 서명, 운영 인증·광고 설정, 추적 권한 문구 부재를 확인했습니다. 업로드 로그 `/tmp/timing-ios-build7-upload.log`에 `Uploaded package is processing`, `Upload succeeded`, `Uploaded App`, `EXPORT SUCCEEDED`가 기록됐습니다. GoogleMobileAds·UserMessagingPlatform 공급사 dSYM 누락 경고는 비차단 경고였습니다. 최종 심사에는 build 6이 아닌 build 7을 사용합니다. 브라우저 제어는 계속 사용할 수 없어 App Store Connect API 연결을 확인 중이며, 처리 완료·메타데이터 저장·심사 제출은 확인하지 않았습니다.

### 이후 서버 교체 시 주의

출시된 구버전의 인증 네트워크 오류 처리를 고려해 사용 중인 서버를 먼저 재생성하지 않습니다. 새 인스턴스를 준비하고 공개 인증 경로를 새 healthy 인스턴스로 바꾼 뒤 이전 인스턴스를 정리합니다. 진행 중인 라운드와 연결 수를 확인해 종료 시점을 정하고, 기존 Redis와 키를 유지합니다. 전환 중 여러 인스턴스가 같은 저장소를 사용하므로 겹치는 시간은 최소화합니다. 실패하면 healthy 서버로 프록시를 유지한 채 이전 이미지·환경을 복구하며 데이터 백업을 복원하지 않습니다.

서버 교체만으로 AdMob 콜백 URL이나 App Store 설정이 바뀌지는 않습니다. 해당 외부 설정의 저장 완료와 최종 앱 심사 제출을 별도로 확인합니다.

## 2026-10-24 App Store 초안과 운영 SSV 확인

- 사용자가 제공한 App Store Connect API 키를 로컬 파일에서 읽어 연결했습니다. 키 내용·인증 토큰은 출력하거나 Git에 넣지 않았고 기존 로그인용 Apple 키와 분리했습니다. API 응답·요청 증거는 `Local/iOS/Release-20261024/AppStoreConnect-7/`에 보존합니다.
- build 7 ID는 `c9919c6c-3112-46e1-a481-ffa2a02e3fdb`, 사전 출시 버전은 iOS 1.0.1, 처리 상태는 `VALID`, 비면제 암호화 사용은 `false`입니다. 새 스토어 버전 ID는 `ffd8b334-2969-4abd-a586-21d79132a622`입니다.
- ‘타이밍’ 이름은 다른 계정에서 사용 중이어서 Apple이 409 중복 오류를 반환했습니다. 사용자가 ‘타이밍: 인간 초시계’를 선택했고 해당 이름과 ‘인간 초시계 도전기’ 부제를 한국어 초안에 저장했습니다. 출시 중인 1.0.0의 메타데이터는 수정하지 않았습니다.
- 1.0.1의 설명·새로운 기능·마케팅 URL·지원 URL·개인정보 URL·심사 참고사항, `advertising=true`, `releaseType=AFTER_APPROVAL` 및 build 7 연결을 다시 조회해 확인했습니다. 기존 심사 연락처는 유지했습니다.
- 빌드 7에 포함된 웹 자산을 WebKit으로 실행하고 샘플 진행도·랭킹 응답을 제공해 홈·스테이지·데일리 준비·스테이지 랭킹·계정 화면을 캡처했습니다. 실제 이용자 정보나 생산 서버 테스트 데이터를 사용하지 않았습니다. 두 화면 규격 1206×2622·1320×2868의 RGB JPEG 각 5장을 올렸고 모두 `COMPLETE`, 오류 0개를 확인했습니다. 샘플 데이터 사용은 심사 참고사항에 명시했습니다.
- 이미지 원본과 체크섬은 `Local/iOS/Release-20261024/StoreScreenshots-7/`에 있습니다. 새 초안에 복사된 기존 이미지는 `AppStoreConnect-7/OldScreenshots-draft/`에 백업한 후 교체했습니다. 기존 출시 버전과 새 버전의 이미지 세트 ID가 서로 다름을 확인했습니다.
- 심사 초안 ID는 `42240d41-6a12-4efc-afd8-d66427eaa12d`, 상태는 `READY_FOR_REVIEW`, 제출 시각은 `null`입니다. 버전 1.0.1을 초안에 추가했으나 최종 제출 요청은 아직 하지 않았습니다. [심사 초안](https://appstoreconnect.apple.com/apps/6825631821/distribution/reviewsubmissions/details/42240d41-6a12-4efc-afd8-d66427eaa12d).
- 10:59 KST 운영 서버에서 Google 콘솔의 `ad_unit=1234567890`, 보상 1, 리워드명 ‘랭킹전 티켓’ 요청의 서명 검증 성공 및 테스트 보상 미지급 로그를 확인했습니다. 사용자가 운영 SSV 주소의 확인·저장 완료를 알렸습니다. 실제 앱의 광고 시청·보상 지급 검증이나 AdMob 앱 인증 완료를 뜻하지는 않습니다.
- 개인정보 수집 항목은 공개 API 4.5.1에서 수정할 수 없고 브라우저 연결도 복구되지 않았습니다. 사용자에게 **앱이 수집하는 개인정보 → 데이터 유형 옆 편집**에서 [입력표](ios-1.0.1-release.md#app-store-개인정보-화면-입력)를 반영하고 게시하도록 안내했습니다. 완료 여부를 확인한 뒤 최종 심사를 제출합니다.

## 백업과 복원

`backup.sh`는 Redis RDB, Data Protection 키, 서버 환경 파일, Apple 개인 키를 한 아카이브로 묶고 SHA-256 파일을 남깁니다. 백업 디렉터리는 root 전용이며 아카이브를 공개 경로에 복사하지 않습니다. 매일 18:30 UTC(한국 03:30)에 실행하고 7일을 넘긴 파일은 다음 백업 작업에서 삭제합니다. 첫 수동 실행은 성공했습니다. 같은 호스트의 백업이므로 호스트 전체 장애를 대비한 외부 백업을 대신하지 않습니다.

```bash
sudo systemctl status timing-ios-backup.timer timing-ios-certbot-renew.timer
sudo systemctl start timing-ios-backup.service
sudo systemctl show timing-ios-backup.service -p Result -p ExecMainStatus
```

복원은 다음 순서로 진행합니다.

1. iOS 신규 요청과 서버 쓰기를 중단하고 현재 데이터·삭제 상태를 별도로 보존합니다. 기존 앱인토스 서비스는 중단하지 않습니다.
2. 백업 체크섬을 검사하고 네트워크가 차단된 임시 Redis에 먼저 복원합니다. RDB만 복원할 때 기존 AOF 파일을 섞지 않습니다. 프로덕션 데이터 디렉터리를 직접 덮어쓰지 않습니다.
3. `timing:ios:auth:v1:` 접두사의 `deletion:*`, `deleting:*`, `generation:*`, `erased-at:*`를 포함한 **최신 삭제 이력**을 확보합니다. 백업 생성 이후 삭제된 계정도 포함해야 합니다. 현재 Redis를 잃어 삭제 이력의 완전성을 확인할 수 없으면 오래된 사용자 데이터를 서비스에 복원하지 않습니다. 운영자가 복구 범위를 결정할 때까지 격리 상태로 유지합니다.
4. 복원 대상 계정 중 삭제 요청이 있는 계정은 Apple 세션·토큰, 스테이지·칭호·티켓·라운드·랭킹·정산·광고 증빙을 모두 지우고, 최신 무효화 표식과 진행 중인 삭제 작업을 반영합니다. 기존 삭제 서비스와 같은 범위를 적용하고 새 로그인·과거 정산으로 데이터가 되살아나지 않는지 확인합니다. 수동으로 임의의 키 몇 개만 지우지 않습니다.
5. Data Protection 키와 Apple 키를 함께 복원하고 소유권을 확인합니다. 백업 이후 발급된 세션은 복원되지 않을 수 있으므로 재로그인을 예상합니다. 개인 키가 폐기된 경우 해당 키를 다시 활성화하지 말고 현재 Apple 설정과 맞춥니다.
6. 격리 환경에서 복호화·삭제 처리·로그인·게임 저장 검증 후 iOS 데이터 경로를 전환하고 readiness와 실제 앱을 확인합니다. 검증 전 외부 연결을 열지 않습니다.

삭제 이력을 독립 저장소에 연속 복제하는 기능은 현재 없습니다. 따라서 최신 삭제 이력 없이 오래된 전체 사용자 백업을 자동 복원하는 작업은 구성하지 않습니다.

2026-10-22 첫 백업을 로컬의 외부 네트워크가 차단된 임시 Redis 8.0.5에 복원했습니다. 원본과 복사본의 SHA-256 일치, `redis-check-rdb` 성공, Redis 기동 및 `PING=PONG`을 확인하고 임시 컨테이너를 정리했습니다. 당시 `DBSIZE=0`인 출시 전 백업이므로 실제 사용자 기록·Apple 토큰 복구 검증을 대신하지 않습니다.

## 검증과 출시 구분

- 클라이언트 332개, 서버 279개, 계약 9개 테스트 통과. iOS와 앱인토스 빌드 검사 통과.
- iOS 서버·Redis 정상 상태, HTTPS·WSS 연결, 미인증 요청·개발 토큰·잘못된 Origin 거부, 광고 엔드포인트 비활성화 확인.
- Apple 전용 키로 만든 client secret이 토큰 엔드포인트에서 `invalid_client`로 거부되지 않음을 확인했습니다. 의도적으로 무효인 authorization code의 `invalid_grant` 응답이며 **실제 사용자 로그인 성공 증거는 아닙니다**.
- iPhone 시뮬레이터 `Timing iOS QA`의 운영 프로필에서 실제 Apple 인증·토큰 교환·세션 발급에 성공했습니다. 1단계 시작·정지·결과 표시를 확인했으며 실제 측정 6.532초, 오차 1.532초의 기록이 iOS Redis에 저장됐습니다. 앱을 종료·재실행한 뒤 추가 Apple 인증 없이 같은 세션으로 연결되고 스테이지 화면에 다시 진입하는 것을 확인했습니다. 재실행 후에도 서버의 저장 기록이 동일했습니다. 별도 물리 기기 간 복구 및 실제 계정 삭제는 이번 수동 QA에서 실행하지 않았습니다.
- 서명된 Archive와 App Store 업로드 성공. 첫 빌드 (1)의 제출 검사에서 사용하지 않는 `NSUserTrackingUsageDescription`이 추적 없음 표시와 충돌하여 차단됐습니다. 광고·추적 관련 `Info.plist` 항목을 제거한 1.0.0 (2)를 2026-10-22 14:18 KST에 업로드했습니다. 서명, 추적 항목 부재, 운영 Apple 인증 설정, 이전 빌드와 동일한 웹 자산을 검사했습니다. 최종 Archive는 `Timing-1.0.0-2.xcarchive`입니다.
- 빌드 (2)는 Apple 처리를 마쳤고 심사용 버전에 연결·저장했습니다. 추적 권한 오류 해소 및 개인정보 표시 게시 후 제출 검사를 통과하여 2026-10-22 14:31 KST에 제출 초안을 만들었습니다. 실제 로그인 QA와 서버 수정 후 14:39 KST에 최종 제출했고 `심사 대기 중` 및 `1개의 항목 제출됨`을 확인했습니다. 제출 ID는 `a2d32e58-8615-4951-8399-e4a535173e34`입니다.
- 로그인 QA에서 발견한 광고 ID 응답 오류는 회귀 테스트에서 `null` 대신 빈 문자열이 수신되는 것으로 재현했습니다. 수정 후 서버 WebSocket 테스트 39개와 클라이언트 프로토콜 검증 테스트 34개가 통과했습니다. 새 서버 이미지의 전송 체크섬을 검증하고 iOS 서버만 갱신했으며, iOS 및 기존 앱인토스 readiness가 모두 정상임을 확인했습니다.
- 한국어 스토어 소개·지원 URL·심사 안내, 무료 가격, 대한민국 출시, 승인 후 자동 출시를 저장했습니다. Mac·Vision Pro 공개는 꺼 두었습니다. 중형 iPhone 스크린샷 5장과 대형 iPhone 스크린샷 4장 등록을 확인했습니다. TestFlight 테스트 정보는 저장했으며 테스터 초대는 보내지 않았습니다.
- 개인정보 표시는 사용자 ID·게임 플레이 콘텐츠·기타 진단 데이터, 앱 기능 목적, 사용자 연결, 추적 없음입니다. 사용자의 게시 승인 후 2026-10-22 14:30 KST에 게시했고 App Store Connect의 게시 완료 표시를 확인했습니다. 남은 외부 절차는 Apple 심사·승인·공개입니다. 거절 또는 추가 자료 요청이 오면 위 심사 제출 페이지에서 대응합니다.

스크린샷 등 최종 스토어 산출물은 저장소 밖 `timing-app-store-assets/1.0.0/`에 보관합니다. 배포 중 만든 로컬 Archive·이미지·비공개 설정은 Git에서 제외된 `Local/iOS/Release-20261022/`에 있습니다.
