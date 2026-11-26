import { openLink } from '@/src/lib/open-link';
import { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import {
    spacing,
    textStyles,
    typography,
    useTheme,
    type ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { formatTimestamp } from '@/src/lib/transaction-utils';
import type { XPost } from '@/src/lib/subnet-social';
import { memoStyles } from '@/src/theme/styles-cache';
import { OpenChip, SOCIAL_MARK_SIZE, SocialCard, SocialMarkDisc } from './SocialCard';
import { Icon } from '@/src/components/icons';

/**
 * A post on X, as its author wrote it. With a link the whole card opens the post and the
 * text is held to eight lines; without one it is shown in full and is not a button.
 */
export function XPostRow({ post }: { post: XPost }) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const s = styles(colors, layout);
    // A picture that failed is that picture: a new one for the same post is tried afresh.
    const [failedAvatar, setFailedAvatar] = useState<string | null>(null);
    const avatarFailed = failedAvatar === post.profile_image_url;
    const time = formatTimestamp(post.created_at);
    const author = post.display_name || post.username;

    const mark =
        post.profile_image_url && !avatarFailed ? (
            <Image
                source={{ uri: post.profile_image_url }}
                style={s.avatar}
                onError={() => setFailedAvatar(post.profile_image_url)}
                accessibilityIgnoresInvertColors
            />
        ) : (
            <SocialMarkDisc>
                <Icon name="person" role="inline" color={colors.text.tertiary} />
            </SocialMarkDisc>
        );

    const content = (
        <SocialCard
            mark={mark}
            top={
                // The time never gives way: the name and the handle shorten first.
                <View style={s.header}>
                    <Text style={s.name} numberOfLines={1}>
                        {author}
                    </Text>
                    <Text style={s.handle} numberOfLines={1}>
                        @{post.username}
                    </Text>
                    <Text style={s.time} numberOfLines={1}>
                        · {time}
                    </Text>
                    {/* Where the card leads sits at its right edge, as the chevron in Metrics. */}
                    {post.url ? (
                        <>
                            <View style={s.spacer} />
                            <OpenChip source="x" />
                        </>
                    ) : null}
                </View>
            }
        >
            <Text style={s.text} numberOfLines={post.url ? 8 : undefined}>
                {post.text}
            </Text>
        </SocialCard>
    );

    // Read as one: who, when, and what they wrote.
    const label = `${author}, @${post.username}, ${time}. ${post.text}`;
    if (!post.url) {
        return (
            <View accessible accessibilityLabel={label}>
                {content}
            </View>
        );
    }
    return (
        <TouchableOpacity
            onPress={() => void openLink(post.url, colors).catch(() => {})}
            activeOpacity={0.7}
            accessibilityRole="link"
            accessibilityLabel={label}
            accessibilityHint="Opens the post on X"
        >
            {content}
        </TouchableOpacity>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        avatar: {
            width: SOCIAL_MARK_SIZE,
            height: SOCIAL_MARK_SIZE,
            borderRadius: layout.radius.pill,
        },
        header: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
        },
        spacer: {
            flex: 1,
        },
        name: {
            ...textStyles(colors).caption,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.text.primary,
            flexShrink: 1,
        },
        handle: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
            flexShrink: 1,
        },
        time: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
            flexShrink: 0,
        },
        text: {
            ...textStyles(colors).body,
            color: colors.text.primary,
        },
    })
);
