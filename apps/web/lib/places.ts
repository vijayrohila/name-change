import { INDIAN_STATES, type StateCode } from '@naamsaathi/shared';

/**
 * States, union territories and their main cities for the local SEO pages
 * (/name-change/<state> and /name-change/<state>/<city>). Static data: no API call, no database.
 *
 * Only facts we are sure of go here (names, the main local language, the cities). Office
 * addresses, newspaper names and fees are not listed: they change, and a wrong one would mislead.
 */

type Bi = { en: string; hi: string };

export interface Photo {
  file: string; // public/img/<file>
  caption: Bi;
  source: string; // Wikimedia Commons file name
  author: string;
  licence: string;
}

export interface City {
  slug: string;
  name: Bi;
}

export interface Place {
  code: Exclude<StateCode, 'NRI'>;
  slug: string;
  name: Bi;
  kind: 'state' | 'ut';
  /** Main local language for the newspaper notice; null where English papers are the norm. */
  language: Bi | null;
  cities: City[];
  photo?: Photo;
}

const L = {
  hindi: { en: 'Hindi', hi: 'हिंदी' },
  telugu: { en: 'Telugu', hi: 'तेलुगु' },
  assamese: { en: 'Assamese', hi: 'असमिया' },
  punjabi: { en: 'Punjabi', hi: 'पंजाबी' },
  gujarati: { en: 'Gujarati', hi: 'गुजराती' },
  konkani: { en: 'Konkani or Marathi', hi: 'कोंकणी या मराठी' },
  urdu: { en: 'Urdu or Hindi', hi: 'उर्दू या हिंदी' },
  kannada: { en: 'Kannada', hi: 'कन्नड़' },
  malayalam: { en: 'Malayalam', hi: 'मलयालम' },
  marathi: { en: 'Marathi', hi: 'मराठी' },
  manipuri: { en: 'Manipuri', hi: 'मणिपुरी' },
  mizo: { en: 'Mizo', hi: 'मिज़ो' },
  odia: { en: 'Odia', hi: 'ओड़िया' },
  tamil: { en: 'Tamil', hi: 'तमिल' },
  nepali: { en: 'Nepali', hi: 'नेपाली' },
  bengali: { en: 'Bengali', hi: 'बांग्ला' },
} satisfies Record<string, Bi>;

const c = (slug: string, en: string, hi: string): City => ({ slug, name: { en, hi } });
const ph = (file: string, en: string, hi: string, source: string, author: string, licence: string): Photo => ({ file, caption: { en, hi }, source, author, licence });

const UTS = new Set(['AN', 'CH', 'DH', 'DL', 'JK', 'LA', 'LD', 'PY']);

