import plistlib
def info():
    ext=['tpg','thm','tav','tavo','dujie']
    types=[{'UTTypeIdentifier':'app.dujie.'+x,'UTTypeDescription':'软饭馆 '+x.upper(),'UTTypeConformsTo':['public.data'],'UTTypeTagSpecification':{'public.filename-extension':[x]}} for x in ext]
    icons=['Icon120.png','Icon180.png','Icon152.png','Icon167.png']
    return dict(CFBundleDisplayName='软饭馆',CFBundleName='软饭馆',CFBundleIdentifier='app.dujie.qingqiu',
        CFBundleVersion='414', CFBundleShortVersionString='1.0.3', CFBundleExecutable='Dujie',CFBundleDevelopmentRegion='zh_CN',
        CFBundleInfoDictionaryVersion='6.0',CFBundlePackageType='APPL',CFBundleSupportedPlatforms=['iPhoneOS'],
        LSRequiresIPhoneOS=True,MinimumOSVersion='17.0',UIDeviceFamily=[1,2],
        UIRequiredDeviceCapabilities=['arm64'],UILaunchScreen={},UIUserInterfaceStyle='Light',
        UISupportedInterfaceOrientations=['UIInterfaceOrientationPortrait'],UIRequiresFullScreen=True,
        **{'UISupportedInterfaceOrientations~ipad':['UIInterfaceOrientationPortrait','UIInterfaceOrientationLandscapeLeft','UIInterfaceOrientationLandscapeRight','UIInterfaceOrientationPortraitUpsideDown']},
        CFBundleIconFiles=icons,CFBundleIcons=dict(CFBundlePrimaryIcon=dict(CFBundleIconFiles=icons,UIPrerenderedIcon=False)),
        **{'CFBundleIcons~ipad':dict(CFBundlePrimaryIcon=dict(CFBundleIconFiles=icons))},
        LSSupportsOpeningDocumentsInPlace=True,UTImportedTypeDeclarations=types,
        CFBundleDocumentTypes=[dict(CFBundleTypeName='软饭馆数据',CFBundleTypeRole='Viewer',LSHandlerRank='Alternate',LSItemContentTypes=['public.json','public.png','public.plain-text','public.html','public.zip-archive']+[x['UTTypeIdentifier'] for x in types])],
        NSAppTransportSecurity={'NSAllowsLocalNetworking':True},NSLocalNetworkUsageDescription='连接你设置的本地模型服务。')

