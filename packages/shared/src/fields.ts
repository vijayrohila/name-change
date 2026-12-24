import { z } from 'zod';

// ───────────── Field rules (shared by API and all frontends) ─────────────

/** Gazette accepts English letters and single spaces only. */
export const GAZETTE_NAME_RX = /^[A-Za-z]+( [A-Za-z]+)*$/;

/**
 * Indian mobile: 10 digits starting 6-9, optionally written with +91 / 91 / 0 and spaces or dashes.
 * Output is always the normalised form "+91XXXXXXXXXX".
 */
export const mobileSchema = z
  .string()
  .trim()
  .max(20)
  .transform((v) => v.replace(/[\s-]/g, ''))
  .transform((v) => v.replace(/^(\+91|91|0)(?=[6-9]\d{9}$)/, ''))
  .refine((v) => /^[6-9]\d{9}$/.test(v), { message: 'Enter a valid 10-digit Indian mobile number' })
  .transform((v) => `+91${v}`);

export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

export const otpCodeSchema = z.string().regex(/^\d{6}$/, 'Enter the 6-digit code');

/** Staff passwords: long, any characters (no composition rules; length matters most). */
export const passwordSchema = z.string().min(12, 'Use at least 12 characters').max(128);

export const uuidSchema = z.uuid();

/** Collapses runs of spaces, so "Priya   Sharma" and "Priya Sharma" are the same name. */
export const gazetteNameSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/\s+/g, ' '))
  .pipe(z.string().min(3).max(80).regex(GAZETTE_NAME_RX, 'Use English letters and spaces only'));

// ───────────── States and union territories (order.state_code) ─────────────

/** [code, English, Hindi]. Codes are not personal data; "NRI" = applicant lives outside India. */
export const INDIAN_STATES = [
  ['AN', 'Andaman and Nicobar Islands', 'अंडमान और निकोबार द्वीपसमूह'],
  ['AP', 'Andhra Pradesh', 'आंध्र प्रदेश'],
  ['AR', 'Arunachal Pradesh', 'अरुणाचल प्रदेश'],
  ['AS', 'Assam', 'असम'],
  ['BR', 'Bihar', 'बिहार'],
  ['CH', 'Chandigarh', 'चंडीगढ़'],
  ['CG', 'Chhattisgarh', 'छत्तीसगढ़'],
  ['DH', 'Dadra and Nagar Haveli and Daman and Diu', 'दादरा और नगर हवेली और दमन और दीव'],
  ['DL', 'Delhi', 'दिल्ली'],
  ['GA', 'Goa', 'गोवा'],
  ['GJ', 'Gujarat', 'गुजरात'],
  ['HR', 'Haryana', 'हरियाणा'],
  ['HP', 'Himachal Pradesh', 'हिमाचल प्रदेश'],
  ['JK', 'Jammu and Kashmir', 'जम्मू और कश्मीर'],
  ['JH', 'Jharkhand', 'झारखंड'],
  ['KA', 'Karnataka', 'कर्नाटक'],
  ['KL', 'Kerala', 'केरल'],
  ['LA', 'Ladakh', 'लद्दाख'],
  ['LD', 'Lakshadweep', 'लक्षद्वीप'],
  ['MP', 'Madhya Pradesh', 'मध्य प्रदेश'],
  ['MH', 'Maharashtra', 'महाराष्ट्र'],
  ['MN', 'Manipur', 'मणिपुर'],
  ['ML', 'Meghalaya', 'मेघालय'],
  ['MZ', 'Mizoram', 'मिज़ोरम'],
  ['NL', 'Nagaland', 'नागालैंड'],
  ['OD', 'Odisha', 'ओडिशा'],
  ['PY', 'Puducherry', 'पुडुचेरी'],
  ['PB', 'Punjab', 'पंजाब'],
  ['RJ', 'Rajasthan', 'राजस्थान'],
  ['SK', 'Sikkim', 'सिक्किम'],
  ['TN', 'Tamil Nadu', 'तमिलनाडु'],
  ['TG', 'Telangana', 'तेलंगाना'],
  ['TR', 'Tripura', 'त्रिपुरा'],
  ['UP', 'Uttar Pradesh', 'उत्तर प्रदेश'],
  ['UK', 'Uttarakhand', 'उत्तराखंड'],
  ['WB', 'West Bengal', 'पश्चिम बंगाल'],
  ['NRI', 'Outside India (NRI)', 'भारत से बाहर (NRI)'],
] as const;

export type StateCode = (typeof INDIAN_STATES)[number][0];
const STATE_CODES = INDIAN_STATES.map((s) => s[0]) as [StateCode, ...StateCode[]];
export const stateCodeSchema = z.enum(STATE_CODES);

/** Indian PIN code: 6 digits, not starting with 0. */
export const pincodeSchema = z.string().trim().regex(/^[1-9]\d{5}$/, 'Enter a valid 6-digit PIN code');
