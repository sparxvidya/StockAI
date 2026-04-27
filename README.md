# 📱 StockAI India — Android App

## How it works

```
┌─────────────────────────────────────────────────┐
│         Your Computer (always running)           │
│  node server.js  →  http://YOUR_IP:4000          │
│  stockai_data.json  (persistent database)        │
└─────────────────┬───────────────────────────────┘
                  │ WiFi (same network)
          ┌───────▼────────────────┐
          │  Android App (APK)     │
          │  WebView loads         │
          │  http://YOUR_IP:4000   │
          └────────────────────────┘
```

The APK is a **WebView wrapper** — your beautiful StockAI web app runs
inside it. The Node.js server must be running on your computer (on the
same WiFi network as your phone).

---

## ✅ Prerequisites

Install these before anything else:

| Tool | Download | Why needed |
|------|----------|------------|
| **Node.js 18+** | nodejs.org | Run the server |
| **Android Studio** | developer.android.com/studio | Build the APK |
| **JDK 17** | Included in Android Studio | Compile Android code |
| **VS Code** | code.visualstudio.com | Edit code (optional) |

---

## 🚀 PART 1 — Run the Server (on your computer)

> Do this FIRST. The app needs the server to work.

### Step 1 — Install dependencies
```
cd stockai-android/android-app
npm install
```

### Step 2 — Start the server
```
node server.js
```

You should see:
```
╔═══════════════════════════════════╗
║  StockAI  —  Indian Market        ║
║  ▶  http://localhost:4000         ║
╚═══════════════════════════════════╝
```

### Step 3 — Find your computer's IP address

**Windows:**
```
ipconfig
```
Look for **IPv4 Address** under your WiFi adapter — e.g. `192.168.1.15`

**Mac:**
```
ifconfig | grep "inet "
```

**Linux:**
```
hostname -I
```

Write down this IP — you'll need it in the app.

---

## 🏗️ PART 2 — Build the APK in VS Code + Android Studio

### Method A: Build with Android Studio (Recommended for beginners)

**Step 1 — Open Android Studio**
1. Open Android Studio
2. Click **Open** → navigate to `stockai-android/android-app/android/`
3. Wait for Gradle sync to complete (2-5 minutes first time)

**Step 2 — Update local.properties**

Android Studio creates this automatically, but if it doesn't:
1. In Android Studio, open `local.properties`
2. Make sure it has your SDK path:
   - Windows: `sdk.dir=C\:\\Users\\YourName\\AppData\\Local\\Android\\Sdk`
   - Mac: `sdk.dir=/Users/YourName/Library/Android/sdk`
   - Linux: `sdk.dir=/home/YourName/Android/Sdk`

**Step 3 — Build Debug APK**
1. Menu → **Build** → **Build Bundle(s) / APK(s)** → **Build APK(s)**
2. Wait 3-5 minutes
3. Click **Locate** in the popup notification

APK location:
```
android/app/build/outputs/apk/debug/app-debug.apk
```

**Step 4 — Install on your Android phone**
- Enable **Unknown Sources**: Settings → Security → Install unknown apps
- Transfer `app-debug.apk` to your phone via USB or WhatsApp
- Tap the APK file to install

---

### Method B: Build with VS Code (using terminal)

**Step 1 — Install the Android extension in VS Code**
1. Open VS Code
2. Press `Ctrl+Shift+X` (Extensions)
3. Search and install: **Android iOS Emulator** by DiemasMichiels

**Step 2 — Set ANDROID_HOME environment variable**

Windows (run in PowerShell as Admin):
```powershell
[System.Environment]::SetEnvironmentVariable("ANDROID_HOME", "$env:LOCALAPPDATA\Android\Sdk", "User")
[System.Environment]::SetEnvironmentVariable("PATH", "$env:PATH;$env:LOCALAPPDATA\Android\Sdk\platform-tools", "User")
```

Mac/Linux (add to ~/.bashrc or ~/.zshrc):
```bash
export ANDROID_HOME=$HOME/Android/Sdk
export PATH=$PATH:$ANDROID_HOME/platform-tools
export PATH=$PATH:$ANDROID_HOME/tools
```

**Step 3 — Build from VS Code terminal**

