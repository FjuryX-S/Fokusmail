package de.fokusmail.mail;

import static org.junit.Assert.*;
import org.junit.Test;

public class NotificationScopeTest {
    @Test public void relevantNeverFallsBackToAllUnread() {
        assertEquals("UNSEEN KEYWORD $fokusmail_relevant",
            FokusMailSyncJobService.notificationSearch("relevant", "fokusmail"));
        assertEquals("UNSEEN OR KEYWORD $fokusmail_relevant (UNKEYWORD $fokusmail_other KEYWORD $label1)",
            FokusMailSyncJobService.notificationSearch("relevant", "thunderbird"));
        assertNull(FokusMailSyncJobService.notificationSearch("relevant", "off"));
    }
    @Test public void onlyExplicitAllAllowsAllUnread() {
        assertEquals("UNSEEN", FokusMailSyncJobService.notificationSearch("all", "off"));
        assertNull(FokusMailSyncJobService.notificationSearch("off", "fokusmail"));
        assertNull(FokusMailSyncJobService.notificationSearch("priority_only", "fokusmail"));
        assertNull(FokusMailSyncJobService.notificationSearch("unknown", "fokusmail"));
    }
}
