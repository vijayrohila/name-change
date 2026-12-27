import type { Lang } from './i18n';

/**
 * Guides (/guides/<slug>): one page per name-change situation (each matches a case type of the
 * Gazette service, so the page shows that case's live document checklist and its "Start" button
 * opens the order form with the case chosen), plus practical guides. English and Hindi.
 * Claims are kept general on purpose: rules differ by office and state, and our expert checks each
 * case. Have a lawyer read these before launch.
 */

type Bi = { en: string; hi: string };
export interface GuideSection {
  h: Bi;
  p?: Bi[];
  list?: Bi[];
}
export interface Guide {
  slug: string;
  /** Gazette case type this guide is about (null: general guide) */
  caseType: string | null;
  title: Bi;
  description: Bi;
  intro: Bi;
  sections: GuideSection[];
  faqs: { q: Bi; a: Bi }[];
}

const b = (en: string, hi: string): Bi => ({ en, hi });

const STEPS: GuideSection = {
  h: b('The three steps', 'तीन कदम'),
  list: [
    b('Affidavit: a sworn statement of your old and new name, on stamp paper, signed before a notary.', 'एफिडेविट: पुराने और नए नाम का शपथ-पत्र, स्टांप पेपर पर, नोटरी के सामने साइन।'),
    b('Newspaper notice: the change is announced in a daily newspaper.', 'अख़बार में सूचना: बदलाव की सूचना दैनिक अख़बार में छपती है।'),
    b('Gazette notification: the Government of India publishes the change in the Gazette, the record offices accept across India.', 'गजट नोटिफिकेशन: भारत सरकार गजट में बदलाव प्रकाशित करती है, जिसे पूरे भारत के ऑफ़िस मानते हैं।'),
  ],
};

