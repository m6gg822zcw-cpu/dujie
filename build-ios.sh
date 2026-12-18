#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
OUT="$PWD/build"
APP="$OUT/Payload/Dujie.app"
SDK="$(xcrun --sdk iphoneos --show-sdk-path)"
mkdir -p "$OUT" "$APP/Web"
python3 package.py "$APP"
node --check "$OUT/combined.js"
xcodebuild -version
xcrun --sdk iphoneos swiftc -target arm64-apple-ios17.0 -sdk "$SDK" \
 -parse-as-library -swift-version 5 -module-name Dujie -O -whole-module-optimization \
 -framework Foundation -framework UIKit -framework SwiftUI -framework WebKit -framework AVFoundation -framework Security -framework UniformTypeIdentifiers \
 -Xlinker -no_adhoc_codesign -Xlinker -rpath -Xlinker @executable_path/Frameworks \
 Dujie/*.swift -o "$APP/Dujie"
chmod 755 "$APP/Dujie"
plutil -lint "$APP/Info.plist"
file "$APP/Dujie"
xcrun vtool -show-build "$APP/Dujie"
lipo "$APP/Dujie" -verify_arch arm64
if codesign -d "$APP" >/dev/null 2>&1; then echo 'Unexpected signature'; exit 1; fi
cd "$OUT"
zip -q -X -r RuanFanGuan-1.0.3-unsigned.ipa Payload
unzip -tq RuanFanGuan-1.0.3-unsigned.ipa
shasum -a 256 RuanFanGuan-1.0.3-unsigned.ipa
