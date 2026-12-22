/**
 * What the columns of a bank, card or wallet statement are called, in the languages of the places people bank. A header is tested by whole words
 * (Latin scripts, accents folded) or by its characters (other scripts), so "af" is Dutch for "out" but "after" is not. Used as a second
 * opinion next to the English, Dutch, German and Spanish names the statement reader already knew; it never replaces them.
 */
export type Role = "date" | "desc" | "out" | "in" | "amount";

const LATIN: Record<Role, string> = {
  date: "date datum fecha data dato dátum tarih tarikh tanggal ngay buchungstag valuta valutadatum booking posted pvm paivamaara kirjauspaiva dag tgl fecha_operacion data_operacao data_operazione data_contabile data_valuta datum_boeking",
  desc: "description details detail memo narrative reference payee merchant name particulars omschrijving beschrijving verwendungszweck buchungstext libelle libelles libelle_operation concepto descripcion descrizione causale descricao historico lancamento opis tytul beskrivning text tekst selitys viesti aciklama keterangan uraian butiran popis leiras kozlemeny descriere explicatii beneficiario beneficiaire empfanger mottaker mottagare saaja odbiorca",
  out: "debit debet debite withdrawal withdrawals paid_out money_out outgoing soll af cargo cargos retiro retiros retirada uscite dare addebito addebiti saida saidas debito obciazenia wn utgifter uttag udgift utgift ulos maksut borc cikis keluar pengeluaran penarikan ghi_no chi rut odepsano terheles plati cheltuieli ausgaben",
  in: "credit kredit credito deposit deposits paid_in money_in incoming haben bij abono abonos ingreso ingresos entrate avere accredito accrediti entrada entradas uznania ma inkomst insattning indbetaling tulo talletus alacak giris masuk pemasukan setoran ghi_co thu nop prijato jovairas incasari einnahmen",
  amount: "amount value sum bedrag betrag importe montant importo valor kwota belopp belop maara tutar jumlah so_tien castka osszeg suma kwota_operacji tutari monto",
};
const WORDS: Record<Role, Set<string>> = { date: new Set(), desc: new Set(), out: new Set(), in: new Set(), amount: new Set() };
const PHRASES: Record<Role, string[]> = { date: [], desc: [], out: [], in: [], amount: [] };
for (const role of Object.keys(LATIN) as Role[]) {
  for (const t of LATIN[role].split(/\s+/)) {
    const folded = fold(t);
    if (folded.includes("_")) PHRASES[role].push(folded.replace(/_/g, " "));
    else WORDS[role].add(folded);
  }
}

/** Scripts without word spaces or with their own letters: matched as pieces of the header. */
const NATIVE: Record<Role, RegExp> = {
  date: /日付|日期|取引日|ご利用日|年月日|거래일|일자|วันที่|ရက်စွဲ|दिनांक|तारीख|تاريخ|التاريخ|дата|ημερομηνί|ημερομηνι|ngày/i,
  desc: /摘要|内容|交易说明|交易說明|用途|備考|적요|내용|รายการ|รายละเอียด|အကြောင်းအရာ|အသေးစိတ်|विवरण|البيان|الوصف|تفاصيل|описание|назначение|детали|контрагент|περιγραφ|diễn giải|nội dung|mô tả/i,
  out: /出金|支出|引出|お支払|借方|출금|지출|ถอน|เงินออก|ငွေထုတ်|खर्च|निकासी|डेबिट|مدين|سحب|مسحوبات|расход|списание|дебет|χρέωση|χρεωση|ghi nợ/i,
  in: /入金|収入|預入|貸方|입금|수입|ฝาก|เงินเข้า|ငွေသွင်း|जमा|क्रेडिट|دائن|إيداع|ايداع|приход|зачисление|кредит|πίστωση|πιστωση|ghi có/i,
  amount: /金額|金额|금액|จำนวนเงิน|ပမာဏ|राशि|المبلغ|сумма|ποσό|ποσο|số tiền/i,
};

function fold(s: string): string { return s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/ı/g, "i").replace(/ß/g, "ss"); }

/** The roles a header could play, for one lower-cased header. */
export function rolesOf(header: string): Role[] {
  const raw = header.toLowerCase();
  const f = fold(header);
  const tokens = f.split(/[^a-z0-9]+/).filter(Boolean);
  const joined = ` ${tokens.join(" ")} `;
  const out: Role[] = [];
  for (const role of Object.keys(LATIN) as Role[]) {
    if (tokens.some((t) => WORDS[role].has(t)) || PHRASES[role].some((p) => joined.includes(` ${p} `)) || NATIVE[role].test(raw)) out.push(role);
  }
  return out;
}

/** Index of the first column that can play `role`, skipping the ones in `not`. */
export function findRole(head: string[], role: Role, not: ReadonlySet<number> = new Set()): number {
  return head.findIndex((h, i) => !not.has(i) && rolesOf(h).includes(role));
}

const DIGITS: [RegExp, number][] = [[/[٠-٩]/g, 0x0660], [/[۰-۹]/g, 0x06f0], [/[०-९]/g, 0x0966], [/[๐-๙]/g, 0x0e50], [/[၀-၉]/g, 0x1040], [/[０-９]/g, 0xff10], [/[০-৯]/g, 0x09e6]];
/** Digits written in Arabic-Indic, Persian, Devanagari, Bengali, Thai, Burmese or full-width forms become 0-9. Everything else is untouched. */
export function asciiDigits(s: string): string {
  let r = s;
  for (const [rx, base] of DIGITS) r = r.replace(rx, (c) => String(c.charCodeAt(0) - base));
  return r;
}
