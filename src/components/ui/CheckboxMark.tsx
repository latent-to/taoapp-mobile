import { useTheme } from '@/src/theme';
import { Icon } from '@/src/components/icons';

/**
 * The app's square multi-selection mark. The enclosing row or button owns the
 * checkbox role, checked/disabled semantics and touch target; this mark is decorative.
 */
export function CheckboxMark({
    checked,
    disabled = false,
}: {
    checked: boolean;
    disabled?: boolean;
}) {
    const { colors } = useTheme();
    return (
        <Icon
            name="checkbox"
            selected={checked}
            role="control"
            color={disabled ? colors.text.tertiary : colors.accent.primary}
        />
    );
}
