import { openLink } from '../open-link';
import type { ColorPalette } from '@/src/theme';
import { createSavantMarkdownOnLinkPress } from '../savant-subnet-links';
jest.mock('../open-link', () => ({ openLink: jest.fn().mockResolvedValue(undefined) }));
import { injectSubnetMarkdownLinks, SAVANT_SUBNET_LINK_PREFIX } from '../savant-subnet-links';

describe('injectSubnetMarkdownLinks', () => {
    it('links SN and Subnet in plain text', () => {
        expect(injectSubnetMarkdownLinks('See SN 88 and Subnet 12.')).toBe(
            `See [SN 88](${SAVANT_SUBNET_LINK_PREFIX}88) and [Subnet 12](${SAVANT_SUBNET_LINK_PREFIX}12).`
        );
    });

    it('does not rewrite inside inline code', () => {
        expect(injectSubnetMarkdownLinks('Use `SN88` as the id.')).toBe('Use `SN88` as the id.');
        expect(injectSubnetMarkdownLinks('`Subnet 7`')).toBe('`Subnet 7`');
    });

    it('does not rewrite inside fenced code blocks', () => {
        const md = '```\nSN88\nSubnet 9\n```';
        expect(injectSubnetMarkdownLinks(md)).toBe(md);
    });

    it('still links outside inline code on the same line', () => {
        expect(injectSubnetMarkdownLinks('Compare `SN88` with SN 88.')).toBe(
            `Compare \`SN88\` with [SN 88](${SAVANT_SUBNET_LINK_PREFIX}88).`
        );
    });
});

describe('markdown link routing', () => {
    const colors = {} as ColorPalette;
    it.each([undefined, jest.fn()])(
        'handles web links with or without subnet navigation',
        navigate => {
            jest.mocked(openLink).mockClear();
            const press = createSavantMarkdownOnLinkPress(colors, navigate);
            expect(press('https://tao.app/subnets/1')).toBe(false);
            expect(openLink).toHaveBeenCalledTimes(1);
            expect(openLink).toHaveBeenLastCalledWith('https://tao.app/subnets/1', colors);
            expect(press(undefined)).toBe(false);
            expect(openLink).toHaveBeenCalledTimes(1);
        }
    );
    it('keeps subnet links internal', () => {
        jest.mocked(openLink).mockClear();
        const navigate = jest.fn();
        expect(createSavantMarkdownOnLinkPress(colors, navigate)('taoapp://subnet/88')).toBe(false);
        expect(navigate).toHaveBeenCalledWith(88);
        expect(openLink).not.toHaveBeenCalled();
    });
});
