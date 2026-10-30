# 게임 지표 조회

iOS의 별도 활성화·보존 기간·읽기 전용 조회는 [iOS 게임 지표](ios-game-metrics.md)를 따른다. 아래 AWS 조회·메일 설치 명령은 과거 앱인토스 운영 절차이며, 현재 OCI 메일 환경은 `src/server/deploy/oci/report/README.md`를 우선한다.

서버는 정상 게임 요청 경로와 분리된 bounded queue를 통해 원문 사용자
식별자와 개별 플레이 원장을 제외한 일별 집계만 Redis에 기록한다. Redis
장애나 집계 queue 포화는 게임 시작·결과·랭킹 기록을 실패시키지 않는다.

## 조회

운영 머신의 비밀 연결 문자열은 출력하거나 로컬로 복사하지 않는다. 저장소
루트에서 읽기 전용 보고서를 실행한다.

```bash
./scripts/report-aws-game-metrics.sh
./scripts/report-aws-game-metrics.sh --day 20260719 --environment prod
./scripts/report-aws-game-metrics.sh --day 20260719 --environment qa
```

스크립트는 SSH host key를 검증하고, 원격 `EnvironmentFile`을 `source` 또는
`eval`하지 않고 데이터로만 읽는다. 사용자 ID, 랭킹 멤버, Redis/Postgres
자격 증명은 출력하지 않는다. PostgreSQL 쿼리는 읽기 전용 transaction
설정과 5초 제한으로 실행한다.

`analytics_status=analytics_not_available`은 해당 날짜에 새 집계 서버가 아직
가동되지 않았거나 이벤트가 없다는 뜻이다. `analytics_status=available`인데
daily HLL이 없으면 실제 값은 0으로 출력한다. 배포 당일에는 서버 전환 이후
데이터만 포함하므로 하루 전체 수치로 해석하면 안 된다.

## 지표 정의

| 출력/카운터 | 의미 |
| --- | --- |
| `analytics_daily_active_users` | 해당 KST 날짜에 인증에 성공한 고유 사용자 추정치 |
| `analytics_daily_round_users` | 해당 날짜에 한 번 이상 서버 라운드를 시작한 고유 사용자 추정치 |
| `auth.succeeded` | 인증 성공 세션 수; 재연결은 다시 집계됨 |
| `round.started.total` | 서버가 시작을 승인한 라운드 수 |
| `round.completed.total` | 유효한 정지 요청을 처리한 라운드 수 |
| `analytics_starts_minus_completed` | 시작 후 완료되지 않은 라운드의 운영상 근사치 |
| `round.started.mode.*` / `round.completed.mode.*` | 스토리·데일리 모드별 판수 |
| `round.enriched.total` | 진행도·랭킹 후처리 루틴이 반환된 결과 수 |
| `story.stage.<id>.started` | 스테이지별 실제 시작 횟수 |
| `story.stage.<id>.completed` | 스테이지별 정상 결과 횟수 |
| `story.stage.<id>.enriched` | 별 계산과 진행도 후처리까지 완료된 횟수 |
| `story.stage.<id>.clear` | 후처리 결과 별을 한 개 이상 받은 횟수 |
| `story.stage.<id>.stars.<0-3>` | 결과별 획득 별 분포 |
| `round.score.bucket.<mode>.*` | 모드별 오차 구간 분포 |
| `round.completed.gimmick.*` / `round.enriched.tier.*` | 기믹·티어별 결과 분포 |
| `ticket.consumed.daily` | 랭킹전 시작으로 소비된 티켓 수 |
| `ticket.share.*` | 공유 보상 승인·거절·중복·제한 상태 |
| `ticket.ad.*` | 리워드 광고 보상 승인·거절·중복·제한 상태 |
| `ticket.star_milestone.granted` | 별 마일스톤 티켓 지급 수(집계는 유지하지만 데일리 이메일에는 미표시) |
| `leaderboard.recorded` | 랭킹에 정상 기록된 결과 수 |
| `daily_leaderboard_participants` | 기존 일일 랭킹의 고유 기록 보유자 수 |
| `point_award_*` | PostgreSQL의 해당 날짜 랭킹 포인트 정산 결과 |
| `stage-reached:<id>` | 해당 날짜에 playerState를 받은 사용자 중 해당 스테이지까지 잠금 해제한 고유 사용자 추정치 |

점수 bucket은 서로 겹치지 않는다.