const LOCAL: Record<Place['code'], Omit<Place, 'code' | 'slug' | 'name' | 'kind'>> = {
  AN: { language: L.hindi, cities: [c('sri-vijaya-puram', 'Sri Vijaya Puram (Port Blair)', 'श्री विजयपुरम (पोर्ट ब्लेयर)')] },
  AP: { language: L.telugu, cities: [c('visakhapatnam', 'Visakhapatnam', 'विशाखापत्तनम'), c('vijayawada', 'Vijayawada', 'विजयवाड़ा'), c('guntur', 'Guntur', 'गुंटूर'), c('tirupati', 'Tirupati', 'तिरुपति')] },
  AR: { language: null, cities: [c('itanagar', 'Itanagar', 'ईटानगर')] },
  AS: { language: L.assamese, cities: [c('guwahati', 'Guwahati', 'गुवाहाटी'), c('dibrugarh', 'Dibrugarh', 'डिब्रूगढ़'), c('silchar', 'Silchar', 'सिलचर')] },
  BR: {
    language: L.hindi,
    cities: [c('patna', 'Patna', 'पटना'), c('gaya', 'Gaya', 'गया'), c('muzaffarpur', 'Muzaffarpur', 'मुज़फ़्फ़रपुर'), c('bhagalpur', 'Bhagalpur', 'भागलपुर')],
    photo: ph('bihar.jpg', 'Mahabodhi Temple, Bodh Gaya', 'महाबोधि मंदिर, बोधगया', 'Mahabodhitemple.jpg', 'Bpilgrim', 'CC BY-SA 2.5'),
  },
  CH: { language: L.punjabi, cities: [] }, // the city is the territory: no separate page (it would duplicate the state page)
  CG: { language: L.hindi, cities: [c('raipur', 'Raipur', 'रायपुर'), c('bhilai', 'Bhilai', 'भिलाई'), c('bilaspur', 'Bilaspur', 'बिलासपुर')] },
  DH: { language: L.gujarati, cities: [c('daman', 'Daman', 'दमन'), c('silvassa', 'Silvassa', 'सिलवासा')] },
  DL: {
    language: L.hindi,
    cities: [c('new-delhi', 'New Delhi', 'नई दिल्ली')],
    photo: ph('delhi.jpg', 'India Gate', 'इंडिया गेट', 'India_Gate_front.jpg', 'AKS.9955', 'CC BY-SA 4.0'),
  },
  GA: { language: L.konkani, cities: [c('panaji', 'Panaji', 'पणजी'), c('margao', 'Margao', 'मडगांव'), c('vasco-da-gama', 'Vasco da Gama', 'वास्को द गामा')] },
  GJ: {
    language: L.gujarati,
    cities: [c('ahmedabad', 'Ahmedabad', 'अहमदाबाद'), c('surat', 'Surat', 'सूरत'), c('vadodara', 'Vadodara', 'वडोदरा'), c('rajkot', 'Rajkot', 'राजकोट')],
    photo: ph('gujarat.jpg', 'Statue of Unity', 'स्टैच्यू ऑफ़ यूनिटी', 'Statue_of_Unity.jpg', 'Snehrashmi', 'CC BY-SA 4.0'),
  },
  HR: { language: L.hindi, cities: [c('gurugram', 'Gurugram', 'गुरुग्राम'), c('faridabad', 'Faridabad', 'फ़रीदाबाद'), c('panipat', 'Panipat', 'पानीपत'), c('ambala', 'Ambala', 'अंबाला')] },
  HP: { language: L.hindi, cities: [c('shimla', 'Shimla', 'शिमला'), c('dharamshala', 'Dharamshala', 'धर्मशाला'), c('mandi', 'Mandi', 'मंडी')] },
  JK: { language: L.urdu, cities: [c('srinagar', 'Srinagar', 'श्रीनगर'), c('jammu', 'Jammu', 'जम्मू')] },
  JH: { language: L.hindi, cities: [c('ranchi', 'Ranchi', 'रांची'), c('jamshedpur', 'Jamshedpur', 'जमशेदपुर'), c('dhanbad', 'Dhanbad', 'धनबाद')] },
  KA: {
    language: L.kannada,
    cities: [c('bengaluru', 'Bengaluru', 'बेंगलुरु'), c('mysuru', 'Mysuru', 'मैसूरु'), c('mangaluru', 'Mangaluru', 'मंगलुरु'), c('hubballi', 'Hubballi', 'हुबली')],
    photo: ph('karnataka.jpg', 'Virupaksha Temple, Hampi', 'विरुपाक्ष मंदिर, हम्पी', 'Wide_angle_of_Galigopuram_of_Virupaksha_Temple,_Hampi_(04)_(cropped).jpg', 'iMahesh', 'CC BY-SA 4.0'),
  },
  KL: {
    language: L.malayalam,
    cities: [c('thiruvananthapuram', 'Thiruvananthapuram', 'तिरुवनंतपुरम'), c('kochi', 'Kochi', 'कोच्चि'), c('kozhikode', 'Kozhikode', 'कोझिकोड')],
    photo: ph('kerala.jpg', 'Backwaters houseboat', 'बैकवाटर्स हाउसबोट', 'House_Boat_DSW.jpg', 'Augustus Binu', 'CC BY-SA 3.0'),
  },
  LA: { language: null, cities: [c('leh', 'Leh', 'लेह')] },
  LD: { language: L.malayalam, cities: [c('kavaratti', 'Kavaratti', 'कवरत्ती')] },
  MP: {
    language: L.hindi,
    cities: [c('indore', 'Indore', 'इंदौर'), c('bhopal', 'Bhopal', 'भोपाल'), c('jabalpur', 'Jabalpur', 'जबलपुर'), c('gwalior', 'Gwalior', 'ग्वालियर')],
    photo: ph('madhyapradesh.jpg', 'Sanchi Stupa', 'सांची स्तूप', 'East_Gateway_-_Stupa_1_-_Sanchi_Hill_2013-02-21_4398.JPG', 'Biswarup Ganguly', 'CC BY 3.0'),
  },
  MH: {
    language: L.marathi,
    cities: [c('mumbai', 'Mumbai', 'मुंबई'), c('pune', 'Pune', 'पुणे'), c('thane', 'Thane', 'ठाणे'), c('nagpur', 'Nagpur', 'नागपुर'), c('nashik', 'Nashik', 'नासिक')],
    photo: ph('maharashtra.jpg', 'Gateway of India, Mumbai', 'गेटवे ऑफ़ इंडिया, मुंबई', 'Mumbai_03-2016_30_Gateway_of_India.jpg', 'A.Savin', 'Free Art License'),
  },
  MN: { language: L.manipuri, cities: [c('imphal', 'Imphal', 'इंफाल')] },
  ML: { language: null, cities: [c('shillong', 'Shillong', 'शिलांग')] },
  MZ: { language: L.mizo, cities: [c('aizawl', 'Aizawl', 'आइज़ोल')] },
  NL: { language: null, cities: [c('kohima', 'Kohima', 'कोहिमा'), c('dimapur', 'Dimapur', 'दीमापुर')] },
  OD: {
    language: L.odia,
    cities: [c('bhubaneswar', 'Bhubaneswar', 'भुवनेश्वर'), c('cuttack', 'Cuttack', 'कटक'), c('rourkela', 'Rourkela', 'राउरकेला')],
    photo: ph('odisha.jpg', 'Konark Sun Temple', 'कोणार्क सूर्य मंदिर', 'Konarka_Temple.jpg', 'Subham9423', 'CC BY-SA 4.0'),
  },
  PY: { language: L.tamil, cities: [] }, // the city is the territory: no separate page (it would duplicate the state page)
  PB: {
    language: L.punjabi,
    cities: [c('ludhiana', 'Ludhiana', 'लुधियाना'), c('amritsar', 'Amritsar', 'अमृतसर'), c('jalandhar', 'Jalandhar', 'जालंधर'), c('mohali', 'Mohali', 'मोहाली')],
    photo: ph('punjab.jpg', 'Golden Temple, Amritsar', 'स्वर्ण मंदिर, अमृतसर', 'The_Golden_Temple_of_Amrithsar_7.jpg', 'Shagil Kannur', 'CC BY-SA 4.0'),
  },
  RJ: {
    language: L.hindi,
    cities: [c('jaipur', 'Jaipur', 'जयपुर'), c('jodhpur', 'Jodhpur', 'जोधपुर'), c('udaipur', 'Udaipur', 'उदयपुर'), c('kota', 'Kota', 'कोटा')],
    photo: ph('rajasthan.jpg', 'Hawa Mahal, Jaipur', 'हवा महल, जयपुर', 'East_facade_Hawa_Mahal_Jaipur_from_ground_level_(July_2022)_-_img_01.jpg', 'Chainwit.', 'CC BY-SA 4.0'),
  },
  SK: { language: L.nepali, cities: [c('gangtok', 'Gangtok', 'गंगटोक')] },
  TN: {
    language: L.tamil,
    cities: [c('chennai', 'Chennai', 'चेन्नई'), c('coimbatore', 'Coimbatore', 'कोयंबटूर'), c('madurai', 'Madurai', 'मदुरै'), c('tiruchirappalli', 'Tiruchirappalli', 'तिरुचिरापल्ली')],
    photo: ph('tamilnadu.jpg', 'Shore Temple, Mamallapuram', 'शोर मंदिर, महाबलीपुरम', 'Shore_Temple_-Mamallapuram_-Tamil_Nadu_-N-TN-C55.jpg', 'Swarna1311', 'CC BY-SA 4.0'),
  },
  TG: {
    language: L.telugu,
    cities: [c('hyderabad', 'Hyderabad', 'हैदराबाद'), c('warangal', 'Warangal', 'वारंगल')],
    photo: ph('telangana.jpg', 'Charminar, Hyderabad', 'चारमीनार, हैदराबाद', 'Charminar_Hyderabad_1.jpg', 'DidierTais', 'CC BY-SA 3.0'),
  },
  TR: { language: L.bengali, cities: [c('agartala', 'Agartala', 'अगरतला')] },
  UP: {
    language: L.hindi,
    cities: [
      c('lucknow', 'Lucknow', 'लखनऊ'), c('kanpur', 'Kanpur', 'कानपुर'), c('noida', 'Noida', 'नोएडा'), c('ghaziabad', 'Ghaziabad', 'ग़ाज़ियाबाद'),
      c('varanasi', 'Varanasi', 'वाराणसी'), c('agra', 'Agra', 'आगरा'), c('prayagraj', 'Prayagraj', 'प्रयागराज'),
    ],
    photo: ph('uttarpradesh.jpg', 'Taj Mahal, Agra', 'ताजमहल, आगरा', 'Taj_Mahal_(Edited).jpeg', 'Yann, edited by Jim Carter', 'CC BY-SA 4.0'),
  },
  UK: { language: L.hindi, cities: [c('dehradun', 'Dehradun', 'देहरादून'), c('haridwar', 'Haridwar', 'हरिद्वार'), c('haldwani', 'Haldwani', 'हल्द्वानी')] },
  WB: {
    language: L.bengali,
    cities: [c('kolkata', 'Kolkata', 'कोलकाता'), c('howrah', 'Howrah', 'हावड़ा'), c('siliguri', 'Siliguri', 'सिलीगुड़ी'), c('durgapur', 'Durgapur', 'दुर्गापुर')],
    photo: ph('westbengal.jpg', 'Victoria Memorial, Kolkata', 'विक्टोरिया मेमोरियल, कोलकाता', 'Victoria_Memorial_situated_in_Kolkata.jpg', 'Subhrajyoti07', 'CC BY-SA 4.0'),
  },
};

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const PLACES: Place[] = INDIAN_STATES.filter((s) => s[0] !== 'NRI').map(([code, en, hi]) => {
  const k = code as Place['code'];
  return { code: k, slug: slugify(en), name: { en, hi }, kind: UTS.has(k) ? 'ut' : 'state', ...LOCAL[k] };
});

