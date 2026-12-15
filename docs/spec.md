---
layout: default
title: Home Cam 초기 MVP 사양
---

> v0.2 (2026-12-16): 현재 구현은 [원격 대기와 자동 촬영](remote-standby.html)을 참고하세요. 아래에는 이전 MVP 시점의 제약과 이력이 포함됩니다. 현재는 인증된 외부 시청을 허용하고 서버 중계를 자동 시작합니다.

# Home Cam 초기 MVP 사양

작성: 2026-12-15 · 버전: 0.1 · 상태: 첫 실기기 영상 수신 확인

## 목표

사용하지 않는 Android 단말의 후면 카메라를 CCTV처럼 사용한다. 카메라 APK를 직접 설치하고, 다른 기기의 웹브라우저에서 인증 후 실시간 영상을 본다. 첫 MVP의 성공 기준은 **갤럭시탭 화면 미리보기와 웹 화면에 실제 카메라 영상이 동시에 표시되는 것**이다.

## 확정 범위

| 항목 | 초기 사양 |
|---|---|
| 카메라 기기 | Galaxy Tab, 연결된 실기기 SM-X820 / Android 17(API 37) 확인 |
| 앱 | 네이티브 Android APK 직접 설치, Play Store 배포 없음 |
| 앱 지원 기준 | Android 8.0(API 26)+, target SDK 36; 실제 호환성은 기기별 검증 |
| 영상 | 후면 카메라, 640×480 / 15fps 요청, 실제 해상도·프레임률은 기기에 따라 협상 |
| 단말 화면 | 촬영 미리보기와 전송 상태, 시작·중지 |
| 웹 | VM에서 제공하는 HTTPS 뷰어, 연결 상태, 전체 화면, 다시 연결, 로그아웃 |
| 인증 | 시청 비밀번호 → HttpOnly/Secure/SameSite 쿠키, 카메라는 별도 장기 무작위 토큰 |
| 동시 연결 | 카메라 1대와 시청 브라우저 1개 |
| 네트워크 | 같은 Wi-Fi의 사설 IPv4 통신을 우선 지원 |
| 화면/백그라운드 | 앱을 전면에 유지, 화면 켜짐 유지; 앱이 가려지면 촬영·연결 중단 |
| 저장 | 영상·오디오 파일 저장 없음, 비밀번호/카메라 토큰을 앱에 영구 저장하지 않음 |
| 배포 | 프론트와 시그널링은 기존 VM의 독립 서비스, 문서는 GitHub Pages의 docs/ |

## 구조

```text
Galaxy Tab APK ── WSS / 카메라 토큰 ──┐
                                     ▼
                          VM: Home Cam 독립 서비스
                          HTTPS 프론트 + 인증 + 시그널링
                                     ▲
다른 기기의 브라우저 ── HTTPS/WSS ────┘
        ▲
        └──── WebRTC 암호화 영상 / 같은 Wi-Fi ──── Galaxy Tab
```

웹 시청 주소는 https://homecam.precipi.com/home-cam/ 이다. 기존 Hermes와 호스트 이름을 분리해 서비스워커 충돌을 방지한다. 자세한 내용은 [배포 구조](deployment.html)를 참고한다.

VM은 로그인과 SDP/ICE 연결 정보만 중계한다. 실제 영상은 단말과 브라우저 사이에서 WebRTC로 전송한다. STUN/TURN 서버를 사용하지 않으며 공유기의 포트를 열지 않는다. 시그널링은 공개 IPv4/IPv6·relay·srflx 후보를 제거하고 사설 IPv4 및 브라우저의 mDNS host 후보만 전달한다.

같은 Wi-Fi는 운용 조건이다. 서로 라우팅 가능한 다른 사설망·VPN까지 암호학적으로 구분하는 기능은 없다. AP 격리, 게스트 Wi-Fi, VLAN 방화벽에서는 연결이 실패할 수 있다. 외부 접속은 이번 MVP의 보장 범위가 아니다.

## 기술 선택

- Android: Java 17 + Android Camera2를 이용하는 WebRTC SDK, SurfaceViewRenderer로 로컬 미리보기.
- Android WebRTC: io.github.webrtc-sdk:android:150.7871.10. Google 공식 Android 바이너리가 아닌 제3자 사전 빌드 배포판임을 명시한다.
- 신호 연결: OkHttp WebSocket, 표준 HTTPS/WSS 인증서 검증 유지.
- VM: Node.js + ws, 정적 HTML/CSS/JavaScript, Caddy가 TLS 종료 및 전용 경로 프록시.
- 문서: Markdown/Jekyll, GitHub Pages의 main 브랜치 /docs.
- 초기 검토한 단말 내 HTTPS/JPEG 서버 대신, 사용자의 VM 프론트 요구에 맞춰 WebRTC를 선택했다. 브라우저의 사설 IP 직접 HTTP 호출·혼합 콘텐츠·단말 자체 인증서 설치를 피할 수 있다.

## 인증과 보안 경계

- 웹 로그인에는 최소 12자 비밀번호, 카메라에는 최소 24자 무작위 토큰을 설정한다.
- 로그인 세션 유효기간 8시간. 로그아웃 시 현재 시청 소켓도 종료한다.
- 잘못된 비밀번호는 전체 서비스 기준 1분 10회 제한한다. 소규모 개인 MVP의 단순 정책으로, 다른 사용자의 시도도 잠시 막힐 수 있다.
- WebSocket Origin 검사, 메시지 크기 및 빈도 제한, 역할별 SDP 타입 검사를 적용한다.
- 서버는 VM 루프백에만 바인딩하고 Caddy의 HTTPS 경로로만 접근한다.
- 비밀값은 별도 .env 파일에 보관하며 GitHub와 Pages에 올리지 않는다.
- 카메라 토큰을 가진 주체는 카메라로 가장할 수 있다. 유출 시 서버 설정에서 교체해야 한다.
- 녹화·오디오·분석·외부 미디어 서비스 전송 기능은 없다.

