---
layout: default
title: 원격 대기와 자동 촬영
---
# 원격 대기와 자동 촬영 — v0.2

2026-12-16

집 밖에서 웹페이지를 열어 인증하면 탭의 카메라를 켜고 토끼를 볼 수 있도록 서버 중계를 기본 시청 경로로 사용한다.

## 이용 흐름

1. 탭에서 서버 주소와 카메라 토큰을 입력하고 **원격 대기 켜기**를 한 번 누른다.
2. 카메라 권한을 허용하고 대기 상태 알림을 확인한다.
3. 탭은 카메라를 닫아 둔 채 서버 연결을 유지한다.
4. 웹에서 로그인해 시청을 시작하면 카메라를 열고 약 5fps로 영상을 중계한다.
5. 시청 종료·웹 탭 닫기·시청 연결 종료 시 카메라 장치를 해제한다.
6. 앱이나 알림의 **원격 대기 중지**로 서비스 자체를 종료할 수 있다.

시청 기기는 다른 Wi-Fi 또는 모바일 데이터를 사용할 수 있다. 이전의 같은 외부 IP 제한을 해제했다. 시청자는 허용된 Google 계정으로 로그인하며 카메라 토큰·HTTPS/WSS 인증은 유지한다. 비밀번호 로그인은 제거했다. 영상은 사용자 VM을 경유하며 서버 트래픽을 사용한다.

## Android 실행 조건

일반 앱이 완전히 종료된 상태에서 웹 요청만으로 camera foreground service를 시작하는 것은 Android에서 제한된다. 탭에서 앱이 보이는 동안 한 번 원격 대기를 시작해야 한다. 서비스는 지속 알림과 중지 버튼을 제공한다.

화면을 끄거나 다른 앱으로 이동해도 원격 대기를 유지하도록 구성했다. 카메라는 대기 중 닫아 두고 인증된 시청 요청이 있을 때만 연다. 실제 갤럭시탭 검증 결과는 [검증 기록](validation.html)에 기록한다.

재부팅·강제 종료·앱 데이터 삭제·원격 대기 중지 이후에는 탭에서 다시 원격 대기를 켜야 한다. 카메라 토큰은 서비스 메모리에만 보관한다.

대기 서비스는 CPU wake lock을 사용하므로 장시간 사용에는 전원 연결을 권장한다. 수시간·수일의 Doze·절전·네트워크 복구 안정성은 별도 검증 대상이다.

## 구현과 검증

- CameraStandbyService: foreground service, 상태 알림, 중지, wake lock 수명 관리.
- RemoteCameraSession: 대기용 WSS, 요청에 따른 Camera2 시작·해제, 서버 재연결.
- JpegRelay: 실제 시청 중에만 JPEG 인코딩, 약 5fps 및 전송 대기량 제한.
- 웹: 로그인 세션 확인 후 서버 중계 자동 시작. 별도 모드 선택 불필요.
- 서버: 인증된 시청자만 카메라 활성화. 대기 연결과 실제 촬영을 구분.
- 서버 테스트 7개와 APK 빌드·lint 통과. SM-X820 / Android 17에서 대기 중 카메라 꺼짐, 백그라운드와 화면 꺼짐 상태의 웹 원격 촬영, 로그아웃과 웹 탭 닫기 후 카메라 종료를 검증했다.

## 공식 근거

- [Android camera foreground service 제약](https://developer.android.com/develop/background-work/services/fgs/service-types#camera)
- [백그라운드 시작 및 while-in-use 권한](https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start)
