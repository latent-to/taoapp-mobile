import {
    addDays,
    formatDigestDay,
    formatDigestActivity,
    formatDiscordMessageTime,
    parseSocialDigests,
    parseSocialSummary,
    parseXPosts,
    selectTrendingDigests,
    selectWatchlistDigests,
    TRENDING_DISCUSSIONS_SHOWN,
    type SocialSummaryItem,
} from '../subnet-social';

const TODAY = '2026-10-03';
const MESSAGE = 'https://discord.com/channels/799672011265015819/1466080859164643389/111';

const digest = (overrides: Record<string, unknown> = {}) => ({
    netuid: 15,
    day: '2026-10-02',
    status: 'ok',
    headline: 'Race 11 moved to Oct 2',
    points: [{ text: 'Submissions paused', sources: [{ message_id: '111', url: MESSAGE }] }],
    total_messages: 270,
    unique_authors: 75,
    ...overrides,
});

const post = (overrides: Record<string, unknown> = {}) => ({
    post_id: '2104794483745587425',
    username: 'oroagents',
    display_name: 'ORO',
    text: 'Commerce is going to prove to be big',
    created_at: '2026-09-29T04:44:44.000Z',
    url: 'https://x.com/oroagents/status/2104794483745587425',
    profile_image_url: 'https://pbs.twimg.com/profile_images/1/p.jpg',
    ...overrides,
});

const summary = (netuid: number, day: string, total = 10, authors = 1): SocialSummaryItem => ({
    netuid,
    day,
    headline: `SN${netuid}`,
    total_messages: total,
    unique_authors: authors,
});

describe('social digests', () => {
    it('keeps a well-formed digest as sent', () => {
        expect(parseSocialDigests([digest()], TODAY)).toEqual([digest()]);
    });

    it('opens only Discord message links: any other source is dropped, then its point', () => {
        const [parsed] = parseSocialDigests(
            [
                digest({
                    points: [
                        {
                            text: 'Mixed',
                            sources: [
                                { message_id: '1', url: 'https://evil.com/channels/1/2/3' },
                                { message_id: '2', url: 'https://discord.com.evil.com/x' },
                                { message_id: '3', url: MESSAGE },
                            ],
                        },
                        {
                            text: 'Nothing to open',
                            sources: [{ message_id: '4', url: 'http://discord.com/channels/1' }],
                        },
                        { text: '   ', sources: [{ message_id: '5', url: MESSAGE }] },
                    ],
                }),
            ],
            TODAY
        );
        expect(parsed.points).toEqual([
            { text: 'Mixed', sources: [{ message_id: '3', url: MESSAGE }] },
        ]);
    });

    it('keeps each source once, and only one with a message id', () => {
        const [parsed] = parseSocialDigests(
            [
                digest({
                    points: [
                        {
                            text: 'Twice',
                            sources: [
                                { message_id: '111', url: MESSAGE },
                                { message_id: '111', url: MESSAGE },
                                { message_id: '', url: MESSAGE },
                            ],
                        },
                    ],
                }),
            ],
            TODAY
        );
        expect(parsed.points[0].sources).toEqual([{ message_id: '111', url: MESSAGE }]);
    });

    it('needs a headline on a day with discussion; a quiet day carries nothing', () => {
        expect(
            parseSocialDigests([digest({ headline: '' }), digest({ day: '2026-10-01' })], TODAY)
        ).toHaveLength(1);
        const [quiet] = parseSocialDigests(
            [digest({ status: 'quiet', headline: 'stray', points: [{ text: 'x' }] })],
            TODAY
        );
        expect(quiet).toMatchObject({ status: 'quiet', headline: '', points: [] });
    });

    it('drops a digest whose day, status or counts are not real', () => {
        const bad = [
            digest({ day: '2026-02-30' }),
            digest({ day: '02-10-2026' }),
            digest({ status: 'pending' }),
            digest({ total_messages: -1 }),
            digest({ unique_authors: 1.5 }),
            digest({ netuid: '15' }),
        ];
        expect(parseSocialDigests([...bad, digest()], TODAY)).toEqual([digest()]);
    });

    it('allows a day ahead for a clock behind the server, not two', () => {
        const days = parseSocialDigests(
            [digest({ day: addDays(TODAY, 1) }), digest({ day: addDays(TODAY, 2) })],
            TODAY
        ).map(item => item.day);
        expect(days).toEqual(['2026-10-04']);
    });

    it('sorts newest day first and keeps one digest per day', () => {
        const days = parseSocialDigests(
            [
                digest({ day: '2026-09-30' }),
                digest({ day: '2026-10-02' }),
                digest({ day: '2026-10-02', headline: 'Twin' }),
            ],
            TODAY
        ).map(item => item.day);
        expect(days).toEqual(['2026-10-02', '2026-09-30']);
    });

    it('takes a list of only quiet days as an answer, and an empty list too', () => {
        expect(parseSocialDigests([digest({ status: 'quiet' })], TODAY)).toHaveLength(1);
        expect(parseSocialDigests([], TODAY)).toEqual([]);
    });

    it('fails a reply that is not a list, or whose every item is unusable', () => {
        expect(() => parseSocialDigests({ detail: 'x' }, TODAY)).toThrow();
        expect(() => parseSocialDigests([digest({ day: 'x' }), null], TODAY)).toThrow();
    });
});

