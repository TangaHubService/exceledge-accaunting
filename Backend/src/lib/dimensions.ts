import { z } from "zod";
import { prisma } from "./prisma";
import { queryDims } from "./report-export";

/** Class and project on a document line, as sent by the forms (cost centre and project codes). */
export const lineTags = { costCentre: z.string().trim().max(80).nullish(), project: z.string().trim().max(80).nullish() };
/** Location on a whole document. */
export const documentLocation = { branchId: z.string().trim().max(60).nullish() };

/** The company's branch for a location sent by a form, by its own id or its ERP id. Inactive ones take no new postings. */
export async function locationOf(companyId: string, id: string | null | undefined) {
  if (!id) return undefined;
  const branch = await prisma.companyBranch.findFirst({ where: { companyId, OR: [{ id }, { externalErpBranchId: id }] } });
  if (!branch) throw new Error("Choose a location of this company");
  if (!branch.isActive) throw new Error(`Location ${branch.name ?? branch.code ?? id} is inactive`);
  return branch.id;
}

/** Both ids a branch is posted under: this app uses its own, ERP events carry the ERP's. */
export async function branchKeys(companyId: string, id: string) {
  const branch = await prisma.companyBranch.findFirst({ where: { companyId, OR: [{ id }, { externalErpBranchId: id }] }, select: { id: true, externalErpBranchId: true } });
  return branch ? [branch.id, branch.externalErpBranchId] : [id];
}

/** Report filters from the query string, with a location matched under both of its ids. */
export async function companyDims(companyId: string, query: Record<string, unknown>) {
  const dims = queryDims(query);
  return { ...dims, branchKeys: dims.branchId ? await branchKeys(companyId, dims.branchId) : undefined };
}
