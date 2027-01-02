package de.fokusmail.mail;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import java.io.BufferedInputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.SSLSocket;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Handles Android notification actions (Als gelesen, Archivieren, Löschen) directly over TLS 1.2+
 * using Keystore-encrypted credentials. Strictly non-exported (internal PendingIntents only).
 */
public class FokusMailNotificationActionReceiver extends BroadcastReceiver {

    public static final String ACTION_MARK_READ = "de.fokusmail.mail.ACTION_MARK_READ";
    public static final String ACTION_ARCHIVE = "de.fokusmail.mail.ACTION_ARCHIVE";
    public static final String ACTION_DELETE = "de.fokusmail.mail.ACTION_DELETE";
    public static final String EXTRA_NOTIFICATION_ID = "fm_notification_id";

    private static final Pattern LIST_NAME_QUOTED = Pattern.compile("\"((?:\\\\.|[^\"\\\\])*)\"\\s*$");
    private static final Pattern LIST_NAME_UNQUOTED = Pattern.compile("\\s([^\\s\"]+)\\s*$");

    @Override
    public void onReceive(final Context context, final Intent intent) {
        if (context == null || intent == null) return;
        final String action = intent.getAction();
        if (!ACTION_MARK_READ.equals(action)
            && !ACTION_ARCHIVE.equals(action)
            && !ACTION_DELETE.equals(action)) {
            return;
        }
        final String accountId = intent.getStringExtra(FokusMailSyncJobService.EXTRA_ACCOUNT);
        final String uidStr = intent.getStringExtra(FokusMailSyncJobService.EXTRA_UID);
        final int notificationId = intent.getIntExtra(EXTRA_NOTIFICATION_ID, 0);
        if (accountId == null || uidStr == null || !uidStr.matches("^\\d{1,10}$")) return;

        final PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                executeAction(context.getApplicationContext(), action, accountId, uidStr);
            } catch (Exception ignored) {
                // Swallow silently; next sync reconciles server state
            } finally {
                if (notificationId != 0) {
                    NotificationManager nm =
                        (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                    if (nm != null) nm.cancel(notificationId);
                }
                pending.finish();
            }
        }).start();
    }

    private static void executeAction(Context ctx, String action, String accountId, String uid) {
        SharedPreferences prefs =
            ctx.getSharedPreferences(FokusMailSyncJobService.PREFS_NAME, Context.MODE_PRIVATE);
        String enc = prefs.getString(FokusMailSyncJobService.KEY_ACCOUNTS_ENC, "");
        if (enc == null || enc.isEmpty()) return;
        String json = FokusMailSyncJobService.decryptWithKeystore(enc);
        if (json == null || json.isEmpty()) return;

        JSONObject targetAcc = null;
        try {
            // Support notifications posted before the background configuration migration.
            JSONArray arr = json.trim().startsWith("[") ? new JSONArray(json) : new JSONObject(json).getJSONArray("accounts");
            for (int i = 0; i < arr.length(); i++) {
                JSONObject item = arr.optJSONObject(i);
                if (item != null && accountId.equals(item.optString("id", ""))) {
                    targetAcc = item;
                    break;
                }
            }
        } catch (Exception e) {
            return;
        }
        if (targetAcc == null) return;

        String host = targetAcc.optString("host", "").trim().toLowerCase(Locale.ROOT);
        int port = targetAcc.optInt("port", 993);
        String username = targetAcc.optString("username", "");
        String password = targetAcc.optString("password", "");
        if (!FokusMailSyncJobService.isValidPublicHostname(host) || port != 993
            || username.isEmpty() || password.isEmpty()
            || FokusMailSyncJobService.hasControlChars(username)
            || FokusMailSyncJobService.hasControlChars(password)) {
            return;
        }

        SSLSocket socket = null;
        try {
            socket = FokusMailSyncJobService.openVerifiedTlsSocket(host, port);

            BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
            OutputStream out = socket.getOutputStream();
            if (FokusMailSyncJobService.readLine(in) == null) return;

            FokusMailSyncJobService.writeCmd(
                out,
                "N1 LOGIN " + FokusMailSyncJobService.escapeImap(username)
                    + " " + FokusMailSyncJobService.escapeImap(password)
            );
            if (!FokusMailSyncJobService.waitOk(in, "N1", null)) return;

            List<String> capLines = new ArrayList<>();
            FokusMailSyncJobService.writeCmd(out, "N1C CAPABILITY");
            FokusMailSyncJobService.waitOk(in, "N1C", capLines);
            StringBuilder capsBuf = new StringBuilder();
            for (String line : capLines) {
                capsBuf.append(' ').append(line.toUpperCase(Locale.ROOT));
            }
            String caps = capsBuf.toString();
            boolean hasMove = caps.contains(" MOVE");
            boolean hasUidPlus = caps.contains(" UIDPLUS");

            FokusMailSyncJobService.writeCmd(out, "N2 SELECT \"INBOX\"");
            if (!FokusMailSyncJobService.waitOk(in, "N2", null)) return;

            if (ACTION_MARK_READ.equals(action)) {
                FokusMailSyncJobService.writeCmd(out, "N3 UID STORE " + uid + " +FLAGS.SILENT (\\Seen)");
                FokusMailSyncJobService.waitOk(in, "N3", null);
            } else {
                List<String> listLines = new ArrayList<>();
                FokusMailSyncJobService.writeCmd(out, "N3 LIST \"\" \"*\"");
                FokusMailSyncJobService.waitOk(in, "N3", listLines);
                boolean isArchive = ACTION_ARCHIVE.equals(action);
                String dest = findTargetMailbox(listLines, isArchive);
                if (dest != null && !dest.isEmpty()) {
                    if (hasMove) {
                        FokusMailSyncJobService.writeCmd(
                            out,
                            "N4 UID MOVE " + uid + " " + FokusMailSyncJobService.escapeImap(dest)
                        );
                        FokusMailSyncJobService.waitOk(in, "N4", null);
                    } else {
                        FokusMailSyncJobService.writeCmd(
                            out,
                            "N4 UID COPY " + uid + " " + FokusMailSyncJobService.escapeImap(dest)
                        );
                        if (FokusMailSyncJobService.waitOk(in, "N4", null)) {
                            FokusMailSyncJobService.writeCmd(out, "N5 UID STORE " + uid + " +FLAGS.SILENT (\\Deleted)");
                            if (FokusMailSyncJobService.waitOk(in, "N5", null) && hasUidPlus) {
                                // Only remove this exact UID; never run bare EXPUNGE which wipes other \Deleted mails
                                FokusMailSyncJobService.writeCmd(out, "N6 UID EXPUNGE " + uid);
                                FokusMailSyncJobService.waitOk(in, "N6", null);
                            }
                        }
                    }
                } else if (!isArchive) {
                    FokusMailSyncJobService.writeCmd(out, "N4 UID STORE " + uid + " +FLAGS.SILENT (\\Deleted)");
                    if (FokusMailSyncJobService.waitOk(in, "N4", null) && hasUidPlus) {
                        FokusMailSyncJobService.writeCmd(out, "N5 UID EXPUNGE " + uid);
                        FokusMailSyncJobService.waitOk(in, "N5", null);
                    }
                }
            }
            try {
                FokusMailSyncJobService.writeCmd(out, "Z99 LOGOUT");
            } catch (Exception ignored) {
                // ignore logout error
            }
        } catch (Exception ignored) {
            // ignore transient network failure
        } finally {
            try {
                if (socket != null) socket.close();
            } catch (Exception ignored) {
                // ignore close error
            }
        }
    }

    private static String findTargetMailbox(List<String> lines, boolean wantArchive) {
        String specialFlag = wantArchive ? "\\archive" : "\\trash";
        String[] fallbackNames = wantArchive
            ? new String[] {"archive", "archiv", "all mail"}
            : new String[] {"trash", "papierkorb", "gelöscht", "deleted", "deleted items"};

        String nameFallback = null;
        for (String line : lines) {
            if (!line.toUpperCase(Locale.ROOT).startsWith("* LIST ")) continue;
            String lower = line.toLowerCase(Locale.ROOT);
            String name = extractMailboxName(line);
            if (name == null || name.isEmpty() || "inbox".equalsIgnoreCase(name)) continue;
            if (lower.contains(specialFlag)) return name;
            if (nameFallback == null) {
                String base = name.toLowerCase(Locale.ROOT);
                int slash = Math.max(base.lastIndexOf('/'), base.lastIndexOf('.'));
                if (slash >= 0) base = base.substring(slash + 1);
                for (String candidate : fallbackNames) {
                    if (base.equals(candidate)) {
                        nameFallback = name;
                        break;
                    }
                }
            }
        }
        return nameFallback;
    }

    private static String extractMailboxName(String listLine) {
        Matcher q = LIST_NAME_QUOTED.matcher(listLine);
        if (q.find()) {
            String unescaped = q.group(1).replace("\\\"", "\"").replace("\\\\", "\\");
            return FokusMailSyncJobService.hasControlChars(unescaped) ? null : unescaped;
        }
        Matcher u = LIST_NAME_UNQUOTED.matcher(listLine);
        if (u.find()) {
            String raw = u.group(1);
            return FokusMailSyncJobService.hasControlChars(raw) ? null : raw;
        }
        return null;
    }
}
