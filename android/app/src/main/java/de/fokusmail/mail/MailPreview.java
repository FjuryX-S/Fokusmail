package de.fokusmail.mail;

import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Minimal MIME decoding for notification previews. Input strings hold raw bytes as ISO-8859-1. */
final class MailPreview {
    private static final Pattern WORD = Pattern.compile("=\\?([^?]+)\\?([bBqQ])\\?([^?]*)\\?=");

    static String header(String headers, String name) {
        String unfolded = headers.replaceAll("\r?\n[ \t]+", " ");
        Matcher m = Pattern.compile("(?im)^" + Pattern.quote(name) + ":[ \t]*(.*?)\r?$").matcher(unfolded);
        return m.find() ? m.group(1).trim() : "";
    }

    static String words(String raw) {
        String s = raw.replaceAll("\\?=\\s+=\\?", "?==?");
        Matcher m = WORD.matcher(s);
        StringBuilder out = new StringBuilder();
        int end = 0;
        while (m.find()) {
            out.append(text(s.substring(end, m.start())));
            byte[] data = m.group(2).equalsIgnoreCase("B")
                ? base64(m.group(3))
                : quoted(m.group(3).replace('_', ' '));
            out.append(new String(data, charset(m.group(1))));
            end = m.end();
        }
        return out.append(text(s.substring(end))).toString();
    }

    static String snippet(String headers, String body) {
        String s = part(headers, body, 0).replaceAll("(?m)^>.*$", "").replaceAll("\\s+", " ").trim();
        return s.length() > 300 ? s.substring(0, 300) + "…" : s;
    }

    private static String part(String headers, String body, int depth) {
        String type = header(headers, "Content-Type");
        String lower = type.toLowerCase(java.util.Locale.ROOT);
        if (lower.startsWith("multipart/") && depth < 4) {
            Matcher b = Pattern.compile("(?i)boundary=\"?([^\";]+)").matcher(type);
            if (!b.find()) return "";
            String html = "";
            String[] parts = body.split(Pattern.quote("--" + b.group(1)));
            int maxParts = Math.min(parts.length, 40);
            for (int i = 1; i < maxParts; i++) {
                String p = parts[i].replaceFirst("^\r?\n", "");
                String[] split = p.split("\r?\n\r?\n", 2);
                if (split.length < 2 || header(split[0], "Content-Disposition").toLowerCase(java.util.Locale.ROOT).startsWith("attachment")) continue;
                String found = part(split[0], split[1], depth + 1);
                if (found.trim().isEmpty()) continue;
                String partType = header(split[0], "Content-Type").toLowerCase(java.util.Locale.ROOT);
                if (!partType.startsWith("text/html")) return found;
                html = found;
            }
            return html;
        }
        if (!lower.isEmpty() && !lower.startsWith("text/")) return "";
        String encoding = header(headers, "Content-Transfer-Encoding");
        byte[] data = encoding.equalsIgnoreCase("base64") ? base64(body)
            : encoding.equalsIgnoreCase("quoted-printable") ? quoted(body)
            : body.getBytes(StandardCharsets.ISO_8859_1);
        Matcher c = Pattern.compile("(?i)charset=\"?([^\";\\s]+)").matcher(type);
        String result = new String(data, charset(c.find() ? c.group(1) : "UTF-8"));
        if (lower.startsWith("text/html")) {
            result = result.replaceAll("(?is)<(style|script|head)[^>]*>.*?(</\\1>|$)", " ")
                .replaceAll("(?s)<[^>]*>?", " ")
                .replace("&nbsp;", " ").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
                .replaceAll("&#?\\w+;", " ");
        }
        return result;
    }

    private static String text(String latin1) {
        return new String(latin1.getBytes(StandardCharsets.ISO_8859_1), StandardCharsets.UTF_8);
    }

    private static Charset charset(String name) {
        try {
            return Charset.forName(name);
        } catch (Exception e) {
            return StandardCharsets.UTF_8;
        }
    }

    private static byte[] base64(String s) {
        String clean = s.replaceAll("[^A-Za-z0-9+/]", "");
        clean = clean.substring(0, clean.length() - clean.length() % 4);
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
