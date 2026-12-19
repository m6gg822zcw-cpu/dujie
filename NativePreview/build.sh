#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
APP=build/Native/Payload/Chunting.app
mkdir -p "$APP"
cp Dujie/Icon*.png "$APP"
cp Web/media/*.webp "$APP"
python3 - <<'PY'
from pathlib import Path
import plistlib
p=Path('build/Native/Payload/Chunting.app')
for key in ['spring','title']+['cast'+str(i) for i in range(4)]+['scene'+str(i) for i in range(4)]:
    assert (p/(key+'.webp')).is_file(),key
icons=[f.name for f in sorted(p.glob('Icon*.png'))]
doc=dict(CFBundleIdentifier='app.dujie.chunting.preview',CFBundleDisplayName='软饭馆·春庭',
    CFBundleName='春庭',CFBundleDevelopmentRegion='zh_CN',CFBundleLocalizations=['zh-Hans'],
    CFBundleVersion='9',CFBundleShortVersionString='2.0.0',CFBundleExecutable='Chunting',
    CFBundleInfoDictionaryVersion='6.0',CFBundlePackageType='APPL',CFBundleSupportedPlatforms=['iPhoneOS'],
    MinimumOSVersion='17.0',UIDeviceFamily=[1],LSRequiresIPhoneOS=True,
    UIFileSharingEnabled=True,LSSupportsOpeningDocumentsInPlace=True,
    UTImportedTypeDeclarations=[dict(UTTypeIdentifier='app.dujie.tavo.plugin',UTTypeDescription='Tavo 插件',
        UTTypeConformsTo=['public.zip-archive','public.data'],UTTypeTagSpecification={
            'public.filename-extension':['tpg'],'public.mime-type':'application/x-tavo-plugin'})],
    CFBundleDocumentTypes=[dict(CFBundleTypeName='春庭资料',CFBundleTypeRole='Viewer',LSHandlerRank='Alternate',
        LSItemContentTypes=['public.json','public.plain-text','public.utf8-plain-text','public.zip-archive','com.pkware.zip-archive','app.dujie.tavo.plugin'])],
    UIRequiredDeviceCapabilities=['arm64'],UILaunchScreen={},UISupportedInterfaceOrientations=['UIInterfaceOrientationPortrait'],
    CFBundleIconFiles=icons,CFBundleIcons=dict(CFBundlePrimaryIcon=dict(CFBundleIconFiles=icons,UIPrerenderedIcon=False)))
(p/'Info.plist').write_bytes(plistlib.dumps(doc))
PY
if [[ "${1:-}" == "resources" ]];then exit 0;fi
SDK="$(xcrun --sdk iphoneos --show-sdk-path)"
xcrun --sdk iphoneos swiftc -target arm64-apple-ios17.0 -sdk "$SDK" -parse-as-library \
 -swift-version 5 -module-name Chunting -O -whole-module-optimization \
 -framework Foundation -framework SwiftUI -framework UIKit -framework WebKit -framework UniformTypeIdentifiers -lcompression -lsqlite3 -framework NaturalLanguage -framework JavaScriptCore \
 -Xlinker -no_adhoc_codesign -Xlinker -rpath -Xlinker @executable_path/Frameworks \
 NativePreview/*.swift -o "$APP/Chunting"
xcrun otool -L "$APP/Chunting" > build/frameworks.txt
grep -q 'WebKit.framework' build/frameworks.txt
if xcrun otool -l "$APP/Chunting" |grep -q LC_CODE_SIGNATURE;then exit 2;fi
cd build/Native
zip -q -r -X RuanFanGuan-Chunting-2.0.0-b9-unsigned.ipa Payload
unzip -tq RuanFanGuan-Chunting-2.0.0-b9-unsigned.ipa
shasum -a 256 RuanFanGuan-Chunting-2.0.0-b9-unsigned.ipa
