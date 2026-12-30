import { assignTaskSchema, containsContactDetails, createPayoutSchema, maskContactDetails, newLawyerSchema } from '@naamsaathi/shared';

describe('containsContactDetails (lawyer briefs)', () => {
  it.each([
    'Call 9876543210',
    'mobile: +91 98765 43210',
    'ph 0-98765-43210',
    '+91-9876543210 after 5 pm',
    'mail priya.sharma@gmail.com',
    'PRIYA@EXAMPLE.IN',
  ])('blocks %s', (text) => expect(containsContactDetails(text)).toBe(true));

  it.each([
    'Case NS-1001, due 26/12/2026',
    'Bar Council UP/1234/2012',
    'Stamp value Rs 100, PIN 226001',
    'Aadhaar ending 4321',
    'Amount 1234567890 (not a mobile: starts with 1)',
    'Use the approved affidavit text',
  ])('allows %s', (text) => expect(containsContactDetails(text)).toBe(false));
});

describe('lawyer and payout rules', () => {
  const lawyer = {
    email: 'a@b.in', name: 'A B', password: 'twelve chars!!', city: 'Pune', barCouncilNo: 'MH/1/2020',
    workTypes: ['DRAFT'], payoutPerTaskPaise: 1000,
  };

  it('notary work needs a notary number; work types are unique', () => {
    expect(newLawyerSchema.safeParse(lawyer).success).toBe(true);
    expect(newLawyerSchema.safeParse({ ...lawyer, workTypes: ['NOTARY'] }).success).toBe(false);
    expect(newLawyerSchema.safeParse({ ...lawyer, workTypes: ['NOTARY'], notaryRegNo: 'N-1' }).success).toBe(true);
    expect(newLawyerSchema.safeParse({ ...lawyer, workTypes: ['DRAFT', 'DRAFT'] }).success).toBe(false);
  });

  it('bank details: IFSC shape, account digits only', () => {
    const bank = { holder: 'A B', accountNumber: '123456789', ifsc: 'hdfc0001234' };
    expect(newLawyerSchema.parse({ ...lawyer, bank }).bank!.ifsc).toBe('HDFC0001234');
    expect(newLawyerSchema.safeParse({ ...lawyer, bank: { ...bank, ifsc: 'HDFC1001234' } }).success).toBe(false);
    expect(newLawyerSchema.safeParse({ ...lawyer, bank: { ...bank, accountNumber: '12-34' } }).success).toBe(false);
  });

  it('case notes, contact details and payout periods', () => {
    const t = { lawyerId: '0190a0a0-0000-7000-8000-000000000000', dueAt: '2027-01-02T10:00:00+05:30', costs: 'INCLUDED' };
    expect(assignTaskSchema.safeParse(t).success).toBe(true);
    expect(assignTaskSchema.safeParse({ ...t, note: 'Customer: 9876543210' }).success).toBe(false);
    expect(maskContactDetails('Call +91 98765 43210 or a.b@x.co.in, Aadhaar ends 4321, plot 12')).toBe('Call [hidden] or [hidden], Aadhaar ends 4321, plot 12');
    expect(createPayoutSchema.safeParse({ lawyerId: t.lawyerId, periodStart: '2027-01-01', periodEnd: '2027-01-15' }).success).toBe(true);
    expect(createPayoutSchema.safeParse({ lawyerId: t.lawyerId, periodStart: '2027-01-15', periodEnd: '2027-01-01' }).success).toBe(false);
  });
});