describe('social summary', () => {
    it('keeps one item per subnet, its newest', () => {
        const items = parseSocialSummary(
            [summary(15, '2026-09-30'), summary(15, '2026-10-02'), summary(4, '2026-10-01')],
            TODAY
        );
        expect(items.map(item => [item.netuid, item.day])).toEqual([
            [15, '2026-10-02'],
            [4, '2026-10-01'],
        ]);
    });

    it('keeps whole items and fails when none is usable', () => {
        const item = summary(15, '2026-10-02');
        expect(parseSocialSummary([item, { ...item, netuid: -1 }], TODAY)).toEqual([item]);
        expect(() => parseSocialSummary([{ ...item, headline: '' }], TODAY)).toThrow();
        expect(parseSocialSummary([], TODAY)).toEqual([]);
    });
});

describe('posts on X', () => {
    it('opens only x.com posts and pbs.twimg.com avatars; the post itself stays', () => {
        const [parsed] = parseXPosts([
            post({
                url: 'https://x.com.evil.com/status/1',
                profile_image_url: 'https://evil.com/a.png',
            }),
        ]);
        expect(parsed).toMatchObject({ text: post().text, url: '', profile_image_url: '' });
    });

    it('spells every time one way, whatever zone it was sent in', () => {
        const [parsed] = parseXPosts([post({ created_at: '2026-10-05T14:00:00+02:00' })]);
        expect(parsed.created_at).toBe('2026-10-05T12:00:00.000Z');
    });

    it('drops a post without an author', () => {
        expect(parseXPosts([post({ username: ' ' }), post()])).toEqual([post()]);
    });

    it('drops a post without an id or a readable time', () => {
        expect(parseXPosts([post({ post_id: '' }), post({ created_at: 'soon' }), post()])).toEqual([
            post(),
        ]);
    });

    it('sorts newest first and keeps each post once', () => {
        const ids = parseXPosts([
            post({ post_id: '1', created_at: '2026-09-28T00:00:00Z' }),
            post({ post_id: '2', created_at: '2026-09-30T00:00:00Z' }),
            post({ post_id: '1', created_at: '2026-09-28T00:00:00Z' }),
        ]).map(item => item.post_id);
        expect(ids).toEqual(['2', '1']);
    });

    it('fails a reply whose every post is unusable', () => {
        expect(() => parseXPosts([post({ post_id: 7 })])).toThrow();
        expect(parseXPosts([])).toEqual([]);
    });
});

describe('discussion selection', () => {
    it('trends only the last days, busiest first, never older ones', () => {
        const picked = selectTrendingDigests(
            [
                summary(1, '2026-10-02', 50),
                summary(2, '2026-10-01', 90),
                summary(3, '2026-10-01', 10, 9),
                summary(4, '2026-10-01', 10, 3),
                summary(5, '2026-09-30', 999),
                // A day ahead of the phone's clock (the server's UTC day already turned).
                summary(6, '2026-10-04', 40),
            ],
            TODAY
        ).map(item => item.netuid);
        expect(picked).toEqual([2, 1, 6, 3, 4]);
    });

    it('shows at most six trending discussions', () => {
        const many = Array.from({ length: 10 }, (_, index) => summary(index, '2026-10-02', index));
        expect(selectTrendingDigests(many, TODAY)).toHaveLength(TRENDING_DISCUSSIONS_SHOWN);
    });

    it('keeps watchlist discussions of the last two weeks only', () => {
        const picked = selectWatchlistDigests(
            [
                summary(1, '2026-09-19', 5),
                summary(2, '2026-09-18', 500),
                summary(3, '2026-10-02', 50),
                summary(4, '2026-10-02', 70),
            ],
            [1, 2, 3],
            TODAY
        ).map(item => item.netuid);
        expect(picked).toEqual([3, 1]);
    });
});

describe('formatDiscordMessageTime', () => {
    it('reads the time a message was sent from its id', () => {
        // Discord's own example: 175928847299117063 was sent 2016-04-30 11:18:25.796 UTC.
        expect(formatDiscordMessageTime('175928847299117063', '2016-04-30')).toBe(
            'Apr 30, 11:18 UTC'
        );
    });

    it('says nothing for an id that is not a snowflake', () => {
        expect(formatDiscordMessageTime('abc', '2016-04-30')).toBeNull();
        expect(formatDiscordMessageTime('', '2016-04-30')).toBeNull();
        // Wider than 64 bits.
        expect(formatDiscordMessageTime('18446744073709551616', '2016-04-30')).toBeNull();
    });

    it('says nothing for a message from another day than its digest', () => {
        // Discord's epoch itself, and the right time a year off: no year shows to tell them apart.
        expect(formatDiscordMessageTime('0', '2016-04-30')).toBeNull();
        expect(formatDiscordMessageTime('175928847299117063', '2017-04-30')).toBeNull();
        // A message just before midnight belongs to the next day's digest as well.
        expect(formatDiscordMessageTime('175928847299117063', '2016-05-01')).toBe(
            'Apr 30, 11:18 UTC'
        );
    });
});

describe('formatDigestActivity', () => {
    it('says the text is an AI summary, and of how much', () => {
        expect(formatDigestActivity(summary(15, '2026-09-29', 1270, 1))).toBe(
            'AI summary · 1,270 messages · 1 person'
        );
    });
});

describe('formatDigestDay', () => {
    it('names the UTC day itself, whatever the zone', () => {
        expect(formatDigestDay('2026-09-29')).toBe('Sep 29');
        expect(formatDigestDay('2027-01-01')).toBe('Jan 1');
    });

    it('moves days across month and year ends', () => {
        expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
        expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    });
});
