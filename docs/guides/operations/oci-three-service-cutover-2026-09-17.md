# BitSage · Sonamu · Timing 무료 OCI 통합 실행 기록

2026-09-17 실행 기록. **BitSage·Sonamu·Timing의 OCI Docker 전환과 Timing 최종 데이터 이전 완료.**

사용자의 “응 다 진행해줘” 승인에 따라 실거래 봇의 중지·재시작을 포함한 이전을 진행했다.
BitSage는 같은 상태 디렉터리·잠금 inode를 유지했고, 기존 native 서비스를 비활성화한 뒤
Docker 봇 한 개의 잠금 소유권·새 REAL heartbeat·대시보드 인증 응답을 검증했다.
Sonamu는 기존 이미지를 그대로 이전해 8502 포트를 인계했고 watchdog을 활성화했다.
Timing은 AWS의 모든 앱·예약 작업 쓰기를 중지한 뒤 PostgreSQL과 Redis 전체 데이터를
OCI에 복원했고, 원본 집계와 일치하는 것을 확인한 후 운영 앱을 시작했다.
기존 앱 접속은 AWS Caddy가 OCI로 중계한다. 새 endpoint를 담은 앱인토스 번들
**`20260917-26`이 2026-09-17 14:46 KST에 출시된 현재 버전**임을 콘솔에서 확인했다.
SDK는 `3.4.0`이며 출시 메모는 서버의 AWS→오라클 이전을 설명한다.
사용자 실기기 테스트 결과는 아직 개별 확인하지 못했다. 출시 확인을 실제 토스 로그인·게임
검증 완료로 보지는 않는다. **OCI 정기 부트 볼륨 백업 정책 할당과 최초 백업의
AVAILABLE 확인도 완료했다. AWS 자원 정리와 계정 해지는 사용자가 직접 진행한다.**
출시 후 정리 단계에서 에이전트가 AWS 자원을 삭제하거나 변경한 건은 0건이며,
이전 과정의 QA·운영 writer 중지 이력은 아래와 같이 유지한다.

## 결론과 월 예상 비용

현재 `instance-20260707-0953` (`168.107.10.139`, 춘천 A1 ARM, 1 OCPU/6GB)에
세 서비스를 Docker Compose 프로젝트별로 분리해 운영한다. 기존 부트 디스크를
사용하며 별도 VM, RDS, 로드밸런서, 유료 볼륨은 추가하지 않았다.

| 항목 | 월 예상 / 확인 상태 |
| --- | --- |
| OCI 컴퓨트 | 현재 사양 730시간 기준 730 OCPU시간 / 4,380 GB시간. 무료 한도 이내이면 0원 |
| OCI 디스크·네트워크·백업 | 부트 94GB, 관리형 백업 1개와 합산 5개 quota 확인. 전송량 등 무료 한도 유지 조건으로 0원 예상 |
| AWS 현재 구성 | 크레딧 적용 전 기본 약 $46.24/월 + 잔존 백업·로그 가능. 사용자가 직접 정리할 때까지 요금 지속 |
| AWS RDS만 남길 경우 | 약 $20.87/월. 앱만 옮겨서는 무료 운영이 완성되지 않음 |
| BitSage 외부 AI 등 API | 클라우드 서버 비용과 별도. 이번 이전이 API 요금을 없애지는 않음 |

OCI 춘천 리전(`ap-chuncheon-1`) 콘솔에서 9월 1~17일 누계 **SGD 0.00**을 재확인했다. 공식 현재 A1 무료 기준은
월 1,500 OCPU시간 / 9,000 GB시간, 부트·블록 볼륨은 홈 리전 합계 200GB,
볼륨 백업은 합계 5개다. 현재 컴퓨트는 이 범위에 들어간다.
06:09 UTC CLI 목록에서 컴파트먼트는 루트만 있고 가입 리전은 홈 리전 춘천만 있음을
확인했다. 추가 블록 볼륨은 0개, Always Free 부트 볼륨은 47GB 두 개(합계 94GB)다.
이전 콘솔의 백업 0개 관측 후, 활성 A1 부트 볼륨에 매일 19:00 UTC/한국 시간 다음 날
04:00, 2일 보존 정책을 생성·할당했다. 합산 백업 수 5개 quota도 ACTIVE 상태를 GET으로 검증했다.
최초 수동 부트 백업 `timing-shared-a1-oci-baseline-20260917`은
**06:14:25 UTC 생성, AVAILABLE**이다. 06:15:28 UTC 전체 재조회에서
부트 백업 1개·블록 백업 0개, 합계 **1개**임을 확인했다.
자동 백업의 일별 실행 성공과 전송 사용량은 이후에도 확인해야 한다.
따라서 **월 0원은 무료 한도 유지 조건의 예상치이며 확정 청구 보장은 아니다.**

