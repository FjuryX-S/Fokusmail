package de.fokusmail.mail;

import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** MIME decoding and plain-text preview cleanup for Android notifications. Input strings hold raw bytes as ISO-8859-1. */
final class MailPreview {
    private static final Pattern WORD = Pattern.compile("=\\?([^?]+)\\?([bBqQ])\\?([^?]*)\\?=");
    private static final Pattern BOUNDARY_PATTERN = Pattern.compile("(?i)boundary=\"?([^\";\\s]+)");
    private static final Pattern CHARSET_PATTERN = Pattern.compile("(?i)charset=\"?([^\";\\s]+)");
    private static final Pattern HTML_MARKUP_PATTERN = Pattern.compile(
        "(?i)<(?:!--|!doctype\\b|/?(?:html|head|body|table|thead|tbody|tfoot|tr|td|th|div|span|p|br|hr|a|img|style|script|title|noscript|meta|link|center|font|section|article|header|footer|h[1-6]|ul|ol|li|strong|em|b|i|u|small|big)\\b)"
    );
    private static final Pattern MD_IMAGE_PATTERN = Pattern.compile("!\\[[^\\]]*\\]\\((?:https?://|mailto:|cid:)[^\\s)]*\\)", Pattern.CASE_INSENSITIVE);
    private static final Pattern MD_LINK_PATTERN = Pattern.compile("\\[([^\\]]*)\\]\\((?:https?://|mailto:)[^\\s)]*\\)", Pattern.CASE_INSENSITIVE);
    private static final Pattern ANGLE_URL_PATTERN = Pattern.compile("<(?:https?://|mailto:)[^>\\s]+>", Pattern.CASE_INSENSITIVE);
    private static final Pattern BARE_URL_PATTERN = Pattern.compile("https?://[^\\s<>\"'()]+", Pattern.CASE_INSENSITIVE);
    private static final Pattern NUMERIC_ENTITY_PATTERN = Pattern.compile("&#(x[0-9a-fA-F]+|\\d+);");
    private static final Pattern NAMED_ENTITY_PATTERN = Pattern.compile("&([a-zA-Z]+);");
    private static final Pattern ZERO_WIDTH_PATTERN = Pattern.compile("[\\u00AD\\u034F\\u200B-\\u200F\\u202A-\\u202E\\u2060\\uFEFF]");

    private static final Map<String, String> HTML_ENTITIES = new HashMap<>();
    static {
        HTML_ENTITIES.put("nbsp", " ");
        HTML_ENTITIES.put("amp", "&");
        HTML_ENTITIES.put("lt", "<");
        HTML_ENTITIES.put("gt", ">");
        HTML_ENTITIES.put("quot", "\"");
        HTML_ENTITIES.put("apos", "'");
        HTML_ENTITIES.put("auml", "ä");
        HTML_ENTITIES.put("ouml", "ö");
        HTML_ENTITIES.put("uuml", "ü");
        HTML_ENTITIES.put("Auml", "Ä");
        HTML_ENTITIES.put("Ouml", "Ö");
        HTML_ENTITIES.put("Uuml", "Ü");
        HTML_ENTITIES.put("szlig", "ß");
        HTML_ENTITIES.put("euro", "€");
        HTML_ENTITIES.put("ndash", "–");
        HTML_ENTITIES.put("mdash", "—");
        HTML_ENTITIES.put("hellip", "…");
        HTML_ENTITIES.put("copy", "©");
        HTML_ENTITIES.put("reg", "®");
        HTML_ENTITIES.put("trade", "™");
        HTML_ENTITIES.put("rsquo", "’");
        HTML_ENTITIES.put("lsquo", "‘");
        HTML_ENTITIES.put("rdquo", "”");
        HTML_ENTITIES.put("ldquo", "“");
        HTML_ENTITIES.put("bdquo", "„");
        HTML_ENTITIES.put("laquo", "«");
        HTML_ENTITIES.put("raquo", "»");
        HTML_ENTITIES.put("bull", "•");
        HTML_ENTITIES.put("middot", "·");
        HTML_ENTITIES.put("zwnj", "");
        HTML_ENTITIES.put("zwj", "");
        HTML_ENTITIES.put("shy", "");
        HTML_ENTITIES.put("ensp", " ");
        HTML_ENTITIES.put("emsp", " ");
        HTML_ENTITIES.put("thinsp", " ");
    }

    static String header(String headers, String name) {
        if (headers == null || headers.isEmpty()) return "";
        String unfolded = headers.replaceAll("\r?\n[ \t]+", " ");
        Matcher m = Pattern.compile("(?im)^" + Pattern.quote(name) + ":[ \t]*(.*?)\r?$").matcher(unfolded);
        return m.find() ? m.group(1).trim() : "";
    }

