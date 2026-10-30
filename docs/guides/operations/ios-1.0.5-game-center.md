# iOS 1.0.5 (11) — Game Center

2026-10-30 App Store Connect API와 웹에서 **1.0.5 (11)의 `READY_FOR_SALE` / 배포 준비됨**을 확인했다. 아래 심사 대기·수동 출시 설정은 10월 29일 제출 당시 기록이다. 현재 서버는 [10월 30일 통계 배포 기록](ios-game-metrics.md)을 따른다.

2026-10-29 10:04:20 KST에 업로드가 성공했다. Apple 처리 상태 `VALID`, 내부 테스트 상태 `IN_BETA_TESTING`, ‘내부 QA’ 그룹의 테스터 1명 연결을 확인했다.

- [TestFlight 1.0.5 (11)](https://appstoreconnect.apple.com/apps/6825631821/testflight/ios/9fe40db3-d2f8-4847-ac96-6c7063eea5e1)
- 버전 ID: `9bbf632a-1fb4-4a90-8866-43e01d90cad4`, 제출 당시 `WAITING_FOR_REVIEW`, Game Center 활성화.
- **2026-10-29 11:45:15 KST에 정식 심사 제출을 완료**했다. 앱 1.0.5 (11), 리더보드 1개, 도전 과제 5개를 하나의 제출에 포함했으며, 7개 항목 모두 `WAITING_FOR_REVIEW`를 확인했다.
- [심사 제출 기록](https://appstoreconnect.apple.com/apps/6825631821/distribution/reviewsubmissions/details/70c448fb-3f7a-4574-9a1b-059e4bc1eb49). 제출 당시 출시 설정은 `MANUAL`이었고, 당시 공개 버전은 **1.0.4**였다.

## 포함 내용

‘내 계정’에 Game Center 친구 랭킹·도전 과제 메뉴를 추가했다. 최초 연결 동의 후 오늘의 서버 최고 기록과 기존 달성 업적을 반영한다. 일일 최소 오차 랭킹은 한국 시간 자정에 초기화되며, 최초 회차는 **2026-10-30 00:00 KST**부터다. 도전 과제는 첫 도전·누적 10회·무오차·첫 보스·별 수집가의 다섯 개로 총 100점이다.

App Store Connect에 리더보드 1개·도전 과제 5개, 한국어 문구·아이콘을 저장하고 다시 읽어 검증했다. 이미지 6개가 모두 `COMPLETE`, 처리 오류 없음이었다. 앱과 구성 요소를 함께 심사에 제출했으며 제출 당시 모두 `WAITING_FOR_REVIEW`였다. TestFlight 한국어 안내에 사용 순서와 첫 회차 시작 시각을 저장했다.

제출 전 빌드 11의 처리 완료·암호화 설정·Game Center 활성화, 앱 스크린샷 10개와 구성 요소 이미지 6개의 처리 완료, 운영 서버 정상 응답을 재확인했다. 기존 심사 연락처와 스토어 문구를 유지하고 심사 메모만 1.0.5 기능·연결 동의·계정 삭제 구분·최초 일일 회차 시작 시각으로 갱신했다. 제출 ID는 `70c448fb-3f7a-4574-9a1b-059e4bc1eb49`이며 요청·응답·검증 자료는 `Local/iOS/GameCenter-20261029/ReviewSubmission/`에 보관한다.

## 검증

클라이언트 408개·서버 325개 테스트, 네이티브 정책 17개 검사, 타입 검사, Chromium·WebKit의 세 가지 화면 크기 검증을 통과했다. iOS 시뮬레이터 빌드, 기기용 Release Archive·App Store export가 성공했다.

최종 IPA의 Apple 로그인·Game Center entitlement, 배포 프로비저닝, `get-task-allow=false`, 운영 HTTPS/WSS·광고 설정, 개인정보 API 사유, 네이티브에 포함된 Game Center 정의를 검증했다. 웹 파일 30개가 최종 iOS 빌드와 일치하고 업로드 전후 IPA 해시도 동일하다. 새 Game Center 코드의 Swift actor 경고는 수정했고, 기존 광고 SDK 폐기 예정 API 등의 경고는 비차단이다.

- IPA: `Local/iOS/GameCenter-20261029/AppStore-11/App.ipa`, 5,239,281 bytes.
- SHA-256: `8dabc10b18b7fa2f5a84bd5a640af0a6c3f5591f1021d92cd3792e73fe156266`.
- Archive: `Local/iOS/GameCenter-20261029/Timing-1.0.5-11.xcarchive`.
- API 응답·소스 해시·빌드 로그·화면·배포 검증은 같은 로컬 디렉터리에 보관한다.

실제 기기의 Game Center 로그인·업적 수신·친구 간 기록 표시 확인은 남아 있다. TestFlight 앱에서 **프로필 → 내 계정 → Game Center · 도전 과제**로 연결한 뒤, 첫 회차 시작 이후 데일리 기록과 친구 랭킹을 확인한다.

## 서버와 복구

서버에는 Apple 세션으로 본인 기록만 조회하는 `GET /api/ios/game-center/progress`를 추가했다. Game Center 조회 한도는 IP당 분당 120회이며 로그인과 분리했다. 기존 게임 판정·저장 규칙을 변경하거나 App Store Connect 관리 키를 서버에 전달하지 않았다. [구현 설명](../development/ios-game-center.md)을 참고한다.

2026-10-29 **10:13:05 KST**에 최종 서버 `ios-gamecenter-20261029-2` 전환을 완료했다. 이미지 태그는 `timing-ios:20261029-gamecenter2`, 이미지 ID는 `sha256:c10c08aa9f817758fc54d09fdaece34bfad5449fbcbf4da85518e15c1430871e`다. 배포는 Redis·키·환경·프록시를 백업하고 새 인스턴스의 정상 응답을 확인한 뒤 연결을 비우며 전환하는 기존 절차를 사용한다. 롤백은 이미지·환경을 되돌리되 사용자 데이터 백업을 덮어쓰지 않는다.

공개 개인정보 처리방침에도 연결 동의·공개 기록·Apple 계정의 별도 기록 관리 내용을 반영했고, 공개 URL의 내용이 소스와 일치함을 확인했다.

최종 재조회에서 readiness 정상, 컨테이너 재시작·OOM 0회, 기존 데이터 변경·누락 0개, 다른 서비스·키·Compose 설정 유지, 프록시 정상 경로 복귀를 확인했다. 공개 HTTPS 조회는 정상이며 미인증 Game Center 요청은 `401`, `Cache-Control: no-store`다.

직전 이미지는 `timing-ios:20261029-gamecenter1`이며 그 이전 기능 도입 전 이미지는 `timing-ios:20261026-ranking1`이다. 단계별 백업은 `/var/backups/timing-ios/app-updates/20261029-gamecenter1`과 `20261029-gamecenter2`에 있다. 최종 배포 스크립트 `/home/ubuntu/timing-ios-gamecenter-20261029-2-staging/deploy-remote.py`의 `rollback`은 직전 이미지로 연결을 비우며 복귀한다. 기능 도입 전 이미지로 되돌리려면 해당 단계의 배포 스크립트와 상태 검증을 사용하며 데이터 백업을 복원하지 않는다. 공개 개인정보 문서의 이전 사본은 첫 단계 백업의 `privacy.before.html`에 보존했다.
