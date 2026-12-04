"use client";

import { SignatoryField } from "@/components/letters/signatory-field";
import { DEFAULT_SIGNATORY, type Signatory, type SignatoryOption } from "@/lib/signatory";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronsUpDown, Download, LoaderCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  addYearsToDate,
  birthDateFromNip,
  formatIndonesianDate,
  formatRupiah,
  salaryForRankAndYears,
  terbilangRupiah,
  type KgbEmployee,
} from "@/lib/kgb";
import { cn } from "@/lib/utils";
import { LetterNumberField } from "@/components/letters/letter-number-field";
import { letterClassificationDefaults } from "@/lib/letter-classification";
import { KGB_SOURCE_MAX_BYTES, kgbImportPatch, kgbSourceLabels, normalizeKgbSource, type KgbSourceFields } from "@/lib/kgb-source-fields";
import type { KgbInput } from "@/lib/kgb-validation";

type FormValues = {
  nomorSurat: string;
  tglSurat: string;
  nip: string;
  gajiLama: string;
  pejabatKgbLama: string;
  nomorKgbLama: string;
  tglKgbLama: string;
  tmtKgbLama: string;
  mkgTahunLama: string;
  mkgBulanLama: string;
  mkgTahunBaru: string;
  mkgBulanBaru: string;
  tmtKgbBaru: string;
};

const initialValues: FormValues = {
  nomorSurat: "", tglSurat: "", nip: "", gajiLama: "", pejabatKgbLama: "",
  nomorKgbLama: "", tglKgbLama: "", tmtKgbLama: "", mkgTahunLama: "0",
  mkgBulanLama: "0", mkgTahunBaru: "0", mkgBulanBaru: "0", tmtKgbBaru: "",
};

const yearOptions = Array.from({ length: 33 }, (_, index) => index);
const monthOptions = Array.from({ length: 13 }, (_, index) => index);
const officialSuggestions = [
  "KEPALA DKPP Kab.Indramayu",
  "Plt. KEPALA DKPP Kab.Indramayu",
  "BUPATI INDRAMAYU",
];

function Field({
  id,
  label,
  description,
  error,
  required = true,
  children,
}: {
  id: string;
  label: string;
  description?: string;
  error?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className="gap-1">
        {label}{required && <span className="text-destructive" aria-hidden="true">*</span>}
      </Label>
      {children}
      {description && !error && <p className="text-xs leading-5 text-zinc-500">{description}</p>}
      {error && <p className="text-xs font-medium text-destructive" role="alert">{error}</p>}
    </div>
  );
}

function ReadOnlyField({ id, label, value, placeholder = "Terisi otomatis" }: { id: string; label: string; value: string; placeholder?: string }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} value={value} placeholder={placeholder} readOnly disabled className="h-10 disabled:opacity-70" />
    </div>
  );
}

function NumberSelect({ id, value, values, disabled, invalid, onChange }: { id: string; value: string; values: number[]; disabled: boolean; invalid: boolean; onChange: (value: string) => void }) {
  return (
    <select id={id} value={value} disabled={disabled} aria-invalid={invalid} onChange={(event) => onChange(event.target.value)} className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus:border-ring focus:ring-3 focus:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50">
      {value === "" && <option value="">Pilih</option>}
      {values.map((item) => <option key={item} value={item}>{item}</option>)}
    </select>
  );
}

