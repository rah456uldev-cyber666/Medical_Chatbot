/**
 * Medibot email codes (free): sends the 6-digit "Is this you?" code from YOUR Gmail.
 * It also keeps each account's profile photo (a small JPEG) in a "Medibot profile photos" folder
 * in YOUR Google Drive, so the photo comes back after a reinstall or on a new phone or computer.
 *
 * Firebase can only email links, so this small Google Apps Script sends the code instead.
 * It sends ONLY to the email of the Firebase account that just signed in with the right password
 * (it asks Firebase who the sign-in token belongs to), so nobody can use it to email other people.
 *
 * Setup (5 minutes, once): see readme.txt, "Email codes".
 *   1. script.google.com > New project > paste this file > put your Firebase Web API key below.
 *   2. Run "testEmail" once (allow the permissions for Gmail and Drive), then Deploy > New deployment > Web app,
 *      Execute as: Me, Who has access: Anyone > Deploy > copy the Web app URL (ends with /exec).
 *   3. Put that URL in the app (config.js emailCodeUrl, or .env EMAIL_CODE_URL, or Settings).
 * Free limit: about 100 emails a day with a normal Gmail account.
 */
const FIREBASE_API_KEY = "PASTE_YOUR_FIREBASE_WEB_API_KEY_HERE";
const MAX_PER_HOUR = 5;  // codes per account per hour
const MAX_PHOTO_SAVES = 30;  // photo changes per account per hour
const MAX_PHOTO_SIZE = 200000;  // characters (the app sends about 20 000)

const TEXT = {
  en: { subject: "Your Medibot code: ", line1: "Someone (hopefully you) is logging in to Medibot on a new phone or computer.",
        line2: "Your code is:", line3: "It works for 10 minutes. If this was not you, change your Medibot password." },
  hi: { subject: "आपका Medibot कोड: ", line1: "कोई (उम्मीद है आप) नए फ़ोन या कंप्यूटर पर Medibot में लॉग इन कर रहा है।",
        line2: "आपका कोड है:", line3: "यह 10 मिनट तक चलेगा। अगर यह आप नहीं थे, तो अपना Medibot पासवर्ड बदलें।" },
  or: { subject: "ଆପଣଙ୍କ Medibot କୋଡ୍: ", line1: "କେହି (ଆଶା କରୁଛୁ ଆପଣ) ନୂଆ ଫୋନ୍ ବା କମ୍ପ୍ୟୁଟରରେ Medibot ରେ ଲଗ୍ ଇନ୍ କରୁଛନ୍ତି।",
        line2: "ଆପଣଙ୍କ କୋଡ୍:", line3: "ଏହା 10 ମିନିଟ୍ ଚାଲିବ। ଏହା ଆପଣ ନଥିଲେ, Medibot ପାସୱାର୍ଡ ବଦଳାନ୍ତୁ।" }
};

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || "{}");
    if (body.action === "photo-get" || body.action === "photo-save") return photo(body);
    const code = String(body.code || "");
    if (!/^\d{6}$/.test(code)) return reply({ ok: false, error: "bad code" });
    if (!body.idToken) return reply({ ok: false, error: "not signed in" });

    const user = whoIsSignedIn(body.idToken);
    if (!user || !user.email) return reply({ ok: false, error: "sign-in expired, please log in again" });
    const to = String(user.email).toLowerCase();
    if (/@phone\.medibot\.app$/.test(to)) return reply({ ok: false, error: "this account has no email" });

    // Simple limit so the script can't be used to flood an inbox.
    const cache = CacheService.getScriptCache(), key = "n:" + user.localId;
    const sent = Number(cache.get(key) || 0);
    if (sent >= MAX_PER_HOUR) return reply({ ok: false, error: "too many codes, please wait an hour" });
    cache.put(key, String(sent + 1), 3600);

    const t = TEXT[body.lang] || TEXT.en;
    MailApp.sendEmail({
      to: to, name: "Medibot", subject: t.subject + code,
      body: t.line1 + "\n\n" + t.line2 + " " + code + "\n\n" + t.line3,
      htmlBody: "<div style='font-family:Arial,sans-serif;font-size:15px;color:#212938'>" +
        "<p style='color:#17805f;font-weight:bold;font-size:18px'>Medibot</p><p>" + t.line1 + "</p><p>" + t.line2 + "</p>" +
        "<p style='font-size:30px;letter-spacing:6px;font-weight:bold'>" + code + "</p><p style='color:#565f6d'>" + t.line3 + "</p></div>"
    });
    return reply({ ok: true });
  } catch (err) {
    return reply({ ok: false, error: String(err && err.message || err) });
  }
}

/** Who is signed in? Firebase answers with the account (its id and email), or nothing if the sign-in is not valid. */
function whoIsSignedIn(idToken) {
  if (!idToken) return null;
  const r = UrlFetchApp.fetch("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + FIREBASE_API_KEY, {
    method: "post", contentType: "application/json", payload: JSON.stringify({ idToken: idToken }), muteHttpExceptions: true
  });
  return (JSON.parse(r.getContentText()).users || [])[0] || null;
}

/** Profile photo: each account can only read and change its own photo (file name = its Firebase id). */
function photo(body) {
  const user = whoIsSignedIn(body.idToken);
  if (!user || !user.localId) return reply({ ok: false, error: "sign-in expired, please log in again" });
  const folder = photoFolder(), name = user.localId + ".txt", files = folder.getFilesByName(name);
  if (body.action === "photo-get") return reply({ ok: true, photo: files.hasNext() ? files.next().getBlob().getDataAsString() : "" });

  const pic = String(body.photo || "");
  if (pic && (pic.length > MAX_PHOTO_SIZE || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(pic))) return reply({ ok: false, error: "not a small picture" });
  const cache = CacheService.getScriptCache(), key = "p:" + user.localId, n = Number(cache.get(key) || 0);
  if (n >= MAX_PHOTO_SAVES) return reply({ ok: false, error: "too many photo changes, please wait an hour" });
  cache.put(key, String(n + 1), 3600);
  while (files.hasNext()) files.next().setTrashed(true);
  if (pic) folder.createFile(name, pic, MimeType.PLAIN_TEXT);
  return reply({ ok: true });
}

function photoFolder() {
  const props = PropertiesService.getScriptProperties(), id = props.getProperty("PHOTO_FOLDER");
  if (id) { try { return DriveApp.getFolderById(id); } catch (err) {} }
  const folder = DriveApp.createFolder("Medibot profile photos");
  props.setProperty("PHOTO_FOLDER", folder.getId());
  return folder;
}

function doGet() { return reply({ ok: true, service: "Medibot email codes", photos: true }); }

function reply(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }

/** Run this once from the editor: it asks for permission and emails you a test message. */
function testEmail() {
  photoFolder();  // asks for Drive permission too and makes the "Medibot profile photos" folder
  MailApp.sendEmail(Session.getActiveUser().getEmail(), "Medibot email codes work", "Your Medibot email-code script can send email and keep profile photos.");
}
