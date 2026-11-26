import type { SubnetScreenerItem } from '@/src/types/api';
import { assertActiveNetworkCapability } from '@/src/lib/network-boundaries';
import { captureNetworkCacheScope, isNetworkCacheScopeActive } from '@/src/lib/network-cache-scope';

export interface NotificationPresentationBehavior {
    shouldShowAlert: boolean;
    shouldPlaySound: boolean;
    shouldSetBadge: boolean;
    shouldShowBanner: boolean;
    shouldShowList: boolean;
}

export function isNotificationResponseUnprocessed(
    lastProcessedIdentifier: string | null,
    identifier: string
): boolean {
    return lastProcessedIdentifier !== identifier;
}

export function getActiveNotificationPresentation(): NotificationPresentationBehavior {
    try {
        assertActiveNetworkCapability('push');
        return {
            shouldShowAlert: true,
            shouldPlaySound: true,
            shouldSetBadge: true,
            shouldShowBanner: true,
            shouldShowList: true,
        };
    } catch {
        return {
            shouldShowAlert: false,
            shouldPlaySound: false,
            shouldSetBadge: false,
            shouldShowBanner: false,
            shouldShowList: false,
        };
    }
}

export async function navigateFromActiveNotification(
    data: Record<string, unknown>,
    dependencies: {
        fetchSubnets: () => Promise<SubnetScreenerItem[]>;
        isNavigationReady: () => boolean;
        navigate: (subnetData: SubnetScreenerItem) => void;
    }
): Promise<boolean> {
    if (data.screen !== 'SubnetDetail' || data.netuid == null) return false;
    const scope = captureNetworkCacheScope();
    assertActiveNetworkCapability('push');
    assertActiveNetworkCapability('backendAnalytics');
    const subnets = await dependencies.fetchSubnets();
    if (!isNetworkCacheScopeActive(scope)) return false;
    assertActiveNetworkCapability('push');
    assertActiveNetworkCapability('backendAnalytics');
    const subnetData = subnets.find(item => item.netuid === Number(data.netuid));
    if (!subnetData || !dependencies.isNavigationReady()) return false;
    if (!isNetworkCacheScopeActive(scope)) return false;
    assertActiveNetworkCapability('push');
    assertActiveNetworkCapability('backendAnalytics');
    dependencies.navigate(subnetData);
    return true;
}
