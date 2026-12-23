import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import mermaid from 'mermaid';
import { THEMES, type ThemeKey } from '../lib/graph';

interface Props {
    code: string;
    idMap: Record<string, string>;
    fitKey: string;
    theme: ThemeKey;
    fontSize: number;
    nodeSpacing: number;
    rankSpacing: number;
    immersive: boolean;
    onToggleImmersive: () => void;
    onNodeClick: (originalId: string) => void;
    onToast: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

const EDGE_LEGEND: Array<{ key: string; label: string; dash: string; width: number; color: (t: any) => string }> = [
    { key: 'import', label: 'imports', dash: '', width: 2.2, color: t => t.line },
    { key: 'dependency', label: 'depends on', dash: '6 4', width: 1.7, color: t => t.ext[1] },
    { key: 'defines', label: 'defines', dash: '2 4', width: 1.2, color: t => t.fn[1] },
    { key: 'contains', label: 'contains', dash: '3 3', width: 1.2, color: t => t.sym[1] },
    { key: 'calls', label: 'calls (static approx)', dash: '1 3', width: 1.4, color: t => t.file[1] },
    { key: 'exposes', label: 'exposes route', dash: '10 4', width: 1.8, color: t => t.route[1] },
];

export default function DiagramCanvas({
    code, idMap, fitKey, theme, fontSize, nodeSpacing, rankSpacing,
    immersive, onToggleImmersive, onNodeClick, onToast,
}: Props) {
    const canvasRef = useRef<HTMLDivElement>(null);
    const innerRef = useRef<HTMLDivElement>(null);
    const [rendered, setRendered] = useState<{ markup: string; key: string } | null>(null);
    const [renderError, setRenderError] = useState('');
    const svg = rendered?.markup ?? '';
    const [transform, setTransform] = useState({ x: 40, y: 40, scale: 1 });
    const drag = useRef({ active: false, moved: 0, px: 0, py: 0 });
    const pointers = useRef<Map<number, { x: number; y: number }>>(new Map());
    const pinch = useRef<{ dist: number; midX: number; midY: number } | null>(null);
    const renderQueue = useRef<Promise<void>>(Promise.resolve());
    const lastFitKey = useRef<string | null>(null);
    const configKey = `${theme}|${fontSize}|${nodeSpacing}|${rankSpacing}`;

    useEffect(() => {
        let cancelled = false;
        renderQueue.current = renderQueue.current.then(async () => {
            if (cancelled || !code) return;
            const t = THEMES[theme];
            mermaid.initialize({
                startOnLoad: false,
                securityLevel: 'strict',
                theme: 'base',
                fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
                themeVariables: {
                    background: t.bg,
                    primaryColor: t.file[0],
                    primaryTextColor: '#e6edf7',
                    primaryBorderColor: t.file[1],
                    lineColor: t.line,
                    fontSize: `${fontSize}px`,
                    clusterBkg: 'rgba(255,255,255,0.03)',
                    clusterBorder: 'rgba(148,163,184,0.25)',
                    edgeLabelBackground: t.bg,
                },
                flowchart: { useMaxWidth: false, htmlLabels: false, curve: 'basis', nodeSpacing, rankSpacing },
            });
            try {
                const { svg: output } = await mermaid.render(`cs-${Date.now()}`, code);
                if (!cancelled) { setRendered({ markup: output, key: fitKey }); setRenderError(''); }
            } catch (error: any) {
                if (!cancelled) setRenderError(error?.message || 'Diagram render failed');
            }
        });
        return () => { cancelled = true; };
    }, [code, configKey, fitKey, theme, fontSize, nodeSpacing, rankSpacing]);

    const fit = useCallback(() => {
        const canvas = canvasRef.current;
        const svgEl = innerRef.current?.querySelector('svg');
        if (!canvas || !svgEl) return;
        const viewBox = (svgEl as SVGSVGElement).viewBox?.baseVal;
        const width = viewBox?.width || svgEl.getBoundingClientRect().width || 800;
        const height = viewBox?.height || svgEl.getBoundingClientRect().height || 600;
        const cw = canvas.clientWidth, ch = canvas.clientHeight;
        const scale = Math.max(0.12, Math.min((cw - 48) / width, (ch - 48) / height, 2.4));
        setTransform({ x: (cw - width * scale) / 2, y: (ch - height * scale) / 2, scale });
    }, []);

    // Fit automatically only when the rendered graph/focus/layout changes, not on
    // every same-view streaming update, so pan/zoom is not snapped back.
    useLayoutEffect(() => {
        if (!rendered) return;
        if (lastFitKey.current === rendered.key) return;
        lastFitKey.current = rendered.key;
        fit();
    }, [rendered, fit]);

    useEffect(() => {
        const element = canvasRef.current;
        if (!element) return;
        let frame = 0;
        const observer = new ResizeObserver(() => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(fit);
        });
        observer.observe(element);
        return () => { observer.disconnect(); cancelAnimationFrame(frame); };
    }, [fit]);

