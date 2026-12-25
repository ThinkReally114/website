import { useEffect, useRef } from 'react';
import { useTheme } from '../../theme/ThemeProvider';
import './GraphField.css';

type Vec3 = [number, number, number];
type NodeKind = 'hub' | 'entity' | 'source';
type EdgeKind = 'schema' | 'member' | 'relation' | 'source';

interface GraphNode {
  kind: NodeKind;
  type: number;
  cluster: number;
  p: Vec3;
  hub?: number;
  entity?: number;
}

interface GraphEdge {
  kind: EdgeKind;
  a: number;
  b: number;
  relation?: number;
}

interface DocParticle {
  id: number;
  p: Vec3;
  entity: number;
  link: number | null;
  born: number;
  gone?: number;
}

interface FlyParticle {
  bearing: number | null;
  x0: number;
  y0: number;
  start: number;
  dur: number;
  size: number;
  target: number | null;
}

interface RelationPulse {
  edge: number;
  start: number;
}

const TYPES = ['Companies', 'People', 'Research papers', 'Code', 'News', 'Filings', 'Places'];

const RELATIONS = [
  { from: 'Companies', to: 'People', label: 'employs' },
  { from: 'People', to: 'Research papers', label: 'authored' },
  { from: 'Research papers', to: 'Research papers', label: 'cites' },
  { from: 'Research papers', to: 'Code', label: 'implemented in' },
  { from: 'Code', to: 'Companies', label: 'maintained by' },
  { from: 'News', to: 'Companies', label: 'mentions' },
  { from: 'News', to: 'People', label: 'quotes' },
  { from: 'Filings', to: 'Companies', label: 'filed by' },
  { from: 'Companies', to: 'Places', label: 'headquartered in' },
  { from: 'People', to: 'Places', label: 'based in' }
];

const ENTITY_RANGE: [number, number] = [40, 56];
const SPREAD_RANGE: [number, number] = [.04, .4];
const SOURCE_RANGE: [number, number] = [2, 18];

const NODE_STYLE: Record<NodeKind, { size: number; alpha: number }> = {
  hub: { size: 7, alpha: 1 },
  entity: { size: 2.5, alpha: .95 },
  source: { size: 1.75, alpha: .75 }
};

const EDGE_STYLE: Record<EdgeKind, { alpha: number; dash: number[] }> = {
  schema: { alpha: .55, dash: [2, 3] },
  member: { alpha: .4, dash: [] },
  relation: { alpha: .32, dash: [] },
  source: { alpha: .28, dash: [] }
};

const EDGE_SEGMENTS: Record<EdgeKind, number> = { schema: 14, member: 5, relation: 14, source: 2 };

const LABEL_FONT = 10;

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dist3 = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const normalize = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};

