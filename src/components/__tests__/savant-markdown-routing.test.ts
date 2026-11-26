import React from 'react';
const { renderToStaticMarkup } = require('react-dom/server');
const mockHandlers: Array<(url: string) => boolean> = [];
jest.mock('react-native-markdown-display', () => ({
    __esModule: true,
    default: (props: any) => {
        mockHandlers.push(props.onLinkPress);
        return null;
    },
}));
jest.mock('react-native', () => {
    const React = jest.requireActual('react');
    const node = (props: any) => React.createElement('div', null, props.children);
    return {
        View: node,
        Text: node,
        TouchableOpacity: node,
        StyleSheet: { create: (s: unknown) => s },
    };
});
jest.mock('@/src/components/icons', () => ({ Icon: () => null }));
jest.mock('@/src/hooks/useModeLayout', () => ({
    useModeLayout: () => jest.requireActual('@/src/theme').appLayout,
}));
jest.mock('@/src/theme', () => ({
    __esModule: true,
    ...jest.requireActual('@/src/theme'),
    useTheme: () => ({ colors: jest.requireActual('@/src/theme').default }),
}));
jest.mock('@/src/lib/open-link', () => ({ openLink: jest.fn().mockResolvedValue(undefined) }));
import { ChatMessage } from '../savant/ChatMessage';
import { openLink } from '@/src/lib/open-link';
import colors from '@/src/theme';

it.each([false, true])(
    'routes completed and streaming markdown links (streaming=%s)',
    isStreaming => {
        for (const onSubnetLinkPress of [undefined, jest.fn()]) {
            mockHandlers.length = 0;
            jest.mocked(openLink).mockClear();
            renderToStaticMarkup(
                React.createElement(ChatMessage, {
                    message: {
                        id: '1',
                        role: 'assistant',
                        content: '[Site](https://tao.app)',
                        isStreaming,
                        isComplete: !isStreaming,
                    } as any,
                    onSubnetLinkPress,
                })
            );
            expect(mockHandlers).toHaveLength(1);
            expect(mockHandlers[0]('https://tao.app')).toBe(false);
            expect(openLink).toHaveBeenCalledTimes(1);
            expect(openLink).toHaveBeenLastCalledWith('https://tao.app', colors);
        }
    }
);
