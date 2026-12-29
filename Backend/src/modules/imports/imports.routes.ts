import { Router } from "express";
import { actorOf, handle, HttpError, notFound } from "../../lib/http";
import { type AuthedRequest, authenticateErpJwt, can, requireCapability, resolveCompany } from "../../middleware/auth";
import { compareBody, compareReport, progress } from "./compare.service";
import { IMPORT_TYPES, importType } from "./import-types";
import { importBody, readBody, readWorkbook, runImport, typeInfo } from "./imports.service";

export const importsRouter = Router();
importsRouter.use(authenticateErpJwt, resolveCompany);

/** An import needs the same rights as entering the document by hand. */
function allowed(req: AuthedRequest) {
  const type = importType(req.params.type);
  if (!type) throw notFound("Import");
  const missing = type.needs.find((c) => !can(req, c));
  if (missing) throw new HttpError(403, `Missing capability: ${missing}`);
  return type;
}

importsRouter.get("/", handle(async (req) => Object.entries(IMPORT_TYPES).filter(([, t]) => t.needs.every((c) => can(req, c))).map(([id, t]) => ({ id, title: t.title }))));
// Reads both sides and saves nothing, so seeing reports is enough.
importsRouter.post("/compare", requireCapability("report:view"), handle((req) => compareReport(req.companyId!, compareBody.parse(req.body))));
importsRouter.post("/read", requireCapability("report:view"), handle(async (req) => ({ rows: await readWorkbook(readBody.parse(req.body)) })));
importsRouter.get("/progress", requireCapability("setup:view"), handle((req) => progress(req.companyId!)));
importsRouter.get("/:type", handle(async (req) => typeInfo(req.params.type, allowed(req))));
importsRouter.post("/:type", handle(async (req) => (allowed(req), runImport(req.companyId!, req.params.type, importBody.parse(req.body), actorOf(req)))));
