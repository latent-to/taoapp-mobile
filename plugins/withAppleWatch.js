const fs = require('fs');
const path = require('path');
const { withDangerousMod, withXcodeProject } = require('@expo/config-plugins');

// The iOS target prebuild generates from the app name in app.config.js.
const MAIN_APP_TARGET_NAME = 'TAOApp';
const WATCH_APP_TARGET_NAME = 'TAOapp Watch App';
const WATCH_WIDGET_TARGET_NAME = 'TAOapp Watch Widgets';
const WATCH_APP_BUNDLE_IDENTIFIER = 'app.tao.ios.watchkitapp';
const WATCH_WIDGET_BUNDLE_IDENTIFIER = 'app.tao.ios.watchkitapp.widgets';
const WATCH_APP_GROUP = 'group.app.tao.ios.watchkitapp';
const IOS_BUNDLE_IDENTIFIER = 'app.tao.ios';
const WATCH_DEPLOYMENT_TARGET = '10.0';
const IOS_DEPLOYMENT_TARGET = '16.4';
const WATCH_NATIVE_SOURCE_DIRECTORY = 'native/watch';
const IOS_WATCH_CONNECTIVITY_SOURCE_DIRECTORY = 'native/ios/TAOWatchConnectivity';
const IOS_WATCH_CONNECTIVITY_GROUP = 'TAOWatchConnectivity';
const IOS_WATCH_CONNECTIVITY_FILES = [
    `${IOS_WATCH_CONNECTIVITY_GROUP}/TAOWatchConnectivityModule.m`,
    `${IOS_WATCH_CONNECTIVITY_GROUP}/TAOWatchConnectivityModule.swift`,
    `${IOS_WATCH_CONNECTIVITY_GROUP}/WatchConnectivityPolicy.swift`,
    `${IOS_WATCH_CONNECTIVITY_GROUP}/WatchSnapshotSchema.swift`,
];
const WATCH_GRAPH_CONFLICT_ERROR = 'Conflicting existing Apple Watch target graph.';

const WATCH_APP_FILES = {
    infoPlist: `${WATCH_APP_TARGET_NAME}/Info.plist`,
    entitlements: `${WATCH_APP_TARGET_NAME}/${WATCH_APP_TARGET_NAME}.entitlements`,
    sources: [
        `${WATCH_APP_TARGET_NAME}/TAOWatchApp.swift`,
        `${WATCH_APP_TARGET_NAME}/ContentView.swift`,
        `${WATCH_APP_TARGET_NAME}/WatchAppDelegate.swift`,
        `${WATCH_APP_TARGET_NAME}/WatchConnectivityReceiver.swift`,
        `${WATCH_APP_TARGET_NAME}/WatchSnapshotStore.swift`,
        `${WATCH_APP_TARGET_NAME}/WatchPricePresentation.swift`,
        `${WATCH_APP_TARGET_NAME}/WatchPrivatePresentation.swift`,
        `${IOS_WATCH_CONNECTIVITY_GROUP}/WatchConnectivityPolicy.swift`,
        `${IOS_WATCH_CONNECTIVITY_GROUP}/WatchSnapshotSchema.swift`,
    ],
    projectSources: [
        `${WATCH_APP_TARGET_NAME}/TAOWatchApp.swift`,
        `${WATCH_APP_TARGET_NAME}/ContentView.swift`,
        `${WATCH_APP_TARGET_NAME}/WatchAppDelegate.swift`,
        `${WATCH_APP_TARGET_NAME}/WatchConnectivityReceiver.swift`,
        `${WATCH_APP_TARGET_NAME}/WatchSnapshotStore.swift`,
        `${WATCH_APP_TARGET_NAME}/WatchPricePresentation.swift`,
        `${WATCH_APP_TARGET_NAME}/WatchPrivatePresentation.swift`,
    ],
    resources: [`${WATCH_APP_TARGET_NAME}/Assets.xcassets`],
};

const WATCH_WIDGET_FILES = {
    infoPlist: `${WATCH_WIDGET_TARGET_NAME}/Info.plist`,
    entitlements: `${WATCH_WIDGET_TARGET_NAME}/${WATCH_WIDGET_TARGET_NAME}.entitlements`,
    sources: [
        `${WATCH_WIDGET_TARGET_NAME}/TAOWatchWidgets.swift`,
        `${WATCH_APP_TARGET_NAME}/WatchSnapshotStore.swift`,
        `${WATCH_APP_TARGET_NAME}/WatchPricePresentation.swift`,
        `${WATCH_APP_TARGET_NAME}/WatchPrivatePresentation.swift`,
        `${IOS_WATCH_CONNECTIVITY_GROUP}/WatchConnectivityPolicy.swift`,
        `${IOS_WATCH_CONNECTIVITY_GROUP}/WatchSnapshotSchema.swift`,
    ],
    projectSources: [`${WATCH_WIDGET_TARGET_NAME}/TAOWatchWidgets.swift`],
    resources: [],
};

function unquote(value) {
    return typeof value === 'string' ? value.replace(/^"(.*)"$/, '$1') : value;
}

