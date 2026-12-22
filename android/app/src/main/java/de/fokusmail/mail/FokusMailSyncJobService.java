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
        try {
            accounts = new JSONArray(json);
        } catch (Exception e) {
            return;
        }

        int totalNew = 0;
        String firstAccountLabel = "";
        for (int i = 0; i < accounts.length(); i++) {
            JSONObject acc = accounts.optJSONObject(i);
            if (acc == null) continue;
            String id = acc.optString("id", "");
            String displayName = acc.optString("displayName", "Postfach");
            String host = acc.optString("host", "").trim().toLowerCase(Locale.ROOT);
            int port = acc.optInt("port", 993);
            String username = acc.optString("username", "");
            String password = acc.optString("password", "");
            if (id.isEmpty() || host.isEmpty() || port != 993 || username.isEmpty() || password.isEmpty()) continue;

            long highestUnseen = checkHighestUnseenUid(host, port, username, password);
            if (highestUnseen <= 0) continue;

            String uidKey = KEY_LAST_UID_PREFIX + id;
            long prevHighest = prefs.getLong(uidKey, -1L);
            prefs.edit().putLong(uidKey, Math.max(prevHighest, highestUnseen)).apply();
            if (prevHighest >= 0 && highestUnseen > prevHighest) {
                totalNew += 1;
                if (firstAccountLabel.isEmpty()) firstAccountLabel = displayName;
            }
        }

        if (totalNew > 0) {
            postNotification(
                totalNew == 1 ? "Neue E-Mail in FokusMail" : totalNew + " Postfächer mit neuen E-Mails",
                totalNew == 1
                    ? "Posteingang von „" + firstAccountLabel + "“ enthält neue Nachrichten."
                    : "Tippen, um deine neuen Nachrichten verschlüsselt abzurufen."
            );
        }
    }

    private long checkHighestUnseenUid(String host, int port, String username, String password) {
        SSLSocket socket = null;
        try {
            InetAddress[] addrs = InetAddress.getAllByName(host);
            InetAddress target = null;
            for (InetAddress a : addrs) {
                if (isPublicAddress(a)) {
                    target = a;
                    break;
                }
            }
            if (target == null) return -1L;

            Socket raw = new Socket();
            raw.connect(new InetSocketAddress(target, port), 10_000);
            raw.setSoTimeout(15_000);
            SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
            socket = (SSLSocket) factory.createSocket(raw, host, port, true);
            SSLParameters sslParams = socket.getSSLParameters();
            sslParams.setServerNames(Collections.singletonList(new SNIHostName(host)));
            socket.setSSLParameters(sslParams);
            socket.startHandshake();
            HostnameVerifier hv = HttpsURLConnection.getDefaultHostnameVerifier();
            if (!hv.verify(host, socket.getSession())) {
                return -1L;
            }

            BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
            OutputStream out = socket.getOutputStream();
            if (readLine(in) == null) return -1L;

            writeCmd(out, "J1 LOGIN " + escapeImap(username) + " " + escapeImap(password));
            if (!waitOk(in, "J1", null)) return -1L;

            writeCmd(out, "J2 EXAMINE \"INBOX\"");
            if (!waitOk(in, "J2", null)) return -1L;

            List<String> lines = new ArrayList<>();
            writeCmd(out, "J3 UID SEARCH UNSEEN");
            if (!waitOk(in, "J3", lines)) return -1L;

            long maxUid = 0L;
            for (String line : lines) {
                if (line.toUpperCase(Locale.ROOT).startsWith("* SEARCH")) {
                    Matcher m = UID_DIGITS.matcher(line.substring(8));
                    while (m.find()) {
                        try {
                            long uid = Long.parseLong(m.group(1));
                            if (uid > maxUid) maxUid = uid;
                        } catch (NumberFormatException ignored) {
                            // skip malformed token
                        }
                    }
                }
            }
            try {
                writeCmd(out, "Z99 LOGOUT");
            } catch (Exception ignored) {
                // ignore logout error
            }
            return maxUid;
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

    private void postNotification(String title, String body) {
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
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent pi = launch != null
            ? PendingIntent.getActivity(this, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
            : null;
        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_dialog_email)
            .setContentTitle(title)
            .setContentText(body)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT);
        if (pi != null) b.setContentIntent(pi);
        NotificationManagerCompat.from(this).notify(4201, b.build());
    }

    private static boolean isPublicAddress(InetAddress addr) {
        if (addr.isAnyLocalAddress() || addr.isLoopbackAddress() || addr.isLinkLocalAddress()
            || addr.isSiteLocalAddress() || addr.isMulticastAddress()) {
            return false;
        }
        if (addr instanceof Inet4Address) {
            byte[] b = addr.getAddress();
            int a = b[0] & 0xff;
            int c = b[1] & 0xff;
            if (a == 100 && c >= 64 && c <= 127) return false;
            if (a == 0 || a >= 224) return false;
            return true;
        }
        if (addr instanceof Inet6Address) {
            byte[] b = addr.getAddress();
            if ((b[0] & 0xfe) == 0xfc) return false;
            return true;
        }
        return false;
    }

    private static String escapeImap(String s) {
        return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\r", "").replace("\n", "") + "\"";
    }

    private static void writeCmd(OutputStream out, String cmd) throws Exception {
        out.write((cmd + "\r\n").getBytes(StandardCharsets.UTF_8));
        out.flush();
    }

    private static String readLine(BufferedInputStream in) throws Exception {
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

    private static boolean waitOk(BufferedInputStream in, String tag, List<String> collect) throws Exception {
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
