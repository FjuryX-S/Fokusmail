import {Attachment, MailMessage} from '../types/mail';

export interface LocalAnalysis {
  summary: string[];
  tasks: string[];
  deadlines: string[];
  replySuggestions: string[];
  needsReply: boolean;
  isNewsletter: boolean;
}

export interface PhishingCheckResult {
  level: 'safe' | 'caution' | 'danger';
  reasons: string[];
}

const RISKY_EXTENSIONS = [
  '.exe', '.bat', '.cmd', '.scr', '.pif', '.msi', '.js', '.jse',
  '.vbs', '.vbe', '.ps1', '.hta', '.jar', '.iso', '.img', '.html', '.htm', '.svg',
];

const PHISHING_URGENCY = /\b(konto.*(gesperrt|deaktiviert|verifizieren)|sofort handeln|letzte warnung|passwort.*abläuft|kreditkarte.*bestätigen|tan.*eingeben|gewinnspiel|erbschaft|überweisen sie sofort|bitte klicken sie hier)\b/i;
const IMPERSONATED_BRANDS = /\b(paypal|sparkasse|volksbank|dhl|postbank|amazon|apple|microsoft|google|telekom)\b/i;
const TRUSTED_BRAND_DOMAINS = [
  'paypal.com', 'paypal.de', 'sparkasse.de', 'volksbank.de', 'dhl.de', 'dhl.com',
  'amazon.de', 'amazon.com', 'apple.com', 'microsoft.com', 'google.com', 'telekom.de',
];
const SUSPICIOUS_TLDS = /\.(xyz|top|click|zip|mov|tk|ml|ga|cf|gq|ru|cn)$/i;
const URL_IN_TEXT = /https?:\/\/[^\s)>"']+/gi;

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

export function detectPhishingSignals(msg: MailMessage): PhishingCheckResult {
  const reasons: string[] = [];
  let score = 0;

  const senderLower = msg.fromEmail.toLowerCase();
  const domain = senderLower.split('@')[1] || '';
  const text = `${msg.subject}\n${msg.body}`;

  if (SUSPICIOUS_TLDS.test(domain)) {
    score += 35;
    reasons.push(`Ungewöhnliche Absender-Domain (.${domain.split('.').pop()})`);
  }

  if (PHISHING_URGENCY.test(text)) {
    score += 40;
    reasons.push('Dringende Konto- oder Zahlungsaufforderung erkannt');
  }

  // Brand name impersonation check
  const brandMatch = IMPERSONATED_BRANDS.exec(msg.fromName) || IMPERSONATED_BRANDS.exec(msg.subject);
  if (brandMatch && domain) {
    const brand = brandMatch[1].toLowerCase();
    const isKnownTrusted = TRUSTED_BRAND_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));
    if (!isKnownTrusted && !domain.includes(brand)) {
      score += 45;
      reasons.push(`Absendername nennt „${brandMatch[1]}“, Domain lautet jedoch „${domain}“`);
    }
  }

  // Suspicious links (HTTP plaintext, raw IP links, mismatched)
  const urls = msg.body.match(URL_IN_TEXT) || [];
  for (const rawUrl of urls) {
    try {
      const u = new URL(rawUrl);
      if (u.protocol === 'http:') {
        score += 20;
        reasons.push('Enthält unverschlüsselten http://-Link');
        break;
      }
      if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(u.hostname)) {
        score += 45;
        reasons.push('Link verweist direkt auf eine IP-Adresse statt auf eine Domain');
        break;
      }
    } catch {
      /* ignore malformed URL */
    }
  }

  // Risky attachments
  if (msg.attachments.some((a) => isRiskyAttachment(a).risky)) {
    score += 25;
    reasons.push('Anhang mit prüfungsbedürftigem Dateityp');
  }

  if (score >= 50) return {level: 'danger', reasons};
  if (score >= 25) return {level: 'caution', reasons};
  return {level: 'safe', reasons: []};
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

  // Extract sentences
  const sentences = cleanBody
    .join(' ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 16);

  // Score sentences for summary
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
  return Boolean(msg.hasExternalImages) || /<img[^>]+src=["']https?:\/\//i.test(msg.body);
}
