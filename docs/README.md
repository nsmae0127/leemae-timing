# 타이밍 문서

이 디렉터리에는 현재 구현과 함께 유지해야 하는 설계, 개발, 운영 문서를 주제별로 정리합니다.
전체 프로젝트 구조는 [폴더 안내](../00_폴더안내.txt)를 참고합니다. 게임 심의·저작권 원본은 `Local/Records/`, 스토어 이미지·홍보 자료는 `Local/Assets/`, iOS 출시 원본은 `Local/iOS/Releases/`에 보관하며 모두 Git에서 제외합니다.

## 문서 분류

- [아키텍처](architecture/README.md): 서버 패킷 처리, WebSocket 규격, 데이터 저장 구조
- [게임 디자인](game-design/README.md): 스테이지 밸런스와 칭호 설계
- [개발 가이드](guides/development/README.md): 서버와 웹 클라이언트 실행, 부하 테스트
- [운영 가이드](guides/operations/README.md): 현재 OCI·iOS 운영과 과거 출시 기록
- [앱인토스 연동](integrations/apps-in-toss/README.md): Toss Login과 mTLS 운영 절차
- [브랜드 원본](assets/brand/README.md): 앱 아이콘과 스토어 이미지 원본

## 저장소에 포함하지 않는 자료

- 게임물 등급분류 제출 ZIP, 동영상, 증명서
- 프로그램 저작권 등록용 소스 복제물
- 앱인토스 스토어 등록용 최종 스크린샷
- 외부 서비스 문서의 원문 복사본

문서를 이동하거나 이름을 변경할 때는 이 인덱스와 문서 간 상대 링크를 함께 갱신합니다.
