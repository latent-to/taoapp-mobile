import { groupThousands } from '@/src/lib/group-thousands';
import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, type ScrollViewInstance } from 'react-native';
import { capInputDecimals, leadZeroBeforePoint } from '@/src/lib/amount-input';
import { useAmountField } from '@/src/hooks/useAmountField';
import { AppTextInput } from '@/src/components/ui/AppTextInput';
import { FieldLabel } from '@/src/components/ui/FieldLabel';
import { GroupTitle } from '@/src/components/ui/GroupTitle';
import {
    inputCentered,
    useTheme,
    spacing,
    textStyles,
    typography,
    ColorPalette,
    type ModeLayout,
} from '@/src/theme';
import { useModeLayout } from '@/src/hooks/useModeLayout';
import { BottomModal } from './BottomModal';
import { NetworkUnavailable } from '@/src/backendless/NetworkUnavailable';
import { offers } from '@/src/backendless/features';
import { SubnetLogo } from './SubnetLogo';
import { LoadingSpinner } from './LoadingSpinner';
import type { MobileAlert, MobileAlertMetric, MobileAlertCondition } from '@/src/types/api';
import { useToast } from '@/src/contexts/ToastContext';
import { usePushNotification } from '@/src/contexts/PushNotificationContext';
import { openNotificationSettings } from '@/src/lib/notification-permission';
import { useNetwork } from '@/src/contexts/NetworkContext';
import {
    createMobileAlert,
    listMobileAlerts,
    updateMobileAlert,
    deleteMobileAlert,
} from '@/src/lib/tao-api-service';
import { memoStyles } from '@/src/theme/styles-cache';
import { Icon } from '@/src/components/icons';

interface AlertsModalProps {
    visible: boolean;
    onClose: () => void;
    focusedNetuid?: number;
    focusedSubnetName?: string;
    currentPrice?: number;
}

interface AlertFormState {
    netuid: number;
    subnetName: string;
    targetValue: string;
    metric: MobileAlertMetric;
    condition: MobileAlertCondition;
}

const METRIC_OPTIONS: { value: MobileAlertMetric; label: string }[] = [
    { value: 'price', label: 'Price' },
    { value: 'price_1h_pct_change', label: '1H % Change' },
    { value: 'price_1d_pct_change', label: '24H % Change' },
    { value: 'total_volume_pct_change', label: 'Volume % Change' },
];

// Price-based metrics must have positive values; percentage metrics can be negative
const POSITIVE_METRICS: MobileAlertMetric[] = ['price'];

