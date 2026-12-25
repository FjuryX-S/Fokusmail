/**
 * Lokale Phishing-, Link- und Anhang-Risikoanalyse (ohne externe Datenübertragung).
 *
 * Erkennt Abweichungen zwischen sichtbarem Linktext und Ziel-Domain, IP-URLs, unverschlüsselte
 * `http:`-Links, riskante Dateitypen und Tracking-Bildhinweise für die Leseansicht.
 */
import {Attachment, MailMessage} from '../types/mail';

export interface LocalAnalysis {
  summary: string[];
  tasks: string[];
  deadlines: string[];
  replySuggestions: string[];
  needsReply: boolean;
  isNewsletter: boolean;
}

export type RiskLevel = 'safe' | 'caution' | 'danger';

export interface LinkSafetyReport {
  rawUrl: string;
  normalizedUrl: string | null;
  visibleText: string;
  hostname: string;
  registrableDomain: string;
  protocol: string;
  risk: RiskLevel;
  reasons: string[];
  isMismatch: boolean;
  isPunycode: boolean;
  isShortener: boolean;
  isInsecureHttp: boolean;
  isBlockedScheme: boolean;
  isIpAddress: boolean;
  hasUserInfo: boolean;
}

export interface PhishingCheckResult {
  level: RiskLevel;
  score: number;
  reasons: string[];
  links: LinkSafetyReport[];
  dangerousLinkCount: number;
  cautionLinkCount: number;
  hasHiddenForm: boolean;
}

const RISKY_EXTENSIONS = [
  '.exe', '.bat', '.cmd', '.scr', '.pif', '.msi', '.js', '.jse',
  '.vbs', '.vbe', '.ps1', '.hta', '.jar', '.iso', '.img', '.html', '.htm', '.svg',
];

const PHISHING_URGENCY =
  /\b(konto.{0,24}(gesperrt|deaktiviert|eingeschränkt|verifizieren|bestätigen)|sofort\s+handeln|letzte\s+warnung|dringende\s+aktion|passwort.{0,20}(abläuft|zurücksetzen|bestätigen)|kreditkarte.{0,24}(bestätigen|aktualisieren)|tan.{0,20}(eingeben|bestätigen)|sicherheitsupdate\s+erforderlich|gewinnspiel|erbschaft|überweisen\s+sie\s+sofort|bitte\s+klicken\s+sie\s+hier|verify\s+your\s+account|account\s+suspended|urgent\s+action\s+required)\b/i;

const IMPERSONATED_BRANDS: Array<{pattern: RegExp; label: string; domains: string[]}> = [
  {pattern: /\bpaypal\b/i, label: 'PayPal', domains: ['paypal.com', 'paypal.de']},
  {pattern: /\bsparkasse\b/i, label: 'Sparkasse', domains: ['sparkasse.de', 's-push.de']},
  {pattern: /\bvolksbank|vr-?bank\b/i, label: 'Volksbank / VR-Bank', domains: ['vr.de', 'volksbank.de']},
  {pattern: /\bpostbank\b/i, label: 'Postbank', domains: ['postbank.de']},
  {pattern: /\bdkb\b/i, label: 'DKB', domains: ['dkb.de']},
  {pattern: /\bcommerzbank\b/i, label: 'Commerzbank', domains: ['commerzbank.de']},
  {pattern: /\bdeutsche\s*bank\b/i, label: 'Deutsche Bank', domains: ['db.com', 'deutsche-bank.de']},
  {pattern: /\bn26\b/i, label: 'N26', domains: ['n26.com']},
  {pattern: /\bklarna\b/i, label: 'Klarna', domains: ['klarna.com', 'klarna.de']},
  {pattern: /\bdhl\b/i, label: 'DHL', domains: ['dhl.de', 'dhl.com', 'deutschepost.de']},
  {pattern: /\bdpd\b/i, label: 'DPD', domains: ['dpd.de', 'dpd.com']},
  {pattern: /\bhermes\b/i, label: 'Hermes', domains: ['myhermes.de', 'hermesworld.com']},
  {pattern: /\bgls\b/i, label: 'GLS', domains: ['gls-group.com', 'gls-pakete.de']},
  {pattern: /\bamazon\b/i, label: 'Amazon', domains: ['amazon.de', 'amazon.com', 'amazon.eu']},
  {pattern: /\bebay|kleinanzeigen\b/i, label: 'eBay / Kleinanzeigen', domains: ['ebay.de', 'ebay.com', 'kleinanzeigen.de']},
  {pattern: /\bapple|icloud\b/i, label: 'Apple', domains: ['apple.com', 'icloud.com']},
  {pattern: /\bmicrosoft|outlook|office\s*365\b/i, label: 'Microsoft', domains: ['microsoft.com', 'outlook.com', 'live.com', 'office.com']},
  {pattern: /\bgoogle|gmail\b/i, label: 'Google', domains: ['google.com', 'google.de', 'gmail.com']},
  {pattern: /\btelekom|t-online\b/i, label: 'Telekom', domains: ['telekom.de', 't-online.de']},
  {pattern: /\bvodafone\b/i, label: 'Vodafone', domains: ['vodafone.de']},
  {pattern: /\bnetflix\b/i, label: 'Netflix', domains: ['netflix.com']},
  {pattern: /\bfinanzamt|elster\b/i, label: 'Finanzamt / ELSTER', domains: ['elster.de', 'bund.de']},
  {pattern: /\bposteo\b/i, label: 'Posteo', domains: ['posteo.de']},
  {pattern: /\bgmx\b/i, label: 'GMX', domains: ['gmx.net', 'gmx.de']},
  {pattern: /\bweb\.de\b/i, label: 'WEB.DE', domains: ['web.de']},
];

