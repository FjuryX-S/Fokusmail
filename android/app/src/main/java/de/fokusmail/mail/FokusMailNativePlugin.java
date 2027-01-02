package de.fokusmail.mail;

import android.Manifest;
import android.app.Activity;
import android.app.KeyguardManager;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Base64;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.UserNotAuthenticatedException;
import android.security.keystore.KeyExpiredException;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.AEADBadTagException;
import javax.crypto.spec.GCMParameterSpec;
import java.security.KeyStore;
import java.security.GeneralSecurityException;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.fragment.app.FragmentActivity;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.net.URLEncoder;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;
import javax.net.ssl.HostnameVerifier;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SNIHostName;
import javax.net.ssl.SNIServerName;
import javax.net.ssl.SSLHandshakeException;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLPeerUnverifiedException;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * Native direct device-to-mailserver TLS IMAP/SMTP plugin for FokusMail.
 * Connects directly over TLS 1.2+ with zero third-party relay server,
 * zero credential persistence, and zero logging of passwords or bodies.
 */
@CapacitorPlugin(name = "FokusMailNative")
public class FokusMailNativePlugin extends Plugin {

    private static final int CONNECT_TIMEOUT_MS = 10_000;
    private static final int READ_TIMEOUT_MS = 25_000;
    private static final int MAX_LINE_BYTES = 262_144;
    private static final int MAX_FETCH_LIMIT = 100;
    private static final int DEFAULT_FETCH_LIMIT = 50;
    private static final int BODY_PEEK_BYTES = 262_144;
    private static final Charset WINDOWS_1252 = Charset.forName("windows-1252");