function generateAlertId(): string {
    return `alert_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}

function validateAlertForm(
    metric: MobileAlertMetric,
    condition: MobileAlertCondition,
    targetValue: string,
    currentPrice?: number
): string | null {
    if (!targetValue || targetValue.trim() === '') {
        return null;
    }

    const numValue = parseFloat(targetValue);

    if (isNaN(numValue)) {
        return null; // Don't show error for invalid input until user submits
    }

    const percentageMetrics = [
        'price_1h_pct_change',
        'price_1d_pct_change',
        'total_volume_pct_change',
    ];

    if (metric === 'price') {
        if (numValue <= 0) {
            return 'Price must be greater than 0';
        }

        // Only validate against current price if it's available and valid
        if (currentPrice !== undefined && currentPrice > 0) {
            if (condition === 'above' && numValue <= currentPrice) {
                return `Target must be greater than current price (τ ${groupThousands(currentPrice.toFixed(6))})`;
            }
            if (condition === 'below' && numValue >= currentPrice) {
                return `Target must be less than current price (τ ${groupThousands(currentPrice.toFixed(6))})`;
            }
        }
    }

    if (percentageMetrics.includes(metric)) {
        if (condition === 'above' && numValue <= 0) {
            return 'Target must be greater than 0% for "above" condition';
        }
        if (condition === 'below' && numValue >= 0) {
            return 'Target must be less than 0% for "below" condition';
        }
    }

    return null;
}

function calculatePriceDifference(targetValue: string, currentPrice?: number): string | null {
    if (!currentPrice || !targetValue) return null;

    const numValue = parseFloat(targetValue);
    if (isNaN(numValue) || numValue === 0) return null;

    const diffPercent = ((numValue - currentPrice) / currentPrice) * 100;
    const sign = diffPercent > 0 ? '+' : '';
    return `${sign}${diffPercent.toFixed(2)}%`;
}

function formatMetricLabel(metric: MobileAlertMetric): string {
    const option = METRIC_OPTIONS.find(o => o.value === metric);
    return option?.label || metric;
}

function formatTargetValue(metric: MobileAlertMetric, value: number): string {
    if (POSITIVE_METRICS.includes(metric)) {
        return `τ ${groupThousands(value.toFixed(6))}`;
    }
    return `${value.toFixed(2)}%`;
}

export function AlertsModal({
    visible,
    onClose,
    focusedNetuid,
    focusedSubnetName,
    currentPrice,
}: AlertsModalProps) {
    const { colors } = useTheme();
    const layout = useModeLayout();
    const { capabilities } = useNetwork();
    const alertsOffered = offers(capabilities, 'alerts');
    const { showToast } = useToast();
    const { deviceId, permissionStatus, canAskAgain, requestPermission } = usePushNotification();
    // The system no longer asks: the only way to notifications is system settings.
    const permissionBlocked =
        permissionStatus !== null && permissionStatus !== 'granted' && !canAskAgain;

    const [alerts, setAlerts] = useState<MobileAlert[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [isAddingAlert, setIsAddingAlert] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [formState, setFormState] = useState<AlertFormState>({
        netuid: focusedNetuid || 0,
        subnetName: focusedSubnetName || '',
        targetValue: currentPrice?.toFixed(6) || '',
        metric: 'price',
        condition: 'above',
    });
    const [validationError, setValidationError] = useState<string | null>(null);
    const targetField = useAmountField(formState.targetValue);

    const scrollViewRef = useRef<ScrollViewInstance>(null);
    const scrollOffsetRef = useRef(0);

    const { focusedAlerts, otherAlerts } = useMemo(() => {
        const focused = alerts.filter(a => a.netuid === focusedNetuid);
        const others = alerts.filter(a => a.netuid !== focusedNetuid);
        return { focusedAlerts: focused, otherAlerts: others };
    }, [alerts, focusedNetuid]);

    const loadAlerts = useCallback(async () => {
        if (!deviceId) return;

        setIsLoading(true);
        try {
            const response = await listMobileAlerts(deviceId);
            if (response.success) {
                setAlerts(response.alerts);
            } else {
                console.error('[AlertsModal] Failed to load alerts:', response);
            }
        } catch (error) {
            console.error('[AlertsModal] Error loading alerts:', error);
        } finally {
            setIsLoading(false);
        }
    }, [deviceId]);

    const handleOpen = useCallback(() => {
        if (!alertsOffered) return;
        // Reset state in case modal was closed programmatically (not via handleClose)
        setIsAddingAlert(false);
        loadAlerts();
        setFormState({
            netuid: focusedNetuid || 0,
            subnetName: focusedSubnetName || '',
            targetValue: currentPrice?.toFixed(6) || '',
            metric: 'price',
            condition: 'above',
        });
    }, [alertsOffered, loadAlerts, focusedNetuid, focusedSubnetName, currentPrice]);

    const handleClose = useCallback(() => {
        setIsAddingAlert(false);
        onClose();
    }, [onClose]);

    useEffect(() => {
        const error = validateAlertForm(
            formState.metric,
            formState.condition,
            formState.targetValue,
            currentPrice
        );
        setValidationError(error);
    }, [formState.metric, formState.condition, formState.targetValue, currentPrice]);

    const handleAddAlert = useCallback(async () => {
        if (!deviceId) {
            showToast('Device not registered', { type: 'error', position: 'top' });
            return;
        }

        // Run validation inline to avoid stale state issues
        const inlineValidationError = validateAlertForm(
            formState.metric,
            formState.condition,
            formState.targetValue,
            currentPrice
        );

        if (inlineValidationError) {
            showToast(inlineValidationError, { type: 'error', position: 'top' });
            return;
        }

        // Check current permission status to handle revoked permissions
        if (permissionStatus !== 'granted') {
            const registered = await requestPermission();
            if (!registered) {
                showToast('Please enable notifications to receive alerts', {
                    type: 'error',
                    position: 'top',
                });
                return;
            }
        }

        const targetValue = parseFloat(formState.targetValue);
        const isPriceMetric = POSITIVE_METRICS.includes(formState.metric);

        if (isNaN(targetValue)) {
            showToast('Please enter a valid number', { type: 'error', position: 'top' });
            return;
        }

        // Price metrics must be positive; percentage metrics can be negative
        if (isPriceMetric && targetValue <= 0) {
            showToast('Price must be greater than 0', { type: 'error', position: 'top' });
            return;
        }

        setIsSaving(true);
        try {
            const result = await createMobileAlert({
                id: generateAlertId(),
                device_id: deviceId,
                netuid: formState.netuid,
                metric: formState.metric,
                condition: formState.condition,
                target_value: targetValue,
            });

            if (result.success && result.alert) {
                setAlerts(prev => [...prev, result.alert!]);
                setIsAddingAlert(false);
                showToast('Alert created', { type: 'success', position: 'top' });

                setFormState({
                    netuid: focusedNetuid || 0,
                    subnetName: focusedSubnetName || '',
                    targetValue: currentPrice?.toFixed(6) || '',
                    metric: 'price',
                    condition: 'above',
                });
            } else {
                showToast(result.message || 'Failed to create alert', {
                    type: 'error',
                    position: 'top',
                });
            }
        } catch (error) {
            console.error('[AlertsModal] Error creating alert:', error);
            showToast('Failed to create alert', { type: 'error', position: 'top' });
        } finally {
            setIsSaving(false);
        }
    }, [
        deviceId,
        permissionStatus,
        requestPermission,
        formState,
        focusedNetuid,
        focusedSubnetName,
        currentPrice,
        showToast,
    ]);

    const handleToggleAlert = useCallback(
        async (alertId: string, currentEnabled: boolean) => {
            if (!deviceId) return;

            // Optimistic update
            setAlerts(prev =>
                prev.map(alert =>
                    alert.id === alertId ? { ...alert, is_enabled: !currentEnabled } : alert
                )
            );

            try {
                const result = await updateMobileAlert(alertId, deviceId, {
                    is_enabled: !currentEnabled,
                });

                if (!result.success) {
                    // Revert on failure
                    setAlerts(prev =>
                        prev.map(alert =>
                            alert.id === alertId ? { ...alert, is_enabled: currentEnabled } : alert
                        )
                    );
                    showToast('Failed to update alert', { type: 'error', position: 'top' });
                }
            } catch (error) {
                // Revert on error
                setAlerts(prev =>
                    prev.map(alert =>
                        alert.id === alertId ? { ...alert, is_enabled: currentEnabled } : alert
                    )
                );
                console.error('[AlertsModal] Error toggling alert:', error);
            }
        },
        [deviceId, showToast]
    );

    // Deleting is destructive: the first tap arms the row, the second one deletes. No
    // second sheet over the BottomModal (house rule) — the confirmation lives in the row.
    const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);
    useEffect(() => {
        // Any open or close — including a programmatic close that skips handleClose —
        // disarms the row: a stale "Delete?" must never greet the next visit.
        setConfirmingDeleteId(null);
    }, [visible]);

    const handleDeleteAlert = useCallback(
        async (alertId: string) => {
            if (!deviceId) return;

            const alertToDelete = alerts.find(a => a.id === alertId);
            if (!alertToDelete) return;
            // Where the row stood: a failed delete puts it back there, not at the end.
            const alertIndex = alerts.findIndex(a => a.id === alertId);
            const revert = () =>
                setAlerts(prev => {
                    if (prev.some(a => a.id === alertId)) return prev; // a reload beat us
                    const next = [...prev];
                    next.splice(Math.min(alertIndex, next.length), 0, alertToDelete);
                    return next;
                });

            setConfirmingDeleteId(null);
            // Optimistic delete
            setAlerts(prev => prev.filter(a => a.id !== alertId));

            try {
                const result = await deleteMobileAlert(alertId, deviceId);

                if (result.success) {
                    showToast('Alert deleted', { type: 'info', position: 'top' });
                } else {
                    // Revert on failure
                    revert();
                    showToast('Failed to delete alert', { type: 'error', position: 'top' });
                }
            } catch (error) {
                // Revert on error
                revert();
                console.error('[AlertsModal] Error deleting alert:', error);
            }
        },
        [deviceId, alerts, showToast]
    );

    const renderAlertItem = (alert: MobileAlert) => {
        return (
            <View key={alert.id} style={styles(colors, layout).alertItem}>
                <View style={styles(colors, layout).alertItemLeft}>
                    <SubnetLogo netuid={alert.netuid} size="md" />
                    <View style={styles(colors, layout).alertItemInfo}>
                        <Text style={styles(colors, layout).alertSubnetName}>SN{alert.netuid}</Text>
                        <View style={styles(colors, layout).alertConditionRow}>
                            <Text style={styles(colors, layout).alertMetricText}>
                                {formatMetricLabel(alert.metric)}
                            </Text>
                            <Icon
                                name={alert.condition === 'above' ? 'price-up' : 'price-down'}
                                role="inline"
                                color={
                                    alert.condition === 'above'
                                        ? colors.status.success
                                        : colors.status.error
                                }
                            />
                            <Text style={styles(colors, layout).alertPriceText}>
                                {formatTargetValue(alert.metric, alert.target_value)}
                            </Text>
                        </View>
                    </View>
                </View>
                <View style={styles(colors, layout).alertItemActions}>
                    {confirmingDeleteId === alert.id ? (
                        <>
                            <TouchableOpacity
                                style={styles(colors, layout).rowActionButton}
                                onPress={() => setConfirmingDeleteId(null)}
                                activeOpacity={0.7}
                                accessibilityRole="button"
                                accessibilityLabel={`Keep alert for SN${alert.netuid}`}
                            >
                                <Icon name="close" role="control" color={colors.text.tertiary} />
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={styles(colors, layout).confirmDeleteButton}
                                onPress={() => handleDeleteAlert(alert.id)}
                                activeOpacity={0.7}
                                accessibilityRole="button"
                                accessibilityLabel={`Confirm deleting the alert for SN${alert.netuid}`}
                            >
                                <Text style={styles(colors, layout).confirmDeleteText}>
                                    Delete?
                                </Text>
                            </TouchableOpacity>
                        </>
                    ) : (
                        <>
                            <TouchableOpacity
                                style={styles(colors, layout).rowActionButton}
                                onPress={() => handleToggleAlert(alert.id, alert.is_enabled)}
                                activeOpacity={0.7}
                                accessibilityRole="switch"
                                accessibilityLabel={`Alert for SN${alert.netuid}`}
                                accessibilityState={{ checked: alert.is_enabled }}
                            >
                                <Icon
                                    name={alert.is_enabled ? 'notifications' : 'alerts-off'}
                                    role="control"
                                    selected={alert.is_enabled}
                                    color={
                                        alert.is_enabled
                                            ? colors.accent.primary
                                            : colors.text.tertiary
                                    }
                                />
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={styles(colors, layout).rowActionButton}
                                onPress={() => setConfirmingDeleteId(alert.id)}
                                activeOpacity={0.7}
                                accessibilityRole="button"
                                accessibilityLabel={`Delete alert for SN${alert.netuid}`}
                            >
                                <Icon name="delete" role="control" color={colors.status.error} />
                            </TouchableOpacity>
                        </>
                    )}
                </View>
            </View>
        );
    };

    const renderAddAlertForm = () => {
        const isPriceMetric = POSITIVE_METRICS.includes(formState.metric);

        return (
            <View style={styles(colors, layout).addAlertForm}>
                {/* Header with subnet info */}
                <View style={styles(colors, layout).formHeader}>
                    <SubnetLogo netuid={formState.netuid} size="sm" />
                    <Text style={styles(colors, layout).formSubnetName}>
                        {formState.subnetName || `SN${formState.netuid}`}
                    </Text>
                </View>

                {/* Metric Selection - 2x2 Grid */}
                <View style={styles(colors, layout).formSection}>
                    <View style={styles(colors, layout).formLabel}>
                        <FieldLabel title="Alert Type" />
                    </View>
                    <View style={styles(colors, layout).metricGrid}>
                        {METRIC_OPTIONS.map(option => {
                            const isActive = formState.metric === option.value;
                            return (
                                <TouchableOpacity
                                    key={option.value}
                                    style={[
                                        styles(colors, layout).metricGridItem,
                                        isActive && styles(colors, layout).metricGridItemActive,
                                    ]}
                                    onPress={() =>
                                        setFormState(prev => ({ ...prev, metric: option.value }))
                                    }
                                    activeOpacity={0.7}
                                >
                                    <Text
                                        style={[
                                            styles(colors, layout).metricGridItemText,
                                            isActive &&
                                                styles(colors, layout).metricGridItemTextActive,
                                        ]}
                                        numberOfLines={1}
                                    >
                                        {option.label}
                                    </Text>
                                </TouchableOpacity>
                            );
                        })}
                    </View>
                </View>

                {/* Condition Selection */}
                <View style={styles(colors, layout).formSection}>
                    <View style={styles(colors, layout).formLabel}>
                        <FieldLabel title="Alert when value goes" />
                    </View>
                    <View style={styles(colors, layout).conditionButtons}>
                        <TouchableOpacity
                            style={[
                                styles(colors, layout).conditionButton,
                                formState.condition === 'above' &&
                                    styles(colors, layout).conditionButtonActive,
                            ]}
                            onPress={() => setFormState(prev => ({ ...prev, condition: 'above' }))}
                            activeOpacity={0.7}
                        >
                            <Icon
                                name="trend-up"
                                role="inline"
                                color={
                                    formState.condition === 'above'
                                        ? colors.background.primary
                                        : colors.text.secondary
                                }
                            />
                            <Text
                                style={[
                                    styles(colors, layout).conditionButtonText,
                                    formState.condition === 'above' &&
                                        styles(colors, layout).conditionButtonTextActive,
                                ]}
                            >
                                Above
                            </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={[
                                styles(colors, layout).conditionButton,
                                formState.condition === 'below' &&
                                    styles(colors, layout).conditionButtonActive,
                            ]}
                            onPress={() => setFormState(prev => ({ ...prev, condition: 'below' }))}
                            activeOpacity={0.7}
                        >
                            <Icon
                                name="trend-down"
                                role="inline"
                                color={
                                    formState.condition === 'below'
                                        ? colors.background.primary
                                        : colors.text.secondary
                                }
                            />
                            <Text
                                style={[
                                    styles(colors, layout).conditionButtonText,
                                    formState.condition === 'below' &&
                                        styles(colors, layout).conditionButtonTextActive,
                                ]}
                            >
                                Below
                            </Text>
                        </TouchableOpacity>
                    </View>
                </View>

                {/* Target Value Input */}
                <View style={styles(colors, layout).formSection}>
                    <View style={styles(colors, layout).formLabel}>
                        <FieldLabel title={`Target Value ${isPriceMetric ? '(τ)' : '(%)'}`} />
                    </View>
                    <View style={styles(colors, layout).inputContainer}>
                        <AppTextInput
                            style={[
                                styles(colors, layout).priceInput,
                                validationError && styles(colors, layout).priceInputError,
                            ]}
                            value={formState.targetValue}
                            {...targetField}
                            onChangeText={text => {
                                // Only allow numbers, dots, and minus signs
                                let filtered = text.replace(/[^0-9.\-]/g, '');

                                // Handle minus signs: only allow a single minus at the beginning
                                const hasMinusAtStart = filtered.startsWith('-');
                                filtered = filtered.replace(/-/g, '');
                                if (hasMinusAtStart) {
                                    filtered = '-' + filtered;
                                }

                                // Only allow one decimal point
                                const parts = filtered.split('.');
                                if (parts.length > 2) {
                                    filtered = parts[0] + '.' + parts.slice(1).join('');
                                }

                                filtered = capInputDecimals(leadZeroBeforePoint(filtered));

                                setFormState(prev => ({ ...prev, targetValue: filtered }));
                            }}
                            onFocus={() => {
                                // Scroll down a bit to ensure input is visible above keyboard
                                setTimeout(() => {
                                    scrollViewRef.current?.scrollTo({
                                        y: scrollOffsetRef.current + 210,
                                        animated: true,
                                    });
                                }, 100);
                            }}
                            keyboardType="numbers-and-punctuation"
                            placeholder={isPriceMetric ? '0.000000' : '0.00'}
                            placeholderTextColor={colors.text.tertiary}
                        />
                        {/* Price difference indicator */}
                        {formState.metric === 'price' &&
                            currentPrice &&
                            !validationError &&
                            formState.targetValue && (
                                <View style={styles(colors, layout).priceDifferenceContainer}>
                                    <Text
                                        style={[
                                            styles(colors, layout).priceDifference,
                                            parseFloat(formState.targetValue) > currentPrice
                                                ? styles(colors, layout).priceDifferencePositive
                                                : styles(colors, layout).priceDifferenceNegative,
                                        ]}
                                    >
                                        {calculatePriceDifference(
                                            formState.targetValue,
                                            currentPrice
                                        )}
                                    </Text>
                                </View>
                            )}
                    </View>
                    {validationError && (
                        <Text style={styles(colors, layout).validationError}>
                            {validationError}
                        </Text>
                    )}
                </View>

                {/* Action Buttons */}
                <View style={styles(colors, layout).formButtons}>
                    <TouchableOpacity
                        style={styles(colors, layout).cancelButton}
                        onPress={() => setIsAddingAlert(false)}
                        disabled={isSaving}
                        activeOpacity={0.7}
                    >
                        <Text style={styles(colors, layout).cancelButtonText}>Cancel</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={[
                            styles(colors, layout).saveButton,
                            (isSaving || validationError) &&
                                styles(colors, layout).saveButtonDisabled,
                        ]}
                        onPress={handleAddAlert}
                        disabled={isSaving || !!validationError}
                        activeOpacity={0.7}
                    >
                        {isSaving ? (
                            <LoadingSpinner size={16} />
                        ) : (
                            <Text
                                style={[
                                    styles(colors, layout).saveButtonText,
                                    isSaving || validationError
                                        ? styles(colors, layout).saveButtonTextDisabled
                                        : null,
                                ]}
                            >
                                Create Alert
                            </Text>
                        )}
                    </TouchableOpacity>
                </View>
            </View>
        );
    };

    const renderPermissionPrompt = () => (
        <View style={styles(colors, layout).permissionPrompt}>
            <Icon name="notifications" role="mark" color={colors.accent.primary} />
            <Text style={styles(colors, layout).permissionTitle}>
                {permissionBlocked ? 'Notifications are off' : 'Enable Notifications'}
            </Text>
            <Text style={styles(colors, layout).permissionText}>
                {permissionBlocked
                    ? 'Turn them on for TAOApp in system settings to receive alerts'
                    : 'Allow notifications to receive price and/or volume alerts'}
            </Text>
            <TouchableOpacity
                testID={permissionBlocked ? 'alerts-open-settings' : 'alerts-enable-notifications'}
                accessibilityRole="button"
                style={styles(colors, layout).enableButton}
                onPress={
                    permissionBlocked ? openNotificationSettings : () => void requestPermission()
                }
            >
                <Text style={styles(colors, layout).enableButtonText}>
                    {permissionBlocked ? 'Open Settings' : 'Enable Notifications'}
                </Text>
            </TouchableOpacity>
        </View>
    );

    return (
        <BottomModal
            visible={visible}
            onClose={handleClose}
            onOpen={handleOpen}
            title="Price Alerts"
            subtitle="Get notified when subnet metrics hit your targets"
            keyboardAvoiding
            scrollViewRef={scrollViewRef}
            scrollOffsetRef={scrollOffsetRef}
        >
            {!alertsOffered && <NetworkUnavailable feature="alerts" />}
            {/* Loading State */}
            {alertsOffered && isLoading && (
                <View style={styles(colors, layout).loadingContainer}>
                    <LoadingSpinner size={24} direction="vertical" />
                </View>
            )}

            {/* Permission/Registration Prompt */}
            {alertsOffered &&
                !isLoading &&
                permissionStatus !== 'granted' &&
                !isAddingAlert &&
                renderPermissionPrompt()}

            {/* Add Alert Form or Button */}
            {alertsOffered && !isLoading && permissionStatus === 'granted' && (
                <>
                    {isAddingAlert ? (
                        renderAddAlertForm()
                    ) : (
                        <TouchableOpacity
                            style={styles(colors, layout).addAlertButton}
                            onPress={() => {
                                // The add form replaces the list's context: disarm first.
                                setConfirmingDeleteId(null);
                                setIsAddingAlert(true);
                            }}
                            accessibilityRole="button"
                            accessibilityLabel={`Add alert for ${focusedSubnetName || `SN${focusedNetuid}`}`}
                        >
                            <Icon name="add" role="control" color={colors.accent.primary} />
                            <Text style={styles(colors, layout).addAlertButtonText}>
                                Add Alert for {focusedSubnetName || `SN${focusedNetuid}`}
                            </Text>
                        </TouchableOpacity>
                    )}

                    {/* Focused Subnet Alerts */}
                    {focusedAlerts.length > 0 && (
                        <View style={styles(colors, layout).alertsSection}>
                            <View style={styles(colors, layout).sectionTitle}>
                                <GroupTitle
                                    title={`${focusedSubnetName || `SN${focusedNetuid}`} Alerts`}
                                />
                            </View>
                            {focusedAlerts.map(renderAlertItem)}
                        </View>
                    )}

                    {/* Other Subnet Alerts */}
                    {otherAlerts.length > 0 && (
                        <View style={styles(colors, layout).alertsSection}>
                            <View style={styles(colors, layout).sectionTitle}>
                                <GroupTitle title="Other Alerts" />
                            </View>
                            {otherAlerts.map(renderAlertItem)}
                        </View>
                    )}

                    {/* Empty State */}
                    {alerts.length === 0 && !isAddingAlert && (
                        <View style={styles(colors, layout).emptyState}>
                            <Icon name="alerts-off" role="mark" color={colors.text.tertiary} />
                            <Text style={styles(colors, layout).emptyStateText}>No alerts yet</Text>
                            <Text style={styles(colors, layout).emptyStateSubtext}>
                                Create your first alert to get notified
                            </Text>
                        </View>
                    )}
                </>
            )}
        </BottomModal>
    );
}

const styles = memoStyles((colors: ColorPalette, layout: ModeLayout) =>
    StyleSheet.create({
        loadingContainer: {
            paddingVertical: spacing.xxl,
            alignItems: 'center',
        },
        permissionPrompt: {
            alignItems: 'center',
            justifyContent: 'center',
            paddingVertical: spacing.xxl,
            gap: spacing.md,
        },
        permissionTitle: {
            ...textStyles(colors).h3,
            color: colors.text.primary,
        },
        permissionText: {
            ...textStyles(colors).body,
            color: colors.text.tertiary,
            textAlign: 'center',
        },
        enableButton: {
            marginTop: spacing.md,
            paddingVertical: spacing.md,
            paddingHorizontal: spacing.xl,
            backgroundColor: colors.accent.primary,
            borderRadius: layout.radius.control,
        },
        enableButtonText: {
            ...textStyles(colors).body,
            color: colors.background.primary,
        },
        addAlertButton: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.sm,
            paddingVertical: spacing.md,
            paddingHorizontal: spacing.lg,
            backgroundColor: colors.background.tertiary,
            borderRadius: layout.radius.control,
            borderWidth: 1,
            borderColor: colors.accent.primary,
            borderStyle: 'dashed',
            marginBottom: spacing.lg,
        },
        addAlertButtonText: {
            ...textStyles(colors).body,
            color: colors.accent.primary,
        },
        alertsSection: {
            marginBottom: spacing.lg,
        },
        sectionTitle: {
            marginBottom: spacing.sm,
        },
        alertItem: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingVertical: spacing.md,
            paddingHorizontal: spacing.sm,
            backgroundColor: colors.background.tertiary,
            borderRadius: layout.radius.control,
            marginBottom: spacing.sm,
        },
        alertItemLeft: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            flex: 1,
        },
        alertItemInfo: {
            flex: 1,
        },
        alertSubnetName: {
            ...textStyles(colors).label,
            color: colors.text.primary,
        },
        alertConditionRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
            marginTop: 2,
        },
        alertMetricText: {
            ...textStyles(colors).label,
            color: colors.text.secondary,
        },
        alertPriceText: {
            ...textStyles(colors).label,
            color: colors.accent.primary,
        },
        alertItemActions: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.md,
        },
        rowActionButton: {
            width: 40,
            height: 40,
            alignItems: 'center',
            justifyContent: 'center',
        },
        confirmDeleteButton: {
            height: 40,
            paddingHorizontal: spacing.sm,
            alignItems: 'center',
            justifyContent: 'center',
        },
        confirmDeleteText: {
            ...textStyles(colors).label,
            fontFamily: typography.fontFamily.semiBold,
            color: colors.status.error,
        },
        emptyState: {
            alignItems: 'center',
            justifyContent: 'center',
            paddingVertical: spacing.xxl,
            gap: spacing.sm,
        },
        emptyStateText: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
        },
        emptyStateSubtext: {
            ...textStyles(colors).caption,
            color: colors.text.tertiary,
            textAlign: 'center',
        },
        addAlertForm: {
            backgroundColor: colors.background.tertiary,
            borderRadius: layout.radius.card,
            padding: spacing.base,
            marginBottom: spacing.lg,
        },
        formHeader: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.sm,
            marginBottom: spacing.base,
            paddingBottom: spacing.md,
            borderBottomWidth: 1,
            borderBottomColor: colors.separator.line,
        },
        formSubnetName: {
            ...textStyles(colors).body,
            color: colors.text.primary,
        },
        formSection: {
            marginBottom: spacing.base,
        },
        formLabel: {
            marginBottom: spacing.sm,
        },
        // 2x2 Grid for metric selection
        metricGrid: {
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            rowGap: spacing.sm,
        },
        metricGridItem: {
            width: '48.5%',
            paddingVertical: spacing.md,
            paddingHorizontal: spacing.sm,
            backgroundColor: colors.background.secondary,
            borderRadius: layout.radius.control,
            borderWidth: 1,
            borderColor: colors.background.tertiary,
            alignItems: 'center',
            justifyContent: 'center',
        },
        metricGridItemActive: {
            backgroundColor: colors.accent.primary,
            borderColor: colors.accent.primary,
        },
        metricGridItemText: {
            ...textStyles(colors).caption,
            color: colors.text.secondary,
            textAlign: 'center',
        },
        metricGridItemTextActive: {
            color: colors.background.primary,
        },
        conditionButtons: {
            flexDirection: 'row',
            gap: spacing.sm,
        },
        conditionButton: {
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.sm,
            paddingVertical: spacing.md,
            paddingHorizontal: spacing.md,
            backgroundColor: colors.background.secondary,
            borderRadius: layout.radius.control,
            borderWidth: 1,
            borderColor: colors.background.tertiary,
        },
        conditionButtonActive: {
            backgroundColor: colors.accent.primary,
            borderColor: colors.accent.primary,
        },
        conditionButtonText: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
        },
        conditionButtonTextActive: {
            color: colors.background.primary,
        },
        inputContainer: {
            position: 'relative',
        },
        priceInput: {
            backgroundColor: colors.background.secondary,
            borderRadius: layout.radius.control,
            borderWidth: 1,
            borderColor: colors.background.tertiary,
            paddingHorizontal: spacing.base,
            ...textStyles(colors).bodyLarge,
            ...inputCentered(typography.fontSize.md),
            color: colors.text.primary,
        },
        priceInputError: {
            borderColor: colors.status.error,
            borderWidth: 1.5,
        },
        validationError: {
            ...textStyles(colors).label,
            color: colors.status.error,
            marginTop: spacing.sm,
        },
        priceDifferenceContainer: {
            marginTop: spacing.xs,
        },
        priceDifference: {
            ...textStyles(colors).caption,
        },
        priceDifferencePositive: {
            color: colors.status.success,
        },
        priceDifferenceNegative: {
            color: colors.status.error,
        },
        formButtons: {
            flexDirection: 'row',
            gap: spacing.sm,
            marginTop: spacing.xs,
        },
        cancelButton: {
            flex: 1,
            paddingVertical: spacing.md,
            alignItems: 'center',
            borderRadius: layout.radius.control,
            backgroundColor: colors.background.secondary,
            borderWidth: 1,
            borderColor: colors.background.tertiary,
        },
        cancelButtonText: {
            ...textStyles(colors).body,
            color: colors.text.secondary,
        },
        saveButton: {
            flex: 1.2,
            paddingVertical: spacing.md,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: layout.radius.control,
            backgroundColor: colors.accent.primary,
        },
        saveButtonDisabled: {
            backgroundColor: colors.background.tertiary,
        },
        saveButtonTextDisabled: {
            color: colors.text.tertiary,
        },
        saveButtonText: {
            ...textStyles(colors).body,
            color: colors.background.primary,
        },
    })
);
