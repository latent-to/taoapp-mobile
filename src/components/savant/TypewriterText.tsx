import React, { useEffect, useState, useRef, useMemo } from 'react';
import { TouchableOpacity } from 'react-native';
import Markdown from 'react-native-markdown-display';
import { useTheme } from '@/src/theme';
import {
    injectSubnetMarkdownLinks,
    createSavantMarkdownOnLinkPress,
} from '@/src/lib/savant-subnet-links';
import { createMarkdownStyles } from './chatStyles';

interface TypewriterTextProps {
    text: string;
    speed?: number; // milliseconds per character
    onComplete?: () => void;
    isUser?: boolean;
    onSubnetLinkPress?: (netuid: number) => void | Promise<void>;
}

export function TypewriterText({
    text,
    speed = 7,
    onComplete,
    isUser = false,
    onSubnetLinkPress,
}: TypewriterTextProps) {
    const { colors } = useTheme();
    const [displayedText, setDisplayedText] = useState('');
    const rafIdRef = useRef<number | null>(null);
    const lastUpdateRef = useRef<number>(0);
    const currentIndexRef = useRef<number>(0);

    useEffect(() => {
        // Reset when text changes
        setDisplayedText('');
        currentIndexRef.current = 0;
        lastUpdateRef.current = Date.now();

        let isCancelled = false;

        const animate = () => {
            if (isCancelled) return;

            const now = Date.now();
            const elapsed = now - lastUpdateRef.current;

            if (elapsed >= speed) {
                const charactersToAdd = Math.floor(elapsed / speed);
                const newIndex = Math.min(currentIndexRef.current + charactersToAdd, text.length);

                if (newIndex > currentIndexRef.current) {
                    currentIndexRef.current = newIndex;
                    setDisplayedText(text.slice(0, newIndex));
                    lastUpdateRef.current = now;
                }

                if (currentIndexRef.current >= text.length) {
                    onComplete?.();
                    return;
                }
            }

            rafIdRef.current = requestAnimationFrame(animate);
        };

        rafIdRef.current = requestAnimationFrame(animate);

        return () => {
            isCancelled = true;
            if (rafIdRef.current !== null) {
                cancelAnimationFrame(rafIdRef.current);
            }
        };
    }, [text, speed, onComplete]);

    const markdownStyles = createMarkdownStyles(colors, isUser);

    const onLinkPress = useMemo(
        () => createSavantMarkdownOnLinkPress(colors, onSubnetLinkPress),
        [colors, onSubnetLinkPress]
    );

    const markdownBody = useMemo(() => {
        if (isUser || !onSubnetLinkPress) {
            return displayedText;
        }
        return injectSubnetMarkdownLinks(displayedText);
    }, [displayedText, isUser, onSubnetLinkPress]);

    return (
        <TouchableOpacity activeOpacity={0.9}>
            <Markdown style={markdownStyles} onLinkPress={onLinkPress}>
                {markdownBody}
            </Markdown>
        </TouchableOpacity>
    );
}