const SUSPICIOUS_TLDS =
  /\.(xyz|top|click|zip|mov|tk|ml|ga|cf|gq|ru|cn|icu|buzz|rest|work|support|cfd|sbs|cam)$/i;

const LINK_SHORTENERS = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'cutt.ly', 'rb.gy', 'is.gd',
  'ow.ly', 'rebrand.ly', 'shorturl.at', 's.id', 'lnkd.in', 'tiny.cc',
  'buff.ly', 'goo.gl', 'short.io', 'clck.ru',
]);

const URL_IN_TEXT = /https?:\/\/[^\s)>"'\]<]+/gi;
const DOMAIN_LIKE_TEXT = /\b([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)\b/i;
const MULTI_PART_TLDS = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'co.de', 'com.au', 'co.jp', 'co.nz', 'com.br', 'gv.at', 'co.at',
]);

export function getRegistrableDomain(hostname: string): string {
  const clean = hostname.toLowerCase().replace(/\.+$/, '');
  if (!clean) return '';
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(clean) || clean.includes(':')) return clean;
  const parts = clean.split('.');
  if (parts.length <= 2) return clean;
  const lastTwo = parts.slice(-2).join('.');
  if (MULTI_PART_TLDS.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return lastTwo;
}

export function isRiskyAttachment(att: Attachment): {risky: boolean; reason?: string} {
  const lower = att.name.toLowerCase();
  const matched = RISKY_EXTENSIONS.find((ext) => lower.endsWith(ext));
  if (matched) {
    return {
      risky: true,
      reason: `Potenziell gefährlicher Dateityp (${matched}) – vor dem Öffnen sorgfältig prüfen.`,
    };
  }
  if (/\.zip$|\.rar$|\.7z$/i.test(lower)) {
    return {
      risky: true,
      reason: 'Archiv-Datei – Inhalt könnte ausführbare Dateien verbergen.',
    };
  }
  return {risky: false};
}

/**
 * Inspects a single URL (and optional visible anchor text) strictly locally for phishing traits.
 */