무료 서버 회수·호스트 장애에 대비해 외부 백업을 유지해야 한다. 춘천 A1 신규 생성 제약이
공식 문서에 있으므로 기존 인스턴스를 먼저 삭제하거나 재생성하지 않는다.

## 완료한 실제 작업

- AWS `timing-server-dev.service`(QA)를 `disable --now` 처리했다.
  결과는 `inactive/dead/disabled`. PostgreSQL·Redis와 운영 서버는 유지했다.
- 직후 운영 `127.0.0.1:5091/health/ready`의 `ready`, `redis+postgres+mtls`,
  기존 릴리스 `20260917T012725Z-c95c1162895e-clean`을 확인했다.
- AWS에서 전체 PostgreSQL custom dump와 전체 Redis RDB를 사전 백업했다.
  백업 ID는 `20260917T022550Z`. 원본과 로컬 복사본의 SHA-256이 일치한다.
- 운영 소스 스냅샷·릴리스 manifest와 실제 환경 설정·mTLS 인증서/키도
  Git 바깥의 보호된 로컬 디렉터리에 확보했다. 데이터/설정 내용을 보고서나 저장소에 넣지 않았다.
- 세 프로젝트에 Docker 구성과 로컬 검증을 추가하고 OCI에 공식 Docker 29.8.1 / Compose 5.5.1을 설치했다.
- BitSage web/bot 및 Sonamu web의 실제 Docker 전환·응답 검증을 마쳤다.
- Timing은 사전 복원 리허설에 이어 아래 최종 동결 백업을 실제 OCI 운영 저장소에 복원했다.

### Timing 최종 전환 결과

- 최종 백업 ID: `20260917T033200Z`. 원본 쓰기 중지 시각:
  `2026-09-17T03:32:26.728235Z` (한국 시간 12:32:26).
- 최종 전송 목록 13개 파일의 SHA-256이 로컬 보관본과 일치한다. 전체 PostgreSQL dump,
  전체 Redis RDB, 운영 소스·설정, 변경하지 않은 mTLS 인증서/키, Redis ACL을 보존했다.
  원본 Redis ACL은 기본 사용자 1개였으며, 예약 보고서의 설정·상태·타이머 실행 기록도 보관했다.
- PostgreSQL 18.3: **18개 비교 항목 전부 일치** — 14개 테이블 행 수·전체 행 해시,
  스키마/제약 해시 2개, 논리 시퀀스 상태 해시 2개. 사전 백업에서 관측한 시퀀스 차이도
  최종 쓰기 중지 후 백업·복원에서는 발생하지 않았다.
- Redis 8.0.5: **4,736개 유지 키**, 16개 논리 DB 전체의 값·타입·절대 TTL 집계가 일치했다.
  RDB 적재 후 AOF 변환과 정상 설정으로 재시작한 뒤에도 일치했다.
  사전 백업의 4,738개에서 줄어든 2개는 자연 만료이며, TTL 초기화나 namespace 삭제는 하지 않았다.
- OCI 운영 데이터: `/srv/timing/production-20260917T033200Z`.
  운영 릴리스는 원본과 같은 `20260917T012725Z-c95c1162895e-clean`이다.
  `/health/ready`에서 Redis·PostgreSQL·mTLS 준비 상태가 정상이다.
- 기존 주소 `prod.3.39.21.210.sslip.io`와 새 주소 `prod.168.107.10.139.sslip.io` 모두
  유효한 TLS와 WebSocket `101` 업그레이드·hello 응답을 확인했다.
  기존 AWS 주소는 OCI로 중계하며, QA 주소 `3.39.21.210.sslip.io`는 `410`을 반환한다.
