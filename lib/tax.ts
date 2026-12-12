/** Konfigurasi PPN servis (disimpan di app_settings, hanya Super Admin yang dapat mengubah). */
export type TaxConfig = { enabled: boolean; pkp: boolean; rate: number; method: 'normal' | 'dpp_nilai_lain'; num: number; den: number };
export type TaxResult = { applied: boolean; method: string | null; rate: number; num: number | null; den: number | null; dpp: number; tax: number };

type Settings = Record<string, unknown>;
const bool = (v: unknown, d: boolean) => (v === true || v === 'true' ? true : v === false || v === 'false' ? false : d);
const nnum = (v: unknown, d: number) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));

export function taxConfigFrom(st: Settings): TaxConfig {
  return {
    enabled: bool(st.ppn_enabled, false), pkp: bool(st.company_pkp, false), rate: nnum(st.ppn_rate, 12),
    method: st.ppn_method === 'normal' ? 'normal' : 'dpp_nilai_lain', num: nnum(st.ppn_dpp_numerator, 11), den: nnum(st.ppn_dpp_denominator, 12),
  };
}

/** Konfigurasi valid? (sama dengan pemeriksaan di database `_svc_calc_tax`) */
export function taxConfigError(c: TaxConfig): string | null {
  if (!(c.rate >= 0 && c.rate <= 100)) return 'Tarif PPN harus antara 0 dan 100.';
  if (!Number.isInteger(c.num) || !Number.isInteger(c.den) || c.num <= 0 || c.den <= 0 || c.num > c.den) return 'Pembilang/penyebut DPP harus bilangan bulat positif dan pembilang tidak boleh melebihi penyebut.';
  return null;
}

/** Cermin `_svc_calc_tax` di SQL. PPN hanya dipungut bila saklar aktif DAN perusahaan PKP. Pembulatan ke rupiah penuh (half away from zero seperti `round()` Postgres). */
export function computeTax(subtotal: number, c: TaxConfig): TaxResult {
  if (!(c.enabled && c.pkp) || subtotal <= 0) return { applied: false, method: null, rate: 0, num: null, den: null, dpp: 0, tax: 0 };
  const num = c.method === 'normal' ? 1 : c.num, den = c.method === 'normal' ? 1 : c.den;
  const dpp = Math.round((subtotal * num) / den);
  return { applied: true, method: c.method, rate: c.rate, num, den, dpp, tax: Math.round((dpp * c.rate) / 100) };
}

/** Penjelasan singkat metode untuk tampilan/cetak. */
export function taxLabel(rate: number, method: string | null, num: number | null, den: number | null): string {
  const eff = method === 'dpp_nilai_lain' && num && den ? Math.round(((rate * num) / den) * 100) / 100 : rate;
  const base = `PPN ${rate}%`;
  return method === 'dpp_nilai_lain' && num && den ? `${base} (DPP ${num}/${den}, efektif ${eff}%)` : base;
}
