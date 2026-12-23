import { describe, expect, it } from 'vitest';
import {
  buildFocusGraph, buildMermaid, DEFAULT_OPTIONS, getLevels, riskBucket,
  type GraphState,
} from './graph';

const graph: GraphState = {
  nodes: [
    { id: 'a', label: 'a.py', type: 'file' },
    { id: 'b', label: 'b.py', type: 'file' },
    { id: 'c', label: 'c.py', type: 'file' },
    { id: 'd', label: 'd.py', type: 'file' },
    { id: 'fn', label: 'run', type: 'function', file: 'a' },
    { id: 'cls', label: 'Thing', type: 'class', file: 'a' },
    { id: 'ext', label: 'requests', type: 'external' },
  ],
  edges: [
    { from: 'a', to: 'b', type: 'imports' },
    { from: 'b', to: 'c', type: 'imports' },
    { from: 'a', to: 'ext', type: 'imports' },
    { from: 'a', to: 'fn', type: 'defines' },
    { from: 'a', to: 'cls', type: 'defines' },
  ],
  meta: { repo: 'demo', files: 4, functions: 1, externals: 1 },
};

describe('getLevels', () => {
  it('walks outgoing imports for "down"', () => {
    const levels = getLevels(graph, 'a', 'down');
    expect(levels.get('a')).toBe(0);
    expect(levels.get('b')).toBe(1);
    expect(levels.get('c')).toBe(2);
    expect(levels.get('d')).toBeUndefined();
  });

  it('walks incoming imports for "up"', () => {
    const levels = getLevels(graph, 'c', 'up');
    expect(levels.get('c')).toBe(0);
    expect(levels.get('b')).toBe(1);
    expect(levels.get('a')).toBe(2);
  });

  it('walks both directions', () => {
    const levels = getLevels(graph, 'b', 'both');
    expect(levels.get('a')).toBe(1);
    expect(levels.get('c')).toBe(1);
    expect(levels.get('ext')).toBe(2);
  });
});

describe('buildFocusGraph', () => {
  it('keeps nodes within depth plus symbols of kept files', () => {
    const levels = getLevels(graph, 'a', 'down');
    const shallow = buildFocusGraph(graph, 'a', 1, levels);
    const ids = shallow.nodes.map(n => n.id);
    expect(ids).toContain('a');
    expect(ids).toContain('b');
    expect(ids).toContain('fn');
    expect(ids).toContain('ext');
    expect(ids).not.toContain('c');
  });

  it('drops edges that leave the kept set', () => {
    const levels = getLevels(graph, 'a', 'down');
    const shallow = buildFocusGraph(graph, 'a', 1, levels);
    expect(shallow.edges.some(e => e.from === 'b' && e.to === 'c')).toBe(false);
  });
});

describe('buildMermaid', () => {
  it('escapes untrusted labels instead of emitting raw markup', () => {
    const hostile: GraphState = {
      ...graph,
      nodes: [{ id: 'x', label: 'evil<img src=x onerror=alert(1)>".py', type: 'file' }],
      edges: [],
    };
    const { code } = buildMermaid(hostile, DEFAULT_OPTIONS);
    expect(code).not.toContain('<img');
    expect(code).not.toContain('onerror=alert(1)>"');
    expect(code).toContain('&lt;img');
    expect(code).toContain('&quot;');
  });

  it('filters methods unless symbolFilter is "all"', () => {
    const filesOnly = buildMermaid(graph, DEFAULT_OPTIONS);
    expect(filesOnly.visible).toBe(5); // 4 files + external, no symbols
    const withTypes = buildMermaid(graph, { ...DEFAULT_OPTIONS, symbolFilter: 'types' });
    expect(withTypes.visible).toBe(6);
    const all = buildMermaid(graph, { ...DEFAULT_OPTIONS, symbolFilter: 'all' });
    expect(all.visible).toBe(7);
  });

  it('drops external nodes when showExternals is off', () => {
    const { visible } = buildMermaid(graph, { ...DEFAULT_OPTIONS, showExternals: false });
    expect(visible).toBe(4);
  });

  it('maps every visible node to a short id', () => {
    const { idMap, visible } = buildMermaid(graph, DEFAULT_OPTIONS);
    expect(Object.keys(idMap)).toHaveLength(visible);
  });
});

describe('riskBucket', () => {
  it('clamps into five buckets', () => {
    expect(riskBucket(0)).toBe(0);
    expect(riskBucket(0.3)).toBe(1);
    expect(riskBucket(0.99)).toBe(4);
    expect(riskBucket(5)).toBe(4);
    expect(riskBucket(-1)).toBe(0);
  });
});
