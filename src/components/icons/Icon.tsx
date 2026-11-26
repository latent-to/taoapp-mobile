/**
 * Draws an icon from `src/icons` with react-native-svg. A place names the icon by meaning and,
 * when it is not the usual one, its role and tone; the size, the one line weight and the colour
 * come from here and the theme, never from the place. The icon is decoration: the control around
 * it carries the name a screen reader says.
 */
import React, { useId } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import Svg, { Circle, Defs, G, Mask, Path, Rect } from 'react-native-svg';
import {
    ICONS,
    iconDashUnits,
    iconStrokeUnits,
    type IconGlyph,
    type IconName,
    type IconNode,
} from '@/src/icons';
import { iconSizes, useTheme, type ColorPalette, type IconRole } from '@/src/theme';

/** The ink of an icon, by what it says; quiet unless the place says otherwise. */
export type IconTone =
    'quiet' | 'secondary' | 'primary' | 'accent' | 'onAccent' | 'success' | 'warning' | 'danger';

function toneColor(colors: ColorPalette, tone: IconTone): string {
    switch (tone) {
        case 'quiet':
            return colors.text.tertiary;
        case 'secondary':
            return colors.text.secondary;
        case 'primary':
            return colors.text.primary;
        case 'accent':
            return colors.accent.primary;
        case 'onAccent':
            return colors.accent.on;
        case 'success':
            return colors.status.success;
        case 'warning':
            return colors.status.warning;
        case 'danger':
            return colors.status.error;
    }
}

export interface IconProps {
    name: IconName;
    role?: IconRole;
    tone?: IconTone;
    /** Draws the icon's selected state, where it has one (a tab, a header toggle). */
    selected?: boolean;
    /**
     * A theme colour the host has already worked out (a badge's ink, a state's colour); it wins
     * over `tone`. Never a literal.
     */
    color?: string;
    /** Placement only: a margin, an offset, an opacity. */
    style?: StyleProp<ViewStyle>;
    testID?: string;
}

/** What drawing one icon needs to know as it walks its nodes. */
interface Draw {
    size: number;
    color: string;
    /** Prefix for the icon's mask ids, unique on the screen. */
    id: string;
    masks: React.ReactElement[];
}

/** A shape's own paint; a line inherits the icon's stroke. */
function paintProps(node: IconNode, draw: Draw, scale: number) {
    if (node.kind === 'group' || node.kind === 'cut') return {};
    switch (node.paint) {
        case 'solid':
            return { fill: draw.color, stroke: 'none' };
        case 'filled':
            return { fill: draw.color };
        case 'dashed':
            return { strokeDasharray: [...iconDashUnits(draw.size, scale)] };
        default:
            return {};
    }
}

function shape(node: IconNode, key: string, extra: object): React.ReactElement | null {
    switch (node.kind) {
        case 'path':
            return <Path key={key} d={node.d} {...extra} />;
        case 'circle':
            return <Circle key={key} cx={node.cx} cy={node.cy} r={node.r} {...extra} />;
        case 'rect':
            return (
                <Rect
                    key={key}
                    x={node.x}
                    y={node.y}
                    width={node.width}
                    height={node.height}
                    rx={node.rx}
                    {...extra}
                />
            );
        default:
            return null;
    }
}

/**
 * The nodes of a cut-out, black on the mask with a gap of air around them: a line cuts its line,
 * a shape painted as an area cuts its area too.
 */
function holes(nodes: readonly IconNode[], key: string): React.ReactElement[] {
    return nodes.map((node, i) => {
        const k = `${key}.${i}`;
        if (node.kind === 'group') {
            return (
                <G key={k} transform={`translate(${node.x} ${node.y}) scale(${node.scale})`}>
                    {holes(node.children, k)}
                </G>
            );
        }
        if (node.kind === 'cut') return <G key={k}>{holes(node.children, k)}</G>;
        const area = node.paint === 'solid' || node.paint === 'filled';
        return shape(node, k, { fill: area ? '#000' : 'none' }) as React.ReactElement;
    });
}

function nodesOf(
    nodes: readonly IconNode[],
    draw: Draw,
    scale: number,
    key: string
): React.ReactElement[] {
    return nodes.map((node, i) => {
        const k = `${key}.${i}`;
        if (node.kind === 'group') {
            const inner = scale * node.scale;
            return (
                <G
                    key={k}
                    transform={`translate(${node.x} ${node.y}) scale(${node.scale})`}
                    strokeWidth={iconStrokeUnits(draw.size) / inner}
                >
                    {nodesOf(node.children, draw, inner, k)}
                </G>
            );
        }
        if (node.kind === 'cut') {
            const maskId = `${draw.id}m${draw.masks.length}`;
            draw.masks.push(
                <Mask
                    key={maskId}
                    id={maskId}
                    maskUnits="userSpaceOnUse"
                    x={-2}
                    y={-2}
                    width={28}
                    height={28}
                >
                    <Rect x={-2} y={-2} width={28} height={28} fill="#fff" stroke="none" />
                    <G
                        stroke="#000"
                        strokeWidth={
                            node.gap === 'line' ? iconStrokeUnits(draw.size) / scale : node.gap
                        }
                    >
                        {holes(node.hole, k)}
                    </G>
                </Mask>
            );
            return (
                <G key={k} mask={`url(#${maskId})`}>
                    {nodesOf(node.children, draw, scale, k)}
                </G>
            );
        }
        return shape(node, k, paintProps(node, draw, scale)) as React.ReactElement;
    });
}

/**
 * The key a drawing's shapes hang from: its name and whether it is the selected drawing. Another
 * drawing in the same place is built anew, never patched — react-native-svg paints a shape whose
 * fill was taken away black (`extractFill`), so a star unfilled in place turned black.
 */
export function drawingKey(name: IconName, selectedDrawing: boolean): string {
    return selectedDrawing ? `${name}+` : name;
}

export const Icon = React.memo(function Icon({
    name,
    role = 'control',
    tone = 'quiet',
    selected = false,
    color,
    style,
    testID,
}: IconProps) {
    const { colors } = useTheme();
    const id = useId().replace(/[^A-Za-z0-9]/g, '');
    const size = iconSizes[role];
    const glyph: IconGlyph = ICONS[name];
    const nodes = (selected && glyph.selected) || glyph.nodes;
    const selectedDrawing = nodes !== glyph.nodes;
    const draw: Draw = { size, color: color ?? toneColor(colors, tone), id: `i${id}`, masks: [] };
    const body = nodesOf(nodes, draw, 1, drawingKey(name, selectedDrawing));
    return (
        <Svg
            testID={testID}
            style={style}
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke={draw.color}
            strokeWidth={iconStrokeUnits(size)}
            strokeLinecap="round"
            strokeLinejoin="round"
            // Decoration for VoiceOver; an icon a test finds by its id stays in the tree the
            // UI test reads (its control still carries the spoken name).
            accessibilityElementsHidden={testID === undefined}
            importantForAccessibility={testID === undefined ? 'no-hide-descendants' : 'no'}
        >
            {draw.masks.length > 0 && <Defs>{draw.masks}</Defs>}
            {body}
        </Svg>
    );
});
