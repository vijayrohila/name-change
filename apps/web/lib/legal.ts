import type { Lang } from './i18n';

/**
 * Terms of service and refund policy, English and Hindi. DRAFT for the owner's lawyer to review:
 * company name, registered office city and grievance officer are still to be added.
 * The rules here match what the system does (customer cancels only unpaid orders, paid orders are
 * cancelled by our team, refunds go back through Razorpay with a GST credit note, documents are
 * deleted 90 days after the order closes, a case completes only when fully paid).
 */

export interface LegalSection {
  h: string;
  p?: string[];
  list?: string[];
  /** A link at the end of the section: [label, site path]. */
  link?: [string, string];
}

export interface LegalPage {
  title: string;
  description: string;
  updated: string;
  intro: string;
  sections: LegalSection[];
}

export const LEGAL_UPDATED = '2026-12-25';

const terms: Record<Lang, LegalPage> = {
  en: {
    title: 'Terms of service',
    description: 'The terms for using NaamSaathi and ordering a name change or legal document service: what we do, what you do, prices, payment and disputes.',
    updated: 'Last updated 25 December 2026',
    intro: 'These terms apply when you use this website and order a service from NaamSaathi. By placing an order you agree to them. Please also read our privacy notice and refund policy.',
    sections: [
      {
        h: 'Who we are',
        p: [
          'NaamSaathi (company details to be added) is a private service provider. We are not a government body and not a law firm.',
          'Legal drafting and review are done by independent advocates on our panel, affidavits are notarised by a notary public, and Gazette notifications are published by the Department of Publication, Government of India.',
        ],
      },
      { h: 'Our services', p: ['We prepare, file and follow up the paperwork for the service you choose, as described on its page and in the plan you pay for. What each plan includes is shown before you pay.'] },
      {
        h: 'What we cannot promise',
        list: [
          'Approval and publication are decided by the government office, newspaper or authority concerned. We do not control their decision.',
          'Timelines are estimates based on usual processing times.',
          'We do not give legal advice beyond the service you order.',
        ],
      },
      {
        h: 'Your responsibilities',
        list: [
          'Give true and complete information and genuine documents. A false affidavit or a forged document is an offence under Indian law, and we may stop work on such an order.',
          'You must be 18 or older to order for yourself. For a minor, a parent or guardian places the order and gives consent for the child.',
          'Read every draft carefully before you approve it. We use the text you approve.',
          'Keep the one-time passwords (OTP) sent to your mobile to yourself.',
        ],
      },
      {
        h: 'Prices and payment',
        p: [
          'The price shown before you pay is the final price for our work in the chosen plan. 18% GST is added on our fee. Government fees and stamp duty, where they apply, are shown separately and charged at actuals.',
          'Payments are processed by Razorpay; we do not see or store your card or bank details. A GST invoice is issued for every payment and is available in My orders.',
          'Some plans allow you to pay in two parts. Work may pause at a step until the balance is paid, and a case is completed only when it is fully paid.',
        ],
      },
      { h: 'Cancellation and refunds', p: ['Cancellation and refunds follow our refund policy.'], link: ['Read the refund policy', '/refund-policy'] },
      { h: 'Messages from us', p: ['We send updates about your order by SMS and email. These are service messages about your own order, not marketing.'] },
      {
        h: 'Your documents and data',
        p: ['Your personal data is stored encrypted and used only to deliver the service. Documents are deleted 90 days after your order is completed or cancelled, unless the law requires us to keep them longer.'],
        link: ['Read the privacy notice', '/privacy'],
      },
      {
        h: 'Limit of liability',
        p: [
          'Our total liability for an order is limited to the amount you paid us for that order. We are not responsible for delays or refusals by government offices, newspapers or couriers, or for losses caused by wrong information or documents given to us.',
        ],
      },
      { h: 'Changes to these terms', p: ['We may update these terms. The version in force when you placed an order applies to that order.'] },
      {
        h: 'Law and disputes',
        p: [
          'These terms are governed by the laws of India. Please write to us first: we aim to resolve every complaint within 15 days. If it is not resolved, the courts of the city of our registered office (to be added) have jurisdiction.',
          'Grievance officer: name and contact to be published before launch.',
        ],
      },
    ],
  },
  hi: {
    title: 'सेवा की शर्तें',
    description: 'नामसाथी के इस्तेमाल और नाम बदलाव या कानूनी दस्तावेज़ सेवा ऑर्डर करने की शर्तें: हम क्या करते हैं, आप क्या करते हैं, कीमत, भुगतान और विवाद।',
    updated: 'आख़िरी बदलाव 25 दिसंबर 2026',
    intro: 'ये शर्तें इस वेबसाइट के इस्तेमाल और नामसाथी से कोई सेवा ऑर्डर करने पर लागू होती हैं। ऑर्डर देकर आप इन्हें स्वीकार करते हैं। कृपया हमारी प्राइवेसी सूचना और रिफ़ंड नीति भी पढ़ें।',
    sections: [
      {
        h: 'हम कौन हैं',
        p: [
          'नामसाथी (कंपनी विवरण जोड़ना बाकी) एक निजी सेवा प्रदाता है। हम कोई सरकारी संस्था या लॉ फ़र्म नहीं हैं।',
          'कानूनी ड्राफ्टिंग और जांच हमारे पैनल के स्वतंत्र वकील करते हैं, एफिडेविट नोटरी पब्लिक नोटरी करते हैं, और गजट नोटिफिकेशन भारत सरकार का प्रकाशन विभाग प्रकाशित करता है।',
        ],
      },
      { h: 'हमारी सेवाएं', p: ['आपकी चुनी हुई सेवा के लिए हम कागज़ी काम तैयार करते हैं, जमा करते हैं और फ़ॉलो-अप करते हैं, जैसा उसके पेज और आपके प्लान में लिखा है। हर प्लान में क्या शामिल है, यह भुगतान से पहले दिखता है।'] },
      {
        h: 'हम क्या वादा नहीं कर सकते',
        list: [
          'मंज़ूरी और प्रकाशन का फ़ैसला संबंधित सरकारी ऑफ़िस, अख़बार या प्राधिकरण करता है। उनका फ़ैसला हमारे हाथ में नहीं है।',
          'समय-सीमा आम तौर पर लगने वाले समय पर आधारित अनुमान है।',
          'ऑर्डर की गई सेवा के अलावा हम कानूनी सलाह नहीं देते।',
        ],
      },
      {
        h: 'आपकी ज़िम्मेदारियां',
        list: [
          'सही और पूरी जानकारी और असली दस्तावेज़ दें। झूठा एफिडेविट या जाली दस्तावेज़ भारतीय कानून में अपराध है, और ऐसे ऑर्डर पर हम काम रोक सकते हैं।',
          'अपने लिए ऑर्डर करने के लिए आपकी उम्र 18 साल या ज़्यादा होनी चाहिए। नाबालिग के लिए माता-पिता या अभिभावक ऑर्डर करते हैं और बच्चे की ओर से सहमति देते हैं।',
          'हर ड्राफ्ट मंज़ूर करने से पहले ध्यान से पढ़ें। हम वही टेक्स्ट इस्तेमाल करते हैं जो आप मंज़ूर करते हैं।',
          'मोबाइल पर आए वन-टाइम पासवर्ड (OTP) किसी को न बताएं।',
        ],
      },
      {
        h: 'कीमत और भुगतान',
        p: [
          'भुगतान से पहले दिखी कीमत चुने गए प्लान में हमारे काम की अंतिम कीमत है। हमारी फ़ीस पर 18% GST जुड़ता है। सरकारी फ़ीस और स्टांप ड्यूटी (जहां लागू हो) अलग दिखाई जाती है और असल ख़र्च पर ली जाती है।',
          'भुगतान Razorpay के ज़रिए होता है; आपके कार्ड या बैंक की जानकारी हम न देखते हैं, न रखते हैं। हर भुगतान का GST इनवॉइस बनता है और "मेरे ऑर्डर" में मिलता है।',
          'कुछ प्लान में दो हिस्सों में भुगतान कर सकते हैं। बाकी रकम मिलने तक काम किसी कदम पर रुक सकता है, और पूरा भुगतान होने पर ही केस पूरा होता है।',
        ],
      },
      { h: 'कैंसल और रिफ़ंड', p: ['कैंसल और रिफ़ंड हमारी रिफ़ंड नीति के अनुसार होते हैं।'], link: ['रिफ़ंड नीति पढ़ें', '/refund-policy'] },
      { h: 'हमारे मैसेज', p: ['आपके ऑर्डर की जानकारी हम SMS और ईमेल से भेजते हैं। ये आपके अपने ऑर्डर के सर्विस मैसेज हैं, मार्केटिंग नहीं।'] },
      {
        h: 'आपके दस्तावेज़ और डेटा',
        p: ['आपका निजी डेटा एन्क्रिप्ट करके रखा जाता है और सिर्फ़ सेवा देने के लिए इस्तेमाल होता है। ऑर्डर पूरा या कैंसल होने के 90 दिन बाद दस्तावेज़ मिटा दिए जाते हैं, जब तक कानून उन्हें ज़्यादा समय रखने को न कहे।'],
        link: ['प्राइवेसी सूचना पढ़ें', '/privacy'],
      },
      {
        h: 'ज़िम्मेदारी की सीमा',
        p: [
          'किसी ऑर्डर के लिए हमारी कुल ज़िम्मेदारी उस ऑर्डर के लिए आपके चुकाए गए पैसे तक सीमित है। सरकारी ऑफ़िस, अख़बार या कूरियर की देरी या इनकार, या हमें दी गई गलत जानकारी या दस्तावेज़ों से हुए नुकसान के लिए हम ज़िम्मेदार नहीं हैं।',
        ],
      },
      { h: 'शर्तों में बदलाव', p: ['हम इन शर्तों को बदल सकते हैं। किसी ऑर्डर पर वही शर्तें लागू होती हैं जो ऑर्डर देते समय लागू थीं।'] },
      {
        h: 'कानून और विवाद',
        p: [
          'ये शर्तें भारत के कानून के अधीन हैं। कृपया पहले हमें लिखें: हम हर शिकायत 15 दिन में सुलझाने की कोशिश करते हैं। न सुलझे तो हमारे रजिस्टर्ड ऑफ़िस वाले शहर (जोड़ना बाकी) की अदालतों का अधिकार क्षेत्र होगा।',
          'शिकायत अधिकारी: नाम और संपर्क लॉन्च से पहले प्रकाशित किए जाएंगे।',
        ],
      },
    ],
  },
};

