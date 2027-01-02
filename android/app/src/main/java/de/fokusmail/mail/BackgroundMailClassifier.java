package de.fokusmail.mail;

import java.util.Locale;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Bounded, offline counterpart of src/lib/categorizer.ts for incoming notifications.
 * Keep the category decision order and weights in sync. Unknown rule expressions
 * defer notification to the full foreground classifier instead of guessing.
 */
final class BackgroundMailClassifier {
    private static final String DEFER = "defer";
    private static final String SKIP = "skip";
    private static Pattern rx(String source) {
        return Pattern.compile(source, Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    }
    private static final Pattern BULK = rx("noreply@|no-reply@|newsletter@|news@|marketing@|promo@|deals@|offers@|digest@|info@.*\\.shop|bounce");
    private static final Pattern NOTIF = rx("notifications?@|updates?@|alerts?@|tracking@|system@|security@|service@");
    private static final Pattern ORDER = rx("\\b(rechnung|jahresrechnung|zahlung|überweisung|quittung|steuer|bestellbestätigung|bestellung.*(versandt|bestätigt)|sendungsnummer|paket|lieferung|abschlag|guthaben)\\b");
    private static final Pattern EVENT = rx("\\b(termin|terminerinnerung|terminverschiebung|meeting|einladung|besprechung|design-review|kalender|hütte bestätigt|vorsorge)\\b");
    private static final Pattern URGENT = rx("\\b(dringend|eilig|sofort|frist|bis heute|bis morgen|bis freitag|bis \\d{1,2}\\s*uhr|letzte erinnerung|mahnung)\\b");
    private static final Pattern SECURITY = rx("\\b(sicherheitscode|verifizierung|anmeldung|passwort|zwei-faktor|2fa|tan)\\b");
    private static final Pattern ACTION = rx("\\?|\\b(kannst du|könnten sie|hast du kurz|gib kurz bescheid|kurz prüfen|rückmeldung|freigeben|bitte bestätigen)\\b");
    private static final Pattern GREETING = rx("\\b(hallo|hi|liebe[r]?|guten tag)\\b");
    private static final Pattern NONPERSON = rx("team|shop|service|news|info|roasters|deals|magazin");
    private static final Pattern[] PROMO = {
        rx("\\b(rabatt|gutschein|sale|angebot|sparen|prozent|%|\\bdeals?\\b|sonderaktion|flash sale)\\b"),
        rx("\\b(abmelden|unsubscribe|newsletter|wochenrückblick|digest|neue kollektion|jetzt entdecken)\\b"),
        rx("\\b(black friday|sommerschluss|versandkostenfrei|nur heute|letzte chance)\\b"),
        rx("\\b(folgen sie uns|social media|empfehlungen für dich|was du verpasst hast)\\b")
    };
    private static final int[] WEIGHTS = {-28, -30, -24, -18};

    static final class Input {
        String email = "", name = "", to = "", subject = "", body = "";
        boolean unsubscribe, complete;
        String flags = "";
    }
    private static String lower(String s) { return s.toLowerCase(Locale.ROOT); }
    private static boolean hit(Pattern p, String s) { return p.matcher(s).find(); }
    private static String domain(String s) {
        String[] parts = lower(s.trim()).split("@", -1);
        return parts.length == 2 ? parts[1] : "";
    }
    static boolean relevant(String category) {
        return "relevant".equals(category) || "priority".equals(category)
            || "orders".equals(category) || "events".equals(category);
    }

    static String heuristic(Input m, String sensitivity, int replied, int deleted, int archived) {
        if ("all_relevant".equals(sensitivity)) return "relevant";
        String sender = lower(m.email.trim()), text = m.subject + "\n" + m.body;
        boolean bulk = hit(BULK, sender), notif = hit(NOTIF, sender);
        boolean order = hit(ORDER, text), event = hit(EVENT, text), urgent = hit(URGENT, text);
        boolean security = hit(SECURITY, text);
        boolean personal = m.name.contains(" ") && !hit(NONPERSON, m.name);
        int score = 10;
        if (m.unsubscribe) score -= 36;
        if (bulk) score -= 22; else if (personal) score += 18;
        if (hit(GREETING, text) && !m.unsubscribe) score += 10;
        if (hit(ACTION, text) && !m.unsubscribe) score += 16;
        if (urgent) score += 24;
        if (order) score += 26;
        if (event) score += 24;
        if (security) score += 34;
        boolean promo = false;
        for (int i = 0; i < PROMO.length; i++) {
            if (hit(PROMO[i], text)) { score += WEIGHTS[i]; promo = true; }
        }
        if (replied > 0) score += Math.min(24, Math.min(replied, 3) * 10);
        if (deleted > 0) score -= Math.min(25, Math.min(deleted, 3) * 10);
        if (archived > 1) score -= 10;
        if (security || (urgent && !m.unsubscribe && personal)) return "priority";
        if (order) return "orders";
        if (event) return "events";
        if (m.unsubscribe || promo) return "newsletter";
        if (notif || bulk) return "notifications";
        return score >= ("strict".equals(sensitivity) ? 22 : 6) ? "relevant" : "other";
    }

    // -1 unknown, 0 no match, 1 match. Never run user regex in the JobService:
    // Java and JS regex dialects differ and arbitrary patterns can block a worker.
    private static int condition(JSONObject c, Input m, boolean vip) {
        String field = c.optString("field"), op = c.optString("operator");
        String raw = c.optString("value").trim();
        boolean cs = c.optBoolean("caseSensitive");
        boolean flag;
        switch (field) {
            case "isVip": flag = vip; break;
            case "isNewsletter": flag = m.unsubscribe || hit(BULK, lower(m.email)); break;
            case "listUnsubscribe": flag = m.unsubscribe; break;
            case "hasAttachment": case "attachmentType": case "header": return -1;
            default:
                String target;
                switch (field) {
                    case "sender": target = m.email.trim(); break;
                    case "senderName": target = m.name.trim(); break;
                    case "recipient": target = m.to.trim(); break;
                    case "domain": target = domain(m.email); break;
                    case "subject": target = m.subject; break;
                    case "body": if (!m.complete) return -1; target = m.body; break;
                    case "keyword": if (!m.complete) return -1; target = m.subject + "\n" + m.body; break;
                    default: return -1;
                }
                if (raw.isEmpty()) return 0;
                if ("matchesRegex".equals(op) || "notMatchesRegex".equals(op) || "wildcard".equals(op)) return -1;
                if (!cs) { raw = lower(raw); target = lower(target); }
                if ("domain".equals(field) && ("equals".equals(op) || "notEquals".equals(op)) && raw.startsWith("@")) raw = raw.substring(1);
                switch (op) {
                    case "equals": flag = target.equals(raw); break;
                    case "notEquals": flag = !target.equals(raw); break;
                    case "startsWith": flag = target.startsWith(raw); break;
                    case "endsWith": flag = target.endsWith(raw); break;
                    case "notContains": flag = !target.contains(raw); break;
                    case "contains": flag = target.contains(raw); break;
                    default: return -1;
                }
                return flag ? 1 : 0;
        }
        return ("isFalse".equals(op) ? !flag : flag) ? 1 : 0;
    }

    private static int ruleMatches(JSONObject rule, Input m, boolean vip) {
        if (!rule.optBoolean("enabled", true)) return 0;
        JSONArray conditions = rule.optJSONArray("conditions");
        if (conditions != null && conditions.length() > 0) {
            boolean any = "any".equals(rule.optString("matchMode"));
            boolean unknown = false;
            for (int i = 0; i < conditions.length(); i++) {
                JSONObject c = conditions.optJSONObject(i);
                int result = c == null ? -1 : condition(c, m, vip);
                if (any && result == 1) return 1;
                if (!any && result == 0) return 0;
                if (result < 0) unknown = true;
            }
            return unknown ? -1 : any ? 0 : 1;
        }
        String pat = lower(rule.optString("pattern").trim());
        if (pat.isEmpty()) return 0;
        switch (rule.optString("matchType")) {
            case "sender": return lower(m.email.trim()).equals(pat) ? 1 : 0;
            case "domain": return domain(m.email).equals(pat.startsWith("@") ? pat.substring(1) : pat) ? 1 : 0;
            default: return !m.complete ? -1 : lower(m.subject + "\n" + m.body).contains(pat) ? 1 : 0;
        }
    }

    static String serverCategory(String flags, String mode) {
        if ("off".equals(mode)) return "";
        String padded = " " + lower(flags).trim() + " ";
        if (padded.contains(" $fokusmail_relevant ")) return "relevant";
        if (padded.contains(" $fokusmail_other ")) return "other";
        if ("thunderbird".equals(mode)) {
            if (padded.contains(" $label1 ")) return "relevant";
            if (padded.contains(" $label5 ")) return "other";
        }
        return "";
    }

    static boolean shouldNotify(Input m, JSONObject policy, String mode, String scope) {
        if (!"all".equals(scope) && !"relevant".equals(scope) && !"priority_only".equals(scope)) return false;
        if (policy == null || m.email.isEmpty() || (" " + lower(m.flags).trim() + " ").contains(" \\seen ")) return false;
        String server = serverCategory(m.flags, mode);
        if ("other".equals(server) && !"all".equals(scope)) return false;
        String smart = classify(m, policy);
        if (SKIP.equals(smart) || DEFER.equals(smart)) return false;
        if ("all".equals(scope)) return true;
        if ("priority_only".equals(scope)) return "priority".equals(smart) && !"other".equals(server);
        return "relevant".equals(server) || relevant(smart);
    }

    private static String classify(Input m, JSONObject policy) {
        JSONArray profiles = policy.optJSONArray("senderProfiles"), rules = policy.optJSONArray("rules");
        if (profiles == null || rules == null) return DEFER;
        JSONObject profile = null;
        for (int i = 0; i < profiles.length(); i++) {
            JSONObject p = profiles.optJSONObject(i);
            if (p != null && lower(p.optString("email")).equals(lower(m.email.trim()))) { profile = p; break; }
        }
        String disposition = profile == null ? "default" : profile.optString("disposition", "default");
        boolean vip = profile != null && (profile.optBoolean("isVip") || "vip".equals(disposition));
        for (int i = 0; i < rules.length(); i++) {
            JSONObject rule = rules.optJSONObject(i);
            if (rule == null) return DEFER;
            int matched = ruleMatches(rule, m, vip);
            if (matched < 0) return DEFER;
            if (matched == 0) continue;
            JSONObject actions = rule.optJSONObject("actions");
            if (actions != null && (actions.optBoolean("archive") || actions.optBoolean("markRead")
                || !actions.optString("serverFolder").isEmpty()
                || (!actions.optString("targetFolder").isEmpty() && !"inbox".equals(actions.optString("targetFolder"))))) return SKIP;
            return actions != null && !actions.optString("smartCategory").isEmpty()
                ? actions.optString("smartCategory") : "relevant".equals(rule.optString("targetCategory")) ? "relevant" : "other";
        }
        switch (disposition) {
            case "blocked": case "archive": return SKIP;
            case "vip": return "priority";
            case "relevant": case "newsletter": case "notifications": case "other": return disposition;
            case "default": break;
            default: return DEFER;
        }
        String sensitivity = policy.optString("sensitivity", "balanced");
        if (!m.complete && !"all_relevant".equals(sensitivity)) return DEFER;
        return heuristic(m, sensitivity, profile == null ? 0 : profile.optInt("repliedCount"),
            profile == null ? 0 : profile.optInt("deletedUnreadCount"),
            profile == null ? 0 : profile.optInt("archivedCount"));
    }

    private BackgroundMailClassifier() {}
}