function nonCommentEntries(section = {}) {
    return Object.entries(section).filter(([key]) => !key.endsWith('_comment'));
}

function removeUndefinedProperties(value) {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
        if (child === undefined) {
            delete value[key];
        } else {
            removeUndefinedProperties(child);
        }
    }
}

function findTarget(project, targetName) {
    return nonCommentEntries(project.pbxNativeTargetSection()).find(
        ([, target]) => unquote(target.name) === targetName
    );
}

function getTargetBuildConfigurations(project, target) {
    const configurationList = project.pbxXCConfigurationList()[target.buildConfigurationList];
    if (!configurationList) {
        throw new Error(`Missing build configuration list for target ${unquote(target.name)}.`);
    }

    const configurations = project.pbxXCBuildConfigurationSection();
    return configurationList.buildConfigurations.map(({ value }) => {
        const configuration = configurations[value];
        if (!configuration) {
            throw new Error(
                `Missing build configuration ${value} for target ${unquote(target.name)}.`
            );
        }
        return configuration;
    });
}

function getTargetBundleIdentifiers(project, target) {
    return new Set(
        getTargetBuildConfigurations(project, target).map(configuration =>
            unquote(configuration.buildSettings.PRODUCT_BUNDLE_IDENTIFIER)
        )
    );
}

function findTargetByBundleIdentifier(project, bundleIdentifier) {
    return nonCommentEntries(project.pbxNativeTargetSection()).find(([, target]) =>
        getTargetBundleIdentifiers(project, target).has(bundleIdentifier)
    );
}

function getMainTargetVersionSettings(project) {
    const mainTarget = findTarget(project, MAIN_APP_TARGET_NAME);
    if (!mainTarget) {
        throw new Error(`Expected the generated iOS target ${MAIN_APP_TARGET_NAME}.`);
    }

    const configurations = getTargetBuildConfigurations(project, mainTarget[1]);
    return Object.fromEntries(
        configurations.map(configuration => [
            configuration.name,
            {
                CURRENT_PROJECT_VERSION: configuration.buildSettings.CURRENT_PROJECT_VERSION,
                MARKETING_VERSION: configuration.buildSettings.MARKETING_VERSION,
                DEVELOPMENT_TEAM: configuration.buildSettings.DEVELOPMENT_TEAM,
            },
        ])
    );
}

function setTargetBuildSettings(
    project,
    target,
    { bundleIdentifier, infoPlist, entitlements, isWidget, versionSettings }
) {
    for (const configuration of getTargetBuildConfigurations(project, target)) {
        const inheritedVersion = versionSettings[configuration.name];
        if (!inheritedVersion) {
            throw new Error(`The containing app has no ${configuration.name} build configuration.`);
        }

        configuration.buildSettings = {
            ARCHS: '"$(ARCHS_STANDARD)"',
            ...(isWidget ? {} : { ASSETCATALOG_COMPILER_APPICON_NAME: 'AppIcon' }),
            CLANG_ENABLE_MODULES: 'YES',
            CODE_SIGN_ENTITLEMENTS: `"${entitlements}"`,
            CODE_SIGN_STYLE: 'Automatic',
            CURRENT_PROJECT_VERSION: inheritedVersion.CURRENT_PROJECT_VERSION,
            DEVELOPMENT_TEAM: inheritedVersion.DEVELOPMENT_TEAM,
            GENERATE_INFOPLIST_FILE: 'NO',
            INFOPLIST_FILE: `"${infoPlist}"`,
            LD_RUNPATH_SEARCH_PATHS: isWidget
                ? '"$(inherited) @executable_path/../../Frameworks @executable_path/Frameworks"'
                : '"$(inherited) @executable_path/Frameworks"',
            MARKETING_VERSION: inheritedVersion.MARKETING_VERSION,
            PRODUCT_BUNDLE_IDENTIFIER: `"${bundleIdentifier}"`,
            PRODUCT_NAME: `"${unquote(target.productName)}"`,
            SDKROOT: 'watchos',
            SKIP_INSTALL: 'YES',
            SUPPORTED_PLATFORMS: '"watchos watchsimulator"',
            SWIFT_VERSION: '5.0',
            TARGETED_DEVICE_FAMILY: '4',
            WATCHOS_DEPLOYMENT_TARGET: WATCH_DEPLOYMENT_TARGET,
            ...(isWidget ? { APPLICATION_EXTENSION_API_ONLY: 'YES' } : {}),
        };
    }
}

function inheritTargetVersions(project, target, versionSettings) {
    for (const configuration of getTargetBuildConfigurations(project, target)) {
        const inheritedVersion = versionSettings[configuration.name];
        if (!inheritedVersion) continue;
        configuration.buildSettings.CURRENT_PROJECT_VERSION =
            inheritedVersion.CURRENT_PROJECT_VERSION;
        configuration.buildSettings.MARKETING_VERSION = inheritedVersion.MARKETING_VERSION;
    }
}

function addBuildPhases(project, targetUuid, { includeResources }) {
    project.addBuildPhase([], 'PBXSourcesBuildPhase', 'Sources', targetUuid);
    project.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', targetUuid);
    if (includeResources) {
        project.addBuildPhase([], 'PBXResourcesBuildPhase', 'Resources', targetUuid);
    }
}

