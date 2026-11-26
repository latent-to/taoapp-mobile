#!/usr/bin/env node

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const plist = require('@expo/plist').default;
const xcode = require('xcode');
const { constants, summarizeTargetGraph } = require('../plugins/withAppleWatch');

const COCOAPODS_AGGREGATED_PRIVACY_MANIFEST = 'TAOApp/PrivacyInfo.xcprivacy';

function readPlist(filePath) {
    return plist.parse(fs.readFileSync(filePath, 'utf8'));
}

function phase(target, name) {
    return target.phases.find(candidate => candidate.name === name);
}

function normalizeWatchResources(iosRoot, watchResources) {
    const privacyManifestCount = watchResources.filter(
        file => file === COCOAPODS_AGGREGATED_PRIVACY_MANIFEST
    ).length;
    assert.ok(
        privacyManifestCount <= 1,
        'CocoaPods privacy-manifest resource must appear at most once.'
    );
    if (privacyManifestCount === 0) return watchResources.slice();

    const privacyManifestPath = path.join(iosRoot, COCOAPODS_AGGREGATED_PRIVACY_MANIFEST);
    assert.ok(
        fs.existsSync(privacyManifestPath),
        'CocoaPods privacy-manifest resource must resolve to its generated file.'
    );
    const privacyManifest = readPlist(privacyManifestPath);
    assert.equal(typeof privacyManifest.NSPrivacyTracking, 'boolean');
    assert.ok(Array.isArray(privacyManifest.NSPrivacyAccessedAPITypes));
    return watchResources.filter(file => file !== COCOAPODS_AGGREGATED_PRIVACY_MANIFEST);
}

