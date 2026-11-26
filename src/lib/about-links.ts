import type { IconName } from '@/src/icons';

export interface AboutLink {
    label: string;
    icon: IconName;
    url: string;
    accessibilityLabel: string;
}

/** The legal documents: the About screen lists them, and Welcome asks to accept them. */
export const LEGAL_LINKS = {
    terms: 'https://wallet.tao.app/tos',
    privacy: 'https://wallet.tao.app/privacy',
} as const;

/** Single source of truth for the links shown on the About screen in both app modes. */
export const ABOUT_LINKS: readonly AboutLink[] = [
    {
        label: 'TAOApp Web',
        icon: 'website',
        url: 'https://www.tao.app',
        accessibilityLabel: 'Open TAOApp Web',
    },
    {
        label: 'X (Twitter)',
        icon: 'x',
        url: 'https://x.com/latentholdings',
        accessibilityLabel: 'Open X account',
    },
    {
        label: 'Discord',
        icon: 'discord',
        url: 'https://discord.gg/WJuZU5jbRH',
        accessibilityLabel: 'Open Discord',
    },
    {
        label: 'Terms of Service',
        icon: 'document',
        url: LEGAL_LINKS.terms,
        accessibilityLabel: 'View Terms of Service',
    },
    {
        label: 'Privacy Policy',
        icon: 'document',
        url: LEGAL_LINKS.privacy,
        accessibilityLabel: 'View Privacy Policy',
    },
    {
        label: 'Give us feedback',
        icon: 'feedback',
        url: 'https://discord.com/channels/1363354957390024704/1539614555888554035',
        accessibilityLabel: 'Give us feedback',
    },
] as const;

export const ABOUT_DESCRIPTION =
    'TAOApp is your gateway to Bittensor — track subnets, manage your TAO, and stake, all from your phone.';
