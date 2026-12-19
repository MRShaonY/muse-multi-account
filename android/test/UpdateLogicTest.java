package com.exandata.musemulti;

// VM unit test for MainActivity.UpdateLogic (pure logic, no Android runtime).
// Run: javac -cp android.jar -d /tmp/ut MainActivity.java UpdateLogicTest.java
//      java -cp /tmp/ut:android.jar com.exandata.musemulti.UpdateLogicTest
public class UpdateLogicTest {
    static int pass = 0, fail = 0;
    static void ok(String name, boolean cond) {
        if (cond) pass++; else fail++;
        System.out.println((cond ? "PASS " : "FAIL ") + name);
    }
    public static void main(String[] args) {
        // Version compare: 1000+patch, monotonic.
        ok("versionCode 1.0.43 -> 1043", MainActivity.UpdateLogic.versionCodeOf("1.0.43") == 1043);
        ok("versionCode v1.0.44 -> 1044", MainActivity.UpdateLogic.versionCodeOf("v1.0.44") == 1044);
        ok("versionCode garbage -> -1", MainActivity.UpdateLogic.versionCodeOf("banana") == -1);
        ok("newer only when strictly greater",
            MainActivity.UpdateLogic.isNewer(1044, 1043)
            && !MainActivity.UpdateLogic.isNewer(1043, 1043)
            && !MainActivity.UpdateLogic.isNewer(1042, 1043));
        ok("asset name parses version",
            "1.0.44".equals(MainActivity.UpdateLogic.versionNameOfAsset("Muse-Multi-Mirror-1.0.44-qa.apk"))
            && MainActivity.UpdateLogic.versionNameOfAsset("Muse-Multi-Setup-1.0.44.zip") == null);

        String sha = "a".repeat(64);
        String cert = MainActivity.UpdateLogic.EXPECTED_CERT_SHA256;
        String pkg = "com.exandata.musemulti";
        ok("pinned cert is the QA cert",
            cert.equals("017f8d3db04aebf5ff167e97dacb529ad22aa948445a6a969973a05c07f6fa06"));
        ok("good update allowed",
            MainActivity.UpdateLogic.refuseReason(1043, 1044, sha, sha, cert, pkg, pkg) == null);
        ok("hash mismatch refused",
            "hash-mismatch".equals(MainActivity.UpdateLogic.refuseReason(
                1043, 1044, sha, "b".repeat(64), cert, pkg, pkg)));
        ok("missing published hash refused",
            "hash-mismatch".equals(MainActivity.UpdateLogic.refuseReason(
                1043, 1044, null, sha, cert, pkg, pkg)));
        ok("signer mismatch refused",
            "signer-mismatch".equals(MainActivity.UpdateLogic.refuseReason(
                1043, 1044, sha, sha, "c".repeat(64), pkg, pkg)));
        ok("downgrade refused",
            "downgrade-or-same".equals(MainActivity.UpdateLogic.refuseReason(
                1043, 1042, sha, sha, cert, pkg, pkg)));
        ok("same version refused",
            "downgrade-or-same".equals(MainActivity.UpdateLogic.refuseReason(
                1043, 1043, sha, sha, cert, pkg, pkg)));
        ok("package mismatch refused",
            "package-mismatch".equals(MainActivity.UpdateLogic.refuseReason(
                1043, 1044, sha, sha, cert, "com.example.other", pkg)));
        ok("sha256 file parse",
            sha.equals(MainActivity.UpdateLogic.parseSha256File(sha + "  Muse-Multi-Mirror-1.0.44-qa.apk\n"))
            && MainActivity.UpdateLogic.parseSha256File("no hash here") == null);

        // v1.0.47 rate-limit + redirect fallback (no API dependency).
        ok("403 is rate-limited", MainActivity.UpdateLogic.isRateLimited(403));
        ok("429 is rate-limited", MainActivity.UpdateLogic.isRateLimited(429));
        ok("404/500/network not rate-limited",
            !MainActivity.UpdateLogic.isRateLimited(404)
            && !MainActivity.UpdateLogic.isRateLimited(500)
            && !MainActivity.UpdateLogic.isRateLimited(0));
        ok("redirect tag parses version",
            "1.0.47".equals(MainActivity.UpdateLogic.parseTagVersion(
                "https://github.com/MRShaonY/muse-multi-account/releases/tag/v1.0.47")));
        ok("redirect without tag -> null",
            MainActivity.UpdateLogic.parseTagVersion(
                "https://github.com/MRShaonY/muse-multi-account/releases") == null
            && MainActivity.UpdateLogic.parseTagVersion(null) == null);
        ok("asset URLs constructed from tag version",
            "Muse-Multi-Mirror-1.0.47-qa.apk".equals(
                MainActivity.UpdateLogic.apkAssetName("1.0.47"))
            && MainActivity.UpdateLogic.apkUrlForVersion("1.0.47").equals(
                "https://github.com/MRShaonY/muse-multi-account/releases/download/"
                + "v1.0.47/Muse-Multi-Mirror-1.0.47-qa.apk")
            && MainActivity.UpdateLogic.shaUrlForVersion("1.0.47").endsWith("-qa.apk.sha256"));
        ok("redirect version newer than 1046",
            MainActivity.UpdateLogic.isNewer(
                MainActivity.UpdateLogic.versionCodeOf(
                    MainActivity.UpdateLogic.parseTagVersion(
                        "https://github.com/x/y/releases/tag/v1.0.47")), 1046));
        // v1.0.47 resume auto-continue decision.
        ok("auto-continue only pending+granted",
            MainActivity.UpdateLogic.shouldAutoContinueInstall(true, true)
            && !MainActivity.UpdateLogic.shouldAutoContinueInstall(true, false)
            && !MainActivity.UpdateLogic.shouldAutoContinueInstall(false, true)
            && !MainActivity.UpdateLogic.shouldAutoContinueInstall(false, false));

        // v1.0.76 pending-install basename guard.
        ok("pending name exact asset ok",
            MainActivity.UpdateLogic.isSafePendingName(
                "Muse-Multi-Mirror-1.0.76-qa.apk", "1.0.76"));
        ok("pending name traversal refused",
            !MainActivity.UpdateLogic.isSafePendingName("../evil.apk", "1.0.76")
            && !MainActivity.UpdateLogic.isSafePendingName(
                "updates/Muse-Multi-Mirror-1.0.76-qa.apk", "1.0.76")
            && !MainActivity.UpdateLogic.isSafePendingName(
                "Muse-Multi-Mirror-1.0.75-qa.apk", "1.0.76")
            && !MainActivity.UpdateLogic.isSafePendingName(null, "1.0.76"));
        ok("versionCode 1.0.77 -> 1077",
            MainActivity.UpdateLogic.versionCodeOf("1.0.77") == 1077);
        // v1.0.77 exact same-version APK+SHA pair, HTTPS hosts, caps.
        ok("exact asset pair same version",
            MainActivity.UpdateLogic.isExactAssetPair(
                "Muse-Multi-Mirror-1.0.77-qa.apk",
                "Muse-Multi-Mirror-1.0.77-qa.apk.sha256", "1.0.77")
            && !MainActivity.UpdateLogic.isExactAssetPair(
                "Muse-Multi-Mirror-1.0.77-qa.apk",
                "Muse-Multi-Mirror-1.0.76-qa.apk.sha256", "1.0.77")
            && !MainActivity.UpdateLogic.isExactAssetPair(
                "Muse-Multi-Mirror-1.0.76-qa.apk",
                "Muse-Multi-Mirror-1.0.77-qa.apk.sha256", "1.0.77"));
        ok("https github hosts only",
            MainActivity.UpdateLogic.isAllowedUpdateUrl(
                "https://github.com/MRShaonY/muse-multi-account/releases/download/v1.0.77/x")
            && MainActivity.UpdateLogic.isAllowedUpdateUrl(
                "https://release-assets.githubusercontent.com/x")
            && MainActivity.UpdateLogic.isAllowedUpdateUrl(
                "https://api.github.com/repos/x")
            && !MainActivity.UpdateLogic.isAllowedUpdateUrl("http://github.com/x")
            && !MainActivity.UpdateLogic.isAllowedUpdateUrl("https://evil.example.com/x")
            && !MainActivity.UpdateLogic.isAllowedUpdateUrl(null));
        ok("size caps text/apk",
            MainActivity.UpdateLogic.withinCap(1024, MainActivity.UpdateLogic.MAX_TEXT_BYTES)
            && !MainActivity.UpdateLogic.withinCap(
                MainActivity.UpdateLogic.MAX_TEXT_BYTES + 1,
                MainActivity.UpdateLogic.MAX_TEXT_BYTES)
            && !MainActivity.UpdateLogic.withinCap(
                MainActivity.UpdateLogic.MAX_APK_BYTES + 1,
                MainActivity.UpdateLogic.MAX_APK_BYTES));

        System.out.println("\n" + pass + " passed, " + fail + " failed");
        if (fail > 0) System.exit(1);
    }
}
