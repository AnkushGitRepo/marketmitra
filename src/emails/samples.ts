import type { TemplateName } from './render';
import {
  buildAlertEmail,
  buildNoticeEmail,
  buildDigestEmail,
  buildMitraSummaryEmail,
  buildMorningBriefEmail,
  buildPasswordResetEmail,
  buildPromoEmail,
  buildVerifyEmail,
  buildWelcomeEmail,
  buildWhatsNewEmail,
  type RenderedEmail,
} from './emails';

// Clearly-labelled sample data for the admin gallery and the tests. Nothing here is real market data.

export interface SampleEmail {
  readonly id: string;
  /** The template this sample renders, so the registry test can check every one has a sample. */
  readonly template: TemplateName;
  readonly label: string;
  readonly group: 'Onboarding' | 'Alerts' | 'Updates' | 'Account';
  readonly note: string;
  readonly build: (appUrl: string, opts?: { strict?: boolean }) => RenderedEmail;
}

const gain = (value: string, change: string) => ({ value, change, dir: 'gain' as const });

const alertBase = {
  stockName: 'Sample Industries Ltd',
  ticker: 'SAMPLE',
  exchange: 'NSE' as const,
  triggeredAt: '2:41 PM IST',
  priceLabel: 'at 2:41 PM',
  changePeriod: 'today',
  holdingImpact: '₹3,104',
  alertUrl: '/alerts',
  manageAlertUrl: '/alerts',
};

