import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const plist = require('@expo/plist').default;
const xcode = require('xcode');
const withAppleWatch = require('../../../plugins/withAppleWatch');
const appConfig = require('../../../app.config');
const fingerprintConfig = require('../../../fingerprint.config');
const { normalizeWatchResources } = require('../../../scripts/verify-watch-targets');

const {
    applyWatchTargetGraph,
    constants,
    copyCanonicalWatchSources,
    patchIosAppDelegate,
    summarizeTargetGraph,
} = withAppleWatch;

const temporaryDirectories: string[] = [];

function makeTemporaryDirectory() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'taoapp-watch-test-'));
    temporaryDirectories.push(directory);
    return directory;
}

function loadBaseProject() {
    const directory = makeTemporaryDirectory();
    const fixture = path.join(__dirname, 'fixtures', 'watch-base-project.pbxproj');
    const projectPath = path.join(directory, 'project.pbxproj');
    fs.copyFileSync(fixture, projectPath);
    const project = xcode.project(projectPath);
    project.parseSync();
    return project;
}

function getNativeTarget(project: any, targetName: string) {
    return Object.entries(project.hash.project.objects.PBXNativeTarget)
        .filter(([key]) => !key.endsWith('_comment'))
        .find(
            ([, target]: [string, any]) =>
                String(target.name).replace(/^"(.*)"$/, '$1') === targetName
        ) as [string, any];
}

function getTargetBuildPhase(project: any, target: any, phaseName: string, sectionName: string) {
    const reference = target.buildPhases.find(
        ({ comment }: { comment: string }) => comment === phaseName
    );
    return project.hash.project.objects[sectionName][reference.value];
}

function setTargetBuildSetting(project: any, targetName: string, setting: string, value: string) {
    getTargetBuildConfigurations(project, targetName)[0].buildSettings[setting] = value;
}

function getTargetBuildConfigurations(project: any, targetName: string) {
    const [, target] = getNativeTarget(project, targetName);
    const objects = project.hash.project.objects;
    const configurationList = objects.XCConfigurationList[target.buildConfigurationList];
    return configurationList.buildConfigurations.map(
        ({ value }: { value: string }) => objects.XCBuildConfiguration[value]
    );
}

function readCanonicalPlist(relativePath: string) {
    return plist.parse(
        fs.readFileSync(path.join(process.cwd(), 'native/watch', relativePath), 'utf8')
    );
}

