# 칭호 설계 문서

이 문서는 칭호의 기획 기준, 현재 데이터, 구현 정합성 체크포인트를 정리한다. 실제 클라이언트 표시 데이터의 기준은 `src/client/public/data/titles.json`이며, 서버에서 영구 저장되는 해금/장착 상태는 `AchievementCatalog`와 Redis 업적 저장소를 따른다. Postgres 사용 시 같은 칭호 데이터가 `title_definitions`, `achievement_definitions`에 버전드 콘텐츠로 시드된다.

> **밸런스 개정(v4) 핵심**: 월드 4 진입·중간 보스·완주·별 3개 완주 칭호를 더해 총 34개로 확장한다. 기존 `grandmaster130`은 그대로 보존하고, 새 엔드게임 목표는 별도의 영구 ID로 추가한다.

## 목표

- 매 라운드 즉시 보상은 **등급 라벨**이 담당하고, 칭호는 **목표형 수집 보상**으로 분리한다.
- 정밀 플레이어에게는 상위 티어/숙련 칭호를, 라이트 유저에게는 온보딩/밈 칭호를 제공한다.
- 칭호 해금에 "목표의식"이 생기도록, 단발 운이 아니라 **최초 달성·누적·연속** 조건을 사용한다.
- 장착 가능한 칭호는 랭킹 전광판에서 플레이어 개성을 보여주는 보조 보상으로 사용한다.
- 칭호 조건은 클라이언트 표시 조건과 서버 영구 저장 조건이 같은 의미를 갖도록 유지한다.

## 데이터 모델

| 필드 | 의미 | 예시 |
| --- | --- | --- |
| `titleId` | 클라이언트 칭호 ID | `ach-perf` |
| `titleName` | 화면에 표시되는 칭호명 | `신의 경지` |
| `category` | 칭호 분류 | `Tier`, `Mastery`, `Achievement`, `Meme` |
| `rarity` | 희귀도 등급 | `전설`, `영웅`, `희귀`, `일반`, `밈`, `온보딩` |
| `description` | 카드/컬렉션 설명 | `오차범위 10ms 이하...` |
| `conditionType` | 해금 조건 타입 | `AbsoluteDiffMs`, `DiffCumulative`, `DiffStreak`, `StageClear`, `StageStars`, `Metric`, `SpecialResult` |
| `conditionValue` | 조건 기준값 | `10`, `{ms:50, count:10}` |
| `unlockModel` | 해금 방식 | `Once`(1회 영구) |
| `serverId` | 매핑되는 서버 업적 ID | `humanStopwatch` |
| `badgeColor` | 칭호 배지 대표 색상 | `#5ee7ff` |
| `isNew` | 신규 콘텐츠 주기 동안 도감에 `NEW` 표시 | `true` |

## 분류 기준

| 분류 | 역할 | 해금 빈도 | 우선순위 |
| --- | --- | --- | --- |
| `Tier` | 정확도 실력 보상(최초 1회) | 정밀 달성 시 1회 | 가장 높음 |
| `Mastery` | 정밀도 누적·연속 숙련 보상 | 장기 목표 | 높음 |
| `Achievement` | 특정 관문/누적 행동 보상 | 스테이지/누적 기반 | 중간 |
| `Meme` | 실패 경험과 특수 상황 보상 | 드문 재미 보상 | 낮음 |

- 모든 칭호는 `unlockModel = Once`로, 한 번 해금하면 다시 발동하지 않는다.
- 결과 화면에서 여러 칭호가 동시에 매칭되면 `Tier` > `Mastery` > `Achievement` > `Meme` 순으로 우선 노출한다.
- 같은 `Tier` 안에서는 더 작은 오차 조건이 더 높은 가치다.
- **250ms 초과 구간은 칭호로 보상하지 않고, 결과 화면의 등급(GOOD 등) 연출로만 표현한다.**

## 현재 칭호 목록

