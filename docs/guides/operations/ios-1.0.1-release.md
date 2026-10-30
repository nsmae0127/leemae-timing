# 타이밍 iOS 1.0.1 출시 자료

2026-10-24 최종 버전은 **1.0.1 (7)**입니다. 10:36 KST에 App Store 업로드에 성공했고 API에서 빌드 처리 상태 `VALID`를 확인했습니다. 1.0.1 초안에 빌드 7, 이름·부제, 설명·새로운 기능, 마케팅·지원·정책 URL, 심사 참고사항, 광고 포함 설정, 새 화면 이미지 10장 및 승인 후 자동 출시를 저장했습니다. 심사 초안은 `READY_FOR_REVIEW`, 제출 시각은 `null`입니다. 사용자가 검증 후 배포를 승인했습니다. 운영 AdMob SSV의 Google 서명 검증과 사용자 설정 저장 확인을 완료했습니다. 개인정보 표시 갱신·최종 심사 제출은 아직 남아 있습니다.

## App Store 한국어 정보

| 필드 | 입력값 |
| --- | --- |
| 이름 | 타이밍: 인간 초시계 |
| 부제 | 인간 초시계 도전기 |
| 버전 | 1.0.1 |
| 빌드 | 7 |
| 마케팅 URL | https://timing-ios-168-107-10-139.sslip.io/support.html |
| 지원 URL | https://ios.168.107.10.139.sslip.io/support.html |
| 개인정보 처리방침 | https://ios.168.107.10.139.sslip.io/privacy.html |
| 출시 방식 | 심사 승인 후 자동 출시 |

이름은 공백 포함 11자, 부제는 공백 포함 10자로 각각 30자 제한 이내입니다. ‘타이밍’ 단독 이름은 다른 계정의 사용으로 Apple이 등록을 거부했고, 사용자가 ‘타이밍: 인간 초시계’를 선택해 저장했습니다. 홈 화면 앱 이름은 ‘타이밍’입니다. 앱인토스 이름·버전·출시는 변경하지 않습니다.

### 새로운 기능

상단 프로필 버튼에서 계정과 사운드 설정을 편하게 관리하세요. 칭호는 프로필 옆에서 계속 확인할 수 있어요.

최대 도달 단계로 겨루는 스테이지 랭킹이 추가됐어요. 같은 단계는 공동순위이며 별도 보상은 없어요.

랭킹전 티켓을 모두 사용하면 공유하기 또는 보상형 광고로 추가 티켓을 받을 수 있어요. 스테이지 사이에는 제한적으로 전면 광고가 표시돼요.

앱 실행과 복귀 시 서버 연결 및 시간 동기화를 개선했어요.

### 설명

내 감각은 얼마나 정확할까요?
타이밍은 오직 내 감각으로 목표 시간을 맞추는 인간 초시계 도전 게임입니다.

스테이지마다 달라지는 목표 시간과 방해 기믹을 넘고, 더 정확한 기록으로 별과 칭호를 모아 보세요. 최대 도달 단계는 스테이지 랭킹에서 다른 이용자와 비교할 수 있습니다.

데일리 랭킹전에서는 매일 달라지는 조건에 도전합니다. 일일 기록과 주간·월간·통산 순위를 확인하세요. 티켓을 모두 사용한 뒤에는 공유나 보상형 광고로 추가 티켓을 얻을 수 있습니다.

Apple로 로그인하면 게임 기록을 저장하고 같은 Apple 계정으로 이어서 플레이할 수 있습니다. 이름은 게임 안에서 자동 생성됩니다. 상단 프로필 버튼에서 사운드, 개인정보 설정, 로그아웃과 계정 삭제를 이용할 수 있습니다.

정확한 판정을 위해 인터넷 연결이 필요합니다. 스테이지 사이에 제한적으로 전면 광고가 표시될 수 있습니다. 게임 내 점수는 현금이나 토스 포인트로 전환되지 않습니다.

### 심사 참고사항

Sign in with Apple is the only login method; no separate demo account is required. The app does not request the user's name, email address, or profile photo. The round profile button at the top left opens account settings, including privacy policy, advertising privacy options, support, logout, and account deletion. Deletion requires confirmation and revokes the Apple connection and game data.

