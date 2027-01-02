package de.fokusmail.mail;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobParameters;
import android.app.job.JobService;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import java.io.BufferedInputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HostnameVerifier;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SNIHostName;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Pure Android SDK background inbox checker using JobScheduler + Android Keystore AES-256-GCM.
 * Connects directly over TLS 1.2+ to check for new unread UIDs without external dependencies.
 */
public class FokusMailSyncJobService extends JobService {

    public static final int JOB_ID = 4201;
    public static final String PREFS_NAME = "fokusmail_bg_sync";
    public static final String KEY_ACCOUNTS_ENC = "accounts_enc_v1";
    public static final String KEY_ENABLED = "enabled";
    public static final String KEY_SHOW_PREVIEW = "show_preview";
    public static final String KEY_NOTIFICATION_SCOPE = "notification_scope";
    public static final String KEY_QUIET_ENABLED = "quiet_enabled";
    public static final String KEY_QUIET_START = "quiet_start";
    public static final String KEY_QUIET_END = "quiet_end";
    public static final String EXTRA_ACCOUNT = "fm_account";
    public static final String EXTRA_UID = "fm_uid";
    private static final int MAX_DETAILS = 5;
    private static final String KEY_LAST_UID_PREFIX = "last_uid_";
    private static final String KEYSTORE_ALIAS = "fokusmail_bg_sync_key_v1";
    private static final String CHANNEL_ID = "fokusmail_incoming";
    private static final Pattern UID_DIGITS = Pattern.compile("\\b(\\d+)\\b");

