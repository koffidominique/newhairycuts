import type { HairyCutDatabase } from '../types/domain';

export interface NeonStateResult {
  connected: boolean;
  payload: HairyCutDatabase | null;
  updatedAt: string | null;
}

export async function fetchNeonState(authToken?: string | null): Promise<NeonStateResult> {
  try {
    const res = await fetch('/api/state', {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      },
    });
    if (!res.ok) {
      return { connected: false, payload: null, updatedAt: null };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      payload?: HairyCutDatabase | null;
      updatedAt?: string | null;
    };
    if (!data.ok) {
      return { connected: false, payload: null, updatedAt: null };
    }
    return {
      connected: true,
      payload: data.payload ?? null,
      updatedAt: data.updatedAt ?? null,
    };
  } catch {
    return { connected: false, payload: null, updatedAt: null };
  }
}

export async function pushNeonState(db: HairyCutDatabase, authToken?: string | null): Promise<boolean> {
  try {
    const res = await fetch('/api/state', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'hairycut-app',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      },
      body: JSON.stringify(db),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: boolean };
    return Boolean(data.ok);
  } catch {
    return false;
  }
}

export interface NeonSummary {
  connected: boolean;
  schema: string;
  tableCount: number;
  updatedAt: string | null;
  counts: Record<string, number>;
}

export async function fetchNeonSummary(authToken?: string | null): Promise<NeonSummary | null> {
  try {
    const res = await fetch('/api/neon/summary', {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<NeonSummary> & { ok?: boolean };
    if (!data.ok || !data.connected) return null;
    return {
      connected: true,
      schema: data.schema ?? 'hairycut_app',
      tableCount: data.tableCount ?? 0,
      updatedAt: data.updatedAt ?? null,
      counts: data.counts ?? {},
    };
  } catch {
    return null;
  }
}

