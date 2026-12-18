/* ---------------------------------------------------------------
   Login + banco online (Supabase)
   1. Mostra a tela de login até a pessoa entrar.
   2. Confere se o e-mail está na lista "equipe" do banco.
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
  function telaLogin(msg) {
    conta.innerHTML = "";
    app.innerHTML = `
      <h2>Entrar</h2>
      <form class="g login" id="f-login">
        <label>E-mail<input name="email" type="email" autocomplete="username" required></label>
        <label>Senha<input name="senha" type="password" autocomplete="current-password" required></label>
        <button>Entrar</button>
      </form>
      <p class="mut"><button class="l" type="button" id="esqueci">Esqueci minha senha</button></p>
      ${msg ? '<div class="warn">' + esc(msg) + "</div>" : ""}`;
    const f = document.getElementById("f-login");
    f.onsubmit = async e => {
      e.preventDefault();
      const b = f.querySelector("button"); b.disabled = true; b.textContent = "Entrando…";
      const { error } = await sb.auth.signInWithPassword({ email: f.elements.email.value.trim(), password: f.elements.senha.value });
      if (error) telaLogin(/invalid/i.test(error.message) ? "E-mail ou senha incorretos." : "Não foi possível entrar: " + error.message);
    };
    document.getElementById("esqueci").onclick = async () => {
      const email = f.elements.email.value.trim() || prompt("Seu e-mail:");
      if (!email) return;
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
      telaLogin(error ? "Não foi possível enviar: " + error.message : "Se este e-mail estiver cadastrado, chega nele um link para criar uma senha nova.");
    };
  }

  function telaNovaSenha(msg) {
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

  function barraConta(email) {
    conta.innerHTML = `<span class="mut">${esc(email)}</span>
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
    const { data: ok, error } = await sb.rpc("na_equipe");
    if (error) { iniciado = false; aviso("Não foi possível conectar ao banco: " + esc(error.message)); return; }
    if (!ok) {
      aviso("Seu login funcionou, mas o e-mail <b>" + esc(session.user.email) + "</b> ainda não foi liberado na lista da equipe. Peça para a administradora incluir você.");
      return;
    }
    ligarBanco();
    const s = document.createElement("script");
    s.src = "app.js";
    document.body.appendChild(s);
  }

  sb.auth.onAuthStateChange((evento, session) => {
    if (evento === "PASSWORD_RECOVERY") { recuperando = true; telaNovaSenha(); return; }
    if (evento === "SIGNED_OUT") { if (iniciado) location.replace(location.pathname); else telaLogin(); return; }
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

    // Leitura de foto da nota: chama a Edge Function "ler-nota" com o login atual.
    window.chinoaLerNota = async (arquivos) => {
      const { data, error } = await sb.functions.invoke("ler-nota", { body: { arquivos } });
      if (error) {
        let msg = error.message;
        try { const j = await error.context.json(); if (j && j.erro) msg = j.erro; } catch (e) {}
        throw new Error(msg);
      }
      if (data && data.erro) throw new Error(data.erro);
      return data;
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
