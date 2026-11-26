import type { SubnetScreenerItem } from '@/src/types/api';

type SearchableSubnet = {
    netuid: SubnetScreenerItem['netuid'];
    subnet_name?: SubnetScreenerItem['subnet_name'] | null;
    subnetName?: string | null;
};

export function searchSubnets<T extends SearchableSubnet>(
    subnets: readonly T[],
    query: string
): T[] {
    const normalizedQuery = query.toLowerCase().trim().replace(/τ/g, 't');

    if (!normalizedQuery) {
        return [...subnets];
    }

    return subnets.filter(subnet => {
        const normalizedName = (subnet.subnet_name ?? subnet.subnetName ?? '')
            .toLowerCase()
            .replace(/τ/g, 't');
        return (
            normalizedName.includes(normalizedQuery) ||
            subnet.netuid.toString().includes(normalizedQuery)
        );
    });
}