function addProductEmbedPhase(project, targetUuid, productTarget, phaseName, folderType) {
    const objects = project.hash.project.objects;
    const productReference = objects.PBXFileReference[productTarget.productReference];
    if (!productReference) {
        throw new Error(`Missing product reference for ${productTarget.name}.`);
    }

    const productName = unquote(productReference.path || productReference.name);
    const buildFileUuid = project.generateUuid();
    const buildFileComment = `${productName} in ${phaseName}`;
    objects.PBXBuildFile[buildFileUuid] = {
        isa: 'PBXBuildFile',
        fileRef: productTarget.productReference,
        fileRef_comment: productName,
    };
    objects.PBXBuildFile[`${buildFileUuid}_comment`] = buildFileComment;

    const phase = project.addBuildPhase(
        [],
        'PBXCopyFilesBuildPhase',
        phaseName,
        targetUuid,
        folderType
    );
    phase.buildPhase.files.push({
        value: buildFileUuid,
        comment: buildFileComment,
    });
}

function addGroupToRoot(project, group, groupName) {
    const rootProject = project.getFirstProject().firstProject;
    const rootGroup = project.hash.project.objects.PBXGroup[rootProject.mainGroup];
    rootGroup.children.push({ value: group.uuid, comment: groupName });
}

function addTargetFiles(project, targetUuid, targetName, files) {
    const group = project.addPbxGroup([], `"${targetName}"`, '""');
    addGroupToRoot(project, group, targetName);

    for (const source of files.projectSources || files.sources) {
        project.addSourceFile(source, { target: targetUuid }, group.uuid);
    }
    for (const resource of files.resources) {
        const file = project.addFile(resource, group.uuid);
        file.target = targetUuid;
        file.uuid = project.generateUuid();
        project.addToPbxBuildFileSection(file);
        project.addToPbxResourcesBuildPhase(file);
    }
    project.addFile(files.infoPlist, group.uuid);
    project.addFile(files.entitlements, group.uuid);
}

function addIosWatchConnectivityFiles(project, iosTargetUuid) {
    const group = project.addPbxGroup([], `"${IOS_WATCH_CONNECTIVITY_GROUP}"`, '""');
    addGroupToRoot(project, group, IOS_WATCH_CONNECTIVITY_GROUP);
    for (const source of IOS_WATCH_CONNECTIVITY_FILES) {
        project.addSourceFile(source, { target: iosTargetUuid }, group.uuid);
    }
}

function addExistingSourceToTarget(project, targetUuid, sourcePath) {
    const objects = project.hash.project.objects;
    const sourceReference = nonCommentEntries(objects.PBXFileReference).find(
        ([, reference]) => unquote(reference.path) === sourcePath
    );
    if (!sourceReference) {
        throw new Error(`Missing shared source reference ${sourcePath}.`);
    }
    const [fileRef, reference] = sourceReference;
    const fileName = unquote(reference.name || reference.path);
    const buildFileUuid = project.generateUuid();
    const buildFileComment = `${fileName} in Sources`;
    objects.PBXBuildFile[buildFileUuid] = {
        isa: 'PBXBuildFile',
        fileRef,
        fileRef_comment: fileName,
    };
    objects.PBXBuildFile[`${buildFileUuid}_comment`] = buildFileComment;
    project.pbxSourcesBuildPhaseObj(targetUuid).files.push({
        value: buildFileUuid,
        comment: buildFileComment,
    });
}

function removeTargetDependency(project, targetUuid, dependencyUuid) {
    const objects = project.hash.project.objects;
    const target = objects.PBXNativeTarget[targetUuid];
    const dependencySection = objects.PBXTargetDependency || {};
    const proxySection = objects.PBXContainerItemProxy || {};

    let removedDependencyCount = 0;
    target.dependencies = target.dependencies.filter(dependencyReference => {
        const dependency = dependencySection[dependencyReference.value];
        if (!dependency || dependency.target !== dependencyUuid) {
            return true;
        }
        removedDependencyCount += 1;
        const proxyUuid = dependency.targetProxy;
        delete dependencySection[dependencyReference.value];
        delete dependencySection[`${dependencyReference.value}_comment`];
        delete proxySection[proxyUuid];
        delete proxySection[`${proxyUuid}_comment`];
        return false;
    });
    return removedDependencyCount;
}

function removeBuildPhase(project, targetUuid, phaseUuid) {
    const objects = project.hash.project.objects;
    const target = objects.PBXNativeTarget[targetUuid];
    target.buildPhases = target.buildPhases.filter(
        phaseReference => phaseReference.value !== phaseUuid
    );

    for (const sectionName of Object.keys(objects)) {
        if (!sectionName.endsWith('BuildPhase')) continue;
        const section = objects[sectionName];
        if (section && section[phaseUuid]) {
            delete section[phaseUuid];
            delete section[`${phaseUuid}_comment`];
            return;
        }
    }
}

