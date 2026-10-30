# 타이밍 iOS 1.0.3 — 랭킹 개선 배포

2026-10-26 **17:17:26 KST에 서버 적용**, **17:20:52 KST에 iOS 1.0.3 (9) 심사 제출**을 완료했다.
App Store Connect에서 `WAITING_FOR_REVIEW`, 출시 설정 `AFTER_APPROVAL`을 재조회했다.
현재 공개 앱 **1.0.2 (8)**는 `READY_FOR_SALE`, 다운로드 가능 상태로 유지한다.
새 랭킹 UI는 1.0.3 업데이트부터 제공하며 Apple 승인 시 자동 출시된다.

## 변경 내용

일일·주간·월간 랭킹을 화면이 열려 있을 때 5초마다 갱신한다.
일일 등락은 직전 갱신, 주간·월간 등락은 같은 기간의 전날 마감 순위와 비교한다.
상승·하락·유지·NEW 표시, 기간 안내, 지난주 결과 보기를 추가했다.
주간·월간 현재 점수에는 오늘 일일 순위 점수를 합산하며 별도 예상 점수 항목은 표시하지 않는다.
확정 점수·보상·정산 규칙은 유지한다.

`getLeaderboard.live`를 명시한 신규 iOS 클라이언트에만 적용한다.
기존 1.0.2의 요청·응답 및 집계 동작은 유지한다. 앱인토스에는 배포하지 않았다.
설계와 250명 격리 부하 비교는 [검증 기록](../development/ios-live-ranking-20261026.md)을 참고한다.

## 서버 전환과 운영 확인

- 운영 이미지: `timing-ios:20261026-ranking1`
- 이미지 ID: `sha256:c57adede0a1121da01f050311c0cb8aa431aea830e5de90a064a2edd52ffbb99`
- release ID: `ios-ranking-20261026-1`
- 이전 이미지: `timing-ios:20261026-perf1`, `sha256:3b36e058e3fd117aa00f932e2803c1e259638c4da454abe0d4c8d3d4bba33227`
- 이미지 아카이브 SHA-256: `2282e5768cbbc3a628189a3006749cee748e349ef66ddd9cff1bb4c98f87f68c`
- 이미지 내 게시 파일 21개가 격리 검증에 사용한 publish 산출물과 바이트 단위로 일치한다.

Redis·인증 키·환경 설정을 먼저 백업했다. 서버 및 로컬 사본의 SHA-256과 RDB 무결성을 확인하고,
TCP 포트를 열지 않은 별도 Redis에서 111개 키 복원을 검증했다.
실제 운영 데이터를 과거 백업으로 되돌리는 작업은 하지 않았다.

새 인스턴스를 `127.0.0.1:15093`에 준비하고 healthy 확인 후 17:17:10 KST에 iOS 프록시 경로를 전환했다.
기존 연결이 연속 세 번 0개인 것을 확인한 뒤 메인 서버만 교체했다.
새 메인 healthy 확인 후 17:17:21 KST에 5090으로 복귀하고 임시 서버도 연결 종료 후 제거했다.
Nginx는 설정 검사 후 graceful reload했으며 restart하지 않았다.

전환 시작부터 최종 관찰까지 readiness **868/868**, WebSocket **87/87** 성공했다.
준비 과정을 포함한 전체 관찰은 readiness **1,701/1,701**, WebSocket **171/171** 성공이다.
17:24 KST 최종 확인에서 오류·재시작·OOM이 없고, 기존 Redis 111개 키의 값 변경·누락·추가가 모두 0건이었다.
Apple·Data Protection 키, Compose, 다른 서비스 컨테이너의 ID·이미지·시작 시각·재시작 수가 같았다.
iOS Nginx 파일은 원래 5090 설정과 바이트 단위로 같고 공용 연결 제한은 변경하지 않았다.
허용하지 않은 Origin은 403, 미인증 세션 요청은 401을 유지했다.
시작 경고 1건은 기존과 같은 `ASPNETCORE_URLS` 우선 적용 안내다.
전환 때 실제 사용자 연결·진행 중 라운드는 0개였으며 운영에 가상 사용자나 부하 기록을 만들지 않았다.

## 앱과 심사

- 앱: `com.leemae.timing`, 1.0.3 (9), Team `UH7S85QNZ8`
- 버전 ID: `3a45c710-b595-451d-a3e8-4be138020cf0`
- 빌드 ID / Delivery UUID: `9ad58a6b-78d0-4bf8-8066-ca2143cb08a5`
- 심사 제출 ID: `4f899815-782c-433c-8e9f-d0d788048176`
- 제출 시각: `2026-10-26T08:20:52.5Z`
- 상태: `WAITING_FOR_REVIEW`, 승인 후 자동 출시
- [심사 현황](https://appstoreconnect.apple.com/apps/6825631821/distribution/reviewsubmissions/details/4f899815-782c-433c-8e9f-d0d788048176)

기기용 Release Archive와 App Store export가 성공했고 Apple 처리 상태 `VALID`를 확인했다.
IPA의 배포 서명·버전·번들 ID·Apple 로그인 entitlement·`get-task-allow=false`를 검증했다.
운영 Apple 인증·HTTPS/WSS·광고 설정이 유지되고 추적 권한 문구나 샘플 화면 계측 코드가 없다.
웹 파일 23개가 최종 운영 웹 빌드와 일치하고 새 랭킹 기능 코드가 포함된 것을 확인했다.

기존 스토어 설명·지원/마케팅 URL·키워드·심사 연락처를 보존했다.
새 버전의 한국어 업데이트 내용과 심사 참고사항만 갱신했고 상속한 스크린샷 10개 모두 `COMPLETE`를 확인했다.
버전·정확한 빌드 9 연결·자동 출시·심사 항목을 재조회한 뒤 최종 제출했다.
1.0.2의 공개 상태와 다운로드 가능 여부도 재확인했다.
AdMob 콘솔 인증 상태나 실제 운영 광고 시청·보상 검증은 이번 랭킹 배포 범위가 아니다.

IPA: `Local/iOS/Release-20261026-1.0.3/AppStore-9/App.ipa`, 5,129,258 bytes.
SHA-256: `4c2326ce3aac4b1a08990b6ed0c1a31604d66886781a328b5e6cee128cab9df8`.
Archive: `Local/iOS/Release-20261026-1.0.3/Timing-1.0.3-9.xcarchive`.

## 복구와 증거

운영 root 전용 백업·이전 환경·이전 Nginx 설정·배포 일지·복구 스크립트는
`/var/backups/timing-ios/app-updates/20261026-ranking1/`에 보존한다.
문제 발생 시 아래 스크립트가 healthy 인스턴스를 먼저 준비하고 연결 종료를 기다려 이전 이미지로 복구한다.
**데이터는 복원하지 않는다.**

```bash
sudo python3 /var/backups/timing-ios/app-updates/20261026-ranking1/deploy-remote.py rollback
```

새 클라이언트는 이전 서버에서도 기존 수동 갱신 화면으로 돌아갈 수 있다.
재배포 시 임의로 Compose 전체를 재시작하지 않고 iOS 서버만 교체한다.
로컬 배포 작업용 VM·컨테이너를 정리하고 기존 Docker context와 중지된 `oci-migration` 환경은 유지했다.

API 응답·서명 검사·해시·원본 로그·백업 사본은 git 제외 경로
`Local/iOS/Release-20261026-1.0.3/`에 보관한다.
공유 가능한 요약은 [배포 증거 JSON](ios-live-ranking-deployment-20261026.json)이다.
