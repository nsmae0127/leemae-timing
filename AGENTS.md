# AGENTS.md

## 1. Project Overview
* **Project Name:** 타이밍 (Timing)
* **Target Platform:** 앱인토스 (Apps in Toss) Mini-App Ecosystem
* **Core Gameplay:** 오직 내부 감각만으로 목표 초(예: 정확히 10.000초)를 맞추는 초정밀 캐주얼 타이밍 게임. 단계별 방해 기믹을 파훼하는 싱글 플레이 **[스테이지]** 모드와 매일 조건이 무작위로 바뀌는 실시간 전광판 경쟁형 **[데일리 랭킹전]** 모드로 이원화하여 운영한다.
* **Architecture Style:** 웹뷰(Webview) 클라이언트와 고성능 실시간 세션 서버 간의 분산 아키텍처.

---

## 2. Project Structure & Layout
AI 에이전트는 새로운 코드를 도입하거나 수정할 때 반드시 다음 최상위 디렉토리 구조를 준수해야 한다.
* `src/client/` : React 기반 프론트엔드 소스 코드 (Vite, Tailwind CSS 빌드 환경)
  * `src/client/public/data/stages.json` : 가변적 스테이지 밸런스 데이터 파일
* `src/server/` : Python (FastAPI) 또는 .NET Core 기반의 백엔드 세션 서버 소스 코드
* `tests/` : 자동화된 단위/통합 테스트 스위트 (`src/` 구조 미러링)
* `docs/` : 디자인 시스템 명세, 웹소켓 프로토콜 규격 및 인프라 구축 가이드

---

## 3. Technology Stack & Constraints

### Client (Webview)
* **Framework & Bundler:** React, Vite, Tailwind CSS
* **Animation & Visuals:** Framer Motion (물리 기반 쫀득한 인터랙션), Canvas API / Canvas-Confetti (초경량 고성능 파티클 연출)
* **Native SDK:** Apps in Toss Web Bridge SDK (유저 인증, 카카오톡/토스 공유하기, 재화 연동 인터페이스)
* **Network Protocol:** WebSocket (영구 연결 상태에서의 양방향 패킷 통신)

### Server (Session & Matchmaking)
* **Language/Runtime:** Python (FastAPI 비동기 루프) OR C# (.NET Core 비동기 고성능 Sockets)
* **Conventions:** Strict asynchronous I/O, 완전한 크로스 플랫폼(POSIX 표준) 준수 (Linux/Docker 배포 환경 보장).
* **Database/Cache:** Redis (Sorted Sets 구조를 활용하여 소수점 3자리 밀리초 정밀도 리더보드 및 티켓 라이프사이클 관리).

### Infrastructure Exclusions
* **CRITICAL:** 로컬 LLM 인프라 셋업, CLI 코드 리뷰 도구 설정 등 게임 본연의 로직과 무관한 코드는 본 레포지토리에 절대 포함하지 않는다. 핵심 게임 세션, 어뷰징 검증, 웹뷰 브릿지 연동에 집중한다.

---

## 4. UI/UX 작업 지침 (OpenDesign MCP)
* **CRITICAL:** 에이전트가 프론트엔드 컴포넌트의 레이아웃, 컬러 시스템, 토스 가이드라인 라이크(TDS) 스타일링 및 그래픽 요소를 편집/생성할 때는 반드시 **OpenDesign MCP (Model Context Protocol)**를 연동하여 작업해야 한다.
* 디자인 에셋 추출, Figma 컴포넌트 토큰 대조, 반응형 레이아웃 오차 검증 시 OpenDesign MCP의 컨텍스트 분석을 활용해 시각적 완성도와 손맛 피드백의 디테일을 유지한다.

---

## 5. Core Architectural Rules (MUST / MUST NOT)

### General & Network Rules
* **MUST NOT** 서버 코드베이스에 특정 OS에 종속적인 API(예: Windows 전용 Win32 Overlapped I/O)를 사용하지 않는다.
* **MUST** 클라이언트(JSON `camelCase`)와 백엔드 간의 데이터 교환 규격(DTO) 데이터 모델이 완벽하게 대칭되도록 설계한다.

### Timing Mechanics & Anti-Cheat
* **MUST** 클라이언트가 조작된 타이밍 데이터를 변조하여 송신하는 핵(Hack)을 방어하기 위해, 서버가 웹소켓 세션 내부에 최초 시작 타임스탬프를 락(Lock) 구조로 보관하고, 정지 패킷 수신 시점의 서버 틱(Tick)과 클라이언트 결과값을 대조하는 엄격한 서버 사이드 유효성 검증을 수행해야 한다.
* **MUST** 고밀도 동시 접속 트래픽 상황에서도 밀리초 단위($\pm0.001$초) 판정 정밀도를 유지하기 위해, 하드웨어 레벨의 고해상도 타이머 인프라(`performance.now()` / `Stopwatch`)를 사용하고 경합 구간은 원자적 연산(Atomic) 혹은 스레드 안전 락 구조로 제어한다.

---

## 6. [스테이지] 모드 설계 및 가전 규칙
* 에이전트는 구체적인 스테이지 수치 데이터(시간, 판정 범위 등)를 본 파일에 직접 기재하지 않는다. 모든 가변적 밸런싱 데이터는 `src/client/public/data/stages.json`에서 참조하고 관리한다.
* **롤러코스터형 난이도 구조 준수:** 각 월드의 보스 레벨(5레벨, 10레벨 등)을 통과한 직후 단계(11레벨, 21레벨)는 난이도를 대폭 낮춘 보너스 성격의 맵으로 설계하여 피로도를 관리한다.
* **다중 별 보상 규칙:** 오차 범위에 따라 별 1개~3개 데이터를 바인딩하여 유저의 반복 도전 가치를 보장한다.

---

## 7. 코어 루프 및 상태 머신 (State Machine)
클라이언트 UI는 아래의 6가지 상태(`gameState`) 변화를 엄격히 따르며, 상태 간 전이는 백엔드 웹소켓 패킷 수신 및 유저 인터랙션과 동기화되어야 한다.

1. **`READY`:** 게임 시작 대기 상태. [게임 시작하기] 버튼 노출.
2. **`STARTING`:** 시작 버튼 터치 후 백엔드에 `C2S_GameStart` 패킷을 전송하고 승인 응답을 대기하는 로딩 상태. 버튼 비활성화.
3. **`PLAYING`:** 서버로부터 `S2C_GameStarted` 패킷을 받아 타이머가 구동되는 상태. 하단에 거대한 [정지] 버튼 노출. `stages.json` 사양에 도달 시 타이머 텍스트를 `? . ? ? ?`로 교란하는 블라인드 기믹 활성화.
4. **`CALCULATING`:** 유저가 [정지] 버튼을 터치하여 `C2S_GameStop` 패킷을 서버로 송신하고 대기하는 상태. "기록 판독 중..." 애니메이션 출력.
5. **`RESULT`:** 서버로부터 판정 결과(`S2C_GameResult`)를 수신하여 최종 오차($ms$), 획득 티어/칭호, 주간 랭킹 변동 폭을 연출하는 상태.
6. **`RANKING`:** 전체/일일 리더보드 전광판을 스크롤하여 확인하는 상태.

---

## 8. 웹소켓 패킷 규격 (Data Contract)
모든 페이로드의 타임스탬프 및 소요 시간 값은 64비트 정수형 Unix Milliseconds 단위를 사용한다.

### Inbound (Client ➔ Server)
```json
{ "type": "C2S_GameStart", "payload": {} }
{ "type": "C2S_GameStop", "payload": { "clientResultMs": 10042 } }