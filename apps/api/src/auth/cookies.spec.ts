import { hintDomainFor } from './cookies.js';

describe('hint cookie domain', () => {
  it('is the website host in production, so the site can read a cookie set by api.<host>', () => {
    expect(hintDomainFor('https://naamsaathi.com')).toBe('naamsaathi.com');
  });
  it('is host-only on localhost and plain IPs (browsers refuse such a domain)', () => {
    expect(hintDomainFor('http://localhost:3000')).toBeUndefined();
    expect(hintDomainFor('http://127.0.0.1:3000')).toBeUndefined();
    expect(hintDomainFor('http://[::1]:3000')).toBeUndefined();
  });
});