function removeAutomaticIosWidgetEmbedding(
    project,
    iosTargetUuid,
    widgetTargetUuid,
    existingCopyPhaseUuids
) {
    const objects = project.hash.project.objects;
    const iosTarget = objects.PBXNativeTarget[iosTargetUuid];
    const widgetTarget = objects.PBXNativeTarget[widgetTargetUuid];
    const copyPhases = objects.PBXCopyFilesBuildPhase || {};
    const buildFiles = objects.PBXBuildFile || {};
    const widgetBuildFileUuids = new Set();
    const widgetPhaseUuids = new Set();

    for (const phaseReference of iosTarget.buildPhases) {
        const copyPhase = copyPhases[phaseReference.value];
        if (!copyPhase) continue;

        copyPhase.files = (copyPhase.files || []).filter(fileReference => {
            const buildFile = buildFiles[fileReference.value];
            if (buildFile?.fileRef !== widgetTarget.productReference) {
                return true;
            }
            widgetBuildFileUuids.add(fileReference.value);
            widgetPhaseUuids.add(phaseReference.value);
            return false;
        });
    }

    if (widgetBuildFileUuids.size !== 1) {
        throw new Error('Expected one temporary iOS widget product embed reference.');
    }
    for (const buildFileUuid of widgetBuildFileUuids) {
        delete buildFiles[buildFileUuid];
        delete buildFiles[`${buildFileUuid}_comment`];
    }

    for (const phaseReference of [...iosTarget.buildPhases]) {
        const copyPhase = copyPhases[phaseReference.value];
        if (
            copyPhase &&
            copyPhase.files.length === 0 &&
            (widgetPhaseUuids.has(phaseReference.value) ||
                !existingCopyPhaseUuids.has(phaseReference.value))
        ) {
            removeBuildPhase(project, iosTargetUuid, phaseReference.value);
        }
    }

    if (removeTargetDependency(project, iosTargetUuid, widgetTargetUuid) !== 1) {
        throw new Error('Expected one temporary iOS widget target dependency.');
    }
}

function renameCopyWatchPhase(project, iosTargetUuid) {
    const iosTarget = project.hash.project.objects.PBXNativeTarget[iosTargetUuid];
    const phaseReference = iosTarget.buildPhases.find(
        reference => reference.comment === 'Embed Watch Content'
    );
    if (!phaseReference) {
        throw new Error('Expected the iOS Embed Watch Content phase.');
    }

    phaseReference.comment = 'Copy Watch Content';
    const phase = project.hash.project.objects.PBXCopyFilesBuildPhase[phaseReference.value];
    phase.name = '"Copy Watch Content"';
    project.hash.project.objects.PBXCopyFilesBuildPhase[`${phaseReference.value}_comment`] =
        'Copy Watch Content';
}

function summarizeTargetGraph(project) {
    const objects = project.hash.project.objects;
    const buildFiles = objects.PBXBuildFile || {};
    const fileReferences = objects.PBXFileReference || {};
    const dependencies = objects.PBXTargetDependency || {};
    const productTargetsByFileReference = new Map(
        nonCommentEntries(objects.PBXNativeTarget).map(([, target]) => [
            target.productReference,
            unquote(target.name),
        ])
    );

    function resolvePhase(reference) {
        for (const [sectionName, section] of Object.entries(objects)) {
            if (!sectionName.endsWith('BuildPhase') || !section[reference.value]) {
                continue;
            }
            const phase = section[reference.value];
            const phaseBuildFiles = (phase.files || [])
                .map(({ value }) => buildFiles[value])
                .filter(Boolean);
            const files = phaseBuildFiles
                .map(buildFile => fileReferences[buildFile.fileRef])
                .filter(Boolean)
                .map(fileReference => unquote(fileReference.path || fileReference.name))
                .sort();
            return {
                destination: phase.dstSubfolderSpec ?? null,
                files,
                name: unquote(phase.name || reference.comment),
                productTargets: phaseBuildFiles
                    .map(buildFile => productTargetsByFileReference.get(buildFile.fileRef))
                    .filter(Boolean)
                    .sort(),
                type: sectionName,
            };
        }
        throw new Error(`Missing build phase ${reference.comment}.`);
    }

    return nonCommentEntries(objects.PBXNativeTarget)
        .map(([targetUuid, target]) => {
            const productReference = fileReferences[target.productReference];
            const targetDependencies = (target.dependencies || [])
                .map(({ value }) => dependencies[value]?.target)
                .filter(Boolean)
                .map(dependencyTargetUuid =>
                    unquote(objects.PBXNativeTarget[dependencyTargetUuid].name)
                )
                .sort();
            const configurations = getTargetBuildConfigurations(project, target)
                .map(configuration => ({
                    appIconName: configuration.buildSettings.ASSETCATALOG_COMPILER_APPICON_NAME,
                    applicationExtensionApiOnly:
                        configuration.buildSettings.APPLICATION_EXTENSION_API_ONLY,
                    architectures: unquote(configuration.buildSettings.ARCHS),
                    bundleIdentifier: unquote(
                        configuration.buildSettings.PRODUCT_BUNDLE_IDENTIFIER
                    ),
                    clangEnableModules: configuration.buildSettings.CLANG_ENABLE_MODULES,
                    codeSignStyle: configuration.buildSettings.CODE_SIGN_STYLE,
                    currentProjectVersion: configuration.buildSettings.CURRENT_PROJECT_VERSION,
                    developmentTeam: configuration.buildSettings.DEVELOPMENT_TEAM,
                    entitlements: unquote(configuration.buildSettings.CODE_SIGN_ENTITLEMENTS),
                    generateInfoPlistFile: configuration.buildSettings.GENERATE_INFOPLIST_FILE,
                    infoPlist: unquote(configuration.buildSettings.INFOPLIST_FILE),
                    iosDeploymentTarget: configuration.buildSettings.IPHONEOS_DEPLOYMENT_TARGET,
                    marketingVersion: configuration.buildSettings.MARKETING_VERSION,
                    name: configuration.name,
                    productName: unquote(configuration.buildSettings.PRODUCT_NAME),
                    platforms: unquote(configuration.buildSettings.SUPPORTED_PLATFORMS),
                    runpathSearchPaths: unquote(
                        configuration.buildSettings.LD_RUNPATH_SEARCH_PATHS
                    ),
                    sdkRoot: configuration.buildSettings.SDKROOT,
                    skipInstall: configuration.buildSettings.SKIP_INSTALL,
                    swiftVersion: configuration.buildSettings.SWIFT_VERSION,
                    targetedDeviceFamily: configuration.buildSettings.TARGETED_DEVICE_FAMILY,
                    watchDeploymentTarget: configuration.buildSettings.WATCHOS_DEPLOYMENT_TARGET,
                }))
                .sort((left, right) => left.name.localeCompare(right.name));

            return {
                configurations,
                dependencies: targetDependencies,
                name: unquote(target.name),
                phases: (target.buildPhases || []).map(resolvePhase),
                product: unquote(productReference?.path || productReference?.name),
                productType: unquote(target.productType),
            };
        })
        .sort((left, right) => left.name.localeCompare(right.name));
}

