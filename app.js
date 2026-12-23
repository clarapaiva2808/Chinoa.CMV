/* ---------------------------------------------------------------
   Armazenamento local (fallback)
   Dentro do Claude a página usa claude.use("db"). Aberta no
   navegador/VS Code, esse objeto não existe; então os dados ficam
   no localStorage deste navegador (chave "chinoa-cmv-db").
   --------------------------------------------------------------- */
(function () {
  if (window.claude && typeof window.claude.use === "function") return;

  const KEY = "chinoa-cmv-db";
  let store = {};

  try {
    store = JSON.parse(localStorage.getItem(KEY)) || {};
  } catch (e) {
    store = {};
  }

  const listeners = new Set();

  const persist = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(store));
    } catch (e) {
      alert("Não foi possível salvar no navegador: " + e.message);
    }
  };

  const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
  const clone = (v) =>
    v === undefined ? undefined : JSON.parse(JSON.stringify(v));

  const merge = (a, b) => {
    const o = isObj(a) ? { ...a } : {};

    for (const k in b) {
      o[k] =
        isObj(b[k]) && isObj(o[k])
          ? merge(o[k], b[k])
          : clone(b[k]);
    }

    return o;
  };

  const norm = (p) => String(p).replace(/^\/+|\/+$|/g, "");
  const newId = () =>
    Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

  const snapDoc = (path) => ({
    id: path.split("/").pop(),
    exists: path in store,
    data: () => clone(store[path])
  });

  const snapCol = (col) => {
    const pre = col + "/";
    const docs = Object.keys(store)
      .filter(
        (k) =>
          k.startsWith(pre) &&
          !k.slice(pre.length).includes("/")
      )
      .map(snapDoc);

    return {
      docs,
      empty: !docs.length,
      size: docs.length,
      forEach: (f) => docs.forEach(f)
    };
  };

  const changed = () => {
    persist();
    setTimeout(() => {
      listeners.forEach((l) => {
        try {
          l();
        } catch (e) {
          console.error(e);
        }
      });
    }, 0);
  };

  const listen = (fn, cb) => {
    const l = () => cb(fn());
    listeners.add(l);
    setTimeout(l, 0);
    return () => listeners.delete(l);
  };

  function doc(path) {
    path = norm(path);

    return {
      id: path.split("/").pop(),
      path,

      async get() {
        return snapDoc(path);
      },

      async set(data, opt) {
        store[path] =
          opt && opt.merge ? merge(store[path], data) : clone(data);
        changed();
      },

      async update(data) {
        if (!(path in store)) {
          throw new Error("Documento não encontrado: " + path);
        }

        store[path] = merge(store[path], data);
        changed();
      },

      async delete() {
        delete store[path];
        changed();
      },

      onSnapshot(cb) {
        return listen(() => snapDoc(path), cb);
      },

      collection(sub) {
        return collection(path + "/" + sub);
      }
    };
  }

  function collection(path) {
    path = norm(path);

    return {
      path,

      doc(id) {
        return doc(path + "/" + (id || newId()));
      },

      async add(data) {
        const id = newId();
        store[path + "/" + id] = clone(data);
        changed();
        return doc(path + "/" + id);
      },

      async get() {
        return snapCol(path);
      },

      onSnapshot(cb) {
        return listen(() => snapCol(path), cb);
      }
    };
  }

  const db = { doc, collection };

  const downloads = {
    async save({ filename, data, mimeType }) {
      const blob =
        data instanceof Blob
          ? data
          : new Blob([data], { type: mimeType || "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);

      // Sem acentos: alguns navegadores ignoram nomes acentuados em páginas abertas como arquivo
      a.download = String(filename || "arquivo")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");

      document.body.appendChild(a);
      a.click();

      setTimeout(() => {
        URL.revokeObjectURL(a.href);
        a.remove();
      }, 1000);
    }
  };

  window.claude = {
    async use(name) {
      if (name === "db") return db;
      if (name === "downloads") return downloads;
      throw new Error("Recurso indisponível fora do Claude: " + name);
    }
  };
})();

const $ = (s) => document.querySelector(s);

// nome do produto com a marca
const pn = (x) => (x.nome || "") + (x.marca ? " · " + x.marca : "");

// PREÇO POR QUILO: peso/volume de cada item da nota (350 g, 1 kg, 900 ml...), convertido para kg ou L,
// para comparar itens de tamanhos diferentes do mesmo produto.
const UNC = { g: ["kg", 0.001], kg: ["kg", 1], ml: ["L", 0.001], l: ["L", 1] };
const CUS = [["g", "g"], ["kg", "kg"], ["ml", "ml"], ["l", "L"]];
const cuSel = (attrs, v) =>
  `<select ${attrs}>${CUS.map(([k, t]) => `<option value="${k}"${k === (v || "g") ? " selected" : ""}>${t}</option>`).join("")}</select>`;
// Lê o tamanho escrito no nome do item da nota, ex.: "MAIONESE 350G", "OLEO 900ML", "FARINHA 1KG"
const lerCont = (s) => {
  const m = String(s || "").match(/(\d+(?:[.,]\d+)?)\s*(kg|grs|gr|g|ml|lts|lt|litros|litro|l)(?![a-z])/i);
  if (!m) return null;
  const u = m[2].toLowerCase();
  return { c: parseFloat(m[1].replace(",", ".")), cu: u === "kg" ? "kg" : u[0] === "g" ? "g" : u === "ml" ? "ml" : "l" };
};
// Produto cuja própria unidade de estoque já é peso/volume (kg, g, L, ml)
const unBase = (un) => {
  const n = nrm(un);
  return n === "kg" || n.startsWith("quilo") ? UNC.kg : n === "g" || n.startsWith("grama") ? UNC.g : n === "l" || n.startsWith("litro") ? UNC.l : n === "ml" ? UNC.ml : null;
};
// Total em kg ou L de uma compra: quantidade de itens na nota × peso/volume de cada item
const qBase = (q, c, cu) => {
  const u = UNC[cu];
  return u && c > 0 && q > 0 ? { qb: q * c * u[1], mb: u[0] } : {};
};
// CONTEÚDO POR UNIDADE: quanto vem em 1 unidade de estoque do produto (campos c e cu), ex.: 1 balde = 5 kg.
// Devolve o conteúdo já em kg ou L, ou null se não foi informado (ou se a unidade de estoque já é peso/volume).
const conv = (x) => {
  const u = x && x.c > 0 && !unBase(x.un) && UNC[x.cu];
  return u ? { q: x.c * u[1], m: u[0] } : null;
};
// Lê o conteúdo digitado com a medida: "5 kg", "250 g", "1,5 L", "900ml". Vazio = sem conteúdo; null = não entendi.
const lerMed = (s) => {
  s = String(s || "").trim();
  if (!s) return { c: 0, cu: "" };
  const m = s.match(/^([\d.,]+)\s*(kg|quilos?|g|grs?|gramas?|ml|l|lts?|litros?)\.?$/i);
  if (!m) return null;
  const c = /^0\.\d+$/.test(m[1]) ? parseFloat(m[1]) : num(m[1]),
    u = m[2].toLowerCase();
  return c > 0 ? { c, cu: u === "kg" || u[0] === "q" ? "kg" : u[0] === "g" ? "g" : u === "ml" ? "ml" : "l" } : null;
};
const MED_ERRO = "Escreva o conteúdo com a medida, por exemplo: 5 kg, 250 g, 1,5 L ou 900 ml.";
const medTxt = (x) => (x.c > 0 ? qi(x.c) + " " + (x.cu === "l" ? "L" : x.cu) : "");
// Total de q unidades em kg/L (abaixo de 1, em g/ml), ex.: 3 baldes de 5 kg = "15 kg"
const fTot = (q, x) => {
  const k = conv(x),
    t = k ? q * k.q : 0;
  return !(t > 0) ? "" : t < 1 ? qf(t * 1000) + (k.m === "kg" ? " g" : " ml") : qf(t) + " " + k.m;
};
const eqv = (q, x) => (fTot(q, x) ? `<br><small class="mut">= ${fTot(q, x)}</small>` : "");
// Unidade com o conteúdo, ex.: "balde de 5 kg"
const unc = (x) => (x.un || "") + (conv(x) ? " de " + medTxt(x) : "");

