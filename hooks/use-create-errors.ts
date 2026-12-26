import { useCallback, useState } from 'react';

import type { FormErrors } from '@/lib/create-save-plan';

/** What is wrong with the form. Each message goes as soon as its field changes. */
export function useCreateErrors() {
  const [errors, setErrors] = useState<FormErrors>({});
  const clear = useCallback(
    (field: keyof FormErrors) => setErrors((current) => ({ ...current, [field]: undefined })),
    []
  );
  const clearAll = useCallback(() => setErrors({}), []);

  return {
    clearAll,
    clearCode: useCallback(() => clear('expectedQrPayload'), [clear]),
    clearLabel: useCallback(() => clear('label'), [clear]),
    clearSchedule: useCallback(() => clear('schedule'), [clear]),
    clearWindow: useCallback(() => clear('gracePeriodSeconds'), [clear]),
    errors,
    setErrors,
  };
}