    useEffect(() => {
        const element = canvasRef.current;
        if (!element) return;
        const onWheel = (event: WheelEvent) => {
            event.preventDefault();
            const rect = element.getBoundingClientRect();
            const mx = event.clientX - rect.left, my = event.clientY - rect.top;
            setTransform(current => {
                const nextScale = Math.max(0.12, Math.min(5, current.scale * Math.exp(-event.deltaY * 0.0012)));
                return {
                    scale: nextScale,
                    x: mx - (mx - current.x) * (nextScale / current.scale),
                    y: my - (my - current.y) * (nextScale / current.scale),
                };
            });
        };
        element.addEventListener('wheel', onWheel, { passive: false });
        return () => element.removeEventListener('wheel', onWheel);
    }, []);

    useEffect(() => {
        const root = innerRef.current;
        if (!root || !svg) return;
        const reverse: Record<string, string> = {};
        Object.entries(idMap).forEach(([original, short]) => { reverse[short] = original; });
        const handler = (event: Event) => {
            if (drag.current.moved > 5) return;
            const group = (event.target as Element).closest('g.node');
            if (!group) return;
            // Mermaid prefixes node ids with the render id (e.g. cs-<ts>-flowchart-n0-0).
            const match = (group.getAttribute('id') || '').match(/flowchart-(n\d+)-\d+$/);
            if (match && reverse[match[1]]) onNodeClick(reverse[match[1]]);
        };
        root.addEventListener('click', handler);
        return () => root.removeEventListener('click', handler);
    }, [svg, idMap, onNodeClick]);

