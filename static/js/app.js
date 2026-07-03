const PLATFORM_COLORS = {
  "Amazon": "#ff9900",
  "Blinkit": "#f8cb46",
  "Swiggy / Instamart": "#fc8019",
  "Zepto": "#7e3ff2",
};

const UOM = {
  "Budget": "INR L",
  "Company Spend": "INR L",
  "Revenue": "INR L",
  "Orders": "",
  "AOV": "INR",
  "RoAS": "x",
  "Impressions": "",
  "Clicks": "",
  "ATC": "",
};

const state = {
  meta: null,
  comparisonPeriodType: "Weekly",
  ctrlPeriodType: "Weekly",
  ctrlPlatform: null,
  ctrlKpi: "Revenue",
  platformTableRows: [],
  windowStart: 0,
  windowSize: 5,
  chart: null,
};

const fmtNum = (n, decimals = 0) => {
  if (n === null || n === undefined || Number.isNaN(n)) return "-";
  return Number(n).toLocaleString("en-IN", { maximumFractionDigits: decimals, minimumFractionDigits: decimals });
};

const fmtKpiValue = (kpi, val) => {
  if (val === null || val === undefined) return "-";
  if (kpi === "RoAS") return fmtNum(val, 2) + "x";
  if (["Revenue", "Budget", "Company Spend"].includes(kpi)) return "₹" + fmtNum(val / 100000, 2) + "L";
  if (kpi === "AOV") return "₹" + fmtNum(val, 0);
  return fmtNum(val, 0);
};

async function fetchJSON(url, options) {
  const res = await fetch(url, options);
  if (!res.ok) {
    const err = new Error(`${url} -> ${res.status}`);
    err.status = res.status;
    try { err.body = await res.json(); } catch (_) { /* ignore */ }
    throw err;
  }
  return res.json();
}

function showDashboard() {
  document.getElementById("emptyState").hidden = true;
  document.getElementById("dashboardMain").hidden = false;
  document.getElementById("uploadBtnLabel").textContent = "Replace file";
}

function showEmptyState(message) {
  document.getElementById("emptyState").hidden = false;
  document.getElementById("dashboardMain").hidden = true;
  document.getElementById("emptyStateError").textContent = message || "";
}

async function loadMeta() {
  state.meta = await fetchJSON("/api/meta");
  document.getElementById("lastUpdated").textContent =
    "Data as of " + new Date(state.meta.lastUpdated).toLocaleString() +
    (state.meta.sourceFilename ? ` (${state.meta.sourceFilename})` : "");
  populateKpiSelect();
  populatePlatformSelect();
}

async function uploadFile(file) {
  document.getElementById("uploadError").textContent = "";
  document.getElementById("emptyStateError").textContent = "";
  document.getElementById("uploadBtnLabel").textContent = "Uploading…";

  const formData = new FormData();
  formData.append("file", file);

  try {
    await fetchJSON("/api/upload", { method: "POST", body: formData });
    showDashboard();
    await loadMeta();
    document.getElementById("ctrlPeriodType").value = state.ctrlPeriodType;
    state.comparisonPeriodType = "Weekly";
    document.querySelectorAll(".toggle-btn").forEach(b => b.classList.toggle("active", b.dataset.period === "Weekly"));
    await loadComparison();
    await loadTrendData();
  } catch (err) {
    const msg = (err.body && err.body.error) || "Upload failed. Please check the file and try again.";
    document.getElementById("uploadError").textContent = msg;
    document.getElementById("emptyStateError").textContent = msg;
    document.getElementById("uploadBtnLabel").textContent = "Upload Excel";
  }
}

function populateKpiSelect() {
  const sel = document.getElementById("ctrlKpi");
  sel.innerHTML = "";
  state.meta.kpis.forEach((k) => {
    const opt = document.createElement("option");
    opt.value = k;
    opt.textContent = k;
    sel.appendChild(opt);
  });
  sel.value = state.ctrlKpi;
}

