/* ---------------------------------------------------------------
   Login + banco online (Supabase)
   1. Mostra a tela de login até a pessoa entrar.
   2. Pergunta ao banco o tipo da conta: "profissional" altera os dados,
      "cliente" só visualiza o próprio estabelecimento (regra garantida no banco).
   3. Cria window.claude.use("db") com a mesma interface que o app.js
      já usava (doc/collection, get/set/update/delete/add/onSnapshot),
      gravando na tabela "docs" do Supabase, e só então carrega o app.js.
   --------------------------------------------------------------- */
(function () {
  const cfg = window.CHINOA_CONFIG || {};
  const app = document.getElementById("app");
  const conta = document.getElementById("conta");
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const aviso = html => { app.innerHTML = '<div class="warn">' + html + "</div>"; };

  if (!window.supabase || !cfg.supabaseUrl || /SEU-PROJETO|COLE_AQUI/.test(cfg.supabaseUrl + cfg.supabaseKey)) {
    aviso("O site ainda não está ligado ao banco. Preencha o arquivo <b>config.js</b> com o endereço e a chave publicável do Supabase (veja o passo a passo).");
    return;
  }
  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey);
  let iniciado = false, recuperando = false;

  /* ---------------- telas de acesso ---------------- */
  // nome e formulário no meio da tela enquanto a pessoa não entrou (ver "body.acesso" no style.css)
  const centralizar = sim => document.body.classList.toggle("acesso", sim);
  const enderecoSite = location.origin + location.pathname;

  // aba escolhida na tela de acesso. O tipo que vale é sempre o gravado no banco.
  const TIPOS = { cliente: "Cliente", profissional: "Profissional" };
  let tipo = "cliente", conferirTipo = false, avisoLogin = "", emailLogin = "";
  const abasTipo = () => `<nav class="t" aria-label="Tipo de conta">${Object.entries(TIPOS).map(([k, t]) => `<button type="button" data-tipo="${k}" aria-current="${k === tipo}">${t}</button>`).join("")}</nav>
      <p class="mut">${tipo === "cliente" ? "Para consultar os dados do seu estabelecimento, sem alterar." : "Para lançar e alterar produtos, contagens e compras."}</p>`;

  function telaLogin(msg, emailAtual) {
    centralizar(true);
    conta.innerHTML = "";
    app.innerHTML = `
      <h2>Entrar</h2>
      ${abasTipo()}
      <form class="g login" id="f-login">
        <label>E-mail<input name="email" type="email" autocomplete="username" value="${esc(emailAtual)}" required></label>
        <label>Senha<input name="senha" type="password" autocomplete="current-password" required></label>
        <button>Entrar</button>
      </form>
      ${msg ? '<div class="warn" role="status">' + esc(msg) + "</div>" : ""}
      ${tipo === "cliente" ? '<p class="mut">Ainda não tem acesso? <button class="l" type="button" id="criar">Criar conta</button></p>' : ""}
      <p class="mut"><button class="l" type="button" id="esqueci">Esqueci minha senha</button></p>`;
    const f = document.getElementById("f-login");
    const digitado = () => f.elements.email.value.trim();
    app.querySelectorAll("[data-tipo]").forEach(b => { b.onclick = () => { tipo = b.dataset.tipo; telaLogin("", digitado()); }; });
    f.onsubmit = async e => {
      e.preventDefault();
      const email = digitado();
      const b = f.querySelector("button"); b.disabled = true; b.textContent = "Entrando…";
      conferirTipo = true;
      const { error } = await sb.auth.signInWithPassword({ email, password: f.elements.senha.value });
      if (!error) return;
      conferirTipo = false;
      telaLogin(
        error.code === "email_not_confirmed" ? "Falta confirmar seu e-mail. Abra o link que enviamos para você e tente de novo."
        : /invalid/i.test(error.message) ? "E-mail ou senha incorretos."
        : "Não foi possível entrar: " + error.message, email);
    };
    const criar = document.getElementById("criar");      // só na aba Cliente: conta nova é sempre de cliente
    if (criar) criar.onclick = () => telaCriarConta("", digitado());
    document.getElementById("esqueci").onclick = async () => {
      const email = digitado() || prompt("Seu e-mail:");
      if (!email) return;
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: enderecoSite });
      telaLogin(error ? "Não foi possível enviar: " + error.message : "Se este e-mail estiver cadastrado, chega nele um link para criar uma senha nova.", email);
    };
  }

  const ERROS_CADASTRO = {
    signup_disabled: "A criação de contas está desligada no momento. Fale com a administradora.",
    user_already_exists: "Este e-mail já tem conta. Volte e entre com a sua senha.",
    email_exists: "Este e-mail já tem conta. Volte e entre com a sua senha.",
    weak_password: "Esta senha é fraca. Use uma mais longa, misturando letras e números.",
    email_address_invalid: "Este e-mail não é válido.",
    email_address_not_authorized: "O envio de e-mails para este endereço ainda não está liberado. Fale com a administradora.",
    over_email_send_rate_limit: "Muitos cadastros em pouco tempo. Espere alguns minutos e tente de novo."
  };

  function telaCriarConta(msg, emailAtual) {
    centralizar(true);
    conta.innerHTML = "";
    app.innerHTML = `
      <h2>Criar conta de cliente</h2>
      <p class="mut">Para consultar os dados do seu estabelecimento, sem alterar.</p>
      <form class="g login" id="f-criar">
        <label>E-mail<input name="email" type="email" autocomplete="username" value="${esc(emailAtual)}" required></label>
        <label>Senha (mínimo 8 caracteres)<input name="s1" type="password" minlength="8" autocomplete="new-password" required></label>
        <label>Repita a senha<input name="s2" type="password" minlength="8" autocomplete="new-password" required></label>
        <button>Criar conta</button>
      </form>
      ${msg ? '<div class="warn" role="status">' + esc(msg) + "</div>" : ""}
      <p class="mut">Já tem conta? <button class="l" type="button" id="voltar">Entrar</button></p>`;
    const f = document.getElementById("f-criar");
    document.getElementById("voltar").onclick = () => telaLogin("", f.elements.email.value.trim());
    f.onsubmit = async e => {
      e.preventDefault();
      const email = f.elements.email.value.trim();
      if (f.elements.s1.value !== f.elements.s2.value) return telaCriarConta("As duas senhas não são iguais.", email);
      const b = f.querySelector("button"); b.disabled = true; b.textContent = "Criando…";
      const { data, error } = await sb.auth.signUp({ email, password: f.elements.s1.value, options: { emailRedirectTo: enderecoSite } });
      if (error) return telaCriarConta(ERROS_CADASTRO[error.code] || "Não foi possível criar a conta: " + error.message, email);
      if (data.session) return;          // sem confirmação por e-mail: o login já aconteceu e entrar() assume
      telaLogin("Quase pronto: abra o link de confirmação enviado para " + email + ". Se você já tinha conta, entre com a sua senha.", email);
    };
  }

  function telaNovaSenha(msg) {
    centralizar(true);
    app.innerHTML = `
      <h2>Criar senha nova</h2>
      <form class="g login" id="f-senha">
        <label>Senha nova (mínimo 8 caracteres)<input name="s1" type="password" minlength="8" autocomplete="new-password" required></label>
        <label>Repita a senha<input name="s2" type="password" minlength="8" autocomplete="new-password" required></label>
        <button>Salvar senha</button>
      </form>
      ${msg ? '<div class="warn">' + esc(msg) + "</div>" : ""}`;
    const f = document.getElementById("f-senha");
    f.onsubmit = async e => {
      e.preventDefault();
      if (f.elements.s1.value !== f.elements.s2.value) return telaNovaSenha("As duas senhas não são iguais.");
      const { error } = await sb.auth.updateUser({ password: f.elements.s1.value });
      if (error) return telaNovaSenha("Não foi possível salvar: " + error.message);
      recuperando = false;
      alert("Senha alterada.");
      location.replace(location.pathname);
    };
  }

  function barraConta(email, papel) {
    conta.innerHTML = `<span class="mut">${esc(email)}${papel === "cliente" ? " · somente visualização" : ""}</span>
      <button class="l" type="button" id="b-senha">Trocar senha</button>
      <button class="l" type="button" id="b-sair">Sair</button>`;
    document.getElementById("b-sair").onclick = async () => { await sb.auth.signOut(); location.replace(location.pathname); };
    document.getElementById("b-senha").onclick = async () => {
      const s = prompt("Senha nova (mínimo 8 caracteres):");
      if (!s) return;
      if (s.length < 8) return alert("A senha precisa ter pelo menos 8 caracteres.");
      const { error } = await sb.auth.updateUser({ password: s });
      alert(error ? "Não foi possível trocar: " + error.message : "Senha alterada.");
    };
  }

  async function entrar(session) {
    if (iniciado || recuperando) return;
    iniciado = true;
    barraConta(session.user.email);
    aviso("Carregando…");
    const { data: papel, error } = await sb.rpc("meu_papel");
    if (error) { iniciado = false; aviso("Não foi possível conectar ao banco: " + esc(error.message)); return; }
    if (!papel) {
      centralizar(true);
      aviso("O e-mail <b>" + esc(session.user.email) + "</b> não tem acesso ao site. Fale com a administradora.");
      return;
    }
    if (conferirTipo && papel !== tipo) {   // entrou pela aba errada
      avisoLogin = "Esta conta é de " + papel + ". Entre pela aba " + TIPOS[papel] + ".";
      emailLogin = session.user.email;
      iniciado = conferirTipo = false;
      tipo = papel;
      await sb.auth.signOut({ scope: "local" });
      return;
    }
    centralizar(false);
    barraConta(session.user.email, papel);
    window.CHINOA_PAPEL = papel;
    if (papel === "profissional") window.CHINOA_CLIENTES = {
      async listar() {
        const { data, error } = await sb.rpc("listar_clientes");
        if (error) throw error;
        return data;                                   // [{ email, est }]
      },
      async ligar(email, est) {
        const { error } = await sb.rpc("ligar_cliente", { p_email: email, p_est: est || null });
        if (error) throw error;
      }
    };
    ligarBanco();
    const s = document.createElement("script");
    s.src = "app.js";
    document.body.appendChild(s);
  }

  sb.auth.onAuthStateChange((evento, session) => {
    if (evento === "PASSWORD_RECOVERY") { recuperando = true; telaNovaSenha(); return; }
    if (evento === "SIGNED_OUT") { if (iniciado) location.replace(location.pathname); else telaLogin(avisoLogin, emailLogin); avisoLogin = ""; return; }
    // o SDK pede que nada assíncrono do Supabase rode dentro deste callback
    if (session && (evento === "INITIAL_SESSION" || evento === "SIGNED_IN")) setTimeout(() => entrar(session), 0);
    else if (!session && evento === "INITIAL_SESSION") telaLogin();
  });

  /* ---------------- banco: mesma interface do app ---------------- */
  function ligarBanco() {
    const norm = p => String(p).replace(/^\/+|\/+$/g, "");
    const pai = p => p.includes("/") ? p.replace(/\/[^/]+$/, "") : "";
    const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
    const falha = (error, acao) => { if (error) { const e = new Error(error.message || acao); e.code = error.code; throw e; } };

    const snapDoc = (path, row) => ({ id: path.split("/").pop(), exists: !!row, data: () => row ? clone(row.data) : undefined });
    const snapCol = rows => {
      const docs = rows.map(r => snapDoc(r.path, r));
      return { docs, empty: !docs.length, size: docs.length, forEach: f => docs.forEach(f) };
    };

    async function lerColecao(parent) {
      const rows = [], N = 1000;
      for (let de = 0; ; de += N) {
        const { data, error } = await sb.from("docs").select("path,data").eq("parent", parent).order("path").range(de, de + N - 1);
        falha(error, "ler");
        rows.push(...data);
        if (data.length < N) return rows;
      }
    }
    async function lerDoc(path) {
      const { data, error } = await sb.from("docs").select("path,data").eq("path", path).maybeSingle();
      falha(error, "ler");
      return data;
    }

    // ouvintes: coleção (por caminho-pai) e documento (por caminho)
    const ouvCol = new Map(), ouvDoc = new Map(), seq = new Map(), timers = new Map();
    function avisar(chave, mapa, leitor, montar) {
      const set = mapa.get(chave);
      if (!set || !set.size) return;
      const n = (seq.get(chave) || 0) + 1; seq.set(chave, n);
      leitor(chave).then(r => {
        if (seq.get(chave) !== n) return;            // chegou uma leitura mais nova
        const snap = montar(r);
        set.forEach(cb => { try { cb(snap); } catch (e) { console.error(e); } });
      }).catch(e => { console.error("Falha ao atualizar", chave, e); mostrarConexao(true); });
    }
    function agendar(path) {
      const p = pai(path);
      for (const [tipo, chave] of [["c", p], ["d", path]]) {
        const k = tipo + ":" + chave;
        clearTimeout(timers.get(k));
        timers.set(k, setTimeout(() => {
          timers.delete(k);
          if (tipo === "c") avisar(chave, ouvCol, lerColecao, snapCol);
          else avisar(chave, ouvDoc, lerDoc, r => snapDoc(chave, r));
        }, 80));
      }
    }
    function ouvir(mapa, chave, ler, montar, cb) {
      if (!mapa.has(chave)) mapa.set(chave, new Set());
      const set = mapa.get(chave);
      set.add(cb);
      ler(chave).then(r => { if (set.has(cb)) cb(montar(r)); }).catch(e => { console.error(e); mostrarConexao(true); });
      return () => set.delete(cb);
    }
    function recarregarTudo() {
      ouvCol.forEach((_, k) => avisar(k, ouvCol, lerColecao, snapCol));
      ouvDoc.forEach((_, k) => avisar(k, ouvDoc, lerDoc, r => snapDoc(k, r)));
    }

    // ao vivo: qualquer gravação de outra pessoa atualiza a tela
    let caiu = false;
    sb.channel("docs-ao-vivo")
      .on("postgres_changes", { event: "*", schema: "public", table: "docs" }, ev => {
        const path = (ev.new && ev.new.path) || (ev.old && ev.old.path);
        if (path) agendar(path);
      })
      .subscribe(status => {
        if (status === "SUBSCRIBED") { if (caiu) recarregarTudo(); caiu = false; mostrarConexao(false); }
        else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") { caiu = true; mostrarConexao(true); }
      });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) recarregarTudo(); });

    let faixa = null;
    function mostrarConexao(mostrar) {
      if (!mostrar) { if (faixa) { faixa.remove(); faixa = null; } return; }
      if (faixa) return;
      faixa = document.createElement("div");
      faixa.className = "warn conexao";
      faixa.textContent = "Conexão instável: as alterações de outras pessoas podem demorar a aparecer. Tentando reconectar…";
      document.body.prepend(faixa);
    }

    async function gravou(path) { agendar(path); }

    function doc(path) {
      path = norm(path);
      return {
        id: path.split("/").pop(),
        path,
        async get() { return snapDoc(path, await lerDoc(path)); },
        async set(data, opt) {
          const { error } = await sb.rpc("doc_set", { p_path: path, p_data: clone(data) || {}, p_merge: !!(opt && opt.merge) });
          falha(error, "salvar"); gravou(path);
        },
        async update(data) {
          const { error } = await sb.rpc("doc_update", { p_path: path, p_data: clone(data) || {} });
          falha(error, "salvar"); gravou(path);
        },
        async delete() {
          const { error } = await sb.from("docs").delete().eq("path", path);
          falha(error, "excluir"); gravou(path);
        },
        onSnapshot(cb) { return ouvir(ouvDoc, path, lerDoc, r => snapDoc(path, r), cb); },
        collection(sub) { return collection(path + "/" + sub); }
      };
    }
    function collection(path) {
      path = norm(path);
      return {
        path,
        doc(id) { return doc(path + "/" + (id || newId())); },
        async add(data) { const d = doc(path + "/" + newId()); await d.set(data); return d; },
        async get() { return snapCol(await lerColecao(path)); },
        onSnapshot(cb) { return ouvir(ouvCol, path, lerColecao, snapCol, cb); }
      };
    }
    const db = { doc, collection };

    const downloads = {
      async save({ filename, data, mimeType }) {
        const blob = data instanceof Blob ? data : new Blob([data], { type: mimeType || "text/csv;charset=utf-8" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = String(filename || "arquivo");
        document.body.appendChild(a);
        a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      }
    };

    window.claude = {
      async use(name) {
        if (name === "db") return db;
        if (name === "downloads") return downloads;
        throw new Error("Recurso indisponível: " + name);
      }
    };
  }
})();
