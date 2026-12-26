/**
 * Standard-Einstellungen, voreingestellte Smart-Views und Demo-Nachrichten für den Offline-Einstieg.
 */
import {
  AppSettings,
  MailAccount,
  MailMessage,
  SenderProfile,
  SmartViewId,
  SortingRule,
} from '../types/mail';
import {classifyMessage} from './categorizer';

const now = Date.now();
const minsAgo = (m: number) => new Date(now - m * 60_000).toISOString();
const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();
const daysAgo = (d: number) => new Date(now - d * 86_400_000).toISOString();

export const ALL_SMART_VIEWS: Array<{id: SmartViewId; label: string}> = [
  {id: 'relevant', label: 'Relevant'},
  {id: 'priority', label: 'Priorität'},
  {id: 'other', label: 'Sonstiges'},
  {id: 'all', label: 'Alles'},
  {id: 'unread', label: 'Ungelesen'},
  {id: 'newsletter', label: 'Newsletter'},
  {id: 'notifications', label: 'Benachrichtigungen'},
  {id: 'orders', label: 'Bestellungen & Rechnungen'},
  {id: 'events', label: 'Termine'},
  {id: 'needs_reply', label: 'Noch zu beantworten'},
  {id: 'attachments', label: 'Mit Anhängen'},
  {id: 'starred', label: 'Markiert'},
  {id: 'vip', label: 'VIP-Absender'},
  {id: 'snoozed', label: 'Zurückgestellt'},
  {id: 'follow_ups', label: 'Follow-ups'},
];

export const DEFAULT_VIEW_ORDER: SmartViewId[] = ALL_SMART_VIEWS.map((v) => v.id);

export const DEFAULT_VISIBLE_VIEWS: SmartViewId[] = [
  'relevant',
  'other',
  'needs_reply',
  'attachments',
  'snoozed',
  'follow_ups',
];

export const DEFAULT_SETTINGS: AppSettings = {
  themeMode: 'system',
  accent: 'ocean',
  powerSaver: false,
  compactDensity: false,
  listDensity: 'balanced',
  previewLines: 1,
  showAvatars: true,
  showCategoryReason: true,
  sortingSensitivity: 'balanced',
  focusedInboxEnabled: true,
  alwaysApplyMoveToSender: true,
  swipeRight: 'move_category',
  swipeLeft: 'archive',
  notificationScope: 'relevant',
  notificationPreview: false,
  quietHoursEnabled: true,
  quietHoursStart: '22:00',
  quietHoursEnd: '07:00',
  soundEnabled: true,
  blockExternalImages: true,
  localAssistantEnabled: true,
  followUpDays: 3,
  visibleViews: DEFAULT_VISIBLE_VIEWS,
  viewOrder: DEFAULT_VIEW_ORDER,
  viewsRevision: 1,
};

export const INITIAL_ACCOUNTS: MailAccount[] = [
  {
    id: 'acc-gmail',
    displayName: 'Privat (Gmail)',
    email: 'max.weber@gmail.com',
    providerId: 'gmail',
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    encryption: 'SSL/TLS',
    syncInterval: 'push',
    enabled: true,
    color: '#C84B31',
    signature: 'Viele Grüße\nMax Weber',
    lastSyncedAt: minsAgo(2),
  },
  {
    id: 'acc-outlook',
    displayName: 'Beruflich (Outlook)',
    email: 'm.weber@nordwerk-studio.de',
    providerId: 'outlook',
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    encryption: 'STARTTLS',
    syncInterval: 'push',
    enabled: true,
    color: '#0F62FE',
    signature: 'Beste Grüße\nMax Weber\nProduktentwicklung · Nordwerk Studio',
    lastSyncedAt: minsAgo(1),
  },
  {
    id: 'acc-gmx',
    displayName: 'Rechnungen & Verträge (GMX)',
    email: 'max.weber@gmx.de',
    providerId: 'gmx',
    imapHost: 'imap.gmx.net',
    imapPort: 993,
    smtpHost: 'mail.gmx.net',
    smtpPort: 465,
    encryption: 'SSL/TLS',
    syncInterval: '15m',
    enabled: true,
    color: '#1C449C',
    signature: 'Mit freundlichen Grüßen\nMax Weber',
    lastSyncedAt: minsAgo(11),
  },
];

