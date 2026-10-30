# iOS 게임 지표

iOS의 DAU·플레이 이용자·게임 완료율·스테이지 클리어율·광고 보상 청구 결과를 기존 서버 집계기로 수집한다. 클라이언트 분석 SDK나 새 공개 수집 API는 추가하지 않는다. `src/client/src/platform/ios/sdk.ts`의 Analytics adapter는 계속 빈 구현이다. 서버가 검증한 인증·게임 결과·티켓 지급을 집계하므로 기존 iOS 앱에서도 서버 활성화 이후부터 수집할 수 있다.

## 활성화 상태와 배포

2026-10-30 **11:40:29 KST**부터 운영 수집을 활성화했고 **11:40:44 KST**에 서버 전환을 완료했다. 운영 릴리스는 `ios-analytics-20261030-1`, 이미지 태그는 `timing-ios:20261030-analytics1`이다. `appsettings.iOS.json`과 Compose의 기본값은 계속 비활성화이며 운영 환경의 `IOS_ANALYTICS_ENABLED=true`로 켠다. 이전 이미지에 환경 변수만 켜면 Apple 인증 검증에 걸려 시작되지 않으므로 **반드시 이 변경이 포함된 서버를 먼저 검증·배포**한다.

공개 개인정보처리방침에 일별 집계·날짜별 해시·90일 보관·계정 삭제 후 합산 통계 처리를 반영했다. App Store Connect에는 사용자 ID와 게임 플레이 콘텐츠의 **분석** 목적을 추가하고, 제품 상호작용을 포함한 세 항목의 **사용자에게 연결됨 / 추적 안 함**을 게시했다. 상세 미리보기와 새로고침 후 저장 상태를 확인했다. 개인정보 URL과 앱 바이너리는 바꾸지 않았고 새 버전의 심사 제출도 하지 않았다. 기존 1.0.5 (11)은 API와 웹에서 공개 상태를 확인했다.

첫 운영 보고서는 `collectionEnabled=true`, `status=not_available`였다. 배포 이후 실제 이용이 없어 아직 집계 키가 없으며, 이를 DAU 0명으로 해석하지 않는다. **2026-10-30은 부분 집계일**이고, 이전 날짜의 활동을 소급 집계하지 않는다. 첫 실제 이용 이후 `status=available`과 TTL을 다시 확인한다.

아래는 재배포 시 적용할 절차다.

