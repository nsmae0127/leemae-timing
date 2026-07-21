# Toss Login mTLS 연동과 운영

이 문서는 타이밍 서버에 실제로 적용된 Apps in Toss 서버 간 인증 절차만 정리합니다. API 주소, 방화벽 IP, 요청 제한은 변경될 수 있으므로 인증서를 설치할 때 [앱인토스 공식 mTLS 가이드](https://developers-apps-in-toss.toss.im/development/integration-process.html)도 함께 확인합니다.

## 현재 통신 흐름

1. WebView가 `appLogin()`으로 일회용 `authorizationCode`와 `referrer`를 받습니다.
2. 클라이언트가 WebSocket 인증 토큰의 `appsInTossLogin` 스킴으로 두 값을 서버에 전달합니다.
3. 서버가 클라이언트 인증서를 사용해 `generate-token`을 호출합니다.
4. 서버가 반환된 Bearer 토큰으로 `login-me`를 호출합니다.
5. Toss가 확인한 숫자형 `userKey`만 내부 사용자 식별자로 변환합니다.

액세스·리프레시 토큰과 mTLS 개인 키는 WebView로 보내거나 데이터베이스에 저장하지 않습니다. 클라이언트가 직접 제시하는 구형 game-user-key 방식은 신뢰할 수 없으므로 지원하지 않습니다.

## 발급 전 상태

앱 검토가 끝나 인증서가 발급되기 전에는 production 서비스와 Caddy 라우트를 활성화하지 않습니다. 현재 production 엔드포인트의 명시적 `503`은 정상적인 출시 전 차단 상태입니다. 게임플레이 검토에는 별도의 QA AIT와 Development 인증 서버만 사용합니다.

## 인증서 발급 후 설치

앱인토스 콘솔에서 선택한 미니앱의 클라이언트 인증서와 암호화되지 않은 PEM 개인 키를 내려받습니다. 두 파일은 Git, 메신저, 일반 문서 폴더에 복사하지 않습니다. 이 프로젝트를 운영하는 신뢰된 로컬 머신에서는 Git에서 명시적으로 제외된 `secrets/` 아래에만 보관합니다.

현재 로컬 운영 자료는 다음처럼 분리합니다.

```text
secrets/
├── infrastructure/aws/timing-aws-ssh.pem
└── apps-in-toss/mtls/
    ├── 20260716/client-cert.pem
    ├── 20260716/client-key.pem
    └── archive/apps-in-toss-mtls-20260716.zip
```

`secrets/`는 저장소의 `.gitignore`로 차단되며, 디렉터리는 소유자 전용, SSH 키는 `0400`, mTLS 개인 자료는 `0600` 권한을 유지합니다. 인증서를 갱신할 때는 새 발급일 디렉터리를 만들고 기존 ZIP은 `archive/`에 보관합니다.

저장소 루트에서 먼저 로컬 형식, 키 일치 여부, client-auth 용도, 유효기간과 실제 mTLS 연결을 검사합니다.

```bash
./scripts/verify-apps-in-toss-mtls.sh \
  --cert "$PWD/secrets/apps-in-toss/mtls/20260716/client-cert.pem" \
  --key "$PWD/secrets/apps-in-toss/mtls/20260716/client-key.pem"
```

검사를 통과하면 AWS에 설치합니다.

```bash
./scripts/install-aws-prod-mtls.sh \
  --cert "$PWD/secrets/apps-in-toss/mtls/20260716/client-cert.pem" \
  --key "$PWD/secrets/apps-in-toss/mtls/20260716/client-key.pem"
```

설치 스크립트는 인증서 지문별 root 소유 디렉터리를 만들고 `/etc/timing/secrets/apps-in-toss/current` 심볼릭 링크를 원자적으로 교체합니다. 초기 설치 시 production 서비스가 정확히 `inactive/disabled`인지 확인하며, 서비스를 시작하거나 Caddy 라우트를 변경하지 않습니다.

production 환경의 필수 설정은 다음과 같습니다.

```text
Authentication__Mode=AppsInTossLogin
Authentication__MtlsCertificatePath=/etc/timing/secrets/apps-in-toss/current/client-cert.pem
Authentication__MtlsPrivateKeyPath=/etc/timing/secrets/apps-in-toss/current/client-key.pem
Authentication__TossApiTimeoutMs=3500
Authentication__TossApiMaximumRequestsPerMinute=2800
```

공식 한도는 미니앱 기준 3,000 QPM이며, 서버는 다른 기능과 운영 여유를 위해 2,800회로 제한합니다.

## 네트워크와 검증

AWS 보안 그룹과 호스트 방화벽에서 `apps-in-toss-api.toss.im:443`으로 나가는 HTTPS를 허용합니다. 공식 가이드의 현재 로그인 API IP는 `117.52.3.192`, `211.115.96.192`, `106.249.5.192`이지만 고정 설정 전 최신 값을 다시 확인합니다.

설치 후 다음 순서로 검증합니다.

1. 원격 호스트에서 preflight가 예상된 `invalid_grant`, `INVALID_PARAMETER` 또는 `OAUTH_ISSUE_TOKEN_ERROR` 응답을 받는지 확인합니다.
2. Toss Sandbox에서 실제 `appLogin -> generate-token -> login-me` 흐름을 실행합니다.
3. production 서비스를 시작하되 Caddy 전환 전 loopback readiness와 WebSocket 인증을 확인합니다.
4. `GET /health/ready`가 `200`과 `redis+postgres+mtls`를 반환하는지 확인합니다.
5. 검증된 release와 Caddy 설정만 원자적으로 전환하고, 실패하면 기존 차단 상태로 되돌립니다.

인증서의 로컬 형식 검사나 가짜 authorization code preflight만으로 출시 승인을 내리면 안 됩니다. 실제 Sandbox 로그인 성공이 필수입니다.

## 교체와 장애 대응

- 만료 30일 전에는 새 인증서를 발급하고 같은 검증 절차를 반복합니다.
- 인증서와 키가 일치하지 않거나 유효기간 밖이면 서버가 시작 단계에서 거부합니다.
- 실행 중 인증서가 만료되면 readiness가 `503`으로 바뀌고 모니터가 경고를 기록합니다.
- Toss API 장애나 요청 예산 소진은 인증 실패와 구분해 일시적 사용 불가로 처리합니다.
- 개인 키가 노출됐다고 의심되면 즉시 콘솔에서 폐기하고 새 인증서를 설치합니다.

자세한 AWS 활성화·롤백 절차는 [AWS 배포 가이드](../../guides/operations/aws-deploy.md)와 [출시 준비 점검](../../guides/operations/launch-readiness.md)을 따릅니다.
