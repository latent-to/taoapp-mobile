/**
 * The round mark a list row wears in an identicon's place when it is not one account: the
 * Portfolio entry, a group of accounts or positions, the TAO.app relay. Same footprint as the
 * identicon (`accountListMarkSize`), so the text columns stay aligned. Decorative: the row it
 * sits in carries the name and the role.
 */
import React from 'react';
import { Image, StyleSheet, View, type ImageSourcePropType } from 'react-native';
import { Icon, type IconName } from '@/src/components/icons';
import { accountListMarkSize } from '@/src/components/ui/AccountListRow';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { useTheme, type ModeLayout } from '@/src/theme';
import { memoStyles } from '@/src/theme/styles-cache';

type AccountListMarkProps =
    | {
          glyph: IconName;
          /** `accent` marks the row that stands for every account; `neutral` any other. */
          tone?: 'neutral' | 'accent';
      }
    | { image: ImageSourcePropType };

export function AccountListMark(props: AccountListMarkProps) {
    const { colors } = useTheme();
    const s = styles(useModeLayout());
    if ('image' in props) {
        return <Image source={props.image} style={s.mark} accessibilityIgnoresInvertColors />;
    }
    const accent = props.tone === 'accent';
    return (
        <View style={s.mark}>
            <Icon
                name={props.glyph}
                role="mark"
                color={accent ? colors.accent.primary : colors.text.secondary}
            />
        </View>
    );
}

const styles = memoStyles((layout: ModeLayout) =>
    StyleSheet.create({
        mark: {
            width: accountListMarkSize,
            height: accountListMarkSize,
            borderRadius: layout.radius.pill,
            alignItems: 'center',
            justifyContent: 'center',
        },
    })
);