- AWS 운영 앱·보고서 타이머·Redis는 비활성/중지 상태다. 앱·예약 작업에는
  `/etc/timing/oci-migrated`와 systemd `ConditionPathExists` 조건으로 재시작 방지도 적용했다.
  2026-09-17 **05:48:44 UTC(14:48:44 KST)** 읽기 전용 관측에서도 Caddy는 active,
  운영 앱·QA 앱·Redis·보고서 타이머는 inactive였고 443 포트의 established 연결은 0개였다.
  이는 한 시점의 연결 수이며 모든 구형 클라이언트가 사라졌다는 증거는 아니다.
  **AWS EC2 중계 서버와 RDS는 남아 있으므로 약 $46.24/월의 기존 비용 추정은 아직 제거되지 않았다.**
- 삭제 전 동결 상태의 AWS RDS `timing`에 읽기 전용 `pg_stat_activity` 조회를 수행했다.
  통계 조회 권한을 먼저 검증한 뒤, 조회 자체 세션을 제외한 `client backend`가 **0개**임을
  확인했고 명령은 종료 코드 0으로 끝났다. 이는 해당 시점의 애플리케이션 연결 확인이며,
  RDS 삭제나 백업 정책 설정을 실행했다는 뜻은 아니다.
- 일일 보고서 예약 작업도 OCI에 설치·활성화했다. 원본 일정, 상태 파일 61개와 타이머의
  마지막 실행 기록을 그대로 보존했으며 수동 보고서 발송은 실행하지 않았다.
  설정은 `/etc/timing/oci-report`, 실행 구성은 `/opt/timing/report`,
  상태는 `/var/lib/timing-daily-report`에 둔다.
- 운영 정기 백업의 첫 실제 systemd 실행이 `Result=success`, `ExecMainStatus=0`으로 완료됐다.
  앱을 중지하지 않고 PostgreSQL과 Redis를 `/srv/timing/backups/online`에 내보내며 최근 3세트를 보존한다.
  매일 18:00 UTC(한국 시간 다음 날 03:00)에 최대 5분 지연을 두고 실행한다.
  `timing-production-backup.timer`와 `timing-daily-report.timer` 모두 활성 상태다.
- 첫 OCI 운영 백업 `20260917T033917Z`를 로컬에도 내려받아 두 데이터 파일의 해시를 검증했다.
  보관 경로: `/Users/leemae/timing-backups/oci-online-backups/first-oci-backup-20260917`.
  이 사본의 실제 PostgreSQL·Redis 복원도 아래와 같이 성공했다.
  이 첫 사본 확보 당시에는 관리형 부트 백업이 없었고, 아래 최신 기록과 같이 이후 설정·생성을 완료했다.
- AWS 정리 직전 **2026-09-17 05:50:53 UTC(14:50:53 KST)**의 새 OCI 운영 백업
  `online-20260917T055053Z`도 완료됐다. `timing-production-backup.service`는
  `Result=success`, `ExecMainStatus=0`이었다.
  로컬 보관 디렉터리는 `/Users/leemae/timing-backups/oci-online-backups/pre-aws-retirement-20260917/online-20260917T055053Z`이며,
  같은 상위 디렉터리에 `online-20260917T055053Z.tar.gz`도 보존했다.
  아카이브 SHA256은 `001879be53fbbb682761f7f95a4a535c8b65a11f768112efde5673e851cdf93f`다.
  `migration-bundle.py verify`의 `Verified both complete artifacts` 결과로 두 저장소
  산출물의 무결성을 확인했다. 이 새 사본을 다시 전체 복원한 것은 아니며,
  전체 복원 성공 증거는 첫 운영 백업 `20260917T033917Z`의 아래 기록이다.
