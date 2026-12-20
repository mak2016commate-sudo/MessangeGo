import { getCountries, getCountryCallingCode, AsYouType, parsePhoneNumberFromString, getExampleNumber } from 'libphonenumber-js';
import examples from 'libphonenumber-js/mobile/examples';

const names = new Intl.DisplayNames(['ru'], { type: 'region' });

const POPULAR = ['RU', 'BY', 'KZ', 'UA', 'UZ', 'KG', 'AM', 'AZ', 'GE', 'TJ', 'MD', 'US', 'DE', 'TR'];

export const COUNTRIES = getCountries()
  .map((code) => {
    let name = code;
    try { name = names.of(code) || code; } catch { /* ignore */ }
    return { code, name, dial: '+' + getCountryCallingCode(code) };
  })
  .sort((a, b) => a.name.localeCompare(b.name, 'ru'));

export const POPULAR_COUNTRIES = POPULAR.map((c) => COUNTRIES.find((x) => x.code === c)).filter(Boolean);

export const countryByCode = (code) => COUNTRIES.find((c) => c.code === code);

export function guessCountry() {
  const langs = navigator.languages || [navigator.language];
  for (const l of langs) {
    const region = l.split('-')[1]?.toUpperCase();
    if (region && countryByCode(region)) return region;
  }
  const lang = (navigator.language || 'ru').slice(0, 2);
  return { ru: 'RU', uk: 'UA', be: 'BY', kk: 'KZ', uz: 'UZ', en: 'US', de: 'DE', tr: 'TR' }[lang] || 'RU';
}

export function formatNational(digits, country) {
  return new AsYouType(country).input(digits);
}

export function examplePlaceholder(country) {
  try { return getExampleNumber(country, examples)?.formatNational() || ''; } catch { return ''; }
}

export function validatePhone(digits, country) {
  const p = parsePhoneNumberFromString(digits, country);
  return p && p.isValid() ? p : null;
}

export function formatInternational(e164) {
  const p = parsePhoneNumberFromString(e164 || '');
  return p ? p.formatInternational() : e164;
}

/** Разбор вставленного номера с «+» — определяет страну. */
export function detectFromInternational(raw) {
  const p = parsePhoneNumberFromString(raw);
  if (p?.country) return { country: p.country, national: p.nationalNumber };
  return null;
}