    @Override
    public boolean onStartJob(final JobParameters params) {
        final SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        if (!prefs.getBoolean(KEY_ENABLED, false)) {
            return false;
        }
        new Thread(() -> {
            try {
                runCheck(prefs);
            } catch (Exception ignored) {
                // Silent retry on next scheduled window
            } finally {
                jobFinished(params, false);
            }
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true;
    }

    private void runCheck(SharedPreferences prefs) {
        String enc = prefs.getString(KEY_ACCOUNTS_ENC, "");
        if (enc == null || enc.isEmpty()) return;
        String json = decryptWithKeystore(enc);
        if (json == null || json.isEmpty()) return;

        JSONArray accounts;
        JSONObject policy;
        try {
            JSONObject config = new JSONObject(json);
            accounts = config.getJSONArray("accounts");
            policy = config.getJSONObject("policy");
        } catch (Exception e) {
            // Previous versions stored only credentials; wait for a fresh policy.
            return;
        }

        String scope = prefs.getString(KEY_NOTIFICATION_SCOPE, "off");
        if (!"all".equals(scope) && !"relevant".equals(scope) && !"priority_only".equals(scope)) return;
        if (isQuietNow(prefs)) return;
        for (int i = 0; i < accounts.length(); i++) {
            JSONObject acc = accounts.optJSONObject(i);
            if (acc == null) continue;
            String id = acc.optString("id", "");
            String displayName = acc.optString("displayName", "Postfach");
            String host = acc.optString("host", "").trim().toLowerCase(Locale.ROOT);
            int port = acc.optInt("port", 993);
            String username = acc.optString("username", "");
            String password = acc.optString("password", "");
            if (id.isEmpty() || !isValidPublicHostname(host) || port != 993
                || username.isEmpty() || password.isEmpty()
                || hasControlChars(username) || hasControlChars(password)) {
                continue;
            }

            String search = notificationSearch(scope, acc.optString("keywordMode", "off"));
            if (search == null) continue;
            String uidKey = KEY_LAST_UID_PREFIX + id + ":classified_v1";
            long prevHighest = prefs.getLong(uidKey, -1L);
            List<NewMail> found = new ArrayList<>();
            long highestUnseen = checkHighestUnseenUid(host, port, username, password, prevHighest, search, found);
            if (highestUnseen < 0) continue;

            if (!isCurrentConfig(prefs, enc, scope)) continue;
            boolean completed = true;
            for (NewMail mail : found) {
                if (!isCurrentConfig(prefs, enc, scope)) { completed = false; break; }
                if (BackgroundMailClassifier.shouldNotify(mail.input, policy, acc.optString("keywordMode", "off"), scope)) {
                    postNotification(id, displayName, mail, prefs.getBoolean(KEY_SHOW_PREVIEW, false));
                }
                prefs.edit().putLong(uidKey, Math.max(prevHighest, mail.uid)).apply();
            }
            if (completed) prefs.edit().putLong(uidKey, Math.max(prevHighest, highestUnseen)).apply();
        }
    }

    private static boolean isCurrentConfig(SharedPreferences prefs, String enc, String scope) {
        return scope.equals(prefs.getString(KEY_NOTIFICATION_SCOPE, "off"))
            && prefs.getBoolean(KEY_ENABLED, false) && !isQuietNow(prefs)
            && enc.equals(prefs.getString(KEY_ACCOUNTS_ENC, ""));
    }

    // Search all unread candidates; classification is mandatory before posting.
    static String notificationSearch(String scope, String keywordMode) {
        return "all".equals(scope) || "relevant".equals(scope) || "priority_only".equals(scope) ? "UNSEEN" : null;
    }

    private static int minuteOfDay(String value) {
        if (value == null || !value.matches("(?:[01][0-9]|2[0-3]):[0-5][0-9]")) return -1;
        return Integer.parseInt(value.substring(0, 2)) * 60 + Integer.parseInt(value.substring(3));
    }

    private static boolean isQuietNow(SharedPreferences prefs) {
        if (!prefs.getBoolean(KEY_QUIET_ENABLED, false)) return false;
        int start = minuteOfDay(prefs.getString(KEY_QUIET_START, "22:00"));
        int end = minuteOfDay(prefs.getString(KEY_QUIET_END, "07:00"));
        if (start < 0 || end < 0) return false;
        java.util.Calendar now = java.util.Calendar.getInstance();
        int minute = now.get(java.util.Calendar.HOUR_OF_DAY) * 60 + now.get(java.util.Calendar.MINUTE);
        return start <= end ? minute >= start && minute < end : minute >= start || minute < end;
    }

    private static final class NewMail {
        long uid;
        String from = "";
        String subject = "";
        String snippet = "";
        final BackgroundMailClassifier.Input input = new BackgroundMailClassifier.Input();
    }

    private long checkHighestUnseenUid(String host, int port, String username, String password,
                                       long prevHighest, String search, List<NewMail> found) {
        SSLSocket socket = null;
        try {
            socket = openVerifiedTlsSocket(host, port);

            BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
            OutputStream out = socket.getOutputStream();
            if (readLine(in) == null) return -1L;

            writeCmd(out, "J1 LOGIN " + escapeImap(username) + " " + escapeImap(password));
            if (!waitOk(in, "J1", null)) return -1L;

            writeCmd(out, "J2 EXAMINE \"INBOX\"");
            List<String> examine = new ArrayList<>();
            if (!waitOk(in, "J2", examine)) return -1L;
            long uidNext = -1;
            Pattern nextPattern = Pattern.compile("(?i)\\[UIDNEXT (\\d+)\\]");
            for (String line : examine) {
                Matcher next = nextPattern.matcher(line);
                if (next.find()) uidNext = Long.parseLong(next.group(1));
            }

            List<String> lines = new ArrayList<>();
            writeCmd(out, "J3 UID SEARCH " + search);
            if (!waitOk(in, "J3", lines)) return -1L;

            long maxUid = 0L;
            List<Long> fresh = new ArrayList<>();
            for (String line : lines) {
                if (line.toUpperCase(Locale.ROOT).startsWith("* SEARCH")) {
                    Matcher m = UID_DIGITS.matcher(line.substring(8));
                    while (m.find()) {
                        try {
                            long uid = Long.parseLong(m.group(1));
                            if (uid > maxUid) maxUid = uid;
                            if (prevHighest >= 0 && uid > prevHighest) fresh.add(uid);
                        } catch (NumberFormatException ignored) {
                            // skip malformed token
                        }
                    }
                }
            }
            Collections.sort(fresh);
            int n = 0;
            for (long uid : fresh.subList(0, Math.min(MAX_DETAILS, fresh.size()))) {
                NewMail mail = new NewMail();
                mail.uid = uid;
                // Fetch metadata even when the user has hidden notification previews.
                // A failed FETCH must not advance the cursor past this message.
                fetchPreview(in, out, "P" + (n++), mail);
                found.add(mail);
            }
            try {
                writeCmd(out, "Z99 LOGOUT");
            } catch (Exception ignored) {
                // ignore logout error
            }
            // Do not discard older unreported UIDs when more than one batch arrives.
            return fresh.size() > MAX_DETAILS ? fresh.get(MAX_DETAILS - 1) : Math.max(maxUid, uidNext - 1);
        } catch (Exception ignored) {
            return -1L;
        } finally {
            try {
                if (socket != null) socket.close();
            } catch (Exception ignored) {
                // ignore close error
            }
        }
    }

    private static void fetchPreview(BufferedInputStream in, OutputStream out, String tag, NewMail mail) throws Exception {
        writeCmd(out, tag + " UID FETCH " + mail.uid
            + " (UID FLAGS BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT LIST-UNSUBSCRIBE CONTENT-TYPE CONTENT-TRANSFER-ENCODING)] BODY.PEEK[TEXT]<0.65536>)");
        String headers = "";
        String body = "";
        boolean receivedBody = false, receivedFlags = false, ok = false;
        Pattern flags = Pattern.compile("(?i)\\bFLAGS\\s*\\(([^)]*)\\)");
        Pattern literal = Pattern.compile("\\{(\\d+)\\}$");
        for (int count = 0; count < 200; count++) {
            String line = readLine(in);
            if (line == null) break;
            if (line.startsWith(tag + " ")) { ok = line.toUpperCase(Locale.ROOT).startsWith(tag + " OK"); break; }
            Matcher flagMatch = flags.matcher(line);
            if (flagMatch.find()) { mail.input.flags = flagMatch.group(1); receivedFlags = true; }
            Matcher m = literal.matcher(line);
            if (!m.find()) continue;
            int length = Integer.parseInt(m.group(1));
            if (length > 65536) throw new Exception("Literal too long");
            byte[] data = new byte[length];
            int read = 0;
            while (read < length) {
                int r = in.read(data, read, length - read);
                if (r < 0) throw new Exception("Unexpected end");
                read += r;
            }
            String value = new String(data, StandardCharsets.ISO_8859_1);
            if (line.toUpperCase(Locale.ROOT).contains("BODY[HEADER")) headers = value;
            else if (line.toUpperCase(Locale.ROOT).contains("BODY[TEXT]")) { body = value; receivedBody = true; }
        }
        if (!ok || headers.isEmpty() || !receivedBody || !receivedFlags) throw new Exception("Incomplete mail FETCH");
        String rawFrom = MailPreview.words(MailPreview.header(headers, "From"));
        String strippedFrom = rawFrom.replaceAll("\\s*<[^>]*>\\s*$", "").replace("\"", "").trim();
        mail.from = strippedFrom.isEmpty() ? rawFrom.replaceAll("[<>\"']", "").trim() : strippedFrom;
        mail.subject = MailPreview.words(MailPreview.header(headers, "Subject")).trim();
        mail.snippet = MailPreview.snippet(headers, body);
        Matcher address = Pattern.compile("(?i)<([^<>]+@[^<>]+)>").matcher(rawFrom);
        mail.input.email = address.find() ? address.group(1).trim() : rawFrom.trim();
        if (!mail.input.email.contains("@")) mail.input.email = "";
        mail.input.name = mail.from;
        mail.input.to = MailPreview.words(MailPreview.header(headers, "To"));
        mail.input.subject = mail.subject;
        mail.input.unsubscribe = !MailPreview.header(headers, "List-Unsubscribe").isEmpty();
        mail.input.body = MailPreview.classificationText(headers, body);
        mail.input.complete = body.length() < 65536;
    }

    private void postNotification(String accountId, String accountName, NewMail mail, boolean showPreview) {
        if (Build.VERSION.SDK_INT >= 33) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
                return;
            }
        }
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID,
                "Eingehende E-Mails",
                NotificationManager.IMPORTANCE_DEFAULT
            );
            nm.createNotificationChannel(ch);
        }
        int notificationId = (accountId + ":" + mail.uid).hashCode();
        Intent open = new Intent(this, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .setData(android.net.Uri.parse("fokusmail://notification/" + android.net.Uri.encode(accountId) + "/" + mail.uid))
            .putExtra(EXTRA_ACCOUNT, accountId)
            .putExtra(EXTRA_UID, String.valueOf(mail.uid));
        PendingIntent pi = PendingIntent.getActivity(this, notificationId, open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        boolean detailed = showPreview && !(mail.from.isEmpty() && mail.subject.isEmpty());
        String title = detailed && !mail.from.isEmpty() ? mail.from : "Neue E-Mail in FokusMail";
        String text = detailed ? (mail.subject.isEmpty() ? "(Kein Betreff)" : mail.subject) : "Neue Nachricht in „" + accountName + "“.";
        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_dialog_email)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(pi)
            .setAutoCancel(true)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .addAction(
                0,
                "Gelesen",
                createActionPendingIntent(
                    FokusMailNotificationActionReceiver.ACTION_MARK_READ,
                    accountId,
                    mail.uid,
                    notificationId,
                    1
                )
            )
            .addAction(
                0,
                "Archivieren",
                createActionPendingIntent(
                    FokusMailNotificationActionReceiver.ACTION_ARCHIVE,
                    accountId,
                    mail.uid,
                    notificationId,
                    2
                )
            )
            .addAction(
                0,
                "Löschen",
                createActionPendingIntent(
                    FokusMailNotificationActionReceiver.ACTION_DELETE,
                    accountId,
                    mail.uid,
                    notificationId,
                    3
                )
            );
        if (detailed && !mail.snippet.isEmpty()) {
            b.setStyle(new NotificationCompat.BigTextStyle().bigText(mail.subject + "\n" + mail.snippet));
        }
        NotificationManagerCompat.from(this).notify(notificationId, b.build());
    }

    private PendingIntent createActionPendingIntent(String action, String accountId, long uid, int notificationId, int slot) {
        Intent actionIntent = new Intent(this, FokusMailNotificationActionReceiver.class)
            .setAction(action)
            .putExtra(EXTRA_ACCOUNT, accountId)
            .putExtra(EXTRA_UID, String.valueOf(uid))
            .putExtra(FokusMailNotificationActionReceiver.EXTRA_NOTIFICATION_ID, notificationId);
        int requestCode = notificationId * 31 + slot;
        return PendingIntent.getBroadcast(
            this,
            requestCode,
            actionIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }



    private static final Pattern HOSTNAME_PATTERN =
        Pattern.compile("^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$");
    private static final Pattern CONTROL_CHARS = Pattern.compile("[\\x00-\\x1f\\x7f]");

    static boolean hasControlChars(String s) {
        return s != null && CONTROL_CHARS.matcher(s).find();
    }

    static boolean isValidPublicHostname(String host) {
        if (host == null || host.isEmpty() || hasControlChars(host)) return false;
        String lower = host.trim().toLowerCase(Locale.ROOT);
        if ("localhost".equals(lower) || lower.endsWith(".local") || lower.endsWith(".internal")
            || "metadata.google.internal".equals(lower)) {
            return false;
        }
        return HOSTNAME_PATTERN.matcher(lower).matches();
    }

    static SSLSocket openVerifiedTlsSocket(String host, int port) throws Exception {
        if (!isValidPublicHostname(host)) {
            throw new SecurityException("Blocked hostname");
        }
        InetAddress[] addrs = InetAddress.getAllByName(host);
        if (addrs == null || addrs.length == 0) {
            throw new SecurityException("No DNS results");
        }
        // Reject if ANY resolved address is private/reserved (prevents dual-stack SSRF bypass)
        for (InetAddress a : addrs) {
            if (!isPublicAddress(a)) {
                throw new SecurityException("Blocked non-public address");
            }
        }
        InetAddress target = addrs[0];
        Socket raw = new Socket();
        raw.connect(new InetSocketAddress(target, port), 10_000);
        raw.setSoTimeout(15_000);
        SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
        SSLSocket socket = (SSLSocket) factory.createSocket(raw, host, port, true);
        try {
            List<String> enabled = new ArrayList<>();
            for (String proto : socket.getSupportedProtocols()) {
                if ("TLSv1.3".equals(proto) || "TLSv1.2".equals(proto)) {
                    enabled.add(proto);
                }
            }
            if (!enabled.isEmpty()) {
                socket.setEnabledProtocols(enabled.toArray(new String[0]));
            }
            SSLParameters sslParams = socket.getSSLParameters();
            sslParams.setServerNames(Collections.singletonList(new SNIHostName(host)));
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                sslParams.setEndpointIdentificationAlgorithm("HTTPS");
            }
            socket.setSSLParameters(sslParams);
            socket.startHandshake();
            HostnameVerifier hv = HttpsURLConnection.getDefaultHostnameVerifier();
            if (!hv.verify(host, socket.getSession())) {
                throw new SecurityException("TLS hostname verification failed");
            }
            return socket;
        } catch (Exception e) {
            try {
                socket.close();
            } catch (Exception ignored) {
                // ignore close error
            }
            throw e;
        }
    }

    static boolean isPublicAddress(InetAddress addr) {
        if (addr == null || addr.isAnyLocalAddress() || addr.isLoopbackAddress()
            || addr.isLinkLocalAddress() || addr.isSiteLocalAddress() || addr.isMulticastAddress()) {
            return false;
        }
        if (addr instanceof Inet4Address) {
            byte[] b = addr.getAddress();
            int a = b[0] & 0xff;
            int c = b[1] & 0xff;
            if (a == 100 && c >= 64 && c <= 127) return false; // CGNAT
            if (a == 0 || a >= 224) return false; // "this network" / multicast / reserved
            if (a == 192 && c == 0 && (b[2] & 0xff) == 2) return false; // TEST-NET-1
            if (a == 198 && (c == 18 || c == 19)) return false; // benchmarking
            return true;
        }
        if (addr instanceof Inet6Address) {
            byte[] b = addr.getAddress();
            if (b.length != 16) return false;
            int b0 = b[0] & 0xff;
            int b1 = b[1] & 0xff;
            int b2 = b[2] & 0xff;
            int b3 = b[3] & 0xff;
            // Unique local fc00::/7
            if ((b0 & 0xfe) == 0xfc) return false;
            // Discard-only 100::/64
            if (b0 == 0x01 && b1 == 0x00 && b2 == 0x00 && b3 == 0x00) return false;
            // Documentation 2001:db8::/32
            if (b0 == 0x20 && b1 == 0x01 && b2 == 0x0d && b3 == 0xb8) return false;
            // 6to4 2002::/16
            if (b0 == 0x20 && b1 == 0x02) return false;
            // NAT64 64:ff9b::/96
            if (b0 == 0x00 && b1 == 0x64 && b2 == 0xff && b3 == 0x9b) return false;
            // IPv4-mapped (::ffff:a.b.c.d) or IPv4-compatible (::a.b.c.d)
            boolean zeroPrefix = true;
            for (int i = 0; i < 10; i++) {
                if (b[i] != 0) {
                    zeroPrefix = false;
                    break;
                }
            }
            if (zeroPrefix) {
                boolean isMapped = (b[10] & 0xff) == 0xff && (b[11] & 0xff) == 0xff;
                boolean isCompat = b[10] == 0 && b[11] == 0;
                if (isMapped || isCompat) {
                    try {
                        byte[] v4 = new byte[] {b[12], b[13], b[14], b[15]};
                        return isPublicAddress(InetAddress.getByAddress(v4));
                    } catch (Exception e) {
                        return false;
                    }
                }
            }
            return true;
        }
        return false;
    }

    static String escapeImap(String s) {
        return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\r", "").replace("\n", "") + "\"";
    }

    static void writeCmd(OutputStream out, String cmd) throws Exception {
        out.write((cmd + "\r\n").getBytes(StandardCharsets.UTF_8));
        out.flush();
    }

    static String readLine(BufferedInputStream in) throws Exception {
        StringBuilder sb = new StringBuilder();
        int prev = -1;
        int cur;
        while ((cur = in.read()) != -1) {
            if (cur == '\n') {
                if (prev == '\r' && sb.length() > 0) sb.setLength(sb.length() - 1);
                return sb.toString();
            }
            sb.append((char) cur);
            if (sb.length() > 65536) throw new Exception("Line too long");
            prev = cur;
        }
        return sb.length() > 0 ? sb.toString() : null;
    }

    static boolean waitOk(BufferedInputStream in, String tag, List<String> collect) throws Exception {
        String upperTag = tag.toUpperCase(Locale.ROOT);
        int count = 0;
        while (count++ < 2000) {
            String line = readLine(in);
            if (line == null) return false;
            String up = line.toUpperCase(Locale.ROOT);
            if (up.startsWith(upperTag + " OK")) return true;
            if (up.startsWith(upperTag + " NO") || up.startsWith(upperTag + " BAD")) return false;
            if (collect != null) collect.add(line);
        }
        return false;
    }

    public static String encryptWithKeystore(String plaintext) {
        try {
            SecretKey key = getOrCreateKey();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key);
            byte[] iv = cipher.getIV();
            byte[] ct = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
            return Base64.encodeToString(iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(ct, Base64.NO_WRAP);
        } catch (Exception e) {
            return null;
        }
    }

    public static String decryptWithKeystore(String encoded) {
        try {
            String[] parts = encoded.split(":", 2);
            if (parts.length != 2) return null;
            byte[] iv = Base64.decode(parts[0], Base64.NO_WRAP);
            byte[] ct = Base64.decode(parts[1], Base64.NO_WRAP);
            SecretKey key = getOrCreateKey();
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
            return new String(cipher.doFinal(ct), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        }
    }

    private static SecretKey getOrCreateKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEYSTORE_ALIAS)) {
            return ((KeyStore.SecretKeyEntry) ks.getEntry(KEYSTORE_ALIAS, null)).getSecretKey();
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        kg.init(
            new KeyGenParameterSpec.Builder(
                KEYSTORE_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        return kg.generateKey();
    }
}