export const INITIAL_SENDERS: SenderProfile[] = [
  {
    email: 'h.lindner@nordwerk-studio.de',
    displayName: 'Hannah Lindner',
    disposition: 'vip',
    isVip: true,
    isBlocked: false,
    repliedCount: 5,
    archivedCount: 0,
    deletedUnreadCount: 0,
    spamCount: 0,
    openedCount: 12,
    lastInteractionAt: minsAgo(14),
  },
  {
    email: 'lukas.brenner@posteo.de',
    displayName: 'Lukas Brenner',
    disposition: 'default',
    isVip: false,
    isBlocked: false,
    repliedCount: 3,
    archivedCount: 0,
    deletedUnreadCount: 0,
    spamCount: 0,
    openedCount: 6,
    lastInteractionAt: hoursAgo(5),
  },
];

export const INITIAL_RULES: SortingRule[] = [
  {
    id: 'rule-1',
    name: 'Nordwerk Rechnungen',
    enabled: true,
    matchMode: 'all',
    matchType: 'domain',
    pattern: 'nordwerk-studio.de',
    targetCategory: 'relevant',
    conditions: [
      {id: 'c-1', field: 'domain', operator: 'equals', value: 'nordwerk-studio.de'},
      {id: 'c-2', field: 'subject', operator: 'contains', value: 'Rechnung'},
    ],
    actions: {
      smartCategory: 'orders',
      markStarred: true,
      label: 'Rechnungen',
    },
    createdAt: daysAgo(14),
    hitCount: 0,
  },
  {
    id: 'rule-2',
    name: 'Nordwerk Team',
    enabled: true,
    matchMode: 'all',
    matchType: 'domain',
    pattern: 'nordwerk-studio.de',
    targetCategory: 'relevant',
    conditions: [
      {id: 'c-3', field: 'domain', operator: 'equals', value: 'nordwerk-studio.de'},
    ],
    actions: {
      smartCategory: 'relevant',
    },
    createdAt: daysAgo(12),
    hitCount: 0,
  },
  {
    id: 'rule-3',
    name: 'Bergfreunde Deals',
    enabled: true,
    matchMode: 'all',
    matchType: 'domain',
    pattern: 'bergfreunde-deals.example',
    targetCategory: 'other',
    conditions: [
      {id: 'c-4', field: 'domain', operator: 'equals', value: 'bergfreunde-deals.example'},
    ],
    actions: {
      smartCategory: 'newsletter',
    },
    createdAt: daysAgo(9),
    hitCount: 0,
  },
];

function seedMessage(
  msg: Omit<
    MailMessage,
    | 'category'
    | 'smartCategory'
    | 'categoryScore'
    | 'importance'
    | 'urgency'
    | 'needsReply'
    | 'categoryReason'
    | 'scoreFactors'
    | 'categorySource'
  >,
  rules: SortingRule[],
  senders: SenderProfile[]
): MailMessage {
  const result = classifyMessage(
    {
      fromEmail: msg.fromEmail,
      fromName: msg.fromName,
      toEmail: msg.toEmail,
      subject: msg.subject,
      body: msg.body,
      hasUnsubscribeHeader: msg.hasUnsubscribeHeader,
      isReplyThread: msg.isReplyThread,
      attachments: msg.attachments,
    },
    rules,
    DEFAULT_SETTINGS.sortingSensitivity,
    senders
  );
  return {
    ...msg,
    category: result.category,
    smartCategory: result.smartCategory,
    categoryScore: result.score,
    importance: result.importance,
    urgency: result.urgency,
    needsReply: result.needsReply,
    categoryReason: result.reason,
    scoreFactors: result.factors,
    categorySource: result.source,
  };
}