const mulberry32 = (seed: number) => {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const gauss = (rand: () => number) => Math.sqrt(-2 * Math.log(rand() || 1e-9)) * Math.cos(2 * Math.PI * rand());

const tangentOffset = (e: Vec3, tx: number, ty: number): Vec3 => {
  const axis: Vec3 = Math.abs(e[1]) < .9 ? [0, 1, 0] : [1, 0, 0];
  const i = normalize([axis[1] * e[2] - axis[2] * e[1], axis[2] * e[0] - axis[0] * e[2], axis[0] * e[1] - axis[1] * e[0]]);
  const h: Vec3 = [e[1] * i[2] - e[2] * i[1], e[2] * i[0] - e[0] * i[2], e[0] * i[1] - e[1] * i[0]];
  return normalize([e[0] + tx * i[0] + ty * h[0], e[1] + tx * i[1] + ty * h[1], e[2] + tx * i[2] + ty * h[2]]);
};

const arcPoints = (a: Vec3, b: Vec3, segments: number): Vec3[] => {
  const angle = Math.acos(Math.min(1, Math.max(-1, dot(a, b))));
  const sinAngle = Math.sin(angle) || 1;
  const normal = normalize([a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]);
  const sign = Math.sin((a[0] + 3 * b[1] + 7 * a[2] + 11 * b[0]) * 997) > 0 ? 1 : -1;
  return Array.from({ length: segments }, (_, idx) => {
    const t = idx / (segments - 1);
    const w0 = Math.sin((1 - t) * angle) / sinAngle;
    const w1 = Math.sin(t * angle) / sinAngle;
    const p = normalize([a[0] * w0 + b[0] * w1, a[1] * w0 + b[1] * w1, a[2] * w0 + b[2] * w1]);
    const bulge = angle * Math.min(1, angle / .5) * Math.sin(Math.PI * t);
    const m = 1 + .12 * bulge;
    const s = .16 * bulge * sign;
    return [p[0] * m + normal[0] * s, p[1] * m + normal[1] * s, p[2] * m + normal[2] * s] as Vec3;
  });
};

const randInt = (rand: () => number, [min, max]: [number, number]) => min + Math.floor(rand() * (max - min + 1));

const randRing = (axis: Vec3, range: [number, number], power: number, rand: () => number): Vec3 => {
  const theta = rand() * Math.PI * 2;
  const radius = range[0] + (range[1] - range[0]) * rand() ** power;
  return tangentOffset(axis, radius * Math.cos(theta), radius * Math.sin(theta));
};

const sourcePos = (entityPos: Vec3, hubPos: Vec3, sourceIdx: number, rand: () => number): Vec3 => {
  const k = 1 + .08 * sourceIdx;
  const range: [number, number] = [.012 * k, .035 * k];
  const offset = randRing(entityPos, range, 1, rand);
  const dir = normalize(sub(entityPos, hubPos));
  const length = .8 * (range[0] + rand() * (range[1] - range[0]));
  return normalize(add(offset, scale(dir, length)));
};

const buildGraph = () => {
  const rand = mulberry32(2026);
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const hubCount = 4 * TYPES.length;
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < hubCount; i++) {
    const y = 1 - ((i + .5) / hubCount) * 2;
    const r = Math.sqrt(1 - y * y);
    const p = randRing([r * Math.cos(golden * i), y, r * Math.sin(golden * i)], [0, .08], 1, rand);
    nodes.push({ kind: 'hub', type: i % TYPES.length, cluster: i, p });
  }
  const clusters: number[][] = Array.from({ length: hubCount }, () => []);
  for (let h = 0; h < hubCount; h++) {
    const hub = nodes[h];
    const count = randInt(rand, ENTITY_RANGE);
    for (let i = 0; i < count; i++) {
      const p = randRing(hub.p, SPREAD_RANGE, .7, rand);
      nodes.push({ kind: 'entity', type: hub.type, cluster: h, p, hub: h });
      clusters[h].push(nodes.length - 1);
      edges.push({ kind: 'member', a: h, b: nodes.length - 1 });
    }
  }
  for (const cluster of clusters) {
    const positions = cluster.map((idx) => nodes[idx].p);
    for (let iter = 0; iter < 30; iter++) {
      for (let a = 0; a < positions.length; a++) {
        for (let b = a + 1; b < positions.length; b++) {
          const dist = dist3(positions[a], positions[b]);
          if (dist >= .025 || dist === 0) continue;
          const push = scale(sub(positions[b], positions[a]), (.025 - dist) / (2 * dist));
          positions[a] = normalize(sub(positions[a], push));
          positions[b] = normalize(add(positions[b], push));
        }
      }
    }
    cluster.forEach((idx, n) => {
      const node = nodes[idx];
      if (node.kind === 'entity') nodes[idx] = { ...node, p: positions[n] };
    });
  }
  for (const idx of clusters.flat()) {
    const node = nodes[idx];
    if (node.kind !== 'entity') continue;
    const [min, max] = SOURCE_RANGE;
    const count = min + Math.floor((max - min + 1) * rand() ** 3);
    for (let k = 0; k < count; k++) {
      const p = sourcePos(node.p, nodes[node.hub ?? 0].p, k, rand);
      nodes.push({ kind: 'source', type: node.type, cluster: node.cluster, p, entity: idx });
      edges.push({ kind: 'source', a: idx, b: nodes.length - 1 });
    }
  }
  const seen = new Set<string>();
  const pairKey = (a: number, b: number) => (a < b ? a + '-' + b : b + '-' + a);
  RELATIONS.forEach((rel, relIndex) => {
    const from = TYPES.indexOf(rel.from);
    const to = TYPES.indexOf(rel.to);
    const pairs: { c: number; target: number; angle: number }[] = [];
    for (let i = 0; i < hubCount; i++) {
      if (nodes[i].type !== from) continue;
      let best = -1;
      let bestDot = -Infinity;
      for (let j = 0; j < hubCount; j++) {
        if (j === i || nodes[j].type !== to) continue;
        const d = dot(nodes[i].p, nodes[j].p);
        if (d > bestDot) {
          bestDot = d;
          best = j;
        }
      }
      if (best >= 0) pairs.push({ c: i, target: best, angle: Math.acos(Math.min(1, bestDot)) });
    }
    if (pairs.length === 0) return;
    const minAngle = Math.min(...pairs.map((p) => p.angle));
    for (const pair of pairs) {
      if (!(pair.angle > .9) || pair.angle === minAngle) {
        if (!seen.has('hub' + pairKey(pair.c, pair.target))) {
          seen.add('hub' + pairKey(pair.c, pair.target));
          edges.push({ kind: 'schema', a: pair.c, b: pair.target, relation: relIndex });
          for (let n = 0; n < 5; n++) {
            let chosen: { a: number; b: number } | null = null;
            let chosenDist = Infinity;
            for (let tries = 0; tries < 4; tries++) {
              const a = clusters[pair.c][Math.floor(rand() * clusters[pair.c].length)];
              const b = clusters[pair.target][Math.floor(rand() * clusters[pair.target].length)];
              if (seen.has(pairKey(a, b))) continue;
              const dist = dist3(nodes[a].p, nodes[b].p);
              if (dist < chosenDist) {
                chosenDist = dist;
                chosen = { a, b };
              }
            }
            if (chosen !== null) {
              seen.add(pairKey(chosen.a, chosen.b));
              edges.push({ kind: 'relation', a: chosen.a, b: chosen.b, relation: relIndex });
            }
          }
        }
      }
    }
  });
  return { nodes, edges, hubCount, clusters };
};

