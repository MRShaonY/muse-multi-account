set -e
export JAVA_HOME=$HOME/android-toolchain/jdk; export PATH=$JAVA_HOME/bin:$PATH
BT=$HOME/android-toolchain/sdk/build-tools/34.0.0
AJ=$HOME/android-toolchain/sdk/platforms/android-34/android.jar
SRC=$HOME/workspace/muse-multi-account-windows/android/app/src/main
W=/tmp/apkbuild; rm -rf $W; mkdir -p $W/classes $W/dex
$BT/aapt2 compile --dir $SRC/res -o $W/res.zip
sed 's|<manifest |<manifest package="com.exandata.musemulti" android:versionCode="3" android:versionName="1.0.31" |' $SRC/AndroidManifest.xml > $W/AndroidManifest.xml
$BT/aapt2 link -o $W/unsigned.apk -I $AJ --manifest $W/AndroidManifest.xml $W/res.zip
javac -encoding UTF-8 -source 8 -target 8 -cp $AJ -d $W/classes $SRC/java/com/exandata/musemulti/MainActivity.java
$BT/d8 --lib $AJ --output $W/dex $(find $W/classes -name '*.class')
cd $W/dex && zip -q $W/unsigned.apk classes.dex && cd $W
$BT/zipalign -f 4 unsigned.apk aligned.apk
keytool -genkeypair -keystore $W/debug.keystore -storepass android -keypass android -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Muse Multi,C=BD" >/dev/null 2>&1
$BT/apksigner sign --ks $W/debug.keystore --ks-pass pass:android --key-pass pass:android --out $HOME/workspace/your_files/muse-multi-mirror/Muse-Multi-Mirror-debug.apk aligned.apk
$BT/apksigner verify --print-certs $HOME/workspace/your_files/muse-multi-mirror/Muse-Multi-Mirror-debug.apk | head -3
$BT/aapt2 dump badging $HOME/workspace/your_files/muse-multi-mirror/Muse-Multi-Mirror-debug.apk | head -4
ls -la $HOME/workspace/your_files/muse-multi-mirror/Muse-Multi-Mirror-debug.apk
echo APK_BUILD_DONE
