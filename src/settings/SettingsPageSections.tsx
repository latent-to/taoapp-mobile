/**
 * Draws a page of the Settings tree: its sections, captioned, with the list's dotted line
 * between neighbouring rows, and each item as the Settings row of its kind. Every item is
 * its own component, so each calls its own hooks once per render whatever else shows.
 */
import { useContext, useEffect, useMemo, useRef } from 'react';
import { Platform, View, type ViewInstance } from 'react-native';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import {
    SettingsChoiceRow,
    SettingsRow,
    SettingsValueRow,
    scrollSettingsRowIntoView,
    settingsSectionStyles,
} from '@/src/components/SettingsRow';
import { Divider } from '@/src/components/ui/Divider';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { useDevAccountsShown } from '@/src/hooks/useDevAccounts';
import {
    SettingsArrivalContext,
    SettingsItemFilterContext,
    SettingsPaneChoiceContext,
    SettingsScrollContext,
    matchesItemFilter,
} from '@/src/settings/page-context';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';
import { useTheme } from '@/src/theme';
import { isShown } from './schema';
import type {
    ChoiceItem,
    OptionItem,
    PageItem,
    RouteItem,
    SettingsContext,
    SettingsItem,
    SettingsPage,
    SettingsRoute,
    SettingsSectionNode,
    SwitchItem,
    UseLine,
    ValueItem,
} from './schema';

/** What the tree's `visible` rules are asked against. */
export function useSettingsContext(): SettingsContext {
    const { capabilities, profile } = useNetwork();
    const devAccountsShown = useDevAccountsShown();
    return useMemo(
        () => ({ capabilities, platformOS: Platform.OS, networkId: profile.id, devAccountsShown }),
        [capabilities, profile.id, devAccountsShown]
    );
}

/** Opens a route of the stack by its tree description. */
function useOpenSettingsRoute() {
    const navigation = useNavigation<NavigationProp<RootStackParamList>>();
    // The union of every route and its params cannot pick one of `navigate`'s overloads;
    // the tree's own type is what guarantees each pair matches.
    const navigate = navigation.navigate as (name: string, params?: object) => void;
    return (route: SettingsRoute) => navigate(route.name, route.params);
}

export function SettingsPageSections({ page }: { page: SettingsPage }) {
    const context = useSettingsContext();
    return (
        <>
            {page.sections
                .filter(section => isShown(section, context))
                .map((section, index) => (
                    <SchemaSection
                        key={section.title ?? `section-${index}`}
                        section={section}
                        context={context}
                    />
                ))}
        </>
    );
}

function SchemaSection({
    section,
    context,
}: {
    section: SettingsSectionNode;
    context: SettingsContext;
}) {
    const { colors } = useTheme();
    const s = settingsSectionStyles(colors, useModeLayout());
    const filter = useContext(SettingsItemFilterContext);
    const items = section.items.filter(
        item => isShown(item, context) && matchesItemFilter(item, filter)
    );
    if (items.length === 0) return null;
    return (
        <View style={s.section}>
            {section.ruledAbove ? (
                <View style={s.sectionRule}>
                    <Divider />
                </View>
            ) : null}
            {section.title ? (
                <View style={s.sectionTitle}>
                    <GroupTitle title={section.title} tone={section.tone} />
                </View>
            ) : null}
            {/* The dotted line is drawn by each row above itself, so a row that has
                nothing to show right now takes its line with it. */}
            {items.map((item, index) => (
                <SchemaItem key={item.id} item={item} divided={index > 0} />
            ))}
        </View>
    );
}

function SchemaItem({ item, divided }: { item: SettingsItem; divided: boolean }) {
    switch (item.kind) {
        case 'page':
            return <PageRow item={item} divided={divided} />;
        case 'route':
            return <RouteRow item={item} divided={divided} />;
        case 'switch':
            return <SwitchRow item={item} divided={divided} />;
        case 'choice':
            return <ChoiceRow item={item} divided={divided} />;
        case 'option':
            return <OptionRow item={item} divided={divided} />;
        case 'value':
            return <ValueRow item={item} divided={divided} />;
        case 'custom': {
            // The component owns the divider: a custom row that renders
            // nothing right now must take its line with it, as hidden
            // switch rows do.
            const Component = item.Component;
            return <Component divided={divided} />;
        }
    }
}

const noLine: UseLine = () => undefined;

