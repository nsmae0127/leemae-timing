# 타이밍 iOS 1.0.4 (10) — 정식 출시 심사

사용자가 TestFlight 빌드를 확인한 뒤 요청한 정식 출시를 진행해, **2026-10-28 13:12:40 KST에 1.0.4 (10)을 App Store 심사에 제출**했다. 최종 API 조회 상태는 `WAITING_FOR_REVIEW`, 출시 설정은 `AFTER_APPROVAL`이다. Apple 승인 후 자동 출시되며, 현재 공개 버전은 **1.0.3**이다.

- 앱: `com.leemae.timing`, App ID `6825631821`
- 버전 ID: `e7248830-c8b5-415d-b77b-2675a08b51c5`
- 빌드 ID / Delivery UUID: `b23bd8a3-00d3-4600-b872-4a1ecd2296e6`
- 심사 제출 ID: `afdc445c-96bb-4e0d-8333-8ee72297ed7c`
- 제출 시각: `2026-10-28T04:12:40.697Z`
- [심사 현황](https://appstoreconnect.apple.com/apps/6825631821/distribution/reviewsubmissions/details/afdc445c-96bb-4e0d-8333-8ee72297ed7c)

## 업데이트 내용

타이머 숫자와 소수점 위치를 고정하고 플레이 중 발광 효과를 줄였다. 폰트를 내장해 외부 폰트 로딩을 제거했다. 스테이지 랭킹 스크롤과 일일 첫 등록 `NEW` 표시를 수정하고, 스테이지·통산 랭킹을 50명씩 추가 조회하도록 개선했다.

스토어에 등록한 한국어 업데이트 안내:

> 타이머 숫자 표시를 더 안정적으로 개선했어요.
> 스테이지 랭킹이 끝까지 스크롤되지 않던 문제와 일일 랭킹 첫 등록 시 NEW 표시를 수정했어요.
> 랭킹 목록과 글꼴 로딩을 개선했어요.

## 제출 검증

사용자가 확인한 TestFlight **빌드 10을 그대로 선택**했다. 처리 상태 `VALID`, 앱·버전·빌드 ID, 비면제 암호화 미사용 및 IPA SHA-256 일치를 확인했다. 서명과 웹 파일 검증은 [TestFlight 기록](ios-1.0.4-testflight.md)에 있다.

기존 스토어 설명·키워드·지원/마케팅 URL·프로모션 문구와 심사 연락처를 유지했다. 상속된 스크린샷 10개의 파일명과 `COMPLETE` 상태, 새 업데이트 안내·심사 참고사항, 정확한 빌드 연결, 승인 후 자동 출시 설정을 재조회한 뒤 제출했다. 심사 항목이 1.0.4 하나인 것과 제출 시각·심사 대기 상태도 확인했다.

출시할 앱이 사용하는 iOS 운영 서버의 readiness는 정상이며 release ID는 `ios-ranking-20261026-1`이다. 이번 릴리스는 클라이언트 수정이며 서버 배포가 필요하지 않았다. 기존 공개 버전 1.0.3의 `READY_FOR_SALE` 상태도 유지됐다.

API 응답·검증 결과·제출 기록은 `Local/iOS/Releases/1.0.4/StoreSubmission/AppStoreConnect/`에 보관한다. IPA와 아카이브는 `Local/iOS/Releases/1.0.4/Build/`의 검증된 산출물을 사용한다.
