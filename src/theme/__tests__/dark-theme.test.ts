/**
 * An always-dark surface (App Lock) draws its children in the dark palette whatever the app's
 * theme, so a shared control inside it — the PIN entry — matches the ground it stands on.
 */
let mockParent: unknown;
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useContext: () => mockParent,
    useMemo: (fn: () => unknown) => fn(),
}));

import { colorPalettes, DarkTheme } from '@/src/theme';

it('hands its children the dark palette, the app’s choice of theme kept', () => {
    const setThemePreference = jest.fn();
    mockParent = {
        colors: colorPalettes.light,
        themeMode: 'light',
        themePreference: 'light',
        setThemePreference,
        isHydrated: true,
    };
    const element = DarkTheme({ children: 'lock' }) as unknown as {
        props: { value: Record<string, unknown>; children: unknown };
    };
    expect(element.props.value).toEqual({
        colors: colorPalettes.dark,
        themeMode: 'dark',
        themePreference: 'light',
        setThemePreference,
        isHydrated: true,
    });
    expect(element.props.children).toBe('lock');
});
