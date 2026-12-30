import type { EmailAttachment, EmailSender } from './ses.email.js';
import { whatsAppElseSms, type MobileSender } from './mobile-sender.js';

/**
 * Customer-facing order updates. Messages are fixed templates (no free text, no personal data
 * besides the case number); the details stay behind login in "My orders".
 * `sms` fills the update variable of the one SMS (DLT) and the one WhatsApp template, so keep it
 * short (≤ 30 characters: the DLT limit for a {#var#}).
 */
export const ORDER_UPDATES = {
  PAYMENT_RECEIVED: {
    sms: 'payment received',
    en: 'We have received your payment. Thank you!',
    hi: 'हमें आपका भुगतान मिल गया है। धन्यवाद!',
  },
  DOCUMENT_REJECTED: {
    sms: 'document to upload again',
    en: 'One of your documents needs to be uploaded again. The reason is shown in My orders.',
    hi: 'आपका एक दस्तावेज़ दोबारा अपलोड करना है। कारण "मेरे ऑर्डर" में दिखाया गया है।',
  },
  DRAFT_READY: {
    sms: 'draft ready to approve',
    en: 'Your draft is ready. Please read it carefully and approve it, or ask for changes.',
    hi: 'आपका ड्राफ्ट तैयार है। ध्यान से पढ़ें और मंज़ूर करें, या बदलाव मांगें।',
  },
  STAGE_CHANGED: {
    sms: 'moved to the next step',
    en: 'Your case has moved to the next step.',
    hi: 'आपका केस अगले चरण में पहुंच गया है।',
  },
  ADDRESS_NEEDED: {
    sms: 'delivery address needed',
    en: 'Your case has reached the step where papers are collected or sent. Please add your address in My orders.',
    hi: 'आपका केस उस चरण पर है जहां कागज़ात लिए या भेजे जाते हैं। कृपया "मेरे ऑर्डर" में अपना पता जोड़ें।',
  },
  COURIER_SENT: {
    sms: 'papers sent by courier',
    en: 'Your papers have been sent by courier. The company and tracking number are in My orders.',
    hi: 'आपके कागज़ात कूरियर से भेज दिए गए हैं। कंपनी और ट्रैकिंग नंबर "मेरे ऑर्डर" में हैं।',
  },
  PAPERS_GIVEN: {
    sms: 'papers given to you',
    en: 'Your advocate has recorded that your papers were given to you in person. If you do not have them, please contact us.',
    hi: 'आपके वकील ने दर्ज किया है कि कागज़ात आपको हाथ में दे दिए गए हैं। अगर आपको नहीं मिले, तो कृपया हमसे संपर्क करें।',
  },
  PICKUP_BOOKED: {
    sms: 'courier pickup booked',
    en: 'A courier has been booked to collect your original papers. The details are in My orders.',
    hi: 'आपके मूल कागज़ात लेने के लिए कूरियर बुक हो गया है। जानकारी "मेरे ऑर्डर" में है।',
  },
  FILE_READY: {
    sms: 'new document to download',
    en: 'A finished document is ready. You can download it in My orders.',
    hi: 'एक तैयार दस्तावेज़ आ गया है। आप उसे "मेरे ऑर्डर" से डाउनलोड कर सकते हैं।',
  },
  ON_HOLD: {
    sms: 'on hold',
    en: 'Your case is on hold for now. Please check My orders to see if anything is needed from you.',
    hi: 'आपका केस अभी रुका हुआ है। "मेरे ऑर्डर" में देखें कि क्या आपसे कुछ चाहिए।',
  },
  RESUMED: {
    sms: 'work restarted',
    en: 'Work on your case has restarted.',
    hi: 'आपके केस पर काम फिर से शुरू हो गया है।',
  },
  CANCELLED: {
    sms: 'cancelled',
    en: 'Your order has been cancelled. If you paid, the refund details are in My orders.',
    hi: 'आपका ऑर्डर रद्द कर दिया गया है। भुगतान किया था तो रिफ़ंड की जानकारी "मेरे ऑर्डर" में है।',
  },
  REFUND_PROCESSED: {
    sms: 'refund processed',
    en: 'Your refund has been processed. Banks usually take 5 to 7 working days to credit it.',
    hi: 'आपका रिफ़ंड प्रोसेस हो गया है। बैंक आमतौर पर 5 से 7 कार्य दिवस में पैसा जमा करते हैं।',
  },
  COMPLETED: {
    sms: 'completed',
    en: 'Your case is complete. Your final documents are in My orders.',
    hi: 'आपका केस पूरा हो गया है। आपके अंतिम दस्तावेज़ "मेरे ऑर्डर" में हैं।',
  },
} as const;

