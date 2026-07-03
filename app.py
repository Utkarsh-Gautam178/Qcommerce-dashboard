import os
import secrets
import time

from flask import Flask, jsonify, request, render_template, make_response

import data

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 20 * 1024 * 1024  # 20 MB upload cap

COOKIE_NAME = "qc_sid"
SESSION_TTL_SECONDS = 6 * 60 * 60  # 6 hours

# In-memory store: session id -> {"data": {...}, "expires": epoch_seconds}
# Fine for a single-process free-tier deployment; uploads are ephemeral by design.
_SESSIONS = {}


def _purge_expired():
    now = time.time()
    expired = [sid for sid, entry in _SESSIONS.items() if entry["expires"] < now]
    for sid in expired:
        _SESSIONS.pop(sid, None)


def _get_session_data():
    sid = request.cookies.get(COOKIE_NAME)
    if not sid:
        return None
    entry = _SESSIONS.get(sid)
    if not entry or entry["expires"] < time.time():
        _SESSIONS.pop(sid, None)
        return None
    return entry["data"]


def _store_session_data(parsed):
    _purge_expired()
    sid = secrets.token_urlsafe(24)
    _SESSIONS[sid] = {"data": parsed, "expires": time.time() + SESSION_TTL_SECONDS}
    return sid


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/upload", methods=["POST"])
def api_upload():
    f = request.files.get("file")
    if not f or not f.filename:
        return jsonify({"error": "No file uploaded."}), 400
    if not f.filename.lower().endswith((".xlsx", ".xlsm")):
        return jsonify({"error": "Please upload a .xlsx or .xlsm file."}), 400

    try:
        parsed = data.parse_workbook(f.stream, filename=f.filename)
    except data.WorkbookFormatError as exc:
        return jsonify({"error": str(exc)}), 422
    except Exception as exc:
        return jsonify({"error": f"Failed to parse workbook: {exc}"}), 422

    sid = _store_session_data(parsed)
    resp = make_response(jsonify(data.get_meta(parsed)))
    resp.set_cookie(COOKIE_NAME, sid, max_age=SESSION_TTL_SECONDS, httponly=True, samesite="Lax")
    return resp


@app.route("/api/meta")
def api_meta():
    d = _get_session_data()
    if d is None:
        return jsonify({"error": "No file uploaded yet."}), 404
    return jsonify(data.get_meta(d))


@app.route("/api/series")
def api_series():
    d = _get_session_data()
    if d is None:
        return jsonify({"error": "No file uploaded yet."}), 404
    period_type = request.args.get("periodType", "Weekly")
    platform = request.args.get("platform")
    kpi = request.args.get("kpi", "Revenue")
    return jsonify(data.get_series(d, period_type, platform, kpi))


@app.route("/api/platform-table")
def api_platform_table():
    d = _get_session_data()
    if d is None:
        return jsonify({"error": "No file uploaded yet."}), 404
    period_type = request.args.get("periodType", "Weekly")
    platform = request.args.get("platform")
    return jsonify(data.get_platform_period_table(d, period_type, platform))


@app.route("/api/comparison")
def api_comparison():
    d = _get_session_data()
    if d is None:
        return jsonify({"error": "No file uploaded yet."}), 404
    period_type = request.args.get("periodType", "Weekly")
    return jsonify(data.get_current_vs_previous(d, period_type))


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5000))
    app.run(host="0.0.0.0", port=port, debug=bool(os.environ.get("FLASK_DEBUG")))
