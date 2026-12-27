/**
 * IANA time zones for local times at airports. Each country has a default
 * zone; airports in countries that span several zones are listed explicitly.
 * Daylight saving time comes from the zone rules (Intl in the browser).
 */
const COUNTRY_TZ: Record<string, string> = {
  AE: 'Asia/Dubai', AG: 'America/Antigua', AL: 'Europe/Tirane', AM: 'Asia/Yerevan', AO: 'Africa/Luanda',
  AR: 'America/Argentina/Buenos_Aires', AT: 'Europe/Vienna', AU: 'Australia/Sydney', AW: 'America/Aruba', AZ: 'Asia/Baku',
  BA: 'Europe/Sarajevo', BB: 'America/Barbados', BD: 'Asia/Dhaka', BE: 'Europe/Brussels', BG: 'Europe/Sofia',
  BH: 'Asia/Bahrain', BM: 'Atlantic/Bermuda', BN: 'Asia/Brunei', BO: 'America/La_Paz', BR: 'America/Sao_Paulo',
  BS: 'America/Nassau', BT: 'Asia/Thimphu', BW: 'Africa/Gaborone', BZ: 'America/Belize', CA: 'America/Toronto',
  CD: 'Africa/Kinshasa', CH: 'Europe/Zurich', CI: 'Africa/Abidjan', CK: 'Pacific/Rarotonga', CL: 'America/Santiago',
  CM: 'Africa/Douala', CN: 'Asia/Shanghai', CO: 'America/Bogota', CR: 'America/Costa_Rica', CU: 'America/Havana',
  CV: 'Atlantic/Cape_Verde', CW: 'America/Curacao', CY: 'Asia/Nicosia', CZ: 'Europe/Prague', DE: 'Europe/Berlin',
  DJ: 'Africa/Djibouti', DK: 'Europe/Copenhagen', DO: 'America/Santo_Domingo', DZ: 'Africa/Algiers', EC: 'America/Guayaquil',
  EE: 'Europe/Tallinn', EG: 'Africa/Cairo', ES: 'Europe/Madrid', ET: 'Africa/Addis_Ababa', FI: 'Europe/Helsinki',
  FJ: 'Pacific/Fiji', FR: 'Europe/Paris', GA: 'Africa/Libreville', GB: 'Europe/London', GE: 'Asia/Tbilisi',
  GH: 'Africa/Accra', GM: 'Africa/Banjul', GR: 'Europe/Athens', GT: 'America/Guatemala', GU: 'Pacific/Guam',
  GY: 'America/Guyana', HK: 'Asia/Hong_Kong', HN: 'America/Tegucigalpa', HR: 'Europe/Zagreb', HU: 'Europe/Budapest',
  ID: 'Asia/Jakarta', IE: 'Europe/Dublin', IL: 'Asia/Jerusalem', IN: 'Asia/Kolkata', IQ: 'Asia/Baghdad',
  IR: 'Asia/Tehran', IS: 'Atlantic/Reykjavik', IT: 'Europe/Rome', JM: 'America/Jamaica', JO: 'Asia/Amman',
  JP: 'Asia/Tokyo', KE: 'Africa/Nairobi', KG: 'Asia/Bishkek', KH: 'Asia/Phnom_Penh', KR: 'Asia/Seoul',
  KW: 'Asia/Kuwait', KY: 'America/Cayman', KZ: 'Asia/Almaty', LA: 'Asia/Vientiane', LB: 'Asia/Beirut',
  LC: 'America/St_Lucia', LK: 'Asia/Colombo', LT: 'Europe/Vilnius', LU: 'Europe/Luxembourg', LV: 'Europe/Riga',
  LY: 'Africa/Tripoli', MA: 'Africa/Casablanca', MD: 'Europe/Chisinau', ME: 'Europe/Podgorica', MG: 'Indian/Antananarivo',
  MK: 'Europe/Skopje', ML: 'Africa/Bamako', MM: 'Asia/Yangon', MN: 'Asia/Ulaanbaatar', MO: 'Asia/Macau',
  MT: 'Europe/Malta', MU: 'Indian/Mauritius', MV: 'Indian/Maldives', MW: 'Africa/Blantyre', MX: 'America/Mexico_City',
  MY: 'Asia/Kuala_Lumpur', MZ: 'Africa/Maputo', NA: 'Africa/Windhoek', NC: 'Pacific/Noumea', NG: 'Africa/Lagos',
  NI: 'America/Managua', NL: 'Europe/Amsterdam', NO: 'Europe/Oslo', NP: 'Asia/Kathmandu', NZ: 'Pacific/Auckland',
  OM: 'Asia/Muscat', PA: 'America/Panama', PE: 'America/Lima', PF: 'Pacific/Tahiti', PG: 'Pacific/Port_Moresby',
  PH: 'Asia/Manila', PK: 'Asia/Karachi', PL: 'Europe/Warsaw', PR: 'America/Puerto_Rico', PT: 'Europe/Lisbon',
  PY: 'America/Asuncion', QA: 'Asia/Qatar', RE: 'Indian/Reunion', RO: 'Europe/Bucharest', RS: 'Europe/Belgrade',
  RU: 'Europe/Moscow', RW: 'Africa/Kigali', SA: 'Asia/Riyadh', SB: 'Pacific/Guadalcanal', SC: 'Indian/Mahe',
  SD: 'Africa/Khartoum', SE: 'Europe/Stockholm', SG: 'Asia/Singapore', SI: 'Europe/Ljubljana', SK: 'Europe/Bratislava',
  SN: 'Africa/Dakar', SR: 'America/Paramaribo', SV: 'America/El_Salvador', SX: 'America/Lower_Princes', TC: 'America/Grand_Turk',
  TH: 'Asia/Bangkok', TN: 'Africa/Tunis', TO: 'Pacific/Tongatapu', TR: 'Europe/Istanbul', TT: 'America/Port_of_Spain',
  TW: 'Asia/Taipei', TZ: 'Africa/Dar_es_Salaam', UA: 'Europe/Kiev', UG: 'Africa/Kampala', US: 'America/New_York',
  UY: 'America/Montevideo', UZ: 'Asia/Tashkent', VE: 'America/Caracas', VN: 'Asia/Ho_Chi_Minh', VU: 'Pacific/Efate',
  WS: 'Pacific/Apia', ZA: 'Africa/Johannesburg', ZM: 'Africa/Lusaka', ZW: 'Africa/Harare',
};

