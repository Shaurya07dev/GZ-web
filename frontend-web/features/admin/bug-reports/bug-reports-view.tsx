"use client";

import { useState } from "react";
import { Bug, Check, RotateCcw } from "lucide-react";
import { AdminDataTable, type AdminDataTableColumn } from "@/features/admin/admin-data-table";
import { Button } from "@/components/ui/button";
import { useAdminBugReports, useSetBugReportStatusMutation } from "@/hooks/useBugReports";
import { cn } from "@/lib/utils";
import {
  BUG_REPORT_CATEGORIES,
  BUG_REPORT_CATEGORY_LABEL,
  type BugReport,
  type BugReportCategory,
  type BugReportStatus,
} from "@/services/bugReportService";

const dateTime = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

const ROLE_LABEL: Record<string, string> = {
  customer: "Customer",
  artist: "Artist",
  aggregator: "Aggregator",
  admin: "Admin",
};

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "flex h-9 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        active ? "border-transparent bg-gold text-[#171310]" : "border-border text-foreground/80 hover:border-gold/50 hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

export function BugReportsView() {
  const [category, setCategory] = useState<BugReportCategory | null>(null);
  const [status, setStatus] = useState<BugReportStatus | null>("new");
  const { data, isPending, isError, refetch } = useAdminBugReports({ category, status });
  const setStatusMutation = useSetBugReportStatusMutation();

  const openByCategory = data?.openByCategory;
  const totalOpen = openByCategory ? Object.values(openByCategory).reduce((a, b) => a + b, 0) : 0;

  function cycle(current: BugReportStatus): BugReportStatus {
    // One-click progression: new → triaged → resolved → new.
    if (current === "new") return "triaged";
    if (current === "triaged") return "resolved";
    return "new";
  }

  function nextLabel(current: BugReportStatus): string {
    if (current === "new") return "Mark triaged";
    if (current === "triaged") return "Mark resolved";
    return "Reopen";
  }

  const columns: AdminDataTableColumn<BugReport>[] = [
    {
      key: "createdAt",
      header: "Received",
      render: (row) => <span className="text-sm whitespace-nowrap text-muted-foreground">{dateTime.format(new Date(row.createdAt))}</span>,
      sortable: true,
      sortValue: (row) => row.createdAt,
    },
    {
      key: "category",
      header: "Category",
      render: (row) => (
        <span className="inline-flex rounded-full border border-gold/40 bg-gold/10 px-2.5 py-0.5 text-xs font-medium text-gold-bright">
          {BUG_REPORT_CATEGORY_LABEL[row.category]}
        </span>
      ),
      sortable: true,
      sortValue: (row) => row.category,
    },
    {
      key: "from",
      header: "From",
      render: (row) => (
        <div className="min-w-0">
          {row.userEmail ? (
            <a href={`mailto:${row.userEmail}`} className="truncate text-sm text-gold-bright hover:underline">
              {row.userEmail}
            </a>
          ) : (
            <p className="text-sm text-muted-foreground">Anonymous</p>
          )}
          <p className="text-xs text-muted-foreground">{ROLE_LABEL[row.userRole ?? ""] ?? row.userRole ?? "—"}</p>
        </div>
      ),
    },
    {
      key: "description",
      header: "What happened",
      render: (row) => (
        <div className="max-w-lg space-y-1">
          <p className="text-sm whitespace-pre-line text-foreground">{row.description}</p>
          {row.pagePath && <p className="text-xs text-muted-foreground">On: {row.pagePath}</p>}
          {row.screenshotPath && (
            <a href={row.screenshotPath} target="_blank" rel="noopener noreferrer" className="text-xs text-gold-bright hover:underline">
              Screenshot ↗
            </a>
          )}
          {row.userAgent && (
            <p className="text-[11px] text-muted-foreground/70 truncate" title={row.userAgent}>
              {row.userAgent}
            </p>
          )}
        </div>
      ),
    },
    {
      key: "status",
      header: "",
      render: (row) => (
        <Button
          size="sm"
          variant="outline"
          disabled={setStatusMutation.isPending}
          onClick={() => setStatusMutation.mutate({ id: row.id, status: cycle(row.status) })}
        >
          {row.status === "resolved" ? <RotateCcw className="size-3.5" /> : <Check className="size-3.5" />}
          {nextLabel(row.status)}
        </Button>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by category">
          <Chip active={category === null} onClick={() => setCategory(null)}>
            All categories
          </Chip>
          {BUG_REPORT_CATEGORIES.map((option) => (
            <Chip
              key={option.value}
              active={category === option.value}
              onClick={() => setCategory(category === option.value ? null : option.value)}
            >
              {option.label}
              {openByCategory && openByCategory[option.value] > 0 && (
                <span className={cn("text-xs tabular-nums", category === option.value ? "text-[#171310]/70" : "text-gold-bright")}>
                  {openByCategory[option.value]}
                </span>
              )}
            </Chip>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by status">
          <Chip active={status === "new"} onClick={() => setStatus("new")}>
            New {totalOpen > 0 && <span className="text-xs tabular-nums">{totalOpen}</span>}
          </Chip>
          <Chip active={status === "triaged"} onClick={() => setStatus("triaged")}>
            Triaged
          </Chip>
          <Chip active={status === "resolved"} onClick={() => setStatus("resolved")}>
            Resolved
          </Chip>
          <Chip active={status === null} onClick={() => setStatus(null)}>
            Everything
          </Chip>
        </div>
      </div>

      {isError ? (
        <div className="rounded-lg border border-border bg-card p-6 text-sm text-muted-foreground">
          Couldn&apos;t load the reports.{" "}
          <button type="button" onClick={() => refetch()} className="text-gold-bright hover:underline">
            Try again
          </button>
        </div>
      ) : (
        <AdminDataTable
          columns={columns}
          rows={data?.reports ?? []}
          getRowKey={(row) => row.id}
          isLoading={isPending}
          searchPlaceholder="Search email or description"
          searchValue={(row) => `${row.userEmail ?? ""} ${row.description}`}
          emptyIcon={Bug}
          emptyTitle={status === "new" ? "Nothing new" : "No reports here"}
          emptyDescription="Bug reports from the Report-an-issue button appear here as they arrive."
        />
      )}
    </div>
  );
}