function populatePlatformSelect() {
  const sel = document.getElementById("ctrlPlatform");
  const platforms = state.meta.platformsByPeriodType[state.ctrlPeriodType] || [];
  sel.innerHTML = "";
  platforms.forEach((p) => {
    const opt = document.createElement("option");
    opt.value = p;
    opt.textContent = p;
    sel.appendChild(opt);
  });
  if (!platforms.includes(state.ctrlPlatform)) {
    state.ctrlPlatform = platforms[0];
  }
  sel.value = state.ctrlPlatform;
}

function pctClass(pct) {
  if (pct === null || pct === undefined) return "pct-flat";
  if (pct > 0.0001) return "pct-pos";
  if (pct < -0.0001) return "pct-neg";
  return "pct-flat";
}

function pctText(pct) {
  if (pct === null || pct === undefined) return "-";
  const sign = pct > 0 ? "+" : "";
  return sign + (pct * 100).toFixed(1) + "%";
}

async function loadComparison() {
  const data = await fetchJSON(`/api/comparison?periodType=${encodeURIComponent(state.comparisonPeriodType)}`);
  const platforms = Object.keys(data.platforms);

  document.getElementById("periodRangeLabel").textContent = data.currentPeriodLabel
    ? `Current: ${data.currentPeriodLabel}  vs  Previous: ${data.previousPeriodLabel ?? "n/a"}`
    : "No data";

  const thead = document.querySelector("#comparisonTable thead");
  const tbody = document.querySelector("#comparisonTable tbody");
  thead.innerHTML = "";
  tbody.innerHTML = "";

  const headRow1 = document.createElement("tr");
  headRow1.innerHTML = "<th>KPI</th>" + platforms.map(p =>
    `<th colspan="3"><span class="platform-badge" style="background:${PLATFORM_COLORS[p] || "#888"}"></span>${p}</th>`
  ).join("");
  const headRow2 = document.createElement("tr");
  headRow2.innerHTML = "<th></th>" + platforms.map(() =>
    `<th>Current</th><th>Previous</th><th>% Chg</th>`
  ).join("");
  thead.appendChild(headRow1);
  thead.appendChild(headRow2);

  state.meta.cardKpis.forEach((kpi) => {
    const tr = document.createElement("tr");
    let html = `<td>${kpi}</td>`;
    platforms.forEach((p) => {
      const row = data.platforms[p].kpis[kpi] || {};
      html += `<td>${fmtKpiValue(kpi, row.current)}</td>`;
      html += `<td>${fmtKpiValue(kpi, row.previous)}</td>`;
      html += `<td class="${pctClass(row.pctChange)}">${pctText(row.pctChange)}</td>`;
    });
    tr.innerHTML = html;
    tbody.appendChild(tr);
  });
}

async function loadTrendData() {
  state.platformTableRows = await fetchJSON(
    `/api/platform-table?periodType=${encodeURIComponent(state.ctrlPeriodType)}&platform=${encodeURIComponent(state.ctrlPlatform)}`
  );
  state.platformTableRows.sort((a, b) => a.periodSort - b.periodSort);

  const maxStart = Math.max(0, state.platformTableRows.length - state.windowSize);
  const slider = document.getElementById("windowSlider");
  slider.max = maxStart;
  slider.value = maxStart;
  state.windowStart = maxStart;

  renderChart();
  renderKpiCards();
  renderHistoryTable();
}

function currentWindowRows() {
  return state.platformTableRows.slice(state.windowStart, state.windowStart + state.windowSize);
}

