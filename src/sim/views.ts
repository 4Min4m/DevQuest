/**
 * Read-only views of the simulated world for the panel next to the terminal: a chart of a PromQL
 * query and topology diagrams. View models are plain data computed from `SimState`; the simulators
 * that own the data register their builders here (through their pack), the UI only draws.
 */
import { isPackLoaded, PackId } from './registry';
import type { SimState } from './state';

export type Status = 'ok' | 'warn' | 'bad' | 'off';

export interface TopoNode {
  id: string;
  label: string;
  /** Short type shown above the label: "Pod", "Service", "subnet"... */
  kind: string;
  /** Column, left to right. */
  layer: number;
  status?: Status;
  /** One line of detail under the label (image, IP, reason). */
  detail?: string;
}

export interface TopoEdge {
  from: string;
  to: string;
  /** Broken or missing link (an ingress backend that does not exist). */
  dashed?: boolean;
}

/** One diagram: a namespace, a VPC, the Docker host. */
export interface TopoSection {
  title: string;
  /** Column headings, one per layer. */
  layers: string[];
  nodes: TopoNode[];
  edges: TopoEdge[];
}

export interface Series {
  label: string;
  points: [t: number, v: number][];
}

export interface ChartData {
  series: Series[];
  /** Series left out because a chart reads at most eight. */
  hidden: number;
  error?: string;
}

interface ViewBase {
  id: string;
  title: string;
  icon: string;
  /** Whether the state has anything to show. */
  available(state: SimState): boolean;
}

export interface TopologyView extends ViewBase {
  kind: 'topology';
  build(state: SimState): TopoSection[];
}

export interface ChartView extends ViewBase {
  kind: 'chart';
  /** Evaluate `query` over the last `rangeSec` seconds. */
  range(state: SimState, query: string, rangeSec: number): ChartData;
  /** Queries to offer as a starting point. */
  suggestions(state: SimState): string[];
}

export type View = TopologyView | ChartView;

const views: { pack: PackId; view: View }[] = [];

/** Called by a pack when it loads. */
export function registerView(pack: PackId, view: View): void {
  if (!views.some((v) => v.view.id === view.id)) views.push({ pack, view });
}

/** Every registered view and the pack that drew it (the catalog lists them). */
export function allViews(): { pack: PackId; view: View }[] {
  return [...views];
}

/** The views that have something to show for this state. */
export function viewsFor(state: SimState): View[] {
  return views.filter((v) => isPackLoaded(v.pack) && v.view.available(state)).map((v) => v.view);
}

/** Edge endpoints must exist; duplicates are dropped. Builders pass their raw lists through this. */
export function section(title: string, layers: string[], nodes: TopoNode[], edges: TopoEdge[]): TopoSection {
  const ids = new Set(nodes.map((n) => n.id));
  const seen = new Set<string>();
  const kept = edges.filter((e) => {
    const key = `${e.from}>${e.to}`;
    if (!ids.has(e.from) || !ids.has(e.to) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { title, layers, nodes, edges: kept };
}
