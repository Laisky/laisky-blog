import { useEffect, useState } from 'react';
import { runAsyncWork } from './asyncWork.js';
import { reportFailure } from './failureReport.js';

/** Own public navigation reads, with bounded work, visible failure and cancellation on unmount. */
export function usePublicNavigationData(load, operation, level = 'warning') {
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new globalThis.AbortController();
    let active = true;
    runAsyncWork(() => load(controller.signal), { signal: controller.signal })
      .then((value) => {
        if (active) setResult({ load, attempt, data: value, failed: false });
      })
      .catch((error) => {
        if (!active || controller.signal.aborted) return;
        controller.abort();
        setResult((previous) => ({ load, attempt, data: previous?.load === load ? previous.data : [], failed: true }));
        reportFailure(operation, error, level);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [attempt, load, operation, level]);
  const sameLoad = result?.load === load;
  const current = sameLoad && result.attempt === attempt;
  return {
    data: sameLoad ? result.data : [],
    loading: !current,
    failed: current && result.failed,
    retry: () => setAttempt((value) => value + 1),
  };
}
