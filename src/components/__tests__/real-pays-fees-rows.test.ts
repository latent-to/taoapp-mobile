/**
 * Network fees rows say one thing to VoiceOver whatever they can do: "Real account pays fees",
 * then the row reads its delegate and state itself. A row this phone cannot change is greyed and
 * inert; one it can is a switch that opens the change.
 */
import type { ReactElement } from 'react';
import type { RealPaysFeesRow } from '@/src/lib/account-details';
import type { PublicKeyHex } from '@/src/lib/proxy-relations';

jest.mock('@/src/components/SettingsRow', () => ({
    SettingsRow: 'SettingsRow',
    SettingsSection: 'SettingsSection',
}));

import { RealPaysFeesRows } from '../account-details/RealPaysFeesRows';

const row = (over: Partial<RealPaysFeesRow>): RealPaysFeesRow => ({
    delegate: '0x01' as PublicKeyHex,
    label: 'Ledger 0',
    on: false,
    changeable: true,
    reason: null,
    ...over,
});

function rowsOf(rows: RealPaysFeesRow[], onChange = jest.fn()) {
    const section = RealPaysFeesRows({ rows, onChange }) as ReactElement<{
        children: ReactElement<Record<string, unknown>>[];
    }>;
    return section.props.children.map(child => child.props);
}

describe('RealPaysFeesRows', () => {
    it('a changeable row is a switch that asks for the other state', () => {
        const onChange = jest.fn();
        const [props] = rowsOf([row({ on: true })], onChange);
        expect(props).toMatchObject({
            trailing: 'switch',
            value: true,
            accessibilityLabel: 'Real account pays fees',
        });
        expect(props.disabled).toBeUndefined();
        (props.onPress as () => void)();
        expect(onChange).toHaveBeenCalledWith('0x01', false);
    });

    it('a row this phone cannot change is greyed, says its state and why', () => {
        const [plain, reasoned] = rowsOf([
            row({ changeable: false, on: true }),
            row({
                delegate: '0x02' as PublicKeyHex,
                changeable: false,
                reason: 'Doesn’t apply to a multisig',
            }),
        ]);
        expect(plain).toMatchObject({
            trailing: 'switch-value',
            valueLabel: 'On',
            disabled: true,
            accessibilityLabel: 'Real account pays fees',
            description: 'for Ledger 0',
        });
        expect(plain.onPress).toBeUndefined();
        expect(reasoned).toMatchObject({
            valueLabel: 'Off',
            disabled: true,
            description: 'for Ledger 0\nDoesn’t apply to a multisig',
            descriptionLines: 2,
        });
    });
});
