// Shared contact-form choices. Keep these labels and values aligned with the
// inquiry form and the server-side validation/storage code.
// Store country identifiers compactly, then split them into values for form-option generation.
// Submitted codes remain stable even if English display names change.
const countryCodes = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ ' +
  'BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM ' +
  'DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS ' +
  'GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN ' +
  'KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ ' +
  'MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM ' +
  'PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV ' +
  'SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI ' +
  'VN VU WF WS YE YT ZA ZM ZW'
).split(' ');
const countryNames = new Intl.DisplayNames(['en'], { type: 'region' });

// Export canonical types, countries, pillars, support choices, ranges, and page sources.
// EJS uses them to build controls and routes/srca.js uses the same values to validate submissions.
module.exports = {
  types: {
    donor: 'Donor', funder: 'Funder', university: 'University',
    business: 'Business', 'volunteer-mentor': 'Volunteer / mentor', other: 'Other'
  },
  // Convert codes to English labels and sort alphabetically for an easy-to-scan select list.
  countries: Object.fromEntries(countryCodes
    .map(code => [code, countryNames.of(code)])
    .sort((a, b) => a[1].localeCompare(b[1]))),
  pillars: ['Education', 'Basic Human Needs', 'Job Creation'],
  support: ['Funding', 'Student projects', 'Mentoring', 'Expertise', 'In-kind'],
  givingRanges: ['Under US$500', 'US$500–999', 'US$1,000–4,999', 'US$5,000 or more', 'Prefer to discuss'],
  sources: ['/contact', '/donate', '/get-involved']
};