## API와 연결 순서

| 경로 | 역할 |
|---|---|
| GET /home-cam/ | 로그인 및 뷰어 HTML |
| POST /home-cam/api/login | 비밀번호 확인 후 세션 쿠키 발급 |
| POST /home-cam/api/logout | 세션과 활성 시청 연결 폐기 |
| WSS /home-cam/ws/camera | Authorization: Bearer 카메라 토큰 |
| WSS /home-cam/ws/viewer | 세션 쿠키와 동일 Origin 검사 |
| GET /health | 내부 헬스 체크 |

1. APK에서 HTTPS 서버 주소와 카메라 토큰을 입력하고 촬영 시작.
2. 카메라 권한을 허용하면 단말 미리보기가 표시되고 WSS 대기.
3. 브라우저에서 비밀번호로 로그인.
4. 서버가 카메라에 viewer-ready를 알리면 카메라가 ICE 후보 수집 후 후보를 포함한 WebRTC offer 생성.
5. 브라우저도 ICE 후보를 수집해 answer에 포함한다. 서버가 사설망 후보만 남겨 중계한 후 직접 영상 전송.
6. 앱 중지/백그라운드 전환/로그아웃/연결 종료 시 리소스 정리.

## Android 실행 제약

화면이 꺼진 상태의 지속 촬영은 이번 버전에서 지원하지 않는다. Android의 camera foreground service는 CAMERA 런타임 권한과 서비스 유형 선언이 필요하며, Android 14 이상에서는 앱이 백그라운드에 있을 때 시작할 수 있는 경우가 제한된다. 별도 기능으로 설계하고 해당 갤럭시탭에서 검증한 후 제공한다.

현재 앱은 target SDK 36이다. Android 17에서 target 37 이상으로 올릴 경우 ACCESS_LOCAL_NETWORK 권한 선언·런타임 요청을 추가해야 한다. 현재 target 36은 INTERNET 권한으로 로컬 네트워크 접근을 허용하는 호환 동작을 사용한다.

## 완료 확인표

- [x] APK 설치 및 카메라 권한 부여
- [x] 단말 화면 미리보기
- [x] 잘못된 인증으로 영상 연결 차단
- [x] VM 웹 로그인 및 실제 영상 표시
- [x] 브라우저 수신 프레임 증가와 연결 통계 확인
- [x] 웹 전체 화면, 다시 연결·로그아웃 확인
- [x] GitHub 소스 업로드 및 docs/ Pages 확인

최종 검증 결과는 [검증 기록](validation.html)에 별도 기록한다.

## 다음 범위

화면 꺼짐·백그라운드 촬영, 파일 녹화, 오디오, 다중 카메라/시청자, 외부 접속·TURN, 움직임 감지, 알림, 자동 재연결, 장시간 발열·배터리 최적화는 후속 범위다.

## 근거 문서

- [WebRTC 연결 및 시그널링](https://webrtc.org/getting-started/peer-connections)
- [Android 카메라 foreground service 제약](https://developer.android.com/develop/background-work/services/fgs/service-types#camera)
- [Android 로컬 네트워크 권한](https://developer.android.com/privacy-and-security/local-network-permission)
- [Android WebRTC 바이너리 배포판](https://github.com/webrtc-sdk/android)
- [GitHub Pages 게시 소스](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

## 호환 모드: 인증된 VM 경유 영상

갤럭시 Chrome에서 같은 Wi-Fi의 직접 WebRTC 연결이 성립하지 않는 경우를 위해, 웹에서 명시적으로 선택하는 호환 모드를 추가했다.

| 항목 | 사양 |
|---|---|
| 시작 | 로그인 후 ‘호환 모드로 보기’ 버튼 |
| 전송 | APK → WSS → 사용자 VM → WSS → 브라우저 canvas |
| 영상 | JPEG 연속 프레임, 640×480 캡처 기준, 최대 약 5fps |
| 회전 | 프레임의 방향 정보를 브라우저에서 적용 |
| 인증 | 기존 카메라 토큰 및 시청 세션 사용 |
| 네트워크 제한 | Caddy가 확인한 두 접속의 외부 IP가 같아야 중계 허용 |
| 버퍼 | 단말과 VM에서 전송 대기량이 많으면 프레임을 버려 최신 영상 우선 |
| 종료 | 로그아웃·시청 연결 종료 시 JPEG 인코딩 및 중계 중지 |
| 저장 | 앱·VM에서 영상 파일을 생성하지 않음 |

호환 모드는 영상을 VM이 받아 전달하므로 기존 ‘VM은 연결 정보만 중계’ 구조의 예외다. 전송 구간은 각각 TLS로 암호화되지만 VM에서는 JPEG 프레임 내용에 접근할 수 있다. 기본 WebRTC와 달리 VM의 네트워크 트래픽이 추가로 사용된다.

외부 IP 일치는 가정용 공유기에서 같은 인터넷 출구인지 확인하는 제한이며, 같은 SSID나 동일 물리 Wi-Fi를 증명하지는 않는다. VPN·모바일 데이터·서로 다른 출구를 사용하는 경우 호환 모드가 거부될 수 있다. 공개 외부 시청 기능은 별도 제공하지 않는다.