- `le_10`
- `gt_10_le_50`
- `gt_50_le_100`
- `gt_100_le_250`
- `gt_250_le_500`
- `gt_500_le_1000`
- `gt_1000`

## 클라이언트 리워드 광고 퍼널

Apps in Toss Analytics의 `timing_client_rewarded_ad_funnel` 로그는 광고
기회 노출부터 서버 티켓 지급까지를 `step`으로 구분한다. Redis의
`ticket.ad.*`는 서버가 받은 보상 청구 결과만 집계하므로, 광고 로드·노출·시청
중단 원인은 이 클라이언트 퍼널로 확인한다.

| `step` | 의미 |
| --- | --- |
| `gate_reached` | 남은 티켓이 0이고 서버 정책상 광고 보상을 받을 수 있는 상태에 도달 |
| `alternative_reward_opened` | 광고 대신 공유 보상을 확인하기 위해 대체 보상 시트를 엶 |
| `cta_clicked` | 새 광고 보상 CTA를 선택 |
| `claim_resume_clicked` | SDK 보상 획득 뒤 서버 응답을 받지 못한 보류 청구를 재개 |
| `load_started` / `load_succeeded` / `load_failed` | 광고 소재 로드 시작·성공·실패 |
| `show_requested` / `impression` | 전체 화면 광고 표시 요청·실제 노출 |
| `dismissed` / `show_failed` | 보상 획득 전 닫힘·표시 실패 |
| `reward_earned` | SDK가 검증 대상 `userEarnedReward`를 한 번 전달 |
| `show_result` | 클라이언트 표시 흐름 종료 결과(`rewarded`, `dismissed`, `failed`, `skipped`) |
| `server_granted` | 서버가 멱등 청구를 승인하고 티켓 잔액을 반환 |

공통 필드 `adOpportunityIndex`로 첫 번째(`1`)와 두 번째(`2`) 광고 기회를
일관되게 분리한다. `adBonusTicketsGrantedToday`는 `server_granted` 전에는
지급 전 누계, `server_granted`에는 지급 후 누계이므로 회차 조인 키로 쓰지
않는다. SDK 보상 후 서버 응답이 유실된 경우에도 같은 회차로 복구할 수 있도록
보류 청구의 `adOpportunityIndex`는 로컬 저장 레코드에만 보존한다. 이 로컬
메타데이터는 `claimAdReward` 서버 payload에 포함하지 않는다. 구버전의
claim-only 저장 레코드는 계속 읽되, 보존된 인덱스가 없으면 현재 누계로
호환 계산한다. `maximumAdBonusTickets`는 당시 서버 상한이다. 기회·대체 보상·CTA
단계는 같은
`dayId:adBonusTicketsGrantedToday:step` 조합을 한 세션에서 중복 집계하지
않는다. 퍼널은 `gate_reached → cta_clicked → impression → reward_earned →
server_granted` 순서로 해석하되, 선로딩 때문에 `load_*`는
`gate_reached`보다 먼저 기록될 수 있다. `reward_earned`는 SDK 이벤트일 뿐
지급 완료가 아니므로 수익화 완료 전환은 반드시 `server_granted`와 서버의
`ticket.ad.granted`를 함께 확인한다.

광고가 일시적으로 `unavailable`이 되면 자격이 남아 있는 같은 광고 기회에서만
1.5초 뒤 한 번 재로드한다. 컨트롤러의 1회 플래그와 훅의
`userId:dayId:adOpportunityIndex` 기록을 함께 사용하므로 React 재렌더나
컨트롤러 재생성이 발생해도 같은 기회의 추가 `unavailable` 재시도는 생성되지
않는다. 따라서 한
`adOpportunityIndex`에 `load_started`가 최대 두 번 나타날 수 있다. 재로드
대기와 로딩 중에도 독립적인 공유 보상 진입점은 계속 제공한다.

핵심 비율은 광고 선택률 `cta_clicked / gate_reached`, 노출 성공률
`impression / show_requested`, SDK 완주율 `reward_earned / impression`, 서버
지급률 `server_granted / reward_earned`다. 각 비율은 같은
`adOpportunityIndex` 안에서 계산한다. 일별 표본이 작으면 사용자 수와 이벤트
수를 혼용하지 말고 첫 번째·두 번째 광고 기회를 따로 본다.

### 3+2 전환 효과 판정

