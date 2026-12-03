import os, sqlite3, time, uuid, hmac, hashlib, datetime, csv, io
from functools import wraps
from urllib.parse import urlparse, quote
from flask import Flask, g, jsonify, request, redirect, url_for, Response, render_template, send_from_directory, abort, session
from werkzeug.security import generate_password_hash, check_password_hash

app = Flask(__name__, static_folder="static", static_url_path="/static")
app.config["MAX_CONTENT_LENGTH"] = 25 * 1024 * 1024
DB = os.environ.get("TRIPPACK_DB", "trippack.db")
# Set MYSQL_DATABASE (plus MYSQL_HOST / MYSQL_USER / MYSQL_PASSWORD / MYSQL_PORT) to use MySQL. Otherwise SQLite is used.
MYSQL = bool(os.environ.get("MYSQL_DATABASE"))
IGN = "INSERT IGNORE" if MYSQL else "INSERT OR IGNORE"
UPLOADS = os.path.abspath(os.environ.get("TRIPPACK_UPLOADS", "uploads"))  # saving and serving use the same folder, whatever the app is started from
ADMIN_USER = os.environ.get("ADMIN_USER", "admin")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "changeme")
CATS = ["attraction", "culture", "food", "lodging", "transport"]
AUDIO_EXT = {".mp3", ".m4a", ".ogg", ".wav", ".webm"}
EVENTS = {"view", "website", "call", "directions", "audio"}
# Login sessions. Set SECRET_KEY (any long random text) in production; COOKIE_SECURE=1 when served over HTTPS.
app.secret_key = os.environ.get("298a527d58cab15c68a527350cf7d986cbea8c98c443a339295b735afc3ca4d8") or hashlib.sha256(("trippack:" + ADMIN_PASSWORD).encode()).hexdigest()
app.config.update(SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Lax",
                  SESSION_COOKIE_SECURE=os.environ.get("COOKIE_SECURE") == "1", PERMANENT_SESSION_LIFETIME=60 * 60 * 12)

def connect():
    if MYSQL:
        import pymysql
        return pymysql.connect(host=os.environ.get("MYSQL_HOST", "localhost"), port=int(os.environ.get("MYSQL_PORT", 3306)),
            user=os.environ.get("MYSQL_USER", "root"), password=os.environ.get("MYSQL_PASSWORD", ""), database=os.environ["MYSQL_DATABASE"],
            charset="utf8mb4", cursorclass=pymysql.cursors.DictCursor)
    c = sqlite3.connect(DB); c.row_factory = sqlite3.Row; return c

def db():
    if "db" not in g: g.db = connect()
    return g.db

def run(conn, sql, a=()):
    if MYSQL:
        cur = conn.cursor(); cur.execute(sql.replace("?", "%s"), a); return cur
    return conn.execute(sql, a)

def q(sql, a=()): return run(db(), sql, a).fetchall()
def one(sql, a=()): return run(db(), sql, a).fetchone()
def ex(sql, a=()): return run(db(), sql, a)
@app.teardown_appcontext
def _close(_):
    d = g.pop("db", None)
    if d: d.close()

def bump(slug):  # tells phones a new pack version exists
    upsert = "ON DUPLICATE KEY UPDATE version=VALUES(version)" if MYSQL else "ON CONFLICT(slug) DO UPDATE SET version=excluded.version"
    ex("INSERT INTO versions(slug,version) VALUES(?,?) " + upsert, (slug, int(time.time() * 1000)))

SCHEMA_SQLITE = [
 "CREATE TABLE IF NOT EXISTS destinations(slug TEXT PRIMARY KEY, name TEXT, lat REAL, lng REAL, zoom INTEGER DEFAULT 12)",
 "CREATE TABLE IF NOT EXISTS versions(slug TEXT PRIMARY KEY, version INTEGER)",
 "CREATE TABLE IF NOT EXISTS operators(id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE, pw TEXT, name TEXT)",
 """CREATE TABLE IF NOT EXISTS places(id INTEGER PRIMARY KEY AUTOINCREMENT, destination TEXT, name TEXT, category TEXT,
    description TEXT, hours TEXT, fee TEXT, tips TEXT, lat REAL, lng REAL, website TEXT DEFAULT '', phone TEXT DEFAULT '',
    featured INTEGER DEFAULT 0, owner_id INTEGER)""",
 "CREATE TABLE IF NOT EXISTS audio(id INTEGER PRIMARY KEY AUTOINCREMENT, place_id INTEGER, lang TEXT, file TEXT)",
 "CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT)",
 "CREATE TABLE IF NOT EXISTS alerts(id INTEGER PRIMARY KEY AUTOINCREMENT, destination TEXT, place_id INTEGER, title TEXT, message TEXT, level TEXT, start_date TEXT, end_date TEXT, yearly INTEGER DEFAULT 0)",
 "CREATE TABLE IF NOT EXISTS images(id INTEGER PRIMARY KEY AUTOINCREMENT, place_id INTEGER, file TEXT)",
 "CREATE TABLE IF NOT EXISTS emergency(id INTEGER PRIMARY KEY AUTOINCREMENT, destination TEXT, label TEXT, phone TEXT, note TEXT)",
 "CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT, place_id INTEGER, type TEXT, ts INTEGER)"]
