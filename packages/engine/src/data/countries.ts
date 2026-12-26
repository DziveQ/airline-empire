export type RegionId = 'NA' | 'LATAM' | 'EU' | 'ME' | 'AF' | 'AS' | 'OC';

export interface Region {
  id: RegionId;
  name: string;
  currency: string;
}

export const REGIONS: Record<RegionId, Region> = {
  NA: { id: 'NA', name: 'North America', currency: 'USD' },
  LATAM: { id: 'LATAM', name: 'Latin America & Caribbean', currency: 'LAC' },
  EU: { id: 'EU', name: 'Europe', currency: 'EUR' },
  ME: { id: 'ME', name: 'Middle East', currency: 'MEC' },
  AF: { id: 'AF', name: 'Africa', currency: 'AFC' },
  AS: { id: 'AS', name: 'Asia', currency: 'ASC' },
  OC: { id: 'OC', name: 'Oceania', currency: 'OCD' },
};

export interface Country {
  code: string;
  name: string;
  region: RegionId;
  /** Relative prosperity (GDP per capita proxy). 1.0 = high-income average. */
  econ: number;
}

const C: [string, string, RegionId, number][] = [
  ['US', 'United States', 'NA', 1.2], ['CA', 'Canada', 'NA', 1.05], ['MX', 'Mexico', 'NA', 0.45],
  ['PR', 'Puerto Rico', 'LATAM', 0.7], ['BS', 'Bahamas', 'LATAM', 0.7], ['JM', 'Jamaica', 'LATAM', 0.3],
  ['DO', 'Dominican Republic', 'LATAM', 0.35], ['CU', 'Cuba', 'LATAM', 0.25], ['PA', 'Panama', 'LATAM', 0.55],
  ['CR', 'Costa Rica', 'LATAM', 0.45], ['SV', 'El Salvador', 'LATAM', 0.25], ['GT', 'Guatemala', 'LATAM', 0.25],
  ['BB', 'Barbados', 'LATAM', 0.5], ['AW', 'Aruba', 'LATAM', 0.6], ['SX', 'Sint Maarten', 'LATAM', 0.6],
  ['TT', 'Trinidad and Tobago', 'LATAM', 0.5], ['BR', 'Brazil', 'LATAM', 0.4], ['AR', 'Argentina', 'LATAM', 0.42],
  ['CL', 'Chile', 'LATAM', 0.55], ['PE', 'Peru', 'LATAM', 0.35], ['CO', 'Colombia', 'LATAM', 0.35],
  ['EC', 'Ecuador', 'LATAM', 0.3], ['VE', 'Venezuela', 'LATAM', 0.2], ['UY', 'Uruguay', 'LATAM', 0.55],
  ['PY', 'Paraguay', 'LATAM', 0.3], ['BO', 'Bolivia', 'LATAM', 0.25],
  ['HN', 'Honduras', 'LATAM', 0.2], ['NI', 'Nicaragua', 'LATAM', 0.18], ['BZ', 'Belize', 'LATAM', 0.35], ['GY', 'Guyana', 'LATAM', 0.4], ['SR', 'Suriname', 'LATAM', 0.35], ['KY', 'Cayman Islands', 'LATAM', 0.9], ['TC', 'Turks and Caicos', 'LATAM', 0.7], ['LC', 'Saint Lucia', 'LATAM', 0.45], ['CW', 'Curacao', 'LATAM', 0.55], ['AG', 'Antigua and Barbuda', 'LATAM', 0.6], ['BM', 'Bermuda', 'LATAM', 1.3],
  ['GB', 'United Kingdom', 'EU', 1.0], ['IE', 'Ireland', 'EU', 1.2], ['FR', 'France', 'EU', 0.95],
  ['DE', 'Germany', 'EU', 1.05], ['NL', 'Netherlands', 'EU', 1.1], ['BE', 'Belgium', 'EU', 1.0],
  ['CH', 'Switzerland', 'EU', 1.3], ['AT', 'Austria', 'EU', 1.05], ['ES', 'Spain', 'EU', 0.8],
  ['PT', 'Portugal', 'EU', 0.65], ['IT', 'Italy', 'EU', 0.8], ['DK', 'Denmark', 'EU', 1.15],
  ['SE', 'Sweden', 'EU', 1.05], ['NO', 'Norway', 'EU', 1.3], ['FI', 'Finland', 'EU', 1.0],
  ['IS', 'Iceland', 'EU', 1.15], ['PL', 'Poland', 'EU', 0.6], ['CZ', 'Czechia', 'EU', 0.7],
  ['HU', 'Hungary', 'EU', 0.55], ['RO', 'Romania', 'EU', 0.5], ['BG', 'Bulgaria', 'EU', 0.4],
  ['RS', 'Serbia', 'EU', 0.35], ['HR', 'Croatia', 'EU', 0.55], ['SI', 'Slovenia', 'EU', 0.7],
  ['LT', 'Lithuania', 'EU', 0.6], ['LV', 'Latvia', 'EU', 0.55], ['EE', 'Estonia', 'EU', 0.65],
  ['UA', 'Ukraine', 'EU', 0.25], ['GR', 'Greece', 'EU', 0.6], ['CY', 'Cyprus', 'EU', 0.75],
  ['MT', 'Malta', 'EU', 0.8], ['TR', 'Turkey', 'EU', 0.5], ['RU', 'Russia', 'EU', 0.45],
  ['LU', 'Luxembourg', 'EU', 1.4], ['ME', 'Montenegro', 'EU', 0.4], ['AL', 'Albania', 'EU', 0.3], ['BA', 'Bosnia and Herzegovina', 'EU', 0.3], ['MK', 'North Macedonia', 'EU', 0.3], ['MD', 'Moldova', 'EU', 0.25], ['SK', 'Slovakia', 'EU', 0.6],
  ['AE', 'United Arab Emirates', 'ME', 1.15], ['QA', 'Qatar', 'ME', 1.25], ['BH', 'Bahrain', 'ME', 0.85],
  ['OM', 'Oman', 'ME', 0.65], ['KW', 'Kuwait', 'ME', 0.9], ['SA', 'Saudi Arabia', 'ME', 0.8],
  ['JO', 'Jordan', 'ME', 0.3], ['IL', 'Israel', 'ME', 0.95], ['LB', 'Lebanon', 'ME', 0.3],
  ['EG', 'Egypt', 'ME', 0.25], ['IR', 'Iran', 'ME', 0.3], ['IQ', 'Iraq', 'ME', 0.25],
  ['ZA', 'South Africa', 'AF', 0.35], ['ET', 'Ethiopia', 'AF', 0.12], ['KE', 'Kenya', 'AF', 0.18],
  ['TZ', 'Tanzania', 'AF', 0.13], ['UG', 'Uganda', 'AF', 0.12], ['RW', 'Rwanda', 'AF', 0.13],
  ['NG', 'Nigeria', 'AF', 0.18], ['GH', 'Ghana', 'AF', 0.2], ['SN', 'Senegal', 'AF', 0.15],
  ['CI', "Cote d'Ivoire", 'AF', 0.18], ['MA', 'Morocco', 'AF', 0.3], ['TN', 'Tunisia', 'AF', 0.3],
  ['DZ', 'Algeria', 'AF', 0.3], ['AO', 'Angola', 'AF', 0.2], ['MU', 'Mauritius', 'AF', 0.5],
  ['SC', 'Seychelles', 'AF', 0.6], ['MG', 'Madagascar', 'AF', 0.1], ['NA', 'Namibia', 'AF', 0.3],
  ['ZM', 'Zambia', 'AF', 0.15], ['ZW', 'Zimbabwe', 'AF', 0.15], ['SD', 'Sudan', 'AF', 0.12],
  ['CM', 'Cameroon', 'AF', 0.15], ['CD', 'DR Congo', 'AF', 0.08], ['MZ', 'Mozambique', 'AF', 0.08], ['BW', 'Botswana', 'AF', 0.35], ['CV', 'Cape Verde', 'AF', 0.3], ['GM', 'Gambia', 'AF', 0.1], ['ML', 'Mali', 'AF', 0.1], ['LY', 'Libya', 'AF', 0.3], ['DJ', 'Djibouti', 'AF', 0.2], ['GA', 'Gabon', 'AF', 0.35], ['RE', 'Reunion', 'AF', 0.7], ['MW', 'Malawi', 'AF', 0.08],
  ['IN', 'India', 'AS', 0.25], ['PK', 'Pakistan', 'AS', 0.18], ['BD', 'Bangladesh', 'AS', 0.2],
  ['LK', 'Sri Lanka', 'AS', 0.28], ['MV', 'Maldives', 'AS', 0.5], ['NP', 'Nepal', 'AS', 0.15],
  ['CN', 'China', 'AS', 0.55], ['HK', 'Hong Kong', 'AS', 1.05], ['MO', 'Macau', 'AS', 1.0],
  ['TW', 'Taiwan', 'AS', 0.85], ['JP', 'Japan', 'AS', 0.95], ['KR', 'South Korea', 'AS', 0.9],
  ['MN', 'Mongolia', 'AS', 0.3], ['SG', 'Singapore', 'AS', 1.3], ['MY', 'Malaysia', 'AS', 0.6],
  ['TH', 'Thailand', 'AS', 0.45], ['ID', 'Indonesia', 'AS', 0.35], ['PH', 'Philippines', 'AS', 0.3],
  ['VN', 'Vietnam', 'AS', 0.32], ['KH', 'Cambodia', 'AS', 0.2], ['MM', 'Myanmar', 'AS', 0.15],
  ['LA', 'Laos', 'AS', 0.18], ['BN', 'Brunei', 'AS', 0.8], ['KZ', 'Kazakhstan', 'AS', 0.45],
  ['UZ', 'Uzbekistan', 'AS', 0.2], ['AZ', 'Azerbaijan', 'AS', 0.35], ['GE', 'Georgia', 'AS', 0.35],
  ['AM', 'Armenia', 'AS', 0.35],
  ['BT', 'Bhutan', 'AS', 0.3], ['KG', 'Kyrgyzstan', 'AS', 0.15],
  ['AU', 'Australia', 'OC', 1.15], ['NZ', 'New Zealand', 'OC', 1.0], ['FJ', 'Fiji', 'OC', 0.35],
  ['PF', 'French Polynesia', 'OC', 0.6], ['NC', 'New Caledonia', 'OC', 0.7], ['PG', 'Papua New Guinea', 'OC', 0.18],
  ['GU', 'Guam', 'OC', 0.8],
  ['WS', 'Samoa', 'OC', 0.3], ['TO', 'Tonga', 'OC', 0.3], ['VU', 'Vanuatu', 'OC', 0.25], ['CK', 'Cook Islands', 'OC', 0.4], ['SB', 'Solomon Islands', 'OC', 0.15],
];

export const COUNTRIES: Record<string, Country> = Object.fromEntries(
  C.map(([code, name, region, econ]) => [code, { code, name, region, econ }]),
);
