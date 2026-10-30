# 타이밍 iOS 1.0.2 출시

**1.0.2 (8)은 심사 완료 후 공개 출시됐습니다.** 2026-10-26 App Store Connect API에서 버전 `READY_FOR_SALE`·`READY_FOR_DISTRIBUTION`, 심사 제출 `COMPLETE`, 다운로드 가능 `true`를 확인했습니다. 정확한 승인·공개 시각은 이 조회로 확정하지 않습니다. 사용자는 2026-10-24 광고·뒤로가기 수정의 배포를 요청했고, 같은 날 **23:47:57 KST**에 심사 제출했습니다. 출시 설정은 **심사 승인 후 자동 출시**였습니다.

## 변경 사항

- iOS 프로필 버튼의 조건에 가려져 있던 뒤로가기 버튼을 독립적으로 표시합니다. 스테이지 대기·목록, 데일리 대기·랭킹 화면에서 이전 화면으로 돌아갈 수 있습니다.
- UMP 동의 정보 또는 동의 양식 조회가 실패하면 네이티브 SDK의 `canRequestAds`를 확인합니다. 값이 명시적으로 `true`인 경우에만 광고 초기화를 이어가며 요청 불가·네이티브 조회 실패·개인정보 설정 변경 시에는 차단합니다.
- 기존 광고 SDK·비개인화 광고 요청·서버의 SSV 검증과 티켓 지급 규칙은 유지합니다. 서버 배포는 이번 수정에 필요하지 않습니다.

## App Store 새로운 기능

스테이지와 랭킹 화면에서 이전 화면으로 돌아갈 수 있도록 뒤로가기 버튼을 수정했어요.

일부 상황에서 광고가 열리지 않던 문제를 수정하고 광고 준비 과정의 오류 처리를 개선했어요.

## 검증

- 배포 직전 관련 클라이언트 테스트 **10개 파일·132개 사례** 통과, 타입 검사·iOS 운영 웹 빌드 및 기기용 Release Archive 성공.
- iOS 27 시뮬레이터에서 스테이지 대기 → 목록 → 홈, 데일리 대기 → 랭킹 → 대기 → 홈 이동 확인.
- 같은 시뮬레이터에서 Google 테스트 보상형 광고 재생·시청 완료 보상 이벤트·광고 닫기·게임 복귀 확인. 테스트 WebSocket 응답 후 티켓 0 → 1 및 게임 시작 버튼 복원 확인. 운영 서버의 실제 SSV·티켓 지급 검증은 아님.
- Archive에서 버전 1.0.2·빌드 8·올바른 번들 ID·운영 Apple 인증·HTTPS/WSS·실제 AdMob 앱 ID 확인. 시뮬레이터 검증용 인증·WebSocket·계측 코드가 포함되지 않은 것을 확인.
- 배포 IPA의 코드 서명·Team ID·Apple 로그인 entitlement·`get-task-allow=false` 확인. 운영 웹 자산 23개가 빌드 원본과 일치하며 추적 권한 문구와 테스트 인증·WebSocket·계측 코드가 없는 것을 확인.
- 운영 readiness는 HTTP 200, `ios-1.0.1-server6`, 공유·광고 활성 상태.
- 이전 버전에서 상속한 스토어 스크린샷 10개 모두 Apple 처리 상태 `COMPLETE` 확인. 기존 이름·설명·지원/마케팅/정책 URL·개인정보 선언을 유지합니다.

## 외부 상태와 배포 증거

- App Store Connect 버전 ID: `36798643-f8d1-4696-abfd-7c367c6d7a9a`
- 빌드 ID / 업로드 Delivery UUID: `7965b483-d590-466c-804e-b40293b2135a`
- 심사 제출 ID: `44d601fd-773e-4092-a993-73628fb02a3b`
- 심사 제출 시각: `2026-10-24T14:47:57.514Z`
- 2026-10-26 확인 상태: 버전 `READY_FOR_SALE`·`READY_FOR_DISTRIBUTION`, 심사 `COMPLETE`
- 출시 설정: `AFTER_APPROVAL`
- App Store Connect: https://appstoreconnect.apple.com/apps/6825631821/distribution/ios/version/inflight
- 현재 공개 버전: 1.0.2 (8). 최신 조회 증거는 `Local/iOS/Operations/2026-10-26-performance/AppStoreConnect/{version,review}.json`에 보관했습니다.
- 배포 산출물: `Local/iOS/Releases/1.0.2/`
- Archive: `Timing-1.0.2-8.xcarchive`
- 배포 IPA: `AppStore-8/App.ipa`, 5,126,949 bytes
- IPA SHA-256: `91f9fcf5b578065d805e26d983a74c13d74d1bbb1da63d6ce3ddb05698162229`
- API 응답·업데이트 내용·심사 참고사항: 위 산출물 디렉터리의 `AppStoreConnect/`
- 시뮬레이터 검증 기록: `Local/iOS/QA/AdsNavigation-20261024/`

API 키를 사용한 최초 export는 cloud-managed distribution certificate 권한 오류를 반환했습니다. 기존 로그인된 Xcode 계정으로 export를 수행해 성공했으며 계정 권한 변경이나 인증서 임의 재생성은 하지 않았습니다. 검증한 IPA를 Apple `altool --upload-package --wait`로 업로드해 23:44:34 KST 업로드 성공, 이후 `VALID`·`APP_STORE_ELIGIBLE` 처리를 확인했습니다. 심사에 정확한 build 8을 연결하고 한국어 업데이트 내용·심사 참고사항·이미지 10개 및 자동 출시 설정을 재조회한 뒤 제출했습니다.

배포 진행 중 AdMob의 앱 인증과 `app-ads.txt` 업데이트 확인을 다시 실행했으나 미인증·검토 필요 상태 및 정보 불일치 안내가 유지됐습니다. 테스트 광고 성공을 운영 광고 게재 정상화로 간주하지 않습니다. 출시 후 실제 기기의 광고 시청·Google SSV·티켓 지급 확인이 별도로 필요합니다. 앱 인증 점검은 [iOS 운영 기록](ios-production.md)에 기록합니다.
