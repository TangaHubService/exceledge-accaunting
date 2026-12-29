/**
 * The practice company: a separate set of books beside the real one, for trying things out and testing integrations. It
 * is an ordinary company that no ERP organization points to, so its own entries can never reach the real books.
 */
import { prisma } from "./prisma";

const PREFIX = "practice-";
export const PRACTICE_HEADER = "x-practice-company";
export const practiceIdFor = (erpOrganizationId: string | number) => `${PREFIX}${erpOrganizationId}`;
/** Kept, since posted entries are never deleted, but no longer reachable. */
export const retiredPracticeId = (companyId: string) => `${PREFIX}retired-${companyId}`;
export const isPracticeId = (externalId: string | null | undefined) => Boolean(externalId?.startsWith(PREFIX));
export const isRetiredId = (externalId: string) => externalId.startsWith(`${PREFIX}retired-`);

export async function isPracticeCompany(companyId: string) {
  return isPracticeId((await prisma.company.findUnique({ where: { id: companyId }, select: { externalErpOrganizationId: true } }))?.externalErpOrganizationId);
}