function EmployeeSelect({ employees, value, disabled, invalid, onChange }: { employees: KgbEmployee[]; value: string; disabled: boolean; invalid: boolean; onChange: (nip: string) => void }) {
  const [open, setOpen] = useState(false);
  const selected = employees.find((employee) => employee.nip === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button id="nip" type="button" variant="outline" role="combobox" aria-expanded={open} aria-invalid={invalid} disabled={disabled} className="h-10 w-full justify-between overflow-hidden px-3 font-normal" />}>
        <span className={cn("truncate text-left", !selected && "text-muted-foreground")}>{selected ? `${selected.name} — ${selected.nip}` : "Pilih pegawai PNS aktif"}</span>
        <ChevronsUpDown className="size-4 shrink-0 opacity-50" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--anchor-width)] p-0">
        <Command>
          <CommandInput placeholder="Cari nama atau NIP..." />
          <CommandList>
            <CommandEmpty>Pegawai PNS aktif tidak ditemukan.</CommandEmpty>
            <CommandGroup>
              {employees.map((employee) => (
                <CommandItem key={employee.nip} value={`${employee.name} ${employee.nip} ${employee.rank}`} onSelect={() => { onChange(employee.nip); setOpen(false); }}>
                  <Check className={cn("size-4", value === employee.nip ? "opacity-100" : "opacity-0")} />
                  <span className="min-w-0"><span className="block truncate">{employee.name}</span><span className="block truncate text-xs text-muted-foreground">{employee.nip} · {employee.rank}</span></span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function KgbSourceUpload({ employees, selectedNip, disabled, onApply }: {
  employees: KgbEmployee[]; selectedNip: string; disabled: boolean;
  onApply: (values: Partial<FormValues>) => void;
}) {
  const [file, setFile] = useState<File>();
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fields, setFields] = useState<KgbSourceFields>();
  const [message, setMessage] = useState("");
  const [applied, setApplied] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const matched = employees.find(employee => employee.nip === fields?.nip);
  const patch = fields ? kgbImportPatch(fields, selectedNip, !!matched) : null;

  async function read() {
    if (!file || !consent || disabled || request.current) return;
    if (!file.size || file.size > KGB_SOURCE_MAX_BYTES) { setMessage("Pilih dokumen dengan ukuran maksimal 4 MB."); return; }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setMessage(""); setFields(undefined); setApplied(false); setConsent(false);
    try {
      const response = await fetch("/api/kgb/extract-source", { method: "POST", headers: { "Content-Type": file.type || "application/octet-stream", "X-KGB-OpenAI-Consent": "yes" }, body: file, signal: controller.signal });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.fields) throw new Error(payload?.message ?? "Dokumen gagal dibaca. Isi kolom secara manual.");
      setFields(normalizeKgbSource(payload.fields));
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "Dokumen gagal dibaca. Isi kolom secara manual.");
    } finally { request.current = null; if (!controller.signal.aborted) setBusy(false); }
  }

  return <Card>
    <CardHeader><CardTitle>Unggah SK KGB lama (opsional)</CardTitle><CardDescription>PDF, JPG, atau PNG, maksimal 4 MB. Anda juga bisa langsung mengisi formulir secara manual.</CardDescription></CardHeader>
    <CardContent className="space-y-3">
      <Label htmlFor="kgb-source-file">Dokumen KGB lama</Label>
      <Input id="kgb-source-file" type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" disabled={disabled || busy} onChange={event => { setFile(event.target.files?.[0]); setConsent(false); setFields(undefined); setApplied(false); setMessage(""); }} />
      <label className="flex items-start gap-2 text-sm text-muted-foreground"><input type="checkbox" className="mt-1" checked={consent} disabled={!file || disabled || busy} onChange={event => setConsent(event.target.checked)} /><span>Saya berwenang mengirim dokumen ini beserta data pegawai di dalamnya ke OpenAI untuk dibaca. Berkas sumber tidak disimpan di arsip DKPP-Admin.</span></label>
      <Button type="button" variant="outline" onClick={read} disabled={!file || !consent || disabled || busy}>{busy && <LoaderCircle className="animate-spin" />}{busy ? "Membaca dokumen…" : "Baca dengan OpenAI"}</Button>
      {busy && <p role="status" className="text-sm text-muted-foreground">Anda tetap bisa mengisi form secara manual.</p>}
      {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
      {fields && !applied && <div className="space-y-3 rounded-lg border p-3">
        <p className="text-sm font-medium">Periksa hasil pembacaan sebelum menerapkan.</p>
        {matched && <p className="text-sm">Pegawai di DKPP-Admin: {matched.name}</p>}
        <dl className="grid gap-2 text-sm sm:grid-cols-2">{Object.entries(kgbSourceLabels).map(([key, label]) => {
          const value = fields[key as keyof KgbSourceFields];
          return value ? <div key={key} className="min-w-0"><dt className="text-muted-foreground">{label}</dt><dd className="break-words">{key === "gajiLama" ? formatRupiah(Number(value)) : value}</dd></div> : null;
        })}{patch?.mkgTahunBaru !== undefined && <div><dt className="text-muted-foreground">Usulan MKG baru</dt><dd>{patch.mkgTahunBaru} tahun {patch.mkgBulanBaru !== undefined ? `${patch.mkgBulanBaru} bulan` : "(bulan isi manual)"}</dd></div>}</dl>
        {!patch && <p role="status" className="text-sm text-muted-foreground">{matched ? "NIP berbeda dari pegawai yang sedang dipilih. Cocokkan pegawai atau isi manual." : "NIP tidak terbaca atau tidak cocok dengan PNS aktif. Periksa dokumen atau isi manual."}</p>}
        <Button type="button" disabled={!patch || disabled} onClick={() => { if (patch) { onApply(patch); setApplied(true); } }}>Isi form dari hasil baca</Button>
        <p className="text-xs text-muted-foreground">Hanya kolom yang terbaca atau diusulkan yang diganti. Nomor dan tanggal surat baru tetap diisi sendiri.</p>
      </div>}
      {applied && <p role="status" className="text-sm text-muted-foreground">Data masuk ke form dan masih bisa diedit. Cocokkan dengan dokumen sebelum menyimpan.</p>}
    </CardContent>
  </Card>;
}

export function KgbForm({ employees, signatories, initialInput, editing, modal }: {
  employees: KgbEmployee[];
  signatories: SignatoryOption[];
  initialInput?: Partial<KgbInput>;
  editing?: { id: string; revision: number };
  modal?: {
    onDirty: () => void;
    onCancel: () => void;
    onSubmittingChange: (submitting: boolean) => void;
    onSaved: () => void;
  };
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const requestInFlight = useRef(false);
  const [signatory, setSignatory] = useState<Signatory>(initialInput?.signatory ?? signatories[0] ?? DEFAULT_SIGNATORY);
  const [values, setValues] = useState<FormValues>(() => Object.fromEntries(Object.entries(initialValues).map(([key, value]) => [key, String(initialInput?.[key as keyof FormValues] ?? (editing ? "" : value))])) as FormValues);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [submitError, setSubmitError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const employee = useMemo(() => employees.find((item) => item.nip === values.nip), [employees, values.nip]);
  const gajiLama = Number(values.gajiLama);
  const gajiBaru = employee ? salaryForRankAndYears(employee.rank, Number(values.mkgTahunBaru)) : null;
  const tmtDepan = values.mkgTahunBaru === "32" ? "" : addYearsToDate(values.tmtKgbBaru, 2);

  useEffect(() => {
    if (!submitError || submitting) return;
    const firstInvalid = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]:not([disabled]), [data-signatory-error]');
    firstInvalid?.focus();
  }, [submitError, submitting]);

  const setValue = (key: keyof FormValues, value: string) => {
    modal?.onDirty();
    setValues((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: [] }));
  };

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    setSubmitting(true);
    modal?.onSubmittingChange(true);
    setErrors({});
    setSubmitError("");
    try {
      const response = await fetch(editing ? `/api/kgb/${editing.id}` : "/api/kgb/generate", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...values, signatory, ...(editing ? { revision: editing.revision } : {}) }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({ message: "Dokumen gagal dibuat." }));
        setErrors(payload.errors ?? {});
        throw new Error(payload.message ?? "Dokumen gagal dibuat.");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `SK-KGB-${values.nip}-${values.tglSurat}.docx`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      toast.success(editing ? "SK KGB berhasil diperbarui dan diunduh." : "SK KGB berhasil dibuat dan diunduh.");
      if (editing) router.push("/dashboard/kgb");
      modal?.onSaved();
      router.refresh();
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "Dokumen gagal dibuat.");
    } finally {
      requestInFlight.current = false;
      setSubmitting(false);
      modal?.onSubmittingChange(false);
    }
  }

  const inputProps = (key: keyof FormValues) => ({
    disabled: submitting,
    "aria-invalid": Boolean(errors[key]?.length),
    className: "h-10",
  });

  return (
    <form ref={formRef} onSubmit={submit} className={modal ? "flex min-h-0 flex-1 flex-col" : ""} noValidate>
      <div className={cn("space-y-5", modal && "min-h-0 flex-1 overflow-y-auto overscroll-contain bg-zinc-50 px-4 py-5 sm:px-6")}>
        {!editing && <KgbSourceUpload employees={employees} selectedNip={values.nip} disabled={submitting} onApply={patch => {
          modal?.onDirty();
          setValues(current => ({ ...current, ...patch }));
          setErrors(current => Object.fromEntries(Object.entries(current).filter(([key]) => !(key in patch))));
        }} />}
        <Card>
          <CardHeader className="border-b">
            <CardTitle>1. Pegawai dan surat</CardTitle>
            <CardDescription>Pilih pegawai, lalu isi nomor dan tanggal surat KGB.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-5 md:grid-cols-2">
            <div className="md:col-span-2">
              <Field id="nip" label="Nama pegawai" error={errors.nip?.[0]} description="Hanya pegawai PNS dengan status Aktif yang ditampilkan.">
                <EmployeeSelect employees={employees} value={values.nip} disabled={submitting || !!editing} invalid={Boolean(errors.nip?.length)} onChange={(value) => setValue("nip", value)} />
              </Field>
            </div>
            <ReadOnlyField id="nipOtomatis" label="NIP" value={employee?.nip ?? ""} />
            <ReadOnlyField id="tanggalLahirOtomatis" label="Tanggal lahir" value={employee ? birthDateFromNip(employee.nip) : ""} />
            <div className="md:col-span-2"><ReadOnlyField id="pangkatGolonganOtomatis" label="Pangkat / golongan" value={employee?.rank ?? ""} /></div>
            <div className="md:col-span-2"><LetterNumberField value={values.nomorSurat} onChange={(value) => setValue("nomorSurat", value)} defaultCode={letterClassificationDefaults.kgb} disabled={submitting} error={errors.nomorSurat?.[0]} /></div>
            <Field id="tglSurat" label="Tanggal surat" error={errors.tglSurat?.[0]}>
              <Input id="tglSurat" type="date" value={values.tglSurat} onChange={(e) => setValue("tglSurat", e.target.value)} {...inputProps("tglSurat")} />
            </Field>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="border-b"><CardTitle>2. Dasar KGB lama</CardTitle><CardDescription>Salin data dari SK yang menjadi dasar kenaikan gaji.</CardDescription></CardHeader>
          <CardContent className="grid gap-5 md:grid-cols-2">
            <Field id="gajiLama" label="Gaji lama" error={errors.gajiLama?.[0]} description={gajiLama > 0 ? `${formatRupiah(gajiLama)} — ${terbilangRupiah(gajiLama)}` : "Masukkan nominal tanpa tanda titik atau koma."}>
              <Input id="gajiLama" type="number" min="1" step="1" value={values.gajiLama} onChange={(e) => setValue("gajiLama", e.target.value)} {...inputProps("gajiLama")} />
            </Field>
            <Field id="pejabatKgbLama" label="Pejabat penandatangan SK KGB lama" error={errors.pejabatKgbLama?.[0]} description="Isi sesuai keputusan KGB lama yang menjadi dasar, terpisah dari penandatangan dokumen baru.">
              <Input id="pejabatKgbLama" list="pejabat-kgb-options" value={values.pejabatKgbLama} onChange={(e) => setValue("pejabatKgbLama", e.target.value)} {...inputProps("pejabatKgbLama")} />
              <datalist id="pejabat-kgb-options">{officialSuggestions.map((option) => <option key={option} value={option} />)}</datalist>
            </Field>
            <Field id="nomorKgbLama" label="Nomor SK KGB lama" error={errors.nomorKgbLama?.[0]}>
              <Input id="nomorKgbLama" value={values.nomorKgbLama} onChange={(e) => setValue("nomorKgbLama", e.target.value)} {...inputProps("nomorKgbLama")} />
            </Field>
            <Field id="tglKgbLama" label="Tanggal SK KGB lama" error={errors.tglKgbLama?.[0]}>
              <Input id="tglKgbLama" type="date" value={values.tglKgbLama} onChange={(e) => setValue("tglKgbLama", e.target.value)} {...inputProps("tglKgbLama")} />
            </Field>
            <Field id="tmtKgbLama" label="TMT KGB lama" error={errors.tmtKgbLama?.[0]}>
              <Input id="tmtKgbLama" type="date" value={values.tmtKgbLama} onChange={(e) => setValue("tmtKgbLama", e.target.value)} {...inputProps("tmtKgbLama")} />
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field id="mkgTahunLama" label="MKG tahun lama" error={errors.mkgTahunLama?.[0]}><NumberSelect id="mkgTahunLama" value={values.mkgTahunLama} values={yearOptions} disabled={submitting} invalid={Boolean(errors.mkgTahunLama?.length)} onChange={(value) => setValue("mkgTahunLama", value)} /></Field>
              <Field id="mkgBulanLama" label="MKG bulan lama" error={errors.mkgBulanLama?.[0]}><NumberSelect id="mkgBulanLama" value={values.mkgBulanLama} values={monthOptions} disabled={submitting} invalid={Boolean(errors.mkgBulanLama?.length)} onChange={(value) => setValue("mkgBulanLama", value)} /></Field>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="border-b"><CardTitle>3. KGB baru</CardTitle><CardDescription>Gaji baru dihitung otomatis berdasarkan golongan dan masa kerja golongan.</CardDescription></CardHeader>
          <CardContent className="grid gap-5 md:grid-cols-2">
            <div className="grid grid-cols-2 gap-4 md:col-span-2">
              <Field id="mkgTahunBaru" label="MKG tahun baru" error={errors.mkgTahunBaru?.[0]}><NumberSelect id="mkgTahunBaru" value={values.mkgTahunBaru} values={yearOptions} disabled={submitting} invalid={Boolean(errors.mkgTahunBaru?.length)} onChange={(value) => setValue("mkgTahunBaru", value)} /></Field>
              <Field id="mkgBulanBaru" label="MKG bulan baru" error={errors.mkgBulanBaru?.[0]}><NumberSelect id="mkgBulanBaru" value={values.mkgBulanBaru} values={monthOptions} disabled={submitting} invalid={Boolean(errors.mkgBulanBaru?.length)} onChange={(value) => setValue("mkgBulanBaru", value)} /></Field>
            </div>
            <ReadOnlyField id="gajiBaruOtomatis" label="Gaji baru" value={gajiBaru === null ? "" : formatRupiah(gajiBaru)} placeholder={employee ? "MKG tidak tersedia untuk golongan ini" : "Pilih pegawai dan MKG"} />
            <ReadOnlyField id="terbilangGajiBaruOtomatis" label="Terbilang gaji baru" value={gajiBaru === null ? "" : terbilangRupiah(gajiBaru)} />
            <Field id="tmtKgbBaru" label="TMT KGB baru" error={errors.tmtKgbBaru?.[0]}>
              <Input id="tmtKgbBaru" type="date" value={values.tmtKgbBaru} onChange={(e) => setValue("tmtKgbBaru", e.target.value)} {...inputProps("tmtKgbBaru")} />
            </Field>
            <ReadOnlyField id="tmtKgbBerikutnyaOtomatis" label="TMT KGB berikutnya" value={tmtDepan ? formatIndonesianDate(tmtDepan) : ""} placeholder={values.mkgTahunBaru === "32" ? "Dikosongkan karena MKG sudah 32 tahun" : "Terisi otomatis 2 tahun setelah TMT baru"} />
          </CardContent>
        </Card>

        <div tabIndex={errors.signatory?.length ? -1 : undefined} data-signatory-error={errors.signatory?.length ? "" : undefined}>
          <SignatoryField value={signatory} onChange={(value) => {
            modal?.onDirty();
            setSignatory(value);
            setErrors(current => ({ ...current, signatory: [] }));
          }} options={signatories} disabled={submitting} error={errors.signatory?.[0]} />
        </div>
      </div>

      <div className={cn("shrink-0 space-y-2 border-t bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6", !modal && "sticky bottom-4 z-10 mt-5 rounded-xl border shadow-lg")}>
        {submitError && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{submitError}</p>}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <p className="mr-auto hidden text-xs text-zinc-600 sm:block">Kolom bertanda <span className="text-destructive">*</span> wajib diisi.</p>
          {modal && <Button type="button" variant="outline" size="lg" disabled={submitting} onClick={modal.onCancel}>Batal</Button>}
          <Button type="submit" size="lg" disabled={submitting || employees.length === 0} className={cn("bg-indigo-700 text-white hover:bg-indigo-800", modal && "flex-1 sm:flex-none")}>
            {submitting ? <><LoaderCircle className="animate-spin" />Menyimpan…</> : <><Download />{editing ? "Simpan dan unduh DOCX" : "Simpan & unduh Word"}</>}
          </Button>
        </div>
      </div>
    </form>
  );
}
