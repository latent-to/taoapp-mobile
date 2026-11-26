/**
 * The shape of Settings: pages of sections of items. The tree built from these types
 * (`tree.tsx`) is the one source for everything Settings is — what each screen shows, in
 * what order, under which caption, when, and what it is called.
 *
 * An item declares what it is and hands its live behaviour to a hook of its own. The
 * renderer mounts each item as its own component, so every hook runs exactly once per
 * item on every render, whatever else the page shows.
 */
import type { ComponentType } from 'react';
import type { IconName } from '@/src/icons';
import type { TaoNetworkCapabilities } from '@/src/config/tao-network';
import type { InlineSegmentedOption } from '@/src/components/ui/InlineSegmented';
import type { HelpTopicId } from '@/src/lib/help-topics';
import type { RootStackParamList } from '@/src/navigation/RootNavigator';

/** What decides whether a page, a section or an item exists at all. */
export interface SettingsContext {
    capabilities: TaoNetworkCapabilities;
    platformOS: string;
    networkId: string;
    /** `devAccountsShown` from `src/backendless`, as the app knows it now. */
    devAccountsShown: boolean;
}

/** A node without a `visible` rule is always there. Settings and the More hub both ask this. */
export const isShown = (
    node: { visible?: (context: SettingsContext) => boolean },
    context: SettingsContext
) => !node.visible || node.visible(context);

export type SettingsPageId =
    | 'Ledger'
    | 'ConnectedSites'
    | 'BackupRestore'
    | 'Security'
    | 'AppLock'
    | 'Savant'
    | 'AdvancedControls'
    | 'StartPage'
    | 'Background'
    | 'FiatCurrency'
    | 'MevShield'
    | 'Notifications'
    | 'DevAccounts';

type RouteOf<K extends keyof RootStackParamList> = undefined extends RootStackParamList[K]
    ? { name: K; params?: RootStackParamList[K] }
    : { name: K; params: RootStackParamList[K] };

/** A screen outside the tree — a flow of its own, like backing up or restoring. */
export type SettingsRoute = {
    [K in keyof RootStackParamList]: RouteOf<K>;
}[keyof RootStackParamList];

/** An icon from the set, or a picture of the item's own (a currency's flag). */
export type SettingsIcon = IconName | ComponentType<{ size: number; color: string }>;

/** A live line under an item's name: what is set behind it right now. */
export type UseLine = () => string | undefined;

interface ItemBase {
    /** The row's testID: stable, never shown. */
    id: string;
    title: string;
    /** The `(?)` beside the name. */
    help?: HelpTopicId;
    /** Absent, the item always exists. */
    visible?: (context: SettingsContext) => boolean;
    accessibilityHint?: string;
}

/** Opens another page of the tree. */
export interface PageItem extends ItemBase {
    kind: 'page';
    page: SettingsPageId;
    icon?: SettingsIcon;
    description?: string;
    useDescription?: UseLine;
    /** Put the live state on the trailing edge of a compact hub row. */
    summary?: boolean;
}

/** Opens a screen outside the tree. */
export interface RouteItem extends ItemBase {
    kind: 'route';
    route: SettingsRoute;
    icon?: SettingsIcon;
    description?: string;
    useDescription?: UseLine;
}

export interface SwitchState {
    value: boolean;
    onToggle: () => void;
    busy?: boolean;
    disabled?: boolean;
    description?: string;
    /** A live name, for a switch named after the device (its biometrics). */
    title?: string;
    /** The item has nothing to switch right now and leaves the page. */
    hidden?: boolean;
}

export interface SwitchItem extends ItemBase {
    kind: 'switch';
    useSwitch: () => SwitchState;
    icon?: SettingsIcon;
    /** How many lines its description may take; two by default. */
    descriptionLines?: 1 | 2;
}

export interface ChoiceState {
    options: readonly InlineSegmentedOption<string>[];
    value: string;
    onChange: (value: string) => void;
    disabled?: boolean;
    description?: string;
    hidden?: boolean;
}

export interface ChoiceItem extends ItemBase {
    kind: 'choice';
    useChoice: () => ChoiceState;
    icon?: SettingsIcon;
    /** A hub row opens the existing inline choices beneath its current value. */
    presentation?: 'inline' | 'disclosure';
}

/** One value of a list the page chooses from; the chosen one wears the check. */
export interface OptionItem extends ItemBase {
    kind: 'option';
    /** A mark that tells the values apart at a glance, as a currency's flag. */
    icon?: SettingsIcon;
    /** Other words the page's header search finds it by: a currency's code and symbol. */
    keywords?: readonly string[];
    description?: string;
    useOption: () => { selected: boolean; onSelect: () => void };
}

/** A fact, not a control. */
export interface ValueItem extends ItemBase {
    kind: 'value';
    useValue: () => string;
}

/**
 * Rows that carry a flow of their own — a permission prompt, a confirmation sheet, a
 * picker — drawn by their own component.
 */
export interface CustomItem {
    kind: 'custom';
    id: string;
    /** May receive `divided` and must then own its divider — so a component that
     *  renders nothing right now takes the line with it. */
    Component: ComponentType<{ divided?: boolean }>;
    visible?: (context: SettingsContext) => boolean;
}

export type SettingsItem =
    PageItem | RouteItem | SwitchItem | ChoiceItem | OptionItem | ValueItem | CustomItem;

export interface SettingsSectionNode {
    /** The caption over the rows; a page's first run may go without. */
    title?: string;
    tone?: 'default' | 'destructive';
    /**
     * A dotted line before the section, 16 above and under it as a details sheet parts its
     * blocks (`SheetBlocks`): where the section is a different kind of thing from the one
     * above it (a Ledger's devices, then how the app connects to them).
     */
    ruledAbove?: boolean;
    items: readonly SettingsItem[];
    visible?: (context: SettingsContext) => boolean;
}

export interface SettingsPage {
    /**
     * A header search over this page's own rows (title and keywords), for a page long
     * enough to hunt in — the currency list. Drawn as the one ActionSearchHeader.
     */
    search?: {
        placeholder: string;
        /** What the page lists, for its empty result: "No currencies match “…”". */
        noun: string;
    };
    title: string;
    /** The `(?)` beside the title. */
    help?: HelpTopicId;
    sections: readonly SettingsSectionNode[];
    visible?: (context: SettingsContext) => boolean;
}
