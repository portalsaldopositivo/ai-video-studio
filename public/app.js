(() => {
  const $ = (s, root=document) => root.querySelector(s);
  const state = { projects: [], currentProject: null, series: [] };
  const status = $("#notice");
  const projectList = $("#project-list");
  const workspace = $("#project-workspace");
  const projectForm = $("#project-form");
  const seriesForm = $("#series-form");

  function notify(message, type="info") {
    status.textContent = message;
    status.dataset.type = type;
    status.hidden = false;
  }
  function hideNotice() { status.hidden = true; }
  function escapeText(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  }
  async function api(path, options={}) {
    const response = await fetch(path, {
      ...options,
      headers: { "accept":"application/json", ...(options.body ? {"content-type":"application/json"} : {}), ...(options.headers || {}) }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || "Não foi possível concluir o pedido.");
    return data;
  }
  function modeName(mode) { return mode === "hybrid" ? "Híbrido" : "Totalmente IA"; }
  function renderProjects() {
    if (!state.projects.length) {
      projectList.innerHTML = '<div class="empty-state"><span class="empty-icon">▤</span><strong>Ainda não tens projetos</strong><p>Cria o primeiro projeto para começar a desenvolver a tua produção.</p></div>';
      return;
    }
    projectList.innerHTML = state.projects.map(p => `
      <article class="project-card">
        <div class="project-card-top"><span class="project-mode">${modeName(p.mode)}</span><span class="project-status">${escapeText(p.status || "draft")}</span></div>
        <h3>${escapeText(p.title)}</h3>
        <p>${escapeText(p.description || "Sem descrição.")}</p>
        <button class="button button-secondary open-project" data-id="${escapeText(p.id)}">Abrir projeto <span>→</span></button>
      </article>`).join("");
    projectList.querySelectorAll(".open-project").forEach(btn => btn.addEventListener("click", () => openProject(btn.dataset.id)));
  }
  async function loadProjects() {
    const data = await api("/api/projects");
    state.projects = data.projects || data.projetos || [];
    renderProjects();
  }
  async function createProject(event) {
    event.preventDefault();
    const form = new FormData(projectForm);
    const payload = { title: String(form.get("title") || "").trim(), description: String(form.get("description") || "").trim(), mode: String(form.get("mode") || "ai") };
    if (!payload.title) return notify("Escreve um nome para o projeto.", "error");
    const submit = projectForm.querySelector('button[type="submit"]');
    submit.disabled = true; submit.textContent = "A criar…";
    try {
      const data = await api("/api/projects", { method:"POST", body:JSON.stringify(payload) });
      const project = data.project;
      projectForm.reset();
      $("#project-dialog").close();
      await loadProjects();
      if (project?.id) await openProject(project.id);
      notify("Projeto criado e guardado na base de dados.", "success");
    } catch (error) { notify(error.message, "error"); }
    finally { submit.disabled = false; submit.textContent = "Criar projeto"; }
  }
  async function openProject(id) {
    try {
      const data = await api("/api/projects/" + encodeURIComponent(id));
      state.currentProject = data.project;
      const p = state.currentProject;
      $("#workspace-title").textContent = p.title;
      $("#workspace-description").textContent = p.description || "Sem descrição.";
      $("#workspace-mode").textContent = modeName(p.mode);
      workspace.hidden = false;
      $("#workspace-placeholder").hidden = true;
      await loadSeries();
      workspace.scrollIntoView({ behavior:"smooth", block:"start" });
    } catch (error) { notify(error.message, "error"); }
  }
  async function loadSeries() {
    if (!state.currentProject) return;
    const data = await api("/api/series?project_id=" + encodeURIComponent(state.currentProject.id));
    state.series = data.series || [];
    const list = $("#series-list");
    if (!state.series.length) {
      list.innerHTML = '<div class="mini-empty">Ainda não existem séries neste projeto.</div>';
      return;
    }
    list.innerHTML = state.series.map(s => `
      <article class="series-card"><div><span class="project-mode">${escapeText(s.genre || "Série")}</span><h4>${escapeText(s.title)}</h4><p>${escapeText(s.description || "Sem descrição.")}</p></div><span class="series-arrow">›</span></article>`).join("");
  }
  async function createSeries(event) {
    event.preventDefault();
    if (!state.currentProject) return;
    const form = new FormData(seriesForm);
    const payload = { project_id:state.currentProject.id, title:String(form.get("title") || "").trim(), genre:String(form.get("genre") || "").trim(), description:String(form.get("description") || "").trim(), style:String(form.get("style") || "").trim() };
    if (!payload.title) return notify("Escreve um nome para a série.", "error");
    try {
      await api("/api/series", { method:"POST", body:JSON.stringify(payload) });
      seriesForm.reset();
      $("#series-dialog").close();
      await loadSeries();
      notify("Série guardada com sucesso.", "success");
    } catch (error) { notify(error.message, "error"); }
  }
  $("#new-project").addEventListener("click", () => $("#project-dialog").showModal());
  $("#close-project-dialog").addEventListener("click", () => $("#project-dialog").close());
  $("#new-series").addEventListener("click", () => $("#series-dialog").showModal());
  $("#close-series-dialog").addEventListener("click", () => $("#series-dialog").close());
  projectForm.addEventListener("submit", createProject);
  seriesForm.addEventListener("submit", createSeries);
  $("#back-to-projects").addEventListener("click", () => { workspace.hidden = true; $("#workspace-placeholder").hidden = false; });
  const refreshButton = $("#refresh-projects");
  if (refreshButton) refreshButton.addEventListener("click", async () => { try { await loadProjects(); notify("Lista de projetos atualizada.", "success"); } catch(e) { notify(e.message,"error"); } });
  $("#dismiss-notice").addEventListener("click", hideNotice);
  $("#mode-ai").addEventListener("click", () => { $("#new-project-mode").value = "ai"; $("#project-dialog").showModal(); });
  $("#mode-hybrid").addEventListener("click", () => { $("#new-project-mode").value = "hybrid"; $("#project-dialog").showModal(); });

  api("/api/health").then(health => {
    const ready = health.checks?.database === "connected" && health.checks?.media_storage === "connected";
    $("#connection-label").textContent = ready ? "Armazenamento ligado" : "Verificar ligações";
    $("#connection-dot").classList.toggle("offline", !ready);
  }).catch(() => { $("#connection-label").textContent = "API indisponível"; $("#connection-dot").classList.add("offline"); });
  loadProjects().catch(error => { projectList.innerHTML = '<div class="empty-state"><strong>Não foi possível carregar os projetos</strong><p>Verifica a ligação e tenta novamente.</p></div>'; notify(error.message, "error"); });
})();