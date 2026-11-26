/**
 * The one mark beside a title, whatever it warns of (2026-10-22): a single topic is
 * its own (!), several open as one panel — "Before you act", each topic's title then its words.
 * Nothing when there is nothing to warn of.
 */
import React, { useId } from 'react';
import { HelpHint, HelpHintButton } from '@/src/components/ui/HelpHint';
import { useHelp } from '@/src/contexts/HelpContext';
import { combinedHelp, type HelpTopicId } from '@/src/lib/help-topics';

export function WarningMark({ topics }: { topics: readonly HelpTopicId[] }) {
    const { showHelpContent } = useHelp();
    const owner = `warning-mark-${useId()}`;
    if (topics.length === 0) return null;
    if (topics.length === 1) return <HelpHint topic={topics[0]} />;
    const combined = combinedHelp(topics);
    return (
        <HelpHintButton
            tone={combined.tone}
            title={combined.title}
            onPress={() => showHelpContent(owner, combined)}
            testID="help-hint-combined"
        />
    );
}
