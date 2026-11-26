/**
 * The route chooser as a page's own bottom sheet: the body (`RouteChooserBody`) and the pinned
 * footer (`RouteChooserFooter`) over one draft. The primary hands the draft to the host and
 * closes; Cancel, ✕ and a swipe close without it. A site's request hosts the same two parts
 * inside its own sheet instead.
 */
import React, { useCallback, useEffect, useRef } from 'react';
import type { ScrollViewInstance } from 'react-native';
import { BottomModal } from '@/src/components/BottomModal';
import { RouteChooserBody } from '@/src/components/proxy/RouteChooserBody';
import {
    RouteChooserFooter,
    RouteChooserOutcome,
    useChooserStacks,
} from '@/src/components/proxy/RouteChooserFooter';
import { LoadingState } from '@/src/components/ui/LoadingState';
import { SheetTitle } from '@/src/components/ui/SheetTitle';
import type { ProxyMarkOf } from '@/src/hooks/useProxyMarks';
import type { RouteDraft, RouteDraftResult } from '@/src/hooks/useRouteDraft';
import type { PublicKeyHex } from '@/src/lib/proxy-relations';
import type { StoredWallet } from '@/src/types/wallet';

export interface RouteChooserPartsProps {
    readonly visible: boolean;
    readonly onClose: () => void;
    readonly draft: RouteDraft;
    /** Account details sets the default; every other host signs. */
    readonly forDefault?: boolean;
    readonly target: PublicKeyHex;
    readonly labelOf: (account: PublicKeyHex) => string;
    readonly walletOf: (account: PublicKeyHex) => StoredWallet | null;
    readonly proxyMarkOf: ProxyMarkOf;
    readonly onUse: (result: RouteDraftResult) => void;
    readonly onRetry?: () => void;
    /** The read of the routes failed: words and Retry until one answers. */
    readonly failed?: boolean;
    readonly disabled?: boolean;
    readonly testID?: string;
}

export type RouteChooserSheetProps = RouteChooserPartsProps & {
    /** Once the sheet has left the screen (`BottomModal`'s `onCloseComplete`). */
    readonly onCloseComplete?: () => void;
};

/**
 * The chooser's two parts for whatever sheet hosts them — the body (or its loading state) for
 * the sheet's content, the footer for its pinned slot — and the scroll ref the sheet's
 * ScrollView takes, so the picked row is scrolled into view. A page's own sheet and a site's
 * request use the very same parts.
 */
export function useRouteChooserParts({
    visible,
    onClose,
    draft,
    forDefault = false,
    target,
    labelOf,
    walletOf,
    proxyMarkOf,
    onUse,
    onRetry,
    failed = false,
    disabled = false,
    testID = 'route-chooser',
}: RouteChooserPartsProps) {
    const scroll = useRef<ScrollViewInstance | null>(null);
    // The picked row is brought into view once as the sheet opens and once per face; a row
    // opening or closing later never moves the list under the finger.
    const scrolledFor = useRef<string | null>(null);
    useEffect(() => {
        if (!visible) scrolledFor.current = null;
    }, [visible]);
    const onSelectedLayout = (y: number) => {
        if (scrolledFor.current === draft.face) return;
        scrolledFor.current = draft.face;
        scroll.current?.scrollTo({ y, animated: false });
    };
    const stacks = useChooserStacks();
    const use = useCallback(() => {
        const result = draft.result();
        if (!result) return;
        onUse(result);
        onClose();
    }, [draft, onUse, onClose]);
    const outcome = (
        <RouteChooserOutcome
            draft={draft}
            target={target}
            labelOf={labelOf}
            disabled={disabled}
            testID={testID}
        />
    );
    const body = !draft.ready ? (
        failed && onRetry ? (
            <LoadingState
                status="failed"
                mode="inline"
                failedLabel="Routes not read"
                onRetry={onRetry}
            />
        ) : (
            <LoadingState status="loading" mode="inline" loadingLabel="Finding routes" />
        )
    ) : (
        <RouteChooserBody
            draft={draft}
            target={target}
            labelOf={labelOf}
            walletOf={walletOf}
            proxyMarkOf={proxyMarkOf}
            noDefaultLine={forDefault && !draft.hasStored}
            {...(onRetry ? { onRetry } : {})}
            // The picked row in view as the sheet opens, wherever the list put it.
            onSelectedLayout={onSelectedLayout}
            // The two-finger scrub walks up a level, and from the top it closes.
            onEscape={onClose}
            disabled={disabled}
            tail={stacks ? outcome : undefined}
            testID={testID}
        />
    );
    // Unread, the foot stands only to remove a kept default: removing needs no route.
    const footer =
        !draft.ready && !draft.primary.destructive ? undefined : (
            <RouteChooserFooter
                draft={draft}
                target={target}
                labelOf={labelOf}
                onCancel={onClose}
                onUse={use}
                disabled={disabled}
                testID={testID}
            />
        );
    return { scrollViewRef: scroll, body, footer };
}

export function RouteChooserSheet(props: RouteChooserSheetProps) {
    const { visible, onClose, onCloseComplete, draft, forDefault = false } = props;
    const parts = useRouteChooserParts(props);
    return (
        <BottomModal
            visible={visible}
            onClose={onClose}
            onCloseComplete={onCloseComplete}
            title={
                <SheetTitle
                    title={forDefault ? 'Default signer' : 'Sign with'}
                    help={forDefault ? 'route-remember' : 'route-choices'}
                />
            }
            scrollViewRef={parts.scrollViewRef}
            // Back and the edge swipe walk up a level before they close the sheet.
            onInternalBack={draft.back}
            footer={parts.footer}
        >
            {parts.body}
        </BottomModal>
    );
}
