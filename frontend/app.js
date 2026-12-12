(() => {
  const STAGES = [
    "Parsing logs",
    "Clustering patterns",
    "Condensing",
    "Asking the model",
    "Validating response",
  ];

  let selectedFile = null;
  let activeSampleId = "";

  const getApiBase = () => {
    const saved = localStorage.getItem("loglens_api_base");
    if (saved) return saved.replace(/\/$/, "");
    if (window.LOGLENS_API_BASE) return String(window.LOGLENS_API_BASE).replace(/\/$/, "");
    return "";
  };

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  };

  const clearNode = (node) => {
    while (node.firstChild) node.removeChild(node.firstChild);
  };

  const toast = (msg) => {
    const box = document.getElementById("toast");
    box.textContent = msg;
    box.classList.add("visible");
    window.setTimeout(() => box.classList.remove("visible"), 3200);
  };

  async function api(path, options) {
    const res = await fetch(`${getApiBase()}${path}`, options);
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const err = await res.json();
        msg = err.error || err.detail || msg;
      } catch {
        // ignore JSON parse failure
      }
      throw new Error(msg);
    }
    return res.json();
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("loglens_theme", theme);
    document.getElementById("theme-toggle").textContent =
      theme === "dark" ? "Light Mode" : "Dark Mode";
  }

  function switchView(viewId) {
    document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
    const target = document.getElementById(`view-${viewId}`);
    if (target) target.classList.add("active");
    const btn = document.querySelector(`.nav-btn[data-view="${viewId}"]`);
    if (btn) btn.classList.add("active");
    document.getElementById("topbar-title").textContent = `LogLens / ${
      btn ? btn.textContent : viewId
    }`;
    if (viewId === "history") loadHistory();
    if (viewId === "evaluation") loadEvaluation();
    if (viewId === "settings") loadHealth();
  }

  function renderResult(data) {
    const container = document.getElementById("result-container");
    clearNode(container);

    const head = el("div", "cause-head");
    head.appendChild(el("h2", "card-title", "Incident Log Analyzer: Result"));
    const expRow = el("div", "actions-row");
    const jsonLink = el("a", "btn-outline", "Export JSON");
    jsonLink.href = `${getApiBase()}/api/analyses/${encodeURIComponent(data.id)}/export/json`;
    const csvLink = el("a", "btn-outline", "Export CSV");
    csvLink.href = `${getApiBase()}/api/analyses/${encodeURIComponent(data.id)}/export/csv`;
    expRow.append(jsonLink, csvLink);
    head.appendChild(expRow);
    container.appendChild(head);

    const stats = el("div", "stats-grid");
    const statPairs = [
      ["Raw tokens", data.stats.raw_tokens.toLocaleString()],
      ["Condensed", data.stats.condensed_tokens.toLocaleString()],
      ["Reduction", `${data.stats.reduction_pct}%`],
      ["Patterns", String(data.stats.patterns_kept)],
      ["Status", data.validation.status],
    ];
    statPairs.forEach(([label, val]) => {
      const cell = el("div");
      cell.append(el("div", "stat-label", label), el("div", "stat-value mono", val));
      stats.appendChild(cell);
    });
    container.appendChild(stats);

    const timelineDetails = el("details");
    timelineDetails.open = true;
    timelineDetails.appendChild(
      el("summary", "", `Incident timeline (${data.result.timeline.length})`)
    );
    data.result.timeline.forEach((item) => {
      const row = el("div", "cause-box");
      row.append(
        el("span", "mono muted", `${item.time}  `),
        el("span", `mono sev-${item.severity}`, `[${item.severity}] `),
        el("span", "", item.event)
      );
      timelineDetails.appendChild(row);
    });
    container.appendChild(timelineDetails);

    container.appendChild(el("h3", "", "Likely root causes"));
    data.result.root_causes.forEach((rc) => {
      const box = el("div", "cause-box");
      const top = el("div", "cause-head");
      top.append(
        el("span", "", `#${rc.rank} ${rc.hypothesis}`),
        el("span", `badge badge-${rc.confidence}`, rc.confidence)
      );
      box.appendChild(top);
      const list = el("ul");
      rc.evidence.forEach((ev) => list.appendChild(el("li", "mono", ev)));
      box.appendChild(list);
      container.appendChild(box);
    });

    container.appendChild(el("h3", "", "Suggested next steps"));
    data.result.next_steps.forEach((step) => {
      const label = el("label", "field");
      const cb = document.createElement("input");
      cb.type = "checkbox";
      label.append(cb, el("span", "", ` ${step}`));
      container.appendChild(label);
    });

    const saw = el("details");
    saw.appendChild(el("summary", "", "What the model saw (condensed JSON)"));
    saw.appendChild(el("pre", "pre-json mono", JSON.stringify(data.condensed, null, 2)));
    container.appendChild(saw);
  }

  function renderError(msg) {
    const container = document.getElementById("result-container");
    clearNode(container);
    container.append(
      el("h2", "card-title", "Incident Log Analyzer: Result"),
      el("div", "error-box", msg)
    );
  }

  async function runAnalysis() {
    const btn = document.getElementById("analyze-btn");
    const service = document.getElementById("service-input").value.trim() || "payments-api";
    const win = document.getElementById("window-select").value;
    const topN = Number(document.getElementById("topn-input").value) || 15;
    const rawLogs = document.getElementById("logs-input").value;

    let step = 0;
    btn.disabled = true;
    btn.textContent = `${STAGES[0]}...`;
    const timer = window.setInterval(() => {
      step = Math.min(step + 1, STAGES.length - 1);
      btn.textContent = `${STAGES[step]}...`;
    }, 650);

    try {
      let data;
      if (selectedFile) {
        const fd = new FormData();
        fd.append("file", selectedFile);
        fd.append("service", service);
        fd.append("window", win);
        fd.append("top_n", String(topN));
        data = await api("/api/analyze/upload", { method: "POST", body: fd });
      } else {
        data = await api("/api/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            logs: rawLogs,
            service,
            window: win,
            top_n: topN,
            source_type: activeSampleId ? "sample" : "pasted",
            sample_id: activeSampleId || undefined,
          }),
        });
      }
      renderResult(data);
      toast(`Analyzed (${data.stats.reduction_pct}% token reduction).`);
    } catch (err) {
      renderError(err.message);
      toast(err.message);
    } finally {
      window.clearInterval(timer);
      btn.disabled = false;
      btn.textContent = "Analyze incident";
    }
  }

  async function runCondenseOnly() {
    const service = document.getElementById("service-input").value.trim() || "payments-api";
    const win = document.getElementById("window-select").value;
    const topN = Number(document.getElementById("topn-input").value) || 15;
    const rawLogs = document.getElementById("logs-input").value;
    try {
      const data = await api("/api/preprocess", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ logs: rawLogs, service, window: win, top_n: topN }),
      });
      const container = document.getElementById("result-container");
      clearNode(container);
      container.append(
        el("h2", "card-title", `Condensed Output (${data.tokens.reduction_pct}% reduction)`),
        el("pre", "pre-json mono", JSON.stringify(data.condensed, null, 2))
      );
    } catch (err) {
      renderError(err.message);
    }
  }

  async function loadSamples() {
    try {
      const data = await api("/api/samples");
      const select = document.getElementById("sample-select");
      const grid = document.getElementById("samples-grid");
      clearNode(grid);
      data.items.forEach((s, idx) => {
        const opt = el("option", "", `0${idx + 1}. ${s.title} (${s.service})`);
        opt.value = s.id;
        select.appendChild(opt);

        const card = el("div", "card");
        card.append(
          el("h3", "", `${idx + 1}. ${s.title}`),
          el("p", "muted", s.description),
          el("p", "mono muted", `${s.service} · ${s.line_count} lines · Generated sample`)
        );
        const btn = el("button", "btn-primary", "Load & Analyze");
        btn.type = "button";
        btn.addEventListener("click", async () => {
          const sample = await api(`/api/samples/${encodeURIComponent(s.id)}`);
          selectedFile = null;
          activeSampleId = sample.id;
          document.getElementById("logs-input").value = sample.content;
          document.getElementById("service-input").value = sample.service;
          switchView("analyze");
          runAnalysis();
        });
        card.appendChild(btn);
        grid.appendChild(card);
      });
    } catch {
      // backend offline
    }
  }

  async function loadHistory() {
    const wrap = document.getElementById("history-table-wrap");
    clearNode(wrap);
    try {
      const q = document.getElementById("history-search").value.trim();
      const status = document.getElementById("history-status").value;
      const sort = document.getElementById("history-sort").value;
      const qs = new URLSearchParams();
      if (q) qs.set("q", q);
      if (status !== "ALL") qs.set("status", status);
      qs.set("sort", sort);
      const data = await api(`/api/analyses?${qs.toString()}`);
      if (!data.items.length) {
        wrap.appendChild(el("p", "muted", "No saved analyses found."));
        return;
      }
      const table = el("table", "data-table");
      const thead = el("thead");
      const hr = el("tr");
      ["Service", "Top Cause", "Reduction", "Status", "Actions"].forEach((h) =>
        hr.appendChild(el("th", "", h))
      );
      thead.appendChild(hr);
      table.appendChild(thead);
      const tbody = el("tbody");
      data.items.forEach((row) => {
        const tr = el("tr");
        tr.append(
          el("td", "mono", row.service),
          el("td", "", row.top_hypothesis),
          el("td", "mono", `${row.reduction_pct}%`),
          el("td", "mono", row.validation_status)
        );
        const act = el("td");
        const viewBtn = el("button", "btn-outline", "View");
        viewBtn.type = "button";
        viewBtn.addEventListener("click", async () => {
          const full = await api(`/api/analyses/${encodeURIComponent(row.id)}`);
          renderResult({
            ...full,
            stats: {
              raw_tokens: full.raw_tokens,
              condensed_tokens: full.condensed_tokens,
              reduction_pct: full.reduction_pct,
              patterns_kept: full.patterns_kept,
            },
          });
          switchView("analyze");
        });
        const delBtn = el("button", "btn-outline", "Delete");
        delBtn.type = "button";
        delBtn.addEventListener("click", async () => {
          await api(`/api/analyses/${encodeURIComponent(row.id)}`, { method: "DELETE" });
          loadHistory();
        });
        act.append(viewBtn, el("span", "", " "), delBtn);
        tr.appendChild(act);
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      wrap.appendChild(table);
    } catch (err) {
      wrap.appendChild(el("div", "error-box", err.message));
    }
  }

  async function loadEvaluation() {
    const wrap = document.getElementById("evaluation-wrap");
    clearNode(wrap);
    try {
      const report = await api("/api/evaluation");
      if (!report.executed || !report.summary) {
        wrap.appendChild(el("p", "muted", report.message || "Evaluation has not been run."));
        return;
      }
      wrap.appendChild(el("h2", "", report.headline));
      const table = el("table", "data-table");
      const thead = el("thead");
      const hr = el("tr");
      ["Incident", "Planted", "Predicted", "Top-1", "Top-3", "Reduction"].forEach((h) =>
        hr.appendChild(el("th", "", h))
      );
      thead.appendChild(hr);
      table.appendChild(thead);
      const tbody = el("tbody");
      report.incidents.forEach((inc) => {
        const tr = el("tr");
        tr.append(
          el("td", "mono", inc.id),
          el("td", "", inc.planted_cause),
          el("td", "", inc.predicted_top_cause),
          el("td", "mono", inc.top1_correct ? "PASS" : "MISS"),
          el("td", "mono", inc.top3_correct ? "PASS" : "MISS"),
          el("td", "mono", `${inc.reduction_pct}%`)
        );
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      wrap.appendChild(table);
    } catch (err) {
      wrap.appendChild(el("div", "error-box", err.message));
    }
  }

  async function loadHealth() {
    const box = document.getElementById("health-box");
    clearNode(box);
    try {
      const h = await api("/api/health");
      box.appendChild(
        el(
          "pre",
          "pre-json mono",
          `Provider: ${h.provider}\nModel: ${h.model_name}\nAPI Key Configured: ${h.api_key_configured}\nRate Limit: ${h.rate_limit_per_minute}/min`
        )
      );
      document.getElementById("sidebar-runtime").textContent = `${h.provider} · ${h.model_name}`;
    } catch {
      box.appendChild(el("p", "muted", "Backend health unavailable."));
    }
  }

  document.getElementById("sidebar-nav").addEventListener("click", (e) => {
    const btn = e.target.closest(".nav-btn");
    if (btn) switchView(btn.dataset.view);
  });
  document.getElementById("theme-toggle").addEventListener("click", () => {
    const next =
      document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    applyTheme(next);
  });
  document.getElementById("upload-btn").addEventListener("click", () => {
    document.getElementById("file-input").click();
  });
  document.getElementById("file-input").addEventListener("change", (e) => {
    selectedFile = e.target.files[0] || null;
    if (selectedFile) {
      document.getElementById("file-info").textContent = `${selectedFile.name} (${selectedFile.size} bytes)`;
      activeSampleId = "";
    }
  });
  document.getElementById("sample-select").addEventListener("change", async (e) => {
    const id = e.target.value;
    activeSampleId = id;
    if (!id) return;
    const sample = await api(`/api/samples/${encodeURIComponent(id)}`);
    selectedFile = null;
    document.getElementById("logs-input").value = sample.content;
    document.getElementById("service-input").value = sample.service;
    toast(`Loaded sample ${sample.title}`);
  });
  document.getElementById("analyze-btn").addEventListener("click", runAnalysis);
  document.getElementById("condense-btn").addEventListener("click", runCondenseOnly);
  document.getElementById("history-search").addEventListener("input", loadHistory);
  document.getElementById("history-status").addEventListener("change", loadHistory);
  document.getElementById("history-sort").addEventListener("change", loadHistory);
  document.getElementById("save-settings-btn").addEventListener("click", () => {
    const val = document.getElementById("api-base-input").value.trim();
    if (val) localStorage.setItem("loglens_api_base", val);
    else localStorage.removeItem("loglens_api_base");
    toast("Saved API_BASE.");
    loadHealth();
  });

  document.getElementById("api-base-input").value = getApiBase();
  applyTheme(localStorage.getItem("loglens_theme") || "light");
  loadSamples();
  loadHealth();
})();