표본이 작은 초기 서비스에서는 동시 A/B보다 전환 전후 추세 비교가 현실적이다.
전환일과 불완전한 일자는 제외하고, 최소 7개의 완전한 KST 일자를 전환 전·후에
각각 확보해 같은 요일 구성을 비교한다.

| 관점 | 함께 볼 지표 |
| --- | --- |
| 광고 퍼널 | `gate_reached → impression → server_granted` 단계별 전환과 첫째·둘째 기회 차이 |
| 보상 밀도 | 광고 지급 티켓 수 / DAU, 광고 수익 / DAU |
| 게임 활성 | 랭킹 판수 / player-day, 랭킹 참여 player-day |
| 사용자 품질 | 재방문율, `client_error`, `load_failed`, `show_failed`, 서버 claim 오류율 |

광고 수익이 늘어도 랭킹 판수·재방문이 악화되거나 오류가 증가하면 성공으로
판정하지 않는다. 반대로 수익 변동만으로 실패를 단정하지 말고 퍼널 도달률과
게임 활성 변화가 같은 방향인지 함께 확인한다.

## 저장과 개인정보

일별 카운터와 HyperLogLog는 환경별 prefix 아래 400일 보존한다.

```text
timing:<environment>:analytics:v1:{YYYYMMDD}:counters
timing:<environment>:analytics:v1:{YYYYMMDD}:active-users
timing:<environment>:analytics:v1:{YYYYMMDD}:round-users
timing:<environment>:analytics:v1:{YYYYMMDD}:stage-reached:<stageId>
```

사용자 ID는 queue에 들어가기 전에 날짜를 domain으로 포함한 SHA-256
digest로 변환해 날짜 사이에 동일한 집계 식별자를 재사용하지 않는다.
digest는 Redis에서 멤버를 열람할 수 없는 HyperLogLog에만 입력한다. 다만 Redis
AOF·백업에는 보존 주기 동안 해당 가명 digest가 포함될 수 있으므로 운영
백업에도 같은 접근 통제와 폐기 정책을 적용한다. 일별 counter에는 사용자
ID, 세션 ID, 라운드 ID, 공유 영수증을 넣지 않는다.

이 설계는 밸런스와 전환 흐름을 보는 데 필요한 집계를 제공하지만, 개별
라운드 원본이나 사용자 목록을 남기지 않는다. 따라서 정확한 D1/D7 cohort,
개별 사용자의 티켓 출처 추적, 사후 라운드 재생은 지원하지 않는다. 이런
기능이 필요해지면 개인정보 보유 기간과 접근 통제를 먼저 정한 뒤 별도
원장으로 도입한다.

## 운영 해석 원칙

- 한 명의 최고 기록만 남는 기존 일일 leaderboard와 전체 판수를 혼동하지 않는다.
- `started - completed`는 날짜가 끝난 뒤 이탈 근사치로 본다. 진행 중 라운드가
  있는 실시간 시점에는 일시적으로 크게 보일 수 있다.
- 데일리 이메일의 완료율은 `completed / started`, 클리어율은
  `clear / enriched`, 3성률은 `stars.3 / enriched`다. `completed`와
  `enriched`의 차이는 게임 이탈이 아니라 후처리 실패·취소를 뜻한다. 개별
  저장소 장애는 후처리 안에서 완화될 수 있으므로 `leaderboard.recorded` 등
  세부 성공 카운터도 함께 본다.
- 작은 표본의 후반 스테이지 클리어율로 즉시 난이도를 변경하지 않는다.
- 정상 라운드를 `Information` 로그로 한 줄씩 남기지 않는다. 장애·부정 요청은
  구조화 로그로, 게임 행동은 이 저카디널리티 집계로 확인한다.
- queue 포화, Redis 기록 실패, 종료 시 미처리 이벤트는 throttled
  `Warning` 로그와 `timing.analytics.*` 런타임 계측으로 확인한다.

## 데일리 이메일 리포트

운영 AWS에는 게임 서버와 분리된 `timing-daily-report.service`와
`timing-daily-report.timer`를 설치한다. 기본 발송 대상은 전날 KST 데이터이며
09:05, 09:20, 10:05, 12:05 KST에 실행한다. 첫 성공 이후에는 일자별
delivery marker가 후속 실행을 차단한다. SMTP 전송 시작 후 응답이 불명확해진
경우에는 상태를 `unknown`으로 남기고 자동 재발송하지 않는다.

메일에는 다음 항목을 넣는다.

