# OCI 인스턴스 사용 프로젝트 및 타이밍 이전 점검

점검일: 2026-09-17. Desktop 프로젝트 설정, 로그인된 Safari OCI 콘솔,
기존 키를 사용한 읽기 전용 SSH 조회를 대조했다. 서버 배포·설치·중지·재시작·
삭제·거래 실행은 하지 않았다.

## 두 인스턴스의 실제 용도

| 인스턴스 | 사양 / 상태 | 사용 프로젝트 | 확실성 |
|---|---|---|---|
| instance-20260707-0953, 168.107.10.139 | 춘천, VM.Standard.A1.Flex, ARM 1 OCPU / 6GB, 실행 중 | **BitSage + Sonamu** | 배포 설정과 실제 실행 프로세스를 모두 확인 |
| bitsage, 168.107.56.143 | 춘천, VM.Standard.E2.1.Micro, 1GB, 정지됨, 상시 무료 표시 | 현재 사용 프로젝트 미확정 | 이름상 과거 BitSage 서버일 가능성; 현재 Desktop 배포 설정에는 이 IP 없음 |

**현재 BitSage가 사용하는 서버는 이름이 `bitsage`인 정지 인스턴스가 아니라
`instance-20260707-0953`이다.** 정지 인스턴스 내부 파일은 확인하지 않았으므로
빈 서버·삭제 가능 자원으로 판단하지 않는다. 오래된 봇이 자동 실행될 가능성도
배제할 수 없어 확인 목적으로 부팅하지 않았다.

### 실행 중인 ARM 서버의 프로젝트별 매핑

| Desktop 프로젝트 | 역할 | 실제 운영 방식 / 경로 |
|---|---|---|
| `/Users/leemae/Desktop/bitsage` | Upbit 자동매매 봇과 운영 웹 대시보드 | `bitsage-bot.service`, `bitsage-web.service` 모두 active/running; `/home/ubuntu/bitsage`; 웹 `127.0.0.1:8501` |
| `/Users/leemae/Desktop/sonamu` | 주유소 실질 입고 단가 비교·최적화 앱 | 전용 `sonamu` 계정의 rootless Podman; `sonamu.service` active, 컨테이너 healthy; `127.0.0.1:8502 → 8501`; 공개 경로 `/sonamu/` |

Nginx가 두 앱을 함께 서비스하며 80/443을 이미 사용한다. BitSage 봇의
systemd 사용자와 웹 사용자는 각각 `ubuntu`, `bitsage-web`이다.
자동매매 서비스가 실행 중이라는 점만 확인했으며, 실거래 여부·잔고·주문은
조회하거나 변경하지 않았다.

로컬 근거:

- [BitSage 배포 대상](../../../../bitsage/deploy_oci.sh)
- [BitSage 사용 안내](../../../../bitsage/README.md)
- [두 앱의 Nginx 라우팅](../../../../bitsage/deploy/nginx/bitsage.conf)
- [Sonamu OCI 배포 규격](../../../../sonamu/deploy/README.md)

위 상대 경로는 프로젝트 밖 형제 디렉터리 문서이므로 저장소 단독 배포 시에는
Desktop의 해당 경로를 직접 참조한다.

### 다른 Desktop 프로젝트의 배포 흔적

| 프로젝트 | 확인된 설정 |
|---|---|
| timing | 현재 AWS EC2 + RDS |
| timing-alltime-server | AWS 현재 IP를 사용하는 배포 설정 |
| timing-endpoint-recovery, timing-ios-app-store | AWS 이전 IP를 포함하는 배포 설정; 설정 존재만으로 별도 서버 운영을 뜻하지 않음 |
| shimpyo | Vercel + Supabase |
| copula | Supabase 연동 네이티브 앱 |
| mae-server | Windows IOCP 엔진; 웹 게임에 Sites 설정, OCI 배포 근거 없음 |
| wealth-manager | 업무 문서 중심, OCI 배포 연결 근거 없음 |

검색은 소스·문서·배포 설정을 대상으로 하고 패키지/빌드/가상환경 등은 제외했다.
OCI 주소가 검색되지 않았다는 사실만으로 다른 프로젝트의 원격 사용 가능성을
완전히 배제하지 않는다. 실행 중 서버의 조회 결과에서는 BitSage와 Sonamu가 확인됐다.

