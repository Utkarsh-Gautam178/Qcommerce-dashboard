from datetime import datetime, timezone

from openpyxl import load_workbook

PERIOD_KPIS = ["Budget", "Company Spend", "Revenue", "Orders", "AOV", "RoAS",
               "Impressions", "Clicks", "ATC"]
CARD_KPIS = ["Budget", "Company Spend", "Revenue", "RoAS", "AOV"]

REQUIRED_SHEETS = ["Dynamic chart", "Period_Summary"]


class WorkbookFormatError(ValueError):
    pass


def _rows(ws, min_row=2):
    for row in ws.iter_rows(min_row=min_row, values_only=True):
        if row and row[0] is not None:
            yield row


def _sort_key(period_sort):
    return period_sort if isinstance(period_sort, (int, float)) else 0


def parse_workbook(file_stream, filename=""):
    """Parse an uploaded .xlsx file into the dashboard's data dict.

    Expects the same sheet layout as the Q-Commerce dashboard template:
    a "Dynamic chart" sheet (long-format Period Type/Platform/Period/Period
    Sort/KPI/Value) and a "Period_Summary" sheet (one row per Period Type/
    Platform/Period with KPI columns).
    """
    try:
        wb = load_workbook(file_stream, data_only=True, read_only=True)
    except Exception as exc:
        raise WorkbookFormatError(f"Could not read '{filename}' as an Excel file: {exc}") from exc

    missing = [s for s in REQUIRED_SHEETS if s not in wb.sheetnames]
    if missing:
        raise WorkbookFormatError(
            f"This workbook is missing required sheet(s): {', '.join(missing)}. "
            f"Found sheets: {', '.join(wb.sheetnames)}"
        )

    dyn_ws = wb["Dynamic chart"]
    dynamic = []
    kpis = set()
    for pt, plat, per, sort_, kpi, val in _rows(dyn_ws):
        if not all([pt, plat, per, kpi]) or val is None:
            continue
        dynamic.append({
            "periodType": pt,
            "platform": plat,
            "period": per,
            "periodSort": _sort_key(sort_),
            "kpi": kpi,
            "value": val,
        })
        kpis.add(kpi)

    # Period_Summary is the source of truth for which platforms are valid under
    # each period type (e.g. a platform reported only monthly should not show up
    # under Weekly, even if stale rows for it linger in the Dynamic chart sheet).
    ps_ws = wb["Period_Summary"]
    period_summary = []
    platforms_by_period_type = {"Weekly": set(), "Monthly": set()}
    for row in _rows(ps_ws):
        pt, plat, per, sort_ = row[0], row[1], row[2], row[3]
        if not pt or not plat or not per:
            continue
        vals = dict(zip(
            ["periodType", "platform", "period", "periodSort", "Budget", "Company Spend",
             "Revenue", "Orders", "Impressions", "Clicks", "ATC", "AOV", "RoAS"],
            row,
        ))
        vals["periodSort"] = _sort_key(sort_)
        period_summary.append(vals)
        if pt in platforms_by_period_type:
            platforms_by_period_type[pt].add(plat)

    if not period_summary:
        raise WorkbookFormatError("Period_Summary sheet has no data rows.")

    return {
        "dynamic": dynamic,
        "periodSummary": period_summary,
        "platformsByPeriodType": {k: sorted(v) for k, v in platforms_by_period_type.items()},
        "kpis": [k for k in PERIOD_KPIS if k in kpis] or sorted(kpis),
        "lastUpdated": datetime.now(timezone.utc).isoformat(),
        "sourceFilename": filename,
    }


def get_meta(d):
    return {
        "periodTypes": ["Weekly", "Monthly"],
        "platformsByPeriodType": d["platformsByPeriodType"],
        "kpis": d["kpis"],
        "cardKpis": CARD_KPIS,
        "lastUpdated": d["lastUpdated"],
        "sourceFilename": d.get("sourceFilename", ""),
    }


def get_series(d, period_type, platform, kpi):
    rows = [r for r in d["dynamic"]
            if r["periodType"] == period_type and r["platform"] == platform and r["kpi"] == kpi]
    rows.sort(key=lambda r: r["periodSort"])
    return rows


def get_platform_period_table(d, period_type, platform):
    rows = [r for r in d["periodSummary"]
            if r["periodType"] == period_type and r["platform"] == platform]
    rows.sort(key=lambda r: r["periodSort"])
    return rows


def get_current_vs_previous(d, period_type):
    """For each platform, compare the two most recent periods of the given type."""
    by_platform = {}
    for r in d["periodSummary"]:
        if r["periodType"] != period_type:
            continue
        by_platform.setdefault(r["platform"], []).append(r)

    result = {}
    period_label = {"current": None, "previous": None}
    for plat, rows in by_platform.items():
        rows.sort(key=lambda r: r["periodSort"])
        if len(rows) == 0:
            continue
        cur = rows[-1]
        prev = rows[-2] if len(rows) >= 2 else None

        if cur["periodSort"] and (period_label["current"] is None or cur["periodSort"] > period_label["current"][0]):
            period_label["current"] = (cur["periodSort"], cur["period"])
        if prev and prev["periodSort"] and (period_label["previous"] is None or prev["periodSort"] > period_label["previous"][0]):
            period_label["previous"] = (prev["periodSort"], prev["period"])

        kpi_rows = {}
        for kpi in CARD_KPIS:
            cur_val = cur.get(kpi)
            prev_val = prev.get(kpi) if prev else None
            pct = None
            if cur_val is not None and prev_val:
                pct = (cur_val - prev_val) / prev_val
            kpi_rows[kpi] = {"current": cur_val, "previous": prev_val, "pctChange": pct}
        result[plat] = {
            "currentPeriod": cur["period"],
            "previousPeriod": prev["period"] if prev else None,
            "kpis": kpi_rows,
        }

    return {
        "periodType": period_type,
        "currentPeriodLabel": period_label["current"][1] if period_label["current"] else None,
        "previousPeriodLabel": period_label["previous"][1] if period_label["previous"] else None,
        "platforms": result,
    }