function verify(projectRoot) {
    const iosRoot = path.resolve(projectRoot, 'ios');
    const projectPath = path.join(iosRoot, 'TAOApp.xcodeproj', 'project.pbxproj');
    assert.ok(fs.existsSync(projectPath), `Missing ${projectPath}`);

    const project = xcode.project(projectPath);
    project.parseSync();
    const graph = summarizeTargetGraph(project);

    const iosTarget = graph.find(({ name }) => name === 'TAOApp');
    const watchTarget = graph.find(({ name }) => name === constants.WATCH_APP_TARGET_NAME);
    const widgetTarget = graph.find(({ name }) => name === constants.WATCH_WIDGET_TARGET_NAME);

    assert.ok(iosTarget, 'Missing TAOApp target.');
    assert.ok(watchTarget, 'Missing watch app target.');
    assert.ok(widgetTarget, 'Missing widget target.');
    assert.equal(graph.length, 3, 'Unexpected additional native target.');
    assert.equal(watchTarget.productType, 'com.apple.product-type.application');
    assert.equal(widgetTarget.productType, 'com.apple.product-type.app-extension');
    assert.ok(
        graph.every(
            ({ productType }) =>
                productType !== 'com.apple.product-type.watchkit-extension' &&
                productType !== 'com.apple.product-type.watchkit2-extension'
        ),
        'Legacy WatchKit extension target detected.'
    );
    assert.equal(watchTarget.product, `${constants.WATCH_APP_TARGET_NAME}.app`);
    assert.equal(widgetTarget.product, `${constants.WATCH_WIDGET_TARGET_NAME}.appex`);

    assert.deepEqual(iosTarget.dependencies, [constants.WATCH_APP_TARGET_NAME]);
    assert.deepEqual(watchTarget.dependencies, [constants.WATCH_WIDGET_TARGET_NAME]);
    assert.deepEqual(widgetTarget.dependencies, []);

    assert.deepEqual(phase(iosTarget, 'Copy Watch Content'), {
        destination: 16,
        files: [`${constants.WATCH_APP_TARGET_NAME}.app`],
        name: 'Copy Watch Content',
        productTargets: [constants.WATCH_APP_TARGET_NAME],
        type: 'PBXCopyFilesBuildPhase',
    });
    assert.deepEqual(phase(watchTarget, 'Embed Foundation Extensions'), {
        destination: 13,
        files: [`${constants.WATCH_WIDGET_TARGET_NAME}.appex`],
        name: 'Embed Foundation Extensions',
        productTargets: [constants.WATCH_WIDGET_TARGET_NAME],
        type: 'PBXCopyFilesBuildPhase',
    });
    assert.equal(
        iosTarget.phases.filter(({ type }) => type === 'PBXCopyFilesBuildPhase').length,
        1,
        'The iOS app must only embed the watch app.'
    );
    for (const source of constants.IOS_WATCH_CONNECTIVITY_FILES) {
        assert.ok(
            phase(iosTarget, 'Sources').files.includes(source),
            `Missing iOS Watch Connectivity source ${source}.`
        );
    }

    assert.deepEqual(
        phase(watchTarget, 'Sources').files,
        constants.WATCH_APP_FILES.sources.slice().sort()
    );
    assert.deepEqual(
        phase(widgetTarget, 'Sources').files,
        constants.WATCH_WIDGET_FILES.sources.slice().sort()
    );
    const watchResources = phase(watchTarget, 'Resources').files;
    const normalizedWatchResources = normalizeWatchResources(iosRoot, watchResources);
    assert.deepEqual(normalizedWatchResources, constants.WATCH_APP_FILES.resources.slice().sort());
    if (watchResources.includes(COCOAPODS_AGGREGATED_PRIVACY_MANIFEST)) {
        // CocoaPods adds this generated manifest after prebuild. Remove only this
        // verified augmentation from the returned semantic graph so pre/post-Pods
        // verification remains comparable without admitting arbitrary resources.
        phase(watchTarget, 'Resources').files = normalizedWatchResources;
    }
    assert.deepEqual(phase(widgetTarget, 'Resources').files, []);

    const iosVersions = Object.fromEntries(
        iosTarget.configurations.map(configuration => [configuration.name, configuration])
    );
    for (const configuration of iosTarget.configurations) {
        assert.equal(configuration.iosDeploymentTarget, constants.IOS_DEPLOYMENT_TARGET);
    }
    for (const [target, bundleIdentifier, files] of [
        [watchTarget, constants.WATCH_APP_BUNDLE_IDENTIFIER, constants.WATCH_APP_FILES],
        [widgetTarget, constants.WATCH_WIDGET_BUNDLE_IDENTIFIER, constants.WATCH_WIDGET_FILES],
    ]) {
        for (const configuration of target.configurations) {
            assert.equal(configuration.bundleIdentifier, bundleIdentifier);
            assert.equal(configuration.infoPlist, files.infoPlist);
            assert.equal(configuration.entitlements, files.entitlements);
            assert.equal(configuration.watchDeploymentTarget, constants.WATCH_DEPLOYMENT_TARGET);
            assert.equal(configuration.platforms, 'watchos watchsimulator');
            assert.equal(
                configuration.currentProjectVersion,
                iosVersions[configuration.name].currentProjectVersion
            );
            assert.equal(
                configuration.marketingVersion,
                iosVersions[configuration.name].marketingVersion
            );
        }
    }

    const watchInfo = readPlist(path.join(iosRoot, constants.WATCH_APP_FILES.infoPlist));
    assert.equal(watchInfo.WKApplication, true);
    assert.equal(watchInfo.WKWatchKitApp, undefined);
    assert.equal(watchInfo.WKCompanionAppBundleIdentifier, constants.IOS_BUNDLE_IDENTIFIER);
    assert.equal(watchInfo.WKRunsIndependentlyOfCompanionApp, false);
    assert.equal(watchInfo.WKAppBundleIdentifier, undefined);
    assert.equal(watchInfo.WKWatchOnly, undefined);
    assert.equal(watchInfo.CFBundleShortVersionString, '$(MARKETING_VERSION)');
    assert.equal(watchInfo.CFBundleVersion, '$(CURRENT_PROJECT_VERSION)');

    const widgetInfo = readPlist(path.join(iosRoot, constants.WATCH_WIDGET_FILES.infoPlist));
    assert.equal(
        widgetInfo.NSExtension.NSExtensionPointIdentifier,
        'com.apple.widgetkit-extension'
    );

    for (const entitlementsPath of [
        constants.WATCH_APP_FILES.entitlements,
        constants.WATCH_WIDGET_FILES.entitlements,
    ]) {
        assert.deepEqual(
            readPlist(path.join(iosRoot, entitlementsPath))[
                'com.apple.security.application-groups'
            ],
            [constants.WATCH_APP_GROUP]
        );
    }

    const iosInfo = readPlist(path.join(iosRoot, 'TAOApp/Info.plist'));
    assert.equal(iosInfo.WKAppBundleIdentifier, undefined);
    const iosEntitlements = readPlist(path.join(iosRoot, 'TAOApp/TAOApp.entitlements'));
    assert.equal(
        iosEntitlements['com.apple.security.application-groups'],
        undefined,
        'The iOS app must not receive the watch App Group.'
    );
    const appDelegate = fs.readFileSync(path.join(iosRoot, 'TAOApp/AppDelegate.swift'), 'utf8');
    assert.equal(
        appDelegate.match(/TAOWatchConnectivityModule\.bootstrap\(\)/g)?.length,
        1,
        'The iOS Watch Connectivity launch bootstrap must exist exactly once.'
    );

    return graph;
}

if (require.main === module) {
    const projectRoot = path.resolve(process.argv[2] || path.join(__dirname, '..'));
    const graph = verify(projectRoot);
    if (process.argv.includes('--json')) {
        process.stdout.write(`${JSON.stringify(graph, null, 2)}\n`);
    } else {
        process.stdout.write('Apple Watch target graph verified.\n');
    }
}

module.exports = { normalizeWatchResources, verify };
