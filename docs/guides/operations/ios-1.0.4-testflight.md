# 타이밍 iOS 1.0.4 (10) — TestFlight

2026-10-28 12:55:06 KST에 IPA 업로드가 성공했고, App Store Connect 등록 시각은 12:55:45 KST다. Apple 처리 상태 `VALID`, 내부 테스트 상태 `READY_FOR_BETA_TESTING`을 재조회했다.

- 앱: `com.leemae.timing`, Team `UH7S85QNZ8`, App ID `6825631821`
- 버전·빌드: **1.0.4 (10)**
- 빌드 ID / Delivery UUID: `b23bd8a3-00d3-4600-b872-4a1ecd2296e6`
- [TestFlight 빌드](https://appstoreconnect.apple.com/apps/6825631821/testflight/ios/b23bd8a3-00d3-4600-b872-4a1ecd2296e6)
- 외부 테스트 상태: `READY_FOR_BETA_SUBMISSION`
- 공개 App Store 버전: **1.0.3**, `READY_FOR_SALE` 유지. 이후 사용자 확인을 거쳐 13:12:40 KST에 동일한 빌드를 [정식 출시 심사에 제출](ios-1.0.4-release.md)했다.

## 포함한 수정

- 타이머의 숫자·소수점 위치를 고정하고 플레이 중 발광 효과를 줄였다.
- Orbitron·Plus Jakarta Sans 폰트를 내장해 외부 폰트 요청을 제거했다.
- 스테이지 랭킹 스크롤과 일일 첫 등록 `NEW` 표시를 수정했다.
- 스테이지·통산 랭킹은 첫 50명을 표시한 뒤 스크롤에 따라 추가 로딩한다. 추가 조회 중 기존 목록과 스크롤 위치를 유지하고 실패 시 재시도할 수 있다.

한국어 TestFlight 테스트 안내를 저장한 후 다시 읽어 일치 여부를 확인했다. 서버 변경이나 서버 배포는 포함하지 않는다.

## 검증

클라이언트 402개 테스트와 타입 검사, Chromium·WebKit의 320/375/430px 화면 검증을 통과한 소스로 `npm run build:ios`를 실행했다. 기기용 Release Archive와 App Store export가 성공했다.

IPA 배포 서명·프로비저닝, 번들 ID·버전, Apple 로그인 entitlement, `get-task-allow=false`, 운영 인증·HTTPS/WSS·광고 설정을 확인했다. 포함된 웹 파일 28개가 최종 iOS 웹 빌드와 일치하며 내장 폰트는 34,088 bytes다. 검증용 모의 데이터 표시가 없고 타이머·랭킹 수정 코드가 포함된 것을 확인했다. 아카이브 생성 시점의 소스 해시와 업로드한 IPA 해시도 일치한다.

IPA: `Local/iOS/Releases/1.0.4/Build/AppStore-10/App.ipa`, 5,170,464 bytes.
SHA-256: `5fc6f4d67ec63d1300d6b55b3d8de72c3f19edca84ebfa81462f649cc34503d7`.
Archive: `Local/iOS/Releases/1.0.4/Build/Timing-1.0.4-10.xcarchive`.
서명·업로드 로그, 소스 해시, API 확인 결과는 같은 로컬 디렉터리에 보관한다.

## 기기에서 테스트하기

업로드 직후 조회에서 빌드는 ‘내부 QA’ 그룹에 연결되어 있었으나 그룹 테스터와 개별 테스터가 각각 0명이어서 기기에 표시되지 않았다. 이후 사용자가 초대를 수락했고, TestFlight 빌드를 확인한 뒤 정식 출시를 요청했다.
