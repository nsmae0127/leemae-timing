# 운영 도구

현재 앱인토스 서버 배포는 [`src/server/deploy/oci/`](../src/server/deploy/oci/README.md), iOS 서버 배포는 [iOS 운영 가이드](../docs/guides/operations/ios-production.md)와 `src/server/deploy/ios/`를 사용합니다. 앱 빌드·제출 명령은 `src/client/scripts/`에 있습니다.

| 파일 | 용도 |
| --- | --- |
| `verify-apps-in-toss-mtls.sh` | 앱인토스 mTLS 인증서 검증 |
| `report-aws-game-metrics.sh` | 기존 운영 지표의 읽기 전용 조회 도구 |
| `timing_daily_report.py` | 기존 일별 게임 보고서 처리 코드 |
| `deploy-aws-*.sh`, `install-aws-prod-mtls.sh` | 과거 AWS 운영 도구. OCI 이전 후 배포 실행은 차단되어 있음 |

iOS 일별 통계 조회는 `src/server/deploy/ios/report-metrics.py`와 [iOS 지표 안내](../docs/guides/operations/ios-game-metrics.md)를 참고합니다.