export function inspectLinkSafety(rawUrl: string, visibleText = ''): LinkSafetyReport {
  const trimmed = (rawUrl || '').trim();
  const reasons: string[] = [];
  let score = 0;

  // Block dangerous active/executable URI schemes immediately
  const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(trimmed);
  const rawScheme = schemeMatch ? schemeMatch[1].toLowerCase() : '';
  if (
    rawScheme === 'javascript' ||
    rawScheme === 'vbscript' ||
    rawScheme === 'data' ||
    rawScheme === 'file' ||
    rawScheme === 'blob'
  ) {
    return {
      rawUrl: trimmed,
      normalizedUrl: null,
      visibleText: visibleText.trim() || trimmed,
      hostname: '',
      registrableDomain: '',
      protocol: `${rawScheme}:`,
      risk: 'danger',
      reasons: [`Gefährliches Link-Schema (${rawScheme}:) blockiert`],
      isMismatch: false,
      isPunycode: false,
      isShortener: false,
      isInsecureHttp: false,
      isBlockedScheme: true,
      isIpAddress: false,
      hasUserInfo: false,
    };
  }

  // Safe mailto / tel links pass without phishing noise
  if (rawScheme === 'mailto' || rawScheme === 'tel') {
    const cleanSchemeUrl = trimmed.replace(/[\r\n\0]+/g, '');
    return {
      rawUrl: trimmed,
      normalizedUrl: cleanSchemeUrl,
      visibleText: visibleText.trim() || cleanSchemeUrl,
      hostname: '',
      registrableDomain: '',
      protocol: `${rawScheme}:`,
      risk: 'safe',
      reasons: [],
      isMismatch: false,
      isPunycode: false,
      isShortener: false,
      isInsecureHttp: false,
      isBlockedScheme: false,
      isIpAddress: false,
      hasUserInfo: false,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      rawUrl: trimmed,
      normalizedUrl: null,
      visibleText: visibleText.trim() || trimmed,
      hostname: '',
      registrableDomain: '',
      protocol: '',
      risk: 'caution',
      reasons: ['Ungültiges oder fehlerhaftes Link-Format'],
      isMismatch: false,
      isPunycode: false,
      isShortener: false,
      isInsecureHttp: false,
      isBlockedScheme: true,
      isIpAddress: false,
      hasUserInfo: false,
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      rawUrl: trimmed,
      normalizedUrl: null,
      visibleText: visibleText.trim() || trimmed,
      hostname: parsed.hostname,
      registrableDomain: getRegistrableDomain(parsed.hostname),
      protocol: parsed.protocol,
      risk: 'danger',
      reasons: [`Nicht erlaubtes Protokoll (${parsed.protocol}) blockiert`],
      isMismatch: false,
      isPunycode: false,
      isShortener: false,
      isInsecureHttp: false,
      isBlockedScheme: true,
      isIpAddress: false,
      hasUserInfo: false,
    };
  }

  const host = parsed.hostname.toLowerCase();
  const regDomain = getRegistrableDomain(host);
  const isInsecureHttp = parsed.protocol === 'http:';
  const isIpAddress =
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) ||
    (host.startsWith('[') && host.endsWith(']'));
  const isPunycode =
    host.includes('xn--') || /[^\x00-\x7f]/.test(host);
  const isShortener = LINK_SHORTENERS.has(host) || LINK_SHORTENERS.has(regDomain);
  const hasUserInfo = Boolean(parsed.username || parsed.password);
  let isMismatch = false;

  if (hasUserInfo) {
    score += 65;
    reasons.push('Versteckte Täuschung mit „@“ in der URL erkannt');
  }

  if (isIpAddress) {
    score += 55;
    reasons.push('Link führt direkt zu einer IP-Adresse statt zu einer Domain');
  }

  if (isPunycode) {
    score += 55;
    reasons.push('Sonderzeichen-/Punycode-Domain (mögliche Verwechslungsattacke)');
  }

  if (SUSPICIOUS_TLDS.test(regDomain)) {
    score += 30;
    reasons.push(`Ungewöhnliche Ziel-Endung (.${regDomain.split('.').pop()})`);
  }

  if (isShortener) {
    score += 25;
    reasons.push(`Kurzlink (${regDomain}) verbirgt das echte Ziel`);
  }

  if (isInsecureHttp) {
    score += 20;
    reasons.push('Unverschlüsselte http://-Verbindung');
  }

  // Excessively deep subdomain spoofing (e.g. paypal.de.login.secure.evil.xyz)
  const labelCount = host.split('.').length;
  if (!isIpAddress && labelCount >= 5) {
    score += 25;
    reasons.push('Ungewöhnlich viele Subdomains in der Zieladresse');
  }

  // Detect brand impersonation inside a foreign domain path/subdomain
  for (const brand of IMPERSONATED_BRANDS) {
    const trusted = brand.domains.some(
      (d) => regDomain === d || host === d || host.endsWith(`.${d}`)
    );
    if (!trusted) {
      const inSubdomain = host.replace(regDomain, '');
      if (brand.pattern.test(inSubdomain)) {
        score += 55;
        reasons.push(`URL tarnt sich als ${brand.label}, gehört aber zu „${regDomain}“`);
        break;
      }
    }
  }

  // Visible text vs actual destination mismatch (e.g. text says "https://sparkasse.de" -> evil.xyz)
  const cleanVisible = visibleText.replace(/\s+/g, ' ').trim();
  if (cleanVisible) {
    let visibleDomain = '';
    const explicitUrl = /https?:\/\/([^\s/]+)/i.exec(cleanVisible);
    if (explicitUrl) {
      const authority = explicitUrl[1];
      const hostPart = authority.includes('@') ? authority.slice(authority.lastIndexOf('@') + 1) : authority;
      visibleDomain = getRegistrableDomain(hostPart.replace(/:\d+$/, ''));
    } else if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(cleanVisible)) {
      const m = DOMAIN_LIKE_TEXT.exec(cleanVisible);
      if (m) visibleDomain = getRegistrableDomain(m[1]);
    }
    if (
      visibleDomain &&
      visibleDomain.includes('.') &&
      regDomain &&
      visibleDomain !== regDomain &&
      !LINK_SHORTENERS.has(visibleDomain)
    ) {
      isMismatch = true;
      score += 65;
      reasons.push(`Linktext nennt „${visibleDomain}“, führt aber zu „${regDomain}“`);
    }
  }

  const risk: RiskLevel = score >= 50 ? 'danger' : score >= 20 ? 'caution' : 'safe';

  return {
    rawUrl: trimmed,
    normalizedUrl: parsed.href,
    visibleText: cleanVisible || host || trimmed,
    hostname: host,
    registrableDomain: regDomain,
    protocol: parsed.protocol,
    risk,
    reasons,
    isMismatch,
    isPunycode,
    isShortener,
    isInsecureHttp,
    isBlockedScheme: false,
    isIpAddress,
    hasUserInfo,
  };
}

