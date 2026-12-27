'use strict';
// ============================================================
// Which phone and browser (Stats → Listeners, lib/listen-visits.js)
// ============================================================
// describe(userAgent, hints) -> { model, system, browser, version }
//   { model: 'Galaxy S24 Ultra', system: 'Android 16', browser: 'Chrome', version: '143' }
//
// What a phone tells a website:
//   - Android in Chrome, Samsung Internet or Edge: "Android 10; K" for every
//     phone. The page asks for the real model and version
//     (navigator.userAgentData, https only) and sends them as `hints`.
//   - Android inside other apps, and older browsers: the model is in the user agent.
//   - iPhone: never the model, except inside Facebook and Instagram, which add
//     it. Since iOS 26 Safari says "iPhone OS 18_6" whatever it runs; its own
//     version number is the real one.
//   - The ShowPilot app: "ShowPilotApp/1.4.0 (iOS 18.1)", or with a model
//     when it sends one: "(iOS 18.1; iPhone17,1)".
//   - An iPad says it's a Mac; the page tells them apart by its touch screen.
//
// A model code without a name here is shown as it is.
// ============================================================
const { deviceFromUA } = require('./viewer-problems');

const IPHONES = {
  '10,1': '8', '10,4': '8', '10,2': '8 Plus', '10,5': '8 Plus', '10,3': 'X', '10,6': 'X',
  '11,2': 'XS', '11,4': 'XS Max', '11,6': 'XS Max', '11,8': 'XR',
  '12,1': '11', '12,3': '11 Pro', '12,5': '11 Pro Max', '12,8': 'SE (2nd generation)',
  '13,1': '12 mini', '13,2': '12', '13,3': '12 Pro', '13,4': '12 Pro Max',
  '14,4': '13 mini', '14,5': '13', '14,2': '13 Pro', '14,3': '13 Pro Max', '14,6': 'SE (3rd generation)', '14,7': '14', '14,8': '14 Plus',
  '15,2': '14 Pro', '15,3': '14 Pro Max', '15,4': '15', '15,5': '15 Plus', '16,1': '15 Pro', '16,2': '15 Pro Max',
  '17,3': '16', '17,4': '16 Plus', '17,1': '16 Pro', '17,2': '16 Pro Max', '17,5': '16e',
  '18,3': '17', '18,1': '17 Pro', '18,2': '17 Pro Max', '18,4': 'Air',
};
// Samsung: the letter and three digits after "SM-"; what follows is the region.
const GALAXY = {
  S942: 'S26', S947: 'S26+', S948: 'S26 Ultra',
  S931: 'S25', S936: 'S25+', S938: 'S25 Ultra', S937: 'S25 Edge', S731: 'S25 FE',
  S921: 'S24', S926: 'S24+', S928: 'S24 Ultra', S721: 'S24 FE',
  S911: 'S23', S916: 'S23+', S918: 'S23 Ultra', S711: 'S23 FE',
  S901: 'S22', S906: 'S22+', S908: 'S22 Ultra',
  G991: 'S21', G996: 'S21+', G998: 'S21 Ultra', G990: 'S21 FE',
  G980: 'S20', G981: 'S20', G985: 'S20+', G986: 'S20+', G988: 'S20 Ultra', G780: 'S20 FE', G781: 'S20 FE',
  G970: 'S10e', G973: 'S10', G975: 'S10+', G977: 'S10 5G',
  N970: 'Note10', N971: 'Note10', N975: 'Note10+', N976: 'Note10+', N980: 'Note20', N981: 'Note20', N985: 'Note20 Ultra', N986: 'Note20 Ultra',
  F900: 'Fold', F907: 'Fold', F916: 'Z Fold2', F926: 'Z Fold3', F936: 'Z Fold4', F946: 'Z Fold5', F956: 'Z Fold6', F966: 'Z Fold7',
  F700: 'Z Flip', F707: 'Z Flip', F711: 'Z Flip3', F721: 'Z Flip4', F731: 'Z Flip5', F741: 'Z Flip6', F766: 'Z Flip7',
  A037: 'A03s', A047: 'A04s', A057: 'A05s', A528: 'A52s',
};
// The app sends Android's API level.
const ANDROID_API = { 26: '8', 27: '8.1', 28: '9', 29: '10', 30: '11', 31: '12', 32: '12', 33: '13', 34: '14', 35: '15', 36: '16' };

