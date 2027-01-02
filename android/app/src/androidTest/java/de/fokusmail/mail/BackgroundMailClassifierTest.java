package de.fokusmail.mail;

import static org.junit.Assert.*;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class BackgroundMailClassifierTest {
    private BackgroundMailClassifier.Input message(String sender, String subject) {
        BackgroundMailClassifier.Input input = new BackgroundMailClassifier.Input();
        input.email = sender;
        input.name = "Anna Beispiel";
        input.subject = subject;
        input.complete = true;
        return input;
    }

    @Test public void relevantScopeHonorsExplicitRulesAndLearnedProfiles() throws Exception {
        JSONObject policy = new JSONObject("{\"sensitivity\":\"balanced\",\"rules\":[{\"matchType\":\"sender\",\"pattern\":\"excluded@example.org\",\"targetCategory\":\"other\"}],\"senderProfiles\":[{\"email\":\"vip@example.org\",\"disposition\":\"vip\"}]}");
        assertFalse(BackgroundMailClassifier.shouldNotify(message("excluded@example.org", "Rechnung"), policy, "off", "relevant"));
        assertTrue(BackgroundMailClassifier.shouldNotify(message("vip@example.org", "Info"), policy, "off", "priority_only"));
        assertTrue(BackgroundMailClassifier.shouldNotify(message("anna@example.org", "Hallo"), policy, "off", "relevant"));
        assertFalse(BackgroundMailClassifier.shouldNotify(message("promo@example.org", "Rabatt"), policy, "off", "relevant"));
        assertTrue(BackgroundMailClassifier.shouldNotify(message("promo@example.org", "Rabatt"), policy, "off", "all"));
    }

    @Test public void unknownRulesAndIncompleteBodiesDeferInsteadOfLeakingOtherMail() throws Exception {
        JSONObject complex = new JSONObject("{\"rules\":[{\"conditions\":[{\"field\":\"subject\",\"operator\":\"matchesRegex\",\"value\":\".*\"}],\"targetCategory\":\"other\"}],\"senderProfiles\":[]}");
        assertFalse(BackgroundMailClassifier.shouldNotify(message("anna@example.org", "Hallo"), complex, "off", "relevant"));
        JSONObject empty = new JSONObject("{\"rules\":[],\"senderProfiles\":[]}");
        BackgroundMailClassifier.Input m = message("anna@example.org", "Hallo");
        m.complete = false;
        assertFalse(BackgroundMailClassifier.shouldNotify(m, empty, "off", "relevant"));
        m.complete = true;
        m.flags = "$fokusmail_other";
        assertFalse(BackgroundMailClassifier.shouldNotify(m, empty, "fokusmail", "relevant"));
        m.flags = "\\Seen";
        assertFalse(BackgroundMailClassifier.shouldNotify(m, empty, "off", "all"));
    }
}
