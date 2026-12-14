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
