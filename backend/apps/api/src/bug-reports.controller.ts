// The "Report an issue" button behind the BETA chip in the header, and the
// admin inbox for the reports it collects.
//   POST  /v1/support/bug-reports          → signed-in user; files one report
//   GET   /v1/admin/bug-reports            → admin; ?category= and ?status= filters, counts per category
//   PATCH /v1/admin/bug-reports/:id        → admin; move to triaged / resolved / back to new, with an optional note

import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { z } from "zod";
import {
  BUG_REPORT_DESCRIPTION_MAX,
  BugReportError,
  bugReportCategories,
  bugReportStatuses,
  countOpenByCategory,
  getCurrentUser,
  listBugReports,
  setBugReportStatus,
  submitBugReport,
  type BugReportCategory,
  type BugReportStatus,
  type Db,
} from "@galleryzone/db";
import { Roles } from "./auth/roles.decorator.ts";
import type { AuthenticatedRequest } from "./auth/roles.guard.ts";
import { DB } from "./db.module.ts";
import { ZodValidationPipe } from "./zod-validation.pipe.ts";

const submitSchema = z
  .object({
    category: z.enum(bugReportCategories),
    description: z.string().trim().min(1).max(BUG_REPORT_DESCRIPTION_MAX),
    pagePath: z.string().trim().max(500).optional().nullable(),
    screenshotPath: z.string().trim().max(500).optional().nullable(),
    userAgent: z.string().trim().max(400).optional().nullable(),
  })
  .strict();
type SubmitBody = z.infer<typeof submitSchema>;

const patchSchema = z
  .object({
    status: z.enum(bugReportStatuses),
    adminNote: z.string().trim().max(2000).optional().nullable(),
  })
  .strict();

@Controller("v1")
export class BugReportsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  // Any signed-in user. Every role sees the BETA chip and can file.
  @Roles("customer", "artist", "aggregator", "admin")
  @Throttle({ sustained: { limit: 5, ttl: 60_000 } })
  @Post("support/bug-reports")
  async submit(@Req() req: AuthenticatedRequest, @Body(new ZodValidationPipe(submitSchema)) body: SubmitBody) {
    const uid = req.authUser.uid;
    const user = await getCurrentUser(this.db, uid, { touchLogin: false });
    try {
      return await submitBugReport(this.db, {
        userId: uid,
        userEmail: user?.email ?? null,
        userRole: user?.role ?? null,
        category: body.category,
        description: body.description,
        pagePath: body.pagePath ?? null,
        screenshotPath: body.screenshotPath ?? null,
        userAgent: body.userAgent ?? null,
      });
    } catch (error) {
      if (error instanceof BugReportError)
        throw new BadRequestException({ type: "about:blank", title: error.message, status: 400, code: "bug_report_refused" });
      throw error;
    }
  }

  @Roles("admin")
  @Get("admin/bug-reports")
  async list(@Query("category") category?: string, @Query("status") status?: string) {
    const wantedCategory = bugReportCategories.includes(category as BugReportCategory) ? (category as BugReportCategory) : undefined;
    const wantedStatus = bugReportStatuses.includes(status as BugReportStatus) ? (status as BugReportStatus) : undefined;
    const everything = await listBugReports(this.db);
    return {
      reports: everything.filter((r) => (!wantedCategory || r.category === wantedCategory) && (!wantedStatus || r.status === wantedStatus)),
      openByCategory: countOpenByCategory(everything),
    };
  }

  @Roles("admin")
  @Patch("admin/bug-reports/:id")
  async setStatus(@Param("id") id: string, @Body(new ZodValidationPipe(patchSchema)) body: z.infer<typeof patchSchema>) {
    try {
      await setBugReportStatus(this.db, id, body.status, body.adminNote ?? null);
    } catch (error) {
      if (error instanceof BugReportError) throw new NotFoundException();
      throw error;
    }
    return { id, status: body.status };
  }
}
