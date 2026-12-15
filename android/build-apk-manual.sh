#!/bin/sh
# Manual QA APK build (no Gradle). Packaging rules (v1.0.32+):
# - versionName = desktop package.json version; versionCode = 1000 + patch
#   (1.0.32 -> 1032), monotonic and above every earlier local build.
# - minSdk 26 / targetSdk 34 in BOTH the manifest <uses-sdk> and the
#   aapt2 link flags, so `aapt dump badging` reports sdkVersion/targetSdkVersion
#   (missing values imply target < 4 and legacy permissions).
# - Signed with ONE stable QA keystore kept OUTSIDE the repo at
#   ~/workspace/user/muse-multi-qa.keystore (password in the sibling .pass
#   file, mode 600). Never commit the keystore or password. Same key every
#   release => `adb install -r` upgrades work. QA/sideload only, not Play.
set -e
export JAVA_HOME=$HOME/android-toolchain/jdk; export PATH=$JAVA_HOME/bin:$PATH
BT=$HOME/android-toolchain/sdk/build-tools/34.0.0
AJ=$HOME/android-toolchain/sdk/platforms/android-34/android.jar
ROOT=$HOME/workspace/muse-multi-account-windows
SRC=$ROOT/android/app/src/main
OUTDIR=$HOME/workspace/your_files/muse-multi-mirror
KS=$HOME/workspace/user/muse-multi-qa.keystore
KSPASS=$HOME/workspace/user/muse-multi-qa-keystore.pass
VERSION=$(node -p "require('$ROOT/package.json').version")
PATCH=$(echo "$VERSION" | cut -d. -f3)
VCODE=$((1000 + PATCH))
APK=$OUTDIR/Muse-Multi-Mirror-$VERSION-qa.apk
mkdir -p "$OUTDIR" "$HOME/workspace/user"
if [ ! -f "$KS" ]; then
  if [ -f "$KSPASS" ]; then echo "keystore missing but password file exists; refusing to regenerate (would break upgrade signing)"; exit 1; fi
  umask 077
  head -c 32 /dev/urandom | base64 | tr -d '\n' > "$KSPASS"
  keytool -genkeypair -keystore "$KS" -storepass "$(cat "$KSPASS")" -keypass "$(cat "$KSPASS")" \
    -alias muse-multi-qa -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Muse Multi QA,O=Muse Multi,C=BD" >/dev/null 2>&1
  echo "created stable QA keystore (outside repo)"
fi
if [ ! -f "$KSPASS" ]; then echo "QA keystore password file missing: $KSPASS"; exit 1; fi
PASS=$(cat "$KSPASS")
W=/tmp/apkbuild; rm -rf $W; mkdir -p $W/classes $W/dex
$BT/aapt2 compile --dir $SRC/res -o $W/res.zip
sed "s|<manifest |<manifest package=\"com.exandata.musemulti\" android:versionCode=\"$VCODE\" android:versionName=\"$VERSION\" |" $SRC/AndroidManifest.xml > $W/AndroidManifest.xml
$BT/aapt2 link -o $W/unsigned.apk -I $AJ --manifest $W/AndroidManifest.xml \
  --min-sdk-version 26 --target-sdk-version 34 \
  --version-code "$VCODE" --version-name "$VERSION" $W/res.zip
javac -encoding UTF-8 -source 8 -target 8 -cp $AJ -d $W/classes $SRC/java/com/exandata/musemulti/MainActivity.java
$BT/d8 --lib $AJ --output $W/dex $(find $W/classes -name '*.class')
cd $W/dex && zip -q $W/unsigned.apk classes.dex && cd $W
$BT/zipalign -f 4 unsigned.apk aligned.apk
$BT/apksigner sign --ks "$KS" --ks-key-alias muse-multi-qa \
  --ks-pass "pass:$PASS" --key-pass "pass:$PASS" --out "$APK" aligned.apk
$BT/apksigner verify --print-certs "$APK" | head -3
$BT/aapt2 dump badging "$APK" | head -6
$BT/aapt2 dump permissions "$APK"
(cd "$OUTDIR" && sha256sum "$(basename "$APK")" > "$(basename "$APK").sha256" && cat "$(basename "$APK").sha256")
ls -la "$APK"
echo APK_BUILD_DONE
