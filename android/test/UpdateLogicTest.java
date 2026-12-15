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

        System.out.println("\n" + pass + " passed, " + fail + " failed");
        if (fail > 0) System.exit(1);
    }
}
