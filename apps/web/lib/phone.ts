// Egyptian mobile numbers, typed the way people type them (01012345678, with Arabic-Indic digits, spaces or +20),
// turned into the E.164 form the API wants (+201012345678). Anything else is refused here and never sent.

const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';
const EXTENDED = '۰۱۲۳۴۵۶۷۸۹';

function asciiDigits(input: string): string {
  let out = '';
  for (const ch of input) {
    const a = ARABIC_INDIC.indexOf(ch);
    const e = EXTENDED.indexOf(ch);
    out += a >= 0 ? String(a) : e >= 0 ? String(e) : ch;
  }
  return out;
}

/** Returns +20 1X XXXXXXXX, or null if the text is not an Egyptian mobile number (010, 011, 012, 015). */
export function toE164(input: string): string | null {
  const compact = asciiDigits(input).replace(/[\s\-().]/g, '');
  const m = /^(?:\+20|0020|20|0)?(1[0125][0-9]{8})$/.exec(compact);
  return m ? `+20${m[1]}` : null;
}

/** Shows the number without the middle digits, for "we sent a code to ..." (the full number is not repeated on screen). */
export function maskPhone(e164: string): string {
  return `${e164.slice(0, 6)}••••${e164.slice(-3)}`;
}

/** The six digits of the SMS code, typed in any digit script, or null. */
export function toOtpCode(input: string): string | null {
  const digits = asciiDigits(input).replace(/\s/g, '');
  return /^[0-9]{6}$/.test(digits) ? digits : null;
}
