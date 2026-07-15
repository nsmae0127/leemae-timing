# 타이밍 (Timing)

목표 시간에 맞춰 정지 버튼을 누르는 Apps in Toss WebView 기반 타이밍 게임입니다. 스테이지 모드와 데일리 랭킹전을 제공하며, 모든 기록은 서버 시각과 비교해 검증합니다.

## 구성

- `src/client/`: React, Vite, Apps in Toss Web Framework 클라이언트
- `src/server/`: ASP.NET Core WebSocket 세션 서버와 공유 계약
- `tests/`: 클라이언트, 서버, 프로토콜, 부하 테스트
- `deploy/aws/`: 현재 AWS QA·production 운영 설정
- `scripts/`: AWS 배포와 Apps in Toss mTLS 운영 도구
- [`docs/`](docs/README.md): 아키텍처, 게임 디자인, 개발·운영 가이드

## 개발 검증

```bash
dotnet test Timing.sln
npm --prefix src/client ci
npm --prefix src/client run typecheck
npm --prefix src/client test
npm --prefix src/client run build
```

로컬 서버와 WebView 실행 방법은 [개발 가이드](docs/guides/development/README.md)를 참고합니다.

## 출시 전 주의사항

Apps in Toss production 인증은 서버 간 mTLS와 실제 Sandbox 로그인 검증이 필수입니다. 인증서가 발급·설치되기 전에는 production 엔드포인트의 `503` 차단을 해제하지 않습니다. 절차는 [mTLS 연동 가이드](docs/integrations/apps-in-toss/mtls.md)와 [출시 준비 점검](docs/guides/operations/launch-readiness.md)을 따릅니다.

인증서, 개인 키, 환경 파일, AIT 산출물, 등급분류·저작권·스토어 제출 자료는 Git에 커밋하지 않습니다.
