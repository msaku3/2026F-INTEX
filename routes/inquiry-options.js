// This module defines the canonical option values used by the contact and inquiry system. The EJS form reads
// these values to render select menus, and the server routes use the same lists to validate submissions. Sharing
// one source prevents the browser from offering a choice the server does not recognize. Country codes are stable
// submitted values; English display names can change independently without changing previously saved records.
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

// Export the shared dictionaries and arrays as one object for routes/srca.js and the EJS templates. Keys such as
// `donor` are stable submitted values, while labels such as `Donor` are human-readable text. Pillar, support, and
// giving-range arrays are similarly reused by form rendering and request validation so both sides stay aligned.
module.exports = {
  types: {
    donor: 'Donor', funder: 'Funder', university: 'University',
    business: 'Business', 'volunteer-mentor': 'Volunteer / mentor', other: 'Other'
  },
  // Convert each ISO region code to an English display name, then sort by that name for a readable dropdown.
  // Object.fromEntries turns the list of [code, label] pairs into a dictionary: the original code remains the
  // option value submitted to the server, and the translated label is the text shown to the visitor.
  countries: Object.fromEntries(countryCodes
    .map(code => [code, countryNames.of(code)])
    .sort((a, b) => a[1].localeCompare(b[1]))),
  pillars: ['Education', 'Basic Human Needs', 'Job Creation'],
  support: ['Funding', 'Student projects', 'Mentoring', 'Expertise', 'In-kind'],
  givingRanges: ['Under US$500', 'US$500–999', 'US$1,000–4,999', 'US$5,000 or more', 'Prefer to discuss'],
  sources: ['/contact', '/donate', '/get-involved']
};
