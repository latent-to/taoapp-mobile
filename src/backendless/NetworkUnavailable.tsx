/** A whole page or tab that the network does not offer, said in its place. */
import { PageMessage } from '@/src/components/ui/PageMessage';
import { useNetwork } from '@/src/contexts/NetworkContext';
import { unavailableOn, type NetworkFeature } from '@/src/backendless/features';

export function NetworkUnavailable({ feature }: { feature: NetworkFeature }) {
    const { capabilities, profile } = useNetwork();
    const label = unavailableOn(capabilities, feature, profile.id);
    if (!label) return null;
    return <PageMessage text={label} alert />;
}
