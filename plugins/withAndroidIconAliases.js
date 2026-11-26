/**
 * The home-screen icon on Android as launcher aliases that never root a task.
 *
 * expo-alternate-app-icons adds an alias per alternate icon (`.MainActivityDev`) but keeps
 * the launcher on `.MainActivity` itself, and switches by turning that activity off —
 * which makes Android close the app in front of the user. Android closes the task of any
 * component turned off, an alias the app was opened from included. So here every icon is an
 * alias — the default one too, `.MainActivityDefault` — of LauncherActivity
 * (modules/android-shell), which lives in no task of the app's and opens MainActivity in a
 * task of its own: switching toggles aliases only, and closes nothing.
 *
 * MainActivity's other intent filters — links, the dev client's own — stay on it, and only
 * on it: an icon alias carries the launcher filter alone, or a link would match MainActivity
 * and the enabled alias both and Android would ask which of the two opens it.
 *
 * Listed before expo-alternate-app-icons in the config: a manifest mod listed earlier runs
 * later, so the library's aliases are already there to be rewritten.
 */
const { withAndroidManifest, AndroidConfig } = require('@expo/config-plugins');

const MAIN_ACTIVITY = '.MainActivity';
const LAUNCHER_ACTIVITY = 'app.tao.androidshell.LauncherActivity';
const DEFAULT_ALIAS = '.MainActivityDefault';
const MAIN = 'android.intent.action.MAIN';
const LAUNCHER = 'android.intent.category.LAUNCHER';

const isLauncherFilter = filter =>
    (filter.action ?? []).some(action => action.$['android:name'] === MAIN) &&
    (filter.category ?? []).some(category => category.$['android:name'] === LAUNCHER);

const isIconAlias = alias =>
    [MAIN_ACTIVITY, LAUNCHER_ACTIVITY].includes(alias.$['android:targetActivity']);

/**
 * Moves the launcher off `.MainActivity` onto icon aliases of LauncherActivity, the default
 * `.MainActivityDefault` among them, with the launcher's filter alone; in place.
 */
function moveLauncherToAlias(manifest) {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
    const activities = application.activity ?? [];
    const main = activities.find(activity => activity.$['android:name'] === MAIN_ACTIVITY);
    if (!main) throw new Error('withAndroidIconAliases: no .MainActivity in the manifest');

    main['intent-filter'] = (main['intent-filter'] ?? []).filter(
        filter => !isLauncherFilter(filter)
    );

    // Declared before the aliases that aim at it, as Android requires. Exported so tools that
    // open the app the way an icon does (`expo run:android`, `adb am start`) can reach it.
    application.activity = [
        ...activities.filter(activity => activity.$['android:name'] !== LAUNCHER_ACTIVITY),
        {
            $: {
                'android:name': LAUNCHER_ACTIVITY,
                'android:exported': 'true',
                'android:taskAffinity': '',
                'android:excludeFromRecents': 'true',
                'android:noHistory': 'true',
                'android:theme': main.$['android:theme'],
            },
        },
    ];

    const aliases = (application['activity-alias'] ?? [])
        .filter(alias => alias.$['android:name'] !== DEFAULT_ALIAS)
        .map(alias =>
            isIconAlias(alias)
                ? {
                      ...alias,
                      $: { ...alias.$, 'android:targetActivity': LAUNCHER_ACTIVITY },
                      'intent-filter': (alias['intent-filter'] ?? []).filter(isLauncherFilter),
                  }
                : alias
        );
    application['activity-alias'] = [
        {
            $: {
                'android:name': DEFAULT_ALIAS,
                'android:enabled': 'true',
                'android:exported': 'true',
                'android:targetActivity': LAUNCHER_ACTIVITY,
            },
            'intent-filter': [
                {
                    action: [{ $: { 'android:name': MAIN } }],
                    category: [{ $: { 'android:name': LAUNCHER } }],
                },
            ],
        },
        ...aliases,
    ];
    return manifest;
}

function withAndroidIconAliases(config) {
    return withAndroidManifest(config, cfg => {
        moveLauncherToAlias(cfg.modResults);
        return cfg;
    });
}

module.exports = withAndroidIconAliases;
module.exports.moveLauncherToAlias = moveLauncherToAlias;