SCHEMA_MYSQL = [
 "CREATE TABLE IF NOT EXISTS destinations(slug VARCHAR(100) PRIMARY KEY, name VARCHAR(200), lat DOUBLE, lng DOUBLE, zoom INT DEFAULT 12)",
 "CREATE TABLE IF NOT EXISTS versions(slug VARCHAR(100) PRIMARY KEY, version BIGINT)",
 "CREATE TABLE IF NOT EXISTS operators(id INT PRIMARY KEY AUTO_INCREMENT, username VARCHAR(100) UNIQUE, pw VARCHAR(255), name VARCHAR(200))",
 """CREATE TABLE IF NOT EXISTS places(id INT PRIMARY KEY AUTO_INCREMENT, destination VARCHAR(100), name VARCHAR(200), category VARCHAR(50),
    description TEXT, hours VARCHAR(200), fee VARCHAR(200), tips TEXT, lat DOUBLE, lng DOUBLE, website VARCHAR(500) DEFAULT '', phone VARCHAR(100) DEFAULT '',
    featured INT DEFAULT 0, owner_id INT, INDEX(destination))""",
 "CREATE TABLE IF NOT EXISTS audio(id INT PRIMARY KEY AUTO_INCREMENT, place_id INT, lang VARCHAR(100), file VARCHAR(255), INDEX(place_id))",
 "CREATE TABLE IF NOT EXISTS settings(k VARCHAR(80) PRIMARY KEY, v VARCHAR(300))",
 "CREATE TABLE IF NOT EXISTS alerts(id INT PRIMARY KEY AUTO_INCREMENT, destination VARCHAR(100), place_id INT, title VARCHAR(100), message VARCHAR(400), level VARCHAR(10), start_date VARCHAR(10), end_date VARCHAR(10), yearly INT DEFAULT 0, INDEX(destination))",
 "CREATE TABLE IF NOT EXISTS images(id INT PRIMARY KEY AUTO_INCREMENT, place_id INT, file VARCHAR(255), INDEX(place_id))",
 "CREATE TABLE IF NOT EXISTS emergency(id INT PRIMARY KEY AUTO_INCREMENT, destination VARCHAR(100), label VARCHAR(200), phone VARCHAR(100), note VARCHAR(500))",
 "CREATE TABLE IF NOT EXISTS events(id INT PRIMARY KEY AUTO_INCREMENT, place_id INT, type VARCHAR(20), ts BIGINT, INDEX(place_id))"]

def init_db():
    os.makedirs(UPLOADS, exist_ok=True)
    c = connect()
    for stmt in (SCHEMA_MYSQL if MYSQL else SCHEMA_SQLITE): run(c, stmt)
    if not run(c, "SELECT 1 FROM destinations").fetchone():
        run(c, "INSERT INTO destinations VALUES('livingstone','Livingstone',-17.8419,25.8543,12)")
        # SAMPLE DATA: verify every coordinate, fee and number before launch
        for n, cat, d, h, f, t, la, lo in [
            ("Victoria Falls (Mosi-oa-Tunya)", "attraction", "The Smoke That Thunders. Walk the footpaths facing the Eastern Cataract.", "06:00-18:00", "Check at gate", "Bring a raincoat. Paths are slippery.", -17.9243, 25.8572),
            ("Knife Edge Bridge", "attraction", "Narrow bridge with a close view of the main falls and the gorge.", "06:00-18:00", "Included with falls entry", "Spray is heavy in the wet season.", -17.9246, 25.8556),
            ("Livingstone Museum", "culture", "Zambia's oldest and largest museum: history, archaeology and ethnography.", "09:00-16:30", "Check at gate", "Allow about 2 hours.", -17.8528, 25.8603),
            ("Maramba Cultural Centre", "culture", "Cultural village and crafts, near Maramba market.", "08:00-17:00", "Varies", "Ask about dance performances.", -17.8650, 25.8700)]:
            run(c, "INSERT INTO places(destination,name,category,description,hours,fee,tips,lat,lng) VALUES('livingstone',?,?,?,?,?,?,?,?)", (n, cat, d, h, f, t, la, lo))
        for lab, ph, note in [("Police", "999", "Verify before launch"), ("Livingstone Central Hospital", "", "Add phone number and address")]:
            run(c, "INSERT INTO emergency(destination,label,phone,note) VALUES('livingstone',?,?,?)", (lab, ph, note))
        run(c, "INSERT INTO versions VALUES('livingstone',?)", (int(time.time() * 1000),))
    c.commit(); c.close()

