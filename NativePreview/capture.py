"""Build the disposable simulator target and collect its UIKit window captures."""
from pathlib import Path
import hashlib
import json
import platform
import plistlib
import shutil
import subprocess
import time

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "NativePreview"
TEMPLATE = ROOT / "build/Native/Payload/Chunting.app"
APP = ROOT / "build/simulator/Chunting.app"
SCREENS = ROOT / "build/screens"
IDENTIFIER = "com.ruanfanguan.demo.qa"
NAMES = (
    "home chat sidebar filtered switched create conversations collection world person gallery people book presets "
    "regex memory profile persona connections plugins saves appearance imports importreview importresult about search settings worlds launch worldnew personnew world1 world2 world3 person1 person2 person3 "
    "pluginreview pluginlist pluginwindow materials archiveoptions backups requests"
).split()


def run(*args, timeout=285, output=False, optional=False):
    result = subprocess.run(
        [str(a) for a in args],
        timeout=timeout, check=not optional, text=True,
        stdout=subprocess.PIPE if output else None,
    )
    return result.stdout.strip() if output else None


def sim(*args, **kwargs):
    return run("xcrun", "simctl", *args, **kwargs)


def build():
    if not (TEMPLATE / "Info.plist").is_file():
        raise SystemExit("First prepare the app resources under " + str(TEMPLATE))
    if APP.exists():
        shutil.rmtree(APP)
    APP.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(TEMPLATE, APP, ignore=shutil.ignore_patterns(
        "Chunting", "_CodeSignature", "embedded.mobileprovision"
    ))
    info = plistlib.loads((APP / "Info.plist").read_bytes())
    info.update(
        CFBundleSupportedPlatforms=["iPhoneSimulator"],
        CFBundleIdentifier=IDENTIFIER,
        CFBundleExecutable="Chunting",
        UIRequiredDeviceCapabilities=[],
        UIUserInterfaceStyle="Light",
    )
    (APP / "Info.plist").write_bytes(plistlib.dumps(info))
    sdk = run("xcrun", "--sdk", "iphonesimulator", "--show-sdk-path", output=True)
    arch = platform.machine()
    print("Building native simulator preview for", arch, flush=True)
    run("xcrun", "--sdk", "iphonesimulator", "swiftc",
        "-sdk", sdk, "-target", arch + "-apple-ios17.0-simulator",
        "-parse-as-library", "-swift-version", "5", "-D", "PREVIEW_CAPTURE",
        "-module-name", "Chunting", "-Onone", "-j", "3",
        "-lsqlite3", "-framework", "NaturalLanguage", "-framework", "JavaScriptCore", "-lcompression", "-framework", "UIKit", "-framework", "SwiftUI", "-framework", "Foundation", "-framework", "WebKit",
        "-Xlinker", "-rpath", "-Xlinker", "@executable_path/Frameworks",
        *sorted(SOURCE.glob("*.swift")), "-o", APP / "Chunting", timeout=510)
    run("codesign", "--force", "--sign", "-", APP)


def iphone():
    devices = json.loads(sim("list", "devices", "available", "-j", output=True))["devices"]
    choices = []
    for runtime, rows in devices.items():
        if ".iOS-" not in runtime:
            continue
        version = tuple(int(n) for n in runtime.split(".iOS-")[-1].split("-") if n.isdigit())
        if not version or version[0] < 17:
            continue
        for row in rows:
            if not row["name"].startswith("iPhone") or not row.get("isAvailable", True):
                continue
            model = row["name"]
            rank = 3 if model in ("iPhone 17 Pro", "iPhone 16 Pro", "iPhone 15 Pro") else (
                2 if "Pro Max" not in model and "SE" not in model else 1
            )
            choices.append(((row["state"] == "Booted", rank, version, model), row))
    if not choices:
        raise SystemExit("This runner has no available iOS 17+ iPhone simulator.")
    return max(choices, key=lambda x: x[0])[1]


def copy_results(container):
    SCREENS.mkdir(parents=True, exist_ok=True)
    report = container / "result.txt"
    progress = container / "capture-progress.txt"
    last = ""
    start = time.monotonic()
    while time.monotonic() - start < 360:
        if progress.is_file():
            stage = progress.read_text().strip()
            if stage != last:
                print("Capturing", stage, flush=True)
                last = stage
        if report.is_file():
            break
        time.sleep(0.55)
    seen = set()
    captured = []
    missing = []
    for name in NAMES:
        picture = container / (name + ".jpg")
        if not picture.is_file():
            missing.append(name)
            continue
        data = picture.read_bytes()
        if not data.startswith(b"\xff\xd8") or not data.endswith(b"\xff\xd9") or len(data) < 9000:
            missing.append(name)
            continue
        digest = hashlib.sha256(data).hexdigest()
        if digest in seen:
            print("Identical frame for", name, flush=True)
        seen.add(digest)
        shutil.copyfile(picture, SCREENS / picture.name)
        captured.append(name)
    if not report.is_file():
        raise SystemExit(f"Timed out waiting for capture. Last stage {last}, captured {captured}.")
    if report.read_text().strip() != "OK":
        raise SystemExit(report.read_text().strip())
    if missing:
        raise SystemExit("Missing frames: " + ", ".join(missing))
    if len(seen) != len(NAMES):
        raise SystemExit(f"Repeated views. {len(seen)} distinct frames for {len(NAMES)} destinations.")
    print("OK · native iPhone ·", len(captured), "unique views ·", " ".join(captured), flush=True)


def main():
    # CoreSimulator can take several minutes to index runtimes on a cold Mac.
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=1) as pool:
        pending = pool.submit(iphone)
        build()
        try:
            device = pending.result()
        except (subprocess.TimeoutExpired, subprocess.CalledProcessError):
            print("Retrying simulator discovery after runtime initialization", flush=True)
            device = iphone()
    udid = device["udid"]
    launch_required = device["state"] != "Booted"
    print("Testing", device["name"], flush=True)
    try:
        if launch_required:
            sim("boot", udid, timeout=215)
        sim("bootstatus", udid, timeout=520)
        sim("install", udid, APP)
        base = Path(sim("get_app_container", udid, IDENTIFIER, "data", output=True))
        container = base / "Documents/native-demo"
        if container.exists():
            shutil.rmtree(container)
        sim("launch", "--terminate-running-process", udid, IDENTIFIER,
            "-AppleLanguages", "(zh-Hans)", "-AppleLocale", "zh_CN", timeout=100)
        copy_results(container)
    finally:
        try:
            if launch_required:
                sim("shutdown", udid, timeout=160, optional=True)
            else:
                sim("terminate", udid, IDENTIFIER, timeout=45, optional=True)
        except subprocess.TimeoutExpired:
            print("Simulator teardown timed out", flush=True)


if __name__ == "__main__":
    main()