function assertCanonicalExistingWatchGraph(project) {
    const fail = () => {
        throw new Error(WATCH_GRAPH_CONFLICT_ERROR);
    };
    const exactValues = (actual, expected) =>
        actual.length === expected.length &&
        actual.every((value, index) => value === expected[index]);
    const exactPhase = (target, name, expected) => {
        const phases = target.phases.filter(phase => phase.name === name);
        return (
            phases.length === 1 &&
            phases[0].type === expected.type &&
            phases[0].destination === expected.destination &&
            exactValues(phases[0].files, expected.files) &&
            exactValues(phases[0].productTargets, expected.productTargets)
        );
    };

    try {
        const graph = summarizeTargetGraph(project);
        const matchingTargets = targetName => graph.filter(({ name }) => name === targetName);
        const iosTargets = matchingTargets(MAIN_APP_TARGET_NAME);
        const watchTargets = matchingTargets(WATCH_APP_TARGET_NAME);
        const widgetTargets = matchingTargets(WATCH_WIDGET_TARGET_NAME);
        if (iosTargets.length !== 1 || watchTargets.length !== 1 || widgetTargets.length !== 1) {
            fail();
        }

        const [iosTarget] = iosTargets;
        const [watchTarget] = watchTargets;
        const [widgetTarget] = widgetTargets;
        const watchBundleOwners = graph.filter(({ configurations }) =>
            configurations.some(
                ({ bundleIdentifier }) => bundleIdentifier === WATCH_APP_BUNDLE_IDENTIFIER
            )
        );
        const widgetBundleOwners = graph.filter(({ configurations }) =>
            configurations.some(
                ({ bundleIdentifier }) => bundleIdentifier === WATCH_WIDGET_BUNDLE_IDENTIFIER
            )
        );
        if (
            watchBundleOwners.length !== 1 ||
            watchBundleOwners[0] !== watchTarget ||
            widgetBundleOwners.length !== 1 ||
            widgetBundleOwners[0] !== widgetTarget ||
            watchTarget.product !== `${WATCH_APP_TARGET_NAME}.app` ||
            watchTarget.productType !== 'com.apple.product-type.application' ||
            widgetTarget.product !== `${WATCH_WIDGET_TARGET_NAME}.appex` ||
            widgetTarget.productType !== 'com.apple.product-type.app-extension' ||
            graph.some(({ productType }) =>
                [
                    'com.apple.product-type.watchkit-extension',
                    'com.apple.product-type.watchkit2-extension',
                ].includes(productType)
            )
        ) {
            fail();
        }

        const iosSources = iosTarget.phases.find(({ name }) => name === 'Sources');
        if (
            !iosSources ||
            IOS_WATCH_CONNECTIVITY_FILES.some(source => !iosSources.files.includes(source))
        ) {
            fail();
        }

        const iosWatchDependencies = iosTarget.dependencies.filter(name =>
            [WATCH_APP_TARGET_NAME, WATCH_WIDGET_TARGET_NAME].includes(name)
        );
        if (
            !exactValues(iosWatchDependencies, [WATCH_APP_TARGET_NAME]) ||
            !exactValues(watchTarget.dependencies, [WATCH_WIDGET_TARGET_NAME]) ||
            widgetTarget.dependencies.length !== 0
        ) {
            fail();
        }

        if (
            !exactPhase(iosTarget, 'Copy Watch Content', {
                destination: 16,
                files: [`${WATCH_APP_TARGET_NAME}.app`],
                productTargets: [WATCH_APP_TARGET_NAME],
                type: 'PBXCopyFilesBuildPhase',
            }) ||
            iosTarget.phases.some(({ files }) =>
                files.includes(`${WATCH_WIDGET_TARGET_NAME}.appex`)
            ) ||
            !exactPhase(watchTarget, 'Embed Foundation Extensions', {
                destination: 13,
                files: [`${WATCH_WIDGET_TARGET_NAME}.appex`],
                productTargets: [WATCH_WIDGET_TARGET_NAME],
                type: 'PBXCopyFilesBuildPhase',
            }) ||
            !exactPhase(watchTarget, 'Sources', {
                destination: null,
                files: WATCH_APP_FILES.sources.slice().sort(),
                productTargets: [],
                type: 'PBXSourcesBuildPhase',
            }) ||
            !exactPhase(watchTarget, 'Resources', {
                destination: null,
                files: WATCH_APP_FILES.resources.slice().sort(),
                productTargets: [],
                type: 'PBXResourcesBuildPhase',
            }) ||
            !exactPhase(watchTarget, 'Frameworks', {
                destination: null,
                files: [],
                productTargets: [],
                type: 'PBXFrameworksBuildPhase',
            }) ||
            !exactPhase(widgetTarget, 'Sources', {
                destination: null,
                files: WATCH_WIDGET_FILES.sources.slice().sort(),
                productTargets: [],
                type: 'PBXSourcesBuildPhase',
            }) ||
            !exactPhase(widgetTarget, 'Resources', {
                destination: null,
                files: WATCH_WIDGET_FILES.resources.slice().sort(),
                productTargets: [],
                type: 'PBXResourcesBuildPhase',
            }) ||
            !exactPhase(widgetTarget, 'Frameworks', {
                destination: null,
                files: [],
                productTargets: [],
                type: 'PBXFrameworksBuildPhase',
            })
        ) {
            fail();
        }

        const iosVersions = Object.fromEntries(
            iosTarget.configurations.map(configuration => [configuration.name, configuration])
        );
        const iosConfigurationNames = iosTarget.configurations.map(({ name }) => name).sort();
        if (new Set(iosConfigurationNames).size !== iosConfigurationNames.length) {
            fail();
        }
        if (
            iosTarget.configurations.some(
                ({ iosDeploymentTarget }) => iosDeploymentTarget !== IOS_DEPLOYMENT_TARGET
            )
        ) {
            fail();
        }
        for (const [target, bundleIdentifier, files, expectedSettings] of [
            [
                watchTarget,
                WATCH_APP_BUNDLE_IDENTIFIER,
                WATCH_APP_FILES,
                {
                    appIconName: 'AppIcon',
                    applicationExtensionApiOnly: false,
                    productName: WATCH_APP_TARGET_NAME,
                    runpathSearchPaths: '$(inherited) @executable_path/Frameworks',
                },
            ],
            [
                widgetTarget,
                WATCH_WIDGET_BUNDLE_IDENTIFIER,
                WATCH_WIDGET_FILES,
                {
                    appIconName: undefined,
                    applicationExtensionApiOnly: true,
                    productName: WATCH_WIDGET_TARGET_NAME,
                    runpathSearchPaths:
                        '$(inherited) @executable_path/../../Frameworks @executable_path/Frameworks',
                },
            ],
        ]) {
            const targetConfigurationNames = target.configurations.map(({ name }) => name).sort();
            if (
                new Set(targetConfigurationNames).size !== targetConfigurationNames.length ||
                !exactValues(targetConfigurationNames, iosConfigurationNames)
            ) {
                fail();
            }
            for (const configuration of target.configurations) {
                const iosVersion = iosVersions[configuration.name];
                const applicationExtensionApiOnlyMatches =
                    expectedSettings.applicationExtensionApiOnly
                        ? configuration.applicationExtensionApiOnly === 'YES'
                        : configuration.applicationExtensionApiOnly === undefined ||
                          configuration.applicationExtensionApiOnly === 'NO';
                if (
                    !iosVersion ||
                    configuration.appIconName !== expectedSettings.appIconName ||
                    configuration.bundleIdentifier !== bundleIdentifier ||
                    configuration.infoPlist !== files.infoPlist ||
                    configuration.entitlements !== files.entitlements ||
                    configuration.architectures !== '$(ARCHS_STANDARD)' ||
                    configuration.clangEnableModules !== 'YES' ||
                    configuration.codeSignStyle !== 'Automatic' ||
                    configuration.developmentTeam !== iosVersion.developmentTeam ||
                    configuration.generateInfoPlistFile !== 'NO' ||
                    configuration.productName !== expectedSettings.productName ||
                    configuration.runpathSearchPaths !== expectedSettings.runpathSearchPaths ||
                    configuration.sdkRoot !== 'watchos' ||
                    configuration.skipInstall !== 'YES' ||
                    configuration.swiftVersion !== '5.0' ||
                    configuration.targetedDeviceFamily !== '4' ||
                    !applicationExtensionApiOnlyMatches ||
                    configuration.platforms !== 'watchos watchsimulator' ||
                    configuration.watchDeploymentTarget !== WATCH_DEPLOYMENT_TARGET ||
                    configuration.currentProjectVersion !== iosVersion.currentProjectVersion ||
                    configuration.marketingVersion !== iosVersion.marketingVersion
                ) {
                    fail();
                }
            }
        }
    } catch {
        fail();
    }
}

