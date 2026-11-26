const fs = require('fs');
const path = require('path');
const {
    withAppDelegate,
    withMainApplication,
    withAndroidManifest,
} = require('@expo/config-plugins');
const BEGIN = '// @generated begin tao-sentry-privacy';
const END = '// @generated end tao-sentry-privacy';

function appendSource(contents, source) {
    const start = contents.indexOf(BEGIN);
    if (start !== -1)
        contents =
            contents.slice(0, start) + contents.slice(contents.indexOf(END, start) + END.length);
    return `${contents.trimEnd()}\n\n${BEGIN}\n${source.trim()}\n${END}\n`;
}
function insertOnce(contents, anchor, statement) {
    if (contents.includes(statement)) return contents;
    if (!contents.includes(anchor))
        throw new Error(`Sentry privacy: native init anchor missing: ${anchor}`);
    return contents.replace(anchor, `${anchor}\n    ${statement}`);
}
module.exports = function withSentryPrivacy(config) {
    const dsn = String(config.extra?.sentryDsn || '');
    const environment = String(config.extra?.appEnv || 'development');
    // These are public build configuration values, shared with the JS SDK.
    const literal = value => JSON.stringify(value).replace(/\$/g, '\\$');
    config = withAppDelegate(config, mod => {
        if (mod.modResults.language !== 'swift')
            throw new Error('Sentry privacy requires Swift AppDelegate');
        let contents = mod.modResults.contents;
        const call = `TAOSentryPrivacy.start(dsn: ${JSON.stringify(dsn)}, environment: ${JSON.stringify(environment)})`;
        contents = contents.replace(/^[ \t]*TAOSentryPrivacy\.start\(.*\)[ \t]*\r?\n/gm, '');
        contents = insertOnce(contents, ') -> Bool {', call);
        const source = fs.readFileSync(
            path.join(mod.modRequest.projectRoot, 'native/sentry/SentryPrivacy.swift'),
            'utf8'
        );
        mod.modResults.contents = appendSource(contents, source);
        return mod;
    });
    config = withMainApplication(config, mod => {
        if (mod.modResults.language !== 'kt')
            throw new Error('Sentry privacy requires Kotlin MainApplication');
        let contents = mod.modResults.contents;
        contents = contents.replace(/^[ \t]*TAOSentryPrivacy\.start\(.*\)[ \t]*\r?\n/gm, '');
        contents = insertOnce(
            contents,
            'super.onCreate()',
            `TAOSentryPrivacy.start(this, ${literal(dsn)}, ${literal(environment)}, BuildConfig.DEBUG)`
        );
        const source = fs.readFileSync(
            path.join(mod.modRequest.projectRoot, 'native/sentry/SentryPrivacy.kt'),
            'utf8'
        );
        const imports = source.match(/^import .*$/gm) || [];
        for (const line of imports)
            if (!contents.includes(line + '\n'))
                contents = contents.replace(/^(package [^\n]+\n)/, `$1\n${line}\n`);
        mod.modResults.contents = appendSource(contents, source.replace(/^import .*\n/gm, ''));
        return mod;
    });
    return withAndroidManifest(config, mod => {
        const application = mod.modResults.manifest.application[0];
        const metadata = application['meta-data'] || [];
        application['meta-data'] = metadata.filter(
            item => item.$['android:name'] !== 'io.sentry.auto-init'
        );
        application['meta-data'].push({
            $: { 'android:name': 'io.sentry.auto-init', 'android:value': 'false' },
        });
        return mod;
    });
};
module.exports.appendSource = appendSource;
module.exports.insertOnce = insertOnce;
