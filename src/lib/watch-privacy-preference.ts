import { getData, storeData } from './storage';

export const WATCH_PORTFOLIO_VISIBILITY_STORAGE_KEY = 'apple_watch_show_portfolio_v1';

export function decodeWatchPortfolioVisibility(value: unknown): boolean {
    return value === true;
}

export async function getWatchPortfolioVisibility(): Promise<boolean> {
    return decodeWatchPortfolioVisibility(
        await getData<unknown>(WATCH_PORTFOLIO_VISIBILITY_STORAGE_KEY)
    );
}

export async function setWatchPortfolioVisibility(value: boolean): Promise<void> {
    await storeData(WATCH_PORTFOLIO_VISIBILITY_STORAGE_KEY, value);
}
