"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { toast } from "sonner";
import { Bug, Send } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useReportBugMutation } from "@/hooks/useBugReports";
import {
  BUG_REPORT_CATEGORIES,
  BUG_REPORT_DESCRIPTION_MAX,
  type BugReportCategory,
} from "@/services/bugReportService";

// The global "Report an issue" dialog behind the BETA chip in the header
// and the "Report an issue" item in the user menu. Any signed-in user can
// file one; admins triage at /admin/bug-reports.

interface ReportBugDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Optional category to preselect — "nfc" from an NFC page, "coa" from a certificate page, etc. */
  defaultCategory?: BugReportCategory;
}

export function ReportBugDialog({ open, onOpenChange, defaultCategory }: ReportBugDialogProps) {
  const pathname = usePathname();
  const [category, setCategory] = useState<BugReportCategory | "">(defaultCategory ?? "");
  const [description, setDescription] = useState("");
  const [screenshotUrl, setScreenshotUrl] = useState("");
  const report = useReportBugMutation();

  function reset() {
    setCategory(defaultCategory ?? "");
    setDescription("");
    setScreenshotUrl("");
  }

  function handleSubmit() {
    if (!category) {
      toast.error("Pick a category");
      return;
    }
    const trimmed = description.trim();
    if (trimmed.length < 10) {
      toast.error("Tell us a bit more — at least a line or two");
      return;
    }
    const screenshotTrimmed = screenshotUrl.trim();
    report.mutate(
      {
        category,
        description: trimmed,
        pagePath: pathname ?? null,
        screenshotPath: screenshotTrimmed || null,
        userAgent: typeof navigator !== "undefined" ? navigator.userAgent : null,
      },
      {
        onSuccess: () => {
          toast.success("Thanks — we'll look into it", {
            description: "An admin will triage this and get back to you if we need more.",
          });
          reset();
          onOpenChange(false);
        },
        onError: (error) => toast.error(error.message || "Could not send the report"),
      },
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (report.isPending) return;
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Bug className="size-4 text-amber-400" />
            Report an issue
          </DialogTitle>
          <DialogDescription>
            We&rsquo;ve just launched — if anything looks wrong, tell us so we
            can fix it.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bug-category">What&rsquo;s it about?</Label>
            <Select
              value={category}
              onValueChange={(value) => setCategory(value as BugReportCategory)}
              disabled={report.isPending}
            >
              <SelectTrigger id="bug-category">
                <SelectValue placeholder="Pick a category" />
              </SelectTrigger>
              <SelectContent>
                {BUG_REPORT_CATEGORIES.map((c) => (
                  <SelectItem key={c.value} value={c.value}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bug-description">What happened?</Label>
            <Textarea
              id="bug-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What did you try, and what went wrong? Any error message? The more detail, the faster we can fix it."
              rows={5}
              maxLength={BUG_REPORT_DESCRIPTION_MAX}
              disabled={report.isPending}
            />
            <p className="text-xs text-muted-foreground">
              {description.length}/{BUG_REPORT_DESCRIPTION_MAX} characters
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="bug-screenshot">
              Screenshot URL <span className="text-muted-foreground">(optional)</span>
            </Label>
            <Input
              id="bug-screenshot"
              type="url"
              value={screenshotUrl}
              onChange={(e) => setScreenshotUrl(e.target.value)}
              placeholder="Paste a link to a screenshot if you have one"
              disabled={report.isPending}
              maxLength={500}
            />
          </div>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={report.isPending}
          >
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={report.isPending}>
            <Send className="size-3.5" strokeWidth={2} />
            {report.isPending ? "Sending…" : "Send report"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