    private static final Pattern HOSTNAME_PATTERN = Pattern.compile(
        "^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\\.)+[a-zA-Z]{2,63}$"
    );
    private static final Pattern EMAIL_PATTERN = Pattern.compile(
        "^[^\\s@<>\\r\\n]+@[^\\s@<>\\r\\n]+\\.[^\\s@<>\\r\\n]{2,}$"
    );
    private static final Pattern UID_PATTERN = Pattern.compile("^\\d{1,10}$");
    private static final Pattern COPYUID_PATTERN =
        Pattern.compile("\\[COPYUID\\s+\\d+\\s+\\d+\\s+(\\d+)\\]", Pattern.CASE_INSENSITIVE);
    private static final Pattern NOT_FOUND_PATTERN = Pattern.compile(
        "\\b(NONEXISTENT|no such message|not found|invalid messageset|no matching messages)\\b",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern CONTROL_CHARS = Pattern.compile("[\\r\\n\\u0000-\\u001f\\u007f]");
    private static final Pattern LITERAL_LEN_PATTERN = Pattern.compile("\\{(\\d+)\\}$");
    private static final Pattern STATUS_MESSAGES_PATTERN = Pattern.compile("MESSAGES\\s+(\\d+)", Pattern.CASE_INSENSITIVE);
    private static final Pattern STATUS_UNSEEN_PATTERN = Pattern.compile("UNSEEN\\s+(\\d+)", Pattern.CASE_INSENSITIVE);
    private static final Pattern SMTP_CODE_PATTERN = Pattern.compile("^(\\d{3})(\\s|$)");
    private static final Pattern UID_DIGITS_PATTERN = Pattern.compile("\\b(\\d+)\\b");
    private static final Pattern FETCH_START_PATTERN = Pattern.compile("^\\*\\s+\\d+\\s+FETCH\\s*\\(", Pattern.CASE_INSENSITIVE);
    private static final Pattern LIST_LINE_PATTERN = Pattern.compile(
        "^\\*\\s+LIST\\s+\\(([^)]*)\\)\\s+(?:NIL|\"((?:[^\"\\\\]|\\\\.)*)\")\\s+(?:\"((?:[^\"\\\\]|\\\\.)*)\"|(\\S+))\\s*$",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern UID_ATTR_PATTERN = Pattern.compile("\\bUID\\s+(\\d+)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern FLAGS_ATTR_PATTERN = Pattern.compile("\\bFLAGS\\s*\\(([^)]*)\\)", Pattern.CASE_INSENSITIVE);
    private static final Pattern SAFE_KEYWORD_PATTERN = Pattern.compile("^\\$?[A-Za-z0-9._-]{1,64}$");
    private static final Pattern RFC_MSG_ID_PATTERN = Pattern.compile("^<[^\\s<>\\r\\n]{1,250}>$");
    private static final long MAX_DISCARD_LITERAL_BYTES = 50_000_000L;

    private static String sanitizeRfcMessageId(String raw) {
        if (raw == null) return "";
        String t = raw.trim();
        if (t.isEmpty() || CONTROL_CHARS.matcher(t).find()) return "";
        if (!t.startsWith("<")) t = "<" + t;
        if (!t.endsWith(">")) t = t + ">";
        return RFC_MSG_ID_PATTERN.matcher(t).matches() ? t : "";
    }

    private static List<String> sanitizeRfcReferences(JSArray rawArr, String rawStr) {
        List<String> out = new ArrayList<>();
        if (rawArr != null) {
            for (int i = 0; i < rawArr.length() && out.size() < 20; i++) {
                String id = sanitizeRfcMessageId(rawArr.optString(i, ""));
                if (!id.isEmpty() && !out.contains(id)) out.add(id);
            }
        } else if (rawStr != null && !rawStr.trim().isEmpty()) {
            for (String token : rawStr.trim().split("\\s+")) {
                if (out.size() >= 20) break;
                String id = sanitizeRfcMessageId(token);
                if (!id.isEmpty() && !out.contains(id)) out.add(id);
            }
        }
        return out;
    }

    private static int compareNumericUidsDesc(String a, String b) {
        String na = a.replaceFirst("^0+", "");
        String nb = b.replaceFirst("^0+", "");
        if (na.isEmpty()) na = "0";
        if (nb.isEmpty()) nb = "0";
        if (nb.length() != na.length()) return Integer.compare(nb.length(), na.length());
        return nb.compareTo(na);
    }

    private static String joinSafeKeywords(org.json.JSONArray arr) {
        if (arr == null || arr.length() == 0) return "";
        StringBuilder sb = new StringBuilder();
        int count = 0;
        for (int i = 0; i < arr.length() && count < 12; i++) {
            String raw = arr.optString(i, "").trim();
            if (!SAFE_KEYWORD_PATTERN.matcher(raw).matches()) continue;
            if (sb.length() > 0) sb.append(' ');
            sb.append(raw);
            count++;
        }
        return sb.toString();
    }

    private static boolean isSystemImapFlag(String lower) {
        return lower.equals("\\seen")
            || lower.equals("\\answered")
            || lower.equals("\\flagged")
            || lower.equals("\\deleted")
            || lower.equals("\\draft")
            || lower.equals("\\recent");
    }

    private final ExecutorService executor = Executors.newCachedThreadPool();

    @Override
    protected void handleOnDestroy() {
        executor.shutdownNow();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void setSystemBarTheme(final PluginCall call) {
        final boolean isDark = call.getBoolean("isDark", false);
        final Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            if (activity instanceof MainActivity) {
                ((MainActivity) activity).applySystemBarAppearance(isDark);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void setCanGoBack(final PluginCall call) {
        final boolean canGoBack = call.getBoolean("canGoBack", false);
        final Activity activity = getActivity();
        if (activity == null) {
            call.resolve();
            return;
        }
        activity.runOnUiThread(() -> {
            if (activity instanceof MainActivity) {
                ((MainActivity) activity).setCanGoBack(canGoBack);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void getSystemPermissionsStatus(final PluginCall call) {
        final Context ctx = getContext();
        JSObject ret = new JSObject();
        ret.put("apiLevel", Build.VERSION.SDK_INT);
        if (ctx == null) {
            ret.put("notifications", "default");
            ret.put("ignoringBatteryOptimizations", false);
            call.resolve(ret);
            return;
        }

        boolean enabledInManager = NotificationManagerCompat.from(ctx).areNotificationsEnabled();
        String notifState;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            int perm = ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS);
            if (perm == PackageManager.PERMISSION_GRANTED && enabledInManager) {
                notifState = "granted";
            } else if (!enabledInManager && perm == PackageManager.PERMISSION_GRANTED) {
                notifState = "denied";
            } else if (perm == PackageManager.PERMISSION_DENIED) {
                Activity activity = getActivity();
                boolean shouldShowRationale =
                    activity != null &&
                    androidx.core.app.ActivityCompat.shouldShowRequestPermissionRationale(
                        activity,
                        Manifest.permission.POST_NOTIFICATIONS
                    );
                notifState = shouldShowRationale ? "denied" : "default";
            } else {
                notifState = "default";
            }
        } else {
            notifState = enabledInManager ? "granted" : "denied";
        }

        boolean ignoringBattery = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                ignoringBattery = pm.isIgnoringBatteryOptimizations(ctx.getPackageName());
            }
        }

        ret.put("notifications", notifState);
        ret.put("ignoringBatteryOptimizations", ignoringBattery);
        call.resolve(ret);
    }

    @PluginMethod
    public void openNotificationSettings(final PluginCall call) {
        final Context ctx = getContext();
        if (ctx == null) {
            call.resolve();
            return;
        }
        try {
            Intent intent = new Intent();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent.setAction(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                intent.putExtra(Settings.EXTRA_APP_PACKAGE, ctx.getPackageName());
            } else {
                intent.setAction(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.fromParts("package", ctx.getPackageName(), null));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                fallback.setData(Uri.fromParts("package", ctx.getPackageName(), null));
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(fallback);
            } catch (Exception ignored) {
                // ignore if system settings unavailable
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void openBatterySettings(final PluginCall call) {
        final Context ctx = getContext();
        if (ctx == null) {
            call.resolve();
            return;
        }
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                intent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
            } else {
                intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.fromParts("package", ctx.getPackageName(), null));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                fallback.setData(Uri.fromParts("package", ctx.getPackageName(), null));
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(fallback);
            } catch (Exception ignored) {
                // ignore if system settings unavailable
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void verifyImap(final PluginCall call) {
        final String host = trimLower(call.getString("host", ""));
        final int port = call.getInt("port", 993);
        final String username = safeTrim(call.getString("username", ""));
        final String password = call.getString("password", "");

        if (!isValidPublicHostname(host)) {
            resolveError(call, "INVALID_HOST", "Ungültiger oder blockierter IMAP-Server-Hostname.");
            return;
        }
        if (port != 993) {
            resolveError(call, "INVALID_PORT", "Aus Sicherheitsgründen wird für IMAP nur SSL/TLS über Port 993 unterstützt.");
            return;
        }
        if (!isValidCredential(username, 254) || !isValidCredential(password, 256)) {
            resolveError(call, "INVALID_CREDENTIALS", "Bitte gib gültige Anmeldedaten ohne Steuerzeichen ein.");
            return;
        }

        executor.execute(() -> {
            SSLSocket socket = null;
            try {
                InetAddress targetIp = resolvePublicIp(host);
                socket = createVerifiedTlsSocket(targetIp, host, port);
                BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
                OutputStream out = socket.getOutputStream();

                String greeting = readLineCrlf(in);
                if (greeting == null || !greeting.toUpperCase(Locale.ROOT).startsWith("* OK")) {
                    if (greeting == null || !greeting.toUpperCase(Locale.ROOT).startsWith("* PREAUTH")) {
                        resolveError(call, "CONNECT_FAILED", "Der IMAP-Server hat die Verbindung abgelehnt.");
                        return;
                    }
                }

                sendCommand(out, "A1 LOGIN " + escapeImapQuoted(username) + " " + escapeImapQuoted(password));
                ImapCommandResult loginRes = readImapUntilTag(in, "A1");
                if (!loginRes.ok) {
                    resolveError(
                        call,
                        loginRes.authRejected ? "AUTH_FAILED" : "CONNECT_FAILED",
                        "Anmeldung abgelehnt. Bitte prüfe Benutzername und Passwort (bei 2FA ein App-Passwort verwenden)."
                    );
                    return;
                }

                sendCommand(out, "A2 STATUS INBOX (MESSAGES UNSEEN)");
                ImapCommandResult statusRes = readImapUntilTag(in, "A2");
                int inboxTotal = -1;
                int inboxUnseen = -1;
                for (String line : statusRes.untaggedLines) {
                    if (line.toUpperCase(Locale.ROOT).startsWith("* STATUS")) {
                        Matcher mm = STATUS_MESSAGES_PATTERN.matcher(line);
                        if (mm.find()) {
                            inboxTotal = parseIntSafe(mm.group(1), -1);
                        }
                        Matcher um = STATUS_UNSEEN_PATTERN.matcher(line);
                        if (um.find()) {
                            inboxUnseen = parseIntSafe(um.group(1), -1);
                        }
                    }
                }

                try {
                    sendCommand(out, "A9 LOGOUT");
                } catch (IOException ignored) {
                    // ignore logout write error
                }

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("code", "OK");
                ret.put("message", "Direkte TLS-IMAP-Anmeldung erfolgreich bestätigt.");
                if (inboxTotal >= 0) ret.put("inboxTotal", inboxTotal);
                if (inboxUnseen >= 0) ret.put("inboxUnseen", inboxUnseen);
                call.resolve(ret);
            } catch (BlockedHostException e) {
                resolveError(call, "BLOCKED_IP", e.getMessage());
            } catch (SSLHandshakeException | SSLPeerUnverifiedException e) {
                resolveError(call, "CONNECT_FAILED", "TLS-Zertifikat des IMAP-Servers ist ungültig oder nicht vertrauenswürdig.");
            } catch (IOException e) {
                resolveError(call, "CONNECT_FAILED", "Verbindung zum IMAP-Server fehlgeschlagen. Prüfe Hostnamen, Internet und Port 993.");
            } catch (Exception e) {
                resolveError(call, "CONNECT_FAILED", "Unbekannter Fehler bei der IMAP-Verbindung.");
            } finally {
                closeQuietly(socket);
            }
        });
    }

    @PluginMethod
    public void verifySmtp(final PluginCall call) {
        final String host = trimLower(call.getString("host", ""));
        final int port = call.getInt("port", 465);
        final String username = safeTrim(call.getString("username", ""));
        final String password = call.getString("password", "");

        if (!isValidPublicHostname(host)) {
            resolveError(call, "INVALID_HOST", "Ungültiger oder blockierter SMTP-Server-Hostname.");
            return;
        }
        if (port != 465 && port != 587) {
            resolveError(call, "INVALID_PORT", "Für SMTP werden nur Port 465 (SSL/TLS) und Port 587 (STARTTLS) unterstützt.");
            return;
        }
        if (!isValidCredential(username, 254) || !isValidCredential(password, 256)) {
            resolveError(call, "INVALID_CREDENTIALS", "Bitte gib gültige Anmeldedaten ohne Steuerzeichen ein.");
            return;
        }

        executor.execute(() -> {
            Socket socket = null;
            boolean dataTerminatorFlushed = false;
            try {
                SmtpSession session = openAuthenticatedSmtp(host, port, username, password);
                socket = session.socket;
                try {
                    sendCommand(session.out, "QUIT");
                } catch (IOException ignored) {
                    // ignore quit error
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("code", "OK");
                ret.put("message", "Direkte TLS-SMTP-Anmeldung erfolgreich bestätigt.");
                call.resolve(ret);
            } catch (BlockedHostException e) {
                resolveError(call, "BLOCKED_IP", e.getMessage());
            } catch (SmtpAuthException e) {
                resolveError(call, "AUTH_FAILED", e.getMessage());
            } catch (SSLHandshakeException | SSLPeerUnverifiedException e) {
                resolveError(call, "CONNECT_FAILED", "TLS-Zertifikat des SMTP-Servers ist ungültig oder nicht vertrauenswürdig.");
            } catch (IOException e) {
                resolveError(call, "CONNECT_FAILED", "Verbindung zum SMTP-Server fehlgeschlagen. Prüfe Hostnamen und Port (465/587).");
            } catch (Exception e) {
                resolveError(call, "CONNECT_FAILED", e.getMessage() != null ? e.getMessage() : "SMTP-Prüfung fehlgeschlagen.");
            } finally {
                closeQuietly(socket);
            }
        });
    }

    /**
     * Lists all mailboxes (IMAP LIST) with their attributes (\\Sent, \\Drafts, ...) so the app can
     * offer a choice of folders to synchronize. Read-only; never changes anything on the server.
     */
    @PluginMethod
    public void listFolders(final PluginCall call) {
        final String host = trimLower(call.getString("host", ""));
        final int port = call.getInt("port", 993);
        final String username = safeTrim(call.getString("username", ""));
        final String password = call.getString("password", "");

        if (!isValidPublicHostname(host)) {
            resolveError(call, "INVALID_HOST", "Ungültiger oder blockierter IMAP-Server-Hostname.");
            return;
        }
        if (port != 993) {
            resolveError(call, "INVALID_PORT", "Für den Mailabruf wird nur IMAP SSL/TLS über Port 993 unterstützt.");
            return;
        }
        if (!isValidCredential(username, 254) || !isValidCredential(password, 256)) {
            resolveError(call, "INVALID_CREDENTIALS", "Ungültige Anmeldedaten.");
            return;
        }

        executor.execute(() -> {
            SSLSocket socket = null;
            try {
                InetAddress targetIp = resolvePublicIp(host);
                socket = createVerifiedTlsSocket(targetIp, host, port);
                BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
                OutputStream out = socket.getOutputStream();

                String greeting = readLineCrlf(in);
                if (greeting == null) {
                    resolveError(call, "CONNECT_FAILED", "Keine Antwort vom IMAP-Server.");
                    return;
                }

                sendCommand(out, "A1 LOGIN " + escapeImapQuoted(username) + " " + escapeImapQuoted(password));
                ImapCommandResult loginRes = readImapUntilTag(in, "A1");
                if (!loginRes.ok) {
                    resolveError(
                        call,
                        "AUTH_FAILED",
                        "Anmeldung abgelehnt. Bitte prüfe deine gespeicherten Zugangsdaten."
                    );
                    return;
                }

                sendCommand(out, "A2 LIST \"\" \"*\"");
                ImapCommandResult listRes = readImapUntilTag(in, "A2");
                if (!listRes.ok) {
                    resolveError(call, "CONNECT_FAILED", "Die Ordnerliste konnte nicht abgerufen werden.");
                    return;
                }

                JSArray folders = new JSArray();
                for (String line : listRes.untaggedLines) {
                    Matcher m = LIST_LINE_PATTERN.matcher(line);
                    if (!m.matches()) continue;
                    String attrs = m.group(1) == null ? "" : m.group(1).trim();
                    String delimiter = m.group(2) == null ? null : unescapeImapQuoted(m.group(2));
                    String path = m.group(3) != null ? unescapeImapQuoted(m.group(3)) : m.group(4);
                    if (path == null || path.isEmpty() || path.length() > 255) continue;
                    // Folder names sent as IMAP literals ("{n}") are not supported; skip them
                    if (path.startsWith("{") && path.endsWith("}")) continue;
                    if (CONTROL_CHARS.matcher(path).find()) continue;

                    JSArray attrArray = new JSArray();
                    if (!attrs.isEmpty()) {
                        for (String a : attrs.split("\\s+")) {
                            if (!a.isEmpty()) attrArray.put(a);
                        }
                    }
                    JSObject folder = new JSObject();
                    folder.put("path", path);
                    if (delimiter != null) folder.put("delimiter", delimiter);
                    folder.put("attributes", attrArray);
                    folders.put(folder);
                }

                try {
                    sendCommand(out, "A99 LOGOUT");
                } catch (IOException ignored) {
                    // ignore logout write error
                }

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("code", "OK");
                ret.put("message", "Ordner abgerufen.");
                ret.put("folders", folders);
                call.resolve(ret);
            } catch (BlockedHostException e) {
                resolveError(call, "BLOCKED_IP", e.getMessage());
            } catch (SSLHandshakeException | SSLPeerUnverifiedException e) {
                resolveError(call, "CONNECT_FAILED", "TLS-Zertifikat des IMAP-Servers ist ungültig oder nicht vertrauenswürdig.");
            } catch (IOException e) {
                resolveError(call, "CONNECT_FAILED", "Abruf fehlgeschlagen. Prüfe Internetverbindung und Serverdaten.");
            } catch (Exception e) {
                resolveError(call, "CONNECT_FAILED", "Fehler beim Verarbeiten der Ordnerliste.");
            } finally {
                closeQuietly(socket);
            }
        });
    }

    /**
     * Creates and subscribes an IMAP mailbox directly over TLS 1.2+.
     * Treats ALREADYEXISTS gracefully as success.
     */
    @PluginMethod
    public void createFolder(final PluginCall call) {
        final String host = trimLower(call.getString("host", ""));
        final int port = call.getInt("port", 993);
        final String username = safeTrim(call.getString("username", ""));
        final String password = call.getString("password", "");
        final String mailbox = safeTrim(call.getString("mailbox", ""));

        if (!isValidPublicHostname(host)) {
            resolveError(call, "INVALID_HOST", "Ungültiger oder blockierter IMAP-Server-Hostname.");
            return;
        }
        if (port != 993) {
            resolveError(call, "INVALID_PORT", "Es wird nur IMAP SSL/TLS über Port 993 unterstützt.");
            return;
        }
        if (!isValidCredential(username, 254) || !isValidCredential(password, 256)) {
            resolveError(call, "INVALID_CREDENTIALS", "Ungültige Anmeldedaten.");
            return;
        }
        if (mailbox.isEmpty() || mailbox.length() > 255 || CONTROL_CHARS.matcher(mailbox).find() || mailbox.equalsIgnoreCase("INBOX")) {
            resolveError(call, "INVALID_MAILBOX", "Bitte gib einen gültigen Ordnernamen ein (z. B. Sonstiges).");
            return;
        }

        executor.execute(() -> {
            SSLSocket socket = null;
            try {
                InetAddress targetIp = resolvePublicIp(host);
                socket = createVerifiedTlsSocket(targetIp, host, port);
                BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
                OutputStream out = socket.getOutputStream();

                if (readLineCrlf(in) == null) {
                    resolveError(call, "CONNECT_FAILED", "Keine Antwort vom IMAP-Server.");
                    return;
                }
                sendCommand(out, "A1 LOGIN " + escapeImapQuoted(username) + " " + escapeImapQuoted(password));
                if (!readImapUntilTag(in, "A1").ok) {
                    resolveError(call, "AUTH_FAILED", "Anmeldung abgelehnt. Bitte prüfe deine gespeicherten Zugangsdaten.");
                    return;
                }
                sendCommand(out, "A2 CREATE " + escapeImapQuoted(mailbox));
                ImapCommandResult createRes = readImapUntilTagKeepTagged(in, "A2");
                boolean alreadyExists = false;
                if (!createRes.ok) {
                    String joined = String.join(" ", createRes.untaggedLines).toLowerCase(Locale.ROOT);
                    if (joined.contains("alreadyexists") || joined.contains("already exists")) {
                        alreadyExists = true;
                    } else {
                        resolveError(call, "CONNECT_FAILED", "Der Ordner konnte auf dem Server nicht angelegt werden.");
                        return;
                    }
                }
                sendCommand(out, "A3 SUBSCRIBE " + escapeImapQuoted(mailbox));
                readImapUntilTag(in, "A3");
                sendCommand(out, "A99 LOGOUT");

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("code", "OK");
                ret.put("alreadyExists", alreadyExists);
                ret.put("message", alreadyExists ? "Ordner existiert bereits und wurde abonniert." : "Ordner wurde auf dem Server angelegt und abonniert.");
                call.resolve(ret);
            } catch (BlockedHostException e) {
                resolveError(call, "BLOCKED_IP", e.getMessage());
            } catch (SSLHandshakeException | SSLPeerUnverifiedException e) {
                resolveError(call, "CONNECT_FAILED", "TLS-Zertifikat des IMAP-Servers ist ungültig oder nicht vertrauenswürdig.");
            } catch (IOException e) {
                resolveError(call, "CONNECT_FAILED", "Anlegen fehlgeschlagen. Prüfe Internetverbindung und Serverdaten.");
            } catch (Exception e) {
                resolveError(call, "CONNECT_FAILED", "Fehler beim Anlegen des Ordners.");
            } finally {
                closeQuietly(socket);
            }
        });
    }

    /**
     * Writes local changes back to the IMAP server: read/unread, star, move and delete.
     * Expects {mailbox, actions: [{op: flags|move|delete, uid, seen?, flagged?, dest?}]}.
     */
    @PluginMethod
    public void applyActions(final PluginCall call) {
        final String host = trimLower(call.getString("host", ""));
        final int port = call.getInt("port", 993);
        final String username = safeTrim(call.getString("username", ""));
        final String password = call.getString("password", "");
        String mailboxRaw = safeTrim(call.getString("mailbox", "INBOX"));
        final String mailbox = mailboxRaw.isEmpty() ? "INBOX" : mailboxRaw;
        final JSArray actions = call.getArray("actions");

        if (!isValidPublicHostname(host)) {
            resolveError(call, "INVALID_HOST", "Ungültiger oder blockierter IMAP-Server-Hostname.");
            return;
        }
        if (port != 993) {
            resolveError(call, "INVALID_PORT", "Es wird nur IMAP SSL/TLS über Port 993 unterstützt.");
            return;
        }
        if (!isValidCredential(username, 254) || !isValidCredential(password, 256)) {
            resolveError(call, "INVALID_CREDENTIALS", "Ungültige Anmeldedaten.");
            return;
        }
        if (mailbox.length() > 255 || CONTROL_CHARS.matcher(mailbox).find()) {
            resolveError(call, "INVALID_MAILBOX", "Ungültiger Ordnername.");
            return;
        }
        if (actions == null || actions.length() == 0 || actions.length() > 200) {
            resolveError(call, "INVALID_ACTIONS", "Ungültige Aktionen.");
            return;
        }

        // Validate everything before opening a connection.
        final List<String[]> parsed = new ArrayList<>(); // {op, uid, seen, flagged, dest, addKw, removeKw}
        try {
            for (int i = 0; i < actions.length(); i++) {
                JSONObject a = actions.getJSONObject(i);
                String op = a.optString("op", "");
                String uid = a.optString("uid", "");
                if (!UID_PATTERN.matcher(uid).matches()) throw new IllegalArgumentException("uid");
                String seen = a.has("seen") ? String.valueOf(a.getBoolean("seen")) : "";
                String flagged = a.has("flagged") ? String.valueOf(a.getBoolean("flagged")) : "";
                String dest = a.optString("dest", "");
                String addKw = joinSafeKeywords(a.optJSONArray("addKeywords"));
                String removeKw = joinSafeKeywords(a.optJSONArray("removeKeywords"));
                if (op.equals("flags")) {
                    if (seen.isEmpty() && flagged.isEmpty() && addKw.isEmpty() && removeKw.isEmpty()) {
                        throw new IllegalArgumentException("flags");
                    }
                } else if (op.equals("move")) {
                    if (dest.isEmpty() || dest.length() > 255 || CONTROL_CHARS.matcher(dest).find()) {
                        throw new IllegalArgumentException("dest");
                    }
                } else if (!op.equals("delete")) {
                    throw new IllegalArgumentException("op");
                }
                parsed.add(new String[] {op, uid, seen, flagged, dest, addKw, removeKw});
            }
        } catch (Exception e) {
            resolveError(call, "INVALID_ACTIONS", "Ungültige Aktionen.");
            return;
        }

        executor.execute(() -> {
            SSLSocket socket = null;
            try {
                InetAddress targetIp = resolvePublicIp(host);
                socket = createVerifiedTlsSocket(targetIp, host, port);
                BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
                OutputStream out = socket.getOutputStream();

                if (readLineCrlf(in) == null) {
                    resolveError(call, "CONNECT_FAILED", "Keine Antwort vom IMAP-Server.");
                    return;
                }

                int tag = 1;
                sendCommand(out, "B" + tag + " LOGIN " + escapeImapQuoted(username) + " " + escapeImapQuoted(password));
                ImapCommandResult loginRes = readImapUntilTagKeepTagged(in, "B" + tag);
                if (!loginRes.ok) {
                    resolveError(call, "AUTH_FAILED", "Anmeldung abgelehnt. Bitte prüfe deine gespeicherten Zugangsdaten.");
                    return;
                }
                tag++;
                sendCommand(out, "B" + tag + " CAPABILITY");
                ImapCommandResult capRes = readImapUntilTagKeepTagged(in, "B" + tag);
                StringBuilder capText = new StringBuilder();
                for (String l : loginRes.untaggedLines) capText.append(l).append(' ');
                for (String l : capRes.untaggedLines) capText.append(l).append(' ');
                String capUpper = capText.toString().toUpperCase(Locale.ROOT);
                final boolean hasMove = Pattern.compile("\\bMOVE\\b").matcher(capUpper).find();
                final boolean hasUidPlus = Pattern.compile("\\bUIDPLUS\\b").matcher(capUpper).find();

                tag++;
                sendCommand(out, "B" + tag + " SELECT " + escapeImapQuoted(mailbox));
                ImapCommandResult selRes = readImapUntilTagKeepTagged(in, "B" + tag);
                if (!selRes.ok) {
                    resolveError(call, "MAILBOX_FAILED", "Der Ordner konnte nicht geöffnet werden.");
                    return;
                }

                JSArray results = new JSArray();
                for (String[] a : parsed) {
                    String op = a[0];
                    String uid = a[1];
                    List<String> cmds = new ArrayList<>();
                    if (op.equals("flags")) {
                        if (!a[2].isEmpty()) {
                            cmds.add("UID STORE " + uid + (a[2].equals("true") ? " +" : " -") + "FLAGS.SILENT (\\Seen)");
                        }
                        if (!a[3].isEmpty()) {
                            cmds.add("UID STORE " + uid + (a[3].equals("true") ? " +" : " -") + "FLAGS.SILENT (\\Flagged)");
                        }
                        if (!a[5].isEmpty()) {
                            cmds.add("UID STORE " + uid + " +FLAGS.SILENT (" + a[5] + ")");
                        }
                        if (!a[6].isEmpty()) {
                            cmds.add("UID STORE " + uid + " -FLAGS.SILENT (" + a[6] + ")");
                        }
                    } else if (op.equals("move")) {
                        if (hasMove) {
                            cmds.add("UID MOVE " + uid + " " + escapeImapQuoted(a[4]));
                        } else {
                            cmds.add("UID COPY " + uid + " " + escapeImapQuoted(a[4]));
                            cmds.add("UID STORE " + uid + " +FLAGS.SILENT (\\Deleted)");
                            // Without UIDPLUS a plain EXPUNGE would also remove other \\Deleted mails -> skip.
                            if (hasUidPlus) cmds.add("UID EXPUNGE " + uid);
                        }
                    } else {
                        cmds.add("UID STORE " + uid + " +FLAGS.SILENT (\\Deleted)");
                        if (hasUidPlus) cmds.add("UID EXPUNGE " + uid);
                    }

                    boolean ok = true;
                    boolean notFound = false;
                    String newUid = null;
                    for (String cmd : cmds) {
                        tag++;
                        String t = "B" + tag;
                        sendCommand(out, t + " " + cmd);
                        ImapCommandResult r = readImapUntilTagKeepTagged(in, t);
                        for (String l : r.untaggedLines) {
                            Matcher cu = COPYUID_PATTERN.matcher(l);
                            if (cu.find()) newUid = cu.group(1);
                            if (NOT_FOUND_PATTERN.matcher(l).find()) notFound = true;
                        }
                        if (!r.ok) {
                            ok = false;
                            break;
                        }
                    }
                    JSObject item = new JSObject();
                    item.put("uid", uid);
                    item.put("ok", ok);
                    if (newUid != null) item.put("newUid", newUid);
                    item.put("code", ok ? "OK" : (notFound ? "NOT_FOUND" : "FAILED"));
                    results.put(item);
                }

                try {
                    sendCommand(out, "Z99 LOGOUT");
                } catch (IOException ignored) {
                    // ignore logout write error
                }

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("code", "OK");
                ret.put("message", "Änderungen übertragen.");
                ret.put("results", results);
                call.resolve(ret);
            } catch (BlockedHostException e) {
                resolveError(call, "BLOCKED_IP", e.getMessage());
            } catch (SSLHandshakeException | SSLPeerUnverifiedException e) {
                resolveError(call, "CONNECT_FAILED", "TLS-Zertifikat des IMAP-Servers ist ungültig oder nicht vertrauenswürdig.");
            } catch (IOException e) {
                resolveError(call, "CONNECT_FAILED", "Verbindung zum IMAP-Server fehlgeschlagen.");
            } catch (Exception e) {
                resolveError(call, "CONNECT_FAILED", "Fehler beim Ändern auf dem Server.");
            } finally {
                closeQuietly(socket);
            }
        });
    }

    /**
     * Read-only IMAP flag/existence check for already loaded UIDs (two-way sync).
     * Expects {host, port, username, password, mailbox, uids: string[]}.
     */
    @PluginMethod
    public void syncFlags(final PluginCall call) {
        final String host = trimLower(call.getString("host", ""));
        final int port = call.getInt("port", 993);
        final String username = safeTrim(call.getString("username", ""));
        final String password = call.getString("password", "");
        String mailboxRaw = safeTrim(call.getString("mailbox", "INBOX"));
        final String mailbox = mailboxRaw.isEmpty() ? "INBOX" : mailboxRaw;
        final JSArray rawUids = call.getArray("uids");

        if (!isValidPublicHostname(host)) {
            resolveError(call, "INVALID_HOST", "Ungültiger oder blockierter IMAP-Server-Hostname.");
            return;
        }
        if (port != 993) {
            resolveError(call, "INVALID_PORT", "Es wird nur IMAP SSL/TLS über Port 993 unterstützt.");
            return;
        }
        if (!isValidCredential(username, 254) || !isValidCredential(password, 256)) {
            resolveError(call, "INVALID_CREDENTIALS", "Ungültige Anmeldedaten.");
            return;
        }
        if (mailbox.isEmpty() || mailbox.length() > 255 || CONTROL_CHARS.matcher(mailbox).find()) {
            resolveError(call, "INVALID_MAILBOX", "Ungültiger Ordnername.");
            return;
        }

        final Set<String> uidSet = new LinkedHashSet<>();
        if (rawUids != null) {
            int maxScan = Math.min(rawUids.length(), 1000);
            for (int i = 0; i < maxScan && uidSet.size() < 500; i++) {
                String uid = rawUids.optString(i, "").trim();
                if (UID_PATTERN.matcher(uid).matches()) {
                    uidSet.add(uid);
                }
            }
        }
        final List<String> uidList = new ArrayList<>(uidSet);

        executor.execute(() -> {
            SSLSocket socket = null;
            try {
                InetAddress targetIp = resolvePublicIp(host);
                socket = createVerifiedTlsSocket(targetIp, host, port);
                BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
                OutputStream out = socket.getOutputStream();

                if (readLineCrlf(in) == null) {
                    resolveError(call, "CONNECT_FAILED", "Keine Antwort vom IMAP-Server.");
                    return;
                }

                sendCommand(out, "S1 LOGIN " + escapeImapQuoted(username) + " " + escapeImapQuoted(password));
                ImapCommandResult loginRes = readImapUntilTagKeepTagged(in, "S1");
                if (!loginRes.ok) {
                    resolveError(call, "AUTH_FAILED", "Anmeldung abgelehnt. Bitte prüfe deine gespeicherten Zugangsdaten.");
                    return;
                }

                sendCommand(out, "S2 EXAMINE " + escapeImapQuoted(mailbox));
                ImapCommandResult exRes = readImapUntilTagKeepTagged(in, "S2");
                if (!exRes.ok) {
                    resolveError(call, "MAILBOX_NOT_FOUND", "Der Ordner wurde auf dem Server nicht gefunden.");
                    return;
                }

                String uidValidity = null;
                for (String line : exRes.untaggedLines) {
                    Matcher vm = Pattern.compile("\\[UIDVALIDITY\\s+(\\d+)\\]", Pattern.CASE_INSENSITIVE).matcher(line);
                    if (vm.find()) uidValidity = vm.group(1);
                }
                JSArray states = new JSArray();
                Set<String> seenUids = new HashSet<>();
                int tagNum = 3;
                final int chunkSize = 200;
                for (int start = 0; start < uidList.size(); start += chunkSize) {
                    int end = Math.min(uidList.size(), start + chunkSize);
                    StringBuilder joined = new StringBuilder();
                    for (int i = start; i < end; i++) {
                        if (i > start) joined.append(',');
                        joined.append(uidList.get(i));
                    }
                    String tag = "S" + (tagNum++);
                    sendCommand(out, tag + " UID FETCH " + joined + " (UID FLAGS)");
                    ImapCommandResult fetchRes = readImapUntilTagKeepTagged(in, tag);
                    if (!fetchRes.ok) {
                        resolveError(call, "CONNECT_FAILED", "Statusabgleich fehlgeschlagen.");
                        return;
                    }
                    for (String line : fetchRes.untaggedLines) {
                        if (!FETCH_START_PATTERN.matcher(line).find()) continue;
                        Matcher um = UID_ATTR_PATTERN.matcher(line);
                        if (!um.find()) continue;
                        String uid = um.group(1);
                        if (!uidSet.contains(uid) || !seenUids.add(uid)) continue;

                        boolean seen = false;
                        boolean flagged = false;
                        JSArray keywords = new JSArray();
                        Matcher fm = FLAGS_ATTR_PATTERN.matcher(line);
                        if (fm.find()) {
                            String rawFlags = fm.group(1).trim();
                            if (!rawFlags.isEmpty()) {
                                String[] tokens = rawFlags.split("\\s+");
                                int kwCount = 0;
                                for (String tok : tokens) {
                                    if (tok.isEmpty()) continue;
                                    String lower = tok.toLowerCase(Locale.ROOT);
                                    if (lower.equals("\\seen")) {
                                        seen = true;
                                    } else if (lower.equals("\\flagged")) {
                                        flagged = true;
                                    } else if (!isSystemImapFlag(lower) && kwCount < 16 && SAFE_KEYWORD_PATTERN.matcher(tok).matches()) {
                                        keywords.put(tok);
                                        kwCount++;
                                    }
                                }
                            }
                        }

                        JSObject item = new JSObject();
                        item.put("uid", uid);
                        item.put("isRead", seen);
                        item.put("isStarred", flagged);
                        item.put("keywords", keywords);
                        states.put(item);
                    }
                }

                try {
                    sendCommand(out, "Z99 LOGOUT");
                } catch (IOException ignored) {
                    // ignore logout write error
                }

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("code", "OK");
                ret.put("complete", true);
                ret.put("message", "Status abgeglichen.");
                if (uidValidity != null) ret.put("uidValidity", uidValidity);
                ret.put("states", states);
                call.resolve(ret);
            } catch (BlockedHostException e) {
                resolveError(call, "BLOCKED_IP", e.getMessage());
            } catch (SSLHandshakeException | SSLPeerUnverifiedException e) {
                resolveError(call, "CONNECT_FAILED", "TLS-Zertifikat des IMAP-Servers ist ungültig oder nicht vertrauenswürdig.");
            } catch (IOException e) {
                resolveError(call, "CONNECT_FAILED", "Verbindung zum IMAP-Server fehlgeschlagen.");
            } catch (Exception e) {
                resolveError(call, "CONNECT_FAILED", "Fehler beim Statusabgleich auf dem Server.");
            } finally {
                closeQuietly(socket);
            }
        });
    }

    /** Like readImapUntilTag, but also hands the tagged line (e.g. "[COPYUID ...]") to the caller. */
    private ImapCommandResult readImapUntilTagKeepTagged(BufferedInputStream in, String tag) throws IOException {
        List<String> lines = new ArrayList<>();
        String upperTag = tag.toUpperCase(Locale.ROOT);
        while (true) {
            String line = readLineCrlf(in);
            if (line == null) {
                throw new IOException("IMAP connection closed unexpectedly.");
            }
            String upper = line.toUpperCase(Locale.ROOT);
            if (upper.startsWith(upperTag + " OK")) {
                lines.add(line);
                return new ImapCommandResult(true, false, lines);
            }
            if (upper.startsWith(upperTag + " NO") || upper.startsWith(upperTag + " BAD")) {
                lines.add(line);
                return new ImapCommandResult(false, true, lines);
            }
            lines.add(line);
            if (lines.size() > 2000) {
                return new ImapCommandResult(false, false, lines);
            }
        }
    }

    @PluginMethod
    public void fetchInbox(final PluginCall call) {
        final String host = trimLower(call.getString("host", ""));
        final int port = call.getInt("port", 993);
        final String username = safeTrim(call.getString("username", ""));
        final String password = call.getString("password", "");
        final int rawLimit = call.getInt("limit", DEFAULT_FETCH_LIMIT);
        final int limit = Math.max(1, Math.min(MAX_FETCH_LIMIT, rawLimit));
        final int rawOffset = call.getInt("offset", 0);
        final int offset = Math.max(0, Math.min(50_000, rawOffset));
        final String expectedUidValidity = call.getString("expectedUidValidity", "");
        final Double rawAfterUid = call.getDouble("afterUid");
        final long afterUid = rawAfterUid == null ? -1 : rawAfterUid.longValue();
        final boolean delta = rawAfterUid != null && rawAfterUid == (double) afterUid
            && afterUid >= 0 && afterUid <= 4294967295L
            && expectedUidValidity != null && expectedUidValidity.matches("[0-9]{1,10}");
        final int rawBodyBytes = call.getInt("bodyBytes", BODY_PEEK_BYTES);
        final int effectiveBodyBytes = Math.max(16_384, Math.min(BODY_PEEK_BYTES, rawBodyBytes));
        final JSArray rawExclude = call.getArray("excludeUids", null);
        final java.util.Set<String> excludeUids = new java.util.HashSet<>();
        if (rawExclude != null) {
            int maxExclude = Math.min(rawExclude.length(), 2000);
            for (int i = 0; i < maxExclude; i++) {
                String uid = rawExclude.optString(i, "").trim();
                if (!uid.isEmpty() && uid.length() <= 20 && UID_DIGITS_PATTERN.matcher(uid).matches()) {
                    excludeUids.add(uid);
                }
            }
        }
        final String mailbox = safeTrim(call.getString("mailbox", "INBOX"));
        if (mailbox.isEmpty() || mailbox.length() > 255 || CONTROL_CHARS.matcher(mailbox).find()) {
            resolveError(call, "INVALID_MAILBOX", "Ungültiger Ordnername.");
            return;
        }
        final boolean isInbox = mailbox.equalsIgnoreCase("INBOX");

        if (!isValidPublicHostname(host)) {
            resolveError(call, "INVALID_HOST", "Ungültiger oder blockierter IMAP-Server-Hostname.");
            return;
        }
        if (port != 993) {
            resolveError(call, "INVALID_PORT", "Für den Mailabruf wird nur IMAP SSL/TLS über Port 993 unterstützt.");
            return;
        }
        if (!isValidCredential(username, 254) || !isValidCredential(password, 256)) {
            resolveError(call, "INVALID_CREDENTIALS", "Ungültige Anmeldedaten.");
            return;
        }

        executor.execute(() -> {
            SSLSocket socket = null;
            try {
                InetAddress targetIp = resolvePublicIp(host);
                socket = createVerifiedTlsSocket(targetIp, host, port);
                BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
                OutputStream out = socket.getOutputStream();

                String greeting = readLineCrlf(in);
                if (greeting == null) {
                    resolveError(call, "CONNECT_FAILED", "Keine Antwort vom IMAP-Server.");
                    return;
                }

                sendCommand(out, "A1 LOGIN " + escapeImapQuoted(username) + " " + escapeImapQuoted(password));
                ImapCommandResult loginRes = readImapUntilTag(in, "A1");
                if (!loginRes.ok) {
                    resolveError(
                        call,
                        "AUTH_FAILED",
                        "Anmeldung abgelehnt. Bitte prüfe deine gespeicherten Zugangsdaten."
                    );
                    return;
                }

                sendCommand(out, "A2 SELECT " + escapeImapQuoted(mailbox));
                ImapCommandResult selectRes = readImapUntilTagKeepTagged(in, "A2");
                if (!selectRes.ok) {
                    resolveError(
                        call,
                        "CONNECT_FAILED",
                        isInbox
                            ? "Der Posteingang (INBOX) konnte nicht geöffnet werden."
                            : "Der Ordner konnte nicht geöffnet werden."
                    );
                    return;
                }

                int inboxTotal = -1;
                String uidValidity = null;
                for (String line : selectRes.untaggedLines) {
                    Matcher vm = Pattern.compile("\\[UIDVALIDITY\\s+(\\d+)\\]", Pattern.CASE_INSENSITIVE).matcher(line);
                    if (vm.find()) uidValidity = vm.group(1);
                    Matcher m = Pattern.compile("^\\*\\s+(\\d+)\\s+EXISTS", Pattern.CASE_INSENSITIVE).matcher(line);
                    if (m.find()) {
                        inboxTotal = parseIntSafe(m.group(1), -1);
                    }
                }

                if (delta && !expectedUidValidity.equals(uidValidity)) {
                    resolveError(call, "UIDVALIDITY_CHANGED", "Ordner wurde auf dem Server geändert; erneuter Abgleich erforderlich.");
                    return;
                }
                // A fixed numeric upper bound avoids IMAP's reversed n:* range when no new UID exists.
                String search = delta ? "A3 UID SEARCH UID " + Math.min(afterUid + 1L, 4294967295L) + ":4294967295" : "A3 UID SEARCH ALL";
                sendCommand(out, search);
                ImapCommandResult searchRes = readImapUntilTag(in, "A3");
                if (!searchRes.ok) {
                    resolveError(call, "CONNECT_FAILED", "Nachrichtenliste konnte nicht abgerufen werden.");
                    return;
                }
                List<String> allUids = new ArrayList<>();
                for (String line : searchRes.untaggedLines) {
                    if (line.toUpperCase(Locale.ROOT).startsWith("* SEARCH")) {
                        String rest = line.length() > 8 ? line.substring(8) : "";
                        Matcher m = UID_DIGITS_PATTERN.matcher(rest);
                        while (m.find()) {
                            String uid = m.group(1);
                            if (!delta || Long.parseLong(uid) > afterUid) allUids.add(uid);
                        }
                    }
                }

                // Newest UIDs first, filter out already-cached UIDs before downloading bodies
                // Delta pages are oldest-first so a bounded refresh never skips a newer backlog.
                allUids.sort((a, b) -> delta ? Long.compare(Long.parseLong(a), Long.parseLong(b)) : Long.compare(Long.parseLong(b), Long.parseLong(a)));
                int totalUids = delta ? inboxTotal : allUids.size();
                List<String> candidateUids = allUids;
                if (!excludeUids.isEmpty()) {
                    candidateUids = new ArrayList<>();
                    for (String uid : allUids) {
                        if (!excludeUids.contains(uid)) {
                            candidateUids.add(uid);
                        }
                    }
                }
                int candidateCount = candidateUids.size();
                int start = Math.min(offset, candidateCount);
                int end = Math.min(start + limit, candidateCount);
                List<String> pageUids = start < end
                    ? new ArrayList<>(candidateUids.subList(start, end))
                    : new ArrayList<>();

                JSArray items = new JSArray();
                boolean batchOk = true;
                if (!pageUids.isEmpty()) {
                    // Fetch the entire batch in one fast RFC 3501 UID FETCH round-trip
                    StringBuilder uidSet = new StringBuilder();
                    for (int i = 0; i < pageUids.size(); i++) {
                        if (i > 0) uidSet.append(',');
                        uidSet.append(pageUids.get(i));
                    }
                    String tag = "F10";
                    // Use BODY.PEEK so unread mails stay unread on the mail server
                    sendCommand(
                        out,
                        tag + " UID FETCH " + uidSet.toString() +
                        " (UID FLAGS BODY.PEEK[HEADER.FIELDS (FROM TO CC REPLY-TO SUBJECT DATE MESSAGE-ID IN-REPLY-TO REFERENCES LIST-UNSUBSCRIBE LIST-UNSUBSCRIBE-POST CONTENT-TYPE CONTENT-TRANSFER-ENCODING MIME-VERSION)] BODY.PEEK[TEXT]<0." + effectiveBodyBytes + ">)"
                    );
                    ImapFetchResult batchRes = readImapFetchBatchWithStatus(in, tag, 262_144);
                    items = batchRes.items;
                    batchOk = delta ? batchRes.ok && items.length() == pageUids.size() : batchRes.ok || items.length() > 0;
                }

                try {
                    sendCommand(out, "A99 LOGOUT");
                } catch (IOException ignored) {
                    // ignore logout write error
                }

                if (!batchOk) {
                    resolveError(call, "CONNECT_FAILED", "Nachrichten konnten vom IMAP-Server nicht abgerufen werden.");
                    return;
                }

                boolean hasMore = end < candidateCount;
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("code", "OK");
                ret.put("message", isInbox ? "Posteingang erfolgreich abgerufen." : "Ordner erfolgreich abgerufen.");
                ret.put("items", items);
                if (totalUids >= 0) ret.put("totalUids", totalUids);
                if (uidValidity != null) ret.put("uidValidity", uidValidity);
                ret.put("hasMore", hasMore);
                ret.put("nextOffset", end);
                if (inboxTotal >= 0) ret.put("inboxTotal", inboxTotal);
                call.resolve(ret);
            } catch (BlockedHostException e) {
                resolveError(call, "BLOCKED_IP", e.getMessage());
            } catch (SSLHandshakeException | SSLPeerUnverifiedException e) {
                resolveError(call, "CONNECT_FAILED", "TLS-Zertifikat des IMAP-Servers ist ungültig oder nicht vertrauenswürdig.");
            } catch (IOException e) {
                resolveError(call, "CONNECT_FAILED", "Abruf fehlgeschlagen. Prüfe Internetverbindung und Serverdaten.");
            } catch (Exception e) {
                resolveError(call, "CONNECT_FAILED", "Fehler beim Verarbeiten der E-Mails.");
            } finally {
                closeQuietly(socket);
            }
        });
    }

    @PluginMethod
    public void sendMail(final PluginCall call) {
        final String host = trimLower(call.getString("host", ""));
        final int port = call.getInt("port", 465);
        final String username = safeTrim(call.getString("username", ""));
        final String password = call.getString("password", "");
        final String fromEmail = safeTrim(call.getString("fromEmail", ""));
        final String fromName = stripControlChars(call.getString("fromName", ""));
        final String toEmail = safeTrim(call.getString("toEmail", ""));
        final String cc = safeTrim(call.getString("cc", ""));
        final String bcc = safeTrim(call.getString("bcc", ""));
        final String replyTo = safeTrim(call.getString("replyTo", ""));
        final String inReplyTo = sanitizeRfcMessageId(call.getString("inReplyTo", ""));
        final List<String> references = sanitizeRfcReferences(call.getArray("references", null), call.getString("references", ""));
        final boolean autoSubmitted = Boolean.TRUE.equals(call.getBoolean("autoSubmitted", false));
        final String subject = stripControlChars(call.getString("subject", ""));
        final String rawBody = call.getString("body", "");
        final String body = rawBody != null && rawBody.length() > 500_000 ? rawBody.substring(0, 500_000) : (rawBody == null ? "" : rawBody);
        final String rawBodyHtml = call.getString("bodyHtml", null);
        final String bodyHtml = rawBodyHtml != null && !rawBodyHtml.trim().isEmpty()
            ? (rawBodyHtml.length() > 300_000 ? rawBodyHtml.substring(0, 300_000) : rawBodyHtml)
            : null;
        final JSArray rawAttachments = call.getArray("attachments", null);

        if (!isValidPublicHostname(host)) {
            resolveError(call, "INVALID_HOST", "Ungültiger oder blockierter SMTP-Server-Hostname.");
            return;
        }
        if (port != 465 && port != 587) {
            resolveError(call, "INVALID_PORT", "Für den Versand werden nur SMTP Port 465 (SSL/TLS) und Port 587 (STARTTLS) unterstützt.");
            return;
        }
        if (!isValidCredential(username, 254) || !isValidCredential(password, 256)) {
            resolveError(call, "INVALID_CREDENTIALS", "Ungültige SMTP-Anmeldedaten.");
            return;
        }
        if (!isValidEmail(fromEmail) || !isValidEmail(toEmail)) {
            resolveError(call, "INVALID_ADDRESS", "Bitte gib gültige Absender- und Empfängeradressen ein.");
            return;
        }
        final List<String> ccList = new ArrayList<>();
        if (!cc.isEmpty()) {
            for (String part : cc.split("[;,]+")) {
                String addr = part.trim();
                if (addr.isEmpty()) continue;
                if (!isValidEmail(addr)) {
                    resolveError(call, "INVALID_ADDRESS", "Eine Kopie-Adresse (Cc) ist ungültig.");
                    return;
                }
                ccList.add(addr);
            }
        }
        final List<String> bccList = new ArrayList<>();
        if (!bcc.isEmpty()) {
            for (String part : bcc.split("[;,]+")) {
                String addr = part.trim();
                if (addr.isEmpty()) continue;
                if (!isValidEmail(addr)) {
                    resolveError(call, "INVALID_ADDRESS", "Eine Blindkopie-Adresse (Bcc) ist ungültig.");
                    return;
                }
                bccList.add(addr);
            }
        }
        if (!replyTo.isEmpty() && !isValidEmail(replyTo)) {
            resolveError(call, "INVALID_ADDRESS", "Die Antwort-an-Adresse (Reply-To) ist ungültig.");
            return;
        }
        if (subject.isEmpty()) {
            resolveError(call, "INVALID_SUBJECT", "Bitte gib einen Betreff ein.");
            return;
        }

        final List<String[]> attachments = new ArrayList<>(); // {name, mimeType, cleanBase64}
        if (rawAttachments != null && rawAttachments.length() > 0) {
            if (rawAttachments.length() > 10) {
                resolveError(call, "INVALID_ATTACHMENTS", "Maximal 10 Anhänge pro Nachricht erlaubt.");
                return;
            }
            long totalBytes = 0;
            for (int i = 0; i < rawAttachments.length(); i++) {
                JSONObject att = rawAttachments.optJSONObject(i);
                if (att == null) continue;
                String nameRaw = att.optString("name", "").trim();
                int slash = Math.max(nameRaw.lastIndexOf('/'), nameRaw.lastIndexOf('\\'));
                if (slash >= 0) nameRaw = nameRaw.substring(slash + 1);
                String safeName = CONTROL_CHARS.matcher(nameRaw).replaceAll("_").replace("\"", "_").trim();
                if (safeName.isEmpty() || safeName.length() > 140) continue;
                String mime = att.optString("mimeType", "application/octet-stream").trim().toLowerCase(Locale.ROOT);
                if (!mime.matches("^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$")) {
                    mime = "application/octet-stream";
                }
                String b64 = att.optString("contentBase64", "").replaceAll("\\s+", "");
                if (b64.isEmpty() || !b64.matches("^[A-Za-z0-9+/=]+$")) continue;
                long approx = (b64.length() * 3L) / 4L;
                if (approx > 10_485_760L) {
                    resolveError(call, "INVALID_ATTACHMENTS", "Einzelne Datei ist zu groß (max. 10 MB).");
                    return;
                }
                totalBytes += approx;
                if (totalBytes > 15_728_640L) {
                    resolveError(call, "INVALID_ATTACHMENTS", "Gesamtgröße der Anhänge überschreitet 15 MB.");
                    return;
                }
                attachments.add(new String[] {safeName, mime, b64});
            }
        }

        executor.execute(() -> {
            Socket socket = null;
            boolean dataTerminatorFlushed = false;
            try {
                SmtpSession session = openAuthenticatedSmtp(host, port, username, password);
                socket = session.socket;

                sendCommand(session.out, "MAIL FROM:<" + fromEmail + ">");
                SmtpReply mf = readSmtpReply(session.in);
                if (mf.code != 250) {
                    resolveError(call, "SEND_FAILED", "Absenderadresse wurde vom SMTP-Server abgelehnt.");
                    return;
                }

                Set<String> seenRcpt = new LinkedHashSet<>();
                List<String> rcptQueue = new ArrayList<>();
                if (seenRcpt.add(toEmail.toLowerCase(Locale.ROOT))) rcptQueue.add(toEmail);
                for (String ccAddr : ccList) {
                    if (seenRcpt.add(ccAddr.toLowerCase(Locale.ROOT))) rcptQueue.add(ccAddr);
                }
                for (String bccAddr : bccList) {
                    if (seenRcpt.add(bccAddr.toLowerCase(Locale.ROOT))) rcptQueue.add(bccAddr);
                }

                for (String rcptAddr : rcptQueue) {
                    sendCommand(session.out, "RCPT TO:<" + rcptAddr + ">");
                    SmtpReply rcptReply = readSmtpReply(session.in);
                    if (rcptReply.code != 250 && rcptReply.code != 251) {
                        resolveError(call, "SEND_FAILED", "Eine Empfängeradresse wurde vom SMTP-Server abgelehnt.");
                        return;
                    }
                }

                sendCommand(session.out, "DATA");
                SmtpReply dataReply = readSmtpReply(session.in);
                if (dataReply.code != 354) {
                    resolveError(call, "SEND_FAILED", "SMTP-Server hat die Nachrichtenübertragung abgelehnt.");
                    return;
                }

                String rfc5322 = buildRfc5322Message(
                    fromEmail, fromName, toEmail, ccList, replyTo,
                    inReplyTo, references, autoSubmitted, subject, body, bodyHtml, attachments
                );
                session.out.write(rfc5322.getBytes(StandardCharsets.UTF_8));
                session.out.write("\r\n.\r\n".getBytes(StandardCharsets.US_ASCII));
                session.out.flush();
                // Once the complete DATA terminator is flushed, a lost final reply is ambiguous:
                // the server may already have accepted the message.
                dataTerminatorFlushed = true;

                SmtpReply endReply = readSmtpReply(session.in);
                try {
                    sendCommand(session.out, "QUIT");
                } catch (IOException ignored) {
                    // ignore quit error
                }

                if (endReply.code != 250) {
                    resolveError(call, "SEND_FAILED", "Nachricht konnte vom SMTP-Server nicht zugestellt werden (Code " + endReply.code + ").");
                    return;
                }

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("code", "OK");
                ret.put("message", "E-Mail verschlüsselt über SMTP versendet.");
                call.resolve(ret);
            } catch (BlockedHostException e) {
                resolveError(call, "BLOCKED_IP", e.getMessage());
            } catch (SmtpAuthException e) {
                resolveError(call, "AUTH_FAILED", e.getMessage());
            } catch (SSLHandshakeException | SSLPeerUnverifiedException e) {
                resolveError(call, "CONNECT_FAILED", "TLS-Zertifikat des SMTP-Servers ist ungültig oder nicht vertrauenswürdig.");
            } catch (IOException e) {
                if (dataTerminatorFlushed) {
                    resolveError(call, "DELIVERY_UNKNOWN", "Zustellung unklar: Die Verbindung brach nach Übermittlung der Nachricht ab. Bitte prüfe den Empfänger, bevor du erneut sendest.");
                } else {
                    resolveError(call, "SEND_FAILED", "Versand fehlgeschlagen. Prüfe Internetverbindung und SMTP-Einstellungen.");
                }
            } catch (Exception e) {
                if (dataTerminatorFlushed) {
                    resolveError(call, "DELIVERY_UNKNOWN", "Zustellung unklar: Die Verbindung brach nach Übermittlung der Nachricht ab. Bitte prüfe den Empfänger, bevor du erneut sendest.");
                } else {
                    resolveError(call, "SEND_FAILED", e.getMessage() != null ? e.getMessage() : "E-Mail konnte nicht gesendet werden.");
                }
            } finally {
                closeQuietly(socket);
            }
        });
    }

    @PluginMethod
    public void fetchMessage(final PluginCall call) {
        final String host = trimLower(call.getString("host", ""));
        final int port = call.getInt("port", 993);
        final String username = safeTrim(call.getString("username", ""));
        final String password = call.getString("password", "");
        String mailboxRaw = safeTrim(call.getString("mailbox", "INBOX"));
        final String mailbox = mailboxRaw.isEmpty() ? "INBOX" : mailboxRaw;
        final String uid = safeTrim(call.getString("uid", ""));

        if (!isValidPublicHostname(host) || port != 993
            || !isValidCredential(username, 254) || !isValidCredential(password, 256)
            || mailbox.length() > 255 || CONTROL_CHARS.matcher(mailbox).find()
            || !UID_PATTERN.matcher(uid).matches()) {
            resolveError(call, "INVALID_REQUEST", "Ungültige Parameter zum Laden der Nachricht.");
            return;
        }

        executor.execute(() -> {
            SSLSocket socket = null;
            try {
                InetAddress targetIp = resolvePublicIp(host);
                socket = createVerifiedTlsSocket(targetIp, host, port);
                BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
                OutputStream out = socket.getOutputStream();
                if (readLineCrlf(in) == null) {
                    resolveError(call, "CONNECT_FAILED", "Keine Antwort vom IMAP-Server.");
                    return;
                }
                sendCommand(out, "M1 LOGIN " + escapeImapQuoted(username) + " " + escapeImapQuoted(password));
                if (!readImapUntilTag(in, "M1").ok) {
                    resolveError(call, "AUTH_FAILED", "Anmeldung abgelehnt.");
                    return;
                }
                sendCommand(out, "M2 EXAMINE " + escapeImapQuoted(mailbox));
                if (!readImapUntilTag(in, "M2").ok) {
                    resolveError(call, "CONNECT_FAILED", "Ordner konnte nicht geöffnet werden.");
                    return;
                }
                sendCommand(out, "M4 UID FETCH " + uid + " (UID FLAGS BODY.PEEK[HEADER] BODY.PEEK[TEXT]<0.4194304>)");
                JSArray batch = readImapFetchBatch(in, "M4", 4_456_448);
                try {
                    sendCommand(out, "Z99 LOGOUT");
                } catch (IOException ignored) {
                    // ignore logout write error
                }
                if (batch.length() == 0) {
                    resolveError(call, "NOT_FOUND", "Nachricht wurde auf dem Server nicht gefunden.");
                    return;
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("code", "OK");
                ret.put("message", "Nachricht vollständig geladen.");
                ret.put("item", batch.getJSONObject(0));
                call.resolve(ret);
            } catch (BlockedHostException e) {
                resolveError(call, "BLOCKED_IP", e.getMessage());
            } catch (SSLHandshakeException | SSLPeerUnverifiedException e) {
                resolveError(call, "CONNECT_FAILED", "TLS-Zertifikat des IMAP-Servers ist ungültig oder nicht vertrauenswürdig.");
            } catch (Exception e) {
                resolveError(call, "CONNECT_FAILED", "Nachricht konnte nicht vollständig geladen werden.");
            } finally {
                closeQuietly(socket);
            }
        });
    }

    @PluginMethod
    public void searchMailbox(final PluginCall call) {
        final String host = trimLower(call.getString("host", ""));
        final int port = call.getInt("port", 993);
        final String username = safeTrim(call.getString("username", ""));
        final String password = call.getString("password", "");
        String mailboxRaw = safeTrim(call.getString("mailbox", "INBOX"));
        final String mailbox = mailboxRaw.isEmpty() ? "INBOX" : mailboxRaw;
        final String rawQuery = call.getString("query", "");
        final String query = CONTROL_CHARS.matcher(rawQuery == null ? "" : rawQuery)
            .replaceAll(" ")
            .replace("\"", " ")
            .replace("\\", " ")
            .replaceAll("\\s+", " ")
            .trim();
        final int limit = Math.max(1, Math.min(50, call.getInt("limit", 30)));

        if (!isValidPublicHostname(host) || port != 993
            || !isValidCredential(username, 254) || !isValidCredential(password, 256)
            || mailbox.length() > 255 || CONTROL_CHARS.matcher(mailbox).find()
            || query.length() < 2 || query.length() > 120) {
            resolveError(call, "INVALID_QUERY", "Suchbegriff muss 2–120 Zeichen lang sein.");
            return;
        }

        executor.execute(() -> {
            SSLSocket socket = null;
            try {
                InetAddress targetIp = resolvePublicIp(host);
                socket = createVerifiedTlsSocket(targetIp, host, port);
                BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
                OutputStream out = socket.getOutputStream();
                if (readLineCrlf(in) == null) {
                    resolveError(call, "CONNECT_FAILED", "Keine Antwort vom IMAP-Server.");
                    return;
                }
                sendCommand(out, "Q1 LOGIN " + escapeImapQuoted(username) + " " + escapeImapQuoted(password));
                if (!readImapUntilTag(in, "Q1").ok) {
                    resolveError(call, "AUTH_FAILED", "Anmeldung abgelehnt.");
                    return;
                }
                sendCommand(out, "Q2 EXAMINE " + escapeImapQuoted(mailbox));
                if (!readImapUntilTag(in, "Q2").ok) {
                    resolveError(call, "CONNECT_FAILED", "Ordner nicht gefunden.");
                    return;
                }
                String qQuoted = escapeImapQuoted(query);
                sendCommand(out, "Q3 UID SEARCH CHARSET UTF-8 OR OR FROM " + qQuoted + " SUBJECT " + qQuoted + " BODY " + qQuoted);
                ImapCommandResult sRes = readImapUntilTag(in, "Q3");
                if (!sRes.ok) {
                    sendCommand(out, "Q4 UID SEARCH OR FROM " + qQuoted + " SUBJECT " + qQuoted);
                    sRes = readImapUntilTag(in, "Q4");
                }
                List<String> matched = new ArrayList<>();
                Set<String> seen = new HashSet<>();
                for (String line : sRes.untaggedLines) {
                    if (line.toUpperCase(Locale.ROOT).startsWith("* SEARCH")) {
                        Matcher m = UID_DIGITS_PATTERN.matcher(line.substring(8));
                        while (m.find()) {
                            String u = m.group(1);
                            if (seen.add(u)) matched.add(u);
                        }
                    }
                }
                Collections.sort(matched, FokusMailNativePlugin::compareNumericUidsDesc);
                int totalMatches = matched.size();
                if (matched.isEmpty()) {
                    try {
                        sendCommand(out, "Z99 LOGOUT");
                    } catch (IOException ignored) {
                        // ignore
                    }
                    JSObject emptyRet = new JSObject();
                    emptyRet.put("ok", true);
                    emptyRet.put("code", "OK");
                    emptyRet.put("totalMatches", 0);
                    emptyRet.put("message", "Keine Treffer auf dem Server.");
                    emptyRet.put("items", new JSArray());
                    call.resolve(emptyRet);
                    return;
                }
                StringBuilder uidJoined = new StringBuilder();
                int take = Math.min(limit, matched.size());
                for (int i = 0; i < take; i++) {
                    if (i > 0) uidJoined.append(',');
                    uidJoined.append(matched.get(i));
                }
                sendCommand(
                    out,
                    "Q5 UID FETCH " + uidJoined + " (UID FLAGS BODY.PEEK[HEADER.FIELDS (FROM TO CC REPLY-TO SUBJECT DATE MESSAGE-ID IN-REPLY-TO REFERENCES LIST-UNSUBSCRIBE LIST-UNSUBSCRIBE-POST CONTENT-TYPE CONTENT-TRANSFER-ENCODING MIME-VERSION)] BODY.PEEK[TEXT]<0.131072>)"
                );
                JSArray items = readImapFetchBatch(in, "Q5", 262_144);
                try {
                    sendCommand(out, "Z99 LOGOUT");
                } catch (IOException ignored) {
                    // ignore
                }
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("code", "OK");
                ret.put("totalMatches", totalMatches);
                ret.put("message", items.length() + " Treffer gefunden.");
                ret.put("items", items);
                call.resolve(ret);
            } catch (BlockedHostException e) {
                resolveError(call, "BLOCKED_IP", e.getMessage());
            } catch (SSLHandshakeException | SSLPeerUnverifiedException e) {
                resolveError(call, "CONNECT_FAILED", "TLS-Zertifikat des IMAP-Servers ist ungültig oder nicht vertrauenswürdig.");
            } catch (Exception e) {
                resolveError(call, "CONNECT_FAILED", "Server-Suche fehlgeschlagen.");
            } finally {
                closeQuietly(socket);
            }
        });
    }

    @PluginMethod
    public void configureBackgroundSync(final PluginCall call) {
        final Context ctx = getContext();
        if (ctx == null) {
            resolveError(call, "NO_CONTEXT", "Kontext nicht verfügbar.");
            return;
        }
        final boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        final int minutes = Math.max(15, Math.min(180, call.getInt("intervalMinutes", 30)));
        final JSArray accounts = call.getArray("accounts", new JSArray());
        final String scope = call.getString("notificationScope", "off");

        try {
            SharedPreferences prefs = ctx.getSharedPreferences(FokusMailSyncJobService.PREFS_NAME, Context.MODE_PRIVATE);
            JobScheduler scheduler = (JobScheduler) ctx.getSystemService(Context.JOB_SCHEDULER_SERVICE);

            if (!enabled || (!"all".equals(scope) && !"relevant".equals(scope) && !"priority_only".equals(scope)) || accounts == null || accounts.length() == 0) {
                prefs.edit()
                    .putBoolean(FokusMailSyncJobService.KEY_ENABLED, false)
                    .remove(FokusMailSyncJobService.KEY_ACCOUNTS_ENC)
                    .apply();
                if (scheduler != null) scheduler.cancel(FokusMailSyncJobService.JOB_ID);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("code", "OK");
                ret.put("message", "Hintergrund-Abruf deaktiviert.");
                call.resolve(ret);
                return;
            }

            JSONArray arr = new JSONArray();
            for (int i = 0; i < accounts.length(); i++) {
                JSONObject o = accounts.optJSONObject(i);
                if (o == null) continue;
                String id = safeTrim(o.optString("id", ""));
                String accHost = trimLower(o.optString("host", ""));
                int accPort = o.optInt("port", 993);
                String accUser = o.optString("username", "");
                String accPass = o.optString("password", "");
                if (id.isEmpty() || !isValidPublicHostname(accHost) || accPort != 993
                    || !isValidCredential(accUser, 254) || !isValidCredential(accPass, 256)) {
                    continue;
                }
                JSONObject clean = new JSONObject();
                clean.put("id", id);
                clean.put("displayName", stripControlChars(o.optString("displayName", "Postfach")));
                clean.put("host", accHost);
                clean.put("port", 993);
                clean.put("username", accUser);
                clean.put("password", accPass);
                String keywordMode = o.optString("keywordMode", "off");
                clean.put("keywordMode", "fokusmail".equals(keywordMode) || "thunderbird".equals(keywordMode) ? keywordMode : "off");
                arr.put(clean);
            }
            if (arr.length() == 0) {
                prefs.edit()
                    .putBoolean(FokusMailSyncJobService.KEY_ENABLED, false)
                    .remove(FokusMailSyncJobService.KEY_ACCOUNTS_ENC)
                    .apply();
                if (scheduler != null) scheduler.cancel(FokusMailSyncJobService.JOB_ID);
                resolveError(call, "INVALID_ACCOUNTS", "Keine gültigen Kontodaten für den Hintergrund-Abruf.");
                return;
            }
            String rawPolicy = call.getString("classificationPolicy", "");
            if (rawPolicy == null || rawPolicy.length() > 2_000_000) {
                resolveError(call, "INVALID_POLICY", "Filterregeln sind zu groß.");
                return;
            }
            JSONObject policy = new JSONObject(rawPolicy);
            if (policy.optJSONArray("rules") == null || policy.optJSONArray("senderProfiles") == null) {
                resolveError(call, "INVALID_POLICY", "Filterregeln fehlen.");
                return;
            }
            JSONObject config = new JSONObject();
            config.put("accounts", arr);
            config.put("policy", policy);
            String previous = prefs.getString(FokusMailSyncJobService.KEY_ACCOUNTS_ENC, "");
            String serialized = config.toString();
            String enc = serialized.equals(FokusMailSyncJobService.decryptWithKeystore(previous))
                ? previous : FokusMailSyncJobService.encryptWithKeystore(serialized);
            if (enc == null) {
                resolveError(call, "KEYSTORE_ERROR", "Verschlüsselung der Hintergrunddaten fehlgeschlagen.");
                return;
            }
            prefs.edit()
                .putBoolean(FokusMailSyncJobService.KEY_ENABLED, true)
                .putString(FokusMailSyncJobService.KEY_ACCOUNTS_ENC, enc)
                .putBoolean(FokusMailSyncJobService.KEY_SHOW_PREVIEW, Boolean.TRUE.equals(call.getBoolean("showPreview", false)))
                .putString(FokusMailSyncJobService.KEY_NOTIFICATION_SCOPE, scope)
                .putBoolean(FokusMailSyncJobService.KEY_QUIET_ENABLED, Boolean.TRUE.equals(call.getBoolean("quietHoursEnabled", false)))
                .putString(FokusMailSyncJobService.KEY_QUIET_START, call.getString("quietHoursStart", "22:00"))
                .putString(FokusMailSyncJobService.KEY_QUIET_END, call.getString("quietHoursEnd", "07:00"))
                .apply();

            if (scheduler != null) {
                ComponentName service = new ComponentName(ctx, FokusMailSyncJobService.class);
                JobInfo info = new JobInfo.Builder(FokusMailSyncJobService.JOB_ID, service)
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPeriodic(minutes * 60_000L)
                    .setPersisted(true)
                    .build();
                JobInfo pending = null;
                for (JobInfo job : scheduler.getAllPendingJobs()) {
                    if (job.getId() == FokusMailSyncJobService.JOB_ID) { pending = job; break; }
                }
                if (pending == null || pending.getIntervalMillis() != info.getIntervalMillis()) scheduler.schedule(info);
            }

            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("code", "OK");
            ret.put("message", "Hintergrund-Abruf aktiviert.");
            call.resolve(ret);
        } catch (Exception e) {
            resolveError(call, "SCHEDULE_ERROR", "Hintergrund-Abruf konnte nicht geplant werden.");
        }
    }

    @PluginMethod
    public void consumeNotificationTarget(final PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("ok", true);
        String[] target = MainActivity.takeNotificationTarget();
        if (target != null) {
            ret.put("accountId", target[0]);
            ret.put("uid", target[1]);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void consumeIncomingIntent(final PluginCall call) {
        String[] data = MainActivity.takeIncomingIntent();
        JSObject ret = new JSObject();
        if (data != null) {
            if (!data[0].isEmpty()) {
                ret.put("type", "mailto");
                ret.put("url", data[0]);
            } else if (!data[1].isEmpty() || !data[2].isEmpty()) {
                ret.put("type", "share");
                if (!data[1].isEmpty()) ret.put("subject", data[1]);
                if (!data[2].isEmpty()) ret.put("body", data[2]);
            }
        }
        call.resolve(ret);
    }

    private static final String VAULT_KEY_ALIAS = "fokusmail_vault_aes_gcm_v1";
    private static final int VAULT_AUTH_WINDOW_SECONDS = 300;

    private SecretKey getVaultKey(boolean create) throws Exception {
        KeyStore store=KeyStore.getInstance("AndroidKeyStore"); store.load(null);
        java.security.Key found=store.getKey(VAULT_KEY_ALIAS,null);
        if(found instanceof SecretKey)return (SecretKey)found;
        if(!create)throw new IllegalStateException("KEY_MISSING");
        KeyGenerator gen=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        KeyGenParameterSpec.Builder spec=new KeyGenParameterSpec.Builder(VAULT_KEY_ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true).setUserAuthenticationRequired(true);
        if(Build.VERSION.SDK_INT>=Build.VERSION_CODES.R) spec.setUserAuthenticationParameters(VAULT_AUTH_WINDOW_SECONDS,KeyProperties.AUTH_BIOMETRIC_STRONG|KeyProperties.AUTH_DEVICE_CREDENTIAL);
        else spec.setUserAuthenticationValidityDurationSeconds(VAULT_AUTH_WINDOW_SECONDS);
        gen.init(spec.build()); return gen.generateKey();
    }
    private static byte[] vaultAad(String key){return ("FokusMail:v2:"+key).getBytes(StandardCharsets.UTF_8);}

    @PluginMethod
    public void encryptVaultRecord(final PluginCall call) {
        final String key=call.getString("logicalKey"), plain=call.getString("plaintext");
        if(key==null||key.isEmpty()||plain==null){call.reject("Ungültige Vault-Daten.");return;}
        executor.execute(()->{try{
            Cipher c=Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.ENCRYPT_MODE,getVaultKey(true)); c.updateAAD(vaultAad(key));
            byte[] ct=c.doFinal(plain.getBytes(StandardCharsets.UTF_8)); JSObject r=new JSObject();
            r.put("ok",true);r.put("v",2);r.put("iv",Base64.encodeToString(c.getIV(),Base64.NO_WRAP));r.put("ct",Base64.encodeToString(ct,Base64.NO_WRAP));call.resolve(r);
        }catch(UserNotAuthenticatedException e){JSObject r=new JSObject();r.put("ok",false);r.put("code","AUTH_REQUIRED");call.resolve(r);
        }catch(KeyPermanentlyInvalidatedException|KeyExpiredException e){JSObject r=new JSObject();r.put("ok",false);r.put("code","KEY_INVALIDATED");call.resolve(r);
        }catch(Exception e){call.reject("Vault-Verschlüsselung fehlgeschlagen.","VAULT_ENCRYPT_FAILED",e);}});
    }

    @PluginMethod
    public void decryptVaultRecord(final PluginCall call) {
        final String key=call.getString("logicalKey"), ivText=call.getString("iv"), ctText=call.getString("ct");
        if(key==null||key.isEmpty()||ivText==null||ctText==null){call.reject("Ungültige Vault-Daten.");return;}
        executor.execute(()->{try{
            byte[] iv=Base64.decode(ivText,Base64.NO_WRAP),ct=Base64.decode(ctText,Base64.NO_WRAP);
            if(iv.length!=12||ct.length<16)throw new GeneralSecurityException("Ungültige AES-GCM-Daten.");
            Cipher c=Cipher.getInstance("AES/GCM/NoPadding");c.init(Cipher.DECRYPT_MODE,getVaultKey(false),new GCMParameterSpec(128,iv));c.updateAAD(vaultAad(key));
            JSObject r=new JSObject();r.put("ok",true);r.put("plaintext",new String(c.doFinal(ct),StandardCharsets.UTF_8));call.resolve(r);
        }catch(UserNotAuthenticatedException e){JSObject r=new JSObject();r.put("ok",false);r.put("code","AUTH_REQUIRED");call.resolve(r);
        }catch(KeyPermanentlyInvalidatedException|KeyExpiredException e){JSObject r=new JSObject();r.put("ok",false);r.put("code","KEY_INVALIDATED");call.resolve(r);
        }catch(IllegalStateException e){JSObject r=new JSObject();r.put("ok",false);r.put("code","KEY_MISSING");call.resolve(r);
        }catch(AEADBadTagException e){call.reject("Vault-Datensatz beschädigt oder falscher Schlüssel.","VAULT_AUTH_FAILED",e);
        }catch(Exception e){call.reject("Vault-Entschlüsselung fehlgeschlagen.","VAULT_DECRYPT_FAILED",e);}});
    }

    @PluginMethod
    public void deleteVaultKey(final PluginCall call) {
        executor.execute(()->{try{KeyStore s=KeyStore.getInstance("AndroidKeyStore");s.load(null);if(s.containsAlias(VAULT_KEY_ALIAS))s.deleteEntry(VAULT_KEY_ALIAS);call.resolve();}
        catch(Exception e){call.reject("Android-Vault-Schlüssel konnte nicht gelöscht werden.",e);}});
    }

    @PluginMethod
    public void requestDeviceUnlock(final PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            resolveDeviceUnlock(call, false, true);
            return;
        }

        KeyguardManager keyguard = (KeyguardManager) activity.getSystemService(Context.KEYGUARD_SERVICE);
        if (keyguard == null || !keyguard.isKeyguardSecure()) {
            resolveDeviceUnlock(call, false, true);
            return;
        }

        String title = call.getString("title", "FokusMail entsperren");
        String subtitle = call.getString("subtitle", "Mit Fingerabdruck oder Geräte-PIN bestätigen");

        // AndroidX BiometricPrompt requires FragmentActivity. Capacitor's host is
        // normally an AppCompatActivity, but keep a safe credential-screen fallback
        // for alternate hosts and older Android versions.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || !(activity instanceof FragmentActivity)) {
            requestKeyguardCredential(call, keyguard, title, subtitle);
            return;
        }

        BiometricPrompt.AuthenticationCallback callback = new BiometricPrompt.AuthenticationCallback() {
            @Override
            public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                resolveDeviceUnlock(call, true, false);
            }

            @Override
            public void onAuthenticationError(int code, CharSequence message) {
                resolveDeviceUnlock(call, false, false);
            }
        };

        try {
            FragmentActivity fragmentActivity = (FragmentActivity) activity;
            BiometricPrompt prompt = new BiometricPrompt(
                fragmentActivity,
                ContextCompat.getMainExecutor(fragmentActivity),
                callback
            );
            BiometricPrompt.PromptInfo.Builder promptInfoBuilder = new BiometricPrompt.PromptInfo.Builder()
                .setTitle(title)
                .setSubtitle(subtitle);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                promptInfoBuilder.setAllowedAuthenticators(
                    BiometricManager.Authenticators.BIOMETRIC_STRONG
                        | BiometricManager.Authenticators.DEVICE_CREDENTIAL
                );
            } else {
                // Android 10 supports the legacy device-credential flag, but not
                // the combined authenticator bitmask used by Android 11+.
                promptInfoBuilder.setDeviceCredentialAllowed(true);
            }
            prompt.authenticate(promptInfoBuilder.build());
        } catch (Exception e) {
            requestKeyguardCredential(call, keyguard, title, subtitle);
        }
    }

    private void requestKeyguardCredential(
        final PluginCall call,
        final KeyguardManager keyguard,
        final String title,
        final String subtitle
    ) {
        try {
            Intent intent = keyguard.createConfirmDeviceCredentialIntent(title, subtitle);
            if (intent != null) {
                startActivityForResult(call, intent, "handleDeviceUnlockResult");
                return;
            }
        } catch (Exception ignored) {
            // Report the unsupported state below; never treat a failed prompt as success.
        }
        resolveDeviceUnlock(call, false, true);
    }
    private void resolveDeviceUnlock(final PluginCall call,boolean unlocked,boolean unsupported){JSObject r=new JSObject();r.put("ok",unlocked);if(unsupported)r.put("unsupported",true);call.resolve(r);}
    @com.getcapacitor.annotation.ActivityCallback
    private void handleDeviceUnlockResult(final PluginCall call,final androidx.activity.result.ActivityResult result){resolveDeviceUnlock(call,result!=null&&result.getResultCode()==Activity.RESULT_OK,false);}

    private SmtpSession openAuthenticatedSmtp(String host, int port, String username, String password)
        throws Exception {
        InetAddress targetIp = resolvePublicIp(host);
        Socket socket;
        BufferedInputStream in;
        OutputStream out;
        boolean tlsUpgraded = false;

        if (port == 465) {
            socket = createVerifiedTlsSocket(targetIp, host, port);
            tlsUpgraded = true;
            in = new BufferedInputStream(socket.getInputStream());
            out = socket.getOutputStream();
        } else {
            socket = new Socket();
            socket.connect(new InetSocketAddress(targetIp, port), CONNECT_TIMEOUT_MS);
            socket.setSoTimeout(READ_TIMEOUT_MS);
            in = new BufferedInputStream(socket.getInputStream());
            out = socket.getOutputStream();
        }

        try {
            SmtpReply greeting = readSmtpReply(in);
            if (greeting.code != 220) {
                throw new IOException("Der SMTP-Server hat die Verbindung abgelehnt.");
            }

            sendCommand(out, "EHLO fokusmail.local");
            SmtpReply ehlo = readSmtpReply(in);
            if (ehlo.code != 250) {
                throw new IOException("SMTP-EHLO fehlgeschlagen.");
            }

            if (port == 587 && !tlsUpgraded) {
                sendCommand(out, "STARTTLS");
                SmtpReply startTls = readSmtpReply(in);
                if (startTls.code != 220) {
                    throw new IOException("Der SMTP-Server unterstützt kein verpflichtendes STARTTLS.");
                }
                socket = upgradeToVerifiedTls(socket, host, port);
                tlsUpgraded = true;
                in = new BufferedInputStream(socket.getInputStream());
                out = socket.getOutputStream();

                sendCommand(out, "EHLO fokusmail.local");
                SmtpReply ehloTls = readSmtpReply(in);
                if (ehloTls.code != 250) {
                    throw new IOException("SMTP-EHLO über TLS fehlgeschlagen.");
                }
            }

            if (!tlsUpgraded) {
                throw new IOException("SMTP-Anmeldung abgebrochen: Keine aktive TLS-Verschlüsselung.");
            }

            byte[] plainBytes = ("\0" + username + "\0" + password).getBytes(StandardCharsets.UTF_8);
            String token = Base64.encodeToString(plainBytes, Base64.NO_WRAP);
            sendCommand(out, "AUTH PLAIN " + token);
            SmtpReply auth = readSmtpReply(in);
            if (auth.code == 235) {
                return new SmtpSession(socket, in, out);
            }
            if (auth.code == 535 || auth.code == 534 || auth.code == 530) {
                throw new SmtpAuthException(
                    "SMTP-Anmeldung abgelehnt. Bitte prüfe Benutzername und Passwort (bzw. App-Passwort)."
                );
            }
            throw new IOException("SMTP-Authentifizierung nicht abgeschlossen (Code " + auth.code + ").");
        } catch (Exception e) {
            closeQuietly(socket);
            throw e;
        }
    }

    private SSLSocket createVerifiedTlsSocket(InetAddress resolvedIp, String hostname, int port)
        throws IOException {
        Socket plain = new Socket();
        plain.connect(new InetSocketAddress(resolvedIp, port), CONNECT_TIMEOUT_MS);
        plain.setSoTimeout(READ_TIMEOUT_MS);
        try {
            return upgradeToVerifiedTls(plain, hostname, port);
        } catch (IOException e) {
            closeQuietly(plain);
            throw e;
        }
    }

    private SSLSocket upgradeToVerifiedTls(Socket plain, String hostname, int port)
        throws IOException {
        SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
        SSLSocket ssl = (SSLSocket) factory.createSocket(plain, hostname, port, true);
        ssl.setSoTimeout(READ_TIMEOUT_MS);

        // Enforce TLS 1.2+ only
        List<String> enabled = new ArrayList<>();
        for (String proto : ssl.getSupportedProtocols()) {
            if ("TLSv1.3".equals(proto) || "TLSv1.2".equals(proto)) {
                enabled.add(proto);
            }
        }
        if (!enabled.isEmpty()) {
            ssl.setEnabledProtocols(enabled.toArray(new String[0]));
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            SSLParameters params = ssl.getSSLParameters();
            params.setEndpointIdentificationAlgorithm("HTTPS");
            List<SNIServerName> sni = Collections.singletonList(new SNIHostName(hostname));
            params.setServerNames(sni);
            ssl.setSSLParameters(params);
        }

        ssl.startHandshake();

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) {
            HostnameVerifier verifier = HttpsURLConnection.getDefaultHostnameVerifier();
            if (!verifier.verify(hostname, ssl.getSession())) {
                closeQuietly(ssl);
                throw new SSLPeerUnverifiedException("Hostname verification failed for " + hostname);
            }
        }

        return ssl;
    }

    private InetAddress resolvePublicIp(String hostname) throws BlockedHostException, IOException {
        InetAddress[] addresses = InetAddress.getAllByName(hostname);
        if (addresses == null || addresses.length == 0) {
            throw new IOException("DNS lookup returned no addresses.");
        }
        for (InetAddress addr : addresses) {
            if (isPrivateOrReserved(addr)) {
                throw new BlockedHostException("Der angegebene Hostname verweist auf eine nicht erlaubte interne Adresse.");
            }
        }
        return addresses[0];
    }

    private boolean isPrivateOrReserved(InetAddress addr) {
        if (addr.isAnyLocalAddress() || addr.isLoopbackAddress() ||
            addr.isLinkLocalAddress() || addr.isSiteLocalAddress() || addr.isMulticastAddress()) {
            return true;
        }
        byte[] b = addr.getAddress();
        if (addr instanceof Inet4Address && b.length == 4) {
            int first = b[0] & 0xff;
            int second = b[1] & 0xff;
            if (first == 0 || first == 10 || first == 127) return true;
            if (first == 169 && second == 254) return true;
            if (first == 172 && second >= 16 && second <= 31) return true;
            if (first == 192 && second == 168) return true;
            if (first == 100 && second >= 64 && second <= 127) return true; // CGNAT
            if (first >= 224) return true;
            return false;
        }
        if (addr instanceof Inet6Address && b.length == 16) {
            int first = b[0] & 0xff;
            int second = b[1] & 0xff;
            // fc00::/7 unique local, fe80::/10 link-local, ff00::/8 multicast
            if ((first & 0xfe) == 0xfc) return true;
            if (first == 0xfe && (second & 0xc0) == 0x80) return true;
            if (first == 0xff) return true;
            // 6to4 (2002::/16) and documentation (2001:0db8::/32)
            if (first == 0x20 && second == 0x02) return true;
            if (first == 0x20 && second == 0x01 && (b[2] & 0xff) == 0x0d && (b[3] & 0xff) == 0xb8) return true;
            // NAT64 well-known prefix (64:ff9b::/96)
            if (first == 0x00 && second == 0x64 && (b[2] & 0xff) == 0xff && (b[3] & 0xff) == 0x9b) return true;
            // IPv4-mapped IPv6 ::ffff:a.b.c.d
            boolean mapped = true;
            for (int i = 0; i < 10; i++) {
                if (b[i] != 0) {
                    mapped = false;
                    break;
                }
            }
            if (mapped && (b[10] & 0xff) == 0xff && (b[11] & 0xff) == 0xff) {
                int v4First = b[12] & 0xff;
                int v4Second = b[13] & 0xff;
                if (v4First == 0 || v4First == 10 || v4First == 127) return true;
                if (v4First == 169 && v4Second == 254) return true;
                if (v4First == 172 && v4Second >= 16 && v4Second <= 31) return true;
                if (v4First == 192 && v4Second == 168) return true;
                if (v4First == 100 && v4Second >= 64 && v4Second <= 127) return true;
                if (v4First >= 224) return true;
            }
            return false;
        }
        return true;
    }

    private ImapCommandResult readImapUntilTag(BufferedInputStream in, String tag) throws IOException {
        List<String> untagged = new ArrayList<>();
        String upperTag = tag.toUpperCase(Locale.ROOT);
        while (true) {
            String line = readLineCrlf(in);
            if (line == null) {
                throw new IOException("IMAP connection closed unexpectedly.");
            }
            // Drain literal bytes if server sent any (never ignore literal length to avoid parser desync)
            Matcher lit = LITERAL_LEN_PATTERN.matcher(line);
            if (lit.find()) {
                long len = parseLongSafe(lit.group(1), -1L);
                if (len > MAX_DISCARD_LITERAL_BYTES) {
                    throw new IOException("IMAP literal exceeded safety limit.");
                }
                if (len > 0) {
                    skipExactBytes(in, len);
                }
            }
            String upper = line.toUpperCase(Locale.ROOT);
            if (upper.startsWith(upperTag + " OK")) {
                return new ImapCommandResult(true, false, untagged);
            }
            if (upper.startsWith(upperTag + " NO") || upper.startsWith(upperTag + " BAD")) {
                return new ImapCommandResult(false, true, untagged);
            }
            untagged.add(line);
            if (untagged.size() > 500) {
                return new ImapCommandResult(false, false, untagged);
            }
        }
    }

    private static final class ImapFetchResult {
        final boolean ok;
        final JSArray items;

        ImapFetchResult(boolean ok, JSArray items) {
            this.ok = ok;
            this.items = items;
        }
    }

    private JSArray readImapFetchBatch(BufferedInputStream in, String tag, int maxLiteralBytes) throws IOException {
        return readImapFetchBatchWithStatus(in, tag, maxLiteralBytes).items;
    }

    private ImapFetchResult readImapFetchBatchWithStatus(BufferedInputStream in, String tag, int maxLiteralBytes) throws IOException {
        String upperTag = tag.toUpperCase(Locale.ROOT);
        JSArray results = new JSArray();
        boolean tagOk = false;
        boolean inItem = false;
        String curUid = "";
        StringBuilder headers = new StringBuilder();
        StringBuilder body = new StringBuilder();
        boolean isRead = false;
        boolean isStarred = false;
        List<String> keywords = new ArrayList<>();
        boolean pendingHeader = false;
        boolean pendingBody = false;

        while (true) {
            String line = readLineCrlf(in);
            if (line == null) {
                if (inItem && !curUid.isEmpty()) {
                    JSObject obj = new JSObject();
                    obj.put("uid", curUid);
                    obj.put("isRead", isRead);
                    obj.put("isStarred", isStarred);
                    if (!keywords.isEmpty()) {
                        JSArray kwArr = new JSArray();
                        for (String kw : keywords) kwArr.put(kw);
                        obj.put("keywords", kwArr);
                    }
                    obj.put("rawHeaders", headers.toString());
                    obj.put("rawBody", body.toString());
                    results.put(obj);
                }
                break;
            }
            String upper = line.toUpperCase(Locale.ROOT);

            if (upper.startsWith(upperTag + " OK") || upper.startsWith(upperTag + " NO") || upper.startsWith(upperTag + " BAD")) {
                tagOk = upper.startsWith(upperTag + " OK");
                if (inItem && !curUid.isEmpty()) {
                    JSObject obj = new JSObject();
                    obj.put("uid", curUid);
                    obj.put("isRead", isRead);
                    obj.put("isStarred", isStarred);
                    if (!keywords.isEmpty()) {
                        JSArray kwArr = new JSArray();
                        for (String kw : keywords) kwArr.put(kw);
                        obj.put("keywords", kwArr);
                    }
                    obj.put("rawHeaders", headers.toString());
                    obj.put("rawBody", body.toString());
                    results.put(obj);
                }
                break;
            }

            if (FETCH_START_PATTERN.matcher(line).find()) {
                if (inItem && !curUid.isEmpty()) {
                    JSObject obj = new JSObject();
                    obj.put("uid", curUid);
                    obj.put("isRead", isRead);
                    obj.put("isStarred", isStarred);
                    if (!keywords.isEmpty()) {
                        JSArray kwArr = new JSArray();
                        for (String kw : keywords) kwArr.put(kw);
                        obj.put("keywords", kwArr);
                    }
                    obj.put("rawHeaders", headers.toString());
                    obj.put("rawBody", body.toString());
                    results.put(obj);
                }
                inItem = true;
                curUid = "";
                headers.setLength(0);
                body.setLength(0);
                isRead = false;
                isStarred = false;
                keywords.clear();
                pendingHeader = false;
                pendingBody = false;
            }

            if (inItem) {
                Matcher uidMatch = UID_ATTR_PATTERN.matcher(line);
                if (uidMatch.find()) {
                    curUid = uidMatch.group(1);
                }
                Matcher flagsMatch = FLAGS_ATTR_PATTERN.matcher(line);
                if (flagsMatch.find()) {
                    String inner = flagsMatch.group(1).trim();
                    if (!inner.isEmpty()) {
                        for (String token : inner.split("\\s+")) {
                            String lower = token.toLowerCase(Locale.ROOT);
                            if (lower.equals("\\seen")) {
                                isRead = true;
                            } else if (lower.equals("\\flagged")) {
                                isStarred = true;
                            } else if (!isSystemImapFlag(lower) && !token.startsWith("\\") && SAFE_KEYWORD_PATTERN.matcher(token).matches()) {
                                if (!keywords.contains(token)) keywords.add(token);
                            }
                        }
                    }
                }
            }

            Matcher lit = LITERAL_LEN_PATTERN.matcher(line);
            if (lit.find()) {
                long len = parseLongSafe(lit.group(1), -1L);
                if (len > MAX_DISCARD_LITERAL_BYTES) {
                    throw new IOException("IMAP literal exceeded safety limit.");
                }
                if (len > 0 && len <= maxLiteralBytes) {
                    byte[] data = readExactBytes(in, (int) len);
                    if (inItem) {
                        String text = decodeMailBytes(data);
                        if (upper.contains("BODY[HEADER")) {
                            headers.append(text);
                            pendingHeader = false;
                        } else if (upper.contains("BODY[TEXT]") || pendingBody) {
                            body.append(text);
                            pendingBody = false;
                        } else if (pendingHeader) {
                            headers.append(text);
                            pendingHeader = false;
                        }
                    }
                } else if (len > 0) {
                    skipExactBytes(in, len);
                    pendingHeader = false;
                    pendingBody = false;
                }
            } else if (inItem) {
                if (upper.contains("BODY[HEADER")) pendingHeader = true;
                if (upper.contains("BODY[TEXT]")) pendingBody = true;
            }
        }

        return new ImapFetchResult(tagOk, results);
    }

    private String decodeMailBytes(byte[] data) {
        try {
            CharsetDecoder decoder = StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT);
            return decoder.decode(ByteBuffer.wrap(data)).toString();
        } catch (CharacterCodingException e) {
            return new String(data, WINDOWS_1252);
        }
    }

    private SmtpReply readSmtpReply(BufferedInputStream in) throws IOException {
        int lastCode = 0;
        for (int i = 0; i < 64; i++) {
            String line = readLineCrlf(in);
            if (line == null) {
                throw new IOException("SMTP connection closed unexpectedly.");
            }
            if (line.length() >= 4 && line.charAt(3) == '-') {
                continue;
            }
            Matcher m = SMTP_CODE_PATTERN.matcher(line);
            if (m.find()) {
                lastCode = parseIntSafe(m.group(1), 0);
                return new SmtpReply(lastCode);
            }
        }
        throw new IOException("Invalid SMTP server response.");
    }

    private String readLineCrlf(InputStream in) throws IOException {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        int prev = -1;
        while (true) {
            int b = in.read();
            if (b == -1) {
                if (buf.size() == 0) return null;
                break;
            }
            if (b == '\n') {
                byte[] arr = buf.toByteArray();
                int len = (prev == '\r' && arr.length > 0) ? arr.length - 1 : arr.length;
                return new String(arr, 0, len, StandardCharsets.UTF_8);
            }
            buf.write(b);
            prev = b;
            if (buf.size() > MAX_LINE_BYTES) {
                throw new IOException("Server line exceeded maximum allowed size.");
            }
        }
        return buf.toString("UTF-8");
    }

    private byte[] readExactBytes(InputStream in, int length) throws IOException {
        byte[] result = new byte[length];
        int offset = 0;
        while (offset < length) {
            int read = in.read(result, offset, length - offset);
            if (read == -1) {
                throw new IOException("Unexpected end of IMAP literal stream.");
            }
            offset += read;
        }
        return result;
    }

    private void skipExactBytes(InputStream in, long length) throws IOException {
        byte[] discard = new byte[8192];
        long remaining = length;
        while (remaining > 0) {
            int toRead = (int) Math.min(discard.length, remaining);
            int read = in.read(discard, 0, toRead);
            if (read == -1) {
                throw new IOException("Unexpected end of IMAP literal stream.");
            }
            remaining -= read;
        }
    }

    private long parseLongSafe(String s, long fallback) {
        try {
            return Long.parseLong(s);
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    private void sendCommand(OutputStream out, String command) throws IOException {
        out.write((command + "\r\n").getBytes(StandardCharsets.UTF_8));
        out.flush();
    }

    private String dotStuff(String input) {
        StringBuilder normalizedBody = new StringBuilder();
        String normalized = input.replace("\r\n", "\n").replace("\r", "\n");
        String[] lines = normalized.split("\n", -1);
        for (int i = 0; i < lines.length; i++) {
            String line = lines[i];
            if (line.startsWith(".")) normalizedBody.append('.');
            normalizedBody.append(line);
            if (i < lines.length - 1) normalizedBody.append("\r\n");
        }
        return normalizedBody.toString();
    }

    private String buildRfc5322Message(
        String fromEmail,
        String fromName,
        String toEmail,
        List<String> ccList,
        String replyTo,
        String inReplyTo,
        List<String> references,
        boolean autoSubmitted,
        String subject,
        String body,
        String bodyHtml,
        List<String[]> attachments
    ) {
        SimpleDateFormat sdf = new SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss Z", Locale.US);
        sdf.setTimeZone(TimeZone.getDefault());
        String dateHeader = sdf.format(new Date());
        int atIdx = fromEmail.indexOf('@');
        String domain = atIdx >= 0 ? fromEmail.substring(atIdx + 1) : "fokusmail.local";

        StringBuilder sb = new StringBuilder();
        if (!fromName.isEmpty()) {
            String safeDisplay = fromName.replace("\"", "");
            if (isAscii(safeDisplay)) {
                sb.append("From: \"").append(safeDisplay).append("\" <").append(fromEmail).append(">\r\n");
            } else {
                sb.append("From: ").append(encodeMimeHeader(safeDisplay)).append(" <").append(fromEmail).append(">\r\n");
            }
        } else {
            sb.append("From: <").append(fromEmail).append(">\r\n");
        }
        sb.append("To: <").append(toEmail).append(">\r\n");
        if (ccList != null && !ccList.isEmpty()) {
            sb.append("Cc: ");
            for (int i = 0; i < ccList.size(); i++) {
                if (i > 0) sb.append(", ");
                sb.append('<').append(ccList.get(i)).append('>');
            }
            sb.append("\r\n");
        }
        if (replyTo != null && !replyTo.isEmpty()) {
            sb.append("Reply-To: <").append(replyTo).append(">\r\n");
        }
        if (inReplyTo != null && !inReplyTo.isEmpty()) {
            sb.append("In-Reply-To: ").append(inReplyTo).append("\r\n");
        }
        if (references != null && !references.isEmpty()) {
            sb.append("References: ");
            for (int i = 0; i < references.size(); i++) {
                if (i > 0) sb.append(' ');
                sb.append(references.get(i));
            }
            sb.append("\r\n");
        }
        if (autoSubmitted) {
            sb.append("Auto-Submitted: auto-replied\r\n");
            sb.append("Precedence: bulk\r\n");
        }
        sb.append("Subject: ").append(encodeMimeHeader(subject)).append("\r\n");
        sb.append("Date: ").append(dateHeader).append("\r\n");
        sb.append("Message-ID: <").append(UUID.randomUUID().toString()).append("@").append(domain).append(">\r\n");
        sb.append("MIME-Version: 1.0\r\n");

        String normalizedBody = dotStuff(body);
        boolean hasHtml = bodyHtml != null && !bodyHtml.trim().isEmpty();
        boolean hasAtt = attachments != null && !attachments.isEmpty();

        if (!hasAtt && !hasHtml) {
            sb.append("Content-Type: text/plain; charset=UTF-8\r\n");
            sb.append("Content-Transfer-Encoding: 8bit\r\n\r\n");
            sb.append(normalizedBody);
            return sb.toString();
        }

        if (!hasAtt) {
            String altBoundary = "=_FokusMailAlt_" + UUID.randomUUID().toString().replace("-", "");
            sb.append("Content-Type: multipart/alternative; boundary=\"").append(altBoundary).append("\"\r\n\r\n");
            sb.append("--").append(altBoundary).append("\r\n");
            sb.append("Content-Type: text/plain; charset=UTF-8\r\n");
            sb.append("Content-Transfer-Encoding: 8bit\r\n\r\n");
            sb.append(normalizedBody).append("\r\n");
            sb.append("--").append(altBoundary).append("\r\n");
            sb.append("Content-Type: text/html; charset=UTF-8\r\n");
            sb.append("Content-Transfer-Encoding: 8bit\r\n\r\n");
            sb.append(dotStuff(bodyHtml)).append("\r\n");
            sb.append("--").append(altBoundary).append("--");
            return sb.toString();
        }

        String boundary = "=_FokusMail_" + UUID.randomUUID().toString().replace("-", "");
        sb.append("Content-Type: multipart/mixed; boundary=\"").append(boundary).append("\"\r\n\r\n");
        if (hasHtml) {
            String altBoundary = "=_FokusMailAlt_" + UUID.randomUUID().toString().replace("-", "");
            sb.append("--").append(boundary).append("\r\n");
            sb.append("Content-Type: multipart/alternative; boundary=\"").append(altBoundary).append("\"\r\n\r\n");
            sb.append("--").append(altBoundary).append("\r\n");
            sb.append("Content-Type: text/plain; charset=UTF-8\r\n");
            sb.append("Content-Transfer-Encoding: 8bit\r\n\r\n");
            sb.append(normalizedBody).append("\r\n");
            sb.append("--").append(altBoundary).append("\r\n");
            sb.append("Content-Type: text/html; charset=UTF-8\r\n");
            sb.append("Content-Transfer-Encoding: 8bit\r\n\r\n");
            sb.append(dotStuff(bodyHtml)).append("\r\n");
            sb.append("--").append(altBoundary).append("--\r\n");
        } else {
            sb.append("--").append(boundary).append("\r\n");
            sb.append("Content-Type: text/plain; charset=UTF-8\r\n");
            sb.append("Content-Transfer-Encoding: 8bit\r\n\r\n");
            sb.append(normalizedBody).append("\r\n");
        }

        for (String[] att : attachments) {
            String name = att[0];
            String mime = att[1];
            String b64 = att[2];
            String encName = isAscii(name) ? "\"" + name.replace("\"", "_") + "\"" : "\"" + encodeMimeHeader(name) + "\"";
            String rfc5987 = name;
            try {
                rfc5987 = URLEncoder.encode(name, "UTF-8").replace("+", "%20");
            } catch (Exception ignored) {
                // keep fallback
            }
            sb.append("--").append(boundary).append("\r\n");
            sb.append("Content-Type: ").append(mime).append("; name=").append(encName).append("\r\n");
            sb.append("Content-Disposition: attachment; filename=").append(encName).append("; filename*=UTF-8''").append(rfc5987).append("\r\n");
            sb.append("Content-Transfer-Encoding: base64\r\n\r\n");
            for (int i = 0; i < b64.length(); i += 76) {
                sb.append(b64, i, Math.min(b64.length(), i + 76)).append("\r\n");
            }
        }
        sb.append("--").append(boundary).append("--");
        return sb.toString();
    }

    private String encodeMimeHeader(String value) {
        if (isAscii(value)) return value;
        String b64 = Base64.encodeToString(value.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
        return "=?UTF-8?B?" + b64 + "?=";
    }

    private boolean isAscii(String s) {
        for (int i = 0; i < s.length(); i++) {
            if (s.charAt(i) > 127) return false;
        }
        return true;
    }

    private boolean isValidPublicHostname(String host) {
        if (host.isEmpty() || CONTROL_CHARS.matcher(host).find()) return false;
        if ("localhost".equals(host) || host.endsWith(".local") || host.endsWith(".internal")) return false;
        if ("metadata.google.internal".equals(host)) return false;
        return HOSTNAME_PATTERN.matcher(host).matches();
    }

    private boolean isValidCredential(String value, int maxLen) {
        return value != null && !value.isEmpty() && value.length() <= maxLen && !CONTROL_CHARS.matcher(value).find();
    }

    private boolean isValidEmail(String value) {
        return value != null && value.length() <= 254 && !CONTROL_CHARS.matcher(value).find() && EMAIL_PATTERN.matcher(value).matches();
    }

    private String unescapeImapQuoted(String value) {
        return value.replace("\\\"", "\"").replace("\\\\", "\\");
    }

    private String escapeImapQuoted(String value) {
        return "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\"";
    }

    private String safeTrim(String s) {
        return s == null ? "" : s.trim();
    }

    private String trimLower(String s) {
        return safeTrim(s).toLowerCase(Locale.ROOT);
    }

    private String stripControlChars(String s) {
        if (s == null) return "";
        return CONTROL_CHARS.matcher(s).replaceAll("").trim();
    }

    private int parseIntSafe(String s, int fallback) {
        try {
            return Integer.parseInt(s);
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    private void resolveError(PluginCall call, String code, String message) {
        JSObject ret = new JSObject();
        ret.put("ok", false);
        ret.put("code", code);
        ret.put("message", message);
        call.resolve(ret);
    }

    private void closeQuietly(Socket s) {
        if (s != null) {
            try {
                s.close();
            } catch (IOException ignored) {
                // ignore close errors
            }
        }
    }

    private static final class BlockedHostException extends Exception {
        BlockedHostException(String message) {
            super(message);
        }
    }

    private static final class SmtpAuthException extends Exception {
        SmtpAuthException(String message) {
            super(message);
        }
    }

    private static final class ImapCommandResult {
        final boolean ok;
        final boolean authRejected;
        final List<String> untaggedLines;

        ImapCommandResult(boolean ok, boolean authRejected, List<String> untaggedLines) {
            this.ok = ok;
            this.authRejected = authRejected;
            this.untaggedLines = untaggedLines;
        }
    }

    private static final class SmtpReply {
        final int code;

        SmtpReply(int code) {
            this.code = code;
        }
    }

    private static final class SmtpSession {
        final Socket socket;
        final BufferedInputStream in;
        final OutputStream out;

        SmtpSession(Socket socket, BufferedInputStream in, OutputStream out) {
            this.socket = socket;
            this.in = in;
            this.out = out;
        }
    }
}