export const LAWYER_PANEL_LINK = 'https://lawyer.naamsaathi.com';
export const PRIVACY_LINK = 'https://naamsaathi.com/my-orders/privacy';
export const RECONCILIATION_LINK = 'https://admin.naamsaathi.com/reconciliation/';
export const SYSTEM_LINK = 'https://admin.naamsaathi.com/system/';

/** Email-only updates about an account (lawyers' tasks and payouts; customers' privacy requests). */
export const ACCOUNT_UPDATES = {
  TASK_ASSIGNED: {
    link: LAWYER_PANEL_LINK,
    en: 'A new case has been given to you. Please accept or decline it in your panel.',
    hi: 'आपको एक नया केस दिया गया है। कृपया पैनल में स्वीकार या अस्वीकार करें।',
  },
  CASE_NEEDS_YOU: {
    link: LAWYER_PANEL_LINK,
    en: 'The customer has answered on one of your cases. Please open it in your panel.',
    hi: 'आपके एक केस पर ग्राहक ने जवाब दिया है। कृपया उसे पैनल में खोलें।',
  },
  TASK_CANCELLED: {
    link: LAWYER_PANEL_LINK,
    en: 'A case given to you has been taken back by the team. No further work is needed on it.',
    hi: 'आपको दिया गया एक केस टीम ने वापस ले लिया है। उस पर आगे काम की ज़रूरत नहीं है।',
  },
  PAYOUT_PAID: {
    link: LAWYER_PANEL_LINK,
    en: 'Your payout has been transferred. The bank reference is in your panel.',
    hi: 'आपका भुगतान भेज दिया गया है। बैंक रेफ़रेंस पैनल में है।',
  },
  PASSWORD_RESET: {
    link: LAWYER_PANEL_LINK,
    en: 'The NaamSaathi team has reset your password and signed you out. Log in with the temporary password the team gives you, then set your own. If you did not ask for this, contact the team.',
    hi: 'NaamSaathi टीम ने आपका पासवर्ड रीसेट किया है और आपको साइन आउट कर दिया है। टीम का दिया अस्थायी पासवर्ड से लॉग इन करें, फिर अपना पासवर्ड बनाएं। अगर आपने यह नहीं माँगा था, तो टीम से संपर्क करें।',
  },
  SYSTEM_ALERT: {
    link: SYSTEM_LINK,
    en: 'A system check needs attention.',
    hi: 'एक सिस्टम जांच पर ध्यान देने की ज़रूरत है।',
  },
  SYSTEM_RESOLVED: {
    link: SYSTEM_LINK,
    en: 'A system check is back to normal.',
    hi: 'एक सिस्टम जांच फिर से सामान्य है।',
  },
  RECONCILIATION_ISSUES: {
    link: RECONCILIATION_LINK,
    en: 'The daily payment check found something that does not match Razorpay. Please review it in the admin panel.',
    hi: 'रोज़ की पेमेंट जांच में Razorpay से कुछ मेल नहीं खाया। कृपया एडमिन पैनल में देखें।',
  },
  DATA_REQUEST_ANSWERED: {
    link: PRIVACY_LINK,
    en: 'We have answered your privacy request. Please see the answer in My orders → Privacy.',
    hi: 'हमने आपके प्राइवेसी अनुरोध का जवाब दे दिया है। जवाब "मेरे ऑर्डर → प्राइवेसी" में देखें।',
  },
} as const;
export type AccountUpdate = keyof typeof ACCOUNT_UPDATES;
export type OrderUpdate = keyof typeof ORDER_UPDATES;

export const ORDERS_LINK = 'https://naamsaathi.com/my-orders';

/** What sits in the queue: IDs and an encrypted payload only. */
export interface OrderUpdateJob {
  logId: string;
  payloadEnc: string;
}

export interface OrderUpdatePayload {
  channel: 'SMS' | 'WHATSAPP' | 'EMAIL';
  to: string;
  caseNo: string;
  update: OrderUpdate | AccountUpdate;
  language: 'EN' | 'HI';
  /** Email only: a GST document to attach, rendered when the email is sent. */
  attach?: AttachmentRef;
  /** Staff emails only (system alerts): a short technical note, never personal data. */
  detail?: string;
}

export interface AttachmentRef {
  kind: 'INVOICE' | 'CREDIT_NOTE';
  id: string;
}

