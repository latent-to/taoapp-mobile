/**
 * One block of an account's relations — its signatories, the multisigs it signs for, the pure
 * proxies and accounts it acts for, its proxy delegates — drawn as the model says it: its rows,
 * or that it is being read, could not be read (with Retry), or is not on this network. A row is two lines, its name and its address, with what it is to this
 * account in a badge on the right (2026-10-27). A row kept on this phone opens its own
 * details; any other copies.
 */
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View, type AccessibilityActionEvent } from 'react-native';
import { AccountBadge, accountBadgeSpeech, BadgePill } from '@/src/components/ui/AccountBadge';
import { AccountListRow } from '@/src/components/ui/AccountListRow';
import { COPY_ADDRESS_HINT, CopyGlyph } from '@/src/components/ui/CopyGlyph';
import { ExpandableList } from '@/src/components/ui/ExpandableList';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import { useCopyValue } from '@/src/hooks/useCopyValue';
import { useProxyMarks } from '@/src/hooks/useProxyMarks';
import { SECTION_PREVIEW, type RelationRow, type Section } from '@/src/lib/account-details';
import { RetryLine } from './RetryLine';
import { SwipeRow, type SwipeRowAccessibility } from '@/src/components/ui/SwipeRow';
import { CommandCapsule } from '@/src/components/ui/CommandCapsule';
import type { RelationNamed } from '@/src/lib/proxy-relationships-store';
import type { StoredWallet } from '@/src/types/wallet';
import { componentSizes, spacing, textStyles, useTheme, type ColorPalette } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

const OPENS_DETAILS_HINT = 'Opens its account details';
/** A relation the chain no longer holds, as the extension says it. */
const NOT_FOUND = 'Not found';

/**
 * A swipe's actions in the row's own form: the row names each action and hears it by name, where
 * the swipe hands over the event form (the account picker's toggle uses the same props).
 */
function rowActions({ accessibilityActions, onAccessibilityAction }: SwipeRowAccessibility) {
    return {
        accessibilityActions: accessibilityActions?.map(({ name, label }) => ({
            name,
            label: label ?? name,
        })),
        onAccessibilityAction: onAccessibilityAction
            ? (actionName: string) =>
                  onAccessibilityAction({
                      nativeEvent: { actionName },
                  } as AccessibilityActionEvent)
            : undefined,
    };
}