Daily ranking starts with 3 tickets per Korean calendar day. After tickets are exhausted, completed sharing grants 1 ticket (up to 5 daily); cancellation or copying the link grants none. A voluntary rewarded ad grants 1 ticket (up to 2 daily) after the server verifies Google's signed completion callback. Ordinary interstitials appear only on eligible successful stage transitions: at most 2 daily, at least 5 minutes apart, and never during timed gameplay, a failed retry, or a daily ranked round. They do not grant tickets. Ads may be unavailable depending on consent and ad availability.

The Stage leaderboard compares the maximum reached stage, gives equal ranks for equal stages, and grants no rewards. All points are non-cash game scores. The app requests non-personalized ads and does not request ATT permission. An Internet connection is required for authoritative server timing.

The App Store screenshots show the shipped WebView interface with sample progression and leaderboard data; they do not expose real player accounts.

## 개인정보·광고 설정 대조

기존 1.0.0의 개인정보 표시는 사용자 ID·게임 플레이 콘텐츠·기타 진단 데이터, 앱 기능 목적, 사용자 연결, 추적 없음이었습니다. 광고 SDK가 추가되므로 답변을 확장해야 합니다. 2026-10-24 사용자가 답변을 게시한 뒤 공개 제품 페이지를 확인했으며, 아래의 차이를 발견해 정정 후 재확인까지 최종 심사 제출을 보류했습니다.

