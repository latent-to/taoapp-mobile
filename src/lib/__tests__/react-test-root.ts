/**
 * A real React renderer for tests that need what the hook harness cannot give: several
 * components at once, contexts, layout effects and the moment React paints.
 *
 * Host components are plain strings ('View', 'TextInput'…) kept as nodes with their props, so a
 * test reads the tree as the native side would receive it. The scheduler is React's own mock:
 * the test file must mock the reconciler's copy before requiring this —
 *
 *   jest.mock('react-reconciler/node_modules/scheduler', () =>
 *       require('react-reconciler/node_modules/scheduler/unstable_mock'));
 *
 * — so `flushUntilPaint` stops exactly where React hands a commit over to be drawn.
 */
import React from 'react';

export interface TestNode {
    type: string;
    props: Record<string, any>;
    children: TestNode[];
    text?: string;
    parent?: TestNode;
}

const Reconciler = require('react-reconciler');
const { DefaultEventPriority } = require('react-reconciler/constants');
const Scheduler = require('react-reconciler/node_modules/scheduler');

let updatePriority = 0;
const attach = (parent: TestNode, child: TestNode, before?: TestNode) => {
    child.parent = parent;
    const at = before ? parent.children.indexOf(before) : -1;
    if (at < 0) parent.children.push(child);
    else parent.children.splice(at, 0, child);
};
const detach = (parent: TestNode, child: TestNode) => {
    parent.children.splice(parent.children.indexOf(child), 1);
};
const renderer = Reconciler({
    supportsMutation: true,
    isPrimaryRenderer: false,
    createInstance: (type: string, props: Record<string, any>): TestNode => ({
        type,
        props,
        children: [],
    }),
    createTextInstance: (text: string): TestNode => ({
        type: '#text',
        props: {},
        children: [],
        text,
    }),
    appendInitialChild: attach,
    appendChild: attach,
    appendChildToContainer: attach,
    insertBefore: attach,
    insertInContainerBefore: attach,
    removeChild: detach,
    removeChildFromContainer: detach,
    commitUpdate: (node: TestNode, _type: string, _old: unknown, next: Record<string, any>) => {
        node.props = next;
    },
    commitTextUpdate: (node: TestNode, _old: string, next: string) => {
        node.text = next;
    },
    finalizeInitialChildren: () => false,
    shouldSetTextContent: () => false,
    getRootHostContext: () => ({}),
    getChildHostContext: (context: unknown) => context,
    getPublicInstance: (node: TestNode) => node,
    prepareForCommit: () => null,
    resetAfterCommit: () => undefined,
    clearContainer: (container: TestNode) => {
        container.children.length = 0;
    },
    detachDeletedInstance: () => undefined,
    scheduleTimeout: setTimeout,
    cancelTimeout: clearTimeout,
    noTimeout: -1,
    supportsMicrotasks: true,
    scheduleMicrotask: queueMicrotask,
    getCurrentEventPriority: () => DefaultEventPriority,
    setCurrentUpdatePriority: (priority: number) => {
        updatePriority = priority;
    },
    getCurrentUpdatePriority: () => updatePriority,
    resolveUpdatePriority: () => updatePriority || DefaultEventPriority,
    shouldAttemptEagerTransition: () => false,
    trackSchedulerEvent: () => undefined,
    resolveEventType: () => null,
    resolveEventTimeStamp: () => -1.1,
    requestPostPaintCallback: () => undefined,
    maySuspendCommit: () => false,
    preloadInstance: () => true,
    startSuspendingCommit: () => undefined,
    suspendInstance: () => undefined,
    waitForCommitToBeReady: () => null,
    NotPendingTransition: null,
    HostTransitionContext: React.createContext(null),
    resetFormInstance: () => undefined,
    hideInstance: () => undefined,
    unhideInstance: () => undefined,
    hideTextInstance: () => undefined,
    unhideTextInstance: () => undefined,
    resetTextContent: () => undefined,
    commitMount: () => undefined,
    getInstanceFromNode: () => null,
    beforeActiveInstanceBlur: () => undefined,
    afterActiveInstanceBlur: () => undefined,
    prepareScopeUpdate: () => undefined,
    getInstanceFromScope: () => null,
});

const ConcurrentRoot = 1;

export function createTestRoot() {
    const container: TestNode = { type: 'root', props: {}, children: [] };
    const root = renderer.createContainer(
        container,
        ConcurrentRoot,
        null,
        false,
        null,
        '',
        console.error,
        console.error,
        console.error,
        () => undefined,
        null
    );
    const all = (node: TestNode = container): TestNode[] => [
        node,
        ...node.children.flatMap(child => all(child)),
    ];
    return {
        container,
        all,
        find: (test: (node: TestNode) => boolean) => all().find(test),
        /** Renders and runs everything that follows: effects, the updates they make. */
        render(element: React.ReactElement) {
            renderer.updateContainerSync(element, root, null, null);
            renderer.flushSyncWork();
            Scheduler.unstable_flushAll();
        },
        /** Runs every scheduled update to the end. */
        async settle() {
            await Promise.resolve();
            Scheduler.unstable_flushAll();
        },
        /** Lets React schedule what was asked, then runs it up to the next paint only. */
        async flushUntilPaint() {
            await Promise.resolve();
            Scheduler.unstable_flushUntilNextPaint();
        },
        unmount() {
            renderer.updateContainerSync(null, root, null, null);
            renderer.flushSyncWork();
            Scheduler.unstable_flushAll();
        },
    };
}

/** Whether `node` lies inside `ancestor`. */
export function isInside(node: TestNode, ancestor: TestNode): boolean {
    for (let at = node.parent; at; at = at.parent) if (at === ancestor) return true;
    return false;
}
