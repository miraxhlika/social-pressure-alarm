import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  GUEST_STORAGE_SCOPE,
  readScopedStorageValueForScope,
  removeScopedStorageValueForScope,
  writeScopedStorageValueForScope,
} from '@/lib/storage';

async function readinessKey(code: string) {
  return 'proof-test:' + await digestStringAsync(CryptoDigestAlgorithm.SHA256, code);
}

export function useProofReadiness(payload: string, scope = GUEST_STORAGE_SCOPE) {
  const code = payload.trim();
  const [result, setResult] = useState<{ code: string; scope: string; at: string | null }>();
  const revision = useRef(0);

  useEffect(() => {
    let current = true;
    const token = ++revision.current;
    setResult(undefined);
    if (!code) return;
    void readinessKey(code)
      .then(key => readScopedStorageValueForScope(key, scope))
      .then(({ value }) => {
        if (current && token === revision.current) setResult({ code, scope, at: value });
      })
      .catch(() => {});
    return () => { current = false; };
  }, [code, scope]);

  const recordTest = useCallback((matched: boolean) => {
    revision.current++;
    const at = matched ? new Date().toISOString() : null;
    setResult({ code, scope, at });
    // A storage failure must never interrupt the scanner or grant a live check-in.
    void readinessKey(code).then(async key => {
      if (at) await writeScopedStorageValueForScope(key, scope, at);
      else await removeScopedStorageValueForScope(key, scope);
    }).catch(() => {});
  }, [code, scope]);

  return {
    proofCodeVerifiedAt: result?.code === code && result.scope === scope ? result.at : null,
    recordTest,
  };
}
