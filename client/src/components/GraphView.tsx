import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { SlidersHorizontal, Maximize2, ZoomIn, ZoomOut, RefreshCw, X } from 'lucide-react';
import { api } from '../api/client';
import type { GraphData, GraphNode, GraphSettings } from '../../../shared/types';

interface GraphViewProps {
  localPath?: string;
  compact?: boolean;
  theme: 'dark' | 'light';
  refreshKey: number;
  onOpenFile: (path: string) => void;
}

interface SimNode extends GraphNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  topFolder: string;
  baseRadius: number;
  shortLabel: string;
  labelWidth: number;
}

interface SimEdge {
  a: SimNode;
  b: SimNode;
}

const FOLDER_PALETTE = [
  '#7f6df2', // violet
  '#38bdf8', // sky
  '#34d399', // emerald
  '#f59e0b', // amber
  '#f472b6', // pink
  '#a78bfa', // lavender
  '#fb7185', // rose
  '#2dd4bf', // teal
  '#fb923c', // orange
  '#60a5fa', // blue
];

function topFolderOf(node: GraphNode): string {
  if (!node.folder) return 'Główny';
  return node.folder.split('/')[0] || 'Główny';
}

function calcBaseRadius(degree: number): number {
  return 4.2 + Math.min(8.5, Math.sqrt(degree) * 1.9);
}

