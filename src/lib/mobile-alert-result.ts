export type MobileAlertOperation = 'load' | 'update' | 'delete';

const FAILURE_MESSAGES: Record<MobileAlertOperation, string> = {
    load: 'Could not load alerts. Try again.',
    update: 'Could not update alert. Try again.',
    delete: 'Could not delete alert. Try again.',
};

export function getMobileAlertFailureMessage(
    operation: MobileAlertOperation,
    success: boolean
): string | null {
    return success ? null : FAILURE_MESSAGES[operation];
}
