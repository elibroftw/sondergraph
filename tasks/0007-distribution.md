---
id: 0007
title: Distribution — single-file publish, Docker, desktop shell
status: in-progress
priority: medium
labels: [packaging, distribution, desktop]
dependencies: [0001]
created: 2026-10-19
---

## Implemented and tested

- [x] Self-contained .NET API sidecar with a Tauri 2 desktop shell. Native AOT remains deferred.
- [x] [Windows portable build](../desktop/build-windows.ps1) with both local and HTTPS
      workspace choices. WebView2 prerequisite documented in the README.
- [x] Windows ARM64 local startup check through the real webview with `--check-local`.
      The release launcher was approximately 3 MB and its .NET sidecar 116 MB.
      One empty-workspace check took 1.4 seconds including teardown. This is a smoke test,
      not a cold-start benchmark.
- [x] [Dockerfile](../Dockerfile) with a non-root runtime and persistent workspace.
      [Ansible, Infisical and Caddy instructions](../deploy/README.md) for AlmaLinux 10.
- [x] [Container tests](../tests/hosted.mjs) for authentication, isolation, restart
      persistence and cross-container lock contention on a Docker-managed volume.
- [x] [Headless HTTPS test](../web/tests/browser.mjs) with Caddy, login, contact edits,
      notes, navigation and logout.
- [x] [Family community](../deploy/community.md) with [Docker isolation checks](../tests/community-hosted.mjs)
      and [headless signup tests](../web/tests/community.mjs) using simulated WhatsApp and Facebook.

- [x] [Hub](../deploy/hub.md) creation, session isolation, OTP quotas, CSV upload
      and PostgreSQL recovery in [the hub integration test](../web/tests/hub.mjs).
- [x] Android debug APK and [bundled offline UI checks](../web/tests/mobile.mjs).

## Before a public release

- [ ] Test a real custom domain, certificate issuance, alias removal and loss of DNS
      ownership. Add ongoing ownership validation, tenant storage limits, monitoring,
      abuse response, data export and account deletion before opening registration.
- [ ] Test a complete PostgreSQL restore including point-in-time recovery, interrupted
      writes, production-scale imports, latency, failover and backup alerting.
- [ ] Test the Android APK on devices, including external storage and recovery after
      an interrupted save. Prepare a signed AAB, release key management and Play internal testing.
- [ ] Generate the [iOS project](../mobile/README.md) on macOS. Build and test on
      physical iPhones, finish Files integration, signing, icons and TestFlight.
- [ ] Complete mobile privacy, account and content review, accessibility testing,
      screenshots, support information and store listings.

- [ ] Verify OTP delivery and Facebook Login with real accounts on the family hostname.
      Exercise account recovery, lost phone and administrator replacement procedures,
      and review privacy, abuse limits and provider costs before inviting the wider family.
- [ ] Test an actual AlmaLinux 10 deployment with Infisical, SELinux enforcing, the
      production bind mount, DNS, TLS, key rotation, upgrade and backup restoration.
      Verify locking between the host CLI and the container on the target filesystem.
- [ ] Exercise the Windows desktop against a trusted HTTPS deployment, including invalid
      credentials, expired sessions, server outages and reconnecting. Test interruption
      during startup and abrupt termination for orphaned sidecars.
- [ ] Build, sign and test Windows ARM64/x64 installers with a WebView2 bootstrapper.
      Verify Linux WebKitGTK packaging and macOS signing and notarization for both binaries.
- [ ] Publish versioned multi-architecture Docker images, portable archives and checksums
      through CI. Include source, licensing information and third-party notices. Plan
      runtime patch rebuilds for both Docker and self-contained binaries.
- [ ] Produce and smoke-test a single-file CLI for each supported target. Measure
      cold-start time and size on clean machines. Evaluate trimming and AOT separately.
- [ ] Add an automated guard against the shell referencing Core or spawning the CLI.
      Review each hosting mode's threat model before broad public exposure. The personal
      server assumes one trusted owner. The family server separates applicants, approved
      members and the founder.