| 클라이언트 ID | 서버 ID | 칭호 | 분류 | 희귀도 | 조건 |
| --- | --- | --- | --- | --- | --- |
| `ach-perfect` | `perfectZero` | 무오차의 순간 | Tier | 전설 | 오차 0.5ms 이하 최초 달성 |
| `ach-miracle` | `miracle001` | 0.001초의 기적 | Tier | 전설 | 오차 1ms 이하 최초 달성 |
| `ach-perf` | `humanStopwatch` | 신의 경지 | Tier | 영웅 | 오차 10ms 이하 최초 달성 |
| `ach-gold` | `nearMiss` | 황금빛 조율자 | Tier | 희귀 | 오차 50ms 이하 최초 달성 |
| `ach-silver` | `silverTier` | 은빛 초침 | Tier | 일반 | 오차 100ms 이하 최초 달성 |
| `ach-precision-rookie` | `precisionApprentice` | 정밀 입문자 | Mastery | 일반 | 오차 100ms 이하 누적 10회 |
| `ach-precision` | `precisionMaster` | 정밀의 달인 | Mastery | 희귀 | 오차 50ms 이하 누적 10회 |
| `ach-avatar` | `stopwatchAvatar` | 초시계의 화신 | Mastery | 전설 | 오차 10ms 이하 누적 5회 |
| `ach-steady` | `steadyStreak` | 흔들림 없는 손 | Mastery | 영웅 | 오차 100ms 이하 5연속 |
| `ach-golden-streak` | `goldenStreak` | 금빛 연속 박자 | Mastery | 영웅 | 오차 50ms 이하 3연속 |
| `ach-blind-master` | `blindMaster` | 암전의 감각 | Mastery | 영웅 | 블라인드 기믹에서 오차 50ms 이하 누적 3회 |
| `ach-star-collector` | `starCollector` | 별 수집가 | Mastery | 전설 | 스테이지 별 3개 클리어 10회 |
| `ach-rift-perfect` | `riftPerfect140` | 초월의 조율자 | Mastery | 전설 | 140 스테이지 별 3개 클리어 |
| `ach-ranking-ace` | `rankingAce` | 랭킹전 에이스 | Mastery | 희귀 | 랭킹전 오차 50ms 이하 누적 3회 |
| `ach-firststep` | `firstRound` | 첫 발걸음 | Achievement | 온보딩 | 첫 라운드 완료 |
| `ach-timetraveler` | `tenRounds` | 시간 여행자 | Achievement | 일반 | 누적 10회 도전 |
| `ach-fifty` | `fiftyRounds` | 초침 수련자 | Achievement | 일반 | 누적 50회 도전 |
| `ach-hundred` | `hundredRounds` | 시간 탐구자 | Achievement | 희귀 | 누적 100회 도전 |
| `ach-metronome` | `metronome100` | 인간 메트로놈 | Achievement | 일반 | 첫 보스 스테이지 클리어 |
| `ach-darkness` | `darkness110` | 어둠의 지배자 | Achievement | 희귀 | 110 스테이지 클리어 |
| `ach-ghost` | `ghost120` | 유령 박자 | Achievement | 영웅 | 120 스테이지 클리어 |
| `ach-grandmaster` | `grandmaster130` | 시간의 지배자 | Achievement | 전설 | 130 스테이지 클리어 |
| `ach-rift-witness` | `riftWitness131` | 균열의 목격자 | Achievement | 일반 | 131 스테이지 클리어 |
| `ach-frozen-world` | `frozenWorld135` | 멈춘 세계의 생존자 | Achievement | 희귀 | 135 스테이지 클리어 |
| `ach-rift-master` | `riftMaster140` | 시공의 지배자 | Achievement | 전설 | 140 스테이지 클리어 |
| `ach-story-runner` | `storyRunner` | 스테이지 러너 | Achievement | 일반 | 스토리 스테이지 10개 클리어 |
| `ach-blind-starter` | `blindStarter` | 블라인드 입문자 | Achievement | 일반 | 블라인드 기믹에서 오차 100ms 이하 |
| `ach-shake` | `shakeMaster` | 흔들림 파훼자 | Achievement | 희귀 | 흔들림 기믹에서 오차 80ms 이하 |
| `ach-glitch` | `glitchReader` | 글리치 해독가 | Achievement | 희귀 | 글리치 기믹에서 오차 80ms 이하 |
| `ach-ghost-conductor` | `ghostConductor` | 잔상의 지휘자 | Achievement | 희귀 | 잔상 기믹에서 오차 80ms 이하 |
| `ach-pulse` | `pulseKeeper` | 맥동 조율사 | Achievement | 희귀 | 맥동 기믹에서 오차 80ms 이하 |
| `ach-complex` | `complexBreaker` | 복합 기믹 브레이커 | Achievement | 영웅 | 복합 글리치 기믹에서 오차 100ms 이하 |
| `ach-pigeon` | `pigeon` | 삐끗한 타이머 | Meme | 밈 | 오차 1000ms 이상 누적 10회 |
| `ach-lucky` | `lucky777` | 럭키 세븐 | Meme | 밈(희귀) | 결과 시간이 정확히 x.777초 |

