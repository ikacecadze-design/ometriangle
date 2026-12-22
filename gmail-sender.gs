/*
  Sends the website's sign-in codes from your Gmail account.
  This does not run on the website. You paste it into script.google.com once:

  1. Go to script.google.com and click New project.
  2. Delete what's there, paste this whole file, and save.
  3. Click Deploy, then New deployment. Click the gear and pick Web app.
  4. Set "Execute as" to Me, and "Who has access" to Anyone. Click Deploy.
  5. Click Authorize access and allow it to send email as you.
  6. Copy the Web app URL (it ends in /exec) into Render as GMAIL_SCRIPT_URL.

  Keep that URL secret. It can only send this one message, up to Gmail's limit of 100 a day.
*/
function doPost(e) {
  var result;
  try {
    var data = JSON.parse(e.postData.contents);
    var to = String(data.to), code = String(data.code);
    var site = String(data.site || 'Sign-in').replace(/[^\w .-]/g, '').slice(0, 30);
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+$/.test(to) || !/^\d{6}$/.test(code)) throw new Error('Bad request');
    MailApp.sendEmail({
      to: to,
      name: site,
      subject: code + ' is your ' + site + ' code',
      body: 'Your ' + site + ' sign-in code is ' + code + '\n\nIt works for 10 minutes. If you didn\'t ask for it, ignore this email and don\'t share the code.'
    });
    result = { ok: true };
  } catch (err) {
    result = { ok: false, error: String(err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}