Google 공식 [데이터 공개 안내](https://developers.google.com/admob/ios/privacy/data-disclosure)와 Archive에 포함된 SDK 개인정보 매니페스트에 따라 대략적 위치, 기기 ID, 광고 데이터, 제품 상호작용, 충돌·성능·기타 진단 데이터 및 제3자 광고·분석 목적을 실제 구성과 대조해 갱신해야 합니다. 비개인화 광고와 ATT 미요청만으로 데이터 수집이 없다고 표시하지 않습니다. 선택형 고객 문의는 외부 메일 앱으로 전달합니다.

build 7 Archive의 모든 개인정보 매니페스트를 추출한 원본 보고서는 `Local/iOS/Release-20261024/privacy-report-7.json`입니다. 다음은 매니페스트 선언을 합친 검토표이며 App Store에 이미 게시된 답변이 아닙니다.

| 데이터 항목 | 선언상 사용자 연결 | 선언상 목적 |
| --- | --- | --- |
| 사용자 ID | 예 | 앱 기능 |
| 게임 플레이 콘텐츠 | 예 | 앱 기능 |
| 대략적 위치 | 예 | 앱 기능·분석·제3자 광고·개발자 광고 |
| 기기 ID | 예 | 분석·제3자 광고·개발자 광고 |
| 광고 데이터 | 예 | 분석·제3자 광고·개발자 광고 |
| 제품 상호작용 | 예 | 앱 기능·분석·제3자 광고·개발자 광고 |
| 충돌 데이터 | 아니요 | 분석 |
| 성능 데이터 | 아니요 | 앱 기능·분석·제3자 광고·개발자 광고 |
| 기타 진단 데이터 | 예 | 앱 기능·분석·제3자 광고·개발자 광고 |

Google SDK는 기기 ID 행에 추적 용도도 선언합니다. 최종 스토어 답변은 이 선언을 그대로 복사하지 않고 현재 앱의 비개인화 요청, ATT 미요청, 실제 AdMob 콘솔 구성과 함께 판단합니다. 선택적 SDK 기능까지 포함하는 선언과 실제 앱의 데이터 사용은 구분해야 하며, 통합한 업체의 데이터 처리도 답변 대상입니다. [Apple 개인정보 표시 안내](https://developer.apple.com/app-store/app-privacy-details/), [Google iOS 개인정보 설정](https://developers.google.com/admob/ios/privacy/strategies)을 기준으로 확인합니다.

AdMob 보상형 광고의 운영 SSV는 `https://ios.168.107.10.139.sslip.io/api/ios/ads/ssv`입니다. 리워드 이름 `랭킹전 티켓`, 수량 `1`, 콘솔 연결 검사 사용자 ID·맞춤 데이터 `timing-admob-setup`을 사용합니다. 2026-10-24 10:59 KST에 운영 서버의 Google 서명 검증 성공·테스트 보상 미지급 로그를 확인했고 사용자가 운영 주소의 확인·저장 완료를 알렸습니다. 검증 서버 URL은 출시 설정으로 사용하지 않습니다. 공개 마케팅 URL이 App Store에 반영되면 AdMob의 app-ads.txt 검사를 다시 수행합니다.

지역별 개인정보 메시지와 광고 포함 연령 설정, 실제 기기의 광고 완료·취소·보상 지급은 콘솔 및 실기기에서 최종 확인해야 합니다.

### App Store 개인정보 화면 입력

공개 API 4.5.1에는 수집 데이터 답변을 변경하는 기능이 없어 이 항목은 App Store Connect 화면에서 입력합니다. App Store Connect → 타이밍 → **앱이 수집하는 개인정보** → **데이터 유형** 옆 **편집**에서 아래 9개 유형을 선택하고, 각 유형의 목적·사용자 연결·추적 여부를 입력합니다. 완료 후 제품 페이지 미리보기에서 확인하고 **게시**합니다. 개인정보 처리방침 URL은 이미 저장했습니다.

다음은 build 7의 Google Mobile Ads 13.11.0·UMP 3.1.0 매니페스트와 현재 구현을 대조한 입력안입니다. 광고 요청은 모두 비개인화(`npa=true`), IDFA/ATT 요청 없음, Firebase·다른 광고 SDK 없음이며 자사 광고 캠페인 기능은 사용하지 않습니다. 사용자 연결 여부는 유형 전체의 합계가 아니라 **목적별**로 입력합니다. 초기 안내에서는 유형별로 하나의 값으로 합쳤으나, 두 번째 공개 페이지 검증에서 SDK 원문과 대조해 아래처럼 정정했습니다.

| 데이터 유형 | 이용 목적 | 사용자와 연결 | 추적에 사용 |
| --- | --- | --- | --- |
| 식별자 → 사용자 ID | 앱 기능 | 예 | 아니요 |
| 사용자 콘텐츠 → 게임 플레이 콘텐츠 | 앱 기능 | 예 | 아니요 |
| 위치 → 대략적인 위치 | 타사 광고, 분석 | 예 | 아니요 |
| 위치 → 대략적인 위치 | 앱 기능 | 아니요 | 아니요 |
| 식별자 → 기기 ID | 타사 광고, 분석 | 예 | 아니요 |
| 사용 데이터 → 광고 데이터 | 타사 광고, 분석 | 예 | 아니요 |
| 사용 데이터 → 제품 상호 작용 | 타사 광고, 분석 | 예 | 아니요 |
| 사용 데이터 → 제품 상호 작용 | 앱 기능 | 아니요 | 아니요 |
| 진단 → 충돌 데이터 | 분석 | 아니요 | 아니요 |
| 진단 → 실적 데이터(성능 데이터) | 타사 광고, 분석, 앱 기능 | 아니요 | 아니요 |
| 진단 → 기타 진단 데이터 | 타사 광고, 분석 | 아니요 | 아니요 |
| 진단 → 기타 진단 데이터 | 앱 기능 | 예 | 아니요 |

위 매니페스트 합계표의 ‘개발자 광고’는 SDK가 지원하는 목적을 포함합니다. 이 앱은 자사 마케팅·자사 광고 기능을 사용하지 않아 입력안에서는 제외했습니다. GMA의 기타 진단·성능·충돌 데이터는 연결되지 않음으로 선언됩니다. UMP의 대략적인 위치·제품 상호 작용·성능 데이터도 앱 기능 목적에서 연결되지 않음입니다. 게임 서버의 기타 진단 데이터는 계정별 기록이므로 앱 기능 목적에서만 연결됨으로 답합니다. 이름·이메일·정확한 위치·결제 정보는 앱에서 수집하지 않습니다.

기기 ID의 SDK 선언에는 선택적 추적 기능이 포함되지만 현재 요청은 비개인화이며 IDFA 접근을 요청하지 않습니다. Google은 게시자 자체 ID가 타사 앱 활동과 연결될 수 없고 비개인화 요청 설정을 존중한다고 설명합니다. 이 구성에 따라 추적은 ‘아니요’로 정리했습니다. 이후 개인화 광고나 다른 분석·광고 SDK를 추가하면 답변을 다시 검토합니다. [Google 자체 식별자 안내](https://support.google.com/admob/answer/14199649?hl=en), [Apple 입력 절차](https://developer.apple.com/help/app-store-connect/manage-app-information/manage-app-privacy/).

### 2026-10-24 사용자 게시 후 공개 개인정보 대조

[공개 App Store 페이지](https://apps.apple.com/kr/app/id6825631821)의 실제 응답을 `Local/iOS/Release-20261024/AppStoreConnect-7/public-store-after-privacy.html` 및 같은 이름의 `.txt`로 보존했습니다. 사용자 입력이 반영됐으나 다음 정정이 필요합니다.

| 공개 페이지와 입력안의 차이 | 필요한 정정 |
| --- | --- |
| 기기 ID·광고 데이터 누락 | 두 유형 추가, 목적 타사 광고·분석, 사용자 연결 예, 추적 아니요 |
| 대략적인 위치·제품 상호 작용이 추적 용도로 표시 | 두 유형의 추적 여부를 아니요로 변경 |
| 대략적인 위치·제품 상호 작용·실적 데이터에 개발자의 광고 또는 마케팅 포함 | 해당 목적만 해제, 타사 광고·분석·앱 기능 유지 |
| 기타 진단 데이터가 앱 기능에만 표시 | 타사 광고·분석 목적 추가, 사용자 연결 예·추적 아니요 유지 |

나머지 공개된 유형·목적·연결 여부는 입력안과 일치합니다. 정정 후 게시된 페이지를 다시 확인해야 합니다. 컴퓨터 사용 도구는 이번 재확인에서도 `Sky Computer Use native pipe startup failed`를 반환했고 앱·브라우저 목록이 비어 있어 로그인된 App Store Connect 화면은 직접 편집하지 못했습니다. 이는 제어 연결의 시작 실패이며 Apple 로그인 실패나 특정 권한 문제로 단정하지 않습니다. 리뷰 초안의 최종 제출은 아직 하지 않았습니다.

사용자의 두 번째 수정 후 재조회에서는 9개 유형과 추적 없음이 공개 반영됐고, 앞서 지적한 위치·제품 상호 작용·실적 데이터의 개발자 광고 목적도 제거됐습니다. 기타 진단 데이터는 앱 기능에서 연결됨, 타사 광고·분석에서 연결되지 않음으로 게시됐으며 이는 소스별 매니페스트와 일치합니다. 초기 안내의 유형 전체 연결 여부 대신 목적별 선언을 다시 대조해 다음 두 그룹의 수정만 요청했습니다.

- 기기 ID·광고 데이터: 새로 포함된 `개발자의 광고 또는 마케팅` 목적 해제. 타사 광고·분석, 사용자 연결 예, 추적 아니요 유지.
- 대략적인 위치·제품 상호 작용: 앱 기능 목적의 사용자 연결만 아니요로 변경. 타사 광고·분석 목적의 연결 예 유지. 이 변경은 초기 안내를 목적별로 세분화한 정정입니다.

두 번째 공개 응답은 `public-store-privacy-recheck.html`·`.txt`, 목적별 비교 증거는 `privacy-recheck-comparison.json`으로 같은 증거 디렉터리에 저장했습니다. API 재조회에서도 build 7 `VALID`, 버전 1.0.1과 정확한 빌드 연결, `AFTER_APPROVAL`, 리뷰 초안 `READY_FOR_REVIEW`·`submittedDate=null`을 확인했습니다. 남은 개인정보 정정의 공개 반영 전에는 최종 제출하지 않습니다.

사용자가 추가 수정과 **게시 완료**를 확인한 뒤 공개 페이지의 캐시(`max-age=900`)가 갱신되기를 기다렸습니다. 11:40 KST에 `Age: 0`, `X-Cache: MISS` 및 새 ETag 응답을 받았습니다. 개발자의 광고 또는 마케팅 목적은 제거됐고 9개 데이터 유형·추적 없음·나머지 목적과 연결 여부는 일치했습니다. 다만 대략적인 위치·제품 상호 작용은 앱 기능뿐 아니라 타사 광고·분석까지 모두 연결되지 않음으로 바뀌어 두 유형의 타사 광고·분석 목적을 연결 예로 정정하도록 요청했습니다. 앱 기능 목적은 연결 아니요가 맞습니다. 증거는 `public-store-privacy-final.html`·`.txt`, `privacy-final-comparison.json`입니다. 아직 심사는 제출하지 않았습니다.

11:36 KST의 마지막 외부 주소 확인에서도 운영 서버 `ios-1.0.1-server6`가 ready이며 개인정보·지원·마케팅·app-ads.txt가 모두 HTTPS 200 및 로컬 게시 원본과 일치했습니다. 결과는 `final-public-endpoints.json`입니다. 11:30 KST API 응답은 `final-pre-submit-*.json`에 저장했습니다.

## 검증

- 클라이언트 384개, 서버 296개, 계약 9개, 총 689개 테스트 통과. 이후 기존 데이터 마이그레이션의 스테이지 색인 반영 보완 후 실제 Redis 테스트 2개 및 배포 관련 서버 테스트 52개를 다시 통과했습니다.
- Chromium·WebKit의 320×568, 375×812, 393×852, 430×932 화면에서 긴 칭호를 포함해 프로필·칭호 유지, 계정 시트와 사운드 토글, 공동순위 표시, 앱 복귀 재연결, 가로 넘침과 JavaScript 오류 부재를 확인했습니다. 네이티브 인증·서버·광고는 이 화면 검사에서 모의 응답을 사용했습니다.
- Swift 네이티브를 포함한 build 7 Release Archive·App Store 배포용 export·업로드 성공. IPA의 버전·번들 ID·배포 서명·팀 ID와 `get-task-allow=false`를 검증했습니다. 운영 Apple 인증·HTTPS/WSS·실제 광고 ID를 포함하고 Google 테스트 광고 ID는 포함하지 않습니다. 운영 프로필 시뮬레이터에서도 기존 Apple 세션으로 build 7의 홈·프로필·칭호 표시 및 서버 연결을 확인했습니다. 시뮬레이터 시스템 계정 확인 창 때문에 대화형 전체 플레이 검증은 제한됐습니다.
- 공개 지원·정책·CSS·app-ads.txt 모두 두 iOS 도메인에서 HTTPS 200 및 원본 바이트 일치 확인. 기존 1.0.0 계정 메뉴 안내를 유지했습니다.
- 새 스토어 스크린샷은 build 7 웹 자산과 샘플 게임 데이터를 WebKit으로 렌더링해 캡처했습니다. 홈·스테이지·데일리 준비·스테이지 랭킹·계정 화면을 1206×2622·1320×2868 규격별 5장씩 등록했고, RGB JPEG·실제 UI 표시·잘림 여부 및 Apple 처리 `COMPLETE`·오류 0개를 확인했습니다. 이미지와 생성·업로드 기록은 `Local/iOS/Release-20261024/StoreScreenshots-7/`에 있습니다.
- Archive와 배포 파일은 `Local/iOS/Release-20261024/`, 화면 검증 이미지는 `Local/iOS/ReleaseQA-20261024/`에 저장합니다. 빌드 3·4·5·6은 이번 최종 제출 대상으로 사용하지 않습니다. 최종 build 7을 App Store 처리 완료 후 선택합니다. `AppStore-7/App.ipa`의 SHA-256은 `57abe781a2b4f2eca6784ca6cff5cc23260a1f506c1fba4c19f4f87004eb1d5b`입니다.

실제 업로드·운영 서버 반영·심사 상태는 [iOS 운영 기록](ios-production.md)에 증거와 함께 기록합니다.

입력 자료의 JSON 사본은 `Local/iOS/Release-20261024/appstore-metadata-7.json`, 내보내기·업로드 증거 로그는 같은 디렉터리의 `build7-export.log`, `build7-upload.log`에 보존했습니다. Apple 공식 OpenAPI 4.5.1에서 이름·부제·버전 정보·연령 설정·심사 제출 API를 확인했지만 앱 개인정보 수집 답변을 변경하는 공개 엔드포인트는 확인되지 않았습니다. 개인정보 답변은 App Store Connect 화면에서 별도로 갱신해야 합니다.

2026-10-24 10:15 KST 재개 확인: build 7 export를 다시 시도했으나 `No Accounts` 및 배포용 서명 인증서 오류가 동일했습니다. 브라우저 제어는 native pipe 시작 실패이고 in-app browser도 사용할 수 없었습니다. App Store Connect API 키도 기본 경로와 Downloads에 없었습니다. 운영 server6는 ready이며 운영 서버 로그에서 AdMob 콘솔의 서명된 설정 검사 기록은 아직 확인되지 않았습니다. 검증 성공·설정 저장을 추정하지 않고 사용자에게 Xcode 재로그인을 요청했습니다.

2026-10-24 10:36 KST: 사용자 재로그인 후 build 7의 export·배포 서명 검증·업로드를 완료했습니다. Xcode 출력에서 `Uploading App.ipa is complete`, `Uploaded package is processing`, `Upload succeeded`, `Uploaded App`, `EXPORT SUCCEEDED`를 확인했습니다. GoogleMobileAds·UserMessagingPlatform 공급사 프레임워크의 dSYM 누락 경고는 있었으나 업로드는 성공했습니다. App Store 처리 완료나 심사 제출은 아직 확인하지 않았습니다. 브라우저 제어 연결 실패는 계속되어 사용자에게 App Store Connect API 키 보유 여부를 확인했습니다.