- 앱인토스 새 번들 **`20260917-26`**을 등록했고 현재 출시됨을 확인했다.
  콘솔 생성 시각은 2026-09-17 13:07 KST, **출시 시각은 같은 날 14:46 KST**다.
  SDK는 `3.4.0`, deployment ID는 `01a0ad5b-7dc0-7f14-a3a6-544875cb94c2`다.
  최신 Safari 콘솔 관측에서 현재 공개 버전과 SDK, 서버 AWS→오라클 이전 메모를 확인했다.
  출시 작업의 수행 주체는 이 기록으로 특정하지 않으며 사용자 실기기 테스트 결과도
  아직 개별 확인하지 못했다. deployment ID는 해당 번들의 기존 등록 검증 기록에 따른다.
  이전 공개 번들 `20260917-25`의 deployment ID는
  `01a0ad05-ac73-74ff-b0de-2ad4f448fa5c`로, 보관된 1.2.5 원본과 일치함을 확인했다.
- 토스 로그인 설정의 편집 화면을 읽기 전용으로 확인했다. 연결 해제 콜백 설정은
  **미설정(off)**이고 URL 입력란은 비어 있었다. 이 조회에서 설정을 변경하지 않았다.
  현재 등록된 AWS 연결 해제 URL을 OCI로 바꿔야 하는 항목은 없으며, 실제 로그인·게임
  테스트 완료 여부와는 별개다.
- 13:14 KST 무렵 당시 읽기 전용 관측에서 Timing 앱·PostgreSQL·Redis,
  BitSage 웹·Sonamu는 모두 healthy였고 BitSage 봇은 단일 컨테이너로 58분간 실행 중이었다.
  백업·보고서·인증서 갱신·watchdog 타이머 4개도 활성 상태였다.
  호스트 가용 메모리는 4,891MiB, 디스크 여유는 약 30GB였다.
  HTTP는 loopback에만 게시했고 DB 포트는 공개하지 않았다.
- **06:15:01 UTC(15:15:01 KST)** 최종 호스트 재조회에서도 컨테이너 6개가 모두 실행 중이다.
  Timing 앱·PostgreSQL·Redis·BitSage 웹·Sonamu는 healthy, BitSage 봇은 3시간 연속 실행 중이었다.
  백업·일일 보고서·인증서 갱신·`sonamu-docker-watchdog.timer` 4개가 모두 active/listed였다.
  당시 다음 DB 백업은 18:04:04 UTC(다음 날 03:04:04 KST), 일일 보고서는 9월 18일 09:05 KST였다.
  06:06~06:08 UTC 공개 주소 재검증에서 HTTPS readiness와 유효한 TLS의 WebSocket `101`/hello가
  정상이고 운영 릴리스는 그대로였다. 06:06 UTC 호스트 가용 메모리는 4,795MiB, 디스크 여유는 약 30GB였다.
- OCI 관리형 백업 정책 `timing-shared-a1-daily-19utc-retain2d`를 활성 A1의 47GB 부트 볼륨에만
  할당하고 재조회했다. 매일 19:00 UTC, 증분, 2일 보존이다.
  `timing-free-backups-chuncheon-5` quota는 부트·블록 합산 5개이며 ACTIVE를 재검증했다.
- 최초 관리형 백업 `timing-shared-a1-oci-baseline-20260917`의 생성 시각은
  `2026-09-17T06:14:25.062Z`, 상태는 **AVAILABLE**이다. MANUAL/INCREMENTAL,
  원본 47GB·고유 백업 크기 16GB이며 만료 시각이 없는 수동 기준 사본 1개를 보존한다.
  생성 전에 새 온라인 백업 `online-20260917T055053Z`가 완성돼 있었다.
  06:15:28 UTC 전체 재조회 결과는 관리형 부트 1개·블록 0개다.
  이는 암호화된 관리형 외부 사본 생성 확인이며 **부트 볼륨 전체 복원 시험 완료를 뜻하지 않는다.**
  논리 PostgreSQL·Redis 복원 성공은 앞서 보관한 첫 운영 백업의 별도 검증이다.
  설정·검증 JSON 사본은 `/Users/leemae/timing-backups/oci-cloud-backup-setup-20260917`에
  디렉터리 0700·파일 0600으로 보존했다. 사용자 데이터나 인증 정보는 포함하지 않는다.
  [관리형 정책·복구 주의사항](../../../src/server/deploy/oci/cloud-backup-policy.md)을 따른다.