# ---------- public ----------
@app.route("/")
def index(): return render_template("index.html")

@app.route("/sw.js")
def sw():
    r = send_from_directory("static/js", "sw.js"); r.headers["Cache-Control"] = "no-cache"; return r

@app.route("/media/<path:f>")
def media(f): return send_from_directory(UPLOADS, f)

@app.route("/api/destinations")
def destinations(): return jsonify([dict(r) for r in q("SELECT slug,name FROM destinations ORDER BY name")])

def build_pack(slug):
    d = one("SELECT * FROM destinations WHERE slug=?", (slug,))
    if not d: return None
    aud = {}
    for a in q("SELECT a.* FROM audio a JOIN places p ON p.id=a.place_id WHERE p.destination=?", (slug,)):
        aud.setdefault(a["place_id"], []).append({"lang": a["lang"], "url": "/media/" + a["file"]})
    imgs = {}
    for i in q("SELECT i.* FROM images i JOIN places p ON p.id=i.place_id WHERE p.destination=? ORDER BY i.id", (slug,)):
        imgs.setdefault(i["place_id"], []).append("/media/" + i["file"])
    places = [dict(r, audio=aud.get(r["id"], []), images=imgs.get(r["id"], [])) for r in q("SELECT id,name,category,description,hours,fee,tips,lat,lng,website,phone,featured FROM places WHERE destination=? ORDER BY featured DESC, name", (slug,))]
    v = one("SELECT version FROM versions WHERE slug=?", (slug,))
    return dict(version=v["version"] if v else 0, destination=dict(d), places=places,
                emergency=[dict(r) for r in q("SELECT label,phone,note FROM emergency WHERE destination=?", (slug,))],
                alerts=[dict(r) for r in q("SELECT id,place_id,title,message,level,start_date,end_date,yearly FROM alerts WHERE destination=? ORDER BY start_date", (slug,))])

@app.route("/api/pack/<slug>")
def pack(slug):
    p = build_pack(slug); return (jsonify(p) if p else (jsonify(error="Unknown destination"), 404))

@app.route("/api/pack/<slug>/version")
def pack_version(slug):
    v = one("SELECT version FROM versions WHERE slug=?", (slug,)); return jsonify(version=v["version"] if v else 0)

@app.post("/api/events")
def events():
    for e in (request.get_json(silent=True) or [])[:200]:
        if e.get("type") in EVENTS and isinstance(e.get("place_id"), int):
            ex("INSERT INTO events(place_id,type,ts) VALUES(?,?,?)", (e["place_id"], e["type"], int(time.time())))
    db().commit(); return jsonify(ok=True)

# ---------- auth ----------
@app.before_request
def same_origin():
    if request.method == "POST" and request.path.startswith(("/admin", "/business")):
        o = request.headers.get("Origin")
        if o and urlparse(o).netloc != request.host: abort(403)

def need(role):
    def deco(f):
        @wraps(f)
        def w(*a, **k):
            if role == "admin" and session.get("admin"):
                g.op = None; return f(*a, **k)
            if role == "business" and session.get("op"):
                op = one("SELECT * FROM operators WHERE id=?", (session["op"],))
                if op and session.get("pv") == op["pw"][-12:]: g.op = op; return f(*a, **k)   # a new password ends old logins
                session.clear()
            return redirect(url_for("login_" + role))
        return w
    return deco

def setting(k):
    r = one("SELECT v FROM settings WHERE k=?", (k,)); return (r["v"] if r else "") or ""
def put_setting(k, v):
    up = "ON DUPLICATE KEY UPDATE v=VALUES(v)" if MYSQL else "ON CONFLICT(k) DO UPDATE SET v=excluded.v"
    ex("INSERT INTO settings(k,v) VALUES(?,?) " + up, (k, v))
def digits(x): return "".join(c for c in (x or "") if c.isdigit())
def help_links(op=None):
    wa, ph = digits(setting("wa")), digits(setting("phone"))
    who = f"I am {op['name']} (username: {op['username']}) from" if op else "I need help with"
    text = f"Hello, {who} the TripPack business page. I need help with my account." if op else "Hello, I need help with my TripPack business account."
    return {"wa_url": f"https://wa.me/{wa}?text={quote(text)}" if wa else "", "tel": "+" + ph if ph else ""}