export const INITIAL_MESSAGES: MailMessage[] = [
  seedMessage(
    {
      id: 'm-1',
      accountId: 'acc-outlook',
      fromName: 'Hannah Lindner',
      fromEmail: 'h.lindner@nordwerk-studio.de',
      toEmail: 'm.weber@nordwerk-studio.de',
      subject: 'Finaler Zeitplan für den Release am Donnerstag',
      preview: 'Hallo Max, ich habe die Checkliste mit dem QA-Team abgestimmt. Könntest du bis 16 Uhr kurz prüfen…',
      body: `Hallo Max,

ich habe die Checkliste für den Release am Donnerstag mit dem QA-Team abgestimmt. Zwei Kleinigkeiten bei den Push-Benachrichtigungen unter Android 15 sind noch offen, sollten aber bis morgen Mittag gelöst sein.

Könntest du bis 16 Uhr kurz prüfen, ob das angehängte Übergabeprotokoll aus deiner Sicht vollständig ist?

Viele Grüße
Hannah`,
      receivedAt: minsAgo(14),
      folder: 'inbox',
      isRead: false,
      isStarred: true,
      isReplyThread: true,
      attachments: [
        {
          id: 'att-1',
          name: 'Release-Checkliste-Q4.pdf',
          sizeLabel: '420 KB',
          mimeType: 'application/pdf',
          previewText: '1. Datenbank-Migration geprüft\n2. Push-Tokens unter Android 15 verifiziert\n3. Dark-Mode-Kontrast nach WCAG AA abgenommen\n4. Rollback-Plan freigegeben',
        },
      ],
      thread: [
        {
          id: 't-1',
          fromName: 'Max Weber',
          fromEmail: 'm.weber@nordwerk-studio.de',
          toEmail: 'h.lindner@nordwerk-studio.de',
          sentAt: hoursAgo(4),
          body: 'Hi Hannah, schickst du mir die finale Release-Checkliste sobald QA durch ist? Ich lese sie direkt gegen.',
        },
      ],
    },
    INITIAL_RULES,
    INITIAL_SENDERS
  ),
  seedMessage(
    {
      id: 'm-2',
      accountId: 'acc-gmx',
      fromName: 'Stadtwerke München',
      fromEmail: 'abrechnung@swm-service.example',
      toEmail: 'max.weber@gmx.de',
      subject: 'Ihre Jahresrechnung 2026 liegt bereit',
      preview: 'Guten Tag Herr Weber, Ihre aktuelle Strom- und Gasabrechnung steht als PDF-Dokument zur Verfügung…',
      body: `Guten Tag Herr Weber,

Ihre aktuelle Jahresrechnung für den Zeitraum 01.01.2026 – 19.12.2026 steht als PDF-Dokument im Anhang bereit.

Ihr Guthaben in Höhe von 148,20 € wird automatisch innerhalb von 10 Werktagen auf Ihr hinterlegtes Konto überwiesen. Der neue monatliche Abschlag ab Januar beträgt 89,00 €.

Bei Fragen erreichen Sie uns jederzeit über das Kundenportal oder telefonisch.

Mit freundlichen Grüßen
Ihr Kundenservice-Team`,
      receivedAt: hoursAgo(2),
      folder: 'inbox',
      isRead: false,
      isStarred: false,
      attachments: [
        {
          id: 'att-2',
          name: 'Jahresrechnung_2026.pdf',
          sizeLabel: '1,2 MB',
          mimeType: 'application/pdf',
          previewText: 'Rechnungsnummer: SWM-2026-88412\nVerbrauch Strom: 2.140 kWh\nGuthaben: 148,20 EUR\nNeuer Abschlag: 89,00 EUR / Monat',
        },
      ],
    },
    INITIAL_RULES,
    INITIAL_SENDERS
  ),
  seedMessage(
    {
      id: 'm-3',
      accountId: 'acc-gmail',
      fromName: 'Lukas Brenner',
      fromEmail: 'lukas.brenner@posteo.de',
      toEmail: 'max.weber@gmail.com',
      subject: 'Wochenende in Garmisch – Hütte bestätigt',
      preview: 'Hi Max, gute Nachrichten: Die Reservierung für das erste Januarwochenende ist durch! Sollen wir Freitag…',
      body: `Hi Max,

gute Nachrichten: Die Reservierung für die Hütte am ersten Januarwochenende ist gerade bestätigt worden!

Sollen wir Freitag schon gegen 15 Uhr losfahren, damit wir vor dem großen Rückreise- und Abendverkehr ankommen? Ich packe Schneeketten und Stirnlampen ein.

Gib kurz Bescheid, ob das für dich passt.

Bis bald
Lukas`,
      receivedAt: hoursAgo(5),
      folder: 'inbox',
      isRead: false,
      isStarred: false,
      attachments: [],
    },
    INITIAL_RULES,
    INITIAL_SENDERS
  ),
  seedMessage(
    {
      id: 'm-4',
      accountId: 'acc-gmail',
      fromName: 'Bergfreunde Deals',
      fromEmail: 'newsletter@bergfreunde-deals.example',
      toEmail: 'max.weber@gmail.com',
      subject: 'Bis zu 40 % Rabatt auf Winterjacken – Nur heute!',
      preview: 'Winter-Sale gestartet: Sichern Sie sich jetzt Top-Angebote mit unserem Gutschein. Versandkostenfrei…',
      body: `Hallo Outdoor-Fan,

unser großer Winter-Sale ist gestartet! Sparen Sie bis zu 40 % Rabatt auf ausgewählte Hardshell- und Daunenjacken.

Nur heute mit dem Gutschein WINTER20 zusätzlich versandkostenfrei bestellen.

Jetzt entdecken und letzte Chance nutzen!
Wenn Sie keinen Newsletter mehr erhalten möchten, können Sie sich jederzeit abmelden.`,
      receivedAt: minsAgo(48),
      folder: 'inbox',
      isRead: false,
      isStarred: false,
      hasUnsubscribeHeader: true,
      hasExternalImages: true,
      attachments: [],
    },
    INITIAL_RULES,
    INITIAL_SENDERS
  ),
  seedMessage(
    {
      id: 'm-5',
      accountId: 'acc-outlook',
      fromName: 'Jonas Keller',
      fromEmail: 'j.keller@nordwerk-studio.de',
      toEmail: 'm.weber@nordwerk-studio.de',
      subject: 'Terminverschiebung Design-Review auf 14:30 Uhr',
      preview: 'Hi zusammen, unser Design-Review verschiebt sich heute um 30 Minuten nach hinten auf 14:30 Uhr…',
      body: `Hi Max,

kurze Info: Unser Design-Review verschiebt sich heute um 30 Minuten nach hinten auf 14:30 Uhr, da das Kundengespräch davor etwas länger dauert.

Der Besprechungsraum (Alpen 2) und der Einwahllink bleiben unverändert.

Danke & bis später
Jonas`,
      receivedAt: daysAgo(1),
      folder: 'inbox',
      isRead: true,
      isStarred: false,
      attachments: [],
    },
    INITIAL_RULES,
    INITIAL_SENDERS
  ),
  seedMessage(
    {
      id: 'm-6',
      accountId: 'acc-gmail',
      fromName: 'TechBrief Wochenrückblick',
      fromEmail: 'digest@techbrief-media.example',
      toEmail: 'max.weber@gmail.com',
      subject: 'Dein Wochenrückblick: Android 16, Akku-Tipps & neue Hardware',
      preview: 'Diese Woche in TechBrief: Warum ressourcensparende Apps im Alltag wieder im Mittelpunkt stehen…',
      body: `Hallo Max,

in dieser Ausgabe unseres wöchentlichen Newsletter-Digests:
- Android 16: Verbesserte Hintergrundsteuerung für längere Akkulaufzeit
- Praxisvergleich: Material You Farbschemata in dunklen Umgebungen
- Empfehlungen für dich: 5 schlanke Open-Source-Tools

Folgen Sie uns auf unseren Social-Media-Kanälen oder passen Sie Ihre Themen hier an. Abmelden jederzeit mit einem Klick.`,
      receivedAt: daysAgo(1),
      folder: 'inbox',
      isRead: false,
      isStarred: false,
      hasUnsubscribeHeader: true,
      hasExternalImages: true,
      attachments: [],
    },
    INITIAL_RULES,
    INITIAL_SENDERS
  ),
  seedMessage(
    {
      id: 'm-7',
      accountId: 'acc-gmx',
      fromName: 'NordPost Paketservice',
      fromEmail: 'noreply@paketservice.example',
      toEmail: 'max.weber@gmx.de',
      subject: 'Ihr Paket wird heute zwischen 12:30 und 15:00 Uhr zugestellt',
      preview: 'Gute Nachrichten: Ihre Sendung befindet sich im Zustellfahrzeug. Sendungsnummer 003404341928…',
      body: `Guten Tag,

Ihre Sendung befindet sich in der Zustellung und wird voraussichtlich heute zwischen 12:30 und 15:00 Uhr an Ihre Hausadresse geliefert.

Sendungsnummer: 00340434192817263544
Absender: Bücherhaus Lindemann

Falls Sie nicht zu Hause sind, können Sie einen Wunschort oder eine Packstation festlegen.`,
      receivedAt: hoursAgo(6),
      folder: 'inbox',
      isRead: true,
      isStarred: false,
      attachments: [],
    },
    INITIAL_RULES,
    INITIAL_SENDERS
  ),
  seedMessage(
    {
      id: 'm-8',
      accountId: 'acc-gmail',
      fromName: 'Nordic Coffee Roasters',
      fromEmail: 'offers@nordic-coffee.example',
      toEmail: 'max.weber@gmail.com',
      subject: 'Neue Kollektion: Winter-Röstung & 15 % Gutschein',
      preview: 'Entdecken Sie unsere neue helle Filterröstung aus Äthiopien – jetzt mit 15 Prozent Vorteil…',
      body: `Liebe Kaffeefreunde,

die neue Kollektion ist da! Unsere limitierte Winter-Röstung bringt feine Noten von Orange und gerösteter Haselnuss direkt in Ihre Tasse.

Sichern Sie sich 15 % Rabatt auf die erste Bestellung mit dem Gutschein WINTERBOHNE.
Hier abmelden, falls Sie keine Angebote mehr erhalten möchten.`,
      receivedAt: daysAgo(2),
      folder: 'inbox',
      isRead: true,
      isStarred: false,
      hasUnsubscribeHeader: true,
      hasExternalImages: true,
      attachments: [],
    },
    INITIAL_RULES,
    INITIAL_SENDERS
  ),
  seedMessage(
    {
      id: 'm-9',
      accountId: 'acc-gmail',
      fromName: 'Dr. Katrin Hoffmann',
      fromEmail: 'praxis@zahnarzt-hoffmann.example',
      toEmail: 'max.weber@gmail.com',
      subject: 'Terminerinnerung: Vorsorge am Dienstag um 09:15 Uhr',
      preview: 'Guten Tag Herr Weber, wir möchten Sie freundlich an Ihren kommenden Termin am Dienstag erinnern…',
      body: `Guten Tag Herr Weber,

wir möchten Sie freundlich an Ihren Vorsorgetermin am Dienstag, den 22.12., um 09:15 Uhr erinnern.

Bitte bringen Sie Ihre elektronische Gesundheitskarte mit. Falls Sie den Termin nicht wahrnehmen können, geben Sie uns bitte mindestens 24 Stunden vorher Bescheid.

Mit freundlichen Grüßen
Praxisteam Dr. Katrin Hoffmann`,
      receivedAt: daysAgo(3),
      folder: 'inbox',
      isRead: true,
      isStarred: true,
      attachments: [],
    },
    INITIAL_RULES,
    INITIAL_SENDERS
  ),
  seedMessage(
    {
      id: 'm-10',
      accountId: 'acc-outlook',
      fromName: 'CloudShop Benachrichtigungen',
      fromEmail: 'no-reply@cloudshop-news.example',
      toEmail: 'm.weber@nordwerk-studio.de',
      subject: 'Sonderaktion: Zubehör im Flash Sale',
      preview: 'Nur für kurze Zeit ausgewählte Kabel, Docks und Adapter reduziert. Jetzt entdecken…',
      body: `Sehr geehrter Kunde,

im aktuellen Flash Sale warten attraktive Sonderaktionen auf Büro-Zubehör, USB-C Docks und Displays.

Jetzt entdecken und sparen!
Zum Abmelden klicken Sie bitte auf den Link in Ihren Kontoeinstellungen.`,
      receivedAt: daysAgo(4),
      folder: 'inbox',
      isRead: true,
      isStarred: false,
      hasUnsubscribeHeader: true,
      hasExternalImages: true,
      attachments: [],
    },
    INITIAL_RULES,
    INITIAL_SENDERS
  ),
  seedMessage(
    {
      id: 'm-11',
      accountId: 'acc-outlook',
      fromName: 'Max Weber',
      fromEmail: 'm.weber@nordwerk-studio.de',
      toEmail: 'agentur@kreativ-partner.example',
      subject: 'Re: Freigabe Entwurf Q1-Kampagne',
      preview: 'Hallo Team, habt ihr bereits eine Rückmeldung zu den überarbeiteten Motiven?',
      body: `Hallo Team,

habt ihr bereits eine Rückmeldung zu den überarbeiteten Motiven für die Q1-Kampagne? Wir würden den Termin gerne bis Ende der Woche fixieren.

Beste Grüße
Max`,
      receivedAt: daysAgo(4),
      folder: 'sent',
      isRead: true,
      isStarred: false,
      attachments: [],
    },
    INITIAL_RULES,
    INITIAL_SENDERS
  ),
  seedMessage(
    {
      id: 'm-12',
      accountId: 'acc-gmail',
      fromName: 'Max Weber',
      fromEmail: 'max.weber@gmail.com',
      toEmail: 'lukas.brenner@posteo.de',
      subject: 'Packliste Garmisch',
      preview: 'Entwurf: Stirnlampen, Thermoskanne, Hüttenschuhe…',
      body: `Hi Lukas,

hier schon mal meine kurze Packliste:
- Stirnlampen & Ersatzakkus
- Thermoskanne
- Hüttenschuhe
- Schneeketten (bringst du mit)`,
      receivedAt: hoursAgo(3),
      folder: 'drafts',
      isRead: true,
      isStarred: false,
      attachments: [],
    },
    INITIAL_RULES,
    INITIAL_SENDERS
  ),
  seedMessage(
    {
      id: 'm-13',
      accountId: 'acc-gmx',
      fromName: 'Zahlungsdienst Sicherheitsteam',
      fromEmail: 'alert@secure-verify-account.xyz',
      toEmail: 'max.weber@gmx.de',
      subject: 'Letzte Warnung: Ihr Konto wird heute gesperrt – sofort handeln',
      preview: 'Bitte klicken Sie hier und bestätigen Sie Ihre Zugangsdaten unter http://198.51.100.24/login…',
      body: `Sehr geehrter Kunde,

Ihr Konto wurde vorübergehend eingeschränkt. Sie müssen sofort handeln und Ihr Passwort sowie Ihre Kreditkarte bestätigen.

Bitte klicken Sie hier: http://198.51.100.24/verify`,
      receivedAt: hoursAgo(3),
      folder: 'spam',
      isRead: false,
      isStarred: false,
      hasExternalImages: true,
      attachments: [],
    },
    INITIAL_RULES,
    INITIAL_SENDERS
  ),
];

