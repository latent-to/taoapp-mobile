import {
    githubTail,
    githubValueFromInput,
    identityFormatIssue,
    normalizeIdentityValue,
} from '@/src/lib/identity-format';

describe('identityFormatIssue', () => {
    it('lets every format be cleared', () => {
        for (const format of ['url', 'github', 'contact', 'discordLink', 'image'] as const) {
            expect(identityFormatIssue(format, '')).toBeNull();
            expect(identityFormatIssue(format, '   ')).toBeNull();
        }
    });

    it('takes web links only, with a real host', () => {
        expect(identityFormatIssue('url', 'https://www.ridges.ai/')).toBeNull();
        expect(identityFormatIssue('url', 'http://tag101.ai')).toBeNull();
        expect(identityFormatIssue('url', 'lium.io')).not.toBeNull();
        expect(identityFormatIssue('url', 'https://lium')).not.toBeNull();
        expect(identityFormatIssue('url', 'ftp://lium.io')).not.toBeNull();
        expect(identityFormatIssue('url', 'https://lium .io')).not.toBeNull();
        expect(identityFormatIssue('image', 'https://blockmachine.io/logo.svg')).toBeNull();
        expect(identityFormatIssue('image', 'deprecated.png')).not.toBeNull();
    });

    it('takes a github.com link with at least an owner', () => {
        expect(identityFormatIssue('github', 'https://github.com/manifold-inc/targon')).toBeNull();
        expect(identityFormatIssue('github', 'https://github.com/unarbos')).toBeNull();
        expect(identityFormatIssue('github', 'https://github.com/')).not.toBeNull();
        expect(identityFormatIssue('github', 'https://github.com/a/b/tree/main')).not.toBeNull();
        expect(identityFormatIssue('github', 'https://github.com/gitlab.com/x')).not.toBeNull();
        expect(
            identityFormatIssue('github', 'https://github.com/taostat/blockmachine/')
        ).toBeNull();
        expect(identityFormatIssue('github', 'https://github.com/a/my_repo.js')).toBeNull();
        expect(identityFormatIssue('github', 'https://gitlab.com/a/b')).not.toBeNull();
    });

    it('takes an email or a link as a contact', () => {
        expect(identityFormatIssue('contact', 'hello@ridges.ai')).toBeNull();
        expect(identityFormatIssue('contact', 'https://x.com/GPUForce')).toBeNull();
        expect(identityFormatIssue('contact', '-')).not.toBeNull();
        expect(identityFormatIssue('contact', 'hello@ridges')).not.toBeNull();
    });

    it('takes invites and channel links on Discord, not handles or other hosts', () => {
        for (const ok of [
            'https://discord.gg/qZUc3vdjVq',
            'https://discord.com/invite/MG3nkhayjh',
            'https://discord.com/channels/799672011265015819/1381660350818029578',
            'https://discordapp.com/channels/799672011265015819/1214246819886931988',
        ]) {
            expect(identityFormatIssue('discordLink', ok)).toBeNull();
        }
        for (const bad of [
            'yubo',
            '@arbos',
            'https://discord.gg/',
            'https://discord.com/BJ7DkeUmFm',
            'https://discord.com/invite/',
            'https://discord.cortex.foundation',
        ]) {
            expect(identityFormatIssue('discordLink', bad)).not.toBeNull();
        }
    });
});

describe('normalizeIdentityValue', () => {
    it('gives a bare domain its https://', () => {
        expect(normalizeIdentityValue('url', ' lium.io ')).toBe('https://lium.io');
        expect(normalizeIdentityValue('url', 'www.swarm124.com')).toBe('https://www.swarm124.com');
        expect(normalizeIdentityValue('discordLink', 'discord.gg/abc')).toBe(
            'https://discord.gg/abc'
        );
        expect(normalizeIdentityValue('contact', 'x.com/GPUForce')).toBe('https://x.com/GPUForce');
    });

    it('leaves schemes, emails and non-domains as typed (trimmed)', () => {
        expect(normalizeIdentityValue('url', 'http://tag101.ai')).toBe('http://tag101.ai');
        expect(normalizeIdentityValue('contact', 'hello@ridges.ai ')).toBe('hello@ridges.ai');
        expect(normalizeIdentityValue('discordLink', 'yubo')).toBe('yubo');
        expect(normalizeIdentityValue('url', '')).toBe('');
    });
});

describe('GitHub prefix', () => {
    it('shows only what follows https://github.com/', () => {
        expect(githubTail('https://github.com/manifold-inc/targon')).toBe('manifold-inc/targon');
        expect(githubTail('http://www.github.com/a/b')).toBe('a/b');
        expect(githubTail('github.com/a')).toBe('a');
        expect(githubTail('')).toBe('');
        expect(githubTail('https://gitlab.com/a/b')).toBeNull();
    });

    it('builds the stored link from a typed or pasted tail', () => {
        expect(githubValueFromInput('owner/repo')).toBe('https://github.com/owner/repo');
        expect(githubValueFromInput('https://github.com/owner/repo')).toBe(
            'https://github.com/owner/repo'
        );
        expect(githubValueFromInput('www.github.com/owner')).toBe('https://github.com/owner');
        expect(githubValueFromInput('/owner')).toBe('https://github.com/owner');
        expect(githubValueFromInput('')).toBe('');
        expect(githubValueFromInput('https://github.com/')).toBe('');
        expect(githubValueFromInput('https://gitlab.com/a/b')).toBe('https://gitlab.com/a/b');
    });
});