/** Airports outside their country's default zone. */
const ZONES: Record<string, string> = {
  // United States (default Eastern)
  'America/Chicago': 'ORD MDW DFW IAH MSP BNA AUS SAT MSY STL MCI MKE MEM OMA OKC TUL LIT BHM DSM ICT',
  'America/Denver': 'DEN SLC ABQ BOI BZN JAC ASE COS ELP',
  'America/Phoenix': 'PHX TUS',
  'America/Los_Angeles': 'LAX SFO SJC OAK SEA LAS SAN PDX SMF SNA BUR ONT LGB PSP FAT RNO',
  'Pacific/Honolulu': 'HNL OGG KOA LIH',
  'America/Anchorage': 'ANC FAI',
  'America/Juneau': 'JNU',
  // Canada (default Toronto)
  'America/Vancouver': 'YVR YYJ YLW',
  'America/Edmonton': 'YYC YEG',
  'America/Winnipeg': 'YWG',
  'America/Regina': 'YXE',
  'America/Halifax': 'YHZ',
  'America/Moncton': 'YQM',
  'America/St_Johns': 'YYT',
  'America/Whitehorse': 'YXY',
  // Mexico (default Mexico City)
  'America/Cancun': 'CUN CZM',
  'America/Tijuana': 'TIJ',
  'America/Mazatlan': 'SJD MZT',
  'America/Monterrey': 'MTY',
  // Brazil (default Sao Paulo)
  'America/Bahia': 'SSA',
  'America/Recife': 'REC',
  'America/Fortaleza': 'FOR NAT',
  'America/Belem': 'BEL',
  'America/Manaus': 'MAO',
  // Russia (default Moscow)
  'Asia/Yekaterinburg': 'SVX UFA',
  'Asia/Novosibirsk': 'OVB',
  'Asia/Krasnoyarsk': 'KJA',
  'Asia/Irkutsk': 'IKT',
  'Asia/Vladivostok': 'VVO KHV',
  // Australia (default Sydney)
  'Australia/Melbourne': 'MEL',
  'Australia/Brisbane': 'BNE OOL CNS TSV HTI MCY',
  'Australia/Perth': 'PER BME',
  'Australia/Adelaide': 'ADL',
  'Australia/Darwin': 'DRW AYQ',
  'Australia/Hobart': 'HBA LST',
  // Indonesia (default Jakarta)
  'Asia/Makassar': 'DPS UPG LOP BPN MDC',
  // Islands and other split countries
  'Pacific/Easter': 'IPC',
  'America/Punta_Arenas': 'PUQ',
  'Pacific/Galapagos': 'GPS',
  'Atlantic/Madeira': 'FNC',
  'Atlantic/Azores': 'PDL',
  'Atlantic/Canary': 'LPA TFS ACE FUE TFN',
  'Africa/Lubumbashi': 'FBM',
};

const AIRPORT_TZ: Record<string, string> = {};
for (const [zone, codes] of Object.entries(ZONES)) for (const code of codes.split(' ')) AIRPORT_TZ[code] = zone;

export function airportTimeZone(code: string, country: string): string {
  return AIRPORT_TZ[code] ?? COUNTRY_TZ[country] ?? 'UTC';
}
