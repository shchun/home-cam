---
layout: default
title: 서비스 주소와 배포 구조
---

> v0.2 (2026-12-16): 현재 구현은 [원격 대기와 자동 촬영](remote-standby.html)을 참고하세요. 아래에는 이전 MVP 시점의 제약과 이력이 포함됩니다. 현재는 인증된 외부 시청을 허용하고 서버 중계를 자동 시작합니다.

# 서비스 주소와 배포 구조

## 전용 호스트 이름

- Hermes: https://chat.precipi.com
- Home Cam: https://homecam.precipi.com/home-cam/

두 호스트 이름은 같은 VM의 같은 IP를 가리키며, 모두 HTTPS 443번 포트를 사용한다. Caddy가 TLS의 서버 이름 및 HTTP Host를 기준으로 요청을 각 서비스에 전달한다.

Home Cam의 내부 프로세스는 127.0.0.1:8660에서 동작한다. 8660을 외부에 공개하지 않는다. 새 호스트 이름은 기존 Route53 호스팅 영역에 A 레코드로 등록하고, HTTPS 인증서는 Caddy가 관리한다.

## 기존 주소에서 Hermes가 보였던 이유

초기 배포는 chat.precipi.com/home-cam/ 경로를 사용했다. 서버에서는 Home Cam HTML을 반환했지만, 기존 Hermes PWA는 루트 범위의 서비스워커와 탐색 폴백을 사용한다. 기존에 Hermes를 사용한 브라우저에서는 이 폴백이 Home Cam 경로도 가로채 Hermes 화면을 표시할 수 있다.

최초 검증은 기존 서비스워커가 없는 새 브라우저에서 수행해 이 조건을 놓쳤다. Home Cam을 별도 호스트 이름으로 옮겨 브라우저 origin을 분리했다. 캐시 삭제나 Hermes 서비스워커 제거를 사용자에게 요구하지 않는다.

이전 chat 호스트의 Home Cam 경로는 이전 APK 연결의 임시 호환 경로이며, 웹 시청에는 위의 전용 주소를 사용한다.

## 운영상 의미

- 브라우저는 서로 다른 호스트 이름을 별도 origin으로 취급한다.
- 두 서비스의 서비스워커와 호스트 전용 로그인 쿠키는 분리된다.
- VM의 CPU·메모리·네트워크와 Caddy 프로세스는 공유한다. 호스트 이름을 나눠도 VM 장애까지 분리되는 것은 아니다.
- Home Cam은 자체 시청 비밀번호와 카메라 토큰을 사용한다.
- 기존 Hermes 인증과 웹 루트는 유지한다.
- 공유기 포트 포워딩과 새 공개 포트 개방은 하지 않는다.

## 참고

- [Workbox 서비스워커 범위와 수명 주기](https://developer.chrome.com/docs/workbox/service-worker-lifecycle)
- [Caddy HTTPS 설정](https://caddyserver.com/docs/quick-starts/https)