    const onPointerDown = (event: React.PointerEvent) => {
        const target = event.currentTarget as Element;
        pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pointers.current.size === 1) {
            // Do not capture the pointer yet: capturing on pointerdown retargets
            // the following `click` to the canvas, which breaks clicking nodes.
            drag.current = { active: true, moved: 0, px: event.clientX, py: event.clientY };
            pinch.current = null;
        } else if (pointers.current.size === 2) {
            drag.current.active = false;
            const [a, b] = [...pointers.current.values()];
            const rect = target.getBoundingClientRect();
            pinch.current = {
                dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
                midX: (a.x + b.x) / 2 - rect.left,
                midY: (a.y + b.y) / 2 - rect.top,
            };
            for (const id of pointers.current.keys()) {
                if (!target.hasPointerCapture(id)) target.setPointerCapture(id);
            }
        }
    };
    const onPointerMove = (event: React.PointerEvent) => {
        if (!pointers.current.has(event.pointerId)) return;
        pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        const target = event.currentTarget as Element;
        // Two-finger pinch: zoom around the midpoint and pan with its movement.
        if (pointers.current.size >= 2 && pinch.current) {
            const [a, b] = [...pointers.current.values()];
            const rect = target.getBoundingClientRect();
            const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
            const midX = (a.x + b.x) / 2 - rect.left;
            const midY = (a.y + b.y) / 2 - rect.top;
            const factor = dist / pinch.current.dist;
            const dx = midX - pinch.current.midX, dy = midY - pinch.current.midY;
            pinch.current = { dist, midX, midY };
            setTransform(current => {
                const nextScale = Math.max(0.12, Math.min(5, current.scale * factor));
                const ratio = nextScale / current.scale;
                return {
                    scale: nextScale,
                    x: midX - (midX - current.x) * ratio + dx,
                    y: midY - (midY - current.y) * ratio + dy,
                };
            });
            return;
        }
        if (!drag.current.active) return;
        const dx = event.clientX - drag.current.px, dy = event.clientY - drag.current.py;
        drag.current.moved += Math.abs(dx) + Math.abs(dy);
        drag.current.px = event.clientX; drag.current.py = event.clientY;
        if (drag.current.moved <= 5) return;
        if (!target.hasPointerCapture(event.pointerId)) target.setPointerCapture(event.pointerId);
        setTransform(current => ({ ...current, x: current.x + dx, y: current.y + dy }));
    };
    const onPointerUp = (event: React.PointerEvent) => {
        pointers.current.delete(event.pointerId);
        const target = event.currentTarget as Element;
        if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
        if (pointers.current.size < 2) pinch.current = null;
        if (pointers.current.size === 0) {
            drag.current.active = false;
        } else {
            // One finger left after a pinch: continue panning, but suppress a click.
            const p = [...pointers.current.values()][0];
            drag.current = { active: true, moved: 10, px: p.x, py: p.y };
        }
    };

    const zoomBy = (factor: number) => {
        const element = canvasRef.current;
        if (!element) return;
        const mx = element.clientWidth / 2, my = element.clientHeight / 2;
        setTransform(current => {
            const nextScale = Math.max(0.12, Math.min(5, current.scale * factor));
            return {
                scale: nextScale,
                x: mx - (mx - current.x) * (nextScale / current.scale),
                y: my - (my - current.y) * (nextScale / current.scale),
            };
        });
    };

    const currentSvg = () => innerRef.current?.querySelector('svg') as SVGSVGElement | null;

    const exportSVG = () => {
        const element = currentSvg();
        if (!element) return;
        const data = new XMLSerializer().serializeToString(element);
        const url = URL.createObjectURL(new Blob([data], { type: 'image/svg+xml;charset=utf-8' }));
        const link = document.createElement('a');
        link.href = url; link.download = `codesight-${Date.now()}.svg`; link.click();
        URL.revokeObjectURL(url);
        onToast('SVG exported', 'success');
    };

    const exportPNG = () => {
        const element = currentSvg();
        if (!element) return;
        const data = new XMLSerializer().serializeToString(element);
        const url = URL.createObjectURL(new Blob([data], { type: 'image/svg+xml;charset=utf-8' }));
        const image = new Image();
        image.onload = () => {
            const viewBox = element.viewBox?.baseVal;
            const width = (viewBox?.width || image.width) * 2;
            const height = (viewBox?.height || image.height) * 2;
            const canvas = document.createElement('canvas');
            canvas.width = width; canvas.height = height;
            const context = canvas.getContext('2d');
            if (context) {
                context.fillStyle = THEMES[theme].bg;
                context.fillRect(0, 0, width, height);
                context.drawImage(image, 0, 0, width, height);
                const link = document.createElement('a');
                link.href = canvas.toDataURL('image/png');
                link.download = `codesight-${Date.now()}.png`; link.click();
                onToast('PNG exported', 'success');
            }
            URL.revokeObjectURL(url);
        };
        image.onerror = () => { URL.revokeObjectURL(url); onToast('PNG export failed', 'error'); };
        image.src = url;
    };

    const copyCode = async () => {
        try { await navigator.clipboard.writeText(code); onToast('Mermaid source copied', 'success'); }
        catch { onToast('Clipboard unavailable', 'error'); }
    };

    if (renderError) return <div className="canvas-message error">Render error: {renderError}</div>;

    const t = THEMES[theme];

    return (
        <div
            ref={canvasRef}
            className="canvas"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
        >
            <div className="canvas-tools" role="toolbar" aria-label="Diagram controls" onPointerDown={e => e.stopPropagation()}>
                <button className="tool-btn" title="Zoom in" aria-label="Zoom in" onClick={() => zoomBy(1.25)}>+</button>
                <button className="tool-btn" title="Zoom out" aria-label="Zoom out" onClick={() => zoomBy(0.8)}>−</button>
                <button className="tool-btn" title="Fit to view" onClick={fit}>Fit</button>
                <span className="zoom-label" aria-label={`Zoom ${Math.round(transform.scale * 100)} percent`}>{Math.round(transform.scale * 100)}%</span>
                <span className="tool-sep" aria-hidden />
                <button className="tool-btn" aria-pressed={immersive} onClick={onToggleImmersive}>{immersive ? 'Exit wide' : 'Wide view'}</button>
                <span className="tool-sep" aria-hidden />
                <button className="tool-btn" aria-label="Export diagram as SVG" onClick={exportSVG}>SVG</button>
                <button className="tool-btn" aria-label="Export diagram as PNG" onClick={exportPNG}>PNG</button>
                <button className="tool-btn" aria-label="Copy Mermaid source" onClick={copyCode}>Copy</button>
            </div>

            <div className="edge-legend" role="note" aria-label="Edge legend">
                {EDGE_LEGEND.map(item => (
                    <div key={item.key} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <svg width="30" height="6" aria-hidden>
                            <line x1="0" y1="3" x2="30" y2="3" stroke={item.color(t)}
                                strokeWidth={item.width} strokeDasharray={item.dash || undefined} />
                        </svg>
                        <span>{item.label}</span>
                    </div>
                ))}
            </div>

            <div
                ref={innerRef}
                className="canvas-inner diagram-svg"
                style={{ transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.scale})` }}
                dangerouslySetInnerHTML={{ __html: svg }}
            />
            {!svg && <div className="canvas-message">Rendering diagram…</div>}
        </div>
    );
}