const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
const easeInOutCubic = (t: number) => (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const depthCurve = (t: number) => .12 + .88 * clamp01(t);
const focusCurve = (t: number) => .35 + .65 * t;
const alphaBucket = (t: number) => Math.min(32, Math.round(32 * clamp01(t)));

export default function GraphField({ className, speed = 1.155, volume = 1.486 }: { className?: string; speed?: number; volume?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const speedRef = useRef(speed);
  const volumeRef = useRef(volume);
  const { resolved } = useTheme();

  useEffect(() => {
    speedRef.current = speed;
    volumeRef.current = volume;
  }, [speed, volume]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dark = resolved === 'dark';
    const palette = dark
      ? {
          line: '#f4f4f5',
          highlight: '#dfaf58',
          highlightText: '#efd39a',
          labelBg: '#8a5b0d',
          labelText: '#fdf6e9',
          ringStart: 'rgba(223,175,88,0.32)',
          ringEnd: 'rgba(223,175,88,0.08)'
        }
      : {
          line: '#1c1917',
          highlight: '#b8801f',
          highlightText: '#efd39a',
          labelBg: '#8a5b0d',
          labelText: '#fdf6e9',
          ringStart: 'rgba(138,91,13,0.32)',
          ringEnd: 'rgba(138,91,13,0.08)'
        };

    const { nodes, edges, hubCount, clusters } = buildGraph();
    const nodeCount = nodes.length;
    const edgePoints: Vec3[][] = edges.map((edge) => {
      const a = nodes[edge.a].p;
      const b = nodes[edge.b].p;
      const segs = EDGE_SEGMENTS[edge.kind];
      const angle = Math.acos(Math.min(1, Math.max(-1, dot(a, b))));
      const sinAngle = Math.sin(angle);
      return Array.from({ length: segs }, (_, idx) => {
        const t = segs === 1 ? 0 : idx / (segs - 1);
        if (sinAngle < 1e-6) return a;
        const w0 = Math.sin((1 - t) * angle) / sinAngle;
        const w1 = Math.sin(t * angle) / sinAngle;
        const bulge = 1 + .08 * angle * Math.sin(Math.PI * t);
        return scale(normalize(add(scale(a, w0), scale(b, w1))), bulge);
      });
    });
    const relationEdges = edges.flatMap((edge, idx) => (edge.kind === 'relation' ? [idx] : []));
    const entityNodes = nodes.flatMap((node, idx) => (node.kind === 'entity' ? [idx] : []));
    const sourceCounts = new Uint16Array(nodeCount);
    for (const edge of edges) {
      if (edge.kind === 'source') sourceCounts[edge.a]++;
    }
    const nodeSizes = Float32Array.from(nodes, (node, idx) =>
      node.kind === 'entity' ? NODE_STYLE.entity.size + Math.min(3.5, .18 * sourceCounts[idx]) : NODE_STYLE[node.kind].size
    );
    const rand7 = mulberry32(7);
    const starSpecks: Vec3[] = Array.from({ length: 6000 }, () => {
      const y = 2 * rand7() - 1;
      const theta = rand7() * Math.PI * 2;
      const r = Math.sqrt(1 - y * y);
      return [r * Math.cos(theta), y, r * Math.sin(theta)];
    });

    const screenX = new Float32Array(nodeCount);
    const screenY = new Float32Array(nodeCount);
    const depth = new Float32Array(nodeCount);
    const focusLevel = new Float32Array(hubCount);

    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    let width = 0;
    let height = 0;
    let cosA = 1;
    let sinA = 0;
    let projX = 0;
    let projY = 0;
    let projZ = 0;
    let layout = { cx: 0, cy: 0, r: 0 };
    let fontFamily = 'monospace';
    let frame = 0;
    let visible = false;
    let time = 0;
    let speedStamp = 0;
    let smoothSpeed = speedRef.current;
    let pulseNext = .5;
    let lastFrameStamp = 0;
    const shots: (number | null)[] = [null, null];
    const shotTimes = shots.map((_, i) => -(7 * i) / 2);
    const featuredHistory: number[] = [];
    const activeDocs: DocParticle[] = [];
    const goneDocs: DocParticle[] = [];
    const flyParticles: FlyParticle[] = [];
    const arrivedPulses: { node: number; start: number }[] = [];
    const relationPulses: RelationPulse[] = [];
    let docId = 0;

    const project = (v: Vec3) => {
      const x1 = v[0] * cosA + v[2] * sinA;
      const z1 = -v[0] * sinA + v[2] * cosA;
      projX = layout.cx + x1 * layout.r;
      projY = layout.cy - (.9004471023526769 * v[1] - .43496553411123023 * z1) * layout.r;
      projZ = .43496553411123023 * v[1] + .9004471023526769 * z1;
    };

    const inField = (x: number, y: number, pad: number) => x > pad && x < width - pad && y > pad && y < height - pad;
    const clusterOf = (idx: number) => nodes[idx].cluster;
    const isShot = (cluster: number) => shots.includes(cluster);
    const visibleNode = (idx: number, minDepth: number, pad: number) =>
      depth[idx] > minDepth && inField(screenX[idx], screenY[idx], pad);

    const earliestShotSlot = () => shotTimes.reduce((best, t, idx) => (t < shotTimes[best] ? idx : best), 0);

    const chooseCluster = (force: boolean): number | null => {
      const candidates: number[] = [];
      for (let c = 0; c < hubCount; c++) {
        if (!isShot(c) && visibleNode(c, .45, 80)) candidates.push(c);
      }
      if (candidates.length === 0) return null;
      if (force) return candidates.reduce((best, c) => (depth[c] > depth[best] ? c : best));
      const fresh = candidates.filter((c) => !featuredHistory.includes(c));
      const pool = (fresh.length > 0 ? fresh : candidates).sort((a, b) => depth[b] - depth[a]).slice(0, 3);
      return pool[Math.floor(Math.random() * pool.length)];
    };

    const assignShot = (slot: number, cluster: number, t: number) => {
      const prev = shots[slot];
      if (prev !== null) featuredHistory.push(prev);
      while (featuredHistory.length > 3) featuredHistory.shift();
      shots[slot] = cluster;
      shotTimes[slot] = t;
      pulseNext = Math.min(pulseNext, t + .4);
    };

    const drawPulseSquare = (x: number, y: number, age: number, delay: number, mult: number) => {
      if (age < 0) return;
      const burst = easeOutCubic(clamp01(age / .25)) * (1 - easeInOutCubic(clamp01((age - delay) / .6)));
      if (burst > 0) {
        ctx.fillStyle = palette.highlight;
        ctx.globalAlpha = burst * mult;
        ctx.fillRect(x - 2, y - 2, 4, 4);
      }
      if (age < .9) {
        const grow = easeOutCubic(age / .9);
        const size = 4 + 12 * grow;
        ctx.strokeStyle = palette.highlight;
        ctx.lineWidth = 1;
        ctx.globalAlpha = (1 - grow) * mult;
        ctx.strokeRect(x - size / 2, y - size / 2, size, size);
      }
      ctx.globalAlpha = 1;
    };

    const spawnDoc = (t: number, entity: number) => {
      const node = nodes[entity];
      if (node.kind !== 'entity') return;
      const p = sourcePos(node.p, nodes[node.hub ?? 0].p, sourceCounts[entity], Math.random);
      let link: number | null = null;
      if (Math.random() < .3) {
        const near = entityNodes.filter((idx) => idx !== entity && dist3(nodes[idx].p, p) < .12);
        if (near.length > 0) link = near[Math.floor(Math.random() * near.length)];
      }
      activeDocs.push({ id: docId++, p, entity, link, born: t });
      while (activeDocs.length > 240) {
        const old = activeDocs.shift();
        if (old) goneDocs.push({ ...old, gone: t });
      }
    };

    const drawDoc = (doc: DocParticle, t: number, alphaMult: number) => {
      const age = t - doc.born;
      if (age < 0 || depth[doc.entity] <= 0) return;
      project(doc.p);
      if (projZ <= 0) return;
      const tx = projX;
      const ty = projY;
      const sx = screenX[doc.entity];
      const sy = screenY[doc.entity];
      const clusterAlpha = focusCurve(focusLevel[clusterOf(doc.entity)]) * depthCurve(projZ) * alphaMult;
      const grow = easeOutCubic(clamp01(age / .55));
      const fade = easeInOutCubic(clamp01((age - .55) / 1.8));
      ctx.strokeStyle = palette.line;
      ctx.lineWidth = 1;
      ctx.globalAlpha = (.8 + (EDGE_STYLE.source.alpha - .8) * fade) * clusterAlpha;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + (tx - sx) * grow, sy + (ty - sy) * grow);
      ctx.stroke();
      if (doc.link !== null && age > .55 && depth[doc.link] > 0) {
        const grow2 = easeOutCubic(clamp01((age - .55) / .7));
        const fade2 = easeInOutCubic(clamp01((age - .55 - .7) / 1.8));
        const lx = screenX[doc.link];
        const ly = screenY[doc.link];
        ctx.globalAlpha = (.8 + (EDGE_STYLE.relation.alpha - .8) * fade2) * clusterAlpha;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(tx + (lx - tx) * grow2, ty + (ly - ty) * grow2);
        ctx.stroke();
      }
      if (age < .55) return;
      const c = NODE_STYLE.source.size;
      ctx.fillStyle = palette.line;
      ctx.globalAlpha = NODE_STYLE.source.alpha * clusterAlpha * fade;
      ctx.fillRect(tx - c / 2, ty - c / 2, c, c);
      drawPulseSquare(tx, ty, age - .55, .72, clusterAlpha);
    };

    const pickTargetNear = (x: number, y: number, elliptical: boolean) => {
      const band = .06 * height;
      const options: number[] = [];
      const focused: number[] = [];
      for (const idx of entityNodes) {
        const near = elliptical
          ? Math.hypot(screenX[idx] - x, screenY[idx] - y) <= 2 * band
          : Math.abs(screenY[idx] - y) <= band;
        if (depth[idx] <= .3 || !near || !inField(screenX[idx], screenY[idx], 24)) continue;
        options.push(idx);
        if (isShot(clusterOf(idx))) focused.push(idx);
      }
      const pool = focused.length > 0 && Math.random() < .6 ? focused : options;
      return pool.length > 0 ? pool[Math.floor(Math.random() * pool.length)] : null;
    };

    const createFlyParticle = (t: number): FlyParticle => {
      const x0 = -.04 - .12 * Math.random();
      const y0 = .08 + .84 * Math.random();
      return {
        bearing: null,
        x0,
        y0,
        start: t,
        dur: 3.5 + 3.5 * Math.random(),
        size: Math.random() < .5 ? 1.25 : 2,
        target: pickTargetNear(0, y0 * height, false)
      };
    };

    const flyTargetPoint = (particle: FlyParticle) => {
      if (particle.target !== null && depth[particle.target] > 0) {
        return { x: screenX[particle.target], y: screenY[particle.target] };
      }
      if (particle.bearing !== null) {
        return {
          x: layout.cx + Math.cos(particle.bearing) * layout.r * .9,
          y: layout.cy + Math.sin(particle.bearing) * layout.r * .9
        };
      }
      const t = Math.min(Math.max((particle.y0 * height - layout.cy) / layout.r, -.92), .92);
      return { x: layout.cx - Math.sqrt(1 - t * t) * layout.r * .9, y: layout.cy + t * layout.r * .9 };
    };

    const edgeLabel = (idx: number) => {
      const edge = edges[idx];
      return edge.kind === 'relation' ? RELATIONS[edge.relation ?? 0].label : '';
    };

    const measure = () => {
      const rect = canvas.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      if (!width || !height) return;
      const radius = .8 * height;
      layout = { cx: .5 * width + radius, cy: .5 * height, r: radius };
      fontFamily = getComputedStyle(canvas).fontFamily || 'monospace';
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = (t: number) => {
      const spin = .5 + (media.matches ? 0 : (t / 150) * Math.PI * 2);
      cosA = Math.cos(spin);
      sinA = Math.sin(spin);
      for (let i = 0; i < nodeCount; i++) {
        project(nodes[i].p);
        screenX[i] = projX;
        screenY[i] = projY;
        depth[i] = projZ;
      }
      shots.forEach((slot, idx) => {
        if (slot !== null) return;
        const c = chooseCluster(true);
        if (c !== null) shots[idx] = c;
      });
      const dt = lastFrameStamp ? (performance.now() - lastFrameStamp) / 1000 : 0;
      lastFrameStamp = performance.now();
      const ease = media.matches ? 1 : Math.min(1, (dt / .9) * 3);
      for (let c = 0; c < hubCount; c++) {
        focusLevel[c] += ((isShot(c) ? 1 : 0) - focusLevel[c]) * ease;
      }
      ctx.clearRect(0, 0, width, height);

      const ring = ctx.createLinearGradient(layout.cx - layout.r, 0, layout.cx - .6 * layout.r, 0);
      ring.addColorStop(0, palette.ringStart);
      ring.addColorStop(1, palette.ringEnd);
      ctx.strokeStyle = ring;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(layout.cx, layout.cy, layout.r, 0, 2 * Math.PI);
      ctx.stroke();

      const speckPaths = new Map<number, Path2D>();
      for (const v of starSpecks) {
        project(v);
        if (projZ <= 0 || !inField(projX, projY, -2)) continue;
        const bucket = alphaBucket(.32 * depthCurve(projZ));
        let path = speckPaths.get(bucket);
        if (!path) speckPaths.set(bucket, path = new Path2D());
        path.rect(projX - .625, projY - .625, 1.25, 1.25);
      }
      ctx.fillStyle = palette.line;
      for (const [bucket, path] of speckPaths) {
        ctx.globalAlpha = bucket / 32;
        ctx.fill(path);
      }
      ctx.globalAlpha = 1;

      const memberPaths = new Map<number, Path2D>();
      const schemaPaths = new Map<number, Path2D>();
      edges.forEach((edge, idx) => {
        const alpha = EDGE_STYLE[edge.kind].alpha * focusCurve(Math.max(focusLevel[clusterOf(edge.a)], focusLevel[clusterOf(edge.b)]));
        const targetMap = edge.kind === 'schema' ? schemaPaths : memberPaths;
        const points = edgePoints[idx];
        project(points[0]);
        let prevX = projX;
        let prevY = projY;
        let prevZ = projZ;
        for (let pIdx = 1; pIdx < points.length; pIdx++) {
          project(points[pIdx]);
          if (prevZ > 0 && projZ > 0) {
            const bucket = alphaBucket(alpha * depthCurve(Math.min(prevZ, projZ)));
            if (bucket > 0) {
              let path = targetMap.get(bucket);
              if (!path) targetMap.set(bucket, path = new Path2D());
              path.moveTo(prevX, prevY);
              path.lineTo(projX, projY);
            }
          }
          prevX = projX;
          prevY = projY;
          prevZ = projZ;
        }
      });
      ctx.strokeStyle = palette.line;
      ctx.lineWidth = 1;
      for (const [map, dash] of [[memberPaths, EDGE_STYLE.member.dash], [schemaPaths, EDGE_STYLE.schema.dash]] as [Map<number, Path2D>, number[]][]) {
        ctx.setLineDash(dash);
        for (const [bucket, path] of map) {
          ctx.globalAlpha = bucket / 32;
          ctx.stroke(path);
        }
      }
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;

      for (const doc of activeDocs) drawDoc(doc, t, 1);
      for (let idx = goneDocs.length - 1; idx >= 0; idx--) {
        const life = (t - (goneDocs[idx].gone ?? t)) / 1;
        if (life >= 1) goneDocs.splice(idx, 1);
        else drawDoc(goneDocs[idx], t, 1 - life);
      }

      const nodePaths = new Map<number, Path2D>();
      for (let i = 0; i < nodeCount; i++) {
        if (depth[i] <= 0 || !inField(screenX[i], screenY[i], -4)) continue;
        const bucket = alphaBucket(NODE_STYLE[nodes[i].kind].alpha * focusCurve(focusLevel[clusterOf(i)]) * depthCurve(depth[i]));
        if (bucket === 0) continue;
        let path = nodePaths.get(bucket);
        if (!path) nodePaths.set(bucket, path = new Path2D());
        const size = nodeSizes[i];
        path.rect(screenX[i] - size / 2, screenY[i] - size / 2, size, size);
      }
      ctx.fillStyle = palette.line;
      for (const [bucket, path] of nodePaths) {
        ctx.globalAlpha = bucket / 32;
        ctx.fill(path);
      }
      ctx.strokeStyle = palette.line;
      ctx.lineWidth = 1;
      for (let c = 0; c < hubCount; c++) {
        if (depth[c] <= 0) continue;
        ctx.globalAlpha = .6 * focusCurve(focusLevel[c]) * depthCurve(depth[c]);
        ctx.strokeRect(screenX[c] - 9, screenY[c] - 9, 18, 18);
      }
      ctx.globalAlpha = 1;

      if (frame !== 0) {
        const maxCount = Math.max(3, Math.round(70 * volumeRef.current));
        const hasExisting = flyParticles.length > 0;
        for (let i = flyParticles.length; i < maxCount; i++) {
          const particle = createFlyParticle(t);
          particle.start = hasExisting ? t + Math.random() * particle.dur * .5 : t - Math.random() * particle.dur;
          flyParticles.push(particle);
        }
        const streakPaths = new Map<number, Path2D>();
        const headPath = new Path2D();
        for (let idx = flyParticles.length - 1; idx >= 0; idx--) {
          let particle = flyParticles[idx];
          let progress = (t - particle.start) / particle.dur;
          if (progress >= 1) {
            if (particle.target !== null && depth[particle.target] > .2) {
              arrivedPulses.push({ node: particle.target, start: t });
              if (Math.random() < .3) spawnDoc(t, particle.target);
            }
            if (flyParticles.length > maxCount) {
              flyParticles.splice(idx, 1);
              continue;
            }
            particle = flyParticles[idx] = createFlyParticle(t);
            progress = 0;
          }
          if (progress < 0) continue;
          const easeOut = 1 - (1 - progress) ** 2;
          const x0 = particle.x0 * width;
          const y0 = particle.y0 * height;
          const target = flyTargetPoint(particle);
          const x = x0 + (target.x - x0) * easeOut;
          const y = y0 + (target.y - y0) * easeOut;
          if (!inField(x, y, -4)) continue;
          const tail = 22 * (1 - progress);
          let path = streakPaths.get(particle.size);
          if (!path) streakPaths.set(particle.size, path = new Path2D());
          if (particle.bearing === null) {
            path.moveTo(x - tail, y - (tail * (target.y - y0)) / (target.x - x0 || 1));
          } else {
            const len = Math.hypot(target.x - x0, target.y - y0) || 1;
            path.moveTo(x - (tail * (target.x - x0)) / len, y - (tail * (target.y - y0)) / len);
          }
          path.lineTo(x, y);
          headPath.rect(x - particle.size / 2, y - particle.size / 2, particle.size, particle.size);
        }
        ctx.fillStyle = palette.line;
        ctx.strokeStyle = palette.line;
        ctx.globalAlpha = .3;
        for (const [size, path] of streakPaths) {
          ctx.lineWidth = .75 * size;
          ctx.stroke(path);
        }
        ctx.lineWidth = 1;
        ctx.globalAlpha = .9;
        ctx.fill(headPath);
        ctx.globalAlpha = 1;
        for (let idx = arrivedPulses.length - 1; idx >= 0; idx--) {
          const { node, start } = arrivedPulses[idx];
          const age = t - start;
          if (age >= 1.5 || depth[node] <= 0) {
            arrivedPulses.splice(idx, 1);
            continue;
          }
          drawPulseSquare(screenX[node], screenY[node], age, .3, depthCurve(depth[node]));
        }
      }

      ctx.font = LABEL_FONT + 'px ' + fontFamily;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      const labelClusters = Array.from({ length: hubCount }, (_, idx) => idx)
        .filter((cluster) => depth[cluster] > .3 && inField(screenX[cluster], screenY[cluster], 0))
        .sort((a, b) => focusLevel[a] - focusLevel[b]);
      for (const cluster of labelClusters) {
        const label = TYPES[nodes[cluster].type].toUpperCase();
        const tx = screenX[cluster] + 9 + 4;
        const boxW = ctx.measureText(label).width + 8;
        const alpha = clamp01((depth[cluster] - .3) / .2);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = palette.labelBg;
        ctx.fillRect(tx, screenY[cluster] - LABEL_FONT / 2 - 3, boxW, LABEL_FONT + 6);
        ctx.globalAlpha = alpha * (.35 + .65 * focusLevel[cluster]);
        ctx.fillStyle = palette.labelText;
        ctx.fillText(label, tx + 4, screenY[cluster] + .5);
      }
      ctx.globalAlpha = 1;

      ctx.font = LABEL_FONT + 'px ' + fontFamily;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      for (let idx = relationPulses.length - 1; idx >= 0; idx--) {
        const pulse = relationPulses[idx];
        const edge = edges[pulse.edge];
        const edgeAge = t - pulse.start;
        if (edge.kind !== 'relation' || edgeAge >= 2.8) {
          relationPulses.splice(idx, 1);
          continue;
        }
        const points = edgePoints[pulse.edge];
        const last = points.length - 1;
        const progress = easeOutCubic(clamp01(edgeAge / 1)) * last;
        const fade = 1 - clamp01((edgeAge - 1 - 1.2) / .6);
        ctx.strokeStyle = palette.highlight;
        ctx.lineWidth = 1;
        ctx.globalAlpha = .9 * fade;
        ctx.beginPath();
        project(points[0]);
        ctx.moveTo(projX, projY);
        for (let s = 1; s <= Math.ceil(progress); s++) {
          const a = points[s - 1];
          const b = points[s];
          const mix = Math.min(1, progress - (s - 1));
          project([a[0] + (b[0] - a[0]) * mix, a[1] + (b[1] - a[1]) * mix, a[2] + (b[2] - a[2]) * mix]);
          ctx.lineTo(projX, projY);
        }
        ctx.stroke();
        ctx.fillStyle = palette.highlight;
        ctx.fillRect(screenX[edge.a] - 2, screenY[edge.a] - 2, 4, 4);
        const labelAlpha = clamp01((progress / last - .4) / .3) * fade;
        if (labelAlpha > 0) {
          project(points[Math.floor(last / 2)]);
          const label = RELATIONS[edge.relation ?? 0].label.toUpperCase();
          const boxW = ctx.measureText(label).width + 8;
          ctx.globalAlpha = labelAlpha;
          ctx.fillStyle = palette.labelBg;
          ctx.fillRect(projX - boxW / 2, projY - LABEL_FONT / 2 - 3, boxW, LABEL_FONT + 6);
          ctx.fillStyle = palette.highlightText;
          ctx.fillText(label, projX, projY + .5);
        }
        drawPulseSquare(screenX[edge.b], screenY[edge.b], edgeAge - 1, 1.2, fade);
      }
      ctx.globalAlpha = 1;
      ctx.textAlign = 'left';
    };

    const tick = (stamp: number) => {
      const dt = speedStamp ? Math.min(.1, (stamp - speedStamp) / 1000) : 0;
      speedStamp = stamp;
      smoothSpeed += (speedRef.current - smoothSpeed) * Math.min(1, 6 * dt);
      time += dt * smoothSpeed;

      shots.forEach((slot, idx) => {
        if (slot !== null && time - shotTimes[idx] < 7 && visibleNode(slot, .12, 0)) return;
        const next = chooseCluster(slot === null);
        if (next !== null) assignShot(idx, next, time);
      });

      if (time >= pulseNext) {
        const active = (idx: number) => depth[idx] > .25 && inField(screenX[idx], screenY[idx], 24);
        const eligible = relationEdges.filter((edgeIdx) => {
          const { a, b } = edges[edgeIdx];
          return (
            (isShot(clusterOf(a)) || isShot(clusterOf(b))) &&
            active(a) &&
            active(b) &&
            Math.hypot(screenX[a] - screenX[b], screenY[a] - screenY[b]) > 40 &&
            !relationPulses.some((pulse) => edgeLabel(pulse.edge) === edgeLabel(edgeIdx))
          );
        });
        if (eligible.length > 0) {
          relationPulses.push({ edge: eligible[Math.floor(Math.random() * eligible.length)], start: time });
        }
        pulseNext = time + 1.4 * (.7 + .6 * Math.random());
      }

      draw(time);
      frame = requestAnimationFrame(tick);
    };

    const sync = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      speedStamp = 0;
      lastFrameStamp = 0;
      if (visible && !document.hidden && !media.matches) {
        frame = requestAnimationFrame(tick);
        return;
      }
      if (media.matches) {
        shots.fill(null);
      }
      draw(media.matches ? 0 : time);
    };

    measure();
    draw(0);

    const resizeObserver = new ResizeObserver(() => {
      measure();
      sync();
    });
    resizeObserver.observe(canvas);
    const intersectionObserver = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    intersectionObserver.observe(canvas);
    document.addEventListener('visibilitychange', sync);
    media.addEventListener('change', sync);

    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      document.removeEventListener('visibilitychange', sync);
      media.removeEventListener('change', sync);
    };
  }, [resolved]);

  return <canvas ref={canvasRef} aria-hidden="true" className={'graph-field ' + (className ?? '')} />;
}
