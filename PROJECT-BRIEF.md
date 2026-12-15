# Home Cam

Retired Android device as a private camera, viewed in a web browser.

## Owner request
- Start a new, independent project and Orca agent in C:/projects/home-cam.
- Camera device is Android.
- No Play Store publication needed; distribute/install APK directly.
- Initial concept: camera APK plus browser viewer on the same Wi-Fi.
- Initial scope: live rear-camera video, connection status, full-screen viewer, password-protected access. Investigate WebRTC as an option; verify current official documentation before choosing implementation.
- External access, motion detection, recording and alerts are later possibilities, not first-MVP requirements.

## Implementation guidance
Inspect available Android/web build tools, choose a small maintainable stack, and proceed toward a runnable first MVP. Determine how background/screen-off camera use works on the target Android versions instead of promising unsupported behavior. Keep camera access authenticated and local-network-only initially; do not open router ports or expose a feed publicly. Do not modify LottoMachine, PickDoll or shared devices without coordinating existing use. The exact camera device model is not yet specified; continue independent implementation work and ask only when it becomes necessary.

## Context
Owner wants a new field, rather than another lottery/picking app. This is a separate project from C:/projects/lotto-machine. Current task is creating the new workspace and separate Orca agent with this brief.
