import type { BiText, DocumentItem, serviceConfigSchema } from '@naamsaathi/shared';
import type { z } from 'zod';

/** Defaults (optional: false, maxUnits ...) are filled in when the seed parses this. */
type ServiceConfigInput = z.input<typeof serviceConfigSchema>;

/**
 * Starting catalogue (docs/FLOW.md 6 and 6a). Prices are the SAMPLE prices from the flow
 * document and are still an open decision: change them here (or later from the admin panel)
 * and run `npm run catalogue:seed -w @naamsaathi/api` again. Amounts are integer paise.
 */

const t = (en: string, hi: string): BiText => ({ en, hi });
const opt = (value: string, en: string, hi = en) => ({ value, label: t(en, hi) });

export interface SeedPlan {
  code: string;
  name: BiText;
  pricePaise: number;
  allowsPartialPayment: boolean;
  features: { label: BiText; included: boolean }[];
  timeline: BiText;
}

export interface SeedService {
  id: string;
  group: 'NAME_CHANGE' | 'LEGAL_DOCUMENTS';
  name: BiText;
  description: BiText;
  basePricePaise: number;
  needsDelivery: boolean;
  config: ServiceConfigInput;
  plans: SeedPlan[];
}

const PAID = { key: 'PAID', label: t('Payment received', 'भुगतान मिला'), needs: 'payment' } as const;
const DOCS_UPLOADED = { key: 'DOCS_UPLOADED', label: t('Documents uploaded', 'दस्तावेज़ अपलोड हुए'), needs: 'documents' } as const;
const DOCS_VERIFIED = { key: 'DOCS_VERIFIED', label: t('Documents verified', 'दस्तावेज़ जांचे गए'), needs: 'verification' } as const;
// Drafts the customer approves (approval stages list them).
const AFFIDAVIT = { key: 'affidavit', label: t('Affidavit', 'एफिडेविट') };
const NEWSPAPER_AD = { key: 'newspaper_ad', label: t('Newspaper ad text', 'अख़बार विज्ञापन का टेक्स्ट') };
const GAZETTE_APPLICATION = { key: 'gazette_application', label: t('Gazette application', 'गजट आवेदन') };
const AGREEMENT = { key: 'agreement', label: t('Rental agreement', 'रेंट एग्रीमेंट') };
const LEGAL_NOTICE = { key: 'legal_notice', label: t('Legal notice', 'लीगल नोटिस') };
const draftApproved = (...drafts: { key: string; label: BiText }[]) =>
  ({ key: 'DRAFT_APPROVED', label: t('Draft approved', 'ड्राफ्ट मंज़ूर'), needs: 'approval', drafts }) as const;
const DISPATCHED = { key: 'DISPATCHED', label: t('Dispatched', 'भेजा गया') };
const DELIVERED = { key: 'DELIVERED', label: t('Delivered', 'डिलीवर हुआ') };

const OLD_NAME = { key: 'oldName', label: t('Old name', 'पुराना नाम'), type: 'name', optional: false } as const;
const NEW_NAME = { key: 'newName', label: t('New name', 'नया नाम'), type: 'name', optional: false, notEqualTo: 'oldName' } as const;

const ID_PROOF_OLD_NAME: DocumentItem = {
  key: 'id_proof_old_name',
  label: t('ID proof with old name (Aadhaar, PAN, Passport or Voter ID), self-attested', 'पुराने नाम वाला ID प्रूफ़ (आधार, PAN, पासपोर्ट या वोटर ID), स्व-सत्यापित'),
  hint: t(
    'Must show your old name. Sign the copy. For Aadhaar, upload the masked Aadhaar (only the last 4 digits visible).',
    'पुराना नाम दिखना चाहिए। कॉपी पर साइन करें। आधार हो तो मास्क्ड आधार अपलोड करें (सिर्फ़ आख़िरी 4 अंक दिखें)।',
  ),
  optional: false,
};

