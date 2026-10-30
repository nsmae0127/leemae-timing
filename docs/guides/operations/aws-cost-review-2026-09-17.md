# 타이밍 AWS 비용 점검 — 2026-09-17

## 현재 상태: OCI 이전 완료, AWS 정리는 사용자 직접 진행

Timing 운영과 전체 PostgreSQL·Redis 데이터는 OCI로 이전했고, 새 주소의 앱인토스
`20260917-26`도 출시됐다. QA 상시 환경은 폐지했다. **AWS 자원 정리와 계정 해지는
사용자가 직접 진행한다.** 이번 출시 후 정리 단계에서 에이전트가 AWS 자원을 삭제하거나
변경한 건은 0건이다. 이전 과정에서 QA·운영 writer를 중지한 이력과는 구분한다.
이전·복원 근거는 [실행 기록](oci-three-service-cutover-2026-09-17.md)과
[운영 백업 기록](oci-production-backups.md)에 있다.

2026-09-17 **06:10:19 UTC(15:10:19 KST)** 읽기 전용 CLI 조회에서 확인한 계정
`464899062295`, 서울 `ap-northeast-2`의 잔존 자원은 다음과 같다.

| 사용자 직접 정리 대상 | 확인 상태 |
| --- | --- |
| EC2 `timing` | `i-05cd54fbe7eb33a27`, `t3.small`, **running**, 공인 IP `3.39.21.210`; 구형 앱의 OCI 중계 |
| EC2 루트 EBS | `vol-00c0655d0f3637233`, gp3 30GiB, EC2에 연결됨; 별도 속성 조회에서 `DeleteOnTermination=true` 확인 |
| RDS `timing` | **available**, PostgreSQL 18.3, `db.t4g.micro`, Single-AZ, gp2 20GiB; 삭제 방지 off, 자동 백업 보존 1일 |
| RDS 수동 스냅샷 | `timing-snapshot` 1개, 2026-06-30 생성, available, 할당 크기 메타데이터 20GiB |
| CloudWatch Logs | `RDSOSMetrics`, 저장량 62,038,937바이트, 보존 30일 |

같은 조회에서 서울 EIP·EBS 스냅샷·NAT Gateway·로드밸런서·보존된 RDS 자동 백업은
각각 0개였다. 서울 EC2/RDS 예약 인스턴스도 0개이며, 계정 전역 S3 버킷은 0개였다.
이는 선택한 자원 종류의 조회 결과다. 다른 AWS 리전·Savings Plans·Marketplace 등
계정 전체의 모든 청구 항목이 없다는 증거는 아니다.
집계 원본: `/Users/leemae/oci-migration-staging/aws-retirement-inventory/20260917T061019Z-dwnd6gf8/summary.json`.

**현재 AWS 기본 실행 비용은 계속 월 $46.236(세전·크레딧 전) 수준**이다.
EC2 프로세스를 중지하고 앱을 OCI로 옮겨도 할당된 EC2·RDS·스토리지 비용은 남는다.
수동/보존 백업과 로그 저장료는 이 기본 견적에 추가될 수 있다. 스냅샷의 20GiB 표시는
실제 과금 백업 바이트를 측정한 값이 아니며, 작은 논리 dump 크기로 백업 요금을 추정하지 않는다.
OCI는 현재 A1 1 OCPU/6GB, 부트 볼륨 94GB와 관리형 백업 1개를 무료 한도 안에서
사용한다. **OCI 월 0원 예상과 아직 남은 AWS 비용을 합쳐서 0원이라고 보고하지 않는다.**

사용자 정리 시 확인할 사항:

