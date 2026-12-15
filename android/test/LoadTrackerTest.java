package com.exandata.musemulti;

// VM unit test for MainActivity.LoadTracker (pure logic, no Android runtime).
// Run: javac -cp android.jar -d /tmp/lt MainActivity.java LoadTrackerTest.java
//      java -cp /tmp/lt:android.jar com.exandata.musemulti.LoadTrackerTest
public class LoadTrackerTest {
    static int pass = 0, fail = 0;
    static void ok(String name, boolean cond) {
        if (cond) pass++; else fail++;
        System.out.println((cond ? "PASS " : "FAIL ") + name);
    }
    public static void main(String[] args) {
        MainActivity.LoadTracker t = new MainActivity.LoadTracker();

        // Server off: error, then onPageFinished for the failed load must
        // NOT clear the offline UI (the v1.0.32 bug, Hermes offline FAIL).
        int seq = t.begin("http://10.0.2.2:4780/mirror");
        t.onMainFrameError();
        ok("error shows offline", t.offlineVisible());
        ok("finish after error keeps offline (FINISH_FAILED)",
            t.onPageFinished("http://10.0.2.2:4780/mirror") == MainActivity.LoadTracker.FINISH_FAILED
            && t.offlineVisible());

        // Retry with server back: new load, clean finish clears.
        seq = t.begin("http://10.0.2.2:4780/mirror");
        ok("retry resets failure", !t.offlineVisible());
        ok("clean finish is success + clears",
            t.onPageFinished("http://10.0.2.2:4780/mirror") == MainActivity.LoadTracker.FINISH_SUCCESS
            && !t.offlineVisible() && t.finished);

        // HTTP error main frame (e.g. 404/500) also keeps offline UI.
        t.begin("http://192.168.1.5:4780/mirror");
        t.onMainFrameHttpError(500);
        ok("http 500 keeps offline",
            t.onPageFinished("http://192.168.1.5:4780/mirror") == MainActivity.LoadTracker.FINISH_FAILED
            && t.offlineVisible());
        t.begin("http://192.168.1.5:4780/mirror");
        t.onMainFrameHttpError(200);
        ok("http 200 is not a failure", !t.offlineVisible());

        // Timeout: no finish in window -> offline UI; late real success clears.
        seq = t.begin("http://10.0.2.2:4780/mirror");
        ok("timeout surfaces offline", t.onTimeout(seq) && t.offlineVisible());
        ok("stale timeout ignored", !t.onTimeout(seq - 1));
        ok("late success after timeout clears",
            t.onPageFinished("http://10.0.2.2:4780/mirror") == MainActivity.LoadTracker.FINISH_SUCCESS
            && !t.offlineVisible());
        ok("timeout after success ignored", !t.onTimeout(seq));

        // about:blank finish never clears a failure nor counts as success.
        t.begin("http://10.0.2.2:4780/mirror");
        t.onMainFrameError();
        ok("about:blank finish ignored, offline stays",
            t.onPageFinished("about:blank") == MainActivity.LoadTracker.FINISH_IGNORE
            && t.offlineVisible());

        System.out.println("\n" + pass + " passed, " + fail + " failed");
        if (fail > 0) System.exit(1);
    }
}
