# 칭호 설계 문서

이 문서는 칭호의 기획 기준, 현재 데이터, 구현 정합성 체크포인트를 정리한다. 실제 클라이언트 표시 데이터의 기준은 `src/client/public/data/titles.json`이며, 서버에서 영구 저장되는 해금/장착 상태는 `AchievementCatalog`와 Redis 업적 저장소를 따른다.

> **밸런스 개정(v2) 핵심**: 칭호를 "매 라운드 피드백"에서 "희귀한 영구 수집 보상"으로 분리한다. 매판 도파민은 등급(PERFECT/GREAT/GOOD)이 담당하고, 칭호는 이정표일 때만 1회 영구 해금한다.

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
| `conditionType` | 해금 조건 타입 | `AbsoluteDiffMs`, `DiffCumulative`, `DiffStreak`, `StageClear`, `Metric`, `SpecialResult` |
| `conditionValue` | 조건 기준값 | `10`, `{ms:50, count:10}` |
| `unlockModel` | 해금 방식 | `Once`(1회 영구) |
| `serverId` | 매핑되는 서버 업적 ID | `humanStopwatch` |
| `badgeColor` | 칭호 배지 대표 색상 | `#5ee7ff` |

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

### Tier (최초 1회 해금)

| ID | 칭호 | 조건 | 희귀도 | 색상 | 비고 |
| --- | --- | --- | --- | --- | --- |
| `ach-miracle` | 0.001초의 기적 | 오차 1ms 이하 최초 1회 | 전설 | `#c084fc` | 서버 `miracle001`과 매핑(최상위 신설) |
| `ach-perf` | 신의 경지 | 오차 10ms 이하 최초 1회 | 영웅 | `#5ee7ff` | 서버 `humanStopwatch`와 매핑 |
| `ach-gold` | 황금빛 조율자 | 오차 50ms 이하 최초 1회 | 희귀 | `#ffd166` | 서버 `nearMiss`와 매핑 |
| `ach-silver` | 은빛 초침 | 오차 100ms 이하 최초 1회 | 일반 | `#e2e8f0` | 서버 `silverTier` 신설·매핑 |

> 제거: `ach-bronze`(250ms) / `ach-iron`(500ms) / `ach-wooden`(750ms)는 칭호에서 강등. 해당 정확도는 결과 화면 등급 피드백으로만 표현한다.

### Mastery (누적·연속) — 신규, 장기 목표

| ID | 칭호 | 조건 | 희귀도 | 색상 | 비고 |
| --- | --- | --- | --- | --- | --- |
| `ach-precision` | 정밀의 달인 | 오차 50ms 이하 누적 10회 | 희귀 | `#38bdf8` | 서버 `precisionMaster` 신설(Redis 카운터) |
| `ach-steady` | 흔들림 없는 손 | 오차 100ms 이하 5연속 | 영웅 | `#f472b6` | 서버 `steadyStreak` 신설(연속 기록) |
| `ach-avatar` | 초시계의 화신 | 오차 10ms 이하 누적 5회 | 전설 | `#fcd34d` | 2차 확장(Metric 카운터) |

### Achievement (관문)

| ID | 칭호 | 조건 | 희귀도 | 색상 | 비고 |
| --- | --- | --- | --- | --- | --- |
| `ach-firststep` | 첫 발걸음 | 첫 라운드 완료 | 온보딩 | `#ec4899` | 서버 `firstRound`와 매핑 |
| `ach-timetraveler` | 시간 여행자 | 누적 10회 도전 | 일반 | `#34d399` | 서버 `tenRounds`와 매핑(구 `ach-perfect-run` 의미 통일) |
| `ach-metronome` | 인간 메트로놈 | 첫 보스(105) 스테이지 클리어 | 일반 | `#a855f7` | 서버 `metronome100` 신설 |
| `ach-darkness` | 어둠의 지배자 | 110 스테이지 클리어 | 희귀 | `#ff4d6d` | 2차 확장(스테이지 업적) |
| `ach-ghost` | 유령 박자 | 120 스테이지 클리어 | 영웅 | `#60a5fa` | 2차 확장(스테이지 업적) |
| `ach-grandmaster` | 시간의 지배자 | 130 스테이지 클리어(최종) | 전설 | `#ec4899` | 2차 확장(스테이지 업적) |

> 통합·제거: `ach-glitch`(130) / `ach-unyielding`(115) / `ach-tempo`(112)는 위 4단계 관문으로 통합. 촘촘한 게이트를 100·110·120·130으로 정리한다.

### Meme (1회 한정, 특수 상황)

| ID | 칭호 | 조건 | 희귀도 | 색상 | 비고 |
| --- | --- | --- | --- | --- | --- |
| `ach-pigeon` | 비둘기 타이머 | 오차 1000ms 이상 누적 10회 | 밈 | `#8b5cf6` | 서버 `pigeon`과 매핑(단발→누적으로 "웃긴 목표"화) |
| `ach-lucky` | 럭키 세븐 | 결과가 정확히 x.777초 | 밈(희귀) | `#fbbf24` | 특수 판정 신설 |