1. 개인정보 처리방침의 일별 통계·90일 보존 설명과 App Store Connect의 수집 항목·분석 목적 표시를 확인한다. 사용자 식별자·게임 기록·제품 상호작용 등 실제 처리 항목을 [Apple 개인정보 표시 안내](https://developer.apple.com/app-store/app-privacy-details/)에 맞춰 검토한다. 2026-10-30의 웹·스토어 고지는 반영 완료했다.
2. 격리된 Redis에서 새 서버의 인증·플레이·삭제 테스트와 집계 저장을 확인한다. 미리보기는 `compose.preview.yaml`을 사용하며 운영 데이터·키 디렉터리를 복사하지 않는다.
3. 기존 iOS 배포의 백업·정상 응답 확인·연결 비우기·복구 절차로 새 서버를 배포한다. `/etc/timing/ios/server.env`에 `IOS_ANALYTICS_ENABLED=true`를 설정하고 서버에 새 Compose 설정을 적용한다. 재시작 전 `docker compose config --quiet`로 검증하며 확장된 환경이나 인증서를 출력하지 않는다. 앱인토스와 Redis 컨테이너는 갱신하지 않는다.
4. 실제 이용 이후 아래 읽기 전용 보고서에서 `collectionEnabled=true`, `status=available`, 90일 이하 TTL을 확인한다. 데이터가 없으면 `not_available`이며 이용자가 0명이라는 뜻은 아니다. 수집 시작일은 부분 집계로 기록한다.
5. 집계를 중단하려면 `IOS_ANALYTICS_ENABLED=false`로 서버 설정을 되돌린다. 개인 기록이나 기존 집계 키를 지우지 않는다. 이전 서버 이미지로 복구할 때도 먼저 비활성화해야 이전 버전의 시작 검증을 통과한다.

설정은 `timing:ios:analytics:v1` 접두사와 7~90일 보존만 허용한다. 운영·미리보기 기본 보존은 90일이다. 다른 iOS 개인 저장소 또는 앱인토스 접두사와 섞인 설정은 시작 시 거부한다.

## 읽기 전용 조회

운영 호스트의 `/opt/timing/ios/report-metrics.py`에 조회 도구를 설치했다. 원본은 `src/server/deploy/ios/report-metrics.py`다. Python 3.10 이상과 Docker Compose v2 이상, Redis 8의 `redis-cli --json`을 사용한다. 날짜 기본값은 한국 시간 어제다.

```bash
sudo python3 /opt/timing/ios/report-metrics.py
sudo python3 /opt/timing/ios/report-metrics.py --day 20261030
sudo python3 /opt/timing/ios/report-metrics.py --day 20261030 --json
```

기본 Compose는 `/opt/timing/ios/compose.yaml`, 환경 파일은 `/etc/timing/ios/server.env`, 프로젝트는 `timing-ios`다. 경로가 다르면 `--compose-file`, `--env-file`, `--project`로 지정한다. 환경 파일을 `source`/`eval`하지 않는다. Docker를 통해 실행 중인 서버 설정과 스테이지 정의를 읽고 iOS 집계의 `TYPE`, `HGETALL`, `PFCOUNT`, `TTL`만 호출한다. 사용자 목록·랭킹 멤버·계정 저장소·보상 영수증은 읽지 않고 메일도 발송하지 않는다. 환경 값과 명령 실패의 원문은 출력하지 않는다.

## 지표 해석

| 지표 | 기준 |
| --- | --- |
| DAU / 플레이 이용자 | 해당 KST 날짜의 서버 인증·활동 및 라운드 시작 이용자 HLL 추정치. 재연결·재시도는 같은 날짜에 중복 인원을 만들지 않는다. |
| 게임 완료율 | 정상 정지 처리 횟수 / 시작 승인 횟수. 진행 중 라운드와 장애가 포함된 날은 이탈률로 단정하지 않는다. |
| 스테이지 클리어율 | 별 1개 이상 결과 / 진행도 후처리 완료 결과. 정상 정지와 후처리 완료를 구분한다. |
| 광고 티켓 지급 | `ticket.ad.granted`. 이미 승인된 청구의 재응답은 새 지급에 포함하지 않는다. |
| 광고 청구 응답 성공률 | `(granted + idempotent) / (모든 청구 결과 - pending)`. Google 확인 대기는 별도 표시하며 재시도 요청도 각각 집계하는 요청 단위 성공률이다. |

광고 노출·클릭·SDK 완주 이벤트는 수집하지 않으므로 이 보고서의 성공률을 광고 완주율이나 고유 광고 기회 전환율로 사용하지 않는다. 서버 확인 대기는 `pending`으로 저장한다. 분모가 0인 비율은 `null`/`-`, 집계가 없는 날짜의 숫자는 `null`로 표시한다. 미래 날짜, 깨진 카운터, 만료 없는 집계는 오류로 처리한다. D1/D7 코호트·개별 사용자의 행동 이력은 제공하지 않는다.

서버의 기존 이벤트 시점을 사용하므로 자정을 넘긴 게임 시작/정지 결과는 해당 라운드의 KST 날짜 기준이며, 보상 청구는 처리한 날짜 기준이다. 수집은 비동기 bounded queue를 사용하고 장애·포화 시 게임 흐름을 실패시키지 않는다. 따라서 원장처럼 완전성을 보장하는 통계는 아니며 `timing.analytics.*` 계측·집계 실패 로그와 함께 본다.

## 보관과 계정 삭제

사용자 식별자는 날짜를 포함한 SHA-256 값으로 바꾼 뒤 HLL 계산에만 사용한다. 일별 카운터에는 개인 식별자·닉네임·인증 토큰·개별 결과·영수증을 넣지 않는다. HLL은 계정별 목록을 조회하거나 특정 계정만 제거할 수 없으므로 삭제 후에도 기존 합산 통계는 만료일까지 남는다. 이를 개별 계정 삭제 실패로 처리하지 않는다. 계정·세션·진행도·랭킹·티켓의 삭제와 토큰 폐기는 기존 절차대로 진행한다.

Redis AOF 및 백업에는 집계 계산에 사용한 날짜별 해시가 남을 수 있다. 따라서 완전한 익명 데이터라고 표현하지 않으며 운영 접근 통제와 기존 백업 보존·삭제 정책을 적용한다. 일별 집계 키는 마지막 배치 기록 후 최대 90일에 만료되며 큐·재시도의 지연만큼 날짜 경계와 차이가 있을 수 있다.

## 검증

```bash
dotnet test Timing.sln --configuration Release
python3 -m unittest tests/server/deploy/test_ios_metrics_report.py
```

실제 임시 Redis에서 중복 인증의 고유 인원, 게임 완료·클리어·광고 대기/지급 카운터와 TTL을 확인한다. 집계 활성/비활성 양쪽에서 계정 삭제가 완료되고 다른 사용자·앱인토스 기록이 유지되는지 검증한다. 보고서는 분모 선택, 중복 승인, 확인 대기, 데이터 없음, 잘못된 날짜·TTL·카운터, 개인 데이터 읽기·Redis 쓰기 차단, 오류 출력의 비밀값 배제를 검사한다.

2026-10-30 코드 검증: 서버 335개·계약 9개·클라이언트 408개·운영 도구 45개 테스트, Swift 정책 17개 검사, 타입 검사, 웹/iOS 웹 자산 빌드가 통과했다. 운영·미리보기 Compose의 집계 설정을 비밀값 없는 검증 입력으로 확인했다.

배포 이미지 자체를 Linux ARM64와 격리 Redis에서 추가 검증했다. 합성 Apple 키를 사용하는 Production 설정의 시작·readiness가 정상이고, Development 인증으로 두 번 플레이한 결과 시작·완료 2회, 고유 인원 1명, 집계 TTL 7,775,997초를 확인했다. 테스트에 운영 계정·키·데이터를 사용하지 않았다.

운영 전환 전후 공개 readiness 64회 모두 HTTP 200이었다. 새 서버의 재시작·OOM·Error/Critical 로그는 0회이며 기존 Redis 키 166개에서 값 변경·누락이 없었다. Redis·앱인토스 등 다른 컨테이너와 Apple/Data Protection 키를 유지했고 임시 전환 후 Nginx를 원래 포트로 복귀했다. 미인증 Game Center 조회는 `401` 및 `Cache-Control: no-store`였다. 실제 운영 플레이 집계와 광고 보상 발생은 아직 관찰하지 않았다.

운영 이미지 ID는 `sha256:bede59b01556d85e3cdf5c767afd4a80374c118bcde94797964382f713b75555`, .NET 런타임은 기존과 같은 10.0.13이다. 복구 자료와 검증된 RDB 백업은 서버의 `/var/backups/timing-ios/app-updates/20261030-analytics1/`에 접근 제한해 보관했다. 이 디렉터리의 `deploy.py rollback`은 이전 이미지 `timing-ios:20261029-gamecenter2`와 이전 Compose·환경을 복원하여 분석을 끄고 연결을 비우며 전환한다. **사용자 데이터 백업을 덮어쓰지 않는다.** 원본 정책 사본은 `/var/backups/timing-ios/privacy/20261030-analytics/`에 있다. 실행 기록은 Git에서 제외한 로컬 `Local/iOS/Operations/2026-10-30-analytics/`에 보관한다.
