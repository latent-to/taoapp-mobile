import { useEffect, useRef } from 'react';

/**
 * An account picked on the account picker comes in as a typed one does, once: handed to the
 * host's own field and cleared from the route params so going back does not re-apply it.
 * The handler is read through a ref, so the effect fires only on a new pick, never because
 * a render rebuilt the callback.
 */
export function usePickedAccount(
    picked: readonly string[] | undefined,
    navigation: { setParams(params: { picked: undefined }): void },
    onPicked: (address: string) => void
): void {
    const handler = useRef(onPicked);
    handler.current = onPicked;
    useEffect(() => {
        if (!picked || picked.length === 0) return;
        handler.current(picked[0]);
        navigation.setParams({ picked: undefined });
    }, [picked, navigation]);
}
