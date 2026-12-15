# ProcureBill Mobile App (Android APK, Google Drive Cloud & iOS)

Your mobile app connects seamlessly to:
1. **Google Apps Script Cloud Backend** (`cloud/Code.gs`) linked to your Google Drive folder (`https://drive.google.com/drive/folders/1X6lCpqDfSBycF8RQc3YlA7LBc--zn-wp`),
2. **Your Windows PC Excel Server over Wi-Fi / LAN** (`Start_Mobile_LAN.bat`), OR
3. **Offline Phone Storage** (`local-engine.js`, exportable to `.xlsx` & corporate PDFs with Logo/QR/IRN/Remarks).

---

## Option 1: Build Downloadable Android `.apk` via GitHub Actions (No Local Android SDK Needed)
1. Push `procurement-billing-system` to GitHub.
2. Open **Actions → Build Android APK** (`.github/workflows/build-android-apk.yml`).
3. Download **`ProcureBill-Mobile-APK`** → install `ProcureBill-Mobile.apk` on your Android phone.
4. Inside the app, tap **🔗 Server & Google Drive Link** on the login screen and paste your deployed Google Apps Script `/exec` URL (from `cloud/DEPLOY_APPS_SCRIPT.md`) or your PC LAN server URL.

## Option 2: Instant Installable Phone App Over Wi-Fi (Zero Build)
1. Run **`Start_Mobile_LAN.bat`** on Windows.
2. Open the displayed LAN URL on Android Chrome / iPhone Safari and tap **Add to Home Screen**.

## Option 3: Local Android `.apk` Build (If Node.js + JDK 17 + Android SDK Installed)
```powershell
powershell -ExecutionPolicy Bypass -File .\mobile\build_apk.ps1
```
