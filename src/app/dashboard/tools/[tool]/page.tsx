import { notFound, redirect } from "next/navigation";
import { PdfToolForm } from "@/components/tools/pdf-tool-form";
import { PdfToolsDocumentsTable } from "@/components/tools/pdf-tools-documents-table";
import { listPdfToolDocuments, PDF_TOOLS_DOCUMENT_CAP } from "@/lib/pdf-tools-documents";
import { requireUser } from "@/lib/session";
import { canAccessMenu, landingPath } from "@/lib/access-control";
import { PDF_DOCUMENTS_ANCHOR, PDF_DOCUMENTS_FALLBACK_TOOL, PDF_DOCUMENTS_MENU, pdfTools } from "@/lib/pdf-tools-config";

export async function generateMetadata({ params }: { params: Promise<{ tool: string }> }) {
  const { tool } = await params;
  return { title: pdfTools.find(item => item.slug === tool)?.label ?? "Tools" };
}

export default async function ToolPage({ params }: { params: Promise<{ tool: string }> }) {
  const { tool } = await params;
  const config = pdfTools.find(item => item.slug === tool);
  if (!config) notFound();
  const user = await requireUser();
  const canUpload = canAccessMenu(user, config.slug);
  const canViewDocuments = canAccessMenu(user, PDF_DOCUMENTS_MENU);
  if (!canUpload && !(canViewDocuments && config.slug === PDF_DOCUMENTS_FALLBACK_TOOL)) redirect(landingPath(user));
  const documents = canViewDocuments ? await listPdfToolDocuments(user.id).catch(() => null) : null;

  return <div className="mx-auto min-w-0 max-w-[96rem] space-y-6">
    <div className="mx-auto max-w-3xl space-y-6">
      <header><p className="text-sm font-medium text-primary">Tools</p><h1 className="mt-1 text-2xl font-semibold tracking-tight md:text-3xl">{canUpload ? config.label : "Tools PDF"}</h1>{canUpload && <p className="mt-2 text-sm text-muted-foreground">{config.description}</p>}</header>
      {canUpload && <PdfToolForm key={config.slug} tool={config} canViewDocuments={canViewDocuments} />}
    </div>
    {canViewDocuments && <section id={PDF_DOCUMENTS_ANCHOR} aria-labelledby="pdf-archive-heading" className="scroll-mt-20 space-y-4">
      <header>
        <h2 id="pdf-archive-heading" className="text-xl font-semibold tracking-tight">Daftar Dokumen</h2>
        <p className="mt-1 text-sm text-muted-foreground">Hasil Compress, Merge, dan Split PDF milik Anda. Berkas sumber tidak disimpan.</p>
        {documents && <p className="mt-1 text-sm text-muted-foreground">{documents.length} dari {PDF_TOOLS_DOCUMENT_CAP} dokumen tersimpan.</p>}
      </header>
      {documents ? <PdfToolsDocumentsTable documents={documents} /> : <p role="alert" className="rounded-xl border p-4 text-sm text-destructive">Arsip PDF tidak tersedia. Coba muat ulang atau hubungi administrator.</p>}
    </section>}
  </div>;
}