const NAME_CHANGE_CASE_TYPES = [
  { key: 'adult', label: t('Individual (adult)', 'व्यक्तिगत (वयस्क)'), hint: t('Any personal reason', 'कोई भी निजी कारण'), guardianConsent: false },
  { key: 'marriage', label: t('After marriage', 'शादी के बाद'), hint: t('Take or add spouse surname', 'पति/पत्नी का सरनेम लें या जोड़ें'), guardianConsent: false },
  { key: 'divorce', label: t('After divorce', 'तलाक़ के बाद'), hint: t('Go back to an earlier name', 'पुराना नाम वापस लें'), guardianConsent: false },
  { key: 'minor', label: t('Minor (child)', 'नाबालिग (बच्चा)'), hint: t('Parents apply for a child under 18', '18 से कम उम्र के बच्चे के लिए माता-पिता'), guardianConsent: true },
  { key: 'spelling', label: t('Spelling correction', 'स्पेलिंग सुधार'), hint: t('Fix a wrong letter or initial', 'गलत अक्षर या इनिशियल ठीक करें'), guardianConsent: false },
  { key: 'govt', label: t('Government employee', 'सरकारी कर्मचारी'), hint: t('Needs a department NOC', 'विभाग की NOC चाहिए'), guardianConsent: false },
  { key: 'religion', label: t('Religious conversion', 'धर्म परिवर्तन'), hint: t('New name after conversion', 'धर्म परिवर्तन के बाद नया नाम'), guardianConsent: false },
  { key: 'gender', label: t('Change of gender', 'लिंग परिवर्तन'), hint: t('Name and gender change', 'नाम और लिंग दोनों बदलें'), guardianConsent: false },
];

const doc = (key: string, label: BiText, extra: Partial<DocumentItem> = {}): DocumentItem => ({ key, label, optional: false, ...extra });

const NAME_CHANGE_DOCUMENTS: DocumentItem[] = [
  ID_PROOF_OLD_NAME,
  doc('photos', t('2 passport-size photos', '2 पासपोर्ट साइज़ फ़ोटो'), { hint: t('Recent, white background. A phone photo works for now.', 'हाल की, सफ़ेद बैकग्राउंड वाली। अभी फ़ोन की फ़ोटो भी चलेगी।') }),
  doc('address_proof', t('Address proof', 'पते का प्रमाण'), { hint: t('Aadhaar (masked), electricity bill, rent agreement or bank statement.', 'आधार (मास्क्ड), बिजली का बिल, रेंट एग्रीमेंट या बैंक स्टेटमेंट।') }),
  doc('marriage_certificate', t('Marriage certificate', 'विवाह प्रमाण पत्र'), { caseTypes: ['marriage'], hint: t('Or a wedding card with a photo, if not registered.', 'रजिस्टर्ड नहीं है तो फ़ोटो के साथ शादी का कार्ड।') }),
  doc('spouse_id', t('Spouse ID proof', 'पति/पत्नी का ID प्रूफ़'), { caseTypes: ['marriage'] }),
  doc('divorce_decree', t('Divorce decree', 'तलाक़ की डिक्री'), { caseTypes: ['divorce'], hint: t('Final court order of divorce.', 'तलाक़ का अंतिम कोर्ट आदेश।') }),
  doc('birth_certificate', t('Child birth certificate', 'बच्चे का जन्म प्रमाण पत्र'), { caseTypes: ['minor'] }),
  doc('parents_ids', t("Both parents' ID proofs", 'माता-पिता दोनों के ID प्रूफ़'), { caseTypes: ['minor'], hint: t('Both parents sign the affidavit for a minor.', 'नाबालिग के एफिडेविट पर माता-पिता दोनों साइन करते हैं।') }),
  doc('correct_spelling_doc', t('A document with the correct spelling', 'सही स्पेलिंग वाला दस्तावेज़'), { caseTypes: ['spelling'], hint: t('For example your 10th marksheet or passport.', 'जैसे 10वीं की मार्कशीट या पासपोर्ट।') }),
  doc('wrong_spelling_doc', t('A document with the wrong spelling', 'गलत स्पेलिंग वाला दस्तावेज़'), { caseTypes: ['spelling'] }),
  doc('department_noc', t('NOC from your department', 'आपके विभाग से NOC'), { caseTypes: ['govt'] }),
  doc('conversion_certificate', t('Conversion certificate or declaration', 'धर्म परिवर्तन प्रमाण पत्र या घोषणा'), { caseTypes: ['religion'] }),
  doc('medical_certificate', t('Medical certificate', 'मेडिकल सर्टिफ़िकेट'), { caseTypes: ['gender'], hint: t('From a government hospital, as per rules.', 'नियमों के अनुसार सरकारी अस्पताल से।') }),
];

