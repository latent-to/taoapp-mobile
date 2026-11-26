/**
 * Hosts the help panel for everything below it.
 *
 * A `HelpHint` anywhere in the tree asks the nearest provider to open a topic, and the panel is
 * drawn inside that provider — which is why one is mounted at the app root and another inside
 * `BottomModal`. A hint inside a sheet then draws its panel in the sheet's own layer: it leaves
 * with the sheet, and Android's back closes it before it steps through the sheet.
 */
import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
    useImperativeHandle,
} from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { HelpPanel } from '@/src/components/ui/HelpPanel';
import { closeOwnedHelp, type OpenHelp } from '@/src/lib/help-state';
import { helpTopic, type HelpContent, type HelpTopicId } from '@/src/lib/help-topics';

interface HelpContextValue {
    showHelp: (topic: HelpTopicId) => void;
    /**
     * Opens an explanation built from live figures, on behalf of `owner`. Only that owner
     * can take it down again (`hideHelpFor`) — so one control whose figures went stale
     * closes its own panel and never someone else's.
     */
    showHelpContent: (owner: string, content: HelpContent) => void;
    hideHelpFor: (owner: string) => void;
    hideHelp: () => void;
    /** Closes the panel if one is open, and says whether it was: Android's back asks first. */
    closeIfOpen: () => boolean;
}

const HelpContext = createContext<HelpContextValue | undefined>(undefined);

export interface HelpProviderHandle {
    closeIfOpen: () => boolean;
}

export function HelpProvider({
    children,
    backRef,
}: {
    children: React.ReactNode;
    backRef?: React.Ref<HelpProviderHandle>;
}) {
    const [open, setOpen] = useState<OpenHelp | null>(null);

    const showHelp = useCallback((topic: HelpTopicId) => setOpen({ kind: 'topic', topic }), []);
    const showHelpContent = useCallback(
        (owner: string, content: HelpContent) => setOpen({ kind: 'content', owner, content }),
        []
    );
    const hideHelpFor = useCallback(
        (owner: string) => setOpen(current => closeOwnedHelp(current, owner)),
        []
    );
    const hideHelp = useCallback(() => setOpen(null), []);
    // Read through a ref, so the function stays one and the context does not change with it.
    const openRef = useRef(open);
    openRef.current = open;
    const closeIfOpen = useCallback(() => {
        if (!openRef.current) return false;
        openRef.current = null;
        setOpen(null);
        return true;
    }, []);
    useImperativeHandle(backRef, () => ({ closeIfOpen }), [closeIfOpen]);
    const value = useMemo(
        () => ({ showHelp, showHelpContent, hideHelpFor, hideHelp, closeIfOpen }),
        [showHelp, showHelpContent, hideHelpFor, hideHelp, closeIfOpen]
    );

    // On Android the back gesture should close the explanation, not the screen behind it.
    useEffect(() => {
        if (!open) return;
        const subscription = BackHandler.addEventListener('hardwareBackPress', closeIfOpen);
        return () => subscription.remove();
    }, [open, closeIfOpen]);

    return (
        <HelpContext.Provider value={value}>
            <View style={styles.host}>
                {children}
                {open && (
                    <HelpPanel
                        topic={open.kind === 'topic' ? helpTopic(open.topic) : open.content}
                        onClose={hideHelp}
                    />
                )}
            </View>
        </HelpContext.Provider>
    );
}

export function useHelp(): HelpContextValue {
    const context = useContext(HelpContext);
    if (!context) throw new Error('useHelp must be used within a HelpProvider');
    return context;
}

const styles = StyleSheet.create({ host: { flex: 1 } });
