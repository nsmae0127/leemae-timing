# 게임 지표 조회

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
| `ticket.star_milestone.granted` | 별 마일스톤 티켓 지급 수 |
| `leaderboard.recorded` | 랭킹에 정상 기록된 결과 수 |
| `daily_leaderboard_participants` | 기존 일일 랭킹의 고유 기록 보유자 수 |
| `point_award_*` | PostgreSQL의 해당 날짜 랭킹 포인트 정산 결과 |

점수 bucket은 서로 겹치지 않는다.

- `le_10`
- `gt_10_le_50`
- `gt_50_le_100`
- `gt_100_le_250`
- `gt_250_le_500`
- `gt_500_le_1000`
- `gt_1000`

## 저장과 개인정보

일별 카운터와 HyperLogLog는 환경별 prefix 아래 400일 보존한다.

```text
timing:<environment>:analytics:v1:{YYYYMMDD}:counters
timing:<environment>:analytics:v1:{YYYYMMDD}:active-users
timing:<environment>:analytics:v1:{YYYYMMDD}:round-users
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
- 클리어율과 별 분포의 분모는 `story.stage.<id>.enriched`를 사용한다. 이 값과
  `completed`의 차이는 게임 이탈이 아니라 후처리 실패·취소를 뜻한다. 개별
  저장소 장애는 후처리 안에서 완화될 수 있으므로 `leaderboard.recorded` 등
  세부 성공 카운터도 함께 본다.
- 작은 표본의 후반 스테이지 클리어율로 즉시 난이도를 변경하지 않는다.
- 정상 라운드를 `Information` 로그로 한 줄씩 남기지 않는다. 장애·부정 요청은
  구조화 로그로, 게임 행동은 이 저카디널리티 집계로 확인한다.
- queue 포화, Redis 기록 실패, 종료 시 미처리 이벤트는 throttled
  `Warning` 로그와 `timing.analytics.*` 런타임 계측으로 확인한다.
