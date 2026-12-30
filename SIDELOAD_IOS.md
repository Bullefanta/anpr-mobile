# Installera ANPR Sverige (Native iOS) helt gratis via Windows + GitHub Actions

Den här guiden visar hur du bygger en **riktig native iPhone-app** (`.ipa`) på GitHubs gratis Mac-servrar i molnet — helt utan Xcode på din egen Mac och utan betalt Apple Developer-konto.

> **Bra att veta:** Med ett gratis Apple-ID måste sideloadade appar förnyas var **7:e dag** (AltStore/SideStore kan sköta detta automatiskt över Wi-Fi).

---

## 1. Lägg upp projektet på GitHub
1. Skapa ett nytt (gärna privat) repo på https://github.com/new (t.ex. `anpr-mobile`).
2. Öppna PowerShell på din Windows-dator och kör:

```powershell
Set-Location "C:\Users\Karwan Kashani\Desktop\anpr-mobile"
git add -A
git commit -m "Native iOS ANPR with cloud IPA workflow"
git branch -M main
git remote add origin https://github.com/<DITT-ANVANDARNAMN>/anpr-mobile.git
git push -u origin main
```

---

## 2. Bygg `.ipa`-filen i molnet (0 kr)
1. Öppna ditt repo på GitHub → klicka på fliken **Actions**.
2. Välj **Build iOS Unsigned IPA** i vänstermenyn.
3. Klicka **Run workflow → Run workflow**.
4. Vänta tills bygget är grönt (~8–15 min första gången).
5. Scrolla ner till **Artifacts** och ladda ner **`ANPR-Sverige-iOS-IPA`** → packa upp `.zip`-filen så du får **`ANPR-Sverige-unsigned.ipa`**.

---

## 3. Installera på din iPhone från Windows (Sideloadly)
1. Ladda ner **Sideloadly** på Windows från https://sideloadly.io/ och se till att **iTunes** och **iCloud** (ej Microsoft Store-versionen) är installerade.
2. Koppla in din iPhone med USB-kabel och tryck **Lita på den här datorn**.
3. Öppna Sideloadly → dra in **`ANPR-Sverige-unsigned.ipa`**.
4. Fyll i ditt vanliga gratis Apple-ID → klicka **Start**.
5. På iPhone:
   - Gå till **Inställningar → Integritet och säkerhet → Utvecklarläge** → slå på och starta om (krävs bara första gången).
   - Gå till **Inställningar → Allmänt → VPN och enhetshantering** → tryck på ditt Apple-ID → **Lita på**.

*(Alternativ för automatisk förnyelse över Wi-Fi: installera via **AltStore** eller **SideStore** med samma `.ipa`-fil.)*

---

## 4. Tips för bästa ANPR i bilen med native-appen
Appen har nu riktiga hårdvarukontroller längst upp i skannern:
- **`1x / 2x / 3x`** — använder iPhones riktiga **optiska telelins** (ingen suddig digitalzoom).
- **`Auto / 1/500s / 1/1000s / 1/2000s`** — låser kort slutartid för skarpa skyltar i fart:
  - Parkering / låg fart: `1/500s`
  - Stadstrafik (50–70 km/h): **`1/1000s`**
  - Motorväg (100+ km/h): `1/2000s`
- **`AF / AF LÅST / AF VÄG`** — låser fokus så kameran slipper "jaga":
  - **`AF VÄG`** ställer linsen fast på körfältsavstånd (~8–15 m).
- **Ficklampa** — kort räckvidd i mörker (sitter kloss intill linsen för bra reflex).
