# TripPack (MVP)
Offline-first trip guide for one destination (sample: Livingstone, Zambia).

## Project structure
    trippack/
    ├── app.py                      Flask server (routes, database, AI helpers)
    ├── migrate_sqlite_to_mysql.py
    ├── requirements.txt
    ├── templates/                  HTML only (no inline CSS or JavaScript)
    │   ├── index.html              visitor app
    │   ├── login.html              admin and business login
    │   └── dashboard.html          admin and business dashboard
    └── static/
        ├── css/
        │   ├── app.css             visitor app styles
        │   ├── dashboard.css       admin and business styles
        │   └── login.css           login page styles
        ├── js/
        │   ├── app.js              visitor app (packs, offline, trip planner, alerts)
        │   ├── dashboard.js        confirmations, location picker, AI helpers
        │   └── sw.js               service worker (served at /sw.js so it controls the whole site)
        ├── img/icon.svg
        └── manifest.json

## Run
    pip install -r requirements.txt
    ADMIN_PASSWORD=choose-a-password python app.py
App: http://localhost:5000   Admin: http://localhost:5000/admin (user: admin)
The Admin and Business login links are at the bottom of the app. Logins are normal login pages (no browser pop-up).
In production also set SECRET_KEY (long random text) and COOKIE_SECURE=1 (HTTPS).

## Use MySQL
    pip install -r requirements.txt
    mysql -u root -p -e "CREATE DATABASE trippack CHARACTER SET utf8mb4"
    export MYSQL_DATABASE=trippack MYSQL_USER=root MYSQL_PASSWORD=yourpass   # MYSQL_HOST / MYSQL_PORT optional
    python app.py          # creates the tables and sample data on first run
Without MYSQL_DATABASE the app uses SQLite. To move existing SQLite data: `python migrate_sqlite_to_mysql.py trippack.db` (empty MySQL database only).

Start the app from the project folder (`cd /srv/trippack`), as the systemd service in the guide does. The database file and the uploads folder are found relative to where it starts.

## How it works
- Flask serves a JSON "destination pack" at /api/pack/<slug>.
- The PWA saves the pack in the phone, checks /version when online, and updates when you edit places in /admin.
- A service worker caches the app, Leaflet and viewed map tiles, so it works with no data.
- Test offline: open once online, then turn on airplane mode and reload.

## Features
Offline packs, multiple destinations, audio guides (upload per language), offline map tiles, day-by-day trip planner,
featured listings, operator logins (/business), usage stats (views, website taps, calls, directions, audio plays).
No payments: lodges and operators keep their own booking. Each listing has a website link and visitors tap
"Visit website to book". Featured status is set by you in /admin.

## Travel tools
The visitor app's **Tools** tab includes a trip calendar that maps planned trip days to dates and marks Zambia's recurring public holidays, a currency converter, and current destination weather. Calendar and trip dates are saved on the device. Exchange rates and weather are fetched from ExchangeRate-API and Open-Meteo when online; the latest results are cached locally for offline viewing.

## Alerts
- **Seasonal alerts** (admin > Alerts) show to visitors between the dates you set, offline too.

## Operators
Operators can add, edit and delete their own places (with photos and audio). The admin can also delete a destination, which removes all its places. Both dashboards are tabbed and work on phones.
In /admin you can reset an operator's password and set the help line (WhatsApp / phone) that operators see on their page and login page. Operators can change their own password on /business.
Create an operator in /admin, assign them as Owner on their place, give them /business. They edit only their own listing and see its stats.

## Android
Wrap the hosted HTTPS site with Bubblewrap (Trusted Web Activity) or Capacitor, then publish to Google Play.

## Before launch
- Sample places, coordinates, fees and emergency numbers are placeholders. Verify every one.
- PWAs need HTTPS to install on phones (localhost is fine for testing).
- OpenStreetMap's public tile server is for light use. Use your own/paid tile provider for real traffic.
- Back up the database (trippack.db or MySQL) and the uploads folder regularly.
