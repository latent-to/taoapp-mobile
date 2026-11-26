/**
 * Contours from two open line sets, copied once as data so no font draws an icon: Feather 4.29.2
 * (MIT, Cole Bemis — https://feathericons.com) and Tabler Icons 3.24.0 (MIT, Paweł Kuna —
 * https://tabler.io/icons). Both draw on a 24-unit grid with round caps and joins; this module draws
 * them at its own line weight. Edit a contour here, never by hand in a screen.
 */
import type { IconNode } from './nodes';

/** Feather, outline. */
export const FEATHER = {
    'chevron-right': [{ kind: 'path', d: 'M9 18 15 12 9 6' }],
    'chevron-left': [{ kind: 'path', d: 'M15 18 9 12 15 6' }],
    'chevron-down': [{ kind: 'path', d: 'M6 9 12 15 18 9' }],
    'chevron-up': [{ kind: 'path', d: 'M18 15 12 9 6 15' }],
    x: [
        { kind: 'path', d: 'M18 6 6 18' },
        { kind: 'path', d: 'M6 6 18 18' },
    ],
    copy: [
        { kind: 'rect', x: 9, y: 9, width: 13, height: 13, rx: 2 },
        { kind: 'path', d: 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1' },
    ],
    check: [{ kind: 'path', d: 'M20 6 9 17 4 12' }],
    square: [{ kind: 'rect', x: 3, y: 3, width: 18, height: 18, rx: 2 }],
    'check-square': [
        { kind: 'path', d: 'M9 11 12 14 22 4' },
        { kind: 'path', d: 'M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11' },
    ],
    clipboard: [
        {
            kind: 'path',
            d: 'M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2',
        },
        { kind: 'rect', x: 8, y: 2, width: 8, height: 4, rx: 1 },
    ],
    plus: [
        { kind: 'path', d: 'M12 5 12 19' },
        { kind: 'path', d: 'M5 12 19 12' },
    ],
    minus: [{ kind: 'path', d: 'M5 12 19 12' }],
    'trash-2': [
        { kind: 'path', d: 'M3 6 5 6 21 6' },
        {
            kind: 'path',
            d: 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2',
        },
        { kind: 'path', d: 'M10 11 10 17' },
        { kind: 'path', d: 'M14 11 14 17' },
    ],
    delete: [
        { kind: 'path', d: 'M21 4H8l-7 8 7 8h13a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z' },
        { kind: 'path', d: 'M18 9 12 15' },
        { kind: 'path', d: 'M12 9 18 15' },
    ],
    'edit-2': [{ kind: 'path', d: 'M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z' }],
    edit: [
        { kind: 'path', d: 'M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7' },
        { kind: 'path', d: 'M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z' },
    ],
    search: [
        { kind: 'circle', cx: 11, cy: 11, r: 8 },
        { kind: 'path', d: 'M21 21 16.65 16.65' },
    ],
    'external-link': [
        { kind: 'path', d: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6' },
        { kind: 'path', d: 'M15 3 21 3 21 9' },
        { kind: 'path', d: 'M10 14 21 3' },
    ],
    'help-circle': [
        { kind: 'circle', cx: 12, cy: 12, r: 10 },
        { kind: 'path', d: 'M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3' },
        { kind: 'path', d: 'M12 17 12.01 17' },
    ],
    'alert-circle': [
        { kind: 'circle', cx: 12, cy: 12, r: 10 },
        { kind: 'path', d: 'M12 8 12 12' },
        { kind: 'path', d: 'M12 16 12.01 16' },
    ],
    info: [
        { kind: 'circle', cx: 12, cy: 12, r: 10 },
        { kind: 'path', d: 'M12 16 12 12' },
        { kind: 'path', d: 'M12 8 12.01 8' },
    ],
    'check-circle': [
        { kind: 'path', d: 'M22 11.08V12a10 10 0 1 1-5.93-9.14' },
        { kind: 'path', d: 'M22 4 12 14.01 9 11.01' },
    ],
    'x-circle': [
        { kind: 'circle', cx: 12, cy: 12, r: 10 },
        { kind: 'path', d: 'M15 9 9 15' },
        { kind: 'path', d: 'M9 9 15 15' },
    ],
    lock: [
        { kind: 'rect', x: 3, y: 11, width: 18, height: 11, rx: 2 },
        { kind: 'path', d: 'M7 11V7a5 5 0 0 1 10 0v4' },
    ],
    eye: [
        { kind: 'path', d: 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z' },
        { kind: 'circle', cx: 12, cy: 12, r: 3 },
    ],
    'eye-off': [
        {
            kind: 'path',
            d: 'M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24',
        },
        { kind: 'path', d: 'M1 1 23 23' },
    ],
    send: [
        { kind: 'path', d: 'M22 2 11 13' },
        { kind: 'path', d: 'M22 2 15 22 11 13 2 9 22 2z' },
    ],
    download: [
        { kind: 'path', d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' },
        { kind: 'path', d: 'M7 10 12 15 17 10' },
        { kind: 'path', d: 'M12 15 12 3' },
    ],
    upload: [
        { kind: 'path', d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' },
        { kind: 'path', d: 'M17 8 12 3 7 8' },
        { kind: 'path', d: 'M12 3 12 15' },
    ],
    'refresh-cw': [
        { kind: 'path', d: 'M23 4 23 10 17 10' },
        { kind: 'path', d: 'M1 20 1 14 7 14' },
        { kind: 'path', d: 'M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15' },
    ],
    'arrow-up-right': [
        { kind: 'path', d: 'M7 17 17 7' },
        { kind: 'path', d: 'M7 7 17 7 17 17' },
    ],
    'arrow-down-left': [
        { kind: 'path', d: 'M17 7 7 17' },
        { kind: 'path', d: 'M17 17 7 17 7 7' },
    ],
    'arrow-right': [
        { kind: 'path', d: 'M5 12 19 12' },
        { kind: 'path', d: 'M12 5 19 12 12 19' },
    ],
    'arrow-left': [
        { kind: 'path', d: 'M19 12 5 12' },
        { kind: 'path', d: 'M12 19 5 12 12 5' },
    ],
    repeat: [
        { kind: 'path', d: 'M17 1 21 5 17 9' },
        { kind: 'path', d: 'M3 11V9a4 4 0 0 1 4-4h14' },
        { kind: 'path', d: 'M7 23 3 19 7 15' },
        { kind: 'path', d: 'M21 13v2a4 4 0 0 1-4 4H3' },
    ],
    'pie-chart': [
        { kind: 'path', d: 'M21.21 15.89A10 10 0 1 1 8 2.83' },
        { kind: 'path', d: 'M22 12A10 10 0 0 0 12 2v10z' },
    ],
    layers: [
        { kind: 'path', d: 'M12 2 2 7 12 12 22 7 12 2z' },
        { kind: 'path', d: 'M2 17 12 22 22 17' },
        { kind: 'path', d: 'M2 12 12 17 22 12' },
    ],
    package: [
        { kind: 'path', d: 'M16.5 9.4 7.5 4.21' },
        {
            kind: 'path',
            d: 'M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z',
        },
        { kind: 'path', d: 'M3.27 6.96 12 12.01 20.73 6.96' },
        { kind: 'path', d: 'M12 22.08 12 12' },
    ],
    gift: [
        { kind: 'path', d: 'M20 12 20 22 4 22 4 12' },
        { kind: 'rect', x: 2, y: 7, width: 20, height: 5, rx: 0 },
        { kind: 'path', d: 'M12 22 12 7' },
        { kind: 'path', d: 'M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z' },
        { kind: 'path', d: 'M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z' },
    ],
    'bar-chart-2': [
        { kind: 'path', d: 'M18 20 18 10' },
        { kind: 'path', d: 'M12 20 12 4' },
        { kind: 'path', d: 'M6 20 6 14' },
    ],
    'dollar-sign': [
        { kind: 'path', d: 'M12 1 12 23' },
        { kind: 'path', d: 'M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6' },
    ],
    clock: [
        { kind: 'circle', cx: 12, cy: 12, r: 10 },
        { kind: 'path', d: 'M12 6 12 12 16 14' },
    ],
    list: [
        { kind: 'path', d: 'M8 6 21 6' },
        { kind: 'path', d: 'M8 12 21 12' },
        { kind: 'path', d: 'M8 18 21 18' },
        { kind: 'path', d: 'M3 6 3.01 6' },
        { kind: 'path', d: 'M3 12 3.01 12' },
        { kind: 'path', d: 'M3 18 3.01 18' },
    ],
    tool: [
        {
            kind: 'path',
            d: 'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z',
        },
    ],
    settings: [
        { kind: 'circle', cx: 12, cy: 12, r: 3 },
        {
            kind: 'path',
            d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z',
        },
    ],
    circle: [{ kind: 'circle', cx: 12, cy: 12, r: 10 }],
    shield: [{ kind: 'path', d: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z' }],
    sliders: [
        { kind: 'path', d: 'M4 21 4 14' },
        { kind: 'path', d: 'M4 10 4 3' },
        { kind: 'path', d: 'M12 21 12 12' },
        { kind: 'path', d: 'M12 8 12 3' },
        { kind: 'path', d: 'M20 21 20 16' },
        { kind: 'path', d: 'M20 12 20 3' },
        { kind: 'path', d: 'M1 14 7 14' },
        { kind: 'path', d: 'M9 8 15 8' },
        { kind: 'path', d: 'M17 16 23 16' },
    ],
    bell: [
        { kind: 'path', d: 'M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9' },
        { kind: 'path', d: 'M13.73 21a2 2 0 0 1-3.46 0' },
    ],
    'bell-off': [
        { kind: 'path', d: 'M13.73 21a2 2 0 0 1-3.46 0' },
        { kind: 'path', d: 'M18.63 13A17.89 17.89 0 0 1 18 8' },
        { kind: 'path', d: 'M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14' },
        { kind: 'path', d: 'M18 8a6 6 0 0 0-9.33-5' },
        { kind: 'path', d: 'M1 1 23 23' },
    ],
    star: [
        {
            kind: 'path',
            d: 'M12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2z',
        },
    ],
    home: [
        { kind: 'path', d: 'M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' },
        { kind: 'path', d: 'M9 22 9 12 15 12 15 22' },
    ],
    zap: [{ kind: 'path', d: 'M13 2 3 14 12 14 11 22 21 10 12 10 13 2z' }],
    sun: [
        { kind: 'circle', cx: 12, cy: 12, r: 5 },
        { kind: 'path', d: 'M12 1 12 3' },
        { kind: 'path', d: 'M12 21 12 23' },
        { kind: 'path', d: 'M4.22 4.22 5.64 5.64' },
        { kind: 'path', d: 'M18.36 18.36 19.78 19.78' },
        { kind: 'path', d: 'M1 12 3 12' },
        { kind: 'path', d: 'M21 12 23 12' },
        { kind: 'path', d: 'M4.22 19.78 5.64 18.36' },
        { kind: 'path', d: 'M18.36 5.64 19.78 4.22' },
    ],
    moon: [{ kind: 'path', d: 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z' }],
    server: [
        { kind: 'rect', x: 2, y: 2, width: 20, height: 8, rx: 2 },
        { kind: 'rect', x: 2, y: 14, width: 20, height: 8, rx: 2 },
        { kind: 'path', d: 'M6 6 6.01 6' },
        { kind: 'path', d: 'M6 18 6.01 18' },
    ],
    smartphone: [
        { kind: 'rect', x: 5, y: 2, width: 14, height: 20, rx: 2 },
        { kind: 'path', d: 'M12 18 12.01 18' },
    ],
    'file-text': [
        { kind: 'path', d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' },
        { kind: 'path', d: 'M14 2 14 8 20 8' },
        { kind: 'path', d: 'M16 13 8 13' },
        { kind: 'path', d: 'M16 17 8 17' },
        { kind: 'path', d: 'M10 9 9 9 8 9' },
    ],
    globe: [
        { kind: 'circle', cx: 12, cy: 12, r: 10 },
        { kind: 'path', d: 'M2 12 22 12' },
        {
            kind: 'path',
            d: 'M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z',
        },
    ],
    grid: [
        { kind: 'rect', x: 3, y: 3, width: 7, height: 7, rx: 0 },
        { kind: 'rect', x: 14, y: 3, width: 7, height: 7, rx: 0 },
        { kind: 'rect', x: 14, y: 14, width: 7, height: 7, rx: 0 },
        { kind: 'rect', x: 3, y: 14, width: 7, height: 7, rx: 0 },
    ],
    slash: [
        { kind: 'circle', cx: 12, cy: 12, r: 10 },
        { kind: 'path', d: 'M4.93 4.93 19.07 19.07' },
    ],
    columns: [
        {
            kind: 'path',
            d: 'M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7m0-18H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h7m0-18v18',
        },
    ],
    'message-circle': [
        {
            kind: 'path',
            d: 'M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z',
        },
    ],
    'log-in': [
        { kind: 'path', d: 'M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4' },
        { kind: 'path', d: 'M10 17 15 12 10 7' },
        { kind: 'path', d: 'M15 12 3 12' },
    ],
    'log-out': [
        { kind: 'path', d: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4' },
        { kind: 'path', d: 'M16 17 21 12 16 7' },
        { kind: 'path', d: 'M21 12 9 12' },
    ],
    smile: [
        { kind: 'circle', cx: 12, cy: 12, r: 10 },
        { kind: 'path', d: 'M8 14s1.5 2 4 2 4-2 4-2' },
        { kind: 'path', d: 'M9 9 9.01 9' },
        { kind: 'path', d: 'M15 9 15.01 9' },
    ],
    'more-vertical': [
        { kind: 'circle', cx: 12, cy: 12, r: 1 },
        { kind: 'circle', cx: 12, cy: 5, r: 1 },
        { kind: 'circle', cx: 12, cy: 19, r: 1 },
    ],
    'arrow-up': [
        { kind: 'path', d: 'M12 19 12 5' },
        { kind: 'path', d: 'M5 12 12 5 19 12' },
    ],
    'arrow-down': [
        { kind: 'path', d: 'M12 5 12 19' },
        { kind: 'path', d: 'M19 12 12 19 5 12' },
    ],
    'trending-up': [
        { kind: 'path', d: 'M23 6 13.5 15.5 8.5 10.5 1 18' },
        { kind: 'path', d: 'M17 6 23 6 23 12' },
    ],
    'trending-down': [
        { kind: 'path', d: 'M23 18 13.5 8.5 8.5 13.5 1 6' },
        { kind: 'path', d: 'M17 18 23 18 23 12' },
    ],
} satisfies Record<string, readonly IconNode[]>;

/** Tabler, outline. */
export const TABLER = {
    'bluetooth-off': [
        { kind: 'path', d: 'M3 3l18 18' },
        {
            kind: 'path',
            d: 'M16.438 16.45l-4.438 3.55v-8m0 -4v-4l5 4l-2.776 2.22m-2.222 1.779l-5 4',
        },
    ],
    messages: [
        { kind: 'path', d: 'M21 14l-3 -3h-7a1 1 0 0 1 -1 -1v-6a1 1 0 0 1 1 -1h9a1 1 0 0 1 1 1v10' },
        { kind: 'path', d: 'M14 15v2a1 1 0 0 1 -1 1h-7l-3 3v-10a1 1 0 0 1 1 -1h2' },
    ],
    code: [
        { kind: 'path', d: 'M7 8l-4 4l4 4' },
        { kind: 'path', d: 'M17 8l4 4l-4 4' },
        { kind: 'path', d: 'M14 4l-4 16' },
    ],
    pin: [
        { kind: 'path', d: 'M15 4.5l-4 4l-4 1.5l-1.5 1.5l7 7l1.5 -1.5l1.5 -4l4 -4' },
        { kind: 'path', d: 'M9 15l-4.5 4.5' },
        { kind: 'path', d: 'M14.5 4l5.5 5.5' },
    ],
    'face-id': [
        { kind: 'path', d: 'M4 8v-2a2 2 0 0 1 2 -2h2' },
        { kind: 'path', d: 'M4 16v2a2 2 0 0 0 2 2h2' },
        { kind: 'path', d: 'M16 4h2a2 2 0 0 1 2 2v2' },
        { kind: 'path', d: 'M16 20h2a2 2 0 0 0 2 -2v-2' },
        { kind: 'path', d: 'M9 10l.01 0' },
        { kind: 'path', d: 'M15 10l.01 0' },
        { kind: 'path', d: 'M9.5 15a3.5 3.5 0 0 0 5 0' },
    ],
    selector: [
        { kind: 'path', d: 'M8 9l4 -4l4 4' },
        { kind: 'path', d: 'M16 15l-4 4l-4 -4' },
    ],
    settings: [
        {
            kind: 'path',
            d: 'M10.325 4.317c.426 -1.756 2.924 -1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543 -.94 3.31 .826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756 .426 1.756 2.924 0 3.35a1.724 1.724 0 0 0 -1.066 2.573c.94 1.543 -.826 3.31 -2.37 2.37a1.724 1.724 0 0 0 -2.572 1.065c-.426 1.756 -2.924 1.756 -3.35 0a1.724 1.724 0 0 0 -2.573 -1.066c-1.543 .94 -3.31 -.826 -2.37 -2.37a1.724 1.724 0 0 0 -1.065 -2.572c-1.756 -.426 -1.756 -2.924 0 -3.35a1.724 1.724 0 0 0 1.066 -2.573c-.94 -1.543 .826 -3.31 2.37 -2.37c1 .608 2.296 .07 2.572 -1.065z',
        },
        { kind: 'path', d: 'M9 12a3 3 0 1 0 6 0a3 3 0 0 0 -6 0' },
    ],
    'brand-discord': [
        { kind: 'path', d: 'M8 12a1 1 0 1 0 2 0a1 1 0 0 0 -2 0' },
        { kind: 'path', d: 'M14 12a1 1 0 1 0 2 0a1 1 0 0 0 -2 0' },
        {
            kind: 'path',
            d: 'M15.5 17c0 1 1.5 3 2 3c1.5 0 2.833 -1.667 3.5 -3c.667 -1.667 .5 -5.833 -1.5 -11.5c-1.457 -1.015 -3 -1.34 -4.5 -1.5l-.972 1.923a11.913 11.913 0 0 0 -4.053 0l-.975 -1.923c-1.5 .16 -3.043 .485 -4.5 1.5c-2 5.667 -2.167 9.833 -1.5 11.5c.667 1.333 2 3 3.5 3c.5 0 2 -2 2 -3',
        },
        { kind: 'path', d: 'M7 16.5c3.5 1 6.5 1 10 0' },
    ],
    'brand-x': [
        { kind: 'path', d: 'M4 4l11.733 16h4.267l-11.733 -16z' },
        { kind: 'path', d: 'M4 20l6.768 -6.768m2.46 -2.46l6.772 -6.772' },
    ],
    'brand-github': [
        {
            kind: 'path',
            d: 'M9 19c-4.3 1.4 -4.3 -2.5 -6 -3m12 5v-3.5c0 -1 .1 -1.4 -.5 -2c2.8 -.3 5.5 -1.4 5.5 -6a4.6 4.6 0 0 0 -1.3 -3.2a4.2 4.2 0 0 0 -.1 -3.2s-1.1 -.3 -3.5 1.3a12.3 12.3 0 0 0 -6.2 0c-2.4 -1.6 -3.5 -1.3 -3.5 -1.3a4.2 4.2 0 0 0 -.1 3.2a4.6 4.6 0 0 0 -1.3 3.2c0 4.6 2.7 5.7 5.5 6c-.6 .6 -.6 1.2 -.5 2v3.5',
        },
    ],
    'brand-linkedin': [
        { kind: 'path', d: 'M8 11v5' },
        { kind: 'path', d: 'M8 8v.01' },
        { kind: 'path', d: 'M12 16v-5' },
        { kind: 'path', d: 'M16 16v-3a2 2 0 1 0 -4 0' },
        {
            kind: 'path',
            d: 'M3 7a4 4 0 0 1 4 -4h10a4 4 0 0 1 4 4v10a4 4 0 0 1 -4 4h-10a4 4 0 0 1 -4 -4z',
        },
    ],
} satisfies Record<string, readonly IconNode[]>;

/** Tabler, filled: the selected states and the sort carets. */
export const TABLER_FILLED = {
    'caret-down': [
        {
            kind: 'path',
            d: 'M18 9c.852 0 1.297 .986 .783 1.623l-.076 .084l-6 6a1 1 0 0 1 -1.32 .083l-.094 -.083l-6 -6l-.083 -.094l-.054 -.077l-.054 -.096l-.017 -.036l-.027 -.067l-.032 -.108l-.01 -.053l-.01 -.06l-.004 -.057v-.118l.005 -.058l.009 -.06l.01 -.052l.032 -.108l.027 -.067l.07 -.132l.065 -.09l.073 -.081l.094 -.083l.077 -.054l.096 -.054l.036 -.017l.067 -.027l.108 -.032l.053 -.01l.06 -.01l.057 -.004l12.059 -.002z',
            paint: 'solid',
        },
    ],
    'caret-up': [
        {
            kind: 'path',
            d: 'M11.293 7.293a1 1 0 0 1 1.32 -.083l.094 .083l6 6l.083 .094l.054 .077l.054 .096l.017 .036l.027 .067l.032 .108l.01 .053l.01 .06l.004 .057l.002 .059l-.002 .059l-.005 .058l-.009 .06l-.01 .052l-.032 .108l-.027 .067l-.07 .132l-.065 .09l-.073 .081l-.094 .083l-.077 .054l-.096 .054l-.036 .017l-.067 .027l-.108 .032l-.053 .01l-.06 .01l-.057 .004l-.059 .002h-12c-.852 0 -1.297 -.986 -.783 -1.623l.076 -.084l6 -6z',
            paint: 'solid',
        },
    ],
    star: [
        {
            kind: 'path',
            d: 'M8.243 7.34l-6.38 .925l-.113 .023a1 1 0 0 0 -.44 1.684l4.622 4.499l-1.09 6.355l-.013 .11a1 1 0 0 0 1.464 .944l5.706 -3l5.693 3l.1 .046a1 1 0 0 0 1.352 -1.1l-1.091 -6.355l4.624 -4.5l.078 -.085a1 1 0 0 0 -.633 -1.62l-6.38 -.926l-2.852 -5.78a1 1 0 0 0 -1.794 0l-2.853 5.78z',
            paint: 'solid',
        },
    ],
    bell: [
        {
            kind: 'path',
            d: 'M14.235 19c.865 0 1.322 1.024 .745 1.668a3.992 3.992 0 0 1 -2.98 1.332a3.992 3.992 0 0 1 -2.98 -1.332c-.552 -.616 -.158 -1.579 .634 -1.661l.11 -.006h4.471z',
            paint: 'solid',
        },
        {
            kind: 'path',
            d: 'M12 2c1.358 0 2.506 .903 2.875 2.141l.046 .171l.008 .043a8.013 8.013 0 0 1 4.024 6.069l.028 .287l.019 .289v2.931l.021 .136a3 3 0 0 0 1.143 1.847l.167 .117l.162 .099c.86 .487 .56 1.766 -.377 1.864l-.116 .006h-16c-1.028 0 -1.387 -1.364 -.493 -1.87a3 3 0 0 0 1.472 -2.063l.021 -.143l.001 -2.97a8 8 0 0 1 3.821 -6.454l.248 -.146l.01 -.043a3.003 3.003 0 0 1 2.562 -2.29l.182 -.017l.176 -.004z',
            paint: 'solid',
        },
    ],
    clock: [
        {
            kind: 'path',
            d: 'M17 3.34a10 10 0 1 1 -14.995 8.984l-.005 -.324l.005 -.324a10 10 0 0 1 14.995 -8.336zm-5 2.66a1 1 0 0 0 -.993 .883l-.007 .117v5l.009 .131a1 1 0 0 0 .197 .477l.087 .1l3 3l.094 .082a1 1 0 0 0 1.226 0l.094 -.083l.083 -.094a1 1 0 0 0 0 -1.226l-.083 -.094l-2.707 -2.708v-4.585l-.007 -.117a1 1 0 0 0 -.993 -.883z',
            paint: 'solid',
        },
    ],
    contrast: [
        {
            kind: 'path',
            d: 'M17 3.34a10 10 0 1 1 -15 8.66l.005 -.324a10 10 0 0 1 14.995 -8.336m-9 1.732a8 8 0 0 0 4.001 14.928l-.001 -16a8 8 0 0 0 -4 1.072',
            paint: 'solid',
        },
    ],
} satisfies Record<string, readonly IconNode[]>;
