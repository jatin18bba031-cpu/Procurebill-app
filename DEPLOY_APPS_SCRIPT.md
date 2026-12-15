# ProcureBill — Google Drive + Apps Script Cloud Backend + Android APK Guide

Your uploaded Google Drive folder is already linked across the server, web app, and mobile app:
- **Google Drive Folder**: `https://drive.google.com/drive/folders/1X6lCpqDfSBycF8RQc3YlA7LBc--zn-wp`
- **Drive Folder ID**: `1X6lCpqDfSBycF8RQc3YlA7LBc--zn-wp`
- **Excel DB File ID in Drive (`data/Procurement_Billing_DB.xlsx`)**: `12EwNKP4UwiwRMQXMeXjMaj9BhM_eJQKT`

---

## Part 1: Deploy the Google Apps Script Web App API (1 Minute)

Because browser/mobile apps authenticate via signed Bearer tokens inside the app, Apps Script serves the shared JSON database stored directly inside `data/ProcureBill_Cloud_DB.json` in your Drive folder.

1. Open [Google Apps Script](https://script.google.com) signed into your Google account (`vats9966@gmail.com`).
2. Click **New project** → name it `ProcureBill Cloud Server`.
3. Replace everything in `Code.gs` with the contents of `cloud/Code.gs`.
4. (Optional) In Project Settings, enable **Show "appsscript.json" manifest file in editor** and paste `cloud/appsscript.json`.
5. Click **Deploy → New deployment**:
   - Type: **Web app**
   - Execute as: **Me**
   - Who has access: **Anyone** (app-level login & HMAC token security is enforced by `Code.gs`)
   - Click **Deploy**, authorize Drive access once, and copy the **Web app URL** (looks like `https://script.google.com/macros/s/.../exec`).
6. Open **ProcureBill** (Web or Mobile APK) → click **🔗 Server & Google Drive** (available on the Login screen or inside the app):
   - Select **Google Apps Script Cloud API**, paste your `/exec` URL, and click **Save Server Link**.
   - Now every user (Web browser, Desktop, and Mobile Android APK) connects to the same Google Drive database!

---

## Part 2: Build the Downloadable Android `.apk` via GitHub Actions

1. Push this `procurement-billing-system` folder to a GitHub repository.
2. GitHub Actions automatically runs `.github/workflows/build-android-apk.yml` (or trigger manually under **Actions → Build Android APK → Run workflow**).
3. Download **`ProcureBill-Mobile-APK`** from the workflow run Artifacts, or install `app-debug.apk` directly on any Android phone!
4. Before building an APK with your fixed Cloud URL baked in, you can optionally set `DEFAULT_CLOUD_API_URL` inside `web/app.js` (or configure it anytime inside the installed APK's **🔗 Server & Google Drive** dialog).
