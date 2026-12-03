import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { PDF_TARGET_ONE_MB, PDF_TOOLS_MAX_BYTES, PDF_TOOLS_MAX_FILES, PDF_TOOLS_MAX_PAGES, type PdfTool } from "./pdf-tools-config";

const exec = promisify(execFile);
const MAX_OUTPUT = 32 * 1024 * 1024;
type Result = { name: string; bytes: Buffer; pages: number; originalSize?: number };
export class PdfToolError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

function sourceStem(filename: string) {
  const stem = filename.split(/[/\\]/).at(-1) ?? "";
  return [...stem.trim().replace(/\.pdf$/i, "").normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N} .&'’()_-]+/gu, " ").replace(/\s+/g, " ").trim()]
    .slice(0, 56).join("").replace(/^[. -]+|[. -]+$/g, "") || "Dokumen";
}

function ranges(value: string, count: number) {
  const parts = value.trim().split(";");
  if (value.length > 1200 || parts.length > 8) throw new PdfToolError("Maksimal 8 bagian per proses.");
  const used = new Set<number>();
  return parts.map(part => {
    const segments = part.split(",");
    let firstPage = 0, total = 0;
    const normalized = segments.map(segment => {
      const match = /^(\d{1,3})(?:\s*-\s*(\d{1,3}))?$/.exec(segment.trim());
      if (!match) throw new PdfToolError("Gunakan rentang halaman seperti 1-3,5; 7-9.");
      const first = Number(match[1]), last = Number(match[2] ?? match[1]);
      if (first < 1 || last < first || last > count) throw new PdfToolError(`Rentang harus antara halaman 1 dan ${count}.`);
      for (let p = first; p <= last; p++) {
        if (used.has(p)) throw new PdfToolError(`Halaman ${p} dipilih lebih dari sekali.`);
        used.add(p);
        if (total === 0) firstPage = p;
        total++;
      }
      return first === last ? `${first}` : `${first}-${last}`;
    });
    const range = normalized.join(",");
    const label = range.length <= 24 ? range : `${firstPage} dst (${total} halaman)`;
    return { count: total, range, label };
  });
}

function mergeArgs(sources: { path: string; pages: number }[], order: unknown) {
  if (order === undefined) return sources.flatMap(item => [item.path, "1-z"]);
  const count = sources.reduce((sum, source) => sum + source.pages, 0);
  const badOrder = () => new PdfToolError("Urutan harus memuat setiap halaman tepat satu kali.");
  if (!Array.isArray(order) || order.length !== count) throw badOrder();
  const seen = new Set<string>();
  const groups: { file: number; pages: number[] }[] = [];
  for (const pair of order) {
    if (!Array.isArray(pair) || pair.length !== 2) throw badOrder();
    const [file, page] = pair;
    if (!Number.isInteger(file) || !Number.isInteger(page) || !sources[file] || page < 1 || page > sources[file].pages) throw badOrder();
    const key = `${file}:${page}`;
    if (seen.has(key)) throw badOrder();
    seen.add(key);
    const tail = groups.at(-1);
    if (tail && tail.file === file) tail.pages.push(page);
    else groups.push({ file, pages: [page] });
  }
  return groups.flatMap(({ file, pages }) => [sources[file].path, pages.join(",")]);
}