export const GraphView: React.FC<GraphViewProps> = ({
  localPath,
  compact = false,
  theme,
  refreshKey,
  onOpenFile,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hoverCardRef = useRef<HTMLDivElement | null>(null);
  const hoverTitleRef = useRef<HTMLDivElement | null>(null);
  const hoverMetaRef = useRef<HTMLDivElement | null>(null);

  const [data, setData] = useState<GraphData | null>(null);
  const [settings, setSettings] = useState<GraphSettings | null>(null);
  const [showControls, setShowControls] = useState(false);
  const [colorByFolder, setColorByFolder] = useState(true);
  const [activeFolderFilter, setActiveFolderFilter] = useState<string | null>(null);
  const [localDepth, setLocalDepth] = useState(1);

  const simNodesRef = useRef<SimNode[]>([]);
  const simEdgesRef = useRef<SimEdge[]>([]);
  const adjRef = useRef<Map<string, Set<string>>>(new Map());
  const alphaRef = useRef(1.0);
  const camRef = useRef({ x: 0, y: 0, zoom: compact ? 0.95 : 0.75 });
  const canvasSizeRef = useRef({ w: 800, h: 600 });
  const dragRef = useRef<{
    mode: 'none' | 'pan' | 'node';
    node: SimNode | null;
    startX: number;
    startY: number;
    moved: boolean;
  }>({ mode: 'none', node: null, startX: 0, startY: 0, moved: false });
  const touchPinchRef = useRef<{
    active: boolean;
    startDist: number;
    startZoom: number;
    lastMidX: number;
    lastMidY: number;
  }>({ active: false, startDist: 0, startZoom: 1, lastMidX: 0, lastMidY: 0 });
  const hoverNodeRef = useRef<SimNode | null>(null);
  const scheduleRenderRef = useRef<() => void>(() => {});
  const labelWidthCacheRef = useRef<Map<string, number>>(new Map());

  // Build deterministic folder -> color map
  const folderColors = useMemo(() => {
    const map = new Map<string, string>();
    if (!data) return map;
    const counts = new Map<string, number>();
    for (const n of data.nodes) {
      if (n.type !== 'note') continue;
      const tf = topFolderOf(n);
      counts.set(tf, (counts.get(tf) || 0) + 1);
    }
    const sorted = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([f]) => f);
    sorted.forEach((folder, idx) => {
      map.set(folder, FOLDER_PALETTE[idx % FOLDER_PALETTE.length]);
    });
    return map;
  }, [data]);

  const folderLegend = useMemo(() => {
    return Array.from(folderColors.entries()).slice(0, 9);
  }, [folderColors]);

  // Direct DOM update for hover card — ZERO React re-renders on mouse move!
  const updateHoverCardDom = useCallback((hit: SimNode | null) => {
    const card = hoverCardRef.current;
    if (!card) return;
    if (!hit) {
      card.style.display = 'none';
      return;
    }
    card.style.display = 'block';
    if (hoverTitleRef.current) hoverTitleRef.current.textContent = hit.label;
    if (hoverMetaRef.current) {
      hoverMetaRef.current.textContent = `${hit.path || 'Nieistniejący link / Tag'} · ${hit.degree} połączeń`;
    }
  }, []);

  // Fast, zero-allocation force step using direct SimEdge pointers
  const stepPhysics = useCallback(
    (nodes: SimNode[], edges: SimEdge[], s: GraphSettings, alpha: number) => {
      const len = nodes.length;
      if (len === 0 || alpha <= 0.004) return;

      const repel = Math.max(4, s.repelStrength || 12) * 185 * alpha;
      const linkDist = Math.max(70, s.linkDistance || 125);
      const linkForce = Math.max(0.08, s.linkStrength || 0.45) * 0.14 * alpha;
      const centerForce = Math.max(0.004, (s.centerStrength || 0.22) * 0.018) * alpha;
      const sizeMult = Math.min(1.6, Math.max(0.65, s.nodeSizeMultiplier || 1));

      // 1. Repulsion + collision separation
      for (let i = 0; i < len; i++) {
        const a = nodes[i];
        a.vx -= a.x * centerForce;
        a.vy -= a.y * centerForce;
        const ra = a.baseRadius * sizeMult + 26;

        for (let j = i + 1; j < len; j++) {
          const b = nodes[j];
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let distSq = dx * dx + dy * dy;
          if (distSq > 900_000) continue;
          if (distSq < 0.01) {
            dx = (Math.random() - 0.5) * 2;
            dy = (Math.random() - 0.5) * 2;
            distSq = dx * dx + dy * dy;
          }

          const dist = Math.sqrt(distSq);
          const minDist = ra + b.baseRadius * sizeMult;

          let force = repel / (distSq + 120);
          if (dist < minDist) {
            force += ((minDist - dist) / minDist) * 3.2;
          }

          const inv = force / dist;
          const fx = dx * inv;
          const fy = dy * inv;
          a.vx -= fx;
          a.vy -= fy;
          b.vx += fx;
          b.vy += fy;
        }
      }

      // 2. Spring forces along edges (direct node references, no Map lookup)
      for (let i = 0; i < edges.length; i++) {
        const { a, b } = edges[i];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const desired = linkDist + Math.min(45, (a.degree + b.degree) * 1.1);
        const factor = ((dist - desired) * linkForce) / dist;
        const fx = dx * factor;
        const fy = dy * factor;
        a.vx += fx;
        a.vy += fy;
        b.vx -= fx;
        b.vy -= fy;
      }

      // 3. Integrate & damp
      const dragged = dragRef.current.mode === 'node' ? dragRef.current.node : null;
      for (let i = 0; i < len; i++) {
        const n = nodes[i];
        if (n === dragged) {
          n.vx = 0;
          n.vy = 0;
          continue;
        }
        n.vx *= 0.8;
        n.vy *= 0.8;
        n.x += n.vx > 32 ? 32 : n.vx < -32 ? -32 : n.vx;
        n.y += n.vy > 32 ? 32 : n.vy < -32 ? -32 : n.vy;
      }
    },
    [],
  );

  const fitToView = useCallback(() => {
    const nodes = simNodesRef.current;
    if (nodes.length === 0) return;

    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.x < minX) minX = n.x;
      if (n.x > maxX) maxX = n.x;
      if (n.y < minY) minY = n.y;
      if (n.y > maxY) maxY = n.y;
    }

    const { w, h } = canvasSizeRef.current;
    const pad = compact ? 55 : 90;
    const spanX = Math.max(120, maxX - minX);
    const spanY = Math.max(120, maxY - minY);
    const zoom = Math.max(
      0.18,
      Math.min(1.35, Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanY)),
    );
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;

    camRef.current = { x: -cx * zoom, y: -cy * zoom, zoom };
    scheduleRenderRef.current();
  }, [compact]);

  const fetchGraph = useCallback(
    async (override?: Partial<GraphSettings>) => {
      const s = { ...settings, ...override };
      const res = await api.getGraph({
        local: localPath,
        depth: localPath ? localDepth : undefined,
        showTags: s.showTags,
        showAttachments: s.showAttachments,
        hideUnresolved: s.hideUnresolved,
        showOrphans: s.showOrphans,
        search: s.search,
      });

      const effectiveSettings = { ...res.settings, ...s };
      setData(res);
      setSettings((prev) => prev || res.settings);

      // Arrange nodes in golden-angle spiral grouped by folder
      const sortedByFolder = [...res.nodes].sort(
        (a, b) => topFolderOf(a).localeCompare(topFolderOf(b)) || b.degree - a.degree,
      );
      const goldenAngle = Math.PI * (3 - Math.sqrt(5));
      const spacing = compact ? 52 : 68;

      const simNodes: SimNode[] = sortedByFolder.map((n, idx) => {
        const r = n.id === localPath ? 0 : Math.sqrt(idx + 1) * spacing;
        const theta = idx * goldenAngle;
        const shortLabel = n.label.length > 30 ? n.label.slice(0, 28) + '…' : n.label;
        return {
          ...n,
          topFolder: topFolderOf(n),
          baseRadius: calcBaseRadius(n.degree),
          shortLabel,
          labelWidth: 0,
          x: Math.cos(theta) * r,
          y: Math.sin(theta) * r,
          vx: 0,
          vy: 0,
        };
      });

      const nodeById = new Map<string, SimNode>();
      for (const n of simNodes) nodeById.set(n.id, n);

      const simEdges: SimEdge[] = [];
      const adj = new Map<string, Set<string>>();
      for (const e of res.edges) {
        const a = nodeById.get(e.source);
        const b = nodeById.get(e.target);
        if (!a || !b) continue;
        simEdges.push({ a, b });
        let sa = adj.get(a.id);
        if (!sa) {
          sa = new Set();
          adj.set(a.id, sa);
        }
        let sb = adj.get(b.id);
        if (!sb) {
          sb = new Set();
          adj.set(b.id, sb);
        }
        sa.add(b.id);
        sb.add(a.id);
      }

      // Pre-warm physics synchronously so graph opens already untangled
      let a = 1.0;
      const preTicks = res.nodes.length > 260 ? 60 : 95;
      for (let t = 0; t < preTicks; t++) {
        stepPhysics(simNodes, simEdges, effectiveSettings, a);
        a *= 0.982;
      }

      // Pre-sort descending by degree ONCE so label placement never re-sorts per frame!
      simNodes.sort((x, y) => y.degree - x.degree);

      simNodesRef.current = simNodes;
      simEdgesRef.current = simEdges;
      adjRef.current = adj;
      alphaRef.current = 0.18;
      hoverNodeRef.current = null;
      updateHoverCardDom(null);
      requestAnimationFrame(() => fitToView());
    },
    [localPath, localDepth, settings, compact, stepPhysics, fitToView, updateHoverCardDom],
  );

  useEffect(() => {
    fetchGraph();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localPath, localDepth, refreshKey]);

  const updateSetting = <K extends keyof GraphSettings>(key: K, val: GraphSettings[K]) => {
    setSettings((prev) => {
      if (!prev) return prev;
      const next = { ...prev, [key]: val };
      if (!compact) api.saveGraphSettings({ [key]: val }).catch(() => {});
      if (['showTags', 'showAttachments', 'hideUnresolved', 'showOrphans', 'search'].includes(key)) {
        fetchGraph({ [key]: val });
      } else {
        alphaRef.current = 0.55;
        scheduleRenderRef.current();
      }
      return next;
    });
  };

  // On-demand, batched high-speed Canvas renderer (0% CPU when idle!)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !data) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    let rafId = 0;
    let scheduled = false;

    const fontSize = compact ? 10.5 : 11.5;
    const normalFont = `500 ${fontSize}px -apple-system, BlinkMacSystemFont, sans-serif`;
    const hoverFont = `600 ${fontSize + 1}px -apple-system, BlinkMacSystemFont, sans-serif`;

    // Pre-measure label widths ONCE per font size (eliminates 200x measureText per frame!)
    const widthCache = labelWidthCacheRef.current;
    ctx.font = normalFont;
    for (const n of simNodesRef.current) {
      let tw = widthCache.get(n.shortLabel);
      if (tw === undefined) {
        tw = ctx.measureText(n.shortLabel).width;
        widthCache.set(n.shortLabel, tw);
      }
      n.labelWidth = tw;
    }

    const isDark = theme === 'dark';
    const edgeBase = isDark ? 'rgba(180,185,205,0.16)' : 'rgba(80,85,105,0.18)';
    const edgeDim = isDark ? 'rgba(150,150,160,0.045)' : 'rgba(100,100,110,0.055)';
    const edgeActive = '#a882ff';
    const textCol = isDark ? '#e4e4ec' : '#1f2328';
    const pillBg = isDark ? 'rgba(20, 20, 26, 0.84)' : 'rgba(255, 255, 255, 0.88)';
    const defaultFill = isDark ? '#9a9eb2' : '#6c7280';
    const unresolvedFill = isDark ? '#525565' : '#b5b8c2';
    const unresolvedStroke = isDark ? '#7a7e92' : '#8a8e9c';

    const getFill = (n: SimNode): string => {
      if (n.id === localPath) return '#7f6df2';
      if (n.type === 'tag') return '#34d399';
      if (n.type === 'unresolved') return unresolvedFill;
      if (n.type === 'attachment') return '#f59e0b';
      if (colorByFolder) return folderColors.get(n.topFolder) || '#7f6df2';
      return defaultFill;
    };

    const renderFrame = () => {
      scheduled = false;
      const nodes = simNodesRef.current;
      const edges = simEdgesRef.current;
      const adj = adjRef.current;
      const s = settings || data.settings;

      if (alphaRef.current > 0.005) {
        stepPhysics(nodes, edges, s, alphaRef.current);
        alphaRef.current *= dragRef.current.mode === 'node' ? 0.985 : 0.95;
      }

      const { w, h } = canvasSizeRef.current;
      ctx.clearRect(0, 0, w, h);

      const cam = camRef.current;
      const halfW = w * 0.5 + cam.x;
      const halfH = h * 0.5 + cam.y;
      const zoom = cam.zoom;
      const hovered = hoverNodeRef.current;
      const hoveredId = hovered ? hovered.id : null;
      const hoveredNeighbors = hoveredId ? adj.get(hoveredId) || null : null;

      const sizeMult = Math.min(1.6, Math.max(0.65, s.nodeSizeMultiplier || 1));
      const zoomScale = Math.min(1.5, Math.max(0.55, zoom));
      const lineMult = s.lineSizeMultiplier || 1;
      const showArrow = Boolean(s.showArrow);

      // ---- 1. Batched Edges (2 stroke() calls instead of N!) ----
      ctx.lineWidth = 0.9 * lineMult;
      ctx.strokeStyle = hoveredId || activeFolderFilter ? edgeDim : edgeBase;
      ctx.beginPath();
      const highlightEdges: SimEdge[] = [];
      const folderBaseEdges: SimEdge[] = [];

      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        const a = e.a;
        const b = e.b;
        const sax = halfW + a.x * zoom;
        const say = halfH + a.y * zoom;
        const sbx = halfW + b.x * zoom;
        const sby = halfH + b.y * zoom;

        // Fast viewport cull for edge bounding box
        if (
          (sax < -20 && sbx < -20) ||
          (sax > w + 20 && sbx > w + 20) ||
          (say < -20 && sby < -20) ||
          (say > h + 20 && sby > h + 20)
        ) {
          continue;
        }

        if (hoveredId && (a.id === hoveredId || b.id === hoveredId)) {
          highlightEdges.push(e);
          continue;
        }
        if (
          !hoveredId &&
          activeFolderFilter &&
          (a.topFolder === activeFolderFilter || b.topFolder === activeFolderFilter)
        ) {
          folderBaseEdges.push(e);
          continue;
        }

        ctx.moveTo(sax, say);
        ctx.lineTo(sbx, sby);
      }
      ctx.stroke();

      if (folderBaseEdges.length > 0) {
        ctx.strokeStyle = edgeBase;
        ctx.beginPath();
        for (let i = 0; i < folderBaseEdges.length; i++) {
          const { a, b } = folderBaseEdges[i];
          ctx.moveTo(halfW + a.x * zoom, halfH + a.y * zoom);
          ctx.lineTo(halfW + b.x * zoom, halfH + b.y * zoom);
        }
        ctx.stroke();
      }

      if (highlightEdges.length > 0) {
        ctx.strokeStyle = edgeActive;
        ctx.lineWidth = 1.8 * lineMult;
        ctx.beginPath();
        for (let i = 0; i < highlightEdges.length; i++) {
          const { a, b } = highlightEdges[i];
          ctx.moveTo(halfW + a.x * zoom, halfH + a.y * zoom);
          ctx.lineTo(halfW + b.x * zoom, halfH + b.y * zoom);
        }
        ctx.stroke();
      }

      // Optional directional arrows (batched)
      if (showArrow && (highlightEdges.length > 0 || zoom > 0.75)) {
        const arrowTarget = highlightEdges.length > 0 ? highlightEdges : edges;
        ctx.fillStyle = highlightEdges.length > 0 ? edgeActive : edgeBase;
        ctx.beginPath();
        const arrowScale = Math.min(1.4, Math.max(0.65, zoom));
        for (let i = 0; i < arrowTarget.length; i++) {
          const { a, b } = arrowTarget[i];
          const sax = halfW + a.x * zoom;
          const say = halfH + a.y * zoom;
          const sbx = halfW + b.x * zoom;
          const sby = halfH + b.y * zoom;
          if (sbx < -20 || sbx > w + 20 || sby < -20 || sby > h + 20) continue;
          const angle = Math.atan2(sby - say, sbx - sax);
          const br = b.baseRadius * sizeMult * arrowScale + 4;
          const tx = sbx - Math.cos(angle) * br;
          const ty = sby - Math.sin(angle) * br;
          ctx.moveTo(tx, ty);
          ctx.lineTo(tx - 6 * Math.cos(angle - 0.5), ty - 6 * Math.sin(angle - 0.5));
          ctx.lineTo(tx - 6 * Math.cos(angle + 0.5), ty - 6 * Math.sin(angle + 0.5));
          ctx.closePath();
        }
        ctx.fill();
      }

      // ---- 2. Batched Nodes by color + emphasis ----
      const dimBuckets = new Map<string, SimNode[]>();
      const emphBuckets = new Map<string, SimNode[]>();
      const unresolvedVisible: { sx: number; sy: number; r: number; emph: boolean }[] = [];

      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const sx = halfW + n.x * zoom;
        const sy = halfH + n.y * zoom;
        if (sx < -36 || sx > w + 36 || sy < -36 || sy > h + 36) continue;

        const emph = hoveredId
          ? n.id === hoveredId || Boolean(hoveredNeighbors?.has(n.id))
          : activeFolderFilter
            ? n.topFolder === activeFolderFilter
            : true;

        const fill = getFill(n);
        const map = emph ? emphBuckets : dimBuckets;
        let bucket = map.get(fill);
        if (!bucket) {
          bucket = [];
          map.set(fill, bucket);
        }
        bucket.push(n);

        if (n.type === 'unresolved') {
          unresolvedVisible.push({
            sx,
            sy,
            r: n.baseRadius * sizeMult * zoomScale,
            emph,
          });
        }
      }

      // Draw dimmed nodes first in one pass per color
      if (dimBuckets.size > 0) {
        ctx.globalAlpha = 0.14;
        dimBuckets.forEach((list, fill) => {
          ctx.fillStyle = fill;
          ctx.beginPath();
          for (let i = 0; i < list.length; i++) {
            const n = list[i];
            const sx = halfW + n.x * zoom;
            const sy = halfH + n.y * zoom;
            const r = n.baseRadius * sizeMult * zoomScale;
            ctx.moveTo(sx + r, sy);
            ctx.arc(sx, sy, r, 0, Math.PI * 2);
          }
          ctx.fill();
        });
        ctx.globalAlpha = 1;
      }

      // Draw emphasized nodes in one pass per color
      emphBuckets.forEach((list, fill) => {
        ctx.fillStyle = fill;
        ctx.beginPath();
        for (let i = 0; i < list.length; i++) {
          const n = list[i];
          const sx = halfW + n.x * zoom;
          const sy = halfH + n.y * zoom;
          const r = n.baseRadius * sizeMult * zoomScale * (n.id === hoveredId ? 1.25 : 1);
          ctx.moveTo(sx + r, sy);
          ctx.arc(sx, sy, r, 0, Math.PI * 2);
        }
        ctx.fill();
      });

      // Hovered node halo ring
      if (hovered) {
        const sx = halfW + hovered.x * zoom;
        const sy = halfH + hovered.y * zoom;
        const r = hovered.baseRadius * sizeMult * zoomScale + 5;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(168, 130, 255, 0.28)';
        ctx.fill();
      }

      if (unresolvedVisible.length > 0) {
        ctx.strokeStyle = unresolvedStroke;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = 0; i < unresolvedVisible.length; i++) {
          const u = unresolvedVisible[i];
          if (!u.emph) continue;
          ctx.moveTo(u.sx + u.r, u.sy);
          ctx.arc(u.sx, u.sy, u.r, 0, Math.PI * 2);
        }
        ctx.stroke();
      }

      // ---- 3. Zero-Overlap Labels (pre-sorted by degree, cached widths, no per-frame sort!) ----
      const placedBoxes: [number, number, number, number][] = [];
      const boxH = fontSize + 6;
      const padX = 5;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';

      const collides = (x1: number, y1: number, x2: number, y2: number) => {
        for (let i = 0; i < placedBoxes.length; i++) {
          const b = placedBoxes[i];
          if (x1 < b[2] && x2 > b[0] && y1 < b[3] && y2 > b[1]) return true;
        }
        return false;
      };

      // Draw hovered node label FIRST (always guaranteed visible!)
      if (hovered) {
        const sx = halfW + hovered.x * zoom;
        const sy = halfH + hovered.y * zoom;
        const r = hovered.baseRadius * sizeMult * zoomScale;
        ctx.font = hoverFont;
        const tw = ctx.measureText(hovered.label).width;
        const x1 = sx - tw / 2 - padX;
        const y1 = sy + r + 5;
        const x2 = sx + tw / 2 + padX;
        const y2 = y1 + boxH;
        placedBoxes.push([x1, y1, x2, y2]);

        ctx.fillStyle = pillBg;
        ctx.beginPath();
        ctx.roundRect(x1, y1 - 1, x2 - x1, boxH, 4);
        ctx.fill();
        ctx.fillStyle = '#c4b5fd';
        ctx.fillText(hovered.label, sx, y1 + 2);
      }

      // Draw remaining labels using pre-cached font & widths
      ctx.font = normalFont;
      const maxLabels = compact ? 24 : 55;
      for (let i = 0; i < nodes.length && placedBoxes.length < maxLabels; i++) {
        const n = nodes[i];
        if (n.id === hoveredId) continue;

        const isNeighbor = Boolean(hoveredId && hoveredNeighbors?.has(n.id));
        if (hoveredId && !isNeighbor) continue;
        if (!hoveredId && activeFolderFilter && n.topFolder !== activeFolderFilter) continue;

        if (!hoveredId && !activeFolderFilter && !compact) {
          if (zoom < 0.45 && n.degree < 5) continue;
          if (zoom < 0.72 && n.degree < 2) continue;
        }

        const sx = halfW + n.x * zoom;
        const sy = halfH + n.y * zoom;
        if (sx < -80 || sx > w + 80 || sy < -30 || sy > h + 30) continue;

        const r = n.baseRadius * sizeMult * zoomScale;
        const tw = n.labelWidth;
        const x1 = sx - tw / 2 - padX;
        const y1 = sy + r + 5;
        const x2 = sx + tw / 2 + padX;
        const y2 = y1 + boxH;

        if (collides(x1 - 4, y1 - 2, x2 + 4, y2 + 2)) continue;
        placedBoxes.push([x1, y1, x2, y2]);

        if (isNeighbor || n.degree >= 4) {
          ctx.fillStyle = pillBg;
          ctx.beginPath();
          ctx.roundRect(x1, y1 - 1, x2 - x1, boxH, 4);
          ctx.fill();
        }

        ctx.fillStyle = textCol;
        ctx.fillText(n.shortLabel, sx, y1 + 2);
      }

      // Only keep running rAF while physics is still cooling!
      if (alphaRef.current > 0.005) {
        scheduleRender();
      }
    };

    const scheduleRender = () => {
      if (scheduled) return;
      scheduled = true;
      rafId = requestAnimationFrame(renderFrame);
    };

    scheduleRenderRef.current = scheduleRender;

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const w = parent.clientWidth || 800;
      const h = parent.clientHeight || 600;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvasSizeRef.current = { w, h };
      canvas.width = Math.max(1, Math.floor(w * dpr));
      canvas.height = Math.max(1, Math.floor(h * dpr));
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      scheduleRender();
    };
    resize();
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    scheduleRender();
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [data, settings, theme, localPath, compact, colorByFolder, folderColors, activeFolderFilter, stepPhysics]);

  const getLocalPoint = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const { w, h } = canvasSizeRef.current;
    const scaleX = rect.width > 0 ? w / rect.width : 1;
    const scaleY = rect.height > 0 ? h / rect.height : 1;
    return {
      lx: (clientX - rect.left) * scaleX,
      ly: (clientY - rect.top) * scaleY,
    };
  };

  const screenToWorld = (clientX: number, clientY: number) => {
    const { lx, ly } = getLocalPoint(clientX, clientY);
    const { w, h } = canvasSizeRef.current;
    const cam = camRef.current;
    return {
      x: (lx - w * 0.5 - cam.x) / cam.zoom,
      y: (ly - h * 0.5 - cam.y) / cam.zoom,
    };
  };

  const findNodeAt = (wx: number, wy: number): SimNode | null => {
    const nodes = simNodesRef.current;
    const sizeMult = Math.min(1.6, Math.max(0.65, settings?.nodeSizeMultiplier || 1));
    const hitPad = 7 / Math.max(0.35, camRef.current.zoom);
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const r = n.baseRadius * sizeMult + hitPad;
      const dx = wx - n.x;
      const dy = wy - n.y;
      if (dx * dx + dy * dy <= r * r) return n;
    }
    return null;
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    const w = screenToWorld(e.clientX, e.clientY);
    const hit = findNodeAt(w.x, w.y);
    dragRef.current = {
      mode: hit ? 'node' : 'pan',
      node: hit,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
    };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    const d = dragRef.current;
    if (d.mode === 'pan') {
      const cssZoom = parseFloat(document.documentElement.style.zoom || '1') || 1;
      const dx = (e.clientX - d.startX) / cssZoom;
      const dy = (e.clientY - d.startY) / cssZoom;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) d.moved = true;
      camRef.current.x += dx;
      camRef.current.y += dy;
      d.startX = e.clientX;
      d.startY = e.clientY;
      scheduleRenderRef.current();
    } else if (d.mode === 'node' && d.node) {
      const w = screenToWorld(e.clientX, e.clientY);
      if (Math.abs(e.clientX - d.startX) > 3 || Math.abs(e.clientY - d.startY) > 3) {
        d.moved = true;
      }
      d.node.x = w.x;
      d.node.y = w.y;
      alphaRef.current = Math.max(alphaRef.current, 0.28);
      scheduleRenderRef.current();
    } else {
      const w = screenToWorld(e.clientX, e.clientY);
      const hit = findNodeAt(w.x, w.y);
      if (hit !== hoverNodeRef.current) {
        hoverNodeRef.current = hit;
        updateHoverCardDom(hit);
        if (canvasRef.current) {
          canvasRef.current.style.cursor = hit ? 'pointer' : 'grab';
        }
        scheduleRenderRef.current();
      }
    }
  };

  const handleMouseUp = () => {
    const d = dragRef.current;
    if (d.mode === 'node' && d.node && !d.moved && d.node.path) {
      onOpenFile(d.node.path);
    }
    dragRef.current = { mode: 'none', node: null, startX: 0, startY: 0, moved: false };
  };

  const handleMouseLeave = () => {
    handleMouseUp();
    if (hoverNodeRef.current) {
      hoverNodeRef.current = null;
      updateHoverCardDom(null);
      scheduleRenderRef.current();
    }
  };

  // Zoom smoothly toward mouse cursor!
  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    const oldZoom = camRef.current.zoom;
    const nextZoom = Math.max(0.15, Math.min(4.5, oldZoom * factor));
    if (nextZoom === oldZoom) return;

    const { lx, ly } = getLocalPoint(e.clientX, e.clientY);
    const { w, h } = canvasSizeRef.current;
    const cx = lx - w * 0.5;
    const cy = ly - h * 0.5;
    const ratio = nextZoom / oldZoom;
    camRef.current.x = cx - (cx - camRef.current.x) * ratio;
    camRef.current.y = cy - (cy - camRef.current.y) * ratio;
    camRef.current.zoom = nextZoom;
    scheduleRenderRef.current();
  };

  // Multi-touch support for Phone & Tablet (1-finger pan/node drag, 2-finger pinch-to-zoom + pan)
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY) || 1;
      touchPinchRef.current = {
        active: true,
        startDist: dist,
        startZoom: camRef.current.zoom,
        lastMidX: (t0.clientX + t1.clientX) / 2,
        lastMidY: (t0.clientY + t1.clientY) / 2,
      };
      dragRef.current = { mode: 'none', node: null, startX: 0, startY: 0, moved: true };
    } else if (e.touches.length === 1) {
      touchPinchRef.current.active = false;
      const t = e.touches[0];
      const w = screenToWorld(t.clientX, t.clientY);
      const hit = findNodeAt(w.x, w.y);
      hoverNodeRef.current = hit;
      updateHoverCardDom(hit);
      scheduleRenderRef.current();
      dragRef.current = {
        mode: hit ? 'node' : 'pan',
        node: hit,
        startX: t.clientX,
        startY: t.clientY,
        moved: false,
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && touchPinchRef.current.active) {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY) || 1;
      const midX = (t0.clientX + t1.clientX) / 2;
      const midY = (t0.clientY + t1.clientY) / 2;
      const p = touchPinchRef.current;

      const nextZoom = Math.max(0.15, Math.min(4.5, p.startZoom * (dist / p.startDist)));
      const { lx, ly } = getLocalPoint(midX, midY);
      const { w, h } = canvasSizeRef.current;
      const cx = lx - w * 0.5;
      const cy = ly - h * 0.5;
      const oldZoom = camRef.current.zoom;
      const ratio = nextZoom / oldZoom;
      camRef.current.x = cx - (cx - camRef.current.x) * ratio + (midX - p.lastMidX);
      camRef.current.y = cy - (cy - camRef.current.y) * ratio + (midY - p.lastMidY);
      camRef.current.zoom = nextZoom;
      p.lastMidX = midX;
      p.lastMidY = midY;
      scheduleRenderRef.current();
      return;
    }

    if (e.touches.length === 1) {
      const t = e.touches[0];
      const d = dragRef.current;
      if (d.mode === 'pan') {
        const dx = t.clientX - d.startX;
        const dy = t.clientY - d.startY;
        if (Math.abs(dx) > 6 || Math.abs(dy) > 6) d.moved = true;
        camRef.current.x += dx;
        camRef.current.y += dy;
        d.startX = t.clientX;
        d.startY = t.clientY;
        scheduleRenderRef.current();
      } else if (d.mode === 'node' && d.node) {
        if (Math.abs(t.clientX - d.startX) > 8 || Math.abs(t.clientY - d.startY) > 8) {
          d.moved = true;
        }
        const w = screenToWorld(t.clientX, t.clientY);
        d.node.x = w.x;
        d.node.y = w.y;
        alphaRef.current = Math.max(alphaRef.current, 0.28);
        scheduleRenderRef.current();
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (e.touches.length === 0) {
      const d = dragRef.current;
      if (!touchPinchRef.current.active && d.mode === 'node' && d.node && !d.moved && d.node.path) {
        onOpenFile(d.node.path);
      }
      touchPinchRef.current.active = false;
      dragRef.current = { mode: 'none', node: null, startX: 0, startY: 0, moved: false };
    } else if (e.touches.length === 1) {
      touchPinchRef.current.active = false;
      const t = e.touches[0];
      dragRef.current = { mode: 'pan', node: null, startX: t.clientX, startY: t.clientY, moved: true };
    }
  };

  return (
    <div className="graph-container">
      <canvas
        ref={canvasRef}
        style={{ touchAction: 'none' }}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseLeave}
        onWheel={handleWheel}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
      />

      {compact ? (
        <div
          style={{
            position: 'absolute',
            top: 6,
            right: 6,
            display: 'flex',
            gap: 4,
            background: 'var(--background-secondary)',
            padding: '2px 6px',
            borderRadius: 6,
            border: '1px solid var(--background-modifier-border)',
            fontSize: 11,
            alignItems: 'center',
          }}
        >
          <span>Głębokość:</span>
          {[1, 2].map((d) => (
            <button
              key={d}
              className={`icon-btn ${localDepth === d ? 'active' : ''}`}
              style={{ width: 20, height: 20, fontSize: 11 }}
              onClick={() => setLocalDepth(d)}
            >
              {d}
            </button>
          ))}
        </div>
      ) : (
        <>
          {/* Top-left floating toolbar */}
          <div style={{ position: 'absolute', top: 12, left: 12, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button className="btn" onClick={fitToView} title="Dopasuj cały graf do ekranu">
              <Maximize2 size={13} /> Dopasuj
            </button>
            <button
              className="btn"
              onClick={() => {
                camRef.current.zoom = Math.min(4.5, camRef.current.zoom * 1.25);
                scheduleRenderRef.current();
              }}
              title="Przybliż"
            >
              <ZoomIn size={13} />
            </button>
            <button
              className="btn"
              onClick={() => {
                camRef.current.zoom = Math.max(0.15, camRef.current.zoom * 0.8);
                scheduleRenderRef.current();
              }}
              title="Oddal"
            >
              <ZoomOut size={13} />
            </button>
            <button
              className="btn"
              onClick={() => {
                alphaRef.current = 0.75;
                scheduleRenderRef.current();
              }}
              title="Przelicz rozłożenie węzłów"
            >
              <RefreshCw size={13} /> Rozłóż
            </button>
            <button
              className={`btn ${showControls ? 'btn-accent' : ''}`}
              onClick={() => setShowControls((v) => !v)}
            >
              <SlidersHorizontal size={13} /> Ustawienia
            </button>
          </div>

          {/* Bottom-left Folder Legend (clickable filter!) */}
          {colorByFolder && folderLegend.length > 0 && (
            <div
              style={{
                position: 'absolute',
                bottom: 12,
                left: 12,
                display: 'flex',
                flexWrap: 'wrap',
                gap: 6,
                maxWidth: '65%',
                background: 'var(--background-secondary)',
                border: '1px solid var(--background-modifier-border)',
                borderRadius: 8,
                padding: '6px 10px',
                fontSize: 11.5,
              }}
            >
              {folderLegend.map(([folder, col]) => {
                const active = activeFolderFilter === folder;
                return (
                  <button
                    key={folder}
                    onClick={() => setActiveFolderFilter(active ? null : folder)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      border: active ? `1px solid ${col}` : '1px solid transparent',
                      background: active ? 'var(--background-modifier-hover)' : 'transparent',
                      color: 'var(--text-normal)',
                      borderRadius: 99,
                      padding: '2px 7px',
                      cursor: 'pointer',
                      fontSize: 11.5,
                      opacity: activeFolderFilter && !active ? 0.4 : 1,
                    }}
                  >
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        background: col,
                      }}
                    />
                    {folder}
                  </button>
                );
              })}
            </div>
          )}

          {/* Bottom-right Hovered Node Info (updated via DOM ref — 0 React re-renders!) */}
          <div
            ref={hoverCardRef}
            style={{
              display: 'none',
              position: 'absolute',
              bottom: 12,
              right: 12,
              background: 'var(--background-secondary)',
              border: '1px solid var(--background-modifier-border)',
              borderRadius: 8,
              padding: '7px 11px',
              fontSize: 12,
              maxWidth: 300,
              pointerEvents: 'none',
            }}
          >
            <div ref={hoverTitleRef} style={{ fontWeight: 600 }} />
            <div ref={hoverMetaRef} style={{ color: 'var(--text-muted)', fontSize: 11 }} />
          </div>

          {showControls && settings && (
            <div className="graph-controls">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <strong>Ustawienia grafu</strong>
                <button className="icon-btn" onClick={() => setShowControls(false)}>
                  <X size={14} />
                </button>
              </div>

              <div style={{ marginBottom: 8 }}>
                <input
                  className="property-input"
                  placeholder="Filtruj węzły..."
                  value={settings.search}
                  onChange={(e) => updateSetting('search', e.target.value)}
                />
              </div>

              <label className="graph-control-row">
                <span>Koloruj wg folderów</span>
                <input
                  type="checkbox"
                  checked={colorByFolder}
                  onChange={(e) => setColorByFolder(e.target.checked)}
                />
              </label>
              <label className="graph-control-row">
                <span>Pokaż tagi</span>
                <input
                  type="checkbox"
                  checked={settings.showTags}
                  onChange={(e) => updateSetting('showTags', e.target.checked)}
                />
              </label>
              <label className="graph-control-row">
                <span>Pokaż załączniki</span>
                <input
                  type="checkbox"
                  checked={settings.showAttachments}
                  onChange={(e) => updateSetting('showAttachments', e.target.checked)}
                />
              </label>
              <label className="graph-control-row">
                <span>Pokaż osierocone</span>
                <input
                  type="checkbox"
                  checked={settings.showOrphans}
                  onChange={(e) => updateSetting('showOrphans', e.target.checked)}
                />
              </label>
              <label className="graph-control-row">
                <span>Ukryj nieistniejące linki</span>
                <input
                  type="checkbox"
                  checked={settings.hideUnresolved}
                  onChange={(e) => updateSetting('hideUnresolved', e.target.checked)}
                />
              </label>
              <label className="graph-control-row">
                <span>Strzałki kierunku</span>
                <input
                  type="checkbox"
                  checked={settings.showArrow}
                  onChange={(e) => updateSetting('showArrow', e.target.checked)}
                />
              </label>

              <hr style={{ border: 'none', borderTop: '1px solid var(--background-modifier-border)', margin: '8px 0' }} />

              <div className="graph-control-row">
                <span>Odpychanie ({settings.repelStrength})</span>
                <input
                  type="range"
                  min={4}
                  max={28}
                  step={1}
                  value={settings.repelStrength}
                  onChange={(e) => updateSetting('repelStrength', Number(e.target.value))}
                />
              </div>
              <div className="graph-control-row">
                <span>Odstęp połączeń ({settings.linkDistance})</span>
                <input
                  type="range"
                  min={70}
                  max={260}
                  step={10}
                  value={settings.linkDistance}
                  onChange={(e) => updateSetting('linkDistance', Number(e.target.value))}
                />
              </div>
              <div className="graph-control-row">
                <span>Rozmiar węzłów</span>
                <input
                  type="range"
                  min={0.65}
                  max={1.6}
                  step={0.05}
                  value={Math.min(1.6, settings.nodeSizeMultiplier)}
                  onChange={(e) => updateSetting('nodeSizeMultiplier', Number(e.target.value))}
                />
              </div>

              <div style={{ marginTop: 8, fontSize: 11.5, color: 'var(--text-faint)' }}>
                Węzły: {data?.nodes.length || 0} · Połączenia: {data?.edges.length || 0}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