export const GUIDES: Guide[] = [
  {
    slug: 'name-change-after-marriage',
    caseType: 'marriage',
    title: b('Name change after marriage: documents and steps', 'शादी के बाद नाम बदलना: दस्तावेज़ और प्रक्रिया'),
    description: b(
      "Taking or adding your spouse's surname after marriage: when a marriage certificate is enough, when you need the Gazette, and the documents.",
      'शादी के बाद पति/पत्नी का सरनेम लेना या जोड़ना: कब विवाह प्रमाण पत्र काफ़ी है, कब गजट चाहिए, और कौन से दस्तावेज़।',
    ),
    intro: b(
      "Many people take or add their spouse's surname after marriage. For some records a marriage certificate is enough; for others, and whenever you change more than the surname, offices ask for proof of a legal name change. The Gazette notification is that proof.",
      'शादी के बाद बहुत लोग पति/पत्नी का सरनेम लेते या जोड़ते हैं। कुछ रिकॉर्ड के लिए विवाह प्रमाण पत्र काफ़ी होता है; बाकी के लिए, और जब सरनेम के अलावा भी नाम बदले, तो ऑफ़िस कानूनी नाम बदलाव का प्रमाण मांगते हैं। गजट नोटिफिकेशन वही प्रमाण है।',
    ),
    sections: [
      {
        h: b('When you need the Gazette', 'गजट कब चाहिए'),
        p: [
          b(
            'If your first name changes too, if your marriage is not registered, or if an office (a bank, a board, an employer) asks for a legal name change, get the Gazette notification. It is accepted everywhere, so one process covers all your records.',
            'अगर पहला नाम भी बदल रहा है, शादी रजिस्टर्ड नहीं है, या कोई ऑफ़िस (बैंक, बोर्ड, नौकरी) कानूनी नाम बदलाव मांगे, तो गजट नोटिफिकेशन करवाएं। यह हर जगह मान्य है, इसलिए एक प्रक्रिया से सारे रिकॉर्ड हो जाते हैं।',
          ),
        ],
      },
      STEPS,
    ],
    faqs: [
      {
        q: b('Is it compulsory to change my surname after marriage?', 'क्या शादी के बाद सरनेम बदलना ज़रूरी है?'),
        a: b('No. It is your choice. You can keep your name, take your spouse’s surname, or add it to yours.', 'नहीं। यह आपकी पसंद है। आप अपना नाम रख सकती/सकते हैं, पति/पत्नी का सरनेम ले सकती/सकते हैं, या उसे अपने नाम में जोड़ सकती/सकते हैं।'),
      },
      {
        q: b('My marriage is not registered. Can I still change my name?', 'मेरी शादी रजिस्टर्ड नहीं है। क्या फिर भी नाम बदल सकता/सकती हूं?'),
        a: b('Yes. A wedding card with a photo is usually accepted in its place; our expert tells you in the case review if anything else is needed.', 'हां। आमतौर पर उसकी जगह फ़ोटो वाला शादी का कार्ड मान लिया जाता है; और कुछ चाहिए तो केस की जांच में हमारे विशेषज्ञ बताते हैं।'),
      },
    ],
  },
  {
    slug: 'name-change-after-divorce',
    caseType: 'divorce',
    title: b('Name change after divorce: going back to your earlier name', 'तलाक़ के बाद नाम बदलना: पुराना नाम वापस लेना'),
    description: b('How to go back to your earlier name after a divorce: the divorce decree, the affidavit, the newspaper notice and the Gazette.', 'तलाक़ के बाद पुराना नाम वापस कैसे लें: तलाक़ की डिक्री, एफिडेविट, अख़बार सूचना और गजट।'),
    intro: b(
      'After a divorce you can go back to the name you had before marriage, or choose a new one. The final divorce decree supports the change, and the Gazette notification makes it official everywhere.',
      'तलाक़ के बाद आप शादी से पहले वाला नाम वापस ले सकते हैं या नया नाम चुन सकते हैं। तलाक़ की अंतिम डिक्री बदलाव का आधार है, और गजट नोटिफिकेशन से यह हर जगह आधिकारिक हो जाता है।',
    ),
    sections: [
      {
        h: b('Before you start', 'शुरू करने से पहले'),
        p: [b('Keep a copy of the final decree (not an interim order). If the divorce is still in court, wait for the final order.', 'अंतिम डिक्री की कॉपी रखें (अंतरिम आदेश नहीं)। तलाक़ अभी कोर्ट में है तो अंतिम आदेश का इंतज़ार करें।')],
      },
      STEPS,
    ],
    faqs: [
      {
        q: b('Can I choose a completely new name instead of my earlier one?', 'क्या पुराने नाम की जगह बिल्कुल नया नाम चुन सकता/सकती हूं?'),
        a: b('Yes. The process is the same; the affidavit states your current name and the name you choose.', 'हां। प्रक्रिया वही है; एफिडेविट में आपका मौजूदा नाम और चुना हुआ नाम लिखा जाता है।'),
      },
    ],
  },
  {
    slug: 'minor-name-change',
    caseType: 'minor',
    title: b("Changing a child's name (minor): what parents need", 'बच्चे (नाबालिग) का नाम बदलना: माता-पिता को क्या चाहिए'),
    description: b("How parents change the name of a child under 18: who signs, the birth certificate, and how the Gazette notification works for a minor.", '18 साल से कम उम्र के बच्चे का नाम माता-पिता कैसे बदलें: कौन साइन करता है, जन्म प्रमाण पत्र, और नाबालिग के लिए गजट।'),
    intro: b(
      'A child under 18 cannot apply alone: the parents (or the legal guardian) apply on the child’s behalf, and the affidavit is made by them. The rest of the process is the same as for an adult.',
      '18 साल से कम उम्र का बच्चा खुद आवेदन नहीं कर सकता: माता-पिता (या कानूनी अभिभावक) बच्चे की ओर से आवेदन करते हैं और एफिडेविट वही बनाते हैं। बाकी प्रक्रिया वयस्क जैसी ही है।',
    ),
    sections: [
      {
        h: b('Who signs', 'कौन साइन करता है'),
        p: [
          b("Usually both parents sign the affidavit. If one parent is not available (for example after a divorce or a death), tell us in the order form; our expert tells you which document is needed instead.", 'आमतौर पर माता-पिता दोनों एफिडेविट पर साइन करते हैं। अगर एक उपलब्ध नहीं है (जैसे तलाक़ या मृत्यु के बाद), तो ऑर्डर फ़ॉर्म में बताएं; उसकी जगह कौन सा दस्तावेज़ चाहिए, हमारे विशेषज्ञ बताएंगे।'),
          b("You also give consent for the child's personal data, as the Digital Personal Data Protection Act requires.", 'डिजिटल व्यक्तिगत डेटा संरक्षण अधिनियम के अनुसार आप बच्चे के निजी डेटा के लिए सहमति भी देते हैं।'),
        ],
      },
      STEPS,
    ],
    faqs: [
      {
        q: b("Does the child's school record change automatically?", 'क्या स्कूल के रिकॉर्ड में नाम अपने आप बदल जाता है?'),
        a: b('No. Give the school a copy of the Gazette notification and the affidavit; the school or board updates its records under its own rules.', 'नहीं। स्कूल को गजट नोटिफिकेशन और एफिडेविट की कॉपी दें; स्कूल या बोर्ड अपने नियमों के अनुसार रिकॉर्ड बदलता है।'),
      },
    ],
  },
  {
    slug: 'name-spelling-correction',
    caseType: 'spelling',
    title: b('Name spelling correction: fixing a wrong letter or initial', 'नाम की स्पेलिंग सुधार: गलत अक्षर या इनिशियल ठीक करना'),
    description: b('Your name is spelt differently on two documents? How a spelling correction works, which documents to show, and why the Gazette helps.', 'दो दस्तावेज़ों में नाम की स्पेलिंग अलग है? स्पेलिंग सुधार कैसे होता है, कौन से दस्तावेज़ दिखाएं, और गजट क्यों मदद करता है।'),
    intro: b(
      'A missing letter, a different initial or an expanded surname can stop a passport, a visa, a loan or a job verification. A spelling correction through the Gazette puts one spelling on record, so every office can be asked to match it.',
      'एक अक्षर कम, अलग इनिशियल या पूरा लिखा सरनेम पासपोर्ट, वीज़ा, लोन या नौकरी की जांच रोक सकता है। गजट से स्पेलिंग सुधार करवाने पर एक ही स्पेलिंग रिकॉर्ड में आ जाती है, और हर ऑफ़िस से उसी के अनुसार बदलवाया जा सकता है।',
    ),
    sections: [
      {
        h: b('Pick the right spelling first', 'पहले सही स्पेलिंग तय करें'),
        p: [b('Choose the spelling on your most important document (often the 10th certificate or the passport). Changing the others to match it is usually less work.', 'वह स्पेलिंग चुनें जो आपके सबसे ज़रूरी दस्तावेज़ (अक्सर 10वीं का सर्टिफ़िकेट या पासपोर्ट) पर है। बाकी को उसके अनुसार बदलवाना आमतौर पर आसान होता है।')],
      },
      STEPS,
    ],
    faqs: [
      {
        q: b('Is a Gazette needed for a one-letter mistake?', 'क्या एक अक्षर की गलती के लिए भी गजट चाहिए?'),
        a: b('Not always: some offices correct small mistakes with an affidavit. When they ask for more, or several records differ, the Gazette settles it once for all.', 'हमेशा नहीं: कुछ ऑफ़िस छोटी गलती एफिडेविट से ठीक कर देते हैं। जब वे और मांगें, या कई रिकॉर्ड अलग हों, तो गजट से एक बार में हल हो जाता है।'),
      },
    ],
  },
  {
    slug: 'name-change-for-government-employees',
    caseType: 'govt',
    title: b('Name change for government employees: NOC and Gazette', 'सरकारी कर्मचारियों के लिए नाम बदलाव: NOC और गजट'),
    description: b('Government employees changing their name: why the department’s NOC is needed, and how the Gazette notification updates service records.', 'सरकारी कर्मचारी नाम बदलें: विभाग की NOC क्यों चाहिए, और गजट नोटिफिकेशन से सर्विस रिकॉर्ड कैसे बदलता है।'),
    intro: b(
      'If you work for the government, your department usually has to know about and allow the change before it is published. Keep the NOC (no objection certificate) or permission letter ready; your service book is updated from the Gazette notification.',
      'अगर आप सरकारी नौकरी में हैं, तो आमतौर पर प्रकाशन से पहले आपके विभाग को बदलाव की जानकारी और अनुमति देनी होती है। NOC (अनापत्ति प्रमाण पत्र) या अनुमति पत्र तैयार रखें; आपकी सर्विस बुक गजट नोटिफिकेशन से अपडेट होती है।',
    ),
    sections: [{ h: b('Ask your office first', 'पहले अपने ऑफ़िस से पूछें'), p: [b('Departments have their own format for the NOC. Ask your establishment or administration section for it before you order.', 'हर विभाग का NOC का अपना फ़ॉर्मेट होता है। ऑर्डर से पहले अपने स्थापना या प्रशासन विभाग से लें।')] }, STEPS],
    faqs: [{ q: b('Can I apply without the NOC?', 'क्या NOC के बिना आवेदन कर सकता/सकती हूं?'), a: b('We prepare everything else, but the Gazette file for a government employee is completed only with the NOC.', 'बाकी सब हम तैयार कर देते हैं, लेकिन सरकारी कर्मचारी की गजट फ़ाइल NOC के साथ ही पूरी होती है।') }],
  },
  {
    slug: 'name-change-after-religious-conversion',
    caseType: 'religion',
    title: b('Name change after religious conversion', 'धर्म परिवर्तन के बाद नाम बदलना'),
    description: b('Changing your name after a change of religion: the conversion certificate or declaration, state rules, and the Gazette notification.', 'धर्म परिवर्तन के बाद नाम बदलना: धर्म परिवर्तन प्रमाण पत्र या घोषणा, राज्य के नियम, और गजट नोटिफिकेशन।'),
    intro: b(
      'A new name after a change of religion goes through the same steps, with the conversion certificate or declaration as supporting proof. Some states have laws on conversion that need a notice to the District Magistrate; our expert checks what applies where you live.',
      'धर्म परिवर्तन के बाद नया नाम भी उन्हीं कदमों से होता है, साथ में धर्म परिवर्तन प्रमाण पत्र या घोषणा प्रमाण के रूप में। कुछ राज्यों में धर्म परिवर्तन के कानून में ज़िला मजिस्ट्रेट को सूचना देनी होती है; आपके राज्य में क्या लागू है, हमारे विशेषज्ञ जांचते हैं।',
    ),
    sections: [STEPS],
    faqs: [{ q: b('Can I change only my religion in records, not my name?', 'क्या सिर्फ़ धर्म बदलवा सकता/सकती हूं, नाम नहीं?'), a: b('That is a different notice. Tell us in the order form and our team guides you.', 'वह अलग सूचना होती है। ऑर्डर फ़ॉर्म में बताएं, हमारी टीम मार्गदर्शन करेगी।') }],
  },
  {
    slug: 'name-change-after-gender-change',
    caseType: 'gender',
    title: b('Name and gender change: documents and steps', 'नाम और लिंग परिवर्तन: दस्तावेज़ और प्रक्रिया'),
    description: b('Changing your name with a change of gender: the certificate under the Transgender Persons Act, 2019, and the Gazette notification.', 'लिंग परिवर्तन के साथ नाम बदलना: ट्रांसजेंडर व्यक्ति अधिनियम, 2019 के तहत प्रमाण पत्र, और गजट नोटिफिकेशन।'),
    intro: b(
      'Under the Transgender Persons (Protection of Rights) Act, 2019, the District Magistrate issues a certificate of identity, and offices use it to update your name and gender. The Gazette notification records the new name officially.',
      'ट्रांसजेंडर व्यक्ति (अधिकारों का संरक्षण) अधिनियम, 2019 के तहत ज़िला मजिस्ट्रेट पहचान प्रमाण पत्र देते हैं, और ऑफ़िस उसी से नाम और लिंग अपडेट करते हैं। गजट नोटिफिकेशन नए नाम को आधिकारिक रूप से दर्ज करता है।',
    ),
    sections: [STEPS],
    faqs: [{ q: b('Is my information kept private?', 'क्या मेरी जानकारी गोपनीय रहती है?'), a: b('Yes. Your documents are encrypted, seen only by our verification team, and never shared with anyone but the offices that must receive them.', 'हां। आपके दस्तावेज़ एन्क्रिप्टेड रहते हैं, सिर्फ़ हमारी जांच टीम देखती है, और जिन ऑफ़िस को देना ज़रूरी है उनके अलावा किसी से साझा नहीं होते।') }],
  },
  {
    slug: 'update-records-after-name-change',
    caseType: null,
    title: b('After the Gazette: updating Aadhaar, PAN, passport and bank', 'गजट के बाद: आधार, PAN, पासपोर्ट और बैंक में नाम अपडेट करना'),
    description: b('Your new name is in the Gazette. The order to update your records, what to carry, and tips to avoid rejections.', 'आपका नया नाम गजट में आ गया। रिकॉर्ड किस क्रम में अपडेट करें, क्या साथ ले जाएं, और रिजेक्शन से कैसे बचें।'),
    intro: b(
      'The Gazette notification does not change your records by itself: each office updates its own record when you ask. Keep copies of the Gazette page, the affidavit and the newspaper cutting together.',
      'गजट नोटिफिकेशन से रिकॉर्ड अपने आप नहीं बदलते: हर ऑफ़िस आपके कहने पर अपना रिकॉर्ड बदलता है। गजट का पेज, एफिडेविट और अख़बार की कटिंग की कॉपी एक साथ रखें।',
    ),
    sections: [
      {
        h: b('A sensible order', 'सही क्रम'),
        list: [
          b('Aadhaar first: many other records are checked against it. Use the official UIDAI portal or an Aadhaar centre.', 'पहले आधार: कई रिकॉर्ड उसी से मिलाए जाते हैं। UIDAI के आधिकारिक पोर्टल या आधार केंद्र पर जाएं।'),
          b('PAN next, through the official PAN change request.', 'फिर PAN, आधिकारिक PAN सुधार आवेदन से।'),
          b('Then bank accounts, passport, voter ID, driving licence, employer and insurance.', 'फिर बैंक खाते, पासपोर्ट, वोटर ID, ड्राइविंग लाइसेंस, नौकरी और बीमा।'),
          b('Educational certificates last: each board or university has its own process.', 'शैक्षिक प्रमाण पत्र आख़िर में: हर बोर्ड या विश्वविद्यालय की अपनी प्रक्रिया होती है।'),
        ],
      },
      {
        h: b('Tips', 'सुझाव'),
        list: [
          b('Use exactly the spelling printed in the Gazette everywhere.', 'हर जगह बिल्कुल वही स्पेलिंग लिखें जो गजट में छपी है।'),
          b('Only use official government websites; never pay agents who ask for your OTP.', 'सिर्फ़ आधिकारिक सरकारी वेबसाइट इस्तेमाल करें; OTP मांगने वाले एजेंट को कभी पैसे न दें।'),
        ],
      },
    ],
    faqs: [{ q: b('Can NaamSaathi update these records for me?', 'क्या नामसाथी ये रिकॉर्ड मेरे लिए अपडेट कर सकता है?'), a: b('Most of these need you, your biometrics or your OTP. We give you the documents and a checklist; see our services for the ones we can handle.', 'इनमें से ज़्यादातर के लिए आप, आपका बायोमेट्रिक या आपका OTP चाहिए। हम दस्तावेज़ और चेकलिस्ट देते हैं; जो काम हम कर सकते हैं वे हमारी सेवाओं में देखें।') }],
  },
  {
    slug: 'gazette-vs-affidavit',
    caseType: null,
    title: b('Affidavit, newspaper notice and Gazette: what is the difference?', 'एफिडेविट, अख़बार सूचना और गजट: क्या फ़र्क़ है?'),
    description: b('Why an affidavit alone is often not enough, what the newspaper notice does, and why the Gazette notification is accepted everywhere.', 'सिर्फ़ एफिडेविट अक्सर काफ़ी क्यों नहीं होता, अख़बार सूचना क्या करती है, और गजट नोटिफिकेशन हर जगह क्यों मान्य है।'),
    intro: b(
      'These three are steps of one process, not alternatives. Each adds something the others do not.',
      'ये तीनों एक ही प्रक्रिया के कदम हैं, विकल्प नहीं। हर कदम कुछ ऐसा जोड़ता है जो बाकी नहीं करते।',
    ),
    sections: [
      {
        h: b('What each one does', 'कौन क्या करता है'),
        list: [
          b('Affidavit: your own sworn statement. It is the start, but it is only your word.', 'एफिडेविट: आपका अपना शपथ-पत्र। शुरुआत यहीं से होती है, लेकिन यह सिर्फ़ आपका कथन है।'),
          b('Newspaper notice: makes the change public, so nobody can say it was hidden.', 'अख़बार सूचना: बदलाव को सार्वजनिक करती है, ताकि कोई यह न कहे कि छिपाया गया।'),
          b('Gazette notification: the government’s own record of the change, accepted across India.', 'गजट नोटिफिकेशन: बदलाव का सरकार का अपना रिकॉर्ड, पूरे भारत में मान्य।'),
        ],
      },
    ],
    faqs: [{ q: b('Can I skip the Gazette?', 'क्या गजट छोड़ सकता/सकती हूं?'), a: b('For a few records an affidavit is accepted, but many offices ask for the Gazette. Getting it once saves trips later.', 'कुछ रिकॉर्ड के लिए एफिडेविट मान लिया जाता है, लेकिन बहुत से ऑफ़िस गजट मांगते हैं। एक बार करवा लेने से बाद के चक्कर बचते हैं।') }],
  },
];