> 제거: `ach-turtle`(2000ms 늦음) / `ach-quick`(1000ms 빠름) / `ach-lag`(3000ms, 오판정) 통합·제거. 초보가 흔히 겪는 단발 실패로는 칭호를 주지 않는다.
> 보류: `ach-toss`(공유 티켓) / `ach-toss-rich`(티켓 50개)는 운영 공유 검증 연동 전까지 숨김.

## 현재 서버 업적 카탈로그 (소프트런칭 8개)

| 서버 ID | 서버 칭호 | 조건 | 클라이언트 매핑 | 희귀도 |
| --- | --- | --- | --- | --- |
| `firstRound` | 첫 발걸음 | 첫 라운드 완료 | `ach-firststep` | 온보딩 |
| `tenRounds` | 시간 여행자 | 누적 10회 도전 | `ach-timetraveler` | 일반 |
| `silverTier` | 은빛 초침 | 오차 100ms 이하 최초 | `ach-silver` | 일반 |
| `nearMiss` | 황금빛 조율자 | 오차 50ms 이하 최초 | `ach-gold` | 희귀 |
| `humanStopwatch` | 신의 경지 | 오차 10ms 이하 최초 | `ach-perf` | 영웅 |
| `miracle001` | 0.001초의 기적 | 오차 1ms 이하 최초 | `ach-miracle` | 전설 |
| `precisionMaster` | 정밀의 달인 | 오차 50ms 이하 누적 10회 | `ach-precision` | 희귀 |
| `metronome100` | 인간 메트로놈 | 첫 보스(105) 스테이지 클리어 | `ach-metronome` | 일반 |

## 정합성 이슈 (해결 반영)

- **클라/서버 ID 매핑**: 모든 장착 가능 칭호에 `serverId`를 명시(`localTitleToServerAchievement` 1:1 확장). 장착 저장은 서버 ID 기준.
- **단일 저장소**: 칭호 해금 상태의 단일 원본을 서버 Redis 업적 저장소로 확정. `localStorage`는 캐시로만 사용.
- **`ach-perfect-run` 의미 통일**: 설명/값/서버 매핑이 제각각이던 문제를 "누적 10회 도전 = `시간 여행자`(`ach-timetraveler`/`tenRounds`)"로 확정하고 `ach-perfect-run`은 폐기.
- **`ach-lag` 오판정**: `scoreMs <= 3000` 형태로 의도와 반대로 매칭되던 문제 → 칭호 제거로 해소.
- **무근거 칭호**: `ach-lucky`는 특수 판정 신설로 살리고, `ach-toss`/`ach-toss-rich`는 공유 검증 전까지 숨김.
- **티어 강등 칭호**: `ach-silver`는 서버 `silverTier`로 매핑 추가. `ach-bronze/iron/wooden`은 칭호 제거(등급 피드백으로 대체).

## 밸런싱 원칙

- 매 라운드 도파민은 **등급**, 영구 자랑거리는 **칭호**로 분리한다.
- 1ms 이하는 전설, 10ms 이하는 영웅, 50ms 이하는 희귀, 100ms 이하는 일반 보상으로 둔다.
- 250ms 초과 구간은 칭호로 보상하지 않는다(초반 이탈 방지는 온보딩 칭호 1개 + 등급 연출로 처리).
- 정밀도 칭호는 **최초 1회**로, 숙련 칭호는 **누적·연속**으로 줘서 장기 목표를 만든다.
- 관문 칭호는 100·110·120·130으로 간격을 넓혀 도달 목표를 또렷하게 한다.
- 실패형/밈 칭호는 플레이어를 조롱하지 않고, 드물고 웃긴 순간에만 수집 욕구가 생기는 문장으로 유지한다.
- 의도한 페이싱: 첫 플레이 1개 → 첫 주 2~3개 → 이후 누적/연속/고스테이지로 간격 확대 → 엔드게임 전설.

## 다음 작업 체크리스트

- `AchievementCatalog`에 신설 서버 정의(`silverTier`, `miracle001`, `precisionMaster`, `metronome100`)를 추가한다.
- `localTitleToServerAchievement` 매핑을 전체 장착 가능 칭호로 확장한다.
- 정밀도 누적/연속 카운터(`precisionMaster`, `steadyStreak`, `ach-avatar`)를 Redis Metric으로 구현한다.
- `ach-bronze/iron/wooden`을 칭호에서 제거하고, 해당 구간을 결과 화면 등급 연출로 이관한다.
- `ach-lag`, `ach-turtle`, `ach-quick`를 제거하고, `ach-lucky` 특수 판정(x.777)을 구현한다.
- 공유 보상 검증 콜백 전까지 `ach-toss`, `ach-toss-rich`를 숨긴다.
- 칭호 해금 상태의 단일 저장소를 서버 Redis로 확정하고 `titles.json`을 v2 표 기준으로 교체한다.
- 2차 확장 시 `titles.json`과 서버 `AchievementCatalog`를 단일 공용 데이터 소스로 통합한다.