export const SAMPLE_EMAILS: readonly SampleEmail[] = [
  {
    id: 'welcome',
    template: 'welcome',
    label: 'Welcome',
    group: 'Onboarding',
    note: 'Sent once to each new hosted user.',
    build: (appUrl, opts) => buildWelcomeEmail({ appUrl, firstName: 'Priya' }, opts),
  },
  {
    id: 'alert-stoploss',
    template: 'alert',
    label: 'Alert: stop-loss',
    group: 'Alerts',
    note: 'Tone: loss.',
    build: (appUrl, opts) =>
      buildAlertEmail(
        {
          appUrl,
          ...alertBase,
          alertUrl: `${appUrl}/alerts`,
          manageAlertUrl: `${appUrl}/alerts`,
          type: 'STOP-LOSS',
          direction: 'down',
          summary: 'Sample Industries fell to your stop-loss level during today’s session.',
          currentPrice: '₹1,248.60',
          changePct: '6.2%',
          triggerLabel: 'Stop-loss level',
          triggerLevel: '₹1,250.00',
          holdingDetail: 'lower today, on 40 shares',
        },
        opts
      ),
  },
  {
    id: 'alert-drawdown',
    template: 'alert',
    label: 'Alert: drawdown',
    group: 'Alerts',
    note: 'Tone: warn.',
    build: (appUrl, opts) =>
      buildAlertEmail(
        {
          appUrl,
          ...alertBase,
          alertUrl: `${appUrl}/alerts`,
          manageAlertUrl: `${appUrl}/alerts`,
          type: 'DRAWDOWN',
          direction: 'down',
          summary: 'Sample Industries is down 12% over the last 20 sessions, past your drawdown limit.',
          currentPrice: '₹1,104.20',
          changePct: '12%',
          changePeriod: 'over 20 sessions',
          triggerLabel: 'Drawdown limit',
          triggerLevel: '10%',
          holdingDetail: 'lower over 20 sessions, on 40 shares',
        },
        opts
      ),
  },
  {
    id: 'alert-target',
    template: 'alert',
    label: 'Alert: price target',
    group: 'Alerts',
    note: 'Tone: gain.',
    build: (appUrl, opts) =>
      buildAlertEmail(
        {
          appUrl,
          ...alertBase,
          alertUrl: `${appUrl}/alerts`,
          manageAlertUrl: `${appUrl}/alerts`,
          type: 'PRICE TARGET',
          direction: 'up',
          summary: 'Sample Industries rose to your price target.',
          currentPrice: '₹1,512.00',
          changePct: '3.1%',
          triggerLabel: 'Price target',
          triggerLevel: '₹1,500.00',
          holdingDetail: 'higher today, on 40 shares',
        },
        opts
      ),
  },
  {
    id: 'notice-ipo',
    template: 'notice',
    label: 'Notice: IPO',
    group: 'Alerts',
    note: 'Every notification that is not a stock alert: IPO, NAV, valuation, portfolio, guardrail, advisor and system notices.',
    build: (appUrl, opts) =>
      buildNoticeEmail(
        {
          appUrl,
          kind: 'ipo',
          title: 'Sample Foods IPO opens today',
          body: 'Price band ₹72–76 a share. Sample text only.\nLot size 195 shares; the issue closes on Friday.',
          url: `${appUrl}/ipos`,
          manageUrl: `${appUrl}/alerts`,
          sentAt: '9:15 AM IST',
        },
        opts
      ),
  },
  {
    id: 'notice-system',
    template: 'notice',
    label: 'Notice: system',
    group: 'Alerts',
    note: 'Guardrail and system notices use the same layout with a warm tone.',
    build: (appUrl, opts) =>
      buildNoticeEmail(
        {
          appUrl,
          kind: 'system',
          title: 'Guardrails added stop-losses to 2 holdings',
          body: 'Sample text only. Review them on the Alerts page.',
          url: `${appUrl}/alerts`,
          manageUrl: `${appUrl}/settings#notifications`,
          sentAt: '2:41 PM IST',
        },
        opts
      ),
  },
  {
    id: 'digest',
    template: 'digest',
    label: 'Market digest',
    group: 'Updates',
    note: 'Weekdays at 08:00 IST, to users who opted in. Sample data only.',
    build: (appUrl, opts) =>
      buildDigestEmail(
        {
          appUrl,
          period: 'Daily',
          dateLabel: 'Tue, 10 Nov',
          firstName: 'Priya',
          nifty50: gain('25,044.65', 'up 0.06%'),
          sensex: gain('81,106.65', 'up 0.10%'),
          niftybank: gain('59,741.25', 'up 1.11%'),
          vix: { value: '17.42', change: 'down 0.29%', dir: 'neutral' },
          mitraSummary: 'Sample summary: banks led the session while IT lagged. Sample text only.',
          gainers: [
            { ticker: 'ALPHA', name: 'Alpha Ltd', price: '₹812.40', changeText: 'up 4.2%' },
            { ticker: 'BETA', name: 'Beta Ltd', price: '₹1,320.00', changeText: 'up 3.1%' },
            { ticker: 'GAMMA', name: 'Gamma Ltd', price: '₹455.10', changeText: 'up 2.4%' },
          ],
          losers: [
            { ticker: 'DELTA', name: 'Delta Ltd', price: '₹210.30', changeText: 'down 3.8%' },
            { ticker: 'EPSILON', name: 'Epsilon Ltd', price: '₹98.75', changeText: 'down 2.9%' },
            { ticker: 'ZETA', name: 'Zeta Ltd', price: '₹1,045.00', changeText: 'down 2.2%' },
          ],
          ipos: [{ name: 'Sample Holdings', dates: '12–14 Nov', priceBand: '₹180–190', ipoType: 'Mainboard' }],
          dataAsOf: '3:30 PM IST',
        },
        opts
      ),
  },
  {
    id: 'mitra-summary',
    template: 'mitra-summary',
    label: 'Mitra activity summary',
    group: 'Updates',
    note: 'Mondays at 08:30 IST, to users who opted in and had activity that week.',
    build: (appUrl, opts) =>
      buildMitraSummaryEmail(
        {
          appUrl,
          periodLabel: '3–9 Nov',
          firstName: 'Priya',
          questionsCount: 12,
          alertsTriggered: 3,
          holdingsCount: 13,
          watchlistCount: 6,
          questions: [
            { text: 'How is my portfolio doing today?', askedAt: 'Mon', url: `${appUrl}/mitra` },
            { text: 'Compare two banks on margins', askedAt: 'Wed', url: `${appUrl}/mitra` },
            { text: 'What should I check before an IPO?', askedAt: 'Fri', url: `${appUrl}/mitra` },
          ],
        },
        opts
      ),
  },
  {
    id: 'morning-brief',
    template: 'morning-brief',
    label: 'Morning brief',
    group: 'Updates',
    note: 'Sent at 08:30 AM IST when an analyst logged something material. Sample names and figures only.',
    build: (appUrl, opts) =>
      buildMorningBriefEmail(
        {
          appUrl,
          dateLabel: '21 Dec 2026',
          summary: '2 of your 14 analysts need attention today. Start with SAMPLEBANK (10.1% of your portfolio): dropped 4.5% to ₹142. 1 has a positive development. 11 logged nothing material.',
          attention: [
            { symbol: 'SAMPLEBANK', kind: 'Price move', headline: 'Dropped 4.5% to ₹142', narrative: 'Sample text: closed at ₹142 from ₹148.7 the day before, on twice the usual volume. Sample text only.', weight: '10.1%', position: 'average cost ₹120.50, 17.8% above', question: 'Was the move driven by news about the company, or by the market as a whole?', sourceUrl: 'https://example.com/sample-news' },
            { symbol: 'SAMPLECEMENT', kind: '52-week range', headline: 'Touches near its 52-week low', narrative: 'Sample text: ₹1,054.8 against a 52-week low of ₹1,048.5.', weight: '1.9%', question: 'Is the move at the 52-week range backed by results or news, or by price alone?' },
          ],
          catalysts: [{ symbol: 'SAMPLETECH', kind: 'Filing', headline: 'New contract wins in India and Ghana', narrative: 'Sample text: a ₹17.46 Cr order and a $2.3 million contract.', weight: '4.1%' }],
          quiet: ['ALPHA', 'BETA', 'GAMMA', 'DELTA'],
        },
        opts
      ),
  },
  {
    id: 'whats-new',
    template: 'whats-new',
    label: 'What’s new',
    group: 'Updates',
    note: 'Product update. Sent once per release to users who opted in (daily cron, while the release is under two weeks old).',
    build: (appUrl, opts) =>
      buildWhatsNewEmail(
        {
          appUrl,
          month: 'November 2026',
          title: 'Sample update headline',
          heroImage: 'hero-whatsnew.png',
          heroImageAlt: 'Illustration of the new features',
          featureTitle: 'Sample headline feature',
          featureBody: 'One or two sentences about the headline feature. Sample text only.',
          featureUrl: `${appUrl}/mitra`,
          items: [
            { title: 'Smaller update one', body: 'A short description. Sample text.' },
            { title: 'Smaller update two', body: 'Another short description. Sample text.' },
          ],
          changelogUrl: `${appUrl}/changelog`,
        },
        opts
      ),
  },
  {
    id: 'promo',
    template: 'promo',
    label: 'Promotional / announcement',
    group: 'Updates',
    note: 'Announcements. Sent by an admin to users who opted in, once per campaign. Needs EMAIL_CONTACT_LINE.',
    build: (appUrl, opts) =>
      buildPromoEmail(
        {
          appUrl,
          eyebrow: 'Open source',
          headline: 'Sample announcement headline',
          body: 'One or two sentences with the message. Sample text only.',
          ctaLabel: 'Star us on GitHub',
          ctaUrl: 'https://github.com/AnkushGitRepo/marketmitra',
          note: 'Free and open source.',
          preheader: 'A short inbox preview line.',
          heroImageAlt: 'Open source illustration',
        },
        opts
      ),
  },
  {
    id: 'verify-email',
    template: 'verify-email',
    label: 'Verify email',
    group: 'Account',
    note: 'Clerk sends this today; using this design needs Clerk custom emails.',
    build: (appUrl, opts) => buildVerifyEmail({ appUrl, email: 'priya@example.com', expiryMinutes: 15, verifyUrl: `${appUrl}/sign-in` }, opts),
  },
  {
    id: 'password-reset',
    template: 'password-reset',
    label: 'Password reset',
    group: 'Account',
    note: 'Clerk sends this today; using this design needs Clerk custom emails.',
    build: (appUrl, opts) => buildPasswordResetEmail({ appUrl, email: 'priya@example.com', expiryMinutes: 15, resetUrl: `${appUrl}/sign-in` }, opts),
  },
];
