# 운영 가이드

현재 운영 기본은 **OCI `timing-prod` Docker Compose**입니다. 상시 QA 서버는 폐지했고 앱인토스에서 테스트합니다. AWS EC2는 구형 클라이언트 주소의 중계용이며 애플리케이션 배포 대상이 아닙니다.

- [OCI 앱 업데이트·이미지 롤백](../../../src/server/deploy/oci/application-update.md)
- [OCI 운영 구성](../../../src/server/deploy/oci/README.md)
- [OCI 운영 백업·복원 검증](oci-production-backups.md)
- [별도 iOS 서비스 운영·배포·백업](ios-production.md)
- [iOS 1.0.5 Game Center·TestFlight](ios-1.0.5-game-center.md)
- [iOS 1.0.3 랭킹 서버 적용·심사 제출](ios-1.0.3-release.md)
- [iOS 마케팅 자료·게시·Apple 신청 현황](ios-marketing-launch.md)
- [AWS 배포 — 과거 자료, 실행하지 않음](aws-deploy.md)
- [게임 지표 조회](game-metrics.md)
- [iOS 일별 게임 집계·조회·활성화](ios-game-metrics.md)
- [출시 준비 및 운영 점검](launch-readiness.md)

이전 문서의 AWS 호스트·QA·`linux-x64` 배포 절차를 현재 운영에 적용하지 않습니다. AWS production·QA·리포트 배포와 AWS 앱 mTLS 설치 스크립트는 OCI 이전 후 실행 초기에 차단됩니다. 읽기 전용 지표 조회·백업 분석 도구는 보존합니다.