최종 백업은 로컬 `/Users/leemae/timing-backups/oci-final-cutover/20260917T033200Z`와
원격 `/var/backups/timing/oci-final-cutover/20260917T033200Z`에 보호된 권한으로 보관한다.
이 경로의 비밀 설정·데이터·명령 로그는 저장소에 넣거나 공개하지 않는다.

### 실제 백업 복원 검증

공식 소스와 배포 체크섬을 확인한 PostgreSQL 18.3 및 Redis 8.0.5를 로컬 ARM Mac에서
빌드하여 운영과 연결되지 않는 Unix 소켓 전용 임시 환경에서 시험했다. 시험 프로세스는
종료했고 복원된 임시 유저 데이터는 제거했다. 원본 백업과 집계 증거는 보호된 보관 위치에 남겼다.

- PostgreSQL: 전체 dump를 비슈퍼유저 앱 역할로 복원했다. 14개 테이블의 행 수·전체 행 해시와
  열/제약 스키마 해시가 이후 조회한 AWS 원본과 일치했다. 시퀀스는 2개이며 그중
  `point_ledger_entries_id_seq` 상태 해시 1개는 달랐다. 원본 쓰기를 중지한 백업이 아니므로
  최종 전환 때 쓰기 중지 후 다시 대조해야 한다. 검증되지 않은 제약은 0개다.
- Redis: 전체 RDB 검사 → 적재 → AOF 변환 → 종료·재시작 후 **4,738개 키**의
  값·타입·절대 만료시각 집계 해시가 동일했다. 영구 키 3,559개, 만료 키 1,179개다.
- AWS에서 확보한 정확한 운영 소스 스냅샷의 `.NET linux-arm64` publish가 성공했고
  실행 파일·런타임 라이브러리의 ELF aarch64 형식을 확인했다.
- 신규 오프라인 안전성 테스트는 Timing 8개, BitSage 18개, Sonamu 21개가 통과했다.
  BitSage 기존 프로세스 잠금 테스트 3개도 집중 재실행에서 통과했다.
  세 프로젝트 Compose 파싱과 Timing Redis 복원 override 파싱이 통과했다.

위 목록은 최종 동결 전 사전 시험 기록이다. 이후 실제 Linux Docker 복원·실행·컨테이너 권한,
mTLS 파일 읽기와 양쪽 TLS/WebSocket 경로는 검증했다. **실제 토스 로그인·게임 진행 및
공유 CPU 부하 시험은 별도 확인이 필요하다.**

### 첫 OCI 운영 백업의 실제 복원 검증

2026-09-17 04:07 UTC에 백업 `20260917T033917Z`의 로컬 복원 시험이 성공했다.
운영에 연결하지 않는 macOS ARM64의 PostgreSQL 18.3·Redis 8.0.5를 사용했고,
TCP 포트를 열지 않은 전용 Unix 소켓에서 복원했다. 원본 데이터 파일과 manifest는 변경하지 않았다.

- PostgreSQL 전체 dump 복원 성공. 테이블 14개·시퀀스 2개, 검증되지 않은 제약 0개,
  앱 역할은 비슈퍼유저이며 다음 시퀀스 값은 기존 행보다 크다.
  테이블의 행 수·전체 행 해시와 스키마 해시는 최종 동결 원본과 모두 일치했다.
  `point_ledger_entries_id_seq` 하나는 이후 온라인 백업에서 전진했다. 행 차이는 없었고,
  이전 후 삽입 시도 등과 양립하는 변화이나 실제 작성 프로세스를 특정한 것은 아니다.
  따라서 이 온라인 백업을 과거 동결 백업과 18개 항목 전체가 동일하다고 기록하지 않는다.
- Redis RDB 검사·적재 성공. 유지 키 4,736개(영구 3,559개, 만료 설정 1,177개)를 확인했고,
  AOF 변환 및 재시작 전후 모든 남아 있는 값·타입·절대 만료시각 집계가 일치했다.
- 시험용 DB 프로세스와 임시 데이터·소켓·로그는 정리했다. 운영 서비스나 클라우드 자원은 변경하지 않았다.

