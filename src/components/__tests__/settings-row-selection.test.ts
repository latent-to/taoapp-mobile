/**
 * A Settings row of a list beside its page wears the selection fill, and choosing another page
 * moves nothing: the fill's inset is kept whether the row is chosen or not.
 */
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useContext: (context: { _currentValue: unknown }) => context._currentValue,
}));
jest.mock('react-native', () => ({
    StyleSheet: { create: (styles: unknown) => styles },
    Platform: { OS: 'ios' },
    TouchableOpacity: 'Touchable',
    View: 'View',
    Text: 'Text',
}));
jest.mock('@/src/components/icons', () => ({ Icon: 'Icon' }));
jest.mock('@/src/components/ui/AppSwitch', () => ({ AppSwitch: 'Switch', SWITCH_WIDTH: 51 }));
jest.mock('@/src/components/ui/Divider', () => ({ Divider: 'Divider' }));
jest.mock('@/src/components/ui/GroupTitle', () => ({ GroupTitle: 'GroupTitle' }));
jest.mock('@/src/components/ui/HelpHint', () => ({ HelpHint: 'HelpHint' }));
jest.mock('@/src/contexts/HelpContext', () => ({ useHelp: () => ({ showHelp: jest.fn() }) }));
jest.mock('@/src/components/ui/InlineSegmented', () => ({ InlineSegmented: 'Segmented' }));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/theme', () => ({
    __esModule: true,
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));

import { appLayout, alpha } from '@/src/theme';
import defaultColors from '@/src/theme';
import { SettingsRow, settingsSectionStyles } from '@/src/components/SettingsRow';

const flat = (style: unknown) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));

describe('the selection fill of a Settings row', () => {
    const s = settingsSectionStyles(defaultColors, appLayout);

    it('runs a gutter past the row and repays it inside, so the content stays on its line', () => {
        expect(s.selectable.marginHorizontal).toBe(-s.selectable.paddingHorizontal);
        expect(s.selectable.paddingHorizontal).toBeGreaterThan(0);
    });

    it('only paints: choosing another row moves nothing, it changes the fill alone', () => {
        const row = (selected: boolean) =>
            flat(
                (
                    SettingsRow({
                        title: 'Ledger',
                        accessibilityLabel: 'Ledger',
                        onPress: () => {},
                        selected,
                    }) as any
                ).props.style
            );
        const { backgroundColor, ...chosen } = row(true);
        const { backgroundColor: unchosenFill, ...unchosen } = row(false);
        expect(chosen).toEqual(unchosen);
        expect(backgroundColor).toBe(defaultColors.accent.primary + alpha.tint);
        expect(backgroundColor).not.toBe(unchosenFill);
    });
});
