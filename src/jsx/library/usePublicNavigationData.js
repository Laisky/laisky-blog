import { useEffect, useState } from 'react';
import { runAsyncWork } from './asyncWork.js';
import { reportFailure } from './failureReport.js';

/** Own public navigation reads, with bounded work, visible failure and cancellation on unmount. */
export function usePublicNavigationData(load, operation, level = 'warning') {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setLoading(true);
    setFailed(false);
    runAsyncWork(() => load(controller.signal), { signal: controller.signal })
      .then((value) => {
        if (active) setData(value);
      })
      .catch((error) => {
        if (!active || controller.signal.aborted) return;
        controller.abort();
        setFailed(true);
        reportFailure(operation, error, level);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [attempt, load, operation, level]);
  return { data, loading, failed, retry: () => setAttempt((value) => value + 1) };
}