    static String words(String raw) {
        if (raw == null || raw.isEmpty()) return "";
        String s = raw.replaceAll("\\?=\\s+=\\?", "?==?");
        Matcher m = WORD.matcher(s);
        StringBuilder out = new StringBuilder();
        ByteArrayOutputStream pendingBytes = new ByteArrayOutputStream();
        Charset pendingCharset = null;
        int end = 0;

        while (m.find()) {
            String between = s.substring(end, m.start());
            Charset cs = charset(m.group(1));
            if (!between.isEmpty()) {
                flushPending(out, pendingBytes, pendingCharset);
                pendingCharset = null;
                out.append(text(between));
            } else if (pendingCharset != null && !pendingCharset.equals(cs)) {
                flushPending(out, pendingBytes, pendingCharset);
            }

            byte[] data = m.group(2).equalsIgnoreCase("B")
                ? base64(m.group(3))
                : quoted(m.group(3).replace('_', ' '));
            pendingBytes.write(data, 0, data.length);
            pendingCharset = cs;
            end = m.end();
        }
        flushPending(out, pendingBytes, pendingCharset);
        return out.append(text(s.substring(end))).toString();
    }

    private static void flushPending(StringBuilder out, ByteArrayOutputStream bytes, Charset charset) {
        if (bytes.size() == 0) return;
        out.append(new String(bytes.toByteArray(), charset != null ? charset : StandardCharsets.UTF_8));
        bytes.reset();
    }

    static String classificationText(String headers, String body) {
        return part(headers == null ? "" : headers, body == null ? "" : body, 0);
    }

    static String snippet(String headers, String body) {
        String raw = part(headers == null ? "" : headers, body == null ? "" : body, 0);
        String cleaned = cleanPreviewText(raw);
        if (cleaned.length() <= 280) return cleaned;
        int cut = cleaned.lastIndexOf(' ', 280);
        return (cut >= 180 ? cleaned.substring(0, cut) : cleaned.substring(0, 280)).trim() + "…";
    }

    private static String part(String headers, String body, int depth) {
        String type = header(headers, "Content-Type");
        String lower = type.toLowerCase(Locale.ROOT);
        if (lower.startsWith("multipart/") && depth < 4) {
            Matcher b = BOUNDARY_PATTERN.matcher(type);
            if (!b.find()) return "";
            String html = "";
            String[] parts = body.split(Pattern.quote("--" + b.group(1)));
            int maxParts = Math.min(parts.length, 40);
            for (int i = 1; i < maxParts; i++) {
                String p = parts[i].replaceFirst("^\r?\n", "");
                if (p.startsWith("--")) break;
                String[] split = p.split("\r?\n\r?\n", 2);
                if (split.length < 2) continue;
                String disp = header(split[0], "Content-Disposition").toLowerCase(Locale.ROOT);
                if (disp.startsWith("attachment")) continue;
                String partType = header(split[0], "Content-Type").toLowerCase(Locale.ROOT);
                String found = part(split[0], split[1], depth + 1);
                if (cleanPreviewText(found).isEmpty()) continue;
                if (!partType.startsWith("text/html")) return found;
                html = found;
            }
            return html;
        }
        if (!lower.isEmpty() && !lower.startsWith("text/")) return "";
        String encoding = header(headers, "Content-Transfer-Encoding").trim();
        byte[] data = encoding.equalsIgnoreCase("base64") ? base64(body)
            : encoding.equalsIgnoreCase("quoted-printable") ? quoted(body)
            : body.getBytes(StandardCharsets.ISO_8859_1);
        Matcher c = CHARSET_PATTERN.matcher(type);
        String result = new String(data, charset(c.find() ? c.group(1) : "UTF-8"));
        // Also strip HTML when senders embed markup directly inside a text/plain part
        if (lower.startsWith("text/html") || HTML_MARKUP_PATTERN.matcher(result).find()) {
            result = stripHtml(result);
        }
        return result;
    }

    static String stripHtml(String html) {
        String s = html
            .replaceAll("(?s)<!--.*?(?:-->|$)", " ")
            .replaceAll("(?is)<(style|script|head|title|noscript|svg)[^>]*>.*?(</\\1>|$)", " ")
            .replaceAll("(?i)<br\\s*/?>", " ")
            .replaceAll("(?i)</(?:p|div|tr|td|th|li|h[1-6]|table|blockquote|section|article|header|footer)>", " ")
            .replaceAll("(?s)<[^>]*>", " ")
            .replaceAll("(?s)<[^>]*$", " ");
        return decodeHtmlEntities(s);
    }