const GAZETTE_FEATURES: [BiText, boolean, boolean, boolean][] = [
  [t('Expert case review', 'विशेषज्ञ द्वारा केस की जांच'), true, true, true],
  [t('Affidavit drafted and notarised', 'एफिडेविट ड्राफ्ट और नोटरी'), true, true, true],
  [t('Newspaper ad in 1 paper', '1 अख़बार में विज्ञापन'), true, true, true],
  [t('Gazette file and CD prepared', 'गजट फ़ाइल और CD तैयार'), true, true, true],
  [t('We submit to the Gazette office', 'गजट ऑफ़िस में हम जमा करते हैं'), false, true, true],
  [t('Live tracking and objection reply', 'लाइव ट्रैकिंग और आपत्ति का जवाब'), false, true, true],
  [t('Doorstep pickup of originals', 'ओरिजिनल घर से पिकअप'), false, true, true],
  [t('Priority follow-up', 'प्राथमिकता से फ़ॉलो-अप'), false, false, true],
];
const features = (col: 1 | 2 | 3) => GAZETTE_FEATURES.map((f) => ({ label: f[0], included: f[col] }));

export const CATALOGUE: SeedService[] = [
  {
    id: 'gazette',
    group: 'NAME_CHANGE',
    name: t('Gazette name change', 'गजट नाम बदलाव'),
    description: t(
      'Complete legal name change: affidavit, newspaper ad and Gazette notification, with live tracking.',
      'पूरा कानूनी नाम बदलाव: एफिडेविट, अख़बार विज्ञापन और गजट नोटिफिकेशन, लाइव ट्रैकिंग के साथ।',
    ),
    basePricePaise: 399_900,
    needsDelivery: false,
    config: {
      formSchema: {
        caseTypes: NAME_CHANGE_CASE_TYPES,
        fields: [
          OLD_NAME,
          NEW_NAME,
          { key: 'aliasName', label: t('Another old name, if any', 'कोई और पुराना नाम, अगर हो'), type: 'name', optional: true, notEqualTo: 'newName' },
        ],
      },
      stages: [
        PAID,
        DOCS_UPLOADED,
        DOCS_VERIFIED,
        draftApproved(AFFIDAVIT, NEWSPAPER_AD),
        { key: 'AFFIDAVIT_NOTARISED', label: t('Affidavit notarised', 'एफिडेविट नोटरी हुआ') },
        { key: 'NEWSPAPER_PUBLISHED', label: t('Newspaper ad published', 'अख़बार में विज्ञापन छपा') },
        { key: 'ORIGINALS_COLLECTED', label: t('Originals collected', 'ओरिजिनल लिए गए'), plans: ['standard', 'premium'] },
        { key: 'FILE_DISPATCHED', label: t('Gazette file sent to you', 'गजट फ़ाइल आपको भेजी गई'), plans: ['basic'] },
        { key: 'GAZETTE_SUBMITTED', label: t('Submitted to Gazette', 'गजट में जमा'), plans: ['standard', 'premium'] },
        { key: 'GAZETTE_PUBLISHED', label: t('Published in Gazette', 'गजट में प्रकाशित'), plans: ['standard', 'premium'] },
      ],
      documents: NAME_CHANGE_DOCUMENTS,
      pricingRules: null,
    },
    plans: [
      { code: 'basic', name: t('Basic', 'बेसिक'), pricePaise: 399_900, allowsPartialPayment: false, features: features(1), timeline: t('File ready in about 10 working days', 'लगभग 10 कार्य दिवस में फ़ाइल तैयार') },
      { code: 'standard', name: t('Standard', 'स्टैंडर्ड'), pricePaise: 699_900, allowsPartialPayment: true, features: features(2), timeline: t('Published in about 45 to 60 days', 'लगभग 45 से 60 दिन में प्रकाशित') },
      { code: 'premium', name: t('Premium', 'प्रीमियम'), pricePaise: 949_900, allowsPartialPayment: true, features: features(3), timeline: t('Published in about 25 to 35 days', 'लगभग 25 से 35 दिन में प्रकाशित') },
    ],
  },
  {
    id: 'affidavit-name',
    group: 'NAME_CHANGE',
    name: t('Name change affidavit only', 'सिर्फ़ नाम बदलाव एफिडेविट'),
    description: t('Drafted, printed on e-stamp paper, notarised and couriered.', 'ड्राफ्ट, ई-स्टांप पेपर पर प्रिंट, नोटरी और कूरियर।'),
    basePricePaise: 99_900,
    needsDelivery: true,
    config: {
      formSchema: {
        fields: [
          OLD_NAME,
          NEW_NAME,
          {
            key: 'reason', label: t('Reason', 'कारण'), type: 'select', optional: false,
            options: [opt('marriage', 'Marriage', 'शादी'), opt('spelling', 'Spelling correction', 'स्पेलिंग सुधार'), opt('personal', 'Personal choice', 'निजी पसंद'), opt('divorce', 'Divorce', 'तलाक़'), opt('other', 'Other', 'अन्य')],
          },
        ],
      },
      stages: [
        PAID,
        { key: 'DETAILS_CHECKED', label: t('Details checked', 'जानकारी जांची गई') },
        draftApproved(AFFIDAVIT),
        { key: 'PRINTED_NOTARISED', label: t('Printed and notarised', 'प्रिंट और नोटरी') },
        DISPATCHED,
        DELIVERED,
      ],
      documents: [ID_PROOF_OLD_NAME],
      pricingRules: null,
    },
    plans: [],
  },
  {
    id: 'newspaper',
    group: 'NAME_CHANGE',
    name: t('Newspaper publication only', 'सिर्फ़ अख़बार में प्रकाशन'),
    description: t('Name change notice in a daily newspaper. Clipping and full page sent to you.', 'दैनिक अख़बार में नाम बदलाव की सूचना। कटिंग और पूरा पेज आपको भेजा जाता है।'),
    basePricePaise: 149_900,
    needsDelivery: false,
    config: {
      formSchema: {
        fields: [
          OLD_NAME,
          NEW_NAME,
          { key: 'city', label: t('City of publication', 'प्रकाशन का शहर'), type: 'text', optional: false, max: 80 },
          { key: 'language', label: t('Newspaper language', 'अख़बार की भाषा'), type: 'select', optional: false, options: [opt('english', 'English', 'अंग्रेज़ी'), opt('hindi', 'Hindi', 'हिंदी'), opt('regional', 'Regional language', 'क्षेत्रीय भाषा')] },
          { key: 'papers', label: t('Number of newspapers', 'अख़बारों की संख्या'), type: 'select', optional: false, options: [opt('1', '1'), opt('2', '2')] },
        ],
      },
      stages: [
        PAID,
        { key: 'AD_TEXT_APPROVED', label: t('Ad text approved', 'विज्ञापन टेक्स्ट मंज़ूर'), needs: 'approval', drafts: [NEWSPAPER_AD] },
        { key: 'AD_BOOKED', label: t('Ad booked', 'विज्ञापन बुक') },
        { key: 'PUBLISHED', label: t('Published', 'प्रकाशित') },
        { key: 'CLIPPING_SENT', label: t('Clipping sent', 'कटिंग भेजी गई') },
      ],
      documents: [],
      pricingRules: { unitsField: 'papers', maxUnits: 2, unitLabel: t('per newspaper', 'प्रति अख़बार') },
    },
    plans: [],
  },
  {
    id: 'gazette-file',
    group: 'NAME_CHANGE',
    name: t('Gazette file making (do it yourself)', 'गजट फ़ाइल तैयार करना (खुद जमा करें)'),
    description: t('We prepare the complete Gazette file and CD. You submit it yourself.', 'हम पूरी गजट फ़ाइल और CD तैयार करते हैं। आप उसे खुद जमा करते हैं।'),
    basePricePaise: 299_900,
    needsDelivery: true,
    config: {
      formSchema: { caseTypes: NAME_CHANGE_CASE_TYPES, fields: [OLD_NAME, NEW_NAME] },
      stages: [
        PAID,
        DOCS_UPLOADED,
        DOCS_VERIFIED,
        draftApproved(AFFIDAVIT, GAZETTE_APPLICATION),
        { key: 'FILE_PREPARED', label: t('File and CD prepared', 'फ़ाइल और CD तैयार') },
        { key: 'DISPATCHED', label: t('Dispatched to you', 'आपको भेजा गया') },
      ],
      documents: NAME_CHANGE_DOCUMENTS,
      pricingRules: null,
    },
    plans: [],
  },
  {
    id: 'dob-correction',
    group: 'NAME_CHANGE',
    name: t('Date of birth or parent name correction', 'जन्म तिथि या माता-पिता के नाम में सुधार'),
    description: t('Fix a wrong date of birth, father or mother name in your records.', 'अपने रिकॉर्ड में गलत जन्म तिथि, पिता या माता का नाम ठीक करवाएं।'),
    basePricePaise: 249_900,
    needsDelivery: false,
    config: {
      formSchema: {
        fields: [
          {
            key: 'document', label: t('Document to correct', 'किस दस्तावेज़ में सुधार'), type: 'select', optional: false,
            options: [opt('aadhaar', 'Aadhaar', 'आधार'), opt('pan', 'PAN'), opt('school', 'School certificate', 'स्कूल सर्टिफ़िकेट'), opt('birth', 'Birth certificate', 'जन्म प्रमाण पत्र'), opt('passport', 'Passport', 'पासपोर्ट'), opt('other', 'Other', 'अन्य')],
          },
          {
            key: 'whatIsWrong', label: t('What is wrong', 'क्या गलत है'), type: 'select', optional: false,
            options: [opt('dob', 'Date of birth', 'जन्म तिथि'), opt('father', 'Father name', 'पिता का नाम'), opt('mother', 'Mother name', 'माता का नाम'), opt('other', 'Other detail', 'अन्य जानकारी')],
          },
          { key: 'wrongDetail', label: t('Wrong detail as printed', 'जो गलत छपा है'), type: 'text', optional: false, max: 120 },
          { key: 'correctDetail', label: t('Correct detail', 'सही जानकारी'), type: 'text', optional: false, max: 120, notEqualTo: 'wrongDetail' },
        ],
      },
      stages: [
        PAID,
        DOCS_UPLOADED,
        DOCS_VERIFIED,
        { key: 'AFFIDAVIT_APPROVED', label: t('Affidavit approved', 'एफिडेविट मंज़ूर'), needs: 'approval', drafts: [AFFIDAVIT] },
        { key: 'APPLICATION_FILED', label: t('Application filed', 'आवेदन जमा') },
        { key: 'CORRECTED', label: t('Correction done', 'सुधार हो गया') },
      ],
      documents: [
        doc('wrong_detail_doc', t('The document with the wrong detail', 'गलत जानकारी वाला दस्तावेज़')),
        doc('correct_detail_proof', t('Proof of the correct detail (birth certificate or school record)', 'सही जानकारी का प्रमाण (जन्म प्रमाण पत्र या स्कूल रिकॉर्ड)')),
        doc('id_proof', t('ID proof', 'ID प्रूफ़'), { hint: t('For Aadhaar, upload the masked Aadhaar.', 'आधार हो तो मास्क्ड आधार अपलोड करें।') }),
      ],
      pricingRules: null,
    },
    plans: [],
  },
  {
    id: 'id-update',
    group: 'NAME_CHANGE',
    name: t('Update your IDs after a name change', 'नाम बदलने के बाद ID अपडेट'),
    description: t('We file Aadhaar, PAN, passport, bank and other updates using your Gazette copy.', 'गजट कॉपी से आधार, PAN, पासपोर्ट, बैंक और बाकी अपडेट हम करवाते हैं।'),
    basePricePaise: 79_900,
    needsDelivery: false,
    config: {
      formSchema: {
        fields: [
          {
            key: 'ids', label: t('Documents to update', 'कौन से दस्तावेज़ अपडेट करने हैं'), type: 'multiselect', optional: false,
            options: [opt('aadhaar', 'Aadhaar', 'आधार'), opt('pan', 'PAN'), opt('passport', 'Passport', 'पासपोर्ट'), opt('voter_id', 'Voter ID', 'वोटर ID'), opt('driving_licence', 'Driving licence', 'ड्राइविंग लाइसेंस'), opt('bank', 'Bank account', 'बैंक खाता')],
          },
          { key: 'gazetteNo', label: t('Gazette notification number', 'गजट नोटिफिकेशन नंबर'), type: 'text', optional: true, max: 60 },
        ],
      },
      stages: [
        PAID,
        DOCS_UPLOADED,
        { key: 'APPLICATIONS_FILED', label: t('Applications filed', 'आवेदन जमा') },
        { key: 'UPDATED', label: t('Updated', 'अपडेट हो गया') },
      ],
      documents: [
        doc('gazette_copy', t('Gazette notification copy', 'गजट नोटिफिकेशन की कॉपी')),
        doc('current_ids', t('Current ID cards to update', 'अपडेट होने वाले मौजूदा ID कार्ड'), { hint: t('For Aadhaar, upload the masked Aadhaar.', 'आधार हो तो मास्क्ड आधार अपलोड करें।') }),
        doc('photo', t('Recent photo', 'हाल की फ़ोटो')),
      ],
      pricingRules: { unitsField: 'ids', maxUnits: 6, unitLabel: t('per document', 'प्रति दस्तावेज़') },
    },
    plans: [],
  },
  {
    id: 'estamp',
    group: 'LEGAL_DOCUMENTS',
    name: t('e-Stamp paper', 'ई-स्टांप पेपर'),
    description: t('Official e-stamp paper of your state, printed and delivered to your door.', 'आपके राज्य का आधिकारिक ई-स्टांप पेपर, प्रिंट करके घर तक डिलीवर।'),
    basePricePaise: 14_900,
    needsDelivery: true,
    config: {
      formSchema: {
        fields: [
          { key: 'stampValue', label: t('Stamp value (₹)', 'स्टांप मूल्य (₹)'), type: 'select', optional: false, options: [opt('10', '₹10'), opt('20', '₹20'), opt('50', '₹50'), opt('100', '₹100'), opt('500', '₹500')] },
          { key: 'firstParty', label: t('First party name', 'पहली पार्टी का नाम'), type: 'text', optional: false, max: 100 },
          { key: 'secondParty', label: t('Second party name', 'दूसरी पार्टी का नाम'), type: 'text', optional: true, max: 100 },
          {
            key: 'purpose', label: t('Purpose', 'उद्देश्य'), type: 'select', optional: false,
            options: [opt('affidavit', 'Affidavit', 'एफिडेविट'), opt('rent', 'Rental agreement', 'रेंट एग्रीमेंट'), opt('agreement', 'Agreement', 'एग्रीमेंट'), opt('indemnity', 'Indemnity bond', 'इंडेम्निटी बॉन्ड'), opt('other', 'Other', 'अन्य')],
          },
          { key: 'quantity', label: t('Quantity', 'संख्या'), type: 'select', optional: false, options: [opt('1', '1'), opt('2', '2'), opt('3', '3'), opt('5', '5')] },
        ],
      },
      stages: [
        PAID,
        { key: 'GENERATED', label: t('e-Stamp generated', 'ई-स्टांप बना') },
        { key: 'PRINTED', label: t('Printed', 'प्रिंट हुआ') },
        DISPATCHED,
        DELIVERED,
      ],
      documents: [],
      pricingRules: { unitsField: 'quantity', maxUnits: 5, unitLabel: t('per stamp paper', 'प्रति स्टांप पेपर'), govtFeeField: 'stampValue' },
    },
    plans: [],
  },
  {
    id: 'rent',
    group: 'LEGAL_DOCUMENTS',
    name: t('Rental agreement', 'रेंट एग्रीमेंट'),
    description: t('Drafted from your details, e-stamped, signed, with notary if you need it.', 'आपकी जानकारी से ड्राफ्ट, ई-स्टांप, साइन और ज़रूरत हो तो नोटरी।'),
    basePricePaise: 99_900,
    needsDelivery: true,
    config: {
      formSchema: {
        fields: [
          { key: 'landlordName', label: t('Landlord name', 'मकान मालिक का नाम'), type: 'text', optional: false, max: 100 },
          { key: 'tenantName', label: t('Tenant name', 'किरायेदार का नाम'), type: 'text', optional: false, max: 100 },
          { key: 'monthlyRent', label: t('Monthly rent (₹)', 'मासिक किराया (₹)'), type: 'number', optional: false, max: 10_000_000 },
          { key: 'deposit', label: t('Security deposit (₹)', 'सिक्योरिटी डिपॉज़िट (₹)'), type: 'number', optional: false, max: 100_000_000 },
          { key: 'duration', label: t('Duration', 'अवधि'), type: 'select', optional: false, options: [opt('11', '11 months', '11 महीने'), opt('12', '12 months', '12 महीने'), opt('24', '24 months', '24 महीने')] },
          { key: 'propertyAddress', label: t('Property address', 'प्रॉपर्टी का पता'), type: 'textarea', optional: false, max: 400 },
        ],
      },
      stages: [
        PAID,
        DOCS_UPLOADED,
        draftApproved(AGREEMENT),
        { key: 'STAMPED_PRINTED', label: t('e-Stamped and printed', 'ई-स्टांप और प्रिंट') },
        { key: 'SIGNED', label: t('Signed', 'साइन हुआ') },
        DELIVERED,
      ],
      documents: [
        doc('landlord_id', t('Landlord ID proof', 'मकान मालिक का ID प्रूफ़')),
        doc('tenant_id', t('Tenant ID proof', 'किरायेदार का ID प्रूफ़')),
        doc('ownership_proof', t('Property ownership proof', 'प्रॉपर्टी के मालिकाना हक़ का प्रमाण'), { optional: true }),
      ],
      pricingRules: { maxUnits: 1, govtFeeNote: t('Stamp duty as per your state, added at actuals', 'आपके राज्य के अनुसार स्टांप ड्यूटी, असल खर्च पर') },
    },
    plans: [],
  },
  {
    id: 'affidavit',
    group: 'LEGAL_DOCUMENTS',
    name: t('Other affidavits', 'अन्य एफिडेविट'),
    description: t('Address proof, income, gap year, lost document, one and same person and more.', 'पते का प्रमाण, आय, गैप ईयर, खोया दस्तावेज़, वन एंड सेम पर्सन और भी।'),
    basePricePaise: 69_900,
    needsDelivery: true,
    config: {
      formSchema: {
        fields: [
          {
            key: 'affidavitType', label: t('Affidavit type', 'एफिडेविट का प्रकार'), type: 'select', optional: false,
            options: [
              opt('address', 'Address proof', 'पते का प्रमाण'), opt('income', 'Income declaration', 'आय घोषणा'), opt('gap_year', 'Gap year (students)', 'गैप ईयर (छात्र)'),
              opt('lost_document', 'Loss of document', 'दस्तावेज़ खोना'), opt('one_and_same', 'One and same person', 'वन एंड सेम पर्सन'), opt('dob', 'Date of birth', 'जन्म तिथि'), opt('other', 'Other', 'अन्य'),
            ],
          },
          { key: 'deponentName', label: t('Name of the person making it', 'एफिडेविट देने वाले का नाम'), type: 'text', optional: false, max: 100 },
          { key: 'details', label: t('Short details', 'संक्षिप्त जानकारी'), type: 'textarea', optional: false, max: 1500 },
        ],
      },
      stages: [PAID, draftApproved(AFFIDAVIT), { key: 'NOTARISED', label: t('Printed and notarised', 'प्रिंट और नोटरी') }, DISPATCHED, DELIVERED],
      documents: [doc('id_proof', t('ID proof', 'ID प्रूफ़'), { hint: t('For Aadhaar, upload the masked Aadhaar.', 'आधार हो तो मास्क्ड आधार अपलोड करें।') })],
      pricingRules: null,
    },
    plans: [],
  },
  {
    id: 'notice',
    group: 'LEGAL_DOCUMENTS',
    name: t('Legal notice', 'लीगल नोटिस'),
    description: t('Drafted and sent by an advocate, by Speed Post and email.', 'वकील द्वारा ड्राफ्ट करके स्पीड पोस्ट और ईमेल से भेजा जाता है।'),
    basePricePaise: 199_900,
    needsDelivery: false,
    config: {
      formSchema: {
        fields: [
          {
            key: 'noticeType', label: t('Type of notice', 'नोटिस का प्रकार'), type: 'select', optional: false,
            options: [
              opt('money_recovery', 'Money recovery', 'पैसे की वसूली'), opt('unpaid_salary', 'Unpaid salary', 'बकाया वेतन'), opt('cheque_bounce', 'Cheque bounce', 'चेक बाउंस'),
              opt('tenancy', 'Tenant or landlord', 'किरायेदार या मकान मालिक'), opt('consumer', 'Consumer complaint', 'उपभोक्ता शिकायत'), opt('other', 'Other', 'अन्य'),
            ],
          },
          { key: 'recipientName', label: t('Send to (name)', 'किसे भेजना है (नाम)'), type: 'text', optional: false, max: 100 },
          { key: 'amount', label: t('Amount involved (₹)', 'संबंधित राशि (₹)'), type: 'number', optional: true, max: 1_000_000_000 },
          { key: 'details', label: t('What happened', 'क्या हुआ'), type: 'textarea', optional: false, max: 2000 },
        ],
      },
      stages: [
        PAID,
        { key: 'ADVOCATE_DRAFTING', label: t('Advocate drafting', 'वकील ड्राफ्ट कर रहे हैं') },
        draftApproved(LEGAL_NOTICE),
        { key: 'NOTICE_SENT', label: t('Notice sent', 'नोटिस भेजा गया') },
        { key: 'DELIVERY_CONFIRMED', label: t('Delivery confirmed', 'डिलीवरी की पुष्टि') },
      ],
      documents: [doc('proof', t('Proof (bills, chats, agreement or bank statement)', 'प्रमाण (बिल, चैट, एग्रीमेंट या बैंक स्टेटमेंट)'), { optional: true })],
      pricingRules: null,
    },
    plans: [],
  },
];