afterAll(() => {
    for (const directory of temporaryDirectories) {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

describe('Apple Watch config plugin', () => {
    it('keeps the watch app inside system-safe top bounds with a compact private block', () => {
        const source = fs.readFileSync(
            path.join(process.cwd(), 'native/watch/TAOapp Watch App/ContentView.swift'),
            'utf8'
        );

        expect(source).toContain('.contentMargins(.top, 0, for: .scrollContent)');
        expect(source).not.toMatch(/\.contentMargins\(\.top,\s*-/);
        // The first row names the whole portfolio, or one account's total on its page — the
        // name comes from the presentation, so the screen and VoiceOver say the same word.
        expect(source).toContain(
            'privateRow(label: presentation.totalLabel, value: values.portfolioText)'
        );
        expect(source).toContain('privateRow(label: "Available TAO"');
        expect(source).toContain('privateRow(label: "Staked value"');
    });

    it('creates the exact modern target, product, dependency, embed, and source graph', () => {
        const project = loadBaseProject();

        applyWatchTargetGraph(project);
        const graph = summarizeTargetGraph(project);

        const iosTarget = graph.find(({ name }: { name: string }) => name === 'TAOApp');
        const watchTarget = graph.find(
            ({ name }: { name: string }) => name === constants.WATCH_APP_TARGET_NAME
        );
        const widgetTarget = graph.find(
            ({ name }: { name: string }) => name === constants.WATCH_WIDGET_TARGET_NAME
        );

        expect(graph).toHaveLength(3);
        expect(iosTarget.dependencies).toEqual([constants.WATCH_APP_TARGET_NAME]);
        expect(watchTarget).toMatchObject({
            dependencies: [constants.WATCH_WIDGET_TARGET_NAME],
            product: `${constants.WATCH_APP_TARGET_NAME}.app`,
            productType: 'com.apple.product-type.application',
        });
        expect(widgetTarget).toMatchObject({
            dependencies: [],
            product: `${constants.WATCH_WIDGET_TARGET_NAME}.appex`,
            productType: 'com.apple.product-type.app-extension',
        });
        expect(
            iosTarget.phases.find(({ name }: { name: string }) => name === 'Copy Watch Content')
        ).toEqual({
            destination: 16,
            files: [`${constants.WATCH_APP_TARGET_NAME}.app`],
            name: 'Copy Watch Content',
            productTargets: [constants.WATCH_APP_TARGET_NAME],
            type: 'PBXCopyFilesBuildPhase',
        });
        expect(
            watchTarget.phases.find(
                ({ name }: { name: string }) => name === 'Embed Foundation Extensions'
            )
        ).toEqual({
            destination: 13,
            files: [`${constants.WATCH_WIDGET_TARGET_NAME}.appex`],
            name: 'Embed Foundation Extensions',
            productTargets: [constants.WATCH_WIDGET_TARGET_NAME],
            type: 'PBXCopyFilesBuildPhase',
        });
        const objects = project.hash.project.objects;
        const [, rawWatchTarget] = getNativeTarget(project, constants.WATCH_APP_TARGET_NAME);
        const [, rawWidgetTarget] = getNativeTarget(project, constants.WATCH_WIDGET_TARGET_NAME);
        const embedPhase = getTargetBuildPhase(
            project,
            rawWatchTarget,
            'Embed Foundation Extensions',
            'PBXCopyFilesBuildPhase'
        );
        const widgetEmbedBuildFile = objects.PBXBuildFile[embedPhase.files[0].value];
        const widgetProductFileReferences = Object.entries(objects.PBXFileReference).filter(
            ([key, fileReference]: [string, any]) =>
                !key.endsWith('_comment') &&
                String(fileReference.path).replace(/^"(.*)"$/, '$1') ===
                    `${constants.WATCH_WIDGET_TARGET_NAME}.appex`
        );
        expect(widgetEmbedBuildFile.fileRef).toBe(rawWidgetTarget.productReference);
        expect(objects.PBXFileReference[rawWidgetTarget.productReference].sourceTree).toBe(
            'BUILT_PRODUCTS_DIR'
        );
        expect(widgetProductFileReferences).toHaveLength(1);
        expect(widgetProductFileReferences[0][0]).toBe(rawWidgetTarget.productReference);
        expect(
            watchTarget.phases.find(({ name }: { name: string }) => name === 'Sources').files
        ).toEqual(constants.WATCH_APP_FILES.sources.slice().sort());
        for (const source of constants.IOS_WATCH_CONNECTIVITY_FILES) {
            expect(
                iosTarget.phases.find(({ name }: { name: string }) => name === 'Sources').files
            ).toContain(source);
        }
        expect(
            widgetTarget.phases.find(({ name }: { name: string }) => name === 'Sources').files
        ).toEqual(constants.WATCH_WIDGET_FILES.sources.slice().sort());
        expect(
            graph.some(({ productType }: { productType: string }) =>
                productType.includes('watchkit-extension')
            )
        ).toBe(false);
        const serializedProject = project.writeSync();
        expect(serializedProject).not.toContain(' = undefined;');
        expect(serializedProject).toContain(`name = "${constants.WATCH_APP_TARGET_NAME}";`);
    });

    it('inherits versions and applies exact watch build settings', () => {
        const project = loadBaseProject();
        applyWatchTargetGraph(project);
        const graph = summarizeTargetGraph(project);

        const iosTarget = graph.find(({ name }: { name: string }) => name === 'TAOApp');
        for (const configuration of iosTarget.configurations) {
            expect(configuration.iosDeploymentTarget).toBe(constants.IOS_DEPLOYMENT_TARGET);
        }

        for (const targetName of [
            constants.WATCH_APP_TARGET_NAME,
            constants.WATCH_WIDGET_TARGET_NAME,
        ]) {
            const target = graph.find(({ name }: { name: string }) => name === targetName);
            for (const configuration of target.configurations) {
                expect(configuration).toMatchObject({
                    appIconName:
                        targetName === constants.WATCH_APP_TARGET_NAME ? 'AppIcon' : undefined,
                    currentProjectVersion: 7,
                    marketingVersion: '1.2.3',
                    platforms: 'watchos watchsimulator',
                    watchDeploymentTarget: constants.WATCH_DEPLOYMENT_TARGET,
                });
            }
        }
    });

    it('is idempotent when the canonical graph is reapplied', () => {
        const project = loadBaseProject();
        applyWatchTargetGraph(project);
        const first = summarizeTargetGraph(project);

        applyWatchTargetGraph(project);

        expect(summarizeTargetGraph(project)).toEqual(first);
    });

    it('re-inherits iOS versions when the canonical graph is reapplied', () => {
        const project = loadBaseProject();
        applyWatchTargetGraph(project);
        for (const configuration of getTargetBuildConfigurations(project, 'TAOApp')) {
            configuration.buildSettings.CURRENT_PROJECT_VERSION = 8;
            configuration.buildSettings.MARKETING_VERSION = '1.2.4';
        }

        expect(() => applyWatchTargetGraph(project)).not.toThrow();

        const graph = summarizeTargetGraph(project);
        for (const targetName of [
            constants.WATCH_APP_TARGET_NAME,
            constants.WATCH_WIDGET_TARGET_NAME,
        ]) {
            const target = graph.find(({ name }: { name: string }) => name === targetName);
            for (const configuration of target.configurations) {
                expect(configuration.currentProjectVersion).toBe(8);
                expect(configuration.marketingVersion).toBe('1.2.4');
            }
        }
    });

    it.each([
        [
            'watch-to-widget dependency',
            (project: any) => {
                const [, watchTarget] = getNativeTarget(project, constants.WATCH_APP_TARGET_NAME);
                watchTarget.dependencies = [];
            },
        ],
        [
            'watch widget embed phase',
            (project: any) => {
                const [, watchTarget] = getNativeTarget(project, constants.WATCH_APP_TARGET_NAME);
                watchTarget.buildPhases = watchTarget.buildPhases.filter(
                    ({ comment }: { comment: string }) => comment !== 'Embed Foundation Extensions'
                );
            },
        ],
        [
            'watch source membership',
            (project: any) => {
                const [, watchTarget] = getNativeTarget(project, constants.WATCH_APP_TARGET_NAME);
                getTargetBuildPhase(
                    project,
                    watchTarget,
                    'Sources',
                    'PBXSourcesBuildPhase'
                ).files.pop();
            },
        ],
        [
            'watch app icon setting',
            (project: any) => {
                setTargetBuildSetting(
                    project,
                    constants.WATCH_APP_TARGET_NAME,
                    'ASSETCATALOG_COMPILER_APPICON_NAME',
                    'MissingIcon'
                );
            },
        ],
        [
            'watch deployment setting',
            (project: any) => {
                setTargetBuildSetting(
                    project,
                    constants.WATCH_APP_TARGET_NAME,
                    'WATCHOS_DEPLOYMENT_TARGET',
                    '9.0'
                );
            },
        ],
    ])('fails closed when an existing graph has a corrupted %s', (_, corrupt) => {
        const project = loadBaseProject();
        applyWatchTargetGraph(project);
        corrupt(project);

        expect(() => applyWatchTargetGraph(project)).toThrow(constants.WATCH_GRAPH_CONFLICT_ERROR);
    });

    it('fails closed when Release is replaced by a duplicate Debug configuration', () => {
        const project = loadBaseProject();
        applyWatchTargetGraph(project);
        const releaseConfiguration = getTargetBuildConfigurations(
            project,
            constants.WATCH_APP_TARGET_NAME
        ).find(({ name }: { name: string }) => name === 'Release');
        releaseConfiguration.name = 'Debug';

        expect(() => applyWatchTargetGraph(project)).toThrow(constants.WATCH_GRAPH_CONFLICT_ERROR);
    });

    it.each([constants.WATCH_APP_TARGET_NAME, constants.WATCH_WIDGET_TARGET_NAME])(
        'fails closed when %s is missing its Frameworks phase',
        targetName => {
            const project = loadBaseProject();
            applyWatchTargetGraph(project);
            const [, target] = getNativeTarget(project, targetName);
            target.buildPhases = target.buildPhases.filter(
                ({ comment }: { comment: string }) => comment !== 'Frameworks'
            );

            expect(() => applyWatchTargetGraph(project)).toThrow(
                constants.WATCH_GRAPH_CONFLICT_ERROR
            );
        }
    );

    it.each([
        ['ARCHS', 'armv7k'],
        ['CLANG_ENABLE_MODULES', 'NO'],
        ['CODE_SIGN_STYLE', 'Manual'],
        ['DEVELOPMENT_TEAM', 'CORRUPTED'],
        ['GENERATE_INFOPLIST_FILE', 'YES'],
        ['LD_RUNPATH_SEARCH_PATHS', 'corrupted'],
        ['PRODUCT_NAME', 'Corrupted'],
        ['SDKROOT', 'iphoneos'],
        ['SKIP_INSTALL', 'NO'],
        ['SWIFT_VERSION', '4.0'],
        ['TARGETED_DEVICE_FAMILY', '1'],
        ['APPLICATION_EXTENSION_API_ONLY', 'YES'],
    ])('fails closed when existing watch setting %s is corrupted', (setting, value) => {
        const project = loadBaseProject();
        applyWatchTargetGraph(project);
        setTargetBuildSetting(project, constants.WATCH_APP_TARGET_NAME, setting, value);

        expect(() => applyWatchTargetGraph(project)).toThrow(constants.WATCH_GRAPH_CONFLICT_ERROR);
    });

    it('fails closed when the widget extension-only setting is disabled', () => {
        const project = loadBaseProject();
        applyWatchTargetGraph(project);
        setTargetBuildSetting(
            project,
            constants.WATCH_WIDGET_TARGET_NAME,
            'APPLICATION_EXTENSION_API_ONLY',
            'NO'
        );

        expect(() => applyWatchTargetGraph(project)).toThrow(constants.WATCH_GRAPH_CONFLICT_ERROR);
    });

    it('accepts an explicitly disabled extension-only setting on the watch app', () => {
        const project = loadBaseProject();
        applyWatchTargetGraph(project);
        setTargetBuildSetting(
            project,
            constants.WATCH_APP_TARGET_NAME,
            'APPLICATION_EXTENSION_API_ONLY',
            'NO'
        );

        expect(() => applyWatchTargetGraph(project)).not.toThrow();
    });

    it('preserves a foreign iOS extension embed while relocating the widget embed', () => {
        const project = loadBaseProject();
        project.hash.project.objects.PBXTargetDependency = {};
        project.hash.project.objects.PBXContainerItemProxy = {};
        project.addTarget(
            'Existing Extension',
            'app_extension',
            'Existing Extension',
            'app.tao.ios.existing'
        );

        applyWatchTargetGraph(project);
        const graph = summarizeTargetGraph(project);
        const iosTarget = graph.find(({ name }: { name: string }) => name === 'TAOApp');
        const watchTarget = graph.find(
            ({ name }: { name: string }) => name === constants.WATCH_APP_TARGET_NAME
        );
        const iosCopyPhases = iosTarget.phases.filter(
            ({ type }: { type: string }) => type === 'PBXCopyFilesBuildPhase'
        );

        expect(iosTarget.dependencies).toEqual([
            'Existing Extension',
            constants.WATCH_APP_TARGET_NAME,
        ]);
        expect(iosCopyPhases).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    files: ['Existing Extension.appex'],
                    name: 'Copy Files',
                }),
                expect.objectContaining({
                    files: [`${constants.WATCH_APP_TARGET_NAME}.app`],
                    name: 'Copy Watch Content',
                }),
            ])
        );
        expect(iosCopyPhases).toHaveLength(2);
        expect(iosCopyPhases.flatMap(({ files }: { files: string[] }) => files)).not.toContain(
            `${constants.WATCH_WIDGET_TARGET_NAME}.appex`
        );
        expect(watchTarget.dependencies).toEqual([constants.WATCH_WIDGET_TARGET_NAME]);
        expect(
            watchTarget.phases.find(
                ({ name }: { name: string }) => name === 'Embed Foundation Extensions'
            ).files
        ).toEqual([`${constants.WATCH_WIDGET_TARGET_NAME}.appex`]);
    });

    it('fails closed on a conflicting or partially existing target', () => {
        const project = loadBaseProject();
        project.hash.project.objects.PBXTargetDependency = {};
        project.hash.project.objects.PBXContainerItemProxy = {};
        project.addTarget(
            constants.WATCH_APP_TARGET_NAME,
            'app_extension',
            constants.WATCH_APP_TARGET_NAME,
            'app.tao.conflict'
        );

        expect(() => applyWatchTargetGraph(project)).toThrow(constants.WATCH_GRAPH_CONFLICT_ERROR);
    });

    it('copies tracked native inputs into generated iOS output', () => {
        const destinationRoot = makeTemporaryDirectory();

        copyCanonicalWatchSources(process.cwd(), destinationRoot);

        for (const relativePath of [
            ...constants.WATCH_APP_FILES.sources,
            constants.WATCH_APP_FILES.infoPlist,
            constants.WATCH_APP_FILES.entitlements,
            ...constants.WATCH_WIDGET_FILES.sources,
            constants.WATCH_WIDGET_FILES.infoPlist,
            constants.WATCH_WIDGET_FILES.entitlements,
            ...constants.IOS_WATCH_CONNECTIVITY_FILES,
        ]) {
            expect(fs.existsSync(path.join(destinationRoot, relativePath))).toBe(true);
        }
    });

    it('bootstraps Watch Connectivity from the generated iOS app lifecycle', () => {
        const destinationRoot = makeTemporaryDirectory();
        const appDirectory = path.join(destinationRoot, 'TAOApp');
        fs.mkdirSync(appDirectory);
        const appDelegate = path.join(appDirectory, 'AppDelegate.swift');
        fs.writeFileSync(
            appDelegate,
            `  public override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    return true
  }

  public override func application(
    _ application: UIApplication,
    continue userActivity: NSUserActivity,
    restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void
  ) -> Bool {
    return false
  }
`
        );

        patchIosAppDelegate(destinationRoot);
        patchIosAppDelegate(destinationRoot);

        expect(
            fs.readFileSync(appDelegate, 'utf8').match(/TAOWatchConnectivityModule\.bootstrap\(\)/g)
        ).toHaveLength(1);
    });

    it('retries an exact native snapshot after transport failure instead of coalescing or rejecting it', () => {
        const source = fs.readFileSync(
            path.join(
                process.cwd(),
                'native/ios/TAOWatchConnectivity/TAOWatchConnectivityModule.swift'
            ),
            'utf8'
        );

        expect(source).toMatch(
            /TAOWatchConnectivityPolicy\.shouldCoalesce\([\s\S]*?isExactRetry: isExactRetry[\s\S]*?return[\s\S]*?else if let previous,\s+!isExactRetry,[\s\S]*?staleRejected/
        );
        const policy = fs.readFileSync(
            path.join(
                process.cwd(),
                'native/ios/TAOWatchConnectivity/WatchConnectivityPolicy.swift'
            ),
            'utf8'
        );
        expect(policy).toMatch(
            /isExactRetry && !privacyClearPending &&[\s\S]*?transportState == "sent"[\s\S]*?transportState == "current"/
        );
    });

    it('preserves a native privacy-clear pending marker across context failure for an exact retry', () => {
        const source = fs.readFileSync(
            path.join(
                process.cwd(),
                'native/ios/TAOWatchConnectivity/TAOWatchConnectivityModule.swift'
            ),
            'utf8'
        );
        const pendingSet = source.indexOf(
            'self.defaults.set(true, forKey: WatchStatusKey.privacyClearPending)'
        );
        const contextUpdate = source.indexOf('try session.updateApplicationContext');
        const pendingRetryCheck = source.indexOf(
            'defaults.bool(forKey: WatchStatusKey.privacyClearPending)',
            contextUpdate
        );
        const durableClear = source.indexOf('session.transferUserInfo', pendingRetryCheck);
        const pendingCleared = source.indexOf(
            'defaults.set(false, forKey: WatchStatusKey.privacyClearPending)',
            durableClear
        );

        expect(pendingSet).toBeGreaterThan(-1);
        expect(contextUpdate).toBeGreaterThan(pendingSet);
        expect(pendingRetryCheck).toBeGreaterThan(contextUpdate);
        expect(durableClear).toBeGreaterThan(pendingRetryCheck);
        expect(pendingCleared).toBeGreaterThan(durableClear);
    });

    it('tracks native durable transfer completion and exact receipt identity', () => {
        const iosSource = fs.readFileSync(
            path.join(
                process.cwd(),
                'native/ios/TAOWatchConnectivity/TAOWatchConnectivityModule.swift'
            ),
            'utf8'
        );
        const watchSource = fs.readFileSync(
            path.join(
                process.cwd(),
                'native/watch/TAOapp Watch App/WatchConnectivityReceiver.swift'
            ),
            'utf8'
        );

        expect(iosSource).toContain('private static let namespace = "app.tao.watchConnectivity."');
        expect(iosSource).toMatch(
            /didFinish userInfoTransfer: WCSessionUserInfoTransfer,[\s\S]*?privacyClearPending[\s\S]*?clearAutoRetryIdentity/
        );
        expect(iosSource).toMatch(
            /let generatedAt = Self\.receiptInteger\(userInfo\["generatedAt"\]\)[\s\S]*?TAOWatchConnectivityPolicy\.receiptMatches/
        );
        expect(watchSource).toContain(
            'static let pendingReceipt = "TAOWatchReceiver.pendingReceipt"'
        );
        expect(watchSource).toMatch(
            /didFinish userInfoTransfer: WCSessionUserInfoTransfer,[\s\S]*?TAOWatchConnectivityPolicy\.durableTransferCompletion[\s\S]*?receiptAutoRetryIdentity/
        );
        const cancellationMarkerConsumption = watchSource.indexOf(
            'let intentionallyCancelled = self.intentionallyCancelledTransfers.remove('
        );
        const pendingReceiptGuard = watchSource.indexOf(
            'let pending = self.defaults.dictionary(forKey: Key.pendingReceipt)',
            cancellationMarkerConsumption
        );
        expect(cancellationMarkerConsumption).toBeGreaterThan(-1);
        expect(pendingReceiptGuard).toBeGreaterThan(cancellationMarkerConsumption);
    });

    it('cancels obsolete privacy clears before companion availability guards', () => {
        const iosSource = fs.readFileSync(
            path.join(
                process.cwd(),
                'native/ios/TAOWatchConnectivity/TAOWatchConnectivityModule.swift'
            ),
            'utf8'
        );
        const sendStart = iosSource.indexOf('private func send(');
        const sendEnd = iosSource.indexOf(
            'private func cancelOutstandingPrivacyClears(',
            sendStart
        );
        const sendBody = iosSource.slice(sendStart, sendEnd);
        const privateGuard = sendBody.indexOf('if snapshot.privacyMode == "private"');
        const clearCancellation = sendBody.indexOf('cancelOutstandingPrivacyClears(in: session)');
        const pendingCleared = sendBody.indexOf(
            'defaults.set(false, forKey: WatchStatusKey.privacyClearPending)'
        );
        const pairedGuard = sendBody.indexOf('guard session.isPaired');
        const installedGuard = sendBody.indexOf('guard session.isWatchAppInstalled');

        expect(sendEnd).toBeGreaterThan(sendStart);
        expect(privateGuard).toBeGreaterThan(-1);
        expect(clearCancellation).toBeGreaterThan(privateGuard);
        expect(pendingCleared).toBeGreaterThan(clearCancellation);
        expect(pendingCleared).toBeLessThan(pairedGuard);
        expect(pendingCleared).toBeLessThan(installedGuard);
    });

    it('retires a redundant privacy clear after an exact watch receipt', () => {
        const iosSource = fs.readFileSync(
            path.join(
                process.cwd(),
                'native/ios/TAOWatchConnectivity/TAOWatchConnectivityModule.swift'
            ),
            'utf8'
        );

        const receiptStart = iosSource.indexOf('private func acceptReceipt(');
        const receiptEnd = iosSource.indexOf('private func persistStatus(', receiptStart);
        const receiptBody = iosSource.slice(receiptStart, receiptEnd);
        const exactReceiptGuard = receiptBody.indexOf('TAOWatchConnectivityPolicy.receiptMatches(');
        const currentStatus = receiptBody.indexOf('persistStatus(.current)');
        const clearCancellation = receiptBody.indexOf(
            'cancelOutstandingPrivacyClears(in: session)'
        );
        const pendingCleared = receiptBody.indexOf(
            'defaults.set(false, forKey: WatchStatusKey.privacyClearPending)'
        );

        expect(receiptEnd).toBeGreaterThan(receiptStart);
        expect(exactReceiptGuard).toBeGreaterThan(-1);
        expect(currentStatus).toBeGreaterThan(exactReceiptGuard);
        expect(clearCancellation).toBeGreaterThan(currentStatus);
        expect(pendingCleared).toBeGreaterThan(clearCancellation);
    });

    it('consumes the latest application context when the watch session activates', () => {
        const watchSource = fs.readFileSync(
            path.join(
                process.cwd(),
                'native/watch/TAOapp Watch App/WatchConnectivityReceiver.swift'
            ),
            'utf8'
        );

        expect(watchSource).toMatch(
            /activationDidCompleteWith activationState:[\s\S]*?activationState == \.activated[\s\S]*?handleApplicationContext\(session\.receivedApplicationContext\)/
        );
        expect(watchSource).toMatch(
            /didReceiveApplicationContext applicationContext:[\s\S]*?handleApplicationContext\(applicationContext\)/
        );
    });

    it('defines exact plist and entitlement semantics', () => {
        const watchInfo = readCanonicalPlist(constants.WATCH_APP_FILES.infoPlist);
        const widgetInfo = readCanonicalPlist(constants.WATCH_WIDGET_FILES.infoPlist);

        expect(watchInfo).toMatchObject({
            CFBundleShortVersionString: '$(MARKETING_VERSION)',
            CFBundleVersion: '$(CURRENT_PROJECT_VERSION)',
            WKApplication: true,
            WKCompanionAppBundleIdentifier: constants.IOS_BUNDLE_IDENTIFIER,
            WKRunsIndependentlyOfCompanionApp: false,
        });
        expect(watchInfo.WKAppBundleIdentifier).toBeUndefined();
        expect(watchInfo.WKWatchKitApp).toBeUndefined();
        expect(watchInfo.WKWatchOnly).toBeUndefined();
        expect(widgetInfo.NSExtension).toEqual({
            NSExtensionPointIdentifier: 'com.apple.widgetkit-extension',
        });
        for (const entitlements of [
            constants.WATCH_APP_FILES.entitlements,
            constants.WATCH_WIDGET_FILES.entitlements,
        ]) {
            expect(
                readCanonicalPlist(entitlements)['com.apple.security.application-groups']
            ).toEqual([constants.WATCH_APP_GROUP]);
        }
    });

    it('normalizes at most one validated CocoaPods privacy manifest resource', () => {
        const iosRoot = makeTemporaryDirectory();
        const taoAppRoot = path.join(iosRoot, 'TAOApp');
        fs.mkdirSync(taoAppRoot);
        fs.writeFileSync(
            path.join(taoAppRoot, 'PrivacyInfo.xcprivacy'),
            plist.build({
                NSPrivacyTracking: false,
                NSPrivacyAccessedAPITypes: [],
            })
        );
        const privacyManifest = 'TAOApp/PrivacyInfo.xcprivacy';
        const canonicalResource = 'TAOapp Watch App/Assets.xcassets';

        expect(normalizeWatchResources(iosRoot, [canonicalResource, privacyManifest])).toEqual([
            canonicalResource,
        ]);
        expect(() =>
            normalizeWatchResources(iosRoot, [canonicalResource, privacyManifest, privacyManifest])
        ).toThrow('must appear at most once');
        expect(normalizeWatchResources(iosRoot, [canonicalResource, 'Unexpected'])).toEqual([
            canonicalResource,
            'Unexpected',
        ]);
    });

    it('declares the complete nested watch target hierarchy for pre-mod EAS discovery', () => {
        const config = appConfig({ config: {} });

        expect(config.extra.eas.build.experimental.ios.appExtensions).toEqual([
            {
                targetName: constants.WATCH_APP_TARGET_NAME,
                bundleIdentifier: constants.WATCH_APP_BUNDLE_IDENTIFIER,
                parentBundleIdentifier: constants.IOS_BUNDLE_IDENTIFIER,
                entitlements: {
                    'com.apple.security.application-groups': [constants.WATCH_APP_GROUP],
                },
            },
            {
                targetName: constants.WATCH_WIDGET_TARGET_NAME,
                bundleIdentifier: constants.WATCH_WIDGET_BUNDLE_IDENTIFIER,
                parentBundleIdentifier: constants.WATCH_APP_BUNDLE_IDENTIFIER,
                entitlements: {
                    'com.apple.security.application-groups': [constants.WATCH_APP_GROUP],
                },
            },
        ]);
    });

    it('does not mutate Android config or add Android mods', () => {
        const input = {
            name: 'TAOApp',
            slug: 'taoapp',
            android: { package: 'com.taoapp.mobile' },
        };

        const output = withAppleWatch(input);

        expect(output.android).toEqual(input.android);
        expect(output.mods?.android).toBeUndefined();
    });

    it('fingerprints the config plugin and all tracked native watch inputs', () => {
        // Only the watch entries are this test's business; other subsystems declare their own
        // sources in the same list — see fingerprint-sources.test.ts.
        expect(fingerprintConfig.extraSources).toEqual(
            expect.arrayContaining([
                {
                    type: 'file',
                    filePath: 'plugins/withAppleWatch.js',
                    reasons: ['apple-watch-config-plugin'],
                },
                {
                    type: 'dir',
                    filePath: 'native/watch',
                    reasons: ['apple-watch-swift-assets-plists-and-entitlements'],
                },
                {
                    type: 'dir',
                    filePath: 'native/ios/TAOWatchConnectivity',
                    reasons: ['apple-watch-connectivity-native-bridge'],
                },
            ])
        );
    });
});