@app.route("/admin/login", methods=["GET", "POST"], defaults={"role": "admin"}, endpoint="login_admin")
@app.route("/business/login", methods=["GET", "POST"], defaults={"role": "business"}, endpoint="login_business")
def login(role):
    err = ""
    if request.method == "POST":
        u, pw = request.form.get("username", "").strip(), request.form.get("password", "")
        if role == "admin":
            ok = hmac.compare_digest(u.encode(), ADMIN_USER.encode()) & hmac.compare_digest(pw.encode(), ADMIN_PASSWORD.encode())
            if ok:
                session.clear(); session["admin"] = True; session.permanent = True; return redirect(url_for("admin"))
        else:
            op = one("SELECT * FROM operators WHERE username=?", (u,))
            if op and check_password_hash(op["pw"], pw):
                session.clear(); session["op"] = op["id"]; session["pv"] = op["pw"][-12:]; session.permanent = True; return redirect(url_for("business"))
        time.sleep(1)  # slows down password guessing
        err = "Wrong username or password."
    return render_template("login.html", role=role, err=err, help=help_links() if role == "business" else None)

@app.errorhandler(413)
def too_big(_):
    return "File too large. The limit is 25 MB per upload. Try a smaller photo.", 413

@app.post("/admin/logout")
def logout():
    session.clear(); return redirect("/")

def clean_url(u):
    u = (u or "").strip()
    if not u: return ""
    if not u.startswith(("http://", "https://")): u = "https://" + u
    return u if urlparse(u).netloc else ""

def save_audio(place_id, lang, file):
    ext = os.path.splitext(file.filename or "")[1].lower()
    if ext not in AUDIO_EXT: return False
    name = uuid.uuid4().hex + ext; file.save(os.path.join(UPLOADS, name))
    ex("INSERT INTO audio(place_id,lang,file) VALUES(?,?,?)", (place_id, lang.strip() or "English", name)); return True

IMG_MAGIC = {b"\xff\xd8\xff": ".jpg", b"\x89PNG": ".png", b"RIFF": ".webp"}
def save_image(place_id, file):
    if one("SELECT COUNT(*) c FROM images WHERE place_id=?", (place_id,))["c"] >= 8: return "This place already has 8 photos. Delete one first."
    head = file.stream.read(12); file.stream.seek(0)
    ext = next((e for m, e in IMG_MAGIC.items() if head.startswith(m)), None)
    if not ext or (ext == ".webp" and head[8:12] != b"WEBP"): return "That file is not a JPG, PNG or WebP image."
    name = uuid.uuid4().hex + ext
    try:
        from PIL import Image, ImageOps   # resizes and strips camera/GPS data when Pillow is installed
        im = ImageOps.exif_transpose(Image.open(file.stream)); im.thumbnail((1400, 1400))
        if im.mode != "RGB": im = im.convert("RGB")
        name = uuid.uuid4().hex + ".jpg"; im.save(os.path.join(UPLOADS, name), "JPEG", quality=82, optimize=True)
    except ImportError:
        file.save(os.path.join(UPLOADS, name))
    except Exception:
        return "The image could not be read or saved. Check the server's uploads folder permissions."
    ex("INSERT INTO images(place_id,file) VALUES(?,?)", (place_id, name)); return ""

def stats(where="", a=()):
    return q(f"""SELECT p.id, p.name, p.category, p.featured, (SELECT name FROM operators WHERE id=p.owner_id) owner, SUM(e.type='view') views, SUM(e.type='website') websites, SUM(e.type='call') calls,
        SUM(e.type='directions') directions, SUM(e.type='audio') audio FROM places p LEFT JOIN events e ON e.place_id=p.id {where}
        GROUP BY p.id ORDER BY views DESC""", a)

# ---------- weekly report ----------
REPORT_TZ = int(os.environ.get("REPORT_TZ_HOURS", 2)) * 3600  # weeks run Monday-Sunday in local time (Zambia is UTC+2)
EVENT_COLS = ("view", "website", "call", "directions", "audio")

def pct(cur, prev):
    if not prev: return None if not cur else "new"
    return round((cur - prev) * 100 / prev)

