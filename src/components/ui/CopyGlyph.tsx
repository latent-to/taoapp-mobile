/**
 * The quiet mark at the end of a row that copies when tapped: it says the row copies; the
 * row is the one control — no second target on its trailing edge. Decorative to VoiceOver, which
 * hears the row's hint instead.
 */
import React from 'react';
import { useTheme } from '@/src/theme';
import { Icon } from '@/src/components/icons';

export function CopyGlyph() {
    const { colors } = useTheme();
    return <Icon name="copy" role="control" color={colors.text.tertiary} />;
}

/** What VoiceOver says a copying row does: an account's, a hash's or bytes'. */
export const COPY_ADDRESS_HINT = 'Copies the address';
export const COPY_VALUE_HINT = 'Copies the whole value';