/**
 * Extracts and analyzes all unique links from both HTML anchor tags and plain text body.
 */
export function extractAndAnalyzeLinks(msg: MailMessage): LinkSafetyReport[] {
  const reports: LinkSafetyReport[] = [];
  const seen = new Set<string>();

  const pushUnique = (rawUrl: string, visibleText = '') => {
    const key = `${rawUrl.trim()}|${visibleText.trim().slice(0, 60)}`;
    if (!rawUrl.trim() || seen.has(key)) return;
    seen.add(key);
    const report = inspectLinkSafety(rawUrl, visibleText);
    if (report.protocol === 'mailto:' || report.protocol === 'tel:') return;
    reports.push(report);
  };

  if (msg.bodyHtml && typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(msg.bodyHtml, 'text/html');
      const anchors = doc.querySelectorAll('a[href]');
      for (const a of anchors) {
        const href = a.getAttribute('href') || '';
        const text = (a.textContent || '').trim();
        pushUnique(href, text);
        if (reports.length >= 40) break;
      }
    } catch {
      /* ignore malformed HTML */
    }
  }

  const plainUrls = (msg.body || '').match(URL_IN_TEXT) || [];
  for (const raw of plainUrls) {
    const cleaned = raw.replace(/[.,;:!?)]+$/, '');
    const alreadyCovered = reports.some(
      (r) => r.rawUrl === cleaned || r.normalizedUrl === cleaned
    );
    if (!alreadyCovered) {
      pushUnique(cleaned, cleaned);
    }
    if (reports.length >= 40) break;
  }

  // Sort highest risk first so dangerous links appear immediately at the top
  const rank: Record<RiskLevel, number> = {danger: 0, caution: 1, safe: 2};
  return reports.sort((a, b) => rank[a.risk] - rank[b.risk]);
}

const quickPhishingCache = new WeakMap<MailMessage, RiskLevel>();
const fullPhishingCache = new WeakMap<MailMessage, PhishingCheckResult>();

/**
 * Ultra-fast list-row phishing check (zero DOMParser, zero HTML parsing, WeakMap-cached).
 * Full anchor/HTML inspection runs exclusively in ReadingPane via detectPhishingSignals().
 */
export function detectQuickPhishingLevel(msg: MailMessage): RiskLevel {
  const cached = quickPhishingCache.get(msg);
  if (cached) return cached;

  let score = 0;
  const senderLower = (msg.fromEmail || '').toLowerCase();
  const domain = senderLower.split('@')[1] || '';
  const text = `${msg.subject}\n${msg.preview || ''}`;

  if (domain && SUSPICIOUS_TLDS.test(domain)) score += 35;
  if (domain && domain.includes('xn--')) score += 55;
  if (PHISHING_URGENCY.test(text)) score += 35;

  if (domain) {
    const reg = getRegistrableDomain(domain);
    for (const brand of IMPERSONATED_BRANDS) {
      if (brand.pattern.test(msg.fromName) || brand.pattern.test(msg.subject)) {
        const trusted = brand.domains.some(
          (d) => reg === d || domain === d || domain.endsWith(`.${d}`)
        );
        if (!trusted) {
          score += 50;
          break;
        }
      }
    }
  }

  if (msg.attachments.some((a) => isRiskyAttachment(a).risky)) {
    score += 25;
  }

  const level: RiskLevel = score >= 50 ? 'danger' : score >= 25 ? 'caution' : 'safe';
  quickPhishingCache.set(msg, level);
  return level;
}