    static String cleanPreviewText(String input) {
        if (input == null || input.isEmpty()) return "";
        String s = input;
        if (HTML_MARKUP_PATTERN.matcher(s).find()) {
            s = stripHtml(s);
        } else if (s.indexOf('&') >= 0) {
            s = decodeHtmlEntities(s);
        }
        // Remove Markdown image syntax, unwrap Markdown links [Label](url) -> Label, strip raw URLs
        s = MD_IMAGE_PATTERN.matcher(s).replaceAll(" ");
        s = MD_LINK_PATTERN.matcher(s).replaceAll("$1");
        s = ANGLE_URL_PATTERN.matcher(s).replaceAll(" ");
        s = BARE_URL_PATTERN.matcher(s).replaceAll(" ");
        s = ZERO_WIDTH_PATTERN.matcher(s).replaceAll("");
        s = s.replace('\u00A0', ' ')
            .replaceAll("(?m)^>.*$", " ")
            .replaceAll("(?m)^\\s*[-=_*]{3,}\\s*$", " ")
            .replaceAll("(?m)^#{1,6}\\s+", "")
            .replace("**", "")
            .replace("__", "")
            .replaceAll("\\s+", " ")
            .trim();
        return s;
    }

    private static String decodeHtmlEntities(String s) {
        if (s.indexOf('&') < 0) return s;
        StringBuilder out = new StringBuilder(s.length());
        Matcher num = NUMERIC_ENTITY_PATTERN.matcher(s);
        int last = 0;
        while (num.find()) {
            out.append(s, last, num.start());
            String spec = num.group(1);
            try {
                int cp = spec.startsWith("x") || spec.startsWith("X")
                    ? Integer.parseInt(spec.substring(1), 16)
                    : Integer.parseInt(spec, 10);
                if (cp > 0 && Character.isValidCodePoint(cp)) {
                    out.appendCodePoint(cp);
                } else {
                    out.append(' ');
                }
            } catch (NumberFormatException e) {
                out.append(' ');
            }
            last = num.end();
        }
        out.append(s.substring(last));

        String stage1 = out.toString();
        StringBuilder out2 = new StringBuilder(stage1.length());
        Matcher named = NAMED_ENTITY_PATTERN.matcher(stage1);
        last = 0;
        while (named.find()) {
            out2.append(stage1, last, named.start());
            String key = named.group(1);
            String repl = HTML_ENTITIES.get(key);
            if (repl == null) {
                repl = HTML_ENTITIES.get(key.toLowerCase(Locale.ROOT));
            }
            out2.append(repl != null ? repl : named.group(0));
            last = named.end();
        }
        out2.append(stage1.substring(last));
        return out2.toString();
    }

    private static String text(String latin1) {
        return new String(latin1.getBytes(StandardCharsets.ISO_8859_1), StandardCharsets.UTF_8);
    }

    private static Charset charset(String name) {
        if (name == null) return StandardCharsets.UTF_8;
        String lower = name.trim().toLowerCase(Locale.ROOT);
        if (lower.equals("utf8") || lower.equals("utf-8")) return StandardCharsets.UTF_8;
        if (lower.equals("latin1") || lower.equals("latin-1") || lower.equals("iso-8859-1")) {
            return StandardCharsets.ISO_8859_1;
        }
        if (lower.equals("cp1252") || lower.equals("windows-1252")) {
            return Charset.forName("windows-1252");
        }
        try {
            return Charset.forName(name.trim());
        } catch (Exception e) {
            return StandardCharsets.UTF_8;
        }
    }

    private static byte[] base64(String s) {
        // Keep '=' padding! Stripping '=' and truncating to mod 4 dropped the final 1-2 bytes of headers & bodies.
        String clean = s.replaceAll("[^A-Za-z0-9+/=]", "");
        int rem = clean.length() % 4;
        if (rem == 2) {
            clean = clean + "==";
        } else if (rem == 3) {
            clean = clean + "=";
        } else if (rem == 1) {
            clean = clean.substring(0, clean.length() - 1);
        }
        if (clean.isEmpty()) return new byte[0];
        try {
            return Base64.decode(clean, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            return new byte[0];
        }
    }

    private static byte[] quoted(String s) {
        String joined = s.replaceAll("=\r?\n", "");
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (int i = 0; i < joined.length(); i++) {
            char c = joined.charAt(i);
            if (c == '=' && i + 2 < joined.length()) {
                int hi = Character.digit(joined.charAt(i + 1), 16);
                int lo = Character.digit(joined.charAt(i + 2), 16);
                if (hi >= 0 && lo >= 0) {
                    out.write(hi * 16 + lo);
                    i += 2;
                    continue;
                }
            }
            out.write(c);
        }
        return out.toByteArray();
    }

    private MailPreview() {}
}
