---
layout: default
title: Google 계정 로그인 설정
---
# Google 계정 로그인 설정

현재 상태: 사용자가 Quick Cam 프로젝트의 웹 클라이언트를 발급했고 운영 서버에 등록했다. 실제 Google 로그인 버튼 표시와 CSP 오류 없는 로딩을 확인했다. 소유자 계정으로 실제 로그인하고 영상이 표시되는지 확인하는 단계이며, 전환 중에는 기존 비밀번호 로그인도 유지한다.

## Google에서 한 번 설정할 항목

1. [Google Auth Platform](https://console.cloud.google.com/auth/clients)을 열고 사용할 Google 계정으로 로그인한다.
2. Home Cam용 프로젝트를 새로 만들거나 사용할 프로젝트를 선택한다.
3. Google Auth Platform의 브랜딩을 설정한다. 앱 이름은 Home Cam, 지원·연락 이메일은 소유자 이메일을 사용한다.
4. 개인 Gmail 계정이면 대상은 외부 사용자로 설정한다. 테스트 상태를 사용하면 소유자 계정을 테스트 사용자로 추가한다.
5. 클라이언트 만들기에서 앱 유형은 **웹 애플리케이션**을 선택한다.
6. 승인된 JavaScript 원본에 다음 주소를 추가한다. 뒤에 경로를 붙이지 않는다.

```text
https://homecam.precipi.com
```

현재 구현은 JavaScript 콜백 방식이므로 별도의 리디렉션 URI나 클라이언트 보안 비밀번호는 사용하지 않는다. 생성된 **클라이언트 ID**만 서버 설정에 필요하다. 클라이언트 보안 비밀번호를 채팅이나 Git에 올리지 않는다.

브랜딩에서 도메인이 필요하면 소유한 precipi.com을 사용한다. 이 앱은 로그인에 필요한 기본 신원 확인만 사용하며 Gmail·Drive 등의 데이터 접근 권한을 요청하지 않는다.

## 서버 설정

실제 값은 비공개 .env에 설정한다.

```text
HOME_CAM_GOOGLE_CLIENT_ID=<web-client-id>.apps.googleusercontent.com
HOME_CAM_GOOGLE_ALLOWED_EMAILS=<owner-gmail-address>
HOME_CAM_PASSWORD_LOGIN_ENABLED=true
```

Google 로그인으로 실제 영상 시청까지 검증한 후 비밀번호 로그인을 끄려면 마지막 값을 false로 바꾼다. Google 클라이언트 또는 허용 계정이 없는 상태에서 모든 로그인 방법을 끄면 서버는 시작을 거부한다.

허용 계정은 서버에만 둔다. 공개 auth-config API에는 웹 클라이언트 ID와 로그인 방법의 활성 여부만 표시한다. 계정을 추가하려면 서버의 허용 목록에 명시적으로 추가한다.

## 검증과 인증 경계

- Google 공식 Node.js 인증 라이브러리로 서명과 대상 클라이언트 등을 검증한다.
- issuer·audience·만료·이메일 검증 및 허용 계정 목록을 확인한다.
- 이메일 기준 허용은 Google이 주소 소유권을 보증하는 Gmail·Workspace 계정만 지원한다.
- 같은 origin의 요청, 임시 nonce 쿠키, ID 토큰의 nonce, 일회성 challenge를 검사한다.
- 성공 후 기존 HttpOnly·Secure·SameSite 세션으로 전환한다. Google ID 토큰을 저장하거나 카메라 토큰으로 사용하지 않는다.
- 위조·만료·다른 앱의 토큰, 다른 계정, nonce 불일치·재사용·동시 재사용을 차단하는 서버 테스트를 통과했다.
- 실제 Google 로그인과 휴대폰 계정 선택은 유효한 웹 클라이언트 ID로 추가 검증해야 한다.

## 운영 반영 확인

2026-12-16: Google 로그인을 운영 서버에 활성화했다. 공개 설정은 클라이언트 ID와 활성 여부만 제공하고 허용 계정은 서버 환경 설정에 둔다. Google SDK가 실제 버튼을 표시하는지 확인하는 브라우저 테스트를 통과했다. 서버 테스트 12개와 의존성 취약점 검사도 통과했다.

소유자의 실제 계정 선택과 Google의 로그인 승인은 테스트 코드가 대신 수행하지 않는다. 실계정 로그인 후 영상 시청의 사용자 확인이 남아 있다. 버튼 준비를 위한 Google SDK 로딩은 기존 세션의 카메라 연결을 막지 않도록 병렬 처리한다.

## 공식 문서

- [Google 로그인 클라이언트 설정](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid)
- [서버 ID 토큰 검증](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token)
