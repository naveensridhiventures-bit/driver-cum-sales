# Van Sales and Stock (Google Sheet version)

- `public/`  = screens (hosted on Vercel)
- `apps-script/Code.gs` = backend (runs in Google Apps Script)
- Data = your Google Sheet. Photos and audio = a private folder in your Google Drive.

## Set up the backend (once)
1. Create a new Google Sheet (type sheets.new in the browser).
2. Extensions > Apps Script. Delete what is there, paste all of `apps-script/Code.gs`, Save.
3. At the top choose the function **setup** and press **Run**. Allow access with your Google account.
   If Google says the app is not verified: Advanced > Go to project (it is your own script).
4. The **Execution log** shows the admin password. Copy it.
5. **Deploy > New deployment > Web app**. Execute as: **Me**. Who has access: **Anyone**. Copy the URL ending in `/exec`.
6. Put that URL in `public/config.js`, then push to GitHub. Vercel updates by itself.

"Anyone" means anyone can reach the address; the data still needs a login ID and password.

## Updating Code.gs later
Paste the new code, Save, then **Deploy > Manage deployments > Edit (pencil) > Version: New version > Deploy**.
This keeps the same URL. Run `setup` again only if told to.

## Rules
- Do not share the Google Sheet or the Drive folder. They hold customer data and Aadhaar/licence photos.
- Do not edit rows by hand, or stock and cash will not tally. Use the admin screens.
- Money in the sheet is in paise (100 = Rs 1).
- Back up: File > Make a copy, every week.
- Forgot the admin password: run `resetAdminPassword` in Apps Script and read the log.
- Speed: each screen or save takes a few seconds, and gets slower as rows grow.
- Test the logic on a computer with Node.js: `node test/flow.js`