## ARM 서버 실측 여유

2026-09-17 약 11:07 KST SSH 관측값이다.

| 항목 | 관측 |
|---|---|
| OS | Ubuntu 24.04.4 LTS, aarch64 |
| CPU | Neoverse-N1 1코어; 부하 평균 0.06 / 0.06 / 0.01 |
| 짧은 CPU 표본 | 약 3초 동안 busy 0.67%; 장기 피크·p95 증거는 아님 |
| 메모리 | 총 5,903MiB, 사용 약 907MiB, available 약 4,995MiB |
| swap | 없음 |
| 디스크 | 부트 장치 약 46.6GiB, 루트 약 11GiB 사용 / 34GiB 여유 |
| BitSage 메모리 | 봇 cgroup 약 93MiB, 웹 cgroup 약 66MiB |
| Sonamu 컨테이너 | healthy, 메모리 약 146MB / 한도 약 1.074GB |
| Sonamu 사용자 전체 | cgroup MemoryPeak 약 2.43GiB; 컨테이너 외 빌드·캐시 등이 포함될 수 있음 |

프로세스 RSS, cgroup 메모리, `free`의 사용량은 서로 다른 회계 방식이므로
합산하지 않는다. 타이밍의 AWS 호스트 사용량 약 570MiB와 비교하면 메모리와
디스크에는 충분한 여유가 있어 보인다. 다만 기존 앱과 한 CPU를 공유하므로
실제 OCI에서 게임 지연·동시 처리·백업/정산 시 CPU 경합 검증이 필요하다.

## 타이밍 이전 가능 여부

**가능한 구성이다. 기존 ARM 서버에 타이밍을 격리해 추가하는 방안을 우선 검토한다.**
정지된 1GB E2 Micro는 CPU 공유량도 작아 메인 게임+Redis+PostgreSQL 통합안보다
QA/보조 용도에 더 적합한 후보다. 이 점검에서는 부팅하지 않았다.

로컬에서 현재 타이밍 소스를 .NET 10.0.301로 `Release`, `linux-arm64`,
self-contained publish했다. 빌드 exit 0이며 실행 파일과 libcoreclr.so가
ELF aarch64임을 확인했다. 결과는 임시 디렉터리에만 생성했다.
**ARM 교차 빌드 성공이며 OCI 런타임·Toss 로그인·부하 시험 통과를 뜻하지 않는다.**

이전 시 필요한 작업:

1. 전용 서비스 사용자·데이터 디렉터리·포트와 메모리/CPU 자원 정책으로 타이밍을
   분리한다. BitSage/Sonamu의 데이터나 서비스 단위는 수정하지 않는다.
2. 기존 Nginx에 타이밍용 별도 호스트와 WebSocket 경로를 설계한다. AWS의 Caddy
   설정을 그대로 실행하면 이미 쓰고 있는 80/443과 충돌한다.
3. 배포 스크립트의 `linux-x64` 고정을 ARM64에 대응하고 OCI용 호스트·프록시
   점검/롤백을 준비한다. 현재 SSH 대상만 바꿔 AWS 배포 스크립트를 실행하지 않는다.
4. RDS PostgreSQL 18.3 원장은 OCI의 호환 PostgreSQL 18.x로 논리 백업·복원한다.
   Redis의 AOF/RDB·TTL·namespace, mTLS 인증서·권한, 광고/티켓 정책을 보존한다.
5. 정기 외부 백업·복원 시험·디스크 경보를 마련한다. 기존 배포 시 백업만으로
   RDS의 상시 복구 체계를 대체하지 않는다.
6. 별도 복원 환경에서 로그인·게임·정산·지연을 검증하고, 최종 쓰기 중지 구간에서
   데이터를 동기화한다. AWS와 OCI가 서로 다른 DB에 동시에 쓰지 않도록 한다.
7. 현재 클라이언트의 IP 기반 sslip.io 주소는 OCI로 DNS만 돌릴 수 없다.
   고정 주소/도메인·TLS와 앱 endpoint 재배포를 함께 준비한다.
8. 전환 성공 후 AWS EC2와 RDS의 종료·백업 보존을 별도 확인한다. 앱만 이전하고
   RDS를 유지하면 RDS 본체+스토리지 월 약 20.87달러가 남는다.

