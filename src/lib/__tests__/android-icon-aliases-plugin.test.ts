const { moveLauncherToAlias } = require('../../../plugins/withAndroidIconAliases');

const MAIN = 'android.intent.action.MAIN';
const LAUNCHER = 'android.intent.category.LAUNCHER';

const launcherFilter = () => ({
    action: [{ $: { 'android:name': MAIN } }],
    category: [{ $: { 'android:name': LAUNCHER } }],
});
const linkFilter = () => ({
    action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
    data: [{ $: { 'android:scheme': 'taoapp' } }],
});

function manifest() {
    return {
        manifest: {
            application: [
                {
                    $: { 'android:name': '.MainApplication' },
                    activity: [
                        {
                            $: { 'android:name': '.MainActivity' },
                            'intent-filter': [launcherFilter(), linkFilter()],
                        },
                    ],
                    'activity-alias': [
                        {
                            $: {
                                'android:name': '.MainActivityDev',
                                'android:enabled': 'false',
                                'android:targetActivity': '.MainActivity',
                            },
                            // The library copies the activity's links onto its alias.
                            'intent-filter': [launcherFilter(), linkFilter()],
                        },
                        {
                            $: {
                                'android:name': '.SomethingElse',
                                'android:targetActivity': '.OtherActivity',
                            },
                            'intent-filter': [linkFilter()],
                        },
                    ],
                },
            ],
        },
    };
}

describe('the Android launcher on aliases', () => {
    it('leads every icon through the launcher activity and links onto MainActivity alone', () => {
        const result = moveLauncherToAlias(manifest());
        const application = result.manifest.application[0];
        expect(application.activity[0]['intent-filter']).toEqual([linkFilter()]);
        // Every icon leads to the launcher activity, declared after MainActivity and before
        // the aliases, outside the app's task: no task of the app starts at an alias.
        expect(application.activity[1].$).toMatchObject({
            'android:name': 'app.tao.androidshell.LauncherActivity',
            'android:taskAffinity': '',
            'android:excludeFromRecents': 'true',
        });
        expect(application['activity-alias'].map((a: any) => a.$)).toEqual([
            {
                'android:name': '.MainActivityDefault',
                'android:enabled': 'true',
                'android:exported': 'true',
                'android:targetActivity': 'app.tao.androidshell.LauncherActivity',
            },
            {
                'android:name': '.MainActivityDev',
                'android:enabled': 'false',
                'android:targetActivity': 'app.tao.androidshell.LauncherActivity',
            },
            {
                'android:name': '.SomethingElse',
                'android:targetActivity': '.OtherActivity',
            },
        ]);
        // A link opens MainActivity alone, never a chooser between it and an icon alias.
        expect(application['activity-alias'].map((a: any) => a['intent-filter'])).toEqual([
            [launcherFilter()],
            [launcherFilter()],
            [linkFilter()],
        ]);
    });

    it('gives the same manifest when run twice', () => {
        const once = moveLauncherToAlias(manifest());
        const twice = moveLauncherToAlias(moveLauncherToAlias(manifest()));
        expect(twice).toEqual(once);
    });

    it('refuses a manifest without MainActivity rather than leaving no launcher', () => {
        const broken = manifest();
        broken.manifest.application[0].activity = [];
        expect(() => moveLauncherToAlias(broken)).toThrow('no .MainActivity');
    });
});