- DAU와 실제 플레이 고유 사용자 추정치, 플레이 전환율
- 스토리·랭킹전 시작/완료 판수와 완료율
- 일일 랭킹에 유효 기록이 남은 고유 인원과 최고 오차
- 실제로 지급된 공유 티켓과 광고 티켓 장수
- 월드별 스테이지의 당일 활성 도달 인원, 시작 판수, 완료율, 클리어율, 3성률

`stage-reached`는 “그날 새로 도달한 인원”이나 “전체 가입자의 누적 인원”이
아니다. 해당 날짜에 정상 bootstrap을 받아 playerState를 조회한 사용자 중
그 단계까지 잠금 해제한 고유 인원의 HLL 추정치다. 반면
`story.stage.<id>.started`와 `clear`는 사람 수가 아니라 판수다.
스테이지 표는 실행 중인 운영 릴리스의 `stages.json`을 매일 읽으므로 월드와
스테이지가 추가되면 별도 리포트 코드 수정 없이 다음 메일부터 자동 반영된다.

analytics schema v2 서버를 하루 중간에 전환한 날짜는 부분 집계다. 서버 전환
후 처음으로 완전히 지나간 KST 날짜부터 스테이지 도달 수치를 KPI로 사용한다.
이전 schema v1 날짜는 DAU·판수는 조회할 수 있지만 도달 인원은 `-`로 표시한다.
집계가 없거나 손상된 경우에는 판수와 티켓을 `0`으로 만들지 않고 모두 `-`와
`[확인 필요]`로 표시한다.

운영 schema v2 서버는 2026-07-20 08:40 KST에 활성화됐다. 따라서
2026-07-20 데이터와 2026-07-21에 발송되는 메일은 부분 집계로 해석한다.
첫 완전한 KST 날짜는 2026-07-21이며, 해당 전체 지표는 2026-07-22
09:05 KST 메일부터 확인한다.

### 설치와 활성화

SMTP 자격 증명 없이 코드와 unit만 먼저 안전하게 설치한다.

```bash
./scripts/deploy-aws-daily-report.sh \
  --recipient owner@example.com \
  --prepare-only
```

발신 계정이 준비되면 터미널에서 `--enable`을 실행하고 프롬프트에 SMTP
비밀번호를 입력한다. 비밀번호는 화면에 표시되지 않으며 shell history,
명령행 인자, Git 파일에 들어가지 않는다.

```bash
./scripts/deploy-aws-daily-report.sh \
  --recipient owner@example.com \
  --enable
```

운영 timer는 2026-07-20에 활성화됐고, `20260719` 테스트 메일이 SMTP에서
수락된 뒤 `sent` marker가 기록됐다. 같은 날짜의 즉시 재실행은 추가 메일을
보내지 않고 정상 종료해 중복 차단을 확인했다.

서비스는 systemd `LoadCredential`로 다음 root-only 파일만 전달받는다.

```text
/etc/timing/daily-report-credentials/redis-connection
/etc/timing/daily-report-credentials/smtp-password
```

디렉터리는 `0700 root:root`, 각 파일은 `0600 root:root`로 유지한다. 메일
프로세스는 `timing-report` 전용 계정과 strict systemd sandbox에서 실행되며
SMTP 비밀번호와 Redis 연결 문자열은 프로세스 환경이나 journal에 출력하지
않는다.

초기에는 Gmail SMTP를 사용할 수 있다. Google 계정은 2단계 인증과 별도의 앱
비밀번호가 필요하다. 장기 운영은 검증된 발신 identity와 전용 SMTP credential을
사용하는 Amazon SES 같은 트랜잭션 메일 서비스가 적합하다.

### 중복 또는 실패 처리

- `sent`: SMTP가 성공했고 해당 날짜의 자동 실행은 끝났다.
- `sending` 또는 `unknown`: SMTP가 메일을 받았을 가능성이 있으므로 자동으로
  재시도하지 않는다. 발신함과 수신함을 확인한 뒤에만 `--force`를 수동 사용한다.
- 연결 또는 인증 단계에서 실패하면 delivery marker를 만들지 않아 다음 timer가
  재시도할 수 있다.
- 메일에는 일자별 고정 `Message-ID`를 넣어 같은 보고서를 식별할 수 있게 한다.

로컬 검증은 다음과 같다.

```bash
python3 -m unittest tests/ops/test_timing_daily_report.py
python3 -m py_compile scripts/timing_daily_report.py
bash -n scripts/deploy-aws-daily-report.sh deploy/aws/configure-daily-report.sh
```
