import type { Lang } from './i18n';

/**
 * Text of the state and city pages, built around the place name so each page reads naturally
 * (and is not a copy of the next). English and Hindi have the same shape.
 */
export interface PlaceCopy {
  hubTitle: string;
  hubLead: string;
  hubDescription: string;
  statesH: string;
  utsH: string;
  cityCount: (n: number) => string;
  title: (p: string) => string;
  description: (where: string, price: string) => string;
  h1: (p: string) => string;
  lead: (where: string) => string;
  stepsH: (p: string) => string;
  steps: (where: string, state: string, language: string | null) => { title: string; text: string }[];
  plansH: (p: string) => string;
  samePrice: (p: string) => string;
  docsH: string;
  citiesH: (state: string) => string;
  citiesNote: (state: string) => string;
  otherCitiesH: (state: string) => string;
  faqH: (p: string) => string;
  faqs: (p: string, state: string, price: string, timelines: string) => { q: string; a: string }[];
  start: (p: string) => string;
  photo: string;
  by: string;
  allPlaces: string;
}

const en: PlaceCopy = {
  hubTitle: 'Name change in your state and city',
  hubLead:
    'NaamSaathi handles legal name change for people in every state and union territory of India, fully online. Pick your state to see how it works where you live.',
  hubDescription: 'Legal name change in every Indian state and union territory: affidavit, newspaper notice and Gazette notification, done online with a fixed price.',
  statesH: 'States',
  utsH: 'Union territories',
  cityCount: (n) => (n === 1 ? '1 city page' : `${n} city pages`),
  title: (p) => `Name change in ${p}: affidavit, newspaper and Gazette`,
  description: (where, price) =>
    `Legal name change in ${where}, done online: affidavit, newspaper notice and Gazette notification. Fixed price from ${price} + GST and a live tracker.`,
  h1: (p) => `Name change in ${p}`,
  lead: (where) =>
    `Changing your name in ${where}? We handle the affidavit, the newspaper notice and the Gazette notification for you, online. You see a fixed price before you pay and can follow every step live.`,
  stepsH: (p) => `How name change works in ${p}`,
  steps: (where, state, language) => [
    { title: 'Affidavit', text: `We draft your name change affidavit and you approve it. It is printed on stamp paper as per ${state} rules, signed by you and notarised.` },
    {
      title: 'Newspaper notice',
      text: language
        ? `We publish a notice of your name change in a daily newspaper read in ${where}, in English or ${language}, as your case needs.`
        : `We publish a notice of your name change in a daily newspaper read in ${where}, usually in English.`,
    },
    {
      title: 'Gazette notification',
      text: 'We prepare the Gazette file. In the Standard and Premium plans we also submit it to the Department of Publication, Government of India, and follow it up until it is published.',
    },
    { title: 'Update your records', text: 'With the Gazette notification you can update Aadhaar, PAN, passport, bank and other records to your new name.' },
  ],
  plansH: (p) => `Price for name change in ${p}`,
  samePrice: (p) => `The same fixed price applies everywhere in India, including ${p}. 18% GST is added on our fee only; government fees, if any, are shown separately.`,
  docsH: 'Documents you need',
  citiesH: (s) => `Cities in ${s}`,
  citiesNote: (s) => `We serve every city, town and village in ${s}. These pages cover the cities people search for most.`,
  otherCitiesH: (s) => `Other cities in ${s}`,
  faqH: (p) => `Questions about name change in ${p}`,
  faqs: (p, s, price, timelines) => [
    {
      q: `Can I change my name in ${p} without visiting an office?`,
      a: 'Yes. You fill the form, upload documents and approve the drafts online. Only the affidavit needs your signature on paper. In the Standard and Premium plans we also collect the originals from your address.',
    },
    {
      q: `Is a Central Gazette name change accepted in ${s}?`,
      a: `Yes. The Gazette of India is published by the central government and is accepted across India, including ${s}. If an office asks you for a state gazette as well, our expert tells you during the case review.`,
    },
    { q: `How long does a name change take in ${p}?`, a: `${timelines}. The Gazette office's own processing time can vary.` },
    { q: `How much does a name change cost in ${p}?`, a: `From ${price} + GST, the same as anywhere in India. You see the final price before you pay.` },
  ],
  start: (p) => `Start your name change in ${p}`,
  photo: 'Photo',
  by: 'by',
  allPlaces: 'All states and cities',
};

