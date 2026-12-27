import 'server-only';
import type { Lang } from './i18n';

/**
 * Contact details come from the server's settings, so they can be filled in at launch without a
 * code change. Each value is checked before it goes into a link; a missing or malformed one is
 * simply not shown (the page then says the detail is coming).
 */
export interface Contact {
  email: string | null;
  phone: string | null; // +91XXXXXXXXXX
  whatsapp: string | null; // digits only, with country code
  address: string | null;
  grievance: { name: string; email: string } | null;
}

const EMAIL = /^[^\s@<>"']{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,}$/i;

export function contactDetails(): Contact {
  const env = process.env;
  const email = env['CONTACT_EMAIL']?.trim();
  const phone = env['CONTACT_PHONE']?.replace(/[\s-]/g, '');
  const wa = env['CONTACT_WHATSAPP']?.replace(/\D/g, '');
  const address = env['CONTACT_ADDRESS']?.trim();
  const gName = env['GRIEVANCE_OFFICER_NAME']?.trim();
  const gEmail = env['GRIEVANCE_OFFICER_EMAIL']?.trim();
  return {
    email: email && EMAIL.test(email) ? email : null,
    phone: phone && /^\+91[6-9]\d{9}$/.test(phone) ? phone : null,
    whatsapp: wa && /^91[6-9]\d{9}$/.test(wa) ? wa : null,
    address: address && address.length <= 300 ? address : null,
    grievance: gName && gEmail && EMAIL.test(gEmail) && gName.length <= 100 ? { name: gName, email: gEmail } : null,
  };
}

type Bi = { en: string; hi: string };
const b = (en: string, hi: string): Bi => ({ en, hi });
export const pickT = (t: Bi, lang: Lang) => t[lang];

export const ABOUT = {
  title: b('About NaamSaathi', 'नामसाथी के बारे में'),
  description: b(
    'NaamSaathi handles legal name change and everyday legal documents in India online, with fixed prices, a live tracker and encrypted data.',
    'नामसाथी भारत में कानूनी नाम बदलाव और रोज़मर्रा के कानूनी दस्तावेज़ ऑनलाइन करवाता है, तय कीमत, लाइव ट्रैकर और एन्क्रिप्टेड डेटा के साथ।',
  ),
  lead: b(
    'Changing your name in India means an affidavit, a newspaper notice and a Gazette notification, and usually many phone calls. We built NaamSaathi so you can do it from your phone, know the price before you pay, and see every step.',
    'भारत में नाम बदलने का मतलब है एफिडेविट, अख़बार सूचना और गजट नोटिफिकेशन, और अक्सर बहुत सारे फ़ोन कॉल। नामसाथी इसलिए बना ताकि आप यह फ़ोन से कर सकें, भुगतान से पहले कीमत जान सकें, और हर कदम देख सकें।',
  ),
  sections: [
    {
      h: b('Who does the work', 'काम कौन करता है'),
      p: b(
        'Our team checks your documents and runs your case. Drafting and legal review are done by independent advocates on our panel; affidavits are notarised by a notary public; the Gazette notification is published by the Department of Publication, Government of India.',
        'हमारी टीम आपके दस्तावेज़ जांचती है और केस चलाती है। ड्राफ्टिंग और कानूनी जांच हमारे पैनल के स्वतंत्र वकील करते हैं; एफिडेविट नोटरी पब्लिक नोटरी करते हैं; गजट नोटिफिकेशन भारत सरकार का प्रकाशन विभाग प्रकाशित करता है।',
      ),
    },
    {
      h: b('What we promise', 'हमारा वादा'),
      list: [
        b('A fixed price before you pay. Government fees, if any, are shown separately.', 'भुगतान से पहले तय कीमत। सरकारी फ़ीस (अगर हो) अलग दिखाई जाती है।'),
        b('You read and approve every draft before anything is printed.', 'कुछ भी छपने से पहले आप हर ड्राफ्ट पढ़कर मंज़ूर करते हैं।'),
        b('A live tracker and a message at every step.', 'लाइव ट्रैकर और हर कदम पर मैसेज।'),
        b('A written refund policy.', 'लिखित रिफ़ंड नीति।'),
      ],
    },
    {
      h: b('Your data', 'आपका डेटा'),
      p: b(
        'Your details and documents are stored encrypted in India and used only for your case. The lawyers on our panel never receive your phone number, email or address. You can download or delete your data from My orders.',
        'आपकी जानकारी और दस्तावेज़ भारत में एन्क्रिप्ट करके रखे जाते हैं और सिर्फ़ आपके केस के लिए इस्तेमाल होते हैं। हमारे पैनल के वकीलों को आपका फ़ोन नंबर, ईमेल या पता कभी नहीं मिलता। आप "मेरे ऑर्डर" से अपना डेटा डाउनलोड या डिलीट कर सकते हैं।',
      ),
    },
  ],
  company: b('Company details will be added here before launch.', 'कंपनी का विवरण लॉन्च से पहले यहां जोड़ा जाएगा।'),
};

export const CONTACT = {
  title: b('Contact NaamSaathi', 'नामसाथी से संपर्क करें'),
  description: b('Questions about a name change or an order? Reach NaamSaathi by email, phone or WhatsApp, Monday to Saturday.', 'नाम बदलाव या ऑर्डर के बारे में सवाल? नामसाथी से ईमेल, फ़ोन या WhatsApp पर संपर्क करें, सोमवार से शनिवार।'),
  lead: b('We usually answer within one working day.', 'हम आमतौर पर एक कार्य दिवस में जवाब देते हैं।'),
  orderH: b('About an order you placed', 'आपके ऑर्डर के बारे में'),
  orderP: b('Log in to My orders: the tracker, drafts and messages for your case are all there, and replies are fastest with your case number.', '"मेरे ऑर्डर" में लॉग इन करें: आपके केस का ट्रैकर, ड्राफ्ट और मैसेज वहीं हैं, और केस नंबर के साथ जवाब सबसे जल्दी मिलता है।'),
  reachH: b('Reach us', 'हमसे संपर्क'),
  email: b('Email', 'ईमेल'),
  phone: b('Phone', 'फ़ोन'),
  whatsapp: b('WhatsApp', 'WhatsApp'),
  address: b('Office', 'ऑफ़िस'),
  coming: b('Our contact details will be published here before launch.', 'हमारी संपर्क जानकारी लॉन्च से पहले यहां प्रकाशित होगी।'),
  grievanceH: b('Grievance officer', 'शिकायत अधिकारी'),
  grievanceP: b('Not happy with how a complaint or your personal data was handled? Write to our grievance officer; we answer within the time the law sets.', 'शिकायत या आपके निजी डेटा के संभालने के तरीके से संतुष्ट नहीं हैं? हमारे शिकायत अधिकारी को लिखें; हम क़ानून द्वारा तय समय में जवाब देते हैं।'),
  safety: b('We never ask for your OTP, password or card details on a call or chat.', 'हम कॉल या चैट पर आपका OTP, पासवर्ड या कार्ड की जानकारी कभी नहीं मांगते।'),
};

export const TRACK = {
  title: b('Track my name change', 'मेरा नाम बदलाव ट्रैक करें'),
  description: b('Track your NaamSaathi case: log in with your mobile number to see every step, draft and message for your name change.', 'अपना नामसाथी केस ट्रैक करें: मोबाइल नंबर से लॉग इन करें और अपने नाम बदलाव का हर कदम, ड्राफ्ट और मैसेज देखें।'),
  lead: b('For your privacy, a case is shown only to the person who placed it: log in with the mobile number you ordered with.', 'आपकी गोपनीयता के लिए, केस सिर्फ़ उसी को दिखता है जिसने ऑर्डर किया: जिस मोबाइल नंबर से ऑर्डर किया था, उससे लॉग इन करें।'),
  caseLabel: b('Case number (for example NS-1001)', 'केस नंबर (जैसे NS-1001)'),
  open: b('Open my case', 'मेरा केस खोलें'),
  notFound: b('There is no case with this number on your account. Check the number in the SMS or email we sent.', 'आपके अकाउंट में इस नंबर का कोई केस नहीं है। हमारे भेजे SMS या ईमेल में नंबर जांचें।'),
  bad: b('Enter a case number like NS-1001.', 'NS-1001 जैसा केस नंबर लिखें।'),
  all: b('See all my orders', 'मेरे सभी ऑर्डर देखें'),
};