describe('the watch formats like the phone and scrolls like the portfolio', () => {
    const watchDir = path.join(process.cwd(), 'native/watch');
    const swiftFiles = (dir: string): string[] =>
        fs
            .readdirSync(dir, { withFileTypes: true })
            .flatMap(entry =>
                entry.isDirectory()
                    ? swiftFiles(path.join(dir, entry.name))
                    : entry.name.endsWith('.swift')
                      ? [path.join(dir, entry.name)]
                      : []
            );

    it('no watch source follows the device locale', () => {
        const files = swiftFiles(watchDir);
        expect(files.length).toBeGreaterThan(0);
        for (const file of files) {
            const source = fs.readFileSync(file, 'utf8');
            expect(source).not.toMatch(/autoupdatingCurrent|Locale\.current/);
        }
    });

    it('both presentations pin en_US — the phone’s format, never POSIX', () => {
        for (const name of ['WatchPricePresentation.swift', 'WatchPrivatePresentation.swift']) {
            const source = fs.readFileSync(path.join(watchDir, 'TAOapp Watch App', name), 'utf8');
            expect(source).toContain('Locale(identifier: "en_US")');
            expect(source).not.toContain('en_US_POSIX');
        }
    });

    it('the account page scrolls, hides its indicator, and never anchors mid-content', () => {
        const source = fs.readFileSync(
            path.join(watchDir, 'TAOapp Watch App', 'ContentView.swift'),
            'utf8'
        );
        const slice = source.slice(
            source.indexOf('struct TAOWatchAccountView'),
            source.indexOf('struct TAOWatchAccountIcon')
        );
        expect(slice).toMatch(/ScrollView\s*\{/);
        expect(slice).toContain('.scrollIndicators(.hidden)');
        // Short content must not bounce: the bounce would eat the swipe to the portfolio.
        expect(slice).toContain('.scrollBounceBehavior(.basedOnSize)');
        expect(slice).not.toContain('defaultScrollAnchor');
        expect(slice).not.toContain('No scroll view of its own');
        expect(slice).not.toContain('maxHeight: .infinity');
    });
});
