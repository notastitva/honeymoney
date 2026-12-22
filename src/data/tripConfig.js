/**
 * Centralized trip configuration module.
 * Edit this file to customize the guide for a different trip, dates, budget, or destinations.
 */
export const TRIP_CONFIG = {
  id: 'honeymoon_2027',
  title: 'Astitva & Irya — Goa & Lakshadweep',
  shortTitle: 'Goa & Lakshadweep Pocket Guide',
  dateLabel: 'Mar 6–13, 2027 · 7N / 8D',
  year: 2027,
  month: 3,
  startDay: 6,
  endDay: 13,
  totalDays: 8,
  defaultBudgetCap: 160000,
  defaultCashBuffer: '3500',
  currencySymbol: '₹',
  locale: 'en-IN',
  calendarName: 'Goa & Lakshadweep Honeymoon (Mar 2027)',
  calendarProdId: '-//Honeymoon Pocket Guide//Goa Lakshadweep 2027//EN',
  calendarUidPrefix: 'honeymoon-2027-',
  storageKeys: {
    state: 'honeymoon_2027_stable_v1',
    theme: 'honeymoon_2027_theme_v1',
    weatherCache: 'honeymoon_2027_weather_cache_v1',
    cloudHint: 'honeymoon_cloud_was_signed_in_v1',
  },
  regions: {
    goa: {
      key: 'goa',
      label: 'North Goa',
      days: [1, 2, 3],
      accentColor: '#0d9488',
      marine: false,
      coords: { lat: 15.588, lon: 73.758, fallbackLabel: 'North Goa 31°C · Sunny' },
    },
    lakshadweep: {
      key: 'agatti',
      label: 'Agatti & Atolls',
      days: [4, 5, 6, 7, 8],
      accentColor: '#0284c7',
      marine: true,
      coords: { lat: 10.858, lon: 72.194, fallbackLabel: 'Agatti 29°C · Gentle breeze' },
    },
  },
  milestones: [
    { date: '2027-02-18', label: 'Lakshadweep Entry Permit deadline' },
    { date: '2027-03-04', label: 'ATR-72 baggage weigh-in (15 kg + 7 kg)' },
    { date: '2027-03-06', label: 'Day 1 departure — DEL to GOX' },
    { date: '2027-03-08', label: 'Withdraw Goa ATM Island Cash before Day 4 flight' },
    { date: '2027-03-09', label: 'Day 4 flight — GOX to AGX (FLY91)' },
    { date: '2027-03-12', label: 'Confirm return sea-swell & speedboat timing' },
    { date: '2027-03-13', label: 'Return flights — AGX to GOX to DEL' },
  ],
};
