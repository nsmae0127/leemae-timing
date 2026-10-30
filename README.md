# 타이밍 (Timing)

목표 시간에 맞춰 정지 버튼을 누르는 Apps in Toss WebView 기반 타이밍 게임입니다. 스테이지 모드와 데일리 랭킹전을 제공하며, 모든 기록은 서버 시각과 비교해 검증합니다.

현재 운영은 **OCI의 `timing-prod` Docker Compose**입니다. 상시 QA 환경은 폐지했고 앱인토스 테스트를 사용합니다. 서버 업데이트는 [OCI 앱 업데이트 절차](src/server/deploy/oci/application-update.md)를 따릅니다. AWS는 구형 클라이언트 주소를 위한 중계만 유지하며, 과거 AWS 배포 문서·스크립트로 운영 서버를 배포하지 않습니다.

## 구성

- `src/client/`: React, Vite, Apps in Toss Web Framework 클라이언트
- `src/server/`: ASP.NET Core WebSocket 세션 서버와 공유 계약
- `tests/`: 클라이언트, 서버, 프로토콜, 부하 테스트
- [`src/server/deploy/oci/`](src/server/deploy/oci/README.md): 현재 OCI 운영 Compose·백업·업데이트 절차
- `deploy/aws/`: 과거 AWS QA·production 설정과 중계 관련 참고 자료
- `scripts/`: 개발·Apps in Toss 운영 도구 및 폐기된 AWS 배포 도구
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

iPhone용 별도 앱은 [iOS 실행·출시 가이드](docs/guides/development/ios.md)를 참고합니다. `src/client/ios/App/App.xcodeproj`에서 실행하며, Apple 로그인과 iOS 전용 서버·기록을 사용합니다. 앱인토스 이용 기록은 이전하지 않습니다.

## 출시 전 주의사항

Apps in Toss production 인증은 서버 간 mTLS와 실제 Sandbox 로그인 검증이 필수입니다. 현재 OCI 운영 인증서와 설정을 보존하며, 새 배포도 readiness 및 실제 앱 로그인·플레이를 검증합니다. [mTLS 연동 가이드](docs/integrations/apps-in-toss/mtls.md)와 [출시 준비 점검](docs/guides/operations/launch-readiness.md)의 AWS 경로·최초 활성화 설명은 과거 자료이므로 현재 경로는 OCI 운영 문서를 우선합니다.

인증서, 개인 키, 환경 파일, AIT 산출물, 등급분류·저작권·스토어 제출 자료는 Git에 커밋하지 않습니다.