1. EC2는 **정지와 종료(terminate)가 다르다**. 종료하면 구형 앱의 AWS 중계도 사라진다.
   현재 새 번들은 출시됐지만 개별 실기기 로그인·게임 결과는 아직 확인하지 못했다.
   종료 후 위 루트 EBS가 함께 삭제됐는지 확인한다. 현재 별도 해제할 EIP는 없지만,
   실행 중 EC2의 일반 공인 IPv4도 유료다.
   [EBS 삭제 속성](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/preserving-volumes-on-termination.html),
   [공인 IPv4 단가](https://aws.amazon.com/vpc/pricing/).
2. RDS도 정지로 끝내면 스토리지 비용이 남고 최대 7일 후 자동 재시작한다.
   삭제할 때 최종 스냅샷·자동 백업 보존을 선택하면 저장료가 남을 수 있다.
   기존 `timing-snapshot`은 RDS 삭제와 별개로 남으므로 필요 여부를 따로 결정한다.
   최종 동결 dump, 새 OCI 백업, 첫 OCI 백업의 전체 복원 검증 근거는 AWS 밖에 보존돼 있다.
   [RDS 정지](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_StopInstance.html),
   [RDS 삭제와 백업 선택](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_DeleteInstance.html),
   [보존된 자동 백업의 요금·만료](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_WorkingWithAutomatedBackups.Retaining.html).
3. `RDSOSMetrics` 로그 보존 여부와 정리 후 청구 내역도 확인한다. DB를 지웠다고
   CloudWatch 로그가 즉시 없어지는 것으로 보지 않는다.
   [잔존 요금 점검](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/checklistforunwantedcharges.html).
4. 계정 해지는 사용자 직접 진행한다. AWS가 자원 선삭제를 해지의 필수 조건으로 정한 것은
   아니다. 해지 전 사용분·미납분은 다음 달 최종 청구서에 나올 수 있고, 남은 약정은 계약
   만료까지 청구될 수 있다. 90일 안에 계정을 다시 열면 잔존 자원 요금도 재개될 수 있다.
   [AWS 계정 해지 공식 안내](https://docs.aws.amazon.com/accounts/latest/reference/manage-acct-closing.html).

## 이전 전 분석 기록: 당시 결론

**아래는 2026-09-17 오전 AWS 운영 상태에서 검토한 비교 자료다. 현재 배포 계획이 아니다.**
이후 실제 OCI 이전과 QA 폐지는 위 현재 상태 및 실행 기록을 따른다.

당시 구성의 월 정상 운영 고정비는 **46.236달러(약 71,200원, 아래 환율·세금 가정)**다.
9월 청구서의 누적 사용료 **23.67달러**는 크레딧으로 전액 상쇄되어 조회 시점
청구 예상액은 **0달러**다. 이는 한 달 전체 비용이 계속 0달러라는 뜻이 아니다.
최대 절감 후보인 Lightsail 2GB 통합은 백업 계획 예산을 포함해 **월 13–15달러**로,
크레딧 적용 전 정상 운영비 대비 약 **68–72% 절감**하는 견적이다.

현재 트래픽과 데이터 크기는 작다. CPU 증설이 필요한 상태는 아니며, 비용 절감의
주요 대상은 EC2 인스턴스 크기와 별도 RDS의 고정 비용이다. 이 문서는 읽기 전용
점검 결과와 변경 후보를 기록했다. 이 오전 점검 단계에서는 인스턴스 중지·변경,
DB 이전·삭제, 약정 구매를 수행하지 않았다.

낮은 변경 위험을 우선하면 RDS를 유지하고 EC2를 `t3.micro`로 축소하는 방안을
검증한다. 최대 절감을 우선하면 서울 Lightsail 2GB에 .NET/Caddy/Redis/PostgreSQL을
통합하는 방안을 검증한다. DB 통합 시 자동 백업·시점 복구 등 RDS가 맡던 운영
책임을 직접 부담하며, 단일 호스트 장애의 영향이 커진다.

## 이전 전 실측 구성과 사용량

2026-09-17 오전 KST에 기존 SSH 접속·집계 조회·Safari의 AWS 청구서로 확인했다.

| 항목 | 확인 결과 |
|---|---|
| EC2 | 서울 `ap-northeast-2c`, `t3.small`, x86_64, 2 vCPU / 명목 2GB RAM |
| 디스크 | gp3 30GiB, 루트 파일시스템 약 4.7GiB 사용; gp3 단가는 실제 청구서 확인 |
| 프로세스 | Caddy, Redis, 운영 및 QA .NET 서버가 같은 호스트에서 실행 |
| 호스트 메모리 | `free -m`: 총 1,905MiB, 사용 569MiB, available 1,335MiB, swap 없음 |
| 최근 CPU | 9/9–9/16 일평균 user+nice+system 0.29–0.33%; 10분 구간 최대 4.34% |
| 최근 메모리 | 같은 기간 available 최저 약 1,190MiB |
| 최근 네트워크 | ens5 일평균 송신 0.023–0.062kB/s; 사설 DB 통신 등도 포함하는 호스트 수치 |
| Redis | 데이터 3,277,072바이트, RSS 17,285,120바이트, maxmemory 512MiB, noeviction |
| Redis 내구성 | AOF 사용, 최근 RDB/AOF 작업 정상, evicted_keys=0 |
| PostgreSQL | 별도 서울 RDS, db.t4g.micro Single-AZ, PostgreSQL 18.3, 운영·QA가 같은 DB 사용 |
| RDS 스토리지 | 오전에는 청구에서 gp2 약 20GiB로 역산; 이후 06:10 UTC CLI 조회에서 gp2 20GiB 직접 확인 |
| 공인 IP | 청구서의 374 IP-hours로 상시 1개분 확인 |
| DB 크기 | `pg_database_size`: 9,451,199바이트(약 9.0MiB), 사용자 테이블 14개 |
| 저장 파일 | 릴리스 약 1.2GiB, 원격 백업 약 2.5MiB, Redis 디스크 파일 약 39MiB |

`sar` 기록은 8일 × 하루 144개의 10분 표본이다. 순간 CPU 피크·지연을 입증하지
않으며, 과거 IP 문제나 접속 장애가 있었던 기간의 낮은 수요가 포함될 수 있다.
현재 사용자 수를 미래 수요로 일반화하면 안 된다. 9/17 운영 집계는 당일 조회
시점 기준 이용자 1명/완료 라운드 1회이고, 9/16 분석 자료는 unavailable이므로
이용자 0명으로 취급하지 않는다.

## 월 비용 계산 기준

- 월 730시간, 서울 리전, Linux On-Demand, 약정·프로모션·크레딧 제외.
- 아래 USD는 세전이다. 원화 참고값은 **환율 1달러=1,400원 가정 × 부가세 10%**로
  계산한다. 실시간 환율이나 실제 카드 청구 환율을 뜻하지 않는다.
- 실제 계정 청구서에서 EC2/RDS 클래스·단일 AZ·스토리지 종류·단가와 공인 IP 사용량을
  확인했다. RDS 20GiB는 처음 청구 사용량에서 역산했고 이후 CLI로 확인했다. 새로운 리소스·스냅샷·모니터링·
  지원 플랜을 추가하면 비용도 달라진다.
- 크레딧 잔액·만료일 페이지는 반복 로드에도 빈 화면이어서 확인하지 못했다.
  따라서 크레딧으로 몇 개월을 더 충당할 수 있는지는 확정하지 않는다.

### 실제 9월 청구서 대조

2026-09-17 10:51 KST에 갱신된 청구서의 누적값이며, 월말 예측값이 아니다.

| 항목 | 누적 사용량 | 크레딧 차감 전 USD |
|---|---|---:|
| EC2 t3.small | 372.923시간 × 0.026 | 9.70 |
| EBS gp3 | 15.5 GB-Mo × 0.0912 | 1.41 |
| RDS db.t4g.micro Single-AZ | 373시간 × 0.025 | 9.33 |
| RDS gp2 | 10.361 GB-Mo × 0.131 | 1.36 |
| 공인 IPv4 | 374시간 × 0.005 | 1.87 |
| 합계 | EC2 11.11 + RDS 10.69 + VPC 1.87 | **23.67** |
| 크레딧 | AWS Free Tier 및 Explore AWS 크레딧 | **-23.67** |
| 차감 후 예상 청구액 | 조회 시점 누적 | **0.00** |

CloudWatch, 전송량, Glue, KMS, S3는 이 청구서에서 0.00달러다. NAT Gateway,
로드밸런서, 별도 ElastiCache의 유료 항목은 나타나지 않았다. 비용 0 표기만으로
미사용 자원 목록이 완전히 검증되었다고 볼 수는 없다. 운영비는 이번 달 누적액을
단순 비례하지 않고, 확인한 개별 단가와 730시간으로 계산했다.

### 공식 단가

| 리소스 | 단가 USD | 월 USD |
|---|---:|---:|
| EC2 t3.small | 0.026/시간 | 18.980 |
| EC2 t3.micro | 0.013/시간 | 9.490 |
| EC2 t3a.small | 0.0234/시간 | 17.082 |
| EC2 t3a.micro | 0.0117/시간 | 8.541 |
| EC2 t4g.small | 0.0208/시간 | 15.184 |
| EC2 t4g.micro | 0.0104/시간 | 7.592 |
| EC2 EBS gp3 30GB | 0.0912/GB·월 | 2.736 |
| EC2 EBS gp2 30GB | 0.114/GB·월 | 3.420 |
| 공인 IPv4 1개 | 0.005/시간 | 3.650 |
| RDS PostgreSQL db.t3.micro Single-AZ | 0.028/시간 | 20.440 |
| RDS PostgreSQL db.t4g.micro Single-AZ | 0.025/시간 | 18.250 |
| RDS PostgreSQL gp2 또는 gp3 20GB | 0.131/GB·월 | 2.620 |
| Lightsail Linux IPv4 2GB | 월 정액 상한 | 12.000 |
| Lightsail Linux IPv4 1GB | 월 정액 상한 | 7.000 |

EC2 및 RDS 단가는 AWS 서울 가격 카탈로그의 2026-09-01 effectiveDate 기준이다.
RDS 신규 General Purpose SSD 최소 견적은 20GiB를 사용한다.

### 이전 전 대안별 비교

| 구성 | 월 USD, 세전 | 원화 참고, VAT 포함 | 조건 |
|---|---:|---:|---|
| 기존 AWS 전체 구성 | **46.24** | **약 71,200원** | EC2 18.98 + EBS 2.736 + IP 3.65 + RDS 18.25 + DB 스토리지 2.62 |
| EC2 t3.micro + 현재 RDS | **36.75** | **약 56,600원** | 1GB에서 후보 배포·메모리 검증 필요; 월 9.49달러 절감 |
| 현재 EC2 2GB에 PostgreSQL 통합 | 25.37 + 백업 | 약 39,100원 + 백업 | RDS 제거 후의 정상 운영 비용, 사전 이관·복구 검증 필수 |
| Lightsail 2GB에 전체 통합 | 12 + 백업 | 약 18,500원 + 백업 | 새 호스트 이전, DB 직접 운영 |
| Lightsail 1GB에 전체 통합 | 7 + 백업 | 약 10,800원 + 백업 | 가격 하한 참고; 운영·QA·DB 동거 여유 부족 우려로 우선 추천하지 않음 |

현재 청구 사용량은 공인 IPv4 한 개분이다. 향후 공인 IP를 하나 추가하면
월 **3.65달러(약 5,600원)**가 추가된다. 현재 EC2 EBS는 이미 gp3여서
gp2→gp3 전환을 통한 추가 절감은 없다.
Lightsail 2GB는 60GB SSD, 공인 IPv4 및 월 3TB 전송 허용량을 포함한다.
백업에 별도 월 1–3달러의 계획 예산을 잡으면 Lightsail 통합안은
**월 13–15달러, 약 20,000–23,100원**이다. 이 백업 예산은 측정된 청구액이
아니며 보존량·변경량·요청 횟수에 따라 바뀐다. 인스턴스 스냅샷 단가는
0.05달러/GB·월이고, DB·Redis의 복구 가능한 백업도 함께 필요하다.

인터넷 전송 무료 100GB/월은 AWS 서비스·리전 합산이다. 현재 트래픽 규모에서는
고정비가 지배적이지만, 새 사용자의 라운드 수·접속 시간·리더보드 조회량이
확정되지 않아 DAU만으로 미래 네트워크 요금을 단정하지 않는다.
이전 중 양쪽 자원이 동시에 실행되는 비용과 기존 RDS 보관 스냅샷 비용은
정상 운영 월 견적에 포함하지 않았다.

## 이전 전 검토한 권장 순서와 절감 효과

아래 후보는 검토 이력이다. 실제로는 기존 OCI 서버 통합을 선택했으며 이 순서를 새로 실행하지 않는다.

1. 현재 고정비 46.24달러를 기준으로 절감한다. RDS는 이미 db.t4g.micro Single-AZ라
   단순 클래스 축소 여지가 작다. 크레딧 잔액·만료는 별도로 확인해야 하며,
   현재 누적 청구액 0달러를 영구 무료로 해석하지 않는다.
2. 최소 변경안은 EC2 `t3.small → t3.micro`: 컴퓨트 월 9.49달러 절감.
   QA를 필요할 때만 띄우면 약 90MB의 현재 서비스 메모리를 확보할 수 있으나,
   같은 EC2 내부의 프로세스를 끄는 것만으로 AWS 요금은 줄지 않는다.
   정산·후보 배포·Redis 백업이 겹쳐도 OOM 없이 동작하는지 먼저 검증한다.
   특히 Redis의 512MiB 상한은 현재 데이터 크기와 별개다. 1GB 호스트에서
   데이터 증가·fork·배포 여유를 다시 산정하고 noeviction과 메모리 경보를 유지한다.
3. 최대 절감안은 Lightsail 2GB 통합. RDS 원장 데이터를 PostgreSQL로 그대로
   이전하고 Redis AOF/RDB·운영/QA namespace·mTLS를 보존한다. 독립 백업,
   보존기간, 장애 알림, 복구 시험을 갖춘 뒤 전환한다. 비용만을 위해 DB를
   지우거나 Redis-only로 바꾸지 않는다.
   원본이 PostgreSQL 18.3이므로 대상은 같은 주버전 또는 복원이 검증된 호환
   버전으로 준비한다. 기존 배포 시 백업 외에 정기적인 외부 자동 백업을 확보한다.
4. EC2 유지가 필요하면 현재 2GB EC2에 DB를 통합하는 중간안도 가능하다.
   이후 ARM 이전으로 줄어드는 t3.small→t4g.small 비용은 월 3.80달러 정도라,
   초기에는 마이그레이션 비용 대비 우선순위가 낮다.
5. 디스크 사용량이 작아도 기존 EBS는 용량을 직접 줄일 수 없다. 현재 gp3 30GB를
   신규 15GB 볼륨으로 이관해도 월 절감은 1.368달러 정도이므로 우선순위가 낮다.
   RDS의 gp2와 gp3는 서울 단가가 같아 스토리지 타입 변경만으로 절감되지 않는다.

## 변경 전 확인할 서비스 특성

- 게임은 시작/정지 패킷 시각을 비교하는 구조다. 1ms마다 모든 플레이어를
  돌리는 서버 루프가 아니므로 큰 CPU가 필수는 아니다. 다만 CPU 제한·swap·
  I/O 경합은 판정 지연을 악화시킬 수 있다. 축소 시험에서 WebSocket 왕복 지연,
  p95/p99, CPU 크레딧, OOM, 동시 정산·백업·배포를 관찰한다.
- 2026-07-11의 500명 동시 연결 리허설은 과거 단기 결과이며, 현재 1GB 인스턴스의
  용량 보증으로 사용할 수 없다.
- Redis는 진행도·티켓·리더보드의 영속 저장소다. 캐시 정리처럼 flush하거나
  eviction을 켜는 절감은 부적합하다.
- PostgreSQL은 포인트 원장 역할이며 배포 readiness와 백업 스크립트가 이를
  기대한다. 삭제 또는 Redis-only 전환은 원장·배포·백업 규약까지 바뀌는 작업이다.
- 배포 스크립트 3개가 `linux-x64`를 사용한다. t4g는 ARM용 재빌드와 새 호스트
  이관이 필요하며, 기존 x86 EC2의 단순 타입 변경으로 처리할 수 없다.
- 현재 공인 IP는 자동 할당이며 sslip.io 주소가 앱에 들어간다. 오늘 stop/start로
  실제 주소 변경과 앱 복구 배포가 있었다. 축소·이전 전에 고정 주소/도메인
  계획을 세우고, 필요하면 앱 배포까지 포함한다. EIP와 자동 공인 IPv4는 같은
  기본 단가지만, 새 EIP 연결도 현재 IP를 바꾸므로 바로 붙여서는 안 된다.
- Spot 또는 야간 서버 중지는 영구 WebSocket과 진행 중 라운드를 끊는다.
  현재 요청의 절감 후보로 추천하지 않는다. 장기 약정은 최종 구성을 정한 후 검토한다.

## 근거

- 로그인된 [AWS 청구서](https://us-east-1.console.aws.amazon.com/billing/home#/bills), 2026년 9월 서비스별 상세
- [AWS EC2 서울 공식 가격 카탈로그](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/ap-northeast-2/index.json)
- [AWS RDS 서울 공식 가격 카탈로그](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/current/ap-northeast-2/index.json)
- [EC2 과금·CPU 크레딧·전송 요금](https://aws.amazon.com/ec2/pricing/on-demand/)
- [RDS PostgreSQL 요금](https://aws.amazon.com/rds/postgresql/pricing/)
- [공인 IPv4 요금](https://aws.amazon.com/vpc/pricing/)
- [Lightsail 요금·백업·전송 허용량](https://aws.amazon.com/lightsail/pricing/)
- [EBS 용량 축소 제한](https://docs.aws.amazon.com/ebs/latest/userguide/ebs-modify-volume.html)
- [배포 구조](aws-deploy.md), [당일 주소 복구](ec2-endpoint-recovery-2026-09-17.md)
- [DB 역할](../../architecture/database.md), [기존 부하 시험](launch-readiness.md)
- 호스트 IMDS의 타입·리전, `free`, `df`, `sar`/`sadf`, `systemctl show`,
  Redis INFO, 읽기 전용 PostgreSQL 크기 집계, 기존 게임 지표 보고 스크립트.
