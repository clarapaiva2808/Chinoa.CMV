// Supabase Edge Function "ler-nota"
// Recebe fotos (ou PDF) de uma nota fiscal, pede ao Claude para ler os itens
// e devolve os dados no mesmo formato que o site usa para o XML da NF-e.
// A chave do Claude fica só aqui, no segredo ANTHROPIC_API_KEY do Supabase.
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const resp = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const TIPOS = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"];
const MAX_ARQ = 6;

const ITEM = {
  type: "object",
  additionalProperties: false,
  required: ["codigo", "descricao", "unidade", "quantidade", "valor_total"],
  properties: {
    codigo: { type: "string", description: "Código do produto na nota (coluna Código/Cód. Prod.). Vazio se não houver." },
    descricao: { type: "string", description: "Descrição do item exatamente como está impressa, em maiúsculas como na nota." },
    unidade: { type: "string", description: "Unidade comercial impressa (UN, KG, CX, FD, PCT...). Vazio se não houver." },
    quantidade: { type: "number", description: "Quantidade comprada do item." },
    valor_total: { type: "number", description: "Valor total da linha em reais, já descontado o desconto do item se houver." },
  },
};
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["notas"],
  properties: {
    notas: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["fornecedor", "cnpj", "numero", "data", "chave", "itens", "aviso"],
        properties: {
          fornecedor: { type: "string", description: "Razão social ou nome do emitente (quem vendeu)." },
          cnpj: { type: "string", description: "CNPJ do emitente, só dígitos. Vazio se ilegível." },
          numero: { type: "string", description: "Número da nota, sem zeros à esquerda. Vazio se ilegível." },
          data: { type: "string", description: "Data de emissão no formato AAAA-MM-DD. Vazio se ilegível." },
          chave: { type: "string", description: "Chave de acesso de 44 dígitos, só dígitos. Vazio se não estiver toda legível." },
          itens: { type: "array", items: ITEM },
          aviso: { type: "string", description: "Em português, o que ficou ilegível ou duvidoso. Vazio se tudo foi lido com clareza." },
        },
      },
    },
  },
};

const INSTRUCOES = `Você lê notas fiscais brasileiras de compra (DANFE de NF-e, cupom NFC-e/SAT ou nota de papel) para um sistema de controle de estoque de restaurante.
As imagens enviadas podem ser várias notas ou várias fotos/páginas da mesma nota. Junte as páginas da mesma nota numa única nota, sem repetir itens que aparecem em duas fotos.
Para cada item, copie a descrição como está impressa, a quantidade, a unidade e o valor total da linha. Números brasileiros usam vírgula decimal: "1.234,56" é 1234.56.
Não invente nada: se um campo estiver ilegível, deixe vazio (ou 0 para números) e explique em "aviso". Ignore linhas de total, troco, impostos e formas de pagamento.
Se uma imagem não for uma nota fiscal, não crie nota para ela e diga isso no aviso de outra nota, ou devolva uma nota sem itens com o aviso.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return resp({ erro: "Use POST." }, 405);
  try {
    // Só a equipe (mesma regra do banco) pode usar a leitura, que tem custo.
    const auth = req.headers.get("Authorization") || "";
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY") || req.headers.get("apikey") || "", {
      global: { headers: { Authorization: auth } },
    });
    const { data: ok, error } = await sb.rpc("na_equipe");
    if (error || ok !== true) return resp({ erro: "Acesso negado. Entre no site com um e-mail da equipe." }, 403);

    if (!Deno.env.get("ANTHROPIC_API_KEY"))
      return resp({ erro: "A leitura de fotos ainda não foi ativada: falta cadastrar a chave ANTHROPIC_API_KEY nos segredos das Edge Functions do Supabase." }, 503);

    const body = await req.json();
    const arqs = Array.isArray(body?.arquivos) ? body.arquivos : [];
    if (!arqs.length) return resp({ erro: "Nenhuma foto enviada." }, 400);
    if (arqs.length > MAX_ARQ) return resp({ erro: `Envie no máximo ${MAX_ARQ} fotos por vez.` }, 400);

    const content: Anthropic.Beta.BetaContentBlockParam[] = [];
    for (const a of arqs) {
      const tipo = String(a?.tipo || "");
      const dados = String(a?.dados || "");
      if (!TIPOS.includes(tipo) || !dados) return resp({ erro: "Formato de arquivo não aceito. Use foto (JPG, PNG) ou PDF." }, 400);
      content.push(
        tipo === "application/pdf"
          ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: dados } }
          : { type: "image", source: { type: "base64", media_type: tipo as "image/jpeg", data: dados } },
      );
    }
    content.push({ type: "text", text: "Leia as notas fiscais destas imagens e devolva os dados no formato pedido." });

    const client = new Anthropic();
    const msg = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: INSTRUCOES,
      output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
      messages: [{ role: "user", content }],
    } as Anthropic.Beta.MessageCreateParamsNonStreaming);

    if (msg.stop_reason === "refusal") return resp({ erro: "A leitura foi recusada. Tente outra foto." }, 422);
    if (msg.stop_reason === "max_tokens") return resp({ erro: "A nota é grande demais para uma leitura só. Envie menos fotos por vez." }, 422);
    const txt = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    const out = JSON.parse(txt);
    return resp(out);
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return resp({ erro: "Muitas leituras ao mesmo tempo. Tente de novo em um minuto." }, 429);
    if (e instanceof Anthropic.AuthenticationError) return resp({ erro: "A chave ANTHROPIC_API_KEY cadastrada no Supabase não é válida." }, 500);
    if (e instanceof Anthropic.APIError) return resp({ erro: "O serviço de leitura falhou (" + e.status + "). Tente de novo." }, 502);
    console.error(e);
    return resp({ erro: "Não foi possível ler a nota: " + ((e as Error).message || e) }, 500);
  }
});
