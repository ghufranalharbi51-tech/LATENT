import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max';

export const defaultPhoneCountry: CountryCode = 'SA';
export const invalidWorkPhone = 'Enter a valid number for the selected country or include its international dialing code.';

export function normalizePhoneDigits(value: string) {
  return value.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, digit => String(digit.charCodeAt(0) & 15));
}

/** Parses a complete number without extracting it from arbitrary text. */
export function parseWorkPhone(value: string, country?: CountryCode) {
  const text = normalizePhoneDigits(value).trim();
  if (text.length > 40 || !/^\+?[0-9 ().-]+$/.test(text) || /[()]/.test(text.replace(/\([0-9]+\)/g, ''))) return;
  const digits = text.replace(/\D/g, '');
  const international = text.startsWith('+') ? '+' + digits
    : text.startsWith('00') ? '+' + digits.slice(2) : undefined;
  if (!international && !country) return;

  const phone = parsePhoneNumberFromString(international ?? text, { defaultCountry: country, extract: false });
  if (!phone || phone.ext || !/^\+[1-9]\d{1,14}$/.test(phone.number) || !phone.isValid()) return;
  if (international) {
    // Do not silently strip a second code or a national prefix from an explicit international number.
    if (phone.number !== international) return;
  } else {
    if (phone.country !== country || digits === phone.number.slice(1)) return;
  }
  return phone;
}
