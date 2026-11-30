// Third-party brand scan (contest rule: no third-party logos or brand names).
// Scans recipes/, apps/demo-apps/, apps/*/src, packages/*/src, tests/ and docs/. Exit 1 with file:line.
// The contest platform (Google, Firebase, Chrome, Chromium, Gemini, Gemma) is never on the list.
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { listRepoFiles, readText } from './check-secrets';

export interface BrandHit {
  file: string;
  line: number;
  brand: string;
}

// Matched case-insensitively on word boundaries.
const BRANDS = [
  // big tech, AI and software
  'Microsoft', 'Amazon', 'Samsung', 'Adobe', 'Salesforce', 'Nvidia', 'OpenAI', 'ChatGPT', 'Anthropic', 'Claude',
  'Copilot', 'Bing', 'Firefox', 'Safari', 'DuckDuckGo', 'Dropbox', 'Atlassian', 'Jira', 'Trello', 'Asana', 'Figma',
  'Canva', 'Zendesk', 'HubSpot', 'GitHub', 'GitLab', 'Netflix', 'Spotify', 'Twitch', 'YouTube', 'Uber', 'Lyft',
  'Airbnb', 'Expedia', 'Booking.com', 'DoorDash', 'Instacart', 'Swiggy', 'Zomato', 'Starbucks', "McDonald's",
  'Nike', 'Adidas', 'Coca-Cola', 'Pepsi',
  // shops
  'eBay', 'Walmart', 'Costco', 'Shopify', 'Etsy', 'Alibaba', 'AliExpress', 'Temu', 'Shein', 'Flipkart', 'Myntra',
  'IKEA', 'Best Buy', 'Tesco', 'Kroger', 'Carrefour', 'Zalando', 'Rakuten', 'Mercado Libre',
  // payments and banks
  'Stripe', 'PayPal', 'Venmo', 'Zelle', 'Visa', 'Mastercard', 'American Express', 'Amex', 'Klarna', 'Revolut',
  'Paytm', 'PhonePe', 'Razorpay', 'Google Pay', 'Apple Pay', 'Coinbase', 'Binance', 'HDFC', 'ICICI', 'JPMorgan',
  // mail and messaging
  'Gmail', 'Hotmail', 'Yahoo', 'iCloud', 'ProtonMail', 'Zoho', 'Mailchimp', 'SendGrid', 'WhatsApp', 'Telegram',
  'WeChat', 'Signal Messenger',
  // social networks
  'Facebook', 'Instagram', 'Twitter', 'TikTok', 'LinkedIn', 'Snapchat', 'Pinterest', 'Reddit', 'Quora', 'Tumblr',
  'Weibo',
];

// Brands that are also everyday words: matched only in this exact capitalization.
const CASE_SENSITIVE_BRANDS = ['Apple', 'Outlook', 'Zoom', 'Slack', 'Notion', 'Discord'];

// Tooling and contest-platform names that docs may mention (repo host, video host, coding-assistant disclosure).
const DOCS_ONLY = ['GitHub', 'YouTube', 'Claude', 'Anthropic'];

// Phrases that contain a brand word but describe hardware, not a brand use (eval machine field).
const ALLOWED_PHRASES = [/\bApple M\d\b/g];

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function wordRe(term: string, flags: string): RegExp {
  return new RegExp(`(?<![A-Za-z0-9])${escape(term)}(?![A-Za-z0-9])`, flags);
}

const MATCHERS = [
  ...BRANDS.map((b) => ({ brand: b, re: wordRe(b, 'i') })),
  ...CASE_SENSITIVE_BRANDS.map((b) => ({ brand: b, re: wordRe(b, '') })),
];

export function inScope(file: string): boolean {
  return (
    /^(recipes|apps\/demo-apps|tests|docs)\//.test(file) || /^(apps|packages)\/[^/]+\/src\//.test(file)
  );
}

export function scanText(file: string, text: string): BrandHit[] {
  const allowed = file.startsWith('docs/') ? new Set(DOCS_ONLY) : new Set<string>();
  const hits: BrandHit[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = ALLOWED_PHRASES.reduce((l, re) => l.replace(re, ''), raw);
    for (const { brand, re } of MATCHERS) {
      if (!allowed.has(brand) && re.test(line)) hits.push({ file, line: i + 1, brand });
    }
  });
  return hits;
}

function main(): void {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const files = listRepoFiles(root).filter(inScope);
  const hits: BrandHit[] = [];
  for (const file of files) {
    const text = readText(join(root, file));
    if (text !== null) hits.push(...scanText(file, text));
  }
  if (hits.length === 0) {
    console.log(`check-brands: ${files.length} files scanned, no third-party brand names found.`);
    return;
  }
  for (const h of hits) console.error(`${h.file}:${h.line}  ${h.brand}`);
  console.error(`check-brands: ${hits.length} finding(s). Use invented names (see apps/demo-apps).`);
  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
