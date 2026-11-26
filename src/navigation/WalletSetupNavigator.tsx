import React from 'react';
import { Animated } from 'react-native';
import { createStackNavigator, type StackNavigationProp } from '@react-navigation/stack';
import { appLayout, useTheme } from '@/src/theme';
import { ScreenGroundFrame, useScreenTopInset } from '@/src/components/ScreenWrapper';
import { useRoute } from '@react-navigation/native';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from './RootNavigator';
import type { WalletCryptoType } from '@/src/types/wallet';
import { ConnectLedgerScreen } from '@/src/screens/wallet/ConnectLedgerScreen';
import {
    CreateAccountScreen,
    ImportAccountScreen,
    WalletSuccessScreen,
    RestoreBackupScreen,
    TransferFromExtensionScreen,
    WatchAccountScreen,
} from '@/src/screens/onboarding';
import { WalletSetupPinScreen } from '@/src/screens/onboarding/WalletSetupPinScreen';
import { useAppLock } from '@/src/contexts/AppLockContext';
import { walletSetupNeedsPinGate } from '@/src/lib/wallet-setup-gate';
import { walletSetupCardStyleInterpolator } from './wallet-setup-transition';
import { useWindowLayout } from '@/src/hooks/useWindowLayout';
import { columnSides } from '@/src/theme/window-layout';

/** Temporary wallet data carried through the create flow before finalization. */
export type PendingWallet = {
    id: string;
    label: string;
    mnemonic: string;
    address: string;
    cryptoType: WalletCryptoType;
};

export type WalletSetupParamList = {
    /** The unskippable PIN gate ahead of any flow that puts a secret on the device. */
    PinSetup: { next: 'CreateIntro' | 'ImportIntro' | 'RestoreBackup' | 'TransferFromExtension' };
    CreateIntro: undefined;
    ImportIntro: undefined;
    RestoreBackup: undefined;
    /** The extension's QR codes: the restore flow, opened on the camera. */
    TransferFromExtension: undefined;
    ConnectLedger: { existingWalletId?: string; linkWalletIds?: string[] } | undefined;
    WatchAccount: undefined;
    WalletSuccess: { flow: 'create' | 'import'; entry?: 'welcome' };
};

const Stack = createStackNavigator<WalletSetupParamList>();

// A removed route still animates, but core no longer calls its `screenListeners`.
// Subscribe on the screen's navigation object until the card actually unmounts.
function WalletSetupTransition({
    navigation,
    returning,
    returningRoute,
    children,
}: {
    navigation: StackNavigationProp<WalletSetupParamList>;
    returning: Animated.Value;
    returningRoute: React.RefObject<string | undefined>;
    children: React.ReactNode;
}) {
    React.useLayoutEffect(() => {
        let target: string | undefined;
        const reset = () => {
            if (target !== undefined && returningRoute.current === target) {
                returningRoute.current = undefined;
                returning.setValue(0);
            }
        };
        const unsubscribeGesture = navigation.addListener('gestureStart', event => {
            target = event.target;
            returningRoute.current = target;
            returning.setValue(1);
        });
        const unsubscribeStart = navigation.addListener('transitionStart', event => {
            target = event.target;
            if (event.data.closing) {
                returningRoute.current = target;
                returning.setValue(1);
            } else if (returningRoute.current !== target) {
                // A new push/replace clears any interrupted return. Reopening the
                // same card is a cancelled swipe: keep its linear reveal to the end.
                returningRoute.current = undefined;
                returning.setValue(0);
            }
        });
        const unsubscribeEnd = navigation.addListener('transitionEnd', event => {
            // Card calls onClose early for a completed swipe, before dispatching pop.
            // Keep revealing until its final onClose, or onOpen if removal is prevented.
            if (
                event.data.closing &&
                navigation.getState().routes.some(route => route.key === event.target)
            )
                return;
            reset();
        });
        // gestureEnd/gestureCancel precede settling; neither ends the reveal.
        return () => {
            unsubscribeGesture();
            unsubscribeStart();
            unsubscribeEnd();
            reset();
        };
    }, [navigation, returning, returningRoute]);
    return <>{children}</>;
}

export function WalletSetupNavigator() {
    const { colors } = useTheme();
    const [returning] = React.useState(() => new Animated.Value(0));
    const returningRoute = React.useRef<string | undefined>(undefined);
    const interpolate = React.useCallback(
        (props: Parameters<typeof walletSetupCardStyleInterpolator>[0]) =>
            walletSetupCardStyleInterpolator(props, returning),
        [returning]
    );
    // Pushed like any screen, so the notch is these screens' to clear — by the one rule
    // `ScreenWrapper` uses everywhere else. Their content already pads itself by the gutter,
    // which stands in for that rule's small step, so the step is not added twice.
    const topInset = useScreenTopInset() - appLayout.screenPadding;
    const route = useRoute<RouteProp<RootStackParamList, 'WalletSetup'>>();
    const initialRoute = route.params?.initialRoute ?? 'CreateIntro';
    // Decided once, at mount: no in-app key may exist without the PIN, so the
    // secret-bearing flows open behind the gate while App Lock is off. The
    // gate replaces itself with `next` once the ceremony commits.
    const { getState } = useAppLock();
    const [gated] = React.useState(() => walletSetupNeedsPinGate(initialRoute, getState().status));

    // Every setup screen keeps its own gutter; on a window with room the card stands in the
    // centred column around it.
    const { columnInset } = useWindowLayout();

    return (
        <ScreenGroundFrame backgroundColor={colors.background.primary}>
            <Stack.Navigator
                initialRouteName={gated ? 'PinSetup' : initialRoute}
                screenLayout={({ navigation, children }) => (
                    <WalletSetupTransition
                        navigation={navigation}
                        returning={returning}
                        returningRoute={returningRoute}
                    >
                        {children}
                    </WalletSetupTransition>
                )}
                screenOptions={{
                    headerShown: false,
                    cardStyle: {
                        backgroundColor: 'transparent',
                        paddingTop: topInset,
                        ...columnSides(columnInset),
                    },
                    cardStyleInterpolator: interpolate,
                }}
            >
                <Stack.Screen
                    name="PinSetup"
                    component={WalletSetupPinScreen}
                    initialParams={{
                        next: gated
                            ? (initialRoute as WalletSetupParamList['PinSetup']['next'])
                            : 'CreateIntro',
                    }}
                />
                <Stack.Screen name="CreateIntro" component={CreateAccountScreen} />
                <Stack.Screen name="ImportIntro" component={ImportAccountScreen} />
                <Stack.Screen name="RestoreBackup" component={RestoreBackupScreen} />
                <Stack.Screen
                    name="TransferFromExtension"
                    component={TransferFromExtensionScreen}
                />
                <Stack.Screen
                    name="ConnectLedger"
                    component={ConnectLedgerScreen}
                    initialParams={{
                        existingWalletId: route.params?.existingWalletId,
                        linkWalletIds: route.params?.linkWalletIds,
                    }}
                />
                <Stack.Screen name="WatchAccount" component={WatchAccountScreen} />
                <Stack.Screen
                    name="WalletSuccess"
                    component={WalletSuccessScreen}
                    initialParams={{ entry: route.params?.entry }}
                />
            </Stack.Navigator>
        </ScreenGroundFrame>
    );
}