export const SIMULATED_INCOMING_POOL = [
  {
    accountId: 'acc-outlook',
    fromName: 'Stefan Krüger',
    fromEmail: 's.krueger@nordwerk-studio.de',
    toEmail: 'm.weber@nordwerk-studio.de',
    subject: 'Dringend: Kurze Freigabe für Kundenvorschau',
    body: 'Hallo Max,\n\nder Kunde hat gerade um einen früheren Link zur Vorschau gebeten. Könntest du die aktuelle Version bis 17 Uhr freigeben?\n\nDanke & viele Grüße\nStefan',
    hasUnsubscribeHeader: false,
    hasExternalImages: false,
  },
  {
    accountId: 'acc-gmail',
    fromName: 'ReiseClub Angebote',
    fromEmail: 'promo@reiseclub-deals.example',
    toEmail: 'max.weber@gmail.com',
    subject: 'Flash Sale: 30 % Rabatt auf Städtereisen im Frühling',
    body: 'Nur heute sichern: Mit unserem Gutschein sparen Sie bis zu 30 Prozent bei Buchung eines Wochenendtrips. Jetzt entdecken oder jederzeit vom Newsletter abmelden.',
    hasUnsubscribeHeader: true,
    hasExternalImages: true,
  },
  {
    accountId: 'acc-gmx',
    fromName: 'Hausverwaltung Isarblick',
    fromEmail: 'verwaltung@isarblick-wohnen.example',
    toEmail: 'max.weber@gmx.de',
    subject: 'Wichtige Info: Heizungswartung am Freitag',
    body: 'Guten Tag Herr Weber,\n\nam kommenden Freitag zwischen 08:00 und 11:00 Uhr findet die jährliche Wartung der Heizungsanlage statt. Bitte geben Sie kurz Rückmeldung, ob der Zugang möglich ist.\n\nFreundliche Grüße\nHausverwaltung Isarblick',
    hasUnsubscribeHeader: false,
    hasExternalImages: false,
  },
  {
    accountId: 'acc-gmail',
    fromName: 'Kino Magazin',
    fromEmail: 'newsletter@kinomagazin.example',
    toEmail: 'max.weber@gmail.com',
    subject: 'Dein Wochenrückblick: Die besten Filmstarts im Januar',
    body: 'Hallo Filmfan, hier sind unsere Empfehlungen für dich und was du diese Woche verpasst hast. Folgen Sie uns auf Social Media oder hier abmelden.',
    hasUnsubscribeHeader: true,
    hasExternalImages: true,
  },
];
