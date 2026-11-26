import React from 'react';

/** A badge component says its words through a `spokenLabel` on its type, without being drawn. */
function spokenLabelOf(type: unknown): ((props: unknown) => string | null) | undefined {
    const spokenLabel = (type as { spokenLabel?: unknown } | null)?.spokenLabel;
    return typeof spokenLabel === 'function'
        ? (spokenLabel as (props: unknown) => string | null)
        : undefined;
}

/**
 * The words of every badge in a row's badge slot, in the order they are drawn. A row read
 * as one element hides the badges inside it from VoiceOver, so the row says them itself.
 */
export function spokenBadgeWords(node: React.ReactNode): string[] {
    if (Array.isArray(node)) return node.flatMap(spokenBadgeWords);
    if (!React.isValidElement<{ children?: React.ReactNode }>(node)) return [];
    const spokenLabel = spokenLabelOf(node.type);
    if (spokenLabel) {
        const words = spokenLabel(node.props);
        return words ? [words] : [];
    }
    return node.type === React.Fragment ? spokenBadgeWords(node.props.children) : [];
}