const refund: Record<Lang, LegalPage> = {
  en: {
    title: 'Refund and cancellation policy',
    description: 'When you can cancel a NaamSaathi order and how much is refunded: full refund before work starts, fair deductions after, and free re-filing if we make a mistake.',
    updated: 'Last updated 25 December 2026',
    intro: 'We want the refund rules to be clear before you pay. In short: you get back the part of our fee for work we have not done, and money already paid to others for your case is deducted.',
    sections: [
      { h: 'Before you pay', p: ['You can cancel an unpaid order at any time from My orders. Nothing is charged.'] },
      { h: 'After you pay, before work starts', p: ['If you cancel before we have verified your documents, we refund the full amount you paid.'] },
      {
        h: 'After work has started',
        p: ['We refund the amount you paid, minus:'],
        list: [
          'our fee for the steps already completed (you can see them on your order tracker), and',
          'money already paid to others for your case, at actuals: stamp paper or e-stamp, notary, newspaper ad booking, Gazette and courier charges.',
        ],
      },
      {
        h: 'If we make a mistake',
        p: [
          'If the Gazette office or a newspaper rejects your case because of an error on our side, we correct it and file it again at no extra cost.',
          'If we cannot complete the service because of our own error, we refund our full fee.',
        ],
      },
      {
        h: 'What is not refunded',
        list: [
          'Government fees and stamp duty once they have been paid.',
          'Extra costs caused by wrong information or documents you gave us.',
          'Nothing is deducted or refunded for delays by government offices; we keep following up until the step is done.',
        ],
      },
      {
        h: 'How to cancel a paid order',
        p: ['Paid orders are cancelled by our team. Write to us from your registered mobile number or email with your case number. We confirm the refund amount in writing before we process it.'],
      },
      {
        h: 'How refunds are paid',
        p: [
          'Refunds go back to the original payment method through Razorpay. After we process a refund, banks usually take 5 to 7 working days to credit it.',
          'A GST credit note is issued for every refund and appears in My orders next to your invoice.',
        ],
      },
    ],
  },
  hi: {
    title: 'रिफ़ंड और कैंसल नीति',
    description: 'नामसाथी ऑर्डर कब कैंसल कर सकते हैं और कितना रिफ़ंड मिलता है: काम शुरू होने से पहले पूरा रिफ़ंड, बाद में उचित कटौती, और हमारी गलती पर मुफ़्त दोबारा फ़ाइलिंग।',
    updated: 'आख़िरी बदलाव 25 दिसंबर 2026',
    intro: 'हम चाहते हैं कि रिफ़ंड के नियम भुगतान से पहले साफ़ हों। संक्षेप में: जो काम हमने नहीं किया उसकी फ़ीस आपको वापस मिलती है, और आपके केस के लिए दूसरों को दिया जा चुका पैसा कटता है।',
    sections: [
      { h: 'भुगतान से पहले', p: ['बिना भुगतान वाला ऑर्डर आप "मेरे ऑर्डर" से कभी भी कैंसल कर सकते हैं। कोई पैसा नहीं लगता।'] },
      { h: 'भुगतान के बाद, काम शुरू होने से पहले', p: ['अगर आप हमारे दस्तावेज़ जांचने से पहले कैंसल करते हैं, तो आपका पूरा भुगतान वापस मिलता है।'] },
      {
        h: 'काम शुरू होने के बाद',
        p: ['आपके भुगतान में से ये घटाकर रिफ़ंड होता है:'],
        list: [
          'पूरे हो चुके कदमों की हमारी फ़ीस (ये आपके ऑर्डर ट्रैकर पर दिखते हैं), और',
          'आपके केस के लिए दूसरों को दिया जा चुका पैसा, असल ख़र्च पर: स्टांप पेपर या ई-स्टांप, नोटरी, अख़बार विज्ञापन बुकिंग, गजट और कूरियर ख़र्च।',
        ],
      },
      {
        h: 'अगर गलती हमारी हो',
        p: [
          'अगर हमारी गलती से गजट ऑफ़िस या अख़बार आपका केस लौटा दे, तो हम उसे ठीक करके बिना अतिरिक्त ख़र्च के दोबारा फ़ाइल करते हैं।',
          'अगर हमारी अपनी गलती से सेवा पूरी न हो सके, तो हमारी पूरी फ़ीस वापस मिलती है।',
        ],
      },
      {
        h: 'क्या वापस नहीं होता',
        list: [
          'एक बार भरी जा चुकी सरकारी फ़ीस और स्टांप ड्यूटी।',
          'आपकी दी गई गलत जानकारी या दस्तावेज़ों से हुआ अतिरिक्त ख़र्च।',
          'सरकारी ऑफ़िस की देरी पर न कुछ कटता है न वापस होता है; कदम पूरा होने तक हम फ़ॉलो-अप करते रहते हैं।',
        ],
      },
      {
        h: 'भुगतान वाला ऑर्डर कैसे कैंसल करें',
        p: ['भुगतान वाले ऑर्डर हमारी टीम कैंसल करती है। अपने रजिस्टर्ड मोबाइल नंबर या ईमेल से केस नंबर के साथ हमें लिखें। रिफ़ंड से पहले हम रकम लिखकर बताते हैं।'],
      },
      {
        h: 'रिफ़ंड कैसे मिलता है',
        p: [
          'रिफ़ंड Razorpay के ज़रिए उसी तरीके में वापस जाता है जिससे भुगतान हुआ था। रिफ़ंड प्रोसेस होने के बाद बैंक आमतौर पर 5 से 7 कार्य दिवस में पैसा जमा करते हैं।',
          'हर रिफ़ंड का GST क्रेडिट नोट बनता है और "मेरे ऑर्डर" में इनवॉइस के पास दिखता है।',
        ],
      },
    ],
  },
};

export const legalPage = (which: 'terms' | 'refund', lang: Lang): LegalPage => (which === 'terms' ? terms : refund)[lang];