export function detectPhishingSignals(msg: MailMessage): PhishingCheckResult {
  const cached = fullPhishingCache.get(msg);
  if (cached) return cached;

  const reasons: string[] = [];
  let score = 0;

  const senderLower = (msg.fromEmail || '').toLowerCase();
  const domain = senderLower.split('@')[1] || '';
  const text = `${msg.subject}\n${msg.body}`;

  if (domain && SUSPICIOUS_TLDS.test(domain)) {
    score += 35;
    reasons.push(`Ungewöhnliche Absender-Domain (.${domain.split('.').pop()})`);
  }

  if (domain && domain.includes('xn--')) {
    score += 55;
    reasons.push('Absender-Domain nutzt Punycode (mögliche Fälschung)');
  }

  if (PHISHING_URGENCY.test(text)) {
    score += 35;
    reasons.push('Dringende Konto-, Passwort- oder Zahlungsaufforderung erkannt');
  }

  // Brand name impersonation check (German & international brands)
  if (domain) {
    for (const brand of IMPERSONATED_BRANDS) {
      if (brand.pattern.test(msg.fromName) || brand.pattern.test(msg.subject)) {
        const reg = getRegistrableDomain(domain);
        const isKnownTrusted = brand.domains.some(
          (d) => reg === d || domain === d || domain.endsWith(`.${d}`)
        );
        if (!isKnownTrusted) {
          score += 50;
          reasons.push(
            `Nachricht nennt „${brand.label}“, Absender-Domain lautet jedoch „${reg || domain}“`
          );
          break;
        }
      }
    }
  }

  // Embedded HTML form check (credential harvesting indicator)
  const hasHiddenForm = Boolean(
    msg.bodyHtml && /<form\b|<input[^>]+type=["']?password/i.test(msg.bodyHtml)
  );
  if (hasHiddenForm) {
    score += 55;
    reasons.push('E-Mail enthält ein eingebettetes Formular oder Passwortfeld');
  }

  // Deep link inspection across HTML anchors and plain URLs
  const links = extractAndAnalyzeLinks(msg);
  const dangerousLinks = links.filter((l) => l.risk === 'danger');
  const cautionLinks = links.filter((l) => l.risk === 'caution');

  if (dangerousLinks.length > 0) {
    score += 55;
    const first = dangerousLinks[0];
    reasons.push(
      first.reasons[0] ||
        `${dangerousLinks.length} verdächtige(r) Link(s) erkannt`
    );
  } else if (cautionLinks.length > 0) {
    score += 20;
    reasons.push(cautionLinks[0].reasons[0] || 'Prüfungsbedürftiger Link erkannt');
  }

  // Risky attachments
  if (msg.attachments.some((a) => isRiskyAttachment(a).risky)) {
    score += 25;
    reasons.push('Anhang mit prüfungsbedürftigem Dateityp');
  }

  const uniqueReasons = Array.from(new Set(reasons));
  const level: RiskLevel =
    score >= 50 ? 'danger' : score >= 25 ? 'caution' : 'safe';

  const result: PhishingCheckResult = {
    level,
    score: Math.min(100, score),
    reasons: uniqueReasons,
    links,
    dangerousLinkCount: dangerousLinks.length,
    cautionLinkCount: cautionLinks.length,
    hasHiddenForm,
  };
  fullPhishingCache.set(msg, result);
  quickPhishingCache.set(msg, level);
  return result;
}

/**
 * 100% local, privacy-first text analysis (zero external API calls, zero data leaves the device).
 */
export function analyzeMessageLocally(msg: MailMessage): LocalAnalysis {
  const cleanBody = msg.body
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^(viele grüße|beste grüße|mit freundlichen grüßen|bis bald|danke &)/i.test(l));

  const sentences = cleanBody
    .join(' ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 16);

  const scored = sentences.map((s, idx) => {
    let w = idx === 0 ? 4 : 0;
    if (/\?/.test(s)) w += 6;
    if (/\b(termin|uhr|frist|rechnung|guthaben|€|eur|paket|sendungsnummer|bestätigt|freigabe|bitte|bis morgen|bis freitag|bis \d{1,2}\s*uhr)\b/i.test(s)) w += 8;
    if (/\b(abmelden|unsubscribe|folgen sie uns|social media)\b/i.test(s)) w -= 10;
    return {s, w, idx};
  });

  const summary = scored
    .sort((a, b) => b.w - a.w)
    .slice(0, 2)
    .sort((a, b) => a.idx - b.idx)
    .map((x) => (x.s.length > 140 ? `${x.s.slice(0, 137)}…` : x.s));

  const tasks = sentences
    .filter((s) =>
      /\b(könntest du|könnten sie|bitte|gib kurz bescheid|kurz prüfen|rückmeldung|freigeben|mitbringen|bestätigen)\b/i.test(s)
    )
    .slice(0, 3)
    .map((s) => (s.length > 120 ? `${s.slice(0, 117)}…` : s));

  const deadlineRegex =
    /\b(heute|morgen|übermorgen|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|\d{1,2}\.\d{1,2}\.(?:\d{2,4})?|\d{1,2}:\d{2}\s*uhr|bis\s+\d{1,2}\s*uhr)\b/gi;
  const deadlineHits = new Set<string>();
  const textCombined = `${msg.subject}. ${msg.body}`;
  let match: RegExpExecArray | null;
  while ((match = deadlineRegex.exec(textCombined)) !== null) {
    deadlineHits.add(match[0]);
    if (deadlineHits.size >= 4) break;
  }

  const isNewsletter =
    Boolean(msg.hasUnsubscribeHeader) ||
    msg.smartCategory === 'newsletter' ||
    /\b(newsletter|abmelden|unsubscribe|rabatt|gutschein)\b/i.test(textCombined);

  const needsReply = !isNewsletter && (Boolean(msg.needsReply) || tasks.length > 0 || /\?/.test(msg.body));

  const firstName = msg.fromName.split(/\s+/)[0] || '';
  const greeting = firstName && !/team|service|shop|gmbh|stadtwerke|praxis/i.test(msg.fromName)
    ? `Hallo ${firstName}, `
    : 'Guten Tag, ';

  const replySuggestions: string[] = [];
  if (needsReply) {
    if (/\b(termin|uhr|freitag|dienstag|losfahren|verschieb)\b/i.test(textCombined)) {
      replySuggestions.push(`${greeting}das passt für mich sehr gut. Vielen Dank für die Info!`);
      replySuggestions.push(`${greeting}ich prüfe meinen Kalender und melde mich gleich mit einer Bestätigung.`);
      replySuggestions.push(`${greeting}leider passt mir diese Zeit nicht. Können wir kurz eine Alternative abstimmen?`);
    } else if (/\b(prüfen|freigabe|checkliste|protokoll|rückmeldung)\b/i.test(textCombined)) {
      replySuggestions.push(`${greeting}danke dir! Ich schaue es mir sofort an und gebe dir rechtzeitig Rückmeldung.`);
      replySuggestions.push(`${greeting}sieht für mich vollständig und gut aus – du kannst gerne weitermachen.`);
      replySuggestions.push(`${greeting}kurze Rückfrage: Gibt es noch einen Punkt, den wir vorher anpassen sollten?`);
    } else {
      replySuggestions.push(`${greeting}vielen Dank für deine Nachricht! Ich kümmere mich darum und melde mich.`);
      replySuggestions.push(`${greeting}einverstanden, das machen wir genau so.`);
      replySuggestions.push(`${greeting}danke für den Hinweis – ich melde mich später noch einmal ausführlicher.`);
    }
  } else if (isNewsletter) {
    replySuggestions.push('Für Newsletter ist in der Regel keine Antwort erforderlich.');
  } else {
    replySuggestions.push(`${greeting}vielen Dank für die Information!`);
    replySuggestions.push(`${greeting}ist angekommen, danke fürs Zusenden.`);
  }

  return {
    summary: summary.length > 0 ? summary : [msg.preview],
    tasks,
    deadlines: Array.from(deadlineHits),
    replySuggestions,
    needsReply,
    isNewsletter,
  };
}

export function getExternalImageWarning(msg: MailMessage): boolean {
  if (msg.hasExternalImages) return true;
  const hay = `${msg.bodyHtml || ''}\n${msg.body || ''}`;
  return /<img[^>]+src=["']?https?:\/\//i.test(hay) || /url\(\s*["']?https?:\/\//i.test(hay);
}