function PageRow({ item, divided }: { item: PageItem; divided: boolean }) {
    const navigation = useNavigation<NavigationProp<RootStackParamList>>();
    const line = (item.useDescription ?? noLine)();
    // A door of the map chooses its page; beside it (two panes) a narrow list shows names only —
    // the page on the right shows the state its trailing value would.
    const pane = useContext(SettingsPaneChoiceContext);
    const beside = pane?.beside === true;
    return (
        <>
            {divided && <Divider />}
            <SettingsRow
                testID={item.id}
                icon={item.icon}
                title={item.title}
                description={item.summary ? undefined : (line ?? item.description)}
                valueLabel={item.summary && !beside ? (line ?? item.description) : undefined}
                help={item.help}
                trailing="chevron"
                selected={beside ? pane?.chosen === item.page : undefined}
                onPress={() =>
                    pane
                        ? pane.choose(item.page)
                        : navigation.navigate('SettingsPage', { page: item.page })
                }
                accessibilityLabel={item.title}
                accessibilityHint={item.accessibilityHint}
            />
        </>
    );
}

function RouteRow({ item, divided }: { item: RouteItem; divided: boolean }) {
    const open = useOpenSettingsRoute();
    const line = (item.useDescription ?? noLine)();
    return (
        <>
            {divided && <Divider />}
            <SettingsRow
                testID={item.id}
                icon={item.icon}
                title={item.title}
                description={line ?? item.description}
                help={item.help}
                trailing="chevron"
                onPress={() => open(item.route)}
                accessibilityLabel={item.title}
                accessibilityHint={item.accessibilityHint}
            />
        </>
    );
}

function SwitchRow({ item, divided }: { item: SwitchItem; divided: boolean }) {
    const state = item.useSwitch();
    if (state.hidden) return null;
    const title = state.title ?? item.title;
    return (
        <>
            {divided && <Divider />}
            <SettingsRow
                testID={item.id}
                icon={item.icon}
                title={title}
                description={state.description}
                descriptionLines={item.descriptionLines}
                help={item.help}
                trailing="switch"
                value={state.value}
                busy={state.busy}
                disabled={state.disabled}
                onPress={state.onToggle}
                accessibilityLabel={title}
                accessibilityHint={item.accessibilityHint}
            />
        </>
    );
}

function ChoiceRow({ item, divided }: { item: ChoiceItem; divided: boolean }) {
    const state = item.useChoice();
    if (state.hidden) return null;
    return (
        <>
            {divided && <Divider />}
            <SettingsChoiceRow
                testID={item.id}
                icon={item.icon}
                presentation={item.presentation}
                title={item.title}
                help={item.help}
                description={state.description}
                options={state.options}
                value={state.value}
                onChange={state.onChange}
                disabled={state.disabled}
            />
        </>
    );
}

function OptionRow({ item, divided }: { item: OptionItem; divided: boolean }) {
    const { selected, onSelect } = item.useOption();
    const scrollRef = useContext(SettingsScrollContext);
    const arrival = useContext(SettingsArrivalContext);
    const selfRef = useRef<ViewInstance>(null);
    // The page opens on the choice already made: the chosen row brings itself into view
    // once per page, on arrival. A choice made on the page, or a row back from a cleared
    // search, finds the page's arrival spent and moves nothing.
    useEffect(() => {
        if (!selected || arrival === null || arrival.current) return;
        arrival.current = true;
        // One frame for the fresh page to lay out, or the measure answers zeros.
        const frame = requestAnimationFrame(() => scrollSettingsRowIntoView(scrollRef, selfRef));
        return () => cancelAnimationFrame(frame);
        // Arrival only: a later selection is not a reason to scroll.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return (
        <>
            {divided && <Divider />}
            <View ref={selfRef} collapsable={false}>
                <SettingsRow
                    testID={item.id}
                    icon={item.icon}
                    title={item.title}
                    description={item.description}
                    trailing="check"
                    value={selected}
                    onPress={onSelect}
                    accessibilityLabel={item.title}
                    accessibilityHint={item.accessibilityHint}
                />
            </View>
        </>
    );
}

function ValueRow({ item, divided }: { item: ValueItem; divided: boolean }) {
    const value = item.useValue();
    return (
        <>
            {divided && <Divider />}
            <SettingsValueRow testID={item.id} title={item.title} value={value} />
        </>
    );
}
