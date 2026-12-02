import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  fetchApplication,
  patchResponses,
  startApplication,
  submitApplication,
} from '../../api/client';
import { keepEssay } from '../../api/client';
import type { ApplicationView } from '../../api/client';
import { questionByKey } from '@rp2/shared';

const KEY = ['application'] as const;

export function useApplication() {
  return useQuery({ queryKey: KEY, queryFn: fetchApplication });
}

export function useSaveResponses() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (responses: Record<string, unknown>) => patchResponses(responses),
    onSuccess: (result, variables) => {
      qc.setQueryData<ApplicationView>(KEY, (prev) =>
        prev
          ? {
              ...prev,
              responses: { ...prev.responses, ...variables },
              updatedAt: result.updatedAt,
            }
          : prev,
      );
      // Saving an essay also updates the server-kept essay_choices record
      // ("write a new answer"), which only a refetch brings back.
      if (Object.keys(variables).some((k) => questionByKey(k)?.reusable)) {
        void qc.invalidateQueries({ queryKey: KEY });
      }
    },
  });
}

export function useSubmitApplication() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: submitApplication,
    onSuccess: (result) => {
      qc.setQueryData<ApplicationView>(KEY, (prev) =>
        prev ? { ...prev, status: result.status, submittedAt: result.submittedAt } : prev,
      );
    },
  });
}

/** Start the open term's application; the view it returns replaces the cache. */
export function useStartApplication() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: startApplication,
    onSuccess: (view) => {
      qc.setQueryData<ApplicationView>(KEY, view);
      void qc.invalidateQueries({ queryKey: ['files'] });
    },
  });
}

/** Keep an earlier essay answer; the server copies the text across. */
export function useKeepEssay() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (key: string) => keepEssay(key),
    onSuccess: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}
