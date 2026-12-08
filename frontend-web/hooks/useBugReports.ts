import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  bugReportService,
  type BugReportCategory,
  type BugReportStatus,
  type NewBugReport,
} from "@/services/bugReportService";

const ADMIN_LIST_KEY = ["admin-bug-reports"] as const;

/** User side — files a single bug report. */
export function useReportBugMutation() {
  return useMutation({
    mutationFn: (input: NewBugReport) => bugReportService.submit(input),
  });
}

/** Admin side — the triage inbox. */
export function useAdminBugReports(filter: { category?: BugReportCategory | null; status?: BugReportStatus | null } = {}) {
  return useQuery({
    queryKey: [...ADMIN_LIST_KEY, filter.category ?? null, filter.status ?? null],
    queryFn: () => bugReportService.list(filter),
  });
}

export function useSetBugReportStatusMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status, adminNote }: { id: string; status: BugReportStatus; adminNote?: string | null }) =>
      bugReportService.setStatus(id, status, adminNote ?? null),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ADMIN_LIST_KEY });
    },
  });
}