const APPS = [
  [/MessengerForiOS|MessengerLite|Orca-Android|\bMessenger\b/i, 'Messenger app'],
  [/Instagram/i, 'Instagram app'],
  [/FBAN|FBAV|FB_IAB|FBIOS/, 'Facebook app'],
  [/Snapchat/i, 'Snapchat app'],
  [/TikTok|musical_ly|BytedanceWebview/i, 'TikTok app'],
  [/\bLine\//i, 'LINE app'],
  [/\bGSA\//, 'Google app'],
];

const tidy = (s, max = 40) => (typeof s === 'string' ? s : '').replace(/[^\w .,()+&'\/-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

function androidName(raw) {
  const code = tidy(raw);
  if (!code || /^(K|Mobile|Tablet|Unknown|wv)$/i.test(code)) return '';
  const s = /^(?:samsung )?SM-([A-Z])(\d{3})/i.exec(code);
  if (s) {
    const key = s[1].toUpperCase() + s[2];
    if (GALAXY[key]) return 'Galaxy ' + GALAXY[key];
    if (key[0] === 'A') return 'Galaxy A' + key.slice(1, 3);            // SM-A156U: A15
    if (key[0] === 'X' || key[0] === 'T') return 'Galaxy Tab ' + code.replace(/^samsung /i, '');
    return 'Samsung ' + code.replace(/^samsung /i, '');
  }
  if (/^(moto|motorola)\b/i.test(code)) {
    return code.replace(/^motorola (?=moto\b)/i, '').replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\b5g\b/i, '5G');
  }
  return code;
}
const iphoneName = (id) => (IPHONES[id] ? 'iPhone ' + IPHONES[id] : 'iPhone (model ' + id + ')');

function describe(userAgent, hints) {
  const ua = String(userAgent || '');
  const h = hints && typeof hints === 'object' ? hints : {};
  const full = deviceFromUA(ua);
  let os = full.split(' ')[0];
  let model = ''; let system = ''; let browser = ''; let version = '';
  let m;

  if ((m = /ShowPilotApp\/[\d.]+(?:\s*\((iOS|Android)\s*([\d.]*)(?:;\s*([^)]*))?\))?/.exec(ua))) {
    os = m[1] === 'Android' || (!m[1] && /Android/.test(ua)) ? 'Android' : 'iPhone';
    browser = 'ShowPilot app';
    const id = /^(iPhone|iPad)(\d+,\d+)$/.exec((m[3] || '').trim());
    if (os === 'Android') { model = androidName(m[3]); system = m[2] ? 'Android ' + (ANDROID_API[m[2]] || m[2]) : ''; }
    else { model = id ? (id[1] === 'iPad' ? 'iPad' : iphoneName(id[2])) : ''; system = m[2] ? 'iOS ' + m[2] : ''; }
  } else {
    const app = APPS.find(([re]) => re.test(ua));
    if (app) browser = app[1];
    else {
      const b = /^(.*?)(?: (\d+))?$/.exec(full.slice(os.length + 1));
      browser = b[1] === 'browser' ? '' : b[1];
      version = b[2] || '';
    }
    if (os === 'Mac' && h.ipad === true) os = 'iPad';
    if (os === 'iPhone' || os === 'iPad') {
      if ((m = /(?:FBDV\/|\()iPhone(\d+,\d+)/.exec(ua))) model = iphoneName(m[1]);
      const said = /(?:iPhone )?OS (\d+)[_.](\d+)/.exec(ua);
      const real = /FBSV\/(\d+(?:\.\d+)?)/.exec(ua);
      const safari = /Version\/(\d+)(?:\.(\d+))?/.exec(ua);
      const name = os === 'iPad' ? 'iPadOS ' : 'iOS ';
      if (real) system = name + real[1];
      else if (safari && Number(safari[1]) >= 26) system = name + safari[1] + (Number(safari[2]) ? '.' + safari[2] : '');
      else if (said && !/Macintosh/.test(ua)) system = said[1] === '18' && Number(said[2]) >= 6 && !safari ? name + '18 or later' : name + said[1] + (Number(said[2]) ? '.' + said[2] : '');
    } else if (os === 'Android') {
      const said = /Android (\d+(?:\.\d+)?)(?:[^;)]*); (?:[a-z]{2}[-_][a-zA-Z]{2}; )?([^;)]+?)(?: Build\/[^;)]*)?[;)]/.exec(ua);
      model = androidName(h.model) || androidName(said && said[2]);
      const v = /^(\d+)(?:\.(\d+))?/.exec(tidy(h.version));
      if (v) system = 'Android ' + v[1] + (Number(v[2]) ? '.' + v[2] : '');
      else if (said && said[2] !== 'K') system = 'Android ' + said[1];
    }
  }
  if (!model) model = { Android: 'Android phone', Windows: 'Windows PC', Linux: 'Linux PC', Other: 'Unknown' }[os] || os;
  return { model, system, browser: browser || 'Unknown browser', version };
}

module.exports = { describe };
