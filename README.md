# 🚀 Site Check Ultra

**Der schnelle Website-Audit für SEO, Speed, Mobile & WCAG 2.2**

Ein lokales Tool zum Crawlen und Analysieren von Websites. Prüft Indexierung, Canonicals, Redirects, H-Baum, Schema, Tracking, Links, Geschwindigkeit, Mobile-Optimierung und Barrierefreiheit nach WCAG 2.2 (W3C Recommendation).

![Site Check Ultra](https://img.shields.io/badge/version-2.1.4-blue)
![Node.js](https://img.shields.io/badge/node-%3E%3D18.0.0-green)
![License](https://img.shields.io/badge/license-MIT-blue)

---

## ⚡ Schnellstart

```bash
npx sitecheckultra
```

Das war's! Der Server startet automatisch und öffnet deinen Browser.

---

## 📋 Features

### 🔍 **Umfassende Analyse**
- **SEO (25%)** – Title, Meta, Canonicals, Indexierung
- **AEO / KI (15%)** – Schema.org, Open Graph, JSON-LD
- **Hygiene (15%)** – Redirects, Broken Links, Tracking
- **Speed (15%)** – PageSpeed Mobile/Desktop, geladene Bild-Bytes (Image Weight), TTFB/HTML-Heuristik
- **Mobile (15%)** – Viewport, Responsive Images, Touch Icons
- **WCAG 2.2 (15%)** – lang, Alt-Attribute, Überschriften, Linktexte/Namen, iframe-title, main, tabindex

### 🎯 **Multi-Core Crawler**
- Sitemap-Erkennung
- Interne Links folgen
- Parallel-Requests (konfigurierbar)
- JavaScript-Rendering (optional mit Playwright)
- Basic Auth / Staging-Support

### 📊 **Export & Reporting**
- Excel (Multi-Sheet mit 6-Kategorie-Audit)
- CSV (UTF-8 BOM für Excel)
- HTML-Report (druckbar)
- JSON-Export

### 🎨 **Visualisierung**
- H-Baum (Überschriften-Hierarchie)
- Link-Graph
- Redirect-Chain-Visualisierung
- Score-Dashboard

---

## 🛠️ Installation

### Voraussetzungen
- **Node.js 18+** ([Download](https://nodejs.org/))

### Global installieren (empfohlen)
```bash
npm install -g sitecheckultra
```

Dann starten mit:
```bash
sitecheckultra
```

### Ohne Installation (npx)
```bash
npx sitecheckultra
```

### Entwicklung / Update von GitHub

Immer die aktuelle Entwicklungsversion (ohne npm OTP):

```bash
# Im Projektordner – CLI zeigt auf diesen Code
npm link

# Oder global von GitHub installieren
npm install -g github:iamthamanic/sitecheckultra

# Einmalig ohne Installation
npx github:iamthamanic/sitecheckultra
```

---

## 🚀 Verwendung

### 1. Server starten
```bash
npx sitecheckultra
```

Der Server läuft auf `http://localhost:3456` (oder nächster freier Port).

### 2. URL eingeben
Gib die URL deiner Website ein (z.B. `https://example.com`) und klicke auf **"Seite scannen"**.

### 3. Optionen konfigurieren
- **Crawl-Modus**: Ganze Website, Pfad + Unterseiten, oder nur eine URL
- **Rendering**: Auto (schnell), Nur HTML, oder Browser-Rendering
- **Max. Seiten**: Limit für die Anzahl der zu crawlenden Seiten
- **Geschwindigkeit**: Anzahl paralleler Requests
- **PageSpeed**: Sample (5/10/20) oder jede Seite – inkl. geladener Bild-Bytes pro Viewport
- **Login / Session** & Basic Auth: geschützte Bereiche / Staging

### 4. Ergebnisse analysieren
- **Tabelle**: Alle Seiten mit Status, Title, Meta, H1-H6, Score
- **H-Baum**: Überschriften-Hierarchie visualisiert
- **Links**: Interne/externe Links, Broken Links
- **Redirects**: Redirect-Chains und Status-Codes
- **Export**: Excel, CSV, HTML-Report

---

## 🔧 Erweiterte Optionen

### Port ändern
```bash
PORT=8080 npx sitecheckultra
```

### Basic Auth für Staging-Umgebungen
Klicke auf **"Staging / Passwortschutz"** und gib Benutzername/Passwort ein.

### JavaScript-Rendering
Für SPAs (Single Page Applications) aktiviere **"Browser-Rendering (Chrome)"**.

---

## 📦 Update

Das Tool prüft automatisch bei jedem Start auf Updates.

Manuell aktualisieren:
```bash
npm update -g sitecheckultra
```

---

## 🐛 Probleme?

### Port bereits belegt
Das Tool findet automatisch einen freien Port. Falls Probleme auftreten:
```bash
PORT=3000 npx sitecheckultra
```

### Node.js Version zu alt
Aktualisiere Node.js auf Version 18 oder höher: https://nodejs.org/

### Playwright-Fehler (Browser-Rendering)
Installiere Playwright-Browser:
```bash
npx playwright install chromium
```

---

## 📄 Lizenz

MIT © Site Check Ultra

---

## 🔗 Links

- **GitHub**: https://github.com/iamthamanic/sitecheckultra
- **Issues**: https://github.com/iamthamanic/sitecheckultra/issues
- **npm**: https://www.npmjs.com/package/sitecheckultra

---

**Made with ❤️ for better websites**