Open VS Code terminal (`Ctrl+`` `) and run:
```bash
cd stockai-android/android-app/android
./gradlew assembleDebug
```

Windows:
```cmd
cd stockai-android\android-app\android
gradlew.bat assembleDebug
```

APK will be at:
```
app/build/outputs/apk/debug/app-debug.apk
```

---

## 📲 PART 3 — Connect the App to Your Server

### On your Android phone:

1. Install the APK
2. Open **StockAI India** app
3. If it shows a **"Connect to Server"** screen:
   - Enter your computer's IP: `http://192.168.1.15:4000`
   - Tap **Connect**
4. The app loads your full StockAI platform!

### Important: Same WiFi network
Your phone and computer **must be on the same WiFi network**.

---

## 🎯 Using Android Emulator (no phone needed)

**Step 1 — Create emulator in Android Studio**
1. Android Studio → Tools → AVD Manager
2. Create Virtual Device → Pixel 7 → Android 13
3. Download system image if prompted

**Step 2 — The emulator uses special IP**
On Android emulator, your computer's localhost = `10.0.2.2`

So the server URL in the app should be: `http://10.0.2.2:4000`

The app auto-detects this when running in emulator. ✅

**Step 3 — Run emulator**
```bash
# In Android Studio: click the ▶ play button
# Or from terminal:
emulator -avd Pixel_7_API_33
```

---

## 🔑 Build a Release APK (for sharing / publishing)

### Step 1 — Generate a signing keystore
```bash
keytool -genkey -v -keystore stockai-release.jks \
  -alias stockai \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000
```

### Step 2 — Add to android/app/build.gradle
Replace the empty `signingConfigs.release {}` block with:
```groovy
signingConfigs {
    release {
        storeFile file('../stockai-release.jks')
        storePassword 'your_store_password'
        keyAlias 'stockai'
        keyPassword 'your_key_password'
    }
}
```

### Step 3 — Build release APK
```bash
./gradlew assembleRelease
```

Output: `app/build/outputs/apk/release/app-release.apk`

This APK can be shared directly or uploaded to Play Store.

---

## 📁 Project Structure

```
stockai-android/
└── android-app/
    ├── server.js              ← Backend server (run this first!)
    ├── package.json
    ├── capacitor.config.json
    ├── www/                   ← Web app files
    │   ├── index.html         ← Main app (mobile optimized)
    │   └── admin.html         ← Admin dashboard
    └── android/               ← Open this in Android Studio
        ├── app/
        │   ├── build.gradle
        │   ├── src/main/
        │   │   ├── AndroidManifest.xml
        │   │   ├── assets/public/    ← Web files bundled in APK
        │   │   │   ├── index.html
        │   │   │   └── admin.html
        │   │   ├── java/com/stockai/india/
        │   │   │   ├── MainActivity.kt
        │   │   │   └── App.kt
        │   │   └── res/              ← Icons, colors, styles
        ├── build.gradle
        ├── settings.gradle
        └── gradle.properties
```

---

## ❓ Troubleshooting

| Problem | Solution |
|---------|----------|
| App shows blank screen | Make sure `node server.js` is running |
| Can't connect to server | Check phone and PC are on same WiFi |
| "Connection refused" | Firewall blocking port 4000 — allow it |
| App loads but login fails | Check server URL has correct IP |
| Gradle sync fails | File → Invalidate Caches → Restart |
| SDK not found | Check `local.properties` has correct `sdk.dir` |

### Allow port 4000 through firewall

**Windows:**
```
netsh advfirewall firewall add rule name="StockAI" dir=in action=allow protocol=TCP localport=4000
```

**Mac:**
```
sudo /usr/libexec/ApplicationFirewall/socketfilterfw --add /usr/local/bin/node
```

**Linux:**
```
sudo ufw allow 4000
```

---

## 🌐 Admin Panel on Android

Open browser on your phone and go to:
```
http://YOUR_IP:4000/admin
```
Secret key: 

---

## 🎉 Summary

```
1. npm install                     (install deps, one time)
2. node server.js                  (keep this running)
3. Open android/ in Android Studio
4. Build → Build APK(s)
5. Install APK on phone
6. Open app → enter http://YOUR_IP:4000
7. Login and trade!
```