// CATEGORIAS: o produto guarda o código da categoria (campo cat). Além das três fixas, as criadas na tela
// ficam na coleção "categorias" e valem para todos os estabelecimentos.
const CATS = [["congelado", "Congelado"], ["resfriado", "Resfriado"], ["hortifruti", "Hortifruti"]];
let catsX = []; // categorias criadas na tela: [código, nome]
const cats = () => [...CATS, ...catsX];
const catNome = (x) => (cats().find(([k]) => k === x.cat) || ["", ""])[1];
const catSel = (attrs, v) =>
  `<select ${attrs}><option value="">Sem categoria</option>${cats().map(([k, t]) => `<option value="${esc(k)}"${k === v ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>`;

// Preço por kg (ou L) de uma compra, ou null se não houver peso/volume.
// Vale o peso/volume informado na compra; sem ele, o conteúdo por unidade cadastrado no produto.
const pBase = (c) => {
  if (c.qb > 0) return { v: c.v / c.qb, m: c.mb };
  const pr = prods.find((y) => y.id === c.pr),
    u = pr && unBase(pr.un),
    k = conv(pr);
  if (!(c.qe > 0)) return null;
  return u ? { v: c.v / (c.qe * u[1]), m: u[0] } : k ? { v: c.v / (c.qe * k.q), m: k.m } : null;
};
const fBase = (b) => (b ? brl(b.v) + "/" + b.m : "—");
const fCont = (c, cu) => (c ? qf(c) + " " + (cu === "l" ? "L" : cu || "g") : "—");
// Vínculo cadastrado à mão: chave pelo nome do item da nota (vale para qualquer fornecedor)
const mslug = (s) => "n_" + nrm(s).replace(/ /g, "-").slice(0, 90);
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      })[c]
  );

// CORREÇÃO 2: números digitados no formato brasileiro.
// "1.600" (sem vírgula, grupos de 3 dígitos) agora é lido como mil e seiscentos, não 1,6.
// SUPOSIÇÃO: ninguém digita "1.500" querendo dizer um e meio; para decimal use vírgula ("1,5").
const num = (v) => {
  v = String(v ?? "").replace(/[R$\s]/g, "");

  if (v.includes(",")) {
    v = v.replace(/\./g, "").replace(",", ".");
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(v)) {
    v = v.replace(/\./g, "");
  }

  const n = parseFloat(v);
  return isNaN(n) ? 0 : n;
};

// Números do XML da NF-e usam sempre ponto decimal ("1.000" = 1), então não passam por num().
const xnum = (v) => {
  const n = parseFloat(String(v ?? "").trim());
  return isNaN(n) ? 0 : n;
};

const brl = (n) =>
  (n || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL"
  });

const qf = (n) =>
  (n || 0).toLocaleString("pt-BR", { maximumFractionDigits: 3 });

// Valor exibido dentro de campos editáveis: sem separador de milhar, para não haver ambiguidade ao reeditar.
const qi = (n) =>
  (n || 0).toLocaleString("pt-BR", {
    maximumFractionDigits: 3,
    useGrouping: false
  });

const mi = (n) => (n || 0).toFixed(2).replace(".", ",");
const dt = (s) => (s ? s.split("-").reverse().join("/") : "");

const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// MODO CLIENTE: só visualização. O tipo da conta vem do banco (supabase-db.js), que também recusa
// qualquer gravação de cliente; aqui a tela só deixa de mostrar o que ele não pode usar.
const soVer = window.CHINOA_PAPEL === "cliente";
const VER_ACOES = ["pver", "cat", "expper", "expall"]; // botões que não alteram nada
// Tira formulários e botões de alteração e troca os campos editáveis por texto.
// Todo botão novo com data-a fica escondido do cliente, a não ser que entre em VER_ACOES.
function limparEdicao() {
  document.querySelectorAll("#app form[data-f], #app .ed").forEach((el) => el.remove());
  document.querySelectorAll("#top [data-a], #app [data-a]").forEach((el) => {
    if (!VER_ACOES.includes(el.dataset.a)) el.remove();
  });
  document.querySelectorAll("#app [data-c], #top #est").forEach((el) => {
    const s = document.createElement("span");
    s.textContent = el.tagName !== "SELECT" ? el.value || "—" : el.value ? el.selectedOptions[0].text : "—";
    el.replaceWith(s);
  });
}

let dl = null;
let db = null;
let ests = [];
let prods = [];
let pers = [];
let maps = {};
let imp = null;
let impTab = ""; // aba onde as notas em conferência foram carregadas ("comp" = XML, "foto" = foto)
let lendo = ""; // aviso enquanto a foto da nota é lida
let eid = "";
let pid = "";
let tab = "prod";
let pv = ""; // produto aberto nos detalhes
let cat = ""; // categoria aberta na aba Produtos ("" = todos, "-" = sem categoria)
let unsubs = [];
let ready = false;

const per = () => pers.find((p) => p.id === pid);

// CORREÇÃO 3: compras ficam num objeto {id: compra} (campo "lanc") em vez de um array.
// O update() do banco mescla objetos chave a chave, então duas pessoas lançando ao mesmo tempo
// não apagam o lançamento uma da outra. Excluir marca a compra como null.
// Compras antigas no array "compras" continuam sendo lidas.
const compras = (p) => {
  const a = (p.compras || []).map((x, i) => ({ ...x, _leg: i, ts: x.ts || 0 }));
  const b = Object.entries(p.lanc || {})
    .filter(([, x]) => x && !x.del)
    .map(([k, x]) => ({ ...x, _id: k }));
  return [...a, ...b].sort((x, y) => (x.d || "").localeCompare(y.d || "") || (x.ts || 0) - (y.ts || 0));
};

// CORREÇÃO 1: custo congelado por período.
// - Estoque inicial: custo guardado no período (custoIni), gravado na criação do período.
// - Estoque final: custo da última compra do produto DENTRO do período; sem compra, o custo inicial.
// Assim, compras de períodos posteriores não mudam o CMV de períodos já fechados.
// SUPOSIÇÃO: mantém o critério original de "último custo de compra" (não custo médio).
const custoIni = (p, id) => {
  const c = (p.custoIni || {})[id];
  if (c != null) return c;
  const x = prods.find((y) => y.id === id);
  return x ? x.preco || 0 : 0;
};
const custoFim = (p, id) => {
  let u = null;
  compras(p).forEach((x) => {
    if (x.pr === id && x.qe > 0) u = x.v / x.qe;
  });
  return u != null ? u : custoIni(p, id);
};
const stockIni = (p) => prods.reduce((t, x) => t + ((p.inicial || {})[x.id] || 0) * custoIni(p, x.id), 0);
const stockFim = (p) => prods.reduce((t, x) => t + ((p.final || {})[x.id] || 0) * custoFim(p, x.id), 0);
const semCongelar = (p) => prods.some((x) => (p.custoIni || {})[x.id] == null && ((p.inicial || {})[x.id] || 0) > 0);
// Custos para um período novo: custo final do período anterior (se houver), senão o valor unitário atual.
// EXCLUSÕES 1: produto que já tem contagem ou compra é arquivado (campo arq) em vez de apagado.
// Sai das listas e da importação de NF-e, mas continua em prods, então segue no CMV dos períodos em que aparece.
const ativos = () => prods.filter((p) => !p.arq);
const emUso = (id) => pers.some((q) => (q.inicial || {})[id] || (q.final || {})[id] || compras(q).some((c) => c.pr === id));
// EXCLUSÕES 2: ao excluir compras (ou um período), o valor unitário volta para o da compra datada mais recente
// que sobrou em qualquer período, ou para o valor anterior à compra (pa). Só acontece se o valor atual ainda
// for o que uma das compras excluídas definiu, para não desfazer edição manual.
// snap é a lista de períodos de antes da gravação; fora(q,x) diz se a compra x do período q foi excluída.
async function reverterPrecos(rem, fora, snap) {
  const b = "est/" + eid,
    porPr = {};
  rem.forEach((x) => (porPr[x.pr] = porPr[x.pr] || []).push(x));
  for (const id in porPr) {
    const pr = prods.find((y) => y.id === id);
    if (!pr) continue;
    if (!porPr[id].some((x) => x.qe > 0 && Math.abs((pr.preco || 0) - (x.pu ?? x.v / x.qe)) < 0.005)) continue;
    let u = null;
    snap.forEach((q) =>
      compras(q).forEach((c) => {
        if (c.pr === id && c.qe > 0 && !fora(q, c)) {
          const k = (c.d || q.inicio || "") + "|" + String(c.ts || 0).padStart(15, "0");
          if (!u || k >= u.k) u = { k, v: c.pu ?? c.v / c.qe, d: c.d || "" };
        }
      })
    );
    const pa = porPr[id].map((x) => x.pa).find((v) => v != null);
    if (u) await db.doc(b + "/produtos/" + id).update({ preco: u.v, precoData: u.d });
    else if (pa != null) await db.doc(b + "/produtos/" + id).update({ preco: pa, precoData: "" });
  }
}
// PERÍODO SEGUINTE: período imediatamente anterior (pela data de início) e comparação de contagens.
const prevPer = (ini, skip) => pers.filter((x) => x.id !== skip && (x.inicio || "") < (ini || "")).sort((a, c) => (c.inicio || "").localeCompare(a.inicio || ""))[0];
const sameQ = (a, b) => {
  a = a || {};
  b = b || {};
  return prods.every((x) => (a[x.id] || 0) === (b[x.id] || 0));
};
const calc = (p) => {
  const ini = stockIni(p),
    fim = stockFim(p),
    co = compras(p).reduce((t, x) => t + (x.v || 0), 0),
    cmv = ini + co - fim,
    fat = p.faturamento || 0;
  return { ini, fim, co, cmv, fat, pc: fat ? (cmv / fat) * 100 : null };
};
function custosNovoPeriodo(ini) {
  const ant = pers.filter((p) => (p.inicio || "") < ini).sort((a, c) => (c.inicio || "").localeCompare(a.inicio || ""))[0],
    m = {};
  prods.forEach((x) => (m[x.id] = ant ? custoFim(ant, x.id) : x.preco || 0));
  return m;
}

function sub() {
  unsubs.forEach((f) => f());
  unsubs = [];
  prods = [];
  pers = [];
  pid = "";
  maps = {};
  imp = null;
  pv = "";
  cat = "";
  if (!eid) {
    render();
    return;
  }
  unsubs.push(
    db.collection("est/" + eid + "/mapas").onSnapshot((s) => {
      maps = {};
      s.docs.forEach((d) => (maps[d.id] = d.data()));
      render(true);
    })
  );
  const b = "est/" + eid;
  unsubs.push(
    db.collection(b + "/produtos").onSnapshot((s) => {
      prods = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, c) => (a.nome || "").localeCompare(c.nome || "", "pt-BR"));
      render(true);
    })
  );
  unsubs.push(
    db.collection(b + "/periodos").onSnapshot((s) => {
      pers = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, c) => (c.inicio || "").localeCompare(a.inicio || ""));
      if (!per()) pid = pers[0] ? pers[0].id : "";
      render(true);
    })
  );
}

// FOCO: redesenha a tela sem tirar o foco de quem está digitando.
// Guarda o campo focado (com o cursor), o que foi digitado e ainda não salvo e os formulários
// em preenchimento, e devolve tudo depois de redesenhar. Os snapshots do banco usam render(true).
const fkey = (el) => {
  if (el.type === "file") return null;
  if (el.dataset.c) return "c|" + el.dataset.c + "|" + (el.dataset.k || "") + "|" + (el.dataset.id || "");
  if (el.dataset.i2 !== undefined) return "i|" + el.dataset.i2 + "|" + el.dataset.k2;
  const f = el.closest("form[data-f]");
  if (f && el.name) return "f|" + f.dataset.f + "|" + el.name;
  return el.id ? "#" + el.id : null;
};
const FLD = "#top select,#app input,#app select";
function render(keep) {
  if (!keep) {
    draw();
    return;
  }
  const a = document.activeElement,
    ak = a && a.matches && a.matches(FLD) ? fkey(a) : null,
    vals = {},
    y = window.scrollY;
  let s0 = null,
    s1 = null;
  try {
    s0 = a.selectionStart;
    s1 = a.selectionEnd;
  } catch (e) {}
  document.querySelectorAll(FLD).forEach((el) => {
    const k = fkey(el);
    if (!k) return;
    if (k[0] === "f" || (el === a && el.tagName === "INPUT" && el.value !== el.defaultValue)) vals[k] = el.value;
  });
  draw();
  document.querySelectorAll(FLD).forEach((el) => {
    const k = fkey(el);
    if (!k) return;
    if (k in vals) el.value = vals[k];
    if (k === ak) {
      el.focus({ preventScroll: true });
      try {
        if (s0 != null) el.setSelectionRange(s0, s1);
      } catch (e) {}
      // o texto devolvido não conta como digitação para o navegador: garante que seja salvo ao sair do campo
      if (el.dataset.c && k in vals)
        el.addEventListener(
          "blur",
          () => {
            if (el.isConnected && el.value !== el.defaultValue) el.dispatchEvent(new Event("change", { bubbles: true }));
          },
          { once: true }
        );
    }
  });
  window.scrollTo(0, y);
}
function draw() {
  const top = $("#top");
  if (!db) {
    top.innerHTML = "";
    $("#app").innerHTML =
      "<div class=" +
      "warn" +
      ">" +
      (ready
        ? "Não foi possível conectar ao armazenamento. Abra esta página pelo link do Claude, com a sua conta, para salvar os dados."
        : "Carregando…") +
      "</div>";
    return;
  }
  top.innerHTML =
    '<select id="est" aria-label="Estabelecimento">' +
    (ests.length ? "" : '<option value="">Sem estabelecimentos</option>') +
    ests
      .map(
        (e) =>
          `<option value="${esc(e.id)}"${e.id === eid ? " selected" : ""}>${esc(e.nome)}</option>`
      )
      .join("") +
    '</select>' +
    (eid ? '<button class="l" data-a="renest">Renomear</button><button class="l" data-a="delest">Excluir</button>' : "") +
    '<button class="l" data-a="newest">+ Novo estabelecimento</button>';
  const app = $("#app");
  if (!eid && soVer) {
    limparEdicao();
    app.innerHTML = "<h2>Sua conta está criada</h2><p class='mut'>Falta a profissional que atende você ligar esta conta ao seu estabelecimento. Depois disso, recarregue esta página para ver os dados.</p>";
    return;
  }
  if (!eid) {
    app.innerHTML =
      "<h2>Comece cadastrando um estabelecimento</h2><p class='mut'>Cada estabelecimento tem produtos, contagens e compras separados.</p>" +
      fEst();
    return;
  }
  const tabs = [
    ["prod", "Produtos"],
    ["cont", "Contagens"],
    ["comp", "Compras"],
    ["foto", "Foto da nota"],
    ["res", "Resultado do CMV"],
    ["cli", "Clientes"]
  ].filter(([k]) => (k === "foto" ? !soVer : k === "cli" ? !!window.CHINOA_CLIENTES : true));
  let h =
    '<nav class="t" aria-label="Seções">' +
    tabs
      .map((t) => `<button data-tab="${t[0]}" aria-current="${tab === t[0]}">${t[1]}</button>`)
      .join("") +
    "</nav>";
  if (tab === "prod") h += vProd();
  else if (tab === "cli") h += vCli();
  else h += vPer();
  app.innerHTML = h;
  if (soVer) limparEdicao();
}
const fEst = () =>
  '<form class="g" data-f="est"><label>Nome do estabelecimento<input name="nome" required maxlength="80"></label><button>Cadastrar</button></form>';

// CLIENTES: contas criadas no site. Cada cliente só enxerga o estabelecimento escolhido aqui.
let clientes = null; // [{ email, est }], ou null enquanto carrega
let cliErro = "";
async function carregarClientes() {
  cliErro = "";
  try {
    clientes = await window.CHINOA_CLIENTES.listar();
  } catch (err) {
    cliErro = err.message || String(err);
  }
  if (tab === "cli") render(true);
}
function vCli() {
  const h = "<h2>Clientes</h2><p class='mut'>Quem cria conta no site aparece aqui. O cliente só visualiza, e só o estabelecimento que você escolher. Confirme com a pessoa que o e-mail é dela antes de ligar.</p>";
  if (cliErro) return h + `<div class="warn">Não foi possível carregar os clientes: ${esc(cliErro)}</div>`;
  if (!clientes) return h + "<p class='mut'>Carregando…</p>";
  if (!clientes.length) return h + "<p class='mut'>Nenhum cliente criou conta ainda.</p>";
  return (
    h +
    "<div class='sc'><table><tr><th>E-mail</th><th>Estabelecimento que o cliente vê</th></tr>" +
    clientes
      .map(
        (c) =>
          `<tr><td>${esc(c.email)}</td><td><select data-c="cli" data-id="${esc(c.email)}" aria-label="Estabelecimento de ${esc(c.email)}"><option value="">Nenhum (não vê dados)</option>${ests.map((e) => `<option value="${esc(e.id)}"${e.id === c.est ? " selected" : ""}>${esc(e.nome)}</option>`).join("")}</select></td></tr>`
      )
      .join("") +
    "</table></div>"
  );
}

function vProd() {
  if (cat && cat !== "-" && !cats().some(([k]) => k === cat)) cat = ""; // categoria excluída por outra pessoa
  let h = "<h2>Produtos</h2><form class='g' data-f='prod'><label>Produto<input name='nome' required maxlength='80'></label><label>Marca<input name='marca' maxlength='60'></label><label>Categoria" + catSel("name='cat'", cat) + "</label><label>Unidade de estoque<input name='un' placeholder='balde, lata, kg' required maxlength='20'></label><label>Conteúdo de 1 unidade<input name='med' placeholder='ex.: 5 kg ou 250 g' maxlength='20'></label><label>Valor unitário (R$)<input name='preco' inputmode='decimal' placeholder='0,00'></label><button>Adicionar</button></form>";
  const at = ativos(),
    arq = prods.filter((p) => p.arq);
  const fim =
    arq.length
      ? "<h3>Produtos arquivados</h3><p class='mut'>Foram excluídos depois de ter contagens ou compras. Continuam no cálculo do CMV dos períodos em que aparecem.</p><div class='sc'><table><tr><th>Produto</th><th>Marca</th><th>Unidade</th><th></th></tr>" +
        arq
          .map(
            (p) =>
              `<tr><td>${esc(p.nome)}</td><td>${esc(p.marca)}</td><td>${esc(p.un)}</td><td><button class="l" data-a="restprod" data-id="${esc(p.id)}">Restaurar</button></td></tr>`
          )
          .join("") +
        "</table></div>"
      : "";
  const nCat = (k) => at.filter((p) => (k === "-" ? !catNome(p) : !k || p.cat === k)).length,
    vis = at.filter((p) => (cat === "-" ? !catNome(p) : !cat || p.cat === cat)),
    cx = catsX.find(([k]) => k === cat),
    nav =
      '<nav class="t" aria-label="Categorias">' +
      [["", "Todos"], ...cats(), ["-", "Sem categoria"]]
        .map(([k, t]) => `<button data-a="cat" data-id="${esc(k)}" aria-current="${cat === k}">${esc(t)} (${nCat(k)})</button>`)
        .join("") +
      '</nav><p><button class="l" data-a="newcat">+ Criar categoria</button>' +
      (cx ? `<button class="l" data-a="rencat">Renomear “${esc(cx[1])}”</button><button class="l" data-a="delcat">Excluir “${esc(cx[1])}”</button>` : "") +
      "</p>";
  if (!at.length)
    return (
      h +
      nav +
      "<p class='mut'>Nenhum produto ainda. O valor unitário é atualizado a cada compra lançada.</p>" +
      fim
    );
  h += "<p class='mut ed'>Em “Conteúdo de 1 unidade”, informe quanto vem em cada unidade, com a medida: 5 kg, 250 g, 1,5 L. O site usa isso para converter o estoque em kg ou litros e calcular o preço por kg/L. Se o mesmo produto vem em tamanhos diferentes (balde e potinho), cadastre um produto para cada tamanho.</p><p class='mut ed'>O valor unitário daqui é usado só como ponto de partida para períodos novos. Períodos já criados guardam o próprio custo.</p>";
  h += nav;
  if (!vis.length)
    return h + `<p class='mut'>Nenhum produto ${cat === "-" ? "sem categoria" : "nesta categoria. Escolha a categoria de cada produto na lista “Todos”"}.</p>` + fim;
  return (
    h +
    "<div class='sc'><table><tr><th>Produto</th><th>Categoria</th><th>Marca</th><th>Unidade</th><th>Conteúdo de 1 unidade</th><th>Valor unitário (R$)</th><th></th></tr>" +
    vis
      .map(
        (p) =>
          `<tr><td>${esc(p.nome)}</td><td>${catSel(`data-c="cat" data-id="${esc(p.id)}" aria-label="Categoria de ${esc(p.nome)}"`, p.cat)}</td><td><input data-c="marca" data-id="${esc(p.id)}" maxlength="60" value="${esc(p.marca)}" aria-label="Marca de ${esc(p.nome)}"></td><td>${esc(p.un)}</td><td>${unBase(p.un) ? "<span class='mut'>—</span>" : `<input data-c="med" data-id="${esc(p.id)}" maxlength="20" placeholder="ex.: 5 kg" value="${esc(medTxt(p))}" aria-label="Conteúdo de 1 unidade de ${esc(p.nome)}">`}</td><td><input data-c="preco" data-id="${esc(p.id)}" inputmode="decimal" value="${mi(p.preco)}" aria-label="Valor unitário de ${esc(p.nome)}">${conv(p) && p.preco > 0 ? `<br><small class="mut">${fBase({ v: p.preco / conv(p).q, m: conv(p).m })}</small>` : ""}</td><td><button class="l" data-a="pver" data-id="${p.id === pv ? "" : esc(p.id)}">${p.id === pv ? "Fechar" : "Nomes na nota e preços"}</button> <button class="l" data-a="delprod" data-id="${esc(p.id)}">Excluir</button></td></tr>`
      )
      .join("") +
    "</table></div>" +
    (pv ? vDet(pv) : "") +
    fim
  );
}

// DETALHES DO PRODUTO: nomes da nota fiscal vinculados a ele e comparação de preço entre itens/fornecedores.
function vDet(id) {
  const x = prods.find((y) => y.id === id);
  if (!x) return "";
  let h = `<section class="det" id="det"><h3>${esc(pn(x))} <button class="l" data-a="pver" data-id="">Fechar</button></h3>`;
  // um nome por linha, mesmo que venha de vários fornecedores
  const vg = {};
  Object.entries(maps).forEach(([k, m]) => {
    if (!m || m.pr !== id) return;
    const g = (vg[m.desc ? nrm(m.desc) : k] = vg[m.desc ? nrm(m.desc) : k] || { ks: [], fos: [], m });
    g.ks.push(k);
    if (m.man) g.man = true;
    else if (m.fo && !g.fos.includes(m.fo)) g.fos.push(m.fo);
    if (m.man || (!g.m.c && m.c)) g.m = m;
  });
  const vs = Object.values(vg).sort((a, c) => (a.m.desc || "").localeCompare(c.m.desc || "", "pt-BR"));
  h +=
    "<h4>Nomes na nota fiscal</h4><p class='mut ed'>Quando uma nota trouxer um destes nomes, o item já vem ligado a este produto. Itens de notas já confirmadas entram aqui sozinhos. Você também pode cadastrar antes, por exemplo o nome técnico da embalagem.</p>";
  h += vs.length
    ? "<div class='sc'><table><tr><th>Nome na nota</th><th>Fornecedor</th><th class='r'>Unid. de estoque por item</th><th class='r'>Peso/volume de cada item</th><th></th></tr>" +
      vs
        .map(
          ({ ks, fos, man, m }) =>
            `<tr><td>${m.desc ? esc(m.desc) : "<span class='mut'>Código " + esc(ks[0].split("_").pop()) + " (o nome aparece na próxima nota)</span>"}</td><td>${man ? "<span class='mut'>Qualquer</span>" : esc(fos.join(", "))}</td><td class="r">${qf(m.f || 1)}</td><td class="r">${fCont(m.c, m.cu)}</td><td><button class="l" data-a="delvinc" data-id="${esc(ks.join(","))}">Remover</button></td></tr>`
        )
        .join("") +
      "</table></div>"
    : "<p class='mut'>Nenhum nome vinculado ainda.</p>";
  h +=
    `<form class="g" data-f="vinc"><label>Nome como vem na nota<input name="nome" required maxlength="120" placeholder="ex.: BP P9"></label><label>Unidades de estoque em cada item<input name="f" inputmode="decimal" value="1"></label><label>Peso/volume de cada item<span class="cx"><input name="c" inputmode="decimal" placeholder="ex.: 350">${cuSel('name="cu" aria-label="Unidade do peso/volume"')}</span></label><button>Vincular</button></form>`;

  // histórico de compras em todos os períodos, agrupado por item da nota + fornecedor
  const hs = [];
  pers.forEach((q) => compras(q).forEach((c) => c.pr === id && c.qe > 0 && hs.push(c)));
  hs.sort((a, c) => (c.d || "").localeCompare(a.d || "") || (c.ts || 0) - (a.ts || 0));
  h += "<h4>Comparação de preços</h4>";
  if (!hs.length) return h + "<p class='mut'>Nenhuma compra deste produto ainda.</p></section>";
  const gs = {};
  hs.forEach((c) => {
    const k = nrm(c.it) + "|" + nrm(c.fo),
      g = (gs[k] = gs[k] || { it: c.it, fo: c.fo, n: 0, ini: c.d, fim: c.d, ult: c, v: 0, qe: 0, bv: 0, bq: 0, m: "" }),
      b = pBase(c);
    g.n++;
    if ((c.d || "") < (g.ini || "")) g.ini = c.d;
    g.v += c.v;
    g.qe += c.qe;
    if (b) {
      g.bv += c.v;
      g.bq += c.v / b.v;
      g.m = b.m;
    }
  });
  const gl = Object.values(gs).map((g) => ({ ...g, u: g.ult.v / g.ult.qe, b: pBase(g.ult) }));
  // compara pelo preço por kg/L quando todos os grupos têm peso/volume na mesma medida; senão, pelo preço por unidade de estoque
  const porB = gl.every((g) => g.b && g.b.m === gl[0].b.m),
    val = (g) => (porB ? g.b.v : g.u),
    min = Math.min(...gl.map(val));
  gl.sort((a, c) => val(a) - val(c));
  if (gl.length > 1)
    h += `<p class="mut">Comparando pelo último preço ${porB ? "por " + gl[0].b.m : "por " + esc(x.un) + " (informe o conteúdo de 1 unidade do produto ou o peso/volume dos itens para comparar por quilo)"}. O mais barato está em verde.</p>`;
  h +=
    `<div class='sc'><table><tr><th>Item da nota</th><th>Fornecedor</th><th>Comprado de</th><th class='r'>Compras</th><th class='r'>Último preço por ${esc(x.un)}</th><th class='r'>Último preço por kg/L</th><th class='r'>Média por kg/L</th><th class='r'>Diferença</th></tr>` +
    gl
      .map((g) => {
        const d = min > 0 ? (val(g) / min - 1) * 100 : 0,
          bar = gl.length > 1 && Math.abs(val(g) - min) < 0.00001;
        return `<tr${bar ? " class='ok'" : ""}><td>${g.it ? esc(g.it) : "<span class='mut'>(sem nome do item)</span>"}</td><td>${esc(g.fo || "")}</td><td>${g.ini === g.fim ? dt(g.fim) : dt(g.ini) + " a " + dt(g.fim)}</td><td class="r">${g.n}</td><td class="r">${brl(g.u)}</td><td class="r">${fBase(g.b)}</td><td class="r">${g.bq ? fBase({ v: g.bv / g.bq, m: g.m }) : "—"}</td><td class="r">${gl.length < 2 ? "" : bar ? "mais barato" : "+" + d.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "%"}</td></tr>`;
      })
      .join("") +
    "</table></div>";
  h +=
    `<h4>Compras</h4><div class='sc'><table><tr><th>Data</th><th>Item da nota</th><th>Fornecedor</th><th>Nota</th><th class='r'>Qtd. (${esc(x.un)})</th><th class='r'>Valor</th><th class='r'>Preço por ${esc(x.un)}</th><th class='r'>Preço por kg/L</th></tr>` +
    hs
      .slice(0, 50)
      .map(
        (c) =>
          `<tr><td>${dt(c.d)}</td><td>${esc(c.it || "")}</td><td>${esc(c.fo || "")}</td><td>${esc(c.nf || "")}</td><td class="r">${qf(c.qe)}</td><td class="r">${brl(c.v)}</td><td class="r">${brl(c.v / c.qe)}</td><td class="r">${fBase(pBase(c))}</td></tr>`
      )
      .join("") +
    "</table></div>" +
    (hs.length > 50 ? "<p class='mut'>Mostrando as 50 compras mais recentes.</p>" : "") +
    "<p class='mut'>Compras lançadas antes desta atualização não têm o nome do item nem o peso/volume. Se a unidade de estoque do produto já for kg, g, L ou ml, o preço por quilo/litro sai dela. Se não for, ele sai do conteúdo de 1 unidade cadastrado no produto.</p></section>";
  return h;
}

function vPer() {
  let h = "<h2>Período</h2><div class='sel'>";
  h += pers.length
    ? `<select id="per" aria-label="Período">${pers.map((p) => `<option value="${esc(p.id)}"${p.id === pid ? " selected" : ""}>${dt(p.inicio)} a ${dt(p.fim)}</option>`).join("")}</select>`
    : "";
  h += "</div><form class='g' data-f='per'><label>Início<input type='date' name='ini' required></label><label>Fim<input type='date' name='fim' required></label><label>Faturamento (R$)<input name='fat' inputmode='decimal' placeholder='0,00'></label><button>Criar período</button></form>";
  const p = per();
  if (!p)
    return (
      h +
      (soVer ? "<p class='mut'>Nenhum período cadastrado ainda.</p>" : "") +
      "<p class='mut ed'>Crie um período, por exemplo do dia 1º de um mês ao dia 1º do seguinte. O faturamento precisa cobrir o mesmo intervalo das contagens. A contagem inicial de um período novo já vem preenchida com a contagem final do período anterior.</p>"
    );
  if (!prods.length) return h + (soVer ? "<p class='mut'>Nenhum produto cadastrado ainda.</p>" : "<p class='mut'>Cadastre os produtos primeiro.</p>");
  if (tab === "cont") {
    h += "<h3>Contagens de estoque</h3>";
    const pv = prevPer(p.inicio, p.id);
    if (pv && Object.values(pv.final || {}).some((v) => v)) {
      if (sameQ(p.inicial, pv.final))
        h += `<p class="mut">A contagem inicial é a contagem final do período ${dt(pv.inicio)} a ${dt(pv.fim)}.</p>`;
      else
        h += `<div class="warn">A contagem inicial está diferente da contagem final do período anterior (${dt(pv.inicio)} a ${dt(pv.fim)}). <button class="l" data-a="carry" data-id="${esc(pv.id)}">Usar a contagem final e os custos finais do período anterior</button></div>`;
    }
    h +=
      "<div class='sc'><table><tr><th>Produto</th><th>Un.</th><th>Contagem inicial</th><th>Custo unit. inicial (R$)</th><th>Contagem final</th><th class='r'>Custo unit. final</th></tr>" +
      prods
        .filter((x) => !x.arq || (p.inicial || {})[x.id] || (p.final || {})[x.id])
        .map(
          (x) =>
            `<tr><td>${esc(pn(x))}${x.arq ? " <span class='mut'>(arquivado)</span>" : ""}</td><td>${esc(x.un)}${eqv(1, x)}</td><td><input data-c="qty" data-k="inicial" data-id="${esc(x.id)}" inputmode="decimal" value="${qi((p.inicial || {})[x.id])}" aria-label="Contagem inicial de ${esc(x.nome)}">${eqv((p.inicial || {})[x.id] || 0, x)}</td><td><input data-c="cini" data-id="${esc(x.id)}" inputmode="decimal" value="${mi(custoIni(p, x.id))}" aria-label="Custo unitário inicial de ${esc(x.nome)}"></td><td><input data-c="qty" data-k="final" data-id="${esc(x.id)}" inputmode="decimal" value="${qi((p.final || {})[x.id])}" aria-label="Contagem final de ${esc(x.nome)}">${eqv((p.final || {})[x.id] || 0, x)}</td><td class="r">${brl(custoFim(p, x.id))}</td></tr>`
        )
        .join("") +
      "</table></div><p class='mut'><span class='ed'>Use vírgula para decimais (1,5). Ponto separa milhar (1.600 = mil e seiscentos). </span>O custo final é o da última compra do produto neste período; sem compra, é o custo inicial.</p>";
  }
  if (tab === "foto") h += vFoto();
  if (tab === "comp") {
    h +=
      (soVer ? "<h3>Compras</h3>" : vImp()) +
      "<h3 class='ed'>Lançar compra</h3><form class='g' data-f='compra'><label>Produto<select name='pr' required>" +
      ativos()
        .map((x) => `<option value="${esc(x.id)}">${esc(pn(x))} (${esc(unc(x))})</option>`)
        .join("") +
      "</select></label><label>Quantidade na nota<input name='q' inputmode='decimal' required></label><label>Unidades de estoque em cada item da nota<input name='f' inputmode='decimal' value='1' title='Ex.: 1 fardo = 12 latas, informe 12'></label><label>Valor total (R$)<input name='v' inputmode='decimal' required></label><label>Item como vem na nota<input name='it' maxlength='120'></label><label>Peso/volume de cada item<span class='cx'><input name='c' inputmode='decimal' placeholder='ex.: 350'>" + cuSel("name='cu' aria-label='Unidade do peso/volume'") + "</span></label><label>Fornecedor<input name='fo' maxlength='80'></label><label>Nº da nota<input name='nf' maxlength='30'></label><label>Data<input type='date' name='d'></label><button>Lançar</button></form><p class='mut ed'>Exemplo: 5 fardos com 12 latas cada, quantidade 5 e unidades 12, entram 60 latas no estoque. O peso/volume de cada item (ex.: maionese de 350 g) serve para comparar o preço por quilo entre tamanhos e marcas. Se ficar vazio, vale o conteúdo de 1 unidade cadastrado no produto.</p>";
    const c = compras(p);
    h +=
      c.length
        ? "<div class='sc'><table><tr><th>Data</th><th>Produto</th><th>Fornecedor</th><th>Nota</th><th class='r'>Qtd. estoque</th><th class='r'>Valor</th><th class='r'>Preço por kg/L</th><th></th></tr>" +
          c
            .map((x) => {
              const pr = prods.find((y) => y.id === x.pr),
                ref = x._id != null ? `data-id="${esc(x._id)}"` : `data-i="${x._leg}"`;
              return `<tr><td>${dt(x.d)}</td><td>${esc(pr ? pn(pr) : "(removido)")}${x.it ? "<br><small class='mut'>" + esc(x.it) + "</small>" : ""}</td><td>${esc(x.fo)}</td><td>${esc(x.nf)}</td><td class="r">${qf(x.qe)}${x.qb > 0 ? "" : eqv(x.qe, pr)}</td><td class="r">${brl(x.v)}</td><td class="r">${fBase(pBase(x))}</td><td><button class="l" data-a="delcompra" ${ref}>Excluir</button></td></tr>`;
            })
            .join("") +
          "</table></div>"
        : "<p class='mut'>Nenhuma compra lançada neste período.</p>";
  }
  if (tab === "res") {
    const { ini, fim, co, cmv, fat } = calc(p);
    h += `<h3>CMV de ${dt(p.inicio)} a ${dt(p.fim)}</h3>`;
    if (semCongelar(p))
      h += `<div class="warn">Este período foi criado antes da correção e parte do estoque inicial ainda usa o valor unitário atual dos produtos, que muda com novas compras. Confira os custos na aba Contagens ou congele os valores atuais. <button class="l" data-a="congelar">Congelar custos iniciais agora</button></div>`;
    h +=
      `<div class="sel"><label class="mut">Faturamento (R$) <input data-c="fat" inputmode="decimal" value="${mi(fat)}"></label></div><div class="res" style="margin-top:1rem"><div><span>Estoque inicial</span><span>${brl(ini)}</span></div><div><span>+ Compras</span><span>${brl(co)}</span></div><div><span>− Estoque final</span><span>${brl(fim)}</span></div><div><b>CMV</b><b>${brl(cmv)}</b></div></div>` +
      (compras(p).some((x) => !prods.some((y) => y.id === x.pr))
        ? '<div class="warn">Há compras de produtos que foram apagados antes desta correção. O valor delas entra no CMV, mas as contagens desses produtos não. Confira na aba Compras os itens marcados como (removido).</div>'
        : "") +
      `<div class="big"><p>CMV sobre o faturamento</p><p class="n">${fat ? (cmv / fat) * 100 : "informe o faturamento"}</p></div><p class="mut">Estoque inicial valorizado pelo custo congelado do período. Estoque final pelo custo da última compra do período. Compras de outros períodos não alteram este resultado.</p>` +
      (dl
        ? `<h3>Exportar</h3><p class="mut">Planilha CSV, abre no Excel ou no Google Planilhas.</p><p><button data-a="expper">Exportar este período</button> <button class="l" data-a="expall">Exportar resumo de todos os períodos</button></p>`
        : `<p class="mut">A exportação aparece aqui quando a página tem permissão para baixar arquivos.</p>`) +
      `<p><button class="l" data-a="delper">Excluir este período</button></p>`;
  }
  return h;
}

const nrm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const tx = (el, t) => {
  const n = el.getElementsByTagName(t)[0];
  return n ? n.textContent.trim() : "";
};
// Liga um item da nota a um produto: pelo código do item deste fornecedor; senão, pelo nome do item
// (cadastrado à mão ou de outro fornecedor). Usado pelo XML e pela foto da nota.
function mkItem(cn, cod, desc, un, q, v, at) {
  const k = cod && cn ? (cn + "_" + cod).replace(/[^A-Za-z0-9_-]/g, "") : mslug(desc),
    nd = nrm(desc),
    ok = (z) => z && (z.pr === "ign" || at.some((y) => y.id === z.pr)),
    m = [maps[k], maps[mslug(desc)], ...Object.values(maps).filter((z) => z && z.desc && nrm(z.desc) === nd)].find(ok),
    mp = m ? m.pr : "",
    g = at.find((y) => nrm(y.nome) === nd || nrm(pn(y)) === nd),
    pc = m && m.c ? { c: m.c, cu: m.cu } : lerCont(desc) || {};
  return { k, desc, un, q, v, pr: mp || (g ? g.id : ""), f: mp && m.f ? m.f : 1, c: pc.c || 0, cu: pc.cu || "g" };
}
// EXCLUSÕES 4: procura a nota em todos os períodos do estabelecimento e nos arquivos da mesma seleção.
// Sem chave de acesso (foto ilegível), compara número da nota + fornecedor.
function dupNota(ch, nf, fo, lote) {
  const id = ch || (nf && fo ? "nf:" + nf + ":" + nrm(fo) : "");
  const onde = ch
    ? pers.find((q) => compras(q).some((c) => c.ch === ch))
    : id
      ? pers.find((q) => compras(q).some((c) => c.nf && String(c.nf).replace(/^0+/, "") === String(nf).replace(/^0+/, "") && nrm(c.fo) === nrm(fo)))
      : null;
  const r = onde ? "já foi lançada no período de " + dt(onde.inicio) + " a " + dt(onde.fim) : id && lote.has(id) ? "está repetida nos arquivos selecionados" : "";
  if (id) lote.add(id);
  return r;
}
async function readXml(files) {
  const out = [],
    lote = new Set(),
    at = ativos();
  for (const f of files) {
    try {
      const x = new DOMParser().parseFromString(await f.text(), "application/xml");
      const inf = x.getElementsByTagName("infNFe")[0];
      if (x.getElementsByTagName("parsererror").length || !inf) throw 0;
      const em = inf.getElementsByTagName("emit")[0],
        ch = (inf.getAttribute("Id") || "").replace(/^NFe/, ""),
        cn = tx(em, "CNPJ");
      const dup = dupNota(ch, "", "", lote);
      const items = [...inf.getElementsByTagName("det")].map((d) => {
        const p = d.getElementsByTagName("prod")[0];
        return mkItem(cn, tx(p, "cProd"), tx(p, "xProd"), tx(p, "uCom"), xnum(tx(p, "qCom")), Math.max(0, xnum(tx(p, "vProd")) - xnum(tx(p, "vDesc"))), at);
      });
      out.push({ nm: f.name, nf: tx(inf, "nNF"), d: (tx(inf, "dhEmi") || tx(inf, "dEmi")).slice(0, 10), fo: tx(em, "xNome"), ch, dup, items });
    } catch (e) {
      out.push({ nm: f.name, erro: true, items: [] });
    }
  }
  imp = out;
  impTab = "comp";
  render();
}

// FOTO DA NOTA (grátis): o texto da foto é lido no próprio navegador com o Tesseract.js (OCR gratuito,
// sem conta e sem chave). Depois, regras simples acham fornecedor, CNPJ, número, data, chave e itens,
// que entram na mesma conferência do XML. O OCR erra mais que o XML: por isso tudo fica editável.
const FOTO_MAX = 6;
const TESS = "https://cdn.jsdelivr.net/npm/tesseract.js@7/dist/tesseract.min.js";
let ocrPct = 0;
const carregarTess = () =>
  window.Tesseract
    ? Promise.resolve()
    : new Promise((ok, erro) => {
        const s = document.createElement("script");
        s.src = (window.CHINOA_TESS && window.CHINOA_TESS.script) || TESS;
        s.onload = ok;
        s.onerror = () => erro(new Error("não foi possível baixar o leitor de texto. Confira a internet."));
        document.head.appendChild(s);
      });
// Foto em tons de cinza, com contraste reforçado e no máximo 2400 px: o OCR acerta mais.
async function prepFoto(f) {
  const img = await createImageBitmap(f).catch(() => null);
  if (!img) throw new Error(f.name + " não é uma imagem que o navegador consiga abrir (use JPG ou PNG).");
  const s = Math.min(2400 / Math.max(img.width, img.height), 2),
    cv = document.createElement("canvas");
  cv.width = Math.round(img.width * s);
  cv.height = Math.round(img.height * s);
  const cx = cv.getContext("2d");
  cx.filter = "grayscale(1) contrast(1.4)";
  cx.drawImage(img, 0, 0, cv.width, cv.height);
  return cv;
}
// Número escrito na nota: "1.234,56" -> 1234.56; "6,0000" -> 6; "2" -> 2
const onum = (s) => {
  s = String(s || "").replace(/[Oo]/g, "0").replace(/\s/g, "");
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
};
const UNS = "UN|UND|UNID|KG|G|GR|L|LT|ML|CX|PC|PCT|PT|FD|FDO|DZ|SC|SAC|BD|BDJ|GF|GL|EMB|LATA|LAT|BAL|M|MT|PAR|KIT|RL|POTE|BAR|TB|SAQ";
const NUM = "\\d+(?:[.,]\\d+)*";
// Cupom (NFC-e/SAT): "001 7891234567890 ARROZ TIO JOAO 5KG 2 UN X 16,45 32,90"
const RX_CUPOM = new RegExp(`(${NUM})\\s*(${UNS})\\s*[xX*×]\\s*(${NUM})\\s+(?:[A-Z]\\d{0,2}\\s+)?(${NUM})\\s*[A-Z]?\\s*$`, "i");
// DANFE (NF-e): "12345 MAIONESE 500G 21039011 0102 5102 UN 6,0000 9,9000 59,40 ..."
const RX_DANFE = new RegExp(`^(\\S+)\\s+(.+?)\\s+(\\d{8})\\s+\\d{3,4}\\s+\\d{4}\\s+(${UNS})\\s+(${NUM})\\s+(${NUM})\\s+(${NUM})`, "i");
function lerTexto(txt) {
  const ls = txt.split(/\n/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean),
    itens = [];
  let cnpj = "",
    fo = "",
    d = "",
    nf = "",
    ch = "";
  ls.forEach((l, i) => {
    const c = !cnpj && l.match(/(\d{2}[.,]?\d{3}[.,]?\d{3}\s?\/\s?\d{4}\s?-?\s?\d{2})/);
    if (c) {
      cnpj = c[1].replace(/\D/g, "");
      // o nome do emitente costuma vir na linha do CNPJ ou logo acima
      const antes = l.slice(0, c.index).replace(/CNPJ[:\s]*/i, "").trim();
      fo = antes.length > 3 ? antes : (ls.slice(Math.max(0, i - 3), i).reverse().find((x) => /[A-Za-z]{3}/.test(x) && !/DANFE|DOCUMENTO|AUXILIAR|NOTA FISCAL|CONSUMIDOR/i.test(x)) || "");
    }
    const dt0 = !d && l.match(/(\d{2})\/(\d{2})\/(\d{4})/);
    if (dt0) d = `${dt0[3]}-${dt0[2]}-${dt0[1]}`;
    const n0 = !nf && l.match(/(?:N[º°oO.]{0,2}|N[UÚ]MERO|NFC?-?e)\s*[:.]?\s*(\d{1,3}(?:\.\d{3})+|\d{3,9})\b/i);
    if (n0) nf = n0[1].replace(/\D/g, "").replace(/^0+/, "");
    const k0 = !ch && l.replace(/[^\d]/g, "");
    if (k0 && k0.length === 44) ch = k0;
    let m = l.match(RX_DANFE);
    if (m) {
      itens.push({ cod: m[1], desc: m[2], un: m[4], q: onum(m[5]), v: onum(m[7]) });
      return;
    }
    m = l.match(RX_CUPOM);
    if (m) {
      let desc = l.slice(0, m.index).replace(/^\d{1,3}\s+/, "").trim(),
        cod = "";
      const cm = desc.match(/^(\d{4,14})\s+(.*)$/);
      if (cm) {
        cod = cm[1];
        desc = cm[2];
      }
      // descrição na linha de cima (cupom em duas linhas)
      if (desc.replace(/[^A-Za-z]/g, "").length < 3 && i > 0) {
        desc = ls[i - 1].replace(/^\d{1,3}\s+/, "").trim();
        const cm2 = desc.match(/^(\d{4,14})\s+(.*)$/);
        if (cm2) {
          cod = cod || cm2[1];
          desc = cm2[2];
        }
      }
      itens.push({ cod, desc, un: m[2], q: onum(m[1]), v: onum(m[4]) });
    }
  });
  return { cnpj, fo: fo.replace(/[^\wÀ-ú&.,\- ]/g, "").trim(), d, nf, ch, itens };
}
async function readFoto(files) {
  files = [...files];
  if (!files.length) return;
  if (files.length > FOTO_MAX) {
    alert(`Envie no máximo ${FOTO_MAX} fotos por vez.`);
    return;
  }
  imp = null;
  ocrPct = 0;
  lendo = "Preparando o leitor de texto… na primeira vez ele baixa uns 10 MB.";
  render();
  let w;
  try {
    await carregarTess();
    const op = window.CHINOA_TESS || {};
    w = await window.Tesseract.createWorker("por", 1, {
      ...(op.workerPath ? { workerPath: op.workerPath, corePath: op.corePath, langPath: op.langPath } : {}),
      logger: (m) => {
        if (m.status === "recognizing text") {
          const p = Math.round(m.progress * 100);
          if (p !== ocrPct) {
            ocrPct = p;
            const el = document.getElementById("ocrp");
            if (el) el.textContent = p + "%";
          }
        }
      }
    });
    await w.setParameters({ preserve_interword_spaces: "1" });
    let txt = "";
    for (let i = 0; i < files.length; i++) {
      lendo = `Lendo ${files.length > 1 ? "a foto " + (i + 1) + " de " + files.length : "a foto"}… `;
      render();
      const r = await w.recognize(await prepFoto(files[i]));
      txt += r.data.text + "\n";
    }
    const n = lerTexto(txt),
      at = ativos();
    imp = [
      {
        nm: files.map((f) => f.name).join(", "),
        foto: true,
        txt,
        nf: n.nf,
        d: n.d,
        fo: n.fo,
        ch: n.ch,
        cn: n.cnpj,
        dup: dupNota(n.ch, n.nf, n.fo, new Set()),
        items: n.itens.map((x) => mkItem(n.cnpj, x.cod, x.desc, x.un, x.q, x.v, at))
      }
    ];
    impTab = "foto";
  } catch (err) {
    alert("Não foi possível ler a foto: " + (err.message || err));
  }
  if (w) w.terminate();
  lendo = "";
  render();
}
function vFoto() {
  let h =
    "<h3>Cadastrar compras pela foto da nota</h3><p class='mut'>Tire uma foto da nota fiscal ou escolha fotos já salvas. A leitura é feita no próprio aparelho e é grátis. A nota precisa aparecer inteira, reta, sem sombra e bem iluminada. Se a nota for longa, mande várias fotos de uma vez, que elas são juntadas numa nota só. A leitura erra às vezes: confira cada item e corrija o nome, a quantidade e o valor antes de lançar. Use “Adicionar item” para o que não foi lido e escolha o produto do estoque de cada item, ou “Criar produto novo”. O que você confirmar fica salvo para as próximas notas.</p>" +
    `<p><label class='bt'>Tirar foto<input type='file' id='foto' accept='image/*' capture='environment' hidden></label> <label class='bt l'>Escolher fotos<input type='file' id='foto2' accept='image/*' multiple hidden></label></p>`;
  if (lendo) return h + `<div class="warn">${esc(lendo)}<span id="ocrp">${ocrPct ? ocrPct + "%" : ""}</span></div>`;
  return h + (impTab === "foto" ? vRev() : "");
}
function vImp() {
  const h =
    "<h3>Importar notas fiscais (XML)</h3><p class='mut'>Selecione um ou mais arquivos XML de NF-e. Você confere a correspondência dos itens antes de lançar. O que você confirmar fica salvo para as próximas notas. Nomes da nota cadastrados nos detalhes de cada produto (aba Produtos) já vêm ligados. O peso/volume é lido do nome do item quando aparece (ex.: 350G); confira. Sem o XML, use a aba Foto da nota.</p><input type='file' id='xml' accept='.xml,text/xml,application/xml' multiple aria-label='Arquivos XML'>";
  return h + (impTab === "comp" ? vRev() : "");
}
// Conferência das notas carregadas (XML ou foto) antes de lançar
function vRev() {
  let h = "";
  if (!imp) return h;
  imp.forEach((n, i) => {
    if (n.erro) {
      h += n.foto ? `<div class="warn">Não foi encontrada nenhuma nota fiscal legível nas fotos. Tente outra foto, com a nota inteira e bem iluminada.</div>` : `<div class="warn">${esc(n.nm)}: não é um XML de NF-e válido.</div>`;
      return;
    }
    h += `<h3>Nota ${esc(n.nf || "sem número")} · ${esc(n.fo || "fornecedor não lido")} · ${n.d ? dt(n.d) : "sem data"}</h3>`;
    if (n.foto)
      h += `<div class='g'><label>Fornecedor<input data-n="${i}" data-k3="fo" value="${esc(n.fo)}" maxlength="80"></label><label>Nº da nota<input data-n="${i}" data-k3="nf" value="${esc(n.nf)}" maxlength="30"></label><label>Data<input type="date" data-n="${i}" data-k3="d" value="${esc(n.d)}"></label></div>` +
        (n.items.length ? "" : `<div class="warn">Nenhum item foi reconhecido. Tente outra foto, mais reta e iluminada, ou adicione os itens à mão.</div>`);
    if (n.dup) {
      h += `<div class="warn">Esta nota ${esc(n.dup)} e será ignorada.</div>`;
      return;
    }
    h +=
      "<div class='sc'><table><tr><th>Item da nota</th><th class='r'>Qtd.</th><th class='r'>Valor</th><th>Produto do estoque</th><th>Unidades de estoque por item</th><th>Peso/volume de cada item</th></tr>" +
      n.items
        .map(
          (x, j) =>
            `<tr><td>${n.foto ? `<input data-i2="${i}.${j}" data-k2="desc" value="${esc(x.desc)}" maxlength="120" aria-label="Nome do item">` : esc(x.desc)}</td>${
              n.foto
                ? `<td class="r"><input data-i2="${i}.${j}" data-k2="q" inputmode="decimal" value="${qi(x.q)}" aria-label="Quantidade de ${esc(x.desc)}"> ${esc(x.un)}</td><td class="r"><input data-i2="${i}.${j}" data-k2="v" inputmode="decimal" value="${mi(x.v)}" aria-label="Valor de ${esc(x.desc)}"></td>`
                : `<td class="r">${qf(x.q)} ${esc(x.un)}</td><td class="r">${brl(x.v)}</td>`
            }<td><select data-i2="${i}.${j}" data-k2="pr" aria-label="Produto para ${esc(x.desc)}"><option value=""${x.pr ? "" : " selected"}>Escolher…</option><option value="ign"${x.pr === "ign" ? " selected" : ""}>Ignorar item</option><option value="new"${x.pr === "new" ? " selected" : ""}>Criar produto novo</option>${ativos()
              .map((y) => `<option value="${esc(y.id)}"${y.id === x.pr ? " selected" : ""}>${esc(pn(y))} (${esc(unc(y))})</option>`)
              .join("")}</select></td><td><input data-i2="${i}.${j}" data-k2="f" inputmode="decimal" value="${qi(x.f)}" aria-label="Unidades de estoque por item"></td><td><span class="cx"><input data-i2="${i}.${j}" data-k2="c" inputmode="decimal" value="${x.c ? qi(x.c) : ""}" placeholder="ex.: 350" aria-label="Peso/volume de cada item">${cuSel(`data-i2="${i}.${j}" data-k2="cu" aria-label="Unidade do peso/volume"`, x.cu)}</span></td></tr>`
        )
        .join("") +
      "</table></div>" +
      (n.foto
        ? `<p><button class="l" data-a="impadd" data-n="${i}">+ Adicionar item</button></p><details><summary class="mut">Ver o texto lido da foto</summary><pre class="ocr">${esc(n.txt)}</pre></details>`
        : "");
  });
  return h + "<p><button data-a='impok'>Lançar notas no período</button> <button class='l' data-a='impcancel'>Cancelar</button></p>";
}
function impSet(t) {
  const [i, j] = t.dataset.i2.split(".").map(Number),
    x = imp[i].items[j];
  if (t.dataset.k2 === "pr") x.pr = t.value;
  else if (t.dataset.k2 === "q") x.q = num(t.value);
  else if (t.dataset.k2 === "desc") {
    // nome corrigido: refaz a chave e o vínculo com o produto pelo novo nome
    const y = mkItem("", "", t.value.trim(), x.un, x.q, x.v, ativos());
    Object.assign(x, { desc: y.desc, k: !x.k || x.k.startsWith("n_") ? y.k : x.k }, x.pr ? {} : { pr: y.pr, f: y.f, c: y.c, cu: y.cu });
    render();
  }
  else if (t.dataset.k2 === "v") x.v = num(t.value);
  else if (t.dataset.k2 === "c") x.c = num(t.value);
  else if (t.dataset.k2 === "cu") x.cu = t.value;
  else x.f = num(t.value) || 1;
}
// Atualiza o valor unitário do produto só se a compra não for mais antiga que a última já registrada.
async function setPreco(id, u, d) {
  const x = prods.find((y) => y.id === id);
  d = d || new Date().toISOString().slice(0, 10);
  if (x && x.precoData && d < x.precoData) return;
  await db.doc("est/" + eid + "/produtos/" + id).update({ preco: u, precoData: d });
}
async function commitImp() {
  const p = per(),
    b = "est/" + eid,
    add = [],
    price = {},
    mp = {},
    todo = imp.filter((n) => !n.erro && !n.dup);
  todo.forEach((n) => (n.items = n.items.filter((x) => x.desc && x.k)));
  if (todo.some((n) => !n.d)) {
    alert("Informe a data de todas as notas.");
    return;
  }
  if (todo.some((n) => n.items.some((x) => !x.pr))) {
    alert("Escolha um produto, ou Ignorar item, para todos os itens.");
    return;
  }
  try {
    for (const n of todo)
      for (const x of n.items) {
        if (x.pr === "ign") {
          mp[x.k] = { pr: "ign", f: 1, desc: x.desc, fo: n.fo };
          continue;
        }
        let id = x.pr;
        if (id === "new") {
          const r = await db.collection(b + "/produtos").add({
            nome: x.desc,
            un: (x.un || "un").toLowerCase(),
            preco: 0,
            ...(x.c > 0 ? { c: x.c / (x.f || 1), cu: x.cu } : {}) // conteúdo de cada unidade de estoque
          });
          id = r.id;
          x.pr = id;
        }
        const qe = x.q * (x.f || 1),
          v = x.v;
        if (qe <= 0 || v <= 0) continue;
        const nc = { pr: id, qe, v, fo: n.fo, nf: n.nf, d: n.d, ch: n.ch, ts: Date.now(), it: x.desc, ...qBase(x.q, x.c, x.cu) };
        add.push(nc);
        mp[x.k] = { pr: id, f: x.f || 1, desc: x.desc, fo: n.fo, c: x.c || 0, cu: x.cu || "g" };
        // EXCLUSÕES 3: várias linhas do mesmo produto na mesma nota viram média ponderada (total ÷ quantidade).
        // Entre notas diferentes do lote, vale a de data mais recente.
        const nk = todo.indexOf(n),
          c0 = price[id];
        if (!c0 || (n.d || "") >= c0.d && nk !== c0.n) price[id] = { n: nk, d: n.d || "", v: 0, q: 0 };
        if (price[id].n === nk) {
          price[id].v += x.v;
          price[id].q += qe;
        }
      }
    for (const id in price) {
      const pr = prods.find((y) => y.id === id),
        u = price[id].v / price[id].q;
      price[id].u = u;
      add.filter((c) => c.pr === id).forEach((c) => {
        c.pa = pr ? pr.preco || 0 : 0;
        if (c.ch === todo[price[id].n].ch) c.pu = u;
      });
    }
    if (add.length) {
      const l = {};
      add.forEach((x) => (l[uid()] = x));
      await db.doc(b + "/periodos/" + p.id).update({ lanc: l });
    }
    for (const id in price) await setPreco(id, price[id].u, price[id].d);
    for (const k in mp) await db.doc(b + "/mapas/" + k).set(mp[k]);
    imp = null;
    render();
  } catch (err) {
    alert("Não foi possível lançar: " + (err.message || err.code));
  }
}
// EXPORTAR: CSV com ponto e vírgula e vírgula decimal (abre direto no Excel em português).
const cm = (n) => (Math.round((n || 0) * 100) / 100).toFixed(2).replace(".", ",");
const cq = (n) => String(Math.round((n || 0) * 1000) / 1000).replace(".", ",");
const ct = (v) => {
  v = String(v ?? "");
  return /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
};
const csv = (rows) =>
  "\ufeff" +
  rows
    .map((r) =>
      r.map((v) => {
        v = String(v ?? "");
        return /[;"\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
      }).join(";")
    )
    .join("\r\n");
const estNome = () => {
  const e = ests.find((x) => x.id === eid);
  return e ? e.nome : "";
};
async function baixar(nome, rows) {
  if (!dl) {
    alert("Esta página não tem permissão para baixar arquivos.");
    return;
  }
  try {
    await dl.save({ filename: nome.replace(/[\\/:*?"<>|]+/g, "-") + ".csv", data: csv(rows) });
  } catch (err) {
    if (err && err.code === "declined") return;
    alert(err && err.code === "rate_limited" ? "Já há um download aguardando confirmação. Tente de novo em instantes." : "Não foi possível baixar o arquivo.");
  }
}
function expPer(p) {
  const r = calc(p),
    c = compras(p),
    rows = [
      ["Estabelecimento", ct(estNome())],
      ["Período", dt(p.inicio) + " a " + dt(p.fim)],
      ["Faturamento (R$)", cm(r.fat)],
      ["Estoque inicial (R$)", cm(r.ini)],
      ["Compras (R$)", cm(r.co)],
      ["Estoque final (R$)", cm(r.fim)],
      ["CMV (R$)", cm(r.cmv)],
      ["CMV sobre o faturamento (%)", r.pc == null ? "" : cm(r.pc)],
      [],
      ["Produto", "Marca", "Categoria", "Unidade", "Conteúdo de 1 unidade", "Contagem inicial", "Custo unit. inicial (R$)", "Estoque inicial (R$)", "Qtd. comprada", "Compras (R$)", "Contagem final", "Custo unit. final (R$)", "Estoque final (R$)", "Consumo (qtd.)", "Consumo (kg/L)", "CMV (R$)"]
    ];
  prods.forEach((x) => {
    const q0 = (p.inicial || {})[x.id] || 0,
      q1 = (p.final || {})[x.id] || 0,
      cc = c.filter((y) => y.pr === x.id);
    if (x.arq && !q0 && !q1 && !cc.length) return;
    const u0 = custoIni(p, x.id),
      u1 = custoFim(p, x.id),
      qc = cc.reduce((t, y) => t + (y.qe || 0), 0),
      vc = cc.reduce((t, y) => t + (y.v || 0), 0);
    rows.push([ct(x.nome) + (x.arq ? " (arquivado)" : ""), ct(x.marca || ""), catNome(x), ct(x.un), conv(x) ? medTxt(x) : "", cq(q0), cm(u0), cm(q0 * u0), cq(qc), cm(vc), cq(q1), cm(u1), cm(q1 * u1), cq(q0 + qc - q1), conv(x) ? cq((q0 + qc - q1) * conv(x).q) + " " + conv(x).m : "", cm(q0 * u0 + vc - q1 * u1)]);
  });
  const orf = c.filter((y) => !prods.some((x) => x.id === y.pr));
  if (orf.length) {
    const v = orf.reduce((t, y) => t + (y.v || 0), 0);
    rows.push(["(produtos removidos)", "", "", "", "", "", "", "", cq(orf.reduce((t, y) => t + (y.qe || 0), 0)), cm(v), "", "", "", "", "", cm(v)]);
  }
  rows.push([], ["Compras"], ["Data", "Produto", "Fornecedor", "Nota", "Qtd. estoque", "Valor (R$)"]);
  c.forEach((y) => {
    const x = prods.find((z) => z.id === y.pr);
    rows.push([dt(y.d), ct(x ? pn(x) : "(removido)"), ct(y.fo), ct(y.nf), cq(y.qe), cm(y.v)]);
  });
  return baixar("CMV " + estNome() + " " + dt(p.inicio).replace(/\//g, "-") + " a " + dt(p.fim).replace(/\//g, "-"), rows);
}
function expAll() {
  const rows = [
    ["Estabelecimento", ct(estNome())],
    [],
    ["Início", "Fim", "Faturamento (R$)", "Estoque inicial (R$)", "Compras (R$)", "Estoque final (R$)", "CMV (R$)", "CMV sobre o faturamento (%)"]
  ];
  pers
    .slice()
    .sort((a, c) => (a.inicio || "").localeCompare(c.inicio || ""))
    .forEach((p) => {
      const r = calc(p);
      rows.push([dt(p.inicio), dt(p.fim), cm(r.fat), cm(r.ini), cm(r.co), cm(r.fim), cm(r.cmv), r.pc == null ? "" : cm(r.pc)]);
    });
  return baixar("CMV " + estNome() + " resumo dos períodos", rows);
}
// ESTABELECIMENTO: excluir apaga produtos, períodos e mapas de NF-e; pede o nome para confirmar.
async function delEst() {
  const e = ests.find((x) => x.id === eid);
  if (!e) return;
  const n = prompt(`Isto apaga "${e.nome}" com todos os produtos, períodos, contagens e compras. Não dá para desfazer.\n\nDigite o nome do estabelecimento para confirmar:`);
  if (n === null) return;
  if (n.trim().toLowerCase() !== String(e.nome || "").trim().toLowerCase()) {
    alert("O nome não confere. Nada foi excluído.");
    return;
  }
  const id = eid;
  unsubs.forEach((f) => f());
  unsubs = [];
  try {
    for (const c of ["produtos", "periodos", "mapas"]) {
      const s = await db.collection("est/" + id + "/" + c).get();
      for (const d of s.docs) await db.doc("est/" + id + "/" + c + "/" + d.id).delete();
    }
    await db.doc("est/" + id).delete();
    eid = "";
    sub();
  } catch (err) {
    alert("A exclusão não terminou: " + (err.message || err.code) + ". Tente de novo.");
    sub();
  }
}
// Abre uma categoria na aba Produtos e já deixa ela escolhida no formulário de cadastro
function abrirCat(k) {
  cat = k;
  pv = "";
  render(true);
  const s = document.querySelector('form[data-f="prod"] select[name="cat"]');
  if (s) s.value = cat === "-" ? "" : cat;
}
document.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-tab],[data-a]");
  if (!t || !db) return;
  if (t.dataset.tab) {
    tab = t.dataset.tab;
    render();
    if (tab === "cli") carregarClientes();
    return;
  }
  if (soVer && !VER_ACOES.includes(t.dataset.a)) return;
  const a = t.dataset.a,
    p = per(),
    b = "est/" + eid;
  try {
    if (a === "newest") {
      eid = "";
      sub();
    }
    if (a === "renest") {
      const x = ests.find((y) => y.id === eid),
        n = x && prompt("Novo nome do estabelecimento:", x.nome);
      if (n && n.trim() && n.trim() !== x.nome) await db.doc("est/" + eid).update({ nome: n.trim().slice(0, 80) });
    }
    if (a === "delest") {
      await delEst();
      return;
    }
    if (a === "pver") {
      pv = t.dataset.id || "";
      render();
      const el = pv && document.getElementById("det");
      if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (a === "cat") {
      abrirCat(t.dataset.id);
      return;
    }
    if (a === "newcat" || a === "rencat") {
      const at = a === "rencat" ? catsX.find(([k]) => k === cat) : null,
        n = (prompt(at ? "Novo nome da categoria:" : "Nome da nova categoria (vale para todos os estabelecimentos):", at ? at[1] : "") || "").trim().slice(0, 40);
      if (!n || (at && n === at[1])) return;
      const ig = cats().find(([k, x]) => nrm(x) === nrm(n) && (!at || k !== at[0]));
      if (ig || ["todos", "sem categoria"].includes(nrm(n))) {
        alert(`Já existe a categoria "${ig ? ig[1] : n}".`);
        return;
      }
      if (at) await db.doc("categorias/" + at[0]).update({ nome: n });
      else {
        const r = await db.collection("categorias").add({ nome: n });
        if (!catsX.some(([k]) => k === r.id)) catsX = [...catsX, [r.id, n]];
        abrirCat(r.id);
      }
      return;
    }
    if (a === "delcat") {
      const x = catsX.find(([k]) => k === cat);
      if (!x || !confirm(`Excluir a categoria "${x[1]}" em todos os estabelecimentos? Os produtos dela não são apagados, só passam para "Sem categoria".`)) return;
      await db.doc("categorias/" + x[0]).delete();
      catsX = catsX.filter(([k]) => k !== x[0]);
      abrirCat("");
      return;
    }
    if (a === "delvinc") {
      const ks = t.dataset.id.split(","),
        m = maps[ks[0]];
      if (m && confirm(`Remover o vínculo de "${m.desc || "código " + ks[0]}"? As compras já lançadas não mudam.`))
        for (const k of ks) await db.doc(b + "/mapas/" + k).delete();
      return;
    }
    if (a === "expper") await expPer(p);
    if (a === "expall") await expAll();
    if (a === "carry") {
      const pv = pers.find((x) => x.id === t.dataset.id);
      if (
        pv &&
        (!Object.values(p.inicial || {}).some((v) => v) || confirm("Substituir a contagem inicial e os custos iniciais deste período pelos finais do período anterior?"))
      ) {
        const q = {},
          u = {};
        prods.forEach((x) => {
          q[x.id] = (pv.final || {})[x.id] || 0;
          u[x.id] = custoFim(pv, x.id);
        }); // todas as chaves: o update mescla objetos
        await db.doc(b + "/periodos/" + p.id).update({ inicial: q, custoIni: u });
      }
    }
    if (a === "impcancel") {
      imp = null;
      render();
    }
    if (a === "impok") await commitImp();
    if (a === "impadd" && imp) {
      imp[+t.dataset.n].items.push({ k: "", desc: "", un: "UN", q: 1, v: 0, pr: "", f: 1, c: 0, cu: "g" });
      render();
    }
    if (a === "delprod") {
      const id = t.dataset.id;
      if (emUso(id)) {
        if (confirm("Este produto tem contagens ou compras lançadas. Ele será arquivado: sai das listas, mas continua no cálculo do CMV dos períodos em que aparece. Você pode restaurá-lo depois. Continuar?"))
          await db.doc(b + "/produtos/" + id).update({ arq: true });
      } else if (confirm("Excluir este produto?")) await db.doc(b + "/produtos/" + id).delete();
    }
    if (a === "restprod") await db.doc(b + "/produtos/" + t.dataset.id).update({ arq: false });
    if (a === "delper" && confirm("Excluir este período e seus lançamentos?")) {
      const snap = pers.slice(),
        rem = compras(p),
        pidx = p.id;
      await db.doc(b + "/periodos/" + pidx).delete();
      await reverterPrecos(rem, (q, c) => q.id === pidx, snap);
      tab = "cont";
    }
    if (a === "delcompra" && confirm("Excluir esta compra?")) {
      const snap = pers.slice(),
        sid = t.dataset.id,
        si = t.dataset.i,
        fora = (q, c) => q.id === p.id && (sid ? c._id === sid : c._id == null && String(c._leg) === si);
      const rem = compras(p).filter((c) => fora(p, c));
      if (t.dataset.id) await db.doc(b + "/periodos/" + p.id).update({ lanc: { [t.dataset.id]: { del: true } } });
      else {
        const c = (p.compras || []).slice();
        c.splice(+t.dataset.i, 1);
        await db.doc(b + "/periodos/" + p.id).update({ compras: c });
      } // compra antiga (formato anterior)
      await reverterPrecos(rem, fora, snap);
    }
    if (a === "congelar") {
      const m = {};
      prods.forEach((x) => {
        if ((p.custoIni || {})[x.id] == null) m[x.id] = x.preco || 0;
      });
      await db.doc(b + "/periodos/" + p.id).update({ custoIni: m });
    }
  } catch (err) {
    alert("Não foi possível salvar: " + (err.message || err.code));
  }
});
document.addEventListener("submit", async (e) => {
  const f = e.target.dataset.f;
  if (!f || !db) return;
  e.preventDefault();
  if (soVer) return;
  const d = Object.fromEntries(new FormData(e.target)),
    b = "est/" + eid;
  try {
    if (f === "est") {
      const r = await db.collection("est").add({ nome: d.nome.trim() });
      eid = r.id;
      sub();
    }
    if (f === "prod") {
      const md = lerMed(d.med);
      if (!md) {
        alert(MED_ERRO);
        return;
      }
      await db.collection(b + "/produtos").add({ nome: d.nome.trim(), marca: (d.marca || "").trim(), cat: d.cat || "", un: d.un.trim(), ...md, preco: num(d.preco) });
    }
    if (f === "vinc") {
      const nm = (d.nome || "").trim(),
        nd = nrm(nm),
        x = { pr: pv, f: num(d.f) || 1, c: num(d.c), cu: d.cu || "g" };
      if (!nm || !nd || !pv) return;
      // o mesmo nome já ligado a outro produto (por nota anterior ou à mão) passa para este
      const outros = Object.entries(maps).filter(([k, m]) => m && m.pr !== pv && (k === mslug(nm) || (m.desc && nrm(m.desc) === nd)));
      if (outros.length) {
        const o = prods.find((y) => y.id === outros[0][1].pr);
        if (!confirm(`"${nm}" já está ligado a ${outros[0][1].pr === "ign" ? "Ignorar item" : o ? pn(o) : "outro produto"}. Ligar a este produto? As compras já lançadas não mudam.`)) return;
        for (const [k] of outros) if (k !== mslug(nm)) await db.doc(b + "/mapas/" + k).update(x);
      }
      await db.doc(b + "/mapas/" + mslug(nm)).set({ ...x, desc: nm, man: true });
    }
    if (f === "per") {
      if (!d.ini || !d.fim || d.fim <= d.ini) {
        alert("A data de fim precisa ser depois da data de início.");
        return;
      }
      const ov = pers.find((x) => d.ini < x.fim && x.inicio < d.fim);
      if (ov && !confirm(`Este período se sobrepõe ao de ${dt(ov.inicio)} a ${dt(ov.fim)}. Criar mesmo assim?`)) return;
      const pv = prevPer(d.ini); // a contagem inicial nasce igual à contagem final do período anterior
      const r = await db.collection(b + "/periodos").add({
        inicio: d.ini,
        fim: d.fim,
        faturamento: num(d.fat),
        inicial: pv ? { ...(pv.final || {}) } : {},
        final: {},
        lanc: {},
        custoIni: custosNovoPeriodo(d.ini)
      });
      pid = r.id;
      if (tab === "prod") tab = "cont";
    }
    if (f === "compra") {
      const p = per(),
        qe = num(d.q) * (num(d.f) || 1),
        v = num(d.v);
      if (qe <= 0 || v <= 0) {
        alert("Informe quantidade e valor maiores que zero.");
        return;
      }
      await db.doc(b + "/periodos/" + p.id).update({
        lanc: {
          [uid()]: {
            pr: d.pr,
            qe,
            v,
            fo: d.fo.trim(),
            nf: d.nf.trim(),
            it: (d.it || "").trim(),
            ...qBase(num(d.q), num(d.c), d.cu),
            d: d.d,
            ts: Date.now(),
            pa: (prods.find((y) => y.id === d.pr) || {}).preco || 0,
            pu: v / qe
          }
        }
      });
      await setPreco(d.pr, v / qe, d.d);
    }
    const ff = document.querySelector('form[data-f="' + f + '"]');
    if (ff && f !== "est") ff.reset(); // os formulários agora sobrevivem aos redesenhos
    if (f !== "est") render();
  } catch (err) {
    alert("Não foi possível salvar: " + (err.message || err.code));
  }
});
document.addEventListener("change", async (e) => {
  const t = e.target;
  if (!db) return;
  if (t.id === "xml") {
    await readXml(t.files);
    t.value = "";
    return;
  }
  if (t.id === "foto" || t.id === "foto2") {
    const fs = [...t.files];
    t.value = "";
    await readFoto(fs);
    return;
  }
  if (t.dataset.k3 && imp) {
    imp[+t.dataset.n][t.dataset.k3] = t.dataset.k3 === "d" ? t.value : t.value.trim();
    return;
  }
  if (t.dataset.i2 !== undefined) {
    impSet(t);
    return;
  }
  if (t.id === "est") {
    eid = t.value;
    sub();
    return;
  }
  if (t.id === "per") {
    pid = t.value;
    render();
    return;
  }
  if (t.name === "ini" && t.form && t.form.dataset.f === "per") {
    t.form.fim.min = t.value;
    return;
  }
  const c = t.dataset.c;
  if (!c) return;
  const b = "est/" + eid,
    p = per();
  try {
    if (c === "cli") {
      try {
        await window.CHINOA_CLIENTES.ligar(t.dataset.id, t.value);
      } finally {
        await carregarClientes(); // mostra o que ficou gravado, mesmo se falhar
      }
    }
    if (c === "marca") await db.doc(b + "/produtos/" + t.dataset.id).update({ marca: t.value.trim() });
    if (c === "cat") await db.doc(b + "/produtos/" + t.dataset.id).update({ cat: t.value });
    if (c === "med") {
      const md = lerMed(t.value);
      if (!md) {
        alert(MED_ERRO);
        t.value = t.defaultValue;
        return;
      }
      await db.doc(b + "/produtos/" + t.dataset.id).update(md);
    }
    if (c === "preco") await db.doc(b + "/produtos/" + t.dataset.id).update({ preco: num(t.value), precoData: "" });
    if (c === "qty") {
      const k = t.dataset.k,
        id = t.dataset.id,
        u = { [k]: { [id]: num(t.value) } };
      if (k === "inicial" && (p.custoIni || {})[id] == null) u.custoIni = { [id]: custoIni(p, id) };
      await db.doc(b + "/periodos/" + p.id).update(u);
    } // só a chave deste produto: não apaga o que outra pessoa digitou
    if (c === "cini") await db.doc(b + "/periodos/" + p.id).update({ custoIni: { [t.dataset.id]: num(t.value) } });
    if (c === "fat") await db.doc(b + "/periodos/" + p.id).update({ faturamento: num(t.value) });
  } catch (err) {
    alert("Não foi possível salvar: " + (err.message || err.code));
  }
});

render();
(async () => {
  try {
    db = await claude.use("db");
  } catch (e) {
    db = null;
  }
  try {
    dl = await claude.use("downloads");
  } catch (e) {
    dl = null;
  }
  ready = true;
  if (!db) {
    render();
    return;
  }
  db.collection("categorias").onSnapshot((s) => {
    catsX = s.docs.map((d) => [d.id, d.data().nome || ""]).sort((a, c) => a[1].localeCompare(c[1], "pt-BR"));
    render(true);
  });
  db.collection("est").onSnapshot((s) => {
    ests = s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, c) => (a.nome || "").localeCompare(c.nome || "", "pt-BR"));
    if (!eid && ests.length) {
      eid = ests[0].id;
      sub();
    } else render(true);
  });
})();