function applyWatchTargetGraph(project) {
    project.hash.project.objects.PBXTargetDependency ||= {};
    project.hash.project.objects.PBXContainerItemProxy ||= {};

    const existingWatchByName = findTarget(project, WATCH_APP_TARGET_NAME);
    const existingWidgetByName = findTarget(project, WATCH_WIDGET_TARGET_NAME);
    const existingWatchByBundle = findTargetByBundleIdentifier(
        project,
        WATCH_APP_BUNDLE_IDENTIFIER
    );
    const existingWidgetByBundle = findTargetByBundleIdentifier(
        project,
        WATCH_WIDGET_BUNDLE_IDENTIFIER
    );

    const anyExisting =
        existingWatchByName ||
        existingWidgetByName ||
        existingWatchByBundle ||
        existingWidgetByBundle;
    if (anyExisting) {
        if (
            !existingWatchByName ||
            !existingWidgetByName ||
            existingWatchByBundle?.[0] !== existingWatchByName[0] ||
            existingWidgetByBundle?.[0] !== existingWidgetByName[0]
        ) {
            throw new Error(WATCH_GRAPH_CONFLICT_ERROR);
        }
        const versionSettings = getMainTargetVersionSettings(project);
        inheritTargetVersions(project, existingWatchByName[1], versionSettings);
        inheritTargetVersions(project, existingWidgetByName[1], versionSettings);
        assertCanonicalExistingWatchGraph(project);
        removeUndefinedProperties(project.hash.project.objects);
        return project;
    }

    const iosTargetEntry = findTarget(project, MAIN_APP_TARGET_NAME);
    if (!iosTargetEntry) {
        throw new Error(`Expected the generated iOS target ${MAIN_APP_TARGET_NAME}.`);
    }
    const [iosTargetUuid] = iosTargetEntry;
    const versionSettings = getMainTargetVersionSettings(project);
    addIosWatchConnectivityFiles(project, iosTargetUuid);

    const watchTarget = project.addTarget(
        WATCH_APP_TARGET_NAME,
        'watch2_app',
        WATCH_APP_TARGET_NAME,
        WATCH_APP_BUNDLE_IDENTIFIER
    );
    // node-xcode only knows how to create the iOS embed phase through its
    // legacy watch2_app shorthand. Modern single-target SwiftUI watch apps
    // are executable application targets, so correct the generated product
    // type before adding sources and settings.
    watchTarget.pbxNativeTarget.productType = '"com.apple.product-type.application"';
    renameCopyWatchPhase(project, iosTargetUuid);
    addBuildPhases(project, watchTarget.uuid, { includeResources: true });
    addTargetFiles(project, watchTarget.uuid, WATCH_APP_TARGET_NAME, WATCH_APP_FILES);
    addExistingSourceToTarget(
        project,
        watchTarget.uuid,
        `${IOS_WATCH_CONNECTIVITY_GROUP}/WatchConnectivityPolicy.swift`
    );
    addExistingSourceToTarget(
        project,
        watchTarget.uuid,
        `${IOS_WATCH_CONNECTIVITY_GROUP}/WatchSnapshotSchema.swift`
    );
    setTargetBuildSettings(project, watchTarget.pbxNativeTarget, {
        bundleIdentifier: WATCH_APP_BUNDLE_IDENTIFIER,
        infoPlist: WATCH_APP_FILES.infoPlist,
        entitlements: WATCH_APP_FILES.entitlements,
        isWidget: false,
        versionSettings,
    });

    const existingIosCopyPhaseUuids = new Set(
        project.hash.project.objects.PBXNativeTarget[iosTargetUuid].buildPhases
            .filter(({ value }) => project.hash.project.objects.PBXCopyFilesBuildPhase?.[value])
            .map(({ value }) => value)
    );
    const widgetTarget = project.addTarget(
        WATCH_WIDGET_TARGET_NAME,
        'app_extension',
        WATCH_WIDGET_TARGET_NAME,
        WATCH_WIDGET_BUNDLE_IDENTIFIER
    );
    removeAutomaticIosWidgetEmbedding(
        project,
        iosTargetUuid,
        widgetTarget.uuid,
        existingIosCopyPhaseUuids
    );
    addBuildPhases(project, widgetTarget.uuid, { includeResources: true });
    addTargetFiles(project, widgetTarget.uuid, WATCH_WIDGET_TARGET_NAME, WATCH_WIDGET_FILES);
    addExistingSourceToTarget(
        project,
        widgetTarget.uuid,
        `${WATCH_APP_TARGET_NAME}/WatchSnapshotStore.swift`
    );
    addExistingSourceToTarget(
        project,
        widgetTarget.uuid,
        `${WATCH_APP_TARGET_NAME}/WatchPricePresentation.swift`
    );
    addExistingSourceToTarget(
        project,
        widgetTarget.uuid,
        `${WATCH_APP_TARGET_NAME}/WatchPrivatePresentation.swift`
    );
    addExistingSourceToTarget(
        project,
        widgetTarget.uuid,
        `${IOS_WATCH_CONNECTIVITY_GROUP}/WatchConnectivityPolicy.swift`
    );
    addExistingSourceToTarget(
        project,
        widgetTarget.uuid,
        `${IOS_WATCH_CONNECTIVITY_GROUP}/WatchSnapshotSchema.swift`
    );
    setTargetBuildSettings(project, widgetTarget.pbxNativeTarget, {
        bundleIdentifier: WATCH_WIDGET_BUNDLE_IDENTIFIER,
        infoPlist: WATCH_WIDGET_FILES.infoPlist,
        entitlements: WATCH_WIDGET_FILES.entitlements,
        isWidget: true,
        versionSettings,
    });

    addProductEmbedPhase(
        project,
        watchTarget.uuid,
        widgetTarget.pbxNativeTarget,
        'Embed Foundation Extensions',
        'app_extension'
    );
    project.addTargetDependency(watchTarget.uuid, [widgetTarget.uuid]);

    removeUndefinedProperties(project.hash.project.objects);

    return project;
}

