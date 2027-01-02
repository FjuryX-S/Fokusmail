package de.fokusmail.mail;

import static org.junit.Assert.*;
import org.junit.Test;

public class NotificationScopeTest {
    private BackgroundMailClassifier.Input mail(String email, String name, String subject, String body) {
        BackgroundMailClassifier.Input m = new BackgroundMailClassifier.Input();
        m.email = email; m.name = name; m.subject = subject; m.body = body; m.complete = true;
        return m;
    }

    @Test public void searchIncludesUnmarkedButDoesNotPostWithoutClassification() {
        assertEquals("UNSEEN", FokusMailSyncJobService.notificationSearch("relevant", "off"));
        assertEquals("UNSEEN", FokusMailSyncJobService.notificationSearch("priority_only", "fokusmail"));
        assertNull(FokusMailSyncJobService.notificationSearch("off", "fokusmail"));
        assertNull(FokusMailSyncJobService.notificationSearch("unknown", "fokusmail"));
        assertFalse(BackgroundMailClassifier.shouldNotify(mail("a@example.org", "A B", "Hi", ""), null, "off", "relevant"));
    }
    @Test public void unmarkedMailsUseSameCategoriesAsForeground() {
        assertEquals("relevant", BackgroundMailClassifier.heuristic(mail("anna@example.org", "Anna Beispiel", "Rückmeldung", "Hallo, kannst du kurz prüfen?"), "strict", 0, 0, 0));
        assertEquals("newsletter", BackgroundMailClassifier.heuristic(mail("promo@example.org", "Shop", "Rabatt", "Jetzt entdecken"), "balanced", 0, 0, 0));
        assertEquals("notifications", BackgroundMailClassifier.heuristic(mail("notifications@example.org", "Service", "Update", ""), "balanced", 0, 0, 0));
        assertEquals("orders", BackgroundMailClassifier.heuristic(mail("no-reply@example.org", "Shop", "Rechnung", ""), "strict", 0, 0, 0));
        assertEquals("priority", BackgroundMailClassifier.heuristic(mail("security@example.org", "Service", "Sicherheitscode", ""), "strict", 0, 0, 0));
        assertEquals("other", BackgroundMailClassifier.heuristic(mail("a@example.org", "A", "Info", ""), "strict", 0, 0, 0));
    }
    @Test public void learnedHistoryAndServerFlagsAreRespected() {
        assertEquals("relevant", BackgroundMailClassifier.heuristic(mail("a@example.org", "A", "Info", ""), "strict", 2, 0, 0));
        assertEquals("other", BackgroundMailClassifier.heuristic(mail("a@example.org", "A", "Info", ""), "balanced", 0, 3, 0));
        assertEquals("other", BackgroundMailClassifier.serverCategory("$label1 $fokusmail_other", "thunderbird"));
        assertEquals("relevant", BackgroundMailClassifier.serverCategory("$LABEL1", "thunderbird"));
        assertEquals("", BackgroundMailClassifier.serverCategory("$label1", "off"));
        assertFalse(BackgroundMailClassifier.relevant("newsletter"));
        assertTrue(BackgroundMailClassifier.relevant("orders"));
    }
}
