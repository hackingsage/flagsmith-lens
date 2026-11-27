// Pure logic with no `vscode` import, so it can be unit tested with plain Node.

export interface Project { id: number; name: string; organisation?: number }
export interface Environment { id: number; name: string; api_key: string }
export interface Feature { id: number; name: string; description?: string | null; type?: string }
export interface FeatureState {
  id: number;
  feature: number;
  enabled: boolean;
  feature_state_value: unknown;
}

export interface Snapshot {
  project: Project;
  environments: Environment[];
  features: Feature[];
  /** key: `${environmentId}:${featureId}` */
  states: Map<string, FeatureState>;
}

type FetchFn = typeof fetch;

/** Accepts `http://host:8000`, `http://host:8000/`, or `.../api/v1` and returns `.../api/v1`. */
export function normalizeApiUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, '');
  return /\/api\/v1$/.test(trimmed) ? trimmed : `${trimmed}/api/v1`;
}

/** Dashboard root for a self-hosted or SaaS API URL. */
export function dashboardUrl(apiUrl: string): string {
  const api = normalizeApiUrl(apiUrl);
  if (api === 'https://api.flagsmith.com/api/v1') return 'https://app.flagsmith.com';
  return api.replace(/\/api\/v1$/, '');
}

export class FlagsmithError extends Error {
  constructor(message: string, public status?: number) { super(message); }
}

export class FlagsmithClient {
  private readonly base: string;

  constructor(apiUrl: string, private readonly apiKey: string, private readonly fetchFn: FetchFn = fetch) {
    this.base = normalizeApiUrl(apiUrl);
  }

  private async request<T>(pathOrUrl: string, init: RequestInit = {}): Promise<T> {
    const url = pathOrUrl.startsWith('http') ? pathOrUrl : this.base + pathOrUrl;
    let res: Response;
    try {
      res = await this.fetchFn(url, {
        ...init,
        headers: { Authorization: `Api-Key ${this.apiKey}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
      });
    } catch (e) {
      throw new FlagsmithError(`Cannot reach Flagsmith at ${this.base} (${(e as Error).message})`);
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new FlagsmithError(`Flagsmith ${init.method ?? 'GET'} ${url} failed: ${res.status} ${body.slice(0, 200)}`, res.status);
    }
    return (res.status === 204 ? undefined : await res.json()) as T;
  }

  /** Follows DRF pagination (`{results, next}`) and also accepts plain arrays. */
  private async list<T>(path: string): Promise<T[]> {
    const out: T[] = [];
    let next: string | null = path;
    for (let page = 0; next && page < 100; page++) {
      const data: T[] | { results: T[]; next: string | null } = await this.request(next);
      if (Array.isArray(data)) return out.concat(data);
      out.push(...data.results);
      next = data.next;
    }
    return out;
  }

  projects() { return this.list<Project>('/projects/'); }
  environments(projectId: number) { return this.list<Environment>(`/environments/?project=${projectId}`); }
  features(projectId: number) { return this.list<Feature>(`/projects/${projectId}/features/`); }

  /** Environment-default states only (no segment or identity overrides). */
  async featureStates(envKey: string): Promise<FeatureState[]> {
    const raw = await this.list<Record<string, unknown>>(`/environments/${envKey}/featurestates/`);
    return raw
      .filter((s) => s.identity == null && s.feature_segment == null)
      .map((s) => ({
        id: s.id as number,
        feature: typeof s.feature === 'object' && s.feature ? (s.feature as { id: number }).id : (s.feature as number),
        enabled: Boolean(s.enabled),
        feature_state_value: s.feature_state_value,
      }));
  }

  // shortcut: uses the v1 feature-state endpoint, environments with Feature Versioning v2 reject this; switch to /api/__future__ if needed.
  setEnabled(envKey: string, stateId: number, enabled: boolean) {
    return this.request(`/environments/${envKey}/featurestates/${stateId}/`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    });
  }

  createFeature(projectId: number, name: string, description = 'Created from VS Code by Flagsmith Lens') {
    return this.request<Feature>(`/projects/${projectId}/features/`, {
      method: 'POST',
      body: JSON.stringify({ name, description, default_enabled: false }),
    });
  }

  async snapshot(project: Project): Promise<Snapshot> {
    const [environments, features] = await Promise.all([this.environments(project.id), this.features(project.id)]);
    const states = new Map<string, FeatureState>();
    const perEnv = await Promise.all(environments.map((e) => this.featureStates(e.api_key)));
    environments.forEach((env, i) => perEnv[i].forEach((s) => states.set(`${env.id}:${s.feature}`, s)));
    return { project, environments, features, states };
  }
}

export interface FlagRef { name: string; index: number; length: number }

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Finds quoted string literals ("x", 'x', `x`) whose content is exactly a known flag name. */
export function findFlagRefs(text: string, names: string[]): FlagRef[] {
  if (names.length === 0) return [];
  const alt = [...names].sort((a, b) => b.length - a.length).map(escapeRe).join('|');
  const re = new RegExp(`(["'\`])(${alt})\\1`, 'g');
  const refs: FlagRef[] = [];
  for (const m of text.matchAll(re)) refs.push({ name: m[2], index: m.index! + 1, length: m[2].length });
  return refs;
}

// Flag-reading calls across Flagsmith SDKs (JS, Node, Python, Go, Java, Flutter, React).
const SDK_CALL = /\b(?:hasFeature|isFeatureEnabled|is_feature_enabled|getValue|getFeatureValue|get_feature_value|getFlag|get_flag|IsFeatureEnabled|GetFeatureValue)\s*\(\s*(["'`])([A-Za-z0-9_.:\-]+)\1/g;

/** Flag keys passed to SDK calls that do not exist in the project (typos, deleted flags). */
export function findMissingFlagRefs(text: string, names: Set<string>): FlagRef[] {
  // Names like getValue() are common outside Flagsmith, so only check files that mention it.
  if (!/flagsmith/i.test(text)) return [];
  const refs: FlagRef[] = [];
  for (const m of text.matchAll(SDK_CALL)) {
    if (names.has(m[2])) continue;
    const index = m.index! + m[0].lastIndexOf(m[2]);
    refs.push({ name: m[2], index, length: m[2].length });
  }
  return refs;
}

/** True when toggling in this environment needs a confirmation. A broken pattern protects everything. */
export function isProtected(envName: string, pattern: string): boolean {
  if (!pattern) return false;
  try {
    return new RegExp(pattern, 'i').test(envName);
  } catch {
    return true;
  }
}

/** Flags defined in Flagsmith but never referenced in the scanned code. */
export function unusedFlags(features: Feature[], referenced: Set<string>): Feature[] {
  return features.filter((f) => !referenced.has(f.name));
}

export function formatValue(v: unknown, max = 24): string {
  if (v === null || v === undefined || v === '') return '';
  const s = typeof v === 'string' ? `"${v}"` : String(v);
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}