집계 증거: `/Users/leemae/timing-backups/oci-online-backups/first-oci-backup-20260917/restore-check-20260917T040330Z/restore-summary.json`
및 같은 디렉터리의 `postgres-local-rehearsal-evidence.json`, `redis-local-rehearsal-8.0.5.json`.
이 시험은 백업 내용의 복원 가능성을 확인한 것이다. PostgreSQL과 Redis는 서로 다른 시각에
온라인으로 내보낸 저장소이므로 두 저장소를 한 시점으로 동결했다는 보장은 없다.
OCI 관리형 부트 볼륨 백업은 이후 AVAILABLE까지 확인했다. 이 논리 복원 시험과
관리형 부트 볼륨의 전체 복원 시험은 별개이며, 후자는 아직 실행하지 않았다.

QA와 운영은 원래 같은 EC2를 사용했다. QA 중지는 메모리를 줄이지만 EC2 고정 요금은 줄이지 않는다.
과거 QA 데이터나 설정 파일을 삭제하지 않았으며, 새 OCI 구성에는 상시 QA 서비스를 만들지 않는다.
기존 AWS 배포 스크립트는 과거 운영 자료이므로 재실행하지 않는다. 이전 방지용 systemd 조건이나
`/etc/timing/oci-migrated` 표식을 제거해서 과거 AWS 저장소로 쓰기를 재개해서는 안 된다.

사전 백업 보관 위치:
`/Users/leemae/timing-backups/oci-migration-preflight/20260917T022550Z`
(디렉터리 0700, 파일 0600). 운영 쓰기를 정지한 백업이 아니므로 **최종 전환 백업으로 사용하지 않는다.**

## 서비스 분리와 자원 배분

| Compose 프로젝트 | 컨테이너 | 메모리 상한 합계 | 외부 연결 |
| --- | --- | ---: | --- |
| bitsage | web / bot | 1,088MiB | 기존 Nginx → 8501; 후보 웹은 18501 |
| sonamu | web | 1,024MiB | 기존 Nginx `/sonamu/` → 8502 |
| timing-prod | app / Redis / PostgreSQL | 2,688MiB | 전용 TLS 호스트 → 5091 |

상시 서비스 상한은 4,800MiB, 호스트 관측 총량 5,903MiB 대비 약 1,103MiB가 남는다.
일일 보고서 컨테이너는 실행 중에만 최대 192MiB를 추가 사용하므로 동시 상한 합계는 4,992MiB다.
호스트·백업 프로세스도 메모리를 사용하므로 이 차이를 모두 앱에 할당하지 않는다.
상한은 실제 사용량이나 성능 보장이 아니다. 한 CPU를 공유하므로 게임 지연, 봇 처리 지연,
정산·백업 중 경합을 확인한다. 전체 스택과 별도 대형 후보 스택을 동시에 띄우지 않는다.
이미지 빌드는 공유 운영 서버 밖에서 수행한다.

각 프로젝트는 별도 네트워크, 데이터 경로, 비밀 설정, 로그 상한을 갖는다.
DB 포트는 공개하지 않고 HTTP 포트는 loopback에만 바인딩한다. 기존 Nginx가 80/443을 계속 담당한다.
Docker Engine 28 이상 / Compose 2.30 이상을 사용하고, Docker 설치 전후 방화벽·Podman 연결을 비교한다.

- [Timing Docker·복원 절차](../../../src/server/deploy/oci/README.md)
- BitSage: `/Users/leemae/Desktop/bitsage/deploy/docker/README.md`
- Sonamu: `/Users/leemae/Desktop/sonamu/deploy/docker/README.md`

## 적용한 데이터 보존 절차와 종료 조건

1. **운영 코드 고정:** Timing은 확보한 운영 소스 스냅샷으로 ARM 이미지를 만든다.
   BitSage도 실제 `20260910T024853Z-safety-fixes`와 일치하는 코드를 사용한다.
   Sonamu는 현재 Podman 이미지를 export/import해 불필요한 앱 업데이트를 피한다.
   Desktop 개발 작업 트리의 미커밋 변경을 함께 배포하지 않는다.
2. **복원 리허설:** 운영과 분리된 임시 데이터에 전체 PG dump와 Redis RDB를 복원한다.
   PG 14개 테이블·시퀀스·전체 행 지문, Redis 타입·TTL·영구 데이터 지문을 대조한다.
   로그인 ID, 진행도, 티켓, 업적, 랭킹, 포인트/보상 원장, 중복 처리 방지 데이터를 포함한다.
   키의 자연 만료만 허용하고 TTL을 초기화하거나 QA namespace를 지우지 않는다.