export async function processPdf(operation: PdfTool["operation"], files: File[], options: { ranges?: string; profile?: string; order?: unknown; signal?: AbortSignal } = {}): Promise<Result[]> {
  if (operation === "merge" && (files.length < 2 || files.length > PDF_TOOLS_MAX_FILES)) throw new PdfToolError("Gabungkan minimal 2 dan maksimal 8 PDF.");
  if (operation !== "merge" && files.length !== 1) throw new PdfToolError("Pilih satu berkas PDF.");
  if (files.some(file => file.size === 0)) throw new PdfToolError("Salah satu PDF kosong.");
  if (files.reduce((sum, file) => sum + file.size, 0) > PDF_TOOLS_MAX_BYTES) throw new PdfToolError("Total ukuran PDF maksimal 20 MB.", 413);
  const profile = options.profile ?? "balanced";
  if (profile !== "balanced" && profile !== "small" && profile !== "target1mb") throw new PdfToolError("Tingkat kompresi tidak valid.");
  const signal = AbortSignal.any([AbortSignal.timeout(65_000), ...(options.signal ? [options.signal] : [])]);
  const dir = await mkdtemp(join(tmpdir(), "dkpp-pdf-"));
  const run = async (program: string, args: string[], timeout = 10_000) => {
    signal.throwIfAborted();
    const result = await exec("/usr/bin/prlimit", ["--as=536870912", "--fsize=33554432", "--cpu=30", "--", `/usr/bin/${program}`, ...args], {
      cwd: dir, env: { NODE_ENV: "production", PATH: "/usr/bin:/bin", LANG: "C.UTF-8", TMPDIR: dir, HOME: dir, OMP_THREAD_LIMIT: "1" },
      encoding: "utf8", maxBuffer: 3 * 1024 * 1024, signal, timeout, killSignal: "SIGKILL",
    });
    return result.stdout;
  };
  const inspect = async (path: string) => {
    try {
      const raw = await run("qpdf", ["--json", "--json-key=encrypt", "--json-key=qpdf", "--json-stream-data=none", path]);
      if (JSON.parse(raw).encrypt?.encrypted) throw new PdfToolError("PDF dengan sandi atau enkripsi tidak didukung.");
      if (/"\/(?:ByteRange|DocMDP|Sig|DocTimeStamp)"/.test(raw)) throw new PdfToolError("PDF berisi tanda tangan digital atau kolom TTE dan tidak dapat diolah.");
      if (/"\/(?:JavaScript|Launch|RichMedia|EmbeddedFile|XFA|SubmitForm|ImportData)"/.test(raw)) throw new PdfToolError("PDF dengan aksi aktif, formulir XFA, atau berkas tersemat tidak didukung.");
      return Number((await run("qpdf", ["--show-npages", path])).trim());
    } catch (error) {
      if (error instanceof PdfToolError || signal.aborted) throw error;
      if ((error as { stderr?: string }).stderr?.includes("invalid password")) throw new PdfToolError("PDF dengan sandi atau enkripsi tidak didukung.");
      throw new PdfToolError("PDF tidak dapat dibaca, rusak, atau terlalu kompleks.", 422);
    }
  };
  let produced = 0;
  const output = async (path: string, pages: number, name: string, originalSize?: number) => {
    const size = (await stat(path)).size;
    produced += size;
    if (produced > MAX_OUTPUT) throw new PdfToolError("Hasil melebihi 32 MB. Kurangi jumlah halaman atau dokumen.", 413);
    if (Number((await run("qpdf", ["--show-npages", path])).trim()) !== pages) throw new PdfToolError("Jumlah halaman hasil tidak sesuai.", 422);
    return { name, bytes: await readFile(path), pages, originalSize };
  };
  try {
    const sources = [];
    let totalPages = 0;
    for (const [i, file] of files.entries()) {
      const bytes = Buffer.from(await file.arrayBuffer());
      if (!bytes.subarray(0, 8).toString("ascii").startsWith("%PDF-")) throw new PdfToolError("Pilih berkas PDF yang valid.");
      const path = `input-${i}.pdf`;
      await writeFile(join(dir, path), bytes, {mode: 0o600});
      const pages = await inspect(path);
      if (!Number.isSafeInteger(pages) || pages < 1) throw new PdfToolError("PDF tidak memiliki halaman yang valid.");
      totalPages += pages;
      if (totalPages > PDF_TOOLS_MAX_PAGES) throw new PdfToolError("Total maksimal 150 halaman per proses.", 413);
      sources.push({ path, pages, size: file.size });
    }
    const source = sources[0];
    if (operation === "merge") {
      const orderedPages = mergeArgs(sources, options.order);
      await run("qpdf", ["--empty", "--pages", ...orderedPages, "--", "merged.pdf"], 20_000);
      return [await output(join(dir, "merged.pdf"), totalPages, "Gabungan Dokumen.pdf")];
    }
    const selection = operation === "split" ? ranges(options.ranges ?? "", source.pages) : [];
    const stem = sourceStem(files[0].name);
    if (operation === "split") {
      const results = [];
      for (const [i, part] of selection.entries()) {
        const path = `part-${i}.pdf`;
        await run("qpdf", ["--empty", "--pages", source.path, part.range, "--", path]);
        results.push(await output(join(dir,path), part.count, `${stem} - Hal ${part.label}.pdf`));
      }
      return results;
    }
    const target = profile === "target1mb";
    const original = join(dir, source.path);
    const name = `${stem} - Kompres.pdf`;
    if (target && source.size < PDF_TARGET_ONE_MB) return [await output(original, source.pages, name, source.size)];
    const attempts = target ? [140, 105, 80, 60, 45] : [0];
    for (const dpi of attempts) {
      const compressed = join(dir, "compressed.pdf");
      const density = dpi ? ["-dPassThroughJPEGImages=false", "-dPassThroughJPXImages=false",
        ...["Color", "Gray", "Mono"].flatMap(kind => [`-dDownsample${kind}Images=true`, `-d${kind}ImageResolution=${kind === "Mono" ? Math.max(dpi, 90) : dpi}`, `-d${kind}ImageDownsampleThreshold=1.0`]),
      ] : [];
      try {
        await run("gs", ["-q", "-dSAFER", "-dBATCH", "-dNOPAUSE", "-dPDFSTOPONERROR", "-sDEVICE=pdfwrite", `-dPDFSETTINGS=/${profile === "balanced" ? "ebook" : "screen"}`, "-dAutoRotatePages=/None", ...density, "-sOutputFile=compressed.pdf", "-f", source.path], target ? 12_000 : 30_000);
        const compressedSize = (await stat(compressed)).size;
        if (!target) return [await output(compressedSize < source.size ? compressed : original, source.pages, name, source.size)];
        if (compressedSize > 0 && compressedSize < PDF_TARGET_ONE_MB) return [await output(compressed, source.pages, name, source.size)];
      } catch (error) {
        if (!target || error instanceof PdfToolError || signal.aborted) throw error;
      } finally { await rm(compressed, { force: true }); }
    }
    throw new PdfToolError("PDF tidak dapat dikompres hingga di bawah 1 MB. Kurangi halaman atau resolusi sumber. Tidak ada hasil yang disimpan.", 422);
  } catch (error) {
    if (error instanceof PdfToolError) throw error;
    if (signal.aborted || (error as { killed?: boolean }).killed) throw new PdfToolError("Waktu pemrosesan habis. Coba dengan PDF lebih kecil.", 422);
    throw new PdfToolError("PDF gagal diproses. Periksa kondisi dan ukuran berkas.", 422);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
}
