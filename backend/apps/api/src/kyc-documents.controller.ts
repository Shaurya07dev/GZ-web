// Extra identity or address proofs for KYC (BH-20).
//
//   POST /v1/kyc/documents?kind=identity|address|other
//        the file as the raw body, Content-Type = its type (JPEG, PNG, WebP
//        or PDF, up to 10 MB); optional X-File-Name (URI-encoded)
//   GET  /v1/admin/users/:userId/kyc-documents
//   GET  /v1/admin/users/:userId/kyc-documents/:documentId/url
//
// The files go THROUGH the API, unlike artwork images: the bytes are checked
// before anything is stored, and nobody holds a URL that can rewrite a proof
// after an admin has looked at it. Only the admin route hands out a read URL.

import { BadRequestException, Controller, Get, Inject, NotFoundException, Param, Post, Query, Req } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import {
  KYC_CONTENT_TYPES,
  KYC_DOCUMENT_KINDS,
  KycDocumentError,
  MAX_KYC_BYTES,
  addKycDocument,
  getKycDocumentKey,
  listKycDocuments,
  newKycDocumentKey,
  sniffKycType,
  type Db,
  type KycDocumentKind,
} from "@galleryzone/db";
import { Roles } from "./auth/roles.decorator.ts";
import type { AuthenticatedRequest } from "./auth/roles.guard.ts";
import { DB } from "./db.module.ts";
import { Storage } from "./storage.ts";

const URL_TTL_SECONDS = 5 * 60;

const rejected = (title: string) => new BadRequestException({ type: "about:blank", title, status: 400, code: "document_rejected" });

/** A label for the admin's list, nothing more: never part of the storage key. */
function fileNameFrom(header: string | string[] | undefined): string | null {
  if (typeof header !== "string") return null;
  try {
    return decodeURIComponent(header).replace(/[\x00-\x1f\x7f]/g, "").trim().slice(0, 120) || null;
  } catch {
    return null;
  }
}

@Controller("v1")
export class KycDocumentsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly storage: Storage,
  ) {}

  @Roles("customer", "artist", "aggregator")
  @Throttle({ sustained: { limit: 20, ttl: 3_600_000 } })
  @Post("kyc/documents")
  async upload(@Req() req: AuthenticatedRequest, @Query("kind") kind?: string) {
    if (!(KYC_DOCUMENT_KINDS as readonly string[]).includes(kind ?? "")) {
      throw rejected(`Say what the document is: ${KYC_DOCUMENT_KINDS.join(", ")}`);
    }
    // main.ts hands these content types over as raw bytes.
    const body: unknown = req.body;
    if (!Buffer.isBuffer(body) || !body.length) throw rejected("Attach a JPEG, PNG, WebP or PDF file");
    if (body.length > MAX_KYC_BYTES) throw rejected("Documents must be 10 MB or smaller");
    const contentType = sniffKycType(body);
    if (!contentType || contentType !== req.headers["content-type"]?.split(";")[0]?.trim()) {
      throw rejected(`Only ${Object.values(KYC_CONTENT_TYPES).join(", ").toUpperCase()} files are accepted`);
    }

    const userId = req.authUser.uid;
    const { documentId, key } = newKycDocumentKey(this.db, userId, contentType);
    await this.storage.put(key, body, contentType);
    try {
      await addKycDocument(this.db, {
        userId,
        documentId,
        key,
        kind: kind as KycDocumentKind,
        contentType,
        sizeBytes: body.length,
        fileName: fileNameFrom(req.headers["x-file-name"]),
      });
    } catch (error) {
      await this.storage.delete(key).catch(() => undefined);
      if (error instanceof KycDocumentError) throw rejected(error.message);
      throw error;
    }
    return { documentId };
  }

  @Roles("admin")
  @Get("admin/users/:userId/kyc-documents")
  async list(@Param("userId") userId: string) {
    return { documents: await listKycDocuments(this.db, userId) };
  }

  @Roles("admin")
  @Get("admin/users/:userId/kyc-documents/:documentId/url")
  async url(@Param("userId") userId: string, @Param("documentId") documentId: string) {
    const key = await getKycDocumentKey(this.db, userId, documentId);
    if (!key) throw new NotFoundException({ type: "about:blank", title: "Not found", status: 404, code: "not_found" });
    return { url: await this.storage.presignDownload(key, URL_TTL_SECONDS), expiresInSeconds: URL_TTL_SECONDS };
  }
}