function renderChart() {
  const rows = currentWindowRows();
  const labels = rows.map(r => r.period);
  const values = rows.map(r => r[state.ctrlKpi]);
  const color = PLATFORM_COLORS[state.ctrlPlatform] || "#4f8cff";

  const label = document.getElementById("windowLabel");
  label.textContent = rows.length
    ? `${rows[0].period} → ${rows[rows.length - 1].period}`
    : "no data";

  const ctx = document.getElementById("trendChart").getContext("2d");
  if (state.chart) state.chart.destroy();
  state.chart = new Chart(ctx, {
    type: "line",
    data: {
      labels,
      datasets: [{
        label: `${state.ctrlPlatform} — ${state.ctrlKpi}`,
        data: values,
        borderColor: color,
        backgroundColor: color + "33",
        tension: 0.3,
        fill: true,
        pointRadius: 4,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { labels: { color: "#e6ebf5" } },
        title: {
          display: true,
          text: `${state.ctrlPlatform} — ${state.ctrlKpi} | ${state.ctrlPeriodType} Trend`,
          color: "#e6ebf5",
        },
      },
      scales: {
        x: { ticks: { color: "#8b98b8" }, grid: { color: "#1e2a4a" } },
        y: { ticks: { color: "#8b98b8" }, grid: { color: "#1e2a4a" } },
      },
    },
  });
}

function sum(rows, key) {
  return rows.reduce((acc, r) => acc + (Number(r[key]) || 0), 0);
}

function renderKpiCards() {
  const rows = currentWindowRows();
  const revenueSum = sum(rows, "Revenue");
  const ordersSum = sum(rows, "Orders");
  const spendSum = sum(rows, "Company Spend");
  const budgetSum = sum(rows, "Budget");

  const cards = [
    { label: "Budget", kpi: "Budget", value: budgetSum },
    { label: "Company Spend", kpi: "Company Spend", value: spendSum },
    { label: "Revenue", kpi: "Revenue", value: revenueSum },
    { label: "Orders", kpi: "Orders", value: ordersSum },
    { label: "AOV", kpi: "AOV", value: ordersSum ? revenueSum / ordersSum : 0 },
    { label: "RoAS", kpi: "RoAS", value: spendSum ? revenueSum / spendSum : 0 },
  ];

  const container = document.getElementById("kpiCards");
  container.innerHTML = cards.map(c => `
    <div class="kpi-card">
      <div class="label">${c.label}</div>
      <div class="value">${fmtKpiValue(c.kpi, c.value)}</div>
    </div>
  `).join("");
}

function renderHistoryTable() {
  const rows = [...state.platformTableRows].sort((a, b) => b.periodSort - a.periodSort);
  const cols = ["Budget", "Company Spend", "Revenue", "Orders", "AOV", "RoAS", "Impressions", "Clicks", "ATC"];

  const thead = document.querySelector("#historyTable thead");
  const tbody = document.querySelector("#historyTable tbody");
  thead.innerHTML = "<tr><th>Period</th>" + cols.map(c => `<th>${c}</th>`).join("") + "</tr>";
  tbody.innerHTML = rows.map(r => `
    <tr>
      <td>${r.period}</td>
      ${cols.map(c => `<td>${fmtKpiValue(c, r[c])}</td>`).join("")}
    </tr>
  `).join("");
}

function wireEvents() {
  document.querySelectorAll(".toggle-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".toggle-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      state.comparisonPeriodType = btn.dataset.period;
      loadComparison();
    });
  });

  document.getElementById("ctrlPeriodType").addEventListener("change", (e) => {
    state.ctrlPeriodType = e.target.value;
    populatePlatformSelect();
    loadTrendData();
  });

  document.getElementById("ctrlPlatform").addEventListener("change", (e) => {
    state.ctrlPlatform = e.target.value;
    loadTrendData();
  });

  document.getElementById("ctrlKpi").addEventListener("change", (e) => {
    state.ctrlKpi = e.target.value;
    renderChart();
    renderKpiCards();
  });

  document.getElementById("windowSlider").addEventListener("input", (e) => {
    state.windowStart = Number(e.target.value);
    renderChart();
    renderKpiCards();
  });

  const onFileChosen = (e) => {
    const file = e.target.files[0];
    if (file) uploadFile(file);
    e.target.value = "";
  };
  document.getElementById("fileInput").addEventListener("change", onFileChosen);
  document.getElementById("fileInputLarge").addEventListener("change", onFileChosen);
}

async function init() {
  wireEvents();
  try {
    await loadMeta();
    document.getElementById("ctrlPeriodType").value = state.ctrlPeriodType;
    showDashboard();
    await loadComparison();
    await loadTrendData();
  } catch (err) {
    showEmptyState();
  }
}

init();
