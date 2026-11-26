import { resolveSubnetsPageStatus, type SubnetsSourceInput } from '../subnets/page-status';

const backendSource = (
    overrides: Partial<Extract<SubnetsSourceInput, { mode: 'backend' }>> = {}
): Extract<SubnetsSourceInput, { mode: 'backend' }> => ({
    mode: 'backend',
    hasVisibleSource: true,
    liveReadFailed: false,
    ...overrides,
});

const chainSource = (
    overrides: Partial<Extract<SubnetsSourceInput, { mode: 'chain' }>> = {}
): Extract<SubnetsSourceInput, { mode: 'chain' }> => ({
    mode: 'chain',
    hasVisibleSource: true,
    liveReadFailed: false,
    ...overrides,
});

describe('resolveSubnetsPageStatus', () => {
    it('is ready when backend screener source is visible, including cached or empty success', () => {
        expect(resolveSubnetsPageStatus(backendSource())).toEqual({ kind: 'ready' });
        expect(
            resolveSubnetsPageStatus(
                backendSource({ hasVisibleSource: true, liveReadFailed: true })
            )
        ).toEqual({ kind: 'ready' });
    });

    it('fails backend source only when no visible source and screener read failed', () => {
        expect(
            resolveSubnetsPageStatus(
                backendSource({ hasVisibleSource: false, liveReadFailed: true })
            )
        ).toEqual({ kind: 'failed', source: 'backend', retry: 'portfolio' });
    });

    it('loads backend source while waiting for first visible settle', () => {
        expect(
            resolveSubnetsPageStatus(
                backendSource({
                    hasVisibleSource: false,
                    liveReadFailed: false,
                })
            )
        ).toEqual({ kind: 'loading' });
    });

    it('is ready when chain trade source is visible, including cached or empty success', () => {
        expect(resolveSubnetsPageStatus(chainSource())).toEqual({ kind: 'ready' });
        expect(
            resolveSubnetsPageStatus(chainSource({ hasVisibleSource: true, liveReadFailed: true }))
        ).toEqual({ kind: 'ready' });
    });

    it('fails chain source only when no visible source and direct read failed', () => {
        expect(
            resolveSubnetsPageStatus(chainSource({ hasVisibleSource: false, liveReadFailed: true }))
        ).toEqual({ kind: 'failed', source: 'chain', retry: 'subnet-trade' });
    });
});