3. **기존 서비스 컨테이너 전환:** BitSage는 먼저 읽기 전용 웹 후보만 확인한다.
   실거래 봇은 기존 봇 정지/자동 시작 해제와 lock 해제를 확인한 후 한 개만 시작한다.
   기존 상태 디렉터리와 lock inode를 그대로 유지한다. Sonamu는 기존 Podman 중지 후 동일 포트를 인계한다.
   계획된 Sonamu 정지에는 watchdog을 먼저 중지한다.
4. **Timing 최종 데이터 동기화:** 세션 종료를 기다리고 모든 AWS writer를 정지한 뒤
   새 PG+Redis 백업을 만든다. 데이터 대조가 끝날 때까지 OCI 앱을 시작하지 않는다.
   Redis는 RDB를 먼저 로드하고 AOF 전환·재시작 후 다시 검증한다.
5. **TLS·앱 주소 전환:** 기존 `prod.3.39.21.210.sslip.io`는 OCI IP로 DNS 변경할 수 없다.
   OCI용 주소/TLS와 앱인토스 배포를 함께 준비하고 기존 앱의 접속도 확인한다.
   이전 앱이 남아 있으면 AWS는 잠시 OCI로 전달하는 프록시만 수행하고 기존 DB에는 쓰지 않는다.
6. **AWS 정리는 사용자 직접 진행:** 최종 보존본·첫 OCI 백업 복원 증거·관리형 백업 AVAILABLE을
   확보했다. 로그인·기존 데이터·게임·정산의 개별 실기기 결과는 아직 확인하지 못했다.
   사용자가 EC2/RDS/디스크·스냅샷·로그 정리와 계정 해지를 직접 결정·실행한다.
   에이전트는 추가 AWS 변경을 수행하지 않는다.

OCI에서 쓰기가 시작된 후 예전 AWS DB로 단순 되돌리면 새 데이터가 유실된다.
이 경우 역이전에도 쓰기 중지와 두 저장소 재동기화가 필요하다.
BitSage도 새 봇이 거래했을 수 있으면 예전 상태 백업으로 자동 되돌리지 않는다.

## 후속 배포 경로

후속 배포 경로도 OCI 기준으로 정리했다. 클라이언트 production wrapper와 AIT 검증기는
OCI 주소를 기본값·허용값으로 사용하며, 구 AWS 주소를 가진 환경·산출물은 업로드 전에
거부한다. 기존 `1.2.5` OCI 후보 검증과 오프라인 테스트 23개가 통과했다. 로컬 운영 환경의
endpoint 1개도 비공개 원본 백업 후 변경했고 다른 설정은 보존했다. 이 과정에서 번들을
재빌드하거나 추가 업로드하지 않았다. 다음 서버 배포는
[OCI 앱 업데이트 절차](../../../src/server/deploy/oci/application-update.md)를 따른다.
과거 AWS 운영 업데이트·최초 활성화·QA·보고서 배포·앱 mTLS 설치 스크립트 5개는
외부 명령 전에 `exit 78`로 차단했다. 오프라인 40개 호출 조합에서 모두 중단되고
빌드·SSH·전송 명령이 실행되지 않는 것을 확인했다. 이전 스크립트 본문과 기존 미커밋
변경은 보존했으며, 읽기 전용 과거 지표·백업 분석 도구는 유지했다.

## 남은 작업

- 실제 토스 로그인·기존 유저 데이터·게임·정산과 공유 CPU 환경의 응답 지연 확인.
  TLS/WebSocket hello 성공은 실제 로그인 성공과 구분한다.