function copyCanonicalWatchSources(projectRoot, platformProjectRoot) {
    const sourceRoot = path.join(projectRoot, WATCH_NATIVE_SOURCE_DIRECTORY);
    if (!fs.existsSync(sourceRoot)) {
        throw new Error(`Missing canonical Apple Watch sources at ${sourceRoot}.`);
    }

    for (const directory of [WATCH_APP_TARGET_NAME, WATCH_WIDGET_TARGET_NAME]) {
        const source = path.join(sourceRoot, directory);
        const destination = path.join(platformProjectRoot, directory);
        fs.rmSync(destination, { recursive: true, force: true });
        fs.cpSync(source, destination, { recursive: true });
    }

    const iosConnectivitySource = path.join(projectRoot, IOS_WATCH_CONNECTIVITY_SOURCE_DIRECTORY);
    if (!fs.existsSync(iosConnectivitySource)) {
        throw new Error(
            `Missing canonical iOS Watch Connectivity sources at ${iosConnectivitySource}.`
        );
    }
    const iosConnectivityDestination = path.join(platformProjectRoot, IOS_WATCH_CONNECTIVITY_GROUP);
    fs.rmSync(iosConnectivityDestination, { recursive: true, force: true });
    fs.cpSync(iosConnectivitySource, iosConnectivityDestination, {
        recursive: true,
    });
}

