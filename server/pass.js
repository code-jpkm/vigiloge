// The driver's trip pass: trip number, where he may rest, the rules, and the control room number.
// Printed at the loading gate and, when a message service is connected, sent to his phone.
import { Zone, Route, Driver } from './models.js';
import { getSettings } from './settings.js';
import { nearestOnLine, distM } from '../lib/geo.js';
import { formatPlate } from '../lib/plates.js';

const T = {
  en: { pass: 'TRIP PASS', truck: 'Truck', to: 'To', load: 'Load', rest: 'You may rest only at', none: 'No rest place is approved on this way. Do not stop.', help: 'Control room', upto: 'up to', min: 'min', rules: 'Rules' },
  hi: { pass: 'ट्रिप पास', truck: 'गाड़ी', to: 'कहाँ', load: 'माल', rest: 'केवल इन जगहों पर रुक सकते हैं', none: 'इस रास्ते पर कोई विश्राम स्थल मंज़ूर नहीं है। कहीं न रुकें।', help: 'कंट्रोल रूम', upto: 'अधिकतम', min: 'मिनट', rules: 'नियम' },
  bn: { pass: 'ট্রিপ পাস', truck: 'গাড়ি', to: 'গন্তব্য', load: 'মাল', rest: 'শুধু এই জায়গাগুলিতে থামতে পারবেন', none: 'এই পথে কোনো বিশ্রামের জায়গা অনুমোদিত নেই। কোথাও থামবেন না।', help: 'কন্ট্রোল রুম', upto: 'সর্বোচ্চ', min: 'মিনিট', rules: 'নিয়ম' },
};

// The trip code proves at unloading that the man who brings the truck is the one who left with it.
const SOS = { en: 'In danger? Give a missed call to', hi: 'ख़तरे में? मिस्ड कॉल दें', bn: 'বিপদে? মিসড কল দিন' };
const CODE = { en: 'Trip code (tell it only at the unloading gate)', hi: 'ट्रिप कोड (सिर्फ़ उतराई के गेट पर बताएँ)', bn: 'ট্রিপ কোড (শুধু খালাসের গেটে বলবেন)' };

/** Approved rest places near the trip's way, in the order the driver meets them. */
export async function restPlacesFor(trip) {
  const zones = await Zone.find({ active: true, kind: 'REST' }).lean();
  const route = trip.routeId ? await Route.findById(trip.routeId).lean() : null;
  const line = route?.points?.length > 1 ? route.points : [[trip.from.lat, trip.from.lon], [trip.to.lat, trip.to.lon]];
  const reach = route ? Math.max(1500, route.corridorM || 500) : Math.max(5000, distM(trip.from, trip.to) * 0.15);
  return zones.map((z) => ({ z, n: nearestOnLine(z, line) })).filter((x) => x.n.d <= reach + x.z.radiusM).sort((a, b) => a.n.alongM - b.n.alongM)
    .map(({ z, n }) => ({ name: z.name, maxMinutes: z.maxMinutes || null, km: Math.round(n.alongM / 100) / 10, lat: z.lat, lon: z.lon }));
}

export async function buildPass(trip, lang) {
  const S = await getSettings();
  const driver = await Driver.findOne({ phone: trip.driverPhone }).select('language').lean();
  const language = T[lang] ? lang : driver?.language || 'hi';
  const t = T[language];
  const rest = await restPlacesFor(trip);
  const rules = { en: S.passRulesEn, hi: S.passRulesHi, bn: S.passRulesBn }[language] || S.passRulesEn;
  const lines = [
    `${t.pass} ${trip.tripNo}`, `${t.truck}: ${formatPlate(trip.plate)}`, `${t.to}: ${trip.toName}`, `${t.load}: ${trip.materialName}`,
    rest.length ? `${t.rest}:` : t.none, ...rest.map((r) => `- ${r.name} (${r.km} km${r.maxMinutes ? `, ${t.upto} ${r.maxMinutes} ${t.min}` : ''})`),
    `${t.rules}: ${rules}`, trip.driverCode ? `${CODE[language]}: ${trip.driverCode}` : '', S.controlRoomPhone ? `${t.help}: ${S.controlRoomPhone}` : '', S.sosNumber ? `${SOS[language]}: ${S.sosNumber}` : '',
  ].filter(Boolean);
  return { language, labels: { ...t, code: CODE[language], sos: SOS[language] }, code: trip.driverCode || '', sosNumber: S.sosNumber || '', rest, rules, controlRoomPhone: S.controlRoomPhone || '', companyName: S.companyName || '', text: lines.join('\n') };
}