const BY_SLUG = new Map(GUIDES.map((g) => [g.slug, g]));
export const findGuide = (slug: string) => BY_SLUG.get(slug);
export const guidePath = (g: Guide) => `/guides/${g.slug}`;
export const pickBi = (t: Bi, lang: Lang) => t[lang];

export const GUIDES_HUB: { title: Bi; description: Bi; lead: Bi; caseH: Bi; moreH: Bi; docsH: Bi; start: Bi; related: Bi } = {
  title: b('Name change guides', 'नाम बदलाव गाइड'),
  description: b('Plain guides for each name change situation in India: after marriage, divorce, for a child, spelling correction and more.', 'भारत में हर नाम बदलाव की स्थिति के लिए आसान गाइड: शादी, तलाक़, बच्चे का नाम, स्पेलिंग सुधार और बहुत कुछ।'),
  lead: b('Find your situation for the documents you need and how it works. Our expert checks every case before anything is filed.', 'अपनी स्थिति चुनें और देखें कि कौन से दस्तावेज़ चाहिए और प्रक्रिया क्या है। कुछ भी फ़ाइल होने से पहले हमारे विशेषज्ञ हर केस जांचते हैं।'),
  caseH: b('By situation', 'स्थिति के अनुसार'),
  moreH: b('Good to know', 'जानने लायक'),
  docsH: b('Documents for this case', 'इस केस के दस्तावेज़'),
  start: b('Start this name change', 'यह नाम बदलाव शुरू करें'),
  related: b('More guides', 'और गाइड'),
};
