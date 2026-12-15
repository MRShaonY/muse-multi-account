# Muse Multi Mirror — Android APK (sideload only, no Play Store)

Thin WebView wrapper around the laptop's Browser Mirror page
(`http://<laptop>:4780/mirror`). Enter the laptop URL once, pair with your
Muse Multi ID + one-time code from the laptop, then control the same
accounts. The phone never receives Muse cookies/logins — commands execute
on the laptop tile (see `../mirror/PROTOCOL.md`).

## Install the debug APK

Copy `Muse-Multi-Mirror-debug.apk` to the phone, tap it, allow
"install unknown apps" for your file manager, install. Phone and laptop on
the same Wi-Fi, or both on Tailscale (use the laptop's Tailscale IP).
Muse Multi must be running and logged in on the laptop.

## Build it yourself

Needs JDK 17 + Android SDK (platform 34, build-tools 34) + Gradle 8.7.

```bash
export ANDROID_HOME=$HOME/Android/Sdk   # your SDK path
cd android
gradle assembleDebug
# APK: app/build/outputs/apk/debug/app-debug.apk
```

Or open the `android/` folder in Android Studio → Run / Build APK.
No AndroidX, no third-party dependencies — one Java file
(`app/src/main/java/com/exandata/musemulti/MainActivity.java`).
Cleartext HTTP is allowed for the LAN mirror; outside home use
Tailscale or a Cloudflare Tunnel (HTTPS), never raw port-forwarding.

VM note: Gradle daemon died under VM RAM pressure, so the delivered APK was built with build-apk-manual.sh (aapt2/javac/d8/zipalign/apksigner, JDK17 + SDK34 in ~/android-toolchain). Same source; Android Studio/Gradle build remains the normal route.

## QA packaging (v1.0.32+)

versionName = desktop version, versionCode = 1000 + patch (1.0.32 -> 1032).
minSdk 26 / targetSdk 34 are in the manifest `<uses-sdk>` AND the manual
build's aapt2 link flags; permissions are INTERNET + (v1.0.43+) REQUEST_INSTALL_PACKAGES for in-app self-update (below). QA APKs are signed
with one stable QA key (keystore outside the repo, never committed), cert
SHA-256 `017f8d3db04aebf5ff167e97dacb529ad22aa948445a6a969973a05c07f6fa06` — verify with `apksigner verify --print-certs`. First
install over a differently-signed local build needs that test build
uninstalled first (your call); later QA upgrades use `adb install -r`.

## Offline behaviour + emulator vs real phone (v1.0.33+)

If the laptop server is off/unreachable, Connect shows plain
"Server unreachable / সার্ভার পাওয়া যাচ্ছে না" + Retry and it STAYS
(failed main navigation is tracked; the error clears only after a
confirmed successful load). The URL field stays editable — fix it and
tap Retry. Loads that don't finish in ~8s surface the same Retry.

Emulator: `http://10.0.2.2:4780/mirror` — 10.0.2.2 is the emulator's
alias for the host PC loopback, so it reaches the localhost-only server
with LAN OFF in laptop Settings. Real phone: the APK hides the emulator
URL; turn LAN ON in Settings, same Wi-Fi, allow Private networks if
Windows Firewall asks, enter the Wi-Fi URL shown in Settings.
versionName 1.0.33 / versionCode 1033 (1000+patch), same QA signer —
`adb install -r` upgrades in place.

## In-app self-update (v1.0.43+)

On launch/resume the app checks GitHub releases
(`MRShaonY/muse-multi-account`, latest release) for a
`Muse-Multi-Mirror-<version>-qa.apk` asset plus its `.sha256` asset —
future releases must attach both. It shows current vs available version,
downloads in-app with progress, verifies the published SHA-256 AND the
pinned QA signer cert AND package AND a strictly greater versionCode
(any mismatch/downgrade is refused and the candidate deleted), keeps the
previous APK in app `updates/` storage for rollback, then installs via
PackageInstaller. Pairing token, drafts and cache are preserved (same
package + signer upgrade). The mirror page Controls tab has an
'Update app' button (JS bridge inside the APK; plain note in a browser).

Permission note: this adds `REQUEST_INSTALL_PACKAGES` (INTERNET already
present). Android still asks once to allow unknown-app installs for this
app (in-app guidance EN/বাংলা) and confirms every install — no silent
install. Zero-tap alternatives: Play internal testing ($25 one-time dev
account, policy/review, Play App Signing, tester opt-in once, then
auto-update) or MDM/device-owner (silent install, but full provisioning
+ per-device cost/complexity). In-app update is 1–2 taps per update.