- `1.2.5`의 endpoint만 변경한 번들은 **`20260917-26`으로 14:46 KST 출시 완료**했다.
  출시 대기는 해소됐으며, 사용자 실기기에서 해당 버전의 로그인·게임·기존 데이터가
  정상인지 개별 결과 확인이 남아 있다.
  출시 번들의 보관 파일은 `/Users/leemae/timing-backups/oci-migration-client-candidate/from-1.2.5-endpoint-only/leemae-timing-v1.2.5-oci-endpoint-candidate.ait`,
  파일 비교 증거는 같은 디렉터리의 `endpoint-diff-proof.json`,
  콘솔 원본·현재 출시 상태·콜백 설정 관측 증거는 `console-baseline-verified.json`이다.
  이전 `1.2.3` 기반 후보는 폐기 표시된 과거 후보이므로 사용하지 않는다.
- 구형 앱은 현재 AWS 중계로 OCI를 사용한다. 새 버전 출시는 완료했고 토스 로그인
  연결 해제 콜백도 off/URL 공란으로 확인했다. 05:48:44 UTC의 established 443 연결 0개는
  한 시점의 관측이므로 중계 종료 시 구형 앱 영향은 사용자 정리 판단에 포함한다. 현재 운영 소스에는
  연결 해제 HTTP endpoint가 없고 토스 로그인 토큰 교환은 외부로 나가는 요청이다.
- OCI 운영 정기 백업과 보고서 타이머는 활성화했고 첫 운영 백업도 성공했다.
  첫 운영 백업의 수동 외부 사본과 실제 복원 성공 증거를 확보했고, AWS 정리 직전 새 백업
  `20260917T055053Z`의 로컬 사본·아카이브 및 무결성 검증도 확보했다. 관리형 부트 백업의
  정책 할당·암호화 외부 사본 AVAILABLE도 확인했다. 이후 예약 실행의 성공·보존 수·전송량과
  반복 복원 점검을 운영 중 확인한다. 관리형 부트 전체 복원 시험은 아직 하지 않았다.
  최종 이전 백업과 첫 복원 검증의 로컬 보관본은 온라인 3세트 보존과 별개로 유지한다.
- AWS 자원 정리와 계정 해지는 사용자 직접 진행 사항이다. **EC2·RDS는 아직 남아 있어
  AWS 비용 0원이 아니다.** 현재 대상은 바로 아래 목록과 비용 문서를 따른다.
- BitSage 실거래 전환은 완료. 원본 상태 백업: `/var/backups/bitsage/container-cutover/20260917T031400Z`

## 사용자가 직접 정리할 AWS 자원

06:10:19 UTC 서울 리전 실제 조회에서 EC2 `timing` (`i-05cd54fbe7eb33a27`,
`t3.small`, `3.39.21.210`)은 running, RDS `timing` (`db.t4g.micro`, gp2 20GiB)은
available이다. EC2 루트 gp3 30GiB는 `vol-00c0655d0f3637233`이며 별도 조회에서
`DeleteOnTermination=true`를 확인했다. 수동 RDS `timing-snapshot` 1개와
`RDSOSMetrics` 로그(62,038,937바이트, 30일 보존)도 남아 있다.
EIP·EBS 스냅샷·NAT·로드밸런서·보존 RDS 자동 백업은 서울 조회에서 0개였다.

EC2/RDS **정지는 삭제가 아니다**. EC2 종료 시 루트 EBS가 함께 삭제됐는지 확인하고,
RDS 최종 스냅샷·자동 백업 보존 선택 및 기존 수동 스냅샷·로그는 별도로 판단한다.
계정 해지 뒤에도 해지 전 사용분의 최종 청구가 나올 수 있다.
[실제 자원 목록·비용과 사용자 정리 참고](aws-cost-review-2026-09-17.md),
[AWS 계정 해지 공식 안내](https://docs.aws.amazon.com/accounts/latest/reference/manage-acct-closing.html).

BitSage 운영 규칙은 `AGENTS.md`의 다음 문장에 따른다:
“Do not restart `bitsage-bot` unless the user specifically asks, because it can affect real-trading state.”
이번 이전은 사용자의 전체 진행 승인에 따라 중지·재시작 범위를 알리고 완료했다.
이 기록을 이후 임의의 실거래 봇 재시작 승인으로 해석하지 않는다.

## 근거

- [OCI Always Free 공식 한도](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)
- [기존 OCI 실측·프로젝트 매핑](oci-migration-review-2026-09-17.md)
- [AWS 실측 비용](aws-cost-review-2026-09-17.md)