## 구현 정합성

- **클라/서버 ID 매핑**: 모든 장착 가능 칭호에 `serverId`를 명시한다. 장착 저장은 서버 ID 기준이다.
- **해금 원본**: 칭호 해금 상태의 활성 원본은 서버 Redis 업적 저장소다. `localStorage`는 표시 캐시와 개발 fallback에만 사용한다.
- **표시 원본**: 클라이언트 카드/컬렉션 UI는 `titles.json`을 읽고, 서버는 `AchievementCatalog`로 해금 조건을 판정한다.
- **신규 표시**: `isNew: true`인 칭호는 잠금 여부와 관계없이 도감에 `NEW`를 표시한다. 다음 콘텐츠 주기에는 이전 칭호의 플래그를 제거한다.
- **DB 미러**: Postgres 사용 시 `PostgresContentSeeder`가 `titles.json`을 `title_definitions`와 `achievement_definitions`에 복제한다. 현재 해금 판정은 DB 테이블이 아니라 서버 카탈로그 코드가 담당한다.
- **공유 보상 칭호**: 공유 관련 칭호는 현재 카탈로그에 넣지 않는다. 공유 티켓 보상은 플레이 횟수 보조 기능이며, 칭호 해금 조건으로 사용하지 않는다.

## 밸런싱 원칙

- 매 라운드 도파민은 **등급**, 영구 자랑거리는 **칭호**로 분리한다.
- 1ms 이하는 전설, 10ms 이하는 영웅, 50ms 이하는 희귀, 100ms 이하는 일반 보상으로 둔다.
- 250ms 초과 구간은 칭호로 보상하지 않는다(초반 이탈 방지는 온보딩 칭호 1개 + 등급 연출로 처리).
- 정밀도 칭호는 **최초 1회**로, 숙련 칭호는 **누적·연속**으로 줘서 장기 목표를 만든다.
- 기존 105·110·120·130 관문 칭호는 보존하고, 월드 4에는 131 진입·135 중간 보스·140 완주 목표를 둔다.
- 140 완주와 140 별 3개 완주를 분리해 진행형 보상과 엔드게임 숙련 보상을 모두 제공한다.
- 실패형/밈 칭호는 플레이어를 조롱하지 않고, 드물고 웃긴 순간에만 수집 욕구가 생기는 문장으로 유지한다.
- 의도한 페이싱: 첫 플레이 1개 → 첫 주 2~3개 → 이후 누적/연속/고스테이지로 간격 확대 → 엔드게임 전설.

## 운영 QA 체크리스트

- 새 라운드 결과에서 `newAchievements`가 서버 ID로 내려오고, 클라이언트가 해당 `serverId`를 가진 칭호 카드를 보여주는지 확인한다.
- 칭호 도감에서 긴 조건 문구가 카드 영역을 벗어나지 않는지 모바일 화면으로 확인한다.
- 장착한 칭호가 홈/랭킹 전광판의 사용자 표시와 일치하는지 확인한다.
- `titles.json`, `AchievementCatalog`, `localTitleToServerAchievement`의 ID가 1:1로 유지되는지 변경 시마다 확인한다.
- Postgres 콘텐츠 미러를 사용하는 환경에서는 서버 재시작 후 `title_definitions` row 수가 활성 칭호 수와 일치하는지 확인한다.