const BY_SLUG = new Map(PLACES.map((p) => [p.slug, p]));

export const findPlace = (slug: string): Place | undefined => BY_SLUG.get(slug);

export function findCity(stateSlug: string, citySlug: string): { place: Place; city: City } | undefined {
  const place = BY_SLUG.get(stateSlug);
  const city = place?.cities.find((x) => x.slug === citySlug);
  return place && city ? { place, city } : undefined;
}

export const placePath = (p: Place) => `/name-change/${p.slug}`;
export const cityPath = (p: Place, city: City) => `/name-change/${p.slug}/${city.slug}`;

/** Every local page path (hub, states, cities) for the sitemap. */
export const allPlacePaths = (): string[] => ['/name-change', ...PLACES.flatMap((p) => [placePath(p), ...p.cities.map((city) => cityPath(p, city))])];

export const commonsUrl = (file: string) => `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file)}`;

export const LICENCE_URL: Record<string, string> = {
  'CC BY-SA 4.0': 'https://creativecommons.org/licenses/by-sa/4.0/',
  'CC BY-SA 3.0': 'https://creativecommons.org/licenses/by-sa/3.0/',
  'CC BY-SA 2.5': 'https://creativecommons.org/licenses/by-sa/2.5/',
  'CC BY 3.0': 'https://creativecommons.org/licenses/by/3.0/',
  'Free Art License': 'https://artlibre.org/licence/lal/en/',
};