function patchIosAppDelegate(platformProjectRoot) {
    const appDelegatePath = path.join(
        platformProjectRoot,
        MAIN_APP_TARGET_NAME,
        'AppDelegate.swift'
    );
    let source = fs.readFileSync(appDelegatePath, 'utf8');
    const bootstrap = '    TAOWatchConnectivityModule.bootstrap()';
    if (!source.includes(bootstrap)) {
        const launchSignature = `  public override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {`;
        const matches = source.split(launchSignature).length - 1;
        if (matches !== 1) {
            throw new Error('Unable to install the iOS Watch Connectivity launch bootstrap.');
        }
        source = source.replace(launchSignature, `${launchSignature}\n${bootstrap}`);
    }

    fs.writeFileSync(appDelegatePath, source);
}

function withAppleWatch(config) {
    config = withDangerousMod(config, [
        'ios',
        async modConfig => {
            copyCanonicalWatchSources(
                modConfig.modRequest.projectRoot,
                modConfig.modRequest.platformProjectRoot
            );
            patchIosAppDelegate(modConfig.modRequest.platformProjectRoot);
            return modConfig;
        },
    ]);

    return withXcodeProject(config, modConfig => {
        modConfig.modResults = applyWatchTargetGraph(modConfig.modResults);
        return modConfig;
    });
}

module.exports = withAppleWatch;
module.exports.applyWatchTargetGraph = applyWatchTargetGraph;
module.exports.copyCanonicalWatchSources = copyCanonicalWatchSources;
module.exports.patchIosAppDelegate = patchIosAppDelegate;
module.exports.summarizeTargetGraph = summarizeTargetGraph;
module.exports.constants = {
    IOS_BUNDLE_IDENTIFIER,
    IOS_DEPLOYMENT_TARGET,
    IOS_WATCH_CONNECTIVITY_FILES,
    IOS_WATCH_CONNECTIVITY_GROUP,
    WATCH_APP_BUNDLE_IDENTIFIER,
    WATCH_APP_FILES,
    WATCH_APP_GROUP,
    WATCH_APP_TARGET_NAME,
    WATCH_DEPLOYMENT_TARGET,
    WATCH_WIDGET_BUNDLE_IDENTIFIER,
    WATCH_WIDGET_FILES,
    WATCH_WIDGET_TARGET_NAME,
    WATCH_GRAPH_CONFLICT_ERROR,
};