const ATTACHED = {
  INVOICE: { en: 'Your GST invoice is attached to this email.', hi: 'आपका GST इनवॉइस इस ईमेल के साथ लगा है।' },
  CREDIT_NOTE: { en: 'The GST credit note for this refund is attached to this email.', hi: 'इस रिफ़ंड का GST क्रेडिट नोट इस ईमेल के साथ लगा है।' },
} as const;

const isAccountUpdate = (u: OrderUpdate | AccountUpdate): u is AccountUpdate => u in ACCOUNT_UPDATES;

export interface OrderUpdateDeps {
  decrypt: (payloadEnc: string) => OrderUpdatePayload;
  /** null when SMS updates (their DLT template) are not set up */
  sms: Pick<MobileSender, 'sendUpdate'> | null;
  whatsapp: Pick<MobileSender, 'sendUpdate'> | null;
  /** WhatsApp failed and SMS was used: a safe reason for the log */
  onFallback?: (reason: string) => void;
  email: EmailSender | null;
  /** Renders the attachment; null if the document no longer exists. */
  attachment: (ref: AttachmentRef) => Promise<{ fileName: string; pdf: Buffer } | null>;
  markSent: (logId: string, providerMsgId: string | null) => Promise<void>;
  markFailed: (logId: string, reason: string) => Promise<void>;
}

export function emailFor(p: Pick<OrderUpdatePayload, 'caseNo' | 'update' | 'language' | 'attach' | 'detail'>): { subject: string; text: string } {
  const account = isAccountUpdate(p.update);
  const m = account ? ACCOUNT_UPDATES[p.update as AccountUpdate] : ORDER_UPDATES[p.update as OrderUpdate];
  const link = account ? ACCOUNT_UPDATES[p.update as AccountUpdate].link : ORDERS_LINK;
  const note = p.attach ? ATTACHED[p.attach.kind] : null;
  const detail = p.detail ? `\n\n${p.detail.replace(/[\r\n]+/g, ' ').slice(0, 300)}` : '';
  const en = `${m.en}${note ? ` ${note.en}` : ''}${detail}\n\n${p.caseNo ? `Case: ${p.caseNo}\n` : ''}See details: ${link}`;
  const hi = `${m.hi}${note ? ` ${note.hi}` : ''}${detail}\n\n${p.caseNo ? `केस: ${p.caseNo}\n` : ''}पूरी जानकारी: ${link}`;
  const footer = '\n\n— NaamSaathi. Please do not reply to this email.';
  return {
    subject: `NaamSaathi${p.caseNo ? ` ${p.caseNo}` : ''}: ${m.en.split('.')[0]}${p.detail ? ` (${p.detail.split(':')[0]!.slice(0, 40)})` : ''}`,
    text: (p.language === 'HI' ? `${hi}\n\n---\n\n${en}` : `${en}\n\n---\n\n${hi}`) + footer,
  };
}

/** Sends one queued update. Throwing makes pg-boss retry with back-off. */
export async function deliverOrderUpdate(job: OrderUpdateJob, deps: OrderUpdateDeps): Promise<void> {
  const p = deps.decrypt(job.payloadEnc);
  try {
    let ref: string | null;
    if (p.channel !== 'EMAIL') {
      if (isAccountUpdate(p.update)) throw new Error('account updates go by email only');
      const update = ORDER_UPDATES[p.update].sms;
      ref = await whatsAppElseSms(p.channel === 'WHATSAPP' ? deps.whatsapp : null, deps.sms, (s) => s.sendUpdate(p.to, { caseNo: p.caseNo, update }), deps.onFallback);
    } else {
      if (!deps.email) throw new Error('email sender is not configured');
      const files: EmailAttachment[] = [];
      if (p.attach) {
        const doc = await deps.attachment(p.attach);
        if (doc) files.push({ fileName: doc.fileName, contentType: 'application/pdf', content: doc.pdf });
      }
      const { subject, text } = emailFor(files.length ? p : { ...p, attach: undefined });
      ref = await deps.email.sendText(p.to, subject, text, files);
    }
    await deps.markSent(job.logId, ref);
  } catch (e) {
    // only the error type and HTTP status: a provider's message can contain the address
    const status = (e as { status?: unknown; $metadata?: { httpStatusCode?: unknown } } | null)?.status ?? (e as { $metadata?: { httpStatusCode?: unknown } } | null)?.$metadata?.httpStatusCode;
    const reason = `${e instanceof Error ? e.name : 'Error'}${typeof status === 'number' ? ` (HTTP ${status})` : ''}`;
    await deps.markFailed(job.logId, reason.slice(0, 200));
    throw new Error(`Delivery failed: ${reason}`);
  }
}
