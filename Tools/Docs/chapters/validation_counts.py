"""XCTest inventory. Compare with SwiftPM discovery, not source regexes."""

from collections import Counter
import re


SUITES = {
    "SimNavCoreTests.AuditRemediationRegressionTests": 12,
    "SimNavCoreTests.FeatureExpansionTests": 14,
    "SimNavCoreTests.FlightLogAnalysisTests": 21,
    "SimNavCoreTests.FlightLogExchangeTests": 25,
    "SimNavCoreTests.FlightLogServiceTests": 47,
    "SimNavCoreTests.OfflineAtlasTests": 22,
    "SimNavCoreTests.PackageBoundaryTests": 17,
    "SimNavCoreTests.PerformanceRemediationTests": 18,
    "SimNavCoreTests.ResourceLifecycleTests": 15,
    "SimNavLocalWebTests.FR24PerformanceTests": 3,
    "SimNavLocalWebTests.FlightLogLibraryTests": 9,
    "SimNavLocalWebTests.LocalWebHTTPServerTests": 21,
    "SimNavLocalWebTests.LocalWebRequestProcessorTests": 2,
    "SimNavLocalWebTests.NIOLocalWebServerTests": 10,
}

CORE = sum(n for name, n in SUITES.items() if name.startswith("SimNavCoreTests."))
WEB = sum(n for name, n in SUITES.items() if name.startswith("SimNavLocalWebTests."))
TOTAL = CORE + WEB
BREAKDOWN = f"{CORE} Core + {WEB} Local Web = {TOTAL}"
BREAKDOWN_PATTERN = re.compile(r"\d+ Core \+ \d+ Local Web = \d+")


def expected_suites(platform):
    suites = SUITES.copy()
    if platform != "macos":
        # Darwin-only file fault injection; WebKit / Chromium launcher cases.
        suites["SimNavCoreTests.ResourceLifecycleTests"] -= 2
        suites["SimNavLocalWebTests.LocalWebHTTPServerTests"] -= 4
    if platform == "windows":
        # The Windows app uses NIO. Hummingbird fixtures are not compiled.
        del suites["SimNavLocalWebTests.LocalWebHTTPServerTests"]
        del suites["SimNavLocalWebTests.FR24PerformanceTests"]
        suites["SimNavLocalWebTests.FlightLogLibraryTests"] -= 1
    return suites


def discovery_errors(lines, platform="macos"):
    """Check each target and suite so an addition cannot mask a missing suite."""
    tests = [line.strip() for line in lines if re.fullmatch(r"[\w.]+/test\w+", line.strip())]
    observed = Counter(test.split("/")[0] for test in set(tests))
    errors = []
    if len(tests) != len(set(tests)):
        errors.append("Duplicate tests in SwiftPM discovery")
    inventory = expected_suites(platform)
    for suite in sorted(set(inventory) | set(observed)):
        expected = inventory.get(suite, 0)
        if observed[suite] != expected:
            errors.append(f"{suite}: SwiftPM discovered {observed[suite]}, expected {expected}")
    return errors


if __name__ == "__main__":
    import argparse
    import sys

    parser = argparse.ArgumentParser(description="Check XCTest names from standard input against the platform inventory.")
    parser.add_argument("platform", choices=("macos", "linux", "windows"))
    platform = parser.parse_args().platform
    errors = discovery_errors(sys.stdin, platform)
    if errors:
        sys.exit("\n".join(errors))
    print(f"{platform} discovery: {sum(expected_suites(platform).values())} tests")