export function AccountSection({
    section,
    onOpen,
    onRetry,
    onForget,
    onRemove,
}: {
    section: Section;
    onOpen: (wallet: StoredWallet) => void;
    onRetry: () => void;
    /** Forgets a relation the chain no longer holds, on this phone only. */
    onForget?: (relation: RelationNamed) => void;
    /** Removes one of the account's own live relations: its operation, as the account. */
    onRemove?: (relation: NonNullable<RelationRow['removes']>) => void;
}) {
    const { colors } = useTheme();
    const s = styles(colors);
    const copy = useCopyValue();
    const proxyMarks = useProxyMarks();
    // Editing shows each row's Remove or Forget in place of its tail (2026-10-29).
    const [editing, setEditing] = useState(false);
    const count = section.state === 'rows' ? ` · ${section.count ?? section.rows.length}` : '';
    // What a row can have done to it from here: forgotten when the chain no longer holds it,
    // removed when it is the account's own live relation.
    // A removal its operation page would refuse stays in place, inactive, and says why.
    const actionOf = (entry: RelationRow) => {
        const { notFound, removes } = entry;
        if (notFound && onForget)
            return { label: 'Forget', run: () => onForget(notFound), enabled: true };
        if (removes && onRemove)
            return { label: 'Remove', run: () => onRemove(removes), enabled: !entry.removeBlock };
        return null;
    };
    const edits = section.editable === true && section.rows.some(entry => actionOf(entry) !== null);
    // Nothing left to edit ends the editing: rows that come back come back at rest.
    useEffect(() => {
        if (!edits) setEditing(false);
    }, [edits]);
    const row = (entry: RelationRow, at: number) => {
        const held = entry.wallet;
        const notFound = entry.notFound;
        const action = actionOf(entry);
        const editsThis = edits && editing && action !== null;
        const drawn = (swipe?: SwipeRowAccessibility) => (
            // The row reaches the column's edge, as the Pending page's do; "Show all" stays on it.
            <AccountListRow
                flush="both"
                address={entry.address}
                label={entry.label}
                badge={
                    held ? <AccountBadge wallet={held} proxyMark={proxyMarks(held)} /> : undefined
                }
                fitAddress
                {...(notFound
                    ? { note: NOT_FOUND, noteWarning: true }
                    : editsThis && entry.removeBlock
                      ? {
                            note: entry.removeBlock.text,
                            ...(entry.removeBlock.topic
                                ? { noteHelp: entry.removeBlock.topic }
                                : {}),
                        }
                      : entry.note
                        ? { note: entry.note }
                        : {})}
                // Said as drawn: its name, its kind, what it is to this account, and what its
                // third line says of it.
                accessibilityLabel={[
                    entry.label,
                    held
                        ? accountBadgeSpeech({
                              wallet: held,
                              form: 'icon',
                              proxyMark: proxyMarks(held),
                          })
                        : null,
                    entry.tag,
                    notFound
                        ? NOT_FOUND
                        : editsThis && entry.removeBlock
                          ? entry.removeBlock.text
                          : (entry.note ?? null),
                ]
                    .filter(Boolean)
                    .join(', ')}
                {...(swipe ? rowActions(swipe) : {})}
                onPress={held ? () => onOpen(held) : () => void copy(entry.address)}
                accessibilityHint={held ? OPENS_DETAILS_HINT : COPY_ADDRESS_HINT}
                // While editing, its Remove or Forget stands where its tail was (below).
                {...(editsThis
                    ? {}
                    : {
                          trailing: (
                              <View style={s.trailing}>
                                  {entry.tag && <BadgePill label={entry.tag} />}
                                  {held ? (
                                      <Icon
                                          name="open"
                                          role="control"
                                          color={colors.text.tertiary}
                                      />
                                  ) : (
                                      <CopyGlyph />
                                  )}
                              </View>
                          ),
                      })}
                testID={`account-details-${section.id}-${at}`}
            />
        );
        // Its own button beside the row while editing, so VoiceOver reaches it on its own.
        const edited = (swipe?: SwipeRowAccessibility) =>
            editsThis && action ? (
                <View style={s.editing}>
                    <View style={s.editedRow}>{drawn(swipe)}</View>
                    <CommandCapsule
                        tone="danger"
                        label={action.label}
                        enabled={action.enabled}
                        onPress={action.run}
                        // Which of its relations: one delegate can hold several, of other types.
                        accessibilityLabel={[`${action.label} ${entry.label}`, entry.tag]
                            .filter(Boolean)
                            .join(', ')}
                        testID={`account-details-${section.id}-${at}-${action.label.toLowerCase()}-button`}
                    />
                </View>
            ) : (
                drawn(swipe)
            );
        if (!action) return edited();
        return (
            // A swipe does the same, as a shortcut — within the column as the section's other
            // rows (the page's scroll stands inside its gutter and would cut a fill past it) —
            // and so does VoiceOver's action.
            <SwipeRow
                enabled={action.enabled}
                trailing={{
                    label: action.label,
                    variant: 'danger',
                    onPress: action.run,
                    testID: `account-details-${section.id}-${at}-${action.label.toLowerCase()}`,
                }}
            >
                {edited}
            </SwipeRow>
        );
    };
    return (
        <View style={s.block} testID={`account-details-${section.id}`}>
            {/* This account's role in the section's relations, on the right as the extension
                heads it: the accounts it acts for say Delegate, those acting for it Real account. */}
            <GroupTitle
                title={`${section.title}${count}`}
                help={section.help}
                {...(section.role || edits
                    ? {
                          trailing: (
                              <View style={s.titleTail}>
                                  {section.role && <BadgePill label={section.role} />}
                                  {/* The way to remove or forget its rows, said in words. */}
                                  {edits && (
                                      <CommandCapsule
                                          label={editing ? 'Done' : 'Edit'}
                                          enabled
                                          onPress={() => setEditing(on => !on)}
                                          accessibilityLabel={
                                              editing
                                                  ? `Done editing ${section.title}`
                                                  : `Edit ${section.title}`
                                          }
                                          testID={`account-details-${section.id}-edit`}
                                      />
                                  )}
                              </View>
                          ),
                      }
                    : {})}
            />
            {section.state === 'rows' ? (
                <ExpandableList
                    items={section.rows}
                    preview={SECTION_PREVIEW}
                    name={`accounts in ${section.title}`}
                    divided={false}
                    render={row}
                />
            ) : section.state === 'failed' ? (
                <RetryLine
                    words={section.words ?? ''}
                    onRetry={onRetry}
                    testID={`account-details-${section.id}-retry`}
                />
            ) : (
                <View style={s.line}>
                    <Text style={s.words}>
                        {section.state === 'loading' ? 'Reading…' : section.words}
                    </Text>
                </View>
            )}
        </View>
    );
}

const styles = memoStyles((colors: ColorPalette) =>
    StyleSheet.create({
        block: { gap: spacing.xs },
        trailing: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        titleTail: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        // Editing: the row keeps its height, its button standing where its tail was.
        editing: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
        editedRow: { flex: 1 },
        line: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            minHeight: componentSizes.touchTarget,
        },
        words: { ...textStyles(colors).caption, color: colors.text.tertiary, flexShrink: 1 },
    })
);
