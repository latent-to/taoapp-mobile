/**
 * Who pays the network fees of what each delegate signs for this account — "Real account pays
 * fees", as the extension says it — on a proxy's or a pure proxy's page only
 * (2026-10-27). A row this phone can change is a switch that opens the change to sign; one it
 * cannot says On or Off, and why only when the fee cannot move for that delegate at all. One
 * (?) on the caption explains the rest.
 */
import React from 'react';
import { SettingsRow, SettingsSection } from '@/src/components/SettingsRow';
import type { RealPaysFeesRow } from '@/src/lib/account-details';
import type { PublicKeyHex } from '@/src/lib/proxy-relations';

export function RealPaysFeesRows({
    rows,
    onChange,
}: {
    rows: readonly RealPaysFeesRow[];
    /** Opens the change to sign: on or off, for that delegate. */
    onChange: (delegate: PublicKeyHex, on: boolean) => void;
}) {
    return (
        <SettingsSection title="Network fees" help="real-pays-fees" flush>
            {rows.map(row =>
                row.changeable ? (
                    <SettingsRow
                        key={row.delegate}
                        title="Real account pays fees"
                        description={`for ${row.label}`}
                        trailing="switch"
                        value={row.on}
                        onPress={() => onChange(row.delegate, !row.on)}
                        // The row reads its description and its state after this itself.
                        accessibilityLabel="Real account pays fees"
                        accessibilityHint="Opens the change to sign"
                        testID={`real-pays-fees-${row.delegate}`}
                    />
                ) : (
                    <SettingsRow
                        key={row.delegate}
                        title="Real account pays fees"
                        description={
                            row.reason ? `for ${row.label}\n${row.reason}` : `for ${row.label}`
                        }
                        descriptionLines={row.reason ? 2 : 1}
                        valueLabel={row.on ? 'On' : 'Off'}
                        trailing="switch-value"
                        // Greyed: this phone cannot change it, or it would change nothing.
                        disabled
                        accessibilityLabel="Real account pays fees"
                        testID={`real-pays-fees-${row.delegate}`}
                    />
                )
            )}
        </SettingsSection>
    );
}
