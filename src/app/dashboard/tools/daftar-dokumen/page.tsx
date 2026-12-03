import { redirect } from "next/navigation";
import { requireMenuAccess } from "@/lib/authorization";
import { canAccessMenu } from "@/lib/access-control";
import { PDF_DOCUMENTS_ANCHOR, PDF_DOCUMENTS_FALLBACK_TOOL, PDF_DOCUMENTS_MENU, pdfTools } from "@/lib/pdf-tools-config";

export default async function LegacyPdfDocumentsPage() {
  const user = await requireMenuAccess(PDF_DOCUMENTS_MENU);
  const tool = pdfTools.find(item => canAccessMenu(user, item.slug))?.slug ?? PDF_DOCUMENTS_FALLBACK_TOOL;
  redirect(`/dashboard/tools/${tool}#${PDF_DOCUMENTS_ANCHOR}`);
}