const hi: PlaceCopy = {
  hubTitle: 'आपके राज्य और शहर में नाम बदलाव',
  hubLead: 'नामसाथी भारत के हर राज्य और केंद्र शासित प्रदेश के लोगों का कानूनी नाम बदलाव पूरी तरह ऑनलाइन करवाता है। अपना राज्य चुनें और देखें कि आपके यहां यह कैसे होता है।',
  hubDescription: 'भारत के हर राज्य और केंद्र शासित प्रदेश में कानूनी नाम बदलाव: एफिडेविट, अख़बार सूचना और गजट नोटिफिकेशन, ऑनलाइन और तय कीमत पर।',
  statesH: 'राज्य',
  utsH: 'केंद्र शासित प्रदेश',
  cityCount: (n) => `${n} शहर`,
  title: (p) => `${p} में नाम बदलाव: एफिडेविट, अख़बार और गजट`,
  description: (where, price) => `${where} में कानूनी नाम बदलाव, ऑनलाइन: एफिडेविट, अख़बार में सूचना और गजट नोटिफिकेशन। तय कीमत ${price} + GST से, लाइव ट्रैकर के साथ।`,
  h1: (p) => `${p} में नाम बदलाव`,
  lead: (where) =>
    `${where} में अपना नाम बदलना है? एफिडेविट, अख़बार की सूचना और गजट नोटिफिकेशन हम ऑनलाइन करवाते हैं। भुगतान से पहले तय कीमत दिखती है और हर कदम आप लाइव देख सकते हैं।`,
  stepsH: (p) => `${p} में नाम बदलाव कैसे होता है`,
  steps: (where, state, language) => [
    { title: 'एफिडेविट', text: `हम आपका नाम बदलाव एफिडेविट ड्राफ्ट करते हैं और आप उसे मंज़ूर करते हैं। यह ${state} के नियमों के अनुसार स्टांप पेपर पर प्रिंट होता है, आप साइन करते हैं और नोटरी होता है।` },
    {
      title: 'अख़बार में सूचना',
      text: language
        ? `${where} में पढ़े जाने वाले दैनिक अख़बार में आपके नाम बदलाव की सूचना छपती है, केस के अनुसार अंग्रेज़ी या ${language} में।`
        : `${where} में पढ़े जाने वाले दैनिक अख़बार में आपके नाम बदलाव की सूचना छपती है, आमतौर पर अंग्रेज़ी में।`,
    },
    {
      title: 'गजट नोटिफिकेशन',
      text: 'हम गजट फ़ाइल तैयार करते हैं। स्टैंडर्ड और प्रीमियम प्लान में हम इसे भारत सरकार के प्रकाशन विभाग में जमा भी करते हैं और प्रकाशित होने तक फ़ॉलो-अप करते हैं।',
    },
    { title: 'रिकॉर्ड अपडेट करें', text: 'गजट नोटिफिकेशन से आप आधार, PAN, पासपोर्ट, बैंक और बाकी रिकॉर्ड में नया नाम करवा सकते हैं।' },
  ],
  plansH: (p) => `${p} में नाम बदलाव की कीमत`,
  samePrice: (p) => `${p} समेत पूरे भारत में एक ही तय कीमत है। 18% GST सिर्फ़ हमारी फ़ीस पर जुड़ता है; सरकारी फ़ीस (अगर हो) अलग दिखाई जाती है।`,
  docsH: 'ज़रूरी दस्तावेज़',
  citiesH: (s) => `${s} के शहर`,
  citiesNote: (s) => `हम ${s} के हर शहर, कस्बे और गांव में सेवा देते हैं। ये पेज सबसे ज़्यादा खोजे जाने वाले शहरों के हैं।`,
  otherCitiesH: (s) => `${s} के दूसरे शहर`,
  faqH: (p) => `${p} में नाम बदलाव: आम सवाल`,
  faqs: (p, s, price, timelines) => [
    {
      q: `क्या ${p} में किसी ऑफ़िस गए बिना नाम बदल सकता हूं?`,
      a: 'हां। फ़ॉर्म भरना, दस्तावेज़ अपलोड करना और ड्राफ्ट मंज़ूर करना ऑनलाइन होता है। सिर्फ़ एफिडेविट पर कागज़ पर आपके साइन चाहिए। स्टैंडर्ड और प्रीमियम प्लान में ओरिजिनल आपके पते से हम लेते हैं।',
    },
    {
      q: `क्या ${s} में सेंट्रल गजट वाला नाम बदलाव मान्य है?`,
      a: `हां। भारत का राजपत्र (गजट) केंद्र सरकार प्रकाशित करती है और यह ${s} समेत पूरे भारत में मान्य है। अगर कोई ऑफ़िस राज्य गजट भी मांगे, तो केस की जांच के समय हमारे विशेषज्ञ बता देते हैं।`,
    },
    { q: `${p} में नाम बदलने में कितना समय लगता है?`, a: `${timelines}। गजट ऑफ़िस का अपना समय कम-ज़्यादा हो सकता है।` },
    { q: `${p} में नाम बदलाव का ख़र्च कितना है?`, a: `${price} + GST से, पूरे भारत में एक जैसा। भुगतान से पहले आपको अंतिम कीमत दिखती है।` },
  ],
  start: (p) => `${p} में नाम बदलाव शुरू करें`,
  photo: 'फ़ोटो',
  by: '',
  allPlaces: 'सभी राज्य और शहर',
};

export const placeCopy = (lang: Lang): PlaceCopy => (lang === 'hi' ? hi : en);
