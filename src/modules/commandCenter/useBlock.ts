import { useCallback, useEffect, useState } from 'react';

export type Block<T> = {
  /** Donnée affichable : celle demandée, sinon la précédente (`stale`) le temps du chargement. */
  data: T | null; stale: boolean; loading: boolean; error: string | null; reload: () => void;
};
/** Chargement d'un bloc. Une réponse qui ne correspond plus à la demande est ignorée. */
export function useBlock<T>(key: string, load: () => Promise<T>, enabled = true): Block<T> {
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null }>({ key: '', data: null, error: null });
  const [tick, setTick] = useState(0), [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setBusy(true);
    load().then(
      (data) => { if (live) { setState({ key, data, error: null }); setBusy(false); } },
      (e: unknown) => { if (live) { setState({ key, data: null, error: e instanceof Error ? e.message : 'Chargement impossible' }); setBusy(false); } },
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick, enabled]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const current = state.key === key;
  return { data: state.data, stale: state.data !== null && !current, loading: busy || !current, error: current && !busy ? state.error : null, reload };
}