def weekly_report(week, admin):
    today = (datetime.datetime.utcnow() + datetime.timedelta(seconds=REPORT_TZ)).date()
    try: d = datetime.date.fromisoformat(week or "")
    except ValueError: d = today
    start = d - datetime.timedelta(days=d.weekday())
    def epoch(day): return int(datetime.datetime(day.year, day.month, day.day, tzinfo=datetime.timezone.utc).timestamp()) - REPORT_TZ
    t0, t1 = epoch(start), epoch(start + datetime.timedelta(days=7)); tp = epoch(start - datetime.timedelta(days=7))
    own, a = ("", ()) if admin else ("AND p.owner_id=?", (g.op["id"],))
    places = {r["id"]: r["name"] for r in q("SELECT p.id, p.name FROM places p WHERE 1=1 " + own, a)}
    cur = {k: 0 for k in EVENT_COLS}; prev = dict(cur)
    per = {pid: dict({k: 0 for k in EVENT_COLS}, id=pid, name=n) for pid, n in places.items()}
    days = [dict(date=start + datetime.timedelta(days=i), views=0, actions=0) for i in range(7)]
    for e in q("SELECT e.place_id, e.type, e.ts FROM events e JOIN places p ON p.id=e.place_id WHERE e.ts>=? AND e.ts<? " + own, (tp, t1) + a):
        t = e["type"]
        if t not in cur: continue
        if e["ts"] < t0: prev[t] += 1; continue
        cur[t] += 1; per[e["place_id"]][t] += 1
        day = days[min(6, (e["ts"] - t0) // 86400)]
        day["views" if t == "view" else "actions"] += 1
    rows = sorted(per.values(), key=lambda r: (-r["view"], -sum(r[k] for k in EVENT_COLS), r["name"].lower()))
    for r in rows: r["total"] = sum(r[k] for k in EVENT_COLS)
    biggest = max([x["views"] + x["actions"] for x in days] + [1])
    for x in days: x["h"] = round((x["views"] + x["actions"]) * 100 / biggest)
    totals = [dict(key=k, label=l, now=cur[k], before=prev[k], change=pct(cur[k], prev[k]))
              for k, l in (("view", "Views"), ("website", "Website taps"), ("call", "Calls"), ("directions", "Directions"), ("audio", "Audio plays"))]
    return dict(start=start, end=start + datetime.timedelta(days=6), prev=start - datetime.timedelta(days=7), next=start + datetime.timedelta(days=7),
                is_current=start == today - datetime.timedelta(days=today.weekday()), totals=totals, rows=rows, days=days,
                top=next((r for r in rows if r["view"]), None), active=sum(1 for r in rows if r["total"]), quiet=[r for r in rows if not r["total"]],
                all=sum(cur.values()), all_prev=sum(prev.values()), all_change=pct(sum(cur.values()), sum(prev.values())))

def report_csv(admin):
    r = weekly_report(request.args.get("week"), admin)
    out = io.StringIO(); w = csv.writer(out)
    w.writerow(["Weekly report", r["start"].isoformat(), "to", r["end"].isoformat()])
    w.writerow(["Place", "Views", "Website taps", "Calls", "Directions", "Audio plays", "Total"])
    for x in r["rows"]: w.writerow([x["name"], x["view"], x["website"], x["call"], x["directions"], x["audio"], x["total"]])
    w.writerow(["All places"] + [t["now"] for t in r["totals"]] + [r["all"]])
    return Response(out.getvalue(), mimetype="text/csv", headers={"Content-Disposition": f"attachment; filename=weekly-report-{r['start'].isoformat()}.csv"})

ADMIN_TABS = [("places", "Places"), ("report", "Weekly report"), ("form", "Add / edit"), ("destinations", "Destinations"), ("operators", "Operators"), ("emergency", "Emergency"), ("alerts", "Alerts"), ("settings", "Help line")]
BIZ_TABS = [("places", "My places"), ("report", "Weekly report"), ("form", "Add / edit"), ("account", "Account")]

def render(admin, p=None, msg=""):
    tabs = ADMIN_TABS if admin else BIZ_TABS
    tab = "form" if request.args.get("edit") else request.args.get("tab", "places")
    if tab not in dict(tabs): tab = "places"
    own, a = ("", ()) if admin else ("WHERE p.owner_id=?", (g.op["id"],))
    ps = [dict(r, **{k: int(r[k] or 0) for k in ("views", "websites", "calls", "directions", "audio")}) for r in stats(own, a)]
    audio = q("SELECT * FROM audio WHERE place_id=?", (p["id"],)) if p else []
    images = q("SELECT * FROM images WHERE place_id=? ORDER BY id", (p["id"],)) if p else []
    return render_template("dashboard.html", admin=admin, op=None if admin else g.op, page="admin" if admin else "business", tab=tab, tabs=tabs,
        p=p, audio=audio, images=images, places=ps, msg=msg, report=weekly_report(request.args.get("week"), admin) if tab == "report" else None, cats=CATS, help=help_links(None if admin else g.op),
        dests=q("SELECT d.*, (SELECT COUNT(*) FROM places WHERE destination=d.slug) n FROM destinations d ORDER BY d.name"),
        ops=q("SELECT id,name,username FROM operators ORDER BY name") if admin else [],
        emerg=q("SELECT * FROM emergency ORDER BY destination, id") if admin else [], s_wa=setting("wa"), s_phone=setting("phone"),
        alerts=q("SELECT a.*,(SELECT name FROM destinations WHERE slug=a.destination) dname,(SELECT name FROM places WHERE id=a.place_id) pname FROM alerts a ORDER BY a.destination,a.start_date") if admin else [],
        all_places=q("SELECT id,name,destination FROM places ORDER BY name") if admin else [])

def load_place(pid, admin):
    if not pid: return None
    p = one("SELECT * FROM places WHERE id=?", (pid,))
    if p and (admin or p["owner_id"] == g.op["id"]): return p
    if not admin: abort(403)
    return None

@app.route("/admin")
@need("admin")
def admin(): return render(True, load_place(request.args.get("edit"), True), request.args.get("msg", ""))

@app.route("/business")
@need("business")
def business(): return render(False, load_place(request.args.get("edit"), False), request.args.get("msg", ""))

@app.route("/admin/report.csv")
@need("admin")
def report_csv_admin(): return report_csv(True)

@app.route("/business/report.csv")
@need("business")
def report_csv_biz(): return report_csv(False)

def parse_loc(f):
    try: la, lo = float(f["lat"]), float(f["lng"])
    except (KeyError, ValueError): return None
    return (la, lo) if -90 <= la <= 90 and -180 <= lo <= 180 else None

def store_place(f, admin):
    """Returns (place_id, message). A message starting with ! is an error."""
    name, dest, loc, pid = f.get("name", "").strip(), f.get("destination", ""), parse_loc(f), f.get("id")
    if not name or not loc or f.get("category") not in CATS or not one("SELECT slug FROM destinations WHERE slug=?", (dest,)):
        return pid or None, "!Please fill in the name, category, destination and a valid location."
    base = (name, f["category"], dest, loc[0], loc[1], f.get("description", "").strip(), f.get("hours", "").strip(), f.get("fee", "").strip(),
            f.get("tips", "").strip(), clean_url(f.get("website")), f.get("phone", "").strip())
    if pid:
        p = load_place(pid, admin)
        if not p: return None, "!Place not found."
        ex("UPDATE places SET name=?,category=?,destination=?,lat=?,lng=?,description=?,hours=?,fee=?,tips=?,website=?,phone=? WHERE id=?", base + (pid,))
        if admin: ex("UPDATE places SET featured=?, owner_id=? WHERE id=?", (1 if f.get("featured") else 0, f.get("owner_id") or None, pid))
        bump(p["destination"]); bump(dest); msg = "Place saved."
    else:
        owner = (f.get("owner_id") or None) if admin else g.op["id"]
        cur = ex("INSERT INTO places(name,category,destination,lat,lng,description,hours,fee,tips,website,phone,featured,owner_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                 base + (1 if admin and f.get("featured") else 0, owner))
        pid = cur.lastrowid; bump(dest); msg = "Place added. You can now add photos and audio guides below."
    db().commit(); return pid, msg

@app.post("/admin/place")
@need("admin")
def save_place():
    pid, msg = store_place(request.form, True); return redirect(url_for("admin", edit=pid, tab="form", msg=msg))
@app.post("/business/place")
@need("business")
def biz_save():
    pid, msg = store_place(request.form, False); return redirect(url_for("business", edit=pid, tab="form", msg=msg))

def remove_place(pid, admin):
    p = load_place(pid, admin)
    if not p: return False
    for t in ("audio", "images"):
        for r in q(f"SELECT file FROM {t} WHERE place_id=?", (pid,)):
            try: os.remove(os.path.join(UPLOADS, os.path.basename(r["file"])))
            except OSError: pass
        ex(f"DELETE FROM {t} WHERE place_id=?", (pid,))
    ex("DELETE FROM events WHERE place_id=?", (pid,)); ex("DELETE FROM alerts WHERE place_id=?", (pid,)); ex("DELETE FROM places WHERE id=?", (pid,)); bump(p["destination"]); db().commit(); return True

@app.post("/admin/place/<int:pid>/delete")
@need("admin")
def delete_place(pid):
    remove_place(pid, True); return redirect(url_for("admin", msg="Place deleted."))
@app.post("/business/place/<int:pid>/delete")
@need("business")
def biz_delete_place(pid):
    remove_place(pid, False); return redirect(url_for("business", msg="Place deleted."))

def audio_route(admin):
    p = load_place(request.form["place_id"], admin); msg = "!Choose an audio file to upload."
    if p and request.files.get("file"):
        if save_audio(p["id"], request.form.get("lang", ""), request.files["file"]): bump(p["destination"]); db().commit(); msg = "Audio uploaded."
        else: msg = "!Audio must be an mp3, m4a, ogg, wav or webm file."
    return redirect(url_for("admin" if admin else "business", edit=p["id"] if p else None, msg=msg))
@app.post("/admin/audio")
@need("admin")
def add_audio(): return audio_route(True)
@app.post("/business/audio")
@need("business")
def biz_audio(): return audio_route(False)

def image_route(admin):
    p = load_place(request.form["place_id"], admin); msg = "!Choose a photo to upload."
    if p and request.files.get("file"):
        err = save_image(p["id"], request.files["file"])
        if err: msg = "!" + err
        else: bump(p["destination"]); db().commit(); msg = "Photo uploaded. Visitors see it the next time they open the app online."
    return redirect(url_for("admin" if admin else "business", edit=p["id"] if p else None, msg=msg))
@app.post("/admin/image")
@need("admin")
def add_image(): return image_route(True)
@app.post("/business/image")
@need("business")
def biz_image(): return image_route(False)

def media_delete(table, mid, admin):
    r = one(f"SELECT m.*, p.destination d, p.owner_id o FROM {table} m JOIN places p ON p.id=m.place_id WHERE m.id=?", (mid,))
    if r and (admin or r["o"] == g.op["id"]):
        ex(f"DELETE FROM {table} WHERE id=?", (mid,)); bump(r["d"]); db().commit()
        try: os.remove(os.path.join(UPLOADS, os.path.basename(r["file"])))
        except OSError: pass
    return redirect(url_for("admin" if admin else "business", edit=r["place_id"] if r else None, msg="Deleted."))
@app.post("/admin/audio/<int:aid>/delete")
@need("admin")
def del_audio(aid): return media_delete("audio", aid, True)
@app.post("/business/audio/<int:aid>/delete")
@need("business")
def biz_del_audio(aid): return media_delete("audio", aid, False)
@app.post("/admin/image/<int:iid>/delete")
@need("admin")
def del_image(iid): return media_delete("images", iid, True)
@app.post("/business/image/<int:iid>/delete")
@need("business")
def biz_del_image(iid): return media_delete("images", iid, False)

# ---------- seasonal alerts ----------
@app.post("/admin/alert")
@need("admin")
def add_alert():
    f = request.form; title, text = f.get("title", "").strip()[:100], f.get("message", "").strip()[:400]
    dest, yearly = f.get("destination", ""), 1 if f.get("yearly") else 0
    level = "warning" if f.get("level") == "warning" else "info"
    try: s, e = datetime.date.fromisoformat(f.get("start", "")), datetime.date.fromisoformat(f.get("end", ""))
    except ValueError: s = e = None
    pid = int(f["place_id"]) if f.get("place_id", "").isdigit() else None
    if not title or not text: msg = "!Enter a title and a message."
    elif not one("SELECT 1 FROM destinations WHERE slug=?", (dest,)): msg = "!Choose a destination."
    elif not s: msg = "!Choose a start date and an end date."
    elif not yearly and e < s: msg = "!The end date must be on or after the start date."
    elif pid and not one("SELECT 1 FROM places WHERE id=? AND destination=?", (pid, dest)): msg = "!That place is not in the chosen destination."
    else:
        ex("INSERT INTO alerts(destination,place_id,title,message,level,start_date,end_date,yearly) VALUES(?,?,?,?,?,?,?,?)", (dest, pid, title, text, level, s.isoformat(), e.isoformat(), yearly))
        bump(dest); db().commit(); msg = "Alert added. Visitors get it the next time they open the app online."
    return redirect(url_for("admin", tab="alerts", msg=msg))

@app.post("/admin/alert/<int:aid>/delete")
@need("admin")
def del_alert(aid):
    a = one("SELECT destination FROM alerts WHERE id=?", (aid,))
    if a: ex("DELETE FROM alerts WHERE id=?", (aid,)); bump(a["destination"]); db().commit()
    return redirect(url_for("admin", tab="alerts", msg="Alert deleted."))

@app.post("/admin/destination")
@need("admin")
def add_dest():
    f = request.form; name = f.get("name", "").strip(); slug = "".join(c if c.isalnum() else "-" for c in name.lower()).strip("-")
    try: la, lo = float(f["lat"]), float(f["lng"]); ok = -90 <= la <= 90 and -180 <= lo <= 180
    except (KeyError, ValueError): ok = False
    if not name or not slug or not ok: msg = "!Enter a name and valid centre latitude and longitude."
    elif one("SELECT slug FROM destinations WHERE slug=?", (slug,)): msg = "!That destination already exists."
    else:
        ex("INSERT INTO destinations VALUES(?,?,?,?,12)", (slug, name, la, lo)); bump(slug); db().commit(); msg = "Destination added."
    return redirect(url_for("admin", tab="destinations", msg=msg))

@app.post("/admin/destination/<slug>/delete")
@need("admin")
def del_dest(slug):
    if one("SELECT slug FROM destinations WHERE slug=?", (slug,)):
        for r in q("SELECT id FROM places WHERE destination=?", (slug,)): remove_place(r["id"], True)
        for t in ("emergency", "destinations"): ex(f"DELETE FROM {t} WHERE " + ("destination" if t == "emergency" else "slug") + "=?", (slug,))
        ex("DELETE FROM versions WHERE slug=?", (slug,)); ex("DELETE FROM alerts WHERE destination=?", (slug,)); db().commit()
    return redirect(url_for("admin", tab="destinations", msg="Destination deleted."))

@app.post("/admin/emergency")
@need("admin")
def add_emerg():
    f = request.form
    if one("SELECT slug FROM destinations WHERE slug=?", (f.get("destination", ""),)) and f.get("label", "").strip():
        ex("INSERT INTO emergency(destination,label,phone,note) VALUES(?,?,?,?)", (f["destination"], f["label"].strip(), f.get("phone", "").strip(), f.get("note", "").strip()))
        bump(f["destination"]); db().commit(); msg = "Contact added."
    else: msg = "!Choose a destination and enter a label."
    return redirect(url_for("admin", tab="emergency", msg=msg))
@app.post("/admin/emergency/<int:eid>/delete")
@need("admin")
def del_emerg(eid):
    e = one("SELECT * FROM emergency WHERE id=?", (eid,))
    if e: ex("DELETE FROM emergency WHERE id=?", (eid,)); bump(e["destination"]); db().commit()
    return redirect(url_for("admin", tab="emergency", msg="Contact deleted."))

@app.post("/admin/help")
@need("admin")
def save_help():
    wa, ph = digits(request.form.get("wa")), digits(request.form.get("phone"))
    if (wa and not 8 <= len(wa) <= 15) or (ph and not 8 <= len(ph) <= 15):
        msg = "!Numbers must be 8 to 15 digits with the country code, e.g. 260971234567."
    else:
        put_setting("wa", wa); put_setting("phone", ph); db().commit(); msg = "Help line saved."
    return redirect(url_for("admin", tab="settings", msg=msg))

@app.post("/admin/operator/<int:oid>/password")
@need("admin")
def reset_op(oid):
    pw = request.form.get("password", "")
    if len(pw) < 6: msg = "!The password must be at least 6 characters."
    elif not one("SELECT id FROM operators WHERE id=?", (oid,)): msg = "!Operator not found."
    else:
        ex("UPDATE operators SET pw=? WHERE id=?", (generate_password_hash(pw), oid)); db().commit()
        msg = "Password reset. Send the new password to the operator."
    return redirect(url_for("admin", tab="operators", msg=msg))

@app.post("/business/password")
@need("business")
def biz_password():
    f = request.form; new = f.get("new", "")
    if not check_password_hash(g.op["pw"], f.get("current", "")): msg = "!Your current password is wrong."
    elif len(new) < 6: msg = "!The new password must be at least 6 characters."
    elif new != f.get("confirm"): msg = "!The two new passwords do not match."
    else:
        h = generate_password_hash(new); ex("UPDATE operators SET pw=? WHERE id=?", (h, g.op["id"])); db().commit()
        session["pv"] = h[-12:]; msg = "Password changed."
    return redirect(url_for("business", tab="account", msg=msg))

@app.post("/admin/operator")
@need("admin")
def add_op():
    f = request.form; name, user, pw = f.get("name", "").strip(), f.get("username", "").strip(), f.get("password", "")
    if not name or not user or len(pw) < 6: msg = "!Enter the business name, a username and a password of at least 6 characters."
    elif one("SELECT id FROM operators WHERE username=?", (user,)): msg = "!That username is already taken."
    else:
        ex("INSERT INTO operators(username,pw,name) VALUES(?,?,?)", (user, generate_password_hash(pw), name)); db().commit(); msg = "Operator created. Send them their username and password."
    return redirect(url_for("admin", tab="operators", msg=msg))

if __name__ == "__main__":
    init_db(); app.run(host="0.0.0.0", port=5000, debug=False)
