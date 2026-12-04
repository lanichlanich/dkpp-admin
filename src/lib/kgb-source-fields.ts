export const KGB_SOURCE_MAX_BYTES = 4 * 1024 * 1024;
export const kgbSourceLabels = {
  nip: "NIP pegawai", gajiLama: "Gaji lama", pejabatKgbLama: "Pejabat SK lama", nomorKgbLama: "Nomor SK lama",
  tglKgbLama: "Tanggal SK lama", tmtKgbLama: "TMT KGB lama", mkgTahunLama: "MKG lama (tahun)",
  mkgBulanLama: "MKG lama (bulan)", tmtKgbBaru: "TMT KGB baru",
} as const;
export type KgbSourceFields = Partial<Record<keyof typeof kgbSourceLabels, string>>;
const fields = Object.keys(kgbSourceLabels) as (keyof KgbSourceFields)[];
function isDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
export function normalizeKgbSource(input: Record<string, unknown>): KgbSourceFields {
  const result: KgbSourceFields = {};
  for (const key of fields) {
    const value = typeof input[key] === "string" ? input[key].trim() : "";
    if (!value || /[<>\p{Cc}\p{Cf}]/u.test(value)) continue;
    const valid = key === "nip" ? /^\d{18}$/.test(value)
      : key === "gajiLama" ? /^\d{1,9}$/.test(value) && +value > 0 && +value <= 100_000_000
      : key === "mkgTahunLama" || key === "mkgBulanLama" ? /^\d{1,2}$/.test(value) && +value <= (key === "mkgTahunLama" ? 32 : 12)
      : key === "tglKgbLama" || key.startsWith("tmt") ? isDate(value)
      : key === "pejabatKgbLama" ? value.length >= 3 && value.length <= 150 : value.length <= 100;
    if (valid) result[key] = key.startsWith("mkg") || key === "gajiLama" ? String(+value) : value;
  }
  if (result.tmtKgbBaru && result.tmtKgbLama && result.tmtKgbBaru <= result.tmtKgbLama) delete result.tmtKgbBaru;
  return result;
}
export function kgbImportPatch(source: KgbSourceFields, selectedNip: string, matched: boolean) {
  if (!matched || !source.nip || (selectedNip && selectedNip !== source.nip)) return null;
  const patch: KgbSourceFields & { mkgTahunBaru?: string; mkgBulanBaru?: string } = { ...source };
  if (source.tmtKgbLama && source.tmtKgbBaru && source.mkgTahunLama !== undefined && +source.mkgTahunLama <= 30) {
    const start = new Date(source.tmtKgbLama);
    const year = start.getUTCFullYear() + 2, month = start.getUTCMonth();
    const day = Math.min(start.getUTCDate(), new Date(Date.UTC(year, month + 1, 0)).getUTCDate());
    if (new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10) === source.tmtKgbBaru) {
      patch.mkgTahunBaru = String(+source.mkgTahunLama + 2);
      if (source.mkgBulanLama !== undefined) patch.mkgBulanBaru = source.mkgBulanLama;
    }
  }
  return patch;
}
export function kgbSourceType(bytes: Uint8Array, declared: string) {
  const starts = (...signature: number[]) => signature.every((value, index) => bytes[index] === value);
  const type = starts(37,80,68,70,45) ? "application/pdf"
    : starts(137,80,78,71,13,10,26,10) ? "image/png" : starts(255,216,255) ? "image/jpeg" : null;
  return type && (!declared || declared === "application/octet-stream" || declared === type) ? type : null;
}