## 비용과 무료 정책

OCI Cost Analysis의 필터 없는 서비스별 비용 화면에서
**2026-09-01~2026-09-17 누계 SGD 0.00**을 확인했다.
표시 서비스는 Compute, Block Storage, Telemetry, Virtual Cloud Network다.
구독 세부정보 팝업은 항목을 반환하지 않아 무료 전용/PAYG 유형은 확정하지 않았다.

현재 인스턴스의 할당 사양과 볼륨을 늘리지 않고, 전송·백업·모니터링이 무료
범위에 머무른다면 **타이밍 추가 고정 인프라비는 월 0원으로 운영할 가능성이 높다.**
현재 누적 0원은 영구 무료 또는 다음 달 청구액을 보장하지 않는다. 도메인 구매,
추가/한도 초과 저장·백업·전송은 별도다. AWS 월 정상 운영비 약 46.24달러와
비교하는 것이며, AWS도 현재는 크레딧이 적용되고 있다.

2026-09-17 공식 자료에서 확인한 조건:

- 무료 전용 계정 A1 문서는 월 1,500 OCPU시간 / 9,000 GB시간을 명시한다.
  유료 계정 가격표에는 월 3,000 / 18,000시간이 별도로 명시되어 있다.
  현재 1 OCPU/6GB를 730시간 유지하면 730 / 4,380시간으로 두 기준 모두 미만이다.
  계정의 다른 A1 사용량을 합산해야 한다.
- 부트/블록 볼륨은 홈 리전 합계 200GB, 볼륨 백업 합계 5개가 무료 범위다.
  이번에는 정지 인스턴스와 계정 전체의 볼륨 합계를 확인하지 않았다.
- 인터넷 송신 첫 10TB/월은 무료 조건이 있으나, 무료량과 과금 범위는 계정 전체로
  확인해야 한다. 같은 리전 내부 전송은 무료다.
- A1의 상시 무료 배지 부재만으로 유료라고 판단하지 않는다.
- 현재 공식 A1 생성 안내에는 춘천 리전 예외가 있다. 이미 있는 서버가 작동한다는
  사실과 새로 만들 수 있다는 보장은 다르므로 기존 인스턴스를 먼저 삭제하면 안 된다.
- 무료 인스턴스는 낮은 사용량으로 회수될 수 있다. 공식 조건은 7일 동안 CPU p95,
  네트워크 사용률이 모두 20% 미만이고, A1의 경우 메모리도 20% 미만인 경우다.
  현재 짧은 관측만으로 회수 대상 여부를 판정하지 않는다. 외부 백업과 복구 경로가
  필수이며, 인위적인 부하 생성으로 정책을 피하는 방안은 운영 계획에 포함하지 않는다.

무료 혜택이 적용되지 않을 때 A1 1 OCPU/6GB의 공개 USD 컴퓨트 단가 계산은
`(0.01 + 6 × 0.0015) × 730 = $13.87/월`이다. 스토리지·세금은 별도이며
현재 OCI 콘솔의 청구 통화는 SGD이므로 실제 청구 단가와 혼동하지 않는다.

## 출처와 미확인 항목

- [OCI 비용 분석](https://cloud.oracle.com/account-management/cost-analysis?region=ap-chuncheon-1)
- [Oracle Always Free 정책](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)
- [Oracle 가격표](https://www.oracle.com/cloud/price-list/)
- [OCI 네트워크 요금](https://www.oracle.com/cloud/networking/virtual-cloud-network/pricing/)
- [A1 공개 단가](https://www.oracle.com/sg/cloud/compute/arm/what-is-arm/)
- [PostgreSQL 논리 덤프의 호환성](https://www.postgresql.org/docs/18/app-pgdump.html)
- [Ubuntu ARM PostgreSQL 패키지](https://www.postgresql.org/download/linux/ubuntu/)
- [기존 AWS 비용 점검](aws-cost-review-2026-09-17.md)

미확인: 정지 인스턴스의 디스크 내용·기존 자동 실행 설정, OCI 계정 전체 볼륨/백업
합계와 구독 유형, A1 장기 CPU p95, OCI에서의 타이밍 실제 로그인/부하/복구 시험.
